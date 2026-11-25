import { test, expect } from "@playwright/test";

test("application starts and renders the developer sandbox", async ({ page }) => {
  await page.goto("/");

  await expect(page).toHaveURL(/\/sandbox$/);
  await expect(page.locator("h1")).toHaveText("Developer Sandbox");
  await expect(page.locator("body")).toContainText("Atlas Spatial Pipeline Inspector");
});

test("navigates to Atlas Studio workspace and back", async ({ page }) => {
  await page.goto("/sandbox");
  await page.getByRole("link", { name: "Open Studio" }).click();

  await expect(page).toHaveURL(/\/studio$/);
  await expect(page.locator("h1")).toHaveText("Atlas Studio");
  await expect(page.locator("body")).toContainText("Scene Outliner");
  await expect(page.locator("body")).toContainText("Spatial Inspector");

  await page.getByRole("link", { name: "Sandbox" }).click();
  await expect(page).toHaveURL(/\/sandbox$/);
});
