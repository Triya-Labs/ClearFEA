# A Nozzle with reinforcing pad on a cylindrical shell: reference values

## Model

A cylindrical shell along x, inside radius 300 mm, wall 10 mm, 1200 mm long, with a nozzle along z through its middle: inside radius 75 mm, wall 8 mm, its end 250 mm out from the shell. A reinforcing pad 10 mm thick sits on the shell's outside round the nozzle, out to a radius of 165 mm about the nozzle's axis. The three bodies touch without being fused, and the import bonds each pair. Steel, E = 200 GPa, ν = 0.3. Everything here is an original design made for this project; the full design is in `model.md` beside this file.

The shell's end at x = −600 mm is held fixed and stands for the rest of the vessel. An internal pressure of 2 MPa acts on the shell's inside, the nozzle's bore and the nozzle's foot. The shell's other end carries the closed head's thrust, 2 MPa × π × 300² mm² = 565.487 kN along +x, and the nozzle's end a blind flange's thrust, 35.343 kN along +z, so the pressure state is that of a closed vessel. A piping load acts on the nozzle's end at (0, 0, 560) mm: a force (4, −3, −6) kN and a moment (2, 3, 1.5) kN·m, in the global axes.

The case checks two things a hand calculation gives: the membrane stress in the shell far from the nozzle, and the reaction at the held end.

## Reference

**Membrane stress.** Past the pad, on the side away from the held end, the shell carries only the closed vessel's pressure state: the piping load goes to the held end. The nozzle's disturbance dies out within about 2.5 √(R t) ≈ 140 mm of the pad's edge, so at x = 450 mm, 285 mm past it, Lamé's thick cylinder with closed ends holds (Timoshenko and Goodier, *Theory of Elasticity*). With ri = 300 mm, ro = 310 mm and p = 2 MPa:

- σθ = p ri² (1 + ro² / r²) / (ro² − ri²): 59.016 MPa at the outside, 61.016 MPa at the inside
- σx = p ri² / (ro² − ri²) = 29.508 MPa, σr = 0 at the outside
- von Mises at the outside: 51.109 MPa

The checks read under the shell at x = 450 mm: von Mises and the axial stress over a band 200 mm wide, and the hoop stress as σyy in a narrower band, |y| ≤ 25 mm, where the hoop direction is within 5° of y.

**Reaction at the held end.** The pressure has no net force except over the hole the nozzle makes in the shell, which the nozzle's thrust balances. The held end therefore carries the shell's end thrust and the piping load, (−569.487, 3, 6) kN, and about its centre (−600, 0, 0) mm the piping load's moment plus r × F with r = (600, 0, 560) mm, (−3.68, −8.84, 0.3) kN·m.

The local stresses at the nozzle and the pad's edge are compared with a WRC-style calculation and with an independent FreeCAD model in `hand_checks.md`; those comparisons are not graded here.

## Tolerances

- Membrane stresses: 3 percent at both meshes. The piping load pushes the shell slightly out of round, which Lamé's solution does not hold: under the axis the outside hoop stress is about 1.5 percent below it on every mesh.
- Reactions and moments: 0.1 percent; the run sums its nodal reactions exactly.

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence A --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### A Nozzle with reinforcing pad on a cylindrical shell

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 15 mm | 12 mm |
| Nodes | 160834 | 249166 |
| Elements | 79882 | 123892 |
| Membrane von Mises at the shell outside, under the shell, 450 mm past the nozzle; reference 51.109 MPa | 50.226 MPa (-1.73 %) | 50.184 MPa (-1.81 %) |
| Membrane hoop stress at the shell outside, under the shell, 450 mm past the nozzle; reference 59.016 MPa | 58.167 MPa (-1.44 %) | 58.132 MPa (-1.50 %) |
| Membrane axial stress at the shell outside, under the shell, 450 mm past the nozzle; reference 29.508 MPa | 29.396 MPa (-0.38 %) | 29.378 MPa (-0.44 %) |
| Membrane hoop stress at the shell inside, under the shell, 450 mm past the nozzle; reference 61.016 MPa | 61.413 MPa (+0.65 %) | 61.4 MPa (+0.63 %) |
| Reaction at the held end, x; reference -569.49 kN | -569.49 kN (0.00 %) | -569.49 kN (0.00 %) |
| Reaction at the held end, y; reference 3 kN | 3 kN (0.00 %) | 3 kN (0.00 %) |
| Reaction at the held end, z; reference 6 kN | 5.9998 kN (0.00 %) | 5.9999 kN (0.00 %) |
| Reaction moment at the held end about its centre, x; reference -3.68 kN·m | -3.68 kN·m (0.00 %) | -3.68 kN·m (0.00 %) |
| Reaction moment at the held end about its centre, y; reference -8.84 kN·m | -8.8399 kN·m (0.00 %) | -8.8399 kN·m (0.00 %) |
| Reaction moment at the held end about its centre, z; reference 0.3 kN·m | 0.3 kN·m (0.00 %) | 0.3 kN·m (0.00 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+18d4233, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1
