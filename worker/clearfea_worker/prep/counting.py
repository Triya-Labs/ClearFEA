# SPDX-License-Identifier: AGPL-3.0-or-later
"""ClearFEA's own count of each body before its volume mesh is made (M20.40, ADR-270).

The engine refuses a body over its per-body limit (`meshing.ENGINE_TETS_PER_BODY`) twice: from the
body's surface mesh, before the volume mesh, and on the real count once the volume mesh is made.
Its count from the surface mesh is the smaller of two formulas, so that it never refuses a mesh
that fits, and on real parts with many small features it is far below the real count: a NIST
part of 517 faces was counted at 793,500 and meshed with 1,686,083, so the refusal came only
after the volume mesh, five to six minutes into the job with the mesh job's retries (M20.25).

This module counts each body again from the same surface mesh, with a rule of ClearFEA's own
(`at_least`): the body's volume filled with elements of the size its surface mesh has on
average, averaged so that a face's share follows its area and the inverse of its triangles'
size. Fitted on the parts of the robustness tests that mesh or pass the limit, it is held below
every real count measured, so a body it puts over the limit is over it for certain. The engine's
check then sees the larger of the two counts (`counted`): a body over the limit by ClearFEA's
count is refused before its volume mesh, and the mesh job's retries without narrow gaps and
without proximity capture start from there, each a surface mesh long instead of a volume mesh.

A model whose bodies each fit but whose counts add up past the limit of the whole mesh
(`meshing.mesher.MAX_ELEMENTS`) is refused there too (`whole_model`), where it was refused only
once every body was meshed. Pure but for `surface_facts`, which reads the surface mesh in Gmsh.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Iterable
from typing import Any

from .child import emit

#: Tetrahedra per cube of the mean size the surface mesh gives a body, below every real count
#: measured (ADR-270): on the first mesh of 43 bodies at a new simulation's defaults (NIST and
#: MFCAD files of the robustness tests, a corpus part, generated parts, test models, drilled blocks
#: and a cube with fine sizes on its faces) the real count was 3.97 to 13.9 times the volume over
#: that size cubed, 5.5 in the middle. Gmsh fills a body with the sizes of its surface, carried in
#: from its faces, so a body is never much coarser inside than its surface on average; it is often
#: much finer, where a few small features set fine sizes deep into it, which is what the engine's
#: own count misses.
ELEMENTS_PER_MEAN_SIZE_CUBED = 3.5

#: The mark of a refusal of the whole model in the rows the engine passes on (`whole_model`).
WHOLE_MODEL = "wholeModel"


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


def at_least(volume: float, faces: Iterable[tuple[float, int]]) -> int:
    """The elements a body of ``volume`` whose surface mesh is ``faces`` (each face's area and
    number of triangles) gets at least: its volume over the mean size cubed, times
    `ELEMENTS_PER_MEAN_SIZE_CUBED`. Zero when there is nothing to count from."""
    size = mean_size(list(faces))
    if size is None or volume <= 0:
        return 0
    return int(ELEMENTS_PER_MEAN_SIZE_CUBED * volume / size**3)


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


def counted(
    estimates: Callable[..., dict[int, int]],
    volumes: Callable[[Any], list[int]],
    owners: Callable[[Any], dict[int, int]],
    log: Callable[[str], None] | None = None,
) -> Callable[..., dict[int, int]]:
    """The engine's ``surface_estimates`` with each body's count raised to ClearFEA's own
    (`at_least`) where that is larger. ``volumes`` and ``owners`` are the engine's own lists of
    the volumes it meshes (copies it places hidden) and of the body each volume belongs to."""

    def surface_estimates(
        volume_map: dict[int, list[int]] | None = None,
        hmax: float | None = None,
        growth: float = 1.5,
        only: Iterable[int] | None = None,
        instances: Any = None,
    ) -> dict[int, int]:
        engine = estimates(volume_map, hmax, growth, only, instances)
        owner = owners(volume_map)
        chosen = sorted(set(only)) if only is not None else volumes(instances)
        ours: dict[int, int] = {}
        for v, (volume, faces) in surface_facts(chosen).items():
            body = owner.get(v, v)
            ours[body] = ours.get(body, 0) + at_least(volume, faces)
        raised = {body: max(n, ours.get(body, 0)) for body, n in engine.items()}
        if log is not None and raised:
            body = max(raised, key=lambda b: raised[b])
            log(
                f"ClearFEA's count from the surface mesh: largest {ours.get(body, 0):,} "
                f"(body {body}; the engine's {engine[body]:,})"
            )
        return raised

    return surface_estimates


def whole_model(
    check: Callable[..., dict[int, int]],
    limit: int,
    error: Callable[[str, list[dict[str, Any]]], Exception],
) -> Callable[..., dict[int, int]]:
    """The engine's ``check_surface``, then the bodies' counts added up against ``limit``, the
    most elements of a whole mesh: past it the job stops before the volume mesh with ``error``
    (the engine's PartCapError), whose one row marks the whole model (`WHOLE_MODEL`) and lists
    the bodies largest first. A body over the per-body limit is refused by ``check`` first, so
    the mesh job's retries for one body (M20.25) still come before this."""

    def check_surface(*args: Any, **kwargs: Any) -> dict[int, int]:
        counts = check(*args, **kwargs)
        total = sum(counts.values())
        if total > limit:
            largest = sorted(counts.items(), key=lambda item: -item[1])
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
                f"The bodies' counts add up to at least {total:,} elements, more than the "
                f"{limit:,} of a whole mesh. No mesh was written.",
                rows,
            )
        return counts

    return check_surface


def unless_meshed_again(
    verify: Callable[..., Exception],
    again: Callable[[list[dict[str, Any]]], bool],
    log: Callable[[str], None] | None = None,
) -> Callable[..., Exception]:
    """The engine's ``verify_suggestion``, which meshes the surface of the body over the limit again
    to say which sizes would fit, skipped where the mesh job meshes the body again anyway
    (``again``: without its narrow gaps or proximity capture, M20.25): its words would not reach
    the user, and it costs a surface mesh, 20 to 25 s on the real parts that met it."""

    def verify_suggestion(err: Exception, *args: Any, **kwargs: Any) -> Exception:
        rows = list(getattr(err, "rows", None) or [])
        if rows and rows[0].get(WHOLE_MODEL):
            # No one body's sizes would make the whole model fit.
            return err
        if rows and again(rows):
            if log is not None:
                log("The mesh job meshes this body again: the sizes that would fit are not tried")
            return err
        return verify(err, *args, **kwargs)

    return verify_suggestion


def install(
    part_cap: Any, limit: int, again: Callable[[list[dict[str, Any]]], bool] | None = None
) -> None:
    """ClearFEA's counts in the engine's per-body check (`counted`) and the whole model's
    (`whole_model`), on the engine's module ``part_cap``, and its suggestion skipped where the mesh
    job meshes the body again (`unless_meshed_again`). Its check and the check of its fail-fast
    pre-check of a large assembly both look these up on the module, so both see them."""

    def log(text: str) -> None:
        emit("log", level="info", text=text)

    part_cap.surface_estimates = counted(
        part_cap.surface_estimates, part_cap._volumes, part_cap._body_of, log
    )
    part_cap.check_surface = whole_model(part_cap.check_surface, limit, part_cap.PartCapError)
    if again is not None:
        part_cap.verify_suggestion = unless_meshed_again(part_cap.verify_suggestion, again, log)
