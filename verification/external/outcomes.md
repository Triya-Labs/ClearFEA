# Files from outside the project: the record of each file's outcome

The run of M20.19 on 2026-12-14, on `main` at 109efb4, in a session machine with four processors, four files side by side (`python -m harness.families --external external/files --jobs 4`). `outcomes.json` beside this file holds the same rows for the machine. The files themselves are never committed: `python -m external` fetches them by the list `sources.json`.

233 parts: 215 imported, 213 meshed (verdicts: pass 170, warn 42, fail 1); 209 as expected, 6 says why, 18 NOT as expected; 4441 s in the jobs, 1113 s on the clock

## By source

| Source | Group | Files | Imported | Meshed | pass / warn / fail | as expected | says why | NOT as expected |
|---|---|---|---|---|---|---|---|---|
| nist | nist-ap203-geometry | 11 | 5 | 4 | 1 / 3 / 0 | 4 | 1 | 6 |
| nist | nist-ap203-pmi | 5 | 0 | 0 | 0 / 0 / 0 | 0 | 0 | 5 |
| nist | nist-ap242 | 16 | 10 | 9 | 0 / 8 / 1 | 5 | 5 | 6 |
| nist | nist-ap242-faceted | 1 | 0 | 0 | 0 / 0 / 0 | 0 | 0 | 1 |
| mfcad | mfcad | 200 | 200 | 200 | 169 / 31 / 0 | 200 | 0 | 0 |
| all |  | 233 | 215 | 213 | 170 / 42 / 1 | 209 | 6 | 18 |

## What the files did

| Judged | Source | What the file did | Files | Which |
|---|---|---|---|---|
| **NOT as expected** | nist | import fault: handover_mismatch | 17 | nist-ctc-01-asme1-rd, nist-ctc-02-asme1-rc, nist-ctc-03-asme1-rc, nist-ctc-05-asme1-rd, nist-ftc-06-asme1-rd, nist-ctc-01-asme1-ap203 and 11 more |
| **NOT as expected** | nist | mesh time limit; the import's check blocks: open_sheet | 1 | nist-ctc-04-asme1-rd |
| says why | nist | meshed, warn; the import's check blocks: open_sheet | 3 | nist-ctc-02-asme1-ap242-e2, nist-ftc-09-asme1-ap242-e1, nist-stc-08-asme1-ap242-e3 |
| says why | nist | import refused: unit_unreadable | 1 | nist-ftc-07-asme1-rd |
| says why | nist | mesh refused: mesher_failed | 1 | nist-ftc-11-asme1-ap242-e2 |
| says why | nist | meshed, fail | 1 | nist-stc-10-asme1-ap242-e2 |
| as expected | mfcad | meshed, pass | 169 | mfcad-0-0-0-11-14-23, mfcad-0-0-1-2-9-23, mfcad-0-0-1-4-12-23, mfcad-0-0-3-4-13-23, mfcad-0-0-3-7-12-23, mfcad-0-0-5-5-11-23 and 163 more |
| as expected | mfcad | meshed, warn | 31 | mfcad-0-0-3-6-9-23, mfcad-0-4-9-10-14-23, mfcad-1-1-2-3-9-23, mfcad-1-1-2-4-19, mfcad-1-2-2-7-12-23, mfcad-1-2-3-8-11-23 and 25 more |
| as expected | nist | meshed, warn | 8 | nist-ftc-08-asme1-rc, nist-ftc-09-asme1-rd, nist-ftc-10-asme1-rb, nist-ctc-01-asme1-ap242-e1, nist-ctc-03-asme1-ap242-e2, nist-ftc-06-asme1-ap242-e2 and 2 more |
| as expected | nist | meshed, pass | 1 | nist-ftc-11-asme1-rb |

## Every file

