import { readFile } from "node:fs/promises";
import { test, expect } from "@playwright/test";

// Opt in with a private two-chair package from assemble_replay.mjs --studio.
const replay = process.env.ATLAS_TEST_REPLAY;
test("inspect a local two-chair reconstruction across Studio and Sandbox", async ({
  page,
}, info) => {
  test.skip(!replay, "Set ATLAS_TEST_REPLAY to a local two-chair .atlas file");
  if (!replay) return;
  test.setTimeout(75000);
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  const posts: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST") posts.push(request.method());
  });
  await page.goto("/studio");
  const input = page.getByLabel("Atlas replay file");
  // Wait for the live viewer after SSR before opening the system file chooser.
  await expect(page.getByText("5.00", { exact: true })).toBeVisible({ timeout: 20000 });
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Open replay" }).click();
  await (await chooser).setFiles(replay);
  const first = page.getByRole("button", { name: /Chair 1 .*points/ });
  const second = page.getByRole("button", { name: /Chair 2 .*points/ });
  await expect(first).toBeVisible({ timeout: 15000 });
  // Locate visible sprite interiors in the rendered canvas, independent of file indices.
  const canvas = page.locator("main canvas");
  async function clickPoint(chair: number) {
    const png = await canvas.screenshot({ scale: "css" });
    const point = await page.evaluate(
      async ({ png, chair }) => {
        const img = new Image();
        img.src = "data:image/png;base64," + png;
        await img.decode();
        const { width, height } = img;
        const ctx = new OffscreenCanvas(width, height).getContext("2d");
        if (!ctx) throw new Error("Missing 2D canvas");
        ctx.drawImage(img, 0, 0);
        const { data } = ctx.getImageData(0, 0, width, height);
        function matches(i: number) {
          const r = data[4 * i] ?? 0,
            g = data[4 * i + 1] ?? 0,
            b = data[4 * i + 2] ?? 0;
          return chair === 1 ? g - r > 65 && b - r > 60 : r - b > 115 && g - b > 70;
        }
        for (let i = 2 * width; i < width * (height - 2); i++) {
          if ([i, i - 2, i + 2, i - 2 * width, i + 2 * width].every(matches))
            return { x: i % width, y: Math.floor(i / width) };
        }
        return null;
      },
      { png: png.toString("base64"), chair },
    );
    if (!point) throw new Error("No visible chair point");
    await canvas.click({ position: point });
  }
  await expect(async () => {
    await clickPoint(2);
    await expect(second).toHaveAttribute("aria-pressed", "true", { timeout: 800 });
  }).toPass({ timeout: 10000 });
  await clickPoint(1);
  await expect(first).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: info.outputPath("both.png") });
  await first.click();
  await first.click();
  await expect(first).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Observed XYZ · scene units")).toBeVisible();
  const center = page.locator("dd").last();
  const before = await center.textContent();
  await page.getByTitle("Focus camera on this object").nth(1).click();
  await expect(second).toHaveAttribute("aria-pressed", "true");
  expect(await center.textContent()).not.toEqual(before);
  await page.getByRole("searchbox").fill("chair 2");
  await expect(first).toHaveCount(0);
  await page.getByRole("searchbox").fill("table");
  await expect(page.getByText("No matches")).toBeVisible();
  await page.getByRole("searchbox").clear();
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export JSON" }).click();
  const json = await readFile(await (await pending).path(), "utf8");
  expect(json).toContain('"video-objects"');
  expect(json).not.toMatch(/membership|splatBytes|poses|intrinsics|\.mp4/);
  await input.setInputFiles({
    name: "broken.atlas",
    mimeType: "application/octet-stream",
    buffer: Buffer.from("bad"),
  });
  await expect(page.getByRole("alert")).toContainText("Could not open replay");
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(second).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("link", { name: "Sandbox" }).click();
  await expect(page.getByText(/% unassigned/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Chair 2 .*views/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("link", { name: "Open Studio" }).click();
  await expect(second).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Observed XYZ · scene units")).toBeVisible();
  await expect(page.getByText("5.00", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("studio.png") });
  await page.getByRole("link", { name: "Sandbox" }).click();
  await page.getByRole("button", { name: "Reset Sandbox" }).click();
  await expect(page.getByText("Observed XYZ · scene units")).toHaveCount(0);
  expect(posts).toEqual([]);
  expect(errors).toEqual([]);
});
