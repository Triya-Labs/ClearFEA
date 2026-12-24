<!-- docs/SPEC.md: the product specification of the ClearFEA workbench, the public repository (Triya-Labs/clearfea).
     Version 3.0, 2026-12-09. It replaces the specification of 2026-10-27 on main. Version 2.0 of 2026-11-21 was never
     merged; its workbench content is carried here and its hosted-service content now lives with the hosted service.
     Status: intent, not inventory. Where this document and docs/ARCHITECTURE.md disagree about what exists, ARCHITECTURE.md
     describes what is built and this document describes what is wanted; docs/SPEC-STATUS.md maps one to the other.
     Items marked [inferred] or [unverified] are not facts and must be checked before they are built.
     Figures marked "starting value" are settings to be tuned from real data, not constants.
     docs/SAAS-LAUNCH-REPORT.md is superseded and is removed from main by the change that adds this file. -->

# ClearFEA Workbench Specification: Launch Scope and the Road to Phase 1

**Bottom line.** ClearFEA is an open-source (AGPL v3) FEA workbench on CalculiX, with Code_Aster to follow, built in public by one maintainer as a long-term project of Triya Labs. This repository is the whole workbench: the browser application, the preparation and meshing engine, the solver pipeline, the verification suite and an API that one organisation can run on its own server. The hosted service at clearfea.com runs this code together with a private operations layer (sign-up, quotas, compute fleet, the website around the workbench); that layer plugs in through the small extension seam of Section 17.14 and is specified elsewhere. At launch the workbench offers the four analyses already built (linear static, modal, steady-state thermal, thermal stress), a short list of extra supports and loads, stress linearisation to ASME VIII-2 / EN 13445, and a report a reviewer can read. Three things are new in this version. Geometry preparation and meshing are taken over by the mesh0 engine, folded into the worker: healing with visible options, defeaturing, virtual topology, a full set of sizing controls, swept, stacked, revolved and block hexahedra with tetrahedra as the fallback per body, a quality report and automatic sliver repair. The interface is rebuilt as four workspaces (Prepare, Model, Solve, Results), each with its own ribbon, a command search and a start page. And the start page carries ready-to-open examples and the verification cases themselves, which anyone can open read-only and a signed-in user can copy and run to check ClearFEA against the reference with their own eyes. After launch the order is: a first nonlinear slice, the nozzle template, the rest of nonlinear, the remaining templates, Code_Aster, then platform features. Where a fact comes from research it is cited inline; where it is an engineering inference or could not be verified it is labelled **[inferred]** or **[unverified]**.

---

## 0. Document control

### 0.1 Purpose

This document is the master product specification for the ClearFEA workbench: everything in the public repository. It is the single reference for the workbench's feature list, UI and UX design, the preparation and meshing engine, the solver pipeline, results, the report, the single-organisation API, the extension seam, verification and QA, and the public half of the launch gate. It supersedes the specification of 2026-10-27 and the launch report of 2026-10-31. When a later design document disagrees with this one, this one wins unless a decision record in `docs/DECISIONS.md` says otherwise.

### 0.2 Scope

In scope: everything a user touches between uploading a STEP file and downloading a report, for the Phase 0 and Phase 1 sets defined in 0.5; the examples and verification cases shipped with the workbench; what one organisation needs to run ClearFEA on its own server (sign-in with an allowlist, usage metering, a queue on one solver host, the admin dashboard); and the interfaces through which a hosted service adds its own rules.

Out of scope, because it belongs to the hosted service and is specified with it: open sign-up, the waitlist, quotas on solver time, scheduling across many hosts, compute vendors and spend limits, the public website, the operator console, the public library, payments and enterprise features. This document names those only where the workbench must leave a hook for them (15.5, 17.14, 17.15).

Out of scope for any phase covered here (see 1.5): dynamics beyond modal frequencies, fatigue, fracture, CFD, topology optimisation, native CAD formats and parametric CAD links.

### 0.3 How to use this document

| Reader | Read first | Then |
|---|---|---|
| Developer or coding agent | Section 20 (where the build stands, launch scope, cut line, order after launch) and 0.7 (what changed) | The section for the feature being built; Section 17 for backend contracts and the extension seam; `docs/SPEC-STATUS.md` for what already exists |
| UI/UX design | Sections 1 and 13, then 3, 4, 7, 8, 9, 11 (per-panel conventions) | Section 0.6 for which controls appear at which level; 13.3 for the ribbon catalogue |
| Verification/QA | Sections 19, 10.5, 2 (validation checks per analysis) | Section 4.11 (mesh quality gate and repair); 19.5 (gates for launch features); 19.6 (verification examples) |
| Someone running their own server | Sections 14 to 17 | `docs/SELF_HOSTING.md` and `docs/DEPLOYMENT.md` |
| Contributor or reviewer | Sections 1, 18.5, 22 | Section 21 open questions |

Each feature row carries: **Phase** (0, 1 or 2), **M/G** (Must-have or Good-to-have), **Level** (L1/L2/L3 exposure), and where relevant the solver keyword generated. "Must-have" is defined by the least-friction criterion in 1.3: an engineer used to a popular FEA platform must be able to perform that analysis without a workaround, a support ticket or a hand-edited deck. A Phase 0 row marked **cut N** may move to the first releases after launch under the cut line of 20.2; it is then left out of the ribbon until it ships, and listed on the roadmap (ADR-348).

### 0.4 Glossary

| Term | Meaning in this document |
|---|---|
| Workspace | One of the four working areas of the workbench: Prepare, Model, Solve, Results (13.1). Each has its own ribbon |
| Ribbon | The band of tabs, groups and large buttons at the top of a workspace (13.3) |
| Space | The owner of projects and materials. Every user has one personal space; shared team spaces come in Phase 1 (14.2). Version 2.0 called this a workspace; it is renamed because the interface now uses that word |
| Project | Container owned by a space; holds geometries, simulations and runs. Always private |
| Geometry | Immutable uploaded STEP file with its import result |
| Preparation | An immutable, versioned result of applying a prep recipe to a geometry: the model that is meshed and loaded, with its own bodies, faces and edges (3.8) |
| Prep recipe | The versioned list of preparation steps (heal, split, imprint, defeature, merge faces and so on) that turns a geometry into a preparation; targets are referenced by fingerprint (3.8) |
| Simulation | Mutable setup (analysis type, mesh settings, materials, connections, supports, loads, solver settings) referencing one preparation |
| Run | Immutable snapshot of a simulation at submit time plus mesh, deck, log, results and solver time used |
| Saved selection | Named set of faces/edges/bodies/vertices, stored with topological reference plus geometric fingerprint |
| Tree | The left-hand simulation tree; every node carries a status mark |
| Status mark | Icon on a tree node: complete, missing input, optional, error, suppressed |
| Deck | The CalculiX `.inp` file generated by the platform for a run |
| SCL | Stress classification line for linearisation |
| Solver time | The unit of use: seconds a mesh or solve job occupies a slot. Replaces "credits", "wallet" and "cost" everywhere in the product |
| Host | A machine running the compute manager; stateless; pulls jobs from the API |
| Slot class | A fixed container size on a host: Standard, Quick or Light (10.4) |
| Lane | Quick or Standard: the class of a solve job, decided from its estimated time (10.4) |
| Example | A ready-made model shipped with the workbench, with a stored run, on the start page's Examples tab (13.4) |
| Verification case | A model with a reference value from a closed-form solution or a published benchmark, run through the full platform path (Section 19) and openable from the start page's Verification tab (19.6) |
| Visitor | Someone using the workbench without being signed in; may open examples and verification cases read-only where the server allows it (13.4) |
| Planned item | A feature specified for a later block; listed on the roadmap that Help opens and found by the command search with a "planned" tag, not drawn in the ribbon (13.2 rule 6, 13.3; ADR-348) |
| Extension seam | The interfaces in `apps/api/src/extensions.ts` through which a hosted service adds its own rules; every one has an open default (17.14) |
| Open default | The behaviour of an extension interface in this repository: what a self-hosted server does |
| Capabilities | What the server tells the web app it may show (17.15) |
| M / G | Must-have / Good-to-have |
| L1 / L2 / L3 | Complexity level: designer / analyst / expert (0.6) |
| Program Controlled | A setting whose value the platform chooses; shown read-only at L1 |

### 0.5 Phase definitions

| Phase | Analyses | Elements | Connections | Workbench |
|---|---|---|---|---|
| **Phase 0** (launch) | Linear static; modal (frequencies only, no participation factors until verified); steady-state thermal; thermal stress | Solid tet10 (C3D10) by default, with C3D4 blocked for structural runs; swept hex20 (C3D20R) from one-to-one, stacked, revolved and block sweeps, tied to tet10 elsewhere | Bonded multi-body, auto-detected with a review list; shared-face meshing as an option per group of bodies | STEP input; geometry check and healing with visible options; split by plane, imprint, defeaturing, virtual topology; fineness presets and the full sizing set; hex per body with tet fallback; quality report and automatic sliver repair; pre-run size and time estimate; per-field units; materials library plus custom temperature-dependent materials; project → simulations → runs with frozen snapshots; cylindrical support, bearing load, line load, pressure by formula, load-case combinations; stress linearisation (ASME VIII-2 Part 5 / EN 13445); path and XY plots; structured PDF/Word report; four workspaces with ribbons, command search and a start page with Examples and Verification tabs; read-only visitor mode; usage shown as solver time; Google and GitHub sign-in with an allowlist; verification suite through the full platform path; solver version pinned per run; live log; cancel; stop limit; the extension seam |
| **Phase 1** (reached block by block, Section 20.3) | Contact (frictionless, frictional); elastic-plastic; large deformation (NLGEOM); linear buckling with guards (unit load, ≥5 modes); shells and beams routed to Code_Aster | Code_Aster shell and beam elements; wedges with inflation layers | Frictionless/frictional contact, bolt pretension with the fastener manager, remote points/couplings, springs | Static-equipment templates (nozzle, lug, saddle); mid-surface extraction and shell meshing; convergence helper (3-size runs); geometry replace from a new STEP file; Triya CAD 3D round trip; Python API + MCP server; shared team spaces |
| **Phase 2+** | Harmonic, transient, seismic response spectrum, fatigue, creep, fracture, CFD-CHT (OpenFOAM is a possibility, not a commitment) | Hex-dominant with pyramids (Code_Aster), solid-shell | Mortar contact, thermal contact conductance, compression-only support | STL input with wrap; large-assembly instancing; parametric sweeps |

Phase 1 is not a date or a single milestone. It is the point at which the maintainer judges ClearFEA ready as a professional tool; Section 20.4 lists the capabilities that judgement is made of, so that progress towards it is visible to the community.

One Phase 1 item is flagged here rather than silently accepted: "no-separation" contact has no exact CalculiX law; the research found only candidate implementations (`PRESSURE-OVERCLOSURE=TIED` or a linear law with a tension cut-off) that must be validated before the feature is labelled Must-have ([CalculiX face-to-face contact](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node112.html)). It is carried in Phase 1 as Good-to-have pending validation (see 7.3).

### 0.6 Complexity levels used to gate UI exposure

The whole UI has two modes, **Simple** (shows L1 controls) and **Advanced** (shows L1 + L2 + L3). The mode is a per-user preference with a per-simulation override, and any node whose L2/L3 setting has been changed from its default shows a small "advanced settings changed" badge even in Simple mode so that nothing is hidden from a reviewer.

| Level | Persona | What is exposed | Design rule |
|---|---|---|---|
| **L1 Designer** | Mechanical designer who runs a check before releasing a drawing; SolidWorks Simulation / Fusion / Onshape habits | Analysis type, geometry, material pick, fineness slider, Fixed/Force/Pressure/Gravity, Run, von Mises/displacement/safety factor | Every L1 control has a default that produces a valid run; no CalculiX names anywhere; one screen per tree node |
| **L2 Analyst** | FEA analyst used to Ansys Mechanical / SimScale | Local mesh sizing, element order, all supports and loads, contact settings, solver type, output requests, SCL tool, probes, report sections | Ansys vocabulary ("Frictionless Support", "Remote Force", "Program Controlled"); worksheet views; tabular data |
| **L3 Expert** | CalculiX/Code_Aster user, consultant, verification engineer | Generated keywords shown next to each setting, `*CONTROLS` constants, contact stiffness factor, `*TIE` tolerance, thread counts, deck preview and download, raw `.frd/.dat`, unaveraged results | Everything the deck does is visible; nothing is editable in the deck itself on the hosted service (bring-your-own-deck is a separate, later job type, in the platform block) |

### 0.7 What changed

Against the specification on `main` (27 October) and the unmerged version 2.0 (21 November).

| Area | Before | This specification |
|---|---|---|
| Open and private | One public repository holding everything | The workbench is public and complete for one organisation. The hosted service's operations layer is private and plugs in through the extension seam (17.14). Nothing already published moves |
| Scope of this document | Product and hosted service together | The workbench only. Sign-up policy, quotas, fleet scheduling, compute vendors, the website, the operator console and the library are specified with the hosted service |
| Philosophy | October: break-even SaaS with per-second pricing. Version 2.0: free until Phase 1 | Free until Phase 1 on the hosted service; no money anywhere in the workbench; usage is shown as solver time |
| Preparation and meshing | Gmsh tets with global and local sizes; version 2.0 added one-to-one swept hex, split and imprint | The mesh0 engine folded into the worker (Section 4): healing options, defeaturing, virtual topology, the full sizing set, swept, stacked, revolved and block hex, quality report, sliver repair. Preparations and prep recipes (3.8) |
| Where meshing runs | Server | Server only. The browser keeps the STEP preview and pre-upload checks |
| Interface | Tree, one ribbon with five tabs, floating settings panel | Four workspaces (Prepare, Model, Solve, Results), each with ribbon tabs; command search; start page; planned items greyed in the ribbon; Ansys wording kept (Section 13) |
| First try | A private tutorial project after sign-in | Examples and verification cases on the start page, open read-only to visitors, copyable by signed-in users (13.4, 19.6) |
| Launch analyses | Four linear analyses | The same four, plus cylindrical support, bearing load, line load, pressure by formula, load-case combinations, path and XY plots |
| Wedge elements | Version 2.0 planned C3D15 fillers in sweeps at launch | Not at launch: the engine's sweeps are all-hex per body. Wedges return with inflation layers |
| Usage | Wallet in credits, refused when empty unless self-hosting | Metering in seconds of solver time, a Usage page, no refusal. Quotas are a hosted-service rule added through the seam (15.5) |
| Sign-in | Google with an allowlist | Google and GitHub with an allowlist. Open sign-up and waitlists are hosted-service rules |
| Owner of projects | User; version 2.0 introduced "workspaces" | "Spaces" (same design, renamed; 14.2) |
| Library and requests board | Version 2.0: launch features | Hosted-service features, built after launch; not in this repository |
| Contributions | DCO sign-off | Contributor licence agreement (18.5) |
| Self-hosting | Version 2.0: "the same deployment as the hosted service" | The workbench for one organisation on its own Cloudflare account and solver host (17.11). The hosted service's fleet and sign-up machinery are not part of it |
| Order after launch | Templates, nonlinear, Code_Aster, platform | First nonlinear slice, nozzle template, rest of nonlinear, remaining templates, Code_Aster, platform (20.3) |
| Shells in mesh0 | mesh0's Wave D writes CalculiX shell decks | The mid-surface and shell code comes along switched off; shells stay on the Code_Aster route (2.2.7) until the shell block re-tests that rule |

### 0.8 Precedence and conventions

1. `docs/SPEC.md` (this file) is intent. `docs/ARCHITECTURE.md` is what is built. `docs/SPEC-STATUS.md` maps one to the other. `docs/DECISIONS.md` records decisions; a decision recorded there after this document's date wins over this document.
2. A session builds a specification item only when `docs/PLAN.md` names it. Nothing in this document is permission to start work outside the current milestone.
3. "As built" in this document means the state recorded in `docs/PROGRESS.md` on 2026-10-31 (milestones M0 to M17 closed, `main` at `2df76a7`). It must be confirmed against the code before being relied on.
4. Every figure called a "starting value" is stored in the `settings` table and changed from the admin dashboard; code must never hard-code it.
5. "The roadmap report" in the carried engineering sections means the solver-comparison research of October 2026 that preceded the first specification; its findings are quoted here and it is not a repository document.
6. The words "credits", "wallet", "balance", "cost", "price", "rate" and "charge" do not appear in the user interface, the reports, the emails or the user documentation. The product speaks only of solver time used.
7. **Public by default, and public first.** A feature belongs in this repository if one organisation running its own server would need it. Anything the hosted service needs from the workbench arrives here first, as a change to the extension seam with an open default and a test (17.14). This repository never imports private code and never names the hosted service's vendors, thresholds or secrets.
8. "mesh0" names the preparation and meshing engine that was developed in its own repository until December 2026 and is folded into the worker as the package `worker/mesh0_mesher/` (4.9). Its own documents (`docs/prep/`) are the detailed description of what it does; this document states what the workbench exposes and how the two fit.

---

## 1. Product overview, personas, UX principles and non-goals

### 1.1 Product statement

ClearFEA is an AGPL v3, browser-based FEA workbench on CalculiX (Code_Aster later) that gives an engineer the loop of upload → prepare → mesh → set up → run → post-process → report. It is one of the products of Triya Labs, whose purpose is accessible software for the engineering community. It differs from the tools around it in four ways:

1. **Established solvers with a verification record you can run yourself.** CalculiX and Code_Aster are named, version-pinned and verified through the full platform path, and every report carries that record. The verification cases are on the start page: anyone can open one, and a signed-in user can copy it, press Run and compare the result with the reference (19.6). Reviewers accept established software documented by name and version (12.5); a new in-house solver does not have that standing.
2. **Preparation and meshing at the level of commercial tools.** Healing with visible options, defeaturing, virtual topology, the sizing controls an Ansys Meshing or HyperMesh user expects, and hexahedra by sweeping wherever a body allows it, with a quality verdict before anything is solved (Sections 3 and 4).
3. **Static-equipment depth on a general core.** Any engineer can run a bracket, a frame or a housing. The extra polish goes where the maintainer has domain knowledge: nozzles, lugs, saddles and flanges, stress linearisation with user-owned classification, and a report an inspector can read. Nothing is gated to pressure-vessel users.
4. **Open, and stated plainly where it is not.** The whole workbench is open source and one organisation can run it on its own accounts and hardware (17.11). The hosted service at clearfea.com is free to use and runs this code plus a private operations layer; the site says so and shows the commit it runs.

