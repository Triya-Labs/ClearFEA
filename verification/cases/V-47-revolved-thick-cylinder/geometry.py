# SPDX-License-Identifier: AGPL-3.0-or-later
"""V-47 geometry: a thick-walled tube along z with a chamfer round the outside of its open end,
written as a STEP file in millimetres.

    cd worker
    uv run python ../verification/cases/V-47-revolved-thick-cylinder/geometry.py OUT.step

Inner radius 40 mm, outer radius 60 mm, from z = 0 to z = 400 mm, the outer edge at z = 400 mm
cut by a 5 mm chamfer at 45 degrees. The chamfer is a cone about z: neither an end face across
the axis nor a wall along it, so the tube is no longer a one-to-one sweep along z but a solid of
revolution whose section stays off the axis, a revolved sweep (SPEC 4.10).
"""

import sys

import gmsh

INNER, OUTER, LENGTH, CHAMFER = 40.0, 60.0, 400.0, 5.0


def main(path: str) -> None:
    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        # OpenCASCADE keeps an earlier import's unit for later writes; say it every time.
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        occ = gmsh.model.occ
        # The section in the xz half plane, turned a full turn about z.
        points = [
            occ.addPoint(INNER, 0, 0),
            occ.addPoint(OUTER, 0, 0),
            occ.addPoint(OUTER, 0, LENGTH - CHAMFER),
            occ.addPoint(OUTER - CHAMFER, 0, LENGTH),
            occ.addPoint(INNER, 0, LENGTH),
        ]
        lines = [occ.addLine(points[i], points[(i + 1) % len(points)]) for i in range(len(points))]
        section = occ.addPlaneSurface([occ.addCurveLoop(lines)])
        occ.revolve([(2, section)], 0, 0, 0, 0, 0, 1, 2 * 3.141592653589793)
        # A full turn leaves the section itself outside the solid, as a loose face lying on the
        # tube's seam; the file holds the solid alone.
        occ.remove([(2, section)], recursive=True)
        occ.synchronize()
        gmsh.write(path)
    finally:
        gmsh.finalize()


if __name__ == "__main__":
    main(sys.argv[1])
