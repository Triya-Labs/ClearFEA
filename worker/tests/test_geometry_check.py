# SPDX-License-Identifier: AGPL-3.0-or-later
"""The check report, the sweep class per body and the healing options of an import (M20.2b).

Models written for these tests, imported through the engine side by side (four at a time, each
import two child processes): the five sweep classes of SPEC 4.10 on a plate, a stepped shaft, a
ring, an L-bracket with and without holes in both legs, and a body that cannot be swept with its
reason and faces; one model for each check of SPEC 3.2 with its severity; an invalid shape that
blocks, and a loose face beside a solid, left out with a note (M20.38); and the healing options,
which close a file of surfaces into a solid that the mesh job then meshes. Two models of the
engine's corpus, which this project's generator writes (ADR-213), are the invalid shapes.

The check report's own rules (severities, what blocks, the faces left out, the validation
properties) are tested on reports written by hand, without the engine.
"""

import json
import math
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.geometry.importer import ImportFailure
from clearfea_worker.meshing.mesher import MeshFailure, mesh_geometry
from clearfea_worker.prep import importing, report
from clearfea_worker.prep.kernel_facts import compare
from clearfea_worker.spec.geometry_schema import CheckRow, EntityCounts, HealingOptions, Topology

ROOT = Path(__file__).resolve().parents[2]
CORPUS = ROOT / "verification" / "corpus"
MM = 1e-3
SEW = HealingOptions(
    fix_degenerated=False,
    fix_small_edges=False,
    fix_small_faces=False,
    sew_faces=True,
    make_solids=True,
)


# ---- models -------------------------------------------------------------------------------------


def _write(path: Path, build: Callable[[Any], None]) -> Path:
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


def plate(o: Any) -> None:
    o.addBox(0, 0, 0, 200, 100, 10)


def stepped_shaft(o: Any) -> None:
    # Three diameters, 40, 30 and 20 mm, along Z: four cap levels.
    first = o.addCylinder(0, 0, 0, 0, 0, 50, 20)
    second = o.addCylinder(0, 0, 50, 0, 0, 80, 15)
    third = o.addCylinder(0, 0, 130, 0, 0, 40, 10)
    o.fuse([(3, first)], [(3, second), (3, third)])


def ring(o: Any) -> None:
    # A ring revolved about Z: inner radius 40 mm, its outer face a cone from 55 to 50 mm.
    points = [o.addPoint(*p) for p in ((40, 0, 0), (55, 0, 0), (50, 0, 20), (40, 0, 20))]
    lines = [o.addLine(points[i], points[(i + 1) % 4]) for i in range(4)]
    section = o.addPlaneSurface([o.addCurveLoop(lines)])
    o.revolve([(2, section)], 0, 0, 0, 0, 0, 1, 2 * math.pi)
    o.remove([(2, section)], recursive=True)


def l_bracket(o: Any) -> None:
    o.fuse([(3, o.addBox(0, 0, 0, 100, 10, 50))], [(3, o.addBox(0, 0, 0, 10, 80, 50))])


def l_bracket_holes(o: Any) -> None:
    # A hole through each leg, across the extrusion: no direction sweeps it whole.
    bracket, _ = o.fuse([(3, o.addBox(0, 0, 0, 100, 10, 50))], [(3, o.addBox(0, 0, 0, 10, 80, 50))])
    holes = [o.addCylinder(60, -1, 25, 0, 12, 0, 6), o.addCylinder(-1, 50, 25, 12, 0, 0, 6)]
    o.cut(bracket, [(3, h) for h in holes])


def frustum(o: Any) -> None:
    # A square frustum, 100 mm below and 60 mm above, 40 mm high: its four sides are ruled
    # free-form faces that no sweep runs along.
    below = [o.addPoint(x, y, 0) for x, y in ((0, 0), (100, 0), (100, 100), (0, 100))]
    above = [o.addPoint(x, y, 40) for x, y in ((20, 20), (80, 20), (80, 80), (20, 80))]
    loops = [
        o.addCurveLoop([o.addLine(p[i], p[(i + 1) % 4]) for i in range(4)]) for p in (below, above)
    ]
    o.addThruSections(loops, makeSolid=True, makeRuled=True)


def short_edge(o: Any) -> None:
    # A 100 x 50 x 20 mm block under a 100.1 mm wide one: a 0.1 mm step leaves two short edges
    # and a sliver face 0.1 mm wide.
    o.fuse([(3, o.addBox(0, 0, 0, 100, 50, 20))], [(3, o.addBox(0, 0, 20, 100.1, 50, 10))])


