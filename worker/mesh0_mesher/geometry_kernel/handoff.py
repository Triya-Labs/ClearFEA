# SPDX-License-Identifier: AGPL-3.0-or-later
"""Hand a kernel shape to gmsh, with a proven map from kernel indices to gmsh tags (KERNEL_API 1). Imports OCP:
worker processes only.

The exchange is an ASCII BREP file. gmsh links its own OpenCASCADE (7.8.1) and the kernel uses 8.0.1, so an OCP
shape is never passed by pointer (`gmsh.model.occ.importShapesNativePointer` would hand an 8.0.1 object to 7.8.1
code).

gmsh numbers the entities of an imported shape in the order it binds them (`_bound_order`): the solids, then every
face, edge and vertex of the shape not bound yet, each in OpenCASCADE's exploration order. For the solids and one
kind of loose piece beside them that is the kernel-index order of shapes.subshapes; where loose pieces of two kinds
are interleaved in the shape (a loose wire after a loose line, a loose face before a loose shell) it is not, and the
map pairs each kernel index with the tag of its place in gmsh's order. That is how gmsh behaves, not something its API
promises, so every hand-off checks it: entity k of the kernel and the gmsh entity it is mapped to must have the same
volume / area / length and the same centre, and the same links: the gmsh entities that bound it must be the ones the map
gives the kernel entity's own faces, edges or vertices (`_unlinked`). Size and centre cannot tell two entities at one
place apart (a solid's face and a loose copy of it, the touching faces of two bodies); their links can. A mismatch
raises HandoffError; nothing downstream may run on an unproven map.
"""
from __future__ import annotations

import math
import os
import tempfile
import time
from typing import Any

from . import _ocp as K
from . import import_brep, shapes

DIMS = {"body": 3, "face": 2, "edge": 1, "vertex": 0}
#: The kinds gmsh binds, one walk of the whole shape each, in this order (`_bound_order`).
_BINDING = ("body", "face", "edge", "vertex")
class HandoffError(RuntimeError):
    """gmsh did not reproduce the kernel's shape entity for entity."""


def _ordered(shape: Any, kind: str, walks: list[tuple[Any, Any]]) -> Any:
    """The shape's entities of a kind, as an indexed shape map, in the order the walks meet them: each walk is
    (container, avoid), a TopExp exploration of the shape for that container that does not go inside `avoid` (None:
    the whole shape), and every container met adds the entities of the kind it holds, depth first, that are not in
    the map yet."""
    want = shapes.KINDS[kind]
    m = K.shape_map()
    for container, avoid in walks:
        ex = K.TopExp_Explorer(shape, container) if avoid is None else K.TopExp_Explorer(shape, container, avoid)
        while ex.More():
            K.TopExp.MapShapes_s(ex.Current(), want, m)
            ex.Next()
    return m


def _kernel_order(shape: Any, kind: str) -> Any:
    """The order shapes.subshapes numbers a kind by, worked out here again from its rule, so that the map does not
    rest on the list it checks: the solids, then the shells in no solid, the faces in no shell, the wires in no face,
    the lines in no wire and the points in no line, as far as the kind."""
    levels = [K.TopAbs_SOLID, K.TopAbs_SHELL, K.TopAbs_FACE, K.TopAbs_WIRE, K.TopAbs_EDGE, K.TopAbs_VERTEX]
    last = levels.index(shapes.KINDS[kind])
    return _ordered(shape, kind, [(c, levels[i - 1] if i else None) for i, c in enumerate(levels[: last + 1])])


def _bound_order(shape: Any, kind: str) -> Any:
    """The order gmsh binds a kind in on import, which is the order of its tags. gmsh 4.15's
    OCC_Internals::_multiBind walks the whole shape four times, for its solids, faces, edges and vertices, and binds
    each one it has not bound yet with what it holds through its shells, wires and edges, depth first. So a loose wire's
    lines and a loose line take their tags in the order the shape holds them, where the kernel numbers every loose
    wire's lines before any loose line, and a loose face and a loose shell's faces likewise (M20.57). A point held by a
    face directly, a line directly in a face or a face directly in a solid is bound in a later walk, which this order
    does not follow; no file read so far holds one, and such a model is refused by the comparison or the links."""
    return _ordered(shape, kind, [(shapes.KINDS[k], None) for k in _BINDING[: _BINDING.index(kind) + 1]])


