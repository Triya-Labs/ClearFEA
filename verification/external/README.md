# CAD files from outside the project

SPEC 19.5's engine corpus tier, widened by ADR-239 item 6 (M20.19, ADR-261): openly licensed STEP files that other programs wrote, put through ClearFEA's own import and mesh. The generated families beside this folder (`verification/families/`) take one shape along one difficulty with a right answer for every part; these files add what no generator of ours makes, other programs' writing of STEP.

**No file from outside is committed**, here or anywhere in the repository (CLAUDE.md, "Test models must be ones created for this project"). What is committed is the list of sources, the fetch script and the record of what each file did.

| File | Holds |
| --- | --- |
| `sources.json` | For each source its address, the version pinned (the archive's SHA-256, or the repository's commit), its licence as the source states it with the link, and every file taken with its path at the source, its SHA-256 and its size |
| `fetch.py` | `python -m external`: downloads the files, checks every hash, writes the attribution beside them |
| `measure.py` | OpenCASCADE's own read of a file, which the import is held to; a file's record for the run |
| `outcomes.json`, `outcomes.md` | The record of each file's outcome: source, path, SHA-256, what it did, what each job ended with, its counts, its verdict, its times. It is the outside files' baseline (M20.20, ADR-263): written by `python -m harness.robustness --write` from a phase-end run, one file to a line, and held by the phase-end job, which fails when a file does worse (`docs/VERIFICATION.md`, "The baselines of the families and the outside files") |
| `files/` | Where the files go by default. Ignored by git |

```
cd verification
uv run --project ../worker --locked python -m external                          fetch both sources into external/files/
uv run --project ../worker --locked python -m external --out DIR --only nist    one source, into a folder of your own
uv run --project ../worker --locked python -m external --fresh                  download again whatever is there
uv run --project ../worker --locked python -m harness.families --external external/files --jobs 4 --out DIR
uv run --project ../worker --locked python -m harness.families --external external/files nist-ctc-01 mfcad-0-0
```

## The sources

A source is used only where its licence, as the source states it, allows this use; ADR-239 item 6 lists the sources read, with those left out and why (the ABC dataset, the Fusion 360 Gallery, MFCAD++).

| Source | Files | Version | Licence as the source states it |
| --- | --- | --- | --- |
| [NIST CAD models and STEP files with PMI](https://www.nist.gov/el/systems-integration-division-73400/mbe-pmi-validation-and-conformance-testing/download-free-cad) | All 33 STEP files of the archive: eleven test parts written by different commercial CAD programs as AP203 (geometry only, and with PMI) and AP242 editions 1, 2 and 3, one of them in faceted geometry. The archive's own README says they "are NOT reference STEP files without any errors" | The archive `NIST-PMI-STEP-Files.zip`, 13,976,599 bytes, SHA-256 `8fa78429…1911` | The download page: "The test cases, CAD models, and STEP files can be used without any restrictions. Their use in other software or hardware products does not imply a recommendation or endorsement of those products by NIST. We would appreciate acknowledgement if any of the test cases, CAD models, STEP files, or screenshots of the models are used". The dataset's record at [data.nist.gov](https://data.nist.gov/od/id/276B3C17848DEC5BE0531A570681E6081452) points to [nist.gov/open/license](https://www.nist.gov/open/license) |
| [MFCAD](https://github.com/hducg/MFCAD) | 200 of its 15,488 STEP files of machined blocks (slots, pockets, steps and holes that cross each other), written by OpenCASCADE | Commit `ef6d58a40164d5192666821ce98d0cc90e379fac` | [MIT](https://github.com/hducg/MFCAD/blob/ef6d58a40164d5192666821ce98d0cc90e379fac/LICENSE), "Copyright (c) 2020 hducg" |

ADR-239 and the plan counted 34 STEP files in the NIST archive. The archive of the SHA-256 recorded there holds 33 (11 of geometry only, 5 of AP203 with PMI, 17 of AP242); all 33 are taken.

**The 200 MFCAD files were picked once, by a rule, not by hand.** Of the 15,488 paths under `dataset/step/` that end in `.step` at the commit, the 200 whose SHA-256 of `"239\n<path>"` are smallest. The rule leans on SHA-256 alone, so any program picks the same 200. `sources.json` keeps the rule, the seed and the SHA-256 of the repository's listing; with the listing in a file (`git ls-tree -r --name-only <commit>` in a clone), `python -m external pick LISTING` checks that the list is the rule's pick.

## The fetch

`python -m external` downloads each source at its pinned version and checks every SHA-256: the archive's first, then each file taken from it; for the repository, its `LICENSE` at the commit must be the MIT text before any file is taken. A download or a file that is not the one listed stops the script with the file's name and exit status 1 and is not written; nothing is put in its place. From the archive only the members listed are read, each written under its own name in the source's folder, never by the archive's paths. A file already there with the SHA-256 listed is kept (one with another SHA-256 stops the script); `--fresh` downloads everything again.

Beside the files it writes `SOURCES.md` (each source's licence as stated, its link, the acknowledgement NIST asks for, and every file with its path at the source), the archive's own `README.txt` and the repository's `LICENSE`.

## What a file is held to

An outside file has no truth in closed form. It is judged on what holds for any file (ADR-239 item 6), through the same import and mesh as a generated part (`harness.families`: a new simulation's defaults, the import stopped at 120 s and the mesh at 300 s):

- it ends imported, or refused with a named cause, inside its budget; never a stop "as a fault in ClearFEA", an error or a time limit;
- its bodies, its volume and its centre at import, and each body's volume, are those of OpenCASCADE's own read of the file, within 1e-6. The read (`measure.py`) is OpenCASCADE's STEP reader with nothing of ClearFEA's between, in a process of its own; it converts the file's length unit itself, so a unit line the import misreads shows as a volume that is off. The faces and edges OpenCASCADE counts are shown where they differ from the import's, and not held (the two count edges of no length differently on some shapes);
- it is meshed, with its verdict, or the mesh job says why not, inside its budget; the mesh's volume is OpenCASCADE's within 5e-3.

A row is **as expected** when the file imports as OpenCASCADE reads it and meshes with a verdict of PASS or WARN, nothing in the import's check blocking the model. It **says why** when it ends in a refusal with its cause, in a mesh the quality gate fails, or behind a blocking row of the check: no fault by the rule above, and still a row to triage, since whether the cause fits the file is not something the machine can say. Anything else is **NOT as expected**. Where OpenCASCADE itself reads no solid in a file, or stops on it, the file has no truth and is held to its end alone.
