import { test, expect } from "@playwright/test";
test("Каталог, галерея, черновик Telegram", async ({ page }) => {
  await page.addInitScript(() =>
    Object.assign(window, {
      Telegram: {
        WebApp: {
          ready() {},
          expand() {},
          initData: "fixture",
          isVersionAtLeast: () => false,
          openTelegramLink: (url: string) => (document.title = url),
        },
      },
    }),
  );
  await page.goto("/");
  await expect(page.getByRole("article")).toHaveCount(4);
  await expect(page.getByText("Админ")).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  await expect
    .poll(() =>
      page
        .locator("article img")
        .first()
        .evaluate((el: HTMLImageElement) => el.naturalWidth),
    )
    .toBeGreaterThan(0);
  await page.screenshot({ path: ".local/catalog.png" });
  await page.getByText("Подробнее").first().click();
  await page.getByLabel("На весь экран").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Следующее фото").click();
  await expect(dialog.getByText("2 / 2")).toBeVisible();
  await dialog.getByLabel("Закрыть фото").click();
  await page.screenshot({ path: ".local/profile.png" });
  await page.getByText("Заказать").click();
  const dest = new URL(await page.title());
  expect(dest.pathname).toBe("/angelsmertiiii");
  expect(dest.searchParams.get("text")).toContain("№1042, Мира");
  await page.getByLabel("Назад").click();
  await expect(page.getByRole("article")).toHaveCount(4);
});
test("Администратор и поиск", async ({ page }) => {
  await page.goto("http://127.0.0.1:4174/");
  await page.getByText("Админ").click();
  await page.getByLabel("Поиск анкет").fill("Ева");
  await expect(page.getByText(/Ева/)).toBeVisible();
  await expect(page.getByText(/Мира/)).toHaveCount(0);
  await page.screenshot({ path: ".local/admin.png" });
});
test("Черновик, фото, проверка, публикация, скрытие и удаление", async ({
  page,
}) => {
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto("http://127.0.0.1:4174/");
  await page.getByText("Админ").click();
  await page.getByText("Добавить", { exact: true }).click();
  await page.getByLabel("Имя", { exact: true }).fill("Лина");
  await page.getByLabel("Возраст").fill("26");
  await page.getByLabel("Город").fill("Москва");
  await page.getByLabel("Краткое описание").fill("Акварель и путешествия");
  await page.getByLabel(/Совершеннолетие/).check();
  await page.getByLabel(/Получено согласие/).check();
  const save = page.getByRole("button", { name: "Сохранить", exact: true });
  await save.click();
  await expect(page.getByText("Сохранено · Черновик")).toBeVisible();
  await page
    .locator("input[type=file]")
    .setInputFiles(["tests/fixtures/0.webp", "tests/fixtures/1.webp"]);
  await expect(page.getByText("Фотографии сохранены")).toBeVisible();
  await page.getByLabel("Переместить раньше").last().click();
  for (const [value, name] of [
    ["review", "На проверке"],
    ["approved", "Одобрена"],
    ["published", "Опубликована"],
    ["hidden", "Скрыта"],
  ]) {
    await page.getByLabel("Статус после сохранения").selectOption(value);
    await save.click();
    await expect(page.getByText("Сохранено · " + name)).toBeVisible();
  }
  await page.getByText("Удалить анкету", { exact: true }).click();
  await expect(page.getByLabel("Поиск анкет")).toBeVisible();
});
test("Узкий экран, пустой каталог и повтор после ошибки", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  let failed = false;
  await page.route("**/api/profiles?*", (route) => {
    if (failed) return route.fulfill({ json: { total: 0, items: [] } });
    failed = true;
    return route.fulfill({ status: 503, json: { error: "ошибка" } });
  });
  await page.goto("/");
  await page.getByText("Повторить").click();
  await expect(page.getByText("Пока нет доступных анкет")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
});
