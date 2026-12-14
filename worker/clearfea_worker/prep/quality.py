# SPDX-License-Identifier: AGPL-3.0-or-later
"""The quality metrics of a mesh and SPEC 4.3's gate (M20.9a, ADR-232). Physics-critical.

The metrics are the engine's (`mesh0_mesher.worker.quality.compute_metrics`: Ansys's Element
Quality, Gmsh's SICN and gamma, the edge ratio, the equivolume skewness of a tetrahedron, the
dihedral angles of a tetrahedron and the corner angles of a hexahedron's faces, Abaqus's tet shape
factor), measured on the mesh the engine handed over, body by body in the order of ``mesh.bin``,
so element ``e`` here is element ``e`` there. ClearFEA adds three of its own:

- the *Jacobian ratio*, Gmsh's smallest over largest determinant of the Jacobian over the whole
  element (Bezier bounds, as Gmsh's AnalyseMeshQuality reads them), 0 when the largest is not
  positive: 1 for every straight-sided tetrahedron, below 1 for a curved one, 0 or less for one
  that is inverted somewhere. SPEC 4.3's fail line 0.025 is Ansys's Jacobian ratio of 40, turned
  over so that larger is better;
- the *scaled Jacobian*, Gmsh's minSJ for a tetrahedron (the ``jacobianMin`` meshes have carried
  since M2.8) and the engine's corner formula for a hexahedron, whose Gmsh value is not usable;
- the signed *volume* of each element, with its curved edges.

The gate is SPEC 4.3's table exactly, written here and nowhere else (`gate`): FAIL rows block a
run, WARN rows warn, and the verdict describes the mesh, never the design. Whether a run on a
WARN mesh waits for its user's acknowledgement is the API's rule on the counts written here
(more than a share of the mesh's elements warned: M20.35, ADR-265; or of one body's, counted by
`warned_by_body`: M20.36, ADR-266), not this module's.
The engine's own gate differs from the table (a near-degenerate SICN fail line, a share of
warned elements below which a mesh still passes, coincident nodes counted across bonded bodies)
and is not used. Everything after `measure` is pure.
"""

from __future__ import annotations

import struct
from dataclasses import dataclass
from types import ModuleType
from typing import Any

import numpy as np

from ..meshing.volume import VolumeMesh

#: SPEC 4.3, the ClearFEA gate table. FAIL blocks a run; WARN allows it (ADR-265 for when a
#: run asks for an acknowledgement).
JACOBIAN_FAIL = 0.025
JACOBIAN_WARN = 0.1
ASPECT_WARN = 10.0
ASPECT_HARD = 30.0
#: Abaqus's corner angle limits: (smallest, largest) in degrees.
TET_ANGLES = (5.0, 170.0)
HEX_ANGLES = (10.0, 160.0)
SHAPE_FACTOR_WARN = 1e-4
SKEWNESS_WARN = 0.9
#: Two nodes of one body closer than this, against the model's diagonal, are one node twice.
NODE_TOLERANCE = 1e-9
#: Bins of each metric's histogram (SPEC 4.4) and the worst elements kept per metric (4.11).
BINS = 10
WORST = 25

#: The per-element file (``quality.bin``, packages/spec/mesh-quality.md, M20.9c, ADR-245).
ELEMENT_FILE_MAGIC = b"CFMQ"
ELEMENT_FILE_VERSION = 1

#: Gmsh element types of volume elements and the shape each is.
SHAPES = {4: "tetrahedron", 11: "tetrahedron", 5: "hexahedron", 17: "hexahedron"}
CORNERS = {"tetrahedron": 4, "hexahedron": 8}

