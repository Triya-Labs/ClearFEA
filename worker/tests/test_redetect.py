# SPDX-License-Identifier: AGPL-3.0-or-later
"""Re-detect (SPEC 7.1, M20.13a, ADR-249): the bonds of a preparation found again at a tolerance
the user asks, by a prepare job's preview that runs the whole recipe and stores nothing."""

import json
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.jobs import JobContext, JobFailure
from clearfea_worker.prep import importing, preparing
from clearfea_worker.spec.geometry_schema import Topology
from clearfea_worker.spec.prep_recipe_schema import PrepareResult

from .step_models import bond_model

MM = 1e-3


def _empty() -> dict[str, Any]:
    return {"version": 1, "steps": []}


@pytest.fixture(scope="module")
def gap_model(tmp_path_factory: pytest.TempPathFactory) -> Path:
    # Two 20 x 20 mm faces 0.5 mm apart (an 80.5 mm long pair, 85 mm across).
    return bond_model(tmp_path_factory.mktemp("gap") / "gap.step", "blocks_with_gap")


def _job(tmp_path: Path, step: Path, params: dict[str, Any]) -> dict[str, Any]:
    from clearfea_worker import jobs

    uploaded: list[str] = []

    class Files:
        workdir = tmp_path

        def download(self, name: str) -> Path:
            assert name == "model.step"
            return step

        def upload(self, name: str, path: Path) -> None:
            uploaded.append(name)

        def offers(self, name: str, direction: str = "download") -> bool:
            # No import.json: a geometry whose import imprinted nothing (this one's bodies are
            # apart), or an API from before M20.26.
            return False

    class Job:
        pass

    Job.params = params  # type: ignore[attr-defined]
    context = JobContext()
    context.files = Files()  # type: ignore[assignment]
    result = jobs.HANDLERS["prepare"](Job(), context)  # type: ignore[arg-type]
    assert uploaded == [], "Re-detect stores nothing"
    return result


def test_the_import_finds_no_bond_across_a_half_millimetre_gap(
    tmp_path: Path, gap_model: Path
) -> None:
    importing.import_geometry(gap_model, tmp_path / "out", None)
    topo = Topology.model_validate_json((tmp_path / "out" / "topology.json").read_text())
    assert topo.bond_tolerance == pytest.approx(0.1 * MM)
    assert topo.bonds == []


def test_a_re_detect_with_a_wider_tolerance_finds_the_pair(tmp_path: Path, gap_model: Path) -> None:
    """The exit of M20.13a: at 0.8 mm the two faces 0.5 mm apart are a candidate bond, with its
    gap and no overlap; the answer is a preview's and meets the schema."""
    result = _job(
        tmp_path,
        gap_model,
        {"confirmedUnit": None, "recipe": _empty(), "preview": True, "bondTolerance": 0.8 * MM},
    )
    PrepareResult.model_validate(result)
    assert None not in result.values()
    assert result["preview"] is True and "displayTriangles" not in result
    assert result["bondTolerance"] == pytest.approx(0.8 * MM)
    assert len(result["bonds"]) == 1
    bond = result["bonds"][0]
    assert bond["bodies"] == [1, 2]
    assert bond["area"] == pytest.approx(400 * MM**2, rel=1e-6)
    assert bond["gap"] == pytest.approx(0.5 * MM, rel=1e-6)
    assert bond["overlap"] == 0


def test_the_same_tolerance_finds_what_the_import_found(tmp_path: Path, gap_model: Path) -> None:
    result = _job(
        tmp_path,
        gap_model,
        {"confirmedUnit": None, "recipe": _empty(), "preview": True, "bondTolerance": 0.1 * MM},
    )
    assert result["bonds"] == []


def test_a_re_detect_keeps_the_preparation_s_tags(tmp_path: Path, gap_model: Path) -> None:
    """The faces Re-detect names are the preparation's own: a preview of the first recipe gives
    the import's topology, entity for entity."""
    importing.import_geometry(gap_model, tmp_path / "imported", None)
    made = preparing.prepare_geometry(
        gap_model, tmp_path / "found", None, _empty(), preview=True, bond_tolerance=0.8 * MM
    )
    assert made.topology_path is not None
    imported = json.loads((tmp_path / "imported" / "topology.json").read_text())
    found = json.loads(made.topology_path.read_text())
    for kind in ("bodies", "faces", "edges"):
        assert found[kind] == imported[kind], kind


def test_a_tolerance_of_a_percent_of_the_model_is_refused(tmp_path: Path, gap_model: Path) -> None:
    with pytest.raises(JobFailure) as failure:
        _job(
            tmp_path,
            gap_model,
            {"confirmedUnit": None, "recipe": _empty(), "preview": True, "bondTolerance": 1 * MM},
        )
    assert (failure.value.category, failure.value.cause) == ("user_fault", "bad_tolerance")


def test_a_detection_tolerance_is_for_a_preview_only(tmp_path: Path, gap_model: Path) -> None:
    with pytest.raises(JobFailure) as failure:
        _job(
            tmp_path,
            gap_model,
            {"confirmedUnit": None, "recipe": _empty(), "preview": False, "bondTolerance": 1e-4},
        )
    assert (failure.value.category, failure.value.cause) == ("platform_fault", "bad_params")
