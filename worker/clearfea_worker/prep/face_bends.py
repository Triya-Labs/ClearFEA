# SPDX-License-Identifier: AGPL-3.0-or-later
"""How sharply a face bends that is no cylinder, sphere or torus (M24.39, ADR-412), for the estimate
of a mesh before it is made.

Curvature capture sizes the elements on a curved face by its radius at each place, so a cone, a
surface of revolution or a free-form fillet holds as many elements as its bends ask for, and
`TopologyFace.radius` has no radius for these. A face meshed at an angle a per element has about
the integral of (k / a)^2 over its area in elements, where k is the larger principal curvature, so
one radius stands for the whole face: one over the root mean square of k over its area. The
tightest bend alone would count a wide face with one sharp corner as if it were sharp all over.
"""

import math
from types import ModuleType

#: The points of a face's parameter range, per direction, at which its curvature is read.
SAMPLES = 12
#: A face whose bend is above this many times the model's size meshes as a flat one.
FLAT = 100.0


def bend_radius(gmsh: ModuleType, tag: int, size: float) -> float | None:
    """The radius that stands for the bends of face ``tag`` of the model loaded in Gmsh, by the
    points of a grid over its parameter range that lie on the face; None where it is flat, or as
    good as flat against the model's ``size``."""
    low, high = gmsh.model.getParametrizationBounds(2, tag)
    grid = [
        (
            float(low[0]) + (float(high[0]) - float(low[0])) * (i + 0.5) / SAMPLES,
            float(low[1]) + (float(high[1]) - float(low[1])) * (j + 0.5) / SAMPLES,
        )
        for i in range(SAMPLES)
        for j in range(SAMPLES)
    ]
    # A trimmed face may cover little of its surface's range; one that covers less than the grid
    # can see is read over the whole of it.
    on_face = [uv for uv in grid if gmsh.model.isInside(2, tag, list(uv), True)]
    points = on_face or grid
    uv = [c for point in points for c in point]
    most, least, _, _ = gmsh.model.getPrincipalCurvatures(tag, uv)
    derivatives = gmsh.model.getDerivative(2, tag, uv)
    area = squares = 0.0
    for n in range(len(points)):
        k = max(abs(float(most[n])), abs(float(least[n])))
        ux, uy, uz, vx, vy, vz = (float(d) for d in derivatives[6 * n : 6 * n + 6])
        weight = math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)
        if math.isfinite(k) and math.isfinite(weight):
            area += weight
            squares += weight * k * k
    if area <= 0 or squares <= 0:
        return None
    radius = math.sqrt(area / squares)
    return radius if radius < FLAT * size else None
