// SPDX-License-Identifier: AGPL-3.0-or-later
// E-19 (docs/VERIFICATION.md): a verification case copied, run and compared (SPEC 19.6, M21.6;
// M21's exit test). `make e2e`'s stack loads case V-24, the bar stretched by a prescribed
// displacement, into the system space beside the examples. A visitor finds its card on the start
// page's Verification tab, which opens its page in a new browser tab (M25.12) and stays where it
// was; the test goes on in the new tab. The page offers "Sign in to copy and run it"; signed in, the
// page's Copy to my projects makes a project of their own, stored run included, without a job.
// The Run panel of the copied run compares it with the case's reference values: every check of
// the case, read from the run's own result files in the browser, must read exactly what the
// case's page gives for the server's stored run (the reference, the value and where it was read,
// the difference). On a phone's screen the page fits its width: no part of it is beside the screen,
// and a table too wide for it scrolls in its own box (M25.13). "Run it yourself" leads to the Solver; the user's own run is then compared with
// the same references, and its values must be the stored run's, solved again on the same mesh.
// Nothing on either screen is a verdict.
import { expect, type Locator, type Page, test } from "@playwright/test";
import { readyToRun, unfold } from "./home";

const OUT = process.env.CLEARFEA_E2E_OUT ?? "e2e-results";

/** The case `infra/e2e.sh` loads beside the examples. */
const CASE = "V-24";
const TITLE = "Bar stretched by a prescribed displacement";
/** The checks of its `case.yaml`, each with a reference value. */
const CHECKS = 12;

type Row = { check: string; reference: string; found: string; difference: string };

function treeRow(page: Page, label: string): Locator {
  return page.getByRole("navigation", { name: "Simulation tree" }).getByRole("button", { name: new RegExp(`^${label},`) });
}

/** The rows of the case page's table of checks: check, reference value, value found, difference. */
async function pageRows(table: Locator): Promise<Row[]> {
  const rows = table.locator("tbody tr");
  await expect(rows.first()).toBeVisible({ timeout: 60_000 });
  const cells = await rows.evaluateAll((trs) => trs.map((tr) => Array.from(tr.querySelectorAll("td")).map((td) => (td.textContent ?? "").trim())));
  return cells.map(([check = "", reference = "", found = "", difference = ""]) => ({ check, reference, found, difference }));
}

/** The comparison's checks: each a group of the table, its name over its three numbers. */
async function comparedRows(table: Locator): Promise<Row[]> {
  const groups = table.locator("tbody");
  await expect(groups.first()).toBeVisible({ timeout: 60_000 });
  const cells = await groups.evaluateAll((all) =>
    all.map((group) => Array.from(group.querySelectorAll("th, td")).map((cell) => (cell.textContent ?? "").trim())),
  );
  return cells.map(([check = "", reference = "", found = "", difference = ""]) => ({ check, reference, found, difference }));
}

/** "14.5 ksi (25 vertices)" as its number and the rest: the unit and where the value was read. */
function shownNumber(found: string): { value: number; rest: string } {
  const match = /^(-?[\d.]+(?:e[+-]\d+)?)\s(.*)$/.exec(found);
  expect(match, `a value with its unit: ${found}`).not.toBeNull();
  return { value: Number(match?.[1]), rest: match?.[2] ?? "" };
}

const VERDICTS = /\b(pass(ed|es)?|fail(ed|s)?|compliant|ok)\b/i;

