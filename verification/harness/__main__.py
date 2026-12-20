# SPDX-License-Identifier: AGPL-3.0-or-later
"""Runs verification cases through the platform: upload, setup, mesh, solve, compare.

    cd verification && uv run --project ../worker --locked python -m harness \
        --api http://127.0.0.1:8788 [--tier coarse|full] [V-01 ...]

`make verify` starts a fresh API and worker and calls this (infra/verify.sh). The browser
is not involved. Prints the result table in Markdown and writes it, with the figures as
JSON, to --out. Exit status 1 if any check fails.
"""

import argparse
import json
import math
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from clearfea_worker.meshing.volume import read_volume_mesh
from clearfea_worker.units import from_si

from .binfiles import Surface, read_fields, read_mesh_positions, read_surface
from .cases import (
    BALANCE_TOLERANCE,
    QUANTITIES,
    TIERS,
    Case,
    CaseError,
    Check,
    MissingQuantity,
    applied_heat,
    applied_load,
    balance,
    build_spec,
    evaluate,
    evaluate_inside,
    first_setup,
    frequency_error,
    heat_flow,
    load_case,
    name_edges,
    name_faces,
    reaction,
    result_set_ids,
    set_terms,
    share_recipe,
    split_step,
    unexpected_warnings,
)
from .client import ApiError, Client
from .ledger import jobs_for_run, reconcile

ROOT = Path(__file__).resolve().parents[2]
CASES = ROOT / "verification" / "cases"
#: The acceptance models (M9.4): run only when named, never as part of the default suite.
ACCEPTANCE = ROOT / "verification" / "acceptance"
LOGIN, PASSWORD = "alice", "alice-local"  # seeded local test user (ADR-022)
#: The row group of the ledger check over the whole run, shown in the table like a case.
LEDGER = Case("Ledger", "Solver time over the suite", CASES, "m", {}, {}, [], [], {})


@dataclass
class Row:
    check: str
    reference: str
    computed: str
    error: str
    tolerance: str
    ok: bool
    #: A case check's computed value in SI and its error as the row shows it, for the
    #: convergence table (M21.13); None on the automatic rows.
    value: float | None = None
    relative: float | None = None


@dataclass
class Outcome:
    case: Case
    rows: list[Row] = field(default_factory=list)
    mesh: str = ""
    software: dict[str, Any] = field(default_factory=dict)
    seconds: float = 0.0
    problem: str | None = None
    #: The solve's estimated and measured seconds (M8.9). Shown, not checked: the estimator is
    #: fitted on the benchmark machine and checked there (benchmarks/solver/check.py).
    estimated_seconds: int | None = None
    #: The lane the server sorted the run into (SPEC 10.4, M23.2a): quick or standard; None from a
    #: server before the lanes, which said "solve".
    lane: str | None = None
    billed_seconds: int | None = None
    #: The run the case made and the usage its record shows, for the ledger check (M18.4).
    run_id: str | None = None
    usage: dict[str, Any] | None = None
    #: The simulation the run belongs to, where the examples loader saves its view (M19.6a).
    simulation_id: str | None = None
    #: The mesh's node and element counts, for the convergence table (M21.13).
    nodes: int | None = None
    elements: int | None = None

    @property
    def ok(self) -> bool:
        return self.problem is None and all(row.ok for row in self.rows)


def _shown(value: float, check: Check) -> str:
    """A value in SI, written in the unit the check's reference was entered in."""
    return f"{from_si(value, check.unit, QUANTITIES[check.quantity]):.5g} {check.unit}"


def measured_row(check: Check, tier: str, value: float, where: str) -> Row:
    """A case check's row: the value found in SI, its error against the reference, and whether
    it is inside the tier's tolerance."""
    error = value / check.reference - 1
    limit = check.tolerance[tier]
    return Row(
        check.name,
        _shown(check.reference, check),
        f"{_shown(value, check)} ({where})",
        f"{100 * error:+.2f} %",
        f"{100 * limit:g} %",
        abs(error) <= limit,
        value,
        error,
    )


def field_row(
    check: Check,
    tier: str,
    surface: Surface,
    fields: dict[str, list[tuple[float, ...]]],
    tags: dict[str, int],
    positions: list[tuple[float, float, float]] | None,
    nodes: dict[str, list[tuple[float, ...]]] | None,
) -> Row:
    """The row of a check that reads a field over a face or inside the body. A field the run's
    result does not hold (a run solved by a worker older than the server's API) fails this check
    with its reason in the ClearFEA column, and the case's other checks are still read."""
    try:
        if check.inside:
            assert positions is not None and nodes is not None
            value, count = evaluate_inside(check, positions, nodes)
            where = f"{count} nodes inside"
        else:
            value, count = evaluate(check, surface, fields, tags)
            where = f"{count} vertices"
    except MissingQuantity as missing:
        limit = check.tolerance[tier]
        return Row(
            check.name,
            _shown(check.reference, check),
            str(missing),
            "",
            f"{100 * limit:g} %",
            False,
        )
    return measured_row(check, tier, value, where)


