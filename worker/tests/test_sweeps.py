# SPDX-License-Identifier: AGPL-3.0-or-later
"""One-to-one sweeps and the method per body (SPEC 4.1, 4.2, 4.10; M20.8a, ADR-234).

The rules ClearFEA holds the engine's sweep to (`prep.sweeping`), what the engine is asked, and
meshes made through the engine: a swept body beside a tetrahedral one, the picked source and
target, the elements through the thickness, the reasons a body keeps tetrahedra, and the same
job giving the same mesh. The physics of swept meshes is checked by the verification cases V-31
to V-38 (`make verify`).
"""

from pathlib import Path
from types import SimpleNamespace
from typing import Any

import numpy as np
import pytest

from clearfea_worker.meshing.volume import C3D10, C3D20, read_volume_mesh
from clearfea_worker.prep import allow, importing, meshing, quality, sweeping
from clearfea_worker.prep.sweeping import BodyChoice, Methods
from clearfea_worker.spec.geometry_schema import Topology

from .step_models import l_section, two_blocks, wall

MM = 1e-3
CORPUS = Path(__file__).resolve().parents[2] / "verification" / "corpus"


# ---- the method set (pure) ----------------------------------------------------------------------


def test_automatic_asks_every_body_and_a_body_s_own_method_wins() -> None:
    assert Methods().asked((1, 2)) == {1: "tetrahedra", 2: "tetrahedra"}
    assert Methods(automatic=True).asked((1, 2)) == {1: "automatic", 2: "automatic"}
    methods = Methods(
        automatic=True,
        bodies=(BodyChoice((2, 3), "tetrahedra"), BodyChoice((3,), "swept")),
    )
    # A body named twice takes the later item.
    assert methods.asked((1, 2, 3)) == {1: "automatic", 2: "tetrahedra", 3: "swept"}
    assert not Methods().sweeps_any((1, 2))
    assert Methods(bodies=(BodyChoice((2,), "swept"),)).sweeps_any((1, 2))


def test_picked_ends_belong_to_a_sweep_of_one_body() -> None:
    methods = Methods(
        bodies=(
            BodyChoice((1,), "swept", source=4, target=None),
            BodyChoice((2,), "swept", source=7, target=8),
            BodyChoice((2,), "tetrahedra"),
            BodyChoice((3,), "swept"),
        )
    )
    assert methods.ends() == {1: (4, None)}
    assert methods.config() == {"throughThickness": 2, "ends": {"1": [4, None]}}


def test_only_the_bodies_kept_to_tetrahedra_are_named_to_the_engine() -> None:
    methods = Methods(automatic=True, bodies=(BodyChoice((3, 1), "tetrahedra"),))
    assert sweeping.engine_methods(methods, (1, 2, 3)) == [
        {
            "name": "Tetrahedra chosen",
            "method": "tet",
            "bodies": [{"dim": 3, "tag": 1}, {"dim": 3, "tag": 3}],
        }
    ]
    assert sweeping.engine_methods(Methods(automatic=True), (1, 2)) == []


def test_a_linear_mesh_keeps_tetrahedra_and_says_why() -> None:
    rows = sweeping.linear_rows(Methods(bodies=(BodyChoice((2,), "swept"),)), (1, 2))
    assert rows == [{"tag": 2, "method": "tet", "reason": sweeping.reason("linear")}]
    assert "quadratic" in rows[0]["reason"]["text"]


def test_never_fewer_layers_than_elements_through_the_thickness() -> None:
    def engine(length: float, rule: dict[str, Any], *args: Any) -> tuple[int, str | None]:
        return 1, None

    counted = sweeping.at_least(engine, 3)
    assert counted(0.01, {"h": 0.02}) == (3, "thickness")
    # Edge divisions on a linking edge set the layers exactly.
    assert counted(0.01, {"divisions": 1}) == (1, None)
    assert sweeping.thickness_size(0.01, 0.012, 2) == pytest.approx(0.006)
    assert sweeping.thickness_size(0.004, 0.012, 2) == 0.004
    assert sweeping.thickness_size(0.004, 0.0, 2) == 0.004


def hex20(corners: np.ndarray) -> np.ndarray:
    """A 20-node hexahedron in Gmsh's order with straight edges."""
    edges = (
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
    )
    mids = [(corners[a] + corners[b]) / 2 for a, b in edges]
    return np.vstack([corners, mids])


