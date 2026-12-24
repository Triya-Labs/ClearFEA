# SPDX-License-Identifier: AGPL-3.0-or-later
"""ClearFEA's own child of a mesh job: the mesh's hand-over check and ClearFEA's files (M20.4b,
ADR-223).

Usage: ``python -m clearfea_worker.prep.mesh_finish <job_dir>``, after the engine's mesh worker
(`mesh_engine.py`) has written its ``mesh.msh`` into the job's ``out`` folder. Nothing else the
engine writes is read (SPEC 4.9 item 4). The mesh is opened in Gmsh, which keeps the entity of
every node and element, and:

- the hand-over is checked (`mesh_mismatches`): the mesh holds exactly the bodies, faces and
  edges of the preparation's ``topology.json``, every one of them meshed; every node of a face's
  triangles, an edge's segments and a body's elements lies inside that entity's box; and every
  surface triangle is the face of an element of a body the face bounds. A mismatch is a fault
  in ClearFEA (platform fault), never the user's;
- a mesh with more elements than ClearFEA meshes is refused, as before;
- every element is measured and the mesh graded by SPEC 4.3's gate (`quality.py`, M20.9a): a
  mesh with an inverted element is no longer refused here but kept with the verdict FAIL, which
  refuses every run on it, and with the elements that failed; each body's row in the summary
  carries its own warned elements (M20.36, ADR-266);
- ``mesh.bin`` (volume mesh version 3, its face and edge maps and the interfaces between bodies)
  and ``display.bin`` are written by ClearFEA's own code (`meshing/`), with the quality summary;
  ``quality.bin`` holds each element's metrics and gate rows (`quality.element_file`, M20.9c).

Events go to stdout as JSON lines (`child.py`); a failure is an ``error`` event with
``category``, ``cause`` and ``message``.
"""

import json
import math
import sys
import traceback
from dataclasses import replace
from pathlib import Path
from typing import Any

from ..geometry.display import write_display
from ..geometry.importer import gmsh_session, software
from ..meshing.mesher import (
    MAX_ELEMENTS,
    MeshFailure,
    _volume_mesh,
    interfaces,
    no_extent,
    quality,
)
from ..meshing.volume import ElementType, VolumeMesh, write_volume_mesh
from ..spec.geometry_schema import Topology
from ..spec.simulation_schema import (
    MeshBody,
    MeshCurving,
    MeshGate,
    MeshMetric,
    MeshRepairRecord,
    MeshResult,
)
from ..spec.simulation_schema import Software as MeshSoftware
from . import repairing, sweeping, volumes
from .child import emit
from .curving import RECORD, empty_record
from .evidence import ANOTHER_MESH
from .mesh_engine import MESH_INPUT
from .quality import element_file, gate, measure, metric_table, node_faults, warned_by_body

#: The engine's mesh file, the one file of its output ClearFEA reads.
ENGINE_MESH = "mesh.msh"
#: How far outside an entity's box one of its nodes may lie, relative to the model's size
#: (ADR-244). The boxes are OpenCASCADE's, and on a real file they do not always enclose the
#: entity's mesh: a vertex may lie off the end of its curve within the vertex's tolerance, and the
#: mesh puts the edge's end node on the vertex (on the pilot models up to 3.4e-5 of the size outside
#: the curve's box); and the box OpenCASCADE gives a face of a general surface is approximate (on
#: chess_king one such face's box missed nodes of the face by up to 3.8e-4). 1e-3 holds both with
#: room; a node of another entity, or one moved off its entity, lies farther out than that.
BOX_TOLERANCE = 1e-3


def _inside(point: tuple[float, float, float], box: list[float], pad: float) -> bool:
    return all(box[i] - pad <= point[i] <= box[i + 3] + pad for i in range(3))


def _union(boxes: list[list[float]]) -> list[float]:
    return [min(b[i] for b in boxes) for i in range(3)] + [
        max(b[i] for b in boxes) for i in range(3, 6)
    ]


