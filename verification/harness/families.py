# SPDX-License-Identifier: AGPL-3.0-or-later
"""The families of generated parts through ClearFEA's own jobs (SPEC 19.5; M20.18a, ADR-239).

    cd verification && uv run --project ../worker --locked python -m harness.families \
        [--set quick|standard|full] [--out DIR] [--jobs N] [--rows DIR] [wall small-pin-10mm ...]

The parts of the set are written by the generator (`python -m families`, into --out/parts) and
each goes through the import job and the mesh job as a user's file does (SPEC 4.9): the
adapter's own functions, as `harness.corpus` and `harness.repair` call them, with both child
processes of each job, the hand-over checks and the quality gate of SPEC 4.3; the mesh at SPEC
4.1's defaults (fineness 5, quadratic tetrahedra, repair Off, one thread). The unit a part
confirms at import is given to the import.

The import is stopped at 120 s and the mesh at 300 s (--import-limit, --mesh-limit): a part
over its budget is a row that says "time limit", never a run that hangs.

The machine judges every row against the part's truth and its expected outcome:

- the bodies, faces and edges the import reports are the truth's, exactly;
- the volume at import is the truth's within 1e-6, and the centre within 1e-6 of the part's
  size;
- the mesh's volume (its elements' own, integrated here from `mesh.bin`) is the truth's within
  the tolerance the part states;
- the part did what it is expected to: meshed with a verdict no worse than WARN; refused by
  the named job with the named cause; or, for a known limit, what the limit says or better.

With --rows DIR no job runs: the rows of the run in DIR are judged again against the recipes as
they are now, for a part whose file is still the file that ran (a changed expectation, read
without the hours).

It prints the table and writes it as `results.md` and, with every figure, `results.json` to
--out (default: a new temporary folder, named on exit). Exit status 0 whatever the rows say, as
`harness.corpus`: rows not as expected are triaged (ADR-239 item 5), and the phase-end run
holds the rows to a baseline from M20.20 on.
"""

import argparse
import json
import os
import shutil
import struct
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

from harness.corpus import Stage, outcome_of

#: The budgets of ADR-239 item 2, seconds.
IMPORT_LIMIT_S = 120
MESH_LIMIT_S = 300
#: The import against the truth: the volume, relative, and the centre over the part's size.
IMPORT_TOLERANCE = 1e-6

AS_EXPECTED = "as expected"
KNOWN_LIMIT = "known limit"
BETTER = "better than its limit"
NOT = "NOT as expected"
JUDGEMENTS = (AS_EXPECTED, KNOWN_LIMIT, BETTER, NOT)
#: What a part with no limit must do.
MESHED_WELL = ("meshed, pass", "meshed, warn")


@dataclass
class Row:
    id: str
    family: str
    sweep: str
    step: str
    expected: str
    sha256: str = ""
    imported: Stage = field(default_factory=Stage)
    bodies: int | None = None
    faces: int | None = None
    edges: int | None = None
    volume: float | None = None
    centre: list[float] | None = None
    size: float | None = None
    meshed: Stage | None = None
    elements: int | None = None
    nodes: int | None = None
    verdict: str = ""
    failed_elements: int | None = None
    warned_elements: int | None = None
    mesh_volume: float | None = None
    #: Filled by the judge.
    volume_error: float | None = None
    centre_error: float | None = None
    mesh_volume_error: float | None = None
    did: str = ""
    judged: str = ""
    reasons: list[str] = field(default_factory=list)

    @property
    def seconds(self) -> float:
        stages = (self.imported, self.meshed)
        return round(sum(s.seconds or 0.0 for s in stages if s is not None), 1)


# ---- the mesh's own volume ----------------------------------------------------------------------

#: A rule exact for cubics on the reference tetrahedron: barycentric points and weights (of
#: the tetrahedron's volume, 1/6). A 10-node tetrahedron's Jacobian determinant is a cubic.
_RULE = [((0.25, 0.25, 0.25, 0.25), -0.8)] + [
    (tuple(0.5 if k == corner else 1 / 6 for k in range(4)), 0.45) for corner in range(4)
]
#: The mid-edge nodes of a 10-node tetrahedron in Gmsh's order (packages/spec/volume-mesh.md).
_MID_EDGES = ((0, 1), (1, 2), (2, 0), (3, 0), (3, 2), (3, 1))


