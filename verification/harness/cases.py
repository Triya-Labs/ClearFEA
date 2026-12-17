# SPDX-License-Identifier: AGPL-3.0-or-later
"""Verification cases: reading a case folder, naming its faces, and evaluating its checks.

Pure functions only; `verify.py` does the talking to the API. The case layout is described
in docs/VERIFICATION.md and verification/README.md.
"""

import copy
import json
import math
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml
from clearfea_worker.deck.formula import read as formula_reader
from clearfea_worker.units import to_si

from .binfiles import Surface

TIERS = ("coarse", "full")
#: Reactions must balance the applied loads to this fraction of the total applied load.
BALANCE_TOLERANCE = 1e-3
#: Slack on box bounds, in metres, so that a vertex on a bound is inside. The viewer files
#: hold float32 positions, which can be off by a few 1e-8 m on a model a few metres in size.
BOX_SLACK = 1e-6
#: A face's bounding box matches a case's face box to this many units of the geometry.
FACE_MATCH = 0.01


class CaseError(ValueError):
    """A case folder or its setup is wrong. The message says what to fix."""


class MissingQuantity(CaseError):
    """A run's result holds no field for a check's quantity: the run was solved by a worker that
    did not keep it yet (a server whose API and web app were updated before its worker image).
    The harness reports the check as failed with this message, never as a crash."""


@dataclass(frozen=True)
class Box:
    """An axis-aligned box in metres."""

    lo: tuple[float, float, float]
    hi: tuple[float, float, float]

    def holds(self, p: tuple[float, float, float], slack: float = BOX_SLACK) -> bool:
        return all(self.lo[i] - slack <= p[i] <= self.hi[i] + slack for i in range(3))


@dataclass(frozen=True)
class Components:
    """The components a check reads a vector or tensor in (M16.2, ADR-139): along a coordinate
    system's axes (cartesian), or radial, hoop and axial about its z axis through its origin
    (cylindrical), where a check's x, y and z (xx, xy, ...) are r, θ and z (rr, rθ, ...)."""

    kind: str  # "cartesian" or "cylindrical"
    axes: tuple[tuple[float, float, float], ...]  # the system's x, y and z axes as rows
    origin: tuple[float, float, float]  # metres

    def rows(self, p: tuple[float, ...]) -> list[list[float]]:
        """The frame's unit directions at point ``p`` as rows."""
        x, y, z = (list(a) for a in self.axes)
        if self.kind == "cartesian":
            return [x, y, z]
        d = [p[i] - self.origin[i] for i in range(3)]
        along = sum(d[i] * z[i] for i in range(3))
        r = [d[i] - along * z[i] for i in range(3)]
        n = math.sqrt(sum(c * c for c in r))
        if n == 0.0:
            raise CaseError("A cylindrical check reads a point on the system's axis.")
        r = [c / n for c in r]
        return [r, _cross(z, r), z]


@dataclass(frozen=True)
class Check:
    name: str
    quantity: str
    face: str | None  # None for a reaction check and a check inside the body
    box: Box | None
    reference: float  # SI
    unit: str  # the reference's unit as entered, used for the table
    tolerance: dict[str, float]  # tier -> relative tolerance
    support: str | None = None  # the spec support id of a reaction check
    inside: bool = False  # read at the mesh nodes in the box, not on a face (M3.4)
    load: str | None = None  # the spec load id of a heat flow check (M5.3)
    mode: int | None = None  # the mode of a frequency (M6.1) or mode shape (M6.2) check, from 1
    relative_to: int | None = None  # a frequency check measured against this mode's frequency
    components: Components | None = None  # read in a coordinate system's components (M16.2)
    #: The load case or combination whose results the check reads, by its id in spec.json
    #: (M21.4, ADR-317); None in a case without load cases.
    result_set: str | None = None


@dataclass(frozen=True)
class Case:
    id: str
    title: str
    folder: Path
    unit: str  # the geometry's length unit, confirmed after upload
    faces: dict[str, Box]
    mesh: dict[str, Any]  # tier -> {value, unit}; "local" -> local size id -> tier -> {value, unit}
    checks: list[Check]
    allowed_warnings: list[re.Pattern[str]]
    spec: dict[str, Any]  # spec.json, faces and edges by name
    edges: dict[str, Box] = field(default_factory=dict)  # supports on edges (ADR-105)
    #: A STEP file kept in the repository (an example, M19.6a); None to write it with geometry.py.
    step: Path | None = None
    #: A preparation applied after the import (M20.6b): ``shareTopology``, groups of the import's
    #: body tags; ``sharedFaces``, the faces of two bodies the preparation must hold; ``equations``,
    #: the *EQUATION lines the run's deck must hold. Or (M20.12) ``split``, bodies split by planes
    #: in turn, each step a body named by a point ``inside`` its bounding box, the plane's
    #: ``point`` (both in metres here) and ``normal``, both sides kept; ``bodies``, how many the
    #: preparation must hold. None for a case meshed as imported.
    preparation: dict[str, Any] | None = None
    #: The meshes of the case's convergence table (M21.13), coarsest first: each a global size
    #: and, by id, the sizes of the spec's local sizes and regions it changes. Empty for a case
    #: without one.
    convergence: list[dict[str, Any]] = field(default_factory=list)
    #: Result sets that must hold the same results (M21.4, ADR-317): each ``set`` and ``as``, ids
    #: of the spec's load cases or combinations, and ``tolerance``, of each field's largest value.
    same_results: list[dict[str, Any]] = field(default_factory=list)


#: Tensor components in fields.bin order (result-fields.md): xx, yy, zz, xy, yz, zx.
TENSOR = ("xx", "yy", "zz", "xy", "yz", "zx")

#: Quantity a check can compare -> its units.json kind. Radial is about the z axis. A reaction
#: is a component of one support's total reaction in the run's result (M2.2), a moment one of
#: its reaction moment about the centroid of the support's faces (M3.2). Stress and strain
#: components and principal stresses (σ1 ≥ σ2 ≥ σ3) are the run's fields as written (M3.1);
#: shear strains are tensor components, half of γ. The safety factor against yield is the
#: run's field (M3.5, ADR-054). The temperature is a steady-state thermal run's field, absolute,
#: in kelvin (M5.1, ADR-064), and so is its heat flux, q = -k grad T, in W/m² (M5.3). A heat
#: flow is one thermal load's net heat into the body in the run's result, in watts (M5.3). A
#: frequency is one mode's natural frequency in a modal run's result, in hertz (M6.1). A mode
#: shape component is one mode's field of a modal run, scaled to a largest displacement of 1
#: and signed so the largest component where it moves most is positive (M6.2, ADR-071).
QUANTITIES = {
    "frequency": "frequency",
    "modeShape.x": "ratio",
    "modeShape.y": "ratio",
    "modeShape.z": "ratio",
    "temperature": "temperature",
    "heatFlux": "heatFlux",
    "heatFlux.x": "heatFlux",
    "heatFlux.y": "heatFlux",
    "heatFlux.z": "heatFlux",
    "heatFlow": "heatFlow",
    "vonMises": "pressure",
    **{f"stress.{c}": "pressure" for c in TENSOR},
    **{f"principal.{k}": "pressure" for k in (1, 2, 3)},
    **{f"strain.{c}": "strain" for c in TENSOR},
    "safetyFactor": "ratio",
    # Since M21.7 (ADR-303): the Tresca and maximum shear stress, the equivalent strain, the
    # error estimate, and a static step with temperatures' mechanical and thermal strain.
    "tresca": "pressure",
    "maxShear": "pressure",
    "equivalentStrain": "strain",
    "stressError": "fraction",
    **{f"mechanicalStrain.{c}": "strain" for c in TENSOR},
    **{f"thermalStrain.{c}": "strain" for c in TENSOR},
    "displacement": "length",
    "displacement.x": "length",
    "displacement.y": "length",
    "displacement.z": "length",
    "displacement.radial": "length",
    "reaction.x": "force",
    "reaction.y": "force",
    "reaction.z": "force",
    "moment.x": "moment",
    "moment.y": "moment",
    "moment.z": "moment",
}

