# SPDX-License-Identifier: AGPL-3.0-or-later
"""Swept hexahedra and the method per body (SPEC 4.1, 4.2, 4.10; M20.8a, ADR-234; M20.8b,
ADR-289).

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

from clearfea_worker.geometry.display import FacePatch, read_display
from clearfea_worker.jobs import mesh_result_json
from clearfea_worker.meshing.volume import (
    C3D10,
    C3D20,
    VolumeMesh,
    _element_start,
    read_volume_mesh,
)
from clearfea_worker.prep import allow, importing, meshing, quality, sweeping, volumes
from clearfea_worker.prep.sizing import Sizing
from clearfea_worker.prep.sweeping import BodyChoice, Methods
from clearfea_worker.spec.geometry_schema import Topology

from .step_models import (
    bracket_with_holes,
    chamfered_tube,
    cup,
    l_section,
    pin,
    slanted_rib,
    thin_floor_pocket,
    torus,
    two_blocks,
    wall,
)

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
    assert methods.config() == {"throughThickness": 2, "ends": {"1": [4, None]}, "blocks": True}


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


def test_each_interval_of_a_block_gets_the_elements_through_the_thickness() -> None:
    # A block from 0 to 10 along its axis, divided by the lattice at 4 (another block's line),
    # then from 10 to 60: one layer from 0 to 4 and one from 4 to 10 already make two.
    spans = [(0.0, 4.0, 1), (4.0, 10.0, 1), (10.0, 60.0, 5)]
    assert sweeping.spans_at_least(spans, [0.0, 10.0, 60.0], 1e-9, 2) == spans
    # Three asked: each span of the thin interval gets its share by length, rounded up.
    assert sweeping.spans_at_least(spans, [0.0, 10.0, 60.0], 1e-9, 3) == [
        (0.0, 4.0, 2),
        (4.0, 10.0, 2),
        (10.0, 60.0, 5),
    ]
    # A thin block of one span: one layer becomes two.
    assert sweeping.spans_at_least([(0.0, 8.0, 1)], [0.0, 8.0], 1e-9, 2) == [(0.0, 8.0, 2)]


def test_a_hole_in_a_block_gets_rings_as_deep_as_its_elements_round_it_allow() -> None:
    # A hole of radius 5 in a square of half side 15, its border cut in 9 elements a side (the
    # lattice's lines, far finer than a mesh size of 10, which fits one ring).
    side = np.linspace(-15.0, 15.0, 10)[:-1]
    around = (
        [(x, -15.0) for x in side]
        + [(15.0, y) for y in side]
        + [(-x, 15.0) for x in side]
        + [(-15.0, -y) for y in side]
    )
    rings = sweeping.hole_rings(1, 5.0, (0.0, 0.0), around)
    angles = np.arctan2([p[1] for p in around], [p[0] for p in around])

    def deepest(n: int) -> float:
        out = 0.0
        for k, p in enumerate(around):
            gap = min(
                abs((angles[(k + d) % len(around)] - angles[k] + np.pi) % (2 * np.pi) - np.pi)
                for d in (-1, 1)
            )
            out = max(out, (np.hypot(*p) - 5.0) / n / (5.0 * gap))
        return out

    # Deep enough, and not deeper than it needs: the elements on the circle are longest at the
    # middle of a side, shortest towards a corner, where the rings are deepest.
    assert rings > 1
    assert deepest(rings) <= sweeping.RING_ASPECT
    assert deepest(rings - 1) > sweeping.RING_ASPECT
    # The engine's own count stands where it is more; nothing for a point or an empty border.
    assert sweeping.hole_rings(50, 5.0, (0.0, 0.0), around) == 50
    assert sweeping.hole_rings(2, 0.0, (0.0, 0.0), around) == 2
    assert sweeping.hole_rings(2, 5.0, (0.0, 0.0), []) == 2


def test_a_block_s_layers_are_held_to_its_section_s_shortest_edge() -> None:
    # A section whose shortest edge is 0.4 (beside a hole): a block 9 thick in two layers would
    # have layers 4.5 high, over 11 times that edge; a one-to-one sweep holds its layers to 8.
    square = np.array([[0.0, 0.0], [1.0, 0.0], [1.0, 0.4], [0.0, 0.4]])
    assert sweeping.shortest_edge(square, np.array([[0, 1, 2, 3]])) == pytest.approx(0.4)
    assert sweeping.shortest_edge(square, np.zeros((0, 4), dtype=np.int64)) == 0.0
    spans = [(0.0, 9.0, 2)]
    assert sweeping.spans_for_shortest(spans, 0.4, 4.5, 8.0, 4) == [(0.0, 9.0, 3)]
    # As far as four times the layers, as for a one-to-one sweep (hex_sweep.layer_count).
    assert sweeping.spans_for_shortest(spans, 0.01, 4.5, 8.0, 4) == [(0.0, 9.0, 8)]
    # Four times the span's own count at the element size, not the lattice's: a count this rule
    # raised in an earlier round of the lattice is not raised four times again.
    assert sweeping.spans_for_shortest([(0.0, 9.0, 8)], 0.01, 4.5, 8.0, 4) == [(0.0, 9.0, 8)]
    # Never fewer than the lattice gave, and nothing without a section.
    assert sweeping.spans_for_shortest([(0.0, 1.0, 5)], 0.4, 4.5, 8.0, 4) == [(0.0, 1.0, 5)]
    assert sweeping.spans_for_shortest(spans, 0.0, 4.5, 8.0, 4) == spans


def test_long_hexahedra_are_counted_by_the_gate_s_aspect_ratio() -> None:
    long = CUBE * [11.0, 1.0, 1.0]
    nodes = np.vstack([hex20(CUBE), hex20(long), hex20(CUBE * [9.9, 1.0, 1.0])])
    hexes = np.arange(60).reshape(3, 20)
    assert sweeping.long_hexahedra(nodes, hexes, 10.0) == 1
    assert sweeping.long_hexahedra(nodes, hexes[:0], 10.0) == 0


def _l_bracket(path: Path, holes: list[tuple[str, float, float, float]]) -> Path:
    """An L of 9 mm plate 47 mm wide (a base 90 mm along x, an upright 110 mm up z), with round
    holes through the base ("base", x, y, radius) or the upright ("upright", y, z, radius)."""
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        gmsh.model.add(path.stem)
        occ = gmsh.model.occ
        body, _ = occ.fuse(
            [(3, occ.addBox(0, 0, 0, 90, 47, 9))], [(3, occ.addBox(0, 0, 0, 9, 47, 110))]
        )
        tools = [
            occ.addCylinder(a, b, -1, 0, 0, 11, r)
            if leg == "base"
            else occ.addCylinder(-1, a, b, 11, 0, 0, r)
            for leg, a, b, r in holes
        ]
        occ.cut(body, [(3, t) for t in tools])
        occ.synchronize()
        gmsh.write(str(path))
    finally:
        gmsh.finalize()
    return path


def _defaults(model: tuple[Path, Topology], out: Path) -> Any:
    step, topology = model
    return meshing.mesh_preparation(
        step,
        topology,
        out,
        scaling=topology.scaling,
        size=None,
        sizing=Sizing(),
        unit="mm",
        order=2,
        methods=Methods(automatic=True),
    )


def test_an_l_bracket_with_holes_off_its_lattice_lines_is_meshed_in_blocks_with_none_warned(
    tmp_path: Path,
) -> None:
    # Second read of M20.8c: holes off the middle of their legs put lines into the lattice that
    # make the elements round them 0.3 mm across under layers 4.5 mm high (aspect ratio 14, 6
    # elements warned where the body's tetrahedra have none), until a block's layers are held to
    # its section's shortest edge as every other sweep's are.
    step = _l_bracket(
        tmp_path / "offset.step", [("base", 61.3, 17.9, 4.2), ("upright", 31.7, 77.1, 3.3)]
    )
    (body,) = rows_of(_defaults(_imported(step, tmp_path), tmp_path / "mesh")).values()
    assert body.element == "C3D20" and body.sweep is not None and body.sweep.kind == "blocks"
    assert body.warned_elements == 0


def test_a_pin_hole_s_lines_through_the_other_block_keep_the_body_on_tetrahedra(
    tmp_path: Path,
) -> None:
    # A 0.5 mm pin hole: its lines run through the upright's block as a strip 0.5 mm wide with
    # elements 4.7 mm long (aspect ratio 19; at the head of PR 349, 536 of 1,668 hexahedra
    # warned, 104 over 30, where the tetrahedra have one).
    step = _l_bracket(
        tmp_path / "pin.step", [("base", 55.0, 23.5, 0.25), ("upright", 23.5, 70.0, 4.0)]
    )
    made = _defaults(_imported(step, tmp_path), tmp_path / "mesh")
    (body,) = rows_of(made).values()
    assert body.element == "C3D10" and body.reason is not None
    assert body.reason.code == "blocks_aspect" and "more than 10 times" in body.reason.text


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
    sweep = {"sourceFaces": [1], "targetFaces": [2], "layers": 5, "kind": "stacked"}
    rows = {
        1: {"tag": 1, "method": "sweep", "sweep": sweep},
        2: {"tag": 2, "method": "tet", "reason": {"code": "chosen", "text": "-"}},
        3: {"tag": 3, "method": "tet", "reason": sweeping.reason("blocks_off")},
    }
    entries = sweeping.body_rows(mesh, rows)
    assert entries == [
        {"tag": 1, "element": "C3D20", "elements": 20, "sweep": sweep},
        {"tag": 2, "element": "C3D10", "elements": 164, "chosen": True},
        {"tag": 3, "element": "C3D10", "elements": 9, "reason": rows[3]["reason"]},
    ]
    line = sweeping.summary_line(entries)
    assert line is not None
    assert "body 1 (stacked, 20, 5 layers)" in line and "Blocks is off" in line
    # A body meshed in blocks names its blocks and cuts (M20.8c).
    blocks = {
        "tag": 1,
        "element": "C3D20",
        "elements": 160,
        "sweep": {"layers": 3, "kind": "blocks", "blocks": {"count": 2, "cuts": 1, "each": []}},
    }
    assert "body 1 (in blocks, 160, 2 blocks, 1 cut, up to 3 layers)" in (
        sweeping.summary_line([blocks]) or ""
    )
    # A sweep recorded without its kind was one-to-one (M20.8a).
    plain = {"tag": 1, "element": "C3D20", "elements": 20, "sweep": {"layers": 5}}
    assert "body 1 (one-to-one, 20, 5 layers)" in (sweeping.summary_line([plain]) or "")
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
    assert abs(sweep.volume_error) <= 1e-4  # a block's sweep is exact: far inside the limit
    # The other body was never asked: no reason, nothing chosen.
    assert rows[2].element == "C3D10" and rows[2].reason is None and rows[2].sweep is None
    assert output.result.quality.gate.verdict == "pass"
    # The mesh's display file draws every element edge on the surface and no other line: a
    # quadrilateral's four sides, not the diagonal between its two triangles (M20.56, ADR-314).
    assert output.display_path.read_bytes()[4] == 2
    patches = read_display(output.display_path)
    swept = set(topology_faces(blocks[1], 1))
    for patch in patches:
        assert drawn_sides(patch) == element_edges(volume, patch.tag)
        if patch.tag in swept:
            assert patch.sides == [0b011, 0b110] * (len(patch.triangles) // 6)
        else:
            assert patch.sides == [0b111] * (len(patch.triangles) // 3)


def topology_faces(topology: Topology, body: int) -> list[int]:
    return next(b.faces for b in topology.bodies if b.tag == body)


def drawn_sides(patch: FacePatch) -> set[frozenset[tuple[float, ...]]]:
    """The sides a viewer draws as element edges: each triangle side whose bit is set."""
    at = [tuple(patch.positions[3 * v : 3 * v + 3]) for v in range(len(patch.positions) // 3)]
    sides = patch.sides or [0b111] * (len(patch.triangles) // 3)
    drawn = set()
    for t, bits in enumerate(sides):
        corners = patch.triangles[3 * t : 3 * t + 3]
        for k in range(3):
            if bits & (1 << k):
                drawn.add(frozenset((at[corners[k]], at[corners[(k + 1) % 3]])))
    return drawn


def element_edges(volume: VolumeMesh, face: int) -> set[frozenset[tuple[float, ...]]]:
    """The edges of the element faces on a face, by their corners' float32 positions."""
    start = _element_start(volume)
    points = np.asarray(volume.positions, dtype=np.float32).astype(float).reshape(-1, 3)
    edges = set()
    for element, local in volume.faces[face]:
        at, kind = start(element)
        ring = [volume.elements[at + c] for c in kind.faces[local]]
        for k, node in enumerate(ring):
            other = ring[(k + 1) % len(ring)]
            edges.add(frozenset((tuple(points[node]), tuple(points[other]))))
    return edges


