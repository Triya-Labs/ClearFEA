# SPDX-License-Identifier: AGPL-3.0-or-later
"""Mesh jobs that spent their time on work that changed nothing (M20.58, ADR-318).

NIST's CTC 02 and CTC 04 ran past the robustness tests' five minutes of meshing. Three causes
were work done for nothing, and each is taken away here without changing any mesh:

1. Gmsh measured every Distance field of a size that stops at its reach (proximity capture's
   gaps, ClearFEA's own local sizes) at every point of every curve and face it meshed, also where
   the field gives nothing. Each such field is now measured only on the curves and faces whose
   boxes come within its reach (`mesh_engine.near_only`): the sizes are the same everywhere, so
   the mesh is the same node for node.
2. Each try of a mesh job searched the model for its narrow gaps again (`mesh_engine.found_once`).
3. A try that leaves out a body's gaps narrower than the minimum (M20.25) meshed CTC 04's body
   again for two and a half minutes, to the count it had: 89 triangles fewer on its faces, 1,571
   tetrahedra fewer of 1,686,083 against a limit of 1,000,000. Such a try now refuses the body
   before its surface mesh when even the fewest tetrahedra it could lose leave it past the margin
   of every count before a volume mesh (`counting.again`, `mesh_engine.Tried`).
"""

import hashlib
import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from clearfea_worker.prep import counting, importing, mesh_engine, meshing
from clearfea_worker.prep.sizing import Sizing
from clearfea_worker.spec.geometry_schema import Topology

CORPUS = Path(__file__).resolve().parents[2] / "verification" / "corpus"
#: A 2 m block whose two flank faces meet in a knife edge 0.02 mm thick (test_proximity_gaps.py):
#: refused over the limit at its first try, meshed at its second without that gap.
KNIFE_EDGE = CORPUS / "I" / "I01_block_knife_edge.step"


# ---- sizes measured only where they reach ------------------------------------------------------


def _slotted_block(gmsh: Any) -> tuple[int, int]:
    """A block 100 x 40 x 20 with a slot 0.5 wide cut through its top, and the slot's two faces."""
    occ = gmsh.model.occ
    block = occ.addBox(0, 0, 0, 100, 40, 20)
    slot = occ.addBox(48, 5, 5, 0.5, 30, 15)
    occ.cut([(3, block)], [(3, slot)])
    occ.synchronize()
    sides = []
    for _, face in gmsh.model.getEntities(2):
        x0, _, _, x1, _, _ = gmsh.model.getBoundingBox(2, face)
        if abs(x1 - x0) < 1e-6 and min(abs(x0 - 48), abs(x0 - 48.5)) < 1e-6:
            sides.append(face)
    assert len(sides) == 2
    return sides[0], sides[1]


def _fields(gmsh: Any, sides: tuple[int, int]) -> int:
    """The slot's size as the engine sizes a gap (a Threshold stopping at its reach over a
    Distance from both faces), a local size on a far corner's face, and the Min of both."""
    field = gmsh.model.mesh.field
    distance = field.add("Distance")
    field.setNumbers(distance, "SurfacesList", list(sides))
    field.setNumber(distance, "Sampling", 60)
    gap = mesh_engine.threshold(distance, 0.5, 6.0, 0.5, 0.5 + 6.0)
    # The block's end face at x = 0, far from the slot.
    far = [
        face
        for _, face in gmsh.model.getEntities(2)
        if gmsh.model.getBoundingBox(2, face)[3] < 1e-3
    ]
    assert len(far) == 1
    corner = field.add("Distance")
    field.setNumbers(corner, "SurfacesList", far)
    local = mesh_engine.threshold(corner, 2.0, 6.0, 0.0, 4.0)
    smallest = field.add("Min")
    field.setNumbers(smallest, "FieldsList", [gap, local])
    field.setAsBackgroundMesh(smallest)
    return smallest