| Part | Expected | Did | Bodies / faces / edges | Volume at import, error | Elements | Verdict (failed / warned) | Mesh volume, error | Found | Import s | Steps s | Mesh s | Judged |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| nist-ctc-01-asme1-rd | as any file: a mesh, or a refusal with its cause | import fault: handover_mismatch |  |  |  |  |  |  | 2.4 |  |  | **NOT as expected**: expected: a mesh, or a refusal that names its cause; OpenCASCADE reads 1 body; The engine's kernel and Gmsh did not agree on the model's entities (HandoffError: Kernel to gmsh hand-off: vertex 257 of the kernel is not gmsh vertex 412 (size |
| nist-ctc-02-asme1-rc | as any file: a mesh, or a refusal with its cause | import fault: handover_mismatch |  |  |  |  |  |  | 3.9 |  |  | **NOT as expected**: expected: a mesh, or a refusal that names its cause; OpenCASCADE reads 1 body; The engine's kernel and Gmsh did not agree on the model's entities (HandoffError: Kernel to gmsh hand-off: vertex 933 of the kernel is not gmsh vertex 935 (size |
| nist-ctc-03-asme1-rc | as any file: a mesh, or a refusal with its cause | import fault: handover_mismatch |  |  |  |  |  |  | 2.3 |  |  | **NOT as expected**: expected: a mesh, or a refusal that names its cause; OpenCASCADE reads 1 body; The engine's kernel and Gmsh did not agree on the model's entities (HandoffError: Kernel to gmsh hand-off: vertex 277 of the kernel is not gmsh vertex 448 (size |
| nist-ctc-04-asme1-rd | as any file: a mesh, or a refusal with its cause | mesh time limit; the import's check blocks: open_sheet | 1 / 517 / 1270 | 1.2e-15 |  |  |  | the import's check blocks: open_sheet | 66.5 |  | 300.2 | **NOT as expected**: expected: a mesh, or a refusal that names its cause |
| nist-ctc-05-asme1-rd | as any file: a mesh, or a refusal with its cause | import fault: handover_mismatch |  |  |  |  |  |  | 1.7 |  |  | **NOT as expected**: expected: a mesh, or a refusal that names its cause; OpenCASCADE reads 1 body; The engine's kernel and Gmsh did not agree on the model's entities (HandoffError: Kernel to gmsh hand-off: edge 228 of the kernel is not gmsh edge 228 (size 0 v |
| nist-ftc-06-asme1-rd | as any file: a mesh, or a refusal with its cause | import fault: handover_mismatch |  |  |  |  |  |  | 1.8 |  |  | **NOT as expected**: expected: a mesh, or a refusal that names its cause; OpenCASCADE reads 1 body; The engine's kernel and Gmsh did not agree on the model's entities (HandoffError: Kernel to gmsh hand-off: vertex 252 of the kernel is not gmsh vertex 394 (size |
| nist-ftc-07-asme1-rd | as any file: a mesh, or a refusal with its cause | import refused: unit_unreadable |  |  |  |  |  |  | 0.0 |  |  | says why: OpenCASCADE reads 1 body; The file declares more than one length unit: 'INCH', SI_UNIT(.MILLI.,.METRE.). ClearFEA cannot tell how the coordinates are scaled. Export the file again in one |
| nist-ftc-08-asme1-rc | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 270 / 725 | 2.2e-16 | 477,456 | warn (0 / 48) | 2.6e-06 |  | 48.0 |  | 92.4 | as expected |
| nist-ftc-09-asme1-rd | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 158 / 454 | 7.0e-15 | 292,431 | warn (0 / 1) | 9.3e-07 |  | 12.0 |  | 55.1 | as expected |
| nist-ftc-10-asme1-rb | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 214 / 501 | 1.2e-15 | 480,562 | warn (0 / 24) | 3.8e-06 | OpenCASCADE counts 1 / 214 / 503 | 41.4 |  | 94.2 | as expected |
| nist-ftc-11-asme1-rb | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 6 / 12 | 0.0e+00 | 17,305 | pass (0 / 0) | 1.4e-04 |  | 5.7 |  | 4.1 | as expected |
| nist-ctc-01-asme1-ap203 | as any file: a mesh, or a refusal with its cause | import fault: handover_mismatch |  |  |  |  |  |  | 1.7 |  |  | **NOT as expected**: expected: a mesh, or a refusal that names its cause; OpenCASCADE reads 1 body; The engine's kernel and Gmsh did not agree on the model's entities (HandoffError: Kernel to gmsh hand-off: vertex 257 of the kernel is not gmsh vertex 412 (size |
| nist-ctc-02-asme1-ap203 | as any file: a mesh, or a refusal with its cause | import fault: handover_mismatch |  |  |  |  |  |  | 2.7 |  |  | **NOT as expected**: expected: a mesh, or a refusal that names its cause; OpenCASCADE reads 1 body; The engine's kernel and Gmsh did not agree on the model's entities (HandoffError: Kernel to gmsh hand-off: edge 276 of the kernel is not gmsh edge 276 (size 8.6 |
| nist-ctc-03-asme1-ap203 | as any file: a mesh, or a refusal with its cause | import fault: handover_mismatch |  |  |  |  |  |  | 1.8 |  |  | **NOT as expected**: expected: a mesh, or a refusal that names its cause; OpenCASCADE reads 1 body; The engine's kernel and Gmsh did not agree on the model's entities (HandoffError: Kernel to gmsh hand-off: vertex 277 of the kernel is not gmsh vertex 448 (size |
| nist-ctc-04-asme1-ap203 | as any file: a mesh, or a refusal with its cause | import fault: handover_mismatch |  |  |  |  |  |  | 2.1 |  |  | **NOT as expected**: expected: a mesh, or a refusal that names its cause; OpenCASCADE reads 1 body; The engine's kernel and Gmsh did not agree on the model's entities (HandoffError: Kernel to gmsh hand-off: vertex 634 of the kernel is not gmsh vertex 777 (size |
| nist-ctc-05-asme1-ap203 | as any file: a mesh, or a refusal with its cause | import fault: handover_mismatch |  |  |  |  |  |  | 1.7 |  |  | **NOT as expected**: expected: a mesh, or a refusal that names its cause; OpenCASCADE reads 1 body; The engine's kernel and Gmsh did not agree on the model's entities (HandoffError: Kernel to gmsh hand-off: vertex 262 of the kernel is not gmsh vertex 364 (size |
| nist-ctc-01-asme1-ap242-e1 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 117 / 318 | 8.3e-16 | 97,558 | warn (0 / 20) | 4.5e-06 | OpenCASCADE counts 1 / 117 / 322 | 8.2 |  | 12.0 | as expected |
| nist-ctc-02-asme1-ap242-e2 | as any file: a mesh, or a refusal with its cause | meshed, warn; the import's check blocks: open_sheet | 1 / 635 / 1434 | 1.6e-15 | 716,361 | warn (0 / 661) | 1.3e-05 | OpenCASCADE counts 1 / 635 / 1586; the import's check blocks: open_sheet | 45.7 |  | 153.2 | says why:  |
| nist-ctc-03-asme1-ap242-e2 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 120 / 354 | 6.7e-15 | 361,227 | warn (0 / 372) | 1.7e-06 |  | 12.6 |  | 74.0 | as expected |
| nist-ctc-04-asme1-ap242-e1 | as any file: a mesh, or a refusal with its cause | import fault: handover_mismatch |  |  |  |  |  |  | 2.3 |  |  | **NOT as expected**: expected: a mesh, or a refusal that names its cause; OpenCASCADE reads 1 body; The engine's kernel and Gmsh did not agree on the model's entities (HandoffError: Kernel to gmsh hand-off: edge 1227 of the kernel is not gmsh edge 1227 (size 0 |
| nist-ctc-05-asme1-ap242-e1 | as any file: a mesh, or a refusal with its cause | import fault: handover_mismatch |  |  |  |  |  |  | 1.7 |  |  | **NOT as expected**: expected: a mesh, or a refusal that names its cause; OpenCASCADE reads 1 body; The engine's kernel and Gmsh did not agree on the model's entities (HandoffError: Kernel to gmsh hand-off: vertex 259 of the kernel is not gmsh vertex 277 (size |
| nist-ftc-06-asme1-ap242-e2 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 187 / 486 | 0.0e+00 | 837,001 | warn (0 / 30) | 1.5e-06 | OpenCASCADE counts 1 / 187 / 490 | 20.0 |  | 168.4 | as expected |
| nist-ftc-07-asme1-ap242-e2 | as any file: a mesh, or a refusal with its cause | import fault: handover_mismatch |  |  |  |  |  |  | 2.0 |  |  | **NOT as expected**: expected: a mesh, or a refusal that names its cause; OpenCASCADE reads 1 body; The engine's kernel and Gmsh did not agree on the model's entities (HandoffError: Kernel to gmsh hand-off: edge 59 of the kernel is not gmsh edge 59 (size 0 vs  |
| nist-ftc-08-asme1-ap242-e1-tg | as any file: a mesh, or a refusal with its cause | import fault: handover_mismatch |  |  |  |  |  |  | 1.6 |  |  | **NOT as expected**: expected: a mesh, or a refusal that names its cause; nothing to hold the import to: OpenCASCADE's reader stopped on the file (signal 11); The engine's kernel and Gmsh did not agree on the model's entities (HandoffError: Kernel to gmsh hand-off: body 1 of the kernel is not gmsh body 1 (size -503280 |
| nist-ftc-08-asme1-ap242-e2 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 247 / 660 | 1.5e-15 | 476,080 | warn (0 / 41) | 1.8e-06 |  | 50.9 |  | 91.6 | as expected |
| nist-ftc-09-asme1-ap242-e1 | as any file: a mesh, or a refusal with its cause | meshed, warn; the import's check blocks: open_sheet | 1 / 158 / 454 | 4.0e-16 | 297,736 | warn (0 / 6) | 9.3e-07 | the import's check blocks: open_sheet | 12.9 |  | 51.9 | says why:  |
| nist-ftc-10-asme1-ap242-e2 | as any file: a mesh, or a refusal with its cause | import fault: handover_mismatch |  |  |  |  |  |  | 2.5 |  |  | **NOT as expected**: expected: a mesh, or a refusal that names its cause; OpenCASCADE reads 1 body; The engine's kernel and Gmsh did not agree on the model's entities (HandoffError: Kernel to gmsh hand-off: vertex 709 of the kernel is not gmsh vertex 731 (size |
| nist-ftc-11-asme1-ap242-e2 | as any file: a mesh, or a refusal with its cause | mesh refused: mesher_failed | 1 / 42 / 112 | 4.1e-15 |  |  |  |  | 82.3 |  | 16.7 | says why: The part could not be meshed with a mesh size of fineness 5 (a largest element of 2.99 mm). Try a smaller mesh size; if that fails too, the geometry may have fa |
| nist-stc-06-asme1-ap242-e3 | as any file: a mesh, or a refusal with its cause | import fault: handover_mismatch |  |  |  |  |  |  | 1.6 |  |  | **NOT as expected**: expected: a mesh, or a refusal that names its cause; OpenCASCADE reads 1 body; The engine's kernel and Gmsh did not agree on the model's entities (HandoffError: Kernel to gmsh hand-off: vertex 242 of the kernel is not gmsh vertex 280 (size |
| nist-stc-07-asme1-ap242-e3 | as any file: a mesh, or a refusal with its cause | import fault: handover_mismatch |  |  |  |  |  |  | 2.0 |  |  | **NOT as expected**: expected: a mesh, or a refusal that names its cause; OpenCASCADE reads 1 body; The engine's kernel and Gmsh did not agree on the model's entities (HandoffError: Kernel to gmsh hand-off: face 1 of the kernel is not gmsh face 305 (size 5.697 |
| nist-stc-08-asme1-ap242-e3 | as any file: a mesh, or a refusal with its cause | meshed, warn; the import's check blocks: open_sheet | 1 / 270 / 725 | 2.2e-15 | 477,505 | warn (0 / 38) | 2.6e-06 | the import's check blocks: open_sheet | 56.0 |  | 93.2 | says why:  |
| nist-stc-09-asme1-ap242-e3 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 125 / 392 | 1.6e-15 | 294,878 | warn (0 / 3) | 1.3e-06 |  | 12.8 |  | 59.2 | as expected |
| nist-stc-10-asme1-ap242-e2 | as any file: a mesh, or a refusal with its cause | meshed, fail | 1 / 256 / 633 | 8.6e-16 | 612,336 | fail (315 / 149) | 5.6e-06 |  | 47.8 |  | 121.5 | says why:  |
| mfcad-0-0-0-11-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 19 / 48 | 1.2e-16 | 28,708 | pass (0 / 0) | 2.5e-15 |  | 2.8 |  | 4.0 | as expected |
| mfcad-0-0-1-2-9-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 19 / 51 | 2.4e-16 | 29,392 | pass (0 / 0) | 1.9e-14 |  | 3.7 |  | 4.3 | as expected |
| mfcad-0-0-1-4-12-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 18 / 48 | 1.2e-16 | 30,653 | pass (0 / 0) | 2.0e-14 |  | 3.1 |  | 3.6 | as expected |
| mfcad-0-0-3-4-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 19 / 51 | 1.2e-16 | 27,568 | pass (0 / 0) | 4.8e-14 |  | 3.6 |  | 3.3 | as expected |
| mfcad-0-0-3-6-9-23 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 20 / 51 | 1.2e-16 | 27,614 | warn (0 / 1) | 1.6e-14 |  | 3.3 |  | 4.0 | as expected |
| mfcad-0-0-3-7-12-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 18 / 48 | 1.2e-16 | 29,609 | pass (0 / 0) | 7.2e-15 |  | 3.6 |  | 4.1 | as expected |
| mfcad-0-0-5-5-11-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 23 / 60 | 5.6e-16 | 19,694 | pass (0 / 0) | 5.0e-14 |  | 3.4 |  | 3.1 | as expected |
| mfcad-0-0-5-8-11-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 19 / 48 | 2.3e-16 | 30,101 | pass (0 / 0) | 2.2e-14 |  | 3.5 |  | 4.0 | as expected |
| mfcad-0-0-6-11-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 20 / 51 | 6.6e-16 | 21,425 | pass (0 / 0) | 5.3e-15 |  | 3.5 |  | 3.0 | as expected |
| mfcad-0-1-1-14-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 16 / 42 | 4.0e-16 | 26,100 | pass (0 / 0) | 5.4e-15 |  | 2.9 |  | 3.9 | as expected |
| mfcad-0-1-1-7-12-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 20 / 60 | 2.5e-16 | 29,625 | pass (0 / 0) | 1.9e-14 |  | 3.8 |  | 4.2 | as expected |
| mfcad-0-1-1-8-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 17 / 51 | 5.2e-16 | 306,201 | pass (0 / 0) | 6.4e-14 |  | 3.4 |  | 33.0 | as expected |
| mfcad-0-1-11-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 17 / 42 | 3.4e-16 | 30,454 | pass (0 / 0) | 3.0e-15 |  | 2.9 |  | 3.5 | as expected |
| mfcad-0-1-4-10-10-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 23 / 57 | 2.4e-16 | 29,004 | pass (0 / 0) | 6.9e-15 |  | 3.5 |  | 4.1 | as expected |
| mfcad-0-12-12-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 15 / 39 | 1.2e-16 | 30,345 | pass (0 / 0) | 2.4e-16 |  | 2.5 |  | 3.5 | as expected |
| mfcad-0-2-2-11-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 25 / 66 | 4.9e-16 | 88,526 | pass (0 / 0) | 5.2e-15 |  | 2.9 |  | 8.4 | as expected |
| mfcad-0-2-2-6-8-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 19 / 51 | 1.4e-16 | 25,550 | pass (0 / 0) | 2.5e-14 |  | 3.4 |  | 3.3 | as expected |
| mfcad-0-2-3-13-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 22 / 60 | 0.0e+00 | 27,971 | pass (0 / 0) | 6.0e-15 |  | 3.1 |  | 4.0 | as expected |
| mfcad-0-2-3-4-7-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 23 / 63 | 1.3e-16 | 27,032 | pass (0 / 0) | 2.5e-14 |  | 3.4 |  | 3.7 | as expected |
| mfcad-0-2-4-9-10-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 23 / 57 | 0.0e+00 | 29,639 | pass (0 / 0) | 3.2e-15 |  | 3.4 |  | 4.3 | as expected |
| mfcad-0-2-6-9-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 17 / 42 | 1.4e-16 | 50,321 | pass (0 / 0) | 1.4e-16 |  | 2.7 |  | 6.2 | as expected |
| mfcad-0-2-9-13-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 19 / 48 | 0.0e+00 | 30,319 | pass (0 / 0) | 2.5e-14 |  | 3.4 |  | 3.9 | as expected |
| mfcad-0-3-11-12-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 26 / 69 | 4.2e-16 | 28,561 | pass (0 / 0) | 1.7e-14 |  | 3.2 |  | 4.6 | as expected |
| mfcad-0-3-13-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 15 / 39 | 2.3e-16 | 29,346 | pass (0 / 0) | 1.4e-14 |  | 3.6 |  | 4.2 | as expected |
| mfcad-0-3-14-14-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 22 / 60 | 1.2e-16 | 27,941 | pass (0 / 0) | 1.0e-14 |  | 3.7 |  | 3.8 | as expected |
| mfcad-0-3-4-4-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 21 / 57 | 1.2e-16 | 28,063 | pass (0 / 0) | 8.9e-14 |  | 3.2 |  | 4.6 | as expected |
| mfcad-0-3-5-6-6-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 19 / 51 | 1.2e-16 | 28,458 | pass (0 / 0) | 1.3e-14 |  | 3.5 |  | 4.4 | as expected |
| mfcad-0-3-8-8-9-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 21 / 54 | 6.9e-16 | 20,420 | pass (0 / 0) | 1.3e-13 |  | 3.7 |  | 3.3 | as expected |
| mfcad-0-4-11-13-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 22 / 57 | 4.0e-16 | 26,090 | pass (0 / 0) | 1.8e-13 |  | 3.6 |  | 4.2 | as expected |
| mfcad-0-4-4-5-8-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 19 / 51 | 1.4e-16 | 105,066 | pass (0 / 0) | 2.1e-14 |  | 3.4 |  | 12.4 | as expected |
| mfcad-0-4-5-8-9-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 16 / 39 | 1.4e-15 | 28,242 | pass (0 / 0) | 3.6e-15 |  | 3.7 |  | 4.2 | as expected |
| mfcad-0-4-6-6-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 17 / 45 | 3.0e-16 | 23,090 | pass (0 / 0) | 5.7e-14 |  | 2.9 |  | 3.1 | as expected |
| mfcad-0-4-7-11-11-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 27 / 69 | 1.4e-16 | 95,399 | pass (0 / 0) | 9.4e-14 |  | 3.5 |  | 10.5 | as expected |
| mfcad-0-4-9-10-14-23 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 22 / 54 | 2.5e-16 | 188,574 | warn (0 / 1) | 1.2e-14 |  | 3.5 |  | 23.7 | as expected |
| mfcad-0-4-9-12-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 21 / 54 | 0.0e+00 | 30,992 | pass (0 / 0) | 6.7e-15 |  | 2.9 |  | 3.9 | as expected |
| mfcad-0-5-10-12-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 23 / 60 | 0.0e+00 | 28,536 | pass (0 / 0) | 1.2e-14 |  | 3.0 |  | 4.0 | as expected |
| mfcad-0-6-9-13-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 18 / 45 | 0.0e+00 | 26,207 | pass (0 / 0) | 2.2e-14 |  | 3.5 |  | 4.0 | as expected |
| mfcad-0-7-7-10-11-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 25 / 63 | 1.3e-16 | 28,666 | pass (0 / 0) | 2.5e-14 |  | 3.6 |  | 3.7 | as expected |
| mfcad-0-7-7-8-11-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 22 / 57 | 3.3e-16 | 21,248 | pass (0 / 0) | 5.4e-14 |  | 3.4 |  | 3.3 | as expected |
| mfcad-0-7-8-11-12-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 23 / 60 | 9.3e-16 | 21,811 | pass (0 / 0) | 1.2e-13 |  | 3.7 |  | 3.1 | as expected |
| mfcad-0-8-10-11-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 23 / 57 | 0.0e+00 | 24,419 | pass (0 / 0) | 3.4e-14 |  | 3.5 |  | 3.5 | as expected |
| mfcad-0-8-11-14-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 22 / 57 | 0.0e+00 | 20,753 | pass (0 / 0) | 1.2e-14 |  | 3.9 |  | 3.8 | as expected |
| mfcad-0-8-8-8-11-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 18 / 45 | 3.5e-16 | 19,836 | pass (0 / 0) | 6.2e-14 |  | 3.2 |  | 3.8 | as expected |
| mfcad-1-1-2-11-12-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 29 / 84 | 1.2e-16 | 130,510 | pass (0 / 0) | 8.9e-15 |  | 4.1 |  | 15.6 | as expected |
| mfcad-1-1-2-3-9-23 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 29 / 78 | 3.5e-16 | 312,116 | warn (0 / 1) | 7.1e-14 |  | 4.0 |  | 41.7 | as expected |
| mfcad-1-1-2-4-19 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 22 / 63 | 1.2e-16 | 195,987 | warn (0 / 4) | 1.2e-14 |  | 4.0 |  | 24.0 | as expected |
| mfcad-1-1-6-7-10-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 22 / 57 | 0.0e+00 | 27,720 | pass (0 / 0) | 4.7e-15 |  | 3.1 |  | 3.4 | as expected |
| mfcad-1-1-6-8-12-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 20 / 54 | 2.6e-16 | 27,755 | pass (0 / 0) | 4.6e-14 |  | 2.9 |  | 3.9 | as expected |
| mfcad-1-1-9-9-10-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 25 / 60 | 3.3e-16 | 33,672 | pass (0 / 0) | 1.7e-14 |  | 3.3 |  | 3.7 | as expected |
| mfcad-1-1-9-9-12-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 24 / 60 | 3.3e-16 | 33,447 | pass (0 / 0) | 4.0e-14 |  | 3.5 |  | 4.3 | as expected |
| mfcad-1-12-12-13-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 19 / 51 | 1.2e-16 | 28,929 | pass (0 / 0) | 3.5e-15 |  | 3.2 |  | 4.3 | as expected |
| mfcad-1-2-14-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 16 / 42 | 0.0e+00 | 28,404 | pass (0 / 0) | 6.0e-14 |  | 2.9 |  | 4.3 | as expected |
| mfcad-1-2-2-7-12-23 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 30 / 96 | 5.2e-16 | 471,955 | warn (0 / 2) | 4.2e-14 |  | 3.4 |  | 65.5 | as expected |
| mfcad-1-2-3-8-11-23 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 32 / 93 | 1.0e-15 | 344,260 | warn (0 / 3) | 4.1e-14 |  | 4.1 |  | 45.7 | as expected |
| mfcad-1-2-3-8-14-23 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 29 / 93 | 1.4e-16 | 26,678 | warn (0 / 3) | 4.7e-14 |  | 3.6 |  | 4.0 | as expected |
| mfcad-1-2-5-5-11-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 28 / 75 | 2.9e-16 | 28,880 | pass (0 / 0) | 1.9e-14 |  | 3.7 |  | 4.3 | as expected |
| mfcad-1-2-6-6-12-23 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 21 / 57 | 2.1e-16 | 645,409 | warn (0 / 2) | 1.8e-14 |  | 3.6 |  | 93.3 | as expected |
| mfcad-1-2-7-8-8-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 18 / 48 | 1.5e-16 | 24,927 | pass (0 / 0) | 7.6e-14 |  | 3.2 |  | 3.9 | as expected |
| mfcad-1-2-9-9-10-23 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 29 / 72 | 1.3e-16 | 180,906 | warn (0 / 8) | 7.3e-14 |  | 3.7 |  | 21.2 | as expected |
| mfcad-1-3-10-13-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 24 / 63 | 2.3e-16 | 30,482 | pass (0 / 0) | 1.2e-14 |  | 4.0 |  | 4.0 | as expected |
| mfcad-1-3-11-12-12-23 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 34 / 99 | 1.2e-16 | 32,319 | warn (0 / 11) | 1.9e-14 |  | 4.3 |  | 4.5 | as expected |
| mfcad-1-3-3-10-19 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 33 / 96 | 3.4e-16 | 72,476 | warn (0 / 6) | 2.3e-14 |  | 4.4 |  | 9.1 | as expected |
| mfcad-1-3-3-8-11-23 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 41 / 126 | 2.6e-16 | 72,497 | warn (0 / 11) | 2.3e-15 |  | 4.1 |  | 9.1 | as expected |
| mfcad-1-3-4-5-7-23 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 25 / 69 | 2.9e-16 | 179,149 | warn (0 / 1) | 4.0e-14 |  | 3.8 |  | 22.7 | as expected |
| mfcad-1-3-5-5-10-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 28 / 75 | 5.8e-16 | 26,966 | pass (0 / 0) | 1.1e-14 |  | 3.5 |  | 4.1 | as expected |
| mfcad-1-3-6-7-12-23 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 27 / 81 | 0.0e+00 | 28,911 | warn (0 / 1) | 5.4e-15 |  | 3.7 |  | 4.2 | as expected |
| mfcad-1-3-7-8-11-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 27 / 72 | 2.6e-16 | 29,449 | pass (0 / 0) | 3.3e-14 |  | 4.4 |  | 4.5 | as expected |
| mfcad-1-4-4-4-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 18 / 48 | 1.3e-16 | 28,296 | pass (0 / 0) | 1.3e-13 |  | 3.3 |  | 4.1 | as expected |
| mfcad-1-4-4-5-8-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 21 / 57 | 4.3e-16 | 25,154 | pass (0 / 0) | 1.1e-14 |  | 3.6 |  | 4.2 | as expected |
| mfcad-1-4-4-9-19 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 19 / 48 | 1.2e-16 | 29,553 | warn (0 / 4) | 5.0e-14 |  | 3.6 |  | 4.5 | as expected |
| mfcad-1-4-5-7-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 22 / 60 | 1.4e-16 | 26,479 | pass (0 / 0) | 2.4e-14 |  | 3.8 |  | 3.7 | as expected |
| mfcad-1-5-10-10-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 25 / 63 | 0.0e+00 | 28,787 | pass (0 / 0) | 1.0e-14 |  | 4.1 |  | 4.4 | as expected |
| mfcad-1-5-11-11-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 27 / 69 | 3.5e-16 | 31,300 | pass (0 / 0) | 1.5e-14 |  | 4.0 |  | 4.2 | as expected |
| mfcad-1-5-8-12-13-23 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 21 / 57 | 0.0e+00 | 65,678 | warn (0 / 1) | 4.1e-15 |  | 3.6 |  | 7.9 | as expected |
| mfcad-1-5-8-9-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 19 / 48 | 1.2e-16 | 29,199 | pass (0 / 0) | 8.7e-15 |  | 3.5 |  | 4.0 | as expected |
| mfcad-1-6-11-14-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 21 / 54 | 1.3e-16 | 26,852 | pass (0 / 0) | 1.2e-14 |  | 3.0 |  | 3.8 | as expected |
| mfcad-1-6-7-11-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 21 / 54 | 1.4e-16 | 25,570 | pass (0 / 0) | 9.2e-15 |  | 4.3 |  | 4.1 | as expected |
| mfcad-1-6-7-8-9-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 20 / 51 | 3.2e-16 | 22,725 | pass (0 / 0) | 6.0e-14 |  | 4.1 |  | 3.5 | as expected |
| mfcad-1-7-11-19 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 19 / 48 | 1.2e-16 | 29,066 | warn (0 / 1) | 5.9e-14 |  | 4.2 |  | 4.8 | as expected |
| mfcad-1-7-9-11-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 25 / 63 | 2.8e-16 | 26,728 | pass (0 / 0) | 2.4e-14 |  | 3.9 |  | 4.5 | as expected |
| mfcad-1-8-10-10-19 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 21 / 51 | 0.0e+00 | 28,498 | warn (0 / 227) | 4.1e-14 |  | 3.6 |  | 29.8 | as expected |
| mfcad-1-9-12-13-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 21 / 54 | 1.3e-16 | 55,062 | pass (0 / 0) | 6.4e-14 |  | 4.5 |  | 6.4 | as expected |
| mfcad-10-10-12-14-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 26 / 66 | 1.6e-16 | 42,234 | pass (0 / 0) | 3.3e-16 |  | 3.8 |  | 5.9 | as expected |
| mfcad-10-11-12-13-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 26 / 66 | 0.0e+00 | 29,373 | pass (0 / 0) | 3.7e-15 |  | 4.5 |  | 4.2 | as expected |
| mfcad-11-12-12-14-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 27 / 72 | 2.6e-16 | 32,130 | pass (0 / 0) | 2.6e-16 |  | 3.9 |  | 4.3 | as expected |
| mfcad-12-12-13-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 16 / 42 | 6.1e-16 | 28,437 | pass (0 / 0) | 1.5e-14 |  | 3.8 |  | 4.3 | as expected |
| mfcad-2-10-10-11-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 30 / 75 | 3.7e-16 | 30,826 | pass (0 / 0) | 6.2e-15 |  | 4.1 |  | 4.4 | as expected |
| mfcad-2-11-14-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 20 / 51 | 1.3e-16 | 27,363 | pass (0 / 0) | 4.8e-15 |  | 3.5 |  | 3.6 | as expected |
| mfcad-2-12-14-14-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 20 / 54 | 0.0e+00 | 115,438 | pass (0 / 0) | 3.4e-16 |  | 3.6 |  | 14.1 | as expected |
| mfcad-2-13-13-13-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 18 / 48 | 0.0e+00 | 25,928 | pass (0 / 0) | 7.3e-14 |  | 3.4 |  | 3.9 | as expected |
| mfcad-2-2-5-12-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 22 / 60 | 3.4e-16 | 46,085 | pass (0 / 0) | 2.3e-16 |  | 3.7 |  | 5.8 | as expected |
| mfcad-2-2-7-9-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 23 / 60 | 0.0e+00 | 78,022 | pass (0 / 0) | 2.4e-14 |  | 3.5 |  | 8.9 | as expected |
| mfcad-2-2-8-8-10-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 23 / 60 | 2.7e-16 | 27,384 | pass (0 / 0) | 5.8e-15 |  | 3.7 |  | 4.3 | as expected |
| mfcad-2-3-10-13-19 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 29 / 84 | 0.0e+00 | 31,579 | warn (0 / 4) | 6.2e-15 |  | 4.2 |  | 4.8 | as expected |
| mfcad-2-3-10-14-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 24 / 63 | 5.9e-16 | 29,101 | pass (0 / 0) | 7.7e-15 |  | 3.1 |  | 4.5 | as expected |
| mfcad-2-3-3-5-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 30 / 96 | 4.2e-16 | 387,004 | pass (0 / 0) | 3.2e-14 |  | 4.2 |  | 56.2 | as expected |
| mfcad-2-3-3-8-11-23 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 41 / 126 | 1.4e-16 | 83,698 | warn (0 / 1) | 1.9e-14 |  | 5.0 |  | 10.5 | as expected |
| mfcad-2-3-3-8-9-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 28 / 75 | 2.4e-16 | 150,250 | pass (0 / 0) | 1.9e-14 |  | 4.0 |  | 16.9 | as expected |
| mfcad-2-3-4-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 22 / 66 | 4.1e-16 | 91,008 | pass (0 / 0) | 1.0e-13 |  | 3.8 |  | 9.7 | as expected |
| mfcad-2-3-4-5-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 26 / 72 | 0.0e+00 | 27,728 | pass (0 / 0) | 3.3e-14 |  | 3.4 |  | 4.0 | as expected |
| mfcad-2-3-4-9-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 23 / 60 | 1.3e-16 | 27,489 | pass (0 / 0) | 1.7e-14 |  | 3.6 |  | 4.0 | as expected |
| mfcad-2-3-5-6-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 27 / 81 | 1.4e-16 | 32,157 | pass (0 / 0) | 2.9e-14 |  | 4.3 |  | 4.3 | as expected |
| mfcad-2-4-10-13-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 22 / 57 | 0.0e+00 | 27,680 | pass (0 / 0) | 1.4e-13 |  | 4.0 |  | 4.4 | as expected |
| mfcad-2-4-11-11-11-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 34 / 87 | 3.5e-16 | 30,093 | pass (0 / 0) | 9.1e-14 |  | 4.2 |  | 4.5 | as expected |
| mfcad-2-4-12-12-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 21 / 57 | 4.3e-16 | 25,851 | pass (0 / 0) | 6.3e-14 |  | 3.5 |  | 4.3 | as expected |
| mfcad-2-4-4-5-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 22 / 60 | 0.0e+00 | 26,092 | pass (0 / 0) | 4.3e-14 |  | 3.3 |  | 4.3 | as expected |
| mfcad-2-5-11-11-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 28 / 72 | 5.5e-16 | 26,043 | pass (0 / 0) | 9.7e-16 |  | 3.9 |  | 4.4 | as expected |
| mfcad-2-5-6-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 16 / 42 | 0.0e+00 | 23,902 | pass (0 / 0) | 4.4e-16 |  | 3.7 |  | 3.5 | as expected |
| mfcad-2-5-6-6-9-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 22 / 57 | 0.0e+00 | 22,466 | pass (0 / 0) | 5.0e-15 |  | 3.2 |  | 3.7 | as expected |
| mfcad-2-5-8-9-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 22 / 57 | 0.0e+00 | 755,806 | pass (0 / 0) | 1.8e-14 |  | 3.9 |  | 110.0 | as expected |
| mfcad-2-6-7-8-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 17 / 45 | 1.8e-15 | 18,890 | pass (0 / 0) | 2.6e-14 |  | 3.5 |  | 3.6 | as expected |
| mfcad-2-7-11-13-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 22 / 57 | 1.4e-16 | 26,221 | pass (0 / 0) | 1.5e-14 |  | 3.6 |  | 4.1 | as expected |
| mfcad-2-7-11-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 20 / 51 | 1.2e-16 | 28,474 | pass (0 / 0) | 2.2e-14 |  | 3.5 |  | 4.3 | as expected |
| mfcad-2-7-7-7-12-23 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 23 / 63 | 3.7e-16 | 109,946 | warn (0 / 4) | 1.7e-14 |  | 3.4 |  | 13.4 | as expected |
| mfcad-2-7-7-7-9-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 23 / 60 | 3.9e-16 | 19,359 | pass (0 / 0) | 4.7e-14 |  | 3.8 |  | 3.7 | as expected |
| mfcad-2-7-7-9-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 22 / 57 | 0.0e+00 | 26,022 | pass (0 / 0) | 3.1e-14 |  | 3.4 |  | 4.4 | as expected |
| mfcad-2-8-10-14-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 20 / 51 | 1.8e-16 | 20,048 | pass (0 / 0) | 1.2e-14 |  | 3.3 |  | 3.7 | as expected |
| mfcad-2-8-9-12-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 23 / 60 | 1.5e-16 | 24,722 | pass (0 / 0) | 6.8e-14 |  | 3.6 |  | 4.1 | as expected |
| mfcad-3-12-12-13-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 24 / 66 | 3.7e-16 | 28,228 | pass (0 / 0) | 3.7e-16 |  | 4.1 |  | 3.8 | as expected |
| mfcad-3-3-10-11-19 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 33 / 93 | 0.0e+00 | 31,273 | warn (0 / 1) | 5.2e-15 |  | 4.4 |  | 4.6 | as expected |
| mfcad-3-3-3-13-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 34 / 102 | 1.2e-16 | 49,136 | pass (0 / 0) | 4.7e-14 |  | 4.3 |  | 6.0 | as expected |
| mfcad-3-3-4-11-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 28 / 75 | 3.6e-16 | 28,976 | pass (0 / 0) | 2.1e-14 |  | 4.1 |  | 4.1 | as expected |
| mfcad-3-3-4-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 21 / 57 | 2.4e-16 | 28,367 | pass (0 / 0) | 4.7e-14 |  | 3.6 |  | 4.4 | as expected |
| mfcad-3-4-12-13-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 23 / 63 | 2.9e-16 | 25,498 | pass (0 / 0) | 9.8e-15 |  | 3.7 |  | 3.8 | as expected |
| mfcad-3-4-13-13-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 19 / 51 | 1.2e-16 | 28,192 | pass (0 / 0) | 6.9e-14 |  | 3.8 |  | 4.1 | as expected |
| mfcad-3-4-4-5-5-23 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 26 / 72 | 1.4e-16 | 82,016 | warn (0 / 30) | 4.6e-14 |  | 3.5 |  | 135.4 | as expected |
| mfcad-3-4-5-10-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 24 / 63 | 0.0e+00 | 26,421 | pass (0 / 0) | 2.8e-14 |  | 3.4 |  | 4.0 | as expected |
| mfcad-3-4-5-8-10-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 26 / 69 | 1.4e-16 | 25,783 | pass (0 / 0) | 1.0e-13 |  | 3.5 |  | 3.7 | as expected |
| mfcad-3-4-7-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 18 / 48 | 2.4e-16 | 28,150 | pass (0 / 0) | 8.9e-15 |  | 3.3 |  | 3.7 | as expected |
| mfcad-3-4-7-7-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 21 / 57 | 5.5e-16 | 19,849 | pass (0 / 0) | 6.8e-14 |  | 3.3 |  | 3.3 | as expected |
| mfcad-3-4-9-9-11-23 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 30 / 75 | 3.6e-16 | 901,861 | warn (0 / 3) | 2.3e-14 |  | 4.1 |  | 129.5 | as expected |
| mfcad-3-5-12-12-13-23 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 26 / 72 | 6.9e-16 | 327,643 | warn (0 / 1) | 3.2e-14 |  | 3.7 |  | 38.2 | as expected |
| mfcad-3-5-5-7-8-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 25 / 69 | 1.6e-16 | 21,787 | pass (0 / 0) | 4.8e-14 |  | 3.2 |  | 3.8 | as expected |
| mfcad-3-5-5-8-8-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 24 / 66 | 0.0e+00 | 24,694 | pass (0 / 0) | 8.4e-16 |  | 3.8 |  | 3.6 | as expected |
| mfcad-3-5-6-13-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 22 / 60 | 2.8e-16 | 24,711 | pass (0 / 0) | 1.2e-14 |  | 3.1 |  | 3.9 | as expected |
| mfcad-3-5-9-12-12-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 28 / 75 | 1.3e-16 | 40,835 | pass (0 / 0) | 2.4e-14 |  | 3.7 |  | 4.6 | as expected |
| mfcad-3-6-9-9-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 24 / 60 | 3.7e-16 | 28,055 | pass (0 / 0) | 1.2e-14 |  | 3.8 |  | 4.3 | as expected |
| mfcad-3-7-10-10-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 27 / 69 | 7.4e-16 | 43,268 | pass (0 / 0) | 7.6e-14 |  | 3.9 |  | 4.7 | as expected |
| mfcad-3-7-11-11-14-23 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 32 / 84 | 2.6e-16 | 26,211 | warn (0 / 1) | 2.3e-15 |  | 3.5 |  | 4.0 | as expected |
| mfcad-3-7-7-8-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 20 / 54 | 8.0e-16 | 22,496 | pass (0 / 0) | 2.9e-14 |  | 3.2 |  | 3.3 | as expected |
| mfcad-3-7-7-9-11-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 29 / 75 | 0.0e+00 | 23,888 | pass (0 / 0) | 1.8e-14 |  | 3.9 |  | 3.6 | as expected |
| mfcad-3-7-7-9-12-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 26 / 69 | 2.9e-16 | 26,247 | pass (0 / 0) | 6.3e-15 |  | 3.8 |  | 3.7 | as expected |
| mfcad-3-9-9-13-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 22 / 54 | 1.2e-16 | 29,415 | pass (0 / 0) | 1.4e-14 |  | 3.4 |  | 3.9 | as expected |
| mfcad-4-10-10-10-13-23 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 26 / 63 | 3.9e-16 | 351,018 | warn (0 / 1) | 2.4e-13 |  | 3.7 |  | 46.3 | as expected |
| mfcad-4-10-10-14-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 22 / 54 | 5.1e-16 | 28,381 | pass (0 / 0) | 5.5e-15 |  | 3.0 |  | 4.0 | as expected |
| mfcad-4-10-11-13-13-23 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 25 / 63 | 0.0e+00 | 28,943 | warn (0 / 1) | 5.1e-15 |  | 3.6 |  | 3.8 | as expected |
| mfcad-4-11-13-13-19 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 20 / 51 | 1.2e-16 | 30,304 | warn (0 / 1) | 2.0e-14 |  | 2.9 |  | 3.8 | as expected |
| mfcad-4-4-11-11-12-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 30 / 78 | 3.7e-16 | 30,531 | pass (0 / 0) | 1.3e-13 |  | 3.4 |  | 4.1 | as expected |
| mfcad-4-4-4-11-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 24 / 63 | 2.6e-16 | 27,899 | pass (0 / 0) | 2.2e-14 |  | 3.4 |  | 4.1 | as expected |
| mfcad-4-4-8-13-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 18 / 48 | 3.5e-16 | 72,025 | pass (0 / 0) | 2.1e-13 |  | 3.7 |  | 7.6 | as expected |
| mfcad-4-4-9-10-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 23 / 57 | 1.2e-16 | 29,901 | pass (0 / 0) | 2.7e-14 |  | 3.3 |  | 3.8 | as expected |
| mfcad-4-5-11-13-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 24 / 63 | 1.3e-16 | 35,383 | pass (0 / 0) | 5.1e-15 |  | 5.0 |  | 5.1 | as expected |
| mfcad-4-5-5-12-14-23 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 24 / 66 | 2.8e-16 | 52,316 | warn (0 / 2) | 3.9e-14 |  | 3.4 |  | 7.5 | as expected |
| mfcad-4-5-5-6-9-23 | as any file: a mesh, or a refusal with its cause | meshed, warn | 1 / 23 / 60 | 1.7e-16 | 63,586 | warn (0 / 15) | 3.3e-14 |  | 3.3 |  | 7.6 | as expected |
| mfcad-4-5-5-8-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 17 / 45 | 0.0e+00 | 28,086 | pass (0 / 0) | 4.9e-16 |  | 3.5 |  | 4.7 | as expected |
| mfcad-4-5-6-10-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 23 / 60 | 0.0e+00 | 26,366 | pass (0 / 0) | 2.3e-14 |  | 3.5 |  | 4.6 | as expected |
| mfcad-4-5-7-11-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 25 / 66 | 3.1e-16 | 23,903 | pass (0 / 0) | 3.3e-14 |  | 4.3 |  | 4.2 | as expected |
| mfcad-4-5-7-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 16 / 42 | 1.5e-16 | 23,981 | pass (0 / 0) | 1.2e-15 |  | 3.2 |  | 3.8 | as expected |
| mfcad-4-6-10-12-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 20 / 51 | 1.3e-16 | 26,746 | pass (0 / 0) | 1.2e-14 |  | 3.1 |  | 4.5 | as expected |
| mfcad-4-6-11-13-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 20 / 51 | 3.6e-16 | 20,367 | pass (0 / 0) | 7.0e-14 |  | 3.9 |  | 3.5 | as expected |
| mfcad-4-6-6-7-10-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 18 / 45 | 0.0e+00 | 22,360 | pass (0 / 0) | 3.2e-16 |  | 2.9 |  | 3.8 | as expected |
| mfcad-4-7-11-13-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 21 / 54 | 2.6e-16 | 59,860 | pass (0 / 0) | 1.4e-13 |  | 3.8 |  | 7.3 | as expected |
| mfcad-4-7-8-8-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 16 / 42 | 2.9e-16 | 24,948 | pass (0 / 0) | 3.0e-15 |  | 3.1 |  | 4.5 | as expected |
| mfcad-4-8-13-13-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 15 / 39 | 2.7e-16 | 25,301 | pass (0 / 0) | 2.0e-13 |  | 3.7 |  | 4.1 | as expected |
| mfcad-4-9-9-13-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 19 / 45 | 2.5e-16 | 36,627 | pass (0 / 0) | 3.3e-14 |  | 3.2 |  | 5.1 | as expected |
| mfcad-5-10-10-10-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 28 / 69 | 1.5e-16 | 25,166 | pass (0 / 0) | 6.1e-16 |  | 3.3 |  | 4.3 | as expected |
| mfcad-5-5-10-10-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 24 / 60 | 1.4e-16 | 25,595 | pass (0 / 0) | 2.8e-16 |  | 3.7 |  | 3.9 | as expected |
| mfcad-5-5-12-13-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 20 / 54 | 1.6e-16 | 22,382 | pass (0 / 0) | 1.9e-14 |  | 4.0 |  | 4.1 | as expected |
| mfcad-5-6-10-10-11-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 29 / 72 | 1.9e-16 | 24,913 | pass (0 / 0) | 1.9e-16 |  | 3.2 |  | 4.5 | as expected |
| mfcad-5-6-6-10-11-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 12 / 30 | 1.4e-16 | 14,344 | pass (0 / 0) | 4.1e-16 |  | 3.4 |  | 3.6 | as expected |
| mfcad-5-6-6-7-7-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 14 / 36 | 1.3e-16 | 13,654 | pass (0 / 0) | 1.3e-16 |  | 3.3 |  | 3.2 | as expected |
| mfcad-5-6-7-12-12-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 23 / 63 | 0.0e+00 | 17,168 | pass (0 / 0) | 3.6e-14 |  | 3.8 |  | 3.6 | as expected |
| mfcad-5-7-10-11-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 28 / 72 | 1.6e-16 | 23,009 | pass (0 / 0) | 1.9e-14 |  | 3.6 |  | 3.9 | as expected |
| mfcad-6-11-11-14-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 25 / 63 | 3.9e-16 | 19,038 | pass (0 / 0) | 2.0e-16 |  | 3.8 |  | 3.5 | as expected |
| mfcad-6-11-13-13-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 19 / 48 | 2.7e-16 | 25,267 | pass (0 / 0) | 2.5e-14 |  | 3.5 |  | 4.5 | as expected |
| mfcad-6-6-13-14-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 15 / 39 | 0.0e+00 | 20,977 | pass (0 / 0) | 4.2e-15 |  | 3.5 |  | 3.6 | as expected |
| mfcad-6-6-7-11-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 13 / 33 | 0.0e+00 | 10,113 | pass (0 / 0) | 5.9e-14 |  | 3.3 |  | 2.8 | as expected |
| mfcad-6-6-8-9-11-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 23 / 57 | 6.3e-16 | 23,198 | pass (0 / 0) | 5.8e-15 |  | 4.2 |  | 4.0 | as expected |
| mfcad-6-7-12-12-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 19 / 51 | 1.7e-16 | 21,379 | pass (0 / 0) | 1.8e-14 |  | 3.4 |  | 4.1 | as expected |
| mfcad-6-7-7-7-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 14 / 36 | 2.1e-16 | 17,379 | pass (0 / 0) | 4.4e-14 |  | 3.5 |  | 3.9 | as expected |
| mfcad-6-7-8-10-11-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 25 / 63 | 4.1e-16 | 20,036 | pass (0 / 0) | 1.7e-14 |  | 3.7 |  | 3.6 | as expected |
| mfcad-6-8-10-13-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 15 / 36 | 4.2e-16 | 17,399 | pass (0 / 0) | 2.1e-14 |  | 3.5 |  | 3.5 | as expected |
| mfcad-6-8-11-11-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 24 / 60 | 1.5e-16 | 23,486 | pass (0 / 0) | 4.9e-14 |  | 4.4 |  | 4.0 | as expected |
| mfcad-6-9-9-12-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 20 / 48 | 3.9e-16 | 28,588 | pass (0 / 0) | 9.0e-15 |  | 3.7 |  | 4.0 | as expected |
| mfcad-7-11-13-13-13-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 22 / 57 | 4.0e-16 | 25,844 | pass (0 / 0) | 5.2e-14 |  | 4.0 |  | 4.6 | as expected |
| mfcad-7-7-7-7-11-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 22 / 57 | 0.0e+00 | 23,082 | pass (0 / 0) | 1.4e-14 |  | 4.2 |  | 4.3 | as expected |
| mfcad-7-7-7-8-8-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 15 / 39 | 0.0e+00 | 16,103 | pass (0 / 0) | 1.0e-13 |  | 3.5 |  | 3.6 | as expected |
| mfcad-7-7-7-9-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 19 / 48 | 1.6e-16 | 23,921 | pass (0 / 0) | 3.7e-14 |  | 4.0 |  | 4.0 | as expected |
| mfcad-7-7-9-10-11-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 28 / 69 | 1.8e-16 | 21,700 | pass (0 / 0) | 7.3e-14 |  | 3.4 |  | 4.8 | as expected |
| mfcad-7-8-8-10-10-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 23 / 57 | 1.9e-16 | 20,012 | pass (0 / 0) | 1.6e-13 |  | 3.7 |  | 3.8 | as expected |
| mfcad-7-8-9-14-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 21 / 54 | 1.5e-16 | 24,374 | pass (0 / 0) | 1.7e-13 |  | 4.0 |  | 4.2 | as expected |
| mfcad-7-9-10-14-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 24 / 60 | 0.0e+00 | 25,351 | pass (0 / 0) | 8.4e-14 |  | 3.6 |  | 4.1 | as expected |
| mfcad-7-9-11-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 20 / 48 | 3.1e-16 | 22,729 | pass (0 / 0) | 3.4e-14 |  | 3.8 |  | 4.1 | as expected |
| mfcad-8-10-12-13-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 22 / 57 | 6.4e-16 | 23,308 | pass (0 / 0) | 8.3e-14 |  | 3.6 |  | 3.7 | as expected |
| mfcad-8-8-10-11-11-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 29 / 72 | 1.1e-15 | 26,152 | pass (0 / 0) | 3.2e-14 |  | 4.7 |  | 4.0 | as expected |
| mfcad-8-8-10-13-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 17 / 42 | 1.0e-15 | 20,913 | pass (0 / 0) | 1.1e-13 |  | 3.0 |  | 3.3 | as expected |
| mfcad-9-10-10-10-19 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 25 / 57 | 2.4e-16 | 30,577 | pass (0 / 0) | 1.1e-14 |  | 3.6 |  | 4.6 | as expected |
| mfcad-9-10-10-11-11-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 34 / 81 | 4.5e-16 | 33,200 | pass (0 / 0) | 2.7e-15 |  | 3.6 |  | 4.8 | as expected |
| mfcad-9-9-10-13-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 24 / 57 | 2.5e-16 | 29,573 | pass (0 / 0) | 4.7e-15 |  | 3.8 |  | 4.2 | as expected |
| mfcad-9-9-11-12-14-23 | as any file: a mesh, or a refusal with its cause | meshed, pass | 1 / 28 / 69 | 2.5e-16 | 29,802 | pass (0 / 0) | 1.9e-15 |  | 3.4 |  | 4.0 | as expected |
