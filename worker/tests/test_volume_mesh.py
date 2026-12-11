# SPDX-License-Identifier: AGPL-3.0-or-later
"""The volume mesh file, mesh.bin (packages/spec/volume-mesh.md): version 3 with element blocks
and interfaces (M20.4a, ADR-212), and the versions 1 and 2 that stored runs still hold.

Three committed files pin the format for every reader (this one, the viewer's in
apps/web/src/viewer/section.ts and the verification harness's): volume-mesh-v2.bin, a version 2
mesh of the two touching blocks (tests/step_models.py, 10 mm, second order) written by the
version 2 writer before M20.4a; volume-mesh-v3.bin, the same mesh as version 3 with its one
interface; and volume-mesh-v3-hex.bin, a 20-node hexahedron and a 10-node tetrahedron (below),
which no reader but this one takes until M20.5a and M20.7a.
"""

import struct
from dataclasses import replace
from pathlib import Path

import pytest

from clearfea_worker.deck import generate_deck
from clearfea_worker.meshing.volume import (
    C3D10,
    C3D20,
    ELEMENT_TYPES,
    HEX_FACES,
    TET_FACES,
    Interface,
    UnsupportedElements,
    VolumeMesh,
    finer_face,
    read_volume_mesh,
    require_tetrahedra,
    write_volume_mesh,
)
from clearfea_worker.results import extract_surface, read_results

from .deck_meshes import GMSH_EDGES, bonded_tets, two_tets

FIXTURES = Path(__file__).resolve().parents[2] / "packages" / "spec" / "fixtures"

#: The bond of the two blocks in volume-mesh-v2.bin: the root block's face 2 against the other
#: block's face 7 (topology.json of tests/step_models.py's two_blocks).
FIXTURE_BOND = (2, 7)

#: Gmsh's mid-edge nodes of a 20-node hexahedron: node 8 + k lies on edge k.
HEX_EDGES = (
    (0, 1),
    (0, 3),
    (0, 4),
    (1, 2),
    (1, 5),
    (2, 3),
    (2, 6),
    (3, 7),
    (4, 5),
    (4, 7),
    (5, 6),
    (6, 7),
)

#: Corners of the unit cube in Gmsh's hexahedron numbering.
CUBE = (
    (0.0, 0.0, 0.0),
    (1.0, 0.0, 0.0),
    (1.0, 1.0, 0.0),
    (0.0, 1.0, 0.0),
    (0.0, 0.0, 1.0),
    (1.0, 0.0, 1.0),
    (1.0, 1.0, 1.0),
    (0.0, 1.0, 1.0),
)


def hex_and_tet() -> VolumeMesh:
    """Body 1 is one 20-node hexahedron on the unit cube (metres), body 2 one 10-node
    tetrahedron on its top: corners 4, 5 and 7 of the cube and an apex at (0, 0, 2). Face 1 is
    the cube's bottom, face 2 its top, face 3 the tetrahedron's base and face 4 its other three
    faces; edge 1 is the cube's edge from corner 0 to corner 1. The cube's top and the
    tetrahedron's base touch, and the tetrahedron's base is the smaller element face."""
    positions = [c for corner in CUBE for c in corner]
    mids: dict[frozenset[int], int] = {}

    def mid(a: int, b: int) -> int:
        key = frozenset((a, b))
        if key not in mids:
            mids[key] = len(positions) // 3
            positions.extend((positions[3 * a + i] + positions[3 * b + i]) / 2 for i in range(3))
        return mids[key]

    cube = [*range(8), *(mid(a, b) for a, b in HEX_EDGES)]
    apex = len(positions) // 3
    positions.extend((0.0, 0.0, 2.0))
    tet = [4, 5, 7, apex]
    tet += [mid(tet[a], tet[b]) for a, b in GMSH_EDGES]
    # The tetrahedron's corners 0, 1, 2 lie on the cube's top: its local face 0 (TET_FACES).
    return VolumeMesh(
        order=2,
        positions=positions,
        elements=cube + tet,
        bodies={1: (0, 1), 2: (1, 1)},
        faces={1: [(0, 0)], 2: [(0, 5)], 3: [(1, 0)], 4: [(1, 1), (1, 2), (1, 3)]},
        edges={1: [0, 1, mid(0, 1)]},
        types={1: C3D20.code},
        interfaces=(Interface((2, 3), 3),),
    )


