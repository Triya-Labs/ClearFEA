// SPDX-License-Identifier: AGPL-3.0-or-later
// E-06 (docs/VERIFICATION.md): a running job (M8.2). A run long enough to watch shows its stage,
// elapsed time against the estimate and its live log; cancelling it stops the solver, the run
// says it was cancelled and the solver time it used (M18.4), and the Usage page lists the run.
// Then (M8.3) the same simulation runs again with its stop limit set to a quarter of the
// estimate, at or a little over the 30 s floor (33 s with the VPS estimator of M12.6). The limit
// is read from the hint rather than written here, so a refit of the estimator does not break the
// test. Once that run is solving the test holds CalculiX where it is (M20.30, ADR-256), as a
// solver that hangs is, the case the stop limit is for: the run is then still solving at its limit
// however fast the machine is. It is stopped there, says so, and its time counts.
//
// The model is E-01's 40 × 20 × 10 mm block (e2e/block.py), fixed at its x = 40 mm end and
// pressed on its top face, meshed at 1 mm with ten-node elements (about 56,000 nodes) and solved
// with SPOOLES, which takes CalculiX from a quarter of a minute on a recent machine to two minutes
// on the solver host: long enough to watch and cancel before the end. The test signs in as the
// second seeded user, as E-03 and E-04 do, after them.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { newProject, saveWithEnter, unfold, userMenu } from "./home";

const MODEL = process.env.CLEARFEA_E2E_MODEL ?? "";
const OUT = process.env.CLEARFEA_E2E_OUT ?? "e2e-results";
/** The name `make e2e` gives its worker or compute manager: `project` in infra/e2e.sh. */
const STACK = "clearfea-e2e";

type Face = { tag: number; bbox: number[] };

/** The tag of the one face of the newest geometry whose box is the given one, in metres. */
async function faceWithBox(page: Page, lo: number[], hi: number[]): Promise<number> {
  const list = await page.request.get("/api/geometries");
  expect(list.ok()).toBe(true);
  const { geometries } = (await list.json()) as { geometries: { id: string }[] };
  const newest = geometries[0];
  if (!newest) throw new Error("The API lists no geometry.");
  const reply = await page.request.get(`/api/geometries/${newest.id}/topology`);
  expect(reply.ok()).toBe(true);
  const { faces } = (await reply.json()) as { faces: Face[] };
  const close = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) < 1e-6;
  const matches = faces.filter(
    (face) => lo.every((v, i) => close(face.bbox[i], v)) && hi.every((v, i) => close(face.bbox[3 + i], v)),
  );
  expect(matches, `one face with box ${lo} to ${hi}`).toHaveLength(1);
  return (matches[0] as Face).tag;
}

/** Clicks the face in the viewer the way a user does: moves the pointer until the viewer names it. */
async function clickFace(page: Page, tag: number): Promise<void> {
  const canvas = page.locator(".viewer-canvas canvas");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("The viewer has no canvas.");
  const hover = page.locator(".viewer-hover");
  const steps = 24;
  for (let i = 1; i < steps; i++) {
    for (let j = 1; j < steps; j++) {
      const x = box.x + (box.width * i) / steps;
      const y = box.y + (box.height * j) / steps;
      await page.mouse.move(x, y);
      if (((await hover.textContent()) ?? "").startsWith(`Face ${tag},`)) {
        await page.mouse.click(x, y);
        return;
      }
    }
  }
  throw new Error(`Face ${tag} was not found under the pointer anywhere on the viewer.`);
}

/** Sends SIGSTOP to every process named ccx in the container it runs in, and says "held" for each. */
const HOLD = `for p in /proc/[0-9]*; do
  if [ "$(cat "$p/comm" 2>/dev/null)" = ccx ]; then kill -STOP "\${p#/proc/}" && echo held; fi
done`;

/**
 * Holds the solver where it is, as a solver that hangs is (M20.30, ADR-256): CalculiX is sent
 * SIGSTOP in the container of this test stack that runs it, the worker's own or, under the compute
 * manager, the job's. The worker goes on sending heartbeats and the API goes on counting the run's
 * time, so the run reaches its stop limit whatever the machine's speed; the worker then ends the
 * held solver as it ends any other (SIGTERM, and SIGKILL five seconds later). Answers how many
 * solver processes are held; holding one twice does nothing more.
 */
