import sharp from "sharp";
import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import type { Profile, RecordData } from "../../packages/shared.js";
import type { Store } from "./store.js";
import { encodePhoto, photoLimit, photoTypes } from "./media.js";

const key = z
  .string()
  .regex(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.webp$/i);
const text = (max: number) => z.string().trim().min(1).max(max);
const record = z.strictObject({
  id: z.int().nonnegative(),
  version: z.int().nonnegative(),
  name: text(40),
  age: z.int().min(18).max(100),
  city: text(60),
  summary: text(160),
  description: z.string().trim().max(2000).optional(),
  height: z.int().min(100).max(230).optional(),
  interests: z.array(text(40)).max(12),
  photos: z
    .array(key)
    .max(10)
    .refine((a) => new Set(a).size === a.length),
  status: z.enum([
    "draft",
    "review",
    "approved",
    "published",
    "hidden",
    "revoked",
  ]),
  adult: z.boolean(),
  consent: z.boolean(),
  position: z.int().min(0).max(1000000),
});
const decimal = z
  .string()
  .regex(/^(0|[1-9]\d{0,9})$/)
  .transform(Number)
  .pipe(z.int().max(2147483647));
const params = z.object({ id: decimal.pipe(z.number().positive()) });
const query = z.strictObject({
  offset: decimal.default(0),
  q: z.string().trim().max(100).default(""),
});

function fail(
  reply: FastifyReply,
  status = 400,
  error = "Проверьте данные запроса",
) {
  return reply.code(status).send({ error });
}
function missing(reply: FastifyReply) {
  return fail(reply, 404, "Не найдено");
}
function visible(p: RecordData) {
  return (
    p.status === "published" &&
    p.adult &&
    p.age >= 18 &&
    p.consent &&
    p.photos.length > 0
  );
}
function profile({
  id,
  name,
  age,
  city,
  summary,
  description,
  height,
  interests,
  photos,
}: RecordData): Profile {
  return {
    id,
    name,
    age,
    city,
    summary,
    description,
    height,
    interests,
    photos,
  };
}

type Status = RecordData["status"];
const transitions: Record<Status, Status[]> = {
  draft: ["draft", "review", "revoked"],
  review: ["draft", "review", "approved", "revoked"],
  approved: ["draft", "review", "approved", "published", "revoked"],
  published: ["draft", "review", "published", "hidden", "revoked"],
  hidden: ["draft", "review", "hidden", "published", "revoked"],
  revoked: [],
};

function moderate(
  next: RecordData,
  prev: RecordData | null,
): string | undefined {
  if (!next.adult) return "Подтвердите совершеннолетие";
  if (!prev) {
    if (
      next.version ||
      next.photos.length ||
      !["draft", "review"].includes(next.status)
    )
      return "Создайте черновик или отправьте анкету на проверку";
  } else {
    if (!transitions[prev.status].includes(next.status))
      return "Недопустимый переход статуса";
    if (next.photos.some((k) => !prev.photos.includes(k)))
      return "Недопустимый ключ фотографии";
    if (prev.consent && !next.consent) next.status = "revoked";
    const content = (p: RecordData) =>
      JSON.stringify({
        ...profile(p),
        photos: undefined,
        consent: p.consent,
        adult: p.adult,
      });
    if (
      content(prev) !== content(next) &&
      ["approved", "hidden", "published"].includes(next.status)
    ) {
      if (next.status !== prev.status)
        return "Сначала сохраните изменения и отправьте анкету на проверку";
      next.status = "review";
    }
  }
  if (next.status === "revoked") next.consent = false;
  if (
    ["approved", "published", "hidden"].includes(next.status) &&
    (!next.consent || !next.photos.length)
  )
    return "Для одобрения нужны согласие и фотография";
}

