# SPDX-License-Identifier: AGPL-3.0-or-later
"""The two-body bonded assembly (M19.6c), written as a STEP file in millimetres, y up.

    cd worker && uv run python ../packages/spec/samples/bonded-assembly/geometry.py OUT.step

An original design for this example: a steel base plate 120 mm square (x and z from -60 to
60) and 15 mm thick (y from 0 to 15) with an aluminium post 30 mm square (x and z from -15 to
15) standing on its middle, from y = 15 to 115 mm. Two bodies touching over the post's foot
(a bond).
"""

import sys
from pathlib import Path

import gmsh

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from stepfile import Part, write  # noqa: E402

PLATE, PLATE_T, POST, POST_H = 120.0, 15.0, 30.0, 100.0


def build() -> list[Part]:
    occ = gmsh.model.occ
    plate = occ.addBox(-PLATE / 2, 0, -PLATE / 2, PLATE, PLATE_T, PLATE)
    post = occ.addBox(-POST / 2, PLATE_T, -POST / 2, POST, POST_H, POST)
    return [("Base plate", [(3, plate)]), ("Post", [(3, post)])]


if __name__ == "__main__":
    write(sys.argv[1], build, "Post on plate")
