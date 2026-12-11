# SPDX-License-Identifier: AGPL-3.0-or-later
"""M20.5a hex check: solve decks of 20-node hexahedra with CalculiX and compare with closed-form
answers and with the loads the result reader takes out of the reactions (ADR-214). Since
M20.5b also the thermal conditions on them (thermal.py, ADR-217): the thermal slab, the hollow
cylinder with convection, a thermal stress bar and the heat flows the reader integrates.

Script only, not part of the worker package or its tests (the fast tier runs no solver). The
meshes are built by hand (tests/deck_meshes.py), since no mesher makes hexahedra before M20.8a.

    cd worker && uv run python spikes/hex_check/check.py [--out DIR]

Needs `ccx` on the PATH (the worker image has it). Exit status is non-zero if a check fails.
"""

import argparse
import math
import subprocess
import sys
import tempfile
from collections.abc import Callable
from dataclasses import replace
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from bonds import CHECKS as BOND_CHECKS  # noqa: E402
from thermal import CHECKS as THERMAL_CHECKS  # noqa: E402

from clearfea_worker.deck import REACTION_SET, generate_deck  # noqa: E402
from clearfea_worker.deck.applied import force_loads  # noqa: E402
from clearfea_worker.deck.elements import HEX_GMSH_EDGES, Cells  # noqa: E402
from clearfea_worker.deck.loads import (  # noqa: E402
    body_load,
    body_nodal_forces,
    densities,
    elastic_springs,
    element_face_pressures,
    pressure_nodal_loads,
    spring_forces,
)
from clearfea_worker.meshing.volume import VolumeMesh  # noqa: E402
from clearfea_worker.results import read_results, write_viewer_files  # noqa: E402
from clearfea_worker.results.dat import read_node_forces  # noqa: E402
from clearfea_worker.results.modal import frequency, read_eigenvalues  # noqa: E402
from clearfea_worker.spec.simulation_schema import SimulationSpec  # noqa: E402
from tests.deck_meshes import hex_and_tets, hex_beside_tet_cube, hex_block  # noqa: E402

E, NU, P = 200e9, 0.3, 1e6
LX, LY, LZ = 0.02, 0.01, 0.01
INTEGRATION = {"C3D20R": frozenset(), "C3D20": frozenset({1})}


def q(value: float, unit: str) -> dict:
    return {"value": value, "unit": unit}


def spec(supports: list[dict], loads: list[dict], **more: object) -> SimulationSpec:
    data: dict = {
        "version": 1,
        "analysis": "linear_static",
        "geometryId": "00000000-0000-4000-8000-000000000005",
        "bodies": [{"tag": 1, "material": "steel"}],
        "materials": [
            {
                "id": "steel",
                "name": "Steel",
                "model": "isotropic_elastic",
                "youngsModulus": q(E, "Pa"),
                "poissonsRatio": NU,
                "density": q(7850, "kg/m³"),
            }
        ],
        "supports": supports,
        "loads": loads,
        "mesh": {"size": q(5, "mm")},
    }
    data.update(more)
    return SimulationSpec.model_validate(data)


def fixed(faces: list[int]) -> dict:
    return {"id": "fixed", "type": "fixed", "name": "Fixed", "faces": faces}


def plane(faces: list[int]) -> dict:
    return {"id": "sym", "type": "frictionless", "name": "Symmetry", "faces": faces}


def pressure(faces: list[int], value: float = P) -> dict:
    return {
        "id": "p",
        "type": "pressure",
        "name": "Pressure",
        "faces": faces,
        "magnitude": q(value, "Pa"),
    }


def distorted(mesh: VolumeMesh) -> VolumeMesh:
    """The block with its middle corner node moved off the grid (every element changes shape)
    and every mid-edge node put back at the middle of its straight edge."""
    positions = list(mesh.positions)
    cells = Cells(mesh)
    middle = min(
        range(mesh.node_count),
        key=lambda n: sum((positions[3 * n + i] - (LX, LY, LZ)[i] / 2) ** 2 for i in range(3)),
    )
    for i, d in enumerate((0.0013, -0.0011, 0.0009)):
        positions[3 * middle + i] += d
    for e in range(mesh.element_count):
        nodes = cells.nodes(e)
        for k, (a, b) in enumerate(HEX_GMSH_EDGES):
            for i in range(3):
                positions[3 * nodes[8 + k] + i] = (
                    positions[3 * nodes[a] + i] + positions[3 * nodes[b] + i]
                ) / 2
    return replace(mesh, positions=positions)