export function routes(
  app: FastifyInstance,
  store: Store,
  publicationEnabled = false,
) {
  app.addContentTypeParser(
    photoTypes,
    { parseAs: "buffer", bodyLimit: photoLimit },
    (_request, body, done) => done(null, body),
  );

  async function find(input: unknown) {
    const result = params.safeParse(input);
    return result.success ? store.get(result.data.id) : null;
  }

  app.get("/api/profiles", async (req, reply) => {
    const parsed = query.safeParse(req.query);
    if (!parsed.success) return fail(reply);
    const page = await store.list(false, parsed.data.offset, 12, "");
    return {
      items: page.items.filter(visible).map(profile),
      total: page.total,
    };
  });
  app.get("/api/profiles/:id", async (req, reply) => {
    const p = await find(req.params);
    if (!p || !visible(p)) return missing(reply);
    await store.count("views");
    return profile(p);
  });
  app.post("/api/profiles/:id/order", async (req, reply) => {
    const p = await find(req.params);
    if (!p || !visible(p)) return missing(reply);
    await store.count("orders");
    return reply.code(204).send();
  });
  app.get("/api/photos/:id/:key", async (req, reply) => {
    const parsed = params.extend({ key }).safeParse(req.params);
    if (!parsed.success) return missing(reply);
    const p = await store.get(parsed.data.id);
    if (
      !p ||
      (!req.admin && !visible(p)) ||
      !p.photos.includes(parsed.data.key)
    )
      return missing(reply);
    const bytes = await store.readPhoto(parsed.data.key);
    if (!bytes) return missing(reply);
    const thumbnail = z
      .object({ size: z.literal("card") })
      .safeParse(req.query).success;
    const image = thumbnail
      ? await sharp(bytes)
          .resize({ width: 480, withoutEnlargement: true })
          .webp({ quality: 79 })
          .toBuffer()
      : bytes;
    return reply
      .header("Cache-Control", "private, no-store")
      .header("X-Content-Type-Options", "nosniff")
      .type("image/webp")
      .send(image);
  });

  app.register(
    async (admin) => {
      admin.addHook("preHandler", async (req, reply) => {
        if (!req.admin) return fail(reply, 403, "Нет доступа");
      });
      admin.get("/stats", async () => store.stats());
      admin.get("/profiles", async (req, reply) => {
        const parsed = query.safeParse(req.query);
        if (!parsed.success) return fail(reply);
        return store.list(true, parsed.data.offset, 12, parsed.data.q);
      });
      admin.route({
        method: "PUT",
        url: "/profiles/:id",
        async handler(req, reply) {
          return save(req.body, req.params, req.actor, reply);
        },
      });
      async function save(
        body: unknown,
        path: unknown,
        actor: string,
        reply: FastifyReply,
      ) {
        const parsed = record.safeParse(body);
        if (!parsed.success) return fail(reply);
        const next = parsed.data;
        const prev = path ? await find(path) : null;
        if (path && !prev) return missing(reply);
        if (next.id !== (prev?.id ?? 0)) return fail(reply);
        if (prev && prev.version !== next.version)
          return fail(reply, 409, "Обновите анкету");
        const error = moderate(next, prev);
        if (error) return fail(reply, 400, error);
        if (next.status === "published" && !publicationEnabled)
          return fail(reply, 403, "Сначала утвердите правила публикации");
        const fields = [
          next.name,
          next.city,
          next.summary,
          next.description ?? "",
          ...next.interests,
        ];
        if (
          next.status !== "revoked" &&
          fields.some((value) =>
            /@|https?:|www[.]|t[.]me\/|(?:\d[ ()+.-]*){7}/i.test(value),
          )
        )
          return fail(reply, 400, "Удалите контакты и ссылки из анкеты");
        const saved = await store.save(next, actor);
        for (const k of prev?.photos ?? [])
          if (!saved.photos.includes(k)) await store.deletePhoto(k);
        return saved;
      }
      admin.post("/profiles", async (req, reply) =>
        save(req.body, null, req.actor, reply),
      );
      admin.delete("/profiles/:id", async (req, reply) => {
        const p = await find(req.params);
        if (!p) return missing(reply);
        await store.remove(p.id, req.actor);
        return reply.code(204).send();
      });
      admin.post(
        "/profiles/:id/photos",
        { bodyLimit: photoLimit },
        async (req, reply) => {
          const p = await find(req.params);
          if (!p) return missing(reply);
          if (
            p.status === "revoked" ||
            p.photos.length >= 10 ||
            !Buffer.isBuffer(req.body)
          )
            return fail(reply);
          const bytes = await encodePhoto(
            req.body,
            req.headers["content-type"] ?? "",
          );
          if (!bytes)
            return fail(reply, 400, "Нужно изображение JPEG, PNG или WebP");
          const k = randomUUID() + ".webp";
          await store.putPhoto(k, bytes);
          try {
            return await store.save(
              {
                ...p,
                photos: [...p.photos, k],
                status: p.status === "draft" ? "draft" : "review",
              },
              req.actor,
            );
          } catch (error) {
            await store.deletePhoto(k);
            throw error;
          }
        },
      );
    },
    { prefix: "/api/admin" },
  );
}
