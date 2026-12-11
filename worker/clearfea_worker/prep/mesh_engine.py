# SPDX-License-Identifier: AGPL-3.0-or-later
"""The engine's mesh worker, with ClearFEA's checks of the model before it meshes (M20.4b, ADR-223).

Usage: ``python -m clearfea_worker.prep.mesh_engine <job_dir>``, once the adapter (`meshing.py`)
has written the engine's ``input.json`` and ClearFEA's ``clearfea-mesh.json`` into the job folder.

SPEC 3.8 rule 5: the mesh job loads the preparation's model and verifies it against the stored
topology before meshing. Two reads are checked against the preparation's ``topology.json`` with
the comparison the mesh job has always used (`meshing.mesher.topology_mismatch`: the same tags,
and every face, edge and body where it was, within 1e-9):

1. *An independent read* by Gmsh's own OpenCASCADE import, not the engine's kernel, as the mesh
   job read the file before the engine: the prepared model's BREP file, or the STEP file at the
   import's scale. A first preparation that the import healed is skipped here (Gmsh alone cannot
   heal as the engine healed), and the log says so; the second check still holds it.
2. *The engine's own read*, the model the engine then meshes: the engine's ``load_geometry`` is
   called as the engine calls it, and ClearFEA's topology of the model it loaded is compared
   with ``topology.json`` before the engine goes on to mesh it. A geometry imported before the
   engine whose model the engine reads otherwise fails here, as ADR-210 reading 7 says.

Then the engine meshes the model as its own worker does (``mesh_worker.main``), writing its
files into the job's ``out`` folder. ClearFEA reads only its ``mesh.msh`` (`mesh_finish.py`).
Events go to stdout as JSON lines (`child.py`). A failed check is an ``error`` event whose text
starts with ``PreparationMismatch`` (the engine's read) or that carries ``category`` and
``cause`` (the independent read).
"""

import json
import sys
import traceback
from pathlib import Path
from typing import Any

from ..geometry.importer import gmsh_session, import_options, topology
from ..meshing.mesher import topology_mismatch
from ..spec.geometry_schema import Topology
from .child import emit

#: ClearFEA's part of the mesh job folder, written by the adapter (`meshing.py`).
MESH_INPUT = "clearfea-mesh.json"
#: The start of the engine's error text when its read of the model differs from topology.json.
MISMATCH = "PreparationMismatch"


class PreparationMismatch(Exception):
    """The model the engine loaded is not the preparation that topology.json describes."""


def independent_read(model: Path, scaling: float, reference: Topology) -> list[int]:
    """Faces whose identity differs between topology.json and Gmsh's own read of ``model``."""
    with gmsh_session() as gmsh:
        import_options(gmsh, scaling)
        gmsh.model.occ.importShapes(str(model))
        gmsh.model.occ.synchronize()
        return topology_mismatch(reference, topology(gmsh, reference.unit, scaling))


def checked(load: Any, reference: Topology, scaling: float) -> Any:
    """``load`` (the engine's load_geometry), followed by ClearFEA's check of what it loaded."""

    def load_and_check(*args: Any, **kwargs: Any) -> Any:
        import gmsh

        notes = load(*args, **kwargs)
        wrong = topology_mismatch(reference, topology(gmsh, reference.unit, scaling))
        if wrong:
            raise PreparationMismatch(
                f"faces {wrong} of the model the engine read differ from topology.json"
            )
        emit(
            "log",
            level="info",
            text=f"Model verified against the preparation before meshing: {len(reference.bodies)} "
            f"bodies, {len(reference.faces)} faces, {len(reference.edges or [])} edges",
        )
        return notes

    return load_and_check


def main(argv: list[str]) -> int:
    job_dir = Path(argv[1])
    ours = json.loads((job_dir / MESH_INPUT).read_text())
    engine_input = json.loads((job_dir / "input.json").read_text())
    reference = Topology.model_validate_json(Path(ours["topology"]).read_bytes())
    scaling = float(ours["scaling"])
    try:
        if ours["independent"]:
            emit("progress", progress=0, phase="check", message="Reading the model for its check")
            wrong = independent_read(
                Path(engine_input["source_path"]), float(ours["independentScaling"]), reference
            )
            if wrong:
                emit(
                    "error",
                    error=f"Faces {wrong} differ from topology.json when Gmsh reads the model.",
                    category="platform_fault",
                    cause="topology_mismatch",
                )
                return 3
        else:
            emit(
                "log",
                level="info",
                text="The import healed this model: only the engine's read of it is checked",
            )
    except Exception as error:  # reported to the parent, which fails the job as a platform fault
        emit("error", error=f"{type(error).__name__}: {error}", traceback=traceback.format_exc())
        return 2

    from mesh0_mesher.worker import mesh_worker

    # The engine's _run calls its module's load_geometry; ClearFEA's check follows each call.
    mesh_worker.load_geometry = checked(mesh_worker.load_geometry, reference, scaling)
    mesh_worker.main(str(job_dir))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
