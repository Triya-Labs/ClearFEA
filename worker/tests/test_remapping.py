# SPDX-License-Identifier: AGPL-3.0-or-later
"""The matcher between two preparations (SPEC 3.4 rules 1 to 3, 3.8 rule 6; M20.3d, ADR-228).

Its rules are tested on small topologies written by hand: an entity left as it was keeps its tag,
one renumbered is found by its fingerprint, one cut in two is matched by its pieces, two joined
are matched to the one they became, two look-alikes are ambiguous, a removed one is unmatched, a
body keeps its name, a face is looked for on its bodies' images, and a geometry imported before
the engine keeps its tags only while its counts agree. The fingerprint rule is the engine's own.

Then the preparation cases of SPEC 19.5 that re-map, through the engine: a 200 x 100 x 10 mm
plate split at x = 50 mm and the split taken back (its faces joined again), and two touching
blocks whose base is split at x = 25 mm and joined again. Their topologies and mappings are the
fixtures packages/spec/fixtures/remapping-*.json, which the API's tests re-map setups with; the
stored mappings are the matcher's on the stored topologies, and the engine's topologies map the
same way. ``CLEARFEA_WRITE_FIXTURES=1`` writes them again.
"""

import json
import os
from pathlib import Path
from typing import Any, cast

import pytest

from clearfea_worker.jobs import Files, JobContext, JobFailure, map_from_sources
from clearfea_worker.prep import importing, preparing
from clearfea_worker.prep.remapping import (
    CENTRE_TOL,
    counted,
    entities,
    map_preparations,
)
from clearfea_worker.spec.prep_recipe_schema import PreparationMapping, PrepareSource
from mesh0_mesher import remap as engine

FIXTURES = Path(__file__).resolve().parents[2] / "packages" / "spec" / "fixtures"


# ---- topologies by hand -------------------------------------------------------------------------


def face(
    tag: int,
    box: tuple[float, float, float, float, float, float],
    bodies: list[int],
    kind: str = "Plane",
    centre: list[float] | None = None,
    radius: float | None = None,
) -> dict[str, Any]:
    """A flat face filling ``box`` (one of its extents zero), on ``bodies``."""
    x0, y0, z0, x1, y1, z1 = box
    sides = sorted([x1 - x0, y1 - y0, z1 - z0])
    area = sides[1] * sides[2]
    middle = centre or [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2]
    return {
        "tag": tag,
        "type": kind,
        "gmshType": kind,
        "area": area,
        "centroid": middle,
        "bbox": list(box),
        "bodies": bodies,
        **({"radius": radius} if radius is not None else {}),
        "fingerprint": {"centre": middle, "size": area, "type": kind},
    }


def body(
    tag: int, centre: list[float], volume: float, faces: list[int], name: str | None = None
) -> dict[str, Any]:
    return {
        "tag": tag,
        "volume": volume,
        "faces": faces,
        **({"name": name} if name else {}),
        "fingerprint": {"centre": centre, "size": volume, "type": "solid", "neighbours": []},
    }


def topology(
    bodies: list[dict[str, Any]], faces: list[dict[str, Any]], size: float = 3.0
) -> dict[str, Any]:
    return {"bodies": bodies, "faces": faces, "edges": [], "size": size}


def rows(mapping: dict[str, Any], kind: str) -> dict[int, dict[str, Any]]:
    return {row["tag"]: row for row in mapping[kind]}


#: A 2 x 1 strip in the plane z = 0, and the two halves it is cut into at x = 1.
STRIP = face(1, (0, 0, 0, 2, 1, 0), [1])
LEFT, RIGHT = face(5, (0, 0, 0, 1, 1, 0), [1]), face(6, (1, 0, 0, 2, 1, 0), [1])
#: A side face that stays where it is.
SIDE = face(2, (0, 0, 0, 0, 1, 1), [1])
BLOCK = body(1, [1.0, 0.5, 0.5], 2.0, [1, 2])


def test_entities_left_as_they_were_keep_their_tags() -> None:
    before = topology([BLOCK], [STRIP, SIDE])
    mapping = map_preparations(before, before, "p1")
    assert mapping["version"] == 1 and mapping["fromPreparationId"] == "p1"
    for kind in ("bodies", "faces"):
        assert all(
            r
            == {
                "tag": r["tag"],
                "status": "matched",
                "by": "tag",
                "tags": [r["tag"]],
                "candidates": [],
            }
            for r in mapping[kind]
        )


def test_a_renumbered_entity_is_found_by_its_fingerprint() -> None:
    before = topology([BLOCK], [STRIP, SIDE])
    after = topology([BLOCK], [{**STRIP, "tag": 2}, {**SIDE, "tag": 1}])
    faces = rows(map_preparations(before, after, "p1"), "faces")
    assert faces[1] == {
        "tag": 1,
        "status": "matched",
        "by": "fingerprint",
        "tags": [2],
        "candidates": [],
    }
    assert faces[2]["tags"] == [1] and faces[2]["by"] == "fingerprint"


def test_a_face_cut_in_two_is_matched_by_both_pieces() -> None:
    before = topology([BLOCK], [STRIP, SIDE])
    after = topology([{**BLOCK, "faces": [2, 5, 6]}], [SIDE, LEFT, RIGHT])
    faces = rows(map_preparations(before, after, "p1"), "faces")
    assert faces[1] == {
        "tag": 1,
        "status": "matched",
        "by": "pieces",
        "tags": [5, 6],
        "candidates": [],
    }
    assert faces[2]["by"] == "tag"


def test_faces_joined_are_each_matched_to_the_one_they_became() -> None:
    before = topology([{**BLOCK, "faces": [2, 5, 6]}], [SIDE, LEFT, RIGHT])
    after = topology([BLOCK], [STRIP, SIDE])
    faces = rows(map_preparations(before, after, "p1"), "faces")
    assert faces[5] == {
        "tag": 5,
        "status": "matched",
        "by": "merged",
        "tags": [1],
        "candidates": [],
    }
    assert faces[6] == {
        "tag": 6,
        "status": "matched",
        "by": "merged",
        "tags": [1],
        "candidates": [],
    }


def test_pieces_that_do_not_make_up_the_face_are_not_taken_for_it() -> None:
    # Only the left half is left: it is not the strip, and the strip is not found.
    before = topology([BLOCK], [STRIP, SIDE])
    after = topology([BLOCK], [SIDE, LEFT])
    faces = rows(map_preparations(before, after, "p1"), "faces")
    assert faces[1] == {"tag": 1, "status": "unmatched", "by": None, "tags": [], "candidates": []}


