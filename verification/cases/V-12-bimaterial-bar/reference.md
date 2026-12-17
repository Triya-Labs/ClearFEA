# V-12 Bi-material bar in tension: reference values

## Model

A quarter of a 20 mm square bar along x, in millimetres: y and z from 0 to 10 mm, with frictionless supports on the symmetry planes y = 0 and z = 0 and on the start face x = 0. Two bodies end to end, bonded at x = 100 mm: body 1 from x = 0 to L1 = 100 mm of a steel-like material (E1 = 200 GPa, ν1 = 0.3), body 2 from 100 to 160 mm (L2 = 60 mm) of a lighter one (E2 = 70,000 MPa, ν2 = 0.105). A force of 5 kN along +x on the end face x = 160 mm. Body 2 is meshed finer (3 mm against 5 mm, 1.5 mm against 2.5 mm on the full tier), so the bond's two faces have different nodes. The symmetry planes cross the bond, so held nodes of one face are followed by tied nodes of the other and the tie forces they carry must reach the support reactions (ADR-060).

The materials are chosen with the same ν/E (1.5 × 10⁻⁶ per MPa). Then both bodies contract sideways by the same strain, the faces at the bond fit without any constraint between them, and the exact field is uniaxial stress in both bodies, the displacement linear in each. Quadratic tetrahedra and the tie reproduce it exactly, so every value can be checked tightly, including at the bond. With different ν/E the bond would hold the faces together sideways and disturb the stress near it.

## Closed form

With A = 10 mm × 10 mm = 100 mm² for the quarter and F = 5 kN:

- Stress σxx = F / A = 50 MPa in both bodies (von Mises 50 MPa = 7.25189 ksi).
- Axial strain σ / E: 250 µε in body 1, 714.2857 µε in body 2.
- End displacement, the two bodies in series: u = σ (L1 / E1 + L2 / E2) = 50 × (100 / 200,000 + 60 / 70,000) mm = 0.0678571 mm.
- Sideways displacement at y = 10 mm: −ν σ / E × 10 mm = −0.00075 mm in both bodies.
- The start face holds the whole −5 kN.

## Tolerances

0.1 percent throughout: the field is exact, so the tolerance only allows for the six digits of the solver's result file.

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-12 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-12 Bi-material bar in tension

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 5 mm, body-2 3 mm | 2.5 mm, body-2 1.5 mm |
| Nodes | 3709 | 21389 |
| Elements | 1851 | 12527 |
| Normal stress σxx along body 1 (F / A); reference 50 MPa | 49.99 MPa (-0.02 %) | 49.998 MPa (0.00 %) |
| Normal stress σxx along body 2 (F / A); reference 50 MPa | 50.004 MPa (+0.01 %) | 50.005 MPa (+0.01 %) |
| von Mises stress along body 2, top; reference 7.2519 ksi | 7.2525 ksi (+0.01 %) | 7.2527 ksi (+0.01 %) |
| Axial strain in body 1 (σ / E1); reference 250 µε | 249.95 µε (-0.02 %) | 249.99 µε (0.00 %) |
| Axial strain in body 2 (σ / E2); reference 714.29 µε | 714.35 µε (+0.01 %) | 714.35 µε (+0.01 %) |
| End moved by σ (L1 / E1 + L2 / E2); reference 0.067857 mm | 0.067858 mm (0.00 %) | 0.067858 mm (0.00 %) |
| Body 1 side contracts (−ν1 σ / E1 · 10 mm); reference -0.00075 mm | -0.00074999 mm (0.00 %) | -0.00075 mm (0.00 %) |
| Body 2 side contracts alike (−ν2 σ / E2 · 10 mm); reference -0.00075 mm | -0.00074995 mm (-0.01 %) | -0.00074998 mm (0.00 %) |
| Start holds the end load; reference -5 kN | -5 kN (0.00 %) | -5 kN (0.00 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+18d4233, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1
