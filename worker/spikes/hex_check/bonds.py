# SPDX-License-Identifier: AGPL-3.0-or-later
"""M20.6a's part of the hex check (ADR-219): bonds between 20-node hexahedra and 10-node
tetrahedra, solved by CalculiX and read through the result reader. The "Hex bonded to tet" row
of SPEC 19.5 on hand-built meshes: a bar in uniform tension and a thick cylinder under internal
pressure, each half hexahedra and half tetrahedra, meshed apart (nodes of their own, sizes
that do not match) and joined by a bond. Each is solved twice, with the tetrahedra the finer
side (their nodes follow the hexahedra's 8-node quadrilaterals) and with the hexahedra the
finer side (their nodes follow the tetrahedra's 6-node triangles). The checks are the row's:
the stress on each side, away from the joint, within 2 % of the closed form and of the other
side, and the reactions balancing the loads within 0.1 %. Then a temperature carried across
the same bond in both directions.

The meshes are built by hand, since no mesher makes hexahedra before M20.8a: the hexahedra are
tests/deck_meshes.py's hex_block, the tetrahedra a box of Kuhn's six 10-node tetrahedra per
cube (tet_box below), each taken through the same map, so that on the cylinder every node,
corner and mid-edge, of either body lies on its circle.
"""

import math
from collections.abc import Callable
from itertools import permutations
from pathlib import Path

from clearfea_worker.deck import generate_deck
from clearfea_worker.deck.elements import GMSH_EDGES, Cells
from clearfea_worker.deck.loads.tie import ties
from clearfea_worker.meshing.volume import C3D20, TET_FACES, Interface, VolumeMesh, finer_face
from clearfea_worker.results import read_results
from clearfea_worker.spec.simulation_schema import SimulationSpec
from tests.deck_meshes import HEX_SIDES, hex_block

Solve = Callable[[str, Path, str], Path]
Row = Callable[[str, str, str, bool], None]
Point = tuple[float, float, float]
Place = Callable[[Point], Point]

#: Steel; conductivity (W/(m·K)).
E, NU, K = 200e9, 0.3, 50.0
INTEGRATION = {"C3D20R": frozenset(), "C3D20": frozenset({1})}


def q(value: float, unit: str) -> dict:
    return {"value": value, "unit": unit}


def tet_box(
    divisions: tuple[int, int, int],
    size: Point,
    origin: Point = (0.0, 0.0, 0.0),
    place: Place | None = None,
) -> VolumeMesh:
    """A box of 10-node tetrahedra, six per cube round its diagonal (Kuhn's split, the same in
    every cube, so neighbouring cubes share their faces' triangles), body 1. Every node, corner
    and mid-edge, is put where ``place`` takes its position in the straight box. Face tags are
    the sides as in HEX_SIDES: 1 and 2 x at its smallest and largest, 3 and 4 y, 5 and 6 z."""
    nx, ny, nz = divisions
    move = place or (lambda x: x)
    positions: list[float] = []
    index: dict[tuple[int, int, int], int] = {}

    def straight(h: tuple[int, int, int]) -> Point:
        return (
            origin[0] + h[0] * size[0] / (2 * nx),
            origin[1] + h[1] * size[1] / (2 * ny),
            origin[2] + h[2] * size[2] / (2 * nz),
        )

    def node(h: tuple[int, int, int]) -> int:
        if h not in index:
            index[h] = len(positions) // 3
            positions.extend(move(straight(h)))
        return index[h]

    elements: list[int] = []
    faces: dict[int, list[tuple[int, int]]] = {tag: [] for tag in HEX_SIDES}
    last = (2 * nx, 2 * ny, 2 * nz)
    e = 0
    for i in range(nx):
        for j in range(ny):
            for k in range(nz):
                base = (2 * i, 2 * j, 2 * k)
                for axes in permutations(range(3)):
                    path = [base]
                    for axis in axes:
                        step = list(path[-1])
                        step[axis] += 2
                        path.append((step[0], step[1], step[2]))
                    a, b, c, d = (straight(h) for h in path)
                    u, v, w = ([p[n] - a[n] for n in range(3)] for p in (b, c, d))
                    volume = (
                        u[0] * (v[1] * w[2] - v[2] * w[1])
                        - u[1] * (v[0] * w[2] - v[2] * w[0])
                        + u[2] * (v[0] * w[1] - v[1] * w[0])
                    )
                    if volume < 0:
                        path = [path[0], path[2], path[1], path[3]]
                    ids = [node(h) for h in path]
                    for s, t in GMSH_EDGES:
                        ids.append(
                            node(
                                (
                                    (path[s][0] + path[t][0]) // 2,
                                    (path[s][1] + path[t][1]) // 2,
                                    (path[s][2] + path[t][2]) // 2,
                                )
                            )
                        )
                    elements.extend(ids)
                    for local, corners in enumerate(TET_FACES):
                        points = [path[c] for c in corners]
                        for tag, (axis, high, _) in HEX_SIDES.items():
                            side = last[axis] if high else 0
                            if all(p[axis] == side for p in points):
                                faces[tag].append((e, local))
                    e += 1
    return VolumeMesh(2, positions, elements, {1: (0, e)}, faces)


