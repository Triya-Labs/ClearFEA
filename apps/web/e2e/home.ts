// SPDX-License-Identifier: AGPL-3.0-or-later
// The way into a workbench since the projects home (M14.3), now the start page (M19.5a): /app
// opens it after sign-in, and each test starts its own project there, so tests that share a user
// do not share a project.
import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Shows the start page's Projects tab. A new user's start page opens on the Examples tab (SPEC
 * 13.9, M19.14a), and the test users are new users until they have opened a project.
 */
export async function projectsTab(page: Page): Promise<void> {
  const tab = page.getByRole("tablist", { name: "Start page" }).getByRole("tab", { name: "Projects", exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

/**
 * Starts a new project from the start page and waits until its workbench has loaded it. Since
 * M19.5a the start page's New project opens the new-project dialog (SPEC 13.8), whose name field
 * is its Title; the dialog keeps the profile's unit system and imports a STEP file. It is on the
 * Projects tab, which a new user's start page does not open on (M19.14a).
 */
export async function newProject(page: Page, name: string): Promise<void> {
  const home = page.getByRole("main");
  await projectsTab(page);
  await home.getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByLabel("Title").fill(name);
  // The project's unit system loads with it; a choice made before that would be drawn over.
  const loaded = page.waitForResponse(
    (r) => r.request().method() === "GET" && /^\/api\/projects\/[^/]+$/.test(new URL(r.url()).pathname) && r.ok(),
  );
  await dialog.getByRole("button", { name: "Create and open" }).click();
  await loaded;
  await expect(page).toHaveURL(/\/app\/p\/[^/]+$/);
  await expect(page.getByRole("banner").getByText(name)).toBeVisible();
}

/** Opens the title bar's user menu (SPEC 13.1, M19.2c), on the home or in a workbench, and picks an item. */
export async function userMenu(page: Page, item: string): Promise<void> {
  await page.getByRole("banner").getByRole("button", { name: "User menu" }).click();
  await page.getByRole("menu", { name: "User menu" }).getByRole("menuitem", { name: item }).click();
}

/**
 * Chooses the open simulation's interface mode in the title bar's user menu, where the switch
 * stands since M25.8 (ADR-348 item 8): "Simple" or "Advanced" for this simulation only, or
 * "default" for the way back to the person's own mode. The menu closes on the choice.
 */
export async function simulationMode(page: Page, choice: "Simple" | "Advanced" | "default"): Promise<void> {
  await page.getByRole("banner").getByRole("button", { name: "User menu" }).click();
  const name = choice === "default" ? /^Use my default \(/ : `${choice}, for this simulation only`;
  await page.getByRole("menu", { name: "User menu" }).getByRole("menuitemradio", { name }).click();
  await expect(page.getByRole("menu", { name: "User menu" })).toHaveCount(0);
}

/** Whether the user menu marks this choice of the interface mode, by its name there. */
export async function expectModeMarked(page: Page, name: string | RegExp): Promise<void> {
  await page.getByRole("banner").getByRole("button", { name: "User menu" }).click();
  const menu = page.getByRole("menu", { name: "User menu" });
  await expect(menu.getByRole("menuitemradio", { name })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
}

/**
 * Shows the dock's Messages. Since M25.8 (ADR-348 item 12) the dock starts folded and draws
 * nothing; the status bar's one button, which carries the counts, opens it.
 */
export async function showMessages(page: Page): Promise<void> {
  const dock = page.getByRole("region", { name: "Dock" });
  if (!(await dock.isVisible())) await page.getByRole("contentinfo", { name: "Status" }).getByRole("button", { name: /^Messages: / }).click();
  const tab = dock.getByRole("tab", { name: /^Messages, / });
  if ((await tab.getAttribute("aria-selected")) !== "true") await tab.click();
  await expect(dock.getByRole("tabpanel")).toBeVisible();
}

/**
 * Presses Enter in the settings panel, as a user does after typing (SPEC 13.1, M19.12b): in the
 * field typed in or chosen from, which keeps the focus, else in the panel's first field; a panel
 * with no field is saved with its Save button. The panel then stores its changes, which the header
 * says.
 */
export async function pressEnter(page: Page): Promise<void> {
  const panel = page.getByRole("complementary", { name: "Settings" });
  const focused = await panel.evaluate(
    (root) => root.contains(document.activeElement) && document.activeElement?.matches("input, select") === true,
  );
  if (focused) return page.keyboard.press("Enter");
  // A panel drawn from the shared controls is a card (M25.4); a field in a folded group cannot be typed in.
  const field = panel
    .locator(':is(.setup-panel, .ui-card) :is(input:not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="range"]), select):not(form *)')
    .locator("visible=true");
  if ((await field.count()) > 0) return field.first().press("Enter");
  // A panel with no field to type in (the connections' list, for one) has its Save button while
  // something is unsaved; opening another item may already have stored the change.
  const save = panel.getByRole("region", { name: "Unsaved changes" }).getByRole("button", { name: "Save" });
  if ((await save.count()) > 0) await save.click();
}

/**
 * Opens a folded group of a panel (M25.4): a group that is rarely read starts folded, and a field
 * inside one can be typed in only once its heading has been pressed. An open group is left alone.
 */
export async function unfold(panel: Locator, group: string): Promise<void> {
  const heading = panel.getByRole("button", { name: group, exact: true, expanded: false });
  if ((await heading.count()) === 0) return;
  // A card's foot sticks to the settings panel's foot and may lie over a heading that is in view
  // (M25.7a): bring the heading to the middle first.
  await heading.first().evaluate((element) => element.scrollIntoView({ block: "center" }));
  await heading.first().click();
}

/**
 * The run panel's reactions and the loads' totals (M25.7a), one line each as the panel wrote them
 * before it drew them as a table of Fx, Fy and Fz: "Reaction, <support> (Fx, Fy, Fz) <unit>" and
 * "Applied, <load> (Fx, Fy, Fz) <unit>". A test reads them with `expect.poll`.
 */
export async function forceLines(results: Locator): Promise<string> {
  return results.getByRole("table", { name: "Reactions and loads" }).evaluate((table) => {
    const unit = /\(([^)]*)\)/.exec(table.querySelector("thead th:nth-child(2)")?.textContent ?? "")?.[1] ?? "";
    return [...table.querySelectorAll("tbody tr")]
      .map((row) => {
        const head = row.querySelector("th");
        // A support's head holds its name and then its ? mark.
        const name = (head?.firstChild?.firstChild ?? head?.firstChild)?.textContent ?? "";
        const values = [...row.querySelectorAll("td")].map((cell) => cell.textContent).join(", ");
        return `${name.startsWith("Applied, ") ? name : `Reaction, ${name}`} (${values}) ${unit}`;
      })
      .join("\n");
  });
}

/** Saves the panel's changes with Enter and waits until the header says they are stored. */
export async function saveWithEnter(page: Page): Promise<void> {
  await pressEnter(page);
  // The save state is an icon since M25.8 (ADR-348 item 12); its words are its name.
  await expect(page.getByRole("banner").getByRole("status", { name: "All changes saved." })).toBeVisible();
}

/**
 * The Solver panel's Run, once it can be pressed. When Warnings stand before the run (the mesh's
 * quality gate warning about more than 0.2 percent of the mesh's elements, SPEC 4.3, 4.11; M20.35,
 * ADR-265; or a Warning of the checks before a run, M21.8, ADR-310), the panel's Warnings row says
 * how many wait "to accept at Run", and Run opens one dialog that lists them (M25.6, ADR-348 item
 * 6): its `click` ticks the dialog's box and presses "Accept and run", as a user who has read them
 * does. Without Warnings to accept Run starts at once, as a visitor's Run opens the sign-in prompt.
 */
export async function readyToRun(solver: Locator, timeout = 60_000): Promise<{ click: () => Promise<void> }> {
  const run = solver.getByRole("button", { name: /^Run( again)?$/ });
  await expect(run).toBeEnabled({ timeout });
  return {
    click: async () => {
      const asks = /to accept at Run$/.test((await solver.getByTestId("run-warnings").textContent()) ?? "");
      await run.click();
      if (!asks) return;
      const dialog = solver.page().getByRole("dialog", { name: /^Run with \d+ warnings?$/ });
      // A visitor's Run opens the sign-in prompt in its place.
      const shown = await dialog.waitFor({ state: "visible", timeout: 3_000 }).then(
        () => true,
        () => false,
      );
      if (!shown) return;
      await dialog.getByRole("checkbox").check();
      await dialog.getByRole("button", { name: "Accept and run" }).click();
      await expect(dialog).toBeHidden();
    },
  };
}

/**
 * A command of the ribbon, wherever the ribbon has put it. Since M25.3 (ADR-353) the ribbon sizes
 * itself to the window: a group it has no room for is one button that opens the group's commands in
 * a list beside it. This returns the command's button in the ribbon, or opens the folded group that
 * holds it and returns its row of the list, so a test presses a command the same way at any width.
 */
export async function ribbonCommand(page: Page, name: string): Promise<Locator> {
  const ribbon = page.getByRole("toolbar", { name: "Ribbon", exact: true });
  const inRibbon = ribbon.getByRole("button", { name, exact: true });
  if ((await inRibbon.count()) > 0) return inRibbon;
  const list = page.locator(".ribbon-flyout");
  const groups = ribbon.locator(".ribbon-more");
  for (let index = 0; index < (await groups.count()); index += 1) {
    await groups.nth(index).click();
    await expect(list).toBeVisible();
    const inList = list.getByRole("button", { name, exact: true });
    if ((await inList.count()) > 0) return inList;
    await page.keyboard.press("Escape");
    await expect(list).toBeHidden();
  }
  throw new Error(`The ribbon has no command "${name}" on this tab.`);
}

/**
 * What of the page is past the sides of the screen (M25.13, M25.16): how far the page itself scrolls
 * sideways, in pixels, and the elements that reach over an edge, but for those inside `boxed`, a
 * selector of boxes that scroll by themselves. A page that fits a phone gives FITS.
 */
export async function besideTheScreen(page: Page, boxed?: string): Promise<{ page: number; elements: string[] }> {
  return page.evaluate((boxes) => {
    const width = document.documentElement.clientWidth;
    const past = [...document.querySelectorAll("body *")].filter((el) => {
      const box = el.getBoundingClientRect();
      const inBox = boxes !== undefined && el.parentElement?.closest(boxes) != null;
      return box.width > 1 && (box.right > width + 0.5 || box.left < -0.5) && !inBox;
    });
    return { page: document.documentElement.scrollWidth - width, elements: past.map((el) => `${el.tagName}.${el.className}`) };
  }, boxed);
}
export const FITS = { page: 0, elements: [] as string[] };

/**
 * The words the settings panel draws nearer to its own left or right side than its margin (M22.20):
 * a panel whose text touches the card's edge, or runs past it, gives those words; [] when it keeps
 * its margins. Words that only a screen reader reads are left out.
 */
export async function wordsAtTheEdge(page: Page, margin = 12): Promise<string[]> {
  return page.getByRole("complementary", { name: "Settings" }).evaluate((panel, least) => {
    const side = panel.getBoundingClientRect();
    const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
    const found: string[] = [];
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const words = node.textContent?.trim() ?? "";
      if (words === "" || node.parentElement?.closest(".ui-vh, [hidden]") != null) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const near = [...range.getClientRects()].some(
        (box) => box.width > 0 && (box.left < side.left + least || box.right > side.left + panel.clientLeft + panel.clientWidth - least),
      );
      if (near) found.push(words);
    }
    return found;
  }, margin);
}
