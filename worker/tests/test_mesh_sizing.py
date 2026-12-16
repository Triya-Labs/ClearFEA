# SPDX-License-Identifier: AGPL-3.0-or-later
"""The sizing set of SPEC 4.1 and 4.2 (M20.4c, ADR-226): the fineness mapping and the presets,
what the engine is given, the mesh job's parameters, and a mesh made with each control.

A setup without the sizing set is asked of the engine as before (test_mesh_through_the_engine.py
holds that dictionary); here a control's effect is checked on the mesh it makes.
"""

import math
import re
import shutil
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast

import pytest

from clearfea_worker.api import ApiClient, ClaimedJob
from clearfea_worker.jobs import Files, JobContext, mesh_controls, message_unit, run_mesh
from clearfea_worker.meshing.mesher import LocalSize, MeshFailure
from clearfea_worker.meshing.volume import VolumeMesh, read_volume_mesh
from clearfea_worker.prep import allow, importing, meshing, sizing, volumes
from clearfea_worker.prep.sizing import Divisions, Gap, GlobalSizes, Region, Sizing
from clearfea_worker.spec.geometry_schema import Topology
from clearfea_worker.spec.simulation_schema import MeshParams

from .step_models import block_with_hole, two_blocks

MM = 1e-3
#: A model 1 m across (its diagonal), so that sizes read as fractions of it.
METRE = 1.0

# ---- the fineness mapping and the presets (pure) ------------------------------------------------


def test_fineness_is_the_engine_s_mapping_at_steps_1_5_and_10() -> None:
    """Step n is the engine's fineness of 10 n percent: 8 percent of the diagonal at 0 to 1.2
    percent at 1, evenly on a log scale; the minimum a twentieth, scaled by 2^(1 - 2 f)."""
    expected = {
        1: 0.08 * (0.012 / 0.08) ** 0.1,
        5: math.sqrt(0.08 * 0.012),
        10: 0.012,
    }
    for step, fraction in expected.items():
        sizes = sizing.global_sizes(Sizing(fineness=step), None, 2, METRE)
        factor = 2.0 ** (1 - 2 * step / 10)
        assert sizes.max_size == pytest.approx(fraction, rel=1e-12)
        assert sizes.min_size == pytest.approx(fraction / 20 * factor, rel=1e-12)
        assert sizes.curvature_angle == pytest.approx(36.0 * factor, rel=1e-12)
        assert sizes.growth == 1.5 and sizes.local_growth == 1.5
        assert sizes.cells_across == 1 and (sizes.algorithm, sizes.deterministic) == (
            "delaunay",
            True,
        )
    # 3.1 percent at the default: the numbers of SPEC 4.1's mapping column for this engine.
    assert sizing.global_sizes(Sizing(), None, 2, METRE).max_size == pytest.approx(0.03098, 1e-3)
    # Linear elements get a quarter of the angle, 9 degrees at fineness 5 (ADR-272), where the
    # engine gives them half: scaled by fineness and the preset alike, and 9 with a size entered.
    for step in (1, 5, 10):
        angle = sizing.global_sizes(Sizing(fineness=step), None, 1, METRE).curvature_angle
        assert angle == pytest.approx(9.0 * 2.0 ** (1 - 2 * step / 10), rel=1e-12)
    nonlinear = sizing.global_sizes(Sizing(preset="nonlinear"), None, 1, METRE)
    assert nonlinear.curvature_angle == pytest.approx(4.5)
    assert sizing.global_sizes(Sizing(fineness=1), 10 * MM, 1, METRE).curvature_angle == 9.0


