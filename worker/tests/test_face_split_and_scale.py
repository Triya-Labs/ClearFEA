# SPDX-License-Identifier: AGPL-3.0-or-later
"""Plane face split and scale as recipe steps (SPEC 3.3, 3.1's Scale, 3.8 rule 2; M20.14, ADR-306).

Face split cuts the faces listed along a plane, for load patches: each face becomes its pieces on
either side of the plane and its body stays whole. Scale scales the whole model about the origin.
Both run on the engine's kernel inside the prepare job's child and make a new preparation.

The models are written for these tests, with values worked by hand: the 200 x 100 x 10 mm plate,
its top split at x = 50 mm into 50 x 100 and 150 x 100 mm faces; the 50 x 20 x 20 mm base and the
30 x 20 x 20 mm lug touching it at x = 50 mm, the tops of both split at y = 5 mm, each body on its
own; a cylinder of radius 10 mm and height 40 mm, its round face split at z = 10 mm into bands of
2 pi 10 x 10 and 2 pi 10 x 30 mm^2. A scale of 2 doubles every length, quadruples every area and
multiplies every volume by eight, every entity keeping its tag and its type. The preview's counts
are the result's.
"""

import json
import math
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.prep import importing, meshing, preparing
from clearfea_worker.prep.apply import SCALE_LIMIT
from clearfea_worker.prep.recipe import check_available, read_recipe
from clearfea_worker.spec.geometry_schema import Topology

from .test_prepare import LUG, MM, MM2, MM3, _write, plate, recipe, target, two_blocks

BASE = target(1, [25 * MM, 10 * MM, 10 * MM], 50 * 20 * 20 * MM3)


def cylinder(o: Any) -> None:
    o.addCylinder(0, 0, 0, 0, 0, 40, 10)


def face_at(topology: dict[str, Any], centre_mm: list[float]) -> dict[str, Any]:
    """The face of ``topology`` whose centre is at ``centre_mm``, as a step names it."""
    face = min(
        topology["faces"],
        key=lambda f: math.dist(f["fingerprint"]["centre"], [c * MM for c in centre_mm]),
    )
    fp = face["fingerprint"]
    return target(face["tag"], fp["centre"], fp["size"], fp["type"])


def face_split(
    faces: list[dict[str, Any]], point: list[float], normal: list[float], step: str = "face-split-1"
) -> dict[str, Any]:
    return {"id": step, "kind": "face_split", "faces": faces, "point": point, "normal": normal}


def scale(factor: float, step: str = "scale-1") -> dict[str, Any]:
    return {"id": step, "kind": "scale", "factor": factor}


# ---- the recipe's own rules (no engine) ---------------------------------------------------------


def test_both_steps_are_read_and_available() -> None:
    top = target(6, [100 * MM, 50 * MM, 10 * MM], 200 * 100 * MM2, "Plane")
    read = read_recipe(recipe(face_split([top], [50 * MM, 0.0, 0.0], [1.0, 0.0, 0.0]), scale(2)))
    assert [s.kind for s in read.steps] == ["face_split", "scale"]
    check_available(read)


# ---- through the engine -------------------------------------------------------------------------