def overlap(o: Any) -> None:
    # Two 50 x 20 x 20 mm blocks overlapping by 10 mm: 4,000 cubic millimetres.
    o.addBox(0, 0, 0, 50, 20, 20)
    o.addBox(40, 0, 0, 50, 20, 20)


def gap(o: Any) -> None:
    # Two blocks 0.05 mm apart, within the 0.1 mm gap distance.
    o.addBox(0, 0, 0, 50, 20, 20)
    o.addBox(50.05, 0, 0, 30, 20, 20)


def block_and_sheet(o: Any) -> None:
    # A block, and beside it a rectangle that belongs to no solid.
    o.addBox(0, 0, 0, 50, 20, 20)
    o.addRectangle(100, 0, 0, 100, 50)


def sheet(o: Any) -> None:
    o.addRectangle(0, 0, 0, 100, 50)


def surface_box(o: Any) -> None:
    # The six faces of a 100 x 50 x 20 mm box, without the solid.
    o.addBox(0, 0, 0, 100, 50, 20)
    o.synchronize()
    o.remove([(3, 1)])


MODELS: dict[str, Callable[[Any], None]] = {
    "plate": plate,
    "stepped-shaft": stepped_shaft,
    "ring": ring,
    "l-bracket": l_bracket,
    "l-bracket-holes": l_bracket_holes,
    "frustum": frustum,
    "short-edge": short_edge,
    "overlap": overlap,
    "gap": gap,
    "block-and-sheet": block_and_sheet,
}
CORPUS_MODELS = {
    "self-intersecting": CORPUS / "I" / "I02_overlapping_faces.step",
    "crossing": CORPUS / "F" / "F01_self_intersecting.step",
}


def validation_box(path: Path, volume: float) -> Path:
    """A 10 x 20 x 30 mm box whose STEP file declares ``volume`` (cubic millimetres), its true
    area (2,200 square millimetres) and its true centroid as validation properties, written by
    OpenCASCADE's own XDE writer."""
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
    from OCP.gp import gp_Pnt
    from OCP.STEPCAFControl import STEPCAFControl_Writer
    from OCP.STEPControl import STEPControl_AsIs
    from OCP.TCollection import TCollection_ExtendedString
    from OCP.TDocStd import TDocStd_Document
    from OCP.XCAFDoc import XCAFDoc_Area, XCAFDoc_Centroid, XCAFDoc_DocumentTool, XCAFDoc_Volume

    document = TDocStd_Document(TCollection_ExtendedString("XmlXCAF"))
    tool = XCAFDoc_DocumentTool.ShapeTool_s(document.Main())
    label = tool.AddShape(BRepPrimAPI_MakeBox(10.0, 20.0, 30.0).Shape(), False)
    XCAFDoc_Volume.Set_s(label, volume)
    XCAFDoc_Area.Set_s(label, 2200.0)
    XCAFDoc_Centroid.Set_s(label, gp_Pnt(5.0, 10.0, 15.0))
    writer = STEPCAFControl_Writer()
    writer.SetPropsMode(True)
    assert writer.Transfer(document, STEPControl_AsIs)
    writer.Write(str(path))
    return path


@pytest.fixture(scope="module")
def imported(tmp_path_factory: pytest.TempPathFactory) -> dict[str, dict[str, Any]]:
    """Every model of this file imported through the engine: name -> topology.json."""
    folder = tmp_path_factory.mktemp("check")
    steps = {name: _write(folder / f"{name}.step", build) for name, build in MODELS.items()}
    steps.update(CORPUS_MODELS)
    steps["validation-true"] = validation_box(folder / "validation-true.step", 6000.0)
    steps["validation-off"] = validation_box(folder / "validation-off.step", 6000.0 * 1.02)

    def run(item: tuple[str, Path]) -> tuple[str, dict[str, Any]]:
        name, step = item
        out = folder / "imports" / name
        importing.import_geometry(step, out, None)
        document = json.loads((out / "topology.json").read_text())
        Topology.model_validate(document)
        return name, document

    with ThreadPoolExecutor(4) as pool:
        return dict(pool.map(run, steps.items()))


def row(topology: dict[str, Any], check: str) -> dict[str, Any]:
    (found,) = [r for r in topology["check"]["checks"] if r["check"] == check]
    return found


def findings(topology: dict[str, Any]) -> dict[str, int]:
    return {r["check"]: r["count"] for r in topology["check"]["checks"] if r["count"]}


# ---- sweep classes (SPEC 4.10) ---------------------------------------------------------------


