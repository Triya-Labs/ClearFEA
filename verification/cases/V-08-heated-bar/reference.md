# V-08 Bar with ends restrained, uniform temperature rise: reference values

## Model

A straight bar 200 mm along x with a rectangular section b = 20 mm along y by h = 10 mm along z (A = 200 mm²), from the origin. Both ends (x = 0 and x = 200 mm) are frictionless supports, so neither end can move along x, and the faces y = 0 and z = 0 are frictionless supports as symmetry planes, which stop the bar moving sideways as a whole while leaving it free to grow across its section. The whole bar warms by ΔT = 90 °F = 50 K (a difference: no offset). Linear elastic, E = 29,000 ksi = 1.9994796150 × 10¹¹ Pa (1 psi = 6,894.757293168 Pa), ν = 0.3, α = 6.5 µin/(in·°F) = 1.17 × 10⁻⁵ 1/K (1 °F of difference = 5/9 K exactly). The setup uses mm, ksi, µin/(in·°F) and °F, and the checks MPa, kN and mm, on purpose (docs/VERIFICATION.md).

## Closed form

The free thermal strain is ε_th = α ΔT = 1.17 × 10⁻⁵ × 50 = 5.85 × 10⁻⁴ in every direction. The ends hold the length, so the axial strain is zero and the axial stress is

σx = −E α ΔT = −1.9994796150 × 10¹¹ × 5.85 × 10⁻⁴ Pa = −116.969557 MPa (compression),

with σy = σz = 0, because the sides are free and the symmetry planes hold only the normal displacement. The state is uniform, so von Mises is |σx| = 116.969557 MPa everywhere. This is the textbook result for a uniformly heated bar between rigid walls, derived here in full so nothing depends on a source's numbers.

- Each end pushes back on the bar with |σx| A = 116.969557 MPa × 200 mm² = 23.3939115 kN: the start face towards +x and the end face towards −x. They balance each other; the symmetry planes carry nothing.
- Across the section, εy = εz = α ΔT − ν σx / E = (1 + ν) α ΔT = 7.605 × 10⁻⁴, so the side y = 20 mm moves by 0.01521 mm along +y and the top z = 10 mm by 0.007605 mm along +z.

- The strain the result view shows is the total strain, elastic plus thermal (ADR-050): εy = εz = (1 + ν) α ΔT = 7.605 × 10⁻⁴ (760.5 µε, 0.07605 %), and εx = 0 along the held length. The principal stresses are 0, 0 and σx, so the smallest, σ3, is −116.969557 MPa.

- Tresca, maximum shear and equivalent strain (M21.7): with σ1 = σ2 = 0 and σ3 = σx, the Tresca stress σ1 − σ3 is 116.969557 MPa and the maximum shear stress half of it, 58.4847785 MPa. The equivalent strain √(⅔ e′:e′) of the total strain (0, (1 + ν) α ΔT, (1 + ν) α ΔT), e′ its deviatoric part, is ⅔ (1 + ν) α ΔT = 5.07 × 10⁻⁴ (507 µε); a thermal strain alike in every direction changes only the mean, so the mechanical strain gives the same, and so does σvM / 3G.
- Thermal and mechanical strain (M21.7, ADR-303): the static step has a temperature change, so CalculiX writes the mechanical strain beside the total, and the thermal strain is the total less the mechanical: α ΔT = 5.85 × 10⁻⁴ (585 µε) in every normal component. The mechanical strain is −α ΔT = −585 µε along the held length and −ν σx / E = ν α ΔT = 175.5 µε across the section, which the stress comes from.

## Where the results are read

- Stress: the mean von Mises stress over the side face y = 20 mm.
- Reactions: each end support's total reaction along x.
- Growth: the mean y displacement over the side face and the mean z displacement over the top face.
- Tresca, maximum shear, equivalent strain, εth,x and the mechanical εx and εy over the side face, and εth,z over the top face (M21.7).
- Components (M3.1): the mean σxx, σ3 and εy over the side face and εz over the top face. εx = 0 and σ1 = σ2 = 0 are not checked, since a relative tolerance needs a reference other than zero; the sign of σxx and the size of εy, which together tell total strain from elastic strain (the elastic part alone would be −ν σx / E = ν α ΔT = 1.755 × 10⁻⁴), are.

## Tolerances

0.1 percent for every check at both tiers, as the automatic balance check. The exact solution is a uniform stress and a displacement linear in position, which linear and quadratic tetrahedra represent exactly; what remains is rounding and the solver. A larger error would mean the expansion coefficient, the temperature change or their units are wrong. The sign of the axial stress, which von Mises does not show, is checked through the reactions.

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-08 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-08 Bar with ends restrained, uniform temperature rise

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 10 mm | 2.5 mm |
| Nodes | 945 | 23121 |
| Elements | 420 | 13496 |
| Uniform axial stress E alpha dT (von Mises); reference 116.97 MPa | 116.97 MPa (0.00 %) | 116.97 MPa (0.00 %) |
| Start pushes the bar towards +x with E alpha dT A; reference 23.394 kN | 23.394 kN (0.00 %) | 23.394 kN (0.00 %) |
| End pushes the bar towards -x with E alpha dT A; reference -23.394 kN | -23.394 kN (0.00 %) | -23.394 kN (0.00 %) |
| Side grows by (1 + nu) alpha dT b; reference 0.01521 mm | 0.01521 mm (0.00 %) | 0.01521 mm (0.00 %) |
| Top grows by (1 + nu) alpha dT h; reference 0.007605 mm | 0.007605 mm (0.00 %) | 0.007605 mm (0.00 %) |
| Axial stress σxx is compression −E alpha dT; reference -116.97 MPa | -116.97 MPa (0.00 %) | -116.97 MPa (0.00 %) |
| Smallest principal stress is the axial compression; reference -116.97 MPa | -116.97 MPa (0.00 %) | -116.97 MPa (0.00 %) |
| Total strain across the width (1 + nu) alpha dT; reference 0.07605 % | 0.076049 % (0.00 %) | 0.076049 % (0.00 %) |
| Total strain through the thickness (1 + nu) alpha dT; reference 760.5 µε | 760.49 µε (0.00 %) | 760.49 µε (0.00 %) |
| Tresca stress is E alpha dT; reference 116.97 MPa | 116.97 MPa (0.00 %) | 116.97 MPa (0.00 %) |
| Maximum shear stress is E alpha dT / 2; reference 58.485 MPa | 58.484 MPa (0.00 %) | 58.484 MPa (0.00 %) |
| Equivalent strain is 2/3 (1 + nu) alpha dT; reference 507 µε | 506.99 µε (0.00 %) | 506.99 µε (0.00 %) |
| Thermal strain along the bar is alpha dT; reference 585 µε | 584.99 µε (0.00 %) | 584.99 µε (0.00 %) |
| Thermal strain through the thickness is alpha dT; reference 585 µε | 584.99 µε (0.00 %) | 584.99 µε (0.00 %) |
| Mechanical strain along the bar is −alpha dT; reference -585 µε | -584.99 µε (0.00 %) | -584.99 µε (0.00 %) |
| Mechanical strain across the width is nu alpha dT; reference 175.5 µε | 175.5 µε (0.00 %) | 175.5 µε (0.00 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+8b4d692-dirty, deckFormat 6, calculix 2.21, gmsh 4.15.2, occt 7.8.1
