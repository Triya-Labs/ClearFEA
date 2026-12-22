# SPDX-License-Identifier: AGPL-3.0-or-later
"""Estimator check (M8.9): the cost the estimate predicts before a run against the cost the
job-step benchmark measured, on every row of steps.json, against the margin in
docs/DECISIONS.md (cost estimates within 30 percent of measured cost; gate condition 3), or
within one billed second (ADR-081).

    cd worker && uv run python benchmarks/solver/check.py [--out FILE]

Each row is priced as the platform prices a run. The estimate is the estimator's fitted job
time (packages/spec/estimator.json) rounded up to whole seconds, as ``estimateMesh`` does in
packages/spec/src/estimator.ts; the measured cost is the row's job time rounded up to whole
seconds, as ``billedSeconds`` counts a job in apps/api/src/billing/usage.ts. Both are then the
same hourly rate times those seconds (``costOf``), and the solver runs on one thread on every
machine size (ADR-048), so the relative error of the cost is that of the billed seconds on every
size, to within one micro-credit. Prints a markdown table; exits 1 when a row is outside the
margin.

Since M23.3a (ADR-379) the laws are the host's, so the rows checked are the host benchmark's that
fit.py fits on (``fit.TIME_BENCHMARK``): its one-thread rows of steps.json against the one-thread
laws, and its thread pairs (``threads.json``) against the laws of a Standard slot's threads. The
container rows, timed on the solve job's steps alone on another machine, are no longer what the
laws are for and are left out.

Since M23.3b (ADR-381) it also holds the engine's mesh jobs to the same margin (``mesh_rows``):
every block mesh of TIME_BENCHMARK in mesh.json (the host's mesh rows, which have no memory) by
its time, and every mesh ``meshjob.py`` measured in a container (rows keyed ``engine``) by its
peak memory, against the estimator's ``meshJob`` laws as ``estimateMeshJob`` reads them
(packages/spec/src/meshEstimate.ts). The examples' meshes the host made are printed beside them
and do not fail the script (a mixed mesh does not say which of its elements are hexahedra).

With ``--parts`` it also prints ADR-321 reading 6's table (``reading6``): every real part the
benchmark ran (``parts.json``: the stored runs of the system space and the examples on a finer
mesh) and every block solve, its estimate against what it measured, time within 20 percent for a
run of 10 s or more and within 5 s below that, memory within 20 percent. That table does not fail
the script: a row outside its bounds is listed with its cause in docs/VERIFICATION.md. Under
it stand the stacks of thin plates of ``plates.py``, each with its memory estimate over its peak
(M23.3d).
"""

import argparse
import importlib.util
import json
import math
import sys
from dataclasses import dataclass
from pathlib import Path

HERE = Path(__file__).resolve().parent
_FIT = importlib.util.spec_from_file_location("fit_for_check", HERE / "fit.py")
assert _FIT is not None and _FIT.loader is not None
#: fit.py, for ``tetrahedral_only``: which real parts' setups ask for tetrahedra alone.
fit = importlib.util.module_from_spec(_FIT)
_FIT.loader.exec_module(fit)
STEPS = HERE / "steps.json"
HEXSTEPS = HERE / "hexsteps.json"
MESH = HERE / "mesh.json"
ESTIMATOR = HERE.parents[2] / "packages" / "spec" / "estimator.json"
#: The key a row of the host benchmark carries (fit.py's HOST_BENCHMARK).
HOST_BENCHMARK = "benchmark"
#: The host benchmark the laws are fitted on (fit.py's TIME_BENCHMARK; a test holds them equal).
TIME_BENCHMARK = "bench-20261221T0703Z-4354"
HOST = HERE / "host" / TIME_BENCHMARK

#: Cost estimates within 30 percent of measured cost (docs/DECISIONS.md, working tolerances).
MARGIN = 0.30
#: A job is billed per started second, so one second alone is more than 30 percent of a job
#: billed for 3 seconds or less; an estimate this many seconds from the bill is within the
#: margin too (ADR-081).
SECONDS = 1


