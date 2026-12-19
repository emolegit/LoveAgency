import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests",
  testMatch: "*.spec.ts",
  workers: 1,
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
  use: {
    baseURL: "http://127.0.0.1:4173",
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    locale: "ru-RU",
  },
  webServer: [4173, 4174].map((port) => ({
    command:
      "node --import tsx apps/api/index.ts --demo" +
      (port === 4174 ? "-admin" : ""),
    env: { PORT: String(port) },
    url: "http://127.0.0.1:" + port,
  })),
});
