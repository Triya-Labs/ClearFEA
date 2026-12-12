# V-34 Cantilever in bending on swept hexahedra: reference values

## Model

V-20's bar (it shares V-20's geometry): steel, L = 800 mm long along x, b = 16 mm wide along y and h = 8 mm deep along z, from the origin, clamped on its whole end face x = 0 (a fixed support). A force P = 1 N acts downward (−z) on the free end face x = L, entered as 0.2248089 lbf (0.99999996 N). E = 200 GPa, ν = 0.3. The mesh's method is automatic (SPEC 4.1, M20.8a): the bar sweeps one-to-one along x (SPEC 4.10), its end face mapped with quads and carried along x as 20-node hexahedra written as C3D20R. This is SPEC 19.5's "swept cantilever in bending"; V-35 takes the same bar's natural frequencies.

## Closed form

The bar is slender (L / h = 100), so beam theory holds away from the two ends (Timoshenko and Gere, *Mechanics of Materials*, the cantilever with an end load; Timoshenko's shear term from Timoshenko and Goodier, section 21):

- I = b h³ / 12 = 682.667 mm⁴, c = h / 2 = 4 mm.
- Tip deflection: δ = P L³ / (3 E I) + P L / (κ G A) = 1.25 mm + 0.0000975 mm = 1.250098 mm downward, with κ = 5/6, G = E / (2 (1 + ν)) = 76,923 MPa, A = 128 mm². The shear term is under 0.01 percent.
- Bending stress at x: σx = ± P (L − x) c / I. The end load bends the bar hogging, so the top is in tension: at x = 400 mm, +2.34375 MPa on top and −2.34375 MPa (−339.9322 psi) underneath.
- The clamp carries the load: reaction 1 N upward.

## Where the results are read

The tip deflection is the mean of the z displacement over the tip face's vertices: the section rotates about y but its mean z displacement is the beam's deflection. The stresses are the mean σx over the top and bottom faces' vertices from x = 380 to 420 mm, half a bar length from both ends (50 depths, far beyond Saint-Venant's few depths); σx is linear in x there and the vertices lie symmetrically about x = 400 mm, so the mean is the value at 400 mm.

## Tolerances

SPEC 19.5's Tier A: 0.5 percent on the displacement and 2 percent on the stresses, on both tiers; the reaction 0.1 percent. The solid bar differs from the beam by a little: the clamp holds the root face's Poisson contraction, which beam theory lets the root have, and makes the bar slightly stiffer (V-02 measured about 0.7 percent on a bar ten times stockier; it falls with the depth over the length). Stresses are extrapolated from the integration points of two (coarse) or three (full) quadratic elements through the depth; C3D20R represents a linear stress through the depth exactly.

## Measured

Full tier (3 mm, 4,005 hexahedra, 23,024 nodes), 2026-12-12: tip deflection −1.2482 mm
(−0.15 %), bending stress 2.3437 MPa on top and −339.92 psi underneath (both −0.00 %), root
reaction 1 N. Coarse tier (1,600 hexahedra): tip −0.16 %, stresses −0.00 %.
