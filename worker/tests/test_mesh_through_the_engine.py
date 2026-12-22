# SPDX-License-Identifier: AGPL-3.0-or-later
"""The mesh job through the engine (M20.4b, ADR-223): the settings the engine is given, the
allow-list of a mesh job, the two reads of the model checked before meshing, the hand-over of
the engine's mesh, a prepared model meshed from its BREP file, and the same job giving the same
mesh.

What the mesh holds (face maps, edges, local sizes, quality, limits) is in test_meshing.py, whose
tests run unchanged through the engine.
"""

import json
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.meshing.mesher import LocalSize, MeshFailure, mesh_geometry
from clearfea_worker.meshing.volume import VolumeMesh, read_volume_mesh
from clearfea_worker.prep import allow, child, importing, mesh_engine, meshing, preparing
from clearfea_worker.prep.mesh_finish import mesh_mismatches
from clearfea_worker.spec.geometry_schema import Topology

from .step_models import block_with_hole, block_with_hole_of, long_bar, two_blocks, wall
from .test_geometry_check import SEW, _write, surface_box

MM = 1e-3


#: A linear mesh's size at which the block's hole, a polygon of straight edges, leaves the block's
#: volume within the limit of ADR-269 (0.25 percent off; at 10 mm, 0.64 percent, which is refused).
LINEAR = 6 * MM


@pytest.fixture(scope="module")
def imported(tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, Topology]:
    root = tmp_path_factory.mktemp("engine-mesh")
    step = block_with_hole(root / "block.step")
    importing.import_geometry(step, root / "import", None)
    return step, Topology.model_validate_json((root / "import" / "topology.json").read_bytes())


def events_of(sink: list[dict[str, Any]]) -> Any:
    return sink.append


def logged(sink: list[dict[str, Any]]) -> str:
    return "\n".join(str(e.get("text", "")) for e in sink if e.get("event") == "log")


# ---- what the engine is asked -------------------------------------------------------------------


def test_today_s_settings_reach_the_engine_as_they_are() -> None:
    local = (
        LocalSize("faces", (3, 4), 2 * MM, "2 mm"),
        LocalSize("edges", (7,), 1 * MM, "1 mm"),
        LocalSize("bodies", (1,), 4 * MM, "4 mm"),
    )
    settings = meshing.engine_settings(10 * MM, 2, local, importing.healing(1.0))
    g = settings["global_settings"]
    assert (g["element_type"], g["element_order"], g["size_mode"], g["max_size"]) == (
        "tetrahedral",
        2,
        "manual",
        10 * MM,
    )
    # Without the sizing set nothing of the engine's own sizing is switched on (M20.4c), no
    # repair (M20.9b), and
    # the run is the deterministic one.
    assert g["min_size"] == 1 * MM
    assert not g["capture_curvature"] and not g["capture_proximity"]
    assert not g["size_floor_from_defeature"]
    assert (g["repair"], g["deterministic"], g["threads"], g["algorithm_3d"]) == (
        "off",
        True,
        1,
        "delaunay",
    )
    controls = settings["sizing_controls"]
    assert [(c["kind"], c["entities"], c["element_size"]) for c in controls] == [
        ("face", [{"dim": 2, "tag": 3}, {"dim": 2, "tag": 4}], 2 * MM),
        ("edge", [{"dim": 1, "tag": 7}], 1 * MM),
    ]
    # A local size grows to the global size over (global - local) / 0.2, as before (ADR-045).
    assert all(c["growth_rate"] == pytest.approx(1.2) for c in controls)
    # A local size on bodies is ClearFEA's own field, inside the bodies only: the engine's body
    # control would grade it out into the bodies around.
    assert meshing.body_sizes(local) == [{"bodies": [1], "size": 4 * MM}]
    assert meshing.engine_settings(10 * MM, 1, (), {})["global_settings"]["min_size"] is None


