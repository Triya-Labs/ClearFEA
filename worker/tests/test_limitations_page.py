# SPDX-License-Identifier: AGPL-3.0-or-later
"""The figures of the known limitations page (`docs/LIMITATIONS.md`, SPEC 19.4, 18.6; M24.5,
ADR-370) held to the one place each comes from: a constant of the worker or of the shared
package, the estimator's fit (`packages/spec/estimator.json`), a setting's default as the
migrations leave it, or a pinned version. A refit of the estimator, a new default or a moved limit
fails here until the page's row is written again, in the same pull request."""

import json
import re
import sqlite3
from pathlib import Path

from clearfea_worker.geometry.bonds import DEFAULT_TOLERANCE, SMALL_MODEL_FRACTION, TOLERANCE_LIMIT
from clearfea_worker.meshing.mesher import MAX_ELEMENTS
from clearfea_worker.prep import quality
from clearfea_worker.prep.volumes import VOLUME_LIMIT
from clearfea_worker.results.summary import POINT_DIFFERENCE_LIMIT, SPREAD_LIMIT

ROOT = Path(__file__).resolve().parents[2]
PAGE = (ROOT / "docs" / "LIMITATIONS.md").read_text()
ESTIMATOR = json.loads((ROOT / "packages" / "spec" / "estimator.json").read_text())


def _ts_number(path: str, name: str) -> float:
    """A numeric constant of a TypeScript source, written as a number or a product of numbers."""
    source = (ROOT / path).read_text()
    found = re.search(rf"export const {name} = ([0-9_.\s*]+);", source)
    assert found is not None, f"{name} is no longer a constant of {path}"
    value = 1.0
    for factor in found.group(1).split("*"):
        value *= float(factor.strip().replace("_", ""))
    return value


def _number(value: float) -> str:
    """A figure as the page writes it: thousands with commas, no trailing zeros."""
    if value == int(value):
        return f"{int(value):,}"
    return f"{value:g}"


def _percent(share: float) -> str:
    return f"{_number(round(share * 100, 6))} %"


def _settings() -> dict[str, int]:
    """Every row of `settings` as a new database has it after all the migrations."""
    db = sqlite3.connect(":memory:")
    db.execute("PRAGMA foreign_keys = OFF")
    for migration in sorted((ROOT / "apps" / "api" / "migrations").glob("*.sql")):
        db.executescript(migration.read_text())
    return {name: value for name, value in db.execute("SELECT name, value FROM settings")}


def _on_page(text: str) -> None:
    assert text in PAGE, f"docs/LIMITATIONS.md no longer says: {text}"


def test_the_quality_gate_s_limits() -> None:
    q = quality
    _on_page(f"Jacobian determinant in the element) below {_number(q.JACOBIAN_FAIL)}")
    _on_page(f"Jacobian ratio below {_number(q.JACOBIAN_WARN)};")
    _on_page(f"aspect ratio (longest over shortest edge) above {_number(q.ASPECT_WARN)};")
    tet = [_number(angle) for angle in q.TET_ANGLES]
    hexa = [_number(angle) for angle in q.HEX_ANGLES]
    _on_page(
        f"smallest corner angle below {tet[0]}° for a tetrahedron or {hexa[0]}° for a "
        f"hexahedron; largest corner angle above {tet[1]}° for a tetrahedron or {hexa[1]}° "
        "for a hexahedron"
    )
    _on_page(f"tetrahedron shape factor below {q.SHAPE_FACTOR_WARN:.4f}")
    _on_page(f"skewness above {_number(q.SKEWNESS_WARN)}")
    volume = _percent(VOLUME_LIMIT)
    _on_page(f"differs from the volume of its geometry by more than {volume} is refused")


def test_the_shares_that_require_an_acknowledgement() -> None:
    prerun = "packages/spec/src/prerun.ts"
    total = _percent(_ts_number(prerun, "WARNED_SHARE_ACKNOWLEDGED"))
    body = _percent(_ts_number(prerun, "WARNED_BODY_SHARE_ACKNOWLEDGED"))
    _on_page(f"more than {total} of all elements, or more than {body} of the elements of one body")


def test_the_stress_warning_s_limits() -> None:
    # The browser's copy of the two limits is the worker's.
    fields = "apps/web/src/viewer/resultFields.ts"
    assert _ts_number(fields, "POINT_DIFFERENCE_LIMIT") == POINT_DIFFERENCE_LIMIT
    assert _ts_number(fields, "SPREAD_LIMIT") == SPREAD_LIMIT
    _on_page(
        "A run warns when the two maxima differ by more than "
        f"{_percent(POINT_DIFFERENCE_LIMIT)} **and** the unaveraged stresses of the individual "
        "elements at the nodes round the peak differ from the averaged stress there by more "
        f"than {_percent(SPREAD_LIMIT)}"
    )


