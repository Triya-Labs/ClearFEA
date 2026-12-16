# SPDX-License-Identifier: AGPL-3.0-or-later
"""The quality metrics of a mesh, SPEC 4.3's gate and SPEC 4.11's curving rule (M20.9a, ADR-232),
on elements built by hand, each against the value worked out by hand below.

The elements:

- the regular tetrahedron of unit edge: volume 1/(6 sqrt 2), every metric at its best (1, or 0
  for skewness), every dihedral angle arccos(1/3) = 70.53 degrees;
- the right-corner tetrahedron (0,0,0), (1,0,0), (0,1,0), (0,0,1): volume 1/6; edges 1, 1, 1 and
  sqrt 2 three times, so the aspect ratio is sqrt 2 and Ansys's element quality
  124.70765802 x (1/6) / sqrt(9)^3 = 0.769800; circumradius sqrt(3)/2, so the equilateral
  tetrahedron of that radius has volume 8 sqrt(3)/27 x (sqrt(3)/2)^3 = 1/3 and the equivolume
  skewness is 1 - (1/6)/(1/3) = 0.5 and the shape factor 0.5; inscribed radius
  3V/A = 0.5/(1.5 + sqrt(3)/2), so gamma = 3 r/R = 0.732051; the dihedral angles are 90 degrees
  along the three edges at the origin and arccos(1/sqrt 3) = 54.74 degrees along the other three;
- the same tetrahedron turned inside out (two corners swapped): volume -1/6;
- a sliver: (0,0,0), (1,0,0), (0,1,0), (0.5,0.5,0.01);
- the unit cube as a 20-node hexahedron: volume 1, every corner angle 90 degrees, aspect 1,
  element quality 41.56921938 x 1 / sqrt(12)^3 = 1;
- a flat quadratic tetrahedron (0,0,0), (1,0,0), (0,1,0), (0.3,0.3,h) whose mid-side node of the
  edge from (1,0,0) to (0,1,0) is moved by d along z. Its Jacobian is J0 + d e_z (x) grad N5 with
  N5 = 4uv, so det J = h (1 + 4 (u dv + v du)) where (du, dv, dw) = J0^-1 (0, 0, d) =
  (-0.3, -0.3, 1) d/h: det J = h (1 - 1.2 (u + v) d/h), largest h at the opposite corner and
  smallest h - 1.2 d along the moved edge. The Jacobian ratio is 1 - 1.2 d/h: with h = 0.1,
  1 - 12 d.
"""

import math
import os
import struct
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from clearfea_worker.geometry.importer import gmsh_session
from clearfea_worker.meshing.volume import VolumeMesh
from clearfea_worker.prep import curving
from clearfea_worker.prep.quality import (
    ASPECT_HARD,
    BINS,
    JACOBIAN_FAIL,
    JACOBIAN_WARN,
    METRICS,
    RULES,
    WORST,
    Measured,
    element_file,
    gate,
    measure,
    metric_table,
    node_faults,
)

TET4, TET10, HEX20, TRIANGLE6 = 4, 11, 17, 9
S3 = math.sqrt(3.0)
REGULAR = [(0, 0, 0), (1, 0, 0), (0.5, S3 / 2, 0), (0.5, S3 / 6, math.sqrt(2 / 3))]
RIGHT = [(0, 0, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1)]
INSIDE_OUT = [RIGHT[0], RIGHT[2], RIGHT[1], RIGHT[3]]
SLIVER = [(0, 0, 0), (1, 0, 0), (0, 1, 0), (0.5, 0.5, 0.01)]
#: Gmsh's quadratic tetrahedron: corners, then the mid-side nodes of these corner pairs.
TET10_EDGES = ((0, 1), (1, 2), (2, 0), (3, 0), (3, 2), (3, 1))
CUBE = [(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0), (0, 0, 1), (1, 0, 1), (1, 1, 1), (0, 1, 1)]
HEX20_EDGES = (
    (0, 1), (0, 3), (0, 4), (1, 2), (1, 5), (2, 3), (2, 6), (3, 7), (4, 5), (4, 7), (5, 6), (6, 7)
)  # fmt: skip


@pytest.fixture
def gmsh() -> Iterator[Any]:
    with gmsh_session() as session:
        session.model.add("hand-built")
        yield session


