# SPDX-License-Identifier: AGPL-3.0-or-later
"""Fast tests of the verification harness: its file readers, face naming, setup and checks.

No API, worker or solver: those run in `make verify`.
"""

import copy
import json
import math
import re
import shutil
import struct
from pathlib import Path
from typing import Any

import pytest
from clearfea_worker.units import to_si

from harness.binfiles import Patch, Surface, read_fields, read_mesh_positions, read_surface
from harness.cases import (
    Box,
    Case,
    CaseError,
    Check,
    Components,
    MissingQuantity,
    _value,
    applied_heat,
    applied_load,
    balance,
    build_spec,
    distance_integral,
    evaluate,
    evaluate_inside,
    first_setup,
    frequency_error,
    heat_flow,
    load_case,
    name_edges,
    name_faces,
    reaction,
    split_step,
    unexpected_warnings,
    volume_and_moment,
)

ROOT = Path(__file__).resolve().parents[3]
FIXTURES = ROOT / "packages" / "spec" / "fixtures"
CASES = ROOT / "verification" / "cases"
ACCEPTANCE = ROOT / "verification" / "acceptance"


def surface():  # type: ignore[no-untyped-def]
    # Face 7: the 0.1 x 0.05 m rectangle at z = 0, facing +z; face 3: a triangle at z = 0.02.
    return read_surface((FIXTURES / "display-two-faces.bin").read_bytes())


# --- File readers, against the fixtures the worker's writers and the web readers share ---


def test_reads_the_shared_display_fixture() -> None:
    s = surface()
    assert [(p.tag, p.vertex_count, len(p.triangles)) for p in s.patches] == [(3, 3, 1), (7, 4, 2)]
    assert s.positions[5] == pytest.approx((0.1, 0.05, 0.0))
    assert s.patches[1].triangles == [(3, 4, 5), (3, 5, 6)]


def test_reads_the_shared_fields_fixture() -> None:
    fields = read_fields((FIXTURES / "result-fields-three-vertices.bin").read_bytes(), 3)
    assert fields["displacement"][1] == pytest.approx((1e-3, -2e-3, 0.5e-3))
    assert [v[0] for v in fields["vonMises"]] == pytest.approx([1.5e6, 2.5e8, 0.0])


def test_refuses_fields_for_another_surface() -> None:
    with pytest.raises(ValueError, match="3 vertices but surface.bin has 7"):
        read_fields((FIXTURES / "result-fields-three-vertices.bin").read_bytes(), 7)


# --- Cases ---


def small_case(**changes) -> Case:  # type: ignore[no-untyped-def]
    values = {
        "id": "V-00",
        "title": "Test",
        "folder": Path("."),
        "unit": "mm",
        "faces": {
            "plate": Box((0, 0, 0), (0.1, 0.05, 0)),
            "corner": Box((0, 0, 0.02), (0.1, 0.05, 0.02)),
        },
        "mesh": {"coarse": {"value": 5, "unit": "mm"}, "full": {"value": 2, "unit": "mm"}},
        "checks": [],
        "allowed_warnings": [],
        "spec": {
            "supports": [{"id": "fixed-1", "faces": ["plate"]}],
            "loads": [
                {
                    "id": "pressure-1",
                    "type": "pressure",
                    "faces": ["corner"],
                    "magnitude": {"value": 2, "unit": "bar"},
                }
            ],
            "mesh": {"size": {"value": 1, "unit": "mm"}},
        },
    }
    values.update(changes)
    return Case(**values)


TOPOLOGY = {
    "faces": [
        {"tag": 7, "bbox": [-1e-7, -1e-7, -1e-7, 0.1000001, 0.0500001, 1e-7]},
        {"tag": 3, "bbox": [-1e-7, -1e-7, 0.0199999, 0.1000001, 0.0500001, 0.0200001]},
    ]
}


def test_names_faces_by_their_bounding_box() -> None:
    assert name_faces(small_case(), TOPOLOGY) == {"plate": 7, "corner": 3}


def test_refuses_a_face_box_that_matches_no_face() -> None:
    case = small_case(faces={"plate": Box((0, 0, 0), (0.1, 0.06, 0))})
    with pytest.raises(CaseError, match="exactly one face"):
        name_faces(case, TOPOLOGY)


def test_names_a_supports_edges_by_their_bounding_box() -> None:
    """Supports on edges (ADR-105): case.yaml names edges by box as it names faces."""
    topology = TOPOLOGY | {
        "edges": [
            {"tag": 4, "bbox": [-1e-7, -1e-7, -1e-7, 0.1000001, 1e-7, 1e-7]},
            {"tag": 5, "bbox": [-1e-7, -1e-7, -1e-7, 1e-7, 0.0500001, 1e-7]},
        ]
    }
    spec = copy.deepcopy(small_case().spec)
    spec["supports"][0] |= {"faces": [], "edges": ["front"]}
    case = small_case(spec=spec, edges={"front": Box((0, 0, 0), (0.1, 0, 0))})
    tags = name_edges(case, topology)
    assert tags == {"front": 4}
    built = build_spec(case, name_faces(case, topology), "g", "full", tags)
    assert (built["supports"][0]["faces"], built["supports"][0]["edges"]) == ([], [4])
    with pytest.raises(CaseError, match="unknown edges"):
        build_spec(case, name_faces(case, topology), "g", "full", {})
    with pytest.raises(CaseError, match="exactly one edge"):
        name_edges(case, TOPOLOGY)


def test_builds_the_spec_with_tags_geometry_and_the_tier_mesh_size() -> None:
    case = small_case()
    spec = build_spec(case, {"plate": 7, "corner": 3}, "g-1", "full")
    assert spec["geometryId"] == "g-1"
    assert spec["supports"][0]["faces"] == [7]
    assert spec["loads"][0]["faces"] == [3]
    assert spec["mesh"] == {"size": {"value": 2, "unit": "mm"}}
    assert case.spec["supports"][0]["faces"] == ["plate"]  # the case itself is unchanged


def test_builds_local_mesh_sizes_with_face_tags_and_tier_sizes() -> None:
    spec = small_case().spec | {
        "mesh": {
            "size": {"value": 1, "unit": "mm"},
            "order": 1,
            "local": [
                {"id": "fine", "name": "Fine", "scope": "faces", "tags": ["corner"], "size": None},
                {
                    "id": "body",
                    "name": "Body",
                    "scope": "bodies",
                    "tags": [1],
                    "size": {"value": 3, "unit": "mm"},
                },
            ],
        }
    }
    mesh = small_case().mesh | {
        "local": {
            "fine": {"coarse": {"value": 1, "unit": "mm"}, "full": {"value": 0.5, "unit": "mm"}}
        }
    }
    built = build_spec(small_case(spec=spec, mesh=mesh), {"plate": 7, "corner": 3}, "g", "full")
    assert built["mesh"] == {
        "size": {"value": 2, "unit": "mm"},
        "order": 1,
        "local": [
            {
                "id": "fine",
                "name": "Fine",
                "scope": "faces",
                "tags": [3],
                "size": {"value": 0.5, "unit": "mm"},
            },
            {
                "id": "body",
                "name": "Body",
                "scope": "bodies",
                "tags": [1],
                "size": {"value": 3, "unit": "mm"},
            },
        ],
    }


def test_applied_load_pushes_against_the_outward_normal() -> None:
    spec = build_spec(small_case(), {"plate": 7, "corner": 3}, "g", "coarse")
    spec["loads"][0]["faces"] = [7]
    total, gross = applied_load(spec, surface())
    area = 0.1 * 0.05
    # float32 positions: 1e-7 relative.
    assert total == pytest.approx([0, 0, -2e5 * area], rel=1e-6, abs=1e-6)
    assert gross == pytest.approx(2e5 * area, rel=1e-6)


def test_evaluates_the_mean_over_a_face_inside_a_box() -> None:
    s = surface()
    n = len(s.positions)
    fields = {
        "displacement": [(0.001 * v, 0.0, 0.0) for v in range(n)],
        "vonMises": [(10.0 * v,) for v in range(n)],
    }
    check = Check("x", "vonMises", "plate", Box((0.05, 0, 0), (0.1, 0.05, 0)), 1.0, "Pa", {})
    # Face 7's vertices with x >= 0.05: vertices 4 and 5 of the file.
    assert evaluate(check, s, fields, {"plate": 7}) == (pytest.approx(45.0), 2)
    # Vertex 4 at (0.1, 0, 0) moves 0.004 m along x, which is radial there.
    radial = Check("r", "displacement.radial", "plate", Box((0.1, 0, 0), (0.1, 0, 0)), 1, "m", {})
    assert evaluate(radial, s, fields, {"plate": 7}) == (pytest.approx(0.004), 1)


def test_evaluates_tensor_components_and_principal_stresses_by_name() -> None:
    s = surface()
    n = len(s.positions)
    fields = {
        "displacement": [(0.0, 0.0, 0.0)] * n,
        "vonMises": [(0.0,)] * n,
        "stress": [(1.0, 2.0, 3.0, 4.0, 5.0, 6.0 * v) for v in range(n)],
        "principalStress": [(30.0, 20.0, 10.0 * v) for v in range(n)],
        "strain": [(0.1, 0.2, 0.3, 0.4, 0.5, 0.6) for v in range(n)],
    }
    box = Box((0.05, 0, 0), (0.1, 0.05, 0))  # vertices 4 and 5 of face 7

    def mean(quantity: str) -> float:
        check = Check("c", quantity, "plate", box, 1.0, "Pa", {})
        return evaluate(check, s, fields, {"plate": 7})[0]

    assert mean("stress.xy") == pytest.approx(4.0)
    assert mean("stress.zx") == pytest.approx(27.0)
    assert mean("principal.1") == pytest.approx(30.0)
    assert mean("principal.3") == pytest.approx(45.0)
    assert mean("strain.yz") == pytest.approx(0.5)


def test_reads_components_along_a_systems_axes_and_about_its_z_axis() -> None:
    # A system turned 90 degrees about z (x along global y) with its origin at x = 1 m. At a
    # point on global x at 2 m, radial is global x and hoop global y (M16.2).
    axes = ((0.0, 1.0, 0.0), (-1.0, 0.0, 0.0), (0.0, 0.0, 1.0))
    cartesian = Components("cartesian", axes, (1.0, 0.0, 0.0))
    cylindrical = Components("cylindrical", axes, (1.0, 0.0, 0.0))
    p = (2.0, 0.0, 0.5)
    fields = {
        "stress": [(50.0, -20.0, 3.0, 7.0, 0.0, 0.0)],
        "displacement": [(1e-6, 2e-6, 3e-6)],
    }

    def value(quantity: str, frame: Components) -> float:
        return _value(quantity, p, fields, 0, None, frame)

    assert value("stress.xx", cylindrical) == pytest.approx(50.0)
    assert value("stress.yy", cylindrical) == pytest.approx(-20.0)
    assert value("stress.xy", cylindrical) == pytest.approx(7.0)
    assert value("stress.xx", cartesian) == pytest.approx(-20.0)
    assert value("stress.xy", cartesian) == pytest.approx(-7.0)
    assert value("displacement.x", cylindrical) == pytest.approx(1e-6)
    assert value("displacement.y", cartesian) == pytest.approx(-1e-6)
    assert value("displacement.z", cylindrical) == pytest.approx(3e-6)
    # Away from the axis at 45 degrees: radial is (1, 1, 0) / √2.
    q = (2.0, 1.0, 0.0)
    assert _value("displacement.x", q, fields, 0, None, cylindrical) == pytest.approx(
        3e-6 / math.sqrt(2)
    )


