# SPDX-License-Identifier: AGPL-3.0-or-later
"""ClearFEA's own count of each body before its volume mesh is made (M20.40, ADR-270).

The engine refuses a body over its per-body limit (`meshing.ENGINE_TETS_PER_BODY`) twice: from the
body's surface mesh, before the volume mesh, and on the real count once the volume mesh is made.
A model whose bodies each fit was meshed whole, and only then refused if the whole mesh passed
its limit (`meshing.mesher.MAX_ELEMENTS`), minutes into the job.

This module counts each body again from the same surface mesh, with a rule of ClearFEA's own
(`at_least`): the body's volume filled with elements of the size its surface mesh has on
average, averaged so that a face's share follows its area and the inverse of its triangles'
size. Neither count is under the real count on every body: the engine's is far under it where a
few small features set fine sizes deep into a body (a NIST part of 517 faces counted at 793,500
and meshed with 1,686,083) and over it on a few parts; ClearFEA's is over it where fine sizes sit
in a skin over a coarse core (grooves, threads; the second reading of ADR-270 measured up to 1.21
times the real count). Both were over it on one body only, a plate grooved on one face, and the
smaller of the two by 1.085 times. So no body is refused by ClearFEA's count (`counted` leaves
the engine's check its own count and keeps ClearFEA's beside it), and the whole model is held to
its limit from the surface meshes by the smaller of the two counts of each body, added up, and
refused only past the limit by a margin above that (`whole_model`, `WHOLE_MODEL_MARGIN`).

The rule holds where it was measured (`applies`): the sizing set at a growth of at most the
Mechanical preset's, Gmsh's Delaunay mesher, and no local size of any kind; elsewhere the whole
model is held to its limit once meshed, as before. Pure but for `surface_facts`, which reads the
surface mesh in Gmsh, and `counted`, which asks Gmsh whether sizes are carried in from the faces.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Iterable
from typing import Any

from .child import emit
from .sizing import PRESETS, GlobalSizes

#: Tetrahedra per cube of the mean size the surface mesh gives a body (ADR-270): on the first mesh
#: of 46 bodies at a new simulation's defaults (NIST and MFCAD files of the robustness tests, a
#: corpus part, generated parts, test models, drilled blocks) the real count was 3.97 to 84 times
#: the volume over that size cubed, 5.5 in the middle; a body with a fine skin over a coarse core
#: (grooves on its faces) came to 2.8, so the count is used only as the smaller of two
#: (`whole_model`).
ELEMENTS_PER_MEAN_SIZE_CUBED = 3.5

#: How far past the whole mesh's limit the bodies' counts must add up before the volume mesh for
#: the model to be refused there (`whole_model`): the smaller of the two counts of a body was at
#: most 1.085 times its real count on every body measured (ADR-270).
WHOLE_MODEL_MARGIN = 1.25

#: The mark of a refusal of the whole model in the rows the engine passes on (`whole_model`).
WHOLE_MODEL = "wholeModel"

#: The largest growth the rule was measured at: the Mechanical preset's (the Nonlinear preset's is
#: smaller, and a smaller growth only makes a body finer inside).
MEASURED_GROWTH = PRESETS["mechanical"].growth

#: ClearFEA's own count of each body from the last surface mesh `counted` read, by body, which the
#: whole model is held to beside the engine's (`whole_model`).
OURS: dict[int, int] = {}


def applies(sizes: GlobalSizes, local_sizes: bool) -> bool:
    """Whether ClearFEA's count is used in the mesh job: where it was measured to stay under the
    real count (ADR-270). Not in a setup without the sizing set (Gmsh's own growth of 1.8), not
    at a custom growth above the Mechanical preset's, not with the frontal or HXT mesher, and not
    with any local size (on faces, edges, vertices or bodies, edge divisions, regions or gaps)."""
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
    extended: Callable[[], bool] | None = None,
) -> Callable[..., dict[int, int]]:
    """The engine's ``surface_estimates``, its counts unchanged, with ClearFEA's own count of each
    body (`at_least`) kept in `OURS` and logged beside the engine's. ``volumes`` and ``owners``
    are the engine's own lists of the volumes it meshes (copies it places hidden) and of the body
    each volume belongs to; ``extended`` says whether Gmsh carries sizes in from the faces
    (always, if not given): where it does not, nothing is counted."""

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
            # the inside is at the global size, which the rule does not count.
            return engine
        owner = owners(volume_map)
        chosen = sorted(set(only)) if only is not None else volumes(instances)
        ours: dict[int, int] = {}
        for v, (volume, faces) in surface_facts(chosen).items():
            body = owner.get(v, v)
            ours[body] = ours.get(body, 0) + at_least(volume, faces)
        OURS.clear()
        OURS.update(ours)
        if log is not None and engine:
            body = max(engine, key=lambda b: max(engine[b], ours.get(b, 0)))
            log(
                f"ClearFEA's count from the surface mesh: largest {ours.get(body, 0):,} "
                f"(body {body}; the engine's {engine[body]:,})"
            )
        return engine

    return surface_estimates


def whole_model(
    check: Callable[..., dict[int, int]],
    limit: int,
    error: Callable[[str, list[dict[str, Any]]], Exception],
) -> Callable[..., dict[int, int]]:
    """The engine's ``check_surface``, then the bodies' counts added up against ``limit``, the most
    elements of a whole mesh, each body counted by the smaller of the engine's count and
    ClearFEA's (`OURS`; nothing where ClearFEA could not count it): past `WHOLE_MODEL_MARGIN`
    times it the job stops before the volume mesh with ``error`` (the engine's PartCapError),
    whose one row marks the whole model (`WHOLE_MODEL`) and lists the bodies largest first. A
    body over the per-body limit is refused by ``check`` first, so the mesh job's retries for one
    body (M20.25) still come before this."""

    def check_surface(*args: Any, **kwargs: Any) -> dict[int, int]:
        counts = check(*args, **kwargs)
        least = {body: min(int(n), OURS.get(body, 0)) for body, n in counts.items()}
        total = sum(least.values())
        if total > WHOLE_MODEL_MARGIN * limit:
            largest = sorted(least.items(), key=lambda item: -item[1])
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
    part_cap: Any,
    limit: int,
    again: Callable[[list[dict[str, Any]]], bool] | None = None,
    *,
    count: bool = True,
) -> None:
    """ClearFEA's counts beside the engine's (`counted`) and the whole model held to its limit
    from them (`whole_model`), on the engine's module ``part_cap``, where ``count`` (`applies`);
    and the engine's suggestion skipped where the mesh job meshes the body again
    (`unless_meshed_again`). The engine's functions look these up on the module, so its check
    sees them."""

    def log(text: str) -> None:
        emit("log", level="info", text=text)

    if count:
        part_cap.surface_estimates = counted(
            part_cap.surface_estimates, part_cap._volumes, part_cap._body_of, log, _extended
        )
        part_cap.check_surface = whole_model(part_cap.check_surface, limit, part_cap.PartCapError)
    if again is not None:
        part_cap.verify_suggestion = unless_meshed_again(part_cap.verify_suggestion, again, log)


def _extended() -> bool:
    """Whether Gmsh carries sizes in from the faces ("Extend sizes from boundary"), which the
    engine turns off only to try what would fit."""
    import gmsh

    return bool(gmsh.option.getNumber("Mesh.MeshSizeExtendFromBoundary"))
