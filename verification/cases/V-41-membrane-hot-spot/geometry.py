# SPDX-License-Identifier: AGPL-3.0-or-later
"""V-41 geometry: NAFEMS T1, a quarter of a square membrane with a round hot spot at its centre,
written as a STEP file in millimetres.

    uv run --directory worker python ../verification/cases/V-41-membrane-hot-spot/geometry.py OUT.step

The membrane is 20 mm square; the model is its quarter x, y from 0 to 10 mm, on the symmetry
planes x = 0 and y = 0, and 1 mm thick along z. The hot spot, a disc of radius 1 mm about the
centre, is a body of its own (body 1): a quarter cylinder that touches the rest of the plate
(body 2) over its curved face, where the import finds a bond. Two bodies, so that each side of
the hot spot's edge has nodes of its own and the stress jump across it is kept (reference.md).
"""

import sys

import gmsh

SIDE = 10.0  # half the membrane's side
RADIUS = 1.0  # of the hot spot
THICKNESS = 1.0


def main(path: str) -> None:
    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        occ = gmsh.model.occ
        # A quarter of a cylinder: the disc cut down to the quarter x, y >= 0.
        disc = occ.addCylinder(0, 0, 0, 0, 0, THICKNESS, RADIUS)
        quarter = occ.addBox(0, 0, 0, SIDE, SIDE, THICKNESS)
        spot, _ = occ.intersect([(3, disc)], [(3, quarter)])
        # The rest of the plate: the square with the hot spot taken out, the spot kept.
        square = occ.addBox(0, 0, 0, SIDE, SIDE, THICKNESS)
        occ.cut([(3, square)], spot, removeTool=False)
        occ.synchronize()
        gmsh.write(path)
    finally:
        gmsh.finalize()


if __name__ == "__main__":
    main(sys.argv[1])
