# CLAUDE.md

Working instructions for Claude Code sessions in this repository.

## What this project is

ClearFEA is an open-source (AGPL v3) FEA workbench on CalculiX: STEP upload, preparation and meshing, browser setup, server-side solving, results viewer, PDF/Word report, with usage metered in seconds of solver time. This repository is the whole workbench, complete for one organisation running its own server. `docs/SPEC.md` (version 3.0) is its specification. The prototype (milestones M0 to M17) is built and is being taken to the launch scope through the gate steps of SPEC section 20.2.

Which document says what (SPEC 0.8):

- `docs/SPEC.md` is intent: what is wanted. Do not change it in passing; an error found in it is reported in the pull request.
- `docs/ARCHITECTURE.md` is what is built.
- `docs/SPEC-STATUS.md` maps one to the other, row by row, with the file that shows each status.
- `docs/DECISIONS.md` records decisions. A decision recorded there after the specification's date wins over the specification.
- `docs/PLAN.md` says what may be built now. A session builds a specification item only when `docs/PLAN.md` names it.

## Start of every session

1. Read `docs/PROGRESS.md` to find the open milestones and the last session's handoff notes. From M19 on more than one gate step is open at a time; your milestone is the one of the task you were given.
2. Read the current milestone's section in `docs/PLAN.md`.
3. Read the sections of `docs/SPEC.md` that the task names, and their rows in `docs/SPEC-STATUS.md`, before building anything the specification describes: the row says whether it already exists.
4. Read the parts of `docs/ARCHITECTURE.md` that the task touches.
5. If the task touches scope, check `docs/DECISIONS.md` first. Do not build anything on the non-goals list (SPEC 1.5).

## End of every session

1. Update `docs/PROGRESS.md`: tick finished tasks, add a dated log entry, and write handoff notes (what is half-done, what to do next, anything surprising).
2. If you made a decision that is not already recorded, add an ADR entry to `docs/DECISIONS.md`. If the decision changes product behaviour, stop and ask the maintainer before building on it.
3. If you changed how something is run or tested, update the Commands section below.
4. If you built or changed something the specification describes, update its row in `docs/SPEC-STATUS.md`.

## Hard rules

- **SI base units internally.** Every stored and solved quantity is in m, kg, s, K (and derived N, Pa, J, W). Conversion happens only at the edges, using the single table in `packages/spec/units.json`. Never hard-code a conversion factor anywhere else.
- **The solver input must match the setup.** The CalculiX deck is generated only by the deck generator from a `SimulationSpec` and a mesh. No other code writes or edits `.inp` content.
- **Runs are frozen.** A run stores a snapshot of its spec, mesh reference, deck, versions and cost. Never mutate a run's inputs after creation.
- **Every query is owner-scoped.** All data access goes through the data-access layer, which requires a user id. No raw queries in route handlers.
- **Never print a compliance verdict.** No "PASS", "FAIL", "compliant" or code names as results in UI or reports. Numbers only.
- **Nothing private in the repository.** No credentials, no client geometry, no copyrighted code tables or material data (for example ASME tables). Test models must be ones created for this project.
- **Public by default, and public first.** A feature belongs in this repository if one organisation running its own server would need it. Anything a hosted service needs from the workbench arrives here first, as a change to the extension seam (`apps/api/src/extensions.ts`) with an open default and a test (SPEC 0.8 item 7, 17.14). This repository never imports private code.
- **Nothing about the hosted service in this repository.** No file, commit message, branch name, pull request title or pull request text names the hosted service's vendors, thresholds, secrets, costs, hosts or plans, or describes its private code. Where a server adds a rule of its own, say "a server's own rule" and name the seam interface.
- **Stay inside the milestone.** Build the task you were given. Do not start another task, work from a later milestone or add unrequested features. Note ideas in `docs/PROGRESS.md` under "Parked ideas".

## Physics-critical modules

These modules decide whether results are right. Keep them small, pure (no I/O where possible) and separate from everything else. Any pull request that touches them must say so in its description, and the maintainer reads those changes line by line.

