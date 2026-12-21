# Roadmap

This page lists the work that follows the launch scope of ClearFEA, in the order it will be done, with the state of each line: **not started**, **in progress** or **shipped**. A line is shipped when its work is in a release tag; what each release contained is in the changelog (https://github.com/Triya-Labs/ClearFEA/blob/main/CHANGELOG.md). The analyses ClearFEA performs today, and the conditions under which a result can be wrong although the run completes, are on the known limitations page (https://github.com/Triya-Labs/ClearFEA/blob/main/docs/LIMITATIONS.md).

The workbench opens this page from **Help**, and from a planned command chosen in the command search (Ctrl+K).

## Phase 1

Phase 1 is declared by the maintainer when ClearFEA is ready for professional use. The list below, section 20.4 of the specification, makes that judgement visible.

| # | Line | State | Where it stands |
| --- | --- | --- | --- |
| 1 | Launch scope stable for three months | Not started | The three months are counted from the launch release. |
| 2 | Contact, elastic-plastic materials, large deformation, linear buckling and bolt pretension, each with published benchmark cases | Not started | Blocks N1 and N2 below. Every structural analysis today is linear: small displacements, linear elastic materials, and bodies bonded where they touch. |
| 3 | The four templates, each with its verification case | Not started | Blocks T1 and T2 below. |
| 4 | Shell and beam elements through Code_Aster, with a published shell verification suite | Not started | Block A below. Every element today is a solid: 10-node tetrahedra and swept 20-node hexahedra. |
| 5 | The report's verification record, the known limitations page and the nightly verification results, for every solver and mesher version in use | In progress | The known limitations page is written and opened from Help. The examples and verification cases are refreshed once a week on idle capacity: each is solved again when its definition changed or when the solver and mesher versions differ from those of its stored run, so the cadence is weekly, not nightly; each case's page states the versions and the date of its last run. The report's verification record is planned for the first releases after launch. |
| 6 | Geometry replace, and the round trip with Triya CAD 3D | Not started | Blocks T1 and T2 below. A preparation's recipe is already replayed on a new preparation of the same geometry, with a mapping report that carries the setup across. |
| 7 | A public API and an MCP server; shared team spaces | Not started | Block P below. Every record already belongs to a space; today each person has one space of their own. |
| 8 | A run time and memory estimator whose error stays inside its thresholds on real runs for three months | Not started | The three months are counted on runs after launch. Every run already records its estimate beside its measured time and memory. |

## The order of work after launch

After launch the work proceeds in this order. Every release also carries at least one item that came from users, whatever block it belongs to.

| Order | Block | What it brings | State |
| --- | --- | --- | --- |
| 0 | First releases after launch | Anything the launch scope left out under the cut line; the verification record in the report; refinements to the geometry check and the mesh quality report that the first users ask for | Not started |
| 1 | N1: first nonlinear slice | Contact (frictionless, frictional, adjust to touch) with a convergence monitor and a stated failure path; elastic-plastic materials; large deflection with load steps; contact results and the convergence chart; a longer run lane for these analyses | Not started |
| 2 | T1: nozzle on a cylindrical shell | The first template, with geometry replace (a preparation recipe replayed on revised CAD) and the mesh convergence helper | Not started |
| 3 | N2: the rest of nonlinear | Linear buckling with its guards; bolt pretension, with the fastener manager of the meshing engine; remote displacement, remote points and springs | Not started |
| 4 | T2: the remaining templates | Nozzle on a head (hemispherical, 2:1 ellipsoidal, torispherical); lifting lug on a shell with a reinforcing pad; horizontal vessel on two saddles; the hand-off and round trip with Triya CAD 3D | Not started |
| 5 | A: Code_Aster | Shells and beams through a second solver; the MED file pipeline; a shell verification suite; mid-surface extraction and shell meshing in the meshing engine | Not started |
| 6 | P: platform | A public API, a Python SDK and an MCP server; shared team spaces; Microsoft sign-in; a sandboxed job that solves a user's own solver input, restricted to an allow-list of keywords | Not started |

A template is a guided, parametric model of a common piece of static pressure equipment. It produces the geometry, a mesh recipe that prefers swept hexahedra, the loads, stress classification lines placed at the junctions and a report, with almost no setup. Each template has a verification or comparison case with its deviations explained, a tutorial and an example on the start page.

## Planned commands

Each command below has its place in the workbench's command registry and is not built. The ribbon does not draw it. The command search lists it with a **planned** tag and its block, and choosing it opens this page.

| Command | Where it will be | Block |
| --- | --- | --- |
| Create in Triya Solid | Prepare › Geometry › Import | after launch |
| IGES | Prepare › Geometry › Import | Phase 1 |
| STL with wrap | Prepare › Geometry › Import | Phase 2 |
| Mid-surface | Prepare › Geometry › Prepare | Code_Aster block |
| Fasteners | Prepare › Geometry › Prepare | nonlinear block |
| Replace geometry | Prepare › Geometry › Prepare | templates block |
| Criteria selection | Prepare › Geometry › Selections | Phase 1 |
| Convergence helper | Prepare › Mesh › Mesh | templates block |
| Inflation layers | Prepare › Mesh › Method | Phase 1 |
| Shell mesh | Prepare › Mesh › Method | Code_Aster block |
| Plasticity | Model › Materials › Materials | first nonlinear slice |
| Orthotropic | Model › Materials › Materials | Phase 1 |
| Contact pair | Model › Connections › Contact | first nonlinear slice |
| Find contacts | Model › Connections › Contact | first nonlinear slice |
| Bolt pretension | Model › Connections › Contact | rest of nonlinear |
| Remote point | Model › Connections › Contact | rest of nonlinear |
| Spring | Model › Connections › Contact | rest of nonlinear |
| Remote displacement | Model › Supports › Structural | rest of nonlinear |
| Load steps | Model › Loads › Cases | first nonlinear slice |
| Large deflection | Model › Analysis › Type | first nonlinear slice |
| Buckling | Model › Analysis › Type | rest of nonlinear |
| Compare runs | Solve › Solve › Runs | Phase 1 |
| Unaveraged results | Results › Results › Display | Phase 1 |
| Contact results | Results › Results › Query | first nonlinear slice |
| Verification record | Results › Report › Report | first releases after launch |

How the blocks of this table are named in the order of work above:

- **first releases after launch**: order 0.
- **first nonlinear slice**: N1. **rest of nonlinear**: N2. **nonlinear block**: N1 and N2.
- **templates block**: T1 and T2.
- **Code_Aster block**: A.
- **after launch**: T2, the hand-off with Triya CAD 3D.
- **Phase 1** and **Phase 2**: the phase of the specification the command belongs to; not yet placed in a block.

## Maintaining this page

- A planned entry added to the command registry, built, or moved to another block changes its row of the planned commands table in the same pull request. A unit test of the web app (`apps/web/test/roadmap.test.ts`) holds the table equal to the registry, row for row and in the registry's order.
- A line's state changes in the pull request that makes it true: **in progress** when its first piece of work merges, **shipped** when the release that carries it is tagged.
- The order of work is section 20.3 of the specification, and the Phase 1 list its section 20.4; a change to either is a decision record first.
