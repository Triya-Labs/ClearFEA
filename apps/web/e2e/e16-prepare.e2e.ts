// SPDX-License-Identifier: AGPL-3.0-or-later
// E-16 (docs/VERIFICATION.md): Prepare's split, defeature, hex mesh and run, through the UI (SPEC
// 19.5's browser row "split and defeature, hex mesh, run"; M20.15, M20.10i, M20.53). The model is
// E-01's 40 × 20 × 10 mm plate with a hole of 4 mm through it at x = 30, y = 10 mm (e2e/block.py
// writes it beside E-01's). With a simulation open, the plate is split by the plane x = 20 mm, keeping
// both sides; the simulation's mapping report opens and is accepted, which moves it onto the new
// preparation. The half at x < 20 mm is picked in the viewer and suppressed, and the report is
// accepted again. On the half that is left, a fixed support holds the x = 40 mm end and 1 MPa
// presses its top face, around the hole. Defeature then removes the hole: the report moves the
// pressure onto the top face that grew over it, by what the step recorded it changed. The new
// simulation's Automatic method sweeps the half with 20-node hexahedra, which the Sweepable bodies
// panel and the solver input say; the run's reaction is the pressure on the half's whole 20 × 20 mm
// top, 400 N (387 N had the pressure stayed on the face with the hole).
//
// Nothing here waits on a time that depends on the machine's speed: every wait is for a state the
// screen reaches, with a generous upper bound.
import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { forceLines, newProject, readyToRun, saveWithEnter, unfold } from "./home";

// A step that cannot be done fails at once, not at the end of the test's ten minutes.
test.use({ actionTimeout: 30_000 });

// E-01's block; E-16's own model, the block with a hole, is written beside it.
const BLOCK = process.env.CLEARFEA_E2E_MODEL ?? "";
const MODEL = BLOCK === "" ? "" : join(dirname(BLOCK), "holed-block.step");
const OUT = process.env.CLEARFEA_E2E_OUT ?? "e2e-results";

type Tagged = { tag: number; bbox: number[] };

/** The newest geometry's id: this test's own, since it uploads last as its user. */
async function newestGeometry(page: Page): Promise<string> {
  const list = await page.request.get("/api/geometries");
  expect(list.ok()).toBe(true);
  const { geometries } = (await list.json()) as { geometries: { id: string }[] };
  const newest = geometries[0];
  if (!newest) throw new Error("The API lists no geometry.");
  return newest.id;
}

/** The current preparation of the newest geometry: the one the last step made. */
async function currentPreparation(page: Page, geometryId: string): Promise<string> {
  const reply = await page.request.get(`/api/geometries/${geometryId}/preparations`);
  expect(reply.ok()).toBe(true);
  const { currentPreparationId } = (await reply.json()) as { currentPreparationId: string | null };
  if (!currentPreparationId) throw new Error("The geometry has no current preparation.");
  return currentPreparationId;
}

/** The tag of the one face of a preparation whose box is the given one, in metres. */
async function faceWithBox(page: Page, geometryId: string, preparationId: string, lo: number[], hi: number[]): Promise<number> {
  const reply = await page.request.get(`/api/geometries/${geometryId}/preparations/${preparationId}/topology`);
  expect(reply.ok()).toBe(true);
  const faces = ((await reply.json()) as { faces: Tagged[] }).faces;
  const close = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) < 1e-6;
  const matches = faces.filter((f) => lo.every((v, i) => close(f.bbox[i], v)) && hi.every((v, i) => close(f.bbox[3 + i], v)));
  expect(matches, `one face with box ${lo} to ${hi}`).toHaveLength(1);
  return (matches[0] as Tagged).tag;
}

/**
 * Clicks a face in the viewer, the way a user does: moves the pointer over the model until the
 * viewer names the face under the pointer, then clicks there.
 */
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

/** A preparation's row of the tree, by its number and last step. */
function preparationRow(page: Page, name: string): Locator {
  return page.getByRole("navigation", { name: "Simulation tree" }).getByRole("button", { name: new RegExp(`^${name}`) });
}

function treeRow(page: Page, label: string): Locator {
  return page.getByRole("navigation", { name: "Simulation tree" }).getByRole("button", { name: new RegExp(`^${label},`) });
}