def test_a_face_that_is_gone_is_unmatched() -> None:
    before = topology([BLOCK], [STRIP, SIDE])
    after = topology([{**BLOCK, "faces": [2]}], [SIDE])
    faces = rows(map_preparations(before, after, "p1"), "faces")
    assert faces[1]["status"] == "unmatched" and faces[2]["status"] == "matched"


def test_two_look_alikes_are_ambiguous_and_name_both() -> None:
    # Two faces of the strip's size, each within the tolerance of its centre, neither at it.
    shift = 0.4 * CENTRE_TOL * 3.0
    a = face(7, (0, 0, 0, 2, 1, 0), [1], centre=[1.0 + shift, 0.5, 0.0])
    b = face(8, (0, 0, 0, 2, 1, 0), [1], centre=[1.0 - shift, 0.5, 0.0])
    before = topology([BLOCK], [STRIP, SIDE])
    after = topology([{**BLOCK, "faces": [2, 7, 8]}], [SIDE, a, b])
    faces = rows(map_preparations(before, after, "p1"), "faces")
    assert faces[1] == {
        "tag": 1,
        "status": "ambiguous",
        "by": None,
        "tags": [],
        "candidates": [7, 8],
    }


def test_of_two_look_alikes_the_one_at_the_very_place_is_taken() -> None:
    near = face(7, (0, 0, 0, 2, 1, 0), [1], centre=[1.0 + 0.4 * CENTRE_TOL * 3.0, 0.5, 0.0])
    there = {**STRIP, "tag": 8}
    before = topology([BLOCK], [STRIP, SIDE])
    after = topology([{**BLOCK, "faces": [2, 7, 8]}], [SIDE, near, there])
    faces = rows(map_preparations(before, after, "p1"), "faces")
    assert faces[1]["status"] == "matched" and faces[1]["tags"] == [8]


def test_a_body_keeps_its_name_from_the_file() -> None:
    # The body moved (its centre is elsewhere) but kept its name and its volume.
    before = topology([{**BLOCK, "name": "Lid"}], [STRIP, SIDE])
    moved = body(3, [5.0, 5.0, 5.0], 2.0, [1, 2], name="Lid")
    bodies = rows(map_preparations(before, topology([moved], [STRIP, SIDE]), "p1"), "bodies")
    assert bodies[1] == {"tag": 1, "status": "matched", "by": "name", "tags": [3], "candidates": []}
    # A name two bodies share names neither.
    twins = [
        body(3, [5.0, 5.0, 5.0], 2.0, [1], name="Lid"),
        body(4, [7.0, 5.0, 5.0], 2.0, [2], name="Lid"),
    ]
    bodies = rows(map_preparations(before, topology(twins, [STRIP, SIDE]), "p1"), "bodies")
    assert bodies[1]["status"] == "unmatched"


def test_a_face_is_looked_for_on_its_bodies_images_only() -> None:
    # Two blocks side by side touch over x = 1: each has its own face there, at the same place.
    # The blocks swap tags; each contact face must go to its own block's face, not be ambiguous.
    a = body(1, [0.5, 0.5, 0.5], 1.0, [3])
    b = body(2, [1.5, 0.5, 0.5], 1.0, [4])
    on_a, on_b = face(3, (1, 0, 0, 1, 1, 1), [1]), face(4, (1, 0, 0, 1, 1, 1), [2])
    before = topology([a, b], [on_a, on_b])
    after = topology(
        [{**a, "tag": 2, "faces": [8]}, {**b, "tag": 1, "faces": [7]}],
        [{**on_b, "tag": 7, "bodies": [1]}, {**on_a, "tag": 8, "bodies": [2]}],
    )
    mapping = map_preparations(before, after, "p1")
    assert rows(mapping, "bodies")[1]["tags"] == [2] and rows(mapping, "bodies")[2]["tags"] == [1]
    faces = rows(mapping, "faces")
    assert faces[3]["status"] == "matched" and faces[3]["tags"] == [8]
    assert faces[4]["status"] == "matched" and faces[4]["tags"] == [7]


def test_a_cylinder_cut_in_two_is_matched_only_by_pieces_of_its_radius() -> None:
    whole = face(1, (0, 0, 0, 2, 1, 0), [1], kind="Cylinder", radius=0.5)
    halves = [
        face(5, (0, 0, 0, 1, 1, 0), [1], kind="Cylinder", radius=0.5),
        face(6, (1, 0, 0, 2, 1, 0), [1], kind="Cylinder", radius=0.5),
    ]
    wider = [{**h, "radius": 0.6} for h in halves]
    before = topology([{**BLOCK, "faces": [1]}], [whole])
    assert (
        rows(map_preparations(before, topology([BLOCK], halves), "p1"), "faces")[1]["by"]
        == "pieces"
    )
    assert (
        rows(map_preparations(before, topology([BLOCK], wider), "p1"), "faces")[1]["status"]
        == "unmatched"
    )


def test_before_the_engine_tags_hold_only_while_the_counts_agree() -> None:
    # A topology of an import from before the engine: no fingerprint on its bodies and edges.
    old = topology(
        [{"tag": 1, "volume": 2.0, "faces": [1, 2]}],
        [{k: v for k, v in f.items() if k != "fingerprint"} for f in (STRIP, SIDE)],
    )
    old["edges"] = [{"tag": 1, "length": 1.0, "bbox": [0, 0, 0, 1, 0, 0], "faces": [1]}]
    same = map_preparations(old, old, "p1")
    assert all(
        r["status"] == "matched" and r["by"] == "tag"
        for kind in ("bodies", "edges")
        for r in same[kind]
    )
    # Its faces are fingerprinted from their centroid, area and type.
    assert entities(old)["faces"][1].centre == (1.0, 0.5, 0.0)
    more = {
        **old,
        "edges": [
            *old["edges"],
            {"tag": 2, "length": 1.0, "bbox": [0, 0, 0, 0, 1, 0], "faces": [2]},
        ],
    }
    grown = map_preparations(old, more, "p1")
    assert rows(grown, "edges")[1]["status"] == "unmatched"


