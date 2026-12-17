# V-53 Plane wall, heat flow on a face: reference values

## Model

V-13's flat wall: L = 40 mm thick along x and 60 mm by 60 mm along y and z, from the origin. A heat flow of Q = 0.54 kW enters the face x = 0 (M21.9, ADR-312: a total heat, spread over its faces as a uniform heat flux, positive into the body), and the face x = L is held at Tc = 20 °C (a fixed temperature). The four side faces are named in a perfectly insulated item, which adds nothing to the solve: a face with no thermal load is insulated already (ADR-064). The conductivity is k = 45 W/(m·K), constant. The setup uses kW and °C, and the checks °C, °F, kW/m², W and BTU/h, on purpose (docs/VERIFICATION.md).

## Closed form

The face x = 0 has area A = 0.06 × 0.06 = 0.0036 m², so the heat flow enters as a uniform flux q = Q / A = 540 W / 0.0036 m² = 150 kW/m². With the side faces insulated, heat flows along x only, the problem is one-dimensional and the temperature is linear through the wall (as V-13: d²T/dx² = 0 with constant k and no heat generation). All the heat entering at x = 0 leaves at x = L, so the flux is q everywhere and the gradient is −q / k:

T(x) = Tc + q (L − x) / k.

q L / k = 150,000 × 0.04 / 45 = 133.333333 K, so

- x = 0 (the heated face): 153.333333 °C,
- x = 10 mm (L/4): 20 + 0.75 × 133.333333 = 120 °C,
- x = 20 mm (L/2): 86.666667 °C,
- x = L: 20 °C = 68 °F.

The heat flux along x is q = 150 kW/m². The heat flow into the heated face is Q = 540 W, the heat the setup gives, and the heat out through the cold face is −Q = −540 W = −1,842.556482 BTU/h (1 BTU/h = 1055.05585262 / 3600 W).

## Where the results are read

- The heated and cold faces: the mean temperature over each face.
- The profile: the mean temperature of the side face y = 0 along the lines x = 10 and 20 mm. Both mesh sizes divide the thickness, so the mesh has nodes on the face's edges exactly at those x (as V-13).
- The heat flux: the mean of its x component over the side face y = 0.
- The heat flows: each load's heat flow in the run's result, the heater's from the flux the solver applied over the face as it integrates it, the cold face's from the solution.

## Tolerances

0.01 percent for every check at both tiers, as V-13. A linear temperature is represented exactly by linear and quadratic tetrahedra, and the deck writes the heat flow as the flux Q divided by the face's area as CalculiX integrates it, which on a flat face is its area exactly, so what remains is the result files' five significant digits and float32 positions. A larger error would mean the heat flow's flux, its area or its sign is wrong. The harness also checks that the heat the run applies is the 540 W entered, and the run's own heat balance.

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-53 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-53 Plane wall, heat flow on a face

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 10 mm | 2.5 mm |
| Nodes | 1564 | 63020 |
| Elements | 823 | 42818 |
| Heated face, Tc + Q L / (k A); reference 153.33 °C | 153.33 °C (0.000 °C) | 153.33 °C (0.000 °C) |
| Cold face at 20 °C; reference 68 °F | 68 °F (0.000 °F) | 68 °F (0.000 °F) |
| A quarter of the way through; reference 120 °C | 120 °C (0.000 °C) | 120 °C (0.000 °C) |
| Halfway through; reference 86.667 °C | 86.667 °C (0.000 °C) | 86.667 °C (0.000 °C) |
| Heat flux along x, Q / A; reference 150 kW/m² | 150 kW/m² (0.00 %) | 150 kW/m² (0.00 %) |
| Heat in through the heated face, the heat flow as entered; reference 540 W | 540 W (0.00 %) | 540 W (0.00 %) |
| Heat out through the cold face, − Q; reference -1842.6 BTU/h | -1842.6 BTU/h (0.00 %) | -1842.6 BTU/h (0.00 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+367d84d-dirty, deckFormat 7, calculix 2.21, gmsh 4.15.2, occt 7.8.1