#: Each metric: (higher is better, histogram range). The ranges are the engine's, so a histogram
#: here and one of the engine's read alike.
METRICS: dict[str, tuple[bool, tuple[float, float]]] = {
    "jacobian": (True, (0.0, 1.0)),
    "scaled_jacobian": (True, (0.0, 1.0)),
    "volume": (True, (0.0, 0.0)),
    "element_quality": (True, (0.0, 1.0)),
    "sicn": (True, (0.0, 1.0)),
    "gamma": (True, (0.0, 1.0)),
    "aspect": (False, (1.0, 30.0)),
    "skewness": (False, (0.0, 1.0)),
    "min_angle": (True, (0.0, 90.0)),
    "max_angle": (False, (60.0, 180.0)),
    "shape_factor": (True, (0.0, 1.0)),
}

#: The gate's rows in the order SPEC 4.3 lists them: (id, level, unit, words).
RULES: tuple[tuple[str, str, str, str], ...] = (
    ("jacobian_fail", "fail", "elements", f"Jacobian ratio 0 or less, or below {JACOBIAN_FAIL:g}"),
    ("volume_fail", "fail", "elements", "Element volume 0 or less"),
    ("duplicate_nodes", "fail", "nodes", "Duplicate nodes (two nodes of one body in one place)"),
    ("free_nodes", "fail", "nodes", "Free nodes (used by no element)"),
    ("jacobian_warn", "warn", "elements", f"Jacobian ratio below {JACOBIAN_WARN:g}"),
    (
        "aspect_warn",
        "warn",
        "elements",
        f"Aspect ratio (longest / shortest edge) above {ASPECT_WARN:g}",
    ),
    ("aspect_hard", "warn", "elements", f"Aspect ratio above {ASPECT_HARD:g} (hard warning)"),
    (
        "min_angle_warn",
        "warn",
        "elements",
        "Smallest angle below 5° (tetrahedra) or 10° (hexahedra)",
    ),
    (
        "max_angle_warn",
        "warn",
        "elements",
        "Largest angle above 170° (tetrahedra) or 160° (hexahedra)",
    ),
    ("shape_factor_warn", "warn", "elements", f"Tet shape factor below {SHAPE_FACTOR_WARN:g}"),
    ("skewness_warn", "warn", "elements", f"Skewness above {SKEWNESS_WARN:g}"),
)


@dataclass(frozen=True)
class Measured:
    """Every metric of every volume element, in the order of ``mesh.bin``. ``values`` maps a
    metric of `METRICS` to one value per element (NaN where it is not defined for the shape);
    ``shapes`` names each element's shape; ``bodies`` its body's tag."""

    values: dict[str, np.ndarray]
    shapes: np.ndarray
    bodies: np.ndarray

    @property
    def count(self) -> int:
        return len(self.shapes)


def _blocks(gmsh: ModuleType) -> tuple[list[dict[str, Any]], np.ndarray, np.ndarray]:
    """The volume elements as the engine's metrics take them, body by body as ``mesh.bin`` holds
    them, with every node's position and each element's body."""
    tags, coords, _ = gmsh.model.mesh.getNodes()
    tags = np.asarray(tags, dtype=np.int64)
    lookup = np.full(int(tags.max()) + 1 if len(tags) else 1, -1, dtype=np.int64)
    lookup[tags] = np.arange(len(tags))
    xyz = np.asarray(coords, dtype=np.float64).reshape(-1, 3)
    blocks: list[dict[str, Any]] = []
    bodies: list[np.ndarray] = []
    for _, body in sorted(gmsh.model.getEntities(3)):
        types, element_tags, nodes = gmsh.model.mesh.getElements(3, body)
        for kind, element, node in zip(types, element_tags, nodes, strict=True):
            kind = int(kind)
            if kind not in SHAPES:
                raise ValueError(f"body {body} holds elements of Gmsh type {kind}")
            per = int(gmsh.model.mesh.getElementProperties(kind)[3])
            connectivity = lookup[np.asarray(node, dtype=np.int64).reshape(-1, per)]
            blocks.append(
                {
                    "gmsh_type": kind,
                    "tags": np.asarray(element, dtype=np.int64),
                    "dim": 3,
                    "corners": connectivity[:, : CORNERS[SHAPES[kind]]],
                    "nodes": connectivity,
                }
            )
            bodies.append(np.full(len(element), int(body), dtype=np.int64))
    return blocks, xyz, np.concatenate(bodies) if bodies else np.zeros(0, dtype=np.int64)


