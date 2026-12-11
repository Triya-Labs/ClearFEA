# ClearFEA user guide

This guide walks through the main flow of ClearFEA with one small model: a steel plate with a hole, pulled at one end. It takes about twenty minutes and covers every step you need for your own parts: upload a STEP file, set up the analysis, mesh, run, read the results and make a report. The last part says how the other analysis types and assemblies differ.

ClearFEA runs on a server that your organisation's admin sets up; its address is in your invitation. There is nothing to install: you need a laptop or desktop with a current Chrome, Edge, Firefox or Safari, a mouse or trackpad, and the Google account you were invited with. The landing page reads well on a phone, but the workbench is made for a larger screen and a mouse.

ClearFEA can also run on your own computer; for that, see [Self-hosting ClearFEA](SELF_HOSTING.md), and sign in as section 2 says at the end. For what ClearFEA will and will not do, see [docs/DECISIONS.md](DECISIONS.md).

ClearFEA is an analysis tool. It gives numbers for the model you set up and never says whether a design is acceptable; that judgement stays with the engineer.

## Contents

1. [The tutorial model](#1-the-tutorial-model)
2. [Sign in and upload the geometry](#2-sign-in-and-upload-the-geometry)
3. [The workbench](#3-the-workbench)
4. [Analysis type and material](#4-analysis-type-and-material)
5. [Loads and supports](#5-loads-and-supports)
6. [Mesh](#6-mesh)
7. [Run](#7-run)
8. [Results](#8-results)
9. [Report](#9-report)
10. [Share, usage and storage](#10-share-usage-and-storage)
11. [Other analyses and assemblies](#11-other-analyses-and-assemblies)
12. [Units](#12-units)
13. [When something does not work](#13-when-something-does-not-work)
14. [Feedback during the closed beta](#14-feedback-during-the-closed-beta)

## 1. The tutorial model

A plate 300 mm long, 100 mm wide and 5 mm thick, with a 10 mm hole through its centre. One end is held fixed and the other is pulled along the plate with 30 kN.

**Get the model.** Download **[plate-with-hole.step](../apps/web/public/tutorial/plate-with-hole.step)** (19 KB; every ClearFEA server also serves it at `/tutorial/plate-with-hole.step`) and save it where you will find it, for example in Downloads. You can also draw the plate in your own CAD program from the sizes above, with the plate's corner at the origin, and save it as STEP.

Developers can write the same file with the script it comes from, `docs/tutorial/plate_with_hole.py`, from the repository root after `make install`: `uv run --project worker python docs/tutorial/plate_with_hole.py plate-with-hole.step`. A self-hosted ClearFEA serves the file at `/tutorial/plate-with-hole.step` too, for example <http://localhost:5173/tutorial/plate-with-hole.step>.

**What to expect.** Away from the hole the stress is the force over the cross-section: 30,000 N / (100 mm × 5 mm) = 60 MPa. At the sides of the hole it is about three times that: for a hole of a tenth of the plate's width the stress concentration factor on the gross section is 3.03 (Howland; Peterson's chart gives 3.02), so about 182 MPa. With a Poisson's ratio of 0.3 the peak at mid-thickness is a little higher than this plane-stress value. Verification case V-03 checks the same plate to 1 percent.

## 2. Sign in and upload the geometry

Open your server's address, from your invitation. If the site sits behind Cloudflare Access, you may first see a Cloudflare page asking you to sign in; use the address you were invited with, as that page says. Then choose **Sign in with Google**, then **Sign in with Google** again on the sign-in card. Google asks which account to use: pick the one you were invited with. The first time, Google says that ClearFEA will see your name and email address, which is all it reads; it may also warn that Google has not verified the app, while the server's Google sign-in is still in testing. Choose **Continue**. You then land on your projects home, already signed in the next time you open the site.

![The sign-in card](images/guide/00-sign-in.png)

If ClearFEA says "This Google account is not invited", you picked another Google account than the one on the invitation (a work account, say). Choose **Sign in with Google** again and pick the invited one, or ask the person who invited you to add the address you use. If Google itself says "Access blocked: ClearFEA has not completed the Google verification process", that address has not been added on Google's side yet; ask the person who invited you.

On a company network, the company's web filter (Zscaler, for example) can block the sign-in: the card then says "Google sign-in could not start: the server answered HTTP 403", usually with the filter's name. ClearFEA is fine; the filter stopped the request before it arrived. Ask your IT to allow your ClearFEA server's domain, or sign in from a home network or a phone on mobile data.

On a self-hosted ClearFEA, open <http://localhost:5173/app> instead and sign in as `alice`, password `alice-local`.

Meshing and solving count solver time, in whole seconds; the title bar shows what you used today, and the Usage page lists every mesh and run (see [Usage](#10-share-usage-and-storage)).

**Your projects.** The home lists your work: **Recent** for the projects you opened last, **My projects** with your folders on the left, and the **Trash**. Choose **New project**, name it (say "Plate with hole") and choose **Create and open**; the project's workbench opens. Choose a project or folder once to see its details on the right, where you can open, rename, duplicate, move or trash it; double-click a project to open it. **Projects** in the header of the workbench takes you back. Items in the trash can be restored for 30 days; after that they are removed for good with their files. A project in the trash takes no new work: restore it before you set up, mesh, run or report in it. A duplicate holds the geometries and setups, not meshes, runs or reports. The home shows each project with a picture of its geometry, taken once its file is imported.

Under **Geometry** on the right, choose **Upload a STEP file** and pick `plate-with-hole.step`. Your browser reads the file first: a file that is not STEP, cannot be read or holds no solid is refused at once, before anything is uploaded. A file that reads well is drawn in the viewer at once, with its bodies, faces, size and volume under **Read in your browser**, while the server imports it; this picture cannot be picked yet. When the import is done its own picture takes over, and the faces you pick from then on are the server's.

**Jobs and the queue.** On the live site the import, meshing, solving and report jobs run on one solver server that is always on, so a job starts at once when nobody else is using it: the import takes a few seconds and the tutorial run about 20 seconds. Runs take turns in one lane and imports, meshes and reports in another, one job each at a time; while others' jobs go first, the **Jobs** strip in the status bar says where yours is in the queue ("2nd in the queue"). Leave the page open, or come back later: nothing is lost. Each account may have two jobs waiting in each lane and start 30 runs a day.

![The unit read from the STEP file, waiting to be confirmed](images/guide/01-confirm-unit.png)

ClearFEA reads the length unit from the STEP file and shows the size it gives: here mm, so 300 × 100 × 5 mm. Check that the size is right. If the part was drawn in another unit than the file says, choose that unit before going on; the file is then imported again in it. Choose **Confirm unit**.

Only STEP files (`.step`, `.stp`) with solid bodies are taken. Surfaces, shells and wire geometry are not.

## 3. The workbench

Choose **Start setup**. Across the top are the header (the app menu behind the ClearFEA mark, the file, whether it is saved, help, a light or dark theme and your user menu) and the **ribbon**, which Ctrl+F1 folds to its tabs. The switcher in the header chooses one of four workspaces, **Prepare**, **Model**, **Solve** and **Results** (Ctrl+1 to Ctrl+4), and the ribbon shows that workspace's tabs with the main commands: a click on **Fixed** under Model's Supports tab or on **Pressure** under its Loads tab, for example, adds that support or load on the faces selected in the viewer. Opening an item in the tree moves to its workspace and tab, and a workspace never changes the model. The mark on each workspace is the worst of its items' marks in the tree. Below them are three columns:

- **Model tree** on the left: the project's **Geometries** and **Simulations**. The open simulation unfolds into **Analysis settings**, **Geometry** (its bodies and coordinate systems), **Connections** (the bonds, with several bodies), **Mesh** (each named mesh), **Materials**, **Supports**, **Loads** (called **Thermal conditions** in a steady-state thermal analysis), **Solver**, **Runs** (each run as "Run 1", "Run 2" and so on) and **Report**. A green dot means the item is complete; an orange ring means something is missing. Hover over an item to see what. The **Simulations** item starts another simulation on any confirmed geometry of the project; a simulation is renamed in its own panel.
- **Viewer** in the middle. Drag to orbit, right-drag to pan, scroll to zoom; press F to frame the model, choose **Reset view** for the isometric view, or click a face of the view cube at the top right to look from the front, top or a side. The tools under the cube pick a display **Style** (shaded, see-through or hidden lines), a **Cut plane**, which bodies are shown and saved **Views**. Hover over a face to see its number, type and area; click it to select it. Click again to unselect, or use **Clear** at the bottom.
- **Settings** on the right, for the item picked in the tree.

What you change in a panel is kept as unsaved changes until you press **Enter** in one of its fields (or its **Save**), open another item, or press **Generate mesh** or **Run**; **Esc** (or **Discard**) puts the saved values back. "All changes saved." in the header says when everything is saved. The help icon beside a field opens this guide at the part about it. The **Unit system** in the status bar picks the units offered first and used for results (see [Units](#12-units)). The workbench opens the project's newest simulation; uploading another file shows it with **Start setup**. The **Jobs** strip in the status bar lists the project's imports, meshes, runs and reports with their state; click one to open it. **Messages** under the viewer lists what stops a run and any job that failed, each with **Go to object**; a job's new message shows for 5 seconds and then stays as a count in the status bar. **Log** beside it shows the open run's solver log. F11 gives the viewer the whole screen.

## 4. Analysis type and material

**Analysis settings** is linear static by default. That is what the tutorial needs.

![The analysis types](images/guide/02-analysis.png)

Open **Materials**. Under "From the library or your materials", pick **Carbon steel AISI 1025** and choose **Add this material**. The library holds 24 metals with their source (MIL-HDBK-5G) shown with each value. Check the values against your own material's data: they are generic, and the yield strength is the handbook's minimum for one product form.

![Picking a library material](images/guide/03-material.png)

With one body, the material is given to it at once. With several bodies, each body gets its material under **Bodies**. To type in a material of your own, choose **Add an empty material**; Young's modulus and Poisson's ratio are required, density is needed for gravity and centrifugal loads, thermal expansion for temperature loads, and yield strength for the safety-factor plot. A material you add is kept in "Your materials" for later simulations.

## 5. Loads and supports

Supports and loads act on faces. Select the faces in the viewer first, then add the item: it takes the selected faces. You can change the faces later with **Use the selected face** and **Remove all faces**.

**The force.** Click the plate's end face at x = 300 mm, the narrow face nearest the viewer on the right in the starting view. The bottom of the viewer says "1 face selected". Open **Loads** and choose **Add a force**. Name it "Pull" and enter **x = 30 kN**, y = 0 and z = 0. The unit list next to each value lets you type it in any unit.

![The force on the end face](images/guide/04-force.png)

A force is a total, spread over its faces in proportion to their area. For a load per area use **Add a pressure** instead.

**The fixed support.** Choose **Clear**, then drag in the viewer to turn the plate round until you see the other end face, at x = 0, and click it. Open **Supports** and choose **Add a fixed support**. Choose **Reset view** afterwards.

![The fixed support on the far end](images/guide/05-fixed-support.png)

The other supports are prescribed displacement, frictionless (a symmetry plane) and elastic (springs normal to the face). The other structural loads are pressure, remote force and moment, hydrostatic pressure, gravity, centrifugal load and a uniform temperature change. Each panel says in one line what the item does.

**Supports on edges.** A fixed support or a prescribed displacement can also hold edges, for a line support such as a plate resting on one line. Open the support and set **Click in the viewer to select** to **Edges**: the viewer draws the edges, the one under the pointer and the selected ones wider and coloured. Click the edges, then choose **Use the selected edges**. Stresses right next to a held edge are not meaningful (a line support is a point of infinite stress in theory); the reaction is exact. A mesh made before edge supports existed is made again: the Mesh item asks for it.

**Directions in a local coordinate system.** A force, a remote force and moment, gravity and a prescribed displacement are given along the global x, y and z axes unless you pick other axes. Open **Coordinate systems** under the simulation, choose **Add a coordinate system** and enter its x direction and any direction in its x-y plane, both in global axes (for example x along 1, 1, 0 for 45° between global x and y); the panel shows the three axes it gives, and the viewer draws them as red, green and blue arrows. Then set **Axes** on the item to that system: its components are along the system's axes. A prescribed displacement in a system holds or moves the faces along those axes, for example along a sloping face. A system an item uses cannot be deleted until the item's axes are changed.

**Results in a local coordinate system.** Results are worked out in global axes. When a run's setup has a coordinate system and the contour is a component (a displacement, stress, strain or heat flux component), a **Components** menu appears beside **Quantity**: **Along** a system shows the components along its x, y and z axes, and **Cylindrical about** a system shows radial, hoop and axial components (r, θ, z) about its z axis through its origin, for example the hoop stress σθθ of a pipe. The menu then names the components (σrr, σθθ, τrθ, ur) and the legend names the system. Von Mises stress, principal stresses, the safety factor and magnitudes are the same in every system. A saved view keeps the choice, and so do its figures in the report; the result CSV export stays in global axes. The systems are those of the run's setup: add a system and run again to use a new one.

Before a run, ClearFEA checks for free that every body has a material, that the model is held against rigid-body motion, and that every item has its faces and values. What is missing is listed at the top of the panel and under Solver.

## 6. Mesh

Open **Mesh 1** under **Mesh**. The **Global size** is the largest element edge; enter **5 mm**. The **Element order** is second order (10-node tetrahedra) by default, which is what stresses need; first order is there for large models where stresses matter less.

The hole needs smaller elements to show its peak. Zoom in on the hole, click the hole's face to select it, and choose **Add a local size on faces**. Name it "Hole" and enter a **Size** of **0.5 mm**. Elements grow by about 20 percent per element from the local size to the global size.

![A local size on the hole](images/guide/06-local-size.png)

Choose **Generate mesh**. Meshing runs on the server and counts solver time like solving, a few seconds for this model. The viewer then shows the mesh, with a line that offers **Go to Model**, the next workspace, and the panel the element and node counts and a quality summary: the ratio of inscribed to circumscribed sphere radius per element (1 for a regular tetrahedron) and the smallest scaled Jacobian. A handful of elements below 0.2 is normal; many are a sign the mesh size is too large for a thin or small feature.

![The mesh, finer around the hole](images/guide/07-mesh.png)

The tutorial mesh has about 25,000 elements and 46,000 nodes. A mesh is reused while its settings and the geometry stay the same, so running again does not mesh again.

**More meshes.** **Add mesh** in the Meshes panel makes "Mesh 2" with the same size and order, to try a finer or coarser mesh beside the first. Each mesh is generated and shown on its own. One mesh is marked "used by runs"; **Use this mesh for runs** in another mesh's panel moves the mark.

## 7. Run

Open **Solver**. Before anything runs, its panel, **Simulation control**, shows:

- **Equation solver.** PaStiX, the default, is the fastest. SPOOLES is the other direct solver. The two iterative solvers take larger meshes with less memory, but stop at a fixed tolerance and were up to about 0.5 percent off on the verification cases, against 0.1 percent for the direct ones. Each solver has an element limit (see [Self-hosting, model size limits](SELF_HOSTING.md#model-size-limits)); a mesh above it is refused before the run.
- **Estimate.** The solver's peak memory and the time, from a benchmark of the solver. The estimate is made for a stocky block; slender parts usually need less memory and time.
- **Stop limit.** A run still solving after three times the estimated time is stopped, and the time it used counts. Change the multiple (0.25 to 20) for a run you expect to be slow.

![The simulation control before the run](images/guide/08-estimate.png)

Choose **Run**. The run opens in its own panel, "Run 1" under **Runs**, which shows the stage, the time so far against the estimate and the solver's log as it is written. **Cancel the run** stops it; the time a cancelled run used counts. You can close the browser: the run carries on, and its results are there when you come back.

![A run in progress](images/guide/09-running.png)

Every later **Run** (the button then reads **Run again**) makes a new run with the setup and mesh as they are at that moment; earlier runs keep their own results. The **Runs** panel lists every run with its largest values and, under each, what changed from the run before it, such as the mesh, a load or the analysis type. Click a run under Runs to see its results.

The tutorial solves in about 20 seconds once it has its turn (see [Jobs and the queue](#2-sign-in-and-upload-the-geometry)).

## 8. Results

When the run has finished, a line over the viewer says so and offers **Go to Results**; nothing moves by itself. The **Results** workspace shows the von Mises stress on the deformed shape, with a legend of nine bands and markers at the smallest and largest values. The panel on the right lists the largest displacement, the largest von Mises stress and where they are, and the smallest safety factor against yield.

![Von Mises stress on the whole plate](images/guide/10-von-mises.png)

For the tutorial the largest von Mises stress is about 183 MPa at the side of the hole, 1 percent above the 182 MPa plane-stress hand value, as expected for mid-thickness with a Poisson's ratio of 0.3. Zoom in to see it. Click anywhere on the model to probe the value at the nearest node; the probes are listed at the bottom of the viewer and cleared with **Clear probes**.

![The peak at the side of the hole, and a probe](images/guide/11-hole-and-probe.png)

What you can change in the panel (the quantity and shape are also under the ribbon's **Results** tab, as **Quantity** and **Deformed shape**, beside the legend, animation, capture and tools below):

- **Quantity:** displacement and its components, von Mises stress, principal stresses, stress and strain components, and the safety factor against yield. Thermal runs add temperature and heat flux.
- **Shape:** deformed (exaggerated so it can be seen, with the scale in the legend), true scale, or undeformed.
- **Units shown:** per kind of quantity, without running again.

**Legend.** **Legend** in the ribbon's **Display** group picks the **Colours** (rainbow, cool to warm, viridis or greyscale) and the number of **Bands** (3 to 16). **Range** fixes the legend's ends: choose **Fixed range** and type the smallest and largest value in the units shown, so that two runs are drawn on the same scale; values beyond the range take the end colours and the legend says so. **Values drawn** goes back to the run's own range. A saved view keeps the legend, so the report's figures use it too.

**Statistics.** **Statistics** under **Query** opens a panel with the smallest and largest value drawn, where each is (its coordinates, and the body or the section), the mean over the area drawn, the number of points and each body's range. It follows the quantity, the hidden bodies and the cut plane.

**Animation.** With a deformed shape, **Play** under **Animate** grows the shape from the undeformed one again and again (a mode of a modal run swings to and fro); **Pause** holds it and **Stop** goes back to the still shape. **Speed** makes it slower or faster and **Scale** draws the deformation larger or smaller than chosen, for example 5 × to see a small one; the legend says the scale. The markers hide while the shape moves.

**Screenshot and video.** **Screenshot** under **Capture** saves a PNG of the viewer with its legend, markers and axes, as the report's figures are drawn. **Record video** saves a few seconds as a WebM video with the legend: two cycles while the shape is animated, or four seconds in which you can orbit the model. Both are made in your browser and saved to your computer; a note at the bottom right says the file's name. Video needs a current Chrome, Edge or Firefox.

**Iso-surface and threshold.** To look inside the part, **Iso-surface** under **View** draws the surface where the quantity takes one value, set with the slider or typed, in that value's colour; the model turns see-through so it shows. **Threshold** keeps the elements whose value lies in a range you set and draws them solid inside the see-through model, for example the region above a stress level; the panel says how many elements it keeps. Both are worked out from the values at every node of the run and follow the cut plane and the animation.

**View and Export in the ribbon.** The **View** group turns the **Cut plane** on and off and opens the **Saved views**; **Clear probes** is under **Query**; the **Export** group saves the same files as the run panel's Export (below), with a note when each is saved.

**Reactions and load balance.** Below the result summary, each support's reaction force and moment are listed, then the applied loads, then the load balance: how far the reactions are from the applied loads, as a percentage of the load. For the tutorial the reaction is 30,000 N against the pull and the out-of-balance force is about 1e-6 percent. A large out-of-balance value means something in the model needs a look.

![Reactions, applied loads and the load balance](images/guide/12-reactions.png)

**Cut plane.** Choose **Cut plane** beside the viewer to cut the model across x, y or z and move the plane with the slider. On results the section shows the values inside the part; on the geometry or mesh the cut is filled in orange, and faces inside (a bore, say) can be picked through it.

![A cut through the hole](images/guide/13-cut-plane.png)

**Safety factor against yield** is the material's yield strength over the von Mises stress at each node, shown up to 15. For the tutorial the smallest is 1.35, at the hole. It is a number, not a verdict: whether it is enough is your decision.

![Safety factor against yield](images/guide/14-safety-factor.png)

**Views.** Choose **Views** beside the viewer, name the current view and **Save view**. A saved view keeps the camera, the quantity, the shape, the cut plane and hidden bodies, and can be picked for the report. Here, save the whole-plate von Mises view as "Whole plate".

**Export.** "Results at every node (CSV)" and "Reactions and loads (CSV)" are in the units shown; "Mesh and results (VTK)" opens in ParaView with every field in SI units.

**Run record.** At the bottom of the panel each run keeps what produced it: start and finish, the mesh, the solver, the ClearFEA, CalculiX and Gmsh versions, the slot (the solve lane and the host it ran on), the estimate, the stop limit and the solve time. **View deck.inp** shows the exact CalculiX input that was solved and **View solver.log** its log; both can be downloaded, so the run can be repeated on any CalculiX 2.21. The input is generated from the setup and cannot be edited. A run never changes after it is made: change the setup and **Run again** to get a new one.

![The run record with the solver input and log](images/guide/15-run-record.png)

## 9. Report

Open **Report**. Fill in the report title, document number, revision and prepared-by, choose the sections to include, tick the saved views to add as figures (here "Whole plate"), and pick the report's unit system. Company name and logo (PNG or JPEG up to 1 MB) are kept for all your reports. Choose **Save report options**.

Choose **Make the report**. ClearFEA draws a figure of each support and load and each picked view, then makes a Word file and a PDF printed from it. Both appear as download links when they are ready.

![The report figures and the download links](images/guide/16-report.png)

The report has twelve sections: about this report, project and revision, geometry and units, materials, mesh statistics, loads and supports with a figure each, solver settings and versions, result plots, the reaction and balance check, minimum and maximum tables, run warnings, and software and verification. It states the numbers only; it does not compare them with any code or standard.

## 10. Share, usage and storage

**Share.** In a run's panel, **Make a read-only link** gives a link to this run's results that anyone can open without signing in to ClearFEA (while the beta is private, only people Cloudflare Access lets through can open it). They see the model, the results and the run's record, and cannot change anything or see the rest of your work. The link is shown once, so copy it then. **Revoke the link** stops it working; making a new one replaces the old one.

![A read-only link](images/guide/17-share.png)

**Usage.** The title bar shows the solver time you used today; choose it, or **Usage** in your user menu at the top right, to open the Usage page: the solver time you used in all and each mesh and run with its lane, its seconds and, when nothing was counted, why. **Download CSV** saves the list. Meshing and solving count per started second while the job holds its slot on the solver; importing and reusing a mesh count nothing, and a job that fails through a fault in ClearFEA is not counted. A failed run says whose fault it was and why. If your server's administrator finds that a failure put down to your setup was really a fault in ClearFEA, they can reclassify it: the run then says so with their reason, and its time is returned and no longer counted. ClearFEA itself never refuses work for the time used; a server with a quota of its own shows the time left in the title bar instead.

![The Usage page with the tutorial's mesh and run](images/guide/18-usage.png)

**Storage.** The Usage page also lists what your files take. Geometry, setups, solver input, logs, results for the viewer and reports are kept. The raw solver output (`.frd` and `.dat`, downloadable from a run's panel) is removed 14 days after the run unless you choose **Pin to keep**; running the same setup again makes it again. Each account has a free allowance of 2 GiB.

**Profile.** **Profile** in your user menu at the top right opens your name and picture (a PNG or JPEG of at most 1 MB), the unit system your new projects start in (a project keeps its own once made), the names your new reports' title blocks start with (Prepared by, Checked by, Approved by) and your company name and logo, which print on every report. It also shows your usage and storage, the browsers you are signed in on with **Sign out the other browsers**, and **Download your data**: one JSON file with every record ClearFEA keeps about you, with your stored files listed by name and size (download each from its own page).

## 11. Other analyses and assemblies

The flow is the same for every analysis; what changes is the Analysis item and the loads offered.

**Assemblies.** A STEP file with several solid bodies is imported as an assembly. Bodies are listed under **Geometry** by their part names, each with one material. Touching faces of different bodies are found at import and tied together; review them under **Connections**, where **Show the bond** selects its two faces and you can accept or remove each one. Every body must be held, by a support or through a bond to a held body, or the run is refused. Stresses within a few millimetres of a bonded face can be off by up to about 13 percent; the results say so.

**Steady-state thermal.** Pick it under **Analysis**. Loads are fixed temperature, heat flux, convection, radiation to the surroundings and heat generation; faces with none of these are insulated. Materials need thermal conductivity, which the library does not hold, so enter it in your own material. Results are temperature and heat flux, with each load's heat flow and the heat balance in place of reactions.

**Thermal stress.** Solves the thermal analysis and then a static one on the temperatures it found, in one run. Enter the stress-free temperature under **Analysis**; materials need conductivity and thermal expansion. Structural supports and loads apply as well as the thermal loads. Conductivity, Young's modulus, Poisson's ratio and expansion may each be a table against temperature.

**Modal.** Natural frequencies and mode shapes of the bodies as the supports hold them, with no loads. Enter the **Number of modes** (up to 100) under **Analysis**. Modal runs use SPOOLES. A body no support holds has six rigid-body modes at or near zero. Mode shapes are unitless (scaled to a largest displacement of 1) and can be animated.

The verification cases in [docs/VERIFICATION.md](VERIFICATION.md) show each load and support type at work on a model with a known answer.

## 12. Units

Every value has its own unit list, so you can enter a pressure in MPa next to a force in lbf; the value keeps the unit it was typed in. The **Unit system** in the status bar (metric with mm, SI with m, or US with inches) sets the units offered first for new values and the units results are shown in. In the results you can change the units of each kind of quantity under **Units shown** without running again. The report has its own unit system, chosen in the report options. Inside, everything is stored and solved in SI units.

## 13. When something does not work

| What you see | What to do |
| --- | --- |
| The file's unit is wrong, so the part is 1000 times too big or small | Choose the right unit before **Confirm unit**. After a simulation uses the geometry its unit is locked; upload the file again. |
| An item in the tree has an orange ring | Hover over it, or open it: the panel lists what it needs. |
| **Run** is greyed out | **Solver** lists why, for example a body without a material, a model that is not held, or a mesh that is older than the setup. Each line names the item to fix. |
| "The mesh has … elements, more than … can solve" | Make the mesh coarser, use 4-node elements, or pick a solver with a higher limit, as the message says. |
| The run failed | The run says why and whose fault it was. A model that is not held (a singular matrix) or a mesh that fails on the geometry counts its solver time; a fault in ClearFEA does not. Open **View solver.log** for CalculiX's own messages. |
| The run was stopped at its stop limit | Raise the stop limit and run again, or make the mesh coarser. |
| A face is hard to click | Zoom in with the scroll wheel and orbit until the face looks towards you; the hover text says which face is under the pointer. |
| "This Google account is not invited" | Sign in again with the Google account you were invited with, or ask the person who invited you to add this one. |
| "Google sign-in could not start: the server answered HTTP 403" with a company filter's name (Zscaler, for example) | Your company's web filter blocks the site. Ask your IT to allow your ClearFEA server's domain, or sign in from a home network or a phone on mobile data (section 2). |
| Google says "Access blocked: ClearFEA has not completed the Google verification process" | Your address is not yet on Google's list of test users for ClearFEA. Ask the person who invited you to add it. |
| The Jobs line says "… in the queue" | Others' jobs go first; yours starts by itself, even if you close the page. |
| "The solver is offline, so no new imports, meshes, runs or reports can start" | The solver server stopped; the admin is told and restarts it by hand. Work already queued waits and starts when it is back. Try again later. |
| "You already have 2 … waiting to start", "The solver queue is full" or "You have started 30 runs today" | The beta's queue limits. Wait until one of your jobs starts, or until tomorrow (UTC) for runs. |

The live site is updated whenever a change is ready, often more than once a day during the beta. Reload the page now and then to get the newest version; a run that is going carries on unchanged.

## 14. Feedback during the closed beta

ClearFEA is being built from what you find, so every rough edge you report is useful, small ones included. Send it to the person who invited you, by whatever channel you usually use, with:

- **What you were doing**, and what you expected to happen.
- **What happened instead**, with a screenshot if you can (on Windows press Windows + Shift + S; on a Mac, Cmd + Shift + 4).
- **A link to the run**, if it is about one: in the run's panel choose **Make a read-only link** and paste it. Whoever opens it sees that run's model, results and record, nothing else of yours.

Also say where the guide or the screens left you unsure what to do next. Do not upload geometry you are not allowed to share: during the beta, the person running it can reach the files stored on it.