def fixture_v3() -> VolumeMesh:
    mesh = read_volume_mesh(FIXTURES / "volume-mesh-v2.bin")
    return replace(mesh, interfaces=(Interface(FIXTURE_BOND, finer_face(mesh, *FIXTURE_BOND)),))


def test_a_version_3_file_round_trips(tmp_path: Path) -> None:
    mesh = VolumeMesh(
        order=1,
        positions=[0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 1],
        elements=[0, 1, 2, 3, 1, 2, 3, 4],
        bodies={3: (0, 1), 7: (1, 1)},
        faces={2: [(0, 0), (0, 1)], 1: [(1, 3)]},
        edges={5: [0, 1, 1, 4], 3: [2, 3]},
        interfaces=(Interface((1, 2), 2),),
    )
    path = tmp_path / "mesh.bin"
    write_volume_mesh(path, mesh)
    # Header, 5 nodes, 8 node indices, 2 blocks, 2 faces, 3 entries, 2 edges, 3 segments of 2
    # nodes, 1 interface.
    size = 48 + 5 * 24 + 8 * 4 + 2 * 20 + 2 * 12 + 3 * 8 + 2 * 12 + 3 * 2 * 4 + 12
    assert path.stat().st_size == size
    assert struct.unpack_from("<4sII", path.read_bytes()) == (b"CFVM", 3, 1)
    assert read_volume_mesh(path) == mesh


def test_the_committed_version_2_file_is_still_read() -> None:
    """A stored run's mesh: version 2, written before M20.4a, opens with every part."""
    mesh = read_volume_mesh(FIXTURES / "volume-mesh-v2.bin")
    assert (mesh.order, mesh.node_count, mesh.element_count) == (2, 656, 292)
    assert mesh.bodies == {1: (0, 168), 2: (168, 124)}
    assert sorted(mesh.faces) == list(range(1, 13))
    assert sum(len(pairs) for pairs in mesh.faces.values()) == 232
    assert len(mesh.edges) == 24
    assert (mesh.types, mesh.interfaces) == ({}, ())


def test_the_writer_writes_the_committed_version_2_and_3_files(tmp_path: Path) -> None:
    """The version 2 writer still writes the stored file byte for byte, and the version 3
    writer writes the committed version 3 file that the viewer's and the harness's readers are
    tested on."""
    old = read_volume_mesh(FIXTURES / "volume-mesh-v2.bin")
    write_volume_mesh(tmp_path / "v2.bin", old, version=2)
    assert (tmp_path / "v2.bin").read_bytes() == (FIXTURES / "volume-mesh-v2.bin").read_bytes()
    mesh = fixture_v3()
    # Both blocks are meshed with one size, so the tie rule (M4.3) falls to the faces' areas and
    # then to the larger tag.
    assert mesh.interfaces == (Interface((2, 7), 7),)
    write_volume_mesh(tmp_path / "v3.bin", mesh)
    assert (tmp_path / "v3.bin").read_bytes() == (FIXTURES / "volume-mesh-v3.bin").read_bytes()
    assert read_volume_mesh(FIXTURES / "volume-mesh-v3.bin") == mesh


def test_a_hexahedral_block_is_read_and_written(tmp_path: Path) -> None:
    mesh = hex_and_tet()
    path = tmp_path / "mesh.bin"
    write_volume_mesh(path, mesh)
    assert path.read_bytes() == (FIXTURES / "volume-mesh-v3-hex.bin").read_bytes()
    read = read_volume_mesh(path)
    assert read == mesh
    assert read.element_count == 2
    assert (read.element_type(1), read.element_type(2)) == (C3D20, C3D10)
    # The block table carries each type's code and nodes per element.
    blocks_at = 48 + read.node_count * 24 + 30 * 4
    data = path.read_bytes()
    assert struct.unpack_from("<iIIII", data, blocks_at) == (1, 4, 20, 0, 1)
    assert struct.unpack_from("<iIIII", data, blocks_at + 20) == (2, 2, 10, 1, 1)


