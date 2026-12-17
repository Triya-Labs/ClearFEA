# V-20 Cantilever beam frequencies: reference values

## Model

A steel bar L = 800 mm long along x, b = 16 mm wide along y and h = 8 mm deep along z, from the origin, clamped on its whole end face x = 0 (a fixed support) and free everywhere else, with no load: a modal analysis (M6.1, ADR-070) asks for its five lowest natural frequencies. E = 200,000 MPa, ν = 0.3 and ρ = 7.85 g/cm³ (7850 kg/m³), entered in MPa and g/cm³, and two references given in cycles per minute and the rest in hertz, on purpose (docs/VERIFICATION.md).

## Closed form

An Euler-Bernoulli beam bending across a depth d has the natural frequencies

f_n = (β_n L)² / (2π L²) × √(E I / (ρ A)),  with I / A = d² / 12 for a rectangle,

where β_n L are the roots of the cantilever's frequency equation cos βL cosh βL = −1: 1.875104, 4.694091, 7.854757 (Blevins, *Formulas for Natural Frequency and Mode Shape*, table 8-1; the roots are found again numerically in the harness test). √(E / (12 ρ)) = √(200e9 / (12 × 7850)) = 1457.1 m/s, so

| Mode | Shape | d | β_n L | f (Hz) |
| --- | --- | --- | --- | --- |
| 1 | first bending in z | 8 mm | 1.875104 | 10.192259 |
| 2 | first bending in y | 16 mm | 1.875104 | 20.384518 |
| 3 | second bending in z | 8 mm | 4.694091 | 63.873796 (3832.42776 cpm) |
| 4 | second bending in y | 16 mm | 4.694091 | 127.747591 |
| 5 | third bending in z | 8 mm | 7.854757 | 178.848477 |

A bar twice as wide as it is deep bends in y at twice the frequency it bends in z, so the two families interleave as above. The next modes are the third bending mode in y (357.7 Hz) and the first twisting mode (about 725 Hz with Saint-Venant's torsion constant), well above mode 5; the first stretching mode is at 1577 Hz.

## Tolerances

0.5 percent on the coarse tier and 0.3 percent on the full tier, whose mesh is 3 mm: at 2 mm the solve (PaStiX, the default) needs more than the 4 GB the verification worker has. Euler-Bernoulli leaves out shear deformation and rotary inertia, which lower a frequency by about (β_n r)² (1 + E / (κ G)) / 2 with r the radius of gyration (Rayleigh and Timoshenko's correction): at most 0.16 percent here, for mode 4. The clamped face also stops the sideways Poisson contraction that the beam theory lets the root have, which stiffens the first mode by about 0.1 percent. These are differences between the beam theory and a solid bar, not mesh errors, so they stay on the full tier. Measured with `worker/spikes/modal_check` (SPOOLES) at 4 mm: +0.10, +0.04, +0.06, −0.15 and −0.02 percent; at 2 mm: +0.09, +0.03, +0.04, −0.16 and −0.03 percent. A wrong density or Young's modulus unit, or the wrong support, would be off by a factor, not a fraction of a percent.

## Mode shapes (M6.2)

The Euler-Bernoulli cantilever's mode shape is φ(x) = cosh βx − cos βx − σ (sinh βx − sin βx), σ = (cosh βL + cos βL) / (sinh βL + sin βL) (Blevins, table 8-1). A run keeps each mode's shape scaled to a largest displacement of 1 and signed so that the largest component where it moves most is positive (ADR-071). For these modes the bar moves most at its tip, so the reference is φ(L/2) / φ(L): 0.3395231 for the first bending modes, in z (mode 1) and in y (mode 2), and −0.7136658 for the second bending mode in z (mode 3), whose mid-span moves against its tip. The run's value is the component's mean over the surface vertices of the top (or side) face from x = 396 to 404 mm; φ curves so little over those 8 mm that the mean differs from φ(L/2) by about 1e-5.

The tolerances are the frequencies': 0.5 percent coarse, 0.3 percent full. The clamped root, which also stops the Poisson contraction there, and shear deformation make the solid bar's shape differ from the beam's by a little: `worker/spikes/modal_check` (SPOOLES) at 4 mm measured −0.18, −0.13 and +0.02 percent for modes 1, 2 and 3 at mid-span, and at 2 mm −0.10, −0.05 and +0.01 percent. A shape scaled or signed the wrong way would be off by its whole size, and a shape read from the wrong mode by tens of percent.

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-20 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-20 Cantilever beam frequencies

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 4 mm | 3 mm |
| Nodes | 19229 | 36937 |
| Elements | 9781 | 19577 |
| First bending mode in z, βL = 1.8751; reference 10.192 Hz | 10.203 Hz (+0.10 %) | 10.202 Hz (+0.09 %) |
| First bending mode in y, βL = 1.8751; reference 20.385 Hz | 20.393 Hz (+0.04 %) | 20.391 Hz (+0.03 %) |
| Second bending mode in z, βL = 4.6941; reference 3832.4 cpm | 3834.5 cpm (+0.06 %) | 3834.2 cpm (+0.05 %) |
| Second bending mode in y, βL = 4.6941; reference 127.75 Hz | 127.56 Hz (-0.15 %) | 127.55 Hz (-0.15 %) |
| Third bending mode in z, βL = 7.8548; reference 178.85 Hz | 178.82 Hz (-0.02 %) | 178.8 Hz (-0.03 %) |
| First bending mode in z, shape at mid-span; reference 0.33952 1 | 0.3391 1 (-0.12 %) | 0.33939 1 (-0.04 %) |
| First bending mode in y, shape at mid-span; reference 0.33952 1 | 0.33941 1 (-0.03 %) | 0.33943 1 (-0.03 %) |
| Second bending mode in z, shape at mid-span; reference -0.71367 1 | -0.71367 1 (0.00 %) | -0.71356 1 (-0.01 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+18d4233, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1
