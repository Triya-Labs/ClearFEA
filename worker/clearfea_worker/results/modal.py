# SPDX-License-Identifier: AGPL-3.0-or-later
"""Natural frequencies of a modal run from a CalculiX ``.dat`` file (M6.1, ADR-070), and its
mode shapes from the ``.frd`` file (M6.2, ADR-071). Physics-critical.

A frequency step writes its eigenvalues to the .dat file under a heading, one line per mode
(checked with ccx 2.21):

         E I G E N V A L U E   O U T P U T

     MODE NO    EIGENVALUE                       FREQUENCY
                                         REAL PART            IMAGINARY PART
                               (RAD/TIME)      (CYCLES/TIME     (RAD/TIME)

          1  -0.3967380E-04   0.0000000E+00   0.0000000E+00   0.6298714E-02
          7   0.2484587E+09   0.1576257E+05   0.2508691E+04   0.0000000E+00

The eigenvalue is ω² in rad²/s², printed to seven significant digits. Its frequency is
√λ / 2π. A negative eigenvalue comes only from rounding, for the rigid-body modes of a body
nothing holds, and CalculiX writes its frequency as zero with an imaginary part; it is read as
−√|λ| / 2π so the size of the rounding stays visible. Participation factors and effective
masses follow in the file and are not read yet.

With a frequency range (M21.9, ADR-312) CalculiX still finds the lowest N modes (its Lanczos
shift stays 1 (rad/s)² whatever the bounds, arpack.c) and writes only those inside the range,
numbered as they are among the N: "2" and "3" of the eight lowest for a range from 20 Hz, or no
row at all (checked with ccx 2.21). They are read in order and numbered from 1 again, the
lowest inside the range being mode 1, and the .frd file holds the same modes' shapes. The
number of the last row says whether the range may hold more than the run found: where it is N,
the Nth lowest lies inside the range, so modes above it, which CalculiX did not look for, may
too (read_range_eigenvalues).

The ``.frd`` file holds one ``DISP`` block per mode, mode 1 first, each the eigenvector
CalculiX normalised to unit modal mass (φᵀ M φ = 1, so in 1/√kg). Its size says nothing about
how far the body moves, which a free vibration leaves open, so each shape is kept scaled to a
largest displacement of 1 (a ratio): the shape, not an amount. Its sign is fixed too, since an
eigenvector's is arbitrary: at the node that moves most (the first such node), its largest
component is positive.
"""

import math
import re
from array import array
from dataclasses import dataclass
from pathlib import Path

from .dat import DatError
from .frd import FrdError, iter_nodal_blocks

_HEADING = re.compile(r"^\s*E I G E N V A L U E\s+O U T P U T\s*$")
_ROW = re.compile(r"^\s*(\d+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s*$")
#: The heading of the section after the eigenvalues, spaced out as CalculiX writes headings.
_NEXT = re.compile(r"^\s*[A-Z](?: [A-Z])+(?:\s{2,}[A-Z](?: [A-Z])+)*\s*$")


class NoModesInRange(ValueError):
    """A modal run with a frequency range found no natural frequency inside it (M21.9)."""


#: The components of a mode shape, as CalculiX names them in a DISP block.
_DISPLACEMENT = ("D1", "D2", "D3")


@dataclass(frozen=True)
class ModalFields:
    """What a modal run has at the nodes (M6.2): ``shapes[k][3 n + i]``, component i of node
    n's displacement in mode k + 1, scaled so the largest displacement of the mode is 1 and
    signed as normalized_shape says, as float32."""

    node_count: int
    shapes: list[array]


def frequency(eigenvalue: float) -> float:
    """The frequency (Hz) of an eigenvalue ω² (rad²/s²), negative for a negative one."""
    return math.copysign(math.sqrt(abs(eigenvalue)), eigenvalue) / (2.0 * math.pi)


#: A mode is counted as a rigid-body mode where it, and every mode below it, is under this
#: share of the next mode's frequency (V-22 holds its six to the same share of its first elastic
#: mode). Rounding puts a rigid-body mode some seven orders of magnitude below the first elastic
#: one; two elastic modes in a row are never a thousand times apart.
RIGID_SHARE = 1e-3

#: The modes the supports leave free are at zero but for rounding, which grows with a part's
#: slenderness: a free steel strip 2.5 m long and 3 mm thick solved its six at up to 0.028 Hz
#: below its first bending at 2.49 Hz (1.1 % of it), a 1 m one at up to 0.017 Hz below 15.6 Hz.
#: So the count the supports leave is taken as found where its modes are all under this share
#: of the next one; RIGID_SHARE still holds a mode more than that count, which a soft elastic
#: support's own modes (a hundred or more times below the part's first) must not pass.
EXPECTED_SHARE = 0.1


