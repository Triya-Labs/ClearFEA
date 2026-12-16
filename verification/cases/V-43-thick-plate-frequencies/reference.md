# V-43 NAFEMS FV52, thick square plate bending modes: reference values

## The benchmark

NAFEMS benchmark FV52 (*The Standard NAFEMS Benchmarks*, NAFEMS publication TNSB, revision 3, 1990, test FV52), stated here in the project's own words. A square plate 10 m across and 1 m thick, of a steel with E = 200 GPa, ν = 0.3 and ρ = 8000 kg/m³, is simply supported along its four edges: its edges cannot move out of its plane, and nothing holds it in its plane. Its first ten natural frequencies are sought. The first three are the plate moving in its own plane as a rigid body (0 Hz); the benchmark gives modes 4 to 10 as 45.897, 109.44, 109.44, 167.89, 193.59, 206.19 and 206.19 Hz.

**Where those values come from.** They are two families of a plate theory, listed together by frequency:

- Modes 4 to 7 bend the plate. They are thick plate theory's (Mindlin's, with rotary inertia and shear, shear factor π²/12) for a simple support that holds each edge's deflection and its rotation about the edge's normal, with m and n half-waves along x and y: (1, 1), (1, 2) and (2, 1), (2, 2). `fv52_bending` in `harness/tests/test_convergence.py` solves the theory's two equations and gives 45.895, 109.444 and 167.886 Hz, the benchmark's values to within 0.005 percent; `make test` checks the case's references against it.
- Modes 8 to 10 do not bend the plate: they are its first modes in its own plane, which the support does not touch, so they are those of a free square plate in plane stress. A Ritz sum of polynomials (`fv52_in_plane`, the same test file) gives 193.584 and 206.182 Hz (twice), the benchmark's values to within 0.004 percent. They are V-44's.

In plate theory the two families do not interact. The same theory puts the next bending pair, (1, 3) and (3, 1), at 204.51 Hz, below the benchmark's modes 9 and 10; the benchmark's list leaves it out. This case shows it as its modes 5 and 6 and does not check them.

## Model

ClearFEA meshes solids, and a solid's side face carries both families' motion at once. The theory's support holds an edge's deflection and its rotation about the edge's normal, which in a solid are the side face's mean displacement across the plate and its displacement along the edge running in opposite directions above and below the mid-plane; it leaves free the edge's movement in the plate's plane (that displacement the same above and below) and the plate's thickening. No support on the face holds the one part and frees the other. The plate's symmetry about its mid-plane separates them: every mode of the plate either bends it (the displacements along the plane are opposite above and below the mid-plane, so no point of the mid-plane moves along it) or stretches it (the displacement across the plane is opposite above and below, so the mid-plane stays flat). Each family is then solved on the half of the plate above its mid-plane, z = 0 to 0.5 m, written by `geometry.py` in metres (the only case files in metres, with V-44's), with plain supports:

- this case, the bending family: the mid-plane holds ux = uy = 0 and leaves uz free; the side faces x = 0 and x = 10 m hold uy = uz = 0, and the side faces y = 0 and y = 10 m hold ux = uz = 0, each leaving the displacement across itself free. That is the theory's simple support for bending, in a solid: no deflection, no rotation about the edge's normal, the edge free to turn about itself;
- V-44, the in-plane family: the mid-plane holds uz = 0, and nothing else is held.

The displacements are prescribed displacements at zero, entered in mm. Natural frequencies are sought with the SPOOLES solver, six of them here.

**Two other ways of holding the plate, measured and not taken.** When this case was built both were run on the whole plate, 1 m thick, on the meshes of the table (1, 0.5, 0.25 and 0.2 m):

- uz = 0 along the four edges of the lower face, as some solvers' benchmark sets state the support for solid elements. A support along a line in a solid holds less and less as the mesh is refined, since the solid around the line gives way more each time: mode 4 fell from 43.965 to 42.798 Hz (-4.2 to -6.8 percent) and mode 7 to -10.2 percent, still falling. It has no converged answer.
- uz = 0 on the four side faces, whole. It converges, but to a softer plate, since the side faces are free to warp: modes 4 to 7 at 44.18, 107.33, 107.33 and 163.14 Hz (-3.74, -1.93, -1.93 and -2.83 percent), with the bending pair (1, 3) at 203.3 and 203.7 Hz in the place of the benchmark's modes 9 and 10 and the in-plane mode 8 at 193.65 Hz (+0.03 percent).

## Reference

The case's modes 1 to 4 are the benchmark's modes 4 to 7: 45.897, 109.44, 109.44 and 167.89 Hz, as the benchmark gives them, which are the plate theory's values above.

A solid is not a thick plate: the theory assumes the plate's normals stay straight and its thickness does not change. The exact three-dimensional solution of a plate of this proportion held this way (Srinivas, Rao and Rao, 1970) lies a few tenths of a percent above the theory for these modes, more for the higher ones, and the table settles there: +0.16, +0.38, +0.38 and +0.56 percent.

## Tolerances

- Each mode: 1 percent on both tiers, SPEC 19.1's target for FV52. The coarse tier's mesh (0.5 m) is mesh 2 of the table, +0.20 to +0.71 percent; the full tier's (0.25 m) mesh 3, +0.17 to +0.57 percent. Of each, 0.16 to 0.56 percent is the solid's own difference from the plate theory (Reference), so at least 0.44 percent of the 1 percent is left for the mesh; the coarse tier's mode 4 (the benchmark's mode 7) leaves 0.29 percent of it unused.