def test_components_need_a_system_of_the_spec_and_a_directed_quantity(tmp_path: Path) -> None:
    folder = tmp_path / "V-99"
    shutil.copytree(CASES / "V-30-tilted-thick-cylinder", folder)
    raw = (folder / "case.yaml").read_text()
    (folder / "case.yaml").write_text(
        raw.replace("system: cs-1, kind: cartesian", "system: cs-9, kind: cartesian")
    )
    with pytest.raises(CaseError, match="components need the id of a coordinate system"):
        load_case(folder)
    (folder / "case.yaml").write_text(
        raw.replace("quantity: stress.xx\n    components", "quantity: vonMises\n    components")
    )
    with pytest.raises(CaseError, match="only .* have components"):
        load_case(folder)


def test_reads_a_reaction_component_of_the_named_support() -> None:
    check = Check("r", "reaction.y", None, None, 1.0, "N", {"coarse": 0.1, "full": 0.1}, "b")
    reactions = [{"supportId": "a", "force": [1, 2, 3]}, {"supportId": "b", "force": [4, 5, 6]}]
    assert reaction(check, reactions) == 5.0


def test_reads_a_reaction_moment_component_and_refuses_a_run_without_moments() -> None:
    check = Check("m", "moment.z", None, None, 1.0, "N·m", {"coarse": 0.1, "full": 0.1}, "b")
    reactions = [{"supportId": "b", "force": [4, 5, 6], "moment": [7, 8, 9], "point": [0, 0, 0]}]
    assert reaction(check, reactions) == 9.0
    with pytest.raises(CaseError, match="no reaction moment for support b"):
        reaction(check, [{"supportId": "b", "force": [4, 5, 6]}])


def test_balance_without_a_load_is_measured_against_the_reactions() -> None:
    assert balance([0.0, 0.0, -10.0], 10.0, [[0.0, 0.0, 9.0]]) == pytest.approx((1.0, 10.0))
    miss, size = balance(
        [0.0, 0.0, 0.0], 0.0, [[3.0, 0.0, 0.0], [-3.0, 0.0, 0.0], [0.0, 0.0, 1e-3]]
    )
    assert (miss, size) == pytest.approx((1e-3, 6.001))


def test_balance_without_a_load_on_free_supports_is_measured_against_their_nodal_forces() -> None:
    # A body heated on symmetry planes: each support's total is rounding, its nodes are not.
    reactions = [[1e-3, 0.0, 0.0], [0.0, -2e-3, 0.0]]
    assert balance([0.0, 0.0, 0.0], 0.0, reactions, 5e5) == pytest.approx(
        (math.hypot(1e-3, 2e-3), 5e5)
    )
    # With a load the run's nodal scale plays no part.
    assert balance([0.0, 0.0, -10.0], 10.0, [[0.0, 0.0, 9.0]], 5e5)[1] == 10.0


def test_a_reaction_check_must_name_a_support_of_the_spec(tmp_path: Path) -> None:
    folder = tmp_path / "V-99-x"
    folder.mkdir()
    (folder / "spec.json").write_text(json.dumps({"supports": [{"id": "end"}], "loads": []}))
    raw = (
        "id: V-99\ntitle: x\ngeometry: {unit: mm}\nfaces: {}\n"
        "mesh: {coarse: {value: 1, unit: mm}, full: {value: 1, unit: mm}}\n"
        "checks:\n  - {name: r, quantity: reaction.x, support: start,"
        " reference: {value: 1, unit: kN}, tolerance: {coarse: 0.1, full: 0.1}}\n"
    )
    (folder / "case.yaml").write_text(raw)
    with pytest.raises(CaseError, match="must name a support id"):
        load_case(folder)
    (folder / "case.yaml").write_text(raw.replace("support: start", "support: end"))
    assert load_case(folder).checks[0].reference == 1000.0


def test_a_check_inside_the_body_needs_a_box_and_no_face(tmp_path: Path) -> None:
    folder = tmp_path / "V-99-x"
    folder.mkdir()
    (folder / "spec.json").write_text(json.dumps({"supports": [], "loads": []}))
    raw = (
        "id: V-99\ntitle: x\ngeometry: {unit: mm}\nfaces: {}\n"
        "mesh: {coarse: {value: 1, unit: mm}, full: {value: 1, unit: mm}}\n"
        "checks:\n  - {name: s, quantity: stress.zz, inside: true,"
        " reference: {value: 1, unit: MPa}, tolerance: {coarse: 0.1, full: 0.1}}\n"
    )
    (folder / "case.yaml").write_text(raw)
    with pytest.raises(CaseError, match="needs a box and no face"):
        load_case(folder)
    (folder / "case.yaml").write_text(
        raw.replace("inside: true,", "inside: true, box: {min: [0, 0, 0], max: [1, 1, 1]},")
    )
    check = load_case(folder).checks[0]
    assert check.inside and check.face is None and check.box is not None


def _mesh_bin(positions: list[tuple[float, float, float]]) -> bytes:
    """A mesh.bin of first-order elements over the nodes (volume-mesh.md), one element."""
    header = struct.pack("<4sIIIIIII", b"CFVM", 1, 1, len(positions), 1, 0, 0, 0)
    flat = [x for p in positions for x in p]
    return header + struct.pack(f"<{len(flat)}d", *flat) + struct.pack("<4I", 0, 1, 2, 3)


def test_evaluates_the_mean_over_the_mesh_nodes_inside_a_box() -> None:
    positions = [(0.0, 0.0, 0.0), (1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0)]
    assert read_mesh_positions(_mesh_bin(positions)) == positions
    with pytest.raises(ValueError, match="length does not match"):
        read_mesh_positions(_mesh_bin(positions)[:-4])
    fields = {
        "displacement": [(0.0, 0.0, 0.0)] * 4,
        "stress": [(0, 0, 10.0 * n, 0, 0, 0) for n in range(4)],
    }
    check = Check("s", "stress.zz", None, Box((0, 0, 0), (1, 1, 0)), 1.0, "Pa", {}, inside=True)
    # Nodes 0, 1 and 2 lie in the box z = 0.
    assert evaluate_inside(check, positions, fields) == (pytest.approx(10.0), 3)
    far = Check("s", "stress.zz", None, Box((5, 5, 5), (6, 6, 6)), 1.0, "Pa", {}, inside=True)
    with pytest.raises(CaseError, match="No mesh node"):
        evaluate_inside(far, positions, fields)


def test_a_field_the_run_did_not_keep_fails_its_check_with_a_reason() -> None:
    """A run solved by a worker older than the server's API (a deploy whose worker image comes
    later) has no field for a quantity added since: the check fails with a plain reason in its
    row, the case's other checks are still read, and nothing raises a KeyError."""
    from harness.__main__ import field_row

    s = surface()
    n = len(s.positions)
    old_run = {"displacement": [(0.0, 0.0, 0.0)] * n, "vonMises": [(10.0 * v,) for v in range(n)]}
    tolerance = {"coarse": 0.02}
    tresca = Check("Tresca", "tresca", "plate", None, 45.0, "Pa", tolerance)
    with pytest.raises(MissingQuantity, match="no tresca field, so tresca cannot be read"):
        evaluate(tresca, s, old_run, {"plate": 7})
    row = field_row(tresca, "coarse", s, old_run, {"plate": 7}, None, None)
    assert not row.ok and row.value is None
    assert row.computed.startswith("The run's result has no tresca field")
    assert row.reference == "45 Pa" and row.tolerance == "2 %"
    # A component reads its tensor's field, and inside the body the nodes' fields.
    positions = [(0.0, 0.0, 0.0), (1.0, 0.0, 0.0)]
    strain = Check(
        "e", "thermalStrain.xx", None, Box((0, 0, 0), (1, 1, 1)), 1.0, "m/m", tolerance, inside=True
    )
    with pytest.raises(MissingQuantity, match="no thermalStrain field"):
        evaluate_inside(strain, positions, {"displacement": [(0.0, 0.0, 0.0)] * 2})
    inside = field_row(
        strain, "coarse", s, old_run, {}, positions, {"displacement": [(0.0, 0.0, 0.0)] * 2}
    )
    assert not inside.ok and "no thermalStrain field" in inside.computed
    # A field the run holds is read as before.
    held = Check("x", "vonMises", "plate", Box((0.05, 0, 0), (0.1, 0.05, 0)), 45.0, "Pa", tolerance)
    row = field_row(held, "coarse", s, old_run, {"plate": 7}, None, None)
    assert row.ok and row.value == pytest.approx(45.0) and row.computed == "45 Pa (2 vertices)"


def test_reads_the_node_positions_of_every_volume_mesh_version() -> None:
    """The committed meshes of packages/spec/fixtures: the same mesh as version 2 and as
    version 3 (M20.4a, ADR-212), and a version 3 mesh with a hexahedral block."""
    old = read_mesh_positions((FIXTURES / "volume-mesh-v2.bin").read_bytes())
    assert len(old) == 656
    assert read_mesh_positions((FIXTURES / "volume-mesh-v3.bin").read_bytes()) == old
    hexa = read_mesh_positions((FIXTURES / "volume-mesh-v3-hex.bin").read_bytes())
    assert (hexa[6], hexa[-1]) == ((1.0, 1.0, 1.0), (0.5, 0.0, 1.5))
    for name in ("volume-mesh-v3.bin", "volume-mesh-v3-hex.bin"):
        with pytest.raises(ValueError, match="length does not match"):
            read_mesh_positions((FIXTURES / name).read_bytes()[:-4])
    with pytest.raises(ValueError, match="not a version 1, 2 or 3"):
        read_mesh_positions(b"CFVM" + struct.pack("<II", 4, 2) + bytes(40))


def test_reports_warnings_the_case_does_not_expect() -> None:
    log = "ok\n *WARNING in e_c3d: nonpositive jacobian\n *warning: expected one\n"
    assert unexpected_warnings(log, [re.compile("expected one")]) == [
        "*WARNING in e_c3d: nonpositive jacobian"
    ]


def box_surface(lo: tuple[float, ...], hi: tuple[float, ...]) -> Surface:
    """A closed box as twelve outward-facing triangles, one patch per face (tags 1 to 6)."""
    corners = [(x, y, z) for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for z in (lo[2], hi[2])]
    # Corner k has x from bit 2, y from bit 1, z from bit 0; each face counter-clockwise from
    # outside.
    quads = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    patches = [Patch(k + 1, 0, 8, [(a, b, c), (a, c, d)]) for k, (a, b, c, d) in enumerate(quads)]
    return Surface(corners, patches)


def body_spec(loads: list[dict]) -> dict:
    return {
        "bodies": [{"tag": 1, "material": "m"}],
        "materials": [{"id": "m", "density": {"value": 2.7, "unit": "g/cm³"}}],
        "loads": loads,
    }


