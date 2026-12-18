# SPDX-License-Identifier: AGPL-3.0-or-later
"""The largest stresses at the integration points, from a CalculiX ``.dat`` file (M21.7,
ADR-303). Physics-critical.

The stresses CalculiX writes at the nodes are extrapolated from the integration points and
averaged over the elements that share a node (results.fields), so the largest of them is not a
value the solver computed. SPEC 11.1 shows the largest value at the integration points beside
it. The static step asks for ``*EL PRINT, ELSET=B<tag>`` with ``S`` for each body, for which
CalculiX writes one line per integration point of each element of the set:

     stresses (elem, integ.pnt.,sxx,syy,szz,sxy,sxz,syz) for set B1 and time  0.1000000E+01

             1   1 -1.744882E+08 -1.747210E+08  3.183651E+07  5.486392E+06 -3.650235E+07 ...

The shear stresses come in the order the header names, xy, xz, yz, not the result file's xy,
yz, zx (checked with ccx 2.21: extrapolating an element's printed values to a node no other
element shares gives the nodal ``SZX`` from the fifth column and ``SYZ`` from the sixth). A
10-node tetrahedron has 4 points, a 20-node hexahedron 8 with reduced integration and 27 with
full, a 4-node tetrahedron one.

Only the extremes are kept: the file is read line by line and its numbers a slice at a time, so
a mesh of half a million elements (two million points, about 200 MB of text) is never held
whole. Since M21.15 (ADR-315) the same pass also keeps every point of the few elements round the
largest nodal von Mises stress that the caller names (results.spread).
"""

import re
from collections.abc import Collection, Iterator
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from .dat import DatError

_HEADER = re.compile(
    r"^\s*stresses \(elem, integ\.pnt\.,sxx,syy,szz,sxy,sxz,syz\) for set (\S+) "
    r"and time\s+(\S+)\s*$"
)
#: Lines turned into numbers at a time.
_SLICE = 65536
#: Values on a line: element, point and six stresses.
_WIDTH = 8


@dataclass(frozen=True)
class PointValue:
    """A value at one integration point: ``element`` is the mesh's 0-based element index (the
    deck's element number less one), ``point`` CalculiX's 1-based number of the point in it."""

    value: float
    element: int
    point: int


@dataclass(frozen=True)
class PointExtremes:
    """The largest von Mises stress, the largest Tresca stress, the largest maximum principal
    stress σ1 and the smallest minimum principal stress σ3 over every integration point of the
    sets read, in pascals, and how many points there were."""

    von_mises: PointValue
    tresca: PointValue
    principal1: PointValue
    principal3: PointValue
    points: int
    #: The stresses at the points of each element the reader was asked to keep (M21.15): its
    #: 0-based index to a (points × 6) array in CalculiX's order of the points and the result
    #: file's order of the components, xx, yy, zz, xy, yz, zx; None when none was asked for.
    kept: dict[int, np.ndarray] | None = None


@dataclass
class _Running:
    """The extremes so far of one block: value, element and point of each, and the rows of the
    elements kept."""

    best: dict[str, tuple[float, int, int]]
    points: int = 0
    rows: list[np.ndarray] = field(default_factory=list)


#: Each extreme: the quantity, and whether its largest (True) or smallest value is kept.
_KEPT = {"vonMises": True, "tresca": True, "principal1": True, "principal3": False}


def point_quantities(rows: np.ndarray) -> dict[str, np.ndarray]:
    """Von Mises, Tresca, σ1 and σ3 at each row of ``rows``: (n, 6) stresses in the ``.dat``
    file's order xx, yy, zz, xy, xz, yz, in pascals. Pure."""
    xx, yy, zz, xy, xz, yz = (rows[:, k] for k in range(6))
    mises = np.sqrt(
        0.5 * ((xx - yy) ** 2 + (yy - zz) ** 2 + (zz - xx) ** 2) + 3.0 * (xy**2 + xz**2 + yz**2)
    )
    tensors = np.empty((len(rows), 3, 3))
    tensors[:, 0, 0], tensors[:, 1, 1], tensors[:, 2, 2] = xx, yy, zz
    tensors[:, 0, 1] = tensors[:, 1, 0] = xy
    tensors[:, 0, 2] = tensors[:, 2, 0] = xz
    tensors[:, 1, 2] = tensors[:, 2, 1] = yz
    principal = np.linalg.eigvalsh(tensors)  # ascending: σ3, σ2, σ1
    return {
        "vonMises": mises,
        "tresca": principal[:, 2] - principal[:, 0],
        "principal1": principal[:, 2],
        "principal3": principal[:, 0],
    }


def _take(running: _Running, numbers: np.ndarray) -> None:
    """Folds a slice of rows (element, point, six stresses) into the block's extremes; the
    first point keeps a tie, so the answer does not depend on how the file was sliced."""
    if len(numbers) == 0:
        return
    values = point_quantities(numbers[:, 2:])
    for name, largest in _KEPT.items():
        column = values[name]
        k = int(np.argmax(column) if largest else np.argmin(column))
        value = float(column[k])
        old = running.best.get(name)
        if old is None or (value > old[0] if largest else value < old[0]):
            running.best[name] = (value, int(numbers[k, 0]) - 1, int(numbers[k, 1]))
    running.points += len(numbers)


