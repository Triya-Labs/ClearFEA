# Architecture

How ClearFEA is put together. Product scope lives in `DECISIONS.md`; this file covers system design. Technology choices here are recorded as ADRs in `DECISIONS.md` and are marked proposed until the maintainer confirms them.

## 1. Overview

ClearFEA has three parts that talk only over HTTPS.

```
 Browser                      API                           Job worker
+-----------------+     +----------------------+     +------------------------+
| React app       |     | Cloudflare Worker    |     | Python container       |
| three.js viewer | <-> | Hono routes          | <-> | Gmsh  (import, mesh)   |
| units, forms    |     | D1  (records)        |     | CalculiX (solve)       |
+-----------------+     | R2  (files)          |     | result processing      |
                        | billing, estimator   |     | report assembly        |
                        +----------------------+     +------------------------+
```

- The **browser** holds no authority. It edits a setup document, shows geometry and results, and asks the API for everything.
- The **API** owns all records, all permissions, all money and all job state. It never runs heavy computation.
- The **job worker** runs heavy computation and nothing else. It holds no storage credentials and no user sessions. It claims a job, fetches inputs through URLs the API gives it, runs, uploads outputs, and reports back.

The same three parts run on localhost in Phase 0 and in the cloud in Phase 1. Only configuration differs.

| Part | Phase 0 (localhost) | A deployed server (M10, ADR-095; deployed by hand, ADR-171) |
| --- | --- | --- |
| Frontend | Vite dev server | Static assets of the API's Worker, same origin, at the server's own domain |
| API | `wrangler dev` (local Workers runtime) | Cloudflare Workers (Paid plan) |
| Database | Local D1 (SQLite file) | Cloudflare D1 |
| File storage | Local R2 emulation | Cloudflare R2; the worker moves files through presigned R2 URLs |
| Sign-in | Seeded password users (ADR-022) | Better Auth, Google only, admin-managed allowlist |
| Job worker | One long-running Docker container that polls | AWS ECS Fargate tasks running the same image, started by the API when work is queued and stopped after 10 idle minutes |
| Light jobs (import, report) | Same container | Same machines (a fast path such as AWS Lambda is not decided) |

The live set-up is described in section 11 and the maintainer's steps in `DEPLOYMENT.md`.

## 2. Repository layout

```
apps/web/            React + Vite + TypeScript frontend
apps/api/            Cloudflare Worker (Hono), D1 migrations
worker/              Python package clearfea_worker and Dockerfile
packages/spec/       JSON Schemas, units.json, shared fixtures
verification/        Benchmark cases: geometry, spec, reference values
infra/               docker-compose.yml, later cloud deployment
docs/
```

Tooling: pnpm workspaces for TypeScript, `uv` for Python, a top-level `Makefile` as the single entry point.

## 3. The face identity chain

This is the highest-risk design point. A user clicks a face in the viewer and applies a pressure. That same face must be found in the mesh, written into the solver input as the right element faces, and later used to report reactions.

1. **Import.** Gmsh reads the STEP file with its OpenCASCADE kernel and converts lengths to metres. Each body (volume) and face (surface) gets an integer tag.
2. **Topology file.** The worker writes `topology.json`: for each body and face, its tag, type (plane, cylinder, other), area, centroid, bounding box and parent body; since M2.8 also each edge's tag, length, bounding box, the faces it bounds and a polyline the viewer draws and picks it by (ADR-045); since M4.1 each body's part name from the STEP assembly tree, when the file gives one (ADR-058). Since M4.2 also the candidate bonds: pairs of faces of different bodies that touch over an area within `bondTolerance`, with contact area and gap (ADR-059). This file is the reference for face and edge identity.
3. **Display mesh.** The worker tessellates each face and writes one binary file with triangles grouped by face tag (`packages/spec/display-mesh.md`). The viewer uses this for rendering and picking, so a click resolves to a face tag.
4. **Spec.** Loads and supports in the `SimulationSpec` reference face tags (and body tags) of a specific geometry id.
5. **Mesh.** Gmsh meshes the same imported geometry, with a global size, the element order and local sizes on faces, edges or bodies as background fields (ADR-045). Each body is meshed on its own: touching bodies keep separate faces and nodes, and bonds join them in the deck (M4.3, ADR-060). Surface elements carry their face tag. The worker writes, for every face tag, the list of volume-element faces lying on it. The mesh file format is `packages/spec/volume-mesh.md` (ADR-028).
6. **Deck.** The deck generator turns face tags into CalculiX node sets and element-face surfaces, and each tied bond's two faces into equations between their nodes.
7. **Results.** Reaction sums and face-based result tables use the same sets.

Rules that keep the chain intact:

- Gmsh and OpenCASCADE versions are pinned. Tags are only guaranteed stable for the same file with the same versions.
- The mesh job re-imports the STEP file and compares each face's area and centroid (and each edge's length, box and faces) against `topology.json`. Any mismatch fails the job as a platform fault.
- A geometry record is immutable. A new upload is a new geometry with new tags.
- Since M16.3 the browser reads a chosen file first with its own OpenCASCADE (occt-import-js, pinned; ADR-117, ADR-140) for a preview and to refuse a broken or empty file before upload. Its faces are never picked or stored: the chain starts at the server's import. M16.4 found the two numberings agree on every test model, but the rule stands for files from other CAD systems.

Milestone M1 starts with a spike that proves this chain on three models before any UI is built on it.

## 4. Data model

D1 tables (SQLite). Every table except configuration has `owner_id`, the user who made the record.

**Spaces (M19.4a and M19.4b, SPEC 14.2, ADR-174, ADR-177).** A record belongs to a space. Migration 0042 added the `spaces` table and a `space_id` on the fourteen space-owned tables: `projects`, `folders`, `geometries`, `simulations`, `meshes`, `simulation_meshes`, `runs`, `materials`, `views`, `report_options`, `report_figures`, `report_branding`, `share_links` and `jobs`. Every user has one personal space whose id is the user's id; the database makes it in the statement that makes the user row (the trigger `users_personal_space`, so an insert into `users` reports two changes). One system space, `SYSTEM_SPACE_ID` in `apps/api/src/db/users.ts`, owned by no user, holds the examples and verification cases; the one account that may write it, the system account (login `system`, "Examples (system account)"), has the same id and is made the first time the examples loader signs in with the server's verification token (`POST /api/session/verification?account=system`, M19.6a, ADR-181). **The policy** (`apps/api/src/db/policy.ts`) is the one place that decides who may read or change a record: `can(user, action, record)` answers whether the record's space is the user's personal space, and for the system space answers yes to the system account alone, so every signed-in user is refused there, the admin included. One reader that is no account, the visitor (`VISITOR_ID`, M19.7a, ADR-182), may read the system space and nothing else and write nowhere: the visitor routes read as it, for a signed-in user too. Every statement the data-access layer runs for a user compares `space_id` with `scope(userId, "read" or "write")`, the space the user acts in if the policy allows the action and otherwise a value no space has; every insert writes it as the record's space. `owner_id` stays the user who made the record, and no statement for a user compares it. The statements in which no user acts (a worker's report for a job it holds, the sweeps, the queue's counts and its limits per user, the admin dashboard's lists, a share link's look-up by token) are listed by name with their reasons in `apps/api/test/isolation.test.ts`, which fails on any other query in `apps/api/src/db/` that names a space-owned table without asking the policy. The admin dashboard's cancel and re-queue reach the jobs of every user's space and refuse a job of the system space (`adminCan`). **At the database** (migration 0043): a folder and its parent, a project and its folder, a geometry and its project and a simulation and its geometry are of one space, beside migration 0029's rule of one owner. The column can be null in the schema, and the database lets a record without a space be written, because code from before migration 0042 writes it so and must still run after a rollback. Nobody sees such a record, and a job without a space is not handed to a worker; `repairSpaces` (`apps/api/src/db/spaces.ts`) gives each its owner's personal space, first thing on every scheduled tick and whenever the server reads a job without one by its id, as `apps/api/scripts/0042-spaces-repair.sql` does by hand. `scripts/0043-space-rules-undo.sql`, then `0042-spaces-undo.sql`, take the two migrations out of a database that goes back for good. The ledger (usage is counted per account), `retired_storage_charges`, `job_logs`, `job_stats` and `events` are not space-owned.

