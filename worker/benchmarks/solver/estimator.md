# Run estimator fit (M2.12)

The estimate shown before a run (ADR-049) comes from `packages/spec/estimator.json`, which `fit.py` writes from `steps.json`, which `steps.py` measures. Never edit `estimator.json` by hand: change the data or the fit and run `fit.py`; `worker/tests/test_estimator.py` fails when the file is not the fit of the data.

```
cd worker && uv run python benchmarks/solver/steps.py --out /tmp/steps \
    3000:2 12000:2 25000:1 25000:2 100000:1 200000:1 400000:1 50000:2 100000:2 150000:2
cd worker && uv run python benchmarks/solver/fit.py [--check]
```

`steps.py` meshes the M2.11 block (`bench.py`) at each target element count and order, then runs the solve job's steps in the job's order with the worker's own functions: reading the mesh, writing the deck, `run_calculix` with the worker's solver environment (SPOOLES on one thread), reading the results and writing the viewer's files. Each solve is a fresh process, so the peak memory of its child is that solve's. The committed set takes about 40 minutes on 4 cores and needs about 10 GiB for the largest mesh; it needs `ccx` and Gmsh's system libraries on the host.

## `steps.json`

| Field | Meaning |
| --- | --- |
| `targetElements`, `order` | what was asked for |
| `elements`, `nodes` | the mesh actually solved |
| `stepSeconds` | wall time of each step: `readMesh`, `deck`, `writeDeck`, `solver`, `readResults`, `viewerFiles` |
| `jobSeconds` | their sum, the time the estimate predicts |
| `peakMemoryBytes` | peak resident memory of the solver process (`ru_maxrss` of the children) |
| `frdBytes`, `ccxVersion`, `machine`, `date` | the result file's size, CalculiX's version, the host, the day |

## The fit

Both quantities are fitted as `constant + coefficient × nodes^exponent`: peak memory over all rows of a solver, both element orders together, and job time per element order (since M8.9, estimator version 5: per node a ten-node mesh takes longer to solve, most of all with the iterative solvers). On the committed data the memory law is within 2 percent of every row (and of M2.11's single-threaded SPOOLES rows in `results.json`, measured separately).

## The check (M8.9, ADR-081)

```
cd worker && uv run python benchmarks/solver/check.py [--out FILE]
```

`check.py` prices every row the laws are fitted on (since M23.3a the host benchmark's, below) as the platform prices a run: the estimate is the fitted time rounded up to whole seconds, the measured cost the row's job time rounded up to whole seconds (billing is per started second), both at the same rate on every machine size. It prints a table per solver and per row and fails when a row's estimated cost is more than 30 percent from its measured cost (DECISIONS, working tolerances) and more than one billed second from it. `worker/tests/test_estimator.py` runs the same check in `make test`, so a refit that misses the margin fails there. `memoryMargin` (1.25) and `usableMemoryFraction` (0.85) set how much memory a machine size must have before it is recommended.

## Modal runs (M6.3, ADR-072)

```
cd worker && uv run python benchmarks/solver/steps.py --out /tmp/steps --solver spooles \
    --analysis modal --modes 1 3000:2 12000:2 25000:2 50000:2 100000:2 150000:2 25000:1 ...
uv run python benchmarks/solver/steps.py ... --modes 100 ...    # the same meshes again
```

A modal row is the same block held at the same end, with no load, steel's density and `--modes` modes; its rows carry `analysis: "modal"` and `modes` (rows without them are linear static). Each mesh is measured with 1 and with 100 modes. The line through those two rows splits the mesh's memory and time into a part for the mesh and a part per mode; `fit.py` fits each part as a power law over the meshes, and the `largestRatio` of the mesh parts is the worst shortfall of the whole sum over every modal row (also the rows at 10 and 50 modes of the 25,000-element mesh, which lie under the line). Modal element limits are for 100 modes, the most a setup may ask for. Only SPOOLES is measured: modal setups may not use PaStiX (ADR-072) or the iterative solvers (ADR-070). The committed modal set takes about 7 hours, most of it the largest meshes at 100 modes.

## The host's time laws (M23.3a, ADR-379)

Since estimator version 9 the time laws are fitted on a host benchmark's rows (`fit.TIME_BENCHMARK`, `host/<id>/`, M23.4b), not on the container rows above: what a user waits for and is counted for is the whole time a job holds a Standard slot on the host the lanes are for, with every slot busy, which the container rows (the solve job's steps alone, one job at a time, on another machine) do not give.

- The slot's floor: the constant of PaStiX's second-order law fitted on the host's four one-thread sizes (`slot_floor`), the time a job of almost no nodes still holds its slot. Every law takes it as its constant.
- PaStiX's second order on one thread is fitted whole on those four sizes. Every other law keeps the container's exponent and takes the container's coefficient times the largest, over the host's rows of its solver, of the measured time less the floor over the container law's growing part (`host_time_laws`); a modal model's part per mesh and whole part per mode take one factor fitted on its host rows (`host_modal_laws`).
- PaStiX runs on `STANDARD_THREADS` threads in a Standard slot (ADR-378): `jobSecondsByOrder` is the one-thread laws with the growing part times one factor fitted on the benchmark's thread pairs (`threaded_laws`, from `host/<id>/threads.json`), `threads` says the count, and `jobSecondsOneThreadByOrder` keeps the one-thread laws for a slot of one thread.
- `hexahedralNodes` of PaStiX comes from the host's swept block against the host's tetrahedra; the other solvers keep the session's.
- Memory laws, element limits and the margin stay the container rows'.

`check.py` holds the rows the laws are fitted on (one thread and two) to the cost margin, and `check.py --parts` adds ADR-321 reading 6's table: the block's solves and the real parts of the benchmark (`parts.json`, stored and finer), time within 20 percent (5 s under 10 s) and memory within 20 percent; `docs/VERIFICATION.md` gives each row outside with its cause. A later host run replaces `TIME_BENCHMARK` (and the same name in `check.py`, which a test holds equal) once its rows are committed.