@pytest.mark.parametrize(
    ("model", "cls", "summary"),
    [
        ("plate", "one_to_one", "one-to-one along X"),
        ("stepped-shaft", "stacked", "stacked along Z, 4 cap levels"),
        ("ring", "revolve", "revolve about Z"),
        ("l-bracket", "one_to_one", "one-to-one along Z"),
        ("l-bracket-holes", "blocks", "2 blocks, 1 cut"),
    ],
)
def test_each_body_carries_its_sweep_class(
    imported: dict[str, dict[str, Any]], model: str, cls: str, summary: str
) -> None:
    (body,) = imported[model]["bodies"]
    assert body["sweep"]["class"] == cls
    assert body["sweep"]["summary"] == summary
    assert body["sweep"]["analysed"] is True
    assert body["sweep"]["reason"] is None


def test_a_sweep_has_its_axis_and_blocks_have_none(imported: dict[str, dict[str, Any]]) -> None:
    assert imported["stepped-shaft"]["bodies"][0]["sweep"]["axis"] == [0.0, 0.0, 1.0]
    assert imported["ring"]["bodies"][0]["sweep"]["axis"] == [0.0, 0.0, 1.0]
    assert imported["l-bracket-holes"]["bodies"][0]["sweep"]["axis"] is None


def test_a_body_that_cannot_be_swept_says_why_and_names_the_faces_in_the_way(
    imported: dict[str, dict[str, Any]],
) -> None:
    topology = imported["frustum"]
    (body,) = topology["bodies"]
    sweep = body["sweep"]
    assert sweep["class"] == "none" and sweep["summary"] == "not sweepable"
    assert sweep["axis"] is None
    assert sweep["reason"]["code"] == "freeform_face"
    assert "free-form face is not ruled along the sweep direction" in sweep["reason"]["text"]
    sides = sorted(f["tag"] for f in topology["faces"] if f["gmshType"] != "Plane")
    assert len(sides) == 4 and sweep["reason"]["faces"] == sides


# ---- the eight checks (SPEC 3.2) -------------------------------------------------------------


def test_every_import_carries_the_eight_checks_in_the_specification_s_order(
    imported: dict[str, dict[str, Any]],
) -> None:
    for name, topology in imported.items():
        checks = [r["check"] for r in topology["check"]["checks"]]
        assert checks == list(report.ORDER)
        severities = {r["check"]: r["severity"] for r in topology["check"]["checks"]}
        # A body that only intersects itself asks, with a warning (M22.38, ADR-423).
        asks = {"invalid_shape": "warning"} if name == "crossing" else {}
        assert severities == report.SEVERITY | asks


def test_a_clean_model_finds_nothing_and_blocks_nothing(
    imported: dict[str, dict[str, Any]],
) -> None:
    topology = imported["plate"]
    assert findings(topology) == {}
    assert topology["check"]["blocked"] is False
    assert topology["smallFeatures"] == []
    assert topology["healing"]["options"] == {
        "fixDegenerated": False,
        "fixSmallEdges": False,
        "fixSmallFaces": False,
        "sewFaces": False,
        "makeSolids": False,
    }
    assert (
        topology["healing"]["before"]
        == topology["healing"]["after"]
        == {
            "bodies": 1,
            "faces": 6,
            "edges": 12,
        }
    )


def test_a_self_intersecting_body_that_folds_back_on_itself_is_an_invalid_shape_and_blocks(
    imported: dict[str, dict[str, Any]],
) -> None:
    """The kernel's self-intersection check names the three faces in the plane z = 10; the
    reading of folds (M20.51, ADR-295) names, besides, the two pairs of them that lie on each
    other and the edges along which they do. A body that only intersects itself asks (M22.38,
    ADR-423, below); one that also folds blocks as before."""
    topology = imported["self-intersecting"]
    invalid = row(topology, "invalid_shape")
    assert (invalid["severity"], invalid["count"], invalid["blocks"]) == ("error", 3, True)
    # The folds first: they block, and a long list shows its first few items.
    *folds, item = invalid["items"]
    assert item["bodies"] == [1]
    assert item["faces"] == [6, 7, 8]
    assert "intersects itself at faces 6, 7 and 8" in item["text"]
    assert "asks" not in invalid
    assert [(f["bodies"], f["faces"], f["edges"]) for f in folds] == [
        ([1], [6, 7], [13, 14, 15, 16]),
        ([1], [7, 8], [17, 18, 19, 20]),
    ]
    assert all(f["text"].startswith("Body 1 folds back on itself: faces ") for f in folds)
    assert topology["check"]["blocked"] is True


