# SPDX-License-Identifier: AGPL-3.0-or-later
"""A model too large to mesh refused before its volume mesh is made (M20.40, ADR-270; M20.43,
ADR-274).

The engine counts each body from its surface mesh before the volume mesh, and refuses one over its
per-body limit; a body its count put under the limit, and a model whose bodies each fit, were
meshed whole and refused only then. ClearFEA counts each body again from the same surface mesh, by
one size (`counting.at_least`, `counting.counted`) and by the sizes Gmsh carries inside it from the
faces (`counting.weighted`, ADR-274). Each is far over the real count on some bodies (by one size
on a body with grooves on its faces, by the sizes inside on one with a hole far finer than the
elements around it); the smaller of the two (`counting.least`) was at most 1.156 times it, on a
grooved shaft where both are over it. A body whose smaller count passes the per-body limit by 1.5
times is refused there, and so is a model whose bodies' counts add up past the limit of a whole
mesh by it, or by 1.25 times by ADR-270's counts (`counting.whole_model`). The
refusal says how many elements, how far over which limit, where the count was made, what makes it
and what to simplify (`meshing.too_large_words`). The counts are made only where they were
measured (`counting.applies`): not with a local size, which brought one body's real count under
ClearFEA's count by one size.
"""

import json
import math
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.meshing.mesher import LocalSize, MeshFailure
from clearfea_worker.prep import child, counting, importing, mesh_engine, meshing
from clearfea_worker.prep.sizing import Sizing, global_sizes, legacy
from clearfea_worker.spec.geometry_schema import Topology

from .step_models import block_with_hole, grooved_block, grooved_shaft, two_blocks

MM = 1e-3
#: The area a triangle of size h covers.
TRIANGLE = math.sqrt(3.0) / 4.0


def triangles(area: float, size: float) -> int:
    return round(area / (TRIANGLE * size * size))


# ---- the count (pure) ---------------------------------------------------------------------------


def test_the_mean_size_of_one_face_is_the_size_of_its_triangles() -> None:
    size = counting.mean_size([(1.0, triangles(1.0, 0.01))])
    assert size == pytest.approx(0.01, rel=1e-3)


def test_a_small_face_of_fine_triangles_counts_by_its_area() -> None:
    # A face of 1 m2 at 10 mm and a fillet of 2 cm2 at 0.1 mm: the fillet has more triangles than
    # the face, yet the body's mean size stays near the face's.
    faces = [(1.0, triangles(1.0, 0.01)), (2e-4, triangles(2e-4, 1e-4))]
    assert faces[1][1] > faces[0][1]
    size = counting.mean_size(faces)
    assert size is not None and 0.0098 < size < 0.01


def test_no_size_and_no_count_without_a_meshed_face() -> None:
    assert counting.mean_size([]) is None
    assert counting.mean_size([(1.0, 0), (0.0, 12)]) is None
    assert counting.at_least(1.0, []) == 0
    assert counting.at_least(0.0, [(1.0, 100)]) == 0


def test_the_count_is_the_volume_over_the_mean_size_cubed_times_the_constant() -> None:
    faces = [(0.06, triangles(0.06, 0.01))]  # a 100 mm cube's surface at 10 mm
    size = counting.mean_size(faces)
    assert size is not None
    expected = counting.ELEMENTS_PER_MEAN_SIZE_CUBED * 1e-3 / size**3
    assert counting.at_least(1e-3, faces) == int(expected)
    assert 3_000 < counting.at_least(1e-3, faces) < 4_000


# ---- in the engine's check (with the engine's functions stood in) ------------------------------


# ---- the size-weighted count (pure) -------------------------------------------------------------


def box_surface(
    n: int, sides: tuple[float, float, float] = (1.0, 1.0, 1.0)
) -> tuple[Any, Any, Any]:
    """The surface of a box of ``sides`` as n x n squares a face, each as two triangles, and each
    node's rank (0 at a corner, 1 on an edge, 2 inside a face)."""
    import numpy as np

    points: list[tuple[float, float, float]] = []
    cells: list[tuple[int, int, int]] = []
    for axis in range(3):
        u, v = [a for a in range(3) if a != axis]
        for side in (0.0, sides[axis]):
            start = len(points)
            for i in range(n + 1):
                for j in range(n + 1):
                    p = [0.0, 0.0, 0.0]
                    p[axis], p[u], p[v] = side, sides[u] * i / n, sides[v] * j / n
                    points.append((p[0], p[1], p[2]))
            for i in range(n):
                for j in range(n):
                    a = start + i * (n + 1) + j
                    cells += [(a, a + n + 1, a + n + 2), (a, a + n + 2, a + 1)]
    xyz = np.array(points)
    # The faces share their edges' nodes: one node to a place.
    _, first, back = np.unique(np.round(xyz, 12), axis=0, return_index=True, return_inverse=True)
    kept = xyz[first]
    on_sides = (np.isclose(kept, 0.0) | np.isclose(kept, np.array(sides))).sum(axis=1)
    return kept, back.reshape(-1)[np.array(cells)], 3 - on_sides


