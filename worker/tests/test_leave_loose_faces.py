# SPDX-License-Identifier: AGPL-3.0-or-later
"""Leave loose faces out (SPEC 3.2's open sheet, 3.8; M20.22, ADR-243).

A file with a solid and, beside it, a face that belongs to no solid imported with the open sheet
blocking a simulation (ADR-218 item 7). The recipe step ``leave_loose_faces`` leaves those faces
out by the user's choice as a new preparation: its model is the model as imported, entity for
entity, its open sheet notes the faces instead of blocking on them, and a body whose own shell is
open still blocks. The step fails on a file without loose faces, comes once, and names no target.
Since M20.38 (ADR-268) the import itself leaves an open surface beside solids read whole out with
a note (`test_loose_faces_at_import.py`); the step still lifts the block where the faces may be a
body, and a geometry imported before keeps its block until the step is applied. Models are written
for these tests: a 50 x 20 x 20 mm block with a 100 x 50 mm rectangle beside it, and the same
block alone.
"""

import json
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.prep import importing, preparing, report
from clearfea_worker.prep.recipe import (
    RecipeRefused,
    check_available,
    leaves_loose_faces,
    read_recipe,
    to_engine,
)
from clearfea_worker.spec.geometry_schema import EntityCounts, Topology

MM = 1e-3
MM3 = MM * MM * MM


def _write(path: Path, build: Any) -> Path:
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        gmsh.model.add(path.stem)
        build(gmsh.model.occ)
        gmsh.model.occ.synchronize()
        gmsh.write(str(path))
    finally:
        gmsh.finalize()
    return path


def block_and_sheet(o: Any) -> None:
    o.addBox(0, 0, 0, 50, 20, 20)
    o.addRectangle(100, 0, 0, 100, 50)


def block_and_two_sheets(o: Any) -> None:
    o.addBox(0, 0, 0, 50, 20, 20)
    o.addRectangle(100, 0, 0, 100, 50)
    o.addRectangle(100, 0, 30, 40, 40)


def block(o: Any) -> None:
    o.addBox(0, 0, 0, 50, 20, 20)


LEAVE = {"id": "leave-loose-faces-1", "kind": "leave_loose_faces"}
BLOCK = {
    "tag": 1,
    "fingerprint": {
        "centre": [25 * MM, 10 * MM, 10 * MM],
        "size": 50 * 20 * 20 * MM3,
        "type": "solid",
    },
}
SPLIT = {
    "id": "split-1",
    "kind": "split",
    "body": BLOCK,
    "point": [25 * MM, 0.0, 0.0],
    "normal": [1.0, 0.0, 0.0],
    "keep": "both",
}


def recipe(*steps: dict[str, Any]) -> dict[str, Any]:
    return {"version": 1, "steps": list(steps)}


