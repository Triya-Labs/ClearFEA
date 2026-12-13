# SPDX-License-Identifier: AGPL-3.0-or-later
"""The import imprints the bodies of an assembly that touch (SPEC 3.3 "automatic on import",
7.1 item 1; M20.26, ADR-253).

Models written for these tests, each imported twice side by side: as the import does it now, and
with the imprint off, which is the file as a geometry imported before M20.26 has it.

1. The exit: a block on a part of a plate's face imports with the shared part a face of each
   and one bond between those faces; a body that touches nothing, or only along an edge, imports
   as before, face for face.
2. An assembly whose bodies meet over whole faces, a single body and bodies apart import as
   before, to the byte of the display file.
3. Bodies a small gap apart or a little into each other are left as the file has them, and say
   why; an assembly with both kinds of pair is imprinted where its bodies meet exactly.
4. Every later reading of the file repeats the import's imprint: a prepare job (the first
   recipe gives the import's own files) and the mesh job of the first preparation; a geometry
   imported before is read as it was.
5. An import never fails for its imprint.
"""

import json
import re
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.geometry.bonds import bond_tolerance
from clearfea_worker.jobs import JobContext
from clearfea_worker.meshing.mesher import mesh_geometry
from clearfea_worker.meshing.volume import (
    NODES_PER_ELEMENT,
    TET_FACES,
    VolumeMesh,
    read_volume_mesh,
)
from clearfea_worker.prep import apply, importing, meshing, preparing
from clearfea_worker.prep.recipe import first_recipe
from clearfea_worker.prep.report import NO_HEALING
from clearfea_worker.spec.geometry_schema import Topology

MM = 1e-3
MM2 = MM * MM
MM3 = MM2 * MM


def block_on_plate(o: Any) -> None:
    # A 100 x 100 x 20 mm plate; an 80 x 80 x 30 mm block on it, overhanging two sides (40 x 40 mm
    # touching); a 30 x 30 x 30 mm block touching the plate only along an edge.
    o.addBox(0, 0, 0, 100, 100, 20)
    o.addBox(60, 60, 20, 80, 80, 30)
    o.addBox(100, 0, 20, 30, 30, 30)


def two_blocks(o: Any) -> None:
    # Whole faces of both: 20 x 20 mm at x = 50 mm.
    o.addBox(0, 0, 0, 50, 20, 20)
    o.addBox(50, 0, 0, 30, 20, 20)


def one_block(o: Any) -> None:
    o.addBox(0, 0, 0, 50, 20, 20)


def blocks_apart(o: Any) -> None:
    # Half a millimetre apart: outside the detection tolerance of 0.1 mm.
    o.addBox(0, 0, 0, 50, 20, 20)
    o.addBox(50.5, 0, 0, 30, 20, 20)


def block_over_gap(o: Any) -> None:
    # A 20 x 20 mm block 0.05 mm above a plate: inside the tolerance, a bond across a gap.
    o.addBox(0, 0, 0, 100, 100, 10)
    o.addBox(40, 40, 10.05, 20, 20, 10)


def block_into_plate(o: Any) -> None:
    # The same block reaching 0.05 mm into the plate: a penetration.
    o.addBox(0, 0, 0, 100, 100, 10)
    o.addBox(40, 40, 9.95, 20, 20, 10)


def blocks_edge_to_edge(o: Any) -> None:
    # Two blocks that meet along an edge only (x = 50 mm, z = 20 mm), the upper one shorter in y:
    # a cut would divide the lower block's edge and give no body a face.
    o.addBox(0, 0, 0, 50, 20, 20)
    o.addBox(50, 0, 20, 30, 10, 20)


def cylinder_on_a_plate(o: Any) -> None:
    # A cylinder lying on a plate: they meet along a line, over no part of a face.
    o.addBox(0, 0, 0, 100, 100, 10)
    o.addCylinder(20, 50, 15, 60, 0, 0, 5)


def both_kinds(o: Any) -> None:
    # On one plate, a block that sits exactly on it and a block 0.05 mm above it.
    o.addBox(0, 0, 0, 100, 100, 10)
    o.addBox(10, 10, 10, 20, 20, 10)
    o.addBox(60, 60, 10.05, 20, 20, 10)


def block_past_the_edge(o: Any) -> None:
    # A block that sits exactly on a plate and stands 0.05 mm past the plate's edge at x = 100 mm:
    # the faces meet exactly, and two edges lie within the tolerance of each other.
    o.addBox(0, 0, 0, 100, 100, 20)
    o.addBox(60, 30, 20, 40.05, 40, 30)


