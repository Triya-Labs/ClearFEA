<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Acceptance case A with a swept shell (M20.12)

SPEC 19.5's acceptance case for gate step 3: the nozzle-on-shell model of case A meshed with a
swept shell, solved under the standard lane's limits in the compute manager, and compared with
case A's tet10 run and its hand checks (`../hand_checks.md`, check 3). It also checks SPEC 21.1
item 14, the default of two elements through the thickness of a thin swept body, against this
model and the swept Lamé tube V-33.

## Model

Case A's geometry, materials, loads and held end, unchanged (`../model.md`). The shell is split
twice across its axis, at x = 200 mm and x = −200 mm, by two Split by plane steps applied one
after the other as a user applies them in Prepare (`case.yaml`, `preparation`). The split leaves
five bodies: the pad (1), the nozzle (2), the shell's free length (3, x 200 to 600 mm), its middle
round the nozzle (4) and its held length (5). The mesh's method is Automatic: bodies 3 and 5 are
plain tubes, which the engine sweeps one-to-one along x with 20-node hexahedra (C3D20R), two
through the 10 mm wall by the default; the pad, the nozzle and the middle length cannot be
swept and keep 10-node tetrahedra at a local size. The split's faces are bonds between the
hexahedra and the tetrahedra, tied as any other bond. The run's checks are case A's, at the same
places on the free length, with case A's tolerances.

Run it from `verification/` by its folder, with or without the compute manager:

```
CLEARFEA_RUNNER=manager CASES="A acceptance/A-nozzle-on-shell/swept-shell" make verify
VERIFY_TIER=full CLEARFEA_RUNNER=manager CASES="A acceptance/A-nozzle-on-shell/swept-shell" make verify
```

## The runs

2026-12-17, branch of M20.12 on `main` f7a55c6, `make verify` with `CLEARFEA_RUNNER=manager`
(every job in a hardened container of its own, as on a solver host), CalculiX 2.21, Gmsh 4.15.2,
OpenCASCADE 7.8.1, PaStiX, on a session of 4 processors and 15 GB.

| Run | Mesh | Elements | Nodes | Hexahedra | Estimate | Solve |
| --- | --- | --- | --- | --- | --- | --- |
| A, tet10, coarse | 15 mm | 79,882 | 160,834 | 0 | 221 s | 47 s |
| A, tet10, full | 12 mm | 123,892 | 249,166 | 0 | 442 s | 88 s |
| A swept, coarse | 30 mm, 15 mm on bodies 1, 2, 4 | 39,143 | 120,046 | 7,540 | 204 s | 43 s |
| A swept, full | 30 mm, 12 mm on bodies 1, 2, 4 | 55,967 | 153,976 | 7,540 | 280 s | 51 s |