def ledger_outcome(api: Client, outcomes: list[Outcome]) -> Outcome:
    """The ledger check over the whole suite (M8 exit, in seconds since M18.4): the harness
    user's Usage page and the solve time its runs recorded agree to the second."""
    outcome = Outcome(LEDGER)
    runs = {o.run_id: o.usage for o in outcomes if o.run_id is not None and o.usage is not None}
    for r in reconcile(api.json("GET", "/api/usage/jobs")["usage"], runs):
        outcome.rows.append(Row(r.check, r.expected, r.found, "", "exact", r.ok))
    return outcome


def balance_rows(
    outcome: Outcome,
    spec: dict[str, Any],
    surface: Surface,
    run: dict[str, Any],
    topology: dict[str, Any] | None = None,
    result_set: dict[str, Any] | None = None,
) -> None:
    """The force balance rows of a structural run: reactions against the applied load from
    the case's own integration, and the run's own balance check. ``topology`` gives a line
    load's edge lengths (M21.3). ``result_set``, one of a run of load cases' sets (M21.4,
    ADR-317), reads that set's reactions and balance check against its own applied load: a
    load case's loads, or a combination's load cases' each times its factor."""
    lengths = {e["tag"]: e["length"] for e in (topology or {}).get("edges") or []}
    if result_set is None:
        result, label = run["result"], ""
        load, gross = applied_load(spec, surface, lengths)
    else:
        result, label = result_set["result"], f", {set_label(result_set)}"
        load, gross = [0.0, 0.0, 0.0], 0.0
        for setup, factor in set_terms(spec, result_set["id"]):
            part, size = applied_load(setup, surface, lengths)
            load = [a + factor * b for a, b in zip(load, part, strict=True)]
            gross += abs(factor) * size
    forces = [r["force"] for r in result["reactions"]]
    total = [sum(f[i] for f in forces) for i in range(3)]
    check = result.get("balance")
    if check is None:
        raise CaseError("The run's result has no balance check.")
    miss, size = balance(load, gross, forces, check["forceScale"])
    # A set with no load and no reaction (a combination of zero factors) is balanced.
    imbalance = miss / size if size > 0 else (0.0 if miss == 0 else math.inf)
    outcome.rows.append(
        Row(
            f"Reactions balance the applied load{label}",
            "applied " + ", ".join(f"{c:.5g}" for c in load) + " N",
            "reactions " + ", ".join(f"{c:.5g}" for c in total) + " N",
            f"{100 * imbalance:.4f} % of {size:.5g} N",
            f"{100 * BALANCE_TOLERANCE:g} %",
            imbalance <= BALANCE_TOLERANCE,
        )
    )
    # The run's own balance check (M3.2, ADR-051): its applied-load totals against its
    # reactions, forces and moments, both from the worker.
    worst = max(check["forceRatio"], check["momentRatio"])
    outcome.rows.append(
        Row(
            f"The run's balance check closes{label}",
            "force and moment",
            f"force {100 * check['forceRatio']:.2g} %, moment {100 * check['momentRatio']:.2g} %",
            f"{100 * worst:.4f} %",
            f"{100 * BALANCE_TOLERANCE:g} %",
            worst <= BALANCE_TOLERANCE,
        )
    )


def heat_balance_rows(
    outcome: Outcome, spec: dict[str, Any], surface: Surface, run: dict[str, Any]
) -> None:
    """The heat balance rows of a steady-state thermal run (M5.3): the heat its fluxes and
    generations bring in, from the case's own integration against the run's, and the run's own
    heat in against heat out."""
    flows = run["result"].get("heatFlows")
    check = run["result"].get("heatBalance")
    if flows is None or check is None:
        raise CaseError("The run's result has no heat flows or heat balance.")
    expected = applied_heat(spec, surface)
    if expected:
        got = {f["loadId"]: f["heat"] for f in flows}
        miss = sum(abs(got.get(k, 0.0) - v) for k, v in expected.items())
        size = sum(abs(v) for v in expected.values())
        off = miss / size
        outcome.rows.append(
            Row(
                "Heat flux and generation bring in what the setup gives",
                f"{sum(expected.values()):.5g} W",
                f"{sum(got.get(k, 0.0) for k in expected):.5g} W",
                f"{100 * off:.4f} % of {size:.5g} W",
                f"{100 * BALANCE_TOLERANCE:g} %",
                off <= BALANCE_TOLERANCE,
            )
        )
    outcome.rows.append(
        Row(
            "The run's heat balance closes",
            f"heat in {check['heatIn']:.5g} W",
            f"heat out {check['heatOut']:.5g} W",
            f"{100 * check['ratio']:.4f} % of {check['scale']:.5g} W",
            f"{100 * BALANCE_TOLERANCE:g} %",
            check["ratio"] <= BALANCE_TOLERANCE,
        )
    )


