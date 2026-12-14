# SPDX-License-Identifier: AGPL-3.0-or-later
"""The recipes of the family of bodies together (M20.18b, ADR-239 item 1, family 6).

Two blocks that touch on a whole face, on part of one, along an edge and at a point; a gap and an
overlap between them from 1 mm down to half a micron, square and at an angle; a pin in a hole
with its clearance swept; stacks of 2 to 50 blocks. The truth of each part is each body's volume
and centre, and what the import must find between the bodies: the candidate bonds of today's
detection (SPEC 7.1; M20.13a) with the area, the gap and the overlap of each, what the reading
did about touching bodies (M20.26), and the pairs the geometry check reports as crossing. A task
that changes detection changes these expectations in its own pull request.

Lengths are in millimetres, the file's unit.
"""

import math
from collections.abc import Callable
from typing import Any

import numpy as np

from .parts import CURVED, FLAT, Bond, Built, Part, Solid, Together, label, ladder
from .recipes import Builder, mp, over, sweep

#: SPEC 7.1's detection tolerance on these parts, all over 20 mm across: 0.1 mm.
TOLERANCE = 0.1
#: The lower block and the block set on it.
BASE = (100.0, 60.0, 20.0)
UPPER = (40.0, 30.0, 30.0)
#: Where the upper block stands on the lower one's top face.
AT = (20.0, 10.0)
#: The angle of the gaps and overlaps "at an angle", degrees: the upper block is turned about
#: the edge of its bottom face nearest the origin, so that the far edge is 0.014 mm further.
TILT = 0.02
#: A gap, an overlap and a clearance: 1 mm down to half a micron. No step is at the detection
#: tolerance itself, where a pair is found or not by the last bit of a number.
GAPS = ladder(1.0, 0.0005)
#: The blocks of a stack.
STACKS = [2, 3, 5, 10, 20, 50]


def solid(m: mp.MP) -> Solid:
    x, y, z = m.centroid
    return Solid(m.volume, (x, y, z))


def assembly(bodies: list[mp.MP], faces: int, edges: int, together: Together) -> Built:
    """Several bodies, each with its own faces and edges: the whole's volume and centre are
    the sum's, as the import reports them."""
    whole = mp.total(bodies)
    x, y, z = whole.centroid
    return Built(
        whole.volume,
        (x, y, z),
        len(bodies),
        faces,
        edges,
        solids=tuple(solid(m) for m in bodies),
        together=together,
    )


def _base() -> mp.MP:
    return mp.box(0, 0, 0, *BASE)


def touching(kind: str) -> Builder:
    """Two blocks that touch: on the whole of a face of both, on a part of the lower one's
    face (which the import imprints: the part touched becomes a face of its own, so the lower
    block has a face and four edges more), along an edge only, and at a corner only."""
    lx, ly, lz = BASE
    ux, uy, uz = UPPER
    places = {
        "whole-face": (0.0, 0.0, lz, lx, ly, uz),
        "part-of-a-face": (*AT, lz, ux, uy, uz),
        "edge": (lx, 0.0, lz, ux, ly, uz),
        "point": (lx, ly, lz, ux, uy, uz),
    }
    found = {
        "whole-face": Together((Bond(lx * ly),), imprint="none"),
        "part-of-a-face": Together((Bond(ux * uy),), imprint="imprinted", imprinted=(13, 28)),
        "edge": Together(),
        "point": Together(),
    }

    def build(occ: Any) -> Built:
        occ.addBox(0, 0, 0, *BASE)
        occ.addBox(*places[kind])
        return assembly([_base(), mp.box(*places[kind])], 12, 24, found[kind])

    return build


def _tilted(lift: float, turn: float) -> tuple[mp.MP, Callable[[Any, int], None]]:
    """The upper block lifted by ``lift`` and turned by ``turn`` degrees about the edge of its
    bottom face at x = AT[0], which stays where it is: its closed form, and the same done to
    the block in the open model."""
    angle = math.radians(turn)
    pivot = np.array([AT[0], AT[1], BASE[2] + lift])
    # A turn about +y by ``angle`` takes +x towards -z: a positive ``turn`` sinks the far edge.
    c, s = math.cos(angle), math.sin(angle)
    rotation = np.array([[c, 0.0, s], [0.0, 1.0, 0.0], [-s, 0.0, c]])
    block = mp.box(*AT, BASE[2] + lift, *UPPER)
    moved = block.transformed(rotation, pivot - rotation @ pivot)

    def place(occ: Any, tag: int) -> None:
        occ.rotate([(3, tag)], *pivot, 0, 1, 0, angle)

    return moved, place


