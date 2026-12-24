// SPDX-License-Identifier: AGPL-3.0-or-later
// E-21 (docs/VERIFICATION.md): loads and a support put in as an engineer does, from the keyboard
// (SPEC 13.7, 13.10; M22.32, ADR-416). The model is E-01's 40 × 20 × 10 mm block (e2e/block.py).
// Every number is typed with the keys alone, into whatever has them after the last Tab, and what
// the server stored is read back: a value that went anywhere else is missing from it.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { newProject, ribbonCommand } from "./home";

const MODEL = process.env.CLEARFEA_E2E_MODEL ?? "";
const OUT = process.env.CLEARFEA_E2E_OUT ?? "e2e-results";

type Axes = Record<"x" | "y" | "z", { value: number; unit: string } | null>;
type Load = Axes & { name: string; point: Axes; force: Axes; moment: Axes };
type Spec = { loads: Load[]; supports: { type: string; faces: number[] }[] };

const force = (x: number, y: number, z: number, unit = "N") => ({ x: { value: x, unit }, y: { value: y, unit }, z: { value: z, unit } });

/** Moves over the model until a face is named under the pointer, clicks there and gives the face's tag. */
async function clickAFace(page: Page): Promise<number> {
  const box = await page.locator(".viewer-canvas canvas").boundingBox();
  if (!box) throw new Error("The viewer has no canvas.");
  const hover = page.locator(".viewer-hover");
  for (let i = 1; i < 24; i++) {
    for (let j = 1; j < 24; j++) {
      const [x, y] = [box.x + (box.width * i) / 24, box.y + (box.height * j) / 24];
      await page.mouse.move(x, y);
      const face = /^Face (\d+),/.exec((await hover.textContent()) ?? "");
      if (face !== null) {
        await page.mouse.click(x, y);
        return Number(face[1]);
      }
    }
  }
  throw new Error("No face was found under the pointer anywhere on the viewer.");
}

