# SPDX-License-Identifier: AGPL-3.0-or-later
"""The prep recipe, version 1 (SPEC 3.8 rules 2 and 3; ADR-210 reading 6; M20.3b, ADR-221).

A recipe is the list of geometry-changing steps that turns a geometry into a preparation
(`prep-recipe.schema.json`). This module reads one and refuses what it cannot take, by name: a
recipe of another version, a step of an unknown kind, a field its kind does not have, a heal
step anywhere but first. A recipe is never half-understood. It also finds a step's targets in a
model by their fingerprints (the tag is a hint) and translates the recipe into the engine's own
(``mesh0.prep-recipe`` version 1, SPEC 3.8's last paragraph), for the steps the engine has.

Version 1 holds the ten kinds of ADR-210 reading 6 from the start, an eleventh since M20.22
(ADR-243): leave loose faces, which leaves the file's faces in no solid out by the user's choice
and names no target, and a twelfth since M22.13 (ADR-333): fix interferences, which subtracts
each smaller body from each larger it overlaps (SPEC 3.2). Heal, split, imprint and suppress
body are applied since M20.3b, and every kind since M20.14 (ADR-306); a kind whose work has not
arrived is refused as "not available yet" (`check_available`), so the version never changes for
it. The engine's kinds that SPEC 4.12 holds back are refused with the block they arrive with.

Pure: no Gmsh, no engine import.
"""

import json
import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Literal

from pydantic import BaseModel, ValidationError

from ..spec.geometry_schema import HealingOptions
from ..spec.prep_recipe_schema import (
    CollapseEdgesStep,
    DefeatureStep,
    FaceSplitStep,
    FixInterferencesStep,
    HealStep,
    ImprintStep,
    LeaveLooseFacesStep,
    MergeFacesStep,
    PrepRecipe,
    RecipeTarget,
    ScaleStep,
    ShareTopologyStep,
    SplitStep,
    SuppressBodyStep,
)
from . import allow

VERSION = 1

#: The step kinds of version 1, by the model each is read with (SPEC 3.8 rule 2, 3.3).
STEP_MODELS: dict[str, type[BaseModel]] = {
    "heal": HealStep,
    "split": SplitStep,
    "imprint": ImprintStep,
    "share_topology": ShareTopologyStep,
    "defeature": DefeatureStep,
    "merge_faces": MergeFacesStep,
    "collapse_edges": CollapseEdgesStep,
    "suppress_body": SuppressBodyStep,
    "face_split": FaceSplitStep,
    "scale": ScaleStep,
    "leave_loose_faces": LeaveLooseFacesStep,
    "fix_interferences": FixInterferencesStep,
}
KINDS: tuple[str, ...] = tuple(STEP_MODELS)

#: The kinds a prepare job applies (M20.3b; share topology since M20.6b). A kind not listed is
#: refused as not available yet, until the task that brings it. Leave loose faces since M20.22
#: (ADR-243); defeature, merge faces and collapse edges since M20.10i (ADR-294); face split and
#: scale since M20.14 (ADR-306), which makes every kind of version 1 available; fix interferences
#: since it was added (M22.13, ADR-333).
AVAILABLE: frozenset[str] = frozenset(
    {
        "heal",
        "split",
        "imprint",
        "share_topology",
        "defeature",
        "merge_faces",
        "collapse_edges",
        "suppress_body",
        "face_split",
        "scale",
        "leave_loose_faces",
        "fix_interferences",
    }
)

#: What a defeature step's maxSize measures, by its feature (the engine's sizes, ADR-294).
FEATURE_SIZE = {
    "holes": "hole's diameter",
    "fillets": "fillet's radius",
    "chamfers": "chamfer's width",
}

#: How a kind reads in a message.
WORDS = {
    "heal": "heal",
    "split": "split by plane",
    "imprint": "imprint",
    "share_topology": "share topology",
    "defeature": "defeature",
    "merge_faces": "merge faces",
    "collapse_edges": "collapse edges",
    "suppress_body": "suppress body",
    "face_split": "face split by plane",
    "scale": "scale",
    "leave_loose_faces": "leave loose faces out",
    "fix_interferences": "fix interferences",
}

