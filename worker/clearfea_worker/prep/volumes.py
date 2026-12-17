# SPDX-License-Identifier: AGPL-3.0-or-later
"""Each body's meshed volume held to its geometry's (M20.39, ADR-269). Physics-critical.

A mesh whose elements do not fill the body they mesh, or fill more than it, gives a wrong
answer whatever its elements' quality: the stiffness, the mass and the heat a body carries are
its volume's. M20.18a found a thin tube whose mesh held 29 percent more than the tube, every
element on a warn row and none on a fail row, so the mesh passed with WARN and a run on it would
have solved. Nothing in the mesh job compared the two.

The mesh job now measures each body's mesh (`body_volumes`, the one read of the Gmsh session
here: every element's Jacobian determinant integrated with a rule exact for its shape, so a
curved 10-node tetrahedron and a curved 20-node hexahedron count as they are curved), records how
far it is from the body's volume in ``topology.json`` (`differences`, ``MeshBody.volumeError``)
and refuses the mesh when any body is farther than `VOLUME_LIMIT` (`refusal`). Everything after
`body_volumes` is pure.
"""

from __future__ import annotations

import math
from types import ModuleType
from typing import Any

import numpy as np

from ..meshing.mesher import MeshFailure
from . import evidence

#: The largest difference between a body's meshed volume and its geometry's, as a share of the
#: geometry's, that a finished mesh may have (ADR-269). Chosen from the measured differences of
#: every mesh of the verification cases, the examples, the engine corpus, the pilot models, the
#: families of generated parts and the files from outside the project.
VOLUME_LIMIT = 0.005

#: Gmsh's integration rule for each volume element type: exact for its Jacobian determinant. A
#: 4-node tetrahedron's is constant, an 8-node hexahedron's of degree 2 in each direction, a
#: 10-node tetrahedron's a cubic and a 20-node hexahedron's of degree 5 in each direction.
RULES = {4: "Gauss1", 5: "Gauss3", 11: "Gauss3", 17: "Gauss5"}

#: Integration points measured at once (`body_volumes`): about 72 MB of Jacobians.
POINTS_PER_SLICE = 1_000_000

#: The largest curvature angle, in whole degrees, at which straight edges on a round section
#: lose no more than `VOLUME_LIMIT` of it: 1 - sin t / t, about t^2 / 6, so t = sqrt(6 x limit).
#: The angle a linear mesh's refusal names; ClearFEA's own finer mesh aims lower (ADR-272).
LINEAR_ANGLE = math.floor(math.degrees(math.sqrt(6 * VOLUME_LIMIT)))
#: The same on a sphere, curved both ways (ADR-272): a flat triangle whose edges span t of it lies
#: on average t^2 / 8 of the radius inside it, so a ball loses 3 t^2 / 8 of itself, twice and a
#: quarter a round bar's, and t = sqrt(8 x limit / 3). A ball of 10 mm meshed at 9 degrees lost
#: 0.90 percent, at 6 degrees 0.40.
SPHERE_ANGLE = math.floor(math.degrees(math.sqrt(8 * VOLUME_LIMIT / 3)))


