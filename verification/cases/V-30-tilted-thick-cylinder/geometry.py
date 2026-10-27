# SPDX-License-Identifier: AGPL-3.0-or-later
"""V-30 geometry: V-01's thick-walled tube turned off every global axis and moved off the
origin, written as a STEP file in millimetres.

    uv run --directory worker python \
        ../verification/cases/V-30-tilted-thick-cylinder/geometry.py OUT.step

Inner radius 40 mm, outer radius 60 mm, length 300 mm along its own axis from its fixed end.
The tube is turned 30 degrees about the global z axis, then 25 degrees about the global x
axis, both through the origin, and then moved by (100, 50, 20) mm, so its axis runs from
(100, 50, 20) mm along (0, -sin 25°, cos 25°) (reference.md).
"""

import math
import sys

import gmsh

INNER, OUTER, LENGTH = 40.0, 60.0, 300.0
TURN_Z, TURN_X = 30.0, 25.0
MOVE = (100.0, 50.0, 20.0)


def main(path: str) -> None:
    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        # OpenCASCADE keeps an earlier import's unit for later writes; say it every time.
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        occ = gmsh.model.occ
        outer = occ.addCylinder(0, 0, 0, 0, 0, LENGTH, OUTER)
        inner = occ.addCylinder(0, 0, 0, 0, 0, LENGTH, INNER)
        tube, _ = occ.cut([(3, outer)], [(3, inner)])
        occ.rotate(tube, 0, 0, 0, 0, 0, 1, math.radians(TURN_Z))
        occ.rotate(tube, 0, 0, 0, 1, 0, 0, math.radians(TURN_X))
        occ.translate(tube, *MOVE)
        occ.synchronize()
        gmsh.write(path)
    finally:
        gmsh.finalize()


if __name__ == "__main__":
    main(sys.argv[1])
