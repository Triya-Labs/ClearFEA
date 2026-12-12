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
