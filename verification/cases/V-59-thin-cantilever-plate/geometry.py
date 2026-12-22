# SPDX-License-Identifier: AGPL-3.0-or-later
"""V-59 geometry: NAFEMS FV16, a thin square plate, as a STEP file in metres.

    cd worker
    uv run python ../verification/cases/V-59-thin-cantilever-plate/geometry.py OUT.step

10 m square along x and y, from the origin, and 0.05 m thick, z = 0 to 0.05. In metres, as the
benchmark is stated (V-43 and V-44 are in metres too).
"""

import re
import sys
from pathlib import Path

import gmsh

SIDE, THICKNESS = 10.0, 0.05

_MM_UNIT = re.compile(r"SI_UNIT\(\.MILLI\.,\.METRE\.\)")


def main(path: str) -> None:
    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        # OpenCASCADE writes millimetres; the numbers are drawn as metres and the header's unit
        # is changed to metres below.
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        gmsh.model.occ.addBox(0, 0, 0, SIDE, SIDE, THICKNESS)
        gmsh.model.occ.synchronize()
        gmsh.write(path)
    finally:
        gmsh.finalize()
    step = Path(path)
    step.write_text(in_metres(step.read_text()))


def in_metres(text: str) -> str:
    """The STEP text with its millimetre length unit replaced by the metre."""
    if len(_MM_UNIT.findall(text)) != 1:
        raise ValueError("expected exactly one millimetre length unit in the STEP file")
    return _MM_UNIT.sub("SI_UNIT($,.METRE.)", text)


if __name__ == "__main__":
    main(sys.argv[1])
