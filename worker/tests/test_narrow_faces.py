# SPDX-License-Identifier: AGPL-3.0-or-later
"""Imports that never finished (M20.34, ADR-264): the families of generated parts found 28 parts
whose import ran past two minutes, of five shapes. Two causes, both a display mesh:

1. the engine's geometry job made its own display mesh, which ClearFEA never read; 24 of the 28
   were still in it at two minutes. The adapter now asks the job for none (``display`` false);
2. behind it ClearFEA's own display mesh did not end, or took minutes, on a curved face far
   narrower than its smallest triangle: the side of a hole narrower than a 6500th of the part,
   a solid cone of 3 degrees, a horn torus, a block's small fillets. Such a face is now drawn
   from the kernel's own triangles (``geometry/narrow_faces.py``), and a model without one has
   the display mesh it had.

The models are written here, for the purpose, with Gmsh's OpenCASCADE kernel.
"""

import json
import math
import time
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.geometry import importer, narrow_faces
from clearfea_worker.geometry.display import FacePatch, read_display
from clearfea_worker.prep import allow, child, importing
from clearfea_worker.spec.geometry_schema import Topology

MM = 1e-3
#: How long each import of the module took, in seconds.
SECONDS: dict[str, float] = {}
#: Every import here ended in about three seconds on a machine of four processors; before, none
#: of the first four ended in two minutes. The limit leaves room for a loaded machine.
LIMIT_S = 60.0


def thin_hole(o: Any) -> None:
    # A 0.01 mm hole through a 100 x 100 x 50 mm block: a 15,000th of the block's diagonal.
    block = o.addBox(0, 0, 0, 100, 100, 50)
    hole = o.addCylinder(50, 50, -1, 0, 0, 52, 0.005)
    o.cut([(3, block)], [(3, hole)])


def deburred_block(o: Any) -> None:
    # Every edge of a 100 x 50 x 20 mm block rounded at 0.05 mm: 4.7 minutes before (ADR-229).
    import gmsh

    block = o.addBox(0, 0, 0, 100, 50, 20)
    o.synchronize()
    o.fillet([block], [tag for _, tag in gmsh.model.getEntities(1)], [0.05])


def needle(o: Any) -> None:
    # A solid cone closing in a point with a half angle of 3 degrees.
    o.addCone(0, 0, 0, 0, 0, 100, 100 * math.tan(math.radians(3)), 0)


def horn_torus(o: Any) -> None:
    # A torus whose ring radius is its tube radius: it closes in a point at its centre.
    o.addTorus(0, 0, 0, 20, 20)


def plate_with_hole(o: Any) -> None:
    # Nothing narrow: a 20 mm hole through a 200 x 100 x 10 mm plate.
    plate = o.addBox(0, 0, 0, 200, 100, 10)
    hole = o.addCylinder(100, 50, -1, 0, 0, 12, 10)
    o.cut([(3, plate)], [(3, hole)])


def thin_pin_in_plate(o: Any) -> None:
    # A pin of 0.1 mm radius, a solid of its own, through a 1000 x 1000 x 10 mm plate.
    plate = o.addBox(-500, -500, 0, 1000, 1000, 10)
    hole = o.addCylinder(0, 0, -1, 0, 0, 12, 0.1)
    o.cut([(3, plate)], [(3, hole)])
    o.addCylinder(0, 0, -10, 0, 0, 30, 0.1)


MODELS: dict[str, Callable[[Any], None]] = {
    "thin_hole": thin_hole,
    "deburred_block": deburred_block,
    "needle": needle,
    "horn_torus": horn_torus,
    "plate_with_hole": plate_with_hole,
    "thin_pin": thin_pin_in_plate,
}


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


@contextmanager
def _session(build: Callable[[Any], None], folder: Path) -> Iterator[tuple[Any, float]]:
    """The model ``build`` makes, read in metres as an import reads it, in a Gmsh session of its
    own, with its diagonal."""
    import gmsh

    step = _write(folder / f"session-{len(list(folder.iterdir()))}.step", build)
    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.option.setNumber("General.NumThreads", 1)
        gmsh.option.setString("Geometry.OCCTargetUnit", "M")
        gmsh.model.add("narrow")
        gmsh.model.occ.importShapes(str(step))
        gmsh.model.occ.synchronize()
        box = gmsh.model.getBoundingBox(-1, -1)
        yield gmsh, math.dist(box[:3], box[3:])
    finally:
        gmsh.finalize()


