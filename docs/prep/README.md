# The meshing engine, folded in

The engine is the mesh0 meshing engine (SPEC 4.9). It was folded into this repository by M20.1a (ADR-213) at one commit, and is connected to nothing yet. The adapter `worker/clearfea_worker/prep/` (M20.2a) is the first code that will call it, and the only code that may.

| | |
| --- | --- |
| Engine repository | `Triya-Labs/mesh0` (public; development paused) |
| Commit | `f8023aabd143387c3fbda8c07c63f500866d7946` (2026-12-10): the merge of its pull request 105, which holds the Wave D gate run's results (`WAVE_D_RESULTS.md`). It was the tip of that repository's `main` when it was folded in |
| Licence | AGPL-3.0-or-later. The engine's sole author relicensed it to AGPL-3.0-or-later for this repository (ADR-213) |
| Python | 3.12, as the worker |
| Pinned with it | Gmsh 4.15.2 (unchanged), `cadquery-ocp-novtk` 8.0.1.1.0, `mmgpy` 0.18.0, NumPy 2.5.5, SciPy 1.18.1, in `worker/uv.lock`, the versions the engine ran on. Pydantic stays at the worker's 2.14.1 (the engine ran on 2.14.4) |

## What is where

| Here | From the engine's repository | What changed |
| --- | --- | --- |
| `worker/mesh0_mesher/` | `services/mesher/mesh0_mesher/`: `__init__.py`, `models.py`, `remap.py`, `geometry_kernel/`, `worker/`, `repair/` (73 files) | The licence header on the first line of each file, nothing else. `worker/tests/test_engine_fold_in.py` holds every file to the digest of the engine's file at the commit (`worker/tests/fixtures/mesh0-fold-in.json`), or, for a file fixed since (ADR-210 allows fixes only), to the digest under `fixes` in the same record, which names the task, the decision record and why: `geometry_kernel/handoff.py` (M20.16, ADR-229, a sharp cone's tip edge; M20.32, ADR-259, the order of the entities when a loose shell comes before a solid; M20.37, ADR-267, a size agrees within what moving the entity's boundary by the centre's tolerance makes, for the round-off of the two OpenCASCADE builds on very small edges and faces; M20.45, ADR-281, a degenerated edge longer than the round-off, which closes a gap the STEP reader found in a face's boundary, is measured by its curve on the face, as Gmsh measures it; M20.57, ADR-316, each entity of the kernel is paired with the tag of its place in the order Gmsh's reader binds entities, which differs from the kernel's where loose pieces of two kinds come one among the other, and every pair is also proved by its links, the entities that bound it), `geometry_kernel/check.py` (M22.38, ADR-423, the self-intersection check also gives each place it found: the faces and edges that touch or cross there, and a point), `geometry_kernel/features.py` (M24.41, ADR-420, a blind hole that closes in a point, a drill's tip or a ball end, is found as a hole, also with its wall in two halves), `worker/geometry_worker.py` (M20.34, ADR-264, the geometry job makes no display mesh and writes no `tess.m0b` when its input says `"display": false`; absent or true, the job as it was) |
| `worker/tests/mesh0/` | `services/mesher/tests/` (46 of its 61 Python files, with `fixtures/`), its sample parts `services/mesher/samples/` (as `samples/`), and the audit's deck and mesh checks `tests/agentic/oracles/` (as `oracles/`, without their own tests) | The licence header; the paths (below); one block at the end of `conftest.py` |
| `verification/corpus/` | `tests/corpus/` (51 parts in tiers A to J, 66 files, the manifest and its schema, the generator, the mass properties and the exact locator, the corpus's own tests) | The licence header on the scripts; the paths (below). Without `locate_with_harness.ts`, which needs the engine's browser test harness |
| `docs/prep/` | `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/qa-audit/WAVE_A_RESULTS.md` to `WAVE_D_RESULTS.md` | The engine's pricing and business plans (its rates, its payment provider, its revenue and its open questions on them) were cut from `ARCHITECTURE.md` and `DECISIONS.md`, and each now opens with a note that its statements about a proprietary licence or launch are superseded by ADR-213. The `WAVE_*_RESULTS.md` files are unchanged. Their links to the engine's own files and pictures point into the engine's repository |

## What was left out, and why

ADR-210 reading 5: whole files of the engine's web service, job store, accounts and pricing are left out; a file the engine's workers or kernel import comes whole, its unused classes included.

- `config.py` (the service's settings, pricing constants among them), `jobs.py` (the service's job manager), `main.py` and `routers/` (the web service), `pricing.py`, `store.py` (the project and job store). Nothing that came in imports them: a test holds it.
- `models.py` came whole although it also holds the service's shapes of accounts, ledger entries and job records: the workers import it. Nothing in this repository uses those classes.
- The engine's `.inp` writer (`worker/inp_writer.py`, `export_worker.py`) came with its workers, since the mesh worker imports it. It stays an independent check in the engine's tests; it is never on the path to a run (SPEC 4.9).
- Its browser engine (`apps/web/src/engine`, gmsh and OpenCASCADE as WebAssembly), its web app, its agentic test harness and suites, its pilot scripts and its service's Dockerfile are not carried. Meshing runs on the server only.
- The 62 pilot models are not in the engine's repository either: its script fetches them at pinned commits and hashes. M20.1b brings the fetch list; the models are fetched at run time and never committed (ADR-210 reading 3).
- Fifteen test files of the engine import its job manager, its settings or its web service at their top, so none of their tests can run without it; they were left out: `test_api.py` (2 tests), `test_diagnostics.py` (2), `test_m1_pr04_iges.py` (11), `test_m2_pr18_project_display.py` (4), `test_m3_pr24_cad_names.py` (6), `test_m4_blossom_guard.py` (4), `test_operations.py` (5), `test_pilot_p2_high_order.py` (14), `test_pilot_p3_part_cap.py` (16), `test_pilot_part_cap_precheck.py` (9), `test_remap.py` (6), `test_wc4_wrap.py` (17), `test_wc7_crash_containment.py` (9), `test_wd4_mixed.py` (10), `test_wd7_carried.py` (18). A test of a file that came in which imports one of those inside its body is skipped with that reason, and so are ten tests that start the web service in a child process, read its files, the engine's web app, its pilot scripts or its requirements files, and the tests of two module fixtures that start the web service (the block ClearFEA added at the end of `conftest.py`, which names each).

**The engine's tests here.** In the engine's own repository, with its web service, its tests gave 997 passed and 26 skipped at the commit (this session, Python 3.12, no CalculiX on the host). Here, 869 tests are collected: 740 pass and 129 are skipped, none fails: 113 need the web service or the job manager, 11 need CalculiX on the host (they run where `ccx` is on the path), and 5 need the web app, the pilot or the requirements files. Many of the 113 (the sliver repair, the block decomposition and the hex assemblies, mostly) run their meshes through the web service as the engine's way of starting a job; the adapter's tests (M20.2a, M20.4b, M20.9b, M20.8c) are where those meshes are tested again through ClearFEA's own jobs.

**What the job manager did that the adapter must do.** `jobs.py` is more than a queue: it relaunches a mesh worker once with simple recombination when it dies on a signal inside Blossom recombination; it relaunches a worker that dies or overruns its budget inside a stage that announces a fallback, at most three times and never the same fallback twice; it gives an instanced import more time per distinct body (up to two hours); it turns the worker's exit codes and failures into plain messages, with offers of a wrap or a shell mesh; and it keeps paths out of what it shows. The adapter (M20.2a, M20.4b) decides which of these ClearFEA keeps; since M20.9b (ADR-236) it keeps one relaunch: a crash or a 300 s overrun inside the repair's re-mesh with a finer size (stage `repair_remesh`) runs the job again with that stage's fallback `without_local_remesh`, which the allow-list takes as the only `stage_fallbacks` entry; the left-out tests above are where the engine tested them, and can come back as the adapter's tests.

## Where the files came from (ADR-210 reading 3)

- The corpus is written by the engine's own generator from closed-form constructions. `cd verification/corpus && uv run --project ../../worker --locked python generate_corpus.py --check` writes every file again in a temporary folder and compares it with the committed file's SHA-256: at the fold-in, in this repository's environment, "51 geometries, 67 files reproduce byte for byte". Every tier comes in; none came from elsewhere.
- The sample parts were written by the engine's `samples/make_samples.py`; written again here, each is the same model, differing only in the STEP header's time stamp and, for two of them, a product counter in the header.

## The changes to paths

The engine's tests found their files from the layout of the engine's repository. Each rule below was applied to every test file, to the oracles and to the corpus's scripts, and nothing else of their text was changed but the last row:

| Engine | Here |
| --- | --- |
| `Path(__file__).resolve().parents[1]` (the service folder), as `ROOT`, `MESHER` or a `cwd` | `parents[2]`, which is `worker/` |
| `ROOT.parents[1]` (the repository) | `ROOT.parent` |
| `tests/corpus` | `verification/corpus` |
| `ROOT / "samples"`, `ROOT / "tests" / "fixtures"` and the test folder put on `sys.path` | under `ROOT / "tests" / "mesh0"` |
| `tests.agentic.oracles` | `tests.mesh0.oracles` |
| `services/mesher` in the corpus's scripts | `worker` |
| The corpus test compares its locators with the browser harness's when Node is installed | only when `locate_with_harness.ts` is present, which it is not here |
| `test_wc1_repair_foundation.py` pins `worker/quality.py` by its SHA-256 | the digest of the file without ClearFEA's licence header line (the one change that is not a path) |

## How it is run

`make corpus` (no Docker; Gmsh's system libraries on the host): the engine's tests, the corpus's own tests, then every corpus file through the engine's geometry and mesh jobs as child processes, the engine alone, with its default settings, written to `results.md` and `results.json` (`verification/harness/corpus.py`). The engine's tests take far longer than the five minutes of the fast tier, so they are not part of `make test`. M20.1b adds the corpus tier to the phase-end run, with the pilot models and the baseline.
