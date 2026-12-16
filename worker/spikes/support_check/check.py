# SPDX-License-Identifier: AGPL-3.0-or-later
"""M2.2 support check: solve bars held by prescribed displacements and frictionless supports
with CalculiX and compare with closed-form answers (ADR-039).

Script only, like spikes/deck_check and spikes/solve_check (the fast tier runs no solver). It
checks what the deck generator and result reader alone decide for the new supports: a
prescribed value reaches the nodes, a frictionless face slides in its plane and not along its
normal (on an inclined plane through *TRANSFORM too), reactions are shared between supports
that meet at an edge, and setups that leave the part free or ask for two motions at once are
refused. Since M2.6 it also checks the elastic support: grounded springs along a leaning
face's normal, at nodes that a frictionless plane holds through local axes too, and the
support's reaction. Since M21.2 (ADR-291) it checks the cylindrical support on a turned,
moved rod and tube pulled along their axis: exactly, on a half tube built by hand whose element
faces run along the axis, held tangentially only (it contracts freely, the support carries
nothing); and on meshed parts, whose faceted sides make no state exact, a half rod held
radially (no lateral strain, the radial reaction 2·sigma_r·R·L) within stated margins that
close on a mesh half the size, and a whole tube held tangentially no further off than a
quarter of it on flat supports alone; and the refusals of a flat face, of a support that holds
nothing and of one that leaves the rod free to slide along and turn about its axis.

    cd worker && uv run python spikes/support_check/check.py [--out DIR]

Needs Gmsh's system libraries and `ccx` on the PATH. Exit status is non-zero if a check fails.
"""

import argparse
import math
import sys
import tempfile
import threading
from dataclasses import replace
from pathlib import Path

from clearfea_worker.deck import DeckError, generate_deck
from clearfea_worker.deck.elements import GMSH_EDGES
from clearfea_worker.geometry.importer import import_geometry
from clearfea_worker.meshing.mesher import mesh_geometry
from clearfea_worker.meshing.volume import VolumeMesh, read_volume_mesh
from clearfea_worker.results import read_results
from clearfea_worker.results.fields import von_mises_field
from clearfea_worker.solver import run_calculix
from clearfea_worker.spec.geometry_schema import Topology
from clearfea_worker.spec.simulation_schema import SimulationSpec

#: Bar in millimetres: length L along its own x axis, square section H, turned by ANGLE about z.
L, H = 200.0, 20.0
E_SI, NU = 2.1e11, 0.3
STRETCH_MM = 0.1  # prescribed end displacement
PULL_MPA = 50.0  # tension on the far end of the turned bar (entered as a negative pressure)
A_SI = (H / 1000) ** 2

Row = tuple[str, str, str, bool]


def write_bar(path: Path, angle: float) -> Path:
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        box = gmsh.model.occ.addBox(0, 0, 0, L, H, H)
        if angle:
            gmsh.model.occ.rotate([(3, box)], 0, 0, 0, 0, 0, 1, math.radians(angle))
        gmsh.model.occ.synchronize()
        gmsh.write(str(path))
    finally:
        gmsh.finalize()
    return path


def bar_faces(topology: Topology, angle: float) -> dict[str, int]:
    """Faces by name in the bar's own axes (x-, x+, y-, ...), found from their centroids."""
    c, s = math.cos(math.radians(angle)), math.sin(math.radians(angle))
    named = {}
    for face in topology.faces:
        x, y, z = (v * 1000 for v in face.centroid)
        local = (c * x + s * y, -s * x + c * y, z)
        for axis, size in enumerate((L, H, H)):
            for side, bound in (("-", 0.0), ("+", size)):
                if math.isclose(local[axis], bound, abs_tol=1e-6):
                    named[f"{'xyz'[axis]}{side}"] = face.tag
    assert len(named) == 6, named
    return named


def spec(supports: list[dict], loads: list[dict]) -> SimulationSpec:
    return SimulationSpec.model_validate(
        {
            "version": 1,
            "analysis": "linear_static",
            "geometryId": "support-check",
            "bodies": [{"tag": 1, "material": "steel"}],
            "materials": [
                {
                    "id": "steel",
                    "name": "Steel",
                    "model": "isotropic_elastic",
                    "youngsModulus": {"value": 210, "unit": "GPa"},
                    "poissonsRatio": NU,
                }
            ],
            "supports": supports,
            "loads": loads,
            "mesh": {"size": {"value": 5, "unit": "mm"}},
        }
    )