def _jacobian_ratio(gmsh: ModuleType, tags: np.ndarray) -> np.ndarray:
    """Smallest over largest Jacobian determinant of each element; 0 when the largest is not
    positive (the whole element inverted), NaN where Gmsh could not measure it."""
    if len(tags) == 0:
        return np.zeros(0)
    least = np.asarray(gmsh.model.mesh.getElementQualities(tags, "minDetJac"), dtype=np.float64)
    most = np.asarray(gmsh.model.mesh.getElementQualities(tags, "maxDetJac"), dtype=np.float64)
    with np.errstate(divide="ignore", invalid="ignore"):
        return np.where(most > 0, least / most, np.where(np.isnan(most), np.nan, 0.0))


def _volumes(block: dict[str, Any], xyz: np.ndarray) -> np.ndarray:
    """Signed volume of each element of a block, curved edges included."""
    from mesh0_mesher.repair.metrics import tet_volume
    from mesh0_mesher.worker.high_order import tet10_volume
    from mesh0_mesher.worker.quality import hex_volume

    kind = block["gmsh_type"]
    if kind == 4:
        return tet_volume(xyz, block["corners"])
    if kind == 11:
        return tet10_volume(xyz, block["nodes"])
    # The engine's closed form over the eight corners: exact for a hexahedron with straight
    # edges, about the corners' volume for a curved one (a sweep's hexahedra on a round face are
    # curved, V-33's bore). The volume row is a sign test; an inverted curved hexahedron is
    # caught by its Jacobian ratio, which Gmsh measures over the whole element.
    return hex_volume(block["corners"], xyz)


def measure(gmsh: ModuleType, order: int) -> Measured:
    """Every metric of the volume mesh in the Gmsh session, in the order of ``mesh.bin``."""
    from mesh0_mesher.worker.quality import compute_metrics, hex_corner_scaled_jacobian

    blocks, xyz, bodies = _blocks(gmsh)
    engine, _ = compute_metrics(blocks, order, xyz)
    jacobian, scaled, volume, shapes = [], [], [], []
    for block in blocks:
        tags, shape = block["tags"], SHAPES[block["gmsh_type"]]
        jacobian.append(_jacobian_ratio(gmsh, tags))
        if shape == "hexahedron":
            scaled.append(hex_corner_scaled_jacobian(block["corners"], xyz))
        else:
            scaled.append(
                np.asarray(gmsh.model.mesh.getElementQualities(tags, "minSJ"), dtype=np.float64)
            )
        volume.append(_volumes(block, xyz))
        shapes.append(np.full(len(tags), shape))
    values = {
        "jacobian": np.concatenate(jacobian) if jacobian else np.zeros(0),
        "scaled_jacobian": np.concatenate(scaled) if scaled else np.zeros(0),
        "volume": np.concatenate(volume) if volume else np.zeros(0),
    }
    values.update(
        {name: np.asarray(engine[name], dtype=np.float64) for name in METRICS if name not in values}
    )
    return Measured(values, np.concatenate(shapes) if shapes else np.zeros(0, dtype="<U11"), bodies)


# ---- everything below is pure -------------------------------------------------------------------


def node_faults(mesh: VolumeMesh, diagonal: float) -> tuple[int, int]:
    """(duplicate, free) node counts of a volume mesh. A duplicate is a node of a body closer
    than `NODE_TOLERANCE` of the model's ``diagonal`` to another node of the same body: bodies
    joined by a bond have nodes of their own on the same face on purpose. A free node is one no
    element uses."""
    from mesh0_mesher.worker.quality import coincident_groups

    xyz = np.asarray(mesh.positions, dtype=np.float64).reshape(-1, 3)
    elements = np.asarray(mesh.elements, dtype=np.int64)
    used = np.zeros(len(xyz), dtype=bool)
    used[elements] = True
    duplicate = 0
    starts = _starts(mesh)
    for tag in sorted(mesh.bodies):
        first, count = mesh.bodies[tag]
        nodes = np.unique(elements[starts[first] : starts[first + count]])
        if len(nodes) < 2:
            continue
        groups = coincident_groups(xyz[nodes], max(diagonal, 1e-300) * NODE_TOLERANCE)
        duplicate += int(len(nodes) - len(np.unique(groups)))
    return duplicate, int(len(xyz) - used.sum())