def test_linear_elements_angle_is_the_volume_check_s_and_the_estimate_card_s() -> None:
    """Linear elements' angle at fineness 5 is the one at which straight edges on a round section
    hold the volume check (ADR-272), and the web app's estimate card sizes with the same angles
    (apps/web/src/setup/useEstimate.ts, `CURVATURE_BASE_ANGLE`)."""
    assert sizing.CURVATURE_BASE_ANGLE[1] == volumes.LINEAR_ANGLE == 9
    assert sizing.CURVATURE_BASE_ANGLE[2] == 36.0
    card = Path(__file__).resolve().parents[2] / "apps" / "web" / "src" / "setup" / "useEstimate.ts"
    found = re.search(
        r"CURVATURE_BASE_ANGLE: Record<ElementOrder, number> = \{ 1: ([\d.]+), 2: ([\d.]+) \}",
        card.read_text(),
    )
    assert found is not None
    assert (float(found[1]), float(found[2])) == (
        sizing.CURVATURE_BASE_ANGLE[1],
        sizing.CURVATURE_BASE_ANGLE[2],
    )


def test_fineness_maps_through_the_engine_s_own_function() -> None:
    from mesh0_mesher.models import GlobalMeshSettings
    from mesh0_mesher.worker.sizing import curvature_angle, resolve_sizes

    for step in range(1, 11):
        engine = GlobalMeshSettings(size_mode="auto", fineness=step / 10, element_order=2)
        sizes = sizing.global_sizes(Sizing(fineness=step), None, 2, 0.25)
        assert (sizes.max_size, sizes.min_size) == pytest.approx(resolve_sizes(engine, 0.25))
        assert sizes.curvature_angle == pytest.approx(curvature_angle(engine))


@pytest.mark.parametrize(
    ("preset", "growth", "angle", "minimum"),
    [
        ("mechanical", 1.5, 36.0, 1 / 20),
        ("nonlinear", 1.2, 18.0, 1 / 40),
        ("custom", 1.5, 36.0, 1 / 20),
    ],
)
def test_each_preset_sets_growth_angle_and_minimum_together(
    preset: str, growth: float, angle: float, minimum: float
) -> None:
    sizes = sizing.global_sizes(Sizing(preset=preset), None, 2, METRE)
    assert sizes.growth == growth and sizes.local_growth == growth
    assert sizes.curvature_angle == pytest.approx(angle)
    assert sizes.min_size == pytest.approx(sizes.max_size * minimum)


def test_the_custom_preset_takes_what_is_entered_and_the_others_ignore_it() -> None:
    entered = Sizing(preset="custom", min_size=2 * MM, curvature_angle=15.0, growth=1.3)
    sizes = sizing.global_sizes(entered, None, 2, METRE)
    assert (sizes.min_size, sizes.curvature_angle, sizes.growth) == (2 * MM, 15.0, 1.3)
    # A preset sets these itself (the API and the pre-run check refuse them set by hand).
    preset = sizing.global_sizes(
        Sizing(preset="mechanical", min_size=2 * MM, growth=1.3), None, 2, 1
    )
    assert preset.growth == 1.5 and preset.min_size != 2 * MM
    # A minimum above the maximum is the maximum.
    assert sizing.global_sizes(Sizing(preset="custom", min_size=1.0), 0.01, 2, 1).min_size == 0.01


def test_an_entered_maximum_is_a_custom_maximum_without_fineness() -> None:
    """As in the engine: an entered maximum has no fineness to scale the angle or minimum by."""
    for step in (1, 5, 10):
        sizes = sizing.global_sizes(Sizing(fineness=step), 10 * MM, 2, METRE)
        assert sizes.max_size == 10 * MM
        assert sizes.min_size == pytest.approx(0.5 * MM)
        assert sizes.curvature_angle == pytest.approx(36.0)


def test_curvature_proximity_and_the_algorithm_switch() -> None:
    sizes = sizing.global_sizes(
        Sizing(curvature=False, proximity=False, algorithm="hxt"), None, 2, METRE
    )
    assert sizes.curvature_angle is None and sizes.cells_across is None
    assert (sizes.algorithm, sizes.deterministic) == ("hxt", False)
    assert sizing.ALGORITHMS["frontal"] == ("frontal", False)
    assert sizing.global_sizes(Sizing(cells_across=5), None, 2, METRE).cells_across == 5
    # The angle stays within 3 to 90 degrees: Nonlinear at fineness 10 on linear elements would
    # be 2.25, and is 3.
    coarse = sizing.global_sizes(Sizing(fineness=1), None, 1, METRE).curvature_angle
    assert coarse == pytest.approx(9.0 * 2**0.8)
    finest = Sizing(preset="nonlinear", fineness=10)
    assert sizing.global_sizes(finest, None, 1, METRE).curvature_angle == 3.0