def frictionless(id_: str, faces: list[int]) -> dict:
    return {"id": id_, "type": "frictionless", "name": id_, "faces": faces}


def displacement(id_: str, faces: list[int], x, y="free", z="free") -> dict:  # type: ignore[no-untyped-def]
    return {"id": id_, "type": "displacement", "name": id_, "faces": faces, "x": x, "y": y, "z": z}


def mm(value: float) -> dict:
    return {"value": value, "unit": "mm"}


def solve(spec_: SimulationSpec, mesh: VolumeMesh, work: Path):  # type: ignore[no-untyped-def]
    work.mkdir(parents=True)
    deck = work / "job.inp"
    deck.write_text(generate_deck(spec_, mesh))
    run = run_calculix(deck, lambda line: None, threading.Event())
    if run.returncode != 0 or run.errors():
        raise RuntimeError(f"CalculiX failed in {work}: {run.errors()}")
    return read_results(spec_, mesh, work / "job.frd", work / "job.dat", "check")


def rel(a: float, b: float) -> float:
    return abs(a - b) / abs(b)


def prepare(root: Path, angle: float, order: int) -> tuple[VolumeMesh, dict[str, int]]:
    folder = root / f"bar-{angle:g}-p{order}"
    step = write_bar(folder.with_suffix(".step"), angle)
    import_geometry(step, folder / "import", None)
    topology = Topology.model_validate_json((folder / "import" / "topology.json").read_bytes())
    out = mesh_geometry(
        step, topology, folder / "mesh", scaling=1.0, size=0.005, unit="mm", order=order
    )
    return read_volume_mesh(out.mesh_path), bar_faces(topology, angle)


def stretched(root: Path, order: int) -> list[Row]:
    """Quarter-model bar on two symmetry planes, both ends held by prescribed displacements."""
    mesh, f = prepare(root, 0.0, order)
    s = spec(
        [
            frictionless("sym", [f["y-"], f["z-"]]),
            displacement("start", [f["x-"]], mm(0)),
            displacement("end", [f["x+"]], {"value": STRETCH_MM / 10, "unit": "cm"}),
        ],
        [],
    )
    fields, result = solve(s, mesh, root / f"stretched-p{order}")
    sigma = E_SI * STRETCH_MM / L
    mises = von_mises_field(fields)
    worst = max(rel(v, sigma) for v in mises)
    p = mesh.positions
    contraction = -NU * STRETCH_MM / L  # lateral strain
    lateral = max(
        abs(fields.displacement[3 * n + 1] - contraction * p[3 * n + 1])
        + abs(fields.displacement[3 * n + 2] - contraction * p[3 * n + 2])
        for n in range(mesh.node_count)
    )
    r = {x.support_id: x.force for x in result.reactions}
    force = sigma * A_SI
    total = [sum(v[i] for v in r.values()) for i in range(3)]
    return [
        (
            f"p{order} stretched: von Mises Ed/L at every node",
            f"{sigma:.6g} Pa",
            f"worst {worst:.2e}",
            worst < 1e-4,
        ),
        (
            f"p{order} stretched: sides contract by nu·eps·y, nu·eps·z",
            "0 m",
            f"{lateral:.2e} m",
            lateral < 1e-5 * STRETCH_MM / 1000,
        ),
        (
            f"p{order} stretched: end reaction",
            f"{force:.6g}, 0, 0 N",
            ", ".join(f"{v:.6g}" for v in r["end"]),
            rel(r["end"][0], force) < 1e-6 and max(map(abs, r["end"][1:])) < 1e-6 * force,
        ),
        (
            f"p{order} stretched: start reaction",
            f"{-force:.6g}, 0, 0 N",
            ", ".join(f"{v:.6g}" for v in r["start"]),
            rel(r["start"][0], -force) < 1e-6,
        ),
        (
            f"p{order} stretched: symmetry planes carry nothing",
            "0 N",
            ", ".join(f"{v:.3g}" for v in r["sym"]),
            max(map(abs, r["sym"])) < 1e-6 * force,
        ),
        (
            f"p{order} stretched: reactions balance",
            "0 N",
            ", ".join(f"{v:.3g}" for v in total),
            max(map(abs, total)) < 1e-6 * force,
        ),
    ]