#: Quantities a check can read in a coordinate system's components (M16.2).
DIRECTED = tuple(
    [f"stress.{c}" for c in TENSOR]
    + [f"strain.{c}" for c in TENSOR]
    + [f"mechanicalStrain.{c}" for c in TENSOR]
    + [f"thermalStrain.{c}" for c in TENSOR]
    + [f"displacement.{c}" for c in "xyz"]
    + [f"heatFlux.{c}" for c in "xyz"]
)

#: Quantities that are a field of one value per node, read as they are.
SCALARS = (
    "vonMises",
    "safetyFactor",
    "temperature",
    "tresca",
    "maxShear",
    "equivalentStrain",
    "stressError",
)

#: Quantities read from one support's reaction in the run's result, not from the fields.
REACTION_QUANTITIES = ("reaction.", "moment.")


def _box(raw: Any, unit: str, where: str) -> Box:
    try:
        lo = tuple(to_si(float(v), unit, "length") for v in raw["min"])
        hi = tuple(to_si(float(v), unit, "length") for v in raw["max"])
    except (KeyError, TypeError, ValueError) as error:
        raise CaseError(f"{where}: give min and max as three numbers each ({error}).") from None
    if len(lo) != 3 or len(hi) != 3 or any(lo[i] > hi[i] for i in range(3)):
        raise CaseError(f"{where}: min and max must be three numbers each, min not above max.")
    return Box(lo, hi)  # type: ignore[arg-type]


def _mode(item: dict[str, Any], key: str, folder: Path) -> int | None:
    """A mode number a frequency check gives under ``key`` (1 is the lowest), or None."""
    value = item.get(key)
    if value is None:
        return None
    if not isinstance(value, int) or isinstance(value, bool) or value < 1:
        raise CaseError(
            f"{folder.name}: check {item['name']!r}: {key} must be a mode number from 1."
        )
    return value


def load_case(folder: Path) -> Case:
    raw = yaml.safe_load((folder / "case.yaml").read_text())
    spec = json.loads((folder / "spec.json").read_text())
    return parse_case(raw, spec, folder)


def parse_case(raw: dict[str, Any], spec: dict[str, Any], folder: Path) -> Case:
    """A case from its case.yaml as read and its spec.json; an example's definition is turned into
    the same shape (examples.py)."""
    unit = raw["geometry"]["unit"]
    faces = {
        name: _box(box, unit, f"{folder.name} face {name}") for name, box in raw["faces"].items()
    }
    for tier in TIERS:
        if tier not in raw["mesh"]:
            raise CaseError(f"{folder.name}: case.yaml has no mesh size for the {tier} tier.")
    swept = raw["mesh"].get("hexahedra", [])
    if not isinstance(swept, list) or not all(isinstance(t, int) for t in swept):
        raise CaseError(f"{folder.name}: mesh.hexahedra lists the body tags swept with hexahedra.")
    if not isinstance(raw["mesh"].get("conformal", False), bool):
        raise CaseError(f"{folder.name}: mesh.conformal is true or false.")
    local_ids = {item["id"] for item in spec.get("mesh", {}).get("local", [])}
    for local_id, tiers in raw["mesh"].get("local", {}).items():
        if local_id not in local_ids:
            raise CaseError(
                f"{folder.name}: case.yaml sizes local size {local_id!r}, which spec.json lacks."
            )
        if any(tier not in tiers for tier in TIERS):
            raise CaseError(f"{folder.name}: local size {local_id!r} needs a size for every tier.")
    region_ids = {item["id"] for item in spec.get("mesh", {}).get("regions", [])}
    for region_id, tiers in raw["mesh"].get("regions", {}).items():
        if region_id not in region_ids:
            raise CaseError(
                f"{folder.name}: case.yaml sizes region {region_id!r}, which spec.json lacks."
            )
        if any(tier not in tiers for tier in TIERS):
            raise CaseError(f"{folder.name}: region {region_id!r} needs a size for every tier.")
    sets = result_set_ids(spec)
    checks = []
    for item in raw["checks"]:
        quantity = item["quantity"]
        result_set = item.get("set")
        if sets and result_set not in sets:
            raise CaseError(
                f"{folder.name}: check {item['name']!r} must name the load case or combination it "
                f"reads (set), one of {sorted(sets)}."
            )
        if not sets and result_set is not None:
            raise CaseError(
                f"{folder.name}: check {item['name']!r} names a set, but spec.json has no load "
                "cases."
            )
        if quantity not in QUANTITIES:
            raise CaseError(
                f"{folder.name}: unknown quantity {quantity}; use one of {list(QUANTITIES)}."
            )
        support = load = mode = relative_to = None
        if quantity == "frequency":
            mode, relative_to = _mode(item, "mode", folder), _mode(item, "relativeTo", folder)
            if mode is None:
                raise CaseError(f"{folder.name}: check {item['name']!r} must name its mode.")
            if relative_to is None and float(item["reference"]["value"]) == 0.0:
                raise CaseError(
                    f"{folder.name}: check {item['name']!r} has a zero reference; give relativeTo, "
                    "the mode its error is measured against."
                )
        elif quantity.startswith("modeShape.") and (
            (mode := _mode(item, "mode", folder)) is None or item.get("face") not in faces
        ):
            raise CaseError(
                f"{folder.name}: check {item['name']!r} must name its mode and a known face."
            )
        elif quantity == "heatFlow":
            load = item.get("load")
            if load not in {x["id"] for x in spec["loads"]}:
                raise CaseError(
                    f"{folder.name}: check {item['name']!r} must name a load id of spec.json."
                )
        elif quantity.startswith(REACTION_QUANTITIES):
            support = item.get("support")
            if support not in {s["id"] for s in spec["supports"]}:
                raise CaseError(
                    f"{folder.name}: check {item['name']!r} must name a support id of spec.json."
                )
        elif item.get("inside"):
            if "box" not in item or "face" in item:
                raise CaseError(
                    f"{folder.name}: check {item['name']!r} inside the body "
                    "needs a box and no face."
                )
        elif item.get("face") not in faces:
            raise CaseError(f"{folder.name}: check {item['name']!r} names an unknown face.")
        components = None
        if "components" in item:
            if quantity not in DIRECTED:
                raise CaseError(
                    f"{folder.name}: check {item['name']!r} reads {quantity} in a system's "
                    f"components; only {list(DIRECTED)} have components."
                )
            components = _components(spec, item["components"], f"{folder.name} {item['name']}")
        ref = item["reference"]
        tolerance = {tier: float(item["tolerance"][tier]) for tier in TIERS}
        checks.append(
            Check(
                name=item["name"],
                quantity=quantity,
                face=item.get("face"),
                box=_box(item["box"], unit, item["name"]) if "box" in item else None,
                reference=to_si(float(ref["value"]), ref["unit"], QUANTITIES[quantity]),
                unit=ref["unit"],
                tolerance=tolerance,
                support=support,
                inside=bool(item.get("inside", False)),
                load=load,
                mode=mode,
                relative_to=relative_to,
                components=components,
                result_set=result_set,
            )
        )
    same = raw.get("sameResults", [])
    if not isinstance(same, list) or not all(
        isinstance(x, dict)
        and set(x) == {"set", "as", "tolerance"}
        and x["set"] in sets
        and x["as"] in sets
        and x["set"] != x["as"]
        and isinstance(x["tolerance"], (int, float))
        and x["tolerance"] > 0
        for x in same
    ):
        raise CaseError(
            f"{folder.name}: sameResults lists set, as (two different load cases or "
            "combinations of spec.json) and tolerance (above zero), and nothing else."
        )
    allowed = [re.compile(p) for p in raw.get("allowedWarnings", [])]
    edges = {
        name: _box(box, unit, f"{folder.name} edge {name}")
        for name, box in raw.get("edges", {}).items()
    }
    preparation = raw.get("preparation")
    if isinstance(preparation, dict) and "split" in preparation:
        preparation = _split_preparation(preparation, unit, folder)
    elif preparation is not None:
        groups = preparation.get("shareTopology")
        if (
            not isinstance(groups, list)
            or not groups
            or not all(
                isinstance(g, list) and len(g) >= 2 and all(isinstance(t, int) for t in g)
                for g in groups
            )
            or not isinstance(preparation.get("sharedFaces"), int)
            or not isinstance(preparation.get("equations"), int)
            or set(preparation) != {"shareTopology", "sharedFaces", "equations"}
        ):
            raise CaseError(
                f"{folder.name}: preparation gives shareTopology (groups of two or more body tags "
                "of the import), sharedFaces and equations (whole numbers), and nothing else."
            )
    return Case(
        raw["id"],
        raw["title"],
        folder,
        unit,
        faces,
        raw["mesh"],
        checks,
        allowed,
        spec,
        edges,
        preparation=preparation,
        convergence=_convergence(raw.get("convergence", []), local_ids, region_ids, folder),
        same_results=[{**x, "tolerance": float(x["tolerance"])} for x in same],
    )


