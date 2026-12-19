# SPDX-License-Identifier: AGPL-3.0-or-later
"""A body that is in the file twice in the same place (SPEC 3.2's interferences row; M22.14,
ADR-341).

A body copied onto itself in CAD imports as two bodies, meshes, and is bonded to its copy on every
face: the part is twice as heavy and twice as stiff. The engine finds the overlap and then names
each of its two bodies by the body of the model with its volume and centre, the first it comes to,
so it names the first copy twice ("bodies 1 and 1") and gives the first copy the overlaps of the
second. The check's row names both bodies of every pair, says of a copy that it is one, and a
Suppress body step that takes the copy out leaves a model with no interference.

The hand values: a 20 x 20 x 20 mm block is 8000 mm^3, so two in one place share 8000 mm^3, the
whole of each. A 10 x 10 x 10 mm block sunk 2 mm into their top shares 10 x 10 x 2 = 200 mm^3
with each of them.
"""

import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.prep import importing, preparing
from clearfea_worker.prep.report import _overlapping

from .test_prepare import MM3, _write, recipe, target

# ---- the row's reading of the engine's report (no engine) ---------------------------------------


def body(tag: int, at: float = 0.0, side: float = 0.02, **changed: Any) -> dict[str, Any]:
    """A cube of the engine's report: ``side`` metres, its corner at (at, 0, 0)."""
    row = {
        "tag": tag,
        "volume": side**3,
        "area": 6 * side**2,
        "centroid": [at + side / 2, side / 2, side / 2],
        "bbox": [at, 0.0, 0.0, at + side, side, side],
    }
    return {**row, **changed}


def overlap(a: int, b: int, volume: float) -> dict[str, Any]:
    return {"kind": "overlap", "body_a": a, "body_b": b, "volume": volume, "face_tags": []}


def pairs(bodies: list[dict[str, Any]], *rows: dict[str, Any]) -> list[tuple[int, int, bool]]:
    report = {"bodies": bodies, "interfaces": list(rows), "diagonal": 0.05}
    return [(a, b, copy) for a, b, copy, _ in _overlapping(report)]


def test_a_row_of_one_body_is_read_as_the_body_and_its_copy() -> None:
    assert pairs([body(1), body(2)], overlap(1, 1, 8e-6)) == [(1, 2, True)]
    # Three in one place: the engine's three rows all name the first, and each pair is said once.
    three = [body(1), body(2), body(3)]
    assert pairs(three, *[overlap(1, 1, 8e-6)] * 3) == [(1, 2, True), (1, 3, True), (2, 3, True)]
    # The copy is found whatever its tag, and a block elsewhere of the same size is no copy.
    assert pairs([body(1), body(2, at=0.03), body(3)], overlap(1, 1, 8e-6)) == [(1, 3, True)]


def test_an_overlap_with_a_copied_body_is_an_overlap_with_each_copy() -> None:
    small = body(3, at=0.005, side=0.01)
    found = pairs([body(1), body(2), small], overlap(1, 1, 8e-6), overlap(1, 3, 2e-7))
    assert found == [(1, 2, True), (1, 3, False), (2, 3, False)]


def test_two_bodies_that_overlap_are_named_as_before() -> None:
    assert pairs([body(1), body(2, at=0.01)], overlap(1, 2, 4e-6)) == [(1, 2, False)]
    # The same pair twice is one finding; a contact is none.
    contact = {"kind": "contact", "body_a": 1, "body_b": 2}
    twice = [overlap(1, 2, 4e-6), overlap(1, 2, 4e-6), contact]
    assert pairs([body(1), body(2, at=0.01)], *twice) == [(1, 2, False)]


def test_bodies_alike_in_volume_and_centre_only_are_named_and_not_called_copies() -> None:
    # A 20 mm cube and a body of its volume and centre with another box and area (the engine
    # cannot tell them apart; they are not one body twice).
    other = body(2, area=3e-3, bbox=[-0.005, 0.0, 0.0, 0.025, 0.02, 0.02])
    assert pairs([body(1), other], overlap(1, 1, 5e-6)) == [(1, 2, False)]
    # Nothing to tell the second body by: the one body stays named, alone.
    assert pairs([body(1), body(2, at=0.03)], overlap(1, 1, 5e-6)) == [(1, 1, False)]


