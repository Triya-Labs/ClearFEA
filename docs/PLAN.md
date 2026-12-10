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

**Proposed 2026-12-10 (ADR-172); it takes effect when the maintainer merges the pull request that adds it.**

**What the gate delivers.** Phase 0 of SPEC 0.5 is the launch scope. The seven gate steps of SPEC 20.2 name most of it. The status map found 81 Phase 0 rows that are not fully built and that no gate step names; ADR-172 places each of them, as a task in the milestone it belongs to (M19.11 to M19.14, M20.13, M20.14, M21.7 to M21.13, M22.6, M23.5, M24.7 to M24.11) or in the list under "After the launch gate". When M19 to M24 are closed, every Phase 0 must-have of the specification is built except the rows on that list, and the specification's own "first releases after launch" items (the report's verification record, SPEC 12.2 row 14; email notifications, 10.6).

**No date drives this plan.** Tasks are ordered by what they depend on. The cut line (ADR-162) stays as written, and is applied only on the maintainer's word: until he says so, a cut-line task is built, last in its milestone.

**Lanes.** A task belongs to the lane whose files it mostly changes. Two tasks run side by side only when they are in different lanes and neither waits for the other.

| Lane | Files | Milestones it carries |
| --- | --- | --- |
| Interface | `apps/web/` | M19 shell, M20.10 and M20.11, M21's panels and results tools, M22 |
| Server | `apps/api/`, its migrations | M19.4, M19.8, M19.9, M19.13, M23.2, M23.5, M24.4, M24.8, M24.9 |
| Engine and physics | `worker/`, `verification/` | M20.1 to M20.9, M20.12, M21's deck and result work, M24.10 |
| Compute manager | the manager and `infra/` | M23.1, M23.4, M24.1, M24.3 |

Three things are single-file bottlenecks, so only one task at a time changes each, whatever its lane: the shared schemas in `packages/spec/schemas`, the deck generator with its load translation (`worker/clearfea_worker/deck/`), and the viewer (`apps/web/src/viewer/`). Every task also adds lines to `PROGRESS.md`, `SPEC-STATUS.md` and often `DECISIONS.md`; a task takes the next free decision record and migration numbers when its pull request opens, and renumbers before merge if another task took them first.

**What waits for what, across milestones.** The order inside a milestone is in its own "Order" line.

| Task | Waits for | Why |
| --- | --- | --- |
| Every interface task after M19.3 | M19.1, M19.2, M19.3 | The shell is rebuilt first, and every existing browser test must pass in it before anything is added (SPEC 21.3) |
| M19.6, M19.7, M20.3, M24.2, M24.4 | M19.4 | Examples live in the system space; a preparation is a space-owned record; deletion and the isolation suite follow the space policy |
| M20.1 | The maintainer names the engine's commit (SPEC 4.9) | The engine is folded in at one stated commit |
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

**Each milestone opens with a short planning pull request** that splits a task found too large, with no code. This section fixes the order between tasks; it does not replace that step.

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

