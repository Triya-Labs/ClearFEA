# V-59 NAFEMS FV16, cantilevered thin square plate: reference values

## The benchmark

NAFEMS benchmark FV16 (*The Standard NAFEMS Benchmarks*, NAFEMS publication TNSB, revision 3, 1990, test FV16), stated here in the project's own words. A square plate a = 10 m across and t = 0.05 m thick, of a steel with E = 200 GPa, ν = 0.3 and ρ = 8000 kg/m³, is clamped along one edge and free along the other three. Its first six natural frequencies are sought. The benchmark gives 0.421, 1.029, 2.582, 3.306, 3.753 and 6.555 Hz.

It is one of the most widely repeated modal benchmarks: the makers of several finite element programs publish their own results for it (Sources). It asks what the list had no case of, a thin plate (200 times as wide as it is thick) that bends and twists with free edges.

## Reference

**Where the benchmark's values come from.** They are thin plate theory's (Kirchhoff's). Such a plate's frequencies are

f = λ / (2 π a²) × √(D / (ρ t)),  D = E t³ / (12 (1 − ν²)),  which is λ × 0.12040619 Hz here,

with a number λ for each mode that depends on ν alone. No closed form is known for a clamped edge beside free ones, so λ is found by a Ritz sum: the plate's shape is written as a sum of simple shapes, and each frequency comes out too high, by less the more terms there are. The benchmark's six values are those of two early sums: Young's of 1950, of 18 terms, λ = 3.494, 8.547, 21.44, 27.46 and 31.17, and for the sixth mode Leissa's of 1973, of 36 terms, 54.443. Both are made of the shapes of vibrating beams, which do not fit a plate's free edges, so they come down to the answer slowly: the same sum with 100 terms is still 0.2 to 0.4 percent high.

**What the same theory gives with more terms.** `fv16_plate` in `harness/tests/test_convergence.py` sums 28 polynomials each way, with no approximation but the number of terms; from 24 to 28 no frequency moves by more than 0.0005 percent. A series of another kind, published in 2016 (Sukhoterin, Baryshnikov and Aksenov, table 1), gives the same λ:

| Mode | NAFEMS (Hz) | λ, 2016 series | λ, this project's sum | Reference (Hz) | NAFEMS above it |
| --- | --- | --- | --- | --- | --- |
| 1 | 0.421 | 3.471 | 3.4710 | 0.41793 | 0.73 % |
| 2 | 1.029 | 8.5061 | 8.5062 | 1.0242 | 0.47 % |
| 3 | 2.582 | 21.284 | 21.284 | 2.5627 | 0.75 % |
| 4 | 3.306 | 27.1987 | 27.199 | 3.2749 | 0.95 % |
| 5 | 3.753 | 30.9543 | 30.954 | 3.7271 | 0.69 % |
| 6 | 6.555 | 54.1837 | 54.184 | 6.5241 | 0.47 % |

This case's references are the converged ones, and each check's name gives the benchmark's own value beside it, so both can be read against the run. Held to the benchmark's numbers instead, a program that solves the plate more exactly than those sums would look worse for it.

## Model

The plate as a solid, from the origin along x and y and from z = 0 to 0.05 m, written by `geometry.py` in metres, as the benchmark states it. The face x = 0 is a fixed support. The material is entered as 200,000 MPa and 8 g/cm³. Six natural frequencies are sought with the SPOOLES solver.

The mesh is swept with 20-node hexahedra (method automatic), one through the thickness. One quadratic element follows a thin plate's bending, in which the stress goes straight from one side to the other; the platform's default of two would double the model, which on the finer meshes of the table is then larger than a modal run may be. The plate's thickness sets the elements along the clamped edge, 141 on every mesh, and the mesh size sets the rows of elements away from it: 29, 40, 80 and 125.

## Tolerances

0.5 percent on the coarse tier (0.35 m, mesh 1 of the table) and 0.3 percent on the full tier (0.125 m, mesh 3): the largest differences measured there are 0.36 and 0.12 percent. On the finest mesh every mode is within 0.15 percent of the theory, most of them just below it. That is where a solid belongs: it is a little softer in twist than thin plate theory has it, since its twisting stresses die away within about a thickness of a free edge. For a long strip of this width and thickness Saint-Venant's torsion puts that at 0.63 t / a, 0.32 percent in stiffness and 0.16 percent in frequency. Worked as a three-dimensional solid, apart from ClearFEA, the plate's six frequencies are 0.00, 0.14, 0.03, 0.09, 0.15 and 0.20 percent below the thin plate values, so a finer mesh than the table's would come down to those and stay inside the full tier's tolerance. The benchmark's own values lie outside the full tier's tolerance on every mode.

## Convergence

20-node hexahedra (C3D20R), the platform's deck generator and CalculiX's SPOOLES eigenvalue solver; each mesh is a full run through the platform, written by `python -m harness.convergence V-59 --write` (`docs/VERIFICATION.md`, "Convergence tables"). Mesh 1 is the mesh of the case's stored run on the start page's Verification tab.

#### V-59 NAFEMS FV16, cantilevered thin square plate

|  | Mesh 1 | Mesh 2 | Mesh 3 | Mesh 4 |
| --- | --- | --- | --- | --- |
| Sizes | 0.35 m | 0.25 m | 0.125 m | 0.08 m |
| Nodes | 29476 | 40388 | 80068 | 124708 |
| Elements | 4089 | 5640 | 11280 | 17625 |
| Mode 1, first bending (NAFEMS 0.421 Hz); reference 0.41793 Hz | 0.41943 Hz (+0.36 %) | 0.41901 Hz (+0.26 %) | 0.41845 Hz (+0.12 %) | 0.41825 Hz (+0.08 %) |
| Mode 2, first twisting (NAFEMS 1.029 Hz); reference 1.0242 Hz | 1.0252 Hz (+0.10 %) | 1.0245 Hz (+0.03 %) | 1.0237 Hz (-0.05 %) | 1.0234 Hz (-0.08 %) |
| Mode 3 (NAFEMS 2.582 Hz); reference 2.5627 Hz | 2.5708 Hz (+0.31 %) | 2.5683 Hz (+0.22 %) | 2.5651 Hz (+0.09 %) | 2.5639 Hz (+0.05 %) |
| Mode 4 (NAFEMS 3.306 Hz); reference 3.2749 Hz | 3.2751 Hz (+0.01 %) | 3.2743 Hz (-0.02 %) | 3.2733 Hz (-0.05 %) | 3.2729 Hz (-0.06 %) |
| Mode 5 (NAFEMS 3.753 Hz); reference 3.7271 Hz | 3.732 Hz (+0.13 %) | 3.7292 Hz (+0.06 %) | 3.7255 Hz (-0.04 %) | 3.7242 Hz (-0.08 %) |
| Mode 6 (NAFEMS 6.555 Hz); reference 6.5241 Hz | 6.524 Hz (0.00 %) | 6.5206 Hz (-0.05 %) | 6.5161 Hz (-0.12 %) | 6.5145 Hz (-0.15 %) |
| Other rows of the case | pass | pass | pass | pass |

Versions: clearfea 0.0.0+66b2b899, deckFormat 8, calculix 2.21, gmsh 4.15.2, occt 7.8.1

## Sources

- NAFEMS, *The Standard NAFEMS Benchmarks*, publication TNSB, revision 3, October 1990, test FV16. The source of the problem and of its frequencies; not reproduced here.
- D. Young, "Vibration of rectangular plates by the Ritz method", *Journal of Applied Mechanics* 17 (1950), 448 to 453: the benchmark's first five values.
- A. W. Leissa, "The free vibration of rectangular plates", *Journal of Sound and Vibration* 31 (1973), 257 to 293: the benchmark's sixth.
- M. Sukhoterin, S. Baryshnikov and D. Aksenov, "Free Vibration Analysis of Rectangular Cantilever Plates Using the Hyperbolic-Trigonometric Series", *American Journal of Applied Sciences* 13 (12), 2016, 1442 to 1451, https://doi.org/10.3844/ajassp.2016.1442.1451: the converged λ, beside Young's and Leissa's.
- Abaqus Benchmarks Guide (2016), section 4.4.5, "FV16: Cantilevered thin square plate", which states the same plate and lists its own shell elements' results on the benchmark's meshes, 0.418 and 0.419 Hz for the first mode with its S8R5; a copy is at https://ceae-server.colorado.edu/v2016/books/bmk/ch04s04anf20.html.
- Altair OptiStruct Verification Problems, OS-V:0430, the same benchmark.
