# V-33 Thick cylinder under internal pressure on swept hexahedra: reference values

## Model

V-01's model exactly: a tube along z, inner radius a = 40 mm, outer radius b = 60 mm, length 300 mm, fixed at z = 0 and open at z = 300 mm, with p = 100 bar on the bore; E = 200 GPa, ν = 0.3. The one difference is the mesh: its method is automatic (SPEC 4.1, M20.8a), and the tube, whose two end rings have the same shape and whose walls run straight along z, is meshed by a one-to-one sweep (SPEC 4.10): the end ring is meshed with quads (the engine's polar rings, every quad's scaled Jacobian above 0.99) and carried along z layer by layer as 20-node hexahedra, written to CalculiX as C3D20R (reduced integration, SPEC 5). This is SPEC 19.5's "thick cylinder under internal pressure on swept C3D20R meshes, one-to-one (Lamé)".

## Closed form

Lamé's solution, derived in V-01's reference.md: σθ = 26 MPa and σr = −10 MPa at the bore, σθ = 16 MPa at the outside, von Mises 32.1870 MPa and 16.0 MPa, radial displacement 0.0058 mm and 0.0048 mm; τxy = −18 MPa and εxy = −117 µε at 45 degrees on the bore. The checks, the boxes they read and the reasons for them are V-01's.

## Elements through the thickness

SPEC 4.10 asks for at least two elements through the thickness of a swept body by default, to be checked against this case (SPEC 21.1 item 14). The coarse tier's 10 mm size puts exactly two quadratic hexahedra through the 20 mm wall, the default's least; the full tier's 5 mm puts four. Both pass the same tolerances as V-01's tetrahedra (below), so the default of two holds for a thick wall in bending-free pressure loading.

## Tolerances

V-01's: stress 3 percent coarse and 1 percent full, displacement 1 percent coarse and 0.5 percent full, inside SPEC 19.5's Tier A (2 percent stress and 0.5 percent displacement on the finest mesh). Measured: see "Measured" below.

## Measured

Full tier (5 mm, 18,000 hexahedra, 86,550 nodes), 2026-12-12: von Mises at the bore
32.021 MPa (−0.52 %), at the outside 15.965 MPa (−0.22 %), both radial displacements exact to
four digits, hoop stress at the bore −0.38 % and outside −0.14 %, τxy at 45 degrees −17.876 MPa
(−0.69 %). The coarse tier sweeps it too; its shear box is the wider one above, since no bore
vertex of the coarse sweep lies within 1.7 degrees of 45.
