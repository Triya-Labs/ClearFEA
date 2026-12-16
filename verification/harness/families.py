# SPDX-License-Identifier: AGPL-3.0-or-later
"""The families of generated parts through ClearFEA's own jobs (SPEC 19.5; M20.18a and M20.18b,
ADR-239).

    cd verification && uv run --project ../worker --locked python -m harness.families \
        [--set quick|standard|full] [--out DIR] [--jobs N] [--rows DIR] [wall small-pin-10mm ...]

The parts of the set are written by the generator (`python -m families`, into --out/parts) and
each goes through the import job and the mesh job as a user's file does (SPEC 4.9): the
adapter's own functions, as `harness.corpus` and `harness.repair` call them, with both child
processes of each job, the hand-over checks and the quality gate of SPEC 4.3; the mesh at SPEC
4.1's defaults (fineness 5, quadratic tetrahedra, repair Off, one thread). The unit a part
confirms at import is given to the import.

A part of the later families (M20.18b) is run as its family asks, after the same import:

- *bodies together*: nothing more is run; what the import found between the bodies is judged;
- *sweeps*: the mesh's method is Automatic (SPEC 4.2), with two elements through the thickness;
- *preparation steps*: the part's steps are made a recipe (a body is found in the import by its
  volume and centre) and go through the prepare job twice, as a preview and applied, as a
  user's do (`prep.preparing.prepare_geometry`, its three children and hand-over check); the
  preparation it makes is then meshed;
- *repair*: the mesh is made as `harness.repair` makes its meshes (the import's size over 25,
  quadratic tetrahedra), with repair Off and with repair Automatic;
- *damaged files*: nothing more; the import's refusal is judged, or, where the file still
  holds a whole body, what the import kept and what its check blocks on.

The import is stopped at 120 s and the mesh at 300 s (--import-limit, --mesh-limit; each run of
the prepare job has the import's budget, each mesh the mesh's): a part over its budget is a row
that says "time limit", never a run that hangs.

The machine judges every row against the part's truth and its expected outcome:

- the bodies, faces and edges the import reports are the truth's, exactly;
- the volume at import is the truth's within 1e-6, and the centre within 1e-6 of the part's
  size;
- the mesh's volume (its elements' own, integrated here from `mesh.bin`) is the truth's within
  the tolerance the part states;
- each body's volume is its own truth's within 1e-6, where the part gives its bodies, and its
  sweep class is the truth's;
- what the import found between the bodies is the truth's: the candidate bonds by count, each
  with its area, gap and overlap; what the reading did about touching bodies; the pairs the
  geometry check reports as crossing;
- under the Automatic method a body whose class is one-to-one is swept with hexahedra and has
  at least the elements asked across its thinnest wall, and any other body has tetrahedra and
  a reason;
- the preview of a part's preparation steps counts the bodies, faces and edges the applied
  steps made, and those and each body's volume are the truth's;
- the mesh with repair Automatic is never worse than the mesh with repair Off (SPEC 4.11, by
  `harness.repair.holds`), and a mesh with no element outside a limit is left as it is;
- for a part of the later families, the rows of the import's geometry check that block the
  model (SPEC 3.2) are the ones its truth names, none for most;
- the part did what it is expected to: meshed with a verdict no worse than WARN; refused by
  the named job with the named cause; or, for a known limit, what the limit says or better.

With --external DIR the run is of the files from outside the project (M20.19, ADR-239 item 6),
fetched into DIR by `python -m external`, in place of a set of generated parts: every file
`verification/external/sources.json` lists, or those whose id starts with a word given (`nist`,
`mfcad`, `nist-ctc-01`). Each goes through the same import and mesh, at a new simulation's
defaults. An outside file has no truth in closed form, so it is held to what holds for any
file:

- it ends imported, or refused with a named cause, inside its budget: a stop "as a fault in
  ClearFEA", an error and a time limit are not as expected;
- the bodies, the volume and the centre at import, and each body's volume, are those of
  OpenCASCADE's own read of the file (`external.measure`), by the same tolerances; the faces
  and edges OpenCASCADE counts are shown beside the import's where they differ, and not held;
- it is meshed with a verdict, or the mesh job refuses it with a named cause, inside its
  budget, and the mesh's volume is OpenCASCADE's within 5e-3.

A file that imports as OpenCASCADE reads it and meshes with a verdict no worse than WARN, with
nothing in the import's check that blocks the model, is *as expected*. One that ends in a
refusal with its cause, in a mesh the gate fails, or behind a blocking row of the check *says
why*: no fault by this rule, and a row to triage, since whether the cause fits the file is not
something a machine can say. The run also writes `outcomes.json`, the record of each file's
outcome that is committed as `verification/external/outcomes.json`; the files never are.

With --rows DIR no job runs: the rows of the run in DIR are judged again against the recipes as
they are now, for a part whose file is still the file that ran (a changed expectation, read
without the hours).

It prints the table and writes it as `results.md` and, with every figure, `results.json` to
--out (default: a new temporary folder, named on exit). Exit status 0 whatever the rows say, as
`harness.corpus`: rows not as expected are triaged (ADR-239 item 5), and
`python -m harness.robustness` holds a run's rows to their baseline, as the phase-end run does
(M20.20, ADR-263).
"""

import argparse
import hashlib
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

