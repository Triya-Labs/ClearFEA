# SPDX-License-Identifier: AGPL-3.0-or-later
"""The recipes of the family of sweeps (M20.18b, ADR-239 item 1, family 7).

Extrusions of a rectangle, a profile with holes, an L, a star and a filleted profile, at lengths
of 1 to 200 times their thickness; bodies that nearly sweep (a draft on two walls, a boss on a
side wall, a blind hole, a thin flange beside a thicker part); and the same parts written in
metres. The truth of each part is the sweep class of its body (SPEC 4.10) and, for a body that
is swept, the elements through its thickness (SPEC 4.1): each part is meshed with the Automatic
method, under which a one-to-one body must come out in hexahedra, with at least the elements
asked across its thinnest wall; a stacked or revolved body may come out in hexahedra, held to
the same, or keep tetrahedra and say why (M20.8b, ADR-289); and any other body keeps tetrahedra
and says why.

Lengths are in the file's unit: ``t``, the thickness, is 10 mm, or 0.01 in a file in metres.
"""

import math
from collections.abc import Callable
from dataclasses import replace
from typing import Any

from .parts import CURVED, FLAT, Built, Part, Solid, label, ladder
from .recipes import Builder, extruded, face, mp, sweep

Point = tuple[float, float, float]
Probe = tuple[Point, Point]
#: A sweep's recipe: from the thickness and the length to the builder and the line across its
#: thinnest wall.
Profile = Callable[[float, float], tuple[Builder, Probe]]

#: A profile's length over its thickness.
LENGTHS = ladder(1.0, 200.0)
#: The length the parts written in metres have, a step of the ladder that the quick set holds.
IN_METRES = LENGTHS[6]
#: Where along the sweep the line across the wall lies: no layer of elements ends there.
ALONG = 0.4567
#: How far the line lies from a profile's line of symmetry, in thicknesses, so that it runs
#: through elements and not along the faces between two rows of them.
ASIDE = 0.0371
#: The drafts of a block that nearly sweeps, degrees.
DRAFTS = [0.01, 0.1, 1.0]


def swept(m: mp.MP, faces: int, edges: int, kind: str = "one_to_one") -> Built:
    x, y, z = m.centroid
    body = Solid(m.volume, (x, y, z), kind)
    return Built(m.volume, (x, y, z), 1, faces, edges, solids=(body,))


def across(a: tuple[float, float], b: tuple[float, float], length: float) -> Probe:
    z = ALONG * length
    return (a[0], a[1], z), (b[0], b[1], z)


def rectangle(t: float, length: float) -> tuple[Builder, Probe]:
    """A bar 4 t wide and t thick."""

    def build(occ: Any) -> Built:
        occ.addBox(0, 0, 0, 4 * t, t, length)
        return swept(mp.box(0, 0, 0, 4 * t, t, length), 6, 12)

    x = (2 + ASIDE) * t
    return build, across((x, 0), (x, t), length)


def with_holes(t: float, length: float) -> tuple[Builder, Probe]:
    """A bar 6 t by 3 t with two holes of 1.2 t along it: the wall under a hole is 0.9 t."""

    def build(occ: Any) -> Built:
        body = occ.addBox(0, 0, 0, 6 * t, 3 * t, length)
        tools = [(3, occ.addCylinder(x * t, 1.5 * t, 0, 0, 0, length, 0.6 * t)) for x in (1.5, 4.5)]
        occ.cut([(3, body)], tools)
        m = mp.box(0, 0, 0, 6 * t, 3 * t, length)
        for x in (1.5, 4.5):
            m = m - mp.cylinder("z", x * t, 1.5 * t, 0.6 * t, 0, length)
        return swept(m, 8, 18)

    # Beside the hole's lowest line the wall is a little thicker than 0.9 t.
    x = (1.5 + ASIDE) * t
    top = (1.5 - math.sqrt(0.6**2 - ASIDE**2)) * t
    return build, across((x, 0), (x, top), length)


def ell(t: float, length: float) -> tuple[Builder, Probe]:
    """An L with legs 4 t long and t thick."""
    corners = [(0.0, 0.0), (4 * t, 0.0), (4 * t, t), (t, t), (t, 4 * t), (0.0, 4 * t)]

    def build(occ: Any) -> Built:
        extruded(occ, face(occ, corners), length)
        return swept(mp.prism(mp.polygon(corners), "z", 0, length), 8, 18)

    x = (2.5 + ASIDE) * t
    return build, across((x, 0), (x, t), length)


