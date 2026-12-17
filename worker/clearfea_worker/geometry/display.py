# SPDX-License-Identifier: AGPL-3.0-or-later
"""The display mesh file (display.bin) the viewer renders and picks faces on.

Format versions 1 and 2, little-endian, described for readers in packages/spec/display-mesh.md:

    header     b"CFDM", then uint32 version, vertexCount, triangleCount, faceCount
    positions  float32 x, y, z per vertex, in metres
    indices    uint32 three vertex indices per triangle
    faces      per face: int32 faceTag, uint32 firstVertex, vertexCount, firstTriangle,
               triangleCount
    sides      version 2 only: uint8 per triangle, bit k set when the side from its vertex k to
               vertex k + 1 is an element edge (M20.56, ADR-314)

Each face has its own run of vertices and triangles, so a viewer can shade a face smoothly
and still keep a sharp edge where two faces meet, and a picked triangle resolves to its face
tag by range. A mesh's quadrilateral is two triangles whose shared diagonal is no element
edge; version 2 says so, and is written only when some side is not an element edge, so every
other file is the version 1 file it was.
"""

import struct
import sys
from array import array
from dataclasses import dataclass
from pathlib import Path

MAGIC = b"CFDM"
VERSION = 1
#: The version with each triangle's sides (M20.56, ADR-314), written only where it is needed.
SIDES_VERSION = 2
#: A triangle all three of whose sides are element edges, as every triangle of version 1 is.
ALL_SIDES = 0b111
_HEADER = struct.Struct("<4sIIII")
_FACE = struct.Struct("<iIIII")


@dataclass(frozen=True)
class FacePatch:
    """The triangles of one face: positions (x, y, z per vertex) and local vertex indices, and
    for each triangle which of its sides are element edges (bit k for the side from its vertex k
    to vertex k + 1), or None when every side is one."""

    tag: int
    positions: list[float]
    triangles: list[int]
    sides: list[int] | None = None


def _little(values: array) -> bytes:
    if sys.byteorder == "big":
        values = array(values.typecode, values)
        values.byteswap()
    return values.tobytes()


def _sides_of(patch: FacePatch) -> list[int]:
    triangles = len(patch.triangles) // 3
    if patch.sides is None:
        return [ALL_SIDES] * triangles
    if len(patch.sides) != triangles or any(not 0 <= s <= ALL_SIDES for s in patch.sides):
        raise ValueError(
            f"Face {patch.tag} gives {len(patch.sides)} sides for {triangles} triangles."
        )
    return patch.sides


def write_display(path: Path, patches: list[FacePatch]) -> int:
    """Writes the display file: version 2 when a side of some triangle is not an element edge,
    else version 1. Returns the number of triangles written."""
    positions = array("f")
    indices = array("I")
    sides = array("B")
    table = []
    vertex_base = 0
    triangle_base = 0
    for patch in sorted(patches, key=lambda p: p.tag):
        vertices = len(patch.positions) // 3
        triangles = len(patch.triangles) // 3
        positions.extend(patch.positions)
        indices.extend(vertex_base + i for i in patch.triangles)
        sides.extend(_sides_of(patch))
        table.append((patch.tag, vertex_base, vertices, triangle_base, triangles))
        vertex_base += vertices
        triangle_base += triangles
    version = VERSION if all(s == ALL_SIDES for s in sides) else SIDES_VERSION
    with path.open("wb") as f:
        f.write(_HEADER.pack(MAGIC, version, vertex_base, triangle_base, len(table)))
        f.write(_little(positions))
        f.write(_little(indices))
        for row in table:
            f.write(_FACE.pack(*row))
        if version == SIDES_VERSION:
            f.write(sides.tobytes())
    return triangle_base


def read_display(path: Path) -> list[FacePatch]:
    """Reads a display file of version 1 or 2 back into one patch per face, as a viewer would
    see it; a version 1 file's patches have no sides (every side an element edge)."""
    data = path.read_bytes()
    magic, version, nv, nt, nf = _HEADER.unpack_from(data, 0)
    if magic != MAGIC or version not in (VERSION, SIDES_VERSION):
        raise ValueError(f"{path} is not a version {VERSION} or {SIDES_VERSION} display mesh file.")
    offset = _HEADER.size
    positions = struct.unpack_from(f"<{nv * 3}f", data, offset)
    offset += nv * 12
    indices = struct.unpack_from(f"<{nt * 3}I", data, offset)
    offset += nt * 12
    end = offset + nf * _FACE.size + (nt if version == SIDES_VERSION else 0)
    if end != len(data):
        raise ValueError(f"{path} has {len(data)} bytes, which does not match its header.")
    sides = data[offset + nf * _FACE.size :] if version == SIDES_VERSION else None
    if sides is not None and any(s > ALL_SIDES for s in sides):
        raise ValueError(f"{path} marks a triangle side that does not exist.")
    patches = []
    for k in range(nf):
        tag, v0, vn, t0, tn = _FACE.unpack_from(data, offset + k * _FACE.size)
        local = [i - v0 for i in indices[t0 * 3 : (t0 + tn) * 3]]
        if any(i < 0 or i >= vn for i in local):
            raise ValueError(f"{path}: face {tag} uses vertices outside its own range.")
        own = None if sides is None else list(sides[t0 : t0 + tn])
        patches.append(FacePatch(tag, list(positions[v0 * 3 : (v0 + vn) * 3]), local, own))
    return patches