- [ ] M19.0 Browser-test tooling, before anything else: move the pinned `@playwright/test` in `apps/web/package.json` and `pnpm-lock.yaml` to a version whose browser build the machines that run sessions carry, so that a session can run `make e2e` as CI does. No test changes; E-01 to E-12 pass as they are. Sensitive (a dependency manifest).
- [ ] M19.1 Command registry (SPEC 13.3): every existing ribbon command as one entry (name, tooltip, icon, level, workspace, tab, group, planned or not, shortcut, action); the ribbon drawn from it.
- [ ] M19.2 The four workspaces, Prepare, Model, Solve and Results, with the ribbons of SPEC 13.3: existing commands placed, planned items greyed with their block; the switcher, Ctrl+1 to Ctrl+4 and the rules of 13.2; Simple and Advanced modes (0.6); the layout of 13.1. Never cut.
- [ ] M19.3 Every existing browser test (E-01 to E-12) passes in the new shell, before anything is added to it.
- [ ] M19.4 Spaces (SPEC 14.2): every owned record belongs to a space; a personal space per user whose id equals the user's id; one policy function `can(user, action, record)` in the data-access layer; the system-owned space. Its own reviewed migration with isolation tests (17.7). Sensitive.
- [ ] M19.5 Start page at `/app` (SPEC 13.4): New, Recent and Projects (as built in M14), the Examples and Verification tabs, Usage.
- [ ] M19.6 The launch examples (SPEC 13.4): `packages/spec/samples/manifest.json` and the models beside it, each made for this project and sized for the quick lane; held as records of the system space by running each through the full platform path. The final list and artwork are the maintainer's (21.2 question 5). Never cut.
- [ ] M19.7 Visitor mode (SPEC 13.4): read-only pages at `/app/s/<id>` for examples and verification cases; a prompt on edit, Generate, Run and Copy; "Copy to my projects" for a signed-in user, with the stored run. Isolation tests: a visitor reads examples and nothing else.
- [ ] M19.8 GitHub sign-in beside Google, with the same allowlist (SPEC 14.1). Sensitive.
- [ ] M19.9 Admin role (SPEC 16.1): a `role` on the user record in place of the `ADMIN_EMAIL` check, which stays only to make the first admin; a stated reason on every audited action that affects a user.
- [ ] M19.10 Command search, Ctrl+K, over the registry (SPEC 13.5). cut 4.
- [ ] M19.11 Viewer toolbar and selection (SPEC 3.3, 3.5, 13.1; placed by ADR-172): the selection filter for bodies, faces, edges and vertices with its keys; box select with its direction rule; expand, invert and select other; hide, isolate and show all with their keys; the numpad views.
- [ ] M19.12 Shell conventions (SPEC 13.3 Tools, 13.6, 13.7, 13.10, 13.11; placed by ADR-172): dark by default; the shortcuts of 13.10 and the keyboard map, both drawn from the registry; the Tools tab's Model info command; the suppressed and potential-problem tree marks; the panel contract of 13.7 (Enter saves, Esc discards, navigation autosaves; typed units; a help link per field).
- [ ] M19.13 Admin actions (SPEC 16.1, 16.2, 10.7; placed by ADR-172): reclassify a failure with a reason, which returns its solver time through the ledger's own return entry; grant time through `grantSeconds`; the Users tab's sign-in provider and storage; active users today on the Overview. Physics-critical (`apps/api/src/billing/`). A browser test covers the admin actions (SPEC 19.5).
- [ ] M19.14 First-run experience (SPEC 13.9; placed by ADR-172): a first sign-in opens the Examples tab with the tutorial marked "start here"; opening it copies it and runs the guided overlay; `docs/USER_GUIDE.md` rewritten for the new shell.

Order: M19.0 alone and first. Then, in the interface lane, M19.1, M19.2, M19.3 in turn, and after them M19.5, M19.11, M19.12. Beside them, in the server lane, M19.4, then M19.9, M19.13 and M19.8 in turn; the decision record of M19.4 is written first and its migration is tried on a database seeded with realistic data before its pull request opens. M19.6 after M19.4 and M19.5; M19.7 after M19.6; M19.14 after M19.7. M19.10 last.

M19.6 builds the manifest, the route from a definition to a stored run, and every example today's workbench can solve as specified. Two examples need what later tasks build: the nozzle's classification lines arrive with M21.1 and the stepped shaft's hexahedral mesh with M20.8. Until then they ship in the form today's workbench solves (the nozzle without lines, the shaft on tetrahedra), and each of those tasks finishes its example. The pictures are saved views of each example's own stored result unless the maintainer supplies artwork.

**Exit:** every existing browser test passes in the new shell; a visitor opens an example read-only and is prompted on Run; sign in and copy; isolation tests pass with spaces and the system space.

### M20: Gate step 3, Prepare

**Goal:** geometry preparation and meshing run on the engine behind one adapter, bodies that can be swept are meshed with hexahedra, and a mesh carries a quality verdict before anything is solved.

