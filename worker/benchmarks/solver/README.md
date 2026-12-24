# Solver benchmark (M2.11) and job-step benchmark (M2.12, ADR-063)

Wall time and peak memory of CalculiX's equation solvers on one part, meshed from about 100,000 elements to the finest mesh ClearFEA makes. Decision and reasoning: ADR-048 in `docs/DECISIONS.md`. The run estimator and the element limits per solver are fitted from `steps.json` (`steps.py`, `fit.py`; ADR-049, ADR-063); `results.json` is M2.11's record of the packaged build and the hand-built PaStiX.

## Job steps per solver (ADR-063)

```
export PATH=<dir with the worker image's ccx>:$PATH    # built by worker/ccx/build.sh
cd worker && uv run python benchmarks/solver/steps.py --out DIR --solver pastix 3000:2 25000:1 ...
uv run python benchmarks/solver/fit.py                  # rewrites packages/spec/estimator.json
```

`steps.json` holds the solve job's steps for `pastix`, `spooles`, `iterative_cholesky` and `iterative_scaling`, measured since M12.6 on the solver VPS in the solve lane's container (the worker image's build, the worker's solver environment with one thread; ADR-132), up to 500,000 elements (PaStiX 4-node to 1.1 million). `fit.py` writes a memory and time law per solver and each solver's `maxElements` per element order for the 17 GiB solve lane, by ADR-063 item 5's rule. The sandbox rows ADR-063 was fitted on are in git history. Run the larger meshes one solver at a time: the largest SPOOLES mesh takes 40 minutes. Since M6.3 it also holds SPOOLES modal rows (`--analysis modal --modes N`), each mesh at 1 and 100 modes, which `fit.py` turns into the modal model and limits (ADR-072; `estimator.md`).

```
cd worker && uv run python benchmarks/solver/bench.py --out /tmp/bench [--targets 100000 250000]
    [--solvers SPOOLES "ITERATIVE CHOLESKY" "ITERATIVE SCALING"] [--threads 4]
    [--ccx /path/to/ccx --build NAME] [--memory-limit-gb 12.9] [--time-limit-s 7200]
```

Needs `ccx` and Gmsh's system libraries on the host, like the spikes. The worker's own mesher and deck generator make every mesh and deck; only the `SOLVER=` on the `*STATIC` line differs between solvers.

## Hexahedral and mixed meshes (M20.50, ADR-292)

```
make worker-image                                                # the image clearfea-worker
cd worker && docker run --rm --memory 14g --memory-swap 14g -v DIR:/out -v $PWD/benchmarks/solver:/bench:ro \
    --entrypoint python clearfea-worker /bench/hexsteps.py --out /out --results /out/hexsteps.json \
    --solver pastix block-hex:3 block-tet:3 split:3 shaft-hex:3 ...
cp DIR/hexsteps.json benchmarks/solver/ && uv run python benchmarks/solver/fit.py
```

