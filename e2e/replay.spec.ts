import { readFile } from "node:fs/promises";
import { test, expect } from "@playwright/test";
import { readSparseMembership } from "../packages/scene-engine/src/membership";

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
  await expect(first).toHaveAttribute("aria-pressed", "false");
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

test("inspect mixed room evidence and pair the downloaded assignments with raw points", async ({
  page,
}, info) => {
  const path = process.env.ATLAS_TEST_ROOM;
  test.skip(
    !path,
    "Set ATLAS_TEST_ROOM to a private room replay with timestamps, a wall and a chair",
  );
  if (!path) return;
  test.setTimeout(75000);
  await page.goto("/studio");
  await expect(page.getByText("5.00", { exact: true })).toBeVisible({ timeout: 20000 });
  await page.getByLabel("Atlas replay file").setInputFiles(path);
  const chair = page.getByRole("button", { name: /Chair 1 .*points/ });
  await expect(chair).toBeVisible();
  const surfaces = page.getByRole("heading", { name: /Surfaces \(/ });
  await expect(surfaces).toHaveCount(1);
  await page.getByRole("button", { name: /furniture \(/i }).click();
  await expect(surfaces).toHaveCount(0);
  await chair.click();
  await expect(page.getByText(/Times \(s\)/)).toBeVisible();
  await page.getByRole("button", { name: /All \(/ }).click();
  await expect(surfaces).toHaveCount(1);
  const getFile = async (name: string) => {
    const pending = page.waitForEvent("download");
    await page.getByRole("button", { name, exact: true }).click();
    const file = await pending;
    if (process.env.ATLAS_KEEP_REPLAY_EXPORTS === "1") {
      await file.saveAs(info.outputPath(file.suggestedFilename()));
    }
    return readFile(await file.path());
  };
  const json = (await getFile("Export JSON")).toString();
  expect(json).not.toMatch(/splatBytes|membership|poses|intrinsics|\.mp4/);
  const payload = JSON.parse(json);
  expect(payload.schema).toBe("atlas.video-scene.v1");
  const sidecar = await getFile("Export membership");
  const raw = await getFile("Export SPLAT");
  const source = await readFile(path);
  const offset = 12 + source.readUInt32LE(8);
  expect(raw.equals(source.subarray(offset, offset + raw.length))).toBe(true);
  const decoded = await readSparseMembership(sidecar, raw);
  const collection = payload.spatialScene.videoObjects;
  expect(decoded.geometryHash).toBe(collection.geometryHash);
  expect(decoded.objectIds).toEqual(collection.objects.map((o: { id: string }) => o.id));
  const counts = new Uint32Array(decoded.objectIds.length);
  for (const ordinal of decoded.membership)
    if (ordinal) counts[ordinal - 1] = (counts[ordinal - 1] ?? 0) + 1;
  expect([...counts]).toEqual(
    collection.objects.map((o: { memberCount: number }) => o.memberCount),
  );
  await page.screenshot({ path: info.outputPath("room.png") });
  const distance = page.getByText("Camera Distance", { exact: true }).locator("+ span");
  const before = Number(await distance.textContent());
  await page.locator("aside").last().getByRole("button", { name: "Focus", exact: true }).click();
  await expect.poll(async () => Number(await distance.textContent())).toBeLessThan(before);
  await expect
    .poll(async () => {
      const current = await distance.textContent();
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      return current === (await distance.textContent()) && Number(current) < before * 0.5;
    })
    .toBeTruthy();
  await page.screenshot({ path: info.outputPath("focus.png") });
  await page.getByRole("button", { name: /Wall 1 .*points/ }).click();
  await page.getByRole("link", { name: "Sandbox" }).click();
  await expect(page.getByRole("button", { name: /Wall 1 .*views/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});
