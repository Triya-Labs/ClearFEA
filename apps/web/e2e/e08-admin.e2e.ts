// SPDX-License-Identifier: AGPL-3.0-or-later
// E-08 (docs/VERIFICATION.md): sign-in and the admin page of a live site (M10.3, ADR-097). The
// stack signs in locally; the live site's sign-in screen is shown by answering
// /api/capabilities as a site with Google and GitHub configured does (M19.8), and its refusal by
// the address the provider's callback returns to. Alice, the admin here, invites an address on Users, sees it listed and removes it,
// and on Settings (M13.3) switches the large machine size on and off (M10.6) and sets the monthly
// hours limit; on the dashboard (M13.2) she pauses the queue, sees a job wait in the light lane,
// cancels it from Jobs and runs, resumes the queue and reads both and the setting she changed in
// the event log, then reads the month on Month (M13.3, M18.4) and downloads the jobs as CSV and every
// table as one Excel workbook on Export (M13.4), then raises the disk alert of a solver host that
// checks in from its setting on Settings and clears it again (M13.5); bob sees no Admin and the admin routes
// answer him as unknown addresses. Real Google sign-in is checked on the live site, with the
// maintainer's OAuth client. Since M19.9 (ADR-186) alice is the admin by her role, made at her first
// sign-in by ADMIN_EMAIL; inviting, removing and cancelling each ask for a reason, which she types,
// and the event log shows it. Since M19.13b (ADR-191) she reclassifies a mesh of hers that failed
// through its setup (after a finer one is refused at its estimate and queues no job, M23.3b,
// ADR-381), sees how each user signs in and their storage, grants bob solver time with a
// reason, reads the active users today on the Overview, and reads the reclassify and the grant in
// the event log. Since M24.13 (ADR-299) she sets bob's account to be deleted in his place, with his
// address typed again and a reason, sees it on his row, takes it back with a reason, and reads
// both in the event log; meanwhile bob, signing in, is told under the title bar that an admin set
// his account to be deleted and how to keep it, and is told nothing once it is taken back (M24.14).
// The solver host the alert step checks in is taken out of the stack's database when the step
// ends, as a server that drops a host does (docs/DEPLOYMENT.md 4.6): since M23.1a (ADR-321
// reading 5, ADR-325) a server refuses new jobs while every host it has heard from is silent, and
// the stack's worker container never checks in, so the jobs of E-09 onwards would be refused.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { userMenu } from "./home";

const OUT = process.env.CLEARFEA_E2E_OUT ?? "e2e-results";
const MODEL = process.env.CLEARFEA_E2E_MODEL ?? "";

/** Takes a solver host out of the stack's database (infra/e2e.sh names its folder), as
 * docs/DEPLOYMENT.md 4.6 drops a host for good, so the server is again one no host has checked in
 * to and refuses no job for a silent host. */
