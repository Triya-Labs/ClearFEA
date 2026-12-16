# SPDX-License-Identifier: AGPL-3.0-or-later
"""V-48 geometry: half of a thick ring, turned off every global axis and moved off the origin,
written as a STEP file in millimetres.

    uv run --directory worker python \
        ../verification/cases/V-48-cylindrical-support-ring/geometry.py OUT.step

Inner radius 40 mm, outer radius 60 mm, 100 mm long along its own axis, the half on the
positive side of its own y axis. It is turned as V-30's tube is: 30 degrees about the global z
axis, then 25 degrees about the global x axis, both through the origin, and then moved by
(100, 50, 20) mm, so its axis runs from (100, 50, 20) mm along (0, -sin 25°, cos 25°)
(reference.md).
"""

import math
import sys

import gmsh

INNER, OUTER, LENGTH = 40.0, 60.0, 100.0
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
        ring, _ = occ.cut([(3, outer)], [(3, inner)])
        keep = occ.addBox(-2 * OUTER, 0, -LENGTH, 4 * OUTER, 2 * OUTER, 3 * LENGTH)
        half, _ = occ.intersect(ring, [(3, keep)])
        occ.rotate(half, 0, 0, 0, 0, 0, 1, math.radians(TURN_Z))
        occ.rotate(half, 0, 0, 0, 1, 0, 0, math.radians(TURN_X))
        occ.translate(half, *MOVE)
        occ.synchronize()
        gmsh.write(path)
    finally:
        gmsh.finalize()


if __name__ == "__main__":
    main(sys.argv[1])
