# SPDX-License-Identifier: AGPL-3.0-or-later
"""The repair cases of SPEC 19.5 (M20.9b, ADR-236): automatic repair against repair Off.

    cd verification && uv run --project ../worker --locked python -m harness.repair \
        [--out DIR] [--all] [--file PATH ...] [G03 I01 ...]

Each part is imported through ClearFEA's adapter and meshed twice through the mesh job's own
path (`prep.meshing.mesh_preparation`, both child processes, the hand-over checks and the quality
gate of SPEC 4.3), at the import's size / 25 (its diagonal), second order: once
with repair Off and once Automatic. The parts are the benchmark parts of the corpus (G03, I01, A06,
C04: the four of the engine's seven that are committed with it), or every corpus part with
--all, and any STEP file given with --file.

A row holds when:

- the repaired mesh is never worse than the mesh with repair Off by SPEC 4.11's rule on the
  finished meshes: no more elements outside the limits that block a run, a verdict no worse, and
  no more elements outside any limit, unless the re-mesh with a finer size was kept and took the
  mesh from blocking a run to not (the rule's one stated exception);
- a mesh that repair did not change (nothing to repair, no step kept, or not kept) is, byte for
  byte, the mesh with repair Off.

The Off mesh's SHA-256 is printed so that it can be compared with the same part meshed by the
commit before (the exit's "with repair Off the mesh is that of the step before, exactly").

It prints the table and writes it as `results.md` and `results.json` to --out (default: a new
temporary folder, named on exit). Exit status 1 when a row does not hold; a part that does not
import or mesh with repair Off is listed and does not count.
"""

import argparse
import hashlib
import json
import shutil
import sys
import tempfile
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
CORPUS = ROOT / "verification" / "corpus"
#: The benchmark parts of the corpus (SPEC 19.5's repair cases).
BENCHMARK = ("G03", "I01", "A06", "C04")
#: The import's size over this is the global element size.
SIZE_DIVISOR = 25
ORDER = ("pass", "warn", "fail")


@dataclass
class Mesh:
    elements: int | None = None
    verdict: str = ""
    failed: int = 0
    warned: int = 0
    sha256: str = ""
    seconds: float = 0.0
    error: str = ""
    repair: dict[str, Any] = field(default_factory=dict)


@dataclass
class Row:
    part: str
    file: str
    error: str = ""
    off: Mesh | None = None
    automatic: Mesh | None = None
    holds: bool | None = None
    why: str = ""


def holds(off: Mesh, auto: Mesh) -> tuple[bool, str]:
    """SPEC 4.11's never-worse rule on the two finished meshes, and identity when unchanged."""
    record = auto.repair
    outcome = record.get("outcome", "")
    if outcome in ("nothing_to_repair", "unchanged", "not_kept", "no_tetrahedra"):
        if auto.sha256 != off.sha256:
            return False, f"repair {outcome} but the mesh differs from the one with repair Off"
        return True, ""
    remesh = any(
        o.get("name") == "finer_remesh" and o.get("kept") for o in record.get("operators") or []
    )
    if auto.failed > off.failed:
        return False, f"{auto.failed} elements block a run, {off.failed} with repair Off"
    if ORDER.index(auto.verdict) > ORDER.index(off.verdict):
        return False, f"verdict {auto.verdict}, {off.verdict} with repair Off"
    if auto.failed + auto.warned > off.failed + off.warned and not (
        remesh and off.verdict == "fail" and auto.verdict != "fail"
    ):
        return False, (
            f"{auto.failed + auto.warned} elements outside a limit, "
            f"{off.failed + off.warned} with repair Off"
        )
    return True, ""


def mesh_once(step: Path, reference: Any, work: Path, automatic: bool) -> Mesh:
    from clearfea_worker.prep import meshing
    from clearfea_worker.prep.repairing import OFF, Repair

    out = Mesh()
    t0 = time.monotonic()
    try:
        made = meshing.mesh_preparation(
            step,
            reference,
            work,
            scaling=reference.scaling,
            size=reference.size / SIZE_DIVISOR,
            unit="mm",
            order=2,
            repair=Repair() if automatic else OFF,
        )
    except Exception as exc:  # noqa: BLE001 - every refusal is a row
        out.error = f"{type(exc).__name__}: {str(getattr(exc, 'message', exc))[:160]}"
        return out
    out.seconds = round(time.monotonic() - t0, 1)
    quality = made.result.quality
    gate = quality.gate
    out.elements = made.result.elements
    out.verdict = str(getattr(gate.verdict, "value", gate.verdict))
    out.failed, out.warned = gate.failed_elements, gate.warned_elements
    out.sha256 = hashlib.sha256((work / "mesh.bin").read_bytes()).hexdigest()
    if quality.repair is not None:
        out.repair = quality.repair.model_dump(mode="json", by_alias=True, exclude_none=True)
    return out


