# SPDX-License-Identifier: AGPL-3.0-or-later
"""Two faults that stopped real parts, each on a model written for the test (M20.32, ADR-259).

1. A file whose loose face comes before its solid. Gmsh numbers the entities of a shape container
   by container, the solids first, and returns them in the order a plain walk of the shape meets
   them; the hand-over to Gmsh paired the kernel's entities with the order returned, so the import
   stopped on a mismatch that was not one. The file imports as the same file with the solid first.
2. A patch of a torus whose minor angle starts below zero. The box OpenCASCADE 7.8.1 gives it,
   which is the box Gmsh reports and the topology stored, leaves a part of the face out, so the
   mesh job's check of every mesh node against its face's box refused a sound mesh. The topology's
   box of such a face holds the face; the box of a face that Gmsh's box does hold is unchanged.
"""

import json
import math
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.geometry import importer
from clearfea_worker.prep import importing

MM = 1e-3


def _step(shape: Any, path: Path) -> Path:
    from OCP.STEPControl import STEPControl_AsIs, STEPControl_Writer

    writer = STEPControl_Writer()
    writer.Transfer(shape, STEPControl_AsIs)
    writer.Write(str(path))
    return path


def _block_and_sheet(path: Path, *, sheet_first: bool) -> Path:
    """A 50 x 20 x 20 mm block and a 100 x 50 mm rectangle beside it, in the order asked for."""
    from OCP.BRep import BRep_Builder
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeFace
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
    from OCP.gp import gp_Dir, gp_Pln, gp_Pnt
    from OCP.TopoDS import TopoDS_Compound

    sheet = BRepBuilderAPI_MakeFace(gp_Pln(gp_Pnt(100, 0, 0), gp_Dir(0, 0, 1)), 0, 100, 0, 50)
    block = BRepPrimAPI_MakeBox(50.0, 20.0, 20.0)
    builder, compound = BRep_Builder(), TopoDS_Compound()
    builder.MakeCompound(compound)
    for shape in (sheet.Face(), block.Shape()) if sheet_first else (block.Shape(), sheet.Face()):
        builder.Add(compound, shape)
    return _step(compound, path)


def _imported(step: Path, out: Path) -> dict[str, Any]:
    importing.import_geometry(step, out, None)
    return json.loads((out / "topology.json").read_text())


def test_a_loose_face_before_the_solid_imports_as_one_after_it(tmp_path: Path) -> None:
    first = _imported(_block_and_sheet(tmp_path / "first.step", sheet_first=True), tmp_path / "a")
    after = _imported(_block_and_sheet(tmp_path / "after.step", sheet_first=False), tmp_path / "b")
    for topology in (first, after):
        assert {k: len(topology[k]) for k in ("bodies", "faces", "edges")} == {
            "bodies": 1,
            "faces": 6,
            "edges": 12,
        }
        sheet = {row["check"]: row for row in topology["check"]["checks"]}["open_sheet"]
        # Left out at import with a note (M20.38, ADR-268): an open surface beside the solid.
        assert not topology["check"]["blocked"] and not sheet["blocks"] and sheet["count"] == 0
        assert sheet["note"].startswith("1 face of the file belongs to no solid: open surface")
    assert first["bodies"][0]["volume"] == pytest.approx(50 * 20 * 20 * MM**3, rel=1e-9)
    # The solid's faces and edges, one for one: the loose face's place in the file changes nothing.
    for kind in ("faces", "edges"):
        measure = "area" if kind == "faces" else "length"
        assert [(e["tag"], e["bbox"]) for e in first[kind]] == [
            (e["tag"], e["bbox"]) for e in after[kind]
        ]
        assert [e[measure] for e in first[kind]] == pytest.approx(
            [e[measure] for e in after[kind]], rel=1e-12
        )


def _block_and_curve(path: Path, piece: str, *, piece_first: bool) -> Path:
    """The same block and a loose line, a wire of two lines or a point beside it (what a CAD system
    writes for a sketch or a reference point left in the part), in the order asked for."""
    from OCP.BRep import BRep_Builder
    from OCP.BRepBuilderAPI import (
        BRepBuilderAPI_MakeEdge,
        BRepBuilderAPI_MakeVertex,
        BRepBuilderAPI_MakeWire,
    )
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
    from OCP.gp import gp_Pnt
    from OCP.TopoDS import TopoDS_Compound

    a, b, c = gp_Pnt(200, 0, 0), gp_Pnt(210, 5, 0), gp_Pnt(220, 0, 7)
    loose = {
        "edge": lambda: BRepBuilderAPI_MakeEdge(a, b).Edge(),
        "wire": lambda: BRepBuilderAPI_MakeWire(
            BRepBuilderAPI_MakeEdge(a, b).Edge(), BRepBuilderAPI_MakeEdge(b, c).Edge()
        ).Wire(),
        "vertex": lambda: BRepBuilderAPI_MakeVertex(a).Vertex(),
    }[piece]()
    block = BRepPrimAPI_MakeBox(50.0, 20.0, 20.0).Shape()
    builder, compound = BRep_Builder(), TopoDS_Compound()
    builder.MakeCompound(compound)
    for shape in (loose, block) if piece_first else (block, loose):
        builder.Add(compound, shape)
    return _step(compound, path)