from harness import repair as repairs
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
#: A file from outside the project that ended in a refusal with its cause, in a mesh the gate
#: fails or behind a blocking row of the import's check.
SAYS_WHY = "says why"
JUDGEMENTS = (AS_EXPECTED, KNOWN_LIMIT, BETTER, SAYS_WHY, NOT)
#: The expected outcome of a file from outside the project: what holds for any file.
ANY_FILE = "any file"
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
    #: Each body the import reports: its tag, volume, centre and sweep class.
    solids: list[dict[str, Any]] | None = None
    #: The candidate bonds the import found (area, gap, overlap), what its reading did about
    #: touching bodies and the pairs its geometry check reports as crossing.
    bonds: list[dict[str, float]] | None = None
    imprint: str = ""
    crossing: int | None = None
    #: The part's preparation steps: the applied job, the preview's bodies, faces and edges,
    #: the result's, and the volume of each body of the result.
    prepared: Stage | None = None
    preview: list[int] | None = None
    after: list[int] | None = None
    after_volumes: list[float] | None = None
    #: How each body was meshed: its tag, element, the reason it kept tetrahedra (a code), and
    #: the layers of its sweep.
    meshed_bodies: list[dict[str, Any]] | None = None
    #: The swept elements a line across the thinnest wall crosses.
    across: int | None = None
    #: The rows of the import's geometry check that block the model: severity error, with
    #: something in them.
    blocked: list[str] | None = None
    #: The mesh with repair Automatic beside the row's own, with repair Off: what repair did,
    #: both meshes as `harness.repair` records them, and whether SPEC 4.11's rule holds.
    repaired: dict[str, Any] | None = None
    #: Filled by the judge.
    #: For a file from outside the project whose counts at import are not those of
    #: OpenCASCADE's own read: the bodies, faces and edges OpenCASCADE counts.
    read_counts: list[int] | None = None
    volume_error: float | None = None
    centre_error: float | None = None
    mesh_volume_error: float | None = None
    did: str = ""
    judged: str = ""
    reasons: list[str] = field(default_factory=list)

    @property
    def seconds(self) -> float:
        stages = (self.imported, self.prepared, self.meshed)
        again = (self.repaired or {}).get("seconds") or 0.0
        return round(sum(s.seconds or 0.0 for s in stages if s is not None) + again, 1)


# ---- the mesh's own volume ----------------------------------------------------------------------

#: A rule exact for cubics on the reference tetrahedron: barycentric points and weights (of
#: the tetrahedron's volume, 1/6). A 10-node tetrahedron's Jacobian determinant is a cubic.
_RULE = [((0.25, 0.25, 0.25, 0.25), -0.8)] + [
    (tuple(0.5 if k == corner else 1 / 6 for k in range(4)), 0.45) for corner in range(4)
]
#: The mid-edge nodes of a 10-node tetrahedron in Gmsh's order (packages/spec/volume-mesh.md).
_MID_EDGES = ((0, 1), (1, 2), (2, 0), (3, 0), (3, 2), (3, 1))


def _blocks(data: bytes) -> tuple[Any, list[tuple[int, int, Any]]]:
    """The nodes of a version 3 `mesh.bin` and, for each body, its tag, its element type and
    its elements' node numbers. Read here from the format note, not with the worker's reader."""
    import numpy as np

    magic, version, order = struct.unpack_from("<4sII", data, 0)
    if magic != b"CFVM" or version != 3 or order not in (1, 2):
        raise ValueError("mesh.bin is not a version 3 volume mesh file.")
    nodes, _, indices, blocks = struct.unpack_from("<4I", data, 12)
    positions = np.frombuffer(data, "<f8", 3 * nodes, 48).reshape(nodes, 3)
    elements = np.frombuffer(data, "<u4", indices, 48 + 24 * nodes)
    table = np.frombuffer(data, "<i4", 5 * blocks, 48 + 24 * nodes + 4 * indices).reshape(-1, 5)
    out, start = [], 0
    for tag, code, per, _, count in table.tolist():
        out.append((tag, code, elements[start : start + per * count].reshape(count, per)))
        start += per * count
    return positions, out


def mesh_volume(data: bytes) -> float:
    """The volume of a version 3 `mesh.bin`, in cubic metres: the integral of each element's
    Jacobian determinant, so a curved 10-node tetrahedron or 20-node hexahedron counts as it is
    curved."""
    import numpy as np

    positions, blocks = _blocks(data)
    total = 0.0
    for _, code, nodes in blocks:
        x = positions[nodes]
        if code == 1:
            edges = x[:, 1:4] - x[:, :1]
            total += float(np.abs(np.linalg.det(edges)).sum()) / 6
        elif code == 2:
            for point, weight in _RULE:
                total += weight / 6 * float(np.abs(np.linalg.det(_jacobian(np, x, point))).sum())
        elif code == 4:
            for point, weight in _HEX_RULE:
                jacobians = np.einsum("eni,nj->eij", x, _hex_derivatives(np, point))
                total += weight * float(np.abs(np.linalg.det(jacobians)).sum())
        else:
            raise ValueError(
                f"mesh.bin holds elements of type {code}: 4- and 10-node tetrahedra and "
                "20-node hexahedra only here."
            )
    return total