def test_a_body_that_only_intersects_itself_asks_and_says_where(
    imported: dict[str, dict[str, Any]],
) -> None:
    """The corpus's F01: two side faces pass through the bottom face. The shape is well formed
    and folds nowhere, so the check asks in place of blocking (M22.38, ADR-423) and names the
    faces and the edge that cross, with a point on the model, which every other finding lacks."""
    topology = imported["crossing"]
    invalid = row(topology, "invalid_shape")
    assert (invalid["severity"], invalid["count"], invalid["blocks"]) == ("warning", 1, False)
    assert invalid["asks"] is True
    assert topology["check"]["blocked"] is False
    (item,) = invalid["items"]
    assert (item["bodies"], item["faces"], item["edges"]) == ([1], [1, 8, 9], [17])
    assert item["text"] == (
        "Body 1 intersects itself at faces 1, 8 and 9 and edge 17, which touch or cross where "
        "they should not. Meshing may stop there, or give the body a wrong shape or volume there."
    )
    # On the edge the finding names, in metres.
    edge = next(e for e in topology["edges"] if e["tag"] == 17)
    ends = [edge["points"][:3], edge["points"][-3:]]
    assert math.dist(ends[0], item["point"]) + math.dist(item["point"], ends[1]) == pytest.approx(
        math.dist(*ends), abs=1e-9
    )
    assert all(
        "asks" not in r and all("point" not in i for i in r["items"])
        for r in topology["check"]["checks"]
        if r["check"] != "invalid_shape"
    )


def test_a_face_that_belongs_to_no_solid_is_left_out_at_import_with_a_note(
    imported: dict[str, dict[str, Any]],
) -> None:
    """An open surface beside a solid read whole is no body of the file: the open sheet's row
    notes it and blocks nothing (M20.38, ADR-268; before it, it blocked, ADR-218 item 7)."""
    topology = imported["block-and-sheet"]
    sheet_row = row(topology, "open_sheet")
    assert (sheet_row["severity"], sheet_row["count"], sheet_row["blocks"]) == ("error", 0, False)
    assert sheet_row["note"].startswith("1 face of the file belongs to no solid: open surface")
    assert topology["check"]["blocked"] is False
    # The engine leaves the sheet out: the counts before and after say so.
    assert topology["healing"]["before"]["faces"] == 7
    assert topology["healing"]["after"]["faces"] == 6


def test_short_edges_and_a_sliver_face_are_warnings_with_the_engine_s_thresholds(
    imported: dict[str, dict[str, Any]],
) -> None:
    topology = imported["short-edge"]
    diagonal = topology["size"]
    edges = row(topology, "small_edges")
    assert (edges["severity"], edges["count"], edges["blocks"]) == ("warning", 2, False)
    # The engine's threshold, 0.4 % of the diagonal (the specification starts from 0.1 %).
    assert edges["threshold"] == pytest.approx(0.004 * diagonal, rel=1e-6)
    assert all(item["value"] == pytest.approx(0.1 * MM, rel=1e-6) for item in edges["items"])
    faces = row(topology, "small_faces")
    assert (faces["severity"], faces["count"], faces["blocks"]) == ("warning", 1, False)
    assert faces["threshold"] == pytest.approx((0.004 * diagonal) ** 2, rel=1e-6)
    assert "is a sliver" in faces["items"][0]["text"]
    kinds = sorted(f["kind"] for f in topology["smallFeatures"])
    assert kinds == ["short_edge", "short_edge", "sliver_face"]
    assert topology["check"]["blocked"] is False


def test_overlapping_bodies_are_a_warning_with_the_overlap_s_volume(
    imported: dict[str, dict[str, Any]],
) -> None:
    interference = row(imported["overlap"], "interferences")
    assert (interference["severity"], interference["count"], interference["blocks"]) == (
        "warning",
        1,
        False,
    )
    (item,) = interference["items"]
    assert item["bodies"] == [1, 2]
    assert item["value"] == pytest.approx(10 * 20 * 20 * MM**3, rel=1e-6)


def test_bodies_closer_than_the_gap_distance_are_information(
    imported: dict[str, dict[str, Any]],
) -> None:
    gaps = row(imported["gap"], "gaps")
    assert (gaps["severity"], gaps["count"], gaps["blocks"]) == ("info", 1, False)
    assert gaps["threshold"] == pytest.approx(0.1 * MM)
    assert gaps["items"][0]["value"] == pytest.approx(0.05 * MM, rel=1e-6)
    assert gaps["items"][0]["bodies"] == [1, 2]


