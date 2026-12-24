# SPDX-License-Identifier: AGPL-3.0-or-later
"""The mesh job through the engine (SPEC 4.9, 3.8 rule 5, 4.8; M20.4b, ADR-223).

The engine meshes; ClearFEA decides what it is asked and checks what it hands back. Two children,
each given the job folder (``out_dir / "engine"`` by default):

1. `mesh_engine.py` reads the preparation's model, checks it against the preparation's
   ``topology.json`` (Gmsh's own read, then the engine's own read before it meshes) and runs
   the engine's mesh worker on it;
2. `mesh_finish.py` reads the engine's ``mesh.msh``, checks the hand-over and writes ClearFEA's
   ``mesh.bin`` and ``display.bin`` with the quality summary.

The model is the preparation's: for a first preparation the STEP file, read as its import read
it (the same scale, the same healing options, through the engine's kernel); for a preparation a
recipe made (M20.3b) its ``model.brep``, read as the prepare job's own check read it.

A setup without the sizing set passes to the engine as M20.4b passed it (ADR-223): the global
size as the largest element, the element order and the local sizes on bodies, faces and edges,
growing away from the entity as before; no curvature or proximity capture. With the sizing set
(M20.4c, ADR-226) `sizing.global_sizes` works out the maximum (entered, or from fineness), the
minimum, the curvature angle, the growth, proximity capture and the volume algorithm, all handed to
the engine as manual settings; edge divisions and regions of influence are the engine's own
controls. A local size on bodies is set inside the bodies only, by ClearFEA's child beside the
engine's fields, since the engine's own body control grades out into the bodies around; so are
sizes on vertices (found by where they are), gap refinement per face pair and hard sizes
(`mesh_engine.py`). The engine's size floor stays off.
With the method set (M20.8a, ADR-234) a quadratic mesh may sweep bodies with 20-node hexahedra,
held to SPEC 4.10's rules by `sweeping.py`; every other body is meshed with tetrahedra as before,
and every body says which it got and why. The engine's per-body cap stays its own ceiling
(1,000,000 tetrahedra), under ClearFEA's own limit for the whole mesh.

With automatic repair (M20.9b, ADR-236) the engine's repair stage runs between the linear mesh and
the quadratic step, held to SPEC 4.11 by `repairing.install`. When it changed the mesh, the same
job is meshed again without it, and the repaired mesh is delivered only when it is never worse
by the quality gate than that one (`repairing.never_worse`); otherwise the mesh without repair
is, exactly as repair off would have made it. A crash or an overrun of the repair's re-mesh with
a finer size costs that operator only: the job is meshed again without it.

A finished mesh with a body more than `volumes.VOLUME_LIMIT` off its geometry's volume is refused
(M20.39, ADR-269). A linear mesh follows a curved face at its corners only, so a body that is
mostly round loses more of itself at linear elements' automatic curvature angle than every other
body does: such a mesh, made at the automatic angle, is meshed once more at the angle its
measured difference asks for (`finer_linear_angle`, M20.42, ADR-272) before the check judges it.
"""

import dataclasses
import json
import math
import re
import shutil
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from ..geometry.importer import ImportFailure
from ..geometry.step_units import StepFormatError, detect_length_unit
from ..meshing.mesher import (
    ELEMENTS_PER_SIZE_CUBED,
    MAX_ELEMENTS,
    LocalSize,
    MeshFailure,
    MeshOutput,
    _graded,
    check_local,
    check_size,
    no_extent,
)
from ..spec.geometry_schema import Topology
from ..spec.simulation_schema import MeshResult, Reason
from ..units import from_si
from . import allow, child, counting, evidence, importing, repairing, sweeping, volumes
from .counting import WHOLE_MODEL
from .finish import document
from .mesh_engine import (
    CROSSINGS,
    FOLDED,
    MESH_INPUT,
    MISMATCH,
    PROXIMITY,
    REFUSED,
    SHARP_EDGES,
    THIN_WALLS,
)
from .preparing import PrepareFailure, imported_model, prepared_healing
from .repairing import OFF, Repair
from .report import NO_HEALING, options_on
from .sizing import (
    CURVATURE_ANGLE_RANGE,
    LEGACY_GROWTH,
    LEGACY_LOCAL_GROWTH,
    Divisions,
    Gap,
    GlobalSizes,
    Region,
    Sizing,
    blend_distance,
    engine_minimum,
    global_sizes,
    legacy,
)
from .sweeping import (
    Methods,
    engine_methods,
    linear_rows,
    shared_rows,
    sharing,
    swept_but_shared,
)

#: The folder, in the mesh job's folder, where a first preparation whose import imprinted it has
#: its model made again (M20.26).
IMPORTED_FOLDER = "imported"
#: ClearFEA's child that checks the model and runs the engine's mesh worker on it.
ENGINE = "clearfea_worker.prep.mesh_engine"
#: ClearFEA's child that checks the engine's mesh and writes ClearFEA's files.
FINISH = "clearfea_worker.prep.mesh_finish"
#: The engine's per-body cap of tetrahedra, at the ceiling it allows (its part_cap module).
ENGINE_TETS_PER_BODY = 1_000_000
#: How many times a mesh job meshes again without the narrow gaps, or without proximity capture,
#: on the bodies over the limit (M20.25, ADR-248): the engine names the bodies it checked, which
#: may not be all of them, and a body may need both steps; or with a thin curved wall's faces
#: sized so that their elements stay inside it, when without its gap they crossed (M20.47).
PROXIMITY_TRIES = 6
#: How long the repair's re-mesh with a finer size may run before it is given up (SPEC 4.11:
#: every operator under a time budget); the job is then meshed again without that operator.
REMESH_BUDGET_S = 300.0
#: Gmsh's own ratio between neighbouring element sizes, which setups without the sizing set keep.
GLOBAL_GROWTH = LEGACY_GROWTH
#: The ratio that gives a local size's zone, without the sizing set, the extent the mesher before
#: the engine gave it: (global - local) / 0.2 (ADR-045); the engine's zone is
#: (global - local) / (growth - 1).
LOCAL_GROWTH = LEGACY_LOCAL_GROWTH
#: What the message says when a geometry imported before the engine does not read the same
#: (ADR-210 reading 7).
IMPORTED_BEFORE = (
    "This geometry was imported by an earlier version of the workbench; upload the file again."
)
#: Gmsh's words when the volume mesher cannot recover a face's triangles, and the face's tag.
_BOUNDARY_FAILED = re.compile(r"Invalid boundary mesh \(overlapping facets\) on surface (\d+)")
#: The engine's words for the same failure with every surface it names, and for elements that came
#: out flat (`failed_place`).
BOUNDARY_FACES = re.compile(r"Invalid boundary mesh \(overlapping facets\) on((?: surface \d+)+)")
FLAT_ELEMENTS = re.compile(
    r"(\d+) tetrahedr(?:on has|a have) zero volume \(degenerate flat element \d+ in volume (\d+) "
    r"at \(([^()]+)\)\)"
)
#: The engine's errors that are faults in code, never in a geometry or its settings.
_CODE_ERRORS = (
    "AssertionError",
    "AttributeError",
    "ImportError",
    "IndexError",
    "KeyError",
    "ModuleNotFoundError",
    "NameError",
    "TypeError",
    "UnboundLocalError",
    "ValidationError",
)

Events = Callable[[dict[str, Any]], None]
SCOPES = {"bodies": ("body", 3), "faces": ("face", 2), "edges": ("edge", 1)}


def _length(value: float, unit: str) -> str:
    return f"{from_si(value, unit, 'length'):.3g} {unit}"


def engine_settings(
    size: float | GlobalSizes,
    order: int,
    local: tuple[LocalSize, ...],
    healing: dict[str, Any],
    *,
    divisions: tuple[Divisions, ...] = (),
    regions: tuple[Region, ...] = (),
    edge_lengths: dict[int, float] | None = None,
    methods: Methods | None = None,
    bodies: tuple[int, ...] = (),
    repair: Repair = OFF,
) -> dict[str, Any]:
    """The engine's MeshSettings, sizes in metres (pure). ``size``: the global sizes, or the
    global size of a setup without the sizing set, which is asked for as M20.4b asked it.
    ``edge_lengths`` (metres, by tag) set each divided edge's element length. ``methods``: the
    method set (M20.8a) of the model's ``bodies``; a quadratic mesh in which any body may be swept
    is the engine's hexahedral job, every body it cannot sweep, or that keeps tetrahedra, meshed
    with tetrahedra. ``repair``: automatic repair (M20.9b), off unless asked."""
    sizes = size if isinstance(size, GlobalSizes) else legacy(size)
    lengths = edge_lengths or {}
    controls = [
        {
            "name": item.text,
            "kind": SCOPES[item.scope][0],
            "entities": [{"dim": SCOPES[item.scope][1], "tag": tag} for tag in item.tags],
            "element_size": item.size,
            "growth_rate": sizes.local_growth,
        }
        for item in local
        # Local sizes on bodies and vertices are ClearFEA's own fields (`mesh_engine.py`).
        if item.tags and item.scope in ("faces", "edges")
    ]
    # Each divided edge on its own: its element length is its length over the count.
    controls += [
        {
            "name": f"{division.count} divisions",
            "kind": "edge",
            "entities": [{"dim": 1, "tag": tag}],
            "element_size": lengths[tag] / division.count,
            "growth_rate": sizes.local_growth,
            "num_divisions": division.count,
        }
        for division in divisions
        for tag in division.tags
    ]
    zones = [
        {
            "name": f"{region.shape} region",
            "shape": region.shape,
            "center": list(region.centre),
            "radius": region.radius or 0.0,
            "size": list(region.extents or (0.0, 0.0, 0.0)),
            "element_size": region.size,
            "transition_thickness": blend_distance(region.size, sizes.max_size, sizes.local_growth),
        }
        for region in regions
    ]
    if sizes.sizing_set:
        engine_local = [c["element_size"] for c in controls] + [z["element_size"] for z in zones]
    else:
        # As M20.4b: only below the smallest local size, so that no local size is held up by it.
        engine_local = [item.size for item in local if item.tags]
        engine_local += [c["element_size"] for c in controls if c.get("num_divisions")]
        engine_local += [z["element_size"] for z in zones]
    swept = sweeps(methods, order, bodies)
    global_settings: dict[str, Any] = {
        "element_type": "hexahedral" if swept else "tetrahedral",
        "element_order": order,
        "size_mode": "manual",
        "max_size": sizes.max_size,
        "min_size": engine_minimum(sizes, engine_local),
        "growth_rate": sizes.growth,
        "capture_curvature": sizes.curvature_angle is not None,
        "capture_proximity": sizes.cells_across is not None,
        "size_floor_from_defeature": False,
        "algorithm_2d": "frontal_delaunay",
        "algorithm_3d": sizes.algorithm,
        "high_order_optimize": "none",
        "deterministic": sizes.deterministic,
        "threads": 1,
        "wrap": False,
        **repair.engine(),
    }
    if sizes.sizing_set:
        # The angle as worked out here, never the engine's automatic one.
        global_settings["curvature_auto"] = False
        if sizes.curvature_angle is not None:
            global_settings["curvature_normal_angle"] = sizes.curvature_angle
        if sizes.cells_across is not None:
            global_settings["proximity_cells_across"] = sizes.cells_across
    if swept:
        # One-to-one sweeps of 20-node hexahedra (SPEC 4.10): the engine's automatic method, which
        # gives every body it cannot sweep tetrahedra with the reason.
        global_settings["hex_method"] = "auto"
        global_settings["serendipity"] = True
    settings: dict[str, Any] = {
        "global_settings": global_settings,
        "healing": healing,
        "sizing_controls": controls,
    }
    if zones:
        settings["refinement_regions"] = zones
    if swept and methods is not None:
        keep = engine_methods(methods, bodies)
        if keep:
            settings["hex_methods"] = keep
    return settings