#: The corners of the reference cube in Gmsh's order, and the two corners each mid-edge node of
#: a 20-node hexahedron lies between (packages/spec/volume-mesh.md).
_HEX_CORNERS = (
    (-1, -1, -1),
    (1, -1, -1),
    (1, 1, -1),
    (-1, 1, -1),
    (-1, -1, 1),
    (1, -1, 1),
    (1, 1, 1),
    (-1, 1, 1),
)
_HEX_EDGES = ((0, 1), (0, 3), (0, 4), (1, 2), (1, 5), (2, 3), (2, 6), (3, 7), (4, 5), (4, 7))
_HEX_EDGES += ((5, 6), (6, 7))
#: Gauss's three points in each direction: exact to the fifth degree, as the 20-node
#: hexahedron's Jacobian determinant needs for a straight-sided element.
_GAUSS = ((-(0.6**0.5), 5 / 9), (0.0, 8 / 9), (0.6**0.5, 5 / 9))
_HEX_RULE = [((a, b, c), wa * wb * wc) for a, wa in _GAUSS for b, wb in _GAUSS for c, wc in _GAUSS]


def _hex_derivatives(np: Any, point: tuple[float, float, float]) -> Any:
    """The derivatives, by the three reference coordinates at ``point``, of the twenty shape
    functions of the serendipity hexahedron, in Gmsh's node order."""
    out = np.zeros((20, 3))
    p = point
    for n, c in enumerate(_HEX_CORNERS):
        # N = (1 + x cx)(1 + y cy)(1 + z cz)(x cx + y cy + z cz - 2) / 8
        terms = [1 + p[k] * c[k] for k in range(3)]
        last = sum(p[k] * c[k] for k in range(3)) - 2
        for k in range(3):
            others = terms[(k + 1) % 3] * terms[(k + 2) % 3]
            out[n, k] = c[k] * others * (last + terms[k]) / 8
    for n, (a, b) in enumerate(_HEX_EDGES, 8):
        m = [(_HEX_CORNERS[a][k] + _HEX_CORNERS[b][k]) / 2 for k in range(3)]
        (along,) = [k for k in range(3) if m[k] == 0]
        u, v = [k for k in range(3) if k != along]
        # N = (1 - x_along^2)(1 + x_u m_u)(1 + x_v m_v) / 4
        out[n, along] = -2 * p[along] * (1 + p[u] * m[u]) * (1 + p[v] * m[v]) / 4
        out[n, u] = (1 - p[along] ** 2) * m[u] * (1 + p[v] * m[v]) / 4
        out[n, v] = (1 - p[along] ** 2) * (1 + p[u] * m[u]) * m[v] / 4
    return out


#: A hexahedron's faces by their corners, going round each counter-clockwise seen from outside.
_HEX_FACES = ((0, 3, 2, 1), (0, 1, 5, 4), (0, 4, 7, 3), (1, 2, 6, 5), (2, 3, 7, 6), (4, 5, 6, 7))


def elements_across(data: bytes, start: Any, end: Any, samples: int = 400) -> int:
    """The hexahedra of a `mesh.bin` that the straight line from ``start`` to ``end`` (metres)
    passes through: the elements through a wall, counted on the mesh itself. A hexahedron is
    taken by its eight corners, with flat faces, which a swept one has."""
    import numpy as np

    positions, blocks = _blocks(data)
    a, b = np.asarray(start, float), np.asarray(end, float)
    points = a + (b - a) * ((np.arange(samples) + 0.5) / samples)[:, None]
    reach = 1e-9 * float(np.linalg.norm(positions.max(axis=0) - positions.min(axis=0)))
    crossed = 0
    for _, code, nodes in blocks:
        if code != 4:
            continue
        corners = positions[nodes[:, :8]]
        inside = np.ones((samples, len(corners)), dtype=bool)
        for face in _HEX_FACES:
            origin = corners[:, face[0]]
            normal = np.cross(corners[:, face[1]] - origin, corners[:, face[3]] - origin)
            normal /= np.linalg.norm(normal, axis=1)[:, None]
            inside &= points @ normal.T - (origin * normal).sum(axis=1) <= reach
        crossed += int(inside.any(axis=0).sum())
    return crossed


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


def _valued(value: Any) -> str:
    return str(getattr(value, "value", value))


def _import_facts(row: Row, reference: Any) -> None:
    """What the import reports of the model, into ``row``."""
    row.bodies, row.faces = len(reference.bodies), len(reference.faces)
    row.edges = len(reference.edges or [])
    row.size = reference.size
    row.volume = sum(b.volume for b in reference.bodies)
    if row.volume and all(b.fingerprint is not None for b in reference.bodies):
        centre = [0.0, 0.0, 0.0]
        for body in reference.bodies:
            for axis, value in enumerate(body.fingerprint.centre):
                centre[axis] += body.volume * value / row.volume
        row.centre = centre
        row.solids = [
            {
                "tag": body.tag,
                "volume": body.volume,
                "centre": list(body.fingerprint.centre),
                "sweep": _valued(body.sweep.class_) if body.sweep is not None else None,
            }
            for body in reference.bodies
        ]
    if reference.bonds is not None:
        row.bonds = [
            {"area": b.area, "gap": b.gap, "overlap": b.overlap or 0.0} for b in reference.bonds
        ]
    if reference.imprint is not None:
        status = _valued(reference.imprint.status)
        left = reference.imprint.left_for
        row.imprint = f"{status}: {_valued(left)}" if left is not None else status
    if reference.check is not None:
        row.crossing = sum(
            c.count for c in reference.check.checks if _valued(c.check) == "interferences"
        )
        row.blocked = sorted(
            _valued(c.check)
            for c in reference.check.checks
            if _valued(c.severity) == "error" and c.count
        )


