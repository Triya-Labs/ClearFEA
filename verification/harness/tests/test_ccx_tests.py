# SPDX-License-Identifier: AGPL-3.0-or-later
"""Fast tests of Tier D (SPEC 19.1; M24.10, ADR-282): CalculiX's own test decks on the pinned
build. The committed source and record, the record held to the pinned build's inputs (so that a
change of the build fails here until its decks are run and the record is written again), and the
script's own rules on files written here: `compare`'s checks in its order, what a checker's
report says, the outputs' digests, SPOOLES named in the second pass's decks, a run held to the
record, the record written again from several runs, and the unpacking of the archive.

No deck is fetched and no solver runs here: `make ccx-tests` does both, in the worker image.
"""

import io
import json
import re
import tarfile
from pathlib import Path

import pytest

from ccx_tests import run as tier

SHA = re.compile(r"^[0-9a-f]{64}$")
ROOT = Path(__file__).resolve().parents[3]
DATCHECK_REPORT = (
    "deviation in file beam.dat\n"
    "line: 12 reference value: 1.000000e+00 value: 1.100000e+00 \n"
    "            absolute error: 1.000000e-01 \n"
    "            largest value within same block: 2.000000e+00 \n"
    "            relative error w.r.t. largest value within same block: 5.000000 %\n\n"
)

# ---- the committed files -----------------------------------------------------------------------


def test_the_source_is_the_test_archive_of_the_calculix_version_the_image_builds():
    listed = tier.source()
    build = (ROOT / "worker" / "ccx" / "build.sh").read_text(encoding="utf-8")
    version = re.search(r"^CCX_SOURCE_VERSION=([0-9.]+)-", build, re.M)
    assert version and version.group(1) == listed["calculix"]
    archive = listed["archive"]
    assert archive["name"] == f"ccx_{listed['calculix']}.test.tar.bz2"
    assert archive["address"].startswith("https://") and archive["address"].endswith(
        archive["name"]
    )
    assert SHA.match(archive["sha256"]) and archive["bytes"] > 0
    assert archive["folder"].endswith(f"ccx_{listed['calculix']}/test/")
    assert "General Public License" in listed["licence"]["statement"]
    assert "never committed" in listed["licence"]["use"]
    # the four inputs that CalculiX's compare script leaves out, as it names them
    assert listed["left_out"] == [
        "circ10pcent.rfn",
        "circ10p.rfn",
        "segmentsmooth.rfn",
        "segmentsmooth2.rfn",
    ]


def test_nothing_of_the_archive_is_committed():
    tracked = [p for p in (ROOT / "verification" / "ccx_tests").rglob("*") if p.is_file()]
    names = {p.name for p in tracked if "__pycache__" not in p.parts}
    assert names == {"__init__.py", "__main__.py", "run.py", "source.json", "record.json"}


def test_the_record_is_of_the_pinned_build():
    """A change to `worker/ccx/` or to the Dockerfile's solver lines is a new pinned build: run
    its decks (`make ccx-tests`), say in the pull request which decks changed and why, and write
    the record again (`python -m ccx_tests check DIR ... --write`)."""
    kept = tier.record()
    assert kept["build"]["inputs"] == tier.build_inputs(), (
        "the pinned solver build changed since verification/ccx_tests/record.json was written: "
        "run `make ccx-tests` on it and write the record again (ADR-282)"
    )
    assert kept["archive"] == tier.source()["archive"]["sha256"]
    assert kept["environment"] == {
        "OMP_NUM_THREADS": "1",
        "CCX_NPROC_EQUATION_SOLVER": "1",
        "OPENBLAS_CORETYPE": tier.BLAS_CORE,
    }
    assert kept["build"]["ccx"].endswith(tier.source()["calculix"])
    assert set(kept["build"]["libraries"]) == set(tier.LIBRARIES)
    assert kept["recorded"]["runs"] >= 3, "steadiness is judged on three runs or more"


