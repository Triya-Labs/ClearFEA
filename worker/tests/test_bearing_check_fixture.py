# SPDX-License-Identifier: AGPL-3.0-or-later
"""Bearing loads that run and that are refused, for the check before a run (M22.34, ADR-418).

packages/spec/src/bearingCheck.ts says before a run which bearing loads this generator would
refuse, from the display mesh. ``packages/spec/fixtures/bearing-checks.json`` holds what the
generator does with loads on rings made by hand, whole, halved, in two faces and with a notch,
beside the same faces as a display mesh stores them; ``packages/spec/test/bearingCheck.test.ts``
holds the check to it: it may never refuse a load that runs. ``CLEARFEA_WRITE_FIXTURES=1``
writes the file again."""

import json
import math
import os
import struct
from pathlib import Path

import pytest

from clearfea_worker.deck import DeckError
from clearfea_worker.deck.coordinates import GLOBAL
from clearfea_worker.deck.elements import Cells
from clearfea_worker.deck.linalg import Vector, cross, dot
from clearfea_worker.deck.loads.bearing import bearing_nodal_loads
from clearfea_worker.meshing.volume import TET_FACES, VolumeMesh
from clearfea_worker.spec.simulation_schema import BearingLoad

from .deck_meshes import tet_ring
from .test_bearing_load import bearing, split_face, whole_ring
from .test_cylindrical_support import _turn, turned_ring

FIXTURE = (
    Path(__file__).resolve().parents[2] / "packages" / "spec" / "fixtures" / "bearing-checks.json"
)
#: The size of every force (N).
FORCE = 1000.0
#: How many of the fixture's loads run, and how many the generator refuses for each reason.
OUTCOMES = {"runs": 44, "axial": 36, "sideways": 32, "two_cylinders": 13, "none": 5}
#: The generator's refusals, by the words that tell them.
REFUSALS = {
    "along the axis": "axial",
    "one cylinder": "two_cylinders",
    "pushes on none": "none",
    "wrap evenly": "sideways",
}


def _without(mesh: VolumeMesh, start: float, end: float) -> VolumeMesh:
    """``mesh`` with its bore (face 1) open between the angles ``start`` and ``end`` (degrees), as
    a notch leaves it: the element faces there are on no face."""

    def outside(centre: list[float]) -> bool:
        return not start < math.degrees(math.atan2(centre[1], centre[0])) % 360 < end

    kept = split_face(mesh, 1, 9, outside)
    faces = {tag: rows for tag, rows in kept.faces.items() if tag != 9}
    return VolumeMesh(mesh.order, mesh.positions, mesh.elements, mesh.bodies, faces, mesh.edges)


def _single(x: float) -> float:
    """``x`` in single precision, as display.bin stores it."""
    (stored,) = struct.unpack("f", struct.pack("f", x))
    return float(f"{stored:.9g}")


def _drawn(mesh: VolumeMesh, tag: int) -> dict:
    """The face as display.bin stores it: its corners in single precision, its triangles turning
    outwards."""
    cells, points, triangles = Cells(mesh), [], []
    at: dict[int, int] = {}
    p = mesh.positions
    for element, local in mesh.faces[tag]:
        base = cells.start(element)
        ids = [mesh.elements[base + k] for k in TET_FACES[local]]
        (opposite,) = set(range(4)) - set(TET_FACES[local])
        inside = mesh.elements[base + opposite]
        a, b, c, o = ([p[3 * n + i] for i in range(3)] for n in (*ids, inside))
        normal = cross([b[i] - a[i] for i in range(3)], [c[i] - a[i] for i in range(3)])
        if dot(normal, [o[i] - a[i] for i in range(3)]) > 0:
            ids = [ids[0], ids[2], ids[1]]
        for n in ids:
            if n not in at:
                at[n] = len(at)
                points.append([_single(p[3 * n + i]) for i in range(3)])
        triangles.append([at[n] for n in ids])
    return {"tag": tag, "points": points, "triangles": triangles}


def _part(name: str, mesh: VolumeMesh, on: list[list[int]], **more: object) -> dict:
    """A part of the fixture: its mesh, the lists of faces its loads are on, and the pairs of
    faces that share an edge."""
    return {"name": name, "mesh": mesh, "on": on, "edges": [], "turned": False} | more


