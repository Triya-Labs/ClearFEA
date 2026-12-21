# SPDX-License-Identifier: AGPL-3.0-or-later
"""Local Cartesian coordinate systems (M16.1, ADR-138): their axes, and loads and prescribed
displacements given in them, against the same items given in global components."""

import math
import re

import pytest

from clearfea_worker.deck import DeckError
from clearfea_worker.deck.applied import load_resultants
from clearfea_worker.deck.coordinates import GLOBAL, system_axes, to_global
from clearfea_worker.spec.simulation_schema import CoordinateSystem, SimulationSpec

from .deck_meshes import two_tets
from .test_deck import deck, fixture_spec, loads_spec, remote_spec, supports_spec


def system(x: tuple[float, float, float], xy: tuple[float, float, float]) -> dict:
    zero = {"value": 0, "unit": "mm"}
    return {
        "id": "cs-1",
        "type": "cartesian",
        "name": "Tilted",
        "origin": {"x": zero, "y": zero, "z": {"value": 2, "unit": "in"}},
        "xDirection": dict(zip("xyz", x, strict=True)),
        "xyDirection": dict(zip("xyz", xy, strict=True)),
    }


#: x along (3, 4, 0) / 5, the x-y plane through global z: y = (0, 0, 1), z = x × y.
TILTED = system((3, 4, 0), (0, 0, 7))
TILTED_AXES = ((0.6, 0.8, 0.0), (0.0, 0.0, 1.0), (0.8, -0.6, 0.0))


def axes_of(data: dict) -> tuple:
    return system_axes(CoordinateSystem.model_validate(data))


def close(a, b, tol: float = 1e-12) -> bool:  # type: ignore[no-untyped-def]
    return all(abs(x - y) <= tol for x, y in zip(a, b, strict=True))


def test_axes_are_x_the_part_of_xy_at_right_angles_and_their_cross_product() -> None:
    axes = axes_of(TILTED)
    for got, want in zip(axes, TILTED_AXES, strict=True):
        assert close(got, want)
    # An x-y direction with some x in it gives the same y.
    for got, want in zip(axes_of(system((3, 4, 0), (3, 4, 2))), TILTED_AXES, strict=True):
        assert close(got, want)


