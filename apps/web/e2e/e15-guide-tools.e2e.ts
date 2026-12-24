// SPDX-License-Identifier: AGPL-3.0-or-later
// E-15's second part (docs/VERIFICATION.md): the tools the user guide describes beyond the
// tutorial's walk (M24.29, ADR-391). Each test copies one example, or uploads a small model, opens
// the tools a chapter of docs/USER_GUIDE.md is about, checks that each shows what the guide says it
// shows, and takes the guide's picture of it. The pictures are of a window of 1280 by 800, smaller
// than the tour's, so that the words in them can be read at the width the documentation page draws
// them. How a picture is written, and over which file, is guidePicture.ts.
import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { picture, switcherTab, toTop, treeRow } from "./guidePicture";
import { newProject, projectsTab, readyToRun, ribbonCommand, saveWithEnter, showMessages, unfold } from "./home";

const BLOCK = process.env.CLEARFEA_E2E_MODEL ?? "";
/** Two blocks that cross each other by 1 mm, which block.py writes beside E-01's model. */
const CROSSING = BLOCK === "" ? "" : join(dirname(BLOCK), "crossing-blocks.step");

test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5, actionTimeout: 20_000 });

type Entity = { tag: number; type?: string; area?: number; radius?: number; bbox: number[] };
type Quantity = { value: number; unit: string };
type Item = { id: string; type: string; name: string; faces?: number[] } & Record<string, unknown>;
type Spec = { geometryId: string; loads: Item[]; supports: Item[]; mesh: Record<string, unknown> } & Record<string, unknown>;
type Copy = { projectId: string; simulationId: string; geometryId: string; spec: Spec };

const mm = (value: number): Quantity => ({ value, unit: "mm" });

async function signIn(page: Page): Promise<void> {
  await page.goto("/app?sign-in");
  await page.getByLabel("Login").fill("alice");
  await page.getByLabel("Password").fill("alice-local");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("banner").getByRole("button", { name: "User menu" })).toBeVisible();
}

/** Signs in and opens a copy of an example, as its Copy to my projects does. */
async function openCopy(page: Page, example: string): Promise<Copy> {
  await signIn(page);
  const reply = await page.request.post(`/api/projects/examples/${example}/copy`, { data: {} });
  expect(reply.ok(), `a copy of ${example}`).toBe(true);
  const copy = (await reply.json()) as { project: { id: string }; simulationId: string };
  await page.goto(`/app/p/${copy.project.id}`);
  await expect(treeRow(page, "Mesh 1")).toBeVisible({ timeout: 60_000 });
  const { simulation } = (await (await page.request.get(`/api/simulations/${copy.simulationId}`)).json()) as { simulation: { spec: Spec } };
  return { projectId: copy.project.id, simulationId: copy.simulationId, geometryId: simulation.spec.geometryId, spec: simulation.spec };
}

/** Puts a changed setup in place of the copy's own and opens the project on it. */
async function putSpec(page: Page, copy: Copy, change: Partial<Spec>): Promise<void> {
  const reply = await page.request.put(`/api/simulations/${copy.simulationId}/spec`, { data: { ...copy.spec, ...change } });
  expect(reply.ok(), await reply.text()).toBe(true);
  await page.reload();
  await expect(treeRow(page, "Mesh 1")).toBeVisible({ timeout: 60_000 });
}

async function facesOf(page: Page, geometryId: string): Promise<Entity[]> {
  const reply = await page.request.get(`/api/geometries/${geometryId}/topology`);
  expect(reply.ok()).toBe(true);
  return ((await reply.json()) as { faces: Entity[] }).faces;
}

/** Presses a ribbon command on its workspace and tab. */
async function command(page: Page, workspace: string, tab: string, name: string): Promise<void> {
  await switcherTab(page, workspace).click();
  await page.getByRole("toolbar", { name: "Ribbon", exact: true }).getByRole("tab", { name: tab, exact: true }).click();
  await (await ribbonCommand(page, name)).click();
}

