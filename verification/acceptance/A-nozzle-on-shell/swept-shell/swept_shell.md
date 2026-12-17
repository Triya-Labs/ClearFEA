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
