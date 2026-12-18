# SPDX-License-Identifier: AGPL-3.0-or-later
"""ClearFEA's own counts of each body before its volume mesh is made (M20.40, ADR-270; M20.43,
ADR-274).

The engine refuses a body over its per-body limit (`meshing.ENGINE_TETS_PER_BODY`) twice: from the
body's surface mesh, before the volume mesh, and on the real count once the volume mesh is made.
A model whose bodies each fit was meshed whole, and only then refused if the whole mesh passed
its limit (`meshing.mesher.MAX_ELEMENTS`), minutes into the job.

This module counts each body again from the same surface mesh, two ways.

- By one size (`at_least`, ADR-270): the body's volume filled with elements of the size its
  surface mesh has on average, averaged so that a face's share follows its area and the inverse
  of its triangles' size. It is under the real count where a few small features set fine sizes
  deep into a body (a NIST part of 517 faces: 336,000 volumes of its mean size, 1,686,083 real
  elements), and over it where fine sizes sit in a skin over a coarse core (grooves).
- By the sizes Gmsh will fill it with (`weighted`, ADR-274): Gmsh's Delaunay mesher sizes the
  inside of a body by carrying the sizes of its surface mesh's nodes in linearly over a
  tetrahedral mesh of those nodes, each node at its longest surface edge. The count tetrahedralises
  the surface nodes in the same way (thinned where the sizes are even), keeps the tetrahedra
  inside the body, and adds up the integral of one over the size cubed. It follows how deep fine
  sizes reach, and is over the real count on bodies whose fine sizes are points and lines (a hole
  far narrower than the elements around it, a drill point), where Gmsh, which sizes each element
  by the mean of its corners, carries them in less far.

Each is far over the real count on its own kind of body, so each body's count before its volume
mesh is the smaller of the two (`least`). It is not under the real count on every body: on a family
of grooved shafts both are over it at once, the smaller up to 1.156 times it (ADR-274). A body whose
smaller count passes its limit by `LEAST_MARGIN` is refused there, and so is a model whose bodies'
counts add up past the whole mesh's limit by the same margin, or whose counts of ADR-270 add up past
it by `MARGIN`, as before (`whole_model`); the engine's own check of each body comes first,
unchanged.

Both rest on a body's volume, and a wall thinner than its own triangles has next to none: its
elements join the triangles of its two faces, with no node inside it, so its count follows its
surface mesh, not its volume (M20.47, ADR-284). A body whose thickness, twice its volume over its
area, is under `THINNER_THAN` times the mean size of its triangles is counted at
`ELEMENTS_PER_TRIANGLE_THIN` elements to a triangle (`thin_count`), the fewest measured on such
walls, and refused past its limit by that count alone, so that M20.25's retries without its
narrow gap follow at once instead of a volume mesh of minutes. And where proximity capture sizes
a body's faces, the triangles those sizes give them are known before the surface mesh is made: a
body whose faces would get far more than its limit is refused before it (`before_surface`), where
its surface mesh took minutes to be thrown away.

The rules hold where they were measured (`applies`): the sizing set at a growth of at most the
Mechanical preset's, Gmsh's Delaunay mesher, and no local size of any kind; elsewhere a model is
held to its limits once meshed, as before. Pure but for `surface_facts` and `surface_mesh`, which
read the surface mesh in Gmsh, `counted`, which asks Gmsh whether sizes are carried in from the
faces, and `faces_and_bodies`, which reads the faces' areas and bodies in Gmsh.
"""

from __future__ import annotations

import inspect
import math
from collections.abc import Callable, Iterable
from typing import Any

from .child import emit
from .sizing import PRESETS, GlobalSizes

#: Tetrahedra per cube of the mean size the surface mesh gives a body (ADR-270): on the first mesh
#: of 46 bodies at a new simulation's defaults (NIST and MFCAD files of the robustness tests, a
#: corpus part, generated parts, test models, drilled blocks) the real count was 3.97 to 84 times
#: the volume over that size cubed, 5.5 in the middle; a body with a fine skin over a coarse core
#: (grooves on its faces) came to 2.8. Logged beside the engine's count, and in the whole model's
#: count where the size-weighted count could not be made (`whole_model`).
ELEMENTS_PER_MEAN_SIZE_CUBED = 3.5

#: The same rule in the smaller of the two counts (`least`, ADR-274): with the size-weighted count
#: beside it to stop it on grooved bodies, its constant may sit nearer the real counts' middle.
ELEMENTS_PER_MEAN_SIZE_CUBED_BESIDE = 4.5

#: Tetrahedra per unit of the integral of one over the size cubed (`weighted`, ADR-274): on 363
#: bodies the real count was 1.4 to 20 times the integral, 5.0 in the middle; the lowest were holes
#: and drill points far finer than the elements around them (where the count by one size is low),
#: then a shaft of fourteen grooves at 3.67. Shafts with fewer, wider-spaced grooves came lower
#: still, to 3.11 (ADR-274's second reading): where they did, the count by one size was over the
#: real count too.
ELEMENTS_PER_INVERSE_SIZE_CUBED = 3.6

#: How far past the whole mesh's limit ADR-270's counts (each body by the smaller of the engine's
#: and ClearFEA's by one size, `OURS`) must add up for the model to be refused before its volume
#: mesh (`whole_model`): that count was at most 1.085 of the real count on every body measured.
MARGIN = 1.25

#: The whole model's margin, by its name of ADR-270.
WHOLE_MODEL_MARGIN = MARGIN

#: How far past a limit a count resting on the smaller of ClearFEA's two counts of a body (`least`)
#: must be for the body, or the whole model, to be refused before its volume mesh (`whole_model`,
#: ADR-274): the smaller count was up to 1.156 times the real count on a family of grooved shafts,
#: whose real counts swing by 10 to 30 percent from one shaft to the next. 1.5 leaves about 30
#: percent over the worst seen; a body nearer its limit is meshed and held to its real count, as
#: before.
LEAST_MARGIN = 1.5

#: The mark of a refusal of the whole model in the rows the engine passes on (`whole_model`).
WHOLE_MODEL = "wholeModel"

