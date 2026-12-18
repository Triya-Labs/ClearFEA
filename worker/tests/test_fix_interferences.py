# SPDX-License-Identifier: AGPL-3.0-or-later
"""Fix interferences (SPEC 3.2, 3.8 rules 2 to 4, 4.5's "bodies crossing each other"; M22.13,
ADR-333).

Where two bodies of a preparation overlap, the step subtracts the smaller from the larger on the
engine's kernel, so the larger keeps only the space the smaller does not fill; the two then meet
face to face, imprinted on each other and bonded as any touching bodies are, and the check of the
new preparation finds no interference.

The hand check is E-17's model: a 40 x 20 x 10 mm block (8000 mm^3) and a 20 x 10 x 10 mm block
(2000 mm^3) sunk 1 mm into its top, x from 10 to 30, y from 5 to 15, z from 9 to 19. They share
20 x 10 x 1 = 200 mm^3. After the step the larger holds 7800 mm^3 with a pocket 1 mm deep in its
top, the smaller its 2000 mm^3, and they meet over the pocket's floor (200 mm^2) and its four walls
(2 x 20 x 1 + 2 x 10 x 1 = 60 mm^2): 260 mm^2 bonded. The larger's bottom and four sides are
faces the cut did not touch, and keep what a setup put on them.
"""

import json
import math
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.prep import importing, meshing, preparing
from clearfea_worker.prep.recipe import RecipeRefused, check_available, read_recipe
from clearfea_worker.prep.remapping import map_preparations
from clearfea_worker.spec.geometry_schema import Topology

from .test_prepare import MM, MM2, MM3, _write, recipe, target

# ---- models -------------------------------------------------------------------------------------


def crossing(o: Any) -> None:
    # E-17's two blocks (apps/web/e2e/block.py): the second sunk 1 mm into the first's top.
    o.addBox(0, 0, 0, 40, 20, 10)
    o.addBox(10, 5, 9, 20, 10, 10)


def pressed_pin(o: Any) -> None:
    # A 60 x 40 x 10 mm plate with an 8 mm hole, and a pin of 8.1 mm through it: an interference
    # fit of 0.05 mm, within the bond tolerance.
    plate = o.addBox(0, 0, 0, 60, 40, 10)
    hole = o.addCylinder(30, 20, -1, 0, 0, 12, 4)
    o.cut([(3, plate)], [(3, hole)])
    o.addCylinder(30, 20, -10, 0, 0, 30, 4.05)


def bolted(o: Any) -> None:
    # The pin of pressed_pin with a head 14 mm across and 4 mm tall lying on the plate's top: the
    # cut trims the plate's top (its hole grows to 8.1 mm) and divides it where the head lies.
    plate = o.addBox(0, 0, 0, 60, 40, 10)
    hole = o.addCylinder(30, 20, -1, 0, 0, 12, 4)
    o.cut([(3, plate)], [(3, hole)])
    shank = o.addCylinder(30, 20, -5, 0, 0, 15, 4.05)
    head = o.addCylinder(30, 20, 10, 0, 0, 4, 7)
    o.fuse([(3, shank)], [(3, head)])


def three(o: Any) -> None:
    # A 40 x 40 x 10 mm base, a 20 x 20 x 20 mm block sunk 2 mm into it, and a 4 x 4 x 30 mm rod
    # through both, 1 mm into the base below the block.
    o.addBox(0, 0, 0, 40, 40, 10)
    o.addBox(10, 10, 8, 20, 20, 20)
    o.addBox(18, 18, 9, 4, 4, 30)


def through(o: Any) -> None:
    # A 100 x 100 x 2 mm plate (20,000 mm^3) crossed from side to side by a 10 x 120 x 10 mm bar
    # (12,000 mm^3): the plate would be cut in two.
    o.addBox(0, 0, 0, 100, 100, 2)
    o.addBox(45, -10, -4, 10, 120, 10)


def twins(o: Any) -> None:
    # Two 20 x 20 x 20 mm blocks in the same place.
    o.addBox(0, 0, 0, 20, 20, 20)
    o.addBox(0, 0, 0, 20, 20, 20)


def touching(o: Any) -> None:
    # Two 30 x 20 x 20 mm blocks that touch at x = 30 mm and do not overlap.
    o.addBox(0, 0, 0, 30, 20, 20)
    o.addBox(30, 0, 0, 30, 20, 20)


def shared_and_crossing(o: Any) -> None:
    # Two blocks that touch at x = 30 mm (to share topology), and a third sunk into the first.
    o.addBox(0, 0, 0, 30, 20, 20)
    o.addBox(30, 0, 0, 30, 20, 20)
    o.addBox(5, 5, 18, 10, 10, 10)


