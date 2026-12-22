# SPDX-License-Identifier: AGPL-3.0-or-later
"""V-58 geometry: a round bar along x, written as a STEP file in millimetres.

    cd worker
    uv run python ../verification/cases/V-58-round-cantilever-frequencies/geometry.py OUT.step

500 mm long from x = 0 and 20 mm in diameter, its axis on the x axis.
"""

import sys

import gmsh

LENGTH, RADIUS = 500.0, 10.0


def main(path: str) -> None:
    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        # OpenCASCADE keeps an earlier import's unit for later writes; say it every time.
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        gmsh.model.occ.addCylinder(0, 0, 0, LENGTH, 0, 0, RADIUS)
        gmsh.model.occ.synchronize()
        gmsh.write(path)
    finally:
        gmsh.finalize()


if __name__ == "__main__":
    main(sys.argv[1])
