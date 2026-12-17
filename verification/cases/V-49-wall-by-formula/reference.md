# V-49 Tank wall, pressure by formula: reference values

## Model

V-05's strip of tank wall, its support, material and mesh sizes, with the water's pressure entered as a pressure by formula (M21.3, ADR-296) in place of a hydrostatic pressure. SPEC 19.5 asks that a pressure by formula reproduce the hydrostatic case; the checks and their references are V-05's, unchanged.

The formula is entered in kilopascals with x, y and z in centimetres, while the STEP file declares millimetres, so that both conversions count:

    p = max(0, 0.0980665 * (40 - z))   kPa, z in cm

which is ρ g (H − z) with ρ = 1000 kg/m³, g = 9.80665 m/s² and H = 40 cm, and zero above the free surface. The formula is evaluated at the undeformed nodes in the global axes (SPEC 9.1) and pushes into the face, as a pressure does.

## Closed form

V-05's reference.md: a cantilever of length L = 500 mm, clamped at z = 0, under the triangular line load ρ g b (H − z) below H = 400 mm, with ν = 0.

- Base reaction: −ρ g b H² / 2 = −78.4532 N along y.
- Bending stress on the dry face: 661.949 kPa at z = 100 mm, 196.133 kPa at z = 200 mm.
- Top deflection: 0.0943232 mm along +y.

## Where the results are read

As in V-05. The free surface at z = 400 mm crosses element faces, where max(0, ...) has a kink. The deck splits each element face whose corners and side midpoints (and centre, on a quadrilateral face) are not all of one sign (all positive, all zero or all negative) into four, down to six times, and integrates each piece with the element's own rule (ADR-296), as the hydrostatic pressure does with the face's wet part (ADR-042). The harness integrates the formula on its own over each surface triangle, cutting a part in four where the pressure is not the quadratic through its corners and side midpoints, down to 1/512 of the triangle's side.

## Tolerances

V-05's, unchanged: the base reaction to 0.1 percent at both tiers, as the automatic balance check; the bending stress and top deflection to 1 percent coarse, 0.5 percent full. A pressure by formula that agrees with the hydrostatic pressure gives the same nodal loads to round-off (worker/tests/test_pressure_formula.py holds them equal to 1e-12 on linear, quadratic and hexahedral faces), so the measured differences are V-05's.
