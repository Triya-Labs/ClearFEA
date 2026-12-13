# SPDX-License-Identifier: AGPL-3.0-or-later
"""Four import and meshing faults of common shapes (M20.16, ADR-229).

Models written for these tests, imported and meshed through the engine side by side:

1. a block with a drilled blind hole whose end is a drill's point (118 degrees): the import
   stopped after more than two minutes, as Gmsh could not draw the point's cone for display;
2. a solid cone with a sharp tip: the import stopped as "a fault in ClearFEA" (the tip's edge,
   of no length in the kernel, measured 1.1e-13 m by Gmsh); it now imports, and its mesh, which
   Gmsh's volume mesher cannot make up to the tip, is refused with words that name the tip;
3. a plain sphere: the mesh job stopped, as its pole edges have no segments;
4. a block with four edges filleted at 0.05 mm: the import took about six minutes and wrote a
   display file of 110 MB, as the display mesh followed the fillets' curvature without a floor
   and spread their size over the flat faces.

The rules themselves (no extent, the sharp tip, a pole edge without segments) are tested on
data written by hand.
"""

import json
import math
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.geometry import importer
from clearfea_worker.geometry.display import read_display
from clearfea_worker.meshing.mesher import MeshFailure, mesh_geometry, no_extent, topology_mismatch
from clearfea_worker.meshing.volume import VolumeMesh, read_volume_mesh
from clearfea_worker.prep import importing, meshing
from clearfea_worker.prep.mesh_finish import mesh_mismatches
from clearfea_worker.spec.geometry_schema import Topology

MM = 1e-3
#: How long each import of the module took, in seconds.
SECONDS: dict[str, float] = {}


def _write(path: Path, build: Callable[[Any], None]) -> Path:
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        gmsh.model.add(path.stem)
        build(gmsh.model.occ)
        gmsh.model.occ.synchronize()
        gmsh.write(str(path))
    finally:
        gmsh.finalize()
    return path


def drilled_block(o: Any) -> None:
    # 60 x 60 x 40 mm, a 10 mm drill 25 mm deep from the top, its point at 118 degrees.
    block = o.addBox(-30, -30, 0, 60, 60, 40)
    radius, depth = 5.0, 25.0
    point = radius / math.tan(math.radians(59))
    shank = o.addCylinder(0, 0, 40 - depth, 0, 0, depth + 1, radius)
    tip = o.addCone(0, 0, 40 - depth, 0, 0, -point, radius, 0)
    drill, _ = o.fuse([(3, shank)], [(3, tip)])
    o.cut([(3, block)], drill)


def sharp_cone(o: Any) -> None:
    o.addCone(0, 0, 0, 0, 0, 50, 20, 0)


def sphere(o: Any) -> None:
    o.addSphere(0, 0, 0, 25)


def small_fillets(o: Any) -> None:
    import gmsh

    block = o.addBox(0, 0, 0, 100, 50, 20)
    o.synchronize()
    edges = [tag for _, tag in gmsh.model.getEntities(1)][:4]
    o.fillet([block], edges, [0.05])


def pin_in_plate(radius: float) -> Callable[[Any], None]:
    """A pin of ``radius`` mm, a solid of its own, through a 1000 x 1000 x 10 mm plate: a thin
    feature in a large model, where too coarse a display floor hung Gmsh (the second reading)."""

    def build(o: Any) -> None:
        plate = o.addBox(-500, -500, 0, 1000, 1000, 10)
        hole = o.addCylinder(0, 0, -1, 0, 0, 12, radius)
        o.cut([(3, plate)], [(3, hole)])
        o.addCylinder(0, 0, -10, 0, 0, 30, radius)

    return build


MODELS = {
    "drilled_block": drilled_block,
    "sharp_cone": sharp_cone,
    "sphere": sphere,
    "small_fillets": small_fillets,
    "pin_03": pin_in_plate(0.3),
    "pin_01": pin_in_plate(0.1),
}