def test_warned_sweeps_are_the_automatic_method_s_and_tetrahedra_kept_only_where_clean() -> None:
    methods = Methods(automatic=True, bodies=(BodyChoice((3,), "swept"),))
    rows = [
        {"tag": 1, "element": "C3D20", "elements": 400, "warnedElements": 6},
        {"tag": 2, "element": "C3D20", "elements": 200, "warnedElements": 0},
        {"tag": 3, "element": "C3D20", "elements": 100, "warnedElements": 9},
        {"tag": 4, "element": "C3D10", "elements": 900, "warnedElements": 4},
    ]
    # Body 3's own swept method keeps its hexahedra; body 4 has none.
    assert sweeping.warned_sweeps(methods, rows) == [1]
    tets = [{"tag": 1, "element": "C3D10", "elements": 3000, "warnedElements": 0}]
    kept = sweeping.cleaner(rows, tets, [1])
    assert kept == {1: sweeping.reason("warned_sweep", warned=6, elements=400)}
    assert "6 of its 400 hexahedra were warned" in kept[1]["text"]
    # Tetrahedra with an element warned too: the hexahedra stay.
    assert sweeping.cleaner(rows, [{**tets[0], "warnedElements": 1}], [1]) == {}
    # The switch is the maintainer's: hexahedra are kept until he says otherwise (ADR-309).
    assert sweeping.AUTOMATIC_KEEPS == "hexahedra"


