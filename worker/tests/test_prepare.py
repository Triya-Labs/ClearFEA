# SPDX-License-Identifier: AGPL-3.0-or-later
"""The prep recipe and the prepare job (SPEC 3.8 rules 2 to 5, 19.5 "Preparations"; M20.3b,
ADR-221).

The recipe's own rules (version, kinds, fields, the heal step, the targets, the translation into
the engine's recipe) are tested without the engine. The preparation cases of SPEC 19.5 that need
no re-mapping run through the engine on models written for these tests, with values worked by
hand: a 200 x 100 x 10 mm plate split at x = 50 mm (two bodies of 50 and 150 cm^3 that touch over
the 100 x 10 mm cut), the same keeping one side, a block suppressed beside its neighbour, and a
block on a plate imprinted over the 40 x 40 mm they share. Each recipe is applied and previewed;
the preview's counts are the result's; the same recipe applied twice gives the same files, byte
for byte; a recipe of no steps gives the import's own topology; and a hand-over that does not
describe the model fails the job as a platform fault.
"""

import json
import math
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.jobs import JobContext, JobFailure
from clearfea_worker.prep import importing, preparing
from clearfea_worker.prep import recipe as recipe_module
from clearfea_worker.prep.recipe import (
    AVAILABLE,
    KINDS,
    RecipeRefused,
    check_available,
    find,
    first_recipe,
    read_recipe,
    to_engine,
)
from clearfea_worker.spec.geometry_schema import HealingOptions, Topology
from clearfea_worker.spec.prep_recipe_schema import PrepareResult

MM = 1e-3
MM2 = MM * MM
MM3 = MM * MM * MM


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


def two_blocks(o: Any) -> None:
    # A 50 x 20 x 20 mm base and a 30 x 20 x 20 mm lug touching it at x = 50 mm.
    o.addBox(0, 0, 0, 50, 20, 20)
    o.addBox(50, 0, 0, 30, 20, 20)


def block_on_plate(o: Any) -> None:
    # A 100 x 100 x 20 mm plate and an 80 x 80 x 30 mm block on it, overhanging two sides, so
    # they touch over 40 x 40 mm.
    o.addBox(0, 0, 0, 100, 100, 20)
    o.addBox(60, 60, 20, 80, 80, 30)


def named_plate(path: Path, validation: bool = False) -> Path:
    """The 200 x 100 x 10 mm plate as the part "Lid", written by OpenCASCADE's own XDE writer;
    with ``validation``, declaring its true volume as a validation property."""
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
    from OCP.STEPCAFControl import STEPCAFControl_Writer
    from OCP.STEPControl import STEPControl_AsIs
    from OCP.TCollection import TCollection_ExtendedString
    from OCP.TDataStd import TDataStd_Name
    from OCP.TDocStd import TDocStd_Document
    from OCP.XCAFDoc import XCAFDoc_DocumentTool, XCAFDoc_Volume

    document = TDocStd_Document(TCollection_ExtendedString("XmlXCAF"))
    tool = XCAFDoc_DocumentTool.ShapeTool_s(document.Main())
    label = tool.AddShape(BRepPrimAPI_MakeBox(200.0, 100.0, 10.0).Shape(), False)
    TDataStd_Name.Set_s(label, TCollection_ExtendedString("Lid"))
    if validation:
        XCAFDoc_Volume.Set_s(label, 200.0 * 100.0 * 10.0)
    writer = STEPCAFControl_Writer()
    writer.SetNameMode(True)
    writer.SetPropsMode(validation)
    assert writer.Transfer(document, STEPControl_AsIs)
    writer.Write(str(path))
    return path


def three_blocks(o: Any) -> None:
    # Three 30 x 20 x 20 mm blocks in a row, each touching the next.
    for x in (0, 30, 60):
        o.addBox(x, 0, 0, 30, 20, 20)


def block_over_gap(o: Any) -> None:
    # The block on the plate of block_on_plate, 0.05 mm above it: they do not touch.
    o.addBox(0, 0, 0, 100, 100, 20)
    o.addBox(60, 60, 20.05, 80, 80, 30)


MODELS = {
    "plate": plate,
    "two-blocks": two_blocks,
    "block-on-plate": block_on_plate,
    "three-blocks": three_blocks,
    "block-over-gap": block_over_gap,
}


# ---- recipes ------------------------------------------------------------------------------------


def target(tag: int, centre: list[float], size: float, kind: str = "solid") -> dict[str, Any]:
    return {"tag": tag, "fingerprint": {"centre": centre, "size": size, "type": kind}}