def mesh_volume(data: bytes) -> float:
    """The volume of a version 3 `mesh.bin` of tetrahedra, in cubic metres: the integral of
    each element's Jacobian determinant, so a curved 10-node element counts as it is curved.
    Read here from the format note, not with the worker's reader."""
    import numpy as np

    magic, version, order = struct.unpack_from("<4sII", data, 0)
    if magic != b"CFVM" or version != 3 or order not in (1, 2):
        raise ValueError("mesh.bin is not a version 3 volume mesh file.")
    nodes, _, indices, blocks = struct.unpack_from("<4I", data, 12)
    positions = np.frombuffer(data, "<f8", 3 * nodes, 48).reshape(nodes, 3)
    elements = np.frombuffer(data, "<u4", indices, 48 + 24 * nodes)
    table = np.frombuffer(data, "<u4", 5 * blocks, 48 + 24 * nodes + 4 * indices).reshape(-1, 5)
    total, start = 0.0, 0
    for _, code, per, _, count in table.tolist():
        if (code, per) not in ((1, 4), (2, 10)):
            raise ValueError(f"mesh.bin holds elements of type {code}: tetrahedra only here.")
        x = positions[elements[start : start + per * count].reshape(count, per)]
        start += per * count
        if per == 4:
            edges = x[:, 1:4] - x[:, :1]
            total += float(np.abs(np.linalg.det(edges)).sum()) / 6
            continue
        for point, weight in _RULE:
            total += weight / 6 * float(np.abs(np.linalg.det(_jacobian(np, x, point))).sum())
    return total


def _jacobian(np: Any, x: Any, point: tuple[float, ...]) -> Any:
    """The Jacobians of 10-node tetrahedra ``x`` (elements x 10 x 3) at a barycentric point:
    the derivatives of position by the three reference coordinates."""
    # Derivatives of the ten shape functions by the four barycentric coordinates.
    by_bary = np.zeros((10, 4))
    for i in range(4):
        by_bary[i, i] = 4 * point[i] - 1
    for n, (i, j) in enumerate(_MID_EDGES, 4):
        by_bary[n, i] = 4 * point[j]
        by_bary[n, j] = 4 * point[i]
    # The first barycentric coordinate is 1 minus the other three.
    by_reference = by_bary[:, 1:] - by_bary[:, :1]
    return np.einsum("eni,nj->eij", x, by_reference)


# ---- one part through the jobs -------------------------------------------------------------------


def _timed(limit_s: float):
    deadline = time.monotonic() + limit_s
    return lambda: time.monotonic() > deadline


def _stage(exc: BaseException, parts: Path) -> Stage:
    stage = outcome_of(exc)
    stage.message = stage.message.replace(f"{parts}/", "")
    return stage


