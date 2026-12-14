# Files from outside the project: the record of each file's outcome

Recorded from https://github.com/Triya-Labs/ClearFEA/actions/runs/49201970697, on a machine of 4 processors, 4 parts side by side (`python -m harness.families --external DIR`), the import stopped at 120 s and the mesh at 300 s. Rows written again since, one by one, are as their own pull requests ran them. `outcomes.json` beside this file holds the same rows for the machine, and `python -m harness.robustness` holds a run to them (`docs/VERIFICATION.md`, "The baselines of the families and the outside files"). The files themselves are never committed: `python -m external` fetches them by the list `sources.json`.

233 parts: 226 imported, 222 meshed (verdicts: pass 170, warn 51, fail 1); 217 as expected, 7 says why, 9 NOT as expected; 6424 s in the jobs

## By source

| Source | Group | Parts | Imported | Meshed | pass / warn / fail | as expected | says why | NOT as expected |
|---|---|---|---|---|---|---|---|---|
| nist | nist-ap203-geometry | 11 | 9 | 7 | 1 / 6 / 0 | 7 | 1 | 3 |
| nist | nist-ap203-pmi | 5 | 4 | 3 | 0 / 3 / 0 | 3 | 0 | 2 |
| nist | nist-ap242 | 16 | 13 | 12 | 0 / 11 / 1 | 7 | 6 | 3 |
| nist | nist-ap242-faceted | 1 | 0 | 0 | 0 / 0 / 0 | 0 | 0 | 1 |
| mfcad | mfcad | 200 | 200 | 200 | 169 / 31 / 0 | 200 | 0 | 0 |
| all |  | 233 | 226 | 222 | 170 / 51 / 1 | 217 | 7 | 9 |

## What is held as it is today

| Judged | Of | What the part did | Parts | Which |
|---|---|---|---|---|
| **NOT as expected** | nist | import fault: handover_mismatch | 6 | nist-ctc-05-asme1-rd, nist-ctc-02-asme1-ap203, nist-ctc-04-asme1-ap242-e1, nist-ftc-07-asme1-ap242-e2, nist-ftc-08-asme1-ap242-e1-tg, nist-stc-07-asme1-ap242-e3 |
| **NOT as expected** | nist | mesh time limit; the import's check blocks: open_sheet | 3 | nist-ctc-02-asme1-rc, nist-ctc-04-asme1-rd, nist-ctc-04-asme1-ap203 |
| says why | nist | meshed, warn; the import's check blocks: open_sheet | 4 | nist-ctc-02-asme1-ap242-e2, nist-ftc-09-asme1-ap242-e1, nist-ftc-10-asme1-ap242-e2, nist-stc-08-asme1-ap242-e3 |
| says why | nist | import refused: unit_unreadable | 1 | nist-ftc-07-asme1-rd |
| says why | nist | mesh refused: mesher_failed | 1 | nist-ftc-11-asme1-ap242-e2 |
| says why | nist | meshed, fail | 1 | nist-stc-10-asme1-ap242-e2 |

## Every file

