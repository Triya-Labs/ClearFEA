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

## Real parts' and thermal runs' memory (M23.3c, ADR-384)

Since estimator version 11 PaStiX's static model carries two terms read from `fit.TIME_BENCHMARK`'s real parts (`host/<id>/parts.json`) against its block solves (`real_part_terms`), each sharing the memory law's growing part (the law less its constant):

- `steadyThermalMemoryShare`: a steady thermal run's share, the most any thermal part of the host, or steady thermal solve of the block itself (`steps.py --analysis steady_thermal --threads 2`, in `steps.json`), needs to stay at the block solves' lowest estimate over peak, never less than a ninth (one unknown a node where a structural run solves three; `thermal_share`), rounded up to a ten-thousandth.
- `peakMemoryShape`: a run of one step on a mesh of ten-node tetrahedra alone with more nodes per element than `nodesPerElement` (the block solves' largest, rounded up) takes (nodes per element / `nodesPerElement`) ^ -`exponent`. The exponent is the largest, rounded down, that keeps every mesh of one body, one step, second order and tetrahedra alone, the host's parts and the single plates of `plates.json`, at the block's lowest estimate over peak or above (`memory_shape`), a thermal stress solve after what that analysis adds to a solid block (`solid_thermal_stress`): an envelope over every row. A part is tetrahedra alone when its setup (the example's or case's `spec.json`) asks no body for hexahedra (`tetrahedral_only`); its row records no hexahedral nodes.

`packages/spec/src/estimator.ts` applies them in `memoryShare`, `check.py` in `memory_share`. A mesh with hexahedra, a four-node mesh, a run of load cases and an estimate without the mesh's bodies (`MeshNodes.largestBody`) take the law whole (since M23.3d a run of load cases more than it, below). Time laws and element limits are not changed by them.

## Joined bodies', thermal stress and load case runs' memory (M23.3d, ADR-387)

```
cd worker && docker run --rm --user root --network none -v DIR:/out -v $PWD/benchmarks/solver:/bench \
    --entrypoint python clearfea-worker /bench/plates.py --out /out --jobs 2 \
    static:bonded-12x1x60:3.4 thermal_stress:shared-12x1x60:3.4 static:loose-12x1x60:3.4 \
    static:bonded-tubes8x1x60:5 static10:bonded-12x1x60:5
```

`plates.py` solves stacks of thin plates, and thin tubes about each other, in one load case or several, in the worker image and keeps the solver's peak memory, the join and the mesh's largest body in `plates.json`; `bodies.py` makes the meshes of the host's real parts of several bodies again and keeps each one's largest body in `bodies.json`, since `parts.json` does not hold it. How many bodies an example's row has, and whether its mesh was tetrahedra alone, are read from the bodies and mesh settings the benchmark kept beside its rows (`host/<id>/setups.json`, M22.24), since an example may change after it was measured; a new host benchmark without that file is read with the examples as they are. From them `real_part_terms` adds three terms to PaStiX's static model:

- `joinedMemoryShare` (`joined_share`): with `m` of a mesh's `n` nodes in its largest body, whose shape term is `S`, a static run on ten-node tetrahedra alone takes `J - (J - S) (m / n) ^ e` of the law's growing part, `e` the law's exponent (`mesh_share`). `J` is the most any static solve of one step on several bodies, `plates.json`'s and the host's, needs to stay at the block's lowest estimate over peak, never less than 1.
- `thermalStressMemoryShare` (`thermal_stress_share`): a thermal stress run's share is multiplied by it: the most any thermal stress solve needs, `plates.json`'s and the host's.
- `loadCasesMemoryShare` (`load_cases_share`): the share of a static run of several load cases, its largest body on the law whole, is multiplied by it: the most any such solve of `plates.json` needs.

A mesh of one body gives `S`, version 11's rule. `check.py --parts` prints every row of `plates.json` with its estimate over its peak.

## The mesh-size model (M20.11, ADR-242; M24.39, ADR-412)

Before Generate there is no mesh to count, so `meshSize` estimates one from the import's facts and the mesh settings. Per element order, elements and nodes are each a sum of four terms: for the bodies of tetrahedra the cells their volume holds and their faces' areas over the face's element size squared, and the same two for the bodies swept into 20-node hexahedra.

**What a face's size is.** The largest element of the settings; on a curved face its radius times the curvature capture's angle, where smaller (a cone, a surface of revolution or a free-form face has no radius and counts by its `bend`, the radius that stands for its curvature over its area, `prep/face_bends.py`); beside a narrow gap (a thin wall or a slot; `TopologyFace.gap`, which the import writes since M24.39 by the mesher's own search) the gap over the elements across it, no smaller than the minimum size, where proximity capture is on. The mesher sizes the whole of both faces at the gap, and lets the size grow into the body from there.

**The cells of a body** (`graded_cells`, `gradedCells`). From a face sized below the largest element the size grows by the growth less one per unit of distance beside a gap, and by `zones.curveSlope` beside a curved face; the first `zones.nearGap` gaps are at the gap's own size. The volume within a depth d of a face is d times its area plus `zones.rim` times its perimeter times d²/2. For sizes from the smallest to the largest, the volume meshed at that size or less is the sum over the faces, never more than the body's; each step's volume over its size cubed, summed, is the cells. A swept body's volume is at the largest element. The three constants were chosen on the rows by the spread they leave; they are written into the file, so that both readers use the same.

**The fit.** The coefficients are a non-negative least squares of relative errors on the rows of `sizes.json`, then scaled so that half the meshes come out larger: the fitted count is the middle of the range. `range` is the 2.5th to 97.5th percentile of measured over fitted for tetrahedra, `hexahedraRange` the 2.5th to 90th for swept meshes (which come out larger where a body falls back to tetrahedra or the layers follow a small feature; the ten of 83 left out are nearly all coarse meshes of a thin wall or a small feature, up to 20 times the middle), and `rangeWithoutGaps` for a geometry imported before M24.39, whose faces have neither a gap nor a bend recorded and are taken at their body's thickness, as every estimate was before. For tetrahedra the middle and the percentiles count the corpus, the generated MFCAD parts and NIST's machined parts as a third each (`source_weights`): by meshes alone the range is the many simple parts' and leaves out a third of the machined parts' meshes. As it is, it holds 18 of the 22 rows of machined parts at order 2; `ftc_06` lies above it and `ftc_08` at its low end or below.

**The limit of one body.** The engine makes at most `bodyElementLimit` tetrahedra in a body; over it the mesh job leaves the body's gaps out and meshes it again. A body whose middle is over the limit is therefore taken without its gaps, one whose high end is over it with that limit as the high end, and where the whole range is near it the low end is the mesh without gaps.

`packages/spec/src/estimator.ts` and `fit.py` work out the same terms; `packages/spec/fixtures/mesh-size-terms.json` holds both to four worked parts (`CLEARFEA_WRITE_FIXTURES=1` writes it again from `fit.py`).

## The engine's mesh job (M23.3b, ADR-381)

```
cd worker && uv run python benchmarks/solver/meshjob.py --out /tmp/meshjob \
    6.0:1 3.2:1 2.5:1 2.0:1 1.7:1 1.5:1 1.4:1 1.3:1 6.0:2 4.0:2 3.0:2 2.4:2 2.0:2 1.7:2 1.5:2 1.4:2 \
    4.6-hex:2 3.0-hex:2 2.0-hex:2 1.5-hex:2
cd worker && uv run python benchmarks/solver/fit.py
```

`meshjob.py` meshes the M2.11 block through the mesh job's own path (`prep.meshing.mesh_preparation`: ClearFEA's first child, the engine's mesh worker, ClearFEA's second child) at a size in millimetres and an element order, swept into 20-node hexahedra with `-hex`, each in a fresh process, and adds a row keyed `engine` to `mesh.json` with the elements, the wall time and the job's peak memory: its own process's peak resident memory plus the largest peak of the children it started, which run one after the other. The committed set takes about 15 minutes on 4 processors and 1.8 GiB at its largest; 1.3 mm at the first order is refused by the engine's limit of a million elements in one body (1,023,084), and kept with that status.

`fit.py` fits `meshJob` per element order as `constant + coefficient × elements^exponent`: peak memory on those rows (the host reports no memory for a mesh job), and the seconds the job holds its Light slot on the host benchmark's block meshes (TIME_BENCHMARK's rows of `mesh.json`, made with every slot busy). A 20-node hexahedron counts as `hexahedralElements` second-order tetrahedra, the largest ratio of a swept block's memory or time to the tetrahedral laws at its element count. `check.py` holds every block mesh to the margin, the host's by time and the container's by memory, and prints the examples' meshes the host made beside them without holding them (a mixed mesh does not say which of its elements are hexahedra).

The card before Generate shows the meshing time at both ends of the range (`meshJobBands`). The API refuses a mesh before its job is queued only where the low end of the range is estimated to need more than the largest Light slot's memory (`meshJobProblem`; ADR-321 reading 9), with no margin, since the low end is the hopeful side already; on a Light slot of 4 GiB that is a second-order low end of about 2.2 million tetrahedra (3.2 million first-order), past the engine's two million in a model, or about 870,000 hexahedra, so there it refuses swept meshes only, and the tetrahedral ones are left to the engine's counts; on a slot of 2 GiB it starts at about 980,000 second-order tetrahedra.