def test_a_setup_without_the_sizing_set_keeps_the_sizes_it_had() -> None:
    sizes = sizing.global_sizes(None, 10 * MM, 2, METRE)
    assert sizes == sizing.legacy(10 * MM)
    assert (sizes.growth, sizes.local_growth) == (1.8, 1.2)
    assert sizes.min_size is None and sizes.curvature_angle is None and sizes.cells_across is None
    with pytest.raises(ValueError):
        sizing.global_sizes(None, None, 2, METRE)


def test_the_engine_minimum_holds_up_no_local_size() -> None:
    sizes = sizing.global_sizes(Sizing(), None, 2, METRE)  # minimum about 1.5 mm
    assert sizing.engine_minimum(sizes, []) == sizes.min_size
    assert sizing.engine_minimum(sizes, [1 * MM]) == sizes.min_size  # not clipped at 0.15 mm
    assert sizing.engine_minimum(sizes, [0.05 * MM]) == pytest.approx(0.5 * MM)
    assert sizing.engine_minimum(sizing.legacy(0.01), [2 * MM, 1 * MM]) == 1 * MM


def test_a_region_holds_its_inside() -> None:
    ball = Region("sphere", (0.0, 0.0, 0.0), 1 * MM, radius=0.01)
    box = Region("box", (0.0, 0.0, 0.0), 1 * MM, extents=(0.02, 0.04, 0.06))
    assert ball.holds(0.01, 0, 0) and not ball.holds(0.008, 0.008, 0)
    assert box.holds(0.01, 0.02, 0.03) and not box.holds(0.011, 0, 0)


# ---- what the engine is given -------------------------------------------------------------------


def test_the_sizing_set_reaches_the_engine_as_manual_settings() -> None:
    sizes = sizing.global_sizes(Sizing(preset="nonlinear", cells_across=4), None, 2, METRE)
    local = (LocalSize("faces", (3,), 2 * MM, "2 mm"), LocalSize("bodies", (1,), 4 * MM, "4 mm"))
    settings = meshing.engine_settings(
        sizes,
        2,
        local,
        importing.healing(1.0),
        divisions=(Divisions((7, 8), 10),),
        regions=(Region("sphere", (0.1, 0.2, 0.3), 1 * MM, radius=0.05),),
        edge_lengths={7: 0.1, 8: 0.05},
    )
    g = settings["global_settings"]
    assert (g["size_mode"], g["max_size"], g["min_size"]) == (
        "manual",
        sizes.max_size,
        sizes.min_size,
    )
    assert g["capture_curvature"] and not g["curvature_auto"]
    assert g["curvature_normal_angle"] == sizes.curvature_angle
    assert g["capture_proximity"] and g["proximity_cells_across"] == 4
    assert g["growth_rate"] == 1.2 and not g["size_floor_from_defeature"]
    controls = settings["sizing_controls"]
    assert [(c["kind"], c["element_size"], c.get("num_divisions")) for c in controls] == [
        ("face", 2 * MM, None),
        ("edge", pytest.approx(0.01), 10),
        ("edge", pytest.approx(0.005), 10),
    ]
    assert all(c["growth_rate"] == 1.2 for c in controls)
    (region,) = settings["refinement_regions"]
    assert region["center"] == [0.1, 0.2, 0.3] and region["radius"] == 0.05
    assert region["transition_thickness"] == pytest.approx((sizes.max_size - 1 * MM) / 0.2)
    allow.check_mesh_job(
        {
            "source_path": "/job/model.step",
            "filename": "model.step",
            "settings": settings,
            "out_dir": "/job/out",
            "mode": "mesh",
            "body_names": {},
            "mesh_name": "mesh",
            "route": {"path": "ocp", "instanced": False},
            "max_tets_per_part": 1,
        }
    )