def recipe_of(steps: list[dict[str, Any]], reference: Any, solids: list[dict[str, Any]]) -> dict:
    """The prep recipe (version 1) of a part's steps: each body a step names by its place among
    the truth's bodies is found in the import by its volume and centre, and named to the
    recipe by its fingerprint, as the workbench names it."""
    from families.parts import pair_up

    bodies = list(reference.bodies)
    if solids:
        places = pair_up(
            [(b["volume"], tuple(b["centre"])) for b in solids],
            [(b.volume, tuple(b.fingerprint.centre)) for b in bodies],
            reference.size,
        )
        bodies = [bodies[place] for place in places if place is not None]

    def target(index: int) -> dict[str, Any]:
        body = bodies[index]
        mark = body.fingerprint
        return {
            "tag": body.tag,
            "fingerprint": {"centre": list(mark.centre), "size": mark.size, "type": mark.type},
        }

    out = []
    for n, step in enumerate(steps, 1):
        made: dict[str, Any] = {"id": f"step-{n}", "kind": step["kind"]}
        if step["kind"] == "split":
            made |= {
                "body": target(step["body"]),
                "point": list(step["point"]),
                "normal": list(step["normal"]),
                "keep": step["keep"],
            }
        elif step["kind"] == "imprint":
            made |= {"bodies": [], "tolerance": step["tolerance"]}
        elif step["kind"] == "suppress_body":
            made |= {"bodies": [target(index) for index in step["bodies"]]}
        else:
            raise ValueError(f"No step of the families is of the kind {step['kind']}.")
        out.append(made)
    return {"version": 1, "steps": out}


def _prepare(
    row: Row,
    record: dict[str, Any],
    parts: Path,
    folder: Path,
    reference: Any,
    limit: float,
) -> tuple[Path, Any] | None:
    """The part's steps through the prepare job, as a preview and then applied; the model and
    topology of the preparation made, or None when the job did not make one."""
    from clearfea_worker.prep import preparing
    from clearfea_worker.spec.geometry_schema import Topology

    path = parts / record["file"]
    solids = (record["truth"] or {}).get("solids") or []
    t0 = time.monotonic()
    made = None
    try:
        recipe = recipe_of(record["run"]["steps"], reference, solids)
        imprint = preparing.imprint_of(reference)
        for preview in (True, False):
            made = preparing.prepare_geometry(
                path,
                folder / ("preview" if preview else "prepare"),
                record["confirmed"],
                recipe,
                preview=preview,
                stopped=_timed(limit),
                imprint=imprint,
            )
            if preview:
                result = made.result
                row.preview = [result.bodies, result.faces, result.edges]
        row.prepared = Stage("ok")
    except Exception as exc:  # noqa: BLE001 - every refusal is a row
        row.prepared = _stage(exc, parts)
    row.prepared.seconds = round(time.monotonic() - t0, 1)
    if not row.prepared.ok or made is None or made.topology_path is None:
        return None
    topology = Topology.model_validate_json(made.topology_path.read_bytes())
    row.after = [len(topology.bodies), len(topology.faces), len(topology.edges or [])]
    row.after_volumes = [b.volume for b in topology.bodies]
    assert made.model_path is not None
    return made.model_path, topology


def run_part(
    record: dict[str, Any], parts: Path, work: Path, import_limit: float, mesh_limit: float
) -> Row:
    """One part through the import job, its preparation steps if it has any, and the mesh job;
    the row, not yet judged."""
    from clearfea_worker.prep import importing, meshing
    from clearfea_worker.prep.repairing import OFF, Repair
    from clearfea_worker.prep.sizing import Sizing
    from clearfea_worker.prep.sweeping import Methods
    from clearfea_worker.spec.geometry_schema import Topology

    row = Row(
        id=record["id"],
        family=record["family"],
        sweep=record["sweep"],
        step=record["step"],
        expected=expected_text(record["expect"]),
        sha256=record["sha256"],
    )
    run = record.get("run") or {}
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
    _import_facts(row, reference)

    model, prepared = path, False
    if run.get("steps"):
        made = _prepare(row, record, parts, folder, reference, import_limit)
        if made is None:
            shutil.rmtree(folder, ignore_errors=True)
            return row
        (model, reference), prepared = made, True

    detected = reference.unit.detected_unit
    unit = str(getattr(detected, "value", detected) or "mm")
    # A part of the repair family is meshed as `harness.repair` meshes: at a size that does
    # not resolve it. Every other part at a new simulation's defaults.
    sized: dict[str, Any] = (
        {"size": reference.size / repairs.SIZE_DIVISOR}
        if run.get("repair")
        else {"size": None, "sizing": Sizing()}
    )
    if run.get("automatic"):
        sized["methods"] = Methods(automatic=True, through_thickness=run["through"])

    def mesh(out: Path, repair: Any) -> Any:
        return meshing.mesh_preparation(
            model,
            reference,
            out,
            prepared=prepared,
            scaling=reference.scaling,
            unit=unit,
            order=2,
            repair=repair,
            stopped=_timed(mesh_limit),
            **sized,
        )

    t0 = time.monotonic()
    try:
        made = mesh(folder / "mesh", OFF)
        quality = made.result.quality
        gate = quality.gate
        row.meshed = Stage("ok")
        row.elements, row.nodes = made.result.elements, made.result.nodes
        row.verdict = _valued(gate.verdict)
        row.failed_elements, row.warned_elements = gate.failed_elements, gate.warned_elements
        data = made.mesh_path.read_bytes()
        row.mesh_volume = mesh_volume(data)
        row.meshed_bodies = [
            {
                "tag": b.tag,
                "element": _valued(b.element),
                "reason": b.reason.code if b.reason is not None else None,
                "layers": b.sweep.layers if b.sweep is not None else None,
            }
            for b in quality.bodies or []
        ]
        if run.get("probe"):
            row.across = elements_across(data, *run["probe"])
    except Exception as exc:  # noqa: BLE001
        row.meshed = _stage(exc, parts)
    row.meshed.seconds = round(time.monotonic() - t0, 1)
    if run.get("repair") and row.meshed.ok:
        row.repaired = _repaired(row, made, lambda: mesh(folder / "automatic", Repair()), parts)
    shutil.rmtree(folder, ignore_errors=True)
    return row


