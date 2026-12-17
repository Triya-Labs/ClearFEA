# V-39 Cantilever of two bodies sharing a face: reference values

## Model

V-02's bar (reference.md of V-02), cut across at mid-length into two bodies: the first from x = 0 to 5 in, the second from x = 5 to 10 in, each 1 in × 1 in. The STEP file holds the two as separate solids that touch over the 1 in × 1 in face at x = 5 in, with no common face: imported as they are, the two bodies are bonded there (ADR-059). The second body's top face is split at x = 9 in for the end patch, as V-02's is. Same material (E = 29,000 ksi, ν = 0.3 on both bodies), the same clamp on the face x = 0, the same 500 lbf downwards (−y) on the end patch, the same mesh sizes.

Before the setup is meshed the harness applies a preparation of one step, share topology, with the two bodies as one group (SPEC 3.3, 3.8 rule 2; M20.6b, ADR-238). The step makes the face at x = 5 in one face of both bodies, the mesh puts common nodes on it, and the deck writes no bond there. The two halves are then one continuous body as far as the solver can tell, so every answer is the one-body bar's.

## Closed form

V-02's, unchanged: tip deflection δ = 0.0643128 in downwards (Timoshenko beam with the end load spread over the last inch), and the surface bending stress σ(x) = P (L − a/2 − x)(h/2) / I = 6 · 500 · (9.5 − x) psi for x up to 9 in, with I = h⁴/12 = 1/12 in⁴. So σ = 13,500 psi at the shared face (x = 5 in), 16,500 psi one depth before it (x = 4 in) and 10,500 psi one depth after it (x = 6 in). Tension on top, compression underneath; von Mises equals |σ| on the top and bottom faces.

## Where the results are read

- Tip deflection: the mean y-displacement over the free end's vertices, as V-02.
- Bending stress across the shared face: the mean von Mises stress at the mesh's nodes on the top (y = 1 in) and on the bottom (y = 0) from x = 4.75 to 5.25 in, of both bodies together. That is V-02's box, here straddling the face the two bodies share, so it reads both sides of it. A bond between non-matching meshes disturbs the field next to it (M20.6a); shared nodes do not, which is what these two checks hold.
- Bending stress one depth on either side: the mean over the first body's top face from x = 3.75 to 4.25 in, and over the second body's top face from x = 5.75 to 6.25 in. The stress varies linearly along x in each box, so the means are the values at x = 4 and 6 in.
- The deck: the harness counts its `*EQUATION` blocks, which must be none (no bond inside a group), and the preparation's faces of two bodies, which must be one.

## Tolerances

V-02's, for the same reasons (its reference.md): tip deflection 2 percent coarse and 1.5 percent full (the fully held root face makes the solid about 0.7 percent stiffer than the beam), bending stress 1 percent coarse and 0.5 percent full, reaction 0.1 percent.

## Comparison with the one-body bar

Tier A of SPEC 19.5 asks that the two-body bar meshed as a group gives the one-body bar's answer within 0.5 percent of displacement and 2 percent of stress. Measured while the case was written, V-02 run beside it (V-11, the same bar of two bonded bodies, for comparison):

| Result | Tier | V-02 (one body) | V-39 (two bodies, one group) | V-39 against V-02 |
| --- | --- | --- | --- | --- |
| Tip deflection | coarse 5 mm | −0.063825 in | −0.063825 in | 0.00 % |
| Tip deflection | full 2.5 mm | −0.063851 in | −0.063851 in | 0.00 % |
| Top at mid-length | full | 13,495 psi | 13,503 psi, across the shared face | +0.06 % |
| Underneath at mid-length | full | 13,497 psi | 13,501 psi, across the shared face | +0.03 % |

On the full tier V-11's bonded bar gives −0.063861 in, 13,486 psi and 13,508 psi, its stress read 2 in past the bond, away from the joint.

## Reaction balance

The load patch shares no nodes with the clamp, so the clamp carries the applied 500 lbf = 2,224.11 N upwards (+y), checked to 0.1 percent.

## Convergence

The case on its two meshes: mesh 1 is the coarse tier, the mesh of the case's stored run on the start page's Verification tab, and mesh 2 the full tier. Each is a full run through the platform, upload to report, written here by `python -m harness.convergence V-39 --write` (`docs/VERIFICATION.md`, "Convergence tables").

#### V-39 Cantilever of two bodies sharing a face, end load

|  | Mesh 1 | Mesh 2 |
| --- | --- | --- |
| Sizes | 5 mm | 2.5 mm |
| Nodes | 13067 | 79251 |
| Elements | 7549 | 51642 |
| Tip deflection (mean over the free end); reference -0.064313 in | -0.063825 in (-0.76 %) | -0.063851 in (-0.72 %) |
| Bending stress on top across the shared face; reference 13500 psi | 13493 psi (-0.05 %) | 13503 psi (+0.02 %) |
| Bending stress underneath across the shared face; reference 13500 psi | 13488 psi (-0.09 %) | 13501 psi (+0.01 %) |
| Bending stress on top of the first body at x = 4 in; reference 16500 psi | 16518 psi (+0.11 %) | 16506 psi (+0.04 %) |
| Bending stress on top of the second body at x = 6 in; reference 10500 psi | 10509 psi (+0.08 %) | 10498 psi (-0.02 %) |
| Clamp carries the end load; reference 500 lbf | 500 lbf (0.00 %) | 500 lbf (0.00 %) |
| Other rows of the case | pass | pass |

Versions: clearfea 0.0.0+18d4233, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1
