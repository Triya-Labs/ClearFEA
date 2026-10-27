# V-30 Tilted thick cylinder, results in cylindrical components: reference values

## Model

V-01's tube (inner radius a = 40 mm, outer radius b = 60 mm, length 300 mm, fixed at one end, free at the other, p = 100 bar = 10 MPa on the bore, E = 200 GPa, ν = 0.3), turned and moved so that no global axis is radial, hoop or axial anywhere. geometry.py builds it along z from the origin, turns it 30 degrees about the global z axis and then 25 degrees about the global x axis, and moves it by (100, 50, 20) mm. With R = Rx(25°) Rz(30°), its own axes in global components are

- e1 = R (1, 0, 0) = (0.866025, 0.453154, 0.211309)
- e2 = R (0, 1, 0) = (−0.5, 0.784886, 0.365998)
- e3 = R (0, 0, 1) = (0, −0.422618, 0.906308), the tube's axis,

and the axis runs from the centre of the fixed end at (100, 50, 20) mm.

The setup has one coordinate system, "Tube axis": origin (10 cm, 5 cm, 20 mm), x direction 2 e1 = (1.73205, 0.906308, 0.422618) and, as the direction in its x-y plane, e2 + 0.5 e1 = (−0.066987, 1.011463, 0.471652), which is not at right angles to x. The system's y axis is the part of it at right angles to x, e2, and its z axis is e1 × e2 = e3: the tube's axis through the fixed end's centre (ADR-138). Nothing in the setup uses the system; it is there for the results.

## Closed form

V-01's Lamé solution, which does not depend on how the tube lies: σr = A − B / r², σθ = A + B / r² with A = 8 MPa and B = 28,800 MPa·mm², σz = 0, u = r (σθ − ν σr) / E.

| Quantity | At r = a = 40 mm | At r = b = 60 mm |
| --- | --- | --- |
| σθθ | 26 MPa | 16 MPa |
| ur | 0.0058 mm | 0.0048 mm |
| von Mises | 32.1870 MPa | 16.0 MPa |

In cylindrical components about the system's z axis through its origin (M16.2, ADR-139), a check's x, y and z are r, θ and z: `stress.yy` is σθθ and `displacement.x` is ur. The harness turns the run's global components itself (`Components` in `verification/harness/cases.py`), with code of its own, not the browser's.

Along the system's Cartesian axes, at the point of the outside where the system's y axis points (θ = 90°), the system's x axis is the hoop direction, so σxx = σθθ = 16 MPa there. Off that point by an angle δ, σxx = σr sin²δ + σθ cos²δ = σθ cos²δ at the outside; the 8 mm box reaches δ ≤ 4√2 / 60 rad, so the mean is at most about 0.2 % low.

## Where the results are read

V-01 reads its checks 215 to 235 mm from the fixed end, where the end's disturbance (1/β ≈ 25 mm, V-01's reference.md) has decayed to about 1e-4. A box along a tilted tube cannot follow its axis, so the radial and hoop checks read every vertex of the bore or the outside inside a cube of side 80 mm centred on the axis 225 mm from the fixed end, at (100, 50, 20) + 225 e3 = (100, −45.089, 223.919) mm. Every point of that cube is within 40√3 ≈ 69.3 mm of its centre, so every vertex read lies 156 to 294 mm from the fixed end, 6/β or more, as V-01's shear checks do, and the Lamé values hold all round the tube there. The Cartesian check reads a cube of side 8 mm about (100, −45.089, 223.919) + 60 e2 = (70, 2.004, 245.879) mm.

## Tolerances

V-01's: stresses 3 % coarse and 1 % full, displacements 1 % coarse and 0.5 % full. The same mesh sizes give the same two (coarse) and four (full) quadratic elements through the wall.
