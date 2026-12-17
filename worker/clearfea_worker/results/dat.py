# SPDX-License-Identifier: AGPL-3.0-or-later
"""Reaction forces from a CalculiX ``.dat`` file (ADR-030, ADR-039). Physics-critical.

The deck asks for ``*NODE PRINT, NSET=RALL, GLOBAL=YES`` with ``RF`` (every held node; until
M3.2 fixed-only setups printed each support set's total instead), for which CalculiX writes
one line per node after the header:

     forces (fx,fy,fz) for set RALL and time  0.1000000E+01

            1 -5.752237E-14 -4.145566E-14  3.483120E-14

With an elastic support it also asks for ``*NODE PRINT, NSET=S<k>, GLOBAL=YES`` with ``U``,
the displacement of each node of the support's faces, in the same layout under
"displacements (vx,vy,vz) for set S<k> and time ...", from which the support's reaction is
worked out (M2.6).

A steady-state thermal deck (M5.3) asks for ``*NODE PRINT, NSET=TALL`` with ``RFL``, the heat
flow at every node a fixed temperature holds, and ``*NODE PRINT, NSET=XALL`` with ``NT``, the
temperature of every node on a face with convection or radiation, one value per line:

     heat generation for set TALL and time  0.1000000E+01

            1  4.523181E+00

     temperatures for set XALL and time  0.1000000E+01

            5  5.727886E+02

CalculiX's "heat generation" here is the external heat flow into the node (W): everything the
loads apply there plus, at a held node, the heat the fixed temperature supplies (checked with
ccx 2.21: at a free node it equals the heat the loads apply).
"""

import re
from pathlib import Path

_FORCES = re.compile(r"^\s*forces \(fx,fy,fz\) for set (\S+) and time\s+(\S+)\s*$")
_DISPLACEMENTS = re.compile(r"^\s*displacements \(vx,vy,vz\) for set (\S+) and time\s+(\S+)\s*$")
_HEAT_FLOWS = re.compile(r"^\s*heat generation for set (\S+) and time\s+(\S+)\s*$")
_TEMPERATURES = re.compile(r"^\s*temperatures for set (\S+) and time\s+(\S+)\s*$")


class DatError(ValueError):
    """The file lacks a block that was asked for, or holds one malformed."""


def read_node_forces(path: Path, name: str) -> dict[int, tuple[float, float, float]]:
    """The last block of reaction forces of each node of set ``name`` (0-based node -> N)."""
    return _read_node_vectors(path, name, _FORCES, "reaction forces")


def read_node_displacements(path: Path, name: str) -> dict[int, tuple[float, float, float]]:
    """The last block of displacements of each node of set ``name`` (0-based node -> m)."""
    return _read_node_vectors(path, name, _DISPLACEMENTS, "displacements")


def read_node_heat_flows(path: Path, name: str) -> dict[int, float]:
    """The last block of nodal heat flows (RFL) of each node of set ``name`` (0-based node ->
    W into the node)."""
    return _scalars(_read_node_values(path, name, _HEAT_FLOWS, "heat flows", 1))


def read_node_temperatures(path: Path, name: str) -> dict[int, float]:
    """The last block of temperatures of each node of set ``name`` (0-based node -> K)."""
    return _scalars(_read_node_values(path, name, _TEMPERATURES, "temperatures", 1))


def _scalars(block: dict[int, tuple[float, ...]]) -> dict[int, float]:
    return {node: values[0] for node, values in block.items()}


def _read_node_vectors(
    path: Path, name: str, header: re.Pattern[str], what: str
) -> dict[int, tuple[float, float, float]]:
    block = _read_node_values(path, name, header, what, 3)
    return {node: (v[0], v[1], v[2]) for node, v in block.items()}


def _read_node_values(
    path: Path, name: str, header: re.Pattern[str], what: str, width: int
) -> dict[int, tuple[float, ...]]:
    # Read line by line: since M21.7 the file also holds every integration point's stress
    # (results.integration), tens of megabytes on a large mesh, which is never held whole.
    found: dict[int, tuple[float, ...]] | None = None
    block: dict[int, tuple[float, ...]] | None = None
    started = False
    with path.open(encoding="ascii", errors="replace") as f:
        for k, line in enumerate(f, start=1):
            if block is None:
                match = header.match(line)
                if match is not None and match.group(1).upper() == name.upper():
                    block, started = {}, False
                continue
            if not line.strip():
                if started:
                    found, block = block, None
                continue
            started = True
            values = line.split()
            try:
                if len(values) != width + 1:
                    raise ValueError
                node = int(values[0])
                numbers = tuple(float(v) for v in values[1:])
            except ValueError:
                raise DatError(
                    f"line {k}: a line of the {what} of set {name} is unreadable."
                ) from None
            if node < 1 or node - 1 in block:
                raise DatError(f"line {k}: node {node} of set {name} is out of place.")
            block[node - 1] = numbers
    if block is not None:
        found = block
    if found is None:
        raise DatError(f"The .dat file has no {what} for set {name}.")
    return found