def test_every_deck_of_both_passes_is_recorded_and_every_odd_one_names_its_cause():
    kept = tier.record()
    causes = kept["causes"]
    assert list(kept["passes"]) == list(tier.PASSES)
    used = set()
    for name, ran in kept["passes"].items():
        decks = ran["decks"]
        assert ran["held"] == tier.HELD[name]
        assert len(decks) == tier.source()["decks"], name
        assert not set(decks) & set(tier.source()["left_out"])
        counts = {"agrees": 0, "differs": 0, "not held": 0}
        for deck, entry in decks.items():
            where = f"{name} {deck}"
            if entry.get("held") is False:
                counts["not held"] += 1
                assert entry["seen"] and "outcome" not in entry and "dat" not in entry, where
                assert entry["cause"] in causes, f"{where} is not held and names no cause"
                used.add(entry["cause"])
                continue
            counts[entry["outcome"]] += 1
            assert "held" not in entry, where
            if name == tier.SPOOLES:
                assert entry["dat"] is None or SHA.match(entry["dat"]), where
                assert entry["frd"] is None or SHA.match(entry["frd"]), where
            else:
                assert "dat" not in entry and "frd" not in entry, where
            if entry["outcome"] == "agrees":
                assert "cause" not in entry and "findings" not in entry, where
            else:
                assert entry["findings"], where
                assert entry["cause"] in causes, f"{where} differs and names no cause"
                used.add(entry["cause"])
        assert ran["counts"] == counts, name
    assert used == set(causes), "a cause no deck names"
    for key, text in causes.items():
        assert re.fullmatch(r"[a-z0-9-]+", key) and len(text) >= 60, key


def test_the_spooles_pass_is_held_bit_for_bit_on_all_but_a_few_decks():
    """What this tier holds (ADR-282): if most of the spooles pass were not held, a bit-level
    hold would hold nothing."""
    counts = tier.record()["passes"][tier.SPOOLES]["counts"]
    assert counts["not held"] <= 10 and counts["agrees"] >= 550, counts


def test_the_record_reads_one_deck_to_a_line_as_the_script_writes_it():
    text = tier.RECORD.read_text(encoding="utf-8")
    assert tier.dump_record(json.loads(text)) == text


# ---- the pinned build's inputs -----------------------------------------------------------------


def copy_build(tmp_path: Path) -> Path:
    for name in (*tier.BUILD_FILES, tier.DOCKERFILE):
        (tmp_path / name).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / name).write_bytes((ROOT / name).read_bytes())
    return tmp_path


def test_the_solver_lines_of_the_dockerfile_are_the_base_the_ccx_stage_and_its_libraries():
    lines = tier.dockerfile_solver_lines((ROOT / tier.DOCKERFILE).read_text(encoding="utf-8"))
    assert lines[0].startswith("ARG BASE=") and "@sha256:" in lines[0]
    assert "FROM ${BASE} AS ccx" in lines
    assert any("/src/ccx/build.sh" in line for line in lines)
    assert any(line.startswith("COPY --from=ccx /opt/ccx/bin/ccx ") for line in lines)
    assert any("libopenblas0-pthread" in line for line in lines)
    assert not any(line.startswith("#") for line in lines)
    assert not any("libreoffice" in line or "uv sync" in line for line in lines)


def test_a_comment_is_not_a_new_build_and_a_changed_solver_line_or_patch_is(tmp_path):
    root = copy_build(tmp_path)
    before = tier.build_inputs(root)
    docker = root / tier.DOCKERFILE
    docker.write_text(docker.read_text().replace("# CalculiX", "# The solver, CalculiX"))
    assert tier.build_inputs(root) == before
    docker.write_text(docker.read_text().replace("libopenblas0-pthread", "libopenblas0-openmp"))
    assert tier.build_inputs(root) != before
    root = copy_build(tmp_path / "again")
    (root / "worker/ccx/pastix4calculix.patch").write_text("changed\n")
    assert tier.build_inputs(root) != before


# ---- compare's checks --------------------------------------------------------------------------


def write(folder: Path, name: str, text: str) -> None:
    (folder / name).write_text(text, encoding="utf-8")


def quiet(folder: Path, script: str, name: str) -> str:
    return ""


