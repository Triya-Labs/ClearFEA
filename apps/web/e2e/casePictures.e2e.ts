// SPDX-License-Identifier: AGPL-3.0-or-later
// The pictures of the verification cases (M25.12, ADR-389): for each case of verification/cases and
// verification/acceptance that the server holds in its system space, open it read-only at
// /app/s/<id>, where the workbench shows its stored result, and write the model as the viewer draws
// it, without panels and labels and cut to the model, to `picture.png` beside the case. The start
// page's Verification tab shows that file on the case's card.
//
// It writes only when asked, so an ordinary `make e2e`, whose stack holds V-24 alone, leaves the
// committed pictures alone. It needs a server that holds the cases: with `make dev` running and a
// VERIFY_TOKEN in apps/api/.dev.vars, load them (verification/README.md, "Examples"), then in
// apps/web:
//
//   CLEARFEA_WRITE_CASE_PICTURES=V-58,V-59 CLEARFEA_E2E_URL=http://localhost:5173 pnpm exec playwright test casePictures
//
// CLEARFEA_WRITE_CASE_PICTURES=1 draws every case the server holds. Then look at each picture and
// commit it.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

const VERIFICATION = join(import.meta.dirname, "../../../verification");
const cases = ["cases", "acceptance"].flatMap((root) =>
  readdirSync(join(VERIFICATION, root))
    .map((folder) => join(VERIFICATION, root, folder))
    .filter((folder) => existsSync(join(folder, "case.yaml")))
    .map((folder) => ({ folder, id: /^id:\s*(\S+)/m.exec(readFileSync(join(folder, "case.yaml"), "utf8"))?.[1] ?? "" })),
);

const asked = process.env.CLEARFEA_WRITE_CASE_PICTURES ?? "";
const only = asked === "" || asked === "1" ? null : new Set(asked.split(",").map((id) => id.trim()));
/** A picture's size in pixels, over twice a card's width, at 8 : 5, the shape of `.home-card-picture`. */
const WIDTH = 720;
const HEIGHT = 450;

/**
 * Cases whose result does not show from the direction the workbench opens on: the key of the
 * view to look from first, and how far to drag the model then, in pixels.
 */
const TURNED: Record<string, { key: string; drag: [number, number] }> = {
  // The eighth of a sphere shows its outside alone: from the back, the quarter rings it was cut along.
  "V-56": { key: "Numpad9", drag: [-90, -70] },
};

// Twice the pixels, since a picture is cut to the model.
test.use({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });

/**
 * A screenshot of the viewer cut to the model in it, with a margin around it, as a PNG data URL.
 * The model is what differs from the background, a gradient from top to bottom, read at the left
 * edge of each row.
 */
async function cutToModel({ shot, width, height }: { shot: string; width: number; height: number }): Promise<string> {
  const image = new Image();
  image.src = shot;
  await image.decode();
  const whole = new OffscreenCanvas(image.width, image.height).getContext("2d");
  if (whole === null) throw new Error("No 2D canvas.");
  whole.drawImage(image, 0, 0);
  const { data } = whole.getImageData(0, 0, image.width, image.height);
  let [left, right, top, bottom] = [image.width, 0, image.height, 0];
  for (let y = 0; y < image.height; y++) {
    const row = y * image.width * 4;
    for (let x = 0; x < image.width; x++) {
      const at = row + x * 4;
      const off = [0, 1, 2].reduce((sum, c) => sum + Math.abs((data[at + c] ?? 0) - (data[row + c] ?? 0)), 0);
      if (off < 24) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = y;
    }
  }
  if (right <= left || bottom <= top) throw new Error("No model is drawn.");
  // The smallest 8 : 5 piece that holds the model and a margin of 8 % of the picture on each side.
  const scale = Math.max((right - left) / width, (bottom - top) / height) / 0.84;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const picture = canvas.getContext("2d");
  if (picture === null) throw new Error("No 2D canvas.");
  picture.imageSmoothingQuality = "high";
  const x = (left + right) / 2 - (width * scale) / 2;
  const y = (top + bottom) / 2 - (height * scale) / 2;
  // The background first, over the whole picture: a piece may reach past the viewer's edge.
  picture.drawImage(image, 0, 0, 1, image.height, 0, 0, width, height);
  picture.drawImage(image, x, y, width * scale, height * scale, 0, 0, width, height);
  return canvas.toDataURL("image/png");
}

// Skipped where they are declared, so an ordinary run opens no browser page for them.
const picture = asked === "" ? test.skip : test;
for (const { id, folder } of cases.filter((c) => only === null || only.has(c.id))) {
  picture(`picture of the case ${id}`, async ({ page, request }) => {
    test.skip((await request.get(`/api/visit/${id}/run`)).status() === 404, "The server does not hold this case.");
    await page.goto(`/app/s/${id}`);
    const results = page.getByRole("banner").getByRole("tablist", { name: "Workspaces", exact: true }).getByRole("tab", { name: /^Results(,|$)/ });
    await expect(results).toHaveAttribute("aria-selected", "true", { timeout: 60_000 });
    await expect(page.getByRole("region", { name: "Legend", exact: true })).toBeVisible({ timeout: 60_000 });
    const viewer = page.getByRole("main", { name: "3D viewer" });
    const turned = TURNED[id];
    if (turned !== undefined) {
      await page.keyboard.press(turned.key);
      const box = await viewer.boundingBox();
      if (box === null) throw new Error("The viewer is not on the page.");
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + turned.drag[0], y + turned.drag[1], { steps: 8 });
      await page.mouse.up();
      await page.mouse.move(box.x + 2, box.y + 2);
    }
    // Only the drawing: the panels, the tools and the labels over it are hidden.
    await page.addStyleTag({
      content: "body, .pane-viewer > * { visibility: hidden !important; } .pane-viewer, .viewer-canvas > canvas { visibility: visible !important; }",
    });
    await page.waitForTimeout(1500);
    const shot = await viewer.screenshot();
    const plain = await page.context().newPage();
    const cut = await plain.evaluate(cutToModel, { shot: `data:image/png;base64,${shot.toString("base64")}`, width: WIDTH, height: HEIGHT });
    writeFileSync(join(folder, "picture.png"), Buffer.from(cut.split(",")[1] ?? "", "base64"));
  });
}
