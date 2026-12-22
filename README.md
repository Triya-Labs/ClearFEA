# ClearFEA

An open-source finite element analysis workbench on CalculiX, in the browser.

ClearFEA is an open-source (AGPL v3) FEA workbench on CalculiX, with Code_Aster to follow, built in public by one maintainer as a long-term project of Triya Labs. This repository is the whole workbench: the browser application, the preparation and meshing engine, the solver pipeline, the verification suite and an API that one organisation can run on its own server. An engineer uploads a STEP file, prepares and meshes it, sets up a structural or thermal analysis, runs it, reads the results and takes away a report a reviewer can read.

**Status: prototype, being rebuilt for launch.** The prototype (milestones M0 to M17) works end to end and runs on your own machine ([self-hosting](docs/SELF_HOSTING.md)). The launch scope is set by [docs/SPEC.md](docs/SPEC.md), version 3.0; what of it exists today is listed, row by row, in [docs/SPEC-STATUS.md](docs/SPEC-STATUS.md), and the work in hand is in [docs/PROGRESS.md](docs/PROGRESS.md). It is not yet ready for production work.

## What works today

- Linear static, modal, steady-state thermal and thermal stress analysis on second-order tetrahedra
- STEP solids, single part or multi-body with auto-detected bonded interfaces that you review
- Fixed, displacement, frictionless and elastic supports; pressure, force, remote force and moment, hydrostatic pressure, gravity, rotation and uniform temperature change; five thermal conditions; local Cartesian coordinate systems
- Meshing with a global size and local sizes on faces, edges and bodies, shown before you run, with a size and time estimate
- Per-field units with a project default
- Results with a reaction balance check, principal stresses, components in a local or cylindrical system, probes, cut planes, iso-surfaces, animation, saved views and CSV/VTK export
- A structured report in PDF and Word
- The exact solver input and log for every run, downloadable, so any run can be reproduced on your own CalculiX install
- A verification suite of 30 cases run through the whole path from STEP file to result ([docs/VERIFICATION.md](docs/VERIFICATION.md), [docs/VERIFICATION_RESULTS.md](docs/VERIFICATION_RESULTS.md))

## What the launch adds

Specified in [docs/SPEC.md](docs/SPEC.md) and planned in [docs/PLAN.md](docs/PLAN.md); none of it is built yet.

- Geometry preparation and meshing by the mesh0 engine, folded into the worker: healing with visible options, defeaturing, virtual topology, a full set of sizing controls, swept hexahedra with tetrahedra as the fallback per body, a quality report and automatic sliver repair
- Four workspaces (Prepare, Model, Solve, Results), each with its own ribbon, a command search and a start page
- Ready-to-open examples and the verification cases themselves on the start page: anyone can open them read-only, and a signed-in user can copy and run them to check ClearFEA against the reference
- Cylindrical support, bearing load, line load, pressure by formula, load-case combinations, path and XY plots
- Stress linearisation to ASME VIII-2 and EN 13445, as numbers and ratios

After launch the order is: a first nonlinear slice (contact, plasticity, large deflection), a nozzle template, the rest of nonlinear, the remaining templates, Code_Aster for shells and beams, then platform features (SPEC section 20.3).

## What it does not do

No fluids, no dynamics beyond natural frequencies, no fatigue, no native CAD formats, no geometry editing, and no compliance verdicts. The list per phase is in SPEC section 1.5.

## Principles

- **Open, always.** The whole workbench is AGPL v3. One organisation can run it on its own accounts and hardware, free, with every analysis, the engine, the report and the verification suite.
- **Clear results.** Solver input, logs, versions and verification errors are all visible. Every verification case can be opened, copied and rerun.
- **Usage in plain sight.** There is no money in the workbench. It measures the solver time each job used and shows it to the user who used it.
- **Private means private.** A project is visible to its owner only.
- **A tool, not a verdict.** ClearFEA is a general-purpose analysis tool. It does not certify designs or check code compliance. Engineering decisions remain with a qualified engineer.

## Hosted service

The hosted ClearFEA at clearfea.com runs this code together with a private operations layer: sign-up, quotas, the compute fleet and the website around the workbench. That layer plugs in through a small extension seam, which is public, documented and tested (SPEC section 17.14), and is specified elsewhere. Everything in this repository works without it.

## Documentation

| Document | Purpose |
| --- | --- |
| [docs/SPEC.md](docs/SPEC.md) | The specification of the workbench: what is wanted |
| [docs/SPEC-STATUS.md](docs/SPEC-STATUS.md) | The map from the specification to the code: what exists |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System design as built |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Decisions and their records (ADRs) |
| [docs/PLAN.md](docs/PLAN.md) | Milestones, tasks and exit tests |
| [docs/PROGRESS.md](docs/PROGRESS.md) | Current status and session log |
| [docs/USER_GUIDE.md](docs/USER_GUIDE.md) | User guide: every tool and setting, with pictures and a tutorial. The workbench serves it as a documentation page at `/app/docs` |
| [docs/LIMITATIONS.md](docs/LIMITATIONS.md) | Known limitations: where a result can be wrong without anything failing, what ClearFEA does not analyse, and the geometry it cannot yet import or mesh |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Roadmap: what comes after the launch scope, in order, with the state of each line and the planned commands |
| [CHANGELOG.md](CHANGELOG.md) | What changed for users, release by release |
| [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md) | Running ClearFEA on your own machine |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md), [docs/ADMIN_GUIDE.md](docs/ADMIN_GUIDE.md) | Setting up and running a server; both still describe the prototype's closed beta |
| [docs/VERIFICATION.md](docs/VERIFICATION.md) | Benchmark cases and test tiers |
| [CONTRIBUTING.md](CONTRIBUTING.md) | How to contribute, the contributor licence agreement ([docs/CLA.md](docs/CLA.md)) |
| [SECURITY.md](SECURITY.md) | How to report a vulnerability privately |
| [CLAUDE.md](CLAUDE.md) | Working instructions for Claude Code sessions |

## Running it

Requirements: Docker (with the daemon running), Node.js 22 with pnpm, and `uv` (which provides Python 3.12).

```
make install   # TypeScript and Python dependencies
make dev       # API on :8787, web app on http://localhost:5173, worker in Docker; Ctrl-C stops all
make test      # fast test tier: generated-code check, unit tests, type checks, lint
```

Open http://localhost:5173/app and sign in as a local test user: `alice` / `alice-local` or `bob` / `bob-local`. The [user guide](docs/USER_GUIDE.md) walks through a first model; [self-hosting](docs/SELF_HOSTING.md) covers machine requirements, Windows and backups. The first `make dev` builds the worker image, which takes a few minutes. Behind a TLS-intercepting proxy, pass its CA bundle: `make dev BUILD_CA=/path/to/ca-bundle.crt`.

## Licence

GNU Affero General Public License v3.0. See [LICENSE](LICENSE).

ClearFEA builds on [CalculiX](https://www.calculix.de/), [Gmsh](https://gmsh.info/) and [OpenCASCADE](https://dev.opencascade.org/), each under its own licence.