def _split_preparation(raw: dict[str, Any], unit: str, folder: Path) -> dict[str, Any]:
    """A preparation of split steps (M20.12): its points in metres, checked."""
    steps = raw.get("split")

    def vector(value: Any) -> bool:
        return (
            isinstance(value, list)
            and len(value) == 3
            and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in value)
        )

    if (
        not isinstance(steps, list)
        or not steps
        or not all(
            isinstance(step, dict)
            and set(step) == {"inside", "point", "normal"}
            and all(vector(step[k]) for k in step)
            and any(step["normal"])
            for step in steps
        )
        or not isinstance(raw.get("bodies"), int)
        or set(raw) != {"split", "bodies"}
    ):
        raise CaseError(
            f"{folder.name}: a split preparation gives split (steps of inside, point and normal, "
            "each three numbers, the points in the geometry's unit) and bodies (a whole number), "
            "and nothing else."
        )
    return {
        "split": [
            {
                "inside": [to_si(v, unit, "length") for v in step["inside"]],
                "point": [to_si(v, unit, "length") for v in step["point"]],
                "normal": [float(v) for v in step["normal"]],
            }
            for step in steps
        ],
        "bodies": raw["bodies"],
    }


def result_set_ids(spec: dict[str, Any]) -> set[str]:
    """The ids of a spec's load cases and combinations (M21.4, ADR-317): the result sets of its
    run. Empty for a spec without load cases, or one an analysis other than linear static reads
    them out of, as the worker's deck.cases.has_load_cases."""
    cases = spec.get("loadCases") or []
    if spec.get("analysis") != "linear_static" or not cases:
        return set()
    return {c["id"] for c in cases} | {c["id"] for c in spec.get("combinations") or []}


def set_terms(spec: dict[str, Any], set_id: str) -> list[tuple[dict[str, Any], float]]:
    """The setups whose applied loads add up to a result set's (M21.4, ADR-317), each with its
    factor: a load case's, the spec with only its loads, once; a combination's, each of its load
    cases' times the term's factor."""
    cases = {c["id"]: c for c in spec.get("loadCases") or []}

    def alone(case: dict[str, Any]) -> dict[str, Any]:
        mine = set(case["loads"])
        return {**spec, "loads": [x for x in spec["loads"] if x["id"] in mine]}

    if set_id in cases:
        return [(alone(cases[set_id]), 1.0)]
    combination = next(c for c in spec.get("combinations") or [] if c["id"] == set_id)
    return [(alone(cases[t["loadCase"]]), float(t["factor"])) for t in combination["terms"]]


def _convergence(
    raw: Any, local_ids: set[str], region_ids: set[str], folder: Path
) -> list[dict[str, Any]]:
    """case.yaml's ``convergence``: a list of meshes, each ``{size, local?, regions?}``, where
    ``local`` and ``regions`` give by id a size for spec.json's local sizes and regions."""

    def size(value: Any, where: str) -> dict[str, Any]:
        if (
            not isinstance(value, dict)
            or set(value) != {"value", "unit"}
            or not isinstance(value["value"], int | float)
            or isinstance(value["value"], bool)
            or value["value"] <= 0
        ):
            raise CaseError(f"{folder.name}: convergence {where} must be {{value, unit}} above 0.")
        to_si(float(value["value"]), value["unit"], "length")  # a length unit
        return {"value": value["value"], "unit": value["unit"]}

    if not isinstance(raw, list):
        raise CaseError(f"{folder.name}: convergence is a list of meshes.")
    steps = []
    keys = {"size", "local", "regions"}
    for n, item in enumerate(raw, 1):
        if not isinstance(item, dict) or "size" not in item or set(item) - keys:
            raise CaseError(f"{folder.name}: convergence mesh {n} gives size, local and regions.")
        step: dict[str, Any] = {"size": size(item["size"], f"mesh {n} size")}
        for key, known in (("local", local_ids), ("regions", region_ids)):
            given = item.get(key, {})
            if not isinstance(given, dict) or set(given) - known:
                raise CaseError(
                    f"{folder.name}: convergence mesh {n} {key} names ids spec.json lacks."
                )
            step[key] = {k: size(v, f"mesh {n} {key} {k}") for k, v in given.items()}
        steps.append(step)
    return steps