## Convergence

Quadratic tetrahedra (C3D10), the platform's deck generator and CalculiX's SPOOLES eigenvalue solver; each mesh is a full run through the platform, written by `python -m harness.convergence V-43` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-43 NAFEMS FV52, thick square plate bending modes

|  | Mesh 1 | Mesh 2 | Mesh 3 | Mesh 4 |
| --- | --- | --- | --- | --- |
| Sizes | 1 m | 0.5 m | 0.25 m | 0.15 m |
| Nodes | 1833 | 6626 | 32615 | 125643 |
| Elements | 861 | 3271 | 18374 | 77399 |
| Mode 1, benchmark's mode 4 (NAFEMS 45.897 Hz); reference 45.897 Hz | 46.035 Hz (+0.30 %) | 45.989 Hz (+0.20 %) | 45.973 Hz (+0.17 %) | 45.972 Hz (+0.16 %) |
| Mode 2, benchmark's mode 5 (NAFEMS 109.44 Hz); reference 109.44 Hz | 110.23 Hz (+0.72 %) | 109.96 Hz (+0.48 %) | 109.87 Hz (+0.39 %) | 109.86 Hz (+0.38 %) |
| Mode 3, benchmark's mode 6 (NAFEMS 109.44 Hz); reference 109.44 Hz | 110.24 Hz (+0.73 %) | 109.96 Hz (+0.48 %) | 109.87 Hz (+0.39 %) | 109.86 Hz (+0.38 %) |
| Mode 4, benchmark's mode 7 (NAFEMS 167.89 Hz); reference 167.89 Hz | 169.76 Hz (+1.11 %) | 169.08 Hz (+0.71 %) | 168.84 Hz (+0.57 %) | 168.82 Hz (+0.56 %) |
| Other rows of the case | pass | pass | pass | pass |

Versions: clearfea 0.0.0+061a108-dirty, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1

Every mode falls toward the solid's own answer as the mesh is refined, by less each time; meshes 3 and 4 differ by under 0.02 percent.

## Sources

- NAFEMS, *The Standard NAFEMS Benchmarks*, publication TNSB, revision 3, October 1990, test FV52. The source of the problem and of the frequencies; not reproduced here.
- Abaqus Benchmarks Guide (2016), section 4.4.10, "FV52: Simply supported 'solid' square plate", which states the same plate with its edges held in z along the lower face and lists its own results for solid elements; a copy is at https://ceae-server.colorado.edu/v2016/books/bmk/ch04s04anf25.html.
- R. D. Mindlin, "Influence of rotatory inertia and shear on flexural motions of isotropic, elastic plates", *Journal of Applied Mechanics* 18 (1951), 31 to 38: the thick plate theory whose values the benchmark's bending modes are.
- S. Srinivas, C. V. Joga Rao and A. K. Rao, "An exact analysis for vibration of simply-supported homogeneous and laminated thick rectangular plates", *Journal of Sound and Vibration* 12 (1970), 187 to 199: the three-dimensional solution with the support used here.
