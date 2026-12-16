# V-41 NAFEMS T1, membrane with a hot spot: reference values

## Model

NAFEMS benchmark T1 (*The Standard NAFEMS Benchmarks*, NAFEMS publication TNSB, revision 3, 1990, test T1), stated here in the project's own words. A square membrane 20 mm across, in plane stress, with E = 100 GPa and ν = 0.3, has a round hot spot of radius 1 mm at its centre. Inside the spot the material has a free thermal strain ε* = 1e-3 in every direction of its plane; outside it, none. The membrane's edges are free. The quarter x ≥ 0, y ≥ 0 is modelled, on the symmetry planes x = 0 and y = 0. The quantity sought is the hoop stress σyy at point D, (1, 0) mm: on the x axis, just outside the spot's edge.

The model, written by `geometry.py` in millimetres, is a slab 1 mm thick of two bodies: the spot, a quarter cylinder of radius 1 mm (body 1), and the rest of the quarter plate (body 2), which touch over the spot's curved face. The import finds that face and bonds the two bodies there. Two bodies, rather than one, give each side of the spot's edge nodes of its own: the hoop stress jumps across the edge (inside the spot it is about -50 MPa, outside about +50 MPa), and a single body's nodes on the edge would average the two sides.

- Faces x = 0 of both bodies: frictionless support, ux = 0.
- Faces y = 0 of both bodies: frictionless support, uy = 0.
- The four faces z = 0 and z = 1 mm: frictionless support, uz = 0 (plane strain, below).
- A uniform temperature rise of 100 K, entered as 180 °F, which expands only the spot: its material has the expansion coefficient below, the plate's has none.

**Plane strain in place of plane stress.** A thin slab with free faces is in plane stress only away from its edges; at the edge of the hot spot, where the expansion stops abruptly, the slab's own thickness sets a boundary layer whose stresses differ from the membrane's, and point D lies on that edge, whatever the slab's thickness. A slab held on both faces in z is in plane strain everywhere, exactly, so the case solves the plane strain problem that has the same in-plane stresses as the benchmark's plane stress one. That needs E' = E (1 + 2ν) / (1 + ν)², ν' = ν / (1 + ν) and a free strain ε*' = ε* (1 + ν) / (1 + 2ν): with these, plane strain's in-plane stress-strain law, εzz = 0 included, is plane stress's with E, ν and ε*. So both bodies have E' = 94.674556 GPa (entered in MPa for the spot and in GPa for the plate) and ν' = 0.230769, and the spot has α' = 8.125e-6 /K, so that α' × 100 K = 8.125e-4 = ε*'. `harness/tests/test_convergence.py` checks the conversion on every `make test`.

## Reference

The benchmark's target is σyy = 50 MPa at D, the value for a hot spot in an unbounded membrane: outside the spot the stresses are σrr = -σθθ = -(E ε* / 2) a² / r² (a the spot's radius), so σθθ = E ε* / 2 = 50 MPa just outside the edge, whatever the elastic constants of a material shared by spot and membrane. The NAFEMS document gives 50.0 MPa; the published benchmark sets of commercial solvers quote the same target (Sources).

The membrane of the benchmark is finite, 20 mm across, and its edges are free. With one material throughout, its field is the unbounded one plus that of the plain square, with no hot spot, loaded on its edges by minus the tractions that the unbounded solution has there. Outside the spot that solution is σxx = A (y² - x²) / r⁴, σyy = A (x² - y²) / r⁴ and σxy = -2 A x y / r⁴, with A = E ε* a² / 2, so an edge carries shear as well as a normal stress, and both count. The second field is smooth. `harness/tests/test_convergence.py` (`t1_edge_correction`) solves it in plane stress on the quarter square, on its symmetry planes, with 20 × 20 nine-node quadrilaterals on every `make test`: it adds 0.446 MPa to σyy at D (0.4460 MPa with 80 × 80 of them), so the finite plate's value at D is 50.446 MPa, 0.89 percent above the benchmark's target. The case's reference is that value; the check's name keeps the published target.

The check reads σyy on the line through D across the slab, x = 1 mm, y = 0, z = 0 to 1 mm, on the plate's face y = 0: the plate's own nodes on the spot's edge.

## Tolerances

- σyy at D: 2 percent on the coarse tier and 1 percent on the full tier. The coarse tier's mesh (1 mm, 0.1 mm in a sphere of radius 2 mm about the spot's centre) is mesh 2 of the table, -0.18 percent; the full tier's (0.5 mm, 0.05 mm) is mesh 4, -0.32 percent. A stress read on a jump in the free strain converges more slowly than one in a smooth field, and these meshes have not settled on it (below).

## Convergence

Quadratic tetrahedra (C3D10), the platform's deck generator and CalculiX's SPOOLES solver; each mesh is a full run through the platform, written by `python -m harness.convergence V-41` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-41 NAFEMS T1, membrane with a hot spot

|  | Mesh 1 | Mesh 2 | Mesh 3 | Mesh 4 |
| --- | --- | --- | --- | --- |
| Sizes | 1 mm, around-spot 0.2 mm | 1 mm, around-spot 0.1 mm | 0.7 mm, around-spot 0.07 mm | 0.5 mm, around-spot 0.05 mm |
| Nodes | 7806 | 31952 | 81078 | 195403 |
| Elements | 4287 | 20326 | 54078 | 135046 |
| Hoop stress σyy at point D, just outside the hot spot (NAFEMS target 50 MPa); reference 50.446 MPa | 50.487 MPa (+0.08 %) | 50.354 MPa (-0.18 %) | 50.259 MPa (-0.37 %) | 50.287 MPa (-0.32 %) |
| Other rows of the case | pass | pass | pass | pass |

Versions: clearfea 0.0.0+061a108-dirty, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1

The stress is above the finite plate's value on the coarsest mesh and below it from mesh 2 on. The two finest meshes read 50.26 and 50.29 MPa, 0.37 and 0.32 percent below the 50.446 MPa of the finite plate, and the table does not show them closing on it: they differ from each other by 0.06 percent, about how far the placement of an unstructured mesh's nodes moves a stress read on a jump at these sizes. Why the model reads 0.3 percent low there is not settled. Two places to look are the bond across the spot's edge (which side follows the other, and whether the two bodies' meshes match on that face) and the read itself, on the jump, where a point just off the edge would be in a smooth field. Both tiers are inside their tolerances, and SPEC 19.1 sets no target of its own for T1. The meshes are limited by the platform's own estimate of the element count, which refused a fifth mesh of 0.025 mm at the edge as about 15 million elements.

## Sources

- NAFEMS, *The Standard NAFEMS Benchmarks*, publication TNSB, revision 3, October 1990, test T1. The source of the problem and of the target; not reproduced here.
- Abaqus Benchmarks Guide (2016), section 4.3.1, "T1: Plane stress elements—membrane with hot-spot", which states the same problem and the target 50.0 MPa next to its own results; a copy is at https://ceae-server.colorado.edu/v2016/books/bmk/ch04s03anf12.html.
- The unbounded membrane's solution above is the classical one for a circular inclusion with a uniform free strain in a plate of the same material (for example Timoshenko and Goodier, *Theory of Elasticity*, the thermal stresses in a thin circular disc); the finite plate's correction is the test's solution named under Reference.
