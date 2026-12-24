// SPDX-License-Identifier: AGPL-3.0-or-later
// E-14 (docs/VERIFICATION.md): a visitor reads an example (SPEC 13.4, visitor mode, M19.7b).
// Without signing in, a person comes to the start page at /app, which shows a visitor the Examples
// and Verification tabs and Sign in (M19.6b), and opens from its card the tutorial plate that
// `make e2e`'s stack loaded into the system space (M19.6a), at /app/s/plate-with-hole: the real
// workbench opens read-only on the stored run's results, the tree and its panels can be looked
// at, and the peak stress at the side of the hole reads about three times the stress away from
// it. An edit and Run open the prompt "Sign in to copy and run this model", and nothing the page
// sends is a write. Signing in from the prompt comes back to the example, still read-only. Then
// (M19.7c) the signed-in user copies it with Copy to my projects: a project of their own opens on
// the copied run's results, which show without a job, and the run says which example it came
// from and that it used no solver time. Last (M19.14a, SPEC 13.9), the same user, who has not yet
// been shown the first-run overlay, finds the tutorial marked "start here" on the start page's
// Examples tab; Start here copies it and the guided overlay leads through the geometry, the
// material, the support and the load to Run, the user's own first result and the report. The mark
// is gone afterwards.
// Before it, four tests of their own: on a device that asks for dark, the landing page and the start
// page open light, a theme chosen on either stands on both, and a reload keeps it (M25.11, ADR-392);
// in a laptop's window of 1280 by 720 a path's points are picked on the model with the Path plot card
// open, and the card is dragged by its title (M22.29, ADR-413);
// on a tablet of 820 px the start page and an example are shown whole (M22.23, ADR-403); and on a
// phone's screen, 390 px wide, a person signs in from an example with nothing of the page
// beside the screen, and reads the note that stands in the workbench's place (M25.16, ADR-395).
import { expect, type Locator, type Page, test } from "@playwright/test";
import { besideTheScreen, FITS, readyToRun, ribbonCommand, wordsAtTheEdge } from "./home";

const OUT = process.env.CLEARFEA_E2E_OUT ?? "e2e-results";

/** The tutorial example of packages/spec/samples/manifest.json. */
const EXAMPLE = "plate-with-hole";
/** Peterson's 3.03 × 60 MPa at the side of the hole; the example's own check allows 5 %. */
const PEAK_MPA = 3.03 * 60;

function treeRow(page: Page, label: string): Locator {
  return page.getByRole("navigation", { name: "Simulation tree" }).getByRole("button", { name: new RegExp(`^${label},`) });
}

function switcherTab(page: Page, workspace: string): Locator {
  return page
    .getByRole("banner")
    .getByRole("tablist", { name: "Workspaces", exact: true })
    .getByRole("tab", { name: new RegExp(`^${workspace}(,|$)`) });
}