def block_short_of_the_edge(o: Any) -> None:
    # The same block ending 0.05 mm inside the plate's edge.
    o.addBox(0, 0, 0, 100, 100, 20)
    o.addBox(60, 30, 20, 39.95, 40, 30)


MODELS: dict[str, Callable[[Any], None]] = {
    "block-on-plate": block_on_plate,
    "two-blocks": two_blocks,
    "one-block": one_block,
    "blocks-apart": blocks_apart,
    "blocks-edge-to-edge": blocks_edge_to_edge,
    "cylinder-on-a-plate": cylinder_on_a_plate,
    "block-over-gap": block_over_gap,
    "block-into-plate": block_into_plate,
    "both-kinds": both_kinds,
    "block-past-the-edge": block_past_the_edge,
    "block-short-of-the-edge": block_short_of_the_edge,
}


def _write(path: Path, build: Callable[[Any], None]) -> Path:
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        gmsh.model.add(path.stem)
        build(gmsh.model.occ)
        gmsh.model.occ.synchronize()
        gmsh.write(str(path))
    finally:
        gmsh.finalize()
    return path


def _topology(folder: Path) -> dict[str, Any]:
    document = json.loads((folder / "topology.json").read_text())
    Topology.model_validate(document)
    return document


class Imported:
    """One model imported as now (``now``) and with the imprint off (``filed``)."""

    def __init__(self, step: Path, folder: Path) -> None:
        self.step, self.folder = step, folder
        self.log: list[str] = []

        def note(event: dict[str, Any]) -> None:
            if event.get("event") == "log":
                self.log.append(str(event.get("text", "")))

        importing.import_geometry(step, folder / "now", None, on_event=note)
        importing.import_geometry(step, folder / "filed", None, imprint=False)
        self.now, self.filed = _topology(folder / "now"), _topology(folder / "filed")

    @property
    def record(self) -> dict[str, Any]:
        return self.now["imprint"]

    def same_as_filed(self) -> None:
        """Nothing of the import but its record says an imprint was tried."""
        assert {k: v for k, v in self.now.items() if k != "imprint"} == self.filed
        now, filed = self.folder / "now" / "display.bin", self.folder / "filed" / "display.bin"
        assert now.read_bytes() == filed.read_bytes()