| Part | Expected | Did | Bodies / faces / edges | Elements | Verdict (failed / warned) | The check blocks on | Import s | Steps s | Mesh s | Repair s | Judged |
|---|---|---|---|---|---|---|---|---|---|---|---|
| nist-ctc-01-asme1-rd | as any file | meshed, warn | 1 / 139 / 388 | 238,823 | warn (0 / 27) |  | 13.0 |  | 40.7 |  | as expected |
| nist-ctc-02-asme1-rc | as any file | mesh time limit; the import's check blocks: open_sheet | 1 / 663 / 1642 |  |  | open_sheet | 64.0 |  | 300.2 |  | **NOT as expected** |
| nist-ctc-03-asme1-rc | as any file | meshed, warn | 1 / 139 / 410 | 550,852 | warn (0 / 224) |  | 17.1 |  | 119.8 |  | as expected |
| nist-ctc-04-asme1-rd | as any file | mesh time limit; the import's check blocks: open_sheet | 1 / 517 / 1270 |  |  | open_sheet | 71.3 |  | 300.5 |  | **NOT as expected** |
| nist-ctc-05-asme1-rd | as any file | import fault: handover_mismatch |  |  |  |  | 1.9 |  |  |  | **NOT as expected** |
| nist-ftc-06-asme1-rd | as any file | meshed, warn | 1 / 144 / 379 | 845,058 | warn (0 / 20) |  | 21.1 |  | 159.9 |  | as expected |
| nist-ftc-07-asme1-rd | as any file | import refused: unit_unreadable |  |  |  |  | 0.1 |  |  |  | says why |
| nist-ftc-08-asme1-rc | as any file | meshed, warn | 1 / 270 / 725 | 477,456 | warn (0 / 48) |  | 55.7 |  | 96.1 |  | as expected |
| nist-ftc-09-asme1-rd | as any file | meshed, warn | 1 / 158 / 454 | 292,431 | warn (0 / 1) |  | 13.5 |  | 55.9 |  | as expected |
| nist-ftc-10-asme1-rb | as any file | meshed, warn | 1 / 214 / 501 | 480,562 | warn (0 / 24) |  | 44.7 |  | 97.4 |  | as expected |
| nist-ftc-11-asme1-rb | as any file | meshed, pass | 1 / 6 / 12 | 17,305 | pass (0 / 0) |  | 6.6 |  | 4.0 |  | as expected |
| nist-ctc-01-asme1-ap203 | as any file | meshed, warn | 1 / 139 / 388 | 238,823 | warn (0 / 27) |  | 10.7 |  | 40.2 |  | as expected |
| nist-ctc-02-asme1-ap203 | as any file | import fault: handover_mismatch |  |  |  |  | 3.8 |  |  |  | **NOT as expected** |
| nist-ctc-03-asme1-ap203 | as any file | meshed, warn | 1 / 139 / 410 | 550,852 | warn (0 / 224) |  | 16.4 |  | 118.5 |  | as expected |
| nist-ctc-04-asme1-ap203 | as any file | mesh time limit; the import's check blocks: open_sheet | 1 / 405 / 1022 |  |  | open_sheet | 72.2 |  | 300.4 |  | **NOT as expected** |
| nist-ctc-05-asme1-ap203 | as any file | meshed, warn | 1 / 156 / 398 | 214,103 | warn (0 / 123) |  | 15.5 |  | 34.9 |  | as expected |
| nist-ctc-01-asme1-ap242-e1 | as any file | meshed, warn | 1 / 117 / 318 | 97,558 | warn (0 / 20) |  | 9.3 |  | 14.6 |  | as expected |
| nist-ctc-02-asme1-ap242-e2 | as any file | meshed, warn; the import's check blocks: open_sheet | 1 / 635 / 1434 | 716,361 | warn (0 / 661) | open_sheet | 57.4 |  | 172.4 |  | says why |
| nist-ctc-03-asme1-ap242-e2 | as any file | meshed, warn | 1 / 120 / 354 | 361,227 | warn (0 / 372) |  | 16.7 |  | 73.5 |  | as expected |
| nist-ctc-04-asme1-ap242-e1 | as any file | import fault: handover_mismatch |  |  |  |  | 2.7 |  |  |  | **NOT as expected** |
| nist-ctc-05-asme1-ap242-e1 | as any file | meshed, warn | 1 / 156 / 387 | 220,394 | warn (0 / 124) |  | 14.3 |  | 36.5 |  | as expected |
| nist-ftc-06-asme1-ap242-e2 | as any file | meshed, warn | 1 / 187 / 486 | 837,001 | warn (0 / 30) |  | 23.8 |  | 167.0 |  | as expected |
| nist-ftc-07-asme1-ap242-e2 | as any file | import fault: handover_mismatch |  |  |  |  | 2.3 |  |  |  | **NOT as expected** |
| nist-ftc-08-asme1-ap242-e1-tg | as any file | import fault: handover_mismatch |  |  |  |  | 1.9 |  |  |  | **NOT as expected** |
| nist-ftc-08-asme1-ap242-e2 | as any file | meshed, warn | 1 / 247 / 660 | 476,080 | warn (0 / 41) |  | 57.1 |  | 98.7 |  | as expected |
| nist-ftc-09-asme1-ap242-e1 | as any file | meshed, warn; the import's check blocks: open_sheet | 1 / 158 / 454 | 297,736 | warn (0 / 6) | open_sheet | 15.1 |  | 58.1 |  | says why |
| nist-ftc-10-asme1-ap242-e2 | as any file | meshed, warn; the import's check blocks: open_sheet | 1 / 264 / 815 | 483,668 | warn (0 / 17) | open_sheet | 51.3 |  | 204.5 |  | says why |
| nist-ftc-11-asme1-ap242-e2 | as any file | mesh refused: mesher_failed | 1 / 42 / 112 |  |  |  | 75.7 |  | 18.5 |  | says why |
| nist-stc-06-asme1-ap242-e3 | as any file | meshed, warn | 1 / 144 / 370 | 827,096 | warn (0 / 20) |  | 23.3 |  | 155.4 |  | as expected |
| nist-stc-07-asme1-ap242-e3 | as any file | import fault: handover_mismatch |  |  |  |  | 2.3 |  |  |  | **NOT as expected** |
| nist-stc-08-asme1-ap242-e3 | as any file | meshed, warn; the import's check blocks: open_sheet | 1 / 270 / 725 | 477,505 | warn (0 / 38) | open_sheet | 54.1 |  | 93.7 |  | says why |
| nist-stc-09-asme1-ap242-e3 | as any file | meshed, warn | 1 / 125 / 392 | 294,878 | warn (0 / 3) |  | 14.5 |  | 56.4 |  | as expected |
| nist-stc-10-asme1-ap242-e2 | as any file | meshed, fail | 1 / 256 / 633 | 612,336 | fail (315 / 149) |  | 50.4 |  | 122.2 |  | says why |
| mfcad-0-0-0-11-14-23 | as any file | meshed, pass | 1 / 19 / 48 | 28,708 | pass (0 / 0) |  | 3.3 |  | 4.2 |  | as expected |
| mfcad-0-0-1-2-9-23 | as any file | meshed, pass | 1 / 19 / 51 | 29,392 | pass (0 / 0) |  | 3.2 |  | 4.3 |  | as expected |
| mfcad-0-0-1-4-12-23 | as any file | meshed, pass | 1 / 18 / 48 | 30,653 | pass (0 / 0) |  | 3.3 |  | 4.6 |  | as expected |
| mfcad-0-0-3-4-13-23 | as any file | meshed, pass | 1 / 19 / 51 | 27,568 | pass (0 / 0) |  | 3.6 |  | 4.2 |  | as expected |
| mfcad-0-0-3-6-9-23 | as any file | meshed, warn | 1 / 20 / 51 | 27,614 | warn (0 / 1) |  | 3.4 |  | 4.3 |  | as expected |
| mfcad-0-0-3-7-12-23 | as any file | meshed, pass | 1 / 18 / 48 | 29,609 | pass (0 / 0) |  | 3.7 |  | 4.4 |  | as expected |
| mfcad-0-0-5-5-11-23 | as any file | meshed, pass | 1 / 23 / 60 | 19,694 | pass (0 / 0) |  | 3.7 |  | 4.2 |  | as expected |
| mfcad-0-0-5-8-11-23 | as any file | meshed, pass | 1 / 19 / 48 | 30,101 | pass (0 / 0) |  | 3.5 |  | 4.6 |  | as expected |
| mfcad-0-0-6-11-14-23 | as any file | meshed, pass | 1 / 20 / 51 | 21,425 | pass (0 / 0) |  | 3.5 |  | 3.5 |  | as expected |
| mfcad-0-1-1-14-19 | as any file | meshed, pass | 1 / 16 / 42 | 26,100 | pass (0 / 0) |  | 3.5 |  | 4.1 |  | as expected |
| mfcad-0-1-1-7-12-23 | as any file | meshed, pass | 1 / 20 / 60 | 29,625 | pass (0 / 0) |  | 3.7 |  | 4.8 |  | as expected |
| mfcad-0-1-1-8-19 | as any file | meshed, pass | 1 / 17 / 51 | 306,201 | pass (0 / 0) |  | 3.3 |  | 34.6 |  | as expected |
| mfcad-0-1-11-19 | as any file | meshed, pass | 1 / 17 / 42 | 30,454 | pass (0 / 0) |  | 3.3 |  | 4.1 |  | as expected |
| mfcad-0-1-4-10-10-23 | as any file | meshed, pass | 1 / 23 / 57 | 29,004 | pass (0 / 0) |  | 3.7 |  | 4.2 |  | as expected |
| mfcad-0-12-12-19 | as any file | meshed, pass | 1 / 15 / 39 | 30,345 | pass (0 / 0) |  | 3.4 |  | 4.3 |  | as expected |
| mfcad-0-2-2-11-14-23 | as any file | meshed, pass | 1 / 25 / 66 | 88,526 | pass (0 / 0) |  | 3.6 |  | 10.4 |  | as expected |
| mfcad-0-2-2-6-8-23 | as any file | meshed, pass | 1 / 19 / 51 | 25,550 | pass (0 / 0) |  | 3.6 |  | 4.1 |  | as expected |
| mfcad-0-2-3-13-14-23 | as any file | meshed, pass | 1 / 22 / 60 | 27,971 | pass (0 / 0) |  | 4.1 |  | 4.4 |  | as expected |
| mfcad-0-2-3-4-7-23 | as any file | meshed, pass | 1 / 23 / 63 | 27,032 | pass (0 / 0) |  | 4.4 |  | 4.7 |  | as expected |
| mfcad-0-2-4-9-10-23 | as any file | meshed, pass | 1 / 23 / 57 | 29,639 | pass (0 / 0) |  | 3.9 |  | 4.8 |  | as expected |
| mfcad-0-2-6-9-19 | as any file | meshed, pass | 1 / 17 / 42 | 50,321 | pass (0 / 0) |  | 3.5 |  | 6.7 |  | as expected |
| mfcad-0-2-9-13-13-23 | as any file | meshed, pass | 1 / 19 / 48 | 30,319 | pass (0 / 0) |  | 3.8 |  | 4.6 |  | as expected |
| mfcad-0-3-11-12-13-23 | as any file | meshed, pass | 1 / 26 / 69 | 28,561 | pass (0 / 0) |  | 4.0 |  | 4.8 |  | as expected |
| mfcad-0-3-13-19 | as any file | meshed, pass | 1 / 15 / 39 | 29,346 | pass (0 / 0) |  | 4.0 |  | 4.4 |  | as expected |
| mfcad-0-3-14-14-14-23 | as any file | meshed, pass | 1 / 22 / 60 | 27,941 | pass (0 / 0) |  | 3.6 |  | 4.6 |  | as expected |
| mfcad-0-3-4-4-13-23 | as any file | meshed, pass | 1 / 21 / 57 | 28,063 | pass (0 / 0) |  | 3.6 |  | 4.1 |  | as expected |
| mfcad-0-3-5-6-6-23 | as any file | meshed, pass | 1 / 19 / 51 | 28,458 | pass (0 / 0) |  | 3.9 |  | 4.8 |  | as expected |
| mfcad-0-3-8-8-9-23 | as any file | meshed, pass | 1 / 21 / 54 | 20,420 | pass (0 / 0) |  | 4.1 |  | 3.8 |  | as expected |
| mfcad-0-4-11-13-14-23 | as any file | meshed, pass | 1 / 22 / 57 | 26,090 | pass (0 / 0) |  | 3.9 |  | 4.6 |  | as expected |
| mfcad-0-4-4-5-8-23 | as any file | meshed, pass | 1 / 19 / 51 | 105,066 | pass (0 / 0) |  | 4.1 |  | 12.3 |  | as expected |
| mfcad-0-4-5-8-9-23 | as any file | meshed, pass | 1 / 16 / 39 | 28,242 | pass (0 / 0) |  | 3.6 |  | 4.3 |  | as expected |
| mfcad-0-4-6-6-14-23 | as any file | meshed, pass | 1 / 17 / 45 | 23,090 | pass (0 / 0) |  | 3.3 |  | 3.8 |  | as expected |
| mfcad-0-4-7-11-11-23 | as any file | meshed, pass | 1 / 27 / 69 | 95,399 | pass (0 / 0) |  | 4.4 |  | 10.6 |  | as expected |
| mfcad-0-4-9-10-14-23 | as any file | meshed, warn | 1 / 22 / 54 | 188,574 | warn (0 / 1) |  | 3.8 |  | 21.9 |  | as expected |
| mfcad-0-4-9-12-14-23 | as any file | meshed, pass | 1 / 21 / 54 | 30,992 | pass (0 / 0) |  | 3.5 |  | 4.3 |  | as expected |
| mfcad-0-5-10-12-14-23 | as any file | meshed, pass | 1 / 23 / 60 | 28,536 | pass (0 / 0) |  | 4.0 |  | 4.3 |  | as expected |
| mfcad-0-6-9-13-14-23 | as any file | meshed, pass | 1 / 18 / 45 | 26,207 | pass (0 / 0) |  | 3.7 |  | 4.0 |  | as expected |
| mfcad-0-7-7-10-11-23 | as any file | meshed, pass | 1 / 25 / 63 | 28,666 | pass (0 / 0) |  | 4.3 |  | 4.6 |  | as expected |
| mfcad-0-7-7-8-11-23 | as any file | meshed, pass | 1 / 22 / 57 | 21,248 | pass (0 / 0) |  | 3.9 |  | 3.9 |  | as expected |
| mfcad-0-7-8-11-12-23 | as any file | meshed, pass | 1 / 23 / 60 | 21,811 | pass (0 / 0) |  | 3.6 |  | 4.2 |  | as expected |
| mfcad-0-8-10-11-13-23 | as any file | meshed, pass | 1 / 23 / 57 | 24,419 | pass (0 / 0) |  | 4.3 |  | 4.1 |  | as expected |
| mfcad-0-8-11-14-14-23 | as any file | meshed, pass | 1 / 22 / 57 | 20,753 | pass (0 / 0) |  | 4.1 |  | 4.0 |  | as expected |
| mfcad-0-8-8-8-11-23 | as any file | meshed, pass | 1 / 18 / 45 | 19,836 | pass (0 / 0) |  | 3.7 |  | 4.1 |  | as expected |
| mfcad-1-1-2-11-12-23 | as any file | meshed, pass | 1 / 29 / 84 | 130,510 | pass (0 / 0) |  | 5.1 |  | 16.0 |  | as expected |
| mfcad-1-1-2-3-9-23 | as any file | meshed, warn | 1 / 29 / 78 | 312,116 | warn (0 / 1) |  | 4.8 |  | 39.7 |  | as expected |
| mfcad-1-1-2-4-19 | as any file | meshed, warn | 1 / 22 / 63 | 195,987 | warn (0 / 4) |  | 4.5 |  | 23.3 |  | as expected |
| mfcad-1-1-6-7-10-23 | as any file | meshed, pass | 1 / 22 / 57 | 27,720 | pass (0 / 0) |  | 3.5 |  | 4.3 |  | as expected |
| mfcad-1-1-6-8-12-23 | as any file | meshed, pass | 1 / 20 / 54 | 27,755 | pass (0 / 0) |  | 3.5 |  | 4.3 |  | as expected |
| mfcad-1-1-9-9-10-23 | as any file | meshed, pass | 1 / 25 / 60 | 33,672 | pass (0 / 0) |  | 3.7 |  | 5.1 |  | as expected |
| mfcad-1-1-9-9-12-23 | as any file | meshed, pass | 1 / 24 / 60 | 33,447 | pass (0 / 0) |  | 4.0 |  | 5.5 |  | as expected |
| mfcad-1-12-12-13-19 | as any file | meshed, pass | 1 / 19 / 51 | 28,929 | pass (0 / 0) |  | 3.4 |  | 4.5 |  | as expected |
| mfcad-1-2-14-19 | as any file | meshed, pass | 1 / 16 / 42 | 28,404 | pass (0 / 0) |  | 3.7 |  | 4.6 |  | as expected |
| mfcad-1-2-2-7-12-23 | as any file | meshed, warn | 1 / 30 / 96 | 471,955 | warn (0 / 2) |  | 4.2 |  | 60.9 |  | as expected |
| mfcad-1-2-3-8-11-23 | as any file | meshed, warn | 1 / 32 / 93 | 344,260 | warn (0 / 3) |  | 4.6 |  | 41.8 |  | as expected |
| mfcad-1-2-3-8-14-23 | as any file | meshed, warn | 1 / 29 / 93 | 26,678 | warn (0 / 3) |  | 4.2 |  | 4.5 |  | as expected |
| mfcad-1-2-5-5-11-23 | as any file | meshed, pass | 1 / 28 / 75 | 28,880 | pass (0 / 0) |  | 4.4 |  | 4.5 |  | as expected |
| mfcad-1-2-6-6-12-23 | as any file | meshed, warn | 1 / 21 / 57 | 645,409 | warn (0 / 2) |  | 3.4 |  | 89.5 |  | as expected |
| mfcad-1-2-7-8-8-23 | as any file | meshed, pass | 1 / 18 / 48 | 24,927 | pass (0 / 0) |  | 3.2 |  | 3.9 |  | as expected |
| mfcad-1-2-9-9-10-23 | as any file | meshed, warn | 1 / 29 / 72 | 180,906 | warn (0 / 8) |  | 4.3 |  | 21.9 |  | as expected |
| mfcad-1-3-10-13-13-23 | as any file | meshed, pass | 1 / 24 / 63 | 30,482 | pass (0 / 0) |  | 3.3 |  | 4.5 |  | as expected |
| mfcad-1-3-11-12-12-23 | as any file | meshed, warn | 1 / 34 / 99 | 32,319 | warn (0 / 11) |  | 4.5 |  | 5.4 |  | as expected |
| mfcad-1-3-3-10-19 | as any file | meshed, warn | 1 / 33 / 96 | 72,476 | warn (0 / 6) |  | 4.5 |  | 9.1 |  | as expected |
| mfcad-1-3-3-8-11-23 | as any file | meshed, warn | 1 / 41 / 126 | 72,497 | warn (0 / 11) |  | 5.4 |  | 10.0 |  | as expected |
| mfcad-1-3-4-5-7-23 | as any file | meshed, warn | 1 / 25 / 69 | 179,149 | warn (0 / 1) |  | 4.2 |  | 22.0 |  | as expected |
| mfcad-1-3-5-5-10-23 | as any file | meshed, pass | 1 / 28 / 75 | 26,966 | pass (0 / 0) |  | 3.8 |  | 4.4 |  | as expected |
| mfcad-1-3-6-7-12-23 | as any file | meshed, warn | 1 / 27 / 81 | 28,911 | warn (0 / 1) |  | 4.1 |  | 4.6 |  | as expected |
| mfcad-1-3-7-8-11-23 | as any file | meshed, pass | 1 / 27 / 72 | 29,449 | pass (0 / 0) |  | 4.1 |  | 4.4 |  | as expected |
| mfcad-1-4-4-4-19 | as any file | meshed, pass | 1 / 18 / 48 | 28,296 | pass (0 / 0) |  | 3.7 |  | 4.7 |  | as expected |
| mfcad-1-4-4-5-8-23 | as any file | meshed, pass | 1 / 21 / 57 | 25,154 | pass (0 / 0) |  | 3.5 |  | 4.5 |  | as expected |
| mfcad-1-4-4-9-19 | as any file | meshed, warn | 1 / 19 / 48 | 29,553 | warn (0 / 4) |  | 3.5 |  | 4.7 |  | as expected |
| mfcad-1-4-5-7-14-23 | as any file | meshed, pass | 1 / 22 / 60 | 26,479 | pass (0 / 0) |  | 3.9 |  | 4.7 |  | as expected |
| mfcad-1-5-10-10-13-23 | as any file | meshed, pass | 1 / 25 / 63 | 28,787 | pass (0 / 0) |  | 4.2 |  | 5.1 |  | as expected |
| mfcad-1-5-11-11-19 | as any file | meshed, pass | 1 / 27 / 69 | 31,300 | pass (0 / 0) |  | 4.1 |  | 5.9 |  | as expected |
| mfcad-1-5-8-12-13-23 | as any file | meshed, warn | 1 / 21 / 57 | 65,678 | warn (0 / 1) |  | 3.7 |  | 8.5 |  | as expected |
| mfcad-1-5-8-9-19 | as any file | meshed, pass | 1 / 19 / 48 | 29,199 | pass (0 / 0) |  | 3.8 |  | 4.6 |  | as expected |
| mfcad-1-6-11-14-19 | as any file | meshed, pass | 1 / 21 / 54 | 26,852 | pass (0 / 0) |  | 3.9 |  | 4.4 |  | as expected |
| mfcad-1-6-7-11-19 | as any file | meshed, pass | 1 / 21 / 54 | 25,570 | pass (0 / 0) |  | 3.9 |  | 4.8 |  | as expected |
| mfcad-1-6-7-8-9-23 | as any file | meshed, pass | 1 / 20 / 51 | 22,725 | pass (0 / 0) |  | 3.7 |  | 4.0 |  | as expected |
| mfcad-1-7-11-19 | as any file | meshed, warn | 1 / 19 / 48 | 29,066 | warn (0 / 1) |  | 3.8 |  | 5.0 |  | as expected |
| mfcad-1-7-9-11-13-23 | as any file | meshed, pass | 1 / 25 / 63 | 26,728 | pass (0 / 0) |  | 4.4 |  | 4.3 |  | as expected |
| mfcad-1-8-10-10-19 | as any file | meshed, warn | 1 / 21 / 51 | 28,498 | warn (0 / 227) |  | 3.4 |  | 33.8 |  | as expected |
| mfcad-1-9-12-13-13-23 | as any file | meshed, pass | 1 / 21 / 54 | 55,062 | pass (0 / 0) |  | 3.8 |  | 7.0 |  | as expected |
| mfcad-10-10-12-14-14-23 | as any file | meshed, pass | 1 / 26 / 66 | 42,234 | pass (0 / 0) |  | 3.9 |  | 6.2 |  | as expected |
| mfcad-10-11-12-13-13-23 | as any file | meshed, pass | 1 / 26 / 66 | 29,373 | pass (0 / 0) |  | 3.9 |  | 5.0 |  | as expected |
| mfcad-11-12-12-14-14-23 | as any file | meshed, pass | 1 / 27 / 72 | 32,130 | pass (0 / 0) |  | 3.9 |  | 4.8 |  | as expected |
| mfcad-12-12-13-19 | as any file | meshed, pass | 1 / 16 / 42 | 28,437 | pass (0 / 0) |  | 3.0 |  | 4.2 |  | as expected |
| mfcad-2-10-10-11-14-23 | as any file | meshed, pass | 1 / 30 / 75 | 30,826 | pass (0 / 0) |  | 3.8 |  | 5.2 |  | as expected |
| mfcad-2-11-14-19 | as any file | meshed, pass | 1 / 20 / 51 | 27,363 | pass (0 / 0) |  | 3.9 |  | 4.3 |  | as expected |
| mfcad-2-12-14-14-19 | as any file | meshed, pass | 1 / 20 / 54 | 115,438 | pass (0 / 0) |  | 3.7 |  | 14.9 |  | as expected |
| mfcad-2-13-13-13-13-23 | as any file | meshed, pass | 1 / 18 / 48 | 25,928 | pass (0 / 0) |  | 3.6 |  | 4.3 |  | as expected |
| mfcad-2-2-5-12-14-23 | as any file | meshed, pass | 1 / 22 / 60 | 46,085 | pass (0 / 0) |  | 3.6 |  | 6.5 |  | as expected |
| mfcad-2-2-7-9-13-23 | as any file | meshed, pass | 1 / 23 / 60 | 78,022 | pass (0 / 0) |  | 3.8 |  | 9.8 |  | as expected |
| mfcad-2-2-8-8-10-23 | as any file | meshed, pass | 1 / 23 / 60 | 27,384 | pass (0 / 0) |  | 3.7 |  | 4.8 |  | as expected |
| mfcad-2-3-10-13-19 | as any file | meshed, warn | 1 / 29 / 84 | 31,579 | warn (0 / 4) |  | 4.6 |  | 5.6 |  | as expected |
| mfcad-2-3-10-14-19 | as any file | meshed, pass | 1 / 24 / 63 | 29,101 | pass (0 / 0) |  | 3.8 |  | 4.7 |  | as expected |
| mfcad-2-3-3-5-19 | as any file | meshed, pass | 1 / 30 / 96 | 387,004 | pass (0 / 0) |  | 3.6 |  | 52.0 |  | as expected |
| mfcad-2-3-3-8-11-23 | as any file | meshed, warn | 1 / 41 / 126 | 83,698 | warn (0 / 1) |  | 5.5 |  | 10.7 |  | as expected |
| mfcad-2-3-3-8-9-23 | as any file | meshed, pass | 1 / 28 / 75 | 150,250 | pass (0 / 0) |  | 4.4 |  | 17.9 |  | as expected |
| mfcad-2-3-4-19 | as any file | meshed, pass | 1 / 22 / 66 | 91,008 | pass (0 / 0) |  | 4.0 |  | 11.3 |  | as expected |
| mfcad-2-3-4-5-14-23 | as any file | meshed, pass | 1 / 26 / 72 | 27,728 | pass (0 / 0) |  | 3.5 |  | 4.5 |  | as expected |
| mfcad-2-3-4-9-14-23 | as any file | meshed, pass | 1 / 23 / 60 | 27,489 | pass (0 / 0) |  | 4.0 |  | 4.6 |  | as expected |
| mfcad-2-3-5-6-13-23 | as any file | meshed, pass | 1 / 27 / 81 | 32,157 | pass (0 / 0) |  | 4.2 |  | 5.2 |  | as expected |
| mfcad-2-4-10-13-13-23 | as any file | meshed, pass | 1 / 22 / 57 | 27,680 | pass (0 / 0) |  | 4.2 |  | 4.4 |  | as expected |
| mfcad-2-4-11-11-11-23 | as any file | meshed, pass | 1 / 34 / 87 | 30,093 | pass (0 / 0) |  | 4.3 |  | 5.2 |  | as expected |
| mfcad-2-4-12-12-19 | as any file | meshed, pass | 1 / 21 / 57 | 25,851 | pass (0 / 0) |  | 3.7 |  | 4.2 |  | as expected |
| mfcad-2-4-4-5-13-23 | as any file | meshed, pass | 1 / 22 / 60 | 26,092 | pass (0 / 0) |  | 3.6 |  | 4.7 |  | as expected |
| mfcad-2-5-11-11-19 | as any file | meshed, pass | 1 / 28 / 72 | 26,043 | pass (0 / 0) |  | 4.3 |  | 4.7 |  | as expected |
| mfcad-2-5-6-19 | as any file | meshed, pass | 1 / 16 / 42 | 23,902 | pass (0 / 0) |  | 3.5 |  | 4.2 |  | as expected |
| mfcad-2-5-6-6-9-23 | as any file | meshed, pass | 1 / 22 / 57 | 22,466 | pass (0 / 0) |  | 3.3 |  | 4.5 |  | as expected |
| mfcad-2-5-8-9-13-23 | as any file | meshed, pass | 1 / 22 / 57 | 755,806 | pass (0 / 0) |  | 3.8 |  | 105.2 |  | as expected |
| mfcad-2-6-7-8-13-23 | as any file | meshed, pass | 1 / 17 / 45 | 18,890 | pass (0 / 0) |  | 3.7 |  | 3.5 |  | as expected |
| mfcad-2-7-11-13-19 | as any file | meshed, pass | 1 / 22 / 57 | 26,221 | pass (0 / 0) |  | 3.6 |  | 4.6 |  | as expected |
| mfcad-2-7-11-19 | as any file | meshed, pass | 1 / 20 / 51 | 28,474 | pass (0 / 0) |  | 3.9 |  | 4.6 |  | as expected |
| mfcad-2-7-7-7-12-23 | as any file | meshed, warn | 1 / 23 / 63 | 109,946 | warn (0 / 4) |  | 3.9 |  | 13.3 |  | as expected |
| mfcad-2-7-7-7-9-23 | as any file | meshed, pass | 1 / 23 / 60 | 19,359 | pass (0 / 0) |  | 3.6 |  | 4.1 |  | as expected |
| mfcad-2-7-7-9-13-23 | as any file | meshed, pass | 1 / 22 / 57 | 26,022 | pass (0 / 0) |  | 4.0 |  | 4.2 |  | as expected |
| mfcad-2-8-10-14-19 | as any file | meshed, pass | 1 / 20 / 51 | 20,048 | pass (0 / 0) |  | 3.5 |  | 3.9 |  | as expected |
| mfcad-2-8-9-12-14-23 | as any file | meshed, pass | 1 / 23 / 60 | 24,722 | pass (0 / 0) |  | 3.5 |  | 4.3 |  | as expected |
| mfcad-3-12-12-13-13-23 | as any file | meshed, pass | 1 / 24 / 66 | 28,228 | pass (0 / 0) |  | 4.5 |  | 4.8 |  | as expected |
| mfcad-3-3-10-11-19 | as any file | meshed, warn | 1 / 33 / 93 | 31,273 | warn (0 / 1) |  | 5.3 |  | 5.1 |  | as expected |
| mfcad-3-3-3-13-13-23 | as any file | meshed, pass | 1 / 34 / 102 | 49,136 | pass (0 / 0) |  | 4.7 |  | 6.7 |  | as expected |
| mfcad-3-3-4-11-19 | as any file | meshed, pass | 1 / 28 / 75 | 28,976 | pass (0 / 0) |  | 4.4 |  | 4.5 |  | as expected |
| mfcad-3-3-4-19 | as any file | meshed, pass | 1 / 21 / 57 | 28,367 | pass (0 / 0) |  | 3.7 |  | 4.5 |  | as expected |
| mfcad-3-4-12-13-13-23 | as any file | meshed, pass | 1 / 23 / 63 | 25,498 | pass (0 / 0) |  | 4.7 |  | 4.6 |  | as expected |
| mfcad-3-4-13-13-19 | as any file | meshed, pass | 1 / 19 / 51 | 28,192 | pass (0 / 0) |  | 4.1 |  | 4.3 |  | as expected |
| mfcad-3-4-4-5-5-23 | as any file | meshed, warn | 1 / 26 / 72 | 82,016 | warn (0 / 30) |  | 4.3 |  | 122.3 |  | as expected |
| mfcad-3-4-5-10-19 | as any file | meshed, pass | 1 / 24 / 63 | 26,421 | pass (0 / 0) |  | 3.3 |  | 4.2 |  | as expected |
| mfcad-3-4-5-8-10-23 | as any file | meshed, pass | 1 / 26 / 69 | 25,783 | pass (0 / 0) |  | 4.4 |  | 4.5 |  | as expected |
| mfcad-3-4-7-19 | as any file | meshed, pass | 1 / 18 / 48 | 28,150 | pass (0 / 0) |  | 3.8 |  | 4.4 |  | as expected |
| mfcad-3-4-7-7-19 | as any file | meshed, pass | 1 / 21 / 57 | 19,849 | pass (0 / 0) |  | 3.4 |  | 3.8 |  | as expected |
| mfcad-3-4-9-9-11-23 | as any file | meshed, warn | 1 / 30 / 75 | 901,861 | warn (0 / 3) |  | 4.5 |  | 120.4 |  | as expected |
| mfcad-3-5-12-12-13-23 | as any file | meshed, warn | 1 / 26 / 72 | 327,643 | warn (0 / 1) |  | 3.7 |  | 39.6 |  | as expected |
| mfcad-3-5-5-7-8-23 | as any file | meshed, pass | 1 / 25 / 69 | 21,787 | pass (0 / 0) |  | 3.8 |  | 3.6 |  | as expected |
| mfcad-3-5-5-8-8-23 | as any file | meshed, pass | 1 / 24 / 66 | 24,694 | pass (0 / 0) |  | 4.0 |  | 4.6 |  | as expected |
| mfcad-3-5-6-13-13-23 | as any file | meshed, pass | 1 / 22 / 60 | 24,711 | pass (0 / 0) |  | 3.6 |  | 4.6 |  | as expected |
| mfcad-3-5-9-12-12-23 | as any file | meshed, pass | 1 / 28 / 75 | 40,835 | pass (0 / 0) |  | 4.3 |  | 5.8 |  | as expected |
| mfcad-3-6-9-9-13-23 | as any file | meshed, pass | 1 / 24 / 60 | 28,055 | pass (0 / 0) |  | 3.8 |  | 4.6 |  | as expected |
| mfcad-3-7-10-10-13-23 | as any file | meshed, pass | 1 / 27 / 69 | 43,268 | pass (0 / 0) |  | 4.2 |  | 6.2 |  | as expected |
| mfcad-3-7-11-11-14-23 | as any file | meshed, warn | 1 / 32 / 84 | 26,211 | warn (0 / 1) |  | 4.1 |  | 4.2 |  | as expected |
| mfcad-3-7-7-8-19 | as any file | meshed, pass | 1 / 20 / 54 | 22,496 | pass (0 / 0) |  | 4.2 |  | 3.7 |  | as expected |
| mfcad-3-7-7-9-11-23 | as any file | meshed, pass | 1 / 29 / 75 | 23,888 | pass (0 / 0) |  | 5.1 |  | 4.2 |  | as expected |
| mfcad-3-7-7-9-12-23 | as any file | meshed, pass | 1 / 26 / 69 | 26,247 | pass (0 / 0) |  | 4.5 |  | 4.4 |  | as expected |
| mfcad-3-9-9-13-19 | as any file | meshed, pass | 1 / 22 / 54 | 29,415 | pass (0 / 0) |  | 3.7 |  | 4.2 |  | as expected |
| mfcad-4-10-10-10-13-23 | as any file | meshed, warn | 1 / 26 / 63 | 351,018 | warn (0 / 1) |  | 3.7 |  | 42.2 |  | as expected |
| mfcad-4-10-10-14-19 | as any file | meshed, pass | 1 / 22 / 54 | 28,381 | pass (0 / 0) |  | 3.3 |  | 4.3 |  | as expected |
| mfcad-4-10-11-13-13-23 | as any file | meshed, warn | 1 / 25 / 63 | 28,943 | warn (0 / 1) |  | 4.1 |  | 4.6 |  | as expected |
| mfcad-4-11-13-13-19 | as any file | meshed, warn | 1 / 20 / 51 | 30,304 | warn (0 / 1) |  | 3.8 |  | 4.6 |  | as expected |
| mfcad-4-4-11-11-12-23 | as any file | meshed, pass | 1 / 30 / 78 | 30,531 | pass (0 / 0) |  | 4.0 |  | 4.6 |  | as expected |
| mfcad-4-4-4-11-13-23 | as any file | meshed, pass | 1 / 24 / 63 | 27,899 | pass (0 / 0) |  | 3.9 |  | 5.0 |  | as expected |
| mfcad-4-4-8-13-13-23 | as any file | meshed, pass | 1 / 18 / 48 | 72,025 | pass (0 / 0) |  | 3.9 |  | 8.6 |  | as expected |
| mfcad-4-4-9-10-13-23 | as any file | meshed, pass | 1 / 23 / 57 | 29,901 | pass (0 / 0) |  | 3.5 |  | 4.9 |  | as expected |
| mfcad-4-5-11-13-13-23 | as any file | meshed, pass | 1 / 24 / 63 | 35,383 | pass (0 / 0) |  | 3.7 |  | 5.1 |  | as expected |
| mfcad-4-5-5-12-14-23 | as any file | meshed, warn | 1 / 24 / 66 | 52,316 | warn (0 / 2) |  | 3.3 |  | 7.5 |  | as expected |
| mfcad-4-5-5-6-9-23 | as any file | meshed, warn | 1 / 23 / 60 | 63,586 | warn (0 / 15) |  | 3.7 |  | 7.9 |  | as expected |
| mfcad-4-5-5-8-19 | as any file | meshed, pass | 1 / 17 / 45 | 28,086 | pass (0 / 0) |  | 3.4 |  | 4.7 |  | as expected |
| mfcad-4-5-6-10-14-23 | as any file | meshed, pass | 1 / 23 / 60 | 26,366 | pass (0 / 0) |  | 3.6 |  | 4.7 |  | as expected |
| mfcad-4-5-7-11-13-23 | as any file | meshed, pass | 1 / 25 / 66 | 23,903 | pass (0 / 0) |  | 4.2 |  | 4.6 |  | as expected |
| mfcad-4-5-7-19 | as any file | meshed, pass | 1 / 16 / 42 | 23,981 | pass (0 / 0) |  | 4.1 |  | 4.4 |  | as expected |
| mfcad-4-6-10-12-19 | as any file | meshed, pass | 1 / 20 / 51 | 26,746 | pass (0 / 0) |  | 3.3 |  | 4.5 |  | as expected |
| mfcad-4-6-11-13-13-23 | as any file | meshed, pass | 1 / 20 / 51 | 20,367 | pass (0 / 0) |  | 3.5 |  | 4.6 |  | as expected |
| mfcad-4-6-6-7-10-23 | as any file | meshed, pass | 1 / 18 / 45 | 22,360 | pass (0 / 0) |  | 3.4 |  | 4.1 |  | as expected |
| mfcad-4-7-11-13-19 | as any file | meshed, pass | 1 / 21 / 54 | 59,860 | pass (0 / 0) |  | 3.8 |  | 8.1 |  | as expected |
| mfcad-4-7-8-8-19 | as any file | meshed, pass | 1 / 16 / 42 | 24,948 | pass (0 / 0) |  | 4.0 |  | 4.4 |  | as expected |
| mfcad-4-8-13-13-19 | as any file | meshed, pass | 1 / 15 / 39 | 25,301 | pass (0 / 0) |  | 3.2 |  | 4.3 |  | as expected |
| mfcad-4-9-9-13-19 | as any file | meshed, pass | 1 / 19 / 45 | 36,627 | pass (0 / 0) |  | 3.6 |  | 5.7 |  | as expected |
| mfcad-5-10-10-10-14-23 | as any file | meshed, pass | 1 / 28 / 69 | 25,166 | pass (0 / 0) |  | 3.8 |  | 4.7 |  | as expected |
| mfcad-5-5-10-10-19 | as any file | meshed, pass | 1 / 24 / 60 | 25,595 | pass (0 / 0) |  | 3.6 |  | 4.6 |  | as expected |
| mfcad-5-5-12-13-19 | as any file | meshed, pass | 1 / 20 / 54 | 22,382 | pass (0 / 0) |  | 3.2 |  | 4.4 |  | as expected |
| mfcad-5-6-10-10-11-23 | as any file | meshed, pass | 1 / 29 / 72 | 24,913 | pass (0 / 0) |  | 3.7 |  | 4.5 |  | as expected |
| mfcad-5-6-6-10-11-23 | as any file | meshed, pass | 1 / 12 / 30 | 14,344 | pass (0 / 0) |  | 3.2 |  | 3.4 |  | as expected |
| mfcad-5-6-6-7-7-23 | as any file | meshed, pass | 1 / 14 / 36 | 13,654 | pass (0 / 0) |  | 3.6 |  | 3.7 |  | as expected |
| mfcad-5-6-7-12-12-23 | as any file | meshed, pass | 1 / 23 / 63 | 17,168 | pass (0 / 0) |  | 3.4 |  | 4.1 |  | as expected |
| mfcad-5-7-10-11-14-23 | as any file | meshed, pass | 1 / 28 / 72 | 23,009 | pass (0 / 0) |  | 4.8 |  | 4.3 |  | as expected |
| mfcad-6-11-11-14-19 | as any file | meshed, pass | 1 / 25 / 63 | 19,038 | pass (0 / 0) |  | 3.8 |  | 3.8 |  | as expected |
| mfcad-6-11-13-13-19 | as any file | meshed, pass | 1 / 19 / 48 | 25,267 | pass (0 / 0) |  | 4.1 |  | 4.5 |  | as expected |
| mfcad-6-6-13-14-19 | as any file | meshed, pass | 1 / 15 / 39 | 20,977 | pass (0 / 0) |  | 3.1 |  | 4.1 |  | as expected |
| mfcad-6-6-7-11-19 | as any file | meshed, pass | 1 / 13 / 33 | 10,113 | pass (0 / 0) |  | 3.4 |  | 3.1 |  | as expected |
| mfcad-6-6-8-9-11-23 | as any file | meshed, pass | 1 / 23 / 57 | 23,198 | pass (0 / 0) |  | 4.8 |  | 4.8 |  | as expected |
| mfcad-6-7-12-12-19 | as any file | meshed, pass | 1 / 19 / 51 | 21,379 | pass (0 / 0) |  | 3.6 |  | 3.7 |  | as expected |
| mfcad-6-7-7-7-13-23 | as any file | meshed, pass | 1 / 14 / 36 | 17,379 | pass (0 / 0) |  | 3.2 |  | 3.8 |  | as expected |
| mfcad-6-7-8-10-11-23 | as any file | meshed, pass | 1 / 25 / 63 | 20,036 | pass (0 / 0) |  | 4.6 |  | 4.1 |  | as expected |
| mfcad-6-8-10-13-14-23 | as any file | meshed, pass | 1 / 15 / 36 | 17,399 | pass (0 / 0) |  | 3.2 |  | 3.4 |  | as expected |
| mfcad-6-8-11-11-19 | as any file | meshed, pass | 1 / 24 / 60 | 23,486 | pass (0 / 0) |  | 4.4 |  | 4.2 |  | as expected |
| mfcad-6-9-9-12-19 | as any file | meshed, pass | 1 / 20 / 48 | 28,588 | pass (0 / 0) |  | 3.4 |  | 4.9 |  | as expected |
| mfcad-7-11-13-13-13-23 | as any file | meshed, pass | 1 / 22 / 57 | 25,844 | pass (0 / 0) |  | 4.4 |  | 4.3 |  | as expected |
| mfcad-7-7-7-7-11-23 | as any file | meshed, pass | 1 / 22 / 57 | 23,082 | pass (0 / 0) |  | 4.2 |  | 4.2 |  | as expected |
| mfcad-7-7-7-8-8-23 | as any file | meshed, pass | 1 / 15 / 39 | 16,103 | pass (0 / 0) |  | 3.4 |  | 3.7 |  | as expected |
| mfcad-7-7-7-9-14-23 | as any file | meshed, pass | 1 / 19 / 48 | 23,921 | pass (0 / 0) |  | 3.9 |  | 4.4 |  | as expected |
| mfcad-7-7-9-10-11-23 | as any file | meshed, pass | 1 / 28 / 69 | 21,700 | pass (0 / 0) |  | 4.4 |  | 3.8 |  | as expected |
| mfcad-7-8-8-10-10-23 | as any file | meshed, pass | 1 / 23 / 57 | 20,012 | pass (0 / 0) |  | 4.3 |  | 3.8 |  | as expected |
| mfcad-7-8-9-14-14-23 | as any file | meshed, pass | 1 / 21 / 54 | 24,374 | pass (0 / 0) |  | 4.3 |  | 4.3 |  | as expected |
| mfcad-7-9-10-14-14-23 | as any file | meshed, pass | 1 / 24 / 60 | 25,351 | pass (0 / 0) |  | 3.4 |  | 4.7 |  | as expected |
| mfcad-7-9-11-19 | as any file | meshed, pass | 1 / 20 / 48 | 22,729 | pass (0 / 0) |  | 4.3 |  | 3.8 |  | as expected |
| mfcad-8-10-12-13-14-23 | as any file | meshed, pass | 1 / 22 / 57 | 23,308 | pass (0 / 0) |  | 4.1 |  | 4.1 |  | as expected |
| mfcad-8-8-10-11-11-23 | as any file | meshed, pass | 1 / 29 / 72 | 26,152 | pass (0 / 0) |  | 4.5 |  | 4.6 |  | as expected |
| mfcad-8-8-10-13-19 | as any file | meshed, pass | 1 / 17 / 42 | 20,913 | pass (0 / 0) |  | 3.2 |  | 4.3 |  | as expected |
| mfcad-9-10-10-10-19 | as any file | meshed, pass | 1 / 25 / 57 | 30,577 | pass (0 / 0) |  | 4.2 |  | 4.5 |  | as expected |
| mfcad-9-10-10-11-11-23 | as any file | meshed, pass | 1 / 34 / 81 | 33,200 | pass (0 / 0) |  | 4.6 |  | 4.6 |  | as expected |
| mfcad-9-9-10-13-14-23 | as any file | meshed, pass | 1 / 24 / 57 | 29,573 | pass (0 / 0) |  | 4.2 |  | 3.9 |  | as expected |
| mfcad-9-9-11-12-14-23 | as any file | meshed, pass | 1 / 28 / 69 | 29,802 | pass (0 / 0) |  | 3.8 |  | 3.9 |  | as expected |