- [ ] M20.1 Fold the engine in, not connected (SPEC 4.9, ADR-155): `worker/mesh0_mesher/` intact at its pinned commit; its pinned dependencies in `worker/uv.lock`; its own tests and part corpus as a test tier; the baseline of that tier recorded (21.1 items 6 and 7).
- [ ] M20.2 The adapter, `worker/clearfea_worker/prep/` (SPEC 4.9): the `import` job through the engine; `topology.json` with fingerprints, the check report and the sweep class per body; every hand-over verified; units converted at the adapter only. Physics-critical.
- [ ] M20.3 Preparations and recipes (SPEC 3.8, 3.4): `prep-recipe.schema.json` version 1 in `packages/spec`; the preparation record and its migration; the `prepare` job in a Light slot, with a preview per step; re-mapping by name, tag and fingerprint with a mapping report; the preparations history.
- [ ] M20.4 Volume mesh version 3 (SPEC 4.9), version 2 still readable; the `mesh` job through the engine with the sizing set of 4.1 and 4.2; reuse by preparation hash and mesh-settings hash (4.8).
- [ ] M20.5 Hexahedra in the deck generator (SPEC 4.10, 5): C3D20R and C3D20, every face-based load of Sections 8 and 9 on hex faces, consistent nodal forces on 8-node faces; a deck snapshot per face-based load on hex faces. Physics-critical.
- [ ] M20.6 Hexahedra in bonds (SPEC 7.1): a swept body tied to its tetrahedral neighbour by equations; shared-face meshing as an option per group of bodies (3.3). Physics-critical.
- [ ] M20.7 Hexahedra in the result reader and the viewer (SPEC 4.10 item 4): fields, exterior surface, cut planes, iso-surfaces and probes on meshes that mix C3D10 and C3D20R. Physics-critical.
- [ ] M20.8 Sweeps exposed (SPEC 4.10): one-to-one; then stacked and revolved (cut 1); then blocks (cut 1, the first to slip). Method per body, sweepable bodies with reasons, source and target.
- [ ] M20.9 Quality gate, quality report and automatic repair (SPEC 4.3, 4.4, 4.11), and the failure diagnostics of 4.5.
- [ ] M20.10 The Prepare ribbon's launch commands (SPEC 13.3, 3.1 to 3.3): healing options, the geometry check panel, small features, split by plane, imprint, share topology, suppress body; measure and mass properties; saved selections, with "From CAD names" for `NS_` tags; defeature, merge faces and collapse edges (cut 2); the size and method panels; mesh export.
- [ ] M20.11 The estimate card (SPEC 4.6) before Generate and before Run.
- [ ] M20.12 Verification (SPEC 19.5): the hex, hex-to-tet bond, blocks, preparation and repair cases; the corpus tier; the nozzle-on-shell acceptance case with a swept shell.
- [ ] M20.13 Rules of the mesh and of bonds that the code does not yet follow (SPEC 4.1, 5, 7.1, 10.5 row 10; ADR-164 item 1; placed by ADR-172): first-order tetrahedra blocked for structural runs; the bond review list with a detection tolerance, gap or penetration per pair, swap of sides, bulk edit and re-detect; unmatched nodes reported as a warning. Physics-critical.
- [ ] M20.14 Plane face split and scale as recipe steps (SPEC 3.3; placed by ADR-172).

Order: M20.1, M20.2, M20.3 and M20.4 in turn (M20.3 also waits for M19.4). Then M20.5 and M20.6 in turn, since both change the deck generator, with M20.7 beside them; M20.5 to M20.7 before M20.8. M20.9 and M20.11 after M20.4. M20.10 after M19.2 and M20.3, group by group: healing, split, imprint, the geometry check, tetrahedra and one-to-one swept hexahedra first. M20.13 after M20.6; M20.14 after M20.3. Last, in this order from the end: blocks; stacked and revolved sweeps; defeature, merge faces and collapse edges. M20.12's cases are written with the task each belongs to, before its code, and seen to fail first.

**Exit:** the hex, bond, preparation and repair cases of SPEC 19.5 pass; the corpus tier is at its baseline; deck snapshots cover every face-based load on hex faces; the nozzle with a swept shell runs in the standard lane on the staging host.

### M21: Gate step 4, Model, Solve, Results

**Goal:** the small extras of the launch scope, stress linearisation, and verification cases a user can run and compare.