| Module | Location (planned) |
| --- | --- |
| Units table and conversion | `packages/spec/units.json`, `worker/clearfea_worker/units.py`, `apps/web/src/units/` |
| Deck generator (spec + mesh → `.inp`) | `worker/clearfea_worker/deck/` |
| Load translation (remote loads, hydrostatic, springs, ties) | `worker/clearfea_worker/deck/loads/` |
| Result extraction (`.frd`/`.dat` → fields, reactions) | `worker/clearfea_worker/results/` |
| Cost calculation and ledger | `apps/api/src/billing/` |
| Engine adapter (the engine's results → ClearFEA's topology, mesh and quality files) | `worker/clearfea_worker/prep/` (planned, SPEC 4.9) |

A change to the extension seam, `apps/api/src/extensions.ts` or any of its call sites (SPEC 17.14), is flagged in the pull request description in the same way, with the seam's test suites green. The seam, the usage ledger, sign-in, the data-access layer, the compute manager, `.github/`, `infra/` and the dependency manifests are sensitive paths: the maintainer alone changes them, and an outside pull request touching them becomes an issue (SPEC 18.5).

## Testing rules

- Pull requests run **unit tests, deck snapshot tests, type checks and lint only**. Keep this tier under five minutes.
- Physics verification and browser end-to-end tests run **at the end of each milestone** in CI (phase-end workflow) and locally with `make verify` and `make e2e`. See `docs/VERIFICATION.md`.
- Run the relevant physics cases **locally in the session** before opening a pull request that touches a physics-critical module. Paste the result table in the pull request description.
- A red phase-end or verification run is fixed before new feature work.
- **Snapshot updates need a reason.** If a deck snapshot changes, explain in the pull request why the new deck is correct. Never regenerate snapshots just to make a test pass.
- Every new load, support or analysis type lands together with at least one verification case and a row in the coverage matrix in `docs/VERIFICATION.md`.
- Do not weaken a tolerance or delete a failing test to get green. Report the failure.

## Git workflow

- Branch from `main`; one branch per task; merge only through a pull request.
- Commit messages: imperative summary line, body explaining why.
- No sign-off line on commits. An outside contributor signs the contributor licence agreement (`docs/CLA.md`) once, through the bot on their first pull request (ADR-147); see `CONTRIBUTING.md`. No outside pull request is merged before the `license/cla` check is in place and green on it, and outside code is read by the maintainer before merge; an agent's review is a second pass, never the only one (SPEC 18.5).
- Pull request description: what changed, how it was tested, whether a physics-critical module, the usage ledger or the extension seam was touched, screenshots for UI changes.

## Code conventions

- TypeScript: strict mode, no `any` without a comment explaining why. Validate all external input with the shared schemas.
- Python: 3.12, type hints everywhere, `ruff` for lint and format, `pytest` for tests.
- Shared data shapes are defined once in `packages/spec` as JSON Schema. TypeScript types and Pydantic models are generated from it. Do not hand-write a second definition.
- Errors shown to users say what is wrong and what to do about it, in plain engineering language.
- New source files carry the AGPL SPDX header: `SPDX-License-Identifier: AGPL-3.0-or-later`.
- Pin versions of Gmsh, CalculiX and OpenCASCADE. Face identifiers and results depend on them. A version bump is its own pull request with a full verification run.

## Repository layout (planned)

```
apps/web/        React frontend (Vite, TypeScript, three.js)
apps/api/        Cloudflare Worker API (Hono, D1, R2)
worker/          Python job worker (Gmsh, CalculiX) and its Dockerfile
packages/spec/   JSON Schemas, units table, shared fixtures
verification/    Benchmark cases with reference values
infra/           Docker Compose, later cloud deployment
docs/            Decisions, architecture, plan, progress, verification
```

## Commands

Run from the repository root. `make help` lists them.