def test_the_fingerprint_rule_is_the_engines() -> None:
    # Every one-to-one match agrees with the engine's own re-mapping of the same fingerprint.
    before = topology([BLOCK], [STRIP, SIDE])
    after = topology([BLOCK], [{**STRIP, "tag": 2}, {**SIDE, "tag": 1}])
    index = engine._Index(None)
    new = entities(after)["faces"]
    index.by_dim = {2: {t: e.fingerprint() for t, e in new.items()}}
    index.diag = 3.0
    for row in map_preparations(before, after, "p1")["faces"]:
        fp = entities(before)["faces"][row["tag"]].fingerprint()
        status, tag, _ = engine.match_ref(2, row["tag"], fp, index)
        assert status in ("kept", "remapped") and [tag] == row["tags"]


# ---- what a defeature step changed (M20.10i, ADR-294) -------------------------------------------


def recorded(item: dict[str, Any]) -> dict[str, Any]:
    """An entity of a hand topology as a step's record names it."""
    fp = item["fingerprint"]
    box = item.get("bbox") or [*fp["centre"], *fp["centre"]]
    return {"type": fp["type"], "centre": fp["centre"], "size": fp["size"], "bbox": box}


def holed(item: dict[str, Any], size: float, centre: list[float]) -> dict[str, Any]:
    """``item`` with a hole cut from it: smaller, its centre moved."""
    key = "volume" if "volume" in item else "area"
    return {
        **item,
        key: size,
        **({"centroid": centre} if key == "area" else {}),
        "fingerprint": {**item["fingerprint"], "centre": centre, "size": size},
    }


#: The strip with a hole cut from it near x = 1.5 (its wall a small cylinder), and its block.
HOLED_STRIP = holed(STRIP, 1.9, [0.97, 0.5, 0.0])
WALL = face(3, (1.4, 0.4, 0, 1.6, 0.6, 0.05), [1], kind="Cylinder", centre=[1.5, 0.5, 0.025])
HOLED_BLOCK = {**holed(BLOCK, 1.95, [0.98, 0.5, 0.5]), "faces": [1, 2, 3]}


def defeatured(step: str = "defeature-1") -> dict[str, Any]:
    """The record of the step that took the hole out of HOLED_BLOCK."""
    return {
        "step": step,
        "bodies": [{"was": recorded(HOLED_BLOCK), "became": [recorded(BLOCK)]}],
        "faces": [
            {"was": recorded(HOLED_STRIP), "became": [recorded(STRIP)]},
            {"was": recorded(WALL), "became": []},
        ],
        "edges": [],
    }


def test_a_face_a_hole_was_cut_from_is_the_face_filled_in() -> None:
    before = topology([HOLED_BLOCK], [HOLED_STRIP, SIDE, WALL])
    after = topology([BLOCK], [STRIP, SIDE])
    # Without the step's record, the body and the face are too far from what they were.
    plain = map_preparations(before, after, "p1")
    assert rows(plain, "bodies")[1]["status"] == "unmatched"
    assert rows(plain, "faces")[1]["status"] == "unmatched"
    mapping = map_preparations(before, {**after, "changes": [defeatured()]}, "p1")
    assert rows(mapping, "bodies")[1] == _matched(1, "tag", [1])
    faces = rows(mapping, "faces")
    assert faces[1] == _matched(1, "tag", [1]) and faces[2] == _matched(2, "tag", [2])
    assert faces[3]["status"] == "unmatched"


def test_taken_back_the_filled_face_is_the_face_with_the_hole() -> None:
    before = {**topology([BLOCK], [STRIP, SIDE]), "changes": [defeatured()]}
    after = topology([HOLED_BLOCK], [HOLED_STRIP, SIDE, WALL])
    mapping = map_preparations(before, after, "p2")
    assert rows(mapping, "bodies")[1] == _matched(1, "tag", [1])
    assert rows(mapping, "faces")[1] == _matched(1, "tag", [1])
    # From one defeatured preparation to another of the same step, everything stays.
    same = map_preparations(before, before, "p2")
    assert all(r["by"] == "tag" for k in ("bodies", "faces") for r in same[k])


def test_a_removed_face_is_never_taken_for_a_look_alike() -> None:
    # A face of the wall's size within the tolerance of its centre is left in the new model.
    shift = 0.4 * CENTRE_TOL * 3.0
    alike = {**WALL, "tag": 4, "centroid": [1.5 + shift, 0.5, 0.025]}
    alike["fingerprint"] = {**WALL["fingerprint"], "centre": alike["centroid"]}
    before = topology([HOLED_BLOCK], [HOLED_STRIP, SIDE, WALL])
    after = topology([{**BLOCK, "faces": [1, 2, 4]}], [STRIP, SIDE, alike])
    assert rows(map_preparations(before, after, "p1"), "faces")[3]["status"] == "matched"
    changed = map_preparations(before, {**after, "changes": [defeatured()]}, "p1")
    assert rows(changed, "faces")[3]["status"] == "unmatched"


def test_a_record_that_fits_two_entities_is_followed_by_neither() -> None:
    # Two bodies touching over the strip, each with a face of its own there; the step filled the
    # first body's face. The second body's face, at the same place, must not follow it.
    other = {**SIDE, "tag": 9, "bodies": [2]}
    twin = {**HOLED_STRIP, "tag": 8, "bodies": [2]}
    second = body(2, [1.0, 0.5, -0.5], 2.0, [8, 9])
    before = topology([HOLED_BLOCK, second], [HOLED_STRIP, SIDE, WALL, twin, other])
    after = topology([BLOCK, second], [STRIP, SIDE, twin, other])
    faces = rows(map_preparations(before, {**after, "changes": [defeatured()]}, "p1"), "faces")
    assert faces[8] == _matched(8, "tag", [8])
    assert faces[1]["status"] == "unmatched"


def test_faces_a_step_joined_are_left_to_the_merges() -> None:
    before = topology([{**BLOCK, "faces": [2, 5, 6]}], [SIDE, LEFT, RIGHT])
    after = topology([BLOCK], [STRIP, SIDE])
    joined = {
        "step": "defeature-1",
        "bodies": [],
        "faces": [
            {"was": recorded(LEFT), "became": [recorded(STRIP)]},
            {"was": recorded(RIGHT), "became": [recorded(STRIP)]},
        ],
        "edges": [],
    }
    faces = rows(map_preparations(before, {**after, "changes": [joined]}, "p1"), "faces")
    assert faces[5] == _matched(5, "merged", [1]) and faces[6] == _matched(6, "merged", [1])


