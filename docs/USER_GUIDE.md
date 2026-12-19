# ClearFEA user guide

ClearFEA is a workbench for finite element analysis in the browser. You bring a part as a STEP file, set up the analysis, mesh it, solve it on the server with CalculiX, read the results and make a report. This guide starts with the tutorial, a steel plate with a hole, which takes you to your first result in about five minutes, and then goes through each workspace of the workbench in the order you use them on a part of your own.

You need a laptop or desktop with a current Chrome, Edge, Firefox or Safari and a mouse or trackpad. There is nothing to install. The workbench is made for a larger screen; the start page reads on a phone too.

ClearFEA is an analysis tool. It gives numbers for the model you set up and never says whether a design is acceptable: that judgement stays with the engineer. What it does not analyse, and the conditions under which a result can be wrong without anything failing, are on the [known limitations](LIMITATIONS.md) page.

<!-- The pictures in docs/images/guide/ are taken by the browser test E-15 (apps/web/e2e/e15-user-guide.e2e.ts), which every `make e2e` runs; it writes them over the committed ones with CLEARFEA_WRITE_GUIDE=1. apps/web/test/guidePictures.test.ts holds the list of pictures, the guide and the folder in step. -->

## Contents

1. [Before you start](#1-before-you-start)
2. [The start page](#2-the-start-page)
3. [The tutorial: your first result](#3-the-tutorial-your-first-result)
4. [The workbench](#4-the-workbench)
5. [Selecting and looking](#5-selecting-and-looking)
6. [Prepare: geometry](#6-prepare-geometry)
7. [Prepare: mesh](#7-prepare-mesh)
8. [Model: analysis and materials](#8-model-analysis-and-materials)
9. [Model: supports and loads](#9-model-supports-and-loads)
10. [Model: connections](#10-model-connections)
11. [Solve](#11-solve)
12. [Results](#12-results)
13. [Report](#13-report)
14. [Other analyses](#14-other-analyses)
15. [Units](#15-units)
16. [Your work, usage and storage](#16-your-work-usage-and-storage)
17. [Keyboard shortcuts](#17-keyboard-shortcuts)
18. [When something does not work](#18-when-something-does-not-work)

## 1. Before you start

**Looking without an account.** Open your server's address and go to `/app`. Without signing in you see the start page's Examples and Verification tabs: every example opens read-only in the real workbench, on its stored results, so you can turn the model, open every item of its setup and read its results and report. To change or run one you sign in and copy it into your own projects. A server may choose not to show its examples to visitors, and then `/app` asks you to sign in.

**Signing in.** Choose **Sign in**. The sign-in screen has a button for each way the server offers, **Sign in with Google**, **Sign in with GitHub** or both: choose one and pick the account whose email address the server knows you by. ClearFEA reads only your name and email address, to know who you are. With both, one address is one account: you can sign in either way once both have checked the address. A server running on your own computer has a login and password instead; the seeded test user is `alice`, password `alice-local` (see [Self-hosting ClearFEA](SELF_HOSTING.md)).

A server may have rules of its own about who is let in: a list of addresses, or a wait before a new account can run. When it refuses or holds a sign-in, the screen says why and what to do.

![The start page as a visitor sees it](images/guide/01-visitor-start-page.jpg)

## 2. The start page

The start page at `/app` is where every session begins. Its title bar holds the ClearFEA mark, your user menu (Profile, Usage, Sign out) and the theme. The **New** band across the top offers **Import a STEP file**, **Start from an example** and **Create in Triya Solid**, the modeller that comes after launch and is greyed until then. Below it are three tabs:

- **Projects**: your projects and folders, with **Recent** for those you opened last and the **Trash**. Choose a project or folder once to see its details on the right, where you can open, rename, duplicate, move or trash it, or open its **Project page**; double-click a project to open it. Items in the trash can be restored for 30 days and are then removed for good with their files. A duplicate holds the geometries and setups, not the meshes, runs or reports.
- **Examples**: twelve models set up and solved by ClearFEA, each with a picture of its result, one line on what it shows, its analysis type and how long it takes to solve. Choose one to read its details and **Open** it read-only.
- **Verification**: every check of the verification cases, with the reference value, ClearFEA's result and the difference between them. Double-click a case, or choose **Case page** in its details, for its page: what it checks, where its reference values come from, the mesh, date and versions of its stored run, and a table of its results as the mesh is refined. **Open in the workbench** opens it read-only like an example. Signed in, **Copy to my projects** on the case's page makes it a project of your own with its stored run; the Run panel of each of its runs then shows **Compared with the reference**: each check's reference value, the run's value and where it was read, and the difference in percent, read as the verification suite reads them. **Run it yourself** there goes to the Solver, and your own run is compared with the same reference values, also after you change the setup; a check the changed setup no longer has (a support taken away, a load case gone) says so on its row. [Verification results](VERIFICATION_RESULTS.md) says how they are made.

The foot of the side bar shows the solver time you used today and this month, the storage your files take outside the trash and the limit, and a line when you are over the limit or a run's raw output is removed soon (see [Your work, usage and storage](#16-your-work-usage-and-storage)).

**A new project.** **Import a STEP file** opens the new-project dialog: a title, an optional description, the project's default unit system and its starting point, an empty project or a copy of an example. **Create and open** opens the new project's workbench.

**The project page.** A project's details and the workbench's app menu lead to its project page: the project's geometries, simulations, a table of its runs with their state, duration and solver time, the latest report of each run, the runs shared by a link, and an activity log. **Open in the workbench** goes back to it.

## 3. The tutorial: your first result

The tutorial is the first example, a steel plate 300 mm long, 100 mm wide and 5 mm thick with a 10 mm hole through its centre. One end is fixed and a tensile force of 30 kN acts on the other, along the plate's length.

**What to expect.** Away from the hole the stress is the force over the cross-section: 30,000 N / (100 mm × 5 mm) = 60 MPa. At the sides of the hole it is about three times that: for a hole a tenth of the plate's width the stress concentration factor on the gross section is 3.03 (Howland; Peterson's chart gives 3.02), so about 182 MPa. With a Poisson's ratio of 0.32 the peak at mid-thickness is a little higher than this plane-stress value. Verification case V-03 checks the same plate to 1 percent.

**Start here.** The first time you sign in, the start page opens on the Examples tab with the plate marked "start here". Choose **Start here**: the plate is copied into your projects and its workbench opens with a short tour, "Your first run", in a card at the foot of the viewer. **No, thanks** takes the mark away; the plate stays on the Examples tab, where **Open** and then **Copy to my projects** in the title bar make the same copy at any time.

![The tutorial marked "start here" on the Examples tab](images/guide/02-start-here.jpg)

The tour has six steps. **Next** and **Back** move between them, and each step opens the item it talks about, so the workspace and the panel on the right are that step's.

1. **Look at the geometry.** The plate opens in the Prepare workspace. Drag in the viewer to turn it, scroll to zoom and right-drag to move it.

   ![Step 1 of the tour: the geometry](images/guide/03-tour-geometry.jpg)

2. **Check the material.** Carbon steel AISI 1025 from the material library, with its Young's modulus and Poisson's ratio in the units they were entered in.

   ![Step 2 of the tour: the material](images/guide/04-tour-material.jpg)

3. **See the support and the load.** The fixed end at x = 0 and the pull of 30 kN on the end face at x = 300 mm; the faces each acts on are highlighted. **Show the load** opens the pull.

   ![Step 3 of the tour: the load on the end face](images/guide/05-tour-load.jpg)

4. **Press Run.** The Solve workspace opens on the Solver panel with the run's estimate. Press **Run** there; the tour waits for the run. The tutorial's mesh has a few elements that the mesh's quality gate warns about, which the panel lists above **Run** (see Run below); they are too few for the run to wait for a tick.

   ![Step 4 of the tour: the Solver panel before the run](images/guide/06-tour-run.jpg)

5. **Read the result.** When the run has finished its result opens in the Results workspace: the von Mises stress, highest at the sides of the hole. **Min and max** marks the largest value, about 183 MPa, and the panel on the right lists it.

   ![Step 5 of the tour: your own result](images/guide/07-tour-result.jpg)

6. **Make the report.** Press **Make the report** on the right. The report of the run comes as a Word file and a PDF.

   ![Step 6 of the tour: the report ready to download](images/guide/08-tour-report.jpg)

**Done** closes the tour. The copy is an ordinary project of yours: change anything in it and run it again. The sections below go through each workspace on a part of your own, using the same plate. To follow them with the tutorial's file, download **[plate-with-hole.step](../apps/web/public/tutorial/plate-with-hole.step)** (19 KB; every ClearFEA server also serves it at `/tutorial/plate-with-hole.step`).

## 4. The workbench

![The workbench](images/guide/09-workbench.jpg)

**The title bar** holds the app menu behind the ClearFEA mark (Start page, New project, Open, the project page and your recent projects), the project and file open, whether everything is saved ("All changes saved."), the **workspace switcher**, **Search commands** (Ctrl+K), the solver time used today, the **Help** menu (the user guide and the keyboard map), the theme and your user menu.

**The four workspaces** follow the work on a part, and the switcher (or Ctrl+1 to Ctrl+4) moves between them:

- **Prepare**: the geometry, its bodies and coordinate systems, and the mesh.
- **Model**: materials, connections between bodies, supports, loads and the analysis type.
- **Solve**: the solver, the estimate and stop limit, the runs and their files.
- **Results**: the results of the run open, and the report.

A workspace shows its own tabs of the **ribbon**, then **Tools** (units, files, the view, help). **Model info** on the Tools tab lists what the model is made of: its bodies and faces, the mesh runs use with its nodes and elements, the analysis type and the unit system. A greyed command is planned and not built yet; its tooltip says when. Ctrl+F1 folds the ribbon to its tabs. Changing workspace never changes the model, and opening an item in the tree moves to the workspace and tab it belongs to. The mark on a workspace is the worst of its items' marks.

**Search commands.** Ctrl+K, or **Search commands** in the title bar, finds any command of the four workspaces by its name or by the words of its tooltip: "fixed support" finds **Fixed**, "paraview" finds **VTK**. Each command found says where it stands on the ribbon and its key. Use the arrow keys and Enter, or click: the workbench moves to the command's workspace and tab, marks it there for a moment and starts it, as its button does. A list, such as **Quantity**, gets the keys instead. A command that cannot be used yet (one waiting for the setup or for a run's results, or one planned or not built yet) is listed with the reason, and choosing it only moves to where it stands. In Simple mode the search finds only the commands Simple mode shows.

**The tree** on the left lists the project's geometries and simulations. The open simulation unfolds in this order: **Analysis settings**, **Geometry** (its bodies and **Coordinate systems**), **Connections**, **Mesh**, **Materials**, **Supports**, **Loads** (**Thermal conditions** in a steady-state thermal analysis), **Solver**, **Runs** and **Report**. A green dot means the item is complete; an orange ring means something is missing, and hovering over it says what; a red dot means a problem to fix. A row framed in orange has a warning about it in **Messages**. A body left out of the mesh and the solve, which **Suppress body** will do once it is built, has its name struck through in grey, beside a grey struck mark. F2 renames the item open and F3 finds rows of the tree by name.

**The viewer** in the middle draws the model, the mesh or the results. Section 5 says how to select and look.

**The settings panel** on the right shows the item open in the tree. Every panel reads in the same order: the name and description, what the item acts on, its values, its axes, then an **Advanced** part where it has one. The help icon beside a field opens this guide at the part about it.

What you change in a panel is shown at once everywhere (the tree's marks, the viewer, the messages) but is kept as unsaved changes until you press **Enter** in one of its fields or its **Save**, open another item or workspace, or press **Generate** or **Run**, which save first. **Esc** or **Discard** puts the saved values back. A value marked as wrong is never saved: correct it first.

**Simple and Advanced.** At the top of the settings panel, **Simple** shows the essential commands and settings and **Advanced** every one. Your default is on your Profile page; the switch in the panel sets it for one simulation. In Simple mode an item whose advanced settings differ from their defaults says "advanced settings changed".

**The dock** under the viewer has two tabs. **Messages** lists what stops a run and every job that failed, stopped or was cancelled, each with **Go to object**; a job's new message shows for 5 seconds and then stays as a count in the status bar. **Log** shows the open run's solver log.

**The status bar** at the foot shows the unit system, what is selected, the project's jobs (imports, meshes, runs, reports) with their state, the message counts, the versions of the engines and whether the server answers. On every page it ends with the links the site gives (Home, Status, Terms, Privacy, where it has them) and the commit of ClearFEA that is running, which opens that commit of the source. Click a job to open it. F11 gives the viewer the whole screen and Esc brings the rest back.

## 5. Selecting and looking

**Turning the model.** Drag to orbit, right-drag to pan, scroll to zoom. **A**, F7 or a double click on the background fits the model to the viewer; the view cube at the top right, or the number pad (1 front, 3 right, 7 left, 9 back, 8 top, 2 bottom, 0 isometric), looks from a side. Hover over a face to see its number, type and area.

**The selection filter.** The row at the viewer's top left picks what a click selects: **Body**, **Face**, **Edge** or **Vertex** (Ctrl+B, Ctrl+F, Ctrl+E, Ctrl+P, or 1 to 4). Only the filters that the open panel can take are offered, and when only one applies it is chosen for you: a pressure takes faces, a fixed support faces or edges. Click to select, click again to unselect; Shift adds and Ctrl removes. Ctrl+A selects all shown of the filter, and **I** (or **Information** on the selection bar) lists the selection with its sizes. **Clear** on the selection bar, or Esc, unselects.

**Box select.** **B**, or **Box** beside the filter, makes a left drag draw a box: from left to right it takes what lies wholly inside, from right to left what it touches, and only what can be seen. Shift and Ctrl add and remove as for a click.

**The right click.** A right click on the model opens a menu: **Select other**, which lists what lies under the pointer from front to back so that a face behind another can be picked, and, in Advanced mode, **Invert selection**. In Advanced mode too, **Expand** (on the menu and on the selection bar) adds to the faces selected:

- **Extend to adjacent**: the faces that meet the selection along an edge that bends by no more than an angle you set (20° by default), one ring at a time; press it again for the next.
- **Extend to limits**: the same, again and again until nothing more meets the selection that smoothly: every tangent face.
- **Flood blends**: the fillets joined to the selection, and the fillets joined to those. A fillet here is a face with a radius that meets the faces on both of its sides smoothly, within the same angle, as a fillet rounds an edge; a hole's wall or a shaft's is not one, though it has a radius. From a face it takes the fillets round it; from a fillet, the fillets it runs into.
- **Same area**: every shown face of the same area.
- **Same fillet radius**: every shown fillet of the same radius as a fillet selected (cylinders, spheres and tori whose radius is within a thousandth of it).

Hidden faces are neither taken nor crossed.

![Faces selected, and the menu of a right click](images/guide/10-selection.jpg)

**Hiding.** **H** hides what is selected. F9 hides the bodies of the selection, Ctrl+F9 shows only them, Shift+F9 shows every body again; F8 hides the faces selected and Shift+F8 shows them. **Show all** on the Tools tab, or beside the line that says what is hidden, brings everything back. Hiding only changes what you see: a hidden body is still meshed and solved, and hiding never changes a selection or the setup.

**Render mode, section and views.** F6 moves through the render modes (shaded with edges, shaded, see-through and hidden lines); **Style** in the viewer's toolbar and **Render mode** on the Tools tab list them. **X**, or **Section view**, cuts the model with a plane across x, y or z, moved with its slider; faces inside, a bore say, can be picked through the cut. **Named views** saves the camera, the hidden bodies and, on results, the quantity, shape, legend and cut under a name, to go back to them and to use them as the report's figures.

## 6. Prepare: geometry

**Import a STEP file.** In an empty project, **Import STEP** on the Prepare workspace's Geometry tab (or the Geometry panel's **Upload a STEP file**) takes a `.step` or `.stp` file with solid bodies; surfaces, shells and wire geometry are not taken. A file that holds open surfaces beside its solids, such as construction surfaces, is imported with its solids alone: **Check geometry** and the Messages pane say how many faces were left out, and to bring them in you close them into a solid in your CAD system and upload the file again. Faces that may be a body of the file (a solid whose shell came out open, or surfaces that close a volume) are not left out without your word: Check geometry stops a simulation on them and offers **Leave the loose faces out**. Your browser reads the file first: a file that is not STEP, cannot be read or holds no solid is refused at once, before anything is uploaded. A file that reads well is drawn in the viewer straight away, with its bodies, faces, size and volume, while the server imports it; when the import is done the server's own picture takes over.

**Confirm the unit.** ClearFEA reads the length unit from the file and shows the size it gives: here mm, so 300 × 100 × 5 mm. If the part was drawn in another unit than the file says, choose that unit; the file is then imported again in it. Choose **Confirm unit**, then **Start setup**.

![The unit read from the STEP file, waiting to be confirmed](images/guide/11-confirm-unit.jpg)

A geometry's unit is locked once a simulation uses it; to change it, import the file again. **Simulations** in the tree starts another simulation on any confirmed geometry of the project.

### Bodies

A STEP file with several solid bodies is an assembly. **Bodies** on the Geometry tab, or Geometry in the tree, lists them by their part names, each with its material and whether it is solved.

Each body's row also gives its volume and, once its material has a density, its mass. Choose a body to open its panel: **Name** renames it (**F2** goes to that field), and the name is used in the tree, the viewer and the report; clear it to go back to the part name in the file. **Colour in the viewer** paints the body's faces (**Back to grey** undoes it); the colour changes nothing in the analysis. The panel also shows the body's faces, volume, mass, centre of mass and box, and **Isolate in the viewer** shows that body alone. The viewer's own Bodies list has the same colours and, per body, **See-through**, which draws that body see-through whatever the render mode the rest is in, and **Isolate**. Like hiding, see-through only changes what you see: the body is still picked, meshed and solved, stays see-through as you move between the workspaces, and is not kept in the setup or a named view.

### Measure and mass properties

**Measure** on the Geometry tab's Inspect group reads what is selected. One face gives its area, and a cylinder's radius; one edge its length, and a curved edge's radius; one vertex its place. Two entities give the least distance between them, with its x, y and z parts and an orange line between the two nearest points, and the angle between two flat faces, two straight edges or one of each. Distances are measured on the faceted model the viewer draws, so on curved faces they can be off by a few hundredths of a millimetre.

**Mass properties** gives the volume, mass, centre of mass and moments of inertia (about the centre, along the global axes) of all bodies together or of one body chosen in the panel. Mass and moments need a density on the body's material; without one the panel gives the volume and centre of volume and says which body has none.

### Saved selections

A saved selection is a named set of bodies, faces or edges, kept with the simulation. **Saved selections** in the tree, just below Geometry, lists them with how many entities each holds, their area, length or volume, and its type: **Manual** for one you saved, **Imported** for one the CAD file named.

**Save one.** Select faces, edges or bodies in the viewer, then press **N**, or choose **Saved selection** on the Geometry tab, or **Save** in the Saved selections panel. It is called Selection 1, 2 and so on; open it from the tree to rename it (**F2**), to replace what it holds with what is selected (**Use the selected**), or to show it in the viewer. Vertices are not kept in saved selections.

**From the CAD file.** A body or face whose name in the STEP file begins with `NS_` becomes a saved selection of the same name without the prefix, `NS_fixed` giving **fixed**, when a simulation is set up on the geometry. **From CAD names** on the Geometry tab, or in the panel, adds those the simulation does not have yet. A changed imported selection changes this simulation only; the file is not touched.

**Scoping by one.** A support, a load or a local mesh size has a choice above its faces, edges or bodies: **Picked in the viewer**, or one of the saved selections of that kind. Scoped by a saved selection, the item always holds what the selection holds: change the selection and every item it scopes follows. The selection's panel lists the items it scopes. Deleting a saved selection leaves those items on the entities they hold at that moment, picked in the viewer.

### Preparations

A preparation is the model as a simulation uses it: the first one, **Preparation 1 · As imported**, is the model as the import read it, and every fix applied to the geometry (for example **Re-import with options**) makes a new one, numbered in order with its last step beside the number, such as **Preparation 2 · Heal**. A preparation is never changed, so you can always go back. Once a geometry has more than one, they are listed under it in the tree, the current one marked **current**. Open one to rename it (**F2**; clear the name to go back to its number) or to **Go back to this preparation**. **Preparations** on the Geometry tab's Prepare group shows the history: every preparation with its steps, its bodies and faces, and the simulations set up on it.

**The mapping report.** A simulation stays on the preparation it was set up on until you move it. When a new preparation is made, the mapping report of each simulation on the geometry opens, one after another. It says where each support, load, body, bond, local size and saved selection would go in the new preparation, in three groups: **Ambiguous** (more than one place fits, or part of it is gone: choose where it goes, or **Leave it out**), **Unmatched** (not found: left out, so it shows as missing input) and **Matched** (found, and moved as it is). A new preparation that scales the model also lists what of the setup is scaled with it and what is kept (see **Scale** below). While the report is open the viewer shows the new preparation; **Show** marks an item on it. **Accept and move the simulation** needs a choice on every ambiguous item; **Keep it where it is** leaves the simulation on its preparation; **Decide later** leaves the report for now and goes on to the next simulation's. Until you accept or keep it, the simulation and its Geometry node carry the **outdated** mark (circular arrows), and Geometry's panel opens the report again. A mesh made on another preparation than the simulation's is marked outdated too: generate it again before a run.

### Split, imprint and suppress

The Geometry tab's Prepare group changes the model a simulation is set up on. Each command opens a panel: **Preview** says what the step would do, as counts of bodies, faces and edges before and after it, and **Show** marks in the viewer what it would take away; **Apply** makes it a new preparation (see [Preparations](#preparations)), and **Go back to** the preparation before undoes it. A step is added to the preparation the viewer shows, the one the open simulation is on. With a simulation open, Apply opens its mapping report at once, with the step's counts on top and **Go back to** the preparation before, which makes that preparation current again and keeps the simulation where it is.

**Split by plane** cuts a body in two along a plane, for example at a plane of symmetry. Choose the body (or select it in the viewer and **Use the selected body**), the plane's **Position**, which starts at the body's centre, and its **Normal**: along x, y or z, or another direction typed in. The viewer draws the plane in orange, with a line along its normal. **Keep** both sides, the side the normal points to, or the other side. Each side becomes a body with faces of its own; two sides kept touch at the cut and are bonded as touching bodies are.

**Imprint** splits the faces where bodies touch, so the part two bodies share becomes a face of its own on each, on which a load or a bond can be put exactly. An import does this by itself where bodies meet exactly; the command is for a model imported earlier, and for bodies you want imprinted within a tolerance of your own. The preview says how many interfaces it found. In Simple mode it imprints every body within 0.1 mm; in Advanced mode choose the bodies (none means every body) and the **Tolerance**, how far apart two faces may be and still count as touching. Imprint never closes a gap: a tolerance that would move a face is refused, and so is one of 1 % of the model's size or more.

**Suppress body** leaves bodies out of the model, so they are in no mesh and no run: tick them, or select them in the viewer and use them. A suppressed body stays listed under Geometry, struck through and marked suppressed, and needs no material. It is named as it was in the preparation it was suppressed from, with that preparation beside it, such as **Body 1 of Preparation 2**: bodies are numbered afresh in each preparation, so a body kept may now carry the number it had. Open its row to **Apply** its return: a new preparation with the same steps and the body kept, which comes back with no material.

**Scale** puts a model read in the wrong unit at its true size, or scales it on purpose. Open it from **Model units** on the Geometry panel: choose the unit the file was really drawn in, or type a factor between 1/1000 and 1000; the panel gives the model's size now and scaled. The whole model is scaled about the origin, and the mapping report follows every face. When you accept it, what you typed on the model is scaled with it: the points of remote loads, free surfaces and axes, coordinate systems' origins, classification lines, and the mesh's sizes and regions, so that the mesh is the same mesh of the larger or smaller model. The report lists each, as it was and as it becomes, before you accept. A prescribed displacement and a formula in x, y and z are kept as you typed them, since a scale cannot tell a motion or a formula's physics from a place on the model: the report names them with their values, and until you change one or keep it as typed, it is a **Warning** before each run that reads it (see Run below). Pressures, forces and the other loads, temperatures and materials keep their values.

**Fix interferences** mends bodies that overlap, such as a part modelled sunk into another or a pin drawn larger than its hole. **Check geometry** lists each such pair on its **Interferences between bodies** row, with the volume they share, and a mesh of bodies that cross each other carries a Warning in **Messages**; both offer **Fix interferences**. Where two bodies overlap, the step subtracts the smaller from the larger, so the space they shared belongs to the smaller alone; the two then meet face to face and are bonded there, as touching bodies are. The smaller keeps its faces, and the larger keeps every face the cut does not reach, so loads and supports on them stay put through the mapping report. The preview says how much each pair shared and each body's volume before and after. In Simple mode it fixes every pair; in Advanced mode tick the bodies, or select them in the viewer and use them. A cut that would leave the larger body in two pieces, or nothing of it, is refused with what to do: split it first, or suppress one of the two. Where a body is in the file twice in the same place, as a body copied onto itself in the CAD system, the row says that the two are the same body and offers **Suppress the copy**, which opens **Suppress body** with the copy ticked; run with both and the part is twice as heavy and twice as stiff, which the Warning before the run says.

### Share topology

**Share topology** (Advanced mode) makes a group of touching bodies one part. Where two bodies of a group meet, the step cuts them by each other so that they have one face between them; the mesh puts common nodes on it, and no bond is written inside the group. Bodies in no group, and bodies of two different groups, stay bonded as before. Tick the bodies of the group, or select them in the viewer and **Use the selected bodies**; **Add a group** makes another, cut on its own. **Preview** says how many shared faces the step makes, and **Apply** makes it a new preparation, as every step does. With no simulation open the step is added to the current preparation, the one new simulations are set up on; when the viewer shows another model, choose the bodies by name.

The bodies of a group must meet exactly, face on face. A group of one body, a body in two groups and a body that touches no other body of its group are refused before anything runs; bodies that overlap, or lie on each other with a gap too small to see, are refused by the step itself: make them meet exactly in your CAD system, or leave one of them out of the group, where it stays bonded. What changes for a group:

- Its bodies are meshed with tetrahedra, since hexahedra and tetrahedra cannot share nodes. A mesh on **Automatic** gives them tetrahedra and says why; a body that the open simulation's mesh sets to be swept is refused in the panel: set its method to Automatic or Tetrahedra first, or leave it out of the group.
- A shared face is inside the part: a load, support or thermal condition on it, and a bond between two bodies of the group, are refused at the run.
- Where bodies of two materials meet at a shared face, the stresses drawn there are averaged across both materials; bonded bodies keep each side's own.
- A split or an imprint of a body that shares faces is refused after the share step: go back to the preparation before it and put the split or imprint first.

### Defeature, merge faces and collapse edges

Small features that do not matter to the result (a small hole, a fillet, a thin strip face left by the CAD system, a very short edge) still force small elements around them. Three steps on the Geometry tab's Prepare group (Advanced mode) deal with them, each previewed and applied as a new preparation like the steps above. **Small features** lists them with a hint each and, in Advanced mode, offers the step on each row: **Merge** or **Remove** for a small or sliver face, **Collapse** for a short edge. The step opens with its width, length or face filled in, ready to preview.

**Defeature** removes features from the solid, and the faces around them grow over the gap. **Remove** holes up to a diameter, fillets up to a radius or chamfers up to a width, in the bodies ticked (none means every body), or **The faces picked**: select the faces of a feature in the viewer, for example a hole's wall and its bottom, and **Use the selected faces**. A hole is a ring of cylinder or cone faces about one axis; a fillet a round of one radius between two faces; a chamfer a flat bevel. **Faces to keep** keeps any feature that holds one of them, for example a hole a bolt goes through. Each feature is removed on its own and kept, with its reason, where its body would not stay one closed solid. The preview lists each feature found, removed or kept, with its size, the share of its body's volume it changes and **Show**, and the volume before and after with the change in percent, for each body it changes where the model has several. A step that changes a body's volume by more than 5 %, or a feature that does so alone, is marked in orange, with a note naming the body and the feature: a bore, a slot or a pocket that gives the part its shape is found as readily as a small hole, so check that it is one to remove, and keep it by listing a face of it under **Faces to keep** or by entering a smaller size. Nothing is refused; once applied, the step's panel and the mapping report show the same, and **Go back** undoes it. Loads and selections on a face that is gone are left out by the mapping report; a face that grows over a hole keeps what was on it. A body that shares faces with another (Share topology) is refused: defeature it before the share step.

**Merge faces** and **Collapse edges** change the mesh's view of the model, not its shape. **Merge faces** takes every strip face narrower than the **Largest width** (a face at least four times longer than it is wide) out of the model, and the faces beside it meet at one of its long edges; **Collapse edges** takes every edge shorter than the **Longest edge** out, and its two ends become one point. The surfaces do not change, so the volume stays; the preview states the **Deviation**, how far the mesh may leave the CAD shape where something was taken out, at most the width or length bridged. Both are for features far smaller than the mesh: a width or length of 0.1 % of the model's size or more is refused, since the mesh's check of the model would refuse every mesh of it, and a larger feature is removed with Defeature.

### Coordinate systems

A force, a remote force and moment, gravity and a prescribed displacement are given along the global x, y and z axes unless you pick other axes. **Coordinate system** on the Geometry tab adds one: enter its x direction and any direction in its x-y plane, both in global axes (for example x along 1, 1, 0 for 45° between global x and y); the panel shows the three axes it gives and the viewer draws them as red, green and blue arrows. Then set **Axes** on the item to that system. A system an item uses cannot be deleted until the item's axes are changed. Results can be read in a system too (see [Results](#12-results)).

## 7. Prepare: mesh

**Mesh 1** under **Mesh** in the tree, or **Settings** on the Mesh tab, holds the mesh's settings. The Size and Method groups of the Mesh tab add items under the mesh in the tree, each with its own panel.

### Mesh settings

A new simulation's mesh needs nothing set: **Fineness** (1 very coarse, 10 very fine, 5 to start) gives the largest element as a share of the model's diagonal, about 3 percent at 5, and the panel says what that is on your model. The **Preset** sets how fast elements grow and how closely they follow curves: **Mechanical** for static, thermal and modal runs, **Nonlinear** finer and more even, **Custom** when you set one of its values by hand. The **Element order**, under Advanced, is second order (10-node tetrahedra, or 20-node hexahedra where a body is swept) by default, which is what stresses need. First order (4-node tetrahedra) is far too stiff for stresses and displacements, so a static, modal or thermal stress run on it is refused; it is for a steady-state thermal run only.

In Advanced mode the panel's Advanced part also holds the **Global size** (the largest element, entered; empty, fineness gives it), the **Minimum size**, **Curvature capture** with its angle, the **Growth**, **Proximity capture** with the elements across a gap, the **Volume algorithm**, the **Elements through the thickness** of a swept body and the **Integration of hexahedra**. Proximity capture fills every narrow gap of a body with elements across it; on a thin part it can triple the element count, so turn it off or use Gap refinement on the gaps that matter. A mesh made before fineness existed keeps its global size alone, and **Use fineness and presets** moves it over. The tutorial enters a **Global size** of **5 mm**.

### Mesh sizes

**Local sizes.** Select the faces, then **Face size** on the Mesh tab (or **Add a local size on faces** in the Mesh panel) adds a smaller size on them; **Body size** and **Edge size** do the same for bodies and edges. The tutorial has a local size "Hole" of **0.5 mm** on the hole's face. Elements grow from a local size to the global size. A size on faces or edges may also make the mesh finer in a body that touches them. In Advanced mode a size is **Soft** (the largest there; curvature may go finer) or **Hard** (exactly that size). A hard size on a face with small holes can bring each hole's rim down to three elements: give the holes their own edge size.

In Advanced mode the Size group also has **Vertex size** (select vertices with the Vertex filter first), **Edge divisions** (a fixed number of elements along the edges selected; on the edge linking a swept body's ends it sets the layers), **Sphere of influence** and **Box of influence** (a size inside a region, drawn in the viewer in orange while its panel is open; **Centre on the selection** puts it on what is selected) and **Gap refinement** (elements across the gap between two faces).

### Mesh method

The mesh's **Method** is **Automatic**: every body that can be swept gets 20-node hexahedra, every other body tetrahedra, and the mesh's summary says why for each. A body can be swept from one end face to the other (one-to-one, such as a bar or a plate with through holes), through the levels of a stack (a stepped shaft, a hub on a flange, a plate with a boss or a blind pocket) or round an axis (a ring or a tube whose section stays off the axis), or in blocks: a body with no sweep direction of its own, such as an L-bracket or a T-bracket, is cut at its inside corners into blocks that are each swept along their own axis and share their nodes where they meet (the model itself is not cut). A body is all hexahedra or none. **Sweepable bodies** on the Mesh tab (or **Show sweepable bodies** in the Mesh panel) lists each body's sweep class, or why it has none with **Show the faces in the way**; once a mesh is made, it also says what each body got, and which kind of sweep. A stacked or revolved body, or one in blocks, whose walls are much thinner than the mesh size also gets tetrahedra when hexahedra two across its walls would take several times the elements its tetrahedra would, or more than a part may have, and the summary says so with the counts. A body in blocks also gets tetrahedra when a small feature, such as a pin hole, would leave some of its hexahedra more than 10 times as long as they are wide, the line at which the quality limits warn. Where the general quad mesher makes a section, it follows the mesh size alone, so a body can be swept with fewer elements across its walls than **Elements through the thickness** asks; the summary then says how many it has, and a smaller mesh size gives it more. With proximity sizing on, as it is by default, the tetrahedra are refined across thin walls as well, so such a body is swept more often; a mesh size nearer half the wall thickness gives it hexahedra.

In Advanced mode **Blocks** (on by default, or **Blocks** on the Mesh tab's Method group) lets bodies be cut into blocks; with it off, those bodies get tetrahedra. **Method per body** gives the bodies selected **Tetrahedra** or **Swept hexahedra** whatever the mesh's method, and **Source and target** picks the two end faces of one body's sweep: select a face of the body, then **Use the selected face**. A picked face must be one of the ends the sweep analysis finds, or the body gets tetrahedra with the reason; a body meshed in blocks has no end faces to pick. When the geometry is prepared again, each method moves with its bodies.

**Generate.** **Generate** (or **G**) meshes on the server; it counts solver time like solving, a few seconds for the tutorial. The viewer then shows the mesh, with a line that offers **Go to Model**, and the panel the element and node counts and a quality summary: the ratio of inscribed to circumscribed sphere radius per element (1 for a regular tetrahedron) and the smallest scaled Jacobian. A handful of elements below 0.2 is normal; many are a sign that the size is too large for a thin or small feature. The tutorial's mesh has about 25,000 elements and 46,000 nodes.

![The tutorial's mesh, finer around the hole](images/guide/12-mesh.jpg)

A mesh is reused while its settings and the geometry stay the same, so running again does not mesh again. **Add mesh** in the Mesh panel makes "Mesh 2" with the same size and order, to try a finer or coarser mesh beside the first; one mesh is marked "used by runs", and **Use this mesh for runs** in another's panel moves the mark.

### Mesh quality

Every mesh is graded on the quality limits: an element outside a limit that blocks a run (an inverted or flat element) stops the run, and an element outside a warning limit (a sliver, a large aspect ratio, a sharp angle) is counted and shown; a run asks you to acknowledge the warned elements first only when they are more than 0.2 % of the mesh's elements, or more than 5 % of one body's (see Run below). The badge on the mesh's row of the tree, on the dock's **Quality** tab and in the Mesh panel is green when no element is outside a limit, yellow when some are outside a warning limit and red when a run is blocked.

**Repair**, in the Mesh panel, is **Automatic** for a new simulation: after meshing it repairs sliver tetrahedra in the patches around them only, and when it changes the mesh the mesh is also made without repair and the repaired one is kept only if it is no worse. Meshing then takes two to three times as long. **Off** keeps the mesh as the mesher makes it. A simulation made before this setting was shown has repair Off until you change it. In Advanced mode with all settings shown, the repair's target (the SICN at or below which an element is repaired, and an edge ratio above which it is) can be set.

The Mesh tab's **Quality** group works on the mesh shown, or the one runs use:

- **Quality report** opens the dock's **Quality** tab: each limit with how many elements are outside it (**Show** draws them), and in Advanced mode every metric per element shape with its smallest, largest, mean, spread, tail and share outside the limits, and a histogram whose bars draw their elements when clicked. **Isolate failed elements**, **Isolate warned elements** and **Isolate failed element bodies** show them in the viewer, and **Create saved selection of failed elements** (or warned) saves them under Saved selections to show again later; a mesh made again has elements of its own. The dock's **Statistics** tab has the node and element counts, the elements by type, the degrees of freedom, each body's method and what curving and repair did.
- **Colour by quality** colours each element by the limits (grey within every limit, orange outside a warning limit, red outside one that blocks a run) or, from the **Mesh quality** panel in the viewer, by one metric, red the worse end.
- **Worst elements** shows the 25 worst elements of a metric and points the view at the worst; click another in the panel's list to go to it.
- **Section cut** cuts the mesh with a plane and shows whole elements on the near side, to see the elements inside.
- **Repair** (Advanced) opens the Mesh panel at the Repair setting.

A mesh made before each element's quality was kept shows its summary but cannot be coloured: change a setting and generate it again.

### Mesh export

**Mesh file**, in the Mesh tab's **Export** group (Advanced mode), saves the mesh shown, or the one runs use, as a file for another program. Pick the format and the unit the lengths are written in (the project's to start with), then **Download**:

- **MSH**: Gmsh's mesh file, version 2.2, which Gmsh and most meshing tools read. Each body is a named volume group and each face of the model a named surface group of the element faces on it.
- **VTK**: a legacy VTK file for ParaView: the elements, each with its body's number.
- **UNV**: an I-DEAS universal file, as Salome and Code_Aster read it, with a named group for each body and each face.
- **BDF**: Nastran bulk data: the nodes and the elements, with each body's number as the elements' property number (the file's comments say which body each is).

Nodes are numbered as in the solver deck, so a node of the file is the node of the same number in `deck.inp`. The file holds the mesh alone: materials, supports and loads stay in the simulation, and a run is always solved from the deck ClearFEA writes. A large mesh takes a few seconds to write; the dialog says when the file is saved and how large it is.

## 8. Model: analysis and materials

### Analysis type

**Analysis settings** in the tree (the Model workspace's Analysis tab) picks the analysis: linear static, the default, steady-state thermal, thermal stress or modal. Section 14 says how the others differ. A linear static or thermal stress analysis shows **Large deflection: Off**: displacements are taken as small and the bodies keep their undeformed stiffness and shape; large deflection comes with the nonlinear analyses of a later release.

### Output requests

In Advanced mode, **Output requests** under **Solver** in the tree (and on the Analysis tab) chooses which results a linear static or thermal stress run keeps: **Stress**, **Strain**, **Reactions** and **Error estimate**, all ticked by default. The displacement is always kept. A result left out is not written by the solver, so the run's files are smaller, and the result view, the summary and the report leave it out too: without the stress there is no von Mises, Tresca or principal stress and no safety factor; without the reactions there is no reaction or load balance. The error estimate is read beside the stress, so it is kept only with it.

### Materials

**Library** on the Materials tab picks a material from the library or from your own materials: the library holds 24 metals from MIL-HDBK-5G and a generic structural steel (A709 Grade 50) from FHWA and NIST documents, with the source shown with each value. Check the values against your own material's data: they are generic, and the yield and tensile strengths are minimums for one product form or grade. The structural steel's Young's modulus, thermal expansion and conductivity are also tables against temperature, which a thermal or thermal stress analysis reads, to 700, 750 and 800 °C; above a table's last row the solver holds its last value. **New material** adds an empty one to fill in: Young's modulus and Poisson's ratio are required, density is needed for gravity and centrifugal loads, thermal expansion for temperature loads, and yield strength for the safety factor. Tensile strength is kept with the material and printed in the report; the solver does not use it. A material you add is kept in your materials for later simulations.

With one body, the material is given to it at once. With several, each body gets its material in the list of bodies (**Assign to bodies**).

## 9. Model: supports and loads

Supports and loads act on what is selected: select the faces in the viewer first (section 5), then choose the command on the Supports or Loads tab, and the new item takes them. To change them later, select others and choose **Use the selected face** (or faces) in the item's panel, or **Remove all faces**.

### Supports

**Fixed**, **Displacement** (a prescribed displacement), **Frictionless**, **Symmetry** and **Elastic support** (springs normal to the face). A frictionless support and a symmetry support hold their flat faces normal to themselves and let them slide in their plane; **Symmetry** is the same hold named for a symmetry plane, where half or a quarter of a symmetric part is modelled. A fixed support or a prescribed displacement can also hold edges, for a line support: with the Edge filter, click the edges and choose **Use the selected edges**. Stresses right next to a held edge are not meaningful (a line support is a point of infinite stress in theory); the reaction is exact. A prescribed displacement in a coordinate system holds or moves the faces along that system's axes.

In Advanced mode, **Cylindrical** holds cylindrical faces, such as a bore on a pin or a shaft in a bearing, in the directions of each face's own cylinder: **Radial** (towards or away from its axis), **Tangential** (round it) and **Axial** (along it), each **Fixed** or **Free**. A new one holds the radial direction only, so the face keeps its radius but may turn about its axis and slide along it; fix the tangential or axial direction too, or add another support, to stop those. Like a frictionless support it holds both ways (the face does not lift off). The axis of each face is found from its mesh, so it is the cylinder the solver sees; a face whose mesh nodes do not lie on one cylinder (a flat or conical face, or a narrow strip one element across) is refused with the reason before the run, and so is a face with so few elements along and round it that its nodes fit two cylinders (half a bolt hole through a plate one element thick): give it a face size so more elements span it.

### Loads

**Force**, **Pressure**, **Remote force and moment** and **Hydrostatic pressure** act on faces; **Gravity**, **Rotational velocity** (a centrifugal load) and **Thermal condition** (a uniform temperature change) act on every body. A force is a total, spread over its faces in proportion to their area; for a load per area use a pressure. A force can act on edges instead, spread along them in proportion to their length, or on vertices, shared equally among them: select the edges or vertices (the Edge or Vertex filter) before choosing **Force**, or choose **Use the selected edges** or **Use the selected vertices** in its panel. A force acts on one kind of entity; split it into a force on each to load faces and edges together. As next to a loaded edge, the stresses right next to a loaded vertex are not meaningful (a point load is a point of infinite stress in theory). The tutorial's load, "Pull", is a force of **x = 30 kN** on the end face. Each value has its own unit list (see [Units](#15-units)). Each panel says in one line what the item does.

In Advanced mode more loads are on the Loads tab. **Acceleration** is the acceleration of the frame the bodies are in, such as a vehicle braking: the bodies' inertia acts against it, so an acceleration of +1 g upwards loads them as gravity of 1 g downwards does, and it adds to any gravity load. Three more:

- **Pressure by formula** pushes on its faces with a pressure that varies over them, given as a formula **p(x, y, z)** with its **Unit of x, y and z** and its **Unit of p**: `max(0, 9.81 * (2 - z))` in kPa with z in m is water of density 1000 kg/m³ up to z = 2 m and nothing above it. It uses the grammar of the temperature formula (see [Thermal stress](#thermal-stress)), in the global axes at the undeformed positions; a positive pressure pushes into the body, a negative one pulls. Where the formula changes sign or falls to zero part way across a face, or bends or changes quickly inside one, the faces of the mesh there are cut up so the change is followed closely; a pressure that changes over much less than an element is followed only as far as the mesh lets it be seen, so refine the mesh there. A formula that gives no number at some point of its faces, or is zero everywhere on them, is refused when the run starts.
- **Bearing load** is the force a pin or a shaft puts on a bore, or a bearing on a shaft: select the cylindrical faces (both halves of a bore that is two faces) and enter the force. It is spread as a pressure p0 cos θ on the half of the faces the force pushes on, greatest straight ahead of the force and falling to nothing at the sides, and none on the other half, with p0 such that the pressure adds up to the force. The axis is found from the faces' mesh, as for a **Cylindrical** support, and the force must be at right angles to it: a bearing load carries no force along its axis. Faces that do not go round the half the force pushes on (one half of a bore with the force across the split) are refused, since the pressure would push sideways too.
- **Line load** is a force per length along edges, such as a load along a weld line or a knife edge: with the Edge filter (it is set for you), click the edges and choose **Use the selected edges**, then enter the force per length, for example **y = −500 lbf/in**, in the global axes or a coordinate system's. The load on each edge is its force per length times its length. As next to a held edge, the stresses right next to a loaded edge are not meaningful (a line load is a point of infinite stress in theory), and a body swept with hexahedra under one is warned of, above the **Run** button and in **Messages**: reduced integration can let it deform in hourglass patterns there, and a body only one element across in two directions can give results of no meaning. Set **Elements through the thickness** to 2 or more, set **Integration of hexahedra** to **Full (C3D20)**, or mesh that body with tetrahedra.

### Load cases and combinations

In Advanced mode, in a linear static analysis, **Load cases and combinations** (Loads tab, Cases group) groups the loads into load cases and combines their results. Each load case is solved as a static step of its own, on the same supports and mesh, in one run: its results are those of a run of its loads alone. **Add load case** adds one; the first holds every load, so tick the loads each further case holds (a load may be in several, such as the weight in each). Every load must be in a load case, or suppressed: the panel and the load's row say which are in none. A prescribed displacement acts in every load case.

A combination adds the load cases' results with factors, such as **Ultimate = 1.35 × Dead + 1.5 × Live**: **Add combination** adds every load case with the factor 1; type the factors, and leave a field empty to leave that load case out. ClearFEA works a combination out after the solve, value by value (displacements, stresses, strains and reactions), which is exact for a linear static analysis; the von Mises stress, the principal stresses and the safety factor are then worked out from the combined stresses, never added. A combination has no error estimate. Where a prescribed displacement acts and a combination's factors do not add up to 1, a Warning before the run says that its faces move that many times as far in the combination.

A run of load cases takes about as many times as long as one of them (the estimate card counts each), in the memory of one. Up to 10 load cases and 10 combinations. In the results, **Result set** (in the Run panel and beside **Quantity** on the ribbon) picks the load case or combination shown; the summary, the reactions and the load balance, the exports and a saved view follow it, and the report lists the load cases and combinations and gives each one's results. **Delete every load case and combination** solves every load together again.

### Suppressing and the worksheets

Every support and load has a **Suppressed** box. A suppressed item stays in the setup with its faces and values but is left out of the solve, as if it were deleted: its checks, its run and its report leave it out, and the tree shows it struck through. Untick the box to solve it again. To compare loads without load cases, add both and suppress one at a time; a suppressed load is left out of every load case too.

The **Supports** and **Loads** nodes of the tree (**Thermal conditions** in a steady-state thermal analysis) open a worksheet: every item in one table, with its kind, what it acts on (a saved selection or the number of faces, edges or vertices), its values as entered and whether it is solved. Click a name to open the item.

### Checks before a run

ClearFEA checks, without solving, that every body has a material, that the model is held against rigid-body motion and that every item has its faces and values. What is missing shows as the item's orange ring, at the top of its panel, in **Messages** and on the Solver panel. **Check model** on the Solve workspace's Solve tab opens Messages on these checks, with a line above the list saying how many things stop a run and how many Warnings wait for you to read and tick them; it starts nothing and uses no solver time, and the line follows the setup as you put things right.

## 10. Model: connections

Touching faces of different bodies are found at import, within 0.1 mm, and tied together. Where two bodies meet exactly over only a part of a face, such as a block on a wider plate, the import first divides those faces, so the part they share is a face of its own on each body and the bond joins just those two faces; you can also put a load or a support on it. Bodies that stand a small gap apart or reach a little into each other are left as your file has them and bonded across the gap; the import's log says which it did. A model imported before this was built keeps its faces: upload the file again, or use **Imprint**, to have them divided. **Connections** in the tree (the Connections tab's **Bonds**) says how many interfaces were found and lists one row per pair: the two bodies, the two faces, the area they share and how far apart they are (touching, a gap, or a penetration where they cross). Click a pair's name to select its two faces: one is drawn blue, the other pink, and after a run the pink one is the face whose nodes followed the other. Accept each pair, remove one where the parts should not be joined (it stays listed, untied, and can be restored), or tick several and accept or remove them together; **Select all** ticks every one.

Bodies that should be joined but are not listed may be farther apart than the tolerance, which happens with small gaps left in the CAD model. **Re-detect** at the bottom of the panel (also on the Connections tab) finds the pairs again; in Advanced mode you choose the detection tolerance, which must stay under 1 percent of the model's size. A pair found again keeps your review, a new one is added for you to review, and one no longer found leaves the list. The preparation and its faces do not change, and the run ties each pair within the tolerance it was found at.

After a run each row says which face followed and how many of its nodes were tied. Nodes that found no point of the other face within the tolerance are counted as unmatched and shown as a **Warning** on the row, in Messages, and as the orange outline of Connections in the tree. Where the two faces only partly overlap this is expected; otherwise re-detect with a wider tolerance or close the gap in the CAD model. A face that followed in two bonds is warned of as well.

Which face follows is decided for you: the face with the finer mesh, which is the more accurate way round. In Advanced mode each row says so, and **Swap sides** on a row (or **Swap sides of n selected** for the ticked pairs, and Swap sides on the Connections tab, which opens the list) makes the other face follow instead, for example the face of the more flexible body. The row then names the face that follows "by your choice", and **Automatic** gives the pair back to the finer mesh. A run that tied the coarser face by your choice says so in a **Warning** on the row and in Messages, and its report carries a note: the bond is then softer than it should be and carries less heat, so displacements beyond the bond, the heat through it and the stresses near it are less accurate (in the check of a bonded bar the far end moved up to 8 percent too far, while the reactions still matched the loads). Where the two faces are meshed alike either may follow and nothing is warned of. A face may follow one face only: if you set the same face to follow in two bonds, both rows show an **Error** and the run does not start until you swap one of them, set it back to Automatic or remove it.

Every body must be held, by a support or through a bond to a held body, or the run is refused. Stresses within a few millimetres of a bonded face can be off by up to about 13 percent; the results say so.

## 11. Solve

**Solver** in the tree (the Solve workspace's **Estimate** or **Solver settings**) shows, before anything runs:

- **Equation solver**, under Advanced. PaStiX, the default, is the fastest; SPOOLES is the other direct solver. The two iterative solvers take larger meshes with less memory, but stop at a fixed tolerance and were up to about 0.5 percent off on the verification cases, against 0.1 percent for the direct ones. Each solver has an element limit (see [Self-hosting, model size limits](SELF_HOSTING.md#model-size-limits)); a mesh above it is refused before the run.
- **Estimate**: the solver's peak memory and the time, from a benchmark of the solver. It is made for a stocky block; slender parts usually need less.
- **Stop limit**: a run still solving after three times the estimated time is stopped, and the time it used counts. Change the multiple (0.25 to 20) for a run you expect to be slow.

**Run** solves the simulation as it is: setup, mesh and all, saved first. Every mesh is checked against quality limits on its elements' shapes (SPEC 4.3's table). They describe the mesh, never the design. On a mesh with elements outside a warning limit, the Solver panel lists those limits with their counts above **Run** and says what share of the mesh's elements they are. Nearly every mesh of a real part has a handful of them, so up to 0.2 % of the elements **Run** does not wait: read where they are on the dock's **Quality** tab, and refine there if they sit where the stress matters. Above 0.2 %, **Run** waits until you tick the box that says you have read them, and the run records it. In an assembly **Run** also waits when more than 5 % of one body's elements are warned, however small that body is against the rest: a thin pad or washer meshed one element thick can be warned through and through and still be a sliver of the mesh, and the panel names it. An assembly meshed before ClearFEA counted warned elements body by body waits too; mesh it again to have its bodies counted. Either way the report's mesh section counts them. A mesh with an element outside a limit that blocks a run cannot be solved: refine it where the limits say and mesh again.

Before a run, ClearFEA checks what the supports hold on the model's own faces, as the solver input will hold them. In a static or thermal stress analysis, a part the supports leave free to slide or turn, or two supports that ask one point to move in different ways, stops the run: the Solver panel says which motions are free, or which supports meet where, and what to add or change. In a modal analysis a model with no support can be solved (it has six rigid-body modes for each piece, at or near zero frequency); one held only in part, or one asked for no more modes than its rigid-body modes, is a **Warning**. Values far outside what solids and loads usually have are **Warnings** too: a Young's modulus outside 1,000 to 1,000,000 MPa, a density outside 10 to 30,000 kg/m³, a thermal expansion outside 1e-7 to 1e-4 /K, a pressure above the yield strength, gravity above 500 g, a film coefficient above 100,000 W/(m²·K), a displacement larger than a tenth of the model and the like. Where another unit would bring the number you typed into the usual range, the Warning names it, for example "If you meant 7.85 g/cm³, change its unit." So is a displacement or a formula in x, y and z that a **Scale** kept as you typed it: it names the value and the factor, for you to check it is right for the scaled model. Change it if it is not; if it is, press **Keep as typed** on its Warning, and runs stop asking about it until a later scale. The mesh's Warnings (bodies meshed without proximity capture, line loads on hexahedra with reduced integration, bodies that cross, sizes smaller than the model's tolerance) are listed with them. **Run** waits until you tick the one box under the Warnings, "I have read these Warnings and run anyway"; the box asks again when a Warning is added or its words change, and the run's record and report list the Warnings you acknowledged. Notes, such as a support on a bonded face (the support comes first there), are listed apart and ask for nothing. The run record also says the units the solver input is written in: always SI.

The run opens as "Run 1" under **Runs**, with its stage, the time so far against the estimate and the solver's log as it is written. **Cancel** stops it; the time a cancelled run used counts. You can close the browser: the run carries on, and its results are there when you come back. While others' jobs go first, the status bar says where yours is in the queue.

**Sizes smaller than the model's tolerance.** Every model stores a tolerance, the distance within which its faces, edges and vertices are taken to meet; **Check geometry** gives the largest as its **Model tolerance** row. It is usually far below any element, but a file whose faces did not quite meet may store one of a few hundredths of a millimetre or more, and an element smaller than it may not mesh the face it lies on. Where a size the mesh asks for is smaller (the global size, the minimum size, a local size, a region's size or the element length an edge division gives), the Mesh panel says so above **Generate**, with both values, and asks for a larger size there, or for the healing options **Fix small edges** and **Fix small faces** to drop the small features the size was meant for. Nothing stops you generating the mesh; the mesh made is one of those whose Warning a run asks you to tick.

**A warning that does not stop a run.** A body that would have passed the mesher's limit of elements is meshed without proximity capture, the setting that puts elements across thin walls and narrow gaps; the dock's **Statistics** tab names each such body and says why. Its thin walls may then have only one element across them, and with one element across a wall the results there can be well off, most of all where the wall bends. The Solver panel says so above **Run**, naming the bodies, and so does **Messages**, in Simple and Advanced modes alike; **Run** does not wait for it. To refine such a wall, add a **Face size** on its faces (half the wall's thickness gives about two elements across) and generate the mesh again.

Every later Run (the button then reads **Run again**) makes a new run with the setup and mesh as they are at that moment; earlier runs keep their results. The **Runs** panel lists every run with its largest values and what changed from the run before it. When a run has finished, a line over the viewer offers **Go to Results**; nothing moves by itself.

**The run record.** Each run keeps what produced it: start and finish, the mesh, the solver, the ClearFEA, CalculiX and Gmsh versions, the slot it ran in, the estimate, the stop limit and the solve time. **View deck.inp** in the run's panel (or **Deck** on the Solve tab) shows the exact CalculiX input that was solved and **View solver.log** (or **Log**) its log; both can be downloaded, so the run can be repeated on any CalculiX 2.21. The input is generated from the setup and cannot be edited, and a run never changes after it is made: change the setup and run again to get a new one. **Raw output** (`.frd` and `.dat`) is kept 14 days unless you choose **Pin to keep**.

![The run record with the solver input](images/guide/13-run-record.jpg)

### The estimate card

The **Estimate** card says how large a mesh and a run will be before you make them. In the mesh's panel (or **Estimate** on the Mesh tab), before **Generate**, it gives a range of elements and of nodes, the degrees of freedom (three per node, one in a thermal run), the solver's peak memory, the time and the solver time the run is expected to use. The range comes from the bodies' volumes and areas and the largest element of the settings, by a formula fitted on ClearFEA's own test parts, nearly nine in ten of whose meshes land inside it. A part with many small holes, fillets or steps can mesh finer than the range, and a thin strip or a slender beam coarser. Local sizes and regions are counted; edge divisions and gap refinements are not, and the card says so. The time of the meshing itself reads "not measured yet" for now. Once the mesh is made the card shows its own counts beside the range.

In the Solver panel (the Solve workspace's **Estimate**) the card is made from the mesh's own counts once it is ready; before that it shows the range. If the range is above the equation solver's element limit, the card says so before you mesh.

After a run its panel sets the estimate against what the run used: the solver time and the peak memory, each with the ratio of the two. Both are kept with the run, so the estimator can be fitted again on real runs. As a guide to what a first mesh gives, before you check it by refining: Ansys documents peak stresses within about 20 percent, displacements within 1 to 5 percent and frequencies within 5 percent for an unconverged quality mesh.

## 12. Results

The **Results** workspace shows the run open: by default the von Mises stress on the deformed shape, with a legend of nine bands. The panel on the right lists the largest displacement, the largest von Mises stress and where they are, and the smallest safety factor against yield.

**Display.** **Quantity** picks what is drawn: displacement and its components, von Mises, Tresca and maximum shear stress, principal stresses, stress and strain components, equivalent strain, the safety factor and the error estimate; a run whose static step has temperatures (thermal stress, or a temperature load) adds the mechanical and thermal strain, and thermal runs add temperature and heat flux. **Deformed shape** picks the shape: exaggerated so it can be seen (the scale is in the legend), true scale, or undeformed. **Legend** picks the colours, the number of bands (3 to 16) and the **Range**: a fixed range draws two runs on the same scale, with values beyond it in the end colours. **Animate** plays the deformation again and again (a mode of a modal run swings to and fro), with its speed and scale.

**Query.** Click on the model to probe the value at the nearest node; **Clear probes** takes the probes away. **Min and max** marks the smallest and largest values. **Statistics** gives the smallest and largest value drawn and where each is, the mean over the area drawn and each body's range. **Reactions** opens the run's panel: each support's reaction force and moment, the applied loads, and the load balance, how far the reactions are from the applied loads as a percentage of the load. For the tutorial the reaction is 30 kN against the pull and the out-of-balance force is about 1e-6 percent; a large value means something in the model needs a look.

![Reactions, applied loads and the load balance](images/guide/14-reactions.jpg)

**Safety factor** draws the material's yield strength over the von Mises stress at each node, shown up to 15. For the tutorial the smallest is 1.35, at the hole. It is a number, not a verdict: whether it is enough is your decision.

![The safety factor against yield](images/guide/15-safety-factor.jpg)

**Nodal-averaged values.** CalculiX works out stresses and strains at the integration points inside each element and extrapolates them to the nodes, averaging where elements meet, so the legend of every stress and strain says "Nodal-averaged". The legend and the panel give the largest von Mises stress at the integration points beside the largest at the nodes. The two differ where the stress changes steeply, at a concentration, but also where it changes evenly through a few elements, as in bending through a thin wall, since the points lie inside the elements (a fifth of an element in from each face of a 20-node hexahedron). So the panel also compares like with like: at the nodes round the peak, each element's own stress, extrapolated from its points, against the averaged one. When the two largest values differ by more than 10 % and the elements round the peak disagree there by more than 5 %, the panel warns: the mesh is too coarse for the stress where it peaks, the stress there is singular, or two materials meet there and the stress jumps between them. Refine the mesh where the stress peaks and run again: a peak that holds is converged, one that keeps rising is a singularity (a sharp corner, or a load or support on an edge or a point), not a stress to rely on. When they differ by more than 10 % but the elements agree, as in bending through two hexahedra of a swept wall, the panel says so in place of a warning: the nodal value is the better of the two. Elements that agree do not show that the mesh is fine enough for the peak, so where the peak matters, refine the mesh there and check that it holds. Where a hexahedron at the peak is the only element through the wall and the stress changes across it, no element lies beside it through the wall to disagree with it, so the panel warns on the 10 % line alone, as it always did. A stress that is only round-off, as on a part free to expand, never warns. **Error estimate** draws CalculiX's estimate of the error of the stress at each node, in percent, which CalculiX works out from how much the stress changes between the integration points of the elements there. Read it where the stress is high: the run's panel gives it at the largest von Mises stress, and a value there that falls as you refine the mesh shows the mesh catching up with the stress. It is also high wherever the stress is small or changes sign, near a neutral axis, whatever the mesh, and where the stress changes evenly across a few elements, as in bending, even though the elements follow such a change exactly. 4-node tetrahedra, with one integration point, always show 0.

**View.** **Cut plane** cuts the model and shows the values inside it. **Iso-surface** draws the surface where the quantity takes one value; **Threshold** keeps the elements whose value lies in a range and draws them solid inside the see-through model. **Saved views** keeps the camera and all of the display under a name, for the report. **Screenshot** saves a PNG of the viewer with its legend and **Record video** a few seconds as a WebM video, both in your browser.

![A cut through the hole](images/guide/16-cut-plane.jpg)

**Plots.** **Path plot** (Advanced mode) draws the quantity shown along a path through the model. Place the path's points by clicking the model or the cut plane's section (**Pick**, on when the panel opens with no points), by typing their coordinates, or with **Through the probes**, which runs the path through the probed nodes in the order you placed them; two points make a straight line and more make a polyline. The panel draws the value against the distance along the path, lists the value at each point and the largest and smallest along it, and **Save CSV** saves each sample's distance, position and value in the units shown; **Points along the path** sets how many samples are taken (101 unless you change it, up to 10,000). The path lies on the undeformed model. A point on a node takes that node's value, the value a probe there shows; between nodes the value follows the element's own interpolation, as the solver's elements do. Parts of the path outside the model have no value. The path stays while you look at other runs of the same geometry.

**XY plot** (Advanced mode) draws values against a run's result sets (its load cases and combinations) or, for a modal run, against its mode numbers; for a run of one result the command is greyed and says why. In **Add a curve**, choose what a curve is of: a probe (click the model to place one first), a support's reaction (a force along x, y or z, the moment about an axis, or either's magnitude, as the Run panel lists them) or a face, with the statistic to take over it (largest, smallest, mean, or the integral over its area), and press **Add curve**. A curve of a probe or a face takes the quantity shown when you add it, and keeps it when you show another. All the curves of one plot share one value axis, so they must be of one kind, stresses with stresses or forces with forces; **Clear** empties the plot to start one of another kind. A plot holds up to 8 curves, each with its number, colour and marker shape; point at the graph to read every curve's value at a set or mode. The table under the graph lists each value, a dash where a set has none, and **Save CSV** saves it in the units shown. Each value is the one the result view, the Statistics panel or the Run panel shows for that set or mode. A mode shape is scaled to a largest displacement of 1, so a modal run's values are relative. The plot is not saved: it stays while the run is open.

**Linearize** (Advanced mode, Plots group) splits the stress through a wall into membrane, bending and peak along a classification line, as pressure vessel work does. **New line** adds a line and lets you pick its start on the inner surface; pick its end on the outer surface, type the ends, or press **Through the wall** to run it from the start along the surface's normal to the surface beyond. Lines belong to the simulation's setup and are saved with it, so they stay for every run of it and go into the report; changing them never changes a run. For each line choose the **Points along the line** (an odd number, 47 unless you change it), the method (**ASME**: bending of the hoop and meridional stresses only, ratios read von Mises; **EN**: bending of every component, ratios read Tresca) and the frame (**Automatic**, or a cylindrical coordinate system whose axis gives the hoop direction). The panel shows the membrane, membrane plus bending and peak stresses in the line's frame (x through the wall, y hoop, z meridional) with their von Mises and Tresca values at both ends, a graph of the total, membrane plus bending and membrane along the line, and warnings when the line is not square to the surfaces, ends off a surface, crosses a body boundary or meets large shear. You may tag the membrane Pm or PL, the bending Pb or Q and the peak F, and enter the limits (S and Sy for ASME, f for EN; **What the categories and limits mean** explains each); the panel then shows each ratio, as numbers only. Classification and the limits are yours: ClearFEA never says whether a ratio is acceptable. **Save CSV** saves the table and the stress at each point. A modal run's mode shapes have no stress scale, so lines are read on static and thermal stress runs only.

**Components in a coordinate system.** When the run's setup has a coordinate system and the quantity is a component, **Components** beside Quantity shows them **along** a system's axes, or **cylindrical about** its z axis (radial, hoop and axial, such as the hoop stress σθθ of a pipe). Von Mises stress, principal stresses, the safety factor and magnitudes are the same in every system. The CSV export stays in global axes.

**Export.** **Nodes CSV** (results at every node) and **Reactions CSV** are in the units shown; **VTK** (mesh and results) opens in ParaView with every field in SI units.

**Share link.** In the run's panel, **Make a read-only link** gives a link to this run's results that anyone can open without signing in. They see the model, the results and the run's record, and cannot change anything or see the rest of your work. The link is shown once, so copy it then. **Revoke the link** stops it working; making a new one replaces the old one.

![A read-only link to the run](images/guide/17-share.jpg)

## 13. Report

**Report** in the tree (the Results workspace's Report tab) holds the report's options: the title block (title, document number, revision, prepared, checked and approved by), the **Sections** to include and their order, the saved views to add as **Figures**, the report's own text, and the report's unit system. Your company name and logo (PNG or JPEG up to 1 MB) are kept for all your reports.

**Sections** lists every section in the order the report prints them. Tick a section to print it where it is listed; the arrows beside a ticked section move it above or below the ticked section next to it. A new simulation's report has them all, in the order below.

**Revisions** holds the rows of the revision table: **Add a revision** adds a row (revision, date, description, prepared, checked and approved by), as many as 30. With no rows the report prints one from the title block. **Report text** holds the **Scope and objective** (**Insert the prompts** adds lines to finish: the part, the purpose, the load cases, the results wanted and what is left out), **Your assumptions**, printed after those the report lists from the model, the **Codes and standards referenced** (**Add a code or standard**; type any name, or pick one offered), and the **Conclusion**. Each is printed as typed, a line to a paragraph; the scope, the codes and the conclusion are left out of the report while empty.

**Make the report** (or **Generate** on the Report tab) draws a figure of each support and load and each view picked, then makes a Word file and a PDF printed from it, from the latest solved run. Both appear as download links when they are ready.

The report's sections, in their usual order, are: about this report; project and revision; revisions and sign-off, with lines for the signatures; scope and objective; assumptions (linear elastic material, small deformation, bonded faces and how stresses are averaged at nodes, as the setup has them, then yours); codes and standards referenced, listed for reference only; geometry and units, with the units of the report beside those of the solver input, which is always written in SI units; materials; mesh statistics; connections, a table of the bonded pairs with the face that follows, the area, the gap and the nodes tied and not tied; loads and supports with a figure each; analysis settings, read from the solver input itself (the steps, increments, NLGEOM, the equation solver and the output requests, with a count of each keyword); solver settings and versions; run warnings; the reaction and balance check; minimum and maximum tables; result plots; when the setup has classification lines, the linearisation tables, each line with its graph, worked out on the run when you make the report; the conclusion; and the appendix: the solver input's keywords in order, and each of the run's files (solver input, mesh, raw output while it is kept, log) with its size and SHA-256, where to download it and a run manifest. Software and verification ends every report. Every page's footer carries the run's ID and the first 16 characters of the report's content hash, the SHA-256 of the list of the solver input's, the mesh's and the solver log's hashes that the appendix prints (the files the run keeps as long as it is there, so every report of the run carries the same hash), so a printed copy can be matched to the stored run. The report states the numbers only and does not compare them with any code or standard.

## 14. Other analyses

The flow is the same for every analysis; what changes is the analysis type and the loads offered.

### Steady-state thermal

Loads are fixed temperature, heat flux, convection, radiation to the surroundings and heat generation, under **Thermal conditions**, and in Advanced mode **Heat flow**: a total heat in watts entering its faces, spread over them as a uniform heat flux (positive into the body). Faces with none of these are insulated; **Perfectly insulated** (in the Thermal conditions panel) says so of chosen faces in the setup and the report, adds nothing to the solve, and is refused on a face that another thermal condition acts on. Materials need thermal conductivity, which the library holds for only a few of its metals, at the temperature its source names (the structural steel's against temperature), so check it or enter it in a material of your own. Results are temperature and heat flux, with each load's heat flow and the heat balance in place of reactions.

### Thermal stress

Solves the thermal analysis and then a static one on the temperatures it found, in one run, or the static one alone on temperatures given by a formula (below). Enter the stress-free temperature in **Analysis settings**; materials need conductivity and thermal expansion. Structural supports and loads apply as well as the thermal conditions. Conductivity, Young's modulus, Poisson's ratio and expansion may each be a table against temperature: **Vary … with temperature** under the value opens it. Rows copied from a spreadsheet, temperature and value side by side and in the units chosen above the columns, can be pasted into a temperature cell; a heading line is skipped. Below the table a graph draws the rows as the solver reads them, straight between rows and the first or last value beyond them, once two rows are filled in rising temperature.

**Temperatures given by a formula.** Under **Temperatures** in **Analysis settings** (Advanced mode), choose **Given by a formula** to load the bodies with a temperature field you know instead of one the thermal analysis solves: a measured field, one from another tool, or a benchmark's such as NAFEMS LE11's T = r + z. Type the formula **T(x, y, z)** and choose the **Unit of x, y and z** and the **Unit of T**: `20 + 0.5 * z` in °C with z in mm is 20 °C at z = 0 and 70 °C at z = 100 mm. It is evaluated at every node of the mesh, at the node's position in the global axes before it moves, and the run is then the static analysis alone, with every node starting at the stress-free temperature. Thermal conditions have no effect then and are refused (delete them, or choose **Solved by the thermal step** again), and materials need no conductivity. The results are the static ones and the temperature the formula gave; there are no heat fluxes or heat flows. A formula is made of numbers (`2.5`, `1e-3`), `x`, `y`, `z` and `pi`, the operators `+ - * /`, `^` or `**` for a power, parentheses, and the functions `sqrt`, `abs`, `exp`, `ln`, `log10`, `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `atan2(y, x)`, `sinh`, `cosh`, `tanh`, `min` and `max` (two values or more). Angles are in radians, and `-x^2` is `-(x^2)`. Write `*` for every product (`2 * x`, not `2x`). A formula that cannot be read is marked as you type, with the character where the fault is; one that gives no number at some node, such as `sqrt(z)` where z is negative or a division by zero, or a temperature below absolute zero, is refused when the run starts, with the node and its position.

### Modal

Natural frequencies and mode shapes of the bodies as the supports hold them, with no loads. Enter the **Number of modes** (up to 100) in **Analysis settings**. In Advanced mode, **Limit the search to a frequency range** with a **Lower bound** and an **Upper bound** (either may be left empty) finds that number of the lowest modes and keeps the ones inside the range, lowest first and numbered from 1, so a run can find fewer than the number asked, and a range above the lowest modes holds none of them: ask for at least as many modes as lie below the upper bound. Where the range may hold more than the run found, the run says so under the frequency table. A run that finds none inside fails and says so: ask for more modes, or widen the range. Leave it off, as by default, to find the lowest modes. Modal runs use SPOOLES. A body no support holds has six rigid-body modes at or near zero. Under the frequency table the run says how many modes it found at or near zero against how many the supports leave free, in orange where they differ; with a frequency range whose lower bound is above zero the rigid-body modes are outside it, and the run does not compare them. The modes the supports leave free count as found when they are all under a tenth of the next mode's frequency; any mode more counts only when it is under a thousandth. More than expected points to a body nothing holds, bodies joined only along a line or at a point, or an elastic support too soft to hold the part. Mode shapes are unitless (scaled to a largest displacement of 1) and can be animated.

The examples on the start page show each analysis on a model of its own, and the verification cases in [docs/VERIFICATION.md](VERIFICATION.md) each load and support type on a model with a known answer.

## 15. Units

Every value has its own unit list, so you can enter a pressure in MPa next to a force in lbf; the value keeps the unit it was typed in. You can also type a value with its unit, such as `25 mm`, `3 ksi` or `68 °F`: it is converted into the unit the field's list shows, the line under the field says what it comes to ("= 0.025 m"), and **Enter** or leaving the field shows the converted number, which **Enter** saves. Plain keyboard spellings work too: `mm2` for mm², `kg/m3` for kg/m³, `N.m` or `lbf-in` for N·m and lbf·in, `degC` or `C` for °C, `ue` for µε. Capitals matter (`mPa` is not `MPa`), and a unit of another quantity, such as `mm` in a pressure, is refused with the units the field takes. A number on its own is read in the field's unit. The **Unit system** (in the status bar, or **Units** on the Tools tab: metric with mm, SI with m, or US with inches) sets the units offered first for new values and the units results are shown in. On results, **Units shown** changes the units of each kind of quantity without running again. The report has its own unit system, in its options. Inside, everything is stored and solved in SI units.

## 16. Your work, usage and storage

**Usage.** Meshing and solving count solver time, in whole seconds while the job holds its slot on the solver; importing and reusing a mesh count nothing, and a job that fails through a fault in ClearFEA is not counted. The title bar shows what you used today; choose it, or **Usage** in your user menu, for the Usage page: each mesh and run with its lane, its seconds and, when nothing was counted, why, and **Download CSV**. A failed run says whose fault it was and why; if your server's administrator finds that a failure put down to your setup was a fault in ClearFEA, they can reclassify it, and the run then says so with their reason and its time is returned. ClearFEA itself never refuses work for the time used; a server with a rule of its own shows the time left in the title bar instead.

![The Usage page](images/guide/18-usage.jpg)

**Storage.** The Usage page also lists what your files take. Geometry, setups, solver input, logs, results for the viewer and reports are kept; raw solver output is removed after 14 days unless pinned. Each account may store 2 GiB by default; a server may set its own limit. What is in the trash is shown apart and does not count, and neither do the examples and verification cases you copy to your projects (a run you make on one counts as any run). While what you store outside the trash is at or over the limit, new STEP uploads, report figures and runs are refused, and nothing can be taken out of the trash, until you free space: move projects you no longer need to the trash. A few days before a run's raw solver output is removed, the foot of the side bar and the Usage page say so, and the Usage page marks the run "removed soon", where **Pin** keeps it.

**Profile.** **Profile** in your user menu holds your name and picture, your default mode (Simple or Advanced), the unit system new projects start in, the names new reports' title blocks start with and your company name and logo. It also shows the browsers you are signed in on, with **Sign out the other browsers**, and **Your data**: **Download everything (ZIP)** saves one ZIP file with every record ClearFEA keeps about you (`records.json`) and every file your records name, in a folder for each project: the STEP files you uploaded, preparations and their recipes, meshes, each simulation's and run's setup, the solver's input decks and logs, the results and the reports, with a README that says what is where. **Download the records only (JSON)** saves the records alone.

**Deleting your account.** At the bottom of your Profile page, **Delete your account…** asks you to type the address you sign in with, then sets your account to be deleted 30 days later. Until then you can open and read your work and download your data, but not change anything or start a job, and your share links do not open; **Cancel the deletion** on the same page puts everything back as it was. After the 30 days your projects, their files, your materials, your report settings and your profile are removed for good. A record of the solver time used stays, with no name on it. If the server keeps records of its own about your account, it is told when you ask, when you cancel and when the deletion is carried out. The server's nightly copies of its database, kept to put it back after a failure, hold your records until each copy is removed, 30 days later unless the server's administrator has set another number. Download your data first if you want to keep it. If you cannot sign in any more, ask the server's administrator: they can set your account to be deleted in your place, the same way, and if you sign in during the 30 days your Profile page says an admin asked and you can cancel it there. While your account is set to be deleted, a line under the title bar of every page says so, with the date, whether you or an admin asked, and a link to your Profile page.

**Queue limits.** A server limits how many jobs each account may have waiting and how many runs it may start a day (by default two waiting in each lane and 30 runs a day). A job beyond them is refused with the reason; wait until one of yours starts, or until the next day (UTC) for runs.

## 17. Keyboard shortcuts

**Keyboard map** on the Tools tab, or in the Help menu, lists every key of the workbench, drawn from the commands themselves. No key acts while you type in a field or while a dialog is open.

![The keyboard map](images/guide/19-keyboard-map.jpg)

| Keys | What they do |
| --- | --- |
| Ctrl+K | Search commands |
| Ctrl+1 to Ctrl+4 | The Prepare, Model, Solve and Results workspaces |
| Ctrl+F1, F11, Esc | Fold the ribbon; the viewer full screen; leave full screen or clear the selection |
| F2, F3 | Rename the item open; find in the tree |
| Enter, Esc | Save the panel's changes; discard them |
| G, X | Generate the mesh; section view |
| Ctrl+B, Ctrl+F, Ctrl+E, Ctrl+P (or 1 to 4) | The Body, Face, Edge and Vertex filters |
| Ctrl+A, B, I | Select all shown; box select; selection information |
| N | Save the selection as a saved selection |
| A, F7 | Fit the model |
| Number pad 0 to 9 | Isometric, front, back, left, right, top and bottom views |
| H, F9, Ctrl+F9, Shift+F9 | Hide the selection; hide its bodies; isolate them; show every body |
| F8, Shift+F8 | Hide the faces selected; show every face |
| F6 | The next render mode |

## 18. When something does not work

| What you see | What to do |
| --- | --- |
| The file's unit is wrong, so the part is 1000 times too big or small | Choose the right unit before **Confirm unit**. Once a simulation uses the geometry its unit is locked; import the file again. |
| An item in the tree has an orange ring | Hover over it, or open it: the panel lists what it needs. |
| **Run** is greyed out | The Solver panel and **Messages** list why, for example a body without a material, a model that is not held, or a mesh older than the setup. Each line names the item to fix. |
| **Run**, **Generate** or a preparation step is refused | The panel says why under the button, in the server's own words. Where the server gives a time, the line below says when to try again on your clock and how long that is, and says when the time has come. The button stays pressable: pressing it asks the server again. |
| A panel says "Not saved" | A value is marked as wrong. Correct it and press Enter, or press Esc to go back to the saved values. |
| A key does nothing | The focus is in a field or a dialog is open. Click the viewer or the panel's title and press it again. |
| "The mesh has … elements, more than … can solve" | Make the mesh coarser, use first-order elements for a steady-state thermal run, or pick a solver with a higher limit, as the message says. |
| "Linear (first-order) elements are too stiff for a structural analysis" | Set the element order to Second order under Mesh and generate the mesh again. |
| The run failed | The run says why and whose fault it was. A model that is not held (a singular matrix) or a mesh that fails on the geometry counts its solver time; a fault in ClearFEA does not. Open the run's **View solver.log** for CalculiX's own messages. |
| The run was stopped at its stop limit | Raise the stop limit and run again, or make the mesh coarser. |
| An import, a preparation, a mesh or a report "reached this site's time limit" | Each site gives these jobs a set time, and one that needs longer is stopped and not tried again. Upload a smaller file or one part instead of the whole assembly; apply fewer preparation steps at a time; mesh with a coarser size. A mesh's time counts as solver time used, as a stopped run's does. |
| A face is hard to click | Zoom in and turn the model until the face looks towards you, use **Select other** on a right click, or hide what is in front with **H**. |
| An example says "Sign in to copy and run this model" | Examples are read-only. Sign in, then **Copy to my projects** in the title bar. |
| The status bar says your job is in the queue | Others' jobs go first; yours starts by itself, even if you close the page. |
| "The solver is offline, so no new imports, meshes, runs or reports can start" | The solver server stopped; its administrator restarts it. Work already queued waits and starts when it is back. |
| "Google sign-in could not start: the site answered HTTP 403", with a company filter's name | Your company's web filter blocks the site. Ask your IT to allow your ClearFEA server's domain, or sign in from another network. |

When something is wrong in ClearFEA itself, tell whoever runs your server, with what you did, what you expected, a screenshot and, for a run, a read-only link to it (section 12). Do not share geometry you are not allowed to share.