def _record(made: Any, seconds: float) -> repairs.Mesh:
    """A finished mesh as `harness.repair` records one."""
    quality = made.result.quality
    gate = quality.gate
    out = repairs.Mesh(
        elements=made.result.elements,
        verdict=_valued(gate.verdict),
        failed=gate.failed_elements,
        warned=gate.warned_elements,
        sha256=hashlib.sha256(made.mesh_path.read_bytes()).hexdigest(),
        seconds=seconds,
    )
    if quality.repair is not None:
        out.repair = quality.repair.model_dump(mode="json", by_alias=True, exclude_none=True)
    return out


def _repaired(row: Row, off: Any, automatic: Any, parts: Path) -> dict[str, Any]:
    """The mesh with repair Automatic beside the one with repair Off, by SPEC 4.11's rule."""
    assert row.meshed is not None
    first = _record(off, row.meshed.seconds or 0.0)
    t0 = time.monotonic()
    try:
        second = _record(automatic(), 0.0)
    except Exception as exc:  # noqa: BLE001
        stage = _stage(exc, parts)
        return {
            "holds": False,
            "why": f"the mesh with repair Automatic: {stage.outcome}",
            "off": asdict(first),
            "automatic": None,
            "seconds": round(time.monotonic() - t0, 1),
        }
    second.seconds = round(time.monotonic() - t0, 1)
    held, why = repairs.holds(first, second)
    return {
        "holds": held,
        "why": why,
        "off": asdict(first),
        "automatic": asdict(second),
        "seconds": second.seconds,
    }


# ---- the judge -----------------------------------------------------------------------------------


def expected_text(expect: dict[str, Any]) -> str:
    if expect["outcome"] == "refused":
        return f"{expect['stage']} refused: {expect['cause']}"
    if expect["outcome"] == "known limit":
        return f"known limit: {expect['shows']}"
    if expect["outcome"] == ANY_FILE:
        return "as any file: a mesh, or a refusal with its cause"
    return "meshed"


def summary(row: Row) -> str:
    """What the part did, in the words an expected outcome and a known limit are written in."""
    if not row.imported.ok:
        return f"import {row.imported.outcome}"
    if row.prepared is not None and not row.prepared.ok:
        return f"prepare {row.prepared.outcome}"
    if row.meshed is None:
        return "imported"
    if not row.meshed.ok:
        return f"mesh {row.meshed.outcome}"
    return f"meshed, {row.verdict}"


def relative(value: float, truth: float) -> float:
    return abs(value - truth) / abs(truth)


#: A bond's gap and overlap against the truth: a nanometre, or a thousandth of the value.
BOND_LENGTH = (1e-9, 1e-3)
#: A body that the Automatic method must sweep, by its class (SPEC 4.10; the one-to-one sweep,
#: M20.8a).
SWEPT_CLASS = "one_to_one"
#: Classes whose bodies the Automatic method may sweep since M20.8b (ADR-289), or keep to
#: tetrahedra with a reason: a stack or a turn whose section meshes into no good quads, or whose
#: walls are too thin for its hexahedra to pay.
MAY_SWEEP = ("stacked", "revolve")
TETRAHEDRA = ("C3D4", "C3D10")


def _bodies(row: Row, truth: dict[str, Any], off: list[str]) -> list[dict[str, Any] | None]:
    """Each body of the truth with the body the import reports for it, held to its own volume
    and sweep class; the import's bodies in the truth's order."""
    from families.parts import pair_up

    said = truth.get("solids") or []
    if not said or row.solids is None or not row.size:
        return []
    places = pair_up(
        [(b["volume"], tuple(b["centre"])) for b in said],
        [(b["volume"], tuple(b["centre"])) for b in row.solids],
        row.size,
    )
    found = [row.solids[place] if place is not None else None for place in places]
    for n, (body, other) in enumerate(zip(said, found, strict=True), 1):
        if other is None:
            continue
        error = relative(other["volume"], body["volume"])
        if error > IMPORT_TOLERANCE:
            _once(off, "a body's volume off")
            row.reasons.append(f"body {n}: its volume at import is off by {error:.1e}")
        if body.get("sweep") and other["sweep"] != body["sweep"]:
            _once(off, "sweep class differs")
            row.reasons.append(
                f"body {n}: its sweep class is {other['sweep']}, the truth {body['sweep']}"
            )
    return found


def _once(off: list[str], text: str) -> None:
    if text not in off:
        off.append(text)


