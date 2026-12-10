# SPDX-License-Identifier: AGPL-3.0-or-later
"""The rotating disc (M19.6c): a quarter of the upper half of a disc with a bore, written as a
STEP file in millimetres.

    cd worker && uv run python ../packages/spec/samples/rotating-disc/geometry.py OUT.step

An original design for this example: a disc of outside radius 100 mm with a 20 mm radius
bore, 10 mm thick, spinning about z. The model keeps the quadrant x >= 0, y >= 0 and the half
z from 0 (the disc's mid-plane) to 5 mm: its cut faces x = 0 and y = 0 and its mid-plane are
symmetry planes. One body.
"""

import math
import sys
from pathlib import Path

import gmsh

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from stepfile import Part, write  # noqa: E402

BORE, OUTSIDE, HALF = 20.0, 100.0, 5.0


def build() -> list[Part]:
    occ = gmsh.model.occ
    quarter = math.pi / 2
    outer = occ.addCylinder(0, 0, 0, 0, 0, HALF, OUTSIDE, angle=quarter)
    inner = occ.addCylinder(0, 0, 0, 0, 0, HALF, BORE, angle=quarter)
    body, _ = occ.cut([(3, outer)], [(3, inner)])
    return [("Disc", body)]


if __name__ == "__main__":
    write(sys.argv[1], build, "Rotating disc")
