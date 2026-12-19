import { createClient } from "@supabase/supabase-js";
import type { RecordData } from "../../packages/shared.js";
import type { Store } from "./store.js";

function check(error: unknown) {
  if (error)
    throw Object.assign(new Error("Storage unavailable"), { statusCode: 503 });
}

function profile(row: RecordData): RecordData {
  const { description, height, ...base } = row;
  return {
    ...base,
    ...(description == null ? {} : { description }),
    ...(height == null ? {} : { height }),
  };
}

export function supabaseStore(
  url: string,
  key: string,
): Store & { cleanup(): Promise<void> } {
  const db = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  const bucket = db.storage.from("profile-photos");
  async function write(
    payload: RecordData | { id: number },
    actor: string,
    deleting: boolean,
  ): Promise<RecordData | null> {
    const { data, error } = await db.rpc("write_profile", {
      payload,
      operator_hash: actor,
      deleting,
    });
    check(error);
    return data;
  }
  async function deletePhotos(keys: string[]) {
    if (!keys.length) return;
    // Storage removal is idempotent. A crash before acknowledgement leaves
    // the same keys available to the next worker.
    check((await bucket.remove(keys)).error);
    check(
      (await db.from("photo_cleanup").delete().in("object_key", keys)).error,
    );
  }
  return {
    async cleanup() {
      const { data, error } = await db
        .from("photo_cleanup")
        .select("object_key")
        .order("queued_at")
        .order("object_key")
        .limit(100);
      check(error);
      await deletePhotos((data ?? []).map((row) => row.object_key));
    },
    async list(admin, offset, limit, q) {
      let query = db.from("profiles").select("*", { count: "exact" });
      if (!admin)
        query = query
          .eq("status", "published")
          .eq("adult", true)
          .eq("consent", true);
      // Keep PostgREST filter grammar out of the search term.
      const term = q.replace(/[^\p{L}\p{M}\p{N} '-]/gu, " ").trim();
      if (q && !term) return { items: [], total: 0 };
      if (term) {
        const id =
          /^\d+$/.test(term) && Number(term) <= 2147483647
            ? ",id.eq." + Number(term)
            : "";
        query = query.or(`name.ilike.*${term}*,city.ilike.*${term}*${id}`);
      }
      const { data, error, count } = await query
        .order("position")
        .order("id")
        .range(offset, offset + limit - 1);
      check(error);
      return {
        items: (data ?? []).map((row) => profile(row as RecordData)),
        total: count ?? 0,
      };
    },
    async get(id) {
      const { data, error } = await db
        .from("profiles")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      check(error);
      return data ? profile(data as RecordData) : null;
    },
    async save(data, actor) {
      const result = await write(data, actor, false);
      if (!result)
        throw Object.assign(new Error("Version conflict"), { statusCode: 409 });
      return result;
    },
    async remove(id, actor) {
      const result = await write({ id }, actor, true);
      if (result) await deletePhotos(result.photos);
    },
    async putPhoto(key, bytes) {
      check(
        (
          await bucket.upload(key, bytes, {
            contentType: "image/webp",
            upsert: false,
          })
        ).error,
      );
    },
    async readPhoto(key) {
      const { data, error } = await bucket.download(key);
      if (error && "statusCode" in error && String(error.statusCode) === "404")
        return null;
      check(error);
      return data ? Buffer.from(await data.arrayBuffer()) : null;
    },
    deletePhoto: (key) => deletePhotos([key]),
    async count(event) {
      check((await db.rpc("catalog_count", { event })).error);
    },
    async stats() {
      const [counters, all, visible] = await Promise.all([
        db.from("catalog_stats").select("views,orders").single(),
        db.from("profiles").select("id", { count: "exact", head: true }),
        db
          .from("profiles")
          .select("id", { count: "exact", head: true })
          .eq("status", "published"),
      ]);
      check(counters.error || all.error || visible.error);
      return {
        views: counters.data!.views,
        orders: counters.data!.orders,
        published: visible.count!,
        total: all.count!,
      };
    },
  };
}
