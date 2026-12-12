# SPDX-License-Identifier: AGPL-3.0-or-later
"""V-31 geometry: a square bar cut across at its middle into two touching bodies, in
millimetres.

    uv run --directory worker python ../verification/cases/V-31-bonded-bar/geometry.py OUT.step

100 mm long (x from 0 to 100), 20 mm by 20 mm (y and z from 0 to 20), as two parts of an
assembly: a first half from x = 0 to 50 mm and a second half from 50 to 100 mm. They touch over
the 20 mm by 20 mm face at x = 50 mm and are not fused, so each has its own face there: one
bond. Each half is a straight extrusion, which a one-to-one sweep can mesh with hexahedra
(SPEC 4.10), as the method per body has let it since M20.8a.
"""

import sys

import gmsh

LENGTH, SIDE = 100.0, 20.0


def main(path: str) -> None:
    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        # OpenCASCADE keeps an earlier import's unit for later writes; say it every time.
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        occ = gmsh.model.occ
        occ.addBox(0, 0, 0, LENGTH / 2, SIDE, SIDE)
        occ.addBox(LENGTH / 2, 0, 0, LENGTH / 2, SIDE, SIDE)
        occ.synchronize()
        gmsh.write(path)
    finally:
        gmsh.finalize()


if __name__ == "__main__":
    main(sys.argv[1])