@pytest.fixture(scope="module")
def imported(tmp_path_factory: pytest.TempPathFactory) -> dict[str, tuple[Path, Path, Topology]]:
    folder = tmp_path_factory.mktemp("faults")

    # Gmsh's API is one model per process: the files are written in turn, then imported side by
    # side (each import is two child processes).
    steps = {name: _write(folder / f"{name}.step", build) for name, build in MODELS.items()}

    def run(name: str) -> tuple[str, tuple[Path, Path, Topology]]:
        step = steps[name]
        out = folder / name
        started = time.monotonic()
        importing.import_geometry(step, out, None)
        SECONDS[name] = time.monotonic() - started
        document = json.loads((out / "topology.json").read_text())
        return name, (step, out, Topology.model_validate(document))

    with ThreadPoolExecutor(4) as pool:
        return dict(pool.map(run, MODELS))


def _mesh(model: tuple[Path, Path, Topology], out: Path) -> VolumeMesh:
    step, _, topology = model
    made = mesh_geometry(
        step, topology, out, scaling=topology.scaling, size=topology.size / 10, unit="m", order=2
    )
    return read_volume_mesh(made.mesh_path)


def _pole_edges(topology: Topology) -> list[int]:
    return [e.tag for e in topology.edges or [] if no_extent(e.length, topology.size)]


# ---- through the engine -------------------------------------------------------------------------


def test_a_drilled_blind_hole_imports_and_meshes(
    imported: dict[str, tuple[Path, Path, Topology]], tmp_path: Path
) -> None:
    _, out, topology = imported["drilled_block"]
    cones = [f for f in topology.faces if f.gmsh_type == "Cone"]
    assert len(cones) == 1
    point = 5 * MM / math.tan(math.radians(59))
    assert cones[0].area == pytest.approx(math.pi * 5 * MM * math.hypot(5 * MM, point), rel=1e-9)
    assert any(p.tag == cones[0].tag and p.triangles for p in read_display(out / "display.bin"))
    mesh = _mesh(imported["drilled_block"], tmp_path / "mesh")
    assert mesh.element_count > 0
    assert set(mesh.faces) == {f.tag for f in topology.faces}


def test_a_sharp_cone_imports_and_its_mesh_names_the_tip(
    imported: dict[str, tuple[Path, Path, Topology]], tmp_path: Path
) -> None:
    _, out, topology = imported["sharp_cone"]
    assert [f.gmsh_type for f in topology.faces] == ["Cone", "Plane"]
    assert topology.bodies[0].volume == pytest.approx(math.pi * 0.02**2 * 0.05 / 3, rel=1e-9)
    assert len(_pole_edges(topology)) == 1
    assert sum(len(p.triangles) for p in read_display(out / "display.bin")) > 0
    with pytest.raises(MeshFailure) as refused:
        _mesh(imported["sharp_cone"], tmp_path / "mesh")
    assert (refused.value.category, refused.value.cause) == ("user_fault", "sharp_tip")
    assert "sharp tip of face 1" in refused.value.message
    assert "ClearFEA" not in refused.value.message


def test_a_sphere_meshes_with_its_pole_edges_left_without_segments(
    imported: dict[str, tuple[Path, Path, Topology]], tmp_path: Path
) -> None:
    _, _, topology = imported["sphere"]
    poles = _pole_edges(topology)
    assert poles
    mesh = _mesh(imported["sphere"], tmp_path / "mesh")
    assert mesh.element_count > 0
    assert all(mesh.edges[tag] == [] for tag in poles)
    assert all(mesh.edges[e.tag] for e in topology.edges or [] if e.tag not in poles)


