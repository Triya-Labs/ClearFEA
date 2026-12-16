# V-40 NAFEMS LE1, elliptic membrane: reference values

## Model

NAFEMS benchmark LE1 (*The Standard NAFEMS Benchmarks*, NAFEMS publication TNSB, revision 3, 1990, test LE1), stated here in the project's own words. A thin membrane in plane stress fills the quarter x ≥ 0, y ≥ 0 between two ellipses: the hole (x/2)² + (y/1)² = 1, through points A (0, 1) and D (2, 0), and the outside (x/3.25)² + (y/2.75)² = 1, through points B (0, 2.75) and C (3.25, 0), in metres. It is 0.1 m thick. E = 210 GPa, ν = 0.3. The sides on x = 0 and y = 0 are planes of symmetry; the outside edge is pulled outward by a uniform 10 MPa. These are the dimensions of the benchmark LE10 (V-23) in plan.

ClearFEA meshes solids, so the membrane is a slab 100 mm thick, and the case models the half of it above its mid-plane, from z = 0 to 50 mm, written by `geometry.py` in millimetres:

- Face x = 0 (edge AB): frictionless support, ux = 0.
- Face y = 0 (edge CD): frictionless support, uy = 0.
- The mid-plane z = 0: frictionless support, uz = 0. This is the slab's own symmetry; the upper face z = 50 mm stays free, so the slab thins under the load as a membrane does.
- The outside face: a pressure of -100 bar (a negative pressure pulls outward), 10 MPa.

E is entered as 210 GPa and ν as 0.3.

Why a slab gives the membrane's answer: a slab whose two faces are free and that is loaded only on its edges, uniformly through its thickness, is in plane stress up to terms of the order of (thickness / length)², and its in-plane stresses then do not depend on the elastic constants (Michell's result for a plane body loaded on its boundary only, where the load on the boundary of each hole adds up to nothing, as on this free hole). Here the slab is 0.1 m thick against a hole 1 m across, and the table below shows the answer settling to the target within its three figures.

## Reference

The benchmark's target is the hoop stress σyy = 92.7 MPa at point D, (2, 0) m, where the hole meets the plane y = 0. The NAFEMS document gives three figures (about 0.05 percent); the same value is quoted in the published benchmark sets of commercial solvers (Sources).

The check reads σyy on the line through D across the thickness, x = 2 m, y = 0, z = 0 to 50 mm, which is an edge of the model.

## Tolerances

- σyy at D: 0.5 percent on both tiers. The coarse tier's mesh (100 mm, 25 mm on the hole) is mesh 3 of the table, -0.04 percent; the full tier's (50 mm, 10 mm on the hole) is mesh 4, -0.03 percent. Both are inside the target's own three figures; the rest of the half percent leaves room for a mesh that a later mesher places differently, and is below the 0.5 percent the project takes as an accepted engineering difference.

## Convergence

Quadratic tetrahedra (C3D10), the platform's deck generator and CalculiX's SPOOLES solver; each mesh is a full run through the platform, upload to report, written by `python -m harness.convergence V-40` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-40 NAFEMS LE1, elliptic membrane

|  | Mesh 1 | Mesh 2 | Mesh 3 | Mesh 4 |
| --- | --- | --- | --- | --- |
| Sizes | 200 mm, hole 100 mm | 100 mm, hole 50 mm | 100 mm, hole 25 mm | 50 mm, hole 10 mm |
| Nodes | 3629 | 13488 | 22753 | 141610 |
| Elements | 1730 | 6588 | 11199 | 80214 |
| Hoop stress σyy at point D (NAFEMS target 92.7 MPa); reference 92.7 MPa | 92.487 MPa (-0.23 %) | 92.593 MPa (-0.12 %) | 92.661 MPa (-0.04 %) | 92.676 MPa (-0.03 %) |
| Other rows of the case | pass | pass | pass | pass |

Versions: clearfea 0.0.0+061a108-dirty, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1

The stress rises toward the target with each refinement of the hole and settles inside the target's three figures from mesh 3 on.

## Sources

- NAFEMS, *The Standard NAFEMS Benchmarks*, publication TNSB, revision 3, October 1990, test LE1. The source of the problem and of the target; not reproduced here.
- Abaqus Benchmarks Guide (2016), section 4.2.1, "LE1: Plane stress elements—elliptic membrane", which states the same problem and the target 92.7 MPa next to its own results; a copy is at https://ceae-server.colorado.edu/v2016/books/bmk/ch04s02anf01.html.
