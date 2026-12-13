# Each element's quality (`quality.bin`)

The mesh job writes, beside `mesh.bin` and `display.bin`, each element's quality metrics and the rows of SPEC 4.3's gate it is on (M20.9c, ADR-245). The browser's quality views (SPEC 4.4, 4.11, 13.3 Mesh / Quality: colour by quality, a histogram bin's elements, the failed or warned elements, a saved selection of them) read it, so every element is shown as the gate measured it, never by a second measure in the browser. The summary (`MeshQuality` in `simulation.schema.json`: the gate's counts, each metric's statistics, histogram and 25 worst elements) stays where it was; this file adds nothing to the verdict.

Writer: `worker/clearfea_worker/prep/quality.py` (`element_file`), called by `prep/mesh_finish.py`. Reader: `apps/web/src/viewer/meshQuality.ts`. The committed `fixtures/mesh-quality-v1.bin` (four elements, written by `worker/tests/test_mesh_quality.py`) holds the writer and the reader to this document. The API serves it as `GET /api/meshes/:id/quality`, and the mesh's `mesh.bin` as `GET /api/meshes/:id/volume`. A mesh made before M20.9c has no such file; the API then answers 404 and the views say to generate the mesh again.

## Version 1

Little-endian, no padding but the one stated:

| Part | Type | Count | Meaning |
| --- | --- | --- | --- |
| magic | 4 bytes | 1 | `CFMQ` |
| version | uint32 | 1 | `1` |
| elementCount | uint32 | 1 | the elements of `mesh.bin`, in its order: element `e` here is element `e` there |
| metricCount | uint32 | 1 | |
| metrics | uint32 | metricCount | the code of each metric whose values follow, in the order they follow |
| rows | uint16 | elementCount | bit `k` set when the element is on row `k` of the gate (table below) |
| padding | bytes | 0 or 2 | to the next multiple of 4 |
| values | float32 | metricCount × elementCount | metric by metric, each element's value; NaN where the metric is not defined for the element's shape or could not be measured |

### Metric codes

The worker's `METRICS`, in its order. A reader skips a code it does not know.

| Code | Metric | Better | Unit |
| --- | --- | --- | --- |
| 0 | Jacobian ratio (`jacobian`) | higher | – |
| 1 | Scaled Jacobian (`scaled_jacobian`) | higher | – |
| 2 | Volume (`volume`) | higher | m³ |
| 3 | Element quality, Ansys's (`element_quality`) | higher | – |
| 4 | SICN (`sicn`) | higher | – |
| 5 | Gamma (`gamma`) | higher | – |
| 6 | Aspect ratio, longest over shortest edge (`aspect`) | lower | – |
| 7 | Skewness (`skewness`), tetrahedra only | lower | – |
| 8 | Smallest angle (`min_angle`) | higher | degrees |
| 9 | Largest angle (`max_angle`) | lower | degrees |
| 10 | Tet shape factor (`shape_factor`), tetrahedra only | higher | – |

### Row bits

The worker's `RULES`, in SPEC 4.3's order. Rows counted in nodes (2 and 3) are never set on an element.

| Bit | Row | Level |
| --- | --- | --- |
| 0 | `jacobian_fail` | blocks a run |
| 1 | `volume_fail` | blocks a run |
| 2 | `duplicate_nodes` | blocks a run (nodes) |
| 3 | `free_nodes` | blocks a run (nodes) |
| 4 | `jacobian_warn` | needs acknowledgement |
| 5 | `aspect_warn` | needs acknowledgement |
| 6 | `aspect_hard` | needs acknowledgement |
| 7 | `min_angle_warn` | needs acknowledgement |
| 8 | `max_angle_warn` | needs acknowledgement |
| 9 | `shape_factor_warn` | needs acknowledgement |
| 10 | `skewness_warn` | needs acknowledgement |

An element on any row that blocks a run is one of the gate's `failedElements`; an element on a row that needs acknowledgement and on none that blocks is one of its `warnedElements`. The counts of each row over the file are the gate's counts of that row.
