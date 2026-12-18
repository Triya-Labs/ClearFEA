# V-56 Thick sphere under internal pressure: reference values

## Model

An eighth of a hollow sphere centred on the origin, in the octant x, y, z ≥ 0: inner radius a = 40 mm, outer radius b = 80 mm. Its three flat faces, quarter rings on the planes x = 0, y = 0 and z = 0, are on frictionless supports. A pressure p = 100 bar = 10 MPa acts on the bore. Linear elastic, E = 200,000 MPa, ν = 0.3. The values are entered in bar, MPa and mm, and the references are given in mm, MPa, bar, kN and N·mm, on purpose (docs/VERIFICATION.md).

This is the thick sphere of SPEC 19.1's Tier A, a closed-form case every release must meet.

## Why the eighth carries the whole sphere's solution

Under a uniform pressure the whole sphere's displacement is radial and depends on the radius alone. On every plane through the centre it therefore has no component across the plane, and the stress has no shear on it: a frictionless support on that plane holds exactly the normal displacement and nothing else. The eighth has no other boundary than the two spheres and its three planes, so it carries the whole sphere's solution everywhere, and the checks read whole faces wherever the quantity is the same over them.

## Closed form

Lamé's solution for a hollow sphere under uniform pressure (Timoshenko and Goodier, *Theory of Elasticity*, 3rd ed., the spherical container under internal and external pressure; any text on thick-walled pressure vessels gives the same). With the radial displacement u(r), the radial equilibrium dσr/dr + 2(σr − σθ)/r = 0 and σr(a) = −p, σr(b) = 0:

- A = p a³ / (b³ − a³), B = A b³; with b = 2a, A = p/7 = 1.428571 MPa and B = 8 p a³ / 7
- σr = A − B / r³, σθ = A + B / (2 r³), the same in every direction across the radius
- u = r εθ = r [(1 − ν) σθ − ν σr] / E = [(1 − 2ν) A r + (1 + ν) B / (2 r²)] / E

The three principal stresses are σ1 = σ2 = σθ and σ3 = σr, so the von Mises stress is σθ − σr = 3B / (2 r³).

| r | σr | σθ | von Mises, σθ − σr | u |
| --- | --- | --- | --- | --- |
| a = 40 mm | −10 MPa (−p) | 7.142857 MPa (5p/7) | 17.142857 MPa (12p/7) | 0.0016 mm |
| 50 mm | −4.422857 MPa | 4.354286 MPa | 8.777143 MPa | 0.0010937 mm |
| 60 mm | −1.957672 MPa | 3.121693 MPa | 5.079365 MPa | 0.00083175 mm |
| 70 mm | −0.703873 MPa | 2.494794 MPa | 3.198667 MPa | 0.00068513 mm |
| b = 80 mm | 0 | 2.142857 MPa (3p/14) | 2.142857 MPa | 0.0006 mm |

## Where the results are read

- **Radial displacement at both surfaces:** the size of the displacement over the whole bore and the whole outside, which is the radial displacement, since the displacement is radial everywhere.
- **von Mises stress at both surfaces and the radial stress at the bore:** the von Mises stress and σ3 = σr = −p over the whole face.
- **Hoop stress at both surfaces:** σzz along the edge where each sphere meets the plane z = 0, a quarter circle, where z runs across the radius. The two hoop stresses are equal, so σ1 at a vertex is the larger of two numbers that differ only by the mesh, and its mean lies above σθ: at 5 mm σ1 over the whole bore read +0.70 % and σ2 +0.08 % while writing the case, and on the edge where σzz is read σ1 +0.55 %, σ2 +0.16 % and σzz +0.48 % (at 1 cm σ1 +1.64 % and σzz +1.25 %). A component in one direction has no such lean; on the edge, nearer the plane, the nodal values of both lean a little high.
- **Radial and hoop stress through the wall:** each straight edge along an axis, from r = 40 to 80 mm, has a node at every element size, and both tiers' sizes divide 10 mm, so there are nodes at r = 50, 60 and 70 mm. On an axis the radius runs along it, so the radial stress is the normal stress along the axis and the hoop stress the normal stress across it: σxx and σyy at r = 50 mm on the x axis, σyy and σzz at 60 mm on the y axis, and σzz and σxx at 70 mm on the z axis, one node each, read on the faces of the planes z = 0 and x = 0 within 0.1 mm. So every direction and two of the three planes are read.
- **The hoop stress across the plane z = 0, summed:** the frictionless support on that plane holds the hoop stress σθ that the removed half of the sphere would carry across it. Its reaction along z is ∫ σθ dA = (π/2) ∫ σθ r dr = p π a² / 4 = 12.566371 kN, which also balances the pressure on the eighth's bore along z (p times its projected area π a² / 4), and points to −z, where the removed half would pull. Its reaction moment about the centroid of the quarter ring, (c, c, 0) with c = 4 (b³ − a³) / (3π (b² − a²)) = 39.611897 mm, is about x: M = c ∫ σθ dA − ∫ y σθ dA = p a² (b³ − a³) / (3 (b² − a²)) − [A (b³ − a³) / 3 + (B / 2) ln(b / a)] = 497,777.78 − 466,827.16 = 30,950.62 N·mm. A stress the same across the ring would give none: the moment is there because σθ falls from 7.14 MPa at the bore to 2.14 MPa at the outside, so it reads the hoop stress's spread through the whole wall from the support's reactions, without stresses taken to the nodes. Its y component is −M by symmetry and is not checked.