def _parts() -> list[dict]:
    whole = whole_ring((1, 12, 1))
    halves = split_face(whole, 1, 7, lambda c: c[1] > 0)
    narrow = _without(whole_ring((1, 60, 1)), 42, 48)
    return [
        _part("a whole ring", whole, [[1], [2], [1, 2]]),
        _part("a bore in two faces", halves, [[1], [1, 7]], edges=[[1, 7], [1, 7]]),
        _part("half a bore", tet_ring((1, 6, 1)), [[1]]),
        _part("a bore with a notch", _without(whole, 30, 60), [[1]]),
        _part("a bore with a narrow notch", narrow, [[1]]),
        _part("half a bore off every axis", turned_ring((1, 6, 1)), [[1], [2]], turned=True),
    ]


def _outcome(mesh: VolumeMesh, faces: list[int], force: Vector) -> dict:
    """What the generator does with the load: "runs", or which refusal, and how far across the
    force its pressure pushes (a share of it)."""
    load = BearingLoad.model_validate(bearing(faces, force))
    try:
        carried = bearing_nodal_loads(mesh, load, GLOBAL)
    except DeckError as error:
        words = str(error)
        (kind,) = [kind for told, kind in REFUSALS.items() if told in words]
        if kind != "sideways":
            return {"outcome": kind, "sideways": 0.0}
        across = float(words.split("across the force by ")[1].split(" N")[0])
        return {"outcome": kind, "sideways": across / FORCE}
    return {"outcome": "runs", "sideways": float(f"{carried.sideways / FORCE:.6g}")}


def _loads(mesh: VolumeMesh, faces: list[int], turned: bool) -> list[dict]:
    """Forces round the axis, then off it: by what the generator leaves out, by just more, by a
    lot, and along it."""
    places = [(angle, 0.0) for angle in range(0, 360, 45)]
    places += [(90, tilt) for tilt in (0.0009, 0.0011, 0.002, 0.05, 1.0)]
    out = []
    for angle, tilt in places:
        t, across = math.radians(angle), math.sqrt(1 - tilt**2)
        f = (FORCE * across * math.cos(t), FORCE * across * math.sin(t), FORCE * tilt)
        x, y, z = (float(f"{v:.12g}") + 0.0 for v in (_turn(f) if turned else f))
        entry = {"faces": faces, "force": [x, y, z], "axial": tilt}
        out.append(entry | _outcome(mesh, faces, (x, y, z)))
    return out


def _cases() -> list[dict]:
    return [
        {
            "name": part["name"],
            "faces": [
                _drawn(part["mesh"], tag) for tag in sorted({f for on in part["on"] for f in on})
            ],
            "edges": part["edges"],
            "loads": [
                load for on in part["on"] for load in _loads(part["mesh"], on, part["turned"])
            ],
        }
        for part in _parts()
    ]


def test_the_check_before_a_run_is_held_to_what_the_generator_does() -> None:
    cases = _cases()
    if os.environ.get("CLEARFEA_WRITE_FIXTURES") == "1":
        rows = ",\n  ".join(json.dumps(case, separators=(",", ":")) for case in cases)
        FIXTURE.write_text(f'{{\n "cases": [\n  {rows}\n ]\n}}\n')
    written = json.loads(FIXTURE.read_text())["cases"]
    assert [c["name"] for c in written] == [c["name"] for c in cases]
    for was, now in zip(written, cases, strict=True):
        assert len(was["loads"]) == len(now["loads"])
        for before, after in zip(was["loads"], now["loads"], strict=True):
            assert before["outcome"] == after["outcome"], (now["name"], after)
            assert before["sideways"] == pytest.approx(after["sideways"], rel=1e-4, abs=1e-7)
        for before, after in zip(was["faces"], now["faces"], strict=True):
            assert before["triangles"] == after["triangles"]
            for p, q in zip(before["points"], after["points"], strict=True):
                assert p == pytest.approx(q, abs=1e-8)
    # Loads of every kind, so that the check is held on both sides.
    every = [load["outcome"] for case in cases for load in case["loads"]]
    assert {kind: every.count(kind) for kind in sorted(set(every))} == OUTCOMES