Both swept meshes are inside the standard lane's limits (SPEC 10.4: an estimate of 300 s or
less) and under PaStiX's element limit as hexahedra count against it (M20.50). Case A's own
12 mm tet10 mesh is not: its estimate of 442 s is the heavy lane's. Each swept length is 3,770
hexahedra, 290 quads on its end ring (two through the wall, the circle's divisions held to the
wall's element size) in 13 layers along its 400 mm. Every check is met on all four runs: the
variant's own 17 of 17 on each tier, beside case A's 15 of 15 (the coarse run's 49 of 49 also
counts V-39's 14, whose shared faces go through the same code that applies the split steps, and
the ledger's 3; the full run's 35 of 35, the ledger's 3). The coarse tier was run again on the
branch with `main` c41a7c5 merged in (the checks before a run of M21.8 among it): the variant's
17 of 17 again, every value the same.

## Compared with tet10 and the hand values

At x = 450 mm under the shell (hand values: Lamé with closed ends, `../hand_checks.md` check 3):

| Stress (MPa) | Hand | Tet10, 15 mm | Tet10, 12 mm | Swept, coarse | Swept, full |
| --- | --- | --- | --- | --- | --- |
| Von Mises, outside | 51.109 | 50.226 (−1.73 %) | 50.184 (−1.81 %) | 50.182 (−1.81 %) | 50.184 (−1.81 %) |
| Hoop, outside | 59.016 | 58.167 (−1.44 %) | 58.132 (−1.50 %) | 58.154 (−1.46 %) | 58.157 (−1.46 %) |
| Axial, outside | 29.508 | 29.396 (−0.38 %) | 29.378 (−0.44 %) | 29.390 (−0.40 %) | 29.390 (−0.40 %) |
| Hoop, inside | 61.016 | 61.413 (+0.65 %) | 61.400 (+0.63 %) | 61.389 (+0.61 %) | 61.386 (+0.61 %) |

The swept shell reads within 0.1 % of the tet10 mesh at every check, and every reaction and
moment at the held end is exact (−569.487 kN, 3 kN, 5.9998 kN; −3.68, −8.8399, 0.3 kN·m) on both,
the balance closing to 2e-7 %. Since two hexahedra through the wall and one tetrahedron read the
same values, and neither moves from the coarse mesh to the full, the 1.5 % left against Lamé at
the outside hoop stress does not come from the elements through the wall. `../model.md`'s note
that one quadratic element through the wall reads it 2.4 % low is from M9.4's first runs;
`../hand_checks.md` measured 1.2 to 1.5 % since, as here.

## Classification lines at the junction (SPEC 19.5)

Both setups carry the same five stress classification lines (`spec.json`, M22.19, ADR-399), in
the ASME method with 47 points and the automatic frame, S = 150 MPa entered for the ratios:

| Line | From | To (mm) | Wall |
| --- | --- | --- | --- |
| Shell, far from the nozzle | (450, 0, −300) | (450, 0, −310) | shell, 10 mm, under the axis |
| Shell at the pad's edge, along the shell | (173, 0, 300) | (173, 0, 310) | shell, 8 mm past the pad |
| Shell at the pad's edge, round the shell | (0, 167.419, 248.939) | (0, 173, 257.237) | shell, 8 mm past the pad |
| Shell under the pad, at the nozzle | (91, 0, 300) | (91, 0, 310) | shell, 8 mm from the nozzle, ending on the bonded face |
| Nozzle above the pad | (75, 0, 328) | (83, 0, 328) | nozzle, 8 mm |

They were read on the coarse runs of 2026-12-24 (CalculiX 2.21, Gmsh 4.15.2, OpenCASCADE 7.8.1,
PaStiX), each solved with two load cases, "Pressure" (with its end thrusts) and "Piping load", and
their sum "All loads", by `apps/web/bench/junction-lines.ts`, which reads a line with the
Linearize card's own function. Von Mises stress of the linearised tensor, MPa, tet10 / swept:

| Load | Line | Membrane | Membrane + bending, start | Membrane + bending, end |
| --- | --- | --- | --- | --- |
| Pressure | Shell, far from the nozzle | 52.8 / 52.8 (0.0 %) | 52.6 / 52.6 (0.0 %) | 52.9 / 52.9 (0.0 %) |
| Pressure | Shell at the pad's edge, along the shell | 48.6 / 48.7 (0.3 %) | 63.3 / 63.6 (0.6 %) | 33.9 / 33.9 (−0.1 %) |
| Pressure | Shell at the pad's edge, round the shell | 53.7 / 53.5 (−0.4 %) | 13.4 / 13.1 (−2.2 %) | 103.9 / 103.6 (−0.3 %) |
| Pressure | Shell under the pad, at the nozzle | 81.9 / 82.8 (1.1 %) | 92.9 / 93.7 (0.9 %) | 70.8 / 71.9 (1.5 %) |
| Pressure | Nozzle above the pad | 51.5 / 52.2 (1.4 %) | 56.4 / 57.5 (2.0 %) | 46.7 / 47.2 (0.9 %) |
| Piping load | Shell, far from the nozzle | 0.5 / 0.5 (−1.0 %) | 1.6 / 1.6 (−0.6 %) | 1.7 / 1.7 (0.2 %) |
| Piping load | Shell at the pad's edge, along the shell | 15.4 / 15.3 (−1.1 %) | 25.4 / 25.2 (−1.0 %) | 16.8 / 16.8 (0.4 %) |
| Piping load | Shell at the pad's edge, round the shell | 23.4 / 23.5 (0.5 %) | 33.7 / 33.3 (−0.9 %) | 41.8 / 41.6 (−0.4 %) |
| Piping load | Shell under the pad, at the nozzle | 17.0 / 16.6 (−2.6 %) | 28.2 / 27.5 (−2.4 %) | 22.1 / 21.1 (−4.8 %) |
| Piping load | Nozzle above the pad | 54.0 / 54.6 (1.1 %) | 74.2 / 76.2 (2.7 %) | 79.3 / 78.8 (−0.7 %) |
| All loads | Shell, far from the nozzle | 52.7 / 52.7 (0.0 %) | 54.1 / 54.1 (0.0 %) | 51.3 / 51.3 (0.0 %) |
| All loads | Shell at the pad's edge, along the shell | 54.3 / 54.3 (−0.1 %) | 83.8 / 83.9 (0.2 %) | 25.5 / 25.3 (−0.9 %) |
| All loads | Shell at the pad's edge, round the shell | 63.8 / 63.8 (0.0 %) | 37.9 / 37.7 (−0.6 %) | 140.5 / 140.0 (−0.3 %) |
| All loads | Shell under the pad, at the nozzle | 86.1 / 87.5 (1.6 %) | 115.0 / 115.8 (0.7 %) | 57.9 / 60.0 (3.6 %) |
| All loads | Nozzle above the pad | 28.5 / 28.3 (−0.8 %) | 67.9 / 67.6 (−0.5 %) | 51.5 / 50.6 (−1.8 %) |

**Tet10 against swept.** The far line lies in hexahedra on one mesh and in tetrahedra on the
other, and reads the same to 0.1 MPa. The other four lie in tetrahedra on both, on meshes that
differ, and with all loads agree within 1.6 % on the membrane and 3.6 % (2.1 MPa) on membrane plus
bending. The largest difference in a load case alone is 4.8 % (1.0 MPa), under the pad at the
bonded face, 8 mm from the corner where the three bodies meet.

**Against Lamé.** With the pressure alone, 450 mm past the nozzle, MPa:

| Stress | Lamé, closed ends | Tet10 | Swept |
| --- | --- | --- | --- |
| Membrane, hoop | 60.00 | 60.00 | 60.00 |
| Membrane, axial | 29.51 | 29.51 | 29.51 |
| Membrane, through the wall | −0.98 | −0.98 | −0.98 |
| Bending at the outside, hoop | −1.00 | −1.00 | −1.00 |

These are the means of 36 lines, one every 10° round the shell. One line alone gives the membrane
within 0.25 MPa, but not the bending: from line to line the hoop bending at the outside runs from
−5.4 to 3.1 MPa, and on the case's own line under the axis it is 0.15 MPa. The open end lets the
shell go out of round about its one-sided opening, mostly in the third harmonic (3.0 MPa), which
bends the wall round the shell and leaves the mean at Lamé's value.

The table of the section before is of all loads, and there the piping load, which also pushes the
shell out of round (8.4 MPa of hoop bending in the second harmonic and 10.1 in the third), counts
for more and has the other sign. On the case's own line, hoop stress, MPa (tet10; the swept mesh
within 0.02):

| Load | Inside | Outside | Against Lamé's 59.02 at the outside |
| --- | --- | --- | --- |
| Pressure | 59.80 | 60.09 | +1.8 % |
| Piping load | 1.72 | −1.78 | −3.0 % |
| All loads | 61.52 | 58.31 | −1.2 % |

With all loads the mean of the 36 lines is still Lamé's: membrane 59.98 and bending −1.02 MPa on
tet10, 60.00 and −1.00 on the swept mesh, while the bending runs from −26 to 20 MPa from line to
line. This is where 1.2 of the 1.5 % left at the outside hoop stress comes from, and why no mesh
removes it. The rest is the check's own band, |y| ≤ 25 mm, whose mean of σyy is 0.3 % under the hoop
stress on the axis.

**Against Bijlaard's method.** The piping load alone at the pad's edge, 8 mm out, against
`../wrc_style.py`, whose stress at the outside and the inside is the membrane plus and minus the
bending (`../hand_checks.md`, section 4), MPa:

| Point | Part | Bijlaard | Tet10 | Swept |
| --- | --- | --- | --- | --- |
| A, along the shell | Membrane | −11.4 | −8.7 | −8.7 |
| A, along the shell | Bending, outside | −6.6 | −7.9 | −7.9 |
| A, round the shell | Membrane | −11.7 | 6.2 | 6.1 |
| A, round the shell | Bending, outside | −11.6 | −17.3 | −17.3 |
| C, along the shell | Membrane | 16.8 | 3.1 | 3.2 |
| C, along the shell | Bending, outside | 16.2 | 10.5 | 10.3 |
| C, round the shell | Membrane | 3.6 | 5.7 | 6.0 |
| C, round the shell | Bending, outside | 39.5 | 33.7 | 33.3 |

The bending has the same sign and order everywhere, and the largest, round the shell at C, is
within 16 %. The membrane part differs, at A round the shell in sign too, as section 4 found from
the surface stresses of its 12/6 mm run, whose half sum and half difference (A round the shell 6.4
and −17.0, C round the shell 6.4 and 32.1) are the lines' values within 1.7 MPa. The reasons are
the ones given there: a pad bonded to a shell with an opening against a load spread over a square
on a shell without one.

**What the lines warn of.** With all loads the shear stress τyz reaches 14 % of the largest von
Mises stress at the pad's edge round the shell, 11 % under the pad and 25 % in the nozzle's wall,
and on the swept mesh the through-thickness stress in the nozzle's wall turns back by 5 %: these
lines are close to a junction, where the stresses are not those of a shell alone, and the card
says so beside the numbers.

To read them again: solve each case with the two load cases and their sum, save the files the
script's header lists, one folder per run, then in `apps/web`:

```
python3 ../../verification/acceptance/A-nozzle-on-shell/wrc_style.py --json wrc.json
node --import ./bench/ts-paths.mjs --experimental-strip-types bench/junction-lines.ts TET10_DIR SWEPT_DIR wrc.json
```

## Elements through the thickness (SPEC 21.1 item 14)

The setup's "elements through the thickness" (`MeshSettings.throughThickness`, default 2) was
set to 1, 2 and 3, on this model at the coarse tier and on V-33 (V-01's thick tube, 20 mm wall,
swept) at 20 mm, where the element size alone would put one hexahedron through the wall.

| Model | Through the wall | Hexahedra | Nodes | Worst stress check | Displacements |
| --- | --- | --- | --- | --- | --- |
| V-33 at 20 mm | 1 | 285 | 2,090 | −8.7 % (τxy at 45°; von Mises −4.7 % at the bore, −6.3 % outside) | exact |
| V-33 at 20 mm | 2 | 1,140 | 6,574 | −2.1 % (τxy; von Mises −1.7 % at the bore) | exact |
| V-33 at 20 mm | 3 | 2,565 | 13,452 | −1.0 % (τxy; von Mises −0.9 % at the bore) | exact |
| Nozzle, coarse | 1 | 3,770 | 92,206 | −1.81 % (von Mises outside, as with 2) | reactions exact |
| Nozzle, coarse | 2 | 7,540 | 120,046 | −1.81 % | reactions exact |
| Nozzle, coarse | 3 | 22,620 | not run | refused before the run: about 173,000 weighted elements, over PaStiX's 148,000; SPOOLES or an iterative solver would take it | |

Two through the wall holds: one is too few where the stress varies through a thick wall (V-33's
Lamé stresses, the hoop stress falling from 26 MPa at the bore to 16 MPa at the outside, come
out 3.5 to 8.7 % short and fail its 3 % tolerances), while on the nozzle's thin shell, a
membrane state, one and two read the same. Three halves V-33's error again but triples the nozzle's hexahedra (the circle's divisions
follow the wall's element size) and takes the mesh past PaStiX's limit. The default stays 2, now
measured, and SPEC 21.1 item 14 is answered by this table.
