# SPDX-License-Identifier: AGPL-3.0-or-later
"""The adapter: the one way from ClearFEA's jobs into the meshing engine (SPEC 4.9, ADR-215).

The engine is `mesh0_mesher` (ADR-213). Nothing outside this package imports or names it
(`tests/test_engine_fold_in.py`), and nothing downstream reads an engine file: the adapter turns
the engine's results into ClearFEA's own files (`topology.json`, `display.bin`).

How an import runs (`importing.import_geometry`):

1. ClearFEA reads the file's declared length unit and the scaling the user confirmed, as it did
   before the engine (ADR-023, ADR-024).
2. The adapter writes the engine's job folder (`input.json` in the engine's contracts), checks it
   against the allow-list of SPEC 4.12 (`allow.py`), and starts the engine's geometry worker as a
   child process, one per job (`child.py`). Its progress and log lines become the job's stage and
   log.
3. A second child, ClearFEA's own (`finish.py`), reads the model again the way the engine did,
   verifies every body, face, edge and vertex of the engine's report against it (`handover.py`;
   a mismatch fails the job as a platform fault), and writes `topology.json` with each entity's
   fingerprint (`fingerprint.py`) and `display.bin` from the engine's tessellation.

How a prepare job runs (`preparing.prepare_geometry`, M20.3b, ADR-221): the recipe is read and
checked (`recipe.py`), ClearFEA's child `apply.py` reads the STEP file as the import does, applies
the steps and writes `model.brep`, the engine's geometry worker reports on that model, its report
is checked against the first child's within 1e-9, and `finish.py` writes the preparation's files
as for an import. A preview runs the first child only.

Only this package's child processes load Gmsh and the engine's kernel; the worker's own process
loads neither for an import.
"""
