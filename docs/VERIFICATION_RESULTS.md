<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Written by `python -m harness.page` from verification/results/; do not edit. -->

# Verification results

These are the numbers ClearFEA computed for its verification cases: simple models with an analytical or published answer, run through the whole platform (upload, setup, meshing, CalculiX, result reading). For each check the table gives the reference value, the value ClearFEA computed, the difference and the tolerance the case allows. The cases show how closely the software reproduces known answers. They do not show how closely a particular model represents its part, and nothing here compares a result with a design code, standard or acceptance criterion.

How each case is built and where its reference values come from: [VERIFICATION.md](VERIFICATION.md) and the write-up linked under each case.

## Where these numbers come from

- **Verification cases**: the [phase-end run](https://github.com/Triya-Labs/ClearFEA/actions/runs/52117712604) on `main` at commit 0b04bf5, the release tag v0.11.0, on 2026-12-27 (`make verify` in GitHub Actions, ADR-037). Full tier; 59 cases, 720 of 720 checks within tolerance. Software: clearfea 0.11.0+0b04bf5, deckFormat 8, calculix 2.21, gmsh 4.15.2, occt 7.8.1.
- **Acceptance cases**: the [Live checks run](https://github.com/Triya-Labs/ClearFEA/actions/runs/39434864276) on `main` at commit ec3dd18 on 2026-10-20, against the live site https://clearfea.triyalabs.com on its standard solver machine (4 vCPU, 16 GB; ADR-095, ADR-104). The phase-end run does not run them. Full tier; 2 cases, 34 of 34 checks within tolerance. Software: clearfea 0.0.0+ec3dd185675ab368bf069b7c475efb753e1ec628, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1.

To produce the same tables: `VERIFY_TIER=full make verify` for the verification cases and `VERIFY_TIER=full CASES="A B" make verify` for the acceptance cases (verification/README.md).

## Verification cases

| Case | Mesh | Checks within tolerance |
| --- | --- | --- |
| [V-01 Thick cylinder, internal pressure](#v-01-thick-cylinder-internal-pressure) | 5 mm, 72088 elements, 114648 nodes | 16 of 16 |
| [V-02 Cantilever, end load](#v-02-cantilever-end-load) | 2.5 mm, 50985 elements, 78396 nodes | 9 of 9 |
| [V-03 Plate with central hole in tension](#v-03-plate-with-central-hole-in-tension) | 2.5 mm, 0.25 mm local, 14640 elements, 27842 nodes | 7 of 7 |
| [V-04 Remote force and moment on a stub](#v-04-remote-force-and-moment-on-a-stub) | 2 mm, 82356 elements, 121004 nodes | 11 of 11 |
| [V-05 Tank wall, hydrostatic pressure](#v-05-tank-wall-hydrostatic-pressure) | 5 mm, 38946 elements, 63582 nodes | 9 of 9 |
| [V-06 Thin rotating ring](#v-06-thin-rotating-ring) | 1.25 mm, 19356 elements, 33207 nodes | 11 of 11 |
| [V-07 Block on an elastic support](#v-07-block-on-an-elastic-support) | 5 mm, 9440 elements, 14988 nodes | 9 of 9 |
| [V-08 Bar with ends restrained, uniform temperature rise](#v-08-bar-with-ends-restrained-uniform-temperature-rise) | 2.5 mm, 13496 elements, 23121 nodes | 21 of 21 |
| [V-09 Symmetry model against full model (quarter tube)](#v-09-symmetry-model-against-full-model-quarter-tube) | 5 mm, 6377 elements, 10803 nodes | 13 of 13 |
| [V-10 Column under self-weight](#v-10-column-under-self-weight) | 12.7 mm, 25896 elements, 41153 nodes | 10 of 10 |
| [V-11 Two bonded blocks against one block (cantilever)](#v-11-two-bonded-blocks-against-one-block-cantilever) | 2.5 mm, 1.75 mm local, 80356 elements, 121379 nodes | 9 of 9 |
| [V-12 Bi-material bar in tension](#v-12-bi-material-bar-in-tension) | 2.5 mm, 1.5 mm local, 12527 elements, 21389 nodes | 14 of 14 |
| [V-13 Plane wall conduction](#v-13-plane-wall-conduction) | 2.5 mm, 42818 elements, 63020 nodes | 13 of 13 |
| [V-14 Cylinder wall conduction](#v-14-cylinder-wall-conduction) | 2.5 mm, 10127 elements, 16345 nodes | 10 of 10 |
| [V-15 Wall with convection on both sides](#v-15-wall-with-convection-on-both-sides) | 2.5 mm, 42818 elements, 63020 nodes | 10 of 10 |
| [V-16 Heated plate radiating to ambient](#v-16-heated-plate-radiating-to-ambient) | 2.5 mm, 19913 elements, 32662 nodes | 10 of 10 |
| [V-17 Slab with internal heat generation](#v-17-slab-with-internal-heat-generation) | 2.5 mm, 42818 elements, 63020 nodes | 12 of 12 |
| [V-18 Thick cylinder thermal stress](#v-18-thick-cylinder-thermal-stress) | 2.5 mm, 10127 elements, 16345 nodes | 16 of 16 |
| [V-19 Wall with temperature-dependent properties](#v-19-wall-with-temperature-dependent-properties) | 2.5 mm, 5252 elements, 8618 nodes | 19 of 19 |
| [V-20 Cantilever beam frequencies](#v-20-cantilever-beam-frequencies) | 3 mm, 19577 elements, 36937 nodes | 12 of 12 |
| [V-21 Fixed-fixed beam frequencies](#v-21-fixed-fixed-beam-frequencies) | 3 mm, 19577 elements, 36937 nodes | 7 of 7 |
| [V-22 Unrestrained body](#v-22-unrestrained-body) | 2 mm, 66677 elements, 113748 nodes | 12 of 12 |
| [V-23 NAFEMS LE10, thick plate under pressure](#v-23-nafems-le10-thick-plate-under-pressure) | 100 mm, 40 mm local, 41631 elements, 63848 nodes | 7 of 7 |
| [V-24 Bar stretched by a prescribed displacement](#v-24-bar-stretched-by-a-prescribed-displacement) | 2 mm, 10682 elements, 17747 nodes | 17 of 17 |
| [V-25 Tube in an elastic sleeve (curved elastic support)](#v-25-tube-in-an-elastic-sleeve-curved-elastic-support) | 5 mm, 6377 elements, 10803 nodes | 13 of 13 |
| [V-26 Bar in tension with first-order elements](#v-26-bar-in-tension-with-first-order-elements) | 2 mm, first order, 12839 elements, 3408 nodes | 10 of 10 |
| [V-27 Two-layer tube wall conduction](#v-27-two-layer-tube-wall-conduction) | 2.5 mm, 1 mm local, 86151 elements, 129384 nodes | 12 of 12 |
| [V-28 Tilted bar, axial force in a local coordinate system](#v-28-tilted-bar-axial-force-in-a-local-coordinate-system) | 2 mm, 12810 elements, 22107 nodes | 19 of 19 |
| [V-29 Tilted bar, prescribed displacement and self-weight in a local coordinate system](#v-29-tilted-bar-prescribed-displacement-and-self-weight-in-a-local-coordinate-system) | 2 mm, 12810 elements, 22107 nodes | 14 of 14 |
| [V-30 Tilted thick cylinder, results in cylindrical components](#v-30-tilted-thick-cylinder-results-in-cylindrical-components) | 5 mm, 72111 elements, 114729 nodes | 11 of 11 |
| [V-31 Bar in tension, two bonded halves](#v-31-bar-in-tension-two-bonded-halves) | 2.5 mm, 1.75 mm local, 20125 elements, 35350 nodes | 12 of 12 |
| [V-32 Thick cylinder under pressure, two bonded halves](#v-32-thick-cylinder-under-pressure-two-bonded-halves) | 4 mm, 2.5 mm local, 30212 elements, 52606 nodes | 16 of 16 |
| [V-33 Thick cylinder, internal pressure, swept hexahedra](#v-33-thick-cylinder-internal-pressure-swept-hexahedra) | 5 mm, 18000 elements, 86550 nodes | 14 of 14 |
| [V-34 Cantilever in bending, swept hexahedra](#v-34-cantilever-in-bending-swept-hexahedra) | 3 mm, 4005 elements, 23024 nodes | 10 of 10 |
| [V-35 Cantilever beam frequencies, swept hexahedra](#v-35-cantilever-beam-frequencies-swept-hexahedra) | 3 mm, 4005 elements, 23024 nodes | 13 of 13 |
| [V-36 Patch test on swept hexahedra](#v-36-patch-test-on-swept-hexahedra) | 5 mm, 1020 elements, 5006 nodes | 15 of 15 |
| [V-37 Plane wall conduction, swept hexahedra](#v-37-plane-wall-conduction-swept-hexahedra) | 2.5 mm, 9216 elements, 41025 nodes | 14 of 14 |
| [V-38 Hollow cylinder with convection, swept hexahedra](#v-38-hollow-cylinder-with-convection-swept-hexahedra) | 2.5 mm, 7296 elements, 33549 nodes | 12 of 12 |
| [V-39 Cantilever of two bodies sharing a face, end load](#v-39-cantilever-of-two-bodies-sharing-a-face-end-load) | 2.5 mm, 51642 elements, 79251 nodes | 14 of 14 |
| [V-40 NAFEMS LE1, elliptic membrane](#v-40-nafems-le1-elliptic-membrane) | 50 mm, 10 mm local, 80214 elements, 141610 nodes | 6 of 6 |
| [V-41 NAFEMS T1, membrane with a hot spot](#v-41-nafems-t1-membrane-with-a-hot-spot) | 0.5 mm, 135046 elements, 195403 nodes | 6 of 6 |
| [V-42 NAFEMS T4, plate cooled by convection](#v-42-nafems-t4-plate-cooled-by-convection) | 25 mm, 18716 elements, 30788 nodes | 5 of 5 |
| [V-43 NAFEMS FV52, thick square plate bending modes](#v-43-nafems-fv52-thick-square-plate-bending-modes) | 0.25 m, 18374 elements, 32615 nodes | 8 of 8 |
| [V-44 NAFEMS FV52, thick square plate in-plane modes](#v-44-nafems-fv52-thick-square-plate-in-plane-modes) | 0.25 m, 18374 elements, 32615 nodes | 10 of 10 |
| [V-45 NAFEMS LE11, cylinder, taper and sphere under a temperature field](#v-45-nafems-le11-cylinder-taper-and-sphere-under-a-temperature-field) | 50 mm, 42755 elements, 64887 nodes | 8 of 8 |
| [V-46 Stepped shaft in torsion, stacked sweep](#v-46-stepped-shaft-in-torsion-stacked-sweep) | 3 mm, 19613 elements, 84484 nodes | 11 of 11 |
| [V-47 Thick cylinder, internal pressure, revolved sweep](#v-47-thick-cylinder-internal-pressure-revolved-sweep) | 5 mm, 24525 elements, 117375 nodes | 14 of 14 |
| [V-48 Cylindrical support on a pressurised ring](#v-48-cylindrical-support-on-a-pressurised-ring) | 5 mm, 12664 elements, 21015 nodes | 13 of 13 |
| [V-49 Tank wall, pressure by formula](#v-49-tank-wall-pressure-by-formula) | 5 mm, 38946 elements, 63582 nodes | 9 of 9 |
| [V-50 Bearing load on two half lugs](#v-50-bearing-load-on-two-half-lugs) | 2 mm, 47941 elements, 78611 nodes | 13 of 13 |
| [V-51 Cantilever, line load on its end edge](#v-51-cantilever-line-load-on-its-end-edge) | 2.5 mm, 50097 elements, 77196 nodes | 8 of 8 |
| [V-52 L-bracket in blocks against tetrahedra](#v-52-l-bracket-in-blocks-against-tetrahedra) | 2.5 mm, 7936 elements, 39759 nodes | 11 of 11 |
| [V-53 Plane wall, heat flow on a face](#v-53-plane-wall-heat-flow-on-a-face) | 2.5 mm, 42818 elements, 63020 nodes | 12 of 12 |
| [V-54 Cantilever, forces on an edge and on vertices, accelerating](#v-54-cantilever-forces-on-an-edge-and-on-vertices-accelerating) | 2.5 mm, 50097 elements, 77196 nodes | 9 of 9 |
| [V-55 Cantilever, load cases and combinations](#v-55-cantilever-load-cases-and-combinations) | 2 mm, 47920 elements, 73656 nodes | 30 of 30 |
| [V-56 Thick sphere, internal pressure](#v-56-thick-sphere-internal-pressure) | 2.5 mm, 73314 elements, 106365 nodes | 20 of 20 |
| [V-57 Heated and pressed block, 24 loaded faces](#v-57-heated-and-pressed-block-24-loaded-faces) | 2.5 mm, 15070 elements, 23575 nodes | 19 of 19 |
| [V-58 Round cantilever, bending, twisting and stretching frequencies](#v-58-round-cantilever-bending-twisting-and-stretching-frequencies) | 4 mm, 12250 elements, 21305 nodes | 11 of 11 |
| [V-59 NAFEMS FV16, cantilevered thin square plate](#v-59-nafems-fv16-cantilevered-thin-square-plate) | 0.125 m, 11280 elements, 80068 nodes | 11 of 11 |

### V-01 Thick cylinder, internal pressure

Mesh 5 mm, 72088 elements, 114648 nodes; 53 s from upload to result. Reference values: [reference.md](../verification/cases/V-01-thick-cylinder/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Hoop-dominated von Mises stress at the bore | 32.187 MPa | 32.06 MPa (931 vertices) | -0.40 % | 1 % | yes |
| von Mises stress at the outside | 16 MPa | 15.975 MPa (1411 vertices) | -0.16 % | 1 % | yes |
| Radial displacement of the bore | 0.0058 mm | 0.0057998 mm (931 vertices) | -0.00 % | 0.5 % | yes |
| Radial displacement of the outside | 0.0048 mm | 0.0047999 mm (1411 vertices) | -0.00 % | 0.5 % | yes |
| Hoop stress at the bore is σ1 | 26 MPa | 26.001 MPa (931 vertices) | +0.01 % | 1 % | yes |
| Hoop stress at the outside is σ1 | 16 MPa | 16.001 MPa (1411 vertices) | +0.01 % | 1 % | yes |
| Shear stress τxy at 45 degrees on the bore | -18 MPa | -17.914 MPa (56 vertices) | -0.48 % | 1 % | yes |
| Shear strain εxy at 45 degrees on the bore (tensor, γxy / 2) | -117 µε | -116.44 µε (56 vertices) | -0.48 % | 1 % | yes |
| Tresca stress at the bore is σθ − σr | 36 MPa | 35.838 MPa (931 vertices) | -0.45 % | 1 % | yes |
| Maximum shear stress at the outside is σθ / 2 | 8 MPa | 7.9947 MPa (1411 vertices) | -0.07 % | 1 % | yes |
| Equivalent strain at the bore is von Mises over 3G | 139.48 µε | 138.93 µε (931 vertices) | -0.40 % | 1 % | yes |
| Reactions balance the applied load | applied -4.4448e-11, 1.0989e-11, 5.6066e-15 N | reactions -8.8339e-05, -6.4007e-06, 0.00058754 N | 0.0000 % of 7.5389e+05 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 7.9e-08 %, moment 1.2e-08 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 33 s, counted True, listed [33] |   |   | yes |

### V-02 Cantilever, end load

Mesh 2.5 mm, 50985 elements, 78396 nodes; 39 s from upload to result. Reference values: [reference.md](../verification/cases/V-02-cantilever/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | in | in |   | equal | yes |
| Tip deflection (mean over the free end) | -0.064313 in | -0.063851 in (633 vertices) | -0.72 % | 1.5 % | yes |
| Bending stress on top at mid-length | 13500 psi | 13495 psi (252 vertices) | -0.04 % | 0.5 % | yes |
| Bending stress underneath at mid-length | 13500 psi | 13497 psi (259 vertices) | -0.02 % | 0.5 % | yes |
| Clamp carries the end load | 500 lbf | 500 lbf (support fixed-1) | -0.00 % | 0.1 % | yes |
| Reactions balance the applied load | applied 0, -2224.1, 0 N | reactions 0.00016064, 2224.1, 8.4493e-05 N | 0.0000 % of 2224.1 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 8.2e-06 %, moment 7.4e-07 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 22 s, counted True, listed [22] |   |   | yes |

### V-03 Plate with central hole in tension

Mesh 2.5 mm, 0.25 mm local, 14640 elements, 27842 nodes; 21 s from upload to result. Reference values: [reference.md](../verification/cases/V-03-plate-with-hole/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Peak stress at the side of the hole (Kt sigma, Kt = 3.025) | 302.5 MPa | 303.6 MPa (21 vertices) | +0.36 % | 1 % | yes |
| Uniform stress at the pulled end (F / A) | 100 MPa | 99.995 MPa (203 vertices) | -0.01 % | 0.5 % | yes |
| Reactions balance the applied load | applied 12500, 0, 0 N | reactions -12500, 1.2977e-06, 1.1567e-08 N | 0.0000 % of 12500 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 7e-07 %, moment 1.7e-08 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 6 s, counted True, listed [6] |   |   | yes |

### V-04 Remote force and moment on a stub

Mesh 2 mm, 82356 elements, 121004 nodes; 64 s from upload to result. Reference values: [reference.md](../verification/cases/V-04-remote-load/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Clamp carries the axial force | -6 kN | -6 kN (support clamp) | +0.00 % | 0.1 % | yes |
| Clamp's moment about its centre, torque | -120 N·m | -120 N·m (support clamp) | +0.00 % | 0.1 % | yes |
| Clamp's moment about its centre, bending with the point's lever | -127.79 N·m | -127.79 N·m (support clamp) | -0.00 % | 0.1 % | yes |
| Bending, torsion and tension on top (y = +R) | 55.811 MPa | 55.79 MPa (159 vertices) | -0.04 % | 0.5 % | yes |
| Bending, torsion and tension underneath (y = -R) | 68.933 MPa | 68.892 MPa (157 vertices) | -0.06 % | 0.5 % | yes |
| Torsion and tension on the side (z = +R, no bending) | 40.114 MPa | 40.163 MPa (181 vertices) | +0.12 % | 0.5 % | yes |
| Reactions balance the applied load | applied 6000, 0, 0 N | reactions -6000, -5.4449e-05, 4.188e-05 N | 0.0000 % of 6000 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 3.8e-07 %, moment 4.6e-08 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 42 s, counted True, listed [42] |   |   | yes |

### V-05 Tank wall, hydrostatic pressure

Mesh 5 mm, 38946 elements, 63582 nodes; 39 s from upload to result. Reference values: [reference.md](../verification/cases/V-05-tank-wall/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Base carries the water's push (ρ g b H²/2) | -78.453 N | -78.453 N (support base) | -0.00 % | 0.1 % | yes |
| Bending stress on the dry side at z = 100 mm | 661.95 kPa | 661.69 kPa (209 vertices) | -0.04 % | 0.5 % | yes |
| Bending stress on the dry side at z = 200 mm | 196.13 kPa | 195.94 kPa (213 vertices) | -0.10 % | 0.5 % | yes |
| Top of the wall moves away from the water | 0.094323 mm | 0.094322 mm (469 vertices) | -0.00 % | 0.5 % | yes |
| Reactions balance the applied load | applied 0, 78.453, 0 N | reactions 7.84e-10, -78.453, -9.4618e-06 N | 0.0000 % of 78.453 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 1.2e-05 %, moment 1.5e-06 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 22 s, counted True, listed [22] |   |   | yes |

### V-06 Thin rotating ring

Mesh 1.25 mm, 19356 elements, 33207 nodes; 24 s from upload to result. Reference values: [reference.md](../verification/cases/V-06-rotating-ring/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Hoop stress outside, r = b | 72.591 MPa | 72.591 MPa (2841 vertices) | +0.00 % | 0.5 % | yes |
| Hoop stress inside, r = a | 83.223 MPa | 83.221 MPa (2573 vertices) | -0.00 % | 0.5 % | yes |
| Radial growth outside (b σθ/E) | 0.034567 mm | 0.034567 mm (2841 vertices) | -0.00 % | 0.5 % | yes |
| Radial growth inside (a σθ/E) | 0.035667 mm | 0.035666 mm (2573 vertices) | -0.00 % | 0.5 % | yes |
| Hoop force across the cut x = 0 | -3.8882 kN | -3.8882 kN (support cut-x) | -0.00 % | 0.1 % | yes |
| Hoop force across the cut y = 0 | -3.8882 kN | -3.8882 kN (support cut-y) | -0.00 % | 0.1 % | yes |
| Reactions balance the applied load | applied 3888.2, 3888.2, 0 N | reactions -3888.2, -3888.2, 1.4827e-08 N | 0.0003 % of 6107.5 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 3.6e-07 %, moment 3.3e-07 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 9 s, counted True, listed [9] |   |   | yes |

### V-07 Block on an elastic support

Mesh 5 mm, 9440 elements, 14988 nodes; 18 s from upload to result. Reference values: [reference.md](../verification/cases/V-07-elastic-block/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Base settles by F / (k A) | -1.842 mm | -1.842 mm (1209 vertices) | +0.00 % | 0.1 % | yes |
| Top moves by F / (k A) + F H / (E A) | -2.242 mm | -2.242 mm (1209 vertices) | +0.00 % | 0.1 % | yes |
| Uniform compression F / A | 1 MPa | 0.99999 MPa (521 vertices) | -0.00 % | 0.1 % | yes |
| Foundation carries the force | 6 kN | 6 kN (support foundation) | -0.00 % | 0.1 % | yes |
| Reactions balance the applied load | applied 0, 0, -6000 N | reactions 7.3265e-11, -1.8986e-11, 6000 N | 0.0000 % of 6000 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 1.5e-05 %, moment 6.9e-06 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 4 s, counted True, listed [4] |   |   | yes |

### V-08 Bar with ends restrained, uniform temperature rise

Mesh 2.5 mm, 13496 elements, 23121 nodes; 20 s from upload to result. Reference values: [reference.md](../verification/cases/V-08-heated-bar/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Uniform axial stress E alpha dT (von Mises) | 116.97 MPa | 116.97 MPa (1841 vertices) | -0.00 % | 0.1 % | yes |
| Start pushes the bar towards +x with E alpha dT A | 23.394 kN | 23.394 kN (support start) | +0.00 % | 0.1 % | yes |
| End pushes the bar towards -x with E alpha dT A | -23.394 kN | -23.394 kN (support end) | +0.00 % | 0.1 % | yes |
| Side grows by (1 + nu) alpha dT b | 0.01521 mm | 0.01521 mm (1841 vertices) | +0.00 % | 0.1 % | yes |
| Top grows by (1 + nu) alpha dT h | 0.007605 mm | 0.007605 mm (3381 vertices) | +0.00 % | 0.1 % | yes |
| Axial stress σxx is compression −E alpha dT | -116.97 MPa | -116.97 MPa (1841 vertices) | -0.00 % | 0.1 % | yes |
| Smallest principal stress is the axial compression | -116.97 MPa | -116.97 MPa (1841 vertices) | -0.00 % | 0.1 % | yes |
| Total strain across the width (1 + nu) alpha dT | 0.07605 % | 0.076049 % (1841 vertices) | -0.00 % | 0.1 % | yes |
| Total strain through the thickness (1 + nu) alpha dT | 760.5 µε | 760.49 µε (3381 vertices) | -0.00 % | 0.1 % | yes |
| Tresca stress is E alpha dT | 116.97 MPa | 116.97 MPa (1841 vertices) | -0.00 % | 0.1 % | yes |
| Maximum shear stress is E alpha dT / 2 | 58.485 MPa | 58.484 MPa (1841 vertices) | -0.00 % | 0.1 % | yes |
| Equivalent strain is 2/3 (1 + nu) alpha dT | 507 µε | 506.99 µε (1841 vertices) | -0.00 % | 0.1 % | yes |
| Thermal strain along the bar is alpha dT | 585 µε | 584.99 µε (1841 vertices) | -0.00 % | 0.1 % | yes |
| Thermal strain through the thickness is alpha dT | 585 µε | 584.99 µε (3381 vertices) | -0.00 % | 0.1 % | yes |
| Mechanical strain along the bar is −alpha dT | -585 µε | -584.99 µε (1841 vertices) | -0.00 % | 0.1 % | yes |
| Mechanical strain across the width is nu alpha dT | 175.5 µε | 175.5 µε (1841 vertices) | -0.00 % | 0.1 % | yes |
| Reactions balance the applied load | applied 0, 0, 0 N | reactions -1.0914e-11, 6.853e-11, -1.3505e-10 N | 0.0000 % of 46788 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 3.2e-13 %, moment 2.7e-13 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 6 s, counted True, listed [6] |   |   | yes |

### V-09 Symmetry model against full model (quarter tube)

Mesh 5 mm, 6377 elements, 10803 nodes; 17 s from upload to result. Reference values: [reference.md](../verification/cases/V-09-symmetry-tube/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| von Mises stress at the bore (full tube 32.1870 MPa) | 32.187 MPa | 32.078 MPa (1307 vertices) | -0.34 % | 1 % | yes |
| von Mises stress at the outside (full tube 16.0 MPa) | 16 MPa | 15.977 MPa (1879 vertices) | -0.14 % | 1 % | yes |
| Radial displacement of the bore (full tube 0.0058 mm) | 0.0058 mm | 0.0057998 mm (1307 vertices) | -0.00 % | 0.5 % | yes |
| Radial displacement of the outside (full tube 0.0048 mm) | 0.0048 mm | 0.0047999 mm (1879 vertices) | -0.00 % | 0.5 % | yes |
| Hoop force on the 30° plane, x | 20 kN | 20 kN (support cut-30) | -0.00 % | 0.2 % | yes |
| Hoop force on the 30° plane, y | -34.641 kN | -34.641 kN (support cut-30) | +0.00 % | 0.2 % | yes |
| Hoop force on the 120° plane, x | -34.641 kN | -34.641 kN (support cut-120) | +0.00 % | 0.2 % | yes |
| Hoop force on the 120° plane, y | -20 kN | -20 kN (support cut-120) | -0.00 % | 0.2 % | yes |
| Reactions balance the applied load | applied 14641, 54641, 8.8818e-16 N | reactions -14641, -54641, -1.4746e-07 N | 0.0000 % of 62825 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 4.2e-07 %, moment 2.6e-07 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 3 s, counted True, listed [3] |   |   | yes |

### V-10 Column under self-weight

Mesh 12.7 mm, 25896 elements, 41153 nodes; 27 s from upload to result. Reference values: [reference.md](../verification/cases/V-10-self-weight/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | in | in |   | equal | yes |
| Node values served per field match nodes.bin | 9 fields | 41153 nodes | equal | equal | yes |
| Base carries the weight (ρ g A h) | 181.76 lbf | 181.76 lbf (support base) | -0.00 % | 0.1 % | yes |
| Axial stress at mid-height (ρ g h/2) | 5.68 psi | 5.6782 psi (179 vertices) | -0.03 % | 0.5 % | yes |
| Axial stress inside at quarter height (ρ g 3h/4) | -8.52 psi | -8.5179 psi (1075 nodes inside) | -0.02 % | 0.5 % | yes |
| Top shortens by ρ g h²/(2E) | -7.8324e-06 in | -7.8324e-06 in (357 vertices) | +0.00 % | 0.5 % | yes |
| Reactions balance the applied load | applied 0, 0, -808.51 N | reactions 7.6308e-12, -2.3447e-12, 808.51 N | 0.0000 % of 808.51 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 9.8e-07 %, moment 4.6e-08 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 12 s, counted True, listed [12] |   |   | yes |

### V-11 Two bonded blocks against one block (cantilever)

Mesh 2.5 mm, 1.75 mm local, 80356 elements, 121379 nodes; 63 s from upload to result. Reference values: [reference.md](../verification/cases/V-11-bonded-blocks/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | in | in |   | equal | yes |
| Tip deflection (mean over the free end) | -0.064313 in | -0.063861 in (633 vertices) | -0.70 % | 1.5 % | yes |
| Bending stress on top at mid-length, 2 in past the bond | 13500 psi | 13486 psi (263 vertices) | -0.10 % | 0.5 % | yes |
| Bending stress underneath at mid-length, 2 in past the bond | 13500 psi | 13508 psi (257 vertices) | +0.06 % | 0.5 % | yes |
| Clamp carries the end load through the bond | 500 lbf | 500 lbf (support fixed-1) | -0.00 % | 0.1 % | yes |
| Reactions balance the applied load | applied 0, -2224.1, 0 N | reactions -0.00030594, 2224.1, 1.4115e-05 N | 0.0000 % of 2224.1 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 1.4e-05 %, moment 1.4e-06 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 42 s, counted True, listed [42] |   |   | yes |

### V-12 Bi-material bar in tension

Mesh 2.5 mm, 1.5 mm local, 12527 elements, 21389 nodes; 23 s from upload to result. Reference values: [reference.md](../verification/cases/V-12-bimaterial-bar/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Normal stress σxx along body 1 (F / A) | 50 MPa | 49.998 MPa (929 vertices) | -0.00 % | 0.1 % | yes |
| Normal stress σxx along body 2 (F / A) | 50 MPa | 50.005 MPa (1391 vertices) | +0.01 % | 0.1 % | yes |
| von Mises stress along body 2, top | 7.2519 ksi | 7.2527 ksi (1395 vertices) | +0.01 % | 0.1 % | yes |
| Axial strain in body 1 (σ / E1) | 250 µε | 249.99 µε (929 vertices) | -0.00 % | 0.1 % | yes |
| Axial strain in body 2 (σ / E2) | 714.29 µε | 714.35 µε (1391 vertices) | +0.01 % | 0.1 % | yes |
| End moved by σ (L1 / E1 + L2 / E2) | 0.067857 mm | 0.067858 mm (265 vertices) | +0.00 % | 0.1 % | yes |
| Body 1 side contracts (−ν1 σ / E1 · 10 mm) | -0.00075 mm | -0.00075 mm (929 vertices) | +0.00 % | 0.1 % | yes |
| Body 2 side contracts alike (−ν2 σ / E2 · 10 mm) | -0.00075 mm | -0.00074998 mm (1391 vertices) | -0.00 % | 0.1 % | yes |
| Start holds the end load | -5 kN | -5 kN (support start) | -0.00 % | 0.1 % | yes |
| Reactions balance the applied load | applied 5000, 0, 0 N | reactions -5000, 9.904e-08, -7.2542e-07 N | 0.0000 % of 5000 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 1.2e-06 %, moment 7e-08 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 6 s, counted True, listed [6] |   |   | yes |

### V-13 Plane wall conduction

Mesh 2.5 mm, 42818 elements, 63020 nodes; 23 s from upload to result. Reference values: [reference.md](../verification/cases/V-13-plane-wall/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Hot face at 300 °F | 148.89 °C | 148.89 °C (2821 vertices) | +0.00 % | 0.01 % | yes |
| Cold face at 20 °C | 20 °C | 20 °C (2821 vertices) | -0.00 % | 0.01 % | yes |
| A quarter of the way through, Th − (Th − Tc) / 4 | 116.67 °C | 116.67 °C (2 vertices) | +0.00 % | 0.01 % | yes |
| Halfway through, the mean of Th and Tc | 84.444 °C | 84.444 °C (2 vertices) | -0.00 % | 0.01 % | yes |
| Three quarters of the way through, Tc + (Th − Tc) / 4 | 126 °F | 126 °F (2 vertices) | -0.00 % | 0.01 % | yes |
| Heat flux along x, k (Th − Tc) / L | 45964 BTU/(h·ft²) | 45963 BTU/(h·ft²) (1897 vertices) | -0.00 % | 0.01 % | yes |
| Heat flux magnitude at the cold face | 145 kW/m² | 145 kW/m² (2821 vertices) | -0.00 % | 0.01 % | yes |
| Heat in through the hot face, q A | 521.99 W | 521.99 W (load hot) | -0.00 % | 0.01 % | yes |
| Heat out through the cold face, − q A | -1781.1 BTU/h | -1781.1 BTU/h (load cold) | -0.00 % | 0.01 % | yes |
| The run's heat balance closes | heat in 521.99 W | heat out 521.99 W | 0.0000 % of 521.99 W | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 6 s, counted True, listed [6] |   |   | yes |

### V-14 Cylinder wall conduction

Mesh 2.5 mm, 10127 elements, 16345 nodes; 16 s from upload to result. Reference values: [reference.md](../verification/cases/V-14-cylinder-wall/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| A quarter of the way through, r = 45 mm | 349.91 K | 349.91 K (1 vertices) | +0.00 % | 0.1 % | yes |
| Halfway through, r = 50 mm | 55.973 °C | 55.972 °C (1 vertices) | -0.00 % | 0.1 % | yes |
| Three quarters of the way through, r = 55 mm | 98.902 °F | 98.902 °F (1 vertices) | +0.00 % | 0.1 % | yes |
| Radial heat flux halfway through, Q / ((π/2) r L) | 56289 BTU/(h·ft²) | 56284 BTU/(h·ft²) (1 vertices) | -0.01 % | 1 % | yes |
| Heat in through the bore, (π/2) k L ΔT / ln(b/a) | 278.93 W | 278.93 W (load bore) | +0.00 % | 0.2 % | yes |
| Heat out through the outside | -951.74 BTU/h | -951.74 BTU/h (load outside) | +0.00 % | 0.2 % | yes |
| The run's heat balance closes | heat in 278.93 W | heat out 278.93 W | 0.0000 % of 278.98 W | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 2 s, counted True, listed [2] |   |   | yes |

### V-15 Wall with convection on both sides

Mesh 2.5 mm, 42818 elements, 63020 nodes; 23 s from upload to result. Reference values: [reference.md](../verification/cases/V-15-convection-wall/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Hot surface, T∞1 − q/h1 | 181.76 °C | 181.76 °C (2821 vertices) | -0.00 % | 0.01 % | yes |
| Cold surface, T∞2 + q/h2 | 140.28 °F | 140.28 °F (2821 vertices) | +0.00 % | 0.01 % | yes |
| Halfway through, the mean of the surface temperatures | 120.96 °C | 120.96 °C (2 vertices) | +0.00 % | 0.01 % | yes |
| Heat flux along x, ΔT / (1/h1 + L/k + 1/h2) | 4.5602 kW/m² | 4.5601 kW/m² (1897 vertices) | -0.00 % | 0.01 % | yes |
| Heat in from the hot gas, q A | 16.417 W | 16.417 W (load hot) | +0.00 % | 0.01 % | yes |
| Heat out to the room air, − q A | -56.016 BTU/h | -56.016 BTU/h (load cold) | +0.00 % | 0.01 % | yes |
| The run's heat balance closes | heat in 16.417 W | heat out 16.417 W | 0.0001 % of 16.417 W | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 7 s, counted True, listed [7] |   |   | yes |

### V-16 Heated plate radiating to ambient

Mesh 2.5 mm, 19913 elements, 32662 nodes; 20 s from upload to result. Reference values: [reference.md](../verification/cases/V-16-radiating-plate/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Radiating front face, from εσ(T⁴ − T∞⁴) = q | 297 °C | 297 °C (4941 vertices) | +0.00 % | 0.01 % | yes |
| Heated back face, front + qL/k | 623.39 °F | 623.39 °F (4941 vertices) | +0.00 % | 0.01 % | yes |
| Heat flux at the radiating face, q | 1500 BTU/(h·ft²) | 1500 BTU/(h·ft²) (4941 vertices) | -0.00 % | 0.01 % | yes |
| Heat in from the heater, q A | 30.284 W | 30.284 W (load heater) | +0.00 % | 0.01 % | yes |
| Heat radiated to the room, − q A | -103.33 BTU/h | -103.33 BTU/h (load room) | +0.00 % | 0.01 % | yes |
| Heat flux and generation bring in what the setup gives | 30.284 W | 30.284 W | 0.0000 % of 30.284 W | 0.1 % | yes |
| The run's heat balance closes | heat in 30.284 W | heat out 30.284 W | 0.0000 % of 30.284 W | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 5 s, counted True, listed [5] |   |   | yes |

### V-17 Slab with internal heat generation

Mesh 2.5 mm, 42818 elements, 63020 nodes; 27 s from upload to result. Reference values: [reference.md](../verification/cases/V-17-heat-generation/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Centre, T0 + q‴L²/2k (L the half-thickness) | 183.33 °C | 183.33 °C (2 vertices) | -0.00 % | 0.01 % | yes |
| A quarter of the way through | 150 °C | 150 °C (2 vertices) | -0.00 % | 0.01 % | yes |
| Three quarters of the way through | 302 °F | 302 °F (2 vertices) | -0.00 % | 0.01 % | yes |
| Faces held at 50 °C | 122 °F | 122 °F (2821 vertices) | -0.00 % | 0.01 % | yes |
| Heat flux at the left face, − q‴ L | -200 kW/m² | -200 kW/m² (2821 vertices) | -0.00 % | 0.01 % | yes |
| Heat flux a quarter of the way through, − q‴ L / 2 | -100 kW/m² | -99.999 kW/m² (2 vertices) | -0.00 % | 0.01 % | yes |
| Heat out through the cooled faces, − q‴ V | -1.44 kW | -1.44 kW (load faces) | +0.00 % | 0.01 % | yes |
| Heat flux and generation bring in what the setup gives | 1440 W | 1440 W | 0.0000 % of 1440 W | 0.1 % | yes |
| The run's heat balance closes | heat in 1440 W | heat out 1440 W | 0.0000 % of 1440 W | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 10 s, counted True, listed [10] |   |   | yes |

### V-18 Thick cylinder thermal stress

Mesh 2.5 mm, 10127 elements, 16345 nodes; 20 s from upload to result. Reference values: [reference.md](../verification/cases/V-18-thermal-stress-cylinder/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Hoop stress at the bore, σθ(a) | -233.22 MPa | -233.18 MPa (17 vertices) | -0.02 % | 1 % | yes |
| Hoop stress at the outside, σθ(b) | 178.21 MPa | 178.29 MPa (17 vertices) | +0.04 % | 1 % | yes |
| Axial stress at the bore, σz(a) | -381.97 MPa | -382.01 MPa (1121 vertices) | +0.01 % | 1 % | yes |
| Axial stress at the outside, σz(b) | 29.463 MPa | 29.506 MPa (1565 vertices) | +0.14 % | 1 % | yes |
| von Mises stress at the bore | 333.48 MPa | 332.81 MPa (1121 vertices) | -0.20 % | 1 % | yes |
| von Mises stress at the outside | 165.46 MPa | 165.63 MPa (1565 vertices) | +0.10 % | 1 % | yes |
| Radial displacement of the bore | 0.038674 mm | 0.038675 mm (1121 vertices) | +0.00 % | 0.5 % | yes |
| Radial displacement of the outside | 0.058012 mm | 0.058012 mm (1565 vertices) | -0.00 % | 0.5 % | yes |
| Axial force on the end z = 0, Eα 2π Ib / 4 | 2.3365e+05 N | 2.3365e+05 N (support end-0) | +0.00 % | 0.5 % | yes |
| Heat in through the bore, (π/2) k L ΔT / ln(b/a) | 418.39 W | 418.39 W (load bore) | +0.00 % | 0.5 % | yes |
| The run's heat balance closes | heat in 418.39 W | heat out 418.39 W | 0.0000 % of 418.47 W | 0.1 % | yes |
| Reactions balance the applied load | applied 0, 0, 0 N | reactions 0.00043572, 0.00021855, 0.0014414 N | 0.0000 % of 5.5833e+05 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 2.7e-07 %, moment 1.2e-07 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 6 s, counted True, listed [6] |   |   | yes |

### V-19 Wall with temperature-dependent properties

Mesh 2.5 mm, 5252 elements, 8618 nodes; 17 s from upload to result. Reference values: [reference.md](../verification/cases/V-19-temperature-dependent-wall/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Heat flux, k at the mean temperature times ΔT / L | 421.8 kW/m² | 421.8 kW/m² (693 vertices) | -0.00 % | 0.1 % | yes |
| Heat in through the hot face, q A | 168.72 W | 168.72 W (load hot) | -0.00 % | 0.1 % | yes |
| Heat out through the cold face, − q A | -168.72 W | -168.72 W (load cold) | -0.00 % | 0.1 % | yes |
| A quarter of the way through | 291.75 °C | 291.75 °C (8 vertices) | -0.00 % | 0.1 % | yes |
| Halfway through, 16 K below the mean of the faces | 193.86 °C | 193.86 °C (10 vertices) | -0.00 % | 0.1 % | yes |
| Three quarters of the way through | 103.82 °C | 103.82 °C (9 vertices) | -0.00 % | 0.1 % | yes |
| Sideways stress at the hot face, − E ε / (1 − ν) at 400 °C | -1182.2 MPa | -1182.1 MPa (357 vertices) | -0.01 % | 0.5 % | yes |
| Sideways stress halfway through | -481.18 MPa | -481.1 MPa (10 vertices) | -0.02 % | 0.5 % | yes |
| Sideways stress three quarters of the way through | -177.41 MPa | -177.37 MPa (9 vertices) | -0.02 % | 0.5 % | yes |
| Sideways stress at the cold face, below the stress-free temperature | 98.451 MPa | 98.487 MPa (357 vertices) | +0.04 % | 0.5 % | yes |
| von Mises stress at the hot face, \|σ\| with σxx = 0 | 1182.2 MPa | 1182 MPa (357 vertices) | -0.02 % | 0.5 % | yes |
| Growth of the hot face, − ∫ ε (1 + ν) / (1 − ν) dx | -0.14525 mm | -0.14525 mm (357 vertices) | -0.00 % | 0.1 % | yes |
| Force on the wall y = 0, − H ∫ σ dx | 4.0199e+05 N | 4.0199e+05 N (support wall-y0) | +0.00 % | 0.1 % | yes |
| The run's heat balance closes | heat in 168.72 W | heat out 168.72 W | 0.0000 % of 168.72 W | 0.1 % | yes |
| Reactions balance the applied load | applied 0, 0, 0 N | reactions 4.266e-07, 0.0043845, 0.00032031 N | 0.0000 % of 1.6375e+06 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 2.7e-07 %, moment 7e-08 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 4 s, counted True, listed [4] |   |   | yes |

### V-20 Cantilever beam frequencies

Mesh 3 mm, 19577 elements, 36937 nodes; 25 s from upload to result. Reference values: [reference.md](../verification/cases/V-20-cantilever-frequencies/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| First bending mode in z, βL = 1.8751 | 10.192 Hz | 10.202 Hz (mode 1) | +0.0920 % | 0.3 % | yes |
| First bending mode in y, βL = 1.8751 | 20.385 Hz | 20.391 Hz (mode 2) | +0.0342 % | 0.3 % | yes |
| Second bending mode in z, βL = 4.6941 | 3832.4 cpm | 3834.2 cpm (mode 3) | +0.0458 % | 0.3 % | yes |
| Second bending mode in y, βL = 4.6941 | 127.75 Hz | 127.55 Hz (mode 4) | -0.1519 % | 0.3 % | yes |
| Third bending mode in z, βL = 7.8548 | 178.85 Hz | 178.8 Hz (mode 5) | -0.0268 % | 0.3 % | yes |
| First bending mode in z, shape at mid-span | 0.33952 1 | 0.33939 1 (81 vertices) | -0.04 % | 0.3 % | yes |
| First bending mode in y, shape at mid-span | 0.33952 1 | 0.33943 1 (37 vertices) | -0.03 % | 0.3 % | yes |
| Second bending mode in z, shape at mid-span | -0.71367 1 | -0.71356 1 (81 vertices) | -0.01 % | 0.3 % | yes |
| Modes found | 5 | 5 |   | equal | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 10 s, counted True, listed [10] |   |   | yes |

### V-21 Fixed-fixed beam frequencies

Mesh 3 mm, 19577 elements, 36937 nodes; 24 s from upload to result. Reference values: [reference.md](../verification/cases/V-21-clamped-beam-frequencies/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| First bending mode in z, βL = 4.7300 | 3891.4 cpm | 3896.5 cpm (mode 1) | +0.1314 % | 0.3 % | yes |
| First bending mode in y, βL = 4.7300 | 129.71 Hz | 129.53 Hz (mode 2) | -0.1395 % | 0.3 % | yes |
| Second bending mode in z, βL = 7.8532 | 178.78 Hz | 178.86 Hz (mode 3) | +0.0440 % | 0.3 % | yes |
| Modes found | 3 | 3 |   | equal | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 8 s, counted True, listed [8] |   |   | yes |

### V-22 Unrestrained body

Mesh 2 mm, 66677 elements, 113748 nodes; 74 s from upload to result. Reference values: [reference.md](../verification/cases/V-22-free-body-modes/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Rigid-body mode 1 near zero | 0 Hz | -0.0013181 Hz (mode 1) | -0.0020 % of mode 7 | 0.1 % of mode 7 | yes |
| Rigid-body mode 2 near zero | 0 Hz | -0.0009431 Hz (mode 2) | -0.0015 % of mode 7 | 0.1 % of mode 7 | yes |
| Rigid-body mode 3 near zero | 0 Hz | 0.0014839 Hz (mode 3) | +0.0023 % of mode 7 | 0.1 % of mode 7 | yes |
| Rigid-body mode 4 near zero | 0 Hz | 0.0017498 Hz (mode 4) | +0.0027 % of mode 7 | 0.1 % of mode 7 | yes |
| Rigid-body mode 5 near zero | 0 Hz | 0.0022347 Hz (mode 5) | +0.0034 % of mode 7 | 0.1 % of mode 7 | yes |
| Rigid-body mode 6 near zero | 0 Hz | 0.0030132 Hz (mode 6) | +0.0046 % of mode 7 | 0.1 % of mode 7 | yes |
| First elastic mode, free-free bending in z, βL = 4.7300 | 64.856 Hz | 64.833 Hz (mode 7) | -0.0350 % | 0.3 % | yes |
| Second elastic mode, free-free bending in y, βL = 4.7300 | 0.12971 kHz | 0.12953 kHz (mode 8) | -0.1435 % | 0.3 % | yes |
| Modes found | 8 | 8 |   | equal | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 55 s, counted True, listed [55] |   |   | yes |

### V-23 NAFEMS LE10, thick plate under pressure

Mesh 100 mm, 40 mm local, 41631 elements, 63848 nodes; 34 s from upload to result. Reference values: [reference.md](../verification/cases/V-23-thick-plate/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Hoop stress σyy at point D (NAFEMS target -5.38 MPa) | -5.38 MPa | -5.3854 MPa (1 vertices) | +0.10 % | 1 % | yes |
| Mid-plane line carries the whole pressure load, z (p × area = 5.4487 MN) | 5.4487 MN | 5.4487 MN (support mid-line) | -0.00 % | 0.1 % | yes |
| Reactions balance the applied load | applied 0, 0, -5.4484e+06 N | reactions 0.0049917, 0.066714, 5.4487e+06 N | 0.0048 % of 5.4484e+06 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 1.1e-06 %, moment 2.3e-07 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 18 s, counted True, listed [18] |   |   | yes |

### V-24 Bar stretched by a prescribed displacement

Mesh 2 mm, 10682 elements, 17747 nodes; 18 s from upload to result. Reference values: [reference.md](../verification/cases/V-24-stretched-bar/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | in | in |   | equal | yes |
| von Mises stress at the end (E ε) | 14.5 ksi | 14.5 ksi (265 vertices) | -0.00 % | 0.1 % | yes |
| von Mises stress along the side | 14.5 ksi | 14.5 ksi (1741 vertices) | -0.00 % | 0.1 % | yes |
| End moved by the prescribed 0.0508 mm | 0.002 in | 0.002 in (265 vertices) | +0.00 % | 0.1 % | yes |
| Side contracts in y (−ν ε y) | -7.25e-05 in | -7.25e-05 in (1741 vertices) | -0.00 % | 0.1 % | yes |
| Side contracts in z (−ν ε z) | -7.25e-05 in | -7.25e-05 in (1741 vertices) | -0.00 % | 0.1 % | yes |
| Force needed at the end (σ A) | 3.625 kip | 3.625 kip (support end) | +0.00 % | 0.1 % | yes |
| Force at the start | -3.625 kip | -3.625 kip (support start) | -0.00 % | 0.1 % | yes |
| Normal stress σxx along the side (E ε) | 14.5 ksi | 14.5 ksi (1741 vertices) | -0.00 % | 0.1 % | yes |
| Largest principal stress along the side is σxx | 14.5 ksi | 14.5 ksi (1741 vertices) | -0.00 % | 0.1 % | yes |
| Axial strain along the side (δ / L) | 500 µε | 500 µε (1741 vertices) | -0.00 % | 0.1 % | yes |
| Lateral strain along the side (−ν ε) | -0.000145 in/in | -0.000145 in/in (1741 vertices) | -0.00 % | 0.1 % | yes |
| Safety factor against yield along the side (Sy / σvm) | 2.4828 1 | 2.4828 1 (1741 vertices) | -0.00 % | 0.1 % | yes |
| Reactions balance the applied load | applied 0, 0, 0 N | reactions 0.00016, -5.334e-12, 2.0003e-10 N | 0.0000 % of 32250 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 5e-07 %, moment 3.9e-08 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 4 s, counted True, listed [4] |   |   | yes |

### V-25 Tube in an elastic sleeve (curved elastic support)

Mesh 5 mm, 6377 elements, 10803 nodes; 17 s from upload to result. Reference values: [reference.md](../verification/cases/V-25-tube-in-elastic-sleeve/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| von Mises stress at the bore | 26.057 MPa | 25.966 MPa (1307 vertices) | -0.35 % | 1 % | yes |
| von Mises stress at the outside | 12.35 MPa | 12.329 MPa (1879 vertices) | -0.17 % | 1 % | yes |
| Radial displacement of the bore | 0.0045152 mm | 0.0045151 mm (1307 vertices) | -0.00 % | 0.5 % | yes |
| Radial displacement of the outside | 0.0035688 mm | 0.0035687 mm (1879 vertices) | -0.00 % | 0.5 % | yes |
| Foundation's push on the outside, x | -3.9188 kN | -3.9193 kN (support sleeve) | +0.01 % | 0.5 % | yes |
| Foundation's push on the outside, y | -14.625 kN | -14.627 kN (support sleeve) | +0.01 % | 0.5 % | yes |
| Hoop force on the 30° plane, y | -25.369 kN | -25.368 kN (support cut-30) | -0.01 % | 0.5 % | yes |
| Hoop force on the 120° plane, x | -25.369 kN | -25.368 kN (support cut-120) | -0.01 % | 0.5 % | yes |
| Reactions balance the applied load | applied 14641, 54641, 8.8818e-16 N | reactions -14641, -54641, -1.0214e-07 N | 0.0000 % of 62825 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 3.1e-07 %, moment 2e-07 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 3 s, counted True, listed [3] |   |   | yes |

### V-26 Bar in tension with first-order elements

Mesh 2 mm, first order, 12839 elements, 3408 nodes; 15 s from upload to result. Reference values: [reference.md](../verification/cases/V-26-first-order-bar/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Uniform axial stress F / A (von Mises) | 44.482 MPa | 44.482 MPa (710 vertices) | +0.00 % | 0.1 % | yes |
| End moves by F L / (E A) | 0.00508 in | 0.00508 in (45 vertices) | +0.00 % | 0.1 % | yes |
| Side contracts in y (−ν ε y) | -0.002129 mm | -0.002129 mm (710 vertices) | +0.00 % | 0.1 % | yes |
| Side contracts in z (−ν ε z) | -0.002129 mm | -0.002129 mm (709 vertices) | +0.00 % | 0.1 % | yes |
| The start holds the pull | -1000 lbf | -1000 lbf (support start) | +0.00 % | 0.1 % | yes |
| Reactions balance the applied load | applied 4448.2, 0, 0 N | reactions -4448.2, -1.5023e-10, -2.4684e-12 N | 0.0000 % of 4448.2 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 2.4e-06 %, moment 1.3e-07 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 2 s, counted True, listed [2] |   |   | yes |

### V-27 Two-layer tube wall conduction

Mesh 2.5 mm, 1 mm local, 86151 elements, 129384 nodes; 54 s from upload to result. Reference values: [reference.md](../verification/cases/V-27-two-layer-tube/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Inner layer halfway through, r = 45 mm | 178.74 °C | 178.74 °C (1 vertices) | +0.00 % | 0.1 % | yes |
| Bond, inner layer's side, r = 50 mm | 432.87 K | 432.86 K (1 vertices) | -0.00 % | 0.1 % | yes |
| Bond, outer layer's side, r = 50 mm | 319.49 °F | 319.48 °F (1 vertices) | -0.00 % | 0.1 % | yes |
| Outer layer, r = 54 mm | 113.4 °C | 113.4 °C (1 vertices) | -0.00 % | 0.1 % | yes |
| Radial heat flux in the inner layer, r = 45 mm, Q / ((π/2) r L) | 2.0059e+05 W/m² | 2.0062e+05 W/m² (1 vertices) | +0.01 % | 1 % | yes |
| Radial heat flux in the outer layer, r = 54 mm | 1.6716e+05 W/m² | 1.6716e+05 W/m² (1 vertices) | +0.00 % | 1 % | yes |
| Heat in through the bore, (π/2) L ΔT / (ln(r1/a)/k1 + ln(b/r1)/k2) | 283.58 W | 283.57 W (load bore) | -0.00 % | 0.2 % | yes |
| Heat out through the outside, all of it across the bond | -967.61 BTU/h | -967.59 BTU/h (load outside) | -0.00 % | 0.2 % | yes |
| The run's heat balance closes | heat in 283.57 W | heat out 283.57 W | 0.0000 % of 283.61 W | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 32 s, counted True, listed [32] |   |   | yes |

### V-28 Tilted bar, axial force in a local coordinate system

Mesh 2 mm, 12810 elements, 22107 nodes; 19 s from upload to result. Reference values: [reference.md](../verification/cases/V-28-tilted-bar-force/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Uniform axial stress F / A (von Mises) | 44.482 MPa | 44.482 MPa (2627 vertices) | -0.00 % | 0.1 % | yes |
| Largest principal stress is the axial stress | 44.482 MPa | 44.482 MPa (2627 vertices) | -0.00 % | 0.1 % | yes |
| Global σxx = σ e1x² | 33.362 MPa | 33.361 MPa (2627 vertices) | -0.00 % | 0.1 % | yes |
| Global σyy = σ e1y² | 9.1343 MPa | 9.1343 MPa (2627 vertices) | -0.00 % | 0.1 % | yes |
| Global σzz = σ e1z² | 1.9862 MPa | 1.9862 MPa (2627 vertices) | -0.00 % | 0.1 % | yes |
| Global σxy = σ e1x e1y | 17.457 MPa | 17.457 MPa (2627 vertices) | -0.00 % | 0.1 % | yes |
| Global σyz = σ e1y e1z | 4.2594 MPa | 4.2594 MPa (2627 vertices) | -0.00 % | 0.1 % | yes |
| Global σzx = σ e1z e1x | 8.1402 MPa | 8.1401 MPa (2627 vertices) | -0.00 % | 0.1 % | yes |
| End corner moves along the bar, global x | 0.11174 mm | 0.11175 mm (1 vertices) | +0.00 % | 0.1 % | yes |
| End corner moves along the bar, global y | 0.058472 mm | 0.058471 mm (1 vertices) | -0.00 % | 0.1 % | yes |
| End corner moves along the bar, global z | 0.027266 mm | 0.027266 mm (1 vertices) | -0.00 % | 0.1 % | yes |
| Start reaction, global x (−F e1x) | -866.02 lbf | -866.03 lbf (support start) | +0.00 % | 0.1 % | yes |
| Start reaction, global y (−F e1y) | -453.15 lbf | -453.15 lbf (support start) | -0.00 % | 0.1 % | yes |
| Start reaction, global z (−F e1z) | -211.31 lbf | -211.31 lbf (support start) | +0.00 % | 0.1 % | yes |
| Reactions balance the applied load | applied 3852.3, 2015.7, 939.95 N | reactions -3852.3, -2015.7, -939.95 N | 0.0000 % of 4448.2 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 2.7e-07 %, moment 6e-08 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 5 s, counted True, listed [5] |   |   | yes |

### V-29 Tilted bar, prescribed displacement and self-weight in a local coordinate system

Mesh 2 mm, 12810 elements, 22107 nodes; 21 s from upload to result. Reference values: [reference.md](../verification/cases/V-29-tilted-bar-weight/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Start reaction, global x (−σ(0) A e1x) | -9326.9 N | -9326.9 N (support start) | -0.00 % | 0.1 % | yes |
| Start reaction, global y (−σ(0) A e1y) | -4880.4 N | -4880.4 N (support start) | -0.00 % | 0.1 % | yes |
| Start reaction, global z (−σ(0) A e1z) | -2275.8 N | -2275.8 N (support start) | +0.00 % | 0.1 % | yes |
| End reaction, global x (σ(L) A e1x) | 7993.6 N | 7993.6 N (support end) | -0.00 % | 0.1 % | yes |
| End reaction, global y (σ(L) A e1y) | 4182.7 N | 4182.7 N (support end) | +0.00 % | 0.1 % | yes |
| End reaction, global z (σ(L) A e1z) | 1950.4 N | 1950.4 N (support end) | +0.00 % | 0.1 % | yes |
| End corner moved 0.1 mm along the bar, global x | 0.086602 mm | 0.086603 mm (1 vertices) | +0.00 % | 0.1 % | yes |
| End corner moved 0.1 mm along the bar, global y | 0.045315 mm | 0.045315 mm (1 vertices) | -0.00 % | 0.1 % | yes |
| End corner moved 0.1 mm along the bar, global z | 0.021131 mm | 0.021131 mm (1 vertices) | -0.00 % | 0.1 % | yes |
| Reactions balance the applied load | applied 1333.4, 697.7, 325.34 N | reactions -1333.4, -697.7, -325.34 N | 0.0000 % of 1539.6 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 2.3e-06 %, moment 6.4e-08 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 7 s, counted True, listed [7] |   |   | yes |

### V-30 Tilted thick cylinder, results in cylindrical components

Mesh 5 mm, 72111 elements, 114729 nodes; 51 s from upload to result. Reference values: [reference.md](../verification/cases/V-30-tilted-thick-cylinder/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Hoop stress σθθ at the bore | 26 MPa | 26.001 MPa (3068 vertices) | +0.00 % | 1 % | yes |
| Hoop stress σθθ at the outside | 16 MPa | 16.003 MPa (119 vertices) | +0.02 % | 1 % | yes |
| Radial displacement ur of the bore | 0.0058 mm | 0.0057996 mm (3068 vertices) | -0.01 % | 0.5 % | yes |
| Radial displacement ur of the outside | 0.0048 mm | 0.0047998 mm (119 vertices) | -0.00 % | 0.5 % | yes |
| Hoop-dominated von Mises stress at the bore (the same in every system) | 32.187 MPa | 32.058 MPa (3068 vertices) | -0.40 % | 1 % | yes |
| Normal stress σxx along the system's x axis, on the outside where its y axis points (σθθ) | 16 MPa | 15.954 MPa (17 vertices) | -0.29 % | 1 % | yes |
| Reactions balance the applied load | applied 8.6082e-11, 0.0002389, -0.00043037 N | reactions -0.00019513, -0.00019271, -0.00080138 N | 0.0000 % of 7.5389e+05 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 1.1e-07 %, moment 2.4e-08 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 32 s, counted True, listed [32] |   |   | yes |

### V-31 Bar in tension, two bonded halves

Mesh 2.5 mm, 1.75 mm local, 20125 elements, 35350 nodes; 30 s from upload to result. Reference values: [reference.md](../verification/cases/V-31-bonded-bar/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Bodies swept with 20-node hexahedra | 1 of 1 | 1 of 1 (1,280 hexahedra) |   | all | yes |
| Axial stress in the first half, away from the bond | 50 MPa | 49.998 MPa (225 vertices) | -0.00 % | 1 % | yes |
| Axial stress in the second half, away from the bond | 50 MPa | 49.999 MPa (675 vertices) | -0.00 % | 1 % | yes |
| Side of the first half contracts (−ν ε y) | -0.0015 mm | -0.0015 mm (225 vertices) | -0.00 % | 1 % | yes |
| Side of the second half contracts (−ν ε y) | -0.0015 mm | -0.0015 mm (675 vertices) | +0.00 % | 1 % | yes |
| End stretched by σ L / E | 0.025 mm | 0.025001 mm (745 vertices) | +0.00 % | 0.5 % | yes |
| The start carries the pull through the bond | -20 kN | -20 kN (support symmetry) | -0.00 % | 0.1 % | yes |
| Reactions balance the applied load | applied 20000, 0, 0 N | reactions -20000, -1.8247e-06, 5.1389e-07 N | 0.0000 % of 20000 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 1.1e-05 %, moment 1.9e-06 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 12 s, counted True, listed [12] |   |   | yes |

### V-32 Thick cylinder under pressure, two bonded halves

Mesh 4 mm, 2.5 mm local, 30212 elements, 52606 nodes; 44 s from upload to result. Reference values: [reference.md](../verification/cases/V-32-bonded-tube/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Bodies swept with 20-node hexahedra | 1 of 1 | 1 of 1 (1,984 hexahedra) |   | all | yes |
| Hoop stress at the bore of the first half is σ1 | 228.21 MPa | 227.85 MPa (380 vertices) | -0.15 % | 1 % | yes |
| Hoop stress at the bore of the second half is σ1 | 228.21 MPa | 228.21 MPa (938 vertices) | +0.00 % | 1 % | yes |
| Hoop stress at the outside of the first half is σ1 | 128.21 MPa | 128.15 MPa (380 vertices) | -0.04 % | 1 % | yes |
| Hoop stress at the outside of the second half is σ1 | 128.21 MPa | 128.21 MPa (1440 vertices) | +0.00 % | 1 % | yes |
| Axial stress at the outside of the first half (2 ν C) | 38.462 MPa | 38.459 MPa (380 vertices) | -0.01 % | 1 % | yes |
| Axial stress at the outside of the second half (2 ν C) | 38.462 MPa | 38.472 MPa (1440 vertices) | +0.03 % | 1 % | yes |
| Radial displacement of the bore of the first half | 0.061667 mm | 0.061667 mm (380 vertices) | +0.00 % | 0.5 % | yes |
| Radial displacement of the bore of the second half | 0.061667 mm | 0.061667 mm (938 vertices) | +0.00 % | 0.5 % | yes |
| The far end pulls the tube along its axis through the bond (σz times the end's area) | 117.81 kN | 117.8 kN (support end-second) | -0.01 % | 0.5 % | yes |
| The near end pulls the other way | -117.81 kN | -117.8 kN (support end-first) | -0.01 % | 0.5 % | yes |
| Reactions balance the applied load | applied 3e+05, 3e+05, 1.3323e-15 N | reactions -3e+05, -3e+05, 0.0011576 N | 0.0000 % of 4.7122e+05 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 4.6e-07 %, moment 1.1e-07 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 24 s, counted True, listed [24] |   |   | yes |

### V-33 Thick cylinder, internal pressure, swept hexahedra

Mesh 5 mm, 18000 elements, 86550 nodes; 44 s from upload to result. Reference values: [reference.md](../verification/cases/V-33-swept-thick-cylinder/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Bodies swept with 20-node hexahedra | 1 of 1 | 1 of 1 (18,000 hexahedra) |   | all | yes |
| Hoop-dominated von Mises stress at the bore | 32.187 MPa | 32.021 MPa (1050 vertices) | -0.52 % | 1 % | yes |
| von Mises stress at the outside | 16 MPa | 15.965 MPa (1050 vertices) | -0.22 % | 1 % | yes |
| Radial displacement of the bore | 0.0058 mm | 0.0058 mm (1050 vertices) | +0.00 % | 0.5 % | yes |
| Radial displacement of the outside | 0.0048 mm | 0.0048 mm (1050 vertices) | +0.00 % | 0.5 % | yes |
| Hoop stress at the bore is σ1 | 26 MPa | 25.9 MPa (1050 vertices) | -0.38 % | 1 % | yes |
| Hoop stress at the outside is σ1 | 16 MPa | 15.977 MPa (1050 vertices) | -0.14 % | 1 % | yes |
| Shear stress τxy at 45 degrees on the bore | -18 MPa | -17.876 MPa (86 vertices) | -0.69 % | 1 % | yes |
| Shear strain εxy at 45 degrees on the bore (tensor, γxy / 2) | -117 µε | -116.19 µε (86 vertices) | -0.69 % | 1 % | yes |
| Reactions balance the applied load | applied 3.6209e-11, 7.7804e-12, 0 N | reactions -0.0002294, 6.41e-11, -0.009075 N | 0.0000 % of 7.5388e+05 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 7.2e-07 %, moment 1.4e-15 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 26 s, counted True, listed [26] |   |   | yes |

### V-34 Cantilever in bending, swept hexahedra

Mesh 3 mm, 4005 elements, 23024 nodes; 20 s from upload to result. Reference values: [reference.md](../verification/cases/V-34-swept-cantilever/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Bodies swept with 20-node hexahedra | 1 of 1 | 1 of 1 (4,005 hexahedra) |   | all | yes |
| Tip deflection, P L³ / 3 E I + P L / κ G A (mean over the tip) | -1.2501 mm | -1.2482 mm (62 vertices) | -0.15 % | 0.5 % | yes |
| Bending stress on top at mid-length, P (L − x) c / I | 2.3438 MPa | 2.3437 MPa (232 vertices) | -0.00 % | 2 % | yes |
| Bending stress underneath at mid-length | -339.93 psi | -339.92 psi (232 vertices) | -0.00 % | 2 % | yes |
| Root carries the end load | 1 N | 1 N (support root) | +0.00 % | 0.1 % | yes |
| Reactions balance the applied load | applied 0, 0, -1 N | reactions -2.03e-09, 1.5502e-08, 1 N | 0.0004 % of 1 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 0.00023 %, moment 3.3e-06 % | 0.0002 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 6 s, counted True, listed [6] |   |   | yes |

### V-35 Cantilever beam frequencies, swept hexahedra

Mesh 3 mm, 4005 elements, 23024 nodes; 23 s from upload to result. Reference values: [reference.md](../verification/cases/V-35-swept-cantilever-frequencies/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Bodies swept with 20-node hexahedra | 1 of 1 | 1 of 1 (4,005 hexahedra) |   | all | yes |
| First bending mode in z, βL = 1.8751 | 10.192 Hz | 10.202 Hz (mode 1) | +0.0909 % | 0.3 % | yes |
| First bending mode in y, βL = 1.8751 | 20.385 Hz | 20.392 Hz (mode 2) | +0.0348 % | 0.3 % | yes |
| Second bending mode in z, βL = 4.6941 | 3832.4 cpm | 3834.1 cpm (mode 3) | +0.0444 % | 0.3 % | yes |
| Second bending mode in y, βL = 4.6941 | 127.75 Hz | 127.55 Hz (mode 4) | -0.1512 % | 0.3 % | yes |
| Third bending mode in z, βL = 7.8548 | 178.85 Hz | 178.8 Hz (mode 5) | -0.0287 % | 0.3 % | yes |
| First bending mode in z, shape at mid-span | 0.33952 1 | 0.33926 1 (40 vertices) | -0.08 % | 0.3 % | yes |
| First bending mode in y, shape at mid-span | 0.33952 1 | 0.33943 1 (26 vertices) | -0.03 % | 0.3 % | yes |
| Second bending mode in z, shape at mid-span | -0.71367 1 | -0.71365 1 (40 vertices) | -0.00 % | 0.3 % | yes |
| Modes found | 5 | 5 |   | equal | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 8 s, counted True, listed [8] |   |   | yes |

### V-36 Patch test on swept hexahedra

Mesh 5 mm, 1020 elements, 5006 nodes; 17 s from upload to result. Reference values: [reference.md](../verification/cases/V-36-hex-patch-test/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Bodies swept with 20-node hexahedra | 1 of 1 | 1 of 1 (1,020 hexahedra) |   | all | yes |
| Node values served per field match nodes.bin | 9 fields | 5006 nodes | equal | equal | yes |
| Axial stress on the slanted side, F / A | 10 MPa | 9.9996 MPa (329 vertices) | -0.00 % | 0.01 % | yes |
| Axial stress on a symmetry plane | 1450.4 psi | 1450.3 psi (253 vertices) | -0.00 % | 0.01 % | yes |
| Axial stress at every node inside the prism | 10 MPa | 9.9996 MPa (5006 nodes inside) | -0.00 % | 0.01 % | yes |
| von Mises stress on the bottom | 10 MPa | 9.9996 MPa (290 vertices) | -0.00 % | 0.01 % | yes |
| Top moves up by σ L / E | 0.003 mm | 0.003 mm (290 vertices) | +0.00 % | 0.01 % | yes |
| Corner edge at (50, 25) moves in by ν σ x / E | -0.00075 mm | -0.00075 mm (25 vertices) | +0.00 % | 0.01 % | yes |
| Corner edge at (20, 45) moves in by ν σ y / E | -0.000675 mm | -0.000675 mm (25 vertices) | +0.00 % | 0.01 % | yes |
| Bottom carries the pull | -16.75 kN | -16.75 kN (support planes) | +0.00 % | 0.01 % | yes |
| Reactions balance the applied load | applied 0, 0, 16750 N | reactions -2.7651e-11, -5.7655e-12, -16750 N | 0.0000 % of 16750 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 6.7e-07 %, moment 4.4e-07 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 2 s, counted True, listed [2] |   |   | yes |

### V-37 Plane wall conduction, swept hexahedra

Mesh 2.5 mm, 9216 elements, 41025 nodes; 20 s from upload to result. Reference values: [reference.md](../verification/cases/V-37-swept-plane-wall/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Bodies swept with 20-node hexahedra | 1 of 1 | 1 of 1 (9,216 hexahedra) |   | all | yes |
| Hot face at 300 °F | 148.89 °C | 148.89 °C (1825 vertices) | +0.00 % | 0.01 % | yes |
| Cold face at 20 °C | 20 °C | 20 °C (1825 vertices) | -0.00 % | 0.01 % | yes |
| A quarter of the way through, Th − (Th − Tc) / 4 | 116.67 °C | 116.67 °C (49 vertices) | +0.00 % | 0.01 % | yes |
| Halfway through, the mean of Th and Tc | 84.444 °C | 84.444 °C (49 vertices) | -0.00 % | 0.01 % | yes |
| Three quarters of the way through, Tc + (Th − Tc) / 4 | 126 °F | 126 °F (49 vertices) | -0.00 % | 0.01 % | yes |
| Heat flux along x, k (Th − Tc) / L | 45964 BTU/(h·ft²) | 45962 BTU/(h·ft²) (1233 vertices) | -0.00 % | 0.01 % | yes |
| Heat flux magnitude at the cold face | 145 kW/m² | 144.99 kW/m² (1825 vertices) | -0.00 % | 0.01 % | yes |
| Heat in through the hot face, q A | 521.99 W | 521.99 W (load hot) | -0.00 % | 0.01 % | yes |
| Heat out through the cold face, − q A | -1781.1 BTU/h | -1781.1 BTU/h (load cold) | -0.00 % | 0.01 % | yes |
| The run's heat balance closes | heat in 521.99 W | heat out 521.99 W | 0.0000 % of 869.98 W | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 4 s, counted True, listed [4] |   |   | yes |

### V-38 Hollow cylinder with convection, swept hexahedra

Mesh 2.5 mm, 7296 elements, 33549 nodes; 19 s from upload to result. Reference values: [reference.md](../verification/cases/V-38-swept-hollow-cylinder/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Bodies swept with 20-node hexahedra | 1 of 1 | 1 of 1 (7,296 hexahedra) |   | all | yes |
| A quarter of the way through, r = 45 mm | 368.2 K | 368.2 K (49 vertices) | +0.00 % | 0.1 % | yes |
| Halfway through, r = 50 mm | 90.631 °C | 90.631 °C (49 vertices) | -0.00 % | 0.1 % | yes |
| Three quarters of the way through, r = 55 mm | 187.93 °F | 187.93 °F (49 vertices) | +0.00 % | 0.1 % | yes |
| Outside surface, r = 60 mm | 82.976 °C | 82.976 °C (2861 vertices) | -0.00 % | 0.1 % | yes |
| Radial heat flux halfway through, Q / ((π/2) r L) | 11978 BTU/(h·ft²) | 11974 BTU/(h·ft²) (49 vertices) | -0.03 % | 1 % | yes |
| Heat in through the bore, (π/2) L (Ti − T∞) / (ln(b/a) / k + 1 / (h b)) | 178.06 W | 178.06 W (load bore) | -0.00 % | 0.2 % | yes |
| Heat out to the air by convection | -607.57 BTU/h | -607.57 BTU/h (load air) | +0.00 % | 0.2 % | yes |
| The run's heat balance closes | heat in 178.06 W | heat out 178.06 W | 0.0000 % of 237.42 W | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 3 s, counted True, listed [3] |   |   | yes |

### V-39 Cantilever of two bodies sharing a face, end load

Mesh 2.5 mm, 51642 elements, 79251 nodes; 49 s from upload to result. Reference values: [reference.md](../verification/cases/V-39-shared-face-cantilever/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | in | in |   | equal | yes |
| Faces shared by the bodies of a group | 1 | 1 |   | equal | yes |
| *EQUATION blocks in the deck (no bond inside a group) | 0 | 0 |   | equal | yes |
| Node values served per field match nodes.bin | 9 fields | 79251 nodes | equal | equal | yes |
| Tip deflection (mean over the free end) | -0.064313 in | -0.063851 in (633 vertices) | -0.72 % | 1.5 % | yes |
| Bending stress on top across the shared face | 13500 psi | 13503 psi (300 nodes inside) | +0.02 % | 0.5 % | yes |
| Bending stress underneath across the shared face | 13500 psi | 13501 psi (303 nodes inside) | +0.01 % | 0.5 % | yes |
| Bending stress on top of the first body at x = 4 in | 16500 psi | 16506 psi (262 vertices) | +0.04 % | 0.5 % | yes |
| Bending stress on top of the second body at x = 6 in | 10500 psi | 10498 psi (258 vertices) | -0.02 % | 0.5 % | yes |
| Clamp carries the end load | 500 lbf | 500 lbf (support fixed-1) | +0.00 % | 0.1 % | yes |
| Reactions balance the applied load | applied 0, -2224.1, 0 N | reactions 7.747e-05, 2224.1, 6.0838e-05 N | 0.0000 % of 2224.1 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 5.7e-06 %, moment 1.1e-06 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 22 s, counted True, listed [22] |   |   | yes |

### V-40 NAFEMS LE1, elliptic membrane

Mesh 50 mm, 10 mm local, 80214 elements, 141610 nodes; 53 s from upload to result. Reference values: [reference.md](../verification/cases/V-40-elliptic-membrane/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Hoop stress σyy at point D (NAFEMS target 92.7 MPa) | 92.7 MPa | 92.676 MPa (11 vertices) | -0.03 % | 0.5 % | yes |
| Reactions balance the applied load | applied 1.375e+06, 1.625e+06, 0 N | reactions -1.375e+06, -1.625e+06, 8.4214e-06 N | 0.0000 % of 2.3603e+06 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 6.9e-07 %, moment 5.2e-07 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 32 s, counted True, listed [32] |   |   | yes |

### V-41 NAFEMS T1, membrane with a hot spot

Mesh 0.5 mm, 135046 elements, 195403 nodes; 172 s from upload to result. Reference values: [reference.md](../verification/cases/V-41-membrane-hot-spot/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Hoop stress σyy at point D, just outside the hot spot (NAFEMS target 50 MPa) | 50.446 MPa | 50.287 MPa (41 vertices) | -0.32 % | 1 % | yes |
| Reactions balance the applied load | applied 0, 0, 0 N | reactions 3.2063e-07, 7.2887e-08, 3.3382e-08 N | 0.0000 % of 391.08 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 8.5e-08 %, moment 4.4e-08 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 147 s, counted True, listed [147] |   |   | yes |

### V-42 NAFEMS T4, plate cooled by convection

Mesh 25 mm, 18716 elements, 30788 nodes; 18 s from upload to result. Reference values: [reference.md](../verification/cases/V-42-convection-plate/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Temperature at point E, (0.6, 0.2) m (NAFEMS target 18.3 °C) | 18.254 °C | 18.255 °C (9 vertices) | +0.00 % | 0.01 % | yes |
| The run's heat balance closes | heat in 1030 W | heat out 1030 W | 0.0000 % of 1030.5 W | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 3 s, counted True, listed [3] |   |   | yes |

### V-43 NAFEMS FV52, thick square plate bending modes

Mesh 0.25 m, 18374 elements, 32615 nodes; 28 s from upload to result. Reference values: [reference.md](../verification/cases/V-43-thick-plate-frequencies/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | m | m |   | equal | yes |
| Mode 1, benchmark's mode 4 (NAFEMS 45.897 Hz) | 45.897 Hz | 45.973 Hz (mode 1) | +0.1651 % | 1 % | yes |
| Mode 2, benchmark's mode 5 (NAFEMS 109.44 Hz) | 109.44 Hz | 109.87 Hz (mode 2) | +0.3895 % | 1 % | yes |
| Mode 3, benchmark's mode 6 (NAFEMS 109.44 Hz) | 109.44 Hz | 109.87 Hz (mode 3) | +0.3895 % | 1 % | yes |
| Mode 4, benchmark's mode 7 (NAFEMS 167.89 Hz) | 167.89 Hz | 168.84 Hz (mode 4) | +0.5673 % | 1 % | yes |
| Modes found | 6 | 6 |   | equal | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 12 s, counted True, listed [12] |   |   | yes |

### V-44 NAFEMS FV52, thick square plate in-plane modes

Mesh 0.25 m, 18374 elements, 32615 nodes; 31 s from upload to result. Reference values: [reference.md](../verification/cases/V-44-thick-plate-in-plane/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | m | m |   | equal | yes |
| Rigid-body mode 1 near zero | 0 Hz | -2.7522e-05 Hz (mode 1) | -0.0000 % of mode 4 | 0.1 % of mode 4 | yes |
| Rigid-body mode 2 near zero | 0 Hz | -2.0703e-05 Hz (mode 2) | -0.0000 % of mode 4 | 0.1 % of mode 4 | yes |
| Rigid-body mode 3 near zero | 0 Hz | -8.6747e-06 Hz (mode 3) | -0.0000 % of mode 4 | 0.1 % of mode 4 | yes |
| Mode 4, benchmark's mode 8 (NAFEMS 193.59 Hz) | 193.59 Hz | 193.58 Hz (mode 4) | -0.0047 % | 1 % | yes |
| Mode 5, benchmark's mode 9 (NAFEMS 206.19 Hz) | 206.19 Hz | 206.14 Hz (mode 5) | -0.0238 % | 1 % | yes |
| Mode 6, benchmark's mode 10 (NAFEMS 206.19 Hz) | 206.19 Hz | 206.14 Hz (mode 6) | -0.0238 % | 1 % | yes |
| Modes found | 8 | 8 |   | equal | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 17 s, counted True, listed [17] |   |   | yes |

### V-45 NAFEMS LE11, cylinder, taper and sphere under a temperature field

Mesh 50 mm, 42755 elements, 64887 nodes; 38 s from upload to result. Reference values: [reference.md](../verification/cases/V-45-cylinder-taper-sphere/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Axial stress σzz at point A, the inner corner of the bottom (NAFEMS target -105 MPa) | -105 MPa | -104.49 MPa (1 vertices) | -0.48 % | 1 % | yes |
| Temperature at point A, r + z = 1 °C | 1 °C | 0.99999 °C (1 vertices) | -0.00 % | 0.001 % | yes |
| Temperature at the top's inner corner, r + z = 2.4971 °C | 2.4971 °C | 2.497 °C (1 vertices) | -0.00 % | 0.001 % | yes |
| Reactions balance the applied load | applied 0, 0, 0 N | reactions -0.011704, -0.10884, -0.11285 N | 0.0000 % of 1.2534e+08 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 1.3e-07 %, moment 4.4e-08 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 21 s, counted True, listed [21] |   |   | yes |

### V-46 Stepped shaft in torsion, stacked sweep

Mesh 3 mm, 19613 elements, 84484 nodes; 55 s from upload to result. Reference values: [reference.md](../verification/cases/V-46-stacked-stepped-shaft/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Bodies swept with 20-node hexahedra | 1 of 1 | 1 of 1 (19,613 hexahedra) |   | all | yes |
| The held end carries the torque | -100 N·m | -100 N·m (support held) | +0.00 % | 0.1 % | yes |
| Shear stress τθz at the surface of the narrow length | 36.841 MPa | 36.872 MPa (1760 vertices) | +0.08 % | 1 % | yes |
| Shear stress τθz at the surface of the wide length | 7.9577 MPa | 7.9636 MPa (2200 vertices) | +0.07 % | 1 % | yes |
| von Mises stress at the surface of the narrow length (√3 τ) | 63.811 MPa | 63.864 MPa (1760 vertices) | +0.08 % | 1 % | yes |
| Hoop displacement uθ of the wide length's surface, 40 to 60 mm from the held end | 0.0051725 mm | 0.0051725 mm (836 vertices) | +0.00 % | 0.5 % | yes |
| Reactions balance the applied load | applied 0, 0, 0 N | reactions 8.4442e-11, 5.884e-11, 2.403e-11 N | 0.0000 % of 18430 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 5.8e-13 %, moment 3e-08 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 37 s, counted True, listed [37] |   |   | yes |

### V-47 Thick cylinder, internal pressure, revolved sweep

Mesh 5 mm, 24525 elements, 117375 nodes; 59 s from upload to result. Reference values: [reference.md](../verification/cases/V-47-revolved-thick-cylinder/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Bodies swept with 20-node hexahedra | 1 of 1 | 1 of 1 (24,525 hexahedra) |   | all | yes |
| Hoop-dominated von Mises stress at the bore | 32.187 MPa | 32.021 MPa (1050 vertices) | -0.51 % | 1 % | yes |
| von Mises stress at the outside | 16 MPa | 15.966 MPa (900 vertices) | -0.21 % | 1 % | yes |
| Radial displacement of the bore | 0.0058 mm | 0.0058001 mm (1050 vertices) | +0.00 % | 0.5 % | yes |
| Radial displacement of the outside | 0.0048 mm | 0.0048001 mm (900 vertices) | +0.00 % | 0.5 % | yes |
| Hoop stress at the bore is σ1 | 26 MPa | 25.901 MPa (1050 vertices) | -0.38 % | 1 % | yes |
| Hoop stress at the outside is σ1 | 16 MPa | 15.978 MPa (900 vertices) | -0.14 % | 1 % | yes |
| Shear stress τxy at 45 degrees on the bore | -18 MPa | -17.875 MPa (86 vertices) | -0.69 % | 1 % | yes |
| Shear strain εxy at 45 degrees on the bore (tensor, γxy / 2) | -117 µε | -116.19 µε (86 vertices) | -0.69 % | 1 % | yes |
| Reactions balance the applied load | applied -1.2836e-09, 2.4846e-10, -4.4409e-15 N | reactions -4.42e-05, 9.2321e-10, 0.00356 N | 0.0000 % of 1.0052e+06 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 2.1e-07 %, moment 1.6e-10 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 38 s, counted True, listed [38] |   |   | yes |

### V-48 Cylindrical support on a pressurised ring

Mesh 5 mm, 12664 elements, 21015 nodes; 21 s from upload to result. Reference values: [reference.md](../verification/cases/V-48-cylindrical-support-ring/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Radial displacement ur of the bore | 0.0007913 mm | 0.00079128 mm (2573 vertices) | -0.00 % | 0.5 % | yes |
| Axial displacement uz of the free top (the support leaves the axial direction free) | 0.0013565 mm | 0.0013565 mm (737 vertices) | -0.00 % | 0.5 % | yes |
| Radial stress σrr at the outside, the pressure the support holds it with | -6.9565 MPa | -6.9444 MPa (3725 vertices) | -0.17 % | 1 % | yes |
| Hoop stress σθθ at the outside | -2.087 MPa | -2.086 MPa (3725 vertices) | -0.05 % | 1 % | yes |
| von Mises stress at the bore | 10.511 MPa | 10.472 MPa (2573 vertices) | -0.37 % | 1 % | yes |
| Reaction of the cylindrical support, x | 41.739 kN | 41.739 kN (support outside-held) | -0.00 % | 0.2 % | yes |
| Reaction of the cylindrical support, y | -65.521 kN | -65.52 kN (support outside-held) | -0.00 % | 0.2 % | yes |
| Reaction of the cylindrical support, z | -30.553 kN | -30.553 kN (support outside-held) | -0.00 % | 0.2 % | yes |
| Reactions balance the applied load | applied -40000, 62791, 29280 N | reactions 40000, -62791, -29280 N | 0.0000 % of 1.2565e+05 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 2.6e-07 %, moment 1.3e-07 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 7 s, counted True, listed [7] |   |   | yes |

### V-49 Tank wall, pressure by formula

Mesh 5 mm, 38946 elements, 63582 nodes; 259 s from upload to result. Reference values: [reference.md](../verification/cases/V-49-wall-by-formula/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Base carries the water's push (ρ g b H²/2) | -78.453 N | -78.453 N (support base) | -0.00 % | 0.1 % | yes |
| Bending stress on the dry side at z = 100 mm | 661.95 kPa | 661.69 kPa (209 vertices) | -0.04 % | 0.5 % | yes |
| Bending stress on the dry side at z = 200 mm | 196.13 kPa | 195.94 kPa (213 vertices) | -0.10 % | 0.5 % | yes |
| Top of the wall moves away from the water | 0.094323 mm | 0.094322 mm (469 vertices) | -0.00 % | 0.5 % | yes |
| Reactions balance the applied load | applied 0, 78.453, 0 N | reactions 6.74e-10, -78.453, -9.4618e-06 N | 0.0000 % of 78.453 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 1.2e-05 %, moment 1.5e-06 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 30 s, counted True, listed [30] |   |   | yes |

### V-50 Bearing load on two half lugs

Mesh 2 mm, 47941 elements, 78611 nodes; 44 s from upload to result. Reference values: [reference.md](../verification/cases/V-50-bearing-load-lugs/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Upper lug's support takes half the bearing force along it | 500 N | 500 N (support upper-held) | -0.00 % | 0.1 % | yes |
| Upper lug's support takes the quarter's sideways push P/π | -318.31 N | -318.31 N (support upper-held) | -0.00 % | 0.1 % | yes |
| Lower lug's support takes half the bearing force along it | 500 N | 500 N (support lower-held) | +0.00 % | 0.1 % | yes |
| Lower lug's support takes the quarter's sideways push P/π | 318.31 N | 318.31 N (support lower-held) | -0.00 % | 0.1 % | yes |
| Upper lug's support moment (the bearing load acts through the axis) | 59.113 N·m | 59.113 N·m (support upper-held) | -0.00 % | 0.1 % | yes |
| Lower lug's support moment (the bearing load acts through the axis) | -59.113 N·m | -59.113 N·m (support lower-held) | -0.00 % | 0.1 % | yes |
| Bending stress on the upper lug's outside at x = 120 mm | -47.972 MPa | -47.972 MPa (137 vertices) | +0.00 % | 0.5 % | yes |
| Bending stress on the lower lug's outside at x = 120 mm | -47.972 MPa | -47.971 MPa (137 vertices) | -0.00 % | 0.5 % | yes |
| Reactions balance the applied load | applied -1000, 0, 0 N | reactions 1000, 1.4151e-05, -1.2182e-08 N | 0.0000 % of 1000 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 1.8e-07 %, moment 2e-07 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 24 s, counted True, listed [24] |   |   | yes |

### V-51 Cantilever, line load on its end edge

Mesh 2.5 mm, 50097 elements, 77196 nodes; 38 s from upload to result. Reference values: [reference.md](../verification/cases/V-51-line-load-cantilever/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | in | in |   | equal | yes |
| Bending stress on top at mid-length | 15000 psi | 14997 psi (259 vertices) | -0.02 % | 0.5 % | yes |
| Bending stress underneath at mid-length | 15000 psi | 14997 psi (259 vertices) | -0.02 % | 0.5 % | yes |
| Clamp carries the line load's 500 lbf | 500 lbf | 500 lbf (support clamp) | -0.00 % | 0.1 % | yes |
| Reactions balance the applied load | applied 0, -2224.1, 0 N | reactions -0.00084559, 2224.1, -7.923e-06 N | 0.0000 % of 2224.1 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 3.8e-05 %, moment 3.5e-06 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 21 s, counted True, listed [21] |   |   | yes |

### V-52 L-bracket in blocks against tetrahedra

Mesh 2.5 mm, 7936 elements, 39759 nodes; 27 s from upload to result. Reference values: [reference.md](../verification/cases/V-52-l-bracket-in-blocks/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Bodies swept with 20-node hexahedra | 1 of 1 | 1 of 1 (7,936 hexahedra) |   | all | yes |
| Element faces used twice or on a CAD face | all 26,384 | 21,232 used twice, 5,152 on CAD faces |   | exact | yes |
| The held top carries the load | 1000 N | 1000 N (support held) | -0.00 % | 0.1 % | yes |
| Deflection of the end of the base (mean over the end face) | -1.8922 mm | -1.8905 mm (289 vertices) | -0.09 % | 0.15 % | yes |
| Bending stress σzz on the outside of the upright, 30 to 70 mm up | -112.03 MPa | -112.03 MPa (1033 vertices) | +0.00 % | 0.1 % | yes |
| Bending stress σzz on the inside of the upright, 30 to 70 mm up | 116.01 MPa | 116 MPa (1033 vertices) | -0.01 % | 0.1 % | yes |
| Reactions balance the applied load | applied 0, 0, -1000 N | reactions 1.64e-05, 8.7837e-11, 1000 N | 0.0000 % of 1000 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 1.9e-05 %, moment 2.7e-06 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 10 s, counted True, listed [10] |   |   | yes |

### V-53 Plane wall, heat flow on a face

Mesh 2.5 mm, 42818 elements, 63020 nodes; 24 s from upload to result. Reference values: [reference.md](../verification/cases/V-53-heat-flow-wall/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Heated face, Tc + Q L / (k A) | 153.33 °C | 153.33 °C (2821 vertices) | -0.00 % | 0.01 % | yes |
| Cold face at 20 °C | 68 °F | 68 °F (2821 vertices) | -0.00 % | 0.01 % | yes |
| A quarter of the way through | 120 °C | 120 °C (2 vertices) | -0.00 % | 0.01 % | yes |
| Halfway through | 86.667 °C | 86.667 °C (2 vertices) | +0.00 % | 0.01 % | yes |
| Heat flux along x, Q / A | 150 kW/m² | 150 kW/m² (1897 vertices) | -0.00 % | 0.01 % | yes |
| Heat in through the heated face, the heat flow as entered | 540 W | 540 W (load heater) | -0.00 % | 0.01 % | yes |
| Heat out through the cold face, − Q | -1842.6 BTU/h | -1842.6 BTU/h (load cold) | -0.00 % | 0.01 % | yes |
| Heat flux and generation bring in what the setup gives | 540 W | 540 W | 0.0000 % of 540 W | 0.1 % | yes |
| The run's heat balance closes | heat in 540 W | heat out 540 W | 0.0000 % of 540 W | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 7 s, counted True, listed [7] |   |   | yes |

### V-54 Cantilever, forces on an edge and on vertices, accelerating

Mesh 2.5 mm, 50097 elements, 77196 nodes; 40 s from upload to result. Reference values: [reference.md](../verification/cases/V-54-edge-and-vertex-forces/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | in | in |   | equal | yes |
| Bending and tension on top at mid-length | 9787.3 psi | 9785.4 psi (259 vertices) | -0.02 % | 0.5 % | yes |
| Bending and tension underneath at mid-length | 8212.7 psi | 8210.7 psi (259 vertices) | -0.02 % | 0.5 % | yes |
| Clamp carries the edge force's 300 lbf | 300 lbf | 300 lbf (support clamp) | -0.00 % | 0.1 % | yes |
| Clamp carries the vertex force's 1 kip less the bar's inertia, and nothing of the suppressed force | -574.6 lbf | -574.6 lbf (support clamp) | +0.00 % | 0.1 % | yes |
| Reactions balance the applied load | applied 2555.9, -1334.5, 0 N | reactions -2555.9, 1334.5, 3.886e-07 N | 0.0000 % of 7675 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 2.1e-06 %, moment 4.3e-07 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 24 s, counted True, listed [24] |   |   | yes |

### V-55 Cantilever, load cases and combinations

Mesh 2 mm, 47920 elements, 73656 nodes; 79 s from upload to result. Reference values: [reference.md](../verification/cases/V-55-load-case-combinations/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Result sets of the run, in order | bending, tension, both, sum, factored, reversed | bending, tension, both, sum, factored, reversed |   | equal | yes |
| Bending, stress along the bar on top at mid-length | 75 MPa | 74.989 MPa (262 vertices) | -0.02 % | 0.5 % | yes |
| Tension, stress along the bar on top at mid-length | 10 MPa | 9.9999 MPa (262 vertices) | -0.00 % | 0.5 % | yes |
| Tension, clamp holds the pull | -4000 N | -4000 N (support clamp) | +0.00 % | 0.1 % | yes |
| Both loads, stress along the bar on top at mid-length | 85 MPa | 84.989 MPa (262 vertices) | -0.01 % | 0.5 % | yes |
| Bending + tension, stress along the bar on top at mid-length | 85 MPa | 84.989 MPa (262 vertices) | -0.01 % | 0.5 % | yes |
| Bending + tension, stress along the bar underneath at mid-length | -65 MPa | -64.991 MPa (262 vertices) | -0.01 % | 0.5 % | yes |
| Factored, stress along the bar on top at mid-length | 116.25 MPa | 116.23 MPa (262 vertices) | -0.01 % | 0.5 % | yes |
| Factored, stress along the bar underneath at mid-length | -86.25 MPa | -86.238 MPa (262 vertices) | -0.01 % | 0.5 % | yes |
| Factored, clamp holds 1.35 times the tip load | 1.35 kN | 1.35 kN (support clamp) | +0.00 % | 0.1 % | yes |
| Factored, clamp holds 1.5 times the pull | -6000 N | -6000 N (support clamp) | +0.00 % | 0.1 % | yes |
| Bending reversed, stress along the bar on top at mid-length | -70 MPa | -69.989 MPa (262 vertices) | -0.02 % | 0.5 % | yes |
| Bending reversed, von Mises stress underneath at mid-length | 80 MPa | 79.992 MPa (262 vertices) | -0.01 % | 0.5 % | yes |
| Bending reversed, clamp holds the reversed tip load down | -1000 N | -1000 N (support clamp) | -0.00 % | 0.1 % | yes |
| Combination "Bending + tension" holds the results of load case "Both loads" | every field and reaction within 0.0001 of its largest | displacement 9.8e-06, stress 3.9e-06, strain 4.2e-06, vonMises 4.7e-06, reaction force 3.4e-08, reaction moment 3.2e-09 | 9.8e-06 (displacement) | 0.0001 | yes |
| Reactions balance the applied load, load case "Bending" | applied 0, -1000, 0 N | reactions -6.407e-05, 1000, 2.3695e-05 N | 0.0000 % of 1000 N | 0.1 % | yes |
| The run's balance check closes, load case "Bending" | force and moment | force 6.8e-06 %, moment 1.6e-06 % | 0.0000 % | 0.1 % | yes |
| Reactions balance the applied load, load case "Tension" | applied 4000, 0, 0 N | reactions -4000, 5.0132e-06, -7.1505e-06 N | 0.0000 % of 4000 N | 0.1 % | yes |
| The run's balance check closes, load case "Tension" | force and moment | force 1.3e-06 %, moment 1.1e-07 % | 0.0000 % | 0.1 % | yes |
| Reactions balance the applied load, load case "Both loads" | applied 4000, -1000, 0 N | reactions -4000, 1000, -4.0414e-05 N | 0.0000 % of 5000 N | 0.1 % | yes |
| The run's balance check closes, load case "Both loads" | force and moment | force 5.8e-06 %, moment 7.7e-07 % | 0.0000 % | 0.1 % | yes |
| Reactions balance the applied load, combination "Bending + tension" | applied 4000, -1000, 0 N | reactions -4000, 1000, 1.6545e-05 N | 0.0000 % of 5000 N | 0.1 % | yes |
| The run's balance check closes, combination "Bending + tension" | force and moment | force 2.4e-06 %, moment 3.9e-07 % | 0.0000 % | 0.1 % | yes |
| Reactions balance the applied load, combination "Factored" | applied 6000, -1350, 0 N | reactions -6000, 1350, 2.1263e-05 N | 0.0000 % of 7350 N | 0.1 % | yes |
| The run's balance check closes, combination "Factored" | force and moment | force 2.3e-06 %, moment 3.7e-07 % | 0.0000 % | 0.1 % | yes |
| Reactions balance the applied load, combination "Bending reversed" | applied 2000, 1000, 0 N | reactions -2000, -1000, -2.727e-05 N | 0.0000 % of 3000 N | 0.1 % | yes |
| The run's balance check closes, combination "Bending reversed" | force and moment | force 1.6e-06 %, moment 4.9e-07 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 62 s, counted True, listed [62] |   |   | yes |

### V-56 Thick sphere, internal pressure

Mesh 2.5 mm, 73314 elements, 106365 nodes; 62 s from upload to result. Reference values: [reference.md](../verification/cases/V-56-thick-sphere/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Radial displacement of the bore | 0.0016 mm | 0.0016 mm (2179 vertices) | -0.00 % | 0.5 % | yes |
| Radial displacement of the outside | 0.0006 mm | 0.0006 mm (8036 vertices) | -0.00 % | 0.5 % | yes |
| von Mises stress at the bore, σθ − σr | 17.143 MPa | 17.104 MPa (2179 vertices) | -0.23 % | 1 % | yes |
| von Mises stress at the outside, σθ | 2.1429 MPa | 2.1414 MPa (8036 vertices) | -0.07 % | 1 % | yes |
| Radial stress at the bore is σ3 = −p | -100 bar | -99.538 bar (2179 vertices) | -0.46 % | 1 % | yes |
| Hoop stress at the bore, σzz where it meets the plane z = 0 | 7.1429 MPa | 7.1515 MPa (53 vertices) | +0.12 % | 1 % | yes |
| Hoop stress at the outside, σzz where it meets the plane z = 0 | 2.1429 MPa | 2.143 MPa (103 vertices) | +0.01 % | 1 % | yes |
| Radial stress at r = 50 mm, σxx on the x axis | -4.4229 MPa | -4.4277 MPa (1 vertices) | +0.11 % | 1 % | yes |
| Hoop stress at r = 50 mm, σyy on the x axis | 4.3543 MPa | 4.3583 MPa (1 vertices) | +0.09 % | 1 % | yes |
| Radial stress at r = 60 mm, σyy on the y axis | -1.9577 MPa | -1.9555 MPa (1 vertices) | -0.11 % | 1 % | yes |
| Hoop stress at r = 60 mm, σzz on the y axis | 3.1217 MPa | 3.1196 MPa (1 vertices) | -0.07 % | 1 % | yes |
| Radial stress at r = 70 mm, σzz on the z axis | -0.70387 MPa | -0.70336 MPa (1 vertices) | -0.07 % | 1 % | yes |
| Hoop stress at r = 70 mm, σxx on the z axis | 2.4948 MPa | 2.4945 MPa (1 vertices) | -0.01 % | 1 % | yes |
| Hoop force across the plane z = 0, p π a² / 4 | -12.566 kN | -12.566 kN (support plane-z) | -0.00 % | 0.2 % | yes |
| Moment of the hoop stress across the plane z = 0 about its centroid, x | 30951 N·mm | 30951 N·mm (support plane-z) | +0.00 % | 0.5 % | yes |
| Reactions balance the applied load | applied 12564, 12564, 12564 N | reactions -12566, -12566, -12566 N | 0.0132 % of 25128 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 8.7e-08 %, moment 2.5e-08 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 44 s, counted True, listed [44] |   |   | yes |

### V-57 Heated and pressed block, 24 loaded faces

Mesh 2.5 mm, 15070 elements, 23575 nodes; 25 s from upload to result. Reference values: [reference.md](../verification/cases/V-57-heated-block-many-faces/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Heat in through the 24 faces, q A | 480 W | 480 W (load heat) | +0.00 % | 0.1 % | yes |
| Heat out through the cold face, − q A | -480 W | -480 W (load cold) | -0.00 % | 0.1 % | yes |
| Temperature of the first of the 24 faces, T0 + q L / k | 100 °C | 100 °C (101 vertices) | -0.00 % | 0.1 % | yes |
| Displacement of the first of the 24 faces, x | 0.0208 mm | 0.0208 mm (101 vertices) | +0.00 % | 0.1 % | yes |
| Stress along x at the first of the 24 faces, − p | -20 MPa | -20 MPa (101 vertices) | -0.00 % | 0.1 % | yes |
| Stress along y at the first of the 24 faces | -317.14 MPa | -317.14 MPa (101 vertices) | -0.00 % | 0.1 % | yes |
| Temperature of the last of the 24 faces, T0 + q L / k | 100 °C | 100 °C (101 vertices) | -0.00 % | 0.1 % | yes |
| Displacement of the last of the 24 faces, x | 0.0208 mm | 0.0208 mm (101 vertices) | +0.00 % | 0.1 % | yes |
| Stress along x at the last of the 24 faces, − p | -20 MPa | -20 MPa (101 vertices) | -0.00 % | 0.1 % | yes |
| Stress along y at the last of the 24 faces | -317.14 MPa | -317.14 MPa (101 vertices) | -0.00 % | 0.1 % | yes |
| Stress along z at the cold face | -42.857 MPa | -42.857 MPa (1897 vertices) | -0.00 % | 0.1 % | yes |
| Force on the cold face, p A | 48 kN | 48 kN (support cold-x) | -0.00 % | 0.1 % | yes |
| Heat flux and generation bring in what the setup gives | 480 W | 480 W | 0.0000 % of 480 W | 0.1 % | yes |
| The run's heat balance closes | heat in 480 W | heat out 480 W | 0.0000 % of 480 W | 0.1 % | yes |
| Reactions balance the applied load | applied -48000, 0, 0 N | reactions 48000, 0.00024782, -0.00028983 N | 0.0000 % of 48000 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 1.4e-07 %, moment 7.1e-08 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 10 s, counted True, listed [10] |   |   | yes |

### V-58 Round cantilever, bending, twisting and stretching frequencies

Mesh 4 mm, 12250 elements, 21305 nodes; 23 s from upload to result. Reference values: [reference.md](../verification/cases/V-58-round-cantilever-frequencies/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Mode 1, first bending | 56.441 Hz | 56.543 Hz (mode 1) | +0.1810 % | 0.3 % | yes |
| Mode 3, second bending | 21112 cpm | 21147 cpm (mode 3) | +0.1694 % | 0.3 % | yes |
| Mode 5, third bending | 977.04 Hz | 978.59 Hz (mode 5) | +0.1585 % | 0.3 % | yes |
| Mode 7, first twisting | 1.5652 kHz | 1.5653 kHz (mode 7) | +0.0072 % | 0.3 % | yes |
| Mode 8, fourth bending | 1892 Hz | 1894.8 Hz (mode 8) | +0.1475 % | 0.3 % | yes |
| Mode 10, first stretching | 2.5238 kHz | 2.5266 kHz (mode 10) | +0.1107 % | 0.3 % | yes |
| Mode 10, first stretching, shape at mid-length | 0.70711 1 | 0.70624 1 (151 vertices) | -0.12 % | 0.3 % | yes |
| Modes found | 10 | 10 |   | equal | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 10 s, counted True, listed [10] |   |   | yes |

### V-59 NAFEMS FV16, cantilevered thin square plate

Mesh 0.125 m, 11280 elements, 80068 nodes; 54 s from upload to result. Reference values: [reference.md](../verification/cases/V-59-thin-cantilever-plate/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | m | m |   | equal | yes |
| Bodies swept with 20-node hexahedra | 1 of 1 | 1 of 1 (11,280 hexahedra) |   | all | yes |
| Mode 1, first bending (NAFEMS 0.421 Hz) | 0.41793 Hz | 0.41845 Hz (mode 1) | +0.1237 % | 0.3 % | yes |
| Mode 2, first twisting (NAFEMS 1.029 Hz) | 1.0242 Hz | 1.0237 Hz (mode 2) | -0.0505 % | 0.3 % | yes |
| Mode 3 (NAFEMS 2.582 Hz) | 2.5627 Hz | 2.5651 Hz (mode 3) | +0.0921 % | 0.3 % | yes |
| Mode 4 (NAFEMS 3.306 Hz) | 3.2749 Hz | 3.2733 Hz (mode 4) | -0.0498 % | 0.3 % | yes |
| Mode 5 (NAFEMS 3.753 Hz) | 3.7271 Hz | 3.7255 Hz (mode 5) | -0.0433 % | 0.3 % | yes |
| Mode 6 (NAFEMS 6.555 Hz) | 6.5241 Hz | 6.5161 Hz (mode 6) | -0.1229 % | 0.3 % | yes |
| Modes found | 6 | 6 |   | equal | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Solve time recorded and counted, listed once | at least 1 s counted, listed once | 37 s, counted True, listed [37] |   |   | yes |

### Ledger

The ledger over the whole run: the solver time the cases used, against the solve time their runs recorded (DECISIONS.md ADR-090, ADR-169).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| Solver time used equals the sum of the jobs' counted seconds | 1554 s over 118 jobs | 1554 s |   | exact | yes |
| Each job counts its measured seconds, or none with a reason | 118 jobs ended | 118 jobs matched |   | exact | yes |
| Each run is listed once with exactly its recorded solve time | 59 runs, 1123 s | 59 runs matched |   | exact | yes |

## Acceptance cases

The two acceptance models of Phase 0 (VERIFICATION.md, Acceptance cases): A, a nozzle with a reinforcing pad on a cylindrical shell under pressure and a piping load; B, thermal stress in a thick-walled flanged pipe. The rows below are the checks with a hand-calculated value. The WRC-style comparison (A) and the FreeCAD FEM comparisons (A and B) are written up, with their numbers, in each case's hand_checks.md and are not repeated here.

| Case | Mesh | Checks within tolerance |
| --- | --- | --- |
| [A Nozzle with reinforcing pad on a cylindrical shell](#a-nozzle-with-reinforcing-pad-on-a-cylindrical-shell) | 12 mm, 123317 elements, 248060 nodes | 15 of 15 |
| [B Thermal stress in a thick-walled flanged pipe](#b-thermal-stress-in-a-thick-walled-flanged-pipe) | 6 mm, 119405 elements, 176853 nodes | 14 of 14 |

### A Nozzle with reinforcing pad on a cylindrical shell

Mesh 12 mm, 123317 elements, 248060 nodes; 146 s from upload to result. Reference values: [reference.md](../verification/acceptance/A-nozzle-on-shell/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Membrane von Mises at the shell outside, under the shell, 450 mm past the nozzle | 51.109 MPa | 50.199 MPa (134 vertices) | -1.78 % | 3 % | yes |
| Membrane hoop stress at the shell outside, under the shell, 450 mm past the nozzle | 59.016 MPa | 58.142 MPa (100 vertices) | -1.48 % | 3 % | yes |
| Membrane axial stress at the shell outside, under the shell, 450 mm past the nozzle | 29.508 MPa | 29.388 MPa (134 vertices) | -0.41 % | 3 % | yes |
| Membrane hoop stress at the shell inside, under the shell, 450 mm past the nozzle | 61.016 MPa | 61.409 MPa (99 vertices) | +0.64 % | 3 % | yes |
| Reaction at the held end, x | -569.49 kN | -569.49 kN (support held-end) | +0.00 % | 0.1 % | yes |
| Reaction at the held end, y | 3 kN | 3 kN (support held-end) | -0.00 % | 0.1 % | yes |
| Reaction at the held end, z | 6 kN | 5.9999 kN (support held-end) | -0.00 % | 0.1 % | yes |
| Reaction moment at the held end about its centre, x | -3.68 kN·m | -3.68 kN·m (support held-end) | +0.00 % | 0.1 % | yes |
| Reaction moment at the held end about its centre, y | -8.84 kN·m | -8.8399 kN·m (support held-end) | -0.00 % | 0.1 % | yes |
| Reaction moment at the held end about its centre, z | 0.3 kN·m | 0.3 kN·m (support held-end) | -0.00 % | 0.1 % | yes |
| Reactions balance the applied load | applied 5.6949e+05, -3000, -5963.6 N | reactions -5.6949e+05, 3000, 5999.9 N | 0.0007 % of 5.3464e+06 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 9.9e-08 %, moment 8.4e-09 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Billable seconds recorded, one ledger entry | at least 1 s charged, 1 entry | 58 s, charged True, 1 entry |   |   | yes |

### B Thermal stress in a thick-walled flanged pipe

Mesh 6 mm, 119405 elements, 176853 nodes; 150 s from upload to result. Reference values: [reference.md](../verification/acceptance/B-flanged-pipe-thermal/reference.md).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| STEP length unit detected | mm | mm |   | equal | yes |
| Bore temperature away from the flange | 233.86 °C | 233.86 °C (1110 vertices) | -0.00 % | 0.2 % | yes |
| Outside temperature away from the flange | 153.03 °C | 153.02 °C (1647 vertices) | -0.00 % | 0.2 % | yes |
| Bore hoop stress away from the flange | -164.51 MPa | -163.24 MPa (40 vertices) | -0.77 % | 3 % | yes |
| Bore axial stress away from the flange | -164.36 MPa | -163.08 MPa (1269 vertices) | -0.78 % | 3 % | yes |
| Bore von Mises stress away from the flange | 164.43 MPa | 162.6 MPa (1269 vertices) | -1.12 % | 3 % | yes |
| Outside hoop stress away from the flange | 123.87 MPa | 124.05 MPa (40 vertices) | +0.15 % | 3 % | yes |
| Outside axial stress away from the flange | 123.76 MPa | 122.68 MPa (1863 vertices) | -0.88 % | 3 % | yes |
| Outside von Mises stress away from the flange | 123.82 MPa | 123.52 MPa (1863 vertices) | -0.24 % | 3 % | yes |
| The run's heat balance closes | heat in 6388.5 W | heat out 6388.5 W | 0.0000 % of 6388.5 W | 0.1 % | yes |
| Reactions balance the applied load | applied 0, 0, 0 N | reactions -0.016799, -0.00013126, -0.0060359 N | 0.0000 % of 4.6837e+06 N | 0.1 % | yes |
| The run's balance check closes | force and moment | force 3.8e-07 %, moment 1.6e-07 % | 0.0000 % | 0.1 % | yes |
| Solver log has no unexpected warnings | none | none |   |   | yes |
| Billable seconds recorded, one ledger entry | at least 1 s charged, 1 entry | 114 s, charged True, 1 entry |   |   | yes |

### Ledger

The ledger over the whole run: the solver time the cases used, against the solve time their runs recorded (DECISIONS.md ADR-090, ADR-169).

| Check | Reference | ClearFEA | Error | Tolerance | Within tolerance |
| --- | --- | --- | --- | --- | --- |
| Every running balance is the previous one plus the entry | 59 entries chained | 59 entries chained |   | exact | yes |
| Wallet balance equals the sum of the ledger | 99.865837 credits | 99.865837 credits |   | exact | yes |
| Each job charge is its billed seconds at its rate | 58 jobs, 0.134163 credits | 0.134163 credits |   | exact | yes |
| Each charged run has one entry for exactly its recorded cost | 2 runs, 0.047778 credits | 2 runs matched |   | exact | yes |
| No entry without a job other than the grant | none | none |   | exact | yes |