def test_the_model_tolerance_is_recorded(imported: dict[str, dict[str, Any]]) -> None:
    tolerance = row(imported["plate"], "tolerance")
    assert (tolerance["severity"], tolerance["count"], tolerance["blocks"]) == ("warning", 0, False)
    # OpenCASCADE's least tolerance, 1e-7 mm, in metres.
    assert tolerance["value"] == pytest.approx(1e-7 * MM)


def test_declared_validation_properties_are_compared(imported: dict[str, dict[str, Any]]) -> None:
    clean = row(imported["validation-true"], "validation_properties")
    assert (clean["status"], clean["count"], clean["blocks"]) == ("checked", 0, False)
    assert clean["note"] == "3 declared properties compared."
    off = row(imported["validation-off"], "validation_properties")
    assert (off["severity"], off["count"], off["blocks"]) == ("warning", 1, False)
    (item,) = off["items"]
    assert item["bodies"] == [1]
    assert item["value"] == pytest.approx(0.02 / 1.02, rel=1e-9)
    assert "the volume the file declares differs" in item["text"]


def test_a_file_that_declares_no_validation_properties_has_nothing_to_compare(
    imported: dict[str, dict[str, Any]],
) -> None:
    validation = row(imported["plate"], "validation_properties")
    assert (validation["status"], validation["count"]) == ("not_applicable", 0)


# ---- healing options (SPEC 3.1) ---------------------------------------------------------------


def test_a_file_of_surfaces_alone_is_an_open_sheet_and_its_import_is_refused(
    tmp_path: Path,
) -> None:
    step = _write(tmp_path / "sheet.step", sheet)
    with pytest.raises(ImportFailure) as refused:
        importing.import_geometry(step, tmp_path / "out", None)
    assert refused.value.cause == "open_sheet"
    assert "sewing and making solids among the healing options" in refused.value.message


def test_sewing_closes_a_file_of_surfaces_into_a_solid_that_meshes(tmp_path: Path) -> None:
    step = _write(tmp_path / "surfaces.step", surface_box)
    with pytest.raises(ImportFailure) as refused:
        importing.import_geometry(step, tmp_path / "plain", None)
    assert refused.value.cause == "open_sheet"

    out = tmp_path / "sewn"
    importing.import_geometry(step, out, None, options=SEW)
    document = json.loads((out / "topology.json").read_text())
    topology = Topology.model_validate(document)
    assert document["healing"]["options"]["sewFaces"] is True
    assert document["healing"]["before"] == {"bodies": 0, "faces": 6, "edges": 24}
    assert document["healing"]["after"] == {"bodies": 1, "faces": 6, "edges": 12}
    assert document["check"]["blocked"] is False
    assert topology.bodies[0].volume == pytest.approx(100 * 50 * 20 * MM**3, rel=1e-9)

    # The mesh job has the engine read the file with the import's healing (M20.4b), so that it is
    # the model topology.json describes; without that it would find no solid and stop.
    size = topology.size / 10
    meshed = mesh_geometry(
        step, topology, tmp_path / "mesh", scaling=topology.scaling, size=size, unit="m", order=2
    )
    assert meshed.result.elements > 0
    unhealed = topology.model_copy(update={"healing": None})
    with pytest.raises(MeshFailure) as mismatch:
        mesh_geometry(
            step,
            unhealed,
            tmp_path / "mesh2",
            scaling=topology.scaling,
            size=size,
            unit="m",
            order=2,
        )
    assert mismatch.value.cause == "topology_mismatch"


def test_sewing_that_cannot_close_the_surfaces_says_so(tmp_path: Path) -> None:
    with pytest.raises(ImportFailure) as refused:
        importing.import_geometry(
            CORPUS / "D" / "D04_open_shell_box.step", tmp_path / "out", None, options=SEW
        )
    assert refused.value.cause == "open_sheet"
    assert "sewing did not close them" in refused.value.message


def test_the_options_reach_the_engine_s_settings() -> None:
    assert importing.healing(1.0)["enabled"] is False
    every = HealingOptions(
        fix_degenerated=True,
        fix_small_edges=True,
        fix_small_faces=True,
        sew_faces=True,
        make_solids=True,
    )
    settings = importing.healing(1.0, every)
    for key in ("enabled", "fix_degenerated", "fix_small_edges", "fix_small_faces"):
        assert settings[key] is True, key
    assert settings["sew_faces"] is True and settings["make_solids"] is True
    # Touching bodies are still never merged, whatever the options.
    assert settings["remove_duplicates"] is False and settings["conformal_assembly"] is False


# ---- the report's own rules, on reports written by hand --------------------------------------