#: The mark of a body refused by ClearFEA's count in the rows the engine passes on (`whole_model`).
CLEARFEA_COUNT = "clearfeaCount"

#: The largest growth the rule was measured at: the Mechanical preset's (the Nonlinear preset's is
#: smaller, and a smaller growth only makes a body finer inside).
MEASURED_GROWTH = PRESETS["mechanical"].growth

#: The surface nodes kept for the size-weighted count: one in each cell of this many times its
#: size (`thinned`), sizes a factor of two apart kept apart. On the bodies measured the count moved
#: by at most 2.5 percent against every node, at a twentieth of the time.
THINNED = 3.0

#: How near the volume the size-weighted count finds inside the body must be to the kernel's for
#: the count to be used: tetrahedra across a wall thinner than the spacing of the nodes kept, or a
#: surface that does not close, would put the count off.
VOLUME_AGREEMENT = 0.02

#: Tetrahedra per triangle of the surface mesh of a body thinner than its triangles (`thin_count`,
#: M20.47, ADR-284). A wall one element thick has no node inside it: a layer of prisms between two
#: matched triangulations is three tetrahedra to two triangles, 1.5. Gmsh's Delaunay mesher gave
#: 1.393 to 1.554 on sheets (the walls of the families, 1.49 on every one over 100,000 triangles;
#: a sphere's shell 1.393, a wedge whose edge is sharper than its triangles 1.401); the count is
#: taken under the fewest, so that it is not over the real one. Rods and small blocks thinner than
#: their triangles gave fewer, down to 1.169 on a needle and 1.22 on small bolts, but a rod's
#: triangles are bounded by its length over its thickness and a block's are a few hundred: only a
#: sheet's can come near a body's limit.
ELEMENTS_PER_TRIANGLE_THIN = 1.35

#: A body is thinner than its triangles where its thickness, twice its volume over its area (a
#: sheet's own thickness), is under this share of its mean triangle size (`mean_size`). Proximity
#: capture sizes a wall at least as thick as the minimum at its thickness (one element across), so
#: such walls measured 0.96 to 1.01; the next wall, a tube twice the minimum thick, 1.72 with 2.15
#: elements to a triangle. Bodies between (fins, lugs, a shell of a sphere) gave 1.43 to 1.75.
THINNER_THAN = 1.5

#: The triangles of a face of area A meshed at size h, A over h squared times this: equilateral
#: triangles of side h each cover sqrt(3)/4 h^2 (`before_surface`).
TRIANGLES_PER_SIZE_SQUARED = 4.0 / math.sqrt(3.0)

#: How far past the per-body limit the triangles proximity capture's sizes give a body's faces
#: must be for the body to be refused before its surface mesh (`before_surface`): the engine counts
#: a body at no fewer elements than its triangles, and on the walls of the families the triangles
#: foretold were 0.99 to 1.08 times the ones Gmsh then made on the whole body (the most on the
#: thinnest gap, 0.01 mm, whose faces Gmsh sized a little coarser than asked).
BEFORE_SURFACE_MARGIN = 1.25

#: The mark of a body refused before its surface mesh was made (`before_surface`).
BEFORE_SURFACE = "beforeSurface"

#: The mark of a body refused by its count as a wall thinner than its triangles (`thin_count`).
THIN_WALL = "thinWall"

#: How many tetrahedra a body can lose for each triangle of its faces whose proximity size a try
#: leaves out, times the growth's step over one (`again`, M20.58, ADR-318). A size left out takes
#: away its faces' triangles and the elements of the volume it reached: a Threshold field grows
#: the size by the growth's step over one per unit of distance, so the elements under a unit of
#: face, from the gap's size out to the largest, come to about 1.8 over that step per triangle,
#: 3.7 at the Mechanical preset's growth of 1.5. Measured at that growth on NIST's CTC 02, whose
#: try without its nine narrowest gaps took 30,948 triangles and 410,914 tetrahedra away, 13.3
#: each, and on CTC 04, 89 triangles and 1,571 tetrahedra, 17.7 each, within the count's own
#: scatter from one mesh to the next. 20 over a growth step of 0.5 is 40 each: three times the
#: most measured.
TETRAHEDRA_PER_TRIANGLE_LEFT_OUT = 20.0

#: ClearFEA's count by one size of each body from the last surface mesh `counted` read (ADR-270),
#: by body.
OURS: dict[int, int] = {}

#: Each body's count as a wall thinner than its triangles (`thin_count`) from the same surface mesh,
#: by body; a body that is not so thin is left out.
THIN: dict[int, int] = {}

#: Each body's volume over its mean size cubed, added over its volumes, from the same surface mesh.
CUBES: dict[int, float] = {}

#: The volumes of each body that surface mesh counted.
VOLUMES: dict[int, list[int]] = {}

#: Each body's count before its volume mesh (`least`), as `whole_model` made it last, by body; a
#: body whose size-weighted count could not be made is left out.
LEAST: dict[int, int] = {}

#: Each body's size-weighted count (its integral times `ELEMENTS_PER_INVERSE_SIZE_CUBED`), as
#: `whole_model` made it last, by body.
WEIGHTED: dict[int, int] = {}

#: Whether the engine is trying sizes that would fit (`unless_meshed_again`): its counts are then
#: given the smaller of ClearFEA's two beside them (`counted`).
SUGGESTING: list[bool] = [False]


def applies(sizes: GlobalSizes, local_sizes: bool) -> bool:
    """Whether ClearFEA's counts are used in the mesh job: where they were measured to stay under
    the real count (ADR-270, ADR-274). Not in a setup without the sizing set (Gmsh's own growth of
    1.8), not at a custom growth above the Mechanical preset's, not with the frontal or HXT mesher,
    and not with any local size (on faces, edges, vertices or bodies, edge divisions, regions or
    gaps)."""
    return (
        sizes.sizing_set
        and sizes.growth <= MEASURED_GROWTH
        and sizes.algorithm == "delaunay"
        and not local_sizes
    )


