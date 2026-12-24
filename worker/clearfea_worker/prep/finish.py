# SPDX-License-Identifier: AGPL-3.0-or-later
"""ClearFEA's own child of an import: the hand-over check and ClearFEA's files (M20.2a, ADR-215).

Usage: ``python -m clearfea_worker.prep.finish <job_dir>``, after the engine's geometry worker has
written its report (``out/topology.json``) for the same job folder. The model is read again the
way the engine read it (the engine's own route, as its mesh jobs do), every entity of the report
is verified against it (`handover.py`), and then:

- ``topology.json``: ClearFEA's topology of the model (`geometry.importer.topology`, the function
  the mesh job compares against), with the engine's names, each entity's fingerprint, each face's
  radius, or how sharply it bends without one (`face_bends.py`), and the narrowest gap beside it
  (`face_gaps.py`, both M24.39), and the candidate bonds (M4.2) found on it;
- ``display.bin``: ClearFEA's display tessellation of the verified model, the one it drew before
  the engine (``geometry.importer.tessellate``). The candidate bonds are measured on it, so a
  change of tessellation is a change of the bonds and is a task of its own (ADR-215).

A prepare job (M20.3b, ADR-221) runs the same child on its prepared model (``model.brep``):
``clearfea.json`` then carries ``prepared``, the body names and healing record of the child that
applied the recipe, and the STEP file whose own facts (tolerance, loose faces, validation
properties) the check reports. An import (``import`` in ``clearfea.json``) is refused when the
file holds a solid the kernel could not read, since the model would be missing that body with
nothing to show for it (M20.33, ADR-262), and, before the model is read again, when a reference
in what its bodies are made of or placed by is of the wrong kind, since the model could be
another shape (a hollow body read as a filled one) with nothing to show for it either
(`references.py`, M20.44, ADR-277). An import whose reading imprinted touching bodies (M20.26,
ADR-253) is finished the same way, on the imprinted model, with the file's NS_ names on the
faces they became; ``imprint`` in ``clearfea.json`` is what the reading did, written into
``topology.json`` for every later reading of the file to repeat.

Events go to stdout as JSON lines, as the engine's workers write them (`child.py`). A failure is
an ``error`` event with ``category``, ``cause`` and ``message``.
"""

import json
import math
import sys
import time
import traceback
from pathlib import Path
from types import ModuleType
from typing import Any

from ..geometry.bonds import bond_tolerance, detect_bonds
from ..geometry.display import write_display
from ..geometry.importer import tessellate, topology
from ..geometry.step_entities import wrong_kind_words
from ..spec.geometry_schema import (
    Healing,
    HealingOptions,
    ImportImprint,
    Kernel,
    ScaleChange,
    StepChanges,
    Topology,
    TopologyNamedSelection,
    UnitReading,
)
from ..units import from_si
from . import handover, kernel_facts, references, sharp_edges
from . import report as checks
from .child import emit
from .face_bends import bend_radius
from .face_gaps import WIDEST, FaceGaps, face_gaps
from .fingerprint import body_names, fingerprints

#: Names of the files the engine's geometry worker writes into its out_dir.
ENGINE_REPORT = "topology.json"
#: ClearFEA's part of the job folder, written by the adapter before the children run.
CLEARFEA_INPUT = "clearfea.json"
#: Fields of topology.json that the schema leaves out rather than null.
_LEFT_OUT_WHEN_NONE = (
    "name",
    "radius",
    "bendRadius",
    "gap",
    "gapReach",
    "fingerprint",
    "kernel",
    "bonds",
    "bondTolerance",
    "namedSelections",
    "imprint",
    "leftFor",
    "changes",
    "point",
    "asks",
)


#: The cause of an import refused for a gap in its faces' boundaries (M20.45, ADR-281).
GAP_CAUSE = "faces_do_not_close"


class Failure(Exception):
    def __init__(self, category: str, cause: str, message: str) -> None:
        super().__init__(message)
        self.category = category
        self.cause = cause
        self.message = message