def _starts(mesh: VolumeMesh) -> np.ndarray:
    """Index into ``mesh.elements`` where each element starts, one past the last at the end."""
    sizes = np.zeros(mesh.element_count, dtype=np.int64)
    for tag, (first, count) in mesh.bodies.items():
        # The body's own type (mesh.bin's type codes are 1 to 6, not node counts: M20.8a found
        # the 20-node hexahedron's code read as four nodes).
        sizes[first : first + count] = mesh.element_type(tag).nodes
    return np.concatenate([[0], np.cumsum(sizes)])


def element_status(measured: Measured) -> tuple[np.ndarray, dict[str, np.ndarray]]:
    """Each element's place in the gate (0 clear, 1 warned, 2 failed) and the mask of every
    element rule of `RULES`. Nothing passes silently: a Jacobian ratio or volume that could not be
    measured (NaN) fails its element, and a missing value on a warning row warns it, as the
    engine's metrics give NaN where Gmsh could not measure an element."""
    v = measured.values
    tet = measured.shapes == "tetrahedron"
    smallest = np.where(tet, TET_ANGLES[0], HEX_ANGLES[0])
    largest = np.where(tet, TET_ANGLES[1], HEX_ANGLES[1])
    with np.errstate(invalid="ignore"):
        masks = {
            "jacobian_fail": ~(v["jacobian"] >= JACOBIAN_FAIL),
            "volume_fail": ~(v["volume"] > 0),
            "jacobian_warn": (v["jacobian"] >= JACOBIAN_FAIL) & (v["jacobian"] < JACOBIAN_WARN),
            # Written as "not within the limit", so a missing value (NaN) warns too.
            "aspect_warn": ~(v["aspect"] <= ASPECT_WARN),
            "aspect_hard": ~(v["aspect"] <= ASPECT_HARD),
            "min_angle_warn": ~(v["min_angle"] >= smallest),
            "max_angle_warn": ~(v["max_angle"] <= largest),
            "shape_factor_warn": tet & ~(v["shape_factor"] >= SHAPE_FACTOR_WARN),
            "skewness_warn": tet & ~(v["skewness"] <= SKEWNESS_WARN),
        }
    status = np.zeros(measured.count, dtype=np.int8)
    for rule, level, unit, _ in RULES:
        if unit == "elements":
            status[masks[rule]] = np.maximum(status[masks[rule]], 2 if level == "fail" else 1)
    return status, masks


def gate(measured: Measured, duplicate: int, free: int) -> dict[str, Any]:
    """SPEC 4.3's gate: a row per rule with its count, and the verdict, ``fail`` when any fail
    row counts something, else ``warn`` when any warn row does, else ``pass``."""
    status, masks = element_status(measured)
    nodes = {"duplicate_nodes": duplicate, "free_nodes": free}
    rows = [
        {
            "id": rule,
            "level": level,
            "unit": unit,
            "label": words,
            "count": int(masks[rule].sum()) if unit == "elements" else int(nodes[rule]),
        }
        for rule, level, unit, words in RULES
    ]
    if any(r["count"] for r in rows if r["level"] == "fail"):
        verdict = "fail"
    elif any(r["count"] for r in rows if r["level"] == "warn"):
        verdict = "warn"
    else:
        verdict = "pass"
    return {
        "verdict": verdict,
        "failedElements": int((status == 2).sum()),
        "warnedElements": int((status == 1).sum()),
        "rules": rows,
    }


