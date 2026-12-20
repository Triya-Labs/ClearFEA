// SPDX-License-Identifier: AGPL-3.0-or-later
// E-11 (docs/VERIFICATION.md): a force along a local coordinate system's axes (M16.1, ADR-138),
// through the UI. The model is E-01's 40 × 20 × 10 mm block (e2e/block.py). Its x = 40 mm end is
// fixed and its top face, z = 10 mm, is pulled by 100 N along the x axis of a system turned 45°
// about global z, x along (1, 1, 0). The run's reaction is the force turned back into global axes,
// 100 / √2 = 70.71 N along both x and y. The end and the top face look towards the viewer's
// starting camera. The run's results are then shown in the system's components, Cartesian and
// cylindrical (M16.2, ADR-139).
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { forceLines, newProject, saveWithEnter, unfold } from "./home";

const MODEL = process.env.CLEARFEA_E2E_MODEL ?? "";
const OUT = process.env.CLEARFEA_E2E_OUT ?? "e2e-results";

type Tagged = { tag: number; bbox: number[] };

/** The tag of the one face of the newest geometry whose box is the given one, in metres. */
async function faceWithBox(page: Page, lo: number[], hi: number[]): Promise<number> {
  const list = await page.request.get("/api/geometries");
  expect(list.ok()).toBe(true);
  const { geometries } = (await list.json()) as { geometries: { id: string }[] };
  const newest = geometries[0];
  if (!newest) throw new Error("The API lists no geometry.");
  const reply = await page.request.get(`/api/geometries/${newest.id}/topology`);
  expect(reply.ok()).toBe(true);
  const faces = ((await reply.json()) as { faces: Tagged[] }).faces;
  const close = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) < 1e-6;
  const matches = faces.filter((f) => lo.every((v, i) => close(f.bbox[i], v)) && hi.every((v, i) => close(f.bbox[3 + i], v)));
  expect(matches, `one face with box ${lo} to ${hi}`).toHaveLength(1);
  return (matches[0] as Tagged).tag;
}

/** Clicks a face in the viewer, the way a user does: moves the pointer over the model until the
 * viewer names it under the pointer, then clicks there. */
async function clickFace(page: Page, tag: number): Promise<void> {
  const canvas = page.locator(".viewer-canvas canvas");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("The viewer has no canvas.");
  const hover = page.locator(".viewer-hover");
  for (let i = 1; i < 24; i++) {
    for (let j = 1; j < 24; j++) {
      const x = box.x + (box.width * i) / 24;
      const y = box.y + (box.height * j) / 24;
      await page.mouse.move(x, y);
      if ((await hover.textContent())?.startsWith(`Face ${tag},`)) {
        await page.mouse.click(x, y);
        return;
      }
    }
  }
  throw new Error(`Face ${tag} was not found under the pointer anywhere on the viewer.`);
}

function treeRow(page: Page, label: string): Locator {
  return page.getByRole("navigation", { name: "Simulation tree" }).getByRole("button", { name: new RegExp(`^${label},`) });
}

/** Enter saves the panel's changes (M19.12b); the header then says they are stored. */
async function saved(page: Page): Promise<void> {
  await saveWithEnter(page);
}

