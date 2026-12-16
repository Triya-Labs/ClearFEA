# SPDX-License-Identifier: AGPL-3.0-or-later
"""The topology of a STEP model in Gmsh, and the import's names (ARCHITECTURE.md section 3).

The import itself runs through the engine, behind the adapter (``prep/``, M20.2a, ADR-215);
``topology`` here is what both the import and the mesh job read from the model in Gmsh, so the
mesh job's re-import is compared field for field with what the import wrote.

The units follow ADR-023 and ADR-024: the declared length unit is read from the file
(``step_units``), the model is read in metres, and a unit the user corrects is applied by
importing again with a scaling (``Geometry.OCCScaling``), never by scaling after import. Every
later job that imports the same geometry must use ``import_options`` with the same scaling, or
the face tags and measures in topology.json no longer describe what it meshes.
"""

import logging
import math
import re
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from types import ModuleType

from ..spec.geometry_schema import (
    ImportResult,
    Software,
    Topology,
    TopologyBody,
    TopologyEdge,
    TopologyFace,
    UnitReading,
)
from ..units import default_table, to_si
from .display import FacePatch
from .narrow_faces import ease_edges, joined_patches, kernel_patches, narrow_faces
from .step_units import Detection

#: Display tessellation: elements per 2*pi of curvature, and the largest triangle edge as a
#: fraction of the model's bounding box diagonal (the values the M1.1 spike checked).
DISPLAY_CURVATURE_ELEMENTS = 16
DISPLAY_MAX_SIZE_FRACTION = 1 / 20
#: The smallest triangle edge, as the same fraction (M20.16, ADR-229). Without it the curvature
#: size shrinks to nothing at a sharp tip (a cone's apex, a drill's point), where Gmsh then
#: spends minutes and fails, and a fillet of 0.05 mm sets triangles of 0.02 mm. Each face is
#: sized by its own curvature only: spreading the sizes of its edges into it (Gmsh's default)
#: carried that fillet's size over every flat face it bounds. The engine's own floor, 1/1500,
#: is too coarse for a thin pin in a large model (a 0.2 mm pin in a 1 m plate hung Gmsh's
#: surface mesher, and the bond found on it had a twentieth of its area); at 1/5000 the bond of
#: a pin of 0.3 mm radius there (a 4700th of the diagonal) is within 0.3 %, and narrower pins
#: get less of it.
DISPLAY_MIN_SIZE_FRACTION = 1 / 5000

#: Points of an edge's display polyline (M2.8): straight edges need their two ends, curved
#: ones are sampled evenly in their parameter, which draws arcs smoothly at viewer scale.
EDGE_POINTS_CURVED = 49
#: A degenerated edge longer than this share of the model's size (the engine's hand-over
#: round-off, `prep.handover.RTOL`) closes a gap the STEP reader found in a face's boundary
#: and is left out of the topology (`edges`; M20.45, ADR-281). One at or below it is a pole
#: edge measured as round-off, kept as every import before M20.45 kept it.
GAP_ROUND_OFF = 1e-9

log = logging.getLogger(__name__)

_FACE_TYPES = {"Plane": "plane", "Cylinder": "cylinder"}
#: The product name OpenCASCADE writes when a shape has none ("Open CASCADE STEP translator 7.8
#: 1.2"): not a name anyone gave the part.
_PLACEHOLDER_NAME = re.compile(r"^Open CASCADE STEP translator\b")
#: Longest body name kept; a STEP string has no limit.
MAX_NAME_LENGTH = 120
#: A torus face is sampled at steps of at most this angle along each of its two parameters
#: (`face_box`): 65 samples around a whole circle.
TORUS_STEP = math.pi / 32
#: A sample this far outside Gmsh's box of its face, relative to the box's diagonal, shows that
#: the box is not the face's (`face_box`). OpenCASCADE widens a box by the face's tolerance, far
#: more than round-off, so a sample of a face its box does hold never lies this far out.
BOX_MISS = 1e-7
#: Gmsh element type of a 3-node triangle.
_TRIANGLE = 2


class ImportFailure(Exception):
    """The file cannot be imported. ``message`` tells the user what to do about it."""

    def __init__(self, cause: str, message: str) -> None:
        super().__init__(message)
        self.cause = cause
        self.message = message


