# V-32 Thick cylinder under pressure, two bonded halves: reference values

## Model

A quarter of a thick-walled steel tube along z: bore radius a = 50 mm, outside radius b = 80 mm, from z = 0 to 60 mm, the quarter where x and y are positive, cut across at z = 30 mm into two bodies. The STEP file is an assembly of the two halves; they touch over the quarter ring at z = 30 mm and are not fused, so the import finds one bond there (ADR-059), which the setup leaves detected and the deck ties (ADR-060). One frictionless support holds the cut planes x = 0 and y = 0 of both halves (the tube's symmetry planes), and one frictionless support each holds the two ends, z = 0 and z = 60 mm, so that the tube cannot change length (plane strain). A pressure of p = 1000 bar = 100 MPa acts on the bore of both halves. Steel, E = 200 GPa, ν = 0.3. The second half has a local mesh size smaller than the global size (5 mm against 8 mm, 2.5 mm against 4 mm on the full tier), so the two faces of the bond have different nodes and only the tie carries the load across.

This is SPEC 19.5's "cylinder under pressure, half swept hex and half tet10, joined by a bond" (M20.6a, ADR-219). Until M20.8a both halves were meshed with 10-node tetrahedra; since M20.8a (the method per body) the first half is set to a swept mesh, a one-to-one sweep along z, and the same checks hold for a hexahedral body bonded to a tetrahedral one: the harness checks that the first half got hexahedra. The deck generator's side of that bond is checked with CalculiX on hand-built meshes by `worker/spikes/hex_check/bonds.py`, which pins down the deck on meshes made by hand.

## Closed form

Lamé's thick cylinder in plane strain (any elasticity text, for example Timoshenko and Goodier, Theory of Elasticity, the thick-walled cylinder), with C = p a² / (b² − a²) = 64.1026 MPa and D = C b² = 410,256 MPa·mm²:

- σr = C − D / r², σθ = C + D / r², σz = 2 ν C, the same in both halves, since the bond leaves the tube one piece
- at the bore: σθ = 228.205 MPa, σr = −100 MPa, σz = 38.4615 MPa; the hoop stress is the largest principal stress σ1
- at the outside: σθ = 2C = 128.205 MPa, σr = 0, σz = 38.4615 MPa, σ1 = σθ
- radial displacement ur = (1 + ν) / E × ((1 − 2ν) C r + D / r): 0.0616667 mm at the bore
- the ends hold the axial stress σz over the end's area, π/4 × (b² − a²) = 3063.05 mm²: 117.810 kN, pulling the far end along +z and the near end along −z, which only a bond that carries the axial stress across z = 30 mm can balance

## Where the results are read

The mean over each face's surface vertices between z = 5 and 20 mm (the first half) and between z = 40 and 55 mm (the second): 10 mm or more from the bond. The frictionless ends leave the plane strain solution undisturbed up to them, so the band reaches close to the ends.

## Tolerances

SPEC 19.5's for the hex-to-tet cases: the stresses on each side within 2 percent away from the interface (1 percent on the full tier), and the reactions balancing the loads within 0.1 percent, which the harness's automatic checks hold every case to. The radial displacement within 1 percent (0.5 percent full), as V-01's; the ends' reactions within 0.5 percent, since the end faces are curved at their edges and the meshed area differs from the true one by the chord of the elements there. The stress at the bond itself is not checked: a tie between meshes that do not match disturbs it an element or two deep (ADR-060).