def swept_row(expected: list[int], mesh: dict[str, Any]) -> Row:
    """The row that holds a hexahedral case to its sweep (M20.8a): every body the case lists was
    meshed with 20-node hexahedra, as the mesh's summary says, so that a body that fell back to
    tetrahedra cannot pass the case's other checks unseen."""
    bodies = {b["tag"]: b for b in (mesh.get("quality") or {}).get("bodies") or []}
    swept = [t for t in expected if bodies.get(t, {}).get("element") == "C3D20"]
    why = [
        f"body {t}: {bodies[t]['reason']['text']}"
        for t in expected
        if t not in swept and bodies.get(t, {}).get("reason")
    ]
    hexes = sum(bodies[t]["elements"] for t in swept)
    computed = f"{len(swept)} of {len(expected)} ({hexes:,} hexahedra)"
    if why:
        computed += "; " + "; ".join(why)
    return Row(
        "Bodies swept with 20-node hexahedra",
        f"{len(expected)} of {len(expected)}",
        computed,
        "",
        "all",
        len(swept) == len(expected),
    )


def conformity_row(data: bytes) -> Row:
    """The row that holds a block case's mesh to SPEC 19.5's conformity (M20.8c): every face of
    every element is used by two elements, or lies on a face of the CAD model, so that blocks
    that meet share their nodes and no face hangs inside a body. ``data``: the run's mesh.bin."""
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "mesh.bin"
        path.write_bytes(data)
        mesh = read_volume_mesh(path)
    seen: dict[tuple[int, ...], int] = {}
    corners: dict[tuple[int, int], tuple[int, ...]] = {}
    start = 0
    for tag, (first, count) in sorted(mesh.bodies.items(), key=lambda item: item[1][0]):
        kind = mesh.element_type(tag)
        for e in range(first, first + count):
            nodes = mesh.elements[start : start + kind.nodes]
            start += kind.nodes
            for f, local in enumerate(kind.faces):
                key = tuple(sorted(nodes[k] for k in local))
                corners[(e, f)] = key
                seen[key] = seen.get(key, 0) + 1
    on_cad = {corners[pair] for entries in mesh.faces.values() for pair in entries}
    twice = sum(1 for n in seen.values() if n == 2)
    more = sum(1 for n in seen.values() if n > 2)
    loose = sum(1 for key, n in seen.items() if n == 1 and key not in on_cad)
    once = sum(1 for key, n in seen.items() if n == 1 and key in on_cad)
    computed = f"{twice:,} used twice, {once:,} on CAD faces"
    if loose or more:
        computed += f"; {loose:,} once inside the body, {more:,} more than twice"
    return Row(
        "Element faces used twice or on a CAD face",
        f"all {len(seen):,}",
        computed,
        "",
        "exact",
        loose == 0 and more == 0,
    )


def set_label(result_set: dict[str, Any]) -> str:
    """A result set's name as the Run panel gives it (M21.4)."""
    kind = "load case" if result_set["kind"] == "loadCase" else "combination"
    return f'{kind} "{result_set["name"]}"'


#: The fields two result sets of the same loads must hold alike (M21.4): those that add up, and
#: the von Mises stress, worked out from the stress.
SAME_FIELDS = ("displacement", "stress", "strain", "vonMises")


