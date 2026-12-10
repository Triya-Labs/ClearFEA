// SPDX-License-Identifier: AGPL-3.0-or-later
// The pictures of the examples (SPEC 13.4, ADR-173 reading 5, M19.6b, ADR-195): for each example of
// packages/spec/samples/manifest.json that `make e2e`'s stack loaded into the system space, open
// it read-only at /app/s/<id>, where the workbench shows its stored result, apply its saved view
// "Example" from the viewer's Saved views (camera included), and write the 3D viewer, without the panels drawn over it, to `picture.png` beside the
// example's model. The start page's Examples tab shows that file on the example's card.
//
// It writes only when asked, so an ordinary `make e2e` leaves the committed pictures alone:
//
//   CLEARFEA_WRITE_PICTURES=1 CLEARFEA_BUILD_CA=/root/.ccr/ca-bundle.crt infra/e2e.sh pictures
//
// Then look at each picture and commit it. Ids after CLEARFEA_WRITE_PICTURES (comma-separated, such
// as CLEARFEA_WRITE_PICTURES=plate-with-hole) draw only those.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

const SAMPLES = join(import.meta.dirname, "../../../packages/spec/samples");
const manifest = JSON.parse(readFileSync(join(SAMPLES, "manifest.json"), "utf8")) as { examples: { id: string; folder: string }[] };

const asked = process.env.CLEARFEA_WRITE_PICTURES ?? "";
const only = asked === "" || asked === "1" ? null : new Set(asked.split(",").map((id) => id.trim()));
/** The card shows a picture at 8 : 5, the shape of `.home-card-picture`. */
const ASPECT = 8 / 5;

for (const example of manifest.examples) {
  test(`picture of the example ${example.id}`, async ({ page }) => {
    test.skip(asked === "", "Pictures are drawn only with CLEARFEA_WRITE_PICTURES set.");
    test.skip(only !== null && !only.has(example.id), "Not asked for.");
    await page.setViewportSize({ width: 1600, height: 1000 });
    await page.goto(`/app/s/${example.id}`);
    await expect(page.getByRole("banner").getByText("Example, read-only")).toBeVisible();
    const results = page.getByRole("banner").getByRole("tablist", { name: "Workspaces", exact: true }).getByRole("tab", { name: /^Results(,|$)/ });
    await expect(results).toHaveAttribute("aria-selected", "true", { timeout: 60_000 });
    await expect(page.getByRole("region", { name: "Legend", exact: true })).toBeVisible({ timeout: 60_000 });
    // The whole saved view, camera included, from the viewer's Saved views.
    await page.getByRole("button", { name: "Views", exact: true }).click();
    await page.getByRole("region", { name: "Saved views", exact: true }).getByRole("button", { name: "Example", exact: true }).click();
    await page.getByRole("button", { name: "Views", exact: true }).click();
    // Only the drawing: the legend, tools, view cube, labels and hints over it are hidden.
    await page.addStyleTag({ content: ".pane-viewer > :not(.viewer-canvas) { visibility: hidden !important; }" });
    // Let the renderer settle on the saved view.
    await page.waitForTimeout(1500);
    const viewer = page.getByRole("main", { name: "3D viewer" });
    const box = await viewer.boundingBox();
    if (box === null) throw new Error("The 3D viewer is not on the page.");
    const width = Math.floor(Math.min(box.width, box.height * ASPECT));
    const height = Math.floor(width / ASPECT);
    await page.screenshot({
      path: join(SAMPLES, example.folder, "picture.png"),
      clip: { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height },
    });
  });
}