def _meshed(restricted: bool) -> tuple[str, int, list[float]]:
    """The slotted block meshed in 3D with those fields, as is or with `near_only`: the SHA-256 of
    its nodes' coordinates in tag order, its element count, and the curves each Restrict lists."""
    import gmsh
    import numpy as np

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.model.add("slotted")
        sides = _slotted_block(gmsh)
        gmsh.option.setNumber("Mesh.MeshSizeMax", 6.0)
        gmsh.option.setNumber("Mesh.MeshSizeFromPoints", 0)
        gmsh.option.setNumber("Mesh.MeshSizeExtendFromBoundary", 0)

        def build() -> list[str]:
            _fields(gmsh, sides)
            return ["built"]

        assert (mesh_engine.near_only(build) if restricted else build)() == ["built"]
        listed = [
            float(len(gmsh.model.mesh.field.getNumbers(f, "CurvesList")))
            for f in gmsh.model.mesh.field.list()
            if gmsh.model.mesh.field.getType(f) == "Restrict"
        ]
        gmsh.model.mesh.generate(3)
        tags, xyz, _ = gmsh.model.mesh.getNodes()
        order = np.argsort(tags)
        digest = hashlib.sha256(np.asarray(xyz).reshape(-1, 3)[order].tobytes()).hexdigest()
        _, elements, _ = gmsh.model.mesh.getElements(3)
        return digest, sum(len(e) for e in elements), listed
    finally:
        gmsh.finalize()


def test_sizes_measured_only_within_their_reach_give_the_same_mesh_node_for_node() -> None:
    """Each Threshold of the Min is wrapped in a Restrict listing the curves and faces within its
    reach; the mesh is the one Gmsh makes with every field measured everywhere."""
    plain, count, none = _meshed(restricted=False)
    near, near_count, listed = _meshed(restricted=True)
    assert none == []
    assert near == plain and near_count == count > 1_000
    # Both fields were restricted, and neither to every curve of the block.
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        _slotted_block(gmsh)
        curves = len(gmsh.model.getEntities(1))
    finally:
        gmsh.finalize()
    assert len(listed) == 2 and all(0 < n < curves for n in listed)


def test_a_box_s_distance_is_the_least_between_any_two_of_its_points() -> None:
    assert mesh_engine.box_gap((0, 0, 0, 1, 1, 1), (0.5, 0.5, 0.5, 2, 2, 2)) == 0.0
    assert mesh_engine.box_gap((0, 0, 0, 1, 1, 1), (4, 0, 0, 5, 1, 1)) == 3.0
    assert mesh_engine.box_gap((0, 0, 0, 1, 1, 1), (4, 5, 0, 5, 6, 1)) == 5.0


def test_a_field_that_does_not_stop_at_its_reach_is_left_as_it_is() -> None:
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        sides = _slotted_block(gmsh)
        field = gmsh.model.mesh.field

        def build() -> list[str]:
            distance = field.add("Distance")
            field.setNumbers(distance, "SurfacesList", list(sides))
            t = mesh_engine.threshold(distance, 0.5, 6.0, 0.5, 6.5)
            field.setNumber(t, "StopAtDistMax", 0)
            constant = field.add("Constant")
            smallest = field.add("Min")
            field.setNumbers(smallest, "FieldsList", [t, constant])
            return []

        mesh_engine.near_only(build)()
        assert "Restrict" not in [field.getType(f) for f in field.list()]
    finally:
        gmsh.finalize()


# ---- the gaps found once a job -----------------------------------------------------------------


def test_a_later_try_reads_the_gaps_the_first_found(tmp_path: Path) -> None:
    import gmsh

    model = tmp_path / "model.step"
    model.write_text("the model")
    calls: list[tuple[Any, ...]] = []

    def find(*args: Any, **kwargs: Any) -> list[tuple[int, int, float]]:
        calls.append((args, kwargs))
        return [(1, 2, 0.5e-3), (3, 4, 1e-3)]

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        _slotted_block(gmsh)
        first = mesh_engine.found_once(find, tmp_path, model)(0.002, 0.1)
        # The next try is a new child: a new wrapper, the same job folder.
        again = mesh_engine.found_once(find, tmp_path, model)(0.002, 0.1)
        assert again == first == [(1, 2, 0.5e-3), (3, 4, 1e-3)]
        assert len(calls) == 1
        # Other arguments, another model file or a file that does not read: searched again.
        mesh_engine.found_once(find, tmp_path, model)(0.002, 0.1, skip_bodies={2})
        assert len(calls) == 2
        model.write_text("another model")
        mesh_engine.found_once(find, tmp_path, model)(0.002, 0.1, skip_bodies={2})
        assert len(calls) == 3
        (tmp_path / mesh_engine.FOUND).write_text("{")
        mesh_engine.found_once(find, tmp_path, model)(0.002, 0.1, skip_bodies={2})
        assert len(calls) == 4
        # The same model with a face of another size: searched again.
        gmsh.model.occ.translate([(3, 1)], 1.0, 0, 0)
        gmsh.model.occ.synchronize()
        mesh_engine.found_once(find, tmp_path, model)(0.002, 0.1, skip_bodies={2})
        assert len(calls) == 5
    finally:
        gmsh.finalize()


