# SPDX-License-Identifier: AGPL-3.0-or-later
"""Defeature, merge faces and collapse edges (SPEC 3.3, 3.8 rules 2 to 4, 19.5 "Preparations";
M20.10i, ADR-294).

Three recipe steps run through the engine's kernel in the prepare job: Defeature removes holes,
fillets and chamfers up to a size, or the faces listed, each feature on its own and kept only
where its body is still one closed, valid solid; Merge faces and Collapse edges are the kernel's
virtual topology, which takes strip faces narrower than a width and edges shorter than a length
out of the model, with the deviation that leaves stated.

The corpus's own parts, whose truths were worked in closed form when they were written
(`verification/corpus/generate_corpus.py`): G02, a 60 x 40 x 20 mm block with a 1 mm through hole,
a 1 mm blind hole 5 mm deep, a 12 mm hole, two 0.5 mm fillets and a 0.4 mm chamfer, whose
volume grows by each feature's volume when it goes; G03, a block with three strip faces 2, 2 and
4 micron wide, which the mesh fails on as imported. Each step is applied and previewed; the
preview's counts are the result's.
"""

import json
import math
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.prep import importing, meshing, preparing
from clearfea_worker.prep.recipe import RecipeRefused, check_available, read_recipe
from clearfea_worker.spec.geometry_schema import Topology

from .test_prepare import MM, MM3, _write, recipe, target, two_blocks

CORPUS = Path(__file__).resolve().parents[2] / "verification" / "corpus"
G02 = CORPUS / "G" / "G02_block_defeature_fixture.step"
G03 = CORPUS / "G" / "G03_block_strip_faces.step"


def truth(part: str) -> dict[str, Any]:
    manifest = json.loads((CORPUS / "manifest.json").read_text())
    (entry,) = [g for g in manifest["geometries"] if g["id"] == part]
    return dict(entry["truth"])


def feature(kind: str, size: float, **extra: Any) -> dict[str, Any]:
    return {
        "id": f"defeature-{kind}",
        "kind": "defeature",
        "feature": kind,
        "maxSize": size,
        "bodies": [],
        "faces": [],
        **extra,
    }


HOLES = feature("holes", 2 * MM)
FILLETS = feature("fillets", 1 * MM)
CHAMFERS = feature("chamfers", 1 * MM)


def merge(width: float) -> dict[str, Any]:
    return {"id": "merge-faces-1", "kind": "merge_faces", "maxWidth": width}


def collapse(length: float) -> dict[str, Any]:
    return {"id": "collapse-edges-1", "kind": "collapse_edges", "maxLength": length}


def face_target(topology: dict[str, Any], centre_mm: list[float]) -> dict[str, Any]:
    """The face of ``topology`` whose centre is at ``centre_mm``, as a step names it."""
    face = min(
        topology["faces"],
        key=lambda f: math.dist(f["centroid"], [c * MM for c in centre_mm]),
    )
    fp = face["fingerprint"]
    return target(face["tag"], fp["centre"], fp["size"], fp["type"])


# ---- the recipe's own rules (no engine) ---------------------------------------------------------


def refused(data: Any) -> str:
    with pytest.raises(RecipeRefused) as error:
        read_recipe(data)
    return error.value.message


def test_the_three_steps_are_read_and_available() -> None:
    picked = feature("faces", None, faces=[target(3, [0.0, 0.0, 0.0], 1e-6, "Plane")])
    read = read_recipe(recipe(HOLES, picked, merge(5e-6), collapse(5e-6)))
    assert [s.kind for s in read.steps] == [
        "defeature",
        "defeature",
        "merge_faces",
        "collapse_edges",
    ]
    check_available(read)


def test_a_defeature_s_fields_must_fit_its_feature() -> None:
    no_size = refused(recipe(feature("holes", None)))
    assert "Step 1 (defeature)" in no_size and "maxSize" in no_size and "diameter" in no_size
    assert "radius" in refused(recipe(feature("fillets", None)))
    no_faces = refused(recipe(feature("faces", None)))
    assert "lists the faces it removes" in no_faces
    face = target(3, [0.0, 0.0, 0.0], 1e-6, "Plane")
    assert "maxSize" in refused(recipe(feature("faces", 1 * MM, faces=[face])))
    body = target(1, [0.0, 0.0, 0.0], 1e-6)
    assert "bodies" in refused(recipe(feature("faces", None, faces=[face], bodies=[body])))


def test_a_width_or_a_length_must_be_given_and_positive() -> None:
    assert "maxWidth" in refused(recipe({"id": "m", "kind": "merge_faces"}))
    assert "maxWidth" in refused(recipe(merge(0.0)))
    assert "maxLength" in refused(recipe({"id": "c", "kind": "collapse_edges"}))
    assert "maxLength" in refused(recipe(collapse(-1.0)))
    # The kinds of before, which named their faces and edges, are no longer read.
    assert "'groups'" in refused(recipe({**merge(5e-6), "groups": []}))
    assert "'edges'" in refused(recipe({**collapse(5e-6), "edges": []}))


# ---- through the engine -------------------------------------------------------------------------


def holed(o: Any) -> None:
    # A 40 x 20 x 10 mm block with a 4 mm hole through it at (30, 10).
    block = o.addBox(0, 0, 0, 40, 20, 10)
    hole = o.addCylinder(30, 10, -1, 0, 0, 12, 2)
    o.cut([(3, block)], [(3, hole)])