def _together(row: Row, truth: dict[str, Any], tolerance: float, off: list[str]) -> None:
    """What the import found between the bodies, against the truth."""
    said = truth.get("together")
    if said is None:
        return
    if row.imprint != said["imprint"]:
        off.append("imprint differs")
        row.reasons.append(
            f"the import's imprint is '{row.imprint}', the truth '{said['imprint']}'"
        )
    if row.crossing is not None and row.crossing != said["crossing"]:
        off.append("crossing bodies differ")
        row.reasons.append(
            f"{row.crossing} pairs of bodies reported as crossing, the truth {said['crossing']}"
        )
    found, wanted = row.bonds or [], said["bonds"]
    if len(found) != len(wanted):
        off.append("bond pairs differ")
        row.reasons.append(f"{len(found)} candidate bonds, the truth {len(wanted)}")
        return

    def key(bond: dict[str, float]) -> tuple[float, float, float]:
        return bond["area"], bond["gap"], bond["overlap"]

    for bond, other in zip(sorted(wanted, key=key), sorted(found, key=key), strict=True):
        wrong = []
        if relative(other["area"], bond["area"]) > max(tolerance, IMPORT_TOLERANCE):
            wrong.append(f"area {other['area']:.6g} m2, the truth {bond['area']:.6g}")
        for name in ("gap", "overlap"):
            if abs(other[name] - bond[name]) > BOND_LENGTH[0] + BOND_LENGTH[1] * bond[name]:
                wrong.append(f"{name} {other[name]:.4g} m, the truth {bond[name]:.4g}")
        if wrong:
            _once(off, "bond pairs differ")
            row.reasons.append("a candidate bond: " + "; ".join(wrong))


def _steps(row: Row, truth: dict[str, Any], off: list[str]) -> None:
    """The model the preparation steps made, and the preview's counts, against the truth."""
    said = truth.get("after")
    if said is None or row.after is None:
        return
    wanted = [said["bodies"], said["faces"], said["edges"]]
    if row.preview != row.after:
        off.append("preview differs")
        row.reasons.append(
            f"the preview counts bodies, faces, edges {row.preview}, the steps made {row.after}"
        )
    if row.after != wanted:
        off.append("counts after the steps differ")
        row.reasons.append(f"after the steps: bodies, faces, edges {row.after}, the truth {wanted}")
    volumes, truths = sorted(row.after_volumes or []), sorted(said["volumes"])
    if len(volumes) != len(truths) or any(
        relative(a, b) > IMPORT_TOLERANCE for a, b in zip(volumes, truths, strict=False)
    ):
        off.append("volumes after the steps differ")
        row.reasons.append(f"after the steps: volumes {volumes}, the truth {truths}")


def _methods(
    row: Row, run: dict[str, Any], truth: dict[str, Any], found: list[Any], off: list[str]
) -> None:
    """How each body was meshed under the Automatic method, against its sweep class."""
    if not run.get("automatic") or row.meshed_bodies is None:
        return
    by_tag = {b["tag"]: b for b in row.meshed_bodies}
    for n, (body, other) in enumerate(zip(truth.get("solids") or [], found, strict=False), 1):
        meshed = by_tag.get(other["tag"]) if other is not None else None
        if meshed is None or not body.get("sweep"):
            continue
        swept = meshed["element"] not in TETRAHEDRA
        if body["sweep"] == SWEPT_CLASS or (body["sweep"] in MAY_SWEEP and swept):
            if not swept:
                _once(off, "not swept")
                why = meshed["reason"] or "no reason"
                row.reasons.append(f"body {n} is one-to-one and kept tetrahedra ({why})")
                continue
            through = run["through"]
            if (meshed["layers"] or 0) < through:
                _once(off, "fewer layers than asked")
                row.reasons.append(f"body {n}: {meshed['layers']} layers, {through} asked")
            if row.across is not None and row.across < through:
                _once(off, "fewer elements through the thickness than asked")
                row.reasons.append(
                    f"body {n}: {row.across} elements across its thinnest wall, {through} asked"
                )
        elif swept:
            _once(off, "swept against its class")
            row.reasons.append(f"body {n} is of the class {body['sweep']} and was swept")
        elif not meshed["reason"]:
            _once(off, "tetrahedra without a reason")
            row.reasons.append(f"body {n} kept tetrahedra and no reason is given")


#: What repair says when it found no tetrahedron to act on.
LEFT_ALONE = ("nothing_to_repair", "no_tetrahedra")


def _repair(row: Row, off: list[str]) -> None:
    """The mesh with repair Automatic beside the one with repair Off: SPEC 4.11's never-worse
    rule, and repair's own refusal, that a mesh with no element outside a limit is left as
    it is."""
    if row.repaired is None:
        return
    if not row.repaired["holds"]:
        off.append("repair made the mesh worse")
        row.reasons.append(f"with repair Automatic: {row.repaired['why']}")
        return
    first, second = row.repaired["off"], row.repaired["automatic"]
    outcome = (second["repair"] or {}).get("outcome", "")
    if first["failed"] + first["warned"] == 0 and outcome not in LEFT_ALONE:
        off.append("repair acted on a mesh with nothing to repair")
        row.reasons.append(
            f"with repair Off no element is outside a limit, and repair says '{outcome}'"
        )


