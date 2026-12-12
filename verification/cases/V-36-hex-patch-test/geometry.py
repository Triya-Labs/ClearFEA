# SPDX-License-Identifier: AGPL-3.0-or-later
"""V-36 geometry: a straight prism on an irregular pentagon, written as a STEP file in mm.

    uv run --directory worker python ../verification/cases/V-36-hex-patch-test/geometry.py OUT.step

The pentagon lies in the plane z = 0 with corners (0, 0), (40, 0), (50, 25), (20, 45) and
(0, 30) mm, so one side lies on x = 0 and one on y = 0; the prism runs along z to 60 mm. No two
sides are parallel and no corner is square but the one at the origin, so the quads that mesh
the pentagon, and the hexahedra swept from them, are distorted: a patch test (SPEC 19.5).
"""

import sys

import gmsh

CORNERS = ((0.0, 0.0), (40.0, 0.0), (50.0, 25.0), (20.0, 45.0), (0.0, 30.0))
LENGTH = 60.0


def main(path: str) -> None:
    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        # OpenCASCADE keeps an earlier import's unit for later writes; say it every time.
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        occ = gmsh.model.occ
        points = [occ.addPoint(x, y, 0.0) for x, y in CORNERS]
        lines = [occ.addLine(points[i], points[(i + 1) % len(points)]) for i in range(len(points))]
        face = occ.addPlaneSurface([occ.addCurveLoop(lines)])
        occ.extrude([(2, face)], 0.0, 0.0, LENGTH)
        occ.synchronize()
        gmsh.write(path)
    finally:
        gmsh.finalize()


if __name__ == "__main__":
    main(sys.argv[1])
