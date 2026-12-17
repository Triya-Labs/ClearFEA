# V-38 Hollow cylinder with convection on swept hexahedra: reference values

## Model

A quarter of a tube along z between the planes x = 0 and y = 0: inner radius a = 40 mm, outer radius b = 60 mm, length L = 60 mm (V-14's cross-section, three times as long: at 20 mm the engine's source mesh check refuses the quarter ring, so the case would fall back to tetrahedra; see "Why 60 mm"). The bore is held at Ti = 100 °C (a fixed temperature); the outside loses heat to air at T∞ = 68 °F (20 °C) by convection with h = 500 W/(m²·°C); the cut and end faces carry no thermal load, so they are insulated, as the full tube is there by symmetry and as a long tube is along z. k = 26 BTU/(h·ft·°F) = 44.99911 W/(m·K). The mesh's method is automatic (SPEC 4.1, M20.8a): the quarter ring sweeps one-to-one along z (SPEC 4.10) as 20-node hexahedra. This is SPEC 19.5's "hollow cylinder with convection on swept meshes".

## Closed form

Steady radial conduction through the wall in series with convection at the outside (Incropera and DeWitt, *Fundamentals of Heat and Mass Transfer*, section 3.3.1, the composite cylindrical wall's thermal circuit):

- the resistances per unit length of the full tube, ln(b/a) / (2π k) and 1 / (2π b h), give the heat flow through the quarter Q = (π/2) L (Ti − T∞) / (ln(b/a) / k + 1 / (h b)) = 178.06181 W (607.57213 BTU/h), with ln(b/a) = 0.405465 and k / (h b) = 1.499970;
- the temperature T(r) = Ti − (Ti − T∞) ln(r/a) / (ln(b/a) + k / (h b));
- the radial heat flux q(r) = Q / ((π/2) r L).

| r | T | q |
| --- | --- | --- |
| 45 mm | 95.054861 °C (368.204861 K) | |
| 50 mm | 90.631283 °C | 37,785.89 W/m² (11,978.06 BTU/(h·ft²)) |
| 55 mm | 86.629671 °C (187.933407 °F) | |
| 60 mm | 82.976484 °C | |

## Where the results are read

On the cut y = 0 the radial direction is x; the temperatures and the flux are read along that face's lines x = 45, 50 and 55 mm, where both tiers put a node in every layer of the sweep. The outside's temperature is the mean over its face. The heat flows are those of the fixed temperature (in) and of the convection (out).

## Tolerances

V-14's: temperatures 0.1 percent on both tiers, the radial heat flux 2 percent coarse and 1 percent full (extrapolated from the integration points), the heat flows 0.5 percent coarse and 0.2 percent full; inside SPEC 19.5's Tier A.

## Why 60 mm

Measured while the case was written: the engine refuses every rung of its source ladder on this quarter ring when it is 20 or 30 mm long ("an element edge on the boundary of the source lies on no CAD edge") and sweeps it at 60 mm, at 5 and 2.5 mm alike. The engine places a source mesh's boundary nodes on the CAD edges within 1e-8 of the model's diagonal (`quad_source.MATCH_RTOL`), which is under a nanometre on the short slice; that tolerance, which grows with the diagonal, is the likely cause, not confirmed. The body then falls back to tetrahedra with that reason in the mesh summary, as SPEC 4.10 asks, so nothing goes wrong silently; the engine is left as it is (ADR-234 records it).

## Measured

Full tier (2.5 mm, 7,296 hexahedra, 33,549 nodes), 2026-12-12: temperatures at r = 45, 50,
55 and 60 mm within 0.005 %, radial flux halfway through −0.03 %, heat in through the bore
178.06 W and out to the air −607.57 BTU/h (both exact to five digits); the heat balance closes.
The coarse tier (912 hexahedra) comes within the same tolerances.

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-38 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-38 Hollow cylinder with convection, swept hexahedra

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 5 mm | 2.5 mm |
| Nodes | 4775 | 33549 |
| Elements | 912 | 7296 |
| A quarter of the way through, r = 45 mm; reference 368.2 K | 368.2 K (0.000 K) | 368.2 K (0.000 K) |
| Halfway through, r = 50 mm; reference 90.631 °C | 90.631 °C (0.000 °C) | 90.631 °C (0.000 °C) |
| Three quarters of the way through, r = 55 mm; reference 187.93 °F | 187.93 °F (+0.001 °F) | 187.93 °F (+0.001 °F) |
| Outside surface, r = 60 mm; reference 82.976 °C | 82.976 °C (0.000 °C) | 82.976 °C (0.000 °C) |
| Radial heat flux halfway through, Q / ((π/2) r L); reference 11978 BTU/(h·ft²) | 11964 BTU/(h·ft²) (-0.12 %) | 11974 BTU/(h·ft²) (-0.03 %) |
| Heat in through the bore, (π/2) L (Ti − T∞) / (ln(b/a) / k + 1 / (h b)); reference 178.06 W | 178.06 W (0.00 %) | 178.06 W (0.00 %) |
| Heat out to the air by convection; reference -607.57 BTU/h | -607.57 BTU/h (0.00 %) | -607.57 BTU/h (0.00 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+18d4233, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1