/** The paths a visitor's page may ask: the example's read-only routes and the server's own state. */
const VISITOR_READS = [/^\/api\/visit\//, /^\/api\/examples$/, /^\/api\/session(\/options)?$/, /^\/api\/capabilities$/, /^\/api\/health$/];

test.describe("on a device that asks for dark", () => {
  test.use({ colorScheme: "dark" });

  test("E-14: the first load is light, and a theme the person chooses stands", async ({ page }) => {
    const root = page.locator("html");
    const stored = () => page.evaluate(() => window.localStorage.getItem("clearfea.theme"));

    await page.goto("/");
    expect(await page.evaluate(() => window.matchMedia("(prefers-color-scheme: dark)").matches)).toBe(true);
    await expect(root).toHaveAttribute("data-theme", "light");
    await expect(root).toHaveCSS("color-scheme", "light");
    await page.goto("/app");
    await expect(page.getByRole("tablist", { name: "Start page" })).toBeVisible();
    await expect(root).toHaveAttribute("data-theme", "light");
    expect(await stored(), "nothing is stored until a theme is chosen").toBeNull();

    await page.getByRole("button", { name: "Dark theme" }).click();
    await expect(root).toHaveAttribute("data-theme", "dark");
    await page.reload();
    await expect(page.getByRole("button", { name: "Light theme" })).toBeVisible();
    await expect(root).toHaveAttribute("data-theme", "dark");
    await page.goto("/");
    await expect(root).toHaveAttribute("data-theme", "dark");
    await page.getByRole("button", { name: "Use the light theme" }).click();
    await expect(root).toHaveAttribute("data-theme", "light");
    await page.reload();
    await expect(root).toHaveAttribute("data-theme", "light");
  });
});

test.describe("in a laptop's window", () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test("E-14: a path is picked on the model with its card open, and the card is dragged by its title", async ({ page }) => {
    await page.goto(`/app/s/${EXAMPLE}`);
    const viewer = page.getByRole("main", { name: "3D viewer" });
    await expect(viewer.getByRole("region", { name: "Legend", exact: true })).toContainText("Von Mises stress", { timeout: 60_000 });
    await (await ribbonCommand(page, "Path plot")).click();
    const path = viewer.getByRole("region", { name: "Path plot", exact: true });
    await expect(path.getByRole("button", { name: "Pick" })).toHaveAttribute("aria-pressed", "true");

    // Before M22.29 the legend and the card hid the whole plate. Each place clicked is one the
    // pointer reaches the canvas at, and that the viewer names a face at.
    const canvas = page.locator(".viewer-canvas canvas");
    const area = await canvas.boundingBox();
    if (area === null) throw new Error("The viewer has no canvas.");
    const steps = 24;
    const places = Array.from({ length: steps * steps }, (_, k) => [area.x + (area.width * ((k % steps) + 0.5)) / steps, area.y + (area.height * (Math.floor(k / steps) + 0.5)) / steps] as const);
    const onModel: (readonly [number, number])[] = [];
    for (const [x, y] of places) {
      if (!(await canvas.evaluate((element, at) => document.elementFromPoint(at[0], at[1]) === element, [x, y] as const))) continue;
      await page.mouse.move(x, y);
      if (/^Face \d+,/.test((await page.locator(".viewer-hover").textContent()) ?? "")) onModel.push([x, y]);
    }
    expect(onModel.length, "places on the plate the pointer reaches").toBeGreaterThan(10);
    for (const [x, y] of [onModel[0], onModel.at(-1)] as (readonly [number, number])[]) await page.mouse.click(x, y);
    // From one end of the plate to the other, the path may cross the hole, where it has no value.
    await expect(path.getByRole("status")).toHaveText(/^101 points over [\d.]+ mm/, { timeout: 60_000 });
    await expect(page.locator(".viewer-marker-path")).toHaveText(["A", "B"]);
    await page.screenshot({ path: `${OUT}/e14-laptop-path.png` });

    // The card follows the pointer that holds its title, never past the viewer's edges, and no
    // text is selected on the way.
    const boxOf = async (part: Locator) => {
      const box = await part.boundingBox();
      if (box === null) throw new Error("Not drawn.");
      return box;
    };
    const [stood, pane] = [await boxOf(path), await boxOf(viewer)];
    const grip = [stood.x + 60, stood.y + 16] as const;
    await page.mouse.move(...grip);
    await page.mouse.down();
    await page.mouse.move(grip[0] - 90, grip[1] - 40, { steps: 5 });
    const dragged = await boxOf(path);
    expect([dragged.x - stood.x, dragged.y - stood.y]).toEqual([expect.closeTo(-90, 0), expect.closeTo(-40, 0)]);
    await page.mouse.move(5, 5, { steps: 5 });
    const corner = await boxOf(path);
    expect([corner.x - pane.x, corner.y - pane.y]).toEqual([expect.closeTo(8, 0), expect.closeTo(8, 0)]);
    await page.mouse.up();
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe("");
    await page.screenshot({ path: `${OUT}/e14-laptop-dragged.png` });

    // It opens again where it was left, and a double click on its title puts it back.
    await path.getByRole("button", { name: "Close the path plot" }).click();
    await expect(path).toHaveCount(0);
    await (await ribbonCommand(page, "Path plot")).click();
    expect((await boxOf(path)).x).toBeCloseTo(corner.x, 0);
    await path.getByRole("heading", { name: "Path plot" }).dblclick();
    await expect.poll(async () => (await boxOf(path)).x).toBeCloseTo(stood.x, 0);
  });
});