def mesh_mismatches(mesh: VolumeMesh, reference: Topology, moved: float = 0.0) -> list[str]:
    """Where the mesh does not hold the preparation's entities as ``reference`` describes them,
    in words; empty when the hand-over is right. ``moved``: the farthest automatic repair moved a
    node (M20.9b, at most what SPEC 4.11 allows), by which a node may lie outside its entity's
    box. Pure."""
    problems: list[str] = []
    pad = max(BOX_TOLERANCE * reference.size, moved * (1 + 1e-9))

    def point(n: int) -> tuple[float, float, float]:
        p = mesh.positions
        return (p[3 * n], p[3 * n + 1], p[3 * n + 2])

    def outside(nodes: list[int] | set[int], box: list[float]) -> int:
        return sum(1 for n in nodes if not _inside(point(n), box, pad))

    faces = {f.tag: f for f in reference.faces}
    bodies = {b.tag: b for b in reference.bodies}
    if set(mesh.bodies) != set(bodies):
        problems.append(f"bodies {sorted(mesh.bodies)} where the preparation has {sorted(bodies)}")
    if set(mesh.faces) != set(faces):
        problems.append(f"faces {sorted(mesh.faces)} where the preparation has {sorted(faces)}")
    if reference.edges is not None:
        edges = {e.tag: e for e in reference.edges}
        # An edge of no length (a degenerate edge of a surface, at a pole or an apex), or one that
        # closes a gap in a face's boundary (M20.45, ADR-281), is left out of topology.json
        # (`geometry.importer.edges`), while the engine's mesh keeps it as an entity without
        # nodes (ADR-244). It holds nothing of the mesh, so it is left out here too.
        meshed = {t for t, nodes in mesh.edges.items() if t in edges or nodes}
        if meshed != set(edges):
            problems.append(f"edges {sorted(meshed)} where the preparation has {sorted(edges)}")
        for tag, nodes in sorted(mesh.edges.items()):
            if tag in edges:
                if not nodes:
                    if not no_extent(edges[tag].length, reference.size):
                        problems.append(f"edge {tag} has no segments")
                elif count := outside(set(nodes), edges[tag].bbox):
                    problems.append(f"{count} nodes of edge {tag} lie outside it")
    if problems:
        return problems

    body_of: list[int] = [0] * mesh.element_count
    # Each element's first node and type: a body is one block of tetrahedra or, swept, of
    # hexahedra (M20.8a), stored block after block in the order of their first elements.
    start: list[int] = [0] * mesh.element_count
    kind_of: list[ElementType] = [mesh.element_type(next(iter(mesh.bodies)))] * mesh.element_count
    offset = 0
    for tag, (first, count) in sorted(mesh.bodies.items(), key=lambda b: b[1][0]):
        kind = mesh.element_type(tag)
        body_of[first : first + count] = [tag] * count
        start[first : first + count] = range(offset, offset + count * kind.nodes, kind.nodes)
        kind_of[first : first + count] = [kind] * count
        if count == 0:
            problems.append(f"body {tag} has no elements")
            continue
        nodes = set(mesh.elements[offset : offset + count * kind.nodes])
        offset += count * kind.nodes
        box = _union([faces[f].bbox for f in bodies[tag].faces if f in faces])
        if n := outside(nodes, box):
            problems.append(f"{n} nodes of body {tag} lie outside it")
    for tag, entries in sorted(mesh.faces.items()):
        if not entries:
            problems.append(f"face {tag} has no surface elements")
            continue
        wrong_body = sorted({body_of[e] for e, _ in entries} - set(faces[tag].bodies))
        if wrong_body:
            problems.append(f"face {tag} lies on elements of bodies {wrong_body}")
        nodes = {
            mesh.elements[start[e] + corner]
            for e, local in entries
            for corner in kind_of[e].faces[local]
        }
        if n := outside(nodes, faces[tag].bbox):
            problems.append(f"{n} nodes of face {tag} lie outside it")
    return problems


