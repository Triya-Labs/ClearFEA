# Specification status

The map from `docs/SPEC.md` (version 3.0, intent) to the code (what exists). Read a feature's row here before building it: the row says whether it already exists, and where.

- **Made:** 2026-12-09, against `main` at `e10532b` (the prototype of milestones M0 to M17, plus the contributor agreement). Each status was decided by reading the code named in the Evidence column, not `PROGRESS.md`. It was not decided by running the feature; the verification and browser suites are what run them.
- **Covers:** every Phase 0 row of SPEC sections 2 to 19. Rows the specification places in Phase 1 or later are left out, except where part of one is already built.
- **Keep it current:** a pull request that builds or changes something the specification describes updates its row (`CLAUDE.md`, "End of every session").

## How to read a row

| Column | Meaning |
| --- | --- |
| SPEC | The section, and the row or item within it |
| Status | **Built**: the code does what the row says. **Partly**: some of it exists; the Note says what is missing or different. **Not built**: nothing of it exists |
| Evidence | The file that shows the status. For "Not built" it is the file where the feature would be seen and is not |
| Oct | The feature number in the October specification's table of 59 (retired, SPEC 20.6), for anyone following older notes. "–" where the October table had no such feature |
| Plan | The task of `docs/PLAN.md` that delivers what is missing. "–": nothing is missing. "after launch": left for the first releases after launch (see the last section). Until 2026-12-10 a row that no gate step of SPEC 20.2 names read "not placed"; ADR-172 gives each such row a task or "after launch". Since 2026-12-10 a row of M19 names the part of its task that delivers it (ADR-173), and since 2026-12-11 a row of M20 does the same (ADR-210) |

Paths used often, shortened: `sim.schema` is `packages/spec/schemas/simulation.schema.json`; `prerun.ts` is `packages/spec/src/prerun.ts`; `deck/` is `worker/clearfea_worker/deck/`; `results/` is `worker/clearfea_worker/results/`; `web/` is `apps/web/src/`; `api/` is `apps/api/src/`.

## 2. Analysis types

| SPEC | Item | Status | Evidence | Oct | Plan | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 2.1 | One analysis type per simulation; tree shows only the relevant nodes | Built | `sim.schema` (`AnalysisType`), `web/layout/SimulationTree.tsx` | 15 | – | The type can be changed later in the Analysis type panel |
| 2.1 | Tree order of the specification; Saved selections, Output requests nodes | Partly | `web/setup/spec.ts` (`treeNodes`), `web/layout/SimulationTree.tsx`, `web/test/tree.test.tsx` | 4 | the two nodes with M20.10d and M21.9 | Order and names built (M19.15, ADR-187): Analysis settings, Geometry (Coordinate systems under it), Connections, Mesh, Materials, Supports, Loads or Thermal conditions, Solver, Runs, and Report after them. No saved selections, no output requests |
| 2.2.1 | Linear static: deck (`*STATIC`, `SOLVER=`, U, S, E, reactions per support set) | Partly | `deck/generator.py` (`*STATIC`, `*NODE FILE`, `*EL FILE`, `*NODE PRINT`) | 15 | M21.7 | No `ERR` request, so no error estimate |
| 2.2.1 | L1: "Large deflection: Off" shown read-only | Not built | `web/setup/` | – | M21.9 | |
| 2.2.1 | L2: solver type; weak springs; output requests | Partly | `sim.schema` (`Solver`), `web/setup/RunPanel.tsx` | 15 | M21.9; weak springs after launch | The solver is chosen among PaStiX, SPOOLES and two iterative solvers; there are no levels, no weak springs, no output requests |
| 2.2.1 | L3: thread counts, `*EL PRINT` toggle | Not built | `worker/clearfea_worker/solver.py` | – | M23.5; the `*EL PRINT` toggle after launch | One thread always |
| 2.2.1 | Validation | Partly | `prerun.ts` | 16 | M20.13a | Built: a support, a load, material properties per analysis, density for mass loads, a body no support or bond reaches. Not built: first-order tetrahedra blocked for structural runs |
| 2.2.1 | Results | Partly | `results/fields.py`, `packages/spec/result-fields.md` | 21, 23 | M21.1, M21.7 | See 11.1 |
| 2.2.2 | Modal: number of modes; deck (`*FREQUENCY`); frequency table; mode shapes with animation | Built | `sim.schema` (`modes`, 1 to 100), `deck/generator.py`, `results/modal.py`, `web/viewer/resultFields.ts` | 15, 23 | – | Solved with SPOOLES alone (ADR-072) |
| 2.2.2 | L2: frequency range | Not built | `sim.schema` | – | M21.9 | |
| 2.2.2 | Validation: density; free bodies allowed; rigid-mode count compared after the solve | Partly | `prerun.ts` (`modalProblems`) | 16 | M21.8 | Density and the number of modes are checked. The expected rigid-mode count is not computed or compared |
| 2.2.2 | No participation factors shown | Built | `results/modal.py` | 59 | – | They are not parsed either |
| 2.2.3 | Steady-state thermal: deck, validation, temperature and heat flux, heat flow per load | Built | `deck/generator.py` (`*HEAT TRANSFER, STEADY STATE`), `deck/loads/heat.py`, `results/heat.py`, `prerun.ts` (`thermalProblems`) | 14, 15 | – | Radiation to ambient is built. No initial temperature, no L3 settings |
| 2.2.4 | Thermal stress: one run, a thermal step then a static step on the same mesh; stress-free temperature; uniform temperature shortcut | Built | `deck/generator.py`, `sim.schema` (`stressFreeTemperature`, `TemperatureLoad`), ADR-067 | 15 | – | |
| 2.2.4 | Thermal and mechanical strain as separate results | Not built | `packages/spec/result-fields.md` | 23 | M21.7 | Only total strain is written |
| 2.3 | Settings exposure by level (L1, L2, L3); keyword preview | Partly | `web/commands/modes.ts`, `web/setup/RunPanel.tsx`, `web/setup/MeshPanel.tsx`, `web/setup/ItemPanels.tsx`, `web/test/modes.test.tsx`, `web/test/Setup.test.tsx` ("Simple and Advanced modes") | – | the keyword preview is placed when gate step 4 is planned (ADR-173 reading 4) | Built (M19.2d, ADR-183): Simple mode shows the L1 fields, Advanced all three levels; the equation solver is chosen automatically at L1 and by hand at L2, and Simple mode shows the element order without the first-order choice. Missing: the keyword preview. The deck is viewable and downloadable after a run (`web/setup/RunPanel.tsx`) |

## 3. Geometry pipeline

| SPEC | Item | Status | Evidence | Oct | Plan | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 3.1 | STEP import | Partly | `worker/clearfea_worker/geometry/importer.py` | 1 | M20.2a | Read through Gmsh's OpenCASCADE (`occ.importShapes`), not through XDE; colours and validation properties are not read |
| 3.1 | Zip of STEP files (G) | Not built | `api/routes/geometries.ts` | 1 | after launch | |
| 3.1 | Drag-and-drop upload with progress; 100 MB limit checked in the browser | Built | `api/routes/geometries.ts` (`MAX_STEP_BYTES`), `web/geometry/stepCheck.ts` | 1 | – | Streamed through the Worker into R2 |
| 3.1 | Units read from the file, confirmed by the user | Built | `worker/clearfea_worker/geometry/step_units.py`, `web/geometry/GeometryPanel.tsx` | 1 | – | |
| 3.1 | Validation-property cross-check (G) | Not built | `worker/clearfea_worker/geometry/importer.py` | 1 | after launch | |
| 3.1 | Body naming from product names | Built | `worker/clearfea_worker/geometry/importer.py` (`body_name`), ADR-058 | 1 | – | |
| 3.1 | `NS_` name tags become saved selections | Not built | `worker/clearfea_worker/geometry/importer.py` | 1 | M20.10d | There are no saved selections |
| 3.1 | Healing options, visible and chosen per import | Not built | `worker/clearfea_worker/geometry/importer.py` | 2 | M20.2b, M20.10a | |
| 3.2 | Healing pipeline and the geometry check panel (all eight checks) | Not built | `web/geometry/GeometryPanel.tsx` | 2 | M20.2b, M20.10a | The import refuses a file with no solids; nothing else is checked or healed |
| 3.3 | Body list | Partly | `web/setup/BodyPanels.tsx`, `web/layout/Viewer.tsx` (Bodies panel) | 4 | M20.10c (suppress), M20.10e | Names, a material per body, hide and show, see-through display. No rename, colour, isolate, suppress, or volume and mass readout |
| 3.3 | Selection filter toolbar | Partly | `web/commands/selection.ts`, `web/viewer/ModelView.ts`, `web/viewer/vertices.ts`, `web/layout/Viewer.tsx`, `web/test/selection.test.ts`, `web/test/Viewer.test.tsx` ("selection filter") | 4 | Node after meshing: not placed | Built (M19.11a, ADR-199): Body, Face, Edge and Vertex in a row at the viewer's top left, Ctrl+B/F/E/P and 1 to 4; the filters that apply are those the open panel takes that the model drawn can pick, and when only one applies it is in force by itself. Vertices are found where the geometry's edges end (the topology file lists none). Missing: Node, after meshing |
| 3.3 | Box select; expand selection; invert; select other | Partly | `web/viewer/boxSelect.ts`, `web/viewer/expand.ts`, `web/viewer/ModelView.ts`, `web/layout/Viewer.tsx`, `web/test/boxSelect.test.ts`, `web/test/expand.test.ts`, `web/test/Viewer.test.tsx` ("box", "expand selection") | 4 | "Same fillet radius" with M20.10d; Extend to Adjacent, Limits and Flood Blends not placed | Built (M19.11b, ADR-200): box select with direction (left to right encloses, right to left touches, only what is seen), Shift adds and Ctrl removes for a box and a click; Invert on the selection bar and the right click's menu; Select other lists what lies under the pointer front to back. Built (M19.11c, ADR-201): expand a face selection to the tangent faces, across edges that bend by no more than an angle limit (20° by default, typed in the Expand panel), measured on the display mesh, and to the faces of the same area (within 0.1%); on the selection bar's Expand and the right click's menu, in Advanced mode. Missing: same fillet radius (M20.10, on the engine adapter's topology, M20.2) |
| 3.3 | Saved selections panel | Not built | `sim.schema` | 4 | M20.10d | |
| 3.3 | Split body by plane | Not built | – | 5 | M20.3b, M20.10c | |
| 3.3 | Imprint between touching bodies | Not built | `worker/clearfea_worker/geometry/bonds.py` | 6 | M20.3b, M20.10c | Bonds are found without imprinting (ADR-059) |
| 3.3 | Share topology per group | Not built | – | – | M20.6b, M20.10g | |
| 3.3 | Plane face split (M in Phase 0) | Not built | – | 34 | M20.14 | |
| 3.3 | Defeature; virtual topology (cut 2) | Not built | – | 34 | M20.10i | |
| 3.3 | Local coordinate systems, Cartesian | Built | `sim.schema` (`CoordinateSystem`), `deck/coordinates.py`, `web/setup/CoordinatePanels.tsx` | 35 | – | Results can also be read in cylindrical components about a system's z axis (ADR-139) |
| 3.3 | Transform: scale (M) | Not built | – | 5 | M20.14 | The only scaling is the unit confirmed at import |
| 3.3 | Measure; mass properties | Not built | `web/layout/Viewer.tsx` | 4 | M20.10e | |
| 3.4 | Re-mapping rules between preparations | Not built | – | 32 | M20.3d | Assignments store face and body tags only (`sim.schema`); no fingerprints |
| 3.5 | Orbit, pan, zoom; fit | Built | `web/viewer/ModelView.ts`, `web/layout/Viewer.tsx`, `web/commands/view.ts` | 3 | – | `a`, F7, `F` and a double click on the background fit the model from where the camera looks (M19.11d, ADR-202); a button gives the isometric view |
| 3.5 | Views: orientation cube | Built | `web/viewer/ViewCube.tsx`, `web/commands/view.ts`, `web/test/viewKeys.test.ts` | 3 | – | The cube, and the number pad's views: 0 isometric, 1/3/7/9 front/right/left/back, 2/8 bottom/top, read by the key's code whatever Num Lock says (M19.11d, ADR-202) |
| 3.5 | Hide, isolate, show; render modes; hover tooltip | Partly | `web/layout/Viewer.tsx` (Bodies, Display style, Selection information, the hidden line), `web/viewer/hiding.ts`, `web/commands/view.ts`, `web/test/viewKeys.test.ts`, `web/test/Viewer.test.tsx` ("hide, isolate"), `web/test/Setup.test.tsx` ("hidden bodies") | 3 | Per-body transparency not placed | Built (M19.11d, ADR-202): `h` hides what is selected; F9, Ctrl+F9 and Shift+F9 hide the selection's bodies, isolate them and show all bodies; F8 and Shift+F8 hide the faces selected and show them; F6 moves through the four display styles; what is hidden stays hidden across the workspaces and is still meshed and solved. The hover names what is under the pointer with its size and I lists the selection (M19.11a, ADR-199). Missing: per-body transparency |
| 3.5 | Section plane | Built | `web/viewer/section.ts`, `web/layout/Viewer.tsx` (Cut plane) | 3 | – | Works on geometry, mesh and results (ADR-094) |
| 3.5 | Box select; axis-locked orbit (G) | Partly | `web/viewer/boxSelect.ts`, `web/viewer/ModelView.ts`, `web/layout/Viewer.tsx` | 3 | Axis-locked orbit after launch | Box select built (M19.11b, ADR-200): `b` or the Box button turns it on, left to right encloses, right to left touches. Axis-locked orbit (G) is not built |
| 3.5 | Named camera views (G) | Built | `api/routes/` (views), `web/setup/useViews.ts`, ADR-055 | 22 | – | |
| 3.6 | Display mesh in ClearFEA's own format with a face index | Built | `packages/spec/display-mesh.md`, `worker/clearfea_worker/geometry/display.py` | 3 | – | |
| 3.6 | Import in a Light slot with its own caps; the engine's kernel | Partly | `worker/clearfea_worker/manager/config.py` (`DEFAULT_LIGHT`) | – | M20.2a, M24.1 | Import runs in the light lane (1 CPU, 4 GB) under the manager; without the manager, in the one worker container |
| 3.7 | Geometry from Triya Solid (SPEC: Triya CAD 3D, renamed by ADR-205) | Not built | `web/home/HomePage.tsx` | – | After launch (T2) | Shown greyed on the start page with the "planned" tag, from the registry's entry `geometry.cad` (M19.5a, ADR-188) |
| 3.8 | Preparations and the prep recipe (all eight rules) | Not built | `apps/api/migrations/` (no preparation table) | – | M20.3a to M20.3d; names and history M20.10b (ADR-210 reading 2) | A simulation points straight at a geometry |