def sweeps(methods: Methods | None, order: int, bodies: tuple[int, ...]) -> bool:
    """Whether the engine is asked to sweep: some body may be swept, and the mesh is quadratic
    (ADR-210 reading 1). Pure."""
    return methods is not None and order == 2 and methods.sweeps_any(bodies)


def body_sizes(local: tuple[LocalSize, ...]) -> list[dict[str, Any]]:
    """The local sizes on bodies, which ClearFEA's child adds beside the engine's fields (pure).

    The engine's body control grades its size out into whatever touches the body; a local size
    on bodies has always meant that size inside the bodies and on their faces only (ADR-045), so
    `mesh_engine.inside_bodies` sets it as the mesher before the engine did."""
    return [
        {"bodies": list(item.tags), "size": item.size}
        for item in local
        if item.tags and item.scope == "bodies"
    ]


def _engine_failure(
    outcome: child.Outcome, reference: Topology, size_text: str, job_dir: Path | None = None
) -> Exception:
    error = outcome.error or {}
    text = str(error.get("error") or "")
    if error.get("category") in ("user_fault", "platform_fault"):
        return MeshFailure(str(error["category"]), str(error.get("cause")), text)
    if text.startswith(REFUSED):
        # A control of the sizing set that does not fit the model (M20.4c).
        return MeshFailure("user_fault", "sizing_refused", text.split(": ", 1)[-1])
    if text.startswith(FOLDED):
        # A body whose faces lie on each other, refused before it is meshed (M20.51, ADR-295).
        return MeshFailure("user_fault", FOLDED_CAUSE, text.split(": ", 1)[-1])
    if text.startswith(MISMATCH):
        if reference.software.kernel is None:
            return MeshFailure("platform_fault", "imported_before_engine", IMPORTED_BEFORE)
        return MeshFailure(
            "platform_fault",
            "topology_mismatch",
            f"The model read for meshing differs from the geometry's topology ({text}). This is "
            "a fault in ClearFEA, not in your geometry; the mesh uses no solver time.",
        )
    if error.get("part_cap"):
        rows = error["part_cap"]
        worst = max(rows, key=lambda row: float(row.get("elements") or 0))
        unit = _job_unit(job_dir)
        return MeshFailure(
            "user_fault",
            "mesh_too_large",
            too_large_words(
                rows,
                text,
                reference,
                size_text,
                wall_words(_thin_walls(job_dir), reference, worst.get("body"), unit)
                or narrow_gaps(job_dir, reference, worst.get("body")),
                _proximity_off(job_dir),
                bool(_job_input(job_dir).get("localSizes")),
            ),
        )
    if not text:
        return importing.PlatformFault(
            "engine_crashed",
            f"The meshing engine stopped without a result (exit code {outcome.returncode}). "
            f"This is a fault in ClearFEA; the mesh uses no solver time. {evidence.ANOTHER_MESH}",
        )
    if text.split(":", 1)[0] in _CODE_ERRORS:
        return importing.PlatformFault("engine_error", f"The meshing engine failed: {text}")
    if tip := sharp_tip(text, reference):
        return MeshFailure(
            "user_fault",
            "sharp_tip",
            f"The part could not be meshed at the sharp tip of face {tip}, a point where a cone "
            "closes. The mesher cannot fill a solid cone up to a sharp tip, and another mesh "
            "size does not help. Cut the tip off flat or round it in your CAD system (a tenth "
            "of a millimetre is enough), then upload the file again.",
        )
    if wall := crossed_wall(job_dir, reference):
        # The two sides of a thin curved wall crossed (M20.47, ADR-284).
        return MeshFailure(
            "user_fault",
            "mesher_failed",
            f"The part could not be meshed with a mesh size of {size_text}: {wall}",
        )
    sharp = _sharp_edges(job_dir)
    near = [int(f) for f in error.get("nearFaces") or []]
    if place := failed_place(text, reference, _job_unit(job_dir), sharp=sharp, near=near):
        # The same refusal, with where the mesher stopped (M20.32, ADR-259) and what to do there
        # (M20.51, ADR-295).
        return MeshFailure(
            "user_fault",
            "mesher_failed",
            f"The part could not be meshed with a mesh size of {size_text}: {place}. "
            + place_advice(text, reference, sharp),
        )
    return MeshFailure(
        "user_fault",
        "mesher_failed",
        f"The part could not be meshed with a mesh size of {size_text}. Try a smaller mesh size; "
        "if that fails too, the geometry may have faces that are broken or very small, which "
        "you can repair in your CAD system.",
    )


def _about(count: int) -> str:
    """A count to two significant figures, as an estimate is written."""
    if count < 100:
        return f"{count:,}"
    step = 10 ** (len(str(int(count))) - 2)
    return f"{round(count / step) * step:,}"


def _times(count: int, limit: int) -> str:
    ratio = count / limit
    if ratio < 1.05:
        return f"just over the {limit:,}"
    return f"{ratio:.1f} times the {limit:,}" if ratio < 10 else f"{ratio:,.0f} times the {limit:,}"


def _small_features_on(reference: Topology, body: int) -> int:
    """How many of the import's small features (short edges, small and sliver faces) are on
    ``body``."""
    faces = {f.tag for f in reference.faces if body in f.bodies}
    edges = {e.tag for e in reference.edges or [] if set(e.faces) & faces}
    return sum(
        1
        for s in reference.small_features or []
        if (s.kind == "short_edge" and s.tag in edges)
        or (s.kind in ("small_face", "sliver_face") and s.tag in faces)
    )


def _job_input(job_dir: Path | None) -> dict[str, Any]:
    """The mesh job's own file (`write_job`), or nothing."""
    if job_dir is None:
        return {}
    try:
        ours = json.loads((job_dir / MESH_INPUT).read_text())
    except (OSError, ValueError):
        return {}
    return ours if isinstance(ours, dict) else {}


def _proximity_off(job_dir: Path | None) -> set[int]:
    """The bodies the mesh job meshed again with proximity capture off (M20.25)."""
    return {int(b) for b in _job_input(job_dir).get("proximityOff", [])}


#: Where a coarser mesh is set (SPEC 4.2; the Mesh panel's Settings and its Advanced fields).
COARSER = "a lower fineness, or a larger Global size under Advanced, in the mesh's Settings"


