# SPDX-License-Identifier: AGPL-3.0-or-later
"""The flanged pipe (M19.6c): a quarter of a flanged pipe section between the half-planes
x = 0 and y = 0, written as a STEP file in millimetres.

    cd worker && uv run python ../packages/spec/samples/flanged-pipe/geometry.py OUT.step

An original design for this example: a pipe of bore radius 50 mm and outside radius 70 mm
along z from z = 0, the mid-length plane of a 400 mm spool that the model halves, to its end
at z = 200 mm, with an integral flange of outside radius 120 mm from z = 170 mm to the end.
Away from the flange the wall is a long thick cylinder, whose through-wall temperatures and
thermal stresses have closed forms.
"""

import math
import sys
from pathlib import Path

import gmsh

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from stepfile import Part, write  # noqa: E402

BORE_R, PIPE_R, FLANGE_R = 50.0, 70.0, 120.0
LENGTH, FLANGE_Z = 200.0, 170.0


def tube(r_out: float, z0: float, z1: float) -> list[tuple[int, int]]:
    occ = gmsh.model.occ
    quarter = math.pi / 2
    outer = occ.addCylinder(0, 0, z0, 0, 0, z1 - z0, r_out, angle=quarter)
    inner = occ.addCylinder(0, 0, z0, 0, 0, z1 - z0, BORE_R, angle=quarter)
    out, _ = gmsh.model.occ.cut([(3, outer)], [(3, inner)])
    return out


def build() -> list[Part]:
    body, _ = gmsh.model.occ.fuse(tube(PIPE_R, 0, LENGTH), tube(FLANGE_R, FLANGE_Z, LENGTH))
    return [("Flanged pipe", body)]


if __name__ == "__main__":
    write(sys.argv[1], build, "Flanged pipe")
