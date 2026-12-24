// SPDX-License-Identifier: AGPL-3.0-or-later
// E-01 (docs/VERIFICATION.md): upload, select faces, material, support, pressure, mesh, run, see
// the contour and switch to other result quantities (M3.1), read reactions (M3.2), and read the
// min/max markers and probe a node (M3.3), cut it with a plane (M3.4), show the safety factor against
// yield (M3.5), save a view and bring it back (M3.6), show the result in other units (M3.7) and
// export it as CSV and VTK files (M3.8), set the report options with a logo (M7.1) and unit system
// (M7.6) and draw the report's figures (M7.2), and plot von Mises along a path through two probes
// (M21.5, Advanced mode only), all through the UI. The model is a 40 × 20 × 10 mm block (e2e/block.py), fixed at its
// x = 40 mm end and pressed on its top face, z = 10 mm. Both faces look towards the viewer's
// starting camera, so they can be clicked without turning the model.
//
// With CLEARFEA_E2E_MODE=simple the same steps run in Simple mode (M19.2d, ADR-183): alice's
// profile is set to Simple first and back to Advanced at the end, and the one L2 setting the test
// changes, the equation solver, is reached by switching that simulation to Advanced and back.
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { deflateSync } from "node:zlib";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { expectModeMarked, forceLines, newProject, ribbonCommand, saveWithEnter, simulationMode, unfold as unfoldGroup, userMenu } from "./home";

const MODEL = process.env.CLEARFEA_E2E_MODEL ?? "";
const OUT = process.env.CLEARFEA_E2E_OUT ?? "e2e-results";
const SIMPLE = process.env.CLEARFEA_E2E_MODE === "simple";

/** Sets the mode alice's simulations open in (M19.2d); the page reads it when it loads. */
async function setMode(page: Page, interfaceMode: "simple" | "advanced"): Promise<void> {
  const reply = await page.request.patch("/api/profile", { data: { interfaceMode } });
  expect(reply.ok()).toBe(true);
}

test.afterEach(async ({ page }) => {
  if (SIMPLE) await setMode(page, "advanced");
});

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

/**
 * Clicks the face in the viewer, the way a user does: moves the pointer over the model until the
 * viewer names that face under it, then clicks there. It finds the face whatever the framing;
 * `fromTheEnd` searches from the other corner of the viewer, for a second place on the same face.
 */