@dataclass(frozen=True)
class ImportOutput:
    result: ImportResult
    topology_path: Path
    display_path: Path


def supported_units() -> str:
    return ", ".join(default_table().kinds["length"].units)


def scaling_for(detection: Detection, confirmed_unit: str | None) -> float:
    """``Geometry.OCCScaling`` that makes the file read in ``confirmed_unit``."""
    if detection.reading_factor is None:
        raise ImportFailure(
            "unit_unreadable",
            f"{detection.problem} ClearFEA cannot tell how the coordinates are scaled. "
            f"Export the file again in one of these units: {supported_units()}.",
        )
    if confirmed_unit is None:
        return 1.0
    return to_si(1.0, confirmed_unit, "length") / detection.reading_factor


@contextmanager
def gmsh_session() -> Iterator[ModuleType]:
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        # One thread, so the same input gives the same tessellation (ADR-023).
        gmsh.option.setNumber("General.NumThreads", 1)
        yield gmsh
    finally:
        gmsh.finalize()


def import_options(gmsh: ModuleType, scaling: float) -> None:
    """The options every import of a geometry uses."""
    gmsh.option.setString("Geometry.OCCTargetUnit", "M")
    gmsh.option.setNumber("Geometry.OCCScaling", scaling)


def software(gmsh: ModuleType) -> Software:
    info = gmsh.option.getString("General.BuildInfo")
    occt = re.search(r"OCC version:\s*([0-9.]+)", info)
    return Software(
        gmsh=gmsh.option.getString("General.Version"),
        occt=occt.group(1) if occt else "unknown",
    )


def _bbox(gmsh: ModuleType, dim: int, tag: int) -> list[float]:
    return [float(v) for v in gmsh.model.getBoundingBox(dim, tag)]


def face_box(gmsh: ModuleType, tag: int, kind: str) -> list[float]:
    """A face's box: Gmsh's, which is OpenCASCADE's, unless the face is a patch of a torus that
    the box does not hold (M20.32, ADR-259).

    OpenCASCADE 7.8.1, which Gmsh is built with, boxes a patch of a torus by the eighths of the
    tube's circle that the patch's minor angle spans, counted from zero. For a patch whose minor
    angle starts below zero it takes the eighths above zero instead, so the box leaves out the
    part of the face on the other side (on one pilot model by 4 % of the model's size) and can
    reach past the face on this side. A torus face is therefore sampled over its rectangle of
    parameters, which holds the trimmed face. Where every sample lies in Gmsh's box, the box is
    kept as it is, to the last digit; where one does not, the face's box is the samples' own,
    widened by what the surface can bulge between two neighbouring samples.
    """
    box = _bbox(gmsh, 2, tag)
    if kind != "Torus":
        return box
    low, high = gmsh.model.getParametrizationBounds(2, tag)
    spans = [float(high[k]) - float(low[k]) for k in range(2)]
    # The two parameters of a torus are angles; a step of at most TORUS_STEP along each.
    counts = [max(2, math.ceil(span / TORUS_STEP) + 1) for span in spans]
    steps = [span / (count - 1) for span, count in zip(spans, counts, strict=True)]
    parameters = [
        float(low[k]) + steps[k] * index
        for i in range(counts[0])
        for j in range(counts[1])
        for k, index in ((0, i), (1, j))
    ]
    values = gmsh.model.getValue(2, tag, parameters)
    points = [
        (float(values[3 * n]), float(values[3 * n + 1]), float(values[3 * n + 2]))
        for n in range(counts[0] * counts[1])
    ]
    sampled = [min(p[k] for p in points) for k in range(3)] + [
        max(p[k] for p in points) for k in range(3)
    ]
    missed = max(max(box[k] - sampled[k], sampled[k + 3] - box[k + 3]) for k in range(3))
    if missed <= BOX_MISS * math.dist(box[:3], box[3:]):
        return box

    def at(i: int, j: int) -> tuple[float, float, float]:
        return points[i * counts[1] + j]

    # Between two samples an angle `step` apart on a circle, the arc leaves their chord by half
    # the chord times tan(step / 4). The longest chord along each parameter bounds it for the
    # patch; a tenth more covers a circle between two sampled ones.
    chords = [
        max(
            math.dist(at(i, j), at(i + 1, j))
            for i in range(counts[0] - 1)
            for j in range(counts[1])
        ),
        max(
            math.dist(at(i, j), at(i, j + 1))
            for i in range(counts[0])
            for j in range(counts[1] - 1)
        ),
    ]
    bulge = 1.1 * sum(
        chord / 2 * math.tan(step / 4) for chord, step in zip(chords, steps, strict=True)
    )
    return [v - bulge for v in sampled[:3]] + [v + bulge for v in sampled[3:]]