def test_a_face_a_step_divided_and_trimmed_is_found_as_its_pieces() -> None:
    # A fix of interferences (M22.13) sinks a bar 0.2 wide across the strip: the strip is cut in
    # two and loses the groove, so its pieces do not add up to it; the record says what they are.
    left, right = face(5, (0, 0, 0, 0.9, 1, 0), [1]), face(6, (1.1, 0, 0, 2, 1, 0), [1])
    before = topology([BLOCK], [STRIP, SIDE])
    grooved = {**holed(BLOCK, 1.8, [1.0, 0.5, 0.5]), "faces": [2, 5, 6]}
    after = topology([grooved], [SIDE, left, right])
    divided = {
        "step": "fix-interferences-1",
        "bodies": [{"was": recorded(BLOCK), "became": [recorded(grooved)]}],
        "faces": [{"was": recorded(STRIP), "became": [recorded(left), recorded(right)]}],
        "edges": [],
    }
    assert rows(map_preparations(before, after, "p1"), "faces")[1]["status"] == "unmatched"
    faces = rows(map_preparations(before, {**after, "changes": [divided]}, "p1"), "faces")
    assert faces[1] == _matched(1, "pieces", [5, 6])
    assert faces[2] == _matched(2, "tag", [2])


def scaled(item: dict[str, Any], factor: float) -> dict[str, Any]:
    """``item`` of a hand topology scaled about the origin: lengths, areas and volumes."""
    power, key = (3, "volume") if "volume" in item else (2, "area")
    fp = item["fingerprint"]
    out = {
        **item,
        key: item[key] * factor**power,
        "fingerprint": {
            **fp,
            "centre": [c * factor for c in fp["centre"]],
            "size": fp["size"] * factor**power,
        },
    }
    if "bbox" in item:
        out["bbox"] = [v * factor for v in item["bbox"]]
    if "centroid" in item:
        out["centroid"] = [c * factor for c in item["centroid"]]
    if "radius" in item:
        out["radius"] = item["radius"] * factor
    return out


def test_a_scaled_model_keeps_every_entity_by_the_scale_record() -> None:
    # M20.14, ADR-306: a scale step's record is its factor; without it nothing is where it was.
    before = topology([BLOCK], [STRIP, SIDE, WALL])
    after = topology(
        [scaled(BLOCK, 25.4)],
        [scaled(STRIP, 25.4), scaled(SIDE, 25.4), scaled(WALL, 25.4)],
        size=3.0 * 25.4,
    )
    plain = map_preparations(before, after, "p1")
    assert all(r["status"] == "unmatched" for k in ("bodies", "faces") for r in plain[k])
    record = {"step": "scale-1", "factor": 25.4}
    mapping = map_preparations(before, {**after, "changes": [record]}, "p1")
    assert all(
        r == _matched(r["tag"], "tag", [r["tag"]]) for k in ("bodies", "faces") for r in mapping[k]
    )
    # Taken back, the scaled model's entities are scaled back.
    back = map_preparations({**after, "changes": [record]}, before, "p2")
    assert all(
        r == _matched(r["tag"], "tag", [r["tag"]]) for k in ("bodies", "faces") for r in back[k]
    )


def test_a_scale_after_a_defeature_is_followed_in_order() -> None:
    # The hole taken out, then the model doubled: back through both, the holed face is the strip.
    before = topology([HOLED_BLOCK], [HOLED_STRIP, SIDE, WALL])
    after = topology([scaled(BLOCK, 2.0)], [scaled(STRIP, 2.0), scaled(SIDE, 2.0)], size=6.0)
    changes = [defeatured(), {"step": "scale-1", "factor": 2.0}]
    faces = rows(map_preparations(before, {**after, "changes": changes}, "p1"), "faces")
    assert faces[1] == _matched(1, "tag", [1]) and faces[2] == _matched(2, "tag", [2])
    assert faces[3]["status"] == "unmatched"


def scaled_topology(topology: dict[str, Any], factor: float, step: str) -> dict[str, Any]:
    """A topology.json as a scale step by ``factor`` about the origin leaves it, with its record."""
    power = {"bodies": 3, "faces": 2, "edges": 1}
    measure = {"bodies": "volume", "faces": "area", "edges": "length"}

    def one(row: dict[str, Any], kind: str) -> dict[str, Any]:
        out = dict(row)
        if row.get(measure[kind]) is not None:
            out[measure[kind]] = row[measure[kind]] * factor ** power[kind]
        for key in ("bbox", "centroid"):
            if row.get(key) is not None:
                out[key] = [v * factor for v in row[key]]
        if row.get("radius") is not None:
            out["radius"] = row["radius"] * factor
        fp = row.get("fingerprint")
        if fp is not None:
            out["fingerprint"] = {
                **fp,
                "centre": [c * factor for c in fp["centre"]],
                "size": fp["size"] * factor ** power[kind],
            }
        return out

    return {
        **topology,
        "size": topology["size"] * factor,
        "bbox": [v * factor for v in topology["bbox"]],
        **{kind: [one(r, kind) for r in topology.get(kind) or []] for kind in power},
        "changes": [*(topology.get("changes") or []), {"step": step, "factor": factor}],
    }


@pytest.mark.parametrize("factor", [0.001, 1 / 25.4, 25.4, 1000.0])
def test_a_scale_before_a_split_changes_no_row_of_the_mapping(factor: float) -> None:
    # Second read of M20.14: the matcher's tolerances are fractions of the diagonal, which was the
    # larger of the two preparations' sizes; after a scale down that is the old model's, a
    # thousand times the new one's, and the faces the split cut were left unmatched. Compared where
    # the new preparation has its entities, the old size is followed through the scale record.
    case = json.loads((FIXTURES / "remapping-plate.json").read_text())
    split = scaled_topology(case["split"], factor, "scale-1")
    assert map_preparations(case["import"], split, "import") == case["split-mapping"]
    assert map_preparations(split, case["import"], "split") == case["merge-mapping"]


@pytest.mark.parametrize("factor", [0.001, 1 / 25.4, 25.4, 1000.0])
def test_a_defeature_record_is_followed_across_a_scale_either_way(factor: float) -> None:
    # The defeature's own record is at the size of the model it changed, a thousand times the
    # scaled one's or a thousandth of it: followed back (the defeatured block onto the import
    # scaled) and forward (the import onto the defeatured block scaled), every row is the
    # unscaled fixture's.
    case = json.loads((FIXTURES / "remapping-defeature.json").read_text())
    imported = scaled_topology(case["import"], factor, "scale-1")
    assert map_preparations(case["prepared"], imported, "prepared") == case["back"]
    prepared = scaled_topology(case["prepared"], factor, "scale-2")
    assert map_preparations(case["import"], prepared, "import") == case["forward"]