def curved(job_dir: Path) -> dict[str, Any]:
    """What the curving rule did (`curving.py`), or nothing, when no quadratic tetrahedron was
    curved (the engine gave every edge straight)."""
    path = job_dir / RECORD
    return json.loads(path.read_text()) if path.exists() else empty_record()


def gate_line(graded: dict[str, Any]) -> str:
    """The job log's line for the gate: the verdict and every row that counted something."""
    counted = [f"{r['label']}: {r['count']:,} {r['unit']}" for r in graded["rules"] if r["count"]]
    return f"Mesh quality gate (SPEC 4.3): {graded['verdict'].upper()}" + (
        f" ({'; '.join(counted)})" if counted else ""
    )


def repair_line(entry: dict[str, Any]) -> str:
    """The job log's line for automatic repair (M20.9b)."""
    return (
        f"Automatic repair (SPEC 4.11): {entry['outcome'].replace('_', ' ')}; "
        f"{entry.get('before', 0):,} of {entry.get('tetrahedra', 0):,} linear tetrahedra at or "
        f"below the target before, {entry.get('after', 0):,} after"
    )


def finish(job_dir: Path) -> dict[str, Any]:
    ours = json.loads((job_dir / MESH_INPUT).read_text())
    engine_input = json.loads((job_dir / "input.json").read_text())
    reference = Topology.model_validate_json(Path(ours["topology"]).read_bytes())
    order = int(ours["order"])
    out_dir = Path(ours["out_dir"])
    with gmsh_session() as gmsh:
        emit("progress", progress=0, phase="handover", message="Reading the engine's mesh")
        gmsh.open(str(Path(engine_input["out_dir"]) / ENGINE_MESH))
        mesh, patches = _volume_mesh(gmsh, order)
        # Automatic repair may move a node off its entity, as far as SPEC 4.11 allows (M20.9b).
        repaired = repairing.read_record(job_dir) or repairing.record(None, 0)
        problems = mesh_mismatches(mesh, reference, float(repaired.get("largestNodeMove") or 0.0))
        if problems:
            raise MeshFailure(
                "platform_fault",
                "handover_mismatch",
                "The engine's mesh does not hold the preparation's model as its topology "
                f"describes it ({len(problems)} differences, first: {problems[0]}). This is a "
                "fault in ClearFEA, not in your geometry or settings; the mesh uses no solver "
                f"time. {ANOTHER_MESH}",
            )
        elements = mesh.element_count
        if elements > MAX_ELEMENTS:
            raise MeshFailure(
                "user_fault",
                "mesh_too_large",
                f"The mesh has {elements:,} elements, more than the {MAX_ELEMENTS:,} ClearFEA "
                "can mesh. Make the mesh sizes larger.",
            )
        summary = quality(gmsh)
        emit("progress", progress=50, phase="quality", message="Measuring the mesh's quality")
        measured = measure(gmsh, order)
        # Each body's mesh against its geometry (M20.39, ADR-269): the parent refuses the mesh
        # when one is off by more than the limit, after automatic repair's never-worse choice.
        volume_errors = volumes.differences(
            volumes.body_volumes(gmsh), {b.tag: b.volume for b in reference.bodies}
        )
        emit(
            "log",
            level="info",
            text=f"Mesh hand-over verified: {len(mesh.bodies)} bodies, {len(mesh.faces)} faces, "
            f"{len(mesh.edges)} edges",
        )
        mesh = replace(mesh, interfaces=interfaces(mesh, reference))
        versions = software(gmsh)
    duplicate, free = node_faults(mesh, reference.size)
    graded = gate(measured, duplicate, free)
    summary = summary.model_copy(
        update={
            "gate": MeshGate.model_validate(graded),
            "metrics": [MeshMetric.model_validate(m) for m in metric_table(measured)],
            "curving": MeshCurving.model_validate(curved(job_dir)) if order == 2 else None,
            "repair": MeshRepairRecord.model_validate(repaired),
        }
    )
    emit("log", level="info", text=gate_line(graded))
    if repaired["outcome"] != "off":
        emit("log", level="info", text=repair_line(repaired))
    # Each body's elements and method, with the reason a body that asked for hexahedra did not
    # get them (SPEC 4.5, 4.10; M20.8a), and its warned elements (M20.36, ADR-266), which a run
    # holds to a share of the body as it holds the mesh's to a share of the mesh.
    warned = warned_by_body(measured)
    # Each body's nodes (M20.50, ADR-292): a run counts the nodes of hexahedral bodies by what the
    # solver was measured to need for them.
    nodes = body_node_counts(mesh)
    bodies = [
        {
            **row,
            "nodes": nodes[row["tag"]],
            "warnedElements": warned.get(row["tag"], 0),
            "volumeError": volume_errors.get(row["tag"], math.nan),
        }
        for row in sweeping.body_rows(mesh, sweeping.read_record(job_dir))
    ]
    if unmeasured := [b["tag"] for b in bodies if not math.isfinite(b["volumeError"])]:
        raise MeshFailure(
            "platform_fault",
            "volume_unmeasured",
            f"The volume of {'body' if len(unmeasured) == 1 else 'bodies'} "
            f"{', '.join(map(str, unmeasured))} could not be measured against the geometry's. "
            "This is a fault in ClearFEA, not in your geometry or settings; the mesh uses no "
            f"solver time. {ANOTHER_MESH}",
        )
    summary = summary.model_copy(update={"bodies": [MeshBody.model_validate(b) for b in bodies]})
    if line := sweeping.summary_line(bodies):
        emit("log", level="info", text=line)
    if line := volumes.log_line(bodies):
        emit("log", level="info", text=line)
    out_dir.mkdir(parents=True, exist_ok=True)
    write_volume_mesh(out_dir / "mesh.bin", mesh)
    triangles = write_display(out_dir / "display.bin", patches)
    # Each element's metrics and gate rows, for the browser's quality views (M20.9c, ADR-245).
    (out_dir / "quality.bin").write_bytes(element_file(measured))
    result = MeshResult(
        order=order,
        nodes=mesh.node_count,
        elements=mesh.element_count,
        surface_triangles=triangles,
        edges=len(mesh.edges),
        quality=summary,
        software=MeshSoftware(gmsh=versions.gmsh, occt=versions.occt),
    )
    return result.model_dump(mode="json", by_alias=True)


def body_node_counts(mesh: VolumeMesh) -> dict[int, int]:
    """Each body's nodes: the distinct nodes of its elements, those it shares with another body
    included (M20.50, ADR-292). The bodies' runs of elements follow one another in
    ``mesh.elements`` in the order of their first elements, each element with its type's nodes
    (as ``deck.elements.Cells`` reads them) (pure)."""
    import numpy as np

    flat = np.asarray(mesh.elements, dtype=np.int64)
    counts: dict[int, int] = {}
    offset = 0
    for body, (_, count) in sorted(mesh.bodies.items(), key=lambda item: item[1][0]):
        size = count * mesh.element_type(body).nodes
        counts[body] = int(np.unique(flat[offset : offset + size]).size)
        offset += size
    return counts


def main(argv: list[str]) -> int:
    job_dir = Path(argv[1])
    try:
        result = finish(job_dir)
    except MeshFailure as failure:
        emit("error", error=failure.message, category=failure.category, cause=failure.cause)
        return 3
    except Exception as error:  # reported to the parent, which fails the job as a platform fault
        emit("error", error=f"{type(error).__name__}: {error}", traceback=traceback.format_exc())
        return 2
    emit("result", mesh=result)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
