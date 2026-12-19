import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { Api, InlineKeyboard } from "grammy";
import { z } from "zod";

const path = "/telegram/webhook";
const label = "Открыть каталог";
const update = z.object({
  update_id: z.number().int().nonnegative(),
  message: z
    .object({
      chat: z.object({ id: z.number().int(), type: z.string() }),
      text: z.string().optional(),
    })
    .optional(),
});

function client(token: string, url: string, secret: string) {
  const origin = new URL(url).origin;
  if (
    !token.trim() ||
    !/^[-_A-Za-z0-9]{1,256}$/.test(secret) ||
    !origin.startsWith("https://") ||
    (url !== origin && url !== origin + "/")
  ) {
    throw new Error("Проверьте BOT_TOKEN, APP_URL и WEBHOOK_SECRET");
  }
  return new Api(token);
}

export function registerBot(
  app: FastifyInstance,
  token: string,
  url: string,
  secret: string,
): void {
  const api = client(token, url, secret);
  const expected = Buffer.from(secret);
  const pending = new Map<number, Promise<unknown>>();
  const sent = new Set<number>();

  app.post(
    path,
    {
      onRequest: async (req, reply) => {
        const header = req.headers["x-telegram-bot-api-secret-token"];
        const actual = Buffer.from(typeof header === "string" ? header : "");
        if (
          actual.length !== expected.length ||
          !timingSafeEqual(actual, expected)
        )
          return reply.code(403).send();
      },
    },
    async (req, reply) => {
      const parsed = update.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send();
      const { update_id: id, message } = parsed.data;
      if (
        message?.chat.type !== "private" ||
        !/^\/start(?:\s|$)/.test(message.text ?? "") ||
        sent.has(id)
      )
        return { ok: true };

      try {
        let task = pending.get(id);
        if (!task) {
          task = api
            .sendMessage(
              message.chat.id,
              "Добро пожаловать! Откройте каталог, чтобы посмотреть анкеты.",
              {
                reply_markup: new InlineKeyboard().webApp(label, url),
              },
            )
            .then(() => {
              sent.add(id);
              if (sent.size > 10000) sent.delete(sent.values().next().value!);
            })
            .finally(() => pending.delete(id));
          pending.set(id, task);
        }
        await task;
        return { ok: true };
      } catch {
        app.log.warn("Не удалось отправить ответ Telegram");
        return reply.code(503).send();
      }
    },
  );
}

export async function configureBot(token: string, url: string, secret: string) {
  const api = client(token, url, secret);
  await api.setChatMenuButton({
    menu_button: { type: "web_app", text: label, web_app: { url } },
  });
  await api.setWebhook(new URL(path, url).href, {
    secret_token: secret,
    allowed_updates: ["message"],
  });
}

if (import.meta.main && process.argv[2] === "configure") {
  const { BOT_TOKEN = "", APP_URL = "", WEBHOOK_SECRET = "" } = process.env;
  configureBot(BOT_TOKEN, APP_URL, WEBHOOK_SECRET)
    .then(() => {
      console.info("Меню и вебхук Telegram настроены");
    })
    .catch(() => {
      console.error(
        "Ошибка настройки Telegram. Проверьте конфигурацию и доступность API.",
      );
      process.exitCode = 1;
    });
}