def joined(first: VolumeMesh, second: VolumeMesh, bond: tuple[int, int]) -> VolumeMesh:
    """Two meshes as bodies 1 and 2 of one, each with its own nodes; the second's faces are
    tagged 10 more. Its table of interfaces lists ``bond`` with the finer side, as the mesher
    writes it (ADR-212)."""
    offset = first.node_count
    start = first.element_count
    faces = {tag: list(pairs) for tag, pairs in first.faces.items()}
    for tag, pairs in second.faces.items():
        faces[10 + tag] = [(start + e, local) for e, local in pairs]
    types = {}
    if first.types:
        types[1] = C3D20.code
    if second.types:
        types[2] = C3D20.code
    mesh = VolumeMesh(
        2,
        [*first.positions, *second.positions],
        [*first.elements, *(n + offset for n in second.elements)],
        {1: (0, start), 2: (start, second.element_count)},
        faces,
        types=types,
    )
    a, b = sorted(bond)
    return VolumeMesh(
        mesh.order,
        mesh.positions,
        mesh.elements,
        mesh.bodies,
        mesh.faces,
        types=mesh.types,
        interfaces=(Interface((a, b), finer_face(mesh, a, b)),),
    )


def spec(
    supports: list[dict], loads: list[dict], bond: tuple[int, int], **more: object
) -> SimulationSpec:
    data: dict = {
        "version": 1,
        "analysis": "linear_static",
        "geometryId": "00000000-0000-4000-8000-000000000006",
        "bodies": [{"tag": 1, "material": "steel"}, {"tag": 2, "material": "steel"}],
        "materials": [
            {
                "id": "steel",
                "name": "Steel",
                "model": "isotropic_elastic",
                "youngsModulus": q(E, "Pa"),
                "poissonsRatio": NU,
                "thermalConductivity": q(K, "W/(m·K)"),
            }
        ],
        "supports": supports,
        "loads": loads,
        "mesh": {"size": q(5, "mm")},
        "bonds": [{"faces": list(bond), "status": "detected"}],
    }
    data.update(more)
    return SimulationSpec.model_validate(data)


def plane(sid: str, faces: list[int]) -> dict:
    return {"id": sid, "type": "frictionless", "name": sid, "faces": faces}


def pressure(lid: str, faces: list[int], pa: float) -> dict:
    return {"id": lid, "type": "pressure", "name": lid, "faces": faces, "magnitude": q(pa, "Pa")}


def node_points(mesh: VolumeMesh) -> list[Point]:
    p = mesh.positions
    return [(p[3 * n], p[3 * n + 1], p[3 * n + 2]) for n in range(mesh.node_count)]


