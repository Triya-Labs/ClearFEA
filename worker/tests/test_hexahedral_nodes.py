# SPDX-License-Identifier: AGPL-3.0-or-later
"""Each body's nodes in the mesh job's summary (M20.50, ADR-292).

A run is held to its solver's limit, and estimated, with the nodes of its bodies of 20-node
hexahedra counted by what the solver was measured to need for them (packages/spec/estimator.json,
hexahedralNodes). The mesh job therefore records each body's nodes: the distinct nodes of its
elements (`prep.mesh_finish.body_node_counts`, pure), checked here on a hand-built mesh and on a
block swept beside a tetrahedral one through the engine.
"""

from pathlib import Path

import numpy as np

from clearfea_worker.meshing.volume import C3D10, C3D20, VolumeMesh, read_volume_mesh
from clearfea_worker.prep import importing, meshing
from clearfea_worker.prep.mesh_finish import body_node_counts
from clearfea_worker.prep.sweeping import BodyChoice, Methods
from clearfea_worker.spec.geometry_schema import Topology

from .step_models import two_blocks

MM = 1e-3


def test_a_body_s_nodes_are_the_distinct_nodes_of_its_elements() -> None:
    # Body 7: two 20-node hexahedra sharing 8 nodes (32 nodes). Body 3: two 10-node tetrahedra
    # sharing 3 nodes (17), one of them also a node of body 7. The bodies' runs are in the order
    # of their first elements, which is not the order of their tags.
    first = list(range(20))
    second = [*range(12, 20), *range(20, 32)]
    tets = [*range(31, 41), *range(38, 41), *range(41, 48)]
    mesh = VolumeMesh(
        order=2,
        positions=[0.0] * 3 * 48,
        elements=[*first, *second, *tets],
        bodies={7: (0, 2), 3: (2, 2)},
        faces={},
        types={7: C3D20.code},
    )
    assert body_node_counts(mesh) == {7: 32, 3: 17}


def test_a_tetrahedral_mesh_s_body_holds_its_nodes() -> None:
    mesh = VolumeMesh(
        order=2,
        positions=[0.0] * 3 * 14,
        elements=[*range(10), *range(4, 14)],
        bodies={1: (0, 2)},
        faces={},
    )
    assert body_node_counts(mesh) == {1: 14}


def test_the_mesh_job_records_each_body_s_nodes(tmp_path: Path) -> None:
    step = two_blocks(tmp_path / "blocks.step")
    importing.import_geometry(step, tmp_path / "import", None)
    topology = Topology.model_validate_json((tmp_path / "import" / "topology.json").read_bytes())
    output = meshing.mesh_preparation(
        step,
        topology,
        tmp_path / "out",
        scaling=topology.scaling,
        size=10 * MM,
        unit="mm",
        order=2,
        methods=Methods(bodies=(BodyChoice((1,), "swept"),)),
    )
    volume = read_volume_mesh(output.mesh_path)
    assert volume.element_type(1) is C3D20 and volume.element_type(2) is C3D10
    rows = {body.tag: body for body in output.result.quality.bodies}
    assert {tag: row.nodes for tag, row in rows.items()} == body_node_counts(volume)
    # The two blocks are bonded, not joined: their nodes are their own, and together the mesh's.
    assert sum(row.nodes or 0 for row in rows.values()) == output.result.nodes
    first, count = volume.bodies[1]
    assert first == 0 or volume.bodies[2][0] == 0
    start = 0 if first == 0 else volume.bodies[2][1] * C3D10.nodes
    swept = np.asarray(volume.elements)[start : start + count * C3D20.nodes]
    assert rows[1].nodes == np.unique(swept).size