def _matched(tag: int, by: str, tags: list[int]) -> dict[str, Any]:
    return {"tag": tag, "status": "matched", "by": by, "tags": tags, "candidates": []}


def test_counted_counts_each_kind_by_status() -> None:
    before = topology([BLOCK], [STRIP, SIDE])
    after = topology([{**BLOCK, "faces": [2]}], [SIDE])
    assert counted(map_preparations(before, after, "p1")) == {
        "fromPreparationId": "p1",
        "bodies": {"matched": 1, "ambiguous": 0, "unmatched": 0},
        "faces": {"matched": 1, "ambiguous": 0, "unmatched": 1},
        "edges": {"matched": 0, "ambiguous": 0, "unmatched": 0},
    }


# ---- the job's part -----------------------------------------------------------------------------


class _Files:
    """The job's files from a folder: downloads copied out of it, uploads kept by name."""

    def __init__(self, source: Path, work: Path) -> None:
        self.source, self.work = source, work
        self.uploaded: dict[str, Any] = {}

    def download(self, name: str) -> Path:
        path = self.work / name
        path.write_bytes((self.source / name).read_bytes())
        return path

    def upload(self, name: str, path: Path) -> None:
        self.uploaded[name] = json.loads(path.read_text())


def test_the_job_maps_each_source_and_uploads_its_mapping(tmp_path: Path) -> None:
    case = json.loads((FIXTURES / "remapping-plate.json").read_text())
    (tmp_path / "in").mkdir()
    (tmp_path / "in" / "source-0.json").write_text(json.dumps(case["import"]))
    (tmp_path / "in" / "source-1.json").write_text(json.dumps(case["split"]))
    new = tmp_path / "out" / "topology.json"
    new.parent.mkdir()
    new.write_text(json.dumps(case["split"]))
    files = _Files(tmp_path / "in", tmp_path / "out")
    sources = [
        PrepareSource(preparation_id="first", folder=None),
        PrepareSource(preparation_id="second", folder="preparations/j"),
    ]
    summaries = map_from_sources(sources, new, cast(Files, files), JobContext())
    assert [s["fromPreparationId"] for s in summaries] == ["first", "second"]
    assert sorted(files.uploaded) == ["mapping-0.json", "mapping-1.json"]
    mapping = files.uploaded["mapping-0.json"]
    PreparationMapping.model_validate(mapping)
    assert mapping == {**case["split-mapping"], "fromPreparationId": "first"}
    assert summaries[0] == counted(mapping)
    # The new preparation mapped from itself keeps every tag.
    assert all(
        r["by"] == "tag"
        for k in ("bodies", "faces", "edges")
        for r in files.uploaded["mapping-1.json"][k]
    )


def test_a_source_that_is_not_a_topology_is_a_platform_fault(tmp_path: Path) -> None:
    (tmp_path / "source-0.json").write_text('{"faces": "none"}')
    new = tmp_path / "topology.json"
    new.write_text(json.dumps(topology([BLOCK], [STRIP, SIDE])))
    files = _Files(tmp_path, tmp_path)
    with pytest.raises(JobFailure) as failure:
        map_from_sources(
            [PrepareSource(preparation_id="first", folder=None)],
            new,
            cast(Files, files),
            JobContext(),
        )
    assert failure.value.category == "platform_fault" and "first" in failure.value.message


# ---- the preparation cases of SPEC 19.5, through the engine ----------------------------------


@pytest.fixture(scope="module")
def engine_cases(tmp_path_factory: pytest.TempPathFactory) -> dict[str, dict[str, Any]]:
    """Each model imported and split: name -> its topologies and the mappings of the split and of
    the split taken back."""
    from tests.test_prepare import _write, plate, two_blocks

    folder = tmp_path_factory.mktemp("remapping")
    found: dict[str, dict[str, Any]] = {}
    for name, build, cut_x in (("plate", plate, 0.05), ("blocks", two_blocks, 0.025)):
        step = _write(folder / f"{name}.step", build)
        importing.import_geometry(step, folder / name / "import", None)
        imported = json.loads((folder / name / "import" / "topology.json").read_text())
        # The body the plane cuts: the plate, or the base block of the two (x from 0 to 50 mm).
        cut = min(imported["bodies"], key=lambda b: b["fingerprint"]["centre"][0])
        fp = cut["fingerprint"]
        step_data = {
            "id": "split-1",
            "kind": "split",
            "body": {
                "tag": cut["tag"],
                "fingerprint": {"centre": fp["centre"], "size": fp["size"], "type": "solid"},
            },
            "point": [cut_x, fp["centre"][1], fp["centre"][2]],
            "normal": [1.0, 0.0, 0.0],
            "keep": "both",
        }
        preparing.prepare_geometry(
            step, folder / name / "split", None, {"version": 1, "steps": [step_data]}, preview=False
        )
        split = json.loads((folder / name / "split" / "topology.json").read_text())
        found[name] = {
            "import": imported,
            "split": split,
            "split-mapping": map_preparations(imported, split, "import"),
            "merge-mapping": map_preparations(split, imported, "split"),
        }
        if os.environ.get("CLEARFEA_WRITE_FIXTURES") == "1":
            (FIXTURES / f"remapping-{name}.json").write_text(
                json.dumps(found[name], separators=(",", ":")) + "\n"
            )
    return found


@pytest.mark.parametrize("name", ["plate", "blocks"])
def test_the_fixtures_are_the_matchers_mappings_of_their_topologies(name: str) -> None:
    case = json.loads((FIXTURES / f"remapping-{name}.json").read_text())
    assert map_preparations(case["import"], case["split"], "import") == case["split-mapping"]
    assert map_preparations(case["split"], case["import"], "split") == case["merge-mapping"]


@pytest.mark.parametrize("name", ["plate", "blocks"])
def test_the_engine_maps_as_the_fixtures_say(
    name: str, engine_cases: dict[str, dict[str, Any]]
) -> None:
    stored = json.loads((FIXTURES / f"remapping-{name}.json").read_text())
    made = engine_cases[name]
    for key in ("split-mapping", "merge-mapping"):
        assert counted(made[key]) == counted(stored[key])
        assert made[key] == stored[key]