def engine_report(**changes: Any) -> dict[str, Any]:
    document: dict[str, Any] = {
        "diagonal": 1.0,
        "bodies": [{"tag": 1}, {"tag": 2}],
        "faces": [{"tag": t} for t in range(1, 13)],
        "small_features": [],
        "interfaces": [],
        "gaps": [],
        "healing_applied": {"small_feature_fraction": 0.004, "gap_tolerance": 1e-4},
        "kernel": {
            "handoff": {"counts": {"bodies": 2, "faces": 12, "edges": 24}},
            "check": {"bodies": 2, "invalid": [], "self_intersection_skipped": 0},
        },
    }
    document.update(changes)
    return document


FACTS = report.KernelFacts(tolerance=1e-10, loose_faces=0)
AFTER = EntityCounts(bodies=2, faces=12, edges=24)


def rows_of(
    document: dict[str, Any], facts: report.KernelFacts = FACTS, **heal: Any
) -> dict[str, CheckRow]:
    healing = report.healing_record(
        heal.get("options", report.NO_HEALING), document, heal.get("after", AFTER)
    )
    checks = report.check_report(document, facts, healing)
    return {r.check: r for r in checks.checks}


def test_only_an_error_with_a_finding_blocks() -> None:
    quiet = rows_of(engine_report())
    assert not any(r.blocks for r in quiet.values())
    warned = rows_of(
        engine_report(
            interfaces=[{"kind": "overlap", "body_a": 1, "body_b": 2, "volume": 1e-6}],
            gaps=[{"body_a": 1, "body_b": 2, "distance": 5e-5}],
            small_features=[
                {"kind": "short_edge", "tag": 3, "value": 1e-4, "threshold": 4e-3, "hint": "h"}
            ],
        )
    )
    assert {k: r.count for k, r in warned.items() if r.count} == {
        "small_edges": 1,
        "interferences": 1,
        "gaps": 1,
    }
    assert not any(r.blocks for r in warned.values())


def test_a_body_that_fails_the_validity_check_names_its_faces_while_the_tags_hold() -> None:
    invalid = [
        {
            "index": 2,
            "brepcheck": False,
            "problems": {"counts": {"face": 1}, "faces": [9], "shells": []},
            "self_intersecting": False,
            "self_intersecting_faces": [],
        }
    ]
    document = engine_report(
        kernel={**engine_report()["kernel"], "check": {"bodies": 2, "invalid": invalid}}
    )
    (item,) = rows_of(document)["invalid_shape"].items
    assert (item.bodies, item.faces) == ([2], [9])
    assert "fails OpenCASCADE's validity check (BRepCheck: invalid 1 face)" in item.text
    # Healing that changed the model's counts may have renumbered it: nothing is named by tag.
    healed = rows_of(
        document,
        options=SEW,
        after=EntityCounts(bodies=2, faces=11, edges=22),
    )["invalid_shape"]
    assert (healed.items[0].bodies, healed.items[0].faces) == ([], [])
    assert "Body 2 of the file" in healed.items[0].text
    assert healed.blocks


def intersecting(index: int, **changes: Any) -> dict[str, Any]:
    entry: dict[str, Any] = {
        "index": index,
        "brepcheck": True,
        "problems": {"counts": {}, "faces": [], "shells": []},
        "self_intersecting": True,
        "self_intersecting_faces": [],
    }
    return entry | changes


def checked(*invalid: dict[str, Any], **heal: Any) -> CheckRow:
    """The invalid-shape row of a report whose kernel check faults these bodies, on a model whose
    topology holds the edges 1 to 23."""
    document = engine_report(
        kernel={**engine_report()["kernel"], "check": {"bodies": 2, "invalid": list(invalid)}}
    )
    healing = report.healing_record(
        heal.get("options", report.NO_HEALING), document, heal.get("after", AFTER)
    )
    made = report.check_report(
        document, FACTS, healing, edges=set(range(1, 24)), folds=heal.get("folds", ())
    )
    assert made.blocked is any(r.blocks for r in made.checks)
    return made.checks[0]


