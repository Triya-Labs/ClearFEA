# Running your server: admin guide

How the admin of a ClearFEA server runs it day to day: inviting and removing engineers, what they are given, the solver host, what it costs, and a first trial with your engineers. The one-time setup of Cloudflare, Google and the solver host, and how a release goes live, are in [DEPLOYMENT.md](DEPLOYMENT.md); what self-hosting covers is in [SELF_HOSTING.md](SELF_HOSTING.md); the guide for your engineers is [USER_GUIDE.md](USER_GUIDE.md).

In this guide `fea.example.com` stands for your site's domain, as in DEPLOYMENT.md.

An admin is a user whose role is admin (ADR-186). The first admin is made by the `ADMIN_EMAIL` variable (DEPLOYMENT.md section 2.3): when that Google account signs in and no user is an admin yet, it becomes one, and the **Events** tab records it. That address is always allowed in. Only an admin sees **Admin** in the user menu of the title bar; choose it to open the admin dashboard; **Close** goes back. If you were signed in before your server had roles (before M19.9), sign out and in once to become its admin. Its tabs are **Overview** (the solver host, the queue and the alerts), **Jobs and runs**, **Users**, **Events** (every sign-in, setting change and alert), **Settings**, **Month** and **Export** (CSV or Excel of any table over a range of days).