def mean_size(faces: Iterable[tuple[float, int]]) -> float | None:
    """The size of the elements a body's surface mesh has, from each face's area and number of
    triangles: the area-weighted mean of the inverse of each face's triangle size, inverted (a
    triangle of size h covers sqrt(3)/4 h^2). A face of fine triangles counts by its area, not
    by its number of triangles, so a few small fillets do not set the size of the whole body.
    None without a meshed face."""
    area = 0.0
    inverse = 0.0
    for a, triangles in faces:
        if a > 0 and triangles > 0:
            size = math.sqrt(4.0 * a / (math.sqrt(3.0) * triangles))
            area += a
            inverse += a / size
    if area <= 0 or inverse <= 0:
        return None
    return area / inverse


def mean_size_cubes(volume: float, faces: Iterable[tuple[float, int]]) -> float:
    """A body's volume over its mean size cubed (`mean_size`); zero when there is nothing to count
    from."""
    size = mean_size(list(faces))
    if size is None or volume <= 0:
        return 0.0
    return volume / size**3


def at_least(volume: float, faces: Iterable[tuple[float, int]]) -> int:
    """The elements a body of ``volume`` whose surface mesh is ``faces`` (each face's area and
    number of triangles) gets by ADR-270's rule: its volume over the mean size cubed, times
    `ELEMENTS_PER_MEAN_SIZE_CUBED`. Zero when there is nothing to count from."""
    return int(ELEMENTS_PER_MEAN_SIZE_CUBED * mean_size_cubes(volume, faces))


def thinness(volume: float, faces: Iterable[tuple[float, int]]) -> float | None:
    """A body's thickness, twice its volume over its area, over the mean size of its triangles
    (`mean_size`): under one, a sheet is thinner than its triangles. None without a meshed face or
    an area."""
    faces = list(faces)
    size = mean_size(faces)
    area = sum(a for a, _ in faces if a > 0)
    if size is None or area <= 0 or volume <= 0:
        return None
    return 2.0 * volume / area / size


def thin_count(volume: float, faces: Iterable[tuple[float, int]]) -> int:
    """The elements of a body thinner than its triangles (`thinness` under `THINNER_THAN`): its
    triangles times `ELEMENTS_PER_TRIANGLE_THIN` (M20.47, ADR-284). Zero for any other body, whose
    count rests on its volume."""
    faces = list(faces)
    ratio = thinness(volume, faces)
    if ratio is None or ratio >= THINNER_THAN:
        return 0
    return int(ELEMENTS_PER_TRIANGLE_THIN * sum(t for _, t in faces if t > 0))


def foretold(
    sizes: dict[int, float], areas: dict[int, float], bodies: dict[int, list[int]]
) -> dict[int, int]:
    """The triangles each body's faces get from the sizes proximity capture gives them before any
    mesh is made (`before_surface`): each face its area over its size squared times
    `TRIANGLES_PER_SIZE_SQUARED`, added up over the faces of each body in ``bodies`` (face: the
    bodies it bounds). A face between two bodies counts for both, as the engine counts it. Faces
    without a size are left out, so the count is of those faces alone."""
    out: dict[int, int] = {}
    for face, size in sizes.items():
        area = areas.get(face, 0.0)
        if size <= 0 or area <= 0:
            continue
        n = TRIANGLES_PER_SIZE_SQUARED * area / (size * size)
        for body in bodies.get(face, []):
            out[body] = out.get(body, 0) + int(n)
    return out


# ---- the size-weighted count (pure) ------------------------------------------------------------


def node_sizes(points: Any, triangles: Any, largest: float) -> Any:
    """The size Gmsh gives each node of a surface mesh when it carries sizes into the volume
    ("Extend sizes from boundary" on): its longest surface edge, and never above ``largest``, the
    global maximum. ``points`` is n x 3, ``triangles`` m x 3 indices into it."""
    import numpy as np

    edges = np.concatenate([triangles[:, [0, 1]], triangles[:, [1, 2]], triangles[:, [2, 0]]])
    lengths = np.linalg.norm(points[edges[:, 0]] - points[edges[:, 1]], axis=1)
    sizes = np.zeros(len(points))
    np.maximum.at(sizes, edges[:, 0], lengths)
    np.maximum.at(sizes, edges[:, 1], lengths)
    return np.minimum(sizes, largest)


def thinned(points: Any, sizes: Any, factor: float = THINNED, rank: Any = None) -> Any:
    """The nodes kept for the count: one in each cell of ``factor`` times its size, the sizes in
    classes a factor of two apart, each class on a grid of its own; sorted indices. In a cell the
    node of the lowest ``rank`` is kept (the dimension of the model's entity it lies on: corners,
    then edges, then faces, so that the nodes kept keep the body's edges), then the first."""
    import numpy as np

    smallest = float(sizes[sizes > 0].min()) if (sizes > 0).any() else 1.0
    level = np.floor(np.log2(np.maximum(sizes, smallest) / smallest)).astype(np.int64)
    cell = factor * smallest * 2.0**level
    ijk = np.floor(points / cell[:, None]).astype(np.int64)
    key = (
        (ijk[:, 0] * 73856093)
        ^ (ijk[:, 1] * 19349663)
        ^ (ijk[:, 2] * 83492791)
        ^ (level * 2654435761)
    )
    order = np.lexsort((np.arange(len(key)), np.zeros(len(key)) if rank is None else rank, key))
    first = np.ones(len(order), dtype=bool)
    first[1:] = key[order][1:] != key[order][:-1]
    return np.sort(order[first])


#: A turn of the axes for the rays of `inside`, so that no ray runs along a face, an edge or a
#: row of nodes of a model drawn along the axes.
_TURN = (0.3137, 0.5711, 0.7919)


def _turned() -> Any:
    import numpy as np

    a, b, c = _TURN
    rx = np.array([[1, 0, 0], [0, math.cos(a), -math.sin(a)], [0, math.sin(a), math.cos(a)]])
    ry = np.array([[math.cos(b), 0, math.sin(b)], [0, 1, 0], [-math.sin(b), 0, math.cos(b)]])
    rz = np.array([[math.cos(c), -math.sin(c), 0], [math.sin(c), math.cos(c), 0], [0, 0, 1]])
    return rz @ ry @ rx