Imported = dict[str, tuple[Path, Topology]]


@pytest.fixture(scope="module")
def imported(tmp_path_factory: pytest.TempPathFactory) -> Imported:
    folder = tmp_path_factory.mktemp("narrow")
    # Gmsh's API is one model per process: the files are written in turn, then imported side by
    # side (each import is two child processes).
    steps = {name: _write(folder / f"{name}.step", build) for name, build in MODELS.items()}

    def run(name: str) -> tuple[str, tuple[Path, Topology]]:
        out = folder / name
        started = time.monotonic()
        importing.import_geometry(
            steps[name], out, None, stopped=lambda: time.monotonic() - started > 4 * LIMIT_S
        )
        SECONDS[name] = time.monotonic() - started
        document = json.loads((out / "topology.json").read_text())
        return name, (out, Topology.model_validate(document))

    with ThreadPoolExecutor(4) as pool:
        return dict(pool.map(run, MODELS))


def _enclosed(patches: list[FacePatch]) -> float:
    """The volume the display triangles enclose, positive when they are wound outwards."""
    volume = 0.0
    for patch in patches:
        p = patch.positions
        for i in range(0, len(patch.triangles), 3):
            a, b, c = (patch.triangles[i + k] * 3 for k in range(3))
            ax, ay, az = p[a : a + 3]
            bx, by, bz = p[b : b + 3]
            cx, cy, cz = p[c : c + 3]
            volume += (
                ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)
            ) / 6
    return volume


def _triangles(patches: list[FacePatch]) -> int:
    return sum(len(p.triangles) // 3 for p in patches)


# ---- the imports --------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("name", "faces", "most_triangles"),
    [
        ("thin_hole", 7, 5_000),
        ("deburred_block", 26, 10_000),
        ("needle", 2, 10_000),
        ("horn_torus", 1, 50_000),
    ],
)
def test_a_part_with_a_face_too_narrow_for_the_display_mesh_imports_in_seconds(
    imported: Imported, name: str, faces: int, most_triangles: int
) -> None:
    out, topology = imported[name]
    assert SECONDS[name] < LIMIT_S
    assert len(topology.faces) == faces
    patches = read_display(out / "display.bin")
    # Every face is drawn, with few triangles, wound outwards like the faces Gmsh meshes: the
    # triangles enclose the body's volume, within what chords leave of a curved face.
    assert [p.tag for p in patches] == [f.tag for f in topology.faces]
    assert all(len(p.triangles) >= 3 for p in patches)
    assert _triangles(patches) < most_triangles
    volume = sum(b.volume for b in topology.bodies)
    assert _enclosed(patches) == pytest.approx(volume, rel=0.02)


def test_the_side_of_a_thin_hole_is_drawn_round_with_its_corners_on_the_hole(
    imported: Imported,
) -> None:
    out, topology = imported["thin_hole"]
    (side,) = [f for f in topology.faces if f.type == "cylinder"]
    (patch,) = [p for p in read_display(out / "display.bin") if p.tag == side.tag]
    radius = 0.005 * MM
    corners = [patch.positions[i : i + 3] for i in range(0, len(patch.positions), 3)]
    for x, y, z in corners:
        assert math.hypot(x - 50 * MM, y - 50 * MM) == pytest.approx(radius, rel=1e-3)
        assert -1e-9 <= z <= 50 * MM + 1e-9
    # Round: at least eight sides, where the triangles Gmsh makes at the floor reached round it.
    around = {round(math.atan2(y - 50 * MM, x - 50 * MM), 3) for x, y, _ in corners}
    assert len(around) >= 8
    # And few: a hole five million times longer than the triangles' sides would be.
    assert len(patch.triangles) // 3 <= 4 * len(around)


