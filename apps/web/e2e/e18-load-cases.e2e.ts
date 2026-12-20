// SPDX-License-Identifier: AGPL-3.0-or-later
// E-18 (docs/VERIFICATION.md): load cases and combinations (SPEC 9.1; M21.4, ADR-317), through the
// UI. The model is E-01's 40 × 20 × 10 mm block (e2e/block.py), its x = 40 mm end fixed, with two
// loads put in through the API: 1 MPa on the top face, z = 10 mm (800 N down), and a pull of 2 kN
// along −x on the x = 0 end. The Loads tab's Load cases and combinations command opens the panel
// with none; the first load case takes both loads, one is moved to a second load case, and a
// combination of 1.35 times the first and 1.5 times the second is added. The run solves both load
// cases in one run, and the Run panel and the Result ribbon choose each result set: the
// combination's reactions are the factored sums, 3,000 N along x and 1,080 N along z. Last, the
// Results ribbon's XY plot (M21.5, ADR-319) draws the clamp's reaction along x and z and the von
// Mises stress at a probe against the three result sets: each value is the one the Run panel and
// the probe show for that set, and the plot is saved as CSV.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { forceLines, newProject, readyToRun, saveWithEnter } from "./home";

const MODEL = process.env.CLEARFEA_E2E_MODEL ?? "";
const OUT = process.env.CLEARFEA_E2E_OUT ?? "e2e-results";

type Tagged = { tag: number; bbox: number[] };

/** The tag of the one face of the geometry whose box is the given one, in metres. */
async function faceWithBox(page: Page, geometryId: string, lo: number[], hi: number[]): Promise<number> {
  const reply = await page.request.get(`/api/geometries/${geometryId}/topology`);
  expect(reply.ok()).toBe(true);
  const { faces } = (await reply.json()) as { faces: Tagged[] };
  const close = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) < 1e-6;
  const matches = faces.filter((face) => lo.every((v, i) => close(face.bbox[i], v)) && hi.every((v, i) => close(face.bbox[3 + i], v)));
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

/** Switches to a workspace with the title bar's switcher. */
async function workspace(page: Page, name: string): Promise<void> {
  await page
    .getByRole("banner")
    .getByRole("tablist", { name: "Workspaces", exact: true })
    .getByRole("tab", { name: new RegExp(`^${name}(,|$)`) })
    .click();
}