## 4. Meshing

| SPEC | Item | Status | Evidence | Oct | Plan | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 4.1 | Fineness slider; presets; curvature and proximity capture; growth | Not built | `worker/clearfea_worker/meshing/mesher.py` (`mesh_options`) | 7 | M20.4c, M20.10f | The global control is one maximum size; curvature sizing is off; local sizes grow at a fixed 20 percent (ADR-045) |
| 4.1 | Element order, quadratic by default | Partly | `sim.schema` (`ElementOrder`), `mesher.py` | 7 | M20.13a | Linear is allowed for structural runs too (verification case V-26), where the specification blocks it |
| 4.1 | Method: automatic hex or tet per body | Not built | `mesher.py` | 45 | M20.8a | Tetrahedra only |
| 4.2 | Global maximum and minimum size, curvature angle, growth, algorithm | Partly | `mesher.py` | 8 | M20.4c | Maximum size only |
| 4.2 | Local size on body, face, edge | Built | `sim.schema` (`LocalMeshSize`), `mesher.py` (`local_size_fields`) | 8 | – | Not on vertices or saved selections |
| 4.2 | Edge divisions; sphere and box regions; gap refinement | Not built | `mesher.py` | 8 | M20.4c, M20.10f | |
| 4.2 | Method per body; source and target; blocks; integration scheme; repair | Not built | `mesher.py` | 45 | M20.8a, M20.8c (blocks), M20.9b (repair), M20.10f | |
| 4.3 | Quality gate table (FAIL and WARN thresholds) | Partly | `mesher.py` (`quality`, `_inverted`), `sim.schema` (`MeshQuality`) | 9 | M20.9a | A mesh with inverted elements is refused. The summary holds the shape measure (minimum, mean, histogram) and the minimum Jacobian; there are no warn thresholds, no other metrics |
| 4.4 | Statistics UI | Partly | `web/setup/MeshPanel.tsx` | 9 | M20.9c | Nodes, elements and a quality histogram. No per-metric table, no isolate, no badge |
| 4.5 | Failure diagnostics by entity | Partly | `mesher.py` (`check_size`, `check_local`) | 9 | M20.2b (small features), M20.9d | A size that is too small or too large for the part is refused with the reason; a failure does not name or highlight the face |
| 4.6 | Size and time estimate card | Partly | `packages/spec/src/estimator.ts`, `web/setup/useEstimate.ts`, `api/billing/estimate.ts` | 10 | M20.11, M23.2 | Before a run: nodes, memory, time, the size it fits and an amount. No lane; not shown before Generate; an oversize mesh is refused by element limit per solver (ADR-063) |
| 4.8 | Mesh reuse by settings hash; out-of-date marking | Built | `api/db/meshes.ts`, ADR-047, ADR-135 | 7 | M20.4b | Keyed by geometry, scaling and mesh settings; the key becomes the preparation hash with M20.4 |
| 4.9 | The engine, the adapter, volume mesh version 3 | Partly | `packages/spec/volume-mesh.md` (version 3), `worker/clearfea_worker/meshing/volume.py`, `apps/web/src/viewer/section.ts`, `verification/harness/binfiles.py`, `packages/spec/fixtures/volume-mesh-v*.bin`, `worker/tests/test_volume_mesh.py`, `apps/web/test/volumeMeshVersions.test.ts`, `worker/spikes/volume_v3_check/check.py`; `worker/` (no `mesh0_mesher/`, no `prep/`) | – | M20.1a, M20.2a, M20.4b | Volume mesh version 3 is built (M20.4a, ADR-212): element blocks with type codes (C3D4, C3D10, C3D8, C3D20; wedges reserved), local faces per type, the interfaces between bodies with the finer side. Today's mesher writes it with tetrahedral blocks; every reader reads versions 1 to 3 and refuses a hexahedral block with a plain message until M20.5a, M20.7a and M20.7b. Not built: the engine and the adapter |
| 4.10 | Hexahedral meshing (all methods and rules) | Not built | `deck/elements.py` | 45 | M20.5a to M20.8c | |
| 4.11 | Quality gate and automatic repair | Not built | `mesher.py` | 9 | M20.9a, M20.9b | Second-order elements are generated by Gmsh without a curving check beyond the inverted-element count |
| 4.12 | Held-back capabilities behind an allow-list | Not built | – | – | M20.2a | |

## 5. Element types

| SPEC | Item | Status | Evidence | Oct | Plan | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 5 | Quadratic tetrahedral, C3D10, default | Built | `deck/elements.py`, `mesher.py` | 7 | – | |
| 5 | Linear tetrahedral, C3D4, blocked for structural runs | Partly | `sim.schema` (`ElementOrder`) | 7 | M20.13a | Selectable for any analysis; not blocked |
| 5 | Quadratic hexahedral (swept), C3D20R; linear hexahedral, C3D8I | Not built | `deck/elements.py` | 45 | M20.5a; C3D8I as ADR-210 reading 1 answers (M20.5b) | |
| 5 | Element names in mesh statistics, deck and report only | Built | `worker/clearfea_worker/report/content.py`, `web/setup/MeshPanel.tsx` | – | – | |

## 6. Materials

| SPEC | Item | Status | Evidence | Oct | Plan | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 6.1 | One material per body; library and the user's own materials; a source field | Built | `sim.schema` (`BodyAssignment`, `IsotropicMaterial.source`), `api/routes/materials.ts`, `web/setup/MaterialLibrary.tsx` | 11 | – | |
| 6.2 | Density; Young's modulus and Poisson's ratio; thermal expansion with reference temperature; conductivity | Built | `sim.schema`, `deck/materials.py` | 11 | – | E, ν, α and k may be tables against temperature (ADR-068); density is a constant |
| 6.2 | Specific heat, stored (G) | Not built | `sim.schema` | 11 | after launch | |
| 6.2 | Yield strength and tensile strength | Partly | `sim.schema` (`yieldStrength`) | 11 | M21.10 | Yield strength only |
| 6.2 | Allowable stress table S(T) (G) | Not built | `sim.schema` | 28 | M21.1 | The linearisation tool takes S as typed (SPEC 11.4) |
| 6.3 | Library content | Partly | `packages/spec/library/materials.json` | 11 | M21.10 | 24 metals with values as printed in MIL-HDBK-5G (ADR-046). The pressure-vessel steels, cast iron, concrete and plastics of the specification's list are not in it, and no entry has temperature tables |
| 6.4 | Required properties per analysis | Built | `prerun.ts` | 11, 16 | – | |
| 6.4 | Table editor | Partly | `web/setup/PropertyTableField.tsx` | 11 | M21.10 | Rows typed in; no paste from a spreadsheet, no graph |
| 6.4 | Sanity ranges on material values | Not built | `prerun.ts` | 11 | M21.8 | |
| 6.5 | SI storage; deck in SI; one conversion table | Built | `packages/spec/units.json`, `worker/clearfea_worker/units.py`, `web/units/convert.ts` | 11 | – | |
| 6.5 | Unit per field with a project default; three unit systems; results switched without rerunning | Built | `web/units/QuantityInput.tsx`, `web/units/parse.ts`, `packages/spec/units.json` (`metric-mm`, `si`, `us-in`), `web/setup/displayUnits.ts` | 11 | – | A value typed with its unit is converted into the field's unit from the same table (M19.12c, ADR-206) |
| 6.5 | Pitfall guards on input; deck-units line in the preview; report prints both systems | Partly | `worker/clearfea_worker/report/units.py` | 11 | M21.8, M21.12 | The report prints in a chosen unit system (ADR-076). No guards, no deck-units line |

