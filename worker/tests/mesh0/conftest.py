# SPDX-License-Identifier: AGPL-3.0-or-later
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tests" / "mesh0"))
os.environ.setdefault("MESH0_DATA_DIR", str(ROOT / "data-test"))


# --- Added by ClearFEA at the fold-in (ADR-213); everything above is the engine's own conftest. ---
# The engine's web service, job manager, job store, settings and pricing were not folded in (ADR-210
# reading 5), and FastAPI is not a dependency of the worker. A test that imports one of them inside
# its body is skipped with that reason rather than failing; a test file that imports one at its top
# was left out of the fold-in (docs/prep/FOLD-IN.md).
import importlib.abc  # noqa: E402

import pytest  # noqa: E402

LEFT_OUT = (
    "mesh0_mesher.main",
    "mesh0_mesher.jobs",
    "mesh0_mesher.store",
    "mesh0_mesher.config",
    "mesh0_mesher.pricing",
    "mesh0_mesher.routers",
    "fastapi",
    "httpx",
)


class _LeftOut(importlib.abc.MetaPathFinder):
    def find_spec(self, name, path=None, target=None):
        if any(name == m or name.startswith(m + ".") for m in LEFT_OUT):
            raise pytest.skip.Exception(
                f"needs {name}, which is not folded into ClearFEA (ADR-210 reading 5)",
                allow_module_level=True,
            )
        return None


sys.meta_path.insert(0, _LeftOut())

# Tests that need a part of the engine's repository that was not folded in, and that the import
# guard above cannot see (a child process that starts the web service, a file read from the
# service, the engine's web app, its pilot scripts or its requirements files). Each is skipped
# with its reason; docs/prep/README.md lists them.
SERVICE = "starts the engine's web service in a child process (not folded in, ADR-210 reading 5)"
SERVICE_FIXTURE = "its module fixture starts the engine's web service in a child process (not folded in)"
NOT_CARRIED = {
    "test_wa1_kernel.py::test_2_api_process_and_gmsh_path_never_import_ocp": SERVICE,
    "test_wb1_sweep_analyser.py::test_6_api_process_and_worker_never_import_ocp": SERVICE,
    "test_wc1_repair_foundation.py::test_1_api_process_imports_none_of_mmgpy_scipy_ocp": SERVICE,
    "test_wc1_repair_foundation.py::test_1_mmgpy_is_imported_in_one_place_and_only_in_the_child": (
        "reads the engine's requirements files; the pins are in worker/uv.lock, checked by "
        "worker/tests/test_engine_fold_in.py"
    ),
    "test_wc3_curve_guard.py::test_6_the_benchmark_rows_read_the_guard_from_the_report": (
        "imports the engine's pilot benchmark scripts (not carried; M20.1b brings the pilot)"
    ),
    "test_wc6_hex_carry.py::test_rung_words_and_report_fields_are_named": (
        "reads the engine's web app (not carried: meshing runs on the server only)"
    ),
    "test_wd5_fasteners.py::test_1_j07_through_the_service_report_tags_and_bearing_faces": SERVICE,
    "test_wd5_fasteners.py::test_5_name_rules_agree_with_the_committed_name_list": (
        "reads the engine's pilot name list (not carried; M20.1b brings the pilot)"
    ),
    "test_wd5_fasteners.py::test_6_only_the_geometry_job_asks_for_the_analysis": (
        "lists the engine's web service files among the package's, which were not folded in"
    ),
    "test_wd6_connections.py::test_6_the_preload_rule_and_the_page_show_the_same_numbers": (
        "reads the engine's web app (not carried: meshing runs on the server only)"
    ),
}
FIXTURE_ON_SERVICE = {"test_wd1_midsurface.py": "runs", "test_wd3_shell_deck.py": "runs"}


def pytest_collection_modifyitems(config, items):
    for item in items:
        name = item.nodeid.split("/")[-1]
        reason = NOT_CARRIED.get(name.split("[")[0])
        module = name.split("::")[0]
        if reason is None and FIXTURE_ON_SERVICE.get(module) in getattr(item, "fixturenames", ()):
            reason = SERVICE_FIXTURE
        if reason:
            item.add_marker(pytest.mark.skip(reason=reason))
