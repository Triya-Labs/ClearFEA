# SPDX-License-Identifier: AGPL-3.0-or-later
"""The tests' warm children are the worker's children (M24.31, ADR-393).

The tests fork the engine's child processes from one that has their libraries loaded
(`warm_children.py`); the worker starts each as ``python -P -m <module> <job folder>``. Here both
ways run the same jobs, through all six modules a job starts, and give the same files; and a warm
child ends, fails, is killed and reads its environment as one of the worker's does.
"""

import json
import os
import signal
import subprocess
import sys
from collections import Counter
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.prep import child, importing, meshing, preparing
from clearfea_worker.prep.sizing import Sizing
from clearfea_worker.spec.geometry_schema import Topology

from .step_models import plate_surface, two_blocks
from .warm_children import LIBRARIES, Template

MM = 1e-3
MODULES = (
    importing.GEOMETRY_WORKER,
    importing.REFERENCES,
    importing.FINISH,
    preparing.APPLY,
    meshing.ENGINE,
    meshing.FINISH,
)


@pytest.fixture
def warm(warm_children: Template | None) -> Template:
    if warm_children is None:
        pytest.skip("every child of this run starts cold")
    return warm_children


def jobs(step: Path, out: Path) -> dict[str, bytes]:
    """An import of two touching blocks (which imprints them), a split of the base and a mesh of
    the split model: every file they hand on."""
    importing.import_geometry(step, out / "import", None)
    imported = json.loads((out / "import" / "topology.json").read_text())
    base = max(imported["bodies"], key=lambda b: b["fingerprint"]["size"])
    fingerprint = base["fingerprint"]
    split = {
        "id": "split-1",
        "kind": "split",
        "body": {
            "tag": base["tag"],
            "fingerprint": {
                "centre": fingerprint["centre"],
                "size": fingerprint["size"],
                "type": "solid",
            },
        },
        "point": fingerprint["centre"],
        "normal": [1.0, 0.0, 0.0],
        "keep": "both",
    }
    preparing.prepare_geometry(
        step, out / "prepared", None, {"version": 1, "steps": [split]}, preview=False
    )
    topology = Topology.model_validate_json((out / "prepared" / "topology.json").read_bytes())
    meshing.mesh_preparation(
        out / "prepared" / "model.brep",
        topology,
        out / "mesh",
        prepared=True,
        scaling=1.0,
        size=None,
        unit="mm",
        order=2,
        sizing=Sizing(),
        on_event=lambda event: None,
    )
    names = (
        "import/topology.json",
        "import/display.bin",
        "prepared/topology.json",
        "prepared/display.bin",
        "prepared/model.brep",
        "mesh/mesh.bin",
        "mesh/display.bin",
        "mesh/quality.bin",
    )
    return {name: (out / name).read_bytes() for name in names}


def refused(sheet: Path, out: Path) -> str:
    """What an import says of a file of an open sheet: the engine's child reads no solid, and the
    references child looks for the reason in the file."""
    with pytest.raises(importing.ImportFailure) as refusal:
        importing.import_geometry(sheet, out, None)
    return f"{refusal.value.cause}: {refusal.value}"


def counted(monkeypatch: pytest.MonkeyPatch) -> Counter[str]:
    """How often each module runs from here on."""
    seen: Counter[str] = Counter()
    run: Callable[..., child.Outcome] = child.run

    def counting(module: str, *args: Any, **options: Any) -> child.Outcome:
        seen[module] += 1
        return run(module, *args, **options)

    monkeypatch.setattr(child, "run", counting)
    return seen


def test_every_module_a_job_starts_is_one_the_template_has_loaded() -> None:
    # A new child module joins MODULES here and LIBRARIES there; until then it starts cold.
    assert set(MODULES) <= set(LIBRARIES)
    started = {
        value
        for part in (importing, preparing, meshing)
        for name, value in vars(part).items()
        if name.isupper()
        and isinstance(value, str)
        and value.startswith(("clearfea_worker.", "mesh0_mesher."))
    }
    assert started == set(MODULES)