test("E-21: a force typed as 200, Tab, 0, Tab, -500, Enter, and what else the keys of a panel do", async ({ page }) => {
  expect(MODEL, "CLEARFEA_E2E_MODEL names the STEP file; run the test with `make e2e`").not.toBe("");
  const settings = page.getByRole("complementary", { name: "Settings" });
  const unsaved = settings.getByRole("region", { name: "Unsaved changes" });
  const saved = async () => {
    await expect(unsaved).toHaveCount(0);
    await expect(page.getByRole("banner").getByRole("status", { name: "All changes saved." })).toBeVisible();
  };
  const tab = (name: string) => page.getByRole("tab", { name, exact: true }).click();
  /** Types values with the keys alone, Tab after each but the last, and ends with Enter. */
  const type = async (...values: string[]) => {
    for (const [k, value] of values.entries()) {
      if (k > 0) await page.keyboard.press("Tab");
      await page.keyboard.type(value);
    }
    await page.keyboard.press("Enter");
    await saved();
  };
  let simulation = "";
  const stored = async () => {
    const reply = await page.request.get(`/api/simulations/${simulation}`);
    return ((await reply.json()) as { simulation: { spec: Spec } }).simulation.spec;
  };

  await test.step("sign in, upload the block and start the setup", async () => {
    await page.goto("/app?sign-in");
    await page.getByLabel("Login").fill("alice");
    await page.getByLabel("Password").fill("alice-local");
    await page.getByRole("button", { name: "Sign in" }).click();
    await newProject(page, "E-21 typed loads");
    const geometry = page.getByRole("region", { name: "Geometry", exact: true });
    await geometry.locator('input[type="file"]').setInputFiles({ name: basename(MODEL), mimeType: "application/step", buffer: readFileSync(MODEL) });
    await expect(geometry.getByText("The file says its length unit is")).toBeVisible({ timeout: 120_000 });
    await geometry.getByRole("button", { name: "Confirm unit" }).click();
    await expect(geometry.getByText("40 × 20 × 10 mm")).toBeVisible();
    const made = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/simulations" && r.ok());
    await page.getByRole("button", { name: "Start setup" }).click();
    simulation = ((await (await made).json()) as { simulation: { id: string } }).simulation.id;
    // The app opens the analysis type in the Model workspace once it has read that answer, so the
    // ribbon's tabs are pressed only after it (M22.40).
    await expect(settings.getByRole("region", { name: "Analysis settings", exact: true })).toBeVisible();
    await page.keyboard.press("Control+2");
  });

  const fields = (group: string | RegExp) => settings.getByRole("group", { name: group }).locator('input[inputmode="decimal"]');

  await test.step("a force: 200, Tab, 0, Tab, -500, Enter", async () => {
    await tab("Loads");
    await (await ribbonCommand(page, "Force")).click();
    await clickAFace(page);
    await fields(/^Force \(/).first().click();
    await type("200", "0", "-500");
    expect((await stored()).loads[0]).toMatchObject(force(200, 0, -500));
    await page.screenshot({ path: `${OUT}/e21-force.png` });
  });

  await test.step("a click on the 0 marks it: -2 kN replaces it, and Alt+Down goes to the unit", async () => {
    const [x, y] = [fields(/^Force \(/).nth(0), fields(/^Force \(/).nth(1)];
    await y.click();
    await type("-2 kN");
    expect((await stored()).loads[0]).toMatchObject(force(200, -2000, -500));
    await x.click();
    await page.keyboard.press("Alt+ArrowDown");
    await expect(settings.getByLabel("x unit")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await saved();
    expect((await stored()).loads[0]?.x).toEqual({ value: 200, unit: "kN" });
    // F1 in the field opens what its ? mark says, and Esc gives the keys back with nothing lost.
    await x.click();
    await page.keyboard.press("F1");
    await expect(page.getByRole("dialog", { name: "Help on x" })).toBeVisible();
    await page.screenshot({ path: `${OUT}/e21-help.png` });
    await page.keyboard.press("Escape");
    await expect(x).toBeFocused();
  });

  await test.step("a remote force: its point, force and moment in one go", async () => {
    await (await ribbonCommand(page, "Remote force and moment")).click();
    await clickAFace(page);
    await fields(/^Reference point/).first().click();
    await type("20", "10", "30", "0", "0", "-150", "1.5", "0", "2");
    const remote = (await stored()).loads[1];
    expect(remote?.point).toEqual(force(20, 10, 30, "mm"));
    expect(remote?.force).toEqual(force(0, 0, -150));
    expect(Object.values(remote?.moment ?? {}).map((component) => component?.value)).toEqual([1.5, 0, 2]);
  });

  await test.step("a fixed support: Enter after the click in the model saves it", async () => {
    await tab("Supports");
    await (await ribbonCommand(page, "Fixed")).click();
    const face = await clickAFace(page);
    await expect(unsaved).toBeVisible();
    await page.keyboard.press("Enter");
    await saved();
    expect((await stored()).supports).toMatchObject([{ type: "fixed", faces: [face] }]);
  });

  await test.step("the notice of a refused value goes once the value is put right", async () => {
    const tree = page.getByRole("navigation", { name: "Simulation tree" });
    const notice = page.getByText("“1,250” in z was not saved.");
    await tree.getByRole("button", { name: /^Force 1,/ }).click();
    await fields(/^Force \(/).nth(2).click();
    await page.keyboard.type("1,250");
    await tree.getByRole("button", { name: /^Supports,/ }).click();
    await expect(notice).toBeVisible();
    await tree.getByRole("button", { name: /^Force 1,/ }).click();
    await fields(/^Force \(/).nth(2).click();
    await type("-1250");
    await expect(notice).toHaveCount(0);
    expect((await stored()).loads[0]?.z).toEqual({ value: -1250, unit: "N" });
  });
});