def test_a_split_plate_maps_each_face_to_its_pieces(
    engine_cases: dict[str, dict[str, Any]],
) -> None:
    case = engine_cases["plate"]
    split, back = case["split-mapping"], case["merge-mapping"]
    # The plate became two bodies of 50 and 150 cm^3; each of the four faces the plane crossed
    # became two pieces, the two ends stayed one face each, and nothing is ambiguous or lost.
    assert rows(split, "bodies")[1]["by"] == "pieces" and len(rows(split, "bodies")[1]["tags"]) == 2
    by = [r["by"] for r in split["faces"]]
    assert (
        by.count("pieces") == 4
        and len(by) == 6
        and "ambiguous" not in [r["status"] for r in split["faces"]]
    )
    volumes = sorted(b["volume"] for b in case["split"]["bodies"])
    assert volumes == pytest.approx([50e-6, 150e-6], rel=1e-9)
    # Taken back, every piece is matched to the face it was cut from; only the two cut faces,
    # which no longer exist, are unmatched.
    unmatched = [r for r in back["faces"] if r["status"] == "unmatched"]
    assert len(unmatched) == 2
    faces = {f["tag"]: f for f in case["split"]["faces"]}
    assert all(abs(faces[r["tag"]]["centroid"][0] - 0.05) < 1e-9 for r in unmatched)
    assert all(
        r["by"] in ("merged", "fingerprint", "tag")
        for r in back["faces"]
        if r["status"] == "matched"
    )
    # Every piece goes back to the face it came from.
    for row in split["faces"]:
        for piece in row["tags"]:
            assert rows(back, "faces")[piece]["tags"] == [row["tag"]]


def test_two_blocks_keep_their_contact_through_a_split(
    engine_cases: dict[str, dict[str, Any]],
) -> None:
    case = engine_cases["blocks"]
    split = case["split-mapping"]
    # The touching faces of the base and the lug are each found on their own block, so the bond
    # between them becomes the bond between the same two faces of the new preparation.
    [bond] = case["import"]["bonds"]
    images = [rows(split, "faces")[t]["tags"] for t in bond["faces"]]
    assert all(len(i) == 1 for i in images)
    assert sorted(i[0] for i in images) in [sorted(b["faces"]) for b in case["split"]["bonds"]]
    assert all(r["status"] == "matched" for k in ("bodies", "faces", "edges") for r in split[k])


# ---- the defeature and merge-faces cases of SPEC 19.5 (M20.10i, ADR-294) ------------------------


def holed_block(o: Any) -> None:
    # A 40 x 20 x 10 mm block with a 4 mm hole through it at (30, 10).
    block = o.addBox(0, 0, 0, 40, 20, 10)
    hole = o.addCylinder(30, 10, -1, 0, 0, 12, 2)
    o.cut([(3, block)], [(3, hole)])


CHANGED_CASES = ("defeature", "merge-faces", "face-split", "scale", "fix-interferences")


def _top_split(imported: dict[str, Any]) -> dict[str, Any]:
    """The plate's top (z = 10 mm) split along x = 50 mm, a patch for a load (M20.14)."""
    [top] = [f for f in imported["faces"] if abs(f["centroid"][2] - 0.01) < 1e-9]
    fp = top["fingerprint"]
    return {
        "id": "face-split-1",
        "kind": "face_split",
        "faces": [
            {"tag": top["tag"], "fingerprint": {k: fp[k] for k in ("centre", "size", "type")}}
        ],
        "point": [0.05, 0.0, 0.0],
        "normal": [1.0, 0.0, 0.0],
    }


@pytest.fixture(scope="module")
def changed_cases(tmp_path_factory: pytest.TempPathFactory) -> dict[str, dict[str, Any]]:
    """The holed block with its hole defeatured, the corpus's block with three strip faces
    merged, the plate with its top split for a load, two bonded blocks scaled by 2 (M20.14),
    and E-17's two crossing blocks with their interference fixed (M22.13): name -> the import's
    topology, the preparation's, and the mapping each way."""
    from tests.test_fix_interferences import crossing
    from tests.test_prepare import _write, plate, two_blocks

    folder = tmp_path_factory.mktemp("changed")
    corpus = Path(__file__).resolve().parents[2] / "verification" / "corpus"
    models: dict[str, tuple[Path, Any]] = {
        "defeature": (
            _write(folder / "holed.step", holed_block),
            {
                "id": "defeature-1",
                "kind": "defeature",
                "feature": "holes",
                "maxSize": 0.005,
                "bodies": [],
                "faces": [],
            },
        ),
        "merge-faces": (
            corpus / "G" / "G03_block_strip_faces.step",
            {"id": "merge-faces-1", "kind": "merge_faces", "maxWidth": 5e-6},
        ),
        "face-split": (_write(folder / "plate.step", plate), _top_split),
        "scale": (
            _write(folder / "two-blocks.step", two_blocks),
            {"id": "scale-1", "kind": "scale", "factor": 2.0},
        ),
        "fix-interferences": (
            _write(folder / "crossing.step", crossing),
            {"id": "fix-interferences-1", "kind": "fix_interferences", "bodies": []},
        ),
    }
    found: dict[str, dict[str, Any]] = {}
    for name, (step, data) in models.items():
        importing.import_geometry(step, folder / name / "import", None)
        imported = json.loads((folder / name / "import" / "topology.json").read_text())
        made = data(imported) if callable(data) else data
        preparing.prepare_geometry(
            step, folder / name / "prepared", None, {"version": 1, "steps": [made]}, preview=False
        )
        prepared = json.loads((folder / name / "prepared" / "topology.json").read_text())
        found[name] = {
            "import": imported,
            "prepared": prepared,
            "forward": map_preparations(imported, prepared, "import"),
            "back": map_preparations(prepared, imported, "prepared"),
        }
        if os.environ.get("CLEARFEA_WRITE_FIXTURES") == "1":
            (FIXTURES / f"remapping-{name}.json").write_text(
                json.dumps(found[name], separators=(",", ":")) + "\n"
            )
    return found


@pytest.mark.parametrize("name", CHANGED_CASES)
def test_the_changed_fixtures_are_the_matchers_mappings(name: str) -> None:
    case = json.loads((FIXTURES / f"remapping-{name}.json").read_text())
    assert map_preparations(case["import"], case["prepared"], "import") == case["forward"]
    assert map_preparations(case["prepared"], case["import"], "prepared") == case["back"]


