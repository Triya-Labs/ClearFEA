# SPDX-License-Identifier: AGPL-3.0-or-later
"""The recipes of the family of repair (M20.18b, ADR-239 item 1, family 9).

Parts made to mesh badly at a size that does not resolve them: a block with a strip face along
one side, from a hundredth of the part's size to a hundred-thousandth wide, and a block whose
top is two faces nearly in one plane, from 5 degrees off it to a thousandth of a degree. Each is
meshed as `harness.repair` meshes its parts (the import's size over 25, quadratic tetrahedra)
with repair Off and with repair Automatic, and the two meshes are judged by SPEC 4.11's
never-worse rule as that harness judges them.

Lengths are in millimetres, the file's unit.
"""

import math
from dataclasses import replace
from typing import Any

from .parts import FLAT, Built, Part, label, ladder
from .recipes import Builder, closed, extruded, face, mp, sweep

#: The block, and the pad on it that leaves the strip.
BLOCK = (100.0, 60.0, 20.0)
PAD = 5.0
#: The strip's width over the block's length: a hundredth to a hundred-thousandth.
STRIPS = ladder(1e-2, 1e-5)
#: How far each half of the top leans from the plane of the other, degrees.
LEANS = ladder(5.0, 0.001)


def strip(width: float) -> Builder:
    """A block with a pad on its top that stops ``width`` short of one side: the top face left
    beside the pad is a strip that wide and 60 mm long."""

    def build(occ: Any) -> Built:
        lx, ly, lz = BLOCK
        base = occ.addBox(0, 0, 0, lx, ly, lz)
        pad = occ.addBox(width, 0, lz, lx - width, ly, PAD)
        occ.fuse([(3, base)], [(3, pad)])
        m = mp.box(0, 0, 0, lx, ly, lz) + mp.box(width, 0, lz, lx - width, ly, PAD)
        return closed(m, 8, 18)

    return build


def nearly_flat(lean: float) -> Builder:
    """A block whose top is a low roof: two faces that meet along the middle, each ``lean``
    degrees off the plane of a flat top."""

    def build(occ: Any) -> Built:
        lx, ly, lz = BLOCK
        rise = lx / 2 * math.tan(math.radians(lean))
        corners = [(0.0, 0.0), (lx, 0.0), (lx, lz), (lx / 2, lz + rise), (0.0, lz)]
        extruded(occ, face(occ, corners), ly)
        return closed(mp.prism(mp.polygon(corners), "z", 0, ly), 7, 15)

    return build


def repaired() -> list[Part]:
    strips = [(label(w), strip(w * BLOCK[0])) for w in STRIPS]
    roofs = [(label(a), nearly_flat(a)) for a in LEANS]
    parts = [
        *sweep("repair", "strip-face", strips, tolerance=FLAT),
        *sweep("repair", "nearly-one-plane", roofs, tolerance=FLAT),
    ]
    return [replace(part, repair=True) for part in parts]