function holdSolver(): number {
  const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] });
  const containers = new Set(
    [`label=com.docker.compose.project=${STACK}`, `label=clearfea.manager.host=${STACK}`].flatMap((label) =>
      docker("ps", "--quiet", "--filter", label).split("\n").filter(Boolean),
    ),
  );
  if (containers.size === 0) {
    throw new Error(`No container of ${STACK} is running: E-06 holds the solver in the worker that \`make e2e\` starts.`);
  }
  let held = 0;
  for (const container of containers) {
    try {
      held += docker("exec", container, "sh", "-c", HOLD).split("\n").filter((line) => line === "held").length;
    } catch {
      // A job's own container may end between the list and the command.
    }
  }
  return held;
}

/** Opens a row of the simulation tree by its label. */
function treeRow(page: Page, label: string): Locator {
  return page.getByRole("navigation", { name: "Simulation tree" }).getByRole("button", { name: new RegExp(`^${label},`) });
}

/** Enter saves the panel's changes (M19.12b); the header then says they are stored. */
async function saved(page: Page): Promise<void> {
  await saveWithEnter(page);
}

/**
 * Signs in as bob and sets up the block for a slow run: material, support, pressure, a 1 mm
 * quadratic mesh and SPOOLES. Answers the Run panel, ready to run.
 */
async function slowRun(page: Page): Promise<Locator> {
  expect(MODEL, "CLEARFEA_E2E_MODEL names the STEP file; run the test with `make e2e`").not.toBe("");

  await test.step("sign in", async () => {
    await page.goto("/app?sign-in");
    await page.getByLabel("Login").fill("bob");
    await page.getByLabel("Password").fill("bob-local");
    await page.getByRole("button", { name: "Sign in" }).click();
    await newProject(page, "E-06 running job");
  });

  await test.step("upload the block and start the setup", async () => {
    const geometry = page.getByRole("region", { name: "Geometry", exact: true });
    await geometry.locator('input[type="file"]').setInputFiles({
      name: basename(MODEL),
      mimeType: "application/step",
      buffer: readFileSync(MODEL),
    });
    await expect(geometry.getByText("The file says its length unit is")).toBeVisible({ timeout: 120_000 });
    await geometry.getByRole("button", { name: "Confirm unit" }).click();
    await expect(geometry.getByText("40 × 20 × 10 mm")).toBeVisible();
    await page.getByRole("button", { name: "Start setup" }).click();
    await expect(treeRow(page, "Materials")).toBeVisible();
  });

  await test.step("material, support and pressure", async () => {
    await treeRow(page, "Materials").click();
    await page.getByRole("button", { name: "Add an empty material" }).click();
    const material = page.getByRole("region", { name: "Material", exact: true });
    await material.getByLabel("Young's modulus", { exact: true }).fill("200");
    await material.getByLabel("Young's modulus unit").selectOption("GPa");
    await material.getByLabel("Poisson's ratio", { exact: true }).fill("0.3");
    await saved(page);

    const end = await faceWithBox(page, [0.04, 0, 0], [0.04, 0.02, 0.01]);
    const top = await faceWithBox(page, [0, 0, 0.01], [0.04, 0.02, 0.01]);
    const selection = page.getByRole("region", { name: "Selected faces", exact: true });
    await clickFace(page, end);
    await expect(selection).toContainText(`1 face selected: ${end}`);
    await treeRow(page, "Supports").click();
    await page.getByRole("button", { name: "Add a fixed support" }).click();
    await saved(page);

    await selection.getByRole("button", { name: "Clear" }).click();
    await clickFace(page, top);
    await expect(selection).toContainText(`1 face selected: ${top}`);
    await treeRow(page, "Loads").click();
    await page.getByRole("button", { name: "Add a pressure", exact: true }).click();
    const pressure = page.getByRole("region", { name: "Pressure", exact: true });
    await pressure.getByLabel("Magnitude", { exact: true }).fill("1");
    await pressure.getByLabel("Magnitude unit").selectOption("MPa");
    await saved(page);
  });

  await test.step("a fine mesh", async () => {
    await treeRow(page, "Mesh 1").click();
    const mesh = page.getByRole("region", { name: "Mesh", exact: true });
    await unfold(mesh, "Advanced");
    await mesh.getByLabel("Global size", { exact: true }).fill("1");
    await mesh.getByLabel("Global size unit").selectOption("mm");
    // A new simulation's Automatic method sweeps the block with hexahedra (M20.10f, ADR-237), a
    // much smaller model: tetrahedra keep the run slow enough to watch.
    await mesh.getByLabel("Method", { exact: true }).selectOption("tetrahedra");
    await saved(page);
    await mesh.getByRole("button", { name: "Generate mesh" }).click();
    await expect(page.getByText(/^Mesh: [\d,]+ elements, [\d,]+ nodes$/)).toBeVisible({ timeout: 180_000 });
  });

  return test.step("SPOOLES, the slowest direct solver", async () => {
    await treeRow(page, "Solver").click();
    const run = page.getByRole("complementary", { name: "Settings" }).getByRole("region", { name: "Run", exact: true });
    await page.getByRole("region", { name: "Solver", exact: true }).getByRole("combobox", { name: "Equation solver" }).selectOption("spooles");
    await saved(page);
    // About a minute since the refit (estimator version 9, M23.3a), said in seconds under 90 s.
    await expect(page.getByRole("region", { name: "Solver", exact: true }).getByRole("region", { name: "Estimate", exact: true })).toContainText(/about [\d.]+ (s|min)/);
    await expect(page.getByRole("region", { name: "Solver", exact: true }).getByRole("button", { name: "Run", exact: true })).toBeEnabled({ timeout: 10_000 });
    return run;
  });
}

