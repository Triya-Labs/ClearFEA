# SPDX-License-Identifier: AGPL-3.0-or-later
"""Fast tests of the files from outside the project (M20.19, ADR-239 item 6): the list of
sources, the fetch script against a source it is handed here (no network), OpenCASCADE's own
read of a file, the judge of what holds for any file, and the committed record of outcomes.

No file is fetched and no import or mesh runs here: `python -m external` fetches, and
`python -m harness.families --external DIR` runs them.
"""

import io
import json
import re
import zipfile
from pathlib import Path

import pytest

from external import fetch, measure
from families import generate
from harness import families
from harness.corpus import Stage

SHA = re.compile(r"^[0-9a-f]{64}$")
STEP = b"ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n"
MIT = f"MIT License\n\nCopyright (c) someone\n\n{fetch.MIT_GRANT}\n\n{fetch.MIT_WARRANTY}\n"

# ---- the list ------------------------------------------------------------------------------------


def test_every_source_names_its_address_its_pinned_version_and_its_licence_with_the_link():
    listed = fetch.sources()["sources"]
    assert [s["id"] for s in listed] == ["nist", "mfcad"]
    for source in listed:
        assert source["page"].startswith("https://")
        licence = source["licence"]
        assert licence["link"].startswith("https://") and len(licence["statement"]) > 40
        if "archive" in source:
            assert source["archive"]["address"].startswith("https://")
            assert SHA.match(source["archive"]["sha256"]) and source["archive"]["bytes"] > 0
        else:
            assert re.fullmatch(r"[0-9a-f]{40}", source["repository"]["commit"])
            assert source["repository"]["commit"] in licence["link"]
    nist, mfcad = listed
    assert "can be used without any restrictions" in nist["licence"]["statement"]
    assert (
        mfcad["licence"]["spdx"] == "MIT"
        and "Permission is hereby granted" in (mfcad["licence"]["statement"])
    )


def test_every_file_is_listed_once_by_its_path_and_its_sha256():
    nist, mfcad = fetch.sources()["sources"]
    assert len(nist["files"]) == 33 and len(mfcad["files"]) == 200
    ids = set()
    for source in (nist, mfcad):
        names = [fetch.local_name(f["path"]) for f in source["files"]]
        assert len(set(names)) == len(names), "two files of a source would be written as one"
        for entry in source["files"]:
            assert SHA.match(entry["sha256"]) and entry["bytes"] > 0
            assert entry["path"].lower().endswith((".stp", ".step"))
            ids.add(fetch.file_id(source["id"], entry["path"]))
    assert len(ids) == 233
    assert "nist-ctc-01-asme1-rd" in ids and "mfcad-0-0-0-11-14-23" in ids


def test_the_files_of_the_repository_are_picked_by_a_rule_that_leans_on_sha256_alone():
    rule = {"seed": 7, "folder": "data/", "suffix": ".step", "among": 50, "count": 5}
    paths = [f"data/{n}.step" for n in range(50)] + ["data/1.txt", "README.md"]
    first = fetch.pick(paths, rule)
    assert first == fetch.pick(list(reversed(paths)), rule) and len(first) == 5
    ranks = sorted(paths[:50], key=lambda p: fetch.sha256(f"7\n{p}".encode()))
    assert set(first) == set(ranks[:5])
    assert fetch.pick(paths, rule | {"seed": 8}) != first
    with pytest.raises(fetch.CheckFailed, match="49 such files"):
        fetch.pick(paths[1:], rule)


def test_the_list_holds_files_the_rule_picks():
    # Without the repository's listing only this can be said: every file listed ranks where
    # 200 of 15,488 must, far under where a file chosen by hand would. `python -m external
    # pick LISTING` checks the whole pick against the listing.
    mfcad = fetch.source("mfcad")
    rule = mfcad["picked"]
    assert [f["path"] for f in mfcad["files"]] == sorted(f["path"] for f in mfcad["files"])
    assert rule["count"] == len(mfcad["files"]) and SHA.match(rule["listing_sha256"])
    for entry in mfcad["files"]:
        assert entry["path"].startswith(rule["folder"]) and entry["path"].endswith(rule["suffix"])
        rank = int(fetch.sha256(f"{rule['seed']}\n{entry['path']}".encode()), 16) / 2**256
        assert rank < 2 * rule["count"] / rule["among"]


