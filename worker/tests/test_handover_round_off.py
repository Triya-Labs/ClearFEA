# SPDX-License-Identifier: AGPL-3.0-or-later
"""The hand-over's size check against the round-off of the two OpenCASCADE builds (M20.37, ADR-267).

The engine's kernel (OpenCASCADE 8.0.1) hands the model to Gmsh (OpenCASCADE 7.8.1) as a BREP
file and compares every body, face, edge and vertex of the two (SPEC 3.6): the centre within 1e-9
of the model's diagonal, and the volume, area or length within 1e-9 of itself. Two real single
parts from outside the project and two pilot assemblies stopped there on round-off: the two builds
integrate the same curve or surface a little differently, by a few units in the last place of the
model's coordinates, which for an edge of 86 nm is 1.9e-9 of its length and for one of 0.46 nm
4.4e-8. The size may now also differ by what moving the entity's boundary by the centre's own
tolerance, 1e-9 of the diagonal, would make of it.

1. The pairs measured on those files pass; each was refused before (its relative difference is
   above 1e-9).
2. The real differences that are not round-off are still refused: an edge the kernel calls
   degenerated that Gmsh measures with a length (a file whose faces do not close), and entities
   the hand-off paired wrongly.
3. On a model written for the test, the hand-off passes the round-off as measured, refuses a
   size change past the reach, refuses every wrong pairing of its faces and edges (the hardest
   ones share their centre exactly: the washer's two circles of a face, its two cylinders) and
   refuses a face lost or added.
"""

import math
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Any

import pytest

from mesh0_mesher.geometry_kernel import handoff, shapes

#: The old rule: the size within 1e-9 of itself.
RTOL = 1e-9

#: (what, dimension, the kernel's measure, Gmsh's, the model's diagonal), as measured (ADR-267).
ROUND_OFF = [
    (
        "pilot odri_biped_6dof, edge 1253",
        1,
        4.5720267571880414e-10,
        4.572026957028186e-10,
        0.5921945045390187,
    ),
    (
        "pilot odri_biped_6dof, edge 1665",
        1,
        2.761592754474407e-10,
        2.7615914888201587e-10,
        0.5921945045390187,
    ),
    (
        "NIST ctc 02 (AP203), edge 276",
        1,
        8.654416294165832e-08,
        8.65441627777576e-08,
        1.167214167551899,
    ),
    (
        "NIST stc 07 (AP242), face 41",
        2,
        1.8473183427067935e-05,
        1.8473183390780644e-05,
        0.4602076066149087,
    ),
    (
        "pilot so101_assembly, face 2555",
        2,
        0.000656097727342397,
        0.0006560977260268984,
        0.5020540029275603,
    ),
]

#: Differences of another kind, measured on the same files: still refused.
NOT_ROUND_OFF = [
    # a degenerated edge (no length in the kernel) that Gmsh measures along its curve: the file's
    # faces do not close there; 14.7 micrometres and 17 nanometres
    ("pilot so101_wrist_roll_pitch, edge 143", 1, 0.0, 1.473714087904155e-05, 0.41233685559186817),
    ("NIST stc 07 (AP242), edge 176", 1, 0.0, 1.7362071132732703e-08, 0.4602076066149087),
    # the hand-off paired another edge (loose pieces of two kinds in the file)
    ("NIST ctc 04 (AP242), edge 1227", 1, 0.05497787143800001, 0.06, 0.9405491825499027),
]


def _relative(a: float, b: float) -> float:
    return abs(a - b) / max(abs(a), abs(b))


@pytest.mark.parametrize(("what", "dim", "kernel", "gmsh", "diag"), ROUND_OFF, ids=lambda v: v)
def test_the_round_off_measured_on_real_files_passes(
    what: str, dim: int, kernel: float, gmsh: float, diag: float
) -> None:
    assert _relative(kernel, gmsh) > RTOL, f"{what}: refused before"
    assert handoff._within_reach(dim, kernel, gmsh, RTOL * diag), what


@pytest.mark.parametrize(("what", "dim", "kernel", "gmsh", "diag"), NOT_ROUND_OFF, ids=lambda v: v)
def test_a_difference_that_is_not_round_off_is_still_refused(
    what: str, dim: int, kernel: float, gmsh: float, diag: float
) -> None:
    assert not handoff._within_reach(dim, kernel, gmsh, RTOL * diag), what