@pytest.mark.parametrize("piece", ["edge", "wire", "vertex"])
def test_a_loose_curve_or_point_before_the_solid_imports_as_one_after_it(
    tmp_path: Path, piece: str
) -> None:
    """The same order fault with a loose curve: on the code before M20.32 a line or a wire before
    the solid stopped the import as a fault in ClearFEA (a point did not)."""
    first = _imported(
        _block_and_curve(tmp_path / "first.step", piece, piece_first=True), tmp_path / "a"
    )
    after = _imported(
        _block_and_curve(tmp_path / "after.step", piece, piece_first=False), tmp_path / "b"
    )
    for kind in ("bodies", "faces", "edges"):
        assert len(first[kind]) == len(after[kind]) == {"bodies": 1, "faces": 6, "edges": 12}[kind]
    assert [(e["tag"], e["bbox"]) for e in first["faces"]] == [
        (e["tag"], e["bbox"]) for e in after["faces"]
    ]


# ---- the box of a torus face ---------------------------------------------------------------------


def _torus(path: Path, low: float | None, high: float | None, sweep: float | None) -> Path:
    """A torus about the x axis, tube radius 5 on a circle of radius 20, as a BREP file: the whole
    of it, or the band of its tube between two minor angles over a sweep about the axis. (The
    band is written as BREP: written as STEP, its minor angles are read back above zero.)"""
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeTorus
    from OCP.BRepTools import BRepTools
    from OCP.gp import gp_Ax2, gp_Dir, gp_Pnt

    axes = gp_Ax2(gp_Pnt(0, 0, 0), gp_Dir(1, 0, 0))
    if low is None or high is None or sweep is None:
        made = BRepPrimAPI_MakeTorus(axes, 20.0, 5.0)
    else:
        made = BRepPrimAPI_MakeTorus(axes, 20.0, 5.0, low, high, sweep)
    BRepTools.Write_s(made.Shape(), str(path))
    return path


def _torus_faces(path: Path, fine: int = 241) -> list[dict[str, Any]]:
    """Each torus face of a BREP file as Gmsh reads it: Gmsh's own box, `face_box`, and the box of
    a fine grid of points of the face (a step a quarter of `face_box`'s own or less)."""
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.model.add(path.stem)
        gmsh.model.occ.importShapes(str(path))
        gmsh.model.occ.synchronize()
        found = []
        for _, tag in gmsh.model.getEntities(2):
            if gmsh.model.getType(2, tag) != "Torus":
                continue
            low, high = gmsh.model.getParametrizationBounds(2, tag)
            grid = [
                low[k] + (high[k] - low[k]) * index / (fine - 1)
                for i in range(fine)
                for j in range(fine)
                for k, index in ((0, i), (1, j))
            ]
            values = gmsh.model.getValue(2, tag, grid)
            points = [values[n : n + 3] for n in range(0, len(values), 3)]
            found.append(
                {
                    "gmsh": [float(v) for v in gmsh.model.getBoundingBox(2, tag)],
                    "ours": importer.face_box(gmsh, tag, "Torus"),
                    "plane": importer.face_box(gmsh, tag, "Plane"),
                    "points": [min(p[k] for p in points) for k in range(3)]
                    + [max(p[k] for p in points) for k in range(3)],
                }
            )
        return found
    finally:
        gmsh.finalize()


def _short(box: list[float], points: list[float]) -> float:
    """How far the points' box reaches outside ``box``, at most (negative: inside by that)."""
    return max(max(box[k] - points[k], points[k + 3] - box[k + 3]) for k in range(3))


def test_the_box_of_a_torus_patch_below_zero_holds_the_face(tmp_path: Path) -> None:
    (face,) = _torus_faces(_torus(tmp_path / "band.brep", -0.6, 0.6, 1.2))
    # The fault this test is for: Gmsh's box leaves out the half of the band below zero (2.8 of
    # the band's 5.6 along the axis). Should a later OpenCASCADE box the band right, this line
    # fails and `face_box` has nothing left to mend.
    assert _short(face["gmsh"], face["points"]) > 2.5
    # Ours holds the face, and is the face's own box to a hundredth of the tube's radius.
    assert _short(face["ours"], face["points"]) <= 0.0
    assert all(abs(a - b) < 0.05 for a, b in zip(face["ours"], face["points"], strict=True))
    assert face["ours"][0] == pytest.approx(-5 * math.sin(0.6), abs=0.05)
    assert face["ours"][3] == pytest.approx(5 * math.sin(0.6), abs=0.05)
    # Only a torus is sampled: any other kind keeps Gmsh's box.
    assert face["plane"] == face["gmsh"]


@pytest.mark.parametrize(
    "band",
    [(None, None, None), (0.3, 1.5, 2.0), (math.pi / 2, math.pi, math.pi / 2)],
    ids=["whole", "above-zero", "quarter"],
)
def test_a_torus_face_that_gmsh_boxes_right_keeps_its_box(
    tmp_path: Path, band: tuple[float | None, float | None, float | None]
) -> None:
    faces = _torus_faces(_torus(tmp_path / "torus.brep", *band))
    assert faces
    for face in faces:
        assert _short(face["gmsh"], face["points"]) <= 1e-9
        assert face["ours"] == face["gmsh"]