async function clickFace(page: Page, tag: number, fromTheEnd = false): Promise<void> {
  const canvas = page.locator(".viewer-canvas canvas");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("The viewer has no canvas.");
  const hover = page.locator(".viewer-hover");
  const steps = 24;
  // From the end, the search starts at the other corner, so it finds another place on the face.
  const along = (k: number) => (fromTheEnd ? steps - k : k);
  for (let i = 1; i < steps; i++) {
    for (let j = 1; j < steps; j++) {
      const x = box.x + (box.width * along(i)) / steps;
      const y = box.y + (box.height * along(j)) / steps;
      await page.mouse.move(x, y);
      if ((await hover.textContent())?.startsWith(`Face ${tag},`)) {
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

/** A small PNG logo made here (no image is kept in the repository): a dark bar on white. */
function logoPng(width: number, height: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Buffer) => {
    let c = 0xffffffff;
    for (const b of bytes) c = (crcTable[(c ^ b) & 0xff] as number) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height, 0xff);
  for (let y = 0; y < height; y++) {
    rows[y * (width * 3 + 1)] = 0;
    for (let x = 0; x < width; x++) {
      if (y > height / 3 && y < (2 * height) / 3 && x > width / 10 && x < (9 * width) / 10) {
        rows.set([0x1f, 0x4e, 0x79], y * (width * 3 + 1) + 1 + x * 3);
      }
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Enter saves the panel's changes (M19.12b); the header then says they are stored. */
async function saved(page: Page): Promise<void> {
  await saveWithEnter(page);
}

test("E-01: from a STEP file to a stress contour in the browser", async ({ page }) => {
  expect(MODEL, "CLEARFEA_E2E_MODEL names the STEP file; run the test with `make e2e`").not.toBe("");

  await test.step("sign in", async () => {
    await page.goto("/app?sign-in");
    await page.getByLabel("Login").fill("alice");
    await page.getByLabel("Password").fill("alice-local");
    await page.getByRole("button", { name: "Sign in" }).click();
    if (SIMPLE) {
      await expect(page.getByRole("button", { name: "User menu" })).toBeVisible();
      await setMode(page, "simple");
      await page.reload();
    }
    await newProject(page, "E-01 block");
  });

  const geometry = page.getByRole("region", { name: "Geometry", exact: true });
  await test.step("upload the STEP file and confirm its unit", async () => {
    // A new project's empty state says what to do first (M17.4).
    await expect(geometry.getByText("Upload a STEP file to start.")).toBeVisible();
    await page.screenshot({ path: `${OUT}/e01-empty-project.png` });
    await geometry.locator('input[type="file"]').setInputFiles({
      name: basename(MODEL),
      mimeType: "application/step",
      buffer: readFileSync(MODEL),
    });
    await expect(geometry.getByText("The file says its length unit is")).toBeVisible({ timeout: 120_000 });
    await expect(geometry.getByLabel("Length unit of the file")).toHaveValue("mm");
    await geometry.getByRole("button", { name: "Confirm unit" }).click();
    await expect(geometry.getByText("40 × 20 × 10 mm")).toBeVisible();
  });

  await test.step("start the setup", async () => {
    await page.getByRole("button", { name: "Start setup" }).click();
    await expect(treeRow(page, "Materials")).toBeVisible();
  });

  const settings = page.getByRole("complementary", { name: "Settings" });
  await test.step("material", async () => {
    await treeRow(page, "Materials").click();
    await page.getByRole("button", { name: "Add an empty material" }).click();
    const material = page.getByRole("region", { name: "Material", exact: true });
    await material.getByLabel("Young's modulus", { exact: true }).fill("200");
    await material.getByLabel("Young's modulus unit").selectOption("GPa");
    await material.getByLabel("Poisson's ratio", { exact: true }).fill("0.3");
    await material.getByLabel("Yield strength", { exact: true }).fill("250");
    await material.getByLabel("Yield strength unit").selectOption("MPa");
    await expect(material.getByRole("checkbox", { name: "Body 1" })).toBeChecked();
    await saved(page);
  });

  const end = await faceWithBox(page, [0.04, 0, 0], [0.04, 0.02, 0.01]);
  const top = await faceWithBox(page, [0, 0, 0.01], [0.04, 0.02, 0.01]);
  const selection = page.getByRole("region", { name: "Selected faces", exact: true });

  await test.step("fixed support on the end face", async () => {
    await clickFace(page, end);
    await expect(selection).toContainText(`1 face selected: ${end}`);
    await treeRow(page, "Supports").click();
    await page.getByRole("button", { name: "Add a fixed support" }).click();
    const support = page.getByRole("region", { name: "Fixed support", exact: true });
    await expect(support.getByTitle(`Faces ${end}`, { exact: true })).toBeVisible();
    await saved(page);
  });

  await test.step("pressure on the top face", async () => {
    await selection.getByRole("button", { name: "Clear" }).click();
    await clickFace(page, top);
    await expect(selection).toContainText(`1 face selected: ${top}`);
    await treeRow(page, "Loads").click();
    await page.getByRole("button", { name: "Add a pressure", exact: true }).click();
    const pressure = page.getByRole("region", { name: "Pressure", exact: true });
    await expect(pressure.getByTitle(`Faces ${top}`, { exact: true })).toBeVisible();
    await pressure.getByLabel("Magnitude", { exact: true }).fill("1");
    await pressure.getByLabel("Magnitude unit").selectOption("MPa");
    await saved(page);
  });

  await test.step("mesh", async () => {
    await treeRow(page, "Mesh 1").click();
    const mesh = page.getByRole("region", { name: "Mesh", exact: true });
    if (SIMPLE) {
      // Simple mode sizes a new mesh by fineness alone (SPEC 4.1, M20.10f); the global size is Advanced.
      await expect(mesh.getByLabel("Fineness")).toHaveValue("5");
      await expect(mesh.getByLabel("Global size", { exact: true })).toHaveCount(0);
    } else {
      await unfoldGroup(mesh, "Advanced");
      await mesh.getByLabel("Global size", { exact: true }).fill("5");
      await mesh.getByLabel("Global size unit").selectOption("mm");
      await saved(page);
    }
    await mesh.getByRole("button", { name: "Generate mesh" }).click();
    await expect(page.getByText(/^Mesh: [\d,]+ elements, [\d,]+ nodes$/)).toBeVisible({ timeout: 120_000 });
  });

  await test.step("a second named mesh, then back to one (M15.2)", async () => {
    await treeRow(page, "Mesh").click();
    await settings.getByRole("region", { name: "Mesh", exact: true }).getByRole("button", { name: "Add mesh" }).click();
    await expect(treeRow(page, "Mesh 2")).toBeVisible();
    await expect(treeRow(page, "Mesh 1 \\(for runs\\)")).toBeVisible();
    await saved(page);
    await settings.getByRole("region", { name: "Mesh", exact: true }).getByRole("button", { name: "Delete mesh" }).click();
    await expect(treeRow(page, "Mesh 2")).toHaveCount(0);
    await saved(page);
  });

  await test.step("run and see the von Mises contour", async () => {
    // How the run is solved is the simulation control (M15.3); the run then opens in its own panel.
    await treeRow(page, "Solver").click();
    const control = settings.getByRole("region", { name: "Solver", exact: true });
    const run = settings.getByRole("region", { name: "Run", exact: true });
    await expect(control.getByRole("region", { name: "Before running", exact: true })).toHaveCount(0);
    // The estimate before the run (M2.12): memory and time; no machine size is shown (M18.4).
    const estimate = control.getByRole("region", { name: "Estimate", exact: true });
    await expect(estimate).toContainText(/Solver memory.*about [\d.]+ (MiB|GiB)/);
    await expect(estimate.getByLabel("Machine size")).toHaveCount(0);
    await page.screenshot({ path: `${OUT}/e01-estimate.png` });
    // In Simple mode the solver is chosen automatically (SPEC 10.1): it is chosen in Advanced.
    // The switch is in the title bar's user menu since M25.8 (ADR-348 item 8).
    if (SIMPLE) {
      await expect(control.getByRole("region", { name: "Equation solver", exact: true })).toHaveCount(0);
      await simulationMode(page, "Advanced");
    }
    // The equation solver (ADR-063): PaStiX by default; an iterative one shows its accuracy note.
    const solver = control.getByRole("region", { name: "Equation solver", exact: true });
    const choice = solver.getByLabel("Equation solver");
    await expect(choice).toHaveValue("pastix");
    await choice.selectOption("iterative_cholesky");
    await expect(solver).toContainText("Iterative solvers stop at a fixed relative residual");
    await page.screenshot({ path: `${OUT}/e01-solver-iterative.png` });
    await choice.selectOption("pastix");
    await expect(solver).not.toContainText("Iterative solvers stop");
    await page.screenshot({ path: `${OUT}/e01-solver.png` });
    if (SIMPLE) {
      await simulationMode(page, "default");
      await expectModeMarked(page, "Use my default (Simple)");
      await expect(solver).toHaveCount(0);
    }
    await expect(control.getByRole("button", { name: "Run", exact: true })).toBeEnabled({ timeout: 10_000 });
    await control.getByRole("button", { name: "Run", exact: true }).click();
    await expect(run.getByRole("heading", { name: "Run 1" })).toBeVisible();
    await expect(run.getByLabel("Run results")).toContainText("Von Mises stress, max", { timeout: 180_000 });
    // The estimate is in the record's details (M25.7a).
    await unfoldGroup(run, "Run record");
    await run.getByRole("button", { name: "Details", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Run 1 details" })).toContainText(/Estimate.*about \d+ s/);
    await page.getByRole("dialog", { name: "Run 1 details" }).getByRole("button", { name: "Close", exact: true }).click();
    await expect(run.getByLabel("Run record")).toContainText(/Solver\s*PaStiX/);

    // A finished run offers Results and moves nowhere by itself (SPEC 13.2 rule 4): take the offer.
    await page.getByRole("button", { name: "Go to Results", exact: true }).click();
    const legend = page.getByRole("region", { name: "Legend", exact: true });
    await expect(legend).toContainText("Von Mises stress (MPa)", { timeout: 60_000 });
    await expect(legend.getByRole("listitem")).toHaveCount(9);
    await expect(legend).toContainText("Deformed shape, scale ×");
    await page.screenshot({ path: `${OUT}/e01-contour.png` });

    // The run list (M15.3) gives each run's largest values.
    await treeRow(page, "Runs").click();
    await expect(settings.getByLabel("Run 1 largest values")).toContainText("Largest von Mises stress");
    await page.screenshot({ path: `${OUT}/e01-runs.png` });
    await treeRow(page, "Run 1").click();
    await expect(run.getByLabel("Run results")).toBeVisible();
  });

  await test.step("read the lines of solver input the support wrote (M22.10)", async () => {
    await treeRow(page, "Fixed support 1").click();
    const strip = page.getByRole("region", { name: "Solver input of the item", exact: true });
    if (SIMPLE) {
      // Simple mode draws no keyword strip (SPEC 2.3: the keyword preview is L3).
      await expect(strip).toHaveCount(0);
    } else {
      const fold = strip.getByRole("button", { name: "Solver input", exact: true });
      await fold.click();
      const lines = strip.getByRole("group", { name: "Solver input of Fixed support 1", exact: true });
      await expect(lines).toContainText('** Fixed support fixed-1 "Fixed support 1"');
      await expect(lines).toContainText("*NSET, NSET=S1");
      await expect(lines).toContainText("*BOUNDARY");
      await expect(lines).toContainText("S1, 1, 3");
      await expect(strip).toContainText("Run 1");
      await expect(strip.getByRole("note", { name: "Setup changed" })).toHaveCount(0);
      await page.screenshot({ path: `${OUT}/e01-keywords.png` });
      // Folded again, as the later steps' panels expect it.
      await fold.click();
    }
    await treeRow(page, "Run 1").click();
    await expect(settings.getByRole("region", { name: "Run", exact: true }).getByLabel("Run results")).toBeVisible();
  });

  await test.step("switch to a principal stress and a strain component (M3.1)", async () => {
    // What the model shows is a fold of the run's panel; the ribbon holds the same (M25.7a).
    await unfoldGroup(settings, "Show on the model");
    const quantity = settings.getByLabel("Quantity");
    const legend = page.getByRole("region", { name: "Legend", exact: true });
    await quantity.selectOption("principal3");
    await expect(legend).toContainText("Minimum principal stress σ3 (MPa)");
    await page.screenshot({ path: `${OUT}/e01-principal.png` });
    await quantity.selectOption("strainZZ");
    await expect(legend).toContainText("Normal strain εzz (mm/mm)");
    await page.screenshot({ path: `${OUT}/e01-strain.png` });
  });

  await test.step("read the reactions, the load totals and the balance (M3.2)", async () => {
    const results = settings.getByLabel("Run results");
    await expect.poll(() => forceLines(results)).toMatch(/Reaction, .*\(.*\) N/);
    await expect(results).toContainText(/moment \(.*\) N·mm about the faces' centre at \(.*\) mm/);
    await expect.poll(() => forceLines(results)).toMatch(/Applied, /);
    await expect(results).toContainText(/Out of balance.*force [\d.e-]+ % of [\d.]+ N, moment [\d.e-]+ % of [\d.]+ N·mm/);
    await results.getByText("Out of balance", { exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/e01-reactions.png` });
  });

  await test.step("read the min/max markers and probe a node on the top face (M3.3)", async () => {
    // What the model shows is a fold of the run's panel; the ribbon holds the same (M25.7a).
    await unfoldGroup(settings, "Show on the model");
    await settings.getByLabel("Quantity").selectOption("vonMises");
    const legend = page.getByRole("region", { name: "Legend", exact: true });
    await expect(legend).toContainText("Von Mises stress (MPa)");
    const number = (text: string | null) => Number(/(-?[\d.e+-]+) MPa/.exec(text ?? "")?.[1]);
    const max = page.locator(".viewer-marker-max");
    const min = page.locator(".viewer-marker-min");
    await expect(max).toHaveText(/^Max [\d.e+-]+ MPa$/);
    // "Surface min" where a node inside the block has a smaller stress than its surface (M22.33).
    await expect(min).toHaveText(/^(Min|Surface min) [\d.e+-]+ MPa$/);
    // Probe is a tool, off when a run is opened (M25.1, ADR-348 item 3): nothing asks for a
    // click until it is pressed.
    const probes = page.getByRole("region", { name: "Probes", exact: true });
    const probe = page.getByRole("toolbar", { name: "Ribbon", exact: true }).getByRole("button", { name: "Probe", exact: true });
    await expect(probe).toHaveAttribute("aria-pressed", "false");
    await expect(probes).toHaveCount(0);
    await probe.click();
    await expect(probe).toHaveAttribute("aria-pressed", "true");
    await expect(probes).toHaveText("Click the model to probe the value at the nearest node.");
    await clickFace(page, top);
    // A node of the top face: its undeformed z is 10 mm.
    const row = probes.getByRole("listitem");
    await expect(row).toHaveText(/^1: [\d.e+-]+ MPa at \([\d.e+-]+, [\d.e+-]+, 10\) mm$/);
    await expect(page.locator(".viewer-marker-probe")).toHaveText(/^1: [\d.e+-]+ MPa$/);
    const value = number(await row.textContent());
    expect(value).toBeGreaterThanOrEqual(number(await min.textContent()));
    expect(value).toBeLessThanOrEqual(number(await max.textContent()));
    await page.screenshot({ path: `${OUT}/e01-probe.png` });
    // Just below the legend, the line naming the face under the pointer comes and the legend stays
    // where it is, so the click there reaches the model too (M24.28).
    // The first probe goes first: a click on a node already probed takes its probe away.
    await probes.getByRole("button", { name: "Clear probes" }).click();
    await expect(row).toHaveCount(0);
    // The clicks that picked faces before the run chose no view, so the model was framed clear of the
    // legend when it came (M22.29): a drag with the right button moves it under the legend.
    const canvas = await page.locator(".viewer-canvas canvas").boundingBox();
    if (!canvas) throw new Error("The viewer has no canvas.");
    const from = { x: canvas.x + canvas.width / 2, y: canvas.y + canvas.height * 0.8 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(from.x - 160, from.y + 40, { steps: 8 });
    await page.mouse.up({ button: "right" });
    await page.mouse.move(0, 0);
    const hover = page.locator(".viewer-hover");
    await expect(hover).toBeEmpty();
    const atRest = await legend.boundingBox();
    if (!atRest) throw new Error("The legend is not drawn.");
    const under = { x: atRest.x + atRest.width - 6, y: atRest.y + atRest.height + 8 };
    await page.mouse.move(under.x, under.y);
    await expect(hover).toHaveText(/^Face \d+, /);
    expect(await legend.boundingBox()).toEqual(atRest);
    await page.mouse.click(under.x, under.y);
    await expect(row).toHaveCount(1);
    await page.screenshot({ path: `${OUT}/e01-probe-under-legend.png` });
    // Escape turns the tool off; the probe placed stays listed and marked.
    await page.keyboard.press("Escape");
    await expect(probe).toHaveAttribute("aria-pressed", "false");
    await expect(row).toHaveCount(1);
    await expect(page.locator(".viewer-marker-probe")).toHaveCount(1);
  });

  await test.step("cut the model across x and then y (M3.4)", async () => {
    await page.getByRole("region", { name: "Probes", exact: true }).getByRole("button", { name: "Clear probes" }).click();
    await page.getByLabel("Cut plane", { exact: true }).check();
    const cut = page.getByRole("region", { name: "Cut plane", exact: true });
    // Across x through the middle of the block, x = 20 mm.
    await expect(cut).toContainText("x = 20 mm");
    await expect(cut).toContainText(/Cuts [\d,]+ elements\./, { timeout: 60_000 });
    const legend = page.getByRole("region", { name: "Legend", exact: true });
    await expect(legend.getByRole("listitem")).toHaveCount(9);
    await expect(page.locator(".viewer-marker-max")).toHaveText(/^(Max|Drawn max) [\d.e+-]+ MPa$/);
    await page.screenshot({ path: `${OUT}/e01-cut.png` });
    await cut.getByLabel("y", { exact: true }).check();
    await expect(cut).toContainText("y = 10 mm");
    await expect(cut).toContainText(/Cuts [\d,]+ elements\./);
    await expect(page.locator("body")).not.toContainText(/\b(PASS|FAIL)\b|compliant/i);
    await page.screenshot({ path: `${OUT}/e01-cut-y.png` });
  });

  await test.step("show the safety factor against yield (M3.5)", async () => {
    await page.getByRole("checkbox", { name: "Cut plane", exact: true }).uncheck();
    // What the model shows is a fold of the run's panel; the ribbon holds the same (M25.7a).
    await unfoldGroup(settings, "Show on the model");
    const quantity = settings.getByLabel("Quantity");
    const max = page.locator(".viewer-marker-max");
    const min = page.locator(".viewer-marker-min");
    await quantity.selectOption("vonMises");
    await expect(max).toHaveText(/^Max [\d.e+-]+ MPa$/);
    const largestStress = Number(/Max ([\d.e+-]+) MPa/.exec((await max.textContent()) ?? "")?.[1]);
    await quantity.selectOption("safetyFactor");
    const legend = page.getByRole("region", { name: "Legend", exact: true });
    await expect(legend).toContainText("Safety factor against yield");
    await expect(legend).not.toContainText("Safety factor against yield (");
    // A number without a unit; the smallest factor sits where von Mises is largest: 250 MPa over it.
    await expect(min).toHaveText(/^Min [\d.e+-]+$/);
    const smallest = Number(/Min ([\d.e+-]+)/.exec((await min.textContent()) ?? "")?.[1]);
    expect(Math.abs(smallest - 250 / largestStress) / smallest).toBeLessThan(2e-3);
    const results = settings.getByLabel("Run results");
    await expect(results).toContainText(/Safety factor, min[\d.]+against yield, at \(.*\) mm/);
    await expect(page.locator("body")).not.toContainText(/\b(PASS|FAIL)\b|compliant/i);
    await page.screenshot({ path: `${OUT}/e01-safety.png` });
  });

  await test.step("save a view and bring it back (M3.6)", async () => {
    // One body: nothing to hide, so the viewer has no Bodies button (the tree's Bodies row,
    // M4.1, is not it).
    const viewer = page.getByRole("main", { name: "3D viewer" });
    await expect(viewer.getByRole("button", { name: /^Bodies/ })).toHaveCount(0);
    // What the model shows is a fold of the run's panel; the ribbon holds the same (M25.7a).
    await unfoldGroup(settings, "Show on the model");
    const quantity = settings.getByLabel("Quantity");
    const legend = page.getByRole("region", { name: "Legend", exact: true });
    await quantity.selectOption("principal1");
    await page.getByRole("checkbox", { name: "Cut plane", exact: true }).check();
    const cut = page.getByRole("region", { name: "Cut plane", exact: true });
    await expect(cut).toContainText(/Cuts [\d,]+ elements\./, { timeout: 60_000 });
    await page.getByRole("button", { name: "Views", exact: true }).click();
    const views = page.getByRole("region", { name: "Saved views", exact: true });
    await expect(views).toContainText("No saved views yet.");
    await views.getByLabel("View name").fill("σ1 cut at mid-length");
    await views.getByRole("button", { name: "Save view" }).click();
    await expect(views).toContainText('Saved the view "σ1 cut at mid-length".');
    // Kept by the API, so it is there for the report and after a reload.
    const list = await page.request.get("/api/simulations");
    const { simulations } = (await list.json()) as { simulations: { id: string }[] };
    const stored = await page.request.get(`/api/simulations/${simulations[0]?.id}/views`);
    expect(((await stored.json()) as { views: { name: string }[] }).views.map((v) => v.name)).toEqual([
      "σ1 cut at mid-length",
    ]);

    await page.getByRole("checkbox", { name: "Cut plane", exact: true }).uncheck();
    await quantity.selectOption("displacement");
    await page.getByRole("button", { name: "Reset view" }).click();
    await expect(legend).toContainText("Displacement magnitude (mm)");
    await views.getByRole("button", { name: "σ1 cut at mid-length", exact: true }).click();
    await expect(legend).toContainText("Maximum principal stress σ1 (MPa)");
    await expect(quantity).toHaveValue("principal1");
    await expect(page.getByRole("checkbox", { name: "Cut plane", exact: true })).toBeChecked();
    await expect(cut).toContainText("x = 20 mm");
    await page.screenshot({ path: `${OUT}/e01-view.png` });
  });

  await test.step("choose the legend's colours, bands and range and read the statistics in the ribbon (M17.1)", async () => {
    const ribbon = page.getByRole("toolbar", { name: "Ribbon", exact: true });
    await expect(ribbon.getByRole("tab", { name: "Results" })).toHaveAttribute("aria-selected", "true");
    await ribbon.getByLabel("Quantity").selectOption("vonMises");
    const legend = page.getByRole("region", { name: "Legend", exact: true });
    const max = page.locator(".viewer-marker-max");
    await expect(legend).toContainText("Von Mises stress (MPa)");
    // The saved view brought its cut plane back, which leaves out the block's largest stress (M22.33).
    await expect(max).toHaveText(/^Drawn max [\d.e+-]+ MPa$/);
    const largest = Number(/max ([\d.e+-]+) MPa/i.exec((await max.textContent()) ?? "")?.[1]);
    await ribbon.getByLabel("Colours").selectOption("viridis");
    await ribbon.getByLabel("Bands").selectOption("6");
    await expect(legend.getByRole("listitem")).toHaveCount(6);
    // A fixed range up to half the largest value: the top band starts below it.
    await ribbon.getByRole("button", { name: "Range" }).click();
    const range = page.getByRole("region", { name: "Legend range", exact: true });
    await range.getByLabel("Legend from").fill("0");
    await range.getByLabel("Legend to").fill(String(Number((largest / 2).toPrecision(3))));
    await range.getByRole("radio", { name: "Fixed range" }).check();
    await expect(legend).toContainText("Fixed range; values drawn run from");
    await expect(ribbon.getByRole("button", { name: "Fixed range" })).toBeVisible();
    // The statistics' largest value is the max marker's, here on the cut plane's section too.
    await ribbon.getByRole("button", { name: "Statistics" }).click();
    const statistics = page.getByRole("region", { name: "Statistics", exact: true });
    await expect(statistics).toContainText(`Largest${largest} MPa at (`);
    await expect(statistics).toContainText(/Smallest[\d.e+-]+ MPa at \(/);
    await expect(statistics).toContainText(/Mean over the area drawn[\d.e+-]+ MPa/);
    await expect(page.locator("body")).not.toContainText(/\b(PASS|FAIL)\b|compliant/i);
    await page.screenshot({ path: `${OUT}/e01-legend-statistics.png` });
    // Back to the default legend for the steps that follow.
    await range.getByRole("radio", { name: /Values drawn/ }).check();
    await ribbon.getByLabel("Colours").selectOption("rainbow");
    await ribbon.getByLabel("Bands").selectOption("9");
    await expect(legend.getByRole("listitem")).toHaveCount(9);
    await range.getByRole("button", { name: "Close the legend range" }).click();
    await statistics.getByRole("button", { name: "Close the statistics" }).click();
    await expect(statistics).toHaveCount(0);
  });

  await test.step("animate the deformed shape, take a screenshot and record a video in the ribbon (M17.2)", async () => {
    const ribbon = page.getByRole("toolbar", { name: "Ribbon", exact: true });
    const legend = page.getByRole("region", { name: "Legend", exact: true });
    await ribbon.getByLabel("Deformed shape").selectOption("auto");
    await expect(legend).toContainText(/Deformed shape, scale ×[\d,]+$/);
    const auto = Number(/scale ×([\d,]+)$/.exec((await legend.textContent()) ?? "")?.[1]?.replaceAll(",", ""));
    // The Deformed shape and Colours fields list "scale" among their options, so match the label's start.
    await ribbon.getByLabel(/^Scale/).selectOption("2");
    await expect(legend).toContainText(`Deformed shape, scale ×${(2 * auto).toLocaleString("en-US")}`);
    await ribbon.getByRole("button", { name: "Play" }).click();
    // The markers mark the drawn shape, so they hide while it moves.
    await expect(page.locator(".viewer-markers")).toBeHidden();
    await ribbon.getByLabel(/^Speed/).selectOption("2");
    await ribbon.getByRole("button", { name: "Pause" }).click();
    await expect(ribbon.getByRole("button", { name: "Play" })).toBeVisible();
    await ribbon.getByRole("button", { name: "Play" }).click();
    const save = async (name: string) => {
      // The Export group is folded at this window's width (M25.3): the command is in its list.
      const command = await ribbonCommand(page, name);
      const [file] = await Promise.all([page.waitForEvent("download", { timeout: 30_000 }), command.click()]);
      const path = `${OUT}/${file.suggestedFilename()}`;
      await file.saveAs(path);
      return { name: file.suggestedFilename(), bytes: readFileSync(path) };
    };
    const picture = await save("Screenshot");
    expect(picture.name).toBe("clearfea-von-mises-stress.png");
    expect(picture.bytes.subarray(1, 4).toString("latin1")).toBe("PNG");
    const video = await save("Record video");
    expect(video.name).toBe("clearfea-von-mises-stress.webm");
    // A WebM file is EBML: it starts 1A 45 DF A3.
    expect(video.bytes.subarray(0, 4).toString("hex")).toBe("1a45dfa3");
    expect(video.bytes.length).toBeGreaterThan(1000);
    // Each saved file is confirmed by a toast (M17.4).
    await expect(page.locator(".toasts")).toContainText("Video saved as clearfea-von-mises-stress.webm.");
    await page.screenshot({ path: `${OUT}/e01-animation.png` });
    await ribbon.getByRole("button", { name: "Stop" }).click();
    await expect(page.locator(".viewer-markers")).toBeVisible();
    await ribbon.getByLabel(/^Scale/).selectOption("1");
    await expect(legend).toContainText(`Deformed shape, scale ×${auto.toLocaleString("en-US")}`);
  });

  await test.step("look inside with an iso-surface and a threshold from the ribbon (M17.3)", async () => {
    const ribbon = page.getByRole("toolbar", { name: "Ribbon", exact: true });
    await ribbon.getByLabel("Quantity").selectOption("vonMises");
    await (await ribbonCommand(page, "Iso-surface")).click();
    const iso = page.getByRole("region", { name: "Iso-surface", exact: true });
    await expect(iso).toContainText(/Passes through [\d,]+ elements\./, { timeout: 60_000 });
    await iso.getByLabel("Value slider").fill("150");
    await expect(iso).toContainText(/Passes through [\d,]+ elements\./);
    await (await ribbonCommand(page, "Threshold")).click();
    const threshold = page.getByRole("region", { name: "Threshold", exact: true });
    await expect(threshold).toContainText(/Keeps [\d,]+ of [\d,]+ elements\./, { timeout: 60_000 });
    const kept = (text: string | null) => Number(/Keeps ([\d,]+) of/.exec(text ?? "")?.[1]?.replaceAll(",", ""));
    const all = kept(await threshold.textContent());
    await threshold.getByLabel("From slider").fill("100");
    await expect.poll(async () => kept(await threshold.textContent())).toBeLessThan(all);
    await expect(page.locator("body")).not.toContainText(/\b(PASS|FAIL)\b|compliant/i);
    await page.screenshot({ path: `${OUT}/e01-iso-threshold.png` });
    await iso.getByRole("button", { name: "Close the iso-surface" }).click();
    await threshold.getByRole("button", { name: "Close the threshold" }).click();
    await expect(threshold).toHaveCount(0);
  });

  await test.step("plot von Mises along a path through two probes and save it as CSV (M21.5)", async () => {
    // Path plot is an Advanced command (SPEC 13.3, L2): Simple mode's ribbon does not show it.
    if (SIMPLE) return;
    const ribbon = page.getByRole("toolbar", { name: "Ribbon", exact: true });
    await ribbon.getByLabel("Quantity").selectOption("vonMises");
    // Room for the panel: the saved views close (the next step opens and closes them).
    const views = page.getByRole("region", { name: "Saved views", exact: true });
    if ((await views.count()) > 0) await (await ribbonCommand(page, "Saved views")).click();
    await expect(views).toHaveCount(0);
    // Two probes on the top face, far apart.
    const probes = page.getByRole("region", { name: "Probes", exact: true });
    const clear = probes.getByRole("button", { name: "Clear probes" });
    if ((await clear.count()) > 0) await clear.click();
    const probe = ribbon.getByRole("button", { name: "Probe", exact: true });
    if ((await probe.getAttribute("aria-pressed")) !== "true") await probe.click();
    await expect(probe).toHaveAttribute("aria-pressed", "true");
    await clickFace(page, top);
    await clickFace(page, top, true);
    const rows = probes.getByRole("listitem");
    await expect(rows).toHaveCount(2);
    const probed = async (k: number) => /^\d+: (.+ MPa) at /.exec((await rows.nth(k).textContent()) ?? "")?.[1] ?? "";
    const [first, second] = [await probed(0), await probed(1)];
    expect(first).toMatch(/^-?[\d.e+-]+ MPa$/);
    // Opened with no points, the panel picks them from clicks on the model.
    await ribbon.getByRole("button", { name: "Path plot" }).click();
    const path = page.getByRole("region", { name: "Path plot", exact: true });
    await expect(path.getByRole("button", { name: "Pick" })).toHaveAttribute("aria-pressed", "true");
    await expect(path).toContainText("Click the model or the cut plane's section to place point A.");
    await page.screenshot({ path: `${OUT}/e01-path-pick.png` });
    await path.getByRole("button", { name: "Through the probes" }).click();
    await expect(path.getByRole("status")).toHaveText(/^101 points over [\d.]+ mm\.$/, { timeout: 60_000 });
    // SPEC 19.5: the values along a path equal the probes at the same points.
    const at = (name: string) => path.locator(".viewer-path-values > div").filter({ hasText: `At ${name}` }).locator("dd");
    await expect(at("A")).toHaveText(first);
    await expect(at("B")).toHaveText(second);
    await expect(page.locator(".viewer-marker-path")).toHaveText(["A", "B"]);
    // The graph reads out the sample under the pointer.
    const graph = path.locator(".path-graph-hit");
    await graph.scrollIntoViewIfNeeded();
    const area = await graph.boundingBox();
    await graph.hover({ position: { x: (area?.width ?? 100) * 0.4, y: (area?.height ?? 50) / 2 } });
    await expect(path.locator("figcaption")).toHaveText(/^[\d.]+ mm along: -?[\d.e+-]+ MPa$/);
    await expect(page.locator("body")).not.toContainText(/\b(PASS|FAIL)\b|compliant/i);
    await page.screenshot({ path: `${OUT}/e01-path.png` });
    await path.getByRole("button", { name: "Save CSV" }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/e01-path-values.png` });
    const [file] = await Promise.all([
      page.waitForEvent("download", { timeout: 30_000 }),
      path.getByRole("button", { name: "Save CSV" }).click(),
    ]);
    expect(file.suggestedFilename()).toBe("clearfea-path-von-mises-stress.csv");
    const lines = readFileSync(await file.path(), "utf8").split("\r\n");
    expect(lines[0]).toBe("\uFEFFdistance (mm),x (mm),y (mm),z (mm),Von Mises stress (MPa)");
    expect(lines).toHaveLength(103);
    // The first sample is probe 1's node: its seven digits round to the four the probe shows.
    const csvFirst = Number(lines[1]?.split(",")[4]);
    const shownFirst = Number(first.replace(" MPa", ""));
    const lastDigit = 10 ** (Math.floor(Math.log10(Math.abs(shownFirst) || 1)) - 3);
    expect(Math.abs(csvFirst - shownFirst)).toBeLessThanOrEqual(0.5 * lastDigit * (1 + 1e-6));
    await path.getByRole("button", { name: "Close the path plot" }).click();
    await expect(path).toHaveCount(0);
    await expect(page.locator(".viewer-marker-path")).toHaveCount(0);
    await clear.click();
  });

  await test.step("work the cut plane, saved views and downloads from the ribbon (close of M17)", async () => {
    // Each command turns its tool over: on if it was off, off if it was on.
    const cut = page.getByRole("region", { name: "Cut plane", exact: true });
    const cutWas = await cut.count();
    await (await ribbonCommand(page, "Cut plane")).click();
    await expect(cut).toHaveCount(1 - cutWas);
    if (cutWas === 0) await expect(cut).toContainText(/Cuts [\d,]+ elements\./, { timeout: 60_000 });
    await (await ribbonCommand(page, "Cut plane")).click();
    await expect(cut).toHaveCount(cutWas);
    const views = page.getByRole("region", { name: "Saved views", exact: true });
    const viewsWere = await views.count();
    await (await ribbonCommand(page, "Saved views")).click();
    await expect(views).toHaveCount(1 - viewsWere);
    if (viewsWere === 0) await expect(views.getByRole("button", { name: "σ1 cut at mid-length", exact: true })).toBeVisible();
    await (await ribbonCommand(page, "Saved views")).click();
    await expect(views).toHaveCount(viewsWere);
    const reactions = await ribbonCommand(page, "Reactions CSV");
    const [file] = await Promise.all([page.waitForEvent("download", { timeout: 30_000 }), reactions.click()]);
    expect(file.suggestedFilename()).toMatch(/^clearfea-run-[0-9a-f]{8}-reactions\.csv$/);
    await expect(page.locator(".toasts")).toContainText(`Saved ${file.suggestedFilename()}.`);
    await page.screenshot({ path: `${OUT}/e01-ribbon-view-export.png` });
  });

  await test.step("show the result in units of its own without running again (M3.7)", async () => {
    // The one units table, so the test has no conversion factor of its own (CLAUDE.md).
    const table = JSON.parse(readFileSync(new URL("../../../packages/spec/units.json", import.meta.url), "utf8")) as {
      kinds: Record<string, { units: Record<string, { factor: number }> }>;
    };
    const factor = (kind: string, unit: string) => table.kinds[kind]?.units[unit]?.factor ?? Number.NaN;
    // What the model shows is a fold of the run's panel; the ribbon holds the same (M25.7a).
    await unfoldGroup(settings, "Show on the model");
    const quantity = settings.getByLabel("Quantity");
    const legend = page.getByRole("region", { name: "Legend", exact: true });
    const max = page.locator(".viewer-marker-max");
    await quantity.selectOption("vonMises");
    await expect(max).toHaveText(/^(Max|Drawn max) [\d.e+-]+ MPa$/);
    const inMpa = Number(/max ([\d.e+-]+) MPa/i.exec((await max.textContent()) ?? "")?.[1]);
    // The units shown are a fold of the run's panel (M25.7a).
    await unfoldGroup(settings, "Units shown");
    await settings.getByRole("combobox", { name: "Stress", exact: true }).selectOption("ksi");
    await expect(legend).toContainText("Von Mises stress (ksi)");
    await expect(max).toHaveText(/^(Max|Drawn max) [\d.e+-]+ ksi$/);
    const inKsi = Number(/max ([\d.e+-]+) ksi/i.exec((await max.textContent()) ?? "")?.[1]);
    const same = (inKsi * factor("pressure", "ksi")) / (inMpa * factor("pressure", "MPa"));
    expect(Math.abs(same - 1)).toBeLessThan(2e-3);
    const results = settings.getByLabel("Run results");
    await expect(results).toContainText(/Von Mises stress, max[\d.e+-]+ ksi/);
    // The cut plane's position follows a picked length unit: x = 20 mm is 0.7874 in.
    await settings.getByRole("combobox", { name: "Length", exact: true }).selectOption("in");
    await expect(results).toContainText(/Displacement, max[\d.e+-]+ inat \(.*\) in/);
    await page.getByRole("checkbox", { name: "Cut plane", exact: true }).check();
    const cut = page.getByRole("region", { name: "Cut plane", exact: true });
    await expect(cut).toContainText("x = 0.7874 in");
    await expect(cut).toContainText(/Cuts [\d,]+ elements\./, { timeout: 60_000 });
    await page.getByRole("checkbox", { name: "Cut plane", exact: true }).uncheck();
    await quantity.selectOption("strainZZ");
    await expect(legend).toContainText("Normal strain εzz (mm/mm)");
    await settings.getByRole("combobox", { name: "Strain", exact: true }).selectOption("µε");
    await expect(legend).toContainText("Normal strain εzz (µε)");
    await quantity.selectOption("vonMises");
    await settings.getByRole("group", { name: "Units shown", exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/e01-units.png` });
    // Kept for the user after the page is opened again; the input units stay the system's.
    await page.reload();
    await treeRow(page, "Run 1").click();
    await expect(legend).toContainText("Von Mises stress (ksi)", { timeout: 60_000 });
    await expect(page.getByRole("combobox", { name: "Unit system", exact: true })).toHaveValue("metric-mm");
    await unfoldGroup(settings, "Units shown");
    await settings.getByRole("button", { name: "Show all in the unit system" }).click();
    await expect(legend).toContainText("Von Mises stress (MPa)");
    await expect(page.locator("body")).not.toContainText(/\b(PASS|FAIL)\b|compliant/i);
  });

  await test.step("export the results as CSV and VTK files (M3.8)", async () => {
    await unfoldGroup(settings, "Export");
    const exports = settings.getByRole("region", { name: "Export", exact: true });
    const download = async (name: string) => {
      const [file] = await Promise.all([
        page.waitForEvent("download"),
        exports.getByRole("button", { name, exact: true }).click(),
      ]);
      const path = `${OUT}/${file.suggestedFilename()}`;
      await file.saveAs(path);
      return { name: file.suggestedFilename(), bytes: readFileSync(path) };
    };
    const record = settings.getByLabel("Run record");
    const nodeCount = Number(/elements, ([\d,]+) nodes/.exec((await record.textContent()) ?? "")?.[1]?.replaceAll(",", ""));
    expect(nodeCount).toBeGreaterThan(0);
    const results = settings.getByLabel("Run results");
    const largest = Number(/Von Mises stress, max([\d.e+-]+) MPa/.exec((await results.textContent()) ?? "")?.[1]);

    // A row per node in the units shown; its largest von Mises stress is the run's.
    const nodes = await download("Results at every node (CSV)");
    expect(nodes.name).toMatch(/^clearfea-run-[0-9a-f]{8}-nodes\.csv$/);
    const lines = nodes.bytes.toString("utf8").replace(/^\uFEFF/, "").trimEnd().split("\r\n");
    expect(lines).toHaveLength(nodeCount + 1);
    const header = (lines[0] ?? "").split(",");
    expect(header.slice(0, 4)).toEqual(["node", "x (mm)", "y (mm)", "z (mm)"]);
    const column = header.indexOf("von Mises stress (MPa)");
    expect(column).toBeGreaterThan(0);
    expect(header).toContain("safety factor");
    const vonMises = lines.slice(1).map((line) => Number(line.split(",")[column]));
    expect(Math.abs(Math.max(...vonMises) / largest - 1)).toBeLessThan(1e-3);

    // The support's reaction and the pressure's total, which balance.
    const reactions = await download("Reactions and loads (CSV)");
    const rows = reactions.bytes.toString("utf8").replace(/^\uFEFF/, "").trimEnd().split("\r\n");
    expect(rows[0]).toMatch(/^item,name,Fx \(N\),Fy \(N\),Fz \(N\),Mx \(N·mm\)/);
    expect(rows.map((r) => r.split(",")[0])).toEqual(["item", "reaction", "applied load"]);
    const fz = rows.slice(1).map((r) => Number(r.split(",")[4]));
    expect(Math.abs((fz[0] ?? 0) + (fz[1] ?? 0))).toBeLessThan(1e-3 * Math.abs(fz[1] ?? 1));

    // The mesh and every field, kept with the other outputs for a look in ParaView.
    const vtk = await download("Mesh and results (VTK)");
    expect(vtk.name).toMatch(/^clearfea-run-[0-9a-f]{8}\.vtu$/);
    const head = vtk.bytes.subarray(0, 4000).toString("latin1");
    expect(head).toMatch(/^<\?xml version="1.0"\?>\n<VTKFile type="UnstructuredGrid"/);
    expect(head).toContain(`NumberOfPoints="${nodeCount}"`);
    expect(head).toContain('Name="vonMises (Pa)"');
    await exports.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/e01-export.png` });
  });

  const report = settings.getByRole("region", { name: "Report", exact: true });
  /** A group of the Report panel, by its heading (the shared controls' Group, M25.2). */
  const group = (title: string) => report.locator(".ui-group").filter({ has: page.getByRole("button", { name: new RegExp(`^${title}`) }) });
  const unfold = (title: string) => report.getByRole("button", { name: new RegExp(`^${title}`), expanded: false }).click();
  await test.step("set the report options with a logo (M7.1) and the report's unit system (M7.6)", async () => {
    await treeRow(page, "Report").click();
    await expect(report.getByLabel("Report title", { exact: true })).toHaveValue(/.+/);
    // A new simulation's report is the Summary (M25.9); its sections and the company are folded.
    await expect(report.getByLabel("Preset", { exact: true })).toHaveValue("summary");
    await unfold("Sections");
    await report.getByRole("checkbox", { name: "Run warnings" }).uncheck();
    await report.getByRole("checkbox", { name: "σ1 cut at mid-length" }).check();
    await report.getByLabel("Document number", { exact: true }).fill("CF-E01-001");
    await report.getByLabel("Revision", { exact: true }).fill("A");
    await report.getByLabel("Prepared by", { exact: true }).fill("Alice");
    // The report prints in its own system, starting as the project's, whatever the results show.
    const reportUnits = report.getByLabel("Report unit system", { exact: true });
    await expect(reportUnits).toHaveValue("metric-mm");
    await reportUnits.selectOption("us-in");
    await unfold("Company");
    await report.getByLabel("Company name", { exact: true }).fill("Example Engineering");
    const logo = `${OUT}/e01-logo.png`;
    writeFileSync(logo, logoPng(240, 80));
    await report.getByLabel("Upload a logo", { exact: true }).setInputFiles(logo);
    await expect(report.getByText("PNG, 240 × 80 pixels")).toBeVisible();
    await expect(report.getByRole("img", { name: "Your logo" })).toHaveJSProperty("naturalWidth", 240);
    await report.getByRole("button", { name: "Save report options" }).click();
    await expect(report.getByText("Report options saved.")).toBeVisible();

    // Kept by the API: they come back after a reload.
    await page.reload();
    await treeRow(page, "Report").click();
    await expect(report.getByLabel("Document number", { exact: true })).toHaveValue("CF-E01-001");
    // The sections are the author's own now, so their group opens unfolded.
    await expect(report.getByLabel("Preset", { exact: true })).toHaveValue("custom");
    await unfold("Company");
    await expect(report.getByLabel("Company name", { exact: true })).toHaveValue("Example Engineering");
    await expect(report.getByLabel("Report unit system", { exact: true })).toHaveValue("us-in");
    await expect(page.getByLabel("Unit system", { exact: true })).toHaveValue("metric-mm");
    await expect(report.getByRole("checkbox", { name: "Run warnings" })).not.toBeChecked();
    await expect(report.getByRole("checkbox", { name: "σ1 cut at mid-length" })).toBeChecked();
    await expect(report.getByRole("img", { name: "Your logo" })).toHaveJSProperty("naturalWidth", 240);
    await expect(page.locator("body")).not.toContainText(/\b(PASS|FAIL)\b|compliant/i);
    await page.screenshot({ path: `${OUT}/e01-report-options.png`, fullPage: true });
    await report.getByLabel("Report unit system", { exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/e01-report-units.png` });
    await group("Company").scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/e01-report-company.png` });
  });

  await test.step("draw the report's figures (M7.2)", async () => {
    const figuresGroup = group("Figures");
    await unfold("Figures");
    await figuresGroup.getByRole("button", { name: "Draw the figures" }).click();
    // One for the support, one for the pressure, one for the view picked.
    await expect(figuresGroup.getByText("Drew 3 figures.")).toBeVisible({ timeout: 60_000 });
    const list = figuresGroup.getByRole("list", { name: "Figures" });
    const captions = ["Fixed support 1", "Pressure 1", 'Maximum principal stress σ1, view "σ1 cut at mid-length"'];
    for (const caption of captions) {
      await expect(list.getByRole("img", { name: caption })).toHaveJSProperty("naturalWidth", 1600);
    }
    // Stored on the run: a reload lists them again, in the report's order.
    await page.reload();
    await treeRow(page, "Report").click();
    await unfold("Figures");
    await expect(list.getByRole("listitem")).toHaveText(captions);
    const sources = await list.getByRole("img").evaluateAll((images) => images.map((i) => (i as HTMLImageElement).src));
    for (const [k, source] of sources.entries()) {
      const image = await page.request.get(source);
      expect(image.headers()["content-type"]).toBe("image/png");
      writeFileSync(`${OUT}/e01-figure-${k + 1}.png`, await image.body());
    }
    await figuresGroup.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/e01-report-figures.png` });
  });

  await test.step("open the Usage page (M18.4)", async () => {
    // The title bar's meter shows the solver time used today.
    await expect(page.getByTestId("usage-meter")).toHaveText(/^Today \d+:\d\d$/);
    await userMenu(page, "Usage");
    const usage = page.getByRole("region", { name: "Usage" });
    const table = usage.getByRole("table", { name: "Runs and meshes" });
    // The mesh and every run E-01 made, each with its lane and seconds.
    await expect(table.getByRole("row", { name: /Mesh of block\.step/ }).first()).toBeVisible();
    await expect(table.getByRole("row", { name: /Run of “/ }).first()).toBeVisible();
    await expect(usage.getByTestId("usage-used")).toHaveText(/^[\d,]+ s$/);
    await page.screenshot({ path: `${OUT}/e01-usage.png` });
    await usage.getByRole("button", { name: "Close" }).click();
    await expect(usage).toBeHidden();
  });
});