![The dashboard's Overview, on a local server: no solver host has checked in and the queue is paused](images/admin/admin-page.png)

## Contents

1. [Invite an engineer](#1-invite-an-engineer)
2. [Remove someone](#2-remove-someone)
3. [Who uses it](#3-who-uses-it)
4. [Usage](#4-usage)
5. [The solver host](#5-the-solver-host)
6. [What it costs](#6-what-it-costs)
7. [A first trial with your engineers](#7-a-first-trial-with-your-engineers)
8. [When an engineer is stuck](#8-when-an-engineer-is-stuck)
9. [Examples](#9-examples)
10. [A second admin, or one fewer](#10-a-second-admin-or-one-fewer)
11. [Backups](#11-backups)

## 1. Invite an engineer

**Before you invite anyone, two things to know.**

- **Company networks can block sign-in.** A corporate web filter such as Zscaler can block the Google sign-in request to the site: the sign-in card then says "Google sign-in could not start: the site answered HTTP 403", usually with the filter's name in brackets. ClearFEA never sees the request, so nothing on the admin page helps. Tell engineers on a company network up front: either their IT adds `fea.example.com` to the filter's allow list, or they sign in from a non-corporate network (home broadband, or a phone on mobile data).
- **Cloudflare Access comes first, if you use it.** When the site is behind Cloudflare Access (ADR-111, DEPLOYMENT.md section 1.8), a person reaches the sign-in page only if the Access application's policy for people lets them through. If that policy lists addresses, add theirs there too (step 0 below).

An invitation takes these steps. Ask for the exact Google address they will sign in with; many people have a second Google account (a work one, say) that would be refused.

0. **Cloudflare Access (only if the site is behind it):** Cloudflare dashboard → **Zero Trust** → **Access** → **Applications** → the application for `fea.example.com` → **Policies** → the policy for people → add the address (or the rule that covers it) → **Save**. Leave the `Machines` policy alone.
1. **ClearFEA:** admin dashboard → **Users** → **Allowed addresses** → type the address and a reason (who they are, why they are invited) → **Add**. It is listed in lower case with the time it was added, and the reason is kept with the invitation on **Events**.
2. **Google (while the client is in Testing):** <https://console.cloud.google.com> → your project → **Google Auth Platform** (or **APIs & Services** → **OAuth consent screen**) → **Audience** → **Test users** → **Add users** → the same address → **Save**. While the Google client is in Testing, Google itself refuses anyone not on this list, before ClearFEA sees them (DEPLOYMENT.md section 2.2). Google allows up to 100 test users.
3. **The invitation:** send them a message like the one below. They need nothing else: no install, no password.

> Hi! You're invited to use ClearFEA, a cloud-based finite element analysis application. There is nothing to install.
>
> 1. Open https://fea.example.com on a laptop or desktop and choose Sign in with Google, with this Google account: ADDRESS
> 2. Follow the tutorial in the user guide (about 20 minutes, a plate with a hole): docs/USER_GUIDE.md in the ClearFEA repository on GitHub. The model file is linked in its first section.
> 3. The site may first show a Cloudflare page asking you to sign in with this address. That is our privacy screen.
>
> When something is unclear or breaks, send me a screenshot and a line on what you were doing (the guide's last section says how).

Replace ADDRESS with the address you added and the link with your site's. The landing page links the user guide too ("Read the user guide", and "User guide" at the foot of the page).

An address is compared exactly after lower-casing, so `first.last@gmail.com` and `firstlast@gmail.com` are two addresses to ClearFEA even though Gmail treats them as one (ADR-097). Add the one they actually type.

## 2. Remove someone

Admin dashboard → **Users** → **Allowed addresses** → **Remove** next to the address → type why → **Yes, remove**. They are signed out at once and cannot sign in again. Their projects, runs and files stay. Adding the address again lets them back in to the same account, with the same projects and usage.

You can also remove them from Google's test users and the Access policy, but ClearFEA's list alone is enough.

**When someone deletes their own account.** An engineer can delete their account on their Profile page (M24.4). For 30 days they can still read their work and download it, and can cancel. Then the daily sweep (03:00 UTC) removes their projects, files, materials and profile; the Users tab lists the account as "Deleted account", with no address, and keeps its solver time in the month it was used. Their address stays on **Allowed addresses**: remove it if they should not come back, since an address left there can sign in again, to a new, empty account. A file another user's project uses (the same STEP file uploaded twice, a duplicated or copied project) stays for that project. The sweep writes what it did to the Worker's log ("Account deletion: …"). A server that keeps records of its own about accounts is told of each deletion through the extension seam (`UsageHooks.onAccountDeletion`, ADR-288); if it cannot take a notice, the Worker's log says so at every try ("The onAccountDeletion hook of the extension seam threw …"), and the notice is tried again later.

**When someone asks you to delete their account.** A person who cannot sign in any more (they lost the address or the sign-in account they used) can ask you, the operator, in writing. Check that the request is theirs, then on the **Users** tab press **Delete account** on their row, type the address the account signs in with, and state the reason (for instance "written request of 15 December, checked by reply to the address"); the event log keeps it with your name. Write how the request reached you and how you checked it, not the person's name or any other address or contact of theirs: when the account is deleted, the sweep takes the address it signs in with out of the event log, and nothing else of what you typed. This is the same deletion as their own on the Profile page (M24.13, ADR-299): for 30 days the account can only read, then the daily sweep deletes it, and a server's own records are told the same way. The user can still cancel it until then, from their Profile page, where they read that an admin asked (a line under the title bar of every page tells them at sign-in, with the date); an admin can cancel it too, with **Cancel deletion** and a reason. A deletion the user asked for themselves is theirs alone to cancel: the tab shows it and offers no button. Your own account is deleted from your own Profile page, and the request is refused for the server's own accounts and when no other admin would be left who is not set to be deleted. To keep someone out rather than delete their account at their request, remove their address from **Allowed addresses** (section 2). An admin whose account is set to be deleted keeps the admin role until the sweep deletes it, and may read this dashboard for those 30 days, though not change anything; to end a departed colleague's admin access at once, take the role away in the database's console (section 10) as well.

## 3. Who uses it

The **Users** tab's table lists everyone who has signed in at least once: name and email from Google, their role (User or Admin), how they sign in (Google, Password for a local test user, Server token for the verification and examples accounts), first and last sign-in (UTC), the machine time their jobs used this month, their jobs and failed jobs this month, their storage and whether they can still sign in. Storage is measured from each user's files when you open the tab, as their own Storage page measures it; the note above the table says when, and says so if the server stopped counting on a very large bucket, so that some figures are low. The **Overview** shows how many people were active today: signed in or queued a job since 00:00 UTC, the verification and examples accounts left out. The **Month** tab shows a month's jobs, machine time and solver time used per user and per job type beside what the solver host and Cloudflare take a month (set those two on **Settings** → **Hosting**). An invited engineer appears here only after their first sign-in, so an address on the allowed list that has no user row has not tried yet.

The test users `alice` and `bob` appear only on a local `make dev` server; a deployed server has no password sign-in.

## 4. Usage

Meshing and solving count seconds of solver time, per started second on the solver; importing, reusing a mesh and anything that fails through a fault of ClearFEA count nothing (ADR-169). Each engineer sees their own on the **Usage** page and the meter in the title bar. Nothing is refused for the time used.

**Grant time** on the **Users** tab gives a user solver time: type whole minutes (up to 1000 h) and a reason, which is required, and press **Yes, grant**. The grant is written on the user's record with you as the giver, and the event log keeps it with your reason. Since this server sets no limit, a grant changes nothing the engineer can run; it is there for a server that adds its own limit. Each press is one grant: there is no undo, so check the minutes before you press. The verification and examples accounts are given no time.

Solver time is not money and is not linked to what you pay: the solver host is a fixed monthly price (section 6).

## 5. The solver host

Every import, mesh, run and report runs on your always-on solver host (ADR-106), whose compute manager runs each job in a container of its own in one of two lanes: **solve** (runs; 6 vCPU, 17 GB) and **light** (imports, meshes and reports; 1 vCPU, 4 GB), one job at a time in each (DEPLOYMENT.md section 4.2). The run estimates, by which a run is accepted, were measured on a host of the size DEPLOYMENT.md section 4.1 names (ADR-132); the **Settings** tab → **Machine sizes** shows the one size runs are offered, the solve lane.

- **Overview** shows the host's latest CPU, memory and disk (it checks in every 30 s), each lane's running and waiting jobs with their place in the queue, and the alerts. **Pause the queue** holds every new job (one already running finishes); **Resume the queue** lets them start again. A reason typed beside the button is kept with it on **Events**; none is needed.
- **Alerts** are on the dashboard only; nothing emails you. Each says what to do: host offline (restart the server by hand, DEPLOYMENT.md section 4.4), disk low (section 7.5), out of memory, repeated platform failures, queue paused. While the host is offline new jobs are refused with a plain message and queued work waits; a job that was running is queued again, not counted, at most twice.
- **Jobs and runs** lists every job with its user, state, tries, time and each try's memory, CPU and disk, and its log. Filter by user, status, type and day. **Cancel job** and **Queue again** ask you to confirm with a reason, which **Events** shows with the action. A mesh or solve job that failed through the user's setup has **Reclassify as a fault in ClearFEA** (ADR-189): with a reason it gives the solver time the job counted back to its user, once, through one return entry of the ledger. The user reads your reason on the run, so write it for them. The job then shows "ClearFEA, reclassified" with when, by whom, the seconds returned and the reason; a failure of ClearFEA itself, a job that succeeded, was cancelled or stopped, and a job of the examples cannot be reclassified, and nothing turns a fault in ClearFEA back into the user's.
- **Reasons** (ADR-186). Cancel, queue again, inviting and removing an address need one; a setting, a machine size and the pause switch take one if you type it (on **Settings**, the field at the top goes with your next change there). Your own records follow the same rules as anyone's.
- **Redeploying.** A release goes live only when you run **Deploy your own** in your copy of the repository with its tag (ADR-171): the site at once and the solver's worker image within about five minutes, between jobs (DEPLOYMENT.md sections 4.3 and 7.1). Nothing deploys by itself. Never script creating or starting another server.

The **Settings** → **Cloud machines** group (monthly limit of machine hours, start wait, machines at once) applies only to the parked AWS launcher (DEPLOYMENT.md appendix A); leave it as it is.

## 6. What it costs

| What | Cost | Notes |
| --- | --- | --- |
| Solver host | Your provider's monthly price | Fixed; runs 24 × 7 whether or not anyone works. Invoices in your provider's control panel. |
| Cloudflare Workers Paid | $5 a month at the time of writing | Fixed. The site, API, database and the first 10 GB of files. Cloudflare Access is on its free plan. |
| Google sign-in, GitHub | Free | |

Nothing grows with use until the files pass Cloudflare's included storage, so there is no machine-hour limit to watch. The **Month** tab shows a month's jobs, machine time and solver time used per user and per job type beside these two fixed amounts spread over the month's machine hours and runs; set the two amounts on **Settings** → **Hosting** to what you actually pay. The bills themselves are in the solver host's provider's control panel and Cloudflare → **Manage account** → **Billing** (DEPLOYMENT.md section 7.4).

## 7. A first trial with your engineers

Before you open the server to everyone, have two or three engineers complete the tutorial case unaided. It shows where your own setup or the guide trips people up.

1. Invite them (section 1) and agree a time, or let them do it when they have a free moment.
2. Watch over a screen share if you can, without helping unless they are stuck for more than a few minutes; each time you help is a finding. If they do it alone, ask them to note where they hesitated.
3. They have completed it when they have the von Mises result and the report. Their numbers should match the guide: largest von Mises stress about 183 MPa at the side of the hole, a reaction of 30,000 N and a smallest safety factor of 1.35.
4. Note for each engineer:

   | Note | Example |
   | --- | --- |
   | Who, and the date | Engineer A, 2026-10-22 |
   | Time from opening the invitation to the report | 35 min, of which 2 min waiting in the queue |
   | Completed unaided? | Yes / with help at step … |
   | Where they hesitated or got stuck, in their words | "Could not find the far end face" |
   | Anything that broke | Screenshot, run link |
   | Largest von Mises stress they got | 183 MPa |

5. Problems in ClearFEA itself are welcome as issues on its repository, with the notes and screenshots.

## 8. When an engineer is stuck

| They say | What to do |
| --- | --- |
| "This Google account's address is not on this site's list of people who may sign in" | The address they picked on Google's screen is not on the allowed list. Ask which address it was; add that one (section 1) or have them pick the invited one. |
| "Access blocked: ClearFEA has not completed the Google verification process" | The address is not a test user on Google's side: section 1, step 2. |
| Google warns that it has not verified the app | Normal while the Google client is in Testing: they choose **Continue**. |
| A job waits "… in the queue" for long | Look at **Overview**: the lane's running job and what waits. A paused queue says so at the top; resume it. A job that runs far past its estimate stops at its stop limit by itself. |
| "The solver is offline, so no new imports, meshes, runs or reports can start" | The host has not checked in for 2 minutes: Overview's alert and DEPLOYMENT.md section 4.4 (restart the server by hand). |
| They see Cloudflare's page and cannot get past it | The Access policy for people does not let their address through: section 1, step 0. |
| "You already have 2 … waiting to start", "The solver queue is full", "You have started 30 runs today" | The queue limits (M11.3): per account, 2 jobs waiting in each lane (runs; imports, meshes and reports) and 30 runs a day (UTC); 20 jobs waiting in all. One job per account runs at a time in each lane. Change them on the admin page → **Settings** → **Queue and workers**; each change is listed under **Events**. |
| "Your account sent more than 120 requests in the last minute" | Workers rate limiting (M11.3). A page that keeps doing it is a bug: note the page and report it. The limit is in `apps/api/scripts/productionConfig.mjs` and changes with a deploy. |
| A run stopped at "the 12-hour ceiling" | No run is let run longer than 12 hours (M11.3), whatever its stop limit; a coarser mesh or a faster solver shortens it. |
| "… reached this site's time limit for an import" (or a preparation, a mesh, a report) | The job ran for its type's time limit (M24.17): 13 minutes for an import and for a preparation, 18 for a mesh, 10 for a report, counted from the moment the host took the job. It ends as the file's, is not tried again, and a mesh's time counts as solver time used. The values are three times the slowest such job the project has on record; on a slower host, or for larger models than you expected, raise them on the admin page → **Settings** → **Queue and workers** (1 s to 12 hours). The compute manager ends a job that has not stopped a minute after its limit, so a file that keeps a parser busy cannot hold a slot longer than that. |
| "Google sign-in could not start: the site answered HTTP 403 (Internet Security by Zscaler …)" (or another company filter's name) | Their company's web filter blocks the site, not ClearFEA. Ask their IT to allow `fea.example.com`; meanwhile they can sign in from a phone on mobile data or a home network. |

For anything about deploys, keys or the solver host, see DEPLOYMENT.md section 8.

## 9. Examples

The examples are ready-made models every server holds in its **system space**, a space that belongs to the server and to no user (SPEC 13.4, 14.2). Their definitions are files in the repository, `packages/spec/samples/manifest.json` and the models beside it: a STEP file, a setup with its mesh settings, a saved view, one line on what each shows, and the checks its result must meet. It holds twelve, the tutorial's plate with a hole first. The same system space also holds the **verification cases** (the thirty-eight cases of `verification/cases/` and the two acceptance cases), each with its stored run on the coarse mesh, its reference values and the differences, for the start page's Verification tab (SPEC 13.4, 19.6; ADR-196).

**Loading them.** A server starts with an empty system space. The **examples loader** runs each definition through the whole platform, as an engineer's model would go: upload, import, mesh, solve. It signs in as the **system account**, "Examples (system account)", the one account that may write the system space; it signs in with the server's `VERIFY_TOKEN` (DEPLOYMENT.md section 3), so a server without that token has no loader and no examples. On your site: GitHub → your copy → **Actions** → **Live checks** → **Run workflow**, type your site's address under **site**, and pick the suite `examples` (DEPLOYMENT.md section 7.7). To load the verification cases as well, run the same suite with `--all` typed under **cases** (every example, every case and both acceptance cases; the first time about as long as the `quick` suite, plus a report per case).

**Keeping them current.** The workflow **Refresh the examples** does that run, `examples` with `--all`, by itself every Sunday at 03:00 UTC against the site in your copy's `CLEARFEA_DOMAIN` variable (DEPLOYMENT.md section 7.7); a copy that names no site skips it. You can also start it from the Actions tab after a release (M24.9, ADR-338). Each run loads again only what needs it, so a week in which nothing changed costs one no-op job:

- An example whose definition has not changed since its last load is not loaded again, unless your workers now run other versions than those that made its stored run (ClearFEA's worker, the deck format, CalculiX or Gmsh, as after a release that changes the worker image). The loader learns the versions from one no-op job of the system account, which shows on **Jobs and runs**, and its table's **Why** column says why each definition was loaded. `--force` under **cases** loads every one again.
- The examples' jobs run on idle capacity only: a job of the system account waits while a person's job waits that the same slot could take instead, and never holds one back. A person's run that no solver host checking in has the memory for holds nothing back while it waits for such a host. A refresh on a busy site takes longer, and no engineer waits for it: the loader waits up to four hours a job for its turn (`--queue-timeout` under **cases** changes that) before it counts the job's own time limit.
- An example or case that keeps failing its checks is loaded again at each refresh, each time with a warning on **Events** and a run kept in its project beside the stored run.
- A load whose checks are all met becomes the example's **stored run**, which is pinned (its raw solver output is kept, so a copy of it takes the output along); the stored run it replaces is unpinned. A load whose checks are not all met leaves the stored run it had in place, and the failure is kept beside it; the run's table says which check failed and by how much, and **Events** shows a warning, **Example not stored**, naming the example, the run and the stored run that stays.
- Each load also makes the run's **report** (Word and PDF), as the system account, and waits for it: a run becomes the stored run only with its report, so the report a visitor downloads always matches the stored run. Where the setup has stress classification lines, as the nozzle example's has, the report prints their linearisation tables, which the loader works out with the workbench's own functions in Node.js 22.6 or later on the machine it runs on (GitHub's own runners have it). Without it the report names the lines only, and a note under the loader's table says so (ADR-409). An unchanged example whose stored run has no report yet (loaded before reports were made) gets one at the next load, and nothing else is run (ADR-196).
- Every example is sized for a short run: its estimated solve time must be at most 60 seconds (SPEC 10.4), or its load fails that check.
- Its jobs show on **Jobs and runs** and **Users** under "Examples (system account)" and count their solver time there, as any account's do. The daily run limit does not apply to it. **Cancel**, **Queue again** and **Reclassify** on the dashboard refuse its jobs: nobody signed in changes the system space, the admin included (ADR-177); a stuck job of it is ended by its stop limit.
- A server that adds its own rule through the extension seam, an account standing (`entitlements.standing`) or a check before a job (`entitlements.checkRun`), must give the system account active standing and let its jobs through, as for the verification account; otherwise the loader's uploads and runs are refused and the examples are not loaded. Both accounts have fixed ids (`SYSTEM_ACCOUNT_ID` in `apps/api/src/db/policy.ts`, `VERIFICATION_USER_ID` in `apps/api/src/session/verification.ts`).
- Ten wrong tokens in an hour, from anyone, refuse the verification route for the rest of that hour; that stops the loader as it stops the live checks (`MAX_FAILURES_PER_HOUR` in `apps/api/src/session/verification.ts`).

**Who can read them.** Anyone, without signing in: the examples are served read-only to visitors (SPEC 13.4), through routes that read the system space and nothing else and accept no change (`/api/visit/<example>/…`, ADR-182); signed-in users read them the same way. Only an example's stored run is shown, never the older or failed loads kept in its project. This repository's own build always serves them; a server with its own rules can switch visitors off through the extension seam (`capabilities`, `visitorExamples` false), and then only signed-in users read them. The switch is for the whole server, not for a request: while it is on, anyone reads the examples, people with no account and accounts that a server's own rule holds back alike, and the seam has no way to refuse one visitor. A server that must keep someone from the examples switches visitors off. The stored run's report downloads from the example's page.

**Who can change them.** Only the system account, so only whoever holds the `VERIFY_TOKEN`. That token therefore decides what every visitor reads: keep it as you keep the other secrets, and change it if it may have leaked (changing it ends the loader's session and the live checks' at once).

**On your own computer.** `make e2e` loads the examples into the server it starts before its browser tests. Against `make dev`, add a `VERIFY_TOKEN` line of 32 characters or more to `apps/api/.dev.vars`, restart `make dev`, then run `cd verification && CLEARFEA_VERIFY_TOKEN=<the same token> uv run --project ../worker --locked python -m harness.examples --api http://127.0.0.1:8787`.

## 10. A second admin, or one fewer

The dashboard has no control that makes or removes an admin (ADR-173 reading 10, ADR-186). Do it in the database:

1. Invite the person (section 1) and have them sign in once, so that they have a user row.
2. Cloudflare dashboard → **Storage & databases** → **D1** → your server's database → **Console**, and run `UPDATE users SET role = 'admin' WHERE login = 'their.address@example.com';` (a Google user's login is their address in lower case). They see **Admin** at their next page load. On a local `make dev` server the same statement goes through `pnpm --filter @clearfea/api exec wrangler d1 execute DB --local --command "…"`.
3. To remove an admin, the same statement with `role = 'user'`. Keep at least one admin: if none is left, the next sign-in of the address `ADMIN_EMAIL` names becomes the admin again. Changing `ADMIN_EMAIL` while an admin still exists makes nobody admin: the new address only becomes admin when no user holds the role, so give it the role with the statement in step 2 (and take it from the old address with step 3 if you want).

A change made this way is not on **Events**, since it is made outside ClearFEA; note it yourself.

## 11. Backups

Every night at 02:30 UTC the server writes a copy of its whole database into its file store, beside Cloudflare's own 30 days of Time Travel (ADR-280). **Settings** → Storage → **Days a database export is kept** says how long each copy stays (30 days unless you change it); keep it at or under any time you promise for erasing a removed person's data, since a copy holds what the database held that night. The files themselves (STEP files, meshes, results) are not in the copies; they stay in the file store while a record names them. How to see that the copies are made, put the database back to an earlier minute, restore it from a copy and run the restore drill before you open the server to your engineers: [DEPLOYMENT.md](DEPLOYMENT.md) section 7.8.
