# SPDX-License-Identifier: AGPL-3.0-or-later
"""M23.3d: the largest body of each real part of several bodies the host benchmark solved (ADR-387).

A row of the host's ``parts.json`` has the mesh's counts but not each body's, which the memory
estimate reads. This script makes the same meshes again through the platform, solving nothing, and
writes each one's largest body to ``bodies.json`` beside this script, for ``fit.py`` and
``check.py``; it stops on a mesh whose nodes and elements are not the host row's. An example that has changed
since the host's run is meshed as it is today, so its rows are made again from the commit before
the change; the bodies and mesh settings the run had are in its ``setups.json`` (M22.24, ADR-405).

Script only, not part of the worker package or its tests. It needs an API with a worker, as ``make
dev`` runs them::

    cd verification && uv run --project ../worker --locked \\
        python ../worker/benchmarks/solver/bodies.py --api http://127.0.0.1:8787
"""

import argparse
import json
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parents[2] / "verification")]

import fit  # noqa: E402
from harness import __main__ as harness  # noqa: E402
from harness import benchmark, cases, examples  # noqa: E402
from harness.client import ApiError, Client  # noqa: E402


class Meshed(cases.CaseError):
    """Raised in place of a case's run, with its mesh."""

    def __init__(self, mesh: dict[str, Any]) -> None:
        super().__init__("meshed")
        self.mesh = mesh


def meshed(api: Client, case: cases.Case, finer: bool, work: Path) -> dict[str, Any]:
    """The case's mesh as the platform gives it, on its coarse tier or the benchmark's finer sizes;
    ``run_case`` as it is, stopped where it would start the run."""
    built = cases.build_spec

    def stop(_api: Client, _simulation: str, mesh: dict[str, Any], *_: Any) -> dict[str, Any]:
        raise Meshed(mesh)

    harness.start_run = stop
    harness.build_spec = (lambda *a: benchmark.finer(built(*a))) if finer else built
    try:
        harness.run_case(api, case, "coarse", work, 900.0)
    except Meshed as found:
        return found.mesh
    raise SystemExit(f"{case.id} started no run")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--api", required=True, help="API base URL")
    args = parser.parse_args()
    parts = fit.read_parts()
    assert parts is not None
    wanted = [
        row
        for row in parts["runs"]
        if row["status"] == "ok"
        and row["solver"] == "pastix"
        and row["order"] == 2
        and fit.part_spec(row) is not None
        and len(fit.part_spec(row).get("bodies") or []) > 1
        and fit.tetrahedral_only(row)
    ]
    of_example = {definition.id: definition.case for definition in examples.read_manifest()}
    folders = [p for root in (harness.CASES, harness.ACCEPTANCE) for p in sorted(root.iterdir())]
    api = Client(args.api)
    api.sign_in(harness.LOGIN, harness.PASSWORD)
    rows = []
    with tempfile.TemporaryDirectory() as folder:
        for row in wanted:
            if row["kind"] == "example":
                case = of_example[row["part"]]
            else:
                [path] = [p for p in folders if p.name.startswith(f"{row['part']}-")]
                case = harness.load_case(path)
            try:
                mesh = meshed(api, case, row["source"] == "finer", Path(folder))
            except (ApiError, cases.CaseError, subprocess.CalledProcessError) as error:
                raise SystemExit(f"{row['source']} {row['part']}: {error}") from error
            if (mesh["nodeCount"], mesh["elementCount"]) != (row["nodes"], row["elements"]):
                raise SystemExit(
                    f"{row['source']} {row['part']}: {mesh['nodeCount']} nodes and "
                    f"{mesh['elementCount']} elements where the host had {row['nodes']} and "
                    f"{row['elements']}"
                )
            bodies = mesh["quality"]["bodies"]
            largest = max(bodies, key=lambda body: body["nodes"])
            rows.append(
                {
                    "source": row["source"],
                    "part": row["part"],
                    "nodes": row["nodes"],
                    "elements": row["elements"],
                    "bodies": len(bodies),
                    "largestBody": {"nodes": largest["nodes"], "elements": largest["elements"]},
                }
            )
            print(json.dumps(rows[-1]), flush=True)
    description = (
        "The largest body of each of the host benchmark's real parts of several bodies, from the "
        "same meshes made again (M23.3d, ADR-387). How they are made: bodies.py."
    )
    text = json.dumps({"description": description, "runs": rows}, indent=1)
    fit.BODIES.write_text(text + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