/** A command of the Prepare group, on the Geometry tab of the Prepare workspace's ribbon. */
async function prepareCommand(page: Page, name: string): Promise<void> {
  await page
    .getByRole("banner")
    .getByRole("tablist", { name: "Workspaces", exact: true })
    .getByRole("tab", { name: /^Prepare(,|$)/ })
    .click();
  const ribbon = page.getByRole("toolbar", { name: "Ribbon", exact: true });
  await ribbon.getByRole("tab", { name: "Geometry", exact: true }).click();
  await ribbon.getByRole("button", { name, exact: true }).click();
}

/**
 * The simulation's mapping report, which opens in place of the step's panel once the step is applied
 * (SPEC 3.8 rule 6, M20.10b): it says where each reference of the setup goes, and accepting it moves
 * the simulation onto the new preparation. On top it shows what the step did and the way back to the
 * preparation before (M20.28): `applied` is the step's counts, `back` that preparation's name.
 * `shot` names the screenshot taken before accepting.
 */
async function acceptReport(
  page: Page,
  counts: string,
  says: readonly string[],
  applied: { counts: RegExp; back: string },
  shot: string,
): Promise<void> {
  const report = page.getByRole("dialog", { name: "Mapping report" });
  // Applying is a prepare job through the worker; the generous limit is for a slow machine.
  await expect(report).toBeVisible({ timeout: 180_000 });
  await expect(report.getByRole("region", { name: "Applied" })).toContainText(applied.counts);
  await expect(report.getByRole("button", { name: `Go back to ${applied.back}`, exact: true })).toBeVisible();
  await expect(report.getByRole("status")).toHaveText(counts);
  for (const words of says) await expect(report).toContainText(words);
  await page.screenshot({ path: `${OUT}/${shot}` });
  await report.getByRole("button", { name: "Accept and move the simulation" }).click();
  await expect(report).toBeHidden({ timeout: 30_000 });
}

