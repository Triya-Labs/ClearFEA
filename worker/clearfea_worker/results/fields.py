# SPDX-License-Identifier: AGPL-3.0-or-later
"""Nodal displacement, stress and strain from the solver output, and the derived von Mises
and principal stresses; nodal temperatures and heat flux of a steady-state thermal run (M5.1,
M5.3), and both of a thermal stress run (M5.4). Since M21.7 (ADR-303) also CalculiX's error
estimate, the mechanical strain of a step with temperatures, and the quantities derived from
them: Tresca stress (stress intensity), maximum shear stress, equivalent strain and thermal
strain.

Physics-critical (ADR-030, ADR-050). CalculiX writes stresses and strains extrapolated from the
integration points to the nodes and averaged over the elements that share a node; von Mises
and the principal stresses are derived from those nodal stresses. The strain is CalculiX's
total strain (``E``: elastic plus thermal), with tensor shear components (half the engineering
shear strain). The heat flux is CalculiX's too (``HFL``: the vector q = -k grad T, W/m², from
the integration points to the nodes and averaged in the same way). Everything is SI: metres,
pascals, m/m, kelvin and W/m².

The error estimate is CalculiX's ``ERR`` (its gradient error estimator, ccx 2.21 manual "Error
estimators", ``errorestimator.f``), which it writes as ``STR(%)``: an estimate of the error of the
stress at a node, in percent, kept here as a fraction. For each element CalculiX takes the
principal stress largest in size (σ1, or σ3 where that is the larger in size) at each
integration point and the largest difference between them over the largest of them in size; a
corner node takes the largest of its elements', and turns it into a stress error by an empirical
relationship of the element type's (a 10-node tetrahedron's is 0.3 times it; a 20-node
hexahedron's is piecewise linear); a mid-side node takes the mean of its two corners'. The manual
says it is not an error estimator in a strict sense: it is large wherever the stress changes
across an element, even evenly, as in bending, where the element follows the change exactly,
and wherever the stress is small or changes sign (near a neutral axis), whatever the mesh. An
element with one integration point (a 4-node tetrahedron) has none to compare, so its estimate
is 0. The mechanical strain is CalculiX's ``ME``, the total strain less the thermal
strain; the thermal strain is the total less the mechanical, so the two add up to the total
exactly as CalculiX wrote them.
"""

import math
from array import array
from dataclasses import dataclass
from pathlib import Path

from ..deck.common import Outputs
from .frd import FrdError, NodalBlock, read_nodal_blocks

DISPLACEMENT = ("D1", "D2", "D3")
#: CalculiX's order: normal stresses, then the shear stresses xy, yz, zx.
STRESS = ("SXX", "SYY", "SZZ", "SXY", "SYZ", "SZX")
#: The same order for the total strain.
STRAIN = ("EXX", "EYY", "EZZ", "EXY", "EYZ", "EZX")
#: The same order for the mechanical strain (M21.7).
MECHANICAL_STRAIN = ("MEXX", "MEYY", "MEZZ", "MEXY", "MEYZ", "MEZX")
#: CalculiX's error estimate, in percent (M21.7).
STRESS_ERROR = ("STR(%)",)
#: The heat flux vector's x, y and z components.
HEAT_FLUX = ("F1", "F2", "F3")


@dataclass(frozen=True)
class ThermalFields:
    """``temperature[n]``: the temperature of node n in kelvin (M5.1), and since M5.3
    ``heat_flux[3 n + i]``: component i of its heat flux in W/m², both as CalculiX wrote them.
    A thermal stress run whose temperatures a formula gave (M21.14, ADR-293) has the
    temperatures of its static step and no heat flux (None)."""

    node_count: int
    temperature: array
    heat_flux: array | None


@dataclass(frozen=True)
class NodalFields:
    """``displacement[3 n + i]`` (m), ``stress[6 n + i]`` (Pa, in STRESS order) and
    ``strain[6 n + i]`` (m/m, in STRAIN order, tensor shear components) of node n, and since
    M3.5 ``safety_factor[n]``, its safety factor against yield (results.safety), when every
    material of the setup has a yield strength. A thermal stress run (M5.4) also has the
    temperatures and heat fluxes its thermal step solved, ``thermal``. Since M21.7
    ``stress_error[n]``, CalculiX's error estimate at node n as a fraction, and, where the
    static step has temperatures, ``mechanical_strain[6 n + i]`` (m/m, in STRAIN order). Since
    M21.9 (ADR-312) the stress, the strains and the error estimate are None where the setup's
    output requests leave them out."""

    node_count: int
    displacement: array
    stress: array | None
    strain: array | None
    safety_factor: array | None = None
    thermal: ThermalFields | None = None
    stress_error: array | None = None
    mechanical_strain: array | None = None