#: Each kind whose links are proved, and the kind that bounds it (`_unlinked`).
_LINKS = (("body", "face"), ("face", "edge"), ("edge", "vertex"))


def _unlinked(gmsh: Any, subs: dict[str, list[Any]], tags: dict[str, list[int]], kinds: tuple[str, ...]) -> str | None:
    """The first kernel entity of `kinds` whose gmsh entity is bounded by other gmsh entities than the map gives the
    kernel entity's own faces (a body), edges (a face) or vertices (an edge), in words; None where every one agrees.
    Two entities at one place with one size (a face of a solid and a loose copy of it, the touching faces of two
    bodies, a sketch's point on a corner of the part) pass the comparison of size and centre whichever way they are
    paired; their links tell them apart. Needs the gmsh model synchronized."""
    index = {}
    for kind, entities in subs.items():
        m = K.shape_map()
        for e in entities:
            m.Add(e)
        index[kind] = m
    for kind, lower in _LINKS:
        if kind not in kinds:
            continue
        dim, want = DIMS[kind], shapes.KINDS[lower]
        for k, (sub, tag) in enumerate(zip(subs[kind], tags[kind]), start=1):
            held = K.shape_map()
            K.TopExp.MapShapes_s(sub, want, held)
            mapped = {tags[lower][index[lower].FindIndex(held.FindKey(i)) - 1] for i in range(1, held.Extent() + 1)}
            bound = {int(t) for t in gmsh.model.getAdjacencies(dim, tag)[1]}
            if mapped != bound:
                return (f"{kind} {k} of the kernel is gmsh {kind} {tag} by size and centre, but gmsh {kind} {tag} is "
                        f"bounded by {lower} tags {sorted(bound)[:8]} where the map gives {sorted(mapped)[:8]}")
    return None


def _gmsh_measure(gmsh: Any, dim: int, tag: int, zero: float) -> tuple[float, list[float]]:
    """(size, centre) of a gmsh entity. zero: lengths at or below it mean "no extent" (a vertex, a pole edge), whose
    centre is the middle of the bounding box (OpenCASCADE pads the box by the entity's tolerance on every side). A face
    or a body is measured whatever its size, as the kernel measures it (M20.37): a face a millionth of the model across
    is below `zero` and was compared as no area against the kernel's area."""
    mass = float(gmsh.model.occ.getMass(dim, tag)) if dim else 0.0
    if mass <= (zero if dim <= 1 else 0.0):
        bb = gmsh.model.occ.getBoundingBox(dim, tag)
        return 0.0, [(bb[0] + bb[3]) / 2, (bb[1] + bb[4]) / 2, (bb[2] + bb[5]) / 2]
    return mass, [float(v) for v in gmsh.model.occ.getCenterOfMass(dim, tag)]


def _kernel_measure(sub: Any, dim: int, zero: float, pole: float) -> tuple[float, list[float]]:
    """(size, centre) of a kernel entity. An edge of length at or below `zero` has no extent and is centred on its
    vertex, and so has an edge the kernel calls degenerated (a pole edge) at or below `pole`, the round-off of the
    comparison. A degenerated edge longer than that is measured by its curve on its face, as gmsh measures it (M20.45):
    the STEP reader closes a gap in a face's boundary next to a near-singular point of its surface with such an edge,
    which has no length in space but whose curve on the face runs across the gap."""
    if dim == 0:
        p = K.BRep_Tool.Pnt_s(K.as_vertex(sub))
        return 0.0, [p.X(), p.Y(), p.Z()]
    mp = shapes.mass_properties(sub, dim)
    if dim == 1 and (mp["mass"] <= zero or (mp["mass"] <= pole and K.BRep_Tool.Degenerated_s(K.as_edge(sub)))):
        p = K.BRep_Tool.Pnt_s(K.as_vertex(shapes.subshapes(sub, "vertex")[0]))
        return 0.0, [p.X(), p.Y(), p.Z()]
    return mp["mass"], mp["centroid"]