def test_the_mesh_job_reads_the_sizing_set_from_its_parameters() -> None:
    q = lambda v, u="mm": {"value": v, "unit": u}  # noqa: E731
    params = MeshParams.model_validate(
        {
            "geometryId": "g",
            "scaling": 1.0,
            "size": None,
            "order": 2,
            "local": [
                {
                    "scope": "vertices",
                    "tags": [],
                    "points": [{"x": q(1), "y": q(2), "z": q(3)}],
                    "size": q(0.5),
                },
                {"scope": "faces", "tags": [4], "size": q(1), "behaviour": "hard"},
            ],
            "sizing": {
                "preset": "custom",
                "fineness": 7,
                "minSize": q(0.2),
                "curvature": True,
                "growth": 1.3,
                "proximity": False,
                "cellsAcross": 3,
                "algorithm": "frontal",
            },
            "divisions": [{"tags": [2], "count": 8}],
            "regions": [
                {
                    "shape": "box",
                    "centre": {"x": q(0), "y": q(0), "z": q(0)},
                    "extents": {"x": q(1, "m"), "y": q(2), "z": q(3)},
                    "size": q(1),
                }
            ],
            "gaps": [{"faces": [1, 2], "cellsAcross": 4}],
        }
    )
    controls = mesh_controls(params)
    assert controls["size"] is None and controls["unit"] is None
    vertex, face = controls["local"]
    assert vertex.points == ((1 * MM, 2 * MM, 3 * MM),) and not vertex.hard
    assert face.hard and face.tags == (4,)
    assert controls["sizing"] == Sizing(
        preset="custom", fineness=7, min_size=0.2 * MM, curvature=True, growth=1.3,
        proximity=False, cells_across=3, algorithm="frontal",
    )  # fmt: skip
    assert controls["divisions"] == (Divisions((2,), 8),)
    assert controls["regions"][0].extents == (1.0, 2 * MM, 3 * MM)
    assert controls["gaps"] == (Gap((1, 2), 4),)
    # A setup without the sizing set needs its size.
    with pytest.raises(ValueError):
        mesh_controls(
            MeshParams.model_validate({"geometryId": "g", "scaling": 1, "size": None, "order": 2})
        )


@pytest.mark.parametrize("offered", [False, True])
def test_a_mesh_sized_by_fineness_writes_its_messages_in_the_confirmed_unit(
    block: Any, tmp_path: Path, offered: bool
) -> None:
    """No size was entered, so no unit came with one: the job takes the unit the file was
    confirmed in, read from the scaling, and meshes (M20.10f: it passed the topology's unit
    reading as a unit and failed every such mesh)."""
    step, topology = block
    assert message_unit(topology, 1.0) == "mm"
    # The same file confirmed in inches is read at 25.4 times the scaling.
    assert message_unit(topology, 25.4) == "in"
    # A scaling no unit of the table gives falls back to the declared unit, then millimetres.
    assert message_unit(topology, 3.0) == "mm"
    unknown = topology.model_copy(
        update={"unit": topology.unit.model_copy(update={"detected_unit": None})}
    )
    assert message_unit(unknown, 3.0) == "mm"
    # The whole mesh job, as the API asks it of a new simulation: fineness, no size.
    topology_path = tmp_path / "topology.json"
    topology_path.write_text(topology.model_dump_json(by_alias=True))
    stored = {"model.step": step, "topology.json": topology_path}
    uploaded: dict[str, Path] = {}

    class Client:
        def download(self, url: str, dest: Path) -> None:
            shutil.copy(stored[url], dest)

        def upload(self, url: str, path: Path) -> None:
            uploaded[url] = path

    def transfer(name: str, direction: str) -> SimpleNamespace:
        return SimpleNamespace(name=name, direction=direction, url=name)

    params = {
        "geometryId": "g",
        "scaling": 1.0,
        "size": None,
        "order": 1,
        "sizing": {
            "preset": "mechanical",
            "fineness": 3,
            "curvature": False,
            "proximity": False,
            "cellsAcross": sizing.DEFAULT_CELLS_ACROSS,
            "algorithm": "automatic",
        },
    }
    job = SimpleNamespace(
        params=params,
        transfers=[
            transfer("model.step", "download"),
            transfer("topology.json", "download"),
            transfer("mesh.bin", "upload"),
            transfer("display.bin", "upload"),
            # Each element's quality (M20.9c) is uploaded only where the API offers it: an API
            # from before does not, and the mesh is whole without it.
            *([transfer("quality.bin", "upload")] if offered else []),
        ],
    )
    workdir = tmp_path / "job"
    workdir.mkdir()
    files = Files(job=cast(ClaimedJob, job), client=cast(ApiClient, Client()), workdir=workdir)
    result = run_mesh(cast(ClaimedJob, job), JobContext(files=files))
    expected = {"mesh.bin", "display.bin"} | ({"quality.bin"} if offered else set())
    assert result["elements"] > 0 and set(uploaded) == expected


