# SPDX-License-Identifier: AGPL-3.0-or-later
"""The recipes of the families of one body (M20.18a, ADR-239 items 1 and 2).

Each sweep takes one shape along one difficulty, well past what a user should bring, so that the
family finds where the workbench stops. A recipe builds the part with Gmsh's OpenCASCADE kernel
from fixed numbers (no randomness: the seed of a family is its list of steps) and gives its
truth in closed form from the corpus's `massprops.py`, or says that none is practical.

Lengths are in the file's own unit, millimetres unless the sweep is about units.
"""

import math
import sys
from collections.abc import Callable
from dataclasses import replace
from pathlib import Path
from typing import Any

from .parts import (
    CURVED,
    FLAT,
    Built,
    Expect,
    Part,
    label,
    ladder,
    limit,
    refused,
    sets_for,
)
from .stepfile import UNIT_LINES, factor

# The corpus's closed forms; the corpus is kept as the engine had it (ADR-213), not a package.
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "corpus"))
import massprops as mp  # noqa: E402

PI = math.pi
Builder = Callable[[Any], Built]


def closed(m: mp.MP, faces: int, edges: int) -> Built:
    x, y, z = m.centroid
    return Built(m.volume, (x, y, z), 1, faces, edges)


def observed(faces: int, edges: int) -> Built:
    """No closed form is practical: the volume and the centre are OpenCASCADE's."""
    return Built(None, None, 1, faces, edges)


def face(
    occ: Any,
    corners: list[tuple[float, float]],
    arcs: dict[int, tuple[float, float]] | None = None,
    through: dict[int, tuple[float, float]] | None = None,
) -> int:
    """A plane face in z = 0 through ``corners`` in turn; the side leaving corner ``i`` is an
    arc of a circle about ``arcs[i]``, or through ``through[i]``, instead of a line."""
    arcs, through = arcs or {}, through or {}
    points = [occ.addPoint(x, y, 0) for x, y in corners]
    curves = []
    for i, start in enumerate(points):
        end = points[(i + 1) % len(points)]
        if i in arcs or i in through:
            other = occ.addPoint(*(arcs.get(i) or through[i]), 0)
            curves.append(occ.addCircleArc(start, other, end, center=i in arcs))
            occ.remove([(0, other)])
        else:
            curves.append(occ.addLine(start, end))
    return occ.addPlaneSurface([occ.addCurveLoop(curves)])


def extruded(occ: Any, surface: int, height: float) -> None:
    occ.extrude([(2, surface)], 0, 0, height)


# ---- (1) wall thickness ------------------------------------------------------------------------
# The part is 100 mm; the wall goes from a tenth of it to a ten-thousandth.

WALL = 100.0


def plate(t: float) -> Builder:
    def build(occ: Any) -> Built:
        occ.addBox(0, 0, 0, WALL, 60, t)
        return closed(mp.box(0, 0, 0, WALL, 60, t), 6, 12)

    return build


def shelled_box(t: float) -> Builder:
    """An open box 100 x 80 x 60 with walls and a floor ``t`` thick."""

    def build(occ: Any) -> Built:
        outer = occ.addBox(0, 0, 0, WALL, 80, 60)
        inner = occ.addBox(t, t, t, WALL - 2 * t, 80 - 2 * t, 60 - t)
        occ.cut([(3, outer)], [(3, inner)])
        m = mp.box(0, 0, 0, WALL, 80, 60) - mp.box(t, t, t, WALL - 2 * t, 80 - 2 * t, 60 - t)
        return closed(m, 11, 24)

    return build


def tube(t: float) -> Builder:
    """A tube of 100 mm outside diameter and 100 mm length with a wall ``t`` thick."""

    def build(occ: Any) -> Built:
        outer = occ.addCylinder(0, 0, 0, 0, 0, WALL, WALL / 2)
        inner = occ.addCylinder(0, 0, 0, 0, 0, WALL, WALL / 2 - t)
        occ.cut([(3, outer)], [(3, inner)])
        m = mp.cylinder("z", 0, 0, WALL / 2, 0, WALL) - mp.cylinder(
            "z", 0, 0, WALL / 2 - t, 0, WALL
        )
        return closed(m, 4, 6)

    return build


