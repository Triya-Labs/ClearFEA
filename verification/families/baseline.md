# Generated part families: the baseline of the standard set

Recorded from https://github.com/Triya-Labs/ClearFEA/actions/runs/49207395739, on a machine of 4 processors, 4 parts side by side (`python -m harness.families --set standard`), the import stopped at 120 s and the mesh at 300 s. Rows written again since, one by one, are as their own pull requests ran them. `baseline.json` beside this file holds the same rows for the machine, and `python -m harness.robustness` holds a run to them (`docs/VERIFICATION.md`, "The baselines of the families and the outside files").

351 parts: 333 imported, 295 meshed (verdicts: pass 189, warn 93, fail 13); 292 as expected, 7 known limit, 52 NOT as expected; 9963 s in the jobs

## By sweep

| Family | Sweep | Parts | Imported | Meshed | pass / warn / fail | as expected | known limit | NOT as expected |
|---|---|---|---|---|---|---|---|---|
| wall | plate | 7 | 7 | 4 | 1 / 3 / 0 | 4 | 0 | 3 |
| wall | shelled-box | 7 | 7 | 7 | 3 / 4 / 0 | 7 | 0 | 0 |
| wall | tube | 7 | 7 | 5 | 1 / 4 / 0 | 3 | 0 | 4 |
| wall | rib | 7 | 7 | 7 | 2 / 5 / 0 | 7 | 0 | 0 |
| small | hole-10mm | 7 | 7 | 3 | 2 / 0 / 1 | 2 | 0 | 5 |
| small | hole-1m | 7 | 7 | 4 | 1 / 2 / 1 | 3 | 0 | 4 |
| small | fillet-10mm | 7 | 7 | 7 | 2 / 2 / 3 | 4 | 0 | 3 |
| small | fillet-1m | 7 | 7 | 7 | 2 / 1 / 4 | 3 | 0 | 4 |
| small | chamfer-10mm | 7 | 7 | 7 | 2 / 5 / 0 | 7 | 0 | 0 |
| small | chamfer-1m | 7 | 7 | 7 | 2 / 5 / 0 | 7 | 0 | 0 |
| small | step-10mm | 7 | 7 | 7 | 2 / 5 / 0 | 7 | 0 | 0 |
| small | step-1m | 7 | 7 | 7 | 1 / 6 / 0 | 7 | 0 | 0 |
| small | pin-10mm | 7 | 7 | 6 | 3 / 3 / 0 | 6 | 0 | 1 |
| small | pin-1m | 7 | 7 | 7 | 2 / 5 / 0 | 7 | 0 | 0 |
| small | fillets | 7 | 7 | 2 | 2 / 0 / 0 | 2 | 0 | 5 |
| sharp | cone | 7 | 7 | 3 | 0 / 2 / 1 | 2 | 4 | 1 |
| sharp | truncated-cone | 7 | 7 | 6 | 0 / 3 / 3 | 3 | 0 | 4 |
| sharp | wedge | 7 | 7 | 7 | 3 / 4 / 0 | 7 | 0 | 0 |
| sharp | drill-point | 7 | 7 | 5 | 0 / 5 / 0 | 5 | 2 | 0 |
| sharp | countersink | 7 | 7 | 7 | 6 / 1 / 0 | 7 | 0 | 0 |
| curved | sphere | 7 | 7 | 7 | 3 / 4 / 0 | 7 | 0 | 0 |
| curved | torus | 7 | 7 | 6 | 5 / 1 / 0 | 5 | 0 | 2 |
| curved | revolved-spline | 7 | 7 | 0 | 0 / 0 / 0 | 0 | 0 | 7 |
| curved | loft | 7 | 7 | 7 | 6 / 1 / 0 | 7 | 0 | 0 |
| units | size | 7 | 7 | 7 | 7 / 0 / 0 | 7 | 0 | 0 |
| units | unit | 5 | 5 | 5 | 5 / 0 / 0 | 5 | 0 | 0 |
| units | unit-line | 10 | 9 | 9 | 9 / 0 / 0 | 10 | 0 | 0 |
| units | confirmed | 6 | 6 | 5 | 5 / 0 / 0 | 5 | 1 | 0 |
| together | touching | 4 | 4 | 4 | 4 / 0 / 0 | 4 | 0 | 0 |
| together | gap | 7 | 7 | 7 | 7 / 0 / 0 | 7 | 0 | 0 |
| together | gap-at-an-angle | 7 | 7 | 7 | 7 / 0 / 0 | 7 | 0 | 0 |
| together | overlap | 7 | 7 | 7 | 7 / 0 / 0 | 6 | 0 | 1 |
| together | overlap-at-an-angle | 7 | 7 | 7 | 7 / 0 / 0 | 7 | 0 | 0 |
| together | pin-in-hole | 7 | 7 | 7 | 7 / 0 / 0 | 7 | 0 | 0 |
| together | stack | 6 | 6 | 6 | 4 / 2 / 0 | 6 | 0 | 0 |
| sweeps | rectangle | 7 | 7 | 7 | 7 / 0 / 0 | 7 | 0 | 0 |
| sweeps | with-holes | 7 | 7 | 7 | 4 / 3 / 0 | 4 | 0 | 3 |
| sweeps | ell | 7 | 7 | 7 | 7 / 0 / 0 | 7 | 0 | 0 |
| sweeps | star | 7 | 7 | 7 | 6 / 1 / 0 | 4 | 0 | 3 |
| sweeps | filleted | 7 | 7 | 7 | 7 / 0 / 0 | 7 | 0 | 0 |
| sweeps | nearly | 6 | 6 | 6 | 6 / 0 / 0 | 5 | 0 | 1 |
| sweeps | in-metres | 9 | 9 | 9 | 9 / 0 / 0 | 8 | 0 | 1 |
| steps | split | 6 | 6 | 4 | 2 / 2 / 0 | 6 | 0 | 0 |
| steps | split-near-a-face | 7 | 7 | 7 | 1 / 6 / 0 | 7 | 0 | 0 |
| steps | imprint | 5 | 5 | 4 | 4 / 0 / 0 | 5 | 0 | 0 |
| steps | suppress | 4 | 4 | 3 | 3 / 0 / 0 | 4 | 0 | 0 |
| repair | strip-face | 7 | 7 | 7 | 1 / 6 / 0 | 7 | 0 | 0 |
| repair | nearly-one-plane | 7 | 7 | 7 | 7 / 0 / 0 | 7 | 0 | 0 |
| damaged | plate | 8 | 2 | 2 | 1 / 1 / 0 | 8 | 0 | 0 |
| damaged | holed-block | 8 | 2 | 2 | 2 / 0 / 0 | 8 | 0 | 0 |
| damaged | two-blocks | 8 | 3 | 3 | 2 / 1 / 0 | 8 | 0 | 0 |
| all |  | 351 | 333 | 295 | 189 / 93 / 13 | 292 | 7 | 52 |

## What is held as it is today

| Judged | Of | What the part did | Parts | Which |
|---|---|---|---|---|
| **NOT as expected** | curved | mesh fault: topology_mismatch; counts differ | 7 | curved-revolved-spline-0, curved-revolved-spline-0.2, curved-revolved-spline-0.4, curved-revolved-spline-0.6, curved-revolved-spline-0.8, curved-revolved-spline-0.95 and 1 more |
| **NOT as expected** | curved | mesh time limit | 1 | curved-torus-1 |
| **NOT as expected** | curved | meshed, warn; counts differ | 1 | curved-torus-0.5 |
| **NOT as expected** | sharp | meshed, fail | 4 | sharp-cone-40, sharp-truncated-cone-0.000316, sharp-truncated-cone-4.64e-05, sharp-truncated-cone-6.81e-06 |
| **NOT as expected** | sharp | mesh fault: topology_mismatch | 1 | sharp-truncated-cone-1e-06 |
| **NOT as expected** | small | meshed, fail | 9 | small-hole-10mm-0.00215, small-hole-1m-0.00215, small-fillet-10mm-0.000316, small-fillet-10mm-4.64e-05, small-fillet-10mm-1e-06, small-fillet-1m-0.000316 and 3 more |
| **NOT as expected** | small | mesh refused: mesh_too_large | 5 | small-fillets-0.00215, small-fillets-0.000316, small-fillets-4.64e-05, small-fillets-6.81e-06, small-fillets-1e-06 |
| **NOT as expected** | small | mesh time limit | 4 | small-hole-10mm-4.64e-05, small-hole-1m-4.64e-05, small-hole-1m-6.81e-06, small-hole-1m-1e-06 |
| **NOT as expected** | small | mesh refused: mesher_failed | 3 | small-hole-10mm-0.000316, small-hole-10mm-6.81e-06, small-hole-10mm-1e-06 |
| **NOT as expected** | small | mesh fault: topology_mismatch | 1 | small-pin-10mm-1e-06 |
| **NOT as expected** | sweeps | meshed, warn; not swept | 4 | sweeps-with-holes-34.2, sweeps-with-holes-82.7, sweeps-with-holes-200, sweeps-star-34.2 |
| **NOT as expected** | sweeps | meshed, pass; fewer elements through the thickness than asked | 2 | sweeps-nearly-thin-flange, sweeps-in-metres-thin-flange |
| **NOT as expected** | sweeps | meshed, pass; not swept | 2 | sweeps-star-82.7, sweeps-star-200 |
| **NOT as expected** | together | meshed, pass; imprint differs; crossing bodies differ | 1 | together-overlap-0.0005 |
| **NOT as expected** | wall | mesh time limit | 3 | wall-plate-0.001, wall-plate-0.000316, wall-plate-0.0001 |
| **NOT as expected** | wall | mesh refused: mesher_failed | 2 | wall-tube-0.000316, wall-tube-0.0001 |
| **NOT as expected** | wall | meshed, warn; mesh volume off | 2 | wall-tube-0.00316, wall-tube-0.001 |
| known limit | sharp | mesh refused: sharp_tip | 6 | sharp-cone-20, sharp-cone-10, sharp-cone-5, sharp-cone-2, sharp-drill-point-45, sharp-drill-point-20 |
| known limit | units | mesh refused: mesher_failed | 1 | units-confirmed-m-as-mm |

