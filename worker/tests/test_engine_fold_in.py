# SPDX-License-Identifier: AGPL-3.0-or-later
"""The engine folded in at one commit and connected to nothing (M20.1a, ADR-213; SPEC 4.9).

- Nothing in `clearfea_worker` but the adapter, `prep/`, imports or names the engine (M20.2a,
  ADR-215), and nothing in the adapter names the engine's own `.inp` writer: the deck generator
  stays the only writer of solver input (SPEC 4.9).
- `mesh0_mesher/` is the engine's package at the recorded commit, file for file, with nothing
  changed but the licence header on the first line (ADR-210 reading 5). A later fix to it changes
  the recorded digest in `tests/fixtures/mesh0-fold-in.json` in the same pull request, which
  names the fix.
- The parts of the engine left out (its web service, job manager, job store, settings and
  pricing) are not there, and nothing of the package imports them.
- The engine's dependencies are pinned exactly as it ran on them.
"""

import ast
import hashlib
import json
import re
from pathlib import Path

WORKER = Path(__file__).resolve().parents[1]
PACKAGE = WORKER / "mesh0_mesher"
OURS = WORKER / "clearfea_worker"
RECORD = json.loads((WORKER / "tests" / "fixtures" / "mesh0-fold-in.json").read_text())
HEADER = "# SPDX-License-Identifier: AGPL-3.0-or-later\n"
LEFT_OUT = ("config", "jobs", "main", "pricing", "routers", "store")


def imported_modules(path: Path, root: Path = WORKER) -> list[str]:
    """Absolute names of every module a source file imports, relative imports resolved."""
    tree = ast.parse(path.read_text(), filename=str(path))
    package = list(path.relative_to(root).parent.parts)
    names = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            names += [alias.name for alias in node.names]
        elif isinstance(node, ast.ImportFrom):
            if node.level:
                base = package[: len(package) - node.level + 1]
                module = ".".join(base + ([node.module] if node.module else []))
            else:
                module = node.module or ""
            names.append(module)
            names += [f"{module}.{alias.name}" for alias in node.names]
    return names


ADAPTER = OURS / "prep"
#: The engine's writer of CalculiX input, kept as a check in its own tests (SPEC 4.9).
INP_WRITER = "inp_writer"


def engine_mentions(root: Path) -> list[str]:
    """Each file under ``root`` (a clearfea_worker tree) outside its prep/ that imports or names
    the engine."""
    offenders = []
    adapter = root / "prep"
    for path in sorted(root.rglob("*.py")):
        if adapter in path.parents:
            continue
        rel = path.relative_to(root.parent)
        for name in imported_modules(path, root.parent):
            if name == "mesh0_mesher" or name.startswith("mesh0_mesher."):
                offenders.append(f"{rel} imports {name}")
        if "mesh0_mesher" in path.read_text():
            offenders.append(f"{rel} names mesh0_mesher (a child process or a dynamic import)")
    return sorted(set(offenders))


def test_nothing_in_clearfea_worker_but_the_adapter_imports_the_engine():
    offenders = engine_mentions(OURS)
    assert not offenders, "The engine is reached only through prep/ (M20.2a):\n" + "\n".join(
        offenders
    )


def test_the_adapter_reaches_the_engine_and_never_its_inp_writer():
    texts = {p: p.read_text() for p in sorted(ADAPTER.rglob("*.py"))}
    assert any("mesh0_mesher" in t for t in texts.values()), "the adapter calls the engine"
    named = [str(p.relative_to(WORKER)) for p, t in texts.items() if INP_WRITER in t]
    assert not named, f"The engine's .inp writer is off the run path (SPEC 4.9): {named}"


def test_the_guard_finds_the_engine_outside_the_adapter_only(tmp_path):
    root = tmp_path / "clearfea_worker"
    (root / "prep").mkdir(parents=True)
    (root / "prep" / "fine.py").write_text("from mesh0_mesher.worker import ipc\n")
    (root / "deck").mkdir()
    (root / "deck" / "probe.py").write_text('MODULE = "mesh0_mesher.worker.mesh_worker"\n')
    assert engine_mentions(root) == [
        "clearfea_worker/deck/probe.py names mesh0_mesher (a child process or a dynamic import)"
    ]


def test_the_guard_sees_an_import_of_the_engine(tmp_path):
    probe = tmp_path / "clearfea_worker" / "deck" / "probe.py"
    probe.parent.mkdir(parents=True)
    probe.write_text(
        "from mesh0_mesher.worker import ipc\nimport mesh0_mesher\nfrom .. import units\n"
    )
    names = imported_modules(probe, tmp_path)
    assert "mesh0_mesher.worker.ipc" in names and "mesh0_mesher" in names
    assert "clearfea_worker.units" in names


def test_the_package_is_the_engine_at_the_recorded_commit_with_only_the_header_and_named_fixes():
    assert re.fullmatch(r"[0-9a-f]{40}", RECORD["commit"])
    found = {
        str(p.relative_to(PACKAGE))
        for p in PACKAGE.rglob("*")
        if p.is_file() and "__pycache__" not in p.parts
    }
    assert found == set(RECORD["files"]), (
        f"not in the record: {sorted(found - set(RECORD['files']))}; "
        f"missing: {sorted(set(RECORD['files']) - found)}"
    )
    # A fix to the engine (ADR-210: frozen but for fixes) is named in the record with its task, its
    # decision record, why, and the digest of the file as fixed; the commit's digest stays.
    fixes = RECORD.get("fixes", {})
    assert set(fixes) <= set(RECORD["files"])
    for rel, fix in fixes.items():
        assert fix["task"] and fix["record"] and fix["why"], f"{rel}: the fix is not named"
        assert fix["digest"] != RECORD["files"][rel], f"{rel}: the fix changes nothing"
    changed = []
    for rel, digest in RECORD["files"].items():
        text = (PACKAGE / rel).read_bytes()
        assert text.startswith(HEADER.encode()), f"{rel} lacks the licence header on its first line"
        expected = fixes[rel]["digest"] if rel in fixes else digest
        if hashlib.sha256(text[len(HEADER) :]).hexdigest() != expected:
            changed.append(rel)
    assert not changed, f"changed since the recorded commit and its named fixes: {changed}"


def test_the_left_out_parts_are_not_there_and_nothing_imports_them():
    for name in LEFT_OUT:
        assert not (PACKAGE / f"{name}.py").exists() and not (PACKAGE / name).exists(), name
    offenders = []
    for path in sorted(PACKAGE.rglob("*.py")):
        for module in imported_modules(path):
            if any(
                module == f"mesh0_mesher.{n}" or module.startswith(f"mesh0_mesher.{n}.")
                for n in LEFT_OUT
            ):
                offenders.append(f"{path.relative_to(WORKER)} imports {module}")
            if module.split(".")[0] in ("fastapi", "uvicorn", "pydantic_settings", "httpx"):
                offenders.append(f"{path.relative_to(WORKER)} imports {module}")
    assert not offenders, "\n".join(offenders)


def test_the_engine_dependencies_are_pinned_as_it_ran():
    pyproject = (WORKER / "pyproject.toml").read_text()
    lock = (WORKER / "uv.lock").read_text()
    for name, version in (
        ("cadquery-ocp-novtk", "8.0.1.1.0"),
        ("gmsh", "4.15.2"),
        ("mmgpy", "0.18.0"),
        ("numpy", "2.5.5"),
        ("scipy", "1.18.1"),
    ):
        assert f'"{name}=={version}"' in pyproject, name
        assert re.search(
            rf'^name = "{re.escape(name)}"\nversion = "{re.escape(version)}"$', lock, re.M
        ), name
