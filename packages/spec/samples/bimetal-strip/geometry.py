# SPDX-License-Identifier: AGPL-3.0-or-later
"""The bimetal strip (M19.6c), written as a STEP file in millimetres.

    cd worker && uv run python ../packages/spec/samples/bimetal-strip/geometry.py OUT.step

An original design for this example: two strips 100 mm long along x and 10 mm wide along y,
each 2 mm thick, steel from z = 0 to 2 mm and brass from z = 2 to 4 mm, held at x = 0. Two
bodies touching over the plane z = 2 mm (a bond).
"""

import sys
from pathlib import Path

import gmsh

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from stepfile import Part, write  # noqa: E402

LENGTH, WIDTH, LAYER = 100.0, 10.0, 2.0


def build() -> list[Part]:
    occ = gmsh.model.occ
    steel = occ.addBox(0, 0, 0, LENGTH, WIDTH, LAYER)
    brass = occ.addBox(0, 0, LAYER, LENGTH, WIDTH, LAYER)
    return [("Steel strip", [(3, steel)]), ("Brass strip", [(3, brass)])]


if __name__ == "__main__":
    write(sys.argv[1], build, "Bimetal strip")
