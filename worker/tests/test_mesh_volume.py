# SPDX-License-Identifier: AGPL-3.0-or-later
"""Each body's meshed volume held to its geometry's (M20.39, ADR-269).

M20.18a found a thin tube whose mesh held 29 percent more than the tube with a verdict of WARN:
the curving rule (SPEC 4.11) gave straight edges to elements bent across a wall thinner than
their bend, and the straightened elements no longer lie in the wall. Nothing compared the two
volumes. The mesh job now measures each body's mesh, records the difference in the mesh summary
and refuses a mesh with a body off by more than `volumes.VOLUME_LIMIT`. Since M20.41 (ADR-271)
the curving rule bends such elements with the wall and the tube meshes (`test_curving_walls`);
a mesh that still does not hold its body here is a linear one of a round body.

The models are written here, for the purpose, with Gmsh's OpenCASCADE kernel.
"""

import math
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.geometry.importer import gmsh_session
from clearfea_worker.meshing.mesher import MeshFailure
from clearfea_worker.prep import importing, meshing, repairing, volumes
from clearfea_worker.prep.sizing import Sizing
from clearfea_worker.spec.geometry_schema import Topology

MM = 1e-3


def write(path: Path, build: Callable[[Any], None]) -> Path:
    with gmsh_session() as gmsh:
        build(gmsh.model.occ)
        gmsh.model.occ.synchronize()
        gmsh.write(str(path))
    return path


def tube(wall_mm: float, beside: bool = False) -> Callable[[Any], None]:
    """A tube of 100 mm diameter and 20 mm length with the wall given; ``beside``: and a block
    of 20 mm apart from it, a body of its own."""

    def build(o: Any) -> None:
        outer = o.addCylinder(0, 0, 0, 0, 0, 20, 50)
        inner = o.addCylinder(0, 0, -1, 0, 0, 22, 50 - wall_mm)
        o.cut([(3, outer)], [(3, inner)])
        if beside:
            o.addBox(80, 0, 0, 20, 20, 20)

    return build


def imported(tmp_path: Path, build: Callable[[Any], None]) -> tuple[Path, Topology]:
    step = write(tmp_path / "model.step", build)
    importing.import_geometry(step, tmp_path / "import", None)
    return step, Topology.model_validate_json((tmp_path / "import" / "topology.json").read_bytes())


def mesh(model: tuple[Path, Topology], out: Path, **kwargs: Any) -> Any:
    step, topology = model
    kwargs.setdefault("sizing", Sizing(proximity=False))
    return meshing.mesh_preparation(
        step,
        topology,
        out,
        scaling=1.0,
        unit="mm",
        size=None,
        order=kwargs.pop("order", 2),
        **kwargs,
    )


# ---- the meshes of a thin tube ------------------------------------------------------------------


def rod_and_block(o: Any) -> None:
    """A rod of 10 mm diameter and 100 mm length, and a block of 20 mm apart from it."""
    o.addCylinder(0, 0, 0, 0, 0, 100, 5)
    o.addBox(30, 0, 0, 20, 20, 20)


def test_the_refusal_names_the_body_that_is_off_and_not_the_one_that_is_not(
    tmp_path: Path,
) -> None:
    """Linear elements at fineness 1: the rod holds about 1 percent less than its geometry
    (`test_a_coarse_linear_mesh_is_held_to_the_same_limit_and_told_of_quadratic_elements`), the
    block, whose faces are flat, its own volume exactly."""
    model = imported(tmp_path, rod_and_block)
    assert len(model[1].bodies) == 2
    with pytest.raises(MeshFailure) as refused:
        mesh(model, tmp_path / "mesh", order=1, sizing=Sizing(fineness=1, proximity=False))
    failure = refused.value
    assert (failure.category, failure.cause) == ("user_fault", "mesh_volume_off")
    message = failure.message
    assert "body 1 holds" in message and "% less than its geometry" in message
    assert f"{100 * volumes.VOLUME_LIMIT:g} % at most" in message
    assert "body 2" not in message


def test_a_tube_whose_wall_the_mesh_holds_is_kept_with_its_difference(tmp_path: Path) -> None:
    """A wall of 1 mm at the same sizes: nothing is straightened and the mesh holds the tube and
    the block to within a millionth; the summary says how far each body is, and the log the
    largest difference."""
    events: list[dict[str, Any]] = []
    made = mesh(
        imported(tmp_path, tube(1.0, beside=True)), tmp_path / "mesh", on_event=events.append
    )
    rows = made.result.quality.bodies
    assert [b.tag for b in rows] == [1, 2]
    assert all(b.volume_error is not None and abs(b.volume_error) < 1e-6 for b in rows)
    lines = [e["text"] for e in events if e.get("event") == "log"]
    assert any(
        t.startswith("Mesh volume against the geometry's: the largest difference") for t in lines
    )