def warned_by_body(measured: Measured) -> dict[int, int]:
    """Each body's warned elements, counted as `gate` counts the mesh's (on a warn row and on no
    fail row), keyed by the body's tag; a body with none is 0 (M20.36, ADR-266). The counts add
    up to the gate's ``warnedElements``."""
    status, _ = element_status(measured)
    tags = np.asarray(measured.bodies, dtype=np.int64)
    counts = {int(tag): 0 for tag in np.unique(tags)}
    warned, per = np.unique(tags[status == 1], return_counts=True)
    for tag, count in zip(warned, per, strict=True):
        counts[int(tag)] = int(count)
    return counts


def _histogram(values: np.ndarray, low: float, high: float) -> list[int]:
    """Ten bins over [low, high]; a value outside goes into the first or last bin."""
    width = (high - low) / BINS
    index = np.clip(np.floor((values - low) / width).astype(np.int64), 0, BINS - 1)
    return [int(c) for c in np.bincount(index, minlength=BINS)]


def metric_table(measured: Measured) -> list[dict[str, Any]]:
    """Per metric and element shape: the smallest, largest, mean and standard deviation, the
    0.1st percentile (or the 99.9th where smaller is better), a ten-bin histogram and the
    `WORST` worst elements with their body (SPEC 4.4, 4.11). A metric with no value for a shape
    is left out. Volumes, in m³, are binned between 0 and the largest."""
    table: list[dict[str, Any]] = []
    for shape in ("tetrahedron", "hexahedron"):
        of_shape = np.nonzero(measured.shapes == shape)[0]
        if len(of_shape) == 0:
            continue
        for name, (higher, (low, high)) in METRICS.items():
            values = measured.values[name][of_shape]
            kept = np.isfinite(values)
            if not kept.any():
                continue
            elements, finite = of_shape[kept], values[kept]
            if name == "volume":
                low, high = 0.0, float(max(finite.max(), np.finfo(float).tiny))
            order = np.argsort(finite if higher else -finite, kind="stable")[:WORST]
            table.append(
                {
                    "metric": name,
                    "shape": shape,
                    "count": int(len(finite)),
                    "min": float(finite.min()),
                    "max": float(finite.max()),
                    "mean": float(finite.mean()),
                    "std": float(finite.std()),
                    "tail": float(np.percentile(finite, 0.1 if higher else 99.9)),
                    "range": [low, high],
                    "histogram": _histogram(finite, low, high),
                    "worst": [
                        {
                            "element": int(elements[i]),
                            "body": int(measured.bodies[elements[i]]),
                            "value": float(finite[i]),
                        }
                        for i in order
                    ],
                }
            )
    return table


def element_file(measured: Measured) -> bytes:
    """Each element's metrics and gate rows as ``quality.bin`` (packages/spec/mesh-quality.md;
    M20.9c, ADR-245), so the browser can colour, isolate and select elements by what the gate
    measured here, never by a second measure of its own. Element ``e`` is element ``e`` of
    ``mesh.bin``. A metric is written under its code, its place in `METRICS`; a rule under its
    bit, its place in `RULES` (only rows counted in elements ever set one). Values are float32,
    NaN where the metric is not defined for the element's shape or could not be measured."""
    _, masks = element_status(measured)
    count = measured.count
    rules = np.zeros(count, dtype="<u2")
    for bit, (rule, _, unit, _) in enumerate(RULES):
        if unit == "elements":
            rules[np.asarray(masks[rule], dtype=bool)] |= np.uint16(1 << bit)
    names = list(METRICS)
    parts = [
        struct.pack("<4sIII", ELEMENT_FILE_MAGIC, ELEMENT_FILE_VERSION, count, len(names)),
        np.arange(len(names), dtype="<u4").tobytes(),
        rules.tobytes(),
        bytes((-2 * count) % 4),
    ]
    parts += [np.asarray(measured.values[name], dtype="<f4").tobytes() for name in names]
    return b"".join(parts)
