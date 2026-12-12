# SPDX-License-Identifier: AGPL-3.0-or-later
"""The CAD file's NS_ names in topology.json (SPEC 3.1; M20.10d, ADR-231).

The engine reads a body whose part is named ``NS_<x>`` and a face the file names ``NS_<x>`` into its
report's ``cad_named_selections``; the adapter carries them into topology.json's
``namedSelections`` for the workbench to make saved selections of. A recipe's preparation lists
none: its model file is a BREP, which holds no names.
"""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast

from clearfea_worker.prep import preparing
from clearfea_worker.prep.finish import named_selections
from clearfea_worker.prep.importing import import_geometry
from clearfea_worker.spec.geometry_schema import Topology

ROOT = Path(__file__).resolve().parents[2]
NAMED_ASSEMBLY = ROOT / "verification" / "corpus" / "D" / "D06_named_assembly.step"


def topo(bodies: list[int], faces: list[int]) -> Topology:
    return cast(
        Topology,
        SimpleNamespace(
            bodies=[SimpleNamespace(tag=t) for t in bodies],
            faces=[SimpleNamespace(tag=t) for t in faces],
        ),
    )


def test_bodies_and_faces_by_dimension_with_tags_sorted() -> None:
    report: dict[str, Any] = {
        "cad_named_selections": [
            {"name": "pin", "dim": 3, "tags": [2]},
            {"name": "fixed", "dim": 2, "tags": [7, 3, 3]},
        ]
    }
    out = named_selections(report, topo([1, 2], [3, 7]))
    assert [(n.name, n.entity, n.tags) for n in out] == [
        ("pin", "bodies", [2]),
        ("fixed", "faces", [3, 7]),
    ]


def test_tags_the_model_lacks_names_left_empty_and_other_dimensions_are_left_out() -> None:
    report: dict[str, Any] = {
        "cad_named_selections": [
            {"name": "partly", "dim": 2, "tags": [3, 99]},
            {"name": "gone", "dim": 2, "tags": [99]},
            {"name": "edge", "dim": 1, "tags": [1]},
            {"name": " ", "dim": 3, "tags": [1]},
        ]
    }
    out = named_selections(report, topo([1], [3]))
    assert [(n.name, n.tags) for n in out] == [("partly", [3])]
    assert named_selections({}, topo([1], [3])) == []


def test_an_import_through_the_engine_writes_them(tmp_path: Path) -> None:
    import_geometry(NAMED_ASSEMBLY, tmp_path, None)
    document = json.loads((tmp_path / "topology.json").read_text())
    named = document["namedSelections"]
    assert named == [{"name": "fixed_support", "entity": "bodies", "tags": [3]}]
    body = next(b for b in document["bodies"] if b["tag"] == 3)
    # The part's own name keeps its prefix; the saved selection drops it.
    assert "NS_" in (body.get("name") or "")
    Topology.model_validate(document)


def test_a_recipe_s_preparation_lists_none(tmp_path: Path) -> None:
    preparing.prepare_geometry(
        NAMED_ASSEMBLY, tmp_path, None, {"version": 1, "steps": []}, preview=False
    )
    document = json.loads((tmp_path / "topology.json").read_text())
    assert document["namedSelections"] == []