def body_volumes(gmsh: ModuleType) -> dict[int, float]:
    """Each body's volume as its mesh in the Gmsh session holds it, in the model's units cubed:
    the sum over its elements of the Jacobian determinant integrated over the element, signed, so
    an element turned inside out takes its volume away and two that overlap count twice.

    The Jacobians are made here from the element type's basis gradients and the nodes, a slice of
    `POINTS_PER_SLICE` integration points at a time: Gmsh's own `getJacobians` returns every
    point's Jacobian, coordinates and determinant at once, about 5 kB per 20-node hexahedron."""
    tags, coords, _ = gmsh.model.mesh.getNodes()
    tags = np.asarray(tags, dtype=np.int64)
    xyz = np.asarray(coords, dtype=np.float64).reshape(-1, 3)
    order = np.argsort(tags)
    tags, xyz = tags[order], xyz[order]
    volumes: dict[int, float] = {}
    for _, body in sorted(gmsh.model.getEntities(3)):
        total = 0.0
        for kind in gmsh.model.mesh.getElementTypes(3, body):
            kind = int(kind)
            if kind not in RULES:
                raise ValueError(f"body {body} holds elements of Gmsh type {kind}")
            points, weights = gmsh.model.mesh.getIntegrationPoints(kind, RULES[kind])
            _, grads, _ = gmsh.model.mesh.getBasisFunctions(kind, points, "GradLagrange")
            w = np.asarray(weights, dtype=np.float64)
            # Point, node, derivative along each reference direction.
            gradients = np.asarray(grads, dtype=np.float64).reshape(len(w), -1, 3)
            _, nodes = gmsh.model.mesh.getElementsByType(kind, body)
            nodes = np.asarray(nodes, dtype=np.int64).reshape(-1, gradients.shape[1])
            step = max(1, POINTS_PER_SLICE // len(w))
            for start in range(0, len(nodes), step):
                x = xyz[np.searchsorted(tags, nodes[start : start + step])]
                jacobians = np.einsum("enj,pnk->epjk", x, gradients)
                total += float((np.linalg.det(jacobians) @ w).sum())
        volumes[int(body)] = total
    return volumes


# ---- everything below is pure -------------------------------------------------------------------


def differences(meshed: dict[int, float], geometry: dict[int, float]) -> dict[int, float]:
    """Each body's (meshed - geometry) / geometry. A body whose geometry has no volume to measure
    against, or whose mesh could not be measured, gets NaN, which `off_limit` refuses."""
    out: dict[int, float] = {}
    for body, volume in meshed.items():
        reference = geometry.get(body)
        if reference is None or not reference > 0 or not math.isfinite(volume):
            out[body] = math.nan
        else:
            out[body] = (volume - reference) / reference
    return out


def off_limit(rows: list[dict[str, Any]], limit: float = VOLUME_LIMIT) -> list[dict[str, Any]]:
    """The body rows (MeshBody, as JSON) whose volume differs from the geometry's by more than
    ``limit``, or could not be measured; a row without ``volumeError`` (a mesh made before this
    check) is not held."""
    return [r for r in rows if "volumeError" in r and not abs(float(r["volumeError"])) <= limit]


def percent(error: float) -> str:
    """A difference as a share in percent, in words: '28.8 % more' or '1.1 % less'."""
    if not math.isfinite(error):
        return "a volume that could not be measured"
    share = 100 * abs(error)
    digits = 2 if share < 10 else 1
    return f"{share:.{digits}f} % {'more' if error > 0 else 'less'}"


def log_line(rows: list[dict[str, Any]]) -> str | None:
    """The job log's line: the largest difference of any body, with its body."""
    held = [r for r in rows if "volumeError" in r]
    if not held:
        return None

    def size(row: dict[str, Any]) -> float:
        error = float(row["volumeError"])
        return abs(error) if math.isfinite(error) else math.inf

    worst = max(held, key=size)
    error = float(worst["volumeError"])
    if not math.isfinite(error):
        return f"Mesh volume against the geometry's: body {worst['tag']} could not be measured"
    return (
        f"Mesh volume against the geometry's: the largest difference is {100 * abs(error):.3g} % "
        f"(body {worst['tag']}; the limit is {100 * VOLUME_LIMIT:g} %)"
    )


def _named(row: dict[str, Any], names: dict[int, str]) -> str:
    tag = int(row["tag"])
    name = names.get(tag)
    return f"body {tag} ({name})" if name else f"body {tag}"


def refusal(
    rows: list[dict[str, Any]], names: dict[int, str], order: int, limit: float = VOLUME_LIMIT
) -> MeshFailure | None:
    """The mesh job's refusal of a mesh with a body whose volume is off by more than ``limit``
    (the user's: a finer mesh is what makes it right), or None. ``rows``: the summary's body rows
    (MeshBody, as JSON); ``names``: the bodies' names in the file; ``order``: the elements'."""
    off = off_limit(rows, limit)
    if not off:
        return None
    said = "; ".join(
        f"{_named(r, names)} holds {percent(float(r['volumeError']))} than its geometry"
        for r in off[:5]
    )
    if len(off) > 5:
        said += f"; and {len(off) - 5} more bodies"
    linear = order == 1
    message = (
        f"The mesh does not follow the geometry: {said}, where a mesh may differ from its "
        f"geometry's volume by {100 * limit:g} % at most. Elements do not follow a body's faces "
        "where a wall or a gap is thinner than the elements across it, or where a curved face is "
        "too coarse for elements with straight edges ("
        + ("which linear elements are" if linear else "quadratic elements that could not be curved")
        + "). Make the mesh finer there: a local size of about the wall's thickness on the body "
        "or on the faces of its thin walls, or a smaller mesh size or curvature angle"
        + (
            f" (a curvature angle of {LINEAR_ANGLE} degrees or less on round faces, "
            f"{SPHERE_ANGLE} or less on spherical ones), or quadratic elements."
            if linear
            else "."
        )
    )
    for r in off:
        proximity = r.get("proximity")
        if proximity:
            message += f" {_named(r, names)[0].upper()}{_named(r, names)[1:]}: {proximity['text']}"
    return MeshFailure(
        "user_fault",
        "mesh_volume_off",
        message,
        evidence.volume_off((int(r["tag"]) for r in off), order),
    )