@pytest.fixture(scope="module")
def folder(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return tmp_path_factory.mktemp("imprint")


@pytest.fixture(scope="module")
def imported(folder: Path) -> dict[str, Imported]:
    # Gmsh's API is one model per process: the files are written in turn, then imported side by
    # side (each import is two or more child processes).
    steps = {name: _write(folder / f"{name}.step", build) for name, build in MODELS.items()}
    with ThreadPoolExecutor(4) as pool:
        made = pool.map(lambda name: (name, Imported(steps[name], folder / name)), MODELS)
        return dict(made)


def faces_of(topology: dict[str, Any], body: int) -> list[dict[str, Any]]:
    return [f for f in topology["faces"] if f["bodies"] == [body]]


def measures(faces: list[dict[str, Any]]) -> list[tuple[Any, ...]]:
    """What a face is, without its tag: for faces that are the same but numbered again."""
    return [
        (f["gmshType"], round(f["area"] / MM2, 6), [round(c / MM, 6) for c in f["centroid"]])
        for f in faces
    ]


# ---- the exit -----------------------------------------------------------------------------------


def test_bodies_touching_on_part_of_a_face_import_with_the_shared_part_a_face_of_each(
    imported: dict[str, Imported],
) -> None:
    model = imported["block-on-plate"]
    now, filed = model.now, model.filed
    assert model.record == {
        "tolerance": pytest.approx(0.1 * MM),
        "status": "imprinted",
        "interfaces": 1,
    }
    assert now["bondTolerance"] == model.record["tolerance"]
    # The plate's top and the block's bottom are each two faces now: the 40 x 40 mm they share
    # and the rest.
    assert (len(filed["faces"]), len(now["faces"])) == (18, 20)
    # Four edges more on each of the two (the shared square's two inner sides, and the two outer
    # edges it divides), and one where the third block's corner divides the plate's edge.
    assert (len(filed["edges"]), len(now["edges"])) == (36, 45)
    assert all(len(f["bodies"]) == 1 for f in now["faces"])
    shared = [f for f in now["faces"] if f["area"] == pytest.approx(1600 * MM2, rel=1e-9)]
    assert sorted(f["bodies"][0] for f in shared) == [1, 2]
    for face in shared:
        assert face["centroid"] == pytest.approx([80 * MM, 80 * MM, 20 * MM], abs=1e-12)
    at_the_joint = sorted(
        f["area"]
        for f in now["faces"]
        if f["bodies"][0] in (1, 2) and f["centroid"][2] == pytest.approx(20 * MM, abs=1e-12)
    )
    assert at_the_joint == pytest.approx(
        [1600 * MM2, 1600 * MM2, (6400 - 1600) * MM2, (10000 - 1600) * MM2], rel=1e-9
    )
    # One bond, between exactly those two faces, with their area: before, it joined the plate's
    # whole top and the block's whole bottom, with an area sampled on the display triangles.
    (bond,) = now["bonds"]
    assert sorted(bond["faces"]) == sorted(f["tag"] for f in shared)
    assert bond["bodies"] == [1, 2]
    assert bond["area"] == pytest.approx(1600 * MM2, rel=1e-9)
    assert bond["gap"] <= 1e-12 and bond["overlap"] == 0
    (was,) = filed["bonds"]
    areas = {f["tag"]: f["area"] for f in filed["faces"]}
    assert sorted(areas[t] for t in was["faces"]) == pytest.approx([6400 * MM2, 10000 * MM2])
    # No body gained or lost material.
    assert [b["volume"] for b in now["bodies"]] == pytest.approx(
        [b["volume"] for b in filed["bodies"]], rel=1e-12
    )
    assert [b["tag"] for b in now["bodies"]] == [1, 2, 3]


def test_a_body_that_touches_nothing_over_a_face_imports_as_before_face_for_face(
    imported: dict[str, Imported],
) -> None:
    """The third block meets the plate along an edge only: its six faces are the file's, in the
    file's order, numbered after the two the imprint added."""
    model = imported["block-on-plate"]
    now, filed = faces_of(model.now, 3), faces_of(model.filed, 3)
    assert measures(now) == measures(filed) and len(now) == 6
    assert [f["tag"] for f in filed] == [13, 14, 15, 16, 17, 18]
    assert [f["tag"] for f in now] == [15, 16, 17, 18, 19, 20]
    # And the faces of the plate and the block that the cut did not reach are the file's too.
    for body in (1, 2):
        kept = [m for m in measures(faces_of(model.filed, body)) if m[2][2] != 20.0]
        assert [m for m in measures(faces_of(model.now, body)) if m[2][2] != 20.0] == kept
    assert "Imprint: 1 interface found where the bodies meet exactly" in "\n".join(model.log)


# ---- as before ----------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("name", "interfaces", "bonds"),
    [
        ("two-blocks", 1, 1),
        ("one-block", 0, 0),
        ("blocks-apart", 0, 0),
        ("blocks-edge-to-edge", 0, 0),
        # Second reading: the cut divided the cylinder's side along the line it lies on, and the
        # import was recorded as imprinted with no interface.
        ("cylinder-on-a-plate", 0, 0),
    ],
)
def test_where_no_face_is_cut_the_import_is_the_import_of_before(
    imported: dict[str, Imported], name: str, interfaces: int, bonds: int
) -> None:
    """Bodies meeting over whole faces of both, a single body, bodies apart, bodies meeting along
    an edge or a line only: the model is the file as read, entity for entity, and the display
    file is the same to the byte. That is every verification case and ten of the twelve
    examples."""
    model = imported[name]
    assert model.record == {
        "tolerance": pytest.approx(bond_tolerance(model.now["size"])),
        "status": "none",
        "interfaces": interfaces,
    }
    model.same_as_filed()
    assert len(model.now["bonds"]) == bonds
    assert not (model.folder / "now" / "model.brep").exists()


# ---- left as the file has them ------------------------------------------------------------------


def test_bodies_a_small_gap_apart_are_left_as_filed_and_still_bonded(
    imported: dict[str, Imported],
) -> None:
    """Cutting at the tolerance would move the block's face onto the plate (ADR-221's guard); the
    import does not close gaps (the maintainer's choice, ADR-253)."""
    model = imported["block-over-gap"]
    assert model.record == {
        "tolerance": pytest.approx(0.1 * MM),
        "status": "left",
        "interfaces": 0,
        "leftFor": "gap",
    }
    model.same_as_filed()
    (bond,) = model.now["bonds"]
    assert bond["gap"] == pytest.approx(0.05 * MM, rel=1e-6)
    assert "left as the file has them" in "\n".join(model.log)
    assert "close the gap" in "\n".join(model.log)