`hexsteps.py` meshes a block (the M2.11 block's size), the same block cut in two and bonded with one half swept, and a round shaft through the mesh job's own path (`prep.meshing.mesh_preparation`) at a size in millimetres, swept into 20-node hexahedra (`-hex`), meshed with tetrahedra (`-tet`) or mixed (`split`), and solves each with the solve job's steps in a fresh process, as `steps.py` does; `--analysis modal --modes N` makes a modal row. A row that runs out of the container's memory is kept with `out_of_memory`, one that crashes the solver with `crashed`. `fit.py` reads the rows into each model's `hexahedralNodes`: what one node of a hexahedral body counts as in tetrahedral nodes, for memory against the model's law and for time against the block's tetrahedral rows timed on the same machine, the largest among the rows that need a quarter of the memory of a ten-node mesh at the limit or more. Run the worker image: the `ccx` must be its build. The committed rows were measured in a session's container (4 processors, 14 GiB given to the container), whose tetrahedral rows matched the solver VPS's memory law within 5 percent; M23.3 measures them again on the host.

## The host benchmark's rows (M23.4b, ADR-377)

`host/<benchmark>/` holds a host benchmark's seven files (`verification/harness/benchmark.py`, M23.4a) as the run wrote them, with `host.md`, the host and slot table they were measured on. Its rows of `steps.json`, `hexsteps.json` and `mesh.json` are also added to those files here, after the container's rows, unchanged: each names its benchmark (`benchmark`), its slot class and its date. Since M23.3a (ADR-379) `fit.py` fits the time laws on the rows of one of them, `TIME_BENCHMARK`, with its thread pairs (`threads.json`), and the memory laws and limits on the container rows still (`estimator.md`, "The host's time laws"); `check.py` holds the rows of `TIME_BENCHMARK` to the margin. `worker/tests/test_host_benchmark_rows.py` holds the folder to the hashes the run printed and the joined rows to the run's. To add a run: copy its files into `host/<its id>/` unchanged, write its `host.md`, append its rows of the three files and add its hashes to the test's `COMMITTED`; `fit.py --check` must not change until `TIME_BENCHMARK` (in `fit.py` and `check.py`) names it, when `fit.py` writes the refit. `docs/VERIFICATION.md` ("The host's rows") reads them against the committed laws.

## The engine's mesh job (M23.3b, ADR-381)

```
cd worker && uv run python benchmarks/solver/meshjob.py --out DIR 3.0:2 1.5:1 4.6-hex:2 ...
uv run python benchmarks/solver/fit.py                  # also fits estimator.json's meshJob
```

`meshjob.py` meshes the block through the mesh job's own path (the engine's mesh worker and ClearFEA's two children, `prep.meshing.mesh_preparation`) at a size in millimetres and an element order (`-hex` sweeps it into 20-node hexahedra), each in a fresh process, and adds a row keyed `engine` to `mesh.json` with the job's peak memory: its own process's and its largest child's. `fit.py` fits the mesh job's memory on these rows and its time on the host benchmark's mesh rows (`estimator.md`, "The engine's mesh job"). `mesh.py` below measures the mesher of before the engine and is kept for its rows.

## Mesh sizes on the corpus and on outside parts (M20.11, ADR-242; M24.39, ADR-412)

```
cd worker && uv run python benchmarks/solver/sizes.py [--only A01 H03 ...] [--also FILE ...] [--orders 1 2] [--fineness 1 3 5 7 9] [--limit 300]
uv run python benchmarks/solver/sizes.py --join SHARD ... --out benchmarks/solver/sizes.json
uv run python benchmarks/solver/fit.py                  # also fits estimator.json's meshSize
```

`sizes.py` meshes every STEP file of `verification/corpus` (tiers D, F and I and the second versions of E left out), and every file named with `--also`, through the mesh job's own path at each fineness, with tetrahedra at both orders and, where a body is one-to-one sweepable, with the Automatic method at order 2. `sizes.json` holds each part once (`parts`: its bodies' volumes and sweep classes, and each face's area, perimeter, radius or bend, and narrowest gap, as an import writes them) and one row per mesh (`runs`: the counts, the sizes the fineness gives, each body's element and count, and whether the mesh job left the body's narrow gaps out). A mesh the engine refuses as too large, or that runs past `--limit` seconds, is left out. `fit.py` fits the estimate card's element and node range from it (`estimator.md`, "The mesh-size model").

The outside files are those of `verification/external` (`cd verification && uv run --project ../worker --locked python -m external` fetches them; none is committed): NIST's test models of machined parts and parts of the MFCAD set. The committed file was measured in shards side by side and joined with `--join`. The corpus rows are those of 2026-12-12 with the parts' gaps and bends read by an import of 2026-12-24; 99 of them, on nine parts, were measured again that day and came out the same to the element and the node.

## On the solver VPS (M12.6)

`infra/vps/benchmark.sh` runs the job-step benchmark, `mesh.py` and PaStiX's thread scaling on the solver VPS, each case in its own container from the image the compute manager runs, pinned to the lane's CPUs and held to its memory as the manager's job containers are (the lane settings in `/etc/clearfea/manager.env`). How to start it is in `docs/DEPLOYMENT.md` section 4.3; it takes about 12 to 15 hours and goes on after a stop where it left off. Its `results` folder holds `steps.json` (rows for this folder's `steps.json`), `mesh.json`, `threads.json` (rows in the format of `results.json`) and `host.txt`; the fit is then run on a development machine.

Since M12.6 a row also has `containerPeakMemoryBytes`, the container's peak (cgroup v2 `memory.peak`, page cache and the benchmark's own Python included), which is what a lane's memory limit holds, and the machine's `cpusAllowed`, the CPUs the container was pinned to.

`mesh.py` measures the light lane: the mesh job's `mesh_geometry` on the block at a target element count and order, in a fresh process, with its wall time and peak memory, up to the finest mesh the mesher makes (the 2,000,000 target, as in `bench.py`). On the VPS it runs on the light lane's CPU with the solve lane's memory as room, so a mesh that needs more than the light lane has shows how much it needs.

## The model

A steel block, 100 × 100 × 50 mm (E 200 GPa, ν 0.3), held on the x = 0 face and pressed with 10 MPa on the x = 100 mm face; second-order tetrahedra (C3D10). A stocky block is the hard case for a direct solver: its matrix fills in about as much as any part of that size. Slender parts of the same element count need less time and memory from SPOOLES; the iterative solvers care less about shape.

