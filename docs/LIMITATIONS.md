# Known limitations

This page is for an engineer deciding whether to trust a result from ClearFEA. It states which analyses ClearFEA does not perform, the conditions under which a result can be wrong although the run completes without an error, what ClearFEA does about each condition and what the analyst should do, and the geometry that ClearFEA cannot yet import or mesh.

The figures on this page were obtained with CalculiX 2.21, Gmsh 4.15.2 and OpenCASCADE 8.0.1 (the meshing engine's geometry kernel; Gmsh's own build carries OpenCASCADE 7.8.1), the versions ClearFEA pins. The workbench's Help menu opens this page, and its About box lists those versions with every other piece of software ClearFEA runs on. Read the page beside the verification results: each verification case has a page in the workbench (the start page's Verification tab) with its reference values, ClearFEA's results, the differences and a mesh convergence table, and `docs/VERIFICATION.md` describes every test tier.

ClearFEA is an analysis tool. It reports numerical results for the model as it is set up, the limits the analyst enters and the ratios between them, and never states whether a design is acceptable. A result is only as good as the model behind it: check every result that matters against a hand calculation, a refined mesh, or both.

Rows marked **(19.4)** are the conditions that section 19.4 of the specification (`docs/SPEC.md`) requires this page to state; the others were found while ClearFEA was built and tested.

## 1. What ClearFEA does not analyse

ClearFEA never returns a result of an analysis type it does not offer, but a model whose behaviour depends on one of the following is outside what its results can represent.