def test_the_type_codes_are_those_of_the_format_document() -> None:
    table = {
        code: (t.name, t.shape, t.order, t.nodes, len(t.faces), t.reserved)
        for code, t in ELEMENT_TYPES.items()
    }
    assert table == {
        1: ("C3D4", "tetrahedron", 1, 4, 4, False),
        2: ("C3D10", "tetrahedron", 2, 10, 4, False),
        3: ("C3D8", "hexahedron", 1, 8, 6, False),
        4: ("C3D20", "hexahedron", 2, 20, 6, False),
        5: ("C3D6", "wedge", 1, 6, 0, True),
        6: ("C3D15", "wedge", 2, 15, 0, True),
    }


def _sub(a: tuple[float, ...], b: tuple[float, ...]) -> tuple[float, ...]:
    return tuple(x - y for x, y in zip(a, b, strict=True))


def _cross(u: tuple[float, ...], v: tuple[float, ...]) -> tuple[float, ...]:
    return (u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])


def test_hexahedron_faces_are_the_cube_sides_going_round_outwards() -> None:
    """Each local face of HEX_FACES is one side of the cube, its corners in turn round it, and
    counter-clockwise seen from outside, as Gmsh lists them."""
    sides = set()
    for corners in HEX_FACES:
        points = [CUBE[k] for k in corners]
        fixed = [axis for axis in range(3) if len({p[axis] for p in points}) == 1]
        assert len(fixed) == 1
        sides.add((fixed[0], points[0][fixed[0]]))
        # Consecutive corners differ in one coordinate: the face's edges, not its diagonals.
        for a, b in zip(points, points[1:] + points[:1], strict=True):
            assert sum(x != y for x, y in zip(a, b, strict=True)) == 1
        normal = _cross(_sub(points[2], points[0]), _sub(points[3], points[1]))
        outward = _sub(tuple(sum(c) / 4 for c in zip(*points, strict=True)), (0.5, 0.5, 0.5))
        assert sum(n * o for n, o in zip(normal, outward, strict=True)) > 0
    assert len(sides) == 6


def test_the_hexahedron_numbering_is_gmshs() -> None:
    """The corners, mid-edge nodes and local faces of the format document are Gmsh's own, asked
    of Gmsh: its reference 20-node hexahedron, and the faces of a one-element hexahedral mesh."""
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        _, _, _, count, coords, corners = gmsh.model.mesh.getElementProperties(17)
        assert (count, corners) == (20, 8)
        points = [tuple(coords[3 * k : 3 * k + 3]) for k in range(20)]
        assert points[:8] == [tuple(2 * c - 1 for c in corner) for corner in CUBE]
        for k, (a, b) in enumerate(HEX_EDGES):
            mid = tuple((points[a][i] + points[b][i]) / 2 for i in range(3))
            assert points[8 + k] == pytest.approx(mid)
        gmsh.model.occ.addBox(0, 0, 0, 1, 1, 1)
        gmsh.model.occ.synchronize()
        for _, curve in gmsh.model.getEntities(1):
            gmsh.model.mesh.setTransfiniteCurve(curve, 2)
        for _, surface in gmsh.model.getEntities(2):
            gmsh.model.mesh.setTransfiniteSurface(surface)
            gmsh.model.mesh.setRecombine(2, surface)
        gmsh.model.mesh.setTransfiniteVolume(1)
        gmsh.model.mesh.generate(3)
        _, _, nodes = gmsh.model.mesh.getElements(3)
        element = [int(n) for n in nodes[0]]
        faces = [int(n) for n in gmsh.model.mesh.getElementFaceNodes(5, 4, primary=True)]
        local = tuple(tuple(element.index(n) for n in faces[4 * f : 4 * f + 4]) for f in range(6))
        assert local == HEX_FACES
    finally:
        gmsh.finalize()


def test_tetrahedron_faces_are_unchanged() -> None:
    assert TET_FACES == ((0, 1, 2), (0, 1, 3), (0, 2, 3), (1, 2, 3))


def _damaged(tmp_path: Path, mesh: VolumeMesh, at: int, value: bytes) -> Path:
    path = tmp_path / "mesh.bin"
    write_volume_mesh(path, mesh)
    data = bytearray(path.read_bytes())
    data[at : at + len(value)] = value
    path.write_bytes(bytes(data))
    return path


