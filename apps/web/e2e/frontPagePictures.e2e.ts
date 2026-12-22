// SPDX-License-Identifier: AGPL-3.0-or-later
// The pictures of the workbench that no other script takes (M25.15): the front page's
// (apps/web/public/landing/, shown by src/landing/LandingPage.tsx) and the admin guide's
// (docs/images/admin/admin-page.png). The front page's are the workbench as a signed-in person sees
// it, on a copy of an example that `make e2e`'s stack loaded into the system space: the result in
// both themes, since the page shows the one of its own theme, and the mesh in the light one.
//
// It writes only when asked, so an ordinary `make e2e` leaves the committed pictures alone:
//
//   CLEARFEA_WRITE_FRONT_PAGE=1 CLEARFEA_BUILD_CA=/root/.ccr/ca-bundle.crt infra/e2e.sh frontPagePictures
//
// Then look at each picture and commit it. A change of the workbench's frame, its ribbon, the run's
// panel or the Mesh panel is a reason to take them again.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { switcherTab, treeRow } from "./guidePicture";
import { userMenu } from "./home";

const FRONT_PAGE = join(import.meta.dirname, "../public/landing");
const ADMIN_PAGE = join(import.meta.dirname, "../../../docs/images/admin/admin-page.png");
/** The example the front page shows, of packages/spec/samples/manifest.json. */
const EXAMPLE = "nozzle-on-shell";

// Skipped where they are declared, so an ordinary run opens no browser page for them.
const picture = process.env.CLEARFEA_WRITE_FRONT_PAGE === "1" ? test : test.skip;

async function signIn(page: Page): Promise<void> {
  await page.goto("/app?sign-in");
  await page.getByLabel("Login").fill("alice");
  await page.getByLabel("Password").fill("alice-local");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("banner").getByRole("button", { name: "User menu" })).toBeVisible();
}

/** Writes the window as a WebP file of the front page, which Playwright cannot write itself. */
async function writeWebp(page: Page, name: string): Promise<void> {
  // The pointer off the model and the ribbon, so that nothing is marked under it.
  await page.mouse.move(2, 2);
  // Let the viewer draw what it was just asked for.
  await page.waitForTimeout(1500);
  const shot = await page.screenshot({ animations: "disabled" });
  const plain = await page.context().newPage();
  const webp = await plain.evaluate(async (png) => {
    const image = new Image();
    image.src = png;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext("2d")?.drawImage(image, 0, 0);
    return canvas.toDataURL("image/webp", 0.9);
  }, `data:image/png;base64,${shot.toString("base64")}`);
  await plain.close();
  if (!webp.startsWith("data:image/webp;")) throw new Error("This browser writes no WebP.");
  writeFileSync(join(FRONT_PAGE, `${name}.webp`), Buffer.from(webp.split(",")[1] ?? "", "base64"));
}

test.describe("the front page's pictures", () => {
  // A window that shows the whole model tree and is no wider than that needs, so that its words can
  // be read at the page's width, about 1,100 px; half as many pixels again for a sharp screen. The
  // size in pixels, 2160 by 1350, is the page's `Screenshot`'s.
  test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 });

  picture("a result, light and dark, and its mesh", async ({ page }) => {
    await signIn(page);
    const reply = await page.request.post(`/api/projects/examples/${EXAMPLE}/copy`, { data: {} });
    expect(reply.ok(), `a copy of ${EXAMPLE}`).toBe(true);
    const { project } = (await reply.json()) as { project: { id: string } };

    await page.goto(`/app/p/${project.id}`);
    await treeRow(page, "Run 1").click({ timeout: 60_000 });
    await expect(switcherTab(page, "Results")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("region", { name: "Legend", exact: true })).toContainText("Von Mises stress", { timeout: 60_000 });
    await expect(page.locator(".viewer-marker-max")).toHaveText(/^Max [\d.e+-]+ MPa$/, { timeout: 60_000 });
    // The summary, then the run's other groups by their names, as a finished run's panel folds them.
    await page.getByRole("complementary", { name: "Settings" }).getByRole("button", { name: "Reactions and balance", exact: true, expanded: true }).click();
    await writeWebp(page, "results-light");
    await page.getByRole("banner").getByRole("button", { name: "Dark theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await writeWebp(page, "results-dark");
    await page.getByRole("banner").getByRole("button", { name: "Light theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

    await treeRow(page, "Mesh 1").click();
    await expect(page.getByRole("complementary", { name: "Settings" })).toContainText(/elements/);
    await writeWebp(page, "mesh-light");
  });
});

test.describe("the admin guide's picture", () => {
  test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 });

  picture("the dashboard's Overview with the queue paused and a job waiting", async ({ page }) => {
    await signIn(page);
    const pause = async (paused: boolean) => expect((await page.request.put("/api/admin/queue-paused", { data: { paused } })).ok()).toBe(true);
    await pause(true);
    try {
      const created = await page.request.post("/api/jobs", { data: { type: "noop" } });
      expect(created.status()).toBe(201);
      const { job } = (await created.json()) as { job: { id: string } };
      await userMenu(page, "Admin");
      const admin = page.getByRole("region", { name: "Admin" });
      await expect(admin.getByRole("alert").filter({ hasText: "The queue is paused" })).toBeVisible();
      await expect(admin.getByRole("region", { name: "Light lane" }).getByRole("row").filter({ hasText: job.id.slice(0, 8) })).toContainText("Queued");
      await page.mouse.move(2, 2);
      await page.screenshot({ path: ADMIN_PAGE, animations: "disabled" });
    } finally {
      await pause(false);
    }
  });
});
