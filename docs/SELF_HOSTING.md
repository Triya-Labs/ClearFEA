# Self-hosting ClearFEA

Self-hosting means one organisation running the workbench for its own people, on its own accounts (SPEC 17.11). It is free, complete for that purpose, and supported by the community only (GitHub issues and pull requests); there is no paid support. This page says what self-hosting covers and what it does not, and then how to run ClearFEA on one machine with the one command the project uses for development. How to use the app once it runs is in the [user guide](USER_GUIDE.md).

## What self-hosting covers

A self-hosted server runs on your own Cloudflare account (a Worker, a D1 database, an R2 bucket, and Cloudflare Access if you want a gate in front), on your own domain, with one or more solver hosts of your own running the compute manager. [DEPLOYMENT.md](DEPLOYMENT.md) is the guide to setting it up, and [ADMIN_GUIDE.md](ADMIN_GUIDE.md) to running it. You deploy from your own copy of this repository with its **Deploy your own** workflow, started by hand with your own domain, Worker name and secrets; this repository itself deploys nothing and holds no deployment secrets (SPEC 17.12).

It includes:

- every analysis, the whole preparation and meshing engine, the examples and verification cases, and reports;
- usage metering in seconds of solver time, with the Usage page;
- Google and GitHub sign-in (either or both) with the allowlist your admin keeps;
- the admin dashboard.

It does not include what only a public service for strangers needs: open sign-up and waitlists, quotas, scheduling across a fleet, machines started on demand, a public website and library. A self-hoster who wants such rules can write them against the extension seam (`apps/api/src/extensions.ts`, SPEC 17.14), which is public for exactly that reason; with nothing plugged in, its open defaults are what this page and the guides describe.

**Where your data lives.** On a self-hosted server your data lives in your own Cloudflare account and on your own solver hosts: "your own accounts", not "inside your own building". A fully offline, in-house installation is a possible later, community-led effort and is not promised.

