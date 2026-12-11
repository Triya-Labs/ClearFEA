# SPDX-License-Identifier: AGPL-3.0-or-later
"""Fingerprints and names from the engine's report of an import (SPEC 3.1, 4.9 Identity; M20.2a).

A fingerprint is what an entity is besides its tag: its centre, its size, its type and its
neighbours. The rows are the engine's report after the hand-over check, in metres.

Pure: no Gmsh, no engine import.
"""

from collections import defaultdict
from collections.abc import Mapping, Sequence
from typing import Any

from ..geometry.importer import body_name
from ..spec.geometry_schema import Fingerprint

Row = Mapping[str, Any]

#: The type a body's fingerprint carries: the workbench meshes solids only.
BODY_TYPE = "solid"


def _sharing(rows: Sequence[Row], key: str) -> dict[int, list[int]]:
    """For each row, the other rows that share one of the entities listed under ``key``."""
    by_link: dict[int, set[int]] = defaultdict(set)
    for row in rows:
        for link in row.get(key, []):
            by_link[int(link)].add(int(row["tag"]))
    near: dict[int, set[int]] = {int(r["tag"]): set() for r in rows}
    for tags in by_link.values():
        for tag in tags:
            near[tag] |= tags - {tag}
    return {tag: sorted(others) for tag, others in near.items()}


def _touching(bodies: Sequence[Row], interfaces: Sequence[Row]) -> dict[int, list[int]]:
    """The bodies each body touches or overlaps, from the engine's interface checks."""
    near: dict[int, set[int]] = {int(b["tag"]): set() for b in bodies}
    for item in interfaces:
        a, b = item.get("body_a"), item.get("body_b")
        if a is None or b is None or a == b:
            continue
        if int(a) in near and int(b) in near:
            near[int(a)].add(int(b))
            near[int(b)].add(int(a))
    return {tag: sorted(others) for tag, others in near.items()}


def _print(row: Row, size_key: str, type_: str, neighbours: list[int]) -> Fingerprint:
    return Fingerprint(
        centre=[float(c) for c in row["centroid"]],
        size=float(row[size_key]),
        type=type_,
        neighbours=neighbours,
    )


def fingerprints(report: Mapping[str, Any]) -> dict[str, dict[int, Fingerprint]]:
    """Each body's, face's and edge's fingerprint by tag: ``{"bodies": {...}, "faces": ...}``.

    Neighbours: a body's are the bodies it touches or overlaps; a face's, the faces that share an
    edge with it; an edge's, the edges that share a vertex with it.
    """
    bodies, faces, edges = report["bodies"], report["faces"], report["edges"]
    touching = _touching(bodies, report.get("interfaces") or [])
    across_edges = _sharing(faces, "edge_tags")
    across_vertices = _sharing(edges, "vertex_tags")
    return {
        "bodies": {
            int(b["tag"]): _print(b, "volume", BODY_TYPE, touching[int(b["tag"])]) for b in bodies
        },
        "faces": {
            int(f["tag"]): _print(f, "area", str(f["type"]), across_edges[int(f["tag"])])
            for f in faces
        },
        "edges": {
            int(e["tag"]): _print(e, "length", str(e["type"]), across_vertices[int(e["tag"])])
            for e in edges
        },
    }


def body_names(bodies: Sequence[Row]) -> dict[int, str | None]:
    """Each body's name, from the engine's report (SPEC 3.1 body naming).

    The engine names a body by the product the STEP file gives it, suffixes repeated names
    (" (2)", " (3)") and falls back to "Body N" for a body the file names not. ClearFEA stores no
    name for such a body, as before the engine (the workbench shows "Body <tag>"), and keeps a
    name to the length and form `geometry.importer.body_name` allows.
    """
    names: dict[int, str | None] = {}
    for index, row in enumerate(bodies):
        name = str(row.get("name") or "")
        names[int(row["tag"])] = None if name == f"Body {index + 1}" else body_name(name)
    return names