function dropHost(name: string): void {
  const state = process.env.CLEARFEA_E2E_STATE;
  if (!state) throw new Error("CLEARFEA_E2E_STATE is not set: run the browser tests with infra/e2e.sh (make e2e).");
  execFileSync(
    "pnpm",
    ["--silent", "--filter", "@clearfea/api", "exec", "wrangler", "d1", "execute", "DB", "--local", "--persist-to", state, "--command", `DELETE FROM hosts WHERE name = '${name}'`],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
}

async function signIn(page: Page, login: string, password: string): Promise<void> {
  await page.goto("/app?sign-in");
  await page.getByLabel("Login").fill(login);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("E-08: the live sign-in screen, a refused address, and the admin page", async ({ page, browser }) => {
  await test.step("the live site offers a button for each provider configured, and no password", async () => {
    // The server's own answer with the providers a live site lists in place of "local".
    await page.route("/api/capabilities", async (route) => {
      const answer = await route.fetch();
      const body = (await answer.json()) as { signIn: { providers: string[] } };
      await route.fulfill({ response: answer, json: { ...body, signIn: { ...body.signIn, providers: ["google", "github"] } } });
    });
    await page.goto("/app?sign-in");
    await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign in with GitHub" })).toBeVisible();
    await expect(page.getByLabel("Password")).toHaveCount(0);
    // The open default's access, the allowlist, words the screen (M22.1a, ADR-323 reading 1).
    await expect(page.getByText("Sign in with the Google or GitHub account whose address is on this site's list.")).toBeVisible();
    await page.screenshot({ path: `${OUT}/e08-google-sign-in.png` });
  });

  await test.step("an address that is not on the server's list is told so, and the code leaves the address bar", async () => {
    await page.goto("/app?error=NOT_INVITED&error_description=x");
    await expect(page.getByRole("alert")).toContainText("This Google account's address is not on this site's list of people who may sign in");
    await expect(page).toHaveURL(/\/app$/);
    await page.goto("/app?via=github&error=NOT_INVITED&error_description=x");
    await expect(page.getByRole("alert")).toContainText("This GitHub account's address is not on this site's list of people who may sign in");
    await expect(page).toHaveURL(/\/app$/);
    await page.screenshot({ path: `${OUT}/e08-not-invited.png` });
    await page.unroute("/api/capabilities");
  });

  await test.step("alice, the admin, invites an address and removes it", async () => {
    await signIn(page, "alice", "alice-local");
    await userMenu(page, "Admin");
    const admin = page.getByRole("region", { name: "Admin" });
    await expect(admin.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
    await admin.getByRole("tab", { name: "Users" }).click();
    await expect(admin.getByText("alice@clearfea.test")).toHaveCount(2);
    await expect(admin.getByRole("table", { name: "Users" }).getByRole("row").filter({ hasText: "Alice (test user)" })).toContainText("Admin");
    await admin.getByLabel("Email address").fill("  Colleague.One@Example.com ");
    await expect(admin.getByRole("button", { name: "Add" })).toBeDisabled();
    await admin.getByLabel("Reason", { exact: true }).fill("Joins the pilot.");
    await admin.getByRole("button", { name: "Add" }).click();
    await expect(admin.getByText("colleague.one@example.com")).toBeVisible();
    await admin.getByLabel("Email address").fill("colleague.two@example.com");
    await admin.getByLabel("Reason", { exact: true }).fill("Joins the pilot too.");
    await admin.getByRole("button", { name: "Add" }).click();
    await expect(admin.getByText("colleague.two@example.com")).toBeVisible();
    await expect(admin.getByRole("table", { name: "Users" }).getByText("Bob (test user)")).toBeVisible();
    await expect(admin.getByText("Machine time, jobs and failed jobs count this calendar month (UTC).", { exact: false })).toBeVisible();
    await page.screenshot({ path: `${OUT}/e08-admin.png` });

    // Settings (M13.3): every setting in its group; the machine sizes and solver machines below them.
    // Free storage starts at 2 GiB since migration 0041 (ADR-164, ADR-168).
    await admin.getByRole("tab", { name: "Settings" }).click();
    await expect(admin.getByRole("region", { name: "Storage" }).getByLabel("Storage per user", { exact: true })).toHaveValue("2");
    await page.screenshot({ path: `${OUT}/e08-dashboard-settings.png` });

    // The cloud size list (M10.6): standard (medium) always on, large switched on and off again.
    const sizes = admin.getByRole("region", { name: "Machine sizes" });
    await expect(sizes.getByRole("checkbox", { name: "medium" })).toBeChecked();
    await expect(sizes.getByRole("checkbox", { name: "medium" })).toBeDisabled();
    await expect(sizes.getByText("Default, always on")).toBeVisible();
    const large = sizes.getByRole("checkbox", { name: "large" });
    await expect(large).not.toBeChecked();
    await large.click(); // the box follows the API's answer, so not check(), which wants it at once
    await expect(large).toBeChecked();
    await sizes.screenshot({ path: `${OUT}/e08-machine-sizes.png` });
    await large.click();
    await expect(large).not.toBeChecked();

    // Solver machines (M10.7): locally nothing is started; the monthly limit is set and restored.
    const machines = admin.getByRole("region", { name: "Solver machines" });
    await expect(machines.getByText("Jobs here run on the local worker")).toBeVisible();
    await expect(machines.getByText("No machine started yet.")).toBeVisible();
    const cloud = admin.getByRole("region", { name: "Cloud machines" });
    const limit = cloud.getByLabel("Monthly limit of machine hours", { exact: true });
    await expect(limit).toHaveValue("60");
    await limit.fill("1000");
    await cloud.getByRole("button", { name: "Save Monthly limit of machine hours" }).click();
    await expect(cloud.getByRole("alert")).toContainText("from 0 h to 744 h. Nothing was changed.");
    await limit.fill("45");
    await cloud.getByRole("button", { name: "Save Monthly limit of machine hours" }).click();
    await expect(machines.getByText("of 45 h used this month")).toBeVisible();
    await expect(cloud.getByRole("alert")).toHaveCount(0);
    await machines.screenshot({ path: `${OUT}/e08-solver-machines.png` });
    await limit.fill("60");
    await cloud.getByRole("button", { name: "Save Monthly limit of machine hours" }).click();
    await expect(machines.getByText("of 60 h used this month")).toBeVisible();

    await admin.getByRole("tab", { name: "Users" }).click();
    for (const address of ["colleague.one@example.com", "colleague.two@example.com"]) {
      await admin.getByRole("button", { name: `Remove ${address}` }).click();
      await expect(admin.getByRole("button", { name: "Yes, remove" })).toBeDisabled();
      await admin.getByLabel(`Reason for removing ${address}`).fill("The pilot ended.");
      await admin.getByRole("button", { name: "Yes, remove" }).click();
      await expect(admin.getByText(address)).toHaveCount(0);
    }
    await expect(admin.getByText("Nobody else is invited yet.")).toBeVisible();
  });

  await test.step("the dashboard: a paused queue, a waiting job cancelled, and the event log (M13.2)", async () => {
    const admin = page.getByRole("region", { name: "Admin" });
    await admin.getByRole("tab", { name: "Overview" }).click();
    const queue = admin.getByRole("region", { name: "Queue" });
    await expect(queue.getByTestId("queue-state")).toContainText("Running");
    await queue.getByLabel("Reason (optional)").fill("Restarting the host.");
    await queue.getByRole("button", { name: "Pause the queue" }).click();
    await expect(queue.getByTestId("queue-state")).toContainText("Paused");
    await expect(admin.getByRole("alert").filter({ hasText: "The queue is paused" })).toBeVisible();

    // While paused a new job queues and waits; the Overview checks again by itself.
    const created = await page.request.post("/api/jobs", { data: { type: "noop" } });
    expect(created.status()).toBe(201);
    const jobId = ((await created.json()) as { job: { id: string } }).job.id;
    const light = admin.getByRole("region", { name: "Light lane" });
    const row = light.getByRole("row").filter({ hasText: jobId.slice(0, 8) });
    await expect(row).toContainText("Queued");
    await expect(row).toContainText("in the queue");
    await page.screenshot({ path: `${OUT}/e08-dashboard-overview.png` });

    await admin.getByRole("tab", { name: "Jobs and runs" }).click();
    await admin.getByRole("button", { name: `Details of job ${jobId}` }).click();
    const details = admin.getByRole("region", { name: "Job details" });
    await expect(details.getByTestId("job-status")).toContainText("Queued");
    await expect(details.getByText("No worker has taken it yet.")).toBeVisible();
    await details.getByRole("button", { name: "Cancel job" }).click();
    await expect(details.getByRole("button", { name: "Yes, cancel it" })).toBeDisabled();
    await details.getByLabel("Reason").fill("Queued while the host restarts.");
    await details.getByRole("button", { name: "Yes, cancel it" }).click();
    await expect(details.getByTestId("job-status")).toHaveText("Failed");
    await expect(details.getByText("stopped by the ClearFEA administrator")).toBeVisible();
    await page.screenshot({ path: `${OUT}/e08-dashboard-jobs.png` });

    await admin.getByRole("tab", { name: "Overview" }).click();
    await queue.getByRole("button", { name: "Resume the queue" }).click();
    await expect(queue.getByTestId("queue-state")).toContainText("Running");
    await expect(admin.getByRole("alert").filter({ hasText: "The queue is paused" })).toHaveCount(0);

    await admin.getByRole("tab", { name: "Events" }).click();
    const events = admin.getByRole("table", { name: "Events" });
    await expect(events.getByText("Resumed the queue.")).toBeVisible();
    await expect(events.getByText("Cancelled a no-op job (queued, try 1); no solver time is counted.")).toBeVisible();
    await expect(events.getByText("Reason: Queued while the host restarts.")).toBeVisible();
    await expect(events.getByText("Paused the queue: no job starts until it is resumed.")).toBeVisible();
    await expect(events.getByText("Reason: Restarting the host.")).toBeVisible();
    await admin.getByLabel("Kind").selectOption("admin_action");
    await expect(events.getByText("Invited colleague.one@example.com.")).toBeVisible();
    await expect(events.getByText("Reason: Joins the pilot.", { exact: true })).toBeVisible();
    await expect(events.getByText("Reason: The pilot ended.")).toHaveCount(2);
    await expect(events.getByText(/alice@clearfea\.test became the first admin/)).toBeVisible();
    await expect(events.getByText('Changed "Monthly limit of machine hours" from 60 h to 45 h.')).toBeVisible();
    await page.screenshot({ path: `${OUT}/e08-dashboard-events.png` });

    // Month (M13.3, M18.4): this month's use beside the solver host's and Cloudflare's monthly
    // hosting; alice's cancelled job counts in it.
    await admin.getByRole("tab", { name: "Month" }).click();
    await expect(admin.getByTestId("costs-fixed")).toHaveText("$22.00 a month");
    await expect(admin.getByRole("table", { name: "Month by user" }).getByText("alice@clearfea.test")).toBeVisible();
    await expect(admin.getByRole("table", { name: "Month by job type" }).getByText("No-op")).toBeVisible();
    await page.screenshot({ path: `${OUT}/e08-dashboard-month.png` });

    // Export (M13.4): the jobs of this month so far as CSV hold the cancelled job, and every table
    // comes as one Excel workbook.
    await admin.getByRole("tab", { name: "Export" }).click();
    const today = new Date().toISOString().slice(0, 10);
    await expect(admin.getByLabel("To (UTC)")).toHaveValue(today);
    const [csv] = await Promise.all([
      page.waitForEvent("download"),
      admin.getByRole("button", { name: "CSV of Jobs" }).click(),
    ]);
    expect(csv.suggestedFilename()).toBe(`clearfea-jobs-${today.slice(0, 7)}-01-to-${today}.csv`);
    await csv.saveAs(`${OUT}/e08-${csv.suggestedFilename()}`);
    const jobsCsv = await readFile(`${OUT}/e08-${csv.suggestedFilename()}`, "utf8");
    const cancelled = jobsCsv.split("\r\n").find((line) => line.startsWith(`${jobId},`));
    expect(cancelled).toContain(",noop,light,failed,");
    expect(cancelled).toContain("cancelled_by_admin");
    await expect(admin.getByRole("status")).toContainText(`Saved ${csv.suggestedFilename()}.`);
    const [workbook] = await Promise.all([
      page.waitForEvent("download"),
      admin.getByRole("button", { name: "Every table in one Excel workbook" }).click(),
    ]);
    expect(workbook.suggestedFilename()).toBe(`clearfea-all-${today.slice(0, 7)}-01-to-${today}.xlsx`);
    await workbook.saveAs(`${OUT}/e08-${workbook.suggestedFilename()}`);
    const xlsx = await readFile(`${OUT}/e08-${workbook.suggestedFilename()}`);
    expect(xlsx.subarray(0, 2).toString("latin1")).toBe("PK");
    expect(xlsx.includes("xl/worksheets/sheet9.xml")).toBe(true);
    // A range that ends before it starts is refused with what to do.
    await admin.getByLabel("From (UTC)").fill("2026-12-31");
    await admin.getByLabel("To (UTC)").fill("2026-01-01");
    await admin.getByRole("button", { name: "Excel of Events" }).click();
    await expect(admin.getByRole("alert")).toHaveText("The range ends before it starts. Choose a later end day.");
    await admin.getByLabel("From (UTC)").fill(`${today.slice(0, 7)}-01`);
    await admin.getByLabel("To (UTC)").fill(today);
    await expect(admin.getByRole("alert")).toHaveCount(0);
    await page.screenshot({ path: `${OUT}/e08-dashboard-export.png` });
  });

  await test.step("a failed mesh reclassified, and solver time granted, both read in the events (M19.13b)", async () => {
    // A real failure of the user's setup: alice's block meshed at 0.25 mm, which the worker refuses
    // as too many elements (class user, cause mesh_too_large), counting the time it took. The size
    // lies between two limits: the job counts about 3,100,000 elements, over the 2,000,000 it meshes,
    // while the low end of the estimate's range needs under 4 GB, so the server queues it.
    expect(MODEL, "CLEARFEA_E2E_MODEL names the STEP file; run the test with `make e2e`").not.toBe("");
    const wait = async <T>(path: string, done: (body: T) => boolean): Promise<T> => {
      let body: T | undefined;
      await expect(async () => {
        const reply = await page.request.get(path);
        expect(reply.ok()).toBe(true);
        body = (await reply.json()) as T;
        expect(done(body)).toBe(true);
      }).toPass({ timeout: 180_000, intervals: [1000] });
      return body as T;
    };
    type Geometry = { geometry: { id: string; status: string } };
    const uploaded = await page.request.post(`/api/geometries?name=${basename(MODEL)}`, {
      headers: { "Content-Type": "application/octet-stream" },
      data: readFileSync(MODEL),
    });
    expect(uploaded.status()).toBe(201);
    const geometryId = ((await uploaded.json()) as Geometry).geometry.id;
    let geometry = await wait<Geometry>(`/api/geometries/${geometryId}`, (b) => b.geometry.status !== "importing");
    if (geometry.geometry.status !== "ready") {
      expect((await page.request.post(`/api/geometries/${geometryId}/unit`, { data: { unit: "mm" } })).ok()).toBe(true);
      geometry = await wait<Geometry>(`/api/geometries/${geometryId}`, (b) => b.geometry.status !== "importing");
    }
    expect(geometry.geometry.status).toBe("ready");
    const made = await page.request.post("/api/simulations", { data: { geometryId, name: "E-08 too fine a mesh" } });
    expect(made.status()).toBe(201);
    const simulation = ((await made.json()) as { simulation: { id: string; spec: { mesh: Record<string, unknown> } } }).simulation;
    const meshAt = async (millimetres: number) => {
      const spec = { ...simulation.spec, mesh: { ...simulation.spec.mesh, size: { value: millimetres, unit: "mm" } } };
      expect((await page.request.put(`/api/simulations/${simulation.id}/spec`, { data: spec })).ok()).toBe(true);
      return page.request.post(`/api/simulations/${simulation.id}/mesh`);
    };
    // At 0.01 mm even the low end of the range needs more memory than any machine here has: the
    // server refuses the mesh at its estimate, and no job is queued (M23.3b, ADR-381).
    const refused = await meshAt(0.01);
    expect(refused.status()).toBe(409);
    expect(((await refused.json()) as { error: string }).error).toMatch(/^The mesh would have at least about .* so it is not started\./);
    const none = await page.request.get(`/api/simulations/${simulation.id}/mesh`);
    expect(((await none.json()) as { mesh: unknown }).mesh).toBeNull();

    const queued = await meshAt(0.25);
    expect(queued.status(), await queued.text()).toBe(201);
    const failed = await wait<{ mesh: { id: string; status: string; problem: string | null } | null }>(
      `/api/simulations/${simulation.id}/mesh`,
      (b) => b.mesh !== null && b.mesh.status !== "meshing",
    );
    expect(failed.mesh?.status).toBe("failed");
    expect(failed.mesh?.problem).toContain("elements, more than");

    const admin = page.getByRole("region", { name: "Admin" });
    await admin.getByRole("tab", { name: "Jobs and runs" }).click();
    await admin.getByLabel("Status").selectOption("failed");
    await admin.getByLabel("Type").selectOption("mesh");
    // The mesh's job, found by its target among the dashboard's failed mesh jobs.
    const listed = await page.request.get("/api/admin/jobs?status=failed&type=mesh");
    const meshJob = ((await listed.json()) as { jobs: { id: string; targetId: string | null }[] }).jobs.find(
      (job) => job.targetId === failed.mesh?.id,
    );
    expect(meshJob, "the failed mesh's job").toBeDefined();
    await admin.getByRole("button", { name: `Details of job ${meshJob?.id}` }).click();
    const details = admin.getByRole("region", { name: "Job details" });
    await expect(details.getByTestId("job-status")).toHaveText("Failed");
    await details.getByRole("button", { name: "Reclassify as a fault in ClearFEA" }).click();
    await expect(details.getByRole("button", { name: "Yes, reclassify it" })).toBeDisabled();
    await details.getByLabel("Reason").fill("The element estimate was wrong for this block.");
    await details.getByRole("button", { name: "Yes, reclassify it" }).click();
    await expect(details.getByTestId("job-reclassified")).toContainText("Reason: The element estimate was wrong for this block.");
    await expect(details.getByRole("button", { name: "Reclassify as a fault in ClearFEA" })).toHaveCount(0);
    await page.screenshot({ path: `${OUT}/e08-dashboard-reclassified.png` });

    // Users: how each signs in, storage measured from the files, and a grant of time to bob.
    await admin.getByRole("tab", { name: "Users" }).click();
    const users = admin.getByRole("table", { name: "Users" });
    const bobRow = users.getByRole("row").filter({ hasText: "Bob (test user)" });
    await expect(bobRow).toContainText("Password");
    await expect(admin.getByTestId("storage-note")).toContainText("Storage was measured from each user's files at");
    await expect(users.getByRole("row").filter({ hasText: "Alice (test user)" })).not.toContainText("…");
    await bobRow.getByRole("button", { name: "Grant time to Bob (test user)" }).click();
    const grant = admin.getByRole("form", { name: "Grant time to Bob (test user)" });
    await grant.getByLabel("Solver time to give (min)").fill("30");
    await expect(grant.getByRole("button", { name: "Yes, grant" })).toBeDisabled();
    await grant.getByLabel("Reason for the grant to Bob (test user)").fill("Pilot extension.");
    await page.screenshot({ path: `${OUT}/e08-dashboard-grant.png` });
    await grant.getByRole("button", { name: "Yes, grant" }).click();
    await expect(admin.getByRole("status")).toHaveText("Gave bob@clearfea.test 30 min of solver time. The event log keeps the reason.");
    await expect(grant).toHaveCount(0);
    await page.screenshot({ path: `${OUT}/e08-dashboard-granted.png` });

    // An account's deletion asked for in bob's place, as for a person who cannot sign in, then taken
    // back, so that bob stays for the tests after this one (M24.13, ADR-299).
    await expect(users.getByRole("row").filter({ hasText: "Alice (test user)" }).getByRole("button", { name: /^Delete / })).toHaveCount(0);
    await bobRow.getByRole("button", { name: "Delete Bob (test user)'s account" }).click();
    const deletion = admin.getByRole("form", { name: "Delete Bob (test user)'s account" });
    await deletion.getByLabel(/To confirm, type bob@clearfea\.test/).fill("bob@clearfea.test");
    await expect(deletion.getByRole("button", { name: "Yes, delete in 30 days" })).toBeDisabled();
    await deletion.getByLabel("Reason for deleting Bob (test user)'s account").fill("Written request, checked by reply.");
    await page.screenshot({ path: `${OUT}/e08-dashboard-deletion.png` });
    await deletion.getByRole("button", { name: "Yes, delete in 30 days" }).click();
    await expect(admin.getByRole("status")).toContainText("Set the account of bob@clearfea.test to be deleted in 30 days");
    await expect(bobRow).toContainText(/To be deleted after .* UTC, asked for by an admin/);
    await page.screenshot({ path: `${OUT}/e08-dashboard-deletion-set.png` });

    // Bob is told at sign-in, under the title bar, who asked and how to keep his account (M24.14).
    const bobsContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const bob = await bobsContext.newPage();
    await signIn(bob, "bob", "bob-local");
    const notice = bob.getByRole("status", { name: "Account set to be deleted" });
    await expect(notice).toHaveText(
      /^The site's administrator set your account to be deleted after \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC\. You can read your work but not change it\. To keep your account, cancel the deletion on your Profile page\.$/,
    );
    await bob.screenshot({ path: `${OUT}/e08-deletion-notice.png` });
    await notice.getByRole("button", { name: "Profile page" }).click();
    await expect(bob.getByRole("region", { name: "Profile" }).getByText(/the site's administrator asked, in your place, on/)).toBeVisible();

    await bobRow.getByRole("button", { name: "Cancel the deletion of Bob (test user)'s account" }).click();
    const cancelling = admin.getByRole("form", { name: "Cancel the deletion of Bob (test user)'s account" });
    await cancelling.getByLabel("Reason for cancelling the deletion of Bob (test user)'s account").fill("Asked for the wrong account.");
    await cancelling.getByRole("button", { name: "Yes, cancel the deletion" }).click();
    await expect(admin.getByRole("status")).toHaveText("Cancelled the deletion of the account of bob@clearfea.test. The account stays as it was.");
    await expect(bobRow.getByRole("button", { name: "Delete Bob (test user)'s account" })).toBeVisible();
    // Bob's next page has no line under the title bar.
    await bob.reload();
    await expect(bob.getByRole("banner").getByRole("button", { name: "User menu" })).toBeVisible();
    await expect(bob.getByRole("status", { name: "Account set to be deleted" })).toHaveCount(0);
    await bobsContext.close();

    // Overview: alice and bob signed in today.
    await admin.getByRole("tab", { name: "Overview" }).click();
    await expect(admin.getByTestId("active-today")).toHaveText(/^[1-9]\d* active users? today$/);

    await admin.getByRole("tab", { name: "Events" }).click();
    await admin.getByLabel("Kind").selectOption("admin_action");
    const events = admin.getByRole("table", { name: "Events" });
    await expect(events.getByText(/^Reclassified the failure of a mesh job as a fault in ClearFEA; \d+ s of solver time returned to its owner\.$/)).toBeVisible();
    await expect(events.getByText("Reason: The element estimate was wrong for this block.")).toBeVisible();
    await expect(events.getByText("Gave bob@clearfea.test 30 min of solver time.")).toBeVisible();
    await expect(events.getByText("Reason: Pilot extension.")).toBeVisible();
    await expect(events.getByText(/^Set the account of bob@clearfea\.test to be deleted after .* UTC, in the user's place\.$/)).toBeVisible();
    await expect(events.getByText("Reason: Written request, checked by reply.")).toBeVisible();
    await expect(events.getByText("Cancelled the deletion of the account of bob@clearfea.test, which an admin had asked for.")).toBeVisible();
    await expect(events.getByText("Reason: Asked for the wrong account.")).toBeVisible();
    await page.screenshot({ path: `${OUT}/e08-dashboard-events-grant.png` });
  });

  await test.step("an alert on the Overview, raised and cleared from its setting (M13.5)", async () => {
    // A solver host checks in with its disk, as the compute manager does every 30 s, with the
    // worker token infra/stack.sh gives the worker; the API is the one infra/e2e.sh starts.
    const devVars = readFileSync(new URL("../../api/.dev.vars", import.meta.url), "utf8");
    const token = devVars.match(/^WORKER_TOKEN=(.*)$/m)?.[1] ?? "";
    const checkIn = await page.request.post(`http://127.0.0.1:${process.env.E2E_API_PORT ?? "8789"}/internal/hosts/check-in`, {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        host: "e2e-vps",
        load: {
          load1: 0.5,
          load5: 0.5,
          load15: 0.5,
          memoryTotalBytes: 24 * 2 ** 30,
          memoryAvailableBytes: 20 * 2 ** 30,
          diskTotalBytes: 300 * 2 ** 30,
          diskFreeBytes: 250 * 2 ** 30,
          containers: 0,
        },
      },
    });
    expect(checkIn.status()).toBe(200);
    try {
      const admin = page.getByRole("region", { name: "Admin" });
      await admin.getByRole("tab", { name: "Settings" }).click();
      const alerts = admin.getByRole("region", { name: "Alerts" });
      const disk = alerts.getByLabel("Disk low below", { exact: true });
      await expect(disk).toHaveValue("30");
      await expect(alerts.getByLabel("Platform failures that alert", { exact: true })).toHaveValue("3");
      // The development build loads the tab twice (StrictMode), and a late second answer puts the
      // stored value back over what was typed, so type and save again until the value holds.
      const saveDisk = (value: string) =>
        expect(async () => {
          await disk.fill(value);
          await alerts.getByRole("button", { name: "Save Disk low below" }).click();
          await expect(disk).toHaveValue(value, { timeout: 2000 });
        }).toPass({ timeout: 15000 });
      await saveDisk("10240");
      await expect(alerts.getByRole("alert")).toHaveCount(0);

      await admin.getByRole("tab", { name: "Overview" }).click();
      const low = admin.getByRole("alert").filter({ hasText: "on its scratch disk, below the 10240.0 GiB alert" });
      await expect(low).toBeVisible();
      await page.screenshot({ path: `${OUT}/e08-dashboard-alerts.png` });

      await admin.getByRole("tab", { name: "Settings" }).click();
      await saveDisk("30");
      await admin.getByRole("tab", { name: "Overview" }).click();
      await expect(admin.getByRole("alert").filter({ hasText: "on its scratch disk" })).toHaveCount(0);

      await admin.getByRole("button", { name: "Close" }).click();
      await expect(admin).toHaveCount(0);
    } finally {
      dropHost("e2e-vps");
    }
  });

  await test.step("bob sees no Admin, and the admin routes do not exist for him", async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const bob = await context.newPage();
    await signIn(bob, "bob", "bob-local");
    await bob.getByRole("banner").getByRole("button", { name: "User menu" }).click();
    const menu = bob.getByRole("menu", { name: "User menu" });
    await expect(menu.getByRole("menuitem", { name: "Sign out" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Admin" })).toHaveCount(0);
    expect((await bob.request.get("/api/admin")).status()).toBe(404);
    const add = await bob.request.post("/api/admin/allowed", { data: { email: "bob.friend@example.com" } });
    expect(add.status()).toBe(404);
    const size = await bob.request.put("/api/admin/machine-sizes/large", { data: { enabled: true } });
    expect(size.status()).toBe(404);
    const cap = await bob.request.put("/api/admin/machine-hours-cap", { data: { hours: 0 } });
    expect(cap.status()).toBe(404);
    expect((await bob.request.get("/api/admin/overview")).status()).toBe(404);
    expect((await bob.request.put("/api/admin/queue-paused", { data: { paused: true } })).status()).toBe(404);
    expect((await bob.request.get("/api/admin/jobs")).status()).toBe(404);
    expect((await bob.request.get("/api/admin/settings")).status()).toBe(404);
    expect((await bob.request.put("/api/admin/settings/machine_hours_cap", { data: { value: 0 } })).status()).toBe(404);
    expect((await bob.request.get("/api/admin/costs")).status()).toBe(404);
    expect((await bob.request.get("/api/admin/export/jobs.csv")).status()).toBe(404);
    expect((await bob.request.get("/api/admin/export/all.xlsx")).status()).toBe(404);
    await context.close();
  });
});