def rib(t: float) -> Builder:
    """A block 100 x 60 x 20 with a rib ``t`` thick, 40 long and 20 high across its top."""

    def build(occ: Any) -> Built:
        block = occ.addBox(0, 0, 0, WALL, 60, 20)
        fin = occ.addBox(WALL / 2 - t / 2, 10, 20, t, 40, 20)
        occ.fuse([(3, block)], [(3, fin)])
        m = mp.box(0, 0, 0, WALL, 60, 20) + mp.box(WALL / 2 - t / 2, 10, 20, t, 40, 20)
        return closed(m, 11, 24)

    return build


# ---- (2) small features against the part's size -------------------------------------------
# A block a x a x a/2, whose diagonal is 1.5 a, with one feature of a size from a tenth of the
# diagonal down to a millionth.


def block(a: float) -> mp.MP:
    return mp.box(0, 0, 0, a, a, a / 2)


def hole(a: float, f: float) -> Builder:
    """A hole of diameter ``f`` through the middle of the block."""

    def build(occ: Any) -> Built:
        body = occ.addBox(0, 0, 0, a, a, a / 2)
        tool = occ.addCylinder(a / 2, a / 2, 0, 0, 0, a / 2, f / 2)
        occ.cut([(3, body)], [(3, tool)])
        return closed(block(a) - mp.cylinder("z", a / 2, a / 2, f / 2, 0, a / 2), 7, 15)

    return build


def fillet(a: float, f: float) -> Builder:
    """One edge of the block rounded at radius ``f``."""

    def build(occ: Any) -> Built:
        corners = [(0.0, 0.0), (a, 0.0), (a, a - f), (a - f, a), (0.0, a)]
        extruded(occ, face(occ, corners, {2: (a - f, a - f)}), a / 2)
        section = mp.rect(0, 0, a, a) - mp.spandrel(a, a, f, -1, -1)
        return closed(mp.prism(section, "z", 0, a / 2), 7, 15)

    return build


def chamfer(a: float, f: float) -> Builder:
    """One edge of the block cut off flat, ``f`` along each face."""

    def build(occ: Any) -> Built:
        corners = [(0.0, 0.0), (a, 0.0), (a, a - f), (a - f, a), (0.0, a)]
        extruded(occ, face(occ, corners), a / 2)
        return closed(mp.prism(mp.polygon(corners), "z", 0, a / 2), 7, 15)

    return build


def step(a: float, f: float) -> Builder:
    """Half of one face of the block standing ``f`` above the other half."""

    def build(occ: Any) -> Built:
        h = a / 2
        corners = [(0.0, 0.0), (a, 0.0), (a, h), (a / 2, h), (a / 2, h - f), (0.0, h - f)]
        extruded(occ, face(occ, corners), a)
        return closed(mp.prism(mp.polygon(corners), "z", 0, a), 8, 18)

    return build


def pin(a: float, f: float) -> Builder:
    """A round pin of diameter and height ``f`` standing on the middle of the block."""

    def build(occ: Any) -> Built:
        body = occ.addBox(0, 0, 0, a, a, a / 2)
        post = occ.addCylinder(a / 2, a / 2, a / 2, 0, 0, f, f / 2)
        occ.fuse([(3, body)], [(3, post)])
        return closed(block(a) + mp.cylinder("z", a / 2, a / 2, f / 2, a / 2, a / 2 + f), 8, 15)

    return build


def fillets(a: float, r: float) -> Builder:
    """Every edge of the block rounded at radius ``r``: twelve quarter cylinders and eight
    eighths of a sphere (each with an edge of no length at its pole), the volume by Steiner's
    formula for a box grown by ``r``."""

    def build(occ: Any) -> Built:
        body = occ.addBox(0, 0, 0, a, a, a / 2)
        occ.synchronize()
        edges = [tag for _, tag in occ.getEntities(1)]
        occ.fillet([body], edges, [r])
        x, y, z = a - 2 * r, a - 2 * r, a / 2 - 2 * r
        volume = (
            x * y * z
            + 2 * r * (x * y + y * z + z * x)
            + PI * r * r * (x + y + z)
            + 4 / 3 * PI * r**3
        )
        return Built(volume, (a / 2, a / 2, a / 4), 1, 26, 56)

    return build


