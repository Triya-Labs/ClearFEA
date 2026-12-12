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
- a mesh with an inverted element or more elements than ClearFEA meshes is refused, as before;
- ``mesh.bin`` (volume mesh version 3, its face and edge maps and the interfaces between bodies)
  and ``display.bin`` are written by ClearFEA's own code (`meshing/`), with the quality summary.

Events go to stdout as JSON lines (`child.py`); a failure is an ``error`` event with
``category``, ``cause`` and ``message``.
"""

import json
import sys
import traceback
from dataclasses import replace
from pathlib import Path
from typing import Any

from ..geometry.display import write_display
from ..geometry.importer import gmsh_session, software
from ..meshing.mesher import (
    _TETRAHEDRON,
    MAX_ELEMENTS,
    MeshFailure,
    _inverted,
    _volume_mesh,
    interfaces,
    no_extent,
    quality,
)
from ..meshing.volume import TET_FACES, VolumeMesh, write_volume_mesh
from ..spec.geometry_schema import Topology
from ..spec.simulation_schema import MeshResult
from ..spec.simulation_schema import Software as MeshSoftware
from .child import emit
from .mesh_engine import MESH_INPUT

#: The engine's mesh file, the one file of its output ClearFEA reads.
ENGINE_MESH = "mesh.msh"
#: How far outside an entity's box one of its nodes may lie, relative to the model's size. The
#: boxes are OpenCASCADE's, which already enclose the entity; this only absorbs rounding.
BOX_TOLERANCE = 1e-6


def _inside(point: tuple[float, float, float], box: list[float], pad: float) -> bool:
    return all(box[i] - pad <= point[i] <= box[i + 3] + pad for i in range(3))


def _union(boxes: list[list[float]]) -> list[float]:
    return [min(b[i] for b in boxes) for i in range(3)] + [
        max(b[i] for b in boxes) for i in range(3, 6)
    ]


def mesh_mismatches(mesh: VolumeMesh, reference: Topology) -> list[str]:
    """Where the mesh does not hold the preparation's entities as ``reference`` describes them,
    in words; empty when the hand-over is right. Pure."""
    problems: list[str] = []
    npe = len(mesh.elements) // max(mesh.element_count, 1)
    pad = BOX_TOLERANCE * reference.size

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
        if set(mesh.edges) != set(edges):
            problems.append(f"edges {sorted(mesh.edges)} where the preparation has {sorted(edges)}")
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
    for tag, (first, count) in mesh.bodies.items():
        body_of[first : first + count] = [tag] * count
        if count == 0:
            problems.append(f"body {tag} has no elements")
            continue
        nodes = set(mesh.elements[first * npe : (first + count) * npe])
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
            mesh.elements[e * npe + corner] for e, local in entries for corner in TET_FACES[local]
        }
        if n := outside(nodes, faces[tag].bbox):
            problems.append(f"{n} nodes of face {tag} lie outside it")
    return problems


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
        problems = mesh_mismatches(mesh, reference)
        if problems:
            raise MeshFailure(
                "platform_fault",
                "handover_mismatch",
                "The engine's mesh does not hold the preparation's model as its topology "
                f"describes it ({len(problems)} differences, first: {problems[0]}). This is a "
                "fault in ClearFEA, not in your geometry or settings; the mesh uses no solver "
                "time. Try again later.",
            )
        inverted = _inverted(gmsh)
        if inverted:
            raise MeshFailure(
                "user_fault",
                "inverted_elements",
                f"The mesh has {inverted} distorted elements that the solver cannot use. "
                f"Try a smaller mesh size than {ours['sizeText']}.",
            )
        elements = len(gmsh.model.mesh.getElementsByType(_TETRAHEDRON[order])[0])
        if elements > MAX_ELEMENTS:
            raise MeshFailure(
                "user_fault",
                "mesh_too_large",
                f"The mesh has {elements:,} elements, more than the {MAX_ELEMENTS:,} ClearFEA "
                "can mesh. Make the mesh sizes larger.",
            )
        summary = quality(gmsh)
        emit(
            "log",
            level="info",
            text=f"Mesh hand-over verified: {len(mesh.bodies)} bodies, {len(mesh.faces)} faces, "
            f"{len(mesh.edges)} edges",
        )
        mesh = replace(mesh, interfaces=interfaces(mesh, reference))
        versions = software(gmsh)
    out_dir.mkdir(parents=True, exist_ok=True)
    write_volume_mesh(out_dir / "mesh.bin", mesh)
    triangles = write_display(out_dir / "display.bin", patches)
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