def pinned(o: Any) -> None:
    # A 60 x 40 x 10 mm plate with an 8 mm hole, and a pin of that diameter through it.
    plate = o.addBox(0, 0, 0, 60, 40, 10)
    hole = o.addCylinder(30, 20, -1, 0, 0, 12, 4)
    o.cut([(3, plate)], [(3, hole)])
    o.addCylinder(30, 20, -10, 0, 0, 30, 4)


def flanged(o: Any) -> None:
    # A 40 x 40 x 10 mm flange with a 20 mm bore at its centre and a 4 mm bolt hole beside it, and
    # apart from it the 40 x 20 x 10 mm block with its 4 mm hole (M20.53): holes up to 25 mm take
    # the bore with the bolt holes, the flange's volume up by a quarter, the block's by 1.6 %.
    flange = o.addBox(0, 0, 0, 40, 40, 10)
    bore = o.addCylinder(20, 20, -1, 0, 0, 12, 10)
    bolt = o.addCylinder(5, 5, -1, 0, 0, 12, 2)
    o.cut([(3, flange)], [(3, bore), (3, bolt)])
    block = o.addBox(60, 0, 0, 40, 20, 10)
    hole = o.addCylinder(90, 10, -1, 0, 0, 12, 2)
    o.cut([(3, block)], [(3, hole)])


def stepped(o: Any) -> None:
    # A 100 x 50 x 50 mm block and a 100 x 10 x 49.88 mm one beside it: a strip face 0.12 mm wide
    # and 100 mm long between their tops, 0.095 % of the model's size.
    o.addBox(0, 0, 0, 100, 50, 50)
    o.addBox(0, 50, 0, 100, 10, 49.88)
    o.fuse([(3, 1)], [(3, 2)])


#: The height of a drill's tip over its radius: the point of a common drill is 118 degrees wide.
TIP = 1 / math.tan(math.radians(59))


def drilled(o: Any) -> None:
    # A 60 x 40 x 30 mm block with six blind holes from its top, 12 mm deep to the shoulder
    # (M24.41): 10 mm with a drill's tip; 6 mm with a tip and a 90 degree countersink of 12 mm; 8 mm
    # with a ball end; 5 mm with a flat bottom; 10 mm with a tip, in two halves as some CAD systems
    # write a round wall; and a dimple, an 8 mm ball end 2 mm down.
    def hole(x: float, y: float, r: float, parts: int = 1) -> list[tuple[int, int]]:
        turn = 2 * math.pi / parts
        tools = []
        for i in range(parts):
            wall = (3, o.addCylinder(x, y, 18, 0, 0, 13, r, angle=turn))
            tip = (3, o.addCone(x, y, 18, 0, 0, -r * TIP, r, 0, angle=turn))
            o.rotate([wall, tip], x, y, 0, 0, 0, 1, i * turn)
            tools += [wall, tip]
        return tools

    block = o.addBox(0, 0, 0, 60, 40, 30)
    tools = hole(12, 12, 5) + hole(30, 12, 3) + hole(48, 28, 5, parts=2)
    tools += [(3, o.addCone(30, 12, 27, 0, 0, 3, 3, 6))]
    tools += [(3, o.addCylinder(48, 12, 18, 0, 0, 13, 4)), (3, o.addSphere(48, 12, 18, 4))]
    tools += [(3, o.addCylinder(12, 28, 18, 0, 0, 13, 2.5))]
    tools += [(3, o.addCylinder(30, 28, 28, 0, 0, 3, 4)), (3, o.addSphere(30, 28, 28, 4))]
    o.cut([(3, block)], tools)


def engraved(o: Any) -> None:
    # A 40 x 20 x 10 mm block with a 12 x 8 mm pocket 2 mm deep in its top.
    block = o.addBox(0, 0, 0, 40, 20, 10)
    o.cut([(3, block)], [(3, o.addBox(10, 6, 8, 12, 8, 3))])


def chamber(o: Any) -> None:
    # A 40 x 40 x 80 mm block with a 5 mm hole 50 mm deep that opens into a ball of 17 mm.
    block = o.addBox(0, 0, 0, 40, 40, 80)
    neck = (3, o.addCylinder(20, 20, 30, 0, 0, 51, 2.5))
    o.cut([(3, block)], [neck, (3, o.addSphere(20, 20, 25, 8.5))])


def pockets(o: Any) -> None:
    # A 60 x 20 x 10 mm plate with three 10 x 10 mm pockets 3 mm deep in its top: 21 faces, of
    # which the four sides and the bottom are the plate's own outside.
    plate = o.addBox(0, 0, 0, 60, 20, 10)
    o.cut([(3, plate)], [(3, o.addBox(x, 5, 7, 10, 10, 4)) for x in (5, 25, 45)])


def split_at(body: dict[str, Any], x: float = 20 * MM) -> dict[str, Any]:
    return {
        "id": "split-1",
        "kind": "split",
        "body": body,
        "point": [x, 0.0, 0.0],
        "normal": [1.0, 0.0, 0.0],
        "keep": "both",
    }