# ---- the fetch, from a source handed to it here --------------------------------------------------


class Outside:
    """A list of two small sources and what their addresses answer."""

    def __init__(self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        self.files = {"Files/geometry only/a.stp": STEP + b"a", "Files/b.stp": STEP + b"b"}
        self.readme = b"These are test files.\n"
        self.repo = {"dataset/step/1-2.step": STEP + b"1", "dataset/step/3-4.step": STEP + b"3"}
        self.licence = MIT.encode()
        self.asked: list[str] = []
        self.out = tmp_path / "files"
        archive = self.archive()
        commit = "c" * 40
        listed = {
            "sources": [
                {
                    "id": "nist",
                    "name": "An archive",
                    "page": "https://example.org/page",
                    "licence": {
                        "name": "The page's statement",
                        "link": "https://example.org/page",
                        "statement": "The files can be used without any restrictions.",
                        "acknowledgement": "Acknowledgement: these files are from the archive.",
                    },
                    "archive": {
                        "name": "files.zip",
                        "address": "https://example.org/files.zip",
                        "bytes": len(archive),
                        "sha256": fetch.sha256(archive),
                    },
                    "keep": ["Files/README.txt"],
                    "files": self.entries(self.files),
                },
                {
                    "id": "mfcad",
                    "name": "A repository",
                    "page": "https://github.com/someone/parts",
                    "licence": {
                        "name": "MIT License",
                        "spdx": "MIT",
                        "link": f"https://github.com/someone/parts/blob/{commit}/LICENSE",
                        "statement": "MIT License. Permission is hereby granted, free of charge.",
                    },
                    "repository": {
                        "name": "someone/parts",
                        "commit": commit,
                        "licence_file": "LICENSE",
                    },
                    "files": self.entries(self.repo),
                },
            ]
        }
        self.list = tmp_path / "sources.json"
        self.list.write_text(json.dumps(listed))
        monkeypatch.setattr(fetch, "SOURCES", self.list)
        monkeypatch.setattr(fetch, "get", self.get)

    @staticmethod
    def entries(files: dict[str, bytes]) -> list[dict]:
        return [
            {"path": path, "sha256": fetch.sha256(data), "bytes": len(data)}
            for path, data in files.items()
        ]

    def archive(self) -> bytes:
        blob = io.BytesIO()
        with zipfile.ZipFile(blob, "w") as made:
            for path, data in self.files.items():
                made.writestr(zipfile.ZipInfo(path, (2024, 1, 1, 0, 0, 0)), data)
            made.writestr(zipfile.ZipInfo("Files/README.txt", (2024, 1, 1, 0, 0, 0)), self.readme)
            made.writestr(zipfile.ZipInfo("../outside.txt", (2024, 1, 1, 0, 0, 0)), b"not taken")
        return blob.getvalue()

    def get(self, url: str, limit: int = 0, tries: int = 0) -> bytes:
        self.asked.append(url)
        if url == "https://example.org/files.zip":
            return self.archive()
        base = f"{fetch.RAW}/someone/parts/{'c' * 40}/"
        assert url.startswith(base), url
        name = url.removeprefix(base)
        return self.licence if name == "LICENSE" else self.repo[name]

    def hashes(self) -> dict[str, str]:
        return generate.files(self.out)


@pytest.fixture
def outside(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Outside:
    return Outside(tmp_path, monkeypatch)


def test_the_fetch_writes_the_files_listed_and_the_attribution_beside_them(outside):
    assert fetch.fetch(outside.out, set()) == 0
    names = set(outside.hashes())
    assert names == {
        "SOURCES.md",
        "nist/a.stp",
        "nist/b.stp",
        "nist/README.txt",
        "mfcad/1-2.step",
        "mfcad/3-4.step",
        "mfcad/LICENSE",
    }
    assert (outside.out / "nist" / "a.stp").read_bytes() == STEP + b"a"
    # Nothing is written by the archive's own paths.
    assert not (outside.out.parent / "outside.txt").exists()
    text = (outside.out / "SOURCES.md").read_text()
    for source in fetch.sources()["sources"]:
        assert source["licence"]["statement"] in text and source["licence"]["link"] in text
    assert "Acknowledgement: these files are from the archive." in text
    assert f"commit `{'c' * 40}`" in text and "`a.stp`: `Files/geometry only/a.stp`" in text
    assert (outside.out / "mfcad" / "LICENSE").read_text() == MIT


def test_the_fetch_run_twice_finds_the_same_hashes(outside):
    assert fetch.fetch(outside.out, set()) == 0
    first, asked = outside.hashes(), len(outside.asked)
    assert fetch.fetch(outside.out, set()) == 0
    assert outside.hashes() == first
    # What is there with its hash is kept: only the repository's licence is read again.
    assert outside.asked[asked:] == [f"{fetch.RAW}/someone/parts/{'c' * 40}/LICENSE"]
    assert fetch.fetch(outside.out, set(), fresh=True) == 0
    assert outside.hashes() == first and len(outside.asked) == 2 * asked + 1


def test_a_changed_hash_stops_the_fetch_with_the_file_s_name(outside, capsys):
    outside.repo["dataset/step/3-4.step"] = STEP + b"changed"
    assert fetch.fetch(outside.out, {"mfcad"}) == 1
    said = capsys.readouterr().err
    assert "dataset/step/3-4.step: SHA-256 is" in said and "sources.json says" in said
    assert not (outside.out / "mfcad" / "3-4.step").exists()
    assert not (outside.out / "SOURCES.md").exists()


def test_a_changed_archive_stops_the_fetch_before_any_of_its_files_is_written(outside, capsys):
    outside.files["Files/b.stp"] = STEP + b"another"
    assert fetch.fetch(outside.out, {"nist"}) == 1
    assert "files.zip: SHA-256 is" in capsys.readouterr().err
    assert not (outside.out / "nist").exists()


def test_a_file_changed_inside_an_archive_of_the_listed_hash_is_named(outside, capsys):
    listed = json.loads(outside.list.read_text())
    listed["sources"][0]["files"][1]["sha256"] = "0" * 64
    outside.list.write_text(json.dumps(listed))
    assert fetch.fetch(outside.out, {"nist"}) == 1
    assert "Files/b.stp: SHA-256 is" in capsys.readouterr().err
    assert not (outside.out / "nist" / "b.stp").exists()


def test_a_file_already_there_that_is_not_the_file_listed_stops_the_fetch(outside, capsys):
    assert fetch.fetch(outside.out, set()) == 0
    (outside.out / "mfcad" / "1-2.step").write_bytes(STEP + b"edited")
    assert fetch.fetch(outside.out, set()) == 1
    assert "dataset/step/1-2.step (the file already at" in capsys.readouterr().err
    assert fetch.fetch(outside.out, set(), fresh=True) == 0
    assert (outside.out / "mfcad" / "1-2.step").read_bytes() == STEP + b"1"


def test_a_licence_file_that_is_not_the_licence_listed_stops_its_source(outside, capsys):
    outside.licence = b"All rights reserved.\n"
    assert fetch.fetch(outside.out, set()) == 1
    said = capsys.readouterr()
    assert "LICENSE: the licence file is not the MIT text" in said.err
    assert not (outside.out / "mfcad").exists()
    # The other source is fetched; the attribution is written only when every source was.
    assert (outside.out / "nist" / "a.stp").exists() and not (outside.out / "SOURCES.md").exists()


def test_a_file_that_is_not_a_step_file_is_not_taken(outside, capsys):
    outside.repo["dataset/step/1-2.step"] = b"<html>not found</html>"
    listed = json.loads(outside.list.read_text())
    listed["sources"][1]["files"][0]["sha256"] = fetch.sha256(b"<html>not found</html>")
    outside.list.write_text(json.dumps(listed))
    assert fetch.fetch(outside.out, {"mfcad"}) == 1
    assert "dataset/step/1-2.step: not a STEP file" in capsys.readouterr().err


def test_a_source_that_is_not_listed_is_not_fetched(outside, capsys):
    assert fetch.fetch(outside.out, {"abc"}) == 2
    assert "No source is called abc" in capsys.readouterr().err and not outside.asked


# ---- OpenCASCADE's own read ----------------------------------------------------------------------


def test_opencascade_s_read_of_a_file_is_in_metres_whatever_the_file_s_unit(tmp_path):
    parts = generate.select("quick", ["units-unit-in", "units-unit-m"])
    assert [p.unit_line for p in parts] == ["m", "in"]
    records = generate.generate(parts, tmp_path)["parts"]
    for record in records:
        found = measure.read(tmp_path / record["file"])["truth"]
        truth = record["truth"]
        assert [found[k] for k in ("bodies", "faces", "edges")] == [
            truth[k] for k in ("bodies", "faces", "edges")
        ]
        assert found["volume"] == pytest.approx(truth["volume"], rel=1e-7)
        assert found["centre"] == pytest.approx(truth["centre"], rel=1e-6, abs=1e-9)
        assert found["source"] == measure.SOURCE and len(found["solids"]) == 1


def test_a_file_opencascade_reads_no_solid_in_has_no_truth_and_says_why(tmp_path):
    path = tmp_path / "empty.step"
    path.write_bytes(STEP)
    found = measure.read(path)
    assert found["truth"] is None and found["why"]


def test_a_record_is_made_only_of_the_file_listed(outside):
    assert fetch.fetch(outside.out, set()) == 0
    reads = {
        e["sha256"]: {"truth": None, "why": "not read in this test"}
        for s in fetch.sources()["sources"]
        for e in s["files"]
    }
    (outside.out / measure.TRUTH).write_text(json.dumps(reads))
    records = measure.records(outside.out)
    assert [r["id"] for r in records] == ["nist-a", "nist-b", "mfcad-1-2", "mfcad-3-4"]
    first = records[0]
    assert first["family"] == "nist" and first["sweep"] == "nist-ap203-geometry"
    assert first["file"] == "nist/a.stp" and first["path"] == "Files/geometry only/a.stp"
    assert first["expect"]["outcome"] == families.ANY_FILE and first["confirmed"] is None
    assert first["truth"] is None and first["no_truth"] == "not read in this test"
    assert [r["id"] for r in measure.records(outside.out, ["mfcad"])] == ["mfcad-1-2", "mfcad-3-4"]
    assert [r["id"] for r in measure.records(outside.out, ["nist-b"])] == ["nist-b"]
    (outside.out / "nist" / "b.stp").write_bytes(STEP + b"edited")
    with pytest.raises(fetch.CheckFailed, match=r"nist/b\.stp: SHA-256 is"):
        measure.records(outside.out)
    (outside.out / "nist" / "b.stp").unlink()
    with pytest.raises(fetch.CheckFailed, match="run `python -m external` first"):
        measure.records(outside.out)


# ---- the judge of any file -----------------------------------------------------------------------


def record(truth: object = "one body") -> dict:
    if truth == "one body":
        truth = {
            "bodies": 1,
            "faces": 19,
            "edges": 48,
            "volume": 8e-7,
            "centre": [0.005, 0.005, 0.005],
            "size": 0.0173,
            "solids": [{"volume": 8e-7, "centre": [0.005, 0.005, 0.005]}],
        }
    return {
        "id": "mfcad-1-2",
        "family": "mfcad",
        "sweep": "mfcad",
        "step": "1-2.step",
        "path": "dataset/step/1-2.step",
        "sha256": "ab" * 32,
        "tolerance": measure.TOLERANCE,
        "run": {},
        "expect": {"outcome": families.ANY_FILE, "stage": "", "cause": "", "shows": ""},
        "truth": truth,
        "no_truth": "" if truth else "OpenCASCADE's reader stopped on the file (signal 11)",
    }


def row(**changes: object) -> families.Row:
    values: dict = {
        "id": "mfcad-1-2",
        "family": "mfcad",
        "sweep": "mfcad",
        "step": "1-2.step",
        "expected": "",
        "sha256": "ab" * 32,
        "imported": Stage("ok", "", 3.0),
        "bodies": 1,
        "faces": 19,
        "edges": 48,
        "volume": 8e-7,
        "centre": [0.005, 0.005, 0.005],
        "size": 0.0173,
        "solids": [{"tag": 1, "volume": 8e-7, "centre": [0.005, 0.005, 0.005], "sweep": None}],
        "meshed": Stage("ok", "", 4.0),
        "elements": 28_000,
        "nodes": 42_000,
        "verdict": "pass",
        "failed_elements": 0,
        "warned_elements": 0,
        "mesh_volume": 8e-7,
        "blocked": [],
    }
    values.update(changes)
    return families.Row(**values)


def judged(made: families.Row, truth: object = "one body") -> families.Row:
    return families.judge(record(truth), made)


def test_a_file_that_imports_as_opencascade_reads_it_and_meshes_well_is_as_expected():
    for verdict in ("pass", "warn"):
        done = judged(row(verdict=verdict))
        assert done.judged == families.AS_EXPECTED and done.did == f"meshed, {verdict}"
        assert done.expected == "as any file: a mesh, or a refusal with its cause"
        assert done.volume_error == 0 and done.mesh_volume_error == 0


def test_a_refusal_with_its_cause_a_failed_gate_and_a_blocking_check_say_why():
    refused = judged(row(imported=Stage("refused: unit_unreadable", "No length unit.", 0.2)))
    assert refused.judged == families.SAYS_WHY and refused.did == "import refused: unit_unreadable"
    assert refused.reasons == ["OpenCASCADE reads 1 body", "No length unit."]
    too_large = judged(row(meshed=Stage("refused: mesh_too_large", "Over the limit.", 9.0)))
    assert too_large.judged == families.SAYS_WHY
    assert too_large.did == "mesh refused: mesh_too_large"
    failed = judged(row(verdict="fail", failed_elements=3))
    assert failed.judged == families.SAYS_WHY and failed.did == "meshed, fail"
    blocked = judged(row(blocked=["open_sheet"]))
    assert blocked.judged == families.SAYS_WHY
    assert blocked.did == "meshed, pass; the import's check blocks: open_sheet"


def test_a_fault_an_error_and_a_time_limit_are_not_as_expected_for_any_file():
    for stage in (Stage("fault: handover_mismatch", "A fault in ClearFEA."), Stage("time limit")):
        for where in ("imported", "meshed"):
            done = judged(row(**{where: stage}))
            assert done.judged == families.NOT, (where, stage)
            assert done.reasons[0] == "expected: a mesh, or a refusal that names its cause"
    done = judged(row(meshed=Stage("error: ValueError", "boom")))
    assert done.judged == families.NOT and done.reasons[-1] == "boom"


def test_the_import_is_held_to_opencascade_s_bodies_volume_and_centre_not_its_faces_and_edges():
    assert judged(row(volume=8e-7 * (1 + 5e-7))).judged == families.AS_EXPECTED
    off = judged(row(volume=8e-7 * 25.4**3))
    assert off.judged == families.NOT and off.did.startswith("meshed, pass; volume at import off")
    lost = judged(row(bodies=1), record()["truth"] | {"bodies": 2})
    assert lost.judged == families.NOT and "bodies differ" in lost.did
    assert "1 bodies, OpenCASCADE reads 2" in lost.reasons
    moved = judged(row(centre=[0.005, 0.005, 0.006]))
    assert moved.judged == families.NOT and "centre at import off" in moved.did
    wrong_mesh = judged(row(mesh_volume=8e-7 * 1.02))
    assert wrong_mesh.judged == families.NOT and "mesh volume off" in wrong_mesh.did
    counts = judged(row(faces=19, edges=46))
    assert counts.judged == families.AS_EXPECTED and counts.read_counts == [1, 19, 48]
    assert "OpenCASCADE counts 1 / 19 / 48" in families.found_text(counts)
    assert judged(row()).read_counts is None


def test_a_file_opencascade_could_not_read_is_held_to_its_end_alone():
    meshed = judged(row(), None)
    assert meshed.judged == families.AS_EXPECTED and meshed.volume_error is None
    assert meshed.reasons == [
        "nothing to hold the import to: OpenCASCADE's reader stopped on the file (signal 11)"
    ]
    fault = judged(row(imported=Stage("fault: handover_mismatch", "A fault.")), None)
    assert fault.judged == families.NOT


# ---- the tables and the record -------------------------------------------------------------------


def some_rows() -> list[families.Row]:
    stopped = Stage("fault: handover_mismatch", "A fault in ClearFEA.", 2.0)
    nothing: dict = {"meshed": None, "verdict": "", "elements": None}
    made = [
        judged(row()),
        judged(row(id="mfcad-3-4", verdict="warn", warned_elements=4)),
        judged(row(id="nist-a", family="nist", sweep="nist-ap242", imported=stopped, **nothing)),
        judged(row(id="nist-b", family="nist", sweep="nist-ap242", verdict="fail")),
    ]
    return made


def test_the_tables_count_each_source_and_list_each_outcome_once():
    rows = some_rows()
    sources = families.by_source(rows)
    assert "| mfcad | mfcad | 2 | 2 | 2 | 1 / 1 / 0 | 2 | 0 | 0 |" in sources
    assert "| nist | nist-ap242 | 2 | 1 | 1 | 0 / 0 / 1 | 0 | 1 | 1 |" in sources
    assert "| all |  | 4 | 3 | 3 | 1 / 1 / 1 | 2 | 1 | 1 |" in sources
    ends = families.by_outcome(rows).splitlines()
    assert (
        ends[2] == "| **NOT as expected** | nist | import fault: handover_mismatch | 1 | nist-a |"
    )
    assert ends[3] == "| says why | nist | meshed, fail | 1 | nist-b |"
    assert "| as expected | mfcad | meshed, pass | 1 | mfcad-1-2 |" in ends
    text = families.table(rows)
    assert "**NOT as expected**: expected: a mesh, or a refusal that names its cause" in text
    assert "4 parts: 3 imported, 3 meshed" in families.totals(rows)
    assert "2 as expected, 1 says why, 1 NOT as expected" in families.totals(rows)


def test_the_record_of_outcomes_names_each_file_by_its_source_path_and_sha256():
    rows = {r.id: r for r in some_rows()[:1]}
    (only,) = families.outcomes([record()], rows)
    assert only == {
        "id": "mfcad-1-2",
        "source": "mfcad",
        "path": "dataset/step/1-2.step",
        "sha256": "ab" * 32,
        "outcome": "meshed, pass",
        "judged": "as expected",
        "import": "ok",
        "mesh": "ok",
        "bodies": 1,
        "faces": 19,
        "edges": 48,
        "elements": 28_000,
        "verdict": "pass",
        "failed_elements": 0,
        "warned_elements": 0,
        "seconds": 7.0,
    }


def test_the_committed_record_holds_one_outcome_for_every_file_listed():
    committed = json.loads((fetch.HERE / "outcomes.json").read_text())
    listed = {
        fetch.file_id(s["id"], f["path"]): (s["id"], f["path"], f["sha256"])
        for s in fetch.sources()["sources"]
        for f in s["files"]
    }
    held = {o["id"]: (o["source"], o["path"], o["sha256"]) for o in committed["files"]}
    assert held == listed
    for outcome in committed["files"]:
        assert outcome["judged"] in (families.AS_EXPECTED, families.SAYS_WHY, families.NOT)
        assert outcome["outcome"] and outcome["seconds"] >= 0


def test_no_fetched_file_can_be_committed():
    ignored = (fetch.HERE / ".gitignore").read_text().split()
    assert "files/" in ignored and fetch.FILES == fetch.HERE / "files"
    kept = {p.name for p in fetch.HERE.iterdir() if p.name not in ("files", "__pycache__")}
    assert not [name for name in kept if name.lower().endswith((".stp", ".step", ".zip"))]