def body_nodes(mesh: VolumeMesh, body: int) -> set[int]:
    return set(Cells(mesh).body_nodes(body))


def slave_side(model: SimulationSpec, mesh: VolumeMesh) -> str:
    (tie,) = ties(model, mesh, {})
    kind = "hexahedra" if mesh.element_type(tie.slave_body).shape == "hexahedron" else "tetrahedra"
    return f"{kind} follow ({tie.tied} of {tie.nodes} nodes tied, {tie.off} off)"


# --- The bar in uniform tension ------------------------------------------------------------

#: 100 x 20 x 20 mm, hexahedra for x < 50 mm, tetrahedra beyond; pulled by S on x = 100 mm.
BL, BW, S = 0.1, 0.02, 50e6


def bar_mesh(
    hex_divisions: tuple[int, int, int], tet_divisions: tuple[int, int, int]
) -> VolumeMesh:
    block = hex_block(hex_divisions, size=(BL / 2, BW, BW))
    tets = tet_box(tet_divisions, (BL / 2, BW, BW), (BL / 2, 0.0, 0.0))
    return joined(block, tets, (2, 11))


def bar_meshes() -> dict[str, VolumeMesh]:
    """The bar's variants: the tetrahedra finer, the hexahedra finer, two hexahedral halves
    (two swept bodies), and two tetrahedral halves of the first variant's sizes, the bond as
    it has been since M4.3, which the others are compared with."""

    def far_half(x: Point) -> Point:
        return (x[0] + BL / 2, x[1], x[2])

    return {
        "tetrahedra on both sides (since M4.3)": joined(
            tet_box((5, 2, 2), (BL / 2, BW, BW)),
            tet_box((7, 3, 3), (BL / 2, BW, BW), (BL / 2, 0.0, 0.0)),
            (2, 11),
        ),
        "tetrahedra finer": bar_mesh((5, 2, 2), (7, 3, 3)),
        "hexahedra finer": bar_mesh((10, 4, 4), (3, 2, 2)),
        "hexahedra on both sides": joined(
            hex_block((5, 2, 2), size=(BL / 2, BW, BW)),
            hex_block((7, 3, 3), size=(BL / 2, BW, BW), place=far_half),
            (2, 11),
        ),
    }


def side_name(mesh: VolumeMesh, body: int) -> str:
    shape = mesh.element_type(body).shape
    return f"body {body} ({'hexahedra' if shape == 'hexahedron' else 'tetrahedra'})"


#: Nodes farther than this from the joint are "away from the interface" (SPEC 19.5): more than
#: one element of either side, whose sizes are at most 10 mm.
AWAY = 0.012