def turned(root: Path, order: int) -> list[Row]:
    """The bar turned 30° about z: its start and one side on inclined frictionless planes,
    the base on z = 0, pulled by a uniform tension on the far end."""
    angle = 30.0
    mesh, f = prepare(root, angle, order)
    s = spec(
        [
            frictionless("start", [f["x-"]]),
            frictionless("side", [f["y-"]]),
            frictionless("base", [f["z-"]]),
        ],
        [
            {
                "id": "pull",
                "type": "pressure",
                "name": "pull",
                "faces": [f["x+"]],
                "magnitude": {"value": -PULL_MPA, "unit": "MPa"},
            }
        ],
    )
    fields, result = solve(s, mesh, root / f"turned-p{order}")
    sigma = PULL_MPA * 1e6
    mises = von_mises_field(fields)
    worst = max(rel(v, sigma) for v in mises)
    c, sn = math.cos(math.radians(angle)), math.sin(math.radians(angle))
    eps = sigma / E_SI
    p = mesh.positions
    off = 0.0
    for n in range(mesh.node_count):
        x, y, z = p[3 * n : 3 * n + 3]
        lx, ly = c * x + sn * y, -sn * x + c * y
        ux, uy, uz = (eps * lx, -NU * eps * ly, -NU * eps * z)  # in the bar's axes
        exact = (c * ux - sn * uy, sn * ux + c * uy, uz)
        off = max(off, max(abs(fields.displacement[3 * n + i] - exact[i]) for i in range(3)))
    force = sigma * A_SI
    r = {x.support_id: x.force for x in result.reactions}
    return [
        (
            f"p{order} turned: von Mises = tension at every node",
            f"{sigma:.6g} Pa",
            f"worst {worst:.2e}",
            worst < 1e-4,
        ),
        (
            f"p{order} turned: displacement field exact",
            "0 m",
            f"{off:.2e} m",
            off < 1e-5 * eps * L / 1000,
        ),
        (
            f"p{order} turned: start reaction along the bar",
            f"{-force * c:.6g}, {-force * sn:.6g}, 0 N",
            ", ".join(f"{v:.6g}" for v in r["start"]),
            math.dist(r["start"], (-force * c, -force * sn, 0)) < 1e-6 * force,
        ),
        (
            f"p{order} turned: side and base carry nothing",
            "0 N",
            ", ".join(f"{v:.3g}" for v in (*r["side"], *r["base"])),
            max(map(abs, (*r["side"], *r["base"]))) < 1e-6 * force,
        ),
    ]


#: Foundation stiffness and the pressure pushing the turned bar into it (M2.6).
K_N_MM3, PRESS_MPA = 1000.0, 10.0