test("E-19: a verification case copied from its page, run, and its runs compared with the case's reference values", async ({ page: start }) => {
  test.setTimeout(8 * 60_000);

  const page = await test.step("a visitor finds the case's card on the Verification tab, which opens its page in a new tab", async () => {
    await start.goto("/app");
    const tab = start.getByRole("tablist", { name: "Start page" }).getByRole("tab", { name: "Verification" });
    await tab.click();
    const card = start.getByRole("list", { name: "Verification cases, as a grid" }).getByRole("link", { name: new RegExp(`^${CASE} ${TITLE}`) });
    // The card's picture is drawn (its file is in the build and is an image).
    await expect(card.locator("img")).toBeVisible();
    await expect.poll(() => card.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await start.screenshot({ path: `${OUT}/e19-verification-cards.png` });
    const opened = start.waitForEvent("popup");
    await card.click();
    const casePage = await opened;
    await expect(casePage).toHaveURL(new RegExp(`/app/verification/${CASE}$`));
    await expect(casePage).toHaveTitle(`${CASE} ${TITLE} - ClearFEA`);
    // The list stays as it was.
    await expect(start).toHaveURL(/\/app$/);
    await expect(tab).toHaveAttribute("aria-selected", "true");
    return casePage;
  });

  const sent: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/")) sent.push(`${request.method()} ${url.pathname}`);
  });
  const settings = page.getByRole("complementary", { name: "Settings" });
  const comparison = settings.getByRole("table", { name: `Compared with the reference of ${CASE}` });
  let stored: Row[] = [];
  let copied: Row[] = [];

  await test.step("the case's page gives the stored run's checks and asks the visitor to sign in", async () => {
    const about = page.getByRole("region", { name: "About the case" });
    await expect(about.getByRole("heading", { level: 1 })).toHaveText(`${CASE} ${TITLE}`);
    stored = await pageRows(page.getByRole("table", { name: "ClearFEA's result" }));
    expect(stored.length, "the case's checks on its page").toBeGreaterThanOrEqual(CHECKS);
    await expect(about.getByRole("button", { name: "Copy to my projects" })).toHaveCount(0);
    await expect(about).toContainText("Sign in to copy it.");
    await page.screenshot({ path: `${OUT}/e19-case-page-visitor.png` });
  });

  await test.step("on a phone's screen, 390 px wide, the page fits: nothing to read is beside the screen", async () => {
    const desktop = page.viewportSize() ?? { width: 1440, height: 900 };
    await page.setViewportSize({ width: 390, height: 844 });
    // Open in the workbench is on the first screen, whole.
    await expect(page.getByRole("button", { name: "Open in the workbench" })).toBeInViewport({ ratio: 1 });
    const writeUp = page.getByRole("region", { name: "What the case checks and where its reference values come from" });
    await expect(writeUp.getByRole("table").first()).toBeVisible();
    // The page itself does not scroll sideways, and what reaches past the screen is in a box that scrolls.
    const beside = await page.evaluate(() => {
      const width = document.documentElement.clientWidth;
      const boxed = (el: Element) => el.parentElement?.closest(".markdown-table, pre") != null;
      const past = [...document.querySelectorAll("body *")].filter((el) => {
        const box = el.getBoundingClientRect();
        return box.width > 1 && (box.right > width + 0.5 || box.left < -0.5) && !boxed(el);
      });
      return { page: document.documentElement.scrollWidth - width, elements: past.map((el) => `${el.tagName}.${el.className}`) };
    });
    expect(beside).toEqual({ page: 0, elements: [] });
    // The checks are the same rows, each its name over its three numbers.
    const table = page.getByRole("table", { name: "ClearFEA's result" });
    expect(await pageRows(table)).toEqual(stored);
    const [name, reference, , difference] = await Promise.all(
      [0, 1, 2, 3].map((n) => table.locator("tbody tr").first().locator("td").nth(n).boundingBox()),
    );
    expect(reference?.y).toBeGreaterThanOrEqual((name?.y ?? 0) + (name?.height ?? 0));
    expect(difference?.y).toBe(reference?.y);
    expect(await table.evaluate((el) => (el.parentElement as HTMLElement).scrollWidth - (el.parentElement as HTMLElement).clientWidth), "the checks fit their card").toBe(0);
    await page.screenshot({ path: `${OUT}/e19-case-page-phone.png`, fullPage: true });
    // On the smallest phones the convergence table is wider than its box: it scrolls there, and
    // the names of its rows stay at the box's left edge.
    await page.setViewportSize({ width: 320, height: 640 });
    const convergence = writeUp.getByRole("table").last();
    const moved = await convergence.evaluate((table) => {
      const box = table.parentElement as HTMLElement;
      box.scrollTo({ left: table.scrollWidth });
      const name = table.querySelector("tbody th") as HTMLElement;
      return { by: box.scrollLeft, name: name.getBoundingClientRect().left - box.getBoundingClientRect().left };
    });
    expect(moved.by, "the table scrolls in its box").toBeGreaterThan(0);
    expect(Math.abs(moved.name), "the row's name stays in sight").toBeLessThan(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await page.setViewportSize(desktop);
  });

  await test.step("sign in from the page: the case's page again, now with Copy to my projects", async () => {
    await page.getByRole("region", { name: "About the case" }).getByRole("button", { name: "Sign in to copy and run it" }).click();
    await expect(page.getByRole("button", { name: "Back to the verification case" })).toBeVisible();
    await page.getByLabel("Login").fill("bob");
    await page.getByLabel("Password").fill("bob-local");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/app/verification/${CASE}$`));
    const about = page.getByRole("region", { name: "About the case" });
    await expect(page.getByRole("banner").getByRole("button", { name: "User menu" })).toBeVisible();
    await expect(about.getByRole("button", { name: "Copy to my projects" })).toBeVisible();
    await expect(about).not.toContainText("Sign in to copy it.");
    await page.screenshot({ path: `${OUT}/e19-case-page-signed-in.png` });
  });

  await test.step("copy it: a project of one's own opens on the stored run, compared with the references", async () => {
    const before = sent.length;
    await page.getByRole("region", { name: "About the case" }).getByRole("button", { name: "Copy to my projects" }).click();
    await expect(page).toHaveURL(/\/app\/p\/[^/]+$/, { timeout: 30_000 });
    await expect(settings.getByTestId("run-copied")).toContainText(TITLE, { timeout: 60_000 });
    // The comparison is a fold of the run's panel (M25.7a).
    await expect(settings.getByRole("button", { name: "Compared with the case", exact: true })).toBeVisible({ timeout: 60_000 });
    await unfold(settings, "Compared with the case");
    await expect(settings.getByRole("heading", { name: `Compared with the reference of ${CASE}` })).toBeVisible();
    await expect(comparison.getByRole("columnheader")).toHaveText(["Reference value", "Stored run", "Difference"]);
    copied = await comparedRows(comparison);
    // Every check of the case (V-24 has twelve), each as the case's page gives it for the server's
    // stored run: the browser's reading of the copied run's files is the verification suite's, to
    // the digit. The page's other rows are the suite's own checks of the run (its balance), which
    // are no reference value of the case and not in the panel.
    expect(copied.map((row) => row.check)).toHaveLength(CHECKS);
    for (const row of copied) {
      expect(stored, `the check "${row.check}" as the case's page gives it`).toContainEqual(row);
    }
    expect(copied.map((row) => `${row.check} ${row.found} ${row.difference}`).join("\n")).not.toMatch(VERDICTS);
    await expect(settings.getByRole("button", { name: "Run it yourself" })).toBeVisible();
    await settings.getByRole("heading", { name: `Compared with the reference of ${CASE}` }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/e19-stored-run-compared.png` });
    // Nothing was meshed or solved for the copy.
    const writes = sent.slice(before).filter((request) => !request.startsWith("GET ") && !request.startsWith("HEAD "));
    expect(writes.filter((request) => request.endsWith("/copy"))).toEqual([`POST /api/projects/examples/${CASE}/copy`]);
    expect(writes.filter((request) => /\/(runs|mesh|meshes|rerun)(\/|$)/.test(request)), "no mesh or run was started").toEqual([]);
  });

  await test.step("run it yourself: the Solver, Run, and the run's own results", async () => {
    await settings.getByRole("button", { name: "Run it yourself" }).click();
    const solver = page.getByRole("region", { name: "Solver", exact: true });
    await expect(solver).toBeVisible();
    const checks = solver.getByRole("checkbox", { name: /^I have read (this Warning|these Warnings) and run anyway/ });
    if (await checks.isVisible()) await checks.check();
    await (await readyToRun(solver)).click();
    await treeRow(page, "Runs").click();
    await expect(treeRow(page, "Run 2")).toBeVisible({ timeout: 30_000 });
    await treeRow(page, "Run 2").click();
    await expect(settings.getByTestId("run-copied")).toHaveCount(0);
    await expect(settings.getByLabel("Run results")).toBeVisible({ timeout: 4 * 60_000 });
  });

  await test.step("the user's own run, compared with the same references: the stored run's values, solved again", async () => {
    // The comparison is a fold of the run's panel (M25.7a).
    await expect(settings.getByRole("button", { name: "Compared with the case", exact: true })).toBeVisible({ timeout: 60_000 });
    await unfold(settings, "Compared with the case");
    await expect(settings.getByRole("heading", { name: `Compared with the reference of ${CASE}` })).toBeVisible();
    await expect(comparison.getByRole("columnheader")).toHaveText(["Reference value", "This run", "Difference"]);
    const own = await comparedRows(comparison);
    await expect(settings.getByRole("button", { name: "Run it yourself" })).toHaveCount(0);
    expect(own).toHaveLength(CHECKS);
    for (const row of copied) {
      const mine = own.find((r) => r.check === row.check);
      expect(mine, `the check "${row.check}" in the user's run`).toBeDefined();
      if (mine === undefined) continue;
      expect(mine.reference).toBe(row.reference);
      // The same mesh and deck solved again: the same numbers to the five digits shown, read at
      // the same places; the solver's last digit may differ from one solve to the next.
      const a = shownNumber(mine.found);
      const b = shownNumber(row.found);
      expect(a.rest, row.check).toBe(b.rest);
      expect(Math.abs(a.value - b.value), row.check).toBeLessThanOrEqual(Math.abs(b.value) * 2e-4);
    }
    expect(own.map((row) => `${row.check} ${row.found} ${row.difference}`).join("\n")).not.toMatch(VERDICTS);
    await settings.getByRole("heading", { name: `Compared with the reference of ${CASE}` }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/e19-own-run-compared.png` });
  });

  await test.step("the case's page from the comparison", async () => {
    await settings.getByRole("button", { name: "The case's page" }).click();
    await expect(page).toHaveURL(new RegExp(`/app/verification/${CASE}$`));
    await expect(page.getByRole("region", { name: "About the case" }).getByRole("heading", { level: 1 })).toHaveText(`${CASE} ${TITLE}`);
  });
});