def test_a_local_size_on_a_body_stays_inside_it(tmp_path: Path) -> None:
    """ClearFEA's field, not the engine's body control, which would grade into the other block."""
    step = two_blocks(tmp_path / "pair.step")
    importing.import_geometry(step, tmp_path / "import", None)
    topology = Topology.model_validate_json((tmp_path / "import" / "topology.json").read_bytes())

    def triangles(local: tuple[LocalSize, ...], name: str) -> dict[int, int]:
        out = mesh_geometry(
            step, topology, tmp_path / name, scaling=1.0, size=0.01, unit="mm", order=1, local=local
        )
        mesh = read_volume_mesh(out.mesh_path)
        return {face: len(entries) for face, entries in mesh.faces.items()}

    plain = triangles((), "plain")
    fine = triangles((LocalSize("bodies", (1,), 0.004, "4 mm"),), "fine")
    first = {f.tag for f in topology.faces if f.bodies == [1]}
    other = {f.tag for f in topology.faces if f.bodies == [2]}
    assert first and other
    # Every face of the first block is meshed finer; the other block is meshed as without it.
    assert all(fine[face] > 2 * plain[face] for face in first)
    assert {face: fine[face] for face in other} == {face: plain[face] for face in other}


def test_the_global_size_means_what_it_says(tmp_path: Path) -> None:
    """No size from the model's points: V-13's 40 mm wall meshed at 10 mm is cut into four along
    its thickness, as before the engine (with the engine's own setting it was cut into five)."""
    step = wall(tmp_path / "wall.step")
    importing.import_geometry(step, tmp_path / "import", None)
    topology = Topology.model_validate_json((tmp_path / "import" / "topology.json").read_bytes())
    out = mesh_geometry(
        step, topology, tmp_path / "mesh", scaling=1.0, size=0.01, unit="mm", order=1
    )
    positions = read_volume_mesh(out.mesh_path).positions
    xyz = [positions[k : k + 3] for k in range(0, len(positions), 3)]
    edge = sorted(round(x / MM, 6) for x, y, z in xyz if abs(y) < 1e-9 and abs(z) < 1e-9)
    assert edge == [0.0, 10.0, 20.0, 30.0, 40.0]


def test_a_local_size_on_a_long_edge_is_the_size_asked_for(tmp_path: Path) -> None:
    """A local size on a 400 mm edge is measured from enough of its points (ADR-223 item 6):
    2 mm gives segments of 2 mm along the whole edge, where the engine's own 100 samples let
    them grow to half as long again between its sample points."""
    step = long_bar(tmp_path / "bar.step")
    importing.import_geometry(step, tmp_path / "import", None)
    topology = Topology.model_validate_json((tmp_path / "import" / "topology.json").read_bytes())
    edge = next(
        e.tag
        for e in topology.edges
        if e.bbox[3] - e.bbox[0] > 0.39
        and max(map(abs, (e.bbox[1], e.bbox[2], e.bbox[4], e.bbox[5]))) < 1e-6
    )
    local = (LocalSize("edges", (edge,), 2 * MM, "2 mm"),)
    out = mesh_geometry(
        step,
        topology,
        tmp_path / "mesh",
        scaling=1.0,
        size=20 * MM,
        unit="mm",
        order=1,
        local=local,
    )
    mesh = read_volume_mesh(out.mesh_path)
    xs = sorted({round(mesh.positions[3 * n] / MM, 6) for n in mesh.edges[edge]})
    segments = [b - a for a, b in zip(xs, xs[1:], strict=False)]
    assert xs[0] == 0.0 and xs[-1] == 400.0
    assert max(segments) < 2.2, max(segments)
    assert sum(segments) / len(segments) < 2.1


def test_sampling_is_two_points_per_element_within_its_bounds() -> None:
    assert mesh_engine.sampling(0.4, 0.002) == mesh_engine.SAMPLING_MAX  # 401, held at 400
    assert mesh_engine.sampling(0.1, 0.002) == 101
    assert mesh_engine.sampling(0.01, 0.002) == mesh_engine.SAMPLING_MIN


def mesh_job(**changes: Any) -> dict[str, Any]:
    document: dict[str, Any] = {
        "source_path": "/job/model.step",
        "filename": "model.step",
        "settings": meshing.engine_settings(10 * MM, 2, (), importing.healing(1.0)),
        "out_dir": "/job/out",
        "mode": "mesh",
        "body_names": {"1": "Block"},
        "mesh_name": "mesh",
        "route": {"path": "ocp", "instanced": False},
        "max_tets_per_part": meshing.ENGINE_TETS_PER_BODY,
    }
    document.update(changes)
    return document


def with_settings(**changes: Any) -> dict[str, Any]:
    job = mesh_job()
    return mesh_job(settings={**job["settings"], **changes})