def too_large_words(
    rows: list[dict[str, Any]],
    text: str,
    reference: Topology,
    size_text: str,
    advice: str | None = None,
    proximity_off: set[int] | frozenset[int] = frozenset(),
    local_sizes: bool = False,
) -> str:
    """What a mesh refused as too large says (M20.40, ADR-270; SPEC 4.6): the count, the limit and
    how far over it, whether the count was made before the volume mesh (from the surface mesh: the
    engine's count of a body or ClearFEA's, or each body's added up for the whole model,
    `counting`) or on it, what makes the count where the job can
    tell, and the usual remedies. ``rows`` are the engine's rows of the bodies over its per-body
    limit, or one row of the whole model (`counting.WHOLE_MODEL`); ``text`` the engine's error;
    ``advice`` what `gap_words` says about proximity capture; ``proximity_off`` the bodies meshed
    again with proximity capture off; ``local_sizes`` whether the mesh has a local size of any
    kind, which is then named as a cause and its remedy first. Pure."""
    names = {b.tag: b.name for b in reference.bodies if b.name}
    several = len(reference.bodies) > 1
    first = rows[0]
    if first.get(WHOLE_MODEL):
        total, limit = int(first["elements"]), int(first["cap"])
        listed = [
            f"{names.get(int(b), f'Body {b}')} (about {_about(int(n))})"
            for b, n in first.get("bodies", [])[:3]
        ]
        return (
            f"With a mesh size of {size_text}, the {len(first.get('bodies', []))} bodies of this "
            f"model would get about {_about(total)} elements together, "
            f"{_times(total, limit)} "
            "ClearFEA meshes in one model (counted from their surface meshes, before any volume "
            f"mesh was made). The largest: {', '.join(listed)}. Suppress the bodies the analysis "
            f"does not need (Suppress body), or make the mesh coarser: {COARSER}."
        )
    worst = max(rows, key=lambda row: float(row.get("elements") or 0))
    body = worst.get("body")
    tag = int(body) if isinstance(body, int | float) else None
    engine = worst.get("name")
    # The job hands the engine "body N" for a body without a name (`write_job`).
    engine = engine if engine and engine not in (str(body), f"body {body}") else None
    name = names.get(tag) if tag is not None else None
    # A body without a name of its own is named as the tree names it.
    name = name or engine or (f"Body {tag}" if tag is not None else "one body")
    count = int(worst.get("elements") or 0)
    limit = int(worst.get("cap") or ENGINE_TETS_PER_BODY)
    before = "estimated at" in text
    # A body is refused before its volume mesh by the engine's count, which can be on either side
    # of the real one, or by ClearFEA's half as much again past the limit, which was at most 1.156
    # times the real one on every body measured (`counting`): "about", with nothing more.
    number = f"about {_about(count)} elements" if before else f"{count:,} elements"
    where = (
        "counted from the sizes its faces get, before any mesh was made"
        if before and worst.get(counting.BEFORE_SURFACE)
        else "counted from its surface mesh, before its volume mesh was made"
        if before
        else "counted on its volume mesh"
    )
    head = (
        f"With a mesh size of {size_text}, {name} would get {number}, "
        f"{_times(count, limit)} ClearFEA meshes in one body ({where})."
        if count > 0
        else f"With a mesh size of {size_text}, {name} would get more than the {limit:,} "
        "elements ClearFEA meshes in one body."
    )
    if tag is not None and tag in proximity_off:
        head += " That is with proximity capture already off on it."
    if advice:
        return f"{head} {advice}"
    small = _small_features_on(reference, tag) if tag is not None else 0
    listed = f" (Small features lists {small} of them)" if small else ""
    cause = ""
    features = before and bool(worst.get("extend_off") or worst.get("no_fit"))
    no_fit = before and bool(worst.get("no_fit"))
    fine = (
        f"Its local sizes or its smallest faces and edges{listed}"
        if local_sizes
        else f"Its smallest faces and edges{listed}"
    )
    thin = before and bool(worst.get(counting.THIN_WALL))
    if thin:
        # Its elements join the triangles of its two faces (M20.47, ADR-284).
        cause = (
            " It is a wall thinner than its elements: they join the triangles of its two sides, "
            "with no node inside it, so its count follows the triangles of its faces, not its "
            "volume."
        )
    elif before and worst.get("extend_off") and worst.get("extend_off_elements"):
        # The engine's own count without that spread is no measure of a body ClearFEA's count
        # refused (ADR-274): the engine had counted the body with the spread under its limit.
        if not worst.get(counting.CLEARFEA_COUNT):
            cause = (
                f" {fine} set small element sizes that spread over its "
                "faces and through its volume: without that spread it would get about "
                f"{_about(int(worst['extend_off_elements']))}, so they, not its size, make most "
                "of the count."
            )
    elif before and worst.get("no_fit"):
        cause = (
            f" Elements {float(worst.get('factor') or 1):.1f} times larger everywhere would not "
            f"bring it under the limit either: its smallest faces and edges{listed}, or local "
            "sizes, make the count."
        )
    elif before and worst.get("max_size"):
        cause = (
            f" Elements about {float(worst.get('factor') or 1):.1f} times larger everywhere "
            "should bring it under the limit."
        )
    removed = (
        "remove the small features the analysis does not need (fillets, chamfers, small holes) "
        "in your CAD system"
    )
    # The mesh's own local sizes first, where it has any; then the small features where they make
    # the count; a coarser mesh where larger elements may help.
    ways = ["make the local sizes that reach it larger, or remove them"] if local_sizes else []
    if thin:
        ways.append("thicken the wall in your CAD system")
    if features:
        ways.append(removed)
    if not no_fit:
        ways.append(f"make the mesh coarser ({COARSER})")
    if not features:
        ways.append(removed)
    remedies = (
        f" To mesh it: {'; '.join(ways)}; or, where the part and its loads are symmetric, cut it "
        "on its plane of symmetry (Split by plane), suppress one half and hold the cut face with "
        "a Frictionless support."
    )
    if several:
        remedies += " Bodies the analysis does not need can be left out with Suppress body."
    return head + cause + remedies


def over_limit_by_narrow_gaps(
    outcome: child.Outcome, job_dir: Path, reference: Topology
) -> list[int]:
    """The bodies the engine refused over the per-body limit that have a gap narrower than the
    minimum size still sized by proximity capture (M20.25, ADR-248), for the mesh job to mesh
    again without those gaps; empty for any other outcome."""
    return _over_limit(outcome, job_dir, reference, narrow_only=True)


def over_limit_with_proximity(
    outcome: child.Outcome, job_dir: Path, reference: Topology
) -> list[int]:
    """The bodies the engine refused over the per-body limit that still have a gap sized by
    proximity capture, once their gaps narrower than the minimum are left out (M20.25, ADR-248):
    thin walls, whose faces the minimum or a size near it fills throughout. The mesh job meshes
    them again with proximity capture off and says so in the mesh's summary; empty for any other
    outcome."""
    return _over_limit(outcome, job_dir, reference, narrow_only=False)


def neighbours_with_proximity(
    outcome: child.Outcome, job_dir: Path, reference: Topology
) -> dict[int, int]:
    """The bodies whose gaps proximity capture still sizes, beside a body the engine refused over
    the per-body limit that proximity no longer sizes (off on it, or never on its own gaps), each
    with that body (M20.25, ADR-248). Proximity's fields are Distance fields from whole faces, so
    a thin wall's fine faces fill the body around it too: a duct's insulation, whose sheet
    touches the duct's own thin wall, stays over the limit with proximity off on it alone. A
    neighbour is a body whose box meets the refused body's box; empty for any other outcome."""
    rows = (outcome.error or {}).get("part_cap") or []
    try:
        ours = json.loads((job_dir / MESH_INPUT).read_text())
        pairs = json.loads((job_dir / PROXIMITY).read_text())
    except (OSError, ValueError):
        return {}
    if not rows or ours.get("proximityFloor") is None:
        return {}
    bodies_of = {f.tag: set(f.bodies) for f in reference.faces}
    sized = {
        body
        for p in pairs
        if p.get("kept")
        for face in p["faces"]
        for body in bodies_of.get(int(face), set())
    }
    over = {int(r["body"]) for r in rows if isinstance(r.get("body"), int | float)} - sized
    pad = 1e-6 * reference.size
    boxes: dict[int, list[float]] = {}
    for f in reference.faces:
        for body in f.bodies:
            box = boxes.setdefault(body, [*f.bbox])
            boxes[body] = [*map(min, box[:3], f.bbox[:3]), *map(max, box[3:], f.bbox[3:])]

    def meets(a: int, b: int) -> bool:
        if a not in boxes or b not in boxes:
            return False
        x, y = boxes[a], boxes[b]
        return all(x[i] <= y[i + 3] + pad and y[i] <= x[i + 3] + pad for i in range(3))

    return {
        body: refused
        for refused in sorted(over)
        for body in sorted(sized - over)
        if body != refused and meets(body, refused)
    }


def meshes_again(outcome: child.Outcome, job_dir: Path, reference: Topology) -> bool:
    """Whether the mesh job meshes again after the engine's refusal in ``outcome``, without narrow
    gaps, with proximity capture off, or with it off on the bodies beside (M20.25), as `_mesh`
    does; the engine's child asks it before it tries which sizes would fit (M20.40)."""
    return bool(
        over_limit_by_narrow_gaps(outcome, job_dir, reference)
        or over_limit_with_proximity(outcome, job_dir, reference)
        or neighbours_with_proximity(outcome, job_dir, reference)
    )


def _over_limit(
    outcome: child.Outcome, job_dir: Path, reference: Topology, *, narrow_only: bool
) -> list[int]:
    rows = (outcome.error or {}).get("part_cap") or []
    try:
        ours = json.loads((job_dir / MESH_INPUT).read_text())
        pairs = json.loads((job_dir / PROXIMITY).read_text())
    except (OSError, ValueError):
        return []
    floor = ours.get("proximityFloor")
    if not rows or floor is None:
        return []
    done = set(ours.get("narrowGapsLeftOut" if narrow_only else "proximityOff", []))
    bodies_of = {f.tag: set(f.bodies) for f in reference.faces}
    sized = {
        body
        for p in pairs
        if p.get("kept") and (not narrow_only or float(p["gap"]) < float(floor) * (1 - 1e-9))
        for face in p["faces"]
        for body in bodies_of.get(int(face), set())
    }
    over = {int(r["body"]) for r in rows if isinstance(r.get("body"), int | float)}
    return sorted((over & sized) - done)


def thin_walls_crossed(
    outcome: child.Outcome, job_dir: Path, reference: Topology
) -> list[dict[str, Any]]:
    """The thin curved walls whose two faces' surface meshes crossed when the engine's volume mesh
    failed (M20.47, ADR-284): each a pair of faces of a narrow gap that proximity capture left out
    on a body over the limit (M20.25), at least one of them curved, not yet given sizes. Without
    proximity's sizes the faces are meshed at the global size, whose chords on a curved face sink
    deeper than the wall is thick, so the volume mesher finds the wall's two sides crossing; the
    mesh job meshes them again with each curved face sized so that its chords stay inside the
    wall (`mesh_engine.wall_fields`). Empty for any other outcome."""
    if outcome.succeeded or (outcome.error or {}).get("part_cap"):
        return []
    try:
        crossed = json.loads((job_dir / CROSSINGS).read_text())
        pairs = json.loads((job_dir / PROXIMITY).read_text())
        ours = json.loads((job_dir / MESH_INPUT).read_text())
    except (OSError, ValueError):
        return []
    done = {tuple(sorted(int(f) for f in w["faces"])) for w in ours.get("thinWalls", [])}
    left = {
        tuple(sorted(int(f) for f in p["faces"])): float(p["gap"])
        for p in pairs
        if not p.get("kept", True)
    }
    curved = {f.tag for f in reference.faces if f.type != "plane"}
    walls: list[dict[str, Any]] = []
    for row in crossed:
        key = tuple(sorted(int(f) for f in row["faces"]))
        if key in left and key not in done and set(key) & curved:
            walls.append({"faces": list(key), "gap": left[key]})
            done.add(key)
    return walls