```
make install     pnpm and uv dependencies (frozen lockfiles)
make dev         API (wrangler dev, :8787), web (Vite, :5173, proxies /api) and the worker
                 container together; Ctrl-C stops all three (infra/dev.sh)
make test        fast tier: generated-code drift check, Biome lint, tsc, Vitest, ruff, pytest
make verify      verification cases (verification/cases) through a fresh API on :8788 and a worker
                 container; prints the result table (VERIFY_TIER=full, CASES="V-01 V-02")
make e2e         browser end-to-end tests (apps/web/e2e, Playwright) through a fresh API on :8789,
                 a worker container and the web app on :5174
make kill-check  M12's exit check: one verification case through a fresh API on :8790 and the compute
                 manager; its solve container is killed with docker kill and the job must be
                 re-queued and finish (KILL_CHECK_CASE, default V-01)
make corpus      the meshing engine alone (M20.1a, ADR-213): its unit tests (worker/tests/mesh0), all 46
                 cases and examples imported through the adapter and compared with Gmsh's own import
                 (ADR-215), the corpus's own tests, then every file of verification/corpus through its
                 geometry and mesh jobs; results.md/results.json in CORPUS_OUT (CORPUS_PARTS="A01 H03")
make lint        lint only (Biome for TypeScript, ruff for Python)
make format      format Python code with ruff
make spec        regenerate TypeScript types and Pydantic models from packages/spec/schemas
make worker-image  build the worker image on its own
```