# ---- (3) sharp angles and tips -----------------------------------------------------------------


def cone(half_angle: float) -> Builder:
    """A solid cone closing in a point, within 100 mm: its half angle at the tip in degrees."""

    def build(occ: Any) -> Built:
        tan = math.tan(math.radians(half_angle))
        radius = min(50.0, 100.0 * tan)
        height = radius / tan
        occ.addCone(0, 0, 0, 0, 0, height, radius, 0)
        return closed(mp.frustum_z(0, 0, radius, 0, 0, height), 2, 3)

    return build


def truncated_cone(ratio: float) -> Builder:
    """A cone of 50 mm base radius and 100 mm height cut off flat where its radius is
    ``ratio`` of the base's."""

    def build(occ: Any) -> Built:
        occ.addCone(0, 0, 0, 0, 0, 100, 50, 50 * ratio)
        return closed(mp.frustum_z(0, 0, 50, 50 * ratio, 0, 100), 3, 3)

    return build


def wedge(angle: float) -> Builder:
    """A bar 50 mm long whose section is a rectangle under a ridge of ``angle`` degrees: a low
    roof at 170, a blade at 1."""

    def build(occ: Any) -> Built:
        tan = math.tan(math.radians(angle / 2))
        rise, width = (80.0, 160.0 * tan) if tan <= 0.5 else (40.0 / tan, 80.0)
        corners = [
            (-width / 2, 0.0),
            (width / 2, 0.0),
            (width / 2, 20.0),
            (0.0, 20.0 + rise),
            (-width / 2, 20.0),
        ]
        extruded(occ, face(occ, corners), 50)
        return closed(mp.prism(mp.polygon(corners), "z", 0, 50), 7, 15)

    return build


def drill_point(angle: float) -> Builder:
    """A 60 mm block with a blind hole of 10 mm diameter, 15 mm deep to the shoulder, ending in
    a drill's point of ``angle`` degrees."""

    def build(occ: Any) -> Built:
        depth = 5 / math.tan(math.radians(angle / 2))
        body = occ.addBox(0, 0, 0, 60, 60, 60)
        bore = occ.addCylinder(30, 30, 45, 0, 0, 15, 5)
        tip = occ.addCone(30, 30, 45, 0, 0, -depth, 5, 0)
        occ.cut([(3, body)], [(3, bore), (3, tip)])
        m = (
            mp.box(0, 0, 0, 60, 60, 60)
            - mp.cylinder("z", 30, 30, 5, 45, 60)
            - mp.frustum_z(30, 30, 0, 5, 45 - depth, 45)
        )
        return closed(m, 8, 18)

    return build


def countersink(angle: float) -> Builder:
    """A plate 60 x 60 x 20 with a 6 mm hole countersunk to 12 mm at ``angle`` degrees."""

    def build(occ: Any) -> Built:
        depth = 3 / math.tan(math.radians(angle / 2))
        body = occ.addBox(0, 0, 0, 60, 60, 20)
        bore = occ.addCylinder(30, 30, 0, 0, 0, 20, 3)
        sink = occ.addCone(30, 30, 20 - depth, 0, 0, depth, 3, 6)
        occ.cut([(3, body)], [(3, bore), (3, sink)])
        m = (
            mp.box(0, 0, 0, 60, 60, 20)
            - mp.cylinder("z", 30, 30, 3, 0, 20 - depth)
            - mp.frustum_z(30, 30, 3, 6, 20 - depth, 20)
        )
        return closed(m, 8, 17)

    return build


# ---- (4) curved faces and poles ----------------------------------------------------------------