def crossed_wall(job_dir: Path | None, reference: Topology) -> str | None:
    """Where the volume mesh failed, in words for the refusal, when the surface meshes of the two
    sides of a thin wall whose narrow gap proximity capture left out crossed each other (M20.47):
    the faces, how thin the wall is, whether the mesh job gave them sizes of their own, and what
    to do. None for any other failure."""
    if job_dir is None:
        return None
    try:
        crossed = json.loads((job_dir / CROSSINGS).read_text())
        pairs = json.loads((job_dir / PROXIMITY).read_text())
    except (OSError, ValueError):
        return None
    left = {
        tuple(sorted(int(f) for f in p["faces"])): float(p["gap"])
        for p in pairs
        if not p.get("kept", True)
    }
    walls = [tuple(sorted(int(f) for f in row["faces"])) for row in crossed]
    walls = [w for w in walls if w in left]
    if not walls:
        return None
    a, b = min(walls, key=lambda w: left[w])
    unit = _job_unit(job_dir)
    sized = [
        float(size)
        for w in _thin_walls(job_dir)
        if tuple(sorted(int(f) for f in w["faces"])) == (a, b)
        for size in (w.get("sizes") or {}).values()
    ]
    tried = f", even with those faces meshed at {_length(min(sized), unit)}" if sized else ""
    return (
        f"the surface meshes of faces {a} and {b}, the two sides of a wall only "
        f"{_length(left[(a, b)], unit)} thick, cross each other{tried}. Elements larger than the "
        "wall is thick cut across it where it curves. Thicken the wall in your CAD system, or set "
        "a smaller local size on those two faces."
    )


def _thin_walls(job_dir: Path | None) -> list[dict[str, Any]]:
    """The thin walls the engine's child gave sizes to in the job's last try (`THIN_WALLS`)."""
    if job_dir is None:
        return []
    try:
        walls = json.loads((job_dir / THIN_WALLS).read_text())
    except (OSError, ValueError):
        return []
    return walls if isinstance(walls, list) else []


def wall_words(
    walls: list[dict[str, Any]], reference: Topology, body: Any, unit: str
) -> str | None:
    """What a refusal of ``body`` says when the mesh job gave the faces of a thin curved wall of
    it sizes of their own (`thin_walls_crossed`, M20.47): the wall, how thin, and what was tried.
    None when it has no such wall. Pure."""
    try:
        tag = int(body)
    except (TypeError, ValueError):
        return None
    faces = {f.tag for f in reference.faces if tag in f.bodies}
    mine = [w for w in walls if set(int(f) for f in w["faces"]) & faces]
    if not mine:
        return None
    wall = min(mine, key=lambda w: float(w["gap"]))
    a, b = (int(f) for f in wall["faces"])
    sizes = [float(s) for s in (wall.get("sizes") or {}).values()]
    sized = (
        f", and the mesh job meshed them at {_length(min(sizes), unit)} so that their elements "
        "stay inside it"
        if sizes
        else ""
    )
    return (
        f"Faces {a} and {b} are the two sides of a curved wall only "
        f"{_length(float(wall['gap']), unit)} thick{sized}. Thicken the wall in your CAD system, "
        "or, if the analysis does not need it, suppress the body or remove the wall."
    )


def gap_words(
    pairs: list[dict[str, Any]], reference: Topology, body: Any, unit: str, cells: int | None
) -> str | None:
    """What a refusal over the per-body limit says when proximity capture sized narrow gaps of
    ``body`` (``pairs``: `mesh_engine.PROXIMITY`'s rows), or None when it sized none (M20.25,
    ADR-248). Pure.

    Proximity capture sizes the whole of both faces of a narrow gap; on the parts the corpus tier
    refused as too large it alone made the count, and a coarser fineness changed it little, so the
    words name it and how to mesh without it instead of asking for larger sizes."""
    try:
        tag = int(body)
    except (TypeError, ValueError):
        return None
    faces = {f.tag for f in reference.faces if tag in f.bodies}
    mine = [p for p in pairs if p.get("kept", True) and set(p["faces"]) & faces]
    if not mine:
        return None
    sized = sorted({t for p in mine for t in p["faces"]} & faces)
    narrowest = min(float(p["gap"]) for p in mine)
    across = "one element" if not cells or cells == 1 else f"{cells} elements"
    where = "its narrow gap" if len(mine) == 1 else f"each of its {len(mine)} narrow gaps"
    return (
        f"Proximity capture is the likely cause: to put {across} across {where} (the "
        f"narrowest {_length(narrowest, unit)}), it sizes the whole of the {len(sized)} faces on "
        "either side, and a coarser fineness changes that little. Turn Proximity capture off in "
        "the mesh's Settings (Advanced mode), or thicken or remove the thin walls in your CAD "
        "system."
    )


def narrow_gaps(job_dir: Path | None, reference: Topology, body: Any) -> str | None:
    """`gap_words` for the job in ``job_dir``, from the gaps its engine child wrote."""
    if job_dir is None:
        return None
    try:
        pairs = json.loads((job_dir / PROXIMITY).read_text())
        ours = json.loads((job_dir / MESH_INPUT).read_text())
    except (OSError, ValueError):
        return None
    return gap_words(pairs, reference, body, str(ours.get("unit") or "m"), ours.get("cellsAcross"))


def proximity_records(
    ours: dict[str, Any],
    pairs: list[dict[str, Any]],
    reference: Topology,
    walls: list[dict[str, Any]] | None = None,
) -> dict[int, dict[str, str]]:
    """What proximity capture left out on each body the mesh job meshed again for the per-body
    limit (M20.25, ADR-248), as the mesh summary's ``MeshBody.proximity``: the gaps narrower than
    the minimum, or proximity capture off altogether, and the faces of a thin curved wall the job
    then gave sizes of their own (``walls``: `mesh_engine.THIN_WALLS`'s rows, M20.47). Nothing
    falls back silently. Pure."""
    unit = str(ours.get("unit") or "m")
    floor = ours.get("proximityFloor")
    limit = f"{ENGINE_TETS_PER_BODY:,}"
    off = set(ours.get("proximityOff", []))
    beside: dict[str, int] = ours.get("proximityOffBeside", {})
    names = {b.tag: b.name or f"body {b.tag}" for b in reference.bodies}
    narrow = set(ours.get("narrowGapsLeftOut", [])) - off
    out: dict[int, dict[str, str]] = {}
    for body in sorted(off | narrow):
        faces = {f.tag for f in reference.faces if body in f.bodies}
        mine = [p for p in pairs if not p.get("kept", True) and set(p["faces"]) & faces]
        if body in off:
            mine = [p for p in mine if p.get("off")]
        if not mine:
            continue
        n = len(mine)
        gaps = f"{n} narrow gap{'s' if n != 1 else ''}"
        narrowest = _length(min(float(p["gap"]) for p in mine), unit)
        if body in off:
            cells = ours.get("cellsAcross")
            refused = beside.get(str(body))
            across = (
                f"{cells} element{'s' if cells != 1 else ''}" if cells is not None else "elements"
            )
            why = (
                f"sized across the whole faces around its {gaps} (the narrowest {narrowest}), "
                f"this body would have passed the limit of {limit} elements"
                if refused is None
                else f"the sizes across the whole faces around its {gaps} (the narrowest "
                f"{narrowest}) reach into {names.get(int(refused), f'body {refused}')}, which "
                f"would have passed the limit of {limit} elements with them"
            )
            out[body] = {
                "code": "proximity_off",
                "text": f"Proximity capture off: {why}. Its thin walls may not have {across} "
                "across them; set a local size on their faces to refine them.",
            }
        else:
            minimum = "" if floor is None else f" of {_length(float(floor), unit)}"
            out[body] = {
                "code": "narrow_gaps_left_out",
                "text": f"Proximity capture left out {gaps} narrower than the minimum "
                f"size{minimum} (the narrowest {narrowest}): sized at the minimum across their "
                f"whole faces, this body would have passed the limit of {limit} elements.",
            }
        sized = [w for w in walls or [] if w.get("sizes") and set(w["faces"]) & faces]
        if sized:
            # Its curved wall's faces were then sized so that their elements stay inside the
            # wall (M20.47, ADR-284).
            out[body]["text"] += " " + " ".join(
                f"The faces {' and '.join(str(f) for f in sorted(w['sizes'], key=int))} of its "
                f"curved wall {_length(float(w['gap']), unit)} thick were meshed at "
                f"{_length(min(float(v) for v in w['sizes'].values()), unit)} so that their "
                "elements stay inside the wall."
                for w in sized
            )
    return out


def _with_proximity(
    result: MeshResult, job_dir: Path, reference: Topology, on_event: Events
) -> MeshResult:
    """``result`` with `proximity_records` on its bodies and a line in the job's log for each."""
    try:
        ours = json.loads((job_dir / MESH_INPUT).read_text())
        pairs = json.loads((job_dir / PROXIMITY).read_text())
    except (OSError, ValueError):
        return result
    records = proximity_records(ours, pairs, reference, _thin_walls(job_dir))
    if not records or result.quality.bodies is None:
        return result
    for body, record in records.items():
        on_event({"event": "log", "level": "warning", "text": f"Body {body}: {record['text']}"})
    bodies = [
        b
        if b.tag not in records
        else type(b).model_validate(
            {
                **b.model_dump(mode="json", by_alias=True, exclude_none=True),
                "proximity": records[b.tag],
            }
        )
        for b in result.quality.bodies
    ]
    quality = result.quality.model_copy(update={"bodies": bodies})
    return result.model_copy(update={"quality": quality})


def _job_unit(job_dir: Path | None) -> str:
    """The unit the job's messages are written in, from what the mesh job gave its engine child."""
    if job_dir is None:
        return "m"
    try:
        ours = json.loads((job_dir / MESH_INPUT).read_text())
    except (OSError, ValueError):
        return "m"
    return str(ours.get("unit") or "m")