#: A target's fingerprint finds an entity whose centre is within this fraction of the model's
#: diagonal and whose size is within this fraction of its own. A recipe is applied to the same
#: file with the same pinned versions, which give the same model to far better than this; it is
#: loose only for the rounding of a fingerprint stored as JSON. Replaying a recipe on revised CAD,
#: with SPEC 3.4's wider tolerances and a mapping report, is Phase 1's (3.8 rule 7).
TARGET_RTOL = 1e-6


class RecipeRefused(Exception):
    """A recipe this version cannot apply; the message names what is refused."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


def _where(index: int, kind: str | None = None) -> str:
    return f"Step {index + 1}" + (f" ({kind})" if kind else "")


def _error(error: ValidationError) -> str:
    first = error.errors()[0]
    where = ".".join(str(p) for p in first["loc"])
    more = error.error_count() - 1
    return f"{where}: {first['msg']}" + (f" (and {more} more)" if more else "")


def _aliases(model: type[BaseModel]) -> set[str]:
    return {f.alias or name for name, f in model.model_fields.items()}


def _unknown_fields(value: Any, model: type[BaseModel], where: str) -> None:
    """Refuses a field ``model`` does not have, at any depth of a step, by its name."""
    if not isinstance(value, Mapping):
        return
    known = _aliases(model)
    for key in value:
        if key not in known:
            raise RecipeRefused(f"{where} has the unknown field '{key}'.")
    for name, field in model.model_fields.items():
        inner = _model_of(field.annotation)
        if inner is None:
            continue
        child = value.get(field.alias or name)
        children = child if isinstance(child, list) else [child]
        for item in children:
            for member in item if isinstance(item, list) else [item]:
                _unknown_fields(member, inner, where)


def _model_of(annotation: Any) -> type[BaseModel] | None:
    """The model a field holds, alone or in lists (RecipeTarget, RecipeFingerprint)."""
    if isinstance(annotation, type) and issubclass(annotation, BaseModel):
        return annotation
    for arg in getattr(annotation, "__args__", ()) or ():
        found = _model_of(arg)
        if found is not None:
            return found
    value = getattr(annotation, "__value__", None)  # a `type X = ...` alias
    return _model_of(value) if value is not None else None


def _direction(vector: Sequence[float], what: str, where: str) -> None:
    if not all(math.isfinite(c) for c in vector) or math.hypot(*vector) == 0:
        raise RecipeRefused(f"{where}: the {what} must be a direction, not {list(vector)}.")


def _finite(value: Any, where: str, path: str = "") -> None:
    """Refuses a number that is not finite (NaN or an infinity), naming the field it is in."""
    if isinstance(value, float) and not math.isfinite(value):
        raise RecipeRefused(f"{where}: {path or 'a value'} must be a finite number, not {value}.")
    if isinstance(value, Mapping):
        for key, item in value.items():
            _finite(item, where, f"{path}.{key}" if path else str(key))
    elif isinstance(value, list):
        for n, item in enumerate(value):
            _finite(item, where, f"{path}.{n}" if path else str(n))


def read_recipe(data: Any) -> PrepRecipe:
    """Reads a recipe (a mapping, as JSON gives it) or refuses it, naming what is wrong."""
    if not isinstance(data, Mapping):
        raise RecipeRefused('A prep recipe is a JSON object with "version" and "steps".')
    for key in data:
        if key not in ("version", "steps"):
            raise RecipeRefused(f"The recipe has the unknown field '{key}'.")
    version = data.get("version")
    if "version" not in data:
        raise RecipeRefused(f"The recipe has no version; this server reads version {VERSION}.")
    if type(version) is not int or version != VERSION:
        raise RecipeRefused(
            f"A prep recipe of version {version!r} cannot be read: this server reads version "
            f"{VERSION}."
        )
    steps = data.get("steps")
    if not isinstance(steps, list):
        raise RecipeRefused('The recipe\'s "steps" must be a list.')
    read: list[BaseModel] = []
    for index, step in enumerate(steps):
        kind = step.get("kind") if isinstance(step, Mapping) else None
        if kind not in STEP_MODELS:
            if isinstance(kind, str) and kind in allow.STEP_HELD:
                held = allow.refusal(allow.STEP_HELD[kind], f"{_where(index)}, of kind {kind}")
                raise RecipeRefused(held.message)
            raise RecipeRefused(
                f"{_where(index)} has the unknown kind {kind!r}. Version {VERSION} knows: "
                f"{', '.join(KINDS)}."
            )
        model = STEP_MODELS[kind]
        where = _where(index, kind)
        _unknown_fields(step, model, where)
        _finite(step, where)
        try:
            # Strict, as JSON reads: a number is a number, never "0.001", true or "1".
            parsed = model.model_validate_json(json.dumps(step), strict=True)
        except ValidationError as error:
            raise RecipeRefused(f"{where}: {_error(error)}.") from None
        for name in ("normal",):
            vector = getattr(parsed, name, None)
            if vector is not None:
                _direction(vector, name, where)
        if isinstance(parsed, DefeatureStep):
            _defeature_fields(parsed, where)
        read.append(parsed)
    seen: set[str] = set()
    for index, step in enumerate(read):
        step_id = str(step.id)
        if step_id in seen:
            raise RecipeRefused(f"{_where(index)}: the step id '{step_id}' is used twice.")
        seen.add(step_id)
    heals = [i for i, s in enumerate(read) if isinstance(s, HealStep)]
    if heals and heals != [0]:
        raise RecipeRefused(
            "A heal step comes first, once: the healing options apply as the file is read "
            f"({_where(heals[-1])} is a heal step)."
        )
    loose = [i for i, s in enumerate(read) if isinstance(s, LeaveLooseFacesStep)]
    if len(loose) > 1:
        raise RecipeRefused(
            "Leave loose faces out is one step: the file's loose faces are left out once "
            f"({_where(loose[-1])} is a second)."
        )
    try:
        return PrepRecipe.model_validate({"version": VERSION, "steps": read})
    except ValidationError as error:  # every step was read above; kept as a last check
        raise RecipeRefused(f"The recipe: {_error(error)}.") from None


def _defeature_fields(step: DefeatureStep, where: str) -> None:
    """A defeature step names its features one way (ADR-294): by kind and size, or by its faces."""
    if step.feature == "faces":
        if not step.faces:
            raise RecipeRefused(f"{where}: a defeature of faces lists the faces it removes.")
        if step.max_size is not None:
            raise RecipeRefused(
                f"{where}: a defeature of faces removes the faces listed, so its maxSize is null."
            )
        if step.bodies:
            raise RecipeRefused(
                f"{where}: a defeature of faces names no bodies; its faces say where it acts."
            )
    elif step.max_size is None:
        raise RecipeRefused(
            f"{where}: a defeature of {step.feature} needs maxSize, the largest "
            f"{FEATURE_SIZE[step.feature]} it removes, in metres."
        )


def check_available(recipe: PrepRecipe) -> None:
    """Refuses a step of a kind the workbench does not apply yet (ADR-210 reading 6)."""
    for index, step in enumerate(recipe.steps):
        if step.kind not in AVAILABLE:
            raise RecipeRefused(
                f"{_where(index, step.kind)}: {WORDS[step.kind]} is not available in the "
                "workbench yet."
            )


def leaves_loose_faces(recipe: PrepRecipe) -> bool:
    """Whether the recipe leaves the file's loose faces out (ADR-243)."""
    return any(isinstance(s, LeaveLooseFacesStep) for s in recipe.steps)