def sphere(cut: float | None) -> Builder:
    """A sphere of 50 mm radius, whole (``cut`` None) or kept below the plane at ``cut`` of its
    radius above its centre: nearly whole at 0.999999, a thin dish at -0.99999."""

    def build(occ: Any) -> Built:
        r = 50.0
        if cut is None:
            occ.addSphere(0, 0, 0, r)
            return closed(mp.sphere([0, 0, 0], r), 1, 3)
        occ.addSphere(0, 0, 0, r, angle1=-PI / 2, angle2=math.asin(cut))
        h = r * (1 + cut)  # the height of the cap kept, from the lower pole
        volume = PI * h * h * (3 * r - h) / 3
        return Built(volume, (0.0, 0.0, -3 * (2 * r - h) ** 2 / (4 * (3 * r - h))), 1, 2, 3)

    return build


def torus(ratio: float) -> Builder:
    """A torus 100 mm across whose ring radius is ``ratio`` of its tube radius: a ring at 50, a
    horn torus at 1 (the tube closes the hole to a point), a spindle below (the tube crosses the
    axis and the solid is the outer skin, with a tip at each end of the axis).

    The spindle is the part of the tube's disc beyond the axis, turned about the y axis in two
    half turns that are then joined: turned in one, OpenCASCADE writes a file that it reads back
    as another solid (its volume 0.5 to 7 % off)."""

    def build(occ: Any) -> Built:
        tube_r = 50.0 / (ratio + 1)
        ring = tube_r * ratio
        if ratio >= 1:
            occ.addTorus(0, 0, 0, ring, tube_r)
            m = mp.torus_z([0, 0, 0], ring, tube_r)
            return Built(m.volume, (0.0, 0.0, 0.0), 1, 1, 2)
        half = math.sqrt(tube_r * tube_r - ring * ring)
        halves = []
        for turn in (PI, -PI):
            profile = face(occ, [(0.0, -half), (0.0, half)], through={0: (ring + tube_r, 0.0)})
            made = occ.revolve([(2, profile)], 0, 0, 0, 0, 1, 0, turn)
            halves += [entity for entity in made if entity[0] == 3]
        occ.fuse(halves[:1], halves[1:])
        # Pappus: the volume is a full turn of the first moment, about the axis, of the disc
        # less its segment on the near side of the axis.
        phi = math.acos(ring / tube_r)
        lost = mp.sector(ring, 0, tube_r, PI - phi, PI + phi) - mp.polygon(
            [(ring, 0.0), (0.0, half), (0.0, -half)]
        )
        moment = PI * tube_r * tube_r * ring - lost.Qu
        return Built(2 * PI * moment, (0.0, 0.0, 0.0), 1, 2, 6)

    return build


def revolved_spline(depth: float) -> Builder:
    """A vase 100 mm high turned from a spline that ends on the axis in a smooth pole; its
    three waists are drawn in by ``depth`` of its radius. No closed form."""

    def build(occ: Any) -> Built:
        r, h = 40.0, 100.0
        radii = [1.0, 1 - depth, 1.0, 1 - depth, 1.0, 1 - depth, 1.0]
        control = [(r * f, h * k / 8) for k, f in enumerate(radii)] + [(r / 2, h), (0.0, h)]
        points = [occ.addPoint(x, y, 0) for x, y in control]
        origin = occ.addPoint(0, 0, 0)
        curves = [
            occ.addBSpline(points),
            occ.addLine(points[-1], origin),
            occ.addLine(origin, points[0]),
        ]
        surface = occ.addPlaneSurface([occ.addCurveLoop(curves)])
        occ.revolve([(2, surface)], 0, 0, 0, 0, 1, 0, 2 * PI)
        return observed(2, 3)

    return build