def share_recipe(case: Case, topology: dict[str, Any]) -> dict[str, Any]:
    """The prep recipe of a case's preparation (M20.6b): one share-topology step whose groups
    name the import's bodies by their fingerprints, with the tags as hints (SPEC 3.8 rule 3)."""
    assert case.preparation is not None
    bodies = {b["tag"]: b for b in topology["bodies"]}

    def target(tag: int) -> dict[str, Any]:
        if tag not in bodies or not bodies[tag].get("fingerprint"):
            raise CaseError(f"{case.id}: preparation names body {tag}, which the import lacks.")
        fingerprint = bodies[tag]["fingerprint"]
        return {
            "tag": tag,
            "fingerprint": {
                "centre": fingerprint["centre"],
                "size": fingerprint["size"],
                "type": "solid",
            },
        }

    groups = [[target(t) for t in group] for group in case.preparation["shareTopology"]]
    return {"version": 1, "steps": [{"id": "share", "kind": "share_topology", "groups": groups}]}


def split_step(case: Case, n: int, topology: dict[str, Any]) -> dict[str, Any]:
    """Step ``n`` of a case's split preparation (M20.12) as a prep recipe step, on ``topology``,
    the preparation it is applied to: the body whose bounding box (its faces') holds the step's
    point ``inside``, named by its fingerprint with its tag as a hint (SPEC 3.8 rule 3), split by
    the step's plane, both sides kept."""
    assert case.preparation is not None
    given = case.preparation["split"][n]
    slack = to_si(FACE_MATCH, case.unit, "length")
    boxes = {face["tag"]: face["bbox"] for face in topology["faces"]}
    found = []
    for body in topology["bodies"]:
        held = [boxes[t] for t in body["faces"]]
        lo = [min(b[i] for b in held) for i in range(3)]
        hi = [max(b[3 + i] for b in held) for i in range(3)]
        if all(lo[i] - slack <= given["inside"][i] <= hi[i] + slack for i in range(3)):
            found.append(body)
    if len(found) != 1 or not found[0].get("fingerprint"):
        raise CaseError(
            f"{case.id}: split step {n + 1}'s point should lie inside one body's box, found "
            f"bodies {[b['tag'] for b in found]}."
        )
    fingerprint = found[0]["fingerprint"]
    return {
        "id": f"split-{n + 1}",
        "kind": "split",
        "body": {
            "tag": found[0]["tag"],
            "fingerprint": {
                "centre": fingerprint["centre"],
                "size": fingerprint["size"],
                "type": "solid",
            },
        },
        "point": given["point"],
        "normal": given["normal"],
        "keep": "both",
    }


def name_faces(case: Case, topology: dict[str, Any]) -> dict[str, int]:
    """Face name -> tag: the one face of topology.json whose bounding box is the name's box.

    Bounds match to FACE_MATCH of the geometry's unit, which allows for OpenCASCADE's
    slightly enlarged boxes.
    """
    slack = to_si(FACE_MATCH, case.unit, "length")
    tags = {}
    for name, box in case.faces.items():
        found = [
            face["tag"]
            for face in topology["faces"]
            if all(abs(face["bbox"][i] - box.lo[i]) <= slack for i in range(3))
            and all(abs(face["bbox"][3 + i] - box.hi[i]) <= slack for i in range(3))
        ]
        if len(found) != 1:
            raise CaseError(
                f"{case.id}: face {name!r} should match exactly one face of the geometry, "
                f"found tags {found}. Check its box in case.yaml."
            )
        tags[name] = found[0]
    return tags


def name_edges(case: Case, topology: dict[str, Any]) -> dict[str, int]:
    """Edge name -> tag: the one edge of topology.json whose bounding box is the name's box,
    matched as faces are (name_faces). For supports on edges (ADR-105)."""
    slack = to_si(FACE_MATCH, case.unit, "length")
    tags = {}
    for name, box in case.edges.items():
        found = [
            edge["tag"]
            for edge in topology.get("edges") or []
            if all(abs(edge["bbox"][i] - box.lo[i]) <= slack for i in range(3))
            and all(abs(edge["bbox"][3 + i] - box.hi[i]) <= slack for i in range(3))
        ]
        if len(found) != 1:
            raise CaseError(
                f"{case.id}: edge {name!r} should match exactly one edge of the geometry, "
                f"found tags {found}. Check its box in case.yaml."
            )
        tags[name] = found[0]
    return tags


def _tags(
    case: Case,
    item: dict[str, Any],
    names: list[str],
    tags: dict[str, int],
    noun: str = "faces",
) -> list[int]:
    unknown = [f for f in names if f not in tags]
    if unknown:
        raise CaseError(f"{case.id}: spec.json item {item['id']} names unknown {noun} {unknown}.")
    return [tags[f] for f in names]


def build_spec(
    case: Case,
    tags: dict[str, int],
    geometry_id: str,
    tier: str,
    edge_tags: dict[str, int] | None = None,
) -> dict[str, Any]:
    """spec.json with face and edge names turned into tags, the geometry id and the tier's mesh
    sizes.

    The element order and local sizes come from spec.json (M2.8); a local size on faces or edges
    names them, a local size on bodies gives body tags, and case.yaml may give a local size, or a
    region's size (M21.13), per tier. A support's edges (ADR-105) are named in case.yaml's edges.
    """
    edge_tags = edge_tags or {}
    spec = copy.deepcopy(case.spec)
    spec["geometryId"] = geometry_id
    for item in spec["supports"] + spec["loads"]:
        if "edges" in item:
            item["edges"] = _tags(case, item, item["edges"], edge_tags, "edges")
        if "faces" not in item:  # gravity and centrifugal loads act on every body
            continue
        item["faces"] = _tags(case, item, item["faces"], tags)
    tiers = case.mesh.get("local", {})
    for item in spec["mesh"].get("local", []):
        if item["scope"] == "faces":
            item["tags"] = _tags(case, item, item["tags"], tags)
        elif item["scope"] == "edges":
            item["tags"] = _tags(case, item, item["tags"], edge_tags, "edges")
        elif item["scope"] != "bodies":
            raise CaseError(
                f"{case.id}: local size {item['id']}: cases name faces, edges or bodies."
            )
        if item["id"] in tiers:
            item["size"] = dict(tiers[item["id"]][tier])
    regions = case.mesh.get("regions", {})
    for item in spec["mesh"].get("regions", []):
        if item["id"] in regions:
            item["size"] = dict(regions[item["id"]][tier])
    for item in spec["mesh"].get("bodyMethods", []):
        # A sweep's picked end faces by name (M20.8a).
        for end in ("source", "target"):
            if isinstance(item.get(end), str):
                item[end] = _tags(case, item, [item[end]], tags)[0]
    spec["mesh"]["size"] = dict(case.mesh[tier])
    return spec


