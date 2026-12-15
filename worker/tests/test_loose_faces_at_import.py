# SPDX-License-Identifier: AGPL-3.0-or-later
"""Loose faces left out at import (SPEC 3.2's open sheet; M20.38, ADR-268).

A third of the real files of M20.19 carry a face in no solid beside their solid, written by the
exporter as a surface model, and each blocked the model until its user chose Leave loose faces
out (ADR-243). The model never held those faces: the engine reads the file without them. So the
import's check now notes them and blocks on them no more where they cannot be a body of the file:
the file has solids of its own, every solid it declares was read whole, and none of the shells
in no solid closes a volume. Where they may be a body (a solid that came out with its shell
open, a closed shell written as surfaces) they still block, with why, and ADR-243's step still
lifts the block. Every reading of the file tells them apart the same way, so a preparation
notes what its import noted. Models are written for these tests.
"""

import json
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.prep import importing, kernel_facts, preparing, report
from clearfea_worker.spec.geometry_schema import EntityCounts, Topology

MM = 1e-3
MM3 = MM**3


# ---- models -------------------------------------------------------------------------------------


def _write(path: Path, shapes_: list[Any]) -> Path:
    """The shapes written to a STEP file as they are: a solid as a solid, a shell as a surface
    model beside it."""
    from OCP.BRep import BRep_Builder
    from OCP.STEPControl import STEPControl_AsIs, STEPControl_Writer
    from OCP.TopoDS import TopoDS_Compound

    builder, compound = BRep_Builder(), TopoDS_Compound()
    builder.MakeCompound(compound)
    for shape in shapes_:
        builder.Add(compound, shape)
    writer = STEPControl_Writer()
    writer.Transfer(compound, STEPControl_AsIs)
    writer.Write(str(path))
    return path


def _block(x: float = 0.0) -> Any:
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
    from OCP.gp import gp_Pnt

    return BRepPrimAPI_MakeBox(gp_Pnt(x, 0, 0), 50.0, 20.0, 20.0).Solid()


def _sheet(x: float, z: float = 0.0) -> Any:
    """A 100 x 50 mm rectangle as a shell of its own, in the plane z."""
    from OCP.BRep import BRep_Builder
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeFace
    from OCP.gp import gp_Dir, gp_Pln, gp_Pnt
    from OCP.TopoDS import TopoDS_Shell

    builder, shell = BRep_Builder(), TopoDS_Shell()
    builder.MakeShell(shell)
    plane = gp_Pln(gp_Pnt(0, 0, z), gp_Dir(0, 0, 1))
    builder.Add(shell, BRepBuilderAPI_MakeFace(plane, x, x + 100.0, 0.0, 50.0).Face())
    return shell


def _closed_shell(x: float) -> Any:
    """The six faces of a 30 mm cube as a shell that is no solid: a body written as surfaces."""
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
    from OCP.gp import gp_Pnt

    return BRepPrimAPI_MakeBox(gp_Pnt(x, 0, 0), 30.0, 30.0, 30.0).Shell()


def _cube_faces(x: float, own_edges: bool) -> list[Any]:
    """The six faces of a 30 mm cube; ``own_edges``: each a copy that shares no edge."""
    from OCP.BRepBuilderAPI import BRepBuilderAPI_Copy
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
    from OCP.gp import gp_Pnt

    from mesh0_mesher.geometry_kernel import _ocp as K
    from mesh0_mesher.geometry_kernel import shapes

    faces = shapes.subshapes(BRepPrimAPI_MakeBox(gp_Pnt(x, 0, 0), 30.0, 30.0, 30.0).Shell(), "face")
    return [K.as_face(BRepBuilderAPI_Copy(f).Shape()) if own_edges else f for f in faces]


def _shell_of(faces: list[Any]) -> Any:
    from OCP.BRep import BRep_Builder
    from OCP.TopoDS import TopoDS_Shell

    builder, shell = BRep_Builder(), TopoDS_Shell()
    builder.MakeShell(shell)
    for face in faces:
        builder.Add(shell, face)
    return shell


def _shell_left_open(text: str) -> str:
    """The first solid's shell without its last face, which the file still holds: a solid that
    the reader hands over as an open shell in no solid."""
    import re

    shell = re.search(r"CLOSED_SHELL\('[^']*',\(([^)]*)\)\)", text)
    assert shell is not None
    faces = [f.strip() for f in shell.group(1).split(",")]
    kept = ",".join(faces[:-1])
    return text[: shell.start(1)] + kept + text[shell.end(1) :]