#: The cause of a mesh refused for a body whose faces lie on each other (M20.51, ADR-295).
FOLDED_CAUSE = "folded_faces"
#: What to do where the mesher stopped at no place it can say more of (M20.32).
SMALLER_SIZE = (
    "Try a smaller mesh size; if that fails too, the geometry there may be broken or very small "
    "(a sliver face, a knife edge or a fold), which you can repair in your CAD system."
)
#: What to do where elements came out flat (M20.51, ADR-295): on the pilot parts that fail so, a
#: smaller size over the whole part failed too, and a sphere of finer size round the point meshed
#: one of the two.
FLAT_ADVICE = (
    "A smaller mesh size over the whole part seldom gets past this. A sphere of influence with a "
    "finer size round that point sometimes does; if it does not, simplify the geometry there in "
    "your CAD system (small faces, or faces that meet at a shallow angle), then upload the file "
    "again."
)


def _sharp_edges(job_dir: Path | None) -> list[dict[str, Any]]:
    """The sharp edges the engine's child read on the job's model (`SHARP_EDGES`, M20.51)."""
    if job_dir is None:
        return []
    try:
        rows = json.loads((job_dir / SHARP_EDGES).read_text())
    except (OSError, ValueError):
        return []
    return [r for r in rows if isinstance(r, dict)] if isinstance(rows, list) else []


def _sharp_between(faces: list[int], sharp: list[dict[str, Any]]) -> dict[str, Any] | None:
    """The sharpest edge read between the two ``faces``, None where they meet at none."""
    found = [
        row
        for row in sharp
        if sorted(int(f) for f in row.get("faces") or []) == sorted(faces)
        and isinstance(row.get("angle"), int | float)
    ]
    return min(found, key=lambda r: min(r["angle"], 360.0 - r["angle"]), default=None)


def _meeting(edge: dict[str, Any]) -> str:
    """How two faces meet at a sharp ``edge``, as a clause: 'along edge 36, a notch 5 degrees
    wide in body 1'."""
    angle = float(edge["angle"])
    if angle > 180.0:
        what = f"a notch {360.0 - angle:.2g} degrees wide"
    else:
        what = f"a knife edge of {angle:.2g} degrees"
    return f"along edge {edge['edge']}, {what} in body {edge['body']}"


def place_advice(text: str, reference: Topology, sharp: list[dict[str, Any]]) -> str:
    """What to do where the mesher stopped (`failed_place`, M20.51, ADR-295): where two faces
    overlap at a knife edge or a notch, change it; where elements came out flat, a local size
    round the point or a simpler geometry there; elsewhere a smaller size first. Pure."""
    if found := BOUNDARY_FACES.search(text):
        faces = sorted({int(n) for n in re.findall(r"\d+", found.group(1))})
        edge = _sharp_between(faces, sharp) if len(faces) == 2 else None
        if edge is not None:
            if float(edge["angle"]) > 180.0:
                change = "widen the notch or fill it"
            else:
                change = "round the knife edge or blunt it"
            return (
                "Faces that meet this sharply are hard to mesh at any mesh size: "
                f"{change} in your CAD system, then upload the file again."
            )
    if FLAT_ELEMENTS.search(text):
        return FLAT_ADVICE
    return SMALLER_SIZE


def failed_place(
    text: str,
    reference: Topology,
    unit: str,
    *,
    sharp: list[dict[str, Any]] | None = None,
    near: list[int] | None = None,
) -> str | None:
    """Where the mesher stopped, in words for the refusal, when the engine's error names the place
    (M20.32, ADR-259): the faces whose surface meshes overlap, or the body and the point where
    elements came out flat. ``sharp``: the sharp edges the job's child read (M20.51), by which two
    faces that meet at a knife edge or a notch are said to; ``near``: the faces nearest the point
    where elements came out flat, nearest first, as the child read them (M20.51). None when it
    names no place of this model. Pure."""
    if found := BOUNDARY_FACES.search(text):
        known = {f.tag for f in reference.faces}
        faces = sorted({int(n) for n in re.findall(r"\d+", found.group(1))})
        if not faces or not set(faces) <= known:
            return None
        if len(faces) == 1:
            return f"the surface mesh of face {faces[0]} overlaps itself"
        names = f"{', '.join(str(n) for n in faces[:-1])} and {faces[-1]}"
        # Two faces that share an edge overlap where they meet (a knife edge, a fold); two that
        # share none are the two sides of a thin wall, whose surface meshes cross each other.
        meet = len(faces) == 2 and any(set(faces) <= set(e.faces) for e in reference.edges or [])
        if meet:
            edge = _sharp_between(faces, sharp or [])
            how = f", {_meeting(edge)}" if edge is not None else ""
            return f"the surface meshes of faces {names} overlap where they meet{how}"
        return f"the surface meshes of faces {names} cross each other"
    if found := FLAT_ELEMENTS.search(text):
        count, body = int(found.group(1)), int(found.group(2))
        try:
            point = [float(v) for v in found.group(3).split(",")]
        except ValueError:
            return None
        if len(point) != 3 or body not in {b.tag for b in reference.bodies}:
            return None
        x, y, z = (f"{from_si(v, unit, 'length'):.4g}" for v in point)
        what = "1 element comes" if count == 1 else f"{count} elements come"
        known = {f.tag for f in reference.faces}
        beside = [f for f in near or [] if f in known][:3]
        faces = (
            f", beside face{'s' if len(beside) > 1 else ''} "
            + (
                str(beside[0])
                if len(beside) == 1
                else f"{', '.join(str(f) for f in beside[:-1])} and {beside[-1]}"
            )
            if beside
            else ""
        )
        return f"{what} out flat, with no volume, in body {body} near ({x}, {y}, {z}) {unit}{faces}"
    return None


def sharp_tip(text: str, reference: Topology) -> int | None:
    """The face whose triangles the volume mesher could not recover, when it closes in a point:
    a cone's apex, where Gmsh 4.15's Delaunay mesher fails whatever the size (M20.16). Pure."""
    found = _BOUNDARY_FAILED.search(text)
    if found is None:
        return None
    face = int(found.group(1))
    tips = [
        edge
        for edge in reference.edges or []
        if face in edge.faces and no_extent(edge.length, reference.size)
    ]
    faces = {f.tag: f for f in reference.faces}
    if not tips or face not in faces or faces[face].gmsh_type != "Cone":
        return None
    return face


def _finish_failure(outcome: child.Outcome) -> Exception:
    error = outcome.error or {}
    category = error.get("category")
    message = str(error.get("error") or "")
    if category in ("user_fault", "platform_fault"):
        return MeshFailure(str(category), str(error.get("cause")), message)
    reason = message or f"exit code {outcome.returncode}"
    return importing.PlatformFault(
        "adapter_error", f"ClearFEA could not read the engine's mesh: {reason}"
    )


def _quiet(event: dict[str, Any]) -> None:
    return None