def test_bodies_that_overlap_are_left_as_filed_and_still_bonded(
    imported: dict[str, Imported],
) -> None:
    model = imported["block-into-plate"]
    assert model.record == {
        "tolerance": pytest.approx(0.1 * MM),
        "status": "left",
        "interfaces": 0,
        "leftFor": "overlap",
    }
    model.same_as_filed()
    (bond,) = model.now["bonds"]
    assert bond["overlap"] == pytest.approx(0.05 * MM, rel=1e-3)
    assert "bodies overlap" in "\n".join(model.log)


def test_an_assembly_with_a_gap_is_imprinted_where_its_bodies_meet_exactly(
    imported: dict[str, Imported],
) -> None:
    model = imported["both-kinds"]
    now = model.now
    assert model.record == {
        "tolerance": pytest.approx(0.1 * MM),
        "status": "imprinted",
        "interfaces": 1,
    }
    assert "where the bodies meet exactly" in "\n".join(model.log)
    # The plate's top is cut under the block that sits on it, and not under the one above it.
    assert len(now["faces"]) == len(model.filed["faces"]) + 1
    faces = {f["tag"]: f for f in now["faces"]}
    exact, gapped = sorted(now["bonds"], key=lambda b: b["gap"])
    assert exact["gap"] <= 1e-12 and exact["area"] == pytest.approx(400 * MM2, rel=1e-9)
    assert [faces[t]["area"] for t in exact["faces"]] == pytest.approx([400 * MM2] * 2, rel=1e-9)
    assert gapped["gap"] == pytest.approx(0.05 * MM, rel=1e-6)
    assert gapped["area"] == pytest.approx(400 * MM2, rel=1e-6)
    assert sorted(faces[t]["area"] for t in gapped["faces"]) == pytest.approx(
        [400 * MM2, (10000 - 400) * MM2], rel=1e-9
    )
    assert [b["volume"] for b in now["bodies"]] == pytest.approx(
        [b["volume"] for b in model.filed["bodies"]], rel=1e-12
    )


# ---- the readings after the import --------------------------------------------------------------


def _first_recipe(options: Any = NO_HEALING) -> dict[str, Any]:
    return first_recipe(options).model_dump(mode="json", by_alias=True)


def test_the_first_recipe_gives_the_imprinted_import_s_own_files(
    imported: dict[str, Imported], folder: Path
) -> None:
    """SPEC 3.8 rule 1 for a geometry whose import imprinted it: a prepare job told of the
    import's imprint reads the file as the import did, so its steps act on the import's faces."""
    model = imported["block-on-plate"]
    again = preparing.imprint_of(Topology.model_validate(model.now))
    assert again == preparing.Imprint(tolerance=pytest.approx(0.1 * MM), repeats=NO_HEALING)
    out = folder / "prepared"
    made = preparing.prepare_geometry(
        model.step, out, None, _first_recipe(), preview=False, imprint=again
    )
    assert made.imprint == model.record
    assert _topology(out) == model.now
    assert (out / "display.bin").read_bytes() == (model.folder / "now" / "display.bin").read_bytes()


def test_a_reading_without_the_import_s_imprint_is_the_file_as_filed(
    imported: dict[str, Imported], folder: Path
) -> None:
    """What a geometry imported before M20.26 gets, whose topology.json has no record: its file
    is read as it was then, whatever the worker's version."""
    model = imported["block-on-plate"]
    assert preparing.imprint_of(Topology.model_validate(model.filed)) is None
    for name in ("two-blocks", "block-over-gap"):
        assert preparing.imprint_of(Topology.model_validate(imported[name].now)) is None
    out = folder / "prepared-as-filed"
    made = preparing.prepare_geometry(model.step, out, None, _first_recipe(), preview=False)
    assert made.imprint is None
    assert _topology(out) == model.filed


