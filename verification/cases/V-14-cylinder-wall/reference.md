# V-14 Cylinder wall conduction: reference values

## Model

A quarter of a tube along z between the planes x = 0 and y = 0: inner radius a = 40 mm, outer radius b = 60 mm, length L = 20 mm (V-18's geometry). The bore is held at 100 °C (373.15 K) and the outside at 68 °F (293.15 K) (fixed temperatures); the cut and end faces carry no thermal load, so they are insulated, as the full tube is there by symmetry. k = 26 BTU/(h·ft·°F) = 44.9991 W/(m·K). The setup uses °C, °F, K and BTU units on purpose (docs/VERIFICATION.md).

## Closed form

Steady radial conduction between two fixed temperatures (Incropera and DeWitt, *Fundamentals of Heat and Mass Transfer*, section 3.3.1):

- T(r) = Ta − (Ta − Tb) ln(r/a) / ln(b/a);
- heat flow through the quarter Q = (π/2) k L (Ta − Tb) / ln(b/a) = 278.92678 W (951.73768 BTU/h);
- radial heat flux q(r) = Q / ((π/2) r L).

| r | T | q |
| --- | --- | --- |
| 45 mm | 349.910903 K | 197,300.34 W/m² |
| 50 mm | 55.972823 °C | 177,570.30 W/m² (56,289.49 BTU/(h·ft²)) |
| 55 mm | 98.90189 °F | 161,427.55 W/m² |

## Where the results are read

On the cut y = 0 the radial direction is x; the temperatures and the flux are read on that face's edge z = 0 at x = 45, 50 and 55 mm, where both tiers put nodes. The heat flows are those of the two fixed-temperature loads.

## Tolerances

Temperatures 0.1 percent on both tiers, the radial heat flux 2 percent coarse and 1 percent full (extrapolated from the integration points), the heat flows 0.5 percent coarse and 0.2 percent full.

Measured while the case was written (2026-10-16, CalculiX 2.21, Gmsh 4.15.2, OpenCASCADE 7.8.1). Coarse (5 mm): temperatures within 0.005 %, heat flux −0.03 %, heat flows below 0.01 %. Full (2.5 mm): temperatures below 0.005 %, heat flux +0.02 %, heat flows below 0.01 %.

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-14 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-14 Cylinder wall conduction

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 5 mm | 2.5 mm |
| Nodes | 2752 | 16345 |
| Elements | 1464 | 10127 |
| A quarter of the way through, r = 45 mm; reference 349.91 K | 349.92 K (+0.004 K) | 349.91 K (0.000 K) |
| Halfway through, r = 50 mm; reference 55.973 °C | 55.97 °C (-0.003 °C) | 55.972 °C (-0.001 °C) |
| Three quarters of the way through, r = 55 mm; reference 98.902 °F | 98.902 °F (0.000 °F) | 98.902 °F (0.000 °F) |
| Radial heat flux halfway through, Q / ((π/2) r L); reference 56289 BTU/(h·ft²) | 56271 BTU/(h·ft²) (-0.03 %) | 56284 BTU/(h·ft²) (-0.01 %) |
| Heat in through the bore, (π/2) k L ΔT / ln(b/a); reference 278.93 W | 278.93 W (0.00 %) | 278.93 W (0.00 %) |
| Heat out through the outside; reference -951.74 BTU/h | -951.74 BTU/h (0.00 %) | -951.74 BTU/h (0.00 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+18d4233, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1
