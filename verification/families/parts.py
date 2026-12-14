# SPDX-License-Identifier: AGPL-3.0-or-later
"""What a generated part is: its place in a sweep, its truth and its expected outcome."""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

#: The three sets (ADR-239 item 3): each holds the one before it.
SETS = ("quick", "standard", "full")

#: The mesh's volume against the truth: flat-faced parts are filled exactly, up to rounding.
FLAT = 1e-6
#: Parts with curved faces, meshed with quadratic elements at SPEC 4.1's defaults.
CURVED = 5e-3

#: Expected outcomes.
MESHED = "meshed"
REFUSED = "refused"
LIMIT = "known limit"


@dataclass(frozen=True)
class Expect:
    """What a part must do.

    ``meshed``: it imports and meshes with a verdict no worse than WARN (after its preparation
    steps, where it has any). ``refused``: the job of ``stage`` (``import``, ``prepare`` or
    ``mesh``) refuses it with the named ``cause``. ``known limit``: the
    part is beyond what the workbench promises; ``shows`` is what it does today (a summary as
    ``harness.families.summary`` words it) and ``limit`` names its row of docs/VERIFICATION.md,
    "Known limits of import and meshing". A known limit is met by what it shows, and by meshing
    as a part with no limit must (the row then says it is better than its limit).
    """

    outcome: str = MESHED
    stage: str = ""
    cause: str = ""
    shows: str = ""
    limit: str = ""

    @property
    def text(self) -> str:
        if self.outcome == REFUSED:
            return f"{self.stage} refused: {self.cause}"
        if self.outcome == LIMIT:
            return f"known limit ({self.shows})"
        return "meshed"


def refused(stage: str, cause: str) -> Expect:
    return Expect(REFUSED, stage=stage, cause=cause)


def limit(shows: str, row: str) -> Expect:
    return Expect(LIMIT, shows=shows, limit=row)


@dataclass(frozen=True)
class Solid:
    """One body of a part, in the file's own unit: its volume and centre in closed form and,
    where the family holds it, its sweep class (SPEC 4.10: ``one_to_one``, ``stacked``,
    ``revolve``, ``blocks`` or ``none``)."""

    volume: float
    centre: tuple[float, float, float]
    sweep: str | None = None


@dataclass(frozen=True)
class Bond:
    """A pair of faces of two bodies that today's detection must find as a candidate bond, in
    the file's own unit: the area over which they lie within the detection tolerance, and the
    largest gap and overlap over it."""

    area: float
    gap: float = 0.0
    overlap: float = 0.0


@dataclass(frozen=True)
class Together:
    """What the import must find between the bodies of a part (SPEC 7.1; M20.13a, M20.26).

    ``bonds``: the candidate bonds, in any order. ``imprint``: what the reading did about
    touching bodies, as ``topology.json`` records it: ``imprinted``, ``none``, or ``left`` with
    its reason (``left: gap``, ``left: overlap``). ``crossing``: the pairs of bodies the
    geometry check must report as crossing each other. ``imprinted``: the faces and edges the
    import must report when its imprint cuts a face (None: the file's own).
    """

    bonds: tuple[Bond, ...] = ()
    imprint: str = "none"
    crossing: int = 0
    imprinted: tuple[int, int] | None = None


@dataclass(frozen=True)
class After:
    """The model a part's preparation steps must make, in the file's own unit: its counts and
    the volume of each body, in any order."""

    bodies: int
    faces: int
    edges: int
    volumes: tuple[float, ...]


@dataclass(frozen=True)
class Built:
    """What a recipe leaves in the open Gmsh model, in the file's own unit: the volume and the
    centre in closed form (None where no closed form is practical: OpenCASCADE's are then read
    and the truth is marked so) and the counts of bodies, faces and edges. An edge of no length,
    at a pole or an apex, is an edge of the part and is counted, as the import counts it.

    A part of several bodies counts each body's own faces and edges, as the import does (bodies
    are imported apart, SPEC 4.9), and gives each body in ``solids``; ``together`` is what the
    import must find between them. A part whose sweep class is its truth gives its one body in
    ``solids`` too. ``after`` is the model its preparation steps must make.
    """

    volume: float | None
    centre: tuple[float, float, float] | None
    bodies: int
    faces: int
    edges: int
    solids: tuple[Solid, ...] = ()
    together: Together | None = None
    after: After | None = None