def on_foundation(root: Path, order: int) -> list[Row]:
    """The turned bar with its leaning side y- on an elastic support (M2.6), the start and the
    base on frictionless planes, pressed into the foundation by a pressure on the side y+."""
    angle = 30.0
    mesh, f = prepare(root, angle, order)
    s = spec(
        [
            frictionless("start", [f["x-"]]),
            frictionless("base", [f["z-"]]),
            {
                "id": "soil",
                "type": "elastic",
                "name": "soil",
                "faces": [f["y-"]],
                "stiffness": {"value": K_N_MM3, "unit": "N/mm³"},
            },
        ],
        [
            {
                "id": "press",
                "type": "pressure",
                "name": "press",
                "faces": [f["y+"]],
                "magnitude": {"value": PRESS_MPA, "unit": "MPa"},
            }
        ],
    )
    fields, result = solve(s, mesh, root / f"foundation-p{order}")
    sigma = PRESS_MPA * 1e6
    k = K_N_MM3 * 1e9
    mises = von_mises_field(fields)
    worst = max(rel(v, sigma) for v in mises)
    c, sn = math.cos(math.radians(angle)), math.sin(math.radians(angle))
    eps = sigma / E_SI
    settle = sigma / k
    p = mesh.positions
    off = 0.0
    for n in range(mesh.node_count):
        x, y, z = p[3 * n : 3 * n + 3]
        lx, ly = c * x + sn * y, -sn * x + c * y
        # Uniform compression across the bar on a foundation that gives way by p / k.
        ux, uy, uz = (NU * eps * lx, -settle - eps * ly, NU * eps * z)
        exact = (c * ux - sn * uy, sn * ux + c * uy, uz)
        off = max(off, max(abs(fields.displacement[3 * n + i] - exact[i]) for i in range(3)))
    force = sigma * L * H / 1e6
    r = {x.support_id: x.force for x in result.reactions}
    return [
        (
            f"p{order} foundation: von Mises = pressure at every node",
            f"{sigma:.6g} Pa",
            f"worst {worst:.2e}",
            worst < 1e-4,
        ),
        (
            f"p{order} foundation: settles by p/k, displacement field exact",
            f"{settle:.6g} m settlement, 0 m off",
            f"{off:.2e} m off",
            off < 1e-5 * settle,
        ),
        (
            f"p{order} foundation: elastic support pushes back p·A along the side's normal",
            f"{-force * sn:.6g}, {force * c:.6g}, 0 N",
            ", ".join(f"{v:.6g}" for v in r["soil"]),
            math.dist(r["soil"], (-force * sn, force * c, 0)) < 1e-5 * force,
        ),
        (
            f"p{order} foundation: start and base carry nothing",
            "0 N",
            ", ".join(f"{v:.3g}" for v in (*r["start"], *r["base"])),
            max(map(abs, (*r["start"], *r["base"]))) < 1e-5 * force,
        ),
    ]


#: The rod and the tube of the cylindrical checks (M21.2), in millimetres: outer radius, bore
#: radius, length along the axis, and the pull on the far end.
ROD_R, TUBE_A, ROD_L, ROD_PULL_MPA = 20.0, 12.0, 100.0, 40.0
#: The turn about x then about z, and the move, that put the axis off every global direction.
ROD_TURN_X, ROD_TURN_Z, ROD_MOVE = 25.0, 30.0, (100.0, 50.0, 20.0)


def _rod_frame() -> list[list[float]]:
    """The rod's own axes in global ones: columns are its x, y and z (the axis) directions."""
    ax, az = math.radians(ROD_TURN_X), math.radians(ROD_TURN_Z)
    rx = [[1, 0, 0], [0, math.cos(ax), -math.sin(ax)], [0, math.sin(ax), math.cos(ax)]]
    rz = [[math.cos(az), -math.sin(az), 0], [math.sin(az), math.cos(az), 0], [0, 0, 1]]
    return [[sum(rz[i][k] * rx[k][j] for k in range(3)) for j in range(3)] for i in range(3)]


def write_rod(path: Path, bore: float, part: str) -> Path:
    """A rod (bore 0) or tube along z from 0 to ROD_L, turned and moved: ``part`` "whole", "half"
    (y >= 0) or "quarter" (x >= 0 and y >= 0)."""
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        occ = gmsh.model.occ
        body = [(3, occ.addCylinder(0, 0, 0, 0, 0, ROD_L, ROD_R))]
        if bore:
            body, _ = occ.cut(body, [(3, occ.addCylinder(0, 0, 0, 0, 0, ROD_L, bore))])
        if part != "whole":
            x0 = 0 if part == "quarter" else -2 * ROD_R
            box = occ.addBox(x0, 0, -1, 4 * ROD_R, 2 * ROD_R, ROD_L + 2)
            body, _ = occ.intersect(body, [(3, box)])
        occ.rotate(body, 0, 0, 0, 1, 0, 0, math.radians(ROD_TURN_X))
        occ.rotate(body, 0, 0, 0, 0, 0, 1, math.radians(ROD_TURN_Z))
        occ.translate(body, *ROD_MOVE)
        occ.synchronize()
        gmsh.write(str(path))
    finally:
        gmsh.finalize()
    return path


def _local(point_mm: list[float]) -> list[float]:
    frame = _rod_frame()
    d = [point_mm[i] - ROD_MOVE[i] for i in range(3)]
    return [sum(frame[i][j] * d[i] for i in range(3)) for j in range(3)]


