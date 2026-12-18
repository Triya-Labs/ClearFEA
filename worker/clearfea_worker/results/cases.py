# SPDX-License-Identifier: AGPL-3.0-or-later
"""The results of a linear static run of load cases (SPEC 9.1; M21.4, ADR-317). Physics-critical.

The deck writes one static step for each load case (deck.cases), and CalculiX writes the blocks of
every step into the one ``.frd`` and ``.dat`` file. Each step's part is copied into files of its
own (split_step: the result file's head, the step's blocks and its end; the ``.dat`` file's
step), which read as the files of a run of that case's loads alone, and read_results reads them
with the case's own setup (deck.cases.solved_cases). So a load case's results are those of that
run, value for value (checked with ccx 2.21: spikes/load_case_check).

A combination is the sum of its load cases' results, each times its factor. The analysis is
linear, so the displacement, the stress, the total and the mechanical strain at each node and the
stress at each integration point add up, and so do the reactions and the loads' totals; the von
Mises, Tresca and principal stresses, the equivalent strain, the safety factor, the extremes and
the balance check are worked out from the sums, never summed themselves; so is the spread of
the stress round the nodal peak (results.spread, M21.15), measured round the combination's own
peak from its summed stresses at the integration points. A combination has no
error estimate: CalculiX's is a spread of the stress over an element's points against their
largest, which does not add up. Its values carry the five significant digits of each case's
result file, and the seven of each case's ``.dat`` file at the integration points.

A load case without a temperature change reads no mechanical strain (its setup has no
temperatures), which is its total strain: a combination with a case that has one takes the total
strain of such a case in its place, and a combination of cases without one has none, as a run of
their loads together.
"""

from array import array
from collections.abc import Iterator
from dataclasses import dataclass, field, replace
from itertools import zip_longest
from pathlib import Path
from typing import Literal

import numpy as np

from ..deck import solved_setup
from ..deck.applied import Resultant, load_resultants
from ..deck.cases import Combination, combinations, has_load_cases, solved_cases
from ..deck.common import outputs
from ..deck.linalg import Vector
from ..deck.loads.thermal import static_temperatures
from ..meshing.volume import VolumeMesh
from ..spec.simulation_schema import SimulationSpec, SolveResult
from .dat import DatError
from .fields import NodalFields, von_mises_field
from .frd import FrdError
from .heat import THERMAL_LOADS
from .integration import PointExtremes, _blocks, _numbers, read_point_extremes
from .safety import safety_factor_field
from .spread import peak_patch
from .summary import (
    Reaction,
    _argmax,
    balance,
    body_densities,
    read_reactions,
    read_results,
    summarize,
)
from .totals import BodyTotals, read_body_totals

_FRD_STEP = b"    1PSTEP"
#: The header of a ``.dat`` file's step: "                        S T E P       2".
_DAT_STEP = b"S T E P"
#: How a combination's stresses at the integration points are written for the reader
#: (results.integration): CalculiX's header and lines, with nine digits after the point.
_POINT_HEADER = (
    " stresses (elem, integ.pnt.,sxx,syy,szz,sxy,sxz,syz) for set {} and time  0.1000000E+01\n"
)
_POINT_FORMAT = ["%10d", "%4d"] + ["% .9E"] * 6


@dataclass(frozen=True)
class SetResult:
    """One result set of a run (SolveResult.resultSets): ``number`` from 1, the load cases in
    the setup's order and then the combinations; ``id`` and ``name`` the setup's."""

    number: int
    kind: Literal["loadCase", "combination"]
    id: str
    name: str
    fields: NodalFields
    result: SolveResult


def split_step(frd: Path, dat: Path, step: int, folder: Path) -> tuple[Path, Path]:
    """Copies the part of a run's result files that step ``step`` (from 1) wrote into
    ``folder``/step-<step>.frd and .dat: the result file's head (nodes and elements), the step's
    blocks and the file's end; the ``.dat`` file's lines from the step's header to the next.
    Byte for byte. FrdError or DatError when the file has no such step."""
    out_frd = folder / f"step-{step}.frd"
    out_dat = folder / f"step-{step}.dat"
    found = False
    with frd.open("rb") as source, out_frd.open("wb") as out:
        # Before the first block, the head; in a block, up to its " -3"; between and after the
        # blocks, the file's end ("9999").
        in_block = keep = False
        for line in source:
            if line.startswith(_FRD_STEP):
                fields = line.split()
                if len(fields) < 4 or not fields[3].isdigit():
                    raise FrdError(f"A result block's first line is unreadable: {line[:80]!r}.")
                keep = int(fields[3]) == step
                found |= keep
                in_block = True
                if keep:
                    out.write(line)
            elif in_block:
                if keep:
                    out.write(line)
                if line.startswith(b" -3"):
                    in_block = False
            else:
                out.write(line)
    if not found:
        raise FrdError(f"The result file has no results of step {step}.")
    found = False
    with dat.open("rb") as source, out_dat.open("wb") as out:
        current = 0
        for line in source:
            words = line.strip()
            if words.startswith(_DAT_STEP):
                number = words[len(_DAT_STEP) :].strip()
                if not number.isdigit():
                    raise DatError(f"A step's header is unreadable: {line[:80]!r}.")
                current = int(number)
                found |= current == step
            if current == step:
                out.write(line)
    if not found:
        raise DatError(f"The .dat file has no output of step {step}.")
    return out_frd, out_dat