def test_volume_and_moment_of_a_box() -> None:
    volume, moment = volume_and_moment(box_surface((0.1, 0, 0), (0.3, 0.1, 0.05)))
    assert volume == pytest.approx(0.2 * 0.1 * 0.05, rel=1e-12)
    assert moment == pytest.approx([volume * 0.2, volume * 0.05, volume * 0.025], rel=1e-12)


def test_applied_load_adds_forces_weight_and_spin() -> None:
    surface = box_surface((0.1, 0, 0), (0.3, 0.1, 0.05))
    volume = 0.2 * 0.1 * 0.05
    mass = 2700 * volume
    spec = body_spec(
        [
            {
                "type": "force",
                "x": {"value": 1, "unit": "kN"},
                "y": {"value": 0, "unit": "N"},
                "z": {"value": 0, "unit": "N"},
            },
            {
                "type": "gravity",
                "x": {"value": 0, "unit": "g"},
                "y": {"value": 0, "unit": "g"},
                "z": {"value": -1, "unit": "g"},
            },
            {
                "type": "centrifugal",
                "angularVelocity": {"value": 60, "unit": "rpm"},
                "axisPoint": {
                    "x": {"value": 0, "unit": "mm"},
                    "y": {"value": 50, "unit": "mm"},
                    "z": {"value": 0, "unit": "mm"},
                },
                "axisDirection": {"x": 0, "y": 0, "z": 2},
            },
        ]
    )
    total, gross = applied_load(spec, surface)
    omega2 = (2 * math.pi) ** 2
    # The centroid is 0.2 m from the axis, along x.
    assert total == pytest.approx(
        [1000 + mass * omega2 * 0.2, 0, -mass * 9.80665], rel=1e-9, abs=1e-9
    )
    assert gross == pytest.approx(1000 + mass * 9.80665 + mass * omega2 * 0.2, rel=2e-3)


def test_applied_load_takes_an_acceleration_as_gravity_the_other_way_and_skips_suppressed() -> None:
    # M21.9 (ADR-312): the frame's acceleration loads the bodies against it, a force on edges or
    # vertices adds its components, and a suppressed load adds nothing.
    surface = box_surface((0, 0, 0), (0.1, 0.1, 0.1))
    mass = 2700 * 0.001

    def xyz(x: float, y: float, z: float, unit: str) -> dict:
        return {a: {"value": v, "unit": unit} for a, v in zip("xyz", (x, y, z), strict=True)}

    spec = body_spec(
        [
            {"type": "acceleration", **xyz(2, 0, 0, "m/s²")},
            {"type": "force", "edges": [1], **xyz(0, 10, 0, "N")},
            {"type": "force", "points": [xyz(0, 0, 0, "mm")], **xyz(0, 0, 5, "N")},
            {"type": "force", "suppressed": True, "faces": [1], **xyz(1, 0, 0, "kN")},
        ]
    )
    total, _ = applied_load(spec, surface)
    assert total == pytest.approx([-2 * mass, 10, 5], rel=1e-9, abs=1e-9)


def test_a_temperature_change_applies_no_load() -> None:
    surface = box_surface((0, 0, 0), (0.1, 0.1, 0.1))
    spec = body_spec([{"type": "temperature", "change": {"value": 50, "unit": "°C"}}])
    assert applied_load(spec, surface) == ([0.0, 0.0, 0.0], 0.0)


def test_applied_load_adds_a_remote_loads_force_but_not_its_moment() -> None:
    surface = box_surface((0, 0, 0), (0.1, 0.1, 0.1))

    def xyz(x: float, y: float, z: float, unit: str) -> dict:
        return {a: {"value": v, "unit": unit} for a, v in zip("xyz", (x, y, z), strict=True)}

    spec = body_spec(
        [
            {
                "type": "remote",
                "point": xyz(1, 2, 3, "m"),
                "force": xyz(3, 0, -4, "kN"),
                "moment": xyz(100, 200, 300, "N·m"),
            }
        ]
    )
    total, gross = applied_load(spec, surface)
    assert total == pytest.approx([3000, 0, -4000], rel=1e-12)
    assert gross == pytest.approx(5000, rel=1e-12)


def test_applied_load_adds_a_hydrostatic_pressure_on_the_wet_part_only() -> None:
    # Water up to z = 0.06 m against the box's x = 0 face (0.1 wide in y, 0.1 tall in z) and
    # its bottom z = 0: rho g h^2/2 per unit width across, rho g h times the bottom upwards.
    surface = box_surface((0, 0, 0), (0.1, 0.1, 0.1))
    m = {"value": 0, "unit": "m"}
    spec = body_spec(
        [
            {
                "type": "hydrostatic",
                "faces": [1, 5],
                "fluidDensity": {"value": 1, "unit": "g/cm³"},
                "gravity": {
                    "x": {"value": 0, "unit": "g"},
                    "y": {"value": 0, "unit": "g"},
                    "z": {"value": -1, "unit": "g"},
                },
                "freeSurface": {"x": m, "y": m, "z": {"value": 6, "unit": "cm"}},
            }
        ]
    )
    total, gross = applied_load(spec, surface)
    g = 9.80665
    across, up = 1000 * g * 0.06**2 / 2 * 0.1, 1000 * g * 0.06 * 0.1 * 0.1
    assert total == pytest.approx([across, 0, up], rel=1e-12, abs=1e-12)
    assert gross == pytest.approx(across + up, rel=1e-12)


def test_applied_load_integrates_a_pressure_by_formula_over_its_faces() -> None:
    # The hydrostatic case above as a formula (M21.3, ADR-296): rho g = 9.80665 kPa per metre.
    # The bottom's pressure is linear, so the rule is exact there; the side's kink at z = 0.06
    # m cuts its two triangles and is followed down to 1/512 of their sides (7e-8 off).
    surface = box_surface((0, 0, 0), (0.1, 0.1, 0.1))
    formula = {"expression": "max(0, 9.80665 * (0.06 - z))", "lengthUnit": "m", "unit": "kPa"}
    spec = body_spec([{"type": "pressure_formula", "faces": [1, 5], "formula": formula}])
    total, gross = applied_load(spec, surface)
    g = 9.80665
    across, up = 1000 * g * 0.06**2 / 2 * 0.1, 1000 * g * 0.06 * 0.1 * 0.1
    assert total[2] == pytest.approx(up, rel=1e-12)
    assert total[0] == pytest.approx(across, rel=1e-6)
    assert total[1] == pytest.approx(0, abs=1e-12)
    assert gross == pytest.approx(across + up, rel=1e-6)


def test_a_smooth_pressure_by_formula_is_integrated_closely() -> None:
    # On the x = 0.1 m face, facing +x: exp(10 z) + y^3 kPa over y and z from 0 to 0.1 m.
    surface = box_surface((0, 0, 0), (0.1, 0.1, 0.1))
    formula = {"expression": "exp(10 * z) + y^3", "lengthUnit": "m", "unit": "kPa"}
    spec = body_spec([{"type": "pressure_formula", "faces": [2], "formula": formula}])
    total, _ = applied_load(spec, surface)
    exact = 1000 * (0.1 * (math.e - 1) / 10 + 0.1 * 0.1**4 / 4)
    assert total == pytest.approx([-exact, 0, 0], rel=1e-8, abs=1e-12)


def test_applied_load_adds_a_bearing_loads_force_in_its_axes() -> None:
    surface = box_surface((0, 0, 0), (0.1, 0.1, 0.1))
    spec = body_spec(
        [
            {
                "type": "bearing",
                "faces": [1],
                "x": {"value": 3, "unit": "kN"},
                "y": {"value": 0, "unit": "N"},
                "z": {"value": -4, "unit": "kN"},
            }
        ]
    )
    total, gross = applied_load(spec, surface)
    assert total == pytest.approx([3000, 0, -4000], rel=1e-12)
    assert gross == pytest.approx(5000, rel=1e-12)


def test_applied_load_adds_a_line_load_times_its_edges_length() -> None:
    surface = box_surface((0, 0, 0), (0.1, 0.1, 0.1))
    load = {
        "type": "line",
        "edges": [2, 5],
        "x": {"value": 0, "unit": "N/mm"},
        "y": {"value": -3, "unit": "N/mm"},
        "z": {"value": 4, "unit": "N/mm"},
    }
    total, gross = applied_load(body_spec([load]), surface, {2: 0.1, 5: 0.05, 9: 1.0})
    assert total == pytest.approx([0, -3000 * 0.15, 4000 * 0.15], rel=1e-12)
    assert gross == pytest.approx(5000 * 0.15, rel=1e-12)
    with pytest.raises(CaseError, match="edge lengths"):
        applied_load(body_spec([load]), surface)


def test_distance_integral_about_an_axis_through_a_square_section() -> None:
    # A 2 x 2 square about its own axis, height 1: (4/3)(sqrt 2 + ln(1 + sqrt 2)) for a = 1.
    # The coarse box surface only gets near it with finer triangles, so check the far case
    # exactly and the near case loosely.
    surface = box_surface((-1, -1, 0), (1, 1, 1))
    exact = 4 / 3 * (math.sqrt(2) + math.log(1 + math.sqrt(2)))
    assert distance_integral(surface, [0, 0, 0], [0, 0, 1]) == pytest.approx(exact, rel=0.1)
    far = distance_integral(surface, [100, 0, 0], [0, 0, 1])
    assert far == pytest.approx(4 * 100, rel=1e-4)


# --- The committed cases load, and their reference values follow from their formulas ---


@pytest.mark.parametrize("folder", sorted(p for p in CASES.iterdir() if p.is_dir()))
def test_every_case_folder_is_complete(folder: Path) -> None:
    for name in ("case.yaml", "spec.json", "geometry.py", "reference.md"):
        assert (folder / name).is_file(), f"{folder.name} has no {name}"
    case = load_case(folder)
    assert folder.name.startswith(case.id + "-")
    items = case.spec["supports"] + case.spec["loads"]
    faces = {f for item in items for f in item.get("faces", [])}
    assert faces <= set(case.faces)


@pytest.mark.parametrize("folder", sorted(p for p in ACCEPTANCE.iterdir() if p.is_dir()))
def test_every_acceptance_model_is_complete(folder: Path) -> None:
    # model.md takes the place of reference.md: M9.5 and M9.6 own the acceptance checks.
    for name in ("case.yaml", "spec.json", "geometry.py", "model.md"):
        assert (folder / name).is_file(), f"{folder.name} has no {name}"
    case = load_case(folder)
    assert folder.name.startswith(case.id + "-")
    items = case.spec["supports"] + case.spec["loads"]
    faces = {f for item in items for f in item.get("faces", [])}
    assert faces <= set(case.faces)


SWEPT_SHELL = ACCEPTANCE / "A-nozzle-on-shell" / "swept-shell"


