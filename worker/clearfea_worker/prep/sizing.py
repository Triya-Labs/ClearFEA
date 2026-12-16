# SPDX-License-Identifier: AGPL-3.0-or-later
"""The sizing set of SPEC 4.1 and 4.2 in metres, for the engine (M20.4c, ADR-226). Pure.

A mesh's settings become the sizes the engine is given here, and nowhere else:

* *Without the sizing set* (every setup saved before M20.4c) the global size is the maximum, as it
  has been: no curvature or proximity capture, Gmsh's own growth of 1.8 between neighbours and the
  local sizes' zones of ADR-045 (`LEGACY`). Such a mesh is asked of the engine exactly as M20.4b
  asked it (`meshing.engine_settings`).
* *With it*, the maximum is the size entered (a custom maximum) or the one fineness gives, by the
  engine's own mapping (`mesh0_mesher.worker.sizing.resolve_sizes`): step n of the slider is the
  engine's fineness of 10 n percent of the model's diagonal. The preset sets the curvature angle,
  the growth and the minimum size together (`PRESETS`); the custom preset takes any of them as
  entered and mechanical's values for the rest. Fineness also scales the automatic curvature angle
  and the minimum, by the engine's factor 2^(1 - 2 fineness), unless the maximum is entered, as in
  the engine; the angle it scales is the engine's for quadratic elements and ClearFEA's own, half
  of it, for linear ones (`CURVATURE_BASE_ANGLE`, ADR-272). Everything is handed to the engine as
  manual settings, so the engine works out no size of its own and the numbers here are the mesh's.
"""

import math
from dataclasses import dataclass

#: Gmsh's own growth between neighbouring elements, which the mesher before the engine used and
#: setups without the sizing set keep (ADR-223 item 6).
LEGACY_GROWTH = 1.8
#: The growth that gives a local size's zone, in setups without the sizing set, the extent the
#: mesher before the engine gave it: (global - local) / 0.2 (ADR-045).
LEGACY_LOCAL_GROWTH = 1.2
#: The engine's minimum is a twentieth of the maximum at the default fineness (docs/prep).
MIN_DIVISOR = 20.0
#: Curvature angle at fineness 5 by element order, and its bounds (SPEC 4.1). Quadratic elements
#: take the engine's 36 degrees: they are curved onto the faces. Linear elements follow a curved
#: face at their corners only, so a round section loses about t^2 / 6 of itself for an angle of t
#: radians; they take 9 degrees, not the engine's 18, so that a round body meshed with them at
#: fineness 5 is held by the volume check (`volumes.LINEAR_ANGLE`, ADR-272).
CURVATURE_BASE_ANGLE = {1: 9.0, 2: 36.0}
CURVATURE_ANGLE_RANGE = (3.0, 90.0)
#: Elements across a narrow gap when none is given: one (SPEC 4.1, ADR-237 item 8). The engine's
#: own default of 3 made thin-walled parts too large to solve at any fineness.
DEFAULT_CELLS_ACROSS = 1
#: The smallest size the engine meshes with, against the model's diagonal (its own floor).
SIZE_FLOOR = 1e-6
#: The engine clips a local size below this fraction of its minimum (its sizing.build_fields).
ENGINE_LOCAL_CLIP = 0.1


@dataclass(frozen=True)
class Preset:
    """What a preset sets: the growth, and factors on the automatic curvature angle and minimum."""

    growth: float
    angle: float
    minimum: float


#: SPEC 4.1's presets (ADR-226): Mechanical as the engine's defaults; Nonlinear with a growth of
#: 1.2 and half the angle and the minimum, for the finer grading a nonlinear analysis wants.
PRESETS = {
    "mechanical": Preset(growth=1.5, angle=1.0, minimum=1.0),
    "nonlinear": Preset(growth=1.2, angle=0.5, minimum=0.5),
}
#: The volume mesher by the setting (SPEC 4.2): the engine's algorithm and whether it is run in its
#: deterministic mode (one thread, the same mesh every time); frontal and HXT run on one thread too.
ALGORITHMS = {
    "automatic": ("delaunay", True),
    "delaunay": ("delaunay", True),
    "frontal": ("frontal", False),
    "hxt": ("hxt", False),
}


@dataclass(frozen=True)
class Sizing:
    """MeshSizingParams with its sizes in metres (the worker converts them)."""

    preset: str = "mechanical"
    fineness: int = 5
    min_size: float | None = None
    curvature: bool = True
    curvature_angle: float | None = None
    growth: float | None = None
    proximity: bool = True
    cells_across: int = DEFAULT_CELLS_ACROSS
    algorithm: str = "automatic"


@dataclass(frozen=True)
class GlobalSizes:
    """The global settings a mesh is made with, in metres and degrees."""

    #: The largest element.
    max_size: float
    #: The smallest element anything automatic may make (curvature, proximity); None in a setup
    #: without the sizing set, whose engine minimum is set from its local sizes alone.
    min_size: float | None
    #: Degrees of arc per element on curved faces and edges; None when curvature capture is off.
    curvature_angle: float | None
    #: Between neighbouring elements, everywhere.
    growth: float
    #: The growth that sets a local size's zone (its distance back to the global size).
    local_growth: float
    #: Elements across a narrow gap of a body; None when proximity capture is off.
    cells_across: int | None
    #: The engine's volume algorithm and its deterministic mode.
    algorithm: str
    deterministic: bool
    #: False for a setup without the sizing set (M20.4b's settings, unchanged).
    sizing_set: bool