def test_warm_and_cold_children_give_the_same_files(
    warm: Template, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    step = two_blocks(tmp_path / "blocks.step")
    sheet = plate_surface(tmp_path / "sheet.step")
    before = warm.started
    seen = counted(monkeypatch)
    from_warm = jobs(step, tmp_path / "warm")
    said_warm = refused(sheet, tmp_path / "warm-sheet")
    assert set(seen) == set(MODULES)
    assert warm.started - before == sum(seen.values())
    first = dict(seen)

    started = warm.started
    monkeypatch.setattr(child, "subprocess", subprocess)
    from_cold = jobs(step, tmp_path / "cold")
    said_cold = refused(sheet, tmp_path / "cold-sheet")
    assert warm.started == started
    assert dict(seen) == {name: 2 * count for name, count in first.items()}
    assert [name for name in from_cold if from_cold[name] != from_warm[name]] == []
    assert said_warm == said_cold


# ---- a warm child is a process of its own --------------------------------------------------------

#: Stands in for a module of the engine: what the child was given, then what it is told to do.
PROBE = """
import json, os, signal, sys, time

def main(what):
    print(json.dumps({
        "arguments": sys.argv[1:], "folder": os.getcwd(), "pid": os.getpid(),
        "variable": os.environ.get("CLEARFEA_PROBE"), "safe_path": sys.flags.safe_path,
        "input": sys.stdin.read(), "tasks": len(os.listdir("/proc/self/task")),
        "gmsh": bool(sys.modules["gmsh"].isInitialized()),
    }), flush=True)
    print("a word on standard error", file=sys.stderr)
    if what == "exit":
        sys.exit(3)
    if what == "raise":
        raise ValueError("a fault of the child")
    if what == "crash":
        os.kill(os.getpid(), signal.SIGSEGV)
    if what == "sleep":
        time.sleep(60)

if __name__ == "__main__":
    main(sys.argv[1])
"""


@pytest.fixture
def probe(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Template]:
    """A template of the test's own that has loaded the engine's libraries and may run PROBE."""
    (tmp_path / "warm_probe.py").write_text(PROBE)
    monkeypatch.setenv("PYTHONPATH", str(tmp_path))
    template = Template((*LIBRARIES, "warm_probe"))
    yield template
    template.close()


def start(template: Template, what: str, folder: Path) -> tuple[Any, dict[str, Any]]:
    with (folder / "stderr").open("w", encoding="utf-8") as stderr:
        process = template.popen(
            [sys.executable, "-P", "-m", "warm_probe", what],
            stdout=subprocess.PIPE,
            stderr=stderr,
            stdin=subprocess.DEVNULL,
            text=True,
            encoding="utf-8",
            errors="replace",
            cwd=folder,
        )
    return process, json.loads(process.stdout.readline())


def test_a_warm_child_has_the_job_s_folder_environment_and_streams(
    probe: Template, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    said = []
    for value in ("first", "second"):
        monkeypatch.setenv("CLEARFEA_PROBE", value)  # the environment of its start, not of ours
        process, given = start(probe, "nothing", tmp_path)
        assert process.stdout.read() == "" and process.wait() == 0 and process.wait() == 0
        assert (tmp_path / "stderr").read_text() == "a word on standard error\n"
        assert (given["arguments"], given["input"]) == (["nothing"], "")
        assert (given["folder"], given["variable"]) == (str(tmp_path), value)
        assert given["safe_path"] is True and given["gmsh"] is False
        # Forked from a process of one thread, the only kind that is safe to fork.
        assert given["tasks"] == 1
        said.append(given["pid"])
    assert said[0] != said[1] and os.getpid() not in said


def test_a_warm_child_s_end_is_told_as_a_process_s(probe: Template, tmp_path: Path) -> None:
    ends = {}
    for what in ("exit", "raise", "crash"):
        process, _ = start(probe, what, tmp_path)
        ends[what] = process.wait()
        if what == "raise":
            assert "ValueError: a fault of the child" in (tmp_path / "stderr").read_text()
    assert ends == {"exit": 3, "raise": 1, "crash": -signal.SIGSEGV}
    # Killed, as a stopped job kills it; and one of several at once ends by itself.
    long, _ = start(probe, "sleep", tmp_path)
    short, _ = start(probe, "nothing", tmp_path)
    assert short.wait() == 0
    long.kill()
    assert long.wait() == -signal.SIGKILL
    long.kill()  # ended: nothing to kill


def test_a_template_that_cannot_start_says_why(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    (tmp_path / "warm_probe.py").write_text("raise ImportError('no such library here')")
    monkeypatch.setenv("PYTHONPATH", str(tmp_path))
    template = Template(("warm_probe",))
    with pytest.raises(RuntimeError, match="no such library here"):
        start(template, "nothing", tmp_path)
    template.close()
