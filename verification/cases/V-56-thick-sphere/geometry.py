# SPDX-License-Identifier: AGPL-3.0-or-later
"""V-56 geometry: an eighth of a thick-walled sphere, written as a STEP file in millimetres.

    uv run --directory worker python ../verification/cases/V-56-thick-sphere/geometry.py OUT.step

Inner radius 40 mm, outer radius 80 mm, centred on the origin, in the octant x, y, z >= 0: the
eighth of a ball of radius 80 mm with the eighth of a ball of radius 40 mm taken out. Its five
faces are the bore (r = 40 mm), the outside (r = 80 mm) and the three quarter rings it was cut
along, on the planes x = 0, y = 0 and z = 0.
"""

import math
import sys

import gmsh

INNER, OUTER = 40.0, 80.0


def main(path: str) -> None:
    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        # OpenCASCADE keeps an earlier import's unit for later writes; say it every time.
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        occ = gmsh.model.occ
        # From the equator (polar angle 0) to the pole, a quarter turn about z from the x axis.
        outer = occ.addSphere(0, 0, 0, OUTER, angle1=0, angle2=math.pi / 2, angle3=math.pi / 2)
        inner = occ.addSphere(0, 0, 0, INNER, angle1=0, angle2=math.pi / 2, angle3=math.pi / 2)
        occ.cut([(3, outer)], [(3, inner)])
        occ.synchronize()
        gmsh.write(path)
    finally:
        gmsh.finalize()


if __name__ == "__main__":
    main(sys.argv[1])
