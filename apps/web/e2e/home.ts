// SPDX-License-Identifier: AGPL-3.0-or-later
// The way into a workbench since the projects home (M14.3), now the start page (M19.5a): /app
// opens it after sign-in, and each test starts its own project there, so tests that share a user
// do not share a project.
import { expect, type Page } from "@playwright/test";

/**
 * Starts a new project from the start page and waits until its workbench has loaded it. Since
 * M19.5a the start page's New project opens the new-project dialog (SPEC 13.8), whose name field
 * is its Title; the dialog keeps the profile's unit system and imports a STEP file.
 */
export async function newProject(page: Page, name: string): Promise<void> {
  const home = page.getByRole("main");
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
