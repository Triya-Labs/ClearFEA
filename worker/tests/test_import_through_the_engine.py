# SPDX-License-Identifier: AGPL-3.0-or-later
"""Every verification case and every example imports through the engine with the same bodies,
faces and edges as before (M20.2a exit, ADR-215).

"Before" is Gmsh's own import of the STEP file in metres (``import_options``), which is also how
the mesh job reads the model and checks it against topology.json until the mesh job runs through
the engine (M20.4b). Both are counted and compared entity by entity: tags, the bodies of each
face and the faces of each edge, Gmsh's type, size within 1e-9 of itself, and centre and
bounding box within 1e-9 of the model's diagonal. The bonds found between touching bodies are
compared too: the same face pairs, with their areas.

Since M20.26 (ADR-253) the import imprints bodies that meet over a part of a face, which Gmsh's
own import does not: the three models it cuts (``IMPRINTED``) are compared as read, with the
imprint off, and their imprinted import is held to what the imprint may change, by a test of its
own. Every other case and example is compared as it is imported.

The 53 models are imported side by side, four at a time (each import is two child processes),
in about a minute: ``make corpus`` runs them all (``CLEARFEA_IMPORT_ALL=1``). ``make test`` runs the
nine of ``FAST`` only, to keep the fast tier under its five minutes: one or more bodies, bonds,
curved and swept faces, many small faces, and a file in inches.
"""

import json
import math
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import pytest

from clearfea_worker.geometry.bonds import bond_tolerance, detect_bonds
from clearfea_worker.geometry.importer import gmsh_session, import_options, tessellate, topology
from clearfea_worker.prep.importing import import_geometry
from clearfea_worker.spec.geometry_schema import Topology, UnitReading

ROOT = Path(__file__).resolve().parents[2]
CASES = [
    p
    for root in (ROOT / "verification" / "cases", ROOT / "verification" / "acceptance")
    for p in sorted(root.iterdir())
    if (p / "geometry.py").is_file()
]
SAMPLES = ROOT / "packages" / "spec" / "samples"
EXAMPLES = sorted(SAMPLES.glob("*/*.step"))
ALL = os.environ.get("CLEARFEA_IMPORT_ALL") == "1"
#: The models ``make test`` compares; ``make corpus`` compares all 53.
FAST = {
    "V-01-thick-cylinder",
    "V-11-bonded-blocks",
    "V-25-tube-in-elastic-sleeve",
    "V-02-cantilever",
    "A-nozzle-on-shell",
    "example bonded-assembly",
    "example bracket",
    "example heat-sink",
    "example plate-with-hole",
}
#: The models whose import cuts a face (M20.26, ADR-253): bodies that meet over a part of a face.
#: Every other assembly among the 53 meets over whole faces of both bodies, or not at all.
IMPRINTED = {"A-nozzle-on-shell", "example bonded-assembly", "example saddle-vessel"}
#: SPEC 3.6: the hand-over tolerance, and ADR-023's re-import tolerance.
SAME = 1e-9
#: The unit reading is not compared; only the geometry is.
NO_UNIT = UnitReading(declared=None, detected_unit=None, problem=None, reading_factor=1.0)


@dataclass
class Model:
    name: str
    step: Path


@dataclass
class Compared:
    name: str
    before: Topology
    after: Topology
    counts: tuple[int, int, int]
    #: The import as it is made, where it imprinted the model: ``after`` is then the file as read.
    imprinted: Topology | None = None


def models(folder: Path) -> list[Model]:
    def write(case: Path) -> Model:
        step = folder / f"{case.name}.step"
        subprocess.run(
            [sys.executable, str(case / "geometry.py"), str(step)], check=True, capture_output=True
        )
        return Model(case.name, step)

    cases = [case for case in CASES if ALL or case.name in FAST]
    with ThreadPoolExecutor(4) as pool:
        written = list(pool.map(write, cases))
    examples = [Model(f"example {p.parent.name}", p) for p in EXAMPLES]
    return written + [m for m in examples if ALL or m.name in FAST]


def before(step: Path, scaling: float) -> Topology:
    """Gmsh's own import of the file, as the mesh job reads it, with its candidate bonds found on
    ClearFEA's display tessellation as the import found them before the engine."""
    with gmsh_session() as gmsh:
        import_options(gmsh, scaling)
        gmsh.model.occ.importShapes(str(step))
        gmsh.model.occ.synchronize()
        topo = topology(gmsh, NO_UNIT, scaling)
        topo.bond_tolerance = bond_tolerance(topo.size)
        patches = tessellate(gmsh, topo.size)
        topo.bonds = detect_bonds(gmsh, topo.faces, patches, topo.bond_tolerance)
        return topo


