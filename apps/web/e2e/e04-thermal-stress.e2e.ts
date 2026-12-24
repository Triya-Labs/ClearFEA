// SPDX-License-Identifier: AGPL-3.0-or-later
// E-04 (docs/VERIFICATION.md): a thermal stress analysis from upload to results, through the UI
// (M5.4). The setup takes the thermal stress analysis type and its stress-free temperature, a
// material with both elastic and thermal values, a support, a fixed temperature and convection; the run
// shows its stresses on the deformed shape and its temperatures, heat flows and heat balance,
// and the temperature can be drawn from the same result. Since M5.5 the material's conductivity
// and Young's modulus are also given as tables against temperature, which the run uses. Since
// M21.14 (ADR-293) the same block runs again with its temperatures given by a formula, T = 20 +
// 2.5 x (°C, x in mm, 20 °C to 120 °C along the block) in place of the thermal step: a formula that
// does not read is shown so, the thermal loads are marked until deleted, and the run shows the
// temperatures it took, with no heat flows, and the run list says what changed.
//
// The model is E-01's 40 × 20 × 10 mm block (e2e/block.py). Its top face, z = 10 mm, is held at
// 120 °C, and its x = 40 mm end is fixed and cooled by convection to 20 °C, the stress-free
// temperature. (Two fixed temperatures on faces that share an edge are refused, ADR-064.) Both
// faces look towards the viewer's starting camera, as in E-01. The test signs in as the second
// seeded user, as E-03 does, after it.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { newProject, saveWithEnter, unfold } from "./home";

const MODEL = process.env.CLEARFEA_E2E_MODEL ?? "";
const OUT = process.env.CLEARFEA_E2E_OUT ?? "e2e-results";

type Face = { tag: number; bbox: number[] };

/** The tag of the one face of the newest geometry whose box is the given one, in metres. */
async function faceWithBox(page: Page, lo: number[], hi: number[]): Promise<number> {
  const list = await page.request.get("/api/geometries");
  expect(list.ok()).toBe(true);
  const { geometries } = (await list.json()) as { geometries: { id: string }[] };
  const newest = geometries[0];
  if (!newest) throw new Error("The API lists no geometry.");
  const reply = await page.request.get(`/api/geometries/${newest.id}/topology`);
  expect(reply.ok()).toBe(true);
  const { faces } = (await reply.json()) as { faces: Face[] };
  const close = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) < 1e-6;
  const matches = faces.filter(
    (face) => lo.every((v, i) => close(face.bbox[i], v)) && hi.every((v, i) => close(face.bbox[3 + i], v)),
  );
  expect(matches, `one face with box ${lo} to ${hi}`).toHaveLength(1);
  return (matches[0] as Face).tag;
}

/** Clicks the face in the viewer the way a user does: moves the pointer until the viewer names it. */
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
      if (((await hover.textContent()) ?? "").startsWith(`Face ${tag},`)) {
        await page.mouse.click(x, y);
        return;
      }
    }
  }
  throw new Error(`Face ${tag} was not found under the pointer anywhere on the viewer.`);
}

/** Opens a row of the simulation tree by its label. */
function treeRow(page: Page, label: string): Locator {
  return page.getByRole("navigation", { name: "Simulation tree" }).getByRole("button", { name: new RegExp(`^${label},`) });
}

/** Enter saves the panel's changes (M19.12b); the header then says they are stored. */
async function saved(page: Page): Promise<void> {
  await saveWithEnter(page);
}