/** Clicks one of the faces in the viewer: moves the pointer until the viewer names one, and clicks. */
async function clickFace(page: Page, tags: readonly number[], options: { modifiers?: "Shift"[] } = {}): Promise<number> {
  const box = await page.locator(".viewer-canvas canvas").boundingBox();
  if (!box) throw new Error("The viewer has no canvas.");
  const hover = page.locator(".viewer-hover");
  const steps = 40;
  for (let j = 1; j < steps; j++) {
    for (let i = 1; i < steps; i++) {
      const [x, y] = [box.x + (box.width * i) / steps, box.y + (box.height * j) / steps];
      await page.mouse.move(x, y);
      const named = Number(/^Face (\d+),/.exec((await hover.textContent()) ?? "")?.[1]);
      if (!tags.includes(named)) continue;
      for (const key of options.modifiers ?? []) await page.keyboard.down(key);
      await page.mouse.click(x, y);
      for (const key of options.modifiers ?? []) await page.keyboard.up(key);
      return named;
    }
  }
  throw new Error(`None of the faces ${tags.join(", ")} was found under the pointer.`);
}

const settings = (page: Page): Locator => page.getByRole("complementary", { name: "Settings" });
const viewer = (page: Page): Locator => page.getByRole("main", { name: "3D viewer" });

/** Folds the settings panel away, so that the viewer's own panels leave room for the model, and fits it. */
async function widerViewer(page: Page): Promise<void> {
  await page.getByRole("banner").getByRole("button", { name: "Settings panel" }).click();
  await expect(settings(page)).toBeHidden();
  await page.keyboard.press("F7");
}

/** Moves the pointer off the model, so that no face is marked under it in a picture. */
async function pointerAway(page: Page): Promise<void> {
  await page.mouse.move(640, 90);
}

/** The see-through render mode, two steps of F6 from shaded with edges. */
async function seeThrough(page: Page): Promise<void> {
  await page.locator(".viewer-canvas canvas").focus().catch(() => {});
  await page.keyboard.press("F6");
  await page.keyboard.press("F6");
}

/** Runs the open simulation and waits for the run's results in the Results workspace. */
async function solve(page: Page, run: string): Promise<void> {
  await treeRow(page, "Solver").click();
  await (await readyToRun(page.getByRole("region", { name: "Solver", exact: true }))).click();
  await expect(treeRow(page, run)).toBeVisible({ timeout: 60_000 });
  await treeRow(page, run).click();
  await expect(settings(page).getByLabel("Run results")).toContainText("Von Mises stress, max", { timeout: 240_000 });
  await switcherTab(page, "Results").click();
  await expect(viewer(page).getByRole("region", { name: "Legend", exact: true })).toContainText("Von Mises stress", { timeout: 60_000 });
}

test("E-15 tools: projects and the command search", async ({ page }) => {
  const copy = await openCopy(page, "bracket");
  await page.keyboard.press("Control+k");
  const search = page.getByRole("dialog").getByRole("combobox");
  await search.fill("paraview");
  await expect(page.getByRole("option", { name: /VTK/ }).first()).toBeVisible();
  await search.fill("face");
  await expect(page.getByRole("option", { name: /Face size/ })).toBeVisible();
  await picture(page, "command-search");
  await page.keyboard.press("Escape");

  await page.goto(`/app/p/${copy.projectId}/page`);
  await expect(page.getByRole("heading", { name: "Bracket with bolt holes" }).first()).toBeVisible();
  await picture(page, "project-page");

  await page.goto("/app");
  await projectsTab(page);
  await page.getByRole("main").getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByLabel("Title").fill("Pump support bracket");
  await picture(page, "new-project");
});

test("E-15 tools: an assembly's bodies, bonds, mass and shared faces", async ({ page }) => {
  await openCopy(page, "bonded-assembly");
  await command(page, "Prepare", "Geometry", "Bodies");
  await expect(settings(page).getByRole("table")).toContainText("1.696 kg");
  await picture(page, "bodies");

  await command(page, "Prepare", "Geometry", "Mass properties");
  await expect(viewer(page).getByRole("region", { name: "Mass properties", exact: true })).toContainText("1.939 kg");
  await pointerAway(page);
  await picture(page, "mass-properties");
  await viewer(page).getByRole("button", { name: "Close Mass properties" }).click();

  await command(page, "Prepare", "Geometry", "Share topology");
  const share = settings(page).getByRole("region", { name: "Share topology", exact: true });
  await share.getByRole("checkbox", { name: "Base plate" }).check();
  await share.getByRole("checkbox", { name: "Post" }).check();
  await share.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(share.getByRole("region", { name: "Preview", exact: true })).toBeVisible({ timeout: 120_000 });
  await picture(page, "share-topology");

  await command(page, "Model", "Connections", "Bonds");
  await settings(page).getByRole("button", { name: /^Show the bond Base plate to Post/ }).click();
  await seeThrough(page);
  await picture(page, "bonds");
});