@dataclass(frozen=True)
class Row:
    analysis: str
    solver: str
    order: int
    elements: int
    nodes: int
    modes: int | None
    measured_seconds: float
    estimated_seconds: float
    threads: int = 1

    @property
    def billed(self) -> int:
        """What the job was billed for: its measured time rounded up to whole seconds."""
        return math.ceil(round(self.measured_seconds * 1000) / 1000)

    @property
    def estimated(self) -> int:
        """What the estimate prices: the fitted time rounded up to whole seconds."""
        return math.ceil(self.estimated_seconds)

    @property
    def error(self) -> float:
        """Estimated over measured cost, less one."""
        return self.estimated / self.billed - 1

    @property
    def within(self) -> bool:
        off = abs(self.estimated - self.billed)
        return off <= MARGIN * self.billed or off <= SECONDS


def law(term: dict[str, float], nodes: float) -> float:
    return term["constant"] + term["coefficient"] * nodes ** term["exponent"]


def seconds_law(model: dict, order: int, threads: int) -> dict[str, float]:
    """The time law of ``model`` for a run of ``order`` on ``threads`` threads: the Standard
    slot's (``jobSecondsByOrder``) when it runs on that many, else the one-thread laws."""
    if threads == model.get("threads", 1) or "jobSecondsOneThreadByOrder" not in model:
        return model["jobSecondsByOrder"][f"order{order}"]
    return model["jobSecondsOneThreadByOrder"][f"order{order}"]


def estimated_seconds(run: dict, estimator: dict, nodes: float | None = None) -> float:
    """The fitted time of a benchmark row's job, before rounding: ``nodes`` (the row's own when
    not given) on its solver's law for its analysis, order and threads; a modal row with its
    modes, a row of several load cases with the part that grows once per case and the law's
    constant, the slot's floor, once (estimateMesh's rule, ADR-379)."""
    analysis = run.get("analysis", "linear_static")
    counted = run["nodes"] if nodes is None else nodes
    if analysis == "modal":
        model = estimator["analyses"]["modal"][run["solver"]]
        return law(model["jobSeconds"], counted) + run["modes"] * law(
            model["jobSecondsPerMode"], counted
        )
    # A thermal run is estimated with the linear static model (ADR-064).
    model = estimator["analyses"]["linear_static"][run["solver"]]
    cases = (run.get("loadCases") or 1) if analysis == "linear_static" else 1
    seconds = seconds_law(model, run["order"], run.get("threads", 1))
    return seconds["constant"] + cases * (law(seconds, counted) - seconds["constant"])


def rows(steps: dict, estimator: dict, threads: dict | None = None) -> list[Row]:
    """Every row of the benchmark the laws are fitted on, one thread (steps.json) and a Standard
    slot's threads (``threads``, its threads.json), with the estimate the platform would make for
    its mesh."""
    measured = [
        run
        for run in steps["runs"]
        if run.get(HOST_BENCHMARK) == TIME_BENCHMARK and run["status"] == "ok"
    ]
    measured += [
        run
        for run in (threads or {"runs": []})["runs"]
        if run.get("threads", 1) > 1 and run["status"] == "ok"
    ]
    out = []
    for run in measured:
        out.append(
            Row(
                analysis=run.get("analysis", "linear_static"),
                solver=run["solver"],
                order=run["order"],
                elements=run["elements"],
                nodes=run["nodes"],
                modes=run.get("modes"),
                measured_seconds=run["jobSeconds"],
                estimated_seconds=estimated_seconds(run, estimator),
                threads=run.get("threads", 1),
            )
        )
    return sorted(
        out, key=lambda r: (r.analysis, r.solver, r.order, r.threads, r.nodes, r.modes or 0)
    )


