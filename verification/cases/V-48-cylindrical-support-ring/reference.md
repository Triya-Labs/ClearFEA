# V-48 Cylindrical support on a pressurised ring: reference values

## Model

Half of a thick ring: inner radius a = 40 mm, outer radius b = 60 mm, length L = 100 mm along its own axis, the half on the positive side of its own y axis. E = 200 GPa, ν = 0.3, an internal pressure p = 100 bar = 10 MPa on the bore. It is held by

- a **cylindrical support** on the outside, radial fixed, tangential and axial free (SPEC 8.1, M21.2): the case's subject;
- a frictionless support on the plane of symmetry (the two cut faces, at θ = 0° and 180° of the ring's own frame), which holds the motion round the axis that the cylindrical support leaves free, as the other half of a whole ring would;
- a frictionless support on the base, the end at z = 0, which holds the axial motion.

The top, at z = L, is free. The case's own frame is turned as V-30's tube is: geometry.py builds the half ring along z from the origin, turns it 30 degrees about the global z axis and then 25 degrees about the global x axis, and moves it by (100, 50, 20) mm, so that no global axis is radial, tangential or axial anywhere, the cylinder's axis is no global axis, and the deck generator must find it from the mesh. With R = Rx(25°) Rz(30°) its own axes in global components are, as in V-30's reference.md,

- e1 = R (1, 0, 0) = (0.866025, 0.453154, 0.211309)
- e2 = R (0, 1, 0) = (−0.5, 0.784886, 0.365998), at right angles to the plane of symmetry
- e3 = R (0, 0, 1) = (0, −0.422618, 0.906308), the ring's axis,

and the axis runs from the centre of the base at (100, 50, 20) mm. The setup's coordinate system "Ring axis" is V-30's "Tube axis": its z axis is e3 through that point, so cylindrical components about it are the ring's r, θ and z. Nothing in the setup's supports or loads uses it; it is there for the results.

## Closed form

With the base on a frictionless plane and the top free, every section is free to grow along the axis: σz = 0, and the plane stress Lamé solution is the exact three-dimensional one (u_r = A r + B / r, u_θ = 0, u_z = ε_z z with ε_z constant; every strain is independent of z, so the free top and the frictionless base are met exactly). The support holds u_r = 0 at r = b and leaves u_θ and u_z free; u_θ = 0 everywhere, which also meets the plane of symmetry. In plane stress

σr = E / (1 − ν²) · [(1 + ν) A − (1 − ν) B / r²], σθ = E / (1 − ν²) · [(1 + ν) A + (1 − ν) B / r²].

The two conditions u_r(b) = 0 and σr(a) = −p give

B = −A b², A = −p (1 − ν²) / (E [(1 + ν) + (1 − ν) b² / a²]) = −9.1 / (200,000 × 2.875) = −1.582609 × 10⁻⁵,

and ε_z = −ν (σr + σθ) / E = −2 ν A / (1 − ν) = 1.356522 × 10⁻⁵.

| Quantity | At r = a = 40 mm | At r = b = 60 mm |
| --- | --- | --- |
| u_r = A (r − b² / r) | 0.00079130 mm | 0 |
| σr | −10 MPa (= −p) | −6.9565 MPa |
| σθ | 0.95652 MPa | −2.0870 MPa |
| von Mises (σz = 0) | 10.5110 MPa | 6.1831 MPa |

The top, at z = L, moves along the axis by u_z = ε_z L = 0.0013565 mm, everywhere on it. That it moves at all says the support leaves the axial direction free: a support that held it would hold the outside of the top at u_z = 0 and give a different stress field.

## The support's reaction

The support pushes on the outside with the traction σr(b) e_r, whose sum over the half cylinder (θ from 0 to π) is σr(b) · b L · ∫ (cos θ, sin θ) dθ = 2 σr(b) b L along e2:

2 × (−6.9565 MPa) × 60 mm × 100 mm = −83.4783 kN along e2 = (41.7391, −65.5209, −30.5529) kN.

As a check of the whole: the pressure on the half bore pushes the ring by 2 p a L = 80 kN along e2, the support by −83.4783 kN, so the plane of symmetry holds it by +3.4783 kN along e2, which is the hoop force L · 2 ∫ σθ dr = 2 L (p a + σr(b) b) = 2 × 100 × (400 − 417.391) N, taken with the sign of the plane's normal. The harness's automatic balance check covers it.

## Where the results are read

The solution is the same at every point of a face, so every check reads the whole face: the radial displacement of the bore, the axial displacement of the top, the radial and hoop stresses of the outside and the von Mises stress of the bore. The stresses and displacements are read in cylindrical components about the system's z axis (M16.2, ADR-139: x, y, z are r, θ, z); the harness turns the run's global components itself. The reactions are the support's total reaction in global components.

## Tolerances

V-09's and V-30's: stresses 3 % coarse and 1 % full, displacements 1 % coarse and 0.5 % full, reactions 0.5 % coarse and 0.2 % full. The same mesh sizes give the same two (coarse) and four (full) quadratic elements through the wall. The hoop stress at the bore (0.957 MPa) is not checked: a mean over the face that is right to a hundredth of the pressure is still several percent of so small a value.

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-48 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-48 Cylindrical support on a pressurised ring

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 1 cm | 5 mm |
| Nodes | 3677 | 21015 |
| Elements | 1946 | 12664 |
| Radial displacement ur of the bore; reference 0.0007913 mm | 0.00079112 mm (-0.02 %) | 0.00079128 mm (0.00 %) |
| Axial displacement uz of the free top (the support leaves the axial direction free); reference 0.0013565 mm | 0.0013562 mm (-0.02 %) | 0.0013565 mm (0.00 %) |
| Radial stress σrr at the outside, the pressure the support holds it with; reference -6.9565 MPa | -6.9167 MPa (-0.57 %) | -6.9444 MPa (-0.17 %) |
| Hoop stress σθθ at the outside; reference -2.087 MPa | -2.0821 MPa (-0.23 %) | -2.086 MPa (-0.05 %) |
| von Mises stress at the bore; reference 10.511 MPa | 10.405 MPa (-1.01 %) | 10.472 MPa (-0.37 %) |
| Reaction of the cylindrical support, x; reference 41.739 kN | 41.737 kN (-0.01 %) | 41.739 kN (0.00 %) |
| Reaction of the cylindrical support, y; reference -65.521 kN | -65.517 kN (-0.01 %) | -65.52 kN (0.00 %) |
| Reaction of the cylindrical support, z; reference -30.553 kN | -30.551 kN (-0.01 %) | -30.553 kN (0.00 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+18d4233, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1
