# SPDX-License-Identifier: AGPL-3.0-or-later
"""Bodies the import's imprint cuts keep their hex sweep, and the Imprint and Share steps take
bodies that meet exactly (M20.54, ADR-300).

Where another body meets a body over a part of a face, the import cuts that face (M20.26,
ADR-253), and the engine's sweep of the body from one end face to the other is refused: its ends
are divided differently, or a wall carries a line of the cut. Automatic now sweeps such a body
through its plane section along an axis on whose levels every line of the cut lies
(`prep.sweeping.from_section`), with a level that holds no cap face where a line lies between
the body's own (`prep.levelled`). The Imprint and Share steps find a gap where the import finds
it, by where the faces two bodies share lie against the bodies as read, in place of a volume rule
that the kernel's round-off on a curved body broke (acceptance case A).
"""

import subprocess
import sys
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from clearfea_worker.meshing.volume import C3D20, read_volume_mesh
from clearfea_worker.prep import importing, levelled, meshing, preparing, sweeping
from clearfea_worker.prep.sweeping import Methods
from clearfea_worker.spec.geometry_schema import Topology

from .step_models import block_over_plate_edge, cylinder_on_saddle

MM = 1e-3
ROOT = Path(__file__).resolve().parents[2]
SADDLE_VESSEL = ROOT / "packages" / "spec" / "samples" / "saddle-vessel" / "saddle-vessel.step"
CASE_A = ROOT / "verification" / "acceptance" / "A-nozzle-on-shell" / "geometry.py"


# ---- levels and ends (pure) ----------------------------------------------------------------------


def test_a_position_between_the_levels_becomes_one_level() -> None:
    tol = 1e-6
    # Two vertices a round-off apart are one level; vertices at a level add none.
    positions = np.array([0.0, 40.0, 40.0 + 1e-6, 60.0, 100.0, 100.0 - 1e-6])
    assert levelled.off_levels(positions, np.array([0.0, 100.0]), tol) == pytest.approx(
        [40.0 + 0.5e-6, 60.0]
    )
    assert levelled.off_levels(positions, np.array([0.0, 40.0, 60.0, 100.0]), tol) == []
    assert levelled.off_levels(np.array([]), np.array([0.0, 1.0]), tol) == []


def test_levels_of_no_face_go_in_order_among_the_caps() -> None:
    report = {
        "axis": [1.0, 0.0, 0.0],
        "cap_levels": [
            {"position": 0.0, "faces_down": [1], "faces_up": []},
            {"position": 100.0, "faces_down": [], "faces_up": [2]},
        ],
    }
    out = levelled.with_levels(report, [60.0, 40.0])
    assert [r["position"] for r in out["cap_levels"]] == [0.0, 40.0, 60.0, 100.0]
    assert out["cap_levels"][1] == {"position": 40.0, "faces_down": [], "faces_up": []}
    assert out["levelled"] == [60.0, 40.0]
    # The engine's own report is not changed.
    assert len(report["cap_levels"]) == 2 and "levelled" not in report


def test_a_section_s_ends_are_the_faces_it_lies_on_at_its_first_and_last_station() -> None:
    # Three faces of the section over three stations: on body face 4 at the first, inside the
    # body between, on face 9 or 7 at the last; a face of the section outside the body at the
    # last station names no face.
    dims = np.array([[2, 3, 2], [2, 3, 2], [2, 3, -1]])
    tags = np.array([[4, 1, 9], [4, 1, 7], [4, 1, 0]])
    empty = np.zeros((0, 3), dtype=np.int64)
    assert sweeping.section_ends([(empty, empty), (empty, empty), (dims, tags)]) == ([4], [7, 9])


# ---- through the import and the mesh job --------------------------------------------------------


def imported(step: Path, folder: Path, imprint: bool = True) -> tuple[Path, Topology]:
    importing.import_geometry(step, folder, None, imprint=imprint)
    return step, Topology.model_validate_json((folder / "topology.json").read_bytes())


def automatic(model: tuple[Path, Topology], out: Path, size: float) -> Any:
    step, topology = model
    return meshing.mesh_preparation(
        step,
        topology,
        out,
        scaling=topology.scaling,
        size=size * MM,
        unit="mm",
        order=2,
        methods=Methods(automatic=True),
    )


