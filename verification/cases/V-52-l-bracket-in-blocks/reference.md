# V-52 L-bracket in blocks against tetrahedra: reference values

## Model

One steel body (E = 200 GPa, ν = 0.3), an L of 10 mm plate 50 mm wide in y (`geometry.py`): a base along x from 0 to 100 mm at z = 0 to 10 mm, and an upright along z from 0 to 150 mm at x = 0 to 10 mm. A hole of 5 mm radius runs through the base along z at x = 70, y = 25 mm, and another through the upright along x at y = 25, z = 130 mm. The top of the upright (z = 150 mm) is fixed; a force of 1000 N acts down (−z) on the end face of the base (x = 100 mm).

The mesh's method is automatic (SPEC 4.1) and the mesh's Blocks setting is on, as for a new simulation. Each hole crosses the direction an L would be swept in (y), so no direction sweeps the body whole, and the import's analysis puts it in the blocks class (SPEC 4.10): one plane cut at the inner corner's edge, the plane x = 10 mm, leaves the upright with the corner (swept along x, from a section of 316 quads at 5 mm) and the rest of the base (swept along z, from 196). The engine meshes both blocks on one lattice of lines they share, so they meet node to node on the cut, as 20-node hexahedra written to CalculiX as C3D20R: 1,024 hexahedra and 6,219 nodes at 5 mm, two layers through each leg's thickness. The model itself is not cut. This is SPEC 19.5's Blocks case: "an L-bracket meshed through block decomposition: every element face is used twice or lies on a CAD face; results against the same model in tet10".

## Conformity

The case's `mesh.conformal` adds the row "Element faces used twice or on a CAD face" (`verification/harness/__main__.py`, `conformity_row`): it reads the run's own `mesh.bin`, takes every face of every element by its corner nodes, and counts each face used by two elements, each on a face of the model, and any other. The row holds only when there is no other: no face used once inside the body (a crack between the blocks, or between elements of one block) and none used more than twice. Exact, on both tiers.

## Reference

The references are the same model in 10-node tetrahedra: this model with its mesh's method set to Tetrahedra, everything else the same, run through the platform at 5, 3, 2.5, 2 and 1.5 mm (the last on SPOOLES: its 167,578 tetrahedra are more than PaStiX takes on a 17 GB machine), 2026-12-17, `clearfea 0.0.0+63bff11`:

| Tetrahedra | 5 mm | 3 mm | 2.5 mm | 2 mm | 1.5 mm |
| --- | --- | --- | --- | --- | --- |
| Elements, nodes | 5,812, 10,867 | 23,903, 40,214 | 37,574, 61,933 | 72,367, 113,853 | 167,578, 253,903 |
| Deflection of the base's end, mm | −1.8830 | −1.8883 | −1.8896 | −1.8910 | −1.8922 |
| σzz outside the upright, MPa | −112.04 | −112.05 | −112.04 | −112.03 | −112.03 |
| σzz inside the upright, MPa | 116.00 | 116.00 | 116.01 | 116.01 | 116.01 |

Each reference is the 1.5 mm value: −1.8922 mm, −112.03 MPa and 116.01 MPa. The deflection still moves as the mesh is refined, by a power of the size near 1.03 (a least-squares fit of the five values), the rate the re-entrant inner corner's singular stress sets for a displacement (2λ = 1.09, λ = 0.544 for a 90 degree corner): the fit's limit is −1.8960 mm, 0.20 % beyond the reference. The block meshes below, fitted at the same power, tend to −1.8959 mm, so the two models converge on the same deflection.

The stresses are read 20 to 60 mm above the corner and 60 mm below the upright's hole, where the upright is a plain bar. There they are the bar's own: the force's line is 95 mm from the upright's middle plane, so with A = 500 mm² and I = 50 × 10³ / 12 mm⁴, σzz = F/A ± M c / I = 2 ± 114 MPa, −112 MPa on the outside (x = 0) and 116 MPa on the inside (x = 10 mm). Both models give these within 0.03 %.

## Tolerances

SPEC 19.5 asks for the block mesh's results "within the tet10 model's own convergence band". For each check that band is how far the tetrahedral model is from its reference at the tier's mesh size: the deflection's −0.49 % at 5 mm (coarse) and −0.14 % at 2.5 mm (full), so its tolerances are 0.5 % and 0.15 %. The stresses move by under 0.02 % over the whole study, less than a mean over a face's vertices can be compared between two different meshes; their tolerance is 0.1 % on both tiers, as is the held top's reaction (the balance, V-04's).

## Measured

The block meshes at the same sizes, 2026-12-17, `clearfea 0.0.0+63bff11` (no element of any warned by the quality gate):

| Blocks | 5 mm (coarse) | 3 mm | 2.5 mm (full) | 2 mm |
| --- | --- | --- | --- | --- |
| Hexahedra, nodes | 1,024, 6,219 | 4,578, 24,302 | 7,936, 39,759 | 15,600, 74,894 |
| Deflection of the base's end, mm | −1.8847 (−0.40 %) | −1.8892 (−0.16 %) | −1.8905 (−0.09 %) | −1.8915 (−0.04 %) |
| σzz outside the upright, MPa | −112.06 (+0.03 %) | −111.98 (−0.05 %) | −112.03 (0.00 %) | −112.03 (0.00 %) |
| σzz inside the upright, MPa | 115.99 (−0.02 %) | 115.99 (−0.02 %) | 116.00 (−0.01 %) | 116.00 (−0.01 %) |

At each size the block mesh's deflection is nearer the reference than the tetrahedra's, with a fifth to a sixth of their elements and three fifths of their nodes. At 1.5 mm its 39,074 hexahedra count as about 191,000 10-node elements for PaStiX (ADR-292), over its limit, and were not run.

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-52 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-52 L-bracket in blocks against tetrahedra

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 5 mm | 2.5 mm |
| Nodes | 6219 | 39759 |
| Elements | 1024 | 7936 |
| The held top carries the load; reference 1000 N | 1000 N (0.00 %) | 1000 N (0.00 %) |
| Deflection of the end of the base (mean over the end face); reference -1.8922 mm | -1.8847 mm (-0.40 %) | -1.8905 mm (-0.09 %) |
| Bending stress σzz on the outside of the upright, 30 to 70 mm up; reference -112.03 MPa | -112.06 MPa (+0.03 %) | -112.03 MPa (0.00 %) |
| Bending stress σzz on the inside of the upright, 30 to 70 mm up; reference 116.01 MPa | 115.99 MPa (-0.02 %) | 116 MPa (-0.01 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+63bff11-dirty, deckFormat 6, calculix 2.21, gmsh 4.15.2, occt 7.8.1
