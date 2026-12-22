# SPDX-License-Identifier: AGPL-3.0-or-later
"""Shared faces instead of bonds, per group (SPEC 3.3, 7.1, 3.8 rule 2; M20.6b, ADR-238).

A share-topology step makes the faces where two bodies of a group touch one face of both, so the
mesh job meshes the group with common nodes there and no bond joins its bodies; bodies of other
groups, or of none, keep faces of their own and stay bonded. A body that shares faces is meshed
with tetrahedra: a setup that asks for it to be swept is refused, and Automatic gives it
tetrahedra with the reason. The deck never writes a bond between bodies that share nodes.

Models written for these tests, with values worked by hand: two 50 x 20 x 20 and 30 x 20 x 20 mm
blocks touching over 20 x 20 mm at x = 50 mm, four 30 x 20 x 20 mm blocks in a row, and the
refusals' own models. The case of SPEC 19.5 that solves (the two-body bar against the one-body
bar) is verification case V-39, through the platform.
"""

import itertools
import json
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from clearfea_worker.deck import generate_deck
from clearfea_worker.deck.common import DeckError
from clearfea_worker.deck.elements import Cells
from clearfea_worker.deck.generator import shared_faces as faces_inside
from clearfea_worker.deck.loads.tie import body_groups, sharing_bodies
from clearfea_worker.meshing.mesher import MeshFailure
from clearfea_worker.meshing.volume import TET_FACES, read_volume_mesh
from clearfea_worker.prep import meshing, preparing
from clearfea_worker.prep.evidence import Evidence
from clearfea_worker.prep.sweeping import (
    BodyChoice,
    Methods,
    shared_rows,
    sharing,
    swept_but_shared,
)
from clearfea_worker.spec.geometry_schema import Topology
from clearfea_worker.spec.simulation_schema import SimulationSpec

from .deck_meshes import two_tets
from .test_prepare import MM, MM2, MM3, _write, target, two_blocks

BASE = target(1, [25 * MM, 10 * MM, 10 * MM], 50 * 20 * 20 * MM3)
LUG = target(2, [65 * MM, 10 * MM, 10 * MM], 30 * 20 * 20 * MM3)


def row_of_blocks(o: Any) -> None:
    # Four 30 x 20 x 20 mm blocks in a row along x, each touching the next.
    for x in (0, 30, 60, 90):
        o.addBox(x, 0, 0, 30, 20, 20)


def block(n: int) -> dict[str, Any]:
    """Block n (from 1) of row_of_blocks as a target."""
    return target(n, [(30 * n - 15) * MM, 10 * MM, 10 * MM], 30 * 20 * 20 * MM3)


def apart(o: Any) -> None:
    # The two blocks of two_blocks with the lug 5 mm away: they do not touch.
    o.addBox(0, 0, 0, 50, 20, 20)
    o.addBox(55, 0, 0, 30, 20, 20)


def nearly(o: Any) -> None:
    # The lug 1 micrometre from the base: within the bonds' tolerance (1e-4 of the model's size,
    # 8.5 micrometres here), so the import bonds them, but they do not meet.
    o.addBox(0, 0, 0, 50, 20, 20)
    o.addBox(50.001, 0, 0, 30, 20, 20)


def overlapping(o: Any) -> None:
    # The lug pushed 2 mm into the base.
    o.addBox(0, 0, 0, 50, 20, 20)
    o.addBox(48, 0, 0, 30, 20, 20)


MODELS: dict[str, Callable[[Any], None]] = {
    "two-blocks": two_blocks,
    "row": row_of_blocks,
    "apart": apart,
    "nearly": nearly,
    "overlapping": overlapping,
}


def share(*groups: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "version": 1,
        "steps": [{"id": "share-1", "kind": "share_topology", "groups": list(groups)}],
    }


#: name -> (model, recipe)
CASES: dict[str, tuple[str, dict[str, Any]]] = {
    "pair": ("two-blocks", share([BASE, LUG])),
    "two-groups": ("row", share([block(1), block(2)], [block(3), block(4)])),
    "one-group": ("row", share([block(1), block(2)])),
}


