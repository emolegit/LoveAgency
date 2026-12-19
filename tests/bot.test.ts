import Fastify from "fastify";
import { Api } from "grammy";
import { afterEach, expect, it, vi } from "vitest";
import { configureBot, registerBot } from "../apps/bot/index.js";

const origin = "https://example.test";
const args = ["dummy", origin, "synthetic"] as const;
afterEach(() => vi.restoreAllMocks());

function setup() {
  const app = Fastify();
  registerBot(app, ...args);
  const send = vi
    .spyOn(Api.prototype, "sendMessage")
    .mockResolvedValue({} as never);
  const post = (
    type = "private",
    text = "/start",
    secret = args[2] as string,
  ) =>
    app.inject({
      method: "POST",
      url: "/telegram/webhook",
      headers: { "x-telegram-bot-api-secret-token": secret },
      payload: { update_id: 1, message: { chat: { id: 123, type }, text } },
    });
  return { send, post };
}

it("restricts access and opens the Mini App once per private start", async () => {
  const { send, post } = setup();
  expect((await post("private", "/start", "incorrect")).statusCode).toBe(403);
  await post("group");
  await post("private", "/starting");
  expect(send).not.toHaveBeenCalled();
  await Promise.all([post(), post()]);
  expect((await post()).statusCode).toBe(200);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith(123, expect.any(String), {
    reply_markup: {
      inline_keyboard: [
        [{ text: "Открыть каталог", web_app: { url: origin } }],
      ],
    },
  });
});

it("allows retry after failure without returning Telegram errors", async () => {
  const { send, post } = setup();
  send.mockRejectedValueOnce(new Error("internal detail"));
  const failed = await post();
  expect(failed.statusCode).toBe(503);
  expect(failed.body).not.toContain("internal detail");
  expect((await post()).statusCode).toBe(200);
  expect(send).toHaveBeenCalledTimes(2);
});

it("configures menu and authenticated webhook on HTTPS only", async () => {
  const menu = vi
    .spyOn(Api.prototype, "setChatMenuButton")
    .mockResolvedValue(true);
  const hook = vi.spyOn(Api.prototype, "setWebhook").mockResolvedValue(true);
  await expect(
    configureBot("dummy", "http://example.test", "synthetic"),
  ).rejects.toThrow();
  expect(menu).not.toHaveBeenCalled();
  await configureBot(...args);
  expect(menu).toHaveBeenCalledWith({
    menu_button: {
      type: "web_app",
      text: "Открыть каталог",
      web_app: { url: origin },
    },
  });
  expect(hook).toHaveBeenCalledWith(origin + "/telegram/webhook", {
    secret_token: args[2],
    allowed_updates: ["message"],
  });
});
