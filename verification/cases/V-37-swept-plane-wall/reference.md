# V-37 Plane wall conduction on swept hexahedra: reference values

## Model

V-13's model exactly: a flat wall 40 mm thick along x and 60 mm by 60 mm, the face x = 0 held at 300 °F and x = 40 mm at 20 °C, every other face insulated, k = 26 BTU/(h·ft·°F). The one difference is the mesh: its method is automatic (SPEC 4.1, M20.8a), and the wall is meshed by a one-to-one sweep (SPEC 4.10) as 20-node hexahedra. This is SPEC 19.5's "thermal slab ... on swept meshes".

## Closed form

The linear profile, the flux and the heat flows of V-13's reference.md: 148.888889 °C and 20 °C at the faces, 116.666667 °C, 84.444444 °C and 126 °F at x = 10, 20 and 30 mm, a flux of 144.997104 kW/m² (45,963.84 BTU/(h·ft²)) and 521.989575 W through each face.

## Tolerances

V-13's: 0.01 percent for every check on both tiers. A linear temperature is represented exactly by a 20-node hexahedron as by a tetrahedron, so what remains is the result files' precision, and a larger error would mean the hexahedral thermal deck (M20.5b) or the reader of its temperatures is wrong.

## Measured

Full tier (2.5 mm, 9,216 hexahedra), 2026-12-12: every temperature, flux and heat flow
within 0.005 %; the heat balance closes. The coarse tier (144 hexahedra) comes within the same tolerances.

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-37 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-37 Plane wall conduction, swept hexahedra

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 10 mm | 2.5 mm |
| Nodes | 861 | 41025 |
| Elements | 144 | 9216 |
| Hot face at 300 °F; reference 148.89 °C | 148.89 °C (0.000 °C) | 148.89 °C (0.000 °C) |
| Cold face at 20 °C; reference 20 °C | 20 °C (0.000 °C) | 20 °C (0.000 °C) |
| A quarter of the way through, Th − (Th − Tc) / 4; reference 116.67 °C | 116.67 °C (0.000 °C) | 116.67 °C (0.000 °C) |
| Halfway through, the mean of Th and Tc; reference 84.444 °C | 84.444 °C (0.000 °C) | 84.444 °C (0.000 °C) |
| Three quarters of the way through, Tc + (Th − Tc) / 4; reference 126 °F | 126 °F (0.000 °F) | 126 °F (0.000 °F) |
| Heat flux along x, k (Th − Tc) / L; reference 45964 BTU/(h·ft²) | 45962 BTU/(h·ft²) (0.00 %) | 45962 BTU/(h·ft²) (0.00 %) |
| Heat flux magnitude at the cold face; reference 145 kW/m² | 144.99 kW/m² (0.00 %) | 144.99 kW/m² (0.00 %) |
| Heat in through the hot face, q A; reference 521.99 W | 521.99 W (0.00 %) | 521.99 W (0.00 %) |
| Heat out through the cold face, − q A; reference -1781.1 BTU/h | -1781.1 BTU/h (0.00 %) | -1781.1 BTU/h (0.00 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+18d4233, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1