def body_name(label: str) -> str | None:
    """A body's name from Gmsh's STEP label, or None when the file names it not.

    Gmsh labels each imported solid with its path in the file's assembly tree, for example
    ``Shapes/Bracket assembly/2/Lug``: the last part is the name of the solid's own product
    (M4.1, ADR-058). Instance numbers and OpenCASCADE's placeholder product names are not names.
    """
    parts = [p.strip() for p in label.split("/") if p.strip()]
    if not parts or parts == ["Shapes"]:
        return None
    name = parts[-1]
    if name.isdigit() or _PLACEHOLDER_NAME.match(name):
        return None
    return name[:MAX_NAME_LENGTH].rstrip()


def topology(gmsh: ModuleType, unit: UnitReading, scaling: float) -> Topology:
    model = gmsh.model
    bodies = []
    for _, vol in model.getEntities(3):
        _, faces = model.getAdjacencies(3, vol)
        bodies.append(
            TopologyBody(
                tag=vol,
                name=body_name(model.getEntityName(3, vol)),
                volume=model.occ.getMass(3, vol),
                faces=sorted(int(f) for f in faces),
            )
        )
    faces = []
    for _, tag in model.getEntities(2):
        up, _ = model.getAdjacencies(2, tag)
        kind = model.getType(2, tag)
        faces.append(
            TopologyFace(
                tag=tag,
                type=_FACE_TYPES.get(kind, "other"),
                gmsh_type=kind,
                area=model.occ.getMass(2, tag),
                centroid=[float(c) for c in model.occ.getCenterOfMass(2, tag)],
                bbox=face_box(gmsh, tag, kind),
                bodies=sorted(int(b) for b in up),
            )
        )
    box = _bbox(gmsh, -1, -1)
    return Topology(
        version=1,
        size=math.dist(box[:3], box[3:]),
        bbox=box,
        unit=unit,
        scaling=scaling,
        software=software(gmsh),
        bodies=bodies,
        faces=faces,
        edges=edges(gmsh, math.dist(box[:3], box[3:])),
    )


def _rounded(value: float) -> float:
    """Seven significant digits: a display polyline needs no more, and topology.json stays small."""
    return float(f"{value:.7g}")


def edges(gmsh: ModuleType, size: float) -> list[TopologyEdge]:
    """Every edge of the model with its length, box and faces, and a polyline to draw it (M2.8).

    The polyline is sampled from the curve's own parametrisation, not from a mesh, so the mesh
    job's re-import finds the same edges without tessellating (its comparison leaves the
    points out). Degenerate edges of zero length (the apex of a cone) cannot be picked or
    sized and are left out, and so is a degenerated edge (Gmsh's type "Unknown") longer than
    the hand-over's round-off, `GAP_ROUND_OFF` of ``size`` (M20.45, ADR-281): one with which
    the STEP reader closed a gap in a face's boundary, whose curve on the face has a length
    but which is a single point in space, which Gmsh meshes as a point.
    """
    model = gmsh.model
    result = []
    for _, tag in model.getEntities(1):
        length = model.occ.getMass(1, tag)
        if length <= 0:
            continue
        if model.getType(1, tag) == "Unknown" and length > GAP_ROUND_OFF * size:
            continue
        up, _ = model.getAdjacencies(1, tag)
        lo, hi = model.getParametrizationBounds(1, tag)
        n = 2 if model.getType(1, tag) == "Line" else EDGE_POINTS_CURVED
        params = [lo[0] + (hi[0] - lo[0]) * k / (n - 1) for k in range(n)]
        points = model.getValue(1, tag, params)
        result.append(
            TopologyEdge(
                tag=tag,
                length=length,
                bbox=_bbox(gmsh, 1, tag),
                faces=sorted(int(f) for f in up),
                points=[_rounded(float(c)) for c in points],
            )
        )
    return result