def test_a_node_s_size_is_its_longest_surface_edge_up_to_the_largest_size() -> None:
    import numpy as np

    points = np.array([[0.0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]])
    cells = np.array([[0, 1, 2], [0, 2, 3]])
    sizes = counting.node_sizes(points, cells, 10.0)
    assert sizes == pytest.approx([math.sqrt(2), 1, math.sqrt(2), 1])
    assert counting.node_sizes(points, cells, 1.2) == pytest.approx([1.2, 1, 1.2, 1])


def test_the_nodes_kept_are_one_to_a_cell_of_three_times_their_size() -> None:
    import numpy as np

    grid = np.stack(np.meshgrid(*[np.arange(30.0)] * 3, indexing="ij"), -1).reshape(-1, 3)
    kept = counting.thinned(grid + 0.5, np.ones(len(grid)))
    assert len(kept) == 10**3 and list(kept) == sorted(kept)
    # In a cell, the node of the lowest rank.
    rank = np.where((grid == [4, 4, 4]).all(axis=1), 0, 2)
    assert np.flatnonzero(rank == 0)[0] in counting.thinned(grid + 0.5, np.ones(len(grid)), 3, rank)
    # Sizes a factor of two apart are kept apart: the coarse nodes do not take the fine ones'
    # cells.
    sizes = np.where(grid[:, 0] < 15, 1.0, 2.0)
    assert len(counting.thinned(grid + 0.5, sizes)) == 5 * 10 * 10 + 3 * 5 * 5


def test_a_point_is_inside_where_a_ray_from_it_crosses_the_surface_an_odd_number_of_times() -> None:
    import numpy as np

    points, cells, _ = box_surface(4, (2.0, 1.0, 1.0))
    queries = np.array([[1.0, 0.5, 0.5], [0.01, 0.99, 0.5], [2.5, 0.5, 0.5], [1.0, -0.1, 0.5]])
    assert list(counting.inside(queries, points, cells)) == [True, True, False, False]
    # The same, a pair of a ray and a triangle at a time.
    assert list(counting.inside(queries, points, cells, budget=1)) == [True, True, False, False]


def test_the_integral_over_a_tetrahedron_is_exact_for_sizes_carried_linearly() -> None:
    import numpy as np

    corners = np.array([[[0.0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]]])
    volume = counting.tetrahedron_volumes(corners)
    assert volume == pytest.approx([1 / 6])
    # One size: the volume over its cube, less the half percent the sizes are spread apart by.
    one = counting.inverse_size_cubed(np.array([[0.5] * 4]), volume)
    assert one == pytest.approx([4 / 3], rel=5e-3) and one[0] < 4 / 3
    # Sizes 1, 2, 3 and 4 at the corners, against the mean of one over the size cubed at a
    # million points drawn evenly in the tetrahedron.
    sizes = np.array([[1.0, 2.0, 3.0, 4.0]])
    draw = np.random.default_rng(1).dirichlet(np.ones(4), 1_000_000)
    drawn = float(np.mean((draw @ sizes[0]) ** -3.0)) / 6
    assert counting.inverse_size_cubed(sizes, volume)[0] == pytest.approx(drawn, rel=2e-3)
    # Sizes nearly equal are spread a thousandth apart: the integral stays finite and close.
    near = np.array([[1.0, 1.0, 1.0 + 1e-9, 1.0]])
    assert counting.inverse_size_cubed(near, volume)[0] == pytest.approx(1 / 6, rel=1e-2)


def test_a_box_s_size_weighted_integral_is_its_volume_over_its_size_cubed() -> None:
    points, cells, rank = box_surface(20, (2.0, 2.0, 2.0))
    integral, found = counting.weighted(points, cells, 1.0, rank)
    # Every node's longest edge is a square's diagonal.
    size = 2 * math.sqrt(2) / 20
    assert found == pytest.approx(8.0, rel=1e-3)
    assert integral == pytest.approx(8.0 / size**3, rel=0.01)
    # Never above the largest size.
    small, _ = counting.weighted(points, cells, size / 2, rank)
    assert small == pytest.approx(8.0 / (size / 2) ** 3, rel=0.01)
    # Without the corners and edges kept first, the nodes kept cut the box's edges off.
    _, cut = counting.weighted(points, cells, 1.0)
    assert cut < 0.95 * 8.0


def test_a_body_s_count_is_the_smaller_of_its_two() -> None:
    assert counting.ELEMENTS_PER_MEAN_SIZE_CUBED_BESIDE == 4.5
    assert counting.ELEMENTS_PER_INVERSE_SIZE_CUBED == 3.6
    assert counting.least(1_000.0, 2_000.0) == 4_500
    assert counting.least(1_000.0, 1_000.0) == 3_600


def test_each_body_keeps_the_engine_s_count_and_clearfea_s_is_kept_beside_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    facts = {1: (1.0, [(1.0, 100)]), 2: (1.0, [(1.0, 100)]), 3: (1.0, [(1.0, 100)])}
    monkeypatch.setattr(counting, "surface_facts", lambda volumes: {v: facts[v] for v in volumes})
    monkeypatch.setattr(counting, "at_least", lambda volume, faces: 500)
    calls: list[tuple[Any, ...]] = []

    def engine(*args: Any) -> dict[int, int]:
        calls.append(args)
        return {1: 900, 2: 100}  # volume 3 is a part of body 2 (its own inflation layer, say)

    logged: list[str] = []
    wrapped = counting.counted(
        engine, lambda instances: [1, 2, 3], lambda volume_map: {3: 2}, logged.append
    )
    # No body is refused by ClearFEA's count: the engine's check gets its own counts.
    assert wrapped(None, 0.01, 1.5, None, None) == {1: 900, 2: 100}
    assert calls == [(None, 0.01, 1.5, None, None)]
    # ClearFEA's own counts are kept for the whole model.
    assert counting.OURS == {1: 500, 2: 1000}
    assert logged == [
        "ClearFEA's count from the surface mesh: largest 1,000 (body 2; the engine's 100)"
    ]
    # Only the volumes asked about are counted (the engine's fail-fast pre-check of an assembly).
    assert counting.counted(lambda *a: {1: 900}, lambda i: [1, 2, 3], lambda m: {})(only=[1]) == {
        1: 900
    }