test("E-18: load cases and combinations, solved in one run and chosen in the results", async ({ page }) => {
  expect(MODEL, "CLEARFEA_E2E_MODEL names the STEP file; run the test with `make e2e`").not.toBe("");
  const settings = page.getByRole("complementary", { name: "Settings" });
  const ribbon = page.getByRole("toolbar", { name: "Ribbon", exact: true });

  await test.step("sign in, upload the block and start the setup", async () => {
    await page.goto("/app?sign-in");
    await page.getByLabel("Login").fill("alice");
    await page.getByLabel("Password").fill("alice-local");
    await page.getByRole("button", { name: "Sign in" }).click();
    await newProject(page, "E-18 load cases");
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

  // The top face, z = 10 mm, where the XY plot's probe goes.
  let top = 0;
  await test.step("a material, the clamp and two loads, put in through the API", async () => {
    // The panels of each item are E-01's and E-02's; this test is about the load cases.
    const { geometries } = (await (await page.request.get("/api/geometries")).json()) as { geometries: { id: string }[] };
    const geometryId = geometries[0]?.id ?? "";
    const { simulations } = (await (await page.request.get(`/api/simulations?geometryId=${geometryId}`)).json()) as {
      simulations: { id: string }[];
    };
    const simulationId = simulations[0]?.id ?? "";
    expect(geometryId !== "" && simulationId !== "").toBe(true);
    const reply = await page.request.get(`/api/simulations/${simulationId}`);
    expect(reply.ok()).toBe(true);
    const { simulation } = (await reply.json()) as {
      simulation: { spec: { bodies: { tag: number }[]; mesh: Record<string, unknown> } & Record<string, unknown> };
    };
    const clamped = await faceWithBox(page, geometryId, [0.04, 0, 0], [0.04, 0.02, 0.01]);
    top = await faceWithBox(page, geometryId, [0, 0, 0.01], [0.04, 0.02, 0.01]);
    const pulled = await faceWithBox(page, geometryId, [0, 0, 0], [0, 0.02, 0.01]);
    const spec = {
      ...simulation.spec,
      materials: [
        {
          id: "steel",
          name: "Steel",
          model: "isotropic_elastic",
          youngsModulus: { value: 200, unit: "GPa" },
          poissonsRatio: 0.3,
        },
      ],
      bodies: simulation.spec.bodies.map((body) => ({ ...body, material: "steel" })),
      supports: [{ id: "clamp", type: "fixed", name: "Fixed support 1", faces: [clamped] }],
      loads: [
        { id: "pressure", type: "pressure", name: "Pressure on top", faces: [top], magnitude: { value: 1, unit: "MPa" } },
        {
          id: "pull",
          type: "force",
          name: "Pull",
          faces: [pulled],
          x: { value: -2, unit: "kN" },
          y: { value: 0, unit: "N" },
          z: { value: 0, unit: "N" },
        },
      ],
      mesh: { ...simulation.spec.mesh, size: { value: 5, unit: "mm" } },
    };
    expect((await page.request.put(`/api/simulations/${simulationId}/spec`, { data: spec })).ok()).toBe(true);
    await page.reload();
    await expect(treeRow(page, "Pressure on top")).toBeVisible({ timeout: 30_000 });
  });

  const panel = settings.getByRole("region", { name: "Load cases and combinations", exact: true });
  await test.step("the Loads tab's command opens the panel, with no load case yet", async () => {
    await workspace(page, "Model");
    await ribbon.getByRole("tab", { name: "Loads", exact: true }).click();
    await ribbon.getByRole("button", { name: "Load cases and combinations", exact: true }).click();
    await expect(panel.getByText("No load case yet. The first takes every load; move loads to the next ones.")).toBeVisible();
    await expect(panel.getByRole("button", { name: "Add combination" })).toBeDisabled();
    await page.screenshot({ path: `${OUT}/e18-load-cases-none.png` });
  });

  await test.step("two load cases: the first takes both loads, the pull moves to the second", async () => {
    await panel.getByRole("button", { name: "Add load case" }).click();
    const first = panel.getByRole("group", { name: "Load case Load case 1" });
    await expect(first.getByRole("checkbox", { name: "Pressure on top" })).toBeChecked();
    await expect(first.getByRole("checkbox", { name: "Pull" })).toBeChecked();
    await first.getByLabel("Name").fill("Weight");
    const weight = panel.getByRole("group", { name: "Load case Weight" });
    await weight.getByRole("checkbox", { name: "Pull" }).uncheck();
    // A load no load case holds is not solved; the panel names it, and so do the checks before a run.
    await expect(panel.getByRole("note").filter({ hasText: "In no load case, so not solved:" })).toContainText("Pull");
    await page.screenshot({ path: `${OUT}/e18-load-in-no-case.png` });
    await panel.getByRole("button", { name: "Add load case" }).click();
    // A new load case takes the first free name, and "Load case 1" is free again once it is "Weight".
    const second = panel.getByRole("group", { name: "Load case Load case 1" });
    await expect(second.getByRole("checkbox", { name: "Pull" })).not.toBeChecked();
    await second.getByRole("checkbox", { name: "Pull" }).check();
    await second.getByLabel("Name").fill("Wind");
    await expect(panel.getByText("In no load case, so not solved:")).toHaveCount(0);
  });

  await test.step("a combination of 1.35 times the weight and 1.5 times the wind", async () => {
    await panel.getByRole("button", { name: "Add combination" }).click();
    const combination = panel.getByRole("group", { name: "Combination Combination 1" });
    await expect(combination.getByLabel("Factor on Weight", { exact: true })).toHaveValue("1");
    await expect(combination.getByLabel("Factor on Wind", { exact: true })).toHaveValue("1");
    await combination.getByLabel("Name").fill("Ultimate");
    const ultimate = panel.getByRole("group", { name: "Combination Ultimate" });
    await ultimate.getByLabel("Factor on Weight", { exact: true }).fill("1.35");
    await ultimate.getByLabel("Factor on Wind", { exact: true }).fill("1.5");
    await expect(ultimate.getByText("Ultimate = 1.35 × Weight + 1.5 × Wind")).toBeVisible();
    await saveWithEnter(page);
    await expect(treeRow(page, "Load cases and combinations")).toBeVisible();
    await page.screenshot({ path: `${OUT}/e18-load-cases.png` });
  });

  const run = settings.getByRole("region", { name: "Run", exact: true });
  await test.step("mesh and run: both load cases in one run", async () => {
    await treeRow(page, "Mesh 1").click();
    const mesh = page.getByRole("region", { name: "Mesh", exact: true });
    await mesh.getByRole("button", { name: "Generate mesh" }).click();
    await expect(page.getByText(/^Mesh: [\d,]+ elements, [\d,]+ nodes$/)).toBeVisible({ timeout: 120_000 });
    await treeRow(page, "Solver").click();
    const solver = page.getByRole("region", { name: "Solver", exact: true });
    await (await readyToRun(solver)).click();
    await expect(run.getByLabel("Run results")).toContainText("Von Mises stress, max", { timeout: 180_000 });
  });

  await test.step("each result set in the Run panel: the combination's reactions are the factored sums", async () => {
    const results = run.getByLabel("Run results");
    // The choice sits with what is shown on the model, above the numbers it changes.
    const choice = run.getByRole("combobox", { name: "Result set" });
    await expect(choice.locator("option")).toHaveText(["Load case: Weight", "Load case: Wind", "Combination: Ultimate"]);
    // The first load case's results are the run's own: 800 N of pressure, pushed back up.
    // The other components are round-off, written as they come (-0.00001152 N).
    await expect.poll(() => forceLines(results)).toMatch(/Reaction, Fixed support 1\s*\([^,]+, [^,]+, 800\) N/);
    await choice.selectOption({ label: "Load case: Wind" });
    await expect.poll(() => forceLines(results)).toMatch(/Reaction, Fixed support 1\s*\(2,?000, [^,]+, [^)]+\) N/);
    await choice.selectOption({ label: "Combination: Ultimate" });
    await expect(run.getByRole("note", { name: "Result set" })).toContainText('Combination "Ultimate" = 1.35 × Weight + 1.5 × Wind');
    await expect.poll(() => forceLines(results)).toMatch(/Reaction, Fixed support 1\s*\(3,?000, [^,]+, 1,?080\) N/);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: `${OUT}/e18-result-set-combination.png` });
  });

  await test.step("the Result ribbon chooses the result set too", async () => {
    await workspace(page, "Results");
    await expect(ribbon.getByRole("tab", { name: "Results" })).toHaveAttribute("aria-selected", "true");
    const field = ribbon.getByLabel("Result set");
    await expect(field).toHaveValue("3");
    await field.selectOption({ label: "Load case: Wind" });
    await expect(run.getByRole("combobox", { name: "Result set" })).toHaveValue("2");
    await ribbon.getByLabel("Quantity").selectOption("vonMises");
    await page.screenshot({ path: `${OUT}/e18-ribbon-result-set.png` });
  });

  await test.step("an XY plot of a probe and of the reactions against the result sets, saved as CSV (M21.5)", async () => {
    // XY plot is an Advanced command (SPEC 13.3, L2); E-18 runs in Advanced, the default.
    const probes = page.getByRole("region", { name: "Probes", exact: true });
    // Probe is a tool, off when a run is opened (M25.1).
    await page.getByRole("toolbar", { name: "Ribbon", exact: true }).getByRole("button", { name: "Probe", exact: true }).click();
    await clickFace(page, top);
    const rows = probes.getByRole("listitem");
    await expect(rows).toHaveCount(1);
    const probed = async () => /^1: (-?[\d.e+-]+) MPa at /.exec((await rows.first().textContent()) ?? "")?.[1] ?? "";
    const wind = await probed();
    expect(wind).not.toBe("");
    await ribbon.getByRole("button", { name: "XY plot" }).click();
    const xy = page.getByRole("region", { name: "XY plot", exact: true });
    await expect(xy).toContainText("Against load case and combination: 3 result sets");
    await expect(xy).toContainText("No curve yet.");
    await page.mouse.move(0, 0);
    await page.screenshot({ path: `${OUT}/e18-xy-empty.png` });
    const curveOf = xy.getByLabel("Curve of");
    const add = xy.getByRole("button", { name: "Add curve" });
    const curves = xy.getByRole("list", { name: "Curves" }).getByRole("listitem");
    const table = xy.getByRole("table", { name: "Values of the curves" });
    const cells = (set: number) => table.getByRole("row").nth(set).getByRole("cell");
    // Every set read: no cell waits for its value, and no status says what is being read.
    const allRead = async () => {
      await expect(table).not.toContainText("…", { timeout: 60_000 });
      await expect(xy.getByRole("status")).toHaveCount(0);
    };

    // The von Mises stress at the probe: each set's value is the one the probe shows for that set.
    await expect(curveOf).toHaveValue(/^probe:/);
    await expect(xy).toContainText("Of the quantity shown: Von Mises stress (MPa).");
    await add.click();
    await expect(curves).toHaveText([/^1\. Von Mises stress at \(.+\) mm, MPa$/]);
    await allRead();
    await expect(cells(1).nth(0)).toHaveText("Weight");
    await expect(cells(2).nth(0)).toHaveText("Wind");
    await expect(cells(3).nth(0)).toHaveText("Ultimate");
    await expect(cells(2).nth(1)).toHaveText(wind);
    await ribbon.getByLabel("Result set").selectOption({ label: "Combination: Ultimate" });
    await expect.poll(probed).not.toBe(wind);
    await allRead();
    await expect(cells(3).nth(1)).toHaveText(await probed());
    await expect(cells(2).nth(1)).toHaveText(wind);
    // One plot, one value axis: a force cannot join a stress.
    await curveOf.selectOption({ label: "Fixed support 1" });
    await expect(add).toBeDisabled();
    await expect(xy).toContainText("Curves on one plot share one value axis: this plot shows stresses, and this curve forces.");

    // The clamp's reaction along x and along z: the sums the Run panel lists for each set.
    await xy.getByRole("button", { name: "Clear", exact: true }).click();
    await expect(curves).toHaveCount(0);
    await xy.getByLabel("Part of the reaction").selectOption({ label: "Force x" });
    await add.click();
    await xy.getByLabel("Part of the reaction").selectOption({ label: "Force z" });
    await add.click();
    await expect(curves).toHaveText([/^1\. Fixed support 1, reaction force x, N$/, /^2\. Fixed support 1, reaction force z, N$/]);
    await allRead();
    await expect(cells(1).nth(2)).toHaveText("800");
    await expect(cells(2).nth(1)).toHaveText("2000");
    await expect(cells(3).nth(1)).toHaveText("3000");
    await expect(cells(3).nth(2)).toHaveText("1080");
    // The graph reads out the point under the pointer.
    const graph = xy.locator(".path-graph-hit");
    await graph.scrollIntoViewIfNeeded();
    const area = await graph.boundingBox();
    await graph.hover({ position: { x: (area?.width ?? 90) * (2.5 / 3), y: (area?.height ?? 50) / 2 } });
    await expect(xy.locator("figcaption")).toHaveText(/^3 Ultimate \(combination\):\s*1: 3000 N\s*2: 1080 N$/);
    await expect(page.locator("body")).not.toContainText(/\b(PASS|FAIL)\b|compliant/i);
    await page.screenshot({ path: `${OUT}/e18-xy-plot.png` });
    await xy.getByRole("button", { name: "Save CSV" }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/e18-xy-values.png` });
    const [file] = await Promise.all([page.waitForEvent("download", { timeout: 30_000 }), xy.getByRole("button", { name: "Save CSV" }).click()]);
    expect(file.suggestedFilename()).toBe("clearfea-xy-plot.csv");
    const lines = readFileSync(await file.path(), "utf8").split("\r\n");
    expect(lines[0]).toBe('\uFEFFset,kind,name,"Fixed support 1, reaction force x (N)","Fixed support 1, reaction force z (N)"');
    expect(lines).toHaveLength(5);
    expect(lines.slice(1, 4).map((line) => line.split(",").slice(0, 3))).toEqual([
      ["1", "load case", "Weight"],
      ["2", "load case", "Wind"],
      ["3", "combination", "Ultimate"],
    ]);
    // Seven figures: the solver's round-off shows, so each sum is held to a part in 10,000.
    const csvValue = (row: number, column: number) => Number(lines[row]?.split(",")[3 + column]);
    for (const [row, column, expected] of [
      [1, 1, 800],
      [2, 0, 2000],
      [3, 0, 3000],
      [3, 1, 1080],
    ] as const) {
      expect(Math.abs(csvValue(row, column) - expected), `set ${row}, curve ${column + 1}`).toBeLessThan(expected * 1e-4);
    }
    await xy.getByRole("button", { name: "Close the XY plot" }).click();
    await expect(xy).toHaveCount(0);
  });
});
