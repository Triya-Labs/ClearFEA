# Volume mesh file (`mesh.bin`)

The mesh job writes the analysis mesh of a geometry as one binary file (ARCHITECTURE.md section 3, step 5; ADR-028). It holds the nodes, the elements of each body as one block, for every face tag the element faces that lie on it, so the deck generator (M1.7) can turn a face tag into a CalculiX surface without Gmsh, for every edge tag the mesh segments along it, for supports on edges (version 2, ADR-105), and since version 3 the element type of each block and the faces where two bodies touch (SPEC 4.9, M20.4a, ADR-212). Writer and reader: `worker/clearfea_worker/meshing/volume.py`. The viewer draws the mesh from its own display file (`display.bin` of the mesh, same format as `display-mesh.md`). Since M3.4 the API also serves a run's `mesh.bin` (`GET /api/runs/:id/mesh`) for cut planes, which the viewer reads with `apps/web/src/viewer/section.ts` (ADR-053); the verification harness reads its node positions with `verification/harness/binfiles.py`. Since M20.9c the owner reads a mesh's own file at `GET /api/meshes/:id/volume`, and since M20.10h (ADR-273) the Mesh tab's Mesh file export reads it there, faces table included (`parseVolumeMesh`), and writes it as MSH, VTK, UNV or Nastran bulk data in the browser (`apps/web/src/viewer/meshExport.ts`).

Every reader reads versions 1, 2 and 3: a stored run must always open. The committed files `fixtures/volume-mesh-v2.bin` (a version 2 mesh of two touching blocks, written before version 3), `fixtures/volume-mesh-v3.bin` (the same mesh as version 3) and `fixtures/volume-mesh-v3-hex.bin` (a block of 20-node hexahedra beside one of 10-node tetrahedra) hold the three readers and the writer to this document.

## Version 3

Little-endian, no padding:

| Part | Type | Count | Meaning |
| --- | --- | --- | --- |
| magic | 4 bytes | 1 | `CFVM` |
| version | uint32 | 1 | `3` |
| order | uint32 | 1 | `1` (linear elements) or `2` (quadratic elements); every block's element type is of this order |
| nodeCount | uint32 | 1 | |
| elementCount | uint32 | 1 | |
| nodeIndexCount | uint32 | 1 | node indices in `elements`: the sum over blocks of `elementCount × nodesPerElement` |
| blockCount | uint32 | 1 | one block per body |
| faceCount | uint32 | 1 | |
| entryCount | uint32 | 1 | total element faces over all faces |
| edgeCount | uint32 | 1 | |
| segmentCount | uint32 | 1 | total mesh segments over all edges |
| interfaceCount | uint32 | 1 | |
| positions | float64 | 3 × nodeCount | x, y, z in metres |
| elements | uint32 | nodeIndexCount | node indices into `positions`, block by block, each element's nodes in Gmsh's order for its type |
| blocks | 5 × 4 bytes | blockCount | int32 `bodyTag`, uint32 `typeCode`, `nodesPerElement`, `firstElement`, `elementCount` |
| faces | 3 × 4 bytes | faceCount | int32 `faceTag`, uint32 `firstEntry`, `entryCount` |
| entries | 2 × 4 bytes | entryCount | uint32 `element`, uint32 `localFace` |
| edges | 3 × 4 bytes | edgeCount | int32 `edgeTag`, uint32 `firstSegment`, `segmentCount` |
| segments | n × 4 bytes | segmentCount | uint32 node indices, n = 2 (order 1) or 3 (order 2): the segment's two ends, then its middle node |
| interfaces | 3 × 4 bytes | interfaceCount | int32 `faceA`, int32 `faceB`, uint32 `finer` |

The header is 48 bytes, so `positions` starts on an 8-byte boundary. Node and element numbers are 0-based indices into their arrays; the deck generator adds 1 when it writes CalculiX ids. Blocks, faces and edges are stored in ascending tag order. The blocks follow one another without a gap: the first starts at element 0 and each starts where the one before ends, so element `e` belongs to the block whose run holds it, and its nodes start after all the nodes of the elements before it. Body, face and edge tags are the ones in `topology.json`.

### Element types

| typeCode | Element | CalculiX family | Order | Nodes | Local faces |
| --- | --- | --- | --- | --- | --- |
| 1 | 4-node tetrahedron | C3D4 | 1 | 4 | 4 |
| 2 | 10-node tetrahedron | C3D10 | 2 | 10 | 4 |
| 3 | 8-node hexahedron | C3D8 | 1 | 8 | 6 |
| 4 | 20-node hexahedron | C3D20 (C3D20R) | 2 | 20 | 6 |
| 5 | 6-node wedge, reserved | C3D6 | 1 | 6 | none yet |
| 6 | 15-node wedge, reserved | C3D15 | 2 | 15 | none yet |

The CalculiX family names the element's shape and nodes; which element is written (C3D20R or C3D20, for example) is the deck generator's choice. The wedge codes are reserved so they are never given to anything else; no mesh holds wedges at launch (SPEC 4.10, 5), and readers refuse a block of them as a file that is not valid. `nodesPerElement` repeats the type's node count, and a reader refuses a block where the two differ, or whose type is not of the header's order.