Mesh sizes are picked so the element count lands near each target. The "2,000,000" target is the finest mesh the mesher accepts (its pre-mesh estimate is at the 2 million cap), which on this block is 1,520,649 elements.

## `results.json`

One row per mesh, solver, build and thread count, in SI units:

| Field | Meaning |
| --- | --- |
| `targetElements`, `elements`, `nodes`, `dof` | the target, and the mesh actually solved (`dof` = 3 × nodes) |
| `meshSizeMetres`, `meshSeconds` | global mesh size; Gmsh's wall time (null when the mesh was reused from an earlier run of the script) |
| `solver`, `build`, `ccxVersion`, `threads` | `SOLVER=` value, the CalculiX build, its version, and `OMP_NUM_THREADS` |
| `status` | `ok`, `out_of_memory` (killed by the kernel), `memory_limit` or `time_limit` (stopped by the script), `failed` |
| `wallSeconds`, `cpuSeconds`, `ccxReportedSeconds`, `peakMemoryBytes` | the ccx process: wall time, user + system CPU, "Total CalculiX Time", peak resident memory (`ru_maxrss`) |
| `largestDisplacementMetres`, `largestVonMisesPascals` | from the `.frd` (nodal values) |
| `displacementDifferenceToSpooles`, `vonMisesDifferenceToSpooles` | relative difference to SPOOLES on the same mesh, where SPOOLES solved it |
| `machine` | cores, RAM, CPU model, kernel, control group memory limit |

Rows from before the stress check was added (250k to 1M elements, iterative) have no von Mises values.

## Threads

`--threads N` sets `OMP_NUM_THREADS` and `CCX_NPROC_EQUATION_SOLVER` to N. Runs use SPOOLES on one thread (ADR-048 item 3): ccx 2.21's multithreaded SPOOLES sometimes returns a wrong solution, so the 4-thread SPOOLES rows are kept only to show what threads would cost and save (2.1 times faster, 1.8 times the memory at 97,000 elements). The iterative solvers run on one thread either way. Single-thread rows cover SPOOLES from 25,000 to 145,000 elements; 145,471 elements took 8.8 GiB, close to the sandbox's limit.

## What was not measured, and why

- **PaStiX above 207,000 nodes.** The PaStiX build crashed (SIGSEGV) at 331,000 nodes; see PaStiX below.
- **SPOOLES above 207,000 nodes.** On one thread it solved 145,471 elements (207,025 nodes) in 8.8 GiB and was not tried higher. On 4 threads, at 331,000 nodes (235,000 elements) it passed the script's limit of 11.4 GiB (85 percent of the sandbox's 13.4 GiB control group) after 275 s and was stopped; an earlier attempt without that limit was killed by the kernel at 13.4 GiB. It was not tried on larger meshes.
- **Iterative scaling at the finest mesh.** It took 3,479 s at 945,000 elements, about 3.5 times iterative Cholesky, and would pass the 2-hour limit; it was not run.

## PaStiX

