# V-31 Bar in tension, two bonded halves: reference values

## Model

A quarter of a 40 mm × 40 mm steel bar, L = 100 mm long along x: the section 0 ≤ y ≤ 20 mm, 0 ≤ z ≤ 20 mm, cut across at x = 50 mm into two bodies. The STEP file is an assembly of the two halves; they touch over the 20 mm × 20 mm face at x = 50 mm and are not fused, so the import finds one bond there (ADR-059), which the setup leaves detected and the deck ties (ADR-060). One frictionless support holds the start face (x = 0) and the faces y = 0 and z = 0 of both halves, the bar's symmetry planes. A force of 20 kN along +x acts on the end face (x = 100 mm). Steel, E = 200,000 MPa, ν = 0.3, entered in MPa, kN and mm. The second half has a local mesh size smaller than the global size (3.5 mm against 5 mm, 1.75 mm against 2.5 mm on the full tier), so the two faces of the bond have different nodes and only the tie carries the load across.

This is SPEC 19.5's "bar in uniform tension, half swept hex and half tet10, joined by a bond" (M20.6a, ADR-219). Until M20.8a both halves were meshed with 10-node tetrahedra and the case checked the bond between two tetrahedral meshes that do not match; since M20.8a (the method per body) the first half is set to a swept mesh and the same checks hold for a hexahedral body bonded to a tetrahedral one: the harness checks that the first half got hexahedra. The deck generator's side of that bond, the 8-node quadrilateral faces of 20-node hexahedra, is checked with CalculiX on hand-built meshes by `worker/spikes/hex_check/bonds.py`, which pins down the deck on meshes made by hand.

## Closed form

The supports hold only what a uniformly stretched bar does anyway (V-24), so the stress is uniaxial and uniform, the same on both sides of the bond:

- σx = F / A = 20,000 N / 400 mm² = 50 MPa, the only stress
- ε = σ / E = 2.5 × 10⁻⁴, so the end moves ε L = 0.025 mm along x
- uy = −ν ε y, so −0.3 × 2.5 × 10⁻⁴ × 20 mm = −0.0015 mm on the side y = 20 mm of either half
- the support carries the whole pull, −20 kN along x, at the start face; the symmetry planes carry nothing along x

## Where the results are read

- Axial stress σxx and the side's contraction uy: the mean over the side face y = 20 mm of each half, between x = 15 and 35 mm and between x = 65 and 85 mm: 15 mm or more (three coarse elements) from the bond.
- The end's move: the mean x displacement over the end face.

## Tolerances

SPEC 19.5's for the hex-to-tet cases: the stress on each side within 2 percent away from the interface (1 percent on the full tier), and the reactions balancing the load within 0.1 percent, which the harness's automatic checks hold every case to. The contraction is held to the same 2 and 1 percent, the end's move to 0.5 percent: a tie between meshes that do not match does not reproduce a uniform stress exactly at the bond itself (its slave nodes' share of the load, handed on through the master face's shape functions, is not that face's own consistent load), so the stress is disturbed an element or two deep there (ADR-060) and the bar is very slightly softer than the single body; on hand-built meshes the elongation was within 0.13 percent and the stress away from the bond within 1 percent (`bonds.py`). The stress at the bond itself is not checked.

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-31 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-31 Bar in tension, two bonded halves

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 5 mm, second 3.5 mm | 2.5 mm, second 1.75 mm |
| Nodes | 5841 | 35350 |
| Elements | 3004 | 20125 |
| Axial stress in the first half, away from the bond; reference 50 MPa | 49.998 MPa (0.00 %) | 49.998 MPa (0.00 %) |
| Axial stress in the second half, away from the bond; reference 50 MPa | 49.999 MPa (0.00 %) | 49.999 MPa (0.00 %) |
| Side of the first half contracts (−ν ε y); reference -0.0015 mm | -0.0015 mm (0.00 %) | -0.0015 mm (0.00 %) |
| Side of the second half contracts (−ν ε y); reference -0.0015 mm | -0.0015 mm (0.00 %) | -0.0015 mm (0.00 %) |
| End stretched by σ L / E; reference 0.025 mm | 0.025001 mm (0.00 %) | 0.025001 mm (0.00 %) |
| The start carries the pull through the bond; reference -20 kN | -20 kN (0.00 %) | -20 kN (0.00 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+18d4233, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1