# ---- a try that would mesh a body over its limit again -----------------------------------------


CAP = 1_000_000


def test_a_try_that_takes_a_few_triangles_from_a_body_far_over_its_limit_is_refused() -> None:
    """CTC 04: 1,686,083 tetrahedra against 1,000,000, and the try without its two narrowest gaps
    takes 89 triangles from its faces. At the Mechanical preset's growth (1.5) a triangle can take
    40 tetrahedra with it: at least 1,682,523 are left, past 1.5 times the limit."""
    assert counting.again({1: 1_686_083}, {1: 29_233}, {1: 29_144}, {1}, 1.5, CAP) == {1: 1_682_523}


def test_a_try_that_takes_many_triangles_from_a_body_is_meshed() -> None:
    """CTC 02: 1,142,989 tetrahedra, and the try without its nine narrowest gaps takes 30,948
    triangles; it then meshed with 732,075."""
    assert counting.again({1: 1_142_989}, {1: 101_146}, {1: 70_198}, {1}, 1.5, CAP) == {}


def test_a_body_only_just_over_its_limit_or_at_a_smaller_growth_is_meshed() -> None:
    # Over the limit, but not past its margin: meshed again, as before.
    assert counting.again({1: 1_400_000}, {1: 1_000}, {1: 1_000}, {1}, 1.5, CAP) == {}
    # At the Nonlinear preset's growth (1.2) a triangle can take 100 tetrahedra with it.
    assert counting.again({1: 1_686_083}, {1: 29_233}, {1: 27_233}, {1}, 1.5, CAP) == {1: 1_606_083}
    assert counting.again({1: 1_686_083}, {1: 29_233}, {1: 27_233}, {1}, 1.2, CAP) == {}
    # Below the engine's least growth (1.05) the step is the engine's.
    assert counting.again({1: 1_686_083}, {1: 100}, {1: 99}, {1}, 1.0, CAP) == {1: 1_685_683}


def test_only_the_bodies_named_and_counted_in_both_tries_are_refused() -> None:
    real, before, now = {1: 1_686_083, 2: 1_700_000}, {1: 29_233, 2: 10}, {1: 29_144, 2: 10}
    assert counting.again(real, before, now, {2}, 1.5, CAP) == {2: 1_700_000}
    # A body without a real count (refused by an estimate) or without triangles before.
    assert counting.again({}, before, now, {1, 2}, 1.5, CAP) == {}
    assert counting.again(real, {}, now, {1, 2}, 1.5, CAP) == {}
    # A body that has no proximity sizes left lost every triangle it had: at least 516,763 left.
    assert counting.again(real, before, {}, {1}, 1.5, CAP) == {}
    assert counting.again({1: 2_700_000}, before, {}, {1}, 1.5, CAP) == {1: 2_700_000 - 40 * 29_233}


def _ours(narrow: list[int], off: list[int] | None = None) -> dict[str, Any]:
    return {"narrowGapsLeftOut": narrow, "proximityOff": off or []}


def _refused(tried: mesh_engine.Tried, rows: list[dict[str, Any]]) -> None:
    class Refused(Exception):
        def __init__(self) -> None:
            super().__init__("over")
            self.rows = rows

    def check(*args: Any) -> None:
        raise Refused()

    with pytest.raises(Refused):
        tried.refused(check)(1_000_000, 2)


def test_each_try_keeps_its_counts_for_the_next(tmp_path: Path) -> None:
    first = mesh_engine.Tried(tmp_path, _ours([]))
    assert first.foretold({1: 29_233}, 1.5, CAP) == {}
    _refused(first, [{"body": 1, "elements": 1_686_083, "hex": False}])
    kept = json.loads((tmp_path / mesh_engine.TRIED).read_text())
    assert kept["foretold"] == {"1": 29_233} and kept["real"] == {"1": 1_686_083}
    # The try without body 1's narrow gaps reads them, and refuses body 1.
    second = mesh_engine.Tried(tmp_path, _ours([1]))
    assert not (tmp_path / mesh_engine.TRIED).exists()
    assert second.foretold({1: 29_144}, 1.5, CAP) == {1: 1_682_523}
    # A try after that one (proximity off) has no real count before it.
    third = mesh_engine.Tried(tmp_path, _ours([1], [1]))
    assert third.foretold({}, 1.5, CAP) == {}