def run_part(
    record: dict[str, Any], parts: Path, work: Path, import_limit: float, mesh_limit: float
) -> Row:
    """One part through the import job and the mesh job; the row, not yet judged."""
    from clearfea_worker.prep import importing, meshing
    from clearfea_worker.prep.sizing import Sizing
    from clearfea_worker.spec.geometry_schema import Topology

    row = Row(
        id=record["id"],
        family=record["family"],
        sweep=record["sweep"],
        step=record["step"],
        expected=expected_text(record["expect"]),
        sha256=record["sha256"],
    )
    path = parts / record["file"]
    folder = work / record["id"]
    shutil.rmtree(folder, ignore_errors=True)
    t0 = time.monotonic()
    try:
        importing.import_geometry(
            path, folder / "import", record["confirmed"], stopped=_timed(import_limit)
        )
        row.imported = Stage("ok")
    except Exception as exc:  # noqa: BLE001 - every refusal is a row
        row.imported = _stage(exc, parts)
    row.imported.seconds = round(time.monotonic() - t0, 1)
    if not row.imported.ok:
        shutil.rmtree(folder, ignore_errors=True)
        return row
    reference = Topology.model_validate_json((folder / "import" / "topology.json").read_bytes())
    row.bodies, row.faces = len(reference.bodies), len(reference.faces)
    row.edges = len(reference.edges or [])
    row.size = reference.size
    row.volume = sum(b.volume for b in reference.bodies)
    if row.volume and all(b.fingerprint is not None for b in reference.bodies):
        centre = [0.0, 0.0, 0.0]
        for body in reference.bodies:
            assert body.fingerprint is not None
            for axis, value in enumerate(body.fingerprint.centre):
                centre[axis] += body.volume * value / row.volume
        row.centre = centre

    detected = reference.unit.detected_unit
    unit = str(getattr(detected, "value", detected) or "mm")
    t0 = time.monotonic()
    try:
        made = meshing.mesh_preparation(
            path,
            reference,
            folder / "mesh",
            scaling=reference.scaling,
            size=None,
            unit=unit,
            order=2,
            sizing=Sizing(),
            stopped=_timed(mesh_limit),
        )
        gate = made.result.quality.gate
        row.meshed = Stage("ok")
        row.elements, row.nodes = made.result.elements, made.result.nodes
        row.verdict = str(getattr(gate.verdict, "value", gate.verdict))
        row.failed_elements, row.warned_elements = gate.failed_elements, gate.warned_elements
        row.mesh_volume = mesh_volume(made.mesh_path.read_bytes())
    except Exception as exc:  # noqa: BLE001
        row.meshed = _stage(exc, parts)
    row.meshed.seconds = round(time.monotonic() - t0, 1)
    shutil.rmtree(folder, ignore_errors=True)
    return row


# ---- the judge -----------------------------------------------------------------------------------


def expected_text(expect: dict[str, Any]) -> str:
    if expect["outcome"] == "refused":
        return f"{expect['stage']} refused: {expect['cause']}"
    if expect["outcome"] == "known limit":
        return f"known limit: {expect['shows']}"
    return "meshed"


def summary(row: Row) -> str:
    """What the part did, in the words an expected outcome and a known limit are written in."""
    if not row.imported.ok:
        return f"import {row.imported.outcome}"
    if row.meshed is None:
        return "imported"
    if not row.meshed.ok:
        return f"mesh {row.meshed.outcome}"
    return f"meshed, {row.verdict}"


def relative(value: float, truth: float) -> float:
    return abs(value - truth) / abs(truth)


def judge(record: dict[str, Any], row: Row) -> Row:
    """Fills ``row.did``, its errors against the truth, ``row.judged`` and the reasons."""
    truth, expect = record["truth"], record["expect"]
    off: list[str] = []
    row.reasons = []
    row.expected = expected_text(expect)
    if row.imported.ok and truth is not None:
        counts = [row.bodies, row.faces, row.edges]
        said = [truth["bodies"], truth["faces"], truth["edges"]]
        if counts != said:
            off.append("counts differ")
            row.reasons.append(f"bodies, faces, edges {counts}, the truth {said}")
        if row.volume is not None:
            row.volume_error = relative(row.volume, truth["volume"])
            if row.volume_error > IMPORT_TOLERANCE:
                off.append("volume at import off")
                row.reasons.append(f"the volume at import is off by {row.volume_error:.1e}")
        if row.centre is not None and row.size:
            distance = sum((a - b) ** 2 for a, b in zip(row.centre, truth["centre"], strict=True))
            row.centre_error = distance**0.5 / row.size
            if row.centre_error > IMPORT_TOLERANCE:
                off.append("centre at import off")
                row.reasons.append(
                    f"the centre at import is off by {row.centre_error:.1e} of the size"
                )
        if row.mesh_volume is not None:
            row.mesh_volume_error = relative(row.mesh_volume, truth["volume"])
            if row.mesh_volume_error > record["tolerance"]:
                off.append("mesh volume off")
                row.reasons.append(
                    f"the mesh's volume is off by {row.mesh_volume_error:.1e}, "
                    f"over {record['tolerance']:.0e}"
                )
    row.did = "; ".join([summary(row), *off])
    if expect["outcome"] == "meshed":
        want = "meshed, pass or warn"
        met = row.did in MESHED_WELL
    elif expect["outcome"] == "refused":
        want = f"{expect['stage']} refused: {expect['cause']}"
        met = row.did == want
    else:
        want = expect["shows"]
        if row.did in MESHED_WELL:
            row.judged = BETTER
            row.reasons.append(f"its limit says: {want}")
            return row
        met = row.did == want
        if met:
            row.judged = KNOWN_LIMIT
            return row
    row.judged = AS_EXPECTED if met else NOT
    if not met:
        row.reasons.insert(0, f"expected: {want}")
        message = (row.meshed.message if row.meshed else "") or row.imported.message
        if message:
            row.reasons.append(message)
    return row