def first_setup(
    case: Case, topology: dict[str, Any], geometry_id: str, tier: str
) -> dict[str, Any]:
    """The setup a case with a split preparation (M20.12) starts from on its import, as a user
    starts one: every body of the import in the spec's first material, nothing held or loaded,
    the tier's global size. Its faces and bodies are named on the split preparation once the
    simulation is moved onto it (build_spec)."""
    spec = copy.deepcopy(case.spec)
    material = spec["bodies"][0]["material"]
    spec["geometryId"] = geometry_id
    spec["bodies"] = [{"tag": b["tag"], "material": material} for b in topology["bodies"]]
    spec["supports"], spec["loads"] = [], []
    spec["mesh"] = {"size": dict(case.mesh[tier])}
    return spec


def _components(spec: dict[str, Any], raw: dict[str, Any], where: str) -> Components:
    """A check's ``components: {system, kind}``, with the system's axes and origin from the
    case's spec.json."""
    found = [s for s in spec.get("coordinateSystems", []) if s["id"] == raw.get("system")]
    if len(found) != 1 or raw.get("kind") not in ("cartesian", "cylindrical"):
        raise CaseError(
            f"{where}: components need the id of a coordinate system in spec.json as system, "
            "and kind cartesian or cylindrical."
        )
    system = found[0]
    x, y, z = _system_axes(system)
    origin = tuple(
        to_si(float(system["origin"][a]["value"]), system["origin"][a]["unit"], "length")
        for a in "xyz"
    )
    return Components(raw["kind"], (x, y, z), (origin[0], origin[1], origin[2]))


def _in_frame(quantity: str, values: tuple[float, ...], rows: list[list[float]]) -> float:
    """One component of a global vector (three values) or tensor (six, TENSOR order) along
    the frame's rows: q_i · v, or q_i · T · q_j."""
    part = quantity.partition(".")[2]
    if len(values) == 3:
        q = rows["xyz".index(part)]
        return sum(q[k] * values[k] for k in range(3))
    xx, yy, zz, xy, yz, zx = values
    t = [[xx, xy, zx], [xy, yy, yz], [zx, yz, zz]]
    a, b = (rows["xyz".index(c)] for c in part)
    return sum(a[k] * t[k][m] * b[m] for k in range(3) for m in range(3))


def field_of(quantity: str, mode: int | None = None, components: Components | None = None) -> str:
    """The name of the run's field that ``_value`` reads a quantity from."""
    if components is not None:
        return quantity.partition(".")[0]
    if quantity.startswith("modeShape."):
        return f"mode{mode}"
    if quantity in SCALARS:
        return quantity
    field = quantity.partition(".")[0]
    if field in ("heatFlux", "stress", "strain", "mechanicalStrain", "thermalStrain"):
        return field
    if field == "principal":
        return "principalStress"
    return "displacement"


def _held(check: Check, fields: dict[str, list[tuple[float, ...]]]) -> None:
    """Raise MissingQuantity when the run's result has no field for the check's quantity."""
    name = field_of(check.quantity, check.mode, check.components)
    if name not in fields:
        raise MissingQuantity(
            f"The run's result has no {name} field, so {check.quantity} cannot be read: the run "
            "was solved by a worker that did not keep it. Solve it again once the server's worker "
            "is the same version as its API."
        )


def _value(
    quantity: str,
    p: tuple[float, ...],
    fields: dict[str, list[tuple[float, ...]]],
    v: int,
    mode: int | None = None,
    components: Components | None = None,
) -> float:
    if components is not None:
        field = quantity.partition(".")[0]
        return _in_frame(quantity, fields[field][v], components.rows(p))
    if quantity.startswith("modeShape."):
        return fields[f"mode{mode}"][v]["xyz".index(quantity[-1])]
    if quantity in SCALARS:
        return fields[quantity][v][0]
    field, _, part = quantity.partition(".")
    if field == "heatFlux":
        q = fields["heatFlux"][v]
        return math.sqrt(sum(c * c for c in q)) if not part else q["xyz".index(part)]
    if field in ("stress", "strain", "mechanicalStrain", "thermalStrain"):
        return fields[field][v][TENSOR.index(part)]
    if field == "principal":
        return fields["principalStress"][v][int(part) - 1]
    u = fields["displacement"][v]
    if quantity == "displacement":
        return math.sqrt(sum(c * c for c in u))
    if quantity == "displacement.radial":
        r = math.hypot(p[0], p[1])
        return (u[0] * p[0] + u[1] * p[1]) / r
    return u["xyz".index(quantity[-1])]


def evaluate(
    check: Check, surface: Surface, fields: dict[str, list[tuple[float, ...]]], tags: dict[str, int]
) -> tuple[float, int]:
    """Mean of the check's quantity over the surface vertices of its face inside its box."""
    assert check.face is not None
    _held(check, fields)
    tag = tags[check.face]
    values = []
    for patch in surface.patches:
        if patch.tag != tag:
            continue
        for v in range(patch.first_vertex, patch.first_vertex + patch.vertex_count):
            p = surface.positions[v]
            if check.box is None or check.box.holds(p):
                values.append(_value(check.quantity, p, fields, v, check.mode, check.components))
    if not values:
        raise CaseError(
            f"No surface vertex of face {check.face} lies in the box of {check.name!r}."
        )
    return sum(values) / len(values), len(values)


def evaluate_inside(
    check: Check,
    positions: list[tuple[float, float, float]],
    fields: dict[str, list[tuple[float, ...]]],
) -> tuple[float, int]:
    """Mean of the check's quantity over the mesh nodes inside its box, from the run's
    mesh.bin and nodes.bin: the values a cut plane draws (M3.4, ADR-053)."""
    assert check.inside and check.box is not None
    _held(check, fields)
    values = [
        _value(check.quantity, p, fields, n, check.mode, check.components)
        for n, p in enumerate(positions)
        if check.box.holds(p)
    ]
    if not values:
        raise CaseError(f"No mesh node lies in the box of {check.name!r}.")
    return sum(values) / len(values), len(values)


def reaction(check: Check, reactions: list[dict[str, Any]]) -> float:
    """The component a reaction check names of its support's total reaction force (N) or of
    its reaction moment about the centroid of the support's faces (N·m)."""
    [found] = [r for r in reactions if r["supportId"] == check.support]
    key = "moment" if check.quantity.startswith("moment.") else "force"
    if key not in found:
        raise CaseError(f"The run's result has no reaction {key} for support {check.support}.")
    return float(found[key]["xyz".index(check.quantity[-1])])


def frequency_error(check: Check, frequencies: list[float]) -> tuple[float, float]:
    """A frequency check's mode's frequency (Hz) in the run's result and its error: relative to
    the reference, or with ``relative_to`` (a rigid-body mode near zero, M6.1) the difference
    from the reference over that mode's frequency."""
    assert check.mode is not None
    wanted = max(check.mode, check.relative_to or 0)
    if len(frequencies) < wanted:
        raise CaseError(f"The run found {len(frequencies)} modes; {check.name!r} needs {wanted}.")
    value = frequencies[check.mode - 1]
    if check.relative_to is None:
        return value, value / check.reference - 1
    return value, (value - check.reference) / frequencies[check.relative_to - 1]