def add_body(
    gmsh: Any, tag: int, kind: int, elements: list[list[tuple[float, float, float]]]
) -> list[int]:
    """One volume entity holding ``elements`` of Gmsh type ``kind``, each given by its nodes'
    positions; returns the node tags in the order given."""
    gmsh.model.addDiscreteEntity(3, tag)
    first = int(gmsh.model.mesh.getMaxNodeTag()) + 1
    points = [p for element in elements for p in element]
    node_tags = list(range(first, first + len(points)))
    gmsh.model.mesh.addNodes(3, tag, node_tags, np.asarray(points, float).ravel().tolist())
    first_element = int(gmsh.model.mesh.getMaxElementTag()) + 1
    gmsh.model.mesh.addElementsByType(
        tag, kind, list(range(first_element, first_element + len(elements))), node_tags
    )
    return node_tags


def quadratic(corners: list[tuple[float, ...]], edges: tuple[tuple[int, int], ...]) -> list:
    c = np.asarray(corners, float)
    return [tuple(p) for p in c] + [tuple(0.5 * (c[a] + c[b])) for a, b in edges]


def flat_tet10(d: float, h: float = 0.1) -> list:
    nodes = quadratic([(0, 0, 0), (1, 0, 0), (0, 1, 0), (0.3, 0.3, h)], TET10_EDGES)
    nodes[5] = (nodes[5][0], nodes[5][1], nodes[5][2] + d)
    return nodes


# ---- the metrics, each against its value by hand ------------------------------------------------


def test_every_metric_of_hand_built_tetrahedra(gmsh: Any) -> None:
    add_body(gmsh, 1, TET4, [REGULAR, RIGHT, INSIDE_OUT, SLIVER])
    v = measure(gmsh, 1).values
    regular, right, inside_out = 0, 1, 2
    assert v["volume"][:3] == pytest.approx([1 / (6 * math.sqrt(2)), 1 / 6, -1 / 6])
    assert v["jacobian"][:3] == pytest.approx([1, 1, 0])
    assert v["scaled_jacobian"][regular] == pytest.approx(1)
    assert v["scaled_jacobian"][inside_out] < 0
    assert v["element_quality"][:2] == pytest.approx([1, 124.70765802 / 6 / 27])
    assert v["sicn"][regular] == pytest.approx(1) and v["sicn"][inside_out] < 0
    assert v["gamma"][:2] == pytest.approx([1, 1.5 / (1.5 + S3 / 2) / (S3 / 2)])
    assert v["aspect"][:2] == pytest.approx([1, math.sqrt(2)])
    assert v["skewness"][:2] == pytest.approx([0, 0.5], abs=1e-12)
    assert v["shape_factor"][:2] == pytest.approx([1, 0.5])
    dihedral = math.degrees(math.acos(1 / 3))
    assert [v["min_angle"][regular], v["max_angle"][regular]] == pytest.approx([dihedral] * 2)
    assert [v["min_angle"][right], v["max_angle"][right]] == pytest.approx(
        [math.degrees(math.acos(1 / S3)), 90]
    )
    # The sliver: a dihedral angle of nearly 180 degrees, nearly no volume, all but flat.
    sliver = 3
    assert v["volume"][sliver] == pytest.approx(0.01 / 6)
    assert v["max_angle"][sliver] > 170 and v["min_angle"][sliver] < 5
    assert v["skewness"][sliver] > 0.9 and v["shape_factor"][sliver] < 0.1


def test_a_quadratic_hexahedron_by_hand(gmsh: Any) -> None:
    add_body(gmsh, 1, HEX20, [quadratic(CUBE, HEX20_EDGES)])
    measured = measure(gmsh, 2)
    v = measured.values
    assert list(measured.shapes) == ["hexahedron"]
    assert v["volume"] == pytest.approx([1])
    assert v["jacobian"] == pytest.approx([1])
    assert v["scaled_jacobian"] == pytest.approx([1])
    assert v["element_quality"] == pytest.approx([1])
    assert v["aspect"] == pytest.approx([1])
    assert v["min_angle"] == pytest.approx([90]) and v["max_angle"] == pytest.approx([90])
    # Skewness and the shape factor are defined for tetrahedra only.
    assert np.isnan(v["skewness"]).all() and np.isnan(v["shape_factor"]).all()