def judge(record: dict[str, Any], row: Row) -> Row:
    """Fills ``row.did``, its errors against the truth, ``row.judged`` and the reasons."""
    truth, expect = record["truth"], record["expect"]
    run = record.get("run") or {}
    off: list[str] = []
    row.reasons = []
    row.expected = expected_text(expect)
    outside = expect["outcome"] == ANY_FILE
    if row.imported.ok and truth is not None:
        counts = [row.bodies, row.faces, row.edges]
        said = [truth["bodies"], truth["faces"], truth["edges"]]
        if outside:
            # OpenCASCADE's read is held for the bodies; its faces and edges are shown.
            if row.bodies != truth["bodies"]:
                off.append("bodies differ")
                row.reasons.append(f"{row.bodies} bodies, OpenCASCADE reads {truth['bodies']}")
            row.read_counts = said if counts != said else None
        elif counts != said:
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
        wanted = truth.get("blocked")
        if wanted is not None and row.blocked is not None and row.blocked != sorted(wanted):
            off.append("blocking checks differ")
            row.reasons.append(
                f"the import's check blocks on {row.blocked or 'nothing'}, "
                f"the truth {sorted(wanted) or 'nothing'}"
            )
        found = _bodies(row, truth, off)
        _together(row, truth, record["tolerance"], off)
        _steps(row, truth, off)
        if row.mesh_volume is not None:
            # A part with preparation steps is meshed as they left it.
            after = truth.get("after")
            volume = sum(after["volumes"]) if after else truth["volume"]
            row.mesh_volume_error = relative(row.mesh_volume, volume)
            if row.mesh_volume_error > record["tolerance"]:
                off.append("mesh volume off")
                row.reasons.append(
                    f"the mesh's volume is off by {row.mesh_volume_error:.1e}, "
                    f"over {record['tolerance']:.0e}"
                )
        _methods(row, run, truth, found, off)
        _repair(row, off)
    row.did = "; ".join([summary(row), *off])
    if outside:
        return _any_file(record, row, off)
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
        stages = (row.meshed, row.prepared, row.imported)
        message = next((s.message for s in stages if s is not None and s.message), "")
        if message:
            row.reasons.append(message)
    return row


def _honest(stage: Stage | None) -> bool:
    """Whether a job that did not make its result refused with a named cause."""
    return stage is not None and stage.outcome.startswith("refused: ")


def _any_file(record: dict[str, Any], row: Row, off: list[str]) -> Row:
    """The judgement of a file from outside the project (ADR-239 item 6): as expected when it
    imports as OpenCASCADE reads it and meshes well; *says why* when it ends in a refusal
    with its cause, a mesh the gate fails or a blocking row of the import's check; not as
    expected on a fault, an error, a time limit or a difference from OpenCASCADE's read."""
    truth = record["truth"]
    stages = (row.meshed, row.prepared, row.imported)
    message = next((s.message for s in stages if s is not None and s.message), "")
    if row.blocked:
        row.did += f"; the import's check blocks: {', '.join(row.blocked)}"
    if truth is None:
        row.reasons.append(f"nothing to hold the import to: {record.get('no_truth', '')}")
    if off:
        row.judged = NOT
    elif not row.imported.ok:
        row.judged = SAYS_WHY if _honest(row.imported) else NOT
        if truth is not None:
            bodies = truth["bodies"]
            row.reasons.append(f"OpenCASCADE reads {bodies} bod{'y' if bodies == 1 else 'ies'}")
    elif row.meshed is None or not row.meshed.ok:
        row.judged = SAYS_WHY if _honest(row.meshed) else NOT
    elif row.verdict == "fail" or row.blocked:
        row.judged = SAYS_WHY
    else:
        row.judged = AS_EXPECTED
    if row.judged == NOT:
        row.reasons.insert(0, "expected: a mesh, or a refusal that names its cause")
    if row.judged != AS_EXPECTED and message:
        row.reasons.append(message)
    return row


def found_text(row: Row) -> str:
    """What the later families look at, in a few words: the bonds, each body's method, the
    preparation's counts, what repair did."""
    parts = []
    if row.read_counts:
        parts.append(f"OpenCASCADE counts {' / '.join(map(str, row.read_counts))}")
    if row.blocked:
        parts.append(f"the import's check blocks: {', '.join(row.blocked)}")
    if row.bonds is not None and (row.bodies or 0) > 1:
        bonds = f"{len(row.bonds)} bond{'' if len(row.bonds) == 1 else 's'}"
        parts.append(f"{bonds}, imprint {row.imprint or 'not recorded'}, {row.crossing} crossing")
    if row.after is not None:
        same = "the same" if row.preview == row.after else f"{row.preview}"
        parts.append(f"steps made {' / '.join(map(str, row.after))}, preview {same}")
    for body in row.meshed_bodies or []:
        if body["layers"] is not None:
            across = "" if row.across is None else f", {row.across} across"
            parts.append(f"body {body['tag']} swept, {body['layers']} layers{across}")
        elif body["reason"]:
            parts.append(f"body {body['tag']} tetrahedra ({body['reason']})")
    if row.repaired is not None:
        auto = row.repaired["automatic"]
        if auto is None:
            parts.append(row.repaired["why"])
        else:
            record = auto["repair"]
            parts.append(
                f"repair {record.get('outcome', '')}: {auto['elements']:,} elements, "
                f"{auto['verdict']} ({auto['failed']} / {auto['warned']})"
            )
    return "; ".join(parts)


# ---- the tables ----------------------------------------------------------------------------------


def _error(value: float | None) -> str:
    return "" if value is None else f"{value:.1e}"


def table(rows: list[Row]) -> str:
    columns = ["Part", "Expected", "Did", "Bodies / faces / edges", "Volume at import, error"]
    columns += ["Elements", "Verdict (failed / warned)", "Mesh volume, error", "Found"]
    columns += ["Import s", "Steps s", "Mesh s", "Judged"]
    lines = ["| " + " | ".join(columns) + " |", "|" + "---|" * len(columns)]
    for r in rows:
        counts = f"{r.bodies} / {r.faces} / {r.edges}" if r.bodies is not None else ""
        verdict = r.verdict and f"{r.verdict} ({r.failed_elements} / {r.warned_elements})"
        judged = r.judged if r.judged != NOT else f"**{NOT}**"
        if r.judged in (NOT, SAYS_WHY):
            judged += f": {'; '.join(r.reasons)}"
        cells = [r.id, r.expected, r.did, counts, _error(r.volume_error)]
        cells += [f"{r.elements:,}" if r.elements else "", verdict, _error(r.mesh_volume_error)]
        cells += [found_text(r), _seconds(r.imported), _seconds(r.prepared), _seconds(r.meshed)]
        cells.append(judged)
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


