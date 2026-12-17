# SPDX-License-Identifier: AGPL-3.0-or-later
"""The E-01 model: a 40 x 20 x 10 mm block, written as a STEP file in millimetres.

    uv run --project worker python apps/web/e2e/block.py OUT.step

x from 0 to 40, y from 0 to 20, z from 0 to 10. infra/e2e.sh writes it before each run, so no
binary or generated file is committed.

Beside it, in the same folder, the same block with a hole of 4 mm diameter through it along z at
x = 30, y = 10 (``holed-block.step``): E-16's model, whose hole the test defeatures (M20.10i).
And the block with a second block of 20 x 10 x 10 mm sunk 1 mm into its top, x from 10 to 30,
y from 5 to 15, z from 9 to 19 (``crossing-blocks.step``): E-17's model, two bodies that cross
each other deeper than the bond tolerance, which the mesh job meshes whole and the workbench warns
about, naming them (M20.9d, ADR-304).
"""

import sys
from pathlib import Path

import gmsh

#: E-16's model, written beside the block.
HOLED = "holed-block.step"
#: E-17's model, written beside the block.
CROSSING = "crossing-blocks.step"


def write(path: str, hole: bool, crossing: bool = False) -> None:
    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        # OpenCASCADE would otherwise keep the unit of an earlier import (M1.6).
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        block = gmsh.model.occ.addBox(0, 0, 0, 40, 20, 10)
        if hole:
            pin = gmsh.model.occ.addCylinder(30, 10, 0, 0, 0, 10, 2)
            gmsh.model.occ.cut([(3, block)], [(3, pin)])
        if crossing:
            # Not fused: two solids of the file, sharing the space between z = 9 and z = 10 mm.
            gmsh.model.occ.addBox(10, 5, 9, 20, 10, 10)
        gmsh.model.occ.synchronize()
        gmsh.write(path)
    finally:
        gmsh.finalize()


def main(path: str) -> None:
    write(path, hole=False)
    write(str(Path(path).with_name(HOLED)), hole=True)
    write(str(Path(path).with_name(CROSSING)), hole=False, crossing=True)


if __name__ == "__main__":
    main(sys.argv[1])
