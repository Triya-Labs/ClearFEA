# SPDX-License-Identifier: AGPL-3.0-or-later
"""The cantilever (M19.6c), written as a STEP file in millimetres.

    cd worker && uv run python ../packages/spec/samples/cantilever-frequencies/geometry.py OUT.step

An original design for this example: a steel bar 300 mm long along x, 20 mm deep along y and
10 mm thick along z, held at x = 0. One body.
"""

import sys
from pathlib import Path

import gmsh

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from stepfile import Part, write  # noqa: E402

LENGTH, DEPTH, THICKNESS = 300.0, 20.0, 10.0


def build() -> list[Part]:
    bar = gmsh.model.occ.addBox(0, 0, 0, LENGTH, DEPTH, THICKNESS)
    return [("Cantilever", [(3, bar)])]


if __name__ == "__main__":
    write(sys.argv[1], build, "Cantilever")
