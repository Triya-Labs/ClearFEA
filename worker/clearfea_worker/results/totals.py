# SPDX-License-Identifier: AGPL-3.0-or-later
"""Each body's volume, mass and centre of gravity from a CalculiX ``.dat`` file (SPEC 11.3;
M21.11, ADR-307). Physics-critical.

The last step of every deck asks for ``*EL PRINT, ELSET=B<tag>, TOTALS=ONLY`` with ``EVOL`` for
each body, and ``EVOL, EMAS`` for a body whose material has a density (deck.generator,
body_totals), for which CalculiX prints the set's totals and nothing per element, each block a
header, an empty line and one line of numbers (checked with ccx 2.21):

     total volume for set B1 and time  0.1000000E+01

            1.666667E-07

     total mass for set B1 and time  0.1000000E+01

            1.308333E-03

     total mass moment of inertia (xx,yy,zz,xy,xz,yz) for set B1 and time  0.1000000E+01
     ...
     center of gravity for set B1 and time  0.1000000E+01

            2.500000E-03  2.500000E-03  2.500000E-03

CalculiX integrates the volume and the mass over each element with its own integration rule on
the undeformed mesh, the mass with the material's density, so they are the solver's own figures
for the model it solved, printed to seven significant figures. A frequency step prints them
again after each mode's header, the same each time; the last block of each is read. Without a
density CalculiX prints a mass of 0 and a centre of NaN, so EMAS is asked for only where the
material has one, and a block that is not a finite number is refused. The moments of inertia
are not kept.
"""

import math
from dataclasses import dataclass
from pathlib import Path

from .dat import DatError

#: Each block read: the start of its header, and how many numbers its line holds.
_BLOCKS = {"total volume": 1, "total mass": 1, "center of gravity": 3}


@dataclass(frozen=True)
class BodyTotals:
    """One body's volume in m³, and its mass in kg and centre of gravity in m when its material
    has a density (None otherwise)."""

    body: int
    volume: float
    mass: float | None
    centre: tuple[float, float, float] | None


def _header(line: str) -> tuple[str, str] | None:
    """(block, set name) of a header line of one of _BLOCKS, else None."""
    text = line.strip()
    for block in _BLOCKS:
        if not text.startswith(block + " "):
            continue
        # "total mass for set B1 and time ..." but not "total mass moment of inertia ...".
        words = text[len(block) :].split()
        if len(words) >= 3 and words[0] == "for" and words[1] == "set":
            return block, words[2].upper()
    return None


def read_body_totals(path: Path, densities: dict[int, bool]) -> list[BodyTotals]:
    """The totals of every body of ``densities`` (body tag -> whether its material has a
    density, so that its mass and centre were asked for), by ascending tag. Raises DatError
    when a block that was asked for is missing or unreadable, or holds a volume or mass that is
    not above zero."""
    found: dict[tuple[str, str], tuple[float, ...]] = {}
    pending: tuple[str, str, int] | None = None
    with path.open(encoding="ascii", errors="replace") as f:
        for k, line in enumerate(f, start=1):
            if pending is None:
                # Lines of numbers start with a digit or a sign; only a header is looked at.
                head = line.lstrip()[:1]
                if head.isalpha():
                    match = _header(line)
                    if match is not None:
                        pending = (*match, k)
                continue
            if not line.strip():
                continue
            block, name, at = pending
            pending = None
            values = line.split()
            try:
                numbers = tuple(float(v) for v in values)
            except ValueError:
                raise DatError(f"line {k}: the {block} of set {name} is unreadable.") from None
            if len(numbers) != _BLOCKS[block] or not all(math.isfinite(v) for v in numbers):
                raise DatError(
                    f"line {k}: the {block} of set {name} after line {at} is unreadable."
                )
            found[(block, name)] = numbers
    out = []
    for tag in sorted(densities):
        name = f"B{tag}"
        volume = found.get(("total volume", name))
        if volume is None:
            raise DatError(f"The .dat file has no total volume for set {name}.")
        if not volume[0] > 0.0:
            raise DatError(f"The solver gave set {name} a volume of {volume[0]}, not above zero.")
        mass: float | None = None
        centre: tuple[float, float, float] | None = None
        if densities[tag]:
            weighed = found.get(("total mass", name))
            middle = found.get(("center of gravity", name))
            if weighed is None or middle is None:
                raise DatError(
                    f"The .dat file has no total mass or centre of gravity for set {name}."
                )
            if not weighed[0] > 0.0:
                raise DatError(
                    f"The solver gave set {name} a mass of {weighed[0]}, not above zero."
                )
            mass = weighed[0]
            centre = (middle[0], middle[1], middle[2])
        out.append(BodyTotals(tag, volume[0], mass, centre))
    return out