def test_the_swept_shell_variant_is_case_a_split_twice() -> None:
    # M20.12: case A's model, loads and checks, on five bodies of a split preparation, the two
    # outer lengths of shell swept; the pressure covers every inside face that case A's did.
    for name in ("case.yaml", "spec.json", "geometry.py"):
        assert (SWEPT_SHELL / name).is_file(), f"the swept-shell variant has no {name}"
    a, swept = load_case(ACCEPTANCE / "A-nozzle-on-shell"), load_case(SWEPT_SHELL)
    assert swept.preparation is not None
    assert swept.preparation["bodies"] == 5 and len(swept.preparation["split"]) == 2
    assert [s["point"] for s in swept.preparation["split"]] == [[0.2, 0, 0], [-0.2, 0, 0]]
    assert swept.mesh["hexahedra"] == [3, 5]
    items = swept.spec["supports"] + swept.spec["loads"]
    assert {f for item in items for f in item.get("faces", [])} <= set(swept.faces)
    assert [(c.quantity, c.reference, c.tolerance) for c in swept.checks] == [
        (c.quantity, c.reference, c.tolerance) for c in a.checks
    ]
    assert [x["id"] for x in swept.spec["loads"]] == [x["id"] for x in a.spec["loads"]]


def test_a_split_preparation_must_give_its_steps_and_bodies(tmp_path: Path) -> None:
    folder = tmp_path / "X-split"
    shutil.copytree(SWEPT_SHELL, folder)
    text = (folder / "case.yaml").read_text()
    for broken in (
        text.replace("  bodies: 5\n", ""),
        text.replace("normal: [1, 0, 0] }\n  bodies", "normal: [0, 0, 0] }\n  bodies"),
        text.replace("point: [200, 0, 0]", "point: [200, 0]"),
    ):
        assert broken != text
        (folder / "case.yaml").write_text(broken)
        with pytest.raises(CaseError, match="split preparation"):
            load_case(folder)


def split_topology() -> dict:
    # Two bodies side by side along x, each a unit cube of two faces' boxes, in metres.
    def body(tag: int, x0: float) -> dict:
        return {
            "tag": tag,
            "faces": [2 * tag - 1, 2 * tag],
            "fingerprint": {"centre": [x0 + 0.5, 0.5, 0.5], "size": [1, 1, 1], "volume": 1},
        }

    faces = [
        {"tag": 1, "bbox": [0, 0, 0, 1, 1, 0]},
        {"tag": 2, "bbox": [0, 0, 1, 1, 1, 1]},
        {"tag": 3, "bbox": [2, 0, 0, 3, 1, 0]},
        {"tag": 4, "bbox": [2, 0, 1, 3, 1, 1]},
    ]
    return {"bodies": [body(1, 0), body(2, 2)], "faces": faces}


def test_a_split_step_names_the_body_its_point_lies_in() -> None:
    case = load_case(SWEPT_SHELL)
    assert case.preparation is not None
    case.preparation["split"] = [
        {"inside": [2.5, 0.5, 0.5], "point": [2.4, 0, 0], "normal": [1, 0, 0]}
    ]
    step = split_step(case, 0, split_topology())
    assert step == {
        "id": "split-1",
        "kind": "split",
        "body": {
            "tag": 2,
            "fingerprint": {"centre": [2.5, 0.5, 0.5], "size": [1, 1, 1], "type": "solid"},
        },
        "point": [2.4, 0, 0],
        "normal": [1, 0, 0],
        "keep": "both",
    }
    for outside in ([1.5, 0.5, 0.5], [0.5, 0.5, 2]):
        case.preparation["split"][0]["inside"] = outside
        with pytest.raises(CaseError, match="inside one body"):
            split_step(case, 0, split_topology())


def test_the_first_setup_of_a_split_case_holds_nothing_yet() -> None:
    # The import's bodies, each of the case's material, at the tier's size; the supports and
    # loads come once the split preparation's faces are named.
    case = load_case(SWEPT_SHELL)
    spec = first_setup(case, split_topology(), "g-1", "coarse")
    assert spec["geometryId"] == "g-1"
    assert spec["bodies"] == [{"tag": 1, "material": "steel"}, {"tag": 2, "material": "steel"}]
    assert spec["supports"] == [] and spec["loads"] == []
    assert spec["mesh"] == {"size": {"value": 30, "unit": "mm"}}
    assert case.spec["loads"], "the case's own setup is left as it was"


def by_name(case: Case) -> dict[str, Check]:
    return {c.name: c for c in case.checks}


def test_v01_references_are_lame_with_open_ends() -> None:
    case = load_case(CASES / "V-01-thick-cylinder")
    spec = case.spec
    assert spec["loads"][0]["magnitude"] == {"value": 100, "unit": "bar"}
    p, ri, ro, e, nu = 10e6, 0.04, 0.06, 200e9, spec["materials"][0]["poissonsRatio"]
    a = p * ri**2 / (ro**2 - ri**2)
    b = a * ro**2
    checks = by_name(case)
    for r, face in ((ri, "bore"), (ro, "outside")):
        sr, st = a - b / r**2, a + b / r**2  # sigma_z = 0 with an open end
        mises = math.sqrt(0.5 * ((sr - st) ** 2 + st**2 + sr**2))
        u = r * (st - nu * sr) / e
        [stress] = [c for c in checks.values() if c.face == face and c.quantity == "vonMises"]
        [radial] = [
            c for c in checks.values() if c.face == face and c.quantity == "displacement.radial"
        ]
        assert stress.reference == pytest.approx(mises, rel=1e-5)
        assert radial.reference == pytest.approx(u, rel=1e-5)
        [first] = [c for c in checks.values() if c.face == face and c.quantity == "principal.1"]
        assert first.reference == pytest.approx(st, rel=1e-12)
        if face == "bore":
            # At 45 degrees: tau_xy = (sr - st) sin cos, and the tensor strain tau / 2G.
            shear = (sr - st) / 2
            assert checks["Shear stress τxy at 45 degrees on the bore"].reference == pytest.approx(
                shear, rel=1e-12
            )
            strain = checks["Shear strain εxy at 45 degrees on the bore (tensor, γxy / 2)"]
            assert strain.reference == pytest.approx(shear * (1 + nu) / e, rel=1e-12)


def test_v02_references_are_timoshenko_beam_values() -> None:
    case = load_case(CASES / "V-02-cantilever")
    inch, psi = 0.0254, 6894.757293168362
    e, nu = 29000e3 * psi, case.spec["materials"][0]["poissonsRatio"]
    length, a, side = 10 * inch, 1 * inch, 1 * inch
    lbf = 4.4482216152605
    force = case.spec["loads"][0]
    assert force["type"] == "force" and force["y"] == {"value": -500, "unit": "lbf"}
    load = 500 * lbf  # spread over the last inch of the top: a line load w = P / a
    w = load / a
    i = side**4 / 12
    b = length - a
    bending = w / (24 * e * i) * (3 * length**4 - 4 * b**3 * length + b**4)
    shear = load * (length - a / 2) / (5 / 6 * e / (2 * (1 + nu)) * side**2)
    stress = load * (length / 2 - a / 2) * (side / 2) / i
    checks = by_name(case)
    assert checks["Tip deflection (mean over the free end)"].reference == pytest.approx(
        -(bending + shear), rel=1e-5
    )
    for name in ("Bending stress on top at mid-length", "Bending stress underneath at mid-length"):
        assert checks[name].reference == pytest.approx(stress, rel=1e-6)
    assert checks["Clamp carries the end load"].reference == pytest.approx(load, rel=1e-12)


def test_v49_is_v05_with_the_water_as_a_formula() -> None:
    # M21.3, ADR-296: the same strip, support, mesh and checks as V-05; only the load differs.
    v05, v49 = load_case(CASES / "V-05-tank-wall"), load_case(CASES / "V-49-wall-by-formula")
    assert v49.faces == v05.faces and v49.mesh == v05.mesh
    assert [(c.name, c.quantity, c.reference, c.tolerance) for c in v49.checks] == [
        (c.name, c.quantity, c.reference, c.tolerance) for c in v05.checks
    ]
    assert v49.spec["supports"] == v05.spec["supports"]
    assert v49.spec["materials"] == v05.spec["materials"]
    [load] = v49.spec["loads"]
    assert load["type"] == "pressure_formula" and load["faces"] == ["wet"]
    # rho g (H - z) in kPa with z in cm: 1000 kg/m3 x 9.80665 m/s2 = 0.0980665 kPa per cm.
    formula = load["formula"]
    assert (formula["lengthUnit"], formula["unit"]) == ("cm", "kPa")
    rho_g = 1000 * 9.80665 * to_si(1, "cm", "length") / to_si(1, "kPa", "pressure")
    assert formula["expression"] == f"max(0, {rho_g:.7f} * (40 - z))"


def test_v50_references_are_a_quarter_of_p0_cos_theta_each() -> None:
    case = load_case(CASES / "V-50-bearing-load-lugs")
    [load] = case.spec["loads"]
    assert load["type"] == "bearing" and load["x"] == {"value": -1, "unit": "kN"}
    p, a, t = 1000.0, 0.010, 0.010
    p0 = 2 * p / (math.pi * a * t)
    # One quarter of the loaded half: along -x and away from the axis, by quadrature here.
    n = 20000
    along = sum(math.cos((k + 0.5) * math.pi / 2 / n) ** 2 for k in range(n)) * math.pi / 2 / n
    across = sum(
        math.cos((k + 0.5) * math.pi / 2 / n) * math.sin((k + 0.5) * math.pi / 2 / n)
        for k in range(n)
    ) * (math.pi / 2 / n)
    along, across = p0 * a * t * along, p0 * a * t * across
    assert along == pytest.approx(p / 2, rel=1e-8) and across == pytest.approx(
        p / math.pi, rel=1e-8
    )
    checks = by_name(case)
    for lug, side in (("Upper", 1), ("Lower", -1)):
        held = f"{lug.lower()}-held"
        rows = {(c.quantity, c.support): c.reference for c in checks.values() if c.support}
        assert rows[("reaction.x", held)] == pytest.approx(along, rel=1e-6)
        assert rows[("reaction.y", held)] == pytest.approx(-side * across, rel=1e-6)
        # The quarter's force acts through the axis (30, 20) mm; the held end's centroid is at
        # (200, 20 + 10 side) mm. Reaction moment = -(r x F).z.
        rx, ry = 0.030 - 0.200, 0.020 - (0.020 + 0.010 * side)
        fx, fy = -along, side * across
        assert rows[("moment.z", held)] == pytest.approx(-(rx * fy - ry * fx), rel=1e-6)
    # Bending at x = 120 mm, statics of the part holding the hole: N = P/2, M about (120, 30).
    depth, thick = 0.020, 0.010
    moment = 0.090 * across + 0.010 * along
    stress = along / (depth * thick) - moment * (depth / 2) / (thick * depth**3 / 12)
    for name in (
        "Bending stress on the upper lug's outside at x = 120 mm",
        "Bending stress on the lower lug's outside at x = 120 mm",
    ):
        assert checks[name].reference == pytest.approx(stress, rel=1e-5)