def twisted_loft(angle: float) -> Builder:
    """A lofted bar 100 mm long between a 60 mm square and the same square turned by ``angle``
    degrees: its four sides are ruled faces and its waist closes as the angle nears 180. The
    section at each height is the square between the two ends' corners, so its area is a
    quadratic of the height and Simpson's rule gives the volume and the centre exactly."""

    def build(occ: Any) -> Built:
        half, height = 30.0, 100.0
        turn = math.radians(angle)
        base = [(half, half), (-half, half), (-half, -half), (half, -half)]
        top = [
            (x * math.cos(turn) - y * math.sin(turn), x * math.sin(turn) + y * math.cos(turn))
            for x, y in base
        ]
        wires = []
        for corners, z in ((base, 0.0), (top, height)):
            points = [occ.addPoint(x, y, z) for x, y in corners]
            lines = [occ.addLine(p, points[(i + 1) % 4]) for i, p in enumerate(points)]
            wires.append(occ.addWire(lines))
        occ.addThruSections(wires, makeSolid=True, makeRuled=True)

        def area(s: float) -> float:
            mixed = [
                ((1 - s) * a[0] + s * b[0], (1 - s) * a[1] + s * b[1])
                for a, b in zip(base, top, strict=True)
            ]
            return float(mp.polygon(mixed).A)

        a0, a1, a2 = area(0.0), area(0.5), area(1.0)
        volume = height * (a0 + 4 * a1 + a2) / 6
        moment = height * height * (4 * 0.5 * a1 + a2) / 6
        return Built(volume, (0.0, 0.0, moment / volume), 1, 6, 12)

    return build


# ---- (5) size and units ------------------------------------------------------------------------


def holed_block(a: float) -> Builder:
    """The part of the size and unit sweeps: a block a x a x a/2 with a hole of a fifth of
    ``a`` off its middle, so that a wrong scale moves its centre as well as its volume."""

    def build(occ: Any) -> Built:
        body = occ.addBox(0, 0, 0, a, a, a / 2)
        tool = occ.addCylinder(0.3 * a, 0.6 * a, 0, 0, 0, a / 2, a / 10)
        occ.cut([(3, body)], [(3, tool)])
        return closed(block(a) - mp.cylinder("z", 0.3 * a, 0.6 * a, a / 10, 0, a / 2), 7, 15)

    return build


# ---- the sweeps --------------------------------------------------------------------------------

Expecting = Callable[[int], Expect]


#: What a part is expected to do when its sweep says nothing else: mesh.
GOOD = Expect()


def where(values: list[float], rule: Callable[[float], Expect]) -> Expecting:
    """The expectation of each step of a ladder, from its value."""
    return lambda index: rule(values[index])


#: Sharper than this a tip is beyond what the mesher promises: the mesh job may refuse it with
#: its cause (ADR-229), which is what such a part must do, or better (docs/VERIFICATION.md,
#: "Known limits of import and meshing", row "Sharp tips").
SHARP_TIP = limit("mesh refused: sharp_tip", "Sharp tips")
#: A solid cone's half angle and a hole's point angle, degrees, below which the limit holds.
SHARP_CONE = 40.0
SHARP_POINT = 60.0
#: A plate thinner than this share of its length would get more elements than one body may
#: have at the default sizes (421,739 at a 316th), so its mesh must be refused as too large.
THIN_PLATE = 0.003
#: A part this small overall is refused by the mesh job (row "Very small parts").
VERY_SMALL = limit("mesh refused: mesher_failed", "Very small parts")


def sweep(
    family: str,
    name: str,
    steps: list[tuple[str, Builder]],
    *,
    tolerance: float,
    expect: Expecting | None = None,
    quick: tuple[str, ...] | None = None,
    quick_too: bool = True,
) -> list[Part]:
    """The parts of one sweep. ``quick`` names the steps of a sweep that is a list of kinds
    rather than a ladder (the standard set then holds every step); ``quick_too`` False leaves
    the sweep out of the quick set (the second part size of a small feature)."""
    out = []
    for index, (text, build) in enumerate(steps):
        if quick is None:
            sets = sets_for(index, len(steps))
        else:
            sets = (("quick",) if text in quick else ()) + ("standard", "full")
        if not quick_too:
            sets = tuple(s for s in sets if s != "quick")
        out.append(
            Part(
                id=f"{family}-{name}-{text}",
                family=family,
                sweep=name,
                step=text,
                index=index,
                steps=len(steps),
                sets=sets,
                build=build,
                tolerance=tolerance,
                expect=expect(index) if expect else GOOD,
            )
        )
    return out


def over(values: list[float], make: Callable[[float], Builder]) -> list[tuple[str, Builder]]:
    return [(label(v), make(v)) for v in values]