def by_source(rows: list[Row]) -> str:
    """The files from outside the project by source and group: how many import, mesh and
    pass the quality limits, and how each group was judged."""
    groups: dict[tuple[str, str], list[Row]] = {}
    for r in rows:
        groups.setdefault((r.family, r.sweep), []).append(r)
    columns = ["Source", "Group", "Files", "Imported", "Meshed", "pass / warn / fail"]
    columns += [AS_EXPECTED, SAYS_WHY, NOT]
    lines = ["| " + " | ".join(columns) + " |", "|" + "---|" * len(columns)]
    for (family, sweep), members in [*groups.items(), (("all", ""), rows)]:
        verdicts = [sum(r.verdict == v for r in members) for v in ("pass", "warn", "fail")]
        cells = [family, sweep, len(members), sum(r.imported.ok for r in members)]
        cells += [sum(bool(r.meshed and r.meshed.ok) for r in members)]
        cells += [" / ".join(map(str, verdicts))]
        cells += [sum(r.judged == j for r in members) for j in (AS_EXPECTED, SAYS_WHY, NOT)]
        lines.append("| " + " | ".join(map(str, cells)) + " |")
    return "\n".join(lines)


def by_outcome(rows: list[Row]) -> str:
    """What the files did, each outcome once with the files that ended so: the list a triage
    by cause starts from."""
    ends: dict[tuple[str, str, str], list[str]] = {}
    for r in rows:
        ends.setdefault((r.judged, r.family, r.did), []).append(r.id)
    lines = ["| Judged | Source | What the file did | Files | Which |", "|---|---|---|---|---|"]
    order = {judged: n for n, judged in enumerate((NOT, SAYS_WHY, AS_EXPECTED))}
    for (judged, family, did), ids in sorted(
        ends.items(), key=lambda item: (order.get(item[0][0], 9), item[0][1], -len(item[1]))
    ):
        which = ", ".join(ids[:6]) + (f" and {len(ids) - 6} more" if len(ids) > 6 else "")
        mark = f"**{judged}**" if judged == NOT else judged
        lines.append(f"| {mark} | {family} | {did.replace('|', '/')} | {len(ids)} | {which} |")
    return "\n".join(lines)


def outcomes(records: list[dict[str, Any]], rows: dict[str, Row]) -> list[dict[str, Any]]:
    """The record of each outside file's outcome (ADR-239 item 6): its source, path and
    SHA-256, what it did, its counts, its verdict and its time. This is what is committed;
    the file never is."""
    out = []
    for record in records:
        row = rows.get(record["id"])
        if row is None:
            continue
        out.append(
            {
                "id": row.id,
                "source": record["family"],
                "path": record["path"],
                "sha256": record["sha256"],
                "outcome": row.did,
                "judged": row.judged,
                "import": row.imported.outcome,
                "mesh": row.meshed.outcome if row.meshed is not None else None,
                "bodies": row.bodies,
                "faces": row.faces,
                "edges": row.edges,
                "elements": row.elements,
                "verdict": row.verdict or None,
                "failed_elements": row.failed_elements,
                "warned_elements": row.warned_elements,
                "seconds": row.seconds,
            }
        )
    return out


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
    for name in ("imported", "prepared", "meshed"):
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
    parser.add_argument(
        "--external",
        type=Path,
        help="run the files from outside the project that `python -m external` fetched here",
    )
    args = parser.parse_args(argv)
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from families import generate

    out = (args.out or Path(tempfile.mkdtemp(prefix="clearfea-families-"))).resolve()
    out.mkdir(parents=True, exist_ok=True)
    outside = args.external is not None
    if outside:
        from external import fetch, measure

        parts = args.external.resolve()
        try:
            records = measure.records(parts, args.only)
        except fetch.CheckFailed as failed:
            print(failed, file=sys.stderr)
            return 1
        if not records:
            print("No file matches.", file=sys.stderr)
            return 2
        args.name = "outside"
        print(f"{len(records)} files from outside the project in {parts}", flush=True)
    else:
        try:
            chosen = generate.select(args.name, args.only)
        except ValueError as err:
            parser.error(str(err))
        if not chosen:
            print("No part matches.", file=sys.stderr)
            return 2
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
        if outside:
            text = f"# Files from outside the project\n\n{totals(done, wall)}\n\n"
            text += f"## By source\n\n{by_source(done)}\n\n"
            text += f"## What the files did\n\n{by_outcome(done)}\n\n"
            text += f"## Every file\n\n{table(done)}\n"
            record = {"version": 1, "files": outcomes(records, rows)}
            (out / "outcomes.json").write_text(json.dumps(record, indent=1) + "\n")
        else:
            text = f"# Generated part families, the {args.name} set\n\n{totals(done, wall)}\n\n"
            text += f"## Where each sweep stops\n\n{by_sweep(done)}\n\n"
            text += f"## Every part\n\n{table(done)}\n"
        if not finished:
            text += f"\nStopped after {len(done)} of {len(records)} parts.\n"
        (out / "results.md").write_text(text)
        document = {
            "kind": "external" if outside else "families",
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