def test_a_coarse_linear_mesh_is_held_to_the_same_limit_and_told_of_quadratic_elements(
    tmp_path: Path,
) -> None:
    """A linear mesh follows a curved face only at its corners. A rod of 10 mm diameter meshed
    with linear elements at fineness 1 (a curvature angle of about 16 degrees since ADR-272, 31
    before) holds about 1 percent less than the rod; the refusal says so and offers quadratic
    elements. Quadratic elements at fineness 5 follow the rod to within a tenth of a percent: the
    mesh is kept."""

    def rod(o: Any) -> None:
        o.addCylinder(0, 0, 0, 0, 0, 100, 5)

    model = imported(tmp_path, rod)
    with pytest.raises(MeshFailure) as refused:
        mesh(model, tmp_path / "mesh", order=1, sizing=Sizing(fineness=1, proximity=False))
    message = refused.value.message
    assert "body 1 holds" in message and "% less than its geometry" in message
    assert message.endswith(
        "(a curvature angle of 9 degrees or less on round faces, 6 or less on spherical ones), "
        "or quadratic elements."
    )
    made = mesh(model, tmp_path / "quadratic", order=2, sizing=Sizing(fineness=5, proximity=False))
    (row,) = made.result.quality.bodies
    assert row.volume_error is not None and abs(row.volume_error) < 1e-3


def test_a_round_bar_meshed_with_linear_elements_at_fineness_5_keeps_its_volume(
    tmp_path: Path,
) -> None:
    """Linear elements' curvature angle at fineness 5 is 9 degrees (ADR-272): the rod and block
    meshed with them at the default fineness are kept, the rod within 0.5 percent of its volume
    (about 0.3 percent less), where 18 degrees left it 1.2 percent less and the mesh was refused.
    Fineness 4, about 10 degrees, still holds it."""
    model = imported(tmp_path, rod_and_block)
    for fineness in (5, 4):
        made = mesh(model, tmp_path / f"f{fineness}", order=1, sizing=Sizing(fineness=fineness))
        rod, block = made.result.quality.bodies or []
        assert rod.volume_error is not None and -volumes.VOLUME_LIMIT < rod.volume_error < 0
        assert block.volume_error is not None and abs(block.volume_error) < 1e-9


def test_a_ball_meshed_with_linear_elements_at_9_degrees_is_told_of_6(tmp_path: Path) -> None:
    """A sphere is curved both ways and a flat triangle on it lies deeper inside it than on a
    round bar: a ball of 10 mm diameter beside a block, meshed with linear elements at fineness 5,
    holds about 0.9 percent less than the ball, and the refusal asks for 6 degrees on spherical
    faces (`volumes.SPHERE_ANGLE`, ADR-272); at 6 degrees it is kept."""

    def ball(o: Any) -> None:
        o.addSphere(0, 0, 0, 5)
        o.addBox(20, 0, 0, 100, 100, 20)

    model = imported(tmp_path, ball)
    with pytest.raises(MeshFailure) as refused:
        mesh(model, tmp_path / "nine", order=1, sizing=Sizing(fineness=5))
    message = refused.value.message
    assert "body 1 holds" in message and "body 2" not in message
    assert "6 or less on spherical ones" in message
    six = Sizing(preset="custom", fineness=5, curvature_angle=float(volumes.SPHERE_ANGLE))
    made = mesh(model, tmp_path / "six", order=1, sizing=six)
    ball_row = (made.result.quality.bodies or [])[0]
    assert ball_row.volume_error is not None and abs(ball_row.volume_error) < volumes.VOLUME_LIMIT


# ---- the volume of an element -------------------------------------------------------------------


def _one_element(kind: int, nodes: list[tuple[float, float, float]]) -> float:
    """The volume `body_volumes` gives one element of Gmsh type ``kind``, and the same element
    integrated with a rule far above its degree."""
    with gmsh_session() as gmsh:
        gmsh.model.add("one")
        body = gmsh.model.addDiscreteEntity(3)
        tags = list(range(1, len(nodes) + 1))
        gmsh.model.mesh.addNodes(3, body, tags, [c for p in nodes for c in p])
        gmsh.model.mesh.addElementsByType(body, kind, [1], tags)
        measured = volumes.body_volumes(gmsh)[body]
        points, weights = gmsh.model.mesh.getIntegrationPoints(kind, "Gauss8")
        _, det, _ = gmsh.model.mesh.getJacobians(kind, points, tag=body)
        reference = sum(w * d for w, d in zip(weights, det, strict=True))
    assert measured == pytest.approx(reference, rel=1e-10)
    return measured


def test_a_curved_quadratic_tetrahedron_counts_as_it_is_curved() -> None:
    corners = [(0.0, 0.0, 0.0), (1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0)]
    # Gmsh's mid-edge order: 0-1, 1-2, 2-0, 3-0, 3-2, 3-1; the 1-2 edge bowed outwards.
    mids = [
        (0.5, 0.0, 0.0),
        (0.6, 0.6, 0.0),
        (0.0, 0.5, 0.0),
        (0.0, 0.0, 0.5),
        (0.0, 0.5, 0.5),
        (0.5, 0.0, 0.5),
    ]
    straight = _one_element(11, corners + [(0.5, 0.0, 0.0), (0.5, 0.5, 0.0), *mids[2:]])
    assert straight == pytest.approx(1 / 6, rel=1e-12)
    # The mid-edge node of the edge 1-2 moved outwards by (0.1, 0.1, 0).
    bowed = _one_element(11, corners + mids)
    assert bowed > straight