def write_job(
    model: Path,
    reference: Topology,
    job_dir: Path,
    out_dir: Path,
    *,
    prepared: bool,
    scaling: float,
    size: float | GlobalSizes,
    unit: str,
    order: int,
    local: tuple[LocalSize, ...],
    divisions: tuple[Divisions, ...] = (),
    regions: tuple[Region, ...] = (),
    gaps: tuple[Gap, ...] = (),
    size_text: str | None = None,
    methods: Methods | None = None,
    repair: Repair = OFF,
) -> dict[str, Any]:
    """The mesh job folder: the model, the topology, the engine's input.json (checked by the
    allow-list) and ClearFEA's clearfea-mesh.json. ``size``: the global sizes, or the global
    size of a setup without the sizing set; ``methods``: the method set (M20.8a); ``repair``:
    automatic repair (M20.9b)."""
    sizes = size if isinstance(size, GlobalSizes) else legacy(size)
    bodies = tuple(b.tag for b in reference.bodies)
    local_sizes = bool(local or divisions or regions or gaps)
    # Bodies that share faces (share topology, M20.6b) are meshed with tetrahedra: the engine is
    # never asked to sweep one, and a setup that asks for it is refused (SPEC 7.1), before
    # anything is written.
    shared = sharing(reference.faces)
    asked = methods
    if methods is not None and shared:
        if order == 2 and (refusal := swept_but_shared(methods, bodies, shared)) is not None:
            asked_swept = [t for t, m in methods.asked(bodies).items() if m == "swept"]
            raise MeshFailure(
                "user_fault",
                "swept_body_shares_faces",
                refusal,
                evidence.Evidence(
                    evidence.SWEEP,
                    tuple(sorted(t for t in asked_swept if t in shared)),
                    actions=(evidence.TETRAHEDRA,),
                ),
            )
        methods = methods.with_tetrahedra(shared)
    job_dir.mkdir(parents=True, exist_ok=True)
    name = allow.PREPARED_MODEL if prepared else "model.step"
    source = job_dir / name
    if model.resolve() != source.resolve():
        shutil.copyfile(model, source)
    options = reference.healing.options if reference.healing is not None else NO_HEALING
    if prepared:
        healing = prepared_healing()
    else:
        try:
            detection = detect_length_unit(source.read_text(encoding="utf-8", errors="replace"))
        except StepFormatError:
            raise MeshFailure(
                "platform_fault", "not_step", "The geometry's stored file is not a STEP file."
            ) from None
        healing = importing.healing(importing.engine_scale(detection, scaling), options)
    topology_path = job_dir / "topology.json"
    topology_path.write_text(json.dumps(document(reference)), encoding="utf-8")
    edge_lengths = {e.tag: e.length for e in reference.edges or []}
    engine_input = {
        "source_path": str(source),
        "filename": name,
        "settings": engine_settings(
            sizes,
            order,
            local,
            healing,
            divisions=divisions,
            regions=regions,
            edge_lengths=edge_lengths,
            methods=methods,
            bodies=bodies,
            repair=repair,
        ),
        "out_dir": str(job_dir / "out"),
        "mode": "mesh",
        "body_names": {str(b.tag): b.name or f"body {b.tag}" for b in reference.bodies},
        "mesh_name": "mesh",
        # The route the import's report took: the engine's kernel, one body per solid.
        "route": {"path": "ocp", "instanced": False},
        "max_tets_per_part": ENGINE_TETS_PER_BODY,
    }
    allow.check_mesh_job(engine_input, prepared=prepared)
    (job_dir / "input.json").write_text(json.dumps(engine_input), encoding="utf-8")
    ours: dict[str, Any] = {
        "topology": str(topology_path),
        "scaling": reference.scaling,
        # Gmsh reads the model on its own unless the import healed it (`mesh_engine.py`).
        "independent": prepared or not options_on(options),
        "independentScaling": 1.0 if prepared else scaling,
        "order": order,
        "sizeText": size_text or _length(sizes.max_size, unit),
        "out_dir": str(out_dir),
        "unit": unit,
        "cellsAcross": sizes.cells_across,
        "bodySizes": body_sizes(local),
        # Whether ClearFEA counts each body from its surface mesh (where its rule was measured),
        # and the most elements of a whole mesh, which the bodies' counts are held to there,
        # before the volume mesh (M20.40, `counting`). A local size of any kind is also named in
        # a refusal's words (`too_large_words`).
        "surfaceCount": counting.applies(sizes, local_sizes),
        "elementLimit": MAX_ELEMENTS,
        "localSizes": local_sizes,
    }
    # Proximity capture leaves out the gaps narrower than the minimum size (M20.25, ADR-248).
    if sizes.cells_across is not None and sizes.min_size is not None:
        ours["proximityFloor"] = sizes.min_size
    # ClearFEA's own fields of the sizing set (M20.4c), written only when used.
    vertices = [
        {"points": [list(p) for p in item.points], "size": item.size}
        for item in local
        if item.scope == "vertices" and item.points
    ]
    if vertices:
        ours["vertexSizes"] = vertices
    if gaps:
        ours["gaps"] = [{"faces": list(g.faces), "cellsAcross": g.cells_across} for g in gaps]
    if any(item.hard for item in local):
        ours["hard"] = [
            {"scope": item.scope, "tags": list(item.tags), "size": item.size, "hard": item.hard}
            for item in local
            if item.tags
        ]
        ours["regions"] = [
            {
                "shape": r.shape,
                "centre": list(r.centre),
                "radius": r.radius,
                "extents": None if r.extents is None else list(r.extents),
                "size": r.size,
            }
            for r in regions
        ]
        ours["divided"] = sorted({tag for d in divisions for tag in d.tags})
    if vertices or gaps:
        ours["field"] = {"maxSize": sizes.max_size, "growth": sizes.local_growth, "unit": unit}
    # The method set (M20.8a): the rules ClearFEA holds the engine's sweep to, or, for a linear
    # mesh, each body that asked for hexahedra and why it keeps tetrahedra.
    if sweeps(methods, order, bodies):
        assert methods is not None and asked is not None
        ours["sweep"] = methods.config()
        if kept := shared_rows(asked, bodies, shared):
            ours["sweep"]["kept"] = kept
    elif asked is not None and asked.sweeps_any(bodies):
        ours["kept"] = (
            linear_rows(asked, bodies) if order != 2 else shared_rows(asked, bodies, shared)
        )
    if repair.automatic:
        # The faces between bodies, which no repair moves (SPEC 4.11, Scope).
        ours["repair"] = {
            "lockedFaces": repairing.touching_faces(
                reference.faces, reference.size, reference.bonds
            )
        }
    (job_dir / MESH_INPUT).write_text(json.dumps(ours), encoding="utf-8")
    return engine_input


def imprinted_model(
    step: Path,
    reference: Topology,
    job_dir: Path,
    scaling: float,
    on_event: Events,
    stopped: Callable[[], bool],
) -> Path:
    """The BREP model of a first preparation whose import imprinted it, from the STEP file."""
    assert reference.imprint is not None
    try:
        detection = detect_length_unit(step.read_text(encoding="utf-8", errors="replace"))
    except StepFormatError:
        raise MeshFailure(
            "platform_fault", "not_step", "The geometry's stored file is not a STEP file."
        ) from None
    options = reference.healing.options if reference.healing is not None else NO_HEALING
    try:
        return imported_model(
            step,
            job_dir / IMPORTED_FOLDER,
            (detection, scaling, reference.unit),
            options,
            reference.imprint.tolerance,
            on_event=on_event,
            stopped=stopped,
        )
    except PrepareFailure as failure:
        raise importing.PlatformFault(failure.cause, failure.message) from None
    except ImportFailure as failure:
        raise importing.PlatformFault(failure.cause, failure.message) from None


def mesh_preparation(
    model: Path,
    reference: Topology,
    out_dir: Path,
    *,
    on_event: Events = _quiet,
    **options: Any,
) -> MeshOutput:
    """Meshes the preparation (`_mesh_preparation`, whose arguments ``options`` are), and gives a
    failure its evidence (SPEC 4.5, M20.9d, ADR-304): what stopped it, by entity, where it says
    nothing of its own, and for a crash the step the job was in."""
    steps = evidence.Steps(on_event)
    try:
        return _mesh_preparation(model, reference, out_dir, on_event=steps, **options)
    except (MeshFailure, importing.PlatformFault) as failure:
        found = getattr(failure, "evidence", None)
        if found is None:
            found = evidence.safely(evidence.of_cause, failure, steps, reference)
        failure.evidence = (
            None if found is None else evidence.safely(evidence.with_step, found, steps)
        )
        raise


def _mesh_preparation(
    model: Path,
    reference: Topology,
    out_dir: Path,
    *,
    prepared: bool = False,
    scaling: float,
    size: float | None,
    unit: str,
    order: int,
    local: tuple[LocalSize, ...] = (),
    sizing: Sizing | None = None,
    divisions: tuple[Divisions, ...] = (),
    regions: tuple[Region, ...] = (),
    gaps: tuple[Gap, ...] = (),
    methods: Methods | None = None,
    repair: Repair = OFF,
    on_event: Events = _quiet,
    stopped: Callable[[], bool] = lambda: False,
    job_dir: Path | None = None,
) -> MeshOutput:
    """Meshes the preparation whose model is ``model`` and whose topology is ``reference``.

    ``prepared``: ``model`` is a prepare job's ``model.brep``; otherwise it is the geometry's
    STEP file, read at ``scaling`` with the healing options in ``reference``. ``size`` (None for
    the maximum fineness gives, with ``sizing``) and the ``local`` sizes are in metres; ``unit`` is
    the unit the user entered the size in, for messages. ``sizing`` is the sizing set (M20.4c),
    None for a setup without it; ``methods`` the method set (M20.8a), None for tetrahedra only;
    ``repair`` automatic repair (M20.9b), off unless asked. Writes mesh.bin and display.bin into
    ``out_dir``. Raises MeshFailure when the mesh cannot be made or a check fails,
    importing.PlatformFault when the engine or ClearFEA's child fails for no reason of the user's,
    allow.Refused for a held-back capability, and child.Stopped when ``stopped`` answers True
    while a child runs.
    """
    sizes = global_sizes(sizing, size, order, reference.size)
    size_text = _length(sizes.max_size, unit)
    if size is None and sizing is not None:
        size_text = f"fineness {sizing.fineness} (a largest element of {size_text})"
    check_divisions(reference, divisions)
    check_regions(regions, sizes.max_size, unit)
    check_gaps(reference, gaps)
    check_local(reference, sizes.max_size, unit, local)
    check_size(
        reference,
        sizes.max_size,
        unit,
        local,
        zone_elements(reference, sizes.max_size, unit, regions, gaps),
    )
    job_dir = job_dir or out_dir / "engine"
    if not prepared and reference.imprint is not None and reference.imprint.status == "imprinted":
        # A first preparation whose import imprinted its touching bodies (M20.26, ADR-253): its
        # model is the file read and imprinted as the import did it, made again here and then
        # checked against topology.json as any preparation's model is.
        model = imprinted_model(model, reference, job_dir, scaling, on_event, stopped)
        prepared = True
    job = {
        "prepared": prepared,
        "scaling": scaling,
        "size": sizes,
        "unit": unit,
        "order": order,
        "local": local,
        "divisions": divisions,
        "regions": regions,
        "gaps": gaps,
        "size_text": size_text,
        "methods": methods,
    }
    result = _made(model, reference, job_dir, out_dir, job, repair, on_event, stopped)
    if methods is not None and sweeping.AUTOMATIC_KEEPS == "cleaner":
        result = _cleaner(
            model, reference, job_dir, out_dir, job, repair, on_event, stopped, result
        )
    names = {b.tag: b.name for b in reference.bodies if b.name}
    again_at: float | None = None
    if (finer := finer_linear_angle(_rows(result), sizes, sizing, order)) is not None:
        # A linear mesh follows a curved face at its corners only, so a body that is mostly
        # round holds less than its geometry at the automatic angle where every other body holds
        # it: the same job once more at the angle its measured difference asks for, and only
        # then (ADR-272). Every mesh that holds its volume is made once, as before.
        worst, again_at = finer
        held = volumes.percent(float(worst["volumeError"]))
        on_event(
            {
                "event": "log",
                "level": "info",
                "text": f"Linear elements at a curvature angle of {sizes.curvature_angle:.3g} "
                f"degrees: body {worst['tag']} holds {held} than its geometry; meshing again "
                f"at {again_at:.3g} degrees",
            }
        )
        first = volumes.refusal(_rows(result), names, order)
        again = job_dir.parent / f"{job_dir.name}-finer"
        shutil.rmtree(again, ignore_errors=True)
        job = {**job, "size": dataclasses.replace(sizes, curvature_angle=again_at)}
        try:
            result = _made(model, reference, again, out_dir, job, repair, on_event, stopped)
        except MeshFailure as failure:
            if failure.category != "user_fault" or first is None:
                raise
            # The finer mesh is ClearFEA's try, not the user's setting: the refusal is the mesh
            # the user asked for, with what the try met (too large, most often).
            raise MeshFailure(
                first.category,
                first.cause,
                f"{first.message} Meshed again at a curvature angle of {again_at:.3g} degrees, "
                f"the mesh was refused: {failure.message}",
                first.evidence,
            ) from failure
    # Each body's mesh against its geometry (M20.39, ADR-269): a mesh that does not hold its
    # bodies is refused, however good its elements, after the never-worse choice above.
    if refused := volumes.refusal(_rows(result), names, order):
        if again_at is None:
            raise refused
        raise MeshFailure(
            refused.category,
            refused.cause,
            f"{refused.message} It was meshed once more at a curvature angle of {again_at:.3g} "
            "degrees and still does not hold it, as where the minimum size is larger than that "
            "angle asks for: a finer fineness, a smaller minimum size (the Custom preset) or "
            "quadratic elements.",
            refused.evidence,
        )
    return MeshOutput(
        result, out_dir / "mesh.bin", out_dir / "display.bin", out_dir / "quality.bin"
    )