test.describe("on a tablet", () => {
  test.use({ viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true });

  test("E-14: the start page and an example are shown whole, sign-in at the tablet's own size", async ({ page }) => {
    const wide = () => page.evaluate(() => ({ laidOut: document.documentElement.clientWidth, inSight: Math.round(window.visualViewport?.width ?? 0) }));
    // Laid out for 1024 px and all of it on the screen, a little smaller (M22.23, ADR-403).
    await page.goto("/app");
    await expect(page.getByRole("tablist", { name: "Start page" })).toBeVisible();
    await expect.poll(wide).toEqual({ laidOut: 1024, inSight: 1024 });
    expect(await besideTheScreen(page)).toEqual(FITS);
    await page.goto(`/app/s/${EXAMPLE}`);
    await expect(page.getByRole("complementary", { name: "Settings" })).toBeVisible();
    await expect.poll(wide).toEqual({ laidOut: 1024, inSight: 1024 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1024);
    await page.screenshot({ path: `${OUT}/e14-tablet.png` });

    // On its side the tablet is wider than the frame, and a page that fits it keeps its own size.
    await page.setViewportSize({ width: 1180, height: 820 });
    await expect.poll(wide).toEqual({ laidOut: 1180, inSight: 1180 });
    await page.setViewportSize({ width: 820, height: 1180 });
    await page.getByRole("banner").getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("main", { name: "Sign in" })).toBeVisible();
    await expect.poll(wide).toEqual({ laidOut: 820, inSight: 820 });
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("E-14: sign-in fits the screen, and a note stands in the workbench's place", async ({ page }) => {
    const banner = page.getByRole("banner");
    const note = page.getByRole("heading", { name: "The workbench needs a larger screen" });

    await page.goto(`/app/s/${EXAMPLE}`);
    await expect(note).toBeVisible();
    expect(await besideTheScreen(page)).toEqual(FITS);
    await page.screenshot({ path: `${OUT}/e14-phone-visitor.png` });

    await banner.getByRole("button", { name: "Sign in" }).click();
    const submit = page.getByRole("main", { name: "Sign in" }).getByRole("button", { name: "Sign in", exact: true });
    await expect(submit).toBeInViewport({ ratio: 1 });
    expect(await besideTheScreen(page)).toEqual(FITS);
    // As tall as a finger needs, and in letters a phone does not zoom into when a field is chosen.
    expect((await submit.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await expect(page.getByLabel("Login")).toHaveCSS("font-size", "16px");
    await page.screenshot({ path: `${OUT}/e14-phone-sign-in.png` });
    await page.getByLabel("Login").fill("bob");
    await page.getByLabel("Password").fill("wrong");
    await submit.click();
    await expect(page.getByRole("alert")).toBeVisible();
    expect(await besideTheScreen(page), "with the words of a refusal").toEqual(FITS);
    await page.getByLabel("Password").fill("bob-local");
    await submit.click();

    // Signed in, back at the example: the note, with the user menu to sign out again.
    await expect(page).toHaveURL(new RegExp(`/app/s/${EXAMPLE}$`));
    await expect(banner.getByRole("button", { name: "User menu" })).toBeVisible();
    await expect(note).toBeVisible();
    expect(await besideTheScreen(page)).toEqual(FITS);

    // At 320 px, the smallest phones, and with the phone on its side, it fits as well.
    await page.goto("/app");
    for (const size of [
      { width: 320, height: 568 },
      { width: 844, height: 390 },
    ]) {
      await page.setViewportSize(size);
      await expect(note).toBeVisible();
      expect(await besideTheScreen(page), `${size.width} by ${size.height}`).toEqual(FITS);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${OUT}/e14-phone-note.png` });
    await page.getByRole("button", { name: "Open it anyway" }).click();
    await expect(page.getByRole("tablist", { name: "Start page" })).toBeVisible();
    await expect(note).toHaveCount(0);
  });
});

test("E-14: a visitor opens the tutorial example read-only from the start page, reads a result, is prompted on Run, signs in and copies it", async ({
  page,
}) => {
  // The overlay's run and report come on top of the read-only steps and the copy.
  test.setTimeout(10 * 60_000);
  // Every request of the page to the API, as "METHOD /path", from the first load on.
  const sent: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/")) sent.push(`${request.method()} ${url.pathname}`);
  });
  const prompt = page.getByRole("dialog", { name: "Sign in to copy and run this model" });
  const settings = page.getByRole("complementary", { name: "Settings" });

  await test.step("the start page shows a visitor the examples: the plate's card, with its picture", async () => {
    await page.goto("/app");
    const tabs = page.getByRole("tablist", { name: "Start page" });
    await expect(tabs.getByRole("tab")).toHaveText(["Examples", "Verification"]);
    await expect(page.getByRole("navigation", { name: "Home sections" })).toHaveCount(0);
    const card = page.getByRole("list", { name: "Examples, as a grid" }).getByRole("button", { name: /^Plate with a hole/ });
    await expect(card).toContainText("Linear static · about");
    await expect(card.locator("img")).toHaveJSProperty("complete", true);
    expect(await card.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await card.click();
    const details = page.getByRole("region", { name: "Details of Plate with a hole" });
    await expect(details).toContainText("Linear static");
    await page.screenshot({ path: `${OUT}/e14-start-page.png` });
    await details.getByRole("button", { name: "Open" }).click();
    await expect(page).toHaveURL(new RegExp(`/app/s/${EXAMPLE}$`));
  });

  await test.step("a page file that is missing reloads the page once, then says so with Reload (M22.25)", async () => {
    const docs = await page.context().newPage();
    let asked = 0;
    await docs.route("**/src/docs/DocsPage.tsx*", (route) => {
      asked += 1;
      return route.abort();
    });
    await docs.goto("/app/docs");
    await expect(docs.getByRole("alert")).toHaveText(/^A file this page needs did not load\./);
    expect(asked, "the page was reloaded by itself, once").toBe(2);
    await docs.screenshot({ path: `${OUT}/e14-page-file-missing.png` });
    await docs.unroute("**/src/docs/DocsPage.tsx*");
    await docs.getByRole("button", { name: "Reload the page" }).click();
    await expect(docs).toHaveTitle("ClearFEA documentation");
    await docs.close();
  });

  await test.step("open the example without signing in: the workbench opens read-only on its results", async () => {
    const banner = page.getByRole("banner");
    await expect(banner.getByText("Example, read-only")).toBeVisible();
    await expect(banner.getByRole("button", { name: "Sign in" })).toBeVisible();
    await expect(banner.getByRole("button", { name: "Copy to my projects" })).toBeVisible();
    await expect(banner.getByRole("button", { name: "User menu" })).toHaveCount(0);
    await expect(switcherTab(page, "Results")).toHaveAttribute("aria-selected", "true", { timeout: 60_000 });
    for (const row of ["Analysis settings", "Geometry", "Mesh", "Materials", "Supports", "Loads", "Solver", "Runs", "Report"]) {
      await expect(treeRow(page, row)).toBeVisible();
    }
    // The stored run's result: the contour and its legend, as the example's view shows them.
    const legend = page.getByRole("region", { name: "Legend", exact: true });
    await expect(legend).toContainText("Von Mises stress (MPa)", { timeout: 60_000 });
    await expect(settings.getByLabel("Run results")).toContainText("Von Mises stress, max");
    // The example's setup is the one its stored run froze: the run's bonds and their detection,
    // which the setup does not list, are no change of it.
    await expect(settings.getByRole("note", { name: "Setup changed" })).toHaveCount(0);
    await page.screenshot({ path: `${OUT}/e14-results.png` });
  });

  await test.step("read the peak stress at the side of the hole", async () => {
    const max = page.locator(".viewer-marker-max");
    await expect(max).toHaveText(/^Max [\d.e+-]+ MPa$/);
    const peak = Number(/Max ([\d.e+-]+) MPa/.exec((await max.textContent()) ?? "")?.[1]);
    expect(peak, "the peak at the hole, as the example's check reads it").toBeGreaterThan(PEAK_MPA * 0.95);
    expect(peak).toBeLessThan(PEAK_MPA * 1.05);
  });

  await test.step("look at the setup: every panel opens; an edit opens the prompt and changes nothing", async () => {
    await treeRow(page, "Supports").click();
    await expect(switcherTab(page, "Model")).toHaveAttribute("aria-selected", "true");
    await treeRow(page, "Materials").click();
    await treeRow(page, "Carbon steel AISI 1025").click();
    const modulus = settings.getByLabel("Young's modulus", { exact: true });
    const before = await modulus.inputValue();
    await modulus.fill("1");
    await expect(prompt).toBeVisible();
    await expect(prompt).toContainText("This example is read-only");
    await page.screenshot({ path: `${OUT}/e14-prompt-edit.png` });
    await prompt.getByRole("button", { name: "Keep looking" }).click();
    await expect(prompt).toHaveCount(0);
    await expect(settings.getByLabel("Young's modulus", { exact: true })).toHaveValue(before);
  });

  await test.step("a panel that is no card keeps the settings pane's margins (M22.20)", async () => {
    await switcherTab(page, "Prepare").click();
    await (await ribbonCommand(page, "Preparations")).click();
    await expect(settings.getByRole("region", { name: "Preparations" })).toContainText("This example is set up on its model as imported.");
    expect(await wordsAtTheEdge(page)).toEqual([]);
  });

  await test.step("Run opens the prompt; so do Generate and Copy", async () => {
    await treeRow(page, "Solver").click();
    await expect(switcherTab(page, "Solve")).toHaveAttribute("aria-selected", "true");
    const control = page.getByRole("region", { name: "Solver", exact: true });
    // The tutorial plate's mesh warns about a few elements, too few for Run to ask to accept them (M20.35).
    await (await readyToRun(control)).click();
    await expect(prompt).toBeVisible();
    await expect(prompt).toContainText("Running this model needs a copy of it of your own.");
    await page.screenshot({ path: `${OUT}/e14-prompt-run.png` });
    await page.keyboard.press("Escape");
    await expect(prompt).toHaveCount(0);

    await treeRow(page, "Mesh").click();
    await page.getByRole("toolbar", { name: "Ribbon", exact: true }).getByRole("button", { name: "Generate", exact: true }).click();
    await expect(prompt).toContainText("Generating a mesh needs a copy of this model of your own.");
    await prompt.getByRole("button", { name: "Keep looking" }).click();

    await page.getByRole("banner").getByRole("button", { name: "Copy to my projects" }).click();
    await expect(prompt).toContainText("A copy is a private project of your own");
    await prompt.getByRole("button", { name: "Keep looking" }).click();
  });

  await test.step("nothing the visitor's page sent was a write, or left the example's routes", async () => {
    const writes = sent.filter((request) => !request.startsWith("GET ") && !request.startsWith("HEAD "));
    expect(writes, "requests other than reads").toEqual([]);
    const elsewhere = sent.filter((request) => !VISITOR_READS.some((path) => path.test(request.split(" ")[1] ?? "")));
    expect(elsewhere, "reads outside the example's routes").toEqual([]);
  });

  await test.step("sign in from the prompt: the example opens again, read-only, for the signed-in user", async () => {
    await treeRow(page, "Solver").click();
    await (await readyToRun(page.getByRole("region", { name: "Solver", exact: true }))).click();
    await prompt.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("button", { name: "Back to the example" })).toBeVisible();
    await page.getByLabel("Login").fill("alice");
    await page.getByLabel("Password").fill("alice-local");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/app/s/${EXAMPLE}$`));
    const banner = page.getByRole("banner");
    await expect(banner.getByRole("button", { name: "User menu" })).toBeVisible();
    await expect(banner.getByText("Example, read-only")).toBeVisible();
    await expect(page.getByRole("region", { name: "Legend", exact: true })).toContainText("Von Mises stress (MPa)", { timeout: 60_000 });
    await treeRow(page, "Solver").click();
    await (await readyToRun(page.getByRole("region", { name: "Solver", exact: true }))).click();
    const readOnly = page.getByRole("dialog", { name: "This example is read-only" });
    await expect(readOnly).toBeVisible();
    await page.screenshot({ path: `${OUT}/e14-signed-in-prompt.png` });
    await readOnly.getByRole("button", { name: "Keep looking" }).click();
    // Signed in or not, no run was started: the example's run is still its only one.
    await treeRow(page, "Runs").click();
    await expect(treeRow(page, "Run 1")).toBeVisible();
    await expect(treeRow(page, "Run 2")).toHaveCount(0);
  });

  await test.step("copy to my projects: a project of one's own opens on the result, without a job", async () => {
    const before = sent.length;
    const banner = page.getByRole("banner");
    await banner.getByRole("button", { name: "Copy to my projects" }).click();
    await expect(page).toHaveURL(/\/app\/p\/[^/]+$/, { timeout: 30_000 });
    await expect(banner.getByText("Example, read-only")).toHaveCount(0);
    await expect(banner.getByRole("button", { name: "Copy to my projects" })).toHaveCount(0);
    await expect(switcherTab(page, "Results")).toHaveAttribute("aria-selected", "true", { timeout: 60_000 });
    const legend = page.getByRole("region", { name: "Legend", exact: true });
    await expect(legend).toContainText("Von Mises stress (MPa)", { timeout: 60_000 });
    await expect(settings.getByLabel("Run results")).toContainText("Von Mises stress, max");
    await expect(settings.getByTestId("run-copied")).toHaveText(
      "Copied from the example “Plate with a hole”. No solver ran for this copy, so it used no solver time.",
    );
    await expect(settings.getByTestId("run-solve-time")).toHaveText("None: the run was copied from an example, not solved.");
    // The same peak as the example's stored run: the copy holds its results.
    const max = page.locator(".viewer-marker-max");
    await expect(max).toHaveText(/^Max [\d.e+-]+ MPa$/);
    const peak = Number(/Max ([\d.e+-]+) MPa/.exec((await max.textContent()) ?? "")?.[1]);
    expect(peak).toBeGreaterThan(PEAK_MPA * 0.95);
    expect(peak).toBeLessThan(PEAK_MPA * 1.05);
    await page.screenshot({ path: `${OUT}/e14-copy-results.png` });
    // No job: the project's job strip is empty, and nothing was meshed or solved.
    await expect(page.getByRole("region", { name: "Jobs" })).toContainText("No jobs in the last day.");
    const writes = sent.slice(before).filter((request) => !request.startsWith("GET ") && !request.startsWith("HEAD "));
    expect(writes.filter((request) => request.endsWith("/copy"))).toEqual([`POST /api/projects/examples/${EXAMPLE}/copy`]);
    expect(writes.filter((request) => /\/(runs|mesh|meshes|rerun)(\/|$)/.test(request)), "no mesh or run was started").toEqual([]);
    // The copy is the user's own: its tree holds the one copied run, and its setup can be changed.
    await treeRow(page, "Runs").click();
    await expect(treeRow(page, "Run 1")).toBeVisible();
    await expect(treeRow(page, "Run 2")).toHaveCount(0);
    await treeRow(page, "Materials").click();
    await treeRow(page, "Carbon steel AISI 1025").click();
    await expect(settings.getByLabel("Young's modulus", { exact: true })).toBeEditable();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  const overlay = page.getByRole("dialog", { name: "Your first run" });
  const next = overlay.getByRole("button", { name: "Next", exact: true });
  await test.step("the start page marks the tutorial start here for a user who has not followed it", async () => {
    await page.getByRole("banner").getByRole("button", { name: "Projects", exact: true }).click();
    await expect(page).toHaveURL(/\/app$/);
    // Having opened a project, the user's start page opens on Projects; the mark is on Examples.
    const tabs = page.getByRole("tablist", { name: "Start page" });
    await expect(tabs.getByRole("tab", { name: "Projects" })).toHaveAttribute("aria-selected", "true");
    await tabs.getByRole("tab", { name: "Examples" }).click();
    const mark = page.getByRole("region", { name: "Start here" });
    await expect(mark).toContainText("follow a short tour to your first result");
    const card = page.getByRole("list", { name: "Examples, as a grid" }).getByRole("button", { name: /^Plate with a hole/ });
    await expect(card).toContainText("Start here");
    await page.screenshot({ path: `${OUT}/e14-start-here.png` });
    await mark.getByRole("button", { name: "Start here", exact: true }).click();
    await expect(page).toHaveURL(/\/app\/p\/[^/]+$/, { timeout: 30_000 });
  });

  await test.step("the overlay leads through the geometry, the material, the support and the load", async () => {
    await expect(overlay).toContainText("step 1 of 6");
    await expect(overlay.getByRole("heading", { name: "Look at the geometry" })).toBeVisible();
    await expect(switcherTab(page, "Prepare")).toHaveAttribute("aria-selected", "true");
    await page.screenshot({ path: `${OUT}/e14-overlay-geometry.png` });
    await next.click();
    await expect(overlay.getByRole("heading", { name: "Check the material" })).toBeVisible();
    await expect(settings.getByLabel("Young's modulus", { exact: true })).toBeVisible();
    await next.click();
    await expect(overlay.getByRole("heading", { name: "See the support and the load" })).toBeVisible();
    await expect(settings.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Fixed end");
    await overlay.getByRole("button", { name: "Show the load" }).click();
    await expect(settings.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Pull");
    await next.click();
    await expect(overlay.getByRole("heading", { name: "Press Run again" })).toBeVisible();
    await expect(switcherTab(page, "Solve")).toHaveAttribute("aria-selected", "true");
    await expect(next).toBeDisabled();
    await page.screenshot({ path: `${OUT}/e14-overlay-run.png` });
  });

  await test.step("Run gives the new user's own first result through the overlay", async () => {
    const control = page.getByRole("region", { name: "Solver", exact: true });
    await (await readyToRun(control)).click();
    await expect(overlay.getByRole("heading", { name: "Read the result" })).toBeVisible();
    // The run's own result opens in Results by itself once it has finished.
    await expect(switcherTab(page, "Results")).toHaveAttribute("aria-selected", "true", { timeout: 180_000 });
    await expect(next).toBeEnabled();
    await expect(treeRow(page, "Run 2")).toHaveAttribute("aria-current", "true");
    await expect(settings.getByLabel("Run results")).toContainText("Von Mises stress, max", { timeout: 60_000 });
    await expect(settings.getByTestId("run-copied")).toHaveCount(0);
    const max = page.locator(".viewer-marker-max");
    await expect(max).toHaveText(/^Max [\d.e+-]+ MPa$/, { timeout: 60_000 });
    const peak = Number(/Max ([\d.e+-]+) MPa/.exec((await max.textContent()) ?? "")?.[1]);
    expect(peak, "the user's own run finds the peak at the hole").toBeGreaterThan(PEAK_MPA * 0.95);
    expect(peak).toBeLessThan(PEAK_MPA * 1.05);
    await page.screenshot({ path: `${OUT}/e14-overlay-result.png` });
  });

  await test.step("the report, then Done; the mark is gone from the start page", async () => {
    await next.click();
    await expect(overlay.getByRole("heading", { name: "Make the report" })).toBeVisible();
    const word = page.getByRole("region", { name: "Report" });
    await word.getByRole("button", { name: "Make the report" }).click();
    await expect(word.getByRole("link", { name: "Download the Word report" })).toBeVisible({ timeout: 180_000 });
    await page.screenshot({ path: `${OUT}/e14-overlay-report.png` });
    await overlay.getByRole("button", { name: "Done" }).click();
    await expect(overlay).toHaveCount(0);
    await page.getByRole("banner").getByRole("button", { name: "Projects", exact: true }).click();
    await page.getByRole("tablist", { name: "Start page" }).getByRole("tab", { name: "Examples" }).click();
    await expect(page.getByRole("list", { name: "Examples, as a grid" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Start here" })).toHaveCount(0);
  });
});