@dataclass
class _Sum:
    """A combination's sums so far: each nodal field and the reactions, each times its case's
    factor, and each load's total by its id."""

    temperatures: bool
    #: Whether a case of it had temperatures: only then has it a mechanical strain of its own.
    heated: bool = False
    displacement: np.ndarray | None = None
    stress: np.ndarray | None = None
    strain: np.ndarray | None = None
    mechanical_strain: np.ndarray | None = None
    reactions: list[Reaction] | None = None
    loads: dict[str, Resultant] = field(default_factory=dict)

    def add(
        self,
        factor: float,
        fields: NodalFields,
        reactions: list[Reaction] | None,
        loads: list[tuple[str, Resultant]],
    ) -> None:
        self.displacement = _plus(self.displacement, factor, fields.displacement)
        if fields.stress is not None:
            self.stress = _plus(self.stress, factor, fields.stress)
        if fields.strain is not None:
            self.strain = _plus(self.strain, factor, fields.strain)
            if self.temperatures:
                # A case without temperatures has no thermal strain: its total is mechanical.
                mechanical = fields.mechanical_strain
                self.heated |= mechanical is not None
                self.mechanical_strain = _plus(
                    self.mechanical_strain,
                    factor,
                    fields.strain if mechanical is None else mechanical,
                )
        if reactions is not None:
            self.reactions = [
                _reaction_plus(None if self.reactions is None else self.reactions[k], factor, r)
                for k, r in enumerate(reactions)
            ]
        for load_id, total in loads:
            self.loads[load_id] = _resultant_plus(self.loads.get(load_id), factor, total)

    def fields(self, spec: SimulationSpec, mesh: VolumeMesh) -> NodalFields:
        """The combination's nodal fields, with its safety factor from its summed stress."""
        assert self.displacement is not None  # every combination has a load case
        out = NodalFields(
            mesh.node_count,
            _array(self.displacement),
            None if self.stress is None else _array(self.stress),
            None if self.strain is None else _array(self.strain),
            mechanical_strain=(
                _array(self.mechanical_strain)
                if self.heated and self.mechanical_strain is not None
                else None
            ),
        )
        factor = safety_factor_field(spec, mesh, out)
        return out if factor is None else replace(out, safety_factor=factor)


def _plus(total: np.ndarray | None, factor: float, values) -> np.ndarray:  # type: ignore[no-untyped-def]
    """``total`` plus ``factor`` times ``values`` (an array of doubles), in place."""
    term = factor * np.frombuffer(values, dtype=np.float64)
    if total is None:
        return term
    total += term
    return total


def _array(values: np.ndarray) -> array:
    return array("d", np.ascontiguousarray(values, dtype=np.float64).tobytes())


def _scaled(a: Vector, f: float, b: Vector | None) -> Vector:
    """``b`` (none: zero) plus ``f`` times ``a``."""
    base = b or (0.0, 0.0, 0.0)
    return (base[0] + f * a[0], base[1] + f * a[1], base[2] + f * a[2])


def _reaction_plus(total: Reaction | None, factor: float, r: Reaction) -> Reaction:
    """A support's summed reaction: force and moments add up; its gross size (the sum of the
    sizes of its nodal forces, which the balance check measures against with no load) is at
    most the sum of the cases' times their factors' sizes, which is taken."""
    return Reaction(
        _scaled(r.force, factor, None if total is None else total.force),
        _scaled(r.moment, factor, None if total is None else total.moment),
        r.point,
        _scaled(r.origin_moment, factor, None if total is None else total.origin_moment),
        (0.0 if total is None else total.gross) + abs(factor) * r.gross,
    )


def _resultant_plus(total: Resultant | None, factor: float, r: Resultant) -> Resultant:
    """A load's summed total, its gross size as a reaction's (_reaction_plus)."""
    return Resultant(
        _scaled(r.force, factor, None if total is None else total.force),
        _scaled(r.moment, factor, None if total is None else total.moment),
        (0.0 if total is None else total.gross) + abs(factor) * r.gross,
    )