@pytest.mark.parametrize("name", CHANGED_CASES)
def test_the_engine_changes_the_models_as_the_fixtures_say(
    name: str, changed_cases: dict[str, dict[str, Any]]
) -> None:
    stored = json.loads((FIXTURES / f"remapping-{name}.json").read_text())
    made = changed_cases[name]
    for key in ("forward", "back"):
        assert counted(made[key]) == counted(stored[key])
        assert made[key] == stored[key]


def test_a_defeatured_hole_takes_only_its_own_wall_and_edges_away(
    changed_cases: dict[str, dict[str, Any]],
) -> None:
    case = changed_cases["defeature"]
    imported, prepared = case["import"], case["prepared"]
    forward, back = case["forward"], case["back"]
    [wall] = [f for f in imported["faces"] if f["type"] == "cylinder"]
    # The hole's wall and its three edges (two circles and the seam) go; the body, and every
    # other face and edge, the top and the bottom it was cut from among them, are matched.
    assert [r["tag"] for r in forward["faces"] if r["status"] != "matched"] == [wall["tag"]]
    assert len([r for r in forward["edges"] if r["status"] != "matched"]) == 3
    assert rows(forward, "bodies")[1]["status"] == "matched"
    faces = {f["tag"]: f for f in prepared["faces"]}
    for row in forward["faces"]:
        old = next(f for f in imported["faces"] if f["tag"] == row["tag"])
        if row["status"] == "matched" and abs(old["centroid"][2] - 0.005) > 1e-9:
            # The top and the bottom: now whole 40 x 20 mm faces.
            [tag] = row["tags"]
            assert faces[tag]["area"] == pytest.approx(800e-6, rel=1e-9)
    # Taken back, everything of the defeatured block is found again.
    assert all(r["status"] == "matched" for k in ("bodies", "faces", "edges") for r in back[k])
    assert len(prepared.get("changes") or []) == 1


def test_merged_strips_go_and_the_faces_beside_them_stay(
    changed_cases: dict[str, dict[str, Any]],
) -> None:
    case = changed_cases["merge-faces"]
    forward, back = case["forward"], case["back"]
    strips = sorted(f["tag"] for f in case["import"]["smallFeatures"] if f["kind"] != "short_edge")
    # The step and the chamfer strip go; the tangent sliver is joined to the nose's cylinder.
    gone = [r["tag"] for r in forward["faces"] if r["status"] == "unmatched"]
    merged = [r["tag"] for r in forward["faces"] if r["by"] == "merged"]
    assert sorted(gone + [t for t in merged if t in strips]) == strips
    assert all(r["status"] != "ambiguous" for k in ("bodies", "faces", "edges") for r in forward[k])
    assert rows(forward, "bodies")[1]["by"] == "tag"
    # Virtual topology records no changes: the faces beside the strips moved by microns.
    assert "changes" not in case["prepared"]
    assert all(r["status"] == "matched" for k in ("bodies", "faces", "edges") for r in back[k])


def test_a_split_face_is_matched_by_its_two_pieces_and_joined_again_when_taken_back(
    changed_cases: dict[str, dict[str, Any]],
) -> None:
    case = changed_cases["face-split"]
    forward, back = case["forward"], case["back"]
    [top] = [f for f in case["import"]["faces"] if abs(f["centroid"][2] - 0.01) < 1e-9]
    pieces = sorted(
        f["tag"] for f in case["prepared"]["faces"] if abs(f["centroid"][2] - 0.01) < 1e-9
    )
    # The top is matched by its two pieces; every other face, and the body, as it was.
    assert rows(forward, "faces")[top["tag"]] == {
        "tag": top["tag"],
        "status": "matched",
        "by": "pieces",
        "tags": pieces,
        "candidates": [],
    }
    assert all(r["status"] == "matched" for k in ("bodies", "faces", "edges") for r in forward[k])
    assert [r["by"] for r in forward["bodies"]] == ["tag"]
    # Taken back, both pieces are the top again.
    for piece in pieces:
        assert rows(back, "faces")[piece]["by"] == "merged"
        assert rows(back, "faces")[piece]["tags"] == [top["tag"]]
    assert "changes" not in case["prepared"]


def test_a_model_scaled_by_two_keeps_every_assignment_by_its_tag_both_ways(
    changed_cases: dict[str, dict[str, Any]],
) -> None:
    # SPEC 19.5's scale case (M20.14): every length doubled, so no entity is where it was; the
    # record of the factor has the matcher find every body, face and edge by its tag, and the
    # mapping report lists every assignment as matched.
    case = changed_cases["scale"]
    imported, prepared = case["import"], case["prepared"]
    assert prepared["changes"] == [{"step": "scale-1", "factor": 2.0}]
    assert prepared["size"] == pytest.approx(2 * imported["size"], rel=1e-12)
    for mapping in (case["forward"], case["back"]):
        for kind in ("bodies", "faces", "edges"):
            assert len(mapping[kind]) == len(imported[kind])
            assert all(r["status"] == "matched" and r["by"] == "tag" for r in mapping[kind])
            assert all(r["tags"] == [r["tag"]] for r in mapping[kind])


def test_fixed_interferences_keep_the_larger_blocks_faces_and_the_top_by_its_record(
    changed_cases: dict[str, dict[str, Any]],
) -> None:
    # SPEC 19.5's fix-interferences case (M22.13, ADR-333): E-17's two blocks, the second sunk
    # 1 mm into the first's top. The larger keeps its six faces, its top by the step's record
    # (a hole cut where the smaller stands); the smaller keeps its top and bottom as they were
    # and its four sides as the two pieces the imprint cut each into; nothing is ambiguous.
    case = changed_cases["fix-interferences"]
    imported, prepared, forward = case["import"], case["prepared"], case["forward"]
    [record] = prepared["changes"]
    assert record["step"] == "fix-interferences-1"
    assert [b["became"][0]["size"] for b in record["bodies"]] == [pytest.approx(7.8e-6, rel=1e-9)]
    assert [f["became"][0]["size"] for f in record["faces"]] == [pytest.approx(6e-4, rel=1e-9)]
    larger, smaller = (next(b for b in imported["bodies"] if b["tag"] == t) for t in (1, 2))
    faces = rows(forward, "faces")
    assert all(
        faces[t]["status"] == "matched" and len(faces[t]["tags"]) == 1 for t in larger["faces"]
    )
    assert sorted(faces[t]["by"] for t in smaller["faces"]).count("pieces") == 4
    assert all(r["status"] == "matched" for k in ("bodies", "faces", "edges") for r in forward[k])
    # Taken back, the pocket's five faces were never faces of the import's model.
    assert [r["status"] for r in case["back"]["faces"]].count("unmatched") == 5


