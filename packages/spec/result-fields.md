# Result fields file (`fields.bin`)

The solve job writes two files for the viewer next to a run's solver output (ARCHITECTURE.md section 7, results pipeline step 3; ADR-031):

- `surface.bin`: the outer surface of the run's mesh in the display mesh format (`display-mesh.md`). It holds every element face that mesh.bin lists under a face tag, oriented outwards. A 10-node element face is drawn as four triangles through its mid-edge nodes, so every surface node of the mesh is a vertex. Since M20.7a (ADR-216) a 20-node hexahedron's face, an 8-node quadrilateral, is drawn as six triangles through its eight nodes: one at each corner with the two mid-edge nodes beside it, and two across the quadrilateral of its mid-edge nodes, split along that quadrilateral's shorter diagonal; no vertex is added, so every value is still a node's. A mesh that mixes 10-node tetrahedra and 20-node hexahedra (volume mesh version 3) is drawn element by element, each by its own type. Served by `GET /api/runs/:id/surface`.
- `fields.bin`: the result values at each vertex of that `surface.bin`, described here. Served by `GET /api/runs/:id/fields`.

Since M3.4 the solve job also writes `nodes.bin` in the same format with `vertexCount` equal to the mesh's node count: vertex v is node v of the run's `mesh.bin` (`volume-mesh.md`), interior nodes included, with the same fields in the same order. It is what a cut plane draws (ADR-053). `GET /api/runs/:id/nodes` serves it whole, and `GET /api/runs/:id/nodes?field=<name>` serves a file in this format holding that one field (the header's `fieldCount` is 1), read from storage by range, so the viewer downloads only the fields it draws. Runs solved before M3.4 have no `nodes.bin` and cannot be cut.

A run of load cases (M21.4, ADR-317) has a result set for each load case and combination (`SolveResult.resultSets`, numbered from 1), each with its own two files in this format beside the one `surface.bin`: set 1's are `fields.bin` and `nodes.bin`, set k's `fields-k.bin` and `nodes-k.bin`. `GET /api/runs/:id/fields?set=k` and `GET /api/runs/:id/nodes?set=k` (with `field=` too) serve them. A combination's fields are worked out from its load cases' and hold no `stressError`.

Writer and reader: `worker/clearfea_worker/results/surface.py`; the viewer's reader is `apps/web/src/viewer/resultFields.ts`. Both are tested against `fixtures/result-fields-three-vertices.bin`.

Version 1, little-endian, no padding:

| Part | Type | Count | Meaning |
| --- | --- | --- | --- |
| magic | 4 bytes | 1 | `CFRF` |
| version | uint32 | 1 | `1` |
| vertexCount | uint32 | 1 | equals the vertex count of the run's `surface.bin` |
| fieldCount | uint32 | 1 | |
| fields | 36 bytes | fieldCount | 16-byte ASCII `name`, 16-byte ASCII `kind`, uint32 `components`; names and kinds are padded with zero bytes |
| values | float32 | components × vertexCount per field | the fields' values one after the other, in table order; `values[v * components + c]` for vertex `v` |

`kind` is a quantity kind of `units.json`, and every value is in that kind's SI unit, so the viewer converts for display with the same table as everything else. Vertex `v` carries the value CalculiX wrote for the mesh node at that vertex (stress extrapolated to the nodes and averaged over the elements that share it), and derived fields are computed from those nodal values. float32 is enough for drawing; the run's summary keeps the extremes in float64.

Version 1 holds, in this order:

| name | kind | components | Meaning | Since |
| --- | --- | --- | --- | --- |
| `displacement` | `length` | 3 | x, y, z, in metres | M1.9 |
| `vonMises` | `pressure` | 1 | von Mises equivalent stress, in pascals | M1.9 |
| `stress` | `pressure` | 6 | stress components xx, yy, zz, xy, yz, zx (CalculiX's order), in pascals | M3.1 |
| `principalStress` | `pressure` | 3 | principal stresses σ1 ≥ σ2 ≥ σ3, the eigenvalues of the nodal stress tensor, in pascals | M3.1 |
| `strain` | `strain` | 6 | total strain (elastic plus thermal) xx, yy, zz, xy, yz, zx, in m/m; the shear components are tensor components, half the engineering shear strain γ | M3.1 |
| `safetyFactor` | `ratio` | 1 | safety factor against yield: the yield strength of the node's material over its von Mises stress, at most 15 (15 where there is no stress); only when every material of the setup has a yield strength (ADR-054) | M3.5 |
| `tresca` | `pressure` | 1 | Tresca stress (stress intensity) σ1 − σ3 of the nodal stress tensor, in pascals (ADR-303) | M21.7 |
| `maxShear` | `pressure` | 1 | maximum shear stress (σ1 − σ3) / 2, half the Tresca stress, in pascals | M21.7 |
| `equivalentStrain` | `strain` | 1 | equivalent strain sqrt(2/3 e':e') of the total strain, e' its deviatoric part, in m/m; for an elastic material the von Mises stress over 3G | M21.7 |
| `stressError` | `fraction` | 1 | CalculiX's error estimate (ERR, which it writes as `STR(%)`) as a fraction: an estimated error of the stress that CalculiX derives from the spread of the principal stress largest in size between each element's integration points, over its largest size there, by an empirical relationship of the element type's (0.3 times the spread for a 10-node tetrahedron); at a corner node from the largest of its elements', at a mid-side node the mean of its two corners'. Large wherever the stress changes across an element, even evenly as in bending, and wherever it is small or changes sign, whatever the mesh; 0 in an element of one integration point (C3D4) | M21.7 |
| `mechanicalStrain` | `strain` | 6 | mechanical strain (the total less the thermal, which the stress comes from), xx, yy, zz, xy, yz, zx, in m/m; a field of a static step with temperatures only (a thermal stress run, or a linear static one with a temperature load) | M21.7 |
| `thermalStrain` | `strain` | 6 | thermal strain, the total strain less the mechanical, xx, yy, zz, xy, yz, zx, in m/m; with `mechanicalStrain` | M21.7 |
| `temperature` | `temperature` | 1 | nodal temperature, absolute, in kelvin; a field of a steady-state thermal and a thermal stress run (ADR-064, ADR-067) | M5.1 |
| `heatFlux` | `heatFlux` | 3 | heat flux q = −k grad T, x, y, z, in W/m², extrapolated to the nodes and averaged by CalculiX like the stress; a field of a steady-state thermal and a thermal stress run (ADR-066, ADR-067) | M5.3 |
| `mode1`, `mode2`, … | `ratio` | 3 | a modal run's shape of each mode, mode 1 first, one field per mode: x, y, z displacement scaled so the largest over the mesh is 1, and signed so the largest component of the node that moves most is positive (ADR-071) | M6.2 |

A modal run (M6.2) has its `mode<N>` fields only, one per mode it found; one solved under M6.1 has none. A steady-state thermal run (M5.1) has `temperature` and, since M5.3, `heatFlux`, and none of the structural fields. A thermal stress run (M5.4) has the structural fields, then `temperature` and `heatFlux` (ADR-067). Runs solved before M3.1 have only `displacement` and `vonMises`; the viewer says so when asked for another quantity (ADR-050). Since M21.7 (ADR-303) a structural run has `tresca`, `maxShear`, `equivalentStrain` and `stressError` after `safetyFactor` (or after `strain` without it), and, when its static step had temperatures, `mechanicalStrain` and `thermalStrain` after them, before a thermal stress run's `temperature`; a run solved before M21.7 has none of them, and the viewer does not offer them for it. Since M21.9 (ADR-312) a structural run's setup may leave results out by its output requests (`SimulationSpec.outputRequests`): without the stress it has no `vonMises`, `stress`, `principalStress`, `safetyFactor`, `tresca`, `maxShear` or `stressError`; without the strain no `strain`, `equivalentStrain`, `mechanicalStrain` or `thermalStrain`; without the error estimate no `stressError`. The fields it has keep the order above, and the viewer offers only those.

Readers find fields by name, so a later version may add fields (principal stresses, temperature) to the table without changing the layout. A change to the layout bumps the version, and readers refuse versions they do not know.