def heal_options(recipe: PrepRecipe) -> HealingOptions:
    """The healing options of the recipe's heal step; every option off without one."""
    first = recipe.steps[0] if recipe.steps else None
    if isinstance(first, HealStep):
        return HealingOptions(
            fix_degenerated=first.fix_degenerated,
            fix_small_edges=first.fix_small_edges,
            fix_small_faces=first.fix_small_faces,
            sew_faces=first.sew_faces,
            make_solids=first.make_solids,
        )
    return HealingOptions(
        fix_degenerated=False,
        fix_small_edges=False,
        fix_small_faces=False,
        sew_faces=False,
        make_solids=False,
    )


def first_recipe(options: HealingOptions | None) -> PrepRecipe:
    """The recipe of a geometry's first preparation (SPEC 3.8 rule 1): its import's healing
    options as one heal step, or no step when the import took none. Applied by a prepare job, it
    gives the model as imported."""
    if options is None or not any(options.model_dump().values()):
        return PrepRecipe(version=VERSION, steps=[])
    heal = HealStep(
        id="heal",
        kind="heal",
        fix_degenerated=options.fix_degenerated,
        fix_small_edges=options.fix_small_edges,
        fix_small_faces=options.fix_small_faces,
        sew_faces=options.sew_faces,
        make_solids=options.make_solids,
    )
    return PrepRecipe(version=VERSION, steps=[heal])