@pytest.mark.parametrize("d", [0.0, 0.03, 0.08, 0.09])
def test_the_jacobian_ratio_of_a_curved_tetrahedron(gmsh: Any, d: float) -> None:
    add_body(gmsh, 1, TET10, [flat_tet10(d)])
    v = measure(gmsh, 2).values
    assert v["jacobian"][0] == pytest.approx(1 - 12 * d, abs=1e-9)
    # The volume is the integral of det J: h/6 times the mean of 1 - 12 d (u + v) over the
    # element, where u + v averages 1/2.
    assert v["volume"][0] == pytest.approx(0.1 / 6 * (1 - 6 * d / 0.1 * 0.1))


def test_elements_keep_the_order_of_mesh_bin(gmsh: Any) -> None:
    """Body by body in tag order, each body's elements as Gmsh gives them, as `_volume_mesh`."""
    add_body(gmsh, 2, TET4, [RIGHT])
    add_body(gmsh, 1, TET4, [REGULAR, INSIDE_OUT])
    measured = measure(gmsh, 1)
    assert list(measured.bodies) == [1, 1, 2]
    assert measured.values["volume"] == pytest.approx([1 / (6 * math.sqrt(2)), -1 / 6, 1 / 6])


# ---- the gate ------------------------------------------------------------------------------------


def measured_with(**values: list[float]) -> Measured:
    """Elements whose metrics are all at their best but for the ones given."""
    n = len(next(iter(values.values())))
    best = {
        "jacobian": 1.0,
        "scaled_jacobian": 1.0,
        "volume": 1.0,
        "element_quality": 1.0,
        "sicn": 1.0,
        "gamma": 1.0,
        "aspect": 1.0,
        "skewness": 0.0,
        "min_angle": 70.0,
        "max_angle": 70.0,
        "shape_factor": 1.0,
    }
    arrays = {k: np.array(values.get(k, [v] * n), dtype=float) for k, v in best.items()}
    shapes = np.array(values.pop("shape", None) or ["tetrahedron"] * n)
    return Measured(arrays, shapes, np.ones(n, dtype=np.int64))


def counts(graded: dict[str, Any]) -> dict[str, int]:
    return {r["id"]: r["count"] for r in graded["rules"] if r["count"]}


def test_every_row_of_the_table_in_its_order() -> None:
    graded = gate(measured_with(jacobian=[1.0]), 0, 0)
    assert [(r["id"], r["level"]) for r in graded["rules"]] == [(r[0], r[1]) for r in RULES]
    assert graded["verdict"] == "pass" and counts(graded) == {}


def test_the_jacobian_lines() -> None:
    graded = gate(
        measured_with(jacobian=[-0.5, 0.0, 0.0249, JACOBIAN_FAIL, 0.0999, JACOBIAN_WARN, math.nan]),
        0,
        0,
    )
    # Below 0.025, at or below 0, or not measured fails; from 0.025 to below 0.1 warns.
    assert counts(graded) == {"jacobian_fail": 4, "jacobian_warn": 2}
    assert (graded["verdict"], graded["failedElements"], graded["warnedElements"]) == ("fail", 4, 2)


def test_the_volume_fails_at_zero() -> None:
    assert counts(gate(measured_with(volume=[1e-30, 0.0, -1.0]), 0, 0)) == {"volume_fail": 2}


def test_nodes_fail_on_any() -> None:
    assert counts(gate(measured_with(volume=[1.0]), 2, 0)) == {"duplicate_nodes": 2}
    graded = gate(measured_with(volume=[1.0]), 0, 1)
    assert counts(graded) == {"free_nodes": 1} and graded["verdict"] == "fail"
    assert graded["failedElements"] == 0


def test_the_warn_lines() -> None:
    graded = gate(
        measured_with(
            aspect=[10.0, 10.01, ASPECT_HARD + 1, 1.0, 1.0, 1.0, 1.0],
            min_angle=[70, 70, 70, 4.99, 5.0, 70, 70],
            max_angle=[70, 70, 70, 70, 170.0, 170.01, 70],
            shape_factor=[1, 1, 1, 1, 1, 1, 0.99e-4],
            skewness=[0, 0, 0, 0, 0, 0.9, 0.95],
        ),
        0,
        0,
    )
    assert counts(graded) == {
        "aspect_warn": 2,
        "aspect_hard": 1,
        "min_angle_warn": 1,
        "max_angle_warn": 1,
        "shape_factor_warn": 1,
        "skewness_warn": 1,
    }
    # Elements 1, 2, 3, 5 and 6 warn; 0 and 4 sit exactly on their lines.
    assert (graded["verdict"], graded["warnedElements"]) == ("warn", 5)