def with_global(**changes: Any) -> dict[str, Any]:
    job = mesh_job()
    settings = job["settings"]
    return mesh_job(
        settings={**settings, "global_settings": {**settings["global_settings"], **changes}}
    )


def test_the_mesh_job_the_adapter_writes_is_allowed(tmp_path: Path, imported: Any) -> None:
    allow.check_mesh_job(mesh_job())
    step, topology = imported
    written = meshing.write_job(
        step,
        topology,
        tmp_path / "job",
        tmp_path / "out",
        prepared=False,
        scaling=1.0,
        size=10 * MM,
        unit="mm",
        order=2,
        local=(LocalSize("faces", (1,), 2 * MM, "2 mm"),),
    )
    assert json.loads((tmp_path / "job" / "input.json").read_text()) == written
    assert written["settings"]["healing"] == importing.healing(1.0)


@pytest.mark.parametrize(
    ("document", "says"),
    [
        (mesh_job(extra=1), "does not take extra"),
        (mesh_job(mode="estimate"), "meshes only"),
        (mesh_job(filename="part.stl"), "Phase 2"),
        (mesh_job(filename="model.brep"), "Phase 1"),
        (mesh_job(route={"path": "ocp", "instanced": True}), "Phase 2"),
        (with_settings(inflation_controls=[{}]), "no inflation_controls"),
        (with_settings(body_methods=[{}]), "no body_methods"),
        (with_settings(connections={}), "no connections"),
        (with_settings(operations=[{}]), "no operations"),
        (with_settings(hex_methods=[{}]), "in a mesh that sweeps"),
        (with_global(element_type="hexahedral"), "never subdivided"),
        (with_global(element_type="surface_tri"), "Block A"),
        (with_global(wrap=True), "Phase 2"),
        (with_settings(sizing_controls=[{"kind": "vertex"}]), "no local size on a vertex"),
        (with_settings(sizing_controls=[{"kind": "face", "num_divisions": 4}]), "on edges only"),
        (with_settings(sizing_controls=[{"kind": "face", "named_selection": "s"}]), "M20.10d"),
        (
            with_settings(healing={**importing.healing(1.0), "large_assembly": "auto"}),
            "Phase 2",
        ),
    ],
)
def test_what_the_workbench_holds_back_is_refused_in_a_mesh_job(
    document: dict[str, Any], says: str
) -> None:
    with pytest.raises(allow.Refused) as refused:
        allow.check_mesh_job(document)
    assert says in refused.value.message


def test_a_prepared_model_is_the_one_brep_a_mesh_job_may_read() -> None:
    brep = with_settings(healing=preparing.prepared_healing())
    allow.check_mesh_job({**brep, "filename": "model.brep"}, prepared=True)
    with pytest.raises(allow.Refused):
        allow.check_mesh_job({**brep, "filename": "upload.brep"}, prepared=True)


# ---- through the engine -------------------------------------------------------------------------


def test_the_model_is_checked_twice_before_the_engine_meshes_it(
    imported: tuple[Path, Topology], tmp_path: Path
) -> None:
    step, topology = imported
    sink: list[dict[str, Any]] = []
    output = meshing.mesh_preparation(
        step,
        topology,
        tmp_path / "out",
        scaling=1.0,
        size=10 * MM,
        unit="mm",
        order=2,
        on_event=events_of(sink),
    )
    text = logged(sink)
    assert "Model verified against the preparation before meshing: 1 bodies, 7 faces" in text
    assert "Mesh hand-over verified: 1 bodies, 7 faces" in text
    assert output.result.elements > 100
    assert {p.name for p in (tmp_path / "out").iterdir()} == {
        "engine",
        "mesh.bin",
        "display.bin",
        "quality.bin",
    }
    # Each element's quality, element by element as mesh.bin holds them (M20.9c).
    quality = (tmp_path / "out" / "quality.bin").read_bytes()
    assert quality[:4] == b"CFMQ"
    assert int.from_bytes(quality[8:12], "little") == output.result.elements
    # The engine's own solver deck is never on the path to a run (SPEC 4.9).
    assert not list((tmp_path / "out").rglob("*.inp"))


