# V-24 Bar stretched by a prescribed displacement: reference values

## Model

A quarter of a 1 in × 1 in steel bar, L = 4 in long along x: the section 0 ≤ y ≤ 0.5 in, 0 ≤ z ≤ 0.5 in, with the faces y = 0 and z = 0 on one frictionless support (the bar's symmetry planes). The start face (x = 0) has a prescribed displacement x = 0 mm, the end face (x = 4 in) x = 0.0508 mm = 0.002 in exactly, both with y and z free. There is no load: the prescribed displacement alone strains the bar (ADR-034 item 3, narrowed by ADR-039). E = 29,000 ksi, ν = 0.29, yield strength 36 ksi (M3.5), entered in ksi, mm and in.

## Closed form

The supports hold only what a uniformly stretched bar does anyway: no face is kept from contracting sideways, so the stress is uniaxial and uniform (any strength-of-materials text):

- ε = δ / L = 0.002 / 4 = 5 × 10⁻⁴
- σx = E ε = 14.5 ksi, the only stress, so von Mises = 14.5 ksi everywhere
- ux = ε x, so 0.002 in at the end
- uy = −ν ε y and uz = −ν ε z, so −0.29 × 5 × 10⁻⁴ × 0.5 in = −7.25 × 10⁻⁵ in on the sides y = 0.5 in and z = 0.5 in
- the strains are εx = 5 × 10⁻⁴ (500 µε) and εy = εz = −ν ε = −1.45 × 10⁻⁴, with no shear; the largest principal stress σ1 is σx and the other two are zero (M3.1, read as σxx, σ1, εxx and εyy along the side y = 0.5 in)
- with a yield strength Sy = 36 ksi (a case value), the safety factor against yield is Sy / σvm = 36 / 14.5 = 2.4828 everywhere (M3.5, ADR-054, read along the side y = 0.5 in)
- the end's reaction is σ A = 14.5 ksi × 0.25 in² = 3.625 kip along +x, the start's the same along −x, and the symmetry planes carry nothing

## Tolerances

0.1 percent everywhere. A uniform stress and a linear displacement field are reproduced exactly by linear and quadratic tetrahedra alike, so the only error is the six significant digits CalculiX writes to its result file (ADR-030). The reactions also check that a node on the edge between the end and a symmetry plane gives its x force to the end and nothing to the plane (ADR-039).

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-24 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-24 Bar stretched by a prescribed displacement

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 0.25 in | 2 mm |
| Nodes | 831 | 17747 |
| Elements | 362 | 10682 |
| von Mises stress at the end (E ε); reference 14.5 ksi | 14.5 ksi (0.00 %) | 14.5 ksi (0.00 %) |
| von Mises stress along the side; reference 14.5 ksi | 14.5 ksi (0.00 %) | 14.5 ksi (0.00 %) |
| End moved by the prescribed 0.0508 mm; reference 0.002 in | 0.002 in (0.00 %) | 0.002 in (0.00 %) |
| Side contracts in y (−ν ε y); reference -7.25e-05 in | -7.25e-05 in (0.00 %) | -7.25e-05 in (0.00 %) |
| Side contracts in z (−ν ε z); reference -7.25e-05 in | -7.25e-05 in (0.00 %) | -7.25e-05 in (0.00 %) |
| Force needed at the end (σ A); reference 3.625 kip | 3.625 kip (0.00 %) | 3.625 kip (0.00 %) |
| Force at the start; reference -3.625 kip | -3.625 kip (0.00 %) | -3.625 kip (0.00 %) |
| Normal stress σxx along the side (E ε); reference 14.5 ksi | 14.5 ksi (0.00 %) | 14.5 ksi (0.00 %) |
| Largest principal stress along the side is σxx; reference 14.5 ksi | 14.5 ksi (0.00 %) | 14.5 ksi (0.00 %) |
| Axial strain along the side (δ / L); reference 500 µε | 500 µε (0.00 %) | 500 µε (0.00 %) |
| Lateral strain along the side (−ν ε); reference -0.000145 in/in | -0.000145 in/in (0.00 %) | -0.000145 in/in (0.00 %) |
| Safety factor against yield along the side (Sy / σvm); reference 2.4828 1 | 2.4828 1 (0.00 %) | 2.4828 1 (0.00 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+18d4233, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1