# ---- a mesh made with each control --------------------------------------------------------------


@pytest.fixture(scope="module")
def block(tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, Topology]:
    """100 x 50 x 20 mm with a hole of 20 mm diameter through its 20 mm."""
    root = tmp_path_factory.mktemp("sizing")
    step = block_with_hole(root / "block.step")
    importing.import_geometry(step, root / "import", None)
    return step, Topology.model_validate_json((root / "import" / "topology.json").read_bytes())


def made(block: tuple[Path, Topology], out: Path, **kwargs: Any) -> tuple[VolumeMesh, int]:
    step, topology = block
    kwargs.setdefault("local", ())
    kwargs.setdefault("size", None)
    output = meshing.mesh_preparation(
        step, topology, out, scaling=1.0, unit="mm", order=kwargs.pop("order", 1), **kwargs
    )
    return read_volume_mesh(output.mesh_path), output.result.elements


def hole(topology: Topology) -> int:
    return next(f.tag for f in topology.faces if f.type == "cylinder")


def edge_points(mesh: VolumeMesh, edge: int) -> list[tuple[float, float, float]]:
    """The distinct nodes along an edge (the mesh lists its segments as pairs of nodes)."""
    return [tuple(mesh.positions[3 * n : 3 * n + 3]) for n in dict.fromkeys(mesh.edges[edge])]


def test_fineness_sizes_the_mesh_from_the_model(block: Any, tmp_path: Path) -> None:
    _, topology = block
    coarse = made(
        block, tmp_path / "1", sizing=Sizing(fineness=1, curvature=False, proximity=False)
    )
    fine = made(
        block, tmp_path / "10", sizing=Sizing(fineness=10, curvature=False, proximity=False)
    )
    entered = made(
        block,
        tmp_path / "e",
        size=topology.size * 0.012,
        sizing=Sizing(curvature=False, proximity=False),
    )
    assert coarse[1] * 20 < fine[1]
    # Fineness 10 is 1.2 percent of the diagonal: the mesh of that size entered, but for the
    # minimum, which fineness 10 halves (2^(1 - 2 f)) and an entered size does not.
    assert abs(fine[1] - entered[1]) < 0.01 * entered[1]


def test_curvature_capture_refines_the_hole(block: Any, tmp_path: Path) -> None:
    _, topology = block
    tag = hole(topology)
    rim = next(e.tag for e in topology.edges or [] if tag in e.faces)
    off = made(block, tmp_path / "off", sizing=Sizing(fineness=1, curvature=False, proximity=False))
    on = made(block, tmp_path / "on", sizing=Sizing(fineness=1, proximity=False))
    # Linear elements' 9 degrees at fineness 1 times 2^0.8, about 16 degrees: some 23 segments
    # around the 20 mm hole, where its size alone gives nine.
    assert len(edge_points(on[0], rim)) > len(edge_points(off[0], rim))


