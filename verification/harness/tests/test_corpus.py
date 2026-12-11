# SPDX-License-Identifier: AGPL-3.0-or-later
"""Fast tests of the engine corpus run (M20.1a, ADR-213): the corpus is whole, every file the run
takes is the one its manifest records, and the table says what each row did.

No engine job runs here: `make corpus` runs them.
"""

import hashlib
import json

from harness import corpus


def test_every_cad_file_of_the_manifest_is_taken_and_is_the_recorded_file():
    manifest = json.loads(corpus.MANIFEST.read_text())
    files = corpus.corpus_files()
    keys = {(g["id"], k) for g in manifest["geometries"] for k in g["files"] if k != "settings"}
    assert {(part, key) for part, key, _ in files} == keys
    recorded = {
        (g["id"], k): f["sha256"] for g in manifest["geometries"] for k, f in g["files"].items()
    }
    for part, key, path in files:
        assert hashlib.sha256(path.read_bytes()).hexdigest() == recorded[(part, key)], path


def test_a_part_list_narrows_the_run():
    files = corpus.corpus_files({"A01", "H03"})
    assert {part for part, _, _ in files} == {"A01", "H03"}
    assert [path.suffix for part, _, path in files if part == "A01"] == [".step", ".brep"]


def test_the_table_says_what_each_row_did():
    rows = [
        corpus.Row(
            part="A01",
            file="A/A01_cube_100.step",
            imported=True,
            bodies=1,
            faces=6,
            import_s=1.7,
            meshed=True,
            element_counts={"C3D10": 28448},
            elements=28448,
            nodes=42857,
            verdict="pass",
            mesh_s=3.1,
        ),
        corpus.Row(part="F05", file="F/x.step", import_error="Could not read | file", import_s=1.1),
        corpus.Row(
            part="D04", file="D/y.step", imported=True, bodies=1, meshed=False, mesh_error="no"
        ),
    ]
    text = corpus.table(rows)
    assert (
        "| A01 | A/A01_cube_100.step | ok | 1 | ok | C3D10 28448 | 28448 | 42857 | pass |" in text
    )
    assert "refused: Could not read / file" in text
    assert "| D04 | D/y.step | ok | 1 | failed: no |" in text
    assert corpus.totals(rows).startswith("3 files: 2 imported, 1 of 2 meshed (verdicts: pass 1)")


def test_an_engine_message_loses_this_checkout_s_folder():
    message = f"Could not read file '{corpus.CORPUS}/F/F05.step'\nmore"
    assert corpus.first_line(message) == "Could not read file 'F/F05.step'"