PLATE = target(1, [100 * MM, 50 * MM, 5 * MM], 200 * 100 * 10 * MM3)
LUG = target(2, [65 * MM, 10 * MM, 10 * MM], 30 * 20 * 20 * MM3)


def split(keep: str = "both", body: dict[str, Any] = PLATE) -> dict[str, Any]:
    return {
        "id": "split-1",
        "kind": "split",
        "body": body,
        "point": [50 * MM, 0.0, 0.0],
        "normal": [1.0, 0.0, 0.0],
        "keep": keep,
    }


def recipe(*steps: dict[str, Any]) -> dict[str, Any]:
    return {"version": 1, "steps": list(steps)}


SUPPRESS_LUG = {"id": "suppress-1", "kind": "suppress_body", "bodies": [LUG]}
IMPRINT = {"id": "imprint-1", "kind": "imprint", "bodies": [], "tolerance": 0.1 * MM}

#: name -> (model, recipe)
CASES: dict[str, tuple[str, dict[str, Any]]] = {
    "split-both": ("plate", recipe(split("both"))),
    "split-positive": ("plate", recipe(split("positive"))),
    "suppress": ("two-blocks", recipe(SUPPRESS_LUG)),
    "imprint": ("block-on-plate", recipe(IMPRINT)),
    "nothing": ("two-blocks", recipe()),
}


# ---- the recipe's own rules (no engine) ---------------------------------------------------------


def refused(data: Any) -> str:
    with pytest.raises(RecipeRefused) as error:
        read_recipe(data)
    return error.value.message


def test_version_one_holds_the_twelve_kinds() -> None:
    assert KINDS == (
        "heal",
        "split",
        "imprint",
        "share_topology",
        "defeature",
        "merge_faces",
        "collapse_edges",
        "suppress_body",
        "face_split",
        "scale",
        "leave_loose_faces",
        "fix_interferences",
    )
    # Every kind of version 1 is applied since M20.14 (ADR-306); fix interferences since it was
    # added (M22.13, ADR-333).
    assert AVAILABLE == frozenset(KINDS)


def test_a_recipe_of_every_available_kind_is_read() -> None:
    heal = {
        "id": "heal",
        "kind": "heal",
        "fixDegenerated": False,
        "fixSmallEdges": False,
        "fixSmallFaces": False,
        "sewFaces": True,
        "makeSolids": True,
    }
    read = read_recipe(recipe(heal, split(), IMPRINT, SUPPRESS_LUG))
    assert [s.kind for s in read.steps] == ["heal", "split", "imprint", "suppress_body"]
    check_available(read)


def test_another_version_is_refused_with_its_number() -> None:
    assert "version 2" in refused({"version": 2, "steps": []})
    assert "reads version 1" in refused({"version": 2, "steps": []})
    assert "version" in refused({"steps": []})


def test_an_unknown_kind_is_refused_with_its_name() -> None:
    message = refused(recipe({"id": "a", "kind": "explode"}))
    assert "Step 1" in message and "'explode'" in message
    assert "split" in message  # the kinds version 1 knows are listed


def test_a_held_back_kind_is_refused_as_spec_4_12_says() -> None:
    message = refused(recipe({"id": "a", "kind": "wrap"}))
    assert "wrap" in message and "Phase 2" in message
    assert "Block A" in refused(recipe({"id": "a", "kind": "midsurface"}))


def test_an_unknown_field_is_refused_with_its_name() -> None:
    step = {**split(), "angle": 3}
    message = refused(recipe(step))
    assert "Step 1 (split)" in message and "'angle'" in message
    assert "'colour'" in refused({**recipe(), "colour": "red"})
    body = {**PLATE, "fingerprint": {**PLATE["fingerprint"], "radius": 1.0}}
    assert "'radius'" in refused(recipe(split(body=body)))


def test_a_malformed_field_is_refused_where_it_is() -> None:
    message = refused(recipe({**split(), "keep": "left"}))
    assert "Step 1 (split)" in message and "keep" in message
    assert "normal" in refused(recipe({**split(), "normal": [0.0, 0.0, 0.0]}))


