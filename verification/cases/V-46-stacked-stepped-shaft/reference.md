# V-46 Stepped shaft in torsion on a stacked sweep: reference values

## Model

A solid round shaft along z, 40 mm in diameter from z = 0 to 100 mm and 24 mm in diameter from there to z = 220 mm, with a square shoulder at z = 100 mm (`geometry.py`); E = 200 GPa, ν = 0.3. The wide end (z = 0) is fixed. A remote load on the narrow end (z = 220 mm) puts a moment T = 100 N·m about z through the point on its axis, with no force. The mesh's method is automatic (SPEC 4.1): the shaft's plane faces lie at three levels along z and every other face is a cylinder along z, so the analysis finds a stacked sweep (SPEC 4.10), and the mesh job meshes its plane section with quads once (the engine's concentric rings) and carries it through both lengths layer by layer, as 20-node hexahedra written to CalculiX as C3D20R. This is SPEC 19.5's "stepped shaft in torsion on a stacked sweep".

## Closed form

Saint-Venant torsion of a round shaft: away from the shoulder each length twists with the shear stress τθz = T r / J on its cross-section, J = π d⁴ / 32, largest at its surface, τ = 16 T / (π d³). With G = E / (2 (1 + ν)) = 76.923 GPa:

| | Narrow length, d = 24 mm | Wide length, d = 40 mm |
| --- | --- | --- |
| J | 3.2572e-8 m⁴ | 2.51327e-7 m⁴ |
| τθz at the surface | 36.841 MPa | 7.9577 MPa |
| von Mises, √3 τ (pure shear) | 63.811 MPa | 13.783 MPa |

The wide length's twist rate is T / (G J) = 5.1725e-3 rad/m, and the fixed end does not turn, so its surface moves round the axis by uθ = r z T / (G J): 0.00517251 mm at r = 20 mm and z = 50 mm. The check reads the mean over the surface's vertices with z between 40 and 60 mm. uθ is linear in z, and the sweep's layers are evenly spaced along each length, so the vertices lie in pairs about z = 50 mm and their mean is the value there. The held end takes the whole torque: its reaction moment about the centroid of its face is −100 N·m about z.

Each box takes every vertex of its face round the circumference between its two levels. Stresses and uθ are read in cylindrical components about cs-1, the shaft's axis (M16.2): a check's x, y and z are r, θ and z, so τθz is `stress.yz` and uθ is `displacement.y`.

## Where the closed form holds

Both ends are where it holds exactly. In Saint-Venant torsion of a round shaft the section does not warp and does not move radially or along z, so a fixed end only stops the twist where the closed form already has none. The remote load is carried to the end face as the statically equivalent linear traction (SPEC 6, a deformable connection), which for a moment about the axis of a round face is τ = T r / J, the closed form's own shear. The one disturbance is the shoulder. Its re-entrant corner at r = 12 mm, z = 100 mm has a stress that grows without bound as the mesh is refined, which no check reads. Its self-equilibrated disturbance dies out along each length as e^(−5.14 Δz / R), where 5.14 is the first zero of the Bessel function J2, which sets the decay of a solid round shaft's torsional end effects. The narrow length's checks read z = 140 to 180 mm, at least 40 mm from the shoulder, where what is left of the disturbance is e^(−5.14 × 40 / 12) = e^(−17) of it. The wide length's checks read z = 20 to 70 mm, at least 30 mm (e^(−7.7), 5 in 10,000) from the shoulder and 20 mm from the fixed end, which disturbs nothing.

## Tolerances

V-33's, inside SPEC 19.5's Tier A (2 percent stress and 0.5 percent displacement on the finest mesh): stress 3 percent coarse and 1 percent full, displacement 1 percent coarse and 0.5 percent full. The held end's moment is the balance of the applied moment: 0.1 percent on both tiers, as V-04's.

## Measured

Coarse tier (4 mm, 6,880 hexahedra, 30,783 nodes; a source of 160 quads, concentric rings, carried through 55 layers), 2026-12-16: τθz +0.15 % in both lengths, von Mises in the narrow length +0.15 %, uθ exact to five digits, the held end's moment exact.

Full tier (3 mm, 19,613 hexahedra, 84,484 nodes; 58 s of solve), 2026-12-16: τθz +0.08 % in the narrow length and +0.07 % in the wide one, von Mises in the narrow length +0.08 %, uθ exact to five digits, the held end's moment exact. A 2 mm full tier was tried first: 777,300 unknowns, whose factor overflowed PaStiX's count of nonzeroes (1.99 billion before blocking, a negative number after it) and fell back to SPOOLES on one thread, over 10 GB and a quarter of an hour without an answer; at 3 mm the full tier solves in under a minute.

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-46 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-46 Stepped shaft in torsion, stacked sweep

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 4 mm | 3 mm |
| Nodes | 30783 | 84484 |
| Elements | 6880 | 19613 |
| The held end carries the torque; reference -100 N·m | -100 N·m (0.00 %) | -100 N·m (0.00 %) |
| Shear stress τθz at the surface of the narrow length; reference 36.841 MPa | 36.897 MPa (+0.15 %) | 36.872 MPa (+0.08 %) |
| Shear stress τθz at the surface of the wide length; reference 7.9577 MPa | 7.9698 MPa (+0.15 %) | 7.9636 MPa (+0.07 %) |
| von Mises stress at the surface of the narrow length (√3 τ); reference 63.811 MPa | 63.908 MPa (+0.15 %) | 63.864 MPa (+0.08 %) |
| Hoop displacement uθ of the wide length's surface, 40 to 60 mm from the held end; reference 0.0051725 mm | 0.0051726 mm (0.00 %) | 0.0051725 mm (0.00 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+18d4233, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1
