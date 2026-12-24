// SPDX-License-Identifier: AGPL-3.0-or-later
// E-20 (docs/VERIFICATION.md): a pick belongs to the tool it was made for (M22.31, ADR-415), through
// the UI and in both directions. The model is E-01's 40 × 20 × 10 mm block, split by the plane
// x = 20 mm before the setup is started, which opens the new preparation; Start setup then opens the
// analysis type. A face picked for Defeature is not the next support's, and the support's face is
// not offered to Defeature. A face size takes the faces clicked, none of which the next pressure
// takes, and the pressure's face is not the next size's. The setup stored says the same.
//
// Nothing here waits on a time that depends on the machine's speed: every wait is for a state the
// screen reaches, with a generous upper bound.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { newProject, ribbonCommand, saveWithEnter } from "./home";

test.use({ actionTimeout: 30_000 });

const MODEL = process.env.CLEARFEA_E2E_MODEL ?? "";
const OUT = process.env.CLEARFEA_E2E_OUT ?? "e2e-results";

type Tagged = { tag: number; bbox: number[] };

/** What the API answers to a read as the signed-in user. */
async function read<T>(page: Page, path: string): Promise<T> {
  const reply = await page.request.get(path);
  expect(reply.ok(), path).toBe(true);
  return (await reply.json()) as T;
}

/** The tag of the one face whose box is the given one, in metres. */
function faceWithBox(faces: readonly Tagged[], lo: number[], hi: number[]): number {
  const close = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) < 1e-6;
  const matches = faces.filter((f) => lo.every((v, i) => close(f.bbox[i], v)) && hi.every((v, i) => close(f.bbox[3 + i], v)));
  expect(matches, `one face with box ${lo} to ${hi}`).toHaveLength(1);
  return (matches[0] as Tagged).tag;
}

/** Clicks a face as a user does: moves over the model until the viewer names it under the pointer. */
async function clickFace(page: Page, tag: number): Promise<void> {
  const canvas = page.locator(".viewer-canvas canvas");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("The viewer has no canvas.");
  const hover = page.locator(".viewer-hover");
  const steps = 24;
  for (let i = 1; i < steps; i++) {
    for (let j = 1; j < steps; j++) {
      const x = box.x + (box.width * i) / steps;
      const y = box.y + (box.height * j) / steps;
      await page.mouse.move(x, y);
      if ((await hover.textContent())?.startsWith(`Face ${tag},`)) {
        await page.mouse.click(x, y);
        return;
      }
    }
  }
  throw new Error(`Face ${tag} was not found under the pointer anywhere on the viewer.`);
}

/** Presses a command of the ribbon, on its workspace's tab. */
async function command(page: Page, workspace: string, tab: string, name: string): Promise<void> {
  await page
    .getByRole("banner")
    .getByRole("tablist", { name: "Workspaces", exact: true })
    .getByRole("tab", { name: new RegExp(`^${workspace}(,|$)`) })
    .click();
  await page.getByRole("toolbar", { name: "Ribbon", exact: true }).getByRole("tab", { name: tab, exact: true }).click();
  await (await ribbonCommand(page, name)).click();
}

