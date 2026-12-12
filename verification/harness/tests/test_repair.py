# SPDX-License-Identifier: AGPL-3.0-or-later
"""The repair cases' rule (M20.9b, ADR-236): when a row of `python -m harness.repair` holds."""

from harness.repair import BENCHMARK, Mesh, Row, holds, table


def mesh(verdict: str, failed: int, warned: int, sha: str, **repair: object) -> Mesh:
    return Mesh(
        elements=100, verdict=verdict, failed=failed, warned=warned, sha256=sha, repair=dict(repair)
    )


def test_a_repaired_mesh_holds_when_it_is_never_worse() -> None:
    off = mesh("warn", 0, 83, "a")
    assert holds(off, mesh("warn", 0, 9, "b", outcome="improved")) == (True, "")
    held, why = holds(off, mesh("warn", 0, 84, "b", outcome="improved"))
    assert not held and "84 elements outside a limit, 83 with repair Off" in why
    assert not holds(off, mesh("fail", 1, 0, "b", outcome="repaired"))[0]


def test_the_finer_re_mesh_may_trade_warned_elements_for_no_blocking_ones() -> None:
    off = mesh("fail", 1, 4, "a")
    remesh = [{"name": "finer_remesh", "kept": True}]
    assert holds(off, mesh("warn", 0, 6, "b", outcome="improved", operators=remesh))[0]
    assert not holds(off, mesh("warn", 0, 6, "b", outcome="improved"))[0]


def test_a_mesh_repair_did_not_change_is_the_mesh_with_repair_off() -> None:
    off = mesh("warn", 0, 5, "a")
    for outcome in ("nothing_to_repair", "unchanged", "not_kept", "no_tetrahedra"):
        assert holds(off, mesh("warn", 0, 5, "a", outcome=outcome))[0]
        held, why = holds(off, mesh("warn", 0, 5, "b", outcome=outcome))
        assert not held and "differs" in why


def test_the_benchmark_parts_and_the_table() -> None:
    assert BENCHMARK == ("G03", "I01", "A06", "C04")
    row = Row(
        part="G03",
        file="G/G03.step",
        off=mesh("warn", 0, 83, "a" * 64),
        automatic=mesh("warn", 0, 9, "b", outcome="improved", before=83, after=9),
        holds=True,
    )
    assert (
        "| G03 | 100 warn 0/83 | 100 warn 0/9 | improved | 83 / 9 | yes | aaaaaaaaaaaa |"
        in table([row])
    )