test("E-11: a force along a local coordinate system's axes", async ({ page }) => {
  expect(MODEL, "CLEARFEA_E2E_MODEL names the STEP file; run the test with `make e2e`").not.toBe("");

  await test.step("sign in, upload the block and start the setup", async () => {
    await page.goto("/app?sign-in");
    await page.getByLabel("Login").fill("alice");
    await page.getByLabel("Password").fill("alice-local");
    await page.getByRole("button", { name: "Sign in" }).click();
    await newProject(page, "E-11 coordinate systems");
    const geometry = page.getByRole("region", { name: "Geometry", exact: true });
    await geometry.locator('input[type="file"]').setInputFiles({
      name: basename(MODEL),
      mimeType: "application/step",
      buffer: readFileSync(MODEL),
    });
    await expect(geometry.getByText("The file says its length unit is")).toBeVisible({ timeout: 120_000 });
    await geometry.getByRole("button", { name: "Confirm unit" }).click();
    await expect(geometry.getByText("40 × 20 × 10 mm")).toBeVisible();
    await page.getByRole("button", { name: "Start setup" }).click();
    await expect(treeRow(page, "Materials")).toBeVisible();
  });

  await test.step("material", async () => {
    await treeRow(page, "Materials").click();
    await page.getByRole("button", { name: "Add an empty material" }).click();
    const material = page.getByRole("region", { name: "Material", exact: true });
    await material.getByLabel("Young's modulus", { exact: true }).fill("200");
    await material.getByLabel("Young's modulus unit").selectOption("GPa");
    await material.getByLabel("Poisson's ratio", { exact: true }).fill("0.3");
    await saved(page);
  });

  const end = await faceWithBox(page, [0.04, 0, 0], [0.04, 0.02, 0.01]);
  const top = await faceWithBox(page, [0, 0, 0.01], [0.04, 0.02, 0.01]);

  await test.step("fixed support on the x = 40 mm end", async () => {
    await treeRow(page, "Supports").click();
    await page.getByRole("button", { name: "Add a fixed support" }).click();
    await clickFace(page, end);
    const support = page.getByRole("region", { name: "Fixed support", exact: true });
    await support.getByRole("button", { name: "Pick the selected face" }).click();
    await saved(page);
  });

  await test.step("a coordinate system turned 45° about global z", async () => {
    await treeRow(page, "Coordinate systems").click();
    await page.getByRole("button", { name: "Add a coordinate system" }).click();
    const system = page.getByRole("region", { name: "Coordinate system", exact: true });
    await system.getByLabel("Name", { exact: true }).fill("Turned");
    const origin = system.getByRole("group", { name: "Origin (global coordinates)" });
    for (const [axis, value] of [
      ["x", "20"],
      ["y", "10"],
      ["z", "10"],
    ] as const) {
      await origin.getByLabel(axis, { exact: true }).fill(value);
    }
    const x = system.getByRole("group", { name: "x direction" });
    await x.getByLabel("x", { exact: true }).fill("1");
    await x.getByLabel("y", { exact: true }).fill("1");
    await x.getByLabel("z", { exact: true }).fill("0");
    const xy = system.getByRole("group", { name: "A direction in the x-y plane" });
    await xy.getByLabel("x", { exact: true }).fill("-1");
    await xy.getByLabel("y", { exact: true }).fill("1");
    await xy.getByLabel("z", { exact: true }).fill("0");
    await saved(page);
    // The axes as unit vectors, and the triad drawn from the origin on the top face.
    const axes = system.getByLabel("Axes in global components");
    // A table of the three axes' components since M25.5, where each was a line of text.
    const axis = (name: string) => axes.getByRole("row", { name: new RegExp(`^${name}`) }).getByRole("cell");
    await expect(axis("x axis")).toHaveText(["0.7071", "0.7071", "0"]);
    await expect(axis("y axis")).toHaveText(["-0.7071", "0.7071", "0"]);
    await expect(axis("z axis")).toHaveText(["0", "0", "1"]);
    await expect(treeRow(page, "Turned")).toHaveAccessibleName(/complete/);
    await page.screenshot({ path: `${OUT}/e11-coordinate-system.png` });
  });

  await test.step("a force on the top face along the system's x axis", async () => {
    await treeRow(page, "Loads").click();
    await page.getByRole("button", { name: "Add a force" }).click();
    // The end face picked for the support is still selected; start the force's pick afresh.
    await page.getByRole("button", { name: "Clear", exact: true }).click();
    await clickFace(page, top);
    const force = page.getByRole("region", { name: "Force", exact: true });
    await force.getByRole("button", { name: "Pick the selected face" }).click();
    await force.getByLabel("Axes", { exact: true }).selectOption({ label: "Turned" });
    const components = force.getByRole("group", { name: "Force (the system's axes)" });
    for (const [axis, value] of [
      ["x", "100"],
      ["y", "0"],
      ["z", "0"],
    ] as const) {
      await components.getByLabel(`${axis} unit`).selectOption("N");
      await components.getByLabel(axis, { exact: true }).fill(value);
    }
    await saved(page);
    await expect(treeRow(page, "Force 1")).toHaveAccessibleName(/complete/);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: `${OUT}/e11-force.png` });
  });

  await test.step("mesh and run; the reaction is the force in global axes", async () => {
    await treeRow(page, "Mesh 1").click();
    const mesh = page.getByRole("region", { name: "Mesh", exact: true });
    await unfold(mesh, "Advanced");
    await mesh.getByLabel("Global size", { exact: true }).fill("5");
    await mesh.getByLabel("Global size unit").selectOption("mm");
    await saved(page);
    await mesh.getByRole("button", { name: "Generate mesh" }).click();
    await expect(page.getByText(/^Mesh: [\d,]+ elements, [\d,]+ nodes$/)).toBeVisible({ timeout: 120_000 });
    await treeRow(page, "Solver").click();
    const control = page.getByRole("region", { name: "Solver", exact: true });
    await expect(control.getByRole("button", { name: "Run", exact: true })).toBeEnabled({ timeout: 10_000 });
    await control.getByRole("button", { name: "Run", exact: true }).click();
    const settings = page.getByRole("complementary", { name: "Settings" });
    const results = settings.getByRole("region", { name: "Run", exact: true }).getByLabel("Run results");
    await expect(results).toContainText("Von Mises stress, max", { timeout: 180_000 });
    // 100 N along (1, 1, 0) / √2 is 70.71 N along global x and y; the end pulls back.
    await expect.poll(() => forceLines(results)).toMatch(/Reaction, Fixed support 1\s*\(-70\.71, -70\.71, [^,)]+\) N/);
    await page.screenshot({ path: `${OUT}/e11-results.png` });
  });

  await test.step("results in the system's components (M16.2)", async () => {
    const settings = page.getByRole("complementary", { name: "Settings" });
    const legend = page.getByRole("region", { name: "Legend", exact: true });
    // What the model shows is a fold of the run's panel; the ribbon holds the same (M25.7a).
    await unfold(settings, "Show on the model");
    await settings.getByLabel("Quantity").selectOption("displacementX");
    await expect(legend).toContainText("Displacement ux (mm)");
    await settings.getByLabel("Components").selectOption({ label: "Along Turned" });
    await expect(legend).toContainText('Displacement ux, along "Turned" (mm)');
    await page.screenshot({ path: `${OUT}/e11-components.png` });
    await settings.getByLabel("Quantity").selectOption("stressXX");
    await settings.getByLabel("Components").selectOption({ label: "Cylindrical about Turned's z axis" });
    await expect(legend).toContainText('Normal stress σrr, cylindrical about "Turned" (MPa)');
    await page.screenshot({ path: `${OUT}/e11-cylindrical.png` });
  });
});