@pytest.fixture(scope="module")
def folder(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return tmp_path_factory.mktemp("face-split-and-scale")


@pytest.fixture(scope="module")
def imported(folder: Path) -> dict[str, Any]:
    """The import's topology of each model: name -> (STEP file, topology)."""
    files = {
        "plate": _write(folder / "plate.step", plate),
        "two-blocks": _write(folder / "two-blocks.step", two_blocks),
        "cylinder": _write(folder / "cylinder.step", cylinder),
    }
    found: dict[str, Any] = {}
    for name, step in files.items():
        importing.import_geometry(step, folder / "import" / name, None)
        topology = json.loads((folder / "import" / name / "topology.json").read_text())
        found[name] = (step, topology)
    return found


def cases(imported: dict[str, Any]) -> dict[str, tuple[str, list[dict[str, Any]], bool]]:
    """name -> (model, steps, preview)."""
    plate_ = imported["plate"][1]
    blocks = imported["two-blocks"][1]
    round_ = imported["cylinder"][1]
    top = face_at(plate_, [100, 50, 10])
    bottom = face_at(plate_, [100, 50, 0])
    x50 = ([50 * MM, 0.0, 0.0], [1.0, 0.0, 0.0])
    tops = [face_at(blocks, [25, 10, 20]), face_at(blocks, [65, 10, 20])]
    side = face_at(round_, [0, 0, 20])
    shared = {"id": "share-1", "kind": "share_topology", "groups": [[BASE, LUG]]}
    doubled_top = target(
        top["tag"], [200 * MM, 100 * MM, 20 * MM], 400 * 200 * MM2, top["fingerprint"]["type"]
    )
    return {
        "top": ("plate", [face_split([top], *x50)], False),
        "preview:top": ("plate", [face_split([top], *x50)], True),
        "top-and-bottom": ("plate", [face_split([top, bottom], *x50)], False),
        "both-bodies": (
            "two-blocks",
            [face_split(tops, [0.0, 5 * MM, 0.0], [0.0, 1.0, 0.0])],
            False,
        ),
        "round": ("cylinder", [face_split([side], [0.0, 0.0, 10 * MM], [0.0, 0.0, 1.0])], False),
        "misses": ("plate", [face_split([top], [300 * MM, 0.0, 0.0], [1.0, 0.0, 0.0])], True),
        "along-edge": ("plate", [face_split([top], [0.0, 0.0, 0.0], [1.0, 0.0, 0.0])], True),
        "in-its-plane": ("plate", [face_split([top], [0.0, 0.0, 10 * MM], [0.0, 0.0, 1.0])], True),
        "shared": (
            "two-blocks",
            [shared, face_split([tops[0]], [0.0, 5 * MM, 0.0], [0.0, 1.0, 0.0])],
            True,
        ),
        "scale": ("two-blocks", [scale(2)], False),
        "preview:scale": ("two-blocks", [scale(2)], True),
        "scale-round": ("cylinder", [scale(0.5)], False),
        "scale-one": ("plate", [scale(1)], True),
        "scale-too-far": ("plate", [scale(SCALE_LIMIT * 2)], True),
        "scale-then-split": (
            "plate",
            [scale(2), face_split([doubled_top], [100 * MM, 0.0, 0.0], [1.0, 0.0, 0.0])],
            False,
        ),
    }


@pytest.fixture(scope="module")
def prepared(folder: Path, imported: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Every case applied or previewed: name -> its steps' outcomes, and an applied case's
    topology and model."""

    def run(name: str, model: str, steps: list[dict[str, Any]], preview: bool) -> tuple:
        out = folder / "prepared" / name.replace(":", "-")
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


def faces_at(topology: dict[str, Any], z: float) -> list[dict[str, Any]]:
    return [f for f in topology["faces"] if abs(f["centroid"][2] - z) < 1e-9]


def test_a_split_face_becomes_its_pieces_on_either_side_and_its_body_stays_whole(
    prepared: dict[str, dict[str, Any]], imported: dict[str, Any]
) -> None:
    top = outcome(prepared, "top")
    assert top["status"] == "applied" and top["message"] == ""
    assert top["before"] == {"bodies": 1, "faces": 6, "edges": 12}
    # One face more, and three edges: the cut, and the two edges it ends on each divided.
    assert top["after"] == {"bodies": 1, "faces": 7, "edges": 15}
    assert top["volumeAfter"] == pytest.approx(top["volumeBefore"], rel=1e-12)
    was = face_at(imported["plate"][1], [100, 50, 10])["tag"]
    assert top["removed"]["faces"] == [was] and top["removed"]["bodies"] == []
    assert len(top["removed"]["edges"]) == 2
    pieces = faces_at(prepared["top"]["topology"], 10 * MM)
    assert sorted(f["area"] for f in pieces) == pytest.approx([50 * 100 * MM2, 150 * 100 * MM2])
    assert {f["gmshType"] for f in pieces} == {"Plane"}
    # The bottom is not listed, so it stays one face.
    assert len(faces_at(prepared["top"]["topology"], 0.0)) == 1


def test_a_preview_counts_what_the_step_does(prepared: dict[str, dict[str, Any]]) -> None:
    for name in ("top", "scale"):
        applied, previewed = outcome(prepared, name), outcome(prepared, f"preview:{name}")
        assert previewed == applied


def test_every_face_listed_is_split_by_the_one_plane(prepared: dict[str, dict[str, Any]]) -> None:
    both = outcome(prepared, "top-and-bottom")
    assert both["after"] == {"bodies": 1, "faces": 8, "edges": 18}
    for z in (0.0, 10 * MM):
        pieces = faces_at(prepared["top-and-bottom"]["topology"], z)
        assert sorted(f["area"] for f in pieces) == pytest.approx([5000 * MM2, 15000 * MM2])


def test_faces_of_touching_bodies_are_split_each_on_its_own_body(
    prepared: dict[str, dict[str, Any]], imported: dict[str, Any]
) -> None:
    case = outcome(prepared, "both-bodies")
    assert case["before"] == {"bodies": 2, "faces": 12, "edges": 24}
    assert case["after"] == {"bodies": 2, "faces": 14, "edges": 30}
    topology = prepared["both-bodies"]["topology"]
    tops = faces_at(topology, 20 * MM)
    by_body = {b: sorted(f["area"] for f in tops if f["bodies"] == [b]) for b in (1, 2)}
    assert by_body[1] == pytest.approx([50 * 5 * MM2, 50 * 15 * MM2])
    assert by_body[2] == pytest.approx([30 * 5 * MM2, 30 * 15 * MM2])
    # The faces where the bodies touch stay each body's own, and still make a bond.
    touching = [f for f in topology["faces"] if abs(f["centroid"][0] - 50 * MM) < 1e-9]
    assert sorted(f["bodies"] for f in touching) == [[1], [2]]
    assert len(topology["bonds"]) == len(imported["two-blocks"][1]["bonds"]) == 1


def test_a_round_face_is_split_into_bands_of_its_own_kind(
    prepared: dict[str, dict[str, Any]],
) -> None:
    case = outcome(prepared, "round")
    assert case["status"] == "applied"
    assert case["after"]["faces"] == case["before"]["faces"] + 1
    topology = prepared["round"]["topology"]
    bands = [f for f in topology["faces"] if f["gmshType"] == "Cylinder"]
    assert sorted(f["area"] for f in bands) == pytest.approx(
        [2 * math.pi * 10 * 10 * MM2, 2 * math.pi * 10 * 30 * MM2], rel=1e-9
    )
    # The cut is a circle, read as one (never a trimmed piece of a curve Gmsh cannot name).
    cut = [e for e in topology["edges"] if abs(e["fingerprint"]["centre"][2] - 10 * MM) < 1e-9]
    assert [e["fingerprint"]["type"] for e in cut] == ["Circle"]
    assert cut[0]["length"] == pytest.approx(2 * math.pi * 10 * MM, rel=1e-9)


@pytest.mark.parametrize("name", ["misses", "along-edge", "in-its-plane"])
def test_a_plane_that_does_not_cut_a_face_in_two_fails_the_step_naming_it(
    prepared: dict[str, dict[str, Any]], imported: dict[str, Any], name: str
) -> None:
    failed = outcome(prepared, name)
    top = face_at(imported["plate"][1], [100, 50, 10])["tag"]
    assert failed["status"] == "failed"
    assert f"The plane does not cut face {top} in two" in failed["message"]


def test_a_face_split_after_share_topology_is_refused(
    prepared: dict[str, dict[str, Any]],
) -> None:
    shared, split = outcome(prepared, "shared"), outcome(prepared, "shared", 1)
    assert shared["status"] == "applied"
    assert split["status"] == "failed"
    assert "share topology" in split["message"]
    assert "before the share-topology step" in split["message"]


def by_tag(topology: dict[str, Any], kind: str) -> dict[int, dict[str, Any]]:
    return {int(r["tag"]): r for r in topology[kind]}


def test_a_scale_of_two_doubles_every_length_and_keeps_every_tag(
    prepared: dict[str, dict[str, Any]], imported: dict[str, Any]
) -> None:
    case = outcome(prepared, "scale")
    assert case["status"] == "applied"
    assert case["after"] == case["before"]
    assert case["removed"] == {"bodies": [], "faces": [], "edges": []}
    assert case["volumeAfter"] == pytest.approx(8 * case["volumeBefore"], rel=1e-12)
    was, now = imported["two-blocks"][1], prepared["scale"]["topology"]
    assert now["size"] == pytest.approx(2 * was["size"], rel=1e-12)
    assert now["bbox"] == pytest.approx([2 * v for v in was["bbox"]], rel=1e-12)
    for kind, measure, power in (
        ("bodies", "volume", 3),
        ("faces", "area", 2),
        ("edges", "length", 1),
    ):
        old, new = by_tag(was, kind), by_tag(now, kind)
        assert sorted(new) == sorted(old)
        for tag, row in old.items():
            assert new[tag][measure] == pytest.approx(row[measure] * 2**power, rel=1e-9)
            fp, fp_was = new[tag]["fingerprint"], row["fingerprint"]
            assert fp["centre"] == pytest.approx([2 * c for c in fp_was["centre"]], abs=1e-12)
            assert fp["type"] == fp_was["type"]
    # The bodies keep their names and still touch: the bond is the same faces', twice as large.
    assert [b.get("name") for b in now["bodies"]] == [b.get("name") for b in was["bodies"]]
    [bond], [bond_was] = now["bonds"], was["bonds"]
    assert bond["faces"] == bond_was["faces"]
    assert bond["area"] == pytest.approx(4 * bond_was["area"], rel=1e-9)


def test_a_scale_records_its_factor_and_a_face_split_records_nothing(
    prepared: dict[str, dict[str, Any]],
) -> None:
    # The matcher between preparations follows the record (ScaleChange); a split face is
    # matched by its pieces with none.
    assert prepared["scale"]["topology"]["changes"] == [{"step": "scale-1", "factor": 2.0}]
    assert prepared["scale-round"]["topology"]["changes"] == [{"step": "scale-1", "factor": 0.5}]
    assert prepared["scale-then-split"]["topology"]["changes"] == [
        {"step": "scale-1", "factor": 2.0}
    ]
    assert "changes" not in prepared["top"]["topology"]
    Topology.model_validate(prepared["scale"]["topology"])


def test_a_round_body_scaled_stays_round(prepared: dict[str, dict[str, Any]]) -> None:
    topology = prepared["scale-round"]["topology"]
    [side] = [f for f in topology["faces"] if f["gmshType"] == "Cylinder"]
    assert side["area"] == pytest.approx(2 * math.pi * 5 * 20 * MM2, rel=1e-9)
    [body] = topology["bodies"]
    assert body["volume"] == pytest.approx(math.pi * 5**2 * 20 * MM3, rel=1e-9)


def test_a_scale_of_one_or_beyond_the_limit_is_refused(
    prepared: dict[str, dict[str, Any]],
) -> None:
    assert "changes nothing" in outcome(prepared, "scale-one")["message"]
    too_far = outcome(prepared, "scale-too-far")
    assert too_far["status"] == "failed" and "out of range" in too_far["message"]


def test_a_step_after_a_scale_names_its_targets_as_scaled(
    prepared: dict[str, dict[str, Any]],
) -> None:
    scaled, split = outcome(prepared, "scale-then-split"), outcome(prepared, "scale-then-split", 1)
    assert scaled["status"] == split["status"] == "applied"
    pieces = faces_at(prepared["scale-then-split"]["topology"], 20 * MM)
    assert sorted(f["area"] for f in pieces) == pytest.approx([100 * 200 * MM2, 300 * 200 * MM2])


@pytest.mark.parametrize("name", ["top", "scale"])
def test_the_prepared_model_meshes(
    prepared: dict[str, dict[str, Any]], tmp_path: Path, name: str
) -> None:
    topology = Topology.model_validate(prepared[name]["topology"])
    output = meshing.mesh_preparation(
        prepared[name]["model"],
        topology,
        tmp_path / "mesh",
        prepared=True,
        scaling=1.0,
        size=10 * MM,
        unit="mm",
        order=2,
        on_event=lambda event: None,
    )
    quality = output.result.quality
    assert quality.gate.verdict != "fail"
    assert all(abs(b.volume_error or 0.0) < 1e-3 for b in quality.bodies)