test("E-15 tools: a vessel on a saddle: see-through, hydrostatic pressure and a pressure by formula", async ({ page }) => {
  const copy = await openCopy(page, "saddle-vessel");
  await treeRow(page, "Geometry").click();
  await seeThrough(page);
  await pointerAway(page);
  await picture(page, "see-through");

  await treeRow(page, "Hydrostatic pressure of water").click();
  await expect(settings(page).getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Hydrostatic pressure of water");
  await picture(page, "hydrostatic-pressure");

  const water = copy.spec.loads.find((load) => load.type === "hydrostatic");
  const formula = { expression: "max(0, 9.81 * (0.2 - y))", lengthUnit: "m", unit: "kPa" };
  await putSpec(page, copy, {
    loads: [...copy.spec.loads.filter((load) => load !== water), { id: "wall", type: "pressure_formula", name: "Pressure of the contents", faces: water?.faces, formula }],
  });
  await treeRow(page, "Pressure of the contents").click();
  await expect(settings(page).getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Pressure of the contents");
  await seeThrough(page);
  await picture(page, "pressure-formula");
});

test("E-15 tools: a bracket: measuring, its bolt holes selected, held and refined", async ({ page }) => {
  const copy = await openCopy(page, "bracket");
  const holes = copy.spec.supports[0]?.faces ?? [];
  expect(holes).toHaveLength(4);
  // The example lets its bolts turn and slide in their holes; the guide shows holes held outright.
  await putSpec(page, copy, { supports: [{ id: "bolts", type: "fixed", name: "Bolts", faces: holes }] });
  await treeRow(page, "Bolts").click();
  await expect(settings(page).getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Bolts");
  await picture(page, "fixed-support");

  await treeRow(page, "Geometry").click();
  await page.keyboard.press("Escape");
  const first = await clickFace(page, holes);
  await command(page, "Prepare", "Geometry", "Measure");
  await clickFace(
    page,
    holes.filter((tag) => tag !== first),
  );
  await expect(viewer(page).getByRole("region", { name: "Measure", exact: true })).toContainText("Least distance");
  await pointerAway(page);
  await picture(page, "measure");
  await viewer(page).getByRole("button", { name: "Close Measure" }).click();
  await viewer(page).getByRole("button", { name: "Clear", exact: true }).click();

  // One hole picked, then every face of the same area: the four holes.
  await clickFace(page, holes);
  await viewer(page).getByRole("button", { name: "Expand" }).click();
  await viewer(page).getByRole("button", { name: "Same area", exact: true }).click();
  await expect(viewer(page)).toContainText("4 faces selected");
  await viewer(page).getByRole("button", { name: "Close expand selection" }).click();
  await command(page, "Prepare", "Geometry", "Saved selection");
  const saved = settings(page).getByRole("textbox", { name: "Name", exact: true });
  await saved.fill("Bolt holes");
  await saveWithEnter(page);
  await pointerAway(page);
  await picture(page, "saved-selection");

  await treeRow(page, "Mesh 1").click();
  await treeRow(page, "Bolt holes").last().click();
  await expect(settings(page).getByRole("region", { name: "Local mesh size" })).toContainText("4 faces");
  await picture(page, "local-size");
});

test("E-15 tools: a lifting lug: a coordinate system, a bearing load and a threshold", async ({ page }) => {
  const copy = await openCopy(page, "lifting-lug");
  const faces = await facesOf(page, copy.geometryId);
  const hole = (copy.spec.mesh.local as { tags: number[] }[])[0]?.tags ?? [];
  const box = faces.find((face) => face.tag === hole[0])?.bbox ?? [];
  const other = faces.find((face) => face.tag === hole[1])?.bbox ?? [];
  // The hole's centre: the middle of its two half faces.
  const centre = [0, 1, 2].map((axis) => 500 * (Math.min(box[axis] ?? 0, other[axis] ?? 0) + Math.max(box[axis + 3] ?? 0, other[axis + 3] ?? 0)));
  await command(page, "Prepare", "Geometry", "Coordinate system");
  await settings(page).getByRole("button", { name: "Add a coordinate system" }).click();
  const system = settings(page).getByRole("region", { name: "Coordinate system", exact: true });
  await system.getByLabel("Name", { exact: true }).fill("Pin axis");
  for (const [index, axis] of ["x", "y", "z"].entries()) {
    await system.getByRole("group", { name: "Origin (global coordinates)" }).getByLabel(axis, { exact: true }).fill(String(Number((centre[index] ?? 0).toFixed(3))));
  }
  await system.getByRole("group", { name: "x direction" }).getByLabel("y", { exact: true }).fill("1");
  await saveWithEnter(page);
  await pointerAway(page);
  await picture(page, "coordinate-system");

  await treeRow(page, "Pin load").click();
  await expect(settings(page).getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Pin load");
  await picture(page, "bearing-load");

  await treeRow(page, "Run 1").click();
  await expect(viewer(page).getByRole("region", { name: "Legend", exact: true })).toContainText("Von Mises stress", { timeout: 60_000 });
  await widerViewer(page);
  await (await ribbonCommand(page, "Threshold")).click();
  const threshold = viewer(page).getByRole("region", { name: "Threshold", exact: true });
  await threshold.getByRole("textbox", { name: "From", exact: true }).fill("30");
  await threshold.getByRole("textbox", { name: "From", exact: true }).press("Enter");
  await expect(threshold.getByRole("status")).toContainText(/Keeps [\d,]+ of [\d,]+ elements/);
  await pointerAway(page);
  await picture(page, "threshold");
});

test("E-15 tools: a stepped shaft: a sphere of influence, a swept mesh, its export and a cylindrical support", async ({ page }) => {
  const copy = await openCopy(page, "stepped-shaft");
  const fillet = (copy.spec.mesh.local as { tags: number[] }[])[0]?.tags ?? [];
  await treeRow(page, "Mesh 1").click();
  await clickFace(page, fillet);
  await command(page, "Prepare", "Mesh", "Sphere of influence");
  const sphere = settings(page).getByRole("region", { name: "Sphere of influence", exact: true });
  await sphere.getByLabel("Element size inside", { exact: true }).fill("1.5");
  await sphere.getByLabel("Radius", { exact: true }).fill("30");
  await sphere.getByRole("button", { name: "Centre on the selection" }).click();
  await saveWithEnter(page);
  await pointerAway(page);
  await picture(page, "sphere-of-influence");
  await sphere.getByRole("button", { name: "Delete sphere" }).click();

  await command(page, "Prepare", "Mesh", "Sweepable bodies");
  await expect(page.getByRole("table", { name: "Bodies and their sweep classes" })).toContainText(/Stacked|One-to-one/);
  await picture(page, "sweepable-bodies");

  await command(page, "Prepare", "Mesh", "Mesh file");
  const dialog = page.getByRole("dialog", { name: "Export the mesh" });
  await expect(dialog.getByRole("radio", { name: /^MSH/ })).toBeChecked();
  await picture(page, "mesh-export");
  await dialog.getByRole("button", { name: "Close" }).click();

  const faces = await facesOf(page, copy.geometryId);
  const journal = faces.filter((face) => face.type === "cylinder").sort((a, b) => (b.area ?? 0) - (a.area ?? 0))[0];
  await putSpec(page, copy, {
    supports: [
      ...copy.spec.supports,
      { id: "bearing", type: "cylindrical", name: "Bearing seat", faces: [journal?.tag ?? 0], radial: "fixed", tangential: "free", axial: "free" },
    ],
  });
  await treeRow(page, "Bearing seat").click();
  await expect(settings(page).getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Bearing seat");
  await picture(page, "cylindrical-support");
});

test("E-15 tools: preparations: a split, its mapping report and the history", async ({ page }) => {
  await openCopy(page, "plate-with-hole");
  await command(page, "Prepare", "Geometry", "Split by plane");
  const split = settings(page).getByRole("region", { name: "Split by plane", exact: true });
  await split.getByLabel("Normal", { exact: true }).selectOption("y");
  await split.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(split.getByRole("region", { name: "Preview", exact: true })).toContainText(/After\s*2 bodies,/, { timeout: 120_000 });
  await toTop(split.getByRole("region", { name: "Preview", exact: true }));
  await picture(page, "split");
  await split.getByRole("button", { name: "Apply", exact: true }).click();
  const report = page.getByRole("dialog", { name: "Mapping report" });
  await expect(report).toBeVisible({ timeout: 180_000 });
  await picture(page, "mapping-report");
  await report.getByRole("button", { name: "Accept and move the simulation" }).click();
  await expect(report).toBeHidden({ timeout: 30_000 });
  await command(page, "Prepare", "Geometry", "Preparations");
  await picture(page, "preparation-history");
});

test("E-15 tools: the holes of a bracket found by Defeature", async ({ page }) => {
  await openCopy(page, "bracket");
  await command(page, "Prepare", "Geometry", "Defeature");
  const defeature = settings(page).getByRole("region", { name: "Defeature", exact: true });
  await defeature.getByLabel("Largest hole diameter", { exact: true }).fill("15");
  await defeature.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(defeature.getByRole("table", { name: "Features found" })).toBeVisible({ timeout: 120_000 });
  await toTop(defeature.getByRole("table", { name: "Features found" }));
  await picture(page, "defeature");
});

test("E-15 tools: two bodies that overlap, in Check geometry, Messages and Fix interferences", async ({ page }) => {
  expect(CROSSING, "CLEARFEA_E2E_MODEL names the STEP file; run the test with `make e2e`").not.toBe("");
  await signIn(page);
  await newProject(page, "Overlapping blocks");
  const geometry = page.getByRole("region", { name: "Geometry", exact: true });
  await geometry.locator('input[type="file"]').setInputFiles({ name: basename(CROSSING), mimeType: "application/step", buffer: readFileSync(CROSSING) });
  await expect(geometry.getByText("The file says its length unit is")).toBeVisible({ timeout: 120_000 });
  await geometry.getByRole("button", { name: "Confirm unit" }).click();
  await page.getByRole("button", { name: "Start setup" }).click();
  // The setup is there once the server has answered, and opens the analysis type in the Model
  // workspace then (M22.31): the way back to Prepare starts after that, not before (M22.40).
  await expect(treeRow(page, "Materials")).toBeVisible();
  await expect(settings(page).getByRole("region", { name: "Analysis settings", exact: true })).toBeVisible();
  await command(page, "Prepare", "Geometry", "Check geometry");
  await expect(page.locator('tr[data-check="interferences"]')).toBeVisible();
  await picture(page, "check-geometry");

  await treeRow(page, "Mesh 1").click();
  const mesh = page.getByRole("region", { name: "Mesh", exact: true });
  await unfold(mesh, "Advanced");
  await picture(page, "mesh-settings");
  await mesh.getByRole("button", { name: "Generate mesh" }).click();
  await expect(page.getByText(/^Mesh: [\d,]+ elements, [\d,]+ nodes$/)).toBeVisible({ timeout: 180_000 });
  await showMessages(page);
  const fixes = page.getByRole("table", { name: "Messages" }).getByRole("button", { name: "Fix interferences" }).first();
  await fixes.scrollIntoViewIfNeeded();
  await picture(page, "messages");
  await fixes.click();
  await page.getByRole("region", { name: "Dock" }).getByRole("button", { name: "Hide the dock" }).click();
  const fix = page.getByRole("region", { name: "Fix interferences", exact: true });
  await fix.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(fix.getByRole("region", { name: "Preview", exact: true })).toBeVisible({ timeout: 120_000 });
  await toTop(fix.getByRole("region", { name: "Preview", exact: true }));
  await picture(page, "fix-interferences");
});

test("E-15 tools: the tutorial plate: mesh settings and quality, materials, a Warning, probes and a path", async ({ page }) => {
  await openCopy(page, "plate-with-hole");
  await treeRow(page, "Mesh 1").click();
  await command(page, "Prepare", "Mesh", "Colour by quality");
  await command(page, "Prepare", "Mesh", "Quality report");
  await expect(page.getByRole("table", { name: "Quality limits" })).toBeVisible();
  await widerViewer(page);
  await pointerAway(page);
  await picture(page, "mesh-quality");
  await page.getByRole("region", { name: "Dock" }).getByRole("button", { name: "Hide the dock" }).click();
  await page.getByRole("banner").getByRole("button", { name: "Settings panel" }).click();

  await command(page, "Model", "Materials", "Library");
  await expect(settings(page).getByRole("region", { name: "Material library" })).toContainText("A709 Grade 50");
  await toTop(settings(page).getByRole("region", { name: "Material library" }));
  await picture(page, "material-library");
  await settings(page).getByRole("button", { name: /^Add/ }).last().click();
  const material = settings(page).getByRole("region", { name: "Material", exact: true });
  await unfold(material, "Against temperature 3");
  await toTop(material.getByRole("group", { name: "Against temperature", exact: true }));
  await picture(page, "temperature-table");
});

test("E-15 tools: the tutorial plate's results: probes and a path; and the Warnings before a run", async ({ page }) => {
  const copy = await openCopy(page, "plate-with-hole");
  await treeRow(page, "Run 1").click();
  await expect(viewer(page).getByRole("region", { name: "Legend", exact: true })).toContainText("Von Mises stress", { timeout: 60_000 });
  await widerViewer(page);
  await (await ribbonCommand(page, "Probe")).click();
  const model = await page.locator(".viewer-canvas canvas").boundingBox();
  if (!model) throw new Error("The viewer has no canvas.");
  for (const [x, y] of [
    [0.5, 0.42],
    [0.42, 0.5],
    [0.62, 0.55],
  ] as const) {
    await page.mouse.click(model.x + model.width * x, model.y + model.height * y);
  }
  await expect(page.getByRole("region", { name: "Probes", exact: true }).getByRole("listitem")).toHaveCount(3);
  await pointerAway(page);
  await picture(page, "probe");
  await (await ribbonCommand(page, "Probe")).click();
  await (await ribbonCommand(page, "Clear probes")).click();

  await (await ribbonCommand(page, "Path plot")).click();
  const path = viewer(page).getByRole("region", { name: "Path plot", exact: true });
  await path.getByRole("button", { name: "Add point" }).click();
  await path.getByRole("button", { name: "Add point" }).click();
  // From the side of the hole to the plate's edge, at mid-thickness.
  for (const [name, value] of Object.entries({ "x of A": "150", "y of A": "55", "z of A": "2.5", "x of B": "150", "y of B": "100", "z of B": "2.5" })) {
    await path.getByRole("textbox", { name, exact: true }).fill(value);
  }
  await path.getByRole("button", { name: "Pick", exact: true }).click();
  await expect(path.getByRole("img", { name: /along the path/ })).toBeVisible();
  await toTop(path.getByRole("img", { name: /along the path/ }));
  await picture(page, "path-plot");

  const steel = (copy.spec.materials as Item[])[0];
  await putSpec(page, copy, { materials: [{ ...steel, youngsModulus: { value: 210, unit: "MPa" } }] });
  await treeRow(page, "Solver").click();
  await page.getByRole("region", { name: "Solver", exact: true }).getByRole("button", { name: /^Run( again)?$/ }).click();
  await expect(page.getByRole("dialog", { name: /^Run with \d+ warnings?$/ })).toBeVisible();
  await picture(page, "warnings-dialog");
});

test("E-15 tools: a nozzle on a shell: a section, its loads, load cases, runs and report", async ({ page }) => {
  const copy = await openCopy(page, "nozzle-on-shell");
  await treeRow(page, "Geometry").click();
  await viewer(page).getByRole("checkbox", { name: "Cut plane" }).check();
  await viewer(page).getByRole("region", { name: "Cut plane", exact: true }).getByRole("radio", { name: "z", exact: true }).check();
  await picture(page, "section-view");
  await viewer(page).getByRole("checkbox", { name: "Cut plane" }).uncheck();

  await treeRow(page, "Loads").click();
  await expect(settings(page).getByRole("table", { name: "Loads worksheet" })).toBeVisible();
  await toTop(settings(page).getByRole("region", { name: "Loads worksheet" }));
  await picture(page, "loads-worksheet");
  await treeRow(page, "Piping load").click();
  await expect(settings(page).getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Piping load");
  await picture(page, "remote-load");
  await treeRow(page, "Solver").click();
  await expect(settings(page).getByRole("region", { name: "Estimate" })).toContainText("Quick");
  await toTop(settings(page).getByRole("group", { name: "Run settings" }));
  await picture(page, "solver-panel");

  await treeRow(page, "Run 1").click();
  await expect(viewer(page).getByRole("region", { name: "Legend", exact: true })).toContainText("Von Mises stress", { timeout: 60_000 });
  await widerViewer(page);
  await (await ribbonCommand(page, "Linearize")).click();
  const line = viewer(page).getByRole("region", { name: "Linearize", exact: true });
  await expect(line.getByRole("table", { name: /^Linearised stress of/ })).toBeVisible({ timeout: 60_000 });
  await picture(page, "linearisation");
  await line.getByRole("button", { name: "Close Linearize" }).click();
  await page.getByRole("banner").getByRole("button", { name: "Settings panel" }).click();

  const pressure = copy.spec.loads.filter((load) => load.type !== "remote").map((load) => load.id);
  const piping = copy.spec.loads.filter((load) => load.type === "remote").map((load) => load.id);
  // The piping load is raised too: the list of runs names it beside the load cases.
  const kN = (value: number) => ({ value, unit: "kN" });
  await putSpec(page, copy, {
    loads: copy.spec.loads.map((load) => (load.type === "remote" ? { ...load, force: { x: kN(3), y: kN(-4), z: kN(-2) } } : load)),
    loadCases: [
      { id: "case-1", name: "Pressure", loads: pressure },
      { id: "case-2", name: "Piping", loads: piping },
    ],
    combinations: [
      {
        id: "operating",
        name: "Operating",
        terms: [
          { loadCase: "case-1", factor: 1 },
          { loadCase: "case-2", factor: 1 },
        ],
      },
      {
        id: "factored",
        name: "Factored",
        terms: [
          { loadCase: "case-1", factor: 1.25 },
          { loadCase: "case-2", factor: 1.5 },
        ],
      },
    ],
  });
  await treeRow(page, "Load cases and combinations").click();
  await expect(settings(page).getByRole("region", { name: "Load cases and combinations", exact: true })).toContainText("Factored = 1.25 × Pressure + 1.5 × Piping");
  await picture(page, "load-cases");

  await solve(page, "Run 2");
  await widerViewer(page);
  await (await ribbonCommand(page, "XY plot")).click();
  const xy = viewer(page).getByRole("region", { name: "XY plot", exact: true });
  await xy.getByLabel("Curve of").selectOption({ label: "Fixed end" });
  for (const part of ["Force x", "Force y", "Force z"]) {
    await xy.getByLabel("Part of the reaction").selectOption({ label: part });
    await xy.getByRole("button", { name: "Add curve" }).click();
  }
  await expect(xy.getByRole("table", { name: "Values of the curves" })).not.toContainText("…", { timeout: 60_000 });
  await toTop(xy.getByRole("list", { name: "Curves" }));
  await pointerAway(page);
  await picture(page, "xy-plot");
  await xy.getByRole("button", { name: "Close the XY plot" }).click();
  await page.getByRole("banner").getByRole("button", { name: "Settings panel" }).click();

  await treeRow(page, "Runs").click();
  await expect(settings(page).getByRole("list", { name: "Run 2 changes" }).getByRole("listitem")).toHaveText([
    'Changed load "Piping load"',
    'Added load case "Pressure"',
    'Added load case "Piping"',
    'Added combination "Operating"',
    'Added combination "Factored"',
  ]);
  await picture(page, "runs");
  await treeRow(page, "Report").click();
  const report = settings(page).getByRole("region", { name: "Report", exact: true });
  await expect(report.getByRole("button", { name: "Sections 7", exact: true })).toBeVisible();
  await unfold(report, "Sections 7");
  await toTop(report.getByRole("group", { name: "Sections", exact: true }));
  await picture(page, "report-sections");
  await report.getByRole("button", { name: "Make the report" }).click();
  await expect(report.getByRole("link", { name: "Download the Word report" })).toBeVisible({ timeout: 180_000 });
  await toTop(report.getByRole("group", { name: "Word and PDF report" }));
  await picture(page, "report-download");
});

test("E-15 tools: convection on a heat sink, its mesh of hexahedra, and the mode shapes of a cantilever", async ({ page }) => {
  await openCopy(page, "heat-sink");
  // The example's own mesh: one body swept along its fins with 20-node hexahedra.
  await treeRow(page, "Mesh 1").click();
  const mesh = settings(page).getByRole("region", { name: "Mesh", exact: true });
  await expect(mesh.getByLabel("Method", { exact: true }).locator("option:checked")).toHaveText("Automatic");
  await expect(viewer(page).getByText(/^Mesh: [\d,]+ elements/)).toBeVisible({ timeout: 60_000 });
  await pointerAway(page);
  await picture(page, "swept-mesh");

  await treeRow(page, "Convection to air").click();
  await expect(settings(page).getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Convection to air");
  await picture(page, "thermal-analysis");

  const modal = (await (await page.request.post("/api/projects/examples/cantilever-frequencies/copy", { data: {} })).json()) as { project: { id: string } };
  await page.goto(`/app/p/${modal.project.id}`);
  await treeRow(page, "Run 1").click();
  const frequencies = settings(page).getByRole("table", { name: "Natural frequencies" });
  await expect(frequencies).toContainText("1112", { timeout: 60_000 });
  await frequencies.getByRole("radio", { name: "Show mode 4" }).check();
  await expect(viewer(page).getByRole("region", { name: "Legend", exact: true })).toBeVisible();
  await pointerAway(page);
  await picture(page, "mode-shape");
});

test("E-15 tools: a flanged pipe: its hoop stress about the pipe's axis, then its temperatures by a formula", async ({ page }) => {
  const copy = await openCopy(page, "flanged-pipe");
  const at = (x: number, y: number, z: number) => ({ x: mm(x), y: mm(y), z: mm(z) });
  await putSpec(page, copy, {
    coordinateSystems: [
      { id: "axis", type: "cartesian", name: "Pipe axis", origin: at(0, 0, 0), xDirection: { x: 1, y: 0, z: 0 }, xyDirection: { x: 0, y: 1, z: 0 } },
    ],
  });
  // A run shows the coordinate systems of the setup it solved, so the pipe is solved with its own.
  await solve(page, "Run 2");
  await unfold(settings(page), "Show on the model");
  const shown = settings(page).getByRole("group", { name: "Show on the model" });
  await shown.getByLabel("Quantity", { exact: true }).selectOption({ label: "Normal stress σyy" });
  await shown.getByLabel("Components", { exact: true }).selectOption({ label: "Cylindrical about Pipe axis's z axis" });
  await expect(viewer(page).getByRole("region", { name: "Legend", exact: true })).toContainText("σθθ");
  await toTop(shown);
  await picture(page, "cylindrical-components");

  await putSpec(page, copy, {
    loads: [],
    temperatureField: { type: "formula", formula: { expression: "150 - 100 * (sqrt(x^2 + y^2) - 50) / 10", lengthUnit: "mm", unit: "°C" } },
  });
  await treeRow(page, "Analysis settings").click();
  await expect(settings(page).getByLabel("Temperatures", { exact: true })).toHaveValue(/formula/);
  await picture(page, "temperature-formula");
});

test("E-15 tools: an example open to read, a verification case and its copy compared with the reference", async ({ page }) => {
  await signIn(page);
  const tabs = page.getByRole("tablist", { name: "Start page" });
  await tabs.getByRole("tab", { name: "Verification" }).click();
  const cards = page.getByRole("list", { name: "Verification cases, as a grid" });
  await expect(cards.getByRole("link", { name: /^V-24 / })).toBeVisible();
  for (const card of await cards.locator("img").all())
    await expect.poll(() => card.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  // The stack holds V-24 alone. The guide's picture shows a grid, so only a server that holds
  // several cases writes over it (CLAUDE.md, the docs page).
  await picture(page, "verification-tab", (await cards.getByRole("link").count()) < 4);
  await page.goto("/app/verification/V-24");
  await expect(page.getByRole("table", { name: "ClearFEA's result" })).toContainText("14.5 ksi", { timeout: 60_000 });
  await picture(page, "case-page");
  await page.getByRole("button", { name: "Copy to my projects" }).click();
  await expect(page).toHaveURL(/\/app\/p\/[^/]+$/, { timeout: 30_000 });
  await expect(settings(page).getByRole("button", { name: "Compared with the case", exact: true })).toBeVisible({ timeout: 60_000 });
  await unfold(settings(page), "Compared with the case");
  await expect(settings(page).getByRole("table", { name: "Compared with the reference of V-24" })).toContainText("14.5 ksi");
  await toTop(settings(page).getByRole("group", { name: "Compared with the case" }));
  await picture(page, "compared-with-reference");

  await page.goto("/app/s/nozzle-on-shell");
  await expect(page.getByRole("button", { name: /Copy to my projects/ })).toBeVisible({ timeout: 60_000 });
  await expect(viewer(page).getByRole("region", { name: "Legend", exact: true })).toBeVisible({ timeout: 60_000 });
  await picture(page, "example-open");

  // The symbols of its supports and loads on the model (M22.22), each named with its value.
  await switcherTab(page, "Model").click();
  await expect(viewer(page).locator(".viewer-symbol").filter({ hasText: "Internal pressure" })).toContainText("4 MPa");
  await expect(viewer(page).locator(".viewer-symbol").filter({ hasText: "Fixed end" })).toBeVisible();
  await picture(page, "load-symbols");
});