def test_the_same_job_gives_the_same_mesh(
    imported: tuple[Path, Topology], tmp_path: Path, cold_children: None
) -> None:
    step, topology = imported
    local = (LocalSize("faces", (7,), 3 * MM, "3 mm"),)
    made = [
        mesh_geometry(
            step,
            topology,
            tmp_path / f"run-{k}",
            scaling=1.0,
            size=8 * MM,
            unit="mm",
            order=2,
            local=local,
        )
        for k in (1, 2)
    ]
    assert made[0].mesh_path.read_bytes() == made[1].mesh_path.read_bytes()
    assert made[0].display_path.read_bytes() == made[1].display_path.read_bytes()
    assert made[0].result == made[1].result


def drifted(topology: Topology, tag: int) -> Topology:
    """``topology`` with face ``tag`` 1 mm away from where it is."""
    faces = [
        f.model_copy(update={"centroid": [f.centroid[0] + 1 * MM, *f.centroid[1:]]})
        if f.tag == tag
        else f
        for f in topology.faces
    ]
    return topology.model_copy(update={"faces": faces})


@pytest.fixture(scope="module")
def sewn(tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, Topology]:
    """A file of surfaces that its import sewed into a solid: Gmsh alone cannot read it as the
    engine did, so only the engine's own read of it is checked."""
    root = tmp_path_factory.mktemp("sewn")
    step = _write(root / "surfaces.step", surface_box)
    importing.import_geometry(step, root / "import", None, options=SEW)
    return step, Topology.model_validate_json((root / "import" / "topology.json").read_bytes())


def test_the_engine_s_own_read_is_checked_before_it_meshes(
    sewn: tuple[Path, Topology], tmp_path: Path
) -> None:
    step, topology = sewn
    sink: list[dict[str, Any]] = []
    made = mesh_geometry(
        step, topology, tmp_path / "ok", scaling=1.0, size=10 * MM, unit="mm", order=1
    )
    assert made.result.elements > 0
    with pytest.raises(MeshFailure) as failure:
        meshing.mesh_preparation(
            step,
            drifted(topology, 1),
            tmp_path / "moved",
            scaling=1.0,
            size=10 * MM,
            unit="mm",
            order=1,
            on_event=events_of(sink),
        )
    assert (failure.value.category, failure.value.cause) == ("platform_fault", "topology_mismatch")
    assert "only the engine's read of it is checked" in logged(sink)
    assert not (tmp_path / "moved" / "engine" / "out" / "mesh.msh").exists()


def test_a_geometry_imported_before_the_engine_that_reads_otherwise_says_upload_again(
    sewn: tuple[Path, Topology], tmp_path: Path
) -> None:
    """ADR-210 reading 7: a platform fault, counting no time, with its words."""
    step, topology = sewn
    software = topology.software.model_copy(update={"kernel": None})
    earlier = drifted(topology, 1).model_copy(update={"software": software})
    with pytest.raises(MeshFailure) as failure:
        mesh_geometry(step, earlier, tmp_path, scaling=1.0, size=10 * MM, unit="mm", order=1)
    assert (failure.value.category, failure.value.cause) == (
        "platform_fault",
        "imported_before_engine",
    )
    assert failure.value.message == (
        "This geometry was imported by an earlier version of the workbench; upload the file again."
    )


def test_a_geometry_imported_before_the_engine_that_reads_the_same_meshes(
    imported: tuple[Path, Topology], tmp_path: Path
) -> None:
    step, topology = imported
    software = topology.software.model_copy(update={"kernel": None})
    earlier = topology.model_copy(update={"software": software})
    made = mesh_geometry(step, earlier, tmp_path, scaling=1.0, size=LINEAR, unit="mm", order=1)
    assert made.result.elements > 0


def test_a_tampered_mesh_hand_over_fails_as_a_platform_fault(
    imported: tuple[Path, Topology], tmp_path: Path
) -> None:
    step, topology = imported
    job = tmp_path / "job"
    meshing.mesh_preparation(
        step, topology, tmp_path / "out", scaling=1.0, size=LINEAR, unit="mm", order=1, job_dir=job
    )
    # The engine's mesh is read again against a topology whose face 1 is somewhere else.
    moved = json.loads((job / "topology.json").read_text())
    for face in moved["faces"]:
        if face["tag"] == 1:
            face["bbox"] = [v + 0.5 for v in face["bbox"]]
    (job / "topology.json").write_text(json.dumps(moved))
    outcome = child.run(meshing.FINISH, job, on_event=lambda event: None)
    failure = meshing._finish_failure(outcome)
    assert isinstance(failure, MeshFailure)
    assert (failure.category, failure.cause) == ("platform_fault", "handover_mismatch")
    assert "nodes of face 1 lie outside it" in failure.message