def _blocks_at(mesh: VolumeMesh) -> int:
    return 48 + mesh.node_count * 24 + len(mesh.elements) * 4


@pytest.mark.parametrize(
    ("row", "message"),
    [
        ((1, 5, 6, 0, 1), "C3D6 elements, which no mesh holds yet"),
        ((1, 9, 20, 0, 1), "an unknown element type"),
        ((1, 4, 10, 0, 1), "does not match its element type"),
        ((1, 3, 20, 0, 1), "does not match its element type"),
        ((1, 4, 20, 1, 1), "out of order"),
        ((3, 4, 20, 0, 1), "out of order"),
    ],
)
def test_the_reader_refuses_a_block_that_is_not_valid(
    tmp_path: Path, row: tuple[int, ...], message: str
) -> None:
    mesh = hex_and_tet()
    path = _damaged(tmp_path, mesh, _blocks_at(mesh), struct.pack("<iIIII", *row))
    with pytest.raises(ValueError, match=message):
        read_volume_mesh(path)


def test_the_reader_refuses_a_face_number_the_element_type_does_not_have(tmp_path: Path) -> None:
    mesh = hex_and_tet()
    # Face 3's one entry names local face 4 of the tetrahedron, which has four (0 to 3); local
    # face 5 of the hexahedron (face 2) is valid.
    at = _blocks_at(mesh) + 2 * 20 + 4 * 12 + 2 * 8
    path = _damaged(tmp_path, mesh, at, struct.pack("<II", 1, 4))
    with pytest.raises(ValueError, match="face 3 names an element face that does not exist"):
        read_volume_mesh(path)


def test_the_reader_refuses_an_interface_that_is_not_valid(tmp_path: Path) -> None:
    mesh = hex_and_tet()
    path = tmp_path / "mesh.bin"
    write_volume_mesh(path, mesh)
    end = path.stat().st_size
    for row in ((3, 2, 0), (2, 3, 2), (2, 9, 0)):
        damaged = _damaged(tmp_path, mesh, end - 12, struct.pack("<iiI", *row))
        with pytest.raises(ValueError, match="interface of faces"):
            read_volume_mesh(damaged)


def test_the_reader_refuses_a_damaged_or_unknown_file(tmp_path: Path) -> None:
    mesh = VolumeMesh(1, [0.0] * 12, [0, 1, 2, 3], {1: (0, 1)}, {1: [(0, 0)]})
    path = tmp_path / "mesh.bin"
    write_volume_mesh(path, mesh)
    path.write_bytes(path.read_bytes()[:-4])
    with pytest.raises(ValueError, match="does not match its header"):
        read_volume_mesh(path)
    path.write_bytes(b"CFDM" + bytes(44))
    with pytest.raises(ValueError, match="not a version 1, 2 or 3 volume mesh"):
        read_volume_mesh(path)
    path.write_bytes(b"CFVM" + struct.pack("<II", 4, 2) + bytes(36))
    with pytest.raises(ValueError, match="not a version 1, 2 or 3 volume mesh"):
        read_volume_mesh(path)


def test_the_reader_reads_a_version_1_file(tmp_path: Path) -> None:
    """Meshes made before edge supports (ADR-105) have no edges and are still read."""
    positions = [0.0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]
    data = (
        struct.pack("<4sIIIIIII", b"CFVM", 1, 1, 4, 1, 1, 1, 1)
        + struct.pack("<12d", *positions)
        + struct.pack("<4I", 0, 1, 2, 3)
        + struct.pack("<iII", 1, 0, 1)
        + struct.pack("<iII", 4, 0, 1)
        + struct.pack("<2I", 0, 2)
    )
    path = tmp_path / "mesh.bin"
    path.write_bytes(data)
    assert read_volume_mesh(path) == VolumeMesh(
        1, positions, [0, 1, 2, 3], {1: (0, 1)}, {4: [(0, 2)]}
    )