def rod_faces(topology: Topology) -> dict[str, int]:
    """Faces by name: base and top (the ends), symmetry (y = 0 of a half or quarter), across
    (x = 0 of a quarter), outside and bore."""
    named: dict[str, int] = {}
    for face in topology.faces:
        x, y, z = _local([v * 1000 for v in face.centroid])
        if face.type == "plane":
            name = (
                "base"
                if abs(z) < 1e-6
                else "top"
                if abs(z - ROD_L) < 1e-6
                else "symmetry"
                if abs(y) < 1e-6
                else "across"
            )
            assert name != "across" or abs(x) < 1e-6, (face.tag, x, y, z)
        else:
            assert face.type == "cylinder", face
            name = "outside" if (face.radius or 0) * 1000 > (ROD_R + TUBE_A) / 2 else "bore"
        assert name not in named, (name, face.tag)
        named[name] = face.tag
    return named


#: Mesh sizes (m) of the meshed rods and tubes by element order: straight-sided elements need
#: a finer mesh round a 20 mm radius to pass the mesh job's volume check (0.5 %, M20.39).
ROD_SIZE = {1: 0.0025, 2: 0.005}


def prepare_rod(
    root: Path, bore: float, part: str, order: int, finer: int = 1
) -> tuple[VolumeMesh, dict[str, int]]:
    """The rod or tube meshed by the mesh job's own function, at ROD_SIZE / ``finer``."""
    size = ROD_SIZE[order] / finer
    folder = root / f"{'tube' if bore else 'rod'}-{part}-p{order}-{round(size * 1e6)}um"
    step = write_rod(folder.with_name(folder.name + "-part.step"), bore, part)
    import_geometry(step, folder / "import", None)
    topology = Topology.model_validate_json((folder / "import" / "topology.json").read_bytes())
    out = mesh_geometry(
        step, topology, folder / "mesh", scaling=1.0, size=size, unit="mm", order=order
    )
    return read_volume_mesh(out.mesh_path), rod_faces(topology)


def cylindrical(id_: str, faces: list[int], radial: str, tangential: str, axial: str) -> dict:
    return {
        "id": id_,
        "type": "cylindrical",
        "name": id_,
        "faces": faces,
        "radial": radial,
        "tangential": tangential,
        "axial": axial,
    }


def _pull(face: int) -> list[dict]:
    return [
        {
            "id": "pull",
            "type": "pressure",
            "name": "pull",
            "faces": [face],
            "magnitude": {"value": -ROD_PULL_MPA, "unit": "MPa"},
        }
    ]


def _field_off(fields, mesh: VolumeMesh, exact) -> float:  # type: ignore[no-untyped-def]
    """The largest difference between the solved displacement and exact(local position), both
    global, over every node."""
    frame = _rod_frame()
    p = mesh.positions
    off = 0.0
    for n in range(mesh.node_count):
        local = _local([1000 * v for v in p[3 * n : 3 * n + 3]])
        u_local = exact([v / 1000 for v in local])
        u = [sum(frame[i][j] * u_local[j] for j in range(3)) for i in range(3)]
        off = max(off, max(abs(fields.displacement[3 * n + i] - u[i]) for i in range(3)))
    return off


def _global(v: list[float]) -> list[float]:
    frame = _rod_frame()
    return [sum(frame[i][j] * v[j] for j in range(3)) for i in range(3)]


def _contracting(fields, mesh: VolumeMesh) -> tuple[float, float]:  # type: ignore[no-untyped-def]
    """How far a tube pulled along its axis and free across it is from the exact state: the
    worst relative error of von Mises against the pull, and the largest displacement error
    (m) against u = -nu·eps·r across, eps·z along."""
    sz = ROD_PULL_MPA * 1e6
    ez = sz / E_SI
    off = _field_off(fields, mesh, lambda q: (-NU * ez * q[0], -NU * ez * q[1], ez * q[2]))
    return max(rel(v, sz) for v in von_mises_field(fields)), off


def _held_across(fields, mesh: VolumeMesh) -> tuple[float, float]:  # type: ignore[no-untyped-def]
    """As _contracting for a rod held across: no lateral strain, sigma_r = sigma_theta =
    nu/(1 - nu)·sigma_z, eps_z = sigma_z (1 + nu)(1 - 2 nu) / (E (1 - nu))."""
    sz = ROD_PULL_MPA * 1e6
    sr = NU / (1 - NU) * sz
    ez = sz * (1 + NU) * (1 - 2 * NU) / (E_SI * (1 - NU))
    off = _field_off(fields, mesh, lambda q: (0.0, 0.0, ez * q[2]))
    return max(rel(v, abs(sz - sr)) for v in von_mises_field(fields)), off