def test_a_mesh_that_does_not_hold_the_preparation_is_named_where_it_differs(
    imported: tuple[Path, Topology], tmp_path: Path
) -> None:
    step, topology = imported
    made = mesh_geometry(step, topology, tmp_path, scaling=1.0, size=LINEAR, unit="mm", order=1)
    mesh = read_volume_mesh(made.mesh_path)
    assert mesh_mismatches(mesh, topology) == []

    def moved_node(mesh: VolumeMesh) -> VolumeMesh:
        node = mesh.edges[1][0]
        positions = list(mesh.positions)
        positions[3 * node] += 1.0
        return replace(mesh, positions=positions)

    lost_face = replace(mesh, faces={t: e for t, e in mesh.faces.items() if t != 3})
    empty_face = replace(mesh, faces={**mesh.faces, 3: []})
    other_body = topology.model_copy(
        update={
            "faces": [
                f.model_copy(update={"bodies": [2]}) if f.tag == 4 else f for f in topology.faces
            ]
        }
    )
    assert (
        "faces [1, 2, 4, 5, 6, 7] where the preparation has"
        in mesh_mismatches(lost_face, topology)[0]
    )
    assert mesh_mismatches(empty_face, topology) == ["face 3 has no surface elements"]
    assert "nodes of edge 1 lie outside it" in mesh_mismatches(moved_node(mesh), topology)[0]
    assert mesh_mismatches(mesh, other_body) == ["face 4 lies on elements of bodies [1]"]


def test_the_hand_over_allows_what_real_files_do_and_nothing_more(
    imported: tuple[Path, Topology], tmp_path: Path
) -> None:
    """ADR-244: an edge of no length, which topology.json leaves out, may stand in the engine's
    mesh without nodes; a node may lie outside its entity's box by up to BOX_TOLERANCE of the
    model's size, where a vertex lies off its curve's end or a general surface's box is short."""
    from clearfea_worker.prep.mesh_finish import BOX_TOLERANCE

    step, topology = imported
    made = mesh_geometry(step, topology, tmp_path, scaling=1.0, size=LINEAR, unit="mm", order=1)
    mesh = read_volume_mesh(made.mesh_path)
    spare = max(mesh.edges) + 1
    degenerate = replace(mesh, edges={**mesh.edges, spare: []})
    assert mesh_mismatches(degenerate, topology) == []
    extra = replace(mesh, edges={**mesh.edges, spare: list(mesh.edges[1][:2])})
    assert mesh_mismatches(extra, topology)[0].startswith("edges [1, 2")
    assert str(spare) in mesh_mismatches(extra, topology)[0]
    emptied = replace(mesh, edges={**mesh.edges, 1: []})
    assert mesh_mismatches(emptied, topology) == ["edge 1 has no segments"]

    edge = next(e for e in topology.edges or [] if e.tag == 1)
    end = mesh.edges[1][0]

    def off_its_vertex(fraction: float) -> VolumeMesh:
        """The edge's end node moved outward along x, past its box by ``fraction`` of the size."""
        positions = list(mesh.positions)
        x = positions[3 * end]
        beyond = edge.bbox[3] if abs(x - edge.bbox[3]) < abs(x - edge.bbox[0]) else edge.bbox[0]
        outward = 1.0 if beyond == edge.bbox[3] else -1.0
        positions[3 * end] = beyond + outward * fraction * topology.size
        return replace(mesh, positions=positions)

    assert BOX_TOLERANCE == 1e-3
    assert not any("edge 1" in p for p in mesh_mismatches(off_its_vertex(0.5e-3), topology))
    assert "nodes of edge 1 lie outside it" in mesh_mismatches(off_its_vertex(2e-3), topology)[0]


# ---- the independent read of a STEP file, on the solids (M20.23, ADR-244) ---------------------


