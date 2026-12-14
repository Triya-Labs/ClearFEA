# SPDX-License-Identifier: AGPL-3.0-or-later
"""The recipes of the family of preparation steps (M20.18b, ADR-239 item 1, family 8).

Parts of the other families with one preparation step applied after the import (SPEC 3.3): a
split by a plane through a hole, tangent to a hole and to a fillet, past the part, and from 10 mm
down to a micron from a face; an imprint of bodies that touch, that meet along an edge and that
stand a gap apart; and a body suppressed. The truth of each part is the model the step must
make (its bodies, faces and edges by count and the volume of each body) or the step's refusal;
the run also holds the preview's counts to the counts of the model the step made, and meshes
the preparation.

A step is written as ``harness.families`` turns it into a recipe: lengths in the file's unit,
millimetres, and a body named by its place among the part's bodies (``Built.solids``), which
the run finds in the import by its volume and centre.
"""

import math
from dataclasses import replace
from typing import Any

from .parts import CURVED, FLAT, After, Built, Part, label, ladder, refused
from .recipes import Builder, closed, extruded, face, mp, sweep
from .together import BASE, UPPER, gap, pin, stack, touching

Point = tuple[float, float, float]
Step = dict[str, Any]

#: A step that cannot be applied to its geometry fails the prepare job with this cause.
STEP_FAILED = refused("prepare", "step_failed")
#: How far from the plate's end face the plane cuts it: 10 mm down to a micron.
NEAR = ladder(10.0, 0.001)


def split(body: int, point: Point, normal: Point, keep: str = "both") -> Step:
    return {"kind": "split", "body": body, "point": point, "normal": normal, "keep": keep}


def imprint(tolerance: float) -> Step:
    return {"kind": "imprint", "tolerance": tolerance}


def suppress(*bodies: int) -> Step:
    return {"kind": "suppress_body", "bodies": list(bodies)}


def then(build: Builder, after: After | None) -> Builder:
    """The part ``build`` makes, with the model its step must make."""
    return lambda occ: replace(build(occ), after=after)


# ---- the parts split -----------------------------------------------------------------------------

#: A block 100 x 100 x 50 with a hole of 20 mm through its middle.
HOLED = (100.0, 100.0, 50.0, 10.0)


def holed_block(occ: Any) -> Built:
    a, b, h, r = HOLED
    body = occ.addBox(0, 0, 0, a, b, h)
    tool = occ.addCylinder(a / 2, b / 2, 0, 0, 0, h, r)
    occ.cut([(3, body)], [(3, tool)])
    return closed(mp.box(0, 0, 0, a, b, h) - mp.cylinder("z", a / 2, b / 2, r, 0, h), 7, 15)


def _holed() -> float:
    a, b, h, r = HOLED
    return a * b * h - math.pi * r * r * h


#: An L 60 mm long in each leg and 10 mm thick, 40 mm deep, its inner corner rounded at 5 mm.
BRACKET = (60.0, 10.0, 5.0, 40.0)


def bracket(occ: Any) -> Built:
    length, t, r, depth = BRACKET
    corners = [
        (0.0, 0.0),
        (length, 0.0),
        (length, t),
        (t + r, t),
        (t, t + r),
        (t, length),
        (0.0, length),
    ]
    extruded(occ, face(occ, corners, {3: (t + r, t + r)}), depth)
    return closed(mp.prism(_bracket_section(), "z", 0, depth), 9, 21)


def _bracket_section() -> mp.Section:
    length, t, r, _ = BRACKET
    sharp = [(0.0, 0.0), (length, 0.0), (length, t), (t, t), (t, length), (0.0, length)]
    # The fillet fills the inner corner: the square of r less the quarter disc.
    return mp.polygon(sharp) + mp.spandrel(t, t, r, 1, 1)


#: A block 100 x 100 x 50 with one edge rounded at 20 mm.
ROUNDED = (100.0, 20.0)


def rounded_block(occ: Any) -> Built:
    a, f = ROUNDED
    corners = [(0.0, 0.0), (a, 0.0), (a, a - f), (a - f, a), (0.0, a)]
    extruded(occ, face(occ, corners, {2: (a - f, a - f)}), a / 2)
    section = mp.rect(0, 0, a, a) - mp.spandrel(a, a, f, -1, -1)
    return closed(mp.prism(section, "z", 0, a / 2), 7, 15)


def plate(occ: Any) -> Built:
    occ.addBox(0, 0, 0, *BASE)
    return closed(mp.box(0, 0, 0, *BASE), 6, 12)