CUBE = np.array(
    [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
    dtype=float,
)


def test_the_jacobian_ratio_of_straight_sided_hexahedra() -> None:
    sheared = CUBE.copy()
    sheared[4:, 0] += 0.5
    folded = CUBE.copy()
    folded[6] = [0.2, 0.2, 0.2]  # a corner pushed through the element
    xyz = np.vstack([hex20(CUBE), hex20(sheared), hex20(folded)])
    hexes = np.arange(60).reshape(3, 20)
    ratio = sweeping.jacobian_ratio(xyz, hexes)
    # A cube and a parallelepiped have a constant Jacobian; a folded element fails the gate.
    assert ratio[0] == pytest.approx(1.0)
    assert ratio[1] == pytest.approx(1.0)
    assert ratio[2] < quality.JACOBIAN_FAIL


def test_each_body_s_row_says_what_it_got() -> None:
    mesh = SimpleNamespace(
        bodies={1: (0, 20), 2: (20, 164), 3: (184, 9)},
        element_type=lambda b: C3D20 if b == 1 else C3D10,
    )
    sweep = {"sourceFaces": [1], "targetFaces": [2], "layers": 5}
    rows = {
        1: {"tag": 1, "method": "sweep", "sweep": sweep},
        2: {"tag": 2, "method": "tet", "reason": {"code": "chosen", "text": "-"}},
        3: {"tag": 3, "method": "tet", "reason": sweeping.reason("not_available", cls="stacked")},
    }
    entries = sweeping.body_rows(mesh, rows)
    assert entries == [
        {"tag": 1, "element": "C3D20", "elements": 20, "sweep": sweep},
        {"tag": 2, "element": "C3D10", "elements": 164, "chosen": True},
        {"tag": 3, "element": "C3D10", "elements": 9, "reason": rows[3]["reason"]},
    ]
    line = sweeping.summary_line(entries)
    assert line is not None
    assert "body 1 (20, 5 layers)" in line and "stacked" in line
    assert sweeping.summary_line([{"tag": 1, "element": "C3D10", "elements": 9}]) is None


# ---- what the engine is asked -------------------------------------------------------------------


def test_without_a_method_set_the_engine_is_asked_what_it_was_before() -> None:
    before = meshing.engine_settings(10 * MM, 2, (), importing.healing(1.0))
    tets = meshing.engine_settings(
        10 * MM, 2, (), importing.healing(1.0), methods=Methods(), bodies=(1, 2)
    )
    assert tets == before
    assert before["global_settings"]["element_type"] == "tetrahedral"
    assert "hex_methods" not in before


def test_a_sweep_asks_for_quadratic_hexahedra_by_the_automatic_method() -> None:
    methods = Methods(automatic=True, bodies=(BodyChoice((2,), "tetrahedra"),))
    settings = meshing.engine_settings(
        10 * MM, 2, (), importing.healing(1.0), methods=methods, bodies=(1, 2)
    )
    g = settings["global_settings"]
    assert (g["element_type"], g["hex_method"], g["element_order"], g["serendipity"]) == (
        "hexahedral",
        "auto",
        2,
        True,
    )
    assert settings["hex_methods"] == sweeping.engine_methods(methods, (1, 2))
    # Linear elements are tetrahedra throughout (ADR-210 reading 1).
    linear = meshing.engine_settings(
        10 * MM, 1, (), importing.healing(1.0), methods=methods, bodies=(1, 2)
    )
    assert linear["global_settings"]["element_type"] == "tetrahedral"


def mesh_job(settings: dict[str, Any]) -> dict[str, Any]:
    return {
        "source_path": "/job/model.step",
        "filename": "model.step",
        "settings": settings,
        "out_dir": "/job/out",
        "mode": "mesh",
        "body_names": {"1": "Block"},
        "mesh_name": "mesh",
        "route": {"path": "ocp", "instanced": False},
        "max_tets_per_part": meshing.ENGINE_TETS_PER_BODY,
    }


def swept_settings(**changes: Any) -> dict[str, Any]:
    settings = meshing.engine_settings(
        10 * MM,
        2,
        (),
        importing.healing(1.0),
        methods=Methods(automatic=True, bodies=(BodyChoice((2,), "tetrahedra"),)),
        bodies=(1, 2),
    )
    settings["global_settings"].update(changes)
    return settings


def test_a_sweep_the_adapter_writes_is_allowed() -> None:
    allow.check_mesh_job(mesh_job(swept_settings()))


@pytest.mark.parametrize(
    ("settings", "says"),
    [
        (swept_settings(hex_method="tet_subdivision"), "never subdivided"),
        (swept_settings(element_order=1), "quadratic"),
        (swept_settings(serendipity=False), "20 nodes"),
        (swept_settings(element_type="hex_dominant"), "no hex_dominant mesh"),
        (
            {**swept_settings(), "hex_methods": [{"method": "auto", "bodies": []}]},
            "only keep it to tetrahedra",
        ),
        (
            {
                **meshing.engine_settings(10 * MM, 2, (), importing.healing(1.0)),
                "hex_methods": [{"method": "tet", "bodies": []}],
            },
            "in a mesh that sweeps",
        ),
    ],
)
def test_what_a_sweep_may_not_ask_is_refused(settings: dict[str, Any], says: str) -> None:
    with pytest.raises(allow.Refused) as refused:
        allow.check_mesh_job(mesh_job(settings))
    assert says in refused.value.message


# ---- through the engine -------------------------------------------------------------------------


@pytest.fixture(scope="module")
def blocks(tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, Topology]:
    root = tmp_path_factory.mktemp("sweep-blocks")
    step = two_blocks(root / "blocks.step")
    importing.import_geometry(step, root / "import", None)
    return step, Topology.model_validate_json((root / "import" / "topology.json").read_bytes())


def mesh(
    model: tuple[Path, Topology], out: Path, methods: Methods, *, order: int = 2, size: float = 10
) -> Any:
    step, topology = model
    return meshing.mesh_preparation(
        step,
        topology,
        out,
        scaling=topology.scaling,
        size=size * MM,
        unit="mm",
        order=order,
        methods=methods,
    )


def rows_of(output: Any) -> dict[int, Any]:
    return {b.tag: b for b in output.result.quality.bodies}


def test_a_swept_body_bonded_to_a_tetrahedral_one(
    blocks: tuple[Path, Topology], tmp_path: Path
) -> None:
    output = mesh(blocks, tmp_path / "out", Methods(bodies=(BodyChoice((1,), "swept"),)))
    volume = read_volume_mesh(output.mesh_path)
    assert volume.element_type(1) is C3D20 and volume.element_type(2) is C3D10
    rows = rows_of(output)
    sweep = rows[1].sweep
    assert sweep is not None and sweep.layers >= 2
    assert sorted([*sweep.source_faces, *sweep.target_faces]) != []
    assert abs(sweep.volume_error) <= sweeping.VOLUME_TOLERANCE
    # The other body was never asked: no reason, nothing chosen.
    assert rows[2].element == "C3D10" and rows[2].reason is None and rows[2].sweep is None
    assert output.result.quality.gate.verdict == "pass"


def test_the_same_sweep_gives_the_same_mesh(blocks: tuple[Path, Topology], tmp_path: Path) -> None:
    made = [mesh(blocks, tmp_path / f"run-{k}", Methods(automatic=True)) for k in (1, 2)]
    assert made[0].mesh_path.read_bytes() == made[1].mesh_path.read_bytes()
    assert made[0].display_path.read_bytes() == made[1].display_path.read_bytes()
    assert made[0].result == made[1].result
    assert {b.element for b in made[0].result.quality.bodies} == {"C3D20"}


def test_a_picked_source_turns_the_sweep_round_and_any_other_face_keeps_tetrahedra(
    blocks: tuple[Path, Topology], tmp_path: Path
) -> None:
    found = rows_of(mesh(blocks, tmp_path / "found", Methods(automatic=True)))[1].sweep
    assert found is not None
    target = found.target_faces[0]
    turned = rows_of(
        mesh(
            blocks,
            tmp_path / "turned",
            Methods(bodies=(BodyChoice((1,), "swept", source=target),)),
        )
    )[1]
    assert turned.sweep is not None
    assert (turned.sweep.source_faces, turned.sweep.target_faces) == (
        found.target_faces,
        found.source_faces,
    )
    side = next(
        f.tag
        for f in blocks[1].faces
        if 1 in f.bodies and f.tag not in (*found.source_faces, *found.target_faces)
    )
    refused = rows_of(
        mesh(blocks, tmp_path / "side", Methods(bodies=(BodyChoice((1,), "swept", source=side),)))
    )[1]
    assert refused.element == "C3D10" and refused.reason is not None
    assert refused.reason.code == "source_not_end"
    assert f"face {side}" in refused.reason.text


def test_a_linear_mesh_that_asks_for_a_sweep_keeps_tetrahedra_with_the_reason(
    blocks: tuple[Path, Topology], tmp_path: Path
) -> None:
    rows = rows_of(mesh(blocks, tmp_path / "out", Methods(automatic=True), order=1))
    assert {b.element for b in rows.values()} == {"C3D4"}
    assert {b.reason.code for b in rows.values() if b.reason} == {"linear"}


def test_elements_through_the_thickness_reach_a_thin_end_face(tmp_path: Path) -> None:
    step = wall(tmp_path / "wall.step")
    importing.import_geometry(step, tmp_path / "import", None)
    topology = Topology.model_validate_json((tmp_path / "import" / "topology.json").read_bytes())
    sweeps = {
        n: rows_of(
            mesh(
                (step, topology),
                tmp_path / f"tt-{n}",
                Methods(automatic=True, through_thickness=n),
                size=40,
            )
        )[1].sweep
        for n in (1, 4)
    }
    one, four = sweeps[1], sweeps[4]
    assert one is not None and four is not None
    # 40 mm across the end face (its inscribed width): one element at 40 mm, four when asked.
    assert four.layers >= 4 > one.layers
    assert four.source_quads >= 4 * one.source_quads


def test_the_thickness_cap_reads_the_end_face_s_inscribed_width() -> None:
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        occ = gmsh.model.occ
        strip = occ.addRectangle(0, 0, 0, 60, 2)
        (l_face,), _ = occ.fuse(
            [(2, occ.addRectangle(0, 10, 0, 20, 20))], [(2, occ.addRectangle(20, 10, 0, 60, 2))]
        )
        occ.synchronize()
        # A strip's width, and for an L section the block's side, not its 2 mm flange.
        assert sweeping.inscribed_width(strip, set()) == pytest.approx(2, rel=0.02)
        assert sweeping.inscribed_width(l_face[1], set()) == pytest.approx(20, rel=0.1)
    finally:
        gmsh.finalize()


def test_a_thin_flange_beside_a_thicker_part_is_not_refined_across(tmp_path: Path) -> None:
    # What is built (ADR-234 item 3): the source size is capped by the end face's inscribed
    # width, so the L section's 2 mm flange keeps one element across at a 10 mm size, while the
    # layers along the sweep still reach the elements through the thickness. A rule by the
    # narrowest local width is a parked idea; this test changes with it.
    step = l_section(tmp_path / "l.step")
    importing.import_geometry(step, tmp_path / "import", None)
    topology = Topology.model_validate_json((tmp_path / "import" / "topology.json").read_bytes())
    output = mesh((step, topology), tmp_path / "out", Methods(automatic=True, through_thickness=2))
    sweep = rows_of(output)[1].sweep
    assert sweep is not None and sweep.layers >= 5
    volume = read_volume_mesh(output.mesh_path)
    xyz = np.asarray(volume.positions).reshape(-1, 3) / MM
    corners = np.unique(np.asarray(volume.elements).reshape(-1, 20)[:, :8])
    p = xyz[corners]
    flange = p[(np.abs(p[:, 2]) < 1e-6) & (p[:, 0] > 30) & (p[:, 0] < 70)]
    assert sorted({round(float(y), 3) for y in flange[:, 1]}) == [0.0, 2.0]


def test_a_stacked_body_keeps_tetrahedra_until_its_method_is_built(tmp_path: Path) -> None:
    step = CORPUS / "H" / "H01_stepped_shaft.step"
    importing.import_geometry(step, tmp_path / "import", None)
    topology = Topology.model_validate_json((tmp_path / "import" / "topology.json").read_bytes())
    rows = rows_of(mesh((step, topology), tmp_path / "out", Methods(automatic=True), size=8))
    (body,) = rows.values()
    assert body.element == "C3D10" and body.reason is not None
    assert body.reason.code == "not_available"
    assert "stacked" in body.reason.text and "not available yet" in body.reason.text


def test_the_mesh_job_s_parameters_become_the_method_set() -> None:
    from clearfea_worker.jobs import mesh_controls
    from clearfea_worker.spec.simulation_schema import MeshParams

    def controls(**extra: Any) -> Any:
        params = MeshParams.model_validate(
            {"geometryId": "g", "scaling": 0.001, "size": {"value": 5, "unit": "mm"}, "order": 2}
            | extra
        )
        return mesh_controls(params)["methods"]

    assert controls() is None
    assert controls(method="automatic") == Methods(automatic=True)
    assert controls(
        bodyMethods=[
            {"tags": [2], "method": "swept", "source": 7},
            {"tags": [1, 3], "method": "tetrahedra"},
        ],
        throughThickness=3,
    ) == Methods(
        bodies=(BodyChoice((2,), "swept", 7, None), BodyChoice((1, 3), "tetrahedra")),
        through_thickness=3,
    )
