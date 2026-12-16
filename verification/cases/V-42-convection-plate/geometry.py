# SPDX-License-Identifier: AGPL-3.0-or-later
"""V-42 geometry: NAFEMS T4, a rectangular plate cooled by convection on two edges, written as a
STEP file in millimetres.

    uv run --directory worker python ../verification/cases/V-42-convection-plate/geometry.py OUT.step

The plate is 600 mm along x and 1000 mm along y, and 100 mm along z, whose faces are left
insulated so that the heat flows in the x-y plane only. Its face x = 600 mm is split at y = 200 mm
by an imprint, the plate staying one body: the line through point E, (600, 200) mm, is then an
edge of its own, where the case reads the temperature.
"""

import math
import sys

import gmsh

WIDTH, HEIGHT, DEPTH = 600.0, 1000.0, 100.0
E_HEIGHT = 200.0  # of point E above the held edge


def main(path: str) -> None:
    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        occ = gmsh.model.occ
        plate = occ.addBox(0, 0, 0, WIDTH, HEIGHT, DEPTH)
        # The part of the face x = WIDTH below E, drawn in the xy plane and turned onto that face.
        patch = occ.addRectangle(0, 0, 0, DEPTH, E_HEIGHT)
        occ.rotate([(2, patch)], 0, 0, 0, 0, 1, 0, -math.pi / 2)
        occ.translate([(2, patch)], WIDTH, 0, 0)
        occ.fragment([(3, plate)], [(2, patch)])
        occ.synchronize()
        gmsh.write(path)
    finally:
        gmsh.finalize()


if __name__ == "__main__":
    main(sys.argv[1])
