// SPDX-License-Identifier: AGPL-3.0-or-later
// E-17 (docs/VERIFICATION.md): what a mesh names, and what to try (SPEC 4.5, M20.9d, ADR-304).
// The model is E-01's 40 × 20 × 10 mm block with a block of 20 × 10 × 10 mm sunk 1 mm into its top
// (e2e/block.py writes it beside E-01's): two bodies of the file that share the space between
// z = 9 and z = 10 mm, deeper than the bond tolerance of 0.1 mm. Each is meshed whole, as the file
// has it, and no bond joins them (the import finds none: no face of one lies on a face of the
// other), so nothing passes between them and the space they share is counted twice in the mass:
// the mesh's warning in Messages names both
// bodies under its words and offers what SPEC 4.5's row "bodies crossing each other" says: Show,
// which selects them in the viewer, Suppress body, which opens with both picked, and Fix
// interferences, which opens with both picked too (M22.13, ADR-333): previewed, it says the smaller
// fills 200 mm³ of the larger, which goes from 8000 to 7800 mm³; applied, the simulation moves onto
// the new preparation through its mapping report, its geometry check finds no interference, and
// the mesh made again names no bodies crossing.
//
// Nothing here waits on a time that depends on the machine's speed: every wait is for a state the
// screen reaches, with a generous upper bound.
import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { newProject, saveWithEnter, unfold } from "./home";

// A step that cannot be done fails at once, not at the end of the test's limit.
test.use({ actionTimeout: 30_000 });

// E-01's block; E-17's own model is written beside it.
const BLOCK = process.env.CLEARFEA_E2E_MODEL ?? "";
const MODEL = BLOCK === "" ? "" : join(dirname(BLOCK), "crossing-blocks.step");
const OUT = process.env.CLEARFEA_E2E_OUT ?? "e2e-results";

function treeRow(page: Page, label: string): Locator {
  return page.getByRole("navigation", { name: "Simulation tree" }).getByRole("button", { name: new RegExp(`^${label},`) });
}

/** The Messages tab's row of the mesh's warning, with its actions. */
function crossingRow(page: Page): Locator {
  return page.getByRole("table", { name: "Messages" }).getByRole("row").filter({ hasText: "cross each other deeper than the bond tolerance" });
}