def _splits() -> list[Part]:
    volume = _holed()
    a, b, h, r = HOLED
    x = (1.0, 0.0, 0.0)
    length, t, radius, depth = BRACKET
    leg = t * length * depth
    whole = _bracket_section().A * depth
    side, f = ROUNDED
    # The point of the rounded edge half way round it, and the plane that only touches it there.
    touch = side - f + f / math.sqrt(2)
    diagonal = (1 / math.sqrt(2), 1 / math.sqrt(2), 0.0)
    steps: list[tuple[str, Builder, Step, Any, float]] = [
        (
            # Each half keeps half of the hole; the half that holds the hole's seam has its
            # half of the hole in two faces.
            "through-a-hole",
            then(holed_block, After(2, 17, 39, (volume / 2, volume / 2))),
            split(0, (a / 2, 0, 0), x),
            None,
            CURVED,
        ),
        (
            "through-a-hole-one-side-kept",
            then(holed_block, After(1, 9, 21, (volume / 2,))),
            split(0, (a / 2, 0, 0), x, keep="positive"),
            None,
            CURVED,
        ),
        (
            # The plane touches the hole along a line: the side with the hole keeps all of it,
            # and its cut face is in two parts that meet the hole's face at no angle.
            "tangent-to-a-hole",
            then(
                holed_block, After(2, 15, 32, (volume - (a / 2 - r) * b * h, (a / 2 - r) * b * h))
            ),
            split(0, (a / 2 + r, 0, 0), x),
            None,
            CURVED,
        ),
        (
            "past-the-part",
            holed_block,
            split(0, (2 * a, 0, 0), x),
            STEP_FAILED,
            CURVED,
        ),
        (
            # The plane of the upright leg's inner face, which the rounded corner runs into at
            # no angle: the foot it cuts off ends in an edge of no thickness.
            "tangent-to-a-fillet",
            then(bracket, After(2, 14, 30, (leg, whole - leg))),
            split(0, (t, 0, 0), x),
            None,
            CURVED,
        ),
        (
            # A plane that touches the rounded edge along a line cuts nothing off.
            "touching-a-fillet",
            rounded_block,
            split(0, (touch, touch, 0), diagonal),
            STEP_FAILED,
            CURVED,
        ),
    ]
    listed = sweep(
        "steps",
        "split",
        [(name, build) for name, build, *_ in steps],
        tolerance=CURVED,
        quick=("through-a-hole", "tangent-to-a-fillet", "past-the-part"),
    )
    out = [
        replace(part, prepare=(step,), expect=expect or part.expect, tolerance=tolerance)
        for part, (_, _, step, expect, tolerance) in zip(listed, steps, strict=True)
    ]
    lx, ly, lz = BASE
    near = sweep(
        "steps",
        "split-near-a-face",
        [
            (label(d), then(plate, After(2, 12, 24, (d * ly * lz, (lx - d) * ly * lz))))
            for d in NEAR
        ],
        tolerance=FLAT,
    )
    out += [
        replace(part, prepare=(split(0, (d, 0, 0), x),)) for part, d in zip(near, NEAR, strict=True)
    ]
    return out


# ---- bodies imprinted and suppressed -------------------------------------------------------------


def _two() -> tuple[float, float]:
    """The volumes of the two blocks of the family of bodies together."""
    return BASE[0] * BASE[1] * BASE[2], UPPER[0] * UPPER[1] * UPPER[2]


def _imprints() -> list[Part]:
    both = _two()
    steps: list[tuple[str, Builder, Step, Any]] = [
        # The import has imprinted the part touched already: the step finds it done.
        (
            "part-of-a-face",
            then(touching("part-of-a-face"), After(2, 13, 28, both)),
            imprint(0.1),
            None,
        ),
        (
            "whole-face",
            then(touching("whole-face"), After(2, 12, 24, (both[0], BASE[0] * BASE[1] * UPPER[2]))),
            imprint(0.1),
            None,
        ),
        (
            "edge",
            then(touching("edge"), After(2, 12, 24, (both[0], UPPER[0] * BASE[1] * UPPER[2]))),
            imprint(0.1),
            None,
        ),
        # Imprinting at a tolerance over the gap would move faces to close it: refused.
        ("gap-within-the-tolerance", gap(0.05), imprint(0.1), STEP_FAILED),
        ("gap-beyond-the-tolerance", then(gap(0.05), After(2, 12, 24, both)), imprint(0.01), None),
    ]
    listed = sweep(
        "steps",
        "imprint",
        [(name, build) for name, build, *_ in steps],
        tolerance=FLAT,
        quick=("part-of-a-face", "gap-within-the-tolerance"),
    )
    return [
        replace(part, prepare=(step,), expect=expect or part.expect)
        for part, (_, _, step, expect) in zip(listed, steps, strict=True)
    ]


def _suppressed() -> list[Part]:
    both = _two()
    block = 60.0 * 60.0 * 30.0 - math.pi * 100.0 * 30.0
    steps: list[tuple[str, Builder, Step, Any, float]] = [
        (
            # The face the import cut where the upper block stood stays a face of its own.
            "one-of-two-blocks",
            then(touching("part-of-a-face"), After(1, 7, 16, both[:1])),
            suppress(1),
            None,
            FLAT,
        ),
        (
            "the-middle-of-a-stack",
            then(stack(3), After(2, 12, 24, (25000.0, 25000.0))),
            suppress(1),
            None,
            FLAT,
        ),
        (
            "a-pin-from-its-hole",
            then(pin(0.01), After(1, 7, 15, (block,))),
            suppress(1),
            None,
            CURVED,
        ),
        ("every-body", touching("part-of-a-face"), suppress(0, 1), STEP_FAILED, FLAT),
    ]
    listed = sweep(
        "steps",
        "suppress",
        [(name, build) for name, build, *_ in steps],
        tolerance=FLAT,
        quick=("one-of-two-blocks", "every-body"),
    )
    return [
        replace(part, prepare=(step,), expect=expect or part.expect, tolerance=tolerance)
        for part, (_, _, step, expect, tolerance) in zip(listed, steps, strict=True)
    ]


def prepared() -> list[Part]:
    return [*_splits(), *_imprints(), *_suppressed()]