def inside(queries: Any, points: Any, triangles: Any, budget: int = 4_000_000) -> Any:
    """Which of ``queries`` (k x 3) lie inside the closed surface of ``triangles`` (indices into
    ``points``): a ray from each crosses it an odd number of times. The rays run along a turned
    axis, each tested only against the triangles whose shadow covers its cell of a grid across
    them, ``budget`` pairs of a ray and a triangle at a time."""
    import numpy as np

    turn = _turned()
    q = queries @ turn.T
    corners = (points @ turn.T)[triangles]  # m x 3 x 3
    y0, z0 = corners[:, 0, 1], corners[:, 0, 2]
    e1y, e1z = corners[:, 1, 1] - y0, corners[:, 1, 2] - z0
    e2y, e2z = corners[:, 2, 1] - y0, corners[:, 2, 2] - z0
    det = e1y * e2z - e1z * e2y
    seen = np.nonzero(np.abs(det) > 0)[0]  # a triangle seen edge on casts no shadow
    if len(seen) == 0 or len(q) == 0:
        return np.zeros(len(q), dtype=bool)
    ymin, ymax = corners[seen, :, 1].min(1), corners[seen, :, 1].max(1)
    zmin, zmax = corners[seen, :, 2].min(1), corners[seen, :, 2].max(1)
    cell = float(np.median(np.maximum(ymax - ymin, zmax - zmin))) or 1.0
    low_y = min(float(ymin.min()), float(q[:, 1].min()))
    low_z = min(float(zmin.min()), float(q[:, 2].min()))
    while True:
        i0 = np.floor((ymin - low_y) / cell).astype(np.int64)
        i1 = np.floor((ymax - low_y) / cell).astype(np.int64)
        j0 = np.floor((zmin - low_z) / cell).astype(np.int64)
        j1 = np.floor((zmax - low_z) / cell).astype(np.int64)
        across, down = i1 - i0 + 1, j1 - j0 + 1
        # A grid no finer than four cells to a triangle on average.
        if int((across * down).sum()) <= max(3 * budget, 4 * len(seen)):
            break
        cell *= 1.5
    columns = int(max(int(j1.max()), math.floor((float(q[:, 2].max()) - low_z) / cell))) + 2
    each = across * down
    owner = np.repeat(np.arange(len(seen)), each)
    step = np.arange(int(each.sum())) - np.repeat(np.cumsum(each) - each, each)
    cells = (i0[owner] + step // down[owner]) * columns + j0[owner] + step % down[owner]
    order = np.argsort(cells, kind="stable")
    cells, owner = cells[order], seen[owner[order]]
    mine = np.floor((q[:, 1] - low_y) / cell).astype(np.int64) * columns + np.floor(
        (q[:, 2] - low_z) / cell
    ).astype(np.int64)
    start = np.searchsorted(cells, mine, "left")
    count = np.searchsorted(cells, mine, "right") - start
    crossings = np.zeros(len(q), dtype=np.int64)
    first = 0
    while first < len(q):
        last = first + max(1, int(np.searchsorted(np.cumsum(count[first:]), budget, "right")))
        n = count[first:last]
        ray = np.repeat(np.arange(first, last), n)
        k = np.arange(int(n.sum())) - np.repeat(np.cumsum(n) - n, n)
        t = owner[np.repeat(start[first:last], n) + k]
        dy, dz = q[ray, 1] - y0[t], q[ray, 2] - z0[t]
        u = (dy * e2z[t] - dz * e2y[t]) / det[t]
        w = (e1y[t] * dz - e1z[t] * dy) / det[t]
        x = (
            corners[t, 0, 0]
            + u * (corners[t, 1, 0] - corners[t, 0, 0])
            + w * (corners[t, 2, 0] - corners[t, 0, 0])
        )
        hit = (u >= 0) & (w >= 0) & (u + w <= 1) & (x > q[ray, 0])
        np.add.at(crossings, ray[hit], 1)
        first = last
    return crossings % 2 == 1


def tetrahedron_volumes(corners: Any) -> Any:
    """The volume of each tetrahedron of ``corners`` (k x 4 x 3)."""
    import numpy as np

    a = corners[:, 1] - corners[:, 0]
    b = corners[:, 2] - corners[:, 0]
    c = corners[:, 3] - corners[:, 0]
    return np.abs(np.einsum("ij,ij->i", a, np.cross(b, c))) / 6.0


def inverse_size_cubed(sizes: Any, volumes: Any) -> Any:
    """The integral of one over the size cubed over each tetrahedron, its size carried linearly
    between its corners' ``sizes`` (k x 4): exactly 6 V times the third divided difference of
    ln(h)/2 at the corners' sizes (Hermite and Genocchi). Sizes closer than a thousandth to one
    another are spread to a thousandth apart, upwards (the count can only drop by it)."""
    import numpy as np

    h = np.sort(sizes, axis=1)
    base = h[:, :1]
    x = h / base
    for j in range(1, 4):
        x[:, j] = np.maximum(x[:, j], x[:, j - 1] * (1.0 + 1e-3))
    g = 0.5 * np.log(x)
    divided = np.zeros(len(h))
    for i in range(4):
        apart = np.ones(len(h))
        for j in range(4):
            if j != i:
                apart *= x[:, i] - x[:, j]
        divided += g[:, i] / apart
    return 6.0 * volumes * divided / base[:, 0] ** 3


def weighted(points: Any, triangles: Any, largest: float, rank: Any = None) -> tuple[float, float]:
    """A body's integral of one over the element size cubed, the sizes those Gmsh gives the inside
    from its surface mesh (`node_sizes`, carried linearly over a tetrahedral mesh of the surface's
    nodes, `thinned` by their ``rank``), and the volume of the tetrahedra found inside it
    (`inside`); (0, 0) for an empty surface. Deterministic: the nodes are moved by a thousandth of
    their size by a seeded draw, so that no four of a flat face's grid lie on one sphere."""
    import numpy as np
    from scipy.spatial import Delaunay

    if len(triangles) == 0:
        return 0.0, 0.0
    sizes = node_sizes(points, triangles, largest)
    kept = thinned(points, sizes, rank=rank)
    if len(kept) < 4:
        return 0.0, 0.0
    draw = np.random.default_rng(0)
    moved = points[kept] + (draw.random((len(kept), 3)) - 0.5) * 1e-3 * sizes[kept][:, None]
    try:
        cells = kept[Delaunay(moved).simplices]
    except Exception:  # noqa: BLE001 - flat or degenerate: nothing to count
        return 0.0, 0.0
    cells = cells[inside(points[cells].mean(axis=1), points, triangles)]
    volumes = tetrahedron_volumes(points[cells])
    return float(inverse_size_cubed(sizes[cells], volumes).sum()), float(volumes.sum())


def least(cubes: float, integral: float) -> int:
    """A body's count before its volume mesh (ADR-274): the smaller of its volume over its mean size
    cubed times `ELEMENTS_PER_MEAN_SIZE_CUBED_BESIDE` and its size-weighted integral times
    `ELEMENTS_PER_INVERSE_SIZE_CUBED`."""
    return int(
        min(ELEMENTS_PER_MEAN_SIZE_CUBED_BESIDE * cubes, ELEMENTS_PER_INVERSE_SIZE_CUBED * integral)
    )


# ---- reading the surface mesh in Gmsh ----------------------------------------------------------


def surface_facts(volumes: Iterable[int]) -> dict[int, tuple[float, list[tuple[float, int]]]]:
    """Each volume's own volume and, for every face of its boundary, the face's area and its
    number of triangles in the current surface mesh. A volume whose sizes the kernel does not
    give is left out."""
    import gmsh

    out: dict[int, tuple[float, list[tuple[float, int]]]] = {}
    for v in volumes:
        try:
            volume = float(gmsh.model.occ.getMass(3, v))
            faces = []
            for _, tag in gmsh.model.getBoundary([(3, v)], combined=False, recursive=False):
                _, elements, _ = gmsh.model.mesh.getElements(2, abs(tag))
                faces.append(
                    (float(gmsh.model.occ.getMass(2, abs(tag))), sum(len(e) for e in elements))
                )
        except Exception:  # a volume the kernel cannot size keeps the engine's count alone
            continue
        out[v] = (volume, faces)
    return out


def surface_mesh(volumes: Iterable[int]) -> tuple[Any, Any, Any]:
    """The nodes (n x 3), triangles (m x 3, indices into the nodes) and each node's rank (the
    dimension of the model's entity it lies on: 0 a corner, 1 an edge, 2 a face) of the current
    surface mesh of the boundaries of ``volumes``, a quadrangle as two triangles."""
    import gmsh
    import numpy as np

    tags: list[Any] = []
    coords: list[Any] = []
    cells: list[Any] = []
    for v in volumes:
        for _, face in gmsh.model.getBoundary([(3, v)], combined=False, recursive=False):
            node_tags, xyz, _ = gmsh.model.mesh.getNodes(2, abs(face), includeBoundary=True)
            tags.append(np.asarray(node_tags, dtype=np.int64))
            coords.append(np.asarray(xyz, dtype=float).reshape(-1, 3))
            types, _, nodes = gmsh.model.mesh.getElements(2, abs(face))
            for kind, connected in zip(types, nodes, strict=True):
                corners = int(gmsh.model.mesh.getElementProperties(int(kind))[5])
                per = int(gmsh.model.mesh.getElementProperties(int(kind))[3])
                rows = np.asarray(connected, dtype=np.int64).reshape(-1, per)[:, :corners]
                if corners == 3:
                    cells.append(rows)
                elif corners == 4:
                    cells.append(rows[:, [0, 1, 2]])
                    cells.append(rows[:, [0, 2, 3]])
    if not cells:
        return np.zeros((0, 3)), np.zeros((0, 3), dtype=np.int64), np.zeros(0, dtype=np.int64)
    every = np.concatenate(tags)
    unique, first = np.unique(every, return_index=True)
    points = np.concatenate(coords)[first]
    triangles = np.searchsorted(unique, np.concatenate(cells))
    rank = np.full(len(unique), 2, dtype=np.int64)
    for dim in (1, 0):
        on = np.asarray(gmsh.model.mesh.getNodes(dim, -1)[0], dtype=np.int64)
        rank[np.isin(unique, on)] = dim
    return points, triangles, rank


def weighted_count(volumes: list[int], kernel_volume: float, largest: float) -> int | None:
    """The size-weighted integral of a body of ``volumes`` from the current surface mesh, None
    where the volume found inside it is more than `VOLUME_AGREEMENT` off the kernel's
    ``kernel_volume`` (a wall thinner than the nodes kept are apart, a surface that does not close)
    or the count fails."""
    try:
        points, triangles, rank = surface_mesh(volumes)
        integral, found = weighted(points, triangles, largest, rank)
    except Exception:  # noqa: BLE001 - a count that cannot be made is not used
        return None
    if kernel_volume <= 0 or abs(found / kernel_volume - 1.0) > VOLUME_AGREEMENT:
        return None
    return int(integral)


def _largest() -> float:
    import gmsh

    return float(gmsh.option.getNumber("Mesh.MeshSizeMax"))


# ---- in the engine's check ---------------------------------------------------------------------


def counted(
    estimates: Callable[..., dict[int, int]],
    volumes: Callable[[Any], list[int]],
    owners: Callable[[Any], dict[int, int]],
    log: Callable[[str], None] | None = None,
    extended: Callable[[], bool] | None = None,
    integral: Callable[[list[int], float], int | None] | None = None,
) -> Callable[..., dict[int, int]]:
    """The engine's ``surface_estimates``, its counts unchanged, with ClearFEA's count of each body
    by one size (`at_least`) kept in `OURS` and logged beside the engine's, its count as a wall
    thinner than its triangles (`thin_count`) in `THIN`, and what the size-weighted count needs
    kept for `whole_model` (`CUBES`, `VOLUMES`). ``volumes`` and
    ``owners`` are the engine's own lists of the volumes it meshes (copies it places hidden) and of
    the body each volume belongs to; ``extended`` says whether Gmsh carries sizes in from the faces
    (always, if not given): where it does not, nothing is counted. While the engine tries the sizes
    that would fit (`SUGGESTING`), each body's count is the largest of the engine's, the smaller
    of ClearFEA's two (`least`), ``integral`` (`weighted_count` on the current surface mesh) giving
    the size-weighted one, and its count as a thin wall."""
    integral = integral or (lambda vs, volume: weighted_count(vs, volume, _largest()))

    def surface_estimates(
        volume_map: dict[int, list[int]] | None = None,
        hmax: float | None = None,
        growth: float = 1.5,
        only: Iterable[int] | None = None,
        instances: Any = None,
    ) -> dict[int, int]:
        engine = estimates(volume_map, hmax, growth, only, instances)
        if extended is not None and not extended():
            # Sizes are not carried in from the faces (the engine's check of what would fit):
            # the inside is at the global size, which the rules do not count.
            return engine
        owner = owners(volume_map)
        chosen = sorted(set(only)) if only is not None else volumes(instances)
        ours: dict[int, int] = {}
        cubes: dict[int, float] = {}
        kernel: dict[int, float] = {}
        thin: dict[int, int] = {}
        of: dict[int, list[int]] = {}
        for v, (volume, faces) in surface_facts(chosen).items():
            body = owner.get(v, v)
            ours[body] = ours.get(body, 0) + at_least(volume, faces)
            cubes[body] = cubes.get(body, 0.0) + mean_size_cubes(volume, faces)
            kernel[body] = kernel.get(body, 0.0) + volume
            if n := thin_count(volume, faces):
                thin[body] = thin.get(body, 0) + n
            of.setdefault(body, []).append(v)
        OURS.clear()
        OURS.update(ours)
        CUBES.clear()
        CUBES.update(cubes)
        VOLUMES.clear()
        VOLUMES.update(of)
        THIN.clear()
        THIN.update(thin)
        if log is not None and engine:
            body = max(engine, key=lambda b: max(engine[b], ours.get(b, 0)))
            log(
                f"ClearFEA's count from the surface mesh: largest {ours.get(body, 0):,} "
                f"(body {body}; the engine's {engine[body]:,})"
            )
            if thin:
                body = max(thin, key=lambda b: thin[b])
                log(
                    f"ClearFEA's count of the walls thinner than their triangles: largest "
                    f"{thin[body]:,} (body {body}; the engine's {engine.get(body, 0):,})"
                )
        if not SUGGESTING[0]:
            return engine
        # The engine tries sizes that would fit: a count ClearFEA's own rules put over the limit
        # does not fit by the engine's count alone.
        out = dict(engine)
        for body, n in engine.items():
            if body in of:
                w = integral(of[body], kernel[body])
                if w is not None:
                    out[body] = max(int(n), least(cubes[body], w))
            out[body] = max(int(out[body]), thin.get(body, 0))
        return out

    return surface_estimates


def _arguments(check: Callable[..., Any], args: tuple, kwargs: dict) -> dict[str, Any]:
    """The engine's ``check_surface`` arguments by name; empty where they do not bind (a stand-in
    in a test)."""
    try:
        bound = inspect.signature(check).bind(*args, **kwargs)
    except (TypeError, ValueError):
        return {}
    bound.apply_defaults()
    return dict(bound.arguments)


def whole_model(
    check: Callable[..., dict[int, int]],
    limit: int,
    error: Callable[[str, list[dict[str, Any]]], Exception],
    body_rows: Callable[[dict[int, int], dict[str, Any]], list[dict[str, Any]]] | None = None,
    body_message: Callable[[list[dict[str, Any]]], str] | None = None,
    integral: Callable[[list[int], float], int | None] | None = None,
    kernel: Callable[[list[int]], float] | None = None,
    log: Callable[[str], None] | None = None,
) -> Callable[..., dict[int, int]]:
    """The engine's ``check_surface``, then ClearFEA's counts before the volume mesh (ADR-270,
    ADR-274). Each body's count is the smaller of its two (`least`, the size-weighted one from
    ``integral``, `weighted_count`, given ``kernel``, the kernel's volume of a body's volumes),
    made only where it could pass a limit: the count by one size alone, times
    `ELEMENTS_PER_MEAN_SIZE_CUBED_BESIDE`, is an upper bound of it.

    - A body whose count passes the engine's per-body limit (``cap_tets``) by `LEAST_MARGIN`, or
      whose count as a wall thinner than its triangles (`THIN`, M20.47) passes the limit itself,
      stops the job with ``error`` and the engine's own rows for it (``body_rows``,
      ``body_message``), each marked `CLEARFEA_COUNT` (and `THIN_WALL` where the thin count
      refused it), so that M20.25's retries and the words follow as for the engine's.
    - Then the whole model against ``limit``, the most elements of a whole mesh. Its bodies by
      ADR-270's count, the smaller of the engine's and ClearFEA's by one size (`OURS`; nothing
      where neither could be made), added up past `MARGIN` times it; or each body by the largest of
      that count, its count before the volume mesh and its count as a thin wall, added up past
      `LEAST_MARGIN` times it: the job stops with one row marking the whole model (`WHOLE_MODEL`),
      its bodies largest first.

    A body over the per-body limit by the engine's count is refused by ``check`` first, so the
    mesh job's retries for one body (M20.25) still come before this. A job of hexahedra is held to
    the engine's count alone: the counts were measured on tetrahedra."""

    def check_surface(*args: Any, **kwargs: Any) -> dict[int, int]:
        counts = check(*args, **kwargs)
        named = _arguments(check, args, kwargs)
        cap = int(named.get("cap_tets") or 0)
        tetrahedra = named.get("element_type", "tetrahedral") == "tetrahedral"
        old = {body: min(int(n), OURS.get(body, 0)) for body, n in counts.items()}
        high = {b: int(ELEMENTS_PER_MEAN_SIZE_CUBED_BESIDE * CUBES.get(b, 0.0)) for b in counts}
        upper = sum(max(old[b], high[b]) for b in counts)
        LEAST.clear()
        WEIGHTED.clear()
        if integral is not None and kernel is not None and tetrahedra:
            for body in counts:
                per_body = cap > 0 and high[body] > LEAST_MARGIN * cap
                if (per_body or upper > LEAST_MARGIN * limit) and VOLUMES.get(body):
                    w = integral(VOLUMES[body], kernel(VOLUMES[body]))
                    if w is not None:
                        LEAST[body] = least(CUBES.get(body, 0.0), w)
                        WEIGHTED[body] = int(ELEMENTS_PER_INVERSE_SIZE_CUBED * w)
            if log is not None and LEAST:
                body = max(LEAST, key=lambda b: LEAST[b])
                log(
                    f"ClearFEA's count before the volume mesh: largest {LEAST[body]:,} (body "
                    f"{body}; by the sizes inside it {WEIGHTED[body]:,}, by its mean size "
                    f"{int(ELEMENTS_PER_MEAN_SIZE_CUBED_BESIDE * CUBES.get(body, 0.0)):,})"
                )
        over = {b: n for b, n in LEAST.items() if cap > 0 and n > LEAST_MARGIN * cap}
        # A wall thinner than its triangles is counted at the fewest elements to a triangle
        # measured: no margin over its limit (M20.47, ADR-284).
        thin = {b: THIN.get(b, 0) for b in counts} if tetrahedra else {}
        walls = {b: n for b, n in thin.items() if cap > 0 and n > cap and n > over.get(b, 0)}
        over.update(walls)
        if over and body_rows is not None and body_message is not None:
            rows = body_rows(over, named)
            for row in rows:
                row[CLEARFEA_COUNT] = True
                if row.get("body") in walls:
                    row[THIN_WALL] = True
            if rows:
                raise error(body_message(rows), rows)
        each = {b: max(old[b], LEAST.get(b, 0), thin.get(b, 0)) for b in counts}
        total = sum(each.values())
        if sum(old.values()) > MARGIN * limit or total > LEAST_MARGIN * limit:
            largest = sorted(each.items(), key=lambda item: -item[1])
            rows = [
                {
                    "body": 0,
                    WHOLE_MODEL: True,
                    "elements": int(total),
                    "cap": int(limit),
                    "bodies": [[int(b), int(n)] for b, n in largest],
                }
            ]
            raise error(
                f"The bodies' counts add up to about {total:,} elements, more than the "
                f"{limit:,} of a whole mesh. No mesh was written.",
                rows,
            )
        return counts

    return check_surface


def before_surface(
    build: Callable[..., Any],
    sizes_of: Callable[..., dict[int, tuple[float, float, bool]]],
    faces_of: Callable[[list[int]], tuple[dict[int, float], dict[int, list[int]]]],
    cap: int,
    error: Callable[[str, list[dict[str, Any]]], Exception],
    body_rows: Callable[[dict[int, int], float, float, int], list[dict[str, Any]]],
    body_message: Callable[[list[dict[str, Any]]], str],
    log: Callable[[str], None] | None = None,
    tried: Callable[[dict[int, int], float], dict[int, int]] | None = None,
) -> Callable[..., Any]:
    """The engine's ``build_fields``, then each body's triangles foretold from the sizes proximity
    capture gives its faces (`foretold`; ``sizes_of`` is the engine's ``proximity_sizes``,
    ``faces_of`` each face's area and the bodies the mesher meshes that it bounds), before the
    surface mesh is made (M20.47, ADR-284). A body whose faces would get more triangles than
    `BEFORE_SURFACE_MARGIN` times ``cap``, the per-body limit in tetrahedra, is refused there with
    ``error`` and the engine's own rows for it (``body_rows``: the counts, the largest and smallest
    size, the order), marked `CLEARFEA_COUNT` and `BEFORE_SURFACE`: the engine counts a body at no
    fewer elements than its triangles, so it would refuse it once its surface mesh were made,
    which on a thin wall's two large faces took minutes. M20.25's retries follow as for the
    engine's refusal. A job of hexahedra, a job without proximity capture, and the bodies of
    inflation layers once they are made (``volume_map``) are left as they are.

    ``tried`` is handed the triangles foretold and the growth, and gives the bodies this try would
    mesh over the limit again with their fewest tetrahedra (`again`, M20.58): they are refused here
    in the same way, with that count, before a surface mesh that would only make the try before's
    mesh again."""

    def build_fields(*args: Any, **kwargs: Any) -> Any:
        notes = build(*args, **kwargs)
        named = _arguments(build, args, kwargs)
        settings = named.get("settings")
        pairs = named.get("proximity") or []
        # Bodies replaced by inflation layers and their core are counted after their surface mesh,
        # as before: their faces are no longer the bodies'.
        if settings is None or not pairs or cap <= 0 or named.get("volume_map"):
            return notes
        gs = settings.global_settings
        if not gs.capture_proximity or gs.element_type != "tetrahedral":
            return notes
        hmax, hmin = float(named["hmax"]), float(named["hmin"])
        sizes = sizes_of(
            pairs,
            set(named["face_tags"]),
            hmax,
            hmin,
            gs.proximity_cells_across,
            named.get("floor"),
            named.get("hmin_free"),
        )
        target = {int(face): float(size) for face, (size, _, _) in sizes.items()}
        if not target:
            return notes
        areas, bodies = faces_of(sorted(target))
        counts = foretold(target, areas, bodies)
        if log is not None and counts:
            body = max(counts, key=lambda b: counts[b])
            log(
                "ClearFEA's count before the surface mesh, of the triangles proximity capture's "
                f"sizes give the faces: largest {counts[body]:,} (body {body})"
            )
        over = {b: n for b, n in counts.items() if n > BEFORE_SURFACE_MARGIN * cap}
        if tried is not None:
            meshed = tried(counts, float(gs.growth_rate))
            if log is not None and meshed:
                log(
                    "ClearFEA's count before the surface mesh: "
                    + "; ".join(
                        f"body {b} would be meshed over the limit again without its narrow gaps, "
                        f"with at least {n:,} tetrahedra"
                        for b, n in sorted(meshed.items())
                    )
                )
            over = {**meshed, **over}
        if over:
            rows = body_rows(over, hmax, min(hmin, min(target.values())), gs.element_order)
            for row in rows:
                row[CLEARFEA_COUNT] = True
                row[BEFORE_SURFACE] = True
            if rows:
                raise error(body_message(rows), rows)
        return notes

    return build_fields


def again(
    real: dict[int, int],
    before: dict[int, int],
    now: dict[int, int],
    bodies: set[int],
    growth: float,
    cap: int,
) -> dict[int, int]:
    """The bodies of ``bodies`` that a try leaving out their gaps narrower than the minimum would
    mesh over ``cap`` again (M20.58, ADR-318), each with the fewest tetrahedra it could then have:
    its real count in the try before (``real``, the engine's count of its volume mesh, which it
    refused), less `TETRAHEDRA_PER_TRIANGLE_LEFT_OUT` over the growth's step for each triangle the
    try takes from its faces (``before`` and ``now``: `foretold`'s triangles of the faces that
    proximity capture sizes, in that try and in this one). A body is named only where that fewest
    is still more than `LEAST_MARGIN` times ``cap``: the margin of every other count made before a
    volume mesh, which also covers the count's scatter from one mesh to the next. On NIST's CTC 04
    such a try took 89 triangles from a body meshed with 1,686,083 tetrahedra against a limit of
    1,000,000, and meshed it with 1,684,512 again after two and a half minutes."""
    step = max(growth, 1.05) - 1.0
    per_triangle = TETRAHEDRA_PER_TRIANGLE_LEFT_OUT / step
    out: dict[int, int] = {}
    for body in sorted(bodies):
        if body not in real or body not in before:
            continue
        taken = max(0, before[body] - now.get(body, 0))
        fewest = int(real[body] - per_triangle * taken)
        if fewest > LEAST_MARGIN * cap:
            out[body] = fewest
    return out


def faces_and_bodies(faces: list[int]) -> tuple[dict[int, float], dict[int, list[int]]]:
    """Each face's area and the bodies it bounds that Gmsh meshes (visible: not a swept body or a
    hidden copy of instanced meshing), from the model in Gmsh."""
    import gmsh

    areas: dict[int, float] = {}
    bodies: dict[int, list[int]] = {}
    for face in faces:
        try:
            areas[face] = float(gmsh.model.occ.getMass(2, face))
        except Exception:  # noqa: BLE001 - a face the kernel cannot size is not counted
            continue
        up, _ = gmsh.model.getAdjacencies(2, face)
        bodies[face] = [int(v) for v in up if gmsh.model.getVisibility(3, int(v))]
    return areas, bodies


def unless_meshed_again(
    verify: Callable[..., Exception],
    again: Callable[[list[dict[str, Any]]], bool],
    log: Callable[[str], None] | None = None,
) -> Callable[..., Exception]:
    """The engine's ``verify_suggestion``, which meshes the surface of the body over the limit again
    to say which sizes would fit, skipped where the mesh job meshes the body again anyway
    (``again``: without its narrow gaps or proximity capture, M20.25): its words would not reach
    the user, and it costs a surface mesh, 20 to 25 s on the real parts that met it. Where it is
    tried, ClearFEA's counts take part in what fits (`SUGGESTING`)."""

    def verify_suggestion(err: Exception, *args: Any, **kwargs: Any) -> Exception:
        rows = list(getattr(err, "rows", None) or [])
        if rows and rows[0].get(WHOLE_MODEL):
            # No one body's sizes would make the whole model fit.
            return err
        if rows and again(rows):
            if log is not None:
                log("The mesh job meshes this body again: the sizes that would fit are not tried")
            return err
        SUGGESTING[0] = True
        try:
            return verify(err, *args, **kwargs)
        finally:
            SUGGESTING[0] = False

    return verify_suggestion


def install(
    part_cap: Any,
    limit: int,
    again: Callable[[list[dict[str, Any]]], bool] | None = None,
    *,
    count: bool = True,
) -> None:
    """ClearFEA's counts beside the engine's (`counted`), each body and the whole model held to
    their limits from them (`whole_model`), on the engine's module ``part_cap``, where ``count``
    (`applies`); and the engine's suggestion skipped where the mesh job meshes the body again
    (`unless_meshed_again`). The engine's functions look these up on the module, so its check
    sees them."""

    def log(text: str) -> None:
        emit("log", level="info", text=text)

    if count:
        part_cap.surface_estimates = counted(
            part_cap.surface_estimates, part_cap._volumes, part_cap._body_of, log, _extended
        )

        def body_rows(over: dict[int, int], named: dict[str, Any]) -> list[dict[str, Any]]:
            return part_cap.over_cap(
                over,
                int(named["cap_tets"]),
                int(named["order"]),
                str(named["element_type"]),
                float(named["hmax"]),
                float(named["hmin"]),
                named.get("names"),
                placed=part_cap._placed(named.get("instances")),
            )

        part_cap.check_surface = whole_model(
            part_cap.check_surface,
            limit,
            part_cap.PartCapError,
            body_rows,
            lambda rows: part_cap.message(rows, "estimate"),
            lambda vs, volume: weighted_count(vs, volume, _largest()),
            _kernel_volume,
            log,
        )
    if again is not None:
        part_cap.verify_suggestion = unless_meshed_again(part_cap.verify_suggestion, again, log)


def _kernel_volume(volumes: list[int]) -> float:
    """The kernel's volume of ``volumes`` added up; zero where it gives none."""
    import gmsh

    total = 0.0
    for v in volumes:
        try:
            total += float(gmsh.model.occ.getMass(3, v))
        except Exception:  # noqa: BLE001 - no volume: no count
            return 0.0
    return total


def _extended() -> bool:
    """Whether Gmsh carries sizes in from the faces ("Extend sizes from boundary"), which the
    engine turns off only to try what would fit."""
    import gmsh

    return bool(gmsh.option.getNumber("Mesh.MeshSizeExtendFromBoundary"))