test("E-17: a mesh of two bodies that cross names them in Messages, offers what to try, and Fix interferences mends it", async ({ page }) => {
  expect(MODEL, "CLEARFEA_E2E_MODEL names the STEP file; run the test with `make e2e`").not.toBe("");
  // An import, two prepare jobs and two mesh jobs, through the worker.
  test.setTimeout(10 * 60_000);

  await test.step("sign in, upload the two blocks and start the setup", async () => {
    await page.goto("/app?sign-in");
    await page.getByLabel("Login").fill("bob");
    await page.getByLabel("Password").fill("bob-local");
    await page.getByRole("button", { name: "Sign in" }).click();
    await newProject(page, "E-17 bodies that cross");
    const geometry = page.getByRole("region", { name: "Geometry", exact: true });
    await geometry.locator('input[type="file"]').setInputFiles({
      name: basename(MODEL),
      mimeType: "application/step",
      buffer: readFileSync(MODEL),
    });
    await expect(geometry.getByText("The file says its length unit is")).toBeVisible({ timeout: 120_000 });
    await geometry.getByRole("button", { name: "Confirm unit" }).click();
    await expect(geometry.getByText("40 × 20 × 19 mm")).toBeVisible();
    await page.getByRole("button", { name: "Start setup" }).click();
    await expect(treeRow(page, "Materials")).toBeVisible();
  });

  await test.step("the mesh is made, and its warning names the two bodies", async () => {
    await treeRow(page, "Mesh 1").click();
    const mesh = page.getByRole("region", { name: "Mesh", exact: true });
    await unfold(mesh, "Advanced");
    await mesh.getByLabel("Global size", { exact: true }).fill("5");
    await mesh.getByLabel("Global size unit").selectOption("mm");
    await saveWithEnter(page);
    await mesh.getByRole("button", { name: "Generate mesh" }).click();
    await expect(page.getByText(/^Mesh: [\d,]+ elements, [\d,]+ nodes$/)).toBeVisible({ timeout: 180_000 });
    const messages = page.getByRole("tab", { name: /^Messages, / });
    await expect(messages).toBeVisible();
    if (!(await crossingRow(page).isVisible())) await messages.click();
    const row = crossingRow(page);
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(
      /Body 1[^,]* and Body 2.* cross each other deeper than the bond tolerance of 0\.1 mm\. Each is meshed whole and no bond joins them, so no load or heat passes from one to the other, and the space they share is counted twice in the mass/,
    );
    await expect(row).toContainText(/Bodies crossing each other: Body 1[^,]*, Body 2/);
    await expect(row.getByRole("cell").first()).toContainText("Warning");
    const actions = row.getByRole("group", { name: "What to try" });
    await expect(actions.getByRole("button")).toHaveText(["Show", "Suppress body", "Fix interferences"]);
    const fix = actions.getByRole("button", { name: "Fix interferences" });
    await expect(fix).not.toHaveAttribute("aria-disabled", "true");
    await page.screenshot({ path: `${OUT}/e17-messages.png` });
  });

  await test.step("Show selects both blocks' faces in the viewer", async () => {
    await crossingRow(page).getByRole("button", { name: "Show", exact: true }).click();
    // Both blocks' six faces each.
    await expect(page.getByRole("region", { name: "Selected faces", exact: true })).toContainText("12 faces selected:");
    await page.screenshot({ path: `${OUT}/e17-show.png` });
  });

  await test.step("Suppress body opens with both bodies picked", async () => {
    // The dock is still open on Messages; pressing its tab would fold it.
    if (!(await crossingRow(page).isVisible())) await page.getByRole("tab", { name: /^Messages, / }).click();
    await crossingRow(page).getByRole("button", { name: "Suppress body", exact: true }).click();
    const suppress = page.getByRole("region", { name: "Suppress body", exact: true });
    await expect(suppress).toBeVisible();
    await expect(suppress.getByRole("checkbox")).toHaveCount(2);
    await expect(suppress.getByRole("checkbox", { checked: true })).toHaveCount(2);
    await page.screenshot({ path: `${OUT}/e17-suppress.png` });
  });

  await test.step("Fix interferences opens with both bodies picked, and its preview says what each body gives up", async () => {
    if (!(await crossingRow(page).isVisible())) await page.getByRole("tab", { name: /^Messages, / }).click();
    await crossingRow(page).getByRole("button", { name: "Fix interferences", exact: true }).click();
    const fix = page.getByRole("region", { name: "Fix interferences", exact: true });
    await expect(fix).toBeVisible();
    await expect(fix.getByRole("checkbox")).toHaveCount(2);
    await expect(fix.getByRole("checkbox", { checked: true })).toHaveCount(2);
    await fix.getByRole("button", { name: "Preview", exact: true }).click();
    const preview = fix.getByRole("region", { name: "Preview", exact: true });
    await expect(preview).toBeVisible({ timeout: 120_000 });
    // The larger gives up the 20 × 10 × 1 mm the smaller fills; the smaller is unchanged.
    await expect(preview).toContainText(/Body 2[^,]* fills 200 mm³ of Body 1[^,]*, the larger: it would be taken from Body 1/);
    await expect(preview).toContainText(/Volume of Body 1[^:]*8000 mm³ before, 7800 mm³ after, -2.5\u00a0%/);
    await expect(preview).toContainText(/Volume of Body 2[^:]*2000 mm³ before, 2000 mm³ after, 0\u00a0%/);
    await expect(preview).toContainText(/Faces imprinted\s*5, where the bodies meet face to face and are bonded/);
    await expect(preview).toContainText(/After\s*2 bodies, 21 faces/);
    await page.screenshot({ path: `${OUT}/e17-fix-preview.png` });
  });

  await test.step("applied, the simulation moves onto the new preparation, whose check finds no interference", async () => {
    const fix = page.getByRole("region", { name: "Fix interferences", exact: true });
    await fix.getByRole("button", { name: "Apply", exact: true }).click();
    const report = page.getByRole("dialog", { name: "Mapping report" });
    await expect(report).toBeVisible({ timeout: 180_000 });
    await expect(report.getByRole("region", { name: "Applied" })).toContainText(/After\s*2 bodies, 21 faces/);
    await page.screenshot({ path: `${OUT}/e17-fix-report.png` });
    await report.getByRole("button", { name: "Accept and move the simulation" }).click();
    await expect(report).toBeHidden({ timeout: 30_000 });
    // The check of the preparation the simulation is on now (Geometry / Inspect).
    await page.getByRole("banner").getByRole("tablist", { name: "Workspaces", exact: true }).getByRole("tab", { name: /^Prepare(,|$)/ }).click();
    const ribbon = page.getByRole("toolbar", { name: "Ribbon", exact: true });
    await ribbon.getByRole("tab", { name: "Geometry", exact: true }).click();
    await ribbon.getByRole("button", { name: "Check geometry", exact: true }).click();
    const checks = page.getByRole("table", { name: "Checks" });
    await expect(checks.locator('tr[data-check="interferences"]')).toContainText(/Interferences between bodies\s*None/);
    await page.screenshot({ path: `${OUT}/e17-fixed-check.png` });
  });

  await test.step("the mesh made again names no bodies crossing", async () => {
    await treeRow(page, "Mesh 1").click();
    const mesh = page.getByRole("region", { name: "Mesh", exact: true });
    await mesh.getByRole("button", { name: "Generate mesh" }).click();
    await expect(page.getByText(/^Mesh: [\d,]+ elements, [\d,]+ nodes$/)).toBeVisible({ timeout: 180_000 });
    const messages = page.getByRole("tab", { name: /^Messages, / });
    if (await messages.isVisible()) {
      if (!(await page.getByRole("table", { name: "Messages" }).isVisible())) await messages.click();
      await expect(crossingRow(page)).toHaveCount(0);
    }
    await page.screenshot({ path: `${OUT}/e17-fixed-mesh.png` });
  });
});
