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

import dataclasses
import math
import re
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.geometry.importer import gmsh_session
from clearfea_worker.meshing.mesher import MeshFailure
from clearfea_worker.prep import importing, meshing, repairing, sizing, volumes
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


#: Linear elements' automatic angle at fineness 1 is 18 x 2^0.8, about 31 degrees; entered, it is
#: the user's and the mesh is never made finer (ADR-272).
COARSE = Sizing(preset="custom", fineness=1, curvature_angle=31.0, proximity=False)


def again(events: list[dict[str, Any]]) -> list[str]:
    """The job log's lines saying a linear mesh is meshed again at a finer angle."""
    return [
        e["text"]
        for e in events
        if e.get("event") == "log" and "meshing again at" in str(e.get("text"))
    ]


def test_the_refusal_names_the_body_that_is_off_and_not_the_one_that_is_not(
    tmp_path: Path,
) -> None:
    """Linear elements at fineness 1 and an angle of 31 degrees entered (`COARSE`): the rod holds
    about 4 percent less than its geometry
    (`test_a_coarse_linear_mesh_is_held_to_the_same_limit_and_told_of_quadratic_elements`), the
    block, whose faces are flat, its own volume exactly."""
    model = imported(tmp_path, rod_and_block)
    assert len(model[1].bodies) == 2
    with pytest.raises(MeshFailure) as refused:
        mesh(model, tmp_path / "mesh", order=1, sizing=COARSE)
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
    with linear elements at fineness 1 and a curvature angle of 31 degrees entered (the
    automatic angle at fineness 1 is about as much) holds about 4 percent less than the rod; the
    refusal says so and offers quadratic elements. An angle entered is never made finer
    (ADR-272). Quadratic elements at fineness 5 follow the rod to within a tenth of a percent:
    the mesh is kept."""

    def rod(o: Any) -> None:
        o.addCylinder(0, 0, 0, 0, 0, 100, 5)

    model = imported(tmp_path, rod)
    events: list[dict[str, Any]] = []
    with pytest.raises(MeshFailure) as refused:
        mesh(model, tmp_path / "mesh", order=1, sizing=COARSE, on_event=events.append)
    message = refused.value.message
    assert "body 1 holds" in message and "% less than its geometry" in message
    assert message.endswith(
        "(a curvature angle of 9 degrees or less on round faces, 6 or less on spherical ones), "
        "or quadratic elements."
    )
    assert not again(events)
    made = mesh(model, tmp_path / "quadratic", order=2, sizing=Sizing(fineness=5, proximity=False))
    (row,) = made.result.quality.bodies
    assert row.volume_error is not None and abs(row.volume_error) < 1e-3


# ---- a linear mesh meshed again at a finer angle (M20.42, ADR-272) -----------------------------


def test_a_round_bar_meshed_with_linear_elements_is_meshed_again_finer_and_kept(
    tmp_path: Path,
) -> None:
    """Linear elements at fineness 5, 18 degrees, leave the rod about 1.2 percent short of its
    geometry, where the block holds its own: the job meshes once more at the angle the rod's
    difference asks for, about 8 degrees, and keeps that mesh, the rod within half a percent and
    the block exact. The log says so."""
    model = imported(tmp_path, rod_and_block)
    events: list[dict[str, Any]] = []
    made = mesh(
        model, tmp_path / "mesh", order=1, sizing=Sizing(proximity=False), on_event=events.append
    )
    (line,) = again(events)
    said = re.fullmatch(
        r"Linear elements at a curvature angle of 18 degrees: body 1 holds ([\d.]+) % less than "
        r"its geometry; meshing again at ([\d.]+) degrees",
        line,
    )
    assert said is not None
    loss, angle = float(said[1]) / 100, float(said[2])
    assert 0.01 < loss < 0.015
    aimed = 18 * math.sqrt(meshing.FINER_AIM * volumes.VOLUME_LIMIT / loss)
    assert angle == pytest.approx(aimed, abs=0.15)
    rod, block = made.result.quality.bodies or []
    assert rod.volume_error is not None and -volumes.VOLUME_LIMIT < rod.volume_error < 0
    assert block.volume_error is not None and abs(block.volume_error) < 1e-9


def test_a_linear_mesh_that_holds_its_volume_is_made_once(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A plate with a hole of 10 mm diameter, meshed with linear elements at fineness 5: the
    hole's facets leave the plate a hundredth of a percent more than its geometry, and the mesh is
    made once, at 18 degrees, exactly as before ADR-272."""

    def plate(o: Any) -> None:
        box = o.addBox(0, 0, 0, 100, 100, 20)
        hole = o.addCylinder(50, 50, -1, 0, 0, 22, 5)
        o.cut([(3, box)], [(3, hole)])

    made_once = meshing._made
    calls: list[Path] = []

    def counted(*args: Any, **kwargs: Any) -> Any:
        calls.append(args[2])
        return made_once(*args, **kwargs)

    monkeypatch.setattr(meshing, "_made", counted)
    events: list[dict[str, Any]] = []
    made = mesh(
        imported(tmp_path, plate),
        tmp_path / "mesh",
        order=1,
        sizing=Sizing(proximity=False),
        on_event=events.append,
    )
    assert len(calls) == 1 and not again(events)
    (row,) = made.result.quality.bodies or []
    assert row.volume_error is not None and 0 < row.volume_error < 1e-3


