# V-58 Round cantilever, bending, twisting and stretching frequencies: reference values

## Model

A round steel bar L = 500 mm long along x and d = 20 mm in diameter, clamped on its whole end face x = 0 (a fixed support) and free everywhere else, with no load: a modal analysis asks for its ten lowest natural frequencies. E = 200 GPa, ν = 0.3 and ρ = 7.85 g/cm³ (7850 kg/m³). The references are given in hertz, kilohertz and cycles per minute on purpose (docs/VERIFICATION.md).

V-20 and V-35 have a long flat bar's bending modes. This bar is short and round, so that three kinds of motion come in among each other in its first ten modes:

| Modes | Motion | Theory |
| --- | --- | --- |
| 1 and 2, 3 and 4, 5 and 6, 8 and 9 | bending, first to fourth | a beam with shear deformation and rotary inertia |
| 7 | twisting about the bar's axis, first | Saint-Venant's torsion, exact for a round bar |
| 10 | stretching along the bar, first | a rod's stretching waves |

A round bar bends alike in every direction, so each bending mode comes as a pair at one frequency, in two planes at right angles whose direction is arbitrary. One of each pair is checked. A pair with a member missing, or a mode that does not belong, would move every later mode off its number.

## Closed form

**Twisting.** A round section turns without warping, so the twist travels along the bar at the shear wave speed √(G / ρ), with G = E / (2 (1 + ν)) = 76.923 GPa. With one end clamped and one free the bar holds a quarter of a wave:

f = √(G / ρ) / (4 L) = 3130.354 m/s / 2 m = 1565.1772 Hz (1.5651772 kHz)

**Stretching.** The same with the rod's wave speed √(E / ρ):

f = √(E / ρ) / (4 L) = 5047.545 m/s / 2 m = 2523.7723 Hz (2.5237723 kHz)

and the movement along the bar at x is sin(π x / 2L) of the free end's, sin(π / 4) = 0.70710678 at mid-length.

**Bending.** A bar this short is outside the thin beam theory of V-20, whose fourth mode here would be 1942.51 Hz, 2.7 percent high. Timoshenko's beam theory adds shear deformation and rotary inertia. For a clamped and free beam its frequency equation (Huang, 1961) is, with I = π d⁴ / 64, A = π d² / 4, r² = I / (A L²), s² = E I / (κ A G L²) and b² = ρ A L⁴ ω² / (E I),

2 + (b² (r² − s²)² + 2) cosh bα cos bβ − b (r² + s²) / √(1 − b² r² s²) sinh bα sin bβ = 0

where α² and β² are ∓(r² + s²) / 2 + √((r² − s²)² / 4 + 1 / b²). The shear coefficient of a round section is Hutchinson's (2001), chosen for the reason given below: κ = 6 (1 + ν)² / (7 + 12 ν + 4 ν²) = 0.925182. The roots are

| Mode | Shape | f (Hz) |
| --- | --- | --- |
| 1 | first bending | 56.441292 |
| 3 | second bending | 351.859535 (21111.572 cpm) |
| 5 | third bending | 977.043806 |
| 8 | fourth bending | 1892.035209 |

The harness test finds the four roots again, with the twisting and stretching frequencies, in `make test`.

**How much the shear coefficient matters here.** Cowper's older value for a round section, 6 (1 + ν) / (7 + 6 ν) = 0.886364, gives frequencies lower by 0.003, 0.020, 0.046 and 0.083 percent. The exact three-dimensional solution for bending waves in an endless round bar (Pochhammer and Chree's), worked out for waves as long as these modes have, tells the two apart: the beam theory follows it to within 0.0006 percent with Hutchinson's value and to within 0.07 percent with Cowper's.

## Tolerances

0.5 percent on the coarse tier and 0.3 percent on the full tier, V-20's, on the frequencies and on the shape.