def bar(work: Path, solve: Solve, row: Row) -> None:
    """Held on three symmetry planes (x = 0, and y = 0 and z = 0 on both bodies) and pulled by
    S at x = L: sigma_xx = S, the other components nil, the displacement linear. A tie of one
    face's nodes to the other face's elements holds the linear field exactly (test_ties_hex.py)
    but does not pass the patch test between meshes that do not match: the slave face's
    nodal loads, passed on through the shape functions, are not the master face's consistent
    loads, so the stress is disturbed an element or two deep at the joint (ADR-060). The
    checks are therefore SPEC 19.5's, away from the joint, and the disturbance at the joint is
    held to that of the tetrahedral bond the same sizes give."""
    baseline = 0.0
    for name, mesh in bar_meshes().items():
        model = spec(
            [plane("end", [1]), plane("floor", [3, 13]), plane("wall", [5, 15])],
            [pressure("pull", [12], -S)],
            (2, 11),
        )
        label = name.split(" (")[0].replace(" ", "-")
        base = solve(generate_deck(model, mesh), work, f"bonds-bar-{label}")
        fields, result = read_results(
            model, mesh, base.with_suffix(".frd"), base.with_suffix(".dat"), "2.21"
        )
        points = node_points(mesh)
        means = {}
        for body in (1, 2):
            far = [n for n in body_nodes(mesh, body) if abs(points[n][0] - BL / 2) > AWAY]
            worst = max(abs(fields.stress[6 * n] - S) for n in far) / S
            others = max(abs(fields.stress[6 * n + i]) for n in far for i in range(1, 6)) / S
            means[body] = sum(fields.stress[6 * n] for n in far) / len(far)
            row(
                f"bar, {name}: stress on {side_name(mesh, body)} away from the joint",
                f"sigma_xx worst {worst:.1e} of S, other components {others:.1e} of S",
                "< 2e-2 (row of 19.5)",
                worst < 2e-2 and others < 2e-2,
            )
        jump = abs(means[1] - means[2]) / S
        row(
            f"bar, {name}: stress continuity across the joint",
            f"mean sigma_xx differs by {jump:.1e} of S; {slave_side(model, mesh)}",
            "< 2e-2",
            jump < 2e-2,
        )
        ratio = result.balance.force_ratio if result.balance else math.inf
        force = result.reactions[0].force
        row(
            f"bar, {name}: reactions balance the pull",
            f"force ratio {ratio:.1e}; end reaction {force[0]:.6g} N",
            f"< 1e-3; {-S * BW * BW:.6g} N",
            ratio < 1e-3 and abs(force[0] + S * BW * BW) < 1e-3 * S * BW * BW,
        )
        end = [fields.displacement[3 * n] for n, x in enumerate(points) if abs(x[0] - BL) < 1e-9]
        stretch = sum(end) / len(end) / (S * BL / E) - 1
        disturbed = max(
            abs(fields.displacement[3 * n] - S * x[0] / E) for n, x in enumerate(points)
        ) / (S * BL / E)
        if not baseline:
            baseline = disturbed
        row(
            f"bar, {name}: elongation; worst displacement error, at the joint",
            f"elongation {stretch:+.1e} of S L / E; worst {disturbed:.1e} of S L / E "
            f"({disturbed / baseline:.2f} of the tetrahedral bond's)",
            "< 2e-3; at most 1.5 times the tetrahedral bond's",
            abs(stretch) < 2e-3 and disturbed <= 1.5 * baseline,
        )


# --- The thick cylinder under internal pressure --------------------------------------------

#: Bore a, outside b, length h; a quarter of the tube, hexahedra for z < h/2, tetrahedra beyond.
A, B, H, PI_ = 0.05, 0.08, 0.06, 100e6
QUARTER = math.pi / 2


def tube_place(x: Point) -> Point:
    """The straight box (radius from the bore, angle, height) taken onto the quarter tube."""
    r = A + x[0]
    return (r * math.cos(x[1]), r * math.sin(x[1]), x[2])


def tube_mesh(
    hex_divisions: tuple[int, int, int], tet_divisions: tuple[int, int, int]
) -> VolumeMesh:
    block = hex_block(hex_divisions, size=(B - A, QUARTER, H / 2), place=tube_place)
    tets = tet_box(tet_divisions, (B - A, QUARTER, H / 2), (0.0, 0.0, H / 2), place=tube_place)
    return joined(block, tets, (6, 15))


def lame(r: float) -> tuple[float, float, float]:
    """Radial, hoop and axial stress of the tube with its ends held from moving along z (plane
    strain): sigma_r = C - D / r², sigma_theta = C + D / r², sigma_z = 2 nu C."""
    c = PI_ * A * A / (B * B - A * A)
    d = PI_ * A * A * B * B / (B * B - A * A)
    return c - d / (r * r), c + d / (r * r), 2 * NU * c


