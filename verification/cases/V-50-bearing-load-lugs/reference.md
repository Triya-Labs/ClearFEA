# V-50 Bearing load on two half lugs: reference values

## Model

Two half lugs in millimetres, two bodies that do not touch. Each is a bar 200 mm long along x, 20 mm deep along y and 10 mm thick along z, with half of a hole of radius a = 10 mm about the axis through (30, 20) mm along z cut out of its edge y = 20 mm. The upper lug is y from 20 to 40 mm and z from 0 to 10 mm, the lower lug y from 0 to 20 mm and z from 20 to 30 mm, so the two half holes are the two halves of one hole round the same axis, 10 mm apart along it. Each lug's far end x = 200 mm is a fixed support of its own. Linear elastic, E = 70 GPa, ν = 0 (as V-05: the clamped end then does not hold the bar from contracting sideways, so beam statics hold up to it).

A bearing load (M21.3, ADR-296) of P = 1 kN along −x acts on both half holes, entered as −1 kN along x, 0 lbf along y and 0 N along z. The deck finds the axis from the mesh, as the cylindrical support does (ADR-291), and spreads the force as a pressure p0 cos θ normal to the faces over the half of the hole the force pushes on (θ measured from −x, the side x < 30 mm), none on the other half, with p0 such that the pressure adds up to P along −x (SPEC 9.1).

The two lugs are there so that each support's reaction measures what the spread puts on one quarter of the hole: the upper lug's half hole carries the quarter θ from 0 to 90° (y > 20 mm), the lower lug's the quarter θ from −90° to 0.

## Closed form

Over the whole loaded half, with t = 10 mm the length of each half hole along the axis, P = ∫ p0 cos θ · cos θ a t dθ from −90° to 90° = p0 a t π/2, so p0 = 2P/(π a t) = 6.366 MPa. On one quarter:

- along −x: p0 a t ∫ cos² θ dθ from 0 to 90° = p0 a t π/4 = P/2 = 500 N;
- sideways, away from the axis (+y on the upper lug, −y on the lower): p0 a t ∫ cos θ sin θ dθ from 0 to 90° = p0 a t / 2 = P/π = 318.310 N.

A uniform pressure over the loaded half would put P/2 sideways on each quarter instead (ratio 1, against 2/π here); the two sideways pushes cancel, so the hole as a whole takes no sideways force and, the hole's axis lying along z, no force along its axis. The lugs' supports react with the opposite: the upper lug (+500, −318.310) N, the lower lug (+500, +318.310) N.

The pressure is normal to the cylinder, so each quarter's resultant acts through the axis, at (30, 20) mm. Its moment about the centroid of the lug's held end, (200, 30, 5) mm for the upper lug and (200, 10, 25) mm for the lower, is (−170 mm)(F_y) − (∓10 mm)(F_x); the supports' reaction moments about z are +59.1127 N·m (upper) and −59.1127 N·m (lower).

Bending stress at x = 120 mm, by statics of the part of each lug beyond the section (axial force N = P/2 = 500 N in tension, section 20 × 10 mm, I = 10 · 20³/12 = 6,666.7 mm⁴): the moment of the load about the section's centroid, (30, 20) mm against (120, 30) mm for the upper lug, is M = 90 mm · P/π + 10 mm · P/2 = 33,647.9 N·mm, so on the outside y = 40 mm σxx = N/A − M (10 mm)/I = 2.5 − 50.472 = −47.972 MPa, and by mirror symmetry the same on the lower lug's outside y = 0. The section is four depths from the hole and from the held end, where the stress in a bar loaded at its ends is the beam's (Saint-Venant; Timoshenko and Goodier's end-loaded cantilever has σxx = M y / I exactly).

## Where the results are read

- Reactions and moments: each support's total reaction force, and its reaction moment about the centroid of its faces.
- Bending stress: the mean σxx over the outside face's vertices between x = 115 and 125 mm. The stress varies linearly along x there (by 1 percent per millimetre), so the mean is the value at x = 120 mm as far as the vertices lie evenly about it.

## Tolerances

- Reactions and moments: 0.1 percent at both tiers, as the automatic balance check. They are statics of the nodal loads the deck writes, which the reactions balance: the along part of the whole hole is exact by p0's choice; the sideways and moment parts follow from the spread being p0 cos θ and normal to the faces, to within the mesh's discretisation of the cylinder (quadratic faces).
- Bending stress: 1 percent coarse, 0.5 percent full.

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-50 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-50 Bearing load on two half lugs

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 4 mm | 2 mm |
| Nodes | 12834 | 78611 |
| Elements | 6586 | 47941 |
| Upper lug's support takes half the bearing force along it; reference 500 N | 500 N (0.00 %) | 500 N (0.00 %) |
| Upper lug's support takes the quarter's sideways push P/π; reference -318.31 N | -318.31 N (0.00 %) | -318.31 N (0.00 %) |
| Lower lug's support takes half the bearing force along it; reference 500 N | 500 N (0.00 %) | 500 N (0.00 %) |
| Lower lug's support takes the quarter's sideways push P/π; reference 318.31 N | 318.31 N (0.00 %) | 318.31 N (0.00 %) |
| Upper lug's support moment (the bearing load acts through the axis); reference 59.113 N·m | 59.112 N·m (0.00 %) | 59.113 N·m (0.00 %) |
| Lower lug's support moment (the bearing load acts through the axis); reference -59.113 N·m | -59.112 N·m (0.00 %) | -59.113 N·m (0.00 %) |
| Bending stress on the upper lug's outside at x = 120 mm; reference -47.972 MPa | -47.973 MPa (0.00 %) | -47.972 MPa (0.00 %) |
| Bending stress on the lower lug's outside at x = 120 mm; reference -47.972 MPa | -48.039 MPa (+0.14 %) | -47.971 MPa (0.00 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+18d4233, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1
