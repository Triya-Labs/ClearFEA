# Known limitations

This page is for an engineer deciding whether to trust a result from ClearFEA. It lists the conditions under which a result can be wrong without anything failing, what ClearFEA does about each, and what you should do; then what ClearFEA does not analyse at all, and the geometry it cannot yet import or mesh. It is the advisory page of SPEC 19.4: being honest about limits is one of the project's promises (SPEC 1.6 item 5).

It describes `main` on 2026-12-18 (commit 7dfcc84), with CalculiX 2.21, Gmsh 4.15.2 and OpenCASCADE 8.0.1. This is a first draft: the rest of the launch gate adds to it, and every row is held to the code and the test records it names, not to memory. Read it beside the verification results: each verification case has a page in the workbench (the start page's Verification tab) with its reference values, ClearFEA's results, the differences and a mesh refinement table, and `docs/VERIFICATION.md` describes every test tier.

ClearFEA is an analysis tool. It gives numbers for the model you set up, the limits you entered and the ratios between them, and never says whether a design is acceptable. A result is only as good as the model behind it: check every result that matters against a hand calculation, a refined mesh, or both.

Rows marked **(19.4)** are the conditions the specification itself lists; the others were found while ClearFEA was built and tested.

## 1. What ClearFEA does not analyse

A result is never of a kind ClearFEA does not offer, but a model that needs one of these is outside what any result here can tell you.

- **Four analyses, all linear.** Linear static (small displacements, linear elastic isotropic materials, load cases combined by adding their results), steady-state thermal, thermal stress (the temperatures solved first, or given by a formula, then the stress they cause) and modal (natural frequencies and mode shapes of the bodies as they are held).
- **No contact.** Bodies are bonded where their faces lie on each other within the bond detection tolerance (0.1 mm unless you detect again with another), unless you remove the bond, and bonded fully, with no sliding, separation or friction. Bodies that are not bonded pass no load and no heat to each other. CalculiX's contact without separation is not offered until it has been validated **(19.4)**.
- **Nothing nonlinear.** No plasticity, no large deflection, no buckling (so the behaviour of a buckling step's shift does not arise **(19.4)**), no bolt pretension. A stress above the material's yield strength is reported as the linear elastic number it is.
- **Nothing in time.** No transient heat, no forced or random vibration, no fatigue.
- **Solids only.** No shells and no beams: every body is meshed with solid elements, so CalculiX's expansion of shells into solids, and its limits, are never used **(19.4)**. A thin wall is a solid a few elements thick (section 2.3).
- **Materials.** Linear elastic and isotropic. A property may vary with temperature in a steady-state thermal or a thermal stress analysis (section 2.2).
- **Radiation** goes from each face to surroundings at one temperature; faces do not see each other.
- **No verdicts.** No "pass", "fail" or code check in the workbench or the report: the safety factor tool divides by the limit you enter, and the judgement is yours.

## 2. Results that can be wrong without anything failing

Each table gives the condition, what can be wrong, what ClearFEA does about it today, and what to do.

### 2.1 Stresses

| Condition | What can be wrong | What ClearFEA does | What to do |
| --- | --- | --- | --- |
| **Averaged nodal stress against the stress at the integration points (19.4)** | Contours show stress extrapolated from points inside each element to its nodes and averaged there. Where the stress changes steeply, at a notch or where it is singular, the nodal peak can be far from what the elements compute | Every stress, strain, safety factor and heat flux contour says it is nodal-averaged, and a stress contour shows the largest at the integration points beside the nodal one. A run warns when the two differ by more than 10 % **and** the elements round the peak disagree there by more than 5 % (ADR-303, ADR-315). Where a 20-node hexahedron spans the whole wall at the peak, it warns on the 10 % alone | Refine where the stress peaks and run again. A peak that holds is converged; one that keeps rising is a singularity (below) |
| **Elements that agree do not prove the peak is converged** | When the two maxima differ by more than 10 % but the elements round the peak agree, the run does not warn: the difference is then mostly how deep the integration points lie. Agreement is not convergence: thick tubes under pressure, two or three 20-node hexahedra through the wall, read their peak 8 to 11 % low with the elements agreeing within 3.6 to 4.8 %, and were not warned (ADR-315's second reading) | The Run panel, the legend and the report say, in that case, that the elements agree and that this does not show the mesh is fine enough for the peak | For a stress you will rely on, refine the mesh where it peaks and check that the peak holds |
| **The error estimate is not an error bound** | The error estimate field is CalculiX's own (ERR): the spread of the largest principal stress between an element's points, turned into a percentage by a rule of thumb. On an exactly right bending field it reads 27 % at the peak on 10-node tetrahedra two through the height, 45 % on 20-node hexahedra two through, and 30 to 65 % at the neutral axis on every mesh (ADR-303 item 2) | The field is CalculiX's own, kept as CalculiX computes it; the Run panel gives its value at the stress peak beside its largest, and the report leaves its largest out of its table of extremes | Read it as a map of where the stress changes fastest, not as the size of the error. Convergence is shown by refining, not by this field |
| **Singular stress** | Under a force on an edge or at a point, at a sharp inside corner, along the edge of a fixed face, and where two materials meet, the elastic stress has no finite value: the finer the mesh, the higher the peak | The nodal and integration-point check above warns at many such places (V-01's corner where the bore meets the fixed end warns, its peak rising from 40.1 to 52.6 MPa between its two meshes). Nothing says so for a force on an edge or a vertex yet | Read stresses away from these places, or round the corner as the part is made. Never read a peak at a point load or a fixed edge as a stress of the part |
| **Too few elements through a thin wall** | A wall meshed one 20-node hexahedron thick reads its stresses 3.5 to 8.7 % low on V-33's thick tube; two read within 2.1 %, three within 1.0 % (ADR-313 item 5). A tetrahedral wall thinner than the elements the mesh would put there is meshed coarse, nearly every element warned | A swept body has two elements through its thickness unless you set more. A body whose narrow gaps were meshed without proximity capture is a Warning before the run, which you acknowledge | Set three or more elements through a wall whose bending stress matters, or refine the wall, and compare |
| **A line load or a point on hexahedra with reduced integration** | 20-node hexahedra with reduced integration (C3D20R) can deform in hourglass patterns that carry no stress under a load on an edge or at a point | A Warning before the run names the body and the load, which you acknowledge | Set two or more elements through the thickness, full integration (C3D20) for that body, or tetrahedra; or spread the load over a face |
| **Equivalent strain** | ClearFEA's equivalent strain is the von Mises form with an effective Poisson's ratio of 0.5. Other programs' "equivalent elastic strain" uses the material's ratio: at ν = 0.3 ClearFEA's is 0.867 times it, for the same field | The legend and the report name it "Equivalent strain (von Mises, ν′ = 0.5)" | Compare like with like when you check against another program |

### 2.2 The model you set up

| Condition | What can be wrong | What ClearFEA does | What to do |
| --- | --- | --- | --- |
| **Bodies that cross each other** | Each is meshed whole: the space two bodies share is filled twice and counted twice in the mass, and they are bonded only where their faces touch, not across the shared space | The import's check names each crossing pair, and a Warning before the run says what it means, which you acknowledge. The Fix interferences step subtracts the smaller body from the larger (ADR-333) | Fix the overlap with that step or in your CAD system, unless it is an interference fit thinner than the bond tolerance, which is bonded as a fit |
| **Two identical bodies in the same place** (a body copied onto itself in CAD) | Both are meshed and bonded on every face: the part is twice as stiff and twice as heavy | The import's check names both bodies and says that they are one body twice, and a Warning before the run says so in the same words, which you acknowledge. Both offer Suppress body with the copy picked (ADR-341). A geometry imported before this was built keeps its check as written ("Bodies 1 and 1 overlap"), and the Warning before a run comes for it too | Suppress the copy, or delete it in your CAD system. Fix interferences is not the remedy: nothing of one body would be left, and it says so |
| **Bodies a little apart** | Faces further apart than the bond detection tolerance (0.1 mm by default) are not bonded, so no load or heat passes between them | A body held by no support and bonded to nothing held stops a static or thermal stress run as an Error (ADR-310). A body that is held but meant to be joined to another is not flagged | Review the bonds the import found. Detect them again with a larger tolerance where parts are meant to touch, under 1 % of the model's size |
| **A remote force or moment (19.4)** | CalculiX's distributing coupling has had version-dependent limits on moments | ClearFEA does not use CalculiX's coupling. It writes the force and moment itself as the statically equivalent nodal loads on the faces, spread like a deformable coupling; their sum and moment are exact. V-46 (a shaft in torsion by a remote moment) holds it. The faces deform freely: there is no rigid option yet | Where the loaded region should stay rigid, the stress next to it is not the stress of a rigid attachment |
| **A material property that varies with temperature** | Outside the table's temperatures the first or last value is used, as CalculiX does. A linear static analysis uses the material's single value, not the table | Neither is said | Cover the temperatures the model reaches. For a linear static run with a temperature change, check the single values |
| **Load cases kept in a thermal stress setup** | A thermal stress setup keeps load cases it does not use | Nothing says so yet | Use load cases in a linear static analysis |
| **A load combination that reverses a bearing load** | A bearing load pushes only on the half of its faces its force points to. Taken with a negative factor it pulls on that half, which no pin does: on a lug, the largest von Mises stress came out 8 % low and the largest principal stress twice as high as a run of the force reversed. Two bearing loads added on shared faces are not one bearing load of their summed force either | A Warning before the run, which you acknowledge | Make a load case with a bearing load whose force points the other way, and give it a positive factor |
| **A model scaled in Prepare** | Places and mesh sizes on the model are scaled with it, but a prescribed displacement and a formula in x, y and z cannot be scaled safely, so they stay as typed | The mapping report lists every value it scaled or kept, and the kept ones are a Warning before the run, which you acknowledge (ADR-311) | Check each value the Warning lists |
| **Values in the wrong unit** | A density typed in kg/m³ when t/mm³ was meant, and the like | Values outside their usual range are a Warning that names the unit that would bring them in range; typed values carry their unit and are converted through one table; the file's length unit is read at import, and a file whose unit cannot be read is refused | Read the model's size at import and the Warnings before the run |

### 2.3 The mesh

| Condition | What can be wrong | What ClearFEA does | What to do |
| --- | --- | --- | --- |
| **Mid-side nodes off curved geometry (19.4)** | A quadratic element whose mid-side node is moved onto a curved face can turn inside out or distort | Every mesh is graded on the quality gate, and a run on a mesh with any element the gate fails (its Jacobian test among them) is refused; before that, the curving rule bends or straightens the mid-side nodes of failing elements (ADR-271, ADR-283). A mesh with any body more than 0.5 % off its geometry's volume is refused (ADR-269) | Nothing, unless the gate warns (next row) |
| **Warned elements** | Elements the gate warns of (stretched, flat, badly shaped) can give poor stress where they lie | A run on a mesh with more than 0.2 % of its elements warned, or more than 5 % of one body's, needs your tick (ADR-265, ADR-266). Below those shares nothing is asked: the Mesh tab's Quality view shows where they are | Look where the warned elements lie. If they are where you read stress, refine there |
| **Hexahedra kept with warnings** | The Automatic method keeps a body's swept hexahedra even where the gate warns of them and tetrahedra would have been clean | The warning and its tick as above | Set the body to tetrahedra and compare, if the warned elements lie where you read stress |
| **First-order elements** | Linear tetrahedra are far too stiff in bending | They are refused for structural runs. Linear hexahedra are not offered | Nothing |

### 2.4 Natural frequencies

| Condition | What can be wrong | What ClearFEA does | What to do |
| --- | --- | --- | --- |
| **A frequency range** | The solver finds the lowest modes you ask for and keeps those inside the range. A range above them holds none, and one reaching past them is searched only up to the highest found | The run says when the range may hold more frequencies than it found, and fails when none lies inside (ADR-312) | Ask for enough modes to pass the range's upper bound |
| **Rigid-body modes** | A body held by nothing has modes at or near zero, which can be taken for real ones | The run counts the rigid-body modes the supports leave and those found near zero, and says both | Check the count before reading the first frequencies |
| **Participation factors (19.4)** | CalculiX's participation factors and effective masses are not verified | They are not read or shown | Nothing |
| **PaStiX in a modal analysis (19.4)** | In ClearFEA's solver benchmark PaStiX stopped with a memory error on about one modal run in three (ADR-072) | A modal analysis runs with SPOOLES only; PaStiX and the iterative solvers are refused for it. CalculiX is pinned at 2.21 | Nothing |

### 2.5 The solver

| Condition | What can be wrong | What ClearFEA does | What to do |
| --- | --- | --- | --- |
| **SPOOLES on more than one thread (19.4)** | CalculiX's SPOOLES on several threads now and then returned a wrong answer: decks off by up to 240 % of their largest value (ADR-048) | SPOOLES and the iterative solvers always run on one thread | Nothing |
| **PaStiX does not repeat its last digits** | PaStiX, the default solver for static and thermal runs, gives results that differ in their last digits from run to run on larger meshes: by 8e-6 of the value on 73,656 nodes, and on 18 of 544 of CalculiX's own test decks (ADR-282) | Every run records its solver and versions | Read differences of that size between two runs of one model as noise |
| **PaStiX refuses a badly conditioned model** | PaStiX stops on some badly conditioned decks that SPOOLES solves (one of CalculiX's own test decks, ADR-282) | The run fails, its log holding the solver's words | Choose SPOOLES in the Solver panel and run again |

## 3. Geometry that may not import or mesh

### 3.1 How it is measured

Every run of the end-of-milestone checks takes several sets of STEP files through ClearFEA's own import and mesh at a new simulation's defaults, and holds each file's outcome to a recorded baseline (`docs/VERIFICATION.md`, "Engine corpus tier" and the sections after it). The families and the outside files are stopped after 120 s of import and 300 s of mesh, the pilot models after 600 s of each job; a server's own job limits are its own rule. The records on `main` today, held by the last whole run ([run 50305769323](https://github.com/Triya-Labs/ClearFEA/actions/runs/50305769323), 2026-12-18) and the fixes since:

| Set | Files | Imported | Meshed | Mesh quality | What happened to the rest |
| --- | --- | --- | --- | --- | --- |
| Pilot models: public parts and assemblies from 8 open repositories | 62 | 58 | 54 | 5 PASS, 48 WARN, 1 FAIL | 3 bolted assemblies did not finish importing in 600 s; 1 refused because its faces do not close (a gap of 16.8 mm); 3 valid parts the mesher gave up on, refused with the place it stopped; 1 refused for faces folded onto each other. The FAIL mesh cannot be run |
| NIST test parts: 11 parts as 33 files from several commercial CAD programs | 33 | 32 | 23 | 1 PASS, 22 WARN | 1 refused as triangles only (no exact solid); 4 meshes stopped at 300 s (two parts of 500 to 660 faces, 1 m across with millimetre features); 4 refused as too large at the default sizes; 1 the mesher gave up on |
| MFCAD: 200 machined blocks written by OpenCASCADE | 200 | 200 | 200 | 169 PASS, 31 WARN | None |
| The engine's own corpus | 55 | 51 | 49 | 32 PASS, 17 WARN | Every one refused is a file broken on purpose, refused with its cause |
| Generated families: one shape at a time, taken past what a user should bring | 351 | 333 | 300 | 189 PASS, 111 WARN | 312 do what they should, 7 stop at a known limit (3.2), and 32 do not yet (3.3) |

Of the 295 real files (pilot, NIST and MFCAD), 7 (2.4 %) end at a time limit, and 4 more (3.7 % in all) are valid parts the mesher gave up on. Every other file that does not mesh is refused with a cause it names. Most real parts mesh with some elements warned (section 2.3).

### 3.2 Known limits

Beyond what ClearFEA promises, and refused in seconds with the cause named.

| Limit | Beyond it | What happens |
| --- | --- | --- |
| **Sharp tips** | A solid cone closing in a point with a half angle under about 40°; a blind hole ending in a point under about 60° (a drill's 118° and a spot drill's 90° are far from it) | The mesh is refused as a sharp tip, naming the face and what to do: cut the tip off flat or round it. Some such tips mesh |
| **Very small parts** | A part about 0.15 mm overall | The mesh is refused. The same part meshes at every size from 1 mm to 50 m |

### 3.3 Where meshing stops today

Not accepted as limits: each is a fault or a refusal that should say more, recorded for a later fix.

| Shape | Meshes down to | Then |
| --- | --- | --- |
| A small through hole, as a share of the part's diagonal | 0.22 %, and 0.08 % on a part of 1 m | Refused, too large, or no mesh in 300 s, depending on the size |
| Every edge of a 100 mm block filleted | A radius of 2.2 mm | From 0.84 mm down, refused as too large at the default sizes |
| A solid turned from a spline | | The mesh stops as a fault of ClearFEA |
| A torus whose hole has closed (a horn torus) | A ring radius of 1.01 times the tube's | No mesh in 300 s |
| A pin, or a cone cut off near its point | A pin of seven millionths of the diagonal on a 10 mm part; a flat of 2.6 millionths of the base's radius | The mesh stops as a fault of ClearFEA |
| A bar with two holes, or a star, swept under the Automatic method | 22 times as long as thick | From 34 times it keeps tetrahedra and says why; at a size of a 50th of the part it is swept |
| A thin flange beside a thicker block, swept | | One element through the flange where two were asked |
| Thin-walled ducts of the pilot set | | They mesh with 42 to 54 % of their elements warned, so a run asks for the tick (2.3) |
| Large parts of the pilot and NIST sets (400 to 660 faces, 1 m across with millimetre features), and three bolted assemblies of the pilot set | | A mesh too large at the default sizes is refused, some take more than 300 s, and the three assemblies did not import in 600 s (the engine alone imports them in under 3 minutes). Coarsen the mesh, or mesh one part of the assembly |

### 3.4 Faults found and not fixed yet

| What the file holds | What happens | Why it matters |
| --- | --- | --- |
| A body wholly inside another | The import stops as "a fault in ClearFEA, not in your file" | The words blame ClearFEA for a model it should take or refuse with its cause |
| A file whose stored tolerance is large (0.3 mm on a 60 mm block, from a vertex 0.3 mm off its edges) | It imports, the check's tolerance row shows the 0.3 mm, then the mesh stops as "a fault in ClearFEA, not in your geometry or settings" | The cause is the file's own tolerance, while the words send you to try again later |
| Two bodies overlapping by half a micron | Bonded, and meshed clean; the import records them as left apart for a gap and its check does not name them as crossing | The overlap is far below any tolerance and does not change a result; only the record is wrong |

The first two were reproduced on `main` 7dfcc84 on 2026-12-18 with files made for the purpose. A third found then, two identical bodies in the same place, is fixed (2.2, ADR-341).

## 4. Size and time

How large a model a server solves, how long a job may run and how much a user may store are each server's own rule. Within them, the workbench refuses a mesh too large to make, and a run whose mesh is over the chosen solver's element limit before it is queued, and says which limit and what to change. The solve time shown before a run is an estimate fitted on a benchmark of the solvers; on a machine unlike the benchmark's it can be well off (its refit on a solver host's own measures is a later task, M23.3).

## 5. Keeping this page

This first draft was written from `docs/PROGRESS.md`, `docs/SPEC-STATUS.md`, `docs/VERIFICATION.md`, `docs/DECISIONS.md` and the baselines under `verification/` as they stand on 2026-12-18, and from a run of three probe files through the import and mesh. A change that adds a guard, removes a condition or moves a limit changes its row here in the same pull request. The launch gate's last pass (M24.5) reads every row again against the code, links this page from the workbench's Help menu, and adds the licences of the bundled software in the About box (SPEC 18.6).