def test_the_reach_is_the_size_of_a_boundary_moved_by_it() -> None:
    reach = 1e-9
    # a length by the reach, an area of side a by 2 a reach, a volume of side a by 3 a^2 reach
    assert handoff._within_reach(1, 1.0, 1.0 + 0.99e-9, reach)
    assert not handoff._within_reach(1, 1.0, 1.0 + 1.01e-9, reach)
    assert handoff._within_reach(2, 4.0, 4.0 + 3.99e-9, reach)
    assert not handoff._within_reach(2, 4.0, 4.0 + 4.01e-9, reach)
    assert handoff._within_reach(3, 8.0, 8.0 + 11.99e-9, reach)
    assert not handoff._within_reach(3, 8.0, 8.0 + 12.01e-9, reach)
    # never for NaN, whichever side it is on
    for dim in (1, 2, 3):
        assert not handoff._within_reach(dim, math.nan, 1.0, reach)
        assert not handoff._within_reach(dim, 1.0, math.nan, reach)


# A washer, 40 mm across with a hole of 20 mm and 5 mm thick, 370 mm from the origin, in metres as
# the import hands it over: two circles on each flat face share their centre exactly, and so do
# the two cylinders, which is where a size check is all that tells two entities apart.
CENTRE = (0.3, 0.2, 0.1)


def _washer() -> Any:
    from OCP.BRepAlgoAPI import BRepAlgoAPI_Cut
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeCylinder
    from OCP.gp import gp_Ax2, gp_Dir, gp_Pnt

    axis = gp_Ax2(gp_Pnt(*CENTRE), gp_Dir(0.0, 0.0, 1.0))
    outer = BRepPrimAPI_MakeCylinder(axis, 0.020, 0.005).Shape()
    inner = BRepPrimAPI_MakeCylinder(axis, 0.010, 0.005).Shape()
    return BRepAlgoAPI_Cut(outer, inner).Shape()


@contextmanager
def _gmsh() -> Iterator[Any]:
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.model.add("hand-over")
        yield gmsh
    finally:
        gmsh.finalize()


def _diagonal(shape: Any) -> float:
    box = shapes.bbox(shape)
    return math.dist(box[:3], box[3:])


def _kernel_sizes(shape: Any, kind: str) -> list[float]:
    dim = handoff.DIMS[kind]
    return [shapes.mass_properties(s, dim)["mass"] for s in shapes.subshapes(shape, kind)]


def _with_gmsh_sizes(
    monkeypatch: pytest.MonkeyPatch, change: Callable[[int, int, float], float]
) -> None:
    """Gmsh's measure of each entity passed through ``change(dim, tag, size)``."""
    real = handoff._gmsh_measure

    def measured(gmsh: Any, dim: int, tag: int, zero: float) -> tuple[float, list[float]]:
        size, centre = real(gmsh, dim, tag, zero)
        return change(dim, tag, size), centre

    monkeypatch.setattr(handoff, "_gmsh_measure", measured)


def _with_kernel_order(
    monkeypatch: pytest.MonkeyPatch, model: Any, kind: str, order: Callable[[list[Any]], list[Any]]
) -> None:
    """The kernel's entities of ``kind`` in ``model``, in the order ``order`` gives them."""
    real = shapes.subshapes

    def listed(shape: Any, which: str) -> list[Any]:
        found = real(shape, which)
        return order(found) if which == kind and shape is model else found

    monkeypatch.setattr(shapes, "subshapes", listed)


def test_the_washer_hands_over_as_it_is() -> None:
    washer = _washer()
    with _gmsh():
        out = handoff.to_gmsh(washer)
    assert out["counts"] == {"bodies": 1, "faces": 4, "edges": 6, "vertices": 4}
    assert out["max_error"]["size"] <= RTOL and out["max_error"]["centre"] <= RTOL


def test_round_off_as_measured_passes_where_it_was_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    washer = _washer()
    edges, faces = _kernel_sizes(washer, "edge"), _kernel_sizes(washer, "face")
    seam = edges.index(min(edges)) + 1  # a straight seam edge, 5 mm
    hole = faces.index(min(faces, key=lambda a: abs(a - 2 * math.pi * 0.010 * 0.005))) + 1

    def round_off(dim: int, tag: int, size: float) -> float:
        # the relative differences of NIST ctc 02's edge and so101_assembly's face (ROUND_OFF)
        if dim == 1 and tag == seam:
            return size * (1 + 1.9e-9)
        if dim == 2 and tag == hole:
            return size * (1 + 2.0e-9)
        return size

    _with_gmsh_sizes(monkeypatch, round_off)
    with _gmsh():
        out = handoff.to_gmsh(washer)
    assert out["max_error"]["size"] == pytest.approx(2.0e-9, rel=0.01)


