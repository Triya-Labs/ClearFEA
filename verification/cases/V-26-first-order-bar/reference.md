# V-26 Bar in tension with first-order elements: reference values

## Model

A quarter of a 20 mm × 20 mm aluminium bar, L = 200 mm long along x: the section 0 ≤ y ≤ 10 mm, 0 ≤ z ≤ 10 mm, with the faces y = 0 and z = 0 on one frictionless support (the bar's symmetry planes) and the start face (x = 0) on another. A force of 1,000 lbf along +x acts on the end face (x = 200 mm), which is the quarter's share of 4,000 lbf on the whole bar. E = 10,000 ksi, ν = 0.33, entered in ksi, lbf, N and mm. The mesh is first-order: four-node tetrahedra (CalculiX C3D4, ADR-045).

## Closed form

The supports hold only what a uniformly stretched bar does anyway, so the stress is uniaxial and uniform (any strength-of-materials text):

- A = 100 mm² = 0.155000 in², so σx = F / A = 4,448.22 N / 100 mm² = 44.4822 MPa (6.4516 ksi), the only stress, and von Mises equals it everywhere
- ε = σ / E = 6.4516 / 10,000 = 6.4516 × 10⁻⁴, so the end moves ε L = 0.129032 mm = 0.00508 in
- uy = −ν ε y and uz = −ν ε z, so −0.33 × 6.4516 × 10⁻⁴ × 10 mm = −2.12903 × 10⁻³ mm on the sides y = 10 mm and z = 10 mm
- the start's reaction is −1,000 lbf along x

## Tolerances

0.1 percent everywhere. A uniform stress and a linear displacement field are what a four-node tetrahedron represents exactly (the patch test), so the only error is the six significant digits CalculiX writes to its result file (ADR-030). The force on the end face is spread over the corner nodes of its triangles, which for constant-strain elements gives exactly the uniform traction. A bending case would not be exact: first-order tetrahedra are too stiff in bending, which is why second order stays the default.

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-26 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-26 Bar in tension with first-order elements

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 5 mm | 2 mm |
| Nodes | 353 | 3408 |
| Elements | 822 | 12839 |
| Uniform axial stress F / A (von Mises); reference 44.482 MPa | 44.482 MPa (0.00 %) | 44.482 MPa (0.00 %) |
| End moves by F L / (E A); reference 0.00508 in | 0.00508 in (0.00 %) | 0.00508 in (0.00 %) |
| Side contracts in y (−ν ε y); reference -0.002129 mm | -0.002129 mm (0.00 %) | -0.002129 mm (0.00 %) |
| Side contracts in z (−ν ε z); reference -0.002129 mm | -0.002129 mm (0.00 %) | -0.002129 mm (0.00 %) |
| The start holds the pull; reference -1000 lbf | -1000 lbf (0.00 %) | -1000 lbf (0.00 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+18d4233, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1