A body is one block: all its elements are of one type. A reader that cannot take a type yet refuses the file with a plain message naming the body and the elements. Since M20.5a (the deck generator), M20.7a (the result reader) and M20.7b (the viewer's cut planes, iso-surfaces, threshold and export, ADR-220) every reader takes 20-node hexahedra beside tetrahedra; 8-node hexahedra are refused by all but the format's own (no linear hexahedron at launch, SPEC 4.10).

### Node order and local faces

Elements list their nodes in Gmsh's order (the Gmsh reference manual, "Node ordering"). This is not CalculiX's order; the deck generator maps it, per type.

**Tetrahedra.** The four corners first, then, for 10 nodes, the mid-edge nodes of edges (0,1), (1,2), (2,0), (3,0), (3,2), (3,1). `localFace` names the element face by its three corner nodes:

| localFace | Corners |
| --- | --- |
| 0 | 0, 1, 2 |
| 1 | 0, 1, 3 |
| 2 | 0, 2, 3 |
| 3 | 1, 2, 3 |

The order inside a tetrahedron's row says nothing about the face's orientation.

**Hexahedra.** The eight corners first: corners 0 to 3 go round the bottom (in the reference cube, (-1,-1,-1), (1,-1,-1), (1,1,-1), (-1,1,-1)) and corners 4 to 7 lie above them in the same order. Then, for 20 nodes, the mid-edge nodes of edges (0,1), (0,3), (0,4), (1,2), (1,5), (2,3), (2,6), (3,7), (4,5), (4,7), (5,6), (6,7), which is Gmsh's order. `localFace` names the element face by its four corner nodes, listed going round the face, counter-clockwise seen from outside the element (Gmsh's own face order):

| localFace | Corners |
| --- | --- |
| 0 | 0, 3, 2, 1 |
| 1 | 0, 1, 5, 4 |
| 2 | 0, 4, 7, 3 |
| 3 | 1, 2, 6, 5 |
| 4 | 2, 3, 7, 6 |
| 5 | 4, 5, 6, 7 |

Mapping these to CalculiX's face numbers is the deck generator's job and is checked there against the CalculiX manual (for hexahedra, M20.5a).

### Interfaces

One row for each pair of faces of two different bodies that touch over an area, so that bonds between bodies meshed on their own need no second detection: `faceA` and `faceB` are the two face tags, the smaller first, and `finer` is `0` when `faceA` has the finer mesh and `1` when `faceB` has. The finer side is the face with the smaller mean element face; when the two means are within a quarter of each other, the face with the smaller area, then the larger tag. That is the rule by which a bond's slave face is chosen (M4.3, `finer_face` in `volume.py`, which the deck generator's ties call). Today's mesher lists `topology.json`'s candidate bonds (M4.2), every one, whether or not a simulation keeps it; a geometry imported before M4.2 has none listed. Rows are stored in ascending order of `faceA`, then `faceB`, and both faces are in the face table.

## Version 2

Meshes made from 2026-10-21 (ADR-105) until M20.4a. Tetrahedra only, a body table in place of the blocks, no interfaces:

| Part | Type | Count | Meaning |
| --- | --- | --- | --- |
| magic | 4 bytes | 1 | `CFVM` |
| version | uint32 | 1 | `2` |
| order | uint32 | 1 | `1` (4-node tetrahedra) or `2` (10-node tetrahedra) |
| nodeCount | uint32 | 1 | |
| elementCount | uint32 | 1 | |
| bodyCount | uint32 | 1 | |
| faceCount | uint32 | 1 | |
| entryCount | uint32 | 1 | total element faces over all faces |
| edgeCount | uint32 | 1 | |
| segmentCount | uint32 | 1 | total mesh segments over all edges |
| positions | float64 | 3 × nodeCount | x, y, z in metres |
| elements | uint32 | n × elementCount | node indices into `positions`, n = 4 or 10 |
| bodies | 3 × 4 bytes | bodyCount | int32 `bodyTag`, uint32 `firstElement`, `elementCount` |
| faces | 3 × 4 bytes | faceCount | int32 `faceTag`, uint32 `firstEntry`, `entryCount` |
| entries | 2 × 4 bytes | entryCount | uint32 `element`, uint32 `localFace` |
| edges | 3 × 4 bytes | edgeCount | int32 `edgeTag`, uint32 `firstSegment`, `segmentCount` |
| segments | n × 4 bytes | segmentCount | uint32 node indices, n = 2 (order 1) or 3 (order 2) |

The header is 40 bytes. Bodies, faces and edges are stored in ascending tag order, and each body owns one contiguous run of elements. Node order and local faces are those of the tetrahedra above. The writer still writes version 2 for a tetrahedral mesh without interfaces when asked (`write_volume_mesh(..., version=2)`), for the tests that compare a deck made from each version; the mesh job writes version 3 only.

## Version 1

Meshes made before 2026-10-21 have version 2's layout with a 32-byte header that stops after `entryCount`, and no `edges` or `segments`; readers still read it, with no edges. A setup with a support on edges needs a mesh of version 2 or later (`MeshView.edgesKept`), so such a mesh is made again.

A change to this layout bumps the version, and readers refuse versions they do not know.
