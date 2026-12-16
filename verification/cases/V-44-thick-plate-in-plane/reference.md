# V-44 NAFEMS FV52, thick square plate in-plane modes: reference values

## The benchmark

NAFEMS benchmark FV52 (*The Standard NAFEMS Benchmarks*, NAFEMS publication TNSB, revision 3, 1990, test FV52): the natural frequencies of a square plate 10 m across and 1 m thick (E = 200 GPa, ν = 0.3, ρ = 8000 kg/m³), simply supported along its edges and free in its own plane. V-43's `reference.md` states the benchmark and shows that its list holds two families of modes: modes 4 to 7 bend the plate, and modes 1 to 3 and 8 to 10 move it in its own plane. This case is the second family.

## Model

The half of the plate above its mid-plane, z = 0 to 0.5 m, as in V-43 and written by the same `geometry.py` in metres. The mid-plane holds uz = 0 (a frictionless support), and nothing else is held: the mid-plane stays flat, so only the modes that stretch the plate and do not bend it are left (V-43's "Model" says why the two families separate this way), and the side faces are free, as the plate's support leaves its edges in the plate's plane. Natural frequencies are sought with the SPOOLES solver, eight of them.

## Reference

- Modes 1 to 3: the plate moving in its own plane as a rigid body (two translations and the turn about z), 0 Hz. Checked as a share of mode 4's frequency, at most 0.1 percent of it.
- Modes 4 to 6: the benchmark's modes 8 to 10, 193.59, 206.19 and 206.19 Hz. They are the first three elastic modes of a free square plate in plane stress: `fv52_in_plane` in `harness/tests/test_convergence.py`, a Ritz sum of Legendre polynomials up to degree 9 for each displacement in x and in y, gives 193.584 and 206.182 Hz (twice), to seven figures, and `make test` checks the case's references against it. The pair at 206.18 Hz are one mode and the same mode turned a quarter turn, as the square's symmetry allows.

A plate 1 m thick is not quite in plane stress: it thickens and thins a little through its depth. The solid's answer lies within 0.02 percent of the plane stress values, as the table shows.

## Tolerances

- Rigid-body modes: 0.1 percent of mode 4's frequency on both tiers (they come out near 1e-5 Hz).
- Modes 4 to 6: 1 percent on both tiers, SPEC 19.1's target for FV52. Every mesh of the table is within 0.02 percent.

## Convergence

Quadratic tetrahedra (C3D10), the platform's deck generator and CalculiX's SPOOLES eigenvalue solver; each mesh is a full run through the platform, written by `python -m harness.convergence V-44` (`docs/VERIFICATION.md`, "Convergence tables"). The coarse tier's mesh (0.5 m) is mesh 2 and the full tier's (0.25 m) mesh 3. A rigid-body mode's difference is a share of mode 4's frequency.

#### V-44 NAFEMS FV52, thick square plate in-plane modes

|  | Mesh 1 | Mesh 2 | Mesh 3 | Mesh 4 |
| --- | --- | --- | --- | --- |
| Sizes | 1 m | 0.5 m | 0.25 m | 0.15 m |
| Nodes | 1833 | 6626 | 32615 | 125643 |
| Elements | 861 | 3271 | 18374 | 77399 |
| Rigid-body mode 1 near zero; reference 0 Hz | -3.5474e-05 Hz (0.00 % of mode 4) | 1.63e-05 Hz (0.00 % of mode 4) | -2.7522e-05 Hz (0.00 % of mode 4) | 3.5584e-06 Hz (0.00 % of mode 4) |
| Rigid-body mode 2 near zero; reference 0 Hz | 1.1484e-05 Hz (0.00 % of mode 4) | 1.9802e-05 Hz (0.00 % of mode 4) | -2.0703e-05 Hz (0.00 % of mode 4) | 3.0677e-05 Hz (0.00 % of mode 4) |
| Rigid-body mode 3 near zero; reference 0 Hz | 1.8475e-05 Hz (0.00 % of mode 4) | 3.2214e-05 Hz (0.00 % of mode 4) | -8.6747e-06 Hz (0.00 % of mode 4) | 3.4057e-05 Hz (0.00 % of mode 4) |
| Mode 4, benchmark's mode 8 (NAFEMS 193.59 Hz); reference 193.59 Hz | 193.59 Hz (0.00 %) | 193.58 Hz (0.00 %) | 193.58 Hz (0.00 %) | 193.58 Hz (0.00 %) |
| Mode 5, benchmark's mode 9 (NAFEMS 206.19 Hz); reference 206.19 Hz | 206.16 Hz (-0.02 %) | 206.14 Hz (-0.02 %) | 206.14 Hz (-0.02 %) | 206.14 Hz (-0.02 %) |
| Mode 6, benchmark's mode 10 (NAFEMS 206.19 Hz); reference 206.19 Hz | 206.16 Hz (-0.02 %) | 206.14 Hz (-0.02 %) | 206.14 Hz (-0.02 %) | 206.14 Hz (-0.02 %) |
| Other rows of the case | pass | pass | pass | pass |

Versions: clearfea 0.0.0+061a108-dirty, deckFormat 5, calculix 2.21, gmsh 4.15.2, occt 7.8.1

The in-plane modes vary slowly over the plate, so even the coarsest mesh finds them to within 0.02 percent.

## Sources

- NAFEMS, *The Standard NAFEMS Benchmarks*, publication TNSB, revision 3, October 1990, test FV52. The source of the problem and of the frequencies; not reproduced here.
- Abaqus Benchmarks Guide (2016), section 4.4.10, "FV52: Simply supported 'solid' square plate", which states the same plate and lists its own results for solid elements, its mode 8 at 192.89 to 193.92 Hz; a copy is at https://ceae-server.colorado.edu/v2016/books/bmk/ch04s04anf25.html.
- The Ritz sum for the free plate's in-plane modes is written on this page and in the test; it is the usual Rayleigh-Ritz method with polynomial trial functions.