def unread_words(declared: int, unread: int) -> str:
    """What an import says of a file that declares a solid the kernel did not read (M20.33,
    ADR-262): how many of how many, and what to do. The model without them is never offered."""
    if declared == 1:
        counted = "The solid body the file declares could not be read"
    elif unread == 1:
        counted = f"One of the {declared} solid bodies the file declares could not be read"
    else:
        counted = f"{unread} of the {declared} solid bodies the file declares could not be read"
    return (
        f"{counted}: something it is made of is broken or is not what the file says it is, or "
        "the file no longer says where it belongs. ClearFEA does not import a model with a body "
        "left out. The file may have been damaged when it was saved or sent; export it again "
        "from your CAD system, and if the same happens, check that body there."
    )


def gap_words(
    gaps: int, gap: float, at: tuple[float, float, float], share: float, unit: str
) -> str:
    """What an import says of a file whose faces do not close by more than the import takes
    (M20.45, ADR-281): where, how wide in ``unit`` and as a share of the model's size, the
    limit, and what to do. ``gap`` and ``at`` are in metres."""
    # A coordinate to the decimal place of a millionth of the model's size: no round-off is
    # left around zero, and no more digits than the model's size makes worth reading.
    size = from_si(gap / share if share > 0 else gap, unit, "length")
    places = max(0, math.ceil(-math.log10(size * 1e-6))) if size > 0 else 6

    def coordinate(value: float) -> str:
        text = f"{from_si(value, unit, 'length'):.{places}f}"
        text = text.rstrip("0").rstrip(".") if "." in text else text
        return "0" if text in ("-0", "") else text

    where = ", ".join(coordinate(c) for c in at)
    widest = "" if gaps == 1 else f" (the widest of {gaps} such gaps)"
    return (
        f"The faces of this file do not close: near ({where}) {unit} the boundary of a face "
        f"leaves a gap of {from_si(gap, unit, 'length'):.3g} {unit}, {share * 100:.3g} % of the "
        f"model's size{widest}. The STEP reader can close it only by stretching the model's "
        "tolerance across it, so the faces there would not be the surface the file means. "
        f"ClearFEA closes gaps up to {kernel_facts.GAP_LIMIT * 100:g} % of the model's size and "
        "refuses a wider one. Close the faces there in your CAD system, or export the file "
        "again with a tighter tolerance, and upload it again."
    )


def _parallel(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b, strict=True))
    na = sum(x * x for x in a) ** 0.5
    nb = sum(y * y for y in b) ** 0.5
    return abs(dot) / (na * nb) if na > 0 and nb > 0 else 0.0


def face_radius(gmsh: ModuleType, tag: int, kind: str) -> float | None:
    """The radius of a cylinder or a sphere, or the tube radius of a torus; None for others.

    Read from the surface's principal curvatures at the middle of its parameter range, which
    OpenCASCADE evaluates exactly on analytic surfaces. On a torus the tube's curvature is the one
    along the second parameter (OpenCASCADE's V runs round the tube).
    """
    if kind not in ("Cylinder", "Sphere", "Torus"):
        return None
    lo, hi = gmsh.model.getParametrizationBounds(2, tag)
    uv = [(float(lo[0]) + float(hi[0])) / 2, (float(lo[1]) + float(hi[1])) / 2]
    k_max, k_min, d_max, d_min = gmsh.model.getPrincipalCurvatures(tag, uv)
    curvatures = [abs(float(k_max[0])), abs(float(k_min[0]))]
    if kind == "Torus":
        along_v = [float(c) for c in gmsh.model.getDerivative(2, tag, uv)[3:6]]
        directions = [[float(c) for c in d_max[:3]], [float(c) for c in d_min[:3]]]
        curvature = max(
            zip(curvatures, directions, strict=True), key=lambda kd: _parallel(kd[1], along_v)
        )[0]
    else:
        curvature = max(curvatures)
    return 1.0 / curvature if curvature > 0 else None


def named_selections(report: dict[str, Any], topo: Topology) -> list[TopologyNamedSelection]:
    """The CAD file's NS_ names (SPEC 3.1; M20.10d, ADR-231), as the engine read them.

    The engine groups each body whose part is named ``NS_<x>``, and each face the file names
    ``NS_<x>``, under ``<x>`` (its ``cad_named_selections``, dimension 3 or 2), before it gives
    repeated part names their suffixes. Its tags are the model's own, which the hand-over check has
    just verified; a tag the topology lacks is left out, and a name left with no tag is dropped.
    """
    known = {3: {b.tag for b in topo.bodies}, 2: {f.tag for f in topo.faces}}
    out: list[TopologyNamedSelection] = []
    for row in report.get("cad_named_selections") or []:
        dim = int(row.get("dim", 3))
        name = str(row.get("name") or "").strip()
        if dim not in known or not name:
            continue
        tags = sorted({int(t) for t in row.get("tags") or [] if int(t) in known[dim]})
        if tags:
            out.append(
                TopologyNamedSelection(
                    name=name, entity="bodies" if dim == 3 else "faces", tags=tags
                )
            )
    return out