test("E-04: a thermal stress analysis from upload to results", async ({ page }) => {
  expect(MODEL, "CLEARFEA_E2E_MODEL names the STEP file; run the test with `make e2e`").not.toBe("");

  await test.step("sign in", async () => {
    await page.goto("/app?sign-in");
    await page.getByLabel("Login").fill("bob");
    await page.getByLabel("Password").fill("bob-local");
    await page.getByRole("button", { name: "Sign in" }).click();
    await newProject(page, "E-04 thermal block");
  });

  await test.step("upload the block and start the setup", async () => {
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
    await expect(treeRow(page, "Analysis settings")).toBeVisible();
  });

  const settings = page.getByRole("complementary", { name: "Settings" });

  await test.step("choose a thermal stress analysis and its stress-free temperature", async () => {
    await treeRow(page, "Analysis settings").click();
    const analysis = settings.getByRole("region", { name: "Analysis settings", exact: true });
    await analysis.getByLabel("Analysis type", { exact: true }).selectOption({ label: "Thermal stress" });
    await expect(analysis.getByText("Enter the stress-free temperature.")).toBeVisible();
    await analysis.getByLabel("Stress-free temperature", { exact: true }).fill("20");
    await expect(analysis.getByLabel("Stress-free temperature unit")).toHaveValue("°C");
    await saved(page);
    await expect(treeRow(page, "Analysis settings")).toHaveAccessibleName("Analysis settings, complete");
    await page.screenshot({ path: `${OUT}/e04-analysis.png` });
  });

  await test.step("a material with elastic and thermal values", async () => {
    await treeRow(page, "Materials").click();
    await page.getByRole("button", { name: "Add an empty material" }).click();
    const material = page.getByRole("region", { name: "Material", exact: true });
    await material.getByLabel("Name", { exact: true }).fill("Steel");
    await material.getByLabel("Young's modulus", { exact: true }).fill("200");
    await material.getByLabel("Young's modulus unit").selectOption("GPa");
    await material.getByLabel("Poisson's ratio", { exact: true }).fill("0.3");
    await material.getByLabel("Thermal expansion", { exact: true }).fill("12");
    await material.getByLabel("Thermal expansion unit").selectOption("µm/(m·K)");
    await material.getByLabel("Thermal conductivity", { exact: true }).fill("45");
    await material.getByLabel("Thermal conductivity unit").selectOption("W/(m·K)");
    await saved(page);
  });

  await test.step("conductivity and Young's modulus against temperature (M5.5)", async () => {
    const material = page.getByRole("region", { name: "Material", exact: true });
    // The tables are a folded group of the material's panel, and a table's editor a dialog (M25.5).
    await material.getByRole("button", { name: /^Against temperature/ }).click();
    const rows = async (property: string, values: [string, string][], units: Record<string, string>, picture?: string) => {
      const noun = property.startsWith("Young") ? property : property.charAt(0).toLowerCase() + property.slice(1);
      await material.getByRole("button", { name: `Vary ${noun} with temperature` }).click();
      const table = page.getByRole("dialog", { name: `${property} against temperature` });
      for (const [k, [temperature, value]] of values.entries()) {
        await table.getByLabel(`Row ${k + 1} temperature`).fill(temperature);
        await table.getByLabel(`Row ${k + 1} ${property}`).fill(value);
      }
      for (const [label, unit] of Object.entries(units)) await expect(table.getByLabel(label)).toHaveValue(unit);
      if (picture !== undefined) await page.screenshot({ path: picture });
      await table.getByRole("button", { name: "Done" }).click();
      await expect(table).toHaveCount(0);
    };
    await rows(
      "Thermal conductivity",
      [
        ["20", "52"],
        ["200", "45"],
      ],
      { "Thermal conductivity table temperature unit": "°C", "Thermal conductivity table unit": "W/(m·K)" },
    );
    await rows(
      "Young's modulus",
      [
        ["20", "200"],
        ["200", "186"],
      ],
      { "Young's modulus table unit": "GPa" },
      `${OUT}/e04-material-table.png`,
    );
    await saved(page);
    await expect(treeRow(page, "Steel")).toHaveAccessibleName("Steel, complete");
    await page.screenshot({ path: `${OUT}/e04-material-tables.png` });
  });

  const end = await faceWithBox(page, [0.04, 0, 0], [0.04, 0.02, 0.01]);
  const top = await faceWithBox(page, [0, 0, 0.01], [0.04, 0.02, 0.01]);
  const selection = page.getByRole("region", { name: "Selected faces", exact: true });

  await test.step("fixed support and convection on the end", async () => {
    await clickFace(page, end);
    await expect(selection).toContainText(`1 face selected: ${end}`);
    await treeRow(page, "Supports").click();
    await page.getByRole("button", { name: "Add a fixed support" }).click();
    await saved(page);

    // Both kinds of load are offered; a uniform temperature change is not.
    await treeRow(page, "Loads").click();
    const loads = settings.getByRole("region", { name: "Loads", exact: true });
    await expect(loads.getByRole("button", { name: "Add a pressure", exact: true })).toBeVisible();
    await expect(loads.getByRole("button", { name: "Add a temperature change" })).toHaveCount(0);
    await loads.getByRole("button", { name: "Add convection" }).click();
    const convection = page.getByRole("region", { name: "Convection", exact: true });
    // The end face is the support's: the convection takes the next click (M22.21).
    await clickFace(page, end);
    await expect(convection.getByTitle(`Faces ${end}`, { exact: true })).toBeVisible();
    await convection.getByLabel("Name", { exact: true }).fill("Cooled end");
    await convection.getByLabel("Convection coefficient", { exact: true }).fill("1000");
    await convection.getByLabel("Convection coefficient unit").selectOption("W/(m²·K)");
    await convection.getByLabel("Ambient temperature", { exact: true }).fill("20");
    await saved(page);
  });

  await test.step("120 °C on the top", async () => {
    await selection.getByRole("button", { name: "Clear" }).click();
    await clickFace(page, top);
    await expect(selection).toContainText(`1 face selected: ${top}`);
    await treeRow(page, "Loads").click();
    await page.getByRole("button", { name: "Add a fixed temperature" }).click();
    const fixed = page.getByRole("region", { name: "Fixed temperature", exact: true });
    await fixed.getByLabel("Name", { exact: true }).fill("Hot top");
    await fixed.getByLabel("Temperature", { exact: true }).fill("120");
    await saved(page);
  });

  await test.step("mesh", async () => {
    await treeRow(page, "Mesh 1").click();
    const mesh = page.getByRole("region", { name: "Mesh", exact: true });
    await unfold(mesh, "Advanced");
    await mesh.getByLabel("Global size", { exact: true }).fill("5");
    await mesh.getByLabel("Global size unit").selectOption("mm");
    await saved(page);
    await mesh.getByRole("button", { name: "Generate mesh" }).click();
    await expect(page.getByText(/^Mesh: [\d,]+ elements, [\d,]+ nodes$/)).toBeVisible({ timeout: 120_000 });
  });

  const run = settings.getByRole("region", { name: "Run", exact: true });
  const legend = page.getByRole("region", { name: "Legend", exact: true });

  await test.step("run and see the stresses on the deformed shape", async () => {
    await treeRow(page, "Solver").click();
    await expect(page.getByRole("region", { name: "Solver", exact: true }).getByRole("region", { name: "Before running", exact: true })).toHaveCount(0);
    await page.getByRole("region", { name: "Solver", exact: true }).getByRole("button", { name: "Run", exact: true }).click();
    const results = run.getByLabel("Run results");
    await expect(results).toContainText("Von Mises stress, max", { timeout: 180_000 });
    // A finished run offers Results and moves nowhere by itself (SPEC 13.2 rule 4): take the offer.
    await page.getByRole("button", { name: "Go to Results", exact: true }).click();
    await expect(legend).toContainText("Von Mises stress (MPa)", { timeout: 60_000 });
    await expect(legend).toContainText("Deformed shape, scale ×");
    // No load is applied, so the support's forces balance each other node by node (ADR-067).
    const balance = /Out of balance.*force ([\d.e+-]+) % of [\d.]+ N, moment ([\d.e+-]+) % of [\d.]+ N·mm/;
    await expect(results).toContainText(balance);
    const [, force, moment] = balance.exec((await results.textContent()) ?? "") ?? [];
    expect(Number(force)).toBeLessThan(0.1);
    expect(Number(moment)).toBeLessThan(0.1);
    await page.screenshot({ path: `${OUT}/e04-stress.png` });
  });

  await test.step("the same run's temperatures, heat flows and heat balance", async () => {
    const thermal = run.getByLabel("Thermal results");
    // The fixed temperature is the highest; the result keeps five significant digits.
    await expect(thermal).toContainText(/Temperature, max\s*120 °C/);
    await expect(thermal).toContainText("Temperature, min");
    // What the top takes in, the cooled end gives off.
    const flows = /Heat flow, Cooled end\s*([\d.]+) W out.*Heat flow, Hot top\s*([\d.]+) W in/;
    await expect(thermal).toContainText(flows);
    const [, out, into] = flows.exec((await thermal.textContent()) ?? "") ?? [];
    expect(Number(out)).toBeGreaterThan(0);
    expect(Math.abs(Number(out) - Number(into)) / Number(into)).toBeLessThan(0.001);
    const balance = /Out of balance\s*([\d.e+-]+) %/;
    await expect(thermal).toContainText(balance);
    expect(Number(balance.exec((await thermal.textContent()) ?? "")?.[1])).toBeLessThan(0.1);
    await thermal.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/e04-thermal.png` });
  });

  await test.step("draw the temperature of the same result", async () => {
    // What the model shows is a fold of the run's panel; the ribbon holds the same (M25.7a).
    await unfold(settings, "Show on the model");
    await settings.getByLabel("Quantity").selectOption("temperature");
    await expect(legend).toContainText("Temperature (°C)");
    await expect(legend).toContainText("Deformed shape, scale ×");
    await page.screenshot({ path: `${OUT}/e04-temperature.png` });
    // The export is a fold of the run's panel (M25.7a).
    await unfold(settings, "Export");
    const exports = settings.getByRole("region", { name: "Export", exact: true });
    await expect(exports.getByRole("button", { name: "Reactions and loads (CSV)" })).toBeVisible();
    await expect(exports.getByRole("button", { name: "Heat flows (CSV)" })).toBeVisible();
  });

  await test.step("the temperatures given by a formula instead (M21.14)", async () => {
    await treeRow(page, "Analysis settings").click();
    const analysis = settings.getByRole("region", { name: "Analysis settings", exact: true });
    await expect(analysis.getByLabel("Temperatures", { exact: true })).toHaveValue("thermal_step");
    await page.screenshot({ path: `${OUT}/e04-temperatures-thermal-step.png` });
    await analysis.getByLabel("Temperatures", { exact: true }).selectOption({ label: "Given by a formula" });
    await expect(analysis.getByText("Enter the temperature formula.")).toBeVisible();
    await expect(analysis.getByLabel("Unit of x, y and z")).toHaveValue("mm");
    await expect(analysis.getByLabel("Unit of T")).toHaveValue("°C");
    const formula = analysis.getByLabel("Temperature formula T(x, y, z)");
    await formula.fill("20 + 2.5x");
    await expect(analysis.getByText('Expected an operator before "x" at character 9. Write * for a product.', { exact: true })).toBeVisible();
    await expect(treeRow(page, "Analysis settings")).toHaveAccessibleName("Analysis settings, has a problem");
    // The thermal loads have no effect while a formula gives the temperatures.
    await expect(treeRow(page, "Hot top")).toHaveAccessibleName("Hot top, has a problem");
    await expect(treeRow(page, "Cooled end")).toHaveAccessibleName("Cooled end, has a problem");
    await analysis.getByLabel("Unit of T").scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/e04-formula-problem.png` });
    await formula.fill("20 + 2.5 * x");
    await saved(page);
    await expect(treeRow(page, "Analysis settings")).toHaveAccessibleName("Analysis settings, complete");
    await analysis.getByLabel("Unit of T").scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/e04-formula.png` });

    for (const name of ["Hot top", "Cooled end"]) {
      await treeRow(page, name).click();
      await settings.getByRole("button", { name: /^Delete / }).click();
      await saved(page);
    }
    await treeRow(page, "Loads").click();
    const loads = settings.getByRole("region", { name: "Loads", exact: true });
    await expect(loads.getByRole("button", { name: "Add a pressure", exact: true })).toBeVisible();
    await expect(loads.getByRole("button", { name: "Add a fixed temperature" })).toHaveCount(0);
    await expect(loads).toContainText("The temperatures come from the formula under Analysis settings");
    await expect(treeRow(page, "Loads")).toHaveAccessibleName("Loads, complete");
    await page.screenshot({ path: `${OUT}/e04-formula-loads.png` });
  });

  await test.step("run on the formula's temperatures", async () => {
    await treeRow(page, "Solver").click();
    // The thermal step's run above is Run 1, so the button reads "Run again" and makes Run 2.
    await page.getByRole("region", { name: "Solver", exact: true }).getByRole("button", { name: "Run again", exact: true }).click();
    const results = run.getByLabel("Run results");
    await expect(results).toContainText("Von Mises stress, max", { timeout: 180_000 });
    const thermal = run.getByLabel("Thermal results");
    // The formula's ends: 20 °C at x = 0 and 120 °C at x = 40 mm, to the result's five digits.
    await expect(thermal).toContainText(/Temperature, max\s*120 °C\s*at \(40, /);
    await expect(thermal).toContainText(/Temperature, min\s*20 °C\s*at \(0, /);
    await expect(thermal).toContainText("Given by the formula T(x, y, z) = 20 + 2.5 * x");
    await expect(thermal).toContainText("no heat is solved, so there are no heat flows");
    await page.getByRole("button", { name: "Go to Results", exact: true }).click();
    // What the model shows is a fold of the run's panel; the ribbon holds the same (M25.7a).
    await unfold(settings, "Show on the model");
    await settings.getByLabel("Quantity").selectOption("temperature");
    await expect(legend).toContainText("Temperature (°C)");
    await expect(settings.getByLabel("Quantity").locator("option", { hasText: "Heat flux" })).toHaveCount(0);
    await unfold(settings, "Export");
    const exports = settings.getByRole("region", { name: "Export", exact: true });
    await expect(exports.getByRole("button", { name: "Heat flows (CSV)" })).toHaveCount(0);
    await thermal.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/e04-formula-run.png` });

    await treeRow(page, "Runs").click();
    const changes = settings.getByLabel("Run 2 changes");
    await expect(changes).toContainText("Temperatures: the thermal step, now T = 20 + 2.5 * x (°C; x, y, z in mm)");
    await expect(changes).toContainText('Removed load "Hot top"');
  });
});