def test_the_writer_refuses_what_a_file_cannot_hold(tmp_path: Path) -> None:
    path = tmp_path / "mesh.bin"
    mesh = two_tets(order=2, bodies=2)
    with pytest.raises(ValueError, match="do not follow"):
        write_volume_mesh(path, replace(mesh, bodies={1: (1, 1), 2: (0, 1)}))
    with pytest.raises(ValueError, match="whole element list"):
        write_volume_mesh(path, replace(mesh, bodies={1: (0, 1)}))
    with pytest.raises(ValueError, match="not of order 2"):
        write_volume_mesh(path, replace(mesh, types={1: 1}))
    with pytest.raises(ValueError, match="reserved"):
        write_volume_mesh(path, replace(mesh, types={1: 6}))
    with pytest.raises(ValueError, match="smaller first"):
        write_volume_mesh(path, replace(mesh, interfaces=(Interface((3, 1), 1),)))
    with pytest.raises(ValueError, match="tetrahedra only and no interfaces"):
        write_volume_mesh(path, hex_and_tet(), version=2)


# --- The readers that take tetrahedra only until M20.5a, M20.5b and M20.7a ---


def test_hexahedra_are_refused_with_a_plain_message() -> None:
    mesh = hex_and_tet()
    with pytest.raises(UnsupportedElements) as refused:
        require_tetrahedra(mesh, "write into the solver input")
    assert str(refused.value) == (
        "Body 1 of this mesh is meshed with 20-node hexahedra, which ClearFEA cannot yet write "
        "into the solver input. Mesh it with tetrahedra and try again."
    )
    two = replace(mesh, types={1: C3D20.code, 2: C3D20.code})
    with pytest.raises(UnsupportedElements, match="^Bodies 1 and 2 of this mesh are meshed"):
        require_tetrahedra(two, "solve")
    require_tetrahedra(read_volume_mesh(FIXTURES / "volume-mesh-v3.bin"), "solve")


def test_a_thermal_deck_and_its_result_reader_refuse_hexahedra(tmp_path: Path) -> None:
    """The deck takes hexahedra in a structural analysis since M20.5a (test_deck_hex.py) and
    the result reader since M20.7a (test_results_hex.py); a thermal analysis waits for
    M20.5b, in both."""
    from clearfea_worker.spec.simulation_schema import SimulationSpec

    from .test_deck import fixture_spec

    mesh = hex_and_tet()
    thermal = SimulationSpec.model_validate(fixture_spec() | {"analysis": "steady_thermal"})
    with pytest.raises(UnsupportedElements, match="write into the solver input of a thermal"):
        generate_deck(thermal, mesh)
    with pytest.raises(UnsupportedElements, match="read the heat flows of"):
        read_results(thermal, mesh, tmp_path / "job.frd", tmp_path / "job.dat", "2.21")
    # The surface is drawn: the cube's bottom and top, the tetrahedron's base and sides.
    assert [p.tag for p in extract_surface(mesh).patches] == [1, 2, 3, 4]


# --- Version 3 gives the same deck as version 2 ---


def test_the_fixture_mesh_gives_the_same_deck_from_both_versions(tmp_path: Path) -> None:
    from clearfea_worker.spec.simulation_schema import SimulationSpec

    from .test_deck import fixture_spec

    spec = fixture_spec()
    spec["bodies"] = [{"tag": 1, "material": "steel"}, {"tag": 2, "material": "steel"}]
    spec["bonds"] = [{"faces": list(FIXTURE_BOND), "status": "detected"}]
    model = SimulationSpec.model_validate(spec)
    old = generate_deck(model, read_volume_mesh(FIXTURES / "volume-mesh-v2.bin"))
    new = generate_deck(model, read_volume_mesh(FIXTURES / "volume-mesh-v3.bin"))
    assert new == old
    assert "*EQUATION" in new


def test_finer_face_is_the_tie_rule() -> None:
    """The finer side a version 3 file lists is the bond's slave face (M4.3)."""
    from clearfea_worker.deck.loads.tie import _slave_and_master
    from clearfea_worker.spec.simulation_schema import Bond

    for order in (1, 2):
        mesh = bonded_tets(order)
        slave, master, _, _ = _slave_and_master(mesh, Bond(faces=[1, 3], status="detected"))
        assert finer_face(mesh, 1, 3) == finer_face(mesh, 3, 1) == slave == 3
        assert master == 1