def test_v53_references_are_the_heat_flows_linear_profile() -> None:
    # M21.9: q = Q / A into x = 0, T(x) = Tc + q (L - x) / k.
    checks = by_name(load_case(CASES / "V-53-heat-flow-wall"))
    q = 540 / 0.0036

    def temperature(x: float) -> float:
        return 293.15 + q * (0.04 - x) / 45

    assert checks["Heated face, Tc + Q L / (k A)"].reference == pytest.approx(temperature(0))
    assert checks["A quarter of the way through"].reference == pytest.approx(temperature(0.01))
    assert checks["Halfway through"].reference == pytest.approx(temperature(0.02))
    assert checks["Heat flux along x, Q / A"].reference == pytest.approx(q)
    assert checks["Heat out through the cold face, − Q"].reference == pytest.approx(-540, rel=1e-9)


def test_v54_references_are_bending_and_tension_from_the_loads_solved() -> None:
    # M21.9: 300 lbf on the end's top edge bends the bar, 1 kip on its four corners pulls it, the
    # frame's 150 g along x pushes its inertia back, and the suppressed force adds nothing.
    case = load_case(CASES / "V-54-edge-and-vertex-forces")
    psi, lbf = 6894.757293168361, 4.4482216152605
    inertia = 0.2836 * 150  # lbf/in³: a pound at one g weighs a pound-force
    bending, tension = 300 * 5 * 0.5 * 12, 1000.0 - inertia * 5
    checks = by_name(case)
    assert checks["Bending and tension on top at mid-length"].reference == pytest.approx(
        (bending + tension) * psi
    )
    assert checks["Bending and tension underneath at mid-length"].reference == pytest.approx(
        (bending - tension) * psi
    )
    assert [load["id"] for load in case.spec["loads"] if load.get("suppressed")] == ["not-solved"]
    assert checks["Clamp carries the edge force's 300 lbf"].reference == pytest.approx(300 * lbf)
    [along_x] = [c for c in case.checks if c.quantity == "reaction.x"]
    assert along_x.reference == pytest.approx(-(1000 - inertia * 10) * lbf)


def test_v51_references_are_the_line_loads_total_at_the_end() -> None:
    case = load_case(CASES / "V-51-line-load-cantilever")
    inch, lbf = 0.0254, 4.4482216152605
    [load] = case.spec["loads"]
    assert load["type"] == "line" and load["x"] == {"value": 500, "unit": "lbf/in"}
    # Boxes are read into metres.
    assert case.edges["end-top"].lo == pytest.approx([10 * inch, inch, 0])
    assert case.edges["end-top"].hi == pytest.approx([10 * inch, inch, inch])
    # The coordinate system's x is global -y.
    total = to_si(500, "lbf/in", "forcePerLength") * 1 * inch
    assert total == pytest.approx(500 * lbf, rel=1e-12)
    side, length = 1 * inch, 10 * inch
    stress = total * (length / 2) * (side / 2) / (side**4 / 12)
    checks = by_name(case)
    for name in ("Bending stress on top at mid-length", "Bending stress underneath at mid-length"):
        assert checks[name].reference == pytest.approx(stress, rel=1e-6)
    assert checks["Clamp carries the line load's 500 lbf"].reference == pytest.approx(
        total, rel=1e-12
    )


def test_v10_references_are_a_column_under_its_weight() -> None:
    case = load_case(CASES / "V-10-self-weight")
    inch, lbf = 0.0254, 4.4482216152605
    density = case.spec["materials"][0]["density"]
    assert density == {"value": 0.284, "unit": "lb/in³"}
    rho = 0.284 * 0.45359237 / inch**3
    g = 9.80665
    e = 200e9
    side, height = 4 * inch, 40 * inch
    checks = by_name(case)
    weight = rho * g * side * side * height
    assert checks["Base carries the weight (ρ g A h)"].reference == pytest.approx(weight, rel=1e-12)
    assert weight / lbf == pytest.approx(0.284 * 4 * 4 * 40, rel=1e-12)  # lb times g is lbf
    assert checks["Axial stress at mid-height (ρ g h/2)"].reference == pytest.approx(
        rho * g * height / 2, rel=1e-12
    )
    inside = checks["Axial stress inside at quarter height (ρ g 3h/4)"]
    assert inside.inside and inside.face is None
    assert inside.reference == pytest.approx(-rho * g * height * 3 / 4, rel=1e-12)
    assert checks["Top shortens by ρ g h²/(2E)"].reference == pytest.approx(
        -rho * g * height**2 / (2 * e), rel=1e-5
    )


def test_v06_references_are_a_spinning_plane_stress_ring() -> None:
    case = load_case(CASES / "V-06-rotating-ring")
    rho, nu, e = 7850.0, case.spec["materials"][0]["poissonsRatio"], 210e9
    omega = 10000 * 2 * math.pi / 60
    a, b, t = 0.09, 0.1, 0.005
    k = rho * omega**2

    # Plane stress rotating disc with a hole (Timoshenko and Goodier, rotating discs).
    def hoop(r: float) -> float:
        c = (3 + nu) / 8 * k
        return c * (a * a + b * b + a * a * b * b / r**2 - (1 + 3 * nu) / (3 + nu) * r * r)

    checks = by_name(case)
    assert checks["Hoop stress outside, r = b"].reference == pytest.approx(hoop(b), rel=1e-5)
    assert checks["Hoop stress inside, r = a"].reference == pytest.approx(hoop(a), rel=1e-5)
    # The radial stress is zero on both faces, so u = r σθ / E there.
    assert checks["Radial growth outside (b σθ/E)"].reference == pytest.approx(
        b * hoop(b) / e, rel=1e-5
    )
    assert checks["Radial growth inside (a σθ/E)"].reference == pytest.approx(
        a * hoop(a) / e, rel=1e-5
    )
    force = k * t * (b**3 - a**3) / 3
    for axis in "xy":
        assert checks[f"Hoop force across the cut {axis} = 0"].reference == pytest.approx(
            -force, rel=1e-5
        )
    # The hoop force is also the hoop stress integrated over the cut: integral of σθ dr times t.
    steps = 2000
    dr = (b - a) / steps
    integral = sum(hoop(a + (k_ + 0.5) * dr) for k_ in range(steps)) * dr * t
    assert integral == pytest.approx(force, rel=1e-6)


def test_v09_references_are_the_full_tubes_lame_values() -> None:
    quarter, full = (
        load_case(CASES / "V-09-symmetry-tube"),
        load_case(CASES / "V-01-thick-cylinder"),
    )
    # V-01's von Mises and radial displacement checks; its M3.1 checks have no V-09 twin.
    for check in (c for c in full.checks if c.quantity in ("vonMises", "displacement.radial")):
        [same] = [
            c for c in quarter.checks if c.face == check.face and c.quantity == check.quantity
        ]
        assert same.reference == pytest.approx(check.reference, rel=1e-9)
    # Hoop force p a L across each cut face, along its outward normal.
    p, a, length = 10e6, 0.04, 0.1
    checks = by_name(quarter)
    for degrees, sign, plane in ((30, -1, "30°"), (120, 1, "120°")):
        t = math.radians(degrees)
        normal = (-sign * math.sin(t), sign * math.cos(t))
        for axis, component in zip("xy", normal, strict=True):
            check = checks[f"Hoop force on the {plane} plane, {axis}"]
            assert check.reference == pytest.approx(p * a * length * component, rel=1e-5)


def test_v56_references_are_lames_thick_sphere() -> None:
    case = load_case(CASES / "V-56-thick-sphere")
    spec = case.spec
    assert spec["loads"][0]["magnitude"] == {"value": 100, "unit": "bar"}
    assert spec["materials"][0]["youngsModulus"] == {"value": 200000, "unit": "MPa"}
    p, ri, ro, e, nu = 10e6, 0.04, 0.08, 200e9, spec["materials"][0]["poissonsRatio"]
    assert [s["type"] for s in spec["supports"]] == ["frictionless"] * 3
    # The radii are the model's: the geometry's script and the faces' boxes, which the harness
    # finds the faces by, both say them.
    script = (case.folder / "geometry.py").read_text()
    assert "INNER, OUTER = 40.0, 80.0" in script
    assert case.faces["bore"].hi == pytest.approx((ri, ri, ri), abs=1e-12)
    assert case.faces["outside"].hi == pytest.approx((ro, ro, ro), abs=1e-12)
    # Tier A's tolerances on both tiers, and the full tier's stresses at 1 percent, as V-01's.
    for check in case.checks:
        if check.quantity.startswith(("vonMises", "principal.", "stress.")):
            assert check.tolerance == {"coarse": 0.02, "full": 0.01}
        if check.quantity == "displacement":
            assert check.tolerance == {"coarse": 0.005, "full": 0.005}
    big_a = p * ri**3 / (ro**3 - ri**3)
    big_b = big_a * ro**3

    def radial(r: float) -> float:
        return big_a - big_b / r**3

    def hoop(r: float) -> float:
        return big_a + big_b / (2 * r**3)

    # The hoop stress is the same in every direction across the radius: as an independent check,
    # radial equilibrium d(r² σr)/dr = 2 r σθ, by a central difference.
    for r in (0.05, 0.06, 0.07):
        h = 1e-6
        slope = ((r + h) ** 2 * radial(r + h) - (r - h) ** 2 * radial(r - h)) / (2 * h)
        assert slope == pytest.approx(2 * r * hoop(r), rel=1e-6)
    assert radial(ri) == pytest.approx(-p, rel=1e-12) and abs(radial(ro)) < 1e-6
    checks = by_name(case)

    def reference(name: str) -> float:
        return checks[name].reference

    for r, face in ((ri, "bore"), (ro, "outside")):
        [size] = [c for c in case.checks if c.face == face and c.quantity == "displacement"]
        u = r * ((1 - nu) * hoop(r) - nu * radial(r)) / e
        assert size.reference == pytest.approx(u, rel=1e-9)
        [mises] = [c for c in case.checks if c.face == face and c.quantity == "vonMises"]
        principal = (hoop(r), hoop(r), radial(r))
        pairs = ((0, 1), (1, 2), (2, 0))
        von_mises = math.sqrt(sum((principal[i] - principal[j]) ** 2 for i, j in pairs) / 2)
        assert mises.reference == pytest.approx(von_mises, rel=1e-6)
        [across] = [c for c in case.checks if c.face == face and c.quantity == "stress.zz"]
        assert across.box is not None and across.box.lo[2] == across.box.hi[2] == 0
        assert across.reference == pytest.approx(hoop(r), rel=1e-6)
    assert reference("Radial stress at the bore is σ3 = −p") == pytest.approx(-p, rel=1e-12)
    # One node on an axis: the radius runs along the axis, the hoop stress across it.
    for mm, axis, across in ((50, "x", "yy"), (60, "y", "zz"), (70, "z", "xx")):
        r = mm / 1000
        along = checks[f"Radial stress at r = {mm} mm, σ{axis}{axis} on the {axis} axis"]
        hoop_check = checks[f"Hoop stress at r = {mm} mm, σ{across} on the {axis} axis"]
        assert along.quantity == f"stress.{axis}{axis}"
        assert hoop_check.quantity == f"stress.{across}"
        for check in (along, hoop_check):
            assert check.box is not None
            at = "xyz".index(axis)
            assert check.box.lo[at] < r < check.box.hi[at]
            assert all(check.box.lo[i] == check.box.hi[i] == 0 for i in range(3) if i != at)
        assert along.reference == pytest.approx(radial(r), rel=1e-6)
        assert hoop_check.reference == pytest.approx(hoop(r), rel=1e-6)
    # The plane z = 0 carries σθ across its quarter ring: the force pulls toward −z, and its
    # moment about x, about the ring's area centroid, is integrated here by a midpoint rule.
    n, total, first = 4000, 0.0, 0.0
    width = (ro - ri) / n
    for k in range(n):
        r = ri + (k + 0.5) * width
        total += (math.pi / 2) * hoop(r) * r * width  # ∫ σθ dA
        first += hoop(r) * r**2 * width  # ∫ y σθ dA, ∫ sin φ dφ = 1 over the quarter
    centroid = 4 * (ro**3 - ri**3) / (3 * math.pi * (ro**2 - ri**2))
    assert total == pytest.approx(p * math.pi * ri**2 / 4, rel=1e-6)
    force = reference("Hoop force across the plane z = 0, p π a² / 4")
    assert force == pytest.approx(-total, rel=1e-6)
    moment = reference("Moment of the hoop stress across the plane z = 0 about its centroid, x")
    assert moment == pytest.approx(centroid * total - first, rel=1e-6)


