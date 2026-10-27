# SPDX-License-Identifier: AGPL-3.0-or-later
"""V-29 geometry: V-28's tilted quarter bar, written in millimetres (a copy, so each case
stands alone).

    uv run --directory worker python \
        ../verification/cases/V-29-tilted-bar-weight/geometry.py OUT.step

The bar is 200 mm long along its own x axis with a 10 mm by 10 mm section from its own y = 0
and z = 0, which are its symmetry planes. It is turned 30 degrees about the global z axis,
then 25 degrees about the global x axis, both through the origin, so its axes are the columns
of R = Rx(25) Rz(30) (reference.md) and none of its faces lies along a global plane.
"""

import math
import sys

import gmsh

LENGTH, SIDE = 200.0, 10.0
TURN_Z, TURN_X = 30.0, 25.0


def main(path: str) -> None:
    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        box = gmsh.model.occ.addBox(0, 0, 0, LENGTH, SIDE, SIDE)
        gmsh.model.occ.rotate([(3, box)], 0, 0, 0, 0, 0, 1, math.radians(TURN_Z))
        gmsh.model.occ.rotate([(3, box)], 0, 0, 0, 1, 0, 0, math.radians(TURN_X))
        gmsh.model.occ.synchronize()
        gmsh.write(path)
    finally:
        gmsh.finalize()


if __name__ == "__main__":
    main(sys.argv[1])