def test_small_fillets_give_a_small_display_mesh(
    imported: dict[str, tuple[Path, Path, Topology]], tmp_path: Path
) -> None:
    _, out, topology = imported["small_fillets"]
    assert len(topology.faces) == 10
    triangles = sum(len(p.triangles) // 3 for p in read_display(out / "display.bin"))
    # 110 MB on main before M20.16, millions of triangles; the floor of diagonal / 5000 holds it.
    assert triangles < 100_000
    assert (out / "display.bin").stat().st_size < 4_000_000
    assert _mesh(imported["small_fillets"], tmp_path / "mesh").element_count > 0


def _pin_bond(topology: Topology) -> float:
    """The area of the bond between the plate's hole and the pin's side inside it. The import
    imprints the two (M20.26, ADR-253), so the pin's side is three faces: the one inside the
    plate, between z = 0 and 10 mm, and one on each side of it."""
    faces = {f.tag: f for f in topology.faces}
    inside = [
        b
        for b in topology.bonds or []
        if all(abs(faces[t].centroid[2] - 5 * MM) < 1e-9 for t in b.faces)
    ]
    (bond,) = inside
    return bond.area


def test_a_thin_pin_in_a_large_plate_imports_with_its_bond(
    imported: dict[str, tuple[Path, Path, Topology]],
) -> None:
    # The pin's side inside the 10 mm plate: 2 pi r t.
    _, _, wide = imported["pin_03"]
    assert _pin_bond(wide) == pytest.approx(2 * math.pi * 0.3 * MM * 10 * MM, rel=0.01)
    assert len(wide.bonds or []) == 1
    # A 0.2 mm pin: Gmsh's surface mesher ran for more than 12 minutes with a floor of 1/1500 of
    # the diagonal (and took 188 s before M20.16); about 20 s now. Its bond is found, with about
    # a third of its area: ADR-229 states the limit.
    _, _, thin = imported["pin_01"]
    assert SECONDS["pin_01"] < 120
    assert 0 < _pin_bond(thin) < 2 * math.pi * 0.1 * MM * 10 * MM
    # A pin this far under the display floor is drawn so coarsely that its two sides outside the
    # plate also read as touching the hole, with a few percent of the hole's area each: two
    # candidate bonds more than the one before M20.26, when the pin's side was one face (ADR-253
    # states it with ADR-229's limit).
    assert len(thin.bonds or []) <= 3
    assert sum(b.area for b in thin.bonds or []) < 2 * math.pi * 0.1 * MM * 10 * MM


# ---- the rules ----------------------------------------------------------------------------------


def test_no_extent_is_a_length_within_the_re_import_tolerance_of_the_model() -> None:
    assert no_extent(1.1e-13, 0.075)
    assert no_extent(0.0, 0.075)
    assert not no_extent(1e-6, 0.075)


def test_the_display_mesh_has_a_floor_and_sizes_each_face_by_its_own_curvature() -> None:
    assert importer.DISPLAY_MIN_SIZE_FRACTION == pytest.approx(1 / 5000)
    assert importer.DISPLAY_MIN_SIZE_FRACTION < importer.DISPLAY_MAX_SIZE_FRACTION


def _with_edge_lengths(topology: Topology, lengths: dict[int, float]) -> Topology:
    edges = [e.model_copy(update={"length": lengths.get(e.tag, e.length)}) for e in topology.edges]
    return topology.model_copy(update={"edges": edges})


def test_a_pole_edge_s_round_off_is_no_mismatch_on_a_second_read(
    imported: dict[str, tuple[Path, Path, Topology]],
) -> None:
    _, _, topology = imported["sharp_cone"]
    (pole,) = _pole_edges(topology)
    other = next(e for e in topology.edges or [] if e.tag != pole)
    # The drilled block's tip measured 7.074e-15 m on one read and 7.068e-15 m on the other.
    assert topology_mismatch(topology, _with_edge_lengths(topology, {pole: 7.068e-15})) == []
    longer = _with_edge_lengths(topology, {other.tag: other.length * (1 + 1e-6)})
    assert topology_mismatch(topology, longer) == sorted(other.faces)


def test_only_an_edge_of_no_extent_may_have_no_segments(
    imported: dict[str, tuple[Path, Path, Topology]], tmp_path: Path
) -> None:
    _, _, topology = imported["sphere"]
    mesh = _mesh(imported["sphere"], tmp_path / "mesh")
    assert mesh_mismatches(mesh, topology) == []
    (seam,) = [e.tag for e in topology.edges or [] if not no_extent(e.length, topology.size)]
    lost = replace(mesh, edges={**mesh.edges, seam: []})
    assert mesh_mismatches(lost, topology) == [f"edge {seam} has no segments"]


def test_a_sharp_tip_is_named_only_on_a_cone_that_closes_in_a_point(
    imported: dict[str, tuple[Path, Path, Topology]],
) -> None:
    gmsh_said = "Volume meshing failed: Invalid boundary mesh (overlapping facets) on surface 1"
    cone = imported["sharp_cone"][2]
    assert meshing.sharp_tip(gmsh_said, cone) == 1
    assert meshing.sharp_tip(gmsh_said.replace("surface 1", "surface 2"), cone) is None
    assert meshing.sharp_tip("Volume meshing failed: PLC error", cone) is None
    # A face of the sphere closes in points too, but is no cone: the plain message stays.
    assert meshing.sharp_tip(gmsh_said, imported["sphere"][2]) is None