def same_results_row(
    entry: dict[str, Any],
    sets: dict[str, dict[str, Any]],
    fields: dict[str, dict[str, list[tuple[float, ...]]]],
) -> Row:
    """The row of a case's ``sameResults`` entry (M21.4, ADR-317): result set ``set`` against
    ``as`` on every surface vertex, each field's largest difference over the largest size of a
    component of that field in ``as``, and each support's reaction force and moment against the
    force and moment scales of ``as``'s balance check. The worst of them against the tolerance."""
    a, b = sets[entry["set"]], sets[entry["as"]]
    mine, theirs = fields[entry["set"]], fields[entry["as"]]
    gaps: dict[str, float] = {}
    for name in SAME_FIELDS:
        if name not in theirs:
            continue
        if name not in mine:
            gaps[name] = math.inf
            continue
        scale = max(abs(c) for v in theirs[name] for c in v)
        gap = max(abs(x - y) for u, v in zip(mine[name], theirs[name], strict=True)
                  for x, y in zip(u, v, strict=True))  # fmt: skip
        gaps[name] = gap / scale if scale > 0 else gap
    check = b["result"]["balance"]
    force = moment = 0.0
    for r, s in zip(a["result"]["reactions"], b["result"]["reactions"], strict=True):
        assert r["supportId"] == s["supportId"]
        force = max(force, max(abs(x - y) for x, y in zip(r["force"], s["force"], strict=True)))
        moment = max(moment, max(abs(x - y) for x, y in zip(r["moment"], s["moment"], strict=True)))
    # Scales of 0 belong to a set with no load and no reaction (a combination of zero factors).
    gaps["reaction force"] = force / check["forceScale"] if check["forceScale"] > 0 else force
    gaps["reaction moment"] = moment / check["momentScale"] if check["momentScale"] > 0 else moment
    worst = max(gaps, key=gaps.__getitem__)
    return Row(
        f"{set_label(a)[0].upper()}{set_label(a)[1:]} holds the results of {set_label(b)}",
        f"every field and reaction within {entry['tolerance']:g} of its largest",
        ", ".join(f"{name} {gap:.1e}" for name, gap in gaps.items()),
        f"{gaps[worst]:.1e} ({worst})",
        f"{entry['tolerance']:g}",
        gaps[worst] <= entry["tolerance"],
    )


def run_request(mesh: dict[str, Any]) -> dict[str, Any]:
    """The body of a run on ``mesh``: a mesh whose quality gate warns (M20.9a, SPEC 4.11) is run
    with its warnings acknowledged, as a user who has read them would; the API asks for that, and
    records it, only when more than a share of the mesh's elements is warned (M20.35, ADR-265),
    and takes it unrecorded otherwise. A mesh that fails is refused by the API, and the case
    fails with the API's words."""
    gate = (mesh.get("quality") or {}).get("gate") or {}
    return {"acknowledgeMeshWarnings": True} if gate.get("verdict") == "warn" else {}


def warnings_of(error: ApiError) -> list[dict[str, str]]:
    """The Warnings before a run that the API listed when it held the run for them (M21.8,
    ADR-310): a 409 whose answer has ``warnings``, each with its id and words; none otherwise."""
    if error.status != 409 or not error.body:
        return []
    try:
        answer = json.loads(error.body)
    except ValueError:
        return []
    listed = answer.get("warnings") if isinstance(answer, dict) else None
    return [w for w in listed or [] if isinstance(w, dict) and isinstance(w.get("id"), str)]


def start_run(
    api: Client, simulation_id: str, mesh: dict[str, Any], threads: int | None = None
) -> dict[str, Any]:
    """Starts a run of the simulation on ``mesh`` and gives the API's run, on ``threads`` solver
    threads when it names them (the benchmark's, M23.4a; the verification account alone may,
    ADR-324). A setup with Warnings
    before its run (SPEC 1.4 and 10.5, M21.8, ADR-310: a value outside its usual range, a mesh's
    Warning) is held until they are acknowledged. The cases are set up as their references give
    them, some on purpose outside those ranges (V-07's soft material, V-29's 1000 g), so the
    harness acknowledges the Warnings the API listed, once, as a user who has read them would, and
    the run records their words. Any other refusal fails the case with the API's words."""
    path = f"/api/simulations/{simulation_id}/runs"
    body = run_request(mesh)
    if threads is not None:
        body["threads"] = threads
    try:
        return api.json("POST", path, body)["run"]
    except ApiError as error:
        warnings = warnings_of(error)
        if not warnings:
            raise
    return api.json("POST", path, {**body, "acknowledgeWarnings": [w["id"] for w in warnings]})[
        "run"
    ]


#: A prepare job's states before it ends.
PREPARING = {"queued", "claimed", "running"}