def test_a_deck_that_agrees_has_no_findings_and_the_frd_is_held_only_when_it_has_results(
    tmp_path,
):
    write(tmp_path, "a.dat", "1.0\n2.0\n")
    write(tmp_path, "a.dat.ref", "1.0\n2.0\n")
    write(tmp_path, "a.frd", "    1C\n 9999\n")
    asked = []

    def checker(folder: Path, script: str, name: str) -> str:
        asked.append(script)
        return ""

    assert tier.compare_outputs(tmp_path, "a", checker) == []
    assert asked == ["datcheck.pl"]
    write(tmp_path, "a.frd", "    1C\n -5  DISP\n -1 1 0.1\n -3\n 9999\n")
    found = tier.compare_outputs(tmp_path, "a", checker)
    assert [(f.file, f.kind) for f in found] == [("a.frd", "no reference")]
    write(tmp_path, "a.frd.ref", "    1C\n -5  DISP\n -1 1 0.1\n -3\n 9999\n")
    assert tier.compare_outputs(tmp_path, "a", checker) == []
    assert asked[-2:] == ["datcheck.pl", "frdcheck.pl"]


def test_compare_stops_at_a_missing_file_a_length_or_a_nan_in_its_order(tmp_path):
    assert [f.kind for f in tier.compare_outputs(tmp_path, "b", quiet)] == ["missing"]
    write(tmp_path, "b.dat", "1.0\n")
    assert [f.kind for f in tier.compare_outputs(tmp_path, "b", quiet)] == ["no reference"]
    write(tmp_path, "b.dat.ref", "1.0\n2.0\n")
    found = tier.compare_outputs(tmp_path, "b", quiet)
    assert [f.kind for f in found] == ["length"]
    assert found[0].describe() == "b.dat: 1 lines, the reference 2"
    write(tmp_path, "b.dat", "NaN\n2.0\n")
    write(tmp_path, "b.frd.ref", "anything\n")
    assert [f.kind for f in tier.compare_outputs(tmp_path, "b", quiet)] == ["NaN"]
    write(tmp_path, "b.dat", "1.0\n2.0\n")
    assert [(f.file, f.kind) for f in tier.compare_outputs(tmp_path, "b", quiet)] == [
        ("b.frd", "missing")
    ]


def test_a_checker_report_is_read_as_the_deviation_it_names():
    (found,) = tier.parse_checker("beam.dat", DATCHECK_REPORT)
    assert (found.kind, found.line, found.reference, found.value, found.percent) == (
        "deviation",
        12,
        1.0,
        1.1,
        5.0,
    )
    assert found.describe() == "beam.dat: line 12, 1.1 for 1, 5 % of the block's largest value"
    assert tier.parse_checker("beam.dat", "  \n") == []
    (odd,) = tier.parse_checker("beam.frd", "Use of uninitialized value at line 3.\n")
    assert odd.kind == "checker" and "uninitialized" in odd.describe()


def test_a_deviation_found_in_the_dat_does_not_stop_the_frd_check(tmp_path):
    for name in ("c.dat", "c.dat.ref", "c.frd", "c.frd.ref"):
        write(tmp_path, name, "1.0\n")

    def checker(folder: Path, script: str, name: str) -> str:
        return DATCHECK_REPORT

    found = tier.compare_outputs(tmp_path, "c", checker)
    assert [(f.file, f.kind) for f in found] == [("c.dat", "deviation"), ("c.frd", "deviation")]


def test_an_output_digest_leaves_out_the_frd_header_lines_and_nothing_else(tmp_path):
    write(tmp_path, "d.frd", "    1UDATE 16.december.2026\n    1UTIME 07:00\n -1 1 0.1\n")
    first = tier.output_digest(tmp_path / "d.frd")
    write(tmp_path, "d.frd", "    1UDATE 17.december.2026\n    1UTIME 09:30\n -1 1 0.1\n")
    assert tier.output_digest(tmp_path / "d.frd") == first
    write(tmp_path, "d.frd", "    1UDATE 17.december.2026\n    1UTIME 09:30\n -1 1 0.2\n")
    assert tier.output_digest(tmp_path / "d.frd") != first
    write(tmp_path, "d.dat", "    1UDATE x\n")
    assert tier.output_digest(tmp_path / "d.dat") == tier.sha256(b"    1UDATE x\n")
    assert tier.output_digest(tmp_path / "none.dat") is None