def _rod_place(p: tuple[float, float, float]) -> tuple[float, float, float]:
    """tet_ring's ring map, in the rod's own axes (m), turned and moved as the meshed rods."""
    g = _global(list(p))
    return (g[0] + ROD_MOVE[0] / 1000, g[1] + ROD_MOVE[1] / 1000, g[2] + ROD_MOVE[2] / 1000)


def _straight_sided(mesh: VolumeMesh) -> VolumeMesh:
    """``mesh`` (10-node tetrahedra) with every mid-edge node put halfway along its edge."""
    p = list(mesh.positions)
    for e in range(mesh.element_count):
        nodes = mesh.elements[10 * e : 10 * e + 10]
        for k, (a, b) in enumerate(GMSH_EDGES):
            for i in range(3):
                p[3 * nodes[4 + k] + i] = (p[3 * nodes[a] + i] + p[3 * nodes[b] + i]) / 2
    return replace(mesh, positions=p)


def axial_tube(root: Path, order: int) -> list[Row]:
    """A half tube built by hand (tests.deck_meshes.tet_ring), every element face on its bore
    and outside running along the axis, turned and moved as the meshed ones, its elements
    straight-sided; its outside held tangentially only, on a frictionless base, pulled along
    its axis. The elements reproduce the state exactly: it contracts freely (u = -nu·eps·r
    across, eps·z along), the support only stops it turning and sliding across, and carries
    nothing. The meshed tubes below cannot be exact: their faceted sides lean off the axis,
    and a curved 10-node element does not reproduce a uniform state under CalculiX's
    four-point rule, both whatever holds the body."""
    from tests.deck_meshes import ring_place, tet_ring

    mesh = tet_ring(
        (2, 16, 8),
        ring_place(TUBE_A / 1000, ROD_R / 1000, math.pi, ROD_L / 1000, _rod_place),
        order,
    )
    if order == 2:
        mesh = _straight_sided(mesh)
    s = spec(
        [cylindrical("outside", [2], "free", "fixed", "free"), frictionless("base", [5])],
        _pull(6),
    )
    fields, result = solve(s, mesh, root / f"axial-tube-p{order}")
    worst, off = _contracting(fields, mesh)
    r = {x.support_id: x.force for x in result.reactions}
    sz = ROD_PULL_MPA * 1e6
    end = sz * math.pi * (ROD_R**2 - TUBE_A**2) / 2 / 1e6
    return [
        (
            f"p{order} tube built along its axis, held round: von Mises = pull at every node",
            f"{sz:.6g} Pa",
            f"worst {worst:.2e}",
            worst < 1e-4,
        ),
        (
            f"p{order} tube built along its axis, held round: contracts freely, field exact",
            "0 m off",
            f"{off:.2e} m off",
            off < 1e-5 * sz / E_SI * ROD_L / 1000,
        ),
        (
            f"p{order} tube built along its axis, held round: support carries nothing",
            "0 N",
            ", ".join(f"{v:.3g}" for v in r["outside"]),
            max(map(abs, r["outside"])) < 1e-6 * end,
        ),
    ]


