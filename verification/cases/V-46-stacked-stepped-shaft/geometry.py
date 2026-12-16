# SPDX-License-Identifier: AGPL-3.0-or-later
"""V-46 geometry: a stepped shaft along z with a square shoulder, written as a STEP file in
millimetres.

    cd worker
    uv run python ../verification/cases/V-46-stacked-stepped-shaft/geometry.py OUT.step

40 mm in diameter from z = 0 to z = 100 mm and 24 mm in diameter from there to z = 220 mm, one
body. Its plane caps lie at three levels along z (0, 100 and 220 mm) and every other face is a
cylinder along z, so it is a stacked sweep (SPEC 4.10).
"""

import sys

import gmsh

BIG_R, SMALL_R, STEP_Z, END_Z = 20.0, 12.0, 100.0, 220.0


def main(path: str) -> None:
    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        # OpenCASCADE keeps an earlier import's unit for later writes; say it every time.
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        occ = gmsh.model.occ
        big = occ.addCylinder(0, 0, 0, 0, 0, STEP_Z, BIG_R)
        small = occ.addCylinder(0, 0, STEP_Z, 0, 0, END_Z - STEP_Z, SMALL_R)
        occ.fuse([(3, big)], [(3, small)])
        occ.synchronize()
        gmsh.write(path)
    finally:
        gmsh.finalize()


if __name__ == "__main__":
    main(sys.argv[1])