def bulged(x: tuple[float, float, float]) -> tuple[float, float, float]:
    y, z = x[1] / LY, x[2] / LZ
    return (x[0] + 0.001 * (x[0] / LX) * 16 * y * (1 - y) * z * (1 - z), x[1], x[2])


def solve(text: str, work: Path, name: str) -> Path:
    (work / f"{name}.inp").write_text(text)
    run = subprocess.run(["ccx", "-i", name], cwd=work, capture_output=True, text=True)
    if run.returncode != 0 or "*ERROR" in run.stdout:
        raise RuntimeError(f"CalculiX failed on {name}:\n{run.stdout[-2000:]}")
    return work / name


def frd_blocks(path: Path, name: str) -> dict[int, list[float]]:
    """A nodal block of the .frd file (" -4  DISP", " -4  STRESS"), node -> values."""
    out: dict[int, list[float]] = {}
    inside = False
    for line in path.read_text().splitlines():
        if line.startswith(f" -4  {name}"):
            inside = True
        elif inside and line.startswith(" -3"):
            break
        elif inside and line.startswith(" -1"):
            node = int(line[3:13])
            values = line[13:]
            out[node] = [float(values[12 * k : 12 * k + 12]) for k in range(len(values) // 12)]
    return out


def held_sum(base: Path) -> list[float]:
    forces = read_node_forces(base.with_suffix(".dat"), REACTION_SET).values()
    return [sum(f[i] for f in forces) for i in range(3)]


def held_nodes(base: Path) -> set[int]:
    # read_node_forces gives 0-based nodes.
    return set(read_node_forces(base.with_suffix(".dat"), REACTION_SET))


Row = tuple[str, str, str, bool]
ROWS: list[Row] = []


def row(check: str, got: str, want: str, ok: bool) -> None:
    ROWS.append((check, got, want, ok))
    print(f"{'ok    ' if ok else 'NOT OK'}  {check}: {got} (want {want})", flush=True)


def patch_test(work: Path) -> None:
    """A distorted 2 x 2 x 2 block on three symmetry planes, pressed by P on x = LX: uniform
    stress -P along x everywhere, the exact linear displacement at every node."""
    mesh = distorted(hex_block((2, 2, 2)))
    model = spec([plane([1, 3, 5])], [pressure([2])])
    for element, full in INTEGRATION.items():
        base = solve(
            generate_deck(model, mesh, full_integration_bodies=full), work, f"patch-{element}"
        )
        u = frd_blocks(base.with_suffix(".frd"), "DISP")
        s = frd_blocks(base.with_suffix(".frd"), "STRESS")
        p = mesh.positions
        worst_u = 0.0
        for n in range(mesh.node_count):
            x, y, z = p[3 * n : 3 * n + 3]
            exact = (-P * x / E, NU * P * y / E, NU * P * z / E)
            worst_u = max(worst_u, max(abs(u[n + 1][i] - exact[i]) for i in range(3)))
        scale = P * LX / E
        row(
            f"patch test {element}: displacement at all {mesh.node_count} nodes",
            f"worst error {worst_u / scale:.1e} of P·L/E",
            "< 1e-5 (the .frd's digits)",
            worst_u < 1e-5 * scale,
        )
        worst_s = max(max(abs(v[0] + P), *(abs(c) for c in v[1:6])) for v in s.values())
        row(
            f"patch test {element}: stress at every node",
            f"worst error {worst_s / P:.1e} of P",
            "< 1e-4, as the C3D10 reference",
            worst_s < 1e-4 * P,
        )


def face_numbers(work: Path) -> None:
    """Each side pressed in turn, the opposite side fixed: the reaction is P A along the
    pressed side's outward normal, on every element's own CalculiX face number."""
    mesh = distorted(hex_block((2, 2, 2)))
    sides = {1: (0, -1), 2: (0, 1), 3: (1, -1), 4: (1, 1), 5: (2, -1), 6: (2, 1)}
    opposite = {1: 2, 2: 1, 3: 4, 4: 3, 5: 6, 6: 5}
    area = {0: LY * LZ, 1: LX * LZ, 2: LX * LY}
    for tag, (axis, sign) in sides.items():
        model = spec([fixed([opposite[tag]])], [pressure([tag])])
        numbers = sorted({n for _, n in element_face_pressures(model, mesh)})
        base = solve(generate_deck(model, mesh), work, f"face-{tag}")
        got = held_sum(base)
        want = [0.0, 0.0, 0.0]
        want[axis] = sign * P * area[axis]
        gap = max(abs(got[i] - want[i]) for i in range(3))
        row(
            f"side {tag} pressed (CalculiX face {', '.join(f'P{n}' for n in numbers)})",
            "reaction " + ", ".join(f"{c:.6g}" for c in got) + " N",
            ", ".join(f"{c:.6g}" for c in want),
            gap < 1e-6 * P * area[axis],
        )


def applied_loads(work: Path) -> None:
    """On a block with a curved side, fixed at x = 0: every side but that one pressed, plus
    gravity and spin. CalculiX's reactions at the held nodes hold its applied loads there; the
    sum must be minus every load plus the loads on held nodes, as pressure_nodal_loads and
    body_nodal_forces work them out for the element written (2 x 2 or 3 x 3 rules)."""
    mesh = hex_block((2, 2, 2), place=bulged)
    loads = [
        pressure([2, 3, 4, 5, 6]),
        {
            "id": "g",
            "type": "gravity",
            "name": "Weight",
            "x": q(0, "m/s²"),
            "y": q(0, "m/s²"),
            "z": q(-2000, "m/s²"),
        },
        {
            "id": "w",
            "type": "centrifugal",
            "name": "Spin",
            "angularVelocity": q(30000, "rpm"),
            "axisPoint": {"x": q(0, "m"), "y": q(0, "m"), "z": q(0, "m")},
            "axisDirection": {"x": 0, "y": 0, "z": 1},
        },
    ]
    model = spec([fixed([1])], loads)
    for element, full in INTEGRATION.items():
        base = solve(
            generate_deck(model, mesh, full_integration_bodies=full), work, f"applied-{element}"
        )
        held = held_nodes(base)
        nodal = pressure_nodal_loads(mesh, element_face_pressures(model, mesh), full)
        load = body_load(model)
        assert load is not None
        body = body_nodal_forces(mesh, densities(model, mesh), load, full=full)
        total = [0.0, 0.0, 0.0]
        on_held = [0.0, 0.0, 0.0]
        for forces in (nodal, body):
            for n, f in forces.items():
                for i in range(3):
                    total[i] += f[i]
                    if n in held:
                        on_held[i] += f[i]
        want = [on_held[i] - total[i] for i in range(3)]
        got = held_sum(base)
        size = max(abs(c) for c in total)
        gap = max(abs(got[i] - want[i]) for i in range(3))
        row(
            f"loads applied at held nodes, {element}, curved side",
            f"gap {gap / size:.1e} of the load",
            "< 1e-6",
            gap < 1e-6 * size,
        )
        if element == "C3D20R":
            # The other element's rules miss: the check can tell them apart.
            other = pressure_nodal_loads(mesh, element_face_pressures(model, mesh), {1})
            miss = max(abs(other[n][i] - nodal[n][i]) for n in nodal for i in range(3))
            row(
                "C3D20's 3 x 3 pressure rule on the curved side differs from C3D20R's 2 x 2",
                f"by {miss / size:.1e} of the load at a node",
                "> 1e-6",
                miss > 1e-6 * size,
            )


def cloaded(work: Path) -> None:
    """Force on a face, a remote load and a hydrostatic pressure on hexahedron faces (written
    as *CLOAD), on the curved block fixed at x = 0: the reactions balance their sum."""
    mesh = hex_block((2, 2, 2), place=bulged)
    loads = [
        {
            "id": "f",
            "type": "force",
            "name": "Force",
            "faces": [2],
            "x": q(3, "kN"),
            "y": q(-1, "kN"),
            "z": q(2, "kN"),
        },
        {
            "id": "r",
            "type": "remote",
            "name": "Remote",
            "faces": [4, 6],
            "point": {"x": q(40, "mm"), "y": q(5, "mm"), "z": q(30, "mm")},
            "force": {"x": q(500, "N"), "y": q(0, "N"), "z": q(-800, "N")},
            "moment": {"x": q(5, "N·m"), "y": q(-3, "N·m"), "z": q(2, "N·m")},
        },
        {
            "id": "h",
            "type": "hydrostatic",
            "name": "Water",
            "faces": [2, 3, 5],
            "fluidDensity": q(50000, "kg/m³"),
            "gravity": {"x": q(0, "m/s²"), "y": q(-9.81, "m/s²"), "z": q(0, "m/s²")},
            "freeSurface": {"x": q(0, "m"), "y": q(6, "mm"), "z": q(0, "m")},
        },
    ]
    model = spec([fixed([1])], loads)
    base = solve(generate_deck(model, mesh), work, "cloads")
    held = held_nodes(base)
    nodal = force_loads(model, mesh)
    total = [sum(f[i] for f in nodal.values()) for i in range(3)]
    on_held = [sum(f[i] for n, f in nodal.items() if n in held) for i in range(3)]
    want = [on_held[i] - total[i] for i in range(3)]
    got = held_sum(base)
    size = max(abs(c) for c in total)
    gap = max(abs(got[i] - want[i]) for i in range(3))
    row(
        "force, remote and hydrostatic loads on hexahedra balance the reactions",
        f"gap {gap / size:.1e}",
        "< 1e-6",
        gap < 1e-6 * size,
    )


def foundation(work: Path) -> None:
    """The straight block on an elastic support of k on x = 0, symmetry planes y = 0 and
    z = 0, pressed by P on x = LX: the springs carry P A, and x = 0 settles by about P / k.
    The springs of an 8-node face are lumped by the diagonal (ADR-214), so the settlement is
    not the same at every node of the face as it is on triangles: the body evens it out, the
    more so the softer the foundation is against it. Two foundations: k LX / E = 1 and 0.01."""
    mesh = hex_block((4, 2, 2))
    for ratio in (1.0, 0.01):
        k = ratio * E / LX
        support = {
            "id": "e",
            "type": "elastic",
            "name": "Foundation",
            "faces": [1],
            "stiffness": q(k, "N/m³"),
        }
        model = spec([support, plane([3, 5])], [pressure([2])])
        base = solve(generate_deck(model, mesh), work, f"foundation-{round(1 / ratio)}")
        u = frd_blocks(base.with_suffix(".frd"), "DISP")
        springs = elastic_springs(mesh, model.supports[0])  # type: ignore[arg-type]
        moved = {s.node: tuple(u[s.node + 1]) for s in springs}
        forces = spring_forces(springs, moved)  # type: ignore[arg-type]
        reaction = [sum(f[i] for f in forces.values()) for i in range(3)]
        row(
            f"elastic support on hexahedron faces carries the pressure, k LX / E = {ratio:g}",
            ", ".join(f"{c:.6g}" for c in reaction) + " N",
            f"{P * LY * LZ:.6g}, 0, 0",
            abs(reaction[0] - P * LY * LZ) < 1e-5 * P * LY * LZ
            and abs(reaction[1]) + abs(reaction[2]) < 1e-5,
        )
        nodes = sorted({s.node for s in springs})
        mean = sum(u[n + 1][0] for n in nodes) / len(nodes) / (-P / k)
        worst = max(abs(u[n + 1][0] / (-P / k) - 1) for n in nodes)
        limit = 0.05 if ratio == 1.0 else 0.005
        row(
            f"x = 0 settles by P / k, k LX / E = {ratio:g}",
            f"mean of its nodes {mean:.4f} of P / k, worst node {worst:.1%} off",
            f"mean within {limit:.1%}",
            abs(mean - 1) < limit,
        )


def tet_stress_reference(work: Path) -> None:
    """One 10-node tetrahedron on three symmetry planes, its slanted face pressed by P: the
    stress is -P in every direction. What CalculiX prints for it in the .frd file shows the
    size of the offset its nodal stress output has on a field it should reproduce exactly, the
    measure the patch test's stresses are read against."""
    from clearfea_worker.meshing.volume import VolumeMesh
    from tests.deck_meshes import _with_mid_nodes

    corners = [(0.0, 0.0, 0.0), (LY, 0.0, 0.0), (0.0, LY, 0.0), (0.0, 0.0, LY)]
    positions, elements = _with_mid_nodes(2, corners, [(0, 1, 2, 3)])
    mesh = VolumeMesh(
        2, positions, elements, {1: (0, 1)}, {1: [(0, 2)], 2: [(0, 0)], 3: [(0, 1)], 4: [(0, 3)]}
    )
    base = solve(generate_deck(spec([plane([1, 2, 3])], [pressure([4])]), mesh), work, "tet10")
    s = frd_blocks(base.with_suffix(".frd"), "STRESS")
    worst = max(max(abs(v[i] + P) for i in range(3)) for v in s.values())
    row(
        "reference: C3D10 under uniform stress, the .frd's stress offset",
        f"{worst / P:.1e} of P",
        "below 1e-4",
        worst < 1e-4 * P,
    )


def mixed(work: Path) -> None:
    """A block of hexahedra beside a body of tetrahedra in one deck, each fixed and pressed."""
    data = {"supports": [fixed([1, 11])], "loads": [pressure([2, 13])]}
    model = spec(**data, bodies=[{"tag": 1, "material": "steel"}, {"tag": 2, "material": "steel"}])  # type: ignore[arg-type]
    mesh = hex_and_tets()
    base = solve(generate_deck(model, mesh), work, "mixed")
    nodal = pressure_nodal_loads(mesh, element_face_pressures(model, mesh))
    total = [sum(f[i] for f in nodal.values()) for i in range(3)]
    got = held_sum(base)
    held = held_nodes(base)
    on_held = [sum(f[i] for n, f in nodal.items() if n in held) for i in range(3)]
    want = [on_held[i] - total[i] for i in range(3)]
    gap = max(abs(got[i] - want[i]) for i in range(3)) / max(map(abs, total))
    row(
        "C3D20R and C3D10 in one deck: reactions balance the pressures",
        f"gap {gap:.1e} of the load",
        "< 1e-6",
        gap < 1e-6,
    )


def surface_area(folder: Path) -> float:
    """The area of every triangle of a surface.bin."""
    from clearfea_worker.geometry.display import read_display

    area = 0.0
    for patch in read_display(folder / "surface.bin"):
        p = patch.positions
        t = patch.triangles
        for k in range(0, len(t), 3):
            a, b, c = (p[3 * t[k + j] : 3 * t[k + j] + 3] for j in range(3))
            u = [b[i] - a[i] for i in range(3)]
            v = [c[i] - a[i] for i in range(3)]
            n = (u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
            area += math.hypot(*n) / 2
    return area


def reader(work: Path) -> None:
    """The result reader (M20.7a) on what CalculiX wrote for hexahedra, C3D20R (the default,
    whose rules the reader takes the held nodes' loads out with): the patch test's fields and
    reaction, the balance of the curved block under five pressures, gravity and spin, the
    mixed mesh of C3D20R and C3D10 drawn whole, and the cantilever's frequencies."""
    mesh = distorted(hex_block((2, 2, 2)))
    model = spec([plane([1, 3, 5])], [pressure([2])])
    base = solve(generate_deck(model, mesh), work, "reader-patch")
    fields, result = read_results(
        model, mesh, base.with_suffix(".frd"), base.with_suffix(".dat"), "2.21"
    )
    p = mesh.positions
    worst = 0.0
    for n in range(mesh.node_count):
        x, y, z = p[3 * n : 3 * n + 3]
        exact = (-P * x / E, NU * P * y / E, NU * P * z / E)
        worst = max(worst, *(abs(fields.displacement[3 * n + i] - exact[i]) for i in range(3)))
    scale = P * LX / E
    row(
        "reader: patch test displacements, C3D20R",
        f"worst error {worst / scale:.1e} of P·L/E",
        "< 1e-5",
        worst < 1e-5 * scale,
    )
    force = result.reactions[0].force
    gap = math.dist(force, (P * LY * LZ, 0.0, 0.0)) / (P * LY * LZ)
    row(
        "reader: patch test reaction is P·A along x",
        ", ".join(f"{c:.6g}" for c in force) + " N",
        f"{P * LY * LZ:.6g}, 0, 0 within 1e-6",
        gap < 1e-6,
    )
    row(
        "reader: patch test von Mises is P at every node",
        f"{result.von_mises.min.value / P:.6f} to {result.von_mises.max.value / P:.6f} of P",
        "1 within 1e-4",
        abs(result.von_mises.min.value / P - 1) < 1e-4
        and abs(result.von_mises.max.value / P - 1) < 1e-4,
    )
    curved = hex_block((2, 2, 2), place=bulged)
    loads = [
        pressure([2, 3, 4, 5, 6]),
        {
            "id": "g",
            "type": "gravity",
            "name": "Weight",
            "x": q(0, "m/s²"),
            "y": q(0, "m/s²"),
            "z": q(-2000, "m/s²"),
        },
        {
            "id": "w",
            "type": "centrifugal",
            "name": "Spin",
            "angularVelocity": q(30000, "rpm"),
            "axisPoint": {"x": q(0, "m"), "y": q(0, "m"), "z": q(0, "m")},
            "axisDirection": {"x": 0, "y": 0, "z": 1},
        },
    ]
    model = spec([fixed([1])], loads)
    base = solve(generate_deck(model, curved), work, "reader-curved")
    _, result = read_results(
        model, curved, base.with_suffix(".frd"), base.with_suffix(".dat"), "2.21"
    )
    balance = result.balance
    row(
        "reader: curved block, five pressures, gravity, spin: balance",
        f"force {balance.force_ratio:.1e}, moment {balance.moment_ratio:.1e}",
        "< 1e-6",
        balance.force_ratio < 1e-6 and balance.moment_ratio < 1e-6,
    )
    both = hex_beside_tet_cube()
    data = {
        "supports": [fixed([1, 11])],
        "loads": [
            pressure([2, 12]),
            {
                "id": "f",
                "type": "force",
                "name": "Force",
                "faces": [4, 14],
                "x": q(1, "kN"),
                "y": q(0, "kN"),
                "z": q(-2, "kN"),
            },
        ],
    }
    model = spec(**data, bodies=[{"tag": 1, "material": "steel"}, {"tag": 2, "material": "steel"}])  # type: ignore[arg-type]
    base = solve(generate_deck(model, both), work, "reader-mixed")
    fields, result = read_results(
        model, both, base.with_suffix(".frd"), base.with_suffix(".dat"), "2.21"
    )
    balance = result.balance
    row(
        "reader: C3D20R beside C3D10, fixed, pressed and pushed: balance",
        f"force {balance.force_ratio:.1e}, moment {balance.moment_ratio:.1e}",
        "< 1e-6",
        balance.force_ratio < 1e-6 and balance.moment_ratio < 1e-6,
    )
    folder = work / "reader-mixed-viewer"
    folder.mkdir(exist_ok=True)
    write_viewer_files(both, fields, folder)
    # The block has two 10 x 10 mm ends and four 20 x 10 mm sides; the cube six 10 x 10 mm.
    want = 2 * 1e-4 + 4 * 2e-4 + 6 * 1e-4
    area = surface_area(folder)
    row(
        "reader: the mixed mesh's surface is drawn whole",
        f"{area * 1e6:.6f} mm²",
        f"{want * 1e6:.0f} mm² within 1e-6 (float32 positions)",
        abs(area - want) < 1e-6 * want,
    )
    length, h = 0.2, 0.02
    beam = hex_block((10, 2, 2), size=(length, h, h))
    model = spec([fixed([1])], [], analysis="modal", modes=4, solver="spooles")
    base = solve(generate_deck(model, beam), work, "reader-modal")
    _, result = read_results(
        model, beam, base.with_suffix(".frd"), base.with_suffix(".dat"), "2.21"
    )
    direct = sorted(frequency(v) for v in read_eigenvalues(base.with_suffix(".dat")))
    row(
        "reader: cantilever's frequencies through the reader",
        ", ".join(f"{f:.1f}" for f in result.frequencies) + " Hz",
        "the .dat file's",
        sorted(result.frequencies) == direct,
    )


def cantilever(work: Path) -> None:
    """A 200 x 20 x 20 mm steel cantilever of 10 x 2 x 2 elements: its first bending
    frequency, against Euler-Bernoulli's 1.875² / (2 pi L²) sqrt(E I / (rho A)), which a beam
    ten times as long as it is deep overestimates by about 1 % (shear and rotary inertia)."""
    length, h = 0.2, 0.02
    mesh = hex_block((10, 2, 2), size=(length, h, h))
    model = spec([fixed([1])], [], analysis="modal", modes=4, solver="spooles")
    for element, full in INTEGRATION.items():
        base = solve(
            generate_deck(model, mesh, full_integration_bodies=full), work, f"modal-{element}"
        )
        frequencies = sorted(frequency(v) for v in read_eigenvalues(base.with_suffix(".dat")))
        beam = 1.875104**2 / (2 * math.pi * length**2) * math.sqrt(E * h**2 / 12 / 7850)
        ratio = frequencies[0] / beam
        row(
            f"cantilever's first frequency, {element}",
            f"{frequencies[0]:.1f} Hz, {ratio:.4f} of Euler-Bernoulli",
            "0.97 to 1.01",
            0.97 < ratio < 1.01,
        )


def snapshots(work: Path) -> None:
    """Every committed deck snapshot of hexahedra (tests/snapshots/deck/hex-*.inp), solved as
    it is: CalculiX reads each without an error."""
    folder = Path(__file__).resolve().parents[2] / "tests" / "snapshots" / "deck"
    for path in sorted(folder.glob("hex-*.inp")):
        name = f"snapshot-{path.stem}"
        try:
            solve(path.read_text(), work, name)
            ok, got = True, "solved"
        except RuntimeError as error:
            ok, got = False, str(error).splitlines()[-1]
        row(f"snapshot {path.name} solves", got, "solved", ok)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, default=None)
    args = parser.parse_args()
    work = args.out or Path(tempfile.mkdtemp(prefix="hex-check-"))
    work.mkdir(parents=True, exist_ok=True)
    checks: list[Callable[[Path], None]] = [
        tet_stress_reference,
        patch_test,
        face_numbers,
        applied_loads,
        cloaded,
        foundation,
        mixed,
        cantilever,
        snapshots,
        reader,
    ]
    for check in checks:
        check(work)
    # M20.5b: thermal conditions on hexahedra (thermal.py).
    for thermal_check in THERMAL_CHECKS:
        thermal_check(work, solve, row)
    # M20.6a: bonds between hexahedra and tetrahedra (bonds.py).
    for bond_check in BOND_CHECKS:
        bond_check(work, solve, row)
    failed = [r for r in ROWS if not r[3]]
    table = ["| Check | Result | Wanted | |", "|---|---|---|---|"] + [
        f"| {c} | {g} | {w} | {'ok' if ok else 'NOT OK'} |" for c, g, w, ok in ROWS
    ]
    (work / "results.md").write_text("\n".join(table) + "\n")
    print(f"\n{len(ROWS) - len(failed)} of {len(ROWS)} checks pass; table in {work / 'results.md'}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