def prepare(
    api: Client,
    case: Case,
    geometry_id: str,
    simulation_id: str,
    imported: dict[str, Any],
    timeout: float,
    outcome: Outcome,
) -> dict[str, Any]:
    """Applies the case's preparation to its geometry (M20.6b, SPEC 3.8) and moves the simulation
    onto it by accepting its mapping report, as a user would; returns the preparation's topology.
    Adds the row of the faces the preparation shares between bodies, or, for split steps
    (M20.12), applied in turn as a user applies them, each on the preparation the last made, the
    row of the bodies it holds."""
    assert case.preparation is not None
    base = f"/api/geometries/{geometry_id}"

    def applied(recipe: dict[str, Any]) -> str:
        queued = api.json("POST", f"{base}/preparations", {"recipe": recipe})
        job = api.wait(f"{base}/prepare-jobs/{queued['job']['id']}", "job", PREPARING, timeout)
        if job["status"] != "succeeded":
            raise CaseError(f"The preparation failed: {job.get('failureMessage')}")
        return api.json("GET", f"{base}/prepare-jobs/{job['id']}")["preparationId"]

    if "split" in case.preparation:
        steps: list[dict[str, Any]] = []
        topology = imported
        for n in range(len(case.preparation["split"])):
            steps.append(split_step(case, n, topology))
            preparation = applied({"version": 1, "steps": steps})
            topology = api.json("GET", f"{base}/preparations/{preparation}/topology")
    else:
        preparation = applied(share_recipe(case, imported))
    reports = api.json("GET", f"/api/simulations/{simulation_id}/mappings")["reports"]
    report = next(
        (r for r in reports if r["toPreparationId"] == preparation and r["status"] == "open"), None
    )
    if report is None:
        raise CaseError("The preparation made no mapping report for the simulation.")
    if report["counts"]["ambiguous"]:
        raise CaseError(f"The mapping report has ambiguous items: {report['counts']}.")
    basis = api.json("GET", f"/api/simulations/{simulation_id}")["simulation"]["updatedAt"]
    api.json(
        "POST",
        f"/api/simulations/{simulation_id}/mappings/{report['id']}/accept",
        {"basis": basis, "choices": []},
    )
    topology = api.json("GET", f"{base}/preparations/{preparation}/topology")
    if "split" in case.preparation:
        bodies = len(topology["bodies"])
        expected = case.preparation["bodies"]
        outcome.rows.append(
            Row(
                "Bodies after the split",
                str(expected),
                str(bodies),
                "",
                "equal",
                bodies == expected,
            )
        )
        return topology
    shared = sum(1 for face in topology["faces"] if len(set(face["bodies"])) > 1)
    outcome.rows.append(
        Row(
            "Faces shared by the bodies of a group",
            str(case.preparation["sharedFaces"]),
            str(shared),
            "",
            "equal",
            shared == case.preparation["sharedFaces"],
        )
    )
    return topology


