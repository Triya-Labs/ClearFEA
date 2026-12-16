# SPDX-License-Identifier: AGPL-3.0-or-later
"""V-40 geometry: NAFEMS LE1, a quarter of an elliptic membrane with an elliptic hole, half its
thickness, written as a STEP file in millimetres.

    uv run --directory worker python ../verification/cases/V-40-elliptic-membrane/geometry.py OUT.step

The membrane lies between the ellipses (x/2000)² + (y/1000)² = 1 (the hole) and
(x/3250)² + (y/2750)² = 1 (the outside), in the quarter x ≥ 0, y ≥ 0. It is 100 mm thick; the
model is its upper half, from the mid-plane z = 0 to z = 50 mm, held on the mid-plane by symmetry.
The plan is the plan of V-23 (NAFEMS LE10).
"""

import sys

import gmsh

HOLE = (2000.0, 1000.0)
OUTSIDE = (3250.0, 2750.0)
HALF = 50.0  # half the thickness


def main(path: str) -> None:
    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        # OpenCASCADE keeps an earlier import's unit for later writes; say it every time.
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        occ = gmsh.model.occ
        outside = occ.addDisk(0, 0, 0, *OUTSIDE)
        hole = occ.addDisk(0, 0, 0, *HOLE)
        ring, _ = occ.cut([(2, outside)], [(2, hole)])
        quarter = occ.addRectangle(0, 0, 0, OUTSIDE[0] + 10, OUTSIDE[1] + 10)
        piece, _ = occ.intersect(ring, [(2, quarter)])
        occ.extrude(piece, 0, 0, HALF)
        occ.synchronize()
        gmsh.write(path)
    finally:
        gmsh.finalize()


if __name__ == "__main__":
    main(sys.argv[1])