def test_each_place_a_body_intersects_itself_is_a_finding_of_its_own() -> None:
    """M22.38: edges that touch within their tolerance name no face, and are shown all the same."""
    found = checked(
        intersecting(
            2,
            self_intersecting_faces=[9],
            self_intersecting_places=5,
            self_intersecting_at=[
                {"faces": [], "edges": [12, 14, 15], "point": [0.1, 0.2, 0.3]},
                {"faces": [9], "edges": [3], "point": None},
                # An edge the topology leaves out is not named; the point still says where.
                {"faces": [], "edges": [24], "point": [0.4, 0.5, 0.6]},
                {"faces": [], "edges": list(range(1, 10)), "point": [0.0, 0.0, 0.0]},
            ],
        )
    )
    assert (found.severity, found.asks, found.blocks, found.count) == ("warning", True, False, 5)
    assert all(i.bodies == [2] and i.value is None for i in found.items)
    assert [(i.faces, i.edges, i.point) for i in found.items] == [
        ([], [12, 14, 15], [0.1, 0.2, 0.3]),
        ([9], [3], None),
        ([], [], [0.4, 0.5, 0.6]),
        ([], list(range(1, 10)), [0.0, 0.0, 0.0]),
        ([], [], None),
    ]
    starts = [i.text.split(" where they should not")[0] for i in found.items]
    assert starts == [
        "Body 2 intersects itself at edges 12, 14 and 15, which touch or cross",
        "Body 2 intersects itself at face 9 and edge 3, which touch or cross",
        "Body 2 intersects itself at one place: parts of it cross",
        "Body 2 intersects itself at edges 1, 2, 3, 4, 5, 6 and 3 more, which touch or cross",
        "Body 2 intersects itself at 1 more place, not listed here.",
    ]


def test_corners_that_touch_within_their_tolerance_are_found_with_their_place() -> None:
    """What the check finds in most real parts it faults: no face crosses another, two corners
    lie on each other within their own tolerances. A block with a step of 0.005 mm, the corners
    at its two ends given a tolerance of 0.004 mm: two places, 10 mm apart."""
    from OCP.BRep import BRep_Tool
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeFace, BRepBuilderAPI_MakePolygon
    from OCP.BRepPrimAPI import BRepPrimAPI_MakePrism
    from OCP.gp import gp_Pnt, gp_Vec
    from OCP.ShapeFix import ShapeFix_ShapeTolerance
    from OCP.TopoDS import TopoDS

    from mesh0_mesher.geometry_kernel import check, shapes

    outline = BRepBuilderAPI_MakePolygon()
    for x, y in ((0, 0), (10, 0), (10, 10), (5, 10), (5, 9.995), (0, 9.995)):
        outline.Add(gp_Pnt(x, y, 0))
    outline.Close()
    face = BRepBuilderAPI_MakeFace(outline.Wire()).Face()
    block = BRepPrimAPI_MakePrism(face, gp_Vec(0, 0, 10)).Shape()
    assert check.check_shape(block)["valid"]

    def at(vertex: Any) -> tuple[float, float, float]:
        p = BRep_Tool.Pnt_s(TopoDS.Vertex(vertex))
        return p.X(), p.Y(), p.Z()

    corners = [v for v in shapes.subshapes(block, "vertex") if at(v)[0] == 5]
    assert len(corners) == 4
    for vertex in corners:
        ShapeFix_ShapeTolerance().SetTolerance(vertex, 0.004)
    (found,) = check.check_shape(block)["invalid"]
    assert found["brepcheck"] and found["self_intersecting"]
    assert found["self_intersecting_faces"] == [] and found["self_intersecting_places"] == 2
    places = found["self_intersecting_at"]
    assert sorted(p["point"][2] for p in places) == [0.0, 10.0]
    edges = shapes.subshapes(block, "edge")
    for place in places:
        x, y, z = place["point"]
        assert x == 5 and y in (9.995, 10)
        # The edges that end at either corner: two along the block, one along the step's depth,
        # which the corners share, and one from each along the top.
        near = {
            n
            for n, edge in enumerate(edges, start=1)
            if any(math.dist(at(v), (x, y, z)) < 0.01 for v in shapes.subshapes(edge, "vertex"))
        }
        assert place["faces"] == [] and set(place["edges"]) == near and len(near) == 5


def test_a_self_intersection_the_check_cannot_place_says_so_and_still_asks() -> None:
    (nowhere,) = checked(intersecting(1)).items
    assert (nowhere.bodies, nowhere.faces, nowhere.edges, nowhere.point) == ([1], [], [], None)
    assert nowhere.text.startswith(
        "Body 1 intersects itself. The check could not say where. Meshing it may stop"
    )
    # An engine report without the places (an older one) names its faces.
    (faces,) = checked(intersecting(1, self_intersecting_faces=[3, 4])).items
    assert faces.faces == [3, 4] and faces.text.startswith(
        "Body 1 intersects itself at faces 3 and 4. Meshing it may stop"
    )
    # Healing gave the model other tags: nothing is named, and the point still holds.
    place = {"faces": [3], "edges": [4], "point": [1.0, 2.0, 3.0]}
    healed = checked(
        intersecting(1, self_intersecting_places=1, self_intersecting_at=[place]),
        options=SEW,
        after=EntityCounts(bodies=2, faces=11, edges=22),
    )
    (item,) = healed.items
    assert healed.asks and (item.bodies, item.faces, item.edges) == ([], [], [])
    assert item.point == [1.0, 2.0, 3.0]
    assert item.text.startswith("Body 1 of the file intersects itself at one place")