def heat_flow(check: Check, flows: list[dict[str, Any]]) -> float:
    """The net heat flow (W, into the body) the run's result gives for the check's load."""
    found = [f for f in flows if f["loadId"] == check.load]
    if len(found) != 1:
        raise CaseError(f"The run's result has no heat flow for load {check.load}.")
    return float(found[0]["heat"])


def applied_heat(spec: dict[str, Any], surface: Surface) -> dict[str, float]:
    """The heat (W) each heat flux, heat flow and heat generation of the spec brings into the
    body, by load id, integrated on the run's surface: a flux times the area of its faces, a
    heat flow as entered (M21.9), a generation times the volume the surface encloses (every
    case with one has a single body); a suppressed load brings none. These
    depend on the setup alone; the fixed temperatures', convections' and radiations' depend on
    the solution, so the run's own balance checks them (M5.3)."""
    out: dict[str, float] = {}
    areas: dict[int, float] = {}
    for tag, a, b, c in _triangles(surface):
        n2 = _cross([b[i] - a[i] for i in range(3)], [c[i] - a[i] for i in range(3)])
        areas[tag] = areas.get(tag, 0.0) + math.sqrt(sum(x * x for x in n2)) / 2
    for load in solved(spec)["loads"]:
        if load["type"] == "heat_flux":
            q = to_si(load["flux"]["value"], load["flux"]["unit"], "heatFlux")
            out[load["id"]] = q * sum(areas.get(tag, 0.0) for tag in load["faces"])
        elif load["type"] == "heat_flow":
            # A heat flow (M21.9) is the heat itself, whatever its faces' area.
            out[load["id"]] = to_si(load["flow"]["value"], load["flow"]["unit"], "heatFlow")
        elif load["type"] == "heat_generation":
            if len(spec["bodies"]) != 1:
                raise CaseError("Heat generation in the harness needs a single body.")
            power = to_si(load["power"]["value"], load["power"]["unit"], "heatGeneration")
            out[load["id"]] = power * volume_and_moment(surface)[0]
    return out


def solved(spec: dict[str, Any]) -> dict[str, Any]:
    """The spec as the solver gets it (M21.9, ADR-312): without its suppressed supports and
    loads, as the worker's deck.common.solved_setup leaves them out."""
    return {
        **spec,
        "supports": [s for s in spec.get("supports", []) if not s.get("suppressed")],
        "loads": [x for x in spec["loads"] if not x.get("suppressed")],
    }


def balance(
    load: list[float], gross: float, reactions: list[list[float]], nodal: float = 0.0
) -> tuple[float, float]:
    """How far the reactions are from balancing the applied load, and the size it is measured
    against: the sum of the applied loads' sizes, or with no load (a prescribed displacement,
    M2.2, or a body heated on its supports, M5.4) the larger of the sum of the reactions' sizes,
    which must then balance each other, and ``nodal``, the run's own sum of the sizes of the
    supports' nodal forces (its balance check's forceScale, ADR-067 item 6). A body free to
    grow on symmetry planes has supports that push back at every node while each support's
    total is rounding, which measured against itself would read as wholly out of balance."""
    total = [sum(r[i] for r in reactions) for i in range(3)]
    if gross == 0.0:
        gross = max(sum(math.sqrt(sum(c * c for c in r)) for r in reactions), nodal)
    return math.dist(total, [-c for c in load]), gross


def _triangles(surface: Surface):  # type: ignore[no-untyped-def]
    for patch in surface.patches:
        for a, b, c in patch.triangles:
            yield patch.tag, surface.positions[a], surface.positions[b], surface.positions[c]


def _cross(u: Any, v: Any) -> list[float]:
    return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]


def volume_and_moment(surface: Surface) -> tuple[float, list[float]]:
    """Volume (m³) and first moment of volume (m⁴) enclosed by the run's surface.

    The surface is closed and its triangles face outwards, so the volume is the sum of the
    signed tetrahedra each triangle makes with the origin, and the first moment the sum of
    each tetrahedron's volume times its centroid (divergence theorem).
    """
    volume, moment = 0.0, [0.0, 0.0, 0.0]
    for _, a, b, c in _triangles(surface):
        v = sum(a[i] * x for i, x in enumerate(_cross(b, c))) / 6
        volume += v
        for i in range(3):
            moment[i] += v * (a[i] + b[i] + c[i]) / 4
    return volume, moment


def _axial_frame(point: list[float], axis: list[float]):  # type: ignore[no-untyped-def]
    """Coordinates (s, t) at right angles to the unit ``axis`` through ``point``."""
    helper = [1.0, 0.0, 0.0] if abs(axis[0]) < 0.9 else [0.0, 1.0, 0.0]
    e1 = _cross(axis, helper)
    n1 = math.sqrt(sum(x * x for x in e1))
    e1 = [x / n1 for x in e1]
    e2 = _cross(axis, e1)

    def local(p: Any) -> tuple[float, float]:
        d = [p[i] - point[i] for i in range(3)]
        return sum(d[i] * e1[i] for i in range(3)), sum(d[i] * e2[i] for i in range(3))

    return local


def distance_integral(surface: Surface, point: list[float], axis: list[float]) -> float:
    """The integral over the enclosed volume of the distance from the axis (m⁴).

    With (s, t) at right angles to the axis and r = sqrt(s² + t²), the field (s r, t r, 0) / 3
    has divergence r, so the integral is its flux through the surface, taken with the
    three-point edge-midpoint rule on each triangle.
    """
    local = _axial_frame(point, axis)
    total = 0.0
    for _, a, b, c in _triangles(surface):
        n2 = _cross([b[i] - a[i] for i in range(3)], [c[i] - a[i] for i in range(3)])
        # The flux of (s r, t r) / 3 through a triangle: its normal in the (s, t) plane.
        ns, nt = local([a[i] + n2[i] for i in range(3)])
        ns0, nt0 = local(a)
        ns, nt = ns - ns0, nt - nt0
        for p, q in ((a, b), (b, c), (c, a)):
            s_, t_ = local([(p[i] + q[i]) / 2 for i in range(3)])
            r = math.hypot(s_, t_)
            total += (s_ * r * ns + t_ * r * nt) / 3 / 2 / 3
    return total


def _wet_integral(a: Any, b: Any, c: Any, head: Any) -> tuple[float, float]:
    """Integral over the flat triangle a b c of max(0, head(x)) for a linear ``head``, and the
    area of its part where the head is positive: the triangle is clipped by the plane head = 0
    and the rest, a triangle or a quadrilateral, integrated exactly (head at the centroid of
    each piece times its area)."""
    corners = [list(a), list(b), list(c)]
    heads = [head(p) for p in corners]
    wet: list[list[float]] = []
    for k in range(3):
        p, q = corners[k], corners[(k + 1) % 3]
        hp, hq = heads[k], heads[(k + 1) % 3]
        if hp >= 0.0:
            wet.append(p)
        if (hp > 0.0 > hq) or (hq > 0.0 > hp):
            t = hp / (hp - hq)
            wet.append([p[i] + t * (q[i] - p[i]) for i in range(3)])
    integral, area = 0.0, 0.0
    for k in range(1, len(wet) - 1):
        u = [wet[k][i] - wet[0][i] for i in range(3)]
        v = [wet[k + 1][i] - wet[0][i] for i in range(3)]
        piece = math.sqrt(sum(x * x for x in _cross(u, v))) / 2
        centroid = [(wet[0][i] + wet[k][i] + wet[k + 1][i]) / 3 for i in range(3)]
        integral += piece * max(0.0, head(centroid))
        area += piece
    return integral, area