def test_a_block_s_small_rounds_no_longer_set_the_size_of_its_flat_faces(
    imported: Imported,
) -> None:
    out, topology = imported["deburred_block"]
    flat = {f.tag for f in topology.faces if f.type == "plane"}
    assert len(flat) == 6
    patches = read_display(out / "display.bin")
    # Before, each long edge of a flat face carried a node every 0.02 mm of its 100 mm.
    assert max(len(p.triangles) // 3 for p in patches if p.tag in flat) < 2_000


def _as_before(gmsh: Any, size: float) -> list[FacePatch]:
    """The display mesh as it was made before M20.34: the four options and one mesh by Gmsh."""
    gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", importer.DISPLAY_CURVATURE_ELEMENTS)
    gmsh.option.setNumber("Mesh.MeshSizeMax", size * importer.DISPLAY_MAX_SIZE_FRACTION)
    gmsh.option.setNumber("Mesh.MeshSizeMin", size * importer.DISPLAY_MIN_SIZE_FRACTION)
    gmsh.option.setNumber("Mesh.MeshSizeExtendFromBoundary", 0)
    gmsh.model.mesh.generate(2)
    tags, coords, _ = gmsh.model.mesh.getNodes()
    xyz = {int(t): [float(c) for c in coords[3 * i : 3 * i + 3]] for i, t in enumerate(tags)}
    patches = []
    for _, face in gmsh.model.getEntities(2):
        local: dict[int, int] = {}
        positions: list[float] = []
        triangles: list[int] = []
        for conn in gmsh.model.mesh.getElements(2, face)[2]:
            for node in (int(n) for n in conn):
                if node not in local:
                    local[node] = len(local)
                    positions.extend(xyz[node])
                triangles.append(local[node])
        patches.append(FacePatch(face, positions, triangles))
    return patches


def test_a_model_without_a_narrow_face_is_meshed_by_gmsh_alone(
    imported: Imported, tmp_path: Path
) -> None:
    assert SECONDS["plate_with_hole"] < LIMIT_S
    with _session(plate_with_hole, tmp_path) as (gmsh, size):
        floor = size * importer.DISPLAY_MIN_SIZE_FRACTION
        assert narrow_faces.narrow_faces(gmsh, size, floor) == []
        patches = importer.tessellate(gmsh, size)
        # Nothing was eased or hidden on the way: the session is as a mesh by Gmsh leaves it.
        assert gmsh.option.getNumber("Mesh.MeshOnlyVisible") == 0
        assert all(gmsh.model.getVisibility(2, tag) for _, tag in gmsh.model.getEntities(2))
    with _session(plate_with_hole, tmp_path) as (gmsh, size):
        before = _as_before(gmsh, size)
    # To the last node: the display mesh it had.
    assert patches == before
    assert _triangles(patches) > 500


def test_a_thin_pin_s_bond_has_its_area(imported: Imported) -> None:
    # A pin of 0.1 mm radius through a 10 mm plate of 1.4 m: its side was drawn so coarsely that
    # the bond had a third of its area and two false ones stood beside it (ADR-229, ADR-253).
    _, topology = imported["thin_pin"]
    assert SECONDS["thin_pin"] < LIMIT_S
    faces = {f.tag: f for f in topology.faces}
    bonds = topology.bonds or []
    (inside,) = [
        b for b in bonds if all(abs(faces[t].centroid[2] - 5 * MM) < 1e-9 for t in b.faces)
    ]
    assert inside.area == pytest.approx(2 * math.pi * 0.1 * MM * 10 * MM, rel=0.02)
    assert len(bonds) == 1


# ---- the rule -----------------------------------------------------------------------------------


def _narrow(build: Callable[[Any], None], folder: Path) -> list[str]:
    with _session(build, folder) as (gmsh, size):
        floor = size * importer.DISPLAY_MIN_SIZE_FRACTION
        return [gmsh.model.getType(2, t) for t in narrow_faces.narrow_faces(gmsh, size, floor)]


def _cone(half_angle: float) -> Callable[[Any], None]:
    return lambda o: o.addCone(0, 0, 0, 0, 0, 100, 100 * math.tan(math.radians(half_angle)), 0)


def _hole(diameter: float) -> Callable[[Any], None]:
    def build(o: Any) -> None:
        block = o.addBox(0, 0, 0, 100, 100, 50)
        hole = o.addCylinder(50, 50, -1, 0, 0, 52, diameter / 2)
        o.cut([(3, block)], [(3, hole)])

    return build


def _fillet(radius: float) -> Callable[[Any], None]:
    def build(o: Any) -> None:
        import gmsh

        block = o.addBox(0, 0, 0, 100, 50, 20)
        o.synchronize()
        o.fillet([block], [gmsh.model.getEntities(1)[0][1]], [radius])

    return build


def test_a_strip_is_narrow_under_eight_floors_of_width(tmp_path: Path) -> None:
    # The block's diagonal is 113.6 mm, so the floor is 0.0227 mm and eight floors 0.18 mm; a
    # fillet's strip is a quarter of a circle wide, 1.57 times its radius.
    assert _narrow(_fillet(0.1), tmp_path) == ["Cylinder"]
    assert _narrow(_fillet(0.2), tmp_path) == []
    assert _narrow(_fillet(5), tmp_path) == []


def test_a_hole_is_narrow_by_the_way_round_it(tmp_path: Path) -> None:
    # The block's diagonal is 150 mm, the floor 0.03 mm, eight floors 0.24 mm round: 0.076 mm.
    assert _narrow(_hole(0.05), tmp_path) == ["Cylinder"]
    assert _narrow(_hole(0.1), tmp_path) == []
    assert _narrow(_hole(20), tmp_path) == []


def test_a_face_closing_in_a_point_is_narrow_when_it_closes_slowly(tmp_path: Path) -> None:
    # A cone is under three floors round for 0.48 / sin(half angle) floors of its length, and
    # narrow when that is more than two: under 13.8 degrees.
    assert _narrow(_cone(3), tmp_path) == ["Cone"]
    assert _narrow(_cone(10), tmp_path) == ["Cone"]
    assert _narrow(_cone(20), tmp_path) == []
    assert _narrow(_cone(60), tmp_path) == []
    # A sphere's poles are half a floor of such a stretch; a torus has none unless it closes.
    assert _narrow(lambda o: o.addSphere(0, 0, 0, 25), tmp_path) == []
    assert _narrow(lambda o: o.addTorus(0, 0, 0, 60, 20), tmp_path) == []
    assert _narrow(horn_torus, tmp_path) == ["Torus"]


def test_flat_faces_are_never_narrow(tmp_path: Path) -> None:
    # A 0.01 mm step: flat slivers, which Gmsh meshes between their edges' nodes.
    def stepped(o: Any) -> None:
        o.fuse([(3, o.addBox(0, 0, 0, 100, 100, 50))], [(3, o.addBox(0, 0, 50, 50, 100, 0.01))])

    assert _narrow(stepped, tmp_path) == []


def test_the_edges_of_a_narrow_face_get_the_nodes_their_other_faces_ask(tmp_path: Path) -> None:
    with _session(_fillet(0.05), tmp_path) as (gmsh, size):
        floor = size * importer.DISPLAY_MIN_SIZE_FRACTION
        largest = size * importer.DISPLAY_MAX_SIZE_FRACTION
        (strip,) = narrow_faces.narrow_faces(gmsh, size, floor)
        narrow_faces.ease_edges(gmsh, {strip}, floor, largest, importer.DISPLAY_CURVATURE_ELEMENTS)
        gmsh.model.mesh.generate(1)
        edges = narrow_faces._edges(gmsh, strip)
        lengths = {e: gmsh.model.occ.getMass(1, e) for e in edges}
        nodes = {e: len(gmsh.model.mesh.getNodes(1, e)[0]) for e in edges}
    # The two long edges, 20 mm between the strip and a flat face: a node every largest size,
    # not every floor (880 of them). The two quarter circles, 3.5 floors long, are curved as
    # tightly as the strip itself: a node every floor, as before.
    assert sorted(round(length / MM, 3) for length in lengths.values()) == [0.079, 0.079, 20, 20]
    for edge in edges:
        spacing = largest if lengths[edge] > 1 * MM else floor
        assert nodes[edge] == math.ceil(lengths[edge] / spacing) - 1
    assert sorted(nodes.values()) == [3, 3, 3, 3]


def test_a_face_the_kernel_gives_no_triangles_is_left_to_gmsh(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr(importer, "kernel_patches", lambda gmsh, tags, floor: {})
    with _session(_fillet(0.1), tmp_path) as (gmsh, size):
        patches = importer.tessellate(gmsh, size)
        faces = [tag for _, tag in gmsh.model.getEntities(2)]
        assert gmsh.option.getNumber("Mesh.MeshOnlyVisible") == 0
    # Gmsh meshed the strip too, as it did before, with its triangles at the floor.
    assert [p.tag for p in patches] == faces
    assert all(len(p.triangles) >= 3 for p in patches)
    assert _triangles(patches) > 5_000


def test_a_face_or_an_edge_that_cannot_be_measured_goes_the_way_it_went_before(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    def unmeasured(*_: Any) -> Any:
        raise RuntimeError("no measure")

    with _session(_fillet(0.1), tmp_path) as (gmsh, size):
        floor = size * importer.DISPLAY_MIN_SIZE_FRACTION
        (strip,) = narrow_faces.narrow_faces(gmsh, size, floor)
        with monkeypatch.context() as patched:
            patched.setattr(narrow_faces, "_narrow", unmeasured)
            assert narrow_faces.narrow_faces(gmsh, size, floor) == []
        with monkeypatch.context() as patched:
            patched.setattr(gmsh.model.mesh, "importStl", unmeasured)
            assert narrow_faces.kernel_patches(gmsh, [strip], floor) == {}
        eased = importer.tessellate(gmsh, size)
    with _session(_fillet(0.1), tmp_path) as (gmsh, size):
        monkeypatch.setattr(narrow_faces, "_ease", unmeasured)
        plain = importer.tessellate(gmsh, size)
    # The strip is the kernel's either way; without the easing its long edges keep the nodes its
    # curvature asks, and the flat faces beside it start from them.
    assert [p.tag for p in plain] == [p.tag for p in eased]
    assert len(plain[strip - 1].triangles) == len(eased[strip - 1].triangles)
    assert _triangles(plain) > 1.5 * _triangles(eased)


def test_the_same_file_is_drawn_the_same_every_time(imported: Imported, tmp_path: Path) -> None:
    # The kernel's triangles, like Gmsh's, are the same for the same model (ADR-023).
    for name in ("thin_hole", "deburred_block"):
        out, _ = imported[name]
        again = tmp_path / name
        importing.import_geometry(out.parent / f"{name}.step", again, None)
        assert (again / "display.bin").read_bytes() == (out / "display.bin").read_bytes()
        assert (again / "topology.json").read_bytes() == (out / "topology.json").read_bytes()


# ---- the engine's display mesh ------------------------------------------------------------------


def test_the_adapter_asks_the_engine_for_no_display_mesh(tmp_path: Path) -> None:
    step = _write(tmp_path / "plate.step", plate_with_hole)
    document = importing.write_job(step, tmp_path / "job", tmp_path / "out", 1.0)
    assert document["display"] is False
    assert json.loads((tmp_path / "job" / "input.json").read_text())["display"] is False
    # The key is one the allow-list knows; another is refused as before.
    allow.check_geometry_job(document)
    with pytest.raises(allow.Refused):
        allow.check_geometry_job({**document, "draw": False})


def _report(job: Path) -> dict[str, Any]:
    """The engine's report without the times it took."""

    def timeless(value: Any) -> Any:
        if isinstance(value, dict):
            return {k: timeless(v) for k, v in value.items() if "seconds" not in k}
        if isinstance(value, list):
            return [timeless(v) for v in value]
        return value

    return timeless(json.loads((job / "out" / "topology.json").read_text()))


def test_the_engine_s_report_is_the_same_without_its_display_mesh(tmp_path: Path) -> None:
    step = _write(tmp_path / "plate.step", plate_with_hole)
    outcomes = {}
    for display in (True, False):
        job = tmp_path / f"job-{display}"
        document = importing.write_job(step, job, tmp_path / "out", 1.0)
        document["display"] = display
        (job / "input.json").write_text(json.dumps(document))
        outcomes[display] = child.run(importing.GEOMETRY_WORKER, job, on_event=lambda event: None)
        assert outcomes[display].succeeded
    with_mesh, without = tmp_path / "job-True", tmp_path / "job-False"
    assert (with_mesh / "out" / "tess.m0b").is_file()
    assert not (without / "out" / "tess.m0b").exists()
    assert _report(with_mesh) == _report(without)
    assert outcomes[True].result["triangles"] > 0
    assert outcomes[False].result["triangles"] == 0
    counts = [
        {k: v for k, v in outcomes[display].result["stats"].items() if "seconds" not in k}
        for display in (True, False)
    ]
    assert counts[0] == counts[1]
    stages = [e.get("phase") for e in outcomes[False].events if e.get("event") == "progress"]
    assert "tessellate" not in stages
