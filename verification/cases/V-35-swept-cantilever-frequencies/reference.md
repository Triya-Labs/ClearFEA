# V-35 Cantilever beam frequencies on swept hexahedra: reference values

## Model

V-20's model exactly: a steel bar 800 mm long along x, 16 mm wide along y and 8 mm deep along z, clamped on its end face x = 0, E = 200,000 MPa, ν = 0.3, ρ = 7.85 g/cm³, its five lowest natural frequencies and three mode shapes. The one difference is the mesh: its method is automatic (SPEC 4.1, M20.8a), and the bar is meshed by a one-to-one sweep along x (SPEC 4.10), its end face mapped with quads and carried along x as 20-node hexahedra (C3D20R). This is SPEC 19.5's "swept cantilever ... with its first natural frequencies"; V-34 bends the same bar.

## Closed form

Euler-Bernoulli frequencies and mode shapes, derived in V-20's reference.md: 10.192259, 20.384518, 63.873796 (3832.42776 cpm), 127.747591 and 178.848477 Hz; φ(L/2) / φ(L) = 0.3395231 for the first bending modes and −0.7136658 for the second in z.

## Tolerances

V-20's: 0.5 percent coarse and 0.3 percent full on frequencies and mode shapes, inside SPEC 19.5's Tier A (0.5 percent on frequency). What V-20's reference.md says about the beam theory against a solid bar (shear deformation, rotary inertia, the clamped root's Poisson contraction, up to about 0.16 percent) holds here too.

## Measured

Full tier (3 mm, 4,005 hexahedra), 2026-12-12: modes 10.202, 20.392 Hz, 3834.1 cpm,
127.55, 178.8 Hz (+0.091, +0.035, +0.044, −0.151, −0.029 %); shapes at mid-span −0.08, −0.03,
−0.00 %. Coarse tier (1,600 hexahedra): +0.098, +0.039, +0.052, −0.147, −0.021 %.
