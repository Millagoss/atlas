import { test, expect } from "@playwright/test";

test("application starts and renders the developer sandbox", async ({ page }) => {
  await page.goto("/");

  await expect(page).toHaveURL(/\/sandbox$/);
  await expect(page.locator("h1")).toHaveText("Developer Sandbox");
  await expect(page.locator("body")).toContainText("Atlas Spatial Pipeline Inspector");
});
