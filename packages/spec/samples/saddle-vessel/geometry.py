# SPDX-License-Identifier: AGPL-3.0-or-later
"""The saddle-supported vessel (M19.6c): a quarter of a horizontal vessel on its saddles,
between the symmetry planes x = 0 and z = 0, written as a STEP file in millimetres, y up.

    cd worker && uv run python ../packages/spec/samples/saddle-vessel/geometry.py OUT.step

An original design for this example: a vessel of inside radius 200 mm and wall 8 mm along x,
its inside 800 mm long between two flat heads 16 mm thick; the model keeps x from 0 (the
mid-length plane) to the outside of one head at x = 416 mm, and z >= 0. It rests on a saddle
60 mm wide (x from 240 to 300 mm) that holds the shell's underside over 120 degrees and
stands on its base at y = -260 mm. The saddle's upright corners are rounded to 20 mm, and an
8 mm fillet all round joins it to the shell, so that the stress at the saddle's horn has a
finite peak. One body.
"""

import math
import sys
from pathlib import Path

import gmsh

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from stepfile import Part, write  # noqa: E402

RI, RO, HALF_LENGTH, HEAD_T = 200.0, 208.0, 400.0, 16.0
SADDLE_X0, SADDLE_X1, SADDLE_BASE, WRAP = 240.0, 300.0, -260.0, 120.0
CORNER, FILLET = 20.0, 8.0


EPS = 1e-3


def edges() -> list[tuple[int, tuple[float, ...]]]:
    """Every edge of the model with its bounding box."""
    return [(tag, gmsh.model.getBoundingBox(1, tag)) for _, tag in gmsh.model.getEntities(1)]


def on_shell(edge: int) -> bool:
    """Whether the edge lies on the shell's outside, at the radius RO round the x axis."""
    (first,), (last,) = gmsh.model.getParametrizationBounds(1, edge)
    points = [gmsh.model.getValue(1, edge, [first + f * (last - first)]) for f in (0.1, 0.5, 0.9)]
    return all(abs(math.hypot(y, z) - RO) < EPS for _, y, z in points)


def build() -> list[Part]:
    occ = gmsh.model.occ
    half = math.pi
    # Cylinders along x, turned so that the half kept is z >= 0.
    outer = occ.addCylinder(0, 0, 0, HALF_LENGTH + HEAD_T, 0, 0, RO, angle=half)
    inner = occ.addCylinder(0, 0, 0, HALF_LENGTH, 0, 0, RI, angle=half)
    for tag in (outer, inner):
        occ.rotate([(3, tag)], 0, 0, 0, 1, 0, 0, -math.pi / 2)
    vessel, _ = occ.cut([(3, outer)], [(3, inner)])
    edge = math.radians(WRAP / 2)
    width = RO * math.sin(edge)
    top = -RO * math.cos(edge)
    block = occ.addBox(SADDLE_X0, SADDLE_BASE, 0, SADDLE_X1 - SADDLE_X0, top - SADDLE_BASE, width)
    occ.synchronize()
    uprights = [
        tag
        for tag, box in edges()
        if box[2] > width - EPS and box[4] - box[1] > top - SADDLE_BASE - EPS
    ]
    if len(uprights) != 2:
        raise RuntimeError(f"expected the saddle's two upright corners, found {uprights}")
    rounded = occ.fillet([block], uprights, [CORNER])
    # Cut inside the shell's wall, so that the two solids overlap and fuse to one.
    seat = occ.addCylinder(SADDLE_X0 - 1, 0, 0, SADDLE_X1 - SADDLE_X0 + 2, 0, 0, (RI + RO) / 2)
    saddle, _ = occ.cut(rounded, [(3, seat)])
    body, _ = occ.fuse(vessel, saddle)
    occ.synchronize()
    joint = [
        tag
        for tag, box in edges()
        if box[0] > SADDLE_X0 - EPS and box[3] < SADDLE_X1 + EPS and on_shell(tag)
    ]
    if len(joint) != 5:
        raise RuntimeError(f"expected five edges round the saddle's top, found {joint}")
    body = occ.fillet([body[0][1]], joint, [FILLET])
    return [("Vessel on its saddle", body)]


if __name__ == "__main__":
    write(sys.argv[1], build, "Vessel on saddle")