@dataclass(frozen=True)
class Truth:
    """A part's truth as the import must report it: metres, at the unit the file declares or
    the one confirmed at import."""

    bodies: int
    faces: int
    edges: int
    volume: float
    centre: tuple[float, float, float]
    #: "closed form", or "OpenCASCADE at generation" where no closed form is practical.
    source: str
    #: The file's own counts of faces and edges, where the import's imprint must change them.
    file: tuple[int, int] | None = None
    #: Each body (volume, centre, sweep class), for a part that gives them.
    solids: tuple[Solid, ...] = ()
    together: Together | None = None
    after: After | None = None
    #: The rows of the import's geometry check that must block the model (SPEC 3.2: a row of
    #: the severity error with something in it), by name. None for a part that is not held
    #: to them.
    blocked: tuple[str, ...] | None = None


@dataclass(frozen=True)
class Part:
    id: str
    family: str
    #: The recipe swept, such as "plate" or "hole-10mm".
    sweep: str
    #: This part's step of the sweep, as the table shows it.
    step: str
    #: Its place in the sweep and the sweep's length.
    index: int
    steps: int
    sets: tuple[str, ...]
    #: Builds the part in the open Gmsh model, in the file's own unit.
    build: Callable[[Any], Built]
    #: How the file writes its length unit: a key of ``stepfile.UNIT_LINES``.
    unit_line: str = "mm"
    #: The unit confirmed at import, when it is not the file's own.
    confirmed: str | None = None
    #: The mesh's volume against the truth, relative.
    tolerance: float = CURVED
    expect: Expect = Expect()
    #: The mesh's method is Automatic (SPEC 4.2): a body whose sweep class is one-to-one must
    #: be swept with hexahedra, and any other keeps tetrahedra and says why.
    automatic: bool = False
    #: The elements through the thickness asked of a swept body (SPEC 4.1).
    through: int = 2
    #: Two points, in the file's unit, on either side of the part's thinnest wall: the line
    #: between them must cross at least ``through`` elements of a swept body.
    probe: tuple[tuple[float, float, float], tuple[float, float, float]] | None = None
    #: The preparation steps applied after the import (SPEC 3.3), as ``harness.families``
    #: turns into a recipe: lengths in the file's unit, a body named by its place among the
    #: part's bodies.
    prepare: tuple[dict[str, Any], ...] = ()
    #: Meshed with repair Off and Automatic and held to SPEC 4.11's never-worse rule.
    repair: bool = False
    #: The damage done to the written file: a key of ``damaged.DAMAGE``.
    damage: str | None = None
    #: What a damaged file still holds, where that is not the whole part: the import is held
    #: to it, and the generator to OpenCASCADE's reading of the damaged file.
    remains: Built | None = None
    #: The rows of the import's geometry check that must block the model; None for a part
    #: that is not held to them (the families of one body).
    blocked: tuple[str, ...] | None = None


def pair_up(
    said: list[tuple[float, tuple[float, float, float]]],
    found: list[tuple[float, tuple[float, float, float]]],
    size: float,
) -> list[int | None]:
    """For each body of ``said`` (volume, centre) the place in ``found`` of the body nearest to
    it, by the distance of the centres over the part's ``size`` and the relative difference of
    the volumes; None when ``found`` has none left. The nearest pairs are taken first, and no
    found body twice."""
    costs = []
    for i, (volume, centre) in enumerate(said):
        for j, (other, at) in enumerate(found):
            distance = sum((a - b) ** 2 for a, b in zip(centre, at, strict=True)) ** 0.5
            costs.append((distance / size + abs(other - volume) / abs(volume), i, j))
    out: list[int | None] = [None] * len(said)
    taken: set[int] = set()
    for _, i, j in sorted(costs):
        if out[i] is None and j not in taken:
            out[i] = j
            taken.add(j)
    return out


def ladder(first: float, last: float, steps: int = 13) -> list[float]:
    """``steps`` values from ``first`` to ``last`` in equal ratios, each to three figures."""
    return [float(f"{first * (last / first) ** (i / (steps - 1)):.3g}") for i in range(steps)]


def label(value: float) -> str:
    """A step's value as an id holds it: ``0.1``, ``0.00316``, ``1e-06``."""
    return f"{value:.3g}"


def sets_for(index: int, steps: int) -> tuple[str, ...]:
    """The sets a step of a sweep is in: quick holds both ends and the middle, standard every
    second step of a sweep of 13 (seven steps, the quick three among them), full every step."""
    quick = index in (0, (steps - 1) // 2, steps - 1)
    stride = max(1, (steps - 1) // 6)
    standard = quick or index % stride == 0
    return tuple(s for s, held in zip(SETS, (quick, standard, True), strict=True) if held)