def _dropped_nones(value: Any) -> Any:
    if isinstance(value, dict):
        return {
            k: _dropped_nones(v)
            for k, v in value.items()
            if not (v is None and k in _LEFT_OUT_WHEN_NONE)
        }
    if isinstance(value, list):
        return [_dropped_nones(v) for v in value]
    return value


def document(topo: Topology) -> dict[str, Any]:
    """topology.json's content: the schema leaves an absent name, radius or fingerprint out."""
    return _dropped_nones(topo.model_dump(mode="json", by_alias=True))


def folds_of(gmsh: ModuleType, edges: set[int]) -> tuple[list[sharp_edges.Fold], bool]:
    """The faces of a body of the model loaded in Gmsh that lie on each other (M20.51, ADR-295),
    by the model's own tags, and whether every body was read. The reading never fails the job:
    where it cannot be made, the log says so and none is named."""
    try:
        started = time.monotonic()
        reading = sharp_edges.sharp_edges(
            gmsh,
            sharp_edges.model_size(gmsh),
            limit=sharp_edges.FOLDS_ONLY,
            seconds=sharp_edges.SECONDS,
        )
    except Exception as error:  # noqa: BLE001 - see above
        emit("log", level="warning", text=f"The folds could not be read ({error!r})")
        return [], False
    found = sharp_edges.folds(reading.edges, edges)
    emit(
        "log",
        level="info",
        text=f"Folds: {len(found)}, read in {time.monotonic() - started:.1f} s"
        + ("" if reading.complete else " (not every body: the reading's time ran out)"),
    )
    return found, reading.complete


def gaps_of(gmsh: ModuleType, size: float) -> FaceGaps | None:
    """The narrowest gap beside each face of the model loaded in Gmsh (M24.39, ADR-412), by the
    model's own tags, for the estimate of a mesh before it is made. The search never fails the
    job: where it cannot be made, the log says so and the topology says nothing of gaps. It
    says nothing of them either where the search ran out of time before it found one: a reach with
    no gap would read as a part that has none."""
    try:
        started = time.monotonic()
        found = face_gaps(gmsh, size)
    except Exception as error:  # noqa: BLE001 - see above
        emit("log", level="warning", text=f"The gaps between faces could not be read ({error!r})")
        return None
    emit(
        "log",
        level="info",
        text=f"Gaps: {len(found.gaps)} faces have one, found in {time.monotonic() - started:.1f} s"
        + (
            ""
            if found.reach >= WIDEST * size
            else f" (the search's time ran out: every gap under {found.reach:.3g} m was found)"
        ),
    )
    return found if found.gaps or found.reach >= WIDEST * size else None