def test_the_decks_run_in_compares_order_without_those_it_leaves_out(tmp_path):
    for name in ("b", "B", "a.rfn", "circ10p.rfn", "a", "_x"):
        write(tmp_path, f"{name}.inp", "")
    write(tmp_path, "a.dat.ref", "")
    assert tier.deck_names(tmp_path) == ["B", "_x", "a", "a.rfn", "b"]


# ---- SPOOLES named ---------------------------------------------------------------------------


def test_spooles_is_named_on_each_step_that_names_no_solver_or_one_calculix_does_not_know():
    named = tier.spooles_named
    assert named("*STATIC\n") == "*STATIC,SOLVER=SPOOLES\n"
    assert named("*Static,DIRECT\r\n") == "*Static,SOLVER=SPOOLES,DIRECT\r\n"
    assert named("*HEAT TRANSFER,STEADY STATE\n") == "*HEAT TRANSFER,SOLVER=SPOOLES,STEADY STATE\n"
    assert named("*HEATTRANSFER\n") == "*HEATTRANSFER,SOLVER=SPOOLES\n"
    assert named("*FREQUENCY,SOLVER=ARPACK,STORAGE=YES\n") == (
        "*FREQUENCY,SOLVER=SPOOLES,STORAGE=YES\n"
    )
    assert named("*STEADY STATE DYNAMICS\n") == "*STEADY STATE DYNAMICS,SOLVER=SPOOLES\n"
    # a line continued on the next stays continued
    assert named("*FREQUENCY,\n10\n") == "*FREQUENCY,SOLVER=SPOOLES,\n10\n"


def test_a_solver_calculix_knows_and_every_other_line_are_kept():
    named = tier.spooles_named
    for line in (
        "*STATIC,SOLVER=ITERATIVE CHOLESKY\n",
        "*MODAL DYNAMIC,SOLVER=ITERATIVE SCALING\n",
        "*BUCKLE,SOLVER=MATRIXSTORAGE\n",
        "*static, solver = pastix\n",
        "*COMPLEX FREQUENCY,CORIOLIS\n",
        "*STATIC PRINT\n",
        "** *STATIC\n",
        "*NODE\n1,0,0,0\n",
        "*SENSITIVITY\n",
    ):
        assert named(line) == line, line


def test_the_spooles_pass_gets_its_own_copy_of_the_decks(tmp_path):
    decks = tmp_path / tier.DECKS
    decks.mkdir()
    (decks / tier.MARK).write_text("x\n")
    write(decks, "a.inp", "*STEP\n*STATIC\n*END STEP\n")
    write(decks, "a.dat.ref", "1.0\n")
    shipped = tier.prepare_pass(tmp_path, tier.SHIPPED)
    spooles = tier.prepare_pass(tmp_path, tier.SPOOLES)
    assert (shipped / "a.inp").read_text() == "*STEP\n*STATIC\n*END STEP\n"
    assert (spooles / "a.inp").read_text() == "*STEP\n*STATIC,SOLVER=SPOOLES\n*END STEP\n"
    assert (decks / "a.inp").read_text() == "*STEP\n*STATIC\n*END STEP\n"
    assert (spooles / "a.dat.ref").read_text() == "1.0\n"


# ---- a run held to the record, and the record written again ------------------------------------


def results(shipped: dict, spooles: dict | None = None, whole: bool = True) -> dict:
    return {
        "archive": tier.source()["archive"]["sha256"],
        "whole": whole,
        "finished_at": "2026-12-16T09:00:00+00:00",
        "seconds": 600.0,
        "environment": {"OMP_NUM_THREADS": "1"},
        "build": {"ccx": "This is Version 2.21", "ccx_sha256": "0" * 64, "libraries": {}},
        "machine": {"cpu": "a processor", "processors": 4},
        "passes": {
            tier.SHIPPED: {"decks": shipped},
            tier.SPOOLES: {"decks": shipped if spooles is None else spooles},
        },
    }