def test_the_cleaner_choice_meshes_again_and_keeps_tetrahedra_only_where_they_are_clean(
    blocks: tuple[Path, Topology], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    step, topology = blocks
    swept = mesh(blocks, tmp_path / "swept", Methods(automatic=True)).result
    tets = mesh(blocks, tmp_path / "tets", Methods()).result
    # Body 1 swept has 3 warned, its tetrahedra none; body 2 swept has 2, its tetrahedra 5.
    warned = {("C3D20", 1): 3, ("C3D20", 2): 2, ("C3D10", 1): 0, ("C3D10", 2): 5}
    calls: list[tuple[int, ...]] = []

    def made(
        model: Path, reference: Topology, job_dir: Path, out_dir: Path, job: Any, *rest: Any
    ) -> Any:
        asked = job["methods"].asked((1, 2))
        on_tets = tuple(t for t in (1, 2) if asked[t] == "tetrahedra")
        calls.append(on_tets)
        out_dir.mkdir(parents=True, exist_ok=True)
        for name in ("mesh.bin", "display.bin", "quality.bin"):
            (out_dir / name).write_text(repr(on_tets))
        bodies = []
        for t in (1, 2):
            row = next(b for b in (tets if t in on_tets else swept).quality.bodies if b.tag == t)
            chosen = True if t in on_tets else None
            bodies.append(
                row.model_copy(
                    update={"warned_elements": warned[(row.element, t)], "chosen": chosen}
                )
            )
        return swept.model_copy(
            update={"quality": swept.quality.model_copy(update={"bodies": bodies})}
        )

    monkeypatch.setattr(meshing, "_made", made)
    out = tmp_path / "out"

    def run() -> Any:
        calls.clear()
        return meshing.mesh_preparation(
            step,
            topology,
            out,
            scaling=topology.scaling,
            size=10 * MM,
            unit="mm",
            order=2,
            methods=Methods(automatic=True),
        )

    # As built: the sweep is kept, warned, and the job is meshed once.
    assert rows_of(run())[1].element == "C3D20" and calls == [()]
    monkeypatch.setattr(sweeping, "AUTOMATIC_KEEPS", "cleaner")
    rows = rows_of(made_out := run())
    # Once as asked, once with both warned sweeps on tetrahedra, once with body 1 alone, whose
    # tetrahedra are clean; body 2's are worse, so it keeps its hexahedra.
    assert calls == [(), (1, 2), (1,)]
    assert rows[1].element == "C3D10" and rows[1].chosen is None
    assert rows[1].reason is not None and rows[1].reason.code == "warned_sweep"
    assert rows[2].element == "C3D20" and rows[2].reason is None
    assert made_out.mesh_path.read_text() == "(1,)"
    assert not (tmp_path / "out" / "engine-tetrahedra").exists()


def test_the_same_sweep_gives_the_same_mesh(
    blocks: tuple[Path, Topology], tmp_path: Path, cold_children: None
) -> None:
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


# ---- stacked and revolved sweeps (M20.8b, ADR-289) ---------------------------------------------


def test_picked_ends_turn_a_sweep_round_or_say_why_not() -> None:
    # A one-to-one or stacked body's ends, or a part turn's: the picked face on either side.
    assert sweeping.picked_ends((None, None), [1], [2, 3]) == (False, None)
    assert sweeping.picked_ends((1, None), [1], [2, 3]) == (False, None)
    assert sweeping.picked_ends((3, None), [1], [2, 3]) == (True, None)
    assert sweeping.picked_ends((None, 1), [1], [2, 3]) == (True, None)
    turn, why = sweeping.picked_ends((7, None), [1], [2, 3])
    assert not turn and why is not None and why["code"] == "source_not_end"
    assert "face 7" in why["text"] and "faces 1, 2 and 3" in why["text"]
    # A full turn has no end faces to pick.
    turn, why = sweeping.picked_ends((None, 4), [], [])
    assert why is not None and why["code"] == "no_ends" and "target (face 4)" in why["text"]


class _Edge:
    def __init__(self, a: tuple[float, float], b: tuple[float, float]) -> None:
        self.a, self.b = np.asarray(a, dtype=float), np.asarray(b, dtype=float)

    def fractions(self, t: np.ndarray) -> np.ndarray:
        return self.a + np.asarray(t)[:, None] * (self.b - self.a)


def _section() -> SimpleNamespace:
    """A plane section of two faces: face 1 a 10 x 2 strip, face 2 a 10 x 10 square beside it,
    the two sharing the edge from (10, 0) to (10, 2)."""
    corners = {
        1: [(0, 0), (10, 0), (10, 2), (0, 2)],
        2: [(10, 0), (20, 0), (20, 10), (10, 10), (10, 2)],
    }
    edges: dict[int, _Edge] = {}
    face_edges: dict[int, list[int]] = {1: [], 2: []}
    found: dict[frozenset[tuple[int, int]], int] = {}
    for face, points in corners.items():
        for i, a in enumerate(points):
            b = points[(i + 1) % len(points)]
            key = frozenset((a, b))
            if key not in found:
                found[key] = len(edges) + 1
                edges[found[key]] = _Edge(a, b)
            face_edges[face].append(found[key])
    edge_faces = {e: [f for f in (1, 2) if e in face_edges[f]] for e in edges}
    return SimpleNamespace(
        faces=[1, 2],
        edges=edges,
        face_edges=face_edges,
        edge_faces=edge_faces,
        loops=lambda f: [f],
        loop_points=lambda f: corners[f],
    )


def test_a_section_s_widths_are_read_between_each_pair_of_levels() -> None:
    # Between the first two levels only the strip is solid, then only the square, then both: a
    # face's width is the least of the solid regions it belongs to, so the strip keeps its 2 mm
    # though it later joins the square.
    solid = np.array([[True, False, True], [False, True, True]])
    widths = sweeping.section_widths(_section(), solid)
    assert widths[1] == pytest.approx(2, rel=0.05)
    assert widths[2] == pytest.approx(10, rel=0.05)
    # Neither face solid anywhere: no width.
    assert sweeping.section_widths(_section(), np.zeros((2, 1), dtype=bool)) == {}


def _imported(step: Path, root: Path) -> tuple[Path, Topology]:
    importing.import_geometry(step, root / "import", None)
    return step, Topology.model_validate_json((root / "import" / "topology.json").read_bytes())


def test_a_stacked_body_is_swept_with_hexahedra_the_same_each_time(
    tmp_path: Path, cold_children: None
) -> None:
    shaft = _imported(CORPUS / "H" / "H01_stepped_shaft.step", tmp_path)
    assert shaft[1].bodies[0].sweep is not None
    assert shaft[1].bodies[0].sweep.class_ == "stacked"
    made = [mesh(shaft, tmp_path / f"run-{k}", Methods(automatic=True), size=8) for k in (1, 2)]
    (body,) = rows_of(made[0]).values()
    assert body.element == "C3D20" and body.reason is None and body.sweep is not None
    assert body.sweep.kind == "stacked" and body.sweep.turn is None
    assert body.sweep.layers >= 2 and body.sweep.source_faces and body.sweep.target_faces
    assert abs(body.sweep.volume_error) <= 1e-4  # far inside the limit
    assert read_volume_mesh(made[0].mesh_path).element_type(1) is C3D20
    assert made[0].result.quality.gate.verdict == "pass"
    assert made[0].mesh_path.read_bytes() == made[1].mesh_path.read_bytes()
    assert made[0].result == made[1].result
    # The job's result names the kind and no turn: the schema gives a sweep's record no nulls.
    reported = mesh_result_json(made[0].result)["quality"]["bodies"][0]["sweep"]
    assert reported["kind"] == "stacked" and "turn" not in reported
    assert None not in reported.values()


def test_a_revolved_body_is_swept_a_full_turn_and_has_no_ends_to_pick(tmp_path: Path) -> None:
    tube = _imported(chamfered_tube(tmp_path / "tube.step"), tmp_path)
    assert tube[1].bodies[0].sweep is not None
    assert tube[1].bodies[0].sweep.class_ == "revolve"
    auto = mesh(tube, tmp_path / "auto", Methods(automatic=True), size=6).result
    (body,) = auto.quality.bodies
    assert body.element == "C3D20" and body.sweep is not None
    assert (body.sweep.kind, body.sweep.turn) == ("revolve", 360.0)
    assert (body.sweep.source_faces, body.sweep.target_faces) == ([], [])
    assert abs(body.sweep.volume_error) <= 1e-4  # far inside the limit
    reported = mesh_result_json(auto)["quality"]["bodies"][0]["sweep"]
    assert (reported["kind"], reported["turn"]) == ("revolve", 360.0)
    picked = Methods(bodies=(BodyChoice((1,), "swept", source=1),))
    (refused,) = rows_of(mesh(tube, tmp_path / "picked", picked, size=6)).values()
    assert refused.element == "C3D10" and refused.reason is not None
    assert refused.reason.code == "no_ends" and "face 1" in refused.reason.text


def test_a_swept_body_is_held_to_the_volume_every_mesh_is_held_to() -> None:
    # One limit for a swept body before it is kept and for every finished mesh (M20.52,
    # ADR-297): a coarse pin's sweep a few hundredths of a percent off is kept; one past the limit
    # keeps tetrahedra, before the finished mesh's check would refuse the whole mesh for it.
    assert sweeping.VOLUME_TOLERANCE == volumes.VOLUME_LIMIT == 0.005
    assert sweeping.volume_off(None) is None
    assert sweeping.volume_off(-1.6e-4) is None
    assert sweeping.volume_off(0.0049) is None
    assert sweeping.volume_off(-0.0049) is None
    assert sweeping.volume_off(0.0051) == {
        "code": "volume",
        "text": "The swept mesh's volume differs from the body's by 0.51 %, more than the 0.5 % "
        "any mesh may.",
    }
    # A sweep wrong in kind is far past it: a body inside out (its volume the negative of the
    # CAD body's), one level of a stack of three missing, a body counted twice.
    for error in (-2.0, -1 / 3, 1.0):
        off = sweeping.volume_off(error)
        assert off is not None and off["code"] == "volume"


def _block(n: int) -> tuple[np.ndarray, np.ndarray]:
    """An n x n x n block of 8-node hexahedra in Gmsh's node order, and the quadrilaterals on its
    six sides."""
    at = np.arange((n + 1) ** 3).reshape(n + 1, n + 1, n + 1)  # [z, y, x]
    hexes = []
    for k in range(n):
        for j in range(n):
            for i in range(n):
                bottom = [at[k, j, i], at[k, j, i + 1], at[k, j + 1, i + 1], at[k, j + 1, i]]
                top = [
                    at[k + 1, j, i],
                    at[k + 1, j, i + 1],
                    at[k + 1, j + 1, i + 1],
                    at[k + 1, j + 1, i],
                ]
                hexes.append(bottom + top)
    faces = np.asarray(hexes)[:, np.asarray(sweeping.HEX_FACES)].reshape(-1, 4)
    key = [tuple(sorted(f)) for f in faces.tolist()]
    once = [f for f, k in zip(faces.tolist(), key, strict=True) if key.count(k) == 1]
    return np.asarray(hexes), np.asarray(once)


def test_a_swept_mesh_must_be_closed_whatever_its_volume() -> None:
    # A hexahedron missing inside a body leaves its mesh open where no other check looks: every
    # node is on its face, every face is covered, no element is inverted, and the volume is short
    # by one element, under the volume line on any body of more than 200 of them (M20.52's second
    # reading). A layer or a column missing, or two hexahedra on one face, are open too.
    hexes, quads = _block(3)
    assert len(hexes) == 27 and len(quads) == 54
    assert sweeping.open_faces(hexes, quads) == 0
    assert sweeping.open_faces(hexes[np.arange(27) != 13], quads) == 6  # the middle one
    # the bottom layer: its 9 quads below and 12 on the sides, and the 9 faces open above it
    assert sweeping.open_faces(hexes[9:], quads) == 9 + 12 + 9
    assert sweeping.open_faces(np.concatenate([hexes, hexes[:1]]), quads) > 0
    assert sweeping.open_faces(hexes, quads[1:]) == 1
    assert sweeping.open_faces(hexes[:0], quads) == 54


@pytest.mark.parametrize(
    "model",
    [lambda path: pin(path, 2, 60), lambda path: torus(path, 50, 6)],
    ids=["pin", "torus"],
)
def test_a_small_round_body_is_swept_though_its_round_faces_are_coarse(
    model: Any, tmp_path: Path
) -> None:
    # A pin 4 mm across and a torus whose section is 12 mm across, at a new simulation's sizes:
    # a quadratic sweep with a few quads round its round faces misses their volume by about 0.016
    # percent, for which the limit of 1e-4 gave them tetrahedra that missed it by 0.047 and 0.020
    # percent (M20.52, ADR-297). They are swept, and the finished mesh measures the same.
    step, topology = _imported(model(tmp_path / "model.step"), tmp_path)
    output = meshing.mesh_preparation(
        step,
        topology,
        tmp_path / "out",
        scaling=topology.scaling,
        size=None,
        unit="mm",
        order=2,
        sizing=Sizing(),
        methods=Methods(automatic=True),
    )
    (body,) = rows_of(output).values()
    assert body.element == "C3D20" and body.reason is None and body.sweep is not None
    assert 1e-4 < abs(body.sweep.volume_error) < 1e-3
    assert body.volume_error == pytest.approx(body.sweep.volume_error, rel=1e-6)
    assert output.result.quality.gate.verdict == "pass"


def test_the_tetrahedra_a_wall_gets_follow_the_sizing_set() -> None:
    # Without proximity capture the mesh size; with it, the wall's width over the cells asked
    # across a gap, never below the floor (ADR-289).
    assert sweeping.tetrahedra_size(10.0, 1.5, None, 0.1) == 10.0
    assert sweeping.tetrahedra_size(10.0, 1.5, 1, 0.1) == 1.5
    assert sweeping.tetrahedra_size(10.0, 1.5, 3, 0.1) == 0.5
    assert sweeping.tetrahedra_size(10.0, 1.5, 3, 0.8) == 0.8
    assert sweeping.tetrahedra_size(1.0, 1.5, 1, 0.1) == 1.0
    assert sweeping.tetrahedra_size(10.0, 0.0, 1, 0.1) == 10.0


def test_a_thin_walled_stack_keeps_tetrahedra_where_they_are_far_fewer(tmp_path: Path) -> None:
    # A cup with 1.5 mm walls at a 10 mm size. With the size alone, two hexahedra across its
    # walls would take tens of times the tetrahedra the job makes, so it keeps tetrahedra and
    # says so; where the sizing set refines the tetrahedra across thin walls too, a sweep costs
    # about the same and the cup is swept (ADR-289).
    cup_model = _imported(cup(tmp_path / "cup.step"), tmp_path)
    output = mesh(cup_model, tmp_path / "out", Methods(automatic=True))
    (body,) = rows_of(output).values()
    assert body.element == "C3D10" and body.sweep is None and body.reason is not None
    assert body.reason.code == "thin_section"
    assert body.reason.text.startswith("Parts of it are thinner than 2 elements")
    assert "4 or more times the tetrahedra estimated" in body.reason.text
    assert body.elements < 2_000
    step, topology = cup_model
    refined = meshing.mesh_preparation(
        step,
        topology,
        tmp_path / "refined",
        scaling=topology.scaling,
        size=10 * MM,
        unit="mm",
        order=2,
        sizing=Sizing(),
        methods=Methods(automatic=True),
    )
    (body,) = rows_of(refined).values()
    assert body.element == "C3D20" and body.reason is None and body.sweep is not None
    assert body.sweep.kind == "stacked"


def test_a_thin_floor_across_the_axis_counts_as_a_thin_wall(tmp_path: Path) -> None:
    # A pocket leaving a 0.5 mm floor in a plate with 10 mm rims, at a 10 mm size with the default
    # sizing set: the job's tetrahedra would be refined across the floor (hundreds of thousands of
    # them), so the sweep's 4,352 hexahedra are far fewer, and the plate is swept (second read).
    step, topology = _imported(thin_floor_pocket(tmp_path / "pocket.step"), tmp_path)
    output = meshing.mesh_preparation(
        step,
        topology,
        tmp_path / "out",
        scaling=topology.scaling,
        size=10 * MM,
        unit="mm",
        order=2,
        sizing=Sizing(),
        methods=Methods(automatic=True),
    )
    (body,) = rows_of(output).values()
    assert body.element == "C3D20" and body.reason is None and body.sweep is not None
    assert body.sweep.kind == "stacked"


def test_the_quads_across_a_held_width_are_counted() -> None:
    # A 10 mm strip in two faces: face 1 of 2 x 2 mm squares, face 2 of 1 x 4 mm quads, 1 mm
    # across its width.
    xyz, quads, faces = [], [], []
    strips = {1: (2.0, 2.0, 5, 3, 0.0), 2: (1.0, 4.0, 10, 2, 20.0)}
    for face, (du, dv, nu, nv, u0) in strips.items():
        first = len(xyz)
        for j in range(nv + 1):
            for i in range(nu + 1):
                xyz.append((u0 + i * du, j * dv, 0.0))
        for j in range(nv):
            for i in range(nu):
                a = first + j * (nu + 1) + i
                quads.append((a, a + 1, a + nu + 2, a + nu + 1))
                faces.append(face)
    xyz_, quads_, faces_ = np.array(xyz), np.array(quads), np.array(faces)
    assert sweeping.elements_across(xyz_, quads_, faces_, {1: 10.0}) == pytest.approx(5)
    assert sweeping.elements_across(xyz_, quads_, faces_, {2: 10.0}) == pytest.approx(10)
    assert sweeping.elements_across(xyz_, quads_, faces_, {1: 10.0, 2: 3.0}) == pytest.approx(3)
    assert sweeping.elements_across(xyz_, quads_, faces_, {3: 10.0}) is None
    assert sweeping.elements_across(xyz_, quads_, faces_, {}) is None


def test_a_section_with_fewer_quads_across_than_asked_is_swept_and_says_so(tmp_path: Path) -> None:
    # A 2 mm rib turned 30 degrees: no rule-built quad mesher takes its section, and Gmsh's take
    # the mesh size alone, so asked for 3 elements across at 10 mm it gets 2. It is swept still,
    # as a one-to-one body with a thin flange is, and its record says so (second read); asked for
    # the default 2, it has them.
    rib = _imported(slanted_rib(tmp_path / "rib.step"), tmp_path)
    three = mesh(rib, tmp_path / "three", Methods(automatic=True, through_thickness=3))
    (body,) = rows_of(three).values()
    assert body.element == "C3D20" and body.reason is None and body.sweep is not None
    assert body.sweep.kind == "stacked"
    assert body.sweep.across is not None
    assert (body.sweep.across.asked, body.sweep.across.got) == (3, 2)
    reported = mesh_result_json(three.result)["quality"]["bodies"][0]["sweep"]
    assert reported["across"] == {"asked": 3, "got": 2}
    (body,) = rows_of(mesh(rib, tmp_path / "two", Methods(automatic=True))).values()
    assert body.element == "C3D20" and body.sweep is not None and body.sweep.across is None
    assert body.sweep.kind == "stacked"


@pytest.mark.parametrize("part", ["H03_l_bracket_holes_both_legs", "H04_t_bracket"])
def test_the_elements_beside_the_holes_of_a_bracket_in_blocks_are_not_thin(
    part: str, tmp_path: Path
) -> None:
    # Corpus H03 and H04 at a new simulation's defaults: the holes' cells take the lattice's
    # lines, and with the engine's single ring their elements were ten times as deep as long round
    # the hole (aspect ratio 10.2, warned on 4 and 8 hexahedra) where tetrahedra came out clean.
    step, topology = _imported(CORPUS / "H" / f"{part}.step", tmp_path)
    made = meshing.mesh_preparation(
        step,
        topology,
        tmp_path / "mesh",
        scaling=topology.scaling,
        size=None,
        sizing=Sizing(),
        unit="mm",
        order=2,
        methods=Methods(automatic=True),
    )
    (body,) = rows_of(made).values()
    assert body.element == "C3D20" and body.sweep is not None and body.sweep.kind == "blocks"
    quality = made.result.quality
    assert quality.gate.verdict == "pass", [r for r in quality.gate.rules if r.count]
    assert body.warned_elements == 0


@pytest.fixture(scope="module")
def bracket(tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, Topology]:
    root = tmp_path_factory.mktemp("sweep-bracket")
    return _imported(bracket_with_holes(root / "bracket.step"), root)


def test_a_body_with_no_sweep_direction_is_meshed_in_blocks_the_same_each_time(
    bracket: tuple[Path, Topology], tmp_path: Path, cold_children: None
) -> None:
    # An L bracket with a hole through each leg, across the extrusion: no direction sweeps it
    # whole, one cut at its inner corner leaves two blocks that each sweep (M20.8c, ADR-309).
    (entry,) = bracket[1].bodies
    assert entry.sweep is not None and entry.sweep.class_ == "blocks"
    made = [mesh(bracket, tmp_path / f"run-{k}", Methods(automatic=True)) for k in (1, 2)]
    (body,) = rows_of(made[0]).values()
    assert body.element == "C3D20" and body.reason is None and body.sweep is not None
    sweep = body.sweep
    assert sweep.kind == "blocks" and sweep.blocks is not None
    assert (sweep.blocks.count, sweep.blocks.cuts) == (2, 1)
    assert (sweep.source_faces, sweep.target_faces) == ([], [])
    # Each leg is 10 mm thick and swept through it at a 10 mm size: two layers all the same.
    assert [b.layers for b in sweep.blocks.each] == [2, 2]
    assert sweep.layers == 2
    assert sweep.source_quads == sum(b.source_quads for b in sweep.blocks.each)
    assert sorted(tuple(abs(x) for x in b.axis) for b in sweep.blocks.each) == [
        (0.0, 1.0, 0.0),
        (1.0, 0.0, 0.0),
    ]
    assert abs(sweep.volume_error) <= 1e-4  # plane faces and round holes, far inside the limit
    volume = read_volume_mesh(made[0].mesh_path)
    assert volume.element_type(1) is C3D20
    # One conformal mesh: every hexahedron face is used twice, or once on a face of the body.
    hexes = np.asarray(volume.elements, dtype=np.int64).reshape(-1, 20)
    local = np.asarray(C3D20.faces)
    keys, counts = np.unique(
        np.sort(hexes[:, local].reshape(-1, 4), axis=1), axis=0, return_counts=True
    )
    on_cad = {
        tuple(sorted(int(n) for n in hexes[e, local[f]]))
        for entries in volume.faces.values()
        for e, f in entries
    }
    assert counts.max() == 2
    assert {tuple(int(n) for n in k) for k in keys[counts == 1]} == on_cad
    assert made[0].result.quality.gate.verdict == "pass"
    assert made[0].mesh_path.read_bytes() == made[1].mesh_path.read_bytes()
    assert made[0].result == made[1].result
    reported = mesh_result_json(made[0].result)["quality"]["bodies"][0]["sweep"]
    assert reported["kind"] == "blocks" and reported["blocks"]["count"] == 2
    assert None not in reported.values()


def test_blocks_off_keeps_the_body_on_tetrahedra_and_says_why(
    bracket: tuple[Path, Topology], tmp_path: Path
) -> None:
    off = mesh(bracket, tmp_path / "off", Methods(automatic=True, blocks=False))
    (body,) = rows_of(off).values()
    assert body.element == "C3D10" and body.reason is not None
    assert body.reason.code == "blocks_off" and "Blocks is off" in body.reason.text


def test_a_body_meshed_in_blocks_has_no_end_face_to_pick(
    bracket: tuple[Path, Topology], tmp_path: Path
) -> None:
    picked = Methods(bodies=(BodyChoice((1,), "swept", source=3),))
    (body,) = rows_of(mesh(bracket, tmp_path / "picked", picked)).values()
    assert body.element == "C3D10" and body.reason is not None
    assert body.reason.code == "blocks_ends" and "face 3" in body.reason.text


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
    assert controls(method="automatic", blocks=False) == Methods(automatic=True, blocks=False)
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
