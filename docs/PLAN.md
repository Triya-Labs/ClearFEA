# Plan

Milestones M0 to M17 built the prototype: a thin end-to-end slice first, widened in steps, then put live as a closed beta. They are closed and are kept below as history. Milestones M18 to M24 take the prototype to the launch scope of `docs/SPEC.md` version 3.0, one milestone per step of the launch gate (SPEC 20.2). Every milestone ends in a usable state, with its verification cases passing.

Task status is tracked in `PROGRESS.md`. Scope questions are answered by `SPEC.md` and `DECISIONS.md`; what already exists is in `SPEC-STATUS.md`. A session builds a specification item only when this file names it (SPEC 0.8).

## Milestone summary

| # | Milestone | Ends with |
| --- | --- | --- |
| M0 | Bootstrap | One command starts an empty but connected system; CI fast tier runs |
| M1 | Thin slice | STEP upload to stress contour for a single body, metered |
| M2 | Structural setup | Full structural load set, units, local mesh control, materials |
| M3 | Results tools | Engineering result set, reaction check, export |
| M4 | Assemblies | Multi-body models with reviewed bonds |
| M5 | Thermal | Steady thermal and thermal stress, temperature-dependent materials |
| M6 | Modal | Natural frequencies and mode shapes |
| M7 | Report | PDF and Word report |
| M8 | Platform | Wallet, estimates, stop limit, storage rules, share links, isolation tests |
| M9 | Gate | Size targets, acceptance cases, outside trial |
| M10 | Live closed beta | ClearFEA live at clearfea.triyalabs.com for invited engineers; merges deploy themselves (ADR-095) |
| M11 | Fix the live beta | Machines, deploys and checks get through Cloudflare Access; polling backs off; queue limits |
| M12 | Solver on the VPS | Every job runs on one always-on VPS in a limited container, with retries and per-run statistics |
| M13 | Admin dashboard | Overview, jobs and runs, users, events, settings and costs, with CSV and Excel export |
| M14 | Projects home | Projects, folders, recent items and trash per user |
| M15 | Workbench tree and flow | SimScale-style tree, many meshes and runs per simulation, job status, profile page |
| M16 | Coordinate systems and browser geometry | Local coordinate systems; STEP preview in the browser |
| M17 | Results ribbon, polish and relaunch | Animation and a full results ribbon; design pass; colleagues back |
| M18 | Gate step 1: seam and housekeeping | The extension seam with every call site; usage in seconds; no live site named in the code |
| M19 | Gate step 2: workbench shell | Four workspaces from one command registry; start page, examples and visitor mode; spaces |
| M20 | Gate step 3: Prepare | The engine behind one adapter; preparations and recipes; swept hexahedra; quality report and repair |
| M21 | Gate step 4: Model, Solve, Results | Stress linearisation; the small extra supports and loads; path and XY plots; the Verification tab |
| M22 | Gate step 5: touchpoints | The screens that follow the server's capabilities, each tested on and off |
| M23 | Gate step 6: lanes and estimator | Slot classes, lanes by estimate, the estimator refitted |
| M24 | Gate step 7: hardening | Sandbox review, isolation suite, export and deletion, a release tag |

## M0: Bootstrap

**Goal:** a repository in which every later task has a place to go.

- [ ] M0.1 Confirm Docker works in the Claude Code cloud environment. If it does not, record the fallback (worker as a plain process) as an ADR.
- [ ] M0.2 Create the monorepo layout from `ARCHITECTURE.md` section 2 with pnpm workspaces, `uv` and a top-level `Makefile`.
- [ ] M0.3 API skeleton: Hono on `wrangler dev`, local D1 with a first migration (`users`, `projects`), local R2 binding, health route.
- [ ] M0.4 Web skeleton: Vite, React, TypeScript, three-pane layout shell, calls the health route.
- [ ] M0.5 Worker skeleton: Python package, Dockerfile with pinned Gmsh and CalculiX, claim loop that completes a no-op job.
- [ ] M0.6 `packages/spec`: first JSON Schema, type generation for TypeScript and Pydantic, `units.json` with length, force and pressure.
- [ ] M0.7 `make dev`, `make test`; fill in the Commands section of `CLAUDE.md`.
- [ ] M0.8 GitHub Actions: fast tier on pull requests (unit, snapshot, types, lint), DCO check, nightly workflow placeholder.
- [ ] M0.9 Seed two test users and a session login.

**Exit:** a fresh clone, one command, a page in the browser that shows a no-op job going from queued to succeeded.

## M1: Thin slice

**Goal:** prove the whole chain on the narrowest real case: one body, one material, fixed support, pressure, linear static.

- [ ] M1.1 **Spike: face identity chain.** Script only, no UI. For three STEP models (a block, a flanged pipe, a part with fillets and holes): import, write topology, tessellate, mesh, and show that every face tag maps to the right element faces. Record findings as an ADR.
- [ ] M1.2 Upload a STEP file; `import` job writes `topology.json` and the display mesh; unit detected and confirmed by the user.
- [ ] M1.3 Viewer: render the display mesh, orbit, zoom, hover and click to select faces.
- [ ] M1.4 `SimulationSpec` v1: one body, one isotropic material, fixed support, pressure, global mesh size.
- [ ] M1.5 Simulation tree with status marks; settings panels for material, fixed support and pressure.
- [ ] M1.6 `mesh` job with a global size; mesh shown in the viewer with element count.
- [ ] M1.7 Deck generator v1 with snapshot tests.
- [ ] M1.8 `solve` job: run CalculiX, stream the log, parse displacement and stress.
- [ ] M1.9 Surface result files; viewer shows displacement and von Mises contours with a legend and deformed shape.
- [ ] M1.10 Run record frozen with spec, mesh, deck, versions; deck and log viewable and downloadable.
- [ ] M1.11 Metering: billable seconds recorded and a ledger entry written at a configured rate.
- [ ] M1.12 Pre-run validation with a plain-language list beside the Run button.
- [ ] M1.13 First verification cases and the `make verify` harness.
- [ ] M1.14 One browser end-to-end test of the full slice on a tiny model.

**Verification added:** V-01 thick cylinder under internal pressure, V-02 cantilever with end pressure load.

**Exit:** the maintainer uploads a STEP part and reaches a stress plot without touching a file by hand.

## M2: Structural setup

**Goal:** everything needed to set up a real single-body structural job.

- [ ] M2.1 Complete `units.json`; quantity input component; project default system; fixture tests in both languages.
- [ ] M2.2 Prescribed displacement and frictionless/symmetry support (planar faces).
- [ ] M2.3 Force on a face; gravity; centrifugal load.
- [ ] M2.4 Remote force and moment through a reference point.
- [ ] M2.5 Hydrostatic pressure (fluid density, free-surface level, direction).
- [ ] M2.6 Elastic support.
- [ ] M2.7 Uniform temperature change.
- [ ] M2.8 Local mesh sizes on faces, edges and bodies; element order choice; quality summary.
- [ ] M2.9 Material library (generic values with sources), custom materials saved per user.
- [ ] M2.10 Mesh reuse across runs by settings hash.
- [ ] M2.11 **Benchmark: solver build.** Compare SPOOLES, PaStiX and the iterative solver for time and memory from 100,000 to 2 million elements. Fix the production build. Record as an ADR.
- [ ] M2.12 Estimator v1 fitted from the benchmark data; estimate shown before run; machine size recommendation.

**Verification added:** V-03 plate with hole, V-04 remote force and moment equilibrium, V-05 hydrostatic tank wall, V-06 rotating ring, V-07 spring-supported block, V-08 constrained thermal expansion, V-09 symmetry model against full model, V-10 gravity self-weight.

**Exit:** every structural load and support in `DECISIONS.md` can be applied through the UI and has a passing case.

## M3: Results tools

- [ ] M3.1 Principal stresses, stress and strain components.
- [ ] M3.2 Reaction forces and moments per support; applied-load totals; balance check shown on every result.
- [ ] M3.3 Min/max markers and probe at a picked point.
- [ ] M3.4 Cut planes. Settle the large-model approach by measurement and record an ADR.
- [ ] M3.5 Safety factor against yield.
- [ ] M3.6 Hide/show bodies; saved views.
- [ ] M3.7 Display-unit switching for results without rerun.
- [ ] M3.8 CSV and VTK export.

**Exit:** the balance check closes on all verification cases, and results can be inspected inside the model.

## M4: Assemblies

- [ ] M4.1 Multi-body import: bodies listed, per-body material assignment.
- [ ] M4.2 Bond detection between touching faces with a tolerance; bond list with accept and remove; highlight in the viewer.
- [ ] M4.3 Per-body meshing; tie constraints in the deck.
- [ ] M4.4 Validation: unbonded or unrestrained bodies reported before run.
- [ ] M4.5 Report text noting reduced stress accuracy at tied interfaces (stored for M7).

**Verification added:** V-11 two bonded blocks against one block, V-12 bi-material bar.

**Exit:** a three-body model (shell section, nozzle, pad) runs with balanced reactions.

## M5: Thermal

- [ ] M5.1 Steady-state thermal analysis type; thermal material properties.
- [ ] M5.2 Fixed temperature, heat flux, convection, radiation to ambient, internal heat generation.
- [ ] M5.3 Temperature and heat-flux results; heat balance check (heat in against heat out).
- [ ] M5.4 Thermal stress: thermal step then static step; temperature field visible in the structural result.
- [ ] M5.5 Temperature-dependent property tables in materials, UI and deck.
- [ ] M5.6 Thermal bonds across tied interfaces.

**Verification added:** V-13 plane wall conduction, V-14 cylinder wall conduction, V-15 wall with convection both sides, V-16 radiating plate, V-17 internal generation slab, V-18 thick cylinder thermal stress, V-19 temperature-dependent conductivity, V-27 two-layer tube wall (bonded layers, M5.6).

**Exit:** a hot-inside, cool-outside thick component gives a temperature profile and thermal stress matching closed-form values.

## M6: Modal

- [x] M6.1 Modal analysis type: number of modes, supports only.
- [x] M6.2 Frequency table; mode shape display and animation.
- [x] M6.3 Estimator terms for modal runs.

