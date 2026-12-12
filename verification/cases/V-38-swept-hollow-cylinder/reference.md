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
Coarse tier (912 hexahedra) passes the same checks.