Of that, 0.1 to 0.2 percent is not the mesh's. A fixed support holds the whole end face, so it also stops the end getting thinner or thicker as the bar bends and stretches (the Poisson contraction), which every one of the theories above lets it do. That stiffens the solid bar a little at its root: the bending modes settle 0.14 to 0.17 percent above the theory and the stretching mode 0.11 percent. The same clamp moves the stretching mode's shape at mid-length 0.08 percent below sin(π / 4), which is most of what that row shows (0.06 to 0.12 percent). Twisting contracts nothing, and settles on its reference. To see that this is the support and nothing else, the bar was run once more through the platform at 4 mm with its root held along the bar only: its stretching mode came out at 2523.714 Hz (−0.002 percent), and its first four bending modes, which are then another set, within 0.004 percent of the same beam theory.

A wrong unit of density or of Young's modulus, or the wrong support, would be off by a factor, and leaving out shear deformation and rotary inertia by up to 2.7 percent.

## Convergence

Quadratic tetrahedra (C3D10), the platform's deck generator and CalculiX's SPOOLES eigenvalue solver. Mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-58 --write` (`docs/VERIFICATION.md`, "Convergence tables"). At 10 mm, half the diameter, the platform refuses the mesh: its elements would hold 1.41 percent less than the bar.

#### V-58 Round cantilever, bending, twisting and stretching frequencies

|  | Mesh 1 | Mesh 2 | Mesh 3 |
| --- | --- | --- | --- |
| Sizes | 6 mm | 4 mm | 3 mm |
| Nodes | 7568 | 21305 | 46782 |
| Elements | 3895 | 12250 | 28888 |
| Mode 1, first bending; reference 56.441 Hz | 56.563 Hz (+0.22 %) | 56.543 Hz (+0.18 %) | 56.539 Hz (+0.17 %) |
| Mode 3, second bending; reference 21112 cpm | 21151 cpm (+0.19 %) | 21147 cpm (+0.17 %) | 21145 cpm (+0.16 %) |
| Mode 5, third bending; reference 977.04 Hz | 978.6 Hz (+0.16 %) | 978.59 Hz (+0.16 %) | 978.5 Hz (+0.15 %) |
| Mode 7, first twisting; reference 1.5652 kHz | 1.566 kHz (+0.06 %) | 1.5653 kHz (+0.01 %) | 1.5652 kHz (0.00 %) |
| Mode 8, fourth bending; reference 1892 Hz | 1895.1 Hz (+0.16 %) | 1894.8 Hz (+0.15 %) | 1894.6 Hz (+0.14 %) |
| Mode 10, first stretching; reference 2.5238 kHz | 2.527 kHz (+0.13 %) | 2.5266 kHz (+0.11 %) | 2.5265 kHz (+0.11 %) |
| Mode 10, first stretching, shape at mid-length; reference 0.70711 1 | 0.70628 1 (-0.12 %) | 0.70624 1 (-0.12 %) | 0.70667 1 (-0.06 %) |
| Other rows of the case | pass | pass | pass |

Versions: clearfea 0.0.0+8baea15e, deckFormat 8, calculix 2.21, gmsh 4.15.2, occt 7.8.1

## Sources

- T. C. Huang, "The effect of rotatory inertia and of shear deformation on the frequency and normal mode equations of uniform beams with simple end conditions", *Journal of Applied Mechanics* 28 (1961), 579 to 584, https://doi.org/10.1115/1.3641787: the frequency equation.
- J. R. Hutchinson, "Shear coefficients for Timoshenko beam theory", *Journal of Applied Mechanics* 68 (2001), 87 to 92: the shear coefficient used.
- G. R. Cowper, "The shear coefficient in Timoshenko's beam theory", *Journal of Applied Mechanics* 33 (1966), 335 to 340: the older one.
- R. D. Blevins, *Formulas for Natural Frequency and Mode Shape*, for the twisting and stretching of uniform bars.
