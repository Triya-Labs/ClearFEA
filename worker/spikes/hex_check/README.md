# M20.5a hex check

Script only, not part of the worker package or its tests. It solves decks of 20-node hexahedra with CalculiX and compares them with closed-form answers and with the loads the result reader takes out of the reactions (ADR-214). The meshes are built by hand (`tests/deck_meshes.py`), since no mesher makes hexahedra before M20.8a. Since M20.7a it also reads its solves through the result reader (ADR-216). Run it by hand after changes to the element mapping, to a load on faces (`clearfea_worker/deck/`) or to the result reader (`clearfea_worker/results/`).

```
cd worker
uv run python spikes/hex_check/check.py --out /tmp/hex-check
```

It needs `ccx` on the PATH; the worker image has it (`docker run --rm --entrypoint python -v <repo>:/repo:ro -v /tmp/out:/out -e PYTHONPATH=/repo/worker -w /repo/worker clearfea-worker spikes/hex_check/check.py --out /out/hex_check`). Exit status is non-zero if a check fails; the table goes to `results.md` in the folder.

1. **Reference.** One C3D10 tetrahedron under a uniform stress: the offset CalculiX's `.frd` nodal stresses show on a field it should reproduce exactly (1e-5 of the stress), the measure the patch test's stresses are read against.
2. **Patch test.** A 20 × 10 × 10 mm block of 2 × 2 × 2 elements, its middle corner node moved off the grid, on three symmetry planes and pressed on the far side: the exact linear displacement at all 81 nodes, and the uniform stress at every node, for C3D20R and C3D20.
3. **Face numbers.** Each side pressed in turn with the opposite side fixed: the reaction lies along that side's normal, through every element's own CalculiX face number (P1 to P6).
4. **Loads at held nodes.** A block with a curved side, fixed at x = 0, pressed on five sides and under gravity and spin: CalculiX's reactions at the held nodes must be what the pressure and body loads, integrated with the rules of the element written, leave there (2 × 2 and 2 × 2 × 2 for C3D20R, 3 × 3 and 3 × 3 × 3 for C3D20), and the two rules must differ there, so the check can tell them apart.
5. **Nodal loads.** A force on a face, a remote force and moment and a hydrostatic pressure on the curved block balance the reactions.
6. **Foundation.** An elastic support on one side carries the pressure on the other, and the side settles by about P / k: the springs of an 8-node face are lumped by the diagonal, so the settlement varies over the face, by up to 17 % at a node when the foundation is as stiff as the block and 0.2 % when it is a hundredth of that.
7. **Two element types.** C3D20R and C3D10 bodies in one deck: the reactions balance the pressures.
8. **Cantilever.** The first bending frequency of a 200 × 20 × 20 mm steel cantilever of 10 × 2 × 2 elements, against Euler-Bernoulli.
9. **Snapshots.** Every committed hexahedral deck snapshot (`tests/snapshots/deck/hex-*.inp`) solves as written.
10. **The result reader** (M20.7a, ADR-216), C3D20R: the patch test's displacements at every node, its reaction (P A along x) and its von Mises stress (P everywhere); the curved block under five pressures, gravity and spin, balanced; C3D20R beside C3D10, fixed, pressed and pushed, balanced, and its surface drawn whole (the area of every side); the cantilever's frequencies as the `.dat` file gives them.

Result on 2026-12-11 (CalculiX 2.21 of the worker image): 40 of 40 checks pass (33 before M20.7a).
