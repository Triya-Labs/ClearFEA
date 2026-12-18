# SPDX-License-Identifier: AGPL-3.0-or-later
"""The spread round the largest nodal von Mises stress, and the warning that asks for it (M21.15,
ADR-315). Physics-critical; no solver runs here.

tests/fixtures/hex-peaks/ holds what CalculiX 2.21 (the worker image's) wrote for three decks of
``<name>.json`` on ``hex_block`` (tests/deck_meshes.py), steel, E = 200 GPa, ν = 0.3:

- ``bending``: a bar 20 x 10 x 10 mm of 2 x 2 x 1 C3D20R elements, held by frictionless
  supports on its x = 0 and z = 0 sides and a foundation of 1e-4 N/mm³ on its y = 0 side, and
  bent by a pressure of -20 (y - 5) MPa on its x = 20 mm end: pure bending, σxx from -100 MPa at
  y = 0 to 100 MPa at y = 10 mm, which the elements reproduce exactly. The points nearest the
  top lie a fifth of an element below it, at y = 7.5 + 2.5 / √3 mm, where σxx is
  100 (2 y / 10 - 1) = 78.87 MPa: the nodal peak is 1 / 0.7887 - 1 = 26.8 % above them.
- ``cantilever`` and ``cantilever-full``: a bar 40 x 10 x 10 mm of 4 x 2 x 1 elements, C3D20R
  and C3D20, fixed on its x = 0 end and loaded by 500 N down y on its x = 40 mm end. The fixed
  end stops the Poisson contraction, and the stress there is not one the elements reproduce.
- ``tube-full``: a quarter of a tube of 40 and 120 mm radii, 10 mm long, one C3D20 through the
  wall and six round it (ring_place: curved elements), frictionless on both cut faces and both
  ends, 10 MPa inside (the second reading of M21.15). On curved elements CalculiX's C3D20
  extrapolation is a least-squares fit of the element's own 20-term field to its 27 points, not
  the triquadratic field through them, which misses its nodal stresses by 0.15 % of the peak.
- ``bending-one`` and ``tube``: one element through a wall, where the elements round the peak
  cannot disagree through it: ``bending``'s bar and load on 2 x 1 x 1 C3D20R, its peak exact and
  its points nearest the top 21 % of the height below it, and ``tube-full``'s tube on C3D20R, its
  peak 13.29 MPa, 31.8 % below Lamé's 19.49 MPa (asked for after the second reading).

Each of these, the hex-mixed fixture (C3D20R and C3D10, test_results_hex.py) and the solve
fixture (two C3D10) also holds results.spread's extrapolation to CalculiX's own: averaging the
elements' extrapolated tensors over each node gives the result file's nodal stresses to the
.dat file's seven significant digits.
"""

import json
import math
from array import array
from pathlib import Path

import numpy as np
import pytest

from clearfea_worker.deck import generate_deck
from clearfea_worker.meshing.volume import VolumeMesh
from clearfea_worker.results import read_results
from clearfea_worker.results.dat import DatError
from clearfea_worker.results.fields import NodalFields, read_fields, von_mises_field
from clearfea_worker.results.integration import PointExtremes, PointValue, read_point_extremes
from clearfea_worker.results.spread import (
    HEX_CORNERS,
    PEAK_SHARE,
    TET_POINTS,
    extrapolation,
    peak_patch,
    peak_spread,
    spans_a_wall,
    von_mises,
)
from clearfea_worker.results.summary import (
    POINT_DIFFERENCE_LIMIT,
    SPREAD_LIMIT,
    integration_points,
    points_per_element,
    spread_of,
)
from clearfea_worker.spec.simulation_schema import SimulationSpec

from . import test_results_hex as hexes
from .deck_meshes import hex_beside_tet_cube, hex_block, ring_place, two_tets
from .test_deck import fixture_spec
from .test_result_quantities import row, write_dat

FIXTURES = Path(__file__).resolve().parent / "fixtures"
PEAKS = FIXTURES / "hex-peaks"

#: The .dat file's seven significant digits, as a share of the largest stress.
DIGITS = 1e-4


def peaks_mesh(name: str) -> VolumeMesh:
    if name == "bending":
        return hex_block((2, 2, 1), (0.02, 0.01, 0.01))
    if name == "bending-one":
        return hex_block((2, 1, 1), (0.02, 0.01, 0.01))
    if name in ("tube", "tube-full"):
        return hex_block((1, 6, 1), (1, 1, 1), ring_place(0.04, 0.12, math.pi / 2, 0.01))
    return hex_block((4, 2, 1), (0.04, 0.01, 0.01))