## Tolerances

- Displacement: 0.5 percent and stress 2 percent, Tier A's tolerances (SPEC 19.1), on both tiers, although the specification asks them of the finest mesh only; the full tier holds stresses to 1 percent, as V-01's and the other Lamé cases' full tiers do, so that it reads the approach the coarse tier cannot.
- The hoop force across the plane: 0.2 percent; it follows from equilibrium and depends only on the meshed bore, as V-09's hoop forces do. The moment: 0.5 percent.

The coarse tier is 5 mm, eight quadratic elements through the wall, not the 1 cm of V-01, which leaves four. At 1 cm (measured 2026-12-18) the stresses at the bore are outside Tier A's 2 percent (von Mises −2.06 %, σ3 −4.18 %), and so are four of the six nodes through the wall (−3.79 % to +2.62 %), while the displacements stay within 0.1 percent. The reactions are still p π a² / 4 to every digit shown, but the harness's own sum of the pressure over the run's surface, whose triangles are flat, comes to 12,540 N against 12,566 N, 0.18 percent short of its 0.1 percent balance row. At 5 mm the radial stress at the bore, σ3 = −p, is the check nearest its tolerance (−1.71 %): it is where the radial stress changes fastest through the wall, and its nodal value is extrapolated from the integration points, as on V-01, where the same stress was −1.7 % at four elements through the wall. It converges with the mesh (−0.46 % at 2.5 mm). Every other check is within 0.9 percent at 5 mm and 0.25 percent at 2.5 mm.

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-56 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-56 Thick sphere, internal pressure

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 5 mm | 2.5 mm |
| Nodes | 15365 | 106365 |
| Elements | 9691 | 73314 |
| Radial displacement of the bore; reference 0.0016 mm | 0.0015998 mm (-0.01 %) | 0.0016 mm (0.00 %) |
| Radial displacement of the outside; reference 0.0006 mm | 0.00059996 mm (-0.01 %) | 0.0006 mm (0.00 %) |
| von Mises stress at the bore, σθ − σr; reference 17.143 MPa | 17 MPa (-0.83 %) | 17.104 MPa (-0.23 %) |
| von Mises stress at the outside, σθ; reference 2.1429 MPa | 2.1372 MPa (-0.27 %) | 2.1414 MPa (-0.07 %) |
| Radial stress at the bore is σ3 = −p; reference -100 bar | -98.292 bar (-1.71 %) | -99.538 bar (-0.46 %) |
| Hoop stress at the bore, σzz where it meets the plane z = 0; reference 7.1429 MPa | 7.1774 MPa (+0.48 %) | 7.1515 MPa (+0.12 %) |
| Hoop stress at the outside, σzz where it meets the plane z = 0; reference 2.1429 MPa | 2.1433 MPa (+0.02 %) | 2.143 MPa (+0.01 %) |
| Radial stress at r = 50 mm, σxx on the x axis; reference -4.4229 MPa | -4.4293 MPa (+0.15 %) | -4.4277 MPa (+0.11 %) |
| Hoop stress at r = 50 mm, σyy on the x axis; reference 4.3543 MPa | 4.364 MPa (+0.22 %) | 4.3583 MPa (+0.09 %) |
| Radial stress at r = 60 mm, σyy on the y axis; reference -1.9577 MPa | -1.97 MPa (+0.63 %) | -1.9555 MPa (-0.11 %) |
| Hoop stress at r = 60 mm, σzz on the y axis; reference 3.1217 MPa | 3.1242 MPa (+0.08 %) | 3.1196 MPa (-0.07 %) |
| Radial stress at r = 70 mm, σzz on the z axis; reference -0.70387 MPa | -0.70143 MPa (-0.35 %) | -0.70336 MPa (-0.07 %) |
| Hoop stress at r = 70 mm, σxx on the z axis; reference 2.4948 MPa | 2.4941 MPa (-0.03 %) | 2.4945 MPa (-0.01 %) |
| Hoop force across the plane z = 0, p π a² / 4; reference -12.566 kN | -12.566 kN (0.00 %) | -12.566 kN (0.00 %) |
| Moment of the hoop stress across the plane z = 0 about its centroid, x; reference 30951 N·mm | 30963 N·mm (+0.04 %) | 30951 N·mm (0.00 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+66aeb7a, deckFormat 7, calculix 2.21, gmsh 4.15.2, occt 7.8.1


## Sources

- S. P. Timoshenko and J. N. Goodier, *Theory of Elasticity*, 3rd ed., McGraw-Hill, 1970: the hollow sphere under uniform internal and external pressure.
