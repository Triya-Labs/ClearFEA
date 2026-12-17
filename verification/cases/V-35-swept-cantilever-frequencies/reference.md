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

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-35 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-35 Cantilever beam frequencies, swept hexahedra

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 4 mm | 3 mm |
| Nodes | 10437 | 23024 |
| Elements | 1600 | 4005 |
| First bending mode in z, βL = 1.8751; reference 10.192 Hz | 10.202 Hz (+0.10 %) | 10.202 Hz (+0.09 %) |
| First bending mode in y, βL = 1.8751; reference 20.385 Hz | 20.392 Hz (+0.04 %) | 20.392 Hz (+0.03 %) |
| Second bending mode in z, βL = 4.6941; reference 3832.4 cpm | 3834.4 cpm (+0.05 %) | 3834.1 cpm (+0.04 %) |
| Second bending mode in y, βL = 4.6941; reference 127.75 Hz | 127.56 Hz (-0.15 %) | 127.55 Hz (-0.15 %) |
| Third bending mode in z, βL = 7.8548; reference 178.85 Hz | 178.81 Hz (-0.02 %) | 178.8 Hz (-0.03 %) |
| First bending mode in z, shape at mid-span; reference 0.33952 1 | 0.33925 1 (-0.08 %) | 0.33926 1 (-0.08 %) |
| First bending mode in y, shape at mid-span; reference 0.33952 1 | 0.33942 1 (-0.03 %) | 0.33943 1 (-0.03 %) |
| Second bending mode in z, shape at mid-span; reference -0.71367 1 | -0.7136 1 (-0.01 %) | -0.71365 1 (0.00 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+18d4233, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1