# ---- through the engine -------------------------------------------------------------------------


def twins(o: Any) -> None:
    # Two 20 x 20 x 20 mm blocks in the same place.
    o.addBox(0, 0, 0, 20, 20, 20)
    o.addBox(0, 0, 0, 20, 20, 20)


def twins_and_a_block(o: Any) -> None:
    # The twins, and a 10 x 10 x 10 mm block sunk 2 mm into their top.
    twins(o)
    o.addBox(5, 5, 18, 10, 10, 10)


MODELS = {"twins": twins, "twins-and-a-block": twins_and_a_block}


@pytest.fixture(scope="module")
def folder(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return tmp_path_factory.mktemp("duplicate-bodies")


@pytest.fixture(scope="module")
def imported(folder: Path) -> dict[str, tuple[Path, dict[str, Any]]]:
    """Each model's STEP file and its import's topology."""
    # Gmsh is not to be used from two threads at once: the files are written one after another.
    steps = {name: _write(folder / f"{name}.step", build) for name, build in MODELS.items()}

    def one(name: str) -> tuple[str, tuple[Path, dict[str, Any]]]:
        importing.import_geometry(steps[name], folder / "import" / name, None)
        topology = json.loads((folder / "import" / name / "topology.json").read_text())
        return name, (steps[name], topology)

    with ThreadPoolExecutor(2) as pool:
        return dict(pool.map(one, MODELS))


def interferences(topology: dict[str, Any]) -> list[dict[str, Any]]:
    [row] = [r for r in topology["check"]["checks"] if r["check"] == "interferences"]
    return list(row["items"])


def test_the_import_names_both_copies(imported: dict[str, tuple[Path, dict[str, Any]]]) -> None:
    topology = imported["twins"][1]
    assert [b["tag"] for b in topology["bodies"]] == [1, 2]
    [item] = interferences(topology)
    assert item["bodies"] == [1, 2]
    assert item["value"] == pytest.approx(8000 * MM3, rel=1e-9)
    assert item["text"].startswith("Bodies 1 and 2 are the same body in the same place")
    assert "twice as heavy" in item["text"] and "Suppress one of the two" in item["text"]
    # What the Warning before a run reads beside the row: no bond of the two carries an overlap
    # (the copies meet face on face), so the pair is not taken for an interference fit.
    between = [b for b in topology["bonds"] if sorted(b["bodies"]) == [1, 2]]
    assert len(between) == 6 and all(b["overlap"] == 0 for b in between)


def test_a_body_sunk_into_the_copies_overlaps_each(
    imported: dict[str, tuple[Path, dict[str, Any]]],
) -> None:
    items = interferences(imported["twins-and-a-block"][1])
    assert [i["bodies"] for i in items] == [[1, 2], [1, 3], [2, 3]]
    copy, first, second = items
    assert copy["text"].startswith("Bodies 1 and 2 are the same body in the same place")
    for item, words in ((first, "Bodies 1 and 3 overlap"), (second, "Bodies 2 and 3 overlap")):
        assert item["text"].startswith(words) and "Fix interferences" in item["text"]
        assert item["value"] == pytest.approx(200 * MM3, rel=1e-6)


def test_suppressing_the_copy_leaves_one_body_and_no_interference(
    folder: Path, imported: dict[str, tuple[Path, dict[str, Any]]]
) -> None:
    step, topology = imported["twins"]
    fp = topology["bodies"][1]["fingerprint"]
    suppress = {
        "id": "suppress-1",
        "kind": "suppress_body",
        "bodies": [target(2, fp["centre"], fp["size"])],
    }
    out = folder / "prepared"
    made = preparing.prepare_geometry(step, out, None, recipe(suppress))
    [applied] = preparing.document(made.result)["steps"]
    assert applied["status"] == "applied"
    after = json.loads((out / "topology.json").read_text())
    assert [b["volume"] for b in after["bodies"]] == [pytest.approx(8000 * MM3, rel=1e-9)]
    assert interferences(after) == []
    assert after.get("bonds", []) == []
