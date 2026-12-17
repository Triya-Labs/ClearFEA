# V-45 NAFEMS LE11, cylinder, taper and sphere under a temperature field: reference values

## Model

NAFEMS benchmark LE11 (*The Standard NAFEMS Benchmarks*, NAFEMS publication TNSB, revision 3, 1990, test LE11), stated here in the project's own words. A thick hollow solid of revolution about the z axis, a cylinder above a taper above part of a sphere, is loaded by temperature alone: the field T = r + z, in °C with r and z in metres, where r is the distance from the axis. The material has E = 210 GPa, ν = 0.3 and an expansion coefficient α = 2.3e-4 per °C, with no strain at 0 °C. The bottom face z = 0 is held against axial movement, as is the top face. The quantity sought is the axial stress σzz at point A, the inner corner of the bottom, r = 1 m, z = 0.

The model, written by `geometry.py` in millimetres, is the quarter x ≥ 0, y ≥ 0 of the solid: its section in the plane y = 0 turned a quarter turn about the z axis. The section runs, in metres: along the bottom z = 0 from r = 1.0 (A) to r = 1.4; up the outer sphere of radius 1.4 about the origin to z = 0.7; straight up the taper to r = 1.0 at z = 1.39; up the outer cylinder r = 1.0 to the top, z = 1.79; along the top to r = 0.7071; down the inner cylinder r = 0.7071 to where it meets the inner sphere of radius 1.0 about the origin; and down that sphere to A.