## 7. Connections and contact

| SPEC | Item | Status | Evidence | Oct | Plan | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 7.1 | Bonds found automatically between touching faces | Partly | `worker/clearfea_worker/geometry/bonds.py`, ADR-059 | 6 | M20.3b (imprint), M20.13a | Found at import within a fixed tolerance of 1e-4 of the model size, without imprinting; no tolerance control, no "Re-detect" |
| 7.1 | Review list | Partly | `web/setup/BondPanels.tsx` | 6 | M20.13b | One row per pair with its area, Accept, Remove and "Accept all". No gap or penetration, no swap of sides, no bulk edit, no formulation choice |
| 7.1 | Bonds written as equations; bonds carry heat | Built | `deck/loads/tie.py`, ADR-060, ADR-069 | 6 | – | Which side follows is chosen by the generator |
| 7.1 | Count of unmatched nodes reported as a Warning | Not built | `deck/loads/tie.py` | 6 | M20.13a | Nodes left untied are counted inside the generator and not shown |
| 7.1 | Shared faces instead of bonds, per group | Not built | – | – | M20.6b | |

## 8. Boundary conditions

| SPEC | Item | Status | Evidence | Oct | Plan | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 8.1 | Fixed support | Built | `sim.schema` (`FixedSupport`), `deck/loads/fixed.py` | 12 | – | On faces and edges (ADR-105) |
| 8.1 | Displacement, per component, optional coordinate system | Built | `sim.schema` (`PrescribedDisplacement`), `deck/loads/displacement.py` | 12 | – | |
| 8.1 | Frictionless support; symmetry region | Partly | `sim.schema` (`FrictionlessSupport`), `deck/loads/frictionless.py` | 12 | M21.9 | One support type serves both; there is no separate Symmetry item, no antisymmetry |
| 8.1 | Cylindrical support; hinge (G) | Not built | `sim.schema` (`Support`) | 12 | M21.2 | The hinge (good-to-have) is left for after launch |
| 8.1 | Elastic support | Built | `sim.schema` (`ElasticSupport`), `deck/loads/elastic.py`, ADR-043 | 43 | – | Normal stiffness only |
| 8.1 | Thermal: temperature, convection, heat flux, internal heat generation, radiation to ambient | Built | `sim.schema`, `deck/loads/heat.py`, ADR-064, ADR-065 | 14 | – | |
| 8.1 | Thermal: heat flow (W on a face) | Not built | `sim.schema` (`Load`) | 14 | M21.9 | |
| 8.1 | Thermal: perfectly insulated, listed | Not built | `web/layout/Ribbon.tsx` | 14 | M21.9 | |
| 8.2 | Panel conventions; supports worksheet | Partly | `web/setup/ItemPanels.tsx` | 12 | M21.9 | Scope with a count, components free or a value, a coordinate system. No saved-selection scoping, no Suppressed toggle, no worksheet |
| 8.3 | Validation rules | Partly | `prerun.ts`, `deck/constraints.py` | 16 | M21.8 | Built: no support (unless modal), no heat sink, conflicting thermal conditions on a face. A node both tied and held is resolved inside the generator, not reported; the two-transform conflict and the rigid-body count warning are not checked before the run |

## 9. Loads

| SPEC | Item | Status | Evidence | Oct | Plan | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 9.1 | Force on a face, edge or vertex | Partly | `sim.schema` (`ForceLoad`), `deck/loads/force.py`, ADR-040 | 13 | M21.9 | On faces only, as a uniform traction with consistent nodal loads |
| 9.1 | Pressure | Built | `sim.schema` (`PressureLoad`), `deck/loads/pressure.py` | 13 | – | |
| 9.1 | Hydrostatic pressure | Built | `sim.schema` (`HydrostaticLoad`), `deck/loads/hydrostatic.py`, ADR-042 | 44 | – | |
| 9.1 | Pressure by formula (cut 3) | Not built | `sim.schema` (`Load`) | 44 | M21.3 | |
| 9.1 | Bearing load (cut 3) | Not built | `sim.schema` (`Load`) | 44 | M21.3 | |
| 9.1 | Remote force and remote moment | Partly | `sim.schema` (`RemoteLoad`), `deck/loads/remote.py`, ADR-041 | 42 | after launch | Written as the statically equivalent traction on the faces. No rigid or deformable choice, no search radius |
| 9.1 | Line pressure (cut 3) | Not built | `sim.schema` (`Load`) | 44 | M21.3 | |
| 9.1 | Standard earth gravity; acceleration | Partly | `sim.schema` (`GravityLoad`), `deck/loads/body.py` | 13 | M21.9 | One load type takes an acceleration vector; there is no separate Acceleration item |
| 9.1 | Rotational velocity | Built | `sim.schema` (`CentrifugalLoad`), `deck/loads/body.py` | 13 | – | |
| 9.1 | Thermal condition (uniform temperature change) | Built | `sim.schema` (`TemperatureLoad`), `deck/loads/thermal.py`, ADR-044 | 13 | – | |
| 9.1 | Imported body temperature (from the thermal step) | Built | `deck/generator.py`, ADR-067 | 13 | – | From the same run's thermal step; not from another run |
| 9.1 | Load cases and combinations (cut 3) | Not built | `sim.schema` | 56 | M21.4 | |
| 9.2 | Panel conventions; loads worksheet | Partly | `web/setup/ItemPanels.tsx` | 13 | M21.9 | As 8.2 |
| 9.3 | Applied totals stored for the reaction balance | Built | `deck/applied.py`, `sim.schema` (`LoadTotal`, `BalanceCheck`), ADR-051 | 23 | – | |
| 9.3 | Warnings on implausible magnitudes | Not built | `prerun.ts` | 16 | M21.8 | |

## 10. Solver

| SPEC | Item | Status | Evidence | Oct | Plan | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 10.1 | Solver selection | Partly | `sim.schema` (`Solver`), `worker/clearfea_worker/runner.py`, `packages/spec/estimator.json`, ADR-063, ADR-122 | 15, 17 | M23.3 | PaStiX by default with a fallback to SPOOLES in the same job; modal on SPOOLES; iterative solvers as user options within element limits. No PARDISO; no automatic switch by size |
| 10.2 | Threads and memory | Partly | `worker/clearfea_worker/solver.py`, `worker/clearfea_worker/manager/containers.py` | 17 | M23.1 | One thread. The memory limit with swap off is the container's, under the compute manager |
| 10.3 | Pre-run estimator | Partly | `packages/spec/src/estimator.ts`, `worker/benchmarks/solver/fit.py` | 10 | M23.3 | Power laws in the node count per element order and solver, fitted from the benchmark, with a check in `make test`. Outputs memory and time; no lane, no slot class |
| 10.4 | Lanes by estimate (Quick, Standard) | Not built | `api/jobs/limits.ts` | – | M23.2 | The two lanes today are by job type: solve, and everything else |
| 10.4 | Slot classes on a host | Partly | `worker/clearfea_worker/manager/config.py` (`DEFAULT_SOLVE` 6 CPUs and 17 GiB, `DEFAULT_LIGHT` 1 CPU and 4 GiB) | 17 | M23.1 | Two fixed lanes, one job each, in the manager's environment; no slot table, no Quick class |
| 10.5 row 1 | Mesh exists and matches | Built | `api/routes/runs.ts`, `api/db/meshes.ts` | 16 | – | |
| 10.5 rows 2, 3 | Materials per analysis; a support and a load; a heat sink | Built | `prerun.ts` | 16 | – | |
| 10.5 row 4 | Free-body check per connected group | Built | `prerun.ts` (`unheldBodyMessages`), ADR-061 | 16 | – | |
| 10.5 row 5 | Rigid-body count; optional constraint pre-check | Partly | `deck/constraints.py`, ADR-039 | 16 | M21.8 | The rigid-body check runs in the deck generator, at the start of the solve job, not before it is queued. No modal pre-check |
| 10.5 row 6 | Constraint conflicts | Partly | `deck/constraints.py`, `deck/loads/tie.py` | 16 | M21.8 | Resolved in the generator by rule; not reported as an error before the run |
| 10.5 rows 8, 9 | Unit sanity; radiation in °C | Partly | `web/units/` | 16 | M21.8 | Temperatures are converted through the units table; there are no sanity checks |
| 10.5 row 10 | C3D4 in a structural run; modal with a non-zero displacement | Not built | `prerun.ts` | 16 | M20.13a, M21.8 | |
| 10.5 row 11 | Mesh quality FAIL rows | Partly | `mesher.py` (`_inverted`) | 9 | M20.9a | Only inverted elements, at mesh time |
| 10.5 row 12 | Over the lane's limits, or a rule of the server | Partly | `api/billing/estimate.ts`, `api/jobs/limits.ts` | 10 | M23.2 | A run over its solver's element limit is refused; the queue limits refuse; a server's own rule refuses through the seam (`checkJob`, `checkRun`, `admit`, M18.2); there are no lanes by estimate |
| 10.6 | Job states | Built | `apps/api/migrations/0002_jobs.sql` | 24 | – | There is a seventh state, `stopped_at_limit`, which the specification's list omits |
| 10.6 | Job status panel | Partly | `web/workbench/JobStrip.tsx`, `web/setup/RunPanel.tsx` | 24 | M18.4, M23.2 | Stage, queue position, elapsed time and the amount so far. No estimated start time, no progress percent |
| 10.6 | Live log | Built | `web/jobs/usePolling.ts`, `api/routes/runs.ts` | 24 | – | |
| 10.6 | Cancel | Built | `api/routes/runs.ts`, ADR-085 | 24 | – | |
| 10.6 | Stop limit | Partly | `packages/spec/src/stopLimit.ts`, ADR-087 | 24 | M23.2 | A multiple of the estimate; not yet capped by a lane |
| 10.6 | Notifications: in-app and browser | Not built | `web/ui/` | 24 | M22.6 | Toasts exist for other things; nothing tells the user a run has ended when the page is not open on it |
| 10.7 | Failure classes user and platform; what is counted | Built | `api/jobs/outcome.ts`, `api/billing/ledger.ts`, ADR-089, ADR-108 | 24 | – | Platform faults are queued again at most twice (`MAX_ATTEMPTS` 3) |
| 10.7 | An admin reclassifies a failure with a reason | Built | `api/routes/admin.ts`, `api/billing/ledger.ts` (`returnSeconds`), `apps/api/test/runs.test.ts`, `apps/api/test/billing.test.ts`, ADR-189 | 31 | – | User to platform only, one return entry per job of exactly its use; the class and the reason show on the run; the job's reported class is kept |

## 11. Results and post-processing