def _pressure_of(formula: dict[str, Any]) -> Any:
    """A pressure by formula's pressure (Pa) at a position (m): its formula read by the worker's
    reader (the deck generator's, held to packages/spec/fixtures/formulas.json), evaluated in its
    own length unit and converted from its pressure unit here."""
    read = formula_reader(formula["expression"])
    length, unit = formula["lengthUnit"], formula["unit"]
    per = to_si(1.0, length, "length")

    def pressure(x: Any) -> float:
        return to_si(read(x[0] / per, x[1] / per, x[2] / per), unit, "pressure")

    return pressure


def local_to_global(spec: dict[str, Any], item: dict[str, Any], v: list[float]) -> list[float]:
    """Components ``v`` of a force, remote load or gravity in global axes: unchanged without a
    coordinate system, else along the system's axes (M16.1, ADR-138): x along its xDirection,
    y the part of its xyDirection at right angles to x, z = x × y. Worked out here on its own,
    not with the worker's code, so the balance check does not repeat the deck's mistakes."""
    ref = item.get("coordinateSystem")
    if ref is None:
        return v
    (system,) = [s for s in spec["coordinateSystems"] if s["id"] == ref]
    x, y, z = _system_axes(system)
    return [v[0] * x[i] + v[1] * y[i] + v[2] * z[i] for i in range(3)]


def _system_axes(
    system: dict[str, Any],
) -> tuple[tuple[float, float, float], tuple[float, float, float], tuple[float, float, float]]:
    """A coordinate system's x, y and z axes in global components (ADR-138): x along its
    xDirection, y the part of its xyDirection at right angles to x, z = x × y."""

    def unit(d: dict[str, float]) -> list[float]:
        n = math.sqrt(sum(d[a] ** 2 for a in "xyz"))
        return [d[a] / n for a in "xyz"]

    x = unit(system["xDirection"])
    xy = unit(system["xyDirection"])
    along = sum(p * q for p, q in zip(xy, x, strict=True))
    y = unit({a: xy[i] - along * x[i] for i, a in enumerate("xyz")})
    z = _cross(x, y)
    return (x[0], x[1], x[2]), (y[0], y[1], y[2]), (z[0], z[1], z[2])


#: A pressure by formula is integrated over each surface triangle with each of its sides first
#: cut into FORMULA_PARTS, then each part cut in four again, at most FORMULA_DEPTH times, while
#: the pressure at its quarters' side midpoints is more than FORMULA_AGREE of the largest
#: pressure off the quadratic through its corners and side midpoints.
FORMULA_PARTS = 8
FORMULA_DEPTH = 6
FORMULA_AGREE = 1e-6

#: A part's six points as barycentric coordinates: its corners p, q, r, then the midpoints of
#: p q, q r and r p; and its four quarters as indices into them.
_POINTS = [(1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0)] + [
    (0.5, 0.5, 0.0),
    (0.0, 0.5, 0.5),
    (0.5, 0.0, 0.5),
]
_QUARTERS = [(0, 3, 5), (3, 1, 4), (5, 4, 2), (4, 5, 3)]


def _quadratic(values: list[float], at: tuple[float, ...]) -> float:
    """The quadratic through a part's six values (corners, then side midpoints), at a point
    given by its barycentric coordinates."""
    f0, f1, f2, f01, f12, f20 = values
    a, b, c = at
    corners = f0 * a * (2 * a - 1) + f1 * b * (2 * b - 1) + f2 * c * (2 * c - 1)
    return corners + 4 * (f01 * a * b + f12 * b * c + f20 * c * a)


def _formula_integral(a: Any, b: Any, c: Any, pressure: Any) -> float:
    """Integral of ``pressure`` (Pa, of a position in m) over the flat triangle a b c by the rule
    of the sides' midpoints (exact for a quadratic pressure) on parts of it. Equal parts first;
    then a part whose pressure is not the quadratic through its corners and side midpoints is
    cut in four, so a kink such as max(0, ...) is followed to 1/512 of the triangle's sides.
    The corners are among the points looked at, so a straight kink cannot pass between them
    unseen. Its own rule, not the deck generator's."""
    normal = _cross([b[i] - a[i] for i in range(3)], [c[i] - a[i] for i in range(3)])
    area = math.sqrt(sum(x * x for x in normal)) / 2

    def value(u: float, v: float) -> float:
        return pressure([a[i] + u * (b[i] - a[i]) + v * (c[i] - a[i]) for i in range(3)])

    def mid(p: tuple[float, ...], q: tuple[float, ...]) -> tuple[float, ...]:
        return tuple((x + y) / 2 for x, y in zip(p, q, strict=True))

    n = FORMULA_PARTS
    work: list[tuple[list[tuple[float, ...]], list[float], int]] = []
    for i in range(n):
        for j in range(n - i):
            corners = [(i / n, j / n), ((i + 1) / n, j / n), (i / n, (j + 1) / n)]
            pieces = [corners]
            if i + j < n - 1:
                pieces.append([corners[1], ((i + 1) / n, (j + 1) / n), corners[2]])
            for p, q, r in pieces:
                points = [p, q, r, mid(p, q), mid(q, r), mid(r, p)]
                work.append((points, [value(*x) for x in points], 0))
    largest = max(abs(f) for _, values, _ in work for f in values)
    total = 0.0
    while work:
        points, values, depth = work.pop()
        quarters: list[tuple[list[tuple[float, ...]], list[float]]] = []
        off = 0.0
        found: dict[tuple[int, int], float] = {}
        for corners in _QUARTERS:
            sides = []
            for k in range(3):
                ends = (corners[k], corners[(k + 1) % 3])
                key = (min(ends), max(ends))
                if key not in found:
                    found[key] = value(*mid(points[ends[0]], points[ends[1]]))
                    expected = _quadratic(values, mid(_POINTS[ends[0]], _POINTS[ends[1]]))
                    off = max(off, abs(found[key] - expected))
                sides.append(key)
            quarter = [points[k] for k in corners]
            quarter += [mid(quarter[k], quarter[(k + 1) % 3]) for k in range(3)]
            quarters.append((quarter, [values[k] for k in corners] + [found[s] for s in sides]))
        if depth == FORMULA_DEPTH or off <= FORMULA_AGREE * largest:
            total += sum(sum(v[3:]) / 3 for _, v in quarters) / 4 * 4.0**-depth
        else:
            work.extend((q, v, depth + 1) for q, v in quarters)
    return total * area / (n * n)