@pytest.mark.parametrize(
    ("x", "xy"),
    [((1, 2, 3), (-2, 0.5, 4)), ((0, 0, -1), (1, 1, 0)), ((5, -1, 2), (0, 3, 0))],
)
def test_axes_are_orthonormal_and_right_handed(x, xy) -> None:  # type: ignore[no-untyped-def]
    a, b, c = axes_of(system(x, xy))
    for u in (a, b, c):
        assert math.isclose(sum(v * v for v in u), 1.0, rel_tol=1e-14)
    for u, v in ((a, b), (b, c), (a, c)):
        assert abs(sum(p * q for p, q in zip(u, v, strict=True))) < 1e-14
    cross = (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
    assert close(cross, c, 1e-14)


def test_to_global_adds_the_axes_by_the_local_components() -> None:
    v = to_global(TILTED_AXES, (10.0, 2.0, -5.0))
    assert close(v, (6.0 - 4.0, 8.0 + 3.0, 2.0))
    assert to_global(GLOBAL, (1.0, 2.0, 3.0)) == (1.0, 2.0, 3.0)


@pytest.mark.parametrize(
    ("x", "xy", "message"),
    [
        ((0, 0, 0), (0, 1, 0), "the x direction is zero"),
        ((1, 0, 0), (0, 0, 0), "the direction in the x-y plane is zero"),
        ((1, 0, 0), (-2, 0, 0), "is along the x direction"),
        ((1, 0, 0), (1, 1e-4, 0), "is along the x direction"),
        ((None, 0, 0), (0, 1, 0), "the x direction: its x component has no value"),
    ],
)
def test_refuses_a_system_without_three_axes(x, xy, message: str) -> None:  # type: ignore[no-untyped-def]
    spec = fixture_spec()
    spec["coordinateSystems"] = [system(x, xy)]
    with pytest.raises(DeckError, match=re.escape(message)):
        deck(spec, two_tets(order=2))


def test_refuses_an_item_in_a_system_the_setup_does_not_have() -> None:
    spec = loads_spec()
    spec["loads"][1]["coordinateSystem"] = "cs-9"
    with pytest.raises(DeckError, match='coordinate system "cs-9", which the setup does not'):
        deck(spec, two_tets(order=2))


def numbers(text: str, keyword: str) -> list[list[float]]:
    """The data lines of every ``keyword`` block of a deck, as numbers."""
    out = []
    for block in re.findall(rf"^{re.escape(keyword)}[^\n]*\n((?:[^*][^\n]*\n)*)", text, re.M):
        out += [[float(x) for x in line.split(",")] for line in block.splitlines()]
    return out


def same_numbers(a: list[list[float]], b: list[list[float]]) -> bool:
    if len(a) != len(b):
        return False
    scale = max((abs(x) for row in a for x in row), default=1.0)
    return all(
        len(p) == len(q) and all(abs(x - y) <= 1e-9 * scale for x, y in zip(p, q, strict=True))
        for p, q in zip(a, b, strict=True)
    )


def in_local(entered: dict, kind_unit: str) -> dict:
    """Local components that give the global components ``entered`` (all in ``kind_unit``)."""
    g = [entered[a]["value"] for a in "xyz"]
    local = [sum(g[i] * axis[i] for i in range(3)) for axis in TILTED_AXES]
    return {a: {"value": v, "unit": kind_unit} for a, v in zip("xyz", local, strict=True)}


def test_force_gravity_and_remote_in_a_system_load_as_their_global_components() -> None:
    def global_spec() -> dict:
        spec = loads_spec()
        spec["loads"][1] |= {
            "x": {"value": 1500, "unit": "N"},
            "y": {"value": 0, "unit": "N"},
            "z": {"value": -800, "unit": "N"},
        }
        remote = remote_spec()["loads"][1]
        remote["force"] = {
            a: {"value": v, "unit": "N"} for a, v in zip("xyz", (2000, -600, 50), strict=True)
        }
        remote["moment"] = {
            a: {"value": v, "unit": "N·m"} for a, v in zip("xyz", (15, -9, 20), strict=True)
        }
        spec["loads"].append(remote)
        return spec

    plain = global_spec()
    local = global_spec()
    local["coordinateSystems"] = [TILTED]
    force, gravity, remote = local["loads"][1], local["loads"][2], local["loads"][5]
    force |= in_local(force, "N") | {"coordinateSystem": "cs-1"}
    gravity |= in_local(gravity, "g") | {"coordinateSystem": "cs-1"}
    remote["force"] = in_local(remote["force"], "N")
    remote["moment"] = in_local(remote["moment"], "N·m")
    remote["coordinateSystem"] = "cs-1"
    mesh = two_tets(order=2)
    a, b = deck(plain, mesh), deck(local, mesh)
    assert same_numbers(numbers(a, "*CLOAD"), numbers(b, "*CLOAD"))
    gravity_a, gravity_b = (
        [[float(x) for x in line.split(",")] for line in re.findall(r"GRAV, ([^\n]*)", t)]
        for t in (a, b)
    )
    assert gravity_a and same_numbers(gravity_a, gravity_b)
    said = " ".join(line[3:] for line in b.splitlines() if line.startswith("** "))
    assert (
        'along coordinate system cs-1 "Tilted", x (0.6, 0.8, 0.0), y (0.0, 0.0, 1.0), '
        "z (0.8, -0.6, 0.0)" in said
    )
    for p, q in zip(
        load_resultants(SimulationSpec.model_validate(plain), mesh),
        load_resultants(SimulationSpec.model_validate(local), mesh),
        strict=True,
    ):
        assert close(p.force, q.force, 1e-9 * max(1.0, max(map(abs, p.force))))
        assert close(p.moment, q.moment, 1e-9 * max(1.0, max(map(abs, p.moment))))


def test_a_displacement_in_a_system_along_global_axes_holds_as_the_global_one() -> None:
    """A system whose x is global y and y is global -x: local x = 0.1 mm is global y = 0.1 mm,
    held without a *TRANSFORM, as supports_spec holds it."""
    plain = supports_spec()
    local = supports_spec()
    local["coordinateSystems"] = [system((0, 1, 0), (-1, 0, 0))]
    local["supports"][1] |= {
        "x": {"value": 0.1, "unit": "mm"},
        "y": "free",
        "z": "free",
        "coordinateSystem": "cs-1",
    }
    mesh = two_tets(order=2)
    a, b = deck(plain, mesh), deck(local, mesh)
    assert "*TRANSFORM," not in b

    def solver_lines(text: str) -> list[str]:
        return [line for line in text.splitlines() if not line.startswith("**")]

    # Only the comments differ: the support's comment names the system.
    assert solver_lines(a) == solver_lines(b)
    assert a != b


def test_a_displacement_in_a_tilted_system_is_held_along_its_axes() -> None:
    spec = supports_spec()
    spec["supports"] = [
        {"id": "fixed-1", "type": "fixed", "name": "Base", "faces": [1]},
        {
            "id": "move",
            "type": "displacement",
            "name": "Moved side",
            "faces": [4],
            "x": {"value": 0, "unit": "mm"},
            "y": "free",
            "z": "free",
            "coordinateSystem": "cs-1",
        },
    ]
    spec["coordinateSystems"] = [TILTED]
    text = deck(spec, two_tets(order=2))
    # The moved face's nodes not on the base are held along the system's x axis only.
    assert "*TRANSFORM, NSET=" in text
    transforms = re.findall(r"\*TRANSFORM, NSET=\w+, TYPE=R\n([^\n]*)\n", text)
    assert transforms
    for line in transforms:
        a = [float(v) for v in line.split(",")[:3]]
        assert close([v / math.hypot(*a) for v in a], TILTED_AXES[0], 1e-9)
    assert 'Prescribed displacement move "Moved side", faces 4 along coordinate system cs-1' in text