def read_thermal_fields(frd: Path, node_count: int) -> ThermalFields:
    """The temperature and heat flux of every node from the ``.frd`` file of a heat transfer
    step."""
    blocks = read_nodal_blocks(frd, node_count, {"NDTEMP", "FLUX"})
    temperature = _ordered(blocks["NDTEMP"], ("T",))
    heat_flux = _ordered(blocks["FLUX"], HEAT_FLUX)
    if not all(math.isfinite(v) for v in (*temperature, *heat_flux)):
        raise FrdError("The result file holds values that are not finite numbers.")
    return ThermalFields(node_count, temperature, heat_flux)


def read_temperatures(frd: Path, node_count: int) -> ThermalFields:
    """The temperature of every node from the ``.frd`` file of a static step that was given
    them (NT, M21.14): a thermal stress run whose temperatures a formula gave, which has no
    heat flux."""
    blocks = read_nodal_blocks(frd, node_count, {"NDTEMP"})
    temperature = _ordered(blocks["NDTEMP"], ("T",))
    if not all(math.isfinite(v) for v in temperature):
        raise FrdError("The result file holds values that are not finite numbers.")
    return ThermalFields(node_count, temperature, None)


def von_mises(sxx: float, syy: float, szz: float, sxy: float, syz: float, szx: float) -> float:
    """Von Mises equivalent stress of a stress tensor given by its six components."""
    normal = (sxx - syy) ** 2 + (syy - szz) ** 2 + (szz - sxx) ** 2
    return math.sqrt(0.5 * normal + 3.0 * (sxy**2 + syz**2 + szx**2))


def principal_stresses(
    sxx: float, syy: float, szz: float, sxy: float, syz: float, szx: float
) -> tuple[float, float, float]:
    """The principal stresses σ1 ≥ σ2 ≥ σ3: the eigenvalues of the symmetric stress tensor.

    Closed form for a symmetric 3 × 3 matrix (O. K. Smith, "Eigenvalues of a symmetric 3 × 3
    matrix", Communications of the ACM 4(4), 1961): with q the mean normal stress and p the
    size of the deviator, the eigenvalues are q + 2 p cos(φ + 2πk/3), φ = acos(det(B) / 2) / 3,
    B = (σ − q I) / p. Exact for a diagonal tensor; the middle value comes from the trace so
    the three add up to it.
    """
    q = (sxx + syy + szz) / 3.0
    dx, dy, dz = sxx - q, syy - q, szz - q
    shear = sxy * sxy + syz * syz + szx * szx
    p2 = (dx * dx + dy * dy + dz * dz + 2.0 * shear) / 6.0
    if shear == 0.0 or p2 == 0.0:
        a, b, c = sorted((sxx, syy, szz), reverse=True)
        return a, b, c
    p = math.sqrt(p2)
    bx, by, bz, bxy, byz, bzx = dx / p, dy / p, dz / p, sxy / p, syz / p, szx / p
    det = bx * (by * bz - byz * byz) - bxy * (bxy * bz - byz * bzx) + bzx * (bxy * byz - by * bzx)
    phi = math.acos(min(max(det / 2.0, -1.0), 1.0)) / 3.0
    first = q + 2.0 * p * math.cos(phi)
    third = q + 2.0 * p * math.cos(phi + 2.0 * math.pi / 3.0)
    second = 3.0 * q - first - third
    a, b, c = sorted((first, second, third), reverse=True)
    return a, b, c