def _made(
    model: Path,
    reference: Topology,
    job_dir: Path,
    out_dir: Path,
    job: dict[str, Any],
    repair: Repair,
    on_event: Events,
    stopped: Callable[[], bool],
) -> MeshResult:
    """The mesh job written into ``job_dir``, its two children and, with repair, SPEC 4.11's
    never-worse choice: the mesh's result, its files in ``out_dir``."""
    size_text = job["size_text"]
    write_job(model, reference, job_dir, out_dir, repair=repair, **job)
    result = _mesh(job_dir, reference, size_text, repair, on_event, stopped)
    entry = result.quality.repair
    if (
        repair.automatic
        and entry is not None
        and repairing.changed(entry.model_dump(by_alias=True))
    ):
        # SPEC 4.11, never worse: the same job without repair, and the one of the two that the
        # rule keeps. The mesh without repair is the step before's, exactly.
        alone = job_dir.parent / f"{job_dir.name}-without-repair"
        shutil.rmtree(alone, ignore_errors=True)
        write_job(model, reference, alone, alone / "files", repair=OFF, **job)
        on_event(
            {
                "event": "log",
                "level": "info",
                "text": "Repair changed the mesh: meshing it again without repair to compare",
            }
        )
        without = _mesh(alone, reference, size_text, OFF, on_event, stopped)
        result = _never_worse(result, without, out_dir, alone / "files", on_event)
        shutil.rmtree(alone, ignore_errors=True)
    return result


def _cleaner(
    model: Path,
    reference: Topology,
    job_dir: Path,
    out_dir: Path,
    job: dict[str, Any],
    repair: Repair,
    on_event: Events,
    stopped: Callable[[], bool],
    result: MeshResult,
) -> MeshResult:
    """With `sweeping.AUTOMATIC_KEEPS` "cleaner" (ADR-309): the mesh with each body the Automatic
    method swept with warned hexahedra on tetrahedra where those come out with no element warned,
    with the reason, and every other body as it was. The job is meshed again with all of them on
    tetrahedra to compare, and a third time when only some keep them."""
    methods: Methods = job["methods"]
    warned = sweeping.warned_sweeps(methods, _rows(result))
    if not warned:
        return result
    again = job_dir.parent / f"{job_dir.name}-tetrahedra"
    shutil.rmtree(again, ignore_errors=True)
    on_event(
        {
            "event": "log",
            "level": "info",
            "text": f"Swept hexahedra warned on {_bodies_words(warned)}: meshing again with "
            "tetrahedra there to compare",
        }
    )
    tets_job = {**job, "methods": methods.with_tetrahedra(warned)}
    other = _made(model, reference, again, again / "files", tets_job, repair, on_event, stopped)
    kept = sweeping.cleaner(_rows(result), _rows(other), warned)
    if not kept:
        shutil.rmtree(again, ignore_errors=True)
        on_event({"event": "log", "level": "info", "text": "The swept hexahedra are kept"})
        return result
    if set(kept) != set(warned):
        # Some keep their hexahedra: the job once more with only the others on tetrahedra.
        shutil.rmtree(again, ignore_errors=True)
        tets_job = {**job, "methods": methods.with_tetrahedra(kept)}
        other = _made(model, reference, again, again / "files", tets_job, repair, on_event, stopped)
    for name in ("mesh.bin", "display.bin", "quality.bin"):
        if (again / "files" / name).exists():
            shutil.copyfile(again / "files" / name, out_dir / name)
    shutil.rmtree(again, ignore_errors=True)
    on_event(
        {
            "event": "log",
            "level": "info",
            "text": f"Tetrahedra kept on {_bodies_words(sorted(kept))}, which they mesh with no "
            "element warned",
        }
    )
    bodies = [
        b.model_copy(update={"reason": Reason.model_validate(kept[b.tag]), "chosen": None})
        if b.tag in kept
        else b
        for b in other.quality.bodies or []
    ]
    return other.model_copy(update={"quality": other.quality.model_copy(update={"bodies": bodies})})


def _bodies_words(tags: list[int]) -> str:
    return f"body {tags[0]}" if len(tags) == 1 else "bodies " + ", ".join(map(str, tags))


#: The share of the volume limit a linear mesh meshed again aims its farthest body at (ADR-272):
#: half, since a body's loss follows the square of the angle only roughly (measured 0.24 to 0.33
#: percent where half the limit is 0.25).
FINER_AIM = 0.5


def finer_linear_angle(
    rows: list[dict[str, Any]], sizes: GlobalSizes, sizing: Sizing | None, order: int
) -> tuple[dict[str, Any], float] | None:
    """For a linear mesh made at the automatic curvature angle with a body off its geometry's
    volume (``rows``: the summary's body rows, as JSON): the body that is farthest off, and the
    angle at which its loss, about the square of the angle (ADR-272), is `FINER_AIM` of the
    limit, in tenths of a degree and at least the smallest angle; None for any other mesh, or
    when the angle cannot be made finer."""
    if order != 1 or sizing is None or sizes.curvature_angle is None:
        return None
    if sizing.preset == "custom" and sizing.curvature_angle is not None:
        return None  # an angle entered by hand is the user's
    off = [r for r in volumes.off_limit(rows) if math.isfinite(float(r["volumeError"]))]
    if not off:
        return None
    worst = max(off, key=lambda r: abs(float(r["volumeError"])))
    share = math.sqrt(FINER_AIM * volumes.VOLUME_LIMIT / abs(float(worst["volumeError"])))
    angle = max(CURVATURE_ANGLE_RANGE[0], math.floor(10 * sizes.curvature_angle * share) / 10)
    return (worst, angle) if angle < sizes.curvature_angle else None


def _rows(result: MeshResult) -> list[dict[str, Any]]:
    """The mesh summary's body rows as JSON."""
    return [
        b.model_dump(mode="json", by_alias=True, exclude_none=True)
        for b in result.quality.bodies or []
    ]


def _gate(result: MeshResult) -> dict[str, Any]:
    gate = result.quality.gate
    assert gate is not None
    return {
        "verdict": str(getattr(gate.verdict, "value", gate.verdict)),
        "failedElements": gate.failed_elements,
        "warnedElements": gate.warned_elements,
    }


def _judged(result: MeshResult) -> dict[str, Any]:
    """What the never-worse rule weighs: the gate, and whether a body's mesh is off its
    geometry's volume, which refuses the mesh (M20.39, ADR-269)."""
    return {**_gate(result), "volumeOff": bool(volumes.off_limit(_rows(result)))}


def _never_worse(
    repaired: MeshResult, without: MeshResult, out_dir: Path, without_dir: Path, on_event: Events
) -> MeshResult:
    """The mesh SPEC 4.11's never-worse rule keeps (`repairing.never_worse`): the repaired one,
    with the gate of the mesh without repair in its record, or the mesh without repair, whose
    files then take the repaired one's place, with the repair's record saying why."""
    entry = repaired.quality.repair
    assert entry is not None
    record = entry.model_dump(mode="json", by_alias=True, exclude_none=False)
    record["without"] = _gate(without)
    remesh_kept = any(
        o["name"] == "finer_remesh" and o["kept"] for o in record.get("operators") or []
    )
    kept, why = repairing.never_worse(_judged(without), _judged(repaired), remesh_kept)
    if kept:
        text = "Repair kept: the repaired mesh is never worse by the quality gate"
        chosen = repaired
    else:
        record["outcome"] = "not_kept"
        record["notes"] = [
            *record.get("notes", []),
            f"The repaired mesh was not kept: once quadratic, {why}. The mesh is the one made "
            "without repair.",
        ]
        text = f"Repair not kept: {why}; the mesh without repair is delivered"
        for name in ("mesh.bin", "display.bin", "quality.bin"):
            shutil.copyfile(without_dir / name, out_dir / name)
        chosen = without
    on_event({"event": "log", "level": "info", "text": text})
    quality = chosen.quality.model_copy(update={"repair": type(entry).model_validate(record)})
    return chosen.model_copy(update={"quality": quality})