def test_a_ball_is_meshed_again_finer_and_its_refusal_names_6_degrees(tmp_path: Path) -> None:
    """A sphere is curved both ways and a flat triangle on it lies deeper inside it than on a
    round bar. A ball of 10 mm diameter beside a block, meshed with linear elements at 9 degrees
    entered, holds about 0.9 percent less than the ball, and the refusal asks for 6 degrees on
    spherical faces (`volumes.SPHERE_ANGLE`); at the automatic angle the ball is meshed again,
    at about 5 degrees, and kept."""

    def ball(o: Any) -> None:
        o.addSphere(0, 0, 0, 5)
        o.addBox(20, 0, 0, 100, 100, 20)

    model = imported(tmp_path, ball)
    nine = Sizing(preset="custom", curvature_angle=float(volumes.LINEAR_ANGLE), proximity=False)
    with pytest.raises(MeshFailure) as refused:
        mesh(model, tmp_path / "nine", order=1, sizing=nine)
    message = refused.value.message
    assert "body 1 holds" in message and "body 2" not in message
    assert "6 or less on spherical ones" in message and "meshed once more" not in message
    events: list[dict[str, Any]] = []
    made = mesh(
        model, tmp_path / "auto", order=1, sizing=Sizing(proximity=False), on_event=events.append
    )
    assert len(again(events)) == 1
    ball_row, block_row = made.result.quality.bodies or []
    assert ball_row.volume_error is not None
    assert abs(ball_row.volume_error) < volumes.VOLUME_LIMIT
    assert block_row.volume_error is not None and abs(block_row.volume_error) < 1e-9