def held_rod(root: Path, order: int) -> list[Row]:
    """A meshed half rod, its outside held radially by a cylindrical support (tangential and
    axial free), on a frictionless base and symmetry plane, pulled along its axis. Nothing can
    contract across it, so the state is uniform (_held_across), and the support pulls the
    curved half out by sigma_r·2R·L along the rod's own y. Each node is held along its own
    radial direction from the axis, as CalculiX's cylindrical *TRANSFORM would hold it, which
    is not quite square to the flat element faces between nodes: so the state is not exact
    where the faces end (the top and the symmetry plane), and comes closer on a finer mesh."""
    sz = ROD_PULL_MPA * 1e6
    sr = NU / (1 - NU) * sz
    ez = sz * (1 + NU) * (1 - 2 * NU) / (E_SI * (1 - NU))
    radial = _global([0.0, sr * 2 * ROD_R * ROD_L / 1e6, 0.0])
    end = sz * math.pi * ROD_R**2 / 2 / 1e6
    got: list[tuple[float, float, dict[str, list[float]], list[float]]] = []
    for finer in (1, 2):
        mesh, f = prepare_rod(root, 0.0, "half", order, finer)
        s = spec(
            [
                cylindrical("outside", [f["outside"]], "fixed", "free", "free"),
                frictionless("base", [f["base"]]),
                frictionless("symmetry", [f["symmetry"]]),
            ],
            _pull(f["top"]),
        )
        fields, result = solve(s, mesh, root / f"held-rod-p{order}-{finer}")
        worst, off = _held_across(fields, mesh)
        reactions = {x.support_id: list(x.force) for x in result.reactions}
        applied = [sum(load.force[i] for load in result.loads or []) for i in range(3)]
        got.append((worst, off, reactions, applied))
    (worst, off, r, applied), (worst2, off2, r2, _) = got
    pulled = math.dist(r["outside"], radial) / math.hypot(*radial)
    pulled2 = math.dist(r2["outside"], radial) / math.hypot(*radial)
    return [
        (
            f"p{order} held rod: von Mises |sigma_z - sigma_r| within 1 % at every node, closer "
            "on a mesh half the size",
            f"{abs(sz - sr):.6g} Pa",
            f"worst {worst:.2e}, then {worst2:.2e}",
            worst < 1e-2 and worst2 < worst,
        ),
        (
            f"p{order} held rod: displacement eps_z·z along the axis only, within 0.1 % of "
            "eps_z·L, under half as far off on a mesh half the size",
            "0 m off",
            f"{off:.2e} m off, then {off2:.2e}",
            off < 1e-3 * ez * ROD_L / 1000 and off2 < off / 2,
        ),
        (
            f"p{order} held rod: cylindrical support pulls out sigma_r·2R·L within 0.5 %, "
            "closer on a mesh half the size",
            ", ".join(f"{v:.6g}" for v in radial) + " N",
            ", ".join(f"{v:.6g}" for v in r["outside"]) + f" ({pulled:.1e}, then {pulled2:.1e})",
            pulled < 5e-3 and pulled2 < pulled,
        ),
        (
            f"p{order} held rod: base carries the pull as applied (on the meshed end's area, "
            "within 0.5 % of sigma_z·pi·R²/2)",
            ", ".join(f"{-v:.6g}" for v in applied) + " N",
            ", ".join(f"{v:.6g}" for v in r["base"]),
            math.dist(r["base"], [-v for v in applied]) < 1e-5 * end
            and math.dist(applied, _global([0.0, 0.0, end])) < 5e-3 * end,
        ),
    ]


def turning_tube(root: Path, order: int) -> list[Row]:
    """A meshed whole tube, its outside held tangentially only by a cylindrical support, on a
    frictionless base, pulled along its axis: it contracts freely, the support only stops it
    turning and sliding across, and carries nothing. Its faceted sides lean off the axis, so
    the state is not exact; a meshed quarter of it on frictionless cuts and base alone, no
    cylindrical support, is as far off, which is the mesh, not the support."""
    mesh, f = prepare_rod(root, TUBE_A, "whole", order)
    s = spec(
        [
            cylindrical("outside", [f["outside"]], "free", "fixed", "free"),
            frictionless("base", [f["base"]]),
        ],
        _pull(f["top"]),
    )
    fields, result = solve(s, mesh, root / f"turning-tube-p{order}")
    worst, off = _contracting(fields, mesh)
    quarter, q = prepare_rod(root, TUBE_A, "quarter", order)
    plain = spec(
        [frictionless("cuts", [q["symmetry"], q["across"]]), frictionless("base", [q["base"]])],
        _pull(q["top"]),
    )
    plain_fields, _ = solve(plain, quarter, root / f"quarter-tube-p{order}")
    plain_worst, plain_off = _contracting(plain_fields, quarter)
    r = {x.support_id: x.force for x in result.reactions}
    end = ROD_PULL_MPA * 1e6 * math.pi * (ROD_R**2 - TUBE_A**2) / 1e6
    return [
        (
            f"p{order} tube held round: von Mises off the pull no more than the quarter tube's "
            "on flat supports (1.5 times)",
            f"quarter {plain_worst:.2e}",
            f"worst {worst:.2e}",
            worst < 1.5 * plain_worst,
        ),
        (
            f"p{order} tube held round: displacement off the free contraction no more than the "
            "quarter tube's (1.5 times)",
            f"quarter {plain_off:.2e} m",
            f"{off:.2e} m off",
            off < 1.5 * plain_off,
        ),
        (
            f"p{order} tube held round: cylindrical support carries nothing",
            "0 N",
            ", ".join(f"{v:.3g}" for v in r["outside"]),
            max(map(abs, r["outside"])) < 1e-6 * end,
        ),
    ]


