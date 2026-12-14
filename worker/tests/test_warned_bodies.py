# SPDX-License-Identifier: AGPL-3.0-or-later
"""Each body's warned elements in the mesh's summary (M20.36, ADR-266).

A run waits for the acknowledgement of a mesh's warned elements when more than 0.2 percent of the
mesh's elements are warned (M20.35, ADR-265) or more than 5 percent of one body's (this task); the
mesh job writes each body's count beside its elements (`MeshBody.warnedElements`), counted as the
gate counts the mesh's: on a warn row and on no fail row.

The model of the end-to-end test is the second reading's of M20.35: a 20 x 20 x 0.5 mm pad on a
400 x 300 x 150 mm block, meshed with proximity capture off, whose every pad element is outside a
warning limit while the pad is under 0.2 percent of the mesh.
"""

import struct
from pathlib import Path

import gmsh
import numpy as np
import pytest

from clearfea_worker.meshing.volume import read_volume_mesh
from clearfea_worker.prep import importing, meshing
from clearfea_worker.prep.quality import RULES, Measured, gate, warned_by_body
from clearfea_worker.prep.repairing import OFF
from clearfea_worker.prep.sizing import Sizing
from clearfea_worker.spec.geometry_schema import Topology


def measured(bodies: list[int], **values: list[float]) -> Measured:
    """Elements of the given bodies whose metrics are at their best but for the ones given."""
    n = len(bodies)
    best = {
        "jacobian": 1.0,
        "scaled_jacobian": 1.0,
        "volume": 1.0,
        "element_quality": 1.0,
        "sicn": 1.0,
        "gamma": 1.0,
        "aspect": 1.0,
        "skewness": 0.0,
        "min_angle": 70.0,
        "max_angle": 70.0,
        "shape_factor": 1.0,
    }
    arrays = {k: np.array(values.get(k, [v] * n), dtype=float) for k, v in best.items()}
    return Measured(arrays, np.array(["tetrahedron"] * n), np.array(bodies, dtype=np.int64))


def test_each_body_counts_its_warned_elements_as_the_gate_counts_the_mesh_s() -> None:
    # Body 1: one clear, one warned. Body 2: one warned, one failed that also warns (counted as
    # failed only), one warned on two rows (counted once). Body 3: clear.
    m = measured(
        [1, 1, 2, 2, 2, 3],
        aspect=[1.0, 12.0, 1.0, 12.0, 31.0, 1.0],
        jacobian=[1.0, 1.0, 1.0, 0.01, 1.0, 1.0],
        skewness=[0.0, 0.0, 0.95, 0.0, 0.0, 0.0],
    )
    counts = warned_by_body(m)
    assert counts == {1: 1, 2: 2, 3: 0}
    assert sum(counts.values()) == gate(m, 0, 0)["warnedElements"]


def test_an_empty_mesh_has_no_bodies_to_count() -> None:
    assert warned_by_body(measured([])) == {}


@pytest.fixture(scope="module")
def pad(tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, meshing.MeshOutput]:
    root = tmp_path_factory.mktemp("pad")
    step = root / "pad.step"
    gmsh.initialize()
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.model.add("pad")
        gmsh.model.occ.addBox(0, 0, 0, 400, 300, 150)
        gmsh.model.occ.addBox(190, 140, 150, 20, 20, 0.5)
        gmsh.model.occ.synchronize()
        gmsh.write(str(step))
    finally:
        gmsh.finalize()
    importing.import_geometry(step, root / "import", "mm")
    topology = Topology.model_validate_json((root / "import" / "topology.json").read_bytes())
    made = meshing.mesh_preparation(
        step,
        topology,
        root / "mesh",
        scaling=topology.scaling,
        size=None,
        unit="mm",
        order=2,
        repair=OFF,
        sizing=Sizing(proximity=False),
    )
    return root / "mesh", made


def test_the_mesh_job_writes_each_body_s_warned_elements(
    pad: tuple[Path, meshing.MeshOutput],
) -> None:
    folder, made = pad
    quality = made.result.quality
    bodies = quality.bodies or []
    assert len(bodies) == 2
    assert all(b.warned_elements is not None for b in bodies)
    assert sum(b.warned_elements or 0 for b in bodies) == quality.gate.warned_elements
    # Each body's count is the count of its elements in quality.bin that warn and do not fail.
    mesh = read_volume_mesh(made.mesh_path)
    data = (folder / "quality.bin").read_bytes()
    _, _, count, metrics = struct.unpack_from("<4sIII", data, 0)
    rows = np.frombuffer(data, dtype="<u2", count=count, offset=16 + 4 * metrics)
    warn = sum(
        1 << i
        for i, (_, level, unit, _) in enumerate(RULES)
        if level == "warn" and unit == "elements"
    )
    fail = sum(
        1 << i
        for i, (_, level, unit, _) in enumerate(RULES)
        if level == "fail" and unit == "elements"
    )
    warned = ((rows & warn) != 0) & ((rows & fail) == 0)
    for body in bodies:
        first, n = mesh.bodies[body.tag]
        assert n == body.elements
        assert int(warned[first : first + n].sum()) == body.warned_elements
    # The case the body's share is for: the pad is warned through and through (more than 5 percent
    # of it, all of it when measured) while the mesh is under 0.2 percent.
    thin = min(bodies, key=lambda b: b.elements)
    assert (thin.warned_elements or 0) * 100 > thin.elements * 5
    assert quality.gate.warned_elements * 1000 <= made.result.elements * 2
