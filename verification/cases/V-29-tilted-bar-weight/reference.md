# V-29 Tilted bar, prescribed displacement and self-weight in a local coordinate system: reference values

## Model

V-28's tilted quarter bar (`geometry.py`; its axes e1, e2 and e3 are in V-28's reference.md), of steel with E = 200 GPa, ν = 0.3 and ρ = 7.85 g/cm³ (case values). The spec's coordinate system "Bar axes" (M16.1, ADR-138) is entered differently from V-28's on purpose: its x direction is 10 e1, not of unit length, and its direction in the x-y plane is e3, so its own y axis is e3 and its z axis e1 × e3 = −e2. Only its x axis matters here. The faces local y = 0 and z = 0 are on one frictionless support. The start face has a prescribed displacement x = 0 in in the bar's axes and the end face x = 0.1 mm, both with y and z free. A gravity load of (1000 g, 0 g, 0 m/s²) in the bar's axes pulls every particle towards the end, along e1.

The case checks a prescribed displacement other than zero and a gravity load given in a local coordinate system.

## Closed form

Along the bar, with b = ρ a = 7850 kg/m³ × 9806.65 m/s² = 76.982 MN/m³ the body force along e1, equilibrium dσ/dx + b = 0 and the end displacement ∫ σ / E dx = δ give (any strength-of-materials text):

- σ(x) = E δ / L + b (L / 2 − x), so σ(0) = 100 + 7.6982 = 107.698 MPa at the start and σ(L) = 92.3018 MPa at the end
- the start's reaction is −σ(0) A e1 = −10,769.8 N e1 = (−9326.94, −4880.39, −2275.76) N, the end's σ(L) A e1 = 9230.18 N e1 = (7993.57, 4182.69, 1950.42) N; they add up to −b A L e1, the bar's weight of 1539.64 N, which the automatic balance check also confirms
- the end's corner on the bar's axis (local y = z = 0) moves the prescribed 0.1 mm along e1: (0.0866025, 0.0453154, 0.0211309) mm

The sideways contraction varies along the bar (−ν σ(x) / E), so plane sections warp by ν ε′ (y² + z²) / 2 in the exact solution, about 6 nm here; the prescribed displacements hold the end faces flat, which changes the reactions by far less than the tolerance. The corner on the axis has no warping and no sideways motion.

## Tolerances

0.1 percent everywhere. The stress varies linearly along the bar, which quadratic tetrahedra reproduce exactly; the reactions are sums over the end faces' nodes, which the run's own balance check also confirms.

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-29 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-29 Tilted bar, prescribed displacement and self-weight in a local coordinate system

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 5 mm | 2 mm |
| Nodes | 1874 | 22107 |
| Elements | 823 | 12810 |
| Start reaction, global x (−σ(0) A e1x); reference -9326.9 N | -9326.9 N (0.00 %) | -9326.9 N (0.00 %) |
| Start reaction, global y (−σ(0) A e1y); reference -4880.4 N | -4880.4 N (0.00 %) | -4880.4 N (0.00 %) |
| Start reaction, global z (−σ(0) A e1z); reference -2275.8 N | -2275.8 N (0.00 %) | -2275.8 N (0.00 %) |
| End reaction, global x (σ(L) A e1x); reference 7993.6 N | 7993.6 N (0.00 %) | 7993.6 N (0.00 %) |
| End reaction, global y (σ(L) A e1y); reference 4182.7 N | 4182.7 N (0.00 %) | 4182.7 N (0.00 %) |
| End reaction, global z (σ(L) A e1z); reference 1950.4 N | 1950.4 N (0.00 %) | 1950.4 N (0.00 %) |
| End corner moved 0.1 mm along the bar, global x; reference 0.086602 mm | 0.086603 mm (0.00 %) | 0.086603 mm (0.00 %) |
| End corner moved 0.1 mm along the bar, global y; reference 0.045315 mm | 0.045315 mm (0.00 %) | 0.045315 mm (0.00 %) |
| End corner moved 0.1 mm along the bar, global z; reference 0.021131 mm | 0.021131 mm (0.00 %) | 0.021131 mm (0.00 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+18d4233, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1
