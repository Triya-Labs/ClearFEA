# SPDX-License-Identifier: AGPL-3.0-or-later
"""What the deck generator and its load translations share: the refusal and SI conversion, the
setup as solved and its output requests."""

from dataclasses import dataclass

from ..spec.simulation_schema import Quantity, SimulationSpec
from ..units import UnitError, to_si


class DeckError(ValueError):
    """The spec cannot be turned into solver input. The message says what to change."""


def si(quantity: Quantity | None, kind: str, what: str) -> float:
    """``quantity`` in SI, or DeckError naming ``what`` when it is missing or of the wrong kind."""
    if quantity is None:
        raise DeckError(f"{what} has no value. Enter one before running.")
    try:
        return to_si(quantity.value, quantity.unit, kind)
    except UnitError as error:
        raise DeckError(f"{what}: {error}") from None


def solved_setup(spec: SimulationSpec) -> SimulationSpec:
    """The setup as the solver gets it (SPEC 8.2, 9.2; M21.9, ADR-312): without its suppressed
    supports and loads, which are left out as if deleted. The deck, the result reader and the
    report each read this one setup, so a support's node set S<k>, its reaction and its row of
    the report count the same supports. Unchanged (the same object) when nothing is suppressed,
    as in every setup saved before M21.9; packages/spec solvedSetup is the same for the setup's
    checks."""
    if not any(s.suppressed for s in spec.supports) and not any(x.suppressed for x in spec.loads):
        return spec
    gone = {x.id for x in spec.loads if x.suppressed}
    return spec.model_copy(
        update={
            "supports": [s for s in spec.supports if not s.suppressed],
            "loads": [x for x in spec.loads if not x.suppressed],
            # A load case names its loads by id (M21.4, ADR-317): a suppressed one is left out
            # of it as of the setup.
            "load_cases": (
                None
                if spec.load_cases is None
                else [
                    c.model_copy(update={"loads": [x for x in c.loads if x not in gone]})
                    for c in spec.load_cases
                ]
            ),
        }
    )


@dataclass(frozen=True)
class Outputs:
    """What a static step writes for the results beside the displacement (SPEC 2.2.1's output
    requests; M21.9, ADR-312): the stress (S, and the stress at the integration points), the
    strain (E, and ME where the step has temperatures), the reactions (RF at the held and tied
    nodes, and the displacement of elastic supports' springs) and the error estimate (ERR),
    which the run gives at the node of the largest stress and so only with the stress."""

    stress: bool = True
    strain: bool = True
    reactions: bool = True
    error_estimate: bool = True


def outputs(spec: SimulationSpec) -> Outputs:
    """The setup's output requests, each on unless set off: every setup saved before M21.9
    asks for all four, as every static step wrote them before."""
    asked = spec.output_requests
    if asked is None:
        return Outputs()
    return Outputs(
        stress=asked.stress is not False,
        strain=asked.strain is not False,
        reactions=asked.reactions is not False,
        error_estimate=asked.stress is not False and asked.error_estimate is not False,
    )