def peaks_spec(name: str) -> SimulationSpec:
    return SimulationSpec.model_validate(json.loads((PEAKS / f"{name}.json").read_text()))


#: Every fixture solved by CalculiX: its spec, mesh and the stem of its .frd and .dat files.
SOLVED = {
    "solve": (lambda: SimulationSpec.model_validate(fixture_spec()), lambda: two_tets(order=2)),
    "hex-mixed": (lambda: SimulationSpec.model_validate(hexes.spec()), hex_beside_tet_cube),
    **{
        name: (lambda name=name: peaks_spec(name), lambda name=name: peaks_mesh(name))
        for name in ("bending", "bending-one", "cantilever", "cantilever-full", "tube", "tube-full")
    },
}


def stem(name: str) -> Path:
    return {"solve": FIXTURES / "solve" / "job", "hex-mixed": FIXTURES / "hex-mixed" / "job"}.get(
        name, PEAKS / name
    )


def blocks(mesh: VolumeMesh) -> list[tuple[int, int, int, np.ndarray]]:
    """Each body: tag, first element, nodes per element and its (count × nodes) nodes."""
    out, offset = [], 0
    for tag, (first, count) in sorted(mesh.bodies.items(), key=lambda b: b[1][0]):
        npe = mesh.element_type(tag).nodes
        conn = np.asarray(mesh.elements[offset : offset + count * npe]).reshape(count, npe)
        out.append((tag, first, npe, conn))
        offset += count * npe
    return out


# --- The fixtures' decks ---


@pytest.mark.parametrize(
    "name", ["bending", "bending-one", "cantilever", "cantilever-full", "tube", "tube-full"]
)
def test_each_fixture_is_the_deck_this_code_writes(name: str) -> None:
    assert generate_deck(peaks_spec(name), peaks_mesh(name)) == (PEAKS / f"{name}.inp").read_text()


# --- The extrapolation, against CalculiX's own ---


@pytest.mark.parametrize("name", list(SOLVED))
def test_averaging_the_extrapolated_points_gives_calculixs_nodal_stresses(name: str) -> None:
    spec, mesh = SOLVED[name][0](), SOLVED[name][1]()
    stress = np.asarray(read_fields(Path(f"{stem(name)}.frd"), mesh.node_count).stress)
    stress = stress.reshape(-1, 6)
    keep = np.ones(mesh.element_count, dtype=bool)
    sets = [f"B{tag}" for tag in mesh.bodies]
    kept = read_point_extremes(Path(f"{stem(name)}.dat"), sets, mesh.element_count, keep).kept
    assert kept is not None and len(kept) == mesh.element_count
    counts = points_per_element(spec, mesh)
    sums = np.zeros_like(stress)
    shares = np.zeros(mesh.node_count)
    for tag, first, npe, conn in blocks(mesh):
        matrix = extrapolation(npe, counts[tag])
        for k, nodes in enumerate(conn):
            assert kept[first + k].shape == (counts[tag], 6)
            np.add.at(sums, nodes, matrix @ kept[first + k])
            np.add.at(shares, nodes, 1.0)
    mine = sums / shares[:, None]
    assert np.abs(mine - stress).max() < DIGITS * von_mises(stress).max()


def test_each_element_type_has_its_points() -> None:
    hexes_reduced = peaks_spec("cantilever")
    assert points_per_element(hexes_reduced, peaks_mesh("cantilever")) == {1: 8}
    assert points_per_element(peaks_spec("cantilever-full"), peaks_mesh("cantilever")) == {1: 27}
    assert points_per_element(
        SimulationSpec.model_validate(hexes.spec()), hex_beside_tet_cube()
    ) == {
        1: 8,
        2: 4,
    }
    first_order = SimulationSpec.model_validate(fixture_spec())
    assert points_per_element(first_order, two_tets(order=1)) == {1: 1}
    with pytest.raises(ValueError, match="No extrapolation of 8 integration points to 10 nodes"):
        extrapolation(10, 8)