def rigid_modes_found(frequencies: list[float], expected: int) -> int | None:
    """How many of the modes solved are rigid-body modes (SPEC 2.2.2; M21.8, ADR-310): the
    largest count k such that the k lowest are all under RIGID_SHARE of mode k + 1's frequency,
    0 where there is none, or ``expected`` where that is more and the ``expected`` lowest are
    all under EXPECTED_SHARE of the next. None where no more modes were solved than
    ``expected`` rigid-body modes, with no elastic mode above them to measure them by."""
    if len(frequencies) <= expected:
        return None
    sizes = [abs(f) for f in frequencies]
    found = 0
    lowest_so_far = 0.0
    for k in range(1, len(sizes)):
        lowest_so_far = max(lowest_so_far, sizes[k - 1])
        if lowest_so_far <= RIGID_SHARE * sizes[k]:
            found = k
    if found < expected and max(sizes[:expected]) <= EXPECTED_SHARE * sizes[expected]:
        found = expected
    return found


@dataclass(frozen=True)
class RangeModes:
    """The modes a run with a frequency range kept (M21.9, ADR-312): their eigenvalues
    (rad²/s²), lowest first, and the number among the lowest N that CalculiX found of the last
    of them."""

    eigenvalues: list[float]
    last: int


def read_eigenvalues(path: Path, *, in_range: bool = False) -> list[float]:
    """The eigenvalues (rad²/s²) of the last frequency step in the file, mode 1 first. With
    ``in_range`` (a frequency range, M21.9) the first row may be any mode, the rest following
    it in turn, and NoModesInRange is raised where there is none."""
    return _eigenvalue_rows(path, in_range=in_range).eigenvalues


def read_range_eigenvalues(path: Path) -> RangeModes:
    """The eigenvalues of a run with a frequency range, and the number of the last row
    (M21.9); NoModesInRange where there is no row."""
    return _eigenvalue_rows(path, in_range=True)


def _eigenvalue_rows(path: Path, *, in_range: bool) -> RangeModes:
    lines = path.read_text(encoding="ascii", errors="replace").splitlines()
    found: list[float] | None = None
    last = 0
    k = 0
    while k < len(lines):
        if not _HEADING.match(lines[k]):
            k += 1
            continue
        k += 1
        values: list[float] = []
        # The column headings, then the rows; the first blank line after a row ends them, or
        # the next section's heading where there is no row (a range with no mode inside).
        first: int | None = None
        while k < len(lines) and not (values and not lines[k].strip()):
            if _NEXT.match(lines[k]):
                break
            match = _ROW.match(lines[k])
            if match is not None:
                mode = int(match.group(1))
                if first is None:
                    first = mode if in_range else 1
                if mode != first + len(values):
                    raise DatError(f"line {k + 1}: mode {mode} of the eigenvalues is out of place.")
                try:
                    values.append(float(match.group(2)))
                except ValueError:
                    raise DatError(f"line {k + 1}: an eigenvalue is unreadable.") from None
            k += 1
        found = values
        last = (first or 1) + len(values) - 1
    if found is not None and not found and in_range:
        raise NoModesInRange("No natural frequency the solver found lies inside the range.")
    if not found:
        raise DatError("The .dat file has no eigenvalues.")
    return RangeModes(found, last)


def normalized_shape(values: array, node_count: int) -> array:
    """A mode's displacements (x, y, z per node) scaled so the largest displacement is 1, with
    the largest component of the node that moves most positive (the first such node and
    component on a tie), as float32. A mode where nothing moves stays zero."""
    largest, node = 0.0, 0
    for n in range(node_count):
        size = values[3 * n] ** 2 + values[3 * n + 1] ** 2 + values[3 * n + 2] ** 2
        if size > largest:
            largest, node = size, n
    if largest == 0.0:
        return array("f", values)
    at = values[3 * node : 3 * node + 3]
    component = max(range(3), key=lambda i: abs(at[i]))
    scale = math.copysign(1.0 / math.sqrt(largest), at[component])
    return array("f", (v * scale for v in values))


def read_mode_shapes(path: Path, node_count: int, modes: int) -> list[array]:
    """The shape of each of the ``modes`` modes in the ``.frd`` file, mode 1 first, as
    normalized_shape gives them. Raises FrdError if the file holds another number of modes or
    a mode lacks a node."""
    shapes: list[array] = []
    for block in iter_nodal_blocks(path, node_count, {"DISP"}):
        if block.components != _DISPLACEMENT:
            raise FrdError(
                f"Mode {len(shapes) + 1} has components {', '.join(block.components)}, "
                f"expected {', '.join(_DISPLACEMENT)}."
            )
        if block.missing():
            raise FrdError(f"Mode {len(shapes) + 1} has no value for {block.missing()} nodes.")
        if not all(math.isfinite(v) for v in block.values):
            raise FrdError(f"Mode {len(shapes) + 1} holds values that are not finite numbers.")
        shapes.append(normalized_shape(block.values, node_count))
    if len(shapes) != modes:
        raise FrdError(f"The result file holds {len(shapes)} mode shapes for {modes} frequencies.")
    return shapes