def cylinder(work: Path, solve: Solve, row: Row) -> None:
    """The quarter tube on its two cut planes and its two ends (frictionless: plane strain),
    pressed by p in the bore of both bodies. Lamé's hoop, radial and axial stress at each node
    more than one element from the joint, on each side, and the mean hoop stress over the
    nodes of the bore and of the outside on each side against each other."""
    variants = {
        "tetrahedra finer, C3D20R": ((4, 8, 3), (5, 12, 4), "C3D20R"),
        "hexahedra finer, C3D20R": ((8, 16, 6), (4, 10, 4), "C3D20R"),
        "tetrahedra finer, C3D20": ((4, 8, 3), (5, 12, 4), "C3D20"),
    }
    for name, (hex_divisions, tet_divisions, element) in variants.items():
        mesh = tube_mesh(hex_divisions, tet_divisions)
        model = spec(
            [plane("cut", [3, 4, 13, 14]), plane("ends", [5, 16])],
            [pressure("bore", [1, 11], PI_)],
            (6, 15),
        )
        text = generate_deck(model, mesh, full_integration_bodies=INTEGRATION[element])
        label = name.replace(",", "").replace(" ", "-")
        base = solve(text, work, f"bonds-tube-{label}")
        fields, result = read_results(
            model, mesh, base.with_suffix(".frd"), base.with_suffix(".dat"), "2.21"
        )
        points = node_points(mesh)
        away = 0.012  # more than one element of either side from the joint at z = 30 mm
        hoop_ref = lame(A)[1]
        sides = {"hexahedra": body_nodes(mesh, 1), "tetrahedra": body_nodes(mesh, 2)}
        rings: dict[str, dict[str, float]] = {}
        for side, nodes in sides.items():
            far = [n for n in nodes if abs(points[n][2] - H / 2) > away]
            worst = 0.0
            ring: dict[str, list[float]] = {"bore": [], "outside": []}
            for n in far:
                x, y, _ = points[n]
                r = math.hypot(x, y)
                c, s = x / r, y / r
                sxx, syy, szz, sxy = (fields.stress[6 * n + i] for i in range(4))
                radial = sxx * c * c + syy * s * s + 2 * sxy * s * c
                hoop = sxx * s * s + syy * c * c - 2 * sxy * s * c
                want = lame(r)
                worst = max(
                    worst,
                    abs(radial - want[0]) / hoop_ref,
                    abs(hoop - want[1]) / hoop_ref,
                    abs(szz - want[2]) / hoop_ref,
                )
                if abs(r - A) < 1e-9:
                    ring["bore"].append(hoop)
                elif abs(r - B) < 1e-9:
                    ring["outside"].append(hoop)
            rings[side] = {k: sum(v) / len(v) for k, v in ring.items()}
            row(
                f"tube, {name}: Lamé stresses on the {side} away from the joint",
                f"worst {worst:.1e} of the bore's hoop stress",
                "< 2e-2 (row of 19.5)",
                worst < 2e-2,
            )
        jump = max(
            abs(rings["hexahedra"][k] - rings["tetrahedra"][k]) / hoop_ref
            for k in ("bore", "outside")
        )
        row(
            f"tube, {name}: hoop stress continuity across the joint",
            f"bore and outside means differ by {jump:.1e} of the bore's hoop stress; "
            f"{slave_side(model, mesh)}",
            "< 2e-2",
            jump < 2e-2,
        )
        ratio = result.balance.force_ratio if result.balance else math.inf
        row(
            f"tube, {name}: reactions balance the pressure",
            f"force ratio {ratio:.1e}",
            "< 1e-3",
            ratio < 1e-3,
        )


# --- A temperature across the bond ---------------------------------------------------------