def linear_field(points: np.ndarray) -> np.ndarray:
    """A stress that changes linearly in every component, at (n × 3) points in metres: about
    100 MPa at the origin, changing by about as much over 10 mm."""
    base = np.array([1.0, -2.0, 0.5, 0.3, -0.7, 0.2]) * 1e8
    along_x = np.array([3, 1, -2, 1, 2, -1]) * 1e10
    along_y = np.array([-1, 4, 1, 1, -3, 2]) * 1e10
    along_z = np.array([2, -2, 1, -1, 1, 3]) * 1e10
    x, y, z = points[:, 0], points[:, 1], points[:, 2]
    return base + np.outer(x, along_x) + np.outer(y, along_y) + np.outer(z, along_z)


def test_a_linear_stress_in_tetrahedra_is_extrapolated_to_itself() -> None:
    # A straight-edged C3D10 maps its natural coordinates to space linearly, so a point's place
    # is its barycentric mix of the corners, and a linear stress at the points is the same
    # linear stress at every node: no spread, however steep it is.
    mesh = two_tets(order=2)
    positions = np.asarray(mesh.positions).reshape(-1, 3)
    conn = np.asarray(mesh.elements).reshape(-1, 10)
    weights = np.column_stack([1 - TET_POINTS.sum(axis=1), TET_POINTS])
    own = {}
    for k, nodes in enumerate(conn):
        own[k] = linear_field(weights @ positions[nodes[:4]])
        got = extrapolation(10, 4) @ own[k]
        assert np.allclose(got, linear_field(positions[nodes]), rtol=0, atol=1e-6 * 1e8)
    stress = linear_field(positions)
    peak = int(np.argmax(von_mises(stress)))
    assert peak_spread(mesh, stress, peak, own, {1: 4}) < 1e-12
    # A C3D4 is constant at its one point.
    assert np.array_equal(extrapolation(4, 1), np.ones((4, 1)))


def test_a_linear_stress_in_hexahedra_is_extrapolated_to_itself() -> None:
    # A straight box: a point's place is the trilinear mix of the element's corners.
    mesh = hex_block((2, 2, 1), (0.02, 0.01, 0.01))
    positions = np.asarray(mesh.positions).reshape(-1, 3)
    conn = np.asarray(mesh.elements).reshape(-1, 20)
    for points in (8, 27):
        per_axis = (
            (-1 / np.sqrt(3), 1 / np.sqrt(3)) if points == 8 else (-np.sqrt(0.6), 0, np.sqrt(0.6))
        )
        natural = np.array([[x, y, z] for z in per_axis for y in per_axis for x in per_axis])
        shape = np.prod(1 + natural[:, None, :] * HEX_CORNERS[None, :, :], axis=2) / 8
        own = {}
        for k, nodes in enumerate(conn):
            own[k] = linear_field(shape @ positions[nodes[:8]])
            got = extrapolation(20, points) @ own[k]
            assert np.allclose(got, linear_field(positions[nodes]), rtol=0, atol=1e-6 * 1e8)
        stress = linear_field(positions)
        peak = int(np.argmax(von_mises(stress)))
        assert peak_spread(mesh, stress, peak, own, {1: points}) < 1e-12


# --- The spread, worked by hand ---


def test_two_elements_that_disagree_on_their_face() -> None:
    # Two C3D20R elements side by side along x, each with the same tension at all its points:
    # 100 MPa in the first and 120 MPa in the second. The nodes of the face they share average
    # 110 MPa, so the peak, 120 MPa, is at a node of the second alone; every node of the second
    # is looked at, and at the shared face each element's own stress is 10 MPa from the
    # average, against the 110 MPa there (more than half the peak): a spread of 1 / 11.
    mesh = hex_block((2, 1, 1), (0.02, 0.01, 0.01))
    tension = {0: 100e6, 1: 120e6}
    own = {k: np.tile([s, 0, 0, 0, 0, 0], (8, 1)).astype(float) for k, s in tension.items()}
    conn = np.asarray(mesh.elements).reshape(2, 20)
    stress = np.zeros((mesh.node_count, 6))
    stress[conn[0], 0] = 100e6
    stress[conn[1], 0] = 120e6
    stress[np.intersect1d(conn[0], conn[1]), 0] = 110e6
    peak = int(np.argmax(von_mises(stress)))
    nodes, elements = peak_patch(mesh, peak)
    assert set(np.flatnonzero(nodes)) == set(conn[1]) and elements.tolist() == [True, True]
    assert peak_spread(mesh, stress, peak, own, {1: 8}) == pytest.approx(1 / 11, rel=1e-12)
    # A node of less than half the peak's stress is weighed against half the peak: with the
    # first element at 30 MPa the shared face averages 75 MPa, each element 45 MPa from it,
    # against 75 MPa there, and with it at 0 the face averages 60, each element 60 from it,
    # against half the peak, 60 MPa.
    for low, expected in ((30e6, 45 / 75), (0.0, 60 / 60)):
        own[0][:, 0] = low
        stress[conn[0], 0] = low
        stress[conn[1], 0] = 120e6
        stress[np.intersect1d(conn[0], conn[1]), 0] = (low + 120e6) / 2
        assert PEAK_SHARE == 0.5
        assert peak_spread(mesh, stress, peak, own, {1: 8}) == pytest.approx(expected, rel=1e-12)