@pytest.fixture(scope="module")
def files(tmp_path_factory: pytest.TempPathFactory) -> dict[str, Path]:
    folder = tmp_path_factory.mktemp("loose-at-import")
    made = {
        "sheet": _write(folder / "block-and-sheet.step", [_block(), _sheet(100.0)]),
        "two-sheets": _write(
            folder / "block-and-two-sheets.step", [_block(), _sheet(100.0), _sheet(100.0, 30.0)]
        ),
        "closed": _write(folder / "block-and-closed-shell.step", [_block(), _closed_shell(100.0)]),
        "block": _write(folder / "block.step", [_block()]),
        # A body written as surfaces that close only together: a shell per face, two halves,
        # and one shell whose faces share no edge (the second reading of M20.38).
        "faces-apart": _write(
            folder / "block-and-cube-faces.step",
            [_block()] + [_shell_of([f]) for f in _cube_faces(100.0, False)],
        ),
        "halves": _write(
            folder / "block-and-cube-halves.step",
            [
                _block(),
                _shell_of(_cube_faces(100.0, False)[:3]),
                _shell_of(_cube_faces(100.0, False)[3:]),
            ],
        ),
        "unshared": _write(
            folder / "block-and-unshared-cube.step", [_block(), _shell_of(_cube_faces(100.0, True))]
        ),
        "five-faces": _write(
            folder / "block-and-open-box.step", [_block(), _shell_of(_cube_faces(100.0, False)[:5])]
        ),
    }
    two = _write(folder / "two-blocks.step", [_block(), _block(100.0)])
    opened = folder / "two-blocks-one-open.step"
    opened.write_text(_shell_left_open(two.read_text()))
    made["open"] = opened
    return made


def _facts(step: Path) -> report.KernelFacts:
    return kernel_facts.read(step, MM, whole=True)


def _imported(step: Path, out: Path) -> dict[str, Any]:
    importing.import_geometry(step, out, None)
    topology = json.loads((out / "topology.json").read_text())
    Topology.model_validate(topology)
    return topology


def _sheet_row(topology: dict[str, Any]) -> dict[str, Any]:
    return {row["check"]: row for row in topology["check"]["checks"]}["open_sheet"]


# ---- what the faces in no solid are -------------------------------------------------------------


def test_open_surfaces_beside_solids_read_whole_are_sheets(files: dict[str, Path]) -> None:
    facts = _facts(files["sheet"])
    assert (facts.loose_faces, facts.loose_kind) == (1, "sheets")
    assert (_facts(files["two-sheets"]).loose_faces, _facts(files["two-sheets"]).loose_kind) == (
        2,
        "sheets",
    )


def test_a_shell_that_closes_a_volume_may_be_a_body(files: dict[str, Path]) -> None:
    facts = _facts(files["closed"])
    assert (facts.loose_faces, facts.loose_kind) == (6, "closed_shell")


@pytest.mark.parametrize("name", ["faces-apart", "halves", "unshared"])
def test_surfaces_that_close_a_volume_together_may_be_a_body(
    files: dict[str, Path], name: str
) -> None:
    facts = _facts(files[name])
    assert (facts.loose_faces, facts.loose_kind) == (6, "closed_shell")


def test_the_faces_are_sewn_across_the_gap_the_import_s_check_looks_for() -> None:
    assert kernel_facts.SEWING_MM == importing.ENGINE_GAP_MM


def test_a_box_open_on_one_side_is_sheets(files: dict[str, Path]) -> None:
    # What sewing leaves open is left out with the note: a known limit (ADR-268).
    facts = _facts(files["five-faces"])
    assert (facts.loose_faces, facts.loose_kind) == (5, "sheets")


def test_a_solid_whose_shell_came_out_open_may_be_a_body(files: dict[str, Path]) -> None:
    facts = _facts(files["open"])
    assert facts.solids_declared == 2 and facts.solids_unread == 0
    assert (facts.loose_faces, facts.loose_kind) == (5, "open_solid")


def test_a_file_without_loose_faces_is_not_told_apart(files: dict[str, Path]) -> None:
    facts = _facts(files["block"])
    assert (facts.loose_faces, facts.loose_kind) == (0, "")
    # A reading that is not an import's tells them apart as well (a preparation's check).
    assert kernel_facts.read(files["sheet"], MM).loose_kind == "sheets"


# ---- the check's rules (no engine) --------------------------------------------------------------


def _rows(facts: report.KernelFacts, bodies: int = 1, after_faces: int = 6) -> Any:
    document: dict[str, Any] = {
        "diagonal": 1.0,
        "bodies": [{"tag": t} for t in range(1, bodies + 1)],
        "faces": [{"tag": t} for t in range(1, 7)],
        "small_features": [],
        "interfaces": [],
        "gaps": [],
        "healing_applied": {"small_feature_fraction": 0.004, "gap_tolerance": 1e-4},
        "kernel": {
            "handoff": {"counts": {"bodies": bodies, "faces": 6, "edges": 12}},
            "check": {"bodies": bodies, "invalid": [], "self_intersection_skipped": 0},
        },
    }
    options = report.NO_HEALING
    if bodies == 0:
        options = options.model_copy(update={"sew_faces": True, "make_solids": True})
    healing = report.healing_record(
        options, document, EntityCounts(bodies=1, faces=after_faces, edges=12)
    )
    checks = report.check_report(document, facts, healing)
    return checks, next(r for r in checks.checks if r.check == "open_sheet")