## Every part

| Part | Expected | Did | Bodies / faces / edges | Elements | Verdict (failed / warned) | The check blocks on | Import s | Steps s | Mesh s | Repair s | Judged |
|---|---|---|---|---|---|---|---|---|---|---|---|
| wall-plate-0.1 | meshed | meshed, pass | 1 / 6 / 12 | 6,982 | pass (0 / 0) |  | 3.8 |  | 2.9 |  | as expected |
| wall-plate-0.0316 | meshed | meshed, warn | 1 / 6 / 12 | 4,988 | warn (0 / 8) |  | 3.8 |  | 2.8 |  | as expected |
| wall-plate-0.01 | meshed | meshed, warn | 1 / 6 / 12 | 45,615 | warn (0 / 3) |  | 3.9 |  | 7.8 |  | as expected |
| wall-plate-0.00316 | meshed | meshed, warn | 1 / 6 / 12 | 421,739 | warn (0 / 9) |  | 3.8 |  | 101.5 |  | as expected |
| wall-plate-0.001 | mesh refused: mesh_too_large | mesh time limit | 1 / 6 / 12 |  |  |  | 3.3 |  | 300.1 |  | **NOT as expected** |
| wall-plate-0.000316 | mesh refused: mesh_too_large | mesh time limit | 1 / 6 / 12 |  |  |  | 3.5 |  | 300.3 |  | **NOT as expected** |
| wall-plate-0.0001 | mesh refused: mesh_too_large | mesh time limit | 1 / 6 / 12 |  |  |  | 2.9 |  | 300.1 |  | **NOT as expected** |
| wall-shelled-box-0.1 | meshed | meshed, pass | 1 / 11 / 24 | 15,640 | pass (0 / 0) |  | 3.2 |  | 3.7 |  | as expected |
| wall-shelled-box-0.0316 | meshed | meshed, pass | 1 / 11 / 24 | 20,799 | pass (0 / 0) |  | 3.4 |  | 4.5 |  | as expected |
| wall-shelled-box-0.01 | meshed | meshed, pass | 1 / 11 / 24 | 203,445 | pass (0 / 0) |  | 3.4 |  | 31.5 |  | as expected |
| wall-shelled-box-0.00316 | meshed | meshed, warn | 1 / 11 / 24 | 11,474 | warn (0 / 10549) |  | 3.3 |  | 137.5 |  | as expected |
| wall-shelled-box-0.001 | meshed | meshed, warn | 1 / 11 / 24 | 11,480 | warn (0 / 11480) |  | 3.6 |  | 237.9 |  | as expected |
| wall-shelled-box-0.000316 | meshed | meshed, warn | 1 / 11 / 24 | 11,487 | warn (0 / 11487) |  | 5.2 |  | 268.1 |  | as expected |
| wall-shelled-box-0.0001 | meshed | meshed, warn | 1 / 11 / 24 | 11,506 | warn (0 / 11506) |  | 5.6 |  | 269.4 |  | as expected |
| wall-tube-0.1 | meshed | meshed, pass | 1 / 4 / 6 | 11,078 | pass (0 / 0) |  | 3.1 |  | 2.9 |  | as expected |
| wall-tube-0.0316 | meshed | meshed, warn | 1 / 4 / 6 | 22,693 | warn (0 / 1) |  | 2.6 |  | 4.6 |  | as expected |
| wall-tube-0.01 | meshed | meshed, warn | 1 / 4 / 6 | 217,094 | warn (0 / 6) |  | 2.7 |  | 43.0 |  | as expected |
| wall-tube-0.00316 | meshed | meshed, warn; mesh volume off | 1 / 4 / 6 | 7,929 | warn (0 / 7495) |  | 3.4 |  | 210.5 |  | **NOT as expected** |
| wall-tube-0.001 | meshed | meshed, warn; mesh volume off | 1 / 4 / 6 | 7,851 | warn (0 / 7851) |  | 3.4 |  | 287.3 |  | **NOT as expected** |
| wall-tube-0.000316 | meshed | mesh refused: mesher_failed | 1 / 4 / 6 |  |  |  | 3.3 |  | 263.2 |  | **NOT as expected** |
| wall-tube-0.0001 | meshed | mesh refused: mesher_failed | 1 / 4 / 6 |  |  |  | 3.4 |  | 291.9 |  | **NOT as expected** |
| wall-rib-0.1 | meshed | meshed, pass | 1 / 11 / 24 | 12,226 | pass (0 / 0) |  | 3.1 |  | 2.8 |  | as expected |
| wall-rib-0.0316 | meshed | meshed, pass | 1 / 11 / 24 | 12,713 | pass (0 / 0) |  | 2.9 |  | 3.0 |  | as expected |
| wall-rib-0.01 | meshed | meshed, warn | 1 / 11 / 24 | 26,115 | warn (0 / 4) |  | 2.9 |  | 4.1 |  | as expected |
| wall-rib-0.00316 | meshed | meshed, warn | 1 / 11 / 24 | 95,305 | warn (0 / 2) |  | 3.3 |  | 12.8 |  | as expected |
| wall-rib-0.001 | meshed | meshed, warn | 1 / 11 / 24 | 210,296 | warn (0 / 45) |  | 3.3 |  | 29.8 |  | as expected |
| wall-rib-0.000316 | meshed | meshed, warn | 1 / 11 / 24 | 208,147 | warn (0 / 658) |  | 3.1 |  | 29.7 |  | as expected |
| wall-rib-0.0001 | meshed | meshed, warn | 1 / 11 / 24 | 201,051 | warn (0 / 149121) |  | 3.2 |  | 33.5 |  | as expected |
| small-hole-10mm-0.1 | meshed | meshed, pass | 1 / 7 / 15 | 25,219 | pass (0 / 0) |  | 3.2 |  | 4.1 |  | as expected |
| small-hole-10mm-0.0147 | meshed | meshed, pass | 1 / 7 / 15 | 73,346 | pass (0 / 0) |  | 4.2 |  | 8.5 |  | as expected |
| small-hole-10mm-0.00215 | meshed | meshed, fail | 1 / 7 / 15 | 126,763 | fail (28 / 31) |  | 4.4 |  | 13.4 |  | **NOT as expected** |
| small-hole-10mm-0.000316 | meshed | mesh refused: mesher_failed | 1 / 7 / 15 |  |  |  | 3.3 |  | 212.3 |  | **NOT as expected** |
| small-hole-10mm-4.64e-05 | meshed | mesh time limit | 1 / 7 / 15 |  |  |  | 3.4 |  | 300.1 |  | **NOT as expected** |
| small-hole-10mm-6.81e-06 | meshed | mesh refused: mesher_failed | 1 / 7 / 15 |  |  | invalid_shape | 3.2 |  | 7.2 |  | **NOT as expected** |
| small-hole-10mm-1e-06 | meshed | mesh refused: mesher_failed | 1 / 7 / 15 |  |  | invalid_shape | 3.0 |  | 5.3 |  | **NOT as expected** |
| small-hole-1m-0.1 | meshed | meshed, pass | 1 / 7 / 15 | 25,077 | pass (0 / 0) |  | 3.1 |  | 3.7 |  | as expected |
| small-hole-1m-0.0147 | meshed | meshed, warn | 1 / 7 / 15 | 78,706 | warn (0 / 1) |  | 3.9 |  | 8.8 |  | as expected |
| small-hole-1m-0.00215 | meshed | meshed, fail | 1 / 7 / 15 | 123,771 | fail (14 / 23) |  | 4.4 |  | 13.2 |  | **NOT as expected** |
| small-hole-1m-0.000316 | meshed | meshed, warn | 1 / 7 / 15 | 939,640 | warn (0 / 7070) |  | 2.4 |  | 189.6 |  | as expected |
| small-hole-1m-4.64e-05 | meshed | mesh time limit | 1 / 7 / 15 |  |  |  | 2.5 |  | 300.1 |  | **NOT as expected** |
| small-hole-1m-6.81e-06 | meshed | mesh time limit | 1 / 7 / 15 |  |  |  | 2.5 |  | 300.2 |  | **NOT as expected** |
| small-hole-1m-1e-06 | meshed | mesh time limit | 1 / 7 / 15 |  |  |  | 2.7 |  | 300.1 |  | **NOT as expected** |
| small-fillet-10mm-0.1 | meshed | meshed, pass | 1 / 7 / 15 | 24,862 | pass (0 / 0) |  | 3.0 |  | 3.8 |  | as expected |
| small-fillet-10mm-0.0147 | meshed | meshed, pass | 1 / 7 / 15 | 28,619 | pass (0 / 0) |  | 3.0 |  | 4.1 |  | as expected |
| small-fillet-10mm-0.00215 | meshed | meshed, warn | 1 / 7 / 15 | 44,402 | warn (0 / 2) |  | 4.5 |  | 6.0 |  | as expected |
| small-fillet-10mm-0.000316 | meshed | meshed, fail | 1 / 7 / 15 | 42,093 | fail (6 / 639) |  | 6.6 |  | 5.8 |  | **NOT as expected** |
| small-fillet-10mm-4.64e-05 | meshed | meshed, fail | 1 / 7 / 15 | 42,189 | fail (3 / 668) |  | 6.9 |  | 5.7 |  | **NOT as expected** |
| small-fillet-10mm-6.81e-06 | meshed | meshed, warn | 1 / 7 / 15 | 41,750 | warn (0 / 667) | invalid_shape | 6.9 |  | 5.3 |  | as expected |
| small-fillet-10mm-1e-06 | meshed | meshed, fail | 1 / 7 / 15 | 42,199 | fail (2 / 660) | invalid_shape | 2.5 |  | 4.9 |  | **NOT as expected** |
| small-fillet-1m-0.1 | meshed | meshed, pass | 1 / 7 / 15 | 24,921 | pass (0 / 0) |  | 3.3 |  | 4.0 |  | as expected |
| small-fillet-1m-0.0147 | meshed | meshed, pass | 1 / 7 / 15 | 28,432 | pass (0 / 0) |  | 3.3 |  | 4.4 |  | as expected |
| small-fillet-1m-0.00215 | meshed | meshed, warn | 1 / 7 / 15 | 45,376 | warn (0 / 9) |  | 4.0 |  | 6.0 |  | as expected |
| small-fillet-1m-0.000316 | meshed | meshed, fail | 1 / 7 / 15 | 42,225 | fail (4 / 629) |  | 6.1 |  | 6.0 |  | **NOT as expected** |
| small-fillet-1m-4.64e-05 | meshed | meshed, fail | 1 / 7 / 15 | 41,720 | fail (3 / 653) |  | 6.8 |  | 6.4 |  | **NOT as expected** |
| small-fillet-1m-6.81e-06 | meshed | meshed, fail | 1 / 7 / 15 | 41,790 | fail (1 / 671) |  | 7.1 |  | 6.7 |  | **NOT as expected** |
| small-fillet-1m-1e-06 | meshed | meshed, fail | 1 / 7 / 15 | 41,920 | fail (5 / 658) |  | 6.9 |  | 6.5 |  | **NOT as expected** |
| small-chamfer-10mm-0.1 | meshed | meshed, pass | 1 / 7 / 15 | 24,478 | pass (0 / 0) |  | 3.2 |  | 4.3 |  | as expected |
| small-chamfer-10mm-0.0147 | meshed | meshed, pass | 1 / 7 / 15 | 25,388 | pass (0 / 0) |  | 3.5 |  | 4.3 |  | as expected |
| small-chamfer-10mm-0.00215 | meshed | meshed, warn | 1 / 7 / 15 | 25,100 | warn (0 / 37) |  | 2.9 |  | 4.3 |  | as expected |
| small-chamfer-10mm-0.000316 | meshed | meshed, warn | 1 / 7 / 15 | 24,997 | warn (0 / 32) |  | 2.9 |  | 4.3 |  | as expected |
| small-chamfer-10mm-4.64e-05 | meshed | meshed, warn | 1 / 7 / 15 | 24,971 | warn (0 / 32) |  | 3.6 |  | 4.2 |  | as expected |
| small-chamfer-10mm-6.81e-06 | meshed | meshed, warn | 1 / 7 / 15 | 24,988 | warn (0 / 33) | invalid_shape | 3.1 |  | 5.1 |  | as expected |
| small-chamfer-10mm-1e-06 | meshed | meshed, warn | 1 / 7 / 15 | 24,939 | warn (0 / 33) | invalid_shape | 3.4 |  | 4.3 |  | as expected |
| small-chamfer-1m-0.1 | meshed | meshed, pass | 1 / 7 / 15 | 24,576 | pass (0 / 0) |  | 2.9 |  | 4.6 |  | as expected |
| small-chamfer-1m-0.0147 | meshed | meshed, pass | 1 / 7 / 15 | 25,355 | pass (0 / 0) |  | 3.6 |  | 4.4 |  | as expected |
| small-chamfer-1m-0.00215 | meshed | meshed, warn | 1 / 7 / 15 | 24,922 | warn (0 / 36) |  | 3.4 |  | 4.3 |  | as expected |
| small-chamfer-1m-0.000316 | meshed | meshed, warn | 1 / 7 / 15 | 24,816 | warn (0 / 35) |  | 3.1 |  | 4.9 |  | as expected |
| small-chamfer-1m-4.64e-05 | meshed | meshed, warn | 1 / 7 / 15 | 24,715 | warn (0 / 33) |  | 3.1 |  | 4.7 |  | as expected |
| small-chamfer-1m-6.81e-06 | meshed | meshed, warn | 1 / 7 / 15 | 24,802 | warn (0 / 34) |  | 3.0 |  | 4.4 |  | as expected |
| small-chamfer-1m-1e-06 | meshed | meshed, warn | 1 / 7 / 15 | 24,882 | warn (0 / 32) |  | 3.0 |  | 4.6 |  | as expected |
| small-step-10mm-0.1 | meshed | meshed, pass | 1 / 8 / 18 | 21,568 | pass (0 / 0) |  | 2.8 |  | 4.4 |  | as expected |
| small-step-10mm-0.0147 | meshed | meshed, pass | 1 / 8 / 18 | 71,931 | pass (0 / 0) |  | 3.6 |  | 8.0 |  | as expected |
| small-step-10mm-0.00215 | meshed | meshed, warn | 1 / 8 / 18 | 24,936 | warn (0 / 67) |  | 3.1 |  | 23.7 |  | as expected |
| small-step-10mm-0.000316 | meshed | meshed, warn | 1 / 8 / 18 | 25,105 | warn (0 / 67) |  | 3.5 |  | 45.4 |  | as expected |
| small-step-10mm-4.64e-05 | meshed | meshed, warn | 1 / 8 / 18 | 25,422 | warn (0 / 67) |  | 3.1 |  | 52.2 |  | as expected |
| small-step-10mm-6.81e-06 | meshed | meshed, warn | 1 / 8 / 18 | 25,370 | warn (0 / 67) | invalid_shape | 3.0 |  | 54.4 |  | as expected |
| small-step-10mm-1e-06 | meshed | meshed, warn | 1 / 8 / 18 | 25,338 | warn (0 / 67) | invalid_shape | 3.2 |  | 4.0 |  | as expected |
| small-step-1m-0.1 | meshed | meshed, pass | 1 / 8 / 18 | 21,493 | pass (0 / 0) |  | 2.8 |  | 4.0 |  | as expected |
| small-step-1m-0.0147 | meshed | meshed, warn | 1 / 8 / 18 | 71,794 | warn (0 / 2) |  | 3.3 |  | 8.3 |  | as expected |
| small-step-1m-0.00215 | meshed | meshed, warn | 1 / 8 / 18 | 25,238 | warn (0 / 68) |  | 3.2 |  | 24.8 |  | as expected |
| small-step-1m-0.000316 | meshed | meshed, warn | 1 / 8 / 18 | 25,148 | warn (0 / 68) |  | 3.4 |  | 44.8 |  | as expected |
| small-step-1m-4.64e-05 | meshed | meshed, warn | 1 / 8 / 18 | 25,211 | warn (0 / 68) |  | 3.2 |  | 52.7 |  | as expected |
| small-step-1m-6.81e-06 | meshed | meshed, warn | 1 / 8 / 18 | 25,054 | warn (0 / 68) |  | 3.2 |  | 54.1 |  | as expected |
| small-step-1m-1e-06 | meshed | meshed, warn | 1 / 8 / 18 | 25,308 | warn (0 / 68) |  | 2.9 |  | 3.8 |  | as expected |
| small-pin-10mm-0.1 | meshed | meshed, pass | 1 / 8 / 15 | 22,178 | pass (0 / 0) |  | 3.1 |  | 3.6 |  | as expected |
| small-pin-10mm-0.0147 | meshed | meshed, pass | 1 / 8 / 15 | 104,384 | pass (0 / 0) |  | 3.4 |  | 12.3 |  | as expected |
| small-pin-10mm-0.00215 | meshed | meshed, pass | 1 / 8 / 15 | 43,372 | pass (0 / 0) |  | 3.3 |  | 34.4 |  | as expected |
| small-pin-10mm-0.000316 | meshed | meshed, warn | 1 / 8 / 15 | 46,489 | warn (0 / 4) |  | 3.1 |  | 72.5 |  | as expected |
| small-pin-10mm-4.64e-05 | meshed | meshed, warn | 1 / 8 / 15 | 46,637 | warn (0 / 8) |  | 3.1 |  | 80.4 |  | as expected |
| small-pin-10mm-6.81e-06 | meshed | meshed, warn | 1 / 8 / 15 | 47,645 | warn (0 / 17) | invalid_shape | 3.2 |  | 77.6 |  | as expected |
| small-pin-10mm-1e-06 | meshed | mesh fault: topology_mismatch | 1 / 8 / 15 |  |  | invalid_shape | 5.0 |  | 0.6 |  | **NOT as expected** |
| small-pin-1m-0.1 | meshed | meshed, pass | 1 / 8 / 15 | 21,943 | pass (0 / 0) |  | 3.2 |  | 3.6 |  | as expected |
| small-pin-1m-0.0147 | meshed | meshed, pass | 1 / 8 / 15 | 104,203 | pass (0 / 0) |  | 3.1 |  | 12.3 |  | as expected |
| small-pin-1m-0.00215 | meshed | meshed, warn | 1 / 8 / 15 | 43,306 | warn (0 / 1) |  | 3.3 |  | 37.1 |  | as expected |
| small-pin-1m-0.000316 | meshed | meshed, warn | 1 / 8 / 15 | 46,770 | warn (0 / 3) |  | 3.3 |  | 74.8 |  | as expected |
| small-pin-1m-4.64e-05 | meshed | meshed, warn | 1 / 8 / 15 | 47,996 | warn (0 / 5) |  | 3.2 |  | 81.0 |  | as expected |
| small-pin-1m-6.81e-06 | meshed | meshed, warn | 1 / 8 / 15 | 48,435 | warn (0 / 19) |  | 3.3 |  | 83.5 |  | as expected |
| small-pin-1m-1e-06 | meshed | meshed, warn | 1 / 8 / 15 | 47,196 | warn (0 / 17) |  | 3.8 |  | 5.8 |  | as expected |
| small-fillets-0.1 | meshed | meshed, pass | 1 / 26 / 56 | 25,153 | pass (0 / 0) |  | 3.7 |  | 4.3 |  | as expected |
| small-fillets-0.0147 | meshed | meshed, pass | 1 / 26 / 56 | 838,054 | pass (0 / 0) |  | 27.4 |  | 120.7 |  | as expected |
| small-fillets-0.00215 | meshed | mesh refused: mesh_too_large | 1 / 26 / 56 |  |  |  | 9.2 |  | 56.6 |  | **NOT as expected** |
| small-fillets-0.000316 | meshed | mesh refused: mesh_too_large | 1 / 26 / 56 |  |  |  | 3.0 |  | 51.2 |  | **NOT as expected** |
| small-fillets-4.64e-05 | meshed | mesh refused: mesh_too_large | 1 / 26 / 56 |  |  |  | 2.5 |  | 48.1 |  | **NOT as expected** |
| small-fillets-6.81e-06 | meshed | mesh refused: mesh_too_large | 1 / 26 / 56 |  |  |  | 2.4 |  | 50.0 |  | **NOT as expected** |
| small-fillets-1e-06 | meshed | mesh refused: mesh_too_large | 1 / 26 / 56 |  |  | invalid_shape | 3.0 |  | 54.4 |  | **NOT as expected** |
| sharp-cone-80 | meshed | meshed, warn | 1 / 2 / 3 | 8,361 | warn (0 / 92) |  | 3.0 |  | 3.1 |  | as expected |
| sharp-cone-60 | meshed | meshed, warn | 1 / 2 / 3 | 14,105 | warn (0 / 2) |  | 2.9 |  | 3.0 |  | as expected |
| sharp-cone-40 | meshed | meshed, fail | 1 / 2 / 3 | 14,478 | fail (1 / 0) |  | 3.7 |  | 3.6 |  | **NOT as expected** |
| sharp-cone-20 | known limit: mesh refused: sharp_tip | mesh refused: sharp_tip | 1 / 2 / 3 |  |  |  | 10.8 |  | 5.3 |  | known limit |
| sharp-cone-10 | known limit: mesh refused: sharp_tip | mesh refused: sharp_tip | 1 / 2 / 3 |  |  |  | 57.4 |  | 8.7 |  | known limit |
| sharp-cone-5 | known limit: mesh refused: sharp_tip | mesh refused: sharp_tip | 1 / 2 / 3 |  |  |  | 2.4 |  | 5.1 |  | known limit |
| sharp-cone-2 | known limit: mesh refused: sharp_tip | mesh refused: sharp_tip | 1 / 2 / 3 |  |  |  | 2.5 |  | 53.6 |  | known limit |
| sharp-truncated-cone-0.1 | meshed | meshed, warn | 1 / 3 / 3 | 11,287 | warn (0 / 3) |  | 3.2 |  | 3.0 |  | as expected |
| sharp-truncated-cone-0.0147 | meshed | meshed, warn | 1 / 3 / 3 | 18,379 | warn (0 / 5) |  | 3.1 |  | 3.9 |  | as expected |
| sharp-truncated-cone-0.00215 | meshed | meshed, warn | 1 / 3 / 3 | 31,684 | warn (0 / 1) |  | 3.6 |  | 4.7 |  | as expected |
| sharp-truncated-cone-0.000316 | meshed | meshed, fail | 1 / 3 / 3 | 35,290 | fail (3 / 14) |  | 3.2 |  | 6.7 |  | **NOT as expected** |
| sharp-truncated-cone-4.64e-05 | meshed | meshed, fail | 1 / 3 / 3 | 34,949 | fail (3 / 30) |  | 8.1 |  | 6.2 |  | **NOT as expected** |
| sharp-truncated-cone-6.81e-06 | meshed | meshed, fail | 1 / 3 / 3 | 32,743 | fail (5 / 30) |  | 8.5 |  | 6.2 |  | **NOT as expected** |
| sharp-truncated-cone-1e-06 | meshed | mesh fault: topology_mismatch | 1 / 3 / 3 |  |  |  | 4.2 |  | 0.4 |  | **NOT as expected** |
| sharp-wedge-170 | meshed | meshed, pass | 1 / 7 / 15 | 16,054 | pass (0 / 0) |  | 3.1 |  | 3.5 |  | as expected |
| sharp-wedge-120 | meshed | meshed, pass | 1 / 7 / 15 | 18,934 | pass (0 / 0) |  | 3.1 |  | 3.7 |  | as expected |
| sharp-wedge-60 | meshed | meshed, warn | 1 / 7 / 15 | 16,410 | warn (0 / 1) |  | 3.4 |  | 3.4 |  | as expected |
| sharp-wedge-30 | meshed | meshed, pass | 1 / 7 / 15 | 13,322 | pass (0 / 0) |  | 3.1 |  | 3.4 |  | as expected |
| sharp-wedge-10 | meshed | meshed, warn | 1 / 7 / 15 | 5,775 | warn (0 / 21) |  | 3.4 |  | 2.7 |  | as expected |
| sharp-wedge-3 | meshed | meshed, warn | 1 / 7 / 15 | 3,419 | warn (0 / 233) |  | 3.6 |  | 2.4 |  | as expected |
| sharp-wedge-1 | meshed | meshed, warn | 1 / 7 / 15 | 18,860 | warn (0 / 1806) |  | 3.0 |  | 4.2 |  | as expected |
| sharp-drill-point-170 | meshed | meshed, warn | 1 / 8 / 18 | 34,723 | warn (0 / 7) |  | 3.1 |  | 5.3 |  | as expected |
| sharp-drill-point-150 | meshed | meshed, warn | 1 / 8 / 18 | 33,270 | warn (0 / 9) |  | 3.3 |  | 4.7 |  | as expected |
| sharp-drill-point-130 | meshed | meshed, warn | 1 / 8 / 18 | 34,950 | warn (0 / 9) |  | 3.5 |  | 5.4 |  | as expected |
| sharp-drill-point-100 | meshed | meshed, warn | 1 / 8 / 18 | 39,979 | warn (0 / 4) |  | 3.7 |  | 5.9 |  | as expected |
| sharp-drill-point-82 | meshed | meshed, warn | 1 / 8 / 18 | 42,102 | warn (0 / 4) |  | 3.6 |  | 6.3 |  | as expected |
| sharp-drill-point-45 | known limit: mesh refused: sharp_tip | mesh refused: sharp_tip | 1 / 8 / 18 |  |  |  | 4.8 |  | 2.0 |  | known limit |
| sharp-drill-point-20 | known limit: mesh refused: sharp_tip | mesh refused: sharp_tip | 1 / 8 / 18 |  |  |  | 29.2 |  | 2.2 |  | known limit |
| sharp-countersink-170 | meshed | meshed, pass | 1 / 8 / 17 | 21,048 | pass (0 / 0) |  | 3.1 |  | 3.7 |  | as expected |
| sharp-countersink-150 | meshed | meshed, warn | 1 / 8 / 17 | 21,205 | warn (0 / 1) |  | 3.3 |  | 3.9 |  | as expected |
| sharp-countersink-130 | meshed | meshed, pass | 1 / 8 / 17 | 21,243 | pass (0 / 0) |  | 3.8 |  | 3.9 |  | as expected |
| sharp-countersink-100 | meshed | meshed, pass | 1 / 8 / 17 | 21,127 | pass (0 / 0) |  | 3.5 |  | 4.2 |  | as expected |
| sharp-countersink-82 | meshed | meshed, pass | 1 / 8 / 17 | 21,078 | pass (0 / 0) |  | 3.5 |  | 3.8 |  | as expected |
| sharp-countersink-45 | meshed | meshed, pass | 1 / 8 / 17 | 20,843 | pass (0 / 0) |  | 3.3 |  | 4.1 |  | as expected |
| sharp-countersink-20 | meshed | meshed, pass | 1 / 8 / 17 | 20,422 | pass (0 / 0) |  | 3.3 |  | 3.7 |  | as expected |
| curved-sphere-whole | meshed | meshed, pass | 1 / 1 / 3 | 16,814 | pass (0 / 0) |  | 3.4 |  | 3.3 |  | as expected |
| curved-sphere-0.9999 | meshed | meshed, warn | 1 / 2 / 3 | 68,535 | warn (0 / 7) |  | 4.1 |  | 9.0 |  | as expected |
| curved-sphere-0.9 | meshed | meshed, pass | 1 / 2 / 3 | 16,786 | pass (0 / 0) |  | 3.6 |  | 3.5 |  | as expected |
| curved-sphere-0 | meshed | meshed, pass | 1 / 2 / 3 | 12,457 | pass (0 / 0) |  | 3.4 |  | 3.3 |  | as expected |
| curved-sphere-minus0.9 | meshed | meshed, warn | 1 / 2 / 3 | 3,587 | warn (0 / 2) |  | 3.3 |  | 2.6 |  | as expected |
| curved-sphere-minus0.999 | meshed | meshed, warn | 1 / 2 / 3 | 2,848 | warn (0 / 1444) |  | 3.8 |  | 3.0 |  | as expected |
| curved-sphere-minus0.99999 | meshed | meshed, warn | 1 / 2 / 3 | 2,822 | warn (0 / 2822) |  | 3.9 |  | 2.4 |  | as expected |
| curved-torus-50 | meshed | meshed, pass | 1 / 1 / 2 | 18,927 | pass (0 / 0) |  | 13.2 |  | 4.8 |  | as expected |
| curved-torus-10 | meshed | meshed, pass | 1 / 1 / 2 | 3,535 | pass (0 / 0) |  | 4.9 |  | 2.8 |  | as expected |
| curved-torus-3 | meshed | meshed, pass | 1 / 1 / 2 | 5,258 | pass (0 / 0) |  | 3.6 |  | 2.8 |  | as expected |
| curved-torus-1.5 | meshed | meshed, pass | 1 / 1 / 2 | 9,782 | pass (0 / 0) |  | 3.1 |  | 3.2 |  | as expected |
| curved-torus-1.05 | meshed | meshed, pass | 1 / 1 / 2 | 26,864 | pass (0 / 0) |  | 3.7 |  | 4.5 |  | as expected |
| curved-torus-1 | meshed | mesh time limit | 1 / 1 / 2 |  |  |  | 2.4 |  | 300.3 |  | **NOT as expected** |
| curved-torus-0.5 | meshed | meshed, warn; counts differ | 1 / 2 / 4 | 45,411 | warn (0 / 12) |  | 3.7 |  | 6.9 |  | **NOT as expected** |
| curved-revolved-spline-0 | meshed | mesh fault: topology_mismatch; counts differ | 1 / 2 / 2 |  |  |  | 3.4 |  | 0.5 |  | **NOT as expected** |
| curved-revolved-spline-0.2 | meshed | mesh fault: topology_mismatch; counts differ | 1 / 2 / 2 |  |  |  | 3.9 |  | 0.7 |  | **NOT as expected** |
| curved-revolved-spline-0.4 | meshed | mesh fault: topology_mismatch; counts differ | 1 / 2 / 2 |  |  |  | 4.2 |  | 0.5 |  | **NOT as expected** |
| curved-revolved-spline-0.6 | meshed | mesh fault: topology_mismatch; counts differ | 1 / 2 / 2 |  |  |  | 4.3 |  | 0.5 |  | **NOT as expected** |
| curved-revolved-spline-0.8 | meshed | mesh fault: topology_mismatch; counts differ | 1 / 2 / 2 |  |  |  | 5.7 |  | 0.7 |  | **NOT as expected** |
| curved-revolved-spline-0.95 | meshed | mesh fault: topology_mismatch; counts differ | 1 / 2 / 2 |  |  |  | 6.3 |  | 0.4 |  | **NOT as expected** |
| curved-revolved-spline-0.99 | meshed | mesh fault: topology_mismatch; counts differ | 1 / 2 / 2 |  |  |  | 5.3 |  | 0.7 |  | **NOT as expected** |
| curved-loft-0 | meshed | meshed, pass | 1 / 6 / 12 | 26,571 | pass (0 / 0) |  | 4.0 |  | 4.3 |  | as expected |
| curved-loft-30 | meshed | meshed, pass | 1 / 6 / 12 | 15,851 | pass (0 / 0) |  | 3.2 |  | 3.9 |  | as expected |
| curved-loft-60 | meshed | meshed, pass | 1 / 6 / 12 | 13,727 | pass (0 / 0) |  | 3.4 |  | 4.0 |  | as expected |
| curved-loft-120 | meshed | meshed, pass | 1 / 6 / 12 | 8,830 | pass (0 / 0) |  | 3.3 |  | 3.6 |  | as expected |
| curved-loft-150 | meshed | meshed, pass | 1 / 6 / 12 | 6,863 | pass (0 / 0) |  | 3.9 |  | 3.5 |  | as expected |
| curved-loft-170 | meshed | meshed, pass | 1 / 6 / 12 | 8,187 | pass (0 / 0) |  | 3.7 |  | 4.2 |  | as expected |
| curved-loft-179 | meshed | meshed, warn | 1 / 6 / 12 | 10,628 | warn (0 / 11) |  | 3.7 |  | 23.3 |  | as expected |
| units-size-1 | meshed | meshed, pass | 1 / 7 / 15 | 24,235 | pass (0 / 0) |  | 3.4 |  | 4.0 |  | as expected |
| units-size-5 | meshed | meshed, pass | 1 / 7 / 15 | 24,125 | pass (0 / 0) |  | 3.2 |  | 4.3 |  | as expected |
| units-size-20 | meshed | meshed, pass | 1 / 7 / 15 | 24,345 | pass (0 / 0) |  | 3.0 |  | 3.7 |  | as expected |
| units-size-100 | meshed | meshed, pass | 1 / 7 / 15 | 24,237 | pass (0 / 0) |  | 3.3 |  | 4.4 |  | as expected |
| units-size-500 | meshed | meshed, pass | 1 / 7 / 15 | 24,227 | pass (0 / 0) |  | 3.1 |  | 4.3 |  | as expected |
| units-size-5e+03 | meshed | meshed, pass | 1 / 7 / 15 | 24,227 | pass (0 / 0) |  | 3.1 |  | 3.9 |  | as expected |
| units-size-5e+04 | meshed | meshed, pass | 1 / 7 / 15 | 24,348 | pass (0 / 0) |  | 3.4 |  | 4.0 |  | as expected |
| units-unit-mm | meshed | meshed, pass | 1 / 7 / 15 | 24,237 | pass (0 / 0) |  | 3.7 |  | 4.3 |  | as expected |
| units-unit-m | meshed | meshed, pass | 1 / 7 / 15 | 24,237 | pass (0 / 0) |  | 3.3 |  | 4.3 |  | as expected |
| units-unit-cm | meshed | meshed, pass | 1 / 7 / 15 | 24,237 | pass (0 / 0) |  | 3.1 |  | 4.3 |  | as expected |
| units-unit-in | meshed | meshed, pass | 1 / 7 / 15 | 24,422 | pass (0 / 0) |  | 3.4 |  | 4.4 |  | as expected |
| units-unit-ft | meshed | meshed, pass | 1 / 7 / 15 | 24,358 | pass (0 / 0) |  | 3.2 |  | 4.4 |  | as expected |
| units-unit-line-mm-spaced | meshed | meshed, pass | 1 / 7 / 15 | 24,237 | pass (0 / 0) |  | 3.1 |  | 4.6 |  | as expected |
| units-unit-line-mm-compact | meshed | meshed, pass | 1 / 7 / 15 | 24,237 | pass (0 / 0) |  | 3.0 |  | 4.0 |  | as expected |
| units-unit-line-mm-lines | meshed | meshed, pass | 1 / 7 / 15 | 24,237 | pass (0 / 0) |  | 3.3 |  | 4.6 |  | as expected |
| units-unit-line-m-spaced | meshed | meshed, pass | 1 / 7 / 15 | 24,237 | pass (0 / 0) |  | 3.4 |  | 4.5 |  | as expected |
| units-unit-line-inch-lower-case | meshed | meshed, pass | 1 / 7 / 15 | 24,422 | pass (0 / 0) |  | 3.6 |  | 4.3 |  | as expected |
| units-unit-line-inch-plural | meshed | meshed, pass | 1 / 7 / 15 | 24,422 | pass (0 / 0) |  | 3.2 |  | 4.3 |  | as expected |
| units-unit-line-inch-by-the-metre | meshed | meshed, pass | 1 / 7 / 15 | 24,422 | pass (0 / 0) |  | 3.3 |  | 4.3 |  | as expected |
| units-unit-line-foot-lower-case | meshed | meshed, pass | 1 / 7 / 15 | 24,358 | pass (0 / 0) |  | 3.7 |  | 4.1 |  | as expected |
| units-unit-line-mm-by-conversion | meshed | meshed, pass | 1 / 7 / 15 | 24,237 | pass (0 / 0) |  | 3.2 |  | 4.3 |  | as expected |
| units-unit-line-micrometre | import refused: unit_unreadable | import refused: unit_unreadable |  |  |  |  | 0.0 |  |  |  | as expected |
| units-confirmed-mm-as-m | meshed | meshed, pass | 1 / 7 / 15 | 24,281 | pass (0 / 0) |  | 3.3 |  | 4.4 |  | as expected |
| units-confirmed-mm-as-in | meshed | meshed, pass | 1 / 7 / 15 | 24,387 | pass (0 / 0) |  | 3.3 |  | 4.3 |  | as expected |
| units-confirmed-mm-as-cm | meshed | meshed, pass | 1 / 7 / 15 | 24,368 | pass (0 / 0) |  | 3.5 |  | 4.6 |  | as expected |
| units-confirmed-m-as-mm | known limit: mesh refused: mesher_failed | mesh refused: mesher_failed | 1 / 7 / 15 |  |  |  | 3.4 |  | 3.8 |  | known limit |
| units-confirmed-in-as-mm | meshed | meshed, pass | 1 / 7 / 15 | 24,303 | pass (0 / 0) |  | 3.2 |  | 4.8 |  | as expected |
| units-confirmed-m-as-ft | meshed | meshed, pass | 1 / 7 / 15 | 24,278 | pass (0 / 0) |  | 3.6 |  | 4.2 |  | as expected |
| together-touching-whole-face | meshed | meshed, pass | 2 / 12 / 24 | 25,311 | pass (0 / 0) |  | 5.7 |  | 4.9 |  | as expected |
| together-touching-part-of-a-face | meshed | meshed, pass | 2 / 13 / 28 | 14,066 | pass (0 / 0) |  | 7.2 |  | 5.7 |  | as expected |
| together-touching-edge | meshed | meshed, pass | 2 / 12 / 24 | 9,506 | pass (0 / 0) |  | 5.5 |  | 3.1 |  | as expected |
| together-touching-point | meshed | meshed, pass | 2 / 12 / 24 | 5,737 | pass (0 / 0) |  | 5.1 |  | 2.7 |  | as expected |
| together-gap-1 | meshed | meshed, pass | 2 / 12 / 24 | 13,879 | pass (0 / 0) |  | 5.4 |  | 3.7 |  | as expected |
| together-gap-0.282 | meshed | meshed, pass | 2 / 12 / 24 | 13,778 | pass (0 / 0) |  | 5.4 |  | 3.6 |  | as expected |
| together-gap-0.0794 | meshed | meshed, pass | 2 / 12 / 24 | 13,813 | pass (0 / 0) |  | 5.8 |  | 3.9 |  | as expected |
| together-gap-0.0224 | meshed | meshed, pass | 2 / 12 / 24 | 13,842 | pass (0 / 0) |  | 5.6 |  | 3.8 |  | as expected |
| together-gap-0.0063 | meshed | meshed, pass | 2 / 12 / 24 | 13,813 | pass (0 / 0) |  | 5.3 |  | 3.8 |  | as expected |
| together-gap-0.00177 | meshed | meshed, pass | 2 / 12 / 24 | 13,719 | pass (0 / 0) |  | 5.3 |  | 3.8 |  | as expected |
| together-gap-0.0005 | meshed | meshed, pass | 2 / 12 / 24 | 13,642 | pass (0 / 0) |  | 5.3 |  | 3.7 |  | as expected |
| together-gap-at-an-angle-1 | meshed | meshed, pass | 2 / 12 / 24 | 13,929 | pass (0 / 0) |  | 5.4 |  | 3.6 |  | as expected |
| together-gap-at-an-angle-0.282 | meshed | meshed, pass | 2 / 12 / 24 | 13,758 | pass (0 / 0) |  | 5.4 |  | 4.0 |  | as expected |
| together-gap-at-an-angle-0.0794 | meshed | meshed, pass | 2 / 12 / 24 | 13,838 | pass (0 / 0) |  | 5.7 |  | 3.8 |  | as expected |
| together-gap-at-an-angle-0.0224 | meshed | meshed, pass | 2 / 12 / 24 | 13,829 | pass (0 / 0) |  | 5.4 |  | 3.7 |  | as expected |
| together-gap-at-an-angle-0.0063 | meshed | meshed, pass | 2 / 12 / 24 | 13,687 | pass (0 / 0) |  | 5.7 |  | 3.7 |  | as expected |
| together-gap-at-an-angle-0.00177 | meshed | meshed, pass | 2 / 12 / 24 | 13,688 | pass (0 / 0) |  | 5.3 |  | 3.6 |  | as expected |
| together-gap-at-an-angle-0.0005 | meshed | meshed, pass | 2 / 12 / 24 | 13,819 | pass (0 / 0) |  | 5.7 |  | 3.7 |  | as expected |
| together-overlap-1 | meshed | meshed, pass | 2 / 12 / 24 | 13,683 | pass (0 / 0) |  | 5.4 |  | 4.2 |  | as expected |
| together-overlap-0.282 | meshed | meshed, pass | 2 / 12 / 24 | 13,771 | pass (0 / 0) |  | 5.4 |  | 3.5 |  | as expected |
| together-overlap-0.0794 | meshed | meshed, pass | 2 / 12 / 24 | 13,802 | pass (0 / 0) |  | 5.1 |  | 4.0 |  | as expected |
| together-overlap-0.0224 | meshed | meshed, pass | 2 / 12 / 24 | 13,710 | pass (0 / 0) |  | 5.8 |  | 3.9 |  | as expected |
| together-overlap-0.0063 | meshed | meshed, pass | 2 / 12 / 24 | 13,791 | pass (0 / 0) |  | 5.9 |  | 3.7 |  | as expected |
| together-overlap-0.00177 | meshed | meshed, pass | 2 / 12 / 24 | 13,845 | pass (0 / 0) |  | 5.5 |  | 3.6 |  | as expected |
| together-overlap-0.0005 | meshed | meshed, pass; imprint differs; crossing bodies differ | 2 / 12 / 24 | 13,787 | pass (0 / 0) |  | 5.5 |  | 3.6 |  | **NOT as expected** |
| together-overlap-at-an-angle-1 | meshed | meshed, pass | 2 / 12 / 24 | 13,789 | pass (0 / 0) |  | 5.2 |  | 3.6 |  | as expected |
| together-overlap-at-an-angle-0.282 | meshed | meshed, pass | 2 / 12 / 24 | 13,804 | pass (0 / 0) |  | 5.9 |  | 3.5 |  | as expected |
| together-overlap-at-an-angle-0.0794 | meshed | meshed, pass | 2 / 12 / 24 | 13,868 | pass (0 / 0) |  | 5.8 |  | 3.5 |  | as expected |
| together-overlap-at-an-angle-0.0224 | meshed | meshed, pass | 2 / 12 / 24 | 13,734 | pass (0 / 0) |  | 5.2 |  | 3.9 |  | as expected |
| together-overlap-at-an-angle-0.0063 | meshed | meshed, pass | 2 / 12 / 24 | 13,843 | pass (0 / 0) |  | 6.0 |  | 3.9 |  | as expected |
| together-overlap-at-an-angle-0.00177 | meshed | meshed, pass | 2 / 12 / 24 | 13,742 | pass (0 / 0) |  | 5.8 |  | 3.5 |  | as expected |
| together-overlap-at-an-angle-0.0005 | meshed | meshed, pass | 2 / 12 / 24 | 13,821 | pass (0 / 0) |  | 5.4 |  | 3.9 |  | as expected |
| together-pin-in-hole-1 | meshed | meshed, pass | 2 / 10 / 18 | 24,731 | pass (0 / 0) |  | 4.8 |  | 4.9 |  | as expected |
| together-pin-in-hole-0.282 | meshed | meshed, pass | 2 / 10 / 18 | 24,946 | pass (0 / 0) |  | 5.7 |  | 4.7 |  | as expected |
| together-pin-in-hole-0.0794 | meshed | meshed, pass | 2 / 10 / 18 | 25,101 | pass (0 / 0) |  | 6.0 |  | 4.6 |  | as expected |
| together-pin-in-hole-0.0224 | meshed | meshed, pass | 2 / 10 / 18 | 25,101 | pass (0 / 0) |  | 6.0 |  | 5.1 |  | as expected |
| together-pin-in-hole-0.0063 | meshed | meshed, pass | 2 / 10 / 18 | 25,072 | pass (0 / 0) |  | 5.4 |  | 4.8 |  | as expected |
| together-pin-in-hole-0.00177 | meshed | meshed, pass | 2 / 10 / 18 | 25,082 | pass (0 / 0) |  | 5.9 |  | 4.7 |  | as expected |
| together-pin-in-hole-0.0005 | meshed | meshed, pass | 2 / 10 / 18 | 25,162 | pass (0 / 0) |  | 5.8 |  | 5.1 |  | as expected |
| together-stack-2 | meshed | meshed, pass | 2 / 12 / 24 | 21,319 | pass (0 / 0) |  | 6.0 |  | 4.0 |  | as expected |
| together-stack-3 | meshed | meshed, pass | 3 / 18 / 36 | 27,471 | pass (0 / 0) |  | 6.1 |  | 5.4 |  | as expected |
| together-stack-5 | meshed | meshed, pass | 5 / 30 / 60 | 33,760 | pass (0 / 0) |  | 7.9 |  | 5.3 |  | as expected |
| together-stack-10 | meshed | meshed, pass | 10 / 60 / 120 | 28,438 | pass (0 / 0) |  | 8.3 |  | 5.4 |  | as expected |
| together-stack-20 | meshed | meshed, warn | 20 / 120 / 240 | 12,007 | warn (0 / 6) |  | 11.4 |  | 4.8 |  | as expected |
| together-stack-50 | meshed | meshed, warn | 50 / 300 / 600 | 13,756 | warn (0 / 2) |  | 20.2 |  | 7.9 |  | as expected |
| sweeps-rectangle-1 | meshed | meshed, pass | 1 / 6 / 12 | 1,920 | pass (0 / 0) |  | 3.3 |  | 3.8 |  | as expected |
| sweeps-rectangle-2.42 | meshed | meshed, pass | 1 / 6 / 12 | 3,024 | pass (0 / 0) |  | 3.8 |  | 4.1 |  | as expected |
| sweeps-rectangle-5.85 | meshed | meshed, pass | 1 / 6 / 12 | 2,340 | pass (0 / 0) |  | 3.7 |  | 4.1 |  | as expected |
| sweeps-rectangle-14.1 | meshed | meshed, pass | 1 / 6 / 12 | 558 | pass (0 / 0) |  | 3.8 |  | 3.5 |  | as expected |
| sweeps-rectangle-34.2 | meshed | meshed, pass | 1 / 6 / 12 | 512 | pass (0 / 0) |  | 3.8 |  | 3.3 |  | as expected |
| sweeps-rectangle-82.7 | meshed | meshed, pass | 1 / 6 / 12 | 512 | pass (0 / 0) |  | 3.7 |  | 3.5 |  | as expected |
| sweeps-rectangle-200 | meshed | meshed, pass | 1 / 6 / 12 | 800 | pass (0 / 0) |  | 3.7 |  | 4.0 |  | as expected |
| sweeps-with-holes-1 | meshed | meshed, pass | 1 / 8 / 18 | 2,240 | pass (0 / 0) |  | 4.3 |  | 4.2 |  | as expected |
| sweeps-with-holes-2.42 | meshed | meshed, pass | 1 / 8 / 18 | 4,928 | pass (0 / 0) |  | 4.6 |  | 4.9 |  | as expected |
| sweeps-with-holes-5.85 | meshed | meshed, pass | 1 / 8 / 18 | 5,796 | pass (0 / 0) |  | 4.4 |  | 5.8 |  | as expected |
| sweeps-with-holes-14.1 | meshed | meshed, pass | 1 / 8 / 18 | 2,784 | pass (0 / 0) |  | 4.9 |  | 4.1 |  | as expected |
| sweeps-with-holes-34.2 | meshed | meshed, warn; not swept | 1 / 8 / 18 | 19,677 | warn (0 / 4) |  | 6.8 |  | 6.0 |  | **NOT as expected** |
| sweeps-with-holes-82.7 | meshed | meshed, warn; not swept | 1 / 8 / 18 | 46,958 | warn (0 / 11) |  | 10.4 |  | 11.7 |  | **NOT as expected** |
| sweeps-with-holes-200 | meshed | meshed, warn; not swept | 1 / 8 / 18 | 113,713 | warn (0 / 12) |  | 15.9 |  | 29.9 |  | **NOT as expected** |
| sweeps-ell-1 | meshed | meshed, pass | 1 / 8 / 18 | 1,440 | pass (0 / 0) |  | 3.9 |  | 3.1 |  | as expected |
| sweeps-ell-2.42 | meshed | meshed, pass | 1 / 8 / 18 | 2,405 | pass (0 / 0) |  | 3.6 |  | 3.8 |  | as expected |
| sweeps-ell-5.85 | meshed | meshed, pass | 1 / 8 / 18 | 2,576 | pass (0 / 0) |  | 3.8 |  | 3.5 |  | as expected |
| sweeps-ell-14.1 | meshed | meshed, pass | 1 / 8 / 18 | 840 | pass (0 / 0) |  | 4.2 |  | 3.3 |  | as expected |
| sweeps-ell-34.2 | meshed | meshed, pass | 1 / 8 / 18 | 768 | pass (0 / 0) |  | 3.1 |  | 3.4 |  | as expected |
| sweeps-ell-82.7 | meshed | meshed, pass | 1 / 8 / 18 | 768 | pass (0 / 0) |  | 4.2 |  | 3.4 |  | as expected |
| sweeps-ell-200 | meshed | meshed, pass | 1 / 8 / 18 | 1,200 | pass (0 / 0) |  | 3.4 |  | 4.0 |  | as expected |
| sweeps-star-1 | meshed | meshed, pass | 1 / 12 / 30 | 1,152 | pass (0 / 0) |  | 3.4 |  | 5.2 |  | as expected |
| sweeps-star-2.42 | meshed | meshed, pass | 1 / 12 / 30 | 2,592 | pass (0 / 0) |  | 4.3 |  | 5.1 |  | as expected |
| sweeps-star-5.85 | meshed | meshed, pass | 1 / 12 / 30 | 3,572 | pass (0 / 0) |  | 3.9 |  | 5.6 |  | as expected |
| sweeps-star-14.1 | meshed | meshed, pass | 1 / 12 / 30 | 2,912 | pass (0 / 0) |  | 3.8 |  | 5.2 |  | as expected |
| sweeps-star-34.2 | meshed | meshed, warn; not swept | 1 / 12 / 30 | 1,947 | warn (0 / 2) |  | 4.1 |  | 4.6 |  | **NOT as expected** |
| sweeps-star-82.7 | meshed | meshed, pass; not swept | 1 / 12 / 30 | 1,825 | pass (0 / 0) |  | 4.3 |  | 5.1 |  | **NOT as expected** |
| sweeps-star-200 | meshed | meshed, pass; not swept | 1 / 12 / 30 | 4,321 | pass (0 / 0) |  | 3.5 |  | 5.1 |  | **NOT as expected** |
| sweeps-filleted-1 | meshed | meshed, pass | 1 / 10 / 24 | 2,080 | pass (0 / 0) |  | 4.2 |  | 3.7 |  | as expected |
| sweeps-filleted-2.42 | meshed | meshed, pass | 1 / 10 / 24 | 3,296 | pass (0 / 0) |  | 4.2 |  | 4.1 |  | as expected |
| sweeps-filleted-5.85 | meshed | meshed, pass | 1 / 10 / 24 | 3,328 | pass (0 / 0) |  | 5.2 |  | 4.1 |  | as expected |
| sweeps-filleted-14.1 | meshed | meshed, pass | 1 / 10 / 24 | 2,046 | pass (0 / 0) |  | 9.7 |  | 3.6 |  | as expected |
| sweeps-filleted-34.2 | meshed | meshed, pass | 1 / 10 / 24 | 3,965 | pass (0 / 0) |  | 22.8 |  | 4.7 |  | as expected |
| sweeps-filleted-82.7 | meshed | meshed, pass | 1 / 10 / 24 | 9,516 | pass (0 / 0) |  | 36.5 |  | 6.4 |  | as expected |
| sweeps-filleted-200 | meshed | meshed, pass | 1 / 10 / 24 | 22,997 | pass (0 / 0) |  | 31.5 |  | 12.0 |  | as expected |
| sweeps-nearly-draft-0.01 | meshed | meshed, pass | 1 / 6 / 12 | 6,088 | pass (0 / 0) |  | 3.2 |  | 2.9 |  | as expected |
| sweeps-nearly-draft-0.1 | meshed | meshed, pass | 1 / 6 / 12 | 6,136 | pass (0 / 0) |  | 3.0 |  | 2.7 |  | as expected |
| sweeps-nearly-draft-1 | meshed | meshed, pass | 1 / 6 / 12 | 6,435 | pass (0 / 0) |  | 3.1 |  | 2.8 |  | as expected |
| sweeps-nearly-boss-on-a-wall | meshed | meshed, pass | 1 / 8 / 15 | 6,448 | pass (0 / 0) |  | 3.7 |  | 2.9 |  | as expected |
| sweeps-nearly-blind-hole | meshed | meshed, pass | 1 / 8 / 15 | 24,142 | pass (0 / 0) |  | 3.9 |  | 5.3 |  | as expected |
| sweeps-nearly-thin-flange | meshed | meshed, pass; fewer elements through the thickness than asked | 1 / 8 / 18 | 1,107 | pass (0 / 0) |  | 3.3 |  | 3.7 |  | **NOT as expected** |
| sweeps-in-metres-rectangle | meshed | meshed, pass | 1 / 6 / 12 | 558 | pass (0 / 0) |  | 3.5 |  | 3.2 |  | as expected |
| sweeps-in-metres-with-holes | meshed | meshed, pass | 1 / 8 / 18 | 2,784 | pass (0 / 0) |  | 4.5 |  | 4.4 |  | as expected |
| sweeps-in-metres-ell | meshed | meshed, pass | 1 / 8 / 18 | 840 | pass (0 / 0) |  | 4.3 |  | 3.7 |  | as expected |
| sweeps-in-metres-star | meshed | meshed, pass | 1 / 12 / 30 | 2,968 | pass (0 / 0) |  | 3.5 |  | 5.9 |  | as expected |
| sweeps-in-metres-filleted | meshed | meshed, pass | 1 / 10 / 24 | 2,046 | pass (0 / 0) |  | 9.0 |  | 4.2 |  | as expected |
| sweeps-in-metres-draft-0.01 | meshed | meshed, pass | 1 / 6 / 12 | 5,987 | pass (0 / 0) |  | 3.7 |  | 3.7 |  | as expected |
| sweeps-in-metres-boss-on-a-wall | meshed | meshed, pass | 1 / 8 / 15 | 6,448 | pass (0 / 0) |  | 3.8 |  | 3.2 |  | as expected |
| sweeps-in-metres-blind-hole | meshed | meshed, pass | 1 / 8 / 15 | 24,142 | pass (0 / 0) |  | 3.5 |  | 5.6 |  | as expected |
| sweeps-in-metres-thin-flange | meshed | meshed, pass; fewer elements through the thickness than asked | 1 / 8 / 18 | 1,107 | pass (0 / 0) |  | 4.5 |  | 3.5 |  | **NOT as expected** |
| steps-split-through-a-hole | meshed | meshed, pass | 1 / 7 / 15 | 24,767 | pass (0 / 0) |  | 4.1 | 7.5 | 4.5 |  | as expected |
| steps-split-through-a-hole-one-side-kept | meshed | meshed, pass | 1 / 7 / 15 | 23,684 | pass (0 / 0) |  | 3.7 | 6.9 | 5.0 |  | as expected |
| steps-split-tangent-to-a-hole | meshed | meshed, warn | 1 / 7 / 15 | 24,791 | warn (0 / 6) |  | 4.4 | 7.2 | 4.8 |  | as expected |
| steps-split-past-the-part | prepare refused: step_failed | prepare refused: step_failed | 1 / 7 / 15 |  |  |  | 3.4 | 3.3 |  |  | as expected |
| steps-split-tangent-to-a-fillet | meshed | meshed, warn | 1 / 9 / 21 | 9,974 | warn (0 / 2) |  | 3.3 | 7.4 | 3.1 |  | as expected |
| steps-split-touching-a-fillet | prepare refused: step_failed | prepare refused: step_failed | 1 / 7 / 15 |  |  |  | 3.3 | 3.0 |  |  | as expected |
| steps-split-near-a-face-10 | meshed | meshed, pass | 1 / 6 / 12 | 13,291 | pass (0 / 0) |  | 3.3 | 7.5 | 3.5 |  | as expected |
| steps-split-near-a-face-2.15 | meshed | meshed, warn | 1 / 6 / 12 | 18,630 | warn (0 / 1) |  | 3.7 | 6.3 | 4.0 |  | as expected |
| steps-split-near-a-face-0.464 | meshed | meshed, warn | 1 / 6 / 12 | 151,365 | warn (0 / 14) |  | 3.6 | 7.4 | 19.0 |  | as expected |
| steps-split-near-a-face-0.1 | meshed | meshed, warn | 1 / 6 / 12 | 859,435 | warn (0 / 41) |  | 3.5 | 6.7 | 137.7 |  | as expected |
| steps-split-near-a-face-0.0215 | meshed | meshed, warn | 1 / 6 / 12 | 818,745 | warn (0 / 138314) |  | 3.4 | 6.9 | 138.9 |  | as expected |
| steps-split-near-a-face-0.00464 | meshed | meshed, warn | 1 / 6 / 12 | 829,851 | warn (0 / 236116) |  | 3.4 | 6.4 | 137.4 |  | as expected |
| steps-split-near-a-face-0.001 | meshed | meshed, warn | 1 / 6 / 12 | 803,195 | warn (0 / 234811) |  | 3.3 | 6.3 | 135.0 |  | as expected |
| steps-imprint-part-of-a-face | meshed | meshed, pass | 2 / 13 / 28 | 14,066 | pass (0 / 0) |  | 6.6 | 6.7 | 3.3 |  | as expected |
| steps-imprint-whole-face | meshed | meshed, pass | 2 / 12 / 24 | 25,311 | pass (0 / 0) |  | 5.5 | 7.3 | 4.3 |  | as expected |
| steps-imprint-edge | meshed | meshed, pass | 2 / 12 / 24 | 9,506 | pass (0 / 0) |  | 4.9 | 7.0 | 2.5 |  | as expected |
| steps-imprint-gap-within-the-tolerance | prepare refused: step_failed | prepare refused: step_failed | 2 / 12 / 24 |  |  |  | 5.5 | 3.9 |  |  | as expected |
| steps-imprint-gap-beyond-the-tolerance | meshed | meshed, pass | 2 / 12 / 24 | 13,703 | pass (0 / 0) |  | 5.4 | 6.2 | 3.4 |  | as expected |
| steps-suppress-one-of-two-blocks | meshed | meshed, pass | 2 / 13 / 28 | 13,346 | pass (0 / 0) |  | 7.2 | 7.1 | 3.5 |  | as expected |
| steps-suppress-the-middle-of-a-stack | meshed | meshed, pass | 3 / 18 / 36 | 18,241 | pass (0 / 0) |  | 6.4 | 6.8 | 4.0 |  | as expected |
| steps-suppress-a-pin-from-its-hole | meshed | meshed, pass | 2 / 10 / 18 | 22,774 | pass (0 / 0) |  | 5.4 | 6.4 | 4.6 |  | as expected |
| steps-suppress-every-body | prepare refused: step_failed | prepare refused: step_failed | 2 / 13 / 28 |  |  |  | 7.0 | 3.0 |  |  | as expected |
| repair-strip-face-0.01 | meshed | meshed, pass | 1 / 8 / 18 | 7,265 | pass (0 / 0) |  | 3.9 |  | 2.9 | 2.8 | as expected |
| repair-strip-face-0.00316 | meshed | meshed, warn | 1 / 8 / 18 | 7,152 | warn (0 / 40) |  | 3.3 |  | 2.7 | 2.8 | as expected |
| repair-strip-face-0.001 | meshed | meshed, warn | 1 / 8 / 18 | 7,177 | warn (0 / 40) |  | 3.5 |  | 3.1 | 3.0 | as expected |
| repair-strip-face-0.000316 | meshed | meshed, warn | 1 / 8 / 18 | 7,222 | warn (0 / 40) |  | 3.4 |  | 3.2 | 2.6 | as expected |
| repair-strip-face-0.0001 | meshed | meshed, warn | 1 / 8 / 18 | 7,144 | warn (0 / 40) |  | 3.7 |  | 2.9 | 5.8 | as expected |
| repair-strip-face-3.16e-05 | meshed | meshed, warn | 1 / 8 / 18 | 7,186 | warn (0 / 40) |  | 3.8 |  | 2.6 | 6.1 | as expected |
| repair-strip-face-1e-05 | meshed | meshed, warn | 1 / 8 / 18 | 7,126 | warn (0 / 40) |  | 3.2 |  | 2.8 | 6.0 | as expected |
| repair-nearly-one-plane-5 | meshed | meshed, pass | 1 / 7 / 15 | 6,528 | pass (0 / 0) |  | 3.5 |  | 3.0 | 2.8 | as expected |
| repair-nearly-one-plane-1.21 | meshed | meshed, pass | 1 / 7 / 15 | 6,440 | pass (0 / 0) |  | 4.0 |  | 2.8 | 2.6 | as expected |
| repair-nearly-one-plane-0.292 | meshed | meshed, pass | 1 / 7 / 15 | 6,203 | pass (0 / 0) |  | 3.5 |  | 2.9 | 2.6 | as expected |
| repair-nearly-one-plane-0.0707 | meshed | meshed, pass | 1 / 7 / 15 | 6,236 | pass (0 / 0) |  | 3.3 |  | 2.8 | 2.6 | as expected |
| repair-nearly-one-plane-0.0171 | meshed | meshed, pass | 1 / 7 / 15 | 6,306 | pass (0 / 0) |  | 3.2 |  | 2.6 | 3.3 | as expected |
| repair-nearly-one-plane-0.00414 | meshed | meshed, pass | 1 / 7 / 15 | 6,172 | pass (0 / 0) |  | 3.6 |  | 3.0 | 2.9 | as expected |
| repair-nearly-one-plane-0.001 | meshed | meshed, pass | 1 / 7 / 15 | 6,165 | pass (0 / 0) |  | 4.2 |  | 2.7 | 2.9 | as expected |
| damaged-plate-face-left-out | import refused: open_sheet | import refused: open_sheet |  |  |  |  | 2.3 |  |  |  | as expected |
| damaged-plate-face-twice | meshed | meshed, warn | 1 / 6 / 12 | 13,220 | warn (0 / 1) |  | 4.4 |  | 3.5 |  | as expected |
| damaged-plate-face-turned-over | meshed | meshed, pass | 1 / 6 / 12 | 13,150 | pass (0 / 0) |  | 4.3 |  | 3.2 |  | as expected |
| damaged-plate-cut-short | import refused: step_unreadable | import refused: step_unreadable |  |  |  |  | 0.0 |  |  |  | as expected |
| damaged-plate-end-missing | import refused: step_unreadable | import refused: step_unreadable |  |  |  |  | 2.2 |  |  |  | as expected |
| damaged-plate-surface-missing | import refused: step_unreadable | import refused: step_unreadable |  |  |  |  | 0.0 |  |  |  | as expected |
| damaged-plate-edge-missing | import refused: step_unreadable | import refused: step_unreadable |  |  |  |  | 0.0 |  |  |  | as expected |
| damaged-plate-vertex-missing | import refused: step_unreadable | import refused: step_unreadable |  |  |  |  | 0.0 |  |  |  | as expected |
| damaged-holed-block-face-left-out | import refused: open_sheet | import refused: open_sheet |  |  |  |  | 1.7 |  |  |  | as expected |
| damaged-holed-block-face-twice | meshed | meshed, pass | 1 / 7 / 15 | 23,904 | pass (0 / 0) |  | 3.7 |  | 4.4 |  | as expected |
| damaged-holed-block-face-turned-over | meshed | meshed, pass | 1 / 7 / 15 | 23,899 | pass (0 / 0) |  | 3.1 |  | 4.5 |  | as expected |
| damaged-holed-block-cut-short | import refused: step_unreadable | import refused: step_unreadable |  |  |  |  | 0.0 |  |  |  | as expected |
| damaged-holed-block-end-missing | import refused: step_unreadable | import refused: step_unreadable |  |  |  |  | 1.7 |  |  |  | as expected |
| damaged-holed-block-surface-missing | import refused: step_unreadable | import refused: step_unreadable |  |  |  |  | 0.0 |  |  |  | as expected |
| damaged-holed-block-edge-missing | import refused: step_unreadable | import refused: step_unreadable |  |  |  |  | 0.0 |  |  |  | as expected |
| damaged-holed-block-vertex-missing | import refused: step_unreadable | import refused: step_unreadable |  |  |  |  | 0.0 |  |  |  | as expected |
| damaged-two-blocks-face-left-out | meshed | meshed, warn | 1 / 6 / 12 | 30,688 | warn (0 / 1) | open_sheet | 4.0 |  | 4.2 |  | as expected |
| damaged-two-blocks-face-twice | meshed | meshed, pass | 2 / 13 / 28 | 14,074 | pass (0 / 0) |  | 6.2 |  | 3.9 |  | as expected |
| damaged-two-blocks-face-turned-over | meshed | meshed, pass | 2 / 13 / 28 | 14,022 | pass (0 / 0) |  | 6.3 |  | 3.9 |  | as expected |
| damaged-two-blocks-cut-short | import refused: step_unreadable | import refused: step_unreadable |  |  |  |  | 0.0 |  |  |  | as expected |
| damaged-two-blocks-end-missing | import refused: step_unreadable | import refused: step_unreadable |  |  |  |  | 1.5 |  |  |  | as expected |
| damaged-two-blocks-surface-missing | import refused: step_unreadable | import refused: step_unreadable |  |  |  |  | 0.0 |  |  |  | as expected |
| damaged-two-blocks-edge-missing | import refused: step_unreadable | import refused: step_unreadable |  |  |  |  | 0.0 |  |  |  | as expected |
| damaged-two-blocks-vertex-missing | import refused: step_unreadable | import refused: step_unreadable |  |  |  |  | 0.0 |  |  |  | as expected |