**Verification added:** V-20 cantilever beam frequencies, V-21 fixed-fixed beam frequencies (VERIFICATION.md's case; corrected from "simply supported plate" in M6.1), V-22 free-free check (rigid-body modes near zero).

**Exit:** first frequencies match references within tolerance.

## M7: Report

- [x] M7.1 Report options: sections, saved views, title block, company name, logo.
- [x] M7.2 Figure capture in the browser: one per load and support, plus selected result views.
- [x] M7.3 DOCX assembly with all sections in `DECISIONS.md`.
- [x] M7.4 PDF output matching the DOCX.
- [x] M7.5 Standing statements: analysis-tool positioning, versions, verification link, tied-interface note. No verdict wording anywhere.
- [x] M7.6 Values printed in the report's chosen unit system.

**Exit:** the maintainer would hand the report for a verification case to a reviewer.

## M8: Platform

- [x] M8.1 Wallet page: balance, ledger, per-run cost.
- [x] M8.2 Running-job view: stage, elapsed time, cost so far against estimate, live log, cancel.
- [x] M8.3 Stop limit per run with a default multiplier and user override.
- [x] M8.4 Failure classification end to end, with category and reason shown on the run.
- [x] M8.5 Simulated machine sizes on localhost (thread count, memory limit); out-of-memory path tested.
- [x] M8.6 Storage accounting per user, free quota, retention of raw output, pin, regenerate by rerun.
- [x] M8.7 Read-only share link per run, revocable.
- [x] M8.8 Data isolation tests across every route and file key.
- [x] M8.9 Estimator check: predicted against measured on the benchmark set.
- [x] M8.10 Self-hosting mode flag: wallet informational.

**Exit:** ledger reconciles exactly over the full verification suite; isolation tests pass.

## M9: Gate

- [x] M9.1 Run a model at each solver's element limit (ADR-063) in the development environment; fix what breaks. (The 2-million-element target was dropped by ADR-063.)
- ~~M9.2 Set up and run on the laptop; demonstrate the laptop tier; fix viewer performance.~~ Removed by the maintainer on 2026-10-21: the gate has no local laptop requirement (ADR-095 item 12, amended). He ran it on Windows on 2026-10-19; the 16 GB checks ran on the live standard machine (M10.9).
- [x] M9.3 User guide for the main flow; self-hosting instructions.
- [x] M9.4 Build the two acceptance models as original geometry that can be published.
- [x] M9.5 Acceptance case A: nozzle, shell and pad under pressure and nozzle loads. Hand checks and FreeCAD FEM comparison.
- [x] M9.6 Acceptance case B: thermal stress. Hand checks and FreeCAD FEM comparison.
- [x] M9.7 Publish the verification results page.
- [x] M9.8 Outside trial: two or three engineers complete the tutorial case unaided over a screen share; fix the top problems found.
- [x] M9.9 Walk the "Phase 0 is done when" checklist in `DECISIONS.md` and record the outcome.
- [x] M9.10 Supports on edges (fixed and prescribed displacement, picked in the viewer) and V-23, NAFEMS LE10, in `make verify` (ADR-105). Added 2026-10-21 at the maintainer's request, since V-23 was listed but needed a support on an edge.

**Exit:** all eight gate conditions met. Since ADR-095, gate items 1 and 4 are met on the live standard machine and item 8 by the invited colleagues on the live site; since 2026-10-21 there is no laptop run (M9.2 removed), and M9 closes after them.

## M10: Live closed beta

**Goal:** the prototype runs live at `clearfea.triyalabs.com` for two or three invited engineers, with nothing to install, and every merge to main reaches the site and the solver machines on its own (ADR-095). Added 2026-10-19 by the maintainer's decision to replace self-hosting with a hosted closed beta for the outside trial. M9 stays open: M9.2, M9.8 and M9.9 are done on the live site once M10 has put it there.

The maintainer's setup steps (Cloudflare, Google, AWS, GitHub secrets) are in `DEPLOYMENT.md`; each task says which ones it needs.

- [ ] M10.1 Production Worker: one Worker serves the built web app as static assets and the API on one origin, with the custom domain `clearfea.triyalabs.com`; `/` for the landing page, `/app` for the workbench, `/share/<token>` as now; production D1 and R2; `/api/health` reports the deployed commit. First deploy by hand from the workflow of M10.2. Needs: Cloudflare account ID and deploy token.
- [ ] M10.2 Deploy workflow for the site and API (`.github/workflows/deploy.yml`): on every push to main, the fast tier, D1 migrations, secrets copied from GitHub to the Worker, `wrangler deploy`, and a health check of the new commit. A CI configuration change, covered by the maintainer's go-ahead for M10.
- [ ] M10.3 Google sign-in with Better Auth: allowlist table, admin email from configuration, refusal checked at user and session creation, an admin page to add and remove addresses and see users; the seeded password login only under `AUTH_MODE=local`; isolation tests extended to the new routes. Needs: Google OAuth client, `BETTER_AUTH_SECRET`, `ADMIN_EMAIL`.
- [ ] M10.4 Landing page at `/`: what ClearFEA does, how it works, the analyses, verification results, open source, closed beta notice and Sign in with Google; light and dark; screenshots for review. Polished, not bare.
- [ ] M10.5 Job files through presigned R2 URLs in production (up to 5 GiB, valid until the stop limit plus a margin); STEP uploads streamed to R2; pass-through routes kept for `make dev`. Needs: R2 API token.
- [ ] M10.6 Worker cloud mode: machine size from the environment, claims only jobs for its size (light jobs on standard), exits after 10 idle minutes and after a maximum lifetime; cloud size list standard (on) and large (defined, off).
- [ ] M10.7 AWS: the CloudFormation template (`infra/aws/clearfea.yaml`) and the launcher in the API: `RunTask` when work is queued and no worker of its size is alive, start records, a start retried by the scheduled handler, a job failed as a platform fault after three starts without a worker, the monthly machine-hours cap. Needs: AWS account, stack created, launcher access key.
- [ ] M10.8 Deploy workflow for the worker: when `worker/` or `packages/spec/` changed, build the image, push it to ECR and register new task definition revisions before the API deploys.
- [ ] M10.9 Live checks: a verification account that signs in with a secret token, a workflow that runs the quick verification tier against the live site, acceptance cases A and B through the UI on the live standard machine, and a model at each solver's element limit on it (gate items 1 and 4).
- [ ] M10.10 Beta onboarding: the user guide for the live site (sign-in, no install), an admin guide (inviting, removing, switching on the large size, costs), and the first colleagues invited by the maintainer. Then M9.8 and M9.9.

Order: M10.1, then M10.2; M10.3 to M10.6 after it (M10.3 and M10.4 both change the web app's entry, so in sequence); M10.7 after M10.5 and M10.6; then M10.8, M10.9 and M10.10.

**Verification added:** none. Physics, solver numerics, tolerances and the verification cases are unchanged; M10.9 runs the existing cases through the live site.

**Exit:** an invited colleague signs in with Google at `clearfea.triyalabs.com` and completes the tutorial to a report with nothing installed; an address not on the allowlist is refused; the solver machine stops after its idle time and AWS shows no running task; a merge to main reaches the live site and, for a worker change, the next solver machine without a manual step; the quick verification tier is green against the live site.

## Closed beta redesign (M11 to M17)

**Approved by Shubham on 2026-10-22, with an autodrive for these milestones.** Shubham asked for a redesign of the closed beta after the colleagues' first feedback and the AWS bill (thread "Closed beta redesign plan"): the solver moves from AWS Fargate to one always-on Contabo VPS (8 vCPU, 24 GB) run by a compute manager, Cloudflare Access hides the site until the public beta, the admin page becomes a dashboard, and the workbench gets a projects home and a SimScale-style tree. ADR-106 to ADR-119 are accepted. His answers: AWS off until production and its resources deleted; a Contabo Cloud VPS 8 on a monthly plan that nothing creates or replaces automatically; the repository stays private; Access stays for the closed beta; alerts on the dashboard only; the PaStiX to SPOOLES retry; statistics only for support; any change makes a new run; usage shown, nothing charged against a balance; the starting limits as proposed.

Two threads at a time: thread A takes M11.1, M12, M13 and M16; thread B takes M11.2, M11.3, M14, M15 and M17. Colleagues come back once M12 and M14 are done.

### M11: Fix the live beta

**Goal:** the live site's machines, deploys and checks get through Cloudflare Access, and the browser and API stop asking the server more than they need to.

- [x] M11.1 Cloudflare Access service token (ADR-111): the worker sends `CF-Access-Client-Id` and `CF-Access-Client-Secret` and treats a non-JSON answer as "blocked by Access" with back-off instead of crashing; the deploy health check, the Live checks workflow and the verification harness send them too; the web app says when the Access sign-in has expired; `deploy.yml` stops building and registering the AWS solver image, since AWS is being deleted. Needs: the service token, a Service Auth policy and two GitHub secrets.
- [x] M11.2 Polling discipline (ADR-112): one shared polling hook (2 s doubling to 30 s, paused in hidden tabs, one request in flight, stops at a final state) replaces the geometry, mesh, run and report timers; the job status answer carries the queue position and a `retryAfter` hint; the machine-wait poll folds into it.
- [x] M11.3 Server protections (ADR-112): the launcher runs only after routes that queue a job; the lost-job sweep only in the per-minute cron; per-user and total queue limits; Workers rate limiting on `/api`; the limits as settings.

Order: M11.1 and M11.2 in parallel, M11.3 after M11.2. Fixing the AWS launcher (stopping a machine that never checks in, counting it as running, pausing starts after a failure streak) is parked until AWS returns for production, with the maintainer's review.

**Exit:** deploy and Live checks green behind Access; a 20-minute solve costs about 60 status requests from one tab. (At the M11 close, 2026-10-22: the Live checks' cases all import, mesh and solve, and with AWS off nothing on the live site takes a job until M12.7, so their run behind Access is checked by M12's exit, which runs the quick tier and cases A and B on the VPS through the same service token.)

### M12: Solver on the VPS

**Goal:** every job runs on one always-on VPS in its own container with limits, crashes are handled and recorded, and each run keeps its statistics (ADR-106 to ADR-110).

- [x] M12.1 Compute manager: claims jobs through the existing API, one hardened container per job through the Docker API (non-root, no capabilities, read-only root, process and memory limits), a light lane (import, mesh, report; 1 vCPU, 4 GB) and a solve lane (6 vCPU, 17 GB), one job per lane, a fairness rule between users, reattach or stop its containers after its own restart.
- [x] M12.2 Crash handling and retries (ADR-108): attempts per job; platform faults re-queued at most twice and not charged; out of memory recorded with peak memory; a PaStiX crash retried once with SPOOLES under SPOOLES's limit, the run record naming the solver used.
- [x] M12.3 Statistics (ADR-109): `job_stats` (queue wait, stage times, nodes, elements, degrees of freedom, solver, peak memory, CPU, disk, exit, attempt, host, image) and `host_stats` (every 30 s, kept 14 days); internal routes; sampling in the manager.
- [x] M12.4 API VPS mode: `MACHINES=vps`, solver online or offline from host check-ins, a plain refusal when the host has not checked in for 2 minutes, queue position in job status; the wallet shows usage only and refuses nothing for its balance (ADR-106 item 6).
- [x] M12.5 VPS setup as code (ADR-110): `infra/vps/` (bootstrap script, systemd unit, environment template, image updater); `deploy.yml` stores the worker image as an archive in R2 (ADR-110); the redeploy guide in `DEPLOYMENT.md`, with a manual restart when the VPS stops (nothing creates a new VPS). Needs: the VPS ordered with the maintainer's SSH key.
- [x] M12.6 Benchmark on the VPS: job-step benchmark, estimator refit, element limits per solver for the solve lane, Gmsh memory for the light lane, the hourly rate for metering.
- [x] M12.7 Go live on the VPS: production on `MACHINES=vps`; Live checks quick tier, acceptance cases A and B and the limit models against it; AWS stays off.

Order: M12.1 and M12.4 in parallel; M12.2 and M12.3 after M12.1; M12.5 after them; then M12.6 and M12.7.

**Exit:** a colleague's import, mesh and solve run on the VPS with no machine start; a run killed from outside is re-queued and finishes; the admin can read each run's statistics; the quick tier and cases A and B are green on the VPS.

### M13: Admin dashboard

**Goal:** the admin sees and controls the beta from one dashboard and exports any table (ADR-113).

- [x] M13.1 Events table: sign-ins and refusals, job failures and retries, manager and host events, admin actions as an audit trail.
- [x] M13.2 Dashboard shell with the Overview (host, lanes, queue, alerts, pause and resume), Jobs and runs (statistics, cancel, re-queue, log) and Events tabs.
- [x] M13.3 Users, Settings and Costs tabs; every setting editable and logged as an event.
- [x] M13.4 CSV and Excel (.xlsx) export of every table, by date range.
- [x] M13.5 Alerts on the dashboard: solver host offline (restart it by hand), disk low, out of memory, repeated platform failures.

After M12.3.

### M14: Projects home

**Goal:** each user has a home with projects, folders, recent items and trash (ADR-114).

- [x] M14.1 Data model: `folders`; projects gain a folder, `deleted_at`, `last_opened_at` and a thumbnail; geometries and simulations always belong to a project; each user's existing work moves into "My first project"; owner-scoped access and isolation tests.
- [x] M14.2 API: create, rename, move and duplicate folders and projects; trash and restore; purge after the retention period in the storage sweep, with R2 deletes.
- [x] M14.3 Home page: Recent, My projects with the folder tree, Trash; grid and list, sort, search, info panel, thumbnails from the viewer; `/app` opens the home, `/app/p/<id>` the workbench.
- [x] M14.4 Browser test E-10 for the home page and trash.

Independent of M12.

### M15: Workbench tree and flow

**Goal:** the SimScale-style flow: geometry, simulation, coordinate systems, materials, boundary conditions, many meshes, many runs, results per run, with live job status (ADR-115).

- [x] M15.1 Tree restructure (geometries, simulations and their items) and a job status strip for the project.
- [x] M15.2 Many named meshes per simulation; a run picks one; reuse by settings hash stays.
- [x] M15.3 Many runs per simulation, each with its mesh and simulation control; any change followed by Run makes a new run; the run list shows what changed from the previous run and its maximum values.
- [x] M15.4 Profile page: name and picture, default units and title block, wallet history, storage, sessions, data download.
- [x] M15.5 Browser tests E-01 to E-10 moved to the new tree.

After M14.

### M16: Coordinate systems and browser geometry

**Goal:** local coordinate systems for loads, supports and results, and an instant STEP preview in the browser (ADR-116, ADR-117).

- [x] M16.1 Cartesian local coordinate systems for load and support directions: spec version bump, UI, deck generator, verification cases and coverage rows. Physics-critical.
- [x] M16.2 Result components in a local Cartesian or cylindrical system, with a thick-cylinder verification case. Physics-critical.
- [x] M16.3 STEP preview in the browser (occt-import-js, pinned, in a web worker) with checks before upload; the server import stays the face authority and meshing stays on the server.
- [x] M16.4 Spike, report only: does the browser's face numbering match Gmsh's on every test model?

M16.1 then M16.2; M16.3 and M16.4 beside them.

### M17: Results ribbon, polish and relaunch

**Goal:** a full results ribbon with animation, a consistent visual design, and the colleagues invited back (ADR-118, ADR-119).

- [x] M17.1 Ribbon layout, legend control (fixed range, bands, colour map), statistics panel.
- [x] M17.2 Animation of the deformed shape and of modes; screenshot and video capture.
- [x] M17.3 Iso-surface and threshold filter.
- [x] M17.4 Design pass: tokens, icons, empty states, loading skeletons, toasts; screenshots for review.
- [x] M17.5 Relaunch: user and admin guides updated, colleagues invited back.

**Verification added across M11 to M17:** M16 adds cases for local coordinate systems; the rest changes no physics. Every milestone closes on a green phase-end run on main.

## The launch gate (M18 to M24)

**Decided by Shubham on 2026-12-09** (ADR-148 to ADR-163, specification version 3.0). The workbench is ready for a public launch when every step of SPEC 20.2 is green. The gate decides, not a date. One milestone below is one gate step, with the step's contents as numbered tasks and the step's exit test. M19, M20 and M21 are the bulk of the work and can overlap; the others run in order, apart from the tasks that "The launch scope and the order across milestones" below lets start early.

How to read a task:

- It names the specification sections that define it. Read those sections and their rows in `SPEC-STATUS.md` first.
- **Physics-critical** means it changes a module listed in `CLAUDE.md`: its pull request says so and carries the verification table. **Seam** means it changes `apps/api/src/extensions.ts` or a call site, and is flagged the same way. **Sensitive** means a maintainer-only path (SPEC 18.5).
- **cut N** is the cut line of SPEC 20.2 (ADR-162): if time presses, the task moves to the first releases after launch, in that order, and its command shows greyed in the ribbon until it ships. **Never cut** marks the four things that may not slip.
- Every new load, support or analysis type lands with at least one verification case and a row in the coverage matrix of `VERIFICATION.md`. The cases each step owes are in SPEC 19.5.

### The launch scope and the order across milestones

**Accepted by the maintainer on 2026-12-10 (ADR-172).**

**What the gate delivers.** Phase 0 of SPEC 0.5 is the launch scope. The seven gate steps of SPEC 20.2 name most of it. The status map found 81 Phase 0 rows that are not fully built and that no gate step names; ADR-172 places each of them, as a task in the milestone it belongs to (M19.11 to M19.14, M20.13, M20.14, M21.7 to M21.13, M22.6, M23.5, M24.7 to M24.11) or in the list under "After the launch gate". When M19 to M24 are closed, every Phase 0 must-have of the specification is built except the rows on that list, and the specification's own "first releases after launch" items (the report's verification record, SPEC 12.2 row 14; email notifications, 10.6).

**No date drives this plan.** Tasks are ordered by what they depend on. The cut line (ADR-162) stays as written, and is applied only on the maintainer's word: until he says so, a cut-line task is built, last in its milestone.

**Lanes.** A task belongs to the lane whose files it mostly changes. Two tasks run side by side only when they are in different lanes and neither waits for the other.

| Lane | Files | Milestones it carries |
| --- | --- | --- |
| Interface | `apps/web/` | M19 shell, M20.10 and M20.11, M21's panels and results tools, M22 |
| Server | `apps/api/`, its migrations | M19.4, M19.6a, M19.7a, M19.7c, M19.8, M19.9, M19.13, M19.16, M23.2, M23.5, M24.4, M24.8, M24.9, M24.12 |
| Engine and physics | `worker/`, `verification/` | M19.6c, M19.6d, M20.1 to M20.9, M20.12, M21's deck and result work, M24.10 |
| Compute manager | the manager and `infra/` | M23.1, M23.4, M24.1, M24.3 |

Three things are single-file bottlenecks, so only one task at a time changes each, whatever its lane: the shared schemas in `packages/spec/schemas`, the deck generator with its load translation (`worker/clearfea_worker/deck/`), and the viewer (`apps/web/src/viewer/`). Every task also adds lines to `PROGRESS.md`, `SPEC-STATUS.md` and often `DECISIONS.md`; a task takes the next free decision record and migration numbers when its pull request opens, and renumbers before merge if another task took them first.

**What waits for what, across milestones.** The order inside a milestone is in its own "Order" line.

| Task | Waits for | Why |
| --- | --- | --- |
| Every interface task after M19.3 | M19.1, M19.2, M19.3 | The shell is rebuilt first, and every existing browser test must pass in it before anything is added (SPEC 21.3) |
| M19.6, M19.7, M20.3, M24.2, M24.4 | M19.4 | Examples live in the system space; a preparation is a space-owned record; deletion and the isolation suite follow the space policy |
| M20.1 | The maintainer confirms the engine's commit, which the session reads from the engine's repository, in M20.1a's pull request (SPEC 4.9, ADR-210) | The engine is folded in at one stated commit |
| M20.10 | M19.2, M20.3 | The Prepare ribbon needs the workspaces, and no Prepare command is wired before preparations exist |
| M21.1 on hexahedra, M21.7, M21.11 | M20.7 | Results on meshes that mix element types |
| M21.3, M21.9's face loads | M20.5 | A face-based load is written once, for both face types |
| M21.6 | M19.5, M19.7 | The Verification tab and visitor mode |
| M22 | M19.2; M22.2 also M19.7 | The touchpoints sit in the new shell |
| M23.3 | M20.4, M20.8 | The estimator needs rows for hexahedral meshes and for the engine's mesh jobs |
| M24.1, M24.3 | M20.4, M23.1 | The review is done with the engine inside the job container, on slot classes |
| M24.9 | M19.6, M21.6 | The nightly run refreshes the stored runs of examples and verification cases |
| M24.6 | Everything | The tag marks the launch scope |

**May start early.** These depend on little and are placed in M24 only because they belong to hardening: M24.7 (repository files), M24.8 (backups), M24.10 (CalculiX's own test decks), M24.4 (once M19.4 is merged), and a first draft of the limitations page of M24.5. M21.13 (the published benchmark cases) needs only today's workbench.

**Each milestone opens with a short planning pull request** that splits a task found too large, with no code. This section fixes the order between tasks; it does not replace that step. M19's was made on 2026-12-10 (ADR-173): where a task above is named without a letter (M19.2, M19.4, M19.6, M19.7), all of its parts are meant. M20's was made on 2026-12-11 (ADR-210), in the same way.

### M18: Gate step 1, seam and housekeeping

**Goal:** the extension seam exists with open defaults and every call site, usage is counted in seconds of solver time, and nothing in the code names a live site.

Housekeeping done before the tasks:

- [x] The contributor licence agreement replaces the DCO sign-off (ADR-147).
- [x] The documents are realigned to specification version 3.0: `README.md`, `CLAUDE.md`, ADR-148 to ADR-163, this plan, `PROGRESS.md`, `SPEC-STATUS.md`, `SESSION-PROMPTS.md`; the launch report is removed.

Tasks:

- [x] M18.1 **The seam's file, with no call sites.** `apps/api/src/extensions.ts` with the interfaces, the shared types and the open defaults of SPEC 17.14 and the capabilities shape of 17.15; `buildWorker(ext)` returning the Worker's `fetch` and `scheduled` handlers; `apps/api/src/index.ts` ends with `export default buildWorker(openDefaults)`. Nothing calls an interface yet, so behaviour does not change. The fast tier fails on an import of a private package name or of a path containing `commercial` (17.14 rule 6). `ARCHITECTURE.md` gains a section "Extensions". An ADR records the seam. Seam.
- [x] M18.2 **Call sites for people and jobs.** `abuse.checkSignUp` in the sign-in module's `user.create.before` hook, the allowlist check becoming the open default's answer; `entitlements.standing` at session creation and in `requireUser` for every route that edits or queues; `abuse.checkJob` and `entitlements.checkRun` in `queueRefusal`, after this repository's own limits; a SHA-256 of every uploaded geometry on its record, passed to `checkJob` (17.6, 18.4); `hooks.onUserCreated` and `hooks.onJobFinished`; `routes.mount` and `routes.scheduled` in `buildWorker`; `GET /api/capabilities` with everything optional off (17.15). The recording fake and the denying fake of 17.14 rule 8 with their suites. Seam.
- [x] M18.3 **Call sites for scheduling and machines.** `scheduler.admit` in `queueRefusal` (wired with M18.2, beside the two checks it follows, ADR-166 item 6; its `waitSeconds` is still unused); `scheduler.pick` and `scheduler.hostMayClaim` in `POST /internal/jobs/claim` and `POST /internal/hosts/check-in`, the atomic claim staying in this repository; `scheduler.load` behind a new `GET /api/load`; `provisioner.ensure` where `ensureMachines` is called today. The open defaults are the rules of SPEC 17.5 as built (ADR-112, ADR-121). Seam. Built as ADR-167.
- [x] M18.4 **Usage in seconds.** SPEC 15 and 0.8 item 6. The ledger's unit becomes integer seconds of solver time, with the conversion and its migration recorded as an ADR before the change (15.7 item 1); entry kinds use, return and grant; `grantSeconds(db, userId, seconds, reason, actor)` as the only way in from outside the billing module, with `hooks.onLedgerEntry`; the `SELF_HOSTED` switch retired and no refusal for a balance; the daily storage charge switched off, its measurement kept (15.6); the Wallet page becomes the Usage page; the forbidden words leave every user-facing string, with an automated check that finds none. The storage settings start at 2 GiB free and 14 days for raw output, by a migration of the two rows (ADR-164). Physics-critical (`apps/api/src/billing/`). Built as ADR-168 and ADR-169.
- [x] M18.5 **Production configuration as inputs.** `apps/api/scripts/productionConfig.mjs` takes the domain and the Worker name as inputs; nothing in the repository's code names a live site (SPEC 17.12).
- [x] M18.6 **Deploy your own.** SPEC 17.11, 17.12 and 18.5. `.github/workflows/deploy.yml` runs only by hand and deploys to whatever domain, Worker name, database and secrets the caller's own copy of the repository provides; nothing in the repository names a live site as a deploy target; `DEPLOYMENT.md` and `ADMIN_GUIDE.md` are guides for someone running their own server, and `SELF_HOSTING.md` states what self-hosting covers and does not; `infra/vps`'s example environment names no live site. The maintainer then deletes this repository's deployment secrets, variables and environment. Held for the maintainer's word (ADR-164) until 2026-12-10, when he retired the closed beta's site. Sensitive (`.github/`, `infra/`). Built as ADR-171.

Order: M18.1, M18.2, M18.3, M18.4, M18.5, one after another: each changes `apps/api/src/index.ts` or the files around it. M18.6 after them.

**Exit:** `make test` green with the three seam suites of SPEC 17.14 (open defaults, a recording fake, a denying fake); ledger tests green; an automated check finds none of the forbidden words in user-facing strings; no workflow in this repository can reach a live deployment.

### M19: Gate step 2, workbench shell

**Goal:** the interface is four workspaces drawn from one command registry, with a start page that carries examples anyone can open, and every owned record belongs to a space.

**Planned in detail on 2026-12-10 (ADR-173).** The numbers M19.0 to M19.14 stay. A task found too large for one pull request is split into parts with a letter (M19.2a to M19.2d); a reference elsewhere in this plan to M19.2, M19.4, M19.5, M19.6, M19.7, M19.11, M19.12, M19.13 or M19.14 means all of its parts. Two tasks are new, M19.15 and M19.16. That makes 34 tasks after M19.0.

How to read a task here: **Changes** is the modules it touches; **Implements** the specification sections; **Exit** what must be true before its pull request merges, beyond `make test`; **Waits for** the tasks that must be merged first. A task marked **reading N** follows item N of ADR-173, which the maintainer accepted on 2026-12-10 with the other fourteen; read the item before starting the task.

For every task of this milestone:

- A task that changes a screen ends with screenshots of each changed state in its pull request, light and dark, at 1280 × 800 and at 1920 × 1080 (reading 6).
- A task that changes `apps/web/` runs `make e2e` in its session before its pull request opens, and pastes the summary line. Where it moves or renames something a browser test finds by name, it changes that selector in the same pull request and lists each one; it removes no step and no assertion (reading 2).
- SPEC section 13 is the reference for every label, group and position. Nothing is renamed or invented.
- A task takes its decision record and migration numbers when it starts.

#### Before anything else

- [x] M19.0 **Browser-test tooling.** Move the pinned `@playwright/test` in `apps/web/package.json` and `pnpm-lock.yaml` to a version whose browser build the machines that run sessions carry, so that a session can run `make e2e` as CI does. No test changes; E-01 to E-12 pass as they are. Sensitive (a dependency manifest).

#### The shell (interface lane, one after another)

- [x] M19.1 **Command registry, with no visible change.**
  - Changes: a new module `apps/web/src/commands/`; `apps/web/src/layout/Ribbon.tsx` and `ResultRibbon.tsx`, which draw from it.
  - Implements: SPEC 13.3 (last paragraph). Every command the two ribbon components draw today is one entry: name, tooltip, icon, level, workspace, tab, group, planned or not, shortcut, and what it does. A control of the results ribbon that is a list or a number (the contour, the colours, the bands, the scale) is an entry too, with its control as what it does. The present five tabs are drawn from the registry through one layout table, which M19.2a removes.
  - Exit: a unit test finds every command of the two ribbons in the registry exactly once; the ribbon's labels, tooltips, groups and order, tab by tab, equal a record taken before the change; no file of `apps/web/e2e/` and no existing test of `apps/web/test/` changes; `make e2e` 12 of 12.
  - Waits for: M19.0.
- [x] M19.2a **The four workspaces and the switcher.** Never cut.
  - Changes: `apps/web/src/commands/`, `apps/web/src/layout/` (`Ribbon`, `ResultRibbon`, `AppHeader`, `Viewer` for its mode), `apps/web/src/App.tsx`, `apps/web/src/styles.css`.
  - Implements: SPEC 13.2 with its rules 1 to 4, and 13.3 for the commands that exist. Prepare, Model, Solve and Results, each with the tabs of 13.2; every existing command in the tab and group 13.3 gives it, under the name 13.3 gives it (reading 2); the Tools tab with the commands of 13.3 that exist today; the switcher in the title bar and Ctrl+1 to Ctrl+4; selecting a tree node moves to its workspace; the switcher carries the worst status mark of each workspace's nodes; a finished mesh offers Model and a finished run offers Results, and neither switches by itself. The tree, its marks and the panels are not changed.
  - Exit: unit tests show each existing command once, in the workspace, tab and group of 13.3 and under its name; a workspace change leaves the `SimulationSpec` byte for byte the same; each kind of tree node opens its workspace; the switcher's marks follow the tree's. The pull request carries the table from each present command to its place and name in 13.3. `make e2e` 12 of 12. The maintainer looks at the screenshots before it merges.
  - Waits for: M19.1.
- [x] M19.2b **The rest of the catalogue, greyed.** Never cut.
  - Changes: `apps/web/src/commands/`, `apps/web/src/layout/Ribbon.tsx`, `apps/web/src/styles.css`.
  - Implements: SPEC 13.2 rule 6, 13.3, 20.2 (cut line). Every command of 13.3 that M19.2a did not place becomes an entry. An item of the Planned column is drawn greyed with its "planned" tag and, on hover, the block it belongs to; the link to the roadmap is added by M24.11, which writes the roadmap. A launch command that is not built yet is drawn greyed without the tag until the task that builds it switches its entry on (reading 1). A cut-line command carries its cut number in the registry.
  - Exit: a unit test holds the catalogue of 13.3 as a table (workspace, tab, group, command, level, cut number, planned block) and finds the registry equal to it, entry for entry; no greyed entry starts anything; `make e2e` 12 of 12. The maintainer looks at the screenshots before it merges.
  - Waits for: M19.2a.
- [x] M19.2c **The layout of SPEC 13.1.** Never cut.
  - Changes: `apps/web/src/layout/` (`AppHeader`, `StatusBar`, `SettingsPanel`, a new dock), `apps/web/src/workbench/JobStrip.tsx`, `apps/web/src/App.tsx`, `apps/web/src/styles.css`.
  - Implements: SPEC 13.1. The title bar's app menu (start page, new, open, recent), project name, solver time used today, help and the user menu, which takes Profile, Usage, Admin and Sign out from the status bar; the ribbon collapsed to its tabs (Ctrl+F1); the viewer full screen (F11); the bottom dock with Messages (the problems the pre-run checks and failed jobs already report, with counts, filters and "Go to object", shown for 5 s and then as a count in the status bar) and Log (the open run's log); the status bar with units, selection feedback, the job strip and the engine versions. Left to the task that builds what they show: the notifications bell (M22.6), command search (M19.10), the meter and load indicator of a server's capabilities (M22.3), and the dock's Statistics, Quality and Issues (M20.9, M20.10).
  - Exit: unit tests for each region and for the keys; a message's "Go to object" opens the node it names; `make e2e` 12 of 12. The maintainer looks at the screenshots before it merges.
  - Waits for: M19.2b.
- [x] M19.2d **Simple and Advanced modes.**
  - Changes: `apps/web/src/commands/`, `apps/web/src/layout/`, `apps/web/src/setup/` (which fields a panel shows), `packages/spec/schemas/profile.schema.json` and the simulation view's shape (bottleneck: the shared schemas), `apps/api/src/routes/profile.ts`, `apps/api/src/db/profile.ts`, a migration for the preference and the override.
  - Implements: SPEC 0.6, 2.3, 13.2 rule 5. The mode is a preference of the user with an override per simulation, kept on the simulation's record and outside the `SimulationSpec` a run freezes, so that changing the mode never reads as a changed setup; Simple shows L1 commands and fields, Advanced all three levels; a node whose L2 or L3 setting differs from its default shows "advanced settings changed" in Simple mode; planned and not-yet-built items never show in Simple mode. The level of each field is the one its row of SPEC sections 2 to 12 gives. The keyword preview of 2.3 and 13.1 is not part of this task (reading 4).
  - Exit: unit tests render each workspace in both modes and find exactly the L1 entries in Simple; the badge appears when an L2 setting is changed and goes when it is set back; a simulation saved before this task opens unchanged; `make e2e` 12 of 12, run in Advanced mode and again in Simple mode for E-01.
  - Waits for: M19.2c.
- [x] M19.3 **Every existing browser test passes in the new shell, before anything is added to it.**
  - Changes: `apps/web/e2e/` (one new test), `docs/PROGRESS.md`.
  - Implements: SPEC 20.2 step 2 (exit test), 21.3, 19.5 (browser row: workspace switching).
  - Exit: `make e2e` on `main` after M19.2d, E-01 to E-12, with a list of every selector that M19.2a to M19.2d changed and the confirmation that no step or assertion was removed; a new browser test, E-13, that moves through the four workspaces by the switcher, the keys and the tree; a phase-end run on `main`, started by hand, green and linked in `PROGRESS.md`.
  - Waits for: M19.2d.
- [x] M19.15 **The tree's order and names** (new, reading 3).
  - Changes: `apps/web/src/layout/SimulationTree.tsx`, `apps/web/src/setup/spec.ts`, `apps/web/src/commands/` (which workspace a node belongs to).
  - Implements: SPEC 2.1 and the tree row of 13.1: an open simulation's nodes in the order Analysis settings, Geometry, Connections, Mesh, Materials, Supports, Loads, Solver, Runs, with thermal conditions in place of supports and loads for a thermal analysis. Saved selections, Output requests and preparations join the tree with the tasks that build them (M20.10, M21.9, M20.3). The project's lists of geometries and simulations stay as built (ADR-134).
  - Exit: unit tests for the order per analysis type; every mark and every panel opens as before; `make e2e` 13 of 13.
  - Waits for: M19.3.

#### Spaces, roles and sign-in (server lane, one after another, beside the shell)

- [x] M19.4a **Spaces: the decision record and the migration.** Sensitive (the data-access layer, a migration over every owned table).
  - Changes: `docs/DECISIONS.md` first; one migration in `apps/api/migrations/`; `apps/api/src/db/users.ts` and the sign-in module where a user is created; `apps/api/seed/`; `apps/api/test/`.
  - Implements: SPEC 14.2, 17.7 rules 1 and 3. The record is written before the migration and settles: the tables that are space-owned (project, folder, geometry, simulation, mesh, run, material, view, report, report options and figures, share link, and the job and ledger rows that name an owner); the id of the system-owned space and who owns it; how the system space is written when no signed-in user may write it (reading 8); what a file key is for a record of the system space; how a deploy is rolled back. The migration adds: a `spaces` table; a personal space for every user, with the user's id; the system-owned space; a space column on every space-owned table, filled from the owner. Nothing reads the new column yet, so no answer of the API changes (SPEC 17.7 rule 1: add, backfill, then switch). A new user gets a personal space when the user row is made.
  - Exit: the migration is tried, before the pull request opens, on a database seeded with realistic data: a script fills every owned table for several users (folders, projects in the trash, duplicated projects, meshes reused by two simulations, runs in every state, share links, ledger entries), and on the database a full `make e2e` leaves behind. A test applies the migrations up to the one before, seeds, applies this one and checks row by row that every record's space is its owner's personal space, that counts are unchanged and that every file key still resolves. The pull request states the row counts before and after. The existing isolation suite passes unchanged.
  - Waits for: M19.0. No change to `apps/api/src/extensions.ts` is expected, since a personal space's id is the user's id; if one is needed it is a seam task of its own, first.
- [x] M19.4b **Spaces: the policy function, and the data-access layer switched to it.** Sensitive (the data-access layer).
  - Changes: `apps/api/src/db/` (every module that names an owner; today 20 files), a new policy module there, `apps/api/test/isolation.test.ts`.
  - Implements: SPEC 14.2, 17.7 rules 2 and 3, 18.1. `can(user, action, record)` is the one place access is decided, and today answers "the user is the space's owner"; every query of the data-access layer scopes by space and asks it; the system-owned space is readable through the routes of M19.7a only and writable by no signed-in user.
  - Exit: the isolation suite passes with each of its checks unchanged, and gains: a record of another space is refused on every route and every file key; the system space refuses every write from a signed-in user, the admin included; a test fails if a query in `apps/api/src/db/` names an owned table without going through the policy. `make verify` (coarse tier) and `make e2e` green in the session.
  - Waits for: M19.4a.
- [x] M19.9 **Admin role.** Sensitive (who is an admin; the data-access layer).
  - Changes: a migration (`role` on `users`); `apps/api/src/db/users.ts`, `apps/api/src/routes/admin.ts`, `apps/api/src/routes/session.ts`, `apps/api/src/db/events.ts`; `packages/spec/schemas/admin.schema.json` and `session.schema.json` (bottleneck: the shared schemas); `apps/web/src/admin/`; `apps/api/seed/`; `docs/ADMIN_GUIDE.md`.
  - Implements: SPEC 16.1 items 1 and 2, 16.3. A `role` (user, admin) on the user record decides who reaches the dashboard; `ADMIN_EMAIL` only makes the first admin, at that address's sign-in while no admin exists. The dashboard gets no control that makes or removes an admin (reading 10). Cancel, re-queue and allowlist changes ask for a reason and write it to their audit event; a settings change and the pause switch take one and do not demand it (reading 11). An admin's change to their own record writes the same event as for any user.
  - Exit: API tests: a user without the role gets the same 404 as before; the first-admin rule fires once; each audited action stores its reason and refuses an empty one where a reason is required. E-08 passes with reasons typed.
  - Waits for: M19.4b.
- [x] M19.13a **Admin: reclassify a failure.** Physics-critical (`apps/api/src/billing/`). Sensitive (the usage ledger). Seam, if the return entry is told to `hooks.onLedgerEntry`.
  - Changes: `apps/api/src/billing/ledger.ts` (the one writer of a return entry), `apps/api/src/routes/admin.ts`, `apps/api/src/db/adminJobs.ts`, `packages/spec/schemas/admin.schema.json`, `apps/web/src/admin/JobsTab.tsx`.
  - Implements: SPEC 10.7, 16.1 item 2, 16.2 (Jobs and runs), 15.7. An admin reclassifies a failure of class user as a platform failure, with a reason; the job's solver time returns through one return entry of the ledger, at most one per job (ADR-168); the class and the reason show on the run. The other direction is not built (reading 12).
  - Exit: ledger tests: the return equals the job's use to the second, a second reclassify writes nothing, the user's total falls by exactly that, and the test that allows only `billing/ledger.ts` to write ledger rows still passes. The usage-ledger checks of `make verify` are run in the session and their table pasted in the pull request.
  - Waits for: M19.9.
- [x] M19.13b **Admin: grant time, and what the tabs still lack.** (ADR-191, no migration)
  - Changes: `apps/api/src/routes/admin.ts`, `apps/api/src/db/stats.ts`, `packages/spec/schemas/admin.schema.json`, `apps/web/src/admin/` (`UsersTab`, `OverviewTab`), `apps/web/e2e/e08-admin.e2e.ts`.
  - Implements: SPEC 16.2 (Users, Overview), 19.5 (browser row: the admin actions). Grant time on the Users tab, through `grantSeconds` with a reason and the admin as actor; the Users tab's sign-in provider and storage; active users today on the Overview. The dashboard shows a project's id and never its title (ADR-172).
  - Exit: API tests for the grant (one grant entry, the reason and the actor stored) and for each new column; E-08 extended to reclassify a failed job and grant time, and to read both in the events.
  - Waits for: M19.13a.
- [x] M19.8 **GitHub sign-in beside Google.** (ADR-192, no migration) Sensitive (sign-in). Seam (the open default's `signIn.providers`).
  - Changes: `apps/api/src/session/` (the Better Auth configuration and its settings), `apps/api/src/env.ts`, `apps/api/src/extensions.ts` (the open default lists the providers that are configured), `apps/api/src/routes/session.ts`, `apps/web/src/session/SignIn.tsx`, `docs/DEPLOYMENT.md`, `docs/SELF_HOSTING.md`.
  - Implements: SPEC 14.1, 17.15 (`signIn.providers`), 18.4. A provider is on when its client id and secret are set; the sign-in screen shows a button for each provider the capabilities list. GitHub's verified primary address is checked against the same allowlist, through `abuse.checkSignUp`, as Google's is; an address GitHub has not verified is refused. One address is one account, whichever provider it comes from, and only when both providers report it verified (reading 13).
  - Exit: API tests with GitHub's answers stubbed, as the Google tests stub Google's: an invited verified address signs in; an unverified one, and one not invited, are refused with an event; the same address through the second provider reaches the same user. The three seam suites pass. The guide names the callback address a server registers with GitHub.
  - Waits for: nothing but its turn in the server lane, after M19.13b.
- [x] M19.16 **What the API package's entry gives a server's own routes and hooks** (new). Seam. Sensitive (the extension seam, sign-in, the usage ledger's one door).
  - Changes: `apps/api/src/buildWorker.ts` (the package's entry), `apps/api/test/extensions.test.ts` and `apps/api/test/seam.ts`, `docs/ARCHITECTURE.md` section 14, `docs/DECISIONS.md`.
  - Implements: SPEC 17.14 (rule 1; `ExtraRoutes`), 15.7 item 5. The entry exports `buildWorker`, `buildApp`, `openDefaults` and the seam's types, and nothing else. So a server's own route under `/api/x/` cannot tell who is signed in, and an extension cannot call `grantSeconds()`, which rule 1 says it may. The entry also exports the sign-in gates (`requireUser` and `requireAccountHolder`, with the type of their context) and `grantSeconds` with the seam it takes. Nothing is moved or changed in the gates or in the ledger. SPEC 17.14 names `buildWorker` alone as what the package exports; its record adds these, as rule 7 asks of any addition to the seam.
  - Exit: in the recording fake's suite, a route the fake mounts under `/api/x/` behind `requireUser` answers a signed-in user with that user's id and a visitor with 401, and a fake grants time through the exported `grantSeconds`, which writes one grant entry and tells `onLedgerEntry`. The three seam suites pass, and so does the test that only `billing/ledger.ts` writes ledger rows.
  - Waits for: M19.0. May run early, at any time in the server lane, beside no task that changes `apps/api/src/buildWorker.ts` or the sign-in module (M19.7a, M19.8).

#### Start page, examples and visitor mode

- [x] M19.5a **Start page at `/app`.** (ADR-188: also keeps a project's description, migration 0048, since the dialog asks for one)
  - Changes: `apps/web/src/home/`, `apps/web/src/App.tsx`.
  - Implements: SPEC 13.4 (New, Recent and Projects, Usage, and the two tabs' frames), 13.8 (new-project dialog), 3.7 (the greyed card). New: Import a STEP file, Start from an example, and greyed Create in Triya CAD 3D. Recent and Projects as built in M14. Usage: solver time used today and this month, storage used. The new-project dialog asks for title, description, default unit system and the starting point. The Examples and Verification tabs are present and say that this server holds none yet, until M19.6b fills them.
  - Exit: unit tests for each area and the dialog; E-10 passes; `make e2e` green.
  - Waits for: M19.3. May run beside a server-lane task.
- [x] M19.5b **Project page.** (reading 7; ADR-198, no migration)
  - Changes: `apps/web/src/home/` or a new `apps/web/src/project/`, `apps/api/src/routes/projects.ts`, `apps/api/src/db/projects.ts`, `packages/spec/schemas/project.schema.json`.
  - Implements: SPEC 13.8 (project page): a project's geometries, simulations, a runs table (name, state, lane, duration, solver time used), reports, share links and an activity log read from what the server already records for the project.
  - Exit: API tests that the page's route answers for the owner only; unit tests for the tables; a screenshot of a project with runs in each state.
  - Waits for: M19.5a, M19.4b.
- [x] M19.6a **Examples: the manifest, the loader and the first example.** Sensitive (it writes to the system space; `infra/`; `.github/workflows/live-checks.yml`, which this task names).
  - Changes: `packages/spec/samples/` (`manifest.json`, the tutorial plate's model beside it), a schema for the manifest in `packages/spec/schemas/` (bottleneck: the shared schemas), `verification/harness/` (the loader), `apps/api/src/routes/` and `apps/api/src/db/` (a route that lists what the system space holds), `infra/stack.sh`, `.github/workflows/live-checks.yml` (a suite that loads the examples into the site typed in), `docs/ADMIN_GUIDE.md`, the Commands section of `CLAUDE.md`.
  - Implements: SPEC 13.4 ("Where examples live"). A definition is a STEP file, a setup, mesh settings, a saved view, one line on what it shows and the checks its result must meet. The loader runs each definition through the full platform path (upload, import, mesh, solve) into the system-owned space, as the record of M19.4a says it is written; a second load of an unchanged definition does nothing; a load whose checks fail keeps the stored run it had. It takes verification cases from `verification/cases/` in the same way (M19.6d uses that).
  - Exit: `make e2e`'s stack loads the tutorial plate and the list route names it with its stored run; its estimated solve time is at most 60 s by the estimator as it stands (the quick lane of SPEC 10.4); a failed check leaves the earlier stored run in place; no signed-in user can change what was loaded.
  - Waits for: M19.4b. Server lane, although its loader lives in `verification/harness/`.
- [x] M19.7a **Visitor mode: the routes.** Sensitive (routes without sign-in; the data-access layer). Seam (a call site: the routes follow the `visitorExamples` capability).
  - Changes: `apps/api/src/routes/` (new read-only routes), `apps/api/src/buildWorker.ts`, `apps/api/src/session/`, `apps/api/test/isolation.test.ts`.
  - Implements: SPEC 13.4 (visitor mode, item 4), 14.2, 17.15 (`visitorExamples`), 18.1. Read-only routes for a record of the system space: its geometry, setup, mesh, stored run, result files and report. They need no session where the capability is on, need a session where it is off, read nothing outside the system space and accept no write.
  - Exit: isolation tests: a visitor reads every part of an example and gets a refusal for every other route and every file key outside the system space; every method but GET and HEAD is refused on the new routes; with the capability off a visitor gets nothing and a signed-in user still reads. The three seam suites pass.
  - Waits for: M19.6a.
- [x] M19.7b **Visitor mode: the read-only workbench.** Never cut (the Examples tab needs it).
  - Changes: `apps/web/src/App.tsx` (the address `/app/s/<id>`), `apps/web/src/workbench/`, `apps/web/src/layout/`, `apps/web/src/setup/`, `apps/web/e2e/`.
  - Implements: SPEC 13.4 (visitor mode, items 1 and 2). An example opens in the real workbench with setup, mesh and stored results; the tree, every panel (read-only), the viewer, contours, probes, cut planes and the report download work; edit, Generate, Run and Copy open a prompt that reads "Sign in to copy and run this model". The wording from a server's capabilities is M22.2.
  - Exit: unit tests that no panel sends a write and that each of the four actions opens the prompt; a new browser test, E-14, in which a visitor opens the tutorial example read-only, reads a result and is prompted on Run.
  - Waits for: M19.7a, M19.3.
- [x] M19.6b **The Examples and Verification tabs.** Never cut.
  - Changes: `apps/web/src/home/`, `apps/web/src/App.tsx`, `packages/spec/samples/` (the picture of each example).
  - Implements: SPEC 13.4 (the two tabs), 19.6 (Where). A card per example: its picture, one line on what it shows, its analysis type and how long it takes to solve; a row per verification case the server holds: its reference value, the stored result and the difference, as numbers. Opening one goes to `/app/s/<id>`. A picture is a file beside the example's model, drawn from the example's saved view of its own stored result by a script of the browser tests and committed (reading 5). A visitor at `/app` sees these two tabs and a way to sign in, where the server serves visitors; otherwise the sign-in screen as today (reading 9).
  - Exit: unit tests for cards, rows and the empty state; E-14 starts from the start page; no verdict word in either tab (`apps/web/test/words.test.ts` extended to them).
  - Waits for: M19.5a, M19.7b.
  - **Done, 2026-12-10 (ADR-195):** the two tabs read `GET /api/examples` once; a card per example with its committed picture (drawn by `apps/web/e2e/pictures.e2e.ts` with `CLEARFEA_WRITE_PICTURES` set), a row per check of each verification case; a visitor at `/app` gets the two tabs and Sign in where the server serves visitors; Start from an example in the new-project dialog copies one (ADR-188 item 6). All twelve examples have their picture (M19.6c merged while it was open).
- [x] M19.7c **Copy to my projects.** Sensitive (the data-access layer).
  - Changes: `apps/api/src/db/duplicate.ts`, `apps/api/src/routes/projects.ts`, `apps/api/test/`, `apps/web/src/workbench/`, `apps/web/e2e/`.
  - Implements: SPEC 13.4 (visitor mode, item 3), 14.3 ("Copy from an example"). A signed-in user gets a private project in their own space with the example's geometry, setup, mesh and stored run, so results show at once; the copied run says which example it came from and counts no solver time. The files are copied under the user's own keys, as Duplicate copies them today, until M20.3 stores a file once (reading 14).
  - Exit: API tests: the copy is the user's alone and editable; the example is unchanged; no ledger entry is written; the copy survives the example's next refresh. E-14 continues: sign in, copy, the result shows without a job.
  - Waits for: M19.7b.
  - **Split, 2026-12-10 (ADR-184): the server half is built, the task is not done.** Built ahead of M19.7b, because it needs nothing of it: `POST /api/projects/examples/<exampleId>/copy` (`db/duplicate.ts` `copyExample`, `routes/projects.ts`), migration 0046 (`runs.copied_from`), `RunView.copiedFrom` and `ExampleCopyResponse` in the shared schemas, and the exit's four API tests (`apps/api/test/exampleCopy.test.ts`, with the isolation sweep). **Still open, after M19.7b merges:** the Copy to my projects command in the read-only workbench (`apps/web/src/workbench/`: it calls that route and opens the answer's simulation and run in Results; the run's panel says which example it came from) and E-14's steps (`apps/web/e2e/`: sign in, copy, the result shows without a job). The box stays unticked until both are in. **Done, 2026-12-10 (ADR-193):** the web half is built: the title bar's Copy to my projects copies at once for a signed-in user and opens the copy on its run's results, the run's panel says which example it came from, and E-14 copies the plate after signing in.
- [x] M19.6c **The other eleven examples.** (ADR-194, no migration)
  - Changes: `packages/spec/samples/` (models, their scripts, manifest entries), `docs/VERIFICATION.md` where an example covers a load no case covers.
  - Implements: SPEC 13.4 ("Examples at launch"): nozzle on a cylindrical shell, flanged pipe with a temperature gradient, lifting lug on a pad, saddle-supported vessel with contents, bracket with bolt holes, stepped shaft in torsion, cantilever frequencies, heat sink with convection, bimetal strip, two-body bonded assembly, rotating disc. Each made for this project by a script in the repository, each with a hand check of its main result stated in its definition. The nozzle ships without classification lines and the shaft on tetrahedra until M21.1 and M20.8 finish them (ADR-172).
  - Exit: the loader loads all twelve on the session's machine; each estimate is at most 60 s; each example's checks pass, and the table of example, check, expected and found is in the pull request. Two pull requests if one is too long to read: structural, then thermal and modal.
  - Waits for: M19.6a. Engine and physics lane: may run beside an interface task and a server task.
- [x] M19.6d **Verification cases as records of the system space.** (ADR-196, no migration)
  - Changes: `verification/harness/`, `infra/stack.sh`, `docs/VERIFICATION.md`.
  - Implements: SPEC 13.4 (Verification tab), 19.6 (Where, Open). The loader holds each case of `verification/cases/` and the two acceptance cases in the system space with its stored run on the coarse mesh, its reference value and the difference, so that the tab of M19.6b lists them and each opens read-only. The case page, copy-and-run and the comparison panel are M21.6. The loader also makes the report of each stored run it reports, examples and cases alike, as the system account, and waits for it before it reports the load, so that a visitor's report download (SPEC 13.4 visitor mode item 1) has a file to serve: until then the visitor routes answer that an example has no report yet (ADR-182 item 9).
  - Exit: the list route names all 30 cases and both acceptance cases after a load; `GET /api/visit/<id>/run/report/pdf` answers with the stored run's report for the tutorial plate and for each case; the differences equal those of the same `make verify` run; cases that cannot be shown to a user as they are (V-26 once M20.13 blocks its mesh, ADR-172) are listed with the reason.
  - Waits for: M19.6a. Engine and physics lane.
- [x] M19.14a **First-run experience.** (ADR-197, migration 0049)
  - Changes: `apps/web/src/home/`, `apps/web/src/workbench/` (the overlay), `apps/web/src/App.tsx`, `apps/api/src/db/profile.ts` and its route (whether the user has seen it), `apps/web/e2e/`.
  - Implements: SPEC 13.9. A first sign-in opens the start page on the Examples tab with the tutorial marked "start here"; opening it from that mark copies it into the user's projects and runs the guided overlay: geometry, material, support and load, Run, the result, the report. Every other open of an example is read-only (13.4). Empty states in every panel say what to do next.
  - Exit: unit tests for the overlay's steps and that it shows once; E-14 ends with a new user's first result through the overlay.
  - Waits for: M19.7c, M19.6b.
  - **Done, 2026-12-11 (ADR-197):** `users.first_run_seen_at` (migration 0049) records that the user was shown the overlay or chose not to follow it, read and set through the profile (`firstRunSeenAt`, `{ "firstRunSeen": true }`); a user who has not and has never opened a project finds the start page on Examples, the tutorial's card marked "start here" with Start here and No, thanks; Start here copies it and opens the copy on its geometry with the six-step overlay (`src/workbench/FirstRunOverlay.tsx`, `firstRun.ts`), which follows the user's own run to its result and ends on the report; the empty groups, Runs and the Usage page say what to do next. E-14 ends with Start here and the overlay through the user's own first result and the report.
- [x] M19.14b **The user guide for the new shell.** Done 2026-12-11 (ADR-207).
  - Changes: `docs/USER_GUIDE.md`, `docs/images/`, `apps/web/public/tutorial/`.
  - Implements: SPEC 13.9, 18.6 (User guide). The guide rewritten around the four workspaces and the tutorial example, with pictures taken by the browser tests; it no longer speaks of a closed beta.
  - Exit: every picture in the guide is written by `make e2e`; every help link of M19.12b resolves to a heading of the guide (a test); `apps/web/test/words.test.ts` passes on the guide.
  - Waits for: M19.14a, M19.12b.

#### Viewer and conventions (interface lane, after M19.3)

Only one task at a time changes the viewer (`apps/web/src/viewer/`, `apps/web/src/layout/Viewer.tsx`).

- [x] M19.11a **Selection filter.**
  - Changes: `apps/web/src/viewer/ModelView.ts`, `apps/web/src/layout/Viewer.tsx`, `apps/web/src/commands/`.
  - Implements: SPEC 3.3 (selection filter toolbar), 13.1 (viewer toolbar), 13.10 (Ctrl+B, F, E, P and 1 to 4; Ctrl+A; I). Bodies, faces, edges and vertices are picked by the filter, which is chosen by itself when only one applies; picking bodies and vertices is new. Selection information on I.
  - Exit: unit tests for each filter and key; a panel that asks for faces still gets faces; `make e2e` green (E-09 and E-11 pick edges and faces).
  - Waits for: M19.3.
- [x] M19.11b **Box select, invert and select other.**
  - Changes: `apps/web/src/viewer/ModelView.ts`, `apps/web/src/layout/Viewer.tsx`.
  - Implements: SPEC 3.3 (box select with direction; invert; select other), 3.5 (`b`). Left to right takes what is fully enclosed, right to left what is touched; Shift adds, Ctrl removes.
  - Exit: unit tests on a model with known faces for both directions, add, remove, invert and an occluded face.
  - Waits for: M19.11a.
- [x] M19.11c **Expand selection.** Done 2026-12-11 (ADR-201).
  - Changes: `apps/web/src/viewer/`, `apps/web/src/layout/Viewer.tsx`.
  - Implements: SPEC 3.3 (expand selection, L2): by tangent angle with its limit, and to faces of the same area, from the topology file as it is. "Same fillet radius" needs a radius per face, which today's topology file does not hold; it is finished with the Prepare ribbon (M20.10), on the topology the adapter writes (M20.2).
  - Exit: unit tests on a filleted block: the tangent chain and the same-area set are the faces counted by hand.
  - Waits for: M19.11b.
- [x] M19.11d **Hide, isolate, show all, and the views.** Done 2026-12-11 (ADR-202).
  - Changes: `apps/web/src/layout/Viewer.tsx`, `apps/web/src/viewer/ViewCube.tsx`, `apps/web/src/commands/`.
  - Implements: SPEC 3.5 (fit, views, hide, isolate, show, render), 13.10: `a` and F7 fit; `h`, F9, Ctrl+F9, Shift+F9, F8 and Shift+F8; F6 through the render modes; the numpad views; the Tools tab's Show all, Render mode and Named views.
  - Exit: unit tests for each key and command; hidden bodies stay hidden across a workspace change and are never left out of a mesh or a run.
  - Waits for: M19.11c.
- [x] M19.12a **Dark by default, the keyboard map and the remaining keys.** Done 2026-12-11 (ADR-203).
  - Changes: `apps/web/src/layout/theme.ts`, `apps/web/src/commands/`, a keyboard-map page, `apps/web/src/layout/`.
  - Implements: SPEC 13.11 (dark by default; a choice already stored in a browser stands), 13.10 (the keys not wired by M19.2a, M19.2c and M19.11: F2 rename, F3 find in tree, `g` generate mesh, `x` section cut), 18.6 (keyboard map), 13.3 (Tools, Help: Keyboard map). Every key is a field of its registry entry, and the keyboard-map page is drawn from the registry. N for a saved selection arrives with saved selections (M20.10).
  - Exit: a unit test finds every key of 13.10 that is built on exactly one entry, and the page listing the same; no key fires while a field is being typed in; a browser that already stored a theme keeps it; `make e2e` green.
  - Waits for: M19.11d.
- [x] M19.12b **The panel contract.** Done 2026-12-11 (ADR-204).
  - Changes: `apps/web/src/layout/SettingsPanel.tsx`, `apps/web/src/setup/` (`fields.tsx`, the panels, `useSimulation.ts`), `apps/web/test/`.
  - Implements: SPEC 13.7, 13.1 (settings panel): Enter saves, Esc discards, moving to another node saves; the field order of 13.7; a help link per field to the user guide. Today a panel saves shortly after each edit (ADR-027); the record of this task replaces that part of ADR-027.
  - Exit: unit tests per kind of panel: Esc restores the stored value, Enter and navigation store it, an invalid value is never stored; no setting lives only in a component (SPEC 13.12); `make e2e` green with the tests typing as a user would.
  - Waits for: M19.12a.
- [x] M19.12c **Typed units in numeric fields.** Physics-critical (`apps/web/src/units/`).
  - Changes: `apps/web/src/units/` (`QuantityInput.tsx` and the parser), `apps/web/test/units.test.ts`.
  - Implements: SPEC 13.7, 6.5: a numeric field accepts a value with its unit ("25 mm", "3 ksi") and converts it on Enter, with factors from `packages/spec/units.json` only.
  - Exit: unit tests convert every unit of the table in both directions against values worked by hand, refuse a unit of another quantity, and leave a bare number in the field's own unit; E-02 (mixed units) passes; the table of typed value, unit, stored SI value and expected is in the pull request.
  - Waits for: M19.12b.
- [x] M19.12d **Model info and the remaining tree marks.** Done 2026-12-11 (ADR-208). The suppressed mark names no body until Suppress body (M20.10) gives a body its switch.
  - Changes: `apps/web/src/commands/`, `apps/web/src/layout/SimulationTree.tsx`, `apps/web/src/setup/spec.ts`, a Model info panel.
  - Implements: SPEC 13.3 (Tools: Model info), 13.6 (suppressed; potential problem). Model info: bodies, faces, nodes and elements of the mesh in use, the analysis type, the unit system. A body left out of the solve shows the suppressed mark; a node that a warning of the Messages pane points at shows the orange outline. The "outdated" mark arrives with preparations (M20.3).
  - Exit: unit tests for both marks and for Model info against a known model.
  - Waits for: M19.12c, M19.2c.

#### Last

- [x] M19.10 **Command search.** cut 4. Done 2026-12-11 (ADR-209). Planned items are listed with their tag; the roadmap they open arrives with M24.11.
  - Changes: `apps/web/src/commands/`, `apps/web/src/layout/AppHeader.tsx`, `apps/web/e2e/`.
  - Implements: SPEC 13.5, 13.1 (title bar), 19.5 (browser row: command search). Ctrl+K searches every entry of the registry by name and by the words of its tooltip; choosing one moves to its workspace and starts it; a planned item is listed with its tag; Simple mode hides L2 and L3 entries.
  - Exit: unit tests for search, the move and the modes; E-13 gains a step that finds a command of another workspace and starts it.
  - Waits for: every other task of M19.

**Order.** M19.0 alone and first. Then two lines of work side by side:

- Interface lane, in turn: M19.1, M19.2a, M19.2b, M19.2c, M19.2d, M19.3, M19.15; then M19.5a, M19.7b, M19.6b, M19.14a; then M19.11a to M19.11d and M19.12a to M19.12d; then M19.14b.
- Server lane, in turn: M19.4a, M19.4b, M19.6a, M19.7a, then M19.9, M19.13a, M19.13b and M19.8, with M19.7c and M19.5b taken in between as soon as what they wait for is merged. The examples and visitor mode come before the admin's tasks because gate step 2's exit test needs them. M19.16 at any time, as its block says.

Across the lanes: M19.7b after M19.7a and M19.3; M19.6b after M19.5a and M19.7b; M19.7c after M19.7b; M19.5b after M19.5a and M19.4b; M19.14a after M19.7c and M19.6b; M19.14b after M19.14a and M19.12b. M19.6c and M19.6d are in the engine and physics lane and may run at any time after M19.6a. M19.10 last.

**Side by side.** A task of the interface lane, a task of the server lane and M19.6c or M19.6d may run at once. Within the interface lane, a task that changes only the start page or the project page (M19.5a, M19.5b, M19.6b) may run beside one that changes the viewer or the panels (M19.11, M19.12), since they share only the address table of `apps/web/src/App.tsx` and `styles.css`; the second to merge merges `main` first (reading 15). No two tasks change `packages/spec/schemas` at once: M19.2d, M19.9, M19.13a, M19.13b, M19.5b and M19.6a each do. M19.4a and M19.4b run beside no other task that changes `apps/api/src/db/`.

**Flags.** Physics-critical: M19.12c (`apps/web/src/units/`), M19.13a (`apps/api/src/billing/`). The usage ledger: M19.13a; M19.13b calls `grantSeconds` and writes no ledger row itself. Seam: M19.16 (what the package's entry exports), M19.8 (the open default of `signIn.providers`), M19.7a (a call site of the capabilities), M19.13a if the return entry is told to the ledger hook. Sensitive: M19.0, M19.4a, M19.4b, M19.6a, M19.7a, M19.7c, M19.8, M19.9, M19.13a, M19.16.

**Cut line and never cut.** Never cut: the workspace shell (M19.2a to M19.2c, M19.3) and the Examples tab (M19.6a to M19.6c, M19.7a, M19.7b). Cut 4: M19.10, last. No task of M19 builds something the specification places after launch.

M19.6a builds the manifest and the route from a definition to a stored run; M19.6c adds every example today's workbench can solve as specified. Two examples need what later tasks build: the nozzle's classification lines arrive with M21.1 and the stepped shaft's hexahedral mesh with M20.8. Until then they ship in the form today's workbench solves (the nozzle without lines, the shaft on tetrahedra), and each of those tasks finishes its example. The pictures are saved views of each example's own stored result unless the maintainer supplies artwork.

**Exit:** every existing browser test passes in the new shell; a visitor opens an example read-only and is prompted on Run; sign in and copy; isolation tests pass with spaces and the system space.

### M20: Gate step 3, Prepare

**Goal:** geometry preparation and meshing run on the engine behind one adapter, bodies that can be swept are meshed with hexahedra, and a mesh carries a quality verdict before anything is solved.

**Planned in detail on 2026-12-11 (ADR-210).** The numbers M20.1 to M20.14 stay. A task found too large for one pull request is split into parts with a letter; a reference elsewhere in this plan to M20.1 to M20.10 or M20.13 without a letter means all of its parts. One task is new, M20.15, the browser test of SPEC 19.5's "split, hex mesh, run". That makes 40 tasks; M20.16, four faults found on `main`, and M20.17, the fast tier's time limit, were added on 2026-12-12, making 42; M20.18a, M20.18b, M20.19 and M20.20, robustness on generated parts and on files from outside the project, were added the same day (ADR-239), making 46. M20.21, a sign-in fault seen on a server's verification run, was added the same day (ADR-240), making 47. M20.22, leaving a file's loose faces out, was added the same day at the maintainer's word (ADR-243), making 48. M20.23, the two largest causes of pilot models failing through the adapter, was added the same day (ADR-244), making 49. M20.24, unreliable tests and small leftovers, was added on 2026-12-13 (ADR-247), making 50. M20.25, parts too large to mesh at the default fineness, was added the same day (ADR-248), making 51. M20.26, imprinting touching bodies at import, was split from M20.13a the same day (ADR-249 item 8), making 52. M20.27, swapping a bond's sides, was split from M20.13b the same day (ADR-250 item 6), making 53. M20.28, two faults E-16 found, was added the same day (ADR-252), making 54. M20.29, a Warning at Run for bodies meshed without proximity capture, was added the same day (ADR-254), making 55. M20.30, E-06 on a faster machine (ADR-256), M20.31, a shorter fast tier (ADR-257), and M20.32, the faults that still stopped pilot parts from meshing (ADR-259), were added the same day, making 58. M20.33, three faults of damaged files that the generated families found, was added on 2026-12-14 (ADR-262), making 59. M20.34, imports that never finished, the first cause the generated families found, was added the same day (ADR-264), making 60. M20.35, the acknowledgement of a mesh's warned elements asked only above a share of the mesh, was added the same day at the maintainer's word (ADR-265), making 61. M20.36, the same acknowledgement asked when one body of an assembly is warned above a share of its own elements, was added the same day after M20.35's second reading (ADR-266), making 62. M20.37, the hand-over's limit loosened for very small edges and faces, was added the same day at the maintainer's word (ADR-267), making 63. M20.38, loose faces beside the solids left out at import with a note, was added the same day at the maintainer's word (ADR-268), making 64. M20.39, a check of every finished mesh's volume against its geometry's, the first fix the generated families queued, was added on 2026-12-15 (ADR-269), making 65. M20.40, a model too large to mesh refused before its volume mesh is made, was added the same day (ADR-270), making 66. M20.41, the curving rule's fault that M20.39's check refuses, mended at its cause, was added the same day (ADR-271), making 67. M20.42, a linear mesh of a round body that M20.39's check refuses at the default curvature angle meshed again finer, was added on 2026-12-16 (ADR-272), making 68. M20.43, a count from the surface mesh that refuses a body the engine undercounts before its volume mesh, was added the same day (ADR-274), making 69. M20.44, a hollow body read as a filled one from a damaged file and the other references of the wrong kind in what a file's bodies are made of, was added the same day (ADR-277), making 70. M20.45, a file whose faces the STEP reader closed across a gap imported when the gap is small and refused as the file's when it is wide, was added the same day (ADR-281), making 71. M20.46, curved elements that fail the gate at faces smaller than the mesh and where Gmsh put a mid-side node on the far side of a face, was added the same day (ADR-283), making 72.
M20.48, a file's length unit read by the names exporters give it and from the contexts its bodies are written in, and the areas and volumes it declares compared in their own unit, was added the same day (ADR-287), making 73. M20.49, the validation properties a file declares compared with what each describes (the part's solids, its loose surfaces, or what a model does not hold) and a body in a context of no length unit beside a declared one refused at import, was added the same day (ADR-290), making 74. M20.50, a mesh with 20-node hexahedra held to the solvers' limits and estimated by what its nodes were measured to need, was added the same day (ADR-292), making 75.

How to read a task here: **Changes** is the modules it touches; **Implements** the specification sections; **Exit** what must be true before its pull request merges, beyond `make test`; **Waits for** the tasks that must be merged first. A task marked **reading N** follows item N of ADR-210, which the maintainer accepted on 2026-12-11 with the other twelve; read the item before starting the task. **Group** names the part of the engine and physics lane a task belongs to (reading 8): A, the adapter and the engine (`worker/clearfea_worker/prep/`, `geometry/`, `meshing/`, `worker/mesh0_mesher/`, `verification/corpus/`); D, the deck generator (`worker/clearfea_worker/deck/`); R, the result reader (`worker/clearfea_worker/results/`).

For every task of this milestone:

- A task that changes a physics-critical module writes its verification cases of SPEC 19.5 and its hand calculation first, sees them fail, and pastes the verification table in its pull request. The adapter, `worker/clearfea_worker/prep/`, is physics-critical (CLAUDE.md), so every task that changes it is.
- The deck generator stays the only writer of solver input. The engine's own `.inp` writer is a test-only check and is never on the path to a run (SPEC 4.9).
- The engine is reached only through the adapter. Nothing outside `prep/` imports `mesh0_mesher` (a test, from M20.2a on).
- Nothing of SPEC 4.12 is reachable from the API or the ribbon, and no wedge element is written at launch (SPEC 4.10, 5).
- A task that changes a screen ends with screenshots of each changed state, light and dark, at 1280 × 800 and 1920 × 1080 (ADR-173 reading 6), and runs `make e2e` in its session before its pull request opens, as M19's tasks did.
- A task takes its decision record and migration numbers when it starts.

#### The engine and the adapter

- [ ] M20.1a **Fold the engine in, connected to nothing.** Group A. Sensitive (the dependency manifests, the worker image, a licence change). Reading 3, reading 5.
  - Changes: a new package `worker/mesh0_mesher/`; `worker/pyproject.toml`, `worker/uv.lock`, `worker/Dockerfile`; `worker/tests/` (the engine's unit tests, in a folder of their own); `verification/corpus/` and a `make corpus` target; `docs/prep/` (the engine's architecture, decisions and wave result documents); `docs/DECISIONS.md`.
  - Implements: SPEC 4.9 (what is folded in, pinned versions), 19.5 (engine corpus tier), 21.1 items 6, 7 and 9. The engine's package at the commit where its Wave D gate run was merged, read from the engine's repository by the session and confirmed by the maintainer in the pull request, with no edit beyond the SPDX header `AGPL-3.0-or-later` (the maintainer, its sole author, states the relicensing in the pull request). Its web service, job store, accounts and pricing are left out as reading 5 says; its `.inp` writer stays, in its tests only; its browser engine is not carried. Its dependencies pinned as the engine ran on them (Gmsh stays 4.15.2; `cadquery-ocp-novtk` 8.0.1.1.0 and `mmgpy` 0.18.0 with SciPy, exactly). The engine's unit tests join `make test` if the fast tier stays under five minutes with them, and otherwise run with `make corpus`. `make corpus` runs the corpus through the engine alone and writes a results file. Nothing in `clearfea_worker` imports the engine.
  - Exit: `make test`, `make verify` (coarse tier) and `make e2e` pass unchanged; the worker image's size before and after is in the pull request; `make corpus` runs on the committed corpus in the session and its table is in the pull request; a test fails on any import of `mesh0_mesher` from `clearfea_worker`; the decision record names the commit, the versions, what was left out, the licence change and that the browser engine is not carried.
  - Waits for: M19.1 (merged); the maintainer's confirmation of the commit, in the pull request.
- [x] M20.1b **The corpus tier in the phase-end run.** Done 2026-12-12 (ADR-241). Compute manager and infra lane. Sensitive (`.github/workflows/phase-end.yml`, which this task names). Reading 3, reading 4.
  - Changes: `.github/workflows/phase-end.yml`, `Makefile`, `verification/corpus/` (the fetch list of the pilot models with their pinned sources and hashes, the baseline file), `docs/VERIFICATION.md`.
  - Implements: SPEC 19.5 (engine corpus tier), 20.5 ("a milestone closes on a green verification, corpus and browser-test run"), 21.1 items 6 and 7. The phase-end run gains a corpus job: the engine's unit tests, the committed corpus and the pilot models, fetched at run time by their pinned hashes and never committed; it fails on a regression against the baseline file. The corpus runs inside a session's time only on the committed corpus; the pilot models run on GitHub. A second pass runs the committed corpus inside today's light lane (1 CPU, 4 GB) and records which parts do not finish there, for M23.1's slot table.
  - Exit: a phase-end run started by hand on the branch is green, linked in the pull request, with the corpus table (part, import, preparation, mesh, verdict, time, in the light lane or not) and the engine-alone pilot figure; the baseline file is the table of that run.
  - Waits for: M20.1a.
- [x] M20.17 **A time limit on the fast tier that fits it** (added 2026-12-12: the limit of 10 minutes cut the fast tier on `main` and on open pull requests with nothing failing). Done 2026-12-12 (ADR-230). Compute manager and infra lane. Sensitive (`.github/workflows/fast.yml`, which this task names, and nothing else under `.github/`).
  - Changes: `.github/workflows/fast.yml` (`timeout-minutes` and its comment only), `CLAUDE.md` (the Commands section's line on CI), `docs/DECISIONS.md`, `docs/PROGRESS.md`.
  - Implements: the CI gate of SPEC 19.1 (tiers D and E run on every pull request) and CLAUDE.md's testing rules, unchanged in what they run: the job's time limit is measured from recent runs and set with headroom, so a run is stopped only when it hangs. No test is skipped, moved or dropped.
  - Exit: the fast tier finishes inside the new limit on the task's own pull request; the run times measured are in the record.
  - Waits for: nothing.
- [x] M20.2a **The adapter, and the import job through the engine.** Done 2026-12-11 (ADR-215). Group A. Physics-critical (`prep/`). Bottleneck: the shared schemas.
  - Changes: a new module `worker/clearfea_worker/prep/`; `worker/clearfea_worker/jobs.py` (the import handler); `worker/clearfea_worker/geometry/` (the import moves behind the adapter); `packages/spec/schemas/geometry.schema.json` (the topology file's new fields); `docs/ARCHITECTURE.md` sections 3 and 7.
  - Implements: SPEC 4.9 (how a job runs, items 1 to 4; identity; units), 3.1 (STEP read through the engine's kernel with names and product structure; body naming), 3.6. The adapter writes the engine's job folder, starts the engine's worker as a child process, one per job, turns its progress lines into the job's stage and log, and writes ClearFEA's own files: `topology.json` (each body, face and edge with its tag and its fingerprint: centre, size, surface type, neighbours; a face's radius where it has one), the display mesh. Every hand-over is verified (volume, area or length and centre of every entity within 1e-9); a mismatch stops the job as a platform fault. Units are converted to metres in the adapter only. The allow-list of 4.12 refuses every held-back input and capability.
  - Exit: every verification case and every example imports through the engine with the same bodies, faces and edges as before, counted and compared by a test; a hand-over mismatch fails the job as a platform fault (a test with a tampered file); `make verify` (coarse tier) and `make e2e` green; the examples and cases are loaded again with `--force` in the session and their checks pass.
  - Waits for: M20.1a.
- [x] M20.2b **The check report, the sweep class per body, and the healing options.** Done 2026-12-11 (ADR-218). Group A. Physics-critical (`prep/`). Bottleneck: the shared schemas.
  - Changes: `worker/clearfea_worker/prep/`, `packages/spec/schemas/geometry.schema.json`, `apps/api/src/routes/geometries.ts` (the healing options an import takes).
  - Implements: SPEC 3.1 (healing options, chosen per import, with the engine's defaults), 3.2 (the eight checks of the geometry check panel, with the engine's thresholds where they differ, and their severities), 4.10 (the sweep class of every body: one-to-one, stacked, revolve, blocks, or none with the reason and the faces in the way), 4.5 (the small-feature list). All of it is written into `topology.json`; nothing is shown yet (M20.10a).
  - Exit: unit tests on project models for each check's severity, and for the sweep class of a plate, a stepped shaft, a ring, an L-bracket and a body with none, with its reason; an invalid shape and an open sheet block, as 3.2 says.
  - Waits for: M20.2a.

#### Preparations

- [x] M20.3a **The preparation record.** Done 2026-12-11 (ADR-211, migration 0050). Server lane. Sensitive (the data-access layer, a migration). Reading 7.
  - Changes: `docs/DECISIONS.md` first; one migration in `apps/api/migrations/` (a `preparations` table, space-owned; `simulations.preparation_id`); `apps/api/src/db/` (a module for preparations, through the policy of M19.4b), `apps/api/src/routes/geometries.ts` and the import's completion (a geometry's first preparation); `apps/api/test/isolation.test.ts`, `apps/api/test/spaces.test.ts`.
  - Implements: SPEC 3.8 (the table of records; rule 1), 14.2, 17.7 rules 1 and 3. Every geometry has a first preparation, made by the import: its recipe holds only the healing options, its result is the model as imported. The migration gives every existing geometry its first preparation from its stored import result and points every simulation at it. Nothing a user sees changes.
  - Exit: the migration tried on a database seeded with realistic data, as M19.4a's was, with the row counts before and after in the pull request; a test that every simulation points at a preparation of its own geometry; the isolation suite gains a preparation of another space refused on every route; `make e2e` green.
  - Waits for: M19.4b (merged).
- [x] M20.3b **The prep recipe and the `prepare` job, in the worker.** Done 2026-12-11 (ADR-221). Group A. Physics-critical (`prep/`). Bottleneck: the shared schemas. Reading 5, reading 6.
  - Changes: `packages/spec/schemas/prep-recipe.schema.json` (new, version 1) and its generated TypeScript and Pydantic; `worker/clearfea_worker/prep/` (the recipe's translation into the engine's, the `prepare` handler, the preview); `worker/clearfea_worker/jobs.py`.
  - Implements: SPEC 3.8 rules 2 to 5. The recipe as a versioned document whose steps name their targets by fingerprint, with the tag as a hint; unknown kinds, unknown fields and other versions refused. The `prepare` job applies a recipe to the geometry and writes the new preparation's result as the import does (topology with fingerprints, check report, sweep classes, display mesh, the kernel's model file); a preview applies it without storing, with before and after counts of bodies, faces and edges and the entities a step would remove.
  - Exit: the preparation cases of SPEC 19.5 that need no re-mapping: the same recipe on the same geometry gives the same preparation, byte for byte; every hand-over verifies its tags; a split's preview counts equal its result's; an unknown kind, field or version is refused with its name.
  - Waits for: M20.2b.
- [x] M20.3c **Prepare jobs in the API, and the preparations history.** Done 2026-12-11 (ADR-224, migration 0052). Server lane. Sensitive (the data-access layer, a migration over the jobs table). Seam (`JobType`, which the seam's interfaces take, gains `prepare`). The usage ledger, where the job types it counts are listed.
  - Changes: a migration rebuilding `jobs` with `prepare` among its types; `packages/spec/schemas/jobs.schema.json` (bottleneck: the shared schemas); `apps/api/src/routes/` (preview and apply a recipe; list a geometry's preparations; make one current), `apps/api/src/db/`, `apps/api/src/billing/` only if the counted types are listed there; `worker/clearfea_worker/manager/config.py` (`prepare` in the light lane).
  - Implements: SPEC 3.8 rules 4 and 8, 17.4 (job `prepare`), 10.7. A prepare job runs in the light lane, draws no solver time and passes the seam's `checkJob` and `admit` like any job; a geometry's preparations are listed with their step lists, and any of them can be made current again.
  - Exit: API tests for each route, for the owner only; a prepare job writes no ledger entry (the ledger tests); the three seam suites pass with a prepare job; the jobs migration tried on seeded data with counts before and after.
  - Waits for: M20.3a, M20.3b.
- [x] M20.3d **Re-mapping between preparations.** Done 2026-12-12 (ADR-228, migration 0056). Group A and server lane. Physics-critical (`prep/`). Bottleneck: the shared schemas.
  - Changes: `packages/spec/schemas/simulation.schema.json` (a fingerprint on every assignment), `apps/web/src/setup/` where an assignment is made (the fingerprint is stored with the tag), `worker/clearfea_worker/prep/` (the matcher, through the engine's re-mapping code), `apps/api/src/routes/` and `apps/api/src/db/` (the mapping report stored; accepting it moves the simulation).
  - Implements: SPEC 3.4 rules 1 to 4 and 6, 3.8 rule 6. Every assignment stores its tag and its fingerprint; an assignment saved before this task gets its fingerprint from the preparation's topology when it is read. A new preparation runs the matcher for every simulation of the geometry (name, then tag where the step left the entity untouched, then fingerprint), writes a report of Matched, Ambiguous and Unmatched, and moves a simulation only when the user accepts; the old preparation stays.
  - Exit: the preparation cases of SPEC 19.5 that re-map: a split and a merge of faces carry loads, supports, bonds and mesh controls as their reports say; an ambiguous item is never moved without a click; a simulation saved before this task opens unchanged.
  - Waits for: M20.3c.
- [x] M20.3e **Files stored once.** Server lane. Sensitive (the data-access layer, file keys). Reading 12.
  - Changes: `apps/api/src/db/` (file keys), `apps/api/src/routes/geometries.ts`, `apps/api/src/db/duplicate.ts` (Duplicate and Copy from an example store nothing twice), a migration if a reference count is kept, `apps/api/test/isolation.test.ts`.
  - Implements: SPEC 17.6 (files stored once by content hash), 14.3 ("a copy stores nothing twice"), ADR-173 reading 14 (which this task ends). Storage a user is shown counts what their records name, as today.
  - Exit: API tests: two uploads of one file store one object; a copy of an example stores no file; removing one record keeps the file the other names; the isolation suite: no route reaches a file through a hash, only through a record the policy lets the user read.
  - Waits for: M20.3a.

#### Meshes

- [x] M20.4a **Volume mesh version 3.** Done 2026-12-11 (ADR-212). Groups D and R, and the viewer (bottlenecks: the deck generator and the viewer; it runs beside no task that changes either). Physics-critical (`deck/`, `results/`).
  - Changes: `packages/spec/volume-mesh.md`, `docs/DECISIONS.md`; `worker/clearfea_worker/meshing/volume.py` (writer and reader); the readers in `worker/clearfea_worker/deck/` and `worker/clearfea_worker/results/`; `apps/web/src/viewer/section.ts`, `threshold.ts`, `resultExport.ts`.
  - Implements: SPEC 4.9 (volume mesh, version 3): the table of element blocks, one per body, each with its type code (C3D4, C3D10, C3D8, C3D20) and nodes per element; face entries with a local face numbered per element type; the interfaces between bodies with the finer side; type codes for wedges reserved. Today's mesher writes version 3 with tetrahedral blocks; every reader reads versions 1, 2 and 3 and refuses a hexahedral block with a plain message until M20.5a, M20.7a and M20.7b read them.
  - Exit: a stored run with a version 2 mesh still opens, cuts and exports (a test with a committed version 2 file); a version 3 mesh of every verification case gives the same deck, byte for byte, as its version 2 mesh did; `make verify` (coarse tier) and `make e2e` green.
  - Waits for: nothing. May start at once.
- [x] M20.4b **The mesh job through the engine.** Done 2026-12-11 (ADR-223, migration 0051). Group A, and the server lane's mesh records. Physics-critical (`prep/`). Reading 7.
  - Changes: `worker/clearfea_worker/prep/`, `worker/clearfea_worker/jobs.py` (the mesh handler), `worker/clearfea_worker/meshing/` (today's mesher retired from the path), `apps/api/src/db/meshes.ts` (a mesh belongs to a preparation; the reuse key).
  - Implements: SPEC 4.9 (the `mesh` handler through the adapter), 3.8 rule 5, 4.8. The mesh job loads the preparation's model and verifies it against the stored topology before meshing; a mesh belongs to a preparation and is reused by any run whose preparation hash and mesh-settings hash match; a change of either marks the mesh out of date. Today's mesh settings (maximum size, order, local sizes) are passed to the engine as they are. Tetrahedra only.
  - Exit: `make verify` (full tier, in the session) passes with meshes from the engine, its table in the pull request with the change in element counts per case; a geometry imported before the engine either meshes or fails with the message of reading 7; the examples and cases are loaded again with `--force`.
  - Waits for: M20.2a, M20.3a, M20.4a.
- [x] M20.4c **The sizing set.** Done 2026-12-12 (ADR-226, migration 0054). Group A. Physics-critical (`prep/`). Bottleneck: the shared schemas.
  - Changes: `packages/spec/schemas/simulation.schema.json` (mesh settings), `worker/clearfea_worker/prep/`, `packages/spec/src/prerun.ts` where a setting is checked.
  - Implements: SPEC 4.1 (fineness 1 to 10 with the engine's mapping; presets Mechanical and Nonlinear; curvature and proximity capture; growth; order), 4.2 rows of Phase 0 (global maximum and minimum size, curvature angle, growth, the volume algorithm at L3; local size on body, face, edge, vertex and saved selection, hard or soft, finer wins; edge divisions; sphere and box regions; gap refinement). A simulation saved before this task reads its maximum size as a Custom global maximum. Nothing is shown yet (M20.10f).
  - Exit: unit tests for the fineness mapping at steps 1, 5 and 10 and each preset; a mesh made with each control on a project model, with the element count it changes in the pull request; a simulation saved before this task meshes as it did.
  - Waits for: M20.4b.

#### Hexahedra

- [x] M20.5a **Hexahedra in the deck generator: elements and structural face loads.** Done 2026-12-11 (ADR-214). Group D. Physics-critical (`deck/`, `deck/loads/`).
  - Changes: `worker/clearfea_worker/deck/` (`elements.py`, `generator.py`, `deck/loads/`), `worker/tests/` (Tier E unit tests, deck snapshots), `docs/VERIFICATION.md`.
  - Implements: SPEC 4.10 (platform work items 1, 2 and 5), 5 (C3D20R by default, C3D20 at L3; never C3D8 or C3D8R by default). The hexahedron's node order and six local faces; every structural face-based load and support of Sections 8 and 9 on hex faces: pressure, force on a face, hydrostatic pressure, remote force and moment, elastic support, and the supports written on face node sets; consistent nodal forces on an 8-node face, whose corner nodes carry a negative share under uniform traction; a Warning for a point or edge load on a C3D20R body. Tested on hand-built version 3 meshes, since no mesher makes hexahedra yet.
  - Exit: one closed-form unit test per load and support on a hex face (sign, units, face numbering, consistent nodal forces), exact to numerical precision; a deck snapshot per face-based load on hex faces, each with its reason in the pull request; a patch test on hexahedra solved by CalculiX in the session; tetrahedral decks unchanged, byte for byte.
  - Waits for: M20.4a.
- [x] M20.5b **Hexahedra in the deck generator: thermal conditions.** Done 2026-12-11 (ADR-217). Group D. Physics-critical (`deck/loads/heat.py`). Reading 1 for linear hexahedra only.
  - Changes: `worker/clearfea_worker/deck/loads/heat.py`, `deck/generator.py`, `worker/tests/`.
  - Implements: SPEC 4.10 item 1 for the thermal conditions (convection, heat flux, heat flow, radiation, temperature on a face) on hex faces; thermal stress on hexahedra. No linear hexahedron (C3D8I) at launch (reading 1): a linear thermal mesh stays tetrahedral.
  - Exit: a closed-form unit test per thermal condition on a hex face; a deck snapshot per condition; the thermal slab and hollow cylinder cases of 19.5 written, run on hand-built hex meshes in the session; tetrahedral decks unchanged.
  - Waits for: M20.5a.
- [x] M20.6a **Hexahedra in bonds.** Done 2026-12-11 (ADR-219). Group D. Physics-critical (`deck/loads/tie.py`).
  - Changes: `worker/clearfea_worker/deck/loads/tie.py`, `worker/tests/`, `verification/cases/` (two cases).
  - Implements: SPEC 4.10 item 3, 7.1 ("swept hex bodies join tet bodies through this same mechanism"). A bond is written as equations between the finer side's nodes and the coarser side's faces, with the shape functions of an 8-node quadrilateral face beside those of the 6-node triangle; the finer side is read from the version 3 interfaces table.
  - Exit: the hex-to-tet cases of 19.5 (a bar in uniform tension and a cylinder under pressure, half swept hex and half tet10): stress continuity across the joint within 2 % away from the interface and reaction balance within 0.1 %, on hand-built meshes in the session and through the full path once M20.8a merges; tet-to-tet bond decks unchanged.
  - Waits for: M20.5b.
- [x] M20.6b **Shared faces instead of bonds, per group.** Done 2026-12-12 (ADR-238). Groups A and D. Physics-critical (`prep/`, `deck/`). Reading 6.
  - Changes: `worker/clearfea_worker/prep/` (the share-topology step and conformal meshing of a group), `worker/clearfea_worker/deck/` (no bond inside a group), `verification/cases/`.
  - Implements: SPEC 3.3 (share topology, per group), 7.1 ("Shared faces instead of bonds"), 3.8 rule 2. A group of bodies set to share topology is imprinted and meshed with common nodes on its shared faces, and no bond is written inside it; a group that holds a swept body is refused with the reason, since hex and tet bodies cannot share nodes.
  - Exit: a two-body bar meshed as a group gives the same answer as the one-body bar, within Tier A; the deck of a group has no equation inside it; a group with a hex body is refused with its reason.
  - Waits for: M20.6a, M20.3b, M20.4b.
- [x] M20.7a **Hexahedra in the result reader.** Done 2026-12-11 (ADR-216). Group R. Physics-critical (`results/`).
  - Changes: `worker/clearfea_worker/results/` (`frd.py`, `fields.py`, `surface.py`, `summary.py`), `packages/spec/result-fields.md`.
  - Implements: SPEC 4.10 item 4 (fields, exterior surface on meshes that mix C3D10 and C3D20R), 11.6, 11.10. The exterior surface of a hexahedral block as triangles of its quadrilateral faces, drawn as today; reactions and face tables on hex faces.
  - Exit: unit tests reading a mixed `.frd` of a hand-built mesh against values worked by hand; the patch test and the hex-to-tet cases read through the full path once M20.8a merges; tetrahedral results unchanged.
  - Waits for: M20.4a. May run beside M20.5a or M20.6a (reading 8).
- [x] M20.7b **Hexahedra in the browser's results tools.** Done 2026-12-11 (ADR-220). Interface lane. Bottleneck: the viewer.
  - Changes: `apps/web/src/viewer/` (`section.ts`, `threshold.ts`, `resultExport.ts`, the iso-surface and the probe), `apps/web/test/`.
  - Implements: SPEC 4.10 item 4 (cut planes, iso-surfaces and probes on mixed meshes), 11.9 (the VTU export with hexahedra), 21.1 item 13 for mixed meshes. A 20-node hexahedron is cut through its sub-cells as a 10-node tetrahedron is today.
  - Exit: unit tests cutting a hand-built mixed mesh, against values worked by hand; a VTU of a mixed mesh read back; the time to draw and cut the largest hex model of the verification set measured and recorded in the pull request.
  - Waits for: M20.7a.
- [x] M20.8a **One-to-one sweeps, and the method per body.** Group A. Physics-critical (`prep/`). Bottleneck: the shared schemas. Reading 1, reading 9. Done 2026-12-12 (ADR-234)
  - Changes: `packages/spec/schemas/simulation.schema.json` (method per body, source and target, elements through the thickness, integration scheme), `worker/clearfea_worker/prep/`, `verification/cases/`, `docs/VERIFICATION.md`.
  - Implements: SPEC 4.10 (one-to-one; the rules table: sweep class, source mesh, layers, checks, elements, per-body override, determinism; elements through the thickness, default 2, checked against the Lamé and nozzle cases for 21.1 item 14), 4.1 (Method: Automatic), 4.2 (method per body, source and target, the integration scheme at L3). A body that falls back to tetrahedra says why, in the mesh summary and the report.
  - Exit: the hex cases of 19.5 that one-to-one sweeps carry, through the full platform path: the thick cylinder on a one-to-one sweep (Lamé), the swept cantilever in bending with its first frequencies, the patch test, and the thermal slab and hollow cylinder; the hex-to-tet cases; the same job gives the same mesh twice; `make verify` (full tier) green.
  - Waits for: M20.4c, M20.5b, M20.6a, M20.7a.

#### Quality

- [x] M20.9a **The quality metrics and the gate.** Done 2026-12-12 (ADR-232). Group A and the server lane's pre-run check. Physics-critical (`prep/`). Bottleneck: the shared schemas.
  - Changes: `worker/clearfea_worker/prep/` (the engine's metrics), `packages/spec/schemas/simulation.schema.json` (`MeshQuality`), `packages/spec/src/prerun.ts`, `apps/api/src/routes/` where a run is queued, `worker/clearfea_worker/report/content.py` (the mesh section).
  - Implements: SPEC 4.3 (the gate table), 4.11 (metrics, curving, gate), 10.5 row 11, 12.2 (the mesh section's verdict). A mesh's verdict is PASS, WARN or FAIL, about the mesh and never the design; FAIL refuses a run with the rows that failed; WARN asks for an acknowledgement that the run records.
  - Exit: unit tests per metric against hand-built elements; a run on a FAIL mesh refused by the API, not only the browser; the report's mesh section names the verdict and the warned rows; no verdict word about the design anywhere (`apps/web/test/words.test.ts`).
  - Waits for: M20.4b.
- [x] M20.9b **Automatic repair.** Done 2026-12-12 (ADR-236). Group A. Physics-critical (`prep/`).
  - Changes: `worker/clearfea_worker/prep/`, `packages/spec/schemas/simulation.schema.json` (Repair, Automatic or Off, and the contract's target at L3), `worker/clearfea_worker/report/content.py`, `verification/`.
  - Implements: SPEC 4.11 (repair, never worse, scope, record), 4.2 (Repair), 12.2 (the preparation and repair notes of the mesh section). What ran, on how many elements, with what result, is in the mesh summary, the run record and the report.
  - Exit: the repair cases of 19.5: the never-worse rule on the benchmark parts; with repair Off the mesh is that of the step before, exactly.
  - Waits for: M20.9a.

#### The Prepare workspace (interface lane, group by group)

- [x] M20.10a **Inspect and Heal: the geometry check, small features, healing options.** Done 2026-12-12 (ADR-225).
  - Changes: `apps/web/src/commands/`, a geometry check panel in `apps/web/src/geometry/`, `apps/web/src/layout/` (the dock's Issues), `apps/web/src/layout/SimulationTree.tsx`.
  - Implements: SPEC 3.2 (the geometry check panel: a row per body, click to highlight, the actions; an error blocks Create simulation), 3.1 (Healing options, L2), 4.5 (the small-feature list), 13.3 (Geometry / Inspect: Check geometry, Small features; Geometry / Heal: Healing options, Re-import with options, which makes a new preparation).
  - Exit: unit tests for each row's severity and action and for the block; the commands switched on in the registry; `make e2e` green.
  - Waits for: M20.2b, M20.3c.
- [ ] M20.10b **Preparations in the tree, their history and the mapping report.** Reading 2.
  - Changes: `apps/web/src/layout/SimulationTree.tsx`, `apps/web/src/setup/spec.ts`, `apps/web/src/commands/`, a preparations panel and a mapping-report dialog in `apps/web/src/geometry/`.
  - Implements: SPEC 3.8 rules 6 and 8, 3.4 rules 3 and 6, 13.1 (preparations under their geometry), 13.3 (Preparations), 13.6 (the "outdated" mark). A preparation is named as reading 2 says; the history lists each with its steps and makes one current; a new preparation's report opens for each simulation it touches, an ambiguous item needs a click, and the Geometry node carries "outdated" until the user acts.
  - Exit: unit tests for the names, the history, the report's three groups and the mark; `make e2e` green.
  - Waits for: M20.3d.
- [x] M20.10c **Split by plane, Imprint and Suppress body.**
  - Changes: `apps/web/src/commands/`, panels in `apps/web/src/geometry/`, `apps/web/src/viewer/` (the plane and what a step removes, drawn in a preview), `apps/web/src/setup/spec.ts` (the suppressed mark of M19.12d fed).
  - Implements: SPEC 3.3 (split body by plane, keep one or both sides; imprint, automatic on import with its tolerance, reporting the interfaces found; suppress, left out of mesh and solve), 3.8 rule 4 (a preview with before and after counts), 13.3 (Geometry / Prepare). Each applied step makes a new preparation through M20.3c's routes.
  - Exit: unit tests for each panel's preview and apply; a suppressed body shows the suppressed mark and is in no mesh and no run; `make e2e` green.
  - Waits for: M20.10b.
- [x] M20.10d **Saved selections.** Done 2026-12-12 (ADR-231).
  - Changes: `packages/spec/schemas/simulation.schema.json` (saved selections; bottleneck: the shared schemas), `apps/web/src/commands/`, a saved-selections panel, `apps/web/src/setup/fields.tsx` (scoping by a saved selection), `apps/web/src/viewer/expand.ts`.
  - Implements: SPEC 3.3 (saved selections panel: name, type, count, area or length, Manual or Imported; used as scoping everywhere), 3.1 (`NS_` tags become saved selections), 13.3 (Geometry / Selections: Saved selection, From CAD names), 13.10 (N), 2.1 (the Saved selections node). Also "same fillet radius" for expand selection, on the radius per face of M20.2a (ADR-173 item 3), and the Invert button shown only in Advanced mode, as its entry's level says.
  - Exit: unit tests for each column, for a load scoped by a saved selection, for `NS_` names, for same fillet radius on a filleted block, and for Invert in Simple mode; `make e2e` green.
  - Waits for: M20.2a, M20.3d.
- [x] M20.10e **Measure, mass properties and the body list.** Done 2026-12-11 (ADR-222).
  - Changes: `apps/web/src/commands/`, `apps/web/src/viewer/` (the measure line), `apps/web/src/setup/BodyPanels.tsx`, `apps/web/src/layout/Viewer.tsx` (Bodies).
  - Implements: SPEC 3.3 (body list: rename with F2, colour, isolate, volume, mass, centre of mass and box readout; measure: one entity's area, length or radius, two entities' least distance and angle; mass properties per body and in total), 13.3 (Geometry / Inspect: Bodies, Measure, Mass properties).
  - Exit: unit tests against a project model whose values are worked by hand; `make e2e` green.
  - Waits for: M20.2a.
- [x] M20.10f **The Mesh tab's Settings, Size and Method groups.** Done 2026-12-12 (ADR-237).
  - Changes: `apps/web/src/commands/`, `apps/web/src/setup/MeshPanel.tsx` and new size and method panels, `apps/web/src/viewer/` (the sphere and box placed in the viewer).
  - Implements: SPEC 13.3 (Mesh / Mesh: Settings; Mesh / Size: every command; Mesh / Method: Method per body, Sweepable bodies, Source and target), 4.1, 4.2, 4.10 ("Show sweepable bodies" with each body's class or reason).
  - Exit: unit tests for each panel and for the fields' levels in Simple and Advanced modes; `make e2e` green.
  - Waits for: M20.4c, M20.8a.
- [ ] M20.9c **The Mesh tab's Quality group.** Interface lane. Bottleneck: the viewer.
  - Changes: `apps/web/src/commands/`, `apps/web/src/layout/` (the dock's Quality and Statistics), `apps/web/src/viewer/` (colour by quality, worst elements, the mesh section cut), `apps/web/src/setup/MeshPanel.tsx`.
  - Implements: SPEC 4.4 (per-metric table, histograms, the badge on the Mesh node, isolate failed elements, a saved selection of failed or warned elements), 4.11 (the 25 worst elements located), 13.3 (Mesh / Quality: Quality report, Worst elements, Colour by quality, Section cut, Repair).
  - Exit: unit tests for each view against a mesh summary of known values; `make e2e` green.
  - Waits for: M20.9b, M20.10d.
- [ ] M20.9d **Failure diagnostics.** Group A and the interface lane. Physics-critical (`prep/`).
  - Changes: `worker/clearfea_worker/prep/` (the evidence of a failed mesh job), `packages/spec/schemas/jobs.schema.json` (bottleneck: the shared schemas), `apps/web/src/layout/messages.ts`.
  - Implements: SPEC 4.5 (each situation of the table, with the entity highlighted and the actions offered; a saved selection made of what stopped the job; nothing fails silently, and a fallback from hex to tetrahedra is in the mesh report and the PDF).
  - Exit: a test per situation on a project model made to fail it; the Messages entry names the entity and its actions open what they say.
  - Waits for: M20.9c.
- [x] M20.11 **The estimate card.** Interface lane. Reading 11. Done 2026-12-12 (ADR-242).
  - Changes: `packages/spec/src/estimator.ts`, `apps/web/src/setup/useEstimate.ts`, an estimate card in `apps/web/src/setup/`, `apps/web/src/commands/` (Mesh / Estimate and Solve / Estimate).
  - Implements: SPEC 4.6, as reading 11 reads it before lanes exist: before Generate and before Run, the node and element range, the degrees of freedom, the memory band, the time band and the solver time expected; after a run, estimate against actual, both stored for the estimator (17.8). The lane line and the refusal over the standard lane arrive with M23.2.
  - Exit: unit tests for the card before Generate, before Run and after a run, against estimates worked by hand from the estimator's file; `make e2e` green.
  - Waits for: M20.4c.
- [x] M20.10g **Share topology.** Done 2026-12-13 (ADR-246).
  - Changes: `apps/web/src/commands/`, a panel in `apps/web/src/geometry/`.
  - Implements: SPEC 3.3 (share topology, per group, L2), 13.3 (Geometry / Prepare: Share topology).
  - Exit: unit tests for the panel and for the refusal of a group with a swept body; `make e2e` green.
  - Waits for: M20.6b, M20.10c.
- [x] M20.10h **Mesh export.** Done 2026-12-16 (ADR-273). Group A and the interface lane.
  - Changes: `worker/clearfea_worker/meshing/` (an export job or an export of the stored mesh), `apps/api/src/routes/`, `apps/web/src/commands/`. Built as an export of the stored mesh in the browser (ADR-273 item 1): `apps/web/src/viewer/meshExport.ts`, `apps/web/src/layout/MeshExport.tsx`, `apps/web/src/commands/`; the API's route to a mesh's own `mesh.bin` (M20.9c) already served it, so no worker module or route changed, and the worker gains a test in which Gmsh reads the files.
  - Implements: SPEC 13.3 (Mesh / Export: MSH, VTK, UNV and BDF, L2). A mesh file is not solver input, so the deck rule is untouched.
  - Exit: each format written for a mixed mesh and read back by a reader written for the test; `make e2e` green.
  - Waits for: M20.8a.
- [x] M20.15 **A browser test: split, hex mesh, run** (new). Done 2026-12-13 (ADR-251). Interface lane.
  - Changes: `apps/web/e2e/` (E-16).
  - Implements: SPEC 19.5 (browser row: "split and defeature, hex mesh, run"). A plate is split by a plane, one half suppressed, meshed with one-to-one hexahedra and run; the defeature step joins the test with M20.10i.
  - Exit: `make e2e` green with E-16.
  - Waits for: M20.10c, M20.10f.
- [x] M20.22 **Leave loose faces out** (added 2026-12-12 at the maintainer's word: a file with a loose surface beside a solid is blocked by Check geometry, and re-uploading a corrected file was the only way on). Done 2026-12-12 (ADR-243). Group A and the interface lane. Physics-critical (`prep/`), data access (the simulation's insert names a preparation), a shared schema (`prep-recipe.schema.json` gains a kind, `CreateSimulationRequest` an optional field).
  - Changes: `packages/spec/schemas/prep-recipe.schema.json`, `simulation.schema.json`; `worker/clearfea_worker/prep/` (`recipe.py`, `apply.py`, `report.py`, `kernel_facts.py`, `preparing.py`, `finish.py`); `apps/api/src/jobs/recipe.ts`, `apps/api/src/routes/simulations.ts`, `apps/api/src/db/simulations.ts`; `apps/web/src/geometry/` (`check.ts`, `CheckPanels.tsx`, `StepPanels.tsx`, `PrepareJob.tsx`, `prepSteps.ts`, `preparations.ts`), `apps/web/src/App.tsx`, `apps/web/src/setup/useSimulation.ts`, `apps/web/src/api/simulations.ts`, `apps/web/src/workbench/SimulationPanels.tsx`, `apps/web/src/commands/workspaces.ts`; SPEC 3.2 and 3.8 rule 2.
  - Implements: SPEC 3.2's open sheet, as the maintainer chose on 2026-12-12: beside "Upload again", Check geometry offers "Leave the loose faces out" where the file has faces in no solid next to its solids. It is a recipe step of its own (`leave_loose_faces`, no target), previewed with its counts and the faces it leaves out, applied as a new preparation and undone by going back; that preparation's check notes the faces instead of blocking on them, while a body whose own shell is open still blocks. A new simulation is set up on the geometry's current preparation, and the block reads that preparation's check. A file of surfaces only stays refused as before; the block stays a block until the user acts; the API still does not refuse a simulation on a blocked geometry.
  - Exit: worker tests on a block with a loose rectangle beside it (the import blocks; the step keeps the model, entity for entity, and lifts the block; a file without loose faces fails the step; the step comes once); API tests for the recipe and for a simulation set up on a named preparation; web tests for the action, the panel, the block on the current preparation and Start setup on it; `make test`, `make verify` (coarse tier) and `make e2e` green.
  - Waits for: nothing.

#### Rules of the mesh and of bonds

- [x] M20.13a **The rules in the checks and the deck.** Done 2026-12-13 (ADR-249). Group D. Physics-critical (`deck/loads/tie.py`, `worker/clearfea_worker/geometry/bonds.py`).
  - Changes: `packages/spec/src/prerun.ts`, `worker/clearfea_worker/deck/loads/tie.py`, `worker/clearfea_worker/prep/` (bond detection with a tolerance, re-detect), `packages/spec/schemas/simulation.schema.json` (bottleneck: the shared schemas).
  - Implements: SPEC 4.1 (linear order blocked for structural runs), 5, 10.5 row 10, 7.1 (detection tolerance, default 0.1 mm; gap or penetration per pair; re-detect; the count of unmatched nodes reported as a Warning with highlight), ADR-164 item 1. V-26 keeps its first-order mesh through the harness only (ADR-172), and is listed as not shown to users (M19.6d).
  - Exit: a structural run on a first-order mesh refused before it is queued; the unmatched-node count of a bond with a gap read back from the run; a re-detect with a wider tolerance finds the pair; `make verify` (full tier) green.
  - Waits for: M20.6b.
- [x] M20.26 **Imprint touching bodies at import.** Done 2026-12-13 (ADR-253: bodies that meet exactly over a part of a face are imprinted, cut with no tolerance so that nothing is moved, where the task's text says "within the detection tolerance"; bodies a gap apart or overlapping are left as the file has them, the maintainer's choice; an assembly that meets over whole faces imports as before; no migration, 0053 unused) (split from M20.13a on 2026-12-13, ADR-249 item 8: SPEC 7.1 item 1 runs imprint and detection together on assignment, and ADR-235 item 5 left imprint at import to M20.13a). Group A. Physics-critical (`prep/`).
  - Changes: `worker/clearfea_worker/prep/` (`finish.py`, `preparing.py`, the import's children), `worker/tests/`, `verification/corpus/baseline.json` and `baseline.md`.
  - Also changed, beyond this list (ADR-253 says why): `packages/spec/schemas/geometry.schema.json` (the import's record, `Topology.imprint`) with its generated types; `apps/api/src/jobs/files.ts` (a prepare job is offered the geometry's `topology.json`, to repeat the import's imprint); `worker/clearfea_worker/jobs.py`; `verification/harness/corpus.py`; `packages/spec/samples/manifest.json` (a name the bonded assembly did not use, now the box of two faces).
  - Implements: SPEC 3.3 (imprint "automatic on import") and 7.1 item 1: at import, the bodies of an assembly are imprinted on each other within the detection tolerance before bonds are found, so the part two bodies share is a face of its own on each and a bond joins those faces only. What it changes: every assembly's faces at import (more faces, new tags, bond areas equal to the faces'), the files of every new geometry's first preparation, and the corpus baseline, written again once from a phase-end run of the branch. Geometries imported before keep their faces and their setups.
  - Exit: an assembly of two blocks touching on part of a face imports with the shared part a face of each and one bond between those faces; a body that touches nothing imports as before, face for face; `make test`, `make verify` (coarse tier) and `make corpus` green; the baseline written again from a phase-end run and a second run green against it.
  - Waits for: M20.13a.
- [x] M20.13b **The bond review list.** Done 2026-12-13 (ADR-250). Interface lane. Swap master and slave and the slave-twice Error moved to M20.27 (ADR-250 item 6), built there (ADR-255).
  - Changes: `apps/web/src/setup/BondPanels.tsx`, `apps/web/src/commands/` (Connections / Bonds: Re-detect, Swap sides).
  - Implements: SPEC 7.1 UX items 1 to 3 (n interfaces found; gap or penetration per pair; enable and disable; swap master and slave; bulk edit; re-detect; a face used as slave twice is an error, explained in the panel).
  - Exit: unit tests for each column and action; `make e2e` green.
  - Waits for: M20.13a.
- [x] M20.27 **Swap a bond's sides.** Done 2026-12-13 (ADR-255: the setup names the face that follows; the Error is for a face the user set to follow in two bonds, while a face the automatic rule makes follow twice stays a Warning after the run, the reading the maintainer chose on a card on 2026-12-13; `apps/api/src/routes/simulations.ts` needed no change, since its rule already lets a pair's side change, and `apps/api/src/remap.ts` carries a chosen side to a new preparation). (Split from M20.13b on 2026-12-13, ADR-250 item 6: the review list is web only, and a swap needs the setup to name the slave and the deck to follow it). Group D and the interface lane. Physics-critical (`deck/loads/tie.py`); shared schemas (`simulation.schema.json`).
  - Changes: `packages/spec/schemas/simulation.schema.json` (a bond's chosen slave face), `packages/spec/src/prerun.ts`, `worker/clearfea_worker/deck/loads/tie.py`, `apps/api/src/routes/simulations.ts` (a saved setup may change a pair's slave as it may its review), `apps/web/src/setup/BondPanels.tsx`, `apps/web/src/commands/workbench.ts` (Swap sides).
  - Implements: SPEC 7.1 UX items 2 and 3: Swap master/slave per pair and for the ticked pairs (L2), the slave chosen by the finer-side rule until the user swaps it; a face that is the slave of two bonds is an Error before the run, explained in the panel.
  - Exit: a deck test where a swapped pair ties the other face's nodes; the slave-twice Error refused before a job; web tests for Swap sides; `make test` and `make verify` (coarse tier) green.
  - Waits for: M20.13b, M20.25 (both change `simulation.schema.json`).
- [ ] M20.14 **Plane face split and scale as recipe steps.** Group A and the interface lane. Physics-critical (`prep/`). Reading 5, reading 10.
  - Changes: `worker/clearfea_worker/prep/` (both steps), `apps/web/src/geometry/` (the split panel's face option; the units banner's Scale).
  - Implements: SPEC 3.3 (face split by plane; Transform: scale, with the warning that scaling can invalidate the setup), 3.1 (the units banner's Scale escape hatch), 3.8 rule 2.
  - Exit: the preparation cases for both steps: a load on a split face is re-mapped as the report says; a scale of 2 doubles every length of the topology and the mapping report lists every assignment.
  - Waits for: M20.10c.

#### Faults found on `main`

- [x] M20.16 **Four import and meshing faults of common shapes** (added 2026-12-12 at the maintainer's word). Done 2026-12-12 (ADR-229). Group A. Physics-critical (`prep/`, and one fix inside `worker/mesh0_mesher/`, which ADR-210 allows for fixes only).
  - Changes: `worker/clearfea_worker/geometry/importer.py` (the display mesh), `worker/clearfea_worker/meshing/mesher.py` and `worker/clearfea_worker/prep/` (`meshing.py`, `mesh_finish.py`), `worker/mesh0_mesher/geometry_kernel/handoff.py` with its line in `worker/tests/fixtures/mesh0-fold-in.json`, `worker/tests/`.
  - Implements: the four faults the second reading of M20.2b found on `main` (PROGRESS handoff of M20.2b, item 11): (1) a block with a drilled blind hole whose end is a drill's point fails to import ("could not draw the faces"); (2) a solid cone with a sharp tip fails to import, and the message blames the workbench; (3) a plain sphere fails to mesh; (4) a block with 0.05 mm fillets takes about 7 minutes to import and writes a 131 MB display file. Each fault's cause is found and fixed; where a fix costs more than it is worth, the failure is made honest (a message that blames the right thing, given before minutes are spent) and the cost of a real fix is reported. Other faults met on the way are parked, not fixed here.
  - Exit: a test per fault on a model written for it, failing on `main`; `make verify` (coarse tier) green; `make corpus` run in the session, since the engine changes.
  - Waits for: nothing.
- [x] M20.21 **A token sign-in soon after a verification run answers 500** (added 2026-12-12: a server's verification run signs in again within a second or two of its previous run, and five of seven such sign-ins that day answered a bare 500). Done 2026-12-12 (ADR-240). Server lane. Sensitive (sign-in) and the usage ledger (`billing/ledger.ts`, a read only).
  - Changes: `apps/api/src/billing/ledger.ts` (the Usage page's query), `apps/api/src/db/jobs.ts` (the queue's demand), `apps/api/src/session/verification.ts`, `apps/api/src/routes/session.ts` (the token sign-in), `verification/harness/client.py`, their tests, `docs/DECISIONS.md`.
  - Implements: the fault's cause found and fixed at the cause, with a test that fails on `main`; a token sign-in that can still fail on the server's side answers with one of the API's own error bodies and logs the error's class, never a bare 500; the harness's sign-in tries a 5xx again after a pause, as a second line only. One other report of the same day is looked at and reported on, not fixed unless small and clearly a fault: V-15 "reached its stop limit of 30 s and was stopped after 1 s".
  - Exit: the tests fail on `main` and pass on the branch; `make test` green; the browser test that signs in (E-01) green if its path changed.
  - Waits for: nothing.

- [x] M20.23 **Real parts failing at the mesh's checks and at the unit line** (added 2026-12-12: the corpus tier's baseline of M20.1b, ADR-241, meshes 18 of the 62 pilot models through the adapter against 47 through the engine alone). Done 2026-12-12 (ADR-244). Group A. Physics-critical (`prep/`, the import's unit reader).
  - Changes: `worker/clearfea_worker/prep/mesh_engine.py` (the independent read), `worker/clearfea_worker/prep/mesh_finish.py` (the mesh's hand-over check), `worker/clearfea_worker/geometry/step_units.py`, `worker/tests/`, `verification/corpus/baseline.json` and `baseline.md` (written again from a phase-end run of the branch), `docs/DECISIONS.md`, `docs/ARCHITECTURE.md`.
  - Implements: the two largest causes in the baseline. (1) 25 pilot models stop at the mesh job's first check, `topology_mismatch`: the check's comparison is made to fit what two readers of the same file can agree on, with each tolerance stated and measured, and a test that a different model is still refused; whatever the models then meet in the mesh's own checks that is ClearFEA's check and not the engine's fault is fixed the same way. (2) 6 pilot models are refused as `unit_unreadable` because their unit line has a space before the bracket (`SI_UNIT ( .MILLI., .METRE. )`); the reader takes both spellings, with a file written for the test. The other causes (the hand-over faults at import, parts too large at fineness 5, an import past its time limit, mesher failures) are left as their rows are and noted.
  - Exit: the tests fail on `main` and pass on the branch; `make test` and `make verify` (coarse tier) green; the baseline written again from a phase-end run of the branch, and a second run green against it, with the new counts per cause.
  - Waits for: nothing.
- [x] M20.24 **Unreliable tests and small leftovers** (added 2026-12-13 at the maintainer's word, given through the coordinator: tests that fail now and then keep failing the checks on `main`). Done 2026-12-13 (ADR-247). Interface lane. Web app, tests and documents only.
  - Changes: `apps/web/src/workbench/SimulationPanels.tsx`, `apps/web/src/App.tsx`, `apps/web/src/geometry/StepPanels.tsx`; `apps/web/test/` (`simulationName.test.tsx`, `Viewer.test.tsx`, `Setup.test.tsx`), `apps/api/test/runs.test.ts`; `docs/DEPLOYMENT.md` 7.2, `docs/VERIFICATION.md` (E-06).
  - Implements: the cause of each unreliable test found and fixed at the cause, never by a retry or a longer wait, or, where it cannot be made reliable honestly, said and left listed: the simulation's name test (`panelContract.test.tsx`) and the rename test of `Setup.test.tsx`; the body colours and the edges-only filter of `Viewer.test.tsx`; the admin reclassify's refusals in `runs.test.ts`; E-06 on fast machines. The rollback notes of `docs/DEPLOYMENT.md` 7.2 for the releases whose records an older release cannot read. With no simulation open, Split by plane, Imprint and Suppress body build on the geometry's current preparation, as Leave loose faces out (ADR-243) and Share topology (ADR-246) do.
  - Exit: the named tests many times over and `make test` several times green; a test that fails on `main` for the name field and for the step panels; `make e2e` green but for E-06 where its limit is reported.
  - Waits for: nothing.
- [x] M20.28 **A step's result hidden by its mapping report, and two bodies of one name** (added 2026-12-13 by the coordinator under the maintainer's word to drive the plan: two faults E-16 found on `main`, ADR-251 "Noticed, not changed"). Done 2026-12-13 (ADR-252). Interface lane. Web app, tests and documents only.
  - Changes: `apps/web/src/geometry/PrepareJob.tsx`, `PreparationPanels.tsx`, `StepPanels.tsx`, `CheckPanels.tsx`, `prepSteps.ts`, `usePreparations.ts`, `apps/web/src/App.tsx`; `apps/web/test/` (`prepareSteps.test.tsx`, `preparations.test.tsx`, `shareTopology.test.tsx`); `apps/web/e2e/e16-prepare.e2e.ts`.
  - Implements: (1) with a simulation open, applying a prepare step (Split by plane, Suppress body and the like) makes the mapping report take over the panel at once, so the step's own result and its Go back button never show; (2) after a split and a suppress, the tree shows both the kept half and the suppressed half as "Body 1".
  - Exit: tests that fail on `main` for both; E-16 checks both; `make test` and `make e2e` green.
  - Waits for: nothing.

- [x] M20.29 **A Warning at Run for bodies meshed without proximity capture** (added 2026-12-13 by the coordinator under the maintainer's word to drive the plan: M20.25's second reading found that a mesh with proximity capture off on a body can meet every limit of the quality gate, so a thin wall left with one element across it was said on the Statistics tab, in the report and in the job log only, never where the user decides to run). Done 2026-12-13 (ADR-254; the maintainer chose the Warning without an acknowledgement for now, item 5). Interface lane. Web app, tests and documents only.
  - Changes: `apps/web/src/setup/thinWalls.ts` (new), `apps/web/src/setup/RunPanel.tsx`, `apps/web/src/layout/messages.ts`, `apps/web/src/App.tsx`, `apps/web/src/styles.css`; `apps/web/test/thinWalls.test.tsx` (new), `apps/web/test/Setup.test.tsx`; `docs/USER_GUIDE.md`.
  - Implements: when the mesh a run would use has a body whose record says proximity capture was off (`MeshBody.proximity`, code `proximity_off`), a Warning that names those bodies, says what it may mean for the results and what to do, above the Run button of the Solver panel and in Messages, in Simple and Advanced modes. It stops nothing, asks for no acknowledgement for now (SPEC 1.4's rule waits for M21.8, the maintainer's choice) and leaves the quality gate's verdict alone. No route, schema, worker or report change: the web app already receives the record.
  - Exit: tests that fail on `main` for the words, the panel, Messages and the workbench in both modes; `make test` green.
  - Waits for: M20.25.

- [x] M20.30 **E-06 on a faster machine** (added 2026-12-13 by the coordinator under the maintainer's word to drive the plan: ADR-247 item 5 left E-06 failing wherever the block's solve ends before a quarter of its estimate, and said a fix needs a task of its own). Done 2026-12-13 (ADR-256). A browser test and documents only.
  - Changes: `apps/web/e2e/e06-running-job.e2e.ts`; `docs/VERIFICATION.md` (E-06), `CLAUDE.md` (the `make e2e` line).
  - Implements: the cause confirmed by measurement before anything is built, then E-06's last step made to pass on a machine of any speed without changing the stop limit (ADR-087), the usage ledger, the worker or `infra/`: in the second run the test holds CalculiX once it is solving, as a solver that hangs is, so the run is still solving at its limit. A fix that needed a change to how the stop limit is computed, to the ledger or to a written line of the specification was to be put to the maintainer first; none was needed.
  - Exit: E-06 green with the worker and with the compute manager; a run that ends before its limit ends complete without the hold and stopped at its limit with it; `make test` and `make e2e` green; a phase-end run of the branch green.
  - Waits for: nothing.

- [x] M20.31 **A shorter fast tier, and one unreliable viewer test** (added 2026-12-13 by the coordinator under the maintainer's word to drive the plan: the fast tier took 12.5 to 18 of its 20 minutes on GitHub's runner, one run was cut at the limit with nothing failing, and tests still to come add to it; ADR-230 said to shorten the job, not raise the limit). Done 2026-12-13 (ADR-257). Compute manager and infra lane. Sensitive (`.github/workflows/fast.yml` and the `Makefile`'s test targets, which this task names; `worker/pyproject.toml` and `worker/uv.lock`, for one development dependency).
  - Changes: `Makefile` (`test-ts`, `test-py`, `install-ts`, `install-py`), `.github/workflows/fast.yml`, `worker/pyproject.toml`, `worker/uv.lock`, `apps/api/vitest.config.ts`, `apps/api/test/testRuntime.test.ts`, `apps/web/test/Viewer.test.tsx`; `CLAUDE.md`, `docs/VERIFICATION.md`. No source file of the worker, the API or the web app.
  - Implements: where `make test`'s time goes, measured first; then the time cut without dropping, skipping or loosening any check, by making tests cheaper to start and by running suites side by side: the Python tests on every processor, Better Auth loaded from one bundle by the API's tests, and the tier's two halves each on a runner of its own under the one required check. The limit is not raised. `Viewer.test.tsx` "draws every element by the quality limits…" fixed at its cause, as M20.24 did for its like. The import, prepare and mesh code and its tests, which another task was changing, are left alone; what could be saved there is reported.
  - Exit: `make test` green in a session and on GitHub with every test of before still run (the counts in ADR-257); the times before and after in ADR-257; the longer half, on a runner 1.7 times slower than usual, well inside the limit; the viewer test shown to fail under a stall put where the fault is and to pass there with the fix.
  - Waits for: nothing.

- [x] M20.25 **Parts too large to mesh at the default fineness** (added 2026-12-13: after M20.23 the largest cause in the corpus tier's baseline is a refusal as too large at fineness 5, 12 pilot models and 5 committed corpus parts, and a new user who uploads such a part and presses Generate with the defaults is refused). ADR-248. Group A. Physics-critical (`prep/`).
  - Changes: `worker/clearfea_worker/prep/meshing.py` (the mesh job's tries and the refusal's words), `worker/clearfea_worker/prep/mesh_engine.py` (proximity capture's gaps), and, if the maintainer accepts proximity off on a body still over the limit, `MeshBody.proximity` in `packages/spec/schemas/simulation.schema.json`, the dock's Statistics tab and the report's mesh section that name it; `worker/tests/`, `verification/corpus/baseline.json` and `baseline.md` (written again from a phase-end run of the branch), `docs/DECISIONS.md`, `docs/ARCHITECTURE.md`.
  - Implements: the cause found part by part (the element count, what drives it, the limit that refuses it and why it has that value) and reported before a fix; then only a fix that keeps SPEC and the accepted records as written, such as a sizing floor the records leave open or a refusal that names the setting to change. A fix that changes a limit, a default or a rule that SPEC or an accepted record states is put to the maintainer first. Stored meshes and their hashes do not change for existing simulations; the examples still mesh to runnable sizes and the verification cases do not move. The import and mesh hand-over faults, the mesher failures and krc_actuator's time limit are not in this task.
  - Exit: the tests fail on `main` and pass on the branch; `make test` and `make verify` green; the baseline written again from a phase-end run of the branch, and a second run green against it, with the new counts per cause.
  - Waits for: nothing.

- [x] M20.32 **The faults that still stop real parts from meshing** (added 2026-12-13 by the coordinator under the maintainer's word to drive the plan: after M20.26, 52 of the 62 pilot models mesh through ClearFEA's own import, prepare and mesh path, and the ten that do not end as faults or refusals a new user can do nothing with). Done 2026-12-13 (ADR-259: 54 of 62; the other eight left, each with its cause). Group A. Physics-critical (the importer's topology, `prep/`), with one named fix to the engine.
  - Changes: `worker/mesh0_mesher/geometry_kernel/handoff.py` (one named fix) with `worker/tests/fixtures/mesh0-fold-in.json`, `worker/clearfea_worker/geometry/importer.py` (a torus face's box), `worker/clearfea_worker/prep/meshing.py` (a refusal's words); `worker/tests/`, `verification/corpus/baseline.json` and `baseline.md` (written again from one phase-end run of the branch, every section), `docs/DECISIONS.md`, `docs/prep/README.md`.
  - Implements: the ten parts grouped by their actual cause, with the evidence, before any fix; then the causes that are one fix for several parts, in order of parts gained. A cause that needs a large change to the engine is left and named. No check is loosened to let a part through: a fix that departs from a written line of SPEC or of an accepted record, or that stops catching something caught before, is put to the maintainer first. An engine fix is small, named and recorded as M20.16's was.
  - Exit: the tests fail on `main` and pass on the branch; `make test` green; every committed model imports to the same `topology.json`; the baseline written again from one phase-end run of the branch, and a second run green against it, with the new counts per cause.
  - Waits for: M20.26 (the baseline it starts from).
- [x] M20.33 **Damaged files: a body left out without a word, and two faults that are the file's** (added 2026-12-14 by the coordinator under the maintainer's word to drive the plan: the three faults the family of damaged files found, ADR-260 item 7, causes 1 to 3, the first of them the only case the families found of a wrong model going through with nothing said). Done 2026-12-14 (ADR-262). Group A. Physics-critical (the import, `prep/`).
  - Changes: `worker/clearfea_worker/geometry/step_entities.py` (new: the entities a STEP file names and does not hold, the solids it declares), `worker/clearfea_worker/prep/importing.py`, `kernel_facts.py`, `finish.py`, `preparing.py`, `report.py`; `worker/tests/test_damaged_files.py`; `verification/families/damaged.py` (the expectation of a missing surface), its `README.md` and its test; `CLAUDE.md`, `docs/DECISIONS.md`, `docs/VERIFICATION.md`, `docs/ARCHITECTURE.md`, `docs/SPEC-STATUS.md`, `docs/PROGRESS.md`.
  - Implements: the three faults at their cause, findings before any fix. (1) A file of two bodies with one vertex missing imports as the other body alone, its check clean: the import never leaves a body out without saying so. (2) A file of two bodies, one with a face or a surface missing, stops as a fault of ClearFEA: tried on `main` after M20.32 first. (3) A file with an edge missing stops as a fault of the engine with Gmsh's words: a file at fault is refused as the file's. A fix that departs from a written line of SPEC or of an accepted record is put to the maintainer first. The other causes the families found (ADR-258, ADR-260) are tasks of their own.
  - Exit: the tests fail on `main` and pass on the branch; `make test` green; every committed model imports to the same `topology.json` and `display.bin`; the family of damaged files does what it should, every part, through `make families`; no real or committed file is refused that was imported before.
  - Waits for: M20.18b (the family that found them), M20.32 (the hand-over's order).
- [x] M20.34 **Imports that never finish** (added 2026-12-14 by the coordinator under the maintainer's word to drive the plan: the first cause the generated families found, ADR-258, 28 parts of the full set whose import does not end in 120 s; ADR-229 left the engine's own display mesh for a task that names it, and this is that task). Done 2026-12-14 (ADR-264). Group A. Physics-critical (the import: `prep/` and the display mesh the bonds are measured on), with one named fix to the engine.
  - Changes: `worker/mesh0_mesher/worker/geometry_worker.py` (a named fix: the job makes no display mesh when its input says `"display": false`) and its record `worker/tests/fixtures/mesh0-fold-in.json`; `worker/clearfea_worker/prep/importing.py`, `preparing.py`, `allow.py` (ClearFEA's jobs ask for none); `worker/clearfea_worker/geometry/narrow_faces.py` (new: the curved faces the display mesh cannot hold at its smallest triangle, drawn from the kernel's own triangles) and `geometry/importer.py` (`tessellate`); `worker/tests/test_narrow_faces.py`, `worker/tests/test_import_faults.py`; `verification/families/baseline.json` and `baseline.md` (the 17 rows that were `import time limit`, written again); `CLAUDE.md`, `docs/DECISIONS.md`, `docs/VERIFICATION.md`, `docs/ARCHITECTURE.md`, `docs/prep/README.md`, `docs/SPEC-STATUS.md`, `docs/PROGRESS.md`. No recipe of the families changes: the parts keep the expectation of what they should do.
  - Implements: the cause, found on the 28 parts before anything is changed: where each import stops, and whether one fix covers them. No import of a part ClearFEA can read is left running into its time limit for a drawing. A change to the engine follows the rule for named fixes (ADR-213). A fix that loosens a written check or departs from a written line of SPEC or of an accepted record is put to the maintainer first. What the parts do at the mesh job once they import is recorded, not fixed here (the block with every edge rounded, refused as too large at the default sizes, is a task of its own), and so are the other causes the families found (ADR-258, ADR-260).
  - Exit: the tests fail on `main` and pass on the branch; `make test` green; the engine's own tests green; every committed model imports to the same `topology.json` and `display.bin`, or the pull request names each that differs and why; the 28 parts import, through `make families`; the standard set against the run before, row by row.
  - Waits for: M20.18a (the families that found it), M20.16 (the display mesh's floor), M20.33 (the import's files).

- [x] M20.35 **Ask for the acknowledgement of warned elements only above a share of the mesh** (added 2026-12-14 at the maintainer's word: nearly every mesh of a real part has a handful of elements outside a warning limit, M20.19's finding, so the Solver panel's box was ticked before almost every run and said nothing; asked whether the tick should start only above a small share of the elements, he said yes, which reverses his choice of 2026-12-12 in ADR-232 item 1). Done 2026-12-14 (ADR-265). Interface lane, with the run-start rule of the API. Sensitive: the run-start routes. No migration, no change to the gate's measurement, the verdict or any stored record.
  - Changes: `packages/spec/src/prerun.ts` (`meshWarningsNeedAcknowledgement`, `meshGateProblem`, the share and its words), `packages/spec/schemas/simulation.schema.json` (descriptions only); `apps/api/src/routes/simulations.ts`, `routes/runs.ts`; `apps/web/src/App.tsx`, `setup/RunPanel.tsx`, `setup/MeshPanel.tsx`, `viewer/meshQuality.ts`, `layout/MeshQualityPanels.tsx`, `workbench/firstRun.ts`; `worker/clearfea_worker/report/content.py` (the level's name), `prep/quality.py` (comments only); their tests; `docs/SPEC.md` 4.3 and 4.11 (the gate's line), `docs/USER_GUIDE.md` and the pictures of it that show the Solver panel.
  - Implements: SPEC 4.3's line "WARN allows it with acknowledgement" becomes "with an acknowledgement when more than 0.2 percent of the mesh's elements are on a WARN row". The share is chosen from measurements of the examples, the verification cases, the generated families and the files from outside the project, recorded in ADR-265. The gate's rows, counts and verdict, the Quality views, the mesh's record and the report's counts stay as they are; the Solver panel still lists the warned rows above Run, with their share, and shows the box only above the share; the API holds a run, and records the acknowledgement, only above it. FAIL rules are unchanged.
  - Exit: tests that fail on `main` for the shared rule, the two run-start routes (a run and a rerun at, below and above the share; an acknowledgement sent where none is asked is not recorded; a run from before keeps its record) and the Solver panel; `make test` green; the browser tests that run the tutorial plate (E-01, E-14, E-15) pass with no box ticked; the guide's pictures of the Solver panel written again.
  - Waits for: M20.9a, M20.19 (the measurements).

- [x] M20.36 **Ask for the acknowledgement when one body is warned above a share of its own elements** (added 2026-12-14 by the coordinator under the maintainer's word to drive the plan: the gap ADR-265 item 3 records, found at M20.35's second reading, that one small body of an assembly can be warned through and through while the mesh is under 0.2 percent, a pad with all 42 of its elements warned in a mesh of 24,221; the maintainer's aim of fewer needless ticks on real parts stays). Done 2026-12-14 (ADR-266). Group A (the mesh job's record, `prep/`) with the interface lane (the run-start rule). Physics-critical: `prep/quality.py`, `prep/mesh_finish.py`. Sensitive: the run-start routes. No migration, no change to what the gate measures, its rows, its counts or its verdict.
  - Changes: `worker/clearfea_worker/prep/quality.py` (`warned_by_body`), `prep/mesh_finish.py` (each body's row carries its warned elements), `packages/spec/schemas/simulation.schema.json` (`MeshBody.warnedElements`, optional) and the generated types; `packages/spec/src/prerun.ts` (`meshWarningsHeld`, the body share and its words; `meshGateProblem` names the bodies); `apps/api/src/routes/simulations.ts`, `routes/runs.ts`; `apps/web/src/App.tsx`, `setup/RunPanel.tsx`, `setup/MeshPanel.tsx`, `viewer/meshQuality.ts`, `layout/MeshQualityPanels.tsx`; their tests; `docs/SPEC.md` 4.3 and 4.11 (the gate's line), `docs/USER_GUIDE.md`, `docs/DEPLOYMENT.md` 7.2.
  - Implements: the mesh job counts each body's warned elements as the gate counts the mesh's, and a run on a WARN mesh also waits for the acknowledgement when more than a share of one body's elements are warned, a share chosen from measurements of assemblies recorded in ADR-266, with the body named in the Solver panel and in the API's refusal. A WARN mesh of several bodies made before the count is held, since its bodies cannot be told apart; a mesh of one body is judged by the mesh's share as before. FAIL rules are unchanged.
  - Exit: tests that fail on `main` for the count per body (the pad of the second reading meshed by the mesh job), the shared rule (above, at and below the body share; a mesh before the count), the two run-start routes and the Solver panel; `make test` green; no measured mesh of a real part or of an ordinary assembly at a new simulation's defaults newly asked.
  - Waits for: M20.35.
- [x] M20.37 **Loosen the hand-over's limit for very small edges and faces** (added 2026-12-14 by the coordinator at the maintainer's word of that morning that the limits may be loosened: ADR-259 cause 5 and ADR-261 cause 2, real files stopped as a fault of ClearFEA because the two OpenCASCADE builds of the hand-over measure an edge or a face much smaller than the model a few units in the last place apart, more than 1e-9 of its own size). Done 2026-12-14 (ADR-267). Group A. Physics-critical (the hand-over decides which face a tag is), with one named fix to the engine.
  - Changes: `worker/mesh0_mesher/geometry_kernel/handoff.py` (a named fix) and its record `worker/tests/fixtures/mesh0-fold-in.json`; `worker/tests/test_handover_round_off.py` (new); `verification/external/outcomes.json` and `outcomes.md`, `verification/families/baseline.json` and `baseline.md`, `verification/corpus/baseline.json` and `baseline.md` (the rows the change alters, written again from a run); `docs/SPEC.md` 3.6 (the hand-over's line), `docs/DECISIONS.md`, `docs/SPEC-STATUS.md`, `docs/ARCHITECTURE.md`, `docs/VERIFICATION.md`, `docs/prep/README.md`, `docs/PROGRESS.md`.
  - Implements: SPEC 3.6's hand-over check, its size limit chosen from the differences of every hand-over measured on the cases, examples, corpus, pilot models, files from outside the project and the families' full set, with what the looser check can no longer catch stated; a lost, extra or wrongly paired face or edge is still refused. The other causes those files stop on (faces that do not close, the interference check's time, a faceted file) are tasks of their own.
  - Exit: tests that fail on `main` for the measured round-off and pass on the branch, and tests that show a size past the limit, a swap of two faces or two edges and a lost or added face still refused, on `main` and on the branch; `make test` green; the engine's own hand-over tests green; every row of the corpus, the pilot models, the families and the outside files the change alters written again, and no other row changed.
  - Waits for: M20.32 (the hand-over's order), M20.19 (the files that found it).

- [x] M20.38 **Leave loose faces out at import** (added 2026-12-14 at the maintainer's word: a third of the real files of M20.19, 11 of the 33 NIST files, carry a face in no solid beside their solid, and each blocked the model on Check geometry's open sheet until its user chose Leave the loose faces out (M20.22); asked whether the import should leave them out by itself with a note, he said yes, which reverses his choice of 2026-12-12 in ADR-243 for these faces). Done 2026-12-14 (ADR-268). Group A, with the interface lane. Physics-critical: `prep/` (the import's check and the kernel's facts). No migration, no shared schema, route, policy, ledger or seam change, no change to any model, mesh or deck.
  - Changes: `worker/clearfea_worker/prep/kernel_facts.py` (`loose_kind`: what the faces in no solid are, on every reading of the file), `prep/report.py` (the open sheet's note); `apps/web/src/geometry/check.ts` (`leftOutNote`), `geometry/CheckPanels.tsx`, `layout/messages.ts`, `App.tsx` (the note in Messages); their tests (`worker/tests/test_loose_faces_at_import.py`, new; `test_leave_loose_faces.py`, `test_geometry_check.py`, `test_real_part_faults.py`, `test_damaged_files.py`; `apps/web/test/geometryCheck.test.tsx`, `layout.test.tsx`, `Setup.test.tsx`); `verification/external/outcomes.json` and `outcomes.md` (the rows of the files it changes, written again); `docs/SPEC.md` 3.2 (the open sheet's row and the block's paragraph), `docs/USER_GUIDE.md`, `docs/VERIFICATION.md`, `docs/ARCHITECTURE.md`, `docs/SPEC-STATUS.md`.
  - Implements: SPEC 3.2's open sheet as the maintainer chose on 2026-12-14: faces of the file in no solid that cannot be a body of the file (the file has solids of its own, every solid it declares was read whole, and they close no volume, shell by shell or sewn together at 0.1 mm) are left out of the model at import with a note on the open sheet's row, in Check geometry and in the Messages pane, saying how many and how to bring them in (close them into a solid and upload again), and they block nothing. The model is unchanged: the engine always read the file without them, so the first preparation stays the model as imported (3.8 rule 1) and no recipe step is recorded. Faces that may be a body (a solid whose shell came out open, a closed shell written as surfaces) still block, with why, and Leave the loose faces out (ADR-243) still lifts the block. A file of surfaces only is refused as before; faces that sewing did not take still block. Geometries imported before keep their stored check; every new preparation of one reads the file again and notes them.
  - Exit: worker tests on models written for them (an open rectangle beside a block is noted and blocks nothing at import and in a preparation of a split; a closed shell beside a block and a block whose shell came out open beside a whole one still block and say why; faces sewing did not take still block); web tests for the note in Check geometry, in Simple mode too, and in Messages, with Start setup enabled; `make test` green; every committed model, case, example and family part keeps its check (none holds such faces); the outside files written again where they change.
  - Waits for: M20.22.

- [x] M20.39 **Check every finished mesh's volume** (added 2026-12-15 by the coordinator under the maintainer's word to drive the plan, the first of the fixes the generated families and the files from outside the project queued: M20.18a found a thin tube whose mesh held 29 percent more than the tube with every element on a warn row and none on a fail row, so the mesh was kept with WARN and a run on it would have solved; nothing compared a mesh's volume with its body's). Done 2026-12-15 (ADR-269). Group A. Physics-critical: `prep/` (the mesh job's second child and its parent). One optional field of a shared schema (`MeshBody.volumeError`); no migration, route, policy, ledger or seam change, and no change to any mesh, deck or result: a mesh is kept exactly as before or refused.
  - Changes: `worker/clearfea_worker/prep/volumes.py` (new: each body's meshed volume, its difference from the geometry's, the limit and the refusal), `prep/mesh_finish.py` (measures and records), `prep/meshing.py` (refuses, after automatic repair's choice), `prep/repairing.py` (`never_worse` keeps whichever of the two meshes holds its bodies' volumes where only one does); `packages/spec/schemas/simulation.schema.json` (`MeshBody.volumeError`) and the code generated from it; `worker/tests/test_mesh_volume.py` (new); `verification/families/baseline.json` and `baseline.md`, `verification/corpus/baseline.json` and `baseline.md` (the rows it changes, written again from runs); `docs/SPEC.md` 4.5 and 4.11, `docs/DECISIONS.md`, `docs/SPEC-STATUS.md`, `docs/ARCHITECTURE.md`, `docs/VERIFICATION.md`, `docs/DEPLOYMENT.md`, `docs/PROGRESS.md`, `CLAUDE.md` (Commands).
  - Implements: SPEC 4.11's gate gains a check of each body's meshed volume (its elements' own, curved edges included) against the body's volume in the preparation's topology. A mesh with a body more than 0.5 percent off is refused as the user's, naming the body, how far it is and what to do; every finished mesh records each body's difference in its summary and its log. The limit is chosen from the differences measured on every mesh of the verification cases, the examples, the corpus, the pilot models, the families' standard set and the files from outside the project, at the sizes the harnesses and a new simulation use and at coarse and linear ones. The cause of the thin tube's fault, the curving rule's move limit (SPEC 4.11), which does not look at the thickness of the wall it moves a node across, is left for a task of its own.
  - Exit: tests on models written for them (the thin tube refused, with the body named and not its neighbour; a tube whose wall the mesh holds kept with its difference recorded; a coarse linear rod refused with quadratic elements offered, the quadratic mesh kept; the volume of a curved 10-node tetrahedron and a curved 20-node hexahedron exact; the rules, pure; automatic repair's choice); `make test` green; every case, example, corpus part, pilot model, family part and outside file measured, and none refused that met its expectation before; the rows of the families, the outside files and the pilot models it changes written again.
  - Waits for: M20.9a (the gate), M20.18a (the tube).
- [x] M20.40 **Refuse a model too large to mesh before its volume mesh is made** (added 2026-12-15 by the coordinator under the maintainer's word to drive the plan, after his word of that morning that the very largest assemblies are not to be made to fit for now: ADR-261 cause 3, real parts refused as over the per-body limit only after five to six minutes, once the volume mesh had been made two or three times). Done 2026-12-15 (ADR-270): the whole model is refused before any volume mesh where its bodies' counts add up far past the whole mesh's limit, and every refusal over a limit says what to simplify; a body the engine undercounts is still refused on its volume mesh (ADR-270, Left). Group A. Physics-critical: `prep/` (the mesh job's counts and its refusal). No migration, no shared schema, route, policy, ledger or seam change; no limit changes and no mesh that fits changes.
  - Changes: `worker/clearfea_worker/prep/counting.py` (new: ClearFEA's count of each body from its surface mesh beside the engine's, the whole mesh's limit held there by the smaller of the two, the engine's suggestion skipped on a body the job meshes again), `prep/mesh_engine.py` (puts them in the engine's check), `prep/meshing.py` (`too_large_words`, `meshes_again`, the whole mesh's limit handed to the child); `worker/tests/test_counting.py` (new), `tests/step_models.py` (`grooved_block`), `tests/test_proximity_gaps.py` (the words); no robustness row changes; `docs/DECISIONS.md`, `docs/SPEC-STATUS.md`, `docs/ARCHITECTURE.md`, `docs/VERIFICATION.md`, `docs/PROGRESS.md`.
  - Implements: SPEC 4.6's refusal of a model too large, "with the limit, how far over it the model is, and the usual remedies", at the earliest point a count can be trusted: the surface mesh, before the volume mesh. The limits are the ones there are, the engine's per-body limit and the whole mesh's (`MAX_ELEMENTS`), not new ones. ClearFEA counts each body from its surface mesh beside the engine's count, for the meshes its rule was measured on (the sizing set, a growth of at most 1.5, the Delaunay algorithm, no local size); neither count is under the real one on every body, so no body is refused by ClearFEA's, and the whole model is held to its limit by the smaller of each body's two counts, added up, past a margin above the largest over-count measured, so that no mesh that fits is refused. The refusal says how many elements, how far over which limit, whether it was counted before the volume mesh or on it, what makes the count where the job can tell, and what to simplify. The estimate card before Generate (ADR-242's model) is not changed: it does not see these parts' small features, and its refit is M23.3's.
  - Exit: tests that fail on `main` and pass on the branch: two blocks refused before either is meshed with the whole mesh's limit set below their counts, the words, the counts; a grooved cube ClearFEA counts above its real count, and a cube with local sizes, meshed with the per-body limit between the two; `make test` green; every family part and outside file the change alters written again, and no mesh that fits changed. The NIST parts refused as too large after five to six minutes are not refused sooner: their bodies are under the limit by the engine's count, and a count that sees how deep their fine sizes reach is its own task (ADR-270, Left).
  - Waits for: M20.25 (the mesh job's retries over the limit), M20.19 (the files that found it).

- [x] M20.41 **Bend thin walls' curved elements with the wall instead of pulling their faces off it** (added 2026-12-15 by the coordinator under the maintainer's word to drive the plan, the cause ADR-269 item 8 left for a task of its own, which its second reading asked to be taken early: SPEC 4.11's curving rule gave straight edges to elements bent across a wall thinner than their bend, so the family's thin tubes and three pilot ducts, meshed at defaults with proximity capture off on bodies over the per-body limit (ADR-248), are now refused as `mesh_volume_off` after minutes of meshing, counted as the user's). Group A. Physics-critical: `prep/curving.py` (the curving rule, in the mesh job's first child). No migration, no shared schema, route, policy, ledger or seam change; no change to a mesh in which no element fails only because it is curved.
  - Changes: `worker/clearfea_worker/prep/curving.py` (`follow_the_wall`, `bend_of`, `kept_patches`, `flat_faces`, before the straightening); `worker/tests/test_curving_walls.py` (new), `tests/test_mesh_quality.py` (the straightening tests on a lone element, whose every face is on the model), `tests/test_mesh_volume.py` (the refusal's tests on a linear rod, the tube now meshing); `verification/families/baseline.json` and `baseline.md`, `verification/corpus/baseline.json` and `baseline.md` (the rows it changes, written again from a run; no outside file's row changes); `docs/SPEC.md` 4.11 (the Curving row), `docs/DECISIONS.md`, `docs/SPEC-STATUS.md`, `docs/ARCHITECTURE.md`, `docs/VERIFICATION.md`, `docs/PROGRESS.md`.
  - Implements: SPEC 4.11's curving rule made aware of the wall an element is in. Before an element that would fail only because it is curved gets straight edges, its mid-side nodes that the model does not hold (inside the body, or inside a flat face of one body) are put where the bend of the faces around them carries an edge of their span, so the element bends with its wall and its faces stay on the model; a patch of such moves is kept only if it leaves fewer elements failing and fewer failing or warned (4.11's never-worse rule; a patch that only lifts a failing element into the warn band is put back, for straight edges to clear), and only what still fails is straightened, within the limits of before. No node on a curved face, an edge or a face between bodies moves, so no body's volume changes. The volume check of ADR-269 and its 0.5 percent are not changed.
  - Exit: tests that fail on `main` and pass on the branch: a thin tube (a 0.1 mm wall at elements of about 4 mm, proximity capture off), which `test_mesh_volume` refused, meshed with nothing straightened and its volume within a millionth; the bend of a wall's faces carried to an edge through it, a saddle's, and faces that bend along no one normal bending nothing; the patches kept by the never-worse rule, and one that only takes an element from failing to warned put back; the nodes inside the flat faces of one body found; a lone element with no node off the model still straightened as before; `make test` green; `make verify` green; the families' thin tubes and the three pilot ducts mesh within 0.5 percent; every case, example, corpus part, family part, outside file and pilot model measured, and none that met its expectation before stops meeting it; the rows it changes written again.
  - Waits for: M20.39 (the check that measures it).

- [x] M20.42 **Mesh a linear mesh of a round body again at a finer curvature angle where it does not hold its volume** (added 2026-12-16 by the coordinator under the maintainer's word to drive the plan, the second later task ADR-269 item 8 names: at linear elements' default curvature angle of 18 degrees a round bar's linear mesh holds 1 to 1.2 percent less than its geometry, so M20.39's check refuses a linear mesh of the stepped shaft, V-04's rod and the corpus's round bodies at the default fineness; linear elements are offered for a steady-state thermal analysis, ADR-249). Done 2026-12-16 (ADR-272): linear elements keep the engine's 18 degrees, and a linear mesh at the automatic angle with a body off by more than the limit is meshed once more, at the angle that body's measured difference asks for; every refused round body of the cases, examples and corpus is then kept, a ball beside a block too, and every mesh that held its volume is made once, as before. A sphere is named in the refusal's words (6 degrees). Group A. Physics-critical: `prep/meshing.py` (the mesh job's course) and `prep/volumes.py` (the refusal's words). No migration, no shared schema, route, policy, ledger or seam change; no change to a quadratic mesh, a mesh without the sizing set or a mesh with an angle entered, and the check's 0.5 percent is not changed.
  - Changes: `worker/clearfea_worker/prep/meshing.py` (`finer_linear_angle`, `FINER_AIM`, `_made`, the second mesh in `mesh_preparation`), `prep/volumes.py` (`SPHERE_ANGLE`, named in a linear mesh's refusal), `prep/sizing.py` (a comment); `worker/tests/test_mesh_volume.py`, `tests/test_mesh_sizing.py`; `docs/SPEC.md` 4.1 (the Curvature capture row), `docs/DECISIONS.md`, `docs/SPEC-STATUS.md`, `docs/ARCHITECTURE.md`, `docs/PROGRESS.md`.
  - Implements: SPEC 4.1's automatic curvature angle for linear elements at 18 degrees at fineness 5, as before, and one sentence: a linear mesh with a body that does not hold its volume (4.11's Volume row) is meshed again once, at the angle its measured difference asks for: the first angle times the square root of half the limit over that difference, since a straight-edged round section loses about the square of the angle. 4.11's check then judges the second mesh, whose refusal says that it was meshed again.
  - Exit: tests that fail on `main` and pass on the branch: a rod beside a block meshed with linear elements at fineness 5 meshed again and kept, the block exact; a ball beside a block meshed again and kept, and refused at an angle of 9 entered with 6 named; a plate with a hole meshed once; a second mesh still off refused with what else to try, and one the job refuses for the user's fault giving the first refusal with what it met; the finer angle and the meshes it never applies to (quadratic, an angle entered, no sizing set, curvature off, held, unmeasured); `make test` green; every case, example and corpus part meshed with linear elements at fineness 5 on the branch, none refused that `main` meshes and every one not meshed again equal to `main`'s; no robustness row changes, since every harness meshes quadratic elements.
  - Waits for: M20.39 (the check), M20.41.
- [x] M20.44 **Read hollow bodies as hollow: refuse a file whose bodies name an entity of the wrong kind** (added 2026-12-16 by the coordinator under the maintainer's word to drive the plan: the one silent case M20.33's second reading found and ADR-262 left, a hollow body whose list of cavities names a point imported as a filled one with a clean check, with the other references of the wrong kind ADR-262 "Left" names, which stop as faults of ClearFEA). Done 2026-12-16 (ADR-277): a file written whole keeps its cavity, as it did; an import refuses, as the file's (`step_unreadable`), a file in which an entity of a body's shape or of a body's placement names an entity of another kind than the schema puts there, from OpenCASCADE's own check of the file's references held to the entities the file's solids and placements are made of, and from a reading of the file's text for the placements that check does not look at. Group A. Physics-critical (the import, `prep/`).
  - Changes: `worker/clearfea_worker/geometry/step_entities.py` (`parts_of_bodies`, `misplaced`, `wrong_kind_words`), `worker/clearfea_worker/prep/references.py` (new: OpenCASCADE's check of the references, held to the bodies' parts; also a child of its own), `prep/finish.py` (the refusal, for an import, before the hand-over check), `prep/importing.py` (the placements' reading at import; the file read for the check when the engine fails on it); `worker/tests/test_wrong_kinds.py` (new), `worker/tests/test_damaged_files.py` (the damage rules); `CLAUDE.md`, `docs/DECISIONS.md`, `docs/ARCHITECTURE.md`, `docs/SPEC-STATUS.md`, `docs/PROGRESS.md`.
  - Implements: the cause, found on files written for it before anything is changed: where a cavity is lost, and what the same damage does in each kind of entity a body is made of or placed by. A hollow body is imported and meshed with its cavity; a file that cannot be read as the part is refused with words that name the entity, never imported as another shape and never stopped as a fault of ClearFEA. No real or committed file is refused that was imported before, and none imports differently.
  - Exit: the tests fail on `main` and pass on the branch; the hollow block's volume against the hand value (40³ − 20³ = 56,000 mm³) at import and its mesh's volume against its geometry's; `make test` green; every committed model and the pilot models that are not large assemblies import to the same `topology.json`, `display.bin` and `model.brep` as on `main`; OpenCASCADE's check of 372 real and committed files, none refused; the families and the outside files against their baselines in a phase-end run of those two jobs, no row changed.
  - Waits for: M20.33 (the import's refusal of a damaged file).
- [x] M20.45 **Import files whose faces do not quite close: measure the gap the reader closed, take a small one, refuse a wide one as the file's** (added 2026-12-16 by the coordinator under the maintainer's word to drive the plan: the "file does not close" cause of the outside files' and the pilot models' triages, which ADR-259 item 4 and ADR-267 item 5 left for a task of its own: NIST `ctc_05` and `ftc_07` and two pilot models stopped at import as faults of ClearFEA, `handover_mismatch`, on an edge of no length to one reader and of micrometres to the other). Done 2026-12-16 (ADR-281). Group A. Physics-critical (the import, `prep/`; the engine's hand-over, a named fix).
  - Changes: `worker/mesh0_mesher/geometry_kernel/handoff.py` (`_kernel_measure`; a named fix in `worker/tests/fixtures/mesh0-fold-in.json`), `worker/clearfea_worker/geometry/importer.py` (`GAP_ROUND_OFF`, `edges`), `prep/kernel_facts.py` (`gaps`, `GAP_LIMIT`), `prep/report.py` (the gap's facts, the tolerance row's note, the small-edge row's edges), `prep/finish.py` (the refusal, `gap_words`), `prep/importing.py` (`FILE_FAULTS`); `worker/tests/test_faces_that_do_not_close.py` (new); the robustness rows the change moves; `CLAUDE.md`, `docs/ARCHITECTURE.md`, `docs/SPEC-STATUS.md`, `docs/VERIFICATION.md`, `docs/prep/README.md`, `docs/DECISIONS.md`, `docs/PROGRESS.md`.
  - Implements: the cause, found on the four files before anything is changed: OpenCASCADE's reader closes a face's boundary that does not close near a point where its surface narrows to nothing with a degenerated edge whose curve on the face runs across the gap, and the engine's hand-over measured that edge as nothing where Gmsh measures its curve. The hand-over measures such an edge by its curve; ClearFEA's topology leaves it out, as an edge of no length; an import measures each gap and refuses one wider than 0.1 % of the model's size with words that name its place, and says the smaller ones on its check's tolerance row. SPEC 3.6's 1e-9 is unchanged.
  - Exit: tests that fail on `main` and pass on the branch: a sphere's octant written with its pole moved off the sphere imports at its hand volume, pi R³/6, and meshes within the volume check, and with a wider gap is refused with its place and width; the gaps measured either side of the line; the hand-over's measure of a gap edge and of a pole edge. Every committed model, pilot model and outside file that does not hold such a gap imports to the same `topology.json` and `display.bin` as on `main`; the volume of NIST `ctc_05`'s `rd` export against its own declared volume and its other exports'; `make test` green; the outside and pilot rows that change written again.
  - Waits for: M20.44 (the finish's refusals for an import), M20.37 (the hand-over's round-off).

- [x] M20.43 **Count a body by the sizes Gmsh carries inside it, and refuse one far past its limit before its volume mesh** (added 2026-12-16 by the coordinator under the maintainer's word to drive the plan, the count ADR-270 left for a task of its own: NIST `ctc_04`'s body, which the engine counts under the per-body limit from its surface mesh and which meshes with 1.7 times it, is refused only on its volume mesh, three times with M20.25's retries, minutes into the job). Done 2026-12-16 (ADR-274): each body is also counted by the sizes Gmsh carries into it from its surface mesh, and a body whose smaller count passes 1.5 times its limit is refused before its volume mesh; bodies far past the limit (a grooved plate of 1.8 million elements: 23 s, was 176 s) are refused from their surface mesh, and no mesh that fits changes. `ctc_04`, counted at 1.43 times the limit, is under that margin and refused on its volume mesh as before (the second reading's grooved shafts put the smaller count at up to 1.156 times the real one). Group A. Physics-critical: `prep/counting.py` (the mesh job's counts) and `prep/meshing.py` (the words' comments). No migration, no shared schema, route, policy, ledger or seam change; no limit changed.
  - Changes: `worker/clearfea_worker/prep/counting.py` (the size-weighted count: `node_sizes`, `thinned`, `inside`, `inverse_size_cubed`, `weighted`, `weighted_count`, `surface_mesh`; `least`; a body refused in `whole_model`; the counts while the engine tries the sizes that would fit), `prep/meshing.py` (the words leave the engine's count without the spread out where ClearFEA's count refused; comments); `worker/tests/test_counting.py`, `worker/tests/step_models.py` (`grooved_shaft`); no robustness row changes; `docs/DECISIONS.md`, `docs/SPEC-STATUS.md`, `docs/ARCHITECTURE.md`, `docs/VERIFICATION.md`, `docs/PROGRESS.md`.
  - Implements: SPEC 4.6's refusal of a model too large at the surface mesh for a single body too. Gmsh's Delaunay mesher sizes the inside of a body by carrying the sizes of its surface mesh's nodes (each its longest edge) in linearly; the count does the same over a tetrahedral mesh of the surface's nodes and adds up one over the size cubed inside the body, where the volume it finds is the kernel's within 2 percent. It is over the real count where fine sizes are points and lines, and ADR-270's count by one size is over it on grooved skins, so a body's count is the smaller of the two, which was at most 1.156 times the real count on every body measured (both over it on a family of grooved shafts); past 1.5 times the per-body limit the body is refused with the engine's own rows, so M20.25's retries and the words follow as for the engine's refusal. The whole model is refused where each body's larger of ADR-270's count and this one add up past 1.5 times its limit, or ADR-270's counts past 1.25 times it, as before.
  - Exit: tests that fail on `main` and pass on the branch: the count's parts by hand (a node's size, the nodes kept, a point inside, the integral exact for sizes carried linearly, a cube's count), a body refused past the margin by its smaller count and not under it, the whole model's sums, the sizes that would fit, the words; a grooved shaft refused before its volume mesh with the per-body limit set between the engine's count and this one over 1.5, the grooved cube still meshed with the limit between the real count and ADR-270's, and the second reading's grooved shaft, both counts over its real count, not refused by its own count at a limit of its real count; `make test` green; every family part and outside file run on the branch, none that meshes on `main` refused, and the rows it changes written again.
  - Waits for: M20.40 (the counts it adds to).

- [x] M20.46 **Mesh parts with very small faces: curved elements that fail at a fillet, hole or tip smaller than the mesh, and mid-side nodes put on the far side of a face** (added 2026-12-16 by the coordinator under the maintainer's word to drive the plan, cause 2 of M20.18a's triage, "Jacobian FAIL at small faces", which M20.19 found on a NIST part too: 13 rows of the families' standard set, a NIST file and 18 of the 62 pilot models mesh in seconds and right in volume but fail the gate, every one on the Jacobian of curved elements, so no run takes them; the thin walls of the same triage are M20.47). Done 2026-12-16 (ADR-283): the curving rule puts a boundary mid-side node that raising the order put on the far side of its face back halfway between its corners' parameters, limits a boundary node's move to 0.5 percent of its body's diagonal alone, and makes an element that limit stops as straight as it allows, kept only if it then passes; the 13 families parts, the NIST file and 17 of the 18 pilot models mesh with no element failing, every volume within 0.40 percent (`so101_trigger` keeps one of its two, whose straight edges would need 0.77 percent of the diagonal), and the cases and examples mesh as on `main`, byte for byte. Group A. Physics-critical: `prep/curving.py` (the curving rule, in the mesh job's first child). No migration, no shared schema, route, policy, ledger or seam change; no change to a mesh in which no element was kept curved over the move limit.
  - Changes: `worker/clearfea_worker/prep/curving.py` (`put_back`, `crossing`, `periods`, `ON_ENTITY`; `allowed_move` on the diagonal alone; an element over the limit moved as far as it allows in `straighten_failing`, the log line's counts); `worker/tests/test_curving_small_faces.py` (new), `tests/test_mesh_quality.py`, `tests/test_curving_walls.py` (the record's two new counts); `verification/families/baseline.json` and `baseline.md`, `verification/external/outcomes.json` and its table, `verification/corpus/baseline.json` and `baseline.md` (the rows it changes, written again from a run); `docs/SPEC.md` 4.11 (the Curving row), `docs/DECISIONS.md`, `docs/SPEC-STATUS.md`, `docs/ARCHITECTURE.md`, `docs/VERIFICATION.md`, `docs/PROGRESS.md`, `CLAUDE.md`.
  - Implements: the two causes, found on the families' parts and the real files before anything is changed. (1) An edge across a curved face smaller than the elements spans more than 87 degrees of it, so its mid-side node lies more than a fifth of the edge off its midpoint, past SPEC 4.11's move limit: the limit becomes 0.5 percent of the body's diagonal alone, and an element the limit stops has its edges made as straight as the limit allows, kept only if it then passes the fail line. (2) On faces made from splines Gmsh's search for a face's closest point fails just off the face and answers a corner of its parameters, so raising the order puts mid-side nodes on the far side of the part: a boundary mid-side node of a failing element farther than half its edge from its midpoint is put back halfway between its corners' parameters, across the seam where the face closes on itself. The gate, its lines and the volume check's 0.5 percent are not changed.
  - Exit: tests that fail on `main` and pass on the branch: a block of 10 mm with a fillet of 0.047 mm meshed through the mesh job with no element failing and its volume within a millionth; a hand-built element the limit stops cleared by the move it allows, and one it cannot clear kept curved as before; a mid-side node moved to the far side of a cylinder put back, nothing else moved; an edge across a round face's seam crossing it there; `make test` green; `make verify` green; every case and example meshed on the branch equal to `main`'s where nothing was kept over the limit; the families' rows, the NIST file and the pilot models that failed on the Jacobian measured, volumes within 0.5 percent; the rows it changes written again.
  - Waits for: M20.41 (the rule it changes), M20.39 (the volume check that guards it).
- [x] M20.48 **Read a file's length unit by its common names and from its bodies' own context, and compare the areas and volumes it declares in their own unit** (added 2026-12-16 by the coordinator under the maintainer's word to drive the plan, three items of the fix queue that the outside files' triage found (M20.19, ADR-261): six NIST files name their unit 'MILLIMETRE', which the import read at the right size and then called "not supported", so their geometry asked the user for a unit; NIST `ftc_07`'s `rd` export, which declares an unused context in millimetres beside the inches its body is written in, was refused as `unit_unreadable` even with a unit chosen; and two NIST files whose validation properties are written in square and cubic inches were compared as square and cubic millimetres, a warning of up to 1.66 million percent on a part whose model is right). Done 2026-12-16 (ADR-287). Group A. Physics-critical (the import's unit reading, `geometry/step_units.py`, and its check, `prep/kernel_facts.py`).
  - Changes: `worker/clearfea_worker/geometry/step_units.py` (`_NAMES`, `_units_that_matter`, `declared_measures`, `Measure`, `POWER`), `prep/kernel_facts.py` (`as_written`, `KERNEL_UNIT`; the file's text read once), `apps/web/src/geometry/stepPreview.ts` (`headerUnit` reads the same names and contexts); `worker/tests/test_unit_names_and_contexts.py` (new), `apps/web/test/stepPreview.test.ts`; `verification/external/outcomes.json` and its table (the rows it changes, written again from a run); `docs/DECISIONS.md`, `docs/SPEC-STATUS.md`, `docs/ARCHITECTURE.md`, `docs/VERIFICATION.md`, `docs/PROGRESS.md`.
  - Implements: SPEC 3.1's Units read from file for the files that write a unit by another of its names, and for a file whose contexts declare more than one unit where its bodies are written in one: OpenCASCADE reads each representation's items in its own context's unit (checked on a block written for it, with both kernels), so the unit read is that of the contexts the bodies' representations name, and a context nothing uses no longer makes the unit unclear; a file whose bodies are written in two units is still refused, and a file whose contexts all agree is read as before. SPEC 3.1's Validation-property cross-check (3.2's Validation-property mismatch row) in the unit each property is written in: a declared area or volume that OpenCASCADE's reader took over as written (one in an AREA_UNIT or a VOLUME_UNIT, which it does not convert) is converted from that unit before it is compared, and one whose unit cannot be told is not compared. The words of a unit the file names, the factor still held to the units table's, and SPEC 3.6's limits are not changed.
  - Exit: tests that fail on `main` and pass on the branch: the names of the millimetre, centimetre and metre read, a name whose factor is not the table's refused; a context nothing uses, a placement in another unit beside the body's, a body in inches beside a placement in millimetres, and bodies in two units refused, on texts and on a block imported through the engine at its volume; a millimetre named 'MILLIMETRE' imported in millimetres; each measure's unit, a value taken over as written converted, one the reader converted kept, one whose unit cannot be told left out; a box declaring its properties in square and cubic inches with no finding; the preview's unit equal to the import's on the 33 NIST files; `make test` green; `make verify` green; the 33 NIST files run on the branch, none that imported or meshed on `main` worse, and the rows it changes written again.
  - Waits for: M20.45 (the import's facts it reads beside), M20.19 (the files that found it).
- [x] M20.49 **Compare each validation property a file declares with what it describes, and refuse a body in a context of no length unit beside a declared one** (added 2026-12-16 by the coordinator under the maintainer's word to drive the plan, the false warnings M20.48's work and its second reading left: 18 warnings "check the model's size and shape" on 9 of the 33 NIST files, none true, because OpenCASCADE's reader sets on a shape the last area, volume and point its validation properties write, whatever their names say, so the centre of the file's curves or points and the area of its loose surfaces stood for the part's own, a loose sheet's volume integral went into the part's volume, and a surface's centre was taken as the origin; and the second reading's A4, a body written in a context that declares no length unit beside a context in inches, read as inches where the two kernels read it in millimetres and in metres, so that the import said nothing and every mesh of it was refused). Done 2026-12-16 (ADR-290). Group A. Physics-critical (the import's check, `prep/kernel_facts.py`, and its unit reading, `geometry/step_units.py`, `prep/importing.py`).
  - Changes: `worker/clearfea_worker/geometry/step_units.py` (`validation_groups`, `Group`, `Item`, the names' meanings; `bodies_without_unit`), `prep/kernel_facts.py` (`Declared`, `Readings`, `by_name`, `explains`, `judge`), `prep/report.py` (`Unmatched`, the row's note), `prep/importing.py` (`_read_unit` refuses a body of no length unit at import), `apps/web/src/geometry/stepPreview.ts` (`headerUnit` gives `unitless`), `apps/web/src/geometry/GeometryPanel.tsx` (the preview's words for `unitless` and `several`); `worker/tests/test_validation_by_name.py` (new), `tests/test_unit_names_and_contexts.py`, `apps/web/test/stepPreview.test.ts`; `docs/DECISIONS.md`, `docs/SPEC-STATUS.md`, `docs/ARCHITECTURE.md`, `docs/VERIFICATION.md`, `docs/PROGRESS.md`.
  - Implements: SPEC 3.1's Validation-property cross-check (3.2's Validation-property mismatch row) item by item: the properties are read from the file's text by the names CAx-IF's recommended practices give them, the group a label's values come from found by those values, and each compared with what it describes: a volume with the solids' alone, an area with the solids' or every face's, whichever is nearer, an independent surface area and a surface centre with the loose surfaces', a centre with the solids' (a surface's centre of area where there is no solid); a property of the file's curves, points, bounding box or tessellation is not compared, and one that cannot be matched to what was read (no faces, no loose surface, two values of one property, an item whose meaning cannot be told) is said on the row's note, never as a warning about size. A value no item of the text gives is compared as before. SPEC 3.1's Units read from file: a file whose bodies' representation names a context of no length unit beside a context that declares one is refused at import as `unit_unreadable`, with words that say so; a stored geometry's file is read as its import read it. VALIDATION_LIMIT, the unit reading of every other file and SPEC 3.6's limits are not changed.
  - Exit: tests that fail on `main` and pass on the branch: a box with a loose sheet declaring its solids' and its sheet's properties with no finding; the curves' centre and an independent surface area written after the part's, with no finding; a part's wrong centre hidden behind a curves' true one found; a volume 2 percent off, a centre 1 mm off, a sheet's area 50 percent off and its centre 1 mm off each found beside the sheet; the A4 file refused at import; the upload preview saying so; `make test` green; the 33 NIST files' validation rows on the branch with no finding where `main` had 18, the unit read on 372 real files equal to `main`'s, the preview's unit equal to the import's on 383 files; the robustness rows checked against their record.
  - Waits for: M20.48 (the unit reading and the declared measures it reads beside).
- [x] M20.50 **Hold meshes with 20-node hexahedra to the solvers' limits by what their nodes need** (added 2026-12-16 by the coordinator under the maintainer's word to drive the plan, a fault the second reading of M20.8b found: the stepped shaft swept at 2 mm, first reported as about 55,000 hexahedra and 259,000 nodes (on the example as merged, 47,775 elements, 35,748 of them hexahedra, and 171,678 nodes), passed PaStiX's limit of 148,000 elements, overflowed its factor, and the fallback to SPOOLES then used more than 10 GB for about a quarter of an hour). Done 2026-12-16 (ADR-292). Group A, beside the fault fixes M20.39 to M20.49, since it is one: the limits of ADR-063 were fitted on tetrahedral meshes, and the hexahedra of M20.8a reach them. Physics-critical (the mesh job's summary, `prep/mesh_finish.py`; the run estimate, `apps/api/src/billing/estimate.ts`, which writes nothing to the ledger). Sensitive (the run-start routes).
  - Changes: `packages/spec/src/estimator.ts` (`MeshCounts`, `MeshNodes`, `meshCounts`, `meshNodes`, `limitElements`, `hexahedralNodeWeight`, `hexahedralNodeWeightText`; `elementLimitProblem`, `fallbackSolver`, `estimateMesh`, `estimateMeshSize`, `solveBands` take them), `packages/spec/schemas/estimator.schema.json` (`maxNodes`, `hexahedralNodes` per solver), `packages/spec/schemas/simulation.schema.json` (`MeshBody.nodes`), `packages/spec/estimator.json` (written by `fit.py`), `worker/benchmarks/solver/hexsteps.py` (new) and `hexsteps.json` (its rows), `worker/benchmarks/solver/fit.py`, `worker/clearfea_worker/prep/mesh_finish.py` (`body_node_counts`), `apps/api/src/routes/simulations.ts`, `apps/api/src/routes/runs.ts`, `apps/api/src/billing/estimate.ts`, `apps/web/src/App.tsx`, `apps/web/src/setup/useEstimate.ts`, `apps/web/src/setup/RunPanel.tsx`; their tests and `worker/tests/test_hexahedral_nodes.py` (new); `docs/DECISIONS.md`, `docs/SPEC-STATUS.md`, `docs/ARCHITECTURE.md`, `docs/PROGRESS.md`, `worker/benchmarks/solver/README.md`, `CLAUDE.md`.
  - Implements: SPEC 10.3's per-solver limits and 10.4's estimate for meshes with 20-node hexahedra, as SPEC 4.6 asks of a model too large: refused before the run with what to do. The limits bound the solver's memory, which the fit gives by nodes (ADR-063 item 5); a node of a hexahedral body is measured, on hexahedral and mixed meshes beside tetrahedral ones meshed and solved the same way, to need more solver memory than a node of a tetrahedral one, so a mesh with hexahedra is held to the limit by its tetrahedra and its hexahedral nodes times that measured weight, and estimated with the same weight for memory and one of its own for time. A mesh of tetrahedra is held and estimated exactly as before. A crashed PaStiX run falls back to SPOOLES only within SPOOLES's limit counted the same way. The mesh job records each body's nodes; a mesh with hexahedra made before has every node counted as hexahedral, and a mixed one refused for it is told to be generated again.
  - Exit: tests that fail on `main` and pass on the branch: the three hexahedral meshes measured to crash PaStiX or run it out of memory within today's element limit refused before the run, with words that say why; a hexahedral mesh at its counted limit let through and one node more refused; a mixed mesh counted by its tetrahedra and its hexahedral nodes; the fallback held to SPOOLES's count; each body's nodes recorded by the mesh job; every measured row that solved within its counted limit, and every row that crashed or ran out of memory outside it; `make test` green; the swept verification cases (V-31 to V-38) and V-01 green in `make verify`.
  - Leaves: M23.3's refit on the host the lanes are for, which measures `hexsteps.py`'s rows there too (these rows were measured in a session's container, whose memory matches the host's within the fit's margin, ADR-132, and whose times are only taken as ratios); the count of thin walls before the surface mesh (M20.47), which compares elements, not nodes.
  - Waits for: M20.8a (the hexahedra), M20.11 (the estimate card).

#### Robustness on generated parts and on files from outside the project

Added on 2026-12-12 at the maintainer's word (ADR-239). The engine's corpus is a fixed set of about fifty parts, so it finds only the faults its parts happen to hold, and the faults found on `main` this week were of a few kinds: features very small against the model, sharp tips and poles, unit lines and the confirmed unit, and files written by other programs. These tasks widen the engine corpus tier of SPEC 19.5 with families of parts generated from a few recipes, each sweeping one difficulty with a right answer known for every part, and with openly licensed files from outside the project, fetched at run time and never committed. They change no module on a user's path: they run ClearFEA's own import and mesh jobs as `harness.repair` does and judge what comes out. A part that does not do what its truth says is triaged by ADR-239 item 5: a fault (a fix task added to "Faults found on `main`" by a planning pull request, as M20.16 was), an outcome made honest (a refusal that names its cause before minutes are spent), or a known limit (a row of `docs/VERIFICATION.md` with the threshold the family measured, which the limitations page of M24 reads). None of these tasks fixes what it finds.

- [x] M20.18a **Generated part families: the generator, the judge, and the shapes of one body.** Compute manager and infra lane (ADR-239 item 7: it changes no source file of the worker, so it runs beside groups A, D and R).
  - Changes: a new folder `verification/families/` (the recipes; a generator that writes each part's STEP file and its truth at run time, using `verification/corpus/massprops.py` and the corpus's rules for truth); `verification/harness/families.py` (each part through ClearFEA's import job and mesh job, both child processes, the hand-over checks and the quality gate, as `harness.repair` runs them; the judge; the table); `verification/harness/tests/` (the generator and the judge, in `make test`); `Makefile` (`make families`, with `FAMILIES_SET` quick, standard or full and `FAMILIES_OUT`); `docs/VERIFICATION.md`; `CLAUDE.md` (Commands).
  - Implements: ADR-239 items 1 to 5 for the families of one body. (1) Wall thickness: a plate, a shelled box and a tube whose wall goes from a tenth of the part's size to a ten-thousandth, and a rib of that thickness on a block. (2) Small features against part size: a hole, a fillet, a chamfer, a step and a pin, each from a tenth of the model's diagonal down to a millionth, on a part of 10 mm and one of 1 m; a block with every edge filleted, the fillet shrinking. (3) Sharp angles and tips: a cone whose half angle goes from 80° to 2°, a truncated cone whose flat end shrinks to nothing, a wedge whose angle goes from 170° to 1°, a blind hole ending in a drill's point, a countersink. (4) Curved faces and poles: whole and cut spheres, tori from a ring to a spindle, a revolved spline and a lofted face. (5) Size and units: one part at overall sizes from 1 mm to 50 m; written in each length unit the importer reads and in each way exporters write a unit line (spacing, lower case, a unit by conversion for the inch and for the millimetre, a prefix written as `$`); a unit confirmed at import that differs from the file's. Every part carries its truth (bodies, faces and edges by count; volume and centre in metres, closed-form, or read by OpenCASCADE at generation and marked so where no closed form is practical, as the corpus does) and its expected outcome: meshed, with a verdict no worse than WARN; refused with a named cause (`sharp_tip`, an open sheet, a unit that cannot be read); or a known limit. The machine judges every row: counts exact, volume at import within 1e-6, the mesh's volume within the family's stated tolerance, the outcome as expected, and the time under the part's budget (import 120 s, mesh 300 s; a part over it is stopped and recorded as a time limit, never left to hang). A family's steps and seed are fixed, and the same seed writes the same files, byte for byte. Three sets: quick (about 40 parts: both ends and the middle of every sweep), standard (about 200) and full (every step, several hundred; by hand only). The known faults of ADR-239's context are steps of these families.
  - Exit: `make test` meshes nothing more and takes at most 30 s more (the generator and the judge on a few parts, and the truth of every part of the quick set); the generator run twice writes the same files; `make families` (quick) and the standard set run in the session, their tables and run times in the pull request; every row not as expected is triaged in the pull request and in `docs/VERIFICATION.md` ("Known limits of import and meshing", new) or named as a fault for a planning pull request; nothing is fixed here.
  - Waits for: M20.1b (the corpus baseline first; the same harness folder and `Makefile`).
- [x] M20.18b **Generated part families: bodies together, sweeps, preparation steps, repair and damaged files.** Compute manager and infra lane (ADR-239 item 7).
  - Changes: `verification/families/`, `verification/harness/families.py`, `verification/harness/tests/`, `docs/VERIFICATION.md`.
  - Implements: ADR-239 items 1 to 5 for: (6) Bodies together: two blocks touching on a whole face, on part of a face, along an edge and at a point; a gap and an overlap each from 1 mm down to a micron, square and at an angle; a pin in a hole with its clearance swept; stacks of 2 to 50 blocks. Truth: the touching area, the gap or overlap, and the bond pairs today's detection finds (a task that changes detection, M20.13a, changes these expectations in its own pull request). (7) Sweeps: extrusions of a rectangle, a profile with holes, an L, a star and a filleted profile, at lengths of 1 to 200 times their thickness; bodies that nearly sweep (a draft of 0.01°, a boss on a side wall, a blind hole, a thin flange beside a thicker part); the same parts in metres and in millimetres. Truth: the sweep class of every body and, for a swept body, the elements through the thickness asked. (8) Preparation steps on parts of (1) to (7): a split by a plane through a hole, tangent to a fillet, and a micron from a face; imprint of touching bodies; suppress body. Truth: bodies, faces and volumes after the step, and the preview's counts equal to the result's. (9) Repair: parts made to mesh badly (a strip face from a hundredth of the part's size to a hundred-thousandth, faces nearly in one plane), meshed with repair Off and Automatic and judged by SPEC 4.11's never-worse rule as `harness.repair` judges it. (10) Damaged files: a part of these families with one face left out, one face turned over, one face twice, the file cut short and an entity missing. Truth: the refusal and its cause.
  - Exit: as M20.18a's, for these families; each of (6) to (10) has at least one part that must mesh and one that must be refused.
  - Waits for: M20.18a.
- [x] M20.19 **Openly licensed CAD files from outside the project.** Compute manager and infra lane (ADR-239 item 7). Reading 3 of ADR-210 for files from elsewhere. Done 2026-12-14 (ADR-261): the NIST archive of the recorded hash holds 33 STEP files, not the 34 counted below, and all 33 are taken.
  - Changes: a new folder `verification/external/` (`sources.json`: for each source its address, the version pinned (a commit, or the archive's SHA-256), the licence as the source states it with the link, and every file taken with its SHA-256; a fetch script; the folder the files go to, ignored by git); `verification/harness/families.py` (outside files through the same jobs and judge); `verification/harness/tests/`; `docs/VERIFICATION.md`.
  - Implements: ADR-239 item 6. Two sources beside the engine's pilot models of M20.1b: the NIST CAD models and STEP files with PMI (34 STEP files written by five commercial CAD programs, AP203 and AP242 editions 1 to 3, one in faceted geometry; one archive of 14 MB; its page says they "can be used without any restrictions"), and 200 of the 15,488 STEP files of the MFCAD dataset (MIT licence), picked once by a seed and listed by path and SHA-256. The fetch script downloads them, checks every hash and writes the attribution beside the files; nothing fetched is committed. An outside file has no closed-form truth, so it is judged on what holds for any file: it ends imported or refused with a named cause inside its budget, never a crash or a hang; its volume at import equals OpenCASCADE's own read of the file within 1e-6; it meshes or says why; its verdict. What is committed is the record of each file's outcome (source, path, SHA-256, outcome, counts, verdict, time), never the file.
  - Exit: the fetch script run twice in the session finds the same hashes, and a changed hash stops it with the file's name; both sources run in the session, their table in the pull request; every row not as expected triaged as in M20.18a; each source's licence quoted with its link in `sources.json` and in the attribution file.
  - Waits for: M20.18a.
- [x] M20.20 **The families and the outside files in the phase-end run.** Compute manager and infra lane. Sensitive (`.github/workflows/phase-end.yml`, which this task names). Done 2026-12-14 (ADR-263): two jobs side by side where this block says one job, since the two runs take 43 and 28 minutes on GitHub's runner; the comparison is a module of the harness, `verification/harness/robustness.py`, which this block does not list; the regression made on purpose was a commit on the task's own branch, taken out by the next, not a scratch branch.
  - Changes: `.github/workflows/phase-end.yml` (a job of its own beside M20.1b's corpus job: the standard set of the families and both outside sources), `verification/families/` and `verification/external/` (the baseline files), `docs/VERIFICATION.md`.
  - Implements: SPEC 19.5's engine corpus tier as ADR-239 widens it, and 20.5 ("a milestone closes on a green verification, corpus and browser-test run"). The job fails on a regression against the baseline: a part that met its expectation no longer does, a refusal whose cause changed, or a part over twice its baseline time; a known limit fails only when it gets worse. The job stays under 60 minutes on GitHub by the size of the standard set; the full set stays a run by hand.
  - Exit: a phase-end run started by hand on the branch is green, linked in the pull request with the job's time; a regression made on purpose on a scratch branch turns it red; the baseline files are the tables of that run.
  - Waits for: M20.1b, M20.18b, M20.19.

#### Verification of the step

- [ ] M20.12 **The acceptance case with a swept shell, and the step's exit.** Group A. Reading 4, reading 13.
  - Changes: `verification/acceptance/` (the nozzle-on-shell case meshed with a swept shell), `verification/corpus/` (the pilot share through ClearFEA's deck generator, added to the baseline), `docs/VERIFICATION.md`, `docs/PROGRESS.md`.
  - Implements: SPEC 19.5 (Acceptance, without its classification lines, which M21.1 adds; Engine corpus tier), 20.2 step 3 (exit test), 21.1 items 7 and 14. The cases of 19.5 for this step are written by the task each belongs to; this task checks that all of them pass on `main` together.
  - Exit: the nozzle with a swept shell solved under the standard lane's limits in the session's compute manager (`CLEARFEA_RUNNER=manager`), compared with its tet10 result and hand checks; the share of pilot models whose deck from ClearFEA's generator CalculiX solves, recorded as the baseline from then; a phase-end run on `main`, started by hand, green with the corpus tier, linked in `PROGRESS.md`. The run on a server's standard lane is reading 13's by-hand step.
  - Waits for: M20.1b, M20.8a, M20.9b, M20.3d, M20.6b, M20.20 (the corpus tier as ADR-239 widens it).

#### Last, the cut line (ADR-162), in this order

- [x] M20.10i **Defeature, Merge faces and Collapse edges.** Done 2026-12-16 (ADR-294: the three steps run on the engine's kernel; merge faces and collapse edges take a width or a length under 1 % of the model, as the engine's virtual topology does, in place of M20.3b's reserved groups of faces and list of edges, which nothing stored; a defeature step records what it changed and the mapping report follows it; no migration). cut 2. Group A and the interface lane. Physics-critical (`prep/`).
  - Changes: `worker/clearfea_worker/prep/` (the three steps through the engine), `apps/web/src/commands/`, panels in `apps/web/src/geometry/`, `apps/web/e2e/` (E-16 gains a defeature step).
  - Also changed, beyond this list (ADR-294 says why): `packages/spec/schemas/prep-recipe.schema.json` (the two virtual-topology steps' shapes, what a step found) and `geometry.schema.json` (`Topology.changes`) with their generated types; `apps/api/src/jobs/recipe.ts` (the API reads the three steps as the worker does); `packages/spec/fixtures/remapping-defeature.json` and `remapping-merge-faces.json` (the preparation cases of 19.5); `apps/web/src/App.tsx` and `apps/web/src/setup/help.tsx`; `docs/USER_GUIDE.md`.
  - Implements: SPEC 3.3 (defeature by picked faces or by size, with a preview; virtual topology: merge faces and collapse short edges, offered from the small-feature list with the deviation stated), 4.5 (the actions that offer them), 13.3 (Geometry / Prepare, cut 2).
  - Exit: the defeature and merge-faces preparation cases of 19.5; each step's preview counts equal its result's; `make e2e` green.
  - Waits for: M20.10c, M20.3d.
- [ ] M20.8b **Stacked and revolved sweeps.** cut 1. Group A. Physics-critical (`prep/`).
  - Changes: `worker/clearfea_worker/prep/`, `verification/cases/`, `packages/spec/samples/` (the stepped shaft on hexahedra, M19.6c).
  - Implements: SPEC 4.10 (stacked sweep; revolved sweep).
  - Exit: the stepped shaft in torsion on a stacked sweep and the thick cylinder on a revolved sweep, through the full path; the stepped shaft example loaded on hexahedra with its checks passing.
  - Waits for: M20.8a.
- [ ] M20.8c **Blocks.** cut 1, the first to slip. Group A and the interface lane. Physics-critical (`prep/`).
  - Changes: `worker/clearfea_worker/prep/`, `packages/spec/schemas/simulation.schema.json` (bottleneck: the shared schemas), `apps/web/src/commands/` (Mesh / Method: Blocks), `verification/cases/`.
  - Implements: SPEC 4.10 (blocks: at most 3 cuts in a row and 16 blocks, under a time budget; the model is not cut), 4.2 (Blocks).
  - Exit: the blocks case of 19.5: an L-bracket meshed through blocks, every element face used twice or on a CAD face, results within the tet10 model's own convergence band.
  - Waits for: M20.8b.

**Order.** M20.1a first in group A; its commit is confirmed by the maintainer in its pull request. Beside it, at once: M20.3a in the server lane and M20.4a, which needs nothing and may run beside M20.1a (reading 8).

- Group A, in turn: M20.1a, M20.2a, M20.2b, M20.3b, M20.4b, M20.4c, M20.16 (beside M20.3d, narrow in the files they share), M20.3d (with the server lane), M20.9a, M20.8a, M20.9b, M20.6b (with group D), M20.9d, M20.10h and M20.14 (each with the interface lane), M20.26 (after M20.13a), M20.32 (after M20.26), M20.33 (after M20.32 and M20.18b), M20.34 (after M20.33), M20.37 (after M20.32), M20.39 (after M20.38), M20.40 (after M20.25), M20.41 (after M20.39), M20.42 (after M20.41), M20.43 (after M20.40), M20.44 (after M20.33), M20.45 (after M20.44), M20.46 (after M20.41), M20.48 (after M20.45), M20.49 (after M20.48), M20.50 (beside any of them: it shares no file with them), M20.12; last M20.10i's steps, M20.8b, M20.8c.
- Group D, in turn: M20.4a (with group R and the viewer), M20.5a, M20.5b, M20.6a, then M20.6b (with group A), M20.13a and M20.27 (with the interface lane, after M20.13b). Group R: M20.7a, beside group D.
- Server lane, in turn: M20.3a, M20.3c, M20.3e; M20.3d's routes go with M20.3d.
- Interface lane, in turn: M20.7b, M20.10e and M20.10d (after M20.2a), M20.10a, M20.10b, M20.10c, M20.10f, M20.11, M20.9c, M20.13b, M20.10g, M20.15; last M20.10i.
- Compute manager and infra lane: M20.1b after M20.1a; M20.17 at once, beside anything (it changes no source file), and M20.31 the same; then M20.18a, M20.18b, M20.19 and M20.20, in turn, beside the tasks of groups A, D and R and the interface lane, since they change no source file of the worker or the web app (ADR-239 item 7). They come before M20.12, which closes the step on them.

**Side by side.** A task of group A and a task of group D or R may run at once (reading 8); so may an interface task and a server task with them, within the number of threads at a time. No two tasks change `packages/spec/schemas` at once: M20.2a, M20.2b, M20.3b, M20.3c, M20.3d, M20.4c, M20.8a, M20.8c, M20.9a, M20.9b, M20.9d, M20.10d, M20.13a and M20.27 each do. One task at a time changes the deck generator (M20.4a, M20.5a, M20.5b, M20.6a, M20.6b, M20.13a, M20.27), and none of them runs beside a task of M21 that changes it. One task at a time changes the viewer (M20.4a, M20.7b, M20.9c, M20.10c, M20.10d, M20.10e, M20.10f, M20.13b).

**Flags.** Physics-critical: every task that changes `prep/` (M20.2a, M20.2b, M20.3b, M20.3d, M20.4b, M20.4c, M20.16, M20.22, M20.25, M20.6b, M20.8a, M20.8b, M20.8c, M20.9a, M20.9b, M20.9d, M20.10i, M20.13a, M20.14, M20.26, M20.32, M20.33, M20.34, M20.36, M20.38, M20.39, M20.40, M20.41, M20.42, M20.43, M20.44, M20.45, M20.46, M20.48, M20.49, M20.50), the engine's hand-over (M20.37, M20.45), `deck/` (M20.4a, M20.5a, M20.5b, M20.6a, M20.6b, M20.13a, M20.27) or `results/` (M20.4a, M20.7a). The usage ledger: M20.3c (a prepare job counts no solver time), M20.21 (the Usage page's query, a read). The run estimate (`billing/estimate.ts`, no ledger row): M20.50. Seam: M20.3c (`JobType` gains `prepare`). Sign-in: M20.21. Data access: M20.3a, M20.3c, M20.3d, M20.3e, M20.4b (the mesh records), M20.22 (a simulation set up on a named preparation). Sensitive: M20.1a, M20.1b, M20.3a, M20.3c, M20.3e, M20.20, M20.35, M20.36 and M20.50 (the run-start routes). Screens change in M20.7b, M20.9c, M20.9d, M20.10a to M20.10i, M20.11, M20.13b, M20.14, M20.22, M20.27, M20.35, M20.36, M20.38, M20.48, M20.49 (the upload preview's unit) and M20.50 (the Run panel's limit line and the estimate card's caution).

**Cut line and never cut.** Cut 2: M20.10i. Cut 1: M20.8b, then M20.8c, the first to slip; until they ship, their commands stay greyed and a body of their class is meshed with tetrahedra and says why (reading 9). No task of M20 is on the never-cut list, and none builds something the specification places after launch.

**Exit:** the hex, bond, preparation and repair cases of SPEC 19.5 pass; the corpus tier, with the generated families and the outside files of ADR-239, is at its baseline; deck snapshots cover every face-based load on hex faces; the nozzle with a swept shell runs in the standard lane on the staging host.

### M21: Gate step 4, Model, Solve, Results

**Goal:** the small extras of the launch scope, stress linearisation, and verification cases a user can run and compare.

- [x] M21.1 Stress linearisation (SPEC 11.4): the classification line, odd-point sampling, both linearisation modes, the tables per line, category tags and ratios against limits the user entered, the report tables; no verdict words. Physics-critical. Never cut. Built (2026-12-16, ADR-286): the lines in the setup, worked out in the browser on any run, the Linearize panel, the report's linearisation tables with a graph per line (migration 0060), the nozzle example's two lines at the junction, and SPEC 19.5's Lamé row on V-01 and V-33 within 1 % (`docs/VERIFICATION.md`). The probes and paths of SPEC 12.2's section 17 are not built: they need keeping on the setup as the lines are (ADR-286, Not chosen; `docs/PROGRESS.md`, parked).
- [x] M21.2 Cylindrical support (SPEC 8.1). Physics-critical. Built (2026-12-16, ADR-291): radial, tangential and axial each fixed or free about an axis fitted to each face's mesh, through ADR-039's per-node groups; V-48
- [ ] M21.3 Bearing load, line load and pressure by formula (SPEC 9.1). Physics-critical. cut 3.
- [ ] M21.4 Load cases and combinations (SPEC 9.1). cut 3.
- [ ] M21.5 Path plots (SPEC 11.3); XY plots (cut 4). Path plots built (2026-12-16, ADR-285); their place in the report (SPEC 12.2 section 17) joins M21.1's report tables (ADR-285, Not chosen). XY plots remain, among the cut-line items at the end of the order.
- [ ] M21.6 The Verification tab's case pages with copy-and-run and the comparison panel (SPEC 19.6). Copy-and-run with the panel is cut 5; the read-only pages may not slip.
- [ ] M21.7 Result quantities, and what a contour says about itself (SPEC 11.1, 2.2.1, 2.2.4; placed by ADR-172): the error estimate requested and drawn; the "nodal-averaged" label with the integration-point maximum beside the nodal one and the warning on their ratio; Tresca, maximum shear and equivalent strain; thermal and mechanical strain. Physics-critical.
- [ ] M21.8 Checks before a run (SPEC 8.3, 9.3, 10.5 rows 5, 6, 8, 9 and 10, 6.4, 6.5, 2.2.2; placed by ADR-172): constraint conflicts and the rigid-body count reported before the job is queued; sanity ranges on material values and load magnitudes with the unit pitfall guards, and the deck's unit system stated in the deck view; a non-zero displacement in a modal run; the rigid-mode count compared after a modal solve. Whether the Warnings before a run are acknowledged, as SPEC 1.4 reads, is settled here for all of them, the Warning of M20.29 (bodies meshed without proximity capture, ADR-254 item 5) among them.
- [ ] M21.9 Model and Solve items the ribbon names (SPEC 13.3, 8.1, 8.2, 9.1, 9.2, 2.2; placed by ADR-172): heat flow on a face; Symmetry and Acceleration as items of their own; perfectly insulated; force on edges and vertices; output requests; the modal frequency range; "Large deflection: Off" shown; the Suppressed toggle and scoping by saved selection; the supports and loads worksheets; Check model as a command. Physics-critical where it writes a load.
- [ ] M21.10 Materials (SPEC 6.2 to 6.4; placed by ADR-172): tensile strength; the library's missing entries and its temperature tables, each with a stated source the project may publish; paste and a graph in the table editor.
- [ ] M21.11 Results tools (SPEC 11.2, 11.3, 11.5, 11.7, 11.9; placed by ADR-172): statistics per face and per body with integrals; mass and centre of gravity per part; the other safety-factor theories and limit sources; one result summary table; CSV for every table; GIF; the VTU bundle and the raw-file bundle.
- [ ] M21.12 Report sections (SPEC 12.2, 12.3, 12.4, 6.5; placed by ADR-172): the revision table, scope, assumptions, codes, connections, analysis settings, conclusion and appendix; section ordering; the deck's unit system printed beside the display units; the run id and content hash in the footer.
- [x] M21.13 The published benchmark cases of Tier B (SPEC 19.1; placed by ADR-172): LE1, LE11, FV52, T1 and T4 beside the existing LE10, each with its convergence table, stated in the project's own words with the source cited. Built for LE1 (V-40), T1 (V-41), T4 (V-42) and FV52 (V-43, V-44), with LE10's table; LE11 moved to M21.14, the maintainer's choice (ADR-276).
- [ ] M21.14 A temperature field given by a formula for a thermal stress run (T(x, y, z), in place of a uniform temperature change or a heat solve's result), and NAFEMS LE11 with it as a Tier B case with its convergence table (SPEC 19.1; ADR-276: LE11's field T = r + z is not one a heat solve gives, so ClearFEA cannot enter it today). Physics-critical. The specification's rows for the new input are written by this task's own decision record.

Order: M21.5's path plots and M21.1 first (M21.1's hexahedral case after M20.7); M21.2; the read-only pages of M21.6 (after M19.7). Then M21.7 and M21.11 (after M20.7), M21.8, M21.9 (its face loads after M20.5), M21.10, M21.12 (after M20.9 and M21.1). M21.13 at any time; M21.14 at any time, sharing the formula input of M21.3's pressure by formula with whichever of the two lands second. Last, the cut-line items in this order: M21.3 (after M20.5), M21.4, XY plots, copy-and-run. A task that changes the deck generator never runs beside M20.5 or M20.6. Every task begins with its verification case of SPEC 19.5 and its hand calculation, seen to fail.

**Exit:** the cases of SPEC 19.5 for each task pass; a browser test copies, runs and compares a verification case.

### M22: Gate step 5, touchpoints

**Goal:** the places where the screens follow the server's capabilities (SPEC 17.15), and nowhere else.

- [ ] M22.1 The web app reads `GET /api/capabilities` once at start; the sign-in screen follows `signIn.providers`, `signIn.challenge` and `access`.
- [ ] M22.2 The visitor prompt's wording; the banner and read-only state for an account whose standing is waiting or suspended.
- [ ] M22.3 The title-bar meter from `/api/usage` and the load indicator from `/api/load`.
- [ ] M22.4 The run dialog's refusal text: the server's own words and, where given, the time to try again (SPEC 13.8).
- [ ] M22.5 The Publish command on a run, the feedback target and the footer's links and commits.
- [ ] M22.6 The Feedback command of the Tools tab (SPEC 13.3, 22.1) and notifications in the app and from the browser when a run ends (10.6, 13.8). Placed by ADR-172.

Order: after M19.2; M22.2 after M19.7. One at a time, since each changes the shell.

For this milestone's planning pull request (noted 2026-12-10, ADR-173 item 4; each is a question to settle there, not yet a task): M22.1 must carry the bot-check token from the sign-in screen to `abuse.checkSignUp` across the provider's redirect, which ADR-166 item 3 left to M22; M22.2 must say where a newly signed-in account whose standing is waiting lands, and whether the words a server gives for a standing may carry a link; M22.6 must say what the Feedback command sends when the `feedback` capability names a route of the server and not a page to open. Noted 2026-12-11 (ADR-210 item 4): the sign-in screen still says the workbench is in a closed beta (`apps/web/src/session/SignIn.tsx`, a parked idea of M19.14b); M22.1, which rebuilds that screen, takes the words out.

**Exit:** each state is rendered in unit tests with its capability on and off; with everything off the screens are exactly the open default.

### M23: Gate step 6, lanes and estimator

**Goal:** jobs are sorted into lanes from their estimate and run in slot classes, and the estimate can be relied on.

- [ ] M23.1 Slot classes in the compute manager (SPEC 10.4, 17.5): a slot table per host in its settings, Standard, Quick and Light; the check-in carries it; the statistics additions of 17.8; the step "set its slot table" in `docs/DEPLOYMENT.md` 4.6's runbooks, which M24.8 wrote for today's two lanes (ADR-280).
- [ ] M23.2 Lanes by estimate (SPEC 10.4): admission and stop times as rows of `settings`; a model over the standard lane refused before it is queued, with the limit and the remedies; quick jobs claimed before standard ones (17.5).
- [ ] M23.3 The estimator refitted (SPEC 17.8): rows for hexahedral meshes (M20.50's `hexsteps.py` measured on the host; its first rows were measured in a session's container, ADR-292) and for the engine's mesh jobs; the reported over-prediction reproduced and closed (21.1 item 17); estimate against actual stored per run.
- [ ] M23.4 The job-step benchmark with every slot busy (SPEC 10.4), confirming the slot table.
- [ ] M23.5 Storage and the remaining settings (SPEC 15.6, 14.3, 17.5, 10.1; placed by ADR-172): uploads and runs refused over the storage limit, with a notice before raw output is removed; the seconds of silence before "solver offline" as a setting; the solver's thread count re-decided from M23.4 and shown read-only.

Order: M23.1, M23.2, M23.4, then M23.3 (which also waits for M20.4 and M20.8). M23.5 at any time after M19.4. The refit is made from runs measured on the host the lanes are for, and its pull request records the benchmark set, the measurements and the fit.

**Exit:** the estimate is within ±20% of measured on the benchmark set (an inferred target, SPEC 20.2); one quick-lane and one standard-lane acceptance run finish inside their lanes on the staging host.

### M24: Gate step 7, hardening

**Goal:** the workbench is safe to open to people its operator does not know, and a tag marks it.

- [ ] M24.1 Sandbox review with the engine inside the job container (SPEC 18.3, 17.9); its result in `docs/SECURITY.md` with any fixes it requires. Never cut.
- [ ] M24.2 The isolation suite of SPEC 18.1, extended to spaces, preparations, examples and visitor mode. Never cut.
- [ ] M24.3 `make kill-check` with slot classes.
- [x] M24.4 Export with files, and account deletion with its 30-day grace period (SPEC 14.5). Done 2026-12-16 (ADR-278, migration 0053).
- [x] M24.12 A server's own records told of an account's deletion (SPEC 17.14 rule 7, 14.5; the follow-up ADR-278 item 8 names, added beside M24.4 on 2026-12-16): a method on `UsageHooks` that the workbench calls when a deletion is asked for, cancelled, begun and finished, with an open default that does nothing and a test; a throw changes nothing of the deletion and the change is told again by a later tick; once per change however often the sweep runs. Seam. Sensitive. Done 2026-12-16 (ADR-288, migration 0061).
- [ ] M24.5 The licences in the About box and the known-limitations page, `docs/LIMITATIONS.md` (SPEC 18.6, 19.4).
- [ ] M24.6 A release tag, created by the maintainer.
- [x] M24.7 Repository files (SPEC 18.5 item 6, 18.1; placed by ADR-172; done 2026-12-16, ADR-279): `SECURITY.md` with the security address the maintainer gives, `.github/CODEOWNERS`, `.github/PULL_REQUEST_TEMPLATE.md`, a labeler for the sensitive paths and a minimal `permissions:` block in every workflow of `.github/workflows/`; `SESSION-PROMPTS.md` W4 is its prompt. Sensitive.
- [x] M24.8 Backups and runbooks (SPEC 17.7 rule 6, 17.10, 17.5; placed by ADR-172; done 2026-12-16, ADR-280): a nightly export of the database to the file store, a restore drill with a written result, and the runbooks of `docs/DEPLOYMENT.md` brought to slot classes.
- [ ] M24.9 The nightly verification run (SPEC 19.2, 13.4, 19.6; placed by ADR-172): on idle capacity, never while a user's job waits, it reruns the examples and verification cases of the system space; a rerun that fails its checks keeps the previous stored run and raises an event (not raised yet: the events table's kinds are a database rule, so a new kind means rebuilding that table and changing the admin schema and screen, ADR-181 item 5; until then the failed load is the catalogue's `last_failure`); the fingerprint the loader compares leaves out the solver's and worker's versions, so this run loads with `--force` or adds the versions to it; each page shows the versions and the date of its last run.
- [x] M24.10 Tier D on the pinned solver build (SPEC 19.1; placed by ADR-172): CalculiX's own test decks compared on every pinned build. Done 2026-12-16 (ADR-282): `make ccx-tests` runs the 590 decks of CalculiX 2.21's own archive with the worker image's solver, as shipped and with SPOOLES named, held to `verification/ccx_tests/record.json`, which the fast tier holds to the solver build.
- [ ] M24.11 What a release carries (SPEC 20.4, 20.5; placed by ADR-172): `CHANGELOG.md` (`SESSION-PROMPTS.md` W5) and the roadmap list of SPEC 20.4 with each line's state, which the planned items of the ribbon link to.

Order: M24.7, M24.8 and M24.10 at any time; M24.4 at any time after M19.4, and M24.12 after M24.4. M24.1 and M24.3 after M20.4 and M23.1; the fixes M24.1 requires are tasks of their own. M24.2 after M19.7 and M20.3. M24.9 after M19.6 and M21.6. M24.5 and M24.11 are finished when everything else is merged, and M24.6 is last. Nothing new is built in this step: a gap found here becomes a task of the milestone it belongs to.

For this milestone's planning pull request (noted 2026-12-10, ADR-173 item 4; a question to settle there, not yet a task): with M24.4, whether `UsageHooks` gains a method that tells a server an account was deleted. It would be a new method on a seam interface, so it lands with a decision record, an open default and a test (SPEC 17.14 rule 7), as a seam task before M24.4. M24.4 went ahead without one (ADR-278 item 8): a server reads the user row's three times of a deletion; the method, if wanted, is a seam task of its own. It is M24.12 (ADR-288): `UsageHooks.onAccountDeletion`.

**Exit:** every item ticked in `PROGRESS.md` with its evidence; the verification, corpus and browser tiers green on the tag.

### Specified for launch, in no gate step

`SPEC-STATUS.md` found 81 Phase 0 rows of the specification that are not fully built and that no gate step's contents name. ADR-164 left them unplaced until their gate step started. ADR-172 (accepted 2026-12-10) places them all at once, so that the plan as a whole can be judged: 75 are in the tasks marked "placed by ADR-172" above, four of them with one part left for later, and their rows in `SPEC-STATUS.md` name the task; the other 6, and those four parts, are in the list below. Nothing is placed until the maintainer merges that record.

## After the launch gate

Not planned in detail. The order is SPEC 20.3 (ADR-161): the first releases carry anything moved by the cut line and the report's verification record; then N1, a first nonlinear slice; T1, the nozzle on a cylindrical shell; N2, the rest of nonlinear; T2, the remaining templates; A, Code_Aster; P, platform features.

Left for the first releases after launch by ADR-172, each because it is good-to-have, or belongs with a later block, or is large and nothing at launch depends on it:

- Good-to-have rows: a zip of STEP files and the validation-property cross-check (SPEC 3.1); axis-locked orbit (3.5); specific heat stored (6.2); the hinge support (8.1).
- With the block that needs them: weak springs (2.2.1 names them at launch, 7.6 places them in Phase 1); a rigid or deformable choice and a search radius for remote loads (9.1, 7.5), which arrive with remote points in N2, the load staying as built until then (ADR-041).
- Large, with nothing at launch waiting on them: pictures drawn on the server from a saved view (11.9), so that a report needs no open browser; the report builder's templates, standard-text blocks and live preview (12.3).
- Small: the integration-point output toggle at L3 (2.2.1); an accessibility conformance check and the tablet and phone layouts (13.11, 18.8).

## Working method

- One task is one branch and one pull request where practical.
- A task is complete when its code is merged, its tests exist, and `PROGRESS.md` is updated.
- If a task turns out much larger than expected, stop, split it in this file, and note why in `PROGRESS.md`.
- Milestones close only after a full verification run and a full end-to-end run are green.
- From M18 on, a milestone closes when its exit test above is met and the phase-end run is green on `main`; the corpus tier joins that run once M20.1 adds it.
- From M19 on, more than one milestone is open at a time (M19, M20 and M21 overlap). "The current milestone" in `CLAUDE.md` means the milestone of the task a session was given; a session still builds one task and nothing from another.
- Tasks run side by side only as "The launch scope and the order across milestones" allows: different lanes, and no shared bottleneck file.
