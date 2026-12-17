# V-51 Cantilever with a line load on its end edge: reference values

## Model

V-02's square bar along x in inches, whole: length L = 10 in, width and depth h = 1 in. The end x = 0 is fixed (all three displacements held over the whole face). A line load of 500 lbf/in acts along the edge where the free end x = 10 in meets the top y = 1 in, 1 in long, so its total is P = 500 lbf downwards (−y). Linear elastic, E = 29,000 ksi, ν = 0.3.

The line load (M21.3, ADR-296) is entered in a coordinate system of its own whose x axis points down the global −y axis (its xDirection (0, −2, 0) and xyDirection (3, 1, 0) are not unit vectors, on purpose), as 500 lbf/in along that x, 0 N/mm along its y and 0 kN/m along its z. The STEP file declares inches. The deck writes it as nodal loads on the edge's nodes, each segment's share by its shape functions (1/6, 2/3 and 1/6 of q times its length on a straight quadratic segment), so the nodal loads add up to q times the edge's length.

## Closed form

The bending moment at mid-length is M = P (L − L/2) = 2,500 lbf·in, whichever way the end load is spread across the end, since it acts at x = L. I = h⁴ / 12 = 1/12 in⁴. Surface stress σ = M (h/2) / I = 15,000 psi, tension on top and compression underneath; the shear stress is zero on the top and bottom faces, so von Mises equals |σ| there (as V-02).

The clamp's reaction is the line load's total, P = 500 lbf = 2,224.11 N upwards (+y).

## Where the results are read

- Bending stress: the mean von Mises stress over the vertices of the top face and of the bottom face between x = 4.75 and 5.25 in. The stress varies linearly along x there, so the mean is the mid-length value. Mid-length is five depths from the clamp and from the loaded edge.
- Clamp reaction: the support's total reaction along y.

The tip deflection is not checked. A load along a line of a solid is a load at a point of its cross-section, and the displacement under it grows without bound as the mesh is made finer (logarithmically, as under Flamant's line load on a half-plane), so a mean over the free end depends on the mesh near the edge.

## Tolerances

- Bending stress: 1 percent coarse, 0.5 percent full, as V-02 (Saint-Venant: five depths from the loaded edge, the way the end load is spread does not change the stress).
- Clamp reaction: 0.1 percent at both tiers, as the automatic balance check, which the harness measures against q times the edge's length from topology.json.

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-51 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-51 Cantilever, line load on its end edge

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 5 mm | 2.5 mm |
| Nodes | 12358 | 77196 |
| Elements | 7149 | 50097 |
| Bending stress on top at mid-length; reference 15000 psi | 15009 psi (+0.06 %) | 14997 psi (-0.02 %) |
| Bending stress underneath at mid-length; reference 15000 psi | 14999 psi (0.00 %) | 14997 psi (-0.02 %) |
| Clamp carries the line load's 500 lbf; reference 500 lbf | 500 lbf (0.00 %) | 500 lbf (0.00 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+18d4233, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1