Rows with `build` `ccx-2.21-pastix4calculix` (PaStiX's default mixed precision: single-precision factorisation refined to double accuracy by GMRES) and `ccx-2.21-pastix4calculix-double` (`PASTIX_MIXED_PRECISION=0`). Its largest displacement and von Mises stress equal SPOOLES's on every mesh both solved.

| Elements | SPOOLES, 1 thread | PaStiX, 4 threads | PaStiX double, 4 threads |
| --- | --- | --- | --- |
| 24,989 | 42 s, 0.87 GiB | 21 s, 1.35 GiB | |
| 50,229 | 156 s, 2.16 GiB | 53 s, 3.06 GiB | 89 s, 5.24 GiB |
| 97,439 | 574 s, 5.32 GiB | 133 s, 6.73 GiB (1 thread: 111 s, 6.67 GiB) | over 11.4 GiB, stopped |
| 145,471 | 1,273 s, 8.84 GiB | 218 s, 11.05 GiB | |
| 235,197 | | crashed after 51 s at 4.6 GiB | |

So PaStiX is 4 to 6 times faster than single-threaded SPOOLES for about 1.25 times the memory; it does not solve larger meshes on the same memory. One thread was faster than four at 97,439 elements on this 4-core machine. The crash at 235,197 elements (331,105 nodes, 81.6 million matrix entries) is most likely 32-bit integer overflow: this build uses 32-bit integers, and CalculiX's own recipe for PaStiX (`Makefile_i8`) builds everything with 64-bit integers. That was not tried here (it needs 64-bit-integer SPOOLES, ARPACK, Scotch and BLAS too).

`make verify` (coarse tier) with this ccx as the worker image's `ccx` passed all 13 cases, 116 of 116 checks; the build's default solver is then PaStiX, run on one thread because the worker sets `CCX_NPROC_EQUATION_SOLVER=1`. Twenty repeat solves of the support-check decks on 4 threads matched single-threaded SPOOLES to about 1e-12, so PaStiX does not share threaded SPOOLES's wrong answers.

### How the PaStiX build was made

Since ADR-063 the worker image builds it with `worker/ccx/build.sh` (from Ubuntu's ccx source package, shared PaRSEC, Python 3.12, `worker/ccx/pastix4calculix.patch`); the steps below are M2.11's by-hand build, kept as the record of what was measured then.

Done by hand in the Claude Code sandbox (Ubuntu 24.04, gcc 13); not a script, and not in the worker image.

1. Packages: `gfortran libopenblas-dev liblapacke-dev libhwloc-dev libscotch-dev libspooles-dev libarpack2-dev pkg-config nvidia-cuda-toolkit g++-12`. The fork includes CUDA and PaRSEC headers unconditionally, so CUDA is needed to compile and link even without a GPU.
2. PaRSEC: `git clone https://bitbucket.org/mfaverge/parsec.git`, tag `pastix-6.0.2` (`b580d208`); `cmake -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=ON -DPARSEC_DIST_WITH_MPI=OFF -DPARSEC_GPU_WITH_CUDA=ON -DPARSEC_GPU_WITH_OPENCL=OFF -DPARSEC_WITH_DEVEL_HEADERS=ON -DSUPPORT_FORTRAN=OFF -DCMAKE_C_FLAGS=-fcommon`.
3. PaStiX4CalculiX: `git clone https://github.com/Dhondtguido/PaStiX4CalculiX` at `d6b493b`, then `git apply` the patch now at `worker/ccx/pastix4calculix.patch` minus its `import imp` change (then beside this file: drops `-march=native`, targets `sm_52` because CUDA 12 has no `sm_35`, accepts CMake's `Threads::Threads` target, and sends the code generator's warnings to stderr, where they no longer corrupt the generated Makefiles). Configure with `SCRIPT_OUT="-fcommon -O2" cmake -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DPASTIX_INT64=OFF -DPASTIX_WITH_PARSEC=ON -DPARSEC_DIR=<parsec> -DPASTIX_WITH_CUDA=ON -DCUDA_HOST_COMPILER=/usr/bin/gcc-12 -DPASTIX_WITH_MPI=OFF -DPASTIX_ORDERING_SCOTCH=ON -DPASTIX_WITH_FORTRAN=OFF -DBLA_VENDOR=OpenBLAS -DPYTHON_EXECUTABLE=/usr/bin/python3.11` (its generator uses Python's `imp`, gone in 3.12).
4. CalculiX 2.21 from `http://www.dhondt.de/ccx_2.21.src.tar.bz2`, built with CalculiX's `Makefile` plus `-fcommon -DPASTIX` and the PaStiX and PaRSEC include paths, `-fallow-argument-mismatch` for gfortran, and linked against the PaStiX static libraries, `-lparsec -lscotch -lscotcherrexit -lhwloc -llapacke -lopenblas -lcublas -lcudart -lcusparse -lstdc++`.

Then `bench.py --ccx <that ccx> --build ccx-2.21-pastix4calculix --solvers PASTIX --threads 4`; the SPOOLES comparison is taken from the single-threaded SPOOLES rows already in `results.json`.

## Accuracy of the iterative solvers

CalculiX stops both iterative solvers at a relative residual of 1e-4, fixed in its source (`preiter.c`, `eps=1.e-4`), with no keyword to tighten it. On the block, iterative Cholesky's largest displacement was 0.098 percent from SPOOLES's and iterative scaling's 0.002 percent. To see what that means for real setups, `make verify` (coarse tier) was run once with every deck naming each iterative solver (a local experiment, not committed; `ccx` had 4 threads for matrix set-up and stresses, which the iterative solvers do not use):

| Solver | Cases passing | Checks that failed |
| --- | --- | --- |
| SPOOLES (the build's default) | 13 of 13 | none |
| ITERATIVE CHOLESKY | 7 of 13 | reaction balance on V-02, V-03, V-04, V-08, V-24, V-26 (0.11 to 0.45 percent against 0.1); V-08 support force 0.24 percent; V-24 stress, contraction and support force 0.14 to 0.35 percent |
| ITERATIVE SCALING | 11 of 13 | V-08 support forces 0.24 and 0.32 percent; V-24 stress, contraction, support force and reaction balance 0.16 to 0.41 percent |

Both are a few tenths of a percent off where a setup has prescribed displacements (V-24) or a constrained temperature change (V-08), more than the 0.1 percent the verification cases demand of every run.