def test_a_volume_the_kernel_cannot_size_keeps_the_engine_s_count(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(counting, "surface_facts", lambda volumes: {})
    wrapped = counting.counted(lambda *a: {1: 700}, lambda i: [1], lambda m: {})
    assert wrapped() == {1: 700}


def test_without_sizes_carried_in_from_the_faces_the_engine_s_count_is_left_as_it_is(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The engine turns "Extend sizes from boundary" off only to try what would fit: the inside is
    then at the global size, which ClearFEA's rule does not count (second reading, M4)."""
    monkeypatch.setattr(counting, "surface_facts", lambda volumes: {1: (1.0, [(1.0, 100)])})
    monkeypatch.setattr(counting, "at_least", lambda volume, faces: 5_000)
    counting.OURS.clear()
    counting.OURS.update({1: 600})
    off = counting.counted(lambda *a: {1: 700}, lambda i: [1], lambda m: {}, extended=lambda: False)
    assert off() == {1: 700} and counting.OURS == {1: 600}
    on = counting.counted(lambda *a: {1: 700}, lambda i: [1], lambda m: {}, extended=lambda: True)
    assert on() == {1: 700} and counting.OURS == {1: 5_000}


def test_the_count_is_used_only_where_it_was_measured_to_hold() -> None:
    """ADR-270: the sizing set at a growth of at most the Mechanical preset's, the Delaunay mesher,
    and no local size of any kind."""
    diagonal = 0.17
    assert counting.applies(global_sizes(Sizing(), None, 2, diagonal), False)
    assert counting.applies(global_sizes(Sizing(preset="nonlinear"), None, 2, diagonal), False)
    assert not counting.applies(global_sizes(Sizing(), None, 2, diagonal), True)
    assert not counting.applies(legacy(0.01), False)
    steep = global_sizes(Sizing(preset="custom", growth=1.8), None, 2, diagonal)
    assert steep.growth == 1.8 and not counting.applies(steep, False)
    hxt = global_sizes(Sizing(algorithm="hxt"), None, 2, diagonal)
    assert hxt.algorithm == "hxt" and not counting.applies(hxt, False)


class Over(Exception):
    def __init__(self, message: str, rows: list[dict[str, Any]]) -> None:
        super().__init__(message)
        self.rows = rows


def test_bodies_that_each_fit_but_add_up_past_the_whole_mesh_s_limit_are_refused(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Each body by the smaller of its two counts: neither is under the real count on every body
    # (the second reading's R2 and its grooved bodies), the smaller one was.
    # Refused past the limit by the margin (both counts were over the real count on one body).
    assert counting.WHOLE_MODEL_MARGIN == 1.25
    monkeypatch.setattr(counting, "OURS", {1: 900, 2: 1_000, 3: 100})
    checked = counting.whole_model(lambda *a, **k: {1: 1_000, 2: 900, 3: 200}, 1_500, Over)
    with pytest.raises(Over) as over:
        checked(1, 2, only=None)
    assert over.value.rows == [
        {
            "body": 0,
            counting.WHOLE_MODEL: True,
            "elements": 1_900,
            "cap": 1_500,
            "bodies": [[1, 900], [2, 900], [3, 100]],
        }
    ]
    assert "about 1,900 elements, more than the 1,500 of a whole mesh" in str(over.value)
    # Past the limit, not past the margin: the model is meshed and held to its limit after.
    monkeypatch.setattr(counting, "OURS", {1: 600, 2: 900, 3: 100})
    near = counting.whole_model(lambda *a, **k: {1: 700, 2: 900, 3: 100}, 1_500, Over)
    assert near() == {1: 700, 2: 900, 3: 100}
    # The engine's counts add up past it, ClearFEA's do not: the model goes on.
    monkeypatch.setattr(counting, "OURS", {1: 500, 2: 900})
    engine = counting.whole_model(lambda *a, **k: {1: 1_100, 2: 1_100}, 1_500, Over)
    assert engine() == {1: 1_100, 2: 1_100}
    # ClearFEA's add up past it, the engine's do not: the model goes on too.
    monkeypatch.setattr(counting, "OURS", {1: 1_100, 2: 1_100})
    ours = counting.whole_model(lambda *a, **k: {1: 500, 2: 900}, 1_500, Over)
    assert ours() == {1: 500, 2: 900}
    # A body ClearFEA could not count adds nothing.
    monkeypatch.setattr(counting, "OURS", {1: 1_100})
    unknown = counting.whole_model(lambda *a, **k: {1: 1_100, 2: 1_100}, 1_500, Over)
    assert unknown() == {1: 1_100, 2: 1_100}


def test_a_body_whose_smaller_count_passes_its_limit_by_the_margin_is_refused(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The engine counts body 1 under its limit of 1,000; ClearFEA's smaller count passes 1.5
    times it: the engine's own rows for it, marked, stop the job, as the engine's refusal would."""
    # The smaller count was up to 1.156 times the real count (ADR-274's second reading).
    assert counting.LEAST_MARGIN == 1.5
    monkeypatch.setattr(counting, "OURS", {1: 1_600, 2: 100})
    monkeypatch.setattr(counting, "CUBES", {1: 400.0, 2: 30.0})
    monkeypatch.setattr(counting, "VOLUMES", {1: [1], 2: [2]})
    asked: list[list[int]] = []

    def integral(volumes: list[int], volume: float) -> int | None:
        asked.append(volumes)
        return 420

    def engine(cap_tets: int, order: int, element_type: str = "tetrahedral") -> dict[int, int]:
        return {1: 900, 2: 50}

    def rows(over: dict[int, int], named: dict[str, Any]) -> list[dict[str, Any]]:
        return [{"body": b, "elements": n, "cap": named["cap_tets"]} for b, n in over.items()]

    checked = counting.whole_model(
        engine,
        10_000,
        Over,
        rows,
        lambda r: f"over: {r[0]['elements']:,}",
        integral,
        lambda volumes: 1.0,
    )
    # 4.5 x 400 = 1,800 past 1,500 makes the size-weighted count worth making; 3.6 x 420 = 1,512
    # is the smaller.
    with pytest.raises(Over) as over:
        checked(1_000, 2)
    assert over.value.rows == [
        {"body": 1, "elements": 1_512, "cap": 1_000, counting.CLEARFEA_COUNT: True}
    ]
    assert str(over.value) == "over: 1,512" and asked == [[1]]
    assert counting.LEAST == {1: 1_512} and counting.WEIGHTED == {1: 1_512}
    # Past 1.25 times its limit, not 1.5 times: the body is meshed and held to its limit on its
    # real count.
    assert counting.whole_model(engine, 10_000, Over, rows, str, integral, lambda v: 1.0)(
        1_100, 2
    ) == {1: 900, 2: 50}
    assert counting.LEAST == {1: 1_512}
    # Where the count by its mean size cannot pass the margin, the size-weighted one is not made.
    asked.clear()
    assert counting.whole_model(engine, 10_000, Over, rows, str, integral, lambda v: 1.0)(
        1_200, 2
    ) == {1: 900, 2: 50}
    assert asked == [] and counting.LEAST == {}
    # A count that could not be made (the volume found off the kernel's) refuses nothing.
    lost = counting.whole_model(engine, 10_000, Over, rows, str, lambda v, w: None, lambda v: 1.0)
    assert lost(1_000, 2) == {1: 900, 2: 50}
    # Nor in a job of hexahedra.
    assert counting.whole_model(engine, 10_000, Over, rows, str, integral, lambda v: 1.0)(
        1_000, 2, "hexahedral"
    ) == {1: 900, 2: 50}


def test_the_whole_model_adds_up_each_body_s_larger_count(monkeypatch: pytest.MonkeyPatch) -> None:
    """Each body by the larger of ADR-270's count (the smaller of the engine's and ClearFEA's by
    one size) and its count before the volume mesh, where it was made, added up past 1.5 times the
    whole mesh's limit; ADR-270's counts alone, past 1.25 times it, as before."""
    monkeypatch.setattr(counting, "OURS", {1: 600, 2: 600})
    monkeypatch.setattr(counting, "CUBES", {1: 400.0, 2: 100.0})
    monkeypatch.setattr(counting, "VOLUMES", {1: [1], 2: [2]})

    def engine(cap_tets: int) -> dict[int, int]:
        return {1: 500, 2: 500}

    def rows(over: dict[int, int], named: dict[str, Any]) -> list[dict[str, Any]]:
        return []

    # 500 + 500 by ADR-270's count, under 1.25 x 1,000; body 1 counted at 3.6 x 300 = 1,080
    # before its volume mesh, body 2 at 3.6 x 300 or 4.5 x 100 = 450, under its 500: 1,580, past
    # 1.5 x 1,000.
    checked = counting.whole_model(engine, 1_000, Over, rows, str, lambda v, w: 300, lambda v: 1.0)
    with pytest.raises(Over) as over:
        checked(10_000)
    assert over.value.rows[0]["elements"] == 1_580 and over.value.rows[0]["cap"] == 1_000
    assert over.value.rows[0]["bodies"] == [[1, 1_080], [2, 500]]
    # Past 1.25 times the limit, not 1.5 times: the model is meshed and held to its limit after.
    near = counting.whole_model(engine, 1_100, Over, rows, str, lambda v, w: 300, lambda v: 1.0)
    assert near(10_000) == {1: 500, 2: 500}


def test_the_sizes_that_would_fit_are_judged_by_clearfea_s_count_too(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """While the engine tries which sizes would fit, a body's count is the larger of the engine's
    and ClearFEA's smaller one: the words never name sizes that ClearFEA would refuse."""
    facts = {1: (1.0, [(1.0, 100)])}
    monkeypatch.setattr(counting, "surface_facts", lambda volumes: {v: facts[v] for v in volumes})
    monkeypatch.setattr(counting, "mean_size_cubes", lambda volume, faces: 1_000.0)
    estimates = counting.counted(
        lambda *a: {1: 2_000},
        lambda instances: [1],
        lambda volume_map: {1: 1},
        integral=lambda volumes, volume: 1_000,
    )
    assert estimates() == {1: 2_000}
    tried: list[dict[int, int]] = []

    def verify(err: Exception) -> Exception:
        tried.append(estimates())
        return err

    again = counting.unless_meshed_again(verify, lambda rows: False)
    again(Over("over", [{"body": 1, "elements": 9_000}]))
    # min(4.5 x 1,000, 3.6 x 1,000) = 3,600.
    assert tried == [{1: 3_600}] and counting.SUGGESTING == [False]


def test_a_body_over_its_own_limit_is_refused_by_the_engine_s_check_first() -> None:
    def engine_check(*args: Any, **kwargs: Any) -> dict[int, int]:
        raise Over("body 1 over", [{"body": 1, "elements": 2_000}])

    counting.OURS.clear()
    counting.OURS.update({1: 1_800})
    with pytest.raises(Over) as over:
        counting.whole_model(engine_check, 1_500, Over)()
    assert over.value.rows == [{"body": 1, "elements": 2_000}]


def test_the_sizes_that_would_fit_are_not_tried_where_the_job_meshes_the_body_again() -> None:
    tried: list[Any] = []

    def verify(err: Exception, *args: Any) -> Exception:
        tried.append(args)
        return Over("with the sizes that fit", getattr(err, "rows", []))

    logged: list[str] = []
    refused = Over("over", [{"body": 1, "elements": 2_000}])
    again = counting.unless_meshed_again(verify, lambda rows: rows[0]["body"] == 1, logged.append)
    assert again(refused, 7, 2) is refused
    assert not tried and logged == [
        "The mesh job meshes this body again: the sizes that would fit are not tried"
    ]
    last = Over("over", [{"body": 2, "elements": 2_000}])
    assert str(again(last, 7, 2)) == "with the sizes that fit"
    assert tried == [(7, 2)]
    # No one body's sizes would make the whole model fit: nothing is tried.
    whole = Over("over", [{"body": 0, counting.WHOLE_MODEL: True, "elements": 3_000}])
    assert again(whole, 7, 2) is whole and tried == [(7, 2)]


# ---- the refusal's words (pure) -----------------------------------------------------------------


@pytest.fixture(scope="module")
def block(tmp_path_factory: pytest.TempPathFactory) -> Topology:
    root = tmp_path_factory.mktemp("block")
    importing.import_geometry(block_with_hole(root / "block.step"), root / "import", None)
    return Topology.model_validate_json((root / "import" / "topology.json").read_bytes())


@pytest.fixture(scope="module")
def pair(tmp_path_factory: pytest.TempPathFactory) -> Topology:
    root = tmp_path_factory.mktemp("pair")
    importing.import_geometry(two_blocks(root / "pair.step"), root / "import", None)
    return Topology.model_validate_json((root / "import" / "topology.json").read_bytes())


ESTIMATED = "Body 'Block' (volume 1) estimated at 1,512,000 tetrahedra ..."
MESHED = "Body 'Block' (volume 1) meshed with 1,686,083 tetrahedra ..."
SIZE = "fineness 5 (a largest element of 28.99 mm)"


def row(**extra: Any) -> dict[str, Any]:
    return {
        "body": 1,
        "name": "body 1",
        "elements": 1_512_345,
        "cap": 1_000_000,
        **extra,
    }


def test_a_count_before_the_volume_mesh_is_given_as_about_with_how_far_over(
    block: Topology,
) -> None:
    words = meshing.too_large_words([row()], ESTIMATED, block, SIZE)
    assert words.startswith(
        f"With a mesh size of {SIZE}, Body 1 would get about 1,500,000 elements, 1.5 times the "
        "1,000,000 ClearFEA meshes in one body (counted from its surface mesh, before its volume "
        "mesh was made)."
    )
    assert (
        "a lower fineness, or a larger Global size under Advanced, in the mesh's Settings" in words
    )
    assert "remove the small features the analysis does not need" in words
    # Nothing says what makes the count: the coarser mesh comes first.
    assert "To mesh it: make the mesh coarser" in words
    # A half model is right only with its cut face held, and only under symmetric loads.
    assert (
        "where the part and its loads are symmetric, cut it on its plane of symmetry (Split by "
        "plane), suppress one half and hold the cut face with a Frictionless support." in words
    )
    # One body: nothing to suppress.
    assert "Suppress body" not in words
    assert "local sizes" not in words


def test_a_body_s_count_from_its_surface_mesh_never_says_or_more(block: Topology) -> None:
    """A body is refused before its volume mesh by the engine's count, which can be above the real
    one (second reading, M3): "about" alone."""
    words = meshing.too_large_words([row(ours=1_900_000)], ESTIMATED, block, SIZE)
    assert "would get about 1,500,000 elements, 1.5 times" in words
    assert "or more" not in words


def test_local_sizes_are_named_first_where_the_mesh_has_any(block: Topology) -> None:
    """A local size grades fine elements into a body; it is the cause a user set, so it is named
    first (second reading, R4)."""
    spread = row(extend_off=True, extend_off_elements=110_835)
    words = meshing.too_large_words([spread], ESTIMATED, block, SIZE, local_sizes=True)
    assert "Its local sizes or its smallest faces and edges set small element sizes" in words
    assert "To mesh it: make the local sizes that reach it larger, or remove them; remove" in words


def test_a_count_on_the_volume_mesh_is_given_exactly(block: Topology) -> None:
    words = meshing.too_large_words([row(elements=1_686_083)], MESHED, block, SIZE)
    assert "would get 1,686,083 elements, 1.7 times the 1,000,000" in words
    assert "(counted on its volume mesh)" in words


def test_just_over_the_limit_says_so(block: Topology) -> None:
    words = meshing.too_large_words([row(elements=1_020_000)], MESHED, block, SIZE)
    assert "1,020,000 elements, just over the 1,000,000 ClearFEA meshes in one body" in words


def test_the_words_say_when_small_features_make_the_count(block: Topology) -> None:
    spread = row(extend_off=True, extend_off_elements=110_835)
    words = meshing.too_large_words([spread], ESTIMATED, block, SIZE)
    assert "Its smallest faces and edges set small element sizes that spread" in words
    assert "without that spread it would get about 110,000" in words
    # The small features make the count: removing them comes first.
    assert "To mesh it: remove the small features the analysis does not need" in words
    assert "local sizes" not in words
    # ClearFEA's count refused the body, which the engine had counted under its limit with the
    # spread: the engine's count without the spread is left out, and no larger elements are named.
    suggested = dict(extend_off=True, extend_off_elements=110_835, max_size=0.03, factor=1.0)
    marked = row(**suggested, **{counting.CLEARFEA_COUNT: True})
    words = meshing.too_large_words([marked], ESTIMATED, block, SIZE)
    assert "spread" not in words and "times larger" not in words
    assert "To mesh it: remove the small features the analysis does not need" in words


def test_the_words_say_when_larger_elements_would_not_do(block: Topology) -> None:
    words = meshing.too_large_words([row(no_fit=True, factor=1.31)], ESTIMATED, block, SIZE)
    assert "Elements 1.3 times larger everywhere would not bring it under the limit" in words
    # A coarser mesh would not do: it is not offered.
    assert "make the mesh coarser" not in words
    assert "To mesh it: remove the small features the analysis does not need" in words
    fits = meshing.too_large_words([row(max_size=0.04, factor=1.24)], ESTIMATED, block, SIZE)
    assert "Elements about 1.2 times larger everywhere should bring it under the limit" in fits
    # The engine's sizes that "would fit" are not tried on a volume mesh: no promise then.
    after = meshing.too_large_words([row(max_size=0.04, factor=1.24)], MESHED, block, SIZE)
    assert "larger everywhere" not in after


def test_proximity_capture_s_words_stand_in_for_the_remedies(block: Topology) -> None:
    words = meshing.too_large_words([row()], ESTIMATED, block, SIZE, "Proximity capture is it.")
    assert words.endswith(
        "in one body (counted from its surface mesh, before its volume mesh "
        "was made). Proximity capture is it."
    )
    off = meshing.too_large_words([row()], ESTIMATED, block, SIZE, None, {1})
    assert "That is with proximity capture already off on it." in off


def test_an_assembly_s_words_name_suppress_body(pair: Topology) -> None:
    words = meshing.too_large_words([row()], ESTIMATED, pair, SIZE)
    assert "Bodies the analysis does not need can be left out with Suppress body." in words


def test_the_whole_model_s_words_name_the_largest_bodies(pair: Topology) -> None:
    whole = {
        "body": 0,
        counting.WHOLE_MODEL: True,
        "elements": 2_412_000,
        "cap": 2_000_000,
        "bodies": [[2, 1_400_000], [1, 1_012_000]],
    }
    words = meshing.too_large_words([whole], "The bodies' counts add up", pair, SIZE)
    names = {b.tag: b.name or f"Body {b.tag}" for b in pair.bodies}
    assert words.startswith(
        f"With a mesh size of {SIZE}, the 2 bodies of this model would get about 2,400,000 "
        "elements together, 1.2 times the 2,000,000 ClearFEA meshes in one model"
    )
    assert f"The largest: {names[2]} (about 1,400,000), {names[1]} (about 1,000,000)." in words
    assert "Suppress the bodies the analysis does not need (Suppress body)" in words


def test_the_engine_s_rows_become_the_job_s_refusal(block: Topology, tmp_path: Path) -> None:
    outcome = child.Outcome(
        returncode=2, error={"event": "error", "error": ESTIMATED, "part_cap": [row()]}
    )
    failure = meshing._engine_failure(outcome, block, SIZE, tmp_path)
    assert (failure.category, failure.cause) == ("user_fault", "mesh_too_large")
    assert "about 1,500,000 elements" in str(failure)


def test_the_job_meshes_again_where_a_body_over_the_limit_has_a_gap_proximity_sized(
    block: Topology, tmp_path: Path
) -> None:
    body = block.bodies[0].tag
    faces = sorted(f.tag for f in block.faces)
    refused = child.Outcome(returncode=2, error={"error": "over", "part_cap": [{"body": body}]})
    (tmp_path / mesh_engine.MESH_INPUT).write_text(json.dumps({"proximityFloor": 0.1 * MM}))
    pairs = [{"faces": [faces[0], faces[1]], "gap": 2.0 * MM, "kept": True}]
    (tmp_path / mesh_engine.PROXIMITY).write_text(json.dumps(pairs))
    assert meshing.meshes_again(refused, tmp_path, block)
    # Proximity already off on it, and nothing beside it: refused as it is.
    off = {"proximityFloor": 0.1 * MM, "proximityOff": [body]}
    (tmp_path / mesh_engine.MESH_INPUT).write_text(json.dumps(off))
    assert not meshing.meshes_again(refused, tmp_path, block)
    # The whole model's row names no body.
    whole = child.Outcome(
        returncode=2, error={"error": "over", "part_cap": [{"body": 0, counting.WHOLE_MODEL: True}]}
    )
    (tmp_path / mesh_engine.MESH_INPUT).write_text(json.dumps({"proximityFloor": 0.1 * MM}))
    assert not meshing.meshes_again(whole, tmp_path, block)


def test_the_job_hands_its_child_the_whole_mesh_s_limit(tmp_path: Path) -> None:
    root = tmp_path
    step = block_with_hole(root / "block.step")
    importing.import_geometry(step, root / "import", None)
    topology = Topology.model_validate_json((root / "import" / "topology.json").read_bytes())
    job = root / "job"
    meshing.write_job(
        step,
        topology,
        job,
        job / "files",
        prepared=False,
        scaling=1.0,
        unit="mm",
        order=2,
        local=(),
        size=10 * MM,
    )
    ours = json.loads((job / mesh_engine.MESH_INPUT).read_text())
    assert ours["elementLimit"] == meshing.MAX_ELEMENTS == 2_000_000
    # A setup without the sizing set (Gmsh's growth of 1.8): ClearFEA's count is not used.
    assert ours["surfaceCount"] is False and ours["localSizes"] is False
    sized = dict(
        prepared=False,
        scaling=1.0,
        unit="mm",
        order=2,
        size=global_sizes(Sizing(), None, 2, topology.size),
    )
    meshing.write_job(step, topology, root / "sized", root / "s", local=(), **sized)
    ours = json.loads((root / "sized" / mesh_engine.MESH_INPUT).read_text())
    assert ours["surfaceCount"] is True and ours["localSizes"] is False
    face = LocalSize("faces", (1,), 2 * MM, "2 mm")
    meshing.write_job(step, topology, root / "local", root / "l", local=(face,), **sized)
    ours = json.loads((root / "local" / mesh_engine.MESH_INPUT).read_text())
    assert ours["surfaceCount"] is False and ours["localSizes"] is True


# ---- through the engine ------------------------------------------------------------------------


def mesh(step: Path, out: Path, sink: list[dict[str, Any]], sizing: Sizing | None = None) -> Any:
    importing.import_geometry(step, out / "import", None)
    topology = Topology.model_validate_json((out / "import" / "topology.json").read_bytes())
    return meshing.mesh_preparation(
        step,
        topology,
        out / "mesh",
        scaling=topology.scaling,
        size=None,
        unit="mm",
        order=2,
        sizing=sizing or Sizing(),
        on_event=sink.append,
    )


def logged(sink: list[dict[str, Any]]) -> list[str]:
    return [str(e.get("text")) for e in sink if e.get("event") == "log"]


def volume_meshed(sink: list[dict[str, Any]]) -> bool:
    return any("Meshing 3D" in line for line in logged(sink))


def test_a_body_clearfea_counts_above_its_real_count_is_meshed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The second reading's grooved cube, at fineness 3: it meshes with about 449,000 elements,
    while ClearFEA's count by one size is about 561,000 from its surface mesh (fine sizes in its
    grooves over a coarse core) and the engine's about 225,000. With the per-body limit at
    460,000, just over its real count, it fits and is meshed: the count by its mean size, about
    722,000, could pass 1.5 times the limit, so the size-weighted count is made beside it (about
    320,000), and the smaller of the two is under the real count."""
    monkeypatch.setattr(meshing, "ENGINE_TETS_PER_BODY", 460_000)
    sink: list[dict[str, Any]] = []
    out = mesh(grooved_block(tmp_path / "grooved.step"), tmp_path, sink, Sizing(fineness=3))
    assert out.result.elements is not None and 400_000 < out.result.elements <= 460_000
    # The counts from its surface mesh (M20.47 logs one of its triangles before it, of its grooves'
    # faces that proximity capture sizes).
    counts = [
        line
        for line in logged(sink)
        if line.startswith("ClearFEA's count") and "before the surface mesh" not in line
    ]
    ours = int(counts[0].split("largest ")[1].split(" ")[0].replace(",", ""))
    assert ours > 460_000 > out.result.elements
    smaller = int(counts[1].split("largest ")[1].split(" ")[0].replace(",", ""))
    assert counts[1].startswith("ClearFEA's count before the volume mesh")
    assert smaller < out.result.elements


def test_a_body_the_engine_counts_under_its_limit_is_refused_before_its_volume_mesh(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A shaft of 10 mm radius and 30 mm with grooves of 0.8 mm radius every 4 mm, at fineness 5,
    meshes with about 202,000 elements. With the per-body limit at 95,000 the engine counts it at
    about 83,000 and lets it through; ClearFEA counts it at about 154,000, past 1.5 times the
    limit, and refuses it before its volume mesh. The words leave out the engine's own count
    without the spread of fine sizes, which ClearFEA's count does not stand behind."""
    monkeypatch.setattr(meshing, "ENGINE_TETS_PER_BODY", 95_000)
    sink: list[dict[str, Any]] = []
    step = grooved_shaft(tmp_path / "shaft.step", 10, 30, 0.8, 4)
    with pytest.raises(MeshFailure) as refused:
        mesh(step, tmp_path, sink)
    assert (refused.value.category, refused.value.cause) == ("user_fault", "mesh_too_large")
    words = str(refused.value)
    assert "the 95,000 ClearFEA meshes in one body" in words
    assert "without that spread" not in words
    lines = logged(sink)
    before = [line for line in lines if "count before the volume mesh" in line]
    first = int(before[0].split("largest ")[1].split(" ")[0].replace(",", ""))
    engine = next(line for line in lines if "largest estimate" in line)
    assert int(engine.split("largest estimate ")[1].split(" ")[0].replace(",", "")) < 95_000
    assert counting.LEAST_MARGIN * 95_000 < first < 202_000
    assert not volume_meshed(sink)


def test_a_shaft_both_counts_put_over_its_real_count_is_not_refused_at_its_real_count(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The second reading's grooved shaft (ADR-274): 20 mm radius, 60 mm, grooves of 0.8 mm
    radius every 6 mm, at fineness 5. It meshes with 924,462 elements, under the per-body limit,
    while both of ClearFEA's counts are over that (by its mean size about 1,167,000, by the sizes
    inside it about 1,039,000): 1.124 times its real count. With the per-body limit at its real
    count, the body is not refused by ClearFEA's count. The whole mesh's limit, set at 200,000,
    stops the job before its volume mesh, so that the test does not mesh it."""
    real = 924_462
    monkeypatch.setattr(meshing, "ENGINE_TETS_PER_BODY", real)
    monkeypatch.setattr(meshing, "MAX_ELEMENTS", 200_000)
    sink: list[dict[str, Any]] = []
    step = grooved_shaft(tmp_path / "shaft.step", 20, 60, 0.8, 6)
    with pytest.raises(MeshFailure) as refused:
        mesh(step, tmp_path, sink)
    words = str(refused.value)
    assert "ClearFEA meshes in one model" in words and "in one body" not in words
    before = next(line for line in logged(sink) if "count before the volume mesh" in line)
    least = int(before.split("largest ")[1].split(" ")[0].replace(",", ""))
    assert real < least <= counting.LEAST_MARGIN * real
    assert not volume_meshed(sink)


def test_bodies_that_add_up_past_the_whole_mesh_s_limit_are_refused_before_the_volume_mesh(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The two blocks mesh with about 10,000 elements, the base's about 6,000 and the lug's about
    3,500; each fits the per-body limit, and with the whole mesh's limit set at 4,000 the smaller
    of each body's two counts add up past 1.25 times it before either is meshed."""
    monkeypatch.setattr(meshing, "MAX_ELEMENTS", 4_000)
    sink: list[dict[str, Any]] = []
    with pytest.raises(MeshFailure) as refused:
        mesh(two_blocks(tmp_path / "pair.step"), tmp_path, sink)
    assert (refused.value.category, refused.value.cause) == ("user_fault", "mesh_too_large")
    words = str(refused.value)
    assert "the 2 bodies of this model would get about" in words
    assert "the 4,000 ClearFEA meshes in one model" in words
    assert not volume_meshed(sink)
    # One refusal of the whole model: no body is meshed again without its gaps.
    assert not any("meshing again" in line for line in logged(sink))


def cube(path: Path) -> Path:
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        gmsh.model.add(path.stem)
        gmsh.model.occ.addBox(0, 0, 0, 100, 100, 100)
        gmsh.model.occ.synchronize()
        gmsh.write(str(path))
    finally:
        gmsh.finalize()
    return path


def test_a_body_with_a_local_size_that_fits_is_meshed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The second reading's cube: 100 mm at fineness 5 with a soft size of 2 mm on two opposite
    faces meshes with about 182,000 elements, while ClearFEA's rule counts it at about 188,000
    (the fine faces grade elements into it, and its real count is 3.39 times its volume over its
    mean size cubed). With the per-body limit at 185,000, between the two, the mesh fits; with a
    local size the rule is not used, so it is made."""
    monkeypatch.setattr(meshing, "ENGINE_TETS_PER_BODY", 185_000)
    step = cube(tmp_path / "cube.step")
    importing.import_geometry(step, tmp_path / "import", None)
    topology = Topology.model_validate_json((tmp_path / "import" / "topology.json").read_bytes())
    sink: list[dict[str, Any]] = []
    out = meshing.mesh_preparation(
        step,
        topology,
        tmp_path / "mesh",
        scaling=topology.scaling,
        size=None,
        unit="mm",
        order=2,
        sizing=Sizing(),
        local=(LocalSize("faces", (1, 2), 2 * MM, "2 mm"),),
        on_event=sink.append,
    )
    assert out.result.elements is not None and out.result.elements <= 185_000
    assert not any(line.startswith("ClearFEA's count") for line in logged(sink))