- Faces y = 0 and x = 0 (the quarter's cut planes): frictionless support, the solid's symmetry.
- Bottom face z = 0: frictionless support, uz = 0, as the benchmark holds it (it is also the symmetry plane of a solid mirrored below it).
- Top face z = 1.79 m: frictionless support, uz = 0.
- The temperature field by formula (M21.14, ADR-293): `32 + 1.8 * (sqrt(x^2 + y^2) + z) / 1000` in °F with x, y and z in millimetres, which is T = r + z in °C with r and z in metres. Entering it in other units than the benchmark's checks the conversions at both ends: the formula's lengths from the mesh's metres to millimetres, its value from °F to kelvin. The stress-free temperature is 273.15 K, 0 °C.

The levels of the section are those of the benchmark's usual statements: the sphere's top at z = 0.7, the taper's at 1.39, the top at 1.79, and the inner cylinder's radius 0.7071, which is 1 / √2 to four figures. Some models in the literature put the inner cylinder at r = 1 / √2 exactly and take the levels from that, a few millimetres apart (one, below, has its levels 7 mm higher); that moves the stress at A by about 0.35 percent (solved closely, -106.04 MPa with those levels against -105.66 MPa with these; Reference).

## Reference

The benchmark's target is σzz = -105 MPa at A, from a reference solution on a fine mesh: the NAFEMS document gives -105 MPa, and the published benchmark sets of other solvers quote the same target next to their own results (Sources). There is no closed form; the field T = r + z is not one a steady heat solve gives (its Laplacian is 1 / r, not zero), which is why the case needs a temperature field by formula and could not be entered before M21.14 (ADR-276 item 7).

The target is given to three figures, and this model solved closely lies 0.6 percent past it, at about -105.66 MPa: the same section as an axisymmetric model in CalculiX, written without the platform's deck generator, gives -105.667 MPa with 8-node quadrilaterals and -105.655 MPa with 6-node triangles (0.5 mm at A), and a three-dimensional model of 10-node tetrahedra refined along the inner edge of the bottom gives -105.249, -105.474, -105.577 and -105.633 MPa at 20, 10, 5 and 2.5 mm there, still rising. ESRD's p-version results for LE11 are -105.4 MPa (Sources). The check keeps the published target, with SPEC 19.1's tolerance.

The check reads σzz at the mesh's node at A, (1000, 0, 0) mm, on the bottom face. Two more checks read the temperature the solver took, the formula's value at the node, at A (1 °C) and at the top's inner corner, (707.1, 0, 1790) mm, r + z = 2.4971 °C: they hold the formula's conversions and the deck's node-by-node temperatures, which are exact at the nodes whatever the mesh.

## Tolerances

- σzz at A: 3 percent on the coarse tier, SPEC 19.1's tolerance for LE11, and 1 percent on the full tier. The coarse tier's mesh (100 mm) is mesh 2 of the table, -1.68 percent; the full tier's (50 mm) is mesh 3, -0.48 percent. Against the model's own -105.66 MPa (Reference) they are -2.3 and -1.1 percent.
- The temperatures: 1e-5 of the absolute temperature, about 0.003 K, the six significant digits of the result file. A unit or factor wrong anywhere in the formula's path (millimetres read as metres, °F as °C, the 1.8 left out) misses by kelvins.

## Convergence

Quadratic tetrahedra (C3D10), the platform's deck generator and CalculiX's PaStiX solver; each mesh is a full run through the platform, written by `python -m harness.convergence V-45` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-45 NAFEMS LE11, cylinder, taper and sphere under a temperature field

|  | Mesh 1 | Mesh 2 | Mesh 3 | Mesh 4 |
| --- | --- | --- | --- | --- |
| Sizes | 200 mm | 100 mm | 50 mm | 35 mm |
| Nodes | 1878 | 10221 | 64887 | 173540 |
| Elements | 942 | 5976 | 42755 | 118892 |
| Axial stress σzz at point A, the inner corner of the bottom (NAFEMS target -105 MPa); reference -105 MPa | -100.08 MPa (-4.68 %) | -103.23 MPa (-1.68 %) | -104.49 MPa (-0.48 %) | -104.88 MPa (-0.11 %) |
| Temperature at point A, r + z = 1 °C; reference 1 °C | 0.99999 °C (0.000 °C) | 0.99999 °C (0.000 °C) | 0.99999 °C (0.000 °C) | 0.99999 °C (0.000 °C) |
| Temperature at the top's inner corner, r + z = 2.4971 °C; reference 2.4971 °C | 2.497 °C (0.000 °C) | 2.497 °C (0.000 °C) | 2.497 °C (0.000 °C) | 2.497 °C (0.000 °C) |
| Other rows of the case | pass | pass | pass | pass |

Versions: clearfea 0.0.0+887afc7-dirty, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1

The stress at A rises toward the model's own -105.66 MPa (Reference) as the mesh is refined, at about first order in the size: -5.3, -2.3, -1.1 and -0.7 percent from it. On the way it crosses the target, so the -4.7, -1.7, -0.5 and, at 35 mm, -0.1 percent from -105 MPa are points of that approach, not its end: finer meshes read about 0.6 percent past the target. A is a corner where the inner sphere meets the held bottom, so the stress there is read at a single node, and a coarse mesh's few elements across the wall (four at 100 mm) smooth it. A fifth mesh of 25 mm was refused by the platform's limit for PaStiX on a 17 GB machine (about 322,000 elements, against 148,000), so the table stops at 35 mm. OptiStruct's published 10-node tetrahedral results are -92 and -99 MPa on its meshes, and Abaqus's 20-node hexahedral ones approach it from above as these do (Sources).

## Sources

- NAFEMS, *The Standard NAFEMS Benchmarks*, publication TNSB, revision 3, October 1990, test LE11. The source of the problem and of the target; not reproduced here.
- Abaqus Benchmarks Guide (2016), section 4.2.11, "LE11: Solid cylinder/taper/sphere—temperature loading", which states the same problem and the target -105 MPa next to its own results (-96.7 MPa on a coarse and -103.3 MPa on a fine 20-node mesh); a copy is at https://ceae-server.colorado.edu/v2016/books/bmk/ch04s02anf11.html.
- Altair OptiStruct verification problem OS-V: 0070, "NAFEMS Test Problem LE11 Solid Cylinder/Taper/Sphere-Temperature", with the target and 10-node tetrahedral results, https://help.altair.com/hwsolvers/os/topics/solvers/os/nafems_test_problem_le11_r.htm.
- FEATool Multiphysics, "NAFEMS LE11: thermal stress in a cylinder/taper/sphere", the section's levels as above and the target, https://featool.com/doc/Structural_Mechanics_07_temperature_loading1.
- ESRD, *Benchmarks Guide: Standard NAFEMS Benchmarks, Linear Elastic Tests* (2018), LE11: StressCheck's p-version results at A, -105.2 to -105.5 MPa on four meshes, -105.4 MPa on the dense ones, https://www.esrd.com/wp-content/uploads/dlm_uploads/Benchmarks-Guide-Standard-NAFEMS-Benchmarks-Linear-Elastic-Tests.pdf.
- FeenoX, mechanical examples, "NAFEMS LE11", a model with the inner cylinder at 1 / √2 and its levels taken from that, -105.04 MPa at A, https://www.seamplex.com/feenox/examples/mechanical.html.