def test_v57_references_are_a_wall_held_sideways_on_24_faces() -> None:
    case = load_case(CASES / "V-57-heated-block-many-faces")
    spec = case.spec
    cold, heat, press = spec["loads"]
    # More faces than CalculiX takes entries on a line (ADR-385), the pressure's comment last.
    assert len(set(heat["faces"])) == 24 and heat["faces"] == press["faces"]
    assert press["type"] == "pressure" and spec["analysis"] == "thermal_stress"
    # The 24 squares cover the whole side once.
    area = 0.0
    for name in press["faces"]:
        box = case.faces[name]
        assert box.lo[0] == box.hi[0] == pytest.approx(0.02)
        area += (box.hi[1] - box.lo[1]) * (box.hi[2] - box.lo[2])
    assert area == pytest.approx(0.06 * 0.04)
    e, nu, alpha, k = 200e9, spec["materials"][0]["poissonsRatio"], 12e-6, 50.0
    q, p, thick = 200e3, 20e6, 0.02
    assert to_si(heat["flux"]["value"], heat["flux"]["unit"], "heatFlux") == pytest.approx(q)
    assert to_si(press["magnitude"]["value"], "bar", "pressure") == pytest.approx(p)
    start = to_si(cold["temperature"]["value"], "°F", "temperature")
    free = to_si(spec["stressFreeTemperature"]["value"], "°C", "temperature")

    def temperature(x: float) -> float:
        return start + q * x / k

    def sideways(x: float) -> float:
        return -(nu * p + e * alpha * (temperature(x) - free)) / (1 - nu)

    def strain(x: float) -> float:
        return alpha * (temperature(x) - free) + (-p - 2 * nu * sideways(x)) / e

    # Hooke's law again: nothing strains sideways.
    for x in (0.0, 0.007, thick):
        s = sideways(x)
        across = alpha * (temperature(x) - free) + (s - nu * (s - p)) / e
        assert across == pytest.approx(0.0, abs=1e-15)
    n = 1000
    moved = sum(strain((i + 0.5) * thick / n) for i in range(n)) * thick / n
    for check in case.checks:
        assert check.tolerance == {"coarse": 0.001, "full": 0.001}
        want = {
            "heatFlow": q * area if check.load == "heat" else -q * area,
            "temperature": temperature(thick),
            "displacement.x": moved,
            "stress.xx": -p,
            "stress.yy": sideways(thick),
            "stress.zz": sideways(0.0),
            "reaction.x": p * area,
        }[check.quantity]
        assert check.reference == pytest.approx(want, rel=1e-6), check.name


def test_v24_references_are_a_uniformly_stretched_bar() -> None:
    case = load_case(CASES / "V-24-stretched-bar")
    inch, ksi = 0.0254, 6894757.293168362
    e, nu = 29000 * ksi, case.spec["materials"][0]["poissonsRatio"]
    strain = case.spec["supports"][1]["x"]["value"] / 1000 / (4 * inch)
    checks = by_name(case)
    assert checks["von Mises stress at the end (E ε)"].reference == pytest.approx(e * strain)
    assert checks["Side contracts in y (−ν ε y)"].reference == pytest.approx(
        -nu * strain * 0.5 * inch
    )
    assert checks["Force needed at the end (σ A)"].reference == pytest.approx(
        e * strain * (0.5 * inch) ** 2
    )
    for name in (
        "Normal stress σxx along the side (E ε)",
        "Largest principal stress along the side is σxx",
    ):
        assert checks[name].reference == pytest.approx(e * strain)
    assert checks["Axial strain along the side (δ / L)"].reference == pytest.approx(strain)
    assert checks["Lateral strain along the side (−ν ε)"].reference == pytest.approx(-nu * strain)


def test_v08_strain_references_are_the_total_strain() -> None:
    case = load_case(CASES / "V-08-heated-bar")
    material = case.spec["materials"][0]
    nu, alpha, dt = material["poissonsRatio"], 6.5e-6 * 1.8, 50.0
    assert material["thermalExpansion"] == {"value": 6.5, "unit": "µin/(in·°F)"}
    checks = by_name(case)
    for name in (
        "Total strain across the width (1 + nu) alpha dT",
        "Total strain through the thickness (1 + nu) alpha dT",
    ):
        assert checks[name].reference == pytest.approx((1 + nu) * alpha * dt, rel=1e-12)
    axial = checks["Axial stress σxx is compression −E alpha dT"].reference
    assert checks["Smallest principal stress is the axial compression"].reference == axial
    assert axial == pytest.approx(-29000e3 * 6894.757293168362 * alpha * dt, rel=1e-8)


def test_spec_templates_use_mixed_units() -> None:
    units = set()
    for folder in CASES.iterdir():
        spec = json.loads((folder / "spec.json").read_text())
        material = spec["materials"][0]
        # V-19 (M5.5) gives Young's modulus as a table against temperature only.
        units.add((material["youngsModulus"] or material["youngsModulusTable"])["unit"])
        if "density" in spec["materials"][0]:
            units.add(spec["materials"][0]["density"]["unit"])
        for load in spec["loads"]:
            units |= {v["unit"] for v in load.values() if isinstance(v, dict) and "unit" in v}
        units.add(load_case(folder).unit)
    assert {
        "GPa",
        "MPa",
        "bar",
        "mm",
        "ksi",
        "in",
        "lbf",
        "kip",
        "g",
        "rpm",
        "lb/in³",
        "t/mm³",
    } <= units


def test_evaluates_a_temperature_only_run() -> None:
    s = surface()
    n = len(s.positions)
    # A thermal run's fields hold the temperature only (M5.1): no displacement to read.
    fields = {"temperature": [(300.0 + v,) for v in range(n)]}
    check = Check("t", "temperature", "plate", Box((0.05, 0, 0), (0.1, 0.05, 0)), 1.0, "K", {})
    assert evaluate(check, s, fields, {"plate": 7}) == (pytest.approx(304.5), 2)


def test_v13_references_are_a_linear_profile_between_the_fixed_temperatures() -> None:
    case = load_case(CASES / "V-13-plane-wall")
    hot, cold = (300 + 459.67) * 5 / 9, 293.15
    assert [load["temperature"] for load in case.spec["loads"]] == [
        {"value": 300, "unit": "°F"},
        {"value": 20, "unit": "°C"},
    ]
    checks = by_name(case)
    assert checks["Hot face at 300 °F"].reference == pytest.approx(hot, rel=1e-9)
    assert checks["Cold face at 20 °C"].reference == pytest.approx(cold, rel=1e-12)
    for name, x in (
        ("A quarter of the way through, Th − (Th − Tc) / 4", 0.25),
        ("Halfway through, the mean of Th and Tc", 0.5),
        ("Three quarters of the way through, Tc + (Th − Tc) / 4", 0.75),
    ):
        assert checks[name].reference == pytest.approx(hot - (hot - cold) * x, rel=1e-8)


# --- Heat flux, heat flows and the heat balance (M5.3) ---


def test_evaluates_heat_flux_magnitude_and_components() -> None:
    s = surface()
    n = len(s.positions)
    fields = {"heatFlux": [(3.0, -4.0, 0.0)] * n}
    box = Box((0.05, 0, 0), (0.1, 0.05, 0))
    size = Check("q", "heatFlux", "plate", box, 1.0, "W/m²", {})
    along_y = Check("qy", "heatFlux.y", "plate", box, 1.0, "W/m²", {})
    assert evaluate(size, s, fields, {"plate": 7}) == (pytest.approx(5.0), 2)
    assert evaluate(along_y, s, fields, {"plate": 7}) == (pytest.approx(-4.0), 2)


def test_reads_a_loads_heat_flow_from_the_run() -> None:
    check = Check("q", "heatFlow", None, None, 1.0, "W", {}, load="hot")
    flows = [{"loadId": "cold", "heat": -5.0}, {"loadId": "hot", "heat": 5.0}]
    assert heat_flow(check, flows) == 5.0
    with pytest.raises(CaseError, match="no heat flow for load hot"):
        heat_flow(check, flows[:1])


def test_a_heat_flow_check_must_name_a_load(tmp_path: Path) -> None:
    folder = tmp_path / "V-99"
    folder.mkdir()
    (folder / "spec.json").write_text(json.dumps({"loads": [{"id": "hot"}], "supports": []}))
    (folder / "case.yaml").write_text(
        "id: V-99\ntitle: t\ngeometry: {unit: mm}\nfaces: {}\n"
        "mesh: {coarse: {value: 1, unit: mm}, full: {value: 1, unit: mm}}\n"
        "checks:\n  - {name: q, quantity: heatFlow, load: warm, reference: {value: 1, unit: W},"
        " tolerance: {coarse: 0.1, full: 0.1}}\n"
    )
    with pytest.raises(CaseError, match="must name a load id"):
        load_case(folder)


def test_applied_heat_is_flux_times_area_and_generation_times_volume() -> None:
    s = surface()
    area = 0.1 * 0.05  # face 7
    spec = {
        "bodies": [{"tag": 1}],
        "loads": [
            {"id": "q", "type": "heat_flux", "faces": [7], "flux": {"value": 2, "unit": "kW/m²"}},
            {"id": "t", "type": "fixed_temperature", "faces": [7]},
        ],
    }
    # float32 positions in surface.bin.
    assert applied_heat(spec, s) == {"q": pytest.approx(2000 * area, rel=1e-6)}
    # A heat flow (M21.9) is the heat as entered; a suppressed load brings none.
    spec["loads"] += [
        {"id": "Q", "type": "heat_flow", "faces": [7], "flow": {"value": 0.5, "unit": "kW"}},
        {
            "id": "off",
            "type": "heat_flux",
            "suppressed": True,
            "faces": [7],
            "flux": {"value": 1, "unit": "W/m²"},
        },
    ]
    assert applied_heat(spec, s) == {"q": pytest.approx(2000 * area, rel=1e-6), "Q": 500.0}


