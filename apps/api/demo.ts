import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import type { RecordData } from "../../packages/shared.js";
import type { Store } from "./store.js";
export async function demoStore(): Promise<Store> {
  const rows = new Map<number, RecordData>(),
    files = new Map<string, Buffer>();
  let seq = 1042;
  const counters = { orders: 0, views: 0 };
  for (const [i, [name, city, summary, description]] of [
    [
      "Мира",
      "Москва",
      "Джаз и долгие прогулки",
      "Снимаю город на плёнку. Люблю камерные концерты и прогулки без маршрута.",
    ],
    [
      "Ева",
      "Казань",
      "Горы и авторское кино",
      "Мечтаю увидеть Исландию и научиться играть на рояле.",
    ],
    [
      "Анна",
      "Санкт-Петербург",
      "Пишу акварелью",
      "По выходным хожу в музеи, в будни рисую пейзажи у воды.",
    ],
    [
      "Вера",
      "Сочи",
      "Море и архитектура",
      "Коллекционирую старые открытки и встречаю рассвет на берегу.",
    ],
  ].entries()) {
    const bytes = await readFile("tests/fixtures/" + i + ".webp");
    const photos = [randomUUID() + ".webp", randomUUID() + ".webp"];
    files.set(photos[0], bytes);
    files.set(
      photos[1],
      await sharp(bytes)
        .resize(800, 1000)
        .extract({ left: 110, top: 65, width: 580, height: 740 })
        .grayscale()
        .webp()
        .toBuffer(),
    );
    rows.set(seq, {
      id: seq,
      name,
      age: [29, 31, 28, 32][i],
      city,
      summary,
      description,
      height: 172 + i,
      interests: [
        ["Джаз", "Фотография"],
        ["Походы", "Кино"],
        ["Живопись", "Музеи"],
        ["Море", "Архитектура"],
      ][i],
      photos,
      position: i,
      adult: true,
      consent: true,
      status: "published",
      version: 1,
    });
    seq++;
  }
  return {
    async get(id) {
      return rows.get(id) ?? null;
    },
    async list(admin, offset, limit, q) {
      const all = [...rows.values()]
        .filter(
          (p) =>
            (admin || p.status === "published") &&
            [p.name, p.city, String(p.id)].some((v) =>
              v.toLowerCase().includes(q.toLowerCase()),
            ),
        )
        .sort((a, b) => a.position - b.position || a.id - b.id);
      return { items: all.slice(offset, offset + limit), total: all.length };
    },
    async save(p) {
      if (p.id && rows.get(p.id)?.version !== p.version)
        throw { statusCode: 409 };
      const item = { ...p, id: p.id || seq++, version: p.version + 1 };
      rows.set(item.id, item);
      return item;
    },
    async remove(id) {
      rows.get(id)?.photos.forEach((k) => files.delete(k));
      rows.delete(id);
    },
    async putPhoto(k, b) {
      files.set(k, b);
    },
    async deletePhoto(k) {
      files.delete(k);
    },
    async readPhoto(k) {
      return files.get(k) ?? null;
    },
    async count(k) {
      counters[k]++;
    },
    async stats() {
      return {
        ...counters,
        total: rows.size,
        published: [...rows.values()].filter((p) => p.status === "published")
          .length,
      };
    },
  };
}
