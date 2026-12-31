# Changelog

What changed for users of ClearFEA, release by release. The format follows Keep a Changelog (https://keepachangelog.com/en/1.1.0/), and the versions follow Semantic Versioning (https://semver.org/spec/v2.0.0.html). What comes next is on the roadmap (https://github.com/Triya-Labs/ClearFEA/blob/main/docs/ROADMAP.md).

## Unreleased

## 0.11.3 - 2026-12-31

### Changed

- **ClearFEA is from Triya Labs.** The repository's documents now name Triya Labs as ClearFEA's owner, and the contributor licence agreement is version 1.1 with Triya Labs as the party that contributors sign with.
- **Examples need not be loaded again at every release.** The examples loader can compare a stored example run by the deck format, CalculiX and Gmsh alone (`--versions deckFormat,calculix,gmsh`), so a new release of ClearFEA that changes none of them keeps the examples' stored runs instead of running every example again. Without the option every version is compared, as before.

## 0.11.2 - 2026-12-30

### Fixed

- **A run is no longer lost while a solver machine updates itself.** A machine moving to a new version of ClearFEA now waits until every job it holds has finished sending its results, and a job whose results could not be sent says which file and why on its failure.
- **A brief storage or network failure no longer fails a job.** Sending a job's results, or fetching its files, is tried again for over a minute when storage or the network fails for a moment, each time from the start of the file, while a link that is refused still fails at once with the reason.

## 0.11.1 - 2026-12-30

### Changed

- **The version in the status bar.** The status bar's right end shows the version of ClearFEA that is running, such as 0.11.1, in place of the commit codes, linked to the source of that version. Point at it, or open About in the Help menu, to see the commits.

## 0.11.0 - 2026-12-27

The launch release: everything merged since 0.10.0.

### Added

- **Four workspaces.** Prepare, Model, Solve and Results, each with its own ribbon tabs, switched from the title bar or with Ctrl+1 to Ctrl+4. The ribbon sizes itself to the window and draws only commands that work. Command search (Ctrl+K) finds any command by its name or what it does, and the keyboard map lists every key.
- **Simple and Advanced modes.** Simple shows the level-1 commands and fields; Advanced shows all. The mode is set per person, and a simulation may override it.
- **The frame.** A title bar with the app menu, Help and the user menu; a model tree in the order of the work; a settings pane whose values are on one grid and whose explanations are behind the ? marks; a bottom dock with Messages and the solver log; a status bar with the units, the selection and the engine versions. Every page opens in the light theme until you choose the dark one with the button in the title bar; the choice is kept in your browser.
- **The start page.** Projects, Examples and Verification tabs. Twelve worked examples, each with its solved run, open read-only without signing in, and Copy to my projects copies one with its results. A first run is guided through the tutorial plate to its first result. Each project has a page of its geometries, simulations, runs, reports, shared links and activity.
- **Drop a STEP file.** A STEP file dropped anywhere on the start page starts a project from it, and one dropped on the workbench is imported into the project open.
- **Search the material library.** Any words of a material's name, product form or source find it, and the button that adds it stands under the list.
- **Delete from the model tree.** Right-click a row of the tree to delete a material, support, load, saved selection, coordinate system, mesh size or method, a generated mesh or a run. A generated mesh and a run ask first. The other runs keep their numbers, and the solver time used stays counted.
- **A model tree that folds.** Every row of the tree with items under it folds, with the arrow in front of it or the left and right arrow keys. More than ten bodies stand in a row of their own, folded until you open it, so that the mesh, supports, loads and runs of an assembly stay in view. A folded row still shows the marks of what is inside it, and the tree is as you left it when you open the project again.
- **Suppress a body from the tree.** Right-click a body, or use the button of its panel, to open Suppress body with that body ticked.
- **All and None on long lists.** A list of more than six bodies to tick has All and None above it and scrolls in a box of its own, so the fields after it stay in reach. The actions on all bonds stand above the list of bonds.
- **Undo after a deletion.** Deleting a material, support, load, saved selection, coordinate system, load case, or a mesh size or method shows what was deleted with an Undo button for 20 seconds. Undo puts the item back with its faces, its values and everything that referred to it.
- **Cancel a mesh, an import or a preparation.** Each can be stopped while it waits or while it is made, as a run can. A mesh cancelled before it starts counts no solver time, and one that has started counts the time it used; imports and preparations count none. A panel now says that its job waits, and where in the queue, until the server starts it.
- **Selection and views.** A Body, Face, Edge and Vertex filter; box select; invert and Select other; tangent and same-area expansion, Extend to adjacent, Extend to limits and Flood blends; saved selections; hide, isolate and show all; named views; a transparency per body; measure and mass properties.
- **Symbols of loads and supports.** Every support and load is drawn on the model where it acts, with its name and value: arrows in the direction of a force, a pressure or gravity, longer where a pressure is higher, and a mark for each kind of support and thermal condition. Click a label to open the item; a button on the viewer's tool strip hides them all.
- **A point or an axis from the faces.** The reference point of a remote force and moment is entered at one press as the centre of the faces picked, on the axis for a hole or a shaft, and the axis of a rotational velocity as that of a cylindrical or conical face.
- **Typed units.** A value can be typed with its unit ("25 mm", "3 ksi", "20 °C") and is converted into the field's unit. A decimal comma (12,5) is read as a point; 1,250, which can be 1250 or 1.25, is refused with what to type for each, and a value that is refused says so when its panel is left. In a formula the point is the decimal mark: a comma that could be one, as in `max(0, 1,5*x)`, is refused with what to type.
- **Geometry import and its check.** STEP files are read by OpenCASCADE and checked on eight rows (invalid shapes, open sheets, small edges, small and sliver faces, the model tolerance, interferences, gaps between bodies, and the file's own validation properties), each finding selectable in the viewer. Healing options are chosen per upload and recorded with their counts. Bodies that meet exactly over part of a face are imprinted at import. A file that cannot be read whole is refused with the reason, never imported with a body missing.
- **A part that intersects itself can be simulated.** Geometry check no longer stops such a part. It names the faces and edges at each place, Show turns the view there and marks it, and Start setup and Create simulation ask you to read what can go wrong before you go on. Run asks too, and the run and its report print the Warning, since a place that touches is not joined in the mesh and the results can then be wrong everywhere. A shape with any other fault still stops a simulation.
- **Long lists in Check geometry fold.** Small edges and small faces are one line with Show all, and other checks show their first three findings, so the rows that matter more, such as bodies that overlap, are in view. List all unfolds them.
- **Preparations.** Split by plane, plane face split, imprint, suppress body, share topology, defeature (holes, fillets and chamfers up to a size), merge faces, collapse edges, scale, fix interferences and leave loose faces out. Each step makes a new preparation, previewed first, and a mapping report carries the setup across to it.
- **Meshing.** A meshing engine with fineness and presets, curvature and proximity sizing, local sizes on bodies, faces and edges, edge divisions, sphere and box regions and gap refinement. Bodies that can be swept (one-to-one, stacked, revolved, or cut into blocks) are meshed with 20-node hexahedra beside 10-node tetrahedra. Every mesh is graded element by element on a quality gate, shown on the Mesh tab's Quality group, and each body's meshed volume is compared with its geometry's. Automatic repair is offered. A mesh can be exported as MSH, VTK, UNV or BDF. An estimate of the element count and the meshing time is shown before Generate.
- **An estimate that sees thin walls and narrow slots, and the fineness that fits.** The range of elements and nodes before Generate follows the small gaps of a machined part, which hold most of its elements, so it is close where it was many times too low. When a mesh is likely to be too large to run on the server, or a finished one is, the mesh's panel and the Solver panel say so and offer the finest setting that should fit. A mesh that stopped for a fault which the same settings are likely to repeat now says to try another fineness or method.
- **Model.** Cylindrical support; bearing load, line load and pressure by a formula in x, y and z; a temperature field by a formula for thermal stress; load cases and their combinations in one run; symmetry and acceleration as items of their own; heat flow on a face; force on edges and vertices; output requests; tensile strength and temperature tables in the material library, with a graph and paste in the table editor. The lines of solver input an item writes are shown at the foot of its pane.
- **Checks before a run.** Constraint conflicts and the count of rigid-body motions are reported before the job is queued, and material values and load magnitudes are held to sanity ranges. A bearing load that its faces cannot carry, along the axis or across a notch in the seat, is an error on the load with what to use instead. What stops a run is an error everywhere it is shown: in the tree, on the item, in Messages and in the Solver panel. Every Warning is acknowledged once, in one dialog at Run, and the run records the words acknowledged.
- **Results.** A run opens on a summary of its answers. Stress linearisation along a classification line (membrane, membrane plus bending, peak), set with one click on the wall, with the material's yield strength offered as Sy; path plots, XY plots of probes and result sets, Tresca stress, strain components and the error estimate; a contour states that it is nodal-averaged, with the integration-point maximum beside the nodal one and a warning where they differ by more than 10 %. Statistics per face and per body with integrals, mass and centre of gravity per part, more safety-factor theories, and one result summary table.
- **Report.** A Summary report by default and a Full record one choice away; a revision table, scope, assumptions, codes, connections, analysis settings, conclusion and appendix; the linearisation tables with a graph of each line, a figure of the lines on the model and, on a run with load cases, the stresses of each line on every load case and combination. The nozzle example opens with five classification lines at and away from the nozzle-to-shell junction, and its ready-made report prints their tables.
- **Verification.** The verification cases are cards with a picture of the result and a short description, and a card opens the case's page in a new tab. Each case's page has its reference, its convergence table and its stored run, reads on a phone too, and can be copied, run and compared with its reference values. New cases: NAFEMS LE1, LE11, FV52, T1 and T4 beside LE10, and a thick sphere under internal pressure; and, for natural frequencies, NAFEMS FV16 (a thin square plate clamped along one edge) and a short round cantilever with its bending, twisting and stretching modes.
- **Runs.** A notice when a run ends, in the bell, as a toast and, where allowed, from the browser. A structural run solved with PaStiX uses two threads in a standard slot of the solver host. The Solver panel shows the thread count the server reports for the run.
- **Accounts.** GitHub sign-in beside Google. Download all your data, records and files, as one ZIP. Delete your account: it is held to reading for 30 days, then removed. Feedback from the Help menu. An account held to reading is told why, and what it cannot do is greyed with the reason. Sign-in, the Profile and Usage pages and what an account is told read on a phone, where a note says that the workbench needs a larger screen.
- **Documentation.** A page for engineers inside the workbench: every tool and setting in chapters from import to report, with pictures, a search, a reference of every command, the examples, the verification cases and the known limitations. Open it from Help, from Docs on the start page or from the ? mark of any field, which leads to its section.
- **Help.** The known limitations page, the About box with the version running and the licences of everything ClearFEA runs on, and the roadmap of what comes after the launch scope.
- **Where a server offers them.** The workbench shows a server's own words on sign-in and on a refused job, with when to try again; a load indicator beside Run; Publish on a finished run; a server's links in the footer.
- **For administrators.** An admin role; a failed job reclassified as a fault in ClearFEA gives its solver time back; time granted to a person, with a reason; an account deleted on request; queue, storage and per-job time limits as settings.
- **When something goes wrong with the page.** A page that stops on a fault says so and offers to reload, instead of an empty window; what was saved is kept, and meshes and runs go on. After a new version of ClearFEA goes live, a page of the version before that misses a file reloads by itself. The model is drawn again by itself after the browser resets its graphics, as it can when a laptop wakes.
- **Browser tabs, Back and reload.** The browser's tab names the open project, so two projects can be told apart. Usage and Profile have an address each: Back returns to the project as it was left, and a reload keeps the page open.

### Changed

- A load added after the load cases is put into one of them from its own panel, under the error that says it is in none, and from the load cases' panel.
- The centrifugal load is called Rotational velocity in the panels, the tree, the messages and the report, as in the ribbon. A load already named keeps its name.
- The Report panel names the run the report is made from, says when the setup has changed since that run, and shows the step it is at and the two download links at its top, where they are seen.
- A report is titled by its project and its simulation until another title is entered.
- The estimate before a mesh is made gives the meshing time, and a mesh so fine that even the low end of its range needs more memory than the machine that makes meshes has is refused before it starts, with the count, the memory it needs and what to change. The words under a panel's rows, such as a refused Generate's, no longer lie over its last rows.
- A run is accepted or refused by the degrees of freedom of its model and what they need with the selected solver and analysis, no longer by its element count. A steady-state thermal model, with one unknown at each node, may have more than twice the elements it could, and a refusal and the lane's ? mark state the size a model like yours may have.
- No run is stopped by its stop limit sooner than 1 minute after it starts solving, where the shortest limit was 30 seconds.
- Stored files are limited per person: an upload, a run or a report is refused while what a person stores is at or over the limit, and the start page names the runs whose raw solver output is about to be removed.
- Each job runs in a container of its own with no network and no credentials, a capped disk and a time limit per job type.
- The examples' descriptions are written in engineering terms, with the solved values of their runs.
- The examples open finished: each stress example gives a safety factor, and its peak stress is one that a finer mesh confirms. The lifting lug carries its pin as a bearing load, the bracket is bolted to a rigid base, and the saddle vessel is one part with a fillet round its saddle. The bimetal strip shows its deflection and reactions and no stress, which is singular at the free edges of its bond.
- The guided first run names the button as the screen does (Run again), a project without a setup shows no mark on Solve, Measure and Mass properties are greyed until there is a geometry, the start page's buttons stay on one line, and a project's picture follows the dark theme.
- The published verification results are those of today's 59 cases.
- The words of the sign-in screen and the visitor prompt follow who may get an account on the server.
- The front page, the browser tab's title and the user guide describe ClearFEA as a cloud-based finite element analysis workbench.
- The front page's pictures show today's workbench.
- The Runs panel keeps its text and values inside its margins, says how each run ended beside its name and has Solver at its foot; the short notes of a read-only example's Prepare panels and of an empty panel no longer touch the edge.
- Probe is a tool of the viewer, off until chosen.
- A finished import, preparation, mesh, run or report is shown within about 5 s, where it could take up to 30 s to appear, and the solver log of a run moves on as often. The notice that a run has ended comes sooner too.
- The run estimate is measured on a solver host with every slot busy: it counts the time a run holds its slot, starting at about 10 s, with the direct solver on two threads. Estimates of large runs come down by half or more, and so does their stop limit; a run of several load cases counts the start once.
- The memory estimate of a steady-state thermal run is about a sixth of a structural run's on the same mesh, as it solves one temperature a node, and a part whose elements lie near its surface (a thin wall, a slender part) is estimated lower than a solid block of the same nodes. Real parts that a solver host would have turned away for memory they did not need now run; no part is estimated lower against what it measured than the block the estimate was fitted on.
- The memory estimate of a part made of several bodies, bonded or sharing faces, of a thermal stress run and of a run of several load cases is higher: a stack of thin bonded plates was estimated at about three quarters of the memory it needed, and at less with several load cases. A large run of these kinds that was accepted before may now be refused for memory on a small solver slot. A slender part of one body is estimated a little lower.
- **A free part's vibration results lead with its first real mode.** A modal run of a part without supports opens on the first mode that deforms it, mode 7 as a rule, and its report's key results and plots start there. The six rigid-body modes before it stay in the tables, marked as such.
- A safety factor at the limit of 15 reads "15 or more" on the model, in the legend and in the report, where the report printed 15.
- Where the smallest or largest value is inside the part, the label on the model says that it marks the surface's, and the legend gives both.
- Times on the run's panel, in the list of runs, on a shared run and on the Usage and Profile pages are in your own time zone.
- **One button makes the report.** A run's panel has Open the report. In the Report panel, Save and make the report stands at the top while a change is not saved. Share brings its button into view.
- **Tool cards make room for the model.** On a laptop's window the cards of Path plot, Linearize, Statistics and the other tools stand at the foot of the viewer, and the model moves clear of an open card, so its points can be picked. Drag a card by its title to place it elsewhere; a double click on the title puts it back. The labels of the largest and smallest values no longer run under the view tools.
- Ctrl with a click adds an entity that is not selected and takes away one that is, as in most CAD programs. Before, it only took away. Shift with a click still only adds, and a box drawn with Ctrl still takes away.
- The selection information gives the radius of a cylinder, a sphere or a torus beside its area.

### Fixed

- Opening another geometry or simulation right after pressing Start setup keeps you there. The simulation being started took its place when it was ready, and a change you had just made and not saved was lost.
- The report's picture of a load given in a local coordinate system draws its arrow along that system. The arrow pointed along the global axes; the solution was right. Make a report again to get the right picture.
- Coordinates, centres of gravity and reactions that are only round-off, such as -4.4e-14 mm, are shown as 0 beside the results, in XY plots and in the report.
- The table of reactions and loads is readable in the settings pane, and values that are only round-off are shown as 0 in the results, on a shared run and in the report's smallest values.
- A mesh of 20-node hexahedra is named so on the Mesh panel, in the run's record, on a shared run and in Model info, where it was called 10-node tetrahedra.
- The report says a size set by fineness in words, with the largest element it gives.
- A run and its report name the version of ClearFEA that made them, where they said 0.0.0.
- A thermal stress run, a steady-state thermal run with radiation or a conductivity that varies with temperature, and a run with a temperature change no longer stop with a solver error when a load is on many faces (from about 16).
- A support, fixed temperature or load on very many faces (from about 200), or a material table of some 30 rows or more, no longer stops the solver. A fixed support on very many faces (some 200 to 275), listed after another fixed support, could instead finish with nodes held that the setup did not hold: run a simulation of that kind again.
- A STEP file whose references name an entity of the wrong kind, whose faces leave a gap wider than 0.1 % of the model's size, or whose faces are given only as triangles is refused with the reason, where before it could import a body filled, short or misplaced, or stop as a fault in ClearFEA.
- A body that is in the file twice in the same place is named and warned of.
- A mesh size smaller than the model's tolerance is warned of before Generate.
- A queued run that no solver slot of the machines taking work has the memory for says so on the Run panel and in the job strip, with no start time it cannot keep, where before it showed an expected start like any other.
- The list of runs no longer says "Same setup as Run 1" of a run whose load cases, combinations, output requests, frequency range or element integration were changed: it names each, and every mesh setting that changed.
- A simulation open in two tabs or windows no longer loses edits silently: a change made on a setup that the other tab has changed since is not saved, and the settings pane says so with a button to reload the setup.
- A sign-in that ends while a setup is being edited no longer loses the change. It is kept in the browser tab and put back, unsaved, when you sign in again there and open the project.
- A new support or load takes only the faces, edges or vertices you picked yourself, and starts empty otherwise. Before, it took whatever was highlighted: a support added after opening a body held the whole body, and a load added after a support stood on the support's own face, which gives a wrong result that looks right. An item that is still empty now takes the faces you click.
- Faces picked for one tool no longer go into the next one. A load added after a mesh size, a saved selection or a Prepare step such as Defeature took the faces picked for that tool, and a Prepare step opened with the faces of the support or load before it.
- A new mesh size, edge division or gap takes each face, edge or vertex as you click it, as a new support or load does. Before, it stayed empty until Pick was pressed.
- A Prepare step applied before a simulation is started is drawn: the new preparation opens in the viewer, which went on showing the model as imported.
- Start setup opens the analysis settings, where the analysis type is selected. Before, the panel that was open stayed. If you go to another workspace or open another panel before the server has made the simulation, you stay there.
- The estimate of a run follows load cases added to the setup, or taken out of it, at once.
- A load that acts only where a support holds every direction, and a body held on every face, are Warnings before a run. So is a load that acts only in the direction its faces are held in, such as a pressure on a symmetry face, a bearing load on a hole held radially or a force along a direction a prescribed displacement holds: all of it goes into the reactions.
- Enter after a ribbon command saves the new item instead of adding a second one.
- Tab in a settings panel goes from value to value, so a force typed as 200, Tab, 0, Tab, -500, Enter is stored so. Before, Tab went to the unit list and the ? mark, and the second and third value were lost without a word. In a value, Alt+Down goes to its unit list and F1 opens its ? mark.
- Enter saves a panel's changes after a click in the model too, as the panel says.
- A click in a number field marks the number, so that what is typed replaces it.
- The notice that a value was not saved goes once the value is put right.
- A force, a line load, a bearing load, gravity, an acceleration and a remote load no longer ask for a zero in each empty component: an empty component is 0 once another has a value.
- A force on edges or vertices takes the edges or vertices selected, where the button before took faces alone.
- A classification line that ends on a face bonded to another body is read in the wall it runs through. Its last point was read in the body beyond the bond, and the line warned of crossing two bodies.
- A run opened by a share link reads on a phone and a tablet: the model as wide as the screen, its tools and legend under it on a phone, then the results and the run record. Before, most of the page was beside the screen.
- The label of a smallest, largest or probed value near the right edge of the model view is no longer cut.
- The names of supports and loads no longer stand under the view tools, the legend or an open card, nor the label of the largest value under the view cube.
- In a narrow window a run or an example no longer opens with its model partly behind the settings pane.
- A tablet held upright shows the start page, a project and the workbench whole, where the right side was cut off.
- The results legend stays still when the pointer reaches the model, and a click just below it is no longer lost: the line naming the face under the pointer now stands below the legend.
- The Bodies table shows each body's name, material, volume and mass whole, and "Go back to" an earlier preparation is no longer cut at the panel's edge.
- The mapping report calls a suppressed body by its name, where it said "Body 4".
- Choosing a modal analysis selects the SPOOLES solver, the one that solves it, where the first run stopped with an error that asked for it. Changing the analysis type back selects PaStiX again, and a solver you selected yourself stays.
- A simulation you have not named is called by its analysis type, "Modal" or "Thermal stress" for example, in the model tree, the list of jobs and the report, where it was called "Static structural" whatever it solved.
- Defeature finds drilled blind holes. Holes up to a diameter found a blind hole only when its bottom was flat; one with a drill's tip or a ball end, countersunk or not, is now found too, and removing holes or splitting a face no longer stops with an error on some STEP files.
- Defeature says in plain words why nothing was removed and what to try. When only some faces of a hole or a pocket were picked, it says how many are missing and gives you all of them to select, and Apply is off until a choice is changed.

## 0.10.0 - 2026-12-09

### Changed

- Usage is counted in whole seconds of solver time per mesh and per run, shown in the title bar's meter and on the Usage page. Nothing is refused for usage. This replaces the play-money account of the closed beta.
- A server's own rules (who may sign up, which host takes a job, what a person may use) plug into one public extension interface; with none, the workbench is complete as it is.
- The site's address and the name of its API deployment are settings of each installation, and the health check reports the commit a server runs.
- Contributions are made under a contributor licence agreement, signed once, in place of a sign-off on every commit.

## 0.1.0-beta - 2026-10-27

The first release: the prototype, for a closed beta.

### Added

- STEP upload with a preview in the browser, single bodies and assemblies; touching faces of different bodies found at import and bonded, each bond reviewed.
- Tetrahedral meshes, 10-node by default or 4-node, with a global size, local sizes on faces and several meshes per simulation, each reused while its settings and the geometry stay the same.
- Linear static, modal (up to 100 modes), steady-state thermal and thermal stress analyses.
- Supports: fixed, prescribed displacement, frictionless and elastic, on faces and, for fixed and prescribed displacement, on edges. Loads: force, pressure, remote force and moment, hydrostatic pressure, gravity, centrifugal load, uniform temperature change; fixed temperature, heat flux, convection, radiation and heat generation.
- A library of 24 metals with their source, materials of your own, and properties as tables against temperature.
- Local coordinate systems for loads, supports and result components, including cylindrical components.
- Four equation solvers, an estimate of memory and time before each run, and a stop limit.
- Results: contours on the deformed shape, legend control, probes, statistics, animation, screenshots and video, iso-surfaces, thresholds, cut planes, reactions with the equilibrium check against the applied loads, the safety factor against yield, CSV and VTK export, and a run record with the exact CalculiX input and log.
- A report as Word and PDF.
- A projects home with folders, recent items and trash; read-only share links; a profile; a download of your records; an admin dashboard.
- A unit list on every value, and metric, SI and US unit systems.