test("E-06: a running job shows its progress, can be cancelled, and stops at its limit", async ({ page }) => {
  // Two slow runs after a fine mesh: longer than the default five minutes.
  test.setTimeout(12 * 60_000);
  const run = await slowRun(page);
  const job = run.getByRole("region", { name: "Running job", exact: true });

  await test.step("watch it solve: stage and time against the estimate, live log", async () => {
    await page.getByRole("region", { name: "Solver", exact: true }).getByRole("button", { name: "Run", exact: true }).click();
    await expect(job.getByRole("status", { name: "Run stage" })).toHaveText("Solver: solving…", { timeout: 120_000 });
    await expect(job.getByTestId("run-elapsed")).toHaveText(/^\d+:\d\d of about [\d.]+ (s|min) estimated$/);
    // The clock runs on between the API's answers.
    const first = await job.getByTestId("run-elapsed").textContent();
    await expect(job.getByTestId("run-elapsed")).not.toHaveText(first ?? "", { timeout: 5_000 });
    await expect(run.locator(".run-log pre")).toContainText("CalculiX", { timeout: 60_000 });
    await expect(run.getByRole("heading", { name: "Run 1" })).toBeVisible();
    await page.screenshot({ path: `${OUT}/e06-running.png` });
  });

  await test.step("cancel it", async () => {
    await job.getByRole("button", { name: "Cancel the run" }).click();
    await expect(job.getByRole("status", { name: "Run stage" })).toHaveText(/^Cancelling/);
    await expect(job.getByRole("button", { name: "Cancel the run" })).toBeDisabled();
    await page.screenshot({ path: `${OUT}/e06-cancelling.png` });
    // The worker hears at its next heartbeat (every 5 s) and stops the solver.
    await expect(job).toBeHidden({ timeout: 60_000 });
    await expect(treeRow(page, "Run 1")).toHaveAttribute(
      "title",
      /^You cancelled the run after [\d a-z]+\. The time it used counts as solver time used\. Run it again for results\.$/,
    );
    const record = run.getByLabel("Run record");
    await expect(record.getByTestId("run-solve-time")).toHaveText(/^[\d,]+ s$/);
    // The deck and the log so far are kept with the cancelled run.
    await expect(record.getByRole("link", { name: "View solver.log" })).toBeVisible();
    await page.screenshot({ path: `${OUT}/e06-cancelled.png` });
  });

  await test.step("the Usage page lists the cancelled run's solver time", async () => {
    await userMenu(page, "Usage");
    const table = page.getByRole("region", { name: "Usage" }).getByRole("table", { name: "Runs and meshes" });
    await expect(table.getByRole("row", { name: /Run of “.*\(cancelled\)/ }).first()).toBeVisible();
    await page.screenshot({ path: `${OUT}/e06-usage.png` });
    await page.getByRole("region", { name: "Usage" }).getByRole("button", { name: "Close" }).click();
  });

  let stopSeconds = 0;
  await test.step("run again with the stop limit at a quarter of the estimate", async () => {
    await treeRow(page, "Solver").click();
    // The stop limit is a row of the Solver panel since M25.6; its words are behind its ? mark.
    const control = page.getByRole("region", { name: "Solver", exact: true });
    const limit = control.getByRole("spinbutton", { name: "Stop limit" });
    await expect(limit).toHaveValue("3");
    await limit.fill("0.25");
    const hint = control.getByTestId("stop-limit-hint");
    await expect(hint).toHaveText(
      /^The run is stopped if it is still solving after \d+ s, and the time it used counts as solver time used\.$/,
    );
    stopSeconds = Number((await hint.textContent())?.match(/after (\d+) s/)?.[1]);
    // At the floor or a quarter of the estimate.
    expect(stopSeconds).toBeGreaterThanOrEqual(30);
    expect(stopSeconds).toBeLessThanOrEqual(45);
    await page.screenshot({ path: `${OUT}/e06-stop-limit.png` });
    await page.getByRole("region", { name: "Solver", exact: true }).getByRole("button", { name: "Run again" }).click();
    await expect(run.getByRole("heading", { name: "Run 2" })).toBeVisible();
    await expect(job.getByRole("status", { name: "Run stage" })).toHaveText("Solver: solving…", { timeout: 120_000 });
    await expect(job.getByTestId("run-stop-limit")).toHaveText(`${stopSeconds} s (0.25 × the estimate)`);
    await page.screenshot({ path: `${OUT}/e06-running-limit.png` });
  });

  await test.step("hold the solver, as one that hangs", async () => {
    // The stage is shown a moment before CalculiX starts, so ask until there is one to hold. On a
    // machine fast enough to finish the solve before this, there is none and the test says so.
    await expect
      .poll(holdSolver, { message: "CalculiX is held while the run is still solving", timeout: 15_000 })
      .toBeGreaterThan(0);
    await expect(job.getByRole("status", { name: "Run stage" })).toHaveText("Solver: solving…");
  });

  await test.step("the run is stopped at its limit and its time counts", async () => {
    // The worker hears at its next heartbeat, within 5 s of the limit.
    await expect(job).toBeHidden({ timeout: 180_000 });
    await expect(treeRow(page, "Run 2")).toHaveAttribute(
      "title",
      new RegExp(
        `^The run reached its stop limit of ${stopSeconds} s \\(0\\.25 × the estimated time\\) and was stopped after [\\d a-z]+\\. The time it used counts as solver time used\\. If it needs longer, raise the stop limit and run it again; a coarser mesh or a faster solver also shortens it\\.$`,
      ),
    );
    const record = run.getByLabel("Run record");
    await expect(record).toContainText(new RegExp(`Stop limit\\s*${stopSeconds} s \\(0\\.25 × the estimated time\\)`));
    await expect(record.getByTestId("run-solve-time")).toHaveText(/^[\d,]+ s$/);
    await expect(record.getByRole("link", { name: "View solver.log" })).toBeVisible();
    await page.screenshot({ path: `${OUT}/e06-stopped.png` });
    await userMenu(page, "Usage");
    const table = page.getByRole("region", { name: "Usage" }).getByRole("table", { name: "Runs and meshes" });
    await expect(table.getByRole("row", { name: /Run of “.*\(stopped at its limit\)/ }).first()).toBeVisible();
  });
});