def deck(
    outcome: str = "agrees", dat: str | None = "1" * 64, frd: str | None = None, exit: int = 0
) -> dict:
    findings = [] if outcome == "agrees" else [{"file": "x.dat", "kind": "missing"}]
    return {
        "exit": exit,
        "outcome": outcome,
        "findings": findings,
        "dat": dat,
        "frd": frd,
        "seconds": 0.1,
    }


def recorded(shipped: dict, spooles: dict) -> dict:
    return {"passes": {tier.SHIPPED: {"decks": shipped}, tier.SPOOLES: {"decks": spooles}}}


def test_the_spooles_pass_is_held_bit_for_bit_and_a_whole_run_to_every_recorded_deck():
    kept = recorded(
        {},
        {
            "same": {"outcome": "agrees", "dat": "1" * 64, "frd": None},
            "moved": {"outcome": "agrees", "dat": "1" * 64, "frd": "2" * 64},
            "gone": {"outcome": "agrees", "dat": "1" * 64, "frd": None},
            "loose": {"held": False, "seen": {"agrees": 2, "crashed (signal 6)": 1}},
        },
    )
    spooles = {
        "same": deck(),
        "moved": deck(frd="3" * 64),
        "new": deck("differs"),
        "loose": deck(dat="9" * 64, exit=-6),
    }
    changes = {c.deck: c for c in tier.held(results({}, spooles), kept)}
    assert set(changes) == {"moved", "gone", "new"}
    assert changes["moved"].what == "changed" and changes["moved"].run_pass == tier.SPOOLES
    assert changes["moved"].detail == ".frd; recorded agrees, now agrees"
    assert changes["gone"].what == "not run" and changes["new"].what == "not in the record"
    narrowed = results({}, {"same": deck(), "moved": deck(frd="2" * 64)}, whole=False)
    assert tier.held(narrowed, kept) == []


def test_the_shipped_pass_is_held_to_the_outcome_of_compare_and_never_to_a_crash():
    kept = recorded(
        {
            "noisy": {"outcome": "agrees"},
            "worse": {"outcome": "agrees"},
            "better": {"outcome": "differs", "findings": ["x"], "cause": "c"},
            "crash": {"outcome": "differs", "findings": ["x"], "cause": "c"},
        },
        {},
    )
    shipped = {
        "noisy": deck(dat="7" * 64),
        "worse": deck("differs"),
        "better": deck(),
        "crash": deck("differs", dat=None, exit=-11),
    }
    changes = {c.deck: c for c in tier.held(results(shipped, {}, whole=False), kept)}
    assert set(changes) == {"worse", "better", "crash"}
    assert changes["worse"].detail == "recorded agrees, now differs: x.dat: not written"
    assert changes["crash"].detail.startswith("recorded differs, now crashed (signal 11)")


def test_the_record_written_from_several_runs_marks_what_did_not_repeat_and_keeps_causes():
    kept = {
        "causes": {"restart": "x" * 60, "gone": "y" * 60, "heap": "z" * 60},
        "passes": {
            tier.SHIPPED: {"decks": {"r": {"cause": "restart"}, "h": {"cause": "heap"}}},
            tier.SPOOLES: {"decks": {"r": {"cause": "restart"}, "g": {"cause": "gone"}}},
        },
    }
    one = results(
        {"r": deck("differs"), "h": deck(), "g": deck(), "n": deck()},
        {"r": deck("differs", dat=None), "h": deck(), "g": deck(), "n": deck("differs")},
    )
    two = results(
        {"r": deck("differs"), "h": deck(exit=-6), "g": deck(dat="5" * 64), "n": deck()},
        {
            "r": deck("differs", dat=None),
            "h": deck(dat="6" * 64),
            "g": deck(),
            "n": deck("differs"),
        },
    )
    document = tier.written_record([one, two], kept)
    shipped, spooles = (document["passes"][name]["decks"] for name in tier.PASSES)
    assert shipped["r"] == {
        "outcome": "differs",
        "findings": ["x.dat: not written"],
        "cause": "restart",
    }
    assert shipped["h"] == {
        "held": False,
        "seen": {"agrees": 1, "crashed (signal 6)": 1},
        "cause": "heap",
    }
    assert shipped["g"] == {"outcome": "agrees"}, "the shipped pass is not held to its bits"
    assert spooles["h"] == {"held": False, "seen": {"agrees": 2}, "cause": None}
    assert spooles["g"] == {"outcome": "agrees", "dat": "1" * 64, "frd": None}
    assert spooles["n"]["cause"] is None and spooles["r"]["dat"] is None
    assert document["causes"] == {"heap": "z" * 60, "restart": "x" * 60}
    assert document["passes"][tier.SPOOLES]["counts"] == {"agrees": 1, "differs": 2, "not held": 1}
    assert document["recorded"]["runs"] == 2
    assert document["build"]["inputs"] == tier.build_inputs()
    text = tier.dump_record(document)
    assert json.loads(text) == document
    deck_lines = [line for line in text.splitlines() if line.startswith("    ")]
    assert [line.split('"')[1] for line in deck_lines] == ["g", "h", "n", "r"] * 2


