# SPDX-License-Identifier: AGPL-3.0-or-later
"""V-32 geometry: a quarter of a thick-walled tube cut across at its middle into two touching
bodies, in millimetres.

    uv run --directory worker python ../verification/cases/V-32-bonded-tube/geometry.py OUT.step

Bore radius 50 mm, outside radius 80 mm, along z from 0 to 60 mm, the quarter between the
planes x = 0 and y = 0 where x and y are positive. Two parts of an assembly: a first half from
z = 0 to 30 mm and a second half from 30 to 60 mm, touching over the quarter ring at z = 30 mm
and not fused, so each has its own face there: one bond. Each half is a straight extrusion of a
quarter ring, which a one-to-one sweep can mesh with hexahedra (SPEC 4.10), as the method per
body has let it since M20.8a.
"""

import math
import sys

import gmsh

BORE, OUTSIDE, LENGTH = 50.0, 80.0, 60.0


def main(path: str) -> None:
    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        # OpenCASCADE keeps an earlier import's unit for later writes; say it every time.
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        occ = gmsh.model.occ
        for z in (0.0, LENGTH / 2):
            outer = occ.addCylinder(0, 0, z, 0, 0, LENGTH / 2, OUTSIDE, angle=math.pi / 2)
            inner = occ.addCylinder(0, 0, z, 0, 0, LENGTH / 2, BORE, angle=math.pi / 2)
            occ.cut([(3, outer)], [(3, inner)])
        occ.synchronize()
        gmsh.write(path)
    finally:
        gmsh.finalize()


if __name__ == "__main__":
    main(sys.argv[1])