def test_a_self_intersection_beside_a_shape_that_cannot_be_a_solid_s_still_blocks() -> None:
    """ADR-423 lets a person go on past a self-intersection alone: not past a shape that fails
    BRepCheck, in the same body or in another."""
    broken = {"counts": {"face": 1}, "faces": [9], "shells": []}
    for found in (
        checked(intersecting(1), intersecting(2, brepcheck=False, problems=broken)),
        checked(intersecting(2, brepcheck=False, problems=broken)),
    ):
        assert (found.severity, found.asks, found.blocks) == ("error", None, True)
        assert "fails OpenCASCADE's validity check" in " ".join(i.text for i in found.items)
        assert "intersects itself" in found.items[-1].text


def test_a_body_whose_shell_is_not_closed_is_also_an_open_sheet() -> None:
    invalid = [
        {
            "index": 1,
            "brepcheck": False,
            "problems": {"counts": {"shell": 1}, "faces": [], "shells": ["BRepCheck_NotClosed"]},
            "self_intersecting": None,
            "self_intersecting_faces": [],
        }
    ]
    document = engine_report(
        kernel={**engine_report()["kernel"], "check": {"bodies": 2, "invalid": invalid}}
    )
    rows = rows_of(document)
    assert rows["open_sheet"].blocks and rows["open_sheet"].items[0].bodies == [1]
    assert rows["invalid_shape"].blocks


def test_a_self_intersection_check_that_did_not_reach_every_body_is_partial() -> None:
    document = engine_report(
        kernel={
            **engine_report()["kernel"],
            "check": {"bodies": 2, "invalid": [], "self_intersection_skipped": 1},
        }
    )
    invalid = rows_of(document)["invalid_shape"]
    assert invalid.status == "partial" and not invalid.blocks
    assert "did not reach 1 body of 2" in (invalid.note or "")


def test_the_faces_sewing_used_are_not_left_out() -> None:
    surfaces = engine_report(
        bodies=[], kernel={"handoff": {"counts": {"bodies": 0, "faces": 6, "edges": 24}}}
    )
    facts = report.KernelFacts(tolerance=1e-10, loose_faces=6)
    sewn = rows_of(surfaces, facts, options=SEW, after=EntityCounts(bodies=1, faces=6, edges=12))
    assert sewn["open_sheet"].count == 0
    partly = rows_of(surfaces, facts, options=SEW, after=EntityCounts(bodies=1, faces=5, edges=12))
    assert partly["open_sheet"].count == 1 and partly["open_sheet"].blocks


def test_a_validation_property_compares_against_the_declared_value() -> None:
    computed = (6000.0, 2200.0, (5.0, 10.0, 15.0), math.sqrt(10**2 + 20**2 + 30**2))
    volume = compare("box", "volume", 6120.0, computed, (1,))
    assert volume.difference == pytest.approx(120 / 6120)
    area = compare("box", "area", 2200.0, computed, (1,))
    assert area.difference == 0.0
    centre = compare("box", "centroid", (5.0, 10.0, 15.0 + 0.5), computed, (1,))
    assert centre.difference == pytest.approx(0.5 / math.sqrt(1400))


def test_a_body_the_engine_did_not_analyse_reads_as_none_with_the_reason() -> None:
    sweep = report.sweep_of(
        {
            "class": "none",
            "analysed": False,
            "summary": "not analysed",
            "axis": None,
            "reason": {"code": "budget", "text": "The time budget ran out.", "faces": []},
        }
    )
    assert (sweep.class_, sweep.analysed, sweep.reason and sweep.reason.code) == (
        "none",
        False,
        "budget",
    )
    missing = report.sweep_of(None)
    assert missing.class_ == "none" and not missing.analysed


def test_faces_the_engine_could_not_match_are_not_named() -> None:
    sweep = report.sweep_of(
        {
            "class": "none",
            "analysed": True,
            "summary": "not sweepable",
            "axis": [0.0, 0.0, 1.0],
            "entities_listed": False,
            "reason": {
                "code": "inclined_face",
                "text": "A flat face is inclined.",
                "faces": [4, 5],
            },
        }
    )
    assert sweep.reason is not None and sweep.reason.faces == []
    assert sweep.axis is None