def test_no_stress_has_no_spread() -> None:
    mesh = hex_block((2, 1, 1), (0.02, 0.01, 0.01))
    own = {k: np.zeros((8, 6)) for k in range(2)}
    assert peak_spread(mesh, np.zeros((mesh.node_count, 6)), 0, own, {1: 8}) == 0.0


# --- One element through a wall (the second reading of M21.15) ---


def bent_through_y(mesh: VolumeMesh) -> np.ndarray:
    """σxx = 100 MPa · (2 y / 10 mm − 1) at every node: bending through the height."""
    positions = np.asarray(mesh.positions).reshape(-1, 3)
    stress = np.zeros((mesh.node_count, 6))
    stress[:, 0] = 100e6 * (2 * positions[:, 1] / 0.01 - 1)
    return stress


def test_one_element_through_a_wall_the_stress_changes_across_spans_it() -> None:
    # One element through the height: the elements holding the top's peak reach the bottom,
    # where the stress is another, so none lies beside them through the height to disagree.
    one = hex_block((2, 1, 1), (0.02, 0.01, 0.01))
    stress = bent_through_y(one)
    peak = int(np.argmax(von_mises(stress) + np.asarray(one.positions).reshape(-1, 3)[:, 1]))
    assert spans_a_wall(one, stress, peak, SPREAD_LIMIT)
    # Two through the height: the element beside it through the height can disagree.
    two = hex_block((2, 2, 1), (0.02, 0.01, 0.01))
    stress = bent_through_y(two)
    peak = int(np.argmax(von_mises(stress) + np.asarray(two.positions).reshape(-1, 3)[:, 1]))
    assert not spans_a_wall(two, stress, peak, SPREAD_LIMIT)
    # One through where the stress does not change across it (here z, one element through the
    # width, the stress the same at every z) is no blind spot.
    assert not spans_a_wall(hex_block((2, 2, 1), (0.02, 0.01, 0.01)), stress, peak, SPREAD_LIMIT)
    # Tetrahedra are not looked at.
    tets = two_tets(order=2)
    tet_stress = np.zeros((tets.node_count, 6))
    tet_stress[:, 0] = np.arange(tets.node_count) * 1e6
    assert not spans_a_wall(tets, tet_stress, tets.node_count - 1, SPREAD_LIMIT)


def test_a_thick_tube_one_element_through_its_wall_warns() -> None:
    # Every element round the bore is the same, so they agree there whatever their error
    # through the wall (a spread of 0.9 %); the peak is 25 % below Lamé's 19.49 MPa. Only the
    # 10 % line, as before M21.15, says so.
    name = "tube-full"
    spec, mesh = peaks_spec(name), peaks_mesh(name)
    _, result = read_results(spec, mesh, PEAKS / f"{name}.frd", PEAKS / f"{name}.dat", "2.21")
    points = result.integration_points
    assert points is not None and result.von_mises is not None
    assert result.von_mises.max.value == pytest.approx(14.545e6, rel=1e-3)
    assert points.difference == pytest.approx(0.211, abs=1e-3)
    assert points.spread is None and points.warned
    fields = read_fields(PEAKS / f"{name}.frd", mesh.node_count)
    stress = np.asarray(fields.stress).reshape(-1, 6)
    peak = int(np.argmax(von_mises(stress)))
    _, keep = peak_patch(mesh, peak)
    sets = [f"B{tag}" for tag in mesh.bodies]
    kept = read_point_extremes(PEAKS / f"{name}.dat", sets, mesh.element_count, keep).kept
    assert kept is not None
    blind = peak_spread(mesh, stress, peak, kept, points_per_element(spec, mesh))
    assert blind < SPREAD_LIMIT