def test_a_missing_value_on_a_warning_row_warns() -> None:
    """Nothing passes silently (ADR-232): a metric Gmsh could not measure (the engine gives NaN)
    warns the element on that row; skewness and shape factor are rows of tetrahedra only, so a
    hexahedron, which has none, is not warned by them."""
    nan = math.nan
    for metric, row in [
        ("skewness", "skewness_warn"),
        ("shape_factor", "shape_factor_warn"),
        ("min_angle", "min_angle_warn"),
        ("max_angle", "max_angle_warn"),
    ]:
        graded = gate(measured_with(**{metric: [nan]}), 0, 0)
        assert (graded["verdict"], counts(graded)) == ("warn", {row: 1}), metric
    graded = gate(measured_with(aspect=[nan]), 0, 0)
    assert counts(graded) == {"aspect_warn": 1, "aspect_hard": 1}
    graded = gate(measured_with(skewness=[nan], shape_factor=[nan], shape=["hexahedron"]), 0, 0)
    assert graded["verdict"] == "pass"


def test_hexahedra_have_their_own_angles() -> None:
    graded = gate(
        measured_with(min_angle=[9.9, 10.0, 7.0], max_angle=[160.1, 160.0, 165.0],
                      shape=["hexahedron", "hexahedron", "tetrahedron"]),
        0,
        0,
    )  # fmt: skip
    assert counts(graded) == {"min_angle_warn": 1, "max_angle_warn": 1}


def test_a_failed_element_is_not_counted_as_warned() -> None:
    graded = gate(measured_with(jacobian=[0.01], aspect=[12.0]), 0, 0)
    assert (graded["failedElements"], graded["warnedElements"]) == (1, 0)
    assert counts(graded) == {"jacobian_fail": 1, "aspect_warn": 1}


def test_hand_built_elements_through_the_gate(gmsh: Any) -> None:
    add_body(gmsh, 1, TET4, [REGULAR, RIGHT, INSIDE_OUT, SLIVER])
    graded = gate(measure(gmsh, 1), 0, 0)
    # Inside out: Jacobian and volume fail. The sliver: its angles, skewness and shape warn.
    assert counts(graded)["jacobian_fail"] == 1 and counts(graded)["volume_fail"] == 1
    assert counts(graded)["max_angle_warn"] == 1 and counts(graded)["skewness_warn"] == 1
    assert (graded["verdict"], graded["failedElements"], graded["warnedElements"]) == ("fail", 1, 1)


# ---- each element's file (quality.bin, M20.9c, ADR-245) ----------------------------------------

#: The fixture the browser's reader is held to (apps/web/test/meshQuality.test.ts).
QUALITY_FIXTURE = (
    Path(__file__).parents[2] / "packages" / "spec" / "fixtures" / "mesh-quality-v1.bin"
)


def four_elements() -> Measured:
    """A clear tetrahedron, one warned on its aspect ratio (both rows), one failed on its
    Jacobian ratio that also warns on its skewness, and a hexahedron warned on its largest angle,
    which has no skewness or shape factor."""
    nan = math.nan
    return measured_with(
        aspect=[1.5, 31.0, 2.0, 1.2],
        jacobian=[1.0, 0.9, 0.01, 0.8],
        skewness=[0.1, 0.2, 0.95, nan],
        shape_factor=[0.9, 0.5, 0.01, nan],
        max_angle=[80.0, 120.0, 150.0, 165.0],
        shape=["tetrahedron", "tetrahedron", "tetrahedron", "hexahedron"],
    )


def test_each_element_file_holds_its_metrics_and_rows() -> None:
    data = element_file(four_elements())
    magic, version, count, metrics = struct.unpack_from("<4sIII", data)
    assert (magic, version, count, metrics) == (b"CFMQ", 1, 4, len(METRICS))
    codes = struct.unpack_from(f"<{metrics}I", data, 16)
    assert codes == tuple(range(len(METRICS)))
    at = 16 + 4 * metrics
    rules = struct.unpack_from("<4H", data, at)
    bit = {r[0]: 1 << k for k, r in enumerate(RULES)}
    assert rules == (
        0,
        bit["aspect_warn"] | bit["aspect_hard"],
        bit["jacobian_fail"] | bit["skewness_warn"],
        bit["max_angle_warn"],
    )
    at += 8  # four rows of two bytes: no padding needed
    values = {}
    for k, name in enumerate(METRICS):
        values[name] = struct.unpack_from("<4f", data, at + 16 * k)
    assert len(data) == at + 16 * len(METRICS)
    assert values["aspect"] == (1.5, 31.0, 2.0, pytest.approx(1.2))
    assert values["jacobian"][2] == pytest.approx(0.01)
    assert math.isnan(values["skewness"][3]) and math.isnan(values["shape_factor"][3])
    # The rows written are the gate's own: their counts are the gate's counts.
    graded = gate(four_elements(), 0, 0)
    for row in graded["rules"]:
        assert row["count"] == sum(1 for r in rules if r & bit[row["id"]]), row["id"]