MODELS = {
    "crossing": crossing,
    "pressed-pin": pressed_pin,
    "bolted": bolted,
    "three": three,
    "through": through,
    "twins": twins,
    "touching": touching,
    "shared-and-crossing": shared_and_crossing,
}


def fix(*bodies: dict[str, Any]) -> dict[str, Any]:
    return {"id": "fix-interferences-1", "kind": "fix_interferences", "bodies": list(bodies)}


def body_of(topology: dict[str, Any], tag: int) -> dict[str, Any]:
    body = next(b for b in topology["bodies"] if b["tag"] == tag)
    fp = body["fingerprint"]
    return target(tag, fp["centre"], fp["size"])


# ---- the recipe's own rules (no engine) ---------------------------------------------------------


def test_the_step_is_read_and_available() -> None:
    second = {**fix(target(1, [0.0, 0.0, 0.0], 1e-6)), "id": "fix-interferences-2"}
    read = read_recipe(recipe(fix(), second))
    assert [s.kind for s in read.steps] == ["fix_interferences", "fix_interferences"]
    check_available(read)


def test_its_bodies_are_targets_and_nothing_else() -> None:
    with pytest.raises(RecipeRefused) as error:
        read_recipe(recipe({**fix(), "tolerance": 1e-4}))
    assert (
        "Step 1 (fix_interferences)" in error.value.message and "'tolerance'" in error.value.message
    )
    with pytest.raises(RecipeRefused) as missing:
        read_recipe(recipe({"id": "f", "kind": "fix_interferences"}))
    assert "bodies" in missing.value.message


# ---- through the engine -------------------------------------------------------------------------