def with_face_split(topology: Topology, tag: int) -> Topology:
    """``topology`` with face ``tag`` cut in two halves: the same volume, area and centroid, but a
    face more, which the two translators never gave a body on the pilot models."""
    face = next(f for f in topology.faces if f.tag == tag)
    new = max(f.tag for f in topology.faces) + 1
    half = face.area / 2
    faces = [f for f in topology.faces if f.tag != tag] + [
        face.model_copy(update={"area": half}),
        face.model_copy(update={"tag": new, "area": half}),
    ]
    bodies = [
        b.model_copy(update={"faces": [*b.faces, new]}) if tag in b.faces else b
        for b in topology.bodies
    ]
    return topology.model_copy(update={"faces": faces, "bodies": bodies})


def with_face_nudged(topology: Topology, tag: int) -> Topology:
    """``topology`` with face ``tag`` larger by half of SOLID_AREA_TOLERANCE of its body's area,
    as one STEP translator may place a shared edge otherwise than another: the solid is within
    its fractions, the face is not within 1e-9."""
    body = next(b for b in topology.bodies if tag in b.faces)
    nudge = (
        0.5
        * mesh_engine.SOLID_AREA_TOLERANCE
        * sum(f.area for f in topology.faces if f.tag in body.faces)
    )
    return topology.model_copy(
        update={
            "faces": [
                f.model_copy(update={"area": f.area + nudge}) if f.tag == tag else f
                for f in topology.faces
            ]
        }
    )


def test_two_reads_of_one_solid_agree_however_its_faces_are_placed_but_not_counted(
    imported: tuple[Path, Topology],
) -> None:
    """A face whose area differs within the solid's fractions passes; a face more or fewer is
    refused: the pilot models' two reads never differed in faces per body, a feature lost does."""
    _, topology = imported
    assert mesh_engine.solid_mismatch(topology, topology) == []
    nudged = with_face_nudged(topology, 7)
    assert mesh_engine.solid_mismatch(topology, nudged) == []
    # Face by face, the same change is a different model.
    assert meshing_mismatch(topology, nudged) != []
    body = next(b for b in topology.bodies if 7 in b.faces)
    assert mesh_engine.solid_mismatch(topology, with_face_split(topology, 7)) == [body.tag]


def meshing_mismatch(reference: Topology, current: Topology) -> list[int]:
    from clearfea_worker.meshing.mesher import topology_mismatch

    return topology_mismatch(reference, current)


@pytest.mark.parametrize(
    ("change", "inside"),
    [
        ({"volume": 1 + 0.9e-3}, True),
        ({"volume": 1 + 1.1e-3}, False),
        ({"area": 1 + 0.9e-3}, True),
        ({"area": 1 + 1.1e-3}, False),
        ({"centroid": 0.9e-4}, True),
        ({"centroid": 1.1e-4}, False),
    ],
)
def test_a_solid_is_held_within_its_stated_fractions(
    imported: tuple[Path, Topology], change: dict[str, float], inside: bool
) -> None:
    """SOLID_VOLUME_TOLERANCE, SOLID_AREA_TOLERANCE (of the body's own) and
    SOLID_CENTROID_TOLERANCE (of the model's size), each on its own."""
    _, topology = imported
    current = topology
    if "volume" in change:
        current = current.model_copy(
            update={
                "bodies": [
                    b.model_copy(update={"volume": b.volume * change["volume"]})
                    for b in topology.bodies
                ]
            }
        )
    else:
        factor = change.get("area", 1.0)
        shift = change.get("centroid", 0.0) * topology.size
        current = current.model_copy(
            update={
                "faces": [
                    f.model_copy(
                        update={
                            "area": f.area * factor,
                            "centroid": [f.centroid[0] + shift, *f.centroid[1:]],
                        }
                    )
                    for f in topology.faces
                ]
            }
        )
    assert (mesh_engine.solid_mismatch(topology, current) == []) is inside
    lost = topology.model_copy(update={"bodies": []})
    assert mesh_engine.solid_mismatch(topology, lost) == [topology.bodies[0].tag]


def test_a_different_body_in_the_step_file_is_refused_by_the_independent_read(
    imported: tuple[Path, Topology], tmp_path: Path
) -> None:
    """The geometry's STEP file replaced by a block whose hole is 22 mm across, not 20 mm: 1.4 %
    more volume taken out. Gmsh's own read refuses it before the engine reads it."""
    _, topology = imported
    other = block_with_hole_of(tmp_path / "other.step", 11)
    sink: list[dict[str, Any]] = []
    with pytest.raises(MeshFailure) as failure:
        meshing.mesh_preparation(
            other,
            topology,
            tmp_path / "out",
            scaling=1.0,
            size=10 * MM,
            unit="mm",
            order=1,
            on_event=events_of(sink),
        )
    assert (failure.value.category, failure.value.cause) == ("platform_fault", "topology_mismatch")
    assert failure.value.message.startswith("The solids of bodies [1] differ from topology.json")