def test_the_bond_tolerance() -> None:
    tolerance = _number(DEFAULT_TOLERANCE * 1000)
    small = _number(DEFAULT_TOLERANCE / SMALL_MODEL_FRACTION * 1000)
    _on_page(
        f"({tolerance} mm, or {_percent(SMALL_MODEL_FRACTION)} of the model's diagonal on a "
        f"model under {small} mm across"
    )
    _on_page(f"a tolerance of {_percent(TOLERANCE_LIMIT)} of the model's diagonal or more")


def test_the_element_limits() -> None:
    def limits(analysis: str, order: str) -> dict[str, int]:
        models = ESTIMATOR["analyses"][analysis]
        return {solver: model["maxElements"][order] for solver, model in models.items()}

    static = limits("linear_static", "order2")
    modal = limits("modal", "order2")
    _on_page(f"would exceed {MAX_ELEMENTS:,} elements")
    _on_page(f"| PaStiX (the default) | {static['pastix']:,} | Not offered |")
    _on_page(f"| SPOOLES | {static['spooles']:,} | {modal['spooles']:,} |")
    cholesky = static["iterative_cholesky"]
    assert static["iterative_scaling"] == cholesky, "the iterative solvers share one row"
    assert set(modal) == {"spooles"}, "the page says only SPOOLES solves a modal analysis"
    _on_page(f"| Iterative Cholesky and iterative scaling | {cholesky:,} | Not offered |")
    order1 = limits("linear_static", "order1")
    others = {limit for solver, limit in order1.items() if solver != "pastix"}
    assert len(others) == 1, "the page gives one 4-node limit for every solver but PaStiX"
    _on_page(f"up to {order1['pastix']:,} with PaStiX and {others.pop():,} with the other solvers")
    max_modes = _ts_number("packages/spec/src/estimator.ts", "MAX_MODES")
    _on_page(f"Modal, up to {_number(max_modes)} modes")
    _on_page(f"within a machine of {round(ESTIMATOR['limitMemoryBytes'] / 2**30)} GB")


def test_the_default_time_limits_and_storage() -> None:
    settings = _settings()

    def duration(name: str) -> str:
        seconds = settings[name]
        return f"{seconds:,} s ({_number(seconds / 60)} min)"

    _on_page(f"| Import of a STEP file | {duration('import_max_seconds')} |")
    _on_page(f"| Preparation step | {duration('prepare_max_seconds')} |")
    _on_page(f"| Mesh | {duration('mesh_max_seconds')} |")
    _on_page(f"| Report | {duration('report_max_seconds')} |")

    def stop(name: str) -> float:
        return _ts_number("packages/spec/src/stopLimit.ts", name)

    # The lanes (M23.2a, ADR-368): migration 0069's defaults.
    quick_admit = settings["lane_quick_admit_seconds"]
    quick_stop = settings["lane_quick_stop_seconds"]
    standard_admit = settings["lane_standard_admit_seconds"]
    standard_stop = settings["lane_standard_stop_seconds"]
    _on_page(
        f"| Solve | {_number(stop('DEFAULT_STOP_MULTIPLIER'))} times the estimated solve time, "
        f"at least {_number(stop('MIN_STOP_SECONDS'))} s, and no later than the stop time of "
        f"the run's lane: {quick_stop} s in the quick lane (a run estimated at up to "
        f"{quick_admit} s) and {standard_stop} s in the standard lane (up to {standard_admit} s); "
        f"a run estimated at more than {standard_admit} s, or needing more memory than the "
        "largest Standard slot holds, is refused before it is queued, with the limit and what "
        "to change; a run stopped at its lane's stop time with its estimate inside the lane "
        "counts no solver time; the multiplier is chosen in the "
        f"Solver panel, from {_number(stop('MIN_STOP_MULTIPLIER'))} to "
        f"{_number(stop('MAX_STOP_MULTIPLIER'))} |"
    )
    # The 12-hour ceiling is above every lane's stop time a new installation has.
    assert max(quick_stop, standard_stop) < stop("MAX_STOP_SECONDS")
    _on_page(f"at or over {_number(settings['storage_free_bytes'] / 2**30)} GiB")
    _on_page(f"removed {settings['raw_output_retention_days']} days after its run ends")


def test_the_pinned_versions() -> None:
    build = (ROOT / "worker" / "ccx" / "build.sh").read_text()
    ccx = re.search(r"^CCX_SOURCE_VERSION=([0-9.]+)-", build, re.M)
    assert ccx is not None
    lock = (ROOT / "worker" / "uv.lock").read_text()

    def locked(name: str) -> str:
        found = re.search(rf'^name = "{name}"\nversion = "([^"]+)"', lock, re.M)
        assert found is not None, name
        return found.group(1)

    kernel = ".".join(locked("cadquery-ocp-novtk").split(".")[:3])
    _on_page(f"CalculiX {ccx.group(1)}, Gmsh {locked('gmsh')} and OpenCASCADE {kernel}")