def test_a_step_acts_on_the_imprinted_model(imported: dict[str, Imported], folder: Path) -> None:
    """Suppressing the block that sits on the plate leaves the plate with the face the import
    cut into it."""
    model = imported["block-on-plate"]
    block = next(b for b in model.now["bodies"] if b["tag"] == 2)
    recipe = {
        "version": 1,
        "steps": [
            {
                "id": "suppress-block",
                "kind": "suppress_body",
                "bodies": [
                    {
                        "tag": 2,
                        "fingerprint": {
                            "centre": block["fingerprint"]["centre"],
                            "size": block["fingerprint"]["size"],
                            "type": "solid",
                        },
                    }
                ],
            }
        ],
    }
    made = preparing.prepare_geometry(
        model.step,
        folder / "suppressed",
        None,
        recipe,
        preview=True,
        imprint=preparing.imprint_of(Topology.model_validate(model.now)),
    )
    (step,) = made.result.steps
    assert step.status == "applied"
    # The block's seven faces as imported (its bottom is two), by the import's own tags.
    assert step.removed.bodies == [2]
    assert step.removed.faces == sorted(f["tag"] for f in faces_of(model.now, 2))
    assert len(step.removed.faces) == 7


def test_a_reading_that_does_not_repeat_the_import_s_imprint_is_a_platform_fault(
    imported: dict[str, Imported], folder: Path
) -> None:
    """A record that says "imprinted" for a file whose reading cuts nothing (here by a record
    that is not this file's): the job stops rather than hand out other faces under the import's
    tags."""
    model = imported["two-blocks"]
    said = preparing.Imprint(tolerance=0.1 * MM, repeats=NO_HEALING)
    with pytest.raises(importing.PlatformFault) as fault:
        preparing.prepare_geometry(
            model.step, folder / "not-repeated", None, _first_recipe(), preview=True, imprint=said
        )
    assert fault.value.cause == "imprint_not_repeated"
    assert not (folder / "not-repeated" / "topology.json").exists()
    # Other healing options than the import's read another model: no promise is broken.
    sewn = NO_HEALING.model_copy(update={"sew_faces": True})
    made = preparing.prepare_geometry(
        model.step,
        folder / "healed",
        None,
        _first_recipe(sewn),
        preview=True,
        imprint=said,
    )
    assert made.imprint is not None and made.imprint["status"] == "none"
    # The mesh job's reading of a first preparation is held to the same.
    reference = Topology.model_validate(
        {**model.now, "imprint": {**model.record, "status": "imprinted"}}
    )
    with pytest.raises(importing.PlatformFault) as fault:
        meshing.imprinted_model(
            model.step, reference, folder / "mesh-not-repeated", 1.0, lambda event: None, bool
        )
    assert fault.value.cause == "imprint_not_repeated"


def test_the_first_preparation_of_an_imprinted_import_meshes_from_the_step_file(
    imported: dict[str, Imported], folder: Path
) -> None:
    """The mesh job has the STEP file and the preparation's topology.json: it reads the file with
    the import's imprint again and its mesh carries the import's faces, the shared part among
    them on both bodies."""
    model = imported["block-on-plate"]
    reference = Topology.model_validate(model.now)
    out = mesh_geometry(
        model.step, reference, folder / "mesh", scaling=1.0, size=0.02, unit="mm", order=2
    )
    mesh = read_volume_mesh(out.mesh_path)
    assert sorted(mesh.faces) == [f["tag"] for f in model.now["faces"]]
    assert all(mesh.faces[tag] for tag in mesh.faces)
    (bond,) = model.now["bonds"]
    for tag in bond["faces"]:
        nodes = {n for entry in mesh.faces[tag] for n in _face_nodes(mesh, entry)}
        xyz = [mesh.positions[3 * n : 3 * n + 3] for n in nodes]
        # Every node of the shared face lies on the 40 x 40 mm the bodies share.
        assert all(abs(z - 20 * MM) < 1e-9 for _, _, z in xyz)
        assert all(60 * MM - 1e-9 <= x <= 100 * MM + 1e-9 for x, _, _ in xyz)
        assert all(60 * MM - 1e-9 <= y <= 100 * MM + 1e-9 for _, y, _ in xyz)


def _face_nodes(mesh: VolumeMesh, entry: tuple[int, int]) -> Iterator[int]:
    """The corner nodes of one entry of a face's list: (element, the element's face number)."""
    element, local = entry
    per = NODES_PER_ELEMENT[mesh.order]
    for corner in TET_FACES[local]:
        yield mesh.elements[element * per + corner]