def test_a_try_that_changes_anything_but_the_narrow_gaps_refuses_nothing(tmp_path: Path) -> None:
    for before, now in (
        (_ours([]), _ours([1], [2])),  # proximity also turned off on another body
        (_ours([1]), _ours([1])),  # the same narrow gaps (thin walls sized, or without repair)
    ):
        tried = mesh_engine.Tried(tmp_path, before)
        tried.foretold({1: 29_233}, 1.5, CAP)
        _refused(tried, [{"body": 1, "elements": 1_686_083}])
        assert mesh_engine.Tried(tmp_path, now).foretold({1: 29_144}, 1.5, CAP) == {}
    # A refusal by an estimate (before the volume mesh) keeps no real count.
    tried = mesh_engine.Tried(tmp_path, _ours([]))
    tried.foretold({1: 29_233}, 1.5, CAP)
    assert mesh_engine.Tried(tmp_path, _ours([1])).foretold({1: 29_144}, 1.5, CAP) == {}


def test_a_body_a_try_would_mesh_over_its_limit_again_is_refused_before_its_surface_mesh() -> None:
    def build(
        settings: Any,
        hmax: float,
        hmin: float,
        face_tags: set[int],
        edge_tags: set[int],
        vol_tags: set[int],
        vertex_tags: set[int],
        log: Any = print,
        volume_map: dict[int, list[int]] | None = None,
        proximity: list[tuple[int, int, float]] | None = None,
        floor: float | None = None,
        hmin_free: float | None = None,
        own_bodies_only: bool = False,
    ) -> list[str]:
        return ["noted"]

    def rows(over: dict[int, int], hmax: float, hmin: float, order: int) -> list[dict[str, Any]]:
        return [{"body": b, "elements": n} for b, n in over.items()]

    class Over(Exception):
        def __init__(self, message: str, rows: list[dict[str, Any]]) -> None:
            super().__init__(message)
            self.rows = rows

    logged: list[str] = []
    told: list[tuple[dict[int, int], float]] = []

    def tried(counts: dict[int, int], growth: float) -> dict[int, int]:
        told.append((counts, growth))
        return {7: 1_682_523}

    wrapped = counting.before_surface(
        build,
        lambda *a: {1: (0.1, 0.05, True)},
        lambda faces: ({1: 1.0}, {1: [7]}),
        CAP,
        Over,
        rows,
        str,
        logged.append,
        tried,
    )
    settings = SimpleNamespace(
        global_settings=SimpleNamespace(
            capture_proximity=True,
            element_type="tetrahedral",
            proximity_cells_across=1,
            element_order=2,
            growth_rate=1.5,
        )
    )
    with pytest.raises(Over) as over:
        wrapped(settings, 1.0, 0.1, {1}, set(), {7}, set(), proximity=[(1, 2, 0.05)])
    assert over.value.rows == [
        {
            "body": 7,
            "elements": 1_682_523,
            counting.CLEARFEA_COUNT: True,
            counting.BEFORE_SURFACE: True,
        }
    ]
    assert told == [({7: 230}, 1.5)]
    assert logged[-1] == (
        "ClearFEA's count before the surface mesh: body 7 would be meshed over the limit again "
        "without its narrow gaps, with at least 1,682,523 tetrahedra"
    )


# ---- through the job ---------------------------------------------------------------------------


def test_a_job_meshed_again_without_its_narrow_gaps_searched_for_them_once(
    tmp_path: Path,
) -> None:
    """I01 is refused over the limit at its first try and meshed at its second without its knife
    edge (test_proximity_gaps.py): the second try reads the gaps the first found."""
    importing.import_geometry(KNIFE_EDGE, tmp_path / "import", None)
    topology = Topology.model_validate_json((tmp_path / "import" / "topology.json").read_bytes())
    sink: list[dict[str, Any]] = []
    output = meshing.mesh_preparation(
        KNIFE_EDGE,
        topology,
        tmp_path / "mesh",
        scaling=topology.scaling,
        size=None,
        unit="mm",
        order=2,
        sizing=Sizing(),
        on_event=sink.append,
    )
    assert output.result.elements < 50_000
    lines = [str(e.get("text")) for e in sink if e.get("event") == "log"]
    assert any("meshing again without those gaps" in line for line in lines)
    assert lines.count("Proximity: the gaps found in the last try, read again") == 1
    written = json.loads((tmp_path / "mesh" / "engine" / mesh_engine.PROXIMITY).read_text())
    assert [p["kept"] for p in written] == [False]