def run_case(
    api: Client,
    case: Case,
    tier: str,
    work: Path,
    timeout: float,
    project_id: str | None = None,
) -> Outcome:
    """Runs the case through the platform as the signed-in user, into `project_id` or else the
    user's own first project, and reads its checks."""
    outcome = Outcome(case)
    started = time.monotonic()
    if case.step is not None:
        step = case.step
    else:
        step = work / f"{case.id}.step"
        subprocess.run([sys.executable, str(case.folder / "geometry.py"), str(step)], check=True,
                       capture_output=True)  # fmt: skip

    into = "" if project_id is None else f"&projectId={project_id}"
    geometry = api.upload(f"/api/geometries?name={step.name}{into}", step.read_bytes())["geometry"]
    geometry = api.wait(f"/api/geometries/{geometry['id']}", "geometry", {"importing"}, timeout)
    if geometry["status"] == "failed":
        raise CaseError(f"The import failed: {geometry['problem']}")
    detected = geometry["detectedUnit"]
    outcome.rows.append(
        Row(
            "STEP length unit detected",
            case.unit,
            str(detected),
            "",
            "equal",
            detected == case.unit,
        )
    )
    if geometry["status"] != "ready":
        geometry = api.json("POST", f"/api/geometries/{geometry['id']}/unit", {"unit": case.unit})[
            "geometry"
        ]
        geometry = api.wait(f"/api/geometries/{geometry['id']}", "geometry", {"importing"}, timeout)
    if geometry["status"] != "ready":
        raise CaseError(f"The geometry is {geometry['status']} after confirming {case.unit}.")
    topology = api.json("GET", f"/api/geometries/{geometry['id']}/topology")
    if case.preparation is not None and "split" in case.preparation:
        # Its faces and bodies are those of the split preparation (M20.12).
        tags = {}
        spec = first_setup(case, topology, geometry["id"], tier)
    else:
        tags = name_faces(case, topology)
        spec = build_spec(case, tags, geometry["id"], tier, name_edges(case, topology))

    simulation = api.json(
        "POST", "/api/simulations", {"geometryId": geometry["id"], "name": case.title, "spec": spec}
    )["simulation"]
    sid = simulation["id"]
    outcome.simulation_id = sid
    if case.preparation is not None:
        # The setup moves onto the case's preparation, whose faces are named again (M20.6b).
        topology = prepare(api, case, geometry["id"], sid, topology, timeout, outcome)
        tags = name_faces(case, topology)
        spec = build_spec(case, tags, geometry["id"], tier, name_edges(case, topology))
        api.json("PUT", f"/api/simulations/{sid}/spec", spec)
    api.json("POST", f"/api/simulations/{sid}/mesh")
    mesh = api.wait(f"/api/simulations/{sid}/mesh", "mesh", {"meshing"}, timeout)
    if mesh["status"] != "ready":
        raise CaseError(f"Meshing failed: {mesh['problem']}")
    size = mesh["size"]
    counts = f"{mesh['elementCount']} elements, {mesh['nodeCount']} nodes"
    local = "".join(f", {q['size']['value']:g} {q['size']['unit']} local" for q in mesh["local"])
    order = "" if mesh["order"] == 2 else ", first order"
    outcome.mesh = f"{size['value']:g} {size['unit']}{local}{order}, {counts}"
    outcome.nodes, outcome.elements = mesh["nodeCount"], mesh["elementCount"]
    if case.mesh.get("hexahedra"):
        outcome.rows.append(swept_row(case.mesh["hexahedra"], mesh))

    run = start_run(api, sid, mesh)
    run = api.wait(f"/api/runs/{run['id']}", "run", {"solving"}, timeout)
    outcome.software = run["software"]
    if run["status"] != "succeeded":
        raise CaseError(f"The run failed: {run['problem']}")
    rid = run["id"]
    if case.mesh.get("conformal"):
        outcome.rows.append(conformity_row(api.bytes(f"/api/runs/{rid}/mesh")))
    surface = read_surface(api.bytes(f"/api/runs/{rid}/surface"))
    fields = read_fields(api.bytes(f"/api/runs/{rid}/fields"), len(surface.positions))
    # A run of load cases (M21.4, ADR-317): each load case and combination is a result set with
    # its own summary and fields; a check reads the set it names, set 1's fields are fields.bin.
    sets = {s["id"]: s for s in run["result"].get("resultSets") or []}
    expected_sets = (
        [c["id"] for c in spec["loadCases"]] + [c["id"] for c in spec.get("combinations") or []]
        if result_set_ids(spec)
        else []
    )
    if expected_sets or sets:
        ordered = sorted(sets.values(), key=lambda s: s["set"])
        found = [s["id"] for s in ordered]
        numbered = [s["set"] for s in ordered] == list(range(1, len(ordered) + 1))
        outcome.rows.append(
            Row(
                "Result sets of the run, in order",
                ", ".join(expected_sets),
                ", ".join(found),
                "",
                "equal",
                found == expected_sets and numbered,
            )
        )
    set_fields: dict[str, dict[str, list[tuple[float, ...]]]] = {}

    def fields_of(set_id: str | None) -> dict[str, list[tuple[float, ...]]]:
        if set_id is not None and set_id not in sets:
            raise CaseError(f"The run has no result set {set_id}.")
        if set_id is None or sets[set_id]["set"] == 1:
            return fields
        if set_id not in set_fields:
            data = api.bytes(f"/api/runs/{rid}/fields?set={sets[set_id]['set']}")
            set_fields[set_id] = read_fields(data, len(surface.positions))
        return set_fields[set_id]

    def result_of(set_id: str | None) -> dict[str, Any]:
        if set_id is not None and set_id not in sets:
            raise CaseError(f"The run has no result set {set_id}.")
        return run["result"] if set_id is None else sets[set_id]["result"]

    log = api.bytes(f"/api/runs/{rid}/files/solver.log").decode("utf-8", "replace")
    if case.preparation is not None and "shareTopology" in case.preparation:
        deck = api.bytes(f"/api/runs/{rid}/files/deck.inp").decode("utf-8", "replace")
        equations = sum(1 for line in deck.splitlines() if line.upper().startswith("*EQUATION"))
        outcome.rows.append(
            Row(
                "*EQUATION blocks in the deck (no bond inside a group)",
                str(case.preparation["equations"]),
                str(equations),
                "",
                "equal",
                equations == case.preparation["equations"],
            )
        )
    # Checks inside the body read the run's mesh and its values at every node (M3.4).
    nodes = None
    positions: list[tuple[float, float, float]] | None = None
    set_nodes: dict[str, dict[str, list[tuple[float, ...]]]] = {}

    def nodes_of(set_id: str | None) -> dict[str, list[tuple[float, ...]]] | None:
        if set_id is None or sets[set_id]["set"] == 1 or positions is None:
            return nodes
        if set_id not in set_nodes:
            data = api.bytes(f"/api/runs/{rid}/nodes?set={sets[set_id]['set']}")
            set_nodes[set_id] = read_fields(
                data, len(positions), f"nodes-{sets[set_id]['set']}.bin"
            )
        return set_nodes[set_id]

    if any(check.inside for check in case.checks):
        positions = read_mesh_positions(api.bytes(f"/api/runs/{rid}/mesh"))
        whole = api.bytes(f"/api/runs/{rid}/nodes")
        nodes = read_fields(whole, len(positions), "nodes.bin", "mesh.bin")
        # The viewer fetches one field at a time; each must be the whole file's.
        served = [
            read_fields(api.bytes(f"/api/runs/{rid}/nodes?field={name}"), len(positions), name)
            for name in nodes
        ]
        same = all(one == {name: nodes[name]} for one, name in zip(served, nodes, strict=True))
        outcome.rows.append(
            Row(
                "Node values served per field match nodes.bin",
                f"{len(nodes)} fields",
                f"{len(positions)} nodes",
                "equal" if same else "differ",
                "equal",
                same,
            )
        )

    for check in case.checks:
        result = result_of(check.result_set)
        if check.quantity == "frequency":
            value, error = frequency_error(check, result.get("frequencies", []))
            limit = check.tolerance[tier]
            against = "" if check.relative_to is None else f" of mode {check.relative_to}"
            outcome.rows.append(
                Row(
                    check.name,
                    _shown(check.reference, check),
                    f"{_shown(value, check)} (mode {check.mode})",
                    f"{100 * error:+.4f} %{against}",
                    f"{100 * limit:g} %{against}",
                    abs(error) <= limit,
                    value,
                    error,
                )
            )
            continue
        if check.load is not None:
            value = heat_flow(check, result.get("heatFlows", []))
            outcome.rows.append(measured_row(check, tier, value, f"load {check.load}"))
        elif check.support is not None:
            value = reaction(check, result["reactions"])
            outcome.rows.append(measured_row(check, tier, value, f"support {check.support}"))
        else:
            outcome.rows.append(
                field_row(
                    check,
                    tier,
                    surface,
                    fields_of(check.result_set),
                    tags,
                    positions,
                    nodes_of(check.result_set),
                )
            )
    for entry in case.same_results:
        if entry["set"] not in sets or entry["as"] not in sets:
            raise CaseError(f"The run has no result set {entry['set']} or {entry['as']}.")
        outcome.rows.append(
            same_results_row(entry, sets, {entry[k]: fields_of(entry[k]) for k in ("set", "as")})
        )

    # Automatic checks on every case (docs/VERIFICATION.md): the force balance of a structural
    # run, the heat balance of a steady-state thermal one (M5.3), both for a thermal stress run
    # (M5.4), whose thermal loads apply no force, unless a formula gives its temperatures
    # (M21.14, ADR-293): then no heat is solved, so there is none to balance.
    # A modal run (M6.1) has no loads to balance; it must find every mode it was asked for.
    by_formula = spec["analysis"] == "thermal_stress" and spec.get("temperatureField") is not None
    if spec["analysis"] in ("steady_thermal", "thermal_stress") and not by_formula:
        heat_balance_rows(outcome, spec, surface, run)
    if spec["analysis"] in ("linear_static", "thermal_stress"):
        if sets:
            # Each load case's and combination's own (M21.4, ADR-317).
            for one in sorted(sets.values(), key=lambda s: s["set"]):
                balance_rows(outcome, spec, surface, run, topology, one)
        else:
            balance_rows(outcome, spec, surface, run, topology)
    if spec["analysis"] == "modal":
        found = len(run["result"].get("frequencies", []))
        outcome.rows.append(
            Row("Modes found", str(spec["modes"]), str(found), "", "equal", found == spec["modes"])
        )
    warnings = unexpected_warnings(log, case.allowed_warnings)
    outcome.rows.append(
        Row(
            "Solver log has no unexpected warnings",
            "none",
            "none" if not warnings else "; ".join(warnings[:3]),
            "",
            "",
            not warnings,
        )
    )
    usage = run["usage"]
    outcome.estimated_seconds = run["estimate"] and run["estimate"]["seconds"]
    slot_class = (run.get("slot") or {}).get("slotClass")
    outcome.lane = slot_class if slot_class in ("quick", "standard") else None
    outcome.billed_seconds = usage and usage["seconds"]
    outcome.run_id, outcome.usage = rid, usage
    listed = [j["seconds"] for j in jobs_for_run(api.json("GET", "/api/usage/jobs")["usage"], rid)]
    counted = usage is not None and usage["counted"] and usage["seconds"] >= 1
    outcome.rows.append(
        Row(
            "Solve time recorded and counted, listed once",
            "at least 1 s counted, listed once",
            f"{usage and usage['seconds']} s, counted {usage and usage['counted']}, "
            f"listed {listed or 'never'}",
            "",
            "",
            counted and listed == [usage["seconds"]],
        )
    )
    outcome.seconds = time.monotonic() - started
    return outcome


