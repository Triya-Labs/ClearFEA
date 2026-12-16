# SPDX-License-Identifier: AGPL-3.0-or-later
"""The mesh export's files read by Gmsh (M20.10h, ADR-273).

The workbench writes a ready mesh as an MSH, VTK, UNV or BDF file in the browser
(``apps/web/src/viewer/meshExport.ts``). ``packages/spec/fixtures/mesh-export/`` holds that
export of ``volume-mesh-v3-hex.bin`` (a 20-node hexahedron and a 10-node tetrahedron, lengths in
metres), which the web app's test holds equal to what the writer writes now. Here Gmsh, a reader
the writer did not come from, opens each file: every node where the mesh has it, numbered as the
deck numbers it, and every element of the type it is, with its nodes in Gmsh's own order, which
is the mesh's. Gmsh's own reader turns each format's node order back into its own, so a wrong
order in the writer shows here as a node out of place.

Gmsh 4.15's VTK reader cannot read back its own quadratic hexahedron (it puts the mid-edge nodes
in VTK's order where it should take them out of it, which the test below shows on Gmsh's own
file), so for the VTK file the hexahedron's corners and its set of nodes are held, and the order
of its mid-edge nodes was checked with VTK's own reader by hand (ADR-273). Its tetrahedron is held
node for node.
"""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest

from clearfea_worker.meshing.volume import VolumeMesh, read_volume_mesh

FIXTURES = Path(__file__).resolve().parents[2] / "packages" / "spec" / "fixtures"
EXPORTS = FIXTURES / "mesh-export"

#: Gmsh's element type numbers.
TET10, HEX20, TRI6, QUAD8 = 11, 17, 9, 16


@pytest.fixture(scope="module")
def mesh() -> VolumeMesh:
    return read_volume_mesh(FIXTURES / "volume-mesh-v3-hex.bin")


@pytest.fixture
def gmsh_session() -> Iterator[object]:
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        yield gmsh
    finally:
        gmsh.finalize()


def _mesh_elements(mesh: VolumeMesh) -> list[list[int]]:
    """Each element's nodes, 1-based, in Gmsh's order, in the mesh's order."""
    out: list[list[int]] = []
    at = 0
    for tag in sorted(mesh.bodies):
        _, count = mesh.bodies[tag]
        n = mesh.element_type(tag).nodes
        for _ in range(count):
            out.append([node + 1 for node in mesh.elements[at : at + n]])
            at += n
    return out


def _read(
    gmsh, path: Path
) -> tuple[dict[int, tuple[float, float, float]], dict[int, tuple[int, list[int]]]]:
    """The nodes and the volume elements Gmsh reads: node coordinates and each element's type
    and nodes, by their numbers."""
    gmsh.open(str(path))
    tags, coords, _ = gmsh.model.mesh.getNodes()
    nodes = {
        int(t): (float(coords[3 * k]), float(coords[3 * k + 1]), float(coords[3 * k + 2]))
        for k, t in enumerate(tags)
    }
    elements: dict[int, tuple[int, list[int]]] = {}
    types, element_tags, node_tags = gmsh.model.mesh.getElements(3)
    for kind, ids, flat in zip(types, element_tags, node_tags, strict=True):
        n = len(flat) // len(ids)
        for k, element in enumerate(ids):
            elements[int(element)] = (int(kind), [int(x) for x in flat[k * n : (k + 1) * n]])
    return nodes, elements


@pytest.mark.parametrize("suffix", ["msh", "unv", "bdf", "vtk"])
def test_gmsh_reads_every_node_and_element_of_the_export(
    gmsh_session, mesh: VolumeMesh, suffix: str
) -> None:
    nodes, elements = _read(gmsh_session, EXPORTS / f"hex-mixed.{suffix}")
    assert len(nodes) == mesh.node_count
    for n in range(mesh.node_count):
        want = mesh.positions[3 * n : 3 * n + 3]
        # Every format writes at least ten significant digits; this mesh's are exact in all.
        assert nodes[n + 1] == pytest.approx(tuple(want), abs=1e-12)
    expected = _mesh_elements(mesh)
    assert sorted(elements) == list(range(1, len(expected) + 1))
    for number, gmsh_nodes in enumerate(expected, start=1):
        kind, read = elements[number]
        assert kind == (HEX20 if len(gmsh_nodes) == 20 else TET10)
        if suffix == "vtk" and kind == HEX20:
            assert read[:8] == gmsh_nodes[:8]
            assert sorted(read) == sorted(gmsh_nodes)
        else:
            assert read == gmsh_nodes, f"element {number} of the {suffix} file"


def test_gmsh_reads_the_msh_files_groups(gmsh_session, mesh: VolumeMesh) -> None:
    gmsh_session.open(str(EXPORTS / "hex-mixed.msh"))
    model = gmsh_session.model
    names = {(dim, tag): model.getPhysicalName(dim, tag) for dim, tag in model.getPhysicalGroups()}
    assert names == {
        (3, 1): "Block",
        (3, 2): "Cap",
        (2, 1): "Face 1",
        (2, 2): "Face 2",
        (2, 3): "Face 3",
        (2, 4): "Face 4",
    }
    # Each face's surface elements: one per element face the mesh lists on it, a quadrilateral of
    # eight nodes on the hexahedron and a triangle of six on the tetrahedron.
    for tag, entries in mesh.faces.items():
        types, ids, _ = model.mesh.getElements(2, tag)
        shapes = {
            QUAD8 if mesh.types.get(_body_of(mesh, element)) == 4 else TRI6
            for element, _ in entries
        }
        assert sorted(int(t) for t in types) == sorted(shapes)
        assert sum(len(x) for x in ids) == len(entries)


def _body_of(mesh: VolumeMesh, element: int) -> int:
    for tag, (first, count) in mesh.bodies.items():
        if first <= element < first + count:
            return tag
    raise AssertionError(f"element {element} is in no body")


def test_gmsh_reads_back_its_own_vtk_hexahedron_out_of_order(gmsh_session, tmp_path: Path) -> None:
    """Why the VTK file's hexahedron is held only by its corners and its nodes above: Gmsh writes
    a 20-node hexahedron to VTK and reads it back with its mid-edge nodes moved. If a later Gmsh
    reads it back whole, this test fails, and the test above can hold the VTK file node for node."""
    gmsh = gmsh_session
    gmsh.model.add("cube")
    gmsh.model.occ.addBox(0, 0, 0, 1, 1, 1)
    gmsh.model.occ.synchronize()
    for _, curve in gmsh.model.getEntities(1):
        gmsh.model.mesh.setTransfiniteCurve(curve, 2)
    for _, surface in gmsh.model.getEntities(2):
        gmsh.model.mesh.setTransfiniteSurface(surface)
        gmsh.model.mesh.setRecombine(2, surface)
    gmsh.model.mesh.setTransfiniteVolume(1)
    gmsh.option.setNumber("Mesh.SecondOrderIncomplete", 1)
    gmsh.model.mesh.generate(3)
    gmsh.model.mesh.setOrder(2)
    _, _, written = gmsh.model.mesh.getElements(3)
    path = tmp_path / "cube.vtk"
    gmsh.write(str(path))
    gmsh.clear()
    _, read = _read(gmsh, path)
    [(kind, nodes)] = list(read.values())
    assert kind == HEX20
    before = [int(x) for x in written[0]]
    assert nodes[:8] == before[:8]
    assert nodes != before