def test_a_number_must_be_a_finite_number_given_as_one() -> None:
    nan = refused(recipe({**split(), "point": [math.nan, 0.0, 0.0]}))
    assert "Step 1 (split)" in nan and "point.0" in nan and "finite" in nan
    infinite = refused(recipe({**IMPRINT, "tolerance": math.inf}))
    assert "Step 1 (imprint)" in infinite and "tolerance" in infinite and "finite" in infinite
    assert "point.0" in refused(recipe({**split(), "point": ["0.05", 0.0, 0.0]}))
    assert "normal.0" in refused(recipe({**split(), "normal": [True, 0.0, 0.0]}))
    body = {**PLATE, "tag": "1"}
    assert "body.tag" in refused(recipe(split(body=body)))
    assert "tag" in refused(recipe(split(body={**PLATE, "tag": 1.0})))
    assert "reads version 1" in refused({"version": 1.0, "steps": []})


def test_heal_is_first_and_once_and_ids_are_unique() -> None:
    heal = {
        "id": "heal",
        "kind": "heal",
        "fixDegenerated": True,
        "fixSmallEdges": False,
        "fixSmallFaces": False,
        "sewFaces": False,
        "makeSolids": False,
    }
    assert "first" in refused(recipe(split(), heal))
    assert "first" in refused(recipe(heal, {**heal, "id": "heal-2"}))
    assert "'split-1'" in refused(recipe(split(), split()))