**Local mode is for development and evaluation.** The rest of this page runs everything on one machine with `make dev`. It has seeded test accounts with published passwords and must not be exposed to a network (see [Security](#security)).

**Licences.** CalculiX (ccx) is GPL-2.0-only and runs as a separate program; Gmsh is GPL-2.0-or-later; OpenCASCADE is LGPL-2.1. The worker image ships them, and an image you pass on to others must offer their source too. PaStiX with SPOOLES is the default solver build. See also [Licence](#licence).

## Running it on one machine

**Status:** everything below runs on localhost for one person at a time, for development and evaluation. It has no real sign-in (see [Security](#security)), so do not open it to a network.

### What was checked where

| Platform | Status |
| --- | --- |
| Linux with Docker Engine (Ubuntu 24.04, x86-64) | Checked: the project is developed and tested this way, and every milestone's verification and browser tests pass on it. |
| Windows 10/11 with Docker Desktop and WSL 2 | Runs: the maintainer installed and ran it on his Windows laptop on 2026-10-19 (PLAN task M9.2), after some trouble setting up WSL and Docker. The steps below were not confirmed one by one; expect to need some familiarity with WSL and Docker. |
| macOS with Docker Desktop | Not checked. The worker image is built for x86-64; on Apple silicon it would run under emulation, slowly if at all. |

Where a step below is marked *not checked*, it has not been run by the project. Please report what you find.

### What the machine needs

- **Memory: 16 GB.** The model size limits are set for a 16 GB machine (see [Model size](#model-size-limits)). An 8 GB machine starts and solves small models, but a large mesh can be stopped for lack of memory.
- **Processor:** any x86-64 processor from the last ten years. The solver uses one core per run; the worker container is allowed two.
- **Disk:** about 10 GB free: the worker image is about 2.1 GB, the build needs room for its layers, and Node and Python dependencies take about 1 GB. Results take more as you run models: a run of a 100,000-element mesh stores tens to hundreds of megabytes.
- **Software:**
  - [Docker](https://docs.docker.com/get-docker/), with the daemon running: Docker Engine on Linux, Docker Desktop on Windows.
  - [Node.js](https://nodejs.org/) 22 or newer, with [pnpm](https://pnpm.io/installation) (the version is pinned in `package.json`; `corepack enable` picks it).
  - [uv](https://docs.astral.sh/uv/getting-started/installation/), which installs Python 3.12 for the helper scripts by itself.
  - `git`, `make`, `bash` and `curl`.
- **Network:** only for the first install and the first build of the worker image, which downloads Ubuntu packages, Python packages and the solver sources. After that everything runs offline.

### Install and start

```
git clone https://github.com/Triya-Labs/ClearFEA.git
cd ClearFEA
make install
make dev
```

`make install` installs the TypeScript and Python dependencies from the lockfiles. `make dev` starts three things in one terminal and stops all three on Ctrl-C:

| Part | Where | What it does |
| --- | --- | --- |
| API | http://localhost:8787 | The Cloudflare Worker API under `wrangler dev`, with its database and file store kept on disk |
| Web app | http://localhost:5173 | The browser app (Vite), which forwards `/api` to the API |
| Worker | Docker container `clearfea-worker` | Imports STEP files, meshes with Gmsh, solves with CalculiX and writes reports |

The first `make dev` builds the worker image, including CalculiX with the PaStiX solver from pinned sources. That takes a while: about 8 minutes on the project's 4-core development machine with a fast connection, longer on a laptop. Later starts reuse the image and are ready in under a minute. When everything answers, the terminal prints:

```
[dev] Ready: open http://localhost:5173 (API on http://localhost:8787).
```

Open http://localhost:5173/app and sign in as `alice` with password `alice-local` (a second account, `bob` / `bob-local`, is there to check that users cannot see each other's work). Each account's meshes and runs count solver time, in seconds, on its Usage page.

To stop, press Ctrl-C in the terminal. Your projects, runs and files stay on disk for the next `make dev`.

#### Linux

Install Docker Engine from Docker's own instructions for your distribution and start it (`sudo systemctl start docker`). Add yourself to the `docker` group, or `make dev` cannot reach the daemon without `sudo`. On Linux the worker container shares the host's network so that it can reach the API on 127.0.0.1 (ADR-016); nothing is opened to other machines.

The helper scripts that write the tutorial model and the test models use Gmsh on the host, which needs the system's OpenGL libraries even without a screen. On Ubuntu: `sudo apt-get install libglu1-mesa libxcursor1 libxinerama1 libxft2`.

#### Windows (runs; steps not confirmed one by one)

1. Install [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/) with the WSL 2 back end, and a Linux distribution in WSL (Ubuntu 24.04).
2. In Docker Desktop, under Settings, Resources, WSL integration, turn on your distribution.
3. Give WSL enough memory. By default WSL 2 may use half of the machine's memory, so on a 16 GB laptop the solver gets about 8 GB. To give it more, create `%UserProfile%\.wslconfig` with:

   ```
   [wsl2]
   memory=13GB
   ```

   and run `wsl --shutdown` from PowerShell before starting again. Leave a few gigabytes for Windows and the browser.
4. Open the Ubuntu terminal and do everything from there: install Node, pnpm, uv, git and make inside WSL, clone the repository into the WSL file system (for example `~/ClearFEA`, not `/mnt/c/...`, which is much slower), then `make install` and `make dev`.
5. Open http://localhost:5173/app in your Windows browser.

`make dev` sees that Docker Desktop is in use and lets the worker reach the API through `host.docker.internal`.

#### Behind a company proxy

If your network inspects HTTPS traffic with its own certificate authority, the worker image build cannot download packages until it trusts that certificate. Pass the CA bundle as a file:

```
make dev BUILD_CA=/path/to/company-ca-bundle.crt
```

The certificate is handed to the build as a BuildKit secret and never copied into the image (ADR-012).

### Usage

Every mesh and run is metered in whole seconds of solver time and listed on the Usage page (**Usage** in the status bar, or the meter in the title bar), with a CSV download. Nothing is refused for the time used: there is no balance and no switch to set (ADR-169; the `SELF_HOSTED` variable of ADR-084 is gone). The size limits, the stop limit on each run, storage accounting and the free checks before a run work as everywhere.

`apps/api/.dev.vars` also holds the worker token and the secret that signs sign-in cookies. Both start with example values; for a machine you share with others, change `SESSION_SECRET` to a long random string (this signs everyone out) and change `WORKER_TOKEN` (`make dev` passes it to the worker for you).

### Model size limits

A run is accepted by the degrees of freedom of its model and what they need with the equation solver and the analysis, not by its element count (ADR-398). Its estimated memory, with a margin, must fit the solver slot it runs in, 17 GB where no solver host reports another, and its estimated time the standard lane, 5 minutes unless you change it. Whatever the machine holds, no run is accepted past the memory of the largest model its solver's estimate was measured on. A run over either is refused before it starts, with how large a model like it may be and what to change. For a solid block of 10-node tetrahedra in a 17 GB slot, by memory alone, in degrees of freedom and about the elements such a block has:

| Solver | Linear static | Steady-state thermal |
| --- | --- | --- |
| PaStiX (default) | 650,000 (150,000) | 880,000 (620,000) |
| SPOOLES | 740,000 (170,000) | 240,000 (170,000) |
| Iterative Cholesky and iterative scaling | 1,900,000 (460,000) | 640,000 (460,000) |
| SPOOLES, modal analysis (the only solver for modal) | 620,000 (140,000) | |

In the standard lane's default 5 minutes several of these are smaller; the known limitations page (`docs/LIMITATIONS.md`, section 4) gives them.

The iterative solvers take the largest models and need the least memory, but they stop at a fixed tolerance and were up to about 0.5 percent off on the verification cases, where PaStiX and SPOOLES are within 0.1 percent; the app says so wherever one is picked. The figures come from `packages/spec/estimator.json`, which the app reads, so they change only with a new benchmark.

The machine sizes under Simulation control (small 8 GiB, medium 16 GiB, large 32 GiB, xlarge 64 GiB) are simulated on your machine (ADR-082): the worker holds the solver to the size's cores and stops it past 85 percent of the size's memory. A size larger than your machine is not really larger: your machine's memory is the ceiling, and a run that goes past it is stopped and reported as out of memory. On a 16 GB machine, use the size the app recommends (small or medium) and a model within the limits above.

How long a run takes depends on the mesh. As a guide from the benchmark on the development machine: PaStiX solves a 97,000-element second-order mesh in about 3 minutes and needs about 7 GB; the estimate under Simulation control gives the expected time and peak memory for your mesh before you run.

### Where your data lives

| What | Where |
| --- | --- |
| Database (users, projects, simulations, runs, the ledger of solver time) and files (STEP files, meshes, solver input and output, results, reports) | `apps/api/.wrangler/state/`, the local D1 database and R2 store of `wrangler dev` |
| Settings and secrets | `apps/api/.dev.vars` |
| Storage settings (storage per user, raw-output retention and its notice) | rows of the `settings` table in the database |

Back up by stopping `make dev` and copying `apps/api/.wrangler/state/` (and `.dev.vars`). Restore by putting the copy back. A deployed server backs its database up by itself every night ([DEPLOYMENT.md](DEPLOYMENT.md) section 7.8). To start again with nothing, stop `make dev` and delete `apps/api/.wrangler/state/`; the next `make dev` creates an empty database and the two test users.

Raw solver output (`.frd`, `.dat`) of a run that is not pinned is removed 14 days after the run; everything you need to look at and report a run is kept. `make dev` runs this clean-up at start and every hour (ADR-086). To keep raw output longer, pin the run in its panel, or change the retention:

```
pnpm --filter @clearfea/api exec wrangler d1 execute DB --local \
  --command "UPDATE settings SET value = 365 WHERE name = 'raw_output_retention_days'"
```

### Updating

```
git pull
make install
make dev
```

`make dev` applies new database migrations at start and rebuilds the worker image when its sources changed. Runs you made before keep their frozen setup, mesh, solver input, versions and cost; a new version of the solver or mesher shows up in new runs' records only.

### Security

The local mode has no real sign-in. The two accounts and their passwords are published in this repository, and `make dev` resets them on every start. The API and web app listen on localhost only, and the worker reaches the API with a shared token. So:

- Use it on your own machine. Do not forward its ports or put it behind a public address.
- Anyone who can use your computer's account can open your work.

For a server other people reach, deploy it as [DEPLOYMENT.md](DEPLOYMENT.md) says: it signs in with Google, GitHub or both (a button for each provider whose client is set, DEPLOYMENT.md sections 2.3 and 2.4) and the allowlist your admin keeps, and the password sign-in is refused. GitHub sign-in uses the account's verified primary address only, and one address is one account whichever provider signs it in.

### Licence

ClearFEA is under the GNU Affero General Public License v3.0 or later. You may run, change and share it. If you change it and let other people use your changed version over a network, the AGPL asks you to offer them its source. CalculiX, Gmsh and OpenCASCADE, which the worker image includes, come with their own licences.

### When something goes wrong

| What you see | What to do |
| --- | --- |
| `Dependencies are not installed. Run 'make install' first.` | Run `make install`. |
| `Cannot reach the Docker daemon.` | Start Docker Desktop, or on Linux the Docker service, then `make dev` again. |
| `Port 8787 is already in use` (or 5173) | An earlier `make dev` is still running. Stop it with Ctrl-C in its terminal, or end the process using the port. |
| The worker image build fails while downloading, with a certificate error | You are behind a proxy that inspects HTTPS. See [Behind a company proxy](#behind-a-company-proxy). |
| `toomanyrequests` from Docker while building | The build pulls its base image through `mirror.gcr.io`, which needs no account; try again later, or sign in to Docker Hub with `docker login`. |
| An upload stays at "Importing" | The worker is not running or cannot reach the API. Look for `[worker]` lines in the `make dev` terminal. |
| A run fails as out of memory | The mesh needed more memory than the machine size, or than your machine has. Use a coarser mesh, 4-node elements, or the recommended size; on Windows, give WSL more memory. |
| A run is refused before it starts | Simulation control lists why, in plain words: something missing in the setup or a mesh over the solver's limit. Nothing is refused for the solver time used. |

The `make dev` terminal prefixes every line with `[api]`, `[web]` or `[worker]`, which is the first place to look. When you report a problem, include those lines, and for a failed run its solver log, which its run panel lets you download.
