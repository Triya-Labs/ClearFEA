# SPDX-License-Identifier: AGPL-3.0-or-later
"""V-55 geometry: a square cantilever along x, written as a STEP file in mm.

    uv run --directory worker python \
        ../verification/cases/V-55-load-case-combinations/geometry.py OUT.step

200 mm long (x from 0 to 200), 20 mm by 20 mm (y and z from 0 to 20).
"""

import sys

import gmsh

LENGTH, SIDE = 200.0, 20.0


def main(path: str) -> None:
    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        # OpenCASCADE keeps an earlier import's unit for later writes; say it every time.
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        gmsh.model.occ.addBox(0, 0, 0, LENGTH, SIDE, SIDE)
        gmsh.model.occ.synchronize()
        gmsh.write(path)
    finally:
        gmsh.finalize()


if __name__ == "__main__":
    main(sys.argv[1])
