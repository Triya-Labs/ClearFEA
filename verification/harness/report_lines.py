# SPDX-License-Identifier: AGPL-3.0-or-later
"""The linearisation tables of a stored run's report, made with no page open (M22.27, ADR-409).

A report prints the classification lines its request carries (ReportRequest), which the web app
works out on the run when a person asks for one (M21.1, ADR-286). The examples loader has no
browser, so it runs the web app's own functions in Node instead (apps/web/scripts/report-lines.ts)
on the run's files, and sends what they give: the numbers of the Linearize card, by the same code.
A line's graph is drawn on a browser's canvas and is not made here.
"""

import json
import os
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any

from .client import Client

WEB = Path(__file__).resolve().parents[2] / "apps" / "web"
#: The first Node that runs TypeScript's sources as they are (--experimental-strip-types).
NODE = (22, 6)
#: Longest the lines of one run may take; those of 160,000 nodes take a few seconds.
TIMEOUT_S = 300


class LinesError(Exception):
    """The lines could not be worked out; the message says why."""


def node() -> str | None:
    """The Node on the PATH that can run the script, or None where there is none of `NODE` or
    later."""
    program = shutil.which("node")
    if program is None:
        return None
    said = subprocess.run([program, "--version"], capture_output=True, text=True, check=False)
    version = re.match(r"v(\d+)\.(\d+)", said.stdout.strip())
    if version is None or (int(version[1]), int(version[2])) < NODE:
        return None
    return program


def _fetch(api: Client, run_id: str, work: Path) -> None:
    """Writes the files report-lines.ts reads into `work`, under the names it gives them."""
    answer = api.json("GET", f"/api/runs/{run_id}")
    run = answer["run"]
    simulation = api.json("GET", f"/api/simulations/{run['simulationId']}")
    # The names of the bodies are the model's the mesh was made from: a preparation, or, for a
    # mesh from before preparations, the geometry as imported.
    base = f"/api/geometries/{run['spec']['geometryId']}"
    preparation = api.json("GET", f"/api/meshes/{run['meshId']}")["mesh"].get("preparationId")
    model = base if preparation is None else f"{base}/preparations/{preparation}"
    files = {"run.json": answer, "simulation.json": simulation}
    files["topology.json"] = api.json("GET", f"{model}/topology")
    for name, content in files.items():
        (work / name).write_text(json.dumps(content))
    if run["spec"]["analysis"] == "modal":
        return
    (work / "mesh.bin").write_bytes(api.bytes(f"/api/runs/{run_id}/mesh"))
    (work / "surface.bin").write_bytes(api.bytes(f"/api/runs/{run_id}/surface"))
    stress = f"/api/runs/{run_id}/nodes?field=stress"
    sets = [s["set"] for s in (run.get("result") or {}).get("resultSets") or []]
    if not sets:
        (work / "stress.bin").write_bytes(api.bytes(stress))
    for k in sets:
        (work / f"stress-{k}.bin").write_bytes(api.bytes(f"{stress}&set={k}"))


def lines_request(api: Client, run_id: str, work: Path, program: str) -> dict[str, Any]:
    """The ReportRequest of a succeeded run whose simulation has classification lines, worked out
    by `program`, the Node of `node()`, in the folder `work`. Raises LinesError, or the API's own
    error where it does not give a file of the run."""
    work.mkdir(parents=True, exist_ok=True)
    _fetch(api, run_id, work)
    command = [
        program,
        "--import",
        "./bench/ts-paths.mjs",
        "--experimental-strip-types",
        "scripts/report-lines.ts",
        str(work.resolve()),
    ]
    # The script asks nothing of the server, so it is given none of the loader's secrets.
    env = {k: v for k, v in os.environ.items() if k in ("PATH", "HOME", "TMPDIR", "LANG")}
    try:
        made = subprocess.run(
            command, cwd=WEB, env=env, capture_output=True, text=True, timeout=TIMEOUT_S
        )
    except subprocess.TimeoutExpired:
        raise LinesError(f"reading the lines took longer than {TIMEOUT_S} s") from None
    if made.returncode != 0:
        said = [line for line in made.stderr.splitlines() if "Error" in line]
        raise LinesError(said[0] if said else f"Node ended with {made.returncode}")
    request = json.loads(made.stdout)
    assert isinstance(request, dict)
    return request