# ---- targets ------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Found:
    """Where a target is in a model: found (its tag), ambiguous (the look-alikes) or not found."""

    status: Literal["found", "ambiguous", "not_found"]
    tag: int | None = None
    candidates: tuple[int, ...] = ()


def matches(fingerprint: Mapping[str, Any], row: Mapping[str, Any], diagonal: float) -> bool:
    """Whether a model's ``row`` (tag, type, size, centre) is the entity ``fingerprint`` names."""
    if str(fingerprint["type"]) != str(row["type"]):
        return False
    a, b = float(fingerprint["size"]), float(row["size"])
    if abs(a - b) > TARGET_RTOL * max(abs(a), abs(b), 1e-300):
        return False
    return math.dist(fingerprint["centre"], row["centre"]) <= TARGET_RTOL * diagonal


def find(target: RecipeTarget, rows: Sequence[Mapping[str, Any]], diagonal: float) -> Found:
    """The entity of ``rows`` a target names: by its fingerprint, the hinted tag first."""
    fingerprint = target.fingerprint.model_dump()
    hits = tuple(sorted(int(r["tag"]) for r in rows if matches(fingerprint, r, diagonal)))
    if target.tag in hits:
        return Found("found", target.tag)
    if len(hits) == 1:
        return Found("found", hits[0])
    if hits:
        return Found("ambiguous", None, hits)
    return Found("not_found")


# ---- the engine's recipe -----------------------------------------------------------------------


def _signature(target: RecipeTarget, kind: str) -> dict[str, Any]:
    fingerprint = target.fingerprint
    return {
        "kind": kind,
        "type": "Volume" if kind == "body" else fingerprint.type,
        "size": fingerprint.size,
        "centroid": list(fingerprint.centre),
        "tag": target.tag,
    }


def to_engine(recipe: PrepRecipe) -> dict[str, Any]:
    """The engine's recipe (``mesh0.prep-recipe`` version 1, in metres) for the steps it has a
    kind for. Heal is the engine's import settings, not a step of its recipe; imprint, suppress
    body, face split, scale, leave loose faces and fix interferences are the workbench's own steps
    (ADR-210 reading 5, ADR-243, ADR-306, ADR-333) and have no engine kind. Defeature, merge faces and collapse edges run
    on the engine's kernel inside the step's child, which names their faces by the kernel's own
    fingerprints of the model as it stands before them (ADR-294), so they are not translated
    here."""
    steps: list[dict[str, Any]] = []
    for step in recipe.steps:
        if isinstance(step, SplitStep):
            steps.append(
                {
                    "kind": "split",
                    "id": step.id,
                    "body": _signature(step.body, "body"),
                    "point": list(step.point),
                    "normal": list(step.normal),
                    "keep": step.keep,
                }
            )
    return {"schema": "mesh0.prep-recipe", "version": 1, "units": "m", "steps": steps}
