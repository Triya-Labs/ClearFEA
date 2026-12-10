# SPDX-License-Identifier: AGPL-3.0-or-later
"""The lifting lug on a pad (M19.6c), written as a STEP file in millimetres, y up.

    cd worker && uv run python ../packages/spec/samples/lifting-lug/geometry.py OUT.step

An original design for this example: a pad 200 mm by 120 mm and 12 mm thick (x from -100 to
100, z from -60 to 60, y from 0 to 12) with a lug welded upright on it: a plate 80 mm wide
(x from -40 to 40) and 16 mm thick (z from -8 to 8) rising to y = 160 mm and rounded above
it to a radius of 40 mm about the centre of its 15 mm radius hole at y = 160 mm. One body.
The hole's surface is two faces, the half above its centre, which a pin pulls on, and the
half below.
"""

import math
import sys
from pathlib import Path

import gmsh

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from stepfile import Part, write  # noqa: E402

PAD_X, PAD_Z, PAD_T = 200.0, 120.0, 12.0
LUG_W, LUG_T, HOLE_Y, LUG_R, HOLE_R = 80.0, 16.0, 160.0, 40.0, 15.0


def half_rod(radius: float, upper: bool) -> int:
    """Half of a rod through the lug along z about the hole's centre: the half above it or
    below it."""
    occ = gmsh.model.occ
    rod = occ.addCylinder(0, HOLE_Y, -LUG_T, 0, 0, 2 * LUG_T, radius, angle=math.pi)
    # The half-cylinder starts on the +x side and turns towards +y: the upper half.
    if not upper:
        occ.rotate([(3, rod)], 0, HOLE_Y, 0, 0, 0, 1, math.pi)
    return rod


def build() -> list[Part]:
    occ = gmsh.model.occ
    pad = occ.addBox(-PAD_X / 2, 0, -PAD_Z / 2, PAD_X, PAD_T, PAD_Z)
    shank = occ.addBox(-LUG_W / 2, PAD_T, -LUG_T / 2, LUG_W, HOLE_Y - PAD_T, LUG_T)
    head = occ.addCylinder(0, HOLE_Y, -LUG_T / 2, 0, 0, LUG_T, LUG_R, angle=math.pi)
    body, _ = occ.fuse([(3, pad)], [(3, shank), (3, head)])
    body, _ = occ.cut(body, [(3, half_rod(HOLE_R, True)), (3, half_rod(HOLE_R, False))])
    return [("Lug on pad", body)]


if __name__ == "__main__":
    write(sys.argv[1], build, "Lifting lug")
