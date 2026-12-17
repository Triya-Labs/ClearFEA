# V-36 Patch test on swept hexahedra: reference values

## Model

A straight prism along z, 60 mm long, on an irregular pentagon with corners (0, 0), (40, 0), (50, 25), (20, 45) and (0, 30) mm; its area is A = 1675 mm² (by the shoelace formula). The bottom z = 0 and the two sides on the planes x = 0 and y = 0 carry frictionless supports (no motion along their normals), which hold the prism without restraining its Poisson contraction. A force F = 16.75 kN along +z, entered as 3.7655498 kip, acts on the top z = 60 mm. E = 200,000 MPa, ν = 0.3.

The mesh's method is automatic (SPEC 4.1, M20.8a). The prism sweeps one-to-one along z (SPEC 4.10), from quads that the engine's full-quad recombination makes on the pentagon. No two sides of the pentagon are parallel and only one corner is square, so those quads are distorted (smallest corner scaled Jacobian about 0.7 on the coarse tier); their edges are straight. This is SPEC 19.5's "patch test on hexahedra".

## Closed form

The force spreads over the top as a uniform traction F / A, and the exact solution is a uniform uniaxial stress (Timoshenko and Goodier, section 1; it meets every boundary condition: the slanted sides' normals have no z part, so σz puts no traction on them, and the frictionless planes see no shear):

- σz = F / A = 16,750 N / 1675 mm² = 10 MPa (1450.3774 psi) everywhere; every other stress component 0, so von Mises is 10 MPa.
- u = (−ν σz x / E, −ν σz y / E, σz z / E): the top moves up by 10 × 60 / 200,000 = 0.003 mm; the edge through (50, 25) moves in x by −0.3 × 10 × 50 / 200,000 = −0.00075 mm, the edge through (20, 45) in y by −0.000675 mm.
- The supports carry −16.75 kN along z.

A 20-node hexahedron with straight edges represents a linear displacement exactly whatever its shape, so the finite element solution is the exact one: the patch test (Irons and Razzaque; MacNeal and Harder's standard tests). A wrong node order, a wrong face number for the force, a wrong Jacobian or a wrong reduced-integration rule breaks it.

## Where the results are read

The stresses on the slanted side, on the plane x = 0 and on the bottom, and at every mesh node inside the prism (M3.4: interior nodes included); the top's z displacement; the x and y displacements along the vertical edges through (50, 25) and (20, 45), where x and y are those corners'.

## Tolerances

0.01 percent on every check, on both tiers: the solution is exact, and what remains is the solver's round-off and the result files' single precision. A larger error means a fault, not a mesh too coarse.

## Measured

Full tier (5 mm, 1,020 hexahedra, 5,006 nodes) and coarse tier (222 hexahedra), 2026-12-12:
axial stress 9.9996 MPa at every node (−0.004 %, the stored values' own rounding), every
displacement and the reaction exact to the digits shown.

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-36 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-36 Patch test on swept hexahedra

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 10 mm | 5 mm |
| Nodes | 1232 | 5006 |
| Elements | 222 | 1020 |
| Axial stress on the slanted side, F / A; reference 10 MPa | 9.9996 MPa (0.00 %) | 9.9996 MPa (0.00 %) |
| Axial stress on a symmetry plane; reference 1450.4 psi | 1450.3 psi (0.00 %) | 1450.3 psi (0.00 %) |
| Axial stress at every node inside the prism; reference 10 MPa | 9.9996 MPa (0.00 %) | 9.9996 MPa (0.00 %) |
| von Mises stress on the bottom; reference 10 MPa | 9.9996 MPa (0.00 %) | 9.9996 MPa (0.00 %) |
| Top moves up by σ L / E; reference 0.003 mm | 0.003 mm (0.00 %) | 0.003 mm (0.00 %) |
| Corner edge at (50, 25) moves in by ν σ x / E; reference -0.00075 mm | -0.00075 mm (0.00 %) | -0.00075 mm (0.00 %) |
| Corner edge at (20, 45) moves in by ν σ y / E; reference -0.000675 mm | -0.000675 mm (0.00 %) | -0.000675 mm (0.00 %) |
| Bottom carries the pull; reference -16.75 kN | -16.75 kN (0.00 %) | -16.75 kN (0.00 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+18d4233, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1