def gap(size: float, tilted: bool = False) -> Builder:
    """The upper block standing ``size`` clear of the lower one, square to it or turned so that
    its far edge stands further off. Within the detection tolerance the pair is a candidate
    bond with that gap, and the import leaves the bodies as they are (imprinting would close
    the gap); beyond it nothing is found."""

    def build(occ: Any) -> Built:
        occ.addBox(0, 0, 0, *BASE)
        upper = occ.addBox(*AT, BASE[2] + size, *UPPER)
        widest = size
        block = mp.box(*AT, BASE[2] + size, *UPPER)
        if tilted:
            block, place = _tilted(size, -TILT)
            place(occ, upper)
            widest = size + UPPER[0] * math.sin(math.radians(TILT))
        within = widest <= TOLERANCE
        found = Together(
            (Bond(UPPER[0] * UPPER[1], gap=widest),) if within else (),
            imprint="left: gap" if within else "none",
        )
        return assembly([_base(), block], 12, 24, found)

    return build


def overlap(size: float, tilted: bool = False) -> Builder:
    """The upper block sunk ``size`` into the lower one, square to it or turned so that its far
    edge is sunk further. The geometry check reports the pair as crossing and the import
    leaves the bodies as they are; within the detection tolerance the pair is also a candidate
    bond with that overlap (an interference fit, SPEC 7.2)."""

    def build(occ: Any) -> Built:
        occ.addBox(0, 0, 0, *BASE)
        upper = occ.addBox(*AT, BASE[2] - size, *UPPER)
        deepest = size
        block = mp.box(*AT, BASE[2] - size, *UPPER)
        if tilted:
            block, place = _tilted(-size, TILT)
            place(occ, upper)
            deepest = size + UPPER[0] * math.sin(math.radians(TILT))
        within = deepest <= TOLERANCE
        found = Together(
            (Bond(UPPER[0] * UPPER[1], overlap=deepest),) if within else (),
            imprint="left: overlap",
            crossing=1,
        )
        return assembly([_base(), block], 12, 24, found)

    return build


def pin(clearance: float) -> Builder:
    """A block 60 x 60 x 30 with a hole of 20 mm through it and a pin in the hole, ``clearance``
    smaller on its radius. Within the detection tolerance the hole and the pin are a candidate
    bond over the pin's side, with the clearance as its gap."""

    def build(occ: Any) -> Built:
        body = occ.addBox(0, 0, 0, 60, 60, 30)
        tool = occ.addCylinder(30, 30, 0, 0, 0, 30, 10)
        occ.cut([(3, body)], [(3, tool)])
        radius = 10 - clearance
        occ.addCylinder(30, 30, 0, 0, 0, 30, radius)
        within = clearance <= TOLERANCE
        found = Together(
            (Bond(2 * math.pi * radius * 30, gap=clearance),) if within else (),
            imprint="left: gap" if within else "none",
        )
        block = mp.box(0, 0, 0, 60, 60, 30) - mp.cylinder("z", 30, 30, 10, 0, 30)
        return assembly([block, mp.cylinder("z", 30, 30, radius, 0, 30)], 10, 18, found)

    return build


def stack(count: int) -> Builder:
    """``count`` blocks 50 x 50 x 10 one on another: each pair of neighbours is a candidate
    bond over the whole of a face of both, so nothing is imprinted."""

    def build(occ: Any) -> Built:
        for k in range(count):
            occ.addBox(0, 0, 10 * k, 50, 50, 10)
        bodies = [mp.box(0, 0, 10 * k, 50, 50, 10) for k in range(count)]
        found = Together(tuple(Bond(2500.0) for _ in range(count - 1)))
        return assembly(bodies, 6 * count, 12 * count, found)

    return build


def together() -> list[Part]:
    kinds = ["whole-face", "part-of-a-face", "edge", "point"]
    stacks = [(str(n), stack(n)) for n in STACKS]
    return [
        *sweep(
            "together",
            "touching",
            [(k, touching(k)) for k in kinds],
            tolerance=FLAT,
            quick=("part-of-a-face", "edge"),
        ),
        *sweep("together", "gap", over(GAPS, gap), tolerance=FLAT),
        *sweep(
            "together",
            "gap-at-an-angle",
            [(label(g), gap(g, tilted=True)) for g in GAPS],
            tolerance=FLAT,
        ),
        *sweep("together", "overlap", over(GAPS, overlap), tolerance=FLAT),
        *sweep(
            "together",
            "overlap-at-an-angle",
            [(label(g), overlap(g, tilted=True)) for g in GAPS],
            tolerance=FLAT,
        ),
        *sweep("together", "pin-in-hole", over(GAPS, pin), tolerance=CURVED),
        *sweep("together", "stack", stacks, tolerance=FLAT, quick=("2", "50")),
    ]
