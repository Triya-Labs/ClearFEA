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

    ``meshed``: it imports and meshes with a verdict no worse than WARN. ``refused``: the job of
    ``stage`` (``import`` or ``mesh``) refuses it with the named ``cause``. ``known limit``: the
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
class Built:
    """What a recipe leaves in the open Gmsh model, in the file's own unit: the volume and the
    centre in closed form (None where no closed form is practical: OpenCASCADE's are then read
    and the truth is marked so) and the counts of bodies, faces and edges. An edge of no length,
    at a pole or an apex, is an edge of the part and is counted, as the import counts it."""

    volume: float | None
    centre: tuple[float, float, float] | None
    bodies: int
    faces: int
    edges: int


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