def test_rows_are_padded_to_four_bytes() -> None:
    data = element_file(measured_with(aspect=[1.0, 2.0, 3.0]))
    # 16 + 11 codes x 4 + 3 rows x 2 + 2 padding, then 11 metrics x 3 values x 4.
    assert len(data) == 16 + 44 + 6 + 2 + 11 * 3 * 4


def test_the_committed_fixture_is_what_the_writer_writes() -> None:
    data = element_file(four_elements())
    if os.environ.get("CLEARFEA_WRITE_FIXTURES") == "1":
        QUALITY_FIXTURE.write_bytes(data)
    assert QUALITY_FIXTURE.read_bytes() == data


# ---- nodes ---------------------------------------------------------------------------------------


def two_tets(positions: list[tuple[float, float, float]], second: list[int]) -> VolumeMesh:
    return VolumeMesh(
        order=1,
        positions=[c for p in positions for c in p],
        elements=[0, 1, 2, 3, *second],
        bodies={1: (0, 1), 2: (1, 1)},
        faces={},
    )


def test_coincident_nodes_count_within_a_body_only() -> None:
    # Body 2's tetrahedron has nodes of its own where body 1's are, as a bond's two sides have.
    bonded = two_tets(RIGHT + [RIGHT[1], RIGHT[2], RIGHT[3], (1, 1, 1)], [4, 5, 6, 7])
    assert node_faults(bonded, math.sqrt(3)) == (0, 0)
    # Within one body, a node twice is a duplicate; an unused node is free.
    one = VolumeMesh(
        1, [c for p in RIGHT + [RIGHT[3], (5, 5, 5)] for c in p], [0, 1, 2, 4], {1: (0, 1)}, {}
    )
    assert node_faults(one, math.sqrt(3)) == (0, 2)
    twice = two_tets(RIGHT + [RIGHT[1], (1, 1, 1)], [4, 2, 3, 5])
    merged = VolumeMesh(1, twice.positions, [0, 1, 2, 3, 4, 2, 3, 5], {1: (0, 2)}, {})
    assert node_faults(merged, math.sqrt(3)) == (1, 0)


# ---- the table of metrics ----------------------------------------------------------------------


def test_statistics_histogram_and_worst_elements() -> None:
    n = 40
    aspect = [1.0 + 0.5 * i for i in range(n)]  # 1 to 20.5
    table = {(m["metric"], m["shape"]): m for m in metric_table(measured_with(aspect=aspect))}
    a = table[("aspect", "tetrahedron")]
    assert (a["count"], a["min"], a["max"]) == (n, 1.0, 20.5)
    assert a["mean"] == pytest.approx(np.mean(aspect)) and a["std"] == pytest.approx(np.std(aspect))
    # Smaller is better: the tail is the 99.9th percentile and the worst are the largest.
    assert a["tail"] == pytest.approx(np.percentile(aspect, 99.9))
    assert [w["element"] for w in a["worst"]] == list(range(n - 1, n - 1 - WORST, -1))
    # Ten bins of 2.9 from 1 to 30: 1, 1.5, ... 3.5 in the first (6 values), and so on.
    assert len(a["histogram"]) == BINS and sum(a["histogram"]) == n
    assert a["histogram"][0] == 6 and a["range"] == [1.0, 30.0]
    # A metric with no value for a shape is left out; volumes are binned up to the largest.
    assert ("skewness", "hexahedron") not in table
    assert table[("volume", "tetrahedron")]["range"] == [0.0, 1.0]


# ---- the curving rule ----------------------------------------------------------------------------


#: The faces of a quadratic tetrahedron as Gmsh's 6-node triangles: corners, then the mid-side
#: nodes of their edges.
TET10_FACES = ((0, 1, 2, 4, 5, 6), (0, 1, 3, 4, 9, 7), (1, 2, 3, 5, 8, 9), (0, 2, 3, 6, 8, 7))


