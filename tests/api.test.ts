import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { expect, it, onTestFinished } from "vitest";
import { buildApp } from "../apps/api/app.js";
import type { RecordData, Page } from "../packages/shared.js";

const admin = "/api/admin/profiles";
const catalog = "/api/profiles";
const marker = { "x-loveagency": "1" };
const draft: RecordData = {
  id: 0,
  version: 0,
  name: "Тест",
  city: "Пример",
  summary: "Синтетическая анкета",
  age: 30,
  photos: [],
  interests: [],
  status: "draft",
  adult: true,
  consent: true,
  position: 1,
};

async function client(demo: "admin" | "user") {
  const app: FastifyInstance = await buildApp({ demo });
  onTestFinished(async () => {
    await app.close();
  });
  const session = await app.inject({
    method: "POST",
    url: "/api/session",
    headers: marker,
    payload: { initData: "" },
  });
  expect(session.statusCode).toBe(200);
  const cookie = session.cookies.map((c) => c.name + "=" + c.value).join("; ");
  expect(cookie.length).toBeGreaterThan(0);
  return async (
    url: string,
    method: "POST" | "PUT" | "GET" | "DELETE" = "GET",
    payload?: RecordData | Buffer,
    expected = 200,
  ) => {
    const response = await app.inject({
      method,
      url,
      payload,
      headers: {
        ...marker,
        cookie,
        ...(Buffer.isBuffer(payload) ? { "content-type": "image/jpeg" } : {}),
      },
    });
    expect(response.statusCode, method + " " + url).toBe(expected);
    return response;
  };
}

it("без сессии закрывает каталог, карточку и админку", async () => {
  const app: FastifyInstance = await buildApp({ demo: "user" });
  onTestFinished(async () => {
    await app.close();
  });
  for (const url of [catalog, catalog + "/1042", admin]) {
    expect((await app.inject({ url, headers: marker })).statusCode).toBe(401);
  }
});

it("пользователь видит открытые поля и не может менять анкеты", async () => {
  const request = await client("user");
  const { items } = (await request(catalog)).json<Page<RecordData>>();
  expect(items.map((p) => p.id).sort()).toEqual([1042, 1043, 1044, 1045]);
  for (const p of items)
    for (const key of ["adult", "consent", "version", "status", "position"])
      expect(p).not.toHaveProperty(key);
  await request(admin, "GET", undefined, 403);
  await request(admin, "POST", draft, 403);
  await request(admin + "/1042", "PUT", { ...draft, id: 1042 }, 403);
  await request(admin + "/1042", "DELETE", undefined, 403);
  await request(admin + "/1042/photos", "POST", Buffer.from("fake"), 403);
  await request("/api/admin/stats", "GET", undefined, 403);
});

it("проверяет возраст, переходы, конфликт версий и удаление", async () => {
  const request = await client("admin");
  for (const patch of [
    { age: 17 },
    { adult: false },
    { status: "published" as const },
  ]) {
    await request(admin, "POST", { ...draft, ...patch }, 400);
  }
  const created = (await request(admin, "POST", draft)).json<RecordData>();
  expect(created.id).toBeGreaterThan(0);
  const url = admin + "/" + created.id;
  await request(catalog + "/" + created.id, "GET", undefined, 404);
  await request(url, "PUT", { ...created, status: "published" }, 400);
  const review = (
    await request(url, "PUT", {
      ...created,
      status: "review",
      city: "Другой город",
    })
  ).json<RecordData>();
  expect(review.version).toBeGreaterThan(created.version);
  expect((await request(admin)).json().items).toContainEqual(review);
  await request(url, "PUT", created, 409);
  await request(url, "PUT", { ...review, status: "approved" }, 400);
  await request(url, "DELETE", undefined, 204);
  await request(url, "PUT", review, 404);
});

it("удаляет EXIF, требует проверки фото, скрывает анкету и блокирует публикацию после отзыва", async () => {
  const request = await client("admin");
  const original = (await request(admin))
    .json<Page<RecordData>>()
    .items.find((p) => p.id === 1042)!;
  const url = admin + "/" + original.id;
  const card = catalog + "/" + original.id;
  const jpeg = await sharp({
    create: { width: 24, height: 12, channels: 3, background: "blue" },
  })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
  expect((await sharp(jpeg).metadata()).exif).toBeDefined();
  await request(url + "/photos", "POST", Buffer.from("fake"), 400);
  let p = (await request(url + "/photos", "POST", jpeg)).json<RecordData>();
  expect(p.status).toBe("review");
  const photo = await request("/api/photos/" + p.id + "/" + p.photos.at(-1));
  expect(photo.headers["cache-control"]).toContain("no-store");
  const metadata = await sharp(photo.rawPayload).metadata();
  expect(metadata).toMatchObject({ width: 12, height: 24, format: "webp" });
  expect(metadata.exif).toBeUndefined();
  async function save(
    change: Partial<RecordData>,
    status: RecordData["status"],
  ) {
    p = (await request(url, "PUT", { ...p, ...change })).json<RecordData>();
    expect(p.status).toBe(status);
  }
  async function unavailable() {
    await request(card, "GET", undefined, 404);
    await request(card + "/order", "POST", undefined, 404);
    expect(
      (await request(catalog))
        .json<Page<RecordData>>()
        .items.some((item) => item.id === p.id),
    ).toBe(false);
  }
  await unavailable();
  await save({ status: "approved" }, "approved");
  await save({ status: "published" }, "published");
  await request(card);
  await save({ status: "hidden" }, "hidden");
  await unavailable();
  await save({ status: "published" }, "published");
  await save({ consent: false }, "revoked");
  await unavailable();
  await request(url, "PUT", { ...p, consent: true, status: "review" }, 400);
  await request(url + "/photos", "POST", jpeg, 400);
});
it("Не допускает контакты в анкете и возвращает миниатюру для сетки", async () => {
  const request = await client("admin");
  await request(admin, "POST", { ...draft, summary: "@private_handle" }, 400);
  const p = (await request(catalog + "/1042")).json<RecordData>();
  const response = await request(
    "/api/photos/" + p.id + "/" + p.photos[0] + "?size=card",
  );
  expect(
    (await sharp(response.rawPayload).metadata()).width,
  ).toBeLessThanOrEqual(480);
  expect(response.headers["cache-control"]).toContain("no-store");
});
