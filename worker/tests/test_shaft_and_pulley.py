# SPDX-License-Identifier: AGPL-3.0-or-later
"""The model behind the point and the axis taken from picked faces (M22.35, ADR-419).

The workbench reads them from a geometry's topology and display mesh
(``apps/web/src/viewer/faceAxis.ts``), and they go into the solver's input, so its test holds them
to values worked out by hand on a real import: ``packages/spec/fixtures/shaft-and-pulley.json``, an
import of the model drawn here. ``CLEARFEA_WRITE_FIXTURES=1`` writes the file again; without it this
test holds the file to a fresh import.

Two bodies, in millimetres:

- a shaft of radius 12 and length 80 from (25, -40, 10) along (0.6, 0, 0.8), its far end chamfered
  2 x 45 degrees, so that the end is a disc of radius 10 about (73, -40, 74);
- a pulley of outer radius 30 about the line through (200, 0, 60) along y, from y = -50 to y = -30,
  with a bore of radius 8 that has a keyway 5 wide and 2.3 deep towards z, so that the bore is no
  whole turn and the centroid of its face lies off its axis.
"""

import base64
import json
import math
import os
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.prep.importing import import_geometry

FIXTURE = (
    Path(__file__).resolve().parents[2] / "packages" / "spec" / "fixtures" / "shaft-and-pulley.json"
)

START, ALONG, LENGTH, RADIUS, CHAMFER = (25.0, -40.0, 10.0), (0.6, 0.0, 0.8), 80.0, 12.0, 2.0
CENTRE, OUTER, BORE, WIDTH = (200.0, -50.0, 60.0), 30.0, 8.0, 20.0
KEYWAY_WIDTH, KEYWAY_TOP = 5.0, 8.0 + 2.3


def write_step(path: Path) -> None:
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        gmsh.model.add("shaft-and-pulley")
        occ = gmsh.model.occ
        plain = LENGTH - CHAMFER
        shoulder = [s + plain * d for s, d in zip(START, ALONG, strict=True)]
        cylinder = occ.addCylinder(*START, *(plain * d for d in ALONG), RADIUS)
        chamfer = occ.addCone(*shoulder, *(CHAMFER * d for d in ALONG), RADIUS, RADIUS - CHAMFER)
        occ.fuse([(3, cylinder)], [(3, chamfer)])
        x, y, z = CENTRE
        disc = occ.addCylinder(x, y, z, 0, WIDTH, 0, OUTER)
        bore = occ.addCylinder(x, y, z, 0, WIDTH, 0, BORE)
        keyway = occ.addBox(x - KEYWAY_WIDTH / 2, y, z, KEYWAY_WIDTH, WIDTH, KEYWAY_TOP)
        occ.cut([(3, disc)], [(3, bore), (3, keyway)])
        occ.synchronize()
        gmsh.write(str(path))
    finally:
        gmsh.finalize()


@pytest.fixture(scope="module")
def imported(tmp_path_factory: pytest.TempPathFactory) -> dict[str, Any]:
    folder = tmp_path_factory.mktemp("shaft-and-pulley")
    step = folder / "shaft-and-pulley.step"
    write_step(step)
    import_geometry(step, folder / "out", None)
    return {
        "topology": json.loads((folder / "out" / "topology.json").read_text()),
        "display": base64.b64encode((folder / "out" / "display.bin").read_bytes()).decode(),
    }


def test_the_fixture_is_an_import_of_the_model(imported: dict[str, Any]) -> None:
    if os.environ.get("CLEARFEA_WRITE_FIXTURES") == "1":
        FIXTURE.write_text(json.dumps(imported, separators=(",", ":")) + "\n")
    kept = json.loads(FIXTURE.read_text())
    faces = kept["topology"]["faces"]
    assert [f["gmshType"] for f in faces] == [f["gmshType"] for f in imported["topology"]["faces"]]
    for now, before in zip(imported["topology"]["faces"], faces, strict=True):
        assert now["area"] == pytest.approx(before["area"], rel=1e-9)
        assert math.dist(now["centroid"], before["centroid"]) < 1e-10
    assert len(kept["display"]) == len(imported["display"])