test("E-16: split a plate, suppress a half, defeature its hole, sweep it with hexahedra and run", async ({ page }) => {
  expect(MODEL, "CLEARFEA_E2E_MODEL names the STEP file; run the test with `make e2e`").not.toBe("");
  // Four prepare jobs, a mesh and a run, each through the worker.
  test.setTimeout(10 * 60_000);

  await test.step("sign in, upload the plate and start the setup", async () => {
    await page.goto("/app?sign-in");
    await page.getByLabel("Login").fill("bob");
    await page.getByLabel("Password").fill("bob-local");
    await page.getByRole("button", { name: "Sign in" }).click();
    await newProject(page, "E-16 split, hex mesh, run");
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

  const geometryId = await newestGeometry(page);

  await test.step("split the plate by the plane x = 20 mm, keeping both sides", async () => {
    await prepareCommand(page, "Split by plane");
    const split = page.getByRole("region", { name: "Split by plane", exact: true });
    // The plate is the only body, and the plane starts through its centre of volume, at right
    // angles to x: just short of x = 20 mm, since the hole is in the other half. It is put at 20 mm.
    await expect(split.getByLabel("Body", { exact: true })).not.toHaveValue("");
    await expect(split.getByLabel("x", { exact: true })).toHaveValue(/^19\.8/);
    await split.getByLabel("x", { exact: true }).fill("20");
    await expect(split.getByLabel("Normal", { exact: true })).toHaveValue("x");
    await expect(split.getByLabel("Keep", { exact: true })).toHaveValue("both");

    await split.getByRole("button", { name: "Preview", exact: true }).click();
    const preview = split.getByRole("region", { name: "Preview", exact: true });
    await expect(preview).toBeVisible({ timeout: 120_000 });
    await expect(preview).toContainText(/Before\s*1 body, 7 faces/);
    await expect(preview).toContainText(/After\s*2 bodies,/);
    await page.screenshot({ path: `${OUT}/e16-split-preview.png` });

    await split.getByRole("button", { name: "Apply", exact: true }).click();
    // The setup names the plate's one body (its material assignment), which is now both halves.
    await acceptReport(
      page,
      "0 ambiguous, 0 unmatched, 1 matched",
      ["Body 1 · was body 1", "now bodies 1, 2, cut into pieces."],
      { counts: /Before\s*1 body, 7 faces, 15 edges\s*After\s*2 bodies,/, back: "Preparation 1 · As imported" },
      "e16-split-report.png",
    );
    await expect(preparationRow(page, "Preparation 2 · Split by plane")).toContainText("current");
  });

  await test.step("pick the half at x < 20 mm in the viewer and suppress it", async () => {
    const split = await currentPreparation(page, geometryId);
    // The half's top face: its x = 0 end looks away from the viewer's starting camera.
    const halfTop = await faceWithBox(page, geometryId, split, [0, 0, 0.01], [0.02, 0.02, 0.01]);
    await prepareCommand(page, "Suppress body");
    const suppress = page.getByRole("region", { name: "Suppress body", exact: true });
    await clickFace(page, halfTop);
    await suppress.getByRole("button", { name: "Use the selected body" }).click();
    await expect(suppress.getByRole("checkbox", { checked: true })).toHaveCount(1);
    await expect(suppress.getByRole("checkbox")).toHaveCount(2);

    await suppress.getByRole("button", { name: "Preview", exact: true }).click();
    const preview = suppress.getByRole("region", { name: "Preview", exact: true });
    await expect(preview).toContainText(/After\s*1 body, 7 faces/, { timeout: 120_000 });
    await suppress.getByRole("button", { name: "Apply", exact: true }).click();
    // The half picked was the split's body 1, which leaves the model; the kept half, body 2, is
    // the new preparation's only body.
    await acceptReport(
      page,
      "0 ambiguous, 1 unmatched, 1 matched",
      ["Body 1 · was body 1Left out: not found in the new preparation.", "Body 2 · was body 2", "now body 1, by its position and size."],
      { counts: /Before\s*2 bodies,.*After\s*1 body, 7 faces/, back: "Preparation 2 · Split by plane" },
      "e16-suppress-report.png",
    );
    await expect(preparationRow(page, "Preparation 3 · Suppress body")).toContainText("current");
    // Under Geometry, the kept half and, struck through, the half suppressed (M20.10c), named with
    // the preparation it was suppressed from, since the kept half is body 1 of its own (M20.28).
    const tree = page.getByRole("navigation", { name: "Simulation tree" });
    await expect(tree.getByRole("button", { name: /^Body 1 of Preparation 2, suppressed/ })).toBeVisible();
    await expect(tree.getByRole("button", { name: /^Body 1, (complete|incomplete)/ })).toBeVisible();
    await expect(tree.getByRole("button", { name: /^Body \d+, (complete|incomplete)/ })).toHaveCount(1);
    await page.screenshot({ path: `${OUT}/e16-suppressed.png` });
  });

  const kept = await currentPreparation(page, geometryId);
  const end = await faceWithBox(page, geometryId, kept, [0.04, 0, 0], [0.04, 0.02, 0.01]);
  const top = await faceWithBox(page, geometryId, kept, [0.02, 0, 0.01], [0.04, 0.02, 0.01]);

  await test.step("material, a fixed support at x = 40 mm and 1 MPa on the half's top", async () => {
    await treeRow(page, "Materials").click();
    await page.getByRole("button", { name: "Add an empty material" }).click();
    const material = page.getByRole("region", { name: "Material", exact: true });
    await material.getByLabel("Young's modulus", { exact: true }).fill("200");
    await material.getByLabel("Young's modulus unit").selectOption("GPa");
    await material.getByLabel("Poisson's ratio", { exact: true }).fill("0.3");
    await saveWithEnter(page);

    await treeRow(page, "Supports").click();
    await page.getByRole("button", { name: "Add a fixed support" }).click();
    await clickFace(page, end);
    const support = page.getByRole("region", { name: "Fixed support", exact: true });
    await support.getByRole("button", { name: "Pick the selected face" }).click();
    await saveWithEnter(page);

    await treeRow(page, "Loads").click();
    await page.getByRole("button", { name: "Add a pressure", exact: true }).click();
    await page.getByRole("region", { name: "Selected faces", exact: true }).getByRole("button", { name: "Clear" }).click();
    await clickFace(page, top);
    const pressure = page.getByRole("region", { name: "Pressure", exact: true });
    await pressure.getByRole("button", { name: "Pick the selected face" }).click();
    await pressure.getByLabel("Magnitude", { exact: true }).fill("1");
    await pressure.getByLabel("Magnitude unit").selectOption("MPa");
    await saveWithEnter(page);
  });

  await test.step("defeature the hole: the pressure moves onto the top face that grew over it (M20.10i)", async () => {
    await prepareCommand(page, "Defeature");
    const defeature = page.getByRole("region", { name: "Defeature", exact: true });
    await expect(defeature.getByLabel("Remove", { exact: true })).toHaveValue("holes");
    await defeature.getByLabel("Largest hole diameter", { exact: true }).fill("5");
    await defeature.getByLabel("Largest hole diameter unit").selectOption("mm");
    await defeature.getByRole("button", { name: "Preview", exact: true }).click();
    const preview = defeature.getByRole("region", { name: "Preview", exact: true });
    await expect(preview).toContainText(/Would remove\s*1 hole/, { timeout: 120_000 });
    await expect(preview).toContainText(/Before\s*1 body, 7 faces, 15 edges\s*After\s*1 body, 6 faces, 12 edges/);
    await expect(preview.getByRole("table", { name: "Features found" })).toContainText("diameter 4 mm");
    // The 4 mm hole changes the 20 x 20 x 10 mm half by 125.7 of its 3874.3 mm³ (M20.53): stated
    // as a percentage, under the 5 % a step is marked above.
    await expect(preview).toContainText(/Volume\s*3874 mm³ before, 4000 mm³ after, \+3\.2\s%/);
    await expect(preview.getByRole("table", { name: "Features found" })).toContainText(/\+3\.2\s%/);
    await expect(preview.getByRole("note", { name: "Large change of volume" })).toHaveCount(0);
    await page.screenshot({ path: `${OUT}/e16-defeature-preview.png` });

    await defeature.getByRole("button", { name: "Apply", exact: true }).click();
    // The body, the support's end face and the pressure's top face are all found: the top face by
    // what the step recorded it became, the face grown over the hole.
    await acceptReport(
      page,
      "0 ambiguous, 0 unmatched, 3 matched",
      ["Pressure 1", "Fixed support 1"],
      {
        counts: /Before\s*1 body, 7 faces, 15 edges\s*After\s*1 body, 6 faces, 12 edges[\s\S]*Volume\s*3874 mm³ before, 4000 mm³ after, \+3\.2\s%/,
        back: "Preparation 3 · Suppress body",
      },
      "e16-defeature-report.png",
    );
    await expect(preparationRow(page, "Preparation 4 · Defeature")).toContainText("current");
  });

  await test.step("the Automatic method sweeps the half with 20-node hexahedra", async () => {
    await treeRow(page, "Mesh 1").click();
    const mesh = page.getByRole("region", { name: "Mesh", exact: true });
    // A new simulation's method is Automatic (M20.10f): a body that sweeps gets hexahedra.
    await expect(mesh.getByLabel("Method", { exact: true })).toHaveValue("automatic");
    await unfold(mesh, "Advanced");
    await mesh.getByLabel("Global size", { exact: true }).fill("5");
    await mesh.getByLabel("Global size unit").selectOption("mm");
    await saveWithEnter(page);
    await mesh.getByRole("button", { name: "Generate mesh" }).click();
    await expect(page.getByText(/^Mesh: [\d,]+ elements, [\d,]+ nodes$/)).toBeVisible({ timeout: 180_000 });

    await unfold(mesh, "Advanced");
    await mesh.getByRole("button", { name: "Show sweepable bodies" }).click();
    const bodies = page.getByRole("table", { name: "Bodies and their sweep classes" }).getByRole("row");
    // The header and the one body left.
    await expect(bodies).toHaveCount(2);
    await expect(bodies.nth(1)).toContainText("One-to-one");
    await expect(bodies.nth(1)).toContainText(/[\d,]+ hexahedra/);
    await page.screenshot({ path: `${OUT}/e16-hexahedra.png` });
  });

  await test.step("the mesh is exported as an MSH file of its 20-node hexahedra (M20.10h)", async () => {
    await treeRow(page, "Mesh 1").click();
    const counts = /^Mesh: ([\d,]+) elements, ([\d,]+) nodes$/.exec((await page.getByText(/^Mesh: [\d,]+ elements, [\d,]+ nodes$/).textContent()) ?? "");
    const [elements, nodes] = [Number(counts?.[1]?.replaceAll(",", "")), Number(counts?.[2]?.replaceAll(",", ""))];
    expect(elements).toBeGreaterThan(0);
    await page
      .getByRole("banner")
      .getByRole("tablist", { name: "Workspaces", exact: true })
      .getByRole("tab", { name: /^Prepare(,|$)/ })
      .click();
    const ribbon = page.getByRole("toolbar", { name: "Ribbon", exact: true });
    await ribbon.getByRole("tab", { name: "Mesh", exact: true }).click();
    await ribbon.getByRole("button", { name: "Mesh file", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Export the mesh" });
    await expect(dialog.getByRole("radio", { name: /^MSH/ })).toBeChecked();
    await expect(dialog.getByRole("combobox", { name: "Lengths in" })).toHaveValue("mm");
    const [file] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: /^Download / }).click()]);
    expect(file.suggestedFilename()).toMatch(/-mesh-1-mm\.msh$/);
    const path = `${OUT}/${file.suggestedFilename()}`;
    await file.saveAs(path);
    await expect(dialog.getByRole("status")).toContainText(`Saved ${file.suggestedFilename()}`);
    await page.screenshot({ path: `${OUT}/e16-mesh-export.png` });
    // Every node, and every element a 20-node hexahedron (Gmsh's type 17) of the one body left,
    // then the faces' 8-node quadrangles (type 16); the plate's half is 20 mm long in millimetres.
    const text = readFileSync(path, "utf8").split("\n");
    expect(text.slice(0, 3)).toEqual(["$MeshFormat", "2.2 0 8", "$EndMeshFormat"]);
    expect(Number(text[text.indexOf("$Nodes") + 1])).toBe(nodes);
    const rows = text.slice(text.indexOf("$Elements") + 2, text.indexOf("$EndElements")).map((line) => line.split(" ").map(Number));
    const volumes = rows.filter((row) => row[1] === 17);
    expect(volumes).toHaveLength(elements);
    expect(rows.slice(0, elements)).toEqual(volumes);
    expect(rows.slice(elements).every((row) => row[1] === 16)).toBe(true);
    const xs = text.slice(text.indexOf("$Nodes") + 2, text.indexOf("$EndNodes")).map((line) => Number(line.split(" ")[1]));
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(20, 6);
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();
  });

  await test.step("run: the deck holds hexahedra, and the reaction is the half's 400 N", async () => {
    await treeRow(page, "Solver").click();
    const solver = page.getByRole("region", { name: "Solver", exact: true });
    const run = await readyToRun(solver);
    await run.click();
    const results = page.getByRole("complementary", { name: "Settings" }).getByRole("region", { name: "Run", exact: true }).getByLabel("Run results");
    await expect(results).toContainText("Von Mises stress, max", { timeout: 300_000 });
    // 1 MPa on the kept half's whole 20 × 20 mm top, the hole defeatured, is 400 N down; the end
    // pushes back up. The top around the hole would give 387 N, the whole plate's top 800 N.
    await expect.poll(() => forceLines(results)).toMatch(/Reaction, Fixed support 1\s*\(.*, .*, 400(\.0+)?\) N/);
    await expect(results).toContainText(/Out of balance.*force [\d.e-]+ % of/);
    await page.getByRole("button", { name: "Go to Results", exact: true }).click();
    await expect(page.getByRole("region", { name: "Legend", exact: true })).toContainText("Von Mises stress (MPa)", { timeout: 60_000 });
    await page.screenshot({ path: `${OUT}/e16-results.png` });

    // The solver input the run stored: 20-node hexahedra, and no tetrahedra.
    await unfold(page.getByRole("complementary", { name: "Settings" }), "Run record");
    const record = page.getByLabel("Run record");
    const href = await record.getByRole("link", { name: "View deck.inp" }).getAttribute("href");
    expect(href).not.toBeNull();
    const deck = await (await page.request.get(href as string)).text();
    expect(deck).toMatch(/\*ELEMENT,\s*TYPE=C3D20R/i);
    expect(deck).not.toMatch(/TYPE=C3D10/i);
  });
});
