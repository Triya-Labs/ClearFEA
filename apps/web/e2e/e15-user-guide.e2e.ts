// SPDX-License-Identifier: AGPL-3.0-or-later
// E-15 (docs/VERIFICATION.md): the user guide's walk (SPEC 18.6, 13.9; M19.14b, ADR-207). The guide
// (docs/USER_GUIDE.md) is written around the tutorial and the four workspaces, and every picture
// in it is a screen of this test: a visitor's start page; bob, who has not followed the tutorial,
// finds it marked "start here", follows the six steps of the tour to his own first result and its
// report; then the workbench, a selection with the right click's menu, a STEP file's unit to
// confirm, the mesh, the run record, the reactions, the safety factor, a cut, a read-only link,
// the Usage page and the keyboard map. Each picture is written to the run's folder under
// `guide/`; with CLEARFEA_WRITE_GUIDE=1 also over the committed one in docs/images/guide/:
//
//   CLEARFEA_WRITE_GUIDE=1 CLEARFEA_BUILD_CA=/root/.ccr/ca-bundle.crt infra/e2e.sh e15
//
// Then look at each picture and commit them. The list of pictures is guidePictures.ts.
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { GUIDE_PICTURE_TYPE, type GuidePicture } from "./guidePictures";
import { newProject, readyToRun, unfold, userMenu } from "./home";

const OUT = process.env.CLEARFEA_E2E_OUT ?? "e2e-results";
const WRITE = process.env.CLEARFEA_WRITE_GUIDE === "1";
const GUIDE_IMAGES = join(import.meta.dirname, "../../../docs/images/guide");
const TUTORIAL_STEP = join(import.meta.dirname, "../public/tutorial/plate-with-hole.step");
/** Peterson's 3.03 × 60 MPa at the side of the hole; the example's own check allows 5 %. */
const PEAK_MPA = 3.03 * 60;

/** Writes one picture of the guide: the page as the user sees it. */
async function picture(page: Page, name: GuidePicture): Promise<void> {
  // Let the viewer draw what it was just asked for.
  await page.waitForTimeout(800);
  mkdirSync(join(OUT, "guide"), { recursive: true });
  const path = join(OUT, "guide", `${name}.${GUIDE_PICTURE_TYPE}`);
  await page.screenshot({ path, type: "jpeg", quality: 82, animations: "disabled" });
  if (WRITE) copyFileSync(path, join(GUIDE_IMAGES, `${name}.${GUIDE_PICTURE_TYPE}`));
}

/**
 * Scrolls the settings panel until a part of it is at its top, or as far as the panel goes. Only
 * the panel moves: `scrollIntoView` would also move the page itself when the part is near the
 * panel's end, and the picture would show the frame pushed up.
 */
