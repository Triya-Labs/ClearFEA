# SPDX-License-Identifier: AGPL-3.0-or-later
"""Mesh jobs that spent their time on work that changed nothing (M20.58, ADR-318).

NIST's CTC 02 and CTC 04 ran past the robustness tests' five minutes of meshing. Two causes were
work done for nothing, and each is taken away here without changing any mesh:

1. Gmsh measured every Distance field of a size that stops at its reach (proximity capture's
   gaps, ClearFEA's own local sizes) at every point of every curve and face it meshed, also where
   the field gives nothing. Each such field is now measured only on the curves and faces whose
   boxes come within its reach (`mesh_engine.near_only`): the sizes are the same everywhere, so
   the mesh is the same node for node.
2. Each try of a mesh job searched the model for its narrow gaps again (`mesh_engine.found_once`).
"""

import hashlib
import json
from pathlib import Path
from typing import Any

from clearfea_worker.prep import importing, mesh_engine, meshing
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


def test_the_boxes_within_reach_are_found_pair_for_pair_as_box_gap_finds_them() -> None:
    """`within` (every pair at once) and `box_gap` (one pair) agree on every pair: boxes apart
    along one axis, two or three, overlapping, touching, and at the reach exactly."""
    import random

    import numpy as np

    rng = random.Random(58)

    def box() -> list[float]:
        low = [rng.choice([0.0, 1.0, 2.5, rng.uniform(-50, 50)]) for _ in range(3)]
        return low + [c + rng.choice([0.0, 1.0, rng.uniform(0, 20)]) for c in low]

    entities = [box() for _ in range(400)]
    sources = [box() for _ in range(150)]
    for reach in (0.0, 1.0, 1.5, 7.25, 30.0):
        found = mesh_engine.within(np.array(entities), np.array(sources), reach)
        expected = [any(mesh_engine.box_gap(e, s) <= reach for s in sources) for e in entities]
        assert found.tolist() == expected