def report(checked: list[Row], version: int) -> str:
    lines = [
        f"Estimator version {version} against {len(checked)} benchmark rows; margin "
        f"{100 * MARGIN:g} percent of measured cost, or {SECONDS} billed second.",
        "",
        "| Analysis | Solver | Rows | Within margin | Lowest error | Highest error |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    groups: dict[tuple[str, str], list[Row]] = {}
    for row in checked:
        groups.setdefault((row.analysis, row.solver), []).append(row)
    for (analysis, solver), group in groups.items():
        errors = [row.error for row in group]
        lines.append(
            f"| {analysis} | {solver} | {len(group)} | {sum(r.within for r in group)} "
            f"| {100 * min(errors):+.0f} % | {100 * max(errors):+.0f} % |"
        )
    lines += [
        "",
        "| Analysis | Solver | Order | Threads | Elements | Nodes | Modes | Measured s | Billed s "
        "| Estimated s | Error | Within |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for row in checked:
        lines.append(
            f"| {row.analysis} | {row.solver} | {row.order} | {row.threads} | {row.elements:,} "
            f"| {row.nodes:,} "
            f"| {row.modes if row.modes is not None else ''} | {row.measured_seconds:g} "
            f"| {row.billed} | {row.estimated} | {100 * row.error:+.1f} % "
            f"| {'yes' if row.within else 'no'} |"
        )
    return "\n".join(lines) + "\n"


#: Reading 6's bounds (ADR-321): time within this share of measured for a run of FLOOR_SECONDS or
#: more, within FLOOR_OFF seconds below that; memory within the same share.
READING6_SHARE = 0.20
READING6_FLOOR_SECONDS = 10
READING6_FLOOR_OFF = 5
#: A mesh with more nodes per element than this has 20-node hexahedra (a ten-node mesh has about 2
#: or fewer, a swept one 4 or more, a mixed one between): a real part's
#: row records no count of its hexahedral nodes, so all its nodes are counted as hexahedral, as
#: the API counts a mesh that records none (M20.50).
HEXAHEDRAL_NODES_PER_ELEMENT = 2.5


@dataclass(frozen=True)
class Part:
    source: str
    part: str
    analysis: str
    solver: str
    threads: int
    elements: int
    nodes: int
    hexahedral: bool
    measured_seconds: float
    estimated_seconds: float
    peak_bytes: float
    estimated_bytes: float
    solved_on: str

    @property
    def time_ratio(self) -> float:
        return self.estimated_seconds / self.measured_seconds

    @property
    def time_within(self) -> bool:
        off = abs(self.estimated_seconds - self.measured_seconds)
        if self.measured_seconds < READING6_FLOOR_SECONDS:
            return off <= READING6_FLOOR_OFF
        return off <= READING6_SHARE * self.measured_seconds

    @property
    def memory_ratio(self) -> float:
        return self.estimated_bytes / self.peak_bytes

    @property
    def memory_within(self) -> bool:
        return abs(self.memory_ratio - 1) <= READING6_SHARE


@dataclass(frozen=True)
class MeshRow:
    """A mesh job's measure against its estimate (M23.3b): ``quantity`` is ``seconds`` (whole
    seconds the host's Light slot was held) or ``memory`` (peak bytes in a container)."""

    key: str
    method: str
    order: int
    elements: int
    quantity: str
    measured: float
    estimated: float
    held: bool = True

    @property
    def error(self) -> float:
        return self.estimated / self.measured - 1

    @property
    def within(self) -> bool:
        off = abs(self.estimated - self.measured)
        return off <= MARGIN * self.measured or (self.quantity == "seconds" and off <= SECONDS)


def mesh_job_estimate(row: dict, estimator: dict, quantity: str) -> float:
    """``estimateMeshJob``: the row's elements, a 20-node hexahedron counted as the tetrahedra of
    ``hexahedralElements``, on the order's law; time rounded up to whole seconds."""
    model = estimator["meshJob"]
    counted = row["elements"] * (model["hexahedralElements"] if row["method"] == "hexahedra" else 1)
    key = f"order{row['order']}"
    if quantity == "seconds":
        return math.ceil(law(model["jobSeconds"][key], counted))
    return law(model["peakMemoryBytes"][key], counted)


def mesh_rows(mesh: dict, estimator: dict) -> list[MeshRow]:
    """Every mesh job measured, with its estimate: TIME_BENCHMARK's by time (the block's held to
    the margin, the examples' printed beside them), ``meshjob.py``'s by peak memory."""
    out = []
    for run in mesh["runs"]:
        if run.get("status") != "ok" or not run.get("elements"):
            continue
        if run.get(HOST_BENCHMARK) == TIME_BENCHMARK:
            quantity, measured = "seconds", float(run["meshSeconds"])
        elif run.get("key") == "engine" and HOST_BENCHMARK not in run:
            quantity, measured = "memory", float(run["peakMemoryBytes"])
        else:
            continue
        out.append(
            MeshRow(
                key=run.get("model") or run["key"],
                method=run["method"],
                order=run["order"],
                elements=run["elements"],
                quantity=quantity,
                measured=measured,
                estimated=mesh_job_estimate(run, estimator, quantity),
                held=run.get("model", "block") == "block",
            )
        )
    return sorted(out, key=lambda r: (r.quantity, not r.held, r.key, r.method, r.order, r.elements))


def mesh_report(checked: list[MeshRow], version: int) -> str:
    held = [row for row in checked if row.held]
    lines = [
        "",
        f"Estimator version {version}'s mesh job laws against {len(held)} block meshes; margin "
        f"{100 * MARGIN:g} percent, or {SECONDS} second of time.",
        "",
        "| Measure | Model | Method | Order | Elements | Measured | Estimated | Error | Within |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for row in checked:
        shown = (
            (f"{row.measured:g} s", f"{row.estimated:g} s")
            if row.quantity == "seconds"
            else (f"{row.measured / 2**30:.2f} GiB", f"{row.estimated / 2**30:.2f} GiB")
        )
        within = ("yes" if row.within else "no") if row.held else "not held"
        lines.append(
            f"| {row.quantity} | {row.key} | {row.method} | {row.order} | {row.elements:,} | "
            f"{shown[0]} | {shown[1]} | {100 * row.error:+.0f} % | {within} |"
        )
    return "\n".join(lines) + "\n"


def memory_share(run: dict, model: dict, hexahedral: float, tetrahedral_only: bool) -> float:
    """``memoryShare`` of packages/spec/src/estimator.ts (M23.3c, ADR-384; M23.3d, ADR-387): the
    share of a static law's growing part a run is estimated at. A steady thermal run takes the
    model's ``steadyThermalMemoryShare``. A structural run on second-order tetrahedra alone takes
    ``fit.mesh_share``: ``peakMemoryShape``'s on its largest body (not for several load cases) and
    ``joinedMemoryShare`` on the others; every other run 1. A thermal stress run takes that times
    ``thermalStressMemoryShare``, and one of several load cases that times
    ``loadCasesMemoryShare``. ``tetrahedral_only`` says whether the part's setup asks for
    tetrahedra alone, as the API knows from the mesh's bodies and a real part's row does not
    record."""
    analysis = run.get("analysis", "linear_static")
    if analysis == "steady_thermal":
        return model.get("steadyThermalMemoryShare", 1)
    share = 1.0
    several = (run.get("loadCases") or 1) > 1
    if run["order"] == 2 and hexahedral == 0 and tetrahedral_only:
        shape = None if several else model.get("peakMemoryShape")
        share = fit.mesh_share(
            model["peakMemoryBytes"], shape, model.get("joinedMemoryShare", 1), run
        )
    if several:
        share *= model.get("loadCasesMemoryShare", 1)
    return share * (model.get("thermalStressMemoryShare", 1) if analysis == "thermal_stress" else 1)


def estimated_bytes(
    run: dict,
    estimator: dict,
    tetrahedral: float,
    hexahedral: float,
    tetrahedral_only: bool = False,
) -> float:
    analysis = run.get("analysis", "linear_static")
    if analysis == "modal":
        model = estimator["analyses"]["modal"][run["solver"]]
        nodes = tetrahedral + model["hexahedralNodes"]["memory"] * hexahedral
        return law(model["peakMemoryBytes"], nodes) + run["modes"] * law(
            model["peakMemoryBytesPerMode"], nodes
        )
    model = estimator["analyses"]["linear_static"][run["solver"]]
    memory = model["peakMemoryBytes"]
    nodes = tetrahedral + model["hexahedralNodes"]["memory"] * hexahedral
    share = memory_share(run, model, hexahedral, tetrahedral_only)
    return memory["constant"] + share * (law(memory, nodes) - memory["constant"])


def reading6(
    parts: dict, steps: dict, hexsteps: dict, threads: dict, estimator: dict
) -> list[Part]:
    """Reading 6's rows: the block's solves of the benchmark the laws are fitted on (steps.json and
    hexsteps.json, one thread; threads.json, a Standard slot's threads) and its real parts
    (parts.json), each estimated again from the counts it records."""
    block = {}
    for run in [*steps["runs"], *hexsteps["runs"]]:
        if run.get(HOST_BENCHMARK) == TIME_BENCHMARK and run["status"] == "ok":
            block[(run["key"], run.get("threads", 1))] = {
                **run,
                "source": "block",
                "part": run["key"],
            }
    for run in threads["runs"]:
        if run.get("threads", 1) > 1 and run["status"] == "ok":
            block[(run["key"], run["threads"])] = {**run, "source": "block", "part": run["key"]}
    out = []
    for run in [*block.values(), *parts["runs"]]:
        if run["status"] != "ok" or not run.get("peakMemoryBytes"):
            continue
        if "tetrahedralNodes" in run:
            tetrahedral, hexahedral = run["tetrahedralNodes"], run["hexahedralNodes"]
        elif run["nodes"] > HEXAHEDRAL_NODES_PER_ELEMENT * run["elements"]:
            tetrahedral, hexahedral = 0, run["nodes"]
        else:
            tetrahedral, hexahedral = run["nodes"], 0
        analysis = run.get("analysis", "linear_static")
        family = "modal" if analysis == "modal" else "linear_static"
        weights = estimator["analyses"][family][run["solver"]]["hexahedralNodes"]
        out.append(
            Part(
                source=run["source"],
                part=run["part"],
                analysis=analysis,
                solver=run["solver"],
                threads=run.get("threads", 1),
                elements=run["elements"],
                nodes=run["nodes"],
                hexahedral=hexahedral > 0,
                measured_seconds=run["jobSeconds"],
                estimated_seconds=estimated_seconds(
                    run, estimator, tetrahedral + weights["time"] * hexahedral
                ),
                peak_bytes=run["peakMemoryBytes"],
                estimated_bytes=estimated_bytes(
                    run,
                    estimator,
                    tetrahedral,
                    hexahedral,
                    run["source"] == "block" or fit.tetrahedral_only(run),
                ),
                solved_on=run.get("solvedOn", run.get("date", "")),
            )
        )
    order = {"block": 0, "finer": 1, "stored": 2}
    return sorted(out, key=lambda p: (order.get(p.source, 3), p.part, p.threads))


def reading6_report(found: list[Part], version: int) -> str:
    lines = [
        f"Estimator version {version}, reading 6 (ADR-321): time within "
        f"{100 * READING6_SHARE:g} percent for a run of {READING6_FLOOR_SECONDS} s or more and "
        f"within {READING6_FLOOR_OFF} s below that; memory within "
        f"{100 * READING6_SHARE:g} percent.",
        "",
        "| Set | Rows | Time within | Memory within |",
        "| --- | ---: | ---: | ---: |",
    ]
    for source in ("block", "finer", "stored"):
        group = [p for p in found if p.source == source]
        lines.append(
            f"| {source} | {len(group)} | {sum(p.time_within for p in group)} "
            f"| {sum(p.memory_within for p in group)} |"
        )
    lines += [
        "",
        "| Set | Part | Analysis | Solver | Threads | Elements | Nodes | Measured s | Estimated s "
        "| Estimate / measured | Time | Peak GiB | Estimated GiB | Estimate / peak | Memory "
        "| Solved on |",
        "| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: "
        "| ---: | --- | --- |",
    ]
    for p in found:
        lines.append(
            f"| {p.source} | {p.part} | {p.analysis} | {p.solver} | {p.threads} | {p.elements:,} "
            f"| {p.nodes:,}{' (hexahedra)' if p.hexahedral else ''} | {p.measured_seconds:g} "
            f"| {p.estimated_seconds:.1f} | {p.time_ratio:.2f} "
            f"| {'within' if p.time_within else 'outside'} | {p.peak_bytes / 2**30:.2f} "
            f"| {p.estimated_bytes / 2**30:.2f} | {p.memory_ratio:.2f} "
            f"| {'within' if p.memory_within else 'outside'} | {p.solved_on} |"
        )
    return "\n".join(lines) + "\n"


def plate_rows(plates: list[dict], estimator: dict) -> list[tuple[dict, float]]:
    """Every solve of plates.py with its memory estimate over its peak (M23.3d, ADR-387)."""
    return [
        (row, estimated_bytes(row, estimator, row["nodes"], 0, True) / row["peakMemoryBytes"])
        for row in plates
    ]


def plate_report(found: list[tuple[dict, float]], version: int) -> str:
    lines = [
        "",
        f"Estimator version {version}'s memory on stacks of thin plates (plates.py).",
        "",
        "| Analysis | Plates or tubes | Joined | Size, mm | Mesh size, mm | Nodes | Peak GiB "
        "| Estimate / peak |",
        "| --- | ---: | --- | --- | ---: | ---: | ---: | ---: |",
    ]
    for row, ratio in found:
        width, thickness = row["widthMillimetres"], row["thicknessMillimetres"]
        tubes = row.get("shape") == "tubes"
        steps = f", {row['loadCases']} load cases" if "loadCases" in row else ""
        plate = f"{width:g} x {width:g} x {thickness:g}"
        size = f"{width:g} long, wall {thickness:g}" if tubes else plate
        lines.append(
            f"| {row['analysis']}{steps} | {row['plates']}{' tubes' if tubes else ''} "
            f"| {'one body' if row['plates'] == 1 else row['join']} "
            f"| {size} | {row['sizeMillimetres']:g} "
            f"| {row['nodes']:,} | {row['peakMemoryBytes'] / 2**30:.2f} | {ratio:.2f} |"
        )
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=Path, help="also write the table to this file")
    parser.add_argument(
        "--parts", action="store_true", help="also print reading 6's table of the real parts"
    )
    args = parser.parse_args()
    estimator = json.loads(ESTIMATOR.read_text())
    steps = json.loads(STEPS.read_text())
    threads = json.loads((HOST / "threads.json").read_text())
    checked = rows(steps, estimator, threads)
    meshes = mesh_rows(json.loads(MESH.read_text()), estimator)
    text = report(checked, estimator["version"]) + mesh_report(meshes, estimator["version"])
    if args.parts:
        found = reading6(
            json.loads((HOST / "parts.json").read_text()),
            steps,
            json.loads(HEXSTEPS.read_text()),
            threads,
            estimator,
        )
        text += "\n" + reading6_report(found, estimator["version"])
        text += plate_report(plate_rows(fit.read_plates(), estimator), estimator["version"])
    print(text, end="")
    if args.out is not None:
        args.out.write_text(text)
    outside = [row for row in checked if not row.within]
    outside_meshes = [row for row in meshes if row.held and not row.within]
    if outside or outside_meshes:
        print(
            f"{len(outside)} of {len(checked)} solve rows and {len(outside_meshes)} mesh rows are "
            "outside the margin.",
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