def test_thermal_cases_check_heat_flux_and_heat_flows_against_closed_forms() -> None:
    # V-13: k (Th − Tc) / L through the 40 mm wall, times its 60 × 60 mm faces.
    k = 26 * 1055.05585262 / (3600 * 0.3048) * 9 / 5
    q = k * ((300 + 459.67) * 5 / 9 - 293.15) / 0.04
    checks = by_name(load_case(CASES / "V-13-plane-wall"))
    assert checks["Heat flux along x, k (Th − Tc) / L"].reference == pytest.approx(q, rel=1e-8)
    assert checks["Heat flux magnitude at the cold face"].reference == pytest.approx(q, rel=1e-8)
    assert checks["Heat in through the hot face, q A"].reference == pytest.approx(
        q * 0.0036, rel=1e-8
    )
    assert checks["Heat out through the cold face, − q A"].reference == pytest.approx(
        -q * 0.0036, rel=1e-8
    )
    # V-15: the films and the wall in series.
    h2 = 20 * 1055.05585262 / (3600 * 0.3048**2) * 9 / 5
    q = 180 / (1 / 250 + 0.04 / 1.5 + 1 / h2)
    checks = by_name(load_case(CASES / "V-15-convection-wall"))
    assert checks["Heat flux along x, ΔT / (1/h1 + L/k + 1/h2)"].reference == pytest.approx(
        q, rel=1e-6
    )
    assert checks["Heat in from the hot gas, q A"].reference == pytest.approx(q * 0.0036, rel=1e-7)
    assert checks["Heat out to the room air, − q A"].reference == pytest.approx(
        -q * 0.0036, rel=1e-7
    )
    # V-16: what the heater brings in is radiated from the front face.
    q = 1500 * 1055.05585262 / (3600 * 0.3048**2)
    checks = by_name(load_case(CASES / "V-16-radiating-plate"))
    assert checks["Heat in from the heater, q A"].reference == pytest.approx(q * 0.0064, rel=1e-7)
    assert checks["Heat radiated to the room, − q A"].reference == pytest.approx(
        -q * 0.0064, rel=1e-7
    )
    # V-17: 0.01 W/mm³ in the 40 × 60 × 60 mm slab leaves through its two cooled faces.
    checks = by_name(load_case(CASES / "V-17-heat-generation"))
    assert checks["Heat out through the cooled faces, − q‴ V"].reference == pytest.approx(
        -1e7 * 0.04 * 0.0036, rel=1e-12
    )
    assert checks["Heat flux at the left face, − q‴ L"].reference == -1e7 * 0.02


# --- Modal cases (M6.1, ADR-070) ---


def _root(equation, lo: float, hi: float) -> float:  # type: ignore[no-untyped-def]
    """The root of ``equation`` between lo and hi, by bisection to the last bit."""
    for _ in range(200):
        mid = (lo + hi) / 2
        if (equation(lo) > 0) == (equation(mid) > 0):
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def _beam_roots(free_end: bool) -> list[float]:
    """βL of a cantilever (cos cosh = -1) or a clamped-clamped beam (cos cosh = 1)."""
    sign = 1.0 if free_end else -1.0

    def equation(x: float) -> float:
        return math.cos(x) * math.cosh(x) + sign

    starts = (1.0, 4.0, 7.0) if free_end else (4.0, 7.0, 10.0)
    return [_root(equation, a, a + 2.5) for a in starts]


def _bar_frequency(beta_l: float, depth: float, spec: dict) -> float:
    """Euler-Bernoulli frequency (Hz) of the 800 mm bar bending across ``depth`` (m)."""
    material = spec["materials"][0]
    e = to_si(material["youngsModulus"]["value"], material["youngsModulus"]["unit"], "pressure")
    rho = to_si(material["density"]["value"], material["density"]["unit"], "density")
    length = 0.8
    return beta_l**2 / (2 * math.pi * length**2) * math.sqrt(e * depth**2 / (12 * rho))


def test_modal_references_are_euler_bernoulli_beam_frequencies() -> None:
    cantilever, clamped = _beam_roots(True), _beam_roots(False)
    z, y = 0.008, 0.016
    expected = {
        "V-20-cantilever-frequencies": [
            (cantilever[0], z),
            (cantilever[0], y),
            (cantilever[1], z),
            (cantilever[1], y),
            (cantilever[2], z),
        ],
        "V-21-clamped-beam-frequencies": [(clamped[0], z), (clamped[0], y), (clamped[1], z)],
        # Free-free bending has the clamped-clamped roots; modes 1 to 6 are rigid-body modes.
        "V-22-free-body-modes": [*[None] * 6, (clamped[0], z), (clamped[0], y)],
    }
    for folder, modes in expected.items():
        case = load_case(CASES / folder)
        assert case.spec["analysis"] == "modal" and case.spec["modes"] == len(modes)
        frequencies = [c for c in case.checks if c.quantity == "frequency"]
        checks = sorted(frequencies, key=lambda c: c.mode or 0)
        assert [c.mode for c in checks] == list(range(1, len(modes) + 1))
        for check, mode in zip(checks, modes, strict=True):
            if mode is None:
                assert check.reference == 0.0 and check.relative_to == 7
                continue
            assert check.reference == pytest.approx(_bar_frequency(*mode, case.spec), rel=2e-8)


def _cantilever_shape(beta_l: float, x: float) -> float:
    """The Euler-Bernoulli cantilever's mode shape at x / L over its value at the tip."""
    sigma = (math.cosh(beta_l) + math.cos(beta_l)) / (math.sinh(beta_l) + math.sin(beta_l))

    def phi(t: float) -> float:
        b = beta_l * t
        return math.cosh(b) - math.cos(b) - sigma * (math.sinh(b) - math.sin(b))

    return phi(x) / phi(1.0)


def test_mode_shape_references_are_the_cantilevers_at_mid_span() -> None:
    # M6.2, ADR-071: mode 1 bends in z, mode 2 in y, mode 3 is the second bending mode in z.
    cantilever = _beam_roots(True)
    case = load_case(CASES / "V-20-cantilever-frequencies")
    shapes = {c.mode: c for c in case.checks if c.quantity.startswith("modeShape.")}
    expected = {1: ("z", cantilever[0]), 2: ("y", cantilever[0]), 3: ("z", cantilever[1])}
    assert sorted(shapes) == sorted(expected)
    for mode, (axis, beta_l) in expected.items():
        check = shapes[mode]
        assert check.quantity == f"modeShape.{axis}"
        assert check.box is not None
        assert check.box.lo[0] == pytest.approx(0.396) and check.box.hi[0] == pytest.approx(0.404)
        assert check.reference == pytest.approx(_cantilever_shape(beta_l, 0.5), rel=1e-6)


def test_v58_references_are_a_short_round_bars_bending_twisting_and_stretching() -> None:
    """Timoshenko's beam for the bending pairs, torsion and stretching waves for modes 7 and 10
    (V-58's reference.md)."""
    case = load_case(CASES / "V-58-round-cantilever-frequencies")
    material = case.spec["materials"][0]
    e = to_si(material["youngsModulus"]["value"], material["youngsModulus"]["unit"], "pressure")
    rho = to_si(material["density"]["value"], material["density"]["unit"], "density")
    nu = material["poissonsRatio"]
    length, radius = case.faces["side"].hi[0], case.faces["side"].hi[1]
    assert (length, radius) == (pytest.approx(0.5), pytest.approx(0.01))
    g = e / (2 * (1 + nu))
    kappa = 6 * (1 + nu) ** 2 / (7 + 12 * nu + 4 * nu**2)  # Hutchinson 2001, a round section
    gyration = radius**2 / 4  # I / A
    r2, s2 = gyration / length**2, e * gyration / (kappa * g * length**2)

    def clamped_free(b: float) -> float:
        """Huang's frequency equation (1961); b² = ρ A L⁴ ω² / (E I)."""
        root = math.sqrt((r2 - s2) ** 2 + 4 / b**2)
        alpha = b * math.sqrt((root - (r2 + s2)) / 2)
        beta = b * math.sqrt((root + (r2 + s2)) / 2)
        return (
            2
            + (b**2 * (r2 - s2) ** 2 + 2) * math.cosh(alpha) * math.cos(beta)
            - b * (r2 + s2) / math.sqrt(1 - b**2 * r2 * s2) * math.sinh(alpha) * math.sin(beta)
        )

    # Each root lies a little below the thin beam's, (βL)² = 3.516, 22.03, 61.70 and 120.9.
    roots = [_root(clamped_free, *between) for between in ((3, 4), (20, 23), (55, 62), (110, 121))]
    to_hz = math.sqrt(e * gyration / rho) / (2 * math.pi * length**2)
    expected = dict(zip((1, 3, 5, 8), (b * to_hz for b in roots), strict=True))
    expected[7] = math.sqrt(g / rho) / (4 * length)
    expected[10] = math.sqrt(e / rho) / (4 * length)
    frequencies = {c.mode: c.reference for c in case.checks if c.quantity == "frequency"}
    assert frequencies == pytest.approx(expected, rel=5e-8)  # given to eight figures
    (shape,) = [c for c in case.checks if c.quantity != "frequency"]
    assert (shape.quantity, shape.mode) == ("modeShape.x", 10)
    assert shape.reference == pytest.approx(math.sin(math.pi / 4), rel=1e-8)
    assert shape.box is not None
    assert (shape.box.lo[0] + shape.box.hi[0]) / 2 == pytest.approx(length / 2)


def test_a_mode_shape_check_reads_its_modes_field() -> None:
    check = Check("s", "modeShape.y", "top", None, 0.5, "1", {"coarse": 0.01}, mode=2)
    fields = {"mode1": [(1.0, 0.0, 0.0)], "mode2": [(0.0, 0.25, 0.0)]}
    assert _value(check.quantity, (0.0, 0.0, 0.0), fields, 0, check.mode) == 0.25


def test_frequency_error_is_relative_or_against_another_mode() -> None:
    plain = Check("f", "frequency", None, None, 100.0, "Hz", {"coarse": 0.01}, mode=2)
    assert frequency_error(plain, [0.0, 101.0]) == (101.0, pytest.approx(0.01))
    rigid = Check("r", "frequency", None, None, 0.0, "Hz", {"coarse": 0.01}, mode=1, relative_to=2)
    assert frequency_error(rigid, [-0.5, 50.0]) == (-0.5, -0.01)
    with pytest.raises(CaseError, match="found 1 modes"):
        frequency_error(rigid, [0.0])


@pytest.mark.parametrize(
    ("check", "message"),
    [
        ("{name: f, quantity: frequency, reference: {value: 1, unit: Hz}}", "must name its mode"),
        (
            "{name: f, quantity: frequency, mode: 0, reference: {value: 1, unit: Hz}}",
            "mode number from 1",
        ),
        (
            "{name: f, quantity: frequency, mode: 1, reference: {value: 0, unit: Hz}}",
            "give relativeTo",
        ),
        (
            "{name: s, quantity: modeShape.z, face: top, reference: {value: 1, unit: '1'}}",
            "must name its mode and a known face",
        ),
        (
            "{name: s, quantity: modeShape.z, mode: 1, reference: {value: 1, unit: '1'}}",
            "must name its mode and a known face",
        ),
    ],
)
def test_a_frequency_check_names_its_mode(tmp_path: Path, check: str, message: str) -> None:
    folder = tmp_path / "V-99"
    folder.mkdir()
    (folder / "spec.json").write_text(json.dumps({"loads": [], "supports": []}))
    (folder / "case.yaml").write_text(
        "id: V-99\ntitle: t\ngeometry: {unit: mm}\nfaces: {}\n"
        "mesh: {coarse: {value: 1, unit: mm}, full: {value: 1, unit: mm}}\n"
        f"checks:\n  - {check[:-1]}, tolerance: {{coarse: 0.1, full: 0.1}}}}\n"
    )
    with pytest.raises(CaseError, match=message):
        load_case(folder)


