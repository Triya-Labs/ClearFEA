# V-55 Cantilever with load cases and combinations: reference values

## Model

A square bar along x in millimetres: length L = 200 mm, width and depth h = 20 mm. The end x = 0 is fixed (all three displacements held over the whole face). Two loads act on the free end x = L, each spread over the face by its area: a tip load P = 1 kN down (−y) and a pull N = 4,000 N along the bar (+x). Linear elastic, E = 200 GPa, ν = 0.3.

The setup holds three load cases (M21.4, ADR-317), each solved by CalculiX as a static step of its own in one run, on the same clamp and mesh:

| Load case | Loads |
| --- | --- |
| Bending | the tip load |
| Tension | the pull |
| Both loads | the tip load and the pull |

and three combinations, which ClearFEA works out from the load cases' results after the solve, each the sum of its load cases' results times their factors:

| Combination | Load cases and factors |
| --- | --- |
| Bending + tension | 1 × Bending + 1 × Tension |
| Factored | 1.35 × Bending + 1.5 × Tension |
| Bending reversed | −1 × Bending + 0.5 × Tension |

## Closed form

At mid-length, x = L/2 = 100 mm, five depths from the clamp and from the loaded end:

- The tip load bends the bar with M = P (L − L/2) = 100,000 N·mm. With the section modulus W = h³/6 = 1,333.33 mm³ the stress along the bar is σ_b = M / W = 75 MPa, tension on top and compression underneath.
- The pull stretches it with σ_n = N / h² = 10 MPa everywhere in the section.

The analysis is linear, so each result set's stress along the bar is its factors' sum of the two: on top σ = a σ_b + b σ_n, underneath σ = −a σ_b + b σ_n, where a is the set's factor on the tip load and b on the pull (a load case of a load has factor 1 on it). The clamp's reaction is a P upwards and b N back along the bar.

| Result set | a | b | Stress on top | Stress underneath | Reaction along y | Reaction along x |
| --- | --- | --- | --- | --- | --- | --- |
| Bending | 1 | 0 | 75 MPa | −75 MPa | 1,000 N | 0 |
| Tension | 0 | 1 | 10 MPa | 10 MPa | 0 | −4,000 N |
| Both loads | 1 | 1 | 85 MPa | −65 MPa | 1,000 N | −4,000 N |
| Bending + tension | 1 | 1 | 85 MPa | −65 MPa | 1,000 N | −4,000 N |
| Factored | 1.35 | 1.5 | 116.25 MPa | −86.25 MPa | 1,350 N | −6,000 N |
| Bending reversed | −1 | 0.5 | −70 MPa | 80 MPa | −1,000 N | −2,000 N |

The shear stress is zero on the top and bottom faces, so the von Mises stress equals |σ| there: 80 MPa underneath for Bending reversed. Summing the load cases' von Mises stresses with the combination's factors would give −1 × 75 + 0.5 × 10 = −70 MPa instead, so this check holds the combination to von Mises worked out from its summed stresses.

The combination Bending + tension and the load case Both loads are the same loads, one added up by ClearFEA after the solve and one solved by CalculiX: SPEC 19.5's "load-case combination equal to the direct run of the combined loads".

## Where the results are read

- Stress along the bar: the mean stress σxx over the vertices of the top face and of the bottom face between x = 95 and 105 mm, in the result set the check names. It varies linearly along x there, so the mean is the mid-length value.
- Von Mises stress: the same, of the von Mises stress.
- Reactions: the clamp's total reaction along x or y in the result set the check names. The harness's automatic balance check holds every set's reactions to its loads, each combination's to its load cases' loads times their factors.
- Same results: the combination Bending + tension against the load case Both loads, node by node on the surface (displacement, stress and strain) and in the clamp's reaction, each difference measured against the largest value of its field in the load case.

The tip deflection is not checked (V-02 explains why a solid's clamp makes it stiffer than beam theory).

## Tolerances

- Stress along the bar and von Mises: 1 percent coarse, 0.5 percent full, as V-02 (Saint-Venant: five depths from the clamp and from the loaded end).
- Reactions: 0.1 percent at both tiers, as the automatic balance check.
- Same results: 1e-4 of each field's largest value. Each load case's values are read from CalculiX's result file, which writes five significant digits, so a sum of two carries up to 1e-5 of the largest value, and PaStiX, the solver, does not repeat a solve to the last digit on a larger mesh (8e-6 relative on 73,656 nodes, measured with `worker/spikes/load_case_check`).
