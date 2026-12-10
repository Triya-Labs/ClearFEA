# SPDX-License-Identifier: AGPL-3.0-or-later
"""The bracket with bolt holes (M19.6c), written as a STEP file in millimetres, y up.

    cd worker && uv run python ../packages/spec/samples/bracket/geometry.py OUT.step

An original design for this example: an angle bracket 80 mm wide (z from -40 to 40) and
10 mm thick, its base along x from 0 to 120 mm on y = 0 and its upright from y = 0 to 150 mm
on x = 0, with a 6 mm fillet in the inside corner. Four bolt holes of 11 mm diameter go
through the base at x = 50 and 100 mm, z = -20 and 20 mm. One body.
"""

import sys
from pathlib import Path

import gmsh

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from stepfile import Part, write  # noqa: E402

WIDTH, T, BASE, HEIGHT, FILLET = 80.0, 10.0, 120.0, 150.0, 6.0
HOLE_R, HOLES_X, HOLES_Z = 5.5, (50.0, 100.0), (-20.0, 20.0)


def build() -> list[Part]:
    occ = gmsh.model.occ
    base = occ.addBox(0, 0, -WIDTH / 2, BASE, T, WIDTH)
    upright = occ.addBox(0, 0, -WIDTH / 2, T, HEIGHT, WIDTH)
    body, _ = occ.fuse([(3, base)], [(3, upright)])
    occ.synchronize()
    eps = 1e-3
    corner = gmsh.model.getEntitiesInBoundingBox(
        T - eps, T - eps, -WIDTH / 2 - eps, T + eps, T + eps, WIDTH / 2 + eps, 1
    )
    if len(corner) != 1:
        raise RuntimeError(f"expected one inside corner edge, found {corner}")
    body = occ.fillet([body[0][1]], [corner[0][1]], [FILLET])
    holes = [(3, occ.addCylinder(x, -1, z, 0, T + 2, 0, HOLE_R)) for x in HOLES_X for z in HOLES_Z]
    body, _ = occ.cut(body, holes)
    return [("Bracket", body)]


if __name__ == "__main__":
    write(sys.argv[1], build, "Bracket")