async function toTop(part: Locator): Promise<void> {
  await part.evaluate((element) => {
    let box = element.parentElement;
    while (box !== null && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    if (box !== null) box.scrollTop += element.getBoundingClientRect().top - box.getBoundingClientRect().top;
  });
}

function treeRow(page: Page, label: string): Locator {
  return page.getByRole("navigation", { name: "Simulation tree" }).getByRole("button", { name: new RegExp(`^${label},`) });
}

function switcherTab(page: Page, workspace: string): Locator {
  return page
    .getByRole("banner")
    .getByRole("tablist", { name: "Workspaces", exact: true })
    .getByRole("tab", { name: new RegExp(`^${workspace}(,|$)`) });
}

test("E-15: the user guide's walk, from a visitor's start page through the tutorial to every workspace", async ({ page }) => {
  test.setTimeout(15 * 60_000);
  const settings = page.getByRole("complementary", { name: "Settings" });
  const viewer = page.getByRole("main", { name: "3D viewer" });

  await test.step("a visitor's start page: the examples, open to read", async () => {
    await page.goto("/app");
    const examples = page.getByRole("list", { name: "Examples, as a grid" });
    await expect(examples.getByRole("button", { name: /^Plate with a hole/ })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("banner").getByRole("button", { name: "Sign in" })).toBeVisible();
    await picture(page, "01-visitor-start-page");
  });

  await test.step("bob signs in and finds the tutorial marked start here", async () => {
    await page.goto("/app?sign-in");
    await page.getByLabel("Login").fill("bob");
    await page.getByLabel("Password").fill("bob-local");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("banner").getByRole("button", { name: "User menu" })).toBeVisible();
    await page.getByRole("tablist", { name: "Start page" }).getByRole("tab", { name: "Examples" }).click();
    const mark = page.getByRole("region", { name: "Start here" });
    await expect(mark).toContainText("follow a short tour to your first result");
    await picture(page, "02-start-here");
    await mark.getByRole("button", { name: "Start here", exact: true }).click();
    await expect(page).toHaveURL(/\/app\/p\/[^/]+$/, { timeout: 30_000 });
  });

  const overlay = page.getByRole("dialog", { name: "Your first run" });
  const next = overlay.getByRole("button", { name: "Next", exact: true });
  await test.step("the tour: geometry, material, support and load, Run", async () => {
    await expect(overlay.getByRole("heading", { name: "Look at the geometry" })).toBeVisible();
    await expect(switcherTab(page, "Prepare")).toHaveAttribute("aria-selected", "true");
    await picture(page, "03-tour-geometry");
    await next.click();
    await expect(overlay.getByRole("heading", { name: "Check the material" })).toBeVisible();
    await expect(settings.getByLabel("Young's modulus", { exact: true })).toBeVisible();
    await picture(page, "04-tour-material");
    await next.click();
    await expect(overlay.getByRole("heading", { name: "See the support and the load" })).toBeVisible();
    await overlay.getByRole("button", { name: "Show the load" }).click();
    await expect(settings.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Pull");
    await picture(page, "05-tour-load");
    await next.click();
    await expect(overlay.getByRole("heading", { name: "Press Run" })).toBeVisible();
    await expect(switcherTab(page, "Solve")).toHaveAttribute("aria-selected", "true");
    await expect(next).toBeDisabled();
    await picture(page, "06-tour-run");
  });

  await test.step("the tour: Run gives bob's own result, then the report", async () => {
    // The tutorial plate's mesh warns about a few elements, too few for Run to ask to accept them (M20.35).
    await (await readyToRun(page.getByRole("region", { name: "Solver", exact: true }))).click();
    await expect(switcherTab(page, "Results")).toHaveAttribute("aria-selected", "true", { timeout: 180_000 });
    await expect(next).toBeEnabled();
    const max = page.locator(".viewer-marker-max");
    await expect(max).toHaveText(/^Max [\d.e+-]+ MPa$/, { timeout: 60_000 });
    const peak = Number(/Max ([\d.e+-]+) MPa/.exec((await max.textContent()) ?? "")?.[1]);
    expect(peak, "the guide's peak at the hole").toBeGreaterThan(PEAK_MPA * 0.95);
    expect(peak).toBeLessThan(PEAK_MPA * 1.05);
    await picture(page, "07-tour-result");
    await next.click();
    await expect(overlay.getByRole("heading", { name: "Make the report" })).toBeVisible();
    const word = page.getByRole("region", { name: "Report" });
    await word.getByRole("button", { name: "Make the report" }).click();
    await expect(word.getByRole("link", { name: "Download the Word report" })).toBeVisible({ timeout: 180_000 });
    await picture(page, "08-tour-report");
    await overlay.getByRole("button", { name: "Done" }).click();
    await expect(overlay).toHaveCount(0);
  });

  await test.step("the workbench, on the load of the copy", async () => {
    await treeRow(page, "Pull").click();
    await expect(switcherTab(page, "Model")).toHaveAttribute("aria-selected", "true");
    await expect(settings.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Pull");
    await picture(page, "09-workbench");
  });

  await test.step("faces selected and the right click's menu", async () => {
    await treeRow(page, "Geometry").click();
    await expect(switcherTab(page, "Prepare")).toHaveAttribute("aria-selected", "true");
    await page.getByRole("button", { name: "Face", exact: true }).click();
    const box = await viewer.boundingBox();
    if (box === null) throw new Error("The 3D viewer is not on the page.");
    // On the plate's front face, left of the hole at the viewer's centre.
    const onPlate = { x: box.x + box.width * 0.4, y: box.y + box.height * 0.45 };
    await page.mouse.move(onPlate.x, onPlate.y);
    await page.keyboard.press("Control+a");
    await expect(page.getByText(/^\d+ faces selected/)).toBeVisible();
    await page.mouse.click(onPlate.x, onPlate.y, { button: "right" });
    await expect(page.getByRole("menuitem", { name: "Invert selection" })).toBeVisible();
    await picture(page, "10-selection");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
  });

  await test.step("the mesh of the copy", async () => {
    await treeRow(page, "Mesh 1").click();
    await expect(switcherTab(page, "Prepare")).toHaveAttribute("aria-selected", "true");
    await expect(settings).toContainText(/elements/);
    await picture(page, "12-mesh");
  });

  await test.step("the run record", async () => {
    await treeRow(page, "Run 2").click();
    const run = settings.getByRole("region", { name: "Run", exact: true });
    // The record is a fold of a finished run's panel (M25.7a).
    await expect(run.getByRole("button", { name: "Run record", exact: true })).toBeVisible({ timeout: 60_000 });
    await unfold(run, "Run record");
    await expect(run.getByRole("link", { name: "View deck.inp" })).toBeVisible();
    await toTop(run.getByRole("group", { name: "Run record" }));
    await picture(page, "13-run-record");
  });

  await test.step("results: reactions, the safety factor, a cut and a read-only link", async () => {
    await expect(switcherTab(page, "Results")).toHaveAttribute("aria-selected", "true");
    await toTop(settings.getByRole("table", { name: "Reactions and loads" }));
    await picture(page, "14-reactions");
    // What the model shows is a fold of the run's panel; the ribbon holds the same (M25.7a).
    await unfold(settings, "Show on the model");
    const quantity = settings.getByLabel("Quantity");
    await quantity.selectOption("safetyFactor");
    await expect(page.getByRole("region", { name: "Legend", exact: true })).toContainText("Safety factor against yield");
    await picture(page, "15-safety-factor");
    await quantity.selectOption("vonMises");
    await page.getByRole("checkbox", { name: "Cut plane", exact: true }).check();
    const cut = page.getByRole("region", { name: "Cut plane", exact: true });
    await cut.getByLabel("y", { exact: true }).check();
    await expect(cut).toContainText(/Cuts [\d,]+ elements\./, { timeout: 60_000 });
    await picture(page, "16-cut-plane");
    await page.getByRole("checkbox", { name: "Cut plane", exact: true }).uncheck();
    await settings.getByRole("button", { name: "Share this run", exact: true }).click();
    const share = settings.getByRole("region", { name: "Share", exact: true });
    await share.getByRole("button", { name: "Make a read-only link" }).click();
    await expect(share.getByLabel("Read-only link")).toHaveValue(/\/share\/[A-Za-z0-9_-]{43}$/);
    await toTop(share);
    await picture(page, "17-share");
  });

  await test.step("the keyboard map", async () => {
    await page.getByRole("banner").getByRole("button", { name: "Help" }).click();
    await page.getByRole("menu", { name: "Help" }).getByRole("menuitem", { name: /Keyboard map/ }).click();
    const map = page.getByRole("dialog", { name: "Keyboard map" });
    await expect(map).toBeVisible();
    await picture(page, "19-keyboard-map");
    await map.getByRole("button", { name: "Close" }).click();
  });

  await test.step("the Usage page", async () => {
    await userMenu(page, "Usage");
    await expect(page.getByRole("region", { name: "Usage" })).toBeVisible();
    await picture(page, "18-usage");
  });

  await test.step("a STEP file of one's own: the unit to confirm", async () => {
    await page.goto("/app");
    await newProject(page, "Plate from a STEP file");
    const geometry = page.getByRole("region", { name: "Geometry", exact: true });
    await geometry.locator('input[type="file"]').setInputFiles({
      name: "plate-with-hole.step",
      mimeType: "application/step",
      buffer: readFileSync(TUTORIAL_STEP),
    });
    await expect(geometry.getByText("The file says its length unit is")).toBeVisible({ timeout: 120_000 });
    await expect(geometry.getByText("300 × 100 × 5 mm")).toBeVisible();
    await picture(page, "11-confirm-unit");
    await geometry.getByRole("button", { name: "Confirm unit" }).click();
  });
});