| Table | Holds |
| --- | --- |
| `users` | Id, name, login. Solver time used is not stored: it is the sum of the user's ledger entries (ADR-168) |
| `spaces` | Id, kind (`personal`, `system`), owner (the user of a personal space, whose id is the space's id; null for the system space), when it was made (migration 0042, ADR-174) |
| `folders` | A user's folders on the home page: parent folder (null at the top), name, when it went to the trash (ADR-114) |
| `projects` | Name, default unit system, visibility, folder (null at the top of the home), when it went to the trash, when it was last opened, when its thumbnail was stored. A user's first project ("My first project") is made on first use (ADR-038, ADR-114) |
| `geometries` | Project (always one of the owner's; migration 0029's triggers refuse anything else), original file key, the SHA-256 of the uploaded file (migration 0040; null for an earlier upload), length unit as read and as confirmed, import status, counts of bodies and faces |
| `simulations` | Project (always its geometry's), geometry, analysis type, current `SimulationSpec` JSON, spec schema version |
| `meshes` | Geometry, mesh-settings hash, element and node counts, quality summary, file keys |
| `runs` | Simulation, frozen spec JSON, mesh id, machine size, status, estimate, final cost, failure category, software versions, pinned flag, when the raw output was removed, the run it reran (ADR-086) |
| `jobs` | Type (`import`, `mesh`, `solve`, `report`), target record, status, stage, claimed-by, heartbeat, start and end times, metering figures |
| `job_logs` | Job, sequence number, text chunk |
| `ledger_entries` | User, kind (`use`, `return`, `grant`), reason, whole seconds, job id, actor. Append-only; one `use` and at most one `return` per job (ADR-168) |
| `retired_storage_charges` | The daily storage charges of the prototype (ADR-086), kept as a record when they left the ledger (ADR-168); nothing reads them |
| `materials` | A user's own materials: owner, name (unique per owner), the material as JSON with its source note. The generic library is the reviewed file `packages/spec/library/materials.json`, not rows here (ADR-046) |
| `views` | Saved views of a simulation: name (unique per simulation), camera, hidden bodies and the result display as JSON (`view.schema.json`, ADR-055). The report picks its pictures from them |
| `report_options` | A simulation's report options: sections, saved views for the result plots and the title block as JSON (`report.schema.json`, ADR-074) |
| `report_branding` | A user's company name and logo (type, bytes, pixel size); the logo itself is in R2 (ADR-074) |
| `report_figures` | A run's report figures, drawn in the browser: kind (support, load or view), item id, caption, order, pixel size; the PNGs are in R2 under the run (ADR-011, ADR-075) |
| `share_links` | Run, token hash, revoked flag |
| `examples` | The catalogue of the system space (M19.6a, ADR-181): per definition of `packages/spec/samples/manifest.json` (or verification case), its kind, title and one line from the definition, its fingerprint, the project, simulation and stored run of the system space, the run's analysis, estimate and solver time used, its checks as the loader reported them, when it was loaded, and the last load that failed its checks (kept beside the stored run, which stays). Written only by the system account, and only with a succeeded run of the system space; not space-owned itself |
| `machine_sizes` | Name, cores, memory, hourly rate. Configuration |
| `settings` | Free storage quota, retention days, storage rate (M8.6, ADR-086), stop-limit multiplier, queue limits (M11.3, ADR-112), trash retention days (M14.2, ADR-124). Configuration |

Files in R2, keyed by space and record id (`owners/<space id>/`; a personal space's id is its user's id, so the keys are as they were before spaces; the key functions take the space's id, which a route reads from the record or, for a new upload, from the policy's `scope`):

| File | Kept |
| --- | --- |
| Original STEP file | Permanently |
| `topology.json`, display mesh | Permanently |
| Volume mesh | Permanently while referenced by a run |
| Solver input (`.inp`), solver log | Permanently |
| Viewer result files | Permanently |
| Raw solver output (`.frd`, `.dat`) | Retention period, unless the run is pinned |
| Everything of a project in the trash | Until the trash retention period after it went there (M14.2) |

Since M8.6 (ADR-086) a user's storage is measured by listing these files under `owners/<id>/` (`GET /api/storage`), and a daily sweep (the Worker's cron trigger; `make dev` calls it every hour) removes unpinned raw output past the retention period (since M18.4, ADR-169, nothing is charged for storage; the free allowance is shown on the Usage page). Since M14.2 (ADR-124) the sweep first purges projects and folders in the trash past the trash retention period: a project's runs, simulations, meshes, geometries and the project row go, with every file under their R2 folders and the project's own (`owners/<id>/projects/<project>/`, the thumbnail); its jobs and ledger entries stay as the record of the solver time used. `POST /api/runs/:id/rerun` solves a run's frozen spec on its mesh again as a new run, which regenerates removed raw output.
| Report files and figures | Permanently |
| A user's report logo | Until replaced or removed |

### SimulationSpec

One JSON document describes a complete setup: analysis type, per-body material assignment, bonds, supports, loads, mesh settings, output requests and solver options. Every physical quantity is stored as `{ "value": number, "unit": "MPa" }` exactly as the user typed it. The schema lives in `packages/spec`; TypeScript types and Pydantic models are generated from it.

Version 1 (`packages/spec/schemas/simulation.schema.json`, ADR-026) holds the bodies with their material, isotropic materials, fixed supports, pressures and the global mesh size. Values may be null while the setup is built; `checkSimulationSpec` refuses what is wrong (units of the wrong kind, unknown tags), and pre-run validation lists what is missing. Once a simulation uses a geometry, the geometry's unit is locked. M2 adds supports and loads to the same version (ADR-039 to ADR-044), and M2.8 the element order and local mesh sizes on faces, edges or bodies (ADR-045). Materials from the library or a user's saved materials are copied into the spec with their `source` note (M2.9, ADR-046). Since M4.2 the spec lists every candidate bond of the geometry as detected, accepted or removed; every bond not removed is tied (ADR-059). Since M16.1 the spec may list local Cartesian coordinate systems; a force, remote load, gravity or prescribed displacement can give its components along one of them, which the deck generator turns into global components or held directions (ADR-138); a spec without them means the global axes, so it stays version 1. Since M16.2 the result view can show a component in a run's coordinate system, along its axes or cylindrical about its z axis; it turns the run's global fields in the browser as it draws them (`packages/spec/src/localComponents.ts`, ADR-139), and no stored value changes.

A run stores a frozen copy of the spec. Editing a simulation never changes an existing run.

## 5. Units

- **Internal system:** SI base units (m, kg, s, K; N, Pa, J, W). The solver deck is always written in these.
- **Single table:** `packages/spec/units.json` lists every quantity kind (length, pressure, conductivity and so on), its SI unit, and the factor and offset of each allowed unit. Both the Python worker and the TypeScript frontend load this file.
- **Unit systems:** the same table names unit systems (`metric-mm`, `si`, `us-in`), each giving one unit per kind (ADR-038). The project's system is the unit every quantity field offers first and the unit results are shown in. Values are stored as typed whatever the system.
- **Conversion to SI for solving** happens in exactly one place, the Python deck generator. The frontend converts only for display.
- **Temperature:** stored in kelvin. Temperature differences and absolute temperatures are distinct quantity kinds, so that a 50 °C rise is never converted with an offset.
- **Results** are stored in SI and converted on display, which is why display units can change without a rerun. A run's panel can pick a unit per kind over the system's for results only (ADR-056), kept per user in the browser.
- **Reports** print in their own unit system, chosen in the report options and starting as the project's, never the browser's picks; the report job converts through the worker's units module (`clearfea_worker/report/units.py`, ADR-076).
- A shared fixture file of known conversions is tested in both languages.

## 6. Jobs

### Life cycle

```
queued -> claimed -> running -> succeeded
                            \-> failed (user_fault | platform_fault)
                            \-> cancelled
                            \-> stopped_at_limit
```

- The API creates a job row; nothing is refused for usage, and only a server's own rule (`entitlements.checkRun`) can refuse a metered job for a quota (ADR-169).
- A worker calls `POST /internal/jobs/claim` with its worker token and capabilities. The API marks one job claimed, atomically, and returns the job payload (type, target, parameters) plus transfer URLs, one per named input or output file (ADR-024).
- The worker sends a heartbeat every few seconds with stage, progress and new log text. The response tells it whether to cancel or stop.
- Since M8.2 (ADR-085) the owner cancels a run with `POST /api/runs/{id}/cancel`. A queued job ends at once, uncharged. A claimed or running job is marked (`jobs.stop_requested`); its next heartbeat answers `cancel`, the worker stops the solver, keeps the deck and log, and completes with `status: "stopped"` and its metering, and the API ends the job as `cancelled` and charges the time used. Since M8.3 (ADR-087) a run's solve job also carries a stop limit, by default three times the estimated time and never under 30 s; the first heartbeat after the job has had the machine that long sets `stop_requested` to `stopped_at_limit` and answers `stop`, and the job ends the same way as a cancel, as `stopped_at_limit`, charged for its time. While a run solves, its view carries its progress: when the worker took it, the elapsed time and what that time costs so far.
- A job whose heartbeat goes silent past a timeout is marked failed as a platform fault (`worker_lost`), not charged. Since M8.4 (ADR-089) the timeout is the `heartbeat_timeout_seconds` setting (120 s, a placeholder); a worker that asks for a job while it still holds one has restarted, so that job is failed at once. A claim fails the claiming worker's own held jobs first; silent workers' jobs are failed only by the per-minute scheduled handler (M11.3, ADR-112), which `make dev` calls every minute since cron triggers never fire locally. The job is not retried; its owner runs it again.
- On completion the worker uploads outputs and posts a result summary with metering figures.

### Job types

| Type | Input | Output | Metered |
| --- | --- | --- | --- |
| `noop` | Nothing | Nothing; exercises claim, heartbeat and completion (M0) | No |
| `import` | STEP file | `topology.json`, display mesh, detected unit, candidate bonds | No |
| `mesh` | STEP file, mesh settings | Volume mesh, face-to-element map, quality summary, mesh display file | Yes |
| `solve` | Frozen spec, mesh | Deck, log, raw output, viewer result files, reaction table | Yes |
| `report` | Run record, figures, options, logo, `topology.json`, solver log (all frozen in its params when asked for, ADR-077) | DOCX (M7.3); PDF printed from it by LibreOffice (M7.4, ADR-078) | No |

A mesh job is queued only when the user has no ready or still-meshing mesh with the same settings hash: SHA-256 of the geometry, its scaling and the global size, order and local sizes as entered (`meshSettingsText` in `packages/spec`). Otherwise that mesh becomes the simulation's mesh, shared by its simulations and runs, and nothing is meshed or counted again (M2.10, ADR-047).

### Metering

The worker records wall-clock start and end of the billable phase, CPU seconds and peak memory of the Gmsh or CalculiX process. The API rounds the billable time up to whole seconds and writes one `use` ledger entry when the job counts. Machine start-up and queue time are outside the billable phase.

As built in M1.11 (ADR-033): the billable phase is the job's handler (downloads, work, uploads), sent as `metering.billableMs` with every completion; mesh and solve jobs count per started second; since M18.4 (ADR-168, ADR-169) the ledger holds whole seconds of solver time, not micro-credits at a rate; the `use` entry is written by `billing/ledger.ts` in the same batch that completes the job, and only when the job counts (a success, a user fault, a cancel after the start or the stop limit; never a fault in ClearFEA). CPU seconds and peak memory are added with the benchmark and estimator (M2.11, M2.12).

On localhost there is one physical machine, so a machine size is simulated: it sets the solver thread count and a memory limit on the solver process. That is enough to test estimates, out-of-memory handling and metering. Machine sizes are rows of `machine_sizes` (name, cores, memory; the rate column is no longer read, ADR-168). M2.12 sets the list (small, medium, large, xlarge: 2 to 16 cores, 8 to 64 GiB, placeholder rates in proportion to memory); since M8.5 (ADR-082) each solve job carries its size's cores and memory limit (85 percent of the size's memory, the share the recommendation counts on): the worker holds CalculiX to those processors (it stays on one thread, ADR-048) and kills it as out of memory when its resident memory passes the limit. The worker reports the cause `out_of_memory`; the API decides from the run's frozen estimate whether the time counts. The worker container itself has no memory limit (ADR-088), so the size's limit is the one a solve meets; on localhost the physical machine's memory is the ceiling.

### Failure classification

The worker returns a cause code; the API maps it to whose fault it is, which decides whether the time counts (ADR-169).