def swept(output: Any) -> dict[int, Any]:
    """Each body's row, where it was swept; every body must have been."""
    rows = {b.tag: b for b in output.result.quality.bodies}
    volume = read_volume_mesh(output.mesh_path)
    for tag, row in rows.items():
        assert row.sweep is not None, (tag, row.reason)
        assert volume.element_type(tag) is C3D20
        # Inside the swept volume line (M20.52) with room to spare: the sweep follows the body.
        assert abs(row.sweep.volume_error) <= 1e-3
    return rows


def test_a_plate_with_a_block_over_part_of_it_is_swept(tmp_path: Path) -> None:
    """The block stands past two edges of the plate: the import cuts the plate's top and the
    block's bottom where they meet, so each has an end face divided as the other end is not, and
    the engine refused both sweeps (``ends_differ``). Each is swept now through its section
    along the axis whose ends hold the cut's lines (the plate along x or y, not through its
    thickness), and recorded as the one-to-one body it is."""
    model = imported(block_over_plate_edge(tmp_path / "plate.step"), tmp_path / "import")
    assert model[1].imprint is not None and model[1].imprint.status == "imprinted"
    rows = swept(automatic(model, tmp_path / "mesh", 10))
    assert sorted(rows) == [1, 2]
    assert {row.sweep.kind for row in rows.values()} == {"one_to_one"}


def test_a_bar_held_over_part_of_its_side_is_swept_through_levels(tmp_path: Path) -> None:
    """The saddle meets the bar between x = 40 and 60 mm over 60 degrees of its side: the
    import's cut puts arcs across the bar's side between its ends and lines along it, which no
    sweep from end to end holds (``wall_imprint``). The bar is swept through levels at x = 40 and
    60 mm, its section's circle divided where the lines run along it."""
    model = imported(cylinder_on_saddle(tmp_path / "bar.step"), tmp_path / "import")
    assert model[1].imprint is not None and model[1].imprint.status == "imprinted"
    rows = swept(automatic(model, tmp_path / "mesh", 10))
    assert rows[1].sweep.kind == "one_to_one" and rows[1].sweep.layers >= 3


def test_the_saddle_vessel_s_shell_is_swept_through_its_levels(tmp_path: Path) -> None:
    """The example's shell is a stacked body (its head is a level of its own); the saddle meets
    it between two of its levels. At 12 mm its section, levelled where the saddle's lines are,
    sweeps; at the default size its quads miss the source bar by a little and it keeps
    tetrahedra, with that reason, as it did before the import cut it."""
    model = imported(SADDLE_VESSEL, tmp_path / "import")
    rows = swept(automatic(model, tmp_path / "mesh", 12))
    assert rows[1].sweep.kind == "stacked"


@pytest.fixture(scope="module")
def case_a(tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, Topology]:
    """Acceptance case A as a geometry imported before M20.26: its nozzle, shell and pad as the
    file has them, not cut by each other."""
    root = tmp_path_factory.mktemp("case-a")
    step = root / "A-nozzle-on-shell.step"
    subprocess.run([sys.executable, str(CASE_A), str(step)], check=True, capture_output=True)
    return imported(step, root / "import", imprint=False)


def steps_of(model: tuple[Path, Topology], out: Path, *steps: dict[str, Any]) -> Any:
    made = preparing.prepare_geometry(
        model[0], out, None, {"version": 1, "steps": list(steps)}, preview=True
    )
    return made.result.steps


def test_the_imprint_step_takes_curved_bodies_that_meet_exactly(
    case_a: tuple[Path, Topology], tmp_path: Path
) -> None:
    """The kernel's volume of case A's curved bodies changes by 5.2e-6 of it when they are cut by
    each other, which moves nothing (their shared faces lie on both bodies to 1e-17 m): the rule
    of 1e-6 refused the step at every tolerance."""
    (step,) = steps_of(
        case_a,
        tmp_path / "imprint",
        {"id": "imprint-1", "kind": "imprint", "bodies": [], "tolerance": 0.1 * MM},
    )
    assert step.status == "applied" and step.interfaces == 4


def test_the_share_step_takes_curved_bodies_that_meet_exactly(
    case_a: tuple[Path, Topology], tmp_path: Path
) -> None:
    group = [
        {"tag": b.tag, "fingerprint": b.fingerprint.model_dump(mode="json", by_alias=True)}
        for b in case_a[1].bodies
    ]
    (step,) = steps_of(
        case_a,
        tmp_path / "share",
        {"id": "share-1", "kind": "share_topology", "groups": [group]},
    )
    assert step.status == "applied" and step.interfaces == 4