- `make dev` needs a running Docker daemon. In the Claude Code cloud environment start it first with `nohup dockerd > /tmp/dockerd.log 2>&1 &` and run `make dev BUILD_CA=/root/.ccr/ca-bundle.crt` so the image build trusts the proxy (ADR-012). With Docker Compose v5 (it builds through buildx bake), also set `BUILDX_BAKE_ENTITLEMENTS_FS=0`, or the build refuses to read the CA file and the worker never starts; the same goes for `make verify` and `make e2e`. It creates `apps/api/.dev.vars` from the example if missing and passes its `WORKER_TOKEN` to the worker.
- CI (`.github/workflows/fast.yml`) runs `make install` and `make test` on every pull request, after a step that fails on any import of an extension (a private package scope, or a path containing `commercial`; SPEC 17.14 rule 6, ADR-166); the hosted CLA assistant app reports whether every contributor to the pull request has signed the contributor licence agreement (the `license/cla` check, ADR-147). `.github/workflows/phase-end.yml` runs `make verify` (full tier) and `make e2e` when a milestone tag such as `m1-complete` is pushed, by hand from the Actions tab, and on pull requests that change it or `infra/stack.sh`, `verify.sh` or `e2e.sh` (ADR-037). A milestone closes on a green run of it on `main`, started by an `m<N>-complete` tag or by hand (linked in `docs/PROGRESS.md`). `.github/workflows/deploy.yml`, **Deploy your own** (SPEC 17.12, ADR-171), runs only when started by hand in a copy of the repository that holds its owner's own secrets and variables: it deploys the release tag typed in (the tag must be on `main`) to the domain in `CLEARFEA_DOMAIN`, on the Worker named by `CLEARFEA_WORKER_NAME` (ADR-170), after the fast tier on that commit (`docs/DEPLOYMENT.md` 7.1). This repository holds no deployment secrets and deploys nothing: neither a pushed tag nor a merge to `main` deploys, and merges only run the fast tier. It first stores the worker image as a `docker save` archive to R2 when no archive of the tag's `worker/` and `packages/spec/` exists (`infra/vps/worker-archive.sh`, ADR-110, ADR-131), which the solver host's image updater loads between jobs; to roll back, run it with an older tag. The nightly workflow stays a placeholder.
- The solver VPS (M12.5, ADR-131) is set up from `infra/vps/` (`bootstrap.sh` once over SSH on Ubuntu 24.04 or 22.04; the manager as `clearfea-manager.service`; `update-image.sh` every 5 minutes from a timer), as `docs/DEPLOYMENT.md` section 4.3 says. Check the scripts with `shellcheck infra/vps/*.sh` (not part of `make test`); `worker/tests/test_vps_setup.py` checks the environment template against the manager's settings. `GET /internal/worker-image` answers 404 locally unless `WORKER_IMAGE_TAG` is set in `.dev.vars` and that archive is in local R2.
- Spaces (M19.4a and M19.4b, ADR-174, ADR-177): every space-owned record carries a `space_id`, and every statement the data-access layer runs for a user compares or writes the space that `scope(userId, "read" or "write")` of `apps/api/src/db/policy.ts` gives, never the owner. `apps/api/test/isolation.test.ts` fails on a query in `apps/api/src/db/` that names a space-owned table without asking the policy; a query in which no user acts (a worker's report, a sweep, an admin list) is added by name, with its reason, to `SERVER_QUERIES` in that file. `apps/api/test/spaces.test.ts` fails on an insert that leaves the space out, and `test/spaceRules.test.ts` tries migration 0043 (one space for a record and its place). A record that code from before migration 0042 wrote has no space and is seen by nobody until the scheduled tick gives it its owner's (`repairSpaces`, `db/spaces.ts`): locally call `http://127.0.0.1:8787/__scheduled`, or run `pnpm --filter @clearfea/api exec wrangler d1 execute DB --local --file scripts/0042-spaces-repair.sql` (it changes nothing on a healthy database), and write `space_id` in any row inserted by hand. For a database that goes back for good, `scripts/0043-space-rules-undo.sql` and then `scripts/0042-spaces-undo.sql` take the two migrations out.
- Preparations (M20.3a, ADR-211): migration 0050 adds `preparations` (space-owned, never updated: the database refuses it) and `simulations.preparation_id`. A geometry's first preparation is made with its import's outcome (`firstPreparationStatements` in `apps/api/src/db/preparations.ts`), a new simulation is set up on it, and a simulation that code from before the migration made gets one on the scheduled tick (`repairPreparations`). A test that writes a simulation row by hand either names a preparation of its geometry or leaves `preparation_id` null, as earlier code does. `scripts/0050-preparations-undo.sql` takes the migration out, before 0049's.
- Simple and Advanced modes (M19.2d, ADR-183): the user's mode is `users.interface_mode` (Profile page; null reads as Advanced), a simulation's own mode `simulations.interface_mode` (the settings panel's switch, `PUT /api/simulations/:id/mode`; null follows the user's), both from migration 0045, which `scripts/0045-interface-mode-undo.sql` takes out (after it, 0043 and 0042's undo scripts in that order). The rules are in `apps/web/src/commands/modes.ts`. E-01 runs in Simple mode with `CLEARFEA_E2E_MODE=simple CLEARFEA_BUILD_CA=/root/.ccr/ca-bundle.crt infra/e2e.sh e01`; every other browser test runs in Advanced, the default.
- The first-run experience (M19.14a, ADR-197): `users.first_run_seen_at` (migration 0049, `scripts/0049-first-run-undo.sql` takes it out, before 0048's) is null until the user is shown the overlay or presses No, thanks. While it is null the start page marks the tutorial "start here", and opens on the Examples tab for a user who has never opened a project, which is what the seeded test users are on a fresh database: the browser tests' `newProject` helper (`apps/web/e2e/home.ts`) shows the Projects tab first, and a new browser test that starts on `/app` must do the same (`projectsTab`). To see the overlay again locally: `pnpm --filter @clearfea/api exec wrangler d1 execute DB --local --command "UPDATE users SET first_run_seen_at = NULL WHERE login = 'alice'"`.
- Usage (M18.4, ADR-169): meshes and runs count whole seconds of solver time on the ledger; nothing is refused for it, and there is no self-hosting switch. `GET /api/usage` is the title bar's meter, `GET /api/usage/jobs` the Usage page. Only `billing/ledger.ts` writes ledger rows (`billing.test.ts` checks it), and `apps/web/test/words.test.ts` in `make test` fails on money words in the web app's strings, the report notes and the user guide.
- VPS mode (M12.4, ADR-120): add `MACHINES=vps` to `apps/api/.dev.vars` and restart `make dev`. New jobs are then refused (503) until a solver host checks in, which the compute manager does every 30 s; by hand: `curl -X POST -H "Authorization: Bearer $WORKER_TOKEN" -H 'Content-Type: application/json' -d '{"host":"dev"}' http://127.0.0.1:8787/internal/hosts/check-in`.
- Storage sweep (ADR-086): `make dev` runs it at start and every hour by calling `http://127.0.0.1:8787/__scheduled` (wrangler dev runs with `--test-scheduled`; cron triggers never fire locally), and the per-minute tick every minute, the only thing that fails jobs of a silent worker since M11.3. Call that URL yourself to run it now. The free allowance and retention days are rows of the `settings` table, changed on the admin dashboard's Settings tab (M13.3) or with `pnpm --filter @clearfea/api exec wrangler d1 execute DB --local --command "UPDATE settings SET value = 1 WHERE name = 'raw_output_retention_days'"`.
- Queue limits (M11.3, ADR-112) are rows of `settings` (`queue_waiting_per_user`, `queue_running_per_user`, `runs_per_user_per_day`, `queue_total_cap`), changed the same way; `infra/stack.sh` raises the daily run limit for `make verify` and `make e2e`. The request limit (120 per user per minute) is the `API_RATE_LIMIT` binding, added by `apps/api/scripts/productionConfig.mjs` only, so `make dev`, `make verify` and `make e2e` are not rate-limited.
- Solver machines on AWS (M10.7, ADR-100): the launcher runs only with `MACHINES=cloud` and the launcher key, so locally it does nothing; `http://127.0.0.1:8787/__scheduled?cron=*+*+*+*+*` runs the per-minute tick (lost jobs, then the launcher). Check `infra/aws/clearfea.yaml` with `cfn-lint --regions ap-south-1 us-east-1 -- infra/aws/clearfea.yaml` (cfn-lint from pip; not part of `make test`); `worker/tests/test_aws_template.py` checks its machine environment.
- Live checks (M10.9, ADR-104): the **Live checks** workflow (`.github/workflows/live-checks.yml`, started by hand with the site's address typed in, ADR-170) runs the harness against that site as the verification account, suite `quick`, `acceptance` or `limits`. Locally the same with `CLEARFEA_VERIFY_TOKEN` set, and, while the site is behind Cloudflare Access, `CLEARFEA_ACCESS_CLIENT_ID` and `CLEARFEA_ACCESS_CLIENT_SECRET` (the service token, `docs/DEPLOYMENT.md` 1.8, ADR-111): `cd verification && CLEARFEA_VERIFY_TOKEN=... uv run --project ../worker --locked python -m harness --api https://fea.example.com` (the site's own address). The API's route is off unless `VERIFY_TOKEN` (32+ characters) is set.
- Examples (M19.6a, ADR-181; twelve since M19.6c, ADR-194): their definitions are `packages/spec/samples/manifest.json` (schema `packages/spec/schemas/examples.schema.json`) and a folder per example beside it with its STEP file and `spec.json` (faces by name). Every example but the tutorial plate has a `geometry.py` that writes its STEP file (`cd packages/spec/samples && uv run --project ../../../worker python bracket/geometry.py bracket/bracket.step`); `make test` fails when a committed file differs from what its script writes. `make e2e` loads them into its server's system space before the browser tests (`stack_load_examples` in `infra/stack.sh`, a token of the run's own via `wrangler dev --var VERIFY_TOKEN:...`), then loads again and fails unless every definition is unchanged; the table is in the run's folder under `examples/`. Against `make dev`: put a `VERIFY_TOKEN` of 32 characters or more in `apps/api/.dev.vars`, restart, then `cd verification && CLEARFEA_VERIFY_TOKEN=<it> uv run --project ../worker --locked python -m harness.examples --api http://127.0.0.1:8787` (ids such as `plate-with-hole` or a case such as `V-01` narrow it; `--cases` adds every verification case and both acceptance cases, M19.6d, ADR-196; `--force` loads unchanged ones again; `--expect-unchanged` loads nothing). Each load makes the run's report as the system account before it is reported, and the loader then downloads each stored run's PDF through `/api/visit/<id>/run/report/pdf`. `VERIFY_LOAD=1 make verify` (coarse tier; `CASES="V A B"` for all thirty-four) loads the cases it verified into the same server's system space and fails a case whose differences are not the harness's; the table is in the run's folder under `cases/`. The loader signs in as the system account (`POST /api/session/verification?account=system`) and reports each run to `POST /api/examples/:id/loads`; `GET /api/examples` lists what the system space holds. A visitor reads an example without signing in through `GET /api/visit/<id>/…` (M19.7a, ADR-182: its project, geometry, simulation, mesh, stored run, result files and report; GET and HEAD only, read as `VISITOR_ID` of `apps/api/src/db/policy.ts`); a test of a server with visitors off builds the app with `visitorExamples: false` in its capabilities (`apps/api/test/isolation.test.ts`, "a visitor"). The **Live checks** workflow's `examples` suite does the same against a site.
- `make dev` seeds two local test users (`alice` / `alice-local`, `bob` / `bob-local`, ADR-022); alice becomes the admin at her first sign-in (`ADMIN_EMAIL=alice@clearfea.test` in `.dev.vars` makes the first admin while no user holds the role, `users.role`, M19.9, ADR-186; a database whose alice signed in before migration 0047 makes her admin at her next sign-in) and sees **Admin** in the title bar's user menu. The admin's cancel, re-queue and allowlist changes demand a reason (`{"reason": "…"}` in the body). A live site signs in with Google, GitHub or both instead (`AUTH_MODE=google`, ADR-097; each provider is on when its `*_CLIENT_ID` and `*_CLIENT_SECRET` are set, M19.8, ADR-192; `apps/api/test/githubSignIn.test.ts` answers GitHub's API as the Google tests answer Google). Sign in at http://localhost:5173/app and use "Queue a no-op job" to see a job go from queued to succeeded. `pnpm --filter @clearfea/api db:seed` re-seeds them.
- The compute manager (M12.1, ADR-107, ADR-121): `CLEARFEA_RUNNER=manager make verify` or `make e2e` runs it in place of the worker container, so every job runs in a hardened container of its own as on the solver host; its settings are in `docs/ARCHITECTURE.md` section 7. Leftover job containers carry the label `clearfea.manager.host`.
- `make verify` needs the same running Docker daemon and `BUILD_CA` as `make dev`; it leaves `make dev`'s data alone and can run beside it. Logs and `results.md`/`results.json` go to a temporary folder it names (or `VERIFY_OUT`). A case is a folder in `verification/cases/` (layout in `verification/README.md`).
- After changing the deck generator or the result reader, also run the exact checks that the platform path cannot see: `cd worker && uv run python spikes/deck_check/check.py` (ADR-029), `spikes/solve_check/check.py` (ADR-030), `spikes/support_check/check.py` (ADR-039), `spikes/load_check/check.py` (ADR-040) and, for thermal decks, `spikes/heat_check/check.py` (ADR-064) and, for modal decks, `spikes/modal_check/check.py` (ADR-070, SPOOLES; `--size` in mm); they need `ccx` and Gmsh's system libraries on the host. After changing the volume mesh file (`meshing/volume.py`, `packages/spec/volume-mesh.md`), `spikes/volume_v3_check/check.py` (ADR-212; Gmsh only, no `ccx`, about half a minute) meshes every verification case and checks that the deck from its version 3 file is the deck from the same mesh written as version 2. After changing the element mapping or a load on faces, `spikes/hex_check/check.py` (ADR-214; `ccx` only, about half a minute) solves hand-built 20-node hexahedra: the patch test, every face number, the loads at held nodes and the hexahedral deck snapshots as written, since M20.7a (ADR-216) reads them through the result reader, and since M20.5b (ADR-217) solves the thermal slab, the hollow cylinder with convection and a thermal stress bar on them (`thermal.py`), and since M20.6a (ADR-219) SPEC 19.5's hex-to-tet bar and tube, bonded both ways (`bonds.py`); run it after changing `results/`, a thermal condition or the bonds (`deck/loads/tie.py`, `finer_face`) too. Deck snapshots live in `worker/tests/snapshots/deck/`; a missing one is written only with `CLEARFEA_WRITE_SNAPSHOTS=1`.
- The meshing engine (M20.1a, ADR-213) is `worker/mesh0_mesher/`, the mesh0 engine at commit f8023aa with only its licence header added (`worker/tests/test_engine_fold_in.py` holds each file to its recorded digest; a fix to it changes `worker/tests/fixtures/mesh0-fold-in.json` in the same pull request and is named there). Nothing in `clearfea_worker` but the adapter `prep/` may import or name it, and `prep/` never names its `.inp` writer (a test). Since M20.2a (ADR-215) the import job runs through the adapter: two child processes per import (`python -P -m mesh0_mesher.worker.geometry_worker` and `python -P -m clearfea_worker.prep.finish`, each given the job folder `engine/` beside the job's output, which keeps their standard error), the second checking every entity of the engine's report against the model within 1e-9; `worker/tests/test_import_through_the_engine.py` compares nine cases and examples with Gmsh's own import in `make test` and all 46 with `CLEARFEA_IMPORT_ALL=1` (`make corpus`). Its tests are `worker/tests/mesh0/` (paths changed by the rules in `docs/prep/README.md`, nothing else), left out of `make test` by `norecursedirs` and out of ruff; run them with `make corpus` or `cd worker && uv run --locked pytest tests/mesh0`. `cd verification/corpus && uv run --project ../../worker --locked python generate_corpus.py --check` writes the corpus again and compares every file. Some engine tests run CalculiX and skip without `ccx` on the host.
- `cd worker && uv run python benchmarks/solver/bench.py --out DIR` re-runs the M2.11 solver benchmark (ADR-048; options in `worker/benchmarks/solver/README.md`); it adds rows to `results.json`. Hours of CPU for the full range; needs `ccx` and Gmsh's system libraries on the host.
- `cd verification && uv run --project ../worker --locked python -m harness.limits` runs a model at each solver's element limit through a running `make dev` (M9.1, ADR-093; `--api`, `--out DIR`, case keys such as `pastix-2 modal-spooles-1`). About four hours for all ten, most of it the modal 10-node run; it needs the 16 GB machine the limits are for.
- The run estimator and the element limits per solver (ADR-049, ADR-063) are fitted from the job-step benchmark: with the worker image's `ccx` (`worker/ccx/build.sh`) first on PATH, `cd worker && uv run python benchmarks/solver/steps.py --out DIR --solver pastix 25000:2 ...` adds rows to `steps.json` (one solver per call; about 3 hours for the committed set, mostly SPOOLES and iterative scaling), modal rows come from the same script with `--solver spooles --analysis modal --modes 1` and `--modes 100` (M6.3, ADR-072; about 7 hours), then `uv run python benchmarks/solver/fit.py` rewrites `packages/spec/estimator.json`, bumping its version when a coefficient changes. `make test` fails when the file is not the fit of the data, and when `uv run python benchmarks/solver/check.py` (M8.9, ADR-081) finds a benchmark row whose estimated cost is outside the margin. Never edit `estimator.json` by hand.
- The ribbon's record (M19.1, ADR-175; written again by M19.2a for the four workspaces, ADR-176): `apps/web/test/records/ribbon.txt` is what the ribbon draws, workspace by workspace and tab by tab, and `apps/web/test/ribbonRecord.test.tsx` in `make test` holds the ribbon equal to it. A task that changes the ribbon on purpose writes it again with `CLEARFEA_WRITE_RECORDS=1 pnpm --filter @clearfea/web exec vitest run test/ribbonRecord.test.tsx` and says in its pull request why the new record is right, as for a deck snapshot.
- `make e2e` runs the Playwright browser tests (`apps/web/e2e`, E-01 to E-15; E-14 opens the tutorial example as a visitor, M19.7b; E-15 walks the user guide and takes its pictures, M19.14b) through a fresh API on :8789, a worker container (Compose project `clearfea-e2e`) and a dev server on :5174 (ADR-036); it needs the same Docker daemon and `BUILD_CA` as `make verify` and Playwright's Chromium once (`pnpm --filter @clearfea/web exec playwright install chromium`; the cloud environment has it). Report, traces, screenshots and E-05's Word and PDF report go to the folder it names (or `E2E_OUT`); extra arguments go to Playwright when it is run as `infra/e2e.sh` (for example `CLEARFEA_BUILD_CA=/root/.ccr/ca-bundle.crt infra/e2e.sh e07`), since `make` takes them as targets. The user guide's pictures (`docs/images/guide/`, ADR-207) are E-15's screens: every run writes them to its folder under `guide/`, and `CLEARFEA_WRITE_GUIDE=1 CLEARFEA_BUILD_CA=/root/.ccr/ca-bundle.crt infra/e2e.sh e15` writes them over the committed ones; look at each before committing. `apps/web/test/guidePictures.test.ts` in `make test` fails when the guide, the list in `apps/web/e2e/guidePictures.ts`, E-15 and the folder disagree.

## When unsure

- A product question that `docs/DECISIONS.md` does not answer: ask the maintainer. Do not guess.
- A technical choice with more than one reasonable answer: pick the simpler one, record it as an ADR, and say so in the handoff notes.
- CalculiX or Gmsh behaviour: check their documentation or run a small experiment. Do not rely on memory for keyword syntax.