def test_a_hard_size_holds_against_curvature_and_a_soft_one_does_not(
    block: Any, tmp_path: Path
) -> None:
    _, topology = block
    tag = hole(topology)
    rim = next(e.tag for e in topology.edges or [] if tag in e.faces)
    base = Sizing(curvature=True, proximity=False)
    # Coarser than the 9-degree arcs (about 1.6 mm) curvature makes on the hole, and fine enough
    # that the hole's linear polygon keeps the block's volume in ADR-269's limit (8 mm: 0.50 %).
    size = 6 * MM
    soft = made(
        block,
        tmp_path / "soft",
        size=10 * MM,
        sizing=base,
        local=(LocalSize("faces", (tag,), size, "6 mm"),),
    )
    hard = made(
        block, tmp_path / "hard", size=10 * MM, sizing=base,
        local=(LocalSize("faces", (tag,), size, "6 mm", hard=True),),
    )  # fmt: skip
    circumference = math.pi * 20 * MM
    # The rim's nodes, quadratic or not: a closed edge of n segments has n nodes (order 1).
    assert len(edge_points(soft[0], rim)) >= 18
    assert len(edge_points(hard[0], rim)) <= math.ceil(circumference / size) + 1
    assert hard[1] < soft[1]


def test_a_finer_local_size_wins_over_a_hard_one(block: Any, tmp_path: Path) -> None:
    _, topology = block
    tag = hole(topology)
    rim = next(e.tag for e in topology.edges or [] if tag in e.faces)
    base = Sizing(curvature=True, proximity=False)
    hard = LocalSize("faces", (tag,), 8 * MM, "8 mm", hard=True)
    finer = LocalSize("edges", (rim,), 1 * MM, "1 mm")
    mesh, _ = made(block, tmp_path / "both", size=10 * MM, sizing=base, local=(hard, finer))
    assert len(edge_points(mesh, rim)) >= 0.9 * math.pi * 20 / 1


def test_edge_divisions_set_the_count(block: Any, tmp_path: Path) -> None:
    _, topology = block
    long = next(e.tag for e in topology.edges or [] if abs(e.length - 0.1) < 1e-6)
    mesh, _ = made(block, tmp_path / "div", sizing=Sizing(), divisions=(Divisions((long,), 17),))
    xs = sorted({round(p[0], 9) for p in edge_points(mesh, long)})
    assert len(xs) == 18  # 17 segments, linear elements
    gaps = [b - a for a, b in zip(xs, xs[1:], strict=False)]
    assert max(gaps) == pytest.approx(min(gaps), rel=1e-6)


def test_a_vertex_size_refines_around_the_vertex(block: Any, tmp_path: Path) -> None:
    corner = (0.1, 0.05, 0.02)
    plain, plain_count = made(block, tmp_path / "plain", sizing=Sizing(proximity=False))
    fine, fine_count = made(
        block, tmp_path / "vertex", sizing=Sizing(proximity=False),
        local=(LocalSize("vertices", (), 0.5 * MM, "0.5 mm", points=(corner,)),),
    )  # fmt: skip

    def near(mesh: VolumeMesh) -> int:
        xyz = [mesh.positions[k : k + 3] for k in range(0, len(mesh.positions), 3)]
        return sum(1 for p in xyz if math.dist(p, corner) < 3 * MM)

    assert near(fine) > 5 * near(plain) and fine_count > plain_count


def test_a_vertex_that_is_not_there_is_refused(block: Any, tmp_path: Path) -> None:
    with pytest.raises(MeshFailure) as failure:
        made(
            block, tmp_path / "none", sizing=Sizing(),
            local=(LocalSize("vertices", (), 1 * MM, "1 mm", points=((0.05, 0.05, 0.05),)),),
        )  # fmt: skip
    assert failure.value.category == "user_fault"
    assert "where the model has none" in failure.value.message


def test_a_region_refines_inside_it(block: Any, tmp_path: Path) -> None:
    base = Sizing(proximity=False, curvature=False)
    plain = made(block, tmp_path / "plain", sizing=base)
    ball = made(
        block, tmp_path / "ball", sizing=base,
        regions=(Region("sphere", (0.02, 0.025, 0.01), 1 * MM, radius=0.01),),
    )  # fmt: skip
    box = made(
        block, tmp_path / "box", sizing=base,
        regions=(Region("box", (0.02, 0.025, 0.01), 1 * MM, extents=(0.02, 0.02, 0.02)),),
    )  # fmt: skip
    assert ball[1] > 3 * plain[1] and box[1] > ball[1]


