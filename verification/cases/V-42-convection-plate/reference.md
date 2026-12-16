# V-42 NAFEMS T4, plate cooled by convection: reference values

## Model

NAFEMS benchmark T4 (*The Standard NAFEMS Benchmarks*, NAFEMS publication TNSB, revision 3, 1990, test T4), stated here in the project's own words. Steady heat conduction in the plane of a rectangle 0.6 m wide (x) and 1.0 m high (y), with no heat made inside it:

- the bottom edge, y = 0, is held at 100 °C;
- the left edge, x = 0, is insulated;
- the right edge, x = 0.6 m, and the top edge, y = 1.0 m, lose heat by convection to surroundings at 0 °C, with a film coefficient of 750 W/(m²·K);
- the conductivity is 52 W/(m·K).

ClearFEA meshes solids, so the rectangle is a block 100 mm deep along z, written by `geometry.py` in millimetres. Its two faces across the depth carry no condition, which in a thermal analysis means insulated, so the heat flows in the plane and the depth does not matter. The right face is split at y = 0.2 m so that point E is an edge of the model (see Reference); both of its parts carry the convection. The held temperature is entered as 212 °F, the film coefficient in W/(m²·°C) and the conductivity in W/(m·°C), to exercise the unit conversions; the material's elastic values are placeholders that a thermal run does not read.

## Reference

The benchmark's target is 18.3 °C at point E, (0.6, 0.2) m, on the cooled right edge. The NAFEMS document gives three figures.

The problem has a series solution by separation of variables, which gives the target to more figures. With a = 0.6 m, b = 1.0 m, k the conductivity and h the film coefficient:

T(x, y) = Σ cₙ cos(λₙ x) Yₙ(y) / Yₙ(0), with Yₙ(y) = cosh λₙ(b − y) + (h / (k λₙ)) sinh λₙ(b − y),

where λₙ is the n-th positive root of λ tan(λ a) = h / k (each cos(λₙ x) has no slope at x = 0 and loses heat at the film's rate at x = a; each Yₙ loses heat at that rate at y = b), and cₙ = 100 °C × (sin(λₙ a) / λₙ) / (a / 2 + sin(2 λₙ a) / (4 λₙ)) makes the sum 100 °C along y = 0. Sixty terms give T(E) = 18.2538 °C; the case's reference is that value, and `harness/tests/test_convergence.py` (`t4_series`) computes it again on every `make test` and checks that it rounds to the published 18.3 °C. The published benchmark sets of commercial solvers quote the same 18.3 °C (Sources).

The check reads the temperature on the line through E across the depth, x = 0.6 m, y = 0.2 m, z = 0 to 100 mm, which is the edge where the right face is split.

## Tolerances

- Temperature at E: 0.0002 of the absolute temperature on the coarse tier and 0.0001 on the full tier. The harness compares temperatures in kelvin (291.40 K at E), so these are 0.058 °C and 0.029 °C. The coarse tier's mesh (50 mm) is mesh 3 of the table, +0.010 °C; the full tier's (25 mm) is mesh 4, +0.001 °C. Both are well inside the published target's own three figures (±0.05 °C).

## Convergence

Quadratic tetrahedra (DC3D10), the platform's deck generator and CalculiX; each mesh is a full run through the platform, written by `python -m harness.convergence V-42` (`docs/VERIFICATION.md`, "Convergence tables"). A temperature's difference is shown in degrees, not as a share of kelvins.

#### V-42 NAFEMS T4, plate cooled by convection

|  | Mesh 1 | Mesh 2 | Mesh 3 | Mesh 4 |
| --- | --- | --- | --- | --- |
| Sizes | 200 mm | 100 mm | 50 mm | 25 mm |
| Nodes | 403 | 1206 | 5190 | 30788 |
| Elements | 178 | 567 | 2776 | 18716 |
| Temperature at point E, (0.6, 0.2) m (NAFEMS target 18.3 °C); reference 18.254 °C | 19.607 °C (+1.354 °C) | 18.336 °C (+0.082 °C) | 18.264 °C (+0.010 °C) | 18.255 °C (+0.001 °C) |
| Other rows of the case | pass | pass | pass | pass |

Versions: clearfea 0.0.0+061a108-dirty, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1

The temperature at E falls toward the series value with each refinement, the difference shrinking by a factor of eight to ten for each halving of the size from mesh 2 on, as quadratic elements should.

## Sources

- NAFEMS, *The Standard NAFEMS Benchmarks*, publication TNSB, revision 3, October 1990, test T4. The source of the problem and of the target; not reproduced here.
- Abaqus Benchmarks Guide (2016), section 4.3.4, "T4: Two-dimensional heat transfer with convection", which states the same problem and the target 18.3 °C next to its own results; a copy is at https://ceae-server.colorado.edu/v2016/books/bmk/ch04s03anf15.html.
- The series above is derived on this page by separation of variables; `t4_series` in `harness/tests/test_convergence.py` computes it.