#: A setup without the sizing set (M20.4b): only the maximum is its own.
def legacy(max_size: float) -> GlobalSizes:
    return GlobalSizes(
        max_size=max_size,
        min_size=None,
        curvature_angle=None,
        growth=LEGACY_GROWTH,
        local_growth=LEGACY_LOCAL_GROWTH,
        cells_across=None,
        algorithm="delaunay",
        deterministic=True,
        sizing_set=False,
    )


def fineness_maximum(fineness: int, diagonal: float) -> float:
    """The maximum size fineness ``fineness`` (1 to 10) gives a model of ``diagonal`` metres, by the
    engine's own mapping: its fineness of 10 n percent."""
    from mesh0_mesher.models import GlobalMeshSettings
    from mesh0_mesher.worker.sizing import resolve_sizes

    automatic = GlobalMeshSettings(size_mode="auto", fineness=fineness / 10)
    return resolve_sizes(automatic, diagonal)[0]


def fineness_factor(fineness: int) -> float:
    """The engine's scale of the automatic curvature angle and minimum: 2^(1 - 2 f), f = n / 10."""
    return 2.0 ** (1.0 - 2.0 * fineness / 10)


def global_sizes(
    sizing: Sizing | None, entered: float | None, order: int, diagonal: float
) -> GlobalSizes:
    """The global settings of a mesh: ``sizing`` (None for a setup without the sizing set), the
    maximum ``entered`` (None for the one fineness gives), the element ``order`` and the model's
    ``diagonal`` in metres."""
    if sizing is None:
        if entered is None:
            raise ValueError("A mesh without the sizing set has a size.")
        return legacy(entered)
    preset = PRESETS.get(sizing.preset, PRESETS["mechanical"])
    custom = sizing.preset == "custom"
    if entered is None:
        max_size = fineness_maximum(sizing.fineness, diagonal)
        factor = fineness_factor(sizing.fineness)
    else:
        # As in the engine: an entered maximum has no fineness to scale the rest with.
        max_size, factor = entered, 1.0
    floor = diagonal * SIZE_FLOOR
    if custom and sizing.min_size is not None:
        min_size = sizing.min_size
    else:
        min_size = max_size / MIN_DIVISOR * factor * preset.minimum
    min_size = max(min(min_size, max_size), floor)
    angle: float | None = None
    if sizing.curvature:
        if custom and sizing.curvature_angle is not None:
            angle = sizing.curvature_angle
        else:
            low, high = CURVATURE_ANGLE_RANGE
            angle = min(high, max(low, CURVATURE_BASE_ANGLE[order] * factor * preset.angle))
    growth = sizing.growth if custom and sizing.growth is not None else preset.growth
    algorithm, deterministic = ALGORITHMS[sizing.algorithm]
    return GlobalSizes(
        max_size=max_size,
        min_size=min_size,
        curvature_angle=angle,
        growth=growth,
        local_growth=growth,
        cells_across=sizing.cells_across if sizing.proximity else None,
        algorithm=algorithm,
        deterministic=deterministic,
        sizing_set=True,
    )


def blend_distance(size: float, max_size: float, growth: float) -> float:
    """How far a local size reaches before it is back at the maximum: the engine's own rule."""
    return max(size, (max(max_size, size) - size) / (max(1.05, growth) - 1.0))


def engine_minimum(sizes: GlobalSizes, engine_local: list[float]) -> float | None:
    """The minimum size the engine is given, ``engine_local`` being the sizes of the controls and
    regions the engine sets itself.

    Without the sizing set: the smallest local size, as M20.4b set it. With it: the global
    minimum, lowered only as far as the engine needs so that it clips no local size (it clips one
    below a tenth of its minimum); the engine lowers the minimum Gmsh meshes with to its smallest
    local size itself, and ClearFEA's child does the same for its own fields, so no local size is
    held up by the global minimum (SPEC 4.2)."""
    if sizes.min_size is None:
        return min(engine_local) if engine_local else None
    smallest = min(engine_local, default=math.inf)
    return min(sizes.min_size, smallest / ENGINE_LOCAL_CLIP)


@dataclass(frozen=True)
class Divisions:
    """A fixed number of elements along each of some edges."""

    tags: tuple[int, ...]
    count: int


@dataclass(frozen=True)
class Region:
    """A sphere or box of influence, in metres: inside it, elements of ``size`` or smaller."""

    shape: str
    centre: tuple[float, float, float]
    size: float
    radius: float | None = None
    extents: tuple[float, float, float] | None = None

    def holds(self, x: float, y: float, z: float) -> bool:
        """Whether a point is inside the region (its transition left out)."""
        d = (x - self.centre[0], y - self.centre[1], z - self.centre[2])
        if self.shape == "sphere":
            return math.hypot(*d) <= (self.radius or 0.0)
        half = self.extents or (0.0, 0.0, 0.0)
        return all(abs(d[k]) <= half[k] / 2 for k in range(3))


@dataclass(frozen=True)
class Gap:
    """Elements across the gap between two faces."""

    faces: tuple[int, int]
    cells_across: int
