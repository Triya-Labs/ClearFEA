# SPDX-License-Identifier: AGPL-3.0-or-later
"""The rigid-body modes of a modal run (SPEC 2.2.2, 11.1; M21.8, ADR-310): how many the supports
leave, as the deck generator counts them on the mesh, and how many of the modes solved are at or
near zero."""

import math

import pytest

from clearfea_worker.deck import generate_deck
from clearfea_worker.deck.constraints import Hold, free_motions, rigid_body_modes
from clearfea_worker.results.modal import EXPECTED_SHARE, RIGID_SHARE, rigid_modes_found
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


def test_the_count_is_of_the_free_motions_not_of_their_names() -> None:
    # Held only across a plane at 45 degrees (a frictionless support on a tilted face): free to
    # slide two ways in the plane and to turn about its normal. free_motions names the slide
    # along z and puts the other two in one phrase; the count is three.
    mesh = two_tets(order=2)
    n = (math.sqrt(0.5), math.sqrt(0.5), 0.0)
    held = {node: Hold((n,), (0.0,), False) for node in range(len(mesh.positions) // 3)}
    assert free_motions(mesh, held) == ["slide along z", "move in 2 other ways"]
    assert rigid_body_modes(mesh, held) == 3


def test_a_slender_part_s_rigid_body_modes_are_found() -> None:
    # Measured: a free steel strip 2500 x 30 x 3 mm (second-order tetrahedra of 3 mm, SPOOLES).
    # Its rounding reaches 1.1 % of its first bending, so the thousandth alone finds none.
    strip = [-0.0278, -0.0133, -0.00468, 0.00408, 0.00441, 0.00447, 2.49, 6.87, 13.5, 22.2]
    assert rigid_modes_found(strip, 0) == 0
    assert rigid_modes_found(strip, 6) == 6
    assert EXPECTED_SHARE == pytest.approx(0.1)
    # A tube on soft elastic supports, held all round as the generator counts it: its six
    # modes on the springs are elastic, a few hundred times below the tube's own.
    springs = [0.00277, 1.34, 74.5, 74.5, 104.0, 104.0, 2.44e4, 2.44e4, 2.62e4]
    assert rigid_modes_found(springs, 0) == 0
    # More found than expected still needs the thousandth.
    assert rigid_modes_found([1e-3, 2e-3, 1e-3, 3e-3, 2e-3, 1e-3, 4e-3, 5.0, 9.0], 6) == 7
    # Fewer, where the expected count's modes are not well below the next.
    assert rigid_modes_found([1e-4, 2e-4, 3e-4, 4e-4, 5e-4, 0.8, 5.0], 6) == 5