@pytest.fixture(scope="module")
def folder(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return tmp_path_factory.mktemp("fix-interferences")


@pytest.fixture(scope="module")
def imported(folder: Path) -> dict[str, tuple[Path, dict[str, Any]]]:
    """Each model's STEP file and its import's topology."""

    # Gmsh is not to be used from two threads at once: the files are written one after another.
    steps = {name: _write(folder / f"{name}.step", build) for name, build in MODELS.items()}

    def one(name: str) -> tuple[str, tuple[Path, dict[str, Any]]]:
        importing.import_geometry(steps[name], folder / "import" / name, None)
        topology = json.loads((folder / "import" / name / "topology.json").read_text())
        return name, (steps[name], topology)

    with ThreadPoolExecutor(4) as pool:
        return dict(pool.map(one, MODELS))


def cases(imported: dict[str, Any]) -> dict[str, tuple[str, list[dict[str, Any]], bool]]:
    """name -> (model, steps, preview)."""
    crossing_ = imported["crossing"][1]
    shared = imported["shared-and-crossing"][1]
    share = {
        "id": "share-1",
        "kind": "share_topology",
        "groups": [[body_of(shared, 1), body_of(shared, 2)]],
    }
    return {
        "crossing": ("crossing", [fix()], False),
        "preview:crossing": ("crossing", [fix()], True),
        "crossing-chosen": (
            "crossing",
            [fix(body_of(crossing_, 2), body_of(crossing_, 1))],
            False,
        ),
        "one-chosen": ("crossing", [fix(body_of(crossing_, 1))], True),
        "pressed-pin": ("pressed-pin", [fix()], False),
        "bolted": ("bolted", [fix()], False),
        "three": ("three", [fix()], False),
        "through": ("through", [fix()], True),
        "twins": ("twins", [fix()], True),
        "touching": ("touching", [fix()], True),
        "shared": ("shared-and-crossing", [share, fix()], True),
    }


@pytest.fixture(scope="module")
def prepared(
    folder: Path, imported: dict[str, tuple[Path, dict[str, Any]]]
) -> dict[str, dict[str, Any]]:
    """Every case applied or previewed: name -> its steps' outcomes, and an applied case's
    topology and model."""

    def run(item: tuple[str, tuple[str, list[dict[str, Any]], bool]]) -> tuple[str, Any]:
        name, (model, steps, preview) = item
        out = folder / "prepared" / name
        made = preparing.prepare_geometry(
            imported[model][0], out, None, recipe(*steps), preview=preview
        )
        found: dict[str, Any] = {"steps": preparing.document(made.result)["steps"]}
        if not preview:
            found["topology"] = json.loads((out / "topology.json").read_text())
            Topology.model_validate(found["topology"])
            found["model"] = out / "model.brep"
        return name, found

    with ThreadPoolExecutor(4) as pool:
        return dict(pool.map(run, cases(imported).items()))


def outcome(prepared: dict[str, dict[str, Any]], name: str, step: int = -1) -> dict[str, Any]:
    return dict(prepared[name]["steps"][step])


def interferences(topology: dict[str, Any]) -> list[dict[str, Any]]:
    [row] = [r for r in topology["check"]["checks"] if r["check"] == "interferences"]
    return list(row["items"])


def volumes(topology: dict[str, Any]) -> dict[int, float]:
    return {b["tag"]: b["volume"] for b in topology["bodies"]}


# ---- the hand check -----------------------------------------------------------------------------


def test_the_hand_check_the_larger_loses_the_overlap_and_the_smaller_is_unchanged(
    prepared: dict[str, dict[str, Any]], imported: dict[str, Any]
) -> None:
    before = imported["crossing"][1]
    # As imported: the two blocks overlap by 200 mm^3, and no bond joins them.
    [item] = interferences(before)
    assert item["bodies"] == [1, 2] and item["value"] == pytest.approx(200 * MM3, rel=1e-9)
    assert before["bonds"] == []

    step = outcome(prepared, "crossing")
    assert step["status"] == "applied" and step["message"] == ""
    assert step["overlaps"] == [
        {"larger": 1, "smaller": 2, "volume": pytest.approx(200 * MM3, rel=1e-9)}
    ]
    assert step["bodyVolumes"] == [
        {
            "body": 1,
            "volumeBefore": pytest.approx(8000 * MM3, rel=1e-9),
            "volumeAfter": pytest.approx(7800 * MM3, rel=1e-9),
        },
        {
            "body": 2,
            "volumeBefore": pytest.approx(2000 * MM3, rel=1e-9),
            "volumeAfter": pytest.approx(2000 * MM3, rel=1e-9),
        },
    ]
    assert step["volumeBefore"] == pytest.approx(10000 * MM3, rel=1e-9)
    assert step["volumeAfter"] == pytest.approx(9800 * MM3, rel=1e-9)

    after = prepared["crossing"]["topology"]
    # The larger is its own less the overlap, to far inside the volume check's line (ADR-269);
    # the smaller is unchanged.
    assert volumes(after) == {
        1: pytest.approx(7800 * MM3, rel=1e-9),
        2: pytest.approx(2000 * MM3, rel=1e-9),
    }
    # Checked again: no interference is left.
    assert interferences(after) == []


def test_the_two_meet_face_to_face_imprinted_and_bonded(
    prepared: dict[str, dict[str, Any]],
) -> None:
    step = outcome(prepared, "crossing")
    after = prepared["crossing"]["topology"]
    faces = {f["tag"]: f for f in after["faces"]}
    larger, smaller = (next(b for b in after["bodies"] if b["tag"] == t) for t in (1, 2))
    # The larger: its six faces, its top now with a hole where the smaller stands, and the
    # pocket's floor and four walls. The smaller: its six faces, its four sides each cut at the
    # larger's top into the 1 mm that meets a wall and the 9 mm above it.
    assert len(larger["faces"]) == 11
    assert len(smaller["faces"]) == 10
    assert step["interfaces"] == 5
    # Bonded over the pocket's floor and walls, each a face of both bodies the same size.
    bonds = after["bonds"]
    assert len(bonds) == 5
    assert math.fsum(b["area"] for b in bonds) == pytest.approx(260 * MM2, rel=1e-6)
    for bond in bonds:
        assert sorted(bond["bodies"]) == [1, 2]
        a, b = (faces[t]["area"] for t in bond["faces"])
        assert a == pytest.approx(b, rel=1e-9) == pytest.approx(bond["area"], rel=1e-6)
        assert bond["gap"] == pytest.approx(0.0, abs=1e-9) and bond["overlap"] == pytest.approx(
            0.0, abs=1e-9
        )


def test_a_setup_on_the_larger_keeps_every_face_the_cut_did_not_touch(
    prepared: dict[str, dict[str, Any]], imported: dict[str, Any]
) -> None:
    before = imported["crossing"][1]
    after = prepared["crossing"]["topology"]
    forward = map_preparations(before, after, "import")
    rows = {kind: {r["tag"]: r for r in forward[kind]} for kind in ("bodies", "faces", "edges")}
    # Both bodies are found.
    assert rows["bodies"][1]["status"] == rows["bodies"][2]["status"] == "matched"
    assert rows["bodies"][1]["tags"] == [1] and rows["bodies"][2]["tags"] == [2]
    larger = next(b for b in before["bodies"] if b["tag"] == 1)
    for tag in larger["faces"]:
        row = rows["faces"][tag]
        face = next(f for f in before["faces"] if f["tag"] == tag)
        assert row["status"] == "matched", face["centroid"]
        [new] = row["tags"]
        new_face = next(f for f in after["faces"] if f["tag"] == new)
        assert new_face["centroid"][:2] == pytest.approx(face["centroid"][:2], abs=1e-3)
        if abs(face["centroid"][2] - 10 * MM) < 1e-9:
            # The top, a hole cut in it where the smaller stands: followed by the step's record.
            assert new_face["area"] == pytest.approx((800 - 200) * MM2, rel=1e-9)
        else:
            # The bottom and the four sides: as they were.
            assert new_face["area"] == pytest.approx(face["area"], rel=1e-9)
            assert row["by"] in ("tag", "fingerprint")
    # The smaller's sides are each found as their two pieces, its top and bottom as they were.
    smaller = next(b for b in before["bodies"] if b["tag"] == 2)
    by = sorted(rows["faces"][t]["by"] for t in smaller["faces"])
    assert by.count("pieces") == 4 and all(
        rows["faces"][t]["status"] == "matched" for t in smaller["faces"]
    )
    # Nothing is left to the user to choose.
    assert all(r["status"] != "ambiguous" for k in rows for r in rows[k].values())
    assert len(after.get("changes") or []) == 1
    # The top is found by the step's record of it: without the record, nothing of its size is
    # where it was.
    top = next(t for t in larger["faces"] if rows["faces"][t]["tags"] and _top(before, t))
    unrecorded = map_preparations(before, {**after, "changes": []}, "import")
    assert next(r for r in unrecorded["faces"] if r["tag"] == top)["status"] != "matched"


def _top(topology: dict[str, Any], tag: int) -> bool:
    face = next(f for f in topology["faces"] if f["tag"] == tag)
    return abs(face["centroid"][2] - 10 * MM) < 1e-9


def test_a_preview_counts_what_the_step_does(prepared: dict[str, dict[str, Any]]) -> None:
    applied, previewed = outcome(prepared, "crossing"), outcome(prepared, "preview:crossing")
    assert previewed == applied
    topology = prepared["crossing"]["topology"]
    assert applied["after"] == {
        "bodies": 2,
        "faces": len(topology["faces"]),
        "edges": len(topology["edges"]),
    }


def test_bodies_chosen_in_any_order_fix_the_same_pair(
    prepared: dict[str, dict[str, Any]],
) -> None:
    chosen, every = outcome(prepared, "crossing-chosen"), outcome(prepared, "crossing")
    assert chosen["overlaps"] == every["overlaps"]
    assert volumes(prepared["crossing-chosen"]["topology"]) == pytest.approx(
        volumes(prepared["crossing"]["topology"]), rel=1e-12
    )


def test_the_fixed_blocks_mesh_whole(prepared: dict[str, dict[str, Any]], tmp_path: Path) -> None:
    topology = Topology.model_validate(prepared["crossing"]["topology"])
    output = meshing.mesh_preparation(
        prepared["crossing"]["model"],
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


# ---- other models -------------------------------------------------------------------------------


def test_an_interference_fit_is_fixed_too_and_the_pin_meets_its_hole(
    prepared: dict[str, dict[str, Any]], imported: dict[str, Any]
) -> None:
    # The check lists a fit within the bond tolerance among its interferences ("any overlap",
    # SPEC 3.2), so the step takes it as well; the preview names it before it is applied.
    assert [i["bodies"] for i in interferences(imported["pressed-pin"][1])] == [[1, 2]]
    step = outcome(prepared, "pressed-pin")
    ring = math.pi * (4.05**2 - 4**2) * 10 * MM3
    assert step["overlaps"] == [
        {"larger": 1, "smaller": 2, "volume": pytest.approx(ring, rel=1e-6)}
    ]
    after = prepared["pressed-pin"]["topology"]
    assert interferences(after) == []
    plate = 60 * 40 * 10 * MM3 - math.pi * 4.05**2 * 10 * MM3
    assert volumes(after)[1] == pytest.approx(plate, rel=1e-6)
    # The pin's wall meets the hole's wall, now 8.1 mm across, over its 10 mm in the plate.
    assert math.fsum(b["area"] for b in after["bonds"]) == pytest.approx(
        2 * math.pi * 4.05 * 10 * MM2, rel=1e-4
    )


def test_a_face_the_cut_trims_and_divides_is_found_as_its_pieces(
    prepared: dict[str, dict[str, Any]], imported: dict[str, Any]
) -> None:
    before = imported["bolted"][1]
    after = prepared["bolted"]["topology"]
    assert interferences(after) == []
    # The shank's wall in the hole, 2 pi 4.05 x 10, and the head on the plate, pi (7^2 - 4.05^2).
    bonded = 2 * math.pi * 4.05 * 10 + math.pi * (7**2 - 4.05**2)
    assert math.fsum(b["area"] for b in after["bonds"]) == pytest.approx(bonded * MM2, rel=1e-4)
    # The cut takes 51.53 - 50.27 mm^2 more of the top for the larger hole and divides what is
    # left where the head lies: the two pieces do not add up to the top as it was, and only the
    # step's record says what they are.
    [record] = after["changes"]
    plate = next(b for b in before["bodies"] if b["tag"] == 1)
    top = next(t for t in plate["faces"] if _top(before, t))
    divided = [r for r in record["faces"] if len(r["became"]) == 2]
    assert len(divided) == 1
    faces = {r["tag"]: r for r in map_preparations(before, after, "import")["faces"]}
    assert faces[top]["status"] == "matched" and faces[top]["by"] == "pieces"
    pieces = [next(f for f in after["faces"] if f["tag"] == t) for t in faces[top]["tags"]]
    assert sorted(p["area"] / MM2 for p in pieces) == [
        pytest.approx(math.pi * (7**2 - 4.05**2), rel=1e-6),
        pytest.approx(2400 - math.pi * 7**2, rel=1e-6),
    ]
    # The hole's wall lay wholly inside the shank: the record says the cut took it away, so a
    # setup on it is the user's to choose again. Every other face of the plate is found.
    wall = [t for t in plate["faces"] if _face_type(before, t) == "cylinder"]
    assert [faces[t]["status"] for t in wall] == ["unmatched"]
    assert all(faces[t]["status"] == "matched" for t in plate["faces"] if t not in wall)


def _face_type(topology: dict[str, Any], tag: int) -> str:
    return str(next(f for f in topology["faces"] if f["tag"] == tag)["type"])


def test_three_bodies_each_lose_what_the_smaller_ones_fill(
    prepared: dict[str, dict[str, Any]],
) -> None:
    step = outcome(prepared, "three")
    assert step["status"] == "applied"
    # Base 16,000, block 8,000, rod 480 mm^3. Block in base 20 x 20 x 2 = 800 (z 8 to 10), rod in
    # base 4 x 4 x 1 = 16 (z 9 to 10), rod in block 4 x 4 x 19 = 304 (z 9 to 28).
    assert sorted((o["larger"], o["smaller"], o["volume"] / MM3) for o in step["overlaps"]) == [
        (1, 2, pytest.approx(800, rel=1e-9)),
        (1, 3, pytest.approx(16, rel=1e-9)),
        (2, 3, pytest.approx(304, rel=1e-9)),
    ]
    after = prepared["three"]["topology"]
    # The base loses the space the block and the rod fill in it, 800 mm^3: the rod's 16 lie
    # within the block's 800. The block loses the rod's 304; the rod is unchanged.
    assert volumes(after) == {
        1: pytest.approx((16000 - 800) * MM3, rel=1e-9),
        2: pytest.approx((8000 - 304) * MM3, rel=1e-9),
        3: pytest.approx(480 * MM3, rel=1e-9),
    }
    assert interferences(after) == []
    # Together they fill the space the three filled, once: 24,480 less the pairs' 1,120 and
    # plus the 16 all three shared.
    assert math.fsum(volumes(after).values()) == pytest.approx(
        (16000 + 8000 + 480 - 800 - 16 - 304 + 16) * MM3, rel=1e-9
    )


def test_what_cannot_be_fixed_fails_the_step_with_the_reason(
    prepared: dict[str, dict[str, Any]],
) -> None:
    cut = outcome(prepared, "through")
    assert cut["status"] == "failed"
    assert "would cut body 1 into 2 pieces" in cut["message"]
    same = outcome(prepared, "twins")
    assert same["status"] == "failed" and "Nothing of body 1 would be left" in same["message"]
    apart = outcome(prepared, "touching")
    assert apart["status"] == "failed" and "No two of the bodies overlap" in apart["message"]
    one = outcome(prepared, "one-chosen")
    assert one["status"] == "failed" and "two bodies or more" in one["message"]


def test_a_body_that_shares_faces_is_not_fixed(prepared: dict[str, dict[str, Any]]) -> None:
    share, fixed = prepared["shared"]["steps"]
    assert share["status"] == "applied"
    assert fixed["status"] == "failed"
    assert "shares a face with body" in fixed["message"]
