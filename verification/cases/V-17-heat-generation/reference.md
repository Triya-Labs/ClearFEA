# V-17 Slab with internal heat generation: reference values

## Model

A flat slab 2L = 40 mm thick along x (L = 20 mm, the half-thickness) and 60 mm by 60 mm along y and z, from the origin (V-13's geometry). It produces heat uniformly inside, q‴ = 0.01 W/mm³ = 10⁷ W/m³ (an electric current, for example), and both faces x = 0 and x = 2L are held at T0 = 50 °C (one fixed temperature on the two faces). The conductivity is k = 15 W/(m·°C) (a stainless steel), constant. Every other face is insulated. The setup uses W/mm³, W/(m·°C) and °C, and the checks °C and °F, on purpose (docs/VERIFICATION.md).

## Closed form

With the side faces insulated, heat flows along x only: k d²T/dx² + q‴ = 0 with T(0) = T(2L) = T0, whose solution is the parabola

T(x) = T0 + q‴ x (2L − x) / (2k),

highest at the centre, T0 + q‴L²/(2k) (Incropera and DeWitt, *Fundamentals of Heat and Mass Transfer*, section 3.5, the plane wall with heat generation; derived here in full so nothing depends on a source's numbers). With q‴/(2k) = 333333.3 K/m²:

- x = 20 mm (centre): 50 + 333333.3 × 0.02 × 0.02 = 183.333333 °C,
- x = 10 mm and 30 mm: 50 + 333333.3 × 0.01 × 0.03 = 150 °C = 302 °F,
- the faces: 50 °C = 122 °F.

## Where the results are read

The mean temperature of the side face y = 0 along the lines x = 10, 20 and 30 mm (both mesh sizes divide the thickness, so the mesh has nodes on the face's edges there), and over the face x = 0.

## Tolerances

0.01 percent of the absolute temperature (about 0.05 K) at both tiers. The exact temperature is quadratic in x, which ten-node tetrahedra represent exactly, so the solver's answer is exact up to the result files' five significant digits (0.01 K at 450 K) and float32 positions; a heat generation in the wrong unit or applied per face instead of per volume would move the centre by tens of kelvin. Four-node tetrahedra are linear in a quadratic profile and are not used here; the heat check (`worker/spikes/heat_check`) shows them 0.3 percent of the rise off at a 10 mm mesh.

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-17 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-17 Slab with internal heat generation

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 10 mm | 2.5 mm |
| Nodes | 1564 | 63020 |
| Elements | 823 | 42818 |
| Centre, T0 + q‴L²/2k (L the half-thickness); reference 183.33 °C | 183.33 °C (0.000 °C) | 183.33 °C (0.000 °C) |
| A quarter of the way through; reference 150 °C | 150 °C (0.000 °C) | 150 °C (0.000 °C) |
| Three quarters of the way through; reference 302 °F | 302 °F (0.000 °F) | 302 °F (0.000 °F) |
| Faces held at 50 °C; reference 122 °F | 122 °F (0.000 °F) | 122 °F (0.000 °F) |
| Heat flux at the left face, − q‴ L; reference -200 kW/m² | -200 kW/m² (0.00 %) | -200 kW/m² (0.00 %) |
| Heat flux a quarter of the way through, − q‴ L / 2; reference -100 kW/m² | -99.999 kW/m² (0.00 %) | -99.999 kW/m² (0.00 %) |
| Heat out through the cooled faces, − q‴ V; reference -1.44 kW | -1.44 kW (0.00 %) | -1.44 kW (0.00 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+18d4233, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1
