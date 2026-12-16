# SPDX-License-Identifier: AGPL-3.0-or-later
"""V-45 geometry: NAFEMS LE11, a quarter of a hollow solid of revolution about the z axis (a
cylinder, a taper and part of a sphere), written as a STEP file in millimetres.

    cd worker
    uv run python ../verification/cases/V-45-cylinder-taper-sphere/geometry.py OUT.step

The section in the plane y = 0, with r = x (dimensions of the benchmark in metres, written here
in millimetres; reference.md):

- the bottom, z = 0, from r = 1000 to r = 1400 (point A is its inner corner, r = 1000);
- outside: the sphere of radius 1400 about the origin up to z = 700 (r = sqrt(1400² - 700²)),
  a straight taper to r = 1000 at z = 1390, then the cylinder r = 1000 up to z = 1790;
- the top, z = 1790, from r = 707.1 to r = 1000;
- inside: the cylinder r = 707.1 down to where it meets the sphere of radius 1000 about the
  origin, then that sphere down to A.

The section is turned a quarter turn about the z axis, from the plane y = 0 to the plane x = 0.
"""

import math
import sys

import gmsh

INNER_SPHERE, OUTER_SPHERE = 1000.0, 1400.0
INNER_CYLINDER, OUTER_CYLINDER = 707.1, 1000.0
SPHERE_TOP, TAPER_TOP, TOP = 700.0, 1390.0, 1790.0


def main(path: str) -> None:
    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        # OpenCASCADE keeps an earlier import's unit for later writes; say it every time.
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        occ = gmsh.model.occ
        centre = occ.addPoint(0, 0, 0)
        a = occ.addPoint(INNER_SPHERE, 0, 0)
        b = occ.addPoint(OUTER_SPHERE, 0, 0)
        c = occ.addPoint(math.sqrt(OUTER_SPHERE**2 - SPHERE_TOP**2), 0, SPHERE_TOP)
        d = occ.addPoint(OUTER_CYLINDER, 0, TAPER_TOP)
        e = occ.addPoint(OUTER_CYLINDER, 0, TOP)
        f = occ.addPoint(INNER_CYLINDER, 0, TOP)
        g = occ.addPoint(INNER_CYLINDER, 0, math.sqrt(INNER_SPHERE**2 - INNER_CYLINDER**2))
        curves = [
            occ.addLine(a, b),
            occ.addCircleArc(b, centre, c),
            occ.addLine(c, d),
            occ.addLine(d, e),
            occ.addLine(e, f),
            occ.addLine(f, g),
            occ.addCircleArc(g, centre, a),
        ]
        section = occ.addPlaneSurface([occ.addCurveLoop(curves)])
        occ.revolve([(2, section)], 0, 0, 0, 0, 0, 1, math.pi / 2)
        occ.remove([(2, section)], recursive=True)
        occ.remove([(0, centre)])
        occ.synchronize()
        gmsh.write(path)
    finally:
        gmsh.finalize()


if __name__ == "__main__":
    main(sys.argv[1])
