# SPDX-License-Identifier: AGPL-3.0-or-later
"""Every line of a deck is read by CalculiX as it was meant (M24.26, ADR-385; no solver runs).

``ccx_reader`` reads a deck as CalculiX 2.21 does, its input buffer included. V-57 solves a
thermal stress deck whose heat flux and pressure are on 24 faces each.
"""

import copy
import re
from pathlib import Path

import pytest

from clearfea_worker.meshing.volume import VolumeMesh

from .ccx_reader import ReadError, read
from .deck_meshes import two_tets
from .test_deck import (
    SNAPSHOT_CASES,
    deck,
    fixture_spec,
    heat_loads_spec,
    thermal_stress_formula_spec,
    thermal_stress_spec,
)

SNAPSHOTS = sorted((Path(__file__).resolve().parent / "snapshots" / "deck").glob("*.inp"))

#: The longest line a deck may hold.
LINE = 132


def meant(text: str) -> list[bytes]:
    """The lines of a deck that are not comments, as CalculiX keeps them."""
    lines = [x for x in text.splitlines() if not x.startswith("**")]
    at = lines.index("*HEADING") + 1
    return [(x if k == at else re.sub(r"\s", "", x).upper()).encode() for k, x in enumerate(lines)]


def assert_read_as_meant(text: str) -> None:
    assert read(text) == meant(text)
    assert max(len(line) for line in text.splitlines()) <= LINE


def on_many(spec: dict, mesh: VolumeMesh, count: int) -> tuple[dict, VolumeMesh]:
    """The setup with ``count`` more faces, and edges, on every support and load that names
    any: tags of their own for the first one's element faces, so the mesh stays as small."""
    spec = copy.deepcopy(spec)
    for kind in ("faces", "edges"):
        there = getattr(mesh, kind)
        tag = max(there, default=0) + 1000
        for item in [*spec["supports"], *spec["loads"]]:
            if item.get(kind):
                more = list(range(tag, tag + count))
                there.update({t: there[item[kind][0]] for t in more})
                item[kind] = [*item[kind], *more]
                tag += count
    return spec, mesh


@pytest.mark.parametrize("path", SNAPSHOTS, ids=lambda p: p.stem)
def test_every_snapshot_is_read_as_meant(path: Path) -> None:
    assert_read_as_meant(path.read_text(encoding="utf-8"))


@pytest.mark.parametrize("count", [12, 20, 60, 240])
@pytest.mark.parametrize("name", sorted(SNAPSHOT_CASES))
def test_supports_and_loads_on_many_faces_are_read_as_meant(name: str, count: int) -> None:
    """Every kind of support and load, in every analysis type. From some 200 faces a comment that
    lists them on one line is longer than CalculiX's buffer."""
    if name.startswith("bearing") and count > 12:
        pytest.skip("slow: the fit takes every face of the load; its comment is always wrapped")
    make_spec, make_mesh = SNAPSHOT_CASES[name]
    assert_read_as_meant(deck(*on_many(make_spec(), make_mesh(), count)))


@pytest.mark.parametrize(
    "make_spec", [heat_loads_spec, thermal_stress_spec, thermal_stress_formula_spec]
)
def test_the_starting_temperature_is_read_after_any_comment(make_spec) -> None:
    """The line CalculiX splits in its buffer (readinput.c) comes after the loads' comments,
    whose names are the user's: here a hundred characters of commas without a blank."""
    spec = make_spec()
    spec["loads"][-1]["name"] = "a," * 50
    text = deck(spec, two_tets(order=2))
    assert "\n*INITIAL CONDITIONS, TYPE=TEMPERATURE \n" in text
    assert_read_as_meant(text)


def test_a_long_table_is_read_as_meant() -> None:
    spec = thermal_stress_spec()
    rows = [{"temperature": float(k), "value": 40.0 + k / 7} for k in range(50)]
    spec["materials"][1] |= {
        "thermalConductivity": None,
        "thermalConductivityTable": {
            "unit": "W/(m·K)",
            "temperatureUnit": "°C",
            "rows": rows,
        },
    }
    assert_read_as_meant(deck(spec, two_tets(order=2)))


def test_a_long_comment_says_the_same_over_its_lines() -> None:
    spec, mesh = on_many(fixture_spec(), two_tets(order=2), 240)
    text = deck(spec, mesh)
    said = " ".join(x[3:] for x in text.splitlines() if x.startswith("** "))
    for item in [*spec["supports"], *spec["loads"]]:
        assert f'{item["id"]} "{item["name"]}", faces ' + ", ".join(map(str, item["faces"])) in said


# --- The reader itself, on the two lines that went wrong before M24.26 ---


def test_the_reader_stops_where_calculix_stopped() -> None:
    """The deck of the fault: a comment of 20 faces, then *INITIAL CONDITIONS without a blank."""
    faces = ", ".join(str(290 + 6 * k) for k in range(20))
    text = (
        f'** Pressure pressure-1 "Pressure", faces {faces}: 10.0 MPa = 10000000.0 Pa\n'
        "*INITIAL CONDITIONS, TYPE=TEMPERATURE{}\nNALL, 293.15\n"
    )
    with pytest.raises(ReadError):
        read(text.format(""))
    assert read(text.format(" ")) == [b"*INITIALCONDITIONS,TYPE=TEMPERATURE", b"NALL,293.15"]


def test_the_reader_takes_the_rest_of_a_long_comment_as_data() -> None:
    faces = ", ".join(str(k) for k in range(1001, 1230))
    text = f'*NSET, NSET=S1\n1, 2, 3\n** Fixed support s-2 "Base", faces {faces}\n*NSET, NSET=S2\n'
    kept = read(text)
    assert kept[:2] == [b"*NSET,NSET=S1", b"1,2,3"] and kept[-1] == b"*NSET,NSET=S2"
    assert len(kept) == 4  # the comment's rest, face numbers, under *NSET, NSET=S1
