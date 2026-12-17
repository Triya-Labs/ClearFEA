# Display mesh file (`display.bin`)

The import job tessellates every face of the geometry and writes one binary file that the viewer renders and picks faces on (ARCHITECTURE.md section 3, step 3). It is a curvature-sized surface mesh, separate from the analysis mesh. The mesh job writes the same format for an analysis mesh's surface (one triangle per triangular element face, two per quadrilateral), which the viewer draws with its element edges, and the solve job for a run's result surface (`surface.bin`). Writer and reader: `worker/clearfea_worker/geometry/display.py`. Served by `GET /api/geometries/:id/display` and `GET /api/meshes/:id/display`.

Little-endian, no padding:

| Part | Type | Count | Meaning |
| --- | --- | --- | --- |
| magic | 4 bytes | 1 | `CFDM` |
| version | uint32 | 1 | `1` or `2` |
| vertexCount | uint32 | 1 | |
| triangleCount | uint32 | 1 | |
| faceCount | uint32 | 1 | |
| positions | float32 | 3 × vertexCount | x, y, z in metres |
| indices | uint32 | 3 × triangleCount | vertex indices into `positions` |
| faces | 5 × 4 bytes | faceCount | int32 `faceTag`, uint32 `firstVertex`, `vertexCount`, `firstTriangle`, `triangleCount` |
| sides | uint8 | triangleCount | version 2 only: which of each triangle's sides are element edges (below) |

The header is 20 bytes, so `positions` starts at byte 20 and can be viewed directly as a `Float32Array`. Faces are stored in ascending tag order. Each face owns its run of vertices (vertices on a shared edge are repeated per face) and its run of triangles, whose indices point only into that face's vertices. A viewer can therefore shade each face smoothly and keep sharp edges between faces, and a picked triangle index resolves to its face tag through the `firstTriangle` ranges. Face tags are the ones in `topology.json`.

## Version 2: the sides of each triangle (M20.56, ADR-314)

Version 2 is version 1 with one byte per triangle after the face table, in triangle order. Bit k (k = 0, 1, 2) of a triangle's byte is set when its side from its vertex k to its vertex k + 1 (vertex 2 to vertex 0 for k = 2) is a side of the element face the triangle lies on, an element edge; it is clear for a side across the inside of an element face. The other five bits are zero. A version 1 file reads as if every byte were 7: every side is an element edge.

The mesh job draws a 20-node hexahedron's face, an 8-node quadrilateral with corners a, b, c, d in order, as the triangles (a, b, c) and (a, c, d) through its corners. Their bytes are 3 (sides a–b and b–c) and 6 (sides c–d and d–a): the diagonal a–c is in neither, so the viewer draws the quadrilateral as four lines. A triangle of a tetrahedron's face has 7.

A writer writes version 2 only when some side is not an element edge, so a geometry's display mesh, a mesh of tetrahedra alone and a run's result surface are version 1, byte for byte as before; a mesh with a hexahedron is version 2, and the triangles of its tetrahedral bodies carry 7. A reader of this file reads both versions.

A change to this layout bumps the version, and readers refuse versions they do not know.
