# V-01 Thick cylinder under internal pressure: reference values

## Model

A tube along z: inner radius a = 40 mm, outer radius b = 60 mm, length 300 mm. The end at z = 0 is fixed (all three displacements held); the end at z = 300 mm is free. A pressure p = 100 bar = 10 MPa acts on the bore. Linear elastic, E = 200 GPa, ν = 0.3. The values are entered in bar, GPa, mm and cm on purpose (docs/VERIFICATION.md).

## Closed form

Lamé's solution for a thick cylinder under internal pressure (Timoshenko and Goodier, *Theory of Elasticity*, 3rd ed., section 33; any strength-of-materials text gives the same):

- A = p a² / (b² − a²) = 8 MPa, B = A b² = 28,800 MPa·mm²
- σr = A − B / r², σθ = A + B / r²

The pressure acts only on the bore, so no section carries an axial force, and the free end needs no traction: away from the fixed end the open-ended solution holds exactly, with σz = 0. The radial displacement is u = r εθ = r (σθ − ν σr) / E.

| Quantity | At r = a = 40 mm | At r = b = 60 mm |
| --- | --- | --- |
| σr | −10 MPa | 0 |
| σθ | 26 MPa | 16 MPa |
| von Mises, √(½[(σr − σθ)² + σθ² + σr²]) | 32.1870 MPa | 16.0 MPa |
| radial displacement u | 0.0058 mm | 0.0048 mm |

The axial displacement is not checked: it accumulates the restrained strain near the fixed end.

## Where the results are read

The fixed end holds the tube's radial growth and disturbs the stress near it. The disturbance decays as e^(−βx) with β = [3(1 − ν²) / (R² t²)]^¼ ≈ 0.041 per mm (R = 50 mm mean radius, t = 20 mm wall), so 1/β ≈ 25 mm. The checks read the mean over the surface vertices of the bore or the outside between z = 215 and 235 mm: at least 215 mm, about 9/β, from the fixed end, where e^(−9) ≈ 1e-4. The free end causes no disturbance.

## Tolerances

- Stress: 3 percent coarse (two quadratic elements through the wall, stress extrapolated from the integration points to the nodes), 1 percent full.
- Displacement: 1 percent coarse, 0.5 percent full.

Measured while the case was written (2026-10-15, CalculiX 2.21, Gmsh 4.15.2): coarse, bore −1.15 % and outside −0.53 % in von Mises, −0.04 % and −0.02 % in radial displacement; full, −0.39 % and −0.16 % in von Mises, below 0.01 % in radial displacement.

## Principal stresses and components (M3.1)

With σz = 0 between σr and σθ, the principal stresses are σ1 = σθ and σ3 = σr. The checks read σ1 at the bore (26 MPa) and the outside (16 MPa) in the same box as von Mises, with the same tolerances. Near 45 degrees on the bore, τxy = (σr − σθ) sin θ cos θ = −18 MPa and the tensor shear strain εxy = τxy / 2G = τxy (1 + ν) / E = −117 µε (CalculiX's EXY is half the engineering γxy, ADR-050). They are read on the bore with x and y between 27.5 and 29.1 mm (θ within 1.7 degrees of 45, where sin 2θ ≥ 0.998) and z from 150 to 290 mm (6/β or more from the fixed end), which gives the coarse mesh 25 vertices; same tolerances as the stresses.

σ3 = −p at the bore is not checked. The radial stress rises from −p to 0 across the wall as 1/r², fastest at the bore, and the nodal value there is extrapolated from the integration points of two (coarse) or four (full) quadratic elements through the wall. Measured 2026-10-16 (CalculiX 2.21, Gmsh 4.15.2): −9.507 MPa coarse (−4.9 %), −9.834 MPa full (−1.7 %), converging with the mesh, while σ1 at the same vertices is within 0.07 %. A tolerance wide enough to hold it would say nothing, so the minimum principal stress is checked on V-08 instead.

Measured with the M3.1 checks: coarse, σ1 +0.07 % (bore) and +0.03 % (outside), τxy and εxy −1.85 %; full, +0.02 %, +0.01 % and −0.47 %.

## Tresca, maximum shear and equivalent strain (M21.7)

With σ1 = σθ, σ2 = σz = 0 and σ3 = σr, the Tresca stress (stress intensity) is σ1 − σ3 = σθ − σr = 2B / r² = 2 p b² / (b² − a²): 36 MPa at the bore and 16 MPa at the outside, and the maximum shear stress is half of it, 18 MPa and 8 MPa. For a linear elastic material the equivalent strain √(⅔ e′:e′), e′ the deviatoric strain, is the von Mises stress over 3G, G = E / 2(1 + ν) = 76,923 MPa: 32.1870 / 230,769 = 139.477 µε at the bore. The checks read the Tresca stress and the equivalent strain at the bore and the maximum shear stress at the outside, in the same boxes as von Mises and with the stresses' tolerances. The Tresca stress at the bore holds σ3 = −p, which the nodal values reach slowly (above): 9.507 MPa coarse makes it 35.51 MPa (−1.4 %), within the 3 percent.

## Reaction balance

The pressure on the bore adds up to no net force, and so must the reaction of the fixed end. CalculiX leaves out of its reaction total the part of a pressure that lands on nodes the support holds (ADR-029); here those are the bore's nodes on the fixed end's edge, whose loads also add up to nothing by symmetry, so the balance check is unaffected.

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-01 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-01 Thick cylinder, internal pressure

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 1 cm | 5 mm |
| Nodes | 19766 | 114648 |
| Elements | 11181 | 72088 |
| Hoop-dominated von Mises stress at the bore; reference 32.187 MPa | 31.814 MPa (-1.16 %) | 32.06 MPa (-0.40 %) |
| von Mises stress at the outside; reference 16 MPa | 15.916 MPa (-0.52 %) | 15.975 MPa (-0.16 %) |
| Radial displacement of the bore; reference 0.0058 mm | 0.0057979 mm (-0.04 %) | 0.0057998 mm (0.00 %) |
| Radial displacement of the outside; reference 0.0048 mm | 0.0047992 mm (-0.02 %) | 0.0047999 mm (0.00 %) |
| Hoop stress at the bore is σ1; reference 26 MPa | 26.02 MPa (+0.08 %) | 26.001 MPa (+0.01 %) |
| Hoop stress at the outside is σ1; reference 16 MPa | 16.006 MPa (+0.04 %) | 16.001 MPa (+0.01 %) |
| Shear stress τxy at 45 degrees on the bore; reference -18 MPa | -17.677 MPa (-1.80 %) | -17.914 MPa (-0.48 %) |
| Shear strain εxy at 45 degrees on the bore (tensor, γxy / 2); reference -117 µε | -114.9 µε (-1.80 %) | -116.44 µε (-0.48 %) |
| Tresca stress at the bore is σθ − σr; reference 36 MPa | 35.521 MPa (-1.33 %) | 35.838 MPa (-0.45 %) |
| Maximum shear stress at the outside is σθ / 2; reference 8 MPa | 7.9845 MPa (-0.19 %) | 7.9947 MPa (-0.07 %) |
| Equivalent strain at the bore is von Mises over 3G; reference 139.48 µε | 137.86 µε (-1.16 %) | 138.93 µε (-0.40 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+8b4d692-dirty, deckFormat 6, calculix 2.21, gmsh 4.15.2, occt 7.8.1
