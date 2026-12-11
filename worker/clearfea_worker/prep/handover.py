# SPDX-License-Identifier: AGPL-3.0-or-later
"""The hand-over check: the engine's report against the model it describes (SPEC 3.6, 4.9; M20.2a).

Every body, face, edge and vertex the engine reported must be in the model ClearFEA reads, under
the same tag, with the same volume, area or length within RTOL of its own size, the same centre
within RTOL of the model's diagonal, the same type and the same neighbours in the entity graph.
Anything else is a platform fault: nothing downstream may run on tags nobody has proven.

Pure: rows in, mismatches out. The rows are the engine's (`gmsh_rows` of its geometry worker):
``{"bodies": [...], "faces": [...], "edges": [...], "vertices": [...]}``.
"""

import math
from collections.abc import Mapping, Sequence
from typing import Any

#: SPEC 3.6: volume, area or length and centre of every entity within 1e-9.
RTOL = 1e-9
#: Sizes at or below this fraction of the diagonal's own power are "no extent" (a pole edge).
ZERO = 1e-300

_KINDS = (
    ("bodies", "volume", ("face_tags", "edge_tags"), None),
    ("faces", "area", ("body_tags", "edge_tags"), "type"),
    ("edges", "length", ("face_tags", "vertex_tags"), "type"),
    ("vertices", None, ("edge_tags",), None),
)

Rows = Mapping[str, Sequence[Mapping[str, Any]]]


def _centre(row: Mapping[str, Any]) -> Sequence[float]:
    return row.get("centroid") or row.get("xyz") or ()


def mismatches(reported: Rows, model: Rows, diagonal: float, rtol: float = RTOL) -> list[str]:
    """What differs between the engine's ``reported`` rows and the ``model``'s, one line each.

    An empty list means the hand-over is verified.
    """
    found: list[str] = []
    reach = rtol * diagonal
    for kind, size_key, links, type_key in _KINDS:
        ours = {int(r["tag"]): r for r in reported.get(kind, [])}
        theirs = {int(r["tag"]): r for r in model.get(kind, [])}
        singular = kind[:-1] if kind != "bodies" else "body"
        if kind == "vertices":
            singular = "vertex"
        if set(ours) != set(theirs):
            missing = sorted(set(ours) - set(theirs))
            extra = sorted(set(theirs) - set(ours))
            found.append(
                f"{kind}: the report has {len(ours)}, the model {len(theirs)}"
                + (f"; not in the model: {missing[:10]}" if missing else "")
                + (f"; not in the report: {extra[:10]}" if extra else "")
            )
        for tag in sorted(set(ours) & set(theirs)):
            a, b = ours[tag], theirs[tag]
            if size_key is not None:
                sa, sb = float(a[size_key]), float(b[size_key])
                if abs(sa - sb) > rtol * max(abs(sa), abs(sb), ZERO):
                    found.append(
                        f"{singular} {tag}: {size_key} {sa!r} in the report, {sb!r} in the model"
                    )
            ca, cb = _centre(a), _centre(b)
            if len(ca) != 3 or len(cb) != 3 or math.dist(ca, cb) > reach:
                found.append(
                    f"{singular} {tag}: centre {list(ca)} in the report, {list(cb)} in the model"
                )
            if type_key is not None and a.get(type_key) != b.get(type_key):
                found.append(
                    f"{singular} {tag}: type {a.get(type_key)!r} in the report, "
                    f"{b.get(type_key)!r} in the model"
                )
            for link in links:
                la = sorted(int(t) for t in a.get(link, []))
                lb = sorted(int(t) for t in b.get(link, []))
                if la != lb:
                    found.append(f"{singular} {tag}: {link} {la} in the report, {lb} in the model")
    return found
