# SPDX-License-Identifier: AGPL-3.0-or-later
"""Probes of the second read of M22.14 (ADR-341): what the check's interferences row says of
bodies that are, and are not, one body twice in the same place. Every model is written here.

Hand values. A 20 mm cube is 8000 mm^3. A copy of it moved d along x shares (20 - d) x 400 mm^3
with it. The Z section: a 10 x 30 x 10 mm web with a 10 x 10 x 10 mm flange at the foot of one
side and at the head of the other, 5000 mm^3; its mirror image in the web's middle plane has the
same volume, area, centre of mass and box, and shares the web alone with it, 3000 mm^3.
"""

import json
import math
import os
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import pytest

from clearfea_worker.prep import importing

from .test_prepare import MM3, _write


def moved(d: float) -> Any:
    def build(o: Any) -> None:
        o.addBox(0, 0, 0, 20, 20, 20)
        o.addBox(d, 0, 0, 20, 20, 20)

    return build


def sized(s: float, n: int = 2) -> Any:
    def build(o: Any) -> None:
        for _ in range(n):
            o.addBox(0, 0, 0, 20 * s, 20 * s, 20 * s)

    return build


def zed(o: Any, mirror: bool) -> None:
    def x(at: float) -> float:
        return 20 - at if mirror else at

    web = o.addBox(10, 0, 0, 10, 30, 10)
    foot = o.addBox(x(20), 0, 0, 10, 10, 10)
    head = o.addBox(x(0), 20, 0, 10, 10, 10)
    o.fuse([(3, web)], [(3, foot), (3, head)])


def zeds(o: Any) -> None:
    zed(o, False)
    zed(o, True)


def bar_turned(o: Any) -> None:
    # A 20 x 20 x 40 mm bar and its copy turned a quarter about its long axis: the same solid.
    o.addBox(-10, -10, 0, 20, 20, 40)
    copy = o.addBox(-10, -10, 0, 20, 20, 40)
    o.rotate([(3, copy)], 0, 0, 0, 0, 0, 1, math.pi / 2)


def cylinder_turned(o: Any) -> None:
    o.addCylinder(0, 0, 0, 0, 0, 30, 10)
    copy = o.addCylinder(0, 0, 0, 0, 0, 30, 10)
    o.rotate([(3, copy)], 0, 0, 0, 0, 0, 1, math.radians(37))


def crossed(o: Any) -> None:
    # Two identical bars crossed at their middles: one volume, area and centre, two boxes.
    o.addBox(-20, -5, 0, 40, 10, 10)
    o.addBox(-5, -20, 0, 10, 40, 10)


def two_pairs(o: Any) -> None:
    o.addBox(0, 0, 0, 20, 20, 20)
    o.addBox(50, 0, 0, 10, 10, 10)
    o.addBox(0, 0, 0, 20, 20, 20)
    o.addBox(50, 0, 0, 10, 10, 10)


def apart(o: Any) -> None:
    # Identical parts placed apart, and a block sunk 2 mm into the second.
    o.addBox(0, 0, 0, 20, 20, 20)
    o.addBox(40, 0, 0, 20, 20, 20)
    o.addBox(45, 5, 18, 10, 10, 10)


def shells(o: Any) -> None:
    # Concentric tubes that meet at r = 10 mm.
    o.cut([(3, o.addCylinder(0, 0, 0, 0, 0, 30, 10))], [(3, o.addCylinder(0, 0, 0, 0, 0, 30, 5))])
    o.cut([(3, o.addCylinder(0, 0, 0, 0, 0, 30, 15))], [(3, o.addCylinder(0, 0, 0, 0, 0, 30, 10))])


MODELS = {
    "moved-0.0001": moved(1e-4),
    "moved-0.05": moved(0.05),
    "moved-0.5": moved(0.5),
    "tiny": sized(0.001),
    "huge": sized(1000.0),
    "four": sized(1.0, 4),
    "two-pairs": two_pairs,
    "zeds": zeds,
    "bar-turned": bar_turned,
    "cylinder-turned": cylinder_turned,
    "crossed": crossed,
    "apart": apart,
    "shells": shells,
}


