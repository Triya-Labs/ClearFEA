# SPDX-License-Identifier: AGPL-3.0-or-later
"""The stepped shaft (M19.6c), written as a STEP file in millimetres.

    cd worker && uv run python ../packages/spec/samples/stepped-shaft/geometry.py OUT.step

An original design for this example: a shaft along x, 40 mm in diameter from x = 0 to
100 mm and 24 mm in diameter from there to its end at x = 220 mm, with a 3 mm fillet at the
step. One body.
"""

import sys
from pathlib import Path

import gmsh

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from stepfile import Part, write  # noqa: E402

BIG_R, SMALL_R, STEP_X, END_X, FILLET = 20.0, 12.0, 100.0, 220.0, 3.0


def build() -> list[Part]:
    occ = gmsh.model.occ
    big = occ.addCylinder(0, 0, 0, STEP_X, 0, 0, BIG_R)
    small = occ.addCylinder(STEP_X, 0, 0, END_X - STEP_X, 0, 0, SMALL_R)
    body, _ = occ.fuse([(3, big)], [(3, small)])
    occ.synchronize()
    eps = 1e-3
    r = SMALL_R + eps
    step = gmsh.model.getEntitiesInBoundingBox(STEP_X - eps, -r, -r, STEP_X + eps, r, r, 1)
    if len(step) != 1:
        raise RuntimeError(f"expected one edge at the foot of the step, found {step}")
    body = occ.fillet([body[0][1]], [step[0][1]], [FILLET])
    return [("Stepped shaft", body)]


if __name__ == "__main__":
    write(sys.argv[1], build, "Stepped shaft")