def finish(job_dir: Path) -> dict[str, Any]:
    import gmsh

    from mesh0_mesher.models import HealingSettings
    from mesh0_mesher.worker.geometry_io import init_gmsh, load_geometry
    from mesh0_mesher.worker.geometry_worker import gmsh_rows

    engine_input = json.loads((job_dir / "input.json").read_text())
    ours = json.loads((job_dir / CLEARFEA_INPUT).read_text())
    engine_out = Path(engine_input["out_dir"])
    out_dir = Path(ours["out_dir"])
    report = json.loads((engine_out / ENGINE_REPORT).read_text())
    healing = HealingSettings.model_validate(engine_input["healing"])
    unit = UnitReading.model_validate(ours["unit"])
    scaling = float(ours["scaling"])
    options = (
        HealingOptions.model_validate(ours["healing"]) if ours.get("healing") else checks.NO_HEALING
    )
    #: Set by a prepare job (`preparing.py`): the model is its recipe's, read from model.brep.
    prepared = ours.get("prepared")
    if ours.get("import"):
        # An import holds the file to the kind of every reference its bodies are made of and
        # placed by (M20.44, ADR-277), before anything is compared with what the engine read: a
        # reference of the wrong kind can make the engine and Gmsh read different models.
        # The check never fails an import itself: where it cannot read the file's records,
        # the import goes on as it did before it (second reading of ADR-277).
        step = Path(prepared["facts_path"] if prepared else engine_input["source_path"])
        try:
            wrong = references.wrong_kinds(step)
        except Exception as error:  # noqa: BLE001 - see above
            wrong = []
            emit(
                "log",
                level="warning",
                text=f"The kinds of the file's references could not be checked ({error!r})",
            )
        if wrong:
            raise Failure("user_fault", "step_unreadable", wrong_kind_words(wrong))

    init_gmsh(threads=1)
    try:
        gmsh.model.add("clearfea")
        emit(
            "progress",
            progress=0,
            phase="check",
            message="Reading the model again for the hand-over check",
        )
        notes = load_geometry(
            engine_input["source_path"],
            healing,
            log=lambda text, level="info": None,
            route=report.get("kernel"),
            threads=1,
        )
        problems = handover.mismatches(report, gmsh_rows(notes), float(report["diagonal"]))
        if problems:
            raise Failure(
                "platform_fault",
                "handover_mismatch",
                "The engine's report of this import does not describe the model ClearFEA read "
                f"again ({len(problems)} differences, first: {problems[0]}). This is a fault in "
                "ClearFEA, not in your file; the import uses no solver time. Try the upload again "
                "later.",
            )
        emit(
            "log",
            level="info",
            text=f"Hand-over verified: {len(report['bodies'])} bodies, "
            f"{len(report['faces'])} faces, {len(report['edges'])} edges, "
            f"{len(report['vertices'])} vertices within {handover.RTOL:g}",
        )

        topo = topology(gmsh, unit, scaling)
        kernel = report.get("kernel") or {}
        if kernel.get("ocp") and kernel.get("occt"):
            topo.software.kernel = Kernel(ocp=str(kernel["ocp"]), occt=str(kernel["occt"]))
        prints = fingerprints(report)
        # A prepared model's BREP file holds no part names: the recipe's child kept them.
        names = (
            {int(t): n for t, n in prepared["names"].items()}
            if prepared
            else body_names(report["bodies"])
        )
        for body in topo.bodies:
            body.name = names.get(body.tag)
            body.fingerprint = prints["bodies"].get(body.tag)
        for face in topo.faces:
            face.fingerprint = prints["faces"].get(face.tag)
            face.radius = face_radius(gmsh, face.tag, face.gmsh_type)
            if face.radius is None and face.gmsh_type != "Plane":
                face.bend_radius = bend_radius(gmsh, face.tag, topo.size)
        for edge in topo.edges or []:
            edge.fingerprint = prints["edges"].get(edge.tag)

        # The check report, the sweep classes and the small features (SPEC 3.2, 4.10, 4.5; M20.2b).
        emit("progress", progress=30, phase="check", message="Checking the geometry")
        sweeps = {int(b["tag"]): b.get("sweep") for b in report["bodies"]}
        for body in topo.bodies:
            body.sweep = checks.sweep_of(sweeps.get(body.tag))
        if prepared:
            # The file's own facts come from the STEP file, as at its import; the healing record
            # is the heal step's (the model as the kernel read the file, and as healed).
            facts = kernel_facts.read(
                Path(prepared["facts_path"]),
                float(prepared["facts_scale"]),
                changed=bool(prepared["changed"]),
                loose_left_out=bool(prepared.get("loose_left_out")),
                whole=bool(ours.get("import")),
            )
            topo.healing = Healing(
                options=options,
                before=checks.counts(prepared["healing"]["before"]),
                after=checks.counts(prepared["healing"]["after"]),
            )
        else:
            facts = kernel_facts.read(
                Path(engine_input["source_path"]),
                float(report["scale_applied"]),
                whole=bool(ours.get("import")),
            )
            topo.healing = checks.healing_record(
                options,
                report,
                checks.counts(
                    {"bodies": topo.bodies, "faces": topo.faces, "edges": topo.edges or []}
                ),
            )
        if facts.solids_unread:
            raise Failure(
                "user_fault",
                "step_unreadable",
                unread_words(facts.solids_declared, facts.solids_unread),
            )
        if facts.gap_at is not None and facts.gap_share > kernel_facts.GAP_LIMIT:
            raise Failure(
                "user_fault",
                GAP_CAUSE,
                gap_words(
                    facts.gaps,
                    facts.gap,
                    facts.gap_at,
                    facts.gap_share,
                    unit.detected_unit or "mm",
                ),
            )
        # The engine's report of a prepared model numbers it as the model's own tags. A short edge
        # the topology leaves out (a gap's edge, M20.45) is named neither on the check's row nor
        # in the small-feature list: neither can show it.
        edge_tags = {edge.tag for edge in topo.edges or []}
        folds, folds_read = folds_of(gmsh, edge_tags)
        topo.check = checks.check_report(
            report,
            facts,
            topo.healing,
            own_tags=bool(prepared),
            edges=edge_tags,
            folds=folds,
            folds_read=folds_read,
        )
        topo.small_features = checks.small_features(report, edge_tags)
        gaps = gaps_of(gmsh, topo.size)
        if gaps is not None:
            topo.gap_reach = gaps.reach
            for face in topo.faces:
                face.gap = gaps.gaps.get(face.tag)
        # A recipe's model file (BREP) holds no names, so the engine reads none there and its
        # preparation lists none; a setup takes them from the import's (ADR-231). An import that
        # imprinted its model has them from the child that did (M20.26).
        kept = (prepared or {}).get("named_selections")
        topo.named_selections = named_selections(
            report if kept is None else {"cad_named_selections": kept}, topo
        )
        blocking = [row.check for row in topo.check.checks if row.blocks]
        asking = any(row.asks for row in topo.check.checks)
        emit(
            "log",
            level="warning" if blocking or asking else "info",
            text="Geometry check: "
            + ", ".join(f"{row.check} {row.count}" for row in topo.check.checks if row.count)
            + (f"; blocked by {', '.join(blocking)}" if blocking else "")
            if any(row.count for row in topo.check.checks)
            else "Geometry check: nothing found",
        )

        try:
            ordered = tessellate(gmsh, topo.size)
        except Exception as error:
            raise Failure(
                "user_fault",
                "tessellation_failed",
                "Gmsh could not draw the faces of this part. The geometry may have faces "
                f"that are broken or too small; repair them in your CAD system. ({error})",
            ) from None
        emit(
            "progress",
            progress=50,
            phase="bonds",
            message="Finding touching faces of different bodies",
        )
        # SPEC 7.1's detection tolerance: the default, or the one Re-detect asks (M20.13a).
        asked = ours.get("bond_tolerance")
        topo.bond_tolerance = float(asked) if asked is not None else bond_tolerance(topo.size)
        # What the reading did about touching bodies (M20.26): absent where it was not asked (a
        # geometry imported before, read as it was then).
        imprint = ours.get("imprint")
        if imprint is not None:
            topo.imprint = ImportImprint.model_validate(
                {"tolerance": bond_tolerance(topo.size), **imprint}
            )
        topo.bonds = detect_bonds(gmsh, topo.faces, ordered, topo.bond_tolerance)
        # What a preparation's defeature and scale steps changed (M20.10i, M20.14): the matcher
        # between preparations follows it. A scale's record is its factor alone.
        changes = (prepared or {}).get("changes")
        if changes:
            topo.changes = [
                ScaleChange.model_validate(c) if "factor" in c else StepChanges.model_validate(c)
                for c in changes
            ]
    finally:
        gmsh.finalize()

    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "topology.json").write_text(json.dumps(document(topo)), encoding="utf-8")
    triangles = write_display(out_dir / "display.bin", ordered)
    return {
        "bodies": len(topo.bodies),
        "faces": len(topo.faces),
        "triangles": triangles,
        "size": topo.size,
        "bbox": topo.bbox,
    }


def main(argv: list[str]) -> int:
    job_dir = Path(argv[1])
    try:
        summary = finish(job_dir)
    except Failure as failure:
        emit("error", error=failure.message, category=failure.category, cause=failure.cause)
        return 3
    except Exception as error:  # reported to the parent, which fails the job as a platform fault
        emit("error", error=f"{type(error).__name__}: {error}", traceback=traceback.format_exc())
        return 2
    emit("result", **summary)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