def curved_model(
    gmsh: Any, d: float, *, boundary: bool, large: bool, every: bool = True
) -> list[int]:
    """The flat quadratic tetrahedron with its moved node; when ``boundary``, every face is on the
    boundary (a lone element: no mid-side node is off the model, so nothing can be bent with the
    wall, M20.41), or with ``every`` False only the face holding that node; a far element makes
    the body's diagonal about 170 when ``large`` (so a boundary node may move 0.85), else about
    1.42 (0.0071: 0.5 % of it, ADR-283)."""
    elements = [flat_tet10(d)]
    if large:
        elements.append(quadratic([(p[0] + 99, p[1] + 99, p[2] + 99) for p in RIGHT], TET10_EDGES))
    nodes = add_body(gmsh, 1, TET10, elements)
    if boundary:
        gmsh.model.addDiscreteEntity(2, 1)
        faces = TET10_FACES if every else TET10_FACES[:1]
        gmsh.model.mesh.addElementsByType(
            1,
            TRIANGLE6,
            list(range(100, 100 + len(faces))),
            [nodes[i] for face in faces for i in face],
        )
    return nodes


def node_position(gmsh: Any, tag: int) -> list[float]:
    return list(gmsh.model.mesh.getNode(tag)[0])


def test_the_limit_of_a_boundary_move() -> None:
    # Half a percent of the body's diagonal, whatever the edge (ADR-283).
    assert curving.allowed_move(np.array([1000.0])) == pytest.approx([5.0])
    assert curving.allowed_move(np.array([10.0])) == pytest.approx([0.05])


def test_an_element_that_fails_only_when_curved_gets_straight_edges(gmsh: Any) -> None:
    nodes = curved_model(gmsh, 0.09, boundary=True, large=True)
    record, total = curving.straighten_failing(gmsh)
    assert total == 2
    assert record == {
        "curved": 1,
        "putBack": 0,
        "bent": 0,
        "straightened": 1,
        "partly": 0,
        "overLimit": 0,
        "largestBoundaryMove": pytest.approx(0.09),
    }
    assert node_position(gmsh, nodes[5]) == pytest.approx([0.5, 0.5, 0.0])
    assert measure(gmsh, 2).values["jacobian"][0] == pytest.approx(1)


def test_a_boundary_node_moves_no_farther_than_allowed(gmsh: Any) -> None:
    nodes = curved_model(gmsh, 0.09, boundary=True, large=False)
    record, _ = curving.straighten_failing(gmsh)
    assert record == {
        "curved": 1,
        "putBack": 0,
        "bent": 0,
        "straightened": 0,
        "partly": 0,
        "overLimit": 1,
        "largestBoundaryMove": 0.0,
    }
    assert node_position(gmsh, nodes[5]) == pytest.approx([0.5, 0.5, 0.09])
    # So the element keeps its curved edges and the gate fails it. Its corners
    # make a flat tetrahedron, which the skewness row also counts.
    assert counts(gate(measure(gmsh, 2), 0, 0)) == {"jacobian_fail": 1, "skewness_warn": 1}


def test_an_inside_node_has_no_limit(gmsh: Any) -> None:
    nodes = curved_model(gmsh, 0.09, boundary=False, large=False)
    record, _ = curving.straighten_failing(gmsh)
    assert (record["straightened"], record["overLimit"], record["largestBoundaryMove"]) == (
        1,
        0,
        0.0,
    )
    assert node_position(gmsh, nodes[5]) == pytest.approx([0.5, 0.5, 0.0])


def test_an_element_that_only_warns_keeps_its_curved_edges(gmsh: Any) -> None:
    nodes = curved_model(gmsh, 0.08, boundary=False, large=False)
    record, _ = curving.straighten_failing(gmsh)
    assert (record["curved"], record["straightened"]) == (1, 0)
    assert node_position(gmsh, nodes[5]) == pytest.approx([0.5, 0.5, 0.08])
    assert counts(gate(measure(gmsh, 2), 0, 0)) == {"jacobian_warn": 1, "skewness_warn": 1}


def test_a_linear_mesh_has_nothing_to_curve(gmsh: Any) -> None:
    add_body(gmsh, 1, TET4, [RIGHT])
    assert curving.straighten_failing(gmsh) == (curving.empty_record(), 0)