| SPEC | Item | Status | Evidence | Oct | Plan | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 11.1 | Static and thermal stress quantities | Partly | `packages/spec/result-fields.md`, `web/viewer/resultFields.ts` | 21, 23 | M21.7 | Built: displacement and its components, von Mises, three principal stresses, stress and strain components (global, local or cylindrical), safety factor, reactions per support. Not built: Tresca, maximum shear, equivalent strain, thermal and mechanical strain, the error map, signed von Mises |
| 11.1 | Modal quantities | Partly | `results/modal.py` | 23 | M21.8 | Frequency table and mode shapes; no rigid-mode count check |
| 11.1 | Steady thermal quantities | Built | `results/heat.py` | 21 | – | |
| 11.1 | "Nodal-averaged" label; integration-point maximum beside the nodal maximum | Not built | `results/fields.py` | 23 | M21.7 | |
| 11.2 | Display controls | Partly | `web/layout/Viewer.tsx`, `web/layout/ResultRibbon.tsx`, `web/viewer/` | 22 | M21.11 | Built: deformation scale, body visibility, cut plane, iso-surface, threshold, legend with 3 to 16 bands, fixed range and four colour maps, min and max markers, animation, saved views. Different: cut planes and iso-surfaces are worked out in the browser (ADR-053, ADR-143), not on the server. Not built: log scale, continuous legend |
| 11.3 | Point probe | Built | `web/layout/Viewer.tsx` (Probes), ADR-052 | 22 | – | Reads the nearest surface node |
| 11.3 | Face and body statistics | Partly | `web/viewer/statistics.ts` | 22 | M21.11 | Minimum, maximum and area-weighted mean of what is drawn, per body. No integral, no per-face statistics |
| 11.3 | Plot over path | Not built | `web/viewer/` | 22 | M21.5 | |
| 11.3 | XY plot (cut 4) | Not built | `web/viewer/` | – | M21.5 | |
| 11.3 | Reaction probe | Built | `results/summary.py`, `sim.schema` (`SupportReaction`), ADR-051 | 23 | – | Force per support, and moment about the support's centroid |
| 11.3 | Mass and centre of gravity per part | Not built | `results/` | 4 | M21.11 | |
| 11.4 | Stress linearisation tool | Not built | `web/viewer/`, `results/` | 28 | M21.1 | |
| 11.5 | Safety factor tool | Partly | `results/safety.py`, ADR-054 | 23 | M21.11 | Yield strength over von Mises, capped at 15. No other theory, no other limit source, no margin or ratio output |
| 11.6 | Reaction balance check | Built | `results/summary.py`, `sim.schema` (`BalanceCheck`), ADR-051 | 23 | – | One load case |
| 11.7 | Tables | Partly | `web/setup/RunPanel.tsx`, `web/setup/RunsPanel.tsx` | 23 | M21.11 | Largest values, the frequency table, reactions, software versions, mesh counts. No single result summary with locations per quantity |
| 11.9 | Animation; export | Partly | `web/viewer/capture.ts`, ADR-142 | 22 | M21.11 | Animation is built; the video is WebM, not GIF |
| 11.9 | PNG screenshot with legend, rendered on the server | Partly | `web/viewer/capture.ts`, `web/viewer/figure.ts` | 22 | after launch | Drawn in the browser (ADR-011, ADR-075), so a report needs the browser open |
| 11.9 | Saved views | Built | `packages/spec/schemas/view.schema.json`, ADR-055 | 22 | – | |
| 11.9 | CSV for every table | Partly | `web/viewer/resultExport.ts`, ADR-057 | 22 | M21.11 | Nodes, reactions and heat flows |
| 11.9 | VTU and PVD per step; raw file bundle | Partly | `web/viewer/resultExport.ts`, `web/setup/RawOutput.tsx` | 21 | M21.11 | One legacy VTK file with every field; the deck, log, `.frd` and `.dat` are downloaded one by one |
| 11.9 | Read-only share link | Built | `api/routes/shareLinks.ts`, `web/share/`, ADR-083 | 56 | – | |
| 11.10 | Viewer performance approach | Partly | `results/surface.py`, `packages/spec/result-fields.md` | 21, 22 | M20.7a, M20.7b | The solve job writes the surface and its fields once; the browser draws the surface only. Cut planes, probes and iso-surfaces work in the browser from fetched node values |

## 12. Automatic report

| SPEC | Item | Status | Evidence | Oct | Plan | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 12.2 | Sections 1, 6, 7, 8, 9, 11, 13, 15, 16 (title block, units, geometry, materials, mesh, supports and loads, solution information, result summary, figures) | Partly | `packages/spec/schemas/report.schema.json` (`ReportSection`), `worker/clearfea_worker/report/content.py` | 27 | M20.9a, M20.9b | The report has ten sections: project, geometry, materials, mesh, loads and supports, solver, results, reactions, extremes, warnings. Simplifications, the geometry check and repair notes are missing from 7 and 9 |
| 12.2 | Sections 2, 3, 4, 5, 10, 12, 19, 20 (revision table, scope, assumptions, codes, connections, analysis settings, conclusion, appendix) | Not built | `report.schema.json` | 27 | M21.12 | The standing statements cover part of "assumptions" (ADR-073); a tied-interface note covers part of "connections" (ADR-062) |
| 12.2 | Section 14, verification record | Partly | `worker/clearfea_worker/report/content.py` | 27 | After launch | The reaction balance is printed. The rest is for the first releases after launch (SPEC 20.3) |
| 12.2 | Section 17, probes, paths and linearisation tables | Not built | `report.schema.json` | 28 | M21.1, M21.5 | |
| 12.2 | Section 18, modal table | Built | `worker/clearfea_worker/report/content.py` | 27 | – | |
| 12.3 | Report builder | Partly | `web/setup/ReportPanel.tsx`, `web/setup/ReportFigures.tsx`, ADR-074 | 27 | M21.12; templates, standard text and preview after launch | Sections ticked, title block, company name and logo, figures from saved views, made by a background job. No ordering, no templates, no standard-text blocks, no live preview |
| 12.4 | PDF and DOCX | Built | `worker/clearfea_worker/report/docx.py`, `worker/clearfea_worker/report/pdf.py`, ADR-077, ADR-078 | 27 | – | |
| 12.4 | Run id and content hash on every page footer | Partly | `worker/clearfea_worker/report/docx.py` (`_header_footer`) | 27 | M21.12 | A footer exists; it carries no content hash |
| 12.5 | No pass or fail printed | Built | `packages/spec/report-notes.json` | – | – | |

## 13. Workbench UI

