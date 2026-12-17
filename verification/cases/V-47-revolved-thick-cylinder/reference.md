# V-47 Thick cylinder under internal pressure on a revolved sweep: reference values

## Model

V-01's tube, longer and with a chamfer: inner radius a = 40 mm, outer radius b = 60 mm, from z = 0 to z = 400 mm, the outer edge of the open end at z = 400 mm cut by a 5 mm chamfer at 45 degrees (`geometry.py`); fixed at z = 0, open at the other end, p = 100 bar on the bore; E = 200 GPa, ν = 0.3. The chamfer is a cone about z, neither an end face across the axis nor a wall along it, so the tube is no longer a one-to-one sweep along z (V-33's) but a solid of revolution whose section stays off the axis: the analysis finds a revolved sweep (SPEC 4.10). The mesh's method is automatic (SPEC 4.1): the mesh job meshes the section in the xz half plane with quads once and turns it a full turn about z, layer by layer, as 20-node hexahedra written to CalculiX as C3D20R. A full turn has no end faces; its first and last layers share their nodes. This is SPEC 19.5's "thick cylinder under internal pressure on swept C3D20R meshes ... revolved (Lamé)".

## Closed form

Lamé's solution, derived in V-01's reference.md: σθ = 26 MPa and σr = −10 MPa at the bore, σθ = 16 MPa at the outside, von Mises 32.1870 MPa and 16.0 MPa, radial displacement 0.0058 mm and 0.0048 mm; τxy = −18 MPa and εxy = −117 µε at 45 degrees on the bore. The checks and their boxes are V-33's.

## Where the closed form holds

The fixed end holds the tube's radial growth and disturbs the stress near it, decaying as e^(−βx) with 1/β ≈ 25 mm (V-01's reference.md). The open end of V-01 disturbs nothing; the chamfer does, a little, since Lamé's stresses do not leave its conical face free of load, and that disturbance decays at the same rate from z = 395 mm. The checks at the bore and the outside read z = 215 to 235 mm, at least 215 mm (8.6/β) from the fixed end and 160 mm (6.4/β) from the chamfer; the shear checks read z = 150 to 290 mm, 6/β or more from the fixed end and 105 mm (4.2/β) or more from the chamfer, in V-33's box with θ within 2.5 degrees of 45.

## Tolerances

V-33's: stress 3 percent coarse and 1 percent full, displacement 1 percent coarse and 0.5 percent full, inside SPEC 19.5's Tier A (2 percent stress and 0.5 percent displacement on the finest mesh).

## Measured

Coarse tier (1 cm, 3,306 hexahedra, 18,202 nodes; two quadratic hexahedra through the 20 mm wall), 2026-12-16: von Mises at the bore −1.61 % and at the outside −1.03 %, both radial displacements exact to four digits, hoop stress (σ1) at the bore −1.19 % and outside −0.69 %, τxy and εxy at 45 degrees −2.14 % (44 vertices). The section's quads are made by recombining triangles (the engine's full-quad recombination), not V-33's polar rings.

Full tier (5 mm, 24,525 hexahedra, 117,375 nodes; 57 s of solve), 2026-12-16: von Mises at the bore −0.51 % and at the outside −0.21 %, both radial displacements exact to four digits, hoop stress (σ1) at the bore −0.38 % and outside −0.14 %, τxy and εxy at 45 degrees −0.69 % (86 vertices).

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-47 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-47 Thick cylinder, internal pressure, revolved sweep

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 1 cm | 5 mm |
| Nodes | 18202 | 117375 |
| Elements | 3306 | 24525 |
| Hoop-dominated von Mises stress at the bore; reference 32.187 MPa | 31.668 MPa (-1.61 %) | 32.021 MPa (-0.51 %) |
| von Mises stress at the outside; reference 16 MPa | 15.835 MPa (-1.03 %) | 15.966 MPa (-0.21 %) |
| Radial displacement of the bore; reference 0.0058 mm | 0.0058002 mm (0.00 %) | 0.0058001 mm (0.00 %) |
| Radial displacement of the outside; reference 0.0048 mm | 0.0048001 mm (0.00 %) | 0.0048001 mm (0.00 %) |
| Hoop stress at the bore is σ1; reference 26 MPa | 25.69 MPa (-1.19 %) | 25.901 MPa (-0.38 %) |
| Hoop stress at the outside is σ1; reference 16 MPa | 15.89 MPa (-0.69 %) | 15.978 MPa (-0.14 %) |
| Shear stress τxy at 45 degrees on the bore; reference -18 MPa | -17.615 MPa (-2.14 %) | -17.875 MPa (-0.69 %) |
| Shear strain εxy at 45 degrees on the bore (tensor, γxy / 2); reference -117 µε | -114.49 µε (-2.14 %) | -116.19 µε (-0.69 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+18d4233, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1
