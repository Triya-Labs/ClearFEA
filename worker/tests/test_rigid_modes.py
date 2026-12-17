# SPDX-License-Identifier: AGPL-3.0-or-later
"""The rigid-body modes of a modal run (SPEC 2.2.2, 11.1; M21.8, ADR-310): how many the supports
leave, as the deck generator counts them on the mesh, and how many of the modes solved are at or
near zero."""

import pytest

from clearfea_worker.deck import generate_deck
from clearfea_worker.results.modal import RIGID_SHARE, rigid_modes_found
from clearfea_worker.spec.simulation_schema import SimulationSpec

from .deck_meshes import bonded_tets, two_tets
from .test_deck import fixture_spec, modal_free_spec, modal_spec


def counted(spec: dict, mesh) -> list[int]:  # type: ignore[no-untyped-def]
    rigid: list[int] = []
    generate_deck(SimulationSpec.model_validate(spec), mesh, rigid_out=rigid)
    return rigid


def test_the_generator_counts_the_motions_the_supports_leave_in_a_modal_analysis() -> None:
    # Held on a fixed face: none.
    assert counted(modal_spec(), two_tets(order=2)) == [0]
    # Two bodies bonded into one piece, nothing holding them: six.
    assert counted(modal_free_spec(), bonded_tets(2)) == [6]
    # The same two with the bond taken away: six for each.
    apart = modal_free_spec()
    apart["bonds"] = []
    assert counted(apart, bonded_tets(2)) == [12]


def test_the_generator_counts_nothing_for_another_analysis() -> None:
    assert counted(fixture_spec(), two_tets(order=2)) == []


def test_the_modes_found_at_or_near_zero_are_counted_below_the_gap() -> None:
    # A free bar (V-22): six rounding-sized modes, one read below zero, then its first bendings.
    free = [-6.3e-3, 0.0, 2.1e-4, 1.4e-3, 3.0e-3, 5.2e-3, 64.86, 64.91]
    assert rigid_modes_found(free, 6) == 6
    # The same if the supports were thought to leave none: the count is the solve's own.
    assert rigid_modes_found(free, 0) == 6
    # Held: none, although the modes climb as a slender beam's do (n² apart).
    assert rigid_modes_found([1.0, 6.3, 17.5, 34.4, 56.8, 84.9], 0) == 0
    # A mechanism the supports' count cannot see: one mode at zero below the elastic ones.
    assert rigid_modes_found([2e-4, 512.0, 1310.0], 0) == 1
    # No more modes solved than expected: nothing above them to measure them by.
    assert rigid_modes_found([1e-4, 2e-4, 3e-4], 3) is None
    assert rigid_modes_found([], 0) is None


def test_the_gap_is_a_thousandth() -> None:
    assert RIGID_SHARE == pytest.approx(1e-3)
    assert rigid_modes_found([0.99e-3, 1.0], 0) == 1
    assert rigid_modes_found([1.01e-3, 1.0], 0) == 0