def tessellate(gmsh: ModuleType, size: float) -> list[FacePatch]:
    """A curvature-sized surface mesh of every face, separate from the analysis mesh.

    A face too narrow for a mesh at the floor is drawn from the kernel's own triangles and
    left out of Gmsh's mesh (`narrow_faces.py`, M20.34); a model without one is meshed as ever.
    """
    floor = size * DISPLAY_MIN_SIZE_FRACTION
    largest = size * DISPLAY_MAX_SIZE_FRACTION
    gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", DISPLAY_CURVATURE_ELEMENTS)
    gmsh.option.setNumber("Mesh.MeshSizeMax", largest)
    gmsh.option.setNumber("Mesh.MeshSizeMin", floor)
    gmsh.option.setNumber("Mesh.MeshSizeExtendFromBoundary", 0)
    model = gmsh.model
    drawn = _kernel_drawn(gmsh, narrow_faces(gmsh, size, floor), size, floor, largest)
    if drawn:
        # Gmsh leaves the faces drawn by the kernel alone, and the nodes already on their edges.
        model.setVisibility([(2, tag) for tag in drawn], 0)
        gmsh.option.setNumber("Mesh.MeshOnlyVisible", 1)
        gmsh.option.setNumber("Mesh.MeshOnlyEmpty", 1)
    try:
        model.mesh.generate(2)
    finally:
        if drawn:
            gmsh.option.setNumber("Mesh.MeshOnlyEmpty", 0)
            gmsh.option.setNumber("Mesh.MeshOnlyVisible", 0)
            model.setVisibility([(2, tag) for tag in drawn], 1)
    tags, coords, _ = model.mesh.getNodes()
    xyz = {
        int(t): (float(coords[3 * i]), float(coords[3 * i + 1]), float(coords[3 * i + 2]))
        for i, t in enumerate(tags)
    }
    patches = []
    for _, face in model.getEntities(2):
        if face in drawn:
            patches.append(drawn[face])
            continue
        types, _, nodes = model.mesh.getElements(2, face)
        local: dict[int, int] = {}
        positions: list[float] = []
        triangles: list[int] = []
        for kind, conn in zip(types, nodes, strict=True):
            if int(kind) != _TRIANGLE:
                raise RuntimeError(f"Face {face} was tessellated with element type {kind}.")
            for node in conn:
                node = int(node)
                if node not in local:
                    local[node] = len(local)
                    positions.extend(xyz[node])
                triangles.append(local[node])
        patches.append(FacePatch(face, positions, triangles))
    return patches


def _kernel_drawn(
    gmsh: ModuleType, narrow: list[int], size: float, floor: float, largest: float
) -> dict[int, FacePatch]:
    """The faces ``narrow`` drawn from the kernel's triangles (`narrow_faces.py`): joined to
    their edges, whose nodes are then in the session's mesh for Gmsh to start the other faces
    from, or, where they cannot be joined, as the kernel gives them, with their edges eased."""
    if not narrow:
        return {}
    try:
        return joined_patches(gmsh, narrow, size, floor)
    except Exception:
        # The kernel's points do not make one run along each edge, or an edge cannot be
        # measured: the faces are drawn without sharing their points with their neighbours.
        gmsh.model.mesh.clear()
    drawn = kernel_patches(gmsh, narrow, floor)
    if drawn:
        ease_edges(gmsh, set(drawn), floor, largest, DISPLAY_CURVATURE_ELEMENTS)
    return drawn


def import_geometry(step: Path, out_dir: Path, confirmed_unit: str | None) -> ImportOutput:
    """Imports ``step`` and writes topology.json and display.bin into ``out_dir``.

    The import runs through the engine, behind the adapter (``prep.importing``, M20.2a); this
    name stays for the spikes, benchmarks and tests that import a STEP file. ``confirmed_unit`` is
    the unit the user says the file is in, or None to read the file as it is. Raises
    ImportFailure when the file is the problem.
    """
    from ..prep.importing import import_geometry as through_the_engine

    return through_the_engine(step, out_dir, confirmed_unit)