def test_a_difference_the_solids_keep_is_refused_by_the_engine_s_own_read(
    imported: tuple[Path, Topology], tmp_path: Path
) -> None:
    """What the independent read of a STEP file no longer sees (ADR-244): a hole 20.1 mm across
    in place of 20 mm takes out 6.7e-4 more of the volume, and the wall it adds is nearly the area
    the two ends lose, so the solid is within its fractions. The engine's own read, face by face
    at 1e-9 against topology.json, still refuses it before anything is meshed."""
    step, topology = imported
    other = block_with_hole_of(tmp_path / "other.step", 10.05)
    importing.import_geometry(other, tmp_path / "import", None)
    read = Topology.model_validate_json((tmp_path / "import" / "topology.json").read_bytes())
    assert mesh_engine.solid_mismatch(topology, read) == []
    with pytest.raises(MeshFailure) as failure:
        meshing.mesh_preparation(
            other, topology, tmp_path / "out", scaling=1.0, size=10 * MM, unit="mm", order=1
        )
    assert (failure.value.category, failure.value.cause) == ("platform_fault", "topology_mismatch")
    assert "The model read for meshing differs" in failure.value.message
    assert not (tmp_path / "out" / "engine" / "out" / "mesh.msh").exists()


def test_a_prepared_model_s_brep_file_is_still_compared_face_by_face(
    imported: tuple[Path, Topology], tmp_path: Path
) -> None:
    """Both readers take a BREP file as written, so its read is compared as before, every face
    and edge within 1e-9; a STEP file's read is compared on its solids."""
    step, topology = imported
    kind, wrong = mesh_engine.independent_read(step, 1.0, with_face_nudged(topology, 7))
    assert (kind, wrong) == ("bodies", [])
    import gmsh

    brep = tmp_path / "model.brep"
    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.option.setString("Geometry.OCCTargetUnit", "M")
        gmsh.model.occ.importShapes(str(step))
        gmsh.model.occ.synchronize()
        gmsh.write(str(brep))
    finally:
        gmsh.finalize()
    assert mesh_engine.independent_read(brep, 1.0, topology) == ("faces", [])
    kind, wrong = mesh_engine.independent_read(brep, 1.0, with_face_nudged(topology, 7))
    assert kind == "faces" and wrong


def test_a_prepared_model_is_meshed_from_its_brep_file(
    imported: tuple[Path, Topology], tmp_path: Path
) -> None:
    """A preparation a recipe made (M20.3b) is meshed from its model.brep, not the STEP file:
    a block split in two at x = 25 mm meshes as two bodies with the preparation's faces."""
    step, topology = imported
    body = topology.bodies[0]
    assert body.fingerprint is not None
    recipe = {
        "version": 1,
        "steps": [
            {
                "id": "split-1",
                "kind": "split",
                "body": {
                    "tag": body.tag,
                    "fingerprint": {
                        "centre": body.fingerprint.centre,
                        "size": body.fingerprint.size,
                        "type": "solid",
                    },
                },
                "point": [25 * MM, 0.0, 0.0],
                "normal": [1.0, 0.0, 0.0],
                "keep": "both",
            }
        ],
    }
    made = preparing.prepare_geometry(step, tmp_path / "prepared", None, recipe)
    assert made.model_path is not None and made.topology_path is not None
    prepared = Topology.model_validate_json(made.topology_path.read_bytes())
    assert len(prepared.bodies) == 2
    sink: list[dict[str, Any]] = []
    output = meshing.mesh_preparation(
        made.model_path,
        prepared,
        tmp_path / "mesh",
        prepared=True,
        scaling=1.0,
        size=10 * MM,
        unit="mm",
        order=2,
        on_event=events_of(sink),
    )
    mesh = read_volume_mesh(output.mesh_path)
    assert set(mesh.bodies) == {b.tag for b in prepared.bodies}
    assert set(mesh.faces) == {f.tag for f in prepared.faces}
    assert "Model verified against the preparation before meshing: 2 bodies" in logged(sink)
    engine_input = json.loads((tmp_path / "mesh" / "engine" / "input.json").read_text())
    assert engine_input["filename"] == "model.brep"
    assert engine_input["settings"]["healing"] == preparing.prepared_healing()