def test_gap_refinement_puts_elements_across_the_gap(block: Any, tmp_path: Path) -> None:
    _, topology = block
    top, bottom = (
        next(
            f.tag
            for f in topology.faces
            if f.type == "plane" and abs(f.bbox[2] - z) < 1e-6 and abs(f.bbox[5] - z) < 1e-6
        )
        for z in (0.0, 0.02)
    )
    base = Sizing(proximity=False, curvature=False, fineness=1)
    plain = made(block, tmp_path / "plain", sizing=base)
    gap = made(
        block, tmp_path / "gap", sizing=base, gaps=(Gap((min(top, bottom), max(top, bottom)), 5),)
    )
    vertical = next(
        e.tag for e in topology.edges or [] if abs(e.length - 0.02) < 1e-6 and abs(e.bbox[0]) < 1e-6
    )
    # Five elements across the 20 mm: the vertical edge at a corner has six nodes.
    assert len(edge_points(gap[0], vertical)) == 6
    assert gap[1] > plain[1]


def test_gap_refinement_between_touching_faces_is_refused(block: Any, tmp_path: Path) -> None:
    _, topology = block
    edge = (topology.edges or [])[0]  # two faces that share an edge touch along it
    face, other = edge.faces[0], edge.faces[1]
    with pytest.raises(MeshFailure) as failure:
        made(
            block,
            tmp_path / "touch",
            sizing=Sizing(),
            gaps=(Gap((min(face, other), max(face, other)), 3),),
        )
    assert "touch" in failure.value.message


def test_proximity_capture_puts_elements_across_the_block(block: Any, tmp_path: Path) -> None:
    _, topology = block
    vertical = next(
        e.tag for e in topology.edges or [] if abs(e.length - 0.02) < 1e-6 and abs(e.bbox[0]) < 1e-6
    )
    # Fineness 1: a maximum of about 7.5 mm, three segments down the 20 mm; five across asked.
    off = made(block, tmp_path / "off", sizing=Sizing(fineness=1, curvature=False, proximity=False))
    on = made(block, tmp_path / "on", sizing=Sizing(fineness=1, curvature=False, cells_across=5))
    assert len(edge_points(off[0], vertical)) == 4
    assert len(edge_points(on[0], vertical)) >= 6


def test_a_body_size_stays_inside_the_body_with_the_sizing_set(tmp_path: Path) -> None:
    step = two_blocks(tmp_path / "pair.step")
    importing.import_geometry(step, tmp_path / "import", None)
    topology = Topology.model_validate_json((tmp_path / "import" / "topology.json").read_bytes())
    base = Sizing(proximity=False, curvature=False)

    def triangles(local: tuple[LocalSize, ...], name: str) -> dict[int, int]:
        mesh, _ = made((step, topology), tmp_path / name, sizing=base, local=local)
        return {face: len(entries) for face, entries in mesh.faces.items()}

    plain = triangles((), "plain")
    # Smaller than the sizing set's minimum: the minimum does not hold it up.
    fine = triangles((LocalSize("bodies", (1,), 1 * MM, "1 mm"),), "fine")
    first = {f.tag for f in topology.faces if f.bodies == [1]}
    other = {f.tag for f in topology.faces if f.bodies == [2]}
    # (2.6 / 1)^2 = 7 times the triangles on the first block's faces, about.
    assert all(fine[face] > 4 * plain[face] for face in first)
    # The other block is meshed at the global size: once a background field exists Gmsh's surface
    # mesher may place a triangle or two differently (one face of 234 has 232), nothing more.
    assert all(abs(fine[face] - plain[face]) <= 0.02 * plain[face] for face in other)


@pytest.mark.parametrize("algorithm", ["frontal", "hxt"])
def test_the_other_volume_algorithms_mesh(block: Any, tmp_path: Path, algorithm: str) -> None:
    _, count = made(block, tmp_path / algorithm, sizing=Sizing(algorithm=algorithm), order=2)
    assert count > 0


