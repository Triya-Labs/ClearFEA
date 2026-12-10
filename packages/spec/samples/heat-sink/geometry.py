# SPDX-License-Identifier: AGPL-3.0-or-later
"""The heat sink (M19.6c), written as a STEP file in millimetres, y up.

    cd worker && uv run python ../packages/spec/samples/heat-sink/geometry.py OUT.step

An original design for this example: a base 60 mm by 60 mm (x and z from 0 to 60) and 6 mm
thick (y from 0 to 6) with five fins 3 mm thick and 30 mm tall (y from 6 to 36) running the
base's full depth along z, their middles at x = 6, 18, 30, 42 and 54 mm. One body.
"""

import sys
from pathlib import Path

import gmsh

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from stepfile import Part, write  # noqa: E402

SIDE, BASE_T, FIN_T, FIN_H = 60.0, 6.0, 3.0, 30.0
FINS_X = (6.0, 18.0, 30.0, 42.0, 54.0)


def build() -> list[Part]:
    occ = gmsh.model.occ
    base = occ.addBox(0, 0, 0, SIDE, BASE_T, SIDE)
    fins = [(3, occ.addBox(x - FIN_T / 2, BASE_T, 0, FIN_T, FIN_H, SIDE)) for x in FINS_X]
    body, _ = occ.fuse([(3, base)], fins)
    return [("Heat sink", body)]


if __name__ == "__main__":
    write(sys.argv[1], build, "Heat sink")