def star(t: float, length: float) -> tuple[Builder, Probe]:
    """A star of five points, 3 t to its tips and 1.2 t to its notches; across an arm, half
    way out, it is about 0.7 t."""
    corners = []
    for k in range(10):
        radius = 3 * t if k % 2 == 0 else 1.2 * t
        angle = math.pi * k / 5
        corners.append((radius * math.cos(angle), radius * math.sin(angle)))
    # The arm along +x runs from its notches at corners[1] and corners[9] to its tip at 3 t.
    notch_x, notch_y = corners[1]
    at = (2 + ASIDE) * t
    half = notch_y * (3 * t - at) / (3 * t - notch_x)

    def build(occ: Any) -> Built:
        extruded(occ, face(occ, corners), length)
        return swept(mp.prism(mp.polygon(corners), "z", 0, length), 12, 30)

    return build, across((at, -half), (at, half), length)


def filleted(t: float, length: float) -> tuple[Builder, Probe]:
    """A bar 4 t wide and t thick with its four long edges rounded at a quarter of t."""
    r, w = t / 4, 4 * t
    corners = [
        (r, 0.0),
        (w - r, 0.0),
        (w, r),
        (w, t - r),
        (w - r, t),
        (r, t),
        (0.0, t - r),
        (0.0, r),
    ]
    arcs = {1: (w - r, r), 3: (w - r, t - r), 5: (r, t - r), 7: (r, r)}

    def build(occ: Any) -> Built:
        extruded(occ, face(occ, corners, arcs), length)
        section = mp.rect(0, 0, w, t)
        for cu, cv, su, sv in ((0, 0, 1, 1), (w, 0, -1, 1), (w, t, -1, -1), (0, t, 1, -1)):
            section = section - mp.spandrel(cu, cv, r, su, sv)
        return swept(mp.prism(section, "z", 0, length), 10, 24)

    x = (2 + ASIDE) * t
    return build, across((x, 0), (x, t), length)


PROFILES: dict[str, tuple[Profile, float]] = {
    "rectangle": (rectangle, FLAT),
    "with-holes": (with_holes, CURVED),
    "ell": (ell, FLAT),
    "star": (star, FLAT),
    "filleted": (filleted, CURVED),
}


# ---- bodies that nearly sweep ------------------------------------------------------------------


def draft(degrees: float) -> Callable[[float], tuple[Builder, None]]:
    """A block 4 t by t and 10 t long whose two walls away from the origin lean out by
    ``degrees``: no direction is left along which its section stays the same, so its class is
    none. Its section at any height is a rectangle whose sides grow evenly, so its area is a
    quadratic of the height and Simpson's rule gives the volume and the centre exactly."""

    def make(t: float) -> tuple[Builder, None]:
        def build(occ: Any) -> Built:
            height = 10 * t
            grow = height * math.tan(math.radians(degrees))
            ends = []
            for z, more in ((0.0, 0.0), (height, grow)):
                corners = [
                    (0.0, 0.0),
                    (4 * t + more, 0.0),
                    (4 * t + more, t + more),
                    (0.0, t + more),
                ]
                ends.append([occ.addPoint(x, y, z) for x, y in corners])
            low, high = ends
            rings = [
                [occ.addLine(p, ring[(k + 1) % 4]) for k, p in enumerate(ring)] for ring in ends
            ]
            posts = [occ.addLine(low[k], high[k]) for k in range(4)]
            surfaces = [occ.addPlaneSurface([occ.addCurveLoop(ring)]) for ring in rings]
            for k in range(4):
                n = (k + 1) % 4
                loop = occ.addCurveLoop([rings[0][k], posts[n], -rings[1][k], -posts[k]])
                surfaces.append(occ.addPlaneSurface([loop]))
            occ.addVolume([occ.addSurfaceLoop(surfaces)])

            def section(s: float) -> tuple[float, float, float]:
                """Area and first moments about x = 0 and y = 0 at the share ``s`` of the height."""
                a, b = 4 * t + s * grow, t + s * grow
                return a * b, a * b * a / 2, a * b * b / 2

            def simpson(values: list[float]) -> float:
                return height * (values[0] + 4 * values[1] + values[2]) / 6

            # Cubics of the height at most, for which Simpson's rule is exact.
            at = [section(s) for s in (0.0, 0.5, 1.0)]
            volume = simpson([a[0] for a in at])
            x = simpson([a[1] for a in at]) / volume
            y = simpson([a[2] for a in at]) / volume
            z = height * height * (4 * 0.5 * at[1][0] + at[2][0]) / 6 / volume
            return Built(volume, (x, y, z), 1, 6, 12, solids=(Solid(volume, (x, y, z), "none"),))

        return build, None

    return make