def table(outcomes: list[Outcome], tier: str) -> str:
    lines = [f"Tier: {tier}", ""]
    lines.append("| Case | Check | Reference | ClearFEA | Error | Tolerance | Result |")
    lines.append("| --- | --- | --- | --- | --- | --- | --- |")
    for o in outcomes:
        if o.problem is not None:
            lines.append(f"| {o.case.id} | {o.problem} | | | | | FAILED |")
        for r in o.rows:
            result = "pass" if r.ok else "FAILED"
            lines.append(
                f"| {o.case.id} | {r.check} | {r.reference} | {r.computed} | {r.error} "
                f"| {r.tolerance} | {result} |"
            )
    lines.append("")
    for o in outcomes:
        if o.case.id == "Ledger":
            continue
        versions = ", ".join(f"{k} {v}" for k, v in o.software.items() if v is not None)
        solve = ""
        if o.estimated_seconds is not None and o.billed_seconds is not None:
            solve = f"; solve estimated {o.estimated_seconds} s, used {o.billed_seconds} s"
        lines.append(
            f"- {o.case.id} {o.case.title}: mesh {o.mesh or 'none'}; {o.seconds:.0f} s{solve}; "
            f"{versions}"
        )
    checks = [r.ok for o in outcomes for r in o.rows] + [False for o in outcomes if o.problem]
    lines.append("")
    cases = sum(1 for o in outcomes if o.case.id != "Ledger")
    lines.append(f"{sum(checks)} of {len(checks)} checks passed, {cases} cases.")
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "cases", nargs="*", help="case ids, for example V-01 or A; default every V case"
    )
    parser.add_argument("--api", required=True, help="API base URL")
    parser.add_argument("--tier", choices=TIERS, default="coarse")
    parser.add_argument("--timeout", type=float, default=None, help="seconds per mesh or solve")
    parser.add_argument("--out", type=Path, default=None, help="folder for results.md and .json")
    args = parser.parse_args()
    timeout = args.timeout or (900.0 if args.tier == "coarse" else 7200.0)
    folders = sorted(p for p in CASES.iterdir() if (p / "case.yaml").exists())
    if args.cases:
        folders += sorted(p for p in ACCEPTANCE.iterdir() if (p / "case.yaml").exists())
        folders = [p for p in folders if p.name.startswith(tuple(f"{c}-" for c in args.cases))]
        # A case's folder by its path, such as a variant kept inside an acceptance case's folder
        # (acceptance/A-nozzle-on-shell/swept-shell, M20.12), which no id list takes.
        folders += [Path(c) for c in args.cases if (Path(c) / "case.yaml").is_file()]
        if not folders:
            print(
                f"No case matches {args.cases}. Cases are in {CASES} and {ACCEPTANCE}.",
                file=sys.stderr,
            )
            return 2
    out = args.out or Path(tempfile.mkdtemp(prefix="verify-"))
    out.mkdir(parents=True, exist_ok=True)

    api = Client(args.api)
    api.sign_in(LOGIN, PASSWORD)
    outcomes = []
    for folder in folders:
        case = load_case(folder)
        print(f"[verify] {case.id} {case.title} ({args.tier})", flush=True)
        work = out / case.id
        work.mkdir(exist_ok=True)
        try:
            outcome = run_case(api, case, args.tier, work, timeout)
        except (ApiError, CaseError, subprocess.CalledProcessError) as error:
            outcome = Outcome(case, problem=str(error).replace("\n", " "))
        outcomes.append(outcome)
        print(f"[verify] {case.id}: {'pass' if outcome.ok else 'FAILED'}", flush=True)
    if outcomes:
        try:
            outcomes.append(ledger_outcome(api, outcomes))
        except ApiError as error:
            outcomes.append(Outcome(LEDGER, problem=str(error).replace("\n", " ")))

    text = table(outcomes, args.tier)
    print("\n" + text)
    (out / "results.md").write_text(text + "\n")
    (out / "results.json").write_text(
        json.dumps(
            [
                {
                    "case": o.case.id,
                    "tier": args.tier,
                    "ok": o.ok,
                    "problem": o.problem,
                    "mesh": o.mesh,
                    "software": o.software,
                    "estimatedSeconds": o.estimated_seconds,
                    "billedSeconds": o.billed_seconds,
                    "rows": [r.__dict__ for r in o.rows],
                }
                for o in outcomes
            ],
            indent=2,
        )
    )
    print(f"\nResults in {out}")
    return 0 if all(o.ok for o in outcomes) else 1


if __name__ == "__main__":
    sys.exit(main())
