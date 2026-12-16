# SPDX-License-Identifier: AGPL-3.0-or-later
"""A file whose faces leave a small gap is imported, and one whose gap is wide is refused as the
file's own fault (M20.45, ADR-281).

Where a face's boundary in a STEP file does not close next to a point at which its surface
narrows to nothing (a sphere's pole, a spline surface with a side drawn together), OpenCASCADE's
reader closes it with a degenerated edge: an edge of no length in space, whose curve on the face
still runs across the gap, and whose vertex's tolerance it widens to cover the gap. The engine's
hand-over measured every degenerated edge as nothing and Gmsh measured its curve, so such a file
stopped as a fault of ClearFEA ("handover_mismatch"); four real files did (NIST ctc_05 and
stc_07, two pilot models).

The test model is a sphere's octant of radius 20 mm, written by OpenCASCADE without the curves
of its edges on its faces, with the pole's point moved off the sphere by ``g`` along x: the
reader closes that gap at the pole. Its volume by hand is pi R^3 / 6.
"""

import math
import re
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.geometry.importer import GAP_ROUND_OFF, ImportFailure
from clearfea_worker.prep import finish, importing, kernel_facts, meshing
from clearfea_worker.prep.sizing import Sizing
from clearfea_worker.spec.geometry_schema import Topology

R = 20.0
#: The octant's volume by hand, mm³.
OCTANT = math.pi * R**3 / 6
MM3 = 1e-9
#: Gaps, mm: well within the limit, either side of it, and well past it. The octant's size, the
#: diagonal of its box, is 20 sqrt(3) = 34.6 mm, so the limit is 0.0346 mm.
SMALL, BELOW, ABOVE, WIDE = 0.01, 0.025, 0.045, 0.2


def _octant(path: Path, gap: float | None, box: bool = False) -> Path:
    """The octant, written without the curves on its faces; with ``gap``, its pole's point moved
    off the sphere by that much along x. ``box``: with a 20 mm square block under it, touching
    its flat face at z = 0, as a second body."""
    from OCP.BRep import BRep_Builder
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox, BRepPrimAPI_MakeSphere
    from OCP.gp import gp_Pnt
    from OCP.Interface import Interface_Static
    from OCP.STEPControl import STEPControl_AsIs, STEPControl_Writer
    from OCP.TopoDS import TopoDS_Compound

    shape = BRepPrimAPI_MakeSphere(R, 0.0, math.pi / 2, math.pi / 2).Shape()
    if box:
        builder, compound = BRep_Builder(), TopoDS_Compound()
        builder.MakeCompound(compound)
        builder.Add(compound, shape)
        builder.Add(compound, BRepPrimAPI_MakeBox(gp_Pnt(0, 0, -10), 20.0, 20.0, 10.0).Shape())
        shape = compound
    writer = STEPControl_Writer()  # defines the writer's parameters, at its first use
    mode = Interface_Static.IVal_s("write.surfacecurve.mode")
    assert Interface_Static.SetIVal_s("write.surfacecurve.mode", 0)
    try:
        writer.Transfer(shape, STEPControl_AsIs)
        writer.Write(str(path))
    finally:
        Interface_Static.SetIVal_s("write.surfacecurve.mode", mode)
    if gap is None:
        return path
    text = path.read_text()
    poles = [
        m
        for m in re.finditer(r"#(\d+) = CARTESIAN_POINT\('',\(([^)]*)\)\);", text)
        if len(xyz := [float(v) for v in m.group(2).split(",")]) == 3
        and math.dist(xyz, (0.0, 0.0, R)) < 1e-9
    ]
    assert len(poles) == 1, "the pole's point"
    moved = f"#{poles[0].group(1)} = CARTESIAN_POINT('',({gap!r},0.,{R!r}));"
    path.write_text(text.replace(poles[0].group(0), moved))
    return path


def _read(path: Path) -> Any:
    from mesh0_mesher.geometry_kernel import shapes

    return shapes.read_step(str(path))