def test_a_geometry_imported_before_meshes_from_its_file_as_before(
    imported: dict[str, Imported], folder: Path
) -> None:
    model = imported["block-on-plate"]
    reference = Topology.model_validate(model.filed)
    assert reference.imprint is None
    out = mesh_geometry(
        model.step, reference, folder / "mesh-filed", scaling=1.0, size=0.02, unit="mm", order=2
    )
    mesh = read_volume_mesh(out.mesh_path)
    assert sorted(mesh.faces) == list(range(1, 19))
    assert not (folder / "mesh-filed" / "engine" / meshing.IMPORTED_FOLDER).exists()


# ---- nothing is moved ----------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("name", "shared"),
    [("block-past-the-edge", 40 * 40), ("block-short-of-the-edge", 39.95 * 40)],
)
def test_an_edge_within_the_tolerance_of_another_body_s_edge_is_not_moved_onto_it(
    imported: dict[str, Imported], name: str, shared: float
) -> None:
    # Second reading of M20.26: cut at the tolerance, the plate's face under the block ended at
    # the block's side, 0.05 mm past the plate's own edge or short of it. The plate was 2 mm2 and
    # 2.4e-5 of its volume larger or smaller, its mesh reached x = 100.05 mm, and the bond's area
    # was the block's whole underside. `_moved` measures the faces two bodies share, not their
    # edges, and passed it.
    model = imported[name]
    now, filed = model.now, model.filed
    assert model.record["status"] == "imprinted"
    # No body gained or lost material or surface, and none reaches further than the file has it.
    assert [b["volume"] for b in now["bodies"]] == pytest.approx(
        [b["volume"] for b in filed["bodies"]], rel=1e-12
    )
    for body in (1, 2):
        was, is_now = faces_of(filed, body), faces_of(now, body)
        assert sum(f["area"] for f in is_now) == pytest.approx(
            sum(f["area"] for f in was), rel=1e-12
        )
        for k in range(3):
            assert min(f["bbox"][k] for f in is_now) == pytest.approx(
                min(f["bbox"][k] for f in was), abs=1e-9
            )
            assert max(f["bbox"][k + 3] for f in is_now) == pytest.approx(
                max(f["bbox"][k + 3] for f in was), abs=1e-9
            )
    # The plate's top is still 100 x 100 mm, and the bond joins what the two bodies share.
    top = [f for f in faces_of(now, 1) if f["centroid"][2] == pytest.approx(20 * MM, abs=1e-12)]
    assert sum(f["area"] for f in top) == pytest.approx(10000 * MM2, rel=1e-12)
    (bond,) = now["bonds"]
    assert bond["area"] == pytest.approx(shared * MM2, rel=1e-9)
    areas = {f["tag"]: f["area"] for f in now["faces"]}
    assert [areas[t] for t in bond["faces"]] == pytest.approx([shared * MM2] * 2, rel=1e-9)


# ---- the job ------------------------------------------------------------------------------------


@pytest.mark.parametrize("offered", [True, False])
def test_the_prepare_job_reads_the_import_s_record_where_the_api_offers_it(
    imported: dict[str, Imported], tmp_path: Path, offered: bool
) -> None:
    from clearfea_worker import jobs

    model = imported["block-on-plate"]
    uploaded: dict[str, bytes] = {}

    class Files:
        workdir = tmp_path

        def offers(self, name: str, direction: str = "download") -> bool:
            return offered and name == jobs.IMPORTED_TOPOLOGY

        def download(self, name: str) -> Path:
            if name == jobs.IMPORTED_TOPOLOGY:
                assert offered
                return model.folder / "now" / "topology.json"
            assert name == "model.step"
            return model.step

        def upload(self, name: str, path: Path) -> None:
            uploaded[name] = path.read_bytes()

    class Job:
        params = {"confirmedUnit": None, "recipe": _first_recipe(), "preview": False}

    context = JobContext()
    context.files = Files()  # type: ignore[assignment]
    result = jobs.HANDLERS["prepare"](Job(), context)  # type: ignore[arg-type]
    made = json.loads(uploaded["topology.json"])
    # Without the record (an API from before M20.26) the file is read as filed.
    assert result["faces"] == len(made["faces"]) == (20 if offered else 18)
    assert (made == model.now) is offered


# ---- the file's own names -----------------------------------------------------------------------


