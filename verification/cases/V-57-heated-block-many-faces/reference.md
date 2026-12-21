# V-57 Heated and pressed block with 24 loaded faces: reference values

## Model

A block 20 mm thick along x, 60 mm along y and 40 mm along z. Its face x = 0 is held at T0 = 68 °F = 20 °C. Its other side, x = 20 mm, is divided into 24 square faces of 10 mm, and every one of them takes a heat flux q = 200 kW/m² into the body and a pressure p = 200 bar = 20 MPa. The face x = 0 and the four sides are on frictionless supports, so nothing moves along y or z. Steel with E = 200 GPa, ν = 0.3, α = 12 µm/(m·K) and k = 50 W/(m·K), free of stress at 10 °C. The run is a thermal stress analysis: the temperatures first, then the stresses they and the pressure cause.

The case is here for its 24 faces (M24.26, ADR-385). The solver input names the faces of each load in a comment before the line that sets every node's starting temperature, and CalculiX used to read that comment's list into the line and stop when it held more than 16 entries. A load that reached only some of its faces would show too: the two sums, the heat in and the force on the cold face, count all 24, and the first and the last face are read each on its own.

## Closed form

Nothing depends on y or z, so the block is a wall held sideways (Timoshenko and Goodier, *Theory of Elasticity*, 3rd ed., the chapter on thermal stress; Hooke's law with thermal expansion gives it directly).

- The temperature is linear, T(x) = T0 + q x / k. Over the thickness L = 20 mm it rises by q L / k = 80 K, to 100 °C at the 24 faces.
- With θ(x) = T(x) − 10 °C, θ is 10 K at x = 0 and 90 K at x = L, 50 K on average.
- σx = −p everywhere. From εy = εz = 0, σy = σz = −(ν p + E α θ) / (1 − ν).
- εx = α θ + (σx − 2 ν σy) / E, and the displacement at x = L is its integral over the thickness. As εx is linear in θ, that is L times its value at the average θ.

| Quantity | Value |
| --- | --- |
| Heat in, q A with A = 60 mm × 40 mm | 480 W |
| σy = σz at x = 0, θ = 10 K | −(6 + 24) / 0.7 = −42.857143 MPa |
| σy = σz at x = L, θ = 90 K | −(6 + 216) / 0.7 = −317.142857 MPa |
| σy = σz at the average, θ = 50 K | −(6 + 120) / 0.7 = −180 MPa |
| Displacement along x at x = L | 20 mm × (12·10⁻⁶ × 50 + (−20 + 0.6 × 180) / 200,000) = 0.0208 mm |
| Force of the support on the cold face, p A | 48 kN |

## Tolerances

0.1 percent on every check, on both tiers. The temperature and the stresses are linear and the displacement quadratic in x, which quadratic tetrahedra with straight sides represent exactly, so what is left is round-off and the digits CalculiX writes.

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-57 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-57 Heated and pressed block, 24 loaded faces

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 5 mm | 2.5 mm |
| Nodes | 4052 | 23575 |
| Elements | 2265 | 15070 |
| Heat in through the 24 faces, q A; reference 480 W | 480 W (0.00 %) | 480 W (0.00 %) |
| Heat out through the cold face, − q A; reference -480 W | -480 W (0.00 %) | -480 W (0.00 %) |
| Temperature of the first of the 24 faces, T0 + q L / k; reference 100 °C | 100 °C (0.000 °C) | 100 °C (0.000 °C) |
| Displacement of the first of the 24 faces, x; reference 0.0208 mm | 0.0208 mm (0.00 %) | 0.0208 mm (0.00 %) |
| Stress along x at the first of the 24 faces, − p; reference -20 MPa | -20 MPa (0.00 %) | -20 MPa (0.00 %) |
| Stress along y at the first of the 24 faces; reference -317.14 MPa | -317.14 MPa (0.00 %) | -317.14 MPa (0.00 %) |
| Temperature of the last of the 24 faces, T0 + q L / k; reference 100 °C | 100 °C (0.000 °C) | 100 °C (0.000 °C) |
| Displacement of the last of the 24 faces, x; reference 0.0208 mm | 0.0208 mm (0.00 %) | 0.0208 mm (0.00 %) |
| Stress along x at the last of the 24 faces, − p; reference -20 MPa | -20 MPa (0.00 %) | -20 MPa (0.00 %) |
| Stress along y at the last of the 24 faces; reference -317.14 MPa | -317.14 MPa (0.00 %) | -317.14 MPa (0.00 %) |
| Stress along z at the cold face; reference -42.857 MPa | -42.856 MPa (0.00 %) | -42.857 MPa (0.00 %) |
| Force on the cold face, p A; reference 48 kN | 48 kN (0.00 %) | 48 kN (0.00 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+b6bb97ef, deckFormat 8, calculix 2.21, gmsh 4.15.2, occt 7.8.1


## Sources

- S. P. Timoshenko and J. N. Goodier, *Theory of Elasticity*, 3rd ed., McGraw-Hill, 1970: thermal stress in a plate held at its edges.
