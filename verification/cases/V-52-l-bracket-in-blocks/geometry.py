# SPDX-License-Identifier: AGPL-3.0-or-later
"""V-52 geometry: an L-bracket with a hole through each leg, written as a STEP file in millimetres.

    cd worker
    uv run python ../verification/cases/V-52-l-bracket-in-blocks/geometry.py OUT.step

A base 100 by 50 by 10 mm along x and an upright 10 by 50 by 150 mm along z, one body, with a
hole of 5 mm radius through the base along z (x = 70, y = 25 mm) and one through the upright along
x (y = 25, z = 130 mm). Each hole runs across the direction the L would be swept in (y), so no
direction sweeps the body whole; one plane cut at the inner corner leaves two blocks, the base and
the upright, that each sweep (SPEC 4.10's Blocks).
"""

import sys

import gmsh

BASE_X, WIDTH, THICK, HEIGHT = 100.0, 50.0, 10.0, 150.0
BASE_HOLE, UPRIGHT_HOLE, RADIUS = (70.0, 25.0), (25.0, 130.0), 5.0


def main(path: str) -> None:
    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        # OpenCASCADE keeps an earlier import's unit for later writes; say it every time.
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        occ = gmsh.model.occ
        base = occ.addBox(0, 0, 0, BASE_X, WIDTH, THICK)
        upright = occ.addBox(0, 0, 0, THICK, WIDTH, HEIGHT)
        body, _ = occ.fuse([(3, base)], [(3, upright)])
        x, y = BASE_HOLE
        down = occ.addCylinder(x, y, -1, 0, 0, THICK + 2, RADIUS)
        y, z = UPRIGHT_HOLE
        across = occ.addCylinder(-1, y, z, THICK + 2, 0, 0, RADIUS)
        occ.cut(body, [(3, down), (3, across)])
        occ.synchronize()
        gmsh.write(path)
    finally:
        gmsh.finalize()


if __name__ == "__main__":
    main(sys.argv[1])