def refusals(root: Path) -> list[Row]:
    mesh, f = prepare(root, 0.0, 1)
    pull = [
        {
            "id": "p",
            "type": "pressure",
            "name": "p",
            "faces": [f["x+"]],
            "magnitude": {"value": -1, "unit": "MPa"},
        }
    ]
    rows = []
    cases = [
        (
            "one symmetry plane leaves the part free",
            spec([frictionless("sym", [f["x-"]])], pull),
            "slide along y, slide along z and turn about the x axis",
        ),
        (
            "an elastic support alone on one face leaves the part free",
            spec(
                [
                    {
                        "id": "e",
                        "type": "elastic",
                        "name": "e",
                        "faces": [f["z-"]],
                        "stiffness": {"value": 1, "unit": "N/mm³"},
                    }
                ],
                pull,
            ),
            "slide along x, slide along y and turn about the z axis",
        ),
        (
            "all components free holds nothing",
            spec([displacement("d", [f["x-"]], "free")], pull),
            "leaves every component free",
        ),
        (
            "fixed face and a moved neighbour disagree",
            spec(
                [
                    {"id": "f", "type": "fixed", "name": "f", "faces": [f["x-"]]},
                    displacement("d", [f["y-"]], "free", mm(0.1)),
                ],
                pull,
            ),
            "ask it to move in different ways",
        ),
        (
            "a prescribed move along a frictionless normal disagrees",
            spec(
                [
                    frictionless("sym", [f["x-"], f["y-"], f["z-"]]),
                    displacement("d", [f["y+"]], mm(0.1)),
                ],
                pull,
            ),
            "ask it to move in different ways",
        ),
    ]
    rod, g = prepare_rod(root, 0.0, "half", 1)
    rod_pull = _pull(g["top"])
    more = [
        (
            "a cylindrical support on a flat face",
            spec([cylindrical("c", [g["symmetry"]], "fixed", "free", "free")], rod_pull),
            "is flat in the mesh",
        ),
        (
            "a cylindrical support that fixes no direction",
            spec([cylindrical("c", [g["outside"]], "free", "free", "free")], rod_pull),
            "so it holds nothing",
        ),
        (
            "a cylindrical support held radially alone leaves the rod free",
            spec([cylindrical("c", [g["outside"]], "fixed", "free", "free")], rod_pull),
            f"slide along the axis of face {g['outside']} and turn about the axis of face",
        ),
    ]
    for name, s, expected in more:
        try:
            generate_deck(s, rod)
            got = "deck written"
        except DeckError as error:
            got = str(error)
        rows.append((f"refused: {name}", expected, got[:90], expected in got))
    for name, s, expected in cases:
        try:
            generate_deck(s, mesh)
            got = "deck written"
        except DeckError as error:
            got = str(error)
        rows.append((f"refused: {name}", expected, got[:90], expected in got))
    return rows


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, default=None)
    args = parser.parse_args()
    root = args.out or Path(tempfile.mkdtemp(prefix="support-check-"))
    root.mkdir(parents=True, exist_ok=True)
    rows: list[Row] = []
    for order in (1, 2):
        rows += stretched(root, order)
        rows += turned(root, order)
        rows += on_foundation(root, order)
        rows += axial_tube(root, order)
        rows += held_rod(root, order)
        rows += turning_tube(root, order)
    rows += refusals(root)
    print("| Check | Expected | Got | OK |\n| --- | --- | --- | --- |")
    for name, expected, got, ok in rows:
        print(f"| {name} | {expected} | {got} | {'yes' if ok else 'NO'} |")
    failed = sum(not ok for *_, ok in rows)
    print(f"\n{len(rows) - failed} of {len(rows)} checks pass. Files in {root}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