def test_a_curved_quadratic_hexahedron_counts_as_it_is_curved() -> None:
    corners = [
        (-1, -1, -1),
        (1, -1, -1),
        (1, 1, -1),
        (-1, 1, -1),
        (-1, -1, 1),
        (1, -1, 1),
        (1, 1, 1),
        (-1, 1, 1),
    ]
    # Gmsh's mid-edge order of a 20-node hexahedron: 0-1, 0-3, 0-4, 1-2, 1-5, 2-3, 2-6, 3-7, 4-5,
    # 4-7, 5-6, 6-7.
    edges = [
        (0, 1),
        (0, 3),
        (0, 4),
        (1, 2),
        (1, 5),
        (2, 3),
        (2, 6),
        (3, 7),
        (4, 5),
        (4, 7),
        (5, 6),
        (6, 7),
    ]
    mid = [
        tuple((a + b) / 2 for a, b in zip(corners[i], corners[j], strict=True)) for i, j in edges
    ]
    nodes = [tuple(float(c) for c in p) for p in corners + mid]
    assert _one_element(17, nodes) == pytest.approx(8.0, rel=1e-12)
    # The edge 1-2 bowed outwards, as a hexahedron swept round a bore has its edges bowed.
    nodes[8 + 3] = (1.3, 0.0, -1.0)
    assert _one_element(17, nodes) > 8.0


# ---- the rules, pure ----------------------------------------------------------------------------


def test_each_difference_is_against_the_body_s_own_geometry() -> None:
    errors = volumes.differences({1: 1.1, 2: 0.98, 3: 1.0, 4: 2.0}, {1: 1.0, 2: 1.0, 3: 0.0})
    assert errors[1] == pytest.approx(0.1) and errors[2] == pytest.approx(-0.02)
    # No geometry to hold it to, or none measured: NaN, which the mesh job refuses as its own fault.
    assert math.isnan(errors[3]) and math.isnan(errors[4])


@pytest.mark.parametrize(
    ("error", "held"),
    [
        (0.0, False),
        (volumes.VOLUME_LIMIT, False),
        (-volumes.VOLUME_LIMIT, False),
        (volumes.VOLUME_LIMIT * 1.001, True),
        (-volumes.VOLUME_LIMIT * 1.001, True),
        (0.29, True),
        (math.nan, True),
    ],
)
def test_a_body_is_held_only_beyond_the_limit(error: float, held: bool) -> None:
    rows = [{"tag": 1, "volumeError": error}, {"tag": 2}]
    assert [r["tag"] for r in volumes.off_limit(rows)] == ([1] if held else [])


def test_a_mesh_made_before_the_check_is_not_held() -> None:
    assert volumes.off_limit([{"tag": 1, "element": "C3D10", "elements": 9}]) == []
    assert volumes.refusal([{"tag": 1}], {}, 2) is None


def test_the_refusal_says_which_body_by_how_much_and_what_to_do() -> None:
    rows = [
        {"tag": 3, "volumeError": 0.288},
        {"tag": 4, "volumeError": 1e-7},
        {
            "tag": 7,
            "volumeError": -0.012,
            "proximity": {"code": "proximity_off", "text": "Proximity capture off: why."},
        },
    ]
    failure = volumes.refusal(rows, {3: "Tube"}, 2)
    assert failure is not None and failure.cause == "mesh_volume_off"
    message = failure.message
    assert "body 3 (Tube) holds 28.8 % more than its geometry" in message
    assert "body 7 holds 1.20 % less than its geometry" in message and "body 4" not in message
    assert message.endswith("Body 7: Proximity capture off: why.")


def test_repair_is_not_kept_where_it_takes_a_body_off_its_volume() -> None:
    clean = {"verdict": "warn", "failedElements": 0, "warnedElements": 9}
    kept, _ = repairing.never_worse(
        {**clean, "volumeOff": False}, {**clean, "volumeOff": False}, False
    )
    assert kept
    kept, why = repairing.never_worse(
        clean, {**clean, "warnedElements": 1, "volumeOff": True}, False
    )
    assert not kept and "volume" in why
    # Only the mesh without repair off: the repaired mesh is kept, whatever its warnings, since
    # the other would be refused.
    kept, _ = repairing.never_worse(
        {**clean, "volumeOff": True}, {**clean, "warnedElements": 12, "volumeOff": False}, False
    )
    assert kept
    # Both off: the rule of before decides, and the mesh is refused either way.
    kept, _ = repairing.never_worse(
        {**clean, "volumeOff": True}, {**clean, "volumeOff": True}, False
    )
    assert kept