def test_the_imprint_step_still_refuses_bodies_that_overlap(tmp_path: Path) -> None:
    import gmsh

    step = tmp_path / "overlap.step"
    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        gmsh.model.occ.addBox(0, 0, 0, 50, 20, 20)
        gmsh.model.occ.addBox(48, 0, 0, 30, 20, 20)
        gmsh.model.occ.synchronize()
        gmsh.write(str(step))
    finally:
        gmsh.finalize()
    model = imported(step, tmp_path / "import", imprint=False)
    (made,) = steps_of(
        model,
        tmp_path / "imprint",
        {"id": "imprint-1", "kind": "imprint", "bodies": [], "tolerance": 0.1 * MM},
    )
    assert made.status == "failed" and "overlap" in made.message


def _two_blocks(path: Path, gap: float) -> Path:
    """A 40 x 40 x 20 mm block and a 20 x 20 x 20 mm block over the middle of its top, ``gap``
    millimetres above it."""
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        gmsh.model.occ.addBox(0, 0, 0, 40, 40, 20)
        gmsh.model.occ.addBox(10, 10, 20 + gap, 20, 20, 20)
        gmsh.model.occ.synchronize()
        gmsh.write(str(path))
    finally:
        gmsh.finalize()
    return path


@pytest.mark.parametrize(
    ("gap", "applied"),
    [(0.0, True), (0.05e-3, True), (0.5e-3, False)],
    ids=["meeting", "a twentieth of a micrometre", "half a micrometre"],
)
def test_a_fine_imprint_tolerance_takes_what_the_kernel_joins(
    tmp_path: Path, gap: float, applied: bool
) -> None:
    """At a tolerance of 1 micrometre the step's measure of a moved face is held to the bonds'
    (a thousandth of 0.1 mm), not to a thousandth of the step's own: the cut kept, with no
    tolerance, joins faces the kernel's precision apart whatever the tolerance, and a refusal
    that tells the user to lower the tolerance would never be cured by it. A gap the kernel does
    not join, inside the tolerance, is still refused."""
    model = imported(_two_blocks(tmp_path / "blocks.step", gap), tmp_path / "import", imprint=False)
    (made,) = steps_of(
        model,
        tmp_path / "imprint",
        {"id": "imprint-1", "kind": "imprint", "bodies": [], "tolerance": 1e-3 * MM},
    )
    if applied:
        assert made.status == "applied" and made.interfaces == 1, made.message
    else:
        assert made.status == "failed" and "gap" in made.message


def _plate_with_blocks_on_its_side(path: Path, blocks: int) -> Path:
    """A 20 mm plate, 40 mm wide, with ``blocks`` small blocks (8 x 6 x 4 mm) on one long side
    at scattered heights, each 16 mm along from the last."""
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        gmsh.model.occ.addBox(0, 0, 0, 16 * blocks + 8, 40, 20)
        for k in range(blocks):
            gmsh.model.occ.addBox(4 + 16 * k, 40, 2 + (k * 4.3) % 12, 8, 6, 4)
        gmsh.model.occ.synchronize()
        gmsh.write(str(path))
    finally:
        gmsh.finalize()
    return path


def test_a_section_crowded_by_many_parts_keeps_tetrahedra(tmp_path: Path) -> None:
    """Six blocks on the plate's side cut it into six patches at scattered heights. Swept
    across the plate from that side, its section holds every patch's outline, a fraction of a
    millimetre apart, and every layer repeats them: 2,704 hexahedra, 1,248 of them warned, where
    856 tetrahedra mesh it with one warned. A plate four times as long with 24 blocks came to
    98,000 hexahedra with 411,509 nodes, over every solver's limit, against 9,173 tetrahedra. A
    body swept through a block's section is held to the line a thin-walled one is (M20.54)."""
    model = imported(_plate_with_blocks_on_its_side(tmp_path / "plate.step", 6), tmp_path / "in")
    assert model[1].imprint is not None and model[1].imprint.status == "imprinted"
    output = automatic(model, tmp_path / "mesh", 10)
    rows = {b.tag: b for b in output.result.quality.bodies}
    assert rows[1].sweep is None and rows[1].reason is not None
    assert rows[1].reason.code == "dense_section", rows[1].reason
    assert all(rows[tag].sweep is not None for tag in rows if tag != 1)
    assert (rows[1].warned_elements or 0) * 100 < rows[1].elements