@pytest.mark.parametrize("kind", ["edge", "face", "body"])
def test_a_size_change_past_the_reach_is_refused(
    monkeypatch: pytest.MonkeyPatch, kind: str
) -> None:
    washer = _washer()
    dim = handoff.DIMS[kind]
    diagonal = _diagonal(washer)

    def past(d: int, tag: int, size: float) -> float:
        if d != dim or tag != 1:
            return size
        # twice what either rule allows: 2e-9 of itself, or its boundary moved by 2e-9 of the
        # diagonal
        reach = RTOL * diagonal
        moved = (
            reach if d == 1 else 2 * reach * size**0.5 if d == 2 else 3 * reach * size ** (2 / 3)
        )
        return size + 2 * max(RTOL * size, moved)

    _with_gmsh_sizes(monkeypatch, past)
    with (
        _gmsh(),
        pytest.raises(handoff.HandoffError, match=f"{kind} 1 of the kernel is not gmsh {kind} 1"),
    ):
        handoff.to_gmsh(washer)


def _swapped(i: int, j: int) -> Callable[[list[Any]], list[Any]]:
    def order(found: list[Any]) -> list[Any]:
        found = list(found)
        found[i], found[j] = found[j], found[i]
        return found

    return order


def _same_centre_pairs(washer: Any, kind: str) -> list[tuple[int, int]]:
    """Pairs of entities of ``kind`` (0-based) whose centres coincide: what the size alone tells
    apart."""
    dim = handoff.DIMS[kind]
    centres = [shapes.mass_properties(s, dim)["centroid"] for s in shapes.subshapes(washer, kind)]
    return [
        (i, j)
        for i in range(len(centres))
        for j in range(i + 1, len(centres))
        if math.dist(centres[i], centres[j]) <= 1e-12
    ]


@pytest.mark.parametrize("kind", ["face", "edge"])
def test_every_wrong_pairing_of_the_washer_is_refused(
    monkeypatch: pytest.MonkeyPatch, kind: str
) -> None:
    washer = _washer()
    count = shapes.count(washer, kind)
    # The pairs that share a centre exactly are among them: the two cylinders, and the two
    # circles of each flat face.
    assert len(_same_centre_pairs(washer, kind)) == (1 if kind == "face" else 2)
    for i in range(count):
        for j in range(i + 1, count):
            with monkeypatch.context() as m:
                _with_kernel_order(m, washer, kind, _swapped(i, j))
                with _gmsh(), pytest.raises(handoff.HandoffError, match="is not gmsh"):
                    handoff.to_gmsh(washer)


@pytest.mark.parametrize("change", ["lost", "added"])
def test_a_face_lost_or_added_is_refused(monkeypatch: pytest.MonkeyPatch, change: str) -> None:
    washer = _washer()

    def order(found: list[Any]) -> list[Any]:
        return found[1:] if change == "lost" else [*found, found[0]]

    _with_kernel_order(monkeypatch, washer, "face", order)
    with _gmsh(), pytest.raises(handoff.HandoffError, match="faces but gmsh imported"):
        handoff.to_gmsh(washer)


@pytest.mark.parametrize("dim", [1, 2, 3])
def test_a_measure_of_the_other_sign_is_refused(dim: int) -> None:
    # a body one reader holds inside out has a negative volume: the same size the other way round
    # is not the same entity (second reading of M20.37)
    for size in (1e-6, 1.0, 8.0):
        assert not handoff._within_reach(dim, -size, size, 1e-9)
        assert not handoff._within_reach(dim, size, -size, 1e-9)


def test_a_face_a_millionth_of_the_model_across_hands_over() -> None:
    # a block of 1 m with a pin of 1.5 micrometres on it (the generated part small-pin-1m-1e-06):
    # the pin's end is under the "no extent" line of a pole edge (1e-12 of the diagonal squared),
    # and Gmsh measures it as the kernel does (second reading of M20.37)
    from OCP.BRepAlgoAPI import BRepAlgoAPI_Fuse
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox, BRepPrimAPI_MakeCylinder
    from OCP.gp import gp_Ax2, gp_Dir, gp_Pnt

    block = BRepPrimAPI_MakeBox(1.0, 1.0, 1.0).Shape()
    axis = gp_Ax2(gp_Pnt(0.5, 0.5, 1.0), gp_Dir(0.0, 0.0, 1.0))
    pin = BRepPrimAPI_MakeCylinder(axis, 0.75e-6, 1.5e-6).Shape()
    part = BRepAlgoAPI_Fuse(block, pin).Shape()
    diagonal = _diagonal(part)
    ends = [a for a in _kernel_sizes(part, "face") if a < 1e-12 * diagonal**2]
    assert ends, "the pin's end is under the line"
    with _gmsh():
        out = handoff.to_gmsh(part)
    assert out["max_error"]["size"] <= RTOL