- **Four analysis types, all linear.** Linear static (small displacements, linear elastic isotropic materials, load cases combined by linear superposition of their results), steady-state thermal, thermal stress (a static analysis under a temperature field that is either solved first in a steady-state thermal step or given by a formula) and modal (undamped natural frequencies and mode shapes of the bodies as supported).
- **No contact.** Bodies are bonded where their faces coincide within the bond detection tolerance (0.1 mm, or 0.5 % of the model's diagonal on a model under 20 mm across, unless bonds are detected again with another value), unless the bond is removed. A bond is a tied connection: no sliding, no separation and no friction. Bodies that are not bonded transfer neither load nor heat to each other. CalculiX's no-separation contact is not offered until it has been validated **(19.4)**.
- **No geometric or material nonlinearity.** No plasticity or other nonlinear material behaviour, no large-displacement analysis, no buckling analysis (so the sensitivity of a buckling step to its shift value does not arise **(19.4)**) and no bolt pretension. A stress above the material's yield strength is reported as the linear elastic value it is.
- **No transient or dynamic response analysis.** No transient heat transfer, no harmonic (forced) response, no random vibration and no fatigue assessment.
- **Solid elements only.** No shell and no beam elements: every body is meshed with solid elements, so CalculiX's expansion of shell elements into solid elements, and its limitations, are never used **(19.4)**. A thin wall is modelled as a solid a few elements thick (section 2.3).
- **Materials.** Linear elastic and isotropic. A property may be temperature-dependent in a steady-state thermal or a thermal stress analysis (section 2.2).
- **Radiation to ambient only.** A radiating face exchanges heat with surroundings at a single ambient temperature. There is no surface-to-surface radiation between faces of the model (no view factors).
- **No verdicts.** The workbench and the report contain no "pass", "fail" or design code check: the safety factor tool relates the computed stress to the limit the analyst enters, and the engineering judgement stays with the analyst.

## 2. Results that can be wrong although the run completes

Each table gives the condition, what can be wrong, what ClearFEA does about it today, and what to do. A Warning before a run is counted in the Solver panel; Run then opens one dialog that lists the words of every Warning, and the run is queued only once they are accepted there. The run records the words of each Warning accepted.

### 2.1 Stresses

| Condition | What can be wrong | What ClearFEA does | What to do |
| --- | --- | --- | --- |
| **Nodal-averaged stress against integration-point stress (19.4)** | Contours show stress extrapolated from the integration points of each element to its nodes and averaged over the elements that share each node. In a steep stress gradient (a notch) or at a singularity, the nodal-averaged peak can differ considerably from the stress the elements compute at their integration points | Every stress, strain, safety factor and heat flux contour is labelled as nodal-averaged, and a stress contour shows the maximum at the integration points beside the nodal maximum. A run warns when the two maxima differ by more than 10 % **and** the unaveraged stresses of the individual elements at the nodes round the peak differ from the averaged stress there by more than 5 %. Where a single 20-node hexahedron spans the whole wall thickness at the peak, it warns on the 10 % difference alone | Refine the mesh at the stress peak and run again. A peak that stays the same under refinement is converged; one that keeps increasing is a singularity (below) |
| **Agreement between elements does not prove that the peak is converged** | When the two maxima differ by more than 10 % but the element stresses round the peak agree, the run does not warn: the difference then comes mostly from the distance of the integration points from the surface. Agreement is not convergence: thick-walled cylinders under internal pressure meshed with two or three 20-node hexahedra through the wall gave a peak stress 8 to 11 % below the exact value while the element stresses agreed within 3.6 to 4.8 %, and were not warned | In that case the run's panel (behind the ? mark of its von Mises stress), the legend (behind its ? mark) and the report state that the element stresses agree and that this does not show the mesh is fine enough for the peak | For a stress that the assessment relies on, refine the mesh at the peak and check that the peak does not change |
| **The error estimate is not an error bound** | The error estimate field is CalculiX's own (ERR): the largest difference of the dominant principal stress between the integration points of an element, relative to its largest value in the element, converted to a percentage by an empirical relation for the element type. On an exactly represented bending field it reads 27 % at the peak on 10-node tetrahedra two through the height, 45 % on 20-node hexahedra two through the height, and 30 to 65 % at the neutral axis on every mesh | The field is kept exactly as CalculiX computes it. The run's panel gives its value at the stress peak (Error estimate at peak), with its largest in the model behind the ? mark; the report gives both in a paragraph and leaves the field out of its table of extreme values | Read it as a map of where the stress gradient is steepest, not as the magnitude of the discretisation error. Convergence is shown by mesh refinement, not by this field |
| **Stress singularities** | Under a force applied on an edge or at a vertex, at a sharp re-entrant corner, along the boundary of a fixed face and along the edge of an interface between two materials, linear elasticity gives an unbounded stress: the computed peak increases without limit as the mesh is refined | The comparison of nodal-averaged and integration-point stress above warns at many such locations (in verification case V-01 the corner where the bore meets the fixed end warns, its peak rising from 40.1 to 52.6 MPa between the two meshes). A force on an edge or a vertex is not yet reported as a singular location | Evaluate stresses away from these locations, or model the corner with the fillet radius the part is made with. Never take the peak at a point load or at the boundary of a fixed support as a stress of the part |
| **Too few elements through the thickness of a thin wall** | A wall meshed with one 20-node hexahedron through its thickness gave stresses 3.5 to 8.7 % low on the thick-walled cylinder of verification case V-33; two elements were within 2.1 %, three within 1.0 %. A wall thinner than the tetrahedral element size the mesh settings give there is meshed coarsely, and the quality gate warns of nearly all of its elements | A swept body has two elements through its thickness unless more are set. A body whose narrow gaps were meshed without proximity refinement raises a Warning before the run | Set three or more elements through a wall whose bending stress matters, or refine the wall, and compare the results |
| **A load on an edge or at a vertex of hexahedra with reduced integration** | 20-node hexahedra with reduced integration (C3D20R) can deform in zero-energy (hourglass) modes under a load applied on an edge or at a vertex | A Warning before the run names the body and the load | Set two or more elements through the thickness, full integration (C3D20) for that body, or tetrahedra; or distribute the load over a face |
| **Equivalent strain** | ClearFEA's equivalent strain is the von Mises equivalent strain with an effective Poisson's ratio of 0.5. The "equivalent elastic strain" of other programs uses the material's Poisson's ratio: at ν = 0.3 ClearFEA's value is 0.867 times theirs for the same strain field | The legend and the report name it "Equivalent strain (von Mises, ν′ = 0.5)" | Compare the same definition when checking against another program |

### 2.2 The model as set up

| Condition | What can be wrong | What ClearFEA does | What to do |
| --- | --- | --- | --- |
| **Interfering (overlapping) bodies** | Each body is meshed whole: the common volume is meshed in both bodies, so its stiffness and mass are counted twice, and the bodies are bonded only where their faces coincide, not through the common volume | The geometry check at import names each interfering pair, and a Warning before the run states the consequence. The Fix interferences step subtracts the smaller body from the larger | Remove the interference with that step or in the CAD system, unless it is an interference fit with an overlap smaller than the bond detection tolerance, which is bonded as a fit |
| **A body that intersects itself** (its faces or edges touch or cross where they should not) | The mesh can fail at that place, or have a wrong shape there, and the stresses at the place and close to it can be wrong. Faces or edges that touch at the place are not joined in the mesh and carry no load across it: where the part should be one piece there, its stiffness is too low and its displacements and stresses can be wrong everywhere | The geometry check at import names each place it finds, with the faces, the edges and the coordinates, and the viewer marks it. Start setup and Create simulation ask for the finding to be read and accepted. A body whose meshed volume is more than 0.5 % from its geometry's is refused; a smaller local error is not detected, nor is a place that should be joined. While the part is open, Messages states the finding as a Warning. What was accepted is recorded neither with the run nor in the report. The check has a time limit, and states which bodies it did not reach | Repair the body in the CAD system. Otherwise inspect the mesh at the place, make sure that no load has to cross it, and evaluate stresses away from it |
| **Two identical bodies in the same position** (a body duplicated in place in CAD) | Both are meshed and bonded on every face: the part has twice its stiffness and twice its mass | The geometry check at import names both bodies and states that they are one body present twice, and a Warning before the run states the same. Both offer Suppress body with the duplicate selected. A geometry imported before this check was built keeps its check as recorded ("Bodies 1 and 1 overlap") and receives the same Warning before a run | Suppress the duplicate, or delete it in the CAD system. Fix interferences is not the remedy: the subtraction would leave nothing of one body, and the step says so |
| **Bodies separated by a gap** | Faces further apart than the bond detection tolerance (0.1 mm by default) are not bonded, so neither load nor heat is transferred between them | A body that has no support and is not bonded, directly or through other bodies, to a supported body stops a linear static or thermal stress run with an Error. A body that is supported but was meant to be connected to another is not reported | Review the bonds detected at import. Where parts are meant to be in contact, detect bonds again with a larger tolerance; a tolerance of 1 % of the model's diagonal or more is refused, as it would bond faces of a body's own features |
| **A remote force or moment (19.4)** | CalculiX's distributing coupling has had version-dependent limitations for moments | ClearFEA does not use CalculiX's coupling. It applies the force and moment as the statically equivalent linearly varying traction on the selected faces, integrated to consistent nodal loads, as an area-weighted distributing (deformable) coupling transfers a load; the resultant force and moment are exact. Verification case V-46 (a shaft in torsion under a remote moment) checks it. The loaded faces remain deformable: a rigid (kinematic) coupling is not offered yet | Where the loaded region is rigid in the real assembly, the stress adjacent to it is not that of a rigid attachment |
| **A temperature-dependent material property** | Outside the temperature range of the table the first or last value is used without extrapolation, as CalculiX does. A linear static analysis uses the material's single (constant) value, not the table | Neither is reported | Give table values over the whole temperature range the model reaches. For a linear static analysis with a temperature change, check the constant values |
| **Load cases kept in a thermal stress setup** | A thermal stress setup retains load cases that the analysis does not use | Not reported yet | Use load cases in a linear static analysis |
| **A load combination that reverses a bearing load** | A bearing load applies its pressure distribution only to the half of the cylindrical faces towards which the force acts. With a negative combination factor the same distribution becomes a tension on that half, which a pin cannot apply: on a lug, the maximum von Mises stress was 8 % lower and the maximum principal stress twice as high as in a run with the force direction reversed. Two bearing loads superposed on the same faces are likewise not one bearing load of the resultant force | A Warning before the run | Define a load case with a bearing load whose force acts in the opposite direction, and combine it with a positive factor |
| **A prescribed displacement in a load combination** | A prescribed displacement acts in every load case, so in a combination whose factors do not add up to 1 its faces move that many times as far as entered | A Warning before the run gives the sum of the factors | Make the factors add up to 1, unless the scaled displacement is intended |
| **A model scaled in Prepare** | Locations and mesh sizes defined on the model are scaled with it, but a prescribed displacement and a formula in x, y and z cannot be scaled unambiguously, so they are kept as entered | The mapping report lists every value that was scaled or kept, and the kept values raise a Warning before the run | Check each value the Warning lists |
| **Values entered in the wrong unit** | For example a density entered as a value in kg/m³ with the unit set to t/mm³ | A value outside the usual range of its quantity raises a Warning that names the unit in which the value would be in range; every entered value carries its unit and is converted through a single conversion table; the length unit of the file is read at import, and a file whose unit cannot be determined is refused | Check the overall dimensions reported at import and the Warnings before the run |

### 2.3 The mesh

Every mesh is graded by a quality gate on element metrics. The grade describes the mesh, never the design:

- **FAIL**: at least one element has a Jacobian ratio (the smallest over the largest Jacobian determinant in the element) below 0.025 or a volume of zero or less, that is, an inverted or degenerate element; or the mesh has duplicate nodes within a body or nodes used by no element. A run on such a mesh is refused.
- **WARN**: no failure limit is breached, but at least one element is beyond a warning limit: Jacobian ratio below 0.1; aspect ratio (longest over shortest edge) above 10; smallest corner angle below 5° for a tetrahedron or 10° for a hexahedron; largest corner angle above 170° for a tetrahedron or 160° for a hexahedron; tetrahedron shape factor below 0.0001; or skewness above 0.9. A run is allowed, on the conditions in the table below.
- **PASS**: no element is beyond any of these limits.

| Condition | What can be wrong | What ClearFEA does | What to do |
| --- | --- | --- | --- |
| **Mid-side nodes off curved geometry (19.4)** | A quadratic element whose mid-side nodes are projected onto a curved face can become inverted (a Jacobian determinant of zero or less) or badly distorted | Every mesh is graded by the quality gate, and a run on a mesh graded FAIL is refused. Before grading, the mid-side nodes of elements that would fail are moved with the adjacent faces, or the element edges are straightened. A mesh in which the volume of any body differs from the volume of its geometry by more than 0.5 % is refused | No action, unless the gate grades the mesh WARN (next row) |
| **Elements beyond a warning limit** | Elements of high aspect ratio, extreme corner angles or low Jacobian ratio can give inaccurate stresses where they lie | A run on a mesh in which more than 0.2 % of all elements, or more than 5 % of the elements of one body, are beyond a warning limit requires an acknowledgement. Below those shares none is required: the Quality group of the Mesh tab (Worst elements, Colour by quality) shows where the elements are | Check where these elements lie. If they are in a region where stress is evaluated, refine the mesh there |
| **Hexahedra kept although beyond a warning limit** | The Automatic method keeps the swept hexahedra of a body even where some are beyond a warning limit and a tetrahedral mesh of the body would not have been | The grade and the acknowledgement as above | If those elements lie where stress is evaluated, set the body to tetrahedra and compare |
| **A mesh size smaller than the model's tolerance** | An element smaller than the geometric tolerance stored in the file may not mesh the face it lies on, so the mesh can fail there or not follow the face | A Warning before the run names each such size and the tolerance, from the tolerance row of the geometry check | Use sizes at or above the tolerance, or remove the small edges and faces they were meant for with the healing options Fix small edges and Fix small faces |
| **First-order elements** | Linear (4-node) tetrahedra are much too stiff in bending | They are refused for structural runs. Linear (8-node) hexahedra are not offered | No action |

### 2.4 Natural frequencies

| Condition | What can be wrong | What ClearFEA does | What to do |
| --- | --- | --- | --- |
| **A frequency range** | The eigenvalue solver extracts the requested number of lowest modes and keeps those inside the range. A range that lies wholly above them contains none, and a range that extends beyond the highest extracted mode is covered only up to that mode | The run states when the range may contain more natural frequencies than were found, and ends with an error when none lies inside it | Request enough modes for the highest extracted frequency to exceed the upper bound of the range |
| **Rigid-body modes** | A body without sufficient support has modes at or near 0 Hz, which can be mistaken for elastic modes | The run gives the number of rigid-body modes that the supports leave free and the number of modes found near zero frequency | Check both numbers before reading the first natural frequencies |
| **Participation factors (19.4)** | CalculiX's modal participation factors and effective modal masses have not been verified | They are neither read nor shown | No action |
| **PaStiX in a modal analysis (19.4)** | In ClearFEA's solver benchmark PaStiX ended with a memory error in about one modal run in three | A modal analysis is solved with SPOOLES only; PaStiX and the iterative solvers are refused for it. CalculiX is pinned at version 2.21 | No action |

### 2.5 The solver

| Condition | What can be wrong | What ClearFEA does | What to do |
| --- | --- | --- | --- |
| **SPOOLES on more than one thread (19.4)** | CalculiX's SPOOLES on several threads intermittently returned a wrong solution: results in error by up to 240 % of the largest value in the model | SPOOLES and the iterative solvers always run on one thread | No action |
| **PaStiX results are not bit-for-bit repeatable** | PaStiX, the default solver for static and thermal runs, gives results that differ in their last digits between runs of the same model on larger meshes: by a relative difference of 8e-6 on 73,656 nodes, and on 18 of 544 of CalculiX's own test decks | Every run records its solver and the software versions | Treat differences of that magnitude between two runs of one model as numerical noise |
| **PaStiX fails on an ill-conditioned model** | PaStiX stops on some ill-conditioned systems of equations that SPOOLES solves (one of CalculiX's own test decks) | The run fails, and its Solver log holds the solver's message | Choose SPOOLES as the Equation solver in the Solver panel and run again |

## 3. Geometry that may not import or mesh

### 3.1 How it is measured

Every run of the end-of-milestone checks takes several sets of STEP files through ClearFEA's own import and meshing with the default settings of a new simulation, and compares the outcome of each file with a recorded baseline (`docs/VERIFICATION.md`, "Engine corpus tier" and the sections after it). The generated families and the files from outside the project are stopped after 120 s of import and 300 s of meshing, the pilot models after 600 s of each job; an installation sets its own job time limits (section 4). The figures below are those of the full run of 2026-12-18 ([run 50305769323](https://github.com/Triya-Labs/ClearFEA/actions/runs/50305769323)) with the corrections made since. The Mesh quality column gives the number of meshes with each grade of the quality gate (section 2.3).

| Set | Files | Imported | Meshed | Mesh quality | Outcome of the remainder |
| --- | --- | --- | --- | --- | --- |
| Pilot models: public parts and assemblies from 8 open repositories | 62 | 58 | 54 | 5 PASS, 48 WARN, 1 FAIL | The import of 3 bolted assemblies did not complete in 600 s; 1 file was refused because the faces of a body do not form a closed shell (a gap of 16.8 mm); meshing failed on 3 valid parts, each refused with the location of the failure; 1 was refused because two faces of a body lie on each other along their common edge. A run on the mesh graded FAIL is refused |
| NIST test parts: 11 parts as 33 files exported from several commercial CAD programs | 33 | 32 | 23 | 1 PASS, 22 WARN | 1 file was refused as a tessellated model (triangles only, no exact surfaces); the meshing of 4 was stopped at 300 s (two parts of 500 to 660 faces, 1 m in overall size with features of millimetre size); 4 were refused because the mesh at the default element sizes would exceed the size limit; meshing failed on 1 |
| MFCAD: 200 machined blocks written by OpenCASCADE | 200 | 200 | 200 | 169 PASS, 31 WARN | None |
| The meshing engine's own corpus | 55 | 51 | 49 | 32 PASS, 17 WARN | Every file refused is one made deliberately invalid, and is refused with its cause |
| Generated families: one geometric feature at a time, varied beyond the range a user is expected to bring | 351 | 333 | 300 | 189 PASS, 111 WARN | 312 give the expected outcome, 7 stop at a known limit (3.2), and 32 do not yet give the expected outcome (3.3) |

Of the 295 real files (pilot, NIST and MFCAD), 7 (2.4 %) end at a time limit, and meshing fails on 4 more valid parts (3.7 % together). Every other file that is not meshed is refused with a stated cause. Most real parts mesh with some elements beyond a warning limit (section 2.3).

### 3.2 Known limits

Geometry outside the supported range, refused within seconds with the cause stated.

| Limit | Outside the range | Outcome |
| --- | --- | --- |
| **Sharp apexes** | A solid cone ending in an apex with a half angle below about 40°; a blind hole ending in a conical point with a point angle below about 60° (a twist drill's 118° and a spot drill's 90° are well inside the range) | Meshing is refused as a sharp tip, naming the face and the remedy: truncate the apex with a flat or round it. Some such apexes do mesh |
| **Very small parts** | A part of about 0.15 mm overall size | Meshing is refused. The same part meshes at every overall size from 1 mm to 50 m |

### 3.3 Where meshing fails today

These are not accepted as limits: each is a fault, or a refusal that should state more, recorded for a later correction. Where meshing ends in an internal error, the message reports a fault in ClearFEA, not in the geometry.

| Geometry | Meshes down to | Beyond that |
| --- | --- | --- |
| A small through hole, by its diameter as a fraction of the part's diagonal | 0.22 %, and 0.08 % on a part of 1 m | Refused because the mesh would exceed the size limit, or no mesh within 300 s, depending on the diameter |
| A 100 mm block with a fillet on every edge | A fillet radius of 2.2 mm | From 0.84 mm down, refused because the mesh at the default element sizes would exceed the size limit |
| A solid of revolution whose profile is a spline | | Meshing ends in an internal error |
| A torus approaching a horn torus (major radius equal to the tube radius, so that the central hole closes) | A major radius of 1.01 times the tube radius | No mesh within 300 s |
| A cylindrical pin on a block, or a cone truncated near its apex | A pin of diameter and height seven millionths of the diagonal on a 10 mm part; a truncation radius of 2.6 millionths of the base radius | Meshing ends in an internal error |
| A bar with two through holes, or a bar of star-shaped cross-section, swept by the Automatic method | A length of 22 times the thickness | From 34 times the thickness it is meshed with tetrahedra and the reason is stated; with an element size of one fiftieth of the part it is swept |
| A thin flange adjoining a thicker block, swept | | One element through the thickness of the flange where two were requested |
| Thin-walled ducts of the pilot set | | They mesh with 42 to 54 % of their elements beyond a warning limit, so a run requires the acknowledgement (2.3) |
| Large parts of the pilot and NIST sets (400 to 660 faces, 1 m in overall size with features of millimetre size), and three bolted assemblies of the pilot set | | A mesh that would exceed the size limit at the default element sizes is refused, the meshing of some takes more than 300 s, and the import of the three assemblies did not complete in 600 s (the meshing engine alone imports them in under 3 minutes). Increase the element size, or mesh one part of the assembly |

### 3.4 Faults found and not yet corrected

| Content of the file | What happens | Why it matters |
| --- | --- | --- |
| A body wholly enclosed in another | The import ends in an internal error reported as "a fault in ClearFEA, not in your file" | The message attributes to ClearFEA a model that it should either import or refuse with the cause stated |
| A file with a large stored geometric tolerance (0.3 mm on a 60 mm block, from a vertex 0.3 mm off its edges) | It imports, the tolerance row of the geometry check shows the 0.3 mm, and meshing then ends in an internal error reported as "a fault in ClearFEA, not in your geometry or settings" | The cause is the tolerance stored in the file, while the message advises trying again later |
| Two bodies interfering by half a micrometre | They are bonded and meshed without a fault; the import records them as separated by a gap, and its geometry check does not name them as interfering | The interference is far below any tolerance and does not change a result; only the record is incorrect |

The first two were reproduced on 2026-12-18 with files made for the purpose.

## 4. Model size and run time

The largest model that can be solved, the time a job may run and the storage available to a user are limits of the installation. The figures below are those a new installation starts with. The time limits of imports, preparations, meshes and reports, the longest estimate and the stop time of each run lane, the storage per user and how long raw solver output is kept are settings that whoever operates the installation changes on the Settings tab of the admin dashboard, and a job's disk space is a setting of the compute manager, so a server can differ; the largest model a solver's estimate was measured on and the stop limit's multiple of the estimate are ClearFEA's own. The Usage page shows each user the solver time and the storage used.

**Size.** Meshing is refused, with the reason and what to change, when the mesh would exceed 2,000,000 elements. A run is accepted or refused before anything is queued by its degrees of freedom, not by its element count: the unknowns of its own mesh (3 for each node, 1 in a steady-state thermal run, where a node has a temperature alone), and the memory and time they are estimated to need with the selected solver and the analysis. They must fit the largest solver slot of the server and its longest lane (the times below), and the refusal states how large a model like the refused one may be. The table is for a solid block of 10-node tetrahedra on a server with a solver slot of 17 GB and the default lanes, in degrees of freedom, with about the elements such a block has in brackets:

| Equation solver | Linear static | Steady-state thermal | Modal, 10 modes |
| --- | --- | --- | --- |
| PaStiX (the default) | 650,000 (150,000) | 500,000 (350,000) | Not offered |
| SPOOLES | 380,000 (91,000) | 120,000 (91,000) | 340,000 (81,000) |
| Iterative Cholesky | 1,800,000 (440,000) | 620,000 (440,000) | Not offered |
| Iterative scaling | 1,000,000 (260,000) | 360,000 (260,000) | Not offered |

A thin-walled part of one body needs less memory for each degree of freedom than a solid block, and may have more. A thermal stress run, a run of several load cases, a part of several joined bodies, 20-node hexahedra and more modes need more memory or time for each, and may have fewer. On a server whose solver slots hold less memory, every size limited by memory is smaller. Whatever memory a server has, no run is accepted past the memory of the largest model its solver's estimate was measured on: for a solid block in a linear static run about 710,000 degrees of freedom with PaStiX, 760,000 with SPOOLES and 1,900,000 with the iterative solvers. PaStiX is known to crash on a solid block of about 1,000,000, whatever memory it has. A steady-state thermal run may use 4-node tetrahedra, whose meshes have far fewer nodes for the same number of elements.

**Time.** A job that reaches its time limit is stopped, ends with words that name the limit, and is not tried again:

| Job | Time limit |
| --- | --- |
| Import of a STEP file | 780 s (13 min) |
| Preparation step | 780 s (13 min) |
| Mesh | 1,080 s (18 min) |
| Report | 600 s (10 min) |
| Solve | 3 times the estimated solve time, at least 60 s, and no later than the stop time of the run's lane: 120 s in the quick lane (a run estimated at up to 60 s) and 450 s in the standard lane (up to 300 s); a run estimated at more than 300 s, or needing more memory than the largest Standard slot holds, is refused before it is queued, with the limit and what to change; a run stopped at its lane's stop time with its estimate inside the lane counts no solver time; the multiplier is chosen in the Solver panel, from 0.25 to 20 |

**Storage.** While what a user stores outside the trash is at or over 2 GiB, new STEP uploads, report figures, runs and restores from the trash are refused until space is freed. Raw solver output is removed 14 days after its run ends unless the run is pinned. A job that writes more to its working disk than the slot it runs in holds fails, with words that say so and what to change (a coarser mesh, fewer output requests, fewer load cases or modes).

**The estimate.** The solve time and memory shown before a run are estimates fitted to a benchmark of the solvers on a solid block: the memory on one machine, the time on one solver host with every slot busy. A slender part usually solves faster and in less memory than estimated; a load given by a formula or a bearing load adds time the estimate does not hold. On hardware that differs from the benchmark's host the time can be considerably in error. Fitting the time to the installation's own solver host takes a run of the host benchmark and a refit of the estimator in this repository (`docs/DEPLOYMENT.md` 4.3, `worker/benchmarks/solver/estimator.md`).

## 5. Maintaining this page

This section is for contributors. The page is the advisory page of SPEC 19.4 and 18.6; stating limitations openly is one of the project's commitments (SPEC 1.6 item 5). Its rows were written from `docs/PROGRESS.md`, `docs/SPEC-STATUS.md`, `docs/VERIFICATION.md`, `docs/DECISIONS.md` and the baselines under `verification/`, and from three probe files taken through the import and meshing on commit 7dfcc84; task M24.5 read every row again against the code on 2026-12-20. A change that adds a guard, removes a condition or moves a limit changes its row here in the same pull request. The figures that a setting, a fit or a constant of the code gives (the quality gate's limits, the shares that require an acknowledgement, the stress warning's limits, the bond tolerance, the default time limits and storage, the pinned versions) are held to their sources by `worker/tests/test_limitations_page.py` in `make test`, and the model sizes of section 4 by `apps/web/test/limitationsPage.test.ts`, so a refit of the estimator or a new default fails there until its row is written again. The page is plain Markdown (headings of three levels, paragraphs, lists of one level, tables, bold, inline code and links to https addresses), because other tools read it.

The decision records in `docs/DECISIONS.md` behind the rows:

- Section 2.1: ADR-303 (labelled contours, integration-point maxima, the error estimate), ADR-315 (the second condition of the 10 % warning), ADR-313 (elements through a swept wall).
- Section 2.2: ADR-333 (Fix interferences), ADR-341 (a body present twice), ADR-310 (checks and Warnings before a run), ADR-311 (a scaled model), ADR-317 (load cases and combinations).
- Section 2.3: ADR-232 (the quality gate), ADR-271 and ADR-283 (mid-side nodes), ADR-269 (the volume check), ADR-265 and ADR-266 (the shares that require an acknowledgement), ADR-329 (sizes under the model's tolerance).
- Section 2.4: ADR-312 (the frequency range), ADR-072 (SPOOLES for modal analyses).
- Section 2.5: ADR-048 (SPOOLES on one thread), ADR-282 (CalculiX's own test decks).
- Section 4: ADR-063, ADR-292 and ADR-398 (the size of a model, by degrees of freedom), ADR-345 (the time limits), ADR-322 (the storage limit), ADR-347 (a job's disk space), ADR-087 (the stop limit), ADR-368 (the run lanes).