def rows(topology: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {row["check"]: row for row in topology["check"]["checks"]}


def counts(topology: dict[str, Any]) -> dict[str, int]:
    return {k: len(topology[k]) for k in ("bodies", "faces", "edges")}


# ---- the recipe's own rules (no engine) ---------------------------------------------------------


def test_the_step_is_read_once_names_no_target_and_has_no_engine_kind() -> None:
    read = read_recipe(recipe(LEAVE))
    check_available(read)
    assert leaves_loose_faces(read)
    assert not leaves_loose_faces(read_recipe(recipe()))
    assert to_engine(read)["steps"] == []
    with pytest.raises(RecipeRefused) as twice:
        read_recipe(recipe(LEAVE, {**LEAVE, "id": "again"}))
    assert "once" in twice.value.message and "Step 2" in twice.value.message
    with pytest.raises(RecipeRefused) as extra:
        read_recipe(recipe({**LEAVE, "faces": []}))
    assert "faces" in extra.value.message


def test_the_open_sheet_notes_faces_left_out_and_still_blocks_an_open_shell() -> None:
    document: dict[str, Any] = {
        "diagonal": 1.0,
        "bodies": [{"tag": 1}],
        "faces": [{"tag": t} for t in range(1, 7)],
        "small_features": [],
        "interfaces": [],
        "gaps": [],
        "healing_applied": {"small_feature_fraction": 0.004, "gap_tolerance": 1e-4},
        "kernel": {
            "handoff": {"counts": {"bodies": 1, "faces": 6, "edges": 12}},
            "check": {"bodies": 1, "invalid": [], "self_intersection_skipped": 0},
        },
    }
    after = EntityCounts(bodies=1, faces=6, edges=12)
    healing = report.healing_record(report.NO_HEALING, document, after)

    def sheet(facts: report.KernelFacts, doc: dict[str, Any] = document) -> Any:
        checks = report.check_report(doc, facts, healing)
        return checks, next(r for r in checks.checks if r.check == "open_sheet")

    _, kept = sheet(report.KernelFacts(tolerance=1e-10, loose_faces=2))
    assert kept.blocks and kept.count == 1 and "Leave the loose faces out" in kept.items[0].text
    checks, left = sheet(report.KernelFacts(tolerance=1e-10, loose_faces=2, loose_left_out=True))
    assert (left.count, left.blocks, checks.blocked) == (0, False, False)
    assert left.note is not None and "2 faces of the file belong to no solid" in left.note
    assert "left out" in left.note
    # A body whose own shell is open is no loose face: leaving loose faces out never clears it.
    shell = {
        "index": 1,
        "brepcheck": False,
        "problems": {"counts": {"shell": 1}, "faces": [], "shells": ["BRepCheck_NotClosed"]},
        "self_intersecting": None,
        "self_intersecting_faces": [],
    }
    open_shell = {
        **document,
        "kernel": {**document["kernel"], "check": {"bodies": 1, "invalid": [shell]}},
    }
    checks, still = sheet(
        report.KernelFacts(tolerance=1e-10, loose_faces=2, loose_left_out=True), open_shell
    )
    assert still.blocks and checks.blocked and still.items[0].bodies == [1]


def test_left_out_counts_the_file_s_loose_faces_or_what_sewing_did_not_take() -> None:
    assert report.left_out(3, 1, 7, 6) == 3
    assert report.left_out(6, 0, 6, 5) == 1
    assert report.left_out(6, 0, 6, 6) == 0


# ---- through the engine -------------------------------------------------------------------------


@pytest.fixture(scope="module")
def folder(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return tmp_path_factory.mktemp("loose")


@pytest.fixture(scope="module")
def made(folder: Path) -> dict[str, Any]:
    """The block and sheet imported, its loose face left out (applied and previewed), and the
    same with a split after it."""
    step = _write(folder / "block-and-sheet.step", block_and_sheet)
    importing.import_geometry(step, folder / "imported", None)
    out = folder / "left-out"
    applied = preparing.prepare_geometry(step, out, None, recipe(LEAVE), preview=False)
    preview = preparing.prepare_geometry(
        step, folder / "preview", None, recipe(LEAVE), preview=True
    )
    preparing.prepare_geometry(step, folder / "split", None, recipe(SPLIT, LEAVE), preview=False)
    return {
        "imported": json.loads((folder / "imported" / "topology.json").read_text()),
        "imported_display": (folder / "imported" / "display.bin").read_bytes(),
        "left_out": json.loads((out / "topology.json").read_text()),
        "left_out_display": (out / "display.bin").read_bytes(),
        "applied": preparing.document(applied.result),
        "preview": preparing.document(preview.result),
        "split": json.loads((folder / "split" / "topology.json").read_text()),
    }


def test_the_import_leaves_the_loose_face_out_with_a_note(made: dict[str, Any]) -> None:
    """Since M20.38 (ADR-268): the rectangle is an open surface beside a solid read whole."""
    imported = made["imported"]
    sheet = rows(imported)["open_sheet"]
    assert not imported["check"]["blocked"] and not sheet["blocks"] and sheet["count"] == 0
    assert "left out of the model at import" in sheet["note"]
    assert counts(imported) == {"bodies": 1, "faces": 6, "edges": 12}


def test_leaving_it_out_keeps_the_model_and_notes_the_step(made: dict[str, Any]) -> None:
    imported, left = made["imported"], made["left_out"]
    Topology.model_validate(left)
    assert left["check"]["blocked"] is False
    sheet = rows(left)["open_sheet"]
    assert (sheet["count"], sheet["blocks"]) == (0, False)
    assert "1 face of the file belongs to no solid and is left out" in sheet["note"]
    # The model is the import's, entity for entity, with the same tags and fingerprints.
    for kind in ("bodies", "faces", "edges"):
        assert [e["tag"] for e in left[kind]] == [e["tag"] for e in imported[kind]]
        assert [e.get("fingerprint") for e in left[kind]] == [
            e.get("fingerprint") for e in imported[kind]
        ]
    assert left["bonds"] == imported["bonds"]
    assert made["left_out_display"] == made["imported_display"]
    # Nothing but the open sheet's note changed in the check: every other row is the import's.
    for name, row in rows(imported).items():
        if name != "open_sheet":
            assert rows(left)[name] == row, name
    # The model was not changed, so the file's own properties still describe it.
    assert (
        rows(left)["validation_properties"]["status"]
        == rows(imported)["validation_properties"]["status"]
    )


def test_the_step_counts_the_faces_it_leaves_out(made: dict[str, Any]) -> None:
    for name in ("preview", "applied"):
        (step,) = made[name]["steps"]
        assert step["kind"] == "leave_loose_faces" and step["status"] == "applied", name
        assert step["before"] == step["after"] == {"bodies": 1, "faces": 6, "edges": 12}
        assert step["leftOut"] == 1
        assert step["removed"] == {"bodies": [], "faces": [], "edges": []}
        assert step["volumeBefore"] == pytest.approx(50 * 20 * 20 * MM3, rel=1e-9)
        assert step["volumeAfter"] == step["volumeBefore"]


def test_it_goes_with_other_steps(made: dict[str, Any]) -> None:
    split = made["split"]
    assert split["check"]["blocked"] is False
    assert len(split["bodies"]) == 2
    assert sorted(b["volume"] for b in split["bodies"]) == pytest.approx(
        [25 * 20 * 20 * MM3] * 2, rel=1e-9
    )


def test_every_loose_face_is_counted(folder: Path) -> None:
    step = _write(folder / "two-sheets.step", block_and_two_sheets)
    preview = preparing.prepare_geometry(
        step, folder / "two-preview", None, recipe(LEAVE), preview=True
    )
    (outcome,) = preview.result.steps
    assert outcome.status == "applied" and outcome.left_out == 2


def test_a_file_without_loose_faces_fails_the_step(folder: Path) -> None:
    step = _write(folder / "block.step", block)
    preview = preparing.prepare_geometry(
        step, folder / "block-preview", None, recipe(LEAVE), preview=True
    )
    (outcome,) = preview.result.steps
    assert outcome.status == "failed" and "no loose faces" in outcome.message
    with pytest.raises(preparing.PrepareFailure) as failure:
        preparing.prepare_geometry(
            step, folder / "block-applied", None, recipe(LEAVE), preview=False
        )
    assert (failure.value.category, failure.value.cause) == ("user_fault", "step_failed")
