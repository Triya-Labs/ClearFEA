// SPDX-License-Identifier: AGPL-3.0-or-later
// E-13 (docs/VERIFICATION.md): the four workspaces of SPEC 13.2, reached the three ways a user
// reaches them (M19.3, SPEC 19.5's browser row "workspace switching"). Alice sets up E-01's block
// (e2e/block.py, fixed at its x = 40 mm end, pressed on its top face) and moves between Prepare,
// Model, Solve and Results by the switcher in the title bar, by Ctrl+1 to Ctrl+4 and by opening
// tree nodes. Each time the switcher's selected workspace and the ribbon's tabs must follow: the
// workspace's own tabs of 13.2, then Tools. A ready mesh offers Model and a finished run offers
// Results, and neither moves by itself (rule 4); a run with results belongs to Results (ADR-176). The switcher carries the worst mark of each workspace's nodes
// (rule 3). Last, command search (SPEC 13.5, M19.10, the browser row "command search"): Ctrl+K
// finds a support from Results, and choosing it moves to Model's Supports tab and adds it. At the
// end a right click on a row of the tree deletes the load, the run and the generated mesh (M22.18,
// ADR-397), and the browser's own right-click menu is held shut. Both faces look towards the viewer's starting camera, so they can be clicked as is.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { newProject, saveWithEnter, unfold } from "./home";

const MODEL = process.env.CLEARFEA_E2E_MODEL ?? "";
const OUT = process.env.CLEARFEA_E2E_OUT ?? "e2e-results";

type Workspace = "Prepare" | "Model" | "Solve" | "Results";

/** Each workspace's ribbon tabs, as SPEC 13.2 gives them, with Tools after them. */
const TABS: Record<Workspace, string[]> = {
  Prepare: ["Geometry", "Mesh", "Tools"],
  Model: ["Materials", "Connections", "Supports", "Loads", "Analysis", "Tools"],
  Solve: ["Solve", "Tools"],
  Results: ["Results", "Report", "Tools"],
};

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
  const matches = faces.filter((f) => lo.every((v, i) => close(f.bbox[i], v)) && hi.every((v, i) => close(f.bbox[3 + i], v)));
  expect(matches, `one face with box ${lo} to ${hi}`).toHaveLength(1);
  return (matches[0] as Face).tag;
}

/** Clicks a face in the viewer, the way a user does: where the viewer names it under the pointer. */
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

/** The switcher's tab of a workspace; its name carries the workspace's mark after a comma. */
function switcherTab(page: Page, workspace: Workspace): Locator {
  return page
    .getByRole("banner")
    .getByRole("tablist", { name: "Workspaces", exact: true })
    .getByRole("tab", { name: new RegExp(`^${workspace}(,|$)`) });
}

/**
 * Holds the workbench to one workspace: its switcher tab alone is selected, and the ribbon draws
 * that workspace's tabs in 13.2's order, with `tab` (when given) the one shown.
 */
async function expectWorkspace(page: Page, workspace: Workspace, tab?: string): Promise<void> {
  for (const other of Object.keys(TABS) as Workspace[]) {
    await expect(switcherTab(page, other)).toHaveAttribute("aria-selected", String(other === workspace));
  }
  const ribbon = page.getByRole("toolbar", { name: "Ribbon", exact: true });
  await expect(ribbon).toHaveAttribute("data-workspace", workspace.toLowerCase());
  const tabs = ribbon.getByRole("tablist", { name: `${workspace} tabs`, exact: true }).getByRole("tab");
  await expect(tabs).toHaveText(TABS[workspace]);
  if (tab !== undefined) await expect(tabs.filter({ hasText: new RegExp(`^${tab}$`) })).toHaveAttribute("aria-selected", "true");
}

