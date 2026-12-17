# V-54 Cantilever, forces on an edge and on vertices, accelerating: reference values

## Model

V-02's square bar along x in inches, whole: length L = 10 in, width and depth h = 1 in, so its section is A = 1 in² and its volume V = 10 in³. The end x = 0 is fixed (all three displacements held over the whole face). Linear elastic, E = 29,000 ksi, ν = 0.3, density ρ = 0.2836 lb/in³ (a steel). Three loads are solved (M21.9, ADR-312: SPEC 9.1's force on an edge and on a vertex, and Acceleration):

- P = 300 lbf downwards (−y) on the edge where the free end x = 10 in meets the top y = 1 in, 1 in long, spread along it in proportion to length;
- N = 1 kip = 1,000 lbf along +x on the four corners of the free end, (10, 0, 0), (10, 1, 0), (10, 1, 1) and (10, 0, 1) in, shared equally, 250 lbf at each; the corners are entered in inches, millimetres and metres, on purpose;
- an acceleration of the bar's frame of a = 150 g along +x (Ansys's Acceleration: the frame's, so the bar's inertia, −ρa per volume, acts along −x), entered in g, m/s² and in/s².

A fourth load, a force of 5 kip along x and 2,000 lbf down on the whole free end, is suppressed: it stays in the setup and is left out of the solve, which the reactions below show. The setup's output requests leave the strain out, so the run writes no strain and keeps the stress and the reactions it is checked on.

## Closed form

The inertia per volume is ρa = 0.2836 lb/in³ × 150 g = 42.54 lbf/in³ along −x (a pound of mass at one g weighs a pound of force), so the bar's inertia adds to ρaV = 425.4 lbf along −x.

Bending: the moment at mid-length is M = P (L − L/2) = 1,500 lbf·in, whichever way P is spread along the end, since it acts at x = L. I = h⁴ / 12 = 1/12 in⁴, so the bending stress on the surfaces is σb = M (h/2) / I = 9,000 psi, tension on top and compression underneath.

Axial: the four corner forces add to N along x through the centre of the end, the centroid of the section, so they bend nothing. The axial force at a section x is what acts on the bar beyond it: N less the inertia of the length L − x, N(x) = N − ρa A (L − x); at mid-length N(5 in) = 1,000 − 42.54 × 5 = 787.3 lbf, a uniform tension σa = 787.3 psi. The inertia along x bends nothing either.

On the top and bottom faces the shear stress is zero and σx is the only stress, so von Mises equals |σx| there:

- top: σb + σa = 9,787.3 psi,
- underneath: |−σb + σa| = 8,212.7 psi.

The clamp's reaction is minus the loads solved: +300 lbf along y, and −(N − ρaV) = −574.6 lbf along x. Had the suppressed force been solved, they would be +2,300 lbf and −5,574.6 lbf.

## Where the results are read

- Bending and tension: the mean von Mises stress over the vertices of the top face and of the bottom face between x = 4.75 and 5.25 in. The stress varies linearly along x there, so the mean is the mid-length value. Mid-length is five depths from the clamp and from the loaded end, so how the forces are spread over the end does not change the stress there (Saint-Venant).
- Clamp reaction: the support's total reaction along y and along x.

The tip deflection is not checked: a force on an edge or a point of a solid gives a displacement under it that grows without bound as the mesh is made finer (as V-51 says of its line load).

## Tolerances

- Bending and tension: 1 percent coarse, 0.5 percent full, as V-02 and V-51.
- Clamp reaction: 0.1 percent at both tiers, as the automatic balance check, against the loads solved. The harness's own balance takes the acceleration as gravity the other way, on the volume the run's surface encloses.

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-54 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-54 Cantilever, forces on an edge and on vertices, accelerating

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 5 mm | 2.5 mm |
| Nodes | 12358 | 77196 |
| Elements | 7149 | 50097 |
| Bending and tension on top at mid-length; reference 9787.3 psi | 9792.3 psi (+0.05 %) | 9785.4 psi (-0.02 %) |
| Bending and tension underneath at mid-length; reference 8212.7 psi | 8212.4 psi (0.00 %) | 8210.7 psi (-0.02 %) |
| Clamp carries the edge force's 300 lbf; reference 300 lbf | 300 lbf (0.00 %) | 300 lbf (0.00 %) |
| Clamp carries the vertex force's 1 kip less the bar's inertia, and nothing of the suppressed force; reference -574.6 lbf | -574.6 lbf (0.00 %) | -574.6 lbf (0.00 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+367d84d-dirty, deckFormat 7, calculix 2.21, gmsh 4.15.2, occt 7.8.1
