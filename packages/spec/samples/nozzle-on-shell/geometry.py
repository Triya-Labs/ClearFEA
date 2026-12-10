# SPDX-License-Identifier: AGPL-3.0-or-later
"""The nozzle on a cylindrical shell (M19.6c), written as a STEP file in millimetres.

    cd worker && uv run python ../packages/spec/samples/nozzle-on-shell/geometry.py OUT.step

An original design for this example: a shell of inside radius 100 mm and wall 10 mm along x
from x = -200 mm (the held end) to x = +200 mm (the end that carries the head's pressure
thrust), and a nozzle of inside radius 30 mm and wall 6 mm standing on top of it at x = 0, its
axis along y and its end at y = 200 mm. One welded body: the nozzle's bore opens into the
shell's.
"""

import sys
from pathlib import Path

import gmsh

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from stepfile import Part, write  # noqa: E402

SHELL_RI, SHELL_RO, X_HELD, X_FREE = 100.0, 110.0, -200.0, 200.0
NOZZLE_RI, NOZZLE_RO, NOZZLE_TOP = 30.0, 36.0, 200.0


def build() -> list[Part]:
    occ = gmsh.model.occ
    length = X_FREE - X_HELD
    shell = occ.addCylinder(X_HELD, 0, 0, length, 0, 0, SHELL_RO)
    nozzle = occ.addCylinder(0, 0, 0, 0, NOZZLE_TOP, 0, NOZZLE_RO)
    outside, _ = occ.fuse([(3, shell)], [(3, nozzle)])
    shell_bore = occ.addCylinder(X_HELD, 0, 0, length, 0, 0, SHELL_RI)
    nozzle_bore = occ.addCylinder(0, 0, 0, 0, NOZZLE_TOP, 0, NOZZLE_RI)
    body, _ = occ.cut(outside, [(3, shell_bore), (3, nozzle_bore)])
    return [("Shell with nozzle", body)]


if __name__ == "__main__":
    write(sys.argv[1], build, "Nozzle on shell")