@pytest.fixture(scope="module")
def folder(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return tmp_path_factory.mktemp("share")


@pytest.fixture(scope="module")
def steps(folder: Path) -> dict[str, Path]:
    return {name: _write(folder / f"{name}.step", build) for name, build in MODELS.items()}


@pytest.fixture(scope="module")
def prepared(folder: Path, steps: dict[str, Path]) -> dict[str, dict[str, Any]]:
    """Every case applied, and previewed: name -> its result, topology and files."""

    def run(name: str, preview: bool) -> tuple[str, dict[str, Any]]:
        model, data = CASES[name]
        out = folder / ("previewed" if preview else "applied") / name
        made = preparing.prepare_geometry(steps[model], out, None, data, preview=preview)
        found: dict[str, Any] = {"result": preparing.document(made.result)}
        if not preview:
            found["topology"] = json.loads((out / "topology.json").read_text())
            found["files"] = {
                n: (out / n).read_bytes() for n in ("topology.json", "display.bin", "model.brep")
            }
            found["model"] = out / "model.brep"
        return (f"preview:{name}" if preview else name), found

    jobs = [(n, False) for n in CASES] + [("pair", True), ("two-groups", True)]
    with ThreadPoolExecutor(4) as pool:
        return dict(pool.map(lambda job: run(*job), jobs))


def shared_faces(topology: dict[str, Any]) -> list[dict[str, Any]]:
    return [f for f in topology["faces"] if len(f["bodies"]) > 1]


# ---- the step ------------------------------------------------------------------------------------


def test_two_touching_bodies_share_one_face_and_no_bond(
    prepared: dict[str, dict[str, Any]],
) -> None:
    topology = prepared["pair"]["topology"]
    # The two 20 x 20 mm faces at x = 50 mm are one face of both bodies: 12 faces become 11, and
    # the four edges round it are shared too (24 edges become 20).
    assert [len(topology[k]) for k in ("bodies", "faces", "edges")] == [2, 11, 20]
    (face,) = shared_faces(topology)
    assert face["bodies"] == [1, 2]
    assert face["area"] == pytest.approx(20 * 20 * MM2, rel=1e-12)
    assert face["centroid"][0] == pytest.approx(50 * MM, abs=1e-12)
    for body in topology["bodies"]:
        assert face["tag"] in body["faces"] and len(body["faces"]) == 6
    # The bodies are as they were, and nothing joins them but the face: no bond.
    assert sorted(b["volume"] for b in topology["bodies"]) == pytest.approx(
        [30 * 20 * 20 * MM3, 50 * 20 * 20 * MM3], rel=1e-12
    )
    assert not topology.get("bonds")
    (step,) = prepared["pair"]["result"]["steps"]
    assert step["status"] == "applied" and step["interfaces"] == 1
    # The two faces it replaces, and the eight edges round them; the bodies stay.
    assert step["removed"]["bodies"] == [] and len(step["removed"]["faces"]) == 2
    assert len(step["removed"]["edges"]) == 8
    assert step["volumeAfter"] == pytest.approx(step["volumeBefore"], rel=1e-12)


def test_bodies_of_different_groups_keep_their_own_faces_and_their_bond(
    prepared: dict[str, dict[str, Any]],
) -> None:
    topology = prepared["two-groups"]["topology"]
    # Blocks 1 and 2 share the face at x = 30 mm, blocks 3 and 4 the face at x = 90 mm; blocks 2
    # and 3 are in different groups and keep a face each at x = 60 mm, bonded as before.
    faces = shared_faces(topology)
    assert sorted(f["bodies"] for f in faces) == [[1, 2], [3, 4]]
    assert sorted(f["centroid"][0] for f in faces) == pytest.approx([30 * MM, 90 * MM], abs=1e-12)
    (bond,) = topology["bonds"]
    assert sorted(bond["bodies"]) == [2, 3]
    assert bond["area"] == pytest.approx(20 * 20 * MM2, rel=1e-3)
    (step,) = prepared["two-groups"]["result"]["steps"]
    assert step["interfaces"] == 2


@pytest.mark.parametrize("name", ["pair", "two-groups"])
def test_a_preview_counts_what_the_preparation_holds(
    prepared: dict[str, dict[str, Any]], name: str
) -> None:
    preview, applied = prepared[f"preview:{name}"]["result"], prepared[name]["result"]
    assert preview["steps"] == applied["steps"]
    for key in ("bodies", "faces", "edges"):
        assert preview[key] == applied[key] == len(prepared[name]["topology"][key])


def test_the_same_groups_give_the_same_preparation_byte_for_byte(
    prepared: dict[str, dict[str, Any]], steps: dict[str, Path], tmp_path: Path, cold_children: None
) -> None:
    model, data = CASES["pair"]
    preparing.prepare_geometry(steps[model], tmp_path, None, data, preview=False)
    for name, first in prepared["pair"]["files"].items():
        assert first == (tmp_path / name).read_bytes(), name


_RUNS = itertools.count()


def failed(folder: Path, steps: dict[str, Path], model: str, data: dict[str, Any]) -> str:
    out = folder / "refused" / f"{model}-{next(_RUNS)}"
    made = preparing.prepare_geometry(steps[model], out, None, data, preview=True)
    (step,) = made.result.steps
    assert step.status == "failed"
    return step.message


def test_a_group_that_cannot_share_is_refused_with_its_reason(
    folder: Path, steps: dict[str, Path]
) -> None:
    # One body, named twice.
    assert "one body only" in failed(folder, steps, "two-blocks", share([BASE, BASE]))
    # A body in two groups.
    twice = failed(folder, steps, "row", share([block(1), block(2)], [block(2), block(3)]))
    assert "Body 2 is in groups 1 and 2" in twice
    # Bodies 5 mm apart: no face to share.
    far = target(2, [70 * MM, 10 * MM, 10 * MM], 30 * 20 * 20 * MM3)
    assert "touches no other body" in failed(folder, steps, "apart", share([BASE, far]))
    # Bodies 1 micrometre apart: a bond would join them, but they cannot share a face.
    near = target(2, [65.001 * MM, 10 * MM, 10 * MM], 30 * 20 * 20 * MM3)
    message = failed(folder, steps, "nearly", share([BASE, near]))
    assert "do not meet exactly" in message and "stays bonded" in message
    # Bodies that overlap.
    into = target(2, [63 * MM, 10 * MM, 10 * MM], 30 * 20 * 20 * MM3)
    assert "overlaps" in failed(folder, steps, "overlapping", share([BASE, into]))


def test_a_later_split_or_imprint_of_a_body_that_shares_faces_is_refused(
    folder: Path, steps: dict[str, Path]
) -> None:
    """A split or an imprint gives its bodies faces of their own again: after a share-topology
    step it would quietly turn the shared face back into a bond, so it is refused with the order
    to use instead."""
    first = share([BASE, LUG])["steps"]
    cut = {
        "id": "split-1",
        "kind": "split",
        "body": LUG,
        "point": [65 * MM, 0.0, 0.0],
        "normal": [1.0, 0.0, 0.0],
        "keep": "both",
    }
    imprint = {"id": "imprint-1", "kind": "imprint", "bodies": [], "tolerance": 1e-6}
    for later in (cut, imprint):
        out = folder / "refused" / f"later-{next(_RUNS)}"
        made = preparing.prepare_geometry(
            steps["two-blocks"], out, None, {"version": 1, "steps": [*first, later]}, preview=True
        )
        applied, refused = made.result.steps
        assert applied.status == "applied" and refused.status == "failed"
        assert "shares a face with body" in refused.message
        assert "Put this step before the share-topology step" in refused.message


def test_a_gap_too_small_to_see_is_not_called_an_overlap(folder: Path) -> None:
    # The lug 0.15 micrometre from the base: OpenCASCADE closes it by moving a face (it joins
    # faces up to about 0.2 micrometre apart), which the step finds by where the shared face lies
    # against the bodies as read, as the import does (M20.54, ADR-300; until then by the change
    # of the lug's volume, 3.3e-6 of it, against 1e-6).
    step = _write(
        folder / "gap-micron.step",
        lambda o: (o.addBox(0, 0, 0, 50, 20, 20), o.addBox(50.00015, 0, 0, 30, 20, 20)),
    )
    near = target(2, [65.00015 * MM, 10 * MM, 10 * MM], 30 * 20 * 20 * MM3)
    message = failed(folder, {"gap": step}, "gap", share([BASE, near]))
    assert "do not meet exactly" in message and "stays bonded" in message


def test_a_gap_within_the_bonds_round_off_is_shared(folder: Path) -> None:
    # The lug 0.05 micrometre from the base: the face OpenCASCADE closes it with lies on both
    # bodies within the measure by which a bond's faces touch without a gap (a thousandth of the
    # bonds' tolerance, 0.1 micrometre here), as the import's imprint takes it (M20.54, ADR-300).
    # The lug's volume changes by 1.1e-6 of it, which the step's rule before refused.
    step = _write(
        folder / "gap-twentieth.step",
        lambda o: (o.addBox(0, 0, 0, 50, 20, 20), o.addBox(50.00005, 0, 0, 30, 20, 20)),
    )
    near = target(2, [65.00005 * MM, 10 * MM, 10 * MM], 30 * 20 * 20 * MM3)
    made = preparing.prepare_geometry(
        step, folder / "twentieth", None, share([BASE, near]), preview=True
    )
    (applied,) = made.result.steps
    assert applied.status == "applied" and applied.interfaces == 1


# ---- the mesh ------------------------------------------------------------------------------------


def mesh(prepared: dict[str, dict[str, Any]], name: str, out: Path, **kwargs: Any) -> Any:
    topology = Topology.model_validate(prepared[name]["topology"])
    return topology, meshing.mesh_preparation(
        prepared[name]["model"],
        topology,
        out,
        prepared=True,
        scaling=1.0,
        size=10 * MM,
        unit="mm",
        order=2,
        on_event=lambda event: None,
        **kwargs,
    )


def test_a_group_is_meshed_with_common_nodes_on_its_shared_face(
    prepared: dict[str, dict[str, Any]], tmp_path: Path
) -> None:
    topology, output = mesh(prepared, "pair", tmp_path / "mesh", methods=Methods(automatic=True))
    volume = read_volume_mesh(output.mesh_path)
    (face,) = [f for f in topology.faces if len(f.bodies) == 2]
    cells = Cells(volume)
    first, second = (set(cells.body_nodes(b)) for b in (1, 2))
    # The face's element faces are listed from both sides, one of each body per surface triangle.
    entries = volume.faces[face.tag]
    sides = {b: 0 for b in (1, 2)}
    for element, _ in entries:
        sides[1 if element < volume.bodies[2][0] else 2] += 1
    assert sides[1] == sides[2] > 0
    on_face = {
        volume.elements[cells.start(e) + corner]
        for e, local in entries
        for corner in cells.kind(e).faces[local]
    }
    # Every node the two bodies have in common lies on the shared face, and every corner node of
    # the face is common.
    common = first & second
    assert on_face <= common
    assert all(abs(volume.positions[3 * n] - 50 * MM) <= 1e-9 for n in common), (
        "a common node off the shared face"
    )
    assert volume.interfaces == ()
    # Automatic gives the two one-to-one blocks tetrahedra, and says why.
    bodies = {b.tag: b for b in output.result.quality.bodies}
    for tag, other in ((1, 2), (2, 1)):
        assert bodies[tag].element == "C3D10"
        assert bodies[tag].reason is not None and bodies[tag].reason.code == "shared"
        assert f"shares faces with body {other}" in bodies[tag].reason.text


def test_bodies_in_no_group_are_still_swept_beside_a_group(
    prepared: dict[str, dict[str, Any]], tmp_path: Path
) -> None:
    """Blocks 1 and 2 share a face and keep tetrahedra, with the reason; blocks 3 and 4, in no
    group, are swept by Automatic as before and joined to the group by the setup's bond."""
    topology, output = mesh(
        prepared, "one-group", tmp_path / "mesh", methods=Methods(automatic=True)
    )
    bodies = {b.tag: b for b in output.result.quality.bodies}
    assert [bodies[t].element for t in (1, 2, 3, 4)] == ["C3D10", "C3D10", "C3D20", "C3D20"]
    assert [bodies[t].reason.code for t in (1, 2) if bodies[t].reason] == ["shared", "shared"]
    assert bodies[3].sweep is not None and bodies[4].sweep is not None
    volume = read_volume_mesh(output.mesh_path)
    assert sharing_bodies(volume) == {frozenset((1, 2))}
    # The bonds between blocks 2 and 3 and between 3 and 4 are listed as interfaces, as before.
    assert len(volume.interfaces) == len(topology.bonds or []) == 2


def test_a_swept_body_that_shares_faces_is_refused_with_the_reason(
    prepared: dict[str, dict[str, Any]], tmp_path: Path
) -> None:
    methods = Methods(bodies=(BodyChoice((2,), "swept"),))
    with pytest.raises(MeshFailure) as refused:
        mesh(prepared, "pair", tmp_path / "mesh", methods=methods)
    assert refused.value.category == "user_fault"
    assert refused.value.cause == "swept_body_shares_faces"
    assert "Body 2 is set to be swept" in refused.value.message
    assert "shares faces with body 1" in refused.value.message
    assert "hexahedra and tetrahedra cannot share nodes" in refused.value.message
    assert not (tmp_path / "mesh" / "engine").exists()
    # SPEC 4.5's second row (M20.9d, ADR-304): the body, with tetrahedra to try.
    assert refused.value.evidence == Evidence("sweep", (2,), actions=("tetrahedra",))


def test_who_shares_with_whom_is_read_from_the_faces() -> None:
    faces = [SimpleNamespace(bodies=b) for b in ([1], [1, 2], [2, 3])]
    shared = sharing(faces)
    assert shared == {1: (2,), 2: (1, 3), 3: (2,)}
    # A linear mesh keeps tetrahedra for its own reason; a sweep asked of a body in no group stands.
    assert (
        swept_but_shared(Methods(bodies=(BodyChoice((4,), "swept"),)), (1, 2, 3, 4), shared) is None
    )
    assert "bodies 1 and 3" in str(
        swept_but_shared(Methods(bodies=(BodyChoice((2,), "swept"),)), (1, 2, 3, 4), shared)
    )
    rows = shared_rows(Methods(automatic=True), (1, 2, 3, 4), shared)
    assert [r["tag"] for r in rows] == [1, 2, 3]
    assert rows[0]["reason"]["code"] == "shared"
    assert Methods(automatic=True).with_tetrahedra((1, 2)).asked((1, 2, 4)) == {
        1: "tetrahedra",
        2: "tetrahedra",
        4: "automatic",
    }


# ---- the deck ------------------------------------------------------------------------------------


def two_body_spec(bonds: list[dict[str, Any]]) -> SimulationSpec:
    return SimulationSpec.model_validate(
        {
            "version": 1,
            "analysis": "linear_static",
            "geometryId": "g",
            "bodies": [{"tag": 1, "material": "steel"}, {"tag": 2, "material": "steel"}],
            "materials": [
                {
                    "id": "steel",
                    "name": "Steel",
                    "model": "isotropic_elastic",
                    "youngsModulus": {"value": 200, "unit": "GPa"},
                    "poissonsRatio": 0.3,
                }
            ],
            "supports": [{"id": "fixed-1", "type": "fixed", "name": "Fixed", "faces": [1]}],
            "loads": [
                {
                    "id": "force-1",
                    "type": "force",
                    "name": "Pull",
                    "faces": [3],
                    "x": {"value": 1, "unit": "kN"},
                    "y": {"value": 0, "unit": "N"},
                    "z": {"value": 0, "unit": "N"},
                }
            ],
            "mesh": {"size": {"value": 5, "unit": "mm"}},
            "bonds": bonds,
        }
    )


def test_bodies_that_share_nodes_are_one_piece_with_no_equation_between_them() -> None:
    """Two 10-node tetrahedra sharing a face, each a body of its own: the bodies of a group as the
    mesh job writes them. The support holds body 1 only; body 2 is held through the common nodes,
    and the deck joins them with no equation."""
    volume = two_tets(2, bodies=2)
    assert sharing_bodies(volume) == {frozenset((1, 2))}
    assert body_groups(volume, []) == [[1, 2]]
    deck = generate_deck(two_body_spec([]), volume)
    assert "*EQUATION" not in deck.upper()


def test_a_bond_between_bodies_that_share_nodes_is_refused() -> None:
    volume = two_tets(2, bodies=2)
    with pytest.raises(DeckError) as refused:
        generate_deck(two_body_spec([{"faces": [1, 3], "status": "accepted"}]), volume)
    assert "share faces and nodes" in str(refused.value)
    assert "no bond is written between bodies of one group" in str(refused.value)


def test_a_load_on_a_face_inside_a_group_is_refused() -> None:
    """The face the two bodies share lies inside the group: a pressure there would push both
    sides apart and cancel, so the deck refuses any load, support or condition on it."""
    volume = two_tets(2, bodies=2)
    common = set(volume.elements[0:4]) & set(volume.elements[10:14])
    inner = [
        (element, local)
        for element in (0, 1)
        for local, corners in enumerate(TET_FACES)
        if {volume.elements[10 * element + c] for c in corners} == common
    ]
    assert len(inner) == 2
    volume.faces[9] = inner
    assert faces_inside(volume, [1, 3, 9]) == {9: (1, 2)}
    spec = two_body_spec([]).model_dump(mode="json", by_alias=True, exclude_none=True)
    spec["loads"][0]["faces"] = [9]
    with pytest.raises(DeckError) as refused:
        generate_deck(SimulationSpec.model_validate(spec), volume)
    assert "Pull acts on face 9, which bodies 1 and 2 share (share topology)" in str(refused.value)
    assert "Choose a face on the outside of the bodies" in str(refused.value)
