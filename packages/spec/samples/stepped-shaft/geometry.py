# SPDX-License-Identifier: AGPL-3.0-or-later
"""The stepped shaft (M19.6c; three bodies since M20.8b, ADR-289), written as a STEP file in
millimetres.

    cd worker && uv run python ../packages/spec/samples/stepped-shaft/geometry.py OUT.step

An original design for this example: a shaft along x, 40 mm in diameter from x = 0 to
100 mm and 24 mm in diameter from there to its end at x = 220 mm, with a 3 mm fillet at the
step. It is cut across at x = 90 and 115 mm into three bodies, bonded where they meet: the two
plain lengths are cylinders, which the mesh sweeps with hexahedra, and the short piece between
them holds the step and its fillet, which no sweep can follow and which keeps tetrahedra.
"""

import sys
from pathlib import Path

import gmsh

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from stepfile import Part, write  # noqa: E402

BIG_R, SMALL_R, STEP_X, END_X, FILLET = 20.0, 12.0, 100.0, 220.0, 3.0
#: Where the shaft is cut across: the step's piece runs from the first to the second.
CUTS = (90.0, 115.0)
NAMES = ("Large end", "Shoulder", "Small end")


def shaft() -> list[tuple[int, int]]:
    """The whole filleted shaft as one solid."""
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
    return occ.fillet([body[0][1]], [step[0][1]], [FILLET])


def build() -> list[Part]:
    occ = gmsh.model.occ
    parts: list[Part] = []
    for name, (lo, hi) in zip(NAMES, ((0.0, CUTS[0]), CUTS, (CUTS[1], END_X)), strict=True):
        slab = occ.addBox(lo, -2 * BIG_R, -2 * BIG_R, hi - lo, 4 * BIG_R, 4 * BIG_R)
        piece, _ = occ.intersect(shaft(), [(3, slab)])
        occ.synchronize()
        parts.append((name, piece))
    return parts


if __name__ == "__main__":
    write(sys.argv[1], build, "Stepped shaft")