@pytest.fixture(scope="module")
def compared(tmp_path_factory: pytest.TempPathFactory) -> list[Compared]:
    folder = tmp_path_factory.mktemp("models")
    every = models(folder)

    def through_the_engine(model: Model) -> tuple[Model, float, Topology, Topology | None]:
        out = folder / "imports" / model.name.replace(" ", "-")
        result = import_geometry(model.step, out, None).result
        after = Topology.model_validate(json.loads((out / "topology.json").read_text()))
        assert after.imprint is not None, model.name
        if after.imprint.status != "imprinted":
            return model, result.scaling, after, None
        # The file as read, for the comparison with Gmsh's own import.
        plain = folder / "as-read" / model.name.replace(" ", "-")
        import_geometry(model.step, plain, None, imprint=False)
        as_read = Topology.model_validate(json.loads((plain / "topology.json").read_text()))
        return model, result.scaling, as_read, after

    with ThreadPoolExecutor(4) as pool:
        imported = list(pool.map(through_the_engine, every))
    out = []
    for model, scaling, after, imprinted in imported:
        reference = before(model.step, scaling)
        counts = (len(after.bodies), len(after.faces), len(after.edges or []))
        out.append(Compared(model.name, reference, after, counts, imprinted))
    return out


def differences(a: Topology, b: Topology) -> list[str]:
    """What differs between ``a`` (before) and ``b`` (through the engine), one line each."""
    found = []
    reach = SAME * a.size

    def near(x: float, y: float) -> bool:
        return abs(x - y) <= SAME * max(abs(x), abs(y), 1e-300)

    def box(p: list[float], q: list[float]) -> bool:
        return all(abs(u - v) <= reach for u, v in zip(p, q, strict=True))

    if not near(a.size, b.size) or not box(a.bbox, b.bbox):
        found.append("model box")
    if [(x.tag, x.faces) for x in a.bodies] != [(x.tag, x.faces) for x in b.bodies]:
        found.append("bodies or their faces")
    for x, y in zip(a.bodies, b.bodies, strict=False):
        if not near(x.volume, y.volume):
            found.append(f"body {x.tag} volume")
    if [f.tag for f in a.faces] != [f.tag for f in b.faces]:
        found.append("face tags")
    for x, y in zip(a.faces, b.faces, strict=False):
        if (x.gmsh_type, x.type, x.bodies) != (y.gmsh_type, y.type, y.bodies):
            found.append(f"face {x.tag} type or bodies")
        if not near(x.area, y.area) or math.dist(x.centroid, y.centroid) > reach:
            found.append(f"face {x.tag} area or centre")
        if not box(x.bbox, y.bbox):
            found.append(f"face {x.tag} box")
    edges_a, edges_b = a.edges or [], b.edges or []
    if [e.tag for e in edges_a] != [e.tag for e in edges_b]:
        found.append("edge tags")
    for x, y in zip(edges_a, edges_b, strict=False):
        if x.faces != y.faces or not near(x.length, y.length) or not box(x.bbox, y.bbox):
            found.append(f"edge {x.tag}")
        if len(x.points) != len(y.points) or not box(x.points, y.points):
            found.append(f"edge {x.tag} polyline")
    return found


def test_every_case_and_example_is_imported(compared: list[Compared]) -> None:
    assert len(CASES) + len(EXAMPLES) == 53
    assert len(EXAMPLES) == 12
    assert len(compared) == (53 if ALL else len(FAST))


def test_the_same_bodies_faces_and_edges_as_before(compared: list[Compared]) -> None:
    wrong = {c.name: differences(c.before, c.after) for c in compared}
    wrong = {name: d for name, d in wrong.items() if d}
    assert not wrong, f"Imports that differ from before: {wrong}"
    # The counts, for the pull request's table: (bodies, faces, edges) per model.
    total = [sum(c.counts[k] for c in compared) for k in range(3)]
    print("\nmodel | bodies | faces | edges")
    for c in compared:
        print(f"{c.name} | {c.counts[0]} | {c.counts[1]} | {c.counts[2]}")
    print(f"all | {total[0]} | {total[1]} | {total[2]}")