def test_a_kind_whose_work_has_not_arrived_is_refused_as_not_available_yet(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Every kind is available since M20.14; the rule stays for a kind a later version adds.
    later = read_recipe(recipe({"id": "s", "kind": "scale", "factor": 2.0}))
    check_available(later)
    monkeypatch.setattr(recipe_module, "AVAILABLE", AVAILABLE - {"scale"})
    with pytest.raises(RecipeRefused) as error:
        check_available(later)
    assert "Step 1 (scale)" in error.value.message
    assert "not available" in error.value.message


def test_the_first_preparation_s_recipe_holds_only_the_healing_options() -> None:
    assert first_recipe(None).model_dump(mode="json") == {"version": 1, "steps": []}
    sew = HealingOptions(
        fix_degenerated=False,
        fix_small_edges=False,
        fix_small_faces=False,
        sew_faces=True,
        make_solids=True,
    )
    (heal,) = first_recipe(sew).steps
    assert heal.kind == "heal" and heal.sew_faces and heal.make_solids
    assert not heal.fix_degenerated


ROWS = [
    {"tag": 1, "type": "solid", "size": 2.0, "centre": [0.0, 0.0, 0.0]},
    {"tag": 2, "type": "solid", "size": 1.0, "centre": [1.0, 0.0, 0.0]},
    {"tag": 3, "type": "solid", "size": 1.0, "centre": [1.0, 0.0, 0.0]},
    {"tag": 4, "type": "solid", "size": 1.0, "centre": [5.0, 0.0, 0.0]},
]


def test_a_target_is_found_by_its_fingerprint_with_its_tag_as_a_hint() -> None:
    from clearfea_worker.spec.prep_recipe_schema import RecipeTarget

    def t(tag: int, centre: list[float], size: float) -> RecipeTarget:
        return RecipeTarget.model_validate(target(tag, centre, size))

    assert find(t(1, [0, 0, 0], 2.0), ROWS, 10.0).tag == 1
    # The tag points elsewhere: the fingerprint wins.
    found = find(t(2, [5, 0, 0], 1.0), ROWS, 10.0)
    assert (found.status, found.tag) == ("found", 4)
    # Two look-alikes: the hint decides between them, and without it nothing is chosen.
    assert find(t(3, [1, 0, 0], 1.0), ROWS, 10.0).tag == 3
    ambiguous = find(t(9, [1, 0, 0], 1.0), ROWS, 10.0)
    assert (ambiguous.status, ambiguous.candidates) == ("ambiguous", (2, 3))
    assert find(t(1, [0, 0, 1e-3], 2.0), ROWS, 10.0).status == "not_found"
    assert find(t(1, [0, 0, 0], 2.0 * (1 + 1e-3)), ROWS, 10.0).status == "not_found"


def test_the_engine_reads_the_translated_recipe() -> None:
    from mesh0_mesher.geometry_kernel.recipe import parse_recipe

    engine = parse_recipe(to_engine(read_recipe(recipe(split("positive"), SUPPRESS_LUG))))
    assert engine.units == "m"
    (step,) = engine.steps  # suppressing a body is the workbench's own step (reading 5)
    assert step.kind == "split" and step.keep == "positive"
    assert step.body.tag == 1 and step.body.size == pytest.approx(200e-6)
    assert step.normal == [1.0, 0.0, 0.0]


def test_a_prepared_model_is_the_one_brep_the_engine_may_read() -> None:
    from clearfea_worker.prep import allow

    job = {
        "source_path": "/job/model.brep",
        "filename": "model.brep",
        "healing": importing.healing(1.0),
        "out_dir": "/job/out",
        "threads": 1,
        "operations": [],
    }
    with pytest.raises(allow.Refused):
        allow.check_geometry_job(job)
    allow.check_geometry_job(job, prepared=True)
    with pytest.raises(allow.Refused):
        allow.check_geometry_job({**job, "filename": "upload.brep"}, prepared=True)


# ---- through the engine -------------------------------------------------------------------------


@pytest.fixture(scope="module")
def folder(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return tmp_path_factory.mktemp("prepare")


@pytest.fixture(scope="module")
def steps(folder: Path) -> dict[str, Path]:
    return {name: _write(folder / f"{name}.step", build) for name, build in MODELS.items()}


@pytest.fixture(scope="module")
def prepared(folder: Path, steps: dict[str, Path]) -> dict[str, dict[str, Any]]:
    """Every case applied and previewed, and every model imported: name -> what it made."""

    def apply(name: str) -> tuple[str, dict[str, Any]]:
        model, data = CASES[name]
        out = folder / "applied" / name
        made = preparing.prepare_geometry(steps[model], out, None, data, preview=False)
        topology = json.loads((out / "topology.json").read_text())
        Topology.model_validate(topology)
        return name, {
            "result": preparing.document(made.result),
            "topology": topology,
            "files": {
                n: (out / n).read_bytes() for n in ("topology.json", "display.bin", "model.brep")
            },
        }

    def preview(name: str) -> tuple[str, dict[str, Any]]:
        model, data = CASES[name]
        made = preparing.prepare_geometry(
            steps[model], folder / "previewed" / name, None, data, preview=True
        )
        assert made.topology_path is None and made.model_path is None
        return f"preview:{name}", {"result": preparing.document(made.result)}

    def imported(model: str) -> tuple[str, dict[str, Any]]:
        out = folder / "imported" / model
        # As a geometry imported before M20.26 (ADR-253), whose file every recipe here is
        # applied to as filed: the import's own imprint has its tests in test_import_imprint.py.
        importing.import_geometry(steps[model], out, None, imprint=False)
        return f"import:{model}", {
            "topology": json.loads((out / "topology.json").read_text()),
            "files": {n: (out / n).read_bytes() for n in ("topology.json", "display.bin")},
        }

    jobs: list[Callable[[], tuple[str, dict[str, Any]]]] = [
        *(lambda n=n: apply(n) for n in CASES),
        *(lambda n=n: preview(n) for n in CASES),
        *(lambda m=m: imported(m) for m in MODELS),
    ]
    with ThreadPoolExecutor(4) as pool:
        return dict(pool.map(lambda job: job(), jobs))


def volumes(topology: dict[str, Any]) -> list[float]:
    return sorted(b["volume"] for b in topology["bodies"])


def counts(topology: dict[str, Any]) -> dict[str, int]:
    return {k: len(topology[k]) for k in ("bodies", "faces", "edges")}


def test_a_split_keeping_both_sides_gives_two_bodies_that_touch_at_the_cut(
    prepared: dict[str, dict[str, Any]],
) -> None:
    topology = prepared["split-both"]["topology"]
    assert volumes(topology) == pytest.approx(
        [50 * 100 * 10 * MM3, 150 * 100 * 10 * MM3], rel=1e-12
    )
    # Each side is a box of its own: six faces and twelve edges each, none shared.
    assert counts(topology) == {"bodies": 2, "faces": 12, "edges": 24}
    assert all(len(f["bodies"]) == 1 for f in topology["faces"])
    # The two cut faces touch over 100 x 10 mm: a candidate bond, as touching bodies have.
    (bond,) = topology["bonds"]
    assert bond["area"] == pytest.approx(100 * 10 * MM2, rel=1e-3)
    faces = {f["tag"]: f for f in topology["faces"]}
    for tag in bond["faces"]:
        assert faces[tag]["centroid"][0] == pytest.approx(50 * MM, abs=1e-12)


def test_a_split_keeping_one_side_keeps_the_side_the_normal_points_to(
    prepared: dict[str, dict[str, Any]],
) -> None:
    topology = prepared["split-positive"]["topology"]
    assert volumes(topology) == pytest.approx([150 * 100 * 10 * MM3], rel=1e-12)
    (body,) = topology["bodies"]
    assert body["fingerprint"]["centre"] == pytest.approx([125 * MM, 50 * MM, 5 * MM], abs=1e-12)
    (step,) = prepared["split-positive"]["result"]["steps"]
    assert step["volumeBefore"] == pytest.approx(200e-6, rel=1e-12)
    assert step["volumeAfter"] == pytest.approx(150e-6, rel=1e-12)


def test_a_suppressed_body_leaves_the_model(prepared: dict[str, dict[str, Any]]) -> None:
    topology = prepared["suppress"]["topology"]
    assert volumes(topology) == pytest.approx([50 * 20 * 20 * MM3], rel=1e-12)
    assert counts(topology) == {"bodies": 1, "faces": 6, "edges": 12}
    assert not topology.get("bonds")
    (step,) = prepared["suppress"]["result"]["steps"]
    assert step["removed"]["bodies"] == [2]
    assert len(step["removed"]["faces"]) == 6


def test_an_imprint_makes_the_shared_part_a_face_on_both_sides(
    prepared: dict[str, dict[str, Any]],
) -> None:
    topology = prepared["imprint"]["topology"]
    before = prepared["import:block-on-plate"]["topology"]
    assert counts(before)["faces"] == 12
    # The plate's top and the block's bottom are each split in two: the 40 x 40 mm they share
    # and the rest (100 x 100 - 1600 and 80 x 80 - 1600 mm^2).
    assert counts(topology)["bodies"] == 2 and counts(topology)["faces"] == 14
    areas = sorted(
        f["area"] for f in topology["faces"] if f["centroid"][2] == pytest.approx(20 * MM)
    )
    assert areas == pytest.approx(
        [40 * 40 * MM2, 40 * 40 * MM2, 80 * 80 * MM2 - 1600 * MM2, 100 * 100 * MM2 - 1600 * MM2],
        rel=1e-9,
    )
    assert all(len(f["bodies"]) == 1 for f in topology["faces"])
    (bond,) = topology["bonds"]
    assert bond["area"] == pytest.approx(40 * 40 * MM2, rel=1e-9)
    (step,) = prepared["imprint"]["result"]["steps"]
    assert step["interfaces"] == 1
    # The two faces that were split are what the step replaces; the bodies are as they were.
    assert len(step["removed"]["faces"]) == 2 and step["removed"]["bodies"] == []
    assert step["volumeAfter"] == pytest.approx(step["volumeBefore"], rel=1e-12)


@pytest.mark.parametrize("name", ["split-both", "split-positive", "suppress", "imprint", "nothing"])
def test_a_preview_counts_what_the_preparation_holds(
    prepared: dict[str, dict[str, Any]], name: str
) -> None:
    preview = prepared[f"preview:{name}"]["result"]
    applied = prepared[name]["result"]
    topology = prepared[name]["topology"]
    assert preview["preview"] is True and applied["preview"] is False
    for key in ("bodies", "faces", "edges"):
        assert preview[key] == applied[key] == len(topology[key])
    assert preview["steps"] == applied["steps"]
    assert preview["size"] == pytest.approx(applied["size"], rel=1e-12)
    assert "displayTriangles" not in preview and applied["displayTriangles"] > 0
    PrepareResult.model_validate(preview)
    for step in preview["steps"]:
        assert step["status"] == "applied"


def test_a_split_s_preview_counts_before_and_after(prepared: dict[str, dict[str, Any]]) -> None:
    (step,) = prepared["preview:split-both"]["result"]["steps"]
    assert step["before"] == {"bodies": 1, "faces": 6, "edges": 12}
    assert step["after"] == {"bodies": 2, "faces": 12, "edges": 24}
    # The plate is replaced by its two sides, and so are the four faces the plane crosses and
    # the four edges along x.
    assert step["removed"]["bodies"] == [1]
    assert len(step["removed"]["faces"]) == 4 and len(step["removed"]["edges"]) == 4


def test_the_same_recipe_on_the_same_geometry_gives_the_same_preparation_byte_for_byte(
    prepared: dict[str, dict[str, Any]], steps: dict[str, Path], tmp_path: Path, cold_children: None
) -> None:
    model, data = CASES["split-both"]
    preparing.prepare_geometry(steps[model], tmp_path, None, data, preview=False)
    for name, first in prepared["split-both"]["files"].items():
        assert first == (tmp_path / name).read_bytes(), name


def test_a_recipe_of_no_steps_gives_the_model_as_imported(
    prepared: dict[str, dict[str, Any]],
) -> None:
    made, imported = prepared["nothing"]["files"], prepared["import:two-blocks"]["files"]
    assert json.loads(made["topology.json"]) == json.loads(imported["topology.json"])
    assert made["display.bin"] == imported["display.bin"]


def test_the_sides_of_a_named_body_keep_its_name_numbered(folder: Path) -> None:
    """Body names come from the STEP file's products (ADR-058); the sides of a split are still
    that part, numbered as repeated part names are (ADR-215)."""
    step = named_plate(folder / "named.step")
    out = folder / "applied" / "named"
    importing.import_geometry(step, folder / "imported" / "named", None)
    imported = json.loads((folder / "imported" / "named" / "topology.json").read_text())
    assert [b.get("name") for b in imported["bodies"]] == ["Lid"]
    preparing.prepare_geometry(step, out, None, recipe(split()), preview=False)
    topology = json.loads((out / "topology.json").read_text())
    assert [b.get("name") for b in topology["bodies"]] == ["Lid", "Lid (2)"]


def test_declared_properties_are_not_compared_with_a_model_a_recipe_changed(folder: Path) -> None:
    step = named_plate(folder / "declared.step", validation=True)

    def row(name: str, data: dict[str, Any]) -> dict[str, Any]:
        out = folder / "applied" / name
        preparing.prepare_geometry(step, out, None, data, preview=False)
        topology = json.loads((out / "topology.json").read_text())
        return next(r for r in topology["check"]["checks"] if r["check"] == "validation_properties")

    kept = row("declared-kept", recipe())
    assert kept["status"] == "checked" and kept["count"] == 0
    changed = row("declared-split", recipe(split()))
    assert changed["status"] == "not_applicable" and "recipe" in changed["note"]


def test_the_check_report_is_the_prepared_model_s(prepared: dict[str, dict[str, Any]]) -> None:
    topology = prepared["split-both"]["topology"]
    rows = {row["check"]: row for row in topology["check"]["checks"]}
    assert topology["check"]["blocked"] is False
    assert rows["validation_properties"]["status"] == "not_applicable"
    assert [b["sweep"]["class"] for b in topology["bodies"]] == ["one_to_one", "one_to_one"]
    # The healing record is the heal step's: the plate as read and healed, before the split.
    assert topology["healing"]["before"] == topology["healing"]["after"]
    assert topology["healing"]["after"] == {"bodies": 1, "faces": 6, "edges": 12}


def test_a_target_that_is_not_there_fails_the_step_by_its_id(
    folder: Path, steps: dict[str, Path]
) -> None:
    lost = target(1, [100 * MM, 50 * MM, 6 * MM], 200 * 100 * 10 * MM3)
    data = recipe(split(body=lost), SUPPRESS_LUG)
    made = preparing.prepare_geometry(
        steps["plate"], folder / "lost-preview", None, data, preview=True
    )
    first, second = made.result.steps
    assert (first.status, second.status) == ("failed", "not_reached")
    assert "not found" in first.message
    with pytest.raises(preparing.PrepareFailure) as failure:
        preparing.prepare_geometry(steps["plate"], folder / "lost", None, data, preview=False)
    assert (failure.value.category, failure.value.cause) == ("user_fault", "step_failed")
    assert "split-1" in failure.value.message
    assert not (folder / "lost" / "topology.json").exists()


def test_a_plane_that_misses_the_body_fails_the_split(folder: Path, steps: dict[str, Path]) -> None:
    miss = {**split(), "point": [300 * MM, 0.0, 0.0]}
    made = preparing.prepare_geometry(
        steps["plate"], folder / "miss", None, recipe(miss), preview=True
    )
    (step,) = made.result.steps
    assert step.status == "failed" and "does not cut" in step.message


def test_suppressing_every_body_is_refused(folder: Path, steps: dict[str, Path]) -> None:
    base = target(1, [25 * MM, 10 * MM, 10 * MM], 50 * 20 * 20 * MM3)
    every = {"id": "all", "kind": "suppress_body", "bodies": [base, LUG]}
    made = preparing.prepare_geometry(
        steps["two-blocks"], folder / "every", None, recipe(every), preview=True
    )
    (step,) = made.result.steps
    assert step.status == "failed" and "at least one body" in step.message


def test_a_hand_over_that_does_not_describe_the_model_fails_the_job(
    folder: Path, steps: dict[str, Path], monkeypatch: pytest.MonkeyPatch
) -> None:
    """The record of the prepared model is changed between the child that made it and the
    engine's reading of it: one face's area by two parts in a billion (SPEC 3.6)."""
    real = preparing.run_engine

    def tampered(job_dir: Path, *args: Any, **kwargs: Any) -> dict[str, Any]:
        result = real(job_dir, *args, **kwargs)
        path = job_dir / preparing.APPLIED
        applied = json.loads(path.read_text())
        applied["rows"]["faces"][2]["area"] *= 1 + 2e-9
        path.write_text(json.dumps(applied))
        return result

    monkeypatch.setattr(preparing, "run_engine", tampered)
    with pytest.raises(importing.PlatformFault) as fault:
        preparing.prepare_geometry(
            steps["plate"], folder / "tampered", None, recipe(split()), preview=False
        )
    assert fault.value.cause == "handover_mismatch"
    assert "face 3: area" in fault.value.message
    assert not (folder / "tampered" / "topology.json").exists()


def test_a_refused_recipe_fails_the_job_before_anything_runs(
    folder: Path, steps: dict[str, Path]
) -> None:
    with pytest.raises(preparing.PrepareFailure) as failure:
        preparing.prepare_geometry(
            steps["plate"],
            folder / "refused",
            None,
            {"version": 2, "steps": [{"id": "s", "kind": "scale", "factor": 2.0}]},
            preview=True,
        )
    assert (failure.value.category, failure.value.cause) == ("platform_fault", "recipe_refused")
    assert not (folder / "refused" / "engine").exists()


def test_the_prepare_job_uploads_the_preparation_s_files(
    tmp_path: Path, steps: dict[str, Path]
) -> None:
    from clearfea_worker import jobs

    uploaded: dict[str, bytes] = {}

    class Files:
        workdir = tmp_path

        def download(self, name: str) -> Path:
            assert name == "model.step"
            return steps["plate"]

        def upload(self, name: str, path: Path) -> None:
            uploaded[name] = path.read_bytes()

        def offers(self, name: str, direction: str = "download") -> bool:
            return False

    class Job:
        params = {"confirmedUnit": None, "recipe": recipe(split()), "preview": False}

    context = JobContext()
    context.files = Files()  # type: ignore[assignment]
    result = jobs.HANDLERS["prepare"](Job(), context)  # type: ignore[arg-type]
    assert set(uploaded) == {"topology.json", "display.bin", "model.brep"}
    assert result["bodies"] == 2 and result["preview"] is False
    assert math.isclose(result["scaling"], 1.0)


@pytest.mark.parametrize("preview", [True, False])
def test_a_prepare_job_without_sources_leaves_mappings_out(
    tmp_path: Path, steps: dict[str, Path], preview: bool
) -> None:
    """The schema has no null for mappings, and the API fails a job whose result does not meet
    it (invalid_result): every preview failed so until M20.10c."""
    from clearfea_worker import jobs

    class Files:
        workdir = tmp_path

        def download(self, name: str) -> Path:
            return steps["plate"]

        def upload(self, name: str, path: Path) -> None:
            pass

        def offers(self, name: str, direction: str = "download") -> bool:
            return False

    class Job:
        params = {"confirmedUnit": None, "recipe": recipe(split()), "preview": preview}

    context = JobContext()
    context.files = Files()  # type: ignore[assignment]
    result = jobs.HANDLERS["prepare"](Job(), context)  # type: ignore[arg-type]
    assert "mappings" not in result and result["preview"] is preview
    assert result["steps"][0]["status"] == "applied"


def _nullable(schema: dict[str, Any]) -> bool:
    kinds = schema.get("type")
    if kinds == "null" or (isinstance(kinds, list) and "null" in kinds):
        return True
    return any(_nullable(choice) for choice in schema.get("oneOf", schema.get("anyOf", [])))


def test_every_prepare_result_holds_null_only_where_the_schema_allows_it(
    prepared: dict[str, dict[str, Any]],
) -> None:
    """The API fails a job whose result does not meet the schema (invalid_result), and the worker's
    model gives every optional field a null: an optional field the schema holds no null for must
    be left out of the job's result (mappings until M20.10c; a step's count of loose faces left
    out, which failed every recipe on M20.22's own verification run before it was left out)."""
    schema = json.loads(
        (Path(__file__).parents[2] / "packages/spec/schemas/prep-recipe.schema.json").read_text()
    )["$defs"]
    shapes = {"result": schema["PrepareResult"]["properties"]}
    shapes["step"] = schema["PrepStepOutcome"]["properties"]
    for name, made in prepared.items():
        if "result" not in made:
            continue
        result = made["result"]
        # The job sets mappings itself, or leaves them out (the test above).
        values = [("result", k, v) for k, v in result.items() if k != "mappings"]
        values += [("step", key, value) for step in result["steps"] for key, value in step.items()]
        for shape, key, value in values:
            assert key in shapes[shape], (name, key)
            if value is None:
                assert _nullable(shapes[shape][key]), (name, shape, key)


def test_bad_prepare_parameters_fail_as_the_platform_s(tmp_path: Path) -> None:
    from clearfea_worker import jobs

    class Job:
        params = {"confirmedUnit": None, "recipe": recipe(), "preview": "yes"}

    context = JobContext()
    with pytest.raises(JobFailure) as failure:
        jobs.HANDLERS["prepare"](Job(), context)  # type: ignore[arg-type]
    assert (failure.value.category, failure.value.cause) == ("platform_fault", "bad_params")


def test_the_first_preparation_s_recipe_gives_the_model_as_imported_with_its_healing(
    folder: Path, steps: dict[str, Path]
) -> None:
    """SPEC 3.8 rule 1: a geometry's first preparation is its import; its recipe (the import's
    healing options as one heal step) applied by a prepare job gives the same files."""
    options = HealingOptions(
        fix_degenerated=True,
        fix_small_edges=True,
        fix_small_faces=True,
        sew_faces=True,
        make_solids=True,
    )
    imported, made = folder / "imported" / "healed", folder / "applied" / "healed"
    # The first preparation of a geometry imported before M20.26; one whose import imprinted it
    # is held to the same rule in test_import_imprint.py.
    importing.import_geometry(
        steps["block-on-plate"], imported, None, options=options, imprint=False
    )
    data = first_recipe(options).model_dump(mode="json", by_alias=True)
    preparing.prepare_geometry(steps["block-on-plate"], made, None, data, preview=False)
    first = json.loads((imported / "topology.json").read_text())
    assert first["healing"]["options"]["sewFaces"] is True
    assert json.loads((made / "topology.json").read_text()) == first
    assert (made / "display.bin").read_bytes() == (imported / "display.bin").read_bytes()


def test_an_imprint_that_would_close_a_gap_fails_instead_of_moving_a_face(
    folder: Path, steps: dict[str, Path]
) -> None:
    """A tolerance larger than the gap between two bodies would move the block's face onto the
    plate: the step fails, and says why (ADR-221). Since M20.54 (ADR-300) the step finds the gap
    where the import does, by where the face the cut would share lies against the bodies as read,
    not by the change of a body's volume, which the kernel's round-off on a curved body exceeds."""
    made = preparing.prepare_geometry(
        steps["block-over-gap"], folder / "gap", None, recipe(IMPRINT), preview=True
    )
    (step,) = made.result.steps
    assert step.status == "failed" and "gap" in step.message and "move their faces" in step.message
    narrow = {**IMPRINT, "tolerance": 0.01 * MM}
    made = preparing.prepare_geometry(
        steps["block-over-gap"], folder / "gap-narrow", None, recipe(narrow), preview=True
    )
    (step,) = made.result.steps
    assert step.status == "applied" and step.interfaces == 0
    huge = {**IMPRINT, "tolerance": 1e3}
    made = preparing.prepare_geometry(
        steps["block-on-plate"], folder / "huge", None, recipe(huge), preview=True
    )
    (step,) = made.result.steps
    assert step.status == "failed" and "too large" in step.message


def test_a_body_suppressed_between_two_takes_away_its_own_faces_and_edges(
    folder: Path, steps: dict[str, Path]
) -> None:
    """The middle block's faces and edges where it touches its neighbours coincide with theirs;
    the preview names the middle block's own."""
    importing.import_geometry(steps["three-blocks"], folder / "imported" / "three", None)
    topology = json.loads((folder / "imported" / "three" / "topology.json").read_text())
    middle = next(
        b["tag"]
        for b in topology["bodies"]
        if b["fingerprint"]["centre"][0] == pytest.approx(45 * MM, abs=1e-9)
    )
    own_faces = sorted(f["tag"] for f in topology["faces"] if f["bodies"] == [middle])
    of_face = {f["tag"]: f["bodies"] for f in topology["faces"]}
    own_edges = sorted(
        e["tag"] for e in topology["edges"] if all(of_face[f] == [middle] for f in e["faces"])
    )
    assert len(own_faces) == 6 and len(own_edges) == 12
    gone = {
        "id": "suppress-middle",
        "kind": "suppress_body",
        "bodies": [target(middle, [45 * MM, 10 * MM, 10 * MM], 30 * 20 * 20 * MM3)],
    }
    made = preparing.prepare_geometry(
        steps["three-blocks"], folder / "three", None, recipe(gone), preview=True
    )
    (step,) = made.result.steps
    assert step.removed.bodies == [middle]
    assert step.removed.faces == own_faces
    assert step.removed.edges == own_edges