def test_sheets_are_a_note_and_block_nothing() -> None:
    checks, sheet = _rows(report.KernelFacts(tolerance=1e-10, loose_faces=2, loose_kind="sheets"))
    assert (sheet.count, sheet.blocks, checks.blocked) == (0, False, False)
    assert sheet.severity == "error" and sheet.items == []
    assert sheet.note == (
        "2 faces of the file belong to no solid: open surfaces beside the solids, left out of the "
        "model at import. ClearFEA analyses solids only; if they should be part of a solid, close "
        "them into one in your CAD system and upload the file again."
    )
    _, one = _rows(report.KernelFacts(tolerance=1e-10, loose_faces=1, loose_kind="sheets"))
    assert one.note is not None and one.note.startswith(
        "1 face of the file belongs to no solid: open surface beside the solids"
    )


@pytest.mark.parametrize(
    ("kind", "what", "why"),
    [
        ("open_solid", "an open sheet", "A solid the file declares came out with its shell open"),
        ("closed_shell", "surfaces", "Sewn together, they close a volume"),
        ("", "an open sheet", None),
    ],
)
def test_faces_that_may_be_a_body_still_block_and_say_why(
    kind: str, what: str, why: str | None
) -> None:
    checks, sheet = _rows(report.KernelFacts(tolerance=1e-10, loose_faces=3, loose_kind=kind))
    assert (sheet.count, sheet.blocks, checks.blocked) == (1, True, True)
    (item,) = sheet.items
    assert item.text.startswith(f"3 faces of the file belong to no solid: {what}, left out")
    assert "Leave the loose faces out" in item.text
    # A closed shell is named as the shell it is, never as an open sheet.
    assert ("sheet" in item.text) == (kind != "closed_shell")
    if why is None:
        assert "without your word" not in item.text
    else:
        assert why in item.text and "not left out without your word" in item.text


def test_the_step_s_note_stands_where_the_recipe_leaves_them_out() -> None:
    _, sheet = _rows(
        report.KernelFacts(tolerance=1e-10, loose_faces=1, loose_kind="sheets", loose_left_out=True)
    )
    assert sheet.note is not None and "as the step Leave loose faces out chose" in sheet.note


def test_faces_sewing_did_not_take_still_block() -> None:
    """A file of surfaces only that sewing closed: the faces it did not take are the user's
    surfaces, not a sheet beside solids of the file, and they block as before."""
    facts = report.KernelFacts(tolerance=1e-10, loose_faces=6, loose_kind="sheets")
    _, sheet = _rows(facts, bodies=0, after_faces=5)
    assert (sheet.count, sheet.blocks) == (1, True)


# ---- through the engine -------------------------------------------------------------------------


def test_the_import_leaves_a_sheet_out_with_a_note(files: dict[str, Path], tmp_path: Path) -> None:
    topology = _imported(files["sheet"], tmp_path / "sheet")
    sheet = _sheet_row(topology)
    assert topology["check"]["blocked"] is False
    assert (sheet["count"], sheet["blocks"]) == (0, False)
    assert sheet["note"].startswith("1 face of the file belongs to no solid: open surface")
    # The model is the solid alone, as it was before: the engine always left the face out.
    assert {k: len(topology[k]) for k in ("bodies", "faces", "edges")} == {
        "bodies": 1,
        "faces": 6,
        "edges": 12,
    }
    assert topology["bodies"][0]["volume"] == pytest.approx(50 * 20 * 20 * MM3, rel=1e-9)
    assert topology["healing"]["before"]["faces"] == 7
    assert topology["healing"]["after"]["faces"] == 6


def test_a_closed_shell_beside_a_solid_still_blocks(files: dict[str, Path], tmp_path: Path) -> None:
    topology = _imported(files["closed"], tmp_path / "closed")
    sheet = _sheet_row(topology)
    assert topology["check"]["blocked"] and sheet["blocks"] and sheet["count"] == 1
    assert "Sewn together, they close a volume" in sheet["items"][0]["text"]
    assert len(topology["bodies"]) == 1


def test_a_preparation_notes_what_its_import_noted(files: dict[str, Path], tmp_path: Path) -> None:
    """A prepare job reads the file again: a step that does not leave loose faces out still
    finds them open surfaces beside the solids, and so do two halves of the block."""
    split = {
        "id": "split-1",
        "kind": "split",
        "body": {
            "tag": 1,
            "fingerprint": {
                "centre": [25 * MM, 10 * MM, 10 * MM],
                "size": 50 * 20 * 20 * MM3,
                "type": "solid",
            },
        },
        "point": [25 * MM, 0.0, 0.0],
        "normal": [1.0, 0.0, 0.0],
        "keep": "both",
    }
    out = tmp_path / "split"
    preparing.prepare_geometry(
        files["sheet"], out, None, {"version": 1, "steps": [split]}, preview=False
    )
    topology = json.loads((out / "topology.json").read_text())
    assert len(topology["bodies"]) == 2
    sheet = _sheet_row(topology)
    assert topology["check"]["blocked"] is False and sheet["count"] == 0
    assert "left out of the model at import" in sheet["note"]