def test_a_face_the_file_names_keeps_its_name_on_the_faces_it_became(folder: Path) -> None:
    """NS_ names (SPEC 3.1, ADR-231) are read from the STEP file, and an imprinted import's model
    is a BREP, which holds none: the names are carried over, a cut face's onto its pieces."""
    step = _write(folder / "named.step", block_on_plate)
    text = step.read_text()
    count = iter(range(1, 100))
    text = re.sub(r"(#\d+ = ADVANCED_FACE\()''", lambda m: f"{m.group(1)}'NS_f{next(count)}'", text)
    products = list(
        dict.fromkeys(re.findall(r"'Open CASCADE STEP translator [0-9.]+ [0-9.]+'", text))
    )
    step.write_text(text.replace(products[2], "'NS_block'"))
    model = Imported(step, folder / "named")
    assert model.record["status"] == "imprinted"

    def named(topology: dict[str, Any]) -> dict[str, list[int]]:
        return {n["name"]: n["tags"] for n in topology["namedSelections"]}

    filed, now = named(model.filed), named(model.now)
    assert filed == {"block": [2], **{f"f{i}": [i] for i in range(1, 19)}}
    assert list(now) == list(filed)
    assert now["block"] == [2]
    # The plate's top (f6) and the block's bottom (f11) are two faces each; every other name is
    # on the one face it was on, by that face's number in the imprinted model.
    assert now["f6"] == [6, 7] and now["f11"] == [12, 13]
    faces = {f["tag"]: f for f in model.now["faces"]}
    for name, tags in filed.items():
        if name == "block":
            continue
        was = next(f for f in model.filed["faces"] if f["tag"] == tags[0])
        assert sum(faces[t]["area"] for t in now[name]) == pytest.approx(was["area"], rel=1e-9)
        assert all(faces[t]["bodies"] == was["bodies"] for t in now[name])
    assert [b.get("name") for b in model.now["bodies"]] == [
        b.get("name") for b in model.filed["bodies"]
    ]


# ---- an import never fails for its imprint ------------------------------------------------------


def test_a_fault_while_imprinting_leaves_the_import_as_filed(
    imported: dict[str, Imported], folder: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fault(*args: Any, **kwargs: Any) -> Any:
        raise importing.PlatformFault("engine_failed", "The child stopped.")

    monkeypatch.setattr(preparing, "run_apply", fault)
    model = imported["block-on-plate"]
    log: list[dict[str, Any]] = []
    out = folder / "faulted"
    importing.import_geometry(model.step, out, None, on_event=log.append)
    made = _topology(out)
    assert made["imprint"] == {
        "tolerance": pytest.approx(0.1 * MM),
        "status": "left",
        "interfaces": 0,
        "leftFor": "failed",
    }
    assert {k: v for k, v in made.items() if k != "imprint"} == model.filed
    assert (out / "display.bin").read_bytes() == (
        model.folder / "filed" / "display.bin"
    ).read_bytes()
    warnings = [e["text"] for e in log if e.get("level") == "warning"]
    assert any("could not be imprinted" in text for text in warnings)


def test_an_imprinted_model_the_kernel_faults_leaves_the_import_as_filed(
    imported: dict[str, Imported], folder: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The imprinted model is taken only if the kernel's validity check faults no more of its
    bodies than of the file's as read."""
    answers = iter([1, 0])
    monkeypatch.setattr(preparing, "invalid_shapes", lambda report: next(answers))
    model = imported["block-on-plate"]
    out = folder / "invalid"
    importing.import_geometry(model.step, out, None)
    made = _topology(out)
    assert made["imprint"] == {
        "tolerance": pytest.approx(0.1 * MM),
        "status": "left",
        "interfaces": 0,
        "leftFor": "invalid",
    }
    assert {k: v for k, v in made.items() if k != "imprint"} == model.filed
    assert not (out / "model.brep").exists()


def test_the_words_of_the_import_s_log_line() -> None:
    record = {"tolerance": 1e-4, "status": "none", "interfaces": 0}
    assert apply.imprint_words(record, 1) == "Imprint: one body, nothing to imprint"
    assert "no face was cut" in apply.imprint_words(record, 2)
    whole = apply.imprint_words({**record, "interfaces": 2}, 3)
    assert "2 interfaces found within 0.1 mm, each a whole face of both bodies" in whole
    cut = apply.imprint_words({**record, "status": "imprinted", "interfaces": 2}, 3)
    assert "2 interfaces found where the bodies meet exactly" in cut
    failed = apply.imprint_words({**record, "status": "left", "leftFor": "failed"}, 2)
    assert "the cut failed" in failed and "still bonded" in failed
