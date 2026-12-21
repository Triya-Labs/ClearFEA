# SPDX-License-Identifier: AGPL-3.0-or-later
"""The host benchmark's rows (M23.4b, ADR-377): every row of benchmarks/solver's steps.json,
hexsteps.json and mesh.json that a host benchmark measured names that benchmark, is the row the
run wrote, word for word, in the run's own folder beside the host it ran on, and carries its
slot class and date; the estimator's fit and its cost check leave those rows out until M23.3a
refits on them."""

import hashlib
import importlib.util
import json
from pathlib import Path

import pytest

BENCHMARKS = Path(__file__).resolve().parents[1] / "benchmarks" / "solver"
HOST = BENCHMARKS / "host"
ESTIMATOR = Path(__file__).resolve().parents[2] / "packages" / "spec" / "estimator.json"

#: Every file a host benchmark writes (M23.4a), kept in its folder as written.
RUN_FILES = (
    "steps.json",
    "hexsteps.json",
    "mesh.json",
    "threads.json",
    "parts.json",
    "benchmark.json",
    "results.md",
)

#: The runs committed, with each file's SHA-256 as the run printed it.
COMMITTED = {
    "bench-20261221T0703Z-4354": {
        "steps.json": "916848c405542a3a84f8dec5e85357e079b669efde0fe7973ea63bfe7c485aae",
        "threads.json": "87b1a977c10b7a87ac8abc7d64885add6883ca8c0e7557bb0529f110e3ccb3b9",
        "hexsteps.json": "73aaef8a959093064b6dce835dc3c2e8057ed5b4b8d5bb974ef2086f26e2320d",
        "mesh.json": "628ded5cf37b75f6f5ee2d0f8313d4794deeee6b2ab115a5b8296db0818840c9",
        "parts.json": "934660bfa5086389260c8e1e169a2afff48cf0edfee9d709db0c652c569a6bc7",
        "benchmark.json": "be3e7e90c91466357de72c8ce41a19a49e933033ab64a97931a9dbddd15e1386",
        "results.md": "70ac6c40a9ea85c9aa8ef589eaa71d8913311cc077b9f56784c0af23ac745c32",
    },
}

#: The files of this folder that hold host rows beside the container's.
JOINED = ("steps.json", "hexsteps.json", "mesh.json")


def load(name: str):  # type: ignore[no-untyped-def]
    spec = importlib.util.spec_from_file_location(name, BENCHMARKS / f"{name}.py")
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def read(path: Path) -> dict:
    return json.loads(path.read_text())


def test_each_run_s_folder_holds_its_files_as_written_and_its_host() -> None:
    folders = sorted(path.name for path in HOST.iterdir() if path.is_dir())
    assert folders == sorted(COMMITTED)
    for benchmark, hashes in COMMITTED.items():
        folder = HOST / benchmark
        for name in RUN_FILES:
            digest = hashlib.sha256((folder / name).read_bytes()).hexdigest()
            assert digest == hashes[name], f"{benchmark}/{name} is not the file the run wrote"
        host = (folder / "host.md").read_text()
        assert benchmark in host and "Slot table" in host


@pytest.mark.parametrize("name", JOINED)
def test_the_host_rows_of_a_file_are_the_run_s_rows_in_its_order(name: str) -> None:
    joined = read(BENCHMARKS / name)
    fit = load("fit")
    host = fit.host_rows(joined)
    assert host, f"{name} holds no host row"
    expected = []
    for benchmark in sorted({row["benchmark"] for row in host}):
        expected += read(HOST / benchmark / name)["runs"]
    assert host == expected
    # The container's rows come first and are untouched by the host's.
    runs = joined["runs"]
    assert runs[: len(runs) - len(host)] == fit.container_rows(joined)


@pytest.mark.parametrize("name", JOINED)
def test_every_host_row_names_its_run_its_slot_class_and_its_date(name: str) -> None:
    for row in load("fit").host_rows(read(BENCHMARKS / name)):
        assert row["benchmark"] in COMMITTED
        assert row["slotClass"] in ("solve", "light", "standard", "quick")
        assert (
            row["date"]
            == row["benchmark"][6:10]
            + "-"
            + row["benchmark"][10:12]
            + "-"
            + (row["benchmark"][12:14])
        )
        if name != "mesh.json":
            # A solve row names the threads it ran on; a mesh job has no thread count.
            assert row["threads"] >= 1


def test_the_fit_and_the_cost_check_leave_the_host_rows_out() -> None:
    fit = load("fit")
    check = load("check")
    steps = read(BENCHMARKS / "steps.json")
    hexsteps = read(BENCHMARKS / "hexsteps.json")
    sizes = read(BENCHMARKS / "sizes.json")
    current = read(ESTIMATOR)
    containers = {"runs": fit.container_rows(steps)}
    container_hexsteps = {"runs": fit.container_rows(hexsteps)}
    assert fit.table(steps, current, sizes, hexsteps) == fit.table(
        containers, current, sizes, container_hexsteps
    )
    assert check.HOST_BENCHMARK == fit.HOST_BENCHMARK
    assert len(check.rows(steps, current)) == len(containers["runs"])