test("E-20: faces picked for one tool are not the next one's", async ({ page }) => {
  expect(MODEL, "CLEARFEA_E2E_MODEL names the STEP file; run the test with `make e2e`").not.toBe("");
  // An import and a prepare job through the worker.
  test.setTimeout(6 * 60_000);
  const tree = page.getByRole("navigation", { name: "Simulation tree" });
  const card = (name: string): Locator => page.getByRole("region", { name, exact: true });

  await test.step("sign in and upload the block", async () => {
    await page.goto("/app?sign-in");
    await page.getByLabel("Login").fill("bob");
    await page.getByLabel("Password").fill("bob-local");
    await page.getByRole("button", { name: "Sign in" }).click();
    await newProject(page, "E-20 picks");
    const geometry = card("Geometry");
    await geometry.locator('input[type="file"]').setInputFiles({ name: basename(MODEL), mimeType: "application/step", buffer: readFileSync(MODEL) });
    await expect(geometry.getByText("The file says its length unit is")).toBeVisible({ timeout: 120_000 });
    await geometry.getByRole("button", { name: "Confirm unit" }).click();
    await expect(page.getByRole("button", { name: "Start setup" })).toBeEnabled();
  });

  await test.step("a preparation applied before the setup opens, so that the viewer shows it", async () => {
    await command(page, "Prepare", "Geometry", "Split by plane");
    const split = card("Split by plane");
    await split.getByLabel("x", { exact: true }).fill("20");
    await split.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(card("Preparation")).toContainText("Preparation 2 · Split by plane", { timeout: 180_000 });
    await expect(split).toHaveCount(0);
    await page.screenshot({ path: `${OUT}/e20-preparation.png` });
  });

  await test.step("Start setup opens the analysis type in its place", async () => {
    await page.getByRole("button", { name: "Start setup" }).click();
    await expect(card("Analysis settings").getByLabel("Analysis type")).toHaveValue("linear_static");
    await expect(card("Preparation")).toHaveCount(0);
    await page.screenshot({ path: `${OUT}/e20-started.png` });
  });

  const { geometries } = await read<{ geometries: { id: string }[] }>(page, "/api/geometries");
  const geometryId = geometries[0]?.id;
  const { currentPreparationId } = await read<{ currentPreparationId: string }>(page, `/api/geometries/${geometryId}/preparations`);
  const { faces } = await read<{ faces: Tagged[] }>(page, `/api/geometries/${geometryId}/preparations/${currentPreparationId}/topology`);
  const end = faceWithBox(faces, [0.04, 0, 0], [0.04, 0.02, 0.01]);
  const top = faceWithBox(faces, [0.02, 0, 0.01], [0.04, 0.02, 0.01]);
  const other = faceWithBox(faces, [0, 0, 0.01], [0.02, 0.02, 0.01]);
  const holds = (item: Locator, tags: number[]) =>
    expect(item.getByTitle(`Faces ${[...tags].sort((a, b) => a - b).join(", ")}`, { exact: true })).toBeVisible();

  await test.step("a face picked for Defeature is not the next support's", async () => {
    await command(page, "Prepare", "Geometry", "Defeature");
    const defeature = card("Defeature");
    await defeature.getByLabel("Remove", { exact: true }).selectOption("faces");
    await clickFace(page, top);
    await defeature.getByRole("button", { name: "Use the selected faces" }).click();
    await expect(defeature.locator(`[data-faces="${top}"]`)).toBeVisible();

    await command(page, "Model", "Supports", "Fixed");
    const support = card("Fixed support");
    await expect(support.getByText("Click the faces", { exact: true })).toBeVisible();
    await page.screenshot({ path: `${OUT}/e20-support-after-defeature.png` });
    await clickFace(page, end);
    await holds(support, [end]);
    await saveWithEnter(page);
  });

  await test.step("and the support's face is not offered to Defeature", async () => {
    await expect(card("Fixed support")).toBeVisible();
    await command(page, "Prepare", "Geometry", "Defeature");
    const defeature = card("Defeature");
    await defeature.getByLabel("Remove", { exact: true }).selectOption("faces");
    await expect(defeature.getByRole("button", { name: "Use the selected faces" })).toBeDisabled();
    await page.screenshot({ path: `${OUT}/e20-defeature-after-support.png` });
  });

  await test.step("a face size takes the faces clicked, and the next pressure none of them", async () => {
    await command(page, "Prepare", "Mesh", "Face size");
    const size = card("Local mesh size");
    await expect(size.getByText("Click the faces", { exact: true })).toBeVisible();
    await clickFace(page, top);
    await clickFace(page, end);
    await holds(size, [top, end]);
    await size.getByLabel("Size", { exact: true }).fill("0.8");
    await page.screenshot({ path: `${OUT}/e20-face-size.png` });
    await saveWithEnter(page);

    await command(page, "Model", "Loads", "Pressure");
    const pressure = card("Pressure");
    await expect(pressure.getByText("Click the faces", { exact: true })).toBeVisible();
    await page.screenshot({ path: `${OUT}/e20-pressure-after-size.png` });
    await clickFace(page, other);
    await holds(pressure, [other]);
    await pressure.getByLabel("Magnitude", { exact: true }).fill("1");
    await saveWithEnter(page);
  });

  await test.step("and the pressure's face is not the next size's", async () => {
    await command(page, "Prepare", "Mesh", "Face size");
    await expect(card("Local mesh size").getByText("Click the faces", { exact: true })).toBeVisible();
    await page.screenshot({ path: `${OUT}/e20-size-after-pressure.png` });
    await tree.getByRole("button", { name: /^Pressure 1,/ }).click();
    await holds(card("Pressure"), [other]);
  });

  await test.step("the setup stored holds each pick once", async () => {
    type Stored = { spec: { supports: { faces: number[] }[]; loads: { faces: number[] }[]; mesh: { local?: { tags: number[] }[] } } };
    const project = /\/app\/p\/([^/?]+)/.exec(page.url())?.[1];
    // Leaving the empty size stored it; the read is asked again until it has arrived.
    await expect
      .poll(async () => {
        const { simulations } = await read<{ simulations: Stored[] }>(page, `/api/simulations?projectId=${project}`);
        const spec = simulations[0]?.spec;
        return [spec?.supports.map((s) => s.faces), spec?.loads.map((l) => l.faces), spec?.mesh.local?.map((l) => l.tags)];
      })
      .toEqual([[[end]], [[other]], [[top, end].sort((a, b) => a - b), []]]);
  });
});