@pytest.mark.parametrize(
    ("name", "peak", "difference"),
    [
        # Exact bending one C3D20R through the height: the peak is right, but the points
        # nearest the top lie 21 % of the height below it, and nothing beside the element
        # through the height can show that it follows the stress.
        ("bending-one", 100e6, 1 / (2 * (5 + 5 / np.sqrt(3)) / 10 - 1) - 1),
        # The thick tube (ro/ri = 3) one C3D20R through its wall: its peak 31.8 % below Lamé's
        # 19.49 MPa, the six elements round the bore agreeing there to 0.4 %.
        ("tube", 13.29e6, 0.296),
    ],
)
def test_one_element_through_a_wall_has_no_spread_and_warns(
    name: str, peak: float, difference: float
) -> None:
    spec, mesh = peaks_spec(name), peaks_mesh(name)
    _, result = read_results(spec, mesh, PEAKS / f"{name}.frd", PEAKS / f"{name}.dat", "2.21")
    points = result.integration_points
    assert points is not None and result.von_mises is not None
    assert result.von_mises.max.value == pytest.approx(peak, rel=1e-3)
    assert points.difference == pytest.approx(difference, abs=1e-3)
    assert points.spread is None and points.warned
    # Measured, the spread would have silenced both: the elements agree round the peak.
    fields = read_fields(PEAKS / f"{name}.frd", mesh.node_count)
    stress = np.asarray(fields.stress).reshape(-1, 6)
    top = int(np.argmax(von_mises(stress)))
    _, keep = peak_patch(mesh, top)
    sets = [f"B{tag}" for tag in mesh.bodies]
    kept = read_point_extremes(PEAKS / f"{name}.dat", sets, mesh.element_count, keep).kept
    assert kept is not None
    assert peak_spread(mesh, stress, top, kept, points_per_element(spec, mesh)) < SPREAD_LIMIT / 5


def test_a_peak_on_one_element_through_a_wall_has_no_spread_and_warns_on_the_line() -> None:
    # Whatever the elements' own stresses, a spread there would be blind through the wall: the
    # run carries none, and the 10 % line alone decides, as before M21.15.
    mesh = hex_block((2, 1, 1), (0.02, 0.01, 0.01))
    stress = bent_through_y(mesh)
    peak = int(np.argmax(von_mises(stress) + np.asarray(mesh.positions).reshape(-1, 3)[:, 1]))
    _, keep = peak_patch(mesh, peak)
    at = PointValue(value=1e6, element=0, point=1)
    kept = {k: np.zeros((8, 6)) for k in np.flatnonzero(keep)}
    extremes = PointExtremes(
        von_mises=at, tresca=at, principal1=at, principal3=at, points=16, kept=kept
    )
    zeros = array("d", [0.0] * (3 * mesh.node_count))
    fields = NodalFields(mesh.node_count, zeros, array("d", stress.ravel()), zeros + zeros)
    spec = peaks_spec("bending")
    assert spread_of(spec, mesh, fields, peak, extremes) is None
    assert integration_points(mesh, extremes, 1.2e6, 0.0, None)["warned"] is True


# --- The warning on CalculiX's results ---


def test_exact_bending_through_two_hexahedra_does_not_warn() -> None:
    name = "bending"
    spec, mesh = peaks_spec(name), peaks_mesh(name)
    _, result = read_results(spec, mesh, PEAKS / f"{name}.frd", PEAKS / f"{name}.dat", "2.21")
    points = result.integration_points
    assert points is not None and result.von_mises is not None
    assert result.von_mises.max.value == pytest.approx(100e6, rel=DIGITS)
    assert points.von_mises.value == pytest.approx(
        100e6 * (2 * (7.5 + 2.5 / np.sqrt(3)) / 10 - 1), rel=DIGITS
    )
    assert points.difference == pytest.approx(
        1 / (2 * (7.5 + 2.5 / np.sqrt(3)) / 10 - 1) - 1, abs=DIGITS
    )
    assert points.difference > POINT_DIFFERENCE_LIMIT
    # The elements agree at every node round the peak: the stress is one they reproduce.
    assert points.spread is not None and points.spread < DIGITS
    assert not points.warned