def test_a_mesh_meshed_again_that_still_does_not_hold_its_volume_is_refused_and_says_so(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """When the finer mesh still leaves a body off its volume (here the angle is made only a
    tenth finer, as a minimum size larger than the angle asks for would leave it), the refusal is
    the finer mesh's, and says it was meshed once more and what else makes it finer."""
    found = meshing.finer_linear_angle

    def a_tenth(*args: Any) -> tuple[dict[str, Any], float] | None:
        finer = found(*args)
        return None if finer is None else (finer[0], 0.9 * 18.0)

    monkeypatch.setattr(meshing, "finer_linear_angle", a_tenth)
    with pytest.raises(MeshFailure) as refused:
        mesh(
            imported(tmp_path, rod_and_block),
            tmp_path / "mesh",
            order=1,
            sizing=Sizing(proximity=False),
        )
    failure = refused.value
    assert (failure.category, failure.cause) == ("user_fault", "mesh_volume_off")
    assert "body 1 holds" in failure.message and "body 2" not in failure.message
    assert failure.message.endswith(
        "It was meshed once more at a curvature angle of 16.2 degrees and still does not hold "
        "it, as where the minimum size is larger than that angle asks for: a finer fineness, a "
        "smaller minimum size (the Custom preset) or quadratic elements."
    )


def test_a_finer_mesh_the_job_refuses_gives_the_first_refusal_with_what_it_met(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The finer mesh is ClearFEA's own try. When the user's fault stops it (too large, most
    often), the refusal is the mesh the user asked for, with what the try met; any other failure
    of the try is the job's, as it is."""
    model = imported(tmp_path, rod_and_block)
    made_once = meshing._made

    def second(failure: MeshFailure) -> Callable[..., Any]:
        calls: list[int] = []

        def made(*args: Any, **kwargs: Any) -> Any:
            calls.append(1)
            if len(calls) == 1:
                return made_once(*args, **kwargs)
            raise failure

        return made

    too_large = MeshFailure("user_fault", "mesh_too_large", "The mesh would be too large.")
    monkeypatch.setattr(meshing, "_made", second(too_large))
    with pytest.raises(MeshFailure) as refused:
        mesh(model, tmp_path / "large", order=1, sizing=Sizing(proximity=False))
    failure = refused.value
    assert (failure.category, failure.cause) == ("user_fault", "mesh_volume_off")
    assert failure.message.startswith("The mesh does not follow the geometry: body 1 holds 1.")
    assert re.search(
        r"\. Meshed again at a curvature angle of [\d.]+ degrees, the mesh was refused: "
        r"The mesh would be too large\.$",
        failure.message,
    )
    crashed = MeshFailure("platform_fault", "mesh_crashed", "The mesher stopped.")
    monkeypatch.setattr(meshing, "_made", second(crashed))
    with pytest.raises(MeshFailure) as refused:
        mesh(model, tmp_path / "crashed", order=1, sizing=Sizing(proximity=False))
    assert refused.value is crashed


def test_the_finer_angle_aims_the_farthest_body_at_half_the_limit() -> None:
    """The loss of a body that is mostly round goes about with the square of the angle, so the
    angle is the first one times the square root of the share asked for: the rod's 1.19 percent
    at 18 degrees asks for 8.2 (V-04 measured 0.25 percent there). Either sign, in tenths of a
    degree, never below the smallest angle; an unmeasured body is no guide."""
    sizes = sizing.global_sizes(Sizing(), None, 1, 1.0)
    assert sizes.curvature_angle == 18.0
    rows = [{"tag": 1, "volumeError": -0.0119}, {"tag": 2, "volumeError": 0.0}]
    finer = meshing.finer_linear_angle(rows, sizes, Sizing(), 1)
    assert finer is not None and finer[0]["tag"] == 1 and finer[1] == 8.2
    mixed = [
        {"tag": 1, "volumeError": -0.006},
        {"tag": 2, "volumeError": 0.02},
        {"tag": 3, "volumeError": math.nan},
    ]
    finer = meshing.finer_linear_angle(mixed, sizes, Sizing(), 1)
    assert finer is not None and finer[0]["tag"] == 2 and finer[1] == 6.3
    finer = meshing.finer_linear_angle([{"tag": 1, "volumeError": -1.0}], sizes, Sizing(), 1)
    assert finer is not None and finer[1] == 3.0
    assert (
        meshing.finer_linear_angle([{"tag": 1, "volumeError": math.nan}], sizes, Sizing(), 1)
        is None
    )
    # The Custom preset without an angle entered uses the automatic one, and is made finer too.
    custom = Sizing(preset="custom")
    assert meshing.finer_linear_angle(rows, sizes, custom, 1) is not None


def test_only_a_linear_mesh_at_the_automatic_angle_is_meshed_again() -> None:
    sizes = sizing.global_sizes(Sizing(), None, 1, 1.0)
    rows = [{"tag": 1, "volumeError": -0.0119}]
    # A mesh that holds its bodies, or one made before the check (no row has a difference).
    assert (
        meshing.finer_linear_angle([{"tag": 1, "volumeError": 0.004}], sizes, Sizing(), 1) is None
    )
    assert meshing.finer_linear_angle([{"tag": 1}], sizes, Sizing(), 1) is None
    # Quadratic elements, a setup without the sizing set, an angle entered, curvature off.
    assert meshing.finer_linear_angle(rows, sizes, Sizing(), 2) is None
    assert meshing.finer_linear_angle(rows, sizes, None, 1) is None
    entered = Sizing(preset="custom", curvature_angle=18.0)
    assert meshing.finer_linear_angle(rows, sizes, entered, 1) is None
    off = Sizing(curvature=False)
    assert meshing.finer_linear_angle(rows, sizing.global_sizes(off, None, 1, 1.0), off, 1) is None
    # Already at the smallest angle the engine takes.
    at_three = dataclasses.replace(sizes, curvature_angle=sizing.CURVATURE_ANGLE_RANGE[0])
    assert meshing.finer_linear_angle(rows, at_three, Sizing(), 1) is None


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