def combine_point_stresses(
    dats: list[Path], factors: list[float], sets: list[str], element_count: int, target: Path
) -> None:
    """Writes into ``target``, as CalculiX writes them, the stresses at the integration points of
    ``sets`` that are the sum of those in ``dats`` (each a load case's step, results.integration)
    times ``factors``. The files are read side by side, a slice at a time; DatError where they do
    not hold the same points in the same order."""
    wanted = {s.upper() for s in sets}
    readers = [_blocks(path, wanted) for path in dats]
    started = False
    with target.open("w", encoding="ascii") as out:
        for parts in zip_longest(*readers):
            if any(part is None for part in parts) or len({p[0] for p in parts}) != 1:
                raise DatError(
                    "The load cases' .dat files do not hold the same integration points."
                )
            name = parts[0][0]
            slices = [p[1] for p in parts]
            if not slices[0]:
                if any(slices):
                    raise DatError(
                        "The load cases' .dat files do not hold the same integration points."
                    )
                out.write("\n")
                started = False
                continue
            if not started:
                out.write("\n" + _POINT_HEADER.format(name) + "\n")
                started = True
            numbers = [_numbers(lines, name, element_count) for lines in slices]
            where = numbers[0][:, :2]
            if any(n.shape != numbers[0].shape or not (n[:, :2] == where).all() for n in numbers):
                raise DatError(
                    "The load cases' .dat files do not hold the same integration points."
                )
            total = sum(f * n[:, 2:] for f, n in zip(factors, numbers, strict=True))
            np.savetxt(out, np.column_stack([where, total]), fmt=_POINT_FORMAT, delimiter=" ")


def _combination_result(
    spec: SimulationSpec,
    mesh: VolumeMesh,
    fields: NodalFields,
    total: _Sum,
    points: PointExtremes | None,
    bodies: list[BodyTotals] | None,
    calculix: str,
) -> SolveResult:
    """A combination's summary: summarize's of its summed fields, reactions and the extremes at
    its points, with its loads, each the sum of its cases' totals times their factors, in the
    setup's order, and the balance check of those against the summed reactions."""
    result = summarize(
        spec.model_copy(update={"loads": []}),
        mesh,
        fields,
        total.reactions,
        calculix,
        points,
        bodies,
    )
    summary = result.model_dump(by_alias=True, exclude_none=True)
    pairs = [
        (load.id, total.loads[load.id])
        for load in spec.loads
        if load.id in total.loads and not isinstance(load, THERMAL_LOADS)
    ]
    summary["loads"] = [
        {"loadId": load_id, "force": list(r.force), "moment": list(r.moment)}
        for load_id, r in pairs
    ]
    if total.reactions is not None:
        summary["balance"] = balance(mesh, [r for _, r in pairs], total.reactions)
    return SolveResult.model_validate(summary)


def read_result_sets(
    spec: SimulationSpec, mesh: VolumeMesh, frd: Path, dat: Path, calculix: str, folder: Path
) -> Iterator[SetResult]:
    """Each result set of a linear static run of load cases (deck.cases.has_load_cases on the
    solved setup), one at a time so that only one set's fields and the combinations' sums are
    held: each load case read from its step's files, written into ``folder``, then each
    combination. The step's files are deleted once read, the ``.dat`` files once the
    combinations are. Raises what read_results raises, and FrdError or DatError where the files
    do not hold a step of each load case."""
    spec = solved_setup(spec)
    assert has_load_cases(spec)
    cases = solved_cases(spec)
    found: list[Combination] = combinations(spec)
    asked = outputs(spec)
    temperatures = static_temperatures(spec)
    sums = [_Sum(temperatures) for _ in found]
    bodies: list[BodyTotals] | None = None
    dats: list[Path] = []
    folder.mkdir(parents=True, exist_ok=True)
    try:
        for k, case in enumerate(cases):
            step_frd, step_dat = split_step(frd, dat, k + 1, folder)
            fields, result = read_results(case.spec, mesh, step_frd, step_dat, calculix)
            step_frd.unlink()
            dats.append(step_dat)
            if k == 0:
                bodies = read_body_totals(step_dat, body_densities(spec, mesh))
            assert isinstance(fields, NodalFields)
            factors = [dict(c.terms).get(k) for c in found]
            if any(f is not None for f in factors):
                reactions = read_reactions(case.spec, mesh, step_dat) if asked.reactions else None
                loads = [
                    (load.id, total)
                    for load, total in zip(
                        case.spec.loads, load_resultants(case.spec, mesh), strict=True
                    )
                ]
                for total, factor in zip(sums, factors, strict=True):
                    if factor is not None:
                        total.add(factor, fields, reactions, loads)
            assert case.id is not None
            yield SetResult(k + 1, "loadCase", case.id, case.name, fields, result)
        sets = [f"B{tag}" for tag in mesh.bodies]
        for j, (combination, total) in enumerate(zip(found, sums, strict=True)):
            fields = total.fields(spec, mesh)
            points = None
            if asked.stress:
                target = folder / f"combination-{j + 1}.dat"
                combine_point_stresses(
                    [dats[k] for k, _ in combination.terms],
                    [f for _, f in combination.terms],
                    sets,
                    mesh.element_count,
                    target,
                )
                # The elements round the combination's own nodal von Mises peak keep their
                # points, for its spread (M21.15), as read_results keeps a load case's.
                points = read_point_extremes(
                    target,
                    sets,
                    mesh.element_count,
                    peak_patch(mesh, _argmax(von_mises_field(fields)))[1],
                )
                target.unlink()
            yield SetResult(
                len(cases) + j + 1,
                "combination",
                combination.id,
                combination.name,
                fields,
                _combination_result(spec, mesh, fields, total, points, bodies, calculix),
            )
    finally:
        for path in dats:
            path.unlink(missing_ok=True)