ClearFEA is not in a race with other open FEA projects. FieldCraft from tangency-labs, for example, is building its own solvers and meshers in Rust for desktop and browser use ([FieldCraft repository](https://github.com/tangency-labs/fieldcraft)); ClearFEA is a workbench around solvers that already exist. The workspace-and-ribbon structure of Section 13 follows FieldCraft's lead openly. The two are companions with the same goal, and Section 22.3 lists concrete ways to cooperate.

### 1.2 Personas

| Persona | Typical task | Tools they come from | Friction they will not tolerate | Level |
|---|---|---|---|---|
| **Pressure-vessel / static-equipment engineer (EPC, fabricator, freelancer)** | Nozzle-on-shell, lug, saddle, flange: linear static with pressure + nozzle loads, SCL linearisation, thermal stress; later bolt pretension and elastic-plastic | PV-Elite, COMPRESS, Nozzle-FEM, Ansys Mechanical | Any SCL tool that does not give membrane/bending/peak at both ends with odd-point sampling; a report an Authorized Inspector cannot read; a free tier that makes client geometry public | L2 |
| **Machine designer** | Bracket, frame, shaft, housing: static, modal, maybe contact | SolidWorks Simulation, Fusion, Onshape | More than five clicks from STEP to von Mises; needing to name element types; a mesh that fails without saying which face | L1 |
| **Freelance FEA analyst / small consultancy** | Client jobs of all four Phase 0 types; wants decks, raw results and reproducibility | Ansys, Abaqus, PrePoMax | Hidden solver settings; no deck download; no API; opaque credits | L2/L3 |
| **Student / researcher / teacher** | Course exercises, thesis models on a free service | Ansys Student, FreeCAD FEM, PrePoMax | Public-only projects; quota surprises; no explanation of what the solver did | L1/L2 |
| **Enterprise reviewer (EPC checker, AI, class surveyor)** | Reads the report, checks inputs, mesh justification, equilibrium, software version, assumptions | Vendor reports, hand calcs, NAFEMS checklists | A report without software version, material source, load-case table, reaction balance or mesh evidence ([NAFEMS India webinar](https://www.nafems.org/downloads/india/webinar/mar_10/accepted_fe_practices_nafems_india.pdf)) | Reads L2 output |

### 1.3 UX principles (the least-friction criteria)

1. **All-green-before-run.** The tree is set up top to bottom; each node carries a status mark; the Run button is enabled only when every required node is complete. This is SimScale's documented gate ("a run can start only when every node is green") ([SimScale Platform docs](https://www.simscale.com/docs/platform/)) and matches Ansys's Underdefined / Error / Ok symbols ([Ansys Outline conventions](https://ansyshelp.ansys.com/public/Views/Secured/corp/v261/en/wb_sim/ds_Outline_Conventions.html)).
2. **Defaults that run.** Every setting has a Program-Controlled default; a Phase 0 linear static needs only geometry, one material, one support and one load. CalculiX's own convergence and incrementation constants (Rn=0.005, 16 iterations, 5 cutbacks) are sensible out of the box and are not exposed at L1/L2 ([ccx *CONTROLS](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node179.html)).
3. **Ansys vocabulary, SimScale layout.** Supports, loads and results use Ansys Mechanical names because that is the vocabulary most analysts share; the layout keeps SimScale's tree, settings panel and central viewer, organised into four workspaces with ribbons in the manner of FieldCraft (Section 13).
4. **Entity-anchored messages.** Every error or warning names the body, face or node set, highlights it in the viewer and offers an action, never a kernel status code. Ansys's Messages window with Go To Object and Show Problematic Geometry is the model ([Ansys Messages window](https://ansyshelp.ansys.com/public/Views/Secured/corp/v252/en/wb_sim/ds_mess_win.html)).
5. **Enter saves, Esc discards, navigation autosaves.** The settings-panel contract is exactly SimScale's ([SimScale Platform docs](https://www.simscale.com/docs/platform/)).
6. **Units on every field.** Each numeric field shows its unit with a per-field dropdown and a project default; the deck is always written in one consistent system (see 6.5).
7. **Nothing hidden from the reviewer.** The deck, solver version, mesh statistics, warnings and verification record are always downloadable and always in the report's Full record; the Summary, the report's default, carries the solver version, the mesh statistics, the warnings and the run's identifier and content hash, by which the rest is found (12.2, ADR-348). Simple mode hides controls, never evidence, and neither does an explanation kept behind a ? mark (13.7).
8. **Estimate-first and draw-by-cause, in solver time.** Every run shows its estimated solver time before submission and the time used while it runs; platform-caused failures count nothing against the user (SimScale applies the same rule to core hours ([SimScale KB: Core hours deducted](https://www.simscale.com/knowledge-base/core-hours-deducted/))).
9. **Honest results.** Averaged versus integration-point stresses, the error estimate map and convergence evidence are first-class, because the most likely wrong answers come from mesh and platform choices, not the solver.
10. **Honest waiting.** A shared solver will sometimes be busy. A job's place in the queue and its progress are always visible, and a refusal, whether it comes from the checks, the lane limits or a server's own rule, names the reason and, where one is known, a time to try again (17.5, 17.14).

### 1.4 Validation philosophy

Validation runs at three moments: on edit (field-level, immediate), on tree-node save (node-level, status mark), and pre-run (model-level checklist, Section 10.5). Pre-run checks are free and never draw solver time. A failed check produces a Messages-pane entry with severity (Error blocks the run, Warning allows it with an acknowledgement, Info is silent). The Warnings before a run are acknowledged with one tick for all of them, which asks again when one is added or its words change, and the run records the words of each (ADR-310). The tick is asked in one dialog at Run, which lists the Warnings; the Solver panel shows their count with a way to the Messages list (ADR-348).

### 1.5 Non-goals per phase

| Phase | Explicit non-goals |
|---|---|
| **0** | Any money in the product; native CAD formats (SolidWorks, NX, Creo, CATIA); IGES, STL and OBJ input, and wrapping of faceted geometry; meshing in the browser; inflation layers and wedge elements; shell and beam meshes; large-assembly instancing; mid-surfacing; any contact other than bonded; participation factors / effective mass; linear buckling; unaveraged element-nodal results; automatic all-hex meshing of arbitrary CAD (a body that cannot be swept or cut into sweepable blocks gets tetrahedra, and says why); public API; shared team spaces; email-and-password sign-in; SAML; a chat agent; an in-browser CAD editor inside ClearFEA (geometry creation is Triya CAD 3D's job, 3.7); a second solver |
| **1** | Mortar contact in the UI; thermal contact conductance; compression-only support (G at best); fully automatic mid-surface extraction of arbitrary parts; fully automatic all-hex meshing of arbitrary CAD; pyramids to CalculiX; harmonic/transient dynamics; fatigue; SCIM; SOC 2 attestation |
| **Any** | Compliance verdicts (pass/fail against ASME/EN limits); running user-supplied executables or user subroutines; a second, hand-written path to the solver input (the deck generator is the only writer of decks); private code or the hosted service's settings in this repository |

### 1.6 Philosophy and public promises

These statements are published with the project and bind later decisions.

1. **The workbench is open source, always.** This repository stays public under AGPL v3 through development, at Phase 1 and after it. One organisation can run the workbench on its own accounts and hardware, free, with every analysis, the whole preparation and meshing engine, the report and the verification suite.
2. **Stated plainly where it is not open.** The hosted service adds a private operations layer: sign-up and waitlist, quotas, the compute fleet, the website, payments if they ever come. That layer reaches the workbench only through the extension seam of 17.14, which is public, documented and tested. The running site shows both commits.
3. **Private means private.** A project is visible to its owner only. The admin dashboard shows numbers and logs, never geometry or results (18.2).
4. **No verdicts.** ClearFEA is an analysis tool. It prints numbers, the limits the user entered and the ratios between them, never "pass" or "compliant".
5. **Honest about limits.** A known-limitations page and the verification results are part of the product, not marketing.
6. **Verify it yourself.** Every verification case can be opened, copied and rerun by a user (19.6). Trust is offered as something to check, not something to take.
7. **Built with users.** Requests and bug reports feed the roadmap, and every release contains at least one community-requested item (20.5).

The hosted service publishes its own promises about its free allowance and what happens if it ever closes; they are its to make and are not repeated here.

---

## 2. Analysis types

### 2.1 Common structure

Every simulation has exactly one analysis type chosen at creation (SimScale pattern: "Create Simulation" → pick type → tree appears ([SimScale Simulation Setup](https://www.simscale.com/docs/simulation-setup/))). Changing the type later keeps compatible settings (SimScale Workbench 2.0 behaviour ([SimScale Workbench 2.0 blog](https://www.simscale.com/blog/simscale-workbench-2-0/))) and flags incompatible nodes. The tree only shows nodes relevant to the chosen type.

Tree order (Phase 0, structural): Analysis settings → Geometry → Saved selections → Connections → Mesh → Materials → Supports → Loads → Solver → Output requests → Runs. Thermal replaces Supports/Loads with Thermal conditions. Coordinate systems sit under Geometry (Cartesian systems are built). Phase 1 adds Contacts under Connections and Load steps under Analysis settings.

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
| Drag-and-drop upload with progress; size limit | Streamed through the Worker into R2, as built; a direct presigned upload is the option if the limit must rise (Workers body cap is 100–200 MB on Free/Pro/Business plans ([Workers limits](https://developers.cloudflare.com/workers/platform/limits/))); limit 100 MB per file, checked in the browser before upload (as built, ADR-140) | 0 | M | L1 |
| Units read from file | OCCT takes length and plane-angle units from the file's `shape_representation`; `xstep.cascade.unit` default MM ([OCCT STEP user guide](https://occt3d.com/dev/doc/overview/html/occt_user_guides__step.html)). UI shows a banner "Model units: mm (from file)" with a Scale escape hatch; SimScale only asks for units on STL ([SimScale CAD Preparation](https://www.simscale.com/docs/cad-preparation/)) | 0 | M | L1 |
| Validation-property cross-check | Compare STEP-declared volume/area/centroid with OCCT-computed values after healing; surface deviations >0.5% as a Warning in the Geometry check panel **[inferred threshold]** | 0 | G | L2 |
| Assembly structure and body naming | Product names → body names; duplicates suffixed; disallowed characters sanitised with a visible warning (Ansys pattern ([Ansys DM Import Options](https://ansyshelp.ansys.com/public/views/secured/corp/v252/en/wb_dm/agpImportAttachSect2.html))); fallback `Body N` | 0 | M | L1 |
| `NS_` name tags → saved selections | Any body/face named `NS_xxx` in CAD becomes a saved selection on upload (SimScale pattern, works with any CAD if names survive STEP ([SimScale: NS_ tags](https://www.simscale.com/knowledge-base/simulation-templates-using-ns_-tags/))) | 0 | M | L2 |
| IGES with stitch tolerance Normal/Loose/User | Ansys defaults 1.0e-4 m / 1.5e-3 m ([Ansys DM Import Options](https://ansyshelp.ansys.com/public/views/secured/corp/v252/en/wb_dm/agpImportAttachSect2.html)) | 1 | G | L2 |
| STL with units prompt and facet split by angle (default 30°) | SimScale facet-split default 30° ([SimScale CAD mode](https://www.simscale.com/docs/cad-preparation/cad-mode/)); held back with wrapping (4.12) | 2 | G | L2 |
| Native CAD formats | Not achievable with an open stack; mitigated by documented STEP export presets per CAD tool and the `NS_` convention | – | Non-goal | – |
| Healing options | Visible and chosen per import, never hidden. Sewing and solid creation run only on surface-only files, so multi-body solids are never merged. The options are the OpenCASCADE healing knobs as in Gmsh: `OCCFixDegenerated`, `OCCFixSmallEdges`, `OCCFixSmallFaces`, `OCCSewFaces`, `OCCMakeSolids` (all default 0, `OCCAutoFix` 1 ([Gmsh DefaultOptions.h](https://raw.githubusercontent.com/live-clones/gmsh/master/src/common/DefaultOptions.h))) exposed as toggles | 0 | M | L2 |

### 3.2 Healing and checks

The engine of 4.9 implements this pipeline, including a self-interference check that a validity check alone misses; the steps and table below are the behaviour the workbench must show. Where the engine's detection thresholds differ from the starting values in the table, the engine's are used and are shown in the panel.

Pipeline on import: STEP shape processing (OCCT applies a ShapeFix sequence after translation by default, precision mode "File" ([OCCT STEP user guide](https://occt3d.com/dev/doc/overview/html/occt_user_guides__step.html))) → per-solid `ShapeFix_Shape` → `BRepCheck`-style validity → sewing for sheet input → `ShapeAnalysis_ShapeTolerance`, `ShapeAnalysis_CheckSmallFace`, `ShapeAnalysis_FreeBounds` for the check report ([OCCT Shape Healing guide](https://occt3d.com/dev/doc/overview/html/occt_user_guides__shape_healing.html)).

**Geometry check panel (Phase 0, M, L1 visible / L2 details).** One row per body, click-to-highlight, modelled on SimScale's fault list that disables "Create Simulation" until fixed ([SimScale blog: CAD faults](https://www.simscale.com/blog/cad-faults-automatic-core-choice/)) and PrePoMax's Analyze tool (short edges, close edges, small faces, vertex angles ([PrePoMax v2.6.0 manual](https://prepomax.fs.um.si/wp-content/uploads/2026/09/PrePoMax-v2.6.0-manual.pdf))):

| Check | Default threshold | Severity | Action offered |
|---|---|---|---|
| Invalid shape (BRepCheck; faces of a body folded onto each other) | – | Error (blocks) | Heal (ShapeFix_Shape); Re-upload |
| A body that intersects itself, on the invalid shape's row | any | Warning that asks: a simulation is set up on it only after the person has read, each time, what was found, where, and what can go wrong, and has accepted it (ADR-423) | Show the place; Heal (ShapeFix_Shape); Re-upload |
| Open sheet / free edges | any | Error (blocks in Phase 0; sheets allowed in Phase 1 shell route). Open surfaces beside solids that were all read whole are left out of the model at import with a note, not a block (ADR-268) | Sew & close (a file of surfaces only); Leave the loose faces out (faces in no solid beside solids that may be a body of the file, a solid whose shell came out open, or faces that close a volume, shell by shell or sewn together: a step of a new preparation, after which that preparation's check no longer blocks on them, ADR-243); Convert to shell (Phase 1) |
| Small edges | < 0.1% of bbox diagonal **[inferred]** | Warning | Drop small edges (ShapeFix_Wireframe) |
| Small / sliver faces | area < 1e-6 × bbox² **[inferred]** | Warning | Remove spot/strip faces (ShapeFix_FixSmallFace) |
| Model tolerance | max tolerance stored; warn at mesh time if element size < tolerance (SimScale's documented failure mode ([SimScale: find CAD faults](https://www.simscale.com/knowledge-base/how-to-find-faults-in-the-cad-model-2/))) | Warning | – |
| Interferences between bodies | any overlap | Warning | Fix interferences (subtract smaller from larger, then re-check — SimScale behaviour ([SimScale CAD mode](https://www.simscale.com/docs/cad-preparation/cad-mode/))) |
| Gaps between bodies | user max distance (default 0.1 mm) | Info/Warning | Highlight; Move face (Phase 1) |
| Validation-property mismatch | >0.5% | Warning | – |

Every auto-fix shows before/after counts and is undoable. Blocking only on invalid shapes and open sheets follows the vendor consensus that small faces and interferences are mesh-time problems, not import blockers. A body that only intersects itself, valid in every other way, does not block either (the maintainer's decision of 2026-12-24, ADR-423): real parts carry such places, often a few edges of a tenth of a millimetre at a corner that touch within the model's tolerance, and most of them mesh and solve. The check names the faces and edges at each place and gives its point, the viewer marks it, and the person goes on after a clear warning. The block reads the check of the preparation a new simulation is set up on, the geometry's current one (3.8 rule 8): leaving the loose faces out lifts it only there, the solids unchanged, and a body whose own shell is open still blocks (ADR-243). Faces in no solid that cannot be a body of the file (the file has solids, every solid it declares was read whole, and they close no volume, shell by shell or sewn together at 0.1 mm) never held a place in the model: the import notes how many it left out, in the check and in Messages, and blocks nothing on them (ADR-268).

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
| Share topology (merge to one part, conformal mesh) | Per group opt-in; Ansys users want it when bonded-contact element counts explode ([Ansys forum: share topology](https://innovationspace.ansys.com/forum/?p=164304)); PrePoMax Compound Part requires exact fit ([PrePoMax v2.6.0 manual](https://prepomax.fs.um.si/wp-content/uploads/2026/09/PrePoMax-v2.6.0-manual.pdf)). The group is meshed with common nodes on its shared faces and no bond is written inside it (7.1) | 0 | M | L2 |
| Face split for load patches | By plane; by projected circle/rectangle sketch on a face (SolidWorks Split Lines idiom); PrePoMax "split face using two points" | 1 | G (plane split M in 0) | L2 |
| Delete face with Heal / Cap / Leave open | SimScale CAD-mode semantics ([SimScale CAD mode](https://www.simscale.com/docs/cad-preparation/cad-mode/)) | 1 | G | L2 |
| Defeature: remove fillets, chamfers and holes | By picked faces or by size, with a preview of what goes; each use makes a new preparation (3.8) | 0 | M (cut 2) | L2 |
| Virtual topology: merge faces, collapse short edges | Small faces and short edges are merged for meshing without changing the CAD shape; offered in one click from the small-feature list, with the deviation it introduces stated | 0 | M (cut 2) | L2 |
| Simplify to primitive; unify same-domain faces | SimScale Simplify; OCCT `ShapeUpgrade_UnifySameDomain` | 1 | G | L3 |
| Mid-surface extraction | Face-pair offset with thickness carry-over and normal flip (Ansys/Simcenter pattern); no mature open-source automatic tool, so semi-manual (pick face pairs) | 1 | G | L2 |
| Convert solid↔shell; thicken | PrePoMax operations | 1 | G | L2 |
| Local coordinate systems | Rectangular or cylindrical from centre + axis point + plane point (PrePoMax); used by loads, supports, results, SCL hoop direction | 0 for Cartesian systems (built); 1 for cylindrical systems by three points | M | L2 |
| Transform: translate/rotate/scale; Add CAD | SimScale Transform semantics incl. the warning that scaling can invalidate setup | 0 | M (scale) / G (others) | L2 |
| Measure | 1 entity → area/length/radius; 2 entities → min distance + angle, hover line (SimScale) | 0 | M | L1 |
| Mass properties | Per body and total: volume, mass (needs ρ), CoM, bbox, moments of inertia | 0 | M | L1 |

### 3.4 Geometry replace and selection re-mapping

SimScale flags a modified CAD with a warning icon, never auto-updates the simulation, and on Update "swaps the geometry and reports how entities were mapped" ([SimScale CAD mode](https://www.simscale.com/docs/cad-preparation/cad-mode/)); users complained that mesh refinements were dropped on replacement ([SimScale forum: refinements not carried over](https://www.simscale.com/forum/t/mesh-refinements-and-geometry-primitives-for-meshing-are-not-carried-over-when-geometry-changes/85679)). PrePoMax distinguishes ID-based selections (survive when topology is unchanged) from location-based ones ([PrePoMax v2.6.0 manual](https://prepomax.fs.um.si/wp-content/uploads/2026/09/PrePoMax-v2.6.0-manual.pdf)).

**ClearFEA rules (Phase 0 within one geometry, where they govern the move from one preparation to the next, 3.8; Phase 1 for a new upload of revised CAD; M, L2):**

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

### 3.6 Implementation notes (engine)

Import, checks and preparation run in the worker on the mesh0 engine (4.9). Gmsh reads the STEP file through its own OpenCASCADE and addresses every entity by (dimension, tag) ([Gmsh reference manual](https://gmsh.info/doc/texinfo/gmsh.html)); the engine's geometry kernel (OpenCASCADE 8 through the pinned `cadquery-ocp-novtk` bindings) supplies what Gmsh's wrapper lacks: the assembly tree and names, the validity and self-interference checks, sweep classification, defeaturing, virtual topology and block decomposition. The two libraries cannot share shapes in memory, so the kernel hands models to Gmsh as BREP files with a tag map that is verified on every hand-over (the centre of every body, face, edge and vertex within 1e-9 of the model's diagonal, and its volume, area or length within 1e-9 of itself or within what moving its boundary by 1e-9 of the diagonal makes, whichever is larger, so that the two OpenCASCADE builds' round-off on an entity much smaller than the model passes; ADR-267); a mismatch stops the job as a platform fault. Kernel work runs in helper processes, never in the API.

The display mesh is tessellated per face and written in ClearFEA's own format (`packages/spec/display-mesh.md`) with a face-tag → triangle-range index for picking. STEP parsing runs in a Light slot with its own time and memory caps ("STEP bomb" defence, Section 18).

### 3.7 Geometry from Triya CAD 3D (browser handoff)

A new project will offer two starting points: **Import geometry** (a STEP file, 3.1) and **Create geometry in Triya CAD 3D**. Triya CAD 3D is a separate product of Triya Labs: a no-login, offline-capable parametric CAD app on its own domain, built on a fork of SolidCraft under a permissive licence. ClearFEA does not contain it, does not share accounts with it and does not sync a database with it. The two are connected by a handoff inside the user's browser, in the way an embedded editor hands a file back to its host application. ClearFEA is the only store.

| Stage | Behaviour | Phase |
|---|---|---|
| 1. One-way | ClearFEA opens the CAD app in a new tab (or an embedded frame) with a one-time handoff code. The user models there and presses "Send to ClearFEA". The CAD app passes the STEP file, and optionally its own source file, to the ClearFEA page with `window.postMessage`. ClearFEA treats the STEP exactly like an uploaded file (3.1, 3.2) and stores the CAD source file as an attachment of the geometry | After launch (block T2, 20.3); greyed on the start page until then |
| 2. Round trip | "Edit in Triya CAD 3D" on a geometry that has a CAD source attachment sends that file back to the CAD app; the returned STEP becomes a new geometry version and the geometry-replace matcher (3.4) carries loads, supports, bonds and mesh controls across | 1 |
| 3. Named faces | Face and body names given in the CAD app arrive as `NS_` names in the STEP and become saved selections (3.1) | 1 |

Rules:

1. **Origins are checked both ways.** ClearFEA accepts handoff messages only from the origins listed in the `cad_handoff_origins` setting and only when the one-time code matches the one it issued; the CAD app posts only to the ClearFEA origin it was opened from. The message format carries a version (`clearfea-cad-handoff/1`).
2. **Nothing personal travels in a URL.** The address used to open the CAD app carries the one-time code and nothing else.
3. **A handed-over file is untrusted input**, subject to the same size cap, browser pre-check and server-side import sandbox as any upload (18.3).
4. **Fallback.** If the ClearFEA tab is gone, the CAD app offers "Download STEP", and the user imports the file by hand.
5. **Separation.** No CAD source code lives in the ClearFEA repository; each product keeps its own licence, release pace and promises.

### 3.8 Preparations and the prep recipe (Phase 0, M)

Until now a simulation pointed straight at an uploaded geometry, and nothing could change that geometry. With splitting, imprinting, defeaturing and virtual topology, the model that is meshed and loaded is no longer the file as uploaded. The data model gains one record to keep the face identity chain (ARCHITECTURE section 3) intact.

| Record | Holds | Changes? |
|---|---|---|
| Geometry | The uploaded STEP file, its unit, its import result | Never |
| Preparation | A prep recipe and its result: bodies, faces and edges with tags, fingerprints, check report, sweep class per body, display mesh | Never; a changed recipe makes a new preparation |
| Simulation | Points at one preparation; loads, supports and mesh settings reference that preparation's tags | Mutable |

Rules:

1. **Every geometry has a first preparation**, made by the import job: the recipe holds only the healing options, and the result is the model as imported. A user who never prepares anything sees no difference from today.
2. **The recipe holds geometry-changing steps only**: heal, split, imprint, share-topology groups, defeature, merge faces, collapse edges, suppress body, and leaving the file's loose faces out (3.2, ADR-243). Mesh settings (sizes, method per body, blocks, repair) do not change the model and stay in the simulation's mesh settings.
3. **The recipe is a versioned JSON document** (`prep-recipe.schema.json` in `packages/spec`, version 1), generated into TypeScript and Pydantic like every other shared shape. Each step names its targets by fingerprint, with the tag only as a hint. Unknown step kinds, unknown fields and other versions are refused, so a recipe is never half-understood.
4. **Applying a recipe is a `prepare` job** in a Light slot. It draws no solver time. Every step can be previewed before it is applied, with before and after counts of bodies, faces and edges, and what the step would remove shown in the viewer.
5. **Tags are valid inside one preparation**, for the pinned engine versions. The mesh job loads the preparation's model and verifies it against the stored topology before meshing, as the import check does today.
6. **A new preparation never silently changes a simulation.** When a simulation already has loads, supports, bonds, selections or mesh controls and the user changes the recipe, the re-mapping rules of 3.4 apply: matched by name, then by tag where the step left an entity untouched, then by fingerprint; a mapping report lists Matched, Ambiguous and Unmatched; the simulation moves to the new preparation only when the user accepts the report, and the old preparation stays.
7. **A recipe can be replayed** on a new upload of revised CAD, because its targets are fingerprints. Replaying onto a new file is the "geometry replace" feature and belongs to Phase 1 (block T1, 20.3); within one geometry it is Phase 0.
8. **Undo is "go back to a preparation".** Preparations of a geometry are listed with their step lists; any of them can be made current again. A new simulation is set up on the current one (ADR-243).

The recipe format descends from mesh0's `mesh0.prep-recipe` version 1; the adapter of 4.9 translates between the two until the engine reads ClearFEA's schema directly.

---

## 4. Meshing

Meshing is done by the mesh0 engine in the worker (4.9). This section states what the workbench exposes, in which phase, and the rules that keep a mesh honest. The engine's own documents describe its algorithms.

### 4.1 Auto mode (Phase 0, M, L1)

| Control | Spec | Mapping |
|---|---|---|
| Fineness slider 1–10, default 5 | SimScale's Standard mesher offers fineness 1 (very coarse) to 10 (very fine), default 5 "recommended for a first trial" ([SimScale Standard mesher](https://www.simscale.com/docs/simulation-setup/meshing/standard/)) | Step n is the engine's fineness of 10 n percent. At 50 percent the maximum size is about 4 percent of the bounding-box diagonal and the minimum is a twentieth of that; the lookup is recalibrated on the verification suite |
| Presets | Mechanical (default) and Nonlinear. The engine's CFD-grade preset is not offered | Each preset sets curvature angle, growth and minimum size together; changing any of them by hand shows "Custom" |
| Curvature capture | On by default, automatic angle: 36° for quadratic elements (10 elements per full circle) and 18° for linear at mid fineness, finer with the slider, clamped to 3–90°. A linear mesh with a body that does not hold its volume is meshed again once, at the angle its measured difference asks for (4.11's Volume row; ADR-272). Ansys ranges from 18° to 70° by preset | Normal-angle curvature sizing in the engine |
| Proximity capture | On; cells across narrow gaps between faces of the same body (SimScale Gap Refinement Factor default 0.05; "1.5 gives about 1–2 cells across the minimum gap") | The engine's gap refinement on narrow face pairs |
| Growth | Default 1.5 for Mechanical (Ansys 1.2–1.85), lower for Nonlinear | Size fields with a growth-derived influence distance |
| Element order | Quadratic (recommended) / Linear with the manual's own warning that C3D4 is too stiff ([CalculiX C3D4](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node32.html)); Linear is blocked for structural runs and allowed only for pure thermal | Second-order elements are curved onto the CAD and checked (4.11) |
| Method | Automatic: every body the engine can sweep gets hexahedra, every other body gets tetrahedra, with the reason per body (4.10) | Per-body choice at L2 |

A Phase 0 linear static needs only the slider. Everything in 4.2 is optional.

### 4.2 Advanced controls (L2/L3)

| Control | Spec | Phase | M/G |
|---|---|---|---|
| Global maximum and minimum size; curvature angle; growth; volume algorithm (Program Controlled, HXT, Delaunay, Frontal) | Ansys Sizing group with Adaptive Sizing = No shows Growth Rate, Max Size, Defeature Size, Curvature Min Size/Normal Angle, Proximity Min Size/Gap Factor ([Ansys Sizing Group](https://ansyshelp.ansys.com/public/Views/Secured/corp/v252/en/wb_msh/ds_Sizing_Group.html)). The algorithm choice is L3 | 0 | M |
| Local size on body / face / edge / vertex / saved selection | Hard or soft; finer wins on overlap (SimScale rule); a local size is never clipped by the global minimum | 0 | M |
| Edge divisions | A fixed count along an edge; on a sweep's linking edge it sets the number of layers | 0 | M |
| Sphere and box regions of influence | A size inside a region placed in the viewer | 0 | M |
| Gap refinement | Cells across a narrow gap, per face pair or everywhere | 0 | M |
| Method per body | Automatic / Tetrahedra / Swept hex; "Show sweepable bodies" lists each body's sweep class and, where it has none, why (4.10) | 0 | M |
| Source and target of a sweep | Automatic, with a manual pick as override | 0 | M |
| Blocks | Let the engine cut a body with no sweep direction into sweepable blocks (4.10) | 0 | M (cut 1) |
| Integration scheme for hex | Reduced (C3D20R, default) / Full (C3D20) at L3 | 0 | G |
| Repair | Automatic (default) / Off, with the contract's target (4.11) at L3 | 0 | M |
| Per-body regenerate; update only unmeshed parts | Ansys Generate/Update semantics ([Ansys Generating Mesh](https://ansyshelp.ansys.com/public/Views/Secured/corp/v252/en/wb_msh/ds_Generating_Mesh.html)) | 1 | G |
| Inflation layers | Prism layers grown inward from faces | 1 | G (planned, 4.12) |
| Shell meshes on surface bodies and mid-surfaces | With the Code_Aster block | 1 | M (planned, 4.12) |
| Mesh import (UNV/INP/MED) | SimScale allows uploaded meshes but no quality view for them | 2 | G |

### 4.3 Quality metrics and thresholds

Ansys gates Mechanical meshes on Element Quality and Jacobian, not on skewness: Standard Mechanical fails Element Quality < 5e-4 (3D) and Jacobian Ratio (Gauss points) < 0.025; Nonlinear Mechanical fails Jacobian (corner nodes) < 0.001, warns < 0.04, warns skewness > 0.9 ([Ansys Error and Warning Limits](https://ansyshelp.ansys.com/public/Views/Secured/corp/v252/en/wb_msh/ds_Shape_Checking.html)). Abaqus defaults: tet shape factor 0.0001, tet corner angles 5°–170°, hex 10°–160°, aspect ratio 10 ([Abaqus/CAE Verifying your mesh](https://abaqus-docs.mit.edu/2017/English/SIMACAECAERefMap/simacae-c-mgnconcpartitionverify.htm)). Nastran-style tools accept Jacobian ≥ 0.7 at Gauss points ([Altair: Element quality calculations](https://help.altair.com/hwdesktop/hwx/topics/pre_processing/meshing/element_quality_calculations_nastran_r.htm)). SimScale's FEA limits are advisory (tet aspect ratio 16, hex 30) with red/blue flags and a 99.9th-percentile report ([SimScale Mesh Quality](https://www.simscale.com/docs/simulation-setup/meshing/mesh-quality/)).

**ClearFEA gate table (Phase 0, M).** FAIL blocks the run; WARN allows it, with an acknowledgement when more than 0.2 percent of the mesh's elements are on a WARN row (ADR-265: nearly every mesh of a real part has a few such elements, so a few no longer ask), or more than 5 percent of one body's elements (ADR-266: a small body of an assembly can be warned through and through under the mesh's share); both appear in the mesh report and the PDF report.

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

Nodes; elements by type (C3D10, C3D20R …); DOF (3 × nodes structural, 1 × nodes thermal, shells ≈ 3 × 4 × shell nodes after CalculiX expansion); per metric min / max / mean / std / 99.9th (or 0.1st) percentile and % warning / % failed (Ansys Details and SimScale log patterns); a 10-bin histogram per element shape where clicking a bin isolates those elements (Ansys Mesh Metric view ([Ansys Mesh Metric](https://ansyshelp.ansys.com/public/Views/Secured/corp/v252/en/wb_msh/msh_metrics.html))); a green/yellow/red badge on the Mesh node; "Create saved selection of failed/warning elements" and "Isolate failed element bodies" (Ansys worksheet actions ([Ansys Check Mesh Quality](https://ansyshelp.ansys.com/public/Views/Secured/corp/v252/en/wb_msh/msh_check_mesh_quality.html))); mesh clip plane.

### 4.5 Failure diagnostics (Phase 0, M)

A mesh job that cannot finish says which body, face or edge stopped it, highlights it and offers what to try. The engine supplies the evidence; the workbench turns it into Messages entries with actions.

| Situation | What the user sees | Actions offered |
|---|---|---|
| A body cannot be meshed at the asked size | The body and the faces in the way, as an auto-created saved selection (Ansys inserts a Named Selection on mesher failure ([Ansys Named Selections object reference](https://ansyshelp.ansys.com/public/Views/Secured/corp/v242/en/mech_obj/ds_Named_Selections_o_r.html))) | Coarsen or refine locally; merge the small faces (virtual topology); defeature; retry with another algorithm |
| A body asked for hex cannot be swept | Its sweep class is "none" with the reason: ends differ, wall split or imprinted, round imprint on a wall, contact along an edge, no source mesh good enough | Mesh it with tetrahedra (the default in Automatic); split it; change the source face |
| Small features | The list from the geometry check (short edges, small faces, slivers, tiny bodies) with a hint each | Merge faces, collapse edges, defeature, or accept |
| Bodies crossing each other | The crossing bodies named; they are left out, never meshed through | Fix interferences (3.2); suppress |
| The mesher itself crashed | The job is contained: the crashed step is reported for the body it was on, and the rest of the model is kept where possible | Retry; report |
| Elements fail the quality gate after repair | Count and location; "isolate failed elements" | Refine there; change method; accept is not offered for FAIL rows |
| A body's mesh does not hold the body's volume (ADR-269) | The body, how much more or less its mesh holds than its geometry, and the limit; the mesh is refused, not kept | A local size of about a thin wall's thickness; a smaller size or curvature angle; quadratic elements |

Nothing fails silently and nothing is silently replaced: when a body falls back from hex to tetrahedra, or a repair operator changes elements, the mesh report and the PDF report say so.

### 4.6 Size and time estimate card (Phase 0, M, L1)

Before Generate and before Run: estimated node and element range, DOF, memory band, time band, the lane the run will go to (quick or standard, 10.4) and the solver time it is expected to use (SimScale shows "an estimated range of cells and nodes, approximate time, and core-hour consumption" before meshing ([SimScale Meshing overview](https://www.simscale.com/docs/simulation-setup/meshing/))). Where the server reports a queue wait or a quota (17.15), the card shows those too. A model too large or too slow for the standard lane is refused here, with the limit, how far over it the model is, and the usual remedies (a coarser mesh, or hexahedra on the bodies that can be swept). Estimator inputs and formulas are in 10.3; the estimator needs rows for hexahedral meshes before launch (17.8). After every run the card shows estimate against actual, and both are stored for the estimator telemetry (17.8).

### 4.7 Convergence helper (Phase 1, M)

Three automatic runs at fineness f, f+1, f+2 (or h, h/1.5, h/2.25) on the same setup, reporting a chosen probe (max von Mises on a saved selection, displacement, frequency) with % change between runs and a Richardson-style extrapolated value; presented as a table (nodes, elements, value, change %) in the Ansys/Fusion manner. Fusion treats < 1–2% change as converged ([Fusion Mesh convergence](https://help.autodesk.com/cloudhelp/ENU/Fusion-Simulate/files/SIM-MESH-CONVERGENCE.htm)); Ansys's adaptive convergence defaults to 20% allowable change with refinement depth 2 ([Ansys Convergence](https://ansyshelp.ansys.com/public/Views/Secured/corp/v252/en/wb_sim/ds_Convergence.html)). CalculiX's ZZS/ERR Zienkiewicz-Zhu estimate ([CalculiX ZZ estimator](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node157.html)) is shown as a "stress error" contour and, as a Phase 1 G item, drives "refine faces where error > X%" suggestions. True adaptive remeshing is Phase 2.

The three runs use solver time like any others, so the helper shows their total estimate before it starts.

### 4.8 Mesh reuse and invalidation (Phase 0, M)

A mesh is an object attached to a preparation and reused by any run whose preparation hash and mesh-settings hash match (content-addressed cache, Section 17.6); meshes are generated on demand or automatically at run start (SimScale behaviour). Any change of preparation or mesh setting marks the mesh out of date (Ansys rule).

### 4.9 The engine and the hand-over to the solver path

**What is folded in.** The mesh0 engine enters this repository as the Python package `worker/mesh0_mesher/`, intact, at the commit where its Wave D gate run was merged, relicensed AGPL-3.0-or-later by its author. It brings its geometry kernel (`geometry_kernel/`), its Gmsh workers (`worker/`), its repair engine (`repair/`), its data contracts (`models.py`) and its re-mapping code (`remap.py`). Its web service, job store, pricing and its `.inp` writer are not part of the product path. Its part corpus, pilot models and tests become a test tier of this repository (19.5). Its browser engine is not carried over: meshing runs on the server only.

**Pinned versions.** Gmsh 4.15.2 (as today), `cadquery-ocp-novtk` 8.0.1.1.0 and `mmgpy` 0.18.0 with SciPy join `worker/uv.lock`. Face identifiers and results depend on them; a bump is its own pull request with a full verification run and the corpus tier.

**How a job runs.** The ClearFEA worker stays the only thing the API talks to. Its `import`, `prepare` and `mesh` handlers call the engine through one adapter, `worker/clearfea_worker/prep/`:

1. The adapter writes the engine's job folder (model file, recipe, mesh settings in the engine's contracts) and starts the engine's worker as a child process, as the engine expects: one process per job, because Gmsh keeps global state.
2. The engine's progress lines become the job's stage and log through the heartbeats that exist today.
3. The adapter reads the engine's result and writes ClearFEA's own files: `topology.json` (now also carrying fingerprints, the check report and the sweep class per body), the display mesh, the volume mesh `mesh.bin`, and the quality summary.
4. Nothing downstream reads an engine file. The deck generator, the result reader, the viewer and the report read ClearFEA's files only.

**The deck rule stands.** The CalculiX input is written only by the deck generator from a `SimulationSpec` and a mesh (CLAUDE.md hard rule). The engine's own `.inp` writer stays in its tests as an independent check of node ordering and face numbers; it is never on the path to a run.

**Volume mesh, version 3.** `packages/spec/volume-mesh.md` gains a version that holds more than tetrahedra:

| Part | Change from version 2 |
|---|---|
| Element blocks | A table of blocks, each with an element type code (C3D4, C3D10, C3D8, C3D20), nodes per element, first element and count. A body is one block: all hex or all tet |
| Elements | Stored block by block, node order as the mesher gives it; the deck generator maps to CalculiX's order per type |
| Face entries | `(element, localFace)` as before; `localFace` is defined per element type in the format document, four faces for tetrahedra and six for hexahedra |
| Interfaces | For each pair of bodies joined at a face: the two face tags and which side is finer, so bonds between a swept body and its neighbour need no second detection |
| Reserved | Type codes for wedges (C3D6, C3D15), unused at launch |

Version 2 files stay readable: a stored run must always open.

**Identity.** ClearFEA's `topology.json` of a preparation remains the reference for which face is which. The engine's fingerprints (centre, size, surface type, neighbours) are stored beside the tags and are used for three things only: verifying every hand-over, re-mapping after a recipe change (3.8), and replaying a recipe on revised CAD.

**Units.** The engine works in the model's length unit as imported; the adapter converts to metres at the same place the import does today. No conversion factor is written anywhere else (CLAUDE.md hard rule).

### 4.10 Hexahedral meshing (Phase 0, M, L2)

Hexahedra matter for the same reason as before: a thin-walled vessel needs far fewer second-order hexahedra than tetrahedra for the same accuracy through the wall, which is what lets real static-equipment models fit the lanes of 10.4. The engine's rule is simple and is shown to the user as such: **a body is all hex or not hex**, hex means swept, and a body that cannot be swept gets tetrahedra with the reason. There is no subdivision of tetrahedra into hexahedra and no silent method change.

| Method | Bodies it covers | Phase |
|---|---|---|
| One-to-one sweep | Flat parallel end faces of the same shape, walls not split or imprinted: plates, extrusions, straight shells | 0, M |
| Stacked sweep | Plane caps at three or more levels along one axis: stepped shafts, a flange with a hub, plates with blind pockets, bosses or ribs | 0, M (cut 1, after blocks) |
| Revolved sweep | A solid of revolution whose section stays off the axis, through a full or partial turn: shells, heads away from the axis, rings | 0, M (cut 1, after blocks) |
| Blocks | A body with no sweep direction is searched for plane cuts at straight concave edges that leave sweepable blocks (at most 3 cuts in a row and 16 blocks, under a time budget). The model is not cut; the blocks exist only for meshing and share nodes on the faces between them | 0, M (cut 1, first to slip) |
| In assemblies | Each body is decided on its own. A swept body builds its own nodes; where it meets a neighbour the two are joined by a bond (7.1) | 0, M |

Rules the workbench shows and enforces:

| Item | Specification |
|---|---|
| Sweep class | Every body of a preparation carries one of: one-to-one, stacked, revolve, blocks, or none with a reason and the faces in the way. "Show sweepable bodies" lists them |
| Source mesh | The source face is quad-meshed by a ladder of methods, from mapped and structured patterns to a graded quad mesh for faces with short edges. A source must reach a corner scaled Jacobian of at least 0.35 at its worst element and 0.85 at its median, or the body gets tetrahedra with the reason "no source mesh good enough" |
| Layers | Follow the size along the axis; edge divisions on a linking edge set the count. For thin bodies the control reads "elements through the thickness" (default 2 **[inferred]**) |
| Checks | The built mesh must put every boundary node on its CAD entity, reproduce the body's volume and pass the Jacobian gate before it is kept |
| Elements | C3D20R by default, C3D20 as an L3 option. With linear order (thermal only), C3D8I. Never C3D8 or C3D8R by default, never pyramids, and no wedges at launch |
| Per-body override | Tetrahedra keeps a body out of the sweep; Swept hex asks for it and reports why if it cannot be done |
| Determinism | The same job gives the same mesh; no random step in the source ladder |

**Platform work that hexahedra force** (each is physics-critical):

1. Pressure, traction, convection, heat-flux and radiation loads are written per element face, and the face numbering of hexahedra (six faces) differs from tetrahedra. Every face-based load in Sections 8 and 9 needs its hex mapping.
2. Consistent nodal forces for a quadratic hex face differ from those of a quadratic triangle (corner nodes of an 8-node face carry a negative share under uniform traction). Force-on-face, remote-load, hydrostatic and bearing translation must handle both.
3. Bonds are written as equations between the finer side's nodes and the coarser side's faces (7.1); the shape functions of an 8-node quadrilateral face join those of the 6-node triangle.
4. The result reader, exterior-surface extraction, cut planes, iso-surfaces, probes and SCL sampling must handle meshes that mix C3D10 and C3D20R.
5. Reduced-integration hex can show hourglass patterns under point loads (Section 5); a point or edge load on a C3D20R body gets a Warning.

**Done when** (these are the gate, not the calendar): the hex verification cases of 19.5 pass through the full platform path; deck snapshot tests cover every face-based load on hex faces; the corpus tier is green; and the nozzle-on-shell acceptance model with a swept shell runs inside the standard lane on the staging host.

### 4.11 Quality gate and automatic repair (Phase 0, M)

The thresholds are those of 4.3. The verdict of a mesh is PASS, WARN or FAIL; it describes the mesh, never the design.

| Step | Behaviour |
|---|---|
| Metrics | Element Quality in Ansys's definition, SICN, gamma, aspect ratio, skewness for tetrahedra, scaled Jacobian and Jacobian ratio, each with a histogram and the 25 worst elements, which can be located in the viewer |
| Curving | Second-order tetrahedra are curved onto the CAD, then checked. An element that would fail only because it was curved first has the mid-side nodes the CAD does not hold (inside the body, or inside a flat face of one body, along that face) bent as the curved faces around them bend, as a wall one element thick bends with its faces; a bend is kept only where it leaves fewer elements failing and fewer below the warn line (one that only lifts a failing element into the warn band is put back, for straight edges to clear), and it moves no node on a curved face or an edge (ADR-271). A mid-side node that raising the order put on the far side of its face, farther than half its edge from the edge's midpoint, is first put back where the edge crosses the face, halfway between its corners' parameters (ADR-283). An element that still fails gets straight edges again, within a stated limit on how far a boundary mid-side node may move (0.5 percent of the body's diagonal, of the smallest body's where bodies share the node, ADR-283), and one that limit stops has its edges made as straight as the limit allows, kept only if it then passes the fail line; the count is reported, and the job's log counts the elements bent |
| Volume | Each body's meshed volume, its elements' own with their curved edges, is measured against the body's volume in the geometry. A body more than 0.5 percent off refuses the mesh (ADR-269): elements that cross a thin wall, or straight edges on a curved face too coarse for them, give a wrong answer whatever their quality. Each body's difference is in the mesh summary |
| Repair, when set to Automatic | Runs between the linear mesh and the quadratic step, on the patches around failing tetrahedra only: local surgery first (collapse a short boundary edge, snap a node, peel a flat element), then a re-mesh of the patch with the surface frozen, then one re-mesh with a finer local size. Each operator runs under a time budget, and an overrun or a crash means "no change" |
| Never worse | A patch result is kept only if it leaves no more failing-or-warned elements than before. The one stated exception is the last operator, which may trade more warned elements for taking the mesh from FAIL to not FAIL, and says how many |
| Scope | Tetrahedra of volume meshes only. Swept hexahedra are held to their own gate (4.10). Faces between bodies and bonded faces are not moved |
| Record | What ran, on how many elements, with what result, is in the mesh summary, the run record and the report's mesh section |
| Gate | FAIL blocks a run (10.5 row 11). WARN allows it, after an acknowledgement when more than 0.2 percent of the mesh's elements, or 5 percent of one body's, are warned (4.3, ADR-265, ADR-266). Both are in the report |

### 4.12 Present in the engine, held back from the workbench

These exist in `worker/mesh0_mesher/` and are not reachable from the API or the ribbon until the block named. Each is a planned item (13.3), listed on the roadmap.

| Capability | Why it waits | Arrives with |
|---|---|---|
| STL and OBJ input, and "wrap and mesh" | Faceted input has no CAD faces, so loads cannot be applied by face; wrapping changes the geometry | Phase 2 |
| Inflation layers (prisms) | A CFD need; brings wedge elements through the deck generator and result reader | Phase 1, good-to-have |
| Shell meshes, mid-surface extraction | No solver route until Code_Aster; the engine's CalculiX shell decks are re-tested against the Code_Aster-only rule there | Block A (20.3) |
| Fastener manager (bolts found from geometry, beam shank with coupling and preload) | Needs contact and pretension in the solver path | Nonlinear block, with bolt pretension (7.4) |
| Large-assembly instancing | Targets assemblies of a thousand bodies, far beyond the lanes | Phase 2 |
| IGES and BREP input | The engine reads them; ClearFEA's unit confirmation, naming and identity checks are written for STEP | Phase 1, good-to-have |

A held-back capability is switched on by a change to the adapter's allow-list, together with its verification cases and its rows in `docs/VERIFICATION.md`, never by a setting.

---

## 5. Element types

| ClearFEA choice (UI wording) | CalculiX | Code_Aster | When used | Exposure | Phase |
|---|---|---|---|---|---|
| Quadratic tetrahedral (default) | C3D10 (4 integration points, "behaves very well" ([CalculiX C3D10](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node33.html))) | TETRA10 | All solid bodies | L1 as "Quadratic"; code shown in mesh stats and report | 0 |
| Linear tetrahedral | C3D4 ("too stiff … use C3D10 instead" ([CalculiX C3D4](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node32.html))) | TETRA4 | Blocked for structural; pure thermal pre-solve only | L2 toggle with warning | 0 |
| Quadratic hexahedral (swept) | C3D20R ("best results for the same number of DOF"; reduced integration hourglass risk under point loads noted on the shell page ([CalculiX S8/S8R](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node39.html))) with C3D20 as L3 option | HEXA20 | Thin, extruded, revolved bodies | L2 "Swept hexahedral" | 0 |
| Linear hexahedral | C3D8I (incompatible modes; "should be used in all instances in which linear elements are subject to bending" ([CalculiX C3D8I](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node28.html))); never C3D8/C3D8R by default | HEXA8 | Only when order = Linear on a swept body, which is allowed for thermal runs only (21.2) | L3 | 0 |
| Wedges | C3D15 / C3D6 | PENTA15 / PENTA6 | Not produced at launch: the engine's sweeps are all-hex per body. They return with inflation layers (4.12) | automatic | 1 |
| Pyramids | none (no official pyramid; maintainer said "no such plan" in Aug 2026, roadmap report) | PYRAM5/13 (**[unverified]**) | Never sent to CalculiX | – | 2 (Code_Aster) |
| Quadratic shell | S8R (expanded to C3D20R; three new nodes per shell node; knots where normals differ ([CalculiX S8/S8R](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node39.html))) — fallback only under the roadmap's conditions (OUTPUT=3D, no symmetry/rotation BCs, no rigid couplings) | COQUE_3D (QUAD9/TRIA7), DKT/DKQ thin, DST/DSQ thick | Surface bodies / mid-surfaces | L2 "Shell (mid-surface)" | 1 (Code_Aster) |
| Beam | B31/B32 (expanded; buggy in 2.23 for non-axis-aligned beams with moments, roadmap report) | POU_D_T / POU_D_E | Line bodies | L2 | 1 (Code_Aster) |
| Spring to ground / between points | SPRINGA via `*SPRING` ([ccx *SPRING](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node242.html)) | DIS_T | Elastic support, springs | L2 | 1 |
| Distributing coupling | DCOUP3D (`*DISTRIBUTING COUPLING`, translations only ([ccx *DISTRIBUTING COUPLING](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node189.html))) / `*COUPLING`+`*DISTRIBUTING` | LIAISON_RBE3 | Remote force, deformable remote displacement | L2 (as "Deformable") | 1 |
| Kinematic coupling / rigid | `*COUPLING`+`*KINEMATIC` / `*RIGID BODY` | LIAISON_SOLIDE | Rigid remote displacement, moments | L2 (as "Rigid") | 1 |
| Gap | GAPUNI (**[unverified]** page not fetched) | – | Compression-only support | L3 | 2 |

Element names are never required input; they appear in the mesh statistics, the deck preview (L3) and the report, which is the SimScale convention of exposing only first/second order under "Element Technology" ([SimScale Standard mesher](https://www.simscale.com/docs/simulation-setup/meshing/standard/)). An "Advanced integration scheme" control (Full / Reduced / Incompatible modes) appears at L3 for linear hex only.

As built on 2026-10-31, elastic support and remote force and moment already exist (prototype milestones M2.4 and M2.6); `docs/ARCHITECTURE.md` section 7 describes how they are translated, and where that differs from the element named in this table the built translation stands until a decision record changes it.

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

CalculiX is unit-agnostic; its manual examples mix SI (`*DLOAD … GRAV,9810` in mm/s²) and MPa systems ([ccx *DLOAD](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node190.html)). ClearFEA stores every quantity in SI base units (m, kg, s, K and the derived N, Pa, J, W) and, as built, also writes the deck in SI base units; this is a hard rule of the repository (`CLAUDE.md`), and all conversion happens at the edges from the single table in `packages/spec/units.json`. The October specification's default of a mm-tonne-s-MPa deck is withdrawn: one internal system removes a whole class of conversion errors, and the user never reads the deck's numbers except at L3.

Each numeric field displays in the user's chosen unit (per-field dropdown, project default selectable among SI (m-kg-s-N-Pa-K), SI mm (mm-tonne-s-N-MPa-K) and US customary (in-lbf·s²/in-s-lbf-psi-°F) as PrePoMax offers ([PrePoMax v2.6.0 manual](https://prepomax.fs.um.si/wp-content/uploads/2026/09/PrePoMax-v2.6.0-manual.pdf))). Results, legends, tables and reports are shown in display units, with MPa and mm as the default for stress and length because that is what engineers read; display units can be switched without rerunning. Automatic pitfall guards on input: density that looks like tonne/mm³ typed into a kg/m³ field (and the reverse); film coefficient magnitude; radiation temperatures converted to K, with `*PHYSICAL CONSTANTS` written in SI. At L3 the deck preview states "deck units: SI (m, kg, s, K)" so that an expert reading the keywords is not misled. The report prints the deck unit system and the display units side by side.

---

## 7. Connections and contact

### 7.1 Auto-detected bonded contact (Phase 0, M)

Ansys auto-detects contact pairs on import based on a tolerance and defaults every pair to Bonded with the MPC formulation ([Ansys Contact Workflow](https://ansyshelp.ansys.com/public/Views/Secured/corp/v261/en/wb_sim/ch09s06s02.html)); SimScale creates all detected contacts as Bonded, flags conflicts with a warning icon, lets each face be slave in only one contact, and offers a "Swap positions" icon ([SimScale Contacts](https://www.simscale.com/docs/simulation-setup/contacts/); [SimScale Linear Contacts](https://www.simscale.com/docs/simulation-setup/contacts/linear-contacts/)). Onshape bonds all un-mated touching faces by default ([Onshape Simulation help](https://cad.onshape.com/help/Content/simulation.htm)).

**UX.**
1. On geometry assignment, run imprint + detection with the detection tolerance (default 0.1 mm; L2 slider). Show "n interfaces found, all bonded" in the Connections node.
2. Review list: one row per pair with master/slave bodies and faces, area, gap/penetration, status mark; click-to-highlight in blue/pink; enable/disable per pair; Swap master/slave; bulk edit; "Re-detect".
3. Slave = finer/smaller/more flexible face, master = coarser/stiffer (Ansys and SimScale rule); a face used as slave twice is an Error; a conflict is explained in the panel text.
4. L2 option per pair: "Formulation: Tie (default) / Tied penalty (smoother stress)"; L3 shows the generated keywords.

**As built.** The prototype writes each bond as platform-generated `*EQUATION` constraints between the slave nodes and the master face, with the same detection, review list and unmatched-node reporting described here. That is equivalent for the user and stands as built; the `*TIE` description below remains the reference for behaviour and for the tied-penalty option. Swept hex bodies join tet bodies through this same mechanism (4.10).

**Shared faces instead of bonds.** Where a group of bodies is set to share topology (3.3), the engine meshes the group with common nodes on the shared faces and no bond is written inside the group. Bonds remain the default: they are built and verified, hex and tet bodies cannot share nodes, and contact will need separate faces.

**Deck (reference behaviour).** `*TIE,NAME=…,POSITION TOLERANCE=tol` per pair followed by `slave,master` surfaces; default tolerance 2.5% of typical element size when omitted; slave may be node- or face-based, master must be face-based; 3D elements only; a node on a dependent surface cannot be dependent in another SPC/MPC; unmatched nodes go to `WarnNodeMissMasterIntersect.nam` ([CalculiX *TIE](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node251.html)). The "Tied penalty" alternative writes `*CONTACT PAIR,TYPE=SURFACE TO SURFACE` + `*SURFACE BEHAVIOR,PRESSURE-OVERCLOSURE=TIED` with K ≈ 10–50 × E, which "usually gives a noticeably smoother stress distribution than MPCs generated by *TIE" but adds compliance and contact elements ([CalculiX face-to-face contact](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node112.html)). The platform parses the warn file after the run and reports the count of unmatched slave nodes as a Warning with highlight.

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
| Elastic Support | foundation stiffness (F/L³) | – | grounded SPRINGA (7.6) | 0 (built) | M | L2 |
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
| Node both `*TIE` slave (or MPC dependent) and SPC in the same DOF | Info: resolved SPC-first, the node held in the directions the support holds and tied in the others (ADR-310) | CalculiX dependency rule ([CalculiX *TIE](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node251.html)) |
| Two supports asking one node for motions that do not agree | Error naming the two supports and the point (ADR-310) | the deck could hold only one of them |
| Two `*TRANSFORM` systems on the same node (cylindrical support meeting a symmetry face on a shared edge) | The deck holds every support's directions at the node in one frame of its own (`hold_frame`), so no two transforms reach it; an Error only where the values they ask disagree, as in the row above (ADR-310) | "last transform wins" silently in CalculiX |
| Radiation with °C inputs | Info (auto-converted) | absolute temperatures required |
| Structural model with no support | Error (unless modal free-free) | – |
| Fewer than 6 rigid-body DOFs removed per connected component | Error before the run in a static or thermal stress analysis, naming the motions left free; in a modal analysis a Warning (Info for a model with no support), and the rigid-mode count compared after the solve (2.2.2; ADR-310) | under-constraint is the most common solve failure |
| Displacement non-zero in a modal simulation | Error | Ansys rule for remote displacement |
| Heat sink absent in a thermal model | Error | unbounded |

---

## 9. Loads

### 9.1 Catalogue

| Load (Ansys name) | Inputs | CalculiX | Implementation notes | Phase | M/G | Level |
|---|---|---|---|---|---|---|
| Force (face / edge / vertex) | vector or components; CS | `*CLOAD` per node with consistent nodal forces computed by the platform; when the force is normal to a face, `*DLOAD Pk` as an equivalent traction | For quadratic tets the consistent nodal pattern is non-intuitive (corner nodes get zero/negative share for uniform traction), so never split a force evenly by node count | 0 | M | L1 |
| Pressure (normal, uniform) | p; positive into the body in Ansys, SimScale and CalculiX alike | element-face sets per tet face index k = 1..4 + `*DLOAD set,Pk,p` (face numbering 1:1-2-3, 2:1-4-2, 3:2-4-3, 4:3-4-1 ([ccx *DLOAD](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node190.html))) | Total force = Σ p·A·(−n) displayed in the panel (SimScale shows this ([SimScale Pressure](https://www.simscale.com/docs/simulation-setup/boundary-conditions/pressure/))) | 0 | M | L1 |
| Hydrostatic Pressure | fluid density, gravity direction, free-surface point, faces | one `*DLOAD` line per element face with p = ρ g (h_fs − h_centroid) computed by the platform | `PxNU` needs the `dload.f` user routine, which a hosted platform cannot allow; per-face decomposition is exact to element-face resolution | 0 (built) | M | L2 |
| Spatially varying pressure (formula in X,Y,Z) | expression | same per-face decomposition on undeformed coordinates | SimScale evaluates tables/formulas on undeformed geometry | 0 | M (cut 3) | L2 |
| Bearing Load | cylindrical face, force vector | per-face `*DLOAD` with p(θ) = p0 cos θ on the compressive half, p0 solved so ∫ p cos θ dA = F; no axial component | Ansys semantics from product knowledge (**[unverified]** page) | 0 | M (cut 3) | L2 |
| Moment (on a face) | vector | `*COUPLING`+`*DISTRIBUTING` (or `*RIGID BODY` ROT node) + `*CLOAD` DOF 4–6 | flagged "verify per CalculiX version" | 1 | M | L2 |
| Remote Force / Remote Moment | remote point, force and moment components, Rigid / Deformable, search radius | coupling at the ref node placed at the remote point + `*CLOAD` DOF 1–6; with DCOUP3D coordinates do not matter (no moment transfer) | SimScale notes force distribution depends on mesh density and that Multfront is slow with >1000 nodes — irrelevant for CalculiX but the node-count warning is kept | 0 (built) | M | L2 |
| Line Pressure (force/length on an edge) | magnitude, direction | `*CLOAD` with consistent split along the edge | – | 0 | M (cut 3) | L2 |
| Standard Earth Gravity | direction | `*DLOAD Eall,GRAV,g,nx,ny,nz` ("gravity here means any acceleration vector"; multiple GRAV lines allowed) | needs ρ | 0 | M | L1 |
| Acceleration | vector | `GRAV` with the sign convention documented (Ansys Acceleration is the frame acceleration, opposite to gravity) | – | 0 | M | L2 |
| Rotational Velocity | ω (rpm or rad/s), axis point and direction | `*DLOAD Eall,CENTRIF,ω²,px,py,pz,ax,ay,az` (one per element set) | platform squares ω | 0 | M | L2 |
| Thermal Condition (uniform ΔT) | T | `*INITIAL CONDITIONS,TYPE=TEMPERATURE` = T_ref and `*TEMPERATURE Nall,T` | – | 0 | M | L1 |
| Imported Body Temperature | from the thermal step / another run | node-wise `*TEMPERATURE` from the thermal `.frd` | 2.2.4 | 0 | M | L2 |
| Bolt Pretension | see 7.4 | `*PRE-TENSION SECTION` + `*CLOAD` / `*BOUNDARY,FIXED` | – | 1 | M | L2 |
| Point mass / distributed mass | mass at a remote point | `*MASS` (page not fetched, **[unverified]**) on a coupled ref node | modal with attachments | 1 | G | L2 |
| Follower pressure | – | pressure under NLGEOM follows the deformed normal by default in CalculiX (**[unverified]**) | – | 1 | G | L3 |
| Tabular / stepped loads and load steps | per-step magnitudes; Active / Deactivated per step | multiple `*STEP` blocks with `OP=MOD` (same-face load in a new step replaces, within a step adds) and `*AMPLITUDE` for in-step histories | Ansys per-step worksheet with Activate/Deactivate is the model; deactivating a force = 0, deactivating a displacement ≠ 0 ([Ansys Step Controls](https://ansyshelp.ansys.com/public/Views/Secured/corp/v261/en/wb_sim/ds_Step_Controls.html)) | 1 | M | L2 |
| Load cases and combinations | linear superposition of linear static runs with factors | platform-side (Ansys Solution Combination pattern) | – | 0 | M (cut 3) | L2 |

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

As built on 2026-10-31: static and thermal runs use PaStiX on one thread with an in-job fallback to SPOOLES after a PaStiX crash; modal runs use SPOOLES (up to 100 modes); the iterative solvers are available within measured element limits (ADR-063, ADR-122, ADR-132). Thread counts and the modal solver are re-decided from the host benchmark (10.4).

### 10.2 Threads and memory

CalculiX's direct-solver speed-up flattens at about 6–8 threads; practitioners advise prioritising clock speed and memory over cores ([PrePoMax forum: calculation time](https://prepomax.discourse.group/t/could-you-tell-me-how-much-the-calculation-time-can-be-shortened/542); [CalculiX discourse: PARDISO threads](https://calculix.discourse.group/t/how-to-set-pardiso-solver/2001)). Environment: `OMP_NUM_THREADS=min(cores,8)` for the solver, `CCX_NPROC_STIFFNESS=cores`, `CCX_NPROC_RESULTS=cores` (element loops parallelise well), `CCX_NPROC_EQUATION_SOLVER=min(cores,8)` ([CalculiX manual: parallel](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node3.html); [UF Research Computing CalculiX docs](https://docs.rc.ufl.edu/software/apps/calculix/)). Memory is enforced with a cgroup limit equal to the slot's memory (10.4) and swap disabled so that out-of-memory is deterministic and classifiable.

### 10.3 Pre-run estimator (Phase 0, M)

Inputs: nodes, element order, DOF per node (3 structural, 1 thermal, 4 coupled), analysis type, solver, steps/increments, contact pairs. Outputs: the lane and slot class (10.4), estimated RAM, the wall-time band, and the solver time the run is expected to draw. Prior formulas, to be replaced by fits from the run-telemetry table (nodes, elements, order, analysis, solver, peak RSS, wall time, cores) that every run writes:

- RAM ≈ k × MDOF with k ≈ 1 GB (iterative / out-of-core assembly) to 10 GB (direct in-core factor), +30–100% for quadratic 3D — Ansys's documented sparse-solver rule of thumb, which is solver-agnostic in structure ([Ansys solver memory](https://ansyshelp.ansys.com/public/Views/Secured/corp/v252/en/ans_per/perlineqsolv.html)).
- Time ∝ DOF^1.3–1.5 for direct solvers; anchor point 82,592 nodes solved in 15.6 s (PARDISO) / 14.1 s (PaStiX) on an 8-core desktop ([PrePoMax forum: calculation time](https://prepomax.discourse.group/t/could-you-tell-me-how-much-the-calculation-time-can-be-shortened/542)).
- Modal costs 1.5–3× a static solve of the same size (roadmap report, **[inferred]**).

The estimate card shows the ratio of actual to estimate after every run and feeds the fit. Ansys's accuracy expectation for an unconverged quality mesh (peak stress < 20% error, displacement 1–5%, frequency ≤ 5% ([Ansys Convergence](https://ansyshelp.ansys.com/public/Views/Secured/corp/v252/en/wb_sim/ds_Convergence.html))) is quoted in the card's help text to set expectations.

From launch the fit is fed by every real run, not only by benchmarks: Section 17.8 specifies the telemetry and the refit procedure, and the dashboard's Export tab (16.2) carries the rows.

### 10.4 Lanes and slot classes (Phase 0, M)

The user never chooses a machine. Every solve job is sorted into a lane from its estimate, and every host runs jobs in a fixed set of container sizes called slot classes. This replaces the October specification's catalogue of priced machine sizes.

**Lanes.** All figures are starting values held in `settings`.

| Lane | Admitted when the estimated solve time is | Stopped at | Runs in |
|---|---|---|---|
| Quick | up to 60 s | 120 s | A Quick slot, or a free Standard slot when no standard job is waiting |
| Standard | up to 300 s | 450 s | A Standard slot |
| None | above 300 s, or more memory than a Standard slot holds | Refused before it is queued (4.6, 10.5) | – |

A job must also fit its slot's memory by the existing rule (usable 85 percent of the slot, margin 1.25, ADR-063); a job that is quick by time but needs more than a Quick slot's memory goes to the standard lane. The stop limit sits above the admission limit so that a run slightly slower than its estimate still finishes. A user may set a lower stop limit for a run, never a higher one. Nonlinear runs will need a longer lane; that lane is defined with the first nonlinear slice (20.3).

**Slot classes.** A host's slot table is part of its compute manager's settings (today's two lanes on the solver host become slot classes). Two starting tables:

| Host | Standard | Quick | Light (import, prepare, mesh, report) |
|---|---|---|---|
| 8 shared vCPUs, 24 GB (the closed beta's host, as built) | 1 × (6 cores pinned, 17 GB), which also takes quick jobs | – | 1 × (1 core, 4 GB) |
| 6 dedicated cores, 64 GB **[starting point, to be benchmarked]** | 1 × (2 cores, 18 GB) | 2 × (1 core, 8 GB) | 2 × (1 core, 4 GB) |

Every job runs in its own hardened container sized to its slot class, with swap off so that running out of memory is deterministic and classifiable (10.2, 17.9). Mesh jobs run in Light slots so that they never wait behind solves. A mesh job that needs more than a Light slot's memory is refused at the estimate with the same kind of message as a solve.

**What the lanes mean in model size.** Element limits are never hard-coded. They are fitted per host class from the job-step benchmark and shown to the user as "about N elements for this analysis" in the estimate card. For orientation only, the closed beta's shared-vCPU host (one PaStiX thread, ADR-132) solved 97,000 second-order tetrahedra in 183 s and 145,000 in 361 s, with a memory ceiling near 148,000 elements in 17 GiB; on that hardware the quick lane would hold roughly 35,000 to 50,000 elements **[inferred from two points]**. There is no fit yet for hexahedral meshes (17.8).

**Benchmark condition.** Sparse direct solvers compete for memory bandwidth, so several jobs at once each run slower than one alone. A host's slot table is therefore confirmed by running the job-step benchmark with every slot busy. On the shared host two PaStiX threads saved 16 to 20 percent and more threads were slower (ADR-132), which is the signature of contended cores and must be re-measured on any other hardware.

**One server or many.** The open default serves the hosts that hold the server's worker token: each checks in, claims jobs that fit its free slots, and is treated alike (17.5). Per-host tokens and states, speed factors between unlike hosts, admission by estimated wait and starting machines on demand are scheduling rules a hosted service adds through the seam (17.14); a single organisation with one or two solver hosts does not need them.

### 10.5 Pre-run validation checklist (Phase 0, M)

Runs on Submit and draws no solver time; results appear in the Messages pane; Errors block.

| # | Check | Severity |
|---|---|---|
| 1 | Mesh exists and matches current geometry and mesh settings | Error |
| 2 | Every unsuppressed body has a material with the properties required by the analysis (6.4) | Error |
| 3 | Static: ≥1 support and ≥1 load; thermal: ≥1 sink | Error |
| 4 | Free-body check: each connected component (bodies linked by ties/contacts/couplings) has supports | Error ("unconstrained body") |
| 5 | Rigid-body DOF count per component, from the supports on the preparation's faces as the deck holds them (ADR-310; no pre-check job) | Error in a static or thermal stress analysis; Warning or Info in a modal one |
| 6 | Two supports asking one node for different motions (two transforms on a node among them); same node slave in two ties; contact slave face used twice | Error; a support on a tie-slave node is Info, resolved SPC-first (ADR-310) |
| 7 | Remote point not set; bolt pretension face inside a bonded tie | Error |
| 8 | Radiation in °C (auto-convert); film coefficient unit sanity | Info / Warning |
| 9 | Unit sanity on materials and loads (6.4, 9.3) | Warning |
| 10 | C3D4 in a structural run; SPOOLES > 2 threads in an eigen run; modal with non-zero displacement | Error |
| 11 | Mesh quality FAIL rows (4.3) | Error |
| 12 | Estimated size, memory or time over the standard lane's limits (10.4), or a rule of the server refusing the job (17.14) | Error naming the limit, how far over it the model is, and the usual remedies |
| 13 | Deck keyword allow-list (no `*INCLUDE`, `*USER MATERIAL`, user routines) — relevant for the later bring-your-own-deck job (platform block) | Error |

### 10.6 Run monitoring (Phase 0, M)

| Element | Spec |
|---|---|
| States | As built (ARCHITECTURE section 6): queued → claimed → running → succeeded, failed or cancelled, with a stage and, on failure, a category. This specification adds no state: a job that is refused (10.5, 17.5) is never created |
| Job status panel | Status; while waiting, the place in the queue and the estimated start time; elapsed time; solver time used against the estimate; progress % parsed from `.sta` (step/increment table) and `.cvg`; solver and version. SimScale's panel shows status, runtime and consumption ([SimScale Platform docs](https://www.simscale.com/docs/platform/)) |
| Live log | ccx output shown while the run solves, through the single polling hook as built (2 s backing off to 30 s, paused in hidden tabs, ADR-112); the full log is kept in R2 |
| Convergence chart (Phase 1) | Residual and increment size per iteration from `.cvg`; contact penetration from `ContactElementsInIteration` files when enabled |
| Cancel | A queued job ends at once and draws no solver time. A running job is stopped at its next heartbeat; the deck, log and last completed increment are kept where possible (SimScale keeps the last calculated step on manual cancel ([SimScale KB: Core hours deducted](https://www.simscale.com/knowledge-base/core-hours-deducted/))) and the time used is drawn |
| Stop limit | Per run, a multiple of the estimate as built (ADR-087), capped by the lane's stop time (10.4); SimScale's "Maximum runtime" is the model ([SimScale docs: Simulation control](https://www.simscale.com/docs/simulation-setup/simulation-control/)) |
| Notifications | Phase 0: in-app, plus a browser notification when a run finishes, fails or is stopped (permission is asked the first time a run is queued, never on page load). After launch, where the server has email set up: email with status, project / simulation / run names and runtime — the items SimScale users have asked for since 2018 ([SimScale forum: run-finished mail](https://www.simscale.com/forum/t/include-more-details-in-simulation-run-finished-mail/38378)); per-event toggles |

### 10.7 Failure classification and what draws solver time (Phase 0, M)

| Class | Examples | Solver time |
|---|---|---|
| user | `*ERROR` from deck semantics after a valid deck (unconstrained model, non-convergence after max increments, bad material), a mesh failure on the user's geometry, user cancel, a stop at a limit the user lowered | Drawn: the seconds actually used |
| platform | Host lost or silent, container start failure, image problem, storage upload failure, out of memory inside the slot the platform chose, a stop at the lane's limit when the estimate was inside the lane (an estimator under-prediction), a PaStiX crash that is solved again with SPOOLES (the crashed attempt) | Nothing drawn. Machine faults are queued again automatically, at most twice, as built (ADR-108, ADR-122) |
| refused | A pre-run check Error, a model over the standard lane's limits, or a rule of the server (17.14) | Never queued; nothing drawn |

Run status colours follow the outcome (SimScale: green/yellow consumed, red system error not charged ([SimScale KB: Core hours deducted](https://www.simscale.com/knowledge-base/core-hours-deducted/))). The class is stored on the run and shown to the user with its reason. An admin can reclassify a failure with a recorded reason, which returns the solver time (16). Every platform-class stop at a lane limit is written to the estimator telemetry as an under-prediction (17.8).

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

Data sources: `.frd` nodal fields U → DISP, RF → FORC, NT → NDTEMP, and nodal-extrapolated element fields S, E, ME, PEEQ, ENER, HFL, ERR/ZZS, SDV, CDIS/CSTR ([CalculiX manual *NODE FILE](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node224.html); [CalculiX manual output variables](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node159.html); [CalculiX manual *CONTACT FILE](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node175.html)); `.dat` tables for reaction sums (`*NODE PRINT,TOTALS=ONLY`), integration-point stresses (`*EL PRINT`), eigenfrequencies and buckling factors. Element values at nodes "are extrapolated values and consequently less accurate" (manual), so Phase 0 labels every stress contour "nodal-averaged" and shows the integration-point maximum alongside the nodal maximum, warning when their ratio exceeds 10% (roadmap report guard) and the elements round the nodal peak disagree there, each element's own extrapolated stress against the averaged one, by more than 5% (where a hexahedron at the peak is the only element through a wall the stress changes across, the 10% alone; ADR-315: the points of a 20-node hexahedron lie deep enough that an even gradient through two elements alone puts the two maxima 27% apart on an exact result). ERR and ZZS cannot be requested together (roadmap report); ClearFEA requests ERR by default.

### 11.2 Display controls (Phase 0, M)

Deformation scale (Undeformed, True scale, Auto, custom); undeformed overlay as wireframe; edges on/off; part visibility and transparency; section/cut plane with capping (computed server-side on the full volume; the browser receives the slice polydata); isosurface (G); legend with band count (default 20, SimScale) or continuous, custom min/max persisted per saved view, log scale, unit switch, out-of-range colours above a user limit such as yield (SimScale Autumn 2026 ([SimScale blog: What's new Autumn 2026](https://www.simscale.com/blog/whats-new-simscale-autumn-2026/))), "scale range to visible parts"; min/max labels with coordinates and node IDs; four colour maps including a perceptually uniform default (Onshape uses Viridis by default ([Onshape Simulation help](https://cad.onshape.com/help/Content/simulation.htm))); animation of deformed shape and mode shapes with scale and frame count; save / manage views; compare two runs side by side with synced cameras (G, Phase 1; SimScale Compare ([SimScale docs: Integrated post-processor](https://www.simscale.com/docs/post-processing/new-integrated-post-processor/))).

### 11.3 Probes and paths (Phase 0, M)

| Tool | Spec |
|---|---|
| Point / vertex / coordinate probe | Value + element / node ID; SimScale "Inspect point". Probe is a tool of the Results tab with a pressed state, off until chosen: only while it is on does a click on the model place a probe; a second press or Esc turns it off, and the probes placed stay until cleared (ADR-348) |
| Face / body statistics | Min / max / average / integral with "Highlight in model" (SimScale Statistics) |
| Plot over path | Two points or polyline, N points, selectable field, CSV download (SimScale Plot over path) |
| XY plot | Any result value at a probe, a face statistic or a reaction, against load case or mode number; several curves on one plot; CSV download (cut 4) |
| Reaction probe | Force and moment about a point on any support set (Phase 1: on any contact or bolt set); computed from `.dat` RF totals in global coordinates because RF at nodes with local-system SPCs "are not delivered correctly" and MPC forces are not calculated ([CalculiX manual *NODE PRINT](https://web.mit.edu/calculix_v2.7/CalculiX/ccx_2.7/doc/ccx/node226.html)) |
| Mass and CG per part | From `*EL PRINT EVOL,TOTALS=ONLY` and density | 

### 11.4 Stress linearisation tool (Phase 0, M, L2)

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
| Read-only share link to a results view | 0 (built) | M |

### 11.10 Web viewer performance approach (Phase 0, M)

All heavy work is server-side, as SimScale does ("metadata and visualization files for browser display" produced after upload ([AWS dev.to podcast: SimScale](https://dev.to/aws/simscale-legacy-desktop-simulation-software-to-the-cloud-3a2j))): parse `.frd` once with a compiled or NumPy-vectorised reader (pure-Python ccx2paraview "needed more RAM than available" for a large file ([ParaView Discourse: CalculiX frd support](https://discourse.paraview.org/t/calculix-format-native-support-frd/7807)); ccx2paraview reads ASCII only and writes one file per step ([ccx2paraview GitHub](https://github.com/calculix/ccx2paraview))); store per-step VTU with zlib-compressed appended arrays; extract the exterior surface polydata with nodal fields, quantised (float16/uint16 scalars with min/max) and meshopt/Draco-compressed; render the surface only with three.js (WebGL2; `WebGPURenderer` exists in three.js docs ([three.js docs index](https://threejs.org/docs/index.html#api/en/renderers/WebGPURenderer)) and is a later option); perform cut planes, isosurfaces, probes and SCL sampling server-side on the full volume and stream the derived polydata or tables; LOD for the far view; keep the full volume for export. A WebGPU research prototype rendered 2–11M triangles at 19–89 FPS on a Surface Pro 7 ([TeraWeb LDAV20 paper](https://www.sci.utah.edu/~will/papers/teraweb-ldav20.pdf)), which brackets what a browser can hold; a 1M-element volume's exterior surface is a few percent of the elements (**[inferred]**, measure).

---

## 12. Automatic report

### 12.1 Why this is a Phase 0 must-have

SimScale deactivated its report function years ago and still redirects users to screenshots and ParaView ([SimScale forum 85338](https://simscale.com/forum/t/meshing-and-post-processor-pdf-export/85338)); Ansys Report Preview is a table-per-tree-object inventory in HTML/MHT/Word/PPT ([Ansys Help: Report Preview](https://ansyshelp.ansys.com/public/Views/Secured/corp/v261/en/wb_sim/ds_Reporting.html)); SolidWorks produces Word reports with selectable chapters, logos, standard text and assumptions ([Solid Solutions blog](https://solidsolutions.co.uk/blog/2011/10/simulation-reports)); Fusion's HTML report is header + settings + materials + mesh + per-load-case constraints/loads with images + result summary + plots ([Fusion 360 Studies Report example](https://fabacademy.org/2023/labs/kochi/students/sreyas-george/assignments/week2/Studies_Report_2023-02-07.html)). None contains convergence evidence, equilibrium checks, assumptions beyond free text, or acceptance context. Enterprise reviewers expect exactly those: NAFEMS practice calls for a checked front sheet/header/footer, every figure and table cited, hand-calculation cross-checks, free-body checks, "use only approved software and release versions", and inputs mapped to requirements ([NAFEMS India webinar](https://www.nafems.org/downloads/india/webinar/mar_10/accepted_fe_practices_nafems_india.pdf)). ASME VIII-2 Part 5 practice expects the failure modes addressed (plastic collapse, local failure, buckling, ratcheting/fatigue), the method (elastic with categorisation, limit load, elastic-plastic), SCL locations and classification ([Becht: Design by Analysis](https://becht.com/?p=1150)).

### 12.2 Structure (sections in order; M/G; user-selectable per 12.3)

**Two presets (ADR-348).** A new report is the **Summary**: the title block, the key results, the model (picture, material, mesh in a few lines, supports and loads with their pictures), reactions and balance, result plots made without saved views, the largest and smallest values, the mesh gate's outcome and the Warnings accepted for the run, and one line saying that the report gives computed values and makes no assessment against a design code. The **Full record** is every section below, in this order. The author moves between the two with one choice and still ticks and orders sections freely. In both, a section keeps every statement that qualifies a number it prints and leaves out the paragraphs that explain the software.

| # | Section | Content | M/G |
|---|---|---|---|
| 1 | Cover / title block | Project, equipment tag, document number, revision, date, author, checker, approver, company logo, client logo (G), software name + version, solver name + pinned version, mesher version, "analysis tool — no compliance verdict" disclaimer | M |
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
| 13 | Solution information | Solver version, run ID, date, slot class and host, elapsed time, peak memory, iterations, warnings verbatim, failure class | M |
| 14 | Verification record | Reaction-vs-applied balance table per load case and direction with imbalance %; unit checks; mesh quality gate outcome; ERR error-estimate summary; integration-point vs nodal maximum ratio; rigid-mode count (modal); hand-calculation comparison slot (user-entered value, source, % difference); link and hash of the nightly verification dossier page for the solver/mesher versions used (the "every report carries a benchmark link" commitment) | M (first release after launch) |
| 15 | Result summary | Min/max/location per quantity per load case | M |
| 16 | Result figures | User-selected saved views rendered server-side at fixed resolution with legend, deformation scale, caption; automatic standard views of the run's main quantities, which the Summary prints where no view was saved (ADR-348) | M |
| 17 | Probes, paths and SCL tables | Probe values; path plots; per-SCL linearisation tables in the local frame with category tags and user-entered reference limits as ratios, no verdict | M |
| 18 | Modal / buckling tables | Frequency table (participation columns only when the flag is on); load multipliers (Phase 1) | M |
| 19 | Conclusion | User text | M |
| 20 | Appendix | Input deck listing (full or summary), download links/hashes for `.inp/.frd/.dat/VTU`, mesh file hash, run manifest | M |

### 12.3 User control

A report builder panel lists sections with checkboxes and drag ordering, a title-block form (saved per project and per organisation), logo upload, figure picker from saved views, the Summary and Full record presets (12.2), template selection (Default, Pressure-vessel DBA, Machine-design check, Academic), per-section "standard text" blocks editable by the organisation (SolidWorks pattern), and a live preview. Report generation is a background job (Ansys blocks the UI during generation; ClearFEA does not).

### 12.4 Formats

PDF (M, Phase 0) and DOCX (M, Phase 0, because SolidWorks and Ansys users paste into their own templates), HTML (G). Figures are PNG at a configurable resolution; tables are real tables in DOCX. The report embeds the run ID and a content hash on every page footer so a reviewer can match a printed copy to the stored run.

### 12.5 What enterprise reviewers expect (acceptance checklist built into the template)

Software name, version and solver version; material property source; load-case definitions; reaction balance; mesh justification and quality; assumptions; the analysis method named; SCL locations shown on a figure; a revision-controlled front sheet. IRClass accepts "established" software documented by name, version and date (roadmap report), so the verification record and version pinning are the enabling features. The report never prints pass/fail; it prints limits the user entered and the computed ratios.

### 12.6 Verification record contents (per run)

Solver and mesher versions with build hashes; the dossier page for those versions (Tier A pass status, Tier B convergence tables); the reaction balance; the mesh gate; the error estimate; the IP/nodal ratio; the run's own 3-mesh convergence table when available; the user's hand-calculation slot. This is the artefact that converts "open solver" from a liability into a documented, auditable tool.

---

## 13. Workbench UI

The interface is rebuilt around four workspaces, each with its own ribbon, following the structure FieldCraft made familiar in open FEA, with the wording of Ansys Mechanical that static-equipment and SimScale users already know (1.3 principle 3). What does not change: the simulation tree with its status marks is the spine of every workspace, the Run button is enabled only when every required node is complete, and the settings panel keeps its Enter / Esc / autosave contract.

### 13.1 Layout (Phase 0, M)

| Region | Content | Notes |
|---|---|---|
| Title bar | App menu (start page, new, open, recent), project name, the workspace switcher, command search, solver time used today, notifications bell, help, user menu | Where the server reports a quota or a queue load (17.15), the meter and a load indicator appear here |
| Ribbon | The current workspace's tabs; each tab is labelled groups of buttons with short labels and full names as tooltips. A group has three sizes (every command large; one large button with small icon-and-label rows beside it; folded to one drop-down button), and groups step down in a fixed order as the window narrows, so a tab never scrolls sideways (ADR-348) | 13.3. Collapsible to tabs only (Ctrl+F1) |
| Left: tree | Geometries with their preparations, Meshes, Simulations (each with its setup tree), Runs | Status mark per node; the same tree in every workspace; search/filter (G). The tree and the settings panel are cards that float over the model canvas, each as tall as its content (ADR-348) |
| Centre: viewer | 3D scene, viewer toolbar (selection filter, box select, render mode, section plane, fit), orientation cube, legend, scale bar (G) | Full-screen toggle (F11) |
| Right: settings panel | Bound to the selected node or the ribbon command in progress; Enter saves, Esc discards, navigation autosaves ([SimScale Platform docs](https://www.simscale.com/docs/platform/)); a Details grid of names and values (13.7); L3 keyword preview strip at the bottom | The Simple/Advanced switch is in the title bar's user menu, for the person and for the open simulation (ADR-348) |
| Bottom (collapsible): dock | Messages (errors, warnings, info with counts, filters, Go to object, Show problematic geometry; Ansys Messages window ([Ansys Help: Messages window](https://ansyshelp.ansys.com/public/Views/Secured/corp/v252/en/wb_sim/ds_mess_win.html))), Log, Statistics, Quality, Issues | Folded until opened: one button at the status bar's right opens it and carries the counts. New messages pop for 5 s then collapse to that count. A tab is drawn when it has content (ADR-348) |
| Status bar | Units, selection feedback, job strip (current and recent jobs with state, place in the queue, elapsed time, progress), the message counts, the footer (17.15) | Click a finished job for the resources it used. The engines' versions are in the run record and the About box (ADR-348) |

### 13.2 The four workspaces

| Workspace | For | Ribbon tabs | Viewer shows |
|---|---|---|---|
| **Prepare** | Getting from a STEP file to a model worth meshing, and meshing it | Geometry, Mesh, Tools | CAD with checks and selections; the mesh with quality colouring |
| **Model** | Describing the physics | Materials, Connections, Supports, Loads, Analysis, Tools | CAD or mesh with load and support glyphs, bonds in master/slave colours |
| **Solve** | Checking, estimating, running, watching | Solve, Tools | The model, the pre-run checklist, the live log |
| **Results** | Reading results and making the report | Results, Report, Tools | Contours, deformed shape, probes, cut planes, SCLs |

Rules:

1. **Workspaces change the ribbon and the viewer's mode, never the model.** The tree is the same everywhere.
2. **Selecting a tree node moves to its workspace.** Clicking a load opens its panel and shows the Model ribbon; clicking a run shows Results. The switcher and Ctrl+1 to Ctrl+4 move by hand.
3. **A workspace shows what it is waiting for.** The switcher carries the worst status mark of the nodes that belong to each workspace, so a missing material is visible from Results.
4. **Finishing a step offers the next.** A finished mesh offers Model; a finished run offers Results; neither switches without being asked.
5. **Simple mode trims the ribbon.** It shows L1 commands only; Advanced shows L1 to L3 (0.6). A node whose L2/L3 setting was changed keeps its "advanced settings changed" badge in Simple mode.
6. **Planned items are listed once, on the roadmap.** The ribbon draws only commands that work (ADR-348): a feature specified for a later block is not drawn in it. It is listed on the roadmap (20.4), which Help opens, with the block it belongs to (20.3), and the command search finds it with a "planned" tag (13.5). Never more than the items this document names. A command that is built and cannot act now stays greyed in its place with the reason.

### 13.3 Ribbon catalogue

Commands are L1 unless marked. "cut N" refers to the cut line of 20.2. The Planned column is what the roadmap lists; it is not drawn in the ribbon (13.2 rule 6).

**Prepare**

| Tab / group | Commands at launch | Planned (block) |
|---|---|---|
| Geometry / Import | Import STEP | Create in Triya CAD 3D (after launch); IGES (Phase 1); STL with wrap (Phase 2) |
| Geometry / Inspect | Bodies; Check geometry; Small features; Measure; Mass properties | – |
| Geometry / Heal | Healing options (L2); Re-import with options (L2) | – |
| Geometry / Prepare | Split by plane; Imprint; Share topology (L2); Suppress body; Defeature (L2, cut 2); Merge faces (L2, cut 2); Collapse edges (L2, cut 2); Preparations (history) | Mid-surface (Code_Aster block); Fasteners (nonlinear block); Replace geometry (templates block) |
| Geometry / Selections | Saved selection; From CAD names | Criteria selection (Phase 1) |
| Geometry / Reference | Coordinate system | – |
| Mesh / Mesh | Settings (fineness, preset, order); Estimate; Generate | Convergence helper (templates block) |
| Mesh / Size | Body size; Face size; Edge size; Vertex size (L2); Edge divisions (L2); Sphere of influence (L2); Box of influence (L2); Gap refinement (L2) | – |
| Mesh / Method | Method per body (L2); Sweepable bodies; Source and target (L2); Blocks (L2, cut 1) | Inflation layers (Phase 1); Shell mesh (Code_Aster block) |
| Mesh / Quality | Quality report; Worst elements; Colour by quality; Section cut; Repair (L2) | – |
| Mesh / Export | Mesh file (MSH, VTK, UNV, BDF) (L2) | – |

**Model**

| Tab / group | Commands at launch | Planned (block) |
|---|---|---|
| Materials / Materials | New material; Library; Assign to bodies | Plasticity (first nonlinear slice); Orthotropic (Phase 1) |
| Connections / Bonds | Bonds (review list); Re-detect; Swap sides (L2) | – |
| Connections / Contact | – | Contact pair, Find contacts (first nonlinear slice); Bolt pretension (rest of nonlinear); Remote point, Spring (rest of nonlinear) |
| Supports / Structural | Fixed; Displacement; Frictionless; Symmetry; Elastic support (L2); Cylindrical (L2) | Remote displacement (rest of nonlinear) |
| Loads / Structural | Force; Pressure; Remote force and moment (L2); Hydrostatic pressure (L2); Bearing load (L2, cut 3); Line load (L2, cut 3); Pressure by formula (L2, cut 3) | – |
| Loads / Body | Gravity; Acceleration (L2); Rotational velocity (L2); Thermal condition | – |
| Loads / Thermal | Temperature; Convection; Heat flux; Heat flow (L2); Heat generation (L2); Radiation (L2) | – |
| Loads / Cases | Load cases and combinations (L2, cut 3) | Load steps (first nonlinear slice) |
| Analysis / Type | Analysis type; Analysis settings; Output requests (L2) | Large deflection (first nonlinear slice); Buckling (rest of nonlinear) |

**Solve**

| Tab / group | Commands at launch | Planned (block) |
|---|---|---|
| Solve / Check | Check model (the pre-run checklist of 10.5) | – |
| Solve / Run | Estimate; Run; Stop limit; Cancel | – |
| Solve / Solver | Solver settings (L2); Threads (L3, read-only) | – |
| Solve / Files | Solver input (view and download, L3); Solver log; Raw output (L3) | – |
| Solve / Runs | Runs (list, rerun, pin) | Compare runs (Phase 1) |

**Results**

| Tab / group | Commands at launch | Planned (block) |
|---|---|---|
| Results / Display | Quantity; Component; Deformed shape; Legend; Animate | Unaveraged results (Phase 1) |
| Results / Query | Probe; Min and max; Statistics; Reactions; Safety factor; Linearize (L2) | Contact results (first nonlinear slice) |
| Results / Plots | Path plot (L2); XY plot (L2, cut 4) | – |
| Results / View | Cut plane; Iso-surface; Threshold; Saved views; Capture (picture, video) | – |
| Results / Export | CSV; VTK; Share link | – |
| Report / Report | Sections; Title block; Figures; Generate (Word, PDF) | Verification record (first releases after launch) |

**Tools** (the same tab in every workspace)

| Group | Commands |
|---|---|
| Model | Model info; Units |
| File | Start page; New project; Examples; Open; Duplicate |
| View | Show all; Section view; Render mode; Named views |
| History | Undo and redo of setup edits (G) |
| Help | User guide; Keyboard map; Feedback (sends a note with the project or run identifier and the browser details, never the model) |

Every ribbon command is one entry in a single command registry: its name, tooltip, icon, level, workspace, tab and group, whether it is planned, the shortcut, and what it does. The ribbon, the command search, the keyboard map, the greyed state and the roadmap's list of planned items are all drawn from that registry, so they cannot drift apart.

### 13.4 Start page, examples and visitor mode (Phase 0, M)

The start page is the workbench's front door, at `/app`, and replaces the plain projects home.

| Area | Content |
|---|---|
| New | Cards: Import a STEP file; Start from an example. Create in Triya CAD 3D joins them when it is built (3.7); until then it is on the roadmap, not a greyed card (ADR-348) |
| Recent and Projects | As built in M14: recent projects, My projects with the folder tree, Trash; grid or list, sort, search |
| **Examples** tab | Ready-made models, each with a picture, one line on what it shows, its analysis type and how long it takes to solve. Opening one lands in the real workbench with setup, mesh and stored results loaded |
| **Verification** tab | Every verification case and the two acceptance cases, each with its reference value, ClearFEA's result and the difference (19.6) |
| Usage | Solver time used today and this month, storage used |

**Examples at launch** (each made for this project, each sized for the quick lane): plate with a hole (the tutorial); nozzle on a cylindrical shell with pressure and nozzle loads and SCLs at the junction; flanged pipe with a temperature gradient; lifting lug on a pad; saddle-supported vessel with contents; bracket with bolt holes; stepped shaft in torsion on a hex mesh; cantilever frequencies; heat sink with convection; bimetal strip; two-body bonded assembly; rotating disc.

**Visitor mode.** A person who is not signed in can open any example or verification case read-only at `/app/s/<id>`:

1. Everything that needs no server job works: the tree and every panel (read-only), the viewer, contours, probes, cut planes, linearisation tables, the report download.
2. Anything that would change the model or queue a job (edit, Generate, Run, Copy) opens a prompt. Its wording comes from the server's capabilities (17.15): "Sign in to copy and run this model" by default.
3. A signed-in user presses **Copy to my projects** and gets a private, editable project with the stored run included, so results show at once without using solver time.
4. The routes that serve examples carry no private data and accept no writes. A server can switch visitor mode off, which leaves examples to signed-in users only.

**Where examples live.** Their definitions are files in this repository: `packages/spec/samples/manifest.json` and the models beside it, and `verification/cases/` for the verification tab. A server holds them as records of a system-owned space, created and refreshed by running each one through the full platform path. The nightly verification run refreshes the stored runs; a refresh that fails its checks keeps the previous stored run and raises an event.

### 13.5 Command search (Phase 0, M, cut 4)

Ctrl+K opens a search over the command registry: every ribbon command in every workspace, by name and by the words of its tooltip. Choosing a command moves to its workspace and starts it. Planned items are listed with their tag and open the roadmap. Simple mode hides L2 and L3 commands here as in the ribbon.

### 13.6 Tree status marks

| Mark | Meaning | Source convention |
|---|---|---|
| Grey circle | Optional, untouched | SimScale blue circle = optional |
| Yellow "?" | Required input missing (under-defined) | Ansys Underdefined; SimScale red circle |
| Red "×" | Error / conflict | Ansys Error; SimScale crossed icon |
| Green check | Complete | Both |
| Grey strike | Suppressed | Ansys Suppressed |
| Orange outline | Potential problem with a matching Messages entry | Ansys orange highlight ([Ansys Help: Outline conventions](https://ansyshelp.ansys.com/public/Views/Secured/corp/v261/en/wb_sim/ds_Outline_Conventions.html)) |
| Clock / yellow bolt / green bolt / check / red bolt | Run: queued / not solved / solving / done / failed | Ansys solve icons |
| Circular arrows + warning | Preparation or geometry outdated (a newer preparation or upload exists) | SimScale |

Every item carries its mark: a complete item keeps its green one, so that the tree shows at a glance what is done and what waits (ADR-348).

### 13.7 Settings panel conventions

The panel is a Details grid (ADR-348): one row per property, its name on the left and its value on the right with the unit inside the value's field, under headings that fold; no sentence is printed under a field. A row is marked, with a short reason, only when its value fails a check. One main button per panel is fixed at the foot of the pane. Field order: scope first, then Define By, then magnitudes with unit dropdowns, then coordinate system, then Advanced disclosure (L2/L3), then Suppressed. Every numeric field accepts typed units ("25 mm", "3 ksi") and converts (PrePoMax converts typed values into the model unit on Enter ([PrePoMax v2.6.0 manual](https://prepomax.fs.um.si/wp-content/uploads/2026/09/PrePoMax-v2.6.0-manual.pdf))). Tabular inputs open a table editor with graph preview (SimScale table/formula widget). The ? mark at the end of a row opens the field's explanation, with the link to the manual page and, at L3, the generated keyword. A preparation step's panel always has Preview before Apply (3.8).

### 13.8 Project page, run dialog and notifications

**New-project dialog.** Title, description, default unit system, and the starting point: Import a STEP file, or Start from an example. Every project is private; there is no visibility switch on a project (14.3).

**Project page.** Geometries with their preparations, simulations, a runs table (name, state, lane, duration, solver time used), reports, share links and an activity log.

**Run dialog.** Before submit: the lane, the estimated solve time, the solver time it will use, and the stop limit. Where Warnings stand, it lists them and asks the one tick that accepts them (1.4, ADR-348). If the run cannot be accepted, the dialog says which rule refused it and what to do, in plain words and with a time where one is known. Refusals can come from the pre-run checks (10.5), from the lane limits (10.4), or from a rule the server adds through the seam (17.14); the dialog shows the server's own words for the last kind.

**Notifications.** In-app, plus a browser notification when a run finishes, fails or is stopped (permission is asked the first time a run is queued, never on page load). Email is a server option after launch (10.6).

### 13.9 First-run experience

A new user's first sign-in creates their personal space and opens the start page on the Examples tab, with the tutorial (the plate with a hole, written up in `docs/USER_GUIDE.md`) marked "start here". Opening it copies it into their projects and runs a short guided overlay: look at the geometry, check the material, see the support and the load, press Run, read the result, make the report. The target is a first result within about five minutes of signing in, using only the quick lane. Empty states in every panel say what to do next.

### 13.10 Keyboard shortcuts (Phase 0, M; Ansys-compatible where possible)

Ctrl+K command search; Ctrl+1 to Ctrl+4 workspaces; Ctrl+F1 collapse the ribbon; Enter/Esc (panel); `a`/F7 fit; `b` box select; `h` hide selection; F9 / Ctrl+F9 / Shift+F9 hide / isolate / show all bodies; F8 / Shift+F8 faces; F6 render mode; Ctrl+B/F/E/P and 1–4 selection filters; Ctrl+A select all of the active filter; N create saved selection; I selection information; F2 rename; F3 find in tree; numpad views; `x` section cut; `g` generate mesh; Ctrl+Z/Y undo/redo of setup edits (G; scoped to tree edits only). The key-map page is drawn from the command registry; a custom key map import/export is G.

### 13.11 Dark mode, accessibility and screen sizes

Dark and light themes from Phase 0; every page opens light, whatever the device asks for, until the person chooses a theme (ADR-392); contours use colour maps that remain legible in both; WCAG 2.1 AA as the target for all non-viewer UI. Keyboard navigation of the ribbon (arrow keys within a tab, as a toolbar), the tree and the panels; screen-reader labels on all form fields and ribbon buttons; legend values available as a table for non-visual access. Desktop-first; the workbench needs a window of 1280 by 720 px or more, and at that size no ribbon tab scrolls sideways (ADR-348). Tablet shows the start page, run status and reports but not the full workbench (G). Phone: run status only.

### 13.12 Implementation notes

The workbench keeps its present stack: React, its own style tokens (`src/styles.css`), and its own three.js viewer, which carries the picking, result drawing, cut planes and capture that the browser tests cover. The mesh0 panels (geometry check, issues, sizing editors, sweep report, quality report, mapping dialog) are rebuilt in this stack against ClearFEA's API; their logic is reused where it fits, notably the interior section cut in a web worker and the quality colouring. Nothing from mesh0's browser engine is shipped. The `SimulationSpec` stays the single source of truth for setup, and the recipe for preparation; no setting lives only in component state.

---

## 14. Accounts, spaces and projects

This section covers what one organisation's server needs. Who may sign up beyond an allowlist, waitlists and account standing are rules a hosted service adds through the seam (17.14).

### 14.1 Authentication

| Feature | Phase | M/G | Notes |
|---|---|---|---|
| Google sign-in (OIDC) | 0 | M | As built (Better Auth) |
| GitHub sign-in (OIDC) | 0 | M | Natural for an open-source audience; a second provider for people without a Google account |
| Email allowlist | 0 | M | As built: only the admin and listed addresses may sign in. This is the open default |
| Session list with "sign out the other browsers" | 0 | M | As built (M15.4) |
| Local test logins | 0 | M | As built, for `make dev`, `make verify` and `make e2e` only |
| Request rate limit per signed-in user | 0 | M | As built: 120 a minute |
| Email and password | – | Non-goal | No passwords are stored |
| Microsoft sign-in (OIDC) | 1 | G | With shared team spaces |

Viewing needs no account where the server allows visitor mode: examples and verification cases (13.4) and share links. Everything else needs a signed-in user.

### 14.2 Spaces

Every owned record (project, folder, geometry, preparation, simulation, mesh, run, material, view, report, share link) belongs to a **space**. Each user has exactly one personal space, created at first sign-in, and is its only member. The personal space's id equals the user's id so that existing file keys under `owners/<id>/` do not move. Access is decided in one policy function (`can(user, action, record)`) in the data-access layer, which today reduces to "the user is the space's owner". One system-owned space holds the examples and verification cases (13.4); its records are readable by anyone where visitor mode is on and writable by no one.

This is the one data-model change made now for the future: when teams arrive, a shared space is a new row with members and roles, not a migration of every table. The change is its own reviewed migration with isolation tests (17.7).

### 14.3 Projects and visibility

| Rule | Behaviour |
|---|---|
| Private, always | A project is visible to its space only. There is no "public project" switch |
| Share link | Read-only link to one run, revocable, as built (M8.7). For showing a result to a colleague, a checker or support without giving them an account |
| Copy from an example | A signed-in user copies an example or verification case into their own space (13.4). Files are content-addressed (17.6), so a copy stores nothing twice |
| Limits per user (starting values) | Storage 2 GiB (15.6); projects unlimited |
| Trash | As built (M14): 30 days, restorable; a project in the trash takes no new work (ADR-133) |

### 14.4 Publishing

The workbench has no public library. Publishing a user's project as a public, copyable entry, with licence terms, quality marks and moderation, is a hosted-service feature and is specified with it. The workbench leaves one hook: where the server's capabilities say so (17.15), a Publish command appears on a run and calls a route the server provides. What ships here in its place is the examples and verification cases, which are the project's own.

### 14.5 Data export and deletion

Self-service export of everything a user owns (as built for records, M15.4: a JSON download; extended at launch to include the files: STEP, recipes, setup JSON, decks, viewer results, reports) and self-service account deletion with a 30-day grace period, after which private projects and files are purged. An admin may ask for the same deletion in the place of a user who cannot sign in, with a reason that is logged; the user can still cancel it until the period ends (ADR-299). This satisfies access, portability and erasure requests within about a month ([GDPR.eu checklist](https://gdpr.eu/checklist/)).

### 14.6 Teams (Phase 1, platform block)

Not at launch. When built: shared spaces with members, a small fixed role set, invitations by email, and per-project sharing modes. The intended model follows SimScale's and Rescale's small fixed role sets ([SimScale Dashboard, Folders and Spaces](https://www.simscale.com/docs/platform/dashboard-folders-and-spaces/); [Rescale Workspaces](https://rescale.com/documentation/main/rescale-advanced-features/workspaces/)).

| Capability | Owner | Admin | Member | Viewer | Guest (per project) |
|---|---|---|---|---|---|
| Invite / remove members; space settings, materials, report templates | ✓ | ✓ | – | – | – |
| Create projects / simulations / runs | ✓ | ✓ | ✓ | – | – |
| Edit a shared project | ✓ | ✓ | ✓ (if shared Edit) | – | ✓ (if shared Edit) |
| View results and reports | ✓ | ✓ | ✓ | ✓ | ✓ |
| Copy a project | ✓ | ✓ | ✓ | ✓ (if Copy) | ✓ (if Copy) |
| Transfer ownership | ✓ | ✓ | own projects | – | – |
| Delete the space | ✓ | – | – | – | – |

Shared team spaces are part of the open workbench, because a team is the main reason anyone runs their own server. Single sign-on through an identity provider, directory sync and audit export are not in this repository. Removing a member forces a choice of who inherits their projects. Custom roles are Phase 2.

### 14.7 API keys

Per-user API keys with scopes read / write / run, expiry and last-used, shown once, revocable, every use in the audit log. Built with the public API (17.13); the web app itself keeps using session sign-in until then.

---

## 15. Usage, storage and the quota hook

There is no money in the workbench. The prototype's wallet in credits becomes a plain measure of solver time, and the workbench itself never refuses work for lack of it.

### 15.1 Model

Every mesh and solve job records the seconds it held its slot. A user sees what they used; an admin sees what everyone used. On a server as this repository builds it, that is all: usage is information. Why seconds of solver time and not a count of runs: compute time is the scarce resource, and showing it makes users economical on their own. A coarse first mesh costs seconds, so people iterate cheaply and spend their time on the final run.

A hosted service that gives compute away needs a quota on top. That quota is not here; 15.5 describes the hook it uses.

### 15.2 What counts as solver time

| Job | Counts | Notes |
|---|---|---|
| Solve | Seconds the solve job occupies its slot, per started second | – |
| Mesh | Seconds the mesh job occupies its slot | A mesh reused by settings hash counts nothing (4.8) |
| Import, prepare, report, pre-run checks, viewing, exports | Nothing | – |
| Queue wait | Nothing | – |
| Failures and cancels | By cause, as 10.7 | Platform faults count nothing; a refused job never counts |

### 15.3 Estimate against actual

Every run stores its estimated and its actual seconds. The actual time is what is recorded. The ratio of actual to estimate is shown on the run and stored for the estimator telemetry (17.8). Where a server enforces a quota, the estimate is what a run is admitted on and the actual time is what is drawn; a run that outlasts its estimate still finishes, up to its stop limit.

### 15.4 Display and vocabulary

The title bar shows solver time used today. A Usage page lists runs and meshes with lane, seconds used and the reason when nothing was counted, and exports as CSV. The run dialog shows "this run: about 0:45" (13.8).

The vocabulary rule of 0.8 applies everywhere: the product says "solver time" and "used". It never says credits, wallet, balance, cost, price, rate or charge. The prototype's Wallet page becomes the Usage page; machine sizes and hourly rates disappear from the user interface; the report's solution information states the slot class, the host and the solve time, with no amount.

### 15.5 The quota hook

A server may ration solver time. The workbench provides the places a quota shows, and asks the server through the `Entitlements` interface of 17.14:

| Question the workbench asks | Open default | Where the answer shows |
|---|---|---|
| May this account edit and run at all? (its standing: active, waiting, suspended) | Active | A waiting or suspended account sees a banner with the server's words and works read-only |
| May this job be queued, given its estimate? | Yes | A refusal shows the server's reason and, where given, the time to try again, in the run dialog |
| What should the usage meter say? | Used today | With a quota: time left, the allowance, and when the next block of time returns |

The arithmetic of solver time (what a job used, by cause, once per try) is always done by the code in this repository (15.7). A quota reads those records and may add grants; it never writes usage itself.

### 15.6 Storage

| Rule | Starting value |
|---|---|
| Storage per user | 2 GiB (`storage_free_bytes`) |
| Kept permanently | Geometry, recipes, setup, deck, log, viewer result files, reports (as built, ARCHITECTURE section 4) |
| Raw solver output (`.frd`, `.dat`) | Removed after 14 days unless the run is pinned (`raw_output_retention_days`); regenerated by rerunning |
| Over the limit | New uploads and runs are refused until the user frees space; nothing is deleted without the user |
| Examples and verification cases | Belong to the system space; not counted against anyone |
| Notice | The user is told in the app before raw output is removed |

The prototype's daily storage charge (ADR-086) is switched off; its measurement of bytes per user stays.

### 15.7 Ledger

The append-only ledger stays as the single record of use, and it stays one of the physics-critical-grade modules listed in `CLAUDE.md`, because fairness on any server with a quota depends on it. Changes:

1. The unit becomes integer seconds of solver time (the prototype stores micro-credits at one credit per hour; the conversion and its migration are recorded as an ADR before the change).
2. Entry kinds: use (mesh, solve), return (an admin reclassified a failure), grant (extra time given by an admin or by a quota rule). The sign-up grant of play money and the storage charge kinds are retired.
3. Idempotency stays: one entry per job try, keyed by the job, so a retried or re-queued job can never count twice.
4. No balance is enforced here. The `SELF_HOSTED` switch (ADR-084) is retired: the workbench always behaves as it did with the switch on.
5. One exported function, `grantSeconds(db, userId, seconds, reason, actor)`, is the only way code outside the billing module adds an entry.

### 15.8 Promises about free use

Whatever a hosted service promises about its free allowance is its own to publish and to keep. The workbench's part is that those promises can be checked: usage is recorded per job, by cause, and shown to the user who incurred it.

### 15.9 After Phase 1

Paid additions, if they ever come, are a hosted-service matter. The seam reserves an interface for a payment provider (17.14) that is not defined until then. The October specification's money design is not to be built from this repository's plan.

---

## 16. Admin dashboard

The prototype has a working dashboard (M13: Overview, Jobs and runs, Users, Events, Settings, Costs, Export, with an audit `events` table, queue pause, cancel and re-queue). It stays in this repository as the tool for whoever runs a server, with four changes.

### 16.1 Changes for launch

1. **A role, not an environment variable.** A `role` on the user record (user, admin) replaces the `ADMIN_EMAIL` check; `ADMIN_EMAIL` remains only to make the first admin.
2. **Everything is logged, with a reason where it affects a user.** Cancel, re-queue, reclassify, grant, allowlist changes, an account's deletion asked for or cancelled, and settings changes each write an audit event with who, when, what and the stated reason.
3. **Numbers only.** The dashboard shows sizes, counts, timings, logs, errors and usage. It has no control that opens a project's geometry, setup or results (18.2).
4. **Solver-time wording.** The Costs tab and every table follow the vocabulary rule; hosting costs entered by the admin stay as a private note for that server.

### 16.2 Tabs (as built)

| Tab | Content |
|---|---|
| Overview | Alerts (no host, host silent, disk low, repeated platform failures, out of memory, queue paused), running and waiting jobs per lane, active users today, the pause switch |
| Jobs and runs | Every job with user, state, lane, slot, host, tries, time, memory, log. Actions: cancel, re-queue, reclassify a failure with a reason |
| Users | Sign-in provider, first and last sign-in, solver time used, runs and failure rate, storage, where an account's deletion stands. Actions: allowlist, grant time, ask for an account's deletion in its user's place and cancel one an admin asked for (14.5, ADR-299) |
| Events | The audit and event log with kind, level, user and time filters |
| Settings | Every row of `settings` in its unit, each change an audited action |
| Costs | The month's fixed costs as entered by the admin, solver hours, runs |
| Export | Every table as CSV or Excel for a range of days, including the per-try job statistics the estimator is fitted from |

### 16.3 What the admin cannot do

No impersonation. No opening of private content. No editing of a user's projects. No changing a run's inputs or results (runs are frozen for everyone). No change to their own records without the same audit entry as for any user.

### 16.4 A larger console

A hosted service that runs a fleet, a waitlist and a library needs more than this dashboard. It builds its own console as a separate application against routes it mounts under `/api/admin/x/` (17.14). Those routes answer with data only; the workbench ships no screens for them.

---

## 17. Backend architecture

The October specification described a control plane on Cloudflare Workflows, Queues and Durable Objects with a fresh virtual machine per job. The prototype took a simpler route that has been proven live, and this specification keeps it: the API holds the queue in the database, and a compute manager on each host pulls work. `docs/ARCHITECTURE.md` is the detailed description of what exists; this section states the target for launch and the seam a hosted service builds on.

### 17.1 Components

| Component | Technology | Role | State |
|---|---|---|---|
| Web app | React SPA (Vite, TypeScript, three.js) served by the Worker | Start page, workbench, share view, usage, admin dashboard | Built; workspaces, ribbons, start page and visitor mode are new |
| API | One Cloudflare Worker (Hono) | Sign-in, projects, preparations, estimates, the job queue, usage, the per-minute tick (lost jobs, silent hosts), the daily sweep, the extension seam | Built; seam, preparations, examples and lanes by estimate are new |
| Database | Cloudflare D1 (SQLite) | Records and pointers only | Built; rules in 17.7 |
| Files | Cloudflare R2 with presigned URLs | STEP, preparations, meshes, decks, logs, results, reports, the worker image archive | Built |
| Hosts | Servers running the compute manager as a system service | Pull jobs, run each in its own hardened container, report statistics | Built for one host with two lanes; slot classes are new |
| Worker image | `clearfea-worker`: Ubuntu, Gmsh (GPL2+ with linking exception ([gmsh.info](https://gmsh.info/))), the mesh0 engine with its geometry kernel and repair engine, ccx built with PaStiX and SPOOLES, the Python worker with stage entry points | The same image on every host, in CI and for anyone running their own server | Built; the engine is new |
| Sign-in | Better Auth with Google; GitHub added | – | Google built |
| Extension seam | `apps/api/src/extensions.ts`, `buildWorker(ext)` | Where a hosted service adds its rules | New (17.14) |

### 17.2 Why no scheduler machine, Kubernetes or per-job virtual machines

The control plane is stateless: every queue decision reads and writes the database, the per-minute tick already catches silent hosts and lost jobs, and files move directly between the browser, R2 and the host through presigned URLs. A separate scheduler machine would be one more thing to patch and secure with no benefit at this scale. Because hosts pull work and hold no data, where they run is not the workbench's concern: an always-on server, or a machine some other system starts when work is waiting, look the same to the API. The parked AWS launcher (ADR-106) stays in the repository as a reference for the second kind.

### 17.3 Job state machine

As built: `queued → claimed → running → succeeded | failed | cancelled`, with a `stage` while running, a failure category and reason on failure, and one `job_stats` row per try. A host's manager claims a job atomically, heartbeats while it runs, and completes it; a job whose heartbeat goes silent past the timeout fails as a platform fault and is queued again, at most twice (ADR-108, ADR-122). Solver failures are never retried automatically, because they are deterministic. Cancel is a mark on the job that the next heartbeat answers. A refused job is never created (10.7).

### 17.4 Worker pipeline

As built and described in ARCHITECTURE section 7, with the engine of 4.9 behind the first three stages:

| Job | Does | Slot | Counts as solver time |
|---|---|---|---|
| `import` | Reads the STEP file, confirms the unit, makes the first preparation: topology, fingerprints, check report, sweep class per body, display mesh, candidate bonds | Light | No |
| `prepare` | Applies a prep recipe to a geometry and writes the new preparation (3.8); also serves a step's preview | Light | No |
| `mesh` | Verifies the preparation, meshes it with the simulation's mesh settings, runs the quality gate and repair, writes `mesh.bin` version 3, the quality summary and the mesh display file | Light | Yes |
| `solve` | Generates the deck from the frozen spec and mesh, runs `ccx`, extracts results to viewer files and the reaction table | Quick or Standard | Yes |
| `report` | Assembles DOCX and PDF | Light | No |

The deck is written only by the deck generator. Launch additions in the solve stage: hexahedra in the deck generator and result reader (4.10), the small extras of Sections 8 and 9, and stress linearisation in the results tools (11.4).

Code_Aster (20.3): MED export of the mesh → an official Code_Aster container via `as_run` with a per-run export file ([codeaster/container](https://github.com/codeaster/container)) → MED results → converter. It adds a second slot image, not a second scheduler.

### 17.5 Hosts and scheduling on one server

**Check-in.** A host's compute manager checks in every 30 s with its name, its slot table and its image tag (`hosts` table). While no host has checked in for 120 s, every route that queues a job answers "the solver is offline", and the dashboard says so (as built).

**Submitting.** A route that queues a job first runs the pre-run checks (10.5), sorts a solve into its lane from the estimate (10.4), applies the queue limits, and then asks the seam (17.14) whether the server has any further rule. A refused job is never created.

| Limit (starting values, as built) | Value | Setting |
|---|---|---|
| Waiting jobs per user and lane | 2 | `queue_waiting_per_user` |
| Running jobs per user and lane | 1 | `queue_running_per_user` |
| Waiting jobs in total | 20 | `queue_total_cap` |
| Solve jobs per user per day | 30 | `runs_per_user_per_day` |
| Requests per user per minute | 120 | rate-limit binding |

**Claiming.** A host's manager asks for work with its free slots by class. The open default picks, among waiting jobs that fit a free slot: quick jobs before standard jobs; within a lane the job of the user served longest ago, then the oldest; and never a job whose owner already has a job running in that lane (the fairness rules are as built, ADR-121; quick before standard is new). The claim itself is one atomic statement, so two hosts can never take the same job.

**While it runs.** Heartbeats carry stage, progress and log text; the answer tells the worker to cancel or stop. A job silent past the timeout fails as a platform fault and is queued again, at most twice (17.3).

**Switches.** `queue_paused` (as built: nothing is claimed, new jobs still queue).

**Runbooks** (kept in `docs/DEPLOYMENT.md`):

| Task | Steps |
|---|---|
| Add a host | Run the bootstrap script on it; give it the worker token; set its slot table; run the benchmark with all slots busy; let it check in |
| Remove or replace a host | Stop its manager after its jobs finish. No data moves, because no host holds data |
| Update the worker image | A deploy builds the image from `worker/` and `packages/spec/` when no archive of that source exists and stores it in R2; each host's updater loads the image the deployed API names, between jobs (as built, ADR-131). A host reports the tag it runs; a job records the tag it ran on |
| Host failure | Its jobs are queued again automatically; the Overview alerts; with no host left the site shows "solver offline" and everything else keeps working |

### 17.6 Storage and retention

Entities: space → project → geometry (immutable) → preparation (immutable) → simulation (mutable) → run (immutable snapshot: a copy of the spec plus references to every input) → files in R2. Files that are identical are stored once: geometry by content hash (a SHA-256 taken at upload and stored on the record), preparations by geometry hash plus recipe hash, meshes by preparation hash plus mesh-settings hash (as built for meshes, ADR-047). A copy of an example references the same files, so copying stores nothing twice. A file is removed only when no record references it.

Retention follows 15.6: lightweight items permanently; raw solver output 14 days unless pinned; the trash 30 days. Solver logs are kept as files in R2. Hosts move job files through presigned R2 URLs; browser uploads stream through the Worker into R2 (as built). The browser checks a STEP file before upload and refuses one that is not STEP, is unreadable, has no solids or is over 100 MB (as built, ADR-140).

### 17.7 Database rules

ClearFEA stays on Cloudflare D1 (17.11). D1 holds records and pointers only; with meshes, results and logs in R2 its 10 GB limit per database ([D1 limits](https://developers.cloudflare.com/d1/platform/limits/)) is far away. Rules that keep the future open:

1. **Portable SQL only.** No D1-specific features in queries; plain numbered migrations; additive, two-step changes (add, backfill, then switch) so that a deploy can be rolled back.
2. **One door.** All access goes through the data-access layer, which requires a user and applies the space policy (14.2). No raw queries in route handlers (already a hard rule).
3. **Space-owned records** from the launch migration onward (14.2).
4. **Integer units.** Time in integer seconds or milliseconds, sizes in bytes, timestamps in UTC.
5. **Versioned documents.** Every stored JSON document (simulation spec, view, report options) carries a schema version, and a stored run must always open (migrations for old versions, never silent reinterpretation).
6. **Backups.** D1 Time Travel (30 days) plus a nightly export to R2, and a restore drill performed before launch and after every schema-heavy release.
7. **Exit criteria, written down.** Move to Postgres when the database passes about 5 GB or measured write contention appears, using a tested export-and-import script. Until then, no second dialect is maintained.

### 17.8 Metering, the estimator and telemetry

**Metering.** As built: one `job_stats` row per try with queue wait, stage times, nodes, elements, unknowns, solver, peak memory, CPU, disk written, exit code, out-of-memory flag, host, lane and image; `host_stats` from each check-in. Additions: slot class, element counts per type (C3D10, C3D20R and so on), thread count, analysis type, and the estimate (time, memory) with the estimator version that produced it.

**Estimator.** Fitted per element order and solver from the job-step benchmark (ADR-049, ADR-081, ADR-132). Two known problems must be closed before launch, because estimates decide lanes and, on a server with a quota, whether a run is admitted: the live estimator has over-predicted by up to 8× (recorded in the prototype's parked ideas), and there is no fit yet for hexahedral meshes or for the engine's mesh jobs.

**Estimator telemetry from real runs.** Every run is a data point: its estimate beside its measured time and peak memory. The rows are in the dashboard's Export tab. Refitting is a deliberate release, not an automatic change: export, run the fit script, review the fit report, ship the new coefficients as estimator version N+1 in a pull request. `make test` already fails when `estimator.json` is not the fit of the committed data. The telemetry holds numbers only: sizes, timings, memory and identifiers. It contains no geometry, no file names and no results, which keeps it inside the numbers-only rule of 18.2. Users see their own run's estimate against actual on the run (15.3).

### 17.9 Isolation

As built (ADR-107, ADR-121): each job runs in its own container as a non-root user with every capability dropped, a read-only root file system, a scratch volume, a memory limit with swap off, a process limit and a wall-clock stop. Launch additions, reviewed as a whole before a server is opened to people its operator does not know (18.3):

1. No network inside a job container once its inputs are fetched; inputs and outputs move through the manager, or the container's network is cut after download **[choose by experiment]**.
2. STEP import runs in the Light slot with its own time and memory caps, because it parses untrusted files with large C++ libraries (the "STEP bomb" defence).
3. Result and log size caps per job, so one run cannot fill the scratch disk.
4. An extra isolation layer on the bare-metal host (gVisor's `runsc`, or Firecracker microVMs: about 125 ms start and at most 5 MiB overhead, KVM required ([Firecracker SPECIFICATION.md](https://raw.githubusercontent.com/firecracker-microvm/firecracker/main/SPECIFICATION.md))) is evaluated; adopted if the solver slowdown is acceptable **[measure]**.
5. The scratch area of a job is wiped when the job ends; a deliberately out-of-memory job must not disturb its neighbours (tested).
6. The engine's helper processes (4.9) run inside the job's container and count against its limits.

### 17.10 Observability and backups

Metrics kept in the database and shown in the dashboard: queue wait per lane, job duration by stage, failure counts by class, host load, estimator error, solver time used, storage. `GET /api/health` reports the database, the file store and the running commit. Backups as 17.7: D1 Time Travel plus a nightly export to R2, with a restore drill before a server is opened to users and after every schema-heavy release.

### 17.11 Self-hosting

Self-hosting means one organisation running the workbench for its own people: on its own Cloudflare account (Worker, D1, R2, and Access if it wants a gate in front), its own domain, and one or more solver hosts of its own running the compute manager, following `docs/DEPLOYMENT.md`. It is free, complete for that purpose, and supported by the community. It includes every analysis, the whole preparation and meshing engine, examples and verification cases, reports, usage metering, the allowlist and the admin dashboard.

It does not include what only a public service for strangers needs: open sign-up and waitlists, quotas, scheduling across a fleet, machines started on demand, a public website and library. Those are the hosted service's private layer. A self-hoster who wants such rules can write them against the same seam (17.14), which is public for exactly that reason.

The documentation states the consequence honestly: self-hosted data lives in the self-hoster's own Cloudflare account and servers, which is "your own accounts", not "inside your own building". The one-command local mode (`make dev`) remains for development and evaluation on a single machine and must not be exposed to a network. A fully offline, in-house installation is a possible later, community-led effort and is not promised.

Licensing: ccx is GPL-2.0-only and Code_Aster GPLv3; both stay separate executables invoked by subprocess (mere aggregation), and images that ship them must ship their corresponding source. PaStiX plus SPOOLES is the default solver build; MKL PARDISO is opt-in for self-hosters because of its redistribution terms. Gmsh is GPL-2.0-or-later; the engine that calls it lives in this AGPL repository, and the worker image ships both. OpenCASCADE is LGPL-2.1 with its bindings under Apache-2.0; MMG is LGPL with MIT bindings. The open licensing review of Section 21 still stands and now includes the engine's dependencies.

### 17.12 Environments and releases

| Environment | Runs from | Data |
|---|---|---|
| Local | `make dev` on the working tree | Local emulation |
| Checks | `make test`, `make verify`, `make e2e`, the corpus tier (19.5) | Fresh, thrown away |
| Your own deployment | The "deploy your own" workflow, started by hand in a copy of this repository, with the domain, Worker name and secrets that copy provides | Yours |

This repository deploys nothing by itself and holds no deployment secrets. `apps/api/scripts/productionConfig.mjs` takes the domain and Worker name as inputs; nothing in the repository names a live site. Release tags (`v*`) mark states of the workbench that passed the full verification and browser tiers; a hosted service or a self-hoster pins a tag. `GET /api/health` and the app footer show the commit that is running, so anyone can check that what runs is what is published.

### 17.13 API, SDK and MCP (Phase 1, platform block)

The web app already uses an internal REST API. The public API is a documented, versioned subset with per-user keys (14.7), stable error codes, an idempotency key on run creation, and the same lanes, limits and server rules as the web app; a script gets no more compute than a person. A Python SDK generated from the API description and an MCP server (list projects, upload geometry, estimate, submit, follow, read a results summary) follow it; the community CalculiX MCP's tool list is the demand signal ([CalculiX MCP listing](https://mcpservers.org/servers/github-com-cai-aa-cae-agent-hub-tree-main-mcp-calculix)).

### 17.14 The extension seam

One file, `apps/api/src/extensions.ts`, defines the interfaces through which a server adds rules of its own, and the open defaults this repository runs with. The API package exports `buildWorker(ext)`, which returns the Worker's `fetch` and `scheduled` handlers; `apps/api/src/index.ts` ends with `export default buildWorker(openDefaults)`. Nothing else in this repository knows that any other implementation exists.

| # | Interface | Asked | Open default |
|---|---|---|---|
| 1 | `AbusePolicy` | When an account is about to be created (`checkSignUp`); before a job is queued (`checkJob`, with the geometry's SHA-256) | Sign-up: the admin and allowlisted addresses only. Jobs: allow |
| 2 | `Entitlements` | When a session starts and on every request that edits or runs (`standing`: active, waiting, suspended, banned); before a metered job is queued (`checkRun`, with the estimate); when the title bar asks (`usage`) | Active; allow; no quota |
| 3 | `Scheduler` | When a job is submitted, after this repository's own limits (`admit`); when a host asks for work (`pick`, which names the job; the atomic claim stays here); when a host presents its token (`hostMayClaim`); for the load view (`load`) | The rules of 17.5; any host holding the worker token; load from the queue counts |
| 4 | `ComputeProvisioner` | After a job is queued and on the per-minute tick (`ensure`, with the waiting demand per lane) | Nothing: hosts are always on |
| 5 | `UsageHooks` | After the fact: an account was created, a job finished, a ledger entry was written | No-op |
| 6 | `ExtraRoutes` | Once at start (`mount`), and on the scheduled ticks | No routes, no tasks |
| 7 | `Capabilities` | `GET /api/capabilities` | Everything optional is off (17.15) |
| 8 | `PaymentProvider` | Reserved. Not defined until payments are taken up | – |

The shapes, as they are to be written:

```ts
// apps/api/src/extensions.ts (AGPL-3.0-or-later)

/** Who is asking: read from the request, never trusted for anything that counts. */
export interface RequestMeta {
  ip: string | null;
  country: string | null;
  userAgent: string | null;
  challengeToken?: string;
}

export type Verdict =
  | { allow: true; flag?: string }                                   // flag: recorded as an event, not shown
  | { allow: false; status: 403 | 429 | 503; error: string; retryAt?: string }; // error: plain words for the user

export interface AbusePolicy {
  checkSignUp(env: Env, user: { email: string; emailVerified: boolean; provider: string }, meta: RequestMeta): Promise<Verdict>;
  checkJob(env: Env, job: { userId: string; type: JobType; geometrySha256?: string }, meta: RequestMeta): Promise<Verdict>;
}

export type Standing = "active" | "waiting" | "suspended" | "banned";

export interface Entitlements {
  standing(env: Env, userId: string): Promise<{ standing: Standing; message?: string }>;
  checkRun(env: Env, job: { userId: string; type: JobType; estimateSeconds: number }): Promise<Verdict>;
  /** null: this server has no quota, show "used" only. */
  usage(env: Env, userId: string): Promise<{ allowanceSeconds: number; usedSeconds: number; nextReturnAt: string | null } | null>;
}

export interface Scheduler {
  admit(env: Env, job: { userId: string; type: JobType; lane: Lane; estimateSeconds: number; memoryBytes: number }): Promise<Verdict & { waitSeconds?: number }>;
  pick(env: Env, host: { name: string; freeSlots: Record<SlotClass, number> }, waiting: WaitingJob[]): Promise<string | null>;
  hostMayClaim(env: Env, host: { name: string; token: string }): Promise<boolean>;
  load(env: Env): Promise<{ state: "idle" | "busy" | "full" | "offline"; waitSeconds: Partial<Record<Lane, number>> }>;
}

export interface ComputeProvisioner {
  ensure(env: Env, demand: Array<{ lane: Lane; waiting: number; oldestWaitSeconds: number; memoryBytes: number }>, at: Date): Promise<void>;
}

export interface UsageHooks {
  onUserCreated(env: Env, userId: string): Promise<void>;
  onJobFinished(env: Env, job: { id: string; ownerId: string; type: JobType; status: string; seconds: number; host: string | null }): Promise<void>;
  onLedgerEntry(env: Env, entry: { ownerId: string; seconds: number; kind: string }): Promise<void>;
}

export interface ExtraRoutes {
  mount(app: Hono<{ Bindings: Env }>): void;   // only under /api/x/*, /api/admin/x/* and /webhooks/*
  scheduled: Array<{ cron: string; run(env: Env, at: Date): Promise<void> }>;
}

export interface Extensions {
  abuse: AbusePolicy;
  entitlements: Entitlements;
  scheduler: Scheduler;
  provisioner: ComputeProvisioner;
  hooks: UsageHooks;
  routes: ExtraRoutes;
  capabilities(env: Env): Capabilities;      // 17.15
}
```

Where each is called:

| Call | Place in the code today |
|---|---|
| `abuse.checkSignUp` | The sign-in module's `user.create.before` hook (`apps/api/src/session/google.ts`), which today calls `isAllowed`; the allowlist check becomes the open default's answer |
| `entitlements.standing` | The `session.create.before` hook (a banned account gets no session) and `requireUser` for every route that edits or queues; reading stays allowed for waiting and suspended accounts |
| `abuse.checkJob`, `entitlements.checkRun`, `scheduler.admit` | `queueRefusal` in `apps/api/src/jobs/limits.ts`, in that order, after this repository's own limits; it already fronts every route that queues a job |
| `scheduler.pick`, `scheduler.hostMayClaim` | `POST /internal/jobs/claim` and `POST /internal/hosts/check-in` (`apps/api/src/internal.ts`) |
| `scheduler.load` | New `GET /api/load`, no sign-in, cached for a few seconds |
| `provisioner.ensure` | Where `ensureMachines` is called today: after a request that queued a job (in `waitUntil`) and in the per-minute branch of `scheduled()` |
| `hooks.*` | `user.create.after`; `recordOutcome` in `apps/api/src/jobs/outcome.ts` after the completion batch; `grantSeconds` and the usage entry |
| `routes.mount`, `routes.scheduled` | `buildWorker`, after the public routes and after the existing sweeps |
| `capabilities` | New `GET /api/capabilities` |

Rules that keep the seam safe to depend on, and small:

1. **Solver time is computed only here.** An extension may call `grantSeconds()` and read the ledger. It never writes ledger rows itself.
2. **Hooks cannot block.** They run after the fact in `waitUntil`; a throw inside one is logged and never stops a job from completing or being recorded.
3. **A refusal speaks for itself.** A `Verdict` with `allow: false` is returned to the user with its own words and status, the same way `queueRefusal` answers today.
4. **Extra routes return data, not screens**, and only under the three prefixes named above.
5. **An extension's tables are its own.** Its migrations are numbered 9000 and up, create tables with the prefix `ee_`, and never alter a table of this repository.
6. **One direction.** This repository never imports an extension. The fast tier fails on any import of a private package name or of a path containing `commercial`.
7. **A new interface, or a new method on one, lands here first**, with an ADR, an open default and a test.
8. **Tested without any private code.** The suite runs against `openDefaults`, against a recording fake that sees every call, and against a denying fake: a denied sign-up, a denied job on each of the job routes, a waiting account that can read but not run, and a throwing hook that leaves the job recorded.

### 17.15 Capabilities

`GET /api/capabilities` tells the web app what this server offers, so that there is one build of the workbench and no private screens inside it. Read once at start; needs no sign-in.

| Field | Open default | What the workbench does with it |
|---|---|---|
| `signIn.providers` | The providers configured: `google`, `github`, or `local` in development | Shows those buttons |
| `signIn.challenge` | None | Loads a bot-check widget on the sign-in screen and sends its token |
| `access` | `allowlist` | Wording of the visitor prompt and the sign-in screen: "sign in", "request access" for `waitlist`, or plain sign-up for `open` |
| `quota` | None | The title-bar meter shows time left and when more returns, from `/api/usage`; without it, time used today |
| `load` | Off | Shows the load indicator beside Run, from `/api/load` |
| `visitorExamples` | On | Serves examples and verification cases to visitors (13.4) |
| `publish` | Off | Shows the Publish command on a run (14.4) |
| `feedback` | The repository's issue page | Where the Feedback command sends its note |
| `links` | None | Footer links a server wants shown: home, status, terms, privacy |
| `commits` | This repository's commit | The footer's "running" line; a server may add its own second commit |

These are the only places where the workbench's screens change with the server: the sign-in screen, the visitor prompt, the banner for a waiting or suspended account, the title-bar meter, the load indicator, the run dialog's refusal text, the Publish command, the feedback target and the footer. Anything larger is a separate application.

---

## 18. Security, privacy and the open repository

### 18.1 Posture

TLS everywhere; encryption at rest by the storage provider; no passwords stored (sign-in is delegated to Google and GitHub); owner-scoped data access with isolation tests on every route and file key (as built, M8.8); presigned, expiring file URLs; hashed share tokens; hardened per-job containers (17.9); SSH by key only and a firewall on every host; request and queue limits; a `security@` address with private vulnerability reporting. No payment data exists anywhere in the system. No certification is claimed.

Tests that must stay green: user A cannot read or change user B's records or files (every route, every key); presigned URLs expire; a job container cannot reach another job's files; a deliberately out-of-memory job does not affect its neighbours; a visitor can read examples and nothing else; an account whose standing is waiting or suspended can read its own data and cannot queue work; a refused job counts no solver time.

### 18.2 Access to private content by whoever runs the server

1. The admin dashboard shows numbers and logs only (16.1). It has no control that opens private geometry, setup or results.
2. A user who wants help sends a **share link** to the run in question (built, M8.7): read-only, revocable, covering that run alone.
3. A time-limited grant that lets an admin open one whole project read-only ("Share with support") is Phase 1.
4. **The honest limit, to be stated on any server's privacy page:** this is a product control and a policy, not encryption. Whoever holds the infrastructure keys could read files directly. Users whose data must not be readable by any third party should run their own server (17.11), and the documentation says so.

### 18.3 Job sandbox review

Other people's STEP files pass through OpenCASCADE and Gmsh, which are large C++ code bases, through the engine's helper processes and its repair library, and through `ccx`. Before a server is opened to people its operator does not know, one review covers the container settings of 17.9 as a whole: capabilities, user, file system, network, limits, the image's contents and update path, what a job container can reach on the host, and the import job's caps. Its result is a short document in `docs/SECURITY.md` and any fixes it requires. The engine's child processes run inside the job's container and inherit its limits; the review confirms that. Bring-your-own-deck jobs stay out of scope until a keyword allow-list exists (10.5 row 13).

### 18.4 Abuse controls

What this repository provides: sign-in only through Google or GitHub and only for allowlisted addresses by default; 120 requests per user per minute; the queue limits of 17.5; the browser pre-check and size cap on uploads; the sandboxed import with time and memory caps; a SHA-256 of every uploaded geometry on its record, passed to the seam with every job. What a public service must add through the seam (17.14): bot checks, sign-up limits, signals across accounts, suspension and bans. Their rules and thresholds are deliberately not in a public repository.

### 18.5 Repository and contribution security

The repository is public and accepts outside contributions. A pull request changes nothing until the maintainer merges it, and nothing deploys from this repository (17.12). The remaining risks and their controls:

| Risk | Control |
|---|---|
| A pull request's code runs in CI and reads deploy secrets | Workflows for pull requests from forks run without secrets and only after the maintainer approves the run; the `pull_request_target` trigger is never used to build or run fork code |
| Fork code runs on a machine the project owns | Pull-request checks run only on GitHub-hosted runners. No self-hosted runner is attached to this repository |
| Something reaches a live site without the maintainer | This repository holds no deployment secrets; a live site deploys from its own pinned tag of this repository. `main` and `v*` tags are protected |
| A harmful change hides in a large pull request | Small pull requests only; sensitive paths are maintainer-only by policy and labelled automatically |
| A poisoned dependency or action | Lockfiles; actions pinned to full commit hashes; dependency alerts and security updates; secret scanning with push protection; code scanning |
| A vulnerability is posted publicly | `SECURITY.md` and private vulnerability reporting |

**Settings checklist** (labels as GitHub names them at the time of writing; match by meaning if they have changed):

1. *Account:* two-factor sign-in with a passkey or hardware key on GitHub and on Cloudflare. No collaborator has write access.
2. *Actions → General:* require approval for all external contributors' workflow runs; default workflow token read-only; "allow Actions to create and approve pull requests" off; allowed actions limited to GitHub's own plus a named list; actions pinned to a commit hash.
3. *Rules → Rulesets:* on `main`, require a pull request, the required status checks (fast tier, CLA), resolved conversations, and block force pushes and deletion; on tags matching `v*`, restrict creation, update and deletion to the maintainer.
4. *Secrets:* none for deployment. The Cloudflare and solver-host secrets that the closed beta kept here are deleted once the live site deploys from elsewhere.
5. *Code security:* dependency alerts and security updates, secret scanning with push protection, code scanning with the default setup, private vulnerability reporting.
6. *Files:* `SECURITY.md`; `CODEOWNERS` naming the maintainer for everything and listing the sensitive paths explicitly; a pull-request template carrying the contribution rules; a labeler for sensitive paths; an explicit minimal `permissions:` block in every workflow.

**Contribution policy** (in `CONTRIBUTING.md`):

| Kind of change | Policy |
|---|---|
| Documentation, tutorials, translations, verification cases, library materials with a stated source | Open from day one; pull requests welcome |
| Features and fixes in application code | Open an issue first; a pull request after the approach is agreed |
| Sensitive paths: `.github/`, `infra/`, sign-in, the data-access layer, the usage ledger, the extension seam (`apps/api/src/extensions.ts` and its call sites), the compute manager, dependency manifests and lockfiles | Maintainer only. An outside pull request touching them is closed with thanks and turned into an issue |
| Physics-critical modules (deck generator, load translation, result extraction, units, the engine adapter) | Outside pull requests accepted only with a verification case and its result table; read line by line by the maintainer |

Every outside contributor signs the contributor licence agreement once, through a bot on their first pull request (22.2); no outside pull request is merged before that bot is in place. Outside code is read by the maintainer before merge; an agent review is a second pass, never the only one.

**Licence.** The workbench is AGPL v3. Reusable libraries (the deck generator, the result reader, stress linearisation, mesh tools) may later be split into their own packages under MIT or Apache-2.0 so that permissively licensed projects can use them; each split is a recorded decision, and the contributor agreement keeps it possible. Code that links Gmsh, which is GPL, cannot be split out this way.

### 18.6 Pages that ship with the workbench

| Page | Where it lives | Content |
|---|---|---|
| User guide | `docs/USER_GUIDE.md`, linked from Help | The main flow, with the tutorial model |
| Known limitations | `docs/LIMITATIONS.md`, linked from Help | The advisory list of 19.4 |
| Verification | The start page's Verification tab (19.6) and `docs/VERIFICATION_RESULTS.md` | The published results of Section 19 |
| Keyboard map | In the app, from the command registry | 13.10 |
| Licences | In the app's About box | This repository's licence and those of CalculiX, Gmsh, OpenCASCADE, MMG and the other bundled software, with where to get their source |

Terms, privacy, acceptable-use and status pages belong to whoever runs a server; a server names its own through the `links` capability (17.15). Every report keeps the "analysis tool, no compliance verdict" statement whatever the server.

### 18.7 Data location and export control

A server's data lives where its operator's Cloudflare account and solver hosts are. This repository offers no data-residency machinery. Export-controlled work should run only on a server whose operator is entitled to hold it; running your own is the answer the documentation gives.

### 18.8 Later milestones

| Milestone | When |
|---|---|
| Third-party penetration test of the workbench and sandbox | Before or soon after Phase 1 |
| Accessibility conformance report (WCAG 2.1 AA) | When the first university or public body asks |
| "Share with support" project grant | Phase 1, with teams |

---

## 19. Verification and QA

### 19.1 Suite tiers (from the roadmap report, run through the full STEP → mesh → solve → post → report path)

| Tier | Cases | Tolerance | Gate |
|---|---|---|---|
| A: closed-form, pass/fail | Patch test, solid cantilever (also showing C3D4 locking), Lamé thick cylinder, thick sphere, rotating disk, plate with hole, shaft torsion via remote moment, cantilever modes, free-free block (6 rigid modes), thermal slab, hollow cylinder with convection, sphere with heat generation, radiation to ambient, constrained bar ΔT, bimetallic strip, thermoelastic cylinder; Phase 1 adds Hertz contact, bonded shaft, bolt preload (σ·A = F), Euler column buckling, plastic bar | ≤0.5% displacement and frequency; ≤2% stress on the finest mesh; rigid-mode count exact | Must pass for any release |
| B: NAFEMS with convergence tables | LE1, LE10, LE11, FV52, T1/T4 | LE10 ≤2%; LE11 ±3%; FV52 ≤1% above mode 4 | Published, must not regress |
| C: pressure-vessel comparisons (documented, not pass/fail) | PTB-3 E5.2.1 head–shell–nozzle sector with SCLs; nozzle on cylinder vs WRC 537; the two founder acceptance cases | PTB-3 within ~5%; deviations explained | Published |
| D: regression | CalculiX's own test decks via `compare` on every pinned build; deck-snapshot tests per PR; estimator drift | Bit-level or 1e-10 relative | CI gate |
| E (new): platform-path unit tests | One closed-form unit test for every load and BC type (sign, units, face decomposition, hydrostatic and bearing integrals, consistent nodal forces on tet10 and hex20), reaction balance, SCL on Lamé (membrane = exact hoop, bending ≈ 0 far field), report rendering | Exact to numerical precision | CI gate |

### 19.2 Nightly runner and published dossier

A scheduled job submits the cached cases across tiers (on idle host capacity, never while user jobs are waiting), compares scalars with stored references, records wall/RSS for the estimator, and publishes a static JSON + HTML dossier page per case (ID, source reference, shipped STEP, reference value and derivation, ≥3-mesh refinement table with DOF/result/% error, solver/mesher/git versions, link to the deck) in Code_Aster V-doc style (the roadmap report's format). Each report links the dossier page for its pinned versions.

### 19.3 Release gating

A solver or mesher version is promoted only when Tier A passes, Tier B is within tolerance, Tier D is bit-identical or explained, and the estimator error on the suite is within ±20% (**[inferred]** target). Solver versions are pinned per run; a promotion never changes existing runs.

### 19.4 Known-issues advisory page ("Class 3" conditions)

Public page listing conditions under which results can be silently wrong and the guard ClearFEA applies: averaged nodal versus integration-point stress (ratio warning); buckling shift behaviour (unit load, ≥5 modes, near-shift warning); SPOOLES non-determinism above 2 threads (never used); PaStiX modal below 2.19 (version pinned); participation factors unverified (hidden); midside nodes off curved geometry (Jacobian check, auto-straightening); CalculiX shell expansion limitations (shells routed to Code_Aster); remote moments through distributing coupling (version-verify flag); no-separation contact law (not shipped until validated).

### 19.5 Verification gates for the launch features

The prototype's suite stands at 30 cases and 358 checks through the full platform path, two acceptance cases, ten limit models and twelve browser tests (PROGRESS, 2026-10-27). The launch adds:

| Area | Cases and checks | Tolerance |
|---|---|---|
| Hex, structural | Thick cylinder under internal pressure on swept C3D20R meshes, one-to-one and revolved (Lamé); swept cantilever in bending with its first natural frequencies; stepped shaft in torsion on a stacked sweep; patch test on hexahedra | As Tier A: ≤0.5% displacement and frequency, ≤2% stress on the finest mesh |
| Hex, thermal | Thermal slab and hollow cylinder with convection on swept meshes | As Tier A |
| Hex bonded to tet | A bar in uniform tension and a cylinder under pressure, half swept hex and half tet10, joined by a bond | Stress continuity across the joint within 2% away from the interface; reaction balance within 0.1% |
| Blocks | An L-bracket meshed through block decomposition: every element face is used twice or lies on a CAD face; results against the same model in tet10 | Conformity exact; results within the tet10 model's own convergence band |
| Face-based loads on hex | One closed-form unit test per load and thermal condition on a hex face (sign, units, face numbering, consistent nodal forces) | Exact to numerical precision (Tier E) |
| Engine corpus tier | The engine's part corpus and pilot models through the adapter: import, preparation, mesh, verdict, and for the pilot the share of models that reach a deck from ClearFEA's deck generator which CalculiX solves | No regression against the baseline recorded at fold-in; the engine's own unit tests green |
| Preparations | The same recipe on the same geometry gives the same preparation; split, defeature and merge-faces cases re-map loads and selections as their mapping reports say; every hand-over verifies its tags | Exact |
| Repair | The never-worse rule on the benchmark parts; with repair off the mesh is the one of the step before | Exact |
| Small extras | Cylindrical support on a pressurised ring; bearing load whose integral equals the force with no axial part; line load summing to its force; pressure by formula reproducing the hydrostatic case V-05; a load-case combination equal to the direct run of the combined loads | Tier A or exact, as the case allows |
| Stress linearisation | SCL through a Lamé cylinder wall: membrane equals the exact average hoop stress, bending and peak match the closed-form distribution; both linearisation modes; odd-point rule enforced; on tet10 and on hex | ≤1% on membrane and membrane-plus-bending |
| Path and XY plots | Values along a path equal probes at the same points | Exact |
| Acceptance | The nozzle-on-shell acceptance case rerun with a swept shell and SCLs at the junction, inside the standard lane on the staging host | Documented comparison with the tet10 result and the hand checks |
| Usage ledger | Seconds by cause, nothing counted on platform faults and refusals, idempotency under retry and re-queue, `grantSeconds` | Exact |
| Extension seam | The three suites of 17.14 rule 8 | Exact |
| Isolation | The tests of 18.1, extended to spaces, preparations, examples and visitor mode | Exact |
| Browser | End-to-end: a visitor opens an example read-only and is prompted on Run; sign in, copy, first result; split and defeature, hex mesh, run; workspace switching and command search; a verification case copied, run and compared; the admin actions of 16.2 | Pass |

The nightly run uses idle host capacity and never starts while user jobs are waiting.

### 19.6 Verification examples: open, copy, run, compare (Phase 0, M)

The verification suite is not only a test for the maintainer. It is shown to users as models they can open and check, in the way SimScale publishes validation cases with linked projects.

| Item | Specification |
|---|---|
| Where | The Verification tab of the start page (13.4). Every case of `verification/cases/` and both acceptance cases |
| A case's page | What is being checked, in the project's own words; the reference value and where it comes from (a closed-form solution with its formula, or a published benchmark, cited); ClearFEA's result; the difference in percent; the mesh refinement table (nodes, elements, result, difference) |
| Open | Anyone can open a case in the workbench read-only (visitor mode, 13.4): geometry, setup, mesh, stored results |
| Copy and run | A signed-in user copies the case into their projects with the stored run included, and can run it themselves. Each case opens on a mesh that fits the quick lane, so checking costs seconds of solver time; the finer meshes are in the refinement table |
| Compare | After the user's own run, a comparison panel shows the reference, their value and the difference, as numbers. No verdict words (1.6) |
| Kept current | The nightly run refreshes stored results; each page shows the solver, mesher and workbench versions and the date it last ran |
| Sources | Cases based on published benchmarks state the problem in the project's own words and cite the source; they do not reproduce a benchmark document's text, figures or copyrighted tables |
| Cut line | Copy-and-run with the comparison panel may slip (cut 5); the read-only pages may not |

---

## 20. Where the build stands, the launch scope and the road to Phase 1

### 20.1 Where the build stands

The prototype is a working, deployed platform. Seventeen milestones (M0 to M17) closed between 2026-10-13 and 2026-10-27; `main` has stood at `2df76a7` since 2026-10-31. The summary below is taken from `docs/PROGRESS.md` and must be confirmed against the code by the status-map session (`docs/SPEC-STATUS.md`).

| Area | Built | Missing for launch |
|---|---|---|
| Analyses | Linear static, steady thermal, thermal stress, modal (up to 100 modes); C3D10 default | Nothing |
| Loads and supports | Fixed, displacement, frictionless/symmetry, elastic support; pressure, force, gravity, centrifugal, remote force and moment, hydrostatic, uniform temperature; five thermal conditions; Cartesian coordinate systems; supports on edges | Hex face mappings (4.10); cylindrical support, bearing load, line load, pressure by formula, load-case combinations |
| Assemblies | Auto-detected bonds with a review list (written as equations) | Bonds between hex and tet bodies; shared-face meshing per group |
| Geometry | STEP import with unit confirmation; browser preview and pre-upload checks | Preparations and recipes; check panel and healing options; split, imprint, defeature, virtual topology |
| Meshing | Gmsh tet with global and local sizes, named reusable meshes, quality summary | The engine and its adapter; volume mesh version 3; the full sizing set; hexahedra; quality report; repair |
| Results | Contours, principal stresses, cylindrical components, reactions with balance check, probes, cut planes, iso-surface, threshold, saved views, animation, screenshot and video, CSV/VTK, safety factor | Stress linearisation; mixed element types; path and XY plots |
| Report | DOCX and PDF with title block, logo, figures, standing statements, selectable sections | Preparation and repair notes in the mesh section; verification record (first releases after launch) |
| Interface | Tree, one ribbon with five tabs, results ribbon, floating panels, projects home | Command registry; four workspaces and their ribbons; command search; start page with Examples and Verification; visitor mode |
| Accounts | Google sign-in with an allowlist; profile; JSON export; session list; projects home with folders and trash | GitHub; spaces; admin role; export with files; deletion |
| Usage | Per-second metering, append-only ledger in micro-credits, estimator, stop limit, failure classes, storage accounting | Seconds; Usage page and wording; no balance refusal |
| Compute | One host with a compute manager, two lanes, hardened per-job containers, fairness, re-queue, check-in, statistics, queue limits; a parked AWS launcher | Slot classes; lanes by estimate; estimator rows for hex and for the engine's mesh jobs |
| Extension seam | Nothing | All of 17.14 and 17.15 |
| Admin | Dashboard: Overview, Jobs, Users, Events, Settings, Costs, Export; alerts; audit events | Role on the user record; reasons; wording |
| Deployment | Worker, D1, R2; a workflow that deploys release tags to the closed-beta site | "Deploy your own" by hand; no live site named in the repository |
| Verification | 30 cases (358 checks), 2 acceptance cases, 10 limit models, 12 browser tests | The gates of 19.5; the corpus tier; nightly run; verification examples |

### 20.2 The launch gate, workbench half

The workbench is ready for a public launch when every step below is green. The gate decides, not a date. Steps 2 to 4 are the bulk of the work and can overlap; `docs/PLAN.md` turns each step into milestones with numbered tasks.

| Step | Contents | Exit test |
|---|---|---|
| **1. Seam and housekeeping** | Contributor licence agreement; the documents realigned to this specification; `extensions.ts`, `buildWorker`, every call site, `/api/capabilities`, `/api/load`; usage in seconds, the Usage page and the vocabulary rule; SHA-256 on geometry upload; the production configuration taking its domain and Worker name as inputs; the "deploy your own" workflow | `make test` green with the three seam suites of 17.14; ledger tests green; an automated check finds none of the forbidden words in user-facing strings; no workflow in this repository can reach a live deployment |
| **2. Workbench shell** | Command registry; the four workspaces with the ribbons of 13.3 (existing commands placed, planned items greyed); command search; start page; the launch examples; visitor mode; spaces migration; GitHub sign-in; admin role | Every existing browser test passes in the new shell; a visitor opens an example read-only and is prompted on Run; sign in and copy; isolation tests pass with spaces and the system space |
| **3. Prepare** | The engine folded in at its pinned commit; the adapter; preparations, recipes and the `prepare` job; volume mesh version 3; the Prepare ribbon; hexahedra in the deck generator, in bonds and in the result reader; quality report and repair; the estimate card | The hex, bond, preparation and repair cases of 19.5; the corpus tier at its baseline; deck snapshots for every face-based load on hex faces; the nozzle with a swept shell runs in the standard lane on the staging host |
| **4. Model, Solve, Results** | Stress linearisation; cylindrical support; bearing load, line load, pressure by formula; load-case combinations; path and XY plots; the Verification tab with copy-and-run and the comparison panel | The cases of 19.5 for each; a browser test copies, runs and compares a verification case |
| **5. Touchpoints** | The places of 17.15 where the screens follow the server's capabilities: sign-in screen, visitor prompt, standing banner, meter, load indicator, refusal text, Publish command, footer | Each state rendered in unit tests with its capability on and off; with everything off the screens are exactly the open default |
| **6. Lanes and estimator** | Slot classes in the compute manager; lanes by estimate; the estimator refitted, with rows for hex meshes and for the engine's mesh jobs; the over-prediction closed | Estimate within ±20% of measured on the benchmark set **[inferred target]**; one quick-lane and one standard-lane acceptance run finish inside their lanes on the staging host |
| **7. Hardening** | Sandbox review with the engine inside the job container (18.3); isolation suite; `make kill-check` with slots; export with files and account deletion; licences and limitations pages; a release tag | Every item ticked in `docs/PROGRESS.md` with its evidence; verification, corpus and browser tiers green on the tag |

The hosted service keeps a gate of its own for its own parts (its website, sign-up, quotas, compute and launch stages). The two share the step numbers so that plans line up, and the service launches on a tag of this repository that passed step 7.

**Cut line.** If time presses, these move to the first releases after launch without reopening the gate, in this order, and are left out of the ribbon and listed on the roadmap until they ship (ADR-348):

1. Block hex, then stacked and revolved sweeps. One-to-one swept hex and tetrahedra stay.
2. The defeaturing and virtual-topology commands. Healing, split, imprint and the geometry check stay.
3. Bearing load, line load, pressure by formula and load-case combinations. Cylindrical support stays.
4. Command search and XY plots. Path plots stay, because linearisation uses them.
5. Copy-and-run on the Verification tab. The read-only verification pages stay.

**Never cut:** the extension seam; the workspace shell and the Examples tab; stress linearisation; the sandbox review and the isolation tests. If those are not green, the launch waits.

**Interface polish.** Step 7's release tag also waits for the interface polish of ADR-348 (`docs/PLAN.md`, M25): the screens of sections 11 to 13 in the form that record sets. It is not a step of the gate and adds nothing to the launch scope.

### 20.3 The road to Phase 1

After launch, work proceeds in the order below. Each release also carries at least one community-requested item, whatever block it belongs to (20.5).

**First releases after launch.** Anything moved by the cut line; the verification record in the report (12.6); refinements to the geometry check panel and the quality report that the first users ask for.

| Order | Block | Contents |
|---|---|---|
| 1 | **N1: first nonlinear slice** | Contact (frictionless, frictional, adjust to touch) with the convergence monitor and the honest failure path (7.2, 7.3); elastic-plastic materials (6.2); large deflection with load steps (2.2.5); contact results and the convergence chart (11.8); a longer lane for these runs (10.4) |
| 2 | **T1: nozzle on a cylindrical shell** | The first template (below), with its supporting work: a recipe replayed on revised CAD, which is geometry replace (3.8 rule 7, 3.4); the convergence helper (4.7) |
| 3 | **N2: the rest of nonlinear** | Linear buckling with guards (2.2.6); bolt pretension (7.4) together with the engine's fastener manager (4.12); remote displacement, remote points and springs (7.5, 7.6) |
| 4 | **T2: the remaining templates** | Nozzle on a head (hemispherical, 2:1 ellipsoidal, torispherical); lifting lug on a shell with a pad; horizontal vessel on two saddles; the Triya CAD 3D handoff and round trip (3.7) |
| 5 | **A: Code_Aster** | Shells and beams through a second solver (2.2.7, 2.4); the MED pipeline; a shell verification suite; the engine's mid-surface extraction and shell meshing (4.12). The block opens by testing the engine's CalculiX shell decks against a solid reference, to confirm or revise the rule that shells go to Code_Aster |
| 6 | **P: platform** | Public API, Python SDK and MCP server (17.13); shared team spaces (14.6); Microsoft sign-in; a sandboxed bring-your-own-deck job with a keyword allow-list, which is also the route for the FieldCraft cross-check of 22.3 |

A template is a guided, parametric model of a common piece of static equipment that produces geometry, a known-good mesh, loads, pre-placed stress classification lines and a report with almost no setup. Every template has: a parametric form; geometry generated by the worker **[or by Triya CAD 3D's pressure-vessel add-on: decide at the start of T1]**; a mesh recipe that prefers swept hexahedra; a verification or comparison case in Tier C of Section 19 (WRC 537, PTB-3) with deviations explained; a tutorial; an example on the start page; and the "Pressure-vessel DBA" report template (12.3). Dimension tables are entered by the project from public sources; no copyrighted code tables (6.3). T1's nozzle carries an optional reinforcing pad, internal pressure with pressure thrust, nozzle loads as remote force and moment at the nozzle end, and SCLs at the junction on the shell and nozzle sides.

Code_Aster comes after the templates because a second solver doubles the physics-critical code: a second input generator, a second result reader and a second verification suite.

### 20.4 What "Phase 1" is made of

Phase 1 is declared by the maintainer when the tool feels ready for professional use. This list makes that judgement visible; it is published as the roadmap page with each line marked not started, in progress or shipped.

1. Launch scope stable for three months.
2. Contact, elastic-plastic materials, large deformation, buckling and bolt pretension, each with benchmark cases published.
3. The four templates, each with its verification case.
4. Shells and beams through Code_Aster with a published shell suite.
5. The report's verification record, the known-limitations page and the nightly verification results in place for every solver and mesher version in use.
6. Geometry replace, and the round trip with Triya CAD 3D.
7. A public API and MCP server; shared team spaces.
8. An estimator whose error stays inside its thresholds on real runs for three months.

### 20.5 Releases and the community rule

A release every two to four weeks after launch, by tag, with a changelog entry written for users. Every release contains at least one item that came from users (an issue, a discussion, or a request relayed by a server's operator) and says so in the changelog. Unfinished features ship behind flags or stay planned items on the roadmap; a milestone closes on a green verification, corpus and browser-test run on the release tag.

### 20.6 The October feature numbers

The October specification numbered 59 features. That table is retired with this version; `docs/SPEC-STATUS.md` maps the features of this document to the code, and keeps the October numbers in a column for anyone following older notes.

---

## 21. Open questions, risks and unverified items

### 21.1 Items that are not verified (resolve before implementing the affected feature)

| # | Item | Affects | Action |
|---|---|---|---|
| 1 | Current CalculiX 2.22/2.23 syntax for `*COUPLING`/`*KINEMATIC`/`*DISTRIBUTING`, `*GAP CONDUCTANCE`, `*CONTROLS,PARAMETERS=CONTACT`, line search, `PRESSURE-OVERCLOSURE=HARD`, `*TEMPERATURE,FILE=`, `*MASS`, `*CLOAD` parameters, mortar types | 7.5, 7.7, 9.1, 2.2.4 | Read the 2.22/2.23 PDF directly; write deck snapshot tests |
| 2 | Per-mode participation factor and effective mass `.dat` format and correctness (one forum report of ~3× error) | 11.7, modal | Closed-form check (cantilever) before unhiding the flag |
| 3 | `*BUCKLE` shift behaviour in 2.23 and first-mode skipping | 2.2.6 | Euler column and cylinder cases in Tier A |
| 4 | A "no separation" contact law in CalculiX | 7.2 | Validate TIED-with-low-stick-slope against a sliding-block case or drop the feature |
| 5 | Whether `*TIE` ties the temperature DOF | 7.7 | Two-block conduction test |
| 6 | How the engine behaves inside a job container: its helper processes and time budgets were measured on a 4-core, 15 GB machine, and a Light slot is 1 core and 4 GB | 4.9, 10.4, 17.9 | Run the corpus tier inside the slot limits before fixing the slot table; give mesh jobs a larger Light class if needed |
| 7 | How many of the engine's pilot models reach a deck that CalculiX solves when the deck comes from ClearFEA's generator instead of the engine's writer (the engine's own figure was 47 of 62 with default settings) | 4.9, 19.5 | Record the baseline at fold-in |
| 8 | Node/element ratios, memory and time per unknown for hexahedral meshes; mesh job times for the engine | 4.6, 10.3, 17.8 | Benchmark in gate step 6 |
| 9 | Licences of the engine's dependencies inside one AGPL image (OpenCASCADE LGPL-2.1 with Apache-2.0 bindings, MMG LGPL with MIT bindings, SciPy BSD); Intel MKL redistribution terms; exact Gmsh linking-exception text; GPLv2-only aggregation | 17.11 | Short review by an open-source licensing lawyer, together with the contributor agreement |
| 10 | SPS = max(3S, 2Sy) formula and the VIII-2 clauses for Manufacturer's Design Report documentation | 11.4, 12.5 | Verify in VIII-2 5.5.6 and Part 2 before quoting |
| 11 | SolidWorks report section list, Ansys hydrostatic/bearing semantics, Ansys result catalogue | 9.1, 11.1, 12.1 | Practitioner knowledge; verify against vendor help when accessible |
| 12 | Code_Aster command mapping (entire 2.4) and v17 shell-to-solid coupling status; pyramid support | 2.2.7, 5 | Read U-docs; run EDF's mixed cantilever test |
| 13 | Browser performance on 1–10M-element surfaces; drawing mixed hex and tet result meshes | 11.10 | Measure on the launch acceptance models |
| 14 | The default of two elements through the thickness for thin swept bodies | 4.10 | Check against the Lamé and nozzle cases |
| 15 | FieldCraft's interface beyond what its documentation and screenshots show; its live app could not be run when this document was written | 13 | Compare against the live app before the ribbon layout is frozen |
| 16 | As-built details quoted here from PROGRESS (bond equations, modal solver, built loads, the dashboard's tabs) | 5, 7.1, 10.1, 16, 20.1 | Status-map session (`docs/SPEC-STATUS.md`) |
| 17 | The estimator's reported over-prediction (up to 8× on the live host) and its cause | 17.8 | Reproduce and fix in gate step 6 |

### 21.2 Open questions for the maintainer

| # | Question | Needed by |
|---|---|---|
| 1 | Templates: is geometry generated by the worker (OpenCASCADE) or by Triya CAD 3D's pressure-vessel add-on? | Start of T1 |
| 2 | How long may a nonlinear run be, and what does the longer lane look like? The answer depends on the compute a server has | Start of N1 |
| 3 | Is linear hex (C3D8I) offered at launch for thermal runs, or does a linear thermal mesh stay tetrahedral? | Gate step 3 |
| 4 | How are preparations named in the tree: numbered, or by their last step? | Gate step 3 |
| 5 | The final list and artwork of the launch examples (13.4) | Gate step 2 |
| 6 | Does the Triya CAD 3D fork export STEP reliably yet? | Start of T2 |
| 7 | Are private project titles numbers-only "metadata" the dashboard may show, or content? | Gate step 2 |

### 21.3 Risks

| Risk | Mitigation in this specification |
|---|---|
| One maintainer with a full-time job | A gate instead of a date; a written cut line (20.2); a fixed order after launch; planned items listed on the roadmap instead of half-built; a staged contribution policy that protects review time (18.5) |
| Folding in the engine takes longer than hoped | It enters intact, behind one adapter, with its own tests as a tier; hex methods beyond one-to-one are first on the cut line |
| Silent wrong answers at the hand-over (units, hex face numbering, bonds between unlike meshes, tags that moved) | Tag verification on every hand-over; closed-form unit tests for every load on every face type; hex-to-tet bond cases; reaction balance on every run (11.6, 19.5) |
| The interface rebuild breaks what worked | One command registry; every existing browser test must pass in the new shell before anything is added (gate step 2) |
| The seam drifts or grows | The rules of 17.14; three test suites that run without private code; an ADR for any change |
| The split is read as a retreat from openness | The line is stated plainly (1.6); the workbench is complete for one organisation, including the whole engine; the seam is public so anyone can build their own rules on it |
| The estimator is wrong and lanes inherit the error | Refit with hex rows; telemetry from every run; under-predictions treated as platform faults so users do not pay for them (10.7, 17.8) |
| Reviewers reject open-solver reports | Verification record, pinned versions, verification cases anyone can rerun (19.6), hand-calculation slot, "analysis tool" wording (12) |
| Contact proves fragile behind a simple UI (N1) | Conservative defaults, the convergence monitor, a failure path that counts nothing for platform causes, the manual's own tips encoded as fixes |
| A security hole in the job sandbox exposes other users' data | Per-job containers with no host token, no network after download, the review of 18.3 with the engine included, isolation tests |
| Scope creep, or a stall caused by comparing with other projects | The cut line; the fixed order; other open projects treated as companions (22.3) |
| D1's 10 GB cap and single writer | Pointers-only schema; files in R2; written exit criteria and a tested export (17.7) |

---

## 22. Community and companion projects

### 22.1 Where the community lives

| Place | For | Notes |
|---|---|---|
| **Feedback command** in the workbench (Tools tab) | Users | Sends a note with the run or project identifier and the browser details, never the model. Where it goes is the server's choice (17.15); by default it opens this repository's issue form |
| **GitHub** issues, pull requests and Discussions | Contributors, and users of their own servers | Bugs, code, design discussion, requests (18.5) |
| **Changelog** | Everyone | Release notes written for users |

### 22.2 Contributing

Contributions are welcome under the staged policy of 18.5 and a contributor licence agreement. The agreement exists for one stated reason: the hosted service runs this code together with private code, which is only lawful if the project holds the right to do so for every line. It also keeps open the option of releasing reusable libraries under MIT or Apache-2.0 later.

### 22.3 Companion projects

1. **tangency-labs.** Write to them: say what ClearFEA is, acknowledge that the workspace-and-ribbon structure follows FieldCraft's, and propose one concrete experiment. FieldCraft can write Abaqus-format input decks ([FieldCraft repository](https://github.com/tangency-labs/fieldcraft)), and CalculiX reads a large part of that format. "Model offline in FieldCraft, cross-check on CalculiX in ClearFEA" would give both projects independent evidence, since two unrelated solvers agreeing is worth more than either alone. It needs the sandboxed deck job of the platform block. One thing to be straightforward about: FieldCraft's own rules keep its developers from reading GPL and AGPL code, so cooperation happens through files, formats and results, not shared source.
2. **SolidCraft.** Triya CAD 3D is a fork; fixes that are not specific to pressure vessels go upstream.
3. **CalculiX, Gmsh, OpenCASCADE, MMG, Code_Aster, PrePoMax.** Report bugs upstream with the minimal case; credit them in the app and in every report's software list.
4. **Teachers.** A class using ClearFEA for coursework gives returning users, examples and plain feedback in one step. The verification cases are ready-made exercises.

### 22.4 Continuity

Maintenance mode is allowed. In a busy month the workbench stays at its last release; the roadmap page says so. The commitment is measured in years, not in weekly output. Because the workbench is complete and self-hostable, its users are never dependent on one server staying up.

---

## Appendix A. Decision record of 2026-12-09

Decisions taken in the planning interview that produced this document, as far as they concern the workbench. `docs/DECISIONS.md` records each as an ADR. Decisions about the hosted service (its environments, compute, sign-up and launch) are recorded with it. Where a decision of 2026-11-21 is not listed here, it stands.

| # | Topic | Decision | Section |
|---|---|---|---|
| 1 | Open and private | The workbench is public and complete for one organisation; a hosted service's operations layer is private and reaches it only through the extension seam | 1.6, 17.14 |
| 2 | Screens | The workbench is one public application. A hosted service's website and console are separate applications; inside the workbench only the listed touchpoints follow the server's capabilities | 17.15 |
| 3 | Grey-zone items | Public: usage metering and the Usage page, lanes and slots on one host, the estimator, Google and GitHub sign-in with an allowlist, spaces, share links, team spaces, examples, today's dashboard, the verification suite. Not in this repository: quotas, fleet scheduling, open sign-up and waitlists, the library, single sign-on | 14, 15, 16, 17 |
| 4 | Contributions | A contributor licence agreement replaces DCO sign-off before any outside pull request is merged | 18.5, 22.2 |
| 5 | Interface | Four workspaces with ribbons, command search and a start page, following FieldCraft's structure; Ansys wording; the tree and status marks stay | 13 |
| 6 | Examples | Anyone can open them read-only; sign-in is needed to change or run | 13.4 |
| 7 | Launch analyses | The four linear analyses plus cylindrical support, bearing load, line load, pressure by formula, load-case combinations, path and XY plots; planned items greyed in the ribbon | 0.5, 13.3 |
| 8 | mesh0 | Folded in as an intact public package inside the worker, at its state after Wave D, then frozen as a separate project | 4.9 |
| 9 | Where meshing runs | On the server only. A browser preview is a possible experiment after launch | 4.9, 13.12 |
| 10 | Engine features at launch | Everything that serves solid structural and thermal analysis from STEP. STL with wrap, inflation layers, shell meshes and large-assembly instancing are held back. Bonds stay the default between bodies; shared-face meshing is an option per group | 4.12, 7.1 |
| 11 | Shells and fasteners | The engine's mid-surface, shell and fastener code is present and switched off until the Code_Aster and nonlinear blocks | 4.12, 20.3 |
| 12 | Verification examples | The verification cases are published on the start page; users can copy and run them and compare with the reference | 19.6 |
| 13 | Library and requests board | Not part of the workbench; hosted-service features built after launch | 14.4 |
| 14 | Order after launch | First nonlinear slice, nozzle template, rest of nonlinear, remaining templates, Code_Aster, platform | 20.3 |
| 15 | Cut line | Five groups may slip in a stated order; four things may not | 20.2 |
| 16 | Documents | This file specifies the workbench only; the hosted service has its own specification | 0.2 |