- [ ] M21.1 Stress linearisation (SPEC 11.4): the classification line, odd-point sampling, both linearisation modes, the tables per line, category tags and ratios against limits the user entered, the report tables; no verdict words. Physics-critical. Never cut.
- [ ] M21.2 Cylindrical support (SPEC 8.1). Physics-critical.
- [ ] M21.3 Bearing load, line load and pressure by formula (SPEC 9.1). Physics-critical. cut 3.
- [ ] M21.4 Load cases and combinations (SPEC 9.1). cut 3.
- [ ] M21.5 Path plots (SPEC 11.3); XY plots (cut 4).
- [ ] M21.6 The Verification tab's case pages with copy-and-run and the comparison panel (SPEC 19.6). Copy-and-run with the panel is cut 5; the read-only pages may not slip.
- [ ] M21.7 Result quantities, and what a contour says about itself (SPEC 11.1, 2.2.1, 2.2.4; placed by ADR-172): the error estimate requested and drawn; the "nodal-averaged" label with the integration-point maximum beside the nodal one and the warning on their ratio; Tresca, maximum shear and equivalent strain; thermal and mechanical strain. Physics-critical.
- [ ] M21.8 Checks before a run (SPEC 8.3, 9.3, 10.5 rows 5, 6, 8, 9 and 10, 6.4, 6.5, 2.2.2; placed by ADR-172): constraint conflicts and the rigid-body count reported before the job is queued; sanity ranges on material values and load magnitudes with the unit pitfall guards, and the deck's unit system stated in the deck view; a non-zero displacement in a modal run; the rigid-mode count compared after a modal solve.
- [ ] M21.9 Model and Solve items the ribbon names (SPEC 13.3, 8.1, 8.2, 9.1, 9.2, 2.2; placed by ADR-172): heat flow on a face; Symmetry and Acceleration as items of their own; perfectly insulated; force on edges and vertices; output requests; the modal frequency range; "Large deflection: Off" shown; the Suppressed toggle and scoping by saved selection; the supports and loads worksheets; Check model as a command. Physics-critical where it writes a load.
- [ ] M21.10 Materials (SPEC 6.2 to 6.4; placed by ADR-172): tensile strength; the library's missing entries and its temperature tables, each with a stated source the project may publish; paste and a graph in the table editor.
- [ ] M21.11 Results tools (SPEC 11.2, 11.3, 11.5, 11.7, 11.9; placed by ADR-172): statistics per face and per body with integrals; mass and centre of gravity per part; the other safety-factor theories and limit sources; one result summary table; CSV for every table; GIF; the VTU bundle and the raw-file bundle.
- [ ] M21.12 Report sections (SPEC 12.2, 12.3, 12.4, 6.5; placed by ADR-172): the revision table, scope, assumptions, codes, connections, analysis settings, conclusion and appendix; section ordering; the deck's unit system printed beside the display units; the run id and content hash in the footer.
- [ ] M21.13 The published benchmark cases of Tier B (SPEC 19.1; placed by ADR-172): LE1, LE11, FV52, T1 and T4 beside the existing LE10, each with its convergence table, stated in the project's own words with the source cited.

Order: M21.5's path plots and M21.1 first (M21.1's hexahedral case after M20.7); M21.2; the read-only pages of M21.6 (after M19.7). Then M21.7 and M21.11 (after M20.7), M21.8, M21.9 (its face loads after M20.5), M21.10, M21.12 (after M20.9 and M21.1). M21.13 at any time. Last, the cut-line items in this order: M21.3 (after M20.5), M21.4, XY plots, copy-and-run. A task that changes the deck generator never runs beside M20.5 or M20.6. Every task begins with its verification case of SPEC 19.5 and its hand calculation, seen to fail.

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

**Exit:** each state is rendered in unit tests with its capability on and off; with everything off the screens are exactly the open default.

### M23: Gate step 6, lanes and estimator

**Goal:** jobs are sorted into lanes from their estimate and run in slot classes, and the estimate can be relied on.

- [ ] M23.1 Slot classes in the compute manager (SPEC 10.4, 17.5): a slot table per host in its settings, Standard, Quick and Light; the check-in carries it; the statistics additions of 17.8.
- [ ] M23.2 Lanes by estimate (SPEC 10.4): admission and stop times as rows of `settings`; a model over the standard lane refused before it is queued, with the limit and the remedies; quick jobs claimed before standard ones (17.5).
- [ ] M23.3 The estimator refitted (SPEC 17.8): rows for hexahedral meshes and for the engine's mesh jobs; the reported over-prediction reproduced and closed (21.1 item 17); estimate against actual stored per run.
- [ ] M23.4 The job-step benchmark with every slot busy (SPEC 10.4), confirming the slot table.
- [ ] M23.5 Storage and the remaining settings (SPEC 15.6, 14.3, 17.5, 10.1; placed by ADR-172): uploads and runs refused over the storage limit, with a notice before raw output is removed; the seconds of silence before "solver offline" as a setting; the solver's thread count re-decided from M23.4 and shown read-only.