# ---- the tables ----------------------------------------------------------------------------------


def _error(value: float | None) -> str:
    return "" if value is None else f"{value:.1e}"


def table(rows: list[Row]) -> str:
    columns = ["Part", "Expected", "Did", "Bodies / faces / edges", "Volume at import, error"]
    columns += ["Elements", "Verdict (failed / warned)", "Mesh volume, error", "Import s"]
    columns += ["Mesh s", "Judged"]
    lines = ["| " + " | ".join(columns) + " |", "|" + "---|" * len(columns)]
    for r in rows:
        counts = f"{r.bodies} / {r.faces} / {r.edges}" if r.bodies is not None else ""
        verdict = r.verdict and f"{r.verdict} ({r.failed_elements} / {r.warned_elements})"
        judged = r.judged if r.judged != NOT else f"**{NOT}**: {'; '.join(r.reasons)}"
        cells = [r.id, r.expected, r.did, counts, _error(r.volume_error)]
        cells += [f"{r.elements:,}" if r.elements else "", verdict, _error(r.mesh_volume_error)]
        cells += [_seconds(r.imported), _seconds(r.meshed), judged]
        lines.append("| " + " | ".join(str(c).replace("|", "/") for c in cells) + " |")
    return "\n".join(lines)


def _seconds(stage: Stage | None) -> str:
    return "" if stage is None or stage.seconds is None else f"{stage.seconds:.1f}"


def by_sweep(rows: list[Row]) -> str:
    """Where each sweep stops: its steps in turn, runs of steps that did the same joined."""
    sweeps: dict[tuple[str, str], list[Row]] = {}
    for r in rows:
        sweeps.setdefault((r.family, r.sweep), []).append(r)
    lines = ["| Family | Sweep | Steps, in turn, and what each did |", "|---|---|---|"]
    for (family, sweep), members in sweeps.items():
        runs: list[tuple[str, list[str]]] = []
        for r in members:
            did = r.did if r.judged != NOT else f"**{r.did}**"
            if runs and runs[-1][0] == did:
                runs[-1][1].append(r.step)
            else:
                runs.append((did, [r.step]))
        cells = []
        for did, steps in runs:
            span = steps[0] if len(steps) == 1 else f"{steps[0]} to {steps[-1]}"
            cells.append(f"{span}: {did}")
        lines.append(f"| {family} | {sweep} | {'<br>'.join(cells).replace('|', '/')} |")
    return "\n".join(lines)


def totals(rows: list[Row], wall_s: float | None = None) -> str:
    imported = sum(r.imported.ok for r in rows)
    meshed = sum(bool(r.meshed and r.meshed.ok) for r in rows)
    verdicts = {v: sum(r.verdict == v for r in rows) for v in ("pass", "warn", "fail")}
    by_verdict = ", ".join(f"{v} {n}" for v, n in verdicts.items() if n)
    judged = {j: sum(r.judged == j for r in rows) for j in JUDGEMENTS}
    by_judgement = ", ".join(f"{n} {j}" for j, n in judged.items() if n)
    text = (
        f"{len(rows)} parts: {imported} imported, {meshed} meshed"
        f" (verdicts: {by_verdict or 'none'}); {by_judgement or 'none judged'};"
        f" {sum(r.seconds for r in rows):.0f} s in the jobs"
    )
    return text if wall_s is None else f"{text}, {wall_s:.0f} s on the clock"


def row_from(data: dict[str, Any]) -> Row:
    data = dict(data)
    for name in ("imported", "meshed"):
        if data.get(name) is not None:
            data[name] = Stage(**data[name])
    return Row(**data)


def read_rows(results: Path) -> list[Row]:
    return [row_from(r) for r in json.loads(results.read_text())["rows"]]