#: A wall from a tenth of the part to a ten-thousandth.
WALLS = ladder(1e-1, 1e-4)
#: A feature from a tenth of the diagonal to a millionth.
FEATURES = ladder(1e-1, 1e-6)
#: A cone's half angle at its tip, degrees.
HALF_ANGLES = [80, 70, 60, 50, 40, 30, 20, 15, 10, 7, 5, 3, 2]
#: A ridge's angle, degrees.
RIDGES = [170, 150, 120, 90, 60, 45, 30, 20, 10, 5, 3, 2, 1]
#: A drill point's and a countersink's angle, degrees (118 and 82, 90, 100, 120 are the
#: standard ones).
POINTS = [170, 160, 150, 140, 130, 118, 100, 90, 82, 60, 45, 30, 20]
#: Where a sphere is cut, as a fraction of its radius above its centre; None is the whole.
CUTS = [None, 0.999999, 0.9999, 0.99, 0.9, 0.5, 0.0, -0.5, -0.9, -0.99, -0.999, -0.9999, -0.99999]
#: A torus's ring radius over its tube radius.
RINGS = [50, 20, 10, 5, 3, 2, 1.5, 1.2, 1.05, 1.01, 1, 0.8, 0.5]
#: How far a revolved spline's waists are drawn in.
WAISTS = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 0.98, 0.99]
#: A loft's twist, degrees.
TWISTS = [0, 15, 30, 45, 60, 90, 120, 135, 150, 160, 170, 175, 179]
#: The overall size of one part, millimetres: 1 mm to 50 m.
SIZES = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 5000, 20000, 50000]
#: The unit a file is in and the unit confirmed at import.
CONFIRMED = [("mm", "m"), ("mm", "in"), ("mm", "cm"), ("m", "mm"), ("in", "mm"), ("m", "ft")]
#: The two sizes of the part a small feature is on, millimetres, and which features the quick
#: set takes on which (so that it holds each feature once and both sizes).
PART_SIZES = {"10mm": 10.0, "1m": 1000.0}
QUICK_SIZE = {"hole": "10mm", "fillet": "1m", "chamfer": "10mm", "step": "1m", "pin": "10mm"}


def _wall() -> list[Part]:
    recipes: list[tuple[str, Callable[[float], Builder], float]] = [
        ("plate", plate, FLAT),
        ("shelled-box", shelled_box, FLAT),
        ("tube", tube, CURVED),
        ("rib", rib, FLAT),
    ]
    too_large = refused("mesh", "mesh_too_large")
    thin = where(WALLS, lambda w: GOOD if w >= THIN_PLATE else too_large)
    out: list[Part] = []
    for name, make, tolerance in recipes:
        steps = [(label(w), make(w * WALL)) for w in WALLS]
        expect = thin if name == "plate" else None
        out += sweep("wall", name, steps, tolerance=tolerance, expect=expect)
    return out


def _small() -> list[Part]:
    recipes: list[tuple[str, Callable[[float, float], Builder], float]] = [
        ("hole", hole, CURVED),
        ("fillet", fillet, CURVED),
        ("chamfer", chamfer, FLAT),
        ("step", step, FLAT),
        ("pin", pin, CURVED),
    ]
    out: list[Part] = []
    for name, make, tolerance in recipes:
        for size, a in PART_SIZES.items():
            steps = [(label(f), make(a, f * 1.5 * a)) for f in FEATURES]
            out += sweep(
                "small",
                f"{name}-{size}",
                steps,
                tolerance=tolerance,
                quick_too=QUICK_SIZE[name] == size,
            )
    steps = [(label(f), fillets(100.0, f * 150.0)) for f in FEATURES]
    out += sweep("small", "fillets", steps, tolerance=CURVED)
    return out