def heat(work: Path, solve: Solve, row: Row) -> None:
    """The bar between 400 K at x = 0 and 300 K at x = L, its sides insulated: a temperature
    linear in x. As for the stress, the temperature ties disturb it at the joint only; away
    from it every node is within 2 % of the drop, the heat that goes in comes out, and the
    temperature at the joint is held to the tetrahedral bond's disturbance."""
    baseline = 0.0
    for name, mesh in bar_meshes().items():

        def fixed(lid: str, faces: list[int], kelvin: float) -> dict:
            return {
                "id": lid,
                "type": "fixed_temperature",
                "name": lid,
                "faces": faces,
                "temperature": q(kelvin, "K"),
            }

        model = spec(
            [],
            [fixed("hot", [1], 400.0), fixed("cold", [12], 300.0)],
            (2, 11),
            analysis="steady_thermal",
        )
        label = name.split(" (")[0].replace(" ", "-")
        base = solve(generate_deck(model, mesh), work, f"bonds-heat-{label}")
        fields, result = read_results(
            model, mesh, base.with_suffix(".frd"), base.with_suffix(".dat"), "2.21"
        )
        errors = [
            (abs(fields.temperature[n] - (400.0 - 100.0 * x / BL)), abs(x - BL / 2) > AWAY)
            for n, (x, _, _) in enumerate(node_points(mesh))
        ]
        far = max(e for e, away in errors if away)
        joint = max(e for e, _ in errors)
        if not baseline:
            baseline = joint
        flows = {f.load_id: f.heat for f in result.heat_flows or []}
        want = K * BW * BW * 100.0 / BL
        balance = result.heat_balance.ratio if result.heat_balance else math.inf
        row(
            f"heat, {name}: temperature away from the joint, at it; flows in and out",
            f"{far:.1e} K, {joint:.1e} K ({joint / baseline:.2f} of the tetrahedral bond's); "
            f"in {flows.get('hot', 0):.6g} W, out {flows.get('cold', 0):.6g} W, "
            f"balance {balance:.1e}",
            f"< 2 K, at most 1.5 times; {want:.6g} W within 1e-3, < 1e-6",
            far < 2.0
            and joint <= 1.5 * baseline
            and abs(flows.get("hot", 0) - want) < 1e-3 * want
            and abs(flows.get("cold", 0) + want) < 1e-3 * want
            and balance < 1e-6,
        )


# --- A side the setup chose (M20.27, ADR-255) ----------------------------------------------