def test_the_same_sizing_set_gives_the_same_mesh(block: Any, tmp_path: Path) -> None:
    _, topology = block
    settings: dict[str, Any] = {
        "sizing": Sizing(preset="nonlinear"),
        "local": (LocalSize("faces", (hole(topology),), 3 * MM, "3 mm", hard=True),),
    }
    first = (tmp_path / "a" / "mesh.bin", made(block, tmp_path / "a", **settings))
    second = (tmp_path / "b" / "mesh.bin", made(block, tmp_path / "b", **settings))
    assert first[0].read_bytes() == second[0].read_bytes()


def test_global_sizes_is_what_the_mesh_job_hands_the_engine(block: Any, tmp_path: Path) -> None:
    import json

    step, topology = block
    sizes: GlobalSizes = sizing.global_sizes(Sizing(fineness=3), None, 2, topology.size)
    written = meshing.write_job(
        step, topology, tmp_path / "job", tmp_path / "out", prepared=False, scaling=1.0,
        size=sizes, unit="mm", order=2, local=(),
    )  # fmt: skip
    g = written["settings"]["global_settings"]
    assert (g["max_size"], g["min_size"]) == (sizes.max_size, sizes.min_size)
    assert json.loads((tmp_path / "job" / "input.json").read_text()) == written


def test_a_vertex_that_is_not_there_is_named_in_the_user_s_unit(block: Any, tmp_path: Path) -> None:
    step, topology = block
    with pytest.raises(MeshFailure) as failure:
        meshing.mesh_preparation(
            step, topology, tmp_path / "inch", scaling=1.0, unit="in", order=1, size=None,
            sizing=Sizing(),
            local=(LocalSize("vertices", (), 1 * MM, "0.04 in", points=((0.0254,) * 3,)),),
        )  # fmt: skip
    assert "at (1, 1, 1) in, where the model has none" in failure.value.message


@pytest.mark.parametrize(
    ("item", "named"),
    [
        (
            {"regions": (Region("sphere", (0.05, 0.025, 0.01), 0.2 * MM, radius=0.02),)},
            "the sphere region of 0.2 mm at (50, 25, 10) mm alone gives about",
        ),
        (
            {"regions": (Region("box", (0.05, 0.025, 0.01), 0.1 * MM, extents=(0.1, 0.05, 0.02)),)},
            "the box region of 0.1 mm",
        ),
        ({"gaps": (Gap((3, 5), 100),)}, "the gap refinement between faces 3 and 5 alone"),
    ],
)
def test_a_region_or_gap_too_fine_is_refused_before_meshing(
    block: Any, tmp_path: Path, item: dict[str, Any], named: str
) -> None:
    """A 0.2 mm ball of 20 mm radius is about 25 million elements: refused at once, by name,
    instead of filling a solver host's memory (the second reading of M20.4c)."""
    with pytest.raises(MeshFailure) as failure:
        made(block, tmp_path / "fine", sizing=Sizing(), **item)
    assert failure.value.cause == "mesh_too_large"
    assert named in failure.value.message
    assert not (tmp_path / "fine" / "engine").exists()


def test_a_region_and_gap_are_counted_on_the_high_side(block: Any) -> None:
    _, topology = block
    region = Region("sphere", (0.05, 0.025, 0.01), 1 * MM, radius=0.01)
    ((_, ball),) = meshing.zone_elements(topology, 5 * MM, "mm", (region,), ())
    # The ball's inside alone: 6 elements per cube of the size over 4.19 cm3.
    assert ball > 6 * (4 / 3 * math.pi * 0.01**3) / (1 * MM) ** 3
    ((_, gap),) = meshing.zone_elements(topology, 5 * MM, "mm", (), (Gap((3, 5), 4),))
    # 20 mm between top and bottom at 5 mm across 4: the top's area (the hole out) times 20 mm.
    top = next(f.area for f in topology.faces if f.tag == 3)
    assert gap >= 6 * top * 0.02 / (5 * MM) ** 3