def test_each_entity_carries_its_fingerprint(compared: list[Compared]) -> None:
    for c in compared:
        topo = c.after
        assert topo.software.kernel is not None, c.name
        for body in topo.bodies:
            assert body.fingerprint is not None and body.fingerprint.type == "solid", c.name
            assert body.fingerprint.size == pytest.approx(body.volume, rel=SAME)
        for face in topo.faces:
            assert face.fingerprint is not None, (c.name, face.tag)
            assert face.fingerprint.type == face.gmsh_type
            assert face.fingerprint.size == pytest.approx(face.area, rel=SAME)
            assert math.dist(face.fingerprint.centre, face.centroid) <= SAME * topo.size
            assert (face.radius is not None) == (face.gmsh_type in ("Cylinder", "Sphere", "Torus"))
        for edge in topo.edges or []:
            assert edge.fingerprint is not None, (c.name, edge.tag)
            assert edge.fingerprint.size == pytest.approx(edge.length, rel=SAME)


def test_each_imports_unblocked_with_a_check_report_and_sweep_classes(
    compared: list[Compared],
) -> None:
    # M20.2b (ADR-218): no case or example is blocked by the geometry check, no healing ran,
    # and every body carries the engine's sweep class.
    for c in compared:
        topo = c.after
        assert topo.check is not None and not topo.check.blocked, c.name
        assert [row.check for row in topo.check.checks][:2] == ["invalid_shape", "open_sheet"]
        assert topo.healing is not None and topo.healing.after == topo.healing.before, c.name
        for body in topo.bodies:
            assert body.sweep is not None and body.sweep.analysed, (c.name, body.tag)


def test_the_same_bonds_as_before(compared: list[Compared]) -> None:
    """The same face pairs touch, with areas sampled on the same display tessellation within its
    own sampling (the tessellation of the engine's model may place a node a little elsewhere)."""
    bonded = []
    for c in compared:
        pairs_before = [(b.faces, b.bodies) for b in c.before.bonds or []]
        pairs_after = [(b.faces, b.bodies) for b in c.after.bonds or []]
        assert pairs_after == pairs_before, c.name
        for x, y in zip(c.before.bonds or [], c.after.bonds or [], strict=True):
            assert y.area == pytest.approx(x.area, rel=0.05), (c.name, x.faces)
            assert y.gap <= c.after.bond_tolerance
        if pairs_after:
            bonded.append(c.name)
    assert "V-11-bonded-blocks" in bonded and "example bonded-assembly" in bonded


def test_only_the_assemblies_that_meet_over_a_part_of_a_face_are_imprinted(
    compared: list[Compared],
) -> None:
    """M20.26 (ADR-253): the import cuts a face only where two bodies meet over a part of it. Of
    the cases and examples that is acceptance case A (a nozzle through a shell and its pad), the
    bonded assembly (a post on a wider plate) and the saddle vessel (a shell on a saddle). Each
    gains the shared parts as faces of their own, keeps every body's volume and all of its
    surface, and is bonded between the same bodies, each bond now joining two faces of its own
    area."""
    assert {c.name for c in compared if c.imprinted is not None} == {
        name for name in IMPRINTED if ALL or name in FAST
    }
    for c in compared:
        if c.imprinted is None:
            # Not cut: nothing of the import but the record itself says the imprint ran.
            assert c.after.imprint is not None and c.after.imprint.status == "none", c.name
            assert c.after.imprint.cut_at is None and c.after.imprint.left_for is None
            continue
        as_read, cut = c.after, c.imprinted
        assert as_read.imprint is None and cut.imprint is not None
        assert cut.imprint.tolerance == cut.bond_tolerance
        assert [b.tag for b in cut.bodies] == [b.tag for b in as_read.bodies], c.name
        for x, y in zip(as_read.bodies, cut.bodies, strict=True):
            # The kernel's volume of a curved body is good to about 1e-5 of it (ADR-253).
            assert y.volume == pytest.approx(x.volume, rel=1e-4), (c.name, x.tag)
        assert len(cut.faces) > len(as_read.faces), c.name
        assert sum(f.area for f in cut.faces) == pytest.approx(
            sum(f.area for f in as_read.faces), rel=1e-6
        )
        assert all(len(f.bodies) == 1 for f in cut.faces), c.name
        # The same bodies are bonded, over the same area in all (sampled before on the display
        # tessellation of whole faces, now the area of the faces the bond joins).
        was, now = as_read.bonds or [], cut.bonds or []
        assert {tuple(b.bodies) for b in now} == {tuple(b.bodies) for b in was}, c.name
        assert len(now) == cut.imprint.interfaces, c.name
        assert sum(b.area for b in now) == pytest.approx(sum(b.area for b in was), rel=0.05)
        faces = {f.tag: f for f in cut.faces}
        for bond in now:
            assert bond.gap <= 1e-9 and bond.overlap == 0, (c.name, bond.faces)
            for tag in bond.faces:
                assert faces[tag].area == pytest.approx(bond.area, rel=0.01), (c.name, tag)
