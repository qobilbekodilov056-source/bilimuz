import { expect, test } from "@playwright/test";

test("landing back ignores stale student code and teacher role, including reload", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("bilimuz_student_code", "STALE1"));
  await page.route("**/api/v2/auth/me", route => route.fulfill({
    json: { user: { scope: "teacher", account_type: "teacher" } },
  }));
  await page.goto("/?navigation=origin");
  await page.locator('a[href="/library"]').first().click();
  await expect(page).toHaveURL(/\/library$/);
  // The browser entry must be written before route rendering or immediate reload.
  expect(await page.evaluate(() => history.state?.bilimuzBack?.delta)).toBe(1);
  await page.reload();
  expect(await page.evaluate(() => history.state?.bilimuzBack?.delta)).toBe(1);
  await page.getByRole("link", { name: "Orqaga", exact: true }).click();
  await expect(page).toHaveURL(/\/\?navigation=origin$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/library$/);
  await page.getByRole("link", { name: "Orqaga", exact: true }).click();
  await expect(page).toHaveURL(/\/\?navigation=origin$/);
});

test("reader chapter changes retain origin and nested auth page returns to reader", async ({ page }) => {
  const book = { id: "navigation-fixture", title: "Navigation fixture", subject: "IT", chapter_count: 2, auth_required: true };
  await page.route("**/api/v2/library?**", route => route.fulfill({ json: { items: [book], subjects: [] } }));
  await page.route("**/api/v2/library/navigation-fixture", route => route.fulfill({
    json: { book, chapters: [
      { id: "one", title: "First chapter", content: "One" },
      { id: "two", title: "Second chapter", content: "Two" },
    ], related: [] },
  }));
  await page.goto("/library?catalog=origin");
  await page.locator(".lib-pro-read").first().click();
  await expect(page).toHaveURL(/\/library\/navigation-fixture$/);
  await page.getByRole("button", { name: "Keyingi bob" }).click();
  await expect(page).toHaveURL(/\/library\/navigation-fixture\?ch=two$/);
  await page.locator('.lib-prose a[href="/login"]').click();
  await expect(page).toHaveURL(/\/login$/);
  // Lazy routes can retain the previous screen while their module loads.
  await page.locator(".auth-page").getByRole("link", { name: "Orqaga", exact: true }).click();
  await expect(page).toHaveURL(/\/library\/navigation-fixture\?ch=two$/);
  await expect(page.locator(".lib-reader-tools")).toBeVisible();
  await page.getByRole("link", { name: "Orqaga", exact: true }).click();
  await expect(page).toHaveURL(/\/library\?catalog=origin$/);
});

test("direct entry without known in-app origin has a safe home fallback", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("bilimuz_student_code", "STALE1"));
  await page.goto("/library");
  await page.getByRole("link", { name: "Orqaga", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
});