| SPEC | Item | Status | Evidence | Oct | Plan | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 13.1 | Layout: title bar, ribbon, tree, viewer, settings panel, dock, status bar | Partly | `web/layout/` (`AppHeader`, `HeaderMenus`, `Menu`, `Ribbon`, `SimulationTree`, `Viewer`, `SettingsPanel`, `Dock`, `messages.ts`, `StatusBar`), `web/workbench/JobStrip.tsx`, `web/test/layout.test.tsx`, `web/test/Setup.test.tsx` ("the layout of SPEC 13.1") | 3, 16 | bell M22.6; quota meter and load M22.3; Statistics and Quality M20.9c, Issues M20.10a | Built (M19.2c, ADR-180): the title bar's app menu (start page, new project, open, recent projects), project name, switcher (M19.2a), solver time used today, help and user menu (Profile, Usage, Admin, Sign out), and command search (M19.10, ADR-209); the ribbon folded to its tabs (Ctrl+F1); the viewer full screen (F11); the bottom dock with Messages (the pre-run checks and the jobs that failed, stopped or were cancelled, with counts, filters and Go to object; a job's new message pops for 5 s, then is the status bar's count) and Log (the open run's solver log); the status bar with units, selection, the job strip, the message counts and engine versions. Missing: the notifications bell (M22.6), a server's quota meter and load indicator (M22.3), the dock's Statistics, Quality and Issues (M20.9, M20.10), Show problematic geometry, the tree's search (G) and the settings panel's keyword preview strip (reading 4). The settings panel's Simple/Advanced switch is built (M19.2d, ADR-183), and its contract: Enter saves, Esc discards, moving to another node saves (M19.12b, ADR-204) |
| 13.2 | The four workspaces and their rules | Partly | `web/commands/workspaces.ts`, `web/layout/Ribbon.tsx`, `web/layout/AppHeader.tsx`, `web/App.tsx`, `web/test/workspaces.test.ts`, `web/test/Setup.test.tsx` ("workspaces") | – | – | Built (M19.2a, ADR-176; rule 6, M19.2b, ADR-178; rule 5, M19.2d, ADR-183): Prepare, Model, Solve and Results with the tabs of 13.2 and the Tools tab, the switcher in the title bar and Ctrl+1 to Ctrl+4; rule 1 (the ribbon and the viewer's mode follow the workspace, and a change of workspace sends nothing and leaves the setup byte for byte the same), rule 2 (opening a tree node moves to its workspace and tab), rule 3 (the switcher carries the worst mark of each workspace's nodes) and rule 4 (a ready mesh offers Model and a finished run offers Results, and neither switches by itself). Rule 6 (M19.2b, ADR-178): every planned item of 13.3 is drawn greyed in its place with a "planned" tag and its block in the tooltip; the link to the roadmap waits for the roadmap (M24.11). Rule 5 (M19.2d, ADR-183): Simple mode draws only the L1 commands that are built, keeping planned and not-yet-built items out, and a tree item whose L2 or L3 setting differs from its default carries the "advanced settings changed" badge (`web/commands/modes.ts`, `web/test/modes.test.tsx`) |
| 13.3 | Ribbon catalogue from one command registry; planned items greyed | Partly | `web/commands/registry.ts`, `web/commands/greyed.ts`, `web/commands/workspaces.ts`, `web/test/commandRegistry.test.tsx`, `web/test/records/ribbon.txt` | – | – | Built (M19.1, ADR-175; M19.2a, ADR-176; M19.2b, ADR-178): every command of 13.3 is one entry of the registry with the fields 13.3 names, 149 in all, in 13.3's order, each with its level, cut number and planned block; the test holds the catalogue as a table. 66 are built; 83 are greyed and start nothing: 25 planned (a "planned" tag, the block in the tooltip) and 58 launch commands not built yet ("Not available yet", reading 1; 9 under the cut line). A command with several controls (Legend, Animate, Probe, Capture, CSV) draws them inside its own frame. The keyboard map reads the same registry, and a command's key is its entry's `shortcut` (M19.12a, ADR-203); so does the command search (M19.10, ADR-209) |
| 13.3 | Prepare commands at launch | Partly | `web/commands/workbench.ts` | 1 to 9 | M20.10a to M20.10i, M20.9c, M20.11 | Exist today, in Prepare under 13.3's names (M19.2a): Import STEP, Bodies, mesh Settings, Generate, Body size, Face size, Edge size; Coordinate system opens its panel (M19.2b). The rest is greyed in its place (M19.2b, ADR-178) until its task switches it on |
| 13.3 | Model commands at launch | Partly | `web/commands/workbench.ts` | 11 to 14 | M21.2 to M21.4, M21.9, M20.13b | Exist today, in Model under 13.3's names (M19.2a): New material, Library, Bonds, the four supports, the six structural and body loads, five thermal conditions, Analysis type; Assign to bodies and Analysis settings open the panels that do them (M19.2b). Missing, greyed in place (M19.2b): Heat flow, a separate Acceleration, Symmetry, Output requests (M21.9), Cylindrical (M21.2), the cut-3 loads and load cases (M21.3, M21.4), Re-detect and Swap sides (M20.13) |
| 13.3 | Solve commands at launch | Partly | `web/commands/workbench.ts`, `web/setup/RunPanel.tsx`, `web/setup/RunsPanel.tsx` | 24 | M21.9, M23.5 | Exist today: Estimate (it opens the simulation control, which holds the solver, the estimate and the stop limit), Run and Cancel in Solve / Run (M19.2a, ADR-176); Stop limit, Solver settings, Deck, Log, Raw output and Runs open the panels that hold them (M19.2b, ADR-178). Missing, greyed in place: Check model as a command, Threads |
| 13.3 | Results and Report commands at launch | Partly | `web/commands/results.tsx`, `web/layout/ResultRibbon.tsx` | 22, 27 | M21.1, M21.5 | Exist today: every Display, View and Export command, Probe, Min and max, Statistics, Reactions, Safety factor, Share link, the report commands. In the ribbon under 13.3's names (M19.2a, ADR-176): Quantity, Component, Deformed shape, Legend, Animate; Probe, Statistics, Reactions (it opens the run's panel); Cut plane, Iso-surface, Threshold, Saved views, Capture; CSV, VTK; Generate (it opens the report's panel). Min and max (the viewer's toggle of the min and max marks), Safety factor (it draws the quantity), Share link, Sections, Title block and Figures (they open the run's and the report's panels) joined the ribbon with M19.2b (ADR-178). Missing, greyed in place: Linearize, Path plot, XY plot |
| 13.3 | Tools tab | Partly | `web/commands/tools.tsx` | 33 | M19.5a, M19.2c, M19.12a, M19.12d, M22.6 | Built (M19.2a, ADR-176), the same in every workspace: Units, Start page, Section view, Render mode and User guide; New project and Open, leading to the projects (M19.2c, ADR-180); Show all and Named views (M19.11d, ADR-202); Keyboard map (M19.12a, ADR-203); Model info, a dialog of the model's bodies, faces, mesh in use with its nodes and elements, analysis type and unit system (M19.12d, ADR-208, `web/setup/modelInfo.ts`). Missing, greyed in place since M19.2b (ADR-178): Examples and Duplicate as commands (the start page has the Examples tab), Undo and redo, Feedback |
| 13.4 | Start page: Recent and Projects | Built | `web/home/HomePage.tsx`, `api/routes/projects.ts`, `api/routes/trash.ts`, ADR-114 | – | – | |
| 13.4 | Start page: New cards, Examples and Verification tabs, Usage | Built | `web/home/HomePage.tsx`, `web/home/Library.tsx`, `web/home/VisitorHome.tsx`, `web/home/pictures.ts`, `web/home/UsageSummary.tsx`, `web/home/usage.ts`, `apps/web/test/startPage.test.tsx`, `apps/web/test/library.test.tsx`, `apps/web/e2e/pictures.e2e.ts`, `apps/web/e2e/e14-visitor.e2e.ts`, ADR-188, ADR-195 | – | – | Built (M19.5a): New (Import a STEP file opens the new-project dialog, Start from an example goes to the Examples tab, Create in Triya Solid greyed), the Projects, Examples and Verification tabs, and Usage (solver time today from the meter, this month added up from the Usage page's jobs by the month each finished, storage used). Built (M19.6b): the Examples tab's cards (picture, one line, analysis type, solve time) and the Verification tab's rows (each check's reference value, ClearFEA's result and the difference, no verdict), each opening read-only at `/app/s/<id>`; the picture is `picture.png` beside the example's model, drawn by a browser-test script and committed for all twelve examples; a visitor at `/app` sees the two tabs and Sign in where the server serves visitors. The Verification tab lists the thirty cases and both acceptance cases that M19.6d loads (ADR-196) |
| 13.4 | Where examples live: definitions in the repository, held as records of the system space, loaded through the full platform path | Partly | `packages/spec/samples/manifest.json`, `packages/spec/schemas/examples.schema.json`, `verification/harness/examples.py`, `api/routes/examples.ts`, `api/db/examples.ts`, `apps/api/migrations/0044_examples.sql`, `apps/api/test/examples.test.ts`, `verification/harness/tests/test_examples.py`, `packages/spec/samples/stepfile.py`, `infra/stack.sh`, `infra/verify.sh` | – | M24.9 | Built (M19.6a, ADR-181): the manifest and its schema, the tutorial plate's definition, the loader (system account, one load per changed definition, a failed check keeps the stored run and the failure is kept beside it), the list route; `make e2e`'s stack and the Live checks workflow's `examples` suite load them. The other eleven examples of "Examples at launch" are built (M19.6c, ADR-194): each model written by its own `geometry.py`, the committed STEP file held equal to the script's output, each with closed-form or statics checks that a test works out again, all twelve within the quick lane; the nozzle has no classification lines until M21.1 and the stepped shaft is on tetrahedra until M20.8 (ADR-172). The verification cases are stored records too (M19.6d, ADR-196): `--cases` loads every case and both acceptance cases into the system space on the coarse mesh, kind `verification`, with each check's reference, result and difference; `VERIFY_LOAD=1 make verify` does it on the harness's server and fails a case whose differences are not the harness's. Each load makes its run's report as the system account and waits for it before it is reported. Not built: the nightly refresh and its event, and pinning a stored run's raw output (M24.9) |
| 13.4 | Visitor mode | Partly | `web/visit/reader.ts`, `web/visit/address.ts`, `web/workbench/SignInPrompt.tsx`, `web/App.tsx`, `web/api/projects.ts`, `web/setup/RunPanel.tsx`, `apps/web/test/visitor.test.tsx`, `apps/web/e2e/e14-visitor.e2e.ts`, `api/routes/visit.ts`, `api/session/visitor.ts`, `api/db/policy.ts`, `api/db/duplicate.ts`, `api/routes/projects.ts`, `apps/api/migrations/0046_example_copies.sql`, `apps/api/test/isolation.test.ts` ("a visitor"), `apps/api/test/exampleCopy.test.ts` | – | M22.2 | Items 1 and 2 built (M19.7b, ADR-190): an example opens read-only in the real workbench at `/app/s/<id>`, for a visitor and a signed-in user alike, on its stored run's results as its view "Example" shows them; the tree, every panel, the viewer, contours, probes, cut planes and the run's files work, every read goes to the routes below through one reader (`web/visit/reader.ts`) that never sends a write; an edit, Generate, Run and Copy open the prompt "Sign in to copy and run this model" (E-14). Item 4 built (M19.7a, ADR-182): read-only routes under `/api/visit/:id/` for the example's project, geometry, setup, mesh, stored run, its viewer files, solver input and log, and report, GET and HEAD only, read as the visitor the policy lets read the system space alone; no session where `visitorExamples` is on, a session where it is off; `GET /api/examples` the same. Item 3 built (M19.7c, ADR-184, ADR-193): `POST /api/projects/examples/<id>/copy` makes a project of the signed-in user's own with the example's geometry, setup, mesh and stored run, whose run says which example it came from and counts no solver time; a signed-in user's Copy to my projects calls it and opens the copy on its run's results without a job (E-14); a visitor gets the prompt. The report download works: the loader makes every stored run's report and checks that `/api/visit/<id>/run/report/pdf` serves it (M19.6d, ADR-196). Not built: the prompt's words from the capabilities (M22.2) |
| 13.5 | Command search (cut 4) | Partly | `web/commands/search.ts`, `web/layout/CommandSearch.tsx`, `web/layout/Ribbon.tsx` (`reveal`), `web/App.tsx`, `web/test/commandSearch.test.tsx`, `web/test/Setup.test.tsx` ("command search (M19.10)"), `web/e2e/e13-workspaces.e2e.ts` | – | M24.11 (the roadmap link) | Built (M19.10, ADR-209): Ctrl+K or Search commands in the title bar searches every entry of the registry by its name and the words of its tooltip, best first; choosing one moves to its workspace and tab, marks it on the ribbon and starts it as its button does (a list gets the keys); what cannot start now is listed with the reason and choosing it only moves there; a planned item is listed with its tag and block; Simple mode searches only what its ribbon shows. Missing: planned items opening the roadmap, which arrives with the roadmap (M24.11) |
| 13.6 | Tree status marks | Partly | `web/layout/SimulationTree.tsx`, `web/setup/spec.ts`, `web/layout/messages.ts`, ADR-027, ADR-208 | 16 | M19.12d; outdated M20.10b; suppressed fed by M20.10c | Complete, missing, error and job-state marks. Suppressed (M19.12d, ADR-208): a grey struck mark and struck name on a body `bodiesLeftOut` names, ranked below complete; it names none until Suppress body (M20.10) gives a body its switch. Potential problem (M19.12d): the orange outline on each row a warning of the Messages pane points at (`warnedRows`). Missing: outdated (M20.3) |
| 13.7 | Settings panel conventions | Partly | `web/layout/SettingsPanel.tsx`, `web/setup/useSimulation.ts`, `web/setup/panelContract.ts`, `web/setup/help.tsx`, `web/setup/fields.tsx`, `web/units/parse.ts`, `web/test/panelContract.test.tsx`, `web/test/units.test.ts` | – | – | Built (M19.12b, ADR-204): fields in 13.7's order (name, scope, values, axes, an Advanced disclosure for L2 settings, then delete) and a help icon per field to the user guide's heading. Typed units (M19.12c, ADR-206): a physical value's field takes "25 mm" or "3 ksi" and converts it into the unit it shows, with the factors of `units.json`; a unit of another kind is refused. Missing: typed units in a property table's cells and in fields with no kind in the units table (angles), the table editor's graph preview, the generated keyword at L3 (reading 4), Define By and Suppressed (none built yet) |
| 13.8 | New-project dialog; project page | Partly | `web/home/NewProjectDialog.tsx`, `web/home/HomePage.tsx`, `web/project/ProjectPage.tsx`, `api/routes/projects.ts`, `api/db/projects.ts`, `apps/api/migrations/0048_project_description.sql`, `apps/web/test/startPage.test.tsx`, `apps/web/test/library.test.tsx`, `apps/web/test/projectPage.test.tsx`, `apps/api/test/projectsApi.test.ts`, `apps/api/test/projectPage.test.ts`, ADR-188, ADR-195, ADR-198 | – | M19.5b | The new-project dialog is built (M19.5a): title, description (kept on the project, migration 0048), default unit system (the profile's first) and starting point; Import a STEP file opens the new project on its geometry; Start from an example (M19.6b, ADR-195) copies one of the server's examples under the title given into the folder on show and opens the copy on its results; the copy keeps the example's units and has no description. Projects are private with no visibility switch. The project page (M19.5b, ADR-198) at `/app/p/<id>/page`, from a project's details on the start page and the app menu: geometries, simulations, a runs table (name, state, lane, duration, solver time used as the ledger counts it), the latest report of each run with its downloads, the runs shared by a link, and an activity log read from the records the server keeps (no new trail: a revoked or replaced link leaves no line). Opening a project still lands in its workbench. Not built: geometries' preparations (M20.3), lanes other than Solve (M23.2); the description cannot be changed after the project is made |
| 13.8 | Run dialog | Partly | `web/setup/RunPanel.tsx` | 24 | M18.4, M22.4, M23.2 | Estimate, size and stop limit in the Simulation control panel, in amounts as well as time. Refusals are shown in the API's words |
| 13.9 | First-run experience | Built | `web/workbench/FirstRunOverlay.tsx`, `docs/USER_GUIDE.md` | 33 | M19.6a, M19.14a, M19.14b | M19.14a (ADR-197): a new user's start page opens on Examples with the tutorial marked "start here"; Start here copies it and the six-step overlay leads to the user's first result and the report, shown once (`users.first_run_seen_at`, migration 0049); empty states say what to do next. The user guide is written around the tutorial and its tour (M19.14b, ADR-207) |
| 13.10 | Keyboard shortcuts | Partly | `web/commands/keys.ts`, `web/commands/keymap.ts`, `web/commands/selection.ts`, `web/commands/view.ts`, `web/commands/workspaces.ts`, `web/App.tsx`, `web/layout/Viewer.tsx`, `web/test/keyboardMap.test.tsx` | 33 | M20.10d (N) | Ctrl+K command search (M19.10, ADR-209); Ctrl+1 to Ctrl+4 open the four workspaces (M19.2a); Ctrl+F1 and F11 (M19.2c); Esc (clear selection); Ctrl+B/F/E/P and 1 to 4 (selection filters), Ctrl+A (select all of the filter) and I (selection information) (M19.11a, ADR-199); `b` box select (M19.11b, ADR-200); `a`/F7 (and `F`) fit, `h`, F9, Ctrl+F9, Shift+F9, F8, Shift+F8, F6 and the number pad's views (M19.11d, ADR-202); F2 rename, F3 find in tree, `g` generate mesh and `x` section cut (M19.12a, ADR-203). Every key is a field of the entry it starts, and none fires while a field is typed in or a dialog is open (ADR-203). Enter saves and Esc discards the settings panel's changes (M19.12b, ADR-204). Missing: N (M20.10); Ctrl+Z/Y are G |
| 13.11 | Dark and light themes | Built | `web/layout/theme.ts`, `web/test/keyboardMap.test.tsx` | 33 | M19.12a | Both exist; the workbench is dark by default and a theme already stored in a browser stands; the theme is stored only when chosen (ADR-203). The landing page, not the workbench, stays light until a theme is chosen |
| 13.11 | Accessibility target; screen sizes | Partly | `web/` (ARIA labels throughout) | – | after launch | Labels and roles are present; no conformance check has been made |
| 13.12 | The stack | Built | `apps/web/package.json`, `web/styles.css`, `web/viewer/ModelView.ts` | 3 | – | |

## 14. Accounts, spaces and projects

| SPEC | Item | Status | Evidence | Oct | Plan | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 14.1 | Google sign-in | Built | `api/session/providers.ts`, ADR-097 | 25 | – | |
| 14.1 | GitHub sign-in | Built | `api/session/providers.ts`, `api/session/github.ts`, ADR-192 | 25 | – | On when its client is set; the verified primary address only; one address one account when both providers verified it |
| 14.1 | Email allowlist | Built | `api/db/allowlist.ts`, `api/routes/admin.ts` | 25 | – | |
| 14.1 | Session list with "sign out the other browsers" | Built | `api/routes/profile.ts` | 25 | – | |
| 14.1 | Local test logins | Built | `api/session/password.ts`, `apps/api/seed/test-users.sql` | – | – | |
| 14.1 | Request rate limit, 120 a minute | Built | `apps/api/scripts/productionConfig.mjs` (`API_RATE_LIMIT`) | 20 | – | Added to the production configuration only |
| 14.2 | Spaces; the policy function; the system space | Built | `apps/api/migrations/0042_spaces.sql`, `0043_space_rules.sql`, `api/db/policy.ts`, `apps/api/test/isolation.test.ts`, `apps/api/test/spaces.test.ts` | 52 | M19.4a (done), M19.4b (done), M19.6a (done), M19.7a (done) | Built (ADR-174, ADR-177): the `spaces` table, a personal space per user with the user's id, the system space's row, a `space_id` on every space-owned record; `can(user, action, record)` in `api/db/policy.ts`, asked by every statement the data-access layer runs for a user; the system space refuses every signed-in user, the admin included. The system account and its loader (M19.6a, ADR-181): the account is made at the loader's first sign-in with the verification token, acts in the system space and is the only writer of it. The visitor (M19.7a, ADR-182): `VISITOR_ID`, no account, reads the system space and nothing else and writes nowhere; the visitor routes read as it |
| 14.3 | Private, always | Built | `api/db/projects.ts`, `apps/api/test/isolation.test.ts` | – | – | |
| 14.3 | Share link | Built | `api/routes/shareLinks.ts`, ADR-083 | 56 | – | |
| 14.3 | Copy from an example | Partly | `api/db/duplicate.ts`, `api/routes/projects.ts`, `apps/api/test/exampleCopy.test.ts`, `web/App.tsx`, `apps/web/test/visitor.test.tsx`, `apps/web/e2e/e14-visitor.e2e.ts`, ADR-184, ADR-193 | – | M19.6d, M20.3e | Built (M19.7c): an example into the user's own space with its stored run, the files copied under the user's own keys (reading 14), from Copy to my projects in the read-only workbench. Verification cases are records of the system space since M19.6d (ADR-196), so the route copies them as it copies an example (it takes any catalogue row of kind example or verification); the web app offers the copy on an example's page. Not built: files stored once (M20.3) |
| 14.3 | Storage limit per user | Partly | `apps/api/migrations/0019_storage.sql`, `api/db/storage.ts` | 26 | M23.5 | See "Starting values" below |
| 14.3 | Trash, 30 days | Built | `api/db/trash.ts`, `apps/api/migrations/0032_trash_retention.sql`, ADR-133 | – | – | |
| 14.4 | The Publish hook | Not built | – | – | M22.5 | |
| 14.5 | Data export | Partly | `api/routes/profile.ts` (`/export`) | 25 | M24.4 | A JSON download of the records and a list of the files; not the files |
| 14.5 | Account deletion with a grace period | Not built | `api/routes/profile.ts` | 25 | M24.4 | |

## 15. Usage, storage and the quota hook

| SPEC | Item | Status | Evidence | Oct | Plan | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 15.1, 15.2 | Every mesh and solve job records its seconds; import, report and reuse count nothing; failures by cause | Built | `api/billing/usage.ts`, `api/billing/ledger.ts`, `apps/api/migrations/0041_usage_seconds.sql`, ADR-033, ADR-168, ADR-169 | 26 | – | Whole seconds of solver time on the ledger since M18.4 |
| 15.3 | Estimate and actual stored per run | Partly | `sim.schema` (`RunEstimate`, `RunUsage`) | 10 | M23.3 | Both are stored on the run; the ratio is not shown or kept as telemetry |
| 15.4 | Usage page; solver-time wording | Partly | `web/billing/UsagePage.tsx`, `web/layout/UsageMeter.tsx`, `api/routes/usage.ts`, `apps/web/test/words.test.ts`, ADR-169 | 26 | M23.3 | Built: the title bar's meter, the Usage page with lane, seconds, the reason and CSV, no sizes or rates on screen, the report's slot, host and solve time, and the word check in `make test`. Not built: the run dialog's "this run: about 0:45", which waits for the run dialog (13.8) |
| 15.5 | The quota hook (`Entitlements`) | Partly | `api/session/index.ts`, `api/session/standing.ts`, `api/jobs/limits.ts`, `apps/api/test/extensions.test.ts` | – | M22.2, M22.3 | The API asks `standing` and holds a waiting or suspended account to reading, and asks `checkRun` with the estimate before a mesh or a run is queued (M18.2, ADR-166); the session view carries the standing and the server's words. The title bar's meter shows the time left, the allowance and the next return when the quota capability is on and `usage` answers (M18.4, ADR-169). No banner and no refusal text in the run dialog |
| 15.6 | Storage measured per user; raw output removed after a period unless pinned; told before removal | Partly | `api/db/storage.ts`, `web/setup/RawOutput.tsx`, ADR-086 | 26 | M18.4, M23.5 | Measured, swept and pinned as specified, with "Kept until" shown on the run; 2 GiB free and 14 days since M18.4 (ADR-168). Storage over the allowance is neither charged (since M18.4) nor refused. See "Starting values" below |
| 15.7 | Append-only ledger, one entry per job try | Built | `api/billing/ledger.ts`, `apps/api/migrations/0041_usage_seconds.sql`, `apps/api/test/billing.test.ts`, ADR-168 | 26 | – | Whole seconds; kinds use, return and grant; one use and at most one return per job; no balance column |
| 15.7 | `grantSeconds`; no balance enforced; `SELF_HOSTED` retired | Built | `api/billing/ledger.ts`, `apps/api/test/billing.test.ts`, ADR-169 | 26 | – | `grantSeconds` takes `{env, seam}` as a sixth argument for the hook (ADR-169 item 1); no route of this repository calls it yet. A return is written only by `returnSeconds` (M19.13a, ADR-189). The package's entry exports it for a server's own code (M19.16, ADR-179) |

## 16. Admin dashboard

| SPEC | Item | Status | Evidence | Oct | Plan | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 16.1 item 1 | A role on the user record | Built | `api/db/users.ts` (`isAdmin`, `makeFirstAdmin`), migration 0047, `apps/api/test/adminRole.test.ts`, ADR-186 | 31 | – | `ADMIN_EMAIL` makes the first admin at its sign-in while no user holds the role; no control makes or removes one (reading 10) |
| 16.1 item 2 | Every action logged, with a reason where it affects a user | Partly | `api/db/events.ts` (`recordAdminAction`), `api/routes/admin.ts`, `apps/api/test/adminRole.test.ts`, ADR-125, ADR-186 | 31 | M19.13a, M19.13b | Cancel, re-queue and allowlist changes demand a reason; settings, machine sizes and the pause switch take one (reading 11). Reclassify and grant are not built yet |
| 16.1 item 3 | Numbers only | Built | `api/routes/admin.ts`, ADR-113 | 31 | – | |
| 16.1 item 4 | Solver-time wording | Not built | `web/admin/CostsTab.tsx` | 31 | M18.4 | |
| 16.2 | Overview | Built | `web/admin/OverviewTab.tsx`, `api/routes/admin.ts` (`alerts`), `api/db/stats.ts` (`activeUsersToday`), `apps/api/test/adminUsers.test.ts`, ADR-191 | 31 | – | The six alerts, jobs per lane and the pause switch; active users today (signed in, Google session renewed or a job queued since 00:00 UTC, the two token accounts left out; M19.13b) |
| 16.2 | Jobs and runs | Built | `web/admin/JobsTab.tsx`, `api/routes/admin.ts`, ADR-189 | 31 | – | Cancel, re-queue and reclassify, each with a reason (M19.13a). The slot shows as the worker's name (Worker column); no column of its own |
| 16.2 | Users | Built | `web/admin/UsersTab.tsx`, `api/routes/admin.ts` (grant, storage), `api/db/stats.ts` (`storageBySpace`), `packages/spec/schemas/admin.schema.json` (`AdminUser`, `GrantTimeRequest`, `AdminStorageResponse`), `apps/api/test/adminUsers.test.ts`, ADR-191 | 31 | – | Name, email, role, sign-in provider, first and last sign-in, machine time, jobs, failed jobs, storage (measured from the files), the allowlist, and grant time through `grantSeconds` with a reason (M19.13b) |
| 16.2 | Events; Settings; Costs; Export | Built | `web/admin/`, `api/db/settings.ts`, `api/export/` | 31 | – | |
| 16.3 | What the admin cannot do | Built | `api/routes/admin.ts`, `apps/api/test/adminRole.test.ts` ("the same event for the admin's own record"), `apps/api/test/isolation.test.ts`, ADR-186 item 7 | – | – | No route impersonates, opens a project's content, edits a user's projects or changes a run; an admin's change to their own record writes the same event as for any user (M19.9) |
| 16.4 | Routes under `/api/admin/x/` for a larger console | Built | `api/buildWorker.ts` (`extraRoutes`), `apps/api/test/extensions.test.ts` | – | – | A server's own routes are mounted there, behind the admin routes' sign-in and admin check (M18.2, ADR-166); this repository has none of its own |

## 17. Backend architecture

| SPEC | Item | Status | Evidence | Oct | Plan | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 17.1 | Web app, API, database, files, hosts, worker image, sign-in | Built | `apps/web/`, `api/buildWorker.ts`, `apps/api/migrations/`, `api/jobs/presign.ts`, `worker/clearfea_worker/manager/`, `worker/Dockerfile` | 17, 18 | – | Each with the additions listed in its own rows |
| 17.3 | Job state machine | Built | `apps/api/migrations/0002_jobs.sql`, `api/db/jobs.ts`, `api/jobs/outcome.ts` | 18 | – | |
| 17.4 | Jobs `import`, `mesh`, `solve`, `report` | Built | `worker/clearfea_worker/jobs.py` | 17 | – | |
| 17.4 | Job `prepare` | Not built | `apps/api/migrations/0002_jobs.sql` (job types) | – | M20.3b, M20.3c | |
| 17.5 | Host check-in every 30 s; "solver offline" after 120 s | Partly | `api/internal.ts`, `api/db/hosts.ts` (`HOST_SILENT_SECONDS`), ADR-120 | 18 | M23.1 | The check-in carries the host's name, manager version and load, not a slot table or image tag. The refusal applies only with `MACHINES=vps` |
| 17.5 | Queue limits as settings | Built | `apps/api/migrations/0027_queue_limits.sql`, `api/jobs/limits.ts` | 20 | – | 2 waiting, 1 running, 20 in total, 30 runs a day |
| 17.5 | Claiming: fairness between users; atomic claim | Built | `api/db/jobs.ts` (`waitingJobs`, `claimQueuedJob`, `claimJob`), ADR-121, ADR-167 | 18 | M23.2 | The order is the open default of `Scheduler.pick` (M18.3); the claim of the job it names is one statement. Quick before standard is new |
| 17.5 | `queue_paused` | Built | `apps/api/migrations/0034_queue_paused.sql` | 31 | – | |
| 17.5 | Runbooks in `docs/DEPLOYMENT.md` | Partly | `docs/DEPLOYMENT.md` section 4, `infra/vps/` | 30 | M24.8 | Written for the prototype's one host |
| 17.6 | Files stored once by content hash | Partly | `api/db/meshes.ts`, ADR-047, `api/routes/geometries.ts`, `apps/api/migrations/0040_geometry_sha256.sql` | – | M20.3e | Meshes are reused by a settings hash. A geometry's SHA-256 is taken at upload and stored on its record (M18.2, ADR-166); identical geometry files are still stored once per upload |
| 17.6 | Hosts move files through presigned URLs; uploads stream through the Worker | Built | `api/jobs/presign.ts`, `api/routes/geometries.ts` | 18 | – | |
| 17.7 | Database rules 1, 2, 5 | Built | `api/db/`, `api/db/policy.ts`, `apps/api/migrations/` | – | – | Plain numbered migrations; all access through `api/db/` with a user id and the space policy (M19.4b, ADR-177), and a test fails on a query there that names a space-owned table without asking it; the simulation spec carries a version |
| 17.7 | Rule 3, space-owned records | Built | `apps/api/migrations/0042_spaces.sql`, `0043_space_rules.sql`, `api/db/`, `api/db/spaces.ts` | 52 | M19.4a (done), M19.4b (done) | Fourteen tables carry `space_id`, every insert writes it and every statement for a user reads by it (ADR-174, ADR-177); a record that code from before migration 0042 wrote without one is given its owner's space on the scheduled tick |
| 17.7 | Rule 6, a nightly export and a restore drill | Not built | `api/buildWorker.ts` (`scheduled`) | – | M24.8 | |
| 17.8 | Metering: a `job_stats` row per try, `host_stats` | Built | `apps/api/migrations/0031_statistics.sql`, `api/db/stats.ts` | 10 | M23.1 | Without the additions (slot class, element counts per type, threads, the estimate) |
| 17.8 | Estimator; telemetry from real runs | Partly | `packages/spec/estimator.json`, `worker/benchmarks/solver/` | 10 | M23.3 | Fitted from the benchmark only |
| 17.9 | Isolation as built | Built | `worker/clearfea_worker/manager/containers.py` | 17, 20 | – | Non-root, all capabilities dropped, read-only root, memory limit with swap off, process limit, a time limit in the manager |
| 17.9 | Launch additions 1 to 6 | Not built | `worker/clearfea_worker/manager/containers.py` | 20 | M24.1 | A job container has network access for its whole life |
| 17.10 | `GET /api/health` | Built | `api/buildWorker.ts` | 18 | – | Database, file store and commit; a server's own commit as `serverCommit` when its build sets one (ADR-170) |
| 17.11 | Self-hosting | Built | `docs/SELF_HOSTING.md`, `docs/DEPLOYMENT.md`, `infra/dev.sh` | 30 | M18.6 | `SELF_HOSTING.md` states what self-hosting covers and does not; `DEPLOYMENT.md` deploys to your own Cloudflare account and domain with a solver host of your own, from your own copy of the repository (ADR-171); `make dev` on one machine is for development and evaluation |
| 17.12 | This repository deploys nothing and names no live site | Built | `.github/workflows/deploy.yml`, `apps/api/scripts/productionConfig.mjs`, `infra/vps/manager.env.example` | – | M18.6 | **Deploy your own** runs only by hand, with the domain, Worker name and secrets of the caller's copy (ADR-171); `productionConfig` takes the domain and Worker name as inputs (ADR-170); no workflow, script, template or guide names a live site as a deploy target. Records of the past (decisions, log, verification records, closed milestones) keep the closed beta's address. The repository's own deployment values are deleted by the maintainer after the merge (`PROGRESS.md`, "Maintainer to-do") |
| 17.14 | The extension seam | Partly | `api/extensions.ts`, `api/buildWorker.ts`, `api/seam.ts`, `apps/api/test/extensions.test.ts` | – | M23.1 | The file, the open defaults, `buildWorker(ext)` and the import check are built (M18.1, ADR-165). The call sites for people and jobs are wired (M18.2, ADR-166): `checkSignUp`, `standing`, `checkJob`, `checkRun`, `admit`, `onUserCreated`, `onJobFinished`, `mount`, `scheduled` and `capabilities`, tested against a recording fake, a denying fake, a waiting-standing fake and a throwing hook. So are those for scheduling and machines (M18.3, ADR-167): `pick` in the claim, `hostMayClaim` at claim and check-in, `load` behind `GET /api/load`, `ensure` after a queued job and each minute, tested against the recording fake, a denying scheduler, a scheduler that races two claims and a throwing provisioner. And those for usage (M18.4, ADR-169): `usage` behind `GET /api/usage`, `onLedgerEntry` after a grant and after a counted job's use. `admit`'s `waitSeconds` is not used. A verdict's `flag` is not recorded. `Lane` and `SlotClass` are the lanes as built. The package's entry also exports the sign-in gates (`requireUser`, `requireAccountHolder`, `SessionEnv`) and `grantSeconds` with `Seam` and `LedgerEntry`, so a server's own routes can know who is signed in and grant time (M19.16, ADR-179; SPEC 17.14 names `buildWorker` alone, the record adds these) |
| 17.15 | Capabilities | Partly | `packages/spec/schemas/capabilities.schema.json`, `api/buildWorker.ts`, `web/api/capabilities.ts` | – | M22 | The shape, its open default and `GET /api/capabilities` are built, and the web app reads it once at start (M18.1, M18.2); `GET /api/load` answers for the `load` capability (M18.3); the examples' routes follow `visitorExamples` (M19.7a, ADR-182); the sign-in screen shows a button for each of `signIn.providers` (M19.8, ADR-192) |

## 18. Security, privacy and the open repository

| SPEC | Item | Status | Evidence | Oct | Plan | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 18.1 | Owner-scoped access with isolation tests; presigned expiring URLs; hashed share tokens; hardened containers; request and queue limits | Built | `apps/api/test/isolation.test.ts`, `apps/api/test/presign.test.ts`, `api/db/shareLinks.ts` | 20 | M24.2 | Access is scoped by space since M19.4b (ADR-177): the isolation suite also refuses a record of another space to the user who made it, on every route and file key, and every signed-in user on the system space; a visitor reads every part of an example and nothing else (M19.7a, ADR-182) |
| 18.1 | A `security@` address with private vulnerability reporting | Not built | (no `SECURITY.md`) | – | M24.7 | |
| 18.2 | The dashboard shows numbers and logs only; share link for support | Built | `api/routes/admin.ts`, `api/routes/shareLinks.ts` | 31 | – | |
| 18.3 | Job sandbox review, `docs/SECURITY.md` | Not built | – | – | M24.1 | |
| 18.4 | Abuse controls this repository provides | Partly | `api/session/providers.ts`, `api/jobs/limits.ts`, `api/routes/geometries.ts`, `web/geometry/stepCheck.ts` | 20 | M19.8 | The SHA-256 of every uploaded geometry is on its record and passed to the seam with every job on it (M18.2, ADR-166); a geometry uploaded before that has none. GitHub sign-in asks the same allowlist (M19.8, ADR-192) |
| 18.5 | Contributor licence agreement | Partly | `docs/CLA.md`, `CONTRIBUTING.md`, ADR-147 | – | – | The text and the rules are in place; the signing bot waits for the maintainer's steps (`PROGRESS.md`, "Maintainer to-do") |
| 18.5 | Actions pinned to commit hashes; pull-request checks on GitHub-hosted runners | Built | `.github/workflows/fast.yml` | – | – | |
| 18.5 | `SECURITY.md`, `CODEOWNERS`, a pull-request template, a labeler for sensitive paths | Not built | `.github/` | – | M24.7 | |
| 18.5 | No deployment secrets in this repository | Partly | `.github/workflows/deploy.yml` | – | M18.6 | The workflow reads only the caller's own values (ADR-171); the repository's settings still hold the closed beta's until the maintainer deletes them (`PROGRESS.md`, "Maintainer to-do") |
| 18.6 | User guide; verification results | Built | `docs/USER_GUIDE.md`, `apps/web/e2e/e15-user-guide.e2e.ts`, `docs/VERIFICATION_RESULTS.md` | 29, 33 | M19.14b | The guide is written around the tutorial and the four workspaces, linked from Help and from each field's help icon; every picture is a screen of E-15 (M19.14b, ADR-207). The published results page is from the run of 27 cases; 30 exist |
| 18.6 | Known limitations page; keyboard map; licences in an About box | Partly | `web/layout/KeyboardMap.tsx`, `web/commands/keymap.ts` | 33 | M24.5 | The keyboard map is built, from the registry and the lists that carry the other keys, opened from Tools and Help (M19.12a, ADR-203). The known limitations page and the About box are missing |

## 19. Verification and QA

| SPEC | Item | Status | Evidence | Oct | Plan | Note |
| --- | --- | --- | --- | --- | --- | --- |
| 19.1 | Tier A, closed-form cases through the full path | Partly | `verification/cases/` (30 cases), `verification/harness/` | 29 | M20.12, M21 | Run by `make verify` against stated tolerances (`docs/VERIFICATION.md`). Not every case of the specification's list exists (no patch test, thick sphere, shaft torsion) |
| 19.1 | Tier B, NAFEMS with convergence tables | Partly | `verification/cases/V-23-thick-plate/` | 29 | M21.13 | LE10 only; no LE1, LE11, FV52, T1, T4; no convergence tables |
| 19.1 | Tier C, pressure-vessel comparisons | Partly | `verification/acceptance/` | 29 | M20.12 | The two acceptance cases, with hand checks and a second model |
| 19.1 | Tier D, regression | Partly | `worker/tests/snapshots/deck/`, `worker/benchmarks/solver/check.py` | 29 | M24.10 | Deck snapshots and the estimator check run on every pull request. CalculiX's own test decks are not run |
| 19.1 | Tier E, a closed-form unit test per load and support | Partly | `worker/tests/test_loads.py`, `worker/spikes/load_check/` | 29 | M20.5a, M20.5b | For tetrahedra |
| 19.2 | Nightly runner and published dossier | Not built | `.github/workflows/nightly.yml` (a placeholder) | 29 | M24.9 | The suites run at the end of each milestone (ADR-037) |
| 19.3 | Release gating; versions pinned per run | Partly | `sim.schema` (`RunSoftware`), `.github/workflows/phase-end.yml` | 29 | M24.6 | Versions are recorded on every run; the phase-end run gates a milestone |
| 19.4 | Known-issues advisory page | Not built | – | 29 | M24.5 | |
| 19.5 | Gates for the launch features | Partly | `apps/web/e2e/e13-workspaces.e2e.ts`, `apps/web/e2e/e08-admin.e2e.ts` | – | Each with its task | Browser row: workspace switching is E-13 (M19.3, ADR-185); the admin actions (reclassify a failure, grant time, both read in the event log) are E-08 (M19.13b, ADR-191); command search is E-13's last step (M19.10, ADR-209); the other rows with their tasks |
| 19.6 | Verification examples: open, copy, run, compare | Partly | `verification/results/`, `docs/VERIFICATION_RESULTS.md`, `web/home/Library.tsx`, `verification/harness/examples.py`, `verification/harness/tests/test_examples.py`, `infra/stack.sh`, ADR-195, ADR-196 | – | M21.6 | The results are published as a page of the repository (ADR-092). Where (M19.6b, M19.6d): every case and both acceptance cases are records of the system space with their stored coarse run, reference values, differences and report (ADR-196), and the start page's Verification tab lists each with each check's reference value, ClearFEA's result and the difference, and opens it read-only (ADR-195). Not built: a case's page, copy-and-run and the comparison panel (M21.6) |

## Where the code contradicts what the specification calls "as built"

The specification marks some things "as built" or "built", and says they must be confirmed against the code (SPEC 0.8 item 3, 21.1 item 16). These are the places where the code at `e10532b` does not match. Each was the maintainer's to decide: correct the specification, or make the code follow it in a named task.

**Decided 2026-12-09 (ADR-164):** the specification wins and the code is to follow it, closed by the task of `PLAN.md` that changes that code, except rows 3 and 9, where the code is right and ADR-164 corrects the specification's text.

**Decided 2026-12-10 (ADR-172):** the tasks that close them are row 1 with M20.13; rows 4 to 6 with M19.13; rows 7 and 8 with M23.1; row 10 at the next full verification run. Row 2 is the one change of course: the remote load stays as built (ADR-041) until remote points arrive after launch, and the specification's "0 (built)" is read as that.

| # | SPEC | The specification says | The code does | Evidence |
| --- | --- | --- | --- | --- |
| 1 | 7.1 "As built" | Bonds have "the same detection, review list and unmatched-node reporting described here" | Detection uses a fixed tolerance with no control and no imprint; the review list has Accept and Remove but no gap, swap of sides, bulk edit or re-detect; unmatched nodes are not reported to the user | `worker/clearfea_worker/geometry/bonds.py`, `apps/web/src/setup/BondPanels.tsx`, `worker/clearfea_worker/deck/loads/tie.py` |
| 2 | 9.1 Remote force and moment, "0 (built)" | Rigid or deformable behaviour and a search radius | One behaviour: the statically equivalent traction on the faces (ADR-041) | `worker/clearfea_worker/deck/loads/remote.py` |
| 3 | 10.6 and 17.3 | Six job states; "this specification adds no state" | Seven: a job stopped at its limit ends as `stopped_at_limit` | `apps/api/migrations/0002_jobs.sql` |
| 5 | 16.2 "Tabs (as built)", Jobs and runs | Actions include reclassifying a failure with a reason; a slot column | Reclassify built (M19.13a, ADR-189). The slot shows only as the worker's name in the Worker column (such as `solver-1-solve`); no task names a column of its own | `apps/api/src/routes/admin.ts` |
| 7 | 17.5 Check-in | The check-in carries the host's slot table and image tag; the offline refusal is general | It carries name, manager version, start time and load. The image is recorded per job try. The refusal exists only with `MACHINES=vps` | `apps/api/src/internal.ts`, `apps/api/src/db/hosts.ts` |
| 8 | 17.5 "Update the worker image" (as built) | "A host reports the tag it runs" | A host reports its manager version; the image tag is on each job try's statistics | `apps/api/migrations/0028_hosts.sql`, `apps/api/migrations/0031_statistics.sql` |
| 9 | 14.5 | Export "as built for records": a JSON download | Agrees, and already lists the user's files as well (names and sizes, not contents) | `apps/api/src/routes/profile.ts` |
| 10 | 19.5 | The suite "stands at 30 cases and 358 checks" | 30 case folders exist; the results page in the repository is from a run of 27 cases and 314 checks | `verification/cases/`, `verification/results/suite.md` |

### Starting values that differ

Not marked "as built" in the specification, but the code holds a different value in the `settings` table today. A task that touches them should not change them silently. Decided 2026-12-09 (ADR-164): the specification's values win; the two storage values changed with M18.4 (migration 0041, ADR-168). Decided 2026-12-10 (ADR-172): refusal over the storage limit and the offline setting with M23.5; dark by default with M19.12 (done by M19.12a, ADR-203: its row is gone); linear tetrahedra blocked with M20.13.

| SPEC | Setting | Specification | Code | Evidence |
| --- | --- | --- | --- | --- |
| 15.6, 14.3 | `storage_free_bytes` | 2 GiB | 2 GiB since M18.4 (5 GiB before; a value an admin set stands) | `apps/api/migrations/0041_usage_seconds.sql` |
| 15.6, 17.6 | `raw_output_retention_days` | 14 days | 14 days since M18.4 (30 before; a value an admin set stands) | `apps/api/migrations/0041_usage_seconds.sql` |
| 15.6 | Over the storage limit | New uploads and runs refused | Nothing refused; the daily charge is off since M18.4 (ADR-169) | `apps/api/src/db/storage.ts` |
| 4.1, 5 | Linear tetrahedra in a structural run | Blocked | Allowed | `packages/spec/schemas/simulation.schema.json` |
| 17.5 | Seconds of silence before "solver offline" | A setting like the others | A constant, 120 | `apps/api/src/db/hosts.ts` |

## Specified for Phase 0 as must-have, in no gate step

The contents of no gate step (SPEC 20.2) name 81 of the rows above, though the specification marks them Phase 0 and they are not fully built. ADR-164 left them unplaced until their gate step started. **ADR-172 (accepted 2026-12-10)** places them all at once in `docs/PLAN.md`, and each row's Plan column now names its task:

- **Analysis and checks:** the error estimate (`ERR`), the integration-point ratio, Tresca, maximum shear and the separate strains in M21.7; the checks before a run in M21.8; linear tetrahedra blocked for structural runs in M20.13.
- **Geometry and selection:** the selection toolbar, box select, expand and invert, and the viewer keys in M19.11; plane face split and scale in M20.14.
- **Materials:** M21.10.
- **Loads and supports:** the missing Model items and the worksheets in M21.9; the bond review list in M20.13.
- **Results and report:** M21.11 and M21.12; the published benchmark cases in M21.13.
- **Interface:** dark by default, the keyboard map, the panel contract and the Tools tab in M19.12; the first-run overlay in M19.14; the Feedback command and notifications in M22.6.
- **Running a server:** the admin's reclassify and grant actions in M19.13; refusal over the storage limit in M23.5; `SECURITY.md`, `CODEOWNERS`, the pull-request template and the labeler in M24.7; the nightly export and restore drill in M24.8; the nightly verification run in M24.9; CalculiX's own test decks in M24.10.

Six rows, and one part of four others, are left for the first releases after launch ("after launch" in the Plan column; the list and the reason for each are in `docs/PLAN.md`, "After the launch gate"): a zip of STEP files, the validation-property cross-check, specific heat, the remote load's rigid or deformable choice, pictures drawn on the server, the accessibility check with the tablet and phone layouts; and weak springs, the `*EL PRINT` toggle, axis-locked orbit, and the report builder's templates, standard text and live preview.
