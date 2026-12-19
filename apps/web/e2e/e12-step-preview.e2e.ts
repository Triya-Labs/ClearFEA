// SPDX-License-Identifier: AGPL-3.0-or-later
// E-12 (docs/VERIFICATION.md): the STEP preview in the browser (M16.3, ADR-117, ADR-140). A STEP
// file with a header and no data is refused before upload, so the API never sees it. E-01's
// 40 × 20 × 10 mm block (e2e/block.py) is read by the browser's own OpenCASCADE, whose picture and
// facts show while the server imports it; the import's answers to the geometry's poll are held back
// for a few seconds so the preview stays on screen to be checked. Then the import's own facts take
// over, as in E-01.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { expect, test } from "@playwright/test";
import { newProject } from "./home";

const MODEL = process.env.CLEARFEA_E2E_MODEL ?? "";
const OUT = process.env.CLEARFEA_E2E_OUT ?? "e2e-results";

/** A STEP file with its header and an empty DATA section: nothing for OpenCASCADE to read. */
const EMPTY = [
  "ISO-10303-21;",
  "HEADER;",
  "FILE_DESCRIPTION((''),'2;1');",
  "FILE_NAME('empty','',(''),(''),'','','');",
  "FILE_SCHEMA(('AUTOMOTIVE_DESIGN'));",
  "ENDSEC;",
  "DATA;",
  "ENDSEC;",
  "END-ISO-10303-21;",
  "",
].join("\n");

test("E-12: a STEP file read in the browser before its upload", async ({ page }) => {
  expect(MODEL, "CLEARFEA_E2E_MODEL names the STEP file; run the test with `make e2e`").not.toBe("");

  await test.step("sign in and open a new project", async () => {
    await page.goto("/app?sign-in");
    await page.getByLabel("Login").fill("alice");
    await page.getByLabel("Password").fill("alice-local");
    await page.getByRole("button", { name: "Sign in" }).click();
    await newProject(page, "E-12 STEP preview");
  });

  const geometry = page.getByRole("region", { name: "Geometry", exact: true });

  await test.step("an empty STEP file is refused before upload", async () => {
    const uploads: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && new URL(request.url()).pathname === "/api/geometries") uploads.push(request.url());
    });
    await geometry.locator('input[type="file"]').setInputFiles({
      name: "empty.step",
      mimeType: "application/step",
      buffer: Buffer.from(EMPTY),
    });
    await expect(geometry.getByRole("alert")).toContainText("empty.step: This STEP file could not be read", { timeout: 60_000 });
    expect(uploads).toEqual([]);
    await page.screenshot({ path: `${OUT}/e12-refused.png` });
  });

  await test.step("the block's preview shows while the server imports it", async () => {
    // The geometry's poll waits five seconds, so the import cannot end before the preview is seen.
    await page.route(/\/api\/geometries\/[^/?]+$/, async (route) => {
      await new Promise((done) => setTimeout(done, 5_000));
      await route.continue();
    });
    await geometry.locator('input[type="file"]').setInputFiles({
      name: basename(MODEL),
      mimeType: "application/step",
      buffer: readFileSync(MODEL),
    });
    const preview = geometry.getByRole("region", { name: "Preview" });
    await expect(preview).toBeVisible({ timeout: 60_000 });
    await expect(preview).toContainText("Bodies, faces1, 6");
    await expect(preview).toContainText("Model size40 × 20 × 10 mm");
    await expect(preview).toContainText("Volume8000 mm³");
    await expect(preview).toContainText("Its header names mm as the length unit.");
    await expect(page.locator(".viewer-hover")).toHaveText("Preview read in your browser");
    await page.screenshot({ path: `${OUT}/e12-preview.png` });
    await page.unroute(/\/api\/geometries\/[^/?]+$/);
  });

  await test.step("the import's own facts take over", async () => {
    await expect(geometry.getByText("The file says its length unit is")).toBeVisible({ timeout: 120_000 });
    await expect(geometry.getByRole("region", { name: "Preview" })).toHaveCount(0);
    await geometry.getByRole("button", { name: "Confirm unit" }).click();
    await expect(geometry.getByText("40 × 20 × 10 mm")).toBeVisible();
    await page.screenshot({ path: `${OUT}/e12-imported.png` });
  });
});
