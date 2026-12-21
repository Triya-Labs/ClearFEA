# SPDX-License-Identifier: AGPL-3.0-or-later
"""V-57 geometry: a block with one face divided into 24, written as a STEP file in millimetres.

    uv run --directory worker python \\
        ../verification/cases/V-57-heated-block-many-faces/geometry.py OUT.step

20 mm along x, 60 mm along y and 40 mm along z, one corner at the origin. The face x = 20 mm is
divided into 6 by 4 squares of 10 mm, each a face of its own; the other five are whole.
"""

import sys

import gmsh

THICK, STEP, ACROSS, UP = 20.0, 10.0, 6, 4


def main(path: str) -> None:
    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        # OpenCASCADE keeps an earlier import's unit for later writes; say it every time.
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        occ = gmsh.model.occ
        block = occ.addBox(0, 0, 0, THICK, ACROSS * STEP, UP * STEP)
        squares = []
        for j in range(ACROSS):
            for k in range(UP):
                y, z = j * STEP, k * STEP
                corners = [
                    occ.addPoint(THICK, y, z),
                    occ.addPoint(THICK, y + STEP, z),
                    occ.addPoint(THICK, y + STEP, z + STEP),
                    occ.addPoint(THICK, y, z + STEP),
                ]
                sides = [occ.addLine(corners[i], corners[(i + 1) % 4]) for i in range(4)]
                squares.append((2, occ.addPlaneSurface([occ.addCurveLoop(sides)])))
        occ.fragment([(3, block)], squares)
        occ.synchronize()
        bodies, faces = gmsh.model.getEntities(3), gmsh.model.getEntities(2)
        if len(bodies) != 1 or len(faces) != 5 + ACROSS * UP:
            raise RuntimeError(f"expected 1 body with 29 faces, got {len(bodies)}, {len(faces)}")
        gmsh.write(path)
    finally:
        gmsh.finalize()


if __name__ == "__main__":
    main(sys.argv[1])