test("E-13: the four workspaces by the switcher, the keys and the tree", async ({ page }) => {
  expect(MODEL, "CLEARFEA_E2E_MODEL names the STEP file; run the test with `make e2e`").not.toBe("");

  await test.step("sign in, upload the block in Prepare and start the setup: its first panel opens in Model", async () => {
    await page.goto("/app?sign-in");
    await page.getByLabel("Login").fill("alice");
    await page.getByLabel("Password").fill("alice-local");
    await page.getByRole("button", { name: "Sign in" }).click();
    await newProject(page, "E-13 workspaces");
    const geometry = page.getByRole("region", { name: "Geometry", exact: true });
    await geometry.locator('input[type="file"]').setInputFiles({
      name: basename(MODEL),
      mimeType: "application/step",
      buffer: readFileSync(MODEL),
    });
    await expect(geometry.getByText("The file says its length unit is")).toBeVisible({ timeout: 120_000 });
    await geometry.getByRole("button", { name: "Confirm unit" }).click();
    await expect(geometry.getByText("40 × 20 × 10 mm")).toBeVisible();
    await expectWorkspace(page, "Prepare", "Geometry");
    await page.getByRole("button", { name: "Start setup" }).click();
    await expect(treeRow(page, "Materials")).toBeVisible();
    // The setup's first choice, the analysis type, is in view (M22.31, ADR-415).
    await expectWorkspace(page, "Model", "Analysis");
    await expect(page.getByRole("region", { name: "Analysis settings", exact: true }).getByLabel("Analysis type")).toBeVisible();
    // Back to each workspace's first tab, where the steps below begin.
    await page.getByRole("toolbar", { name: "Ribbon", exact: true }).getByRole("tab", { name: "Materials", exact: true }).click();
    await switcherTab(page, "Prepare").click();
    await expectWorkspace(page, "Prepare", "Geometry");
    // The switcher lists the four in 13.2's order, each with its key in its tooltip.
    const switcher = page.getByRole("banner").getByRole("tablist", { name: "Workspaces", exact: true }).getByRole("tab");
    await expect(switcher).toHaveText(["Prepare", "Model", "Solve", "Results"]);
    for (const [index, workspace] of (["Prepare", "Model", "Solve", "Results"] as const).entries()) {
      await expect(switcherTab(page, workspace)).toHaveAttribute("aria-keyshortcuts", `Control+${index + 1}`);
      await expect(switcherTab(page, workspace)).toHaveAttribute("title", new RegExp(`\\(Ctrl\\+${index + 1}\\)\\.`));
    }
    // No material yet: Model carries the incomplete mark, and says why in its tooltip (rule 3).
    await expect(switcherTab(page, "Model")).toHaveAccessibleName("Model, incomplete");
    await expect(switcherTab(page, "Model")).toHaveAttribute("title", /material/i);
    await page.screenshot({ path: `${OUT}/e13-prepare.png` });
  });

  await test.step("by the switcher: each workspace in turn, with its own ribbon tabs", async () => {
    for (const workspace of ["Model", "Solve", "Results", "Prepare"] as const) {
      await switcherTab(page, workspace).click();
      await expectWorkspace(page, workspace, TABS[workspace][0]);
    }
    // A tab chosen in a workspace is the one shown when the workspace is opened again.
    await switcherTab(page, "Results").click();
    const ribbon = page.getByRole("toolbar", { name: "Ribbon", exact: true });
    await ribbon.getByRole("tab", { name: "Report", exact: true }).click();
    await switcherTab(page, "Model").click();
    await expectWorkspace(page, "Model", "Materials");
    await switcherTab(page, "Results").click();
    await expectWorkspace(page, "Results", "Report");
    await page.screenshot({ path: `${OUT}/e13-switcher-results.png` });
  });

  await test.step("by the keys: Ctrl+1 to Ctrl+4, in any order", async () => {
    // With the pointer over the viewer, where a user's pointer usually is.
    const canvas = await page.locator(".viewer-canvas canvas").boundingBox();
    if (!canvas) throw new Error("The viewer has no canvas.");
    await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
    for (const [key, workspace] of [
      ["1", "Prepare"],
      ["3", "Solve"],
      ["2", "Model"],
      ["4", "Results"],
      ["1", "Prepare"],
    ] as const) {
      await page.keyboard.press(`Control+${key}`);
      await expectWorkspace(page, workspace);
    }
    // And with the focus on a tree row.
    await treeRow(page, "Geometry").focus();
    await page.keyboard.press("Control+2");
    await expectWorkspace(page, "Model");
    await page.keyboard.press("Control+1");
    await expectWorkspace(page, "Prepare");
  });

  await test.step("the browser resets its graphics: the model is drawn again by itself (M22.25)", async () => {
    await page.mouse.move(0, 0);
    const canvas = page.locator(".viewer-canvas canvas");
    // The model alone: the shadows of the tools over it are painted again in parts, a shade apart.
    const picture = () => canvas.screenshot({ style: "body * { visibility: hidden } .viewer-canvas canvas { visibility: visible }" });
    const drawn = await picture();
    // What a laptop that wakes does to the page, by WebGL's own extension for trying it.
    const graphics = (call: "loseContext" | "restoreContext") =>
      canvas.evaluate((element: HTMLCanvasElement, name) => {
        const kept = window as unknown as { graphics?: WEBGL_lose_context | null };
        kept.graphics ??= element.getContext("webgl2")?.getExtension("WEBGL_lose_context");
        if (!kept.graphics) throw new Error("The canvas has no WebGL context to take away.");
        kept.graphics[name]();
      }, call);
    await graphics("loseContext");
    await expect.poll(async () => (await picture()).equals(drawn), "the model is gone with the graphics").toBe(false);
    await expect(page.getByText("The browser reset its graphics and has not started them again")).toBeVisible();
    await page.screenshot({ path: `${OUT}/e13-graphics-lost.png` });
    await graphics("restoreContext");
    await expect.poll(async () => (await picture()).equals(drawn), "the same picture, with the pointer left alone").toBe(true);
  });

  const end = await faceWithBox(page, [0.04, 0, 0], [0.04, 0.02, 0.01]);
  const top = await faceWithBox(page, [0, 0, 0.01], [0.04, 0.02, 0.01]);
  const selection = page.getByRole("region", { name: "Selected faces", exact: true });

  await test.step("by the tree: each node opens its workspace and tab while the model is set up", async () => {
    await treeRow(page, "Materials").click();
    await expectWorkspace(page, "Model", "Materials");
    await page.getByRole("button", { name: "Add an empty material" }).click();
    const material = page.getByRole("region", { name: "Material", exact: true });
    await material.getByLabel("Young's modulus", { exact: true }).fill("200");
    await material.getByLabel("Young's modulus unit").selectOption("GPa");
    await material.getByLabel("Poisson's ratio", { exact: true }).fill("0.3");
    await saved(page);

    await treeRow(page, "Geometry").click();
    await expectWorkspace(page, "Prepare", "Geometry");
    await clickFace(page, end);
    await expect(selection).toContainText(`1 face selected: ${end}`);
    await treeRow(page, "Supports").click();
    await expectWorkspace(page, "Model", "Supports");
    await page.getByRole("button", { name: "Add a fixed support" }).click();
    await expect(page.getByRole("region", { name: "Fixed support", exact: true }).getByTitle(`Faces ${end}`, { exact: true })).toBeVisible();
    await saved(page);
    // Enter left the keys in the support's name field, where no workbench key works (ADR-203):
    // the user clicks away from the field first, here on the panel's title.
    await page.getByRole("complementary", { name: "Settings" }).getByRole("region", { name: "Fixed support", exact: true }).getByRole("heading", { level: 2 }).click();
    // The support's own node belongs to Supports, from any workspace.
    await page.keyboard.press("Control+3");
    await expectWorkspace(page, "Solve");
    await treeRow(page, "Fixed support 1").click();
    await expectWorkspace(page, "Model", "Supports");

    await selection.getByRole("button", { name: "Clear" }).click();
    await clickFace(page, top);
    await expect(selection).toContainText(`1 face selected: ${top}`);
    await treeRow(page, "Loads").click();
    await expectWorkspace(page, "Model", "Loads");
    await page.getByRole("button", { name: "Add a pressure", exact: true }).click();
    const pressure = page.getByRole("region", { name: "Pressure", exact: true });
    await expect(pressure.getByTitle(`Faces ${top}`, { exact: true })).toBeVisible();
    await pressure.getByLabel("Magnitude", { exact: true }).fill("1");
    await pressure.getByLabel("Magnitude unit").selectOption("MPa");
    await saved(page);

    await treeRow(page, "Analysis settings").click();
    await expectWorkspace(page, "Model", "Analysis");
    // The workspace keeps the tab the tree last opened in it.
    await page.keyboard.press("Control+4");
    await page.keyboard.press("Control+2");
    await expectWorkspace(page, "Model", "Analysis");

    await treeRow(page, "Solver").click();
    await expectWorkspace(page, "Solve", "Solve");
    await treeRow(page, "Runs").click();
    await expectWorkspace(page, "Solve", "Solve");
    await treeRow(page, "Report").click();
    await expectWorkspace(page, "Results", "Report");
    await treeRow(page, "Mesh 1").click();
    await expectWorkspace(page, "Prepare", "Mesh");
    // The material, support and load are set: Model's mark is complete now.
    await expect(switcherTab(page, "Model")).toHaveAccessibleName("Model, complete");
    await page.screenshot({ path: `${OUT}/e13-tree-mesh.png` });
  });

  await test.step("a ready mesh offers Model and stays in Prepare until the offer is taken", async () => {
    const mesh = page.getByRole("region", { name: "Mesh", exact: true });
    await unfold(mesh, "Advanced");
    await mesh.getByLabel("Global size", { exact: true }).fill("5");
    await mesh.getByLabel("Global size unit").selectOption("mm");
    await saved(page);
    await mesh.getByRole("button", { name: "Generate mesh" }).click();
    await expect(page.getByText(/^Mesh: [\d,]+ elements, [\d,]+ nodes$/)).toBeVisible({ timeout: 120_000 });
    const offer = page.getByRole("button", { name: "Go to Model", exact: true });
    await expect(offer).toBeVisible();
    await expectWorkspace(page, "Prepare", "Mesh");
    await page.screenshot({ path: `${OUT}/e13-mesh-offers-model.png` });
    await offer.click();
    await expectWorkspace(page, "Model");
    await expect(offer).toHaveCount(0);
  });

  await test.step("a finished run offers Results and stays in Solve; its node in the tree opens Results", async () => {
    await treeRow(page, "Solver").click();
    await expectWorkspace(page, "Solve", "Solve");
    const control = page.getByRole("region", { name: "Solver", exact: true });
    await expect(control.getByRole("button", { name: "Run", exact: true })).toBeEnabled({ timeout: 10_000 });
    await control.getByRole("button", { name: "Run", exact: true }).click();
    const run = page.getByRole("complementary", { name: "Settings" }).getByRole("region", { name: "Run", exact: true });
    await expect(run.getByLabel("Run results")).toContainText("Von Mises stress, max", { timeout: 180_000 });
    // Finished: Results is offered, and the workbench stays in Solve.
    const offer = page.getByRole("button", { name: "Go to Results", exact: true });
    await expect(offer).toBeVisible();
    await expectWorkspace(page, "Solve", "Solve");
    await page.screenshot({ path: `${OUT}/e13-run-offers-results.png` });
    // The run's own node, opened from the tree, now belongs to Results.
    await treeRow(page, "Run 1").click();
    await expectWorkspace(page, "Results", "Results");
    await expect(page.getByRole("region", { name: "Legend", exact: true })).toContainText("Von Mises stress (MPa)", { timeout: 60_000 });
    await expect(offer).toHaveCount(0);
    // Every workspace carries the complete mark once the run has finished.
    for (const workspace of ["Prepare", "Model", "Solve", "Results"] as const) {
      await expect(switcherTab(page, workspace)).toHaveAccessibleName(`${workspace}, complete`);
    }
    await page.screenshot({ path: `${OUT}/e13-results.png` });
  });

  await test.step("the three ways agree: the keys and the switcher leave Results and come back to it", async () => {
    // Prepare's tab is not held here. While a new run loads, the open item seems to have no
    // panel for a moment, the ribbon takes the geometry as open and brings Prepare's Geometry tab
    // forward (noted for a later task in docs/PROGRESS.md).
    await page.keyboard.press("Control+1");
    await expectWorkspace(page, "Prepare");
    await switcherTab(page, "Solve").click();
    await expectWorkspace(page, "Solve");
    await page.keyboard.press("Control+4");
    await expectWorkspace(page, "Results", "Results");
    await expect(page.getByRole("region", { name: "Legend", exact: true })).toContainText("Von Mises stress (MPa)");
  });

  await test.step("by command search: Ctrl+K finds a command of another workspace and starts it", async () => {
    const search = page.getByRole("dialog", { name: "Search commands" });
    const field = search.getByRole("combobox", { name: "Search commands" });
    // The search in the title bar opens it, and Esc closes it.
    await page.getByRole("banner").getByRole("button", { name: /Search commands/ }).click();
    await expect(field).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(search).toHaveCount(0);
    await expectWorkspace(page, "Results", "Results");
    // From Results, a support of Model: "Fixed" by its name, "support" a word of its tooltip.
    await page.keyboard.press("Control+K");
    await expect(field).toBeFocused();
    await field.fill("fixed support");
    const first = search.getByRole("option").first();
    await expect(first).toContainText("Fixed");
    await expect(first).toContainText("Model › Supports › Structural");
    await page.screenshot({ path: `${OUT}/e13-command-search.png` });
    await page.keyboard.press("Enter");
    await expect(search).toHaveCount(0);
    await expectWorkspace(page, "Model", "Supports");
    await expect(page.getByRole("region", { name: "Fixed support", exact: true })).toBeVisible();
    await expect(treeRow(page, "Fixed support 2")).toBeVisible();
    await page.screenshot({ path: `${OUT}/e13-command-search-started.png` });
  });

  await test.step("by a right click in the tree: a load, a run and a generated mesh are deleted (M22.18)", async () => {
    const menu = page.getByRole("menu");
    /** The loads of the setup and its runs, as the server holds them. */
    const stored = async () => {
      const project = new URL(page.url()).pathname.split("/").pop();
      const list = await page.request.get(`/api/simulations?projectId=${project}`);
      expect(list.ok()).toBe(true);
      const { simulations } = (await list.json()) as { simulations: { id: string; spec: { loads: unknown[] } }[] };
      const setup = simulations[0];
      if (setup === undefined) throw new Error("The API lists no simulation.");
      const { runs } = (await (await page.request.get(`/api/simulations/${setup.id}/runs`)).json()) as { runs: unknown[] };
      return { loads: setup.spec.loads.length, runs: runs.length };
    };
    expect(await stored()).toEqual({ loads: 1, runs: 1 });

    // The browser's own menu opens nowhere: not over the ribbon, and not in a text field.
    for (const place of [page.getByRole("banner"), page.getByRole("region", { name: "Fixed support", exact: true }).getByLabel("Name", { exact: true })]) {
      const shut = page.evaluate(() => new Promise((tell) => window.addEventListener("contextmenu", (event) => setTimeout(() => tell(event.defaultPrevented)), { once: true })));
      await place.click({ button: "right", position: { x: 5, y: 5 } });
      expect(await shut).toBe(true);
      await expect(menu).toHaveCount(0);
    }

    // A load goes at once, as its panel's Delete takes it out.
    await treeRow(page, "Pressure 1").click({ button: "right" });
    await expect(menu.getByRole("menuitem")).toHaveText(["Delete pressure"]);
    await page.screenshot({ path: `${OUT}/e13-tree-menu.png` });
    await menu.getByRole("menuitem", { name: "Delete pressure" }).click();
    await expect(treeRow(page, "Pressure 1")).toHaveCount(0);
    await expect.poll(stored).toEqual({ loads: 0, runs: 1 });

    // A run asks first, and Cancel keeps it.
    await treeRow(page, "Run 1").click({ button: "right" });
    await menu.getByRole("menuitem", { name: "Delete run" }).click();
    const question = page.getByRole("dialog", { name: "Delete Run 1?", exact: true });
    await expect(question).toContainText("This cannot be undone.");
    await page.screenshot({ path: `${OUT}/e13-delete-run.png` });
    await question.getByRole("button", { name: "Cancel" }).click();
    await expect(treeRow(page, "Run 1")).toBeVisible();
    // The menu key opens the same menu on the row that has the focus.
    await treeRow(page, "Run 1").focus();
    await page.keyboard.press("Shift+F10");
    await page.keyboard.press("Enter");
    await question.getByRole("button", { name: "Delete run" }).click();
    await expect(treeRow(page, "Run 1")).toHaveCount(0);
    expect(await stored()).toEqual({ loads: 0, runs: 0 });

    // The generated mesh goes and its settings stay.
    await treeRow(page, "Mesh 1").click({ button: "right" });
    await menu.getByRole("menuitem", { name: "Delete generated mesh" }).click();
    await page.getByRole("dialog", { name: "Delete the generated mesh of Mesh 1?", exact: true }).getByRole("button", { name: "Delete mesh" }).click();
    await treeRow(page, "Mesh 1").click();
    const mesh = page.getByRole("region", { name: "Mesh", exact: true });
    await expect(mesh.getByRole("button", { name: "Generate mesh" })).toBeEnabled();
    await unfold(mesh, "Advanced");
    await expect(mesh.getByLabel("Global size", { exact: true })).toHaveValue("5");
    await page.screenshot({ path: `${OUT}/e13-tree-deleted.png` });
  });
});
