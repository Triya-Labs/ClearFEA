# SPDX-License-Identifier: AGPL-3.0-or-later
"""The load cases and combinations of a linear static setup as they are solved (SPEC 9.1; M21.4,
ADR-317). Physics-critical: the deck generator writes one static step for each load case, and the
result reader reads each step as that case's own run and adds up each combination from them.

Pure: the same setup always gives the same cases. A setup without load cases is one case of
every load, the setup itself, so its deck and results are those of before M21.4. Each load case
is a copy of the setup with only its loads, in the setup's order of loads whatever order the case
lists them in, so a case's step is the deck of a run of those loads alone (checked with ccx 2.21:
each step of a deck of several is, value for value, the run of its loads alone). The setup given
is the one solved (common.solved_setup), whose load cases no longer name its suppressed loads.
"""

import math
from dataclasses import dataclass

from ..spec.simulation_schema import PrescribedDisplacement, SimulationSpec
from .common import DeckError

#: The most load cases and combinations a setup may have (simulation.schema.json).
MAX_LOAD_CASES = 10
MAX_COMBINATIONS = 10


@dataclass(frozen=True)
class Case:
    """One load case as solved: ``id`` and ``name`` are the setup's (None and "" for the one
    case of a setup without load cases), ``spec`` the setup with only the case's loads and no
    load cases of its own."""

    id: str | None
    name: str
    spec: SimulationSpec


@dataclass(frozen=True)
class Combination:
    """One combination: each term's case, as its 0-based index in the cases, and factor."""

    id: str
    name: str
    terms: tuple[tuple[int, float], ...]


def has_load_cases(spec: SimulationSpec) -> bool:
    """True when the setup has load cases (M21.4): absent or empty is one case of every load, and
    only a linear static analysis reads them (another analysis is solved as if it had none, as
    the schema says)."""
    return spec.analysis == "linear_static" and bool(spec.load_cases)


def _moves(spec: SimulationSpec) -> bool:
    """True when a prescribed displacement of the setup moves its faces: a load by itself."""
    return any(
        isinstance(s, PrescribedDisplacement)
        and any(c is not None and c != "free" and c.value != 0.0 for c in (s.x, s.y, s.z))
        for s in spec.supports
    )


def solved_cases(spec: SimulationSpec) -> list[Case]:
    """The setup's load cases as solved, in its order: each a copy of the setup with only its
    loads. A setup without load cases gives one case, the setup itself (the same object).

    DeckError where the load cases cannot be solved: more than MAX_LOAD_CASES, an id twice, a
    load the setup does not have, a load in no case (it would have no effect), or a case with no
    load where no support moves its faces (every result of it would be zero)."""
    if not has_load_cases(spec):
        if spec.analysis == "linear_static" and spec.combinations:
            raise DeckError(
                f'Combination "{spec.combinations[0].name}" has no load cases to combine. Add '
                "load cases, or delete the combination."
            )
        return [Case(None, "", spec)]
    cases = spec.load_cases or []
    if len(cases) > MAX_LOAD_CASES:
        raise DeckError(
            f"The setup has {len(cases)} load cases; a run solves at most {MAX_LOAD_CASES}. "
            "Delete some, or split them between simulations."
        )
    _unique_ids(spec)
    known = {load.id for load in spec.loads}
    named: set[str] = set()
    out = []
    for case in cases:
        unknown = [x for x in case.loads if x not in known]
        if unknown:
            raise DeckError(
                f'Load case "{case.name}" names a load the setup does not have ({unknown[0]}). '
                "Open the load cases and save them again."
            )
        mine = set(case.loads)
        loads = [load for load in spec.loads if load.id in mine]
        if not loads and not _moves(spec):
            raise DeckError(
                f'Load case "{case.name}" has no load, so every result of it would be zero. Add '
                "loads to it, or delete it."
            )
        named |= mine
        out.append(
            Case(
                case.id,
                case.name,
                spec.model_copy(update={"loads": loads, "load_cases": None, "combinations": None}),
            )
        )
    for load in spec.loads:
        if load.id not in named:
            raise DeckError(
                f'Load "{load.name}" is in no load case, so it would have no effect. Add it to a '
                "load case, or suppress it."
            )
    return out


def _unique_ids(spec: SimulationSpec) -> None:
    seen: set[str] = set()
    for item in (*(spec.load_cases or []), *(spec.combinations or [])):
        if item.id in seen:
            raise DeckError(
                f'Two load cases or combinations have the id "{item.id}". Open the load cases and '
                "save them again."
            )
        seen.add(item.id)


def combinations(spec: SimulationSpec) -> list[Combination]:
    """The setup's combinations, each term's load case by its index in solved_cases. DeckError
    for more than MAX_COMBINATIONS, one with no term, a load case it names that the setup does
    not have or names twice, or a factor that is not a finite number."""
    found = (spec.combinations or []) if has_load_cases(spec) else []
    if not found:
        return []
    if len(found) > MAX_COMBINATIONS:
        raise DeckError(
            f"The setup has {len(found)} combinations; a run works out at most "
            f"{MAX_COMBINATIONS}. Delete some."
        )
    index = {case.id: k for k, case in enumerate(spec.load_cases or [])}
    out = []
    for combination in found:
        if not combination.terms:
            raise DeckError(
                f'Combination "{combination.name}" has no load case. Give it a load case and a '
                "factor, or delete it."
            )
        terms = []
        for term in combination.terms:
            k = index.get(term.load_case)
            if k is None:
                raise DeckError(
                    f'Combination "{combination.name}" names a load case the setup does not '
                    f"have ({term.load_case}). Open the load cases and save them again."
                )
            if any(k == j for j, _ in terms):
                raise DeckError(
                    f'Combination "{combination.name}" names load case '
                    f'"{(spec.load_cases or [])[k].name}" twice. Give it one factor.'
                )
            if not math.isfinite(term.factor):
                raise DeckError(
                    f'Combination "{combination.name}" has a factor that is not a number.'
                )
            terms.append((k, float(term.factor)))
        out.append(Combination(combination.id, combination.name, tuple(terms)))
    return out
