# V-37 Plane wall conduction on swept hexahedra: reference values

## Model

V-13's model exactly: a flat wall 40 mm thick along x and 60 mm by 60 mm, the face x = 0 held at 300 °F and x = 40 mm at 20 °C, every other face insulated, k = 26 BTU/(h·ft·°F). The one difference is the mesh: its method is automatic (SPEC 4.1, M20.8a), and the wall is meshed by a one-to-one sweep (SPEC 4.10) as 20-node hexahedra. This is SPEC 19.5's "thermal slab ... on swept meshes".

## Closed form

The linear profile, the flux and the heat flows of V-13's reference.md: 148.888889 °C and 20 °C at the faces, 116.666667 °C, 84.444444 °C and 126 °F at x = 10, 20 and 30 mm, a flux of 144.997104 kW/m² (45,963.84 BTU/(h·ft²)) and 521.989575 W through each face.

## Tolerances

V-13's: 0.01 percent for every check on both tiers. A linear temperature is represented exactly by a 20-node hexahedron as by a tetrahedron, so what remains is the result files' precision, and a larger error would mean the hexahedral thermal deck (M20.5b) or the reader of its temperatures is wrong.

## Measured

Full tier (2.5 mm, 9,216 hexahedra), 2026-12-12: every temperature, flux and heat flow
within 0.005 %; the heat balance closes. Coarse tier (144 hexahedra) passes the same checks.