@pytest.mark.parametrize(
    ("error", "category", "cause"),
    [
        ({"error": "PreparationMismatch: faces [1]"}, "platform_fault", "topology_mismatch"),
        ({"error": "Volume meshing failed: PLC error"}, "user_fault", "mesher_failed"),
        (
            {"error": "over", "part_cap": [{"name": "Block", "estimate": 2e6}]},
            "user_fault",
            "mesh_too_large",
        ),
        ({"error": "KeyError: 'tags'"}, "platform_fault", "engine_error"),
        ({}, "platform_fault", "engine_crashed"),
        (
            {"error": "x", "category": "platform_fault", "cause": "topology_mismatch"},
            "platform_fault",
            "topology_mismatch",
        ),
    ],
)
def test_the_engine_s_failures_are_told_apart(
    imported: tuple[Path, Topology], error: dict[str, Any], category: str, cause: str
) -> None:
    _, topology = imported
    outcome = child.Outcome(returncode=2, error={"event": "error", **error} if error else None)
    failure = meshing._engine_failure(outcome, topology, "10 mm")
    assert (getattr(failure, "category", "platform_fault"), failure.cause) == (category, cause)


def test_a_refusal_names_where_the_mesher_stopped(
    imported: tuple[Path, Topology], tmp_path: Path
) -> None:
    """The engine's two errors that name a place (M20.32, ADR-259): the faces whose surface meshes
    overlap, and the body and the point where elements came out flat. The cause stays
    ``mesher_failed``; words that name no place of this model keep the refusal as it was."""
    _, topology = imported
    # Two faces that share an edge, and two that share none.
    pairs = {(a, b) for e in topology.edges or [] for a in e.faces for b in e.faces if a < b}
    one, two = min(pairs)
    tags = sorted(f.tag for f in topology.faces)
    far = next((a, b) for a in tags for b in tags if a < b and (a, b) not in pairs)
    body = topology.bodies[0].tag
    plain = meshing._engine_failure(
        child.Outcome(returncode=2, error={"event": "error", "error": "PLC error"}),
        topology,
        "10 mm",
    )
    (tmp_path / meshing.MESH_INPUT).write_text(json.dumps({"unit": "mm"}))

    def refusal(text: str) -> str:
        outcome = child.Outcome(returncode=2, error={"event": "error", "error": text})
        failure = meshing._engine_failure(outcome, topology, "10 mm", tmp_path)
        assert (failure.category, failure.cause) == ("user_fault", "mesher_failed")
        return failure.message

    overlap = "Volume meshing failed: Invalid boundary mesh (overlapping facets) on"
    both = refusal(f"{overlap} surface {two} surface {one}")
    assert f"the surface meshes of faces {one} and {two} overlap where they meet" in both
    assert "mesh size of 10 mm" in both and "CAD system" in both
    apart = refusal(f"{overlap} surface {far[0]} surface {far[1]}")
    assert f"the surface meshes of faces {far[0]} and {far[1]} cross each other" in apart
    assert f"the surface mesh of face {one} overlaps itself" in refusal(f"{overlap} surface {one}")
    flat = refusal(
        f"2 tetrahedra have zero volume (degenerate flat element 206114 in volume {body} at "
        "(-0.00487327, -0.015728, -0.0203278)); CalculiX would reject the deck"
    )
    assert f"2 elements come out flat, with no volume, in body {body} near" in flat
    assert "(-4.873, -15.73, -20.33) mm" in flat
    single = refusal(
        "1 tetrahedron has zero volume (degenerate flat element 7 in volume "
        f"{body} at (0, 0.01, 0))"
    )
    assert f"1 element comes out flat, with no volume, in body {body} near" in single
    assert "(0, 10, 0) mm" in single
    # A face or a body the model does not have, or no place at all: the refusal as it was.
    assert refusal(f"{overlap} surface 99999") == plain.message
    assert (
        refusal(
            "3 tetrahedra have zero volume (degenerate flat element 7 in volume 99999 at (0, 0, 0))"
        )
        == plain.message
    )
    assert meshing.failed_place("Volume meshing failed: PLC error", topology, "mm") is None
