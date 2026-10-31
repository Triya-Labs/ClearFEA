# Running the closed beta: admin guide

How the admin runs ClearFEA's closed beta at <https://clearfea.triyalabs.com> day to day: inviting and removing engineers, what they are given, the solver server, what it all costs, and the tutorial trial that counts as gate item M9.8 (ADR-095). The one-time setup of Cloudflare, Google and the solver VPS, and its redeploy, are in [DEPLOYMENT.md](DEPLOYMENT.md); the guide for the invited engineers is [USER_GUIDE.md](USER_GUIDE.md).

The admin is the Google account named by the `ADMIN_EMAIL` variable (DEPLOYMENT.md section 2.3). It is always allowed in, and it is the only account that sees **Admin** in the status bar along the bottom of the workbench and the projects home. Choose it to open the admin dashboard; **Close** goes back. Its tabs are **Overview** (the solver host, the queue and the alerts), **Jobs and runs**, **Users**, **Events** (every sign-in, setting change and alert), **Settings**, **Costs** and **Export** (CSV or Excel of any table over a range of days).

![The dashboard's Overview, on a local server: no solver host has checked in and the queue is paused](images/admin/admin-page.png)

## Contents

1. [Invite an engineer](#1-invite-an-engineer)
2. [Remove someone](#2-remove-someone)
3. [Who uses it](#3-who-uses-it)
4. [Credits](#4-credits)
5. [The solver server](#5-the-solver-server)
6. [What it costs](#6-what-it-costs)
7. [The tutorial trial (M9.8)](#7-the-tutorial-trial-m98)
8. [When an engineer is stuck](#8-when-an-engineer-is-stuck)

## 1. Invite an engineer

**Before you invite anyone, two things to know.**

- **Company networks can block sign-in.** A corporate web filter such as Zscaler can block the Google sign-in request to the site: the sign-in card then says "Google sign-in could not start: the server answered HTTP 403", usually with the filter's name in brackets. ClearFEA never sees the request, so nothing on the admin page helps. Tell colleagues on a company network up front: either their IT adds `clearfea.triyalabs.com` to the filter's allow list, or they sign in from a non-corporate network (home broadband, or a phone on mobile data). Your own sign-in hit this on 2026-10-20.
- **Cloudflare Access comes first.** Until the public beta the site is behind Cloudflare Access (ADR-111): a person reaches the sign-in page only if the Access application's policy for people lets them through. If that policy lists addresses, add theirs there too (step 0 below).

An invitation takes these steps, all needed. Ask for the exact Gmail address they will sign in with; many people have a second Google account (a work one, say) that would be refused.

0. **Cloudflare Access:** Cloudflare dashboard → **Zero Trust** → **Access** → **Applications** → the application for `clearfea.triyalabs.com` → **Policies** → the policy for people → add the address (or the rule that covers it) → **Save**. Leave the `Machines` policy alone.
1. **ClearFEA:** admin dashboard → **Users** → **Allowed addresses** → type the address → **Add**. It is listed in lower case with the time it was added.
2. **Google:** <https://console.cloud.google.com> → project `ClearFEA` → **Google Auth Platform** (or **APIs & Services** → **OAuth consent screen**) → **Audience** → **Test users** → **Add users** → the same address → **Save**. While the Google client is in Testing, Google itself refuses anyone not on this list, before ClearFEA sees them (DEPLOYMENT.md section 2.2). Google allows up to 100 test users.
3. **The invitation:** send them the message below. They need nothing else: no install, no password.

> Hi! You're invited to try ClearFEA, the finite element analysis tool I'm building, in a closed beta. It runs in the browser, so there is nothing to install.
>
> 1. Open https://clearfea.triyalabs.com on a laptop or desktop and choose Sign in with Google, with this Google account: ADDRESS
> 2. Follow the tutorial in the user guide (about 20 minutes, a plate with a hole): https://github.com/shubhs650/ClearFEA/blob/main/docs/USER_GUIDE.md. The model file is linked in its first section.
> 3. The site may first show a Cloudflare page asking you to sign in with this address. That is the beta's privacy screen.
>
> When something is unclear or breaks, send me a screenshot and a line on what you were doing (the guide's last section says how). Credits on the site are play money; it costs you nothing.

Replace ADDRESS with the address you added. The landing page links the user guide too ("Read the user guide", and "User guide" at the foot of the page).

An address is compared exactly after lower-casing, so `first.last@gmail.com` and `firstlast@gmail.com` are two addresses to ClearFEA even though Gmail treats them as one (ADR-097). Add the one they actually type.

## 2. Remove someone

Admin dashboard → **Users** → **Allowed addresses** → **Remove** next to the address. They are signed out at once and cannot sign in again. Their projects, runs and files stay. Adding the address again lets them back in to the same account, with the same projects and wallet.

You can also remove them from Google's test users and the Access policy, but ClearFEA's list alone is enough.

## 3. Who uses it

The **Users** tab's table lists everyone who has signed in at least once: name and email from Google, first and last sign-in (UTC), the machine time their jobs used this month, their jobs and failed jobs this month, and whether they can still sign in. The **Costs** tab shows a month's jobs, machine time and charges per user and per job type beside what the solver host and Cloudflare cost a month (set those two on **Settings** → **Costs**). An invited engineer appears here only after their first sign-in, so an address on the allowed list that has no user row has not tried yet.

The test users `alice` and `bob` appear only on a local `make dev` server; the live site has no password sign-in.

## 4. Credits

Each account gets 100 credits of play money at its first sign-in (**Settings** → **Accounts** → **Credits for a new user**, ADR-080). Meshing and solving are counted per started second on the solver; importing, reusing a mesh and anything that fails through a fault of ClearFEA are free. During the closed beta the wallet shows usage only: no balance refuses work (ADR-106 item 6), so a user who runs out carries on, with a negative balance in the wallet.

Credits are not money and are not linked to what you pay: the solver server is a fixed monthly price (section 6).

## 5. The solver server

Every import, mesh, run and report runs on one always-on Contabo VPS (ADR-106), whose compute manager runs each job in a container of its own in one of two lanes: **solve** (runs; 6 vCPU, 17 GB) and **light** (imports, meshes and reports; 1 vCPU, 4 GB), one job at a time in each (DEPLOYMENT.md section 4.2). The element limits are those measured on the VPS (ADR-132); the **Settings** tab → **Machine sizes** shows the one size runs are offered, the solve lane.

- **Overview** shows the host's latest CPU, memory and disk (it checks in every 30 s), each lane's running and waiting jobs with their place in the queue, and the alerts. **Pause the queue** holds every new job (one already running finishes); **Resume the queue** lets them start again.
- **Alerts** are on the dashboard only; nothing emails you. Each says what to do: host offline (restart the VPS by hand, DEPLOYMENT.md section 4.4), disk low (section 7.5), out of memory, repeated platform failures, queue paused. While the host is offline new jobs are refused with a plain message and queued work waits; a job that was running is queued again, uncharged, at most twice.
- **Jobs and runs** lists every job with its user, state, tries, time and each try's memory, CPU and disk, and its log. Filter by user, status, type and day.
- **Redeploying.** Only a release tag deploys (ADR-146): publishing a release with a new tag such as `v0.2.0-beta` on `main` deploys the site at once and the solver's worker image within about five minutes, between jobs; merges into `main` change nothing live (DEPLOYMENT.md sections 4.3 and 7.1). Never script creating or starting another VPS.

The **Settings** → **Cloud machines** group (monthly limit of machine hours, start wait, machines at once) applies only to AWS machines, which are off and deleted (DEPLOYMENT.md appendix A); leave it as it is.

## 6. What it costs

| What | Cost | Notes |
| --- | --- | --- |
| Contabo Cloud VPS 8 | about $17 a month | Fixed, paid in advance; runs 24 × 7 whether or not anyone works. Invoices at <https://my.contabo.com>. |
| Cloudflare Workers Paid | $5 a month | Fixed. The site, API, database and the first 10 GB of files. Cloudflare Access is on its free plan. |
| Google sign-in, GitHub | Free | |

Nothing grows with use until the files pass Cloudflare's included storage, so there is no machine-hour limit to watch. The **Costs** tab shows a month's jobs, machine time and usage per user and per job type beside these two fixed costs spread over the month's machine hours and runs; set the two amounts on **Settings** → **Costs** to what you actually pay. The bills themselves are in Contabo's control panel and Cloudflare → **Manage account** → **Billing** (DEPLOYMENT.md section 7.4).

## 7. The tutorial trial (M9.8)

Gate item 8 is met when two or three engineers complete the tutorial case unaided (ADR-095 item 12). The invited engineers do it on the live site.

1. Invite them (section 1) and agree a time, or let them do it when they have a free moment.
2. Watch over a screen share if you can, without helping unless they are stuck for more than a few minutes; each time you help is a finding. If they do it alone, ask them to note where they hesitated.
3. They have completed it when they have the von Mises result and the report. Their numbers should match the guide: largest von Mises stress about 183 MPa at the side of the hole, a reaction of 30,000 N and a smallest safety factor of 1.35.
4. Note for each engineer:

   | Note | Example |
   | --- | --- |
   | Who, and the date | Engineer A, 2026-10-22 |
   | Time from opening the invitation to the report | 35 min, of which 2 min waiting for the first machine |
   | Completed unaided? | Yes / with help at step … |
   | Where they hesitated or got stuck, in their words | "Could not find the far end face" |
   | Anything that broke | Screenshot, run link |
   | Largest von Mises stress they got | 183 MPa |

5. Paste the notes in the project chat. A thread records the outcome under M9.8 in `docs/PROGRESS.md` and proposes fixes for the top problems, which is the rest of M9.8.

## 8. When an engineer is stuck

| They say | What to do |
| --- | --- |
| "This Google account is not invited" | The address they picked on Google's screen is not on the allowed list. Ask which address it was; add that one (section 1) or have them pick the invited one. |
| "Access blocked: ClearFEA has not completed the Google verification process" | The address is not a test user on Google's side: section 1, step 2. |
| Google warns that it has not verified the app | Normal while the Google client is in Testing: they choose **Continue**. |
| A job waits "… in the queue" for long | Look at **Overview**: the lane's running job and what waits. A paused queue says so at the top; resume it. A job that runs far past its estimate stops at its stop limit by itself. |
| "The solver is offline, so no new imports, meshes, runs or reports can start" | The host has not checked in for 2 minutes: Overview's alert and DEPLOYMENT.md section 4.4 (restart the VPS by hand). |
| They see Cloudflare's page and cannot get past it | The Access policy for people does not let their address through: section 1, step 0. |
| "You already have 2 … waiting to start", "The solver queue is full", "You have started 30 runs today" | The queue limits (M11.3): per account, 2 jobs waiting in each lane (runs; imports, meshes and reports) and 30 runs a day (UTC); 20 jobs waiting in all. One job per account runs at a time in each lane. Change them on the admin page → **Settings** → **Queue and workers**; each change is listed under **Events**. |
| "Your account sent more than 120 requests in the last minute" | Workers rate limiting (M11.3). A page that keeps doing it is a bug: note the page and report it. The limit is in `apps/api/scripts/productionConfig.mjs` and changes with a deploy. |
| A run stopped at "the 12-hour ceiling" | No run is let run longer than 12 hours (M11.3), whatever its stop limit; a coarser mesh or a faster solver shortens it. |
| "Google sign-in could not start: the server answered HTTP 403 (Internet Security by Zscaler …)" (or another company filter's name) | Their company's web filter blocks the site, not ClearFEA. Ask their IT to allow `clearfea.triyalabs.com`; meanwhile they can sign in from a phone on mobile data or a home network. |

For anything about deploys, keys or the VPS, see DEPLOYMENT.md section 8.