#: The models the fast tier imports: one of each reading the row's words hang on. The rest are
#: imported with CLEARFEA_IMPORT_ALL=1, as the engine's wider import test is (`make corpus`), so
#: that the fast tier keeps inside its time.
FAST = ("moved-0.05", "moved-0.5", "four", "zeds", "apart")
EVERY = os.environ.get("CLEARFEA_IMPORT_ALL") == "1"
if not EVERY:
    MODELS = {name: MODELS[name] for name in FAST}


def held(name: str) -> None:
    if name not in MODELS:
        pytest.skip("imported with CLEARFEA_IMPORT_ALL=1")


@pytest.fixture(scope="module")
def items(tmp_path_factory: pytest.TempPathFactory) -> dict[str, list[dict[str, Any]]]:
    folder = tmp_path_factory.mktemp("duplicate-body-probes")
    steps = {name: _write(folder / f"{name}.step", build) for name, build in MODELS.items()}

    def one(name: str) -> tuple[str, list[dict[str, Any]]]:
        importing.import_geometry(steps[name], folder / "import" / name, None)
        topology = json.loads((folder / "import" / name / "topology.json").read_text())
        [row] = [r for r in topology["check"]["checks"] if r["check"] == "interferences"]
        return name, list(row["items"])

    with ThreadPoolExecutor(4) as pool:
        return dict(pool.map(one, MODELS))


COPY = "are the same body in the same place"


@pytest.mark.parametrize(
    "name", ["moved-0.0001", "tiny", "huge", "bar-turned", "cylinder-turned", "moved-0.05"]
)
def test_a_copy_is_said_to_be_one(items: dict[str, list[dict[str, Any]]], name: str) -> None:
    # A copy at any scale, one turned onto itself, and one moved by less than the bond tolerance
    # (0.05 mm of 20: the two share 99.75 % of each).
    held(name)
    [item] = items[name]
    assert item["bodies"] == [1, 2] and COPY in item["text"]


def test_every_pair_of_four_copies_and_both_of_two_copied_bodies_are_named(
    items: dict[str, list[dict[str, Any]]],
) -> None:
    assert [i["bodies"] for i in items["four"]] == [[1, 2], [1, 3], [1, 4], [2, 3], [2, 4], [3, 4]]
    assert all(COPY in i["text"] for i in items["four"])
    held("two-pairs")
    assert [i["bodies"] for i in items["two-pairs"]] == [[1, 3], [2, 4]]
    assert all(COPY in i["text"] for i in items["two-pairs"])


@pytest.mark.parametrize(("name", "shared"), [("zeds", 3000.0), ("crossed", 1000.0)])
def test_different_bodies_alike_in_every_fact_are_not_called_copies(
    items: dict[str, list[dict[str, Any]]], name: str, shared: float
) -> None:
    # The Z section and its mirror image have one volume, area, centre and box, and share the web.
    held(name)
    [item] = items[name]
    assert item["bodies"] == [1, 2]
    assert item["value"] == pytest.approx(shared * MM3, rel=1e-6)
    assert COPY not in item["text"] and "overlap" in item["text"]


def test_a_copy_moved_further_than_the_tolerance_overlaps(
    items: dict[str, list[dict[str, Any]]],
) -> None:
    # Moved 0.5 mm the two share 97.5 % of each: bodies that overlap, in the words of before.
    [item] = items["moved-0.5"]
    assert item["value"] == pytest.approx(19.5 * 400 * MM3, rel=1e-6)
    assert COPY not in item["text"] and "Fix interferences" in item["text"]


def test_identical_parts_apart_and_concentric_shells_are_no_copies(
    items: dict[str, list[dict[str, Any]]],
) -> None:
    [item] = items["apart"]
    assert item["bodies"] == [2, 3] and COPY not in item["text"]
    held("shells")
    assert items["shells"] == []