def _mesh(
    job_dir: Path,
    reference: Topology,
    size_text: str,
    repair: Repair,
    on_event: Events,
    stopped: Callable[[], bool],
) -> MeshResult:
    """The two children of a mesh job written into ``job_dir``, and the mesh's result."""
    outcome = _engine(job_dir, repair, on_event, stopped)
    for _ in range(PROXIMITY_TRIES):
        if outcome.succeeded:
            break
        beside: dict[int, int] = {}
        # SPEC 4.1's minimum cannot put an element across a gap narrower than it, and it spread
        # over the gap's whole faces is what passed the limit (M20.25, ADR-248): the same job
        # without those gaps. A body still over the limit then has thin walls that proximity
        # fills throughout: the same job with proximity capture off on it, said in the summary;
        # then on the bodies beside one whose own gaps are no longer sized.
        if bodies := over_limit_by_narrow_gaps(outcome, job_dir, reference):
            key = "narrowGapsLeftOut"
            text = (
                "would pass the limit of {limit} elements with the minimum size on the faces "
                "around gaps narrower than it: meshing again without those gaps"
            )
        elif bodies := over_limit_with_proximity(outcome, job_dir, reference):
            key = "proximityOff"
            text = (
                "would pass the limit of {limit} elements with proximity capture's sizes on "
                "the faces around its narrow gaps: meshing again with proximity capture off on "
                "{them}"
            )
        elif beside := neighbours_with_proximity(outcome, job_dir, reference):
            key = "proximityOff"
            bodies = sorted(beside)
            refused = sorted(set(beside.values()))
            text = (
                f"beside {'body' if len(refused) == 1 else 'bodies'} "
                f"{', '.join(map(str, refused))}, which would pass the limit of {{limit}} "
                "elements with proximity capture's sizes reaching into it: meshing again with "
                "proximity capture off on {them}"
            )
        elif walls := thin_walls_crossed(outcome, job_dir, reference):
            # Without proximity's sizes a thin curved wall's faces were meshed at the global
            # size, whose chords sink through the wall (M20.47, ADR-284): the same job with
            # those faces sized so that their chords stay inside it.
            ours = json.loads((job_dir / MESH_INPUT).read_text())
            ours["thinWalls"] = [*ours.get("thinWalls", []), *walls]
            (job_dir / MESH_INPUT).write_text(json.dumps(ours), encoding="utf-8")
            shutil.rmtree(job_dir / "out", ignore_errors=True)
            unit = str(ours.get("unit") or "m")
            for wall in walls:
                a, b = wall["faces"]
                on_event(
                    {
                        "event": "log",
                        "level": "info",
                        "text": f"Faces {a} and {b}, the two sides of a curved wall "
                        f"{_length(float(wall['gap']), unit)} thick whose narrow gap proximity "
                        "capture left out, crossed each other in the volume mesh: meshing again "
                        "with those faces sized so that their elements stay inside the wall",
                    }
                )
            outcome = _engine(job_dir, repair, on_event, stopped)
            continue
        else:
            break
        ours = json.loads((job_dir / MESH_INPUT).read_text())
        ours[key] = sorted({*ours.get(key, []), *bodies})
        if beside:
            ours["proximityOffBeside"] = {
                **ours.get("proximityOffBeside", {}),
                **{str(b): r for b, r in beside.items()},
            }
        (job_dir / MESH_INPUT).write_text(json.dumps(ours), encoding="utf-8")
        shutil.rmtree(job_dir / "out", ignore_errors=True)
        one = len(bodies) == 1
        on_event(
            {
                "event": "log",
                "level": "info",
                "text": f"{'Body' if one else 'Bodies'} {', '.join(map(str, bodies))} "
                + text.format(limit=f"{ENGINE_TETS_PER_BODY:,}", them="it" if one else "them"),
            }
        )
        outcome = _engine(job_dir, repair, on_event, stopped)
    if not outcome.succeeded:
        failure = _engine_failure(outcome, reference, size_text, job_dir)
        raise evidence.attach(
            failure,
            evidence.safely(evidence.of_engine, failure, outcome.error, reference, job_dir),
        )
    # The engine's own solver deck is written by its worker and never read (SPEC 4.9): the deck
    # is the deck generator's alone.
    (job_dir / "out" / "mesh.inp").unlink(missing_ok=True)
    outcome = child.run(FINISH, job_dir, on_event=on_event, stopped=stopped)
    if not outcome.succeeded:
        raise _finish_failure(outcome)
    assert outcome.result is not None
    result = MeshResult.model_validate(outcome.result["mesh"])
    return _with_proximity(result, job_dir, reference, on_event)


def _engine(
    job_dir: Path, repair: Repair, on_event: Events, stopped: Callable[[], bool]
) -> child.Outcome:
    """The engine's child. With repair on, a crash in the repair's re-mesh with a finer size, or
    that re-mesh running past `REMESH_BUDGET_S`, costs that operator only (SPEC 4.11): the job
    is run again without it, as the engine's own job manager would relaunch it."""
    stage: dict[str, Any] = {"name": None, "since": 0.0, "overran": False}

    def watch(event: dict[str, Any]) -> None:
        if event.get("event") == "stage":
            stage["name"], stage["since"] = event.get("stage"), time.monotonic()
        on_event(event)

    def stop() -> bool:
        if stopped():
            return True
        if (
            stage["name"] == repairing.REMESH_STAGE
            and time.monotonic() - stage["since"] > REMESH_BUDGET_S
        ):
            stage["overran"] = True
            return True
        return False

    if not repair.automatic:
        return child.run(ENGINE, job_dir, on_event=on_event, stopped=stopped)
    try:
        outcome = child.run(ENGINE, job_dir, on_event=watch, stopped=stop)
    except child.Stopped:
        if not stage["overran"]:
            raise
        why = f"it ran past its {REMESH_BUDGET_S:.0f} s"
    else:
        if outcome.succeeded or outcome.error is not None:
            return outcome
        if stage["name"] != repairing.REMESH_STAGE:
            return outcome
        why = f"the mesher stopped in it (exit code {outcome.returncode})"
    on_event(
        {
            "event": "log",
            "level": "warning",
            "text": (
                f"Repair's re-mesh with a finer size given up ({why}); meshing again without it"
            ),
        }
    )
    path = job_dir / "input.json"
    engine_input = json.loads(path.read_text(encoding="utf-8"))
    engine_input["stage_fallbacks"] = [
        {"stage": repairing.REMESH_STAGE, "fallback": repairing.WITHOUT_REMESH, "reason": why}
    ]
    allow.check_mesh_job(engine_input, prepared=engine_input["filename"] == allow.PREPARED_MODEL)
    path.write_text(json.dumps(engine_input), encoding="utf-8")
    (job_dir / repairing.RECORD).unlink(missing_ok=True)
    outcome = child.run(ENGINE, job_dir, on_event=on_event, stopped=stopped)
    if outcome.succeeded:
        repairing.add_note(
            job_dir,
            f"The re-mesh with a finer size was given up, since {why}; the repair ran without it.",
        )
    return outcome


def check_divisions(reference: Topology, divisions: tuple[Divisions, ...]) -> None:
    """Refuses edge divisions on edges the geometry does not have (M20.4c)."""
    known = {e.tag for e in reference.edges or []}
    for division in divisions:
        unknown = [t for t in division.tags if t not in known]
        if unknown:
            raise MeshFailure(
                "user_fault",
                "unknown_tags",
                f"Edge divisions name edge {', '.join(map(str, unknown))}, which the geometry "
                "does not have.",
            )


def check_regions(regions: tuple[Region, ...], max_size: float, unit: str) -> None:
    """Refuses a region with an element size larger than the global maximum (M20.4c)."""
    for region in regions:
        if region.size > max_size * (1 + 1e-9):
            raise MeshFailure(
                "user_fault",
                "local_size_too_large",
                f"A {region.shape} region's element size of {_length(region.size, unit)} is "
                f"larger than the global size of {_length(max_size, unit)}. Regions make the "
                "mesh finer; enter a smaller size, or make the global size larger.",
            )


def check_gaps(reference: Topology, gaps: tuple[Gap, ...]) -> None:
    """Refuses gap refinement on faces the geometry does not have (M20.4c)."""
    known = {f.tag for f in reference.faces}
    for gap in gaps:
        unknown = [t for t in gap.faces if t not in known]
        if unknown:
            raise MeshFailure(
                "user_fault",
                "unknown_tags",
                f"Gap refinement names face {', '.join(map(str, unknown))}, which the geometry "
                "does not have.",
            )


def zone_elements(
    reference: Topology,
    max_size: float,
    unit: str,
    regions: tuple[Region, ...],
    gaps: tuple[Gap, ...],
) -> tuple[tuple[str, float], ...]:
    """The elements each region and gap adds, on the high side, with the words that name it
    (M20.4c): a region is filled at its size, no more than the model's volume, and graded out to
    the global size around it (Steiner's formula for the area at a distance); a gap fills the
    smaller face's area times the gap's width at the width over the cells across, the width read
    as the distance between the two faces' boxes, or their centres where the boxes meet."""
    volume = sum(b.volume for b in reference.bodies)
    zones: list[tuple[str, float]] = []
    for region in regions:
        at = ", ".join(f"{from_si(c, unit, 'length'):.3g}" for c in region.centre)
        if region.shape == "sphere":
            r = region.radius or 0.0
            inside = 4 / 3 * math.pi * r**3

            def spread(d: float, r: float = r) -> float:
                return 4 * math.pi * (r + d) ** 2

        else:
            a, b, c = region.extents or (0.0, 0.0, 0.0)
            inside = a * b * c

            def spread(d: float, a: float = a, b: float = b, c: float = c) -> float:
                return (
                    2 * (a * b + b * c + c * a)
                    + 2 * math.pi * (a + b + c) * d
                    + 4 * math.pi * d * d
                )

        count = ELEMENTS_PER_SIZE_CUBED * min(inside, volume) / region.size**3
        count += _graded(max_size, region.size, spread)
        zones.append(
            (f"the {region.shape} region of {_length(region.size, unit)} at ({at}) {unit}", count)
        )
    faces = {f.tag: f for f in reference.faces}
    for gap in gaps:
        a, b = (faces[t] for t in gap.faces)
        apart = [max(0.0, a.bbox[k] - b.bbox[k + 3], b.bbox[k] - a.bbox[k + 3]) for k in range(3)]
        width = math.hypot(*apart)
        if width <= 1e-9 * reference.size:
            width = math.dist(a.centroid, b.centroid)
        if width <= 0:
            continue  # the child refuses touching faces with its own message
        size = width / gap.cells_across
        area = min(a.area, b.area)
        count = ELEMENTS_PER_SIZE_CUBED * area * width / size**3
        count += _graded(max_size, size, lambda d, area=area: 2 * area)
        zones.append((f"the gap refinement between faces {gap.faces[0]} and {gap.faces[1]}", count))
    return tuple(zones)