def applied_load(
    spec: dict[str, Any], surface: Surface, edge_lengths: dict[int, float] | None = None
) -> tuple[list[float], float]:
    """Total applied force of the spec on the run's surface, and the sum of the loads' sizes.

    A positive pressure pushes into the body (ADR-026), against the outward normal, which
    surface.bin's triangles follow. A force adds its components, and so does a remote load's
    force (its moment adds no force) and a bearing load's (M21.3, ADR-296: the force the deck
    spreads as p0 cos θ over its faces, at right angles to their axis). A hydrostatic pressure,
    rho g . (x - s) below the free surface through s and nothing above it, also pushes into the
    body; it is integrated exactly over each triangle's wet part. A pressure by formula (M21.3)
    pushes into the body too, integrated over each triangle (_formula_integral) with the
    formula read by the worker's reader, whose grammar packages/spec/fixtures/formulas.json
    holds. A line load (M21.3) adds its force per length times the length of its edges as
    topology.json gives it (``edge_lengths``, tag -> m), the CAD edges' own length, not the
    mesh's. Gravity and a centrifugal load act on the volume the surface encloses, with the
    density of the (single) material. A temperature change adds nothing.
    Values in newtons.
    """
    magnitude: dict[int, float] = {}
    fluids: list[tuple[set[int], float, list[float], list[float]]] = []
    formulas: list[tuple[set[int], Any]] = []
    total, gross = [0.0, 0.0, 0.0], 0.0
    gravity = [0.0, 0.0, 0.0]
    spins = []
    for load in solved(spec)["loads"]:
        if load["type"] == "pressure":
            value = to_si(load["magnitude"]["value"], load["magnitude"]["unit"], "pressure")
            for tag in load["faces"]:
                magnitude[tag] = magnitude.get(tag, 0.0) + value
        elif load["type"] in ("force", "remote", "bearing"):
            given = load if load["type"] in ("force", "bearing") else load["force"]
            f = local_to_global(
                spec, load, [to_si(given[a]["value"], given[a]["unit"], "force") for a in "xyz"]
            )
            for i in range(3):
                total[i] += f[i]
            gross += math.sqrt(sum(x * x for x in f))
        elif load["type"] == "hydrostatic":
            rho = to_si(load["fluidDensity"]["value"], load["fluidDensity"]["unit"], "density")
            g = [
                to_si(load["gravity"][a]["value"], load["gravity"][a]["unit"], "acceleration")
                for a in "xyz"
            ]
            s = [
                to_si(load["freeSurface"][a]["value"], load["freeSurface"][a]["unit"], "length")
                for a in "xyz"
            ]
            fluids.append((set(load["faces"]), rho, g, s))
        elif load["type"] == "pressure_formula":
            formulas.append((set(load["faces"]), _pressure_of(load["formula"])))
        elif load["type"] == "line":
            if edge_lengths is None:
                raise CaseError("A line load's balance needs the geometry's edge lengths.")
            entered = [to_si(load[a]["value"], load[a]["unit"], "forcePerLength") for a in "xyz"]
            q = local_to_global(spec, load, entered)
            length = sum(edge_lengths[tag] for tag in load["edges"])
            for i in range(3):
                total[i] += q[i] * length
            gross += math.sqrt(sum(x * x for x in q)) * length
        elif load["type"] in ("gravity", "acceleration"):
            # An acceleration of the frame (M21.9) loads the bodies as gravity the other way.
            sign = 1.0 if load["type"] == "gravity" else -1.0
            entered = [to_si(load[a]["value"], load[a]["unit"], "acceleration") for a in "xyz"]
            g = local_to_global(spec, load, entered)
            for i in range(3):
                gravity[i] += sign * g[i]
        elif load["type"] == "centrifugal":
            spins.append(load)
        # A temperature change applies no force: its reactions balance each other (M2.7).
    for tag, a, b, c in _triangles(surface):
        p = magnitude.get(tag)
        if p is None:
            continue
        n2 = _cross([b[i] - a[i] for i in range(3)], [c[i] - a[i] for i in range(3)])
        for i in range(3):
            total[i] -= p * n2[i] / 2
        gross += abs(p) * math.sqrt(sum(x * x for x in n2)) / 2
    for faces, rho, g, s in fluids:
        for tag, a, b, c in _triangles(surface):
            if tag not in faces:
                continue
            n2 = _cross([b[i] - a[i] for i in range(3)], [c[i] - a[i] for i in range(3)])
            size = math.sqrt(sum(x * x for x in n2))

            def head(x: Any, g: list[float] = g, s: list[float] = s) -> float:
                return sum(g[i] * (x[i] - s[i]) for i in range(3))

            integral, _ = _wet_integral(a, b, c, head)
            for i in range(3):
                total[i] -= rho * integral * n2[i] / size
            gross += rho * integral
    for faces, pressure in formulas:
        for tag, a, b, c in _triangles(surface):
            if tag not in faces:
                continue
            n2 = _cross([b[i] - a[i] for i in range(3)], [c[i] - a[i] for i in range(3)])
            size = math.sqrt(sum(x * x for x in n2))
            integral = _formula_integral(a, b, c, pressure)
            for i in range(3):
                total[i] -= integral * n2[i] / size
            gross += abs(_formula_integral(a, b, c, lambda x, p=pressure: abs(p(x))))
    if any(gravity) or spins:
        densities = {
            json.dumps(m.get("density"), sort_keys=True)
            for m in spec["materials"]
            if any(b["material"] == m["id"] for b in spec["bodies"])
        }
        if len(densities) != 1:
            raise CaseError("Body loads in the harness need every body made of one material.")
        density = json.loads(densities.pop())
        rho = to_si(density["value"], density["unit"], "density")
        volume, moment = volume_and_moment(surface)
        for i in range(3):
            total[i] += rho * volume * gravity[i]
        gross += rho * volume * math.sqrt(sum(x * x for x in gravity))
        for load in spins:
            w = load["angularVelocity"]
            omega = to_si(w["value"], w["unit"], "angularVelocity")
            point = [
                to_si(load["axisPoint"][a]["value"], load["axisPoint"][a]["unit"], "length")
                for a in "xyz"
            ]
            d = [float(load["axisDirection"][a]) for a in "xyz"]
            n = math.sqrt(sum(x * x for x in d))
            axis = [x / n for x in d]
            # rho w² times the integral of the distance vector from the axis.
            arm = [moment[i] - volume * point[i] for i in range(3)]
            along = sum(arm[i] * axis[i] for i in range(3))
            for i in range(3):
                total[i] += rho * omega**2 * (arm[i] - along * axis[i])
            gross += rho * omega**2 * distance_integral(surface, point, axis)
    return total, gross


def unexpected_warnings(log: str, allowed: list[re.Pattern[str]]) -> list[str]:
    """Solver log lines that warn and that the case does not expect."""
    return [
        line.strip()
        for line in log.splitlines()
        if "warning" in line.lower() and not any(p.search(line) for p in allowed)
    ]