def _ordered(block: NodalBlock, names: tuple[str, ...]) -> array:
    """The block's values with components in ``names`` order."""
    if set(block.components) != set(names) or len(block.components) != len(names):
        raise FrdError(
            f"{block.name} has components {', '.join(block.components)}, "
            f"expected {', '.join(names)}."
        )
    if block.missing():
        raise FrdError(f"{block.name} has no value for {block.missing()} nodes of the mesh.")
    if block.components == names:
        return block.values
    index = [block.components.index(name) for name in names]
    width = len(names)
    src = block.values
    return array("d", (src[n * width + i] for n in range(len(src) // width) for i in index))


def read_fields(
    frd: Path, node_count: int, *, temperatures: bool = False, asked: Outputs | None = None
) -> NodalFields:
    """Displacement, stress, total strain and the error estimate of every node from the
    ``.frd`` file, and the mechanical strain where the step had ``temperatures`` (M21.7); the
    stress, the strains and the error estimate only where the output requests ``asked`` for
    them (M21.9, ADR-312; all four unless given). CalculiX writes its error estimate beside the
    stress whether it was asked for or not (checked with ccx 2.21), and it is not read unless
    it was."""
    asked = asked or Outputs()
    names = {"DISP"}
    names |= {"STRESS"} if asked.stress else set()
    names |= {"TOSTRAIN"} if asked.strain else set()
    names |= {"ERROR"} if asked.error_estimate else set()
    names |= {"MESTRAIN"} if temperatures and asked.strain else set()
    blocks = read_nodal_blocks(frd, node_count, names)
    percent = _ordered(blocks["ERROR"], STRESS_ERROR) if "ERROR" in names else None
    fields = NodalFields(
        node_count,
        _ordered(blocks["DISP"], DISPLACEMENT),
        _ordered(blocks["STRESS"], STRESS) if asked.stress else None,
        _ordered(blocks["TOSTRAIN"], STRAIN) if asked.strain else None,
        stress_error=None if percent is None else array("d", (v / 100.0 for v in percent)),
        mechanical_strain=(
            _ordered(blocks["MESTRAIN"], MECHANICAL_STRAIN) if "MESTRAIN" in names else None
        ),
    )
    values = (
        *fields.displacement,
        *(fields.stress or ()),
        *(fields.strain or ()),
        *(percent or ()),
        *(fields.mechanical_strain or ()),
    )
    if not all(math.isfinite(v) for v in values):
        raise FrdError("The result file holds values that are not finite numbers.")
    return fields


def displacement_magnitude(fields: NodalFields) -> array:
    d = fields.displacement
    return array(
        "d",
        (
            math.sqrt(d[3 * n] ** 2 + d[3 * n + 1] ** 2 + d[3 * n + 2] ** 2)
            for n in range(fields.node_count)
        ),
    )


def heat_flux_magnitude(fields: ThermalFields) -> array:
    q = fields.heat_flux
    assert q is not None  # read_thermal_fields always reads it
    return array(
        "d",
        (
            math.sqrt(q[3 * n] ** 2 + q[3 * n + 1] ** 2 + q[3 * n + 2] ** 2)
            for n in range(fields.node_count)
        ),
    )


def von_mises_field(fields: NodalFields) -> array:
    s = fields.stress
    assert s is not None, "the output requests asked for no stress"
    return array("d", (von_mises(*s[6 * n : 6 * n + 6]) for n in range(fields.node_count)))


def principal_field(fields: NodalFields) -> array:
    """``out[3 n + i]``: principal stress i + 1 of node n (σ1 ≥ σ2 ≥ σ3), in pascals."""
    s = fields.stress
    assert s is not None, "the output requests asked for no stress"
    return array(
        "d",
        (v for n in range(fields.node_count) for v in principal_stresses(*s[6 * n : 6 * n + 6])),
    )


def tresca(sigma1: float, sigma3: float) -> float:
    """Tresca equivalent stress, the stress intensity: the largest principal stress less the
    smallest (M21.7). Twice the largest shear stress."""
    return sigma1 - sigma3


def tresca_field(principal: array) -> array:
    """``out[n]``: the Tresca stress of node n from its principal stresses (``principal_field``),
    in pascals."""
    return array("d", (principal[3 * n] - principal[3 * n + 2] for n in range(len(principal) // 3)))


def max_shear_field(principal: array) -> array:
    """``out[n]``: the largest shear stress at node n, half its Tresca stress, in pascals."""
    return array(
        "d",
        ((principal[3 * n] - principal[3 * n + 2]) / 2.0 for n in range(len(principal) // 3)),
    )


def equivalent_strain(
    exx: float, eyy: float, ezz: float, exy: float, eyz: float, ezx: float
) -> float:
    """Von Mises equivalent strain of a strain tensor given by its six components (tensor shear
    components, half of γ): sqrt(2/3 e':e'), e' the deviatoric strain (M21.7, ADR-303).

    The effective Poisson's ratio is 0.5, as for plastic strain: the strain's change of volume
    (the thermal strain's, among others) does not count, and for an isotropic elastic material
    it is the von Mises stress over 3 G, 2 (1 + ν) / 3 times the von Mises stress over E.
    """
    mean = (exx + eyy + ezz) / 3.0
    dx, dy, dz = exx - mean, eyy - mean, ezz - mean
    squared = dx * dx + dy * dy + dz * dz + 2.0 * (exy * exy + eyz * eyz + ezx * ezx)
    return math.sqrt(2.0 / 3.0 * squared)


def equivalent_strain_field(strain: array) -> array:
    """``out[n]``: the equivalent strain of node n from a strain field in STRAIN order."""
    return array(
        "d", (equivalent_strain(*strain[6 * n : 6 * n + 6]) for n in range(len(strain) // 6))
    )


def thermal_strain_field(fields: NodalFields) -> array:
    """``out[6 n + i]``: the thermal strain of node n, its total strain less its mechanical
    strain, in STRAIN order (M21.7). Only for a step with temperatures."""
    mechanical = fields.mechanical_strain
    assert mechanical is not None, "only a step with temperatures has a mechanical strain"
    total = fields.strain
    assert total is not None, "a mechanical strain is read only with the total strain"
    return array("d", (total[k] - mechanical[k] for k in range(len(total))))