@pytest.fixture(scope="module")
def folder(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return tmp_path_factory.mktemp("faces-that-do-not-close")


@pytest.fixture(scope="module")
def small(folder: Path) -> Path:
    return _octant(folder / "small.step", SMALL)


@pytest.fixture(scope="module")
def imported(small: Path, folder: Path) -> Topology:
    importing.import_geometry(small, folder / "small", None)
    return Topology.model_validate_json((folder / "small" / "topology.json").read_bytes())


def test_the_reader_closes_the_gap_with_a_degenerated_edge_that_has_a_length(small: Path) -> None:
    """The model the test stands on: the octant is valid and closed, its pole edge is
    degenerated, and that edge's curve on the sphere runs across the gap."""
    from OCP.BRep import BRep_Tool
    from OCP.BRepCheck import BRepCheck_Analyzer

    from mesh0_mesher.geometry_kernel import _ocp as K
    from mesh0_mesher.geometry_kernel import shapes

    shape = _read(small)
    assert BRepCheck_Analyzer(shape).IsValid()
    assert shapes.mass_properties(shape, 3)["mass"] == pytest.approx(OCTANT, rel=1e-6)
    pole = [K.as_edge(e) for e in shapes.subshapes(shape, "edge")]
    pole = [e for e in pole if BRep_Tool.Degenerated_s(e)]
    assert len(pole) == 1
    assert shapes.mass_properties(pole[0], 1)["mass"] > SMALL
    vertex = K.as_vertex(shapes.subshapes(pole[0], "vertex")[0])
    assert BRep_Tool.Tolerance_s(vertex) >= SMALL


def test_the_hand_over_measures_a_gap_edge_by_its_curve_and_a_pole_edge_as_nothing(
    small: Path, folder: Path
) -> None:
    """The engine's named fix (M20.45): a degenerated edge longer than the comparison's
    round-off is measured as Gmsh measures it, one at or below it as before."""
    from OCP.BRep import BRep_Tool

    from mesh0_mesher.geometry_kernel import _ocp as K
    from mesh0_mesher.geometry_kernel import handoff, shapes

    for path, gap in ((small, True), (_octant(folder / "closed.step", None), False)):
        shape = _read(path)
        box = shapes.bbox(shape)
        diagonal = math.dist(box[:3], box[3:])
        (edge,) = [
            e for e in shapes.subshapes(shape, "edge") if BRep_Tool.Degenerated_s(K.as_edge(e))
        ]
        length, centre = handoff._kernel_measure(edge, 1, 1e-12 * diagonal, 1e-9 * diagonal)
        if gap:
            assert length == shapes.mass_properties(edge, 1)["mass"] > 1e-9 * diagonal
        else:
            assert (length, centre) == (0.0, pytest.approx([0.0, 0.0, R], abs=1e-9))


def test_gaps_are_measured_against_the_model_size(folder: Path) -> None:
    """`kernel_facts.gaps`: how far the gap edge's curve reaches from its vertex, as a share of
    the model's size, either side of `GAP_LIMIT`; none in the closed octant."""
    assert kernel_facts.gaps(_read(_octant(folder / "closed.step", None))).count == 0
    size = R * math.sqrt(3)
    for gap in (SMALL, BELOW, ABOVE, WIDE):
        found = kernel_facts.gaps(_read(_octant(folder / f"gap-{gap}.step", gap)))
        assert found.count == 1
        assert found.widest == pytest.approx(gap, rel=0.05)
        assert found.size == pytest.approx(size, rel=1e-3)
        assert found.at == pytest.approx((gap, 0.0, R), abs=1e-9)
        assert (found.widest / found.size > kernel_facts.GAP_LIMIT) == (gap > BELOW)


def test_a_file_with_a_small_gap_is_imported_whole(imported: Topology) -> None:
    """The octant is imported (it stopped as a fault of ClearFEA before M20.45) with its volume
    by hand; the gap edge is left out of the topology and of the small-edge row, and the
    tolerance row says that the reader closed a gap."""
    (body,) = imported.bodies
    assert body.volume == pytest.approx(OCTANT * MM3, rel=1e-6)
    assert len(imported.faces) == 4
    # Three arcs and three straight edges; no edge at the pole.
    assert sorted(round(e.length * 1e3, 3) for e in imported.edges or []) == pytest.approx(
        [20.0] * 3 + [31.406, 31.416, 31.416], abs=0.01
    )
    assert imported.check is not None
    assert not imported.check.blocked
    tags = {e.tag for e in imported.edges or []}
    rows = {row.check: row for row in imported.check.checks}
    assert all(set(item.edges) <= tags for item in rows["small_edges"].items)
    assert rows["small_edges"].count == 0
    # Nor does the small-feature list name it: the panel could not show it.
    assert all(f.tag in tags for f in imported.small_features or [] if f.kind == "short_edge")
    note = rows["tolerance"].note or ""
    assert "did not quite close at 1 point" in note
    assert "0.029 % of the model's size" in note


def test_a_file_with_a_small_gap_is_meshed_with_its_volume(
    small: Path, imported: Topology, folder: Path
) -> None:
    """The mesh of the octant: every check of the mesh job passes, and its volume is the
    geometry's within the mesh volume check's limit."""
    mesh = meshing.mesh_preparation(
        small,
        imported,
        folder / "small-mesh",
        scaling=imported.scaling,
        unit="mm",
        size=None,
        order=2,
        sizing=Sizing(),
    )
    (body,) = mesh.result.quality.bodies or []
    assert body.volume_error is not None
    assert abs(body.volume_error) < 1e-5
    assert mesh.result.quality.gate.verdict != "fail"


def test_a_file_with_a_wide_gap_is_refused_as_the_files_own(folder: Path) -> None:
    """A gap past `GAP_LIMIT` refuses the import, saying where, how wide and what to do."""
    with pytest.raises(ImportFailure) as refused:
        importing.import_geometry(_octant(folder / "wide.step", WIDE), folder / "wide", None)
    assert refused.value.cause == finish.GAP_CAUSE == "faces_do_not_close"
    words = refused.value.message
    assert "near (0.2, 0, 20) mm" in words
    assert "a gap of 0.2 mm, 0.577 % of the model's size" in words
    assert "up to 0.1 % of the model's size" in words
    assert "upload it again" in words


def test_an_assembly_with_a_wide_gap_is_refused_by_its_imprint(folder: Path) -> None:
    """An import of two bodies or more is imprinted (M20.26), and the imprint's child refuses
    the gap as the file's fault: that is passed on, not taken as the imprint failing."""
    events: list[dict[str, Any]] = []
    step = _octant(folder / "assembly.step", WIDE, box=True)
    with pytest.raises(ImportFailure) as refused:
        importing.import_geometry(step, folder / "assembly", None, on_event=events.append)
    assert refused.value.cause == finish.GAP_CAUSE
    assert not any("could not be imprinted" in str(e.get("text")) for e in events)
    assert finish.GAP_CAUSE in importing.FILE_FAULTS


def test_the_words_of_a_refusal() -> None:
    """Coordinates to a millionth of the model's size, in the file's unit; several gaps named
    by the widest."""
    words = finish.gap_words(3, 2e-3, (0.1 + 1e-12, -1e-13, 0.25), 2e-3 / 0.5, "mm")
    assert "near (100, 0, 250) mm" in words
    assert "a gap of 2 mm, 0.4 % of the model's size (the widest of 3 such gaps)" in words
    inches = finish.gap_words(1, 0.0254, (0.0254, 0.0, 0.0), 0.0254 / 2.0, "in")
    assert "near (1, 0, 0) in" in inches
    assert "a gap of 1 in, 1.27 % of the model's size." in inches
    # Just past the line the share is not rounded down onto it.
    past = finish.gap_words(1, 1.04e-3, (0.0, 0.0, 0.0), 1.04e-3, "mm")
    assert "1.04 mm, 0.104 % of the model's size." in past


def test_a_gap_that_cannot_be_evaluated_reaches_its_vertexs_tolerance(
    small: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """An edge whose curve OpenCASCADE cannot evaluate on its face is not passed as no gap: it
    is taken to reach as far as its vertex's tolerance, which the reader widened over the gap."""

    def fails(*_: Any) -> float:
        raise RuntimeError("cannot evaluate")

    monkeypatch.setattr(kernel_facts, "_reach", fails)
    found = kernel_facts.gaps(_read(small))
    assert found.count == 1
    assert found.widest >= SMALL * 0.95


def test_a_round_off_apex_is_not_said() -> None:
    """A gap under `GAP_NOTED` of the model's size (a cone's apex written to the file's own
    precision) is not said on the tolerance row; a wider one is."""
    from clearfea_worker.prep import report

    def note(share: float) -> str:
        facts = report.KernelFacts(1e-7, 0, gaps=16, gap=share, gap_share=share)
        return report._tolerance(facts).note or ""

    assert "did not quite close" not in note(1.4e-8)
    assert "did not quite close at 16 points" in note(2e-6)


def test_the_import_line_is_where_the_mesh_job_stops() -> None:
    """A gap the import takes must not stop the mesh job's box check (ADR-281): past 0.1 % of
    the size every mesh of the octant is refused as a hand-over fault."""
    from clearfea_worker.prep import mesh_finish

    assert kernel_facts.GAP_LIMIT <= mesh_finish.BOX_TOLERANCE


def test_the_round_off_is_the_hand_overs() -> None:
    from clearfea_worker.prep import handover

    assert GAP_ROUND_OFF == handover.RTOL