# ---- the run -------------------------------------------------------------------------------------


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="harness.families",
        description=__doc__,
        formatter_class=argparse.RawTextHelpFormatter,
    )
    parser.add_argument("only", nargs="*", help="families, sweeps or parts, by the id's start")
    parser.add_argument("--set", default="quick", dest="name", help="quick, standard or full")
    parser.add_argument("--out", type=Path, help="folder for the parts and the results")
    parser.add_argument("--jobs", type=int, default=1, help="parts run side by side")
    parser.add_argument("--import-limit", type=float, default=IMPORT_LIMIT_S)
    parser.add_argument("--mesh-limit", type=float, default=MESH_LIMIT_S)
    parser.add_argument(
        "--rows", type=Path, help="judge an earlier run's rows again (its folder); runs no job"
    )
    args = parser.parse_args(argv)
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from families import generate

    try:
        chosen = generate.select(args.name, args.only)
    except ValueError as err:
        parser.error(str(err))
    if not chosen:
        print("No part matches.", file=sys.stderr)
        return 2
    out = (args.out or Path(tempfile.mkdtemp(prefix="clearfea-families-"))).resolve()
    parts = out / "parts"
    shutil.rmtree(parts, ignore_errors=True)
    records = generate.generate(chosen, parts)["parts"]
    print(f"{len(records)} parts of the {args.name} set written to {parts}", flush=True)

    rows: dict[str, Row] = {}
    started = time.monotonic()
    earlier = json.loads((args.rows / "results.json").read_text()) if args.rows else None

    def write(finished: bool) -> str:
        """The results so far, written after every part, so a run that is stopped still
        leaves what it did and says so."""
        done = [rows[r["id"]] for r in records if r["id"] in rows]
        wall = earlier["wall_s"] if earlier else time.monotonic() - started
        text = f"# Generated part families, the {args.name} set\n\n{totals(done, wall)}\n\n"
        text += f"## Where each sweep stops\n\n{by_sweep(done)}\n\n"
        text += f"## Every part\n\n{table(done)}\n"
        if not finished:
            text += f"\nStopped after {len(done)} of {len(records)} parts.\n"
        (out / "results.md").write_text(text)
        document = {
            "kind": "families",
            "set": args.name,
            "narrowed": bool(args.only),
            "finished": finished,
            "parts": len(records),
            "summary": totals(done, wall),
            "import_limit_s": earlier["import_limit_s"] if earlier else args.import_limit,
            "mesh_limit_s": earlier["mesh_limit_s"] if earlier else args.mesh_limit,
            "jobs": earlier["jobs"] if earlier else args.jobs,
            "cpus": earlier["cpus"] if earlier else os.cpu_count(),
            "wall_s": round(wall, 1),
            "rows": [asdict(r) for r in done],
        }
        (out / "results.json").write_text(json.dumps(document, indent=1) + "\n")
        return text

    if earlier is not None:
        # The rows of an earlier run, judged again against the recipes as they are now: an
        # expected outcome that changed is read without running a job. A part whose file is
        # no longer the one that ran has no row here.
        ran = {r["id"]: r for r in earlier["rows"]}
        same = [r for r in records if ran.get(r["id"], {}).get("sha256") == r["sha256"]]
        for record in same:
            rows[record["id"]] = judge(record, row_from(ran[record["id"]]))
        text = write(finished=len(same) == len(records))
        print(text)
        print(f"{len(same)} of {len(records)} parts judged again from {args.rows}")
        print(f"Results in {out}")
        return 0

    def one(record: dict[str, Any]) -> Row:
        row = run_part(record, parts, Path(work), args.import_limit, args.mesh_limit)
        return judge(record, row)

    write(finished=False)
    with tempfile.TemporaryDirectory(prefix="clearfea-families-jobs-") as work:
        with ThreadPoolExecutor(max_workers=max(1, args.jobs)) as pool:
            futures = [(record, pool.submit(one, record)) for record in records]
            for n, (record, future) in enumerate(futures, 1):
                row = rows[record["id"]] = future.result()
                mark = "" if row.judged != NOT else "  <-- not as expected"
                print(
                    f"[{n}/{len(records)}] {row.id}: {row.did} ({row.seconds:.1f} s){mark}",
                    flush=True,
                )
                write(finished=n == len(records))
    text = write(finished=True)
    print()
    print(text)
    print(f"Results in {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