def boss(t: float) -> tuple[Builder, None]:
    """A bar 4 t by t and 10 t long with a round boss on a side wall: it no longer sweeps along
    its length, and across its thickness it has caps at three levels, so its class is stacked."""

    def build(occ: Any) -> Built:
        body = occ.addBox(0, 0, 0, 4 * t, t, 10 * t)
        post = occ.addCylinder(2 * t, t, 5 * t, 0, t / 2, 0, 0.4 * t)
        occ.fuse([(3, body)], [(3, post)])
        m = mp.box(0, 0, 0, 4 * t, t, 10 * t) + mp.cylinder("y", 2 * t, 5 * t, 0.4 * t, t, 1.5 * t)
        return swept(m, 8, 15, "stacked")

    return build, None


def blind_hole(t: float) -> tuple[Builder, None]:
    """The same bar with a blind hole in one end, 2 t deep: caps at three levels along its
    length, so its class is stacked."""

    def build(occ: Any) -> Built:
        body = occ.addBox(0, 0, 0, 4 * t, t, 10 * t)
        tool = occ.addCylinder(2 * t, t / 2, 10 * t, 0, 0, -2 * t, 0.3 * t)
        occ.cut([(3, body)], [(3, tool)])
        m = mp.box(0, 0, 0, 4 * t, t, 10 * t) - mp.cylinder(
            "z", 2 * t, t / 2, 0.3 * t, 8 * t, 10 * t
        )
        return swept(m, 8, 15, "stacked")

    return build, None


def flange(t: float) -> tuple[Builder, Probe]:
    """A block 2 t square with a flange a fifth of t thick and 4 t wide beside it, 10 t long:
    it sweeps, and the elements through the thickness must reach the flange (the known fault
    of ADR-234's second reading: the size of the end face's mesh follows the block, not the
    flange)."""
    thin = t / 5
    corners = [(0.0, 0.0), (6 * t, 0.0), (6 * t, thin), (2 * t, thin), (2 * t, 2 * t), (0.0, 2 * t)]

    def build(occ: Any) -> Built:
        extruded(occ, face(occ, corners), 10 * t)
        return swept(mp.prism(mp.polygon(corners), "z", 0, 10 * t), 8, 18)

    x = (4 + ASIDE) * t
    return build, across((x, 0), (x, thin), 10 * t)


NEARLY: dict[str, tuple[Callable[[float], tuple[Builder, Probe | None]], float]] = {
    **{f"draft-{label(d)}": (draft(d), FLAT) for d in DRAFTS},
    "boss-on-a-wall": (boss, CURVED),
    "blind-hole": (blind_hole, CURVED),
    "thin-flange": (flange, FLAT),
}


def _automatic(parts: list[Part], probes: list[Probe | None], **more: Any) -> list[Part]:
    return [
        replace(part, automatic=True, probe=probe, **more)
        for part, probe in zip(parts, probes, strict=True)
    ]


def sweeps() -> list[Part]:
    out: list[Part] = []
    t = 10.0
    for name, (profile, tolerance) in PROFILES.items():
        made = [profile(t, ratio * t) for ratio in LENGTHS]
        steps = [(label(ratio), build) for ratio, (build, _) in zip(LENGTHS, made, strict=True)]
        parts = sweep("sweeps", name, steps, tolerance=tolerance)
        out += _automatic(parts, [probe for _, probe in made])

    def listed(
        name: str,
        made: dict[str, tuple[Builder, Probe | None]],
        tolerances: dict[str, float],
        quick: tuple[str, ...],
        **more: Any,
    ) -> list[Part]:
        steps = [(key, build) for key, (build, _) in made.items()]
        parts = sweep("sweeps", name, steps, tolerance=CURVED, quick=quick)
        parts = [replace(part, tolerance=tolerances[part.step]) for part in parts]
        return _automatic(parts, [probe for _, probe in made.values()], **more)

    tolerances = {name: tolerance for name, (_, tolerance) in (PROFILES | NEARLY).items()}
    nearly = {name: make(t) for name, (make, _) in NEARLY.items()}
    out += listed("nearly", nearly, tolerances, ("draft-0.01", "thin-flange"))
    # The same parts written in metres: the profiles at one length, and what nearly sweeps.
    metres = 0.01
    same = {name: profile(metres, IN_METRES * metres) for name, (profile, _) in PROFILES.items()}
    same |= {
        name: make(metres)
        for name, (make, _) in NEARLY.items()
        if name not in ("draft-0.1", "draft-1")
    }
    out += listed("in-metres", same, tolerances, ("with-holes", "thin-flange"), unit_line="m")
    return out