def _sharp() -> list[Part]:
    cones = where(HALF_ANGLES, lambda a: GOOD if a >= SHARP_CONE else SHARP_TIP)
    points = where(POINTS, lambda a: GOOD if a >= SHARP_POINT else SHARP_TIP)
    return [
        *sweep("sharp", "cone", over(HALF_ANGLES, cone), tolerance=CURVED, expect=cones),
        *sweep("sharp", "truncated-cone", over(FEATURES, truncated_cone), tolerance=CURVED),
        *sweep("sharp", "wedge", over(RIDGES, wedge), tolerance=FLAT),
        *sweep("sharp", "drill-point", over(POINTS, drill_point), tolerance=CURVED, expect=points),
        *sweep("sharp", "countersink", over(POINTS, countersink), tolerance=CURVED),
    ]


def _cut(cut: float | None) -> str:
    """A cut sphere's step: three figures would make 0.9999 and 0.999999 one step."""
    if cut is None:
        return "whole"
    return f"{cut:g}" if cut >= 0 else f"minus{-cut:g}"


def _curved() -> list[Part]:
    cuts = [(_cut(c), sphere(c)) for c in CUTS]
    return [
        *sweep("curved", "sphere", cuts, tolerance=CURVED),
        *sweep("curved", "torus", over(RINGS, torus), tolerance=CURVED),
        *sweep("curved", "revolved-spline", over(WAISTS, revolved_spline), tolerance=CURVED),
        *sweep("curved", "loft", over(TWISTS, twisted_loft), tolerance=CURVED),
    ]


def _units() -> list[Part]:
    out = sweep(
        "units", "size", [(label(s), holed_block(float(s))) for s in SIZES], tolerance=CURVED
    )
    # One part of 100 mm, written in each unit the import reads, each way exporters write it.
    lines = []
    for key, form in UNIT_LINES.items():
        a = 0.1 / factor(form.unit) if form.unit else 100.0
        lines.append((key, form, holed_block(a)))
    read = [(key, build) for key, form, build in lines if key == form.unit]
    for part in sweep("units", "unit", read, tolerance=CURVED, quick=("m", "mm", "in")):
        out.append(_with(part, unit_line=part.step))
    other = [(key, build) for key, form, build in lines if key != form.unit]
    unreadable = refused("import", "unit_unreadable")
    quick = ("mm-spaced", "mm-by-conversion", "micrometre")
    for part in sweep("units", "unit-line", other, tolerance=CURVED, quick=quick):
        expect = part.expect if UNIT_LINES[part.step].unit else unreadable
        out.append(_with(part, unit_line=part.step, expect=expect))
    # A file in one unit, confirmed at import as another: the part is then that many of the
    # confirmed unit across.
    pairs = [(f"{w}-as-{c}", holed_block(0.1 / factor(w))) for w, c in CONFIRMED]
    quick = ("mm-as-m", "m-as-mm")
    confirmed = sweep("units", "confirmed", pairs, tolerance=CURVED, quick=quick)
    for part, (written, said) in zip(confirmed, CONFIRMED, strict=True):
        # 100 mm written in metres and confirmed as millimetres is a part of 0.1 mm.
        expect = VERY_SMALL if (written, said) == ("m", "mm") else part.expect
        out.append(_with(part, unit_line=written, confirmed=said, expect=expect))
    return out


def _with(part: Part, **changes: Any) -> Part:
    from dataclasses import replace

    return replace(part, **changes)


def all_parts() -> list[Part]:
    """Every part of every family, in a fixed order: the families of one body (M20.18a), then
    bodies together, sweeps, preparation steps, repair and damaged files (M20.18b)."""
    # Here, not at the top: those modules are built on this one.
    from .damaged import damaged
    from .prepared import prepared
    from .repaired import repaired
    from .swept import sweeps
    from .together import together

    parts = [*_wall(), *_small(), *_sharp(), *_curved(), *_units()]
    later = [*together(), *sweeps(), *prepared(), *repaired(), *damaged()]
    # A part of the later families is also held to what the import's check blocks on:
    # nothing, unless the part says what.
    parts += [replace(p, blocked=p.blocked or ()) for p in later]
    ids = [p.id for p in parts]
    assert len(ids) == len(set(ids)), "two parts with one id"
    return parts


def parts_of(name: str) -> list[Part]:
    """The parts of the set ``name``: quick, standard or full."""
    return [p for p in all_parts() if name in p.sets]


__all__ = ["all_parts", "parts_of"]