@pytest.mark.parametrize(
    ("name", "difference", "spread"),
    [("cantilever", 0.244, 0.214), ("cantilever-full", 0.114, 0.134)],
)
def test_a_fixed_end_disagrees_and_warns(name: str, difference: float, spread: float) -> None:
    spec, mesh = peaks_spec(name), peaks_mesh(name)
    _, result = read_results(spec, mesh, PEAKS / f"{name}.frd", PEAKS / f"{name}.dat", "2.21")
    points = result.integration_points
    assert points is not None
    assert points.difference == pytest.approx(difference, abs=1e-3)
    assert points.warned
    # The bar is one element across its width, and at the fixed end the stress changes across
    # it: the run carries no spread and warns on the 10 % line alone. The elements round the
    # peak disagree anyway.
    assert points.spread is None
    fields = read_fields(PEAKS / f"{name}.frd", mesh.node_count)
    stress = np.asarray(fields.stress).reshape(-1, 6)
    peak = int(np.argmax(von_mises(stress)))
    assert spans_a_wall(mesh, stress, peak, SPREAD_LIMIT)
    _, keep = peak_patch(mesh, peak)
    sets = [f"B{tag}" for tag in mesh.bodies]
    kept = read_point_extremes(PEAKS / f"{name}.dat", sets, mesh.element_count, keep).kept
    assert kept is not None
    measured = peak_spread(mesh, stress, peak, kept, points_per_element(spec, mesh))
    assert measured == pytest.approx(spread, abs=1e-3)


def test_the_rule() -> None:
    mesh = hex_beside_tet_cube()
    at = PointValue(value=1e6, element=0, point=1)
    extremes = PointExtremes(von_mises=at, tresca=at, principal1=at, principal3=at, points=8)
    assert SPREAD_LIMIT == 0.05
    # Past the 10 % line, the result warns where the elements disagree by more than 5 %.
    assert integration_points(mesh, extremes, 1.2e6, 0.0, 0.06)["warned"] is True
    assert integration_points(mesh, extremes, 1.2e6, 0.0, 0.04)["warned"] is False
    # Within the line it does not, however much they disagree.
    assert integration_points(mesh, extremes, 1.05e6, 0.0, 0.5)["warned"] is False
    # Without a spread (not measured), the 10 % line alone, as before M21.15.
    assert integration_points(mesh, extremes, 1.2e6)["warned"] is True


# --- The reader keeps the points of the elements asked for ---


def test_keeps_the_points_of_the_elements_asked_for(tmp_path: Path) -> None:
    path = tmp_path / "job.dat"
    write_dat(
        path,
        [
            ("B1", [row(1, 1, 9, 9, 9, 9, 9, 9), row(2, 1, 9, 9, 9, 9, 9, 9)]),
            # The last block counts; its points out of order in the file.
            (
                "B1",
                [
                    row(2, 2, 7, 8, 9, 10, 11, 12),
                    row(1, 1, 0, 0, 0, 0, 0, 0),
                    row(2, 1, 1, 2, 3, 4, 5, 6),
                ],
            ),
        ],
    )
    got = read_point_extremes(path, ["B1"], 2, np.array([False, True]))
    assert got.kept is not None and list(got.kept) == [1]
    # The .dat file's shears are xy, xz, yz; the result file's xy, yz, zx.
    assert got.kept[1].tolist() == [[1, 2, 3, 4, 6, 5], [7, 8, 9, 10, 12, 11]]
    assert read_point_extremes(path, ["B1"], 2).kept is None


def test_refuses_a_point_given_twice(tmp_path: Path) -> None:
    path = tmp_path / "job.dat"
    write_dat(path, [("B1", [row(1, 1, 1, 2, 3, 4, 5, 6), row(1, 1, 1, 2, 3, 4, 5, 6)])])
    with pytest.raises(DatError, match="points of element 1 in the .dat file are not numbered"):
        read_point_extremes(path, ["B1"], 2, np.array([True, False]))


def test_refuses_an_element_with_too_few_points() -> None:
    name = "cantilever"
    spec, mesh = peaks_spec(name), peaks_mesh(name)
    fields = read_fields(PEAKS / f"{name}.frd", mesh.node_count)
    peak = int(np.argmax(np.asarray(von_mises_field(fields))))
    _, keep = peak_patch(mesh, peak)
    sets = [f"B{tag}" for tag in mesh.bodies]
    kept = read_point_extremes(PEAKS / f"{name}.dat", sets, mesh.element_count, keep)
    assert kept.kept is not None
    element = min(kept.kept)
    kept.kept[element] = kept.kept[element][:4]
    with pytest.raises(
        DatError, match=f"4 integration points for element {element + 1}, not the 8"
    ):
        spread_of(spec, mesh, fields, peak, kept)