| Cause | Category |
| --- | --- |
| Pre-run validation failed (caught in the API, no job created) | Nothing counted |
| Solver reports singular matrix or rigid-body motion (the deck generator's rigid-body check, `setup_invalid`; SPOOLES's singular matrix, `singular_matrix`) | User fault |
| Mesher fails on the geometry | User fault |
| Out of memory on a size smaller than recommended | User fault |
| Cancelled by user, or stop limit reached | The time used counts |
| Out of memory on the recommended size or larger | Platform fault |
| Worker lost, internal error, transfer failure, topology mismatch | Platform fault |
| Any other solver error (the deck is generated, so CalculiX refusing it is ClearFEA's fault) | Platform fault |

As built in M12.2 (ADR-108, ADR-122): a platform fault of the machine rather than the job (`worker_lost`, `container_exited`, `container_start_failed`) queues the job again, uncharged, at most twice; a PaStiX crash is solved again with SPOOLES in the same job when the mesh is within SPOOLES's element limit, and the run's result names the solver that solved it.

As built in M8.4 (ADR-089): the worker sends the category for what it can see; the API decides it for out of memory (ADR-082), a lost worker and a success whose outputs are missing or invalid. A failed run carries `RunView.failure` (category and cause) and the Run panel's run record shows it with what it means for the cost; a cancelled or stopped run has no category, since its status says why it ended and its time is charged. PaStiX and the iterative solvers return a solution for a singular matrix without a word, so only the rigid-body check catches such a setup on them.

### Estimator

A function from mesh statistics (nodes, elements, order, analysis type, number of modes) to predicted memory, run time and cost per machine size, and a recommended size. It starts as a fitted formula with coefficients in a versioned JSON file, calibrated from benchmark runs, and is re-fitted as measured runs accumulate. Recommendations are deliberately conservative on memory, because the platform pays when its recommendation is too small.

As built in M2.12 (ADR-049), per solver since ADR-063: `packages/spec/estimator.json` holds, per analysis type and equation solver, two fitted laws in the mesh's node count, `constant + coefficient × nodes^exponent`: the solver's peak memory (both element orders together) and the solve job's time (per element order since M8.9, ADR-081). `worker/benchmarks/solver/fit.py` writes it from the job-step benchmark (`steps.py`, `steps.json`), and a test fails if the file and the data disagree. `packages/spec/src/estimator.ts` evaluates the laws; `apps/api/src/billing/estimate.ts` prices the time on every machine size with the cost arithmetic of metering and recommends the cheapest size whose usable memory (85 percent) holds the peak times a margin of 1.25. `GET /api/simulations/{id}/estimate` returns it for the current ready mesh and the spec's solver (or `?solver=`); the Run panel shows it with a machine-size choice; a run is queued on the chosen size (else the recommended one) and keeps the estimate in its record. The solver runs on one thread on every size (ADR-048), so the time is the same on each and only memory and rate differ. Element count is not an input; element order picks the time law, since per node a ten-node mesh takes longer to solve (memory is about the same per node). `worker/benchmarks/solver/check.py` checks the estimated cost against the measured cost on every benchmark row (30 percent, or one billed second; ADR-081), and `make test` runs it. Since M6.3 (ADR-072) a modal run has a model of its own, for SPOOLES alone (the one solver a modal setup takes): peak memory and job time are each a part for the mesh plus the number of modes times a part per mode, every part a law in the node count; the estimate is for the modes asked for (`?analysis=` and `?modes=` ask for others than the saved spec's), and the modal element limits are for the most modes a setup may ask for (100). Steady-state thermal and thermal stress runs use the linear static model (ADR-064).

## 7. Worker internals

Python package `clearfea_worker`:

| Module | Responsibility |
| --- | --- |
| `runner` | Claim loop, heartbeats, transfers, process supervision, metering |
| `geometry` | STEP import, topology extraction, tessellation, bond detection |
| `meshing` | Gmsh meshing with global and local sizes, quality summary, face-to-element map |
| `deck` | Pure function: spec + mesh → CalculiX input text. Physics-critical |
| `deck.loads` | Translation of each load and support type. Physics-critical |
| `results` | Parse `.frd` and `.dat`, derive fields, reaction sums, write viewer files. Physics-critical |
| `report` | Assemble DOCX and PDF from run records and figures, with the standing statements of `packages/spec/report-notes.json` filled from the run record and the notes its frozen spec calls for (ADR-062, ADR-073): `content.py` decides what is printed, every value through `units.py` (M7.6), `docx.py` lays it out (ADR-077) and `pdf.py` prints the DOCX to PDF with LibreOffice Writer (ADR-078) |
| `units` | Load `units.json`, convert to SI |

### Load and support translation

Planned CalculiX mapping. Keyword details must be confirmed against the CalculiX manual and by verification cases, not taken from this table on trust.

| ClearFEA item | CalculiX approach |
| --- | --- |
| Fixed support, prescribed displacement | `*BOUNDARY` on the face's node set (fixed); a prescribed displacement's components through the per-node constraint groups below (ADR-039) |
| Frictionless / symmetry support | Every support becomes constraints u·d = v per node; nodes with the same holds form a group, held by `*BOUNDARY` on global degrees of freedom or, for directions off the axes, through a `*TRANSFORM` of the group (one per node). Supports that disagree at a shared node, and supports that leave a rigid-body motion free, are refused (ADR-039). Planar faces only at the gate |
| Elastic support | Normal only (a Winkler foundation): a grounded `SPRING1` per node and face, along the node's share of the face normal ∫ N n dA, stiffness k ∫ N dA, through an `*ORIENTATION` unless along an axis; its reaction is −Σ k_i d_i (d_i · u_i) from the nodes' printed displacements (ADR-043) |
| Force on a face | A uniform traction F / A over all the load's faces, written as consistent nodal loads (`*CLOAD`) that sum to F (ADR-040) |
| Pressure | `*DLOAD` on element faces |
| Remote force and moment | The force and moment at the reference point carried to the faces as the statically equivalent linear traction F/A + α × (x − c), J α = M + (P − c) × F (a distributing connection with weights by area), written as consistent nodal loads (`*CLOAD`) that add up to F with the moment M about P; no reference node (ADR-041) |
| Hydrostatic pressure | p = ρ g · (x − s) below the free surface through s, zero above it, pushing into the body; written as consistent nodal loads (`*CLOAD`), with element faces the surface crosses split until the kink is followed closely (ADR-042) |
| Gravity, centrifugal | `*DLOAD` `GRAV` and `CENTRIF` on each body's element set, with `*DENSITY` per material; gravity loads added into one vector, one centrifugal load per setup (ADR-040) |
| Uniform temperature change | Initial and final temperature fields: every node at 0 in `*INITIAL CONDITIONS, TYPE=TEMPERATURE` and at the change in the step's `*TEMPERATURE`, with `*EXPANSION` per material; the change counts from the stress-free state and applies no nodal load (ADR-044) |
| Bonded interface | Every bond not removed: each node of the face with the finer mesh follows the closest point of the other face, as `*EQUATION` lines in the nodes' own directions (u_s = Σ N_m u_m, master shape functions at that point); not CalculiX's `*TIE`, whose printed nodal forces leave out the tie forces a held node carries (ADR-060) |
| Steady-state thermal analysis | A `*HEAT TRANSFER, STEADY STATE` step on the same C3D10 or C3D4 elements, `*CONDUCTIVITY` per material and no `*ELASTIC`; faces with no thermal load are insulated; the nodal temperatures (`NT`) are the result (ADR-064) |
| Fixed temperature | `*BOUNDARY` on the temperature degree of freedom (11) for every node on the faces, in kelvin; two fixed temperatures that meet at a node with different values are refused (ADR-064) |
| Heat flux, internal heat generation | `*DFLUX`: `Sn` on the element faces of the faces (W/m², positive into the body), `BF` on each picked body's element set (W/m³); fluxes on one face and generations in one body add up (ADR-065) |
| Convection | `*FILM` `Fn` on the element faces, ambient temperature in kelvin and coefficient in W/(m²·K); one per face (ADR-065) |
| Radiation to ambient | `*RADIATE` `Rn` on the element faces, ambient temperature in kelvin and emissivity, with `*PHYSICAL CONSTANTS` (absolute zero 0, Stefan-Boltzmann constant in SI) and every node starting at the mean known temperature, since radiation makes the step nonlinear; one per face (ADR-065) |
| Heat flux and heat flows | `*EL FILE` `HFL`: the nodal heat flux q = −k grad T (W/m²), averaged like the stress. Each thermal load's heat flow is worked out the way CalculiX applies it: a flux, convection and radiation over their element faces (the last two at the solved temperatures, printed to seven digits for their nodes, `NSET=XALL`), a heat generation over its bodies; a fixed temperature's from CalculiX's nodal heat flows `RFL` at its nodes (`NSET=TALL`) with the other loads' heat there taken out. Heat in against heat out goes in the run's summary, measured against half the loads' gross heat flow (ADR-066) |
| Thermal stress | The heat transfer step, then the static step, in one deck; CalculiX carries the solved temperatures into the static step. Every node starts at the setup's stress-free temperature (`*INITIAL CONDITIONS`), which thermal strain is measured from, and the static step is one increment (`1.0, 1.0, 1.0, 1.0`). Materials get both the thermal and the elastic keywords (ADR-067) |
| Bonded interface (thermal) | Every bond not removed also carries heat: each node of the face with the finer mesh takes the temperature of the closest point of the other face, as `*EQUATION` lines on degree of freedom 11 (T_s = Σ N_m T_m, the same weights as the displacement ties); a slave node at a fixed temperature is not tied. CalculiX's `RFL` at a fixed-temperature node leaves out the heat the ties pass to it, so the reader adds it back from the tied nodes' `RFL` (`NSET=TTIED`). Each group of bonded bodies needs one load that sets its temperature (ADR-069) |
| Temperature-dependent properties | A material's tables (conductivity, Young's modulus, Poisson's ratio, expansion) become temperature rows of `*CONDUCTIVITY`, `*ELASTIC` (both properties merged onto every temperature of either table) and `*EXPANSION, ZERO=` the table's reference temperature; used only by analyses that solve temperatures. A conductivity table makes the heat step nonlinear: every node starts at the mean known temperature (or the stress-free one) and the step iterates to `*CONTROLS, PARAMETERS=FIELD` `1e-5, 1e-5` (ADR-068) |
| Modal | A `*FREQUENCY, SOLVER=SPOOLES` step (CalculiX refuses its iterative solvers there, and its PaStiX interface corrupts memory there, ADR-072) with the number of modes, the supports' `*BOUNDARY` lines without values and `*NODE FILE` `U`; `*DENSITY` per material, no loads. A body no support holds is allowed and gives six rigid-body modes near zero, but only with SPOOLES: CalculiX factors K − 1·M, which such a body makes indefinite, and PaStiX then gives wrong frequencies or stops. The reader takes the eigenvalue table of the `.dat` file; `SolveResult.frequencies` holds each mode's frequency in Hz, signed like the eigenvalue (ADR-070). Each mode's shape, the `.frd` file's `DISP` block for it, becomes a field `mode<N>`, scaled so its largest displacement is 1 and signed so the largest component where it moves most is positive (ADR-071) |
| Reactions | The force at each held node (printed node by node for every setup since M3.2), shared between the supports holding it along their own directions (ADR-039). Every load applied at held nodes, uniform pressures included, is taken out first, since CalculiX counts it in RF (ADR-040, ADR-051). An elastic support's reaction is its springs' force from the displacements (ADR-043). A held node that tied nodes follow also gets its share of their tie forces, from the tied nodes' printed forces and the equations' coefficients (ADR-060). Each support's moment is taken about the area centroid of its faces; each load's total force and moment and the balance of loads against reactions go in the run's summary (ADR-051) |

### Solver configuration

- Second-order tetrahedra (`C3D10`) by default; first-order (`C3D4`) selectable with a warning about stiffness.
- The equation solver is the user's choice under Simulation control, PaStiX by default, with SPOOLES and CalculiX's two iterative solvers as options; the iterative ones carry an accuracy note wherever they are chosen or used. It is stored in the spec, written on the deck's `*STATIC` line and frozen with the run (ADR-063).
- Each solver has an element limit per element order on a 16 GiB machine, in `packages/spec/estimator.json`, fitted from the job-step benchmark; the API refuses a run above it and the Run panel lists it as a blocker (ADR-063); a modal run has limits of its own, for 100 modes (ADR-072).
- The CalculiX build is 2.21 from Ubuntu's source package, built with PaStiX by `worker/ccx/build.sh` in the worker image (ADR-010, ADR-063).

### Results pipeline

1. Parse nodal displacement, stress, strain, temperature and heat flux from the solver output.
2. Compute derived fields: von Mises, principal stresses, safety factor against yield (since M3.5: yield strength over von Mises at each node, capped at 15, when every material has a yield strength; ADR-054).
3. Extract the outer surface of each body. Write per-field binary arrays for surface nodes only. This is what the viewer loads first, and it stays small even for the 2-million-element target. Since M1.9 these are `surface.bin` (display mesh format) and `fields.bin` (`packages/spec/result-fields.md`, ADR-031).
4. Write volume data in a chunked binary form for cut planes and probes. Since M3.4 this is `nodes.bin`: every field at every mesh node in the `fields.bin` layout, one block per field, served whole or one field at a time; the mesh itself is the run's `mesh.bin` (ADR-053).
5. Write a summary JSON: min and max per field with locations, reaction table, applied-load totals and the balance check, mode frequencies, solver warnings; for a thermal run the temperature range, the largest heat flux, each thermal load's heat flow and the heat balance (ADR-066).
6. Export (since M3.8, ADR-057): the browser builds CSV files (results at every node, reactions and loads, in the units shown) and a VTK XML file (`.vtu`, the mesh and every field, in SI) from `mesh.bin`, `nodes.bin` and the summary; nothing more is stored per run.

**Cut planes on large models (settled in M3.4, ADR-053).** Every model is cut in the browser, on the main thread, from the run's `mesh.bin` and the fields drawn, fetched one field at a time. Measured on a 2-million-element mesh: a cut takes about a quarter of a second and the first cut downloads about 150 MB (the mesh and one scalar field); there is no server-side slice.

### Compute manager (M12.1)

On the solver host (ADR-106, ADR-107, ADR-121) a compute manager, `python -m clearfea_worker manager` (`worker/clearfea_worker/manager/`), takes the worker's place. It claims through the same route with one worker id per lane (`<host>-solve` for solve jobs, `<host>-light` for the rest), at most one job per lane, and runs each claimed job in a fresh container of the worker image through the Docker Engine API on its socket (`manager/docker.py`, standard library only). The container gets the job in `CLEARFEA_JOB` and runs `python -m clearfea_worker job`, the worker's own `run_job` for that one job, so transfers, heartbeats, cancels, stop limits and the outcome work as before. The container's configuration is one pure function, `manager/containers.py`: user 10001, no capabilities, read-only root, a per-job scratch volume at `/scratch`, memory without swap, a process limit, the lane's CPUs, no published ports. The manager reports a container that ended without reporting as a platform fault (`container_exited`, `out_of_memory` with the container's memory limit as its peak, `job_timeout`, `container_start_failed`) and removes it with its volume, and the API queues the job again when the fault was the machine's (M12.2, ADR-122); after its own restart it follows the containers labelled with its host that still run and clears up the rest. The claim lets users take turns in a lane (ADR-121 item 7).

Settings (environment): the worker's `CLEARFEA_API_URL`, `CLEARFEA_WORKER_TOKEN` and Access pair; `CLEARFEA_HOST_NAME` (default the host name), `CLEARFEA_JOB_IMAGE` (default `clearfea-worker`), `CLEARFEA_JOB_NETWORK` (`bridge`; `host` where the API is on the host's loopback), `CLEARFEA_SOLVE_CPUS` and `CLEARFEA_LIGHT_CPUS` (6 and 1), `CLEARFEA_SOLVE_MEMORY` and `CLEARFEA_LIGHT_MEMORY` (17g and 4g), `CLEARFEA_SOLVE_CPUSET` and `CLEARFEA_LIGHT_CPUSET` (unset: not pinned), `CLEARFEA_JOB_PIDS_LIMIT` (1024), `CLEARFEA_IDLE_POLL_MAX_SECONDS` (15), `CLEARFEA_JOB_MAX_SECONDS` (46800), `CLEARFEA_DOCKER_SOCKET`, `CLEARFEA_SCRATCH_PATH` (unset: the scratch disk is not checked) and `CLEARFEA_SCRATCH_MIN_FREE` (20g; no claims below it, M12.2). Locally `CLEARFEA_RUNNER=manager make verify` (or `make e2e`) runs it in place of the worker. `CLEARFEA_HOST_DISK_PATH` names the disk whose free space the check-ins report (unset: `CLEARFEA_SCRATCH_PATH`, else Docker's data directory when visible, else `/`).

On the VPS (M12.5, ADR-110, ADR-131), `infra/vps/` sets it up: `bootstrap.sh` (Ubuntu 24.04 or 22.04: updates, SSH by key only, a firewall with only SSH in, Docker, the environment file `/etc/clearfea/manager.env` from `manager.env.example`), `clearfea-manager.service` (`docker run` of `clearfea-worker:current manager` as root with the Docker socket, no capabilities, a read-only root and Docker's data directory mounted read-only for the scratch check; `Restart=always`, started at boot) and `update-image.sh` with its 5-minute timer. The deploy stores the worker image as `worker-images/<tag>.tar.gz` in R2 (tag `src-` and a hash of `worker/` and `packages/spec/`, SHA-256 in the object's metadata) and writes the tag as `WORKER_IMAGE_TAG`; `GET /internal/worker-image` answers `WorkerImage` with a presigned link (or `?tag=` for a pin). The updater loads a new image and points `clearfea-worker:current` at it, so the next job's container runs it, and restarts the manager onto it once no job container runs.

Statistics (M12.3, ADR-109, ADR-123): the API keeps one `job_stats` row per try of a job, started by the claim, moved from stage to stage by the heartbeats and ended with the completion, before a re-queue. The manager samples each job container's Docker statistics every 5 s (`manager/stats.py`) and posts memory, CPU, disk, exit code and the out-of-memory flag to `POST /internal/jobs/{id}/stats` when the container ends; each check-in carries the host's load, kept in `host_stats` for 14 days. The admin reads both at `GET /api/admin/stats/jobs` and `GET /api/admin/stats/host`.

Event log (M13.1, ADR-113, ADR-125): the `events` table holds one row per sign-in or refused sign-in, failed job, job queued again after a machine fault, solver host check-in after a silence (or its first), host silent for 120 s (recorded once by the per-minute cron), compute manager restart (a new `startedAt` in the check-in while the host stays online) and admin action, each with a kind, a level (info, warning, error), the user, job and host it concerns, one plain line and a JSON detail. It is written by `apps/api/src/db/events.ts` from the routes and sweeps where these happen and read by the admin at `GET /api/admin/events` (kind, level, user, since, before, limit). It holds ids, addresses and failure messages for support, never a project's name, model or results.

Admin dashboard (M13.2 to M13.5, ADR-113, ADR-127 to ADR-130): the admin page's tabs are Overview, Jobs and runs, Users, Events, Settings, Month (the Costs tab until M18.4) and Export. `GET /api/admin/overview` gives the alerts, the solver host with its latest load, whether the queue is paused and each lane's running and waiting jobs; the page checks it again through the polling hook. `PUT /api/admin/queue-paused` sets `settings.queue_paused`: while it is 1 the claim (`claimJob`) hands out nothing and the launcher starts nothing, and new jobs still queue. `GET /api/admin/jobs` lists every user's jobs (`apps/api/src/db/adminJobs.ts`); `GET /api/admin/jobs/{id}/log` reads one's log; `POST /api/admin/jobs/{id}/cancel` ends a queued or held job at once as `cancelled_by_admin`, uncharged, and `POST /api/admin/jobs/{id}/requeue` takes a held job from its worker and queues it again (`apps/api/src/jobs/outcome.ts`), each recorded as an admin action. `GET /api/admin/settings` lists every row of `settings` but `queue_paused` from the catalogue `SETTINGS` (`apps/api/src/db/settings.ts`: group, label, unit and scale, stored range) and `PUT /api/admin/settings/{name}` changes one within its range, recorded as an admin action; `GET /api/admin/costs?month=YYYY-MM` (`apps/api/src/db/costs.ts`) gives a month's jobs, machine time and charges by user and job type with the fixed monthly costs of the solver host and Cloudflare (settings `solver_host_monthly_cents`, `platform_monthly_cents`). `GET /api/admin/export/<table>.csv|.xlsx` and `/all.xlsx` (M13.4, ADR-129) write the dashboard's tables (jobs, tries, events, host load, users, invited, settings, costs by user and by job type) for a range of days, `?from=` and `?to=`, through the same data-access functions (`apps/api/src/export/tables.ts`); `apps/api/src/export/sheet.ts` writes CSV and the .xlsx parts, zipped with fflate. The Export tab saves the file the API sends. The Overview's alerts (`alerts()` in `apps/api/src/routes/admin.ts`, ADR-130) are worked out on each read and never stored: no solver host, a silent host, a paused queue, the host's latest disk sample below `alert_disk_free_bytes`, tries out of memory within `alert_window_hours`, and at least `alert_platform_failures` tries ended by a platform fault in that window (`recentFaults` in `apps/api/src/db/stats.ts`, the admin's cancels and re-queues left out). They show on the dashboard only; nothing restarts or starts a machine.

## 8. API

Hono on Cloudflare Workers, TypeScript. The app and the scheduled handler are built by `buildWorker(ext)` (`apps/api/src/buildWorker.ts`) from a set of extensions; `apps/api/src/index.ts`, the Worker's main module, builds them with the open defaults (section 14, "Extensions").

- **Public routes** (`/api/...`): session login, projects and folders (`/api/projects`, `/api/folders`: the home with every folder and project, create, rename, move, duplicate, trash and restore, M14.2, ADR-124; `PUT` and `GET /api/projects/:id/thumbnail`, the project's picture for the home, M14.3, ADR-126; `GET /api/projects/:id/jobs`, the project's jobs for the workbench's job strip, M15.1, ADR-134; `GET /api/simulations/:id/meshes` and `POST /api/simulations/:id/mesh` with `{meshId}`, the simulation's named meshes, M15.2, ADR-135; a run's `number` in its simulation in `RunView`, M15.3, ADR-136; `/api/profile` with its picture, sessions and data download, M15.4, ADR-137; `/api/project`, the user's oldest project outside the trash, is no longer used by the web app), geometries, simulations, meshes, runs, materials, usage (`/api/usage`, the meter, and `/api/usage/jobs`, the Usage page, M18.4, ADR-169), share links, the examples (`GET /api/examples`, what the system space holds, for anyone where the server serves visitors and otherwise for any signed-in user; `POST /api/examples/:id/loads`, the examples loader's report, for the system account alone and 404 to everyone else; M19.6a, ADR-181), and an example as a visitor opens it (`GET /api/visit/:id/…`, M19.7a, ADR-182: the project, geometry, simulation with its views and report options, mesh, stored run with its viewer files, solver input and log, and report of the example's stored run; GET and HEAD only, no record id in any path, read as the visitor; without a session where the `visitorExamples` capability is on). JSON in and out, validated against the shared schemas.
- **Internal routes** (`/internal/...`): job claim, heartbeat, completion, file transfer. Authenticated by worker token, never by user session.
- **What the server offers:** `GET /api/capabilities`, without sign-in, answered by the extensions the Worker was built with (SPEC 17.15; section 14). A server's own routes, if it has any, are under `/api/x/`, `/api/admin/x/` and `/webhooks/`.
- **Data-access layer:** every function takes the acting user id and scopes its statements to the space the policy gives for that user (`db/policy.ts`, section 4; M19.4b, ADR-177). Route handlers do not write SQL.
- **Pre-run validation:** a pure function over the spec and topology that returns a list of problems in plain language (`preRunProblems` in `packages/spec`, ADR-034). The API refuses a run with it before any job is queued, and the UI shows the same list beside the disabled Run button.
- **Billing module** (`billing/`): what a job counts in seconds (`usage.ts`), the ledger's writes and reads (`ledger.ts`: `useStatement`, `grantSeconds`, `usageOf`), the estimate and sizes (`estimate.ts`); stop-limit checks on each heartbeat. Physics-critical in the sense that it must be exactly right.
- **Live updates:** the browser polls while a job is active, through one hook (`apps/web/src/jobs/usePolling.ts`, M11.2, ADR-112): first after 2 s, doubling to 30 s while nothing changes, back to 2 s on a change, never sooner than the answer's `retryAfter`, paused in hidden tabs, one request in flight, stopped at a final state. A solving run's check is one GET of the run and one of its log, which says (`more`) whether a second read is needed; a 20-minute solve is about 54 checks (`apps/web/test/usePolling.test.ts`). The polled answers (job, geometry, simulation mesh, run, report) carry the job's `wait`: status, queue position, whether a solver machine is starting, and `retryAfter`. No websockets.
- **Constraints to respect:** Workers have short CPU limits and request-size limits and cannot run native binaries. Large files therefore move directly between the worker container (or browser) and R2 in the cloud, never through a Worker request body.

**The examples loader** (`verification/harness/examples.py`, M19.6a, ADR-181) runs each definition of `packages/spec/samples/manifest.json` through the platform as the system account, with the verification harness's own steps (upload into the example's project, import, mesh, solve, the checks), saves its view, and reports the run and its checks to `POST /api/examples/:id/loads`. With every check met the run becomes the stored run; otherwise the stored run stays and the failure is kept beside it. A definition whose fingerprint (the SHA-256 of its manifest entry, its `spec.json` and its STEP file) equals the stored one is not loaded again. `make e2e`'s stack loads them before its browser tests (`stack_load_examples` in `infra/stack.sh`); the **Live checks** workflow's `examples` suite loads them into a site.

Authentication in Phase 0 is a seeded user table and a signed session cookie. The session layer is an interface so that real authentication replaces it without touching routes: on the live closed beta Better Auth with Google sign-in sits behind the same `requireUser` (section 11, ADR-095), and the seeded login remains for development and tests.

## 9. Frontend

React, Vite, TypeScript, three.js.

- **Layout:** simulation tree on the left (since M15, ADR-134 to ADR-136: the project's geometries and simulations, the open simulation's items, Meshes with each named mesh, Simulation control and Runs with each run), 3D viewer in the centre, settings panel on the right for the selected tree item, the bottom dock and the status bar along the bottom. The header shows the solver time used today, or a server's quota, and opens the Usage page (M18.4, ADR-169).
- **Tree items:** geometry, materials, bonds, supports, loads, mesh, runs, and under each run its results and report. Each shows complete, incomplete or error.
- **Viewer:** renders the display mesh with one pickable group per face. Hover highlights a face; click adds it to the active selection. Result mode colours surface nodes from the field arrays with a legend, deformed shape scaling, cut planes and probes. A modal run's mode shape, picked in the Run panel's frequency table, is drawn at a tenth of the model's size and can swing, animated in the vertex shader (ADR-071). Bodies can be hidden in every mode, and the camera, hidden bodies and result display can be saved as named views of the simulation (ADR-055).
- **Command registry and the four workspaces (M19.1, M19.2a, SPEC 13.2, 13.3, ADR-175, ADR-176):** every ribbon command is one entry of `COMMANDS` (`src/commands/registry.ts`; the entries in `workbench.ts`, `results.tsx` and `tools.tsx`, their shape in `types.ts`): id, the name SPEC 13.3 gives it, tooltip, icon, level, workspace, tab and group, planned or not, shortcut, and what it does (`run` for a button, `control` for a list or for a command with several controls, which draws its parts in a named frame, `parts.tsx`). An entry does not depend on the model; `state(context)` gives how it looks now (not offered, greyed, marked, pressed, another label). `src/commands/workspaces.ts` holds the four workspaces with the tabs of 13.2 and each tab's groups in 13.3's order, the Tools tab that follows them in every workspace, the workspace and tab a tree node belongs to (`placeOf`) and the mark each workspace carries on the switcher (`workspaceMarks`, the worst of its nodes' marks in the tree). `src/layout/Ribbon.tsx` writes no command: it draws the workspace shown, each entry in the tab and group it names in the registry's order, and leaves out a group with nothing offered; `useResultCommands` in `src/layout/ResultRibbon.tsx` gives it what the commands of the run shown read. Each group names the entries it draws in `data-commands`, for the tests. The workspace is state of the workbench (`src/App.tsx`), never of the model: the switcher in the title bar (`WorkspaceSwitcher` in `src/layout/AppHeader.tsx`), Ctrl+1 to Ctrl+4 and opening a tree node change it, and nothing is saved or sent when it changes. The viewer's mode follows it: Results draws the results of the run shown, the other three the model or an open mesh. A mesh that becomes ready and a run that finishes offer the next workspace in a line over the viewer and switch nothing by themselves.
- **The layout of SPEC 13.1 (M19.2c, ADR-180):** the title bar (`src/layout/AppHeader.tsx`) holds the app menu behind the ClearFEA mark, the way back to the projects and the project's name, the switcher, the meter, help, the theme and the user menu; the three menus are `src/layout/HeaderMenus.tsx`, drawn by one dropdown (`src/layout/Menu.tsx`). The app menu's Start page, New project and Open and the help menu's items are the registry's entries of the Tools tab's File and Help groups, so the menus and the ribbon cannot differ; the app menu lists the five projects opened last (`recentOf` of `GET /api/projects`, read each time it opens). The user menu holds Profile, Usage, Admin (the admin only) and Sign out, on the projects home too. Ctrl+F1 or the ribbon's own button folds the ribbon to its tabs; folded, a tab clicked shows its commands over the viewer until one is used, the pointer goes down elsewhere or Escape is pressed. F11 or the viewer toolbar's Full screen leaves the viewer alone on the screen (`shell-viewer-full`) and asks the browser for full screen; F11 or Escape brings the rest back. The bottom dock (`src/layout/Dock.tsx`) has Messages and Log, folded to its tabs until one is pressed. Messages (`src/layout/messages.ts`) gathers what the workbench already reports: the pre-run checks that name a tree node (an error where the tree marks one, else a warning) and the project's jobs of the last day that failed (error), stopped at their limit (warning) or were cancelled (info); a count and a filter per kind, and "Go to object", which opens the node or what the job worked on. A job's message that arrives after the project opened pops over the status bar for 5 s (`usePoppedMessages`); a pre-run message does not. Log is the open run's solver log. The status bar (`src/layout/StatusBar.tsx`) holds the project's units, what the viewer has selected, the job strip (`src/workbench/JobStrip.tsx`, whose list `useProjectJobs` also feeds Messages), the message counts, the engine versions of the newest run that recorded them, and the API's health. None of these is stored.
- **Results ribbon (M17, ADR-118, ADR-141):** the Results workspace's Results tab holds what the result view shows (Quantity, Component and Deformed shape, or a modal run's mode), the Legend (colour map, 3 to 16 bands, the values drawn or a fixed range in SI; `bandColours` and `legendSettings` in `src/viewer/resultFields.ts`, `ModelView.setBandColours`) and the result tools, whose panels float over the viewer (the entries of `src/commands/results.tsx`). The statistics panel (`src/viewer/statistics.ts`) gives the smallest and largest value drawn with where they are, the area-weighted mean and each body's range. A saved view keeps the legend, so report figures draw it too. Animate moves the deformed shape (a mode swings, a static shape grows from the undeformed one; play, pause, speed, a scale multiple) and Capture saves a PNG screenshot or a WebM video made in the browser (`src/viewer/capture.ts`, ADR-142). The iso-surface (`isoSurface` in `src/viewer/section.ts`) and the threshold (`src/viewer/threshold.ts`) are worked out in the browser from the run's volume mesh and values at every node, as the cut plane is, and drawn inside the see-through model (`ModelView.setOverlays`, ADR-143). The View group works the viewer's cut plane, saved views and probes through a `tools` ref the Viewer fills (`ViewerTools`), and the Export group makes the run's CSV and VTK files with `exportRun` from `src/setup/RunExport.tsx`, the run panel's own export (ADR-145).
- **Design pieces (M17.4, ADR-144):** the type scale, radii, spacing and skeleton colours are custom properties at the top of `src/styles.css`, in light and dark. `src/ui/` holds the shared `Loading` skeleton, `EmptyState` and toasts (`ToastProvider`, `useToast`): any list or pane that loads shows `Loading`, any that can be empty shows `EmptyState` or a plain note, and a short confirmation or a problem not tied to a form field is a toast.
- **Quantity input:** one shared component for every physical value (`apps/web/src/units/QuantityInput.tsx`): number field plus unit dropdown, limited to units of the right kind, defaulting to the project system. The system is chosen in the status bar (M19.2c) and on the Tools tab.
- **State:** the `SimulationSpec` is the single source of truth for setup. The UI edits it and saves it through the API; nothing about the setup lives only in component state.
- **STEP preview (M16.3):** `src/geometry/stepWorker.ts` reads a chosen file in a module web worker before upload; the viewer draws the picture, unpickable, until the import's display mesh arrives (ADR-140).
- **Desktop only.** Minimum supported width is a laptop screen.

Design direction: quiet and dense enough for engineering work, with the viewer taking most of the screen.

## 10. Security and privacy

- STEP files are untrusted input to a large native parser. The browser's preview parses them too, in a web worker in the user's own browser with no access to the page or the API, on the user's own file. The worker container runs as a non-root user, with no network access except the API and storage endpoints, and with CPU, memory and time limits.
- One job at a time per machine in the cloud, each in its own working folder deleted when the job ends. On the closed beta a machine stays 10 minutes after its last job and may take the next user's job (ADR-095 item 7); a fresh machine per job remains the design for a public beta.
- The worker holds no long-lived storage credentials; transfer URLs are scoped to one job and expire.
- Share links carry a random token; only its hash is stored. Since M8.7 (ADR-083) a succeeded run has at most one; it opens the run's results read-only at `/share/<token>` (served by `/api/shared/:token`), never the owner's other records, and a revoked token answers like an unknown one.
- Automated tests prove that user A cannot read, list or modify user B's records or files through any route.
- Visitor mode (M19.7a, ADR-182): the routes under `/api/visit/:id/` answer GET and HEAD only and read one example's records as the visitor, which the policy lets read the system space and nothing else; no path takes a record's id, so they reach only what the catalogue's stored run leads to. Where the server has the request limit, a visitor's requests are counted by address. The isolation suite reads every part of an example as a visitor and finds every other route, every other run of its project and every record outside the system space refused.
- Secrets come from environment configuration and are never committed.

## 11. A deployed server (M10)

As decided in ADR-095 for the closed beta, now deployed by whoever runs a server, from their own copy of the repository (ADR-171). Setup steps are in `DEPLOYMENT.md`. The diagram shows the parked AWS launcher of the closed beta's first weeks; a server today sends every job to its solver host (VPS mode below).

```
 Browser                        Cloudflare: the server's own domain       AWS, one region
+------------------+  HTTPS  +----------------------------------+      +--------------------------+
| landing    /     | <-----> | Worker "clearfea"                |      | ECS cluster on Fargate   |
| workbench  /app  |         |  static assets (web app)         | ---> | standard: 4 vCPU, 16 GB  |
| share /share/... |         |  Hono API /api, /internal        | Run  | large: 8 vCPU, 32 GB     |
+------------------+         |  Better Auth /api/auth (Google)  | Task |   (defined, off)         |
                             |  scheduled handler, each minute  |      | worker image from ECR    |
                             |  D1: records, allowlist, starts  | <--- | claim, heartbeat, done   |
                             |  R2: files                       | <--> | presigned R2 URLs        |
                             +----------------------------------+      +--------------------------+
```

**Request routing.** The Worker's static assets hold the built web app: `/` is the landing page, `/app` the projects home and `/app/p/<id>` a project's workbench (M14.3), `/share/<token>` a shared run; `/api/*` and `/internal/*` run the Worker first. Unknown app paths fall back to the app's page.

**Sign-in** (ADR-097). Better Auth handles `/api/auth/*` with Google as its only provider and D1 for its tables: ClearFEA's own `users` (Google users get their address as login) and `auth_sessions`, `auth_accounts` and `auth_verifications`. Database hooks refuse a user or a session whose verified email is neither `ADMIN_EMAIL` nor on the `allowed_emails` table. A new user gets no grant (M18.4, ADR-169). `requireUser` reads the Better Auth session and sets `c.var.userId` as before. The admin page (opened from the user menu, admin only) adds and removes allowlist rows, removing a row ends that user's sessions, and lists users with their machine time this month; `/api/admin/*` answers anyone else as an unknown address. `AUTH_MODE=local` (the default) keeps the seeded password login for `make dev`, `make verify` and `make e2e`; the production configuration sets `AUTH_MODE=google`, where the password route refuses. A verification account for live checks signs in with a secret token (M10.9).

**Starting machines** (ADR-100). The launcher (`apps/api/src/launcher/`) is what the open default of the seam's provisioner runs with `MACHINES=cloud` (section 14, M18.3): after a successful request to a route that queues a job (`launchesMachines` in `apps/api/src/jobs/limits.ts`, M11.3, ADR-112), in `waitUntil`, and from the scheduled handler each minute. For each cloud size with queued jobs it starts a machine when no start is pending and no worker of the size made contact in the last 60 seconds, or when the oldest queued job has waited 180 seconds behind busy machines, at most `machine_max_running` at once. It reads the stack's `/clearfea/launch` parameter (cluster, subnets, security group, family per size) from Systems Manager and calls ECS `RunTask` for the family's newest revision with a public IP, adding `CLEARFEA_WORKER_ID=aws-<start id>` and the worker token to the machine's environment; both calls are signed with SigV4 inside the Worker. Each start is a row of `worker_starts` (size, requested at, task ARN or AWS's refusal, first and last contact); the worker's claims and heartbeats write its contact. A start is pending until first contact or `machine_start_wait_seconds`. A queued job fails as a platform fault (`no_machine`, not charged) after three starts since it was queued produced no worker, at once when the site has no launcher key, and when its size is switched off. The monthly machine-hours cap (`settings.machine_hours_cap`, hours from each start to its last contact, UTC months) stops new starts, refuses new runs, reruns and meshes with a plain message, and fails queued jobs no running machine can take (`machine_hours_cap`). The admin page shows the hours, the cap (settable, 0 pauses the solver) and the latest starts.

**Server protections** (M11.3, ADR-112). Jobs run in two lanes, solve (solve jobs) and light (import, mesh, report, no-op). Every route that queues a job first asks `queueRefusal` (`apps/api/src/jobs/limits.ts`), which refuses with 429 and a plain message when the queue holds `queue_total_cap` waiting jobs (20), the user has `queue_waiting_per_user` waiting in the lane (2), or, for a run, the user has queued `runs_per_user_per_day` solve jobs since midnight UTC (30; the verification account is exempt). The check is not atomic with the insert, so two requests at once may pass one job over a limit. A claim passes over a queued job whose owner already has `queue_running_per_user` (1) jobs claimed or running in its lane, so that job waits behind other users' jobs. On the live site `requireUser` counts each signed-in user's requests with the `API_RATE_LIMIT` Workers rate-limiting binding (120 a minute, per Cloudflare location; bound by the production configuration only) and answers 429 with `Retry-After: 60` over it. `stopLimitSeconds` never gives more than 12 hours (`MAX_STOP_SECONDS`).

**The worker on Fargate** (ADR-099). Same image and code as on localhost, with `CLEARFEA_API_URL` set to the site's address, the worker token and its id given by the API when it starts the machine, `CLEARFEA_MACHINE_SIZE` (`medium` for standard, `large`), `CLEARFEA_IDLE_EXIT_SECONDS=600` and `CLEARFEA_MAX_LIFETIME_SECONDS=43200`. Each claim names its size and the API gives it only jobs queued for that size; the default size (standard) also takes the jobs that have no size (import and report; mesh jobs are queued on the default size). It runs one job at a time, exits 10 minutes after its last job, and claims nothing new once it has been up 12 hours, so it exits after the job it holds; ECS then stops the task and billing stops. API errors count as idle time, so a worker that cannot reach the API exits too. Its role has no AWS permissions; it holds only the worker token and the per-job presigned URLs. Ephemeral storage is raised to 50 GiB for raw output.

**The cloud size list** (ADR-099). `machine_sizes.cloud` is `on` for `medium` (standard), `off` for `large`, and null for the sizes only the local worker simulates. With `MACHINES=cloud` (the production configuration) estimates and runs offer only the sizes that are on, and a run asking for one that is off is refused saying so; the admin page switches large on and off, never the default size. Locally (`MACHINES` unset) every size is offered as before and the list changes nothing. Its role has no AWS permissions; it holds only the worker token and the per-job presigned URLs. Ephemeral storage is raised to 50 GiB for raw output.

**VPS mode** (M12.4, ADR-120). With `MACHINES=vps` jobs run on the always-on solver host, whose compute manager checks in through `POST /internal/hosts/check-in` every 30 s (table `hosts`). The launcher does nothing; while no host has checked in for 120 s, every route that queues a job answers 503 and the admin page shows the host offline. The queue position counts the jobs of the job's lane (solve or light), and, as everywhere since M18.4, nothing is refused for usage. Sizes are offered as with `MACHINES=cloud`.

**Files.** In production `transfers()` returns presigned R2 S3 URLs (GET for inputs, PUT for outputs, up to 5 GiB each), signed with an R2 API token inside the API (`apps/api/src/jobs/presign.ts`) and valid until the job's stop limit plus an hour, or 24 hours for a job with no stop limit, at most 7 days (ADR-098). Without the R2 token, as under `make dev`, the claim returns the pass-through routes instead. Browser uploads (STEP files up to 100 MB, report figures, logos) stream through the Worker into R2; downloads stream out of R2 through the Worker.

**Deploying.** `.github/workflows/deploy.yml`, **Deploy your own**, runs only when started by hand with a release tag typed in, one run at a time, in the copy of the repository that holds the server's own secrets and variables (ADR-146, ADR-171). Pushing a tag or merging into main deploys nothing; merges run only the fast tier. This repository holds no deployment secrets, so here a run stops at the settings check:

1. Resolve the tag to its commit and refuse a tag whose commit is not on main; every later job checks out that commit.
2. The fast tier (`make test`) on it.
3. Worker image, only when no archive of the tag's `worker/` and `packages/spec/` is stored: build it and store it in R2 as a `docker save` archive (ADR-110, ADR-131); the solver VPS loads the image the deployed API names between jobs.
4. Site and API: check that the copy's settings are all there, build the web app, write the production configuration from `wrangler.jsonc` with the domain and Worker name of the repository variables `CLEARFEA_DOMAIN` and `CLEARFEA_WORKER_NAME` (`deploy:config`, ADR-096, ADR-170), apply D1 migrations (`deploy:migrate`), copy secrets from GitHub to the Worker, `wrangler deploy` (`deploy:worker`).
5. Check that `/api/health` at that domain reports the tag's commit. A server's own build may set `CLEARFEA_SERVER_COMMIT` as well; `/api/health` then reports it as `serverCommit` beside `commit` (ADR-170).

GitHub authenticates to Cloudflare with an API token (and, for the parked launcher's Machine logs workflow, to AWS with an OIDC role). A job-protocol change stays compatible with the previous API or worker for one deploy. Rollback is a manual run with an earlier release tag; D1 Time Travel restores data.

**Costs (closed beta, us-east-1 on-demand, October 2026).** Workers Paid $5 a month; D1 and R2 within the included amounts. Fargate standard about $0.233 an hour of machine time (4 × $0.04048 + 16 × $0.004445), large about $0.466; 20 to 60 machine hours a month is about $5 to $14. ECR storage for ten 2 GB images about $2, logs and public IPv4 time a few cents. No NAT gateway, load balancer or always-on server.

## 12. Later

Not built for the closed beta; the design must not block them.

- **Public beta machines.** A fresh machine per job again, a spot tier (the job model would need a retry after a lost machine), benchmarked limits for large and bigger sizes, and a fast path for light jobs (AWS Lambda running the same image).
- **Staging and previews.** A staging copy of the Worker and D1, and preview URLs for pull requests.
- **Email, payments** replace the remaining stand-ins behind their interfaces.

## 13. Known risks

| Risk | Mitigation |
| --- | --- |
| Face tags drift between import and mesh | Pinned versions, topology comparison on every mesh job, M1 spike |
| Docker unavailable in the development environment | Checked in M0; fallback is running the worker as a plain process with the same code |
| CalculiX direct solver too slow or memory-hungry at the size target | Benchmark task in M2, solver build chosen by data |
| Tied interfaces give poor stresses near bonds | Stated in the report: a run that ties bonds carries the note in `packages/spec/report-notes.json`, with the measured figures, shown under its results and printed by the report (M4.5, ADR-062); verification cases V-11 and V-12 compare bonded bodies with single-body references |
| Remote-load coupling behaves differently from expectation | Dedicated verification cases for force and moment equilibrium and stress distribution |
| Real-world STEP files fail to import or mesh | Collect failing files as test cases (with permission); clear error messages; the beta exists to find these |
| Local R2 and D1 emulation differ from production | Keep storage and database access behind thin interfaces; the live verification run (M10.9) checks the real services |
| A release breaks the live site for the beta users | Only release tags deploy (ADR-146); the fast tier runs before every deploy; the health check after it; redeploy an earlier tag to roll back; protocol changes stay compatible for one deploy |
| Solver machines left running or a runaway bill | Workers exit after 10 idle minutes and a maximum lifetime; monthly machine-hours cap; AWS Budgets alarm |

## 14. Extensions

The extension seam (SPEC 17.14, ADR-165 to ADR-167, M18.1 to M18.3). One file, `apps/api/src/extensions.ts`, defines the interfaces through which a server adds rules of its own, and `openDefaults`, the implementations this repository runs with. `buildWorker(ext)` in `apps/api/src/buildWorker.ts` takes an `Extensions` object and returns the Worker's `fetch` and `scheduled` handlers; `apps/api/src/index.ts` ends with `export default buildWorker(openDefaults)`. Nothing else in this repository knows that any other implementation exists.

**As built today: every call site is wired: people and jobs (M18.2, ADR-166), scheduling and machines (M18.3, ADR-167) and usage (M18.4, ADR-169).** Sign-up, an account's standing, the three checks before a job is queued, the two hooks for a new account and a finished job, a server's own routes and scheduled tasks, `GET /api/capabilities`, the claim's choice of job, a host's claim and check-in, `GET /api/load` and the provisioner ask the extensions the Worker was built with. With the open defaults every answer is the one the code gave before the seam. `usage` answers the title bar's meter through `GET /api/usage`, and `onLedgerEntry` hears of every ledger entry. The column "Called from" below says where each call is made, or arrives and with which task; "The call sites" below says how.

**Using it.** The API package's entry (`"exports"` in `apps/api/package.json`) is `buildWorker.ts`. It exports `buildWorker`, `buildApp` (the Hono app alone, for tests), `openDefaults`, `Env` and the seam's types, and, for a server's own routes and tasks (M19.16, ADR-179), the sign-in gates `requireUser` and `requireAccountHolder` with the type of their context (`SessionEnv`: `c.var.userId`), and `grantSeconds` with the `Seam` it takes and the `LedgerEntry` it returns. These are the functions this repository's routes use, handed on unchanged; `extensions.test.ts` lists every value the entry exports, so an addition changes that test and comes with a record (SPEC 17.14 rule 7). A server with rules of its own has a main module of its own that ends with `export default buildWorker({ ...openDefaults, /* its implementations */ })`. `index.ts` exports nothing more than it did, because workerd takes every named export of a Worker's main module as a handler.

### The interfaces

The signatures are in `extensions.ts`, as SPEC 17.14 writes them.

| Interface | Methods | Open default | Called from |
| --- | --- | --- | --- |
| `AbusePolicy` | `checkSignUp(env, user, meta)`, `checkJob(env, job, meta)` | Sign-up: the provider has verified the address and it is the admin's or on the allowlist (`isAllowed`); otherwise 403 with the sign-in page's words. Jobs: allow | `checkSignUp`: the sign-in module's `user.create.before` and `session.create.before` hooks (`session/google.ts`). `checkJob`: `queueRefusal` (`jobs/limits.ts`) |
| `Entitlements` | `standing(env, userId)`, `checkRun(env, job)`, `usage(env, userId)` | Active; allow; null (no quota) | `standing`: wherever a session starts (`session.create.before`, the password and verification sign-ins), `requireUser` and the session view. `checkRun`: `queueRefusal`, for a mesh or a run; the only place a quota can refuse. `usage`: `GET /api/usage` (`routes/usage.ts`) |
| `Scheduler` | `admit(env, job)`, `pick(env, host, waiting)`, `hostMayClaim(env, host)`, `load(env)` | Allow; the first waiting job in today's order whose lane has a free slot on the host; any host holding the worker token; load from the queue counts | `admit`: `queueRefusal`. `pick`: `claimJob` (`db/jobs.ts`) for `POST /internal/jobs/claim`. `hostMayClaim`: `POST /internal/jobs/claim` and `POST /internal/hosts/check-in` (`internal.ts`), after the worker token. `load`: `GET /api/load` |
| `ComputeProvisioner` | `ensure(env, demand, at)` | Nothing: hosts are always on. With `MACHINES=cloud` only, the parked AWS launcher (`ensureMachines`, `launcher/index.ts`) as before | `provision` (`jobs/provision.ts`): after a route that queued a job (`launchesMachines`, in `waitUntil`) and in the per-minute branch of the scheduled handler |
| `UsageHooks` | `onUserCreated`, `onJobFinished`, `onLedgerEntry` | No-ops | `onUserCreated`: `user.create.after`. `onJobFinished`: `recordOutcome` (`jobs/outcome.ts`). `onLedgerEntry`: `grantSeconds` after it writes a grant, and `recordOutcome` after a counted job's `use` (`tellLedgerEntry` in `billing/ledger.ts`) |
| `ExtraRoutes` | `mount(app)`, `scheduled` | No routes, no tasks | `buildApp`, after every route of this repository; the scheduled handler, after the sweeps |
| `capabilities(env)` | Returns `Capabilities` (SPEC 17.15) | Everything optional off: the sign-in provider configured, no bot check, `allowlist` access, no quota, no load indicator, examples for visitors on, no Publish command, feedback to this repository's issues, no footer links, this repository's commit | `GET /api/capabilities`, no sign-in; the web app reads it once at start (`apps/web/src/api/capabilities.ts`). `visitorExamples`: the examples' routes ask it on each request (`session/visitor.ts`, M19.7a). The screens follow it from M22 |

Shared types:

- `Verdict` is `{ allow: true, flag? }` or `{ allow: false, status: 403 | 429 | 503, error, retryAt? }`. `error` is in plain words for the user; `flag` is to be recorded and not shown. A `flag` is accepted and not recorded yet: the event log has no kind for it (ADR-166 item 9).
- `RequestMeta` is who is asking, read from the request (`ip`, `country`, `userAgent`, `challengeToken`), never trusted for anything that counts. `requestMeta` in `apps/api/src/seam.ts` fills it: the `CF-Connecting-IP` header, Cloudflare's country for the request (`request.cf.country`, else the `CF-IPCountry` header), `User-Agent`, and a bot-check token from the `X-ClearFEA-Challenge` header. Each is null where the request does not say, as locally.
- `Capabilities` is defined once, with the other shapes that cross the API, in `packages/spec/schemas/capabilities.schema.json`; `extensions.ts` hands on the generated type.
- `Standing` is `active`, `waiting`, `suspended` or `banned`.
- `Lane` is the lane as built, `solve` or `light` (section 11, "Server protections"), and `SlotClass` is the same: a host runs one job at a time in each lane. Both change with the lanes and slot classes of SPEC 10.4 (M23.1).
- `WaitingJob` is a queued job as `pick` is shown it: `id`, `userId`, `type`, `lane`, `queuedAt`, `ownerBusy` and `ownerServedAt`. The list holds only jobs that this repository's own rules let the asking host start now.
- The demand `ensure` is told is one entry per lane, both lanes always: `waiting` (every user's queued jobs of the lane), `oldestWaitSeconds` (0 with none) and `memoryBytes` (the most a waiting run of the lane is estimated to need; 0 where nothing is estimated). `queueDemand` in `db/jobs.ts`.
- `GET /api/load` answers `LoadResponse` (`jobs.schema.json`): `state` and `waitSeconds` per lane where known.

**The default order of `pick`** is the order the claim has always taken jobs in (ADR-107 item 4, ADR-121): a user with nothing claimed or running goes first; then the user whose lane served them longest ago, one never served before all; then the oldest job. `waitingJobs` in `db/jobs.ts` loads the list in that order, so the default's pick is the list's first job. `apps/api/test/extensions.test.ts` runs the claim through the seam beside the single claim statement of before (kept there word for word) on a mixed queue and expects the same job at every step.

**The default `load`** is `offline` while a server that waits for a solver host (`MACHINES=vps`) has heard from none for 120 s, `full` while `queue_total_cap` jobs wait, `idle` with nothing waiting or running, and `busy` otherwise. It estimates no wait.

### The call sites

How the code reaches the extensions (`apps/api/src/seam.ts`): `buildApp(ext)` puts `ext` on every request (`c.var.ext`) and a call site takes it with `seamOf(c)`, which also gives the request's `waitUntil`; the scheduled handler makes the same pair from its own arguments. Functions that are not routes (`recordOutcome`, `sweepLostJobs`, `cancelAsAdmin`, `ensureMachines`, `provision`, `googleAuth`) are passed it.

**Sign-up and sign-in** (`session/google.ts`). `user.create.before` asks `checkSignUp` with the address, whether the provider verified it, the provider and who is asking; the hook is given the request the sign-in module is answering (the provider's redirect back to the site). `session.create.before` asks `checkSignUp` again for the account's address, as the allowlist was asked at every sign-in before the seam, so with the open defaults an address taken off the allowlist cannot start a new session; an implementation that counts sign-ups tells the two apart by whether the address already has an account. It then asks `standing`: a banned account gets no session. A refusal goes back to the sign-in page as the sign-in module sends any error, `?error=` with a code and `error_description` with the words: `NOT_INVITED` for this repository's own words, `SIGN_IN_REFUSED` for a server's. Each refusal is an event, as before. `user.create.after` writes the grant, then tells `onUserCreated`.

**Standing** (`session/standing.ts`, `session/index.ts`). `requireUser` asks `standing` on every signed-in request, after the session and the request limit:

| Standing | What the account may do |
| --- | --- |
| `active` | Everything, as before |
| `waiting`, `suspended` | `GET` and `HEAD` on any of its routes. On the routes of the account itself (`/api/profile`, behind `requireAccountHolder`): read and edit its profile, export its data, sign out its other browsers; a route that deletes the account belongs there when it is built. Sign out (`DELETE /api/session`), which checks no session. Any other request: 403 with the server's words |
| `banned` | Nothing: every signed-in route answers 403 with the server's words, the session view included, and no sign-in starts a session |

Where the server gives no words, the account is told `STANDING_MESSAGE` for its standing. The session view (`GET /api/session`, and the answer to a sign-in) carries `standing` and, for a waiting or suspended account, `standingMessage` (`session.schema.json`); the web app reads them and shows nothing yet (the banner is M22's).

**Before a job is queued** (`jobs/limits.ts`). `queueRefusal(ext, env, job, meta)` fronts every route that queues a job: `POST /api/jobs`, `POST /api/geometries`, `POST /api/geometries/:id/unit`, `POST /api/simulations/:id/mesh`, `POST /api/simulations/:id/runs`, `POST /api/runs/:id/rerun` and `POST /api/runs/:id/report`. It asks this repository's own limits first (`limitRefusal`: the solver host offline, then the queue limits), then the extensions (`seamRefusal`), in this order: `abuse.checkJob` with the geometry's SHA-256 and who is asking; for a metered job (a mesh or a run) `entitlements.checkRun` with the estimate; `scheduler.admit` with the lane, the estimate and the estimated memory. The first refusal is the answer, with its own words and status; a retry time is sent as `retryAt` in the body and as a `Retry-After` header. A run's estimate is the one it is queued with (`estimate.seconds`, `estimate.memoryBytes`); this repository estimates nothing for a mesh, an import or a report, and tells the extensions 0. The upload route asks `limitRefusal` before it stores the file and `seamRefusal` once it is stored, since only then is its hash known; a refused upload's file is removed again.

**The geometry's hash.** `POST /api/geometries` takes the SHA-256 of the STEP file as it streams to storage (`crypto.DigestStream`, nothing held in memory) and stores it on the record (`geometries.sha256`, migration 0040; null for a geometry uploaded earlier). A duplicated project's geometries keep it. Identical files are not yet stored once (SPEC 17.6).

**After a job has ended** (`jobs/outcome.ts`). `recordOutcome` applies the outcome to the job's record, then tells `onJobFinished` the job's id, owner, type and final status, the solver time it counts (its billed seconds when it counts, 0 for a job that is not metered or not counted), and a counted job's `use` entry is then told to `onLedgerEntry` and its host: the solver host whose compute manager claimed it (`hostOfWorker`), else the worker as it names itself, null for a job no worker held. Every hook runs through `notify`: in `waitUntil`, with a throw caught and logged.

**Claiming a job** (`internal.ts`, `db/jobs.ts`). `POST /internal/jobs/claim` checks the worker token as every internal route does, then asks `hostMayClaim` with the host's name and the token; a refused host gets 403 and nothing. The host's name is `hostOfWorker`'s: a compute manager's lanes claim as `<host>-solve` and `<host>-light`, any other worker is its own host. Its free slots are one in each lane whose job types it asks for. `claimJob` then loads the jobs the worker may start now (`waitingJobs`: its job types and machine size, the queue not paused, the owner under `queue_running_per_user` in the lane; at most 100, in the default order), asks `pick` for one, and claims that one in a single `UPDATE` that succeeds only while the job is still queued, the queue not paused and the owner still under the limit (`claimQueuedJob`). When another claim took it first, the list is loaded and `pick` asked once more; then the worker gets nothing this time. A name that is not on the list claims nothing and is logged.

**A host's check-in** (`internal.ts`). After the worker token, `hostMayClaim` with the name the host gives; a refused host gets 403 and is not recorded, so it never makes the solver count as online.

**Visitor mode** (`session/visitor.ts`, M19.7a, ADR-182). `GET /api/examples` and every route under `/api/visit/:id/` ask `capabilities(env).visitorExamples` on each request, after a check that refuses every method but GET and HEAD with 405 (on the visitor routes only). On, the request needs no session; off, it goes through `requireUser`, so a visitor gets 401 and a signed-in user reads as before, a waiting or suspended one included. Nothing else of the seam is asked for a visitor.

**The load view** (`buildWorker.ts`). `GET /api/load`, without sign-in, answers what `load` says. An answer is used again for `LOAD_CACHE_SECONDS` (5 s) in the isolate and sent with `Cache-Control: public, max-age=5`. The web app shows nothing for it: the indicator beside Run follows the `load` capability, which is off by default, and is built with the other screens of 17.15 (M22.3).

**Machines** (`jobs/provision.ts`). `provision` tells `ensure` the demand per lane and the time: after a route that queued a job, in `waitUntil` (not where a request has no execution context, as in most tests), and on the per-minute tick with the tick's time. What it throws is logged; the answer and the tick go on. The open default starts nothing unless `MACHINES=cloud`, where it runs the launcher as before (section 8), which reads the queue itself; a job the launcher fails for want of a machine is told to the open defaults' hooks.

**A server's own routes and tasks** (`buildWorker.ts`). `mount` is given an app of its own, whose routes are checked when the Worker is built: one outside `/api/x/`, `/api/admin/x/` and `/webhooks/` stops the build with its path. They are registered after every route of this repository. Those under `/api/admin/x/` are behind the admin routes' sign-in and admin check; the others answer whoever asks, as the extension decides. A route that must know who is signed in puts the exported `requireUser` in front of its handler (`extra.get("/api/x/…", requireUser, handler)`, or `use("*", requireUser)` on an app of its own mounted under a prefix), and then reads `c.var.userId`; the gate does for it all it does for this repository's routes: the configuration, the session, the user still existing, the request limit and the account's standing, asked of the extensions the Worker was built with. `requireAccountHolder` is the same gate for the account's own routes, where a waiting or suspended account may still change things. The id is the account's, not a space: the data-access layer and its policy are not exported, so a server's own route reads its own tables and the workbench's records only through the workbench's routes. To give time, it calls `grantSeconds(db, userId, seconds, reason, actor, { env, seam })` with its own extensions as the seam (`{ ext, waitUntil }`: the request's `executionCtx.waitUntil`, or null in a scheduled task, where the hook is then awaited). `grantSeconds` does not stop a repeat: each call writes a new grant entry, so a server's own route that grants time needs its own guard against a retried request or a double click (a key of its own, checked before the call). A scheduled task runs when the trigger that fired is its `cron`, after this repository's sweeps, with a throw caught and logged. A trigger that only a task names (the server's deploy configuration adds it) runs that task alone; any other unknown trigger still runs the daily sweep.

### The eight rules

SPEC 17.14's rules, with what holds each today.

1. **Solver time is computed only here.** An extension may call `grantSeconds()` and read the ledger; it never writes ledger rows itself. (`grantSeconds(db, userId, seconds, reason, actor, {env, seam})` in `billing/ledger.ts`, whole seconds only, exported by the package's entry for a server's own code since M19.16; `billing.test.ts` fails if any other source file writes a ledger row.)
2. **Hooks cannot block.** They run after the fact in `waitUntil`; a throw inside one is logged and never stops a job from completing or being recorded. (`notify` in `seam.ts`.)
3. **A refusal speaks for itself.** A `Verdict` with `allow: false` goes to the user with its own words and status, the way `queueRefusal` answers today. (`refused` in `jobs/limits.ts`; the sign-in hooks.)
4. **Extra routes return data, not screens**, and only under `/api/x/*`, `/api/admin/x/*` and `/webhooks/*`. (The prefixes are checked when the Worker is built.)
5. **An extension's tables are its own.** Its migrations are numbered 9000 and up, create tables with the prefix `ee_`, and never alter a table of this repository.
6. **One direction.** This repository never imports an extension. The fast tier fails on it: the linter (`biome.json`, run by `make test`) refuses an import of any package that the importing package's manifest does not declare (`noUndeclaredDependencies`), which catches a private package whatever its name, and an import of a path containing `commercial` (`noRestrictedImports`). The fast tier's workflow also has a step of its own, before anything is installed, that fails on an import of a private package scope or of a path containing `commercial` in any TypeScript, JavaScript or Python file (`.github/workflows/fast.yml`).
7. **A new interface, or a new method on one, lands here first**, with an ADR, an open default and a test.
8. **Tested without any private code.** The suite runs against `openDefaults` (`apps/api/test/extensions.test.ts`, and every other API test, since the app they call is built with them), and in that file against these fakes: a recording fake that sees every call wired so far, and whose own routes, built only from what the package's entry exports, know the signed-in user behind `requireUser` (a visitor gets 401) and grant time through `grantSeconds` (one grant entry, told to `onLedgerEntry`); a denying fake that refuses sign-up, each of the seven routes that queue a job and every host in words of its own, and serves no examples to visitors (they are asked to sign in, a signed-in user still reads); a denying scheduler alone, which refuses each of the seven routes at `admit` and every host's claim and check-in; a fake that keeps one account waiting, which reads but queues nothing; a hook that throws, which leaves the job recorded and counted; a scheduler that holds two claims until both have chosen the same job, of which one gets it; and a provisioner that throws, which leaves the job queued and the tick going on.

A change to `extensions.ts`, `buildWorker.ts` or a call site is flagged in its pull request (`CLAUDE.md`, "Physics-critical modules").