def _blocks(path: Path, sets: set[str]) -> Iterator[tuple[str, list[tuple[int, str]]]]:
    """Each block of the sets, in file order, as the set's name and its lines (line number,
    text) a slice at a time; a block's end is a slice with no lines."""
    name: str | None = None
    started = False
    lines: list[tuple[int, str]] = []
    with path.open(encoding="ascii", errors="replace") as f:
        for k, line in enumerate(f, start=1):
            if name is None:
                match = _HEADER.match(line)
                if match is not None and match.group(1).upper() in sets:
                    name, started, lines = match.group(1).upper(), False, []
                continue
            if not line.strip():
                if started:
                    if lines:
                        yield name, lines
                    yield name, []
                    name = None
                continue
            started = True
            lines.append((k, line))
            if len(lines) == _SLICE:
                yield name, lines
                lines = []
    if name is not None:
        if lines:
            yield name, lines
        yield name, []


def _readable(line: str) -> bool:
    values = line.split()
    if len(values) != _WIDTH:
        return False
    try:
        return all(np.isfinite(float(v)) for v in values)
    except ValueError:
        return False


def _numbers(lines: list[tuple[int, str]], name: str, element_count: int) -> np.ndarray:
    """A slice of lines as rows of numbers: element, point and six stresses. DatError names
    the first line that is not eight finite numbers or names an element outside the mesh."""
    try:
        numbers = np.array([line.split() for _, line in lines], dtype=float)
    except ValueError:
        numbers = np.empty((0, 0))
    if numbers.ndim != 2 or numbers.shape[1] != _WIDTH or not np.isfinite(numbers).all():
        k = next((k for k, line in lines if not _readable(line)), lines[0][0])
        raise DatError(f"line {k}: a line of the stresses of set {name} is unreadable.")
    elements, points = numbers[:, 0], numbers[:, 1]
    bad = (elements < 1) | (elements > element_count) | (points < 1)
    bad |= (elements != np.round(elements)) | (points != np.round(points))
    if bad.any():
        k = lines[int(np.argmax(bad))][0]
        raise DatError(f"line {k}: an integration point of set {name} is out of place.")
    return numbers


def _kept(blocks: Collection[_Running]) -> dict[int, np.ndarray]:
    """The kept rows as each element's (points × 6) stresses, its points in their order and the
    shear components reordered to the result file's xy, yz, zx. DatError when an element's
    points are not numbered 1 to n once each."""
    parts = [rows for running in blocks for rows in running.rows]
    if not parts:
        return {}
    rows = np.vstack(parts)
    rows = rows[np.lexsort((rows[:, 1], rows[:, 0]))]
    elements = rows[:, 0].astype(np.int64) - 1
    starts = np.flatnonzero(np.r_[True, elements[1:] != elements[:-1]])
    ends = np.r_[starts[1:], len(rows)]
    kept: dict[int, np.ndarray] = {}
    for a, b in zip(starts, ends, strict=True):
        numbers = rows[a:b, 1]
        if not np.array_equal(numbers, np.arange(1, b - a + 1)):
            raise DatError(
                f"The integration points of element {int(elements[a]) + 1} in the .dat file are "
                "not numbered from 1 once each."
            )
        kept[int(elements[a])] = rows[a:b][:, [2, 3, 4, 5, 7, 6]]
    return kept


def read_point_extremes(
    path: Path,
    sets: Collection[str],
    element_count: int,
    keep: np.ndarray | None = None,
) -> PointExtremes:
    """The extremes over every integration point of the last block of stresses of each of
    ``sets`` (the bodies' element sets, B<tag>) in a mesh of ``element_count`` elements, and,
    where ``keep`` (a boolean per element) is given, every point of the elements it marks
    (PointExtremes.kept). Raises DatError when a set has no block or a line is malformed."""
    wanted = {s.upper() for s in sets}
    last: dict[str, _Running] = {}
    current: dict[str, _Running] = {}
    for name, lines in _blocks(path, wanted):
        running = current.setdefault(name, _Running({}))
        if not lines:
            last[name] = current.pop(name)
            continue
        numbers = _numbers(lines, name, element_count)
        _take(running, numbers)
        if keep is not None:
            chosen = keep[numbers[:, 0].astype(np.int64) - 1]
            if chosen.any():
                running.rows.append(numbers[chosen])
    absent = sorted(wanted - {n for n, r in last.items() if r.points})
    if absent:
        raise DatError(
            f"The .dat file has no stresses at the integration points of set {absent[0]}."
        )
    best: dict[str, tuple[float, int, int]] = {}
    for name in sorted(last, key=lambda n: (len(n), n)):  # B1, B2, ..., B10: the bodies' order
        for quantity, largest in _KEPT.items():
            value = last[name].best[quantity]
            old = best.get(quantity)
            if old is None or (value[0] > old[0] if largest else value[0] < old[0]):
                best[quantity] = value
    return PointExtremes(
        *(PointValue(*best[q]) for q in _KEPT),
        points=sum(r.points for r in last.values()),
        kept=None if keep is None else _kept(last.values()),
    )