# --- The suite's ledger reconciliation (M8 exit, in seconds since M18.4) ---


def _job(job_id, seconds, measured, not_counted=None, run=None):  # type: ignore[no-untyped-def]
    return {
        "id": job_id,
        "type": "mesh" if run is None else "solve",
        "lane": "light" if run is None else "solve",
        "status": "succeeded",
        "queuedAt": "2026-12-09T10:00:00.000Z",
        "finishedAt": "2026-12-09T10:00:05.000Z",
        "measuredSeconds": measured,
        "seconds": seconds,
        "notCounted": not_counted,
        "run": None if run is None else {"id": run, "simulationId": "s", "simulationName": "S"},
        "mesh": None,
    }


def _usage():  # type: ignore[no-untyped-def]
    jobs = [
        _job("j3", 0, 2, "platform_fault", "r2"),
        _job("j2", 5, 5, run="r1"),
        _job("j1", 3, 3),
    ]
    usage = {"usedSeconds": 8, "jobs": jobs}
    runs = {"r1": {"seconds": 5, "counted": True}, "r2": {"seconds": 2, "counted": False}}
    return usage, runs


def test_a_consistent_usage_reconciles() -> None:
    from harness.ledger import reconcile

    usage, runs = _usage()
    assert all(r.ok for r in reconcile(usage, runs))


def test_reconciliation_finds_each_kind_of_mismatch() -> None:
    from harness.ledger import reconcile

    usage, runs = _usage()
    usage["usedSeconds"] += 1  # the total disagrees with the jobs
    assert [r.ok for r in reconcile(usage, runs)] == [False, True, True]

    usage, runs = _usage()
    usage["jobs"][2]["measuredSeconds"] = 4  # counted other than its measured time
    assert [r.ok for r in reconcile(usage, runs)] == [True, False, True]

    usage, runs = _usage()
    usage["jobs"][0]["seconds"] = 2  # a platform fault counted
    usage["usedSeconds"] = 10
    assert [r.ok for r in reconcile(usage, runs)] == [True, False, False]

    usage, runs = _usage()
    runs["r1"]["seconds"] = 6  # the run's record disagrees with its use
    assert [r.ok for r in reconcile(usage, runs)] == [True, True, False]

    usage, runs = _usage()
    runs["r3"] = {"seconds": 3, "counted": True}  # a counted run the page does not list
    assert [r.ok for r in reconcile(usage, runs)] == [True, True, False]

    usage, runs = _usage()
    usage["jobs"][1]["notCounted"] = "in_progress"  # a job that has not ended
    usage["jobs"][1]["seconds"] = 0
    usage["usedSeconds"] = 3
    assert [r.ok for r in reconcile(usage, runs)] == [True, False, False]


def test_a_poll_rides_out_a_dropped_connection(monkeypatch: pytest.MonkeyPatch) -> None:
    import urllib.error

    from harness import client as client_module

    answers: list[object] = [
        {"run": {"status": "solving"}},
        urllib.error.URLError(ConnectionResetError(104, "Connection reset by peer")),
        {"run": {"status": "succeeded"}},
    ]

    def answer(self: client_module.Client, method: str, path: str, body: object = None) -> object:
        reply = answers.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply

    monkeypatch.setattr(client_module.Client, "json", answer)
    monkeypatch.setattr(client_module.time, "sleep", lambda seconds: None)
    api = client_module.Client("https://example.test")
    assert api.wait("/api/runs/1", "run", {"solving"}, 60)["status"] == "succeeded"
    assert answers == []


def test_sends_the_access_service_token_only_when_both_parts_are_set() -> None:
    from harness.client import ApiError, access_headers

    assert access_headers({}) == {}
    assert access_headers(
        {"CLEARFEA_ACCESS_CLIENT_ID": "id.access", "CLEARFEA_ACCESS_CLIENT_SECRET": "secret"}
    ) == {"CF-Access-Client-Id": "id.access", "CF-Access-Client-Secret": "secret"}
    with pytest.raises(ApiError, match="CLEARFEA_ACCESS_CLIENT_SECRET"):
        access_headers({"CLEARFEA_ACCESS_CLIENT_ID": "id.access"})


@pytest.mark.parametrize("account", ["verification", "system"])
def test_tries_a_token_sign_in_again_after_a_server_error_only(
    monkeypatch: pytest.MonkeyPatch, account: str
) -> None:
    """M20.21 (ADR-240): a sign-in the server failed with a 5xx is tried again after a pause, up
    to three times; a refusal (4xx) is raised at once, and so is the fourth 5xx."""
    from harness import client as client_module
    from harness.client import SIGN_IN_PAUSES, ApiError

    monkeypatch.setenv("CLEARFEA_VERIFY_TOKEN", "t" * 40)
    slept: list[float] = []
    monkeypatch.setattr(client_module.time, "sleep", slept.append)

    def signs_in(api: client_module.Client) -> None:
        if account == "system":
            api.sign_in_system()
        else:
            api.sign_in("alice", "alice-local")

    def answering(statuses: list[int]) -> list[str]:
        asked: list[str] = []

        def send(self: client_module.Client, method: str, path: str, *rest: object) -> bytes:
            asked.append(f"{method} {path}")
            status = statuses.pop(0)
            if status >= 400:
                raise ApiError(f"{method} {path} answered {status}: no", status)
            return b"{}"

        monkeypatch.setattr(client_module.Client, "_send", send)
        return asked

    asked = answering([500, 503, 200])
    signs_in(client_module.Client("https://example.test"))
    assert len(asked) == 3 and all(a.startswith("POST /api/session/verification") for a in asked)
    assert slept == list(SIGN_IN_PAUSES[:2])

    slept.clear()
    answering([401])
    with pytest.raises(ApiError, match="401"):
        signs_in(client_module.Client("https://example.test"))
    assert slept == []

    answering([500, 500, 500, 500])
    with pytest.raises(ApiError, match="500"):
        signs_in(client_module.Client("https://example.test"))
    assert slept == list(SIGN_IN_PAUSES)


def test_a_block_case_s_mesh_has_every_element_face_used_twice_or_on_a_cad_face(
    tmp_path: Path,
) -> None:
    # Two 20-node hexahedra side by side along x, sharing the face x = 1 (M20.8c, SPEC 19.5's
    # Blocks case): its ten outer faces lie on CAD faces.
    from clearfea_worker.meshing.volume import C3D20, HEX_FACES, VolumeMesh, write_volume_mesh

    from harness.__main__ import conformity_row

    corners = [(x, y, z) for z in (0, 1) for y in (0, 1) for x in (0, 1, 2)]
    index = {p: k for k, p in enumerate(corners)}

    def hexahedron(x0: int) -> list[int]:
        at = [
            (0, 0, 0),
            (1, 0, 0),
            (1, 1, 0),
            (0, 1, 0),
            (0, 0, 1),
            (1, 0, 1),
            (1, 1, 1),
            (0, 1, 1),
        ]
        return [index[(x0 + a, b, c)] for a, b, c in at]

    elements = hexahedron(0) + list(range(100, 112)) + hexahedron(1) + list(range(200, 212))
    positions = [0.0] * 3 * 212
    for p, k in index.items():
        positions[3 * k : 3 * k + 3] = [float(v) for v in p]
    shared = next(f for f, local in enumerate(HEX_FACES) if set(local) == {1, 2, 5, 6})
    outer = [(e, f) for e in (0, 1) for f in range(6) if (e, f) != (0, shared)]
    outer = [(e, f) for e, f in outer if not (e == 1 and set(HEX_FACES[f]) == {0, 3, 4, 7})]

    def written(faces: list[tuple[int, int]]) -> bytes:
        mesh = VolumeMesh(
            order=2,
            positions=positions,
            elements=elements,
            bodies={1: (0, 2)},
            faces={k + 1: [pair] for k, pair in enumerate(faces)},
            types={1: C3D20.code},
        )
        write_volume_mesh(tmp_path / "mesh.bin", mesh)
        return (tmp_path / "mesh.bin").read_bytes()

    row = conformity_row(written(outer))
    assert len(outer) == 10 and row.ok
    assert row.computed == "1 used twice, 10 on CAD faces"
    # A face of the outside on no CAD face hangs: the mesh is not one conformal mesh.
    hanging = conformity_row(written(outer[1:]))
    assert not hanging.ok
    assert hanging.computed.endswith("1 once inside the body, 0 more than twice")


def test_a_wait_does_not_count_the_queue_while_the_client_is_patient(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The system account's jobs wait for idle capacity (M24.9, ADR-338): the examples loader's
    timeout is for a job's work, and counts the queue only past the client's queue patience."""
    from harness import client as client_module
    from harness.client import ApiError, Client

    now = [0.0]
    monkeypatch.setattr(client_module.time, "monotonic", lambda: now[0])
    monkeypatch.setattr(
        client_module.time, "sleep", lambda seconds: now.__setitem__(0, now[0] + 100.0)
    )

    def answers(queued_polls: int, running_polls: int) -> Any:
        left = [queued_polls, running_polls]

        def answer(self: Any, method: str, path: str, body: Any = None) -> dict[str, Any]:
            if left[0] > 0:
                left[0] -= 1
                return {"run": {"status": "solving"}, "wait": {"status": "queued"}}
            if left[1] > 0:
                left[1] -= 1
                return {"run": {"status": "solving"}, "wait": {"status": "running"}}
            return {"run": {"status": "succeeded"}}

        return answer

    api = Client("http://localhost")
    # As before: 2000 s in the queue is over a timeout of 900 s.
    monkeypatch.setattr(Client, "json", answers(20, 2))
    with pytest.raises(ApiError, match="still solving after 900 s"):
        api.wait("/api/runs/r", "run", {"solving"}, 900.0)
    # Patient: the same wait in the queue, then 200 s of work, ends with the run.
    now[0] = 0.0
    api.queue_patience = 14400.0
    monkeypatch.setattr(Client, "json", answers(20, 2))
    assert api.wait("/api/runs/r", "run", {"solving"}, 900.0)["status"] == "succeeded"
    # The work itself is still held to the timeout,
    now[0] = 0.0
    monkeypatch.setattr(Client, "json", answers(20, 20))
    with pytest.raises(ApiError, match="still solving after 900 s"):
        api.wait("/api/runs/r", "run", {"solving"}, 900.0)
    # and the queue to the patience.
    now[0] = 0.0
    monkeypatch.setattr(Client, "json", answers(1000, 0))
    with pytest.raises(ApiError, match="still solving after 900 s"):
        api.wait("/api/runs/r", "run", {"solving"}, 900.0)
    assert 14400.0 < now[0] <= 14400.0 + 900.0 + 200.0