def run_part(part: str, step: Path, work: Path) -> Row:
    from clearfea_worker.prep import importing
    from clearfea_worker.spec.geometry_schema import Topology

    name = step.relative_to(CORPUS) if step.is_relative_to(CORPUS) else step
    row = Row(part=part, file=str(name))
    folder = work / part
    try:
        importing.import_geometry(step, folder / "import", None)
    except Exception as exc:  # noqa: BLE001 - every refusal is a row
        row.error = f"import: {type(exc).__name__}: {str(getattr(exc, 'message', exc))[:160]}"
        return row
    reference = Topology.model_validate_json((folder / "import" / "topology.json").read_bytes())
    row.off = mesh_once(step, reference, folder / "off", automatic=False)
    if row.off.error:
        row.error = f"mesh with repair Off: {row.off.error}"
        return row
    row.automatic = mesh_once(step, reference, folder / "automatic", automatic=True)
    if row.automatic.error:
        row.holds, row.why = False, f"mesh with automatic repair: {row.automatic.error}"
        return row
    row.holds, row.why = holds(row.off, row.automatic)
    shutil.rmtree(folder, ignore_errors=True)
    return row


def table(rows: list[Row]) -> str:
    lines = [
        "| Part | Off: elements, verdict, blocking / warned | Automatic: elements, verdict, "
        "blocking / warned | Repair | Targets before / after | Holds | Off mesh SHA-256 |",
        "|---|---|---|---|---|---|---|",
    ]
    for r in rows:
        if r.error:
            lines.append(f"| {r.part} | {r.error} | | | | not counted | |")
            continue
        off, auto = r.off, r.automatic
        assert off is not None and auto is not None
        rec = auto.repair
        lines.append(
            f"| {r.part} | {off.elements:,} {off.verdict} {off.failed}/{off.warned} | "
            + (
                auto.error
                if auto.error
                else f"{auto.elements:,} {auto.verdict} {auto.failed}/{auto.warned}"
            )
            + f" | {rec.get('outcome', '')} | {rec.get('before', '')} / {rec.get('after', '')} | "
            + ("yes" if r.holds else f"**no**: {r.why}")
            + f" | {off.sha256[:12]} |"
        )
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="harness.repair", description=__doc__.splitlines()[0])
    parser.add_argument("parts", nargs="*", help="corpus part ids (default: the benchmark parts)")
    parser.add_argument("--all", action="store_true", help="every part of the corpus")
    parser.add_argument("--file", action="append", default=[], type=Path, help="a STEP file")
    parser.add_argument("--out", type=Path, default=None)
    args = parser.parse_args(argv)
    sys.path.insert(0, str(ROOT / "verification"))
    from harness.corpus import corpus_files

    only = None if args.all else set(args.parts or ([] if args.file else BENCHMARK))
    files = (
        []
        if only == set()
        else [
            (part if key == "step" else f"{part}-{key}", path)
            for part, key, path in corpus_files(only)
            if path.suffix.lower() == ".step"
        ]
    )
    files += [(path.stem, path.resolve()) for path in args.file]
    out = args.out or Path(tempfile.mkdtemp(prefix="clearfea-repair-"))
    out.mkdir(parents=True, exist_ok=True)
    rows = []
    for part, path in files:
        row = run_part(part, path, out / "work")
        print(table([row]).splitlines()[-1], flush=True)
        rows.append(row)
    text = table(rows)
    (out / "results.md").write_text(text + "\n")
    (out / "results.json").write_text(json.dumps([asdict(r) for r in rows], indent=1))
    print(text)
    print(f"Results in {out}")
    counted = [r for r in rows if not r.error]
    broken = [r for r in counted if not r.holds]
    print(
        f"{len(counted) - len(broken)} of {len(counted)} parts hold; "
        f"{len(rows) - len(counted)} not counted"
    )
    return 1 if broken else 0


if __name__ == "__main__":
    raise SystemExit(main())
