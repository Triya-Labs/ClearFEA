// SPDX-License-Identifier: AGPL-3.0-or-later
// What the two walks of E-15 share: how a picture of the user guide is taken (SPEC 18.6, ADR-207,
// ADR-391) and the few ways into the workbench both use.
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { GUIDE_PICTURE_TYPE, type GuidePicture } from "./guidePictures";

const OUT = process.env.CLEARFEA_E2E_OUT ?? "e2e-results";
const WRITE = process.env.CLEARFEA_WRITE_GUIDE === "1";
const GUIDE_IMAGES = join(import.meta.dirname, "../../../docs/images/guide");

/**
 * Writes one picture of the guide, the page as the user sees it, to the run's folder under
 * `guide/`; with CLEARFEA_WRITE_GUIDE=1 also over the committed one in docs/images/guide/, unless
 * the test says that the committed one shows more than this server holds.
 */
export async function picture(page: Page, name: GuidePicture, keepCommitted = false): Promise<void> {
  // Let the viewer draw what it was just asked for.
  await page.waitForTimeout(800);
  mkdirSync(join(OUT, "guide"), { recursive: true });
  const path = join(OUT, "guide", `${name}.${GUIDE_PICTURE_TYPE}`);
  await page.screenshot({ path, type: "jpeg", quality: 82, animations: "disabled" });
  if (WRITE && !keepCommitted) copyFileSync(path, join(GUIDE_IMAGES, `${name}.${GUIDE_PICTURE_TYPE}`));
}

/**
 * Scrolls the settings panel until a part of it is at its top, or as far as the panel goes. Only
 * the panel moves: `scrollIntoView` would also move the page itself when the part is near the
 * panel's end, and the picture would show the frame pushed up.
 */
export async function toTop(part: Locator): Promise<void> {
  await part.evaluate((element) => {
    let box = element.parentElement;
    while (box !== null && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    if (box !== null) box.scrollTop += element.getBoundingClientRect().top - box.getBoundingClientRect().top;
  });
}

/** A row of the model tree by its label; the row's name goes on with its state. */
export function treeRow(page: Page, label: string): Locator {
  return page.getByRole("navigation", { name: "Simulation tree" }).getByRole("button", { name: new RegExp(`^${label},`) });
}

/** A workspace's tab of the title bar's switcher. */
export function switcherTab(page: Page, workspace: string): Locator {
  return page
    .getByRole("banner")
    .getByRole("tablist", { name: "Workspaces", exact: true })
    .getByRole("tab", { name: new RegExp(`^${workspace}(,|$)`) });
}
