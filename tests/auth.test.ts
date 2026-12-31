import { createHmac } from "node:crypto";
import { it, expect, vi, onTestFinished } from "vitest";
import { verifyTelegram } from "../apps/api/auth.js";
import { buildApp } from "../apps/api/app.js";
const token = "synthetic".repeat(4);
const now = Math.floor(Date.now() / 1000);
function signed(id: number, time = now) {
  const data = new URLSearchParams({
    auth_date: String(time),
    query_id: "test",
    user: JSON.stringify({ id, username: "sample" }),
  });
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  const sig = createHmac("sha256", secret)
    .update([...data].map(([k, v]) => k + "=" + v).join("\n"))
    .digest("hex");
  data.set("hash", sig);
  return data.toString();
}
it("Проверяет подпись, дату и уникальность параметров", () => {
  expect(verifyTelegram(signed(10), token)?.id).toBe("10");
  for (const value of [
    signed(10, now - 310),
    signed(10, now + 90),
    signed(10) + "&user=x",
    signed(10).replace("sample", "another"),
    "",
  ])
    expect(verifyTelegram(value, token)).toBeNull();
});
it("Числовой ID, повторное использование, смена аккаунта и отзыв сессии", async () => {
  for (const [k, v] of Object.entries({
    BOT_TOKEN: token,
    APP_URL: "https://example.invalid",
    SUPABASE_URL: "https://example.invalid",
    SUPABASE_SERVICE_ROLE_KEY: token,
    WEBHOOK_SECRET: token,
    ADMIN_IDS: "101",
    MAIN_ADMIN_ID: "103",
  }))
    vi.stubEnv(k, v);
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  vi.stubEnv("CONTACT_USERNAME", "demo_contact");
  const app = await buildApp();
  onTestFinished(async () => {
    await app.close();
  });
  const login = (initData: string, cookie = "") =>
    app.inject({
      method: "POST",
      url: "/api/session",
      headers: { cookie, "x-loveagency": "1" },
      payload: { initData },
    });
  const admin = await login(signed(101));
  expect(admin.json()).toMatchObject({ admin: true, mainAdmin: false });
  const chief = await login(signed(103));
  expect(chief.json()).toMatchObject({ admin: true, mainAdmin: true });
  const chiefCookie = chief.cookies[0].name + "=" + chief.cookies[0].value;
  expect((await login(signed(103), chiefCookie)).json().mainAdmin).toBe(true);
  expect((await login(signed(104))).json()).toMatchObject({
    admin: false,
    mainAdmin: false,
  });
  const cookie = admin.cookies[0].name + "=" + admin.cookies[0].value;
  expect((await login(signed(101))).statusCode).toBe(401);
  expect((await login(signed(101), cookie)).json().admin).toBe(true);
  expect((await login(signed(102), cookie)).json().admin).toBe(false);
  expect(
    (await app.inject({ url: "/api/admin/stats", headers: { cookie } }))
      .statusCode,
  ).toBe(401);
  const fresh = await login(signed(101, now - 1));
  expect(
    (await login("bad", fresh.cookies[0].name + "=" + fresh.cookies[0].value))
      .statusCode,
  ).toBe(401);
});