def chosen(work: Path, solve: Solve, row: Row) -> None:
    """The bar again with the bond's side named by the setup (Swap sides), on the two meshes
    whose sides differ in fineness. Naming the face the finer-side rule picks changes no
    equation, so the solution is the automatic bond's. Naming the coarser face ties that
    face's nodes instead: the run still balances, since a tie of either side passes the load
    on, but fewer nodes hold the two meshes together and the fields are disturbed farther
    from the joint than SPEC 19.5's row allows the rule's side. The rows hold what must hold
    whichever face follows (the chosen face tied, balance, the end reaction, the heat that
    goes in coming out) and print the loss of accuracy beside the rule's own, which is why
    the run's log and the bonds panel warn of such a choice."""

    def fixed(lid: str, faces: list[int], kelvin: float) -> dict:
        return {
            "id": lid,
            "type": "fixed_temperature",
            "name": lid,
            "faces": faces,
            "temperature": q(kelvin, "K"),
        }

    def bond(slave: int | None) -> dict:
        side = {} if slave is None else {"slave": slave}
        return {"faces": [2, 11], "status": "detected"} | side

    def static(slave: int | None) -> SimulationSpec:
        return spec(
            [plane("end", [1]), plane("floor", [3, 13]), plane("wall", [5, 15])],
            [pressure("pull", [12], -S)],
            (2, 11),
            bonds=[bond(slave)],
        )

    def thermal(slave: int | None) -> SimulationSpec:
        return spec(
            [],
            [fixed("hot", [1], 400.0), fixed("cold", [12], 300.0)],
            (2, 11),
            analysis="steady_thermal",
            bonds=[bond(slave)],
        )

    meshes = bar_meshes()
    for name in ("tetrahedra finer", "hexahedra finer"):
        mesh = meshes[name]
        points = node_points(mesh)
        label = name.replace(" ", "-")
        (rule,) = ties(static(None), mesh, {})
        coarser = rule.master
        far = [n for n in range(len(points)) if abs(points[n][0] - BL / 2) > AWAY]

        def solved(model: SimulationSpec, tag: str, mesh: VolumeMesh = mesh, label: str = label):
            base = solve(generate_deck(model, mesh), work, f"bonds-chosen-{label}-{tag}")
            return read_results(
                model, mesh, base.with_suffix(".frd"), base.with_suffix(".dat"), "2.21"
            )

        automatic, _ = solved(static(None), "automatic")
        same, _ = solved(static(rule.slave), "rule")
        moved = max(
            abs(a - b) for a, b in zip(automatic.displacement, same.displacement, strict=True)
        ) / (S * BL / E)
        row(
            f"chosen side, {name}: naming the face the rule picks (face {rule.slave})",
            f"displacements differ from the automatic bond's by {moved:.1e} of S L / E",
            "0",
            moved == 0.0,
        )

        model = static(coarser)
        (tie,) = ties(model, mesh, {})
        fields, result = solved(model, "coarser")
        ratio = result.balance.force_ratio if result.balance else math.inf
        force = result.reactions[0].force
        worst = max(abs(fields.stress[6 * n] - S) for n in far) / S
        before = max(abs(automatic.stress[6 * n] - S) for n in far) / S

        def stretch(solution: object, points: list[Point] = points) -> float:
            """The far end's mean displacement over S L / E, less one: what the bond adds to
            the bar's elongation, a result far from the joint (second read of M20.27)."""
            end = [
                solution.displacement[3 * n]  # type: ignore[attr-defined]
                for n, x in enumerate(points)
                if abs(x[0] - BL) < 1e-9
            ]
            return sum(end) / len(end) / (S * BL / E) - 1

        longer, longer_before = stretch(fields), stretch(automatic)
        row(
            f"chosen side, {name}: the coarser face {coarser} follows by choice",
            f"face {tie.slave} follows, {tie.tied} of {tie.nodes} nodes tied (the rule names "
            f"face {tie.finer}, the finer by its mesh: face {tie.finer_by_mesh}); "
            f"force ratio {ratio:.1e}; end reaction {force[0]:.6g} N; "
            f"sigma_xx away from the joint worst {worst:.1e} of S (the rule's side: {before:.1e}); "
            f"elongation {longer:+.1e} of S L / E (the rule's side: {longer_before:+.1e})",
            f"face {coarser}, all tied, chosen, the other face finer; < 1e-3; "
            f"{-S * BW * BW:.6g} N; stress and elongation reported, < 1e-1",
            tie.slave == coarser
            and tie.chosen
            and tie.finer == rule.slave
            and tie.finer_by_mesh == rule.slave
            and tie.tied == tie.nodes
            and ratio < 1e-3
            and abs(force[0] + S * BW * BW) < 1e-3 * S * BW * BW
            and worst < 1e-1
            and abs(longer) < 1e-1,
        )

        want = K * BW * BW * 100.0 / BL
        flows = {}
        for tag, slave in (("automatic", None), ("coarser", coarser)):
            _, heat_result = solved(thermal(slave), f"heat-{tag}")
            flow = {f.load_id: f.heat for f in heat_result.heat_flows or []}
            balance = heat_result.heat_balance.ratio if heat_result.heat_balance else math.inf
            flows[tag] = (flow.get("hot", 0.0), flow.get("cold", 0.0), balance)
        hot, cold, balance = flows["coarser"]
        row(
            f"chosen side, {name}: heat through the bond, the coarser face {coarser} following",
            f"in {hot:.6g} W, out {cold:.6g} W, balance {balance:.1e}; "
            f"{abs(hot - want) / want:.1e} off {want:.6g} W "
            f"(the rule's side: {abs(flows['automatic'][0] - want) / want:.1e})",
            "in = -out, balance < 1e-6; flow reported, within 5e-2",
            abs(hot + cold) < 1e-6 * want and balance < 1e-6 and abs(hot - want) < 5e-2 * want,
        )


CHECKS = (bar, cylinder, heat, chosen)
