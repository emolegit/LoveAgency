import { buildApp } from "./app.js";
const arg = process.argv[2];
const demo =
  arg === "--demo-admin" ? "admin" : arg === "--demo" ? "user" : undefined;
if (demo && process.env.NODE_ENV === "production")
  throw Error("Демонстрация доступна только локально");
try {
  const app = await buildApp({ demo, web: true });
  const addr = await app.listen({
    host: demo ? "127.0.0.1" : "0.0.0.0",
    port: Number(process.env.PORT ?? 3000),
  });
  console.log(demo ? "Локальная демонстрация" : "Сервер запущен", addr);
  for (const sig of ["SIGINT", "SIGTERM"])
    process.once(sig, () => void app.close());
} catch {
  console.error("Проверьте конфигурацию, сборку и порт.");
  process.exitCode = 1;
}
