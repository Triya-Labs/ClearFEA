# SPDX-License-Identifier: AGPL-3.0-or-later
"""V-50 geometry: two half lugs whose half holes lie on one cylinder, written as a STEP file in
millimetres.

    uv run --directory worker python \
        ../verification/cases/V-50-bearing-load-lugs/geometry.py OUT.step

Each half lug is a bar 200 mm long along x and 20 mm deep along y, with half of a hole of radius
10 mm about the axis through (30, 20) mm along z cut out of its edge y = 20 mm. The upper one is
y from 20 to 40 mm and z from 0 to 10 mm; the lower one is y from 0 to 20 mm and z from 20 to 30
mm, so the two bodies do not touch and their half holes make one hole round the axis between
them (reference.md).
"""

import sys

import gmsh

LENGTH, DEPTH, THICKNESS = 200.0, 20.0, 10.0
AXIS, RADIUS = (30.0, 20.0), 10.0
LOWER_Z = 20.0


def main(path: str) -> None:
    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        # OpenCASCADE keeps an earlier import's unit for later writes; say it every time.
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        occ = gmsh.model.occ
        upper = occ.addBox(0, AXIS[1], 0, LENGTH, DEPTH, THICKNESS)
        lower = occ.addBox(0, AXIS[1] - DEPTH, LOWER_Z, LENGTH, DEPTH, THICKNESS)
        for body, z in ((upper, 0.0), (lower, LOWER_Z)):
            pin = occ.addCylinder(AXIS[0], AXIS[1], z - 1, 0, 0, THICKNESS + 2, RADIUS)
            occ.cut([(3, body)], [(3, pin)])
        occ.synchronize()
        gmsh.write(path)
    finally:
        gmsh.finalize()


if __name__ == "__main__":
    main(sys.argv[1])