@pytest.fixture(scope="module")
def folder(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return tmp_path_factory.mktemp("defeature")


@pytest.fixture(scope="module")
def imported(folder: Path) -> dict[str, Any]:
    """The import's topology of each model: name -> (STEP file, topology)."""
    files = {
        "g02": G02,
        "g03": G03,
        "holed": _write(folder / "holed.step", holed),
        "two-blocks": _write(folder / "two-blocks.step", two_blocks),
        "pinned": _write(folder / "pinned.step", pinned),
        "stepped": _write(folder / "stepped.step", stepped),
        "flanged": _write(folder / "flanged.step", flanged),
        "drilled": _write(folder / "drilled.step", drilled),
        "engraved": _write(folder / "engraved.step", engraved),
        "chamber": _write(folder / "chamber.step", chamber),
        "pockets": _write(folder / "pockets.step", pockets),
    }
    found: dict[str, Any] = {}
    for name, step in files.items():
        importing.import_geometry(step, folder / "import" / name, None)
        topology = json.loads((folder / "import" / name / "topology.json").read_text())
        found[name] = (step, topology)
    return found


def cases(imported: dict[str, Any]) -> dict[str, tuple[str, list[dict[str, Any]], bool]]:
    """name -> (model, steps, preview)."""
    g02 = imported["g02"][1]
    blind = [face_target(g02, [10, 30, 17.5]), face_target(g02, [10, 30, 15])]
    through = face_target(g02, [10, 10, 10])
    lug = target(2, [65 * MM, 10 * MM, 10 * MM], 30 * 20 * 20 * MM3)
    base = target(1, [25 * MM, 10 * MM, 10 * MM], 50 * 20 * 20 * MM3)
    shared = {"id": "share-1", "kind": "share_topology", "groups": [[base, lug]]}
    end = face_target(imported["two-blocks"][1], [80, 10, 10])
    holed_body = imported["holed"][1]["bodies"][0]["fingerprint"]
    as_holed = target(1, holed_body["centre"], holed_body["size"])
    filled = target(1, [20 * MM, 10 * MM, 5 * MM], 40 * 20 * 10 * MM3)
    hole = feature("holes", 5 * MM)
    sides = [[10, 10, 9], [22, 10, 9], [16, 6, 9], [16, 14, 9]]
    walls = [face_target(imported["engraved"][1], centre) for centre in sides]
    floor = face_target(imported["engraved"][1], [16, 10, 8])
    wall = face_target(imported["drilled"][1], [12, 28, 24])
    side = face_target(imported["pockets"][1], [30, 0, 5])
    return {
        "holes": ("g02", [HOLES], False),
        "preview:holes": ("g02", [HOLES], True),
        "all": ("g02", [HOLES, FILLETS, CHAMFERS], False),
        "picked": ("g02", [feature("faces", None, faces=blind)], False),
        "kept": ("g02", [feature("holes", 2 * MM, faces=[through])], True),
        "none-found": ("g02", [feature("fillets", 0.1 * MM)], True),
        "merge": ("g03", [merge(5e-6)], False),
        "preview:merge": ("g03", [merge(5e-6)], True),
        "collapse": ("g03", [collapse(5e-6)], False),
        "too-wide": ("g03", [merge(1 * MM)], True),
        "no-strip": ("holed", [merge(10e-6)], True),
        "shared": ("two-blocks", [shared, feature("faces", None, faces=[end])], True),
        "holed": ("holed", [hole], False),
        "split-defeature": ("holed", [split_at(as_holed), hole], False),
        "defeature-split": ("holed", [hole, split_at(filled)], False),
        "pinned": ("pinned", [feature("holes", 10 * MM)], True),
        "under-limit": ("stepped", [merge(0.125 * MM)], False),
        "flanged": ("flanged", [feature("holes", 25 * MM)], True),
        "drilled": ("drilled", [feature("holes", 12 * MM)], False),
        "preview:drilled": ("drilled", [feature("holes", 12 * MM)], True),
        "pocket": ("engraved", [feature("faces", None, faces=[*walls, floor])], True),
        "no-floor": ("engraved", [feature("faces", None, faces=walls)], True),
        "two-walls": ("engraved", [feature("faces", None, faces=walls[:2])], True),
        "no-bottom": ("drilled", [feature("faces", None, faces=[wall])], True),
        "all-listed": ("g02", [feature("holes", 2 * MM, faces=[through, blind[0]])], True),
        "no-hole": ("engraved", [hole], True),
        "neck": ("chamber", [feature("holes", 5 * MM)], True),
        "neck-and-ball": ("chamber", [feature("holes", 17.001 * MM)], True),
        "outside": ("pockets", [feature("faces", None, faces=[side])], True),
    }


@pytest.fixture(scope="module")
def prepared(folder: Path, imported: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Every case applied or previewed: name -> its steps' outcomes, and an applied case's
    topology and model."""

    def run(name: str, model: str, steps: list[dict[str, Any]], preview: bool) -> tuple:
        out = folder / "prepared" / name
        made = preparing.prepare_geometry(
            imported[model][0], out, None, recipe(*steps), preview=preview
        )
        found: dict[str, Any] = {"steps": preparing.document(made.result)["steps"]}
        if not preview:
            found["topology"] = json.loads((out / "topology.json").read_text())
            found["model"] = out / "model.brep"
        return name, found

    with ThreadPoolExecutor(4) as pool:
        return dict(pool.map(lambda c: run(c[0], *c[1]), cases(imported).items()))


def outcome(prepared: dict[str, dict[str, Any]], name: str, step: int = 0) -> dict[str, Any]:
    return dict(prepared[name]["steps"][step])


def test_holes_up_to_the_size_go_and_the_volume_grows_by_theirs(
    prepared: dict[str, dict[str, Any]],
) -> None:
    holes = outcome(prepared, "holes")
    assert holes["status"] == "applied" and holes["message"] == ""
    # The 1 mm through and blind holes; the 12 mm hole is larger than the size and stays.
    assert holes["removedFeatures"] == 2 and holes["keptFeatures"] == 0
    assert sorted((f["kind"], f["size"], len(f["faces"])) for f in holes["features"]) == [
        ("hole", pytest.approx(1 * MM, rel=1e-9), 1),
        ("hole", pytest.approx(1 * MM, rel=1e-9), 2),
    ]
    volumes = {f["name"]: f["volume"] * MM3 for f in truth("G02")["defeature"]["features"]}
    grown = holes["volumeAfter"] - holes["volumeBefore"]
    assert grown == pytest.approx(volumes["hole_through"] + volumes["hole_blind"], rel=1e-6)
    assert holes["volumeBefore"] == pytest.approx(truth("G02")["volume"] * MM3, rel=1e-9)
    # Each hole takes its wall (and the blind hole its bottom) away; the faces it was cut from
    # stay faces of the body, filled in. The kernel also makes one face of two that lie in one
    # plane and meet (the letter L's two walls at y = 31 mm): the shape is the same, its faces
    # fewer.
    assert sum(len(f["faces"]) for f in holes["features"]) == 3
    assert holes["before"]["faces"] - holes["after"]["faces"] == 4
    assert holes["before"]["bodies"] == holes["after"]["bodies"] == 1


def test_a_preview_counts_what_the_step_does(prepared: dict[str, dict[str, Any]]) -> None:
    for name in ("holes", "merge"):
        applied, previewed = outcome(prepared, name), outcome(prepared, f"preview:{name}")
        assert previewed == applied
        assert len(prepared[name]["topology"]["faces"]) == applied["after"]["faces"]


def test_fillets_and_chamfers_go_in_turn_each_with_its_volume(
    prepared: dict[str, dict[str, Any]],
) -> None:
    holes, fillets, chamfers = (outcome(prepared, "all", i) for i in range(3))
    volumes = {f["name"]: f["volume"] * MM3 for f in truth("G02")["defeature"]["features"]}
    assert [f["kind"] for f in fillets["features"]] == ["fillet", "fillet"]
    assert all(f["size"] == pytest.approx(0.5 * MM, rel=1e-9) for f in fillets["features"])
    assert fillets["volumeAfter"] - fillets["volumeBefore"] == pytest.approx(
        volumes["fillet_y0"] + volumes["fillet_y40"], rel=1e-6
    )
    [chamfer] = chamfers["features"]
    assert chamfer["kind"] == "chamfer"
    assert chamfer["size"] == pytest.approx(0.4 * math.sqrt(2) * MM, rel=1e-9)
    assert chamfers["volumeAfter"] - chamfers["volumeBefore"] == pytest.approx(
        volumes["chamfer"], rel=1e-6
    )
    # Every step starts from the model the one before it left.
    assert fillets["volumeBefore"] == holes["volumeAfter"]
    assert chamfers["before"] == fillets["after"]
    # The block keeps its 12 mm hole and its engraved letters: the text is not a feature asked.
    text = sum(f["volume"] for f in truth("G02")["defeature"]["features"] if f["kind"] == "text")
    after = truth("G02")["defeature"]["after"]["volume"] - text
    assert chamfers["volumeAfter"] == pytest.approx(after * MM3, rel=1e-6)


def test_a_defeatured_model_names_its_entities_as_gmsh_reads_them(
    prepared: dict[str, dict[str, Any]],
) -> None:
    # The kernel leaves the lines it extended as trimmed pieces of lines; the step gives them the
    # lines themselves, so they are read as lines (and matched with what they were).
    topology = prepared["all"]["topology"]
    assert {e["fingerprint"]["type"] for e in topology["edges"]} <= {"Line", "Circle"}
    assert {f["gmshType"] for f in topology["faces"]} <= {"Plane", "Cylinder"}


def test_faces_listed_go_as_one_feature(prepared: dict[str, dict[str, Any]]) -> None:
    picked = outcome(prepared, "picked")
    [gone] = picked["features"]
    assert gone["kind"] == "faces" and gone["status"] == "removed" and len(gone["faces"]) == 2
    volumes = {f["name"]: f["volume"] * MM3 for f in truth("G02")["defeature"]["features"]}
    grown = picked["volumeAfter"] - picked["volumeBefore"]
    assert grown == pytest.approx(volumes["hole_blind"], rel=1e-6)


def test_a_face_listed_with_a_size_keeps_its_feature_and_says_so(
    prepared: dict[str, dict[str, Any]],
) -> None:
    kept = outcome(prepared, "kept")
    assert kept["status"] == "applied"
    assert kept["removedFeatures"] == 1 and kept["keptFeatures"] == 1
    first, second = kept["features"]
    # Those kept come first, with the reason.
    assert first["status"] == "kept" and "listed to keep" in first["reason"]
    assert second["status"] == "removed" and len(second["faces"]) == 2


def test_nothing_of_the_size_asked_is_a_failed_step_with_the_reason(
    prepared: dict[str, dict[str, Any]],
) -> None:
    none = outcome(prepared, "none-found")
    assert none["status"] == "failed"
    assert "No fillet of that size or smaller was found" in none["message"]
    assert "a round of one radius runs tangent" in none["message"]


def test_faces_shared_with_another_body_are_not_defeatured(
    prepared: dict[str, dict[str, Any]],
) -> None:
    share, picked = prepared["shared"]["steps"]
    assert share["status"] == "applied"
    assert picked["status"] == "failed"
    assert "shares a face with body" in picked["message"]


def test_strip_faces_narrower_than_the_width_are_merged_with_the_deviation_stated(
    prepared: dict[str, dict[str, Any]], imported: dict[str, Any]
) -> None:
    merged = outcome(prepared, "merge")
    assert merged["status"] == "applied"
    widths = sorted(f["size"] for f in merged["features"])
    assert widths == pytest.approx([2e-6, 2e-6, 4e-6], rel=1e-3)
    assert {f["kind"] for f in merged["features"]} == {"strip"}
    assert merged["removedFeatures"] == 3 and merged["keptFeatures"] == 0
    # The truth's count after virtual topology: 8 faces and 18 edges, and the faces taken out are
    # the three strips the import's check lists as small or sliver faces.
    assert truth("G03")["topology"]["faces"] == merged["before"]["faces"] == 11
    assert merged["after"]["faces"] == 8 and merged["after"]["edges"] == 18
    strips = sorted(t for f in merged["features"] for t in f["faces"])
    listed = imported["g03"][1]["smallFeatures"]
    assert strips == sorted(f["tag"] for f in listed if f["kind"] != "short_edge")
    # The deviation is the widest strip's, and the volume changes by far less than it.
    assert merged["deviation"] == pytest.approx(4e-6, rel=1e-3)
    change = abs(merged["volumeAfter"] - merged["volumeBefore"]) / merged["volumeBefore"]
    assert change < 1e-4


def test_short_edges_are_collapsed_where_the_faces_allow_it(
    prepared: dict[str, dict[str, Any]],
) -> None:
    collapsed = outcome(prepared, "collapse")
    assert collapsed["status"] == "applied"
    # Six edges of 2 to 4 micron, two on each strip: one of each pair goes, and the other stays,
    # as the strip would be left with fewer than three edges.
    assert collapsed["removedFeatures"] == 3 and collapsed["keptFeatures"] == 3
    kept = [f for f in collapsed["features"] if f["status"] == "kept"]
    assert all("fewer than three edges" in f["reason"] for f in kept)
    assert collapsed["after"]["edges"] == collapsed["before"]["edges"] - 3
    assert collapsed["deviation"] == pytest.approx(4e-6, rel=1e-3)


def test_a_width_or_length_near_the_model_s_size_is_refused_for_defeature(
    prepared: dict[str, dict[str, Any]],
) -> None:
    wide = outcome(prepared, "too-wide")
    assert wide["status"] == "failed"
    assert "under 0.1%" in wide["message"] and "Defeature" in wide["message"]
    none = outcome(prepared, "no-strip")
    assert none["status"] == "failed" and "nothing to merge" in none["message"]


def test_the_merged_model_meshes_where_the_strips_spoilt_it(
    prepared: dict[str, dict[str, Any]], tmp_path: Path
) -> None:
    topology = Topology.model_validate(prepared["merge"]["topology"])
    output = meshing.mesh_preparation(
        prepared["merge"]["model"],
        topology,
        tmp_path / "mesh",
        prepared=True,
        scaling=1.0,
        size=3 * MM,
        unit="mm",
        order=2,
        on_event=lambda event: None,
    )
    quality = output.result.quality
    assert quality.gate.verdict != "fail"
    assert all(abs(b.volume_error or 0.0) < 1e-3 for b in quality.bodies)


# ---- the second read's cases ---------------------------------------------------------------------


def test_one_model_made_by_steps_in_another_order_is_matched_whole(
    prepared: dict[str, dict[str, Any]],
) -> None:
    # A split before the defeature or after it makes the same model, but the records of the two
    # are of different models between their steps: an entity followed back through one's records
    # is looked for again as it stands when the other's do not take it there.
    from clearfea_worker.prep.remapping import map_preparations

    first, second = (prepared[n]["topology"] for n in ("split-defeature", "defeature-split"))
    only = prepared["holed"]["topology"]
    for old, new in ((first, second), (second, first), (only, first), (only, second)):
        mapping = map_preparations(old, new, "p")
        assert {r["status"] for k in ("bodies", "faces", "edges") for r in mapping[k]} == {
            "matched"
        }


def test_a_hole_filled_round_a_pin_is_refused(prepared: dict[str, dict[str, Any]]) -> None:
    pinned = outcome(prepared, "pinned")
    assert pinned["status"] == "failed"
    assert "would make body 1 overlap body 2" in pinned["message"]


def test_virtual_topology_s_limit_is_the_mesh_check_s() -> None:
    from clearfea_worker.prep import apply, mesh_finish

    assert apply.VIRTUAL_LIMIT <= mesh_finish.BOX_TOLERANCE


def test_a_strip_just_under_the_limit_is_merged_and_meshed(
    prepared: dict[str, dict[str, Any]], tmp_path: Path
) -> None:
    merged = outcome(prepared, "under-limit")
    assert merged["status"] == "applied" and merged["removedFeatures"] == 1
    assert merged["deviation"] == pytest.approx(0.12 * MM, rel=1e-3)
    topology = Topology.model_validate(prepared["under-limit"]["topology"])
    output = meshing.mesh_preparation(
        prepared["under-limit"]["model"],
        topology,
        tmp_path / "mesh",
        prepared=True,
        scaling=1.0,
        size=5 * MM,
        unit="mm",
        order=2,
        on_event=lambda event: None,
    )
    assert output.result.quality.gate.verdict != "fail"


def test_a_trimmed_surface_given_its_basis_keeps_its_edges_curves() -> None:
    # The kernel's defeaturing can leave a face on a trimmed surface; an edge's curve on a face is
    # kept against the surface itself, so the swap must give each one to the basis too, a seam's
    # two and a pole's included, or the face is no longer valid.
    from OCP.BRep import BRep_Tool
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeFace
    from OCP.BRepCheck import BRepCheck_Analyzer
    from OCP.BRepGProp import BRepGProp
    from OCP.Geom import (
        Geom_CylindricalSurface,
        Geom_RectangularTrimmedSurface,
        Geom_SphericalSurface,
    )
    from OCP.gp import gp_Ax3
    from OCP.GProp import GProp_GProps
    from OCP.TopAbs import TopAbs_FORWARD, TopAbs_REVERSED

    from clearfea_worker.prep.apply import _untrimmed
    from mesh0_mesher.geometry_kernel import _ocp as K
    from mesh0_mesher.geometry_kernel import shapes

    def area(face: Any) -> float:
        props = GProp_GProps()
        BRepGProp.SurfaceProperties_s(face, props)
        return float(props.Mass())

    for surface, box in (
        (Geom_CylindricalSurface(gp_Ax3(), 0.01), (0.0, 1.0, 0.0, 0.05)),
        (Geom_CylindricalSurface(gp_Ax3(), 0.01), (0.0, 2 * math.pi, 0.0, 0.05)),
        (Geom_SphericalSurface(gp_Ax3(), 0.01), (0.0, 2 * math.pi, 0.5, math.pi / 2)),
    ):
        # As a pin's wall lies, and turned over, as a hole's does (M24.41): a whole turn's seam kept
        # its two sides only on the first, and a hole's wall came out inside out, its area negative.
        for side in (TopAbs_FORWARD, TopAbs_REVERSED):
            trimmed = Geom_RectangularTrimmedSurface(surface, *box)
            made = BRepBuilderAPI_MakeFace(trimmed, 1e-7).Face()
            face = K.as_face(made.Oriented(side))
            before = area(face)
            assert before > 0
            assert _untrimmed(face) >= 1
            kind = BRep_Tool.Surface_s(face).DynamicType().Name()
            assert kind != "Geom_RectangularTrimmedSurface"
            for edge in shapes.subshapes(face, "edge"):
                assert BRep_Tool.CurveOnSurface_s(K.as_edge(edge), face, 0.0, 0.0) is not None
            assert BRepCheck_Analyzer(face).IsValid()
            assert area(face) == pytest.approx(before, rel=1e-12)


def test_a_defeature_states_each_body_s_volume_and_each_feature_s_part_of_it(
    prepared: dict[str, dict[str, Any]], imported: dict[str, Any]
) -> None:
    # M20.53 (ADR-298): the preview says by how much each body changes, so that a flange's bore
    # taken with its bolt holes is marked before it is applied. Closed form: the flange is
    # 40 x 40 x 10 mm less a 20 mm and a 4 mm hole, the block 40 x 20 x 10 mm less a 4 mm hole.
    step = outcome(prepared, "flanged")
    assert step["status"] == "applied" and step["removedFeatures"] == 3

    def hole(diameter: float) -> float:
        return math.pi * (diameter / 2) ** 2 * 10 * MM3

    flange, block = 40 * 40 * 10 * MM3, 40 * 20 * 10 * MM3
    flange_before, block_before = flange - hole(20) - hole(4), block - hole(4)
    tags = {round(b["volume"] / MM3): b["tag"] for b in imported["flanged"][1]["bodies"]}
    flange_tag, block_tag = tags[round(flange_before / MM3)], tags[round(block_before / MM3)]
    volumes = {b["body"]: b for b in step["bodyVolumes"]}
    assert set(volumes) == {flange_tag, block_tag}
    assert volumes[flange_tag]["volumeBefore"] == pytest.approx(flange_before, rel=1e-9)
    assert volumes[flange_tag]["volumeAfter"] == pytest.approx(flange, rel=1e-9)
    assert volumes[block_tag]["volumeBefore"] == pytest.approx(block_before, rel=1e-9)
    assert volumes[block_tag]["volumeAfter"] == pytest.approx(block, rel=1e-9)
    # The bodies' volumes are the model's.
    assert sum(b["volumeBefore"] for b in volumes.values()) == pytest.approx(
        step["volumeBefore"], rel=1e-9
    )
    assert sum(b["volumeAfter"] for b in volumes.values()) == pytest.approx(
        step["volumeAfter"], rel=1e-9
    )
    # Each feature names its body and what removing it changed that body by, and a body's
    # features add up to its change.
    by_size = {(f["body"], round(f["size"] / MM)): f["volumeChange"] for f in step["features"]}
    assert by_size == {
        (flange_tag, 20): pytest.approx(hole(20), rel=1e-6),
        (flange_tag, 4): pytest.approx(hole(4), rel=1e-6),
        (block_tag, 4): pytest.approx(hole(4), rel=1e-6),
    }
    for tag, body in volumes.items():
        changes = [f["volumeChange"] for f in step["features"] if f["body"] == tag]
        assert sum(changes) == pytest.approx(body["volumeAfter"] - body["volumeBefore"], rel=1e-9)
    # The bore alone changes the flange by about a quarter: the web marks it (over 5 %); the bolt
    # hole and the block's hole stay well under.
    assert hole(20) / volumes[flange_tag]["volumeBefore"] == pytest.approx(0.2467, abs=1e-4)
    assert hole(4) / volumes[block_tag]["volumeBefore"] < 0.02


def test_only_a_defeature_measures_its_bodies(prepared: dict[str, dict[str, Any]]) -> None:
    # Merge faces changes no volume; it names no body and no change, and neither does a step of a
    # feature kept: a kept feature changed nothing.
    merged = outcome(prepared, "merge")
    assert "bodyVolumes" not in merged
    assert all("body" not in f and "volumeChange" not in f for f in merged["features"])
    kept = outcome(prepared, "kept")
    [first, second] = kept["features"]
    assert first["status"] == "kept" and first["volumeChange"] == 0.0
    assert second["volumeChange"] == pytest.approx(
        kept["volumeAfter"] - kept["volumeBefore"], rel=1e-9
    )


# ---- holes with a drill's tip, and a step that removes nothing (M24.41, ADR-420) -----------------


def test_blind_holes_are_found_whatever_their_bottom(prepared: dict[str, dict[str, Any]]) -> None:
    # The point a drill's tip or a ball end closes in was read as an open edge of the wall, so only
    # a flat bottom made a blind hole. Each hole's volume in closed form.
    step = outcome(prepared, "drilled")
    assert step["status"] == "applied"
    assert step["removedFeatures"] == 6 and step["keptFeatures"] == 0

    def wall(r: float, depth: float) -> float:
        return math.pi * r**2 * depth

    def tip(r: float) -> float:
        return math.pi * r**3 * TIP / 3

    def ball(r: float) -> float:
        return 2 * math.pi * r**3 / 3

    sunk = math.pi * 3 / 3 * (3**2 + 3 * 6 + 6**2) - wall(3, 3)
    holes = [
        (5, 2, wall(2.5, 12)),
        (8, 2, wall(4, 2) + ball(4)),
        (8, 2, wall(4, 12) + ball(4)),
        (10, 2, wall(5, 12) + tip(5)),
        (10, 4, wall(5, 12) + tip(5)),
        (12, 3, wall(3, 12) + tip(3) + sunk),
    ]
    found = [(f["size"] / MM, len(f["faces"]), f["volumeChange"] / MM3) for f in step["features"]]
    for got, (size, faces, volume) in zip(sorted(found), sorted(holes), strict=True):
        assert got == (
            pytest.approx(size, rel=1e-9),
            faces,
            pytest.approx(volume, rel=1e-6),
        )
    # The block is whole again: its volume, and six faces.
    assert step["volumeAfter"] == pytest.approx(60 * 40 * 30 * MM3, rel=1e-9)
    assert step["after"] == {"bodies": 1, "faces": 6, "edges": 12}
    assert outcome(prepared, "preview:drilled") == step


def test_the_block_without_its_drilled_holes_meshes(
    prepared: dict[str, dict[str, Any]], tmp_path: Path
) -> None:
    output = meshing.mesh_preparation(
        prepared["drilled"]["model"],
        Topology.model_validate(prepared["drilled"]["topology"]),
        tmp_path / "mesh",
        prepared=True,
        scaling=1.0,
        size=10 * MM,
        unit="mm",
        order=2,
        on_event=lambda event: None,
    )
    assert output.result.quality.gate.verdict == "pass"


#: Words of the engine's own, which no message of a step may hold.
ENGINE_WORDS = ("opencascade", "gmsh", "engine", "kernel", "occ", "budget")


def plain(step: dict[str, Any]) -> str:
    """The message of a failed step, once it and the reasons of its features are held to plain words
    and to a model that did not change."""
    assert step["status"] == "failed"
    assert step["after"] is None and step["volumeAfter"] is None
    for text in (step["message"], *(f["reason"] for f in step.get("features", []))):
        assert not [w for w in ENGINE_WORDS if w in text.lower().split()], text
    return str(step["message"])


def test_a_pocket_goes_with_all_of_its_faces(prepared: dict[str, dict[str, Any]]) -> None:
    step = outcome(prepared, "pocket")
    assert step["status"] == "applied" and step["removedFeatures"] == 1
    assert step["volumeAfter"] - step["volumeBefore"] == pytest.approx(12 * 8 * 2 * MM3, rel=1e-9)


def test_faces_picked_without_the_rest_of_their_feature_say_what_is_missing(
    prepared: dict[str, dict[str, Any]], imported: dict[str, Any]
) -> None:
    # A box selection takes only the faces in view, so a pocket's sides, or a hole's bottom, are
    # easily left out. The step says so and lists the whole feature, to show and to pick.
    def tags(model: str, centres: list[list[float]]) -> list[int]:
        return sorted(face_target(imported[model][1], c)["tag"] for c in centres)

    pocket = [[10, 10, 9], [22, 10, 9], [16, 6, 9], [16, 14, 9], [16, 10, 8]]
    for name, model, centres, missing in (
        ("no-floor", "engraved", pocket, "1 face was"),
        ("two-walls", "engraved", pocket, "3 faces were"),
        ("no-bottom", "drilled", [[12, 28, 24], [12, 28, 18]], "1 face was"),
    ):
        step = outcome(prepared, name)
        message = plain(step)
        assert "the model is unchanged" in message
        assert f"of which {missing} not picked. Pick all of its faces" in message
        # The name the panel gives the one row (apps/web/test/defeatureSteps.test.tsx).
        assert "press Group of faces 1 in the list" in message
        [listed] = step["features"]
        assert listed["kind"] == "faces" and listed["status"] == "kept"
        assert listed["faces"] == tags(model, centres)
        n, _, were = missing.split()
        assert listed["reason"] == f"{n} of its {len(centres)} faces {were} not picked"
        assert step["removedFeatures"] == 0 and step["keptFeatures"] == 1


def test_a_hole_is_as_wide_as_the_chamber_it_opens_into(
    prepared: dict[str, dict[str, Any]],
) -> None:
    # A ball closes in a point as a drill's tip does, so the hole and the ball go as one feature:
    # its size is the ball's, or "holes up to 5 mm" would fill a chamber of 17 mm.
    assert "No hole of that size or smaller was found" in plain(outcome(prepared, "neck"))
    step = outcome(prepared, "neck-and-ball")
    assert step["status"] == "applied"
    [hole] = step["features"]
    assert hole["size"] == pytest.approx(17 * MM, rel=1e-9)
    assert step["volumeAfter"] == pytest.approx(40 * 40 * 80 * MM3, rel=1e-9)


def test_the_outside_of_a_body_is_not_offered_as_a_feature(
    prepared: dict[str, dict[str, Any]],
) -> None:
    # The sides and the bottom of a plate hang together round its top, and are fewer than half of
    # its faces where the top holds pockets. Offered to pick, they would take the plate away.
    step = outcome(prepared, "outside")
    assert "not picked" not in plain(step)
    [listed] = step["features"]
    assert len(listed["faces"]) == 1


def test_a_step_that_removes_nothing_says_what_to_try(
    prepared: dict[str, dict[str, Any]],
) -> None:
    assert "Take the face out of Faces to keep" in plain(outcome(prepared, "all-listed"))
    none = plain(outcome(prepared, "no-hole"))
    assert none.startswith("No hole of that size or smaller was found, and the model is unchanged.")
    assert "with a bottom, flat or drilled" in none and "Enter a larger size" in none
    assert "features" not in outcome(prepared, "no-hole")
    plain(outcome(prepared, "none-found"))


def test_every_reason_the_engine_gives_is_said_in_plain_words() -> None:
    from clearfea_worker.prep.apply import KEPT_WORDS, _kept_words, _nothing_removed

    both = "OpenCASCADE: {0}; gmsh: {0}"
    for reason, word in (
        ("one of its faces was already removed with another feature", "gone"),
        (
            both.format("the volume would change by 3, more than this feature accounts for"),
            "volume",
        ),
        (both.format("the step's volume change would pass its limit of 100 %"), "limit"),
        (both.format("the body is no longer closed"), "solid"),
        ("the body failed the validity check with this feature removed", "solid"),
        ("OpenCASCADE: the result is 2 solids instead of one", "solid"),
        ("OpenCASCADE reported success but left the faces in place", "gap"),
        ("OpenCASCADE could not rebuild the neighbouring faces", "gap"),
        ("OpenCASCADE: a reason of its own that no list names", "gap"),
    ):
        assert _kept_words("failed", reason) == KEPT_WORDS[word]
    assert _kept_words("skipped", "not reached within the time budget of 300 s") == (
        "not reached in the 5 minutes a step may take"
    )
    kept = [{"reason": KEPT_WORDS["gap"]}, {"reason": KEPT_WORDS["gap"]}]
    assert _nothing_removed("holes", kept, 0).startswith(
        "The 2 holes found up to that size could not be removed, and the model is unchanged: the "
        "neighbouring faces cannot be extended to close the gap. Choose The faces picked"
    )
    # A tube's bore, larger than the tube's own wall: no other choice of faces would fill it.
    bore = _nothing_removed("holes", [{"reason": KEPT_WORDS["limit"]}], 0)
    assert "What was found gives the part its shape." in bore and "Choose" not in bore
    assert "every face of one hole, pocket, raised part or round" in _nothing_removed(
        "faces", kept[:1], 0
    )


def test_a_step_counts_the_edges_the_model_shows() -> None:
    # An edge with which the STEP reader closed a gap in a face (M20.45) is not one of the model's
    # edges, so a step's counts leave it out too: "before" and the model beside it agree.
    from clearfea_worker.prep.apply import counts

    rows = {
        "bodies": [{}],
        "faces": [{}, {}],
        "edges": [
            {"type": "Line", "length": 1e-2},
            {"type": "Unknown", "length": 0.0},
            {"type": "Unknown", "length": 2e-15},
            {"type": "Unknown", "length": 3e-5},
        ],
    }
    assert counts(rows, 0.1) == {"bodies": 1, "faces": 2, "edges": 2}
