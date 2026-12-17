# V-21 Fixed-fixed beam frequencies: reference values

## Model

V-20's bar (L = 800 mm along x, b = 16 mm along y, h = 8 mm along z) clamped on both end faces, x = 0 and x = L (two fixed supports), with no load: a modal analysis (M6.1, ADR-070) asks for its three lowest natural frequencies. E = 200 GPa, ν = 0.3 and ρ = 7850 kg/m³; the first reference is given in cycles per minute, on purpose (docs/VERIFICATION.md).

docs/PLAN.md listed V-21 as a simply supported plate until M6.1; docs/VERIFICATION.md's fixed-fixed beam was kept (ADR-070), since a solid plate's simple support has no clean counterpart among the supports (it would hold an edge, not a face).

## Closed form

As in V-20, f_n = (β_n L)² / (2π L²) × √(E d² / (12 ρ)), with the roots of the clamped-clamped beam's frequency equation cos βL cosh βL = 1: 4.730041 and 7.853205 (Blevins, *Formulas for Natural Frequency and Mode Shape*, table 8-1; found again numerically in the harness test).

| Mode | Shape | d | β_n L | f (Hz) |
| --- | --- | --- | --- | --- |
| 1 | first bending in z | 8 mm | 4.730041 | 64.855895 (3891.3537 cpm) |
| 2 | first bending in y | 16 mm | 4.730041 | 129.711789 |
| 3 | second bending in z | 8 mm | 7.853205 | 178.777771 |

The next modes, the third bending mode in z (350.5 Hz) and the second in y (357.6 Hz), lie close together, so the case stops at mode 3, where the order is certain: the first two bending modes in z, as docs/VERIFICATION.md lists, and the first in y between them.

## Tolerances

0.5 percent on the coarse tier and 0.3 percent on the full tier (3 mm, as V-20), for the reasons V-20 gives: shear deformation and rotary inertia lower the frequencies (at most 0.15 percent here, mode 2) and the clamped faces' held Poisson contraction raises them (0.15 percent on mode 1), on both tiers alike. Measured with `worker/spikes/modal_check` (SPOOLES) at 4 mm: +0.15, −0.13 and +0.07 percent; at 2 mm: +0.12, −0.15 and +0.04 percent.

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-21 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-21 Fixed-fixed beam frequencies

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 4 mm | 3 mm |
| Nodes | 19229 | 36937 |
| Elements | 9781 | 19577 |
| First bending mode in z, βL = 4.7300; reference 3891.4 cpm | 3897.3 cpm (+0.15 %) | 3896.5 cpm (+0.13 %) |
| First bending mode in y, βL = 4.7300; reference 129.71 Hz | 129.54 Hz (-0.13 %) | 129.53 Hz (-0.14 %) |
| Second bending mode in z, βL = 7.8532; reference 178.78 Hz | 178.89 Hz (+0.06 %) | 178.86 Hz (+0.04 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+18d4233, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1