def test_the_record_is_written_only_from_whole_runs(tmp_path):
    (tmp_path / tier.RESULTS).write_text(json.dumps(results({"a": deck()}, whole=False)))
    with pytest.raises(tier.CheckFailed, match="whole runs"):
        tier.check([tmp_path], write=True)
    assert (tmp_path / tier.REPORT).is_file()


def test_a_run_of_other_decks_than_the_pinned_archive_is_refused(tmp_path):
    other = results({"a": deck()}) | {"archive": "0" * 64}
    (tmp_path / tier.RESULTS).write_text(json.dumps(other))
    with pytest.raises(tier.CheckFailed, match="not from the archive"):
        tier.check([tmp_path], write=False)


# ---- the archive -------------------------------------------------------------------------------


def archive(members: list[tarfile.TarInfo], contents: dict[str, bytes]) -> bytes:
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode="w:bz2") as tar:
        for member in members:
            data = contents.get(member.name)
            if data is not None:
                member.size = len(data)
            tar.addfile(member, io.BytesIO(data) if data is not None else None)
    return stream.getvalue()


def member(name: str, kind: bytes = tarfile.REGTYPE) -> tarfile.TarInfo:
    info = tarfile.TarInfo(name)
    info.type = kind
    if kind == tarfile.SYMTYPE:
        info.linkname = "/etc/passwd"
    return info


def test_the_archive_is_unpacked_flat_from_its_test_folder_and_nothing_else_is_taken(tmp_path):
    top = "./CalculiX/ccx_2.21/test/"
    data = archive(
        [member("./", tarfile.DIRTYPE), member(top, tarfile.DIRTYPE), member(f"{top}a.inp")],
        {f"{top}a.inp": b"*NODE\n"},
    )
    assert tier.unpack(data, top, tmp_path) == 1
    assert (tmp_path / "a.inp").read_bytes() == b"*NODE\n"
    for bad in (member(f"{top}link.inp", tarfile.SYMTYPE), member(f"{top}sub/a.inp")):
        (tmp_path / "out").mkdir(exist_ok=True)
        with pytest.raises(tier.CheckFailed, match="unexpected member"):
            tier.unpack(archive([bad], {bad.name: b"x"}), top, tmp_path / "out")


def test_an_archive_that_is_not_the_one_listed_is_refused():
    listed = tier.source()["archive"]
    with pytest.raises(tier.CheckFailed, match="source.json says"):
        tier.checked_archive(b"not the archive", listed)


def test_a_decks_folder_this_script_did_not_write_is_never_removed(tmp_path):
    (tmp_path / tier.DECKS).mkdir()
    (tmp_path / tier.DECKS / "mine.txt").write_text("keep")
    with pytest.raises(tier.CheckFailed, match="not removed"):
        tier.fetch(tmp_path, archive_file=tmp_path / "no archive")
    assert (tmp_path / tier.DECKS / "mine.txt").read_text() == "keep"
