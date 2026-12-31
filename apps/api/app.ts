import Fastify from "fastify";
import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import serve from "@fastify/static";
import { randomBytes, createHmac } from "node:crypto";
import { resolve } from "node:path";
import { verifyTelegram } from "./auth.js";
import { routes } from "./routes.js";
import { supabaseStore } from "./supabase.js";
import { demoStore } from "./demo.js";
import { z } from "zod";
const config = z.object({
  BOT_TOKEN: z.string().min(20),
  APP_URL: z
    .url({ protocol: /^https$/ })
    .refine((v) => new URL(v).origin === v),
  WEBHOOK_SECRET: z.string().regex(/^[A-Za-z0-9_-]{32,256}$/),
  MAIN_ADMIN_ID: z
    .string()
    .regex(/^[1-9]\d*$/)
    .or(z.literal(""))
    .optional(),
  ADMIN_IDS: z.string().regex(/^[1-9]\d*(,[1-9]\d*)*$/),
  SUPABASE_URL: z.url({ protocol: /^https$/ }),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(30),
});
export async function buildApp({
  demo,
  web = false,
}: { demo?: "admin" | "user"; web?: boolean } = {}) {
  const env = demo ? null : config.parse(process.env);
  const username = z
    .string()
    .regex(/^[a-zA-Z0-9_]{5,32}$/)
    .parse(demo ? "demo_contact" : process.env.CONTACT_USERNAME);
  const app = Fastify({
    logger: { level: "warn", base: undefined },
    bodyLimit: 32768,
    trustProxy:
      env && process.env.TRUST_PROXY === "1"
        ? (_ip: string, hop: number) => hop === 0
        : false,
  });
  app.setErrorHandler((err: any, req, res) => {
    const code = Number(err.statusCode) || 500;
    if (code >= 500) console.error("Ошибка сервиса", req.id, code);
    res.code(code).send({
      error:
        code === 409
          ? "Анкета изменилась. Откройте её заново."
          : code === 429
            ? "Слишком много запросов. Подождите минуту."
            : code === 413
              ? "Слишком большой файл"
              : "Не удалось выполнить запрос",
    });
  });
  await app.register(helmet, {
    frameguard: false,
    crossOriginEmbedderPolicy: false,
    contentSecurityPolicy: {
      directives: {
        "script-src": ["'self'", "https://telegram.org"],
        "frame-ancestors": [
          "'self'",
          "https://web.telegram.org",
          "https://*.telegram.org",
        ],
        "upgrade-insecure-requests": demo ? null : [],
      },
    },
  });
  await app.register(cookie);
  const sessions = new Map<
    string,
    {
      mainAdmin: boolean;
      admin: boolean;
      actor: string;
      until: number;
      hash: string;
    }
  >();
  const used = new Map<string, number>();
  const timer = setInterval(() => {
    for (const [key, s] of sessions)
      if (s.until <= Date.now()) {
        sessions.delete(key);
      }
    for (const [hash, until] of used)
      if (until <= Date.now()) used.delete(hash);
  }, 60000).unref();
  app.addHook("onClose", async () => {
    clearInterval(timer);
  });
  const db = env
    ? supabaseStore(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY)
    : null;
  const store = db ?? (await demoStore());
  if (db) {
    const cleanup = setInterval(
      () =>
        void db
          .cleanup()
          .catch(() => console.error("Не завершена очистка фотографий")),
      60000,
    ).unref();
    app.addHook("onClose", async () => {
      clearInterval(cleanup);
    });
  }
  const cookieName = demo ? "la" : "__Host-la";
  await app.register(async (api) => {
    api.decorateRequest("admin", false);
    api.decorateRequest("actor", "");
    await api.register(rateLimit, { max: 240, timeWindow: 60000 });
    api.addHook("onRequest", async (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      if (
        req.method !== "GET" &&
        req.method !== "HEAD" &&
        (req.headers["x-loveagency"] !== "1" ||
          (env && req.headers.origin && req.headers.origin !== env.APP_URL))
      )
        return reply.code(403).send({ error: "Нет доступа" });
      const session = sessions.get(req.cookies[cookieName] ?? "");
      if (session && session.until > Date.now()) {
        req.admin = session.admin;
        req.actor = session.actor;
      }
      if (req.routeOptions.url === "/api/session") return;
      if (!req.actor)
        return reply
          .code(401)
          .send({ error: "Откройте каталог заново в Telegram" });
      if (req.routeOptions.url?.startsWith("/api/admin/") && !req.admin)
        return reply.code(403).send({ error: "Нет доступа" });
    });
    api.post(
      "/api/session",
      { config: { rateLimit: { max: 30, timeWindow: 60000 } } },
      async (req, reply) => {
        const body = z
          .object({ initData: z.string().max(16384) })
          .safeParse(req.body);
        const auth =
          env && body.success
            ? verifyTelegram(body.data.initData, env.BOT_TOKEN)
            : null;
        if (env && (!auth || used.has(auth.hash))) {
          if (
            req.actor &&
            auth &&
            sessions.get(req.cookies[cookieName]!)?.hash === auth.hash
          )
            return {
              admin: req.admin,
              mainAdmin: sessions.get(req.cookies[cookieName]!)!.mainAdmin,
              username,
            };
          sessions.delete(req.cookies[cookieName] ?? "");
          return reply
            .code(401)
            .send({ error: "Откройте каталог через Telegram" });
        }
        const mainAdmin = !!env && env.MAIN_ADMIN_ID === auth!.id;
        const admin = env
          ? mainAdmin || env.ADMIN_IDS.split(",").includes(auth!.id)
          : demo === "admin";
        const actor = createHmac("sha256", env?.WEBHOOK_SECRET ?? "demo")
          .update(auth?.id ?? "demo")
          .digest("hex");
        const key = randomBytes(32).toString("hex");
        if (auth) used.set(auth.hash, Date.now() + 3600000);
        sessions.delete(req.cookies[cookieName] ?? "");
        sessions.set(key, {
          mainAdmin,
          admin,
          actor,
          hash: auth?.hash ?? "",
          until: Date.now() + 3600000,
        });
        reply.setCookie(cookieName, key, {
          path: "/",
          httpOnly: true,
          secure: !!env,
          sameSite: env ? "none" : "strict",
          partitioned: !!env,
          maxAge: 3600,
        });
        return { admin, mainAdmin, username };
      },
    );
    routes(api, store, !env || process.env.PUBLICATION_ENABLED === "true");
  });
  if (env) {
    const { registerBot } = await import("../bot/index.js");
    registerBot(app, env.BOT_TOKEN, env.APP_URL, env.WEBHOOK_SECRET);
  }
  if (web)
    await app.register(serve, {
      root: resolve("dist"),
      setHeaders(res, path) {
        if (path.includes("/assets/"))
          res.header("Cache-Control", "public,max-age=31536000,immutable");
      },
    });
  return app;
}