# ---- second read of M20.3d: a look-alike is never taken for an entity --------------------------


def _split(step: Path, out: Path, body: dict[str, Any], x: float) -> dict[str, Any]:
    """The preparation of ``step`` that splits ``body`` by the plane x = ``x`` (metres)."""
    fp = body["fingerprint"]
    preparing.prepare_geometry(
        step,
        out,
        None,
        {
            "version": 1,
            "steps": [
                {
                    "id": "split-1",
                    "kind": "split",
                    "body": {
                        "tag": body["tag"],
                        "fingerprint": {
                            "centre": fp["centre"],
                            "size": fp["size"],
                            "type": "solid",
                        },
                    },
                    "point": [x, fp["centre"][1], fp["centre"][2]],
                    "normal": [1.0, 0.0, 0.0],
                    "keep": "both",
                }
            ],
        },
        preview=False,
    )
    return cast(dict[str, Any], json.loads((out / "topology.json").read_text()))


def _at_the_same_place(old: dict[str, Any], new: dict[str, Any], mapping: dict[str, Any]) -> list:
    """Every one-to-one match whose new entity is not where the old one was, to 1e-9 m."""
    wrong = []
    for kind in ("bodies", "faces", "edges"):
        before = {e["tag"]: e for e in old[kind]}
        after = {e["tag"]: e for e in new[kind]}
        for row in mapping[kind]:
            if row["status"] == "matched" and row["by"] in ("tag", "fingerprint", "name"):
                a = before[row["tag"]]["fingerprint"]["centre"]
                b = after[row["tags"][0]]["fingerprint"]["centre"]
                if sum((x - y) ** 2 for x, y in zip(a, b, strict=True)) ** 0.5 > 1e-9:
                    wrong.append((kind, row["tag"], row["by"], row["tags"]))
    return wrong


def test_a_thin_sheets_faces_keep_their_places_when_another_body_is_split(tmp_path: Path) -> None:
    """A 1 mm sheet in a 2 m model: its top and bottom faces are within the engine's centre
    tolerance (0.1 % of the diagonal) of each other. Splitting another body renumbers them; the old
    top face's tag is then the new bottom face's, which fits it loosely. It must find its own top
    face, at the very same place, not the face its tag now names."""
    from tests.test_prepare import _write

    def model(o: Any) -> None:
        sphere = o.addSphere(0, 0, 0, 50)
        cutter = o.addBox(-60, -60, -60, 120, 120, 60)
        o.cut([(3, sphere)], [(3, cutter)])  # a hemisphere above z = 0
        sheet = o.addBox(0, 300, 0, 2000, 1000, 1)
        hole = o.addCylinder(500, 800, -1, 0, 0, 3, 50)
        o.cut([(3, sheet)], [(3, hole)])

    step = _write(tmp_path / "sheet.step", model)
    importing.import_geometry(step, tmp_path / "import", None)
    imported = json.loads((tmp_path / "import" / "topology.json").read_text())
    hemisphere = min(imported["bodies"], key=lambda b: b["fingerprint"]["centre"][1])
    split = _split(step, tmp_path / "split", hemisphere, 0.0)
    mapping = map_preparations(imported, split, "import")
    # The sheet's faces were renumbered, so a tag rule alone would have moved them.
    sheet_faces = [f for f in imported["faces"] if f["fingerprint"]["centre"][1] > 0.1]
    renamed = {f["tag"] for f in split["faces"]} & {f["tag"] for f in sheet_faces}
    assert renamed, "the split no longer renumbers the sheet's faces: the case tests nothing"
    assert _at_the_same_place(imported, split, mapping) == []
    targets = [t for r in mapping["faces"] for t in r["tags"]]
    assert len(targets) == len(set(targets))
    assert all(r["status"] == "matched" for k in ("bodies", "faces") for r in mapping[k])


def test_a_sliver_cut_off_a_body_is_matched_as_one_of_its_pieces(tmp_path: Path) -> None:
    """A plate split 0.3 mm from its end: its large piece fits it within 1 %, but the two pieces
    make it up exactly, so the body and each face the plane crossed are matched to both, the
    sliver keeps its material and its strips, and the end face is found on the sliver."""
    from tests.test_prepare import _write, plate

    step = _write(tmp_path / "plate.step", plate)
    importing.import_geometry(step, tmp_path / "import", None)
    imported = json.loads((tmp_path / "import" / "topology.json").read_text())
    split = _split(step, tmp_path / "split", imported["bodies"][0], 0.0003)
    mapping = map_preparations(imported, split, "import")
    [plate_row] = mapping["bodies"]
    assert plate_row["by"] == "pieces" and len(plate_row["tags"]) == 2
    by = sorted(r["by"] for r in mapping["faces"])
    assert by.count("pieces") == 4 and all(r["status"] == "matched" for r in mapping["faces"])
    # Every new face but the two cut faces at x = 0.3 mm comes from an old one.
    faces = {f["tag"]: f for f in split["faces"]}
    reached = {t for r in mapping["faces"] for t in r["tags"]}
    left = [t for t in faces if t not in reached]
    assert len(left) == 2 and all(abs(faces[t]["centroid"][0] - 0.0003) < 1e-9 for t in left)
    # Taken back, both pieces of each face are joined into it again.
    back = map_preparations(split, imported, "split")
    assert all(r["by"] == "merged" for r in back["bodies"])
    assert sorted(r["status"] for r in back["faces"]).count("unmatched") == 2


def test_two_entities_that_fit_only_one_are_both_ambiguous() -> None:
    """Two faces 1 mm apart in a 3 m model both fit the one face left near them; neither is at its
    place, so neither is sure, and both are left to the user."""
    near = face(1, (0, 0, 0, 1, 1, 0), [1])
    other = face(2, (0, 0, 0.001, 1, 1, 0.001), [1])
    # The one new face, halfway: 0.5 mm from each, within 0.1 % of the 3 m diagonal.
    middle = face(7, (0, 0, 0.0005, 1, 1, 0.0005), [1])
    faces = rows(
        map_preparations(topology([BLOCK], [near, other]), topology([BLOCK], [middle]), "p1"),
        "faces",
    )
    for tag in (1, 2):
        assert faces[tag] == {
            "tag": tag,
            "status": "ambiguous",
            "by": None,
            "tags": [],
            "candidates": [7],
        }