def _within_reach(dim: int, a: float, b: float, reach: float) -> bool:
    """Whether two measures of one entity differ by no more than moving its boundary by `reach` (a length) makes them
    differ: a length by reach, an area by 2 reach sqrt(A), a volume by 3 reach V^(2/3). The two OpenCASCADE builds of a
    hand-off integrate the same curve or surface a little differently, by a few units in the last place of the model's
    coordinates; for an entity much smaller than the model that is more than rtol of its own size (an edge of 86 nm
    differed by 1.9e-9 of itself, one of 0.46 nm by 4.4e-8), never more than this. False for NaN. Signs count:
    a negative volume (a body one reader holds inside out) does not agree with the other reader's positive one."""
    big = max(abs(a), abs(b))
    if dim == 1:
        allowed = reach
    elif dim == 2:
        allowed = 2.0 * reach * math.sqrt(big)
    elif dim == 3:
        allowed = 3.0 * reach * big ** (2.0 / 3.0)
    else:
        return a == b
    return abs(a - b) <= allowed


def to_gmsh(shape: Any, verify: tuple[str, ...] = ("body", "face", "edge", "vertex"), rtol: float = 1e-9,
            brep_path: str | None = None) -> dict[str, Any]:
    """Import the shape into the current gmsh model (OpenCASCADE kernel, synchronized for the proof of links).

    Returns {"tags": {"body": [...], "face": [...], "edge": [...], "vertex": [...]} where tags[kind][k - 1] is the
    gmsh tag of kernel index k, "counts", "verified": the kinds compared entity by entity, "max_error": the largest
    relative size error and the largest centre distance (as a fraction of the model diagonal) seen, "seconds",
    "brep_bytes"}.

    verify: the kinds to compare, by size and centre and, for bodies, faces and edges, by links (counts are always
    compared for all four). rtol: relative tolerance on volume /
    area / length, or the size change of the entity's boundary moved by rtol times the model diagonal where that is
    more (_within_reach); centres must agree within rtol times the model diagonal.
    brep_path: keep the exchange file there (the prepared-geometry cache of later PRs); a temporary file otherwise.
    """
    import gmsh

    t0 = time.monotonic()
    subs = {kind: shapes.subshapes(shape, kind) for kind in DIMS}
    if not any(subs.values()):
        raise shapes.KernelError(shapes.NO_GEOMETRY)
    path = brep_path
    if path is None:
        fd, path = tempfile.mkstemp(suffix=".brep", prefix="mesh0_kernel_")
        os.close(fd)
    try:
        shapes.write_brep(shape, path)
        size = os.path.getsize(path)
        t_write = time.monotonic()
        out = import_brep(path)
    finally:
        if brep_path is None:
            try:
                os.unlink(path)
            except OSError:  # pragma: no cover
                pass
    t_import = time.monotonic()
    tags: dict[str, list[int]] = {}
    for kind, dim in DIMS.items():
        seen: dict[int, None] = {}
        for d, t in out:
            if d == dim:
                seen.setdefault(int(t), None)
        # gmsh binds the entities of the solids first, then the pieces outside any solid, and gives each the next free
        # tag; it *returns* them in the order a plain exploration of the shape meets them. The two differ when a piece
        # outside any solid comes before a solid in the file, so the binding order is read from the tags, not from the
        # order returned (M20.32). Kernel index k then takes the tag of the place in that order (`_bound_order`) of the
        # entity the kernel's rule numbers k (`_kernel_order`, M20.57): the same place but where loose pieces of two
        # kinds are interleaved (a loose wire after a loose line). The comparison below and the links after it prove every
        # pair.
        bound = sorted(seen)
        if len(bound) != len(subs[kind]):
            raise HandoffError(f"Kernel to gmsh hand-off: the kernel shape has {len(subs[kind])} "
                               f"{kind if kind != 'body' else 'bodie'}s but gmsh imported {len(bound)}.".replace("vertexs", "vertices"))
        numbered, gmsh_order = _kernel_order(shape, kind), _bound_order(shape, kind)
        places = [gmsh_order.FindIndex(numbered.FindKey(i)) for i in range(1, numbered.Extent() + 1)]
        if gmsh_order.Extent() != len(bound) or len(places) != len(bound) or not all(places):
            raise HandoffError(f"Kernel to gmsh hand-off: the {kind} entities of the kernel shape are not the ones gmsh "
                               "binds, so the import was stopped.")
        tags[kind] = [bound[p - 1] for p in places]
    box = shapes.bbox(shape)
    diag = math.dist(box[:3], box[3:]) or 1.0
    worst_size = worst_centre = 0.0
    for kind in verify:
        dim = DIMS[kind]
        for k, (sub, tag) in enumerate(zip(subs[kind], tags[kind]), start=1):
            # a length / area / volume below 1e-12 of the model's is round-off around zero (a pole edge)
            zero = 1e-12 * diag ** dim
            km, kc = _kernel_measure(sub, dim, zero, rtol * diag)
            gm, gc = _gmsh_measure(gmsh, dim, tag, zero)
            if dim == 1 and km == 0.0 and gm <= rtol * diag:
                # a pole edge the kernel calls degenerated, which gmsh's OpenCASCADE can measure as round-off above
                # `zero` (the apex of a sharp cone: 1.1e-13 m on a 75 mm model): no extent within the centre tolerance
                gm = 0.0
            e_size = abs(km - gm) / max(abs(km), abs(gm), 1e-300) if (km or gm) else 0.0
            e_centre = math.dist(kc, gc) / diag
            # the size within rtol of itself, or within what the centre tolerance makes of it (M20.37)
            size_agrees = e_size <= rtol or _within_reach(dim, km, gm, rtol * diag)
            if not (size_agrees and e_centre <= rtol):   # also catches NaN
                raise HandoffError(
                    f"Kernel to gmsh hand-off: {kind} {k} of the kernel is not gmsh {kind} {tag} "
                    f"(size {km:.12g} vs {gm:.12g}, centres {e_centre * diag:.3g} apart). The entity numbering of the "
                    "two engines does not agree on this geometry, so the import was stopped.")
            worst_size, worst_centre = max(worst_size, e_size), max(worst_centre, e_centre)
    # the links of every pair: a swap of two entities at one place passes the loop above (M20.57 second reading)
    gmsh.model.occ.synchronize()
    wrong = _unlinked(gmsh, subs, tags, verify)
    if wrong is not None:
        raise HandoffError(f"Kernel to gmsh hand-off: {wrong}. The entity numbering of the two engines does not agree "
                           "on this geometry, so the import was stopped.")
    return {"tags": tags, "counts": {"bodies": len(tags["body"]), "faces": len(tags["face"]), "edges": len(tags["edge"]),
                                     "vertices": len(tags["vertex"])},
            "verified": list(verify), "max_error": {"size": worst_size, "centre": worst_centre}, "brep_bytes": size,
            "seconds": {"write": round(t_write - t0, 3), "import": round(t_import - t_write, 3),
                        "verify": round(time.monotonic() - t_import, 3)}}


def versions() -> dict[str, Any]:
    """Versions of the two engines of a hand-off: {"ocp", "occt" (the kernel's OpenCASCADE), "gmsh", "gmsh_occt"}."""
    from . import gmsh_versions

    return {"ocp": K.ocp_version(), "occt": K.occt_version(), **gmsh_versions()}
