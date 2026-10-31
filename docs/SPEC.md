<!-- docs/SPEC.md: the master product specification for Phase 0 and Phase 1, as received from the maintainer on 2026-10-31.
     Status: intent, not inventory. Where this document and docs/ARCHITECTURE.md disagree about what exists, ARCHITECTURE.md
     describes what is built and this document describes what is wanted; docs/SPEC-STATUS.md maps one to the other.
     Items the specification marks [inferred] or [unverified] are not facts and must be checked before they are built.
     The launch scope and its cut lines are in docs/SAAS-LAUNCH-REPORT.md and docs/PLAN.md. -->

# ClearFEA Phase 0 and 1 Product Specification: Master Development Guide

**Bottom line.** ClearFEA can reach "no major hurdle" parity with SimScale, Ansys Mechanical, SolidWorks Simulation, Fusion and Onshape for the analyses an engineer runs most often, by copying a small, well-documented set of conventions rather than the whole feature surface: a top-to-bottom simulation tree whose nodes must all turn green before a run ([SimScale Platform docs](https://www.simscale.com/docs/platform/)), a one-slider mesh with local refinements and a pre-generation size/cost estimate ([SimScale Meshing overview](https://www.simscale.com/docs/simulation-setup/meshing/)), auto-detected bonded contact as the default for every touching pair ([Ansys Contact Definition](https://ansyshelp.ansys.com/public/Views/Secured/corp/v261/en/wb_sim/ds_Contact_Definition.html)), Ansys-named supports and loads with "Program Controlled" defaults everywhere ([Ansys Step Controls](https://ansyshelp.ansys.com/public/Views/Secured/corp/v261/en/wb_sim/ds_Step_Controls.html)), a Messages pane with Go-To-Object actions ([Ansys Messages window](https://ansyshelp.ansys.com/public/Views/Secured/corp/v252/en/wb_sim/ds_mess_win.html)), and a Fusion-style result-summary table with min/max per quantity ([Fusion 360 Studies Report example](https://fabacademy.org/2023/labs/kochi/students/sreyas-george/assignments/week2/Studies_Report_2023-02-07.html)). The three things no competitor in this class offers, and which this specification therefore treats as Phase 0 must-haves rather than extras, are a structured report with a verification record, ASME VIII-2 Annex 5-A / EN 13445-3 Annex C stress linearisation with odd-point SCLs and user-owned classification (absent even in PrePoMax 3.0 ([PrePoMax](https://prepomax.fs.um.si/version-3-0-0/))), and published per-second machine prices with a pre-run estimate. Everything in this document is split into Must-have (M) and Good-to-have (G) per phase, gated by three complexity levels (L1 designer, L2 analyst, L3 expert) so that simple mode shows an engineer only what Ansys or SimScale would show by default, and advanced mode exposes the CalculiX-specific controls. Where a fact comes from the research notes it is cited inline; where it is an engineering inference or could not be verified it is labelled **[inferred]** or **[unverified]**.

---

## 0. Document control

### 0.1 Purpose

This document is the master product specification for ClearFEA Phase 0 and Phase 1. It is the single reference for the roadmap, the development backlog, the feature list, the UI and UX design, the backend architecture, user management, billing, the operator admin panel, verification and QA. It supersedes narrative notes; when a later design document disagrees with this one, this one wins unless a revision table entry says otherwise.

### 0.2 Scope

In scope: everything a user or operator touches between uploading a STEP file and downloading a report, for the Phase 0 and Phase 1 analysis sets defined in 0.5. Out of scope (deferred to Phase 2 or later, see 1.5 non-goals): dynamics beyond modal frequencies, fatigue, fracture, CFD, topology optimisation, native CAD formats, parametric CAD links, and SOC 2 attestation.

### 0.3 How to use this document

| Reader | Read first | Then |
|---|---|---|
| Developer (solo) | Section 20 feature matrix and build order | The section for the feature being built; Section 17 for backend contracts |
| UI/UX design | Sections 1, 13, then 3, 4, 7, 8, 9, 11 (per-panel conventions) | Section 0.6 for which controls appear at which level |
| Verification/QA | Sections 19, 10.5, 2 (validation checks per analysis) | Section 12.6 (verification record in the report) |
| Enterprise evaluator / beta reviewer | Sections 1, 12, 14, 18 | Section 21 open questions |

Each feature row carries: **Phase** (0, 1 or 2), **M/G** (Must-have or Good-to-have), **Level** (L1/L2/L3 exposure), and where relevant the solver keyword generated. "Must-have" is defined by the least-friction criterion in 1.3: an engineer used to a popular FEA platform must be able to perform that analysis without a workaround, a support ticket or a hand-edited deck.

### 0.4 Glossary

| Term | Meaning in this document |
|---|---|
| Project | Container owned by a user or org; holds geometries, simulations and runs |
| Geometry | Immutable uploaded STEP (or later IGES/STL) with its healed B-rep and tessellation |
| Simulation | Mutable setup (analysis type, mesh settings, materials, connections, BCs, loads, solver settings) referencing one geometry |
| Run | Immutable snapshot of a simulation at submit time plus mesh, deck, log, results, metering |
| Saved selection | Named set of faces/edges/bodies/vertices, stored with topological reference plus geometric fingerprint |
| Tree | The left-hand simulation tree; every node carries a status mark |
| Status mark | Icon on a tree node: complete, missing input, optional, error, suppressed |
| Deck | The CalculiX `.inp` file generated by the platform for a run |
| SCL | Stress classification line for linearisation |
| M / G | Must-have / Good-to-have |
| L1 / L2 / L3 | Complexity level: designer / analyst / expert (0.6) |
| Program Controlled | A setting whose value the platform chooses; shown read-only at L1 |

### 0.5 Phase definitions (agreed; not changed by this document)

| Phase | Analyses | Elements | Connections | Platform |
|---|---|---|---|---|
| **Phase 0** (private beta → public release) | Linear static; modal (frequencies only, no participation factors until verified); steady-state thermal; thermal stress | Solid tet10 only (C3D10); C3D4 blocked for structural runs | Bonded multi-body via auto-detected `*TIE` with review list | STEP-only input; auto tet10 (Gmsh/Netgen) with local refinement; pre-run size/cost estimate; per-field units with project default; materials library + custom temperature-dependent materials; project → simulations → runs with frozen snapshots; per-second billing on published machine sizes; failed runs paid by cause; free private Community tier (100k-node cap, Hetzner box); structured PDF/Word report with selectable sections, title block and logo; "analysis tool, no compliance verdict"; verification record in every report; nightly verification suite through the full platform path; stress linearisation (ASME VIII-2 Part 5 / EN 13445) in the public release; Cloudflare front + one fresh VM per paid job; solver version pinned per run; live log; cancel; per-run stop limit; standard tier about 1M tet10 on the direct solver |
| **Phase 1** | Contact (bonded auto-detect, frictionless, frictional, no-separation); elastic-plastic; large deformation (NLGEOM); linear buckling with guards (unit load, ≥5 modes); shells and beams routed to Code_Aster | Swept hex20 for thin/extruded/revolved bodies + tet10 elsewhere (no pyramids to CalculiX); Code_Aster shell/beam elements | Frictionless/frictional contact, bolt pretension, remote points/couplings, springs | Convergence helper (3-size runs); templates (nozzle, lug, saddle); Python API + MCP server; teams; real payments (Pro/Team) |
| **Phase 2+** | Harmonic, transient, seismic response spectrum, fatigue, creep, fracture, CFD-CHT | Hex-dominant with pyramids (Code_Aster), solid-shell | Mortar contact, thermal contact conductance, compression-only support | SAML/SCIM, SOC 2, spot economy tier, parametric sweeps |

One agreed Phase 1 item is flagged here rather than silently accepted: "no-separation" contact has no exact CalculiX law; the research found only candidate implementations (`PRESSURE-OVERCLOSURE=TIED` or a linear law with a tension cut-off) that must be validated before the feature is labelled Must-have ([CalculiX face-to-face contact](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node112.html)). It is carried in Phase 1 as Good-to-have pending validation (see 7.3).

### 0.6 Complexity levels used to gate UI exposure

The whole UI has two modes, **Simple** (shows L1 controls) and **Advanced** (shows L1 + L2 + L3). The mode is a per-user preference with a per-simulation override, and any node whose L2/L3 setting has been changed from its default shows a small "advanced settings changed" badge even in Simple mode so that nothing is hidden from a reviewer.

| Level | Persona | What is exposed | Design rule |
|---|---|---|---|
| **L1 Designer** | Mechanical designer who runs a check before releasing a drawing; SolidWorks Simulation / Fusion / Onshape habits | Analysis type, geometry, material pick, fineness slider, Fixed/Force/Pressure/Gravity, Run, von Mises/displacement/safety factor | Every L1 control has a default that produces a valid run; no CalculiX names anywhere; one screen per tree node |
| **L2 Analyst** | FEA analyst used to Ansys Mechanical / SimScale | Local mesh sizing, element order, all supports and loads, contact settings, solver type, output requests, SCL tool, probes, report sections | Ansys vocabulary ("Frictionless Support", "Remote Force", "Program Controlled"); worksheet views; tabular data |
| **L3 Expert** | CalculiX/Code_Aster user, consultant, verification engineer | Generated keywords shown next to each setting, `*CONTROLS` constants, contact stiffness factor, `*TIE` tolerance, thread counts, deck preview and download, raw `.frd/.dat`, unaveraged results | Everything the deck does is visible; nothing is editable in the deck itself on the hosted service (bring-your-own-deck is a separate Phase 1 paid job type) |

---

## 1. Product overview, personas, UX principles and non-goals

### 1.1 Product statement

ClearFEA is an AGPL v3, browser-based FEA workbench on CalculiX (Code_Aster later) that gives an engineer the SimScale-style loop of upload → check → set up → mesh → run → post-process → report, with three additions aimed at enterprise acceptance: a verification record and public dossier stamped on every report, code-oriented post-processing (stress linearisation and classification as reference only), and transparent per-second pricing with self-hosting as a first-class option. The commercial logic behind these choices (2.5–3× markup floor, Community tier on one flat-rate box, pressure-vessel engineers first) is set out in the earlier roadmap report and is not repeated here.

### 1.2 Personas

| Persona | Typical task | Tools they come from | Friction they will not tolerate | Level |
|---|---|---|---|---|
| **Pressure-vessel / static-equipment engineer (EPC, fabricator, freelancer)** | Nozzle-on-shell, lug, saddle, flange: linear static with pressure + nozzle loads, SCL linearisation, thermal stress; later bolt pretension and elastic-plastic | PV-Elite, COMPRESS, Nozzle-FEM, Ansys Mechanical | Any SCL tool that does not give membrane/bending/peak at both ends with odd-point sampling; a report an Authorized Inspector cannot read; a free tier that makes client geometry public | L2 |
| **Machine designer** | Bracket, frame, shaft, housing: static, modal, maybe contact | SolidWorks Simulation, Fusion, Onshape | More than five clicks from STEP to von Mises; needing to name element types; a mesh that fails without saying which face | L1 |
| **Freelance FEA analyst / small consultancy** | Client jobs of all four Phase 0 types; wants decks, raw results and reproducibility | Ansys, Abaqus, PrePoMax | Hidden solver settings; no deck download; no API; opaque credits | L2/L3 |
| **Student / researcher / teacher** | Course exercises, thesis models under the free cap | Ansys Student, FreeCAD FEM, PrePoMax | Public-only projects; quota surprises; no explanation of what the solver did | L1/L2 |
| **Enterprise reviewer (EPC checker, AI, class surveyor)** | Reads the report, checks inputs, mesh justification, equilibrium, software version, assumptions | Vendor reports, hand calcs, NAFEMS checklists | A report without software version, material source, load-case table, reaction balance or mesh evidence ([NAFEMS India webinar](https://www.nafems.org/downloads/india/webinar/mar_10/accepted_fe_practices_nafems_india.pdf)) | Reads L2 output |

### 1.3 UX principles (the least-friction criteria)

1. **All-green-before-run.** The tree is set up top to bottom; each node carries a status mark; the Run button is enabled only when every required node is complete. This is SimScale's documented gate ("a run can start only when every node is green") ([SimScale Platform docs](https://www.simscale.com/docs/platform/)) and matches Ansys's Underdefined / Error / Ok symbols ([Ansys Outline conventions](https://ansyshelp.ansys.com/public/Views/Secured/corp/v261/en/wb_sim/ds_Outline_Conventions.html)).
2. **Defaults that run.** Every setting has a Program-Controlled default; a Phase 0 linear static needs only geometry, one material, one support and one load. CalculiX's own convergence and incrementation constants (Rn=0.005, 16 iterations, 5 cutbacks) are sensible out of the box and are not exposed at L1/L2 ([ccx *CONTROLS](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node179.html)).
3. **Ansys vocabulary, SimScale layout.** Supports, loads and results use Ansys Mechanical names because that is the vocabulary most analysts share; the layout is SimScale's web workbench (tree, floating settings panel, central viewer, job panel).
4. **Entity-anchored messages.** Every error or warning names the body, face or node set, highlights it in the viewer and offers an action, never a kernel status code. Ansys's Messages window with Go To Object and Show Problematic Geometry is the model ([Ansys Messages window](https://ansyshelp.ansys.com/public/Views/Secured/corp/v252/en/wb_sim/ds_mess_win.html)).
5. **Enter saves, Esc discards, navigation autosaves.** The settings-panel contract is exactly SimScale's ([SimScale Platform docs](https://www.simscale.com/docs/platform/)).
6. **Units on every field.** Each numeric field shows its unit with a per-field dropdown and a project default; the deck is always written in one consistent system (see 6.5).
7. **Nothing hidden from the reviewer.** The deck, solver version, mesh statistics, warnings and verification record are always downloadable and always in the report. Simple mode hides controls, never evidence.
8. **Pay-by-cause and estimate-first.** Every run shows an estimate before submission and a live cost during the run; platform-caused failures are not charged ([SimScale KB: Core hours deducted](https://www.simscale.com/knowledge-base/core-hours-deducted/)).
9. **Honest results.** Averaged versus integration-point stresses, the error estimate map and convergence evidence are first-class, because the most likely wrong answers come from mesh and platform choices, not the solver.

### 1.4 Validation philosophy

Validation runs at three moments: on edit (field-level, immediate), on tree-node save (node-level, status mark), and pre-run (model-level checklist, Section 10.5). Pre-run checks are free and never consume quota. A failed check produces a Messages-pane entry with severity (Error blocks the run, Warning allows it with an acknowledgement, Info is silent).

### 1.5 Non-goals per phase

| Phase | Explicit non-goals |
|---|---|
| **0** | Native CAD formats (SolidWorks, NX, Creo, CATIA); IGES and STL (G, may slip in); mid-surfacing; shells and beams; any contact other than bonded tie; participation factors / effective mass; linear buckling; unaveraged element-nodal results; public API; teams/orgs; SAML; a chat agent; an in-browser CAD editor beyond split/scale/transform/delete |
| **1** | Mortar contact in the UI; thermal contact conductance; compression-only support (G at best); automatic mid-surface extraction (no mature open-source tool exists per the roadmap report); fully automatic all-hex meshing of arbitrary CAD; pyramids to CalculiX; harmonic/transient dynamics; fatigue; SCIM; SOC 2 attestation |
| **Any** | Compliance verdicts (pass/fail against ASME/EN limits); ITAR-hosted data; running user-supplied executables or user subroutines on the hosted service |

---

## 2. Analysis types

### 2.1 Common structure

Every simulation has exactly one analysis type chosen at creation (SimScale pattern: "Create Simulation" → pick type → tree appears ([SimScale Simulation Setup](https://www.simscale.com/docs/simulation-setup/))). Changing the type later keeps compatible settings (SimScale Workbench 2.0 behaviour ([SimScale Workbench 2.0 blog](https://www.simscale.com/blog/simscale-workbench-2-0/))) and flags incompatible nodes. The tree only shows nodes relevant to the chosen type.

Tree order (Phase 0, structural): Analysis settings → Geometry → Saved selections → Connections → Mesh → Materials → Supports → Loads → Solver → Output requests → Runs. Thermal replaces Supports/Loads with Thermal conditions. Phase 1 adds Contacts under Connections, Load steps under Analysis settings, and Coordinate systems under Geometry.

### 2.2 Per-analysis specification

#### 2.2.1 Linear static (Phase 0, M)

| Item | Specification |
|---|---|
| Purpose | Small-displacement, linear-elastic stress and deflection under static loads |
| L1 settings | None beyond geometry/material/supports/loads. "Large deflection: Off" shown read-only |
| L2 settings | Solver type (Program Controlled → direct; Direct; Iterative for very large models); Weak springs (Off default, see 7.6); Output requests (stress, strain, reaction, error estimate) |
| L3 settings | `SOLVER=` explicit (PARDISO / PASTIX / SPOOLES / ITERATIVE CHOLESKY); thread counts; `*EL PRINT` integration-point output toggle |
| Deck generated | `*STEP` + `*STATIC[,SOLVER=…]` with no data line (linear step, period 1, no iteration); loads ramp linearly by default ([ccx *STATIC](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node243.html)); `*NODE FILE` U, RF; `*EL FILE` S, E, ERR; `*NODE PRINT,TOTALS=ONLY` RF per support set for the reaction balance ([ccx *NODE PRINT](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node226.html)) |
| Validation | ≥1 support, ≥1 load; every body has E and ν; ρ present if gravity/acceleration/rotation used; free-body check per connected component; rigid-body-mode check (see 10.5); SPC/tie conflicts; C3D4 blocked |
| Results | Total/X/Y/Z displacement; von Mises, Tresca/intensity, principal, max shear, components (global or cylindrical CS); strains; reaction forces per support; ERR error estimate; safety factor; SCL linearisation |
| Confidence | High: CalculiX C3D10 matched Abaqus on the same mesh and converged to ≈0.1% of NAFEMS LE10 (roadmap report) |

#### 2.2.2 Modal (Phase 0, M; frequencies only)

| Item | Specification |
|---|---|
| L1 settings | Number of modes (default 6, matching Ansys "Max Modes to Find" ([Ansys Modal Options](https://ansyshelp.ansys.com/public/Views/Secured/corp/v261/en/wb_sim/ds_options_modal.html))) |
| L2 settings | Frequency range (lower/upper bound; off by default, mirrors Ansys "Limit Search Range = No"); pre-stressed modal (G, Phase 1: requires a preceding static step) |
| L3 settings | Solver choice; `STORAGE=YES` for later modal dynamics (hidden until Phase 2) |
| Deck generated | `*STEP[,PERTURBATION]` + `*FREQUENCY[,SOLVER=…]` with data line "N, fmin, fmax"; eigenfrequencies always written to `.dat` ([ccx *FREQUENCY](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node206.html)); `*NODE FILE` U for mode shapes |
| Validation | ρ on every body ("mass data such as density must be defined" ([Ansys Solver Controls](https://ansyshelp.ansys.com/public/Views/Secured/corp/v261/en/wb_sim/ds_Solver_Controls.html))); loads are ignored with an Info message; supports optional (free-free allowed) but the expected rigid-body mode count is computed from the supports and compared after solve; SPOOLES never above 2 threads for eigen runs (non-deterministic results above that, roadmap report); PaStiX modal only on pinned versions ≥2.19 |
| Results | Frequency table with mode number, frequency, and the rigid-mode count check; mode-shape contours and animation; **no participation factors or effective mass in Phase 0** (reported about 3× off in a forum case; roadmap report). The `.dat` block is parsed and stored but hidden behind a feature flag until verified against a closed-form case |
| Confidence | Medium–high (shell modal within 0.5–2.2% of Abaqus; no public CalculiX FV52 result yet; ClearFEA publishes one) |

#### 2.2.3 Steady-state thermal (Phase 0, M)

| Item | Specification |
|---|---|
| L1 settings | None; Temperature, Convection, Heat flux, Internal heat generation conditions |
| L2 settings | Radiation to ambient (G); initial temperature |
| L3 settings | Solver; `DIRECT` incrementation; `*CONTROLS` |
| Deck generated | `*STEP` + `*HEAT TRANSFER,STEADY STATE` (always nonlinear in CalculiX because properties may depend on temperature; loads ramped linearly; without STEADY STATE the step is transient ([ccx *HEAT TRANSFER](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node211.html))); `*BOUNDARY` DOF 11 for temperatures; `*FILM`, `*DFLUX`, `*RADIATE` + `*PHYSICAL CONSTANTS`; `*NODE FILE` NT; `*EL FILE` HFL |
| Validation | k on every body; cp not required; at least one temperature or convection/radiation sink, else "no heat sink: solution unbounded" Error; radiation inputs converted to absolute temperature before writing; `*PHYSICAL CONSTANTS` auto-emitted in the deck unit system ([ccx *RADIATE](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node234.html)) |
| Results | Temperature; heat flux magnitude and components; face heat-flow statistics (integral of flux over a face) |
| Confidence | High (0% temperature, 1.8% flux vs Abaqus on the same mesh, roadmap report) |

#### 2.2.4 Thermal stress (Phase 0, M)

| Item | Specification |
|---|---|
| Definition | Sequential coupling: a steady thermal solve on the same tet10 mesh, then a linear static solve with the nodal temperature field imported. Same mesh for both steps avoids interpolation (roadmap report). A single "Thermal stress" simulation holds both sets of conditions and produces one run with two steps |
| L1 settings | Reference (zero-strain) temperature; uniform temperature shortcut ("Thermal condition") when no thermal solve is wanted |
| L2 settings | Choose "from thermal step" or "imported from another run" (G); structural supports/loads as in linear static |
| Deck generated | Step 1: `*HEAT TRANSFER,STEADY STATE` as 2.2.3 with `*NODE FILE` NT. Step 2: `*STATIC` with `*TEMPERATURE` node-wise values from the thermal result; `*EXPANSION,ZERO=T_ref` on every material ([ccx *EXPANSION](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node201.html)); `*INITIAL CONDITIONS,TYPE=TEMPERATURE` = T_ref. The `*TEMPERATURE,FILE=` import form exists in newer manuals but is **[unverified]** against 2.22/2.23; the node-wise table is the safe path ([ccx *TEMPERATURE](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node250.html)) |
| Validation | α and reference temperature on every body; k for the thermal step; `*TEMPERATURE` never written inside the thermal step (manual rule); warn if T_ref differs from the thermal initial temperature |
| Results | All of 2.2.1 plus temperature, thermal strain, mechanical strain (ME = total − thermal ([ccx *EL PRINT](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node197.html))) |
| Confidence | High–medium: no public CalculiX LE11 yet; tolerance ±3% declared on LE11 |

#### 2.2.5 Nonlinear static: contact, plasticity, large deformation (Phase 1, M)

| Item | Specification |
|---|---|
| L1 settings | "Large deflection: On/Off" (Ansys name); contact types chosen per pair in Connections |
| L2 settings | Auto time stepping with Initial/Minimum/Maximum substeps (Ansys names: defaults 1/1/10 for nonlinear static ([Ansys Step Controls](https://ansyshelp.ansys.com/public/Views/Secured/corp/v261/en/wb_sim/ds_Step_Controls.html))); Max increments; Load steps worksheet; Stabilization (G) |
| L3 settings | `*CONTROLS` IC (max iterations 16), IA (cutbacks 5), Rn (0.005); line search (**[unverified]** in 2.22; exposed only if confirmed); contact stiffness factor |
| Deck generated | `*STEP,NLGEOM[,INC=100]` + `*STATIC` data line "0.1, 1, 1e-5, 1" (≈ Ansys 1/1/10); `*PLASTIC` auto-activates NLGEOM anyway ([ccx *STEP](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node245.html)); `*CONTACT PAIR,TYPE=SURFACE TO SURFACE` + `*SURFACE INTERACTION` per pair; multiple `*STEP` blocks with `OP=MOD` for load steps; `*CONTACT FILE` CDIS, CSTR |
| Validation | Contact runs default NLGEOM off unless large deflection requested (first convergence tip in the manual ([ccx node-to-face contact](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node111.html))); slave mesh at least as fine as master (Warning); quadratic elements with face-to-face only; initial-penetration report; under-constrained bodies held only by contact get a "weak springs / elastic support recommended" Warning |
| Results | All of 2.2.1 plus PEEQ, contact pressure/penetration/slip/status, per-increment convergence chart from `.cvg`, reaction history |
| Failure path | "Did not converge" is a user-fault classification only after the platform confirms the deck was valid; the message quotes the last increment, the residual trend and the three recommended changes (smaller initial increment, lower stiffness factor, add elastic support) |

#### 2.2.6 Linear (eigenvalue) buckling (Phase 1, M with guards)

| Item | Specification |
|---|---|
| L1 settings | Number of buckling modes (default 5, minimum 5 enforced) |
| L2 settings | Pre-stress source (the static loads of this simulation); "Include negative load multiplier" (Program Controlled, mirrors Ansys ([Ansys Buckling Options](https://ansyshelp.ansys.com/public/Views/Secured/corp/v261/en/wb_sim/ds_options_buckling.html))) |
| L3 settings | Accuracy (default 0.01), Lanczos vectors (default 4× eigenvalues), max iterations (1000) ([ccx *BUCKLE](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node167.html)) |
| Deck generated | Step 1: `*STATIC` with a **unit-scaled reference load**; Step 2: `*STEP,PERTURBATION` + `*BUCKLE` with the same loads re-emitted (CalculiX removes earlier loads at the start of the perturbation step and scales only loads declared inside it — this differs from Ansys "Keep Pre-Stress Load-Pattern" and the platform hides the difference by re-emitting automatically) |
| Guards (agreed) | Unit reference load so the multiplier is the load factor directly; ≥5 modes; warn when the lowest factor is near the shift (post-2.16 shift behaviour reported in the roadmap report); never SPOOLES above 2 threads; only stress stiffness is included, not large-deformation stiffness (manual) |
| Results | Load-multiplier table (mode, factor, sign), mode shapes; report states "elastic eigenvalue buckling; no imperfection or plasticity" |

#### 2.2.7 Shells and beams via Code_Aster (Phase 1, M for routing; element details in Section 5)

Surface bodies and line bodies in the geometry route the whole simulation to Code_Aster. The Code_Aster command mapping in the research notes could not be verified against the U-docs (code-aster.org was unreachable); the mapping is recorded in 2.4 as **[unverified]** and must be validated before implementation. Mixed shell + solid in one model is deferred until Code_Aster v17 shell-to-solid coupling is re-checked (roadmap report).

### 2.3 Settings exposure summary

| Setting (Ansys name) | L1 | L2 | L3 | CalculiX |
|---|---|---|---|---|
| Analysis type | ✓ | ✓ | ✓ | `*STATIC` / `*FREQUENCY` / `*HEAT TRANSFER,STEADY STATE` / `*BUCKLE` |
| Number of modes | ✓ | ✓ | ✓ | `*FREQUENCY` line 1 |
| Large deflection | read-only Off | ✓ | ✓ | `NLGEOM` |
| Auto time stepping (initial/min/max) | – | ✓ | ✓ | `*STATIC` data line |
| Max increments | – | ✓ | ✓ | `INC=` |
| Solver type (Program Controlled/Direct/Iterative) | – | ✓ | ✓ | `SOLVER=` |
| Max iterations, cutbacks, residual tolerance | – | – | ✓ | `*CONTROLS` |
| Threads | – | – | ✓ (read-only recommendation) | `OMP_NUM_THREADS`, `CCX_NPROC_*` |
| Output requests | – | ✓ | ✓ | `*NODE FILE`, `*EL FILE`, `*CONTACT FILE`, `*EL PRINT` |
| Keyword preview | – | – | ✓ | deck panel |

### 2.4 Code_Aster route (Phase 1, record of intent; all **[unverified]**)

The notes give a training-knowledge mapping to be checked against U4.44.01, U4.44.11, U4.51.01, U4.51.03, U4.52.02, U4.44.02 and U4.43.01: supports → `AFFE_CHAR_MECA(DDL_IMPO)`, symmetry → `FACE_IMPO(DNOR=0)`, pressure → `PRES_REP`, gravity → `PESANTEUR`, bonded → `LIAISON_MAIL`, RBE3 → `LIAISON_RBE3`, contact → `DEFI_CONTACT`, linear static → `MECA_STATIQUE`, nonlinear → `STAT_NON_LINE`, modal → `CALC_MODES`, buckling → `CALC_MODES(TYPE_RESU='MODE_FLAMB')`, thermal → `AFFE_CHAR_THER` with `THER_LINEAIRE`, materials → `DEFI_MATERIAU`. What is verified: Code_Aster's `POST_RELEVE_T` provides MOMENT_0/MOMENT_1 linearisation along ordered segments and `MACR_LIGN_COUPE` builds the cut line ([Code_Aster U4.81.21](https://ericca.uqtr.ca/fr14.4/man_u/u4/u4.81.21.pdf); [Code_Aster U4.81.13](https://ericca.uqtr.ca/fr14.4/man_u/u4/u4.81.13.pdf)); official Docker images exist and run via `as_run` with an export file ([codeaster/container](https://github.com/codeaster/container)).

---

## 3. Geometry pipeline

### 3.1 Import

| Feature | Spec | Phase | M/G | Level |
|---|---|---|---|---|
| STEP AP203/AP214/AP242 | Read via OCCT XDE (`STEPCAFControl_Reader`) with names, colours, product structure and validation properties; OCCT 8 reads AP214 (CC2, CD, DIS), AP203 and parts of AP242 ([OCCT STEP user guide](https://occt3d.com/dev/doc/overview/html/occt_user_guides__step.html)) | 0 | M | L1 |
| Zip of STEP files | Each STEP becomes a geometry; one zip = one upload session | 0 | G | L1 |
| Drag-and-drop upload with progress; size limit | Direct-to-R2 presigned PUT (Workers body cap is 100–200 MB on Free/Pro/Business plans ([Workers limits](https://developers.cloudflare.com/workers/platform/limits/))); limits 50 MB Community, 2 GB paid **[inferred]** | 0 | M | L1 |
| Units read from file | OCCT takes length and plane-angle units from the file's `shape_representation`; `xstep.cascade.unit` default MM ([OCCT STEP user guide](https://occt3d.com/dev/doc/overview/html/occt_user_guides__step.html)). UI shows a banner "Model units: mm (from file)" with a Scale escape hatch; SimScale only asks for units on STL ([SimScale CAD Preparation](https://www.simscale.com/docs/cad-preparation/)) | 0 | M | L1 |
| Validation-property cross-check | Compare STEP-declared volume/area/centroid with OCCT-computed values after healing; surface deviations >0.5% as a Warning in the Geometry check panel **[inferred threshold]** | 0 | G | L2 |
| Assembly structure and body naming | Product names → body names; duplicates suffixed; disallowed characters sanitised with a visible warning (Ansys pattern ([Ansys DM Import Options](https://ansyshelp.ansys.com/public/views/secured/corp/v252/en/wb_dm/agpImportAttachSect2.html))); fallback `Body N` | 0 | M | L1 |
| `NS_` name tags → saved selections | Any body/face named `NS_xxx` in CAD becomes a saved selection on upload (SimScale pattern, works with any CAD if names survive STEP ([SimScale: NS_ tags](https://www.simscale.com/knowledge-base/simulation-templates-using-ns_-tags/))) | 0 | M | L2 |
| IGES with stitch tolerance Normal/Loose/User | Ansys defaults 1.0e-4 m / 1.5e-3 m ([Ansys DM Import Options](https://ansyshelp.ansys.com/public/views/secured/corp/v252/en/wb_dm/agpImportAttachSect2.html)) | 1 | G | L2 |
| STL with units prompt and facet split by angle (default 30°) | SimScale facet-split default 30° ([SimScale CAD mode](https://www.simscale.com/docs/cad-preparation/cad-mode/)) | 1 | G | L2 |
| Native CAD formats | Not achievable with an open stack; mitigated by documented STEP export presets per CAD tool and the `NS_` convention | – | Non-goal | – |
| Advanced import options | OCC healing knobs as in Gmsh: `OCCFixDegenerated`, `OCCFixSmallEdges`, `OCCFixSmallFaces`, `OCCSewFaces`, `OCCMakeSolids` (all default 0, `OCCAutoFix` 1 ([Gmsh DefaultOptions.h](https://raw.githubusercontent.com/live-clones/gmsh/master/src/common/DefaultOptions.h))) exposed as toggles | 0 | G | L3 |

### 3.2 Healing and checks

Pipeline on import: STEP shape processing (OCCT applies a ShapeFix sequence after translation by default, precision mode "File" ([OCCT STEP user guide](https://occt3d.com/dev/doc/overview/html/occt_user_guides__step.html))) → per-solid `ShapeFix_Shape` → `BRepCheck`-style validity → sewing for sheet input → `ShapeAnalysis_ShapeTolerance`, `ShapeAnalysis_CheckSmallFace`, `ShapeAnalysis_FreeBounds` for the check report ([OCCT Shape Healing guide](https://occt3d.com/dev/doc/overview/html/occt_user_guides__shape_healing.html)).

**Geometry check panel (Phase 0, M, L1 visible / L2 details).** One row per body, click-to-highlight, modelled on SimScale's fault list that disables "Create Simulation" until fixed ([SimScale blog: CAD faults](https://www.simscale.com/blog/cad-faults-automatic-core-choice/)) and PrePoMax's Analyze tool (short edges, close edges, small faces, vertex angles ([PrePoMax v2.6.0 manual](https://prepomax.fs.um.si/wp-content/uploads/2026/09/PrePoMax-v2.6.0-manual.pdf))):

| Check | Default threshold | Severity | Action offered |
|---|---|---|---|
| Invalid shape (BRepCheck) | – | Error (blocks) | Heal (ShapeFix_Shape); Re-upload |
| Open sheet / free edges | any | Error (blocks in Phase 0; sheets allowed in Phase 1 shell route) | Sew & close; Convert to shell (Phase 1) |
| Small edges | < 0.1% of bbox diagonal **[inferred]** | Warning | Drop small edges (ShapeFix_Wireframe) |
| Small / sliver faces | area < 1e-6 × bbox² **[inferred]** | Warning | Remove spot/strip faces (ShapeFix_FixSmallFace) |
| Model tolerance | max tolerance stored; warn at mesh time if element size < tolerance (SimScale's documented failure mode ([SimScale: find CAD faults](https://www.simscale.com/knowledge-base/how-to-find-faults-in-the-cad-model-2/))) | Warning | – |
| Interferences between bodies | any overlap | Warning | Fix interferences (subtract smaller from larger, then re-check — SimScale behaviour ([SimScale CAD mode](https://www.simscale.com/docs/cad-preparation/cad-mode/))) |
| Gaps between bodies | user max distance (default 0.1 mm) | Info/Warning | Highlight; Move face (Phase 1) |
| Validation-property mismatch | >0.5% | Warning | – |

Every auto-fix shows before/after counts and is undoable. Blocking only on invalid shapes and open sheets follows the vendor consensus that small faces and interferences are mesh-time problems, not import blockers.

### 3.3 Preprocessing operations

| Operation | Spec | Phase | M/G | Level |
|---|---|---|---|---|
| Body list | Solid vs sheet icons; rename (F2); colour; transparency; hide/show/isolate/show-all; suppress (excluded from mesh and solve); per-body material; volume/mass/CoM/bbox readout | 0 | M | L1 |
| Selection filter toolbar | Body/Face/Edge/Vertex (+Node after meshing); Ctrl+B/F/E/P and keys 1–4; mode auto-picked when only one applies (SimScale) | 0 | M | L1 |
| Box select with direction semantics | Left→right fully enclosed, right→left touched ([SimScale selection tips](https://www.simscale.com/knowledge-base/selection-via-the-viewer-tips-tricks/)); Shift adds, Ctrl removes (PrePoMax) | 0 | M | L1 |
| Expand selection | By tangent angle (default limit configurable), same area, same fillet radius (SimScale); Extend to Adjacent/Limits/Flood Blends (Ansys ([Ansys DM Extend Selection](https://ansyshelp.ansys.com/public/Views/Secured/corp/v252/en/wb_dm/agpextendselection.html))) | 0 | M | L2 |
| Invert; Select other (occluded faces) | SimScale conventions | 0 | M | L2 |
| Saved selections panel | Name, type, count, area/length readout (Ansys shows Surface Area / Length read-only ([Ansys Named Selections object reference](https://ansyshelp.ansys.com/public/Views/Secured/corp/v242/en/mech_obj/ds_Named_Selections_o_r.html))); Type statistic Manual/Imported; used as first-class scoping everywhere | 0 | M | L1 |
| Criteria (worksheet) selections | Size, Type, Location X/Y/Z, Radius, Shared Across Bodies with Equal/Range/Smallest/Largest operators, Generate on Refresh ([Ansys NS worksheet criteria](https://ansyshelp.ansys.com/public/Views/Secured/corp/v252/en/wb_sim/ds_NS_Criteria.html)) | 1 | G | L2 |
| Split body by plane (symmetry) | Position + normal; keep one or both sides (SimScale Split) | 0 | M | L1 |
| Imprint between touching bodies | Automatic on import with tolerance (default 0.1 mm, SpaceClaim's default ([Ansys forum: imprinting](https://innovationspace.ansys.com/forum/?p=47057))); reports "n interfaces found"; without imprint a face touching two bodies gives partial interfaces ([SimScale: what does imprint do](https://www.simscale.com/knowledge-base/what-does-imprint-do/)); implemented with OCCT General Fuse / Gmsh `occ.fragment` | 0 | M | L2 (auto at L1) |
| Share topology (merge to one part, conformal mesh) | Per group opt-in; Ansys users want it when bonded-contact element counts explode ([Ansys forum: share topology](https://innovationspace.ansys.com/forum/?p=164304)); PrePoMax Compound Part requires exact fit ([PrePoMax v2.6.0 manual](https://prepomax.fs.um.si/wp-content/uploads/2026/09/PrePoMax-v2.6.0-manual.pdf)) | 0 | G | L2 |
| Face split for load patches | By plane; by projected circle/rectangle sketch on a face (SolidWorks Split Lines idiom); PrePoMax "split face using two points" | 1 | G (plane split M in 0) | L2 |
| Delete face with Heal / Cap / Leave open | SimScale CAD-mode semantics ([SimScale CAD mode](https://www.simscale.com/docs/cad-preparation/cad-mode/)) | 1 | G | L2 |
| Defeature: remove fillets/chamfers/holes below size | OCCT defeaturing as PrePoMax does; each use replaces geometry (new geometry version) | 1 | G | L2 |
| Simplify to primitive; unify same-domain faces | SimScale Simplify; OCCT `ShapeUpgrade_UnifySameDomain` | 1 | G | L3 |
| Mid-surface extraction | Face-pair offset with thickness carry-over and normal flip (Ansys/Simcenter pattern); no mature open-source automatic tool, so semi-manual (pick face pairs) | 1 | G | L2 |
| Convert solid↔shell; thicken | PrePoMax operations | 1 | G | L2 |
| Local coordinate systems | Rectangular or cylindrical from centre + axis point + plane point (PrePoMax); used by loads, supports, results, SCL hoop direction | 1 | M (needed by cylindrical support/results) | L2 |
| Transform: translate/rotate/scale; Add CAD | SimScale Transform semantics incl. the warning that scaling can invalidate setup | 0 | M (scale) / G (others) | L2 |
| Measure | 1 entity → area/length/radius; 2 entities → min distance + angle, hover line (SimScale) | 0 | M | L1 |
| Mass properties | Per body and total: volume, mass (needs ρ), CoM, bbox, moments of inertia | 0 | M | L1 |

### 3.4 Geometry replace and selection re-mapping

SimScale flags a modified CAD with a warning icon, never auto-updates the simulation, and on Update "swaps the geometry and reports how entities were mapped" ([SimScale CAD mode](https://www.simscale.com/docs/cad-preparation/cad-mode/)); users complained that mesh refinements were dropped on replacement ([SimScale forum: refinements not carried over](https://www.simscale.com/forum/t/mesh-refinements-and-geometry-primitives-for-meshing-are-not-carried-over-when-geometry-changes/85679)). PrePoMax distinguishes ID-based selections (survive when topology is unchanged) from location-based ones ([PrePoMax v2.6.0 manual](https://prepomax.fs.um.si/wp-content/uploads/2026/09/PrePoMax-v2.6.0-manual.pdf)).

**ClearFEA rules (Phase 0, M, L2):**

1. Every assignment stores both a topological reference (body index, face tag) and a geometric fingerprint (face centroid, area, surface type, normal at centroid; body volume and bbox) from day one.
2. "Replace geometry" runs a three-tier matcher: (a) name match (STEP names, `NS_` tags); (b) topology-stable ID match when body/face counts are unchanged; (c) geometric match within tolerance (centroid distance < 1% bbox diagonal and area within 2% **[inferred]**).
3. A mapping report lists every saved selection, BC, load, contact pair and mesh control as Matched / Ambiguous / Unmatched with click-to-highlight; ambiguous items require a click to confirm; unmatched items set their node to "missing input".
4. Mesh controls and contact pairs are carried over, not dropped.
5. "Keep old geometry" is always available; the old geometry version remains in the project.
6. The simulation is never auto-updated; the Geometry node shows the "outdated" mark until the user acts.

### 3.5 Viewer behaviours and hotkeys (Phase 0, M)

| Behaviour | Default | Source of convention |
|---|---|---|
| Orbit / pan / zoom | Left-drag orbit; middle or Ctrl+left pan; wheel zoom to cursor; right-drag zoom | SimScale ([SimScale selection tips](https://www.simscale.com/knowledge-base/selection-via-the-viewer-tips-tricks/)); user preference "CAD-style (middle-drag orbit)" |
| Fit / home | Double-click background, `a`, F7; `h` hide selection | SimScale `a`/`h`; Ansys F7 ([Ansys Mechanical hotkeys](https://ansyshelp.ansys.com/public/Views/Secured/corp/v242/en/wb_sim/ds_shortcut_keys.html)) |
| Views | Orientation cube bottom-right; numpad 0 iso, 1/3/7/9 front/right/left/back, 2/8 bottom/top | Ansys numpad map |
| Hide/isolate/show | F9 hide selected bodies, Ctrl+F9 hide others, Shift+F9 show all; F8/Shift+F8 faces | Ansys |
| Render | F6 cycles shaded-with-edges / shaded / wireframe; per-body transparency | Ansys / PrePoMax |
| Section plane | Axis-aligned or point+normal, cap toggle, draggable | PrePoMax section view; Ansys Section Planes |
| Selection colours | Red selection, blue assigned/master, pink slave | SimScale |
| Hover tooltip | Entity type, name, id, area/length | Ansys Selection Information (I) |
| Box select | `b` toggles; directional semantics | SimScale |
| Axis-locked orbit (hold x/y/z) | G | SimScale |
| Named camera views | G (needed for report figures, see 11.9) | SimScale saved views |

### 3.6 Implementation notes (OCCT / Gmsh)

Geometry service: OCCT via OCP/build123d or a C++ microservice; XDE reader with ReadName/ReadColor/ReadProps per call (the guide recommends per-call `DESTEP_Parameters` for thread safety ([OCCT STEP user guide](https://occt3d.com/dev/doc/overview/html/occt_user_guides__step.html))); tessellation to glTF/binary buffers with a face-tag → triangle-range index for picking (build123d defaults linear deflection 0.001 and angular 0.1 are a starting point; "too small a linear value produces very large meshes" ([build123d import/export](https://build123d.readthedocs.io/en/latest/import_export.html))). Gmsh imports STEP through OpenCASCADE with labels and colours and addresses every entity by (dimension, tag) ([Gmsh reference manual](https://gmsh.info/doc/texinfo/gmsh.html)), which is the stable face-ID scheme; physical groups map saved selections to node/element sets in the deck. STEP parsing runs in a separate short-lived container with a timeout and memory cap ("STEP bomb" defence, Section 18).

---

## 4. Meshing

### 4.1 Auto mode (Phase 0, M, L1)

| Control | Spec | Mapping |
|---|---|---|
| Fineness slider 1–10, default 5 | SimScale's Standard mesher offers fineness 1 (very coarse) to 10 (very fine), default 5 "recommended for a first trial" ([SimScale Standard mesher](https://www.simscale.com/docs/simulation-setup/meshing/standard/)) | Slider → max size as a fraction of bbox diagonal, curvature elements-per-circle and growth, via a lookup calibrated on the verification suite |
| Curvature capture | On by default (Ansys "Capture Curvature" for nonlinear/CFD; SolidWorks blended curvature-based default) | `Mesh.MeshSizeFromCurvature` = elements per 2π ([Gmsh reference manual](https://gmsh.info/doc/texinfo/gmsh.html)) |
| Proximity capture | On; cells across gaps (SimScale Gap Refinement Factor default 0.05; "1.5 gives about 1–2 cells across the minimum gap") | Distance + Threshold fields near close faces **[inferred]** |
| Growth / gradation | Default 1.2–1.22 (SimScale Global Gradation Rate 1.22, range 1–3) | No single Gmsh option; emulated with `MeshSizeExtendFromBoundary` plus Distance/Threshold fields, or Netgen `grading` 0.3 |
| Element order | Quadratic (recommended) / Linear with the manual's own warning that C3D4 is too stiff ([CalculiX C3D4](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node32.html)); Linear is blocked for structural runs and allowed only for pure thermal | `Mesh.ElementOrder = 2`, `Mesh.SecondOrderIncomplete = 1` (**[unverified]** option name), `Mesh.HighOrderOptimize = 2` |
| Small-feature suppression | Default relative to bbox; SimScale "Small Feature Suppression" (0 = resolve all) | OCC fix small edges/faces at import or mesh size floor |

### 4.2 Advanced controls (L2/L3)

| Control | Spec | Phase | M/G |
|---|---|---|---|
| Global max / min size; elements per circle; growth rate; defeature size | Ansys Sizing group with Adaptive Sizing = No shows Growth Rate, Max Size, Defeature Size, Curvature Min Size/Normal Angle, Proximity Min Size/Gap Factor ([Ansys Sizing Group](https://ansyshelp.ansys.com/public/Views/Secured/corp/v252/en/wb_msh/ds_Sizing_Group.html)) | 0 | M |
| Local sizing on body / face / edge / saved selection | Hard (uniform) or soft; finer wins on overlap (SimScale rule) | 0 | M |
| Sphere / box of influence | Gmsh Ball/Box field | 1 | G |
| Refinement by distance levels from a face | SimScale Volume Custom Sizing "Distance" mode | 1 | G |
| Thin-body sweep with N elements through thickness | Ansys Automatic Thin sweep (largest-area face as source; `Sweep Num Divs` for multiple elements through thickness ([Ansys Sweep Method Control](https://ansyshelp.ansys.com/public/Views/Secured/corp/v251/en/wb_msh/ds_sweep_method_option.html))); SimScale Extrusion refinement needs exactly one Start and one End face per volume ([SimScale Standard mesher](https://www.simscale.com/docs/simulation-setup/meshing/standard/)) | 1 | M |
| Sweep on extruded / revolved bodies with automatic source/target detection and manual override | Ansys Src/Trg Automatic / Manual; "Show sweepable bodies" pre-check; fall back to tets with a message (Ansys Fall-Back Mesh Type) | 1 | M |
| Element order per body | Ansys per-Method element order | 1 | G |
| Edge bias; mapped face meshing; inflation layers; MultiZone | CFD-centric or hex-expert | 2 | G |
| Mesh import (UNV/INP/MED) | SimScale allows uploaded meshes but no quality view for them | 2 | G |
| Per-body regenerate; Update only unmeshed parts | Ansys Generate/Update semantics ([Ansys Generating Mesh](https://ansyshelp.ansys.com/public/Views/Secured/corp/v252/en/wb_msh/ds_Generating_Mesh.html)) | 1 | G |

### 4.3 Quality metrics and thresholds

Ansys gates Mechanical meshes on Element Quality and Jacobian, not on skewness: Standard Mechanical fails Element Quality < 5e-4 (3D) and Jacobian Ratio (Gauss points) < 0.025; Nonlinear Mechanical fails Jacobian (corner nodes) < 0.001, warns < 0.04, warns skewness > 0.9 ([Ansys Error and Warning Limits](https://ansyshelp.ansys.com/public/Views/Secured/corp/v252/en/wb_msh/ds_Shape_Checking.html)). Abaqus defaults: tet shape factor 0.0001, tet corner angles 5°–170°, hex 10°–160°, aspect ratio 10 ([Abaqus/CAE Verifying your mesh](https://abaqus-docs.mit.edu/2017/English/SIMACAECAERefMap/simacae-c-mgnconcpartitionverify.htm)). Nastran-style tools accept Jacobian ≥ 0.7 at Gauss points ([Altair: Element quality calculations](https://help.altair.com/hwdesktop/hwx/topics/pre_processing/meshing/element_quality_calculations_nastran_r.htm)). SimScale's FEA limits are advisory (tet aspect ratio 16, hex 30) with red/blue flags and a 99.9th-percentile report ([SimScale Mesh Quality](https://www.simscale.com/docs/simulation-setup/meshing/mesh-quality/)).

**ClearFEA gate table (Phase 0, M).** FAIL blocks the run; WARN allows it with acknowledgement; both appear in the mesh report and the PDF report.

| Metric | FAIL | WARN | Notes |
|---|---|---|---|
| Min Jacobian determinant / scaled Jacobian (corner nodes, tet10) | ≤ 0 or < 0.025 | < 0.1 | Gmsh `AnalyseMeshQuality` gives min J, IGE, ICN ([Gmsh AnalyseMeshQuality.cpp](https://raw.githubusercontent.com/live-clones/gmsh/master/src/plugin/AnalyseMeshQuality.cpp)); curved midside nodes are where failures appear, so `HighOrderOptimize=2` always runs for order 2 |
| Element volume | ≤ 0 | – | Ansys fail rule |
| Duplicate / free nodes | any | – | – |
| Aspect ratio (longest/shortest edge) | – | > 10 (hard warn > 30) | Abaqus 10, SimScale 16/30 |
| Min dihedral / corner angle | – | < 5° tet, < 10° hex | Abaqus |
| Max corner angle | – | > 170° tet, > 160° hex | Abaqus |
| Tet shape factor | – | < 1e-4 | Abaqus |
| Skewness (normalised) | – | > 0.9 | Ansys nonlinear/CFD warn |
| Element Quality (Ansys composite 0–1) | – | info histogram | Constants per shape: tet 124.70765802, hex 41.56921938 ([Ansys Element Quality](https://ansyshelp.ansys.com/public/Views/Secured/corp/v252/en/wb_msh/msh_Element_Quality_Metric.html)) |

Nonlinear (Phase 1) runs switch to the stricter Jacobian warn (< 0.04 corner nodes) following Ansys's Nonlinear Mechanical preference.

### 4.4 Statistics UI (Phase 0, M, L1 summary / L2 detail)

Nodes; elements by type (C3D10, C3D20R, C3D15 …); DOF (3 × nodes structural, 1 × nodes thermal, shells ≈ 3 × 4 × shell nodes after CalculiX expansion); per metric min / max / mean / std / 99.9th (or 0.1st) percentile and % warning / % failed (Ansys Details and SimScale log patterns); a 10-bin histogram per element shape where clicking a bin isolates those elements (Ansys Mesh Metric view ([Ansys Mesh Metric](https://ansyshelp.ansys.com/public/Views/Secured/corp/v252/en/wb_msh/msh_metrics.html))); a green/yellow/red badge on the Mesh node; "Create saved selection of failed/warning elements" and "Isolate failed element bodies" (Ansys worksheet actions ([Ansys Check Mesh Quality](https://ansyshelp.ansys.com/public/Views/Secured/corp/v252/en/wb_msh/msh_check_mesh_quality.html))); mesh clip plane.

### 4.5 Failure diagnostics (Phase 0, M)

Gmsh reports the entity tag on failure; the platform maps the tag to the STEP face/edge, highlights it, auto-creates a saved selection (Ansys inserts a Named Selection on mesher failure ([Ansys Named Selections object reference](https://ansyshelp.ansys.com/public/Views/Secured/corp/v242/en/mech_obj/ds_Named_Selections_o_r.html))) and offers one-click retries: increase defeature size; enable OCC small-edge/face fix; coarsen locally; switch 2D algorithm (Gmsh auto-triggers MeshAdapt when Delaunay fails; 3D Delaunay is "the most robust" ([Gmsh reference manual](https://gmsh.info/doc/texinfo/gmsh.html))). SolidWorks' "automatic trials" with a smaller global size is the idiom users expect (**[unverified]** from vendor docs).

### 4.6 Cost/size estimate card (Phase 0, M, L1)

Before Generate and before Run: estimated node and element range, DOF, RAM band, time band and cost per machine tier (SimScale shows "an estimated range of cells and nodes, approximate time, and core-hour consumption" before meshing ([SimScale Meshing overview](https://www.simscale.com/docs/simulation-setup/meshing/))). Estimator inputs and formulas are in 10.3. Node ratios (tet10 ≈ 1.3–1.5 nodes/element **[inferred]**) must be calibrated from real Gmsh output.

### 4.7 Convergence helper (Phase 1, M)

Three automatic runs at fineness f, f+1, f+2 (or h, h/1.5, h/2.25) on the same setup, reporting a chosen probe (max von Mises on a saved selection, displacement, frequency) with % change between runs and a Richardson-style extrapolated value; presented as a table (nodes, elements, value, change %) in the Ansys/Fusion manner. Fusion treats < 1–2% change as converged ([Fusion Mesh convergence](https://help.autodesk.com/cloudhelp/ENU/Fusion-Simulate/files/SIM-MESH-CONVERGENCE.htm)); Ansys's adaptive convergence defaults to 20% allowable change with refinement depth 2 ([Ansys Convergence](https://ansyshelp.ansys.com/public/Views/Secured/corp/v252/en/wb_sim/ds_Convergence.html)). CalculiX's ZZS/ERR Zienkiewicz-Zhu estimate ([CalculiX ZZ estimator](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node157.html)) is shown as a "stress error" contour and, as a Phase 1 G item, drives "refine faces where error > X%" suggestions. True adaptive remeshing is Phase 2.

### 4.8 Mesh reuse and invalidation (Phase 0, M)

A mesh is an object attached to a geometry and reused by any run whose geometry hash and mesh-settings hash match (content-addressed cache, Section 17.6); meshes are generated on demand or automatically at run start (SimScale behaviour). Any geometry or mesh-setting change marks the mesh out of date (Ansys rule).

### 4.9 Gmsh / Netgen parameter mapping

| ClearFEA control | Gmsh | Netgen (via Gmsh Frontal or direct) |
|---|---|---|
| Max size | `Mesh.MeshSizeMax` | `maxh` |
| Min size | `Mesh.MeshSizeMin` | `minh` |
| Elements per circle | `Mesh.MeshSizeFromCurvature` | `curvaturesafety` (elements per radius; presets 1/1.5/2/3/5) |
| Growth | Distance+Threshold fields / `MeshSizeExtendFromBoundary` | `grading` (0.7/0.5/0.3/0.2/0.1 very coarse→very fine ([Netgen meshing.py](https://raw.githubusercontent.com/NGSolve/netgen/master/python/meshing.py))) |
| Local size | `MeshSize{PointsOf{…}}`, per-surface `MeshSize` | refinement file of points/segments (PrePoMax pattern) |
| Order | `Mesh.ElementOrder=2`, `HighOrderOptimize=2`, thresholds 0.1–2.0 | `secondorder` |
| 3D algorithm | Delaunay default; HXT for parallel speed; Frontal = Netgen ([Gmsh DefaultOptions.h](https://raw.githubusercontent.com/live-clones/gmsh/master/src/common/DefaultOptions.h)) | `delaunay` true |
| Optimise | `Mesh.Optimize=1`, `OptimizeThreshold=0.3`; `OptimizeNetgen=1` opt-in | `optsteps3d` 3–5 |
| Sweep hex | Transfinite + Recombine or `Extrude … Layers{} Recombine`, or app-side sweep from a quad-meshed source face | `quad`, `try_hexes` (not production) |

Gmsh is the primary mesher because it owns the OCC import, the field system and the quad pipeline; Netgen is reachable through Gmsh's Frontal algorithm and as PrePoMax does via its own binary. Never enable `Recombine3DAll` on bodies that touch tet regions: Gmsh Delaunay is the only algorithm producing pyramids and CalculiX has none ([CalculiX element index](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node25.html)); hex and tet regions stay separate volumes joined by `*TIE`.

---

## 5. Element types

| ClearFEA choice (UI wording) | CalculiX | Code_Aster | When used | Exposure | Phase |
|---|---|---|---|---|---|
| Quadratic tetrahedral (default) | C3D10 (4 integration points, "behaves very well" ([CalculiX C3D10](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node33.html))) | TETRA10 | All solid bodies | L1 as "Quadratic"; code shown in mesh stats and report | 0 |
| Linear tetrahedral | C3D4 ("too stiff … use C3D10 instead" ([CalculiX C3D4](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node32.html))) | TETRA4 | Blocked for structural; pure thermal pre-solve only | L2 toggle with warning | 0 |
| Quadratic hexahedral (swept) | C3D20R ("best results for the same number of DOF"; reduced integration hourglass risk under point loads noted on the shell page ([CalculiX S8/S8R](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node39.html))) with C3D20 as L3 option | HEXA20 | Thin, extruded, revolved bodies | L2 "Swept hexahedral" | 1 |
| Linear hexahedral | C3D8I (incompatible modes; "should be used in all instances in which linear elements are subject to bending" ([CalculiX C3D8I](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node28.html))); never C3D8/C3D8R by default | HEXA8 | Only when order = Linear on a swept body | L3 | 1 |
| Wedge fillers | C3D15 / C3D6 | PENTA15 / PENTA6 | Tri source faces in sweeps | automatic | 1 |
| Pyramids | none (no official pyramid; maintainer said "no such plan" in Aug 2026, roadmap report) | PYRAM5/13 (**[unverified]**) | Never sent to CalculiX | – | 2 (Code_Aster) |
| Quadratic shell | S8R (expanded to C3D20R; three new nodes per shell node; knots where normals differ ([CalculiX S8/S8R](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node39.html))) — fallback only under the roadmap's conditions (OUTPUT=3D, no symmetry/rotation BCs, no rigid couplings) | COQUE_3D (QUAD9/TRIA7), DKT/DKQ thin, DST/DSQ thick | Surface bodies / mid-surfaces | L2 "Shell (mid-surface)" | 1 (Code_Aster) |
| Beam | B31/B32 (expanded; buggy in 2.23 for non-axis-aligned beams with moments, roadmap report) | POU_D_T / POU_D_E | Line bodies | L2 | 1 (Code_Aster) |
| Spring to ground / between points | SPRINGA via `*SPRING` ([ccx *SPRING](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node242.html)) | DIS_T | Elastic support, springs | L2 | 1 |
| Distributing coupling | DCOUP3D (`*DISTRIBUTING COUPLING`, translations only ([ccx *DISTRIBUTING COUPLING](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node189.html))) / `*COUPLING`+`*DISTRIBUTING` | LIAISON_RBE3 | Remote force, deformable remote displacement | L2 (as "Deformable") | 1 |
| Kinematic coupling / rigid | `*COUPLING`+`*KINEMATIC` / `*RIGID BODY` | LIAISON_SOLIDE | Rigid remote displacement, moments | L2 (as "Rigid") | 1 |
| Gap | GAPUNI (**[unverified]** page not fetched) | – | Compression-only support | L3 | 2 |

Element names are never required input; they appear in the mesh statistics, the deck preview (L3) and the report, which is the SimScale convention of exposing only first/second order under "Element Technology" ([SimScale Standard mesher](https://www.simscale.com/docs/simulation-setup/meshing/standard/)). An "Advanced integration scheme" control (Full / Reduced / Incompatible modes) appears at L3 for linear hex only.

---

## 6. Materials

### 6.1 Model

Exactly one material per body (SimScale and Ansys both enforce this ([SimScale Materials](https://www.simscale.com/docs/simulation-setup/materials/))). Three tiers of materials mirror SimScale: **Library** (shipped), **My materials** (per user), **Organisation materials** (Phase 1 teams). Each material has: name, category, source field (free text, e.g. "ASME II-D 2023 Table 1A" — printed in the report), and the property set below, each property either a constant or a table against temperature. CalculiX supports a trailing temperature column on every material card, so tables cost nothing in the solver ([ccx *ELASTIC](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node193.html)).

### 6.2 Properties and keyword mapping

| Property | Symbol / unit (SI, mm-MPa) | CalculiX card | Required for | Phase |
|---|---|---|---|---|
| Density | ρ (kg/m³, tonne/mm³) | `*DENSITY` | Modal; gravity, acceleration, rotational loads | 0 M |
| Young's modulus, Poisson's ratio | E, ν | `*ELASTIC,TYPE=ISO` | Static, modal, thermal stress | 0 M |
| Thermal expansion coefficient + reference temperature | α, T_ref | `*EXPANSION,ZERO=T_ref` (coefficients are total expansion with respect to the reference temperature ([ccx *EXPANSION](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node201.html))) | Thermal stress, thermal condition | 0 M |
| Thermal conductivity | k | `*CONDUCTIVITY` (ORTHO gives x,y,z) | Steady thermal | 0 M |
| Specific heat | cp | `*SPECIFIC HEAT` | Transient only (Phase 2); stored now | 0 G |
| Yield strength, tensile strength | σy, σu | not written; used by the safety-factor tool and SCL reference limits | Post-processing | 0 M |
| Allowable stress table S(T) | S | not written; SCL reference limits | Post-processing | 0 G |
| Plasticity: bilinear isotropic (σy, Et) | – | `*PLASTIC,HARDENING=ISOTROPIC` two-point table generated by the platform (first point = yield at zero plastic strain; must follow `*ELASTIC` ([ccx *PLASTIC](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node232.html))); the resulting curve is plotted in the panel as Ansys Engineering Data does | Phase 1 nonlinear | 1 M |
| Plasticity: multilinear (σ–ε_p table, optionally per temperature) | – | `*PLASTIC` table; hardening data interpolated at `*ELASTIC` temperature points if they differ | Phase 1 | 1 M |
| Kinematic / combined hardening | – | `HARDENING=KINEMATIC` / `COMBINED` (+ `*CYCLIC HARDENING`) | Phase 1 | 1 G |
| Orthotropic elastic | E1,E2,E3,ν12,ν13,ν23,G12,G13,G23 | `*ELASTIC,TYPE=ENGINEERING CONSTANTS` + `*ORIENTATION` (page not fetched, **[unverified]** syntax) | Phase 1 | 1 G |
| Hyperelastic | – | `*HYPERELASTIC` (auto-NLGEOM) | Phase 2 | 2 G |

### 6.3 Library content (Phase 0, M; list is an inference from common practice, not a vendor list)

Neither SimScale nor Ansys enumerates its library on fetchable pages; the following is the minimum set to ship, each with ρ, E, ν, α, k, cp, σy, σu and a source note: Structural steel (generic), Carbon steel SA-516 Gr 70 and SA-105 class (pressure-vessel users), Stainless steel 304 / 316 / 316L, Low-alloy SA-387 Gr 11 and Gr 22, Aluminium 6061-T6 / 7075-T6, Copper, Titanium Ti-6Al-4V, Grey cast iron, Nickel alloy 625 (G), Concrete (G), ABS / PA / PP (G). Temperature tables for E, α and k are shipped for the carbon and stainless steels. The values themselves must be entered from the user's own code tables; the library labels each entry "typical values, verify against the governing code" because ASME II-D tables are copyrighted.

### 6.4 Custom materials and validation

| Rule | Behaviour |
|---|---|
| Per-analysis required properties | Static: E, ν (+ρ if mass loads). Modal: E, ν, ρ. Steady thermal: k. Thermal stress: E, ν, α, T_ref, k. Nonlinear: + plasticity table if elastic-plastic |
| Table editor | Paste from spreadsheet; graph preview; monotonic-temperature check; first plastic point must be at ε_p = 0 |
| Sanity ranges | Warn when E outside 1e3–1e6 MPa for metals, ρ off by a factor 1e9 (tonne/mm³ vs kg/m³ confusion), ν ≥ 0.5 or ≤ −1 (Onshape refuses ν = 0.5 and −1.0 ([Onshape Simulation help](https://cad.onshape.com/help/Content/simulation.htm))), α outside 1e-7–1e-4 /K |
| Contact defaults derived from E | SimScale presets contact stiffness at 50×/200×/1000× the softest E ([SimScale Physical Contacts](https://www.simscale.com/docs/simulation-setup/contacts/physical-contacts/)); CalculiX's own HARD default is 50 × the first elastic constant ([CalculiX discourse: surface behaviour](https://calculix.discourse.group/t/surface-behaviour-warning/2582)); ClearFEA uses the same derivation (Section 7) |

### 6.5 Units

CalculiX is unit-agnostic; its manual examples mix SI (`*DLOAD … GRAV,9810` in mm/s²) and MPa systems ([ccx *DLOAD](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node190.html)). ClearFEA stores every quantity in SI internally, lets each field display in the user's chosen unit (per-field dropdown, project default selectable among SI (m-kg-s-N-Pa-K), SI mm (mm-tonne-s-N-MPa-K) and US customary (in-lbf·s²/in-s-lbf-psi-°F) as PrePoMax offers ([PrePoMax v2.6.0 manual](https://prepomax.fs.um.si/wp-content/uploads/2026/09/PrePoMax-v2.6.0-manual.pdf))), and writes the deck in one declared consistent system (mm-tonne-s-MPa by default, because MPa is what engineers read in post-processing). Automatic pitfall guards: density written as 7.85e-9 tonne/mm³ in the mm system; gravity 9810 mm/s²; film coefficient W/(mm²·K) = 1e-6 × W/(m²·K); radiation temperatures converted to K and `*PHYSICAL CONSTANTS` written in the deck system. The report prints the deck unit system and the display units side by side.

---

## 7. Connections and contact

### 7.1 Auto-detected bonded contact (Phase 0, M)

Ansys auto-detects contact pairs on import based on a tolerance and defaults every pair to Bonded with the MPC formulation ([Ansys Contact Workflow](https://ansyshelp.ansys.com/public/Views/Secured/corp/v261/en/wb_sim/ch09s06s02.html)); SimScale creates all detected contacts as Bonded, flags conflicts with a warning icon, lets each face be slave in only one contact, and offers a "Swap positions" icon ([SimScale Contacts](https://www.simscale.com/docs/simulation-setup/contacts/); [SimScale Linear Contacts](https://www.simscale.com/docs/simulation-setup/contacts/linear-contacts/)). Onshape bonds all un-mated touching faces by default ([Onshape Simulation help](https://cad.onshape.com/help/Content/simulation.htm)).

**UX.**
1. On geometry assignment, run imprint + detection with the detection tolerance (default 0.1 mm; L2 slider). Show "n interfaces found, all bonded" in the Connections node.
2. Review list: one row per pair with master/slave bodies and faces, area, gap/penetration, status mark; click-to-highlight in blue/pink; enable/disable per pair; Swap master/slave; bulk edit; "Re-detect".
3. Slave = finer/smaller/more flexible face, master = coarser/stiffer (Ansys and SimScale rule); a face used as slave twice is an Error; a conflict is explained in the panel text.
4. L2 option per pair: "Formulation: Tie (default) / Tied penalty (smoother stress)"; L3 shows the generated keywords.

**Deck.** `*TIE,NAME=…,POSITION TOLERANCE=tol` per pair followed by `slave,master` surfaces; default tolerance 2.5% of typical element size when omitted; slave may be node- or face-based, master must be face-based; 3D elements only; a node on a dependent surface cannot be dependent in another SPC/MPC; unmatched nodes go to `WarnNodeMissMasterIntersect.nam` ([CalculiX *TIE](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node251.html)). The "Tied penalty" alternative writes `*CONTACT PAIR,TYPE=SURFACE TO SURFACE` + `*SURFACE BEHAVIOR,PRESSURE-OVERCLOSURE=TIED` with K ≈ 10–50 × E, which "usually gives a noticeably smoother stress distribution than MPCs generated by *TIE" but adds compliance and contact elements ([CalculiX face-to-face contact](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node112.html)). The platform parses the warn file after the run and reports the count of unmatched slave nodes as a Warning with highlight.

### 7.2 Contact types and settings (Phase 1)

| Type (Ansys name) | M/G | CalculiX | Default settings | Level |
|---|---|---|---|---|
| Bonded | M (Phase 0) | `*TIE` | as 7.1 | L1 |
| Frictionless | M | `*CONTACT PAIR,TYPE=SURFACE TO SURFACE,INTERACTION=…` + `*SURFACE INTERACTION` + `*SURFACE BEHAVIOR,PRESSURE-OVERCLOSURE=LINEAR` with K | Normal stiffness factor 1.0 ⇒ K = 50 × min(E of pair) (CalculiX's own HARD default); loads ramped with initial increment 0.1; NLGEOM off unless requested | L1 type, L2 stiffness |
| Frictional | M | as above + `*FRICTION` μ, λ (stick slope ≈ K/100 per the manual ([CalculiX node-to-face contact](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node111.html))) | μ required (typical 0.1–0.5); "turn off friction first" convergence tip offered on failure | L1 μ, L3 λ |
| No separation | G (pending validation, see 0.5) | candidate: TIED law with low stick slope, or LINEAR with a tension cut-off | – | L2 |
| Rough | G | Frictional with μ ≥ 1 | – | L2 |
| Adjust to touch | M (as a per-pair option) | `ADJUST=` on `*CONTACT PAIR` moves slave nodes within the clearance onto the master at start; large adjustments degrade element quality; meant for tie/bonded closure, not interference fits ([CalculiX *CONTACT PAIR](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node177.html); [CalculiX discourse: interference fit](https://calculix.discourse.group/t/modeling-interference-fit-shrink-fit/603)) | off | L2 |
| Interference fit | G | model the real interference and let contact resolve it with K ≈ 20 × E and `*STATIC 0.05,1` (forum practice) | – | L2 template |
| Mortar | – (Phase 2) | `TYPE=MORTAR` static only (roadmap report) | – | L3 |

Controls hidden because they have no CalculiX analogue: pinball radius (closest is tie tolerance / ADJUST), detection method, penetration tolerance, update stiffness, stabilization damping, trim contact (all Ansys ([Ansys Advanced Contact Settings](https://ansyshelp.ansys.com/public/Views/Secured/corp/v261/en/wb_sim/ds_Contact_Advanced.html))). They are listed as read-only "Program controlled" placeholders only if enterprise parity demands it.

Panel fields (Ansys names, in order): Type; Friction coefficient; Contact (slave) faces; Target (master) faces; Swap; Behavior (Program Controlled = asymmetric); Formulation (read-only "Penalty, surface-to-surface"); Normal stiffness factor (L2); Adjust to touch (L2); Initial clearance / offset (G, L3: `*SURFACE BEHAVIOR` c0 or `*GAP`); Suppressed.

### 7.3 Convergence controls for contact (Phase 1, M)

In order of the manual's own tips ([CalculiX node-to-face contact](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node111.html)): NLGEOM off first; SMALL SLIDING is node-to-face only (hidden with surface-to-surface); linear overclosure with K 5–50 × E; slave by faces; slave mesh at least as fine as master; friction off first. The platform encodes these as (a) defaults, (b) pre-run Warnings, and (c) the three suggested fixes in the "did not converge" message. A live contact monitor plots iterations, residuals and penetration per increment from `.cvg` and `.sta` (SimScale shows the same three plots ([SimScale Physical Contacts](https://www.simscale.com/docs/simulation-setup/contacts/physical-contacts/))). Initial-status table before solve (Ansys Contact Tool pattern) lists gap/penetration per pair from geometry.

### 7.4 Bolt pretension (Phase 1, M for pressure-vessel/flange users)

Ansys scopes a pretension to a cylindrical face or body cut by a plane and defines per step Load / Adjustment / Lock / Open / Increment, with ≥2 elements axially recommended and a warning to avoid bonded contact on the cylinder ([Ansys Bolt Pretension](https://ansyshelp.ansys.com/public/Views/Secured/corp/v261/en/wb_sim/ds_Pretension.html)). SimScale's linear "bolt force method" splits the shank at mid-point and verifies that shank axial stress × area equals the force ([SimScale Bolt Preload](https://www.simscale.com/docs/simulation-setup/boundary-conditions/bolt-preload/)).

ClearFEA: pick a shank cylindrical face or body; auto-detect the axis; auto-split at mid-length to create an internal face set; write `*PRE-TENSION SECTION,SURFACE=…,NODE=ref` with the axis normal; step 1 `*CLOAD ref,1,F` (or `*BOUNDARY ref,1,Δ` for Adjustment); later steps `*BOUNDARY,FIXED` on ref DOF 1 ("freezes deformation from the previous step" = Ansys Lock ([ccx *BOUNDARY](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node163.html))); the surface must be element-face based and must not touch quadratic elements adjacent to contact surfaces ([ccx *PRE-TENSION SECTION](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node233.html)). Validation: pretension face inside a bonded tie = Error; overlapping active steps on one bolt = Error; unused steps = Warning (SimScale rules). Post-check: reported bolt force = σ_axial × A within 2% **[inferred]**.

### 7.5 Remote points and couplings (Phase 1, M)

| Feature | CalculiX | Notes |
|---|---|---|
| Remote point (default at centroid, editable, global/local CS) | reference node numbered by the platform (IDs regenerate on remesh; the platform owns numbering) | Ansys default location = centroid ([Ansys Remote Displacement](https://ansyshelp.ansys.com/public/Views/Secured/corp/v261/en/wb_sim/ds_Remote_Displacement.html)) |
| Behavior: Deformable (RBE3) | `*COUPLING,REF NODE=,SURFACE=` + `*DISTRIBUTING` (forces always distributed; moments DOF 4–6 optional; ref node accepts only `*CLOAD`, BCs ignored) or DCOUP3D (translations only, accepts BCs) | Community summary of limitations ([CalculiX discourse: coupling constraints](https://calculix.discourse.group/t/different-coupling-constraints-and-their-limitations/2586)) |
| Behavior: Rigid (RBE2) | `*COUPLING` + `*KINEMATIC`, or `*RIGID BODY,REF NODE=,ROT NODE=` (translation on REF DOFs 1–3, rotation on ROT DOFs 1–3; collinear sets need an extra equation; nonlinear MPCs ⇒ NLGEOM auto ([ccx *RIGID BODY](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node236.html))) | `*RIGID BODY` can inject spurious zero-energy modes in modal (roadmap report) |
| Search radius (Ansys pinball / SimScale search radius) | filter coupled nodes by distance before writing the surface | ([SimScale Remote Force](https://www.simscale.com/docs/simulation-setup/boundary-conditions/remote-force/)) |
| Known pitfalls surfaced as Warnings | kinematic coupling + NLGEOM instability reports; coupling + local coordinate systems "not compatible"; remote moments through DISTRIBUTING marked "verify per CalculiX version" | forum evidence |

Official 2.22/2.23 `*COUPLING` syntax was not fetchable; the forms seen in the wild (`*COUPLING, REF NODE=, SURFACE=` then `*DISTRIBUTING` / `*KINEMATIC` with a DOF range) must be confirmed against the manual before implementation (**[unverified]**).

### 7.6 Springs, elastic support, weak springs (Phase 1, G)

Elastic Support (Ansys: single Foundation Stiffness = pressure per unit normal deflection ([Ansys Elastic Support](https://ansyshelp.ansys.com/public/Views/Secured/corp/v261/en/wb_sim/ds_Elastic_Support.html)); SimScale: iso/ortho, Total or Distributed ([SimScale Elastic Support](https://www.simscale.com/docs/simulation-setup/boundary-conditions/elastic-support/))) → grounded SPRINGA per face node with k_i = K × tributary nodal area computed by the platform. Body-to-body spring (stiffness + preload) → SPRINGA between two reference nodes coupled to faces. "Weak springs" (Ansys adds them for stability in frictionless models) → emulated as a tiny elastic support, exposed as a checkbox with an explanation; CalculiX has no native equivalent.

### 7.7 Thermal contact (Phase 2, G)

With `*TIE` the temperature DOF is believed to be tied automatically (**[unverified]**); for physical contact, conductance needs `*GAP CONDUCTANCE` (page not fetched). SimScale's workaround is a bonded contact set to "heat transfer only" ([SimScale Physical Contacts](https://www.simscale.com/docs/simulation-setup/contacts/physical-contacts/)).

---

## 8. Boundary conditions

### 8.1 Catalogue

All structural supports reduce to `*BOUNDARY` on node sets (DOF 1–3 translations, 4–6 rotations, 11 temperature), optionally in a local system via `*TRANSFORM` ([ccx *BOUNDARY](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node163.html); [ccx *TRANSFORM](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node253.html)). Scoping everywhere: faces, edges, vertices, bodies (where meaningful), saved selections, and (Phase 1) mesh nodes.

| Support (Ansys name) | Inputs | Default | CalculiX | Phase | M/G | Level |
|---|---|---|---|---|---|---|
| Fixed Support | scope | – | `*BOUNDARY set,1,3` | 0 | M | L1 |
| Displacement | X/Y/Z each Free / 0 / value; optional coordinate system; (Phase 1) per-step table | all Free | `*BOUNDARY set,i,i,value` per fixed component; local CS → `*TRANSFORM,TYPE=R` | 0 | M | L1 |
| Frictionless Support | planar faces | – | `*TRANSFORM,TYPE=R` with X′ = face normal + `*BOUNDARY set,1,1`; no transform if normal is a global axis | 0 | M | L1 |
| Symmetry Region | planar faces (one per plane) | – | same as Frictionless; antisymmetry (fix the two in-plane DOFs) as G | 0 | M | L1 |
| Cylindrical Support | cylindrical faces; Radial / Tangential / Axial each Free / Fixed | Radial fixed, others free | `*TRANSFORM,TYPE=C` with axis from the CAD cylinder + `*BOUNDARY` DOF 1/2/3 | 0 | M | L2 |
| Remote Displacement | remote point; 6 DOFs Free / value; Rigid / Deformable | all Free, centroid | `*COUPLING`+`*KINEMATIC` or DCOUP3D + `*BOUNDARY` on the ref node; in modal only zero values are valid (Ansys rule) | 1 | M | L2 |
| Elastic Support | foundation stiffness (F/L³) | – | grounded SPRINGA (7.6) | 1 | G | L2 |
| Compression Only Support | faces | – | rigid plane + frictionless contact, or `*GAP` per node | 2 | G | L2 |
| Hinge / pin (SimScale Hinge) | cylindrical face | – | Cylindrical support with radial + axial fixed, tangential free | 0 | G | L2 |
| Thermal: Temperature | T | – | `*BOUNDARY set,11,11,T` (never `*TEMPERATURE` in a thermal step ([ccx *TEMPERATURE](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node250.html))) | 0 | M | L1 |
| Thermal: Convection | h, T_bulk (constant; h(T) tables need `film.f` and are not supported) | – | `*FILM set,Fk,T_bulk,h` with element-face sets generated from the CAD face ([ccx *FILM](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node203.html)) | 0 | M | L1 |
| Thermal: Heat Flux (W/m²) | q | – | `*DFLUX set,Sk,q` (positive into the body ([ccx *DFLUX](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node188.html))) | 0 | M | L1 |
| Thermal: Heat Flow (W on a face) | Q | – | Q / face area as `*DFLUX`, or `*CFLUX` with area-weighted nodal split | 0 | M | L2 |
| Thermal: Internal Heat Generation (W/m³) | q_v | – | `*DFLUX set,BF,q_v` | 0 | M | L2 |
| Thermal: Radiation to ambient | ε, T_amb | – | `*RADIATE set,Rk,T_amb,ε` + `*PHYSICAL CONSTANTS,ABSOLUTE ZERO=,STEFAN BOLTZMANN=` in deck units; absolute temperatures ([ccx *RADIATE](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node234.html)) | 0 | G | L2 |
| Thermal: Perfectly Insulated | – | natural condition | no card; listed in the UI for completeness | 0 | M | L1 |
| Cavity radiation | – | – | `RkCR` with `CAVITY=` | 2 | G | L3 |

### 8.2 Panel conventions

Ansys's per-component "Free / 0 / value" pattern is adopted (SimScale's checkbox-per-component is simpler but less expressive ([SimScale Fixed Value](https://www.simscale.com/docs/simulation-setup/boundary-conditions/fixed-value-boundary-condition-type/))). Each panel: Scoping method (Geometry / Saved selection); scope with count and area; Define By (Components / Normal); coordinate system picker; magnitude fields with unit dropdowns; Suppressed toggle; status mark. A "Supports worksheet" tab lists every support with scope, DOFs and steps.

### 8.3 Validation rules

| Check | Severity | Reason |
|---|---|---|
| Node both `*TIE` slave (or MPC dependent) and SPC in the same DOF | Error (SPC-first resolution offered) | CalculiX dependency rule ([CalculiX *TIE](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node251.html)) |
| Two `*TRANSFORM` systems on the same node (cylindrical support meeting a symmetry face on a shared edge) | Error with the conflicting nodes highlighted | "last transform wins" silently in CalculiX |
| Radiation with °C inputs | Info (auto-converted) | absolute temperatures required |
| Structural model with no support | Error (unless modal free-free) | – |
| Fewer than 6 rigid-body DOFs removed per connected component | Warning before run; confirmed by the rigid-mode count after a modal pre-check (10.5) | under-constraint is the most common solve failure |
| Displacement non-zero in a modal simulation | Error | Ansys rule for remote displacement |
| Heat sink absent in a thermal model | Error | unbounded |

---

## 9. Loads

### 9.1 Catalogue

| Load (Ansys name) | Inputs | CalculiX | Implementation notes | Phase | M/G | Level |
|---|---|---|---|---|---|---|
| Force (face / edge / vertex) | vector or components; CS | `*CLOAD` per node with consistent nodal forces computed by the platform; when the force is normal to a face, `*DLOAD Pk` as an equivalent traction | For quadratic tets the consistent nodal pattern is non-intuitive (corner nodes get zero/negative share for uniform traction), so never split a force evenly by node count | 0 | M | L1 |
| Pressure (normal, uniform) | p; positive into the body in Ansys, SimScale and CalculiX alike | element-face sets per tet face index k = 1..4 + `*DLOAD set,Pk,p` (face numbering 1:1-2-3, 2:1-4-2, 3:2-4-3, 4:3-4-1 ([ccx *DLOAD](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node190.html))) | Total force = Σ p·A·(−n) displayed in the panel (SimScale shows this ([SimScale Pressure](https://www.simscale.com/docs/simulation-setup/boundary-conditions/pressure/))) | 0 | M | L1 |
| Hydrostatic Pressure | fluid density, gravity direction, free-surface point, faces | one `*DLOAD` line per element face with p = ρ g (h_fs − h_centroid) computed by the platform | `PxNU` needs the `dload.f` user routine, which a hosted platform cannot allow; per-face decomposition is exact to element-face resolution | 1 | G (M for PV users) | L2 |
| Spatially varying pressure (formula in X,Y,Z) | expression | same per-face decomposition on undeformed coordinates | SimScale evaluates tables/formulas on undeformed geometry | 1 | G | L2 |
| Bearing Load | cylindrical face, force vector | per-face `*DLOAD` with p(θ) = p0 cos θ on the compressive half, p0 solved so ∫ p cos θ dA = F; no axial component | Ansys semantics from product knowledge (**[unverified]** page) | 1 | G | L2 |
| Moment (on a face) | vector | `*COUPLING`+`*DISTRIBUTING` (or `*RIGID BODY` ROT node) + `*CLOAD` DOF 4–6 | flagged "verify per CalculiX version" | 1 | M | L2 |
| Remote Force / Remote Moment | remote point, force and moment components, Rigid / Deformable, search radius | coupling at the ref node placed at the remote point + `*CLOAD` DOF 1–6; with DCOUP3D coordinates do not matter (no moment transfer) | SimScale notes force distribution depends on mesh density and that Multfront is slow with >1000 nodes — irrelevant for CalculiX but the node-count warning is kept | 1 | M | L2 |
| Line Pressure (force/length on an edge) | magnitude, direction | `*CLOAD` with consistent split along the edge | – | 1 | G | L2 |
| Standard Earth Gravity | direction | `*DLOAD Eall,GRAV,g,nx,ny,nz` ("gravity here means any acceleration vector"; multiple GRAV lines allowed) | needs ρ | 0 | M | L1 |
| Acceleration | vector | `GRAV` with the sign convention documented (Ansys Acceleration is the frame acceleration, opposite to gravity) | – | 0 | M | L2 |
| Rotational Velocity | ω (rpm or rad/s), axis point and direction | `*DLOAD Eall,CENTRIF,ω²,px,py,pz,ax,ay,az` (one per element set) | platform squares ω | 0 | M | L2 |
| Thermal Condition (uniform ΔT) | T | `*INITIAL CONDITIONS,TYPE=TEMPERATURE` = T_ref and `*TEMPERATURE Nall,T` | – | 0 | M | L1 |
| Imported Body Temperature | from the thermal step / another run | node-wise `*TEMPERATURE` from the thermal `.frd` | 2.2.4 | 0 | M | L2 |
| Bolt Pretension | see 7.4 | `*PRE-TENSION SECTION` + `*CLOAD` / `*BOUNDARY,FIXED` | – | 1 | M | L2 |
| Point mass / distributed mass | mass at a remote point | `*MASS` (page not fetched, **[unverified]**) on a coupled ref node | modal with attachments | 1 | G | L2 |
| Follower pressure | – | pressure under NLGEOM follows the deformed normal by default in CalculiX (**[unverified]**) | – | 1 | G | L3 |
| Tabular / stepped loads and load steps | per-step magnitudes; Active / Deactivated per step | multiple `*STEP` blocks with `OP=MOD` (same-face load in a new step replaces, within a step adds) and `*AMPLITUDE` for in-step histories | Ansys per-step worksheet with Activate/Deactivate is the model; deactivating a force = 0, deactivating a displacement ≠ 0 ([Ansys Step Controls](https://ansyshelp.ansys.com/public/Views/Secured/corp/v261/en/wb_sim/ds_Step_Controls.html)) | 1 | M | L2 |
| Load cases and combinations | linear superposition of linear static runs with factors | platform-side (Ansys Solution Combination pattern) | – | 1 | G | L2 |

### 9.2 Panel conventions

"Define By: Vector | Components"; magnitude with unit per field; coordinate-system picker; tabular editor with graph preview for multi-step loads; Suppressed; Duplicate; status mark for under-defined items (missing scope or magnitude); a Loads worksheet listing scope, magnitude and steps. Remote loads draw a line from the remote point to the scoped faces (Ansys "Remote Point Connections" display).

### 9.3 Sign conventions and checks

Pressure positive into the body; gravity as a direction with magnitude g; CalculiX `Px` negative means tension. Pre-run: total applied force per direction is computed from the load table (pressure × projected area, gravity × mass) and stored for the reaction-balance check (11.6). Warnings: pressure magnitude above yield; load magnitude implausible relative to body size; a remote point not set (SimScale makes the setup invalid until a point exists ([SimScale Remote Displacement](https://www.simscale.com/docs/simulation-setup/boundary-conditions/remote-displacement/))).

---

## 10. Solver

### 10.1 Solver selection logic (Phase 0, M; automatic at L1, override at L2/L3)

| Case | Default | Rationale |
|---|---|---|
| Linear static, modal, thermal, thermal stress, ≤ ~1M tet10 | Direct: PaStiX if the pinned build has it, else PARDISO | PARDISO/PaStiX run in roughly half SPOOLES's time and SPOOLES needs about 2 GB per 250k equations (roadmap report); PaStiX ≈3–4× faster than MKL PARDISO in one comparison ([CalculiX discourse: power comparison](https://calculix.discourse.group/t/power-comparison-calculix-2-21-2-19-2-2-18-to-code-aster-17-0/3932)); PARDISO has handled 2M nodes while PaStiX failed at 1M (roadmap report), so the platform falls back PaStiX → PARDISO → SPOOLES on failure, logging the fallback |
| Linear static > ~1M tet10 ("Large" tier, linear static only) | Iterative Cholesky (`SOLVER=ITERATIVE CHOLESKY`) | Direct in-core at 8–11M DOF needs 120–400 GB; iterative suits "truly 3D" structures and performs badly on plates/shells ([ccx *STATIC](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node243.html)); opened only after measurement |
| Eigenvalue (modal, buckling) | PaStiX ≥ 2.19 or PARDISO; SPOOLES only at ≤ 2 threads | SPOOLES non-deterministic eigen results above 2 threads; PaStiX modal bug fixed in 2.19 (roadmap report) |
| SPOOLES | Excluded from the default path; available at L3 as a fallback with a warning | Slow, memory-hungry, in-core limit ~250k equations at 2 GB ([ccx *STATIC](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node243.html)) |
| MKL PARDISO on self-hosted builds | Opt-in build flag; PaStiX + SPOOLES is the default open stack | PARDISO "is proprietary" and must be linked by the user ([CalculiX manual: parallel](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node3.html)); MKL redistribution terms are an open legal item (Section 21) |

### 10.2 Threads and memory

CalculiX's direct-solver speed-up flattens at about 6–8 threads; practitioners advise prioritising clock speed and memory over cores ([PrePoMax forum: calculation time](https://prepomax.discourse.group/t/could-you-tell-me-how-much-the-calculation-time-can-be-shortened/542); [CalculiX discourse: PARDISO threads](https://calculix.discourse.group/t/how-to-set-pardiso-solver/2001)). Environment: `OMP_NUM_THREADS=min(cores,8)` for the solver, `CCX_NPROC_STIFFNESS=cores`, `CCX_NPROC_RESULTS=cores` (element loops parallelise well), `CCX_NPROC_EQUATION_SOLVER=min(cores,8)` ([CalculiX manual: parallel](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node3.html); [UF Research Computing CalculiX docs](https://docs.rc.ufl.edu/software/apps/calculix/)). Memory is enforced with a cgroup limit equal to the tier RAM minus headroom and swap disabled so that out-of-memory is deterministic and classifiable.

### 10.3 Pre-run estimator (Phase 0, M)

Inputs: nodes, element order, DOF per node (3 structural, 1 thermal, 4 coupled), analysis type, solver, steps/increments, contact pairs. Outputs: recommended tier, estimated RAM, wall-time band, cost per tier. Prior formulas, to be replaced by fits from the run-telemetry table (nodes, elements, order, analysis, solver, peak RSS, wall time, cores) that every run writes:

- RAM ≈ k × MDOF with k ≈ 1 GB (iterative / out-of-core assembly) to 10 GB (direct in-core factor), +30–100% for quadratic 3D — Ansys's documented sparse-solver rule of thumb, which is solver-agnostic in structure ([Ansys solver memory](https://ansyshelp.ansys.com/public/Views/Secured/corp/v252/en/ans_per/perlineqsolv.html)).
- Time ∝ DOF^1.3–1.5 for direct solvers; anchor point 82,592 nodes solved in 15.6 s (PARDISO) / 14.1 s (PaStiX) on an 8-core desktop ([PrePoMax forum: calculation time](https://prepomax.discourse.group/t/could-you-tell-me-how-much-the-calculation-time-can-be-shortened/542)).
- Modal costs 1.5–3× a static solve of the same size (roadmap report, **[inferred]**).

The estimate card shows the ratio of actual to estimate after every run and feeds the fit. Ansys's accuracy expectation for an unconverged quality mesh (peak stress < 20% error, displacement 1–5%, frequency ≤ 5% ([Ansys Convergence](https://ansyshelp.ansys.com/public/Views/Secured/corp/v252/en/wb_sim/ds_Convergence.html))) is quoted in the card's help text to set expectations.

### 10.4 Machine catalogue and recommendation (Phase 0, M)

Present tiers as memory tiers with threads set automatically, because beyond 8 threads the user is buying RAM, not speed.

| Tier | vCPU / RAM | Provider | List cost (before margin) | Typical use |
|---|---|---|---|---|
| Community | 2 threads / 6 GB slot on a shared dedicated box | Hetzner AX41/AX42 | flat-rate | ≤100k nodes, Phase 0 analyses |
| S | 4 / 16 GB | Hetzner CCX23 | €0.1386/h ([Hetzner General Purpose](https://www.hetzner.com/cloud/general-purpose/)) | ≤150k nodes |
| M | 8 / 32 GB | Hetzner CCX33 | €0.2227/h | ≤350k nodes |
| L | 16 / 64 GB | Hetzner CCX43 | €0.4431/h | ≤700k nodes |
| XL | 32 / 128 GB | Hetzner CCX53 | €0.8558/h | ≤1M nodes direct |
| XXL | 48 / 192 GB | Hetzner CCX63 (largest) | €1.3686/h | 1M+ direct |
| HiMem | 48 / 384 GB | AWS r7a.12xlarge | $3.652/h on-demand, $1.199/h spot ([instances.vantage.sh r7a.12xlarge](https://instances.vantage.sh/aws/ec2/r7a.12xlarge)) | Large tier, iterative path |

Node thresholds per tier are placeholders to be set by the estimator fit. Published user prices are 2.5–3× these costs (roadmap report). Hetzner bills hourly rounded up ([Hetzner billing FAQ](https://docs.hetzner.com/cloud/billing/faq/)) while AWS bills per second with a 1-minute minimum ([AWS per-second billing](https://aws.amazon.com/blogs/aws/new-per-second-billing-for-ec2-instances-and-ebs-volumes/)); the consequences for short jobs are handled in Section 15.

### 10.5 Pre-run validation checklist (Phase 0, M)

Runs free of charge on Submit; results appear in the Messages pane; Errors block.

| # | Check | Severity |
|---|---|---|
| 1 | Mesh exists and matches current geometry and mesh settings | Error |
| 2 | Every unsuppressed body has a material with the properties required by the analysis (6.4) | Error |
| 3 | Static: ≥1 support and ≥1 load; thermal: ≥1 sink | Error |
| 4 | Free-body check: each connected component (bodies linked by ties/contacts/couplings) has supports | Error ("unconstrained body") |
| 5 | Rigid-body DOF count per component (cheap count); optional "constraint pre-check" that runs `*FREQUENCY` with 6 modes on the Community box and flags near-zero frequencies | Warning / Info |
| 6 | SPC on a tie-slave or coupling node; same node slave in two ties; two transforms on a node; contact slave face used twice | Error |
| 7 | Remote point not set; bolt pretension face inside a bonded tie | Error |
| 8 | Radiation in °C (auto-convert); film coefficient unit sanity | Info / Warning |
| 9 | Unit sanity on materials and loads (6.4, 9.3) | Warning |
| 10 | C3D4 in a structural run; SPOOLES > 2 threads in an eigen run; modal with non-zero displacement | Error |
| 11 | Mesh quality FAIL rows (4.3) | Error |
| 12 | Estimated nodes over the tier cap or the free cap | Error with an upsell line |
| 13 | Deck keyword allow-list (no `*INCLUDE`, `*USER MATERIAL`, user routines) — relevant for the Phase 1 bring-your-own-deck job | Error |

### 10.6 Run monitoring (Phase 0, M)

| Element | Spec |
|---|---|
| States | draft → queued → estimating → provisioning → booting → preprocessing (mesh) → solving → postprocessing → uploading → done / failed(user) / failed(platform) / cancelled / timed_out (Section 17.3) |
| Job status panel | Status, elapsed time, running cost against the estimate, progress % parsed from `.sta` (step/increment table) and `.cvg`, queue position (G), solver and version. SimScale's panel shows status, runtime and consumption ([SimScale Platform docs](https://www.simscale.com/docs/platform/)); the estimate-vs-live-cost display is ClearFEA's counter to opaque credit models |
| Live log | ccx stdout streamed line-buffered through a per-run Durable Object WebSocket with sequence numbers and replay on reconnect; full log persisted to R2 |
| Convergence chart (Phase 1) | Residual and increment size per iteration from `.cvg`; contact penetration from `ContactElementsInIteration` files when enabled |
| Cancel | SIGTERM to the process group, then VM delete; last completed increment kept where possible (SimScale keeps the last calculated step on manual cancel ([SimScale KB: Core hours deducted](https://www.simscale.com/knowledge-base/core-hours-deducted/))) |
| Per-run stop limit | `max_runtime` (SimScale "Maximum runtime" ([SimScale docs: Simulation control](https://www.simscale.com/docs/simulation-setup/simulation-control/))) and `max_cost` (default 2× estimate); the Workflow cancels when either is hit |
| Notifications | In-app and email on finished / failed / cancelled with status, project / simulation / run names, runtime and cost — exactly the items SimScale users have asked for since 2018 ([SimScale forum: run-finished mail](https://www.simscale.com/forum/t/include-more-details-in-simulation-run-finished-mail/38378)); per-event toggles |

### 10.7 Failure classification and refunds (Phase 0, M)

| Class | Examples | Billing |
|---|---|---|
| user | `*ERROR` from deck semantics after a valid deck (unconstrained model, non-convergence after max increments, bad material), user cancel, timeout at the user's stop limit, OOM after ignoring the recommended tier | Charged at actual seconds |
| platform | VM provisioning failure, Spot interruption, image pull failure, worker crash before solver start, storage upload failure, OOM on the recommended tier, mesher crash on a geometry that passed checks | Not charged; hold released; optional goodwill credit |

Run status colours tie to billing outcome (SimScale: green/yellow consumed, red system error not charged ([SimScale KB: Core hours deducted](https://www.simscale.com/knowledge-base/core-hours-deducted/))). The class is stored on the run so disputes are auditable (Section 15.6).

---

## 11. Results and post-processing

### 11.1 Quantity catalogue

| Analysis | Phase 0 (M) | Phase 1 additions |
|---|---|---|
| Linear static / thermal stress | Total, X, Y, Z displacement; von Mises; Tresca / stress intensity; max / mid / min principal; max shear; normal and shear components in global or a cylindrical CS; equivalent total strain and components; thermal and mechanical strain (thermal stress); reaction force per support set; ERR (Zienkiewicz-Zhu) error map; signed von Mises (G); safety factor (11.7) | PEEQ; unaveraged / element-nodal display; load-case combinations |
| Modal | Frequency table; mode shapes (contour + animation); rigid-mode count check | Pre-stressed modal; participation factors and effective mass behind a flag until verified |
| Steady thermal | Temperature; heat flux magnitude and components; face heat-flow integral | – |
| Nonlinear static (Phase 1) | – | All static quantities per increment; contact pressure, penetration, slip, status with a discrete legend (Ansys codes −3 MPC bonded, −2 MPC no-separation, 0 far, 1 near, 2 sliding, 3 sticking ([Ansys Contact Results](https://ansyshelp.ansys.com/public/views/secured/corp/v261/en/wb_sim/ds_Contact_Results.html))); bolt force; residual history |
| Buckling (Phase 1) | – | Load multiplier table; mode shapes |

Data sources: `.frd` nodal fields U → DISP, RF → FORC, NT → NDTEMP, and nodal-extrapolated element fields S, E, ME, PEEQ, ENER, HFL, ERR/ZZS, SDV, CDIS/CSTR ([CalculiX manual *NODE FILE](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node224.html); [CalculiX manual output variables](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node159.html); [CalculiX manual *CONTACT FILE](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node175.html)); `.dat` tables for reaction sums (`*NODE PRINT,TOTALS=ONLY`), integration-point stresses (`*EL PRINT`), eigenfrequencies and buckling factors. Element values at nodes "are extrapolated values and consequently less accurate" (manual), so Phase 0 labels every stress contour "nodal-averaged" and shows the integration-point maximum alongside the nodal maximum, warning when their ratio exceeds 10% (roadmap report guard). ERR and ZZS cannot be requested together (roadmap report); ClearFEA requests ERR by default.

### 11.2 Display controls (Phase 0, M)

Deformation scale (Undeformed, True scale, Auto, custom); undeformed overlay as wireframe; edges on/off; part visibility and transparency; section/cut plane with capping (computed server-side on the full volume; the browser receives the slice polydata); isosurface (G); legend with band count (default 20, SimScale) or continuous, custom min/max persisted per saved view, log scale, unit switch, out-of-range colours above a user limit such as yield (SimScale Autumn 2026 ([SimScale blog: What's new Autumn 2026](https://www.simscale.com/blog/whats-new-simscale-autumn-2026/))), "scale range to visible parts"; min/max labels with coordinates and node IDs; four colour maps including a perceptually uniform default (Onshape uses Viridis by default ([Onshape Simulation help](https://cad.onshape.com/help/Content/simulation.htm))); animation of deformed shape and mode shapes with scale and frame count; save / manage views; compare two runs side by side with synced cameras (G, Phase 1; SimScale Compare ([SimScale docs: Integrated post-processor](https://www.simscale.com/docs/post-processing/new-integrated-post-processor/))).

### 11.3 Probes and paths (Phase 0, M)

| Tool | Spec |
|---|---|
| Point / vertex / coordinate probe | Value + element / node ID; SimScale "Inspect point" |
| Face / body statistics | Min / max / average / integral with "Highlight in model" (SimScale Statistics) |
| Plot over path | Two points or polyline, N points, selectable field, CSV download (SimScale Plot over path) |
| Reaction probe | Force and moment about a point on any support set (Phase 1: on any contact or bolt set); computed from `.dat` RF totals in global coordinates because RF at nodes with local-system SPCs "are not delivered correctly" and MPC forces are not calculated ([CalculiX manual *NODE PRINT](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node226.html)) |
| Mass and CG per part | From `*EL PRINT EVOL,TOTALS=ONLY` and density | 

### 11.4 Stress linearisation tool (Phase 0 public release, M, L2)

**SCL definition.** Two-point line picked on the inner and outer surfaces with snap-to-surface and an auto-normal option; the line must lie within the solid; a warning if it is not perpendicular to the surfaces or crosses a material boundary. Guidance encoded in help: straight line through the thickness, normal to the mid-surface, away from singular corners ([EPCland: Local primary membrane stresses guide](https://epcland.com/local-primary-membrane-stresses-guide/)).

**Sampling.** Odd number of points, default 47 (Ansys requires ≥47 odd points and refuses an even count ([Ansys Help: Linearized Stress](https://ansyshelp.ansys.com/public/views/secured/corp/v261/en/wb_sim/ds_linearized_stresses.html))); the stress tensor at each point is interpolated from nodal-averaged values in Phase 0 (documented choice; unaveraged option in Phase 1). Nodal-averaged versus unaveraged sampling along the SCL is an unresolved practitioner question ([Eng-Tips: Stress linearization tool](https://www.eng-tips.com/threads/stress-linearization-tool.342622/)); the report states which was used.

**Local frame.** x through-thickness along the SCL (origin at the inner surface), y hoop, z meridional; the user picks a cylindrical coordinate system to define hoop, or accepts an automatic frame from the surface normal and the SCL direction. The frame is printed with every table.

**Computation.** Membrane = average of each component over the SCL; bending = linear distribution with zero at the midpoint statically equivalent to the moment about the midpoint; peak = total − (membrane + bending) ([Mackenzie, PVP2017](https://strathprints.strath.ac.uk/60871/2/Mackenzie_PVP2017_Stress_linearization_concepts_and_restrictions_in_elastic_design_by_analysis.pdf)). Discrete forms σm = Σ σi dxi / t and σb = 6 Σ σi (xi − t/2) dxi / t² with half-weight end points; membrane ± bending combined at the component level, then equivalent stresses computed from each tensor, never from averaged equivalents ([Eng-Tips](https://www.eng-tips.com/threads/stress-linearization-tool.342622/)).

**Two linearisation modes.**
- *ASME VIII-2 Annex 5-A*: bending calculated only for the hoop and meridional normal components; through-thickness normal and in-plane shear bending set to zero (Ansys exposes this as "Zero Through-Thickness Bending Stress", which zeroes SX, SXY, SXZ bending components and requires the result CS X axis along the path ([Ansys Help: Linearized Stress](https://ansyshelp.ansys.com/public/views/secured/corp/v261/en/wb_sim/ds_linearized_stresses.html))).
- *EN 13445-3 Annex C*: ± bending applied to all components.

**Outputs per SCL.** Table of membrane, bending (both ends), membrane + bending (both ends), peak (both ends), total (both ends) for six components plus von Mises and Tresca per category; values at start / mid / end (Ansys worksheet pattern); graph of total, M+B and M along the path; validity warnings (non-monotonic through-thickness normal stress, significant shear) following Mackenzie's restrictions; CSV export; figure for the report.

**Classification and reference limits (reference only).** A dropdown per SCL lets the user tag categories Pm / PL / Pb / Q / F with help text; the user enters S (allowable) and Sy; the tool computes and displays ratios against the reference limits commonly summarised as Pm ≤ S, PL ≤ 1.5S, PL + Pb ≤ 1.5S, PL + Pb + Q ≤ SPS (Mackenzie; EN 13445 as implemented in PASS/NOZZLE-FEM: Pm ≤ f, PL ≤ 1.5f, PL + Pb ≤ 1.5f, PL + Pb + Q ≤ 3f ([PASS/NOZZLE-FEM manual](https://edu.truboprovod.ru/kbase/doc/nozzle/en/500-Theory/300-CODES/320-EN.html))). The SPS = max(3S, 2Sy) formula is **[unverified in this run — confirm in VIII-2 5.5.6]**. No pass/fail text is ever printed; the ratios carry the footnote "reference limits entered by the user; classification is the engineer's responsibility". Axisymmetric options (average radius of curvature, section coordinates) are Phase 2.

### 11.5 Safety factor tool (Phase 0, M)

Derived field with theory (von Mises, Tresca / max shear, max principal, Mohr-Coulomb — Ansys's set ([Ansys Help: Mohr-Coulomb Stress Safety Tool](https://ansyshelp.ansys.com/public/views/secured/corp/v261/en/wb_sim/ds_MCSST.html))), limit source (yield / ultimate per material / custom), outputs Safety Factor, Safety Margin, Stress Ratio; display capped (Ansys caps at 15 in practice, **[unverified]**); labelled reference only; the Mohr-Coulomb help repeats Ansys's warning that brittle theories are unsafe for ductile materials and that singular stresses need fracture mechanics.

### 11.6 Reaction balance check (Phase 0, M)

Sum RF over all constrained node sets per direction from `.dat` `TOTALS=ONLY` in global coordinates versus the integrated applied loads computed at submit (9.3); report the imbalance % per direction and per load case; flag above 0.1% (roadmap report guard). Computed server-side from `.dat`, not from `.frd` FORC, to avoid averaging artefacts; `.frd` FORC is kept only for contour display. The RF caveats (includes applied loads at the same node; MPC forces missing) are handled by summing only constrained sets.

### 11.7 Tables (Phase 0, M)

Result summary: one table, every requested quantity, min / max with location coordinates, per load case (Fusion's Result Summary pattern ([Fusion 360 Studies Report example](https://fabacademy.org/2023/labs/kochi/students/sreyas-george/assignments/week2/Studies_Report_2023-02-07.html))). Modal table: mode, frequency, (Phase 1, flagged) participation X/Y/Z, effective mass, cumulative % — CalculiX stores eigenfrequencies and total effective mass in `.dat` ([PrePoMax forum: Modal analysis outputs](https://prepomax.discourse.group/t/modal-analysis-outputs/393)); per-mode participation format is **[unverified]**. Buckling multipliers (Phase 1). Solution information: solver, version, elapsed time, peak memory, warnings, iteration log. Mesh statistics (4.4).

### 11.8 Contact results (Phase 1, M)

Contour of pressure, penetration, slip, status (discrete legend); per-pair worksheet with initial status, max pressure, max penetration, unmatched slave nodes; contact pressure is non-zero only on the slave side (SimScale and CalculiX both state this).

### 11.9 Compare runs, animations, exports

| Feature | Phase | M/G |
|---|---|---|
| Compare two runs side by side, synced cameras, difference table of the result summary | 1 | G |
| Animation of deformed shape / mode shapes; export GIF (SimScale) and MP4 (Ansys users expect AVI/MP4) | 0 GIF / 1 MP4 | M / G |
| PNG screenshot with legend, title, units, deformation scale, min/max markers, project/run ID watermark; rendered server-side from a saved view at fixed resolution for reproducibility (Ansys exposes "Graphics Resolution" for the same reason ([Ansys Help: Report Preview](https://ansyshelp.ansys.com/public/Views/Secured/corp/v261/en/wb_sim/ds_Reporting.html))) | 0 | M |
| Saved views (camera + filters + legend range + visibility) reusable across runs and in the report; named cut planes and 1:1 scale bar were explicit 2026 user requests to SimScale ([SimScale forum: post-processing improvements](https://www.simscale.com/forum/t/post-processing-improvements/101004)) | 0 | M |
| CSV for every table; XLSX | 0 / 1 | M / G |
| VTU + PVD per step; surface VTP; raw `.inp/.frd/.dat/.sta/.cvg` bundle (SimScale offers a zip with case.pvd ([SimScale docs: 3rd-party post-processing](https://www.simscale.com/docs/post-processing/post-processing-via-3rd-party-solution/))) | 0 | M |
| Read-only share link to a results view | 1 | G |

### 11.10 Web viewer performance approach (Phase 0, M)

All heavy work is server-side, as SimScale does ("metadata and visualization files for browser display" produced after upload ([AWS dev.to podcast: SimScale](https://dev.to/aws/simscale-legacy-desktop-simulation-software-to-the-cloud-3a2j))): parse `.frd` once with a compiled or NumPy-vectorised reader (pure-Python ccx2paraview "needed more RAM than available" for a large file ([ParaView Discourse: CalculiX frd support](https://discourse.paraview.org/t/calculix-format-native-support-frd/7807)); ccx2paraview reads ASCII only and writes one file per step ([ccx2paraview GitHub](https://github.com/calculix/ccx2paraview))); store per-step VTU with zlib-compressed appended arrays; extract the exterior surface polydata with nodal fields, quantised (float16/uint16 scalars with min/max) and meshopt/Draco-compressed; render the surface only with three.js (WebGL2; `WebGPURenderer` exists in three.js docs ([three.js docs index](https://threejs.org/docs/index.html#api/en/renderers/WebGPURenderer)) and is a later option); perform cut planes, isosurfaces, probes and SCL sampling server-side on the full volume and stream the derived polydata or tables; LOD for the far view; keep the full volume for export. A WebGPU research prototype rendered 2–11M triangles at 19–89 FPS on a Surface Pro 7 ([TeraWeb LDAV20 paper](https://www.sci.utah.edu/~will/papers/teraweb-ldav20.pdf)), which brackets what a browser can hold; a 1M-element volume's exterior surface is a few percent of the elements (**[inferred]**, measure).

---

## 12. Automatic report

### 12.1 Why this is a Phase 0 must-have

SimScale deactivated its report function years ago and still redirects users to screenshots and ParaView ([SimScale forum 85338](https://simscale.com/forum/t/meshing-and-post-processor-pdf-export/85338)); Ansys Report Preview is a table-per-tree-object inventory in HTML/MHT/Word/PPT ([Ansys Help: Report Preview](https://ansyshelp.ansys.com/public/Views/Secured/corp/v261/en/wb_sim/ds_Reporting.html)); SolidWorks produces Word reports with selectable chapters, logos, standard text and assumptions ([Solid Solutions blog](https://solidsolutions.co.uk/blog/2011/10/simulation-reports)); Fusion's HTML report is header + settings + materials + mesh + per-load-case constraints/loads with images + result summary + plots ([Fusion 360 Studies Report example](https://fabacademy.org/2023/labs/kochi/students/sreyas-george/assignments/week2/Studies_Report_2023-02-07.html)). None contains convergence evidence, equilibrium checks, assumptions beyond free text, or acceptance context. Enterprise reviewers expect exactly those: NAFEMS practice calls for a checked front sheet/header/footer, every figure and table cited, hand-calculation cross-checks, free-body checks, "use only approved software and release versions", and inputs mapped to requirements ([NAFEMS India webinar](https://www.nafems.org/downloads/india/webinar/mar_10/accepted_fe_practices_nafems_india.pdf)). ASME VIII-2 Part 5 practice expects the failure modes addressed (plastic collapse, local failure, buckling, ratcheting/fatigue), the method (elastic with categorisation, limit load, elastic-plastic), SCL locations and classification ([Becht: Design by Analysis](https://becht.com/?p=1150)).

### 12.2 Structure (sections in order; M/G; user-selectable per 12.3)

| # | Section | Content | M/G |
|---|---|---|---|
| 1 | Cover / title block | Project, equipment tag, document number, revision, date, author, checker, approver, company logo, client logo (G), software name + version, solver name + pinned version, mesher version, "analysis tool — no compliance verdict" disclaimer, Community watermark where applicable | M |
| 2 | Revision table and sign-off lines | Rev, date, description, by/checked/approved | M |
| 3 | Scope and objective | User text with template prompts | M |
| 4 | Assumptions | Auto-generated list from the model (linear elastic, small deformation, bonded contact, nodal-averaged stresses, steady state …) plus user text | M |
| 5 | Codes and standards referenced | User-selected list, labelled "for reference" | M |
| 6 | Units | Display units and deck unit system | M |
| 7 | Geometry | Parts table (name, material, volume, mass, bbox), simplifications/defeaturing applied, geometry check summary, figures | M |
| 8 | Materials | Property table per material with the source field; temperature tables as sub-tables and plots | M |
| 9 | Mesh | Element type/order, counts, DOF, quality statistics table with warn/fail columns, histogram figure, mesh figures (global + sections), local sizing table; convergence table/plot when the helper ran | M (convergence G in Phase 0, M in Phase 1) |
| 10 | Connections | Bonded pairs table (master/slave, area, tolerance, unmatched nodes); contact pairs with type, μ, stiffness factor (Phase 1); bolts | M |
| 11 | Supports and loads | One table per category with scope, magnitude, CS, steps, and an image per item (Fusion pattern); load-case / combination table | M |
| 12 | Analysis settings | Analysis type, solver, steps/increments, NLGEOM, output requests; keyword summary (L3 users may include the full keyword list) | M |
| 13 | Solution information | Solver version, run ID, date, machine tier, elapsed time, peak memory, iterations, warnings verbatim, failure class | M |
| 14 | Verification record | Reaction-vs-applied balance table per load case and direction with imbalance %; unit checks; mesh quality gate outcome; ERR error-estimate summary; integration-point vs nodal maximum ratio; rigid-mode count (modal); hand-calculation comparison slot (user-entered value, source, % difference); link and hash of the nightly verification dossier page for the solver/mesher versions used (the "every report carries a benchmark link" commitment) | M |
| 15 | Result summary | Min/max/location per quantity per load case | M |
| 16 | Result figures | User-selected saved views rendered server-side at fixed resolution with legend, deformation scale, caption; automatic standard views (G) | M |
| 17 | Probes, paths and SCL tables | Probe values; path plots; per-SCL linearisation tables in the local frame with category tags and user-entered reference limits as ratios, no verdict | M |
| 18 | Modal / buckling tables | Frequency table (participation columns only when the flag is on); load multipliers (Phase 1) | M |
| 19 | Conclusion | User text | M |
| 20 | Appendix | Input deck listing (full or summary), download links/hashes for `.inp/.frd/.dat/VTU`, mesh file hash, run manifest | M |

### 12.3 User control

A report builder panel lists sections with checkboxes and drag ordering, a title-block form (saved per project and per organisation), logo upload, figure picker from saved views, template selection (Default, Pressure-vessel DBA, Machine-design check, Academic), per-section "standard text" blocks editable by the organisation (SolidWorks pattern), and a live preview. Report generation is a background job (Ansys blocks the UI during generation; ClearFEA does not).

### 12.4 Formats

PDF (M, Phase 0) and DOCX (M, Phase 0, because SolidWorks and Ansys users paste into their own templates), HTML (G). Figures are PNG at a configurable resolution; tables are real tables in DOCX. The report embeds the run ID and a content hash on every page footer so a reviewer can match a printed copy to the stored run.

### 12.5 What enterprise reviewers expect (acceptance checklist built into the template)

Software name, version and solver version; material property source; load-case definitions; reaction balance; mesh justification and quality; assumptions; the analysis method named; SCL locations shown on a figure; a revision-controlled front sheet. IRClass accepts "established" software documented by name, version and date (roadmap report), so the verification record and version pinning are the enabling features. The report never prints pass/fail; it prints limits the user entered and the computed ratios.

### 12.6 Verification record contents (per run)

Solver and mesher versions with build hashes; the dossier page for those versions (Tier A pass status, Tier B convergence tables); the reaction balance; the mesh gate; the error estimate; the IP/nodal ratio; the run's own 3-mesh convergence table when available; the user's hand-calculation slot. This is the artefact that converts "open solver" from a liability into a documented, auditable tool.

---

## 13. Platform UI

### 13.1 Workbench layout (Phase 0, M)

SimScale's Workbench is the reference: Navigation Tree (geometries and meshes above, simulations below), Settings Panel that floats over the viewer, Scene Tree of bodies/faces/sets, Viewer Toolbar (view mode, render mode, selection-mode picker, box select, mesh clip), orientation cube, central Viewer, and a Job Status Panel ([SimScale Platform docs](https://www.simscale.com/docs/platform/)). Ansys's layout contributes the Details pane, Messages window, Worksheet, Graph/Tabular Data and a status bar with selection feedback ([Ansys Help: Meshing interface overview](https://ansyshelp.ansys.com/public/Views/Secured/corp/v261/en/wb_msh/msh_interface.html)).

| Region | Content | Notes |
|---|---|---|
| Left: Project tree | Geometries (with versions), Meshes, Simulations (each with its setup tree), Runs | Status mark per node; "+" to add; search/filter (G) |
| Centre: Viewer | 3D scene, toolbar, orientation cube, legend, section-plane widget, scale bar (G) | Full-screen toggle (F11) |
| Right/floating: Settings panel | Bound to the selected node; Enter saves, Esc discards, navigation autosaves ([SimScale Platform docs](https://www.simscale.com/docs/platform/)); Simple/Advanced mode toggle; L3 keyword preview strip at the bottom | – |
| Bottom (collapsible): Messages pane | Errors / Warnings / Info with counts, filters, Merge similar, Go to object, Show problematic geometry (Ansys Messages window ([Ansys Help: Messages window](https://ansyshelp.ansys.com/public/Views/Secured/corp/v252/en/wb_sim/ds_mess_win.html))) | New messages pop for 5 s then collapse to a status-bar count |
| Bottom-right: Job status panel | Current and recent jobs with state, elapsed, cost vs estimate, progress | Click a finished job for exact resources used (SimScale) |
| Top bar | Project name, units default, wallet balance / free quota remaining, notifications bell, help, user menu | Wallet always visible (Section 15) |

### 13.2 Tree status marks

| Mark | Meaning | Source convention |
|---|---|---|
| Grey circle | Optional, untouched | SimScale blue circle = optional |
| Yellow "?" | Required input missing (under-defined) | Ansys Underdefined; SimScale red circle |
| Red "×" | Error / conflict | Ansys Error; SimScale crossed icon |
| Green check | Complete | Both |
| Grey strike | Suppressed | Ansys Suppressed |
| Orange outline | Potential problem with a matching Messages entry | Ansys orange highlight ([Ansys Help: Outline conventions](https://ansyshelp.ansys.com/public/Views/Secured/corp/v261/en/wb_sim/ds_Outline_Conventions.html)) |
| Clock / yellow bolt / green bolt / check / red bolt | Run: queued / not solved / solving / done / failed | Ansys solve icons |
| Circular arrows + warning | Geometry outdated (new version uploaded) | SimScale |

### 13.3 Settings panel conventions

Field order: scope first, then Define By, then magnitudes with unit dropdowns, then coordinate system, then Advanced disclosure (L2/L3), then Suppressed. Every numeric field accepts typed units ("25 mm", "3 ksi") and converts (PrePoMax converts typed values into the model unit on Enter ([PrePoMax v2.6.0 manual](https://prepomax.fs.um.si/wp-content/uploads/2026/09/PrePoMax-v2.6.0-manual.pdf))). Tabular inputs open a table editor with graph preview (SimScale table/formula widget). Help icon per field links to the manual page and, at L3, shows the generated keyword.

### 13.4 Dashboard and project page

New-project dialog: Title, Description, Category, Tags, default unit system, Visibility (private by default on every tier; SimScale's Community projects are public, which is the gap ClearFEA fills), "Allow API access" (SimScale per-project flag ([SimScale Dashboard, Folders and Spaces](https://www.simscale.com/docs/platform/dashboard-folders-and-spaces/))). Dashboard: project cards with last run status, folders, shared-with-me, public gallery (opt-in publication earns extra free quota per the roadmap), usage panel (runs this month, quota, wallet), announcements. Project page: geometries with versions, simulations, runs table (name, state, machine, duration, cost, charged/not-charged colour), run comparison (Phase 1), report list, sharing panel, activity log.

### 13.5 Run status panel and notifications

As 10.6; the run dialog before submit shows recommended tier with override, estimated seconds and cost, `max_runtime`, `max_cost`, and the Community quota impact. Notifications: in-app bell and email on finished / failed / cancelled with status, names, runtime and cost; separate toggles for mesh and run events; weekly usage digest (G).

### 13.6 First-run experience

A lightweight overlay tour (no vendor documents a first-run tour; SimScale relies on an interactive demo and tutorials ([SimScale Platform docs](https://www.simscale.com/docs/platform/))) plus a "Tutorial: bracket" project pre-loaded with a STEP, a run and a report, and a "Nozzle on shell" template project in Phase 1. Empty states in every panel say what to do next.

### 13.7 Keyboard shortcuts (Phase 0, M; Ansys-compatible where possible)

Enter/Esc (panel); `a`/F7 fit; `b` box select; `h` hide selection; F9 / Ctrl+F9 / Shift+F9 hide / isolate / show all bodies; F8 / Shift+F8 faces; F6 render mode; Ctrl+B/F/E/P and 1–4 selection filters; Ctrl+A select all of the active filter; N create saved selection; I selection information; F2 rename; F3 find in tree; numpad views; Ctrl+Z/Y undo/redo of setup edits (G; no vendor doc describes undo for web FEA, so scope it to tree edits only). A key-map page lists them; a custom key map import/export is G (Ansys has a Key Assignments pane).

### 13.8 Dark mode and accessibility

Dark theme from Phase 0 (Ansys has a Color Theme section; SimScale documents none); contours use colour maps that remain legible in both themes; WCAG 2.1 AA as the target for all non-viewer UI (procurement increasingly asks for an Accessibility Conformance Report; a VPAT costs about $350 plus a $1,250–2,750 audit and 2–4 weeks ([Accessible.org: VPATs for SaaS](https://accessible.org/vpats-saas/))) — produce the ACR when the first university or government buyer asks. Keyboard navigation of the tree and panels; screen-reader labels on all form fields; legend values available as a table for non-visual access.

### 13.9 Responsiveness

Desktop-first; the viewer and tree need ≥1280 px. Tablet view shows the project page, run status and reports but not the full workbench (G). Phone: notifications and run status only.

---

## 14. User management and sharing

### 14.1 Authentication

| Feature | Phase | M/G | Notes |
|---|---|---|---|
| Email + password with verification | 0 | M | Salted hashes; disposable-email blocklist (roadmap report) |
| Google OIDC | 0 | M | SimScale offers Google and Microsoft Entra via OIDC with automatic account linking by email ([SimScale KB: Single Sign-On](https://www.simscale.com/knowledge-base/simscale-single-sign-on-sso/)) |
| GitHub OIDC | 0 | M | Natural for an AGPL audience; no FEA vendor offers it |
| Microsoft OIDC | 1 | M | Enterprise users |
| TOTP 2FA | 1 | G | None of the three simulation vendors documents native 2FA; OIDC covers most needs |
| "SSO only" org toggle | 1 | G | SimScale pattern |
| SAML 2.0 with enforcement; SCIM | 2 | G | Onshape ships Enterprise SAML but explicitly no SCIM ([Onshape tech tip](https://www.onshape.com/en/resource-center/tech-tips/manage-users-teams-onshape-standard-professional-enterprise-plans)) |
| Session list with revoke; password/session policies | 1 | G | Rescale admins set password rules, session duration and failed-login handling ([Rescale Security](https://rescale.com/security/)) |
| Cloudflare Turnstile at signup and submit | 0 | M | Free tier abuse control (roadmap report) |

### 14.2 Organisations and workspaces (Phase 1, M for Team plan)

Organisation object with members, a shared wallet, policies ("members may publish public projects": SimScale org admins allow/disallow this ([SimScale Dashboard, Folders and Spaces](https://www.simscale.com/docs/platform/dashboard-folders-and-spaces/))), organisation materials and report templates, and Spaces (SimScale Teams/Enterprise feature; default Restricted; sharing No / Within space / Within organisation). Every user keeps a personal "My projects" space that cannot be deleted.

### 14.3 Roles matrix

| Capability | Owner | Admin | Member | Viewer | Guest (per project) |
|---|---|---|---|---|---|
| Billing, plan, wallet top-up | ✓ | ✓ | – | – | – |
| Invite / remove users; set per-member budgets | ✓ | ✓ | – | – | – |
| Org policies, SSO, materials, templates | ✓ | ✓ | – | – | – |
| Create projects / simulations / runs | ✓ | ✓ | ✓ | – | – |
| Edit shared project | ✓ | ✓ | ✓ (if shared Edit) | – | ✓ (if shared Edit) |
| View results and reports | ✓ | ✓ | ✓ | ✓ | ✓ |
| Copy project | ✓ | ✓ | ✓ | ✓ (if Copy) | ✓ (if Copy) |
| Export / download raw results | ✓ | ✓ | ✓ | policy | policy |
| Transfer ownership | ✓ | ✓ | own projects | – | – |
| Delete org | ✓ | – | – | – | – |

The small fixed role set follows SimScale (org admin + project owner + space Admin/Edit/Copy/View) and Rescale (Organization Admin / Workspace Admin / member); Onshape Enterprise's View/Comment/Export/Edit/Link/Share/Copy permission types inform the per-project sharing modes ([Onshape Enterprise FAQ](https://www.onshape.com/en/enterprise/faq)). Custom roles are Phase 2.

### 14.4 Invitations and sharing

Invite by email with optional admin confirmation (SimScale: "Admins must confirm invitations that members send" ([SimScale Dashboard, Folders and Spaces](https://www.simscale.com/docs/platform/dashboard-folders-and-spaces/))). Project sharing modes: Can view, Can copy (default), Can edit (SimScale levels ([SimScale Collaboration docs](https://www.simscale.com/docs/platform/collaboration/))); share with a user, a team, or "Share with support" with an expiry. Link sharing points to the current state; a copy is an immutable snapshot that does not receive later changes (SimScale semantics). Public gallery publication is explicit and reversible.

### 14.5 Ownership transfer and offboarding

Removing a user forces the admin to choose an inheritor for all projects the user owned (SimScale) or to deactivate-and-delete versus deactivate-and-transfer (Rescale; transferred jobs keep billing storage to the original owner, which ClearFEA does not copy ([Rescale Workspaces](https://rescale.com/documentation/main/rescale-advanced-features/workspaces/))). Data from disabled accounts stays preserved for the organisation (Onshape); trash is restorable for 30 days.

### 14.6 Data export and deletion

Self-service export of a project (STEP, setup JSON, decks, results bundle, reports) and self-service account deletion with a 30-day grace period, satisfying GDPR access, portability and erasure within about a month, plus a published subprocessor list and a DPA template for Team customers ([GDPR.eu checklist](https://gdpr.eu/checklist/); SimScale publishes a subprocessor table ([SimScale data privacy](https://www.simscale.com/legal/data-privacy))). Neither SimScale nor Rescale documents a self-service deletion flow, so this is a modest differentiator.

### 14.7 API keys

Per-user API keys managed on the account page (SimScale pattern) with scopes read / write / run, expiry, last-used, and a per-project "API access allowed" flag; keys are shown once; org admins can revoke any key; all key use is in the audit log. Phase 0 ships the key management page because the UI consumes the same API; the public API documentation is Phase 1.

---

## 15. Billing and plans

### 15.1 Model

Prepaid wallet with top-ups (minimum $20 / ₹1,000, roadmap report), per-second machine rates published per tier, credits valid 12 months; plans: Self-host (free), Community (hosted free), Pay-as-you-go, Pro ($12/month or $120/year with equal credits included, priority queue, larger machines, no watermark, longer retention, templates), Student (~$5/month, verified), Team/Institution (on request). Fusion's token model (0/3/6/11 tokens per study type with no refund policy ([Autodesk Flex pay-per-result rate sheet](https://autodesk.com/flexratesheet-ppr))) and the criticism that per-use pricing discourages iteration and causes purchasing delays ([DEVELOP3D](https://develop3d.com/simulation/simulation-a-what-cost/)) are the counter-examples ClearFEA's estimate-first, pay-by-cause model answers.

### 15.2 Estimate versus actual

Every run stores `estimate_seconds`, `estimate_cost`, `actual_seconds`, `actual_cost`; a hold of estimate × 1.3 (or the user's `max_cost`) is placed at submit and settled on completion; the ratio feeds the estimator and is shown on the run row.

### 15.3 Billable window and the Hetzner rounding problem

Users are billed from solver-container start to end (boot absorbed as platform overhead, as SimScale absorbs instance boot with pooled EBS ([AWS dev.to podcast: SimScale](https://dev.to/aws/simscale-legacy-desktop-simulation-software-to-the-cloud-3a2j))). Hetzner bills a server for a full hour even if it runs minutes ([Hetzner billing FAQ](https://docs.hetzner.com/cloud/billing/faq/)), so a 90-second job costs the platform an hour of CCX23 while the user pays seconds. Rules: (a) a 60-second per-run minimum (mirrors AWS's 1-minute minimum); (b) short paid jobs (< 5 min estimate) run on the Community box or Cloudflare Containers in a paid priority lane; (c) AWS per-second for medium jobs, Hetzner for long jobs; (d) a Phase 2 warm pool of stopped EC2 instances (stopped instances cost only EBS ([Depot: faster EC2 boot time](https://depot.dev/blog/faster-ec2-boot-time))).

### 15.4 Budgets and alerts

Per-user and per-org monthly caps with alerts at 50 / 80 / 100% (Rescale's non-configurable defaults ([Rescale Flexible Budgets](https://rescale.com/documentation/main/administration-portals/financials/flexible-budgets/))); Strict mode terminates running jobs when the cap is hit, Soft mode lets them finish; new submissions queue until the budget covers them; Rescale checks only the first hour at submission, whereas ClearFEA checks the full hold. Project-scoped budgets are G.

### 15.5 Invoices and tax

India: GST at 18% on software/SaaS, CGST + SGST intrastate or IGST interstate, GSTIN on the invoice, e-invoicing via the IRP above 5 crore INR turnover, exports zero-rated ([Stripe: India GST guide](https://stripe.com/resources/more/india-vat-tax)); Razorpay issues invoices from the dashboard or API ([Razorpay Invoices docs](https://razorpay.com/docs/payments/invoices/)). Abroad: a merchant of record (Paddle / Lemon Squeezy, 5% + 50¢) handles VAT because a part-time founder cannot register everywhere (roadmap report). Invoice PDFs carry GSTIN/SAC and the tax split for Indian customers and 0%-export treatment for foreign ones; a chartered accountant confirms the SAC code before launch. Purchasing-power parity applies to the platform fee only, never to machine-second rates.

### 15.6 Failed-run policy and ledger

Pay-by-cause as in 10.7, published on the pricing page. Double-entry ledger in D1: `accounts`, `journal_entries` (idempotency_key unique), `postings` summing to zero per entry; lifecycle hold → settle → refund; idempotency keys `run:<id>:hold`, `run:<id>:settle`, `stripe:<event_id>`, `razorpay:<event_id>`; webhook handlers verify signatures, dedupe by event id, enqueue and return 200 quickly because Stripe may deliver events more than once, out of order, and retries for up to 3 days ([Stripe webhooks docs](https://docs.stripe.com/webhooks)); Razorpay semantics assumed similar (**[unverified]**).

### 15.7 Free-tier quota display

Community: private projects, 100k-node cap (75k and ≤10 modes for modal), 10 runs/day and 50/month counted only when a run reaches the solver, 1 running + 2–3 queued, 180 s solve / 300 s job hard kill, 500 MB–1 GB storage, raw results deleted after 7–14 days unless pinned, +50% quota for publishing to the gallery (roadmap report). The header shows "Runs today 3/10 · this month 21/50 · nodes cap 100k"; the pre-run check refuses over-cap jobs with "this model is 340k nodes; run on paid for about $0.04".

### 15.8 Usage export

CSV of runs with machine, seconds, rate, amount, class, project and user; monthly statement PDF; org-level usage report per user/project (SimScale analytics lists users, active users, jobs, success rates and quota usage per project ([SimScale Dashboard, Folders and Spaces](https://www.simscale.com/docs/platform/dashboard-folders-and-spaces/))).

---

## 16. Admin panel (operator)

No simulation vendor publishes its internal operator tooling; the specification below combines SimScale's customer-admin analytics, Rescale's budget controls and open-source SaaS admin patterns (Makerkit: stats tiles, user search, impersonate with banner, ban, session revoke ([Makerkit admin overview](https://makerkit.dev/docs/nextjs-drizzle/admin/overview)); Cal.com: impersonation gated by a user opt-in toggle and fully audited ([Cal.com admin docs](https://cal.com/docs/enterprise-features/admin))). It is a thin `/admin` area inside the same app keyed by a DB-level role, which fits the Workers + D1 stack.

| Area | Phase 0 (M) | Phase 1 (M) | G |
|---|---|---|---|
| Metrics tiles | Signups, active users (24 h / 30 d), runs, success rate, failures by class, spend vs cloud bill, revenue, estimate-error ratio | Conversion, MRR, churn | Grafana embed |
| Users | Search/filter by email, plan, status; profile, sessions (revoke), projects, runs, wallet; ban/unban with reason; delete (GDPR) | Org membership view | Bulk actions |
| Plans and credits | View balance; manual credit grant / refund with reason, written to the ledger and audit log | Plan changes; invoice resend | Coupons |
| Job monitor | Queued / running / failed list with state, tier, provider instance id, elapsed, cost; kill; view live log; reclassify failure (user ↔ platform) with reason | Requeue on a different provider | Queue priority override |
| Fleet and cost | Active VMs vs active runs (orphan reconciler status), provisioning latency, per-provider spend, free-box slot utilisation and queue depth | Spot interruption stats | Forecast |
| Abuse flags | Top users by runs/day, many accounts per IP/ASN, identical STEP hashes across accounts, CPU time per user (roadmap report controls) | Escalation switches (phone OTP, card verification) | Automated holds |
| Feature flags | Per-user / per-org / global flags (e.g. participation factors, no-separation contact, Large tier) | Percentage rollouts | – |
| Announcements | Maintenance banner, release notes pop-up; EnterpriseReady "change management" ([EnterpriseReady](https://www.enterpriseready.io/)) | Scheduled | – |
| Audit log | Every admin action, login, key use, sharing change, billing event; who/when/from where (Onshape records all data access this way ([Onshape Enterprise FAQ](https://www.onshape.com/en/enterprise/faq))) | Export | Org-visible audit log |
| Impersonation | Only with user opt-in toggle, banner showing the admin, every action audited (Cal.com); admins cannot be impersonated (Makerkit) | – | – |
| Verification-suite status | Last nightly result per tier and case, pass/fail history, the published dossier link, estimator calibration drift | Release gating view | – |
| Self-host parity | Same admin area ships in the self-hosted stack with the fleet view replaced by local-worker status | – | – |

---

## 17. Backend architecture

### 17.1 Components

| Component | Technology | Role |
|---|---|---|
| Web app | SPA (three.js viewer) served from Cloudflare | Workbench, dashboard, admin |
| API | Cloudflare Workers (`/v1`, OpenAPI) | Auth, projects, estimates, runs, wallet; also the public API |
| Control plane | Cloudflare Workflows (one instance per run) + Queues (submission, DLQ) + Durable Objects (one per run for live log fan-out) | Durable state machine; Workflows allow unlimited wall-clock per step, 10,000 retries per step, 1 GB state ([Workflows limits](https://developers.cloudflare.com/workflows/reference/limits/)); Queues give 100 retries, DLQ, 14-day retention ([Queues limits](https://developers.cloudflare.com/queues/platform/limits/)) |
| Metadata | D1 (10 GB hard cap per database, single writer, 2 MB row cap ([D1 limits](https://developers.cloudflare.com/d1/platform/limits/))) | Pointers-only schema; Postgres on self-host |
| Artefacts | R2 (free egress, $0.015/GB-month, free deletes, presigned URLs 1 s–7 days generated by an S3 client ([R2 pricing](https://developers.cloudflare.com/r2/pricing/); [R2 presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/))) | STEP, meshes, decks, logs, results, reports |
| Light compute | Cloudflare Containers (largest standard-4 = 4 vCPU / 12 GiB / 20 GB, cold start 1–3 s, billed per 10 ms ([Cloudflare Containers limits](https://developers.cloudflare.com/containers/platform-details/limits/); [Cloudflare Containers platform details](https://developers.cloudflare.com/containers/platform-details/))) | STEP tessellation, small/medium meshing, `.frd` → VTU, surface extraction, report rendering, zip bundling |
| Paid solver compute | One fresh VM per run: Hetzner CCX (dedicated vCPU) or AWS EC2 (r7a/c7a) | SimScale runs batch jobs one per EC2 instance with Spot first and On-Demand fallback ([AWS dev.to podcast: SimScale](https://dev.to/aws/simscale-legacy-desktop-simulation-software-to-the-cloud-3a2j)) |
| Free compute | One flat-rate dedicated box (Hetzner AX41/AX42) with 4 sandboxed slots | Community tier and nightly verification suite |
| Worker image | `clearfea-worker`: Ubuntu + Gmsh (GPL2+ with linking exception ([gmsh.info](https://gmsh.info/))) + ccx built with PaStiX and SPOOLES + Python post-processor; stage entrypoints `tessellate`, `mesh`, `solve`, `post` | Same image everywhere: VM, Containers, free box, self-host |
| Payments | Razorpay (INR) + merchant of record (rest of world) | Webhooks → Queue → ledger |

### 17.2 Why not Kubernetes / Batch

One-VM-per-job needs no scheduler; Workflows provide the durable state machine; AWS Batch would hide the per-second machine timestamps the ledger needs and tie the stack to AWS (**[inferred]**). The self-host orchestrator is a small Node service over Postgres `SELECT … FOR UPDATE SKIP LOCKED` ([PostgreSQL SELECT docs](https://www.postgresql.org/docs/current/sql-select.html)).

### 17.3 Job state machine

`draft → queued → estimating → provisioning → booting → preprocessing(mesh) → solving → postprocessing → uploading → done | failed(user) | failed(platform) | cancelled | timed_out`. The run's Workflow is the single writer; transitions use compare-and-set (`UPDATE runs SET state=? WHERE id=? AND state=?`); every transition appends a `run_events` row (ts, from, to, reason, actor). Worker heartbeats every 10–30 s carry elapsed seconds and progress; N missed heartbeats → `failed(platform)`, VM deleted, hold released. Provisioning errors (capacity, Hetzner's 3,600 req/h limit) retry with backoff and alternate location/tier; solver failures are never auto-retried (deterministic); upload failures retry from the worker.

### 17.4 Worker pipeline

1. **tessellate**: OCC import (`gmsh.model.occ.importShapes`) → healing → checks → `generate(2)` with curvature sizing → per-face triangle ranges + face-tag index → glTF/binary to R2.
2. **mesh**: Gmsh with the mapped options (4.9), physical groups from saved selections, order 2 with high-order optimisation, quality analysis, `.msh`/`.inp` mesh block, statistics JSON; wrapped in `timeout` + cgroup memory limit because Gmsh has no built-in timeout.
3. **deck**: Jinja-templated `.inp` — `*NODE`, `*ELEMENT,TYPE=C3D10`, sets from physical groups, materials, sections, `*TIE`, `*BOUNDARY`, loads, `*STEP` blocks, output requests — stored in the run snapshot.
4. **solve**: `ccx -i job` with `OMP_NUM_THREADS`/`CCX_NPROC_*` (10.2) under `systemd-run --scope -p MemoryMax=…` or Docker `--memory` with swap off; `timeout --signal=TERM --kill-after=30s`; `stdbuf -oL` stdout to log file + DO stream; `.sta`/`.cvg` parsed for progress; status from "Job finished" / `*ERROR` strings.
5. **post**: compiled/vectorised `.frd` reader → per-step VTU (zlib appended arrays) + surface VTP + manifest JSON; `.dat` parser for reactions, eigenvalues, buckling factors, integration-point maxima; derived fields (von Mises, principals, signed von Mises — frd-reader produces the same set ([frd-reader quickstart](https://frd-reader.pyvista.org/gallery/plot_a_quickstart.html))); upload by presigned PUT.
6. **report** (Container job): server-side renders of saved views + DOCX/PDF generation.

Code_Aster (Phase 1 shells): Gmsh MED export → official `codeastersolver/codeaster-mpi` image via `as_run` with a per-run export file ([codeaster/container](https://github.com/codeaster/container)) → MED results → converter.

### 17.5 Machine provisioning

| Provider | Billing | Boot | Use |
|---|---|---|---|
| AWS EC2 Linux | Per second, 1-minute minimum; Spot interrupted in the first hour is free, 2-minute best-effort notice polled every 5 s via IMDS ([AWS Spot billing](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/billing-for-interrupted-spot-instances.html); [AWS Spot notices](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/spot-instance-termination-notices.html)) | "A minute or two" (SimScale CTO); 5 s possible with warmed EBS + stop/start ([Depot](https://depot.dev/blog/faster-ec2-boot-time)) | Medium jobs, HiMem tier, Phase 2 spot economy tier (opt-in, restartable analyses, billed only for the successful attempt) |
| Hetzner Cloud CCX | Hourly rounded up, billed while the server exists ([Hetzner billing FAQ](https://docs.hetzner.com/cloud/billing/faq/)); API 3,600 req/h with action polling ([Jentic Hetzner Cloud API summary](https://jentic.com/apis/hetzner-cloud)) | Undocumented; measure (1–3 min **[inferred]**) | Long jobs; EU region |
| Slim image | Bake solvers into the AMI/snapshot; no multi-GB fetch at boot (SimScale's lesson: pre-warmed EBS volumes with the software installed) | – | – |
| Secrets | cloud-init `user_data` injects only a one-time run token (JWT scoped to the run); the worker exchanges it for presigned R2 URLs and the DO WebSocket URL; provider keys live only in Worker secrets; the VM is deleted from the control plane, never from inside | – | – |
| Orphan reconciler | Cron every 5 min compares provider instance lists with active runs and deletes strays — the single most important cost-safety job | – | – |

### 17.6 Storage and retention

Entities: org → project → geometry (immutable, content-hash id) → simulation (mutable) → run (immutable snapshot: JSON copy of the spec + hashes of every input) → artifact (R2 key, sha256, bytes, kind). Content-addressed keys `cas/<sha256>` dedupe identical STEP files and identical meshes (same geometry hash + mesh-settings hash ⇒ mesh cache hit), which also makes the nightly suite cheap. Run layout `runs/<id>/{deck.inp, mesh.msh, log.txt, results/step_NNNN.vtu, surface.vtp, manifest.json, bundle.zip (lazy)}`. Retention: Community 7–14 days for volume results (manifest, surface, log and report kept longer); paid 90 days default with a Pin flag; Infrequent Access transition after 30 days (30-day minimum, $0.01/GB-month ([R2 pricing](https://developers.cloudflare.com/r2/pricing/))); per-org storage counter in D1. Logs stream through the DO and persist to R2, never to D1.

### 17.7 Cloudflare limits that shape the design

Workers request body 100–200 MB → direct-to-R2 presigned PUT (≤5 GiB single part) or multipart from the browser ([Workers limits](https://developers.cloudflare.com/workers/platform/limits/); [R2 limits](https://developers.cloudflare.com/r2/platform/limits/)); Queue messages ≤128 KB → IDs only; D1 10 GB and 2 MB rows → pointers only, mesh stats and logs in R2, Postgres migration path kept (ANSI SQL, plain-SQL migrations); DO WebSocket hibernation keeps thousands of log viewers connected without billing idle time, batching messages every 50–100 ms ([DO WebSockets best practices](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)); Containers ≤4 vCPU / 12 GiB → pre/post stages only.

### 17.8 Metering ledger

Per run: `provision_requested_at`, `vm_ready_at`, `solve_started_at`, `solve_ended_at`, `vm_deleted_at`, `tier`, `rate_per_s`, `provider`, `provider_instance_id`, `exit_class`; both worker-reported and control-plane-observed timestamps, billing the lower if they diverge beyond tolerance. Ledger and idempotency as 15.6.

### 17.9 Isolation

Paid runs: fresh VM (VM-grade isolation inherent) plus, inside, a non-root container with `--network none` after inputs are fetched, read-only rootfs, `/work` tmpfs/NVMe, `--pids-limit`, seccomp default, IMDS blocked on AWS; gVisor is unnecessary on single-tenant VMs and adds syscall overhead ([gVisor docs](https://gvisor.dev/docs/)). Shared free box: rootless container per job with all capabilities dropped, cgroups cpus=2 / memory=6 GB / swap off / pids≈256, SIGKILL at the wall-clock limit, `.frd` size cap, plus gVisor `runsc` or Firecracker microVMs (125 ms boot, ≤5 MiB overhead, KVM required ([Firecracker SPECIFICATION.md](https://raw.githubusercontent.com/firecracker-microvm/firecracker/main/SPECIFICATION.md))) as the extra layer. Input validation: STEP size caps; STEP parsed in a separate short-lived container; sha256 verified after upload; keyword allow-list for bring-your-own decks; no user executables ever.

### 17.10 Observability, backups, DR

Metrics (`run_duration_s{tier,stage}`, `provision_latency_s{provider}`, `failure_total{class}`, `queue_depth`, `estimate_error_ratio`, `spot_interruptions_total`, `wallet_negative_balance_total`) pushed to a hosted Grafana/Prometheus or Workers Analytics Engine (choice **[unverified]**); alerts on DLQ > 0, provisioning failure rate, orphaned VMs. Backups: D1 Time Travel 30 days ([D1 limits](https://developers.cloudflare.com/d1/platform/limits/)) + nightly export to R2; R2 write-once CAS keys; restore = run the self-host compose stack from exports. Status page: static page fed by the verification suite and an external uptime pinger.

### 17.11 Self-hosting stack (Phase 0, M)

`docker compose up` after `clearfea init`: `api` (Worker code under a local runtime or a thin Node/Hono port), `postgres` (or SQLite for single user), `minio` (S3 API, same presigned-URL path as R2), `orchestrator` (Workflow interface over Postgres + SKIP LOCKED), `worker` (same image), `caddy` (TLS). Three narrow interfaces keep parity: `Store` (D1 / Postgres), `Blob` (R2 / MinIO), `Queue/Durable` (Cloudflare / Postgres loop), plus `ComputeProvider` (`hetzner`, `aws`, `local-docker`, `static-host`). Licensing: ccx is GPL-2.0-only and Code_Aster GPLv3; both stay separate executables invoked by subprocess (mere aggregation), and self-host images that ship them must ship their corresponding source (roadmap report); PaStiX + SPOOLES is the default solver build, MKL PARDISO opt-in; Gmsh's Blossom recombination code is licensed only for use within Gmsh, so Gmsh is always called as its own program.

### 17.12 API, SDK and MCP

REST `/v1` with per-user `X-API-Key` (SimScale's header ([simscale-python-sdk on GitHub](https://github.com/SimScaleGmbH/simscale-python-sdk))), OpenAPI published, RFC 9457 problem+json errors with stable codes (`insufficient_credits`, `tier_unavailable`), Idempotency-Key on run creation, documented rate limits. Resources: `POST /projects`, `POST /geometries` (→ upload URL), `GET /geometries/{id}/preview`, `POST /simulations`, `POST /simulations/{id}/estimate`, `POST /simulations/{id}/runs` (tier, max_cost, max_runtime, economy), `GET /runs/{id}`, `POST /runs/{id}/cancel`, `GET /runs/{id}/log?from=`, `WS /runs/{id}/stream`, `GET /runs/{id}/artifacts`, `GET /runs/{id}/download`, `GET /wallet`, `GET /wallet/ledger`. Python SDK generated from OpenAPI with a `clearfea.run(spec).wait()` convenience; webhooks for run finished/failed (G); MCP server exposing `list_projects`, `upload_geometry`, `estimate`, `submit_run`, `get_run`, `stream_log`, `get_results_summary` and run-manifest resources — the community CalculiX MCP's tool list (parse deck, modify variable, run, read key results, export for viewer, optimise) is the demand signal ([CalculiX MCP listing](https://mcpservers.org/servers/github-com-cai-aa-cae-agent-hub-tree-main-mcp-calculix)). SimScale gates its API to the Enterprise plan ([SimScale API and SDK documentation](https://www.simscale.com/docs/platform/api-and-sdk-documentation/)); ClearFEA offers it on Pro and self-host.

---

## 18. Security and compliance roadmap

### 18.1 Beta posture (Phase 0)

Matches the non-certified claims SimScale and Onshape make: TLS everywhere; encryption at rest by provider (R2/D1 details to be verified and cited on the security page); salted password hashes or OIDC; one fresh VM per paid job with wipe on termination (comparable to Rescale's "private, closed clusters" ([Rescale Security](https://rescale.com/security/))); published subprocessor list; DPA template for Team customers; `security@` address with coordinated disclosure; backup and retention statement; status page; "no training on customer data" and "we will not sell, trade or give away your CAD or simulation data" clauses (SimScale's wording ([SimScale security page](https://www.simscale.com/security/))); card details never touch ClearFEA servers (Onshape pattern ([Onshape security](https://www.onshape.com/en/security))). Multi-tenant tests in CI: run token A cannot fetch run B's artefacts (403); presigned URLs expire; every D1 query is org-scoped through a repository layer; the free box wipes `/work/<run>` between jobs; a deliberately OOM-ing job does not affect neighbours.

### 18.2 Later milestones

| Milestone | When | Cost / effort |
|---|---|---|
| VPAT / ACR (WCAG 2.1 AA) | First university or government buyer | ~$350 + $1,250–2,750 audit, 2–4 weeks ([Accessible.org](https://accessible.org/vpats-saas/)) |
| SOC 2 Type I → Type II | Once Team/Enterprise revenue exists | Type II ~$30–60K and 8–17 months; SOC 2 is the US standard, ISO 27001 most requested in Europe ([Secureframe: SOC 2 vs ISO 27001](https://secureframe.com/blog/soc-2-vs-iso-27001)) |
| ISO 27001 | EU enterprise demand | $10–50K audit |
| SLA and uptime commitment | Team plan | – |
| Pen test by a third party; bug bounty | Phase 1 | Onshape and SimScale both run these |

### 18.3 Data residency and sovereignty

Compute per job can be placed in EU (Hetzner), US or India (AWS) regions easily; R2/D1 location semantics must be researched before promising storage residency (**[unverified]**). Rescale assigns regions per workspace via its account team ([Rescale Workspaces](https://rescale.com/documentation/main/rescale-advanced-features/workspaces/)); ClearFEA offers a region choice per organisation at Team level. ITAR: not offered on the hosted service (non-US operator); ITAR/EAR users are pointed to self-hosting, which is the strongest sovereignty answer and an EnterpriseReady core category ("Deployment Options" ([EnterpriseReady](https://www.enterpriseready.io/))).

---

## 19. Verification and QA

### 19.1 Suite tiers (from the roadmap report, run through the full STEP → mesh → solve → post → report path)

| Tier | Cases | Tolerance | Gate |
|---|---|---|---|
| A: closed-form, pass/fail | Patch test, solid cantilever (also showing C3D4 locking), Lamé thick cylinder, thick sphere, rotating disk, plate with hole, shaft torsion via remote moment, cantilever modes, free-free block (6 rigid modes), thermal slab, hollow cylinder with convection, sphere with heat generation, radiation to ambient, constrained bar ΔT, bimetallic strip, thermoelastic cylinder; Phase 1 adds Hertz contact, bonded shaft, bolt preload (σ·A = F), Euler column buckling, plastic bar | ≤0.5% displacement and frequency; ≤2% stress on the finest mesh; rigid-mode count exact | Must pass for any release |
| B: NAFEMS with convergence tables | LE1, LE10, LE11, FV52, T1/T4 | LE10 ≤2%; LE11 ±3%; FV52 ≤1% above mode 4 | Published, must not regress |
| C: pressure-vessel comparisons (documented, not pass/fail) | PTB-3 E5.2.1 head–shell–nozzle sector with SCLs; nozzle on cylinder vs WRC 537; the two founder acceptance cases | PTB-3 within ~5%; deviations explained | Published |
| D: regression | CalculiX's own test decks via `compare` on every pinned build; deck-snapshot tests per PR; estimator drift | Bit-level or 1e-10 relative | CI gate |
| E (new): platform-path unit tests | One closed-form unit test for every load and BC type (sign, units, face decomposition, hydrostatic and bearing integrals, consistent nodal forces on tet10), reaction balance, SCL on Lamé (membrane = exact hoop, bending ≈ 0 far field), report rendering | Exact to numerical precision | CI gate |

### 19.2 Nightly runner and published dossier

A cron-triggered Workflow submits the CAS-cached cases across tiers (Community box idle capacity by default), compares scalars with stored references, records wall/RSS for the estimator, and publishes a static JSON + HTML dossier page per case (ID, source reference, shipped STEP, reference value and derivation, ≥3-mesh refinement table with DOF/result/% error, solver/mesher/git versions, link to the deck) in Code_Aster V-doc style (the roadmap report's format). Each report links the dossier page for its pinned versions.

### 19.3 Release gating

A solver or mesher version is promoted only when Tier A passes, Tier B is within tolerance, Tier D is bit-identical or explained, and the estimator error on the suite is within ±20% (**[inferred]** target). Solver versions are pinned per run; a promotion never changes existing runs.

### 19.4 Known-issues advisory page ("Class 3" conditions)

Public page listing conditions under which results can be silently wrong and the guard ClearFEA applies: averaged nodal versus integration-point stress (ratio warning); buckling shift behaviour (unit load, ≥5 modes, near-shift warning); SPOOLES non-determinism above 2 threads (never used); PaStiX modal below 2.19 (version pinned); participation factors unverified (hidden); midside nodes off curved geometry (Jacobian check, auto-straightening); CalculiX shell expansion limitations (shells routed to Code_Aster); remote moments through distributing coupling (version-verify flag); no-separation contact law (not shipped until validated).

---

## 20. Consolidated feature matrix and build order

### 20.1 Feature matrix

Build cost is a solo-developer estimate: S ≤ 1 week, M 1–3 weeks, L 3–8 weeks, XL > 8 weeks (**[inferred]** throughout). Solver column: ccx = CalculiX, CA = Code_Aster, P = platform-side.

| # | Feature | Phase | M/G | Level | Solver | Cost | Depends on |
|---|---|---|---|---|---|---|---|
| 1 | STEP import via OCCT XDE, units banner, body naming, `NS_` tags | 0 | M | L1 | P | M | – |
| 2 | Healing + geometry check panel + auto-fixes | 0 | M | L1/L2 | P | M | 1 |
| 3 | Tessellation with face-tag picking; viewer (orbit, views, section, hotkeys) | 0 | M | L1 | P | L | 1 |
| 4 | Selection tools, saved selections, measure, mass properties | 0 | M | L1 | P | M | 3 |
| 5 | Split by plane, scale/transform, delete body, suppress | 0 | M | L1 | P | S | 3 |
| 6 | Imprint + interface detection + bonded `*TIE` review list | 0 | M | L2 | ccx | M | 2, 4 |
| 7 | Gmsh auto tet10: slider, curvature, order 2 + high-order optimisation | 0 | M | L1 | P | M | 2 |
| 8 | Local sizing (body/face/edge), advanced sizing controls | 0 | M | L2 | P | S | 7 |
| 9 | Mesh quality gates, statistics, histogram, isolate, failure diagnostics | 0 | M | L1/L2 | P | M | 7 |
| 10 | Pre-run estimate card + estimator telemetry table | 0 | M | L1 | P | M | 7, 24 |
| 11 | Materials: library, custom, temperature tables, per-analysis validation, units engine | 0 | M | L1 | ccx | M | – |
| 12 | Supports catalogue (Fixed, Displacement, Frictionless/Symmetry, Cylindrical) with `*TRANSFORM` | 0 | M | L1/L2 | ccx | M | 4 |
| 13 | Loads catalogue (Force, Pressure, Gravity, Acceleration, Rotational velocity, Thermal condition) with consistent nodal forces | 0 | M | L1/L2 | ccx | M | 4 |
| 14 | Thermal BCs (Temperature, Convection, Heat flux, Heat flow, Heat generation; Radiation G) | 0 | M | L1 | ccx | M | 4 |
| 15 | Deck generator for linear static, modal, steady thermal, thermal stress | 0 | M | – | ccx | M | 11–14 |
| 16 | Pre-run validation checklist + Messages pane | 0 | M | L1 | P | M | 15 |
| 17 | Worker image (Gmsh + ccx PaStiX/SPOOLES + post) with stage entrypoints, cgroups, timeouts | 0 | M | – | ccx | M | – |
| 18 | Control plane: Workflow state machine, Queue + DLQ, DO live log, heartbeats, reconciler | 0 | M | – | P | L | 17 |
| 19 | Provisioning: Hetzner + AWS providers, slim images, run tokens, VM delete | 0 | M | – | P | M | 18 |
| 20 | Community box: sandboxed slots, quotas, Turnstile, abuse monitors | 0 | M | – | P | M | 17 |
| 21 | `.frd/.dat` parser → VTU/VTP/manifest; derived fields; reactions; eigenvalues | 0 | M | – | P | M | 17 |
| 22 | Results viewer: contours, legend, deformation, section, probes, statistics, path plot, animation, saved views, PNG export | 0 | M | L1/L2 | P | L | 3, 21 |
| 23 | Result summary, modal table, solution info, reaction balance, IP/nodal ratio, ERR map, safety factor | 0 | M | L1/L2 | P | M | 21 |
| 24 | Runs: snapshots, status panel, cancel, stop limits, notifications, failure classes | 0 | M | L1 | P | M | 18 |
| 25 | Auth (email, Google, GitHub), profile, API keys page, data export/delete | 0 | M | – | P | M | – |
| 26 | Wallet, published rates, hold/settle ledger, pay-by-cause (payments live in Phase 1) | 0 (ledger) / 1 (payments) | M | – | P | M | 24 |
| 27 | Report builder: sections, title block, logo, saved-view figures, verification record; PDF + DOCX | 0 | M | L1/L2 | P | L | 22, 23 |
| 28 | SCL linearisation tool (Annex 5-A / Annex C modes, classification tags, reference ratios) | 0 (public release) | M | L2 | P | M | 22 |
| 29 | Nightly verification suite Tiers A–E, dossier site, advisory page, release gating | 0 | M | – | P | L | 15–24 |
| 30 | Self-host compose stack (Postgres, MinIO, orchestrator, worker, Caddy) | 0 | M | – | P | M | 18 |
| 31 | Admin panel (users, credits, job monitor, fleet, flags, announcements, audit log) | 0 | M | – | P | M | 24, 26 |
| 32 | Geometry replace with 3-tier matching and mapping report | 0 | M | L2 | P | M | 4, 6 |
| 33 | Dark mode, first-run tour, tutorial project, keyboard map | 0 | M/G | L1 | P | S | 22 |
| 34 | Criteria selections, face split by sketch, delete-face heal/cap, defeature | 1 | G | L2 | P | M | 2 |
| 35 | Local coordinate systems | 1 | M | L2 | P | S | 4 |
| 36 | Contact: frictionless/frictional, adjust-to-touch, stiffness factor, monitor, failure path | 1 | M | L1/L2 | ccx | L | 6, 15 |
| 37 | No-separation / rough contact (validated law) | 1 | G | L2 | ccx | M | 36 |
| 38 | Elastic-plastic (bilinear/multilinear, iso/kinematic) + PEEQ | 1 | M | L2 | ccx | M | 11 |
| 39 | NLGEOM + auto time stepping + load steps worksheet + `*AMPLITUDE` | 1 | M | L2 | ccx | M | 15 |
| 40 | Linear buckling with guards | 1 | M | L1/L2 | ccx | M | 15 |
| 41 | Bolt pretension (Load/Adjustment/Lock per step, σ·A check) | 1 | M | L2 | ccx | M | 36, 39 |
| 42 | Remote force/moment, remote displacement, remote points (couplings) | 1 | M | L2 | ccx | M | 35 |
| 43 | Elastic support, springs, weak springs | 1 | G | L2 | ccx | S | 42 |
| 44 | Hydrostatic, spatially varying, bearing, line pressure (per-face decomposition) | 1 | G (M for PV) | L2 | P | M | 13 |
| 45 | Swept hex20 for thin/extruded/revolved bodies, tied to tet10 | 1 | M | L2 | P/ccx | L | 7 |
| 46 | Convergence helper (3-size runs, extrapolation) + ERR-driven suggestions | 1 | M | L2 | P | M | 10, 23 |
| 47 | Contact results, convergence chart, buckling tables, compare runs, MP4 | 1 | M/G | L2 | P | M | 22, 36 |
| 48 | Shells and beams via Code_Aster (DKT/DKQ, COQUE_3D, beams), MED pipeline, shell suite | 1 | M | L2 | CA | XL | 17, 29 |
| 49 | Mid-surface (semi-manual), solid↔shell, thicken | 1 | G | L2 | P | M | 48 |
| 50 | Templates: nozzle on shell/head, lug, saddle (each a verification case) | 1 | M | L1 | P | M | 28, 44 |
| 51 | Public REST API docs, Python SDK, MCP server, webhooks | 1 | M (API/MCP) / G (webhooks) | L3 | P | M | 25 |
| 52 | Orgs, roles, invitations, spaces, sharing modes, ownership transfer, org materials/templates | 1 | M | – | P | L | 25 |
| 53 | Razorpay + merchant-of-record payments, invoices with GST, budgets 50/80/100%, strict mode | 1 | M | – | P | M | 26 |
| 54 | Microsoft OIDC, TOTP, SSO-only toggle, session policies | 1 | M/G | – | P | S | 25 |
| 55 | Abaqus `.inp` import as a sandboxed paid job (keyword allow-list) | 1 | G | L3 | ccx | M | 17 |
| 56 | Load-case combinations; XLSX; share links | 1 | G | L2 | P | S | 23 |
| 57 | Spot economy tier, EC2 warm pool, Containers for pre/post stages | 2 | G | – | P | M | 19 |
| 58 | SAML, SCIM, custom roles, SOC 2 | 2 | G | – | P | XL | 52 |
| 59 | Compression-only support, thermal contact, mortar, cavity radiation, participation factors (after verification) | 2 | G | L2/L3 | ccx | M | 36 |

### 20.2 Suggested build order for a solo developer

The order follows dependencies and the roadmap's gates (private beta → Phase 0 public → Phase 1), and front-loads the pieces that make every later feature testable: the worker image, the verification harness and the deck generator.

**Stage 1 — Vertical slice (features 17, 15, 21, 25, 30 minimal).** Worker image with Gmsh + ccx; a hand-written setup JSON → deck → ccx → `.frd` parse → VTU, run locally via the compose stack. Tier A cases scripted here first (feature 29 skeleton), so every subsequent feature is tested against closed-form answers from day one. No UI yet.

**Stage 2 — Geometry and mesh (1–5, 7–9).** STEP import, healing and checks, tessellation and viewer, selections, auto tet10 with quality gates. Exit: Lamé cylinder STEP → meshed → quality report in the browser.

**Stage 3 — Physics setup (11–16, 6).** Materials and units engine, supports, loads, thermal BCs, bonded ties, deck generator for the four analyses, pre-run checks, Messages pane. Exit: all Tier A cases set up through the UI and solved locally.

**Stage 4 — Control plane and runs (18–20, 24, 26 ledger, 10).** Workflows, Queue, DO log, provisioning on Hetzner and AWS, Community box sandbox, run snapshots and status, estimator with telemetry, ledger without payments. Exit: a run from the browser on a fresh VM with a live log and a cost line.

**Stage 5 — Results and report (22, 23, 27, 28, 32).** Results viewer, tables, reaction balance, SCL tool, report builder with verification record, geometry replace. Exit: private beta gate — Tier A pass, LE10/LE11/FV52 published, estimate within ±20%, two acceptance cases cross-checked (roadmap gate).

**Stage 6 — Public Phase 0 (29 full, 31, 33, 20 hardening).** Dossier site, advisory page, admin panel, dark mode, tour, abuse controls. Exit: public release with Community tier.

**Stage 7 — Phase 1 nonlinear (36, 38, 39, 40, 41, 42, 47, 46, 35, 44).** Contact first (it is the riskiest and the most requested), then plasticity, NLGEOM, buckling, bolts, remote loads, contact results, convergence helper, local CS, hydrostatic/bearing. Exit: Hertz and bonded-shaft benchmarks published.

**Stage 8 — Phase 1 platform (51, 52, 53, 54, 50, 45).** API/SDK/MCP, orgs and sharing, payments and invoices, SSO extras, templates, swept hex20.

**Stage 9 — Code_Aster route (48, 49).** Shells and beams, MED pipeline, shell verification suite. Integrated last because it is the only new solver in Phase 1 and the roadmap's advice is one solver at a time.

---

## 21. Open questions, risks and unverified items

### 21.1 Items the research could not verify (resolve before implementing the affected feature)

| # | Item | Affects | Action |
|---|---|---|---|
| 1 | Current CalculiX 2.22/2.23 syntax for `*COUPLING`/`*KINEMATIC`/`*DISTRIBUTING`, `*GAP CONDUCTANCE`, `*CONTROLS,PARAMETERS=CONTACT`, line search, `PRESSURE-OVERCLOSURE=HARD`, `*TEMPERATURE,FILE=`, `*MASS`, `*CLOAD` parameters, mortar types | 7.5, 7.7, 9.1, 2.2.4 | Read the 2.22/2.23 PDF directly; write deck snapshot tests |
| 2 | Per-mode participation factor and effective mass `.dat` format and correctness (one forum report of ~3× error) | 11.7, modal | Closed-form check (cantilever) before unhiding the flag |
| 3 | `*BUCKLE` shift behaviour in 2.23 and first-mode skipping | 2.2.6 | Euler column and cylinder cases in Tier A |
| 4 | A "no separation" contact law in CalculiX | 7.2 | Validate TIED-with-low-stick-slope against a sliding-block case or drop the feature |
| 5 | Whether `*TIE` ties the temperature DOF | 7.7 | Two-block conduction test |
| 6 | Gmsh options `Mesh.SecondOrderIncomplete`, `Mesh.QualityType`, recombination/subdivision defaults, Ball field parameters; Geometry.OCC* defaults were verified from source but not their effect on real STEP files | 4.1, 4.9 | Read the options reference; test on the suite's STEP files |
| 7 | Node/element ratios for tet10 meshes and CalculiX RAM/time per DOF | 4.6, 10.3 | Measure on 10k–1M-node nozzle models × solver × threads (roadmap next action 1) |
| 8 | Hetzner VM creation and image-pull times; Cloudflare Containers regional placement | 15.3, 17.5 | Measure in Stage 4 |
| 9 | R2/D1 encryption-at-rest and jurisdiction controls | 18.1, 18.3 | Read Cloudflare docs before publishing the security page |
| 10 | Intel MKL redistribution terms; exact Gmsh linking-exception text and AGPL compatibility; GPLv2-only aggregation | 17.11 | Short review by an open-source licensing lawyer (roadmap next action 8) |
| 11 | SPS = max(3S, 2Sy) formula and the VIII-2 clauses for Manufacturer's Design Report documentation | 11.4, 12.5 | Verify in VIII-2 5.5.6 and Part 2 before quoting |
| 12 | SolidWorks report section list, Ansys hydrostatic/bearing semantics, Ansys result catalogue | 9.1, 11.1, 12.1 | Practitioner knowledge; verify against vendor help when accessible |
| 13 | Code_Aster command mapping (entire 2.4) and v17 shell-to-solid coupling status; pyramid support | 2.2.7, 5 | Read U-docs; run EDF's mixed cantilever test |
| 14 | Razorpay webhook retry/ordering semantics; SAC code for SaaS; e-invoice obligations | 15.5, 15.6 | Razorpay docs; chartered accountant |
| 15 | Browser performance on 1–10M-element surfaces; vtk.js VTU reader support | 11.10 | Prototype in Stage 5 |

### 21.2 Risks

| Risk | Mitigation in this specification |
|---|---|
| Reviewers reject open-solver reports | Verification record, pinned versions, dossier link, hand-calc slot, "analysis tool" wording; beta users who put reports in front of real inspectors |
| Contact proves fragile behind a simple UI | Conservative defaults, convergence monitor, honest failure path billed by cause, manual's own tips encoded as fixes; Code_Aster as a later fallback |
| Silent wrong answers from platform-side errors (units, face decomposition, pressure sign) | Tier E closed-form unit tests for every load/BC type; reaction balance on every run |
| Hetzner hour rounding erodes margin on short jobs | 60-second minimum, Community box lane for short paid jobs, AWS per-second for medium jobs |
| D1's 10 GB cap and single writer | Pointers-only schema, R2 for everything bulky, Postgres path kept open |
| Scope creep from the "enterprise polish" requirement | The M/G split and the L1/L2/L3 gating: enterprise polish is defined as reviewer-facing evidence, not control count |
| Solo bandwidth versus Code_Aster | Shells last in Phase 1; one solver at a time |

### 21.3 Decisions this document makes that the earlier reports left open (for the asker to confirm)

1. Gmsh is the primary mesher; Netgen is reached through Gmsh's Frontal algorithm rather than integrated separately.
2. The deck's consistent unit system defaults to mm-tonne-s-MPa; SI (m) is selectable per project.
3. Phase 0 ships averaged stresses only, labelled as such, with the integration-point maximum shown alongside; unaveraged display is Phase 1.
4. "No separation" contact moves to Good-to-have pending validation (flagged in 0.5).
5. Local coordinate systems are pulled into Phase 1 as Must-have because remote loads, cylindrical results and SCL hoop directions depend on them.
6. DOCX joins PDF as a Phase 0 Must-have report format.
7. GitHub OIDC is a Phase 0 sign-in option alongside Google.
8. The Community tier gets a 60-second billing floor equivalent on paid tiers (per-run minimum), not a change to its own quotas.