Order: M23.1, M23.2, M23.4, then M23.3 (which also waits for M20.4 and M20.8). M23.5 at any time after M19.4. The refit is made from runs measured on the host the lanes are for, and its pull request records the benchmark set, the measurements and the fit.

**Exit:** the estimate is within ±20% of measured on the benchmark set (an inferred target, SPEC 20.2); one quick-lane and one standard-lane acceptance run finish inside their lanes on the staging host.

### M24: Gate step 7, hardening

**Goal:** the workbench is safe to open to people its operator does not know, and a tag marks it.

- [ ] M24.1 Sandbox review with the engine inside the job container (SPEC 18.3, 17.9); its result in `docs/SECURITY.md` with any fixes it requires. Never cut.
- [ ] M24.2 The isolation suite of SPEC 18.1, extended to spaces, preparations, examples and visitor mode. Never cut.
- [ ] M24.3 `make kill-check` with slot classes.
- [ ] M24.4 Export with files, and account deletion with its 30-day grace period (SPEC 14.5).
- [ ] M24.5 The licences in the About box and the known-limitations page, `docs/LIMITATIONS.md` (SPEC 18.6, 19.4).
- [ ] M24.6 A release tag, created by the maintainer.
- [ ] M24.7 Repository files (SPEC 18.5 item 6, 18.1; placed by ADR-172): `SECURITY.md` with the security address the maintainer gives, `.github/CODEOWNERS`, `.github/PULL_REQUEST_TEMPLATE.md`, a labeler for the sensitive paths and a minimal `permissions:` block in every workflow of `.github/workflows/`; `SESSION-PROMPTS.md` W4 is its prompt. Sensitive.
- [ ] M24.8 Backups and runbooks (SPEC 17.7 rule 6, 17.10, 17.5; placed by ADR-172): a nightly export of the database to the file store, a restore drill with a written result, and the runbooks of `docs/DEPLOYMENT.md` brought to slot classes.
- [ ] M24.9 The nightly verification run (SPEC 19.2, 13.4, 19.6; placed by ADR-172): on idle capacity, never while a user's job waits, it reruns the examples and verification cases of the system space; a rerun that fails its checks keeps the previous stored run and raises an event; each page shows the versions and the date of its last run.
- [ ] M24.10 Tier D on the pinned solver build (SPEC 19.1; placed by ADR-172): CalculiX's own test decks compared on every pinned build.
- [ ] M24.11 What a release carries (SPEC 20.4, 20.5; placed by ADR-172): `CHANGELOG.md` (`SESSION-PROMPTS.md` W5) and the roadmap list of SPEC 20.4 with each line's state, which the planned items of the ribbon link to.

Order: M24.7, M24.8 and M24.10 at any time; M24.4 at any time after M19.4. M24.1 and M24.3 after M20.4 and M23.1; the fixes M24.1 requires are tasks of their own. M24.2 after M19.7 and M20.3. M24.9 after M19.6 and M21.6. M24.5 and M24.11 are finished when everything else is merged, and M24.6 is last. Nothing new is built in this step: a gap found here becomes a task of the milestone it belongs to.

**Exit:** every item ticked in `PROGRESS.md` with its evidence; the verification, corpus and browser tiers green on the tag.

### Specified for launch, in no gate step

`SPEC-STATUS.md` found 81 Phase 0 rows of the specification that are not fully built and that no gate step's contents name. ADR-164 left them unplaced until their gate step started. ADR-172 (proposed 2026-12-10) places them all at once, so that the plan as a whole can be judged: 75 are in the tasks marked "placed by ADR-172" above, four of them with one part left for later, and their rows in `SPEC-STATUS.md` name the task; the other 6, and those four parts, are in the list below. Nothing is placed until the maintainer merges that record.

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
