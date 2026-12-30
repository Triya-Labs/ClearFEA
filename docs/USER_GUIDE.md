# ClearFEA user guide

ClearFEA is a cloud-based finite element analysis workbench: models are meshed and solved on a server, with CalculiX as the solver. It covers linear static, steady-state thermal, thermal stress and modal analysis of solid parts and bonded assemblies: STEP import and geometry preparation, meshing with 10-node tetrahedra and swept 20-node hexahedra, materials, supports and loads, the solve, result evaluation, and a Word and PDF report.

This guide describes every command and panel in the order of an analysis. [Tutorial: plate with a hole](#3-tutorial-plate-with-a-hole) takes a complete model from geometry to report in about five minutes and is the recommended start. The chapters after it follow the four workspaces of the application: Prepare, Model, Solve and Results.

ClearFEA reports numerical results for the model as it is set up and never states whether a design is acceptable. The analyses and conditions it does not cover, and the conditions under which a result can be inaccurate without an error message, are listed in [Known limitations](LIMITATIONS.md). Results that have been compared with closed-form solutions and published benchmarks are described in [Verification](#18-verification).

<!-- The pictures in docs/images/guide/ are taken by the browser test E-15 (apps/web/e2e/e15-user-guide.e2e.ts), which every `make e2e` runs; it writes them over the committed ones with CLEARFEA_WRITE_GUIDE=1. apps/web/test/guidePictures.test.ts holds the list of pictures, the guide and the folder in step. The workbench draws this file as its documentation at /app/docs, one chapter for each numbered heading (apps/web/src/docs/, ADR-391): a new chapter is added to PARTS in apps/web/src/docs/book.ts. -->

## Contents

1. [Access and sign-in](#1-access-and-sign-in)
2. [Start page](#2-start-page)
3. [Tutorial: plate with a hole](#3-tutorial-plate-with-a-hole)
4. [Workbench](#4-workbench)
5. [Selection and view](#5-selection-and-view)
6. [Geometry](#6-geometry)
7. [Preparations](#7-preparations)
8. [Mesh](#8-mesh)
9. [Analysis types](#9-analysis-types)
10. [Materials](#10-materials)
11. [Connections](#11-connections)
12. [Supports](#12-supports)
13. [Loads](#13-loads)
14. [Solve](#14-solve)
15. [Results](#15-results)
16. [Report](#16-report)
17. [Examples](#17-examples)
18. [Verification](#18-verification)
19. [Units](#19-units)
20. [Keyboard shortcuts](#20-keyboard-shortcuts)
21. [Usage, storage and account](#21-usage-storage-and-account)
22. [Troubleshooting](#22-troubleshooting)

## 1. Access and sign-in

### Requirements

- A laptop or desktop with a current version of Chrome, Edge, Firefox or Safari, and a mouse or trackpad. Nothing is installed on it.
- A window at least 1280 pixels wide for the workbench. Sign-in, the Profile and Usage pages, this documentation, the page of a verification case and a run opened by a share link also read on a phone. In place of the workbench a phone shows a note that it needs a larger screen. A tablet narrower than 1024 pixels shows the workbench whole at a reduced scale.
- The part or assembly as a STEP file (`.step` or `.stp`) with solid bodies.

### Visitor access

The start page is at `/app` on the server's address. Without signing in it shows the Examples and Verification tabs. Every example opens read-only in the workbench with its stored results: the setup, mesh, results and report can all be inspected. Changing or running a model requires signing in and copying it into a project. A server can be set not to show its examples to visitors; `/app` then opens the sign-in screen.

![The start page without signing in: the examples, each with its result, analysis type and solve time](images/guide/01-visitor-start-page.jpg)

### Sign-in

**Sign in** shows one button for each method the server offers: **Sign in with Google**, **Sign in with GitHub** or both. Choose the account whose email address the server knows. ClearFEA reads only the name and the email address. Where both methods are offered, one address is one account, and either method opens it once both have verified the address.

A server running on a local computer uses a login and password instead. Its seeded test user is `alice` with the password `alice-local`; see [Self-hosting ClearFEA](SELF_HOSTING.md).

A server can apply rules of its own to who is let in, such as a list of addresses or a wait before a new account can run. When it refuses or holds a sign-in, the screen states the reason and what to do.

## 2. Start page

The start page lists projects, examples and verification cases. The **New** band offers **Import a STEP file** and **Start from an example**. The title bar holds the documentation, the theme and the user menu (Profile, Usage, Sign out).

### New project

**Import a STEP file** opens the new-project dialog. Dropping a STEP file anywhere on the start page opens it too, with the project named after the file, which is uploaded as the project opens.

| Field | Function |
| --- | --- |
| Title and description | Shown in the list of projects, on the project page and in the report's title block |
| Default unit system | The units offered first for new values and used for results: metric (mm), SI (m) or US (in). It can be changed later. |
| Starting point | **Import a STEP file**: the project opens on its Geometry panel, where the file is uploaded. **Start from an example**: the project is a copy of the example selected. |

**Create and open** opens the workbench on the new project.

![The new-project dialog](images/guide/new-project.jpg)

### Projects and folders

The **Projects** tab lists projects and folders, with **Recent** for those opened last and the **Trash**. Select a project or folder to show its details at the right, where it can be opened, renamed, duplicated, moved or put in the trash. Double-click a project to open it.

- A duplicate holds the geometries and setups, not the meshes, runs or reports.
- Items in the trash can be restored for 30 days. After that they are removed permanently with their files.
- The foot of the side bar shows the solver time used today and this month and the storage in use against the limit, with a line when the limit is reached or a run's raw output is about to be removed ([Usage, storage and account](#21-usage-storage-and-account)).

### Project page

**Project page**, in a project's details and in the workbench's app menu, lists the project's geometries and simulations, a table of its runs with state, duration and solver time, the latest report of each run, the runs shared by a link and an activity log. **Open in the workbench** returns to the model.

![A project page: geometries, simulations, runs and reports](images/guide/project-page.jpg)

### Examples and Verification tabs

- **Examples**: twelve solved models covering each analysis type ([Examples](#17-examples)).
- **Verification**: a card for each verification case, which opens the case's page with its reference values and results ([Verification](#18-verification)).

## 3. Tutorial: plate with a hole

The tutorial is a linear static analysis of a steel plate, 300 mm long, 100 mm wide and 5 mm thick, with a 10 mm hole through its centre. One end is fixed and a tensile force of 30 kN acts on the other end along the plate's length.

### Expected result

Away from the hole the nominal stress is the force over the cross-section: 30,000 N / (100 mm × 5 mm) = 60 MPa. For a hole of one tenth of the plate's width the stress concentration factor on the gross section is 3.03 (Howland; Peterson's chart gives 3.02), so the peak stress at the sides of the hole is about 182 MPa. With a Poisson's ratio of 0.32 the peak at mid-thickness is slightly higher than this plane-stress value. Verification case V-03 checks the same plate to 1 percent.

### Open the tutorial

At the first sign-in the start page opens on the Examples tab with the plate marked "start here". **Start here** copies the plate into the account's projects and opens its workbench with a guided tour, "Your first run", in a card at the foot of the viewer. **No, thanks** removes the mark. The plate stays on the Examples tab, where **Open** and then **Copy to my projects** in the title bar make the same copy at any time.

![The tutorial marked "start here" on the Examples tab](images/guide/02-start-here.jpg)

### Follow the six steps

**Next** and **Back** move between the steps. Each step opens the item it describes, so the workspace and the settings panel always show that step.

1. **Geometry.** The plate opens in the Prepare workspace. Drag to rotate it, scroll to zoom and right-drag to pan.

   ![Step 1: the geometry in the Prepare workspace](images/guide/03-tour-geometry.jpg)

2. **Material.** Carbon steel AISI 1025 from the material library, with its Young's modulus, Poisson's ratio and yield strength in the units they were entered in.

   ![Step 2: the material and its properties](images/guide/04-tour-material.jpg)

3. **Support and load.** A fixed support on the end face at x = 0 and a force of 30 kN on the end face at x = 300 mm. The faces of the open item are highlighted. **Show the load** opens the force.

   ![Step 3: the force on the end face](images/guide/05-tour-load.jpg)

4. **Run.** The Solve workspace opens on the Solver panel with the estimate of time and memory. The copy already holds the example's own run, so the button there reads **Run again**: press it to solve the plate; the tour waits for the run to finish. The tutorial's mesh has a few elements beyond a warning limit of the mesh quality, which the panel lists above the button. They are fewer than the share that requires an acknowledgement ([Checks before a run](#checks-before-a-run)).

   ![Step 4: the Solver panel before the run](images/guide/06-tour-run.jpg)

5. **Result.** The Results workspace opens with the von Mises stress on the deformed shape. **Min and max** marks the largest value, about 183 MPa at the side of the hole, and the panel at the right lists it.

   ![Step 5: the von Mises stress with its largest value marked](images/guide/07-tour-result.jpg)

6. **Report.** Press **Make the report**. The report is produced as a Word file and a PDF.

   ![Step 6: the finished report](images/guide/08-tour-report.jpg)

**Done** closes the tour. The copy is an ordinary project: any part of it can be changed and run again. The following chapters use the same plate and other examples. To start from the tutorial's STEP file, download **[plate-with-hole.step](../apps/web/public/tutorial/plate-with-hole.step)** (19 KB; every ClearFEA server also serves it at `/tutorial/plate-with-hole.step`).

## 4. Workbench

The workbench shows one simulation at a time: the ribbon along the top, the simulation tree at the left, the 3D viewer in the middle and the settings of the open item at the right.

![The workbench with a force open: ribbon, tree, viewer and settings panel](images/guide/09-workbench.jpg)

### Title bar

From left to right, the title bar holds the app menu behind the ClearFEA mark (Start page, New project, Open, the project page and recent projects), the project and geometry file open, the save state ("All changes saved."), the workspace switcher, the command search, the solver time used today, the notifications bell, the Help menu, the theme and the user menu.

### Workspaces and ribbon

The four workspaces follow the order of an analysis. The switcher, or Ctrl+1 to Ctrl+4, moves between them.

| Workspace | Content |
| --- | --- |
| **Prepare** | Geometry, its bodies, saved selections, coordinate systems and preparations; the mesh |
| **Model** | Materials, connections between bodies, supports, loads and the analysis type |
| **Solve** | Checks, estimate, equation solver and stop limit, runs and their files |
| **Results** | The open run's results and the report |

Each workspace has its own ribbon tabs, followed by **Tools** (units, files, view, help). The ribbon holds built commands only; a greyed command cannot act yet and its tooltip states why. On a narrower window a group shows its main command large and the others small, or folds to one button that opens it. Ctrl+F1 folds the ribbon to its tabs.

Changing the workspace never changes the model. Opening an item in the tree moves to the workspace and tab it belongs to. The mark on a workspace is the most severe of its items' marks.

### Command search

Ctrl+K, or **Search commands** in the title bar, finds any command by its name or by the words of its tooltip: "fixed support" finds **Fixed**, "paraview" finds **VTK**. Each entry shows its position on the ribbon and its key. Select one with the arrow keys and Enter, or click it: the workbench moves to its workspace and tab, marks the command there for a moment and starts it. A list, such as **Quantity**, receives the keyboard focus instead.

A command that cannot be used yet, because it waits for the setup, for a run's results or for a later release, is listed with the reason. In Simple mode the search covers the commands of Simple mode.

![The command search](images/guide/command-search.jpg)

### Simulation tree

The tree lists the project's geometries and simulations. The open simulation holds, in this order, **Analysis settings**, **Geometry** (bodies and **Coordinate systems**), **Saved selections**, **Connections** (with two bodies or more), **Mesh**, **Materials**, **Supports**, **Loads** (**Thermal conditions** in a steady-state thermal analysis), **Solver**, **Output requests** (Advanced mode), **Runs** and **Report**.

| Mark | Meaning |
| --- | --- |
| Green dot | The item is complete |
| Orange ring | Input is missing; the tooltip states which |
| Red dot | An error to correct |
| Orange frame | **Messages** holds a warning about the item |
| Name struck through | The item is suppressed: it is kept in the setup and left out of the solve |

F2 renames the open item and F3 finds tree rows by name.

The arrow in front of a row folds the items under it away and brings them back; the left and right arrow keys do the same for the row that has the focus. More than ten bodies stand in a row of their own, **Bodies**, with their number, folded until it is opened; so do more than ten suppressed bodies. A folded row carries the marks of what is inside it, and still lists the open item and what F3 finds. The browser remembers for each project what was folded.

A right click on a row deletes what it stands for, or suppresses a body; Shift+F10, or the menu key, opens the same menu on the row that has the focus.

| Row | The menu offers |
| --- | --- |
| A material, support, load, saved selection, coordinate system, local size or mesh method | To delete it, as its panel does |
| A body | To suppress it: **Suppress body** opens with the body ticked |
| **Load cases and combinations** | To delete every load case and combination; the loads stay |
| A mesh | To delete the generated mesh and keep its settings, or, with two meshes or more, to delete the mesh and its settings |
| A run | To delete the run ([Runs of a simulation](#runs-of-a-simulation)) |

An item deleted from the setup, here or in its panel, is named in a notice at the lower right with **Undo** beside it. **Undo** restores the item with its scope, its values and everything that referred to it, such as the bodies of a material or the load cases of a load. The notice stands for 20 seconds, longer while the pointer is on it, and closes when the setup is changed again.

A generated mesh and a run ask first, since neither can be brought back. A command that cannot act yet, such as deleting a run that is still solving, is greyed and states why. The browser's own right-click menu does not open in ClearFEA; the model has a menu of its own.

### Settings panel

The panel at the right shows the open item: its name and description, its scope (the entities it acts on), its values, its axes and an **Advanced** group where it has one. The **?** mark of a field explains it and links to the section of this documentation about it.

A change is shown at once in the tree, the viewer and the messages, and is held as an unsaved change until it is saved:

- **Enter** in a field or after a click in the model, or **Save**, saves the panel.
- Opening another item or workspace, **Generate** and **Run** save first.
- **Esc** or **Discard** restores the saved values.
- A value marked as an error is never saved.

**Tab** in a field goes to the next value, passing over the unit lists and the ? marks, so a force can be typed as `200`, Tab, `0`, Tab, `-500`, Enter. **Alt+Down** in a value goes to its unit list, where the arrow keys choose the unit, and **F1** in a field opens its ? mark. **Shift+Tab** goes back. A click in a number field marks the number, so that what is typed replaces it; a second click places the cursor.

When the sign-in ends before a change is saved, the change is kept in the browser tab. After signing in again in the same tab, open the project: the change is back in the setup as an unsaved change, to save or discard. Closing the tab discards it.

A simulation can be open in several tabs or windows. When a change is saved in one tab, the next change made in another is not saved, since it would overwrite the first; the settings panel states this and offers **Reload the setup**. Reloading shows the setup as it is saved, without the change that was refused; make that change again.

In Advanced mode the panel ends with **Solver input**, folded by default: the lines of the CalculiX input file that the open support, load, material or load cases wrote, read from the simulation's latest run, with a link to the whole file. For a support these are its node set and its place in the step; for a load, its values as entered and in SI; for a material, its cards; for a load case, its step. When the setup has changed since that run, the group states it. The solver input is generated from the setup and cannot be edited.

### Simple and Advanced modes

**Simple** shows the essential commands and settings; **Advanced** shows all of them. In the user menu, **Interface mode** sets the account's default (also on the Profile page) and **For this simulation only** sets it for the open simulation. An item whose advanced settings differ from their defaults is marked "advanced settings changed" in Simple mode. The command reference of the documentation lists the mode of every command.

### Messages and status bar

**Messages**, at the right of the status bar, carries the counts of Errors and Warnings and opens the dock below the viewer:

| Tab | Content |
| --- | --- |
| **Messages** | Every condition that stops a run, every Warning, and each job that failed, was stopped or was cancelled, with **Go to object** |
| **Log** | The open run's solver log |
| **Statistics**, **Quality**, **Issues** | Shown when the mesh or the geometry has content for them ([Mesh quality](#mesh-quality)) |

The status bar shows the unit system, the selection, the project's jobs (imports, meshes, runs, reports) with their state, the message counts and whether the server responds. Click a job to open it. It ends with the links the server gives (Home, Status, Terms, Privacy, where it has them) and the version of ClearFEA that is running, which opens its source. Point at the version to see the commit it was built from; **About** in the Help menu gives it too, linked to its source.

![Messages open below the viewer](images/guide/messages.jpg)

### Model info

**Model info** on the Tools tab lists the model's bodies and faces, the nodes and elements of the mesh used by runs, the analysis type and the unit system.

### Help menu

The Help menu opens this documentation (**User guide**), the **Keyboard map**, **Known limitations**, the **Roadmap** of planned features, **About ClearFEA** with the versions and licences of its components, and **Feedback**, a note about ClearFEA that carries the project and run identifiers and the browser details, never the model.

## 5. Selection and view

### View control

| Action | Mouse or key |
| --- | --- |
| Rotate | Drag |
| Pan | Right-drag |
| Zoom | Scroll |
| Fit the model | A, F7, or double-click the background |
| Standard views | The view cube, or the number pad: 1 front, 9 back, 7 left, 3 right, 8 top, 2 bottom, 0 isometric |
| Full screen | F11; Esc returns |

The tools open in cards over the model. Drag a card by its title to place it elsewhere in the viewer; a double click on the title puts it back. The model moves clear of a card that opens. In a view of your own it moves only where the card would hide more than a quarter of it, and your view comes back when the card closes.

Hovering over a face shows its number, type and area.

### Selection filter

The filter at the viewer's top left sets what a click selects: **Body**, **Face**, **Edge** or **Vertex** (Ctrl+B, Ctrl+F, Ctrl+E, Ctrl+P, or 1 to 4). Only the filters that the open panel accepts are offered: a pressure takes faces, a fixed support faces or edges.

- Click to select, click again to deselect. Ctrl+click does the same, and Shift+click only adds.
- Ctrl+A selects all visible entities of the filter.
- **I**, or **Information** on the selection bar, lists the selection with its dimensions: for a face its type, area and, on a cylinder, a sphere or a torus, its radius.
- **Clear**, or Esc, empties the selection.
- **B**, or **Box**, switches to box selection. A box drawn from left to right takes the entities wholly inside it; from right to left, every entity it touches. Only visible entities are taken. A box replaces the selection; with Shift it adds to it, with Ctrl it removes from it.

### Select other and expand

Right-click the model for **Select other**, which lists the entities under the pointer from front to back, so that a hidden face can be selected without moving the view. In Advanced mode the menu also has **Invert selection** and **Expand**, which adds faces to the selection:

| Command | Faces added |
| --- | --- |
| **Extend to adjacent** | Faces that meet the selection along an edge with a bend of no more than a set angle (20° by default), one ring at a time |
| **Extend to limits** | The same, repeated until no further face meets the selection within the angle: every tangent face |
| **Flood blends** | The fillets joined to the selection, and the fillets joined to those. A fillet is a face with a radius that meets the faces on both of its sides within the angle; the wall of a hole or a shaft is not one. |
| **Same area** | Every visible face of the same area |
| **Same fillet radius** | Every visible fillet of the same radius (cylinders, spheres and tori within one thousandth of it) |

Hidden faces are neither added nor crossed.

![Faces selected, with the right-click menu](images/guide/10-selection.jpg)

### Visibility and render modes

| Key | Function |
| --- | --- |
| H | Hide the selection |
| F9, Ctrl+F9, Shift+F9 | Hide the selection's bodies; isolate them; show every body |
| F8, Shift+F8 | Hide the selected faces; show every face |
| F6 | Next render mode: shaded with edges, shaded, see-through, hidden lines |

**Show all** on the Tools tab shows every hidden body and face. The viewer's **Bodies** list sets each body's colour, **See-through** and **Isolate**. Visibility affects the display only: a hidden or see-through body is still meshed and solved, and hiding never changes a selection or the setup.

![A vessel on its saddle in the see-through render mode](images/guide/see-through.jpg)

### Section view

**X**, or **Section view**, cuts the model with a plane normal to x, y or z, positioned with a slider. Faces inside the model, such as a bore, can be selected through the cut.

![A section through a hollow part, its inner faces selectable](images/guide/section-view.jpg)

### Load and support symbols

In the Model and Solve workspaces every support and load is drawn on the model where it acts, on the geometry or on its mesh, with its name and value. Supports are green, loads red and thermal loads orange, and the faces they act on take the same colour. **Loads and supports** on the viewer's tool strip shows or hides them; the browser keeps the choice.

- Click a label to open the item. While an item is open its symbols stand out and the others are greyed.
- Symbols are drawn in the direction in which the solver applies the item, in its own coordinate system. A symbol behind the model shows through faintly.
- A label keeps clear of the viewer's tools and cards. One with no free place is left out until the model is turned or zoomed, or the item is opened.
- Suppressed items, and loads that the analysis type does not take, are not drawn. A dot labelled "no value yet" marks an item whose value is still to be entered.

| Symbol | Item |
| --- | --- |
| Cone on hatched ground | Fixed support |
| Cone on a plate, along each direction held | Displacement of 0; the held directions of a cylindrical support |
| Ball under a plate | Frictionless support |
| Two short parallel lines | Symmetry |
| Spring | Elastic support |
| One large arrow | Force, at the middle of its faces; faces that do not meet have an arrow each |
| Rows of arrows square to the faces | Pressure, pressure by formula and hydrostatic pressure, into the body or away from it. Where the pressure varies, the length of the arrows follows it. |
| Arrows on one half of a hole | Bearing load, longest in the direction of the force |
| Arrows along an edge | Line load, or a force on edges |
| Arrow and curved arrow at a point, with lines to the faces | Remote force and moment |
| Arrow with a ball at its tail, beside the model | Gravity and acceleration |
| Axis with a curved arrow | Rotational velocity |
| Thermometer | Temperature, or a temperature change of the whole model |
| Wavy arrows | Heat flux and heat flow, into the body or out of it |
| Three waves; three rays; hatched cover; star | Convection; radiation; insulated face; heat generation |

> The length of an arrow compares values within one load only. It does not compare one load with another.

![The supports and loads of a nozzle drawn on the model](images/guide/load-symbols.jpg)

### Named views

**Named views** saves the camera, the hidden bodies and, on results, the quantity, deformed shape, legend and cut plane under a name. A named view can be restored at any time and printed in the report as a figure ([Figures](#figures)).

## 6. Geometry

### STEP import

**Import STEP** on the Prepare workspace's Geometry tab, or **Upload a STEP file** in the Geometry panel, reads a `.step` or `.stp` file with solid bodies. A file dropped anywhere on the workbench is read the same way.

1. The browser reads the file first. A file that is not STEP, cannot be read or holds no solid is refused before it is uploaded. A readable file is drawn at once with its bodies, faces, size and volume while the server imports it.
2. Compare the size shown with the part. ClearFEA reads the length unit from the file; if the part was drawn in another unit, select that unit and the file is imported again in it.
3. Press **Confirm unit**, then **Start setup**. It opens the analysis settings, where the [analysis type](#9-analysis-types) is selected.

While the server imports the file, the Geometry panel gives its place in the queue or **Importing**. **Cancel the import** stops it; the file must then be uploaded again to be used. If a change of the length unit is cancelled, the file keeps the unit it was last imported in, unless the import had finished by then: the panel states the unit that applies. An import counts no solver time.

![The length unit and the size read from the STEP file, before they are confirmed](images/guide/11-confirm-unit.jpg)

> The unit is locked once a simulation uses the geometry. To change it afterwards, import the file again, or apply **Scale** ([Scale](#scale)).

Surface, shell and wire geometry is not imported. Open surfaces in a file that also holds solids, such as construction surfaces, are left out, and **Check geometry** and Messages state how many. Faces that may be a body of the file (a solid with an open shell, or surfaces that close a volume) stop a simulation until **Leave the loose faces out** is chosen in Check geometry, or the file is corrected in the CAD system.

**Simulations** in the tree starts another simulation on any confirmed geometry of the project.

### Bodies

A STEP file with several solid bodies is imported as an assembly. **Bodies** on the Geometry tab, or Geometry in the tree, lists them by their part names with material, volume and, where the material has a density, mass. A body's own panel holds:

- **Name** (F2), used in the tree, the viewer and the report. An empty name restores the part name of the file.
- **Colour in the viewer**, which affects the display only.
- The body's faces, volume, mass, centre of mass and bounding box, and **Isolate in the viewer**.

![The bodies of an assembly with their materials and masses](images/guide/bodies.jpg)

### Check geometry

**Check geometry** lists what the import found in the file, one row per check, each with the entities it names and the corrections available, followed by a table of the same checks **By body**:

| Row | Finding |
| --- | --- |
| Invalid shape | Faces or edges that do not form a valid solid, including two faces of a body folded onto each other; and a body that intersects itself, with the faces and edges at each place and its coordinates |
| Open sheet or free edges | Faces that belong to no solid |
| Small edges, Small or sliver faces | Entities much smaller than the model, which force small elements around them |
| Model tolerance | The largest distance within which the file's faces, edges and vertices are taken to meet |
| Interferences between bodies | Pairs of bodies that overlap, with the volume they share; **Fix interferences** corrects them |
| Gaps between bodies | Pairs of bodies that nearly touch |
| Validation properties | The volume, surface area and centroid that the file declares, compared with those of the model as read. A difference above 0.5% is listed. |

An error stops a simulation from being set up on the geometry. Every other row can be accepted.

**Show** selects what a finding names. More than five findings of one check are folded: small edges and small faces into one line with **Show all**, other findings after the first three. **List all** unfolds them.

**A part that intersects itself.** Some CAD files hold a body whose faces or edges touch or cross where they should not, often at a corner between edges of a tenth of a millimetre. Many such parts mesh and solve, but the mesh can fail at that place, or take a wrong shape there. Check geometry names each place, and **Show** turns the view to it and marks it. **Start setup** and **Create simulation** then ask: read what was found, tick the box and choose **Go on with this part**. Before a result is used, inspect the mesh at the place, and do not use the stresses at it or close to it. Faces or edges that touch at the place are not joined in the mesh and carry no load across it: where the part should be one piece there, repair it first, since its displacements and stresses can be wrong everywhere. The finding stays in Messages as a Warning, also for a simulation that came with a copied project and was not asked about. **Run** asks for it as well, on each new mesh, and the run's record and its report print the Warning, so that whoever reads the results knows of it. To remove the fault, repair the body in the CAD system and upload the file again; **Heal** corrects some of them.

![Check geometry on two bodies that overlap](images/guide/check-geometry.jpg)

### Small features

**Small features** lists short edges, small and sliver faces and tiny bodies that force small elements around them. Select a row to show the feature in the viewer. In Advanced mode a row offers the step that removes it: **Merge** or **Remove** for a face, **Collapse** for an edge ([Defeature](#defeature)).

### Measure

**Measure** evaluates the selection:

| Selection | Value |
| --- | --- |
| One face | Area; the radius of a cylinder |
| One edge | Length; the radius of a curved edge |
| One vertex | Coordinates |
| Two entities | The least distance with its x, y and z components, drawn between the two nearest points, and the angle between two flat faces, two straight edges or one of each |

Distances are measured on the faceted model of the viewer. On curved faces they can differ from the exact distance by a few hundredths of a millimetre.

![The least distance between two bolt holes](images/guide/measure.jpg)

### Mass properties

**Mass properties** gives the volume, mass, centre of mass, bounding box and moments of inertia (about the centre of mass, along the global axes) of all bodies or of one body. Mass and moments require a density in the body's material; without it the panel gives the volume and the centre of volume and names the bodies that have none.

![Mass properties of an assembly](images/guide/mass-properties.jpg)

### Saved selections

A saved selection is a named set of bodies, faces or edges stored with the simulation. Supports, loads and mesh sizes can be scoped by it.

- **Create**: select the entities, then press **N**, or choose **Saved selection** on the Geometry tab.
- **Edit**: open it in the tree to rename it (F2), to replace its content with the current selection (**Use the selected**) or to show it in the viewer.
- **Import**: a body or face whose name in the STEP file starts with `NS_` becomes a saved selection of the same name without the prefix, `NS_fixed` giving **fixed**, when a simulation is set up on the geometry. **From CAD names** adds those that the simulation does not have yet.
- **Use**: the scope of a support, a load or a local mesh size is either **Picked in the viewer** or a saved selection of that kind. An item scoped by a saved selection follows every change of it. Deleting the selection leaves the item on the entities it held.

**Saved selections** in the tree lists each with its number of entities, their area, length or volume, and its type: **Manual** or **Imported**. Vertices cannot be stored in a saved selection.

![A saved selection and the items it scopes](images/guide/saved-selection.jpg)

### Coordinate systems

Forces, remote loads, gravity and prescribed displacements are given along the global axes unless a coordinate system is assigned. **Coordinate system** on the Geometry tab opens their list, where **Add a coordinate system** makes one:

1. Enter the origin, the x direction and any direction in the x-y plane, both in global axes. For x at 45° between global x and y, enter 1, 1, 0.
2. Check the resulting axes, listed in the panel and drawn in the viewer as red, green and blue arrows.
3. Set **Axes** of a load or support to the system.

Results can be shown in the components of a system, Cartesian or cylindrical ([Quantities](#quantities)). A system cannot be deleted while an item uses it.

![A local coordinate system drawn on the model](images/guide/coordinate-system.jpg)

## 7. Preparations

A preparation is the model as a simulation uses it. The first, **Preparation 1 · As imported**, is the model as it was read; every step applied to the geometry makes a new one, numbered in order and named after its last step, such as **Preparation 2 · Split**. A preparation is never changed, so any earlier one can be restored.

The steps are in the Geometry tab's Prepare and Heal groups. **Fix interferences** opens from Check geometry and from Messages, where a pair of bodies overlaps, and **Scale** from **Model units** on the Geometry panel. Each opens a panel with the same three actions:

1. **Preview** computes the step and reports the bodies, faces and edges before and after it, with **Show** for what it changes.
2. **Apply** makes a new preparation from the one shown in the viewer, and opens the mapping report of the open simulation. Before a simulation is started it opens the new preparation, which the viewer then shows.
3. **Go back to** the earlier preparation undoes the step.

A step's buttons, such as **Use the selected faces**, take what is selected in the viewer. A step opens with the entities you selected yourself for no other tool, or with those a **Show** button, a body or a saved selection opened from the tree displays, and never with the faces another item holds. What is selected while it is open is not taken by the support, load or mesh size added next.

**Cancel** stops a preview or a step that is waiting or being computed. The model is then as it was. A step that finishes within a few seconds may be applied before it can be stopped; **Go back to** undoes it. A preparation counts no solver time.

| Command | Purpose | Mode |
| --- | --- | --- |
| **Split by plane** | Cut a body at a plane, for example a plane of symmetry | Both |
| **Imprint** | Divide faces where bodies touch | Both |
| **Share topology** | Connect touching bodies with common nodes in place of a bond | Advanced |
| **Suppress body** | Leave bodies out of the mesh and the solve | Both |
| **Defeature** | Remove holes, fillets, chamfers or selected faces | Advanced |
| **Merge faces**, **Collapse edges** | Remove strip faces and short edges from the mesh topology | Advanced |
| **Fix interferences** | Subtract the overlap of two bodies from the larger one | Both |
| **Scale** | Correct the length unit, or scale the model by a factor | Both |
| **Re-import with options** | Read the file again with healing options | Advanced |

### Preparation history

Once a geometry has more than one preparation, they are listed under it in the tree, the current one marked **current**. **Preparations** on the Geometry tab shows the history: each preparation with its steps, bodies and faces, and the simulations set up on it. Open one to rename it (F2) or to **Go back to this preparation**.

![The history of a geometry's preparations](images/guide/preparation-history.jpg)

### Mapping report

A simulation stays on its preparation until it is moved. When a new preparation is made, the mapping report of each simulation on the geometry opens in turn and lists where every support, load, body, bond, local size and saved selection goes:

| Group | Meaning |
| --- | --- |
| **Matched** | Found in the new preparation and moved |
| **Ambiguous** | More than one candidate, or part of the scope no longer exists: select the target, or **Leave it out** |
| **Unmatched** | Not found; left out, and shown as missing input |

**Show** marks an item on the new preparation. **Accept and move the simulation** requires a choice for every ambiguous item. **Keep it where it is** leaves the simulation on its preparation. **Decide later** closes the report; until it is answered, the simulation and its Geometry item carry the **outdated** mark and the Geometry panel opens the report again. A mesh made on another preparation is marked outdated as well and is generated again before a run.

![The mapping report after a split](images/guide/mapping-report.jpg)

### Split by plane

**Split by plane** cuts one body along a plane. Select the body, enter the **Position** of the plane (the body's centre by default) and its **Normal** along x, y, z or a direction typed in; the viewer draws the plane in orange with its normal. **Keep** retains both sides, the side the normal points to, or the other side. Two retained sides touch at the cut and are bonded there as touching bodies are.

![The preview of a split by a plane](images/guide/split.jpg)

### Imprint

**Imprint** divides the faces where bodies touch, so that the shared area becomes a face of its own on each body, to which a load or a bond can be assigned. The import does this where bodies meet exactly; the command is for models imported before that, and for imprinting within a chosen tolerance.

Simple mode imprints every body within 0.1 mm. Advanced mode selects the bodies and the **Tolerance**, the distance at which two faces still count as touching. The preview states the number of interfaces. Imprint never closes a gap: a tolerance that would move a face, or one of 1% of the model's size or more, is refused.

### Share topology

**Share topology** (Advanced mode) turns a group of touching bodies into one part: where two bodies of the group meet they share one face, meshed with common nodes, and no bond is written between them. Select the bodies and press **Use the selected bodies**; **Add a group** defines a further group. Bodies in no group, and bodies of different groups, remain bonded.

The bodies of a group must meet exactly, face on face. A group of one body, a body in two groups and a body that touches no other body of its group are refused before the step runs. Bodies that overlap, or that leave a very small gap, are refused by the step.

![Two bodies grouped to share the face between them](images/guide/share-topology.jpg)

A shared-topology group has these consequences:

- Its bodies are meshed with tetrahedra. A mesh on **Automatic** states this in its summary; a body set to be swept in the open simulation's mesh is refused in the panel.
- A shared face is inside the part. A load, support or thermal condition on it, and a bond between two bodies of the group, are refused at the run.
- Where bodies of two materials share a face, the stresses there are averaged across both materials. Bonded bodies keep the values of each side.
- Splitting, imprinting or defeaturing a body that shares faces is refused. Apply those steps before the share step.

### Suppress body

**Suppress body** leaves bodies out of the mesh and the solve. Tick them, or select them in the viewer; **All** and **None** stand above a list of more than six. A right click on a body in the tree opens the step with that body ticked. A suppressed body stays listed under Geometry, struck through, named after the preparation it was suppressed from, such as **Body 1 of Preparation 2**, since bodies are numbered afresh in each preparation. Its row restores it: a new preparation with the same steps and the body included, without a material.

### Defeature

Holes, fillets and strip faces that are not relevant to the result still force small elements around them. **Defeature** (Advanced mode) removes them from the solid and extends the neighbouring faces over the gap.

| Remove | Selection |
| --- | --- |
| Holes up to a diameter | A full ring of cylindrical or conical faces about one axis: a hole through the body, or a blind one with a flat, drilled or ball-ended bottom |
| Fillets up to a radius | A round of one radius between two faces |
| Chamfers up to a width | A flat bevel |
| **The faces picked** | The faces of a feature selected in the viewer, for example the wall and the bottom of a blind hole |

The search covers the ticked bodies, or every body. **Faces to keep** retains any feature that holds one of the listed faces, for example a bolt hole. Each feature is removed on its own, and kept, with the reason, where the body would not remain one closed solid. The preview lists each feature with its size and the share of the body's volume it changes, and the volume before and after. Press a feature's name to select its faces in the viewer.

A step removes features for up to five minutes and lists the ones it did not reach. On a large part a second run can then remove a few more or fewer, so check the count after **Apply**, and remove the rest in a second step.

A preview that finds nothing to remove says why and what to try, and **Apply** is off until a choice is changed:

- **No hole, fillet or chamfer of that size was found.** Enter a larger size. A hole that another feature cuts into, such as one that ends in a bore, is not found by size: select its faces under **The faces picked**.
- **Some faces were not picked.** A hole or a pocket is removed only with all of its faces, the walls and the bottom, and a box selection takes only the faces in view. Press the name in the preview's list to select the whole feature, then **Use the selected faces**.
- **The neighbouring faces cannot be extended to close the gap.** Remove a round or a chamfer along the rim first, in a step of its own, or change the part in the CAD system.

> A change of more than 5% of a body's volume is marked in orange. A bore, slot or pocket that defines the part is found in the same way as a small hole: keep it with **Faces to keep** or a smaller size. The step is not refused, and **Go back** undoes it.

Loads and selections on a removed face are left out by the mapping report; a face that grows over a hole keeps its assignments.

![The preview of a hole removed by Defeature](images/guide/defeature.jpg)

### Merge faces and collapse edges

These steps (Advanced mode) change the mesh's view of the model, not its shape:

- **Merge faces** takes every strip face narrower than the **Largest width** (at least four times longer than wide) out of the topology. The faces beside it meet at one of its long edges.
- **Collapse edges** takes every edge shorter than the **Longest edge** out. Its two ends become one point.

The surfaces and the volume stay the same. The preview states the **Deviation**, the largest distance between the mesh and the CAD shape where an entity was removed. A width or length of 0.1% of the model's size or more is refused; remove a larger feature with Defeature.

### Fix interferences

**Fix interferences** corrects bodies that overlap, such as a pin drawn larger than its hole. Check geometry lists each pair with the shared volume, and a mesh of overlapping bodies carries a Warning in Messages; both open the step.

The smaller body is subtracted from the larger, so the shared volume belongs to the smaller body alone. The two bodies then meet face to face and are bonded there. The smaller body keeps its faces, and the larger keeps every face the cut does not reach. The preview states the shared volume of each pair and each body's volume before and after. Simple mode corrects every pair; Advanced mode corrects the bodies ticked. A cut that would divide the larger body, or leave nothing of it, is refused with what to do.

Where a file holds one body twice at the same place, Check geometry states that the two are the same body and offers **Suppress the copy**. Solved with both, the part would have twice its mass and stiffness.

![The preview of an interference corrected](images/guide/fix-interferences.jpg)

### Scale

**Model units** on the Geometry panel opens **Scale**, which corrects a model read in the wrong unit or scales it by a factor between 1/1000 and 1000, about the origin. The panel states the model's size before and after.

Accepting the mapping report also scales the positions and sizes entered on the model: reference points of remote loads, free surfaces, axes and origins, classification lines, and the mesh's sizes and regions, so that the mesh is the same mesh of the scaled model. The report lists each value before and after. Pressures, forces, temperatures and materials keep their values.

> A prescribed displacement and a formula in x, y and z are kept as entered, since a scale factor cannot be applied to them without knowing their meaning. Each is a Warning before every run until it is changed or marked **Keep as typed**.

### Healing options

**Healing options** (Advanced mode) lists the corrections applied by the import and sets those of the next upload: degenerated edges and faces, small edges, small faces, and, for a file made only of surfaces, sewing and making solids. All are off by default. **Re-import with options** reads the geometry's own file again with other options and makes a new preparation from the result, which leaves the import unchanged.

## 8. Mesh

**Mesh 1** under **Mesh** in the tree, or **Settings** on the Mesh tab, holds the settings of the mesh. The Size and Method groups of the tab add local controls under it, each with its own panel.

### Mesh settings

A new simulation can be meshed with the defaults. The main settings are:

| Setting | Function | Default |
| --- | --- | --- |
| **Fineness** | 1 (very coarse) to 10 (very fine): the largest element as a share of the model's diagonal | 5, about 3% |
| **Preset** | **Mechanical** for static, thermal and modal runs; **Nonlinear** finer and more even; **Custom** once a value is set by hand | Mechanical |
| **Method** | **Automatic** sweeps hexahedra where a body allows it; **Tetrahedra only** does not | Automatic |
| **Repair** | Repair of sliver tetrahedra after meshing | Automatic |
| **Element order** (Advanced) | Second order: 10-node tetrahedra and 20-node hexahedra. First order: 4-node tetrahedra, for steady-state thermal runs only. | Second |

First-order tetrahedra are far too stiff for stresses and displacements, so a static, modal or thermal stress run on them is refused.

The **Advanced** group sets each value directly:

| Setting | Function |
| --- | --- |
| **Global size** | The largest element edge length. Empty: the size that the fineness gives. |
| **Minimum size** | The smallest size that curvature may ask for. Empty: one twentieth of the largest element. |
| **Curvature capture**, **Curvature angle** | Smaller elements on curved faces; the arc one element may span, 36° for second-order elements at fineness 5 |
| **Growth** | How much larger an element may be than the one beside it: 1.5 for Mechanical, 1.2 for Nonlinear |
| **Proximity capture**, **Elements across a gap** | Elements across every narrow gap and thin wall of a body. On a thin part it can triple the number of elements. |
| **Volume algorithm** | **Program controlled** is Delaunay, which reproduces the same mesh for the same settings; HXT is faster on large models and may not |
| **Elements through the thickness** | The minimum number of layers through a thin swept body |
| **Integration of hexahedra** | **Reduced** (C3D20R, the default) or **Full (C3D20)** |

A mesh made before the fineness setting existed keeps its global size, and **Use fineness and presets** converts it. The tutorial uses a **Global size** of **5 mm**.

![The mesh settings](images/guide/mesh-settings.jpg)

### Estimate and generate

**Estimate** on the Mesh tab gives the expected range of elements and nodes, the memory and the time before the mesh is made ([The estimate card](#the-estimate-card)). **Generate**, or **G**, makes the mesh on the server and counts solver time like a run.

The mesh is then drawn in the viewer, and its panel gives the element and node counts and a quality summary: the ratio of the inscribed to the circumscribed sphere radius of each element (1 for a regular tetrahedron) and the smallest scaled Jacobian. The tutorial's mesh has about 25,000 elements and 46,000 nodes.

![The tutorial's mesh, refined around the hole](images/guide/12-mesh.jpg)

While the mesh is made, its panel states its place in the queue, or the size it is meshed with. **Cancel the mesh** stops it: a mesh that is still waiting counts no solver time, and one that has started counts the time it used. If two simulations wait for the same mesh, it is cancelled for both.

A mesh is reused while its settings and the geometry are unchanged. A right click on its row in the tree deletes the generated mesh: its settings stay, and the runs solved on it keep their results. **Add mesh** makes a second mesh with the same size and order, for example for a convergence study. One mesh is then marked "for runs", the one the next run uses; **Use this mesh for runs** in another's panel moves the mark.

> **Sizes below the model's tolerance.** An element smaller than the tolerance of the file (the **Model tolerance** row of Check geometry) may not mesh the face it lies on. The Mesh panel names each such size above **Generate** with both values, and recommends a larger size or the healing options for small edges and faces. The mesh can still be generated; a run on it requires an acknowledgement.

### Local sizes

Select the entities, then choose the control in the Mesh tab's Size group. Or choose the control first: while a size, edge divisions or a gap holds nothing, each entity clicked in the viewer is added to it, and a second click takes it out. As for a [support](#12-supports), only what you selected yourself for no other tool is taken. Elements grow from a local size to the global size.

| Control | Effect | Mode |
| --- | --- | --- |
| **Body size**, **Face size**, **Edge size** | The element size on the selected bodies, faces or edges. The tutorial has a face size of **0.5 mm** on the hole. | Both |
| **Vertex size** | The element size around the selected vertices | Advanced |
| **Edge divisions** | A fixed number of elements along the selected edges. On the edge that links a swept body's two ends it sets the number of layers. | Advanced |
| **Sphere of influence**, **Box of influence** | The element size inside a region, drawn in orange. **Centre on the selection** positions it. | Advanced |
| **Gap refinement** | The number of elements across the gap between two selected faces | Advanced |

In Advanced mode a size is **Soft** (the largest size there; curvature and proximity may refine further) or **Hard** (exactly that size). A hard size on a face with small holes can reduce the rim of each hole to three elements; give the holes an edge size of their own. A size on a face or an edge can also refine a body that touches it.

![A face size on the holes of a bracket](images/guide/local-size.jpg)

![A sphere of influence at the root of a fillet](images/guide/sphere-of-influence.jpg)

### Mesh method

With the method **Automatic** every body that can be swept is meshed with 20-node hexahedra and every other body with 10-node tetrahedra. The mesh summary states the reason for each body. A body is meshed with one element type throughout.

| Sweep | Bodies |
| --- | --- |
| One-to-one | From one end face to the other: a bar, or a plate with through holes |
| Stacked | Through the levels of a stack: a stepped shaft, a hub on a flange, a plate with a boss or a blind pocket |
| Revolved | Round an axis: a ring or a tube whose section stays off the axis |
| In blocks | A body without one sweep direction, such as an L-bracket or T-bracket, divided at its inside corners into blocks, each swept along its own axis and sharing nodes with the next. The model itself is not cut. |

**Method per body** (Advanced mode) assigns **Tetrahedra** or **Swept hexahedra** to the selected bodies whatever the method of the mesh.

![A heat sink meshed with 20-node hexahedra, swept along its fins](images/guide/swept-mesh.jpg)

A sweepable body is meshed with tetrahedra in these cases, each stated in the summary:

- Its walls are much thinner than the element size, and two hexahedra across them would need several times the elements of its tetrahedral mesh, or more than a part may have. An element size near half the wall thickness gives hexahedra.
- A small feature, such as a pin hole, would leave hexahedra of a body in blocks more than 10 times as long as they are wide.
- It shares faces with another body ([Share topology](#share-topology)).

Where the section is meshed by the general quadrilateral mesher, the number of elements across a wall follows the element size alone. The summary states the number reached when it is below **Elements through the thickness**.

### Sweepable bodies and blocks

**Sweepable bodies** on the Mesh tab lists the sweep class of each body before meshing, or the reason it has none, with a button that selects the faces in the way of a sweep. After meshing it also states what each body received.

In Advanced mode:

- **Source and target** selects the two end faces of one body's sweep. A selected face must be one of the ends that the sweep analysis finds; otherwise the body gets tetrahedra, with the reason. A body meshed in blocks has no end faces to select.
- **Blocks** allows bodies to be divided into blocks (on by default). With it off, those bodies get tetrahedra.

![The sweep class of each body](images/guide/sweepable-bodies.jpg)

### Mesh quality

Every mesh is graded against limits on the shape of its elements. The grade describes the mesh, never the design.

| Badge | Meaning | Effect on a run |
| --- | --- | --- |
| Green | Every element is within the limits | None |
| Yellow | At least one element is beyond a warning limit: a sliver, a high aspect ratio, an extreme corner angle | An acknowledgement is required when these are more than 0.2% of the elements, or more than 5% of the elements of one body |
| Red | At least one element is beyond a limit that stops a run: inverted or flat | The run is refused; refine the mesh there |

The limits are listed in [Known limitations](LIMITATIONS.md#23-the-mesh). A small number of elements beyond a warning limit is normal on a real part; a large number indicates that the element size is too large for a thin or small feature.

The Mesh tab's Quality group evaluates the mesh:

- **Quality report** opens the dock's **Quality** tab: each limit with the number of elements beyond it and **Show**; in Advanced mode every metric per element shape with its smallest, largest and mean value and a histogram whose bars show their elements. **Isolate failed elements** and **Isolate warned elements** show them in the viewer, and **Create saved selection** stores them. The **Statistics** tab has the counts by element type, the degrees of freedom, and each body's method, curving and repair.
- **Worst elements** lists the 25 worst elements of a metric and moves the view to each.
- **Colour by quality** colours each element by the limits (grey, orange, red) or by one metric.
- **Section cut** cuts the mesh with a plane and shows whole elements on the near side.

![The quality report in the dock, with the elements coloured by quality](images/guide/mesh-quality.jpg)

A mesh made before the quality of each element was stored shows its summary and cannot be coloured. Change a setting and generate it again.

### Repair

**Repair** is **Automatic** for a new simulation. After meshing, sliver tetrahedra are repaired within the patches around them. When the repair changes the mesh, the unrepaired mesh is made as well, and the repaired one is used only if it is no worse. Meshing then takes two to three times as long. **Off** keeps the mesh as generated. A simulation made before this setting was available has it off. In Advanced mode the target of the repair can be set: the SICN at or below which an element is repaired, and an edge ratio above which it is.

### Mesh export

**Mesh file** (Advanced mode) saves the mesh shown, or the one used by runs, for another program. Select the format and the length unit, then **Download**.

| Format | Content |
| --- | --- |
| **MSH** | Gmsh, version 2.2: each body a named volume group, each face a named surface group |
| **VTK** | Legacy VTK for ParaView: the elements with their body's number |
| **UNV** | I-DEAS universal file, as read by Salome and Code_Aster, with a group for each body and face |
| **BDF** | Nastran bulk data: the nodes and elements, with the body's number as property number |

Nodes are numbered as in the solver input, so a node of the file is the node of the same number in `deck.inp`. The file holds the mesh alone, without materials, supports or loads.

![The mesh export dialog](images/guide/mesh-export.jpg)

## 9. Analysis types

### Analysis type

**Analysis settings** in the tree, on the Model workspace's Analysis tab, selects the analysis type and holds its settings.

| Type | Result | Materials require |
| --- | --- | --- |
| **Linear static** (default) | Displacements, strains, stresses and reactions | Young's modulus, Poisson's ratio |
| **Steady-state thermal** | Temperature, heat flux and heat flows | Thermal conductivity |
| **Thermal stress** | Temperatures, and the displacements, stresses and reactions they cause together with structural loads | All of the above and thermal expansion |
| **Modal** | Natural frequencies and mode shapes | Young's modulus, Poisson's ratio, density |

A simulation that has not been renamed is named after its analysis type, and its name follows a change of the type. A name entered by hand is never changed.

### Linear static

Small displacements of linear elastic bodies under supports and loads. The panel shows **Large deflection: Off**: the bodies keep their undeformed stiffness and shape. Large deflection is planned with the nonlinear analyses.

### Steady-state thermal

Heat conduction in the bodies under the [thermal loads](#thermal-loads), listed in the tree as **Thermal conditions**. A face without a thermal condition is insulated. Every body needs at least one fixed temperature, convection or radiation. Supports have no effect. In place of reactions the run gives the heat flow of each thermal condition and the heat balance.

![A steady-state thermal analysis: convection on the fins of a heat sink](images/guide/thermal-analysis.jpg)

### Thermal stress

A steady-state thermal step followed by a static step on the temperatures it finds, solved in one run. Set the **stress-free temperature** in Analysis settings; the thermal strain is the expansion multiplied by the temperature above it. Thermal conditions, supports and structural loads all apply.

**Temperatures given by a formula.** In Advanced mode, **Temperatures: Given by a formula** replaces the thermal step by a known temperature field, such as a measured one or that of a benchmark. Enter **T(x, y, z)** with its length and temperature units. `20 + 0.5 * z` in °C with z in mm is 20 °C at z = 0 and 70 °C at z = 100 mm. The formula is evaluated at every node at its undeformed position in the global axes. Thermal conditions are refused with it, and conductivity is not required.

![A temperature field given by a formula](images/guide/temperature-formula.jpg)

**Formula syntax**, for temperatures and for a [pressure by formula](#pressure-by-formula):

| Element | Accepted |
| --- | --- |
| Values | Numbers (`2.5`, `1e-3`), `x`, `y`, `z`, `pi`. Decimals are written with a point. |
| Operators | `+`, `-`, `*`, `/`, `^` or `**`, parentheses. Every product needs `*`: `2 * x`, not `2x`. `-x^2` is `-(x^2)`. |
| Functions | `sqrt`, `abs`, `exp`, `ln`, `log10`, `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `atan2(y, x)`, `sinh`, `cosh`, `tanh`, `min`, `max`. The values of `atan2`, `min` and `max` are separated by a comma and a space: `max(0, 1.5 * x)`. |
| Angles | Radians |

A comma between two digits without a space, as in `1,5` or `max(0,1)`, is refused where it can be a decimal comma or a mark between thousands. The message states what to type for each meaning.

A formula that cannot be read is marked while it is typed, with the position of the fault. One that gives no number at a node, such as `sqrt(z)` at a negative z, or a temperature below absolute zero, is refused when the run starts, with the node and its position.

### Modal

Natural frequencies and mode shapes of the bodies as the supports hold them, without loads. Enter the **Number of modes**, up to 100, counted from the lowest frequency. Modal runs use the SPOOLES solver, which is selected with the analysis type ([Equation solver](#equation-solver)).

**Limit the search to a frequency range** (Advanced mode) keeps the modes between a **Lower bound** and an **Upper bound**. The run finds the lowest modes, as many as requested, and then discards those outside the range; request at least as many modes as lie below the upper bound. A run that may have missed modes in the range states so under the frequency table, and one that finds none fails with the reason.

A body that no support holds has six rigid-body modes at or near zero frequency. The run compares the number of near-zero modes found with the number the supports leave free, and marks a difference in orange. More than expected indicates a body that nothing holds, bodies joined only along a line or at a point, or an elastic support too soft to hold the part. Mode shapes are scaled to a largest displacement of 1.

The results of such a run open on the first mode after the rigid-body modes, mode 7 for a body without supports. The rigid-body modes are marked in the frequency table and can still be selected.

![A modal analysis: the frequency table and a mode shape](images/guide/mode-shape.jpg)

### Output requests

**Output requests** (Advanced mode) selects the results that a linear static or thermal stress run keeps: **Stress**, **Strain**, **Reactions** and **Error estimate**, all on by default. The displacement is always kept. A result that is left out is not written by the solver, which makes the run's files smaller, and is absent from the results and the report: without the stress there is no equivalent or principal stress and no safety factor; without the reactions there is no load balance. The error estimate requires the stress.

Leave out the stress and the strain where the model makes them singular, since their largest values then grow with every finer mesh and do not converge. The bimetal strip on the Examples tab does so: where the bond between its two materials meets a free edge, the linear elastic stress and strain are unbounded, while the deflection and the reactions converge.

## 10. Materials

### Material library

**Library** on the Materials tab opens **From the library or your materials** in the Materials panel, which adds a material from the library or from the account's own materials. **Search materials** finds a material by any words of its name, product form or source; select one to read its values, and press **Add this material**. The library holds 24 metals from MIL-HDBK-5G and a generic structural steel (A709 Grade 50) from FHWA and NIST documents, with the source shown beside each value.

> The values are generic, and the yield and tensile strengths are minimums for the product form or grade named in the source. Compare them with the data of the material used.

![The material library](images/guide/material-library.jpg)

### Material properties

**New material** adds an empty material. All materials are linear elastic and isotropic.

| Property | Required for |
| --- | --- |
| Young's modulus, Poisson's ratio | Every structural analysis |
| Density | Gravity, acceleration, rotational velocity, modal analysis, mass |
| Thermal expansion | Thermal condition, thermal stress |
| Thermal conductivity | Steady-state thermal, thermal stress |
| Yield strength | The safety factor |
| Tensile strength | Not used by the solver; printed in the report |

A new material is also stored in the account's materials for later simulations.

### Temperature-dependent properties

Conductivity, Young's modulus, Poisson's ratio and thermal expansion can each be a table against temperature, used by steady-state thermal and thermal stress runs. In the material's **Against temperature** group, **Vary** beside a property opens its table, and **Edit** opens one that has rows.

- Rows copied from a spreadsheet, temperature and value side by side in the units above the columns, can be pasted into a temperature cell. A heading row is skipped. Lines such as `20,12` are refused, because they can be one number or two columns; copy the cells from the spreadsheet itself.
- The values are linear between rows and constant beyond the first and last row, as the graph below the table shows.
- A table of thermal expansion holds mean coefficients from one reference temperature.

The library's structural steel has tables of Young's modulus, thermal expansion and conductivity up to 700, 750 and 800 °C.

![Young's modulus as a table against temperature](images/guide/temperature-table.jpg)

### Assignment to bodies

In a model with one body the material is assigned at once. With several bodies, **Assign to bodies** opens the list of bodies, where each is given its material. A body without a material stops the run.

## 11. Connections

Touching faces of different bodies are bonded: the solver ties the nodes of one face to the other face, which transfers all forces and, in a thermal analysis, heat. The interfaces are found at import.

### Bond detection

The import pairs faces of different bodies within 0.1 mm. Where two bodies meet exactly over a part of a face only, such as a block on a wider plate, the import divides the faces first, so that the bond joins the shared area alone. Bodies with a small gap or a small overlap are left as the file has them and bonded across it.

**Bonds** on the Connections tab lists each pair with its two bodies and faces, the shared area and the distance between them (touching, a gap or a penetration). Select a pair to show its faces, one blue and one pink. **Accept** each pair, or **Remove** it where the parts are not joined; a removed pair stays listed and can be restored. **Select all**, above the list, applies either action to every pair.

![The bonds of an assembly, with one pair selected](images/guide/bonds.jpg)

Bodies that are to be joined but are not listed may be farther apart than the tolerance. **Re-detect** searches again; Advanced mode sets the tolerance, which must be under 1% of the model's size. A pair found again keeps its review, and one no longer found leaves the list.

> Every body must be held, by a support or through a bond to a held body. Otherwise the run is refused.

### Bond sides

In each bond the nodes of one face follow the other face. By default the face with the finer mesh follows, which is the more accurate arrangement. In Advanced mode **Swap sides** makes the other face follow, for example the face of the more flexible body, and **Automatic** restores the default.

- A run that ties the coarser face by choice carries a Warning and a note in the report: the bond is then softer than it should be and conducts less heat. In a bonded bar the end displacement was up to 8% too large, while the reactions matched the loads.
- A face can follow one face only. Two bonds with the same following face show an Error, and the run does not start until one is swapped, reset or removed.

### Bond results

After a run each row states which face followed and how many of its nodes were tied. Nodes that found no point of the other face within the tolerance are counted as unmatched and raise a Warning. This is expected where the two faces overlap only in part; elsewhere, re-detect with a larger tolerance or close the gap in the CAD model.

Stresses within a few millimetres of a bonded face can differ by up to about 13% from the exact solution. Where stresses at the interface matter, use [Share topology](#share-topology).

## 12. Supports

Select the entities in the viewer, then choose the support on the Supports tab. Or choose the support first: while it holds nothing, each face or edge clicked in the viewer is added to it, and a second click takes it out. The model shows each support where it acts ([Load and support symbols](#load-and-support-symbols)).

A new support takes only what you selected yourself since the last item was added. Faces that are highlighted because a body or another item is open are not taken, nor are faces selected for a mesh size, a saved selection or a preparation step. To change the scope later, select other entities and press **Pick** on the scope row; **×** removes them all.

| Support | Holds | Scope | Mode |
| --- | --- | --- | --- |
| **Fixed** | Every displacement component | Faces, edges | Both |
| **Displacement** | The components entered, at the values entered | Faces, edges | Both |
| **Frictionless** | The displacement normal to a flat face | Flat faces | Both |
| **Symmetry** | The same, for a plane of symmetry | Flat faces | Both |
| **Elastic support** | Springs normal to the face | Faces | Advanced |
| **Cylindrical** | Radial, tangential and axial directions of a cylindrical face | Cylindrical faces | Advanced |

> Every support holds in both directions: a face does not lift off. The stresses directly beside a held edge are not meaningful, since a line support is a singularity in linear elasticity. The reaction is exact.

### Fixed

Holds every node of the faces or edges at zero displacement in all three directions.

![A fixed support on four bolt holes](images/guide/fixed-support.jpg)

### Displacement

Prescribes the displacement of the faces or edges along x, y and z, in the global axes or those of a coordinate system. A component of 0 holds that direction; an empty component is free. A prescribed displacement acts in every load case.

### Frictionless and symmetry

Both hold each flat face against displacement along its normal and leave it free to slide in its plane. **Symmetry** is the same condition named for a plane of symmetry, where a half or a quarter of a symmetric part is modelled. Loads and supports must be symmetric about the plane as well.

### Elastic support

The faces rest on an elastic foundation that reacts along their normals with a pressure equal to the stiffness multiplied by the normal displacement. It does not restrain sliding, so further supports may be needed.

### Cylindrical

Holds cylindrical faces, such as a bore on a pin or a shaft in a bearing, in the directions of each face's own cylinder: **Radial**, **Tangential** and **Axial**, each **Fixed** or **Free**. By default only the radial direction is fixed, so the face can rotate about its axis and slide along it.

The axis is determined from the nodes of the mesh. A flat or conical face, a strip one element wide, or a face with so few elements that its nodes fit two cylinders (half a bolt hole through a plate one element thick) is refused before the run with the reason. A finer face size resolves the last two.

![A cylindrical support on a bearing seat of a shaft](images/guide/cylindrical-support.jpg)

## 13. Loads

Select the entities in the viewer, then choose the load on the Loads tab, or choose the load first and click its entities, as for a [support](#12-supports). The tab offers the loads that the analysis type accepts. Each value has a unit of its own ([Units](#19-units)). The model shows where each load acts and in which direction ([Load and support symbols](#load-and-support-symbols)).

A load given by components needs at least one of them; a component left empty is 0 once another has a value.

| Load | Acts on | Quantity | Mode |
| --- | --- | --- | --- |
| **Force** | Faces, edges or vertices | Total force | Both |
| **Pressure** | Faces | Normal pressure | Both |
| **Pressure by formula** | Faces | p(x, y, z) | Advanced |
| **Hydrostatic pressure** | Faces | Fluid density, free surface | Advanced |
| **Remote force and moment** | Faces | Force and moment at a point | Advanced |
| **Bearing load** | Cylindrical faces | Total force | Advanced |
| **Line load** | Edges | Force per length | Advanced |
| **Gravity** | Every body | Acceleration | Both |
| **Acceleration**, **Rotational velocity** | Every body | Acceleration; angular velocity | Advanced |
| **Thermal condition** | Every body | Temperature change | Both |
| Thermal loads | Faces or bodies | See [Thermal loads](#thermal-loads) | |

> Stresses at a loaded edge or vertex are not meaningful: a line load and a point load are singularities in linear elasticity.

### Force

A total force along the global axes or those of a coordinate system. On faces it is distributed in proportion to area, on edges in proportion to length, and on vertices equally. One force acts on one kind of entity; use a second force to load faces and edges together. For a load per area, use a pressure.

### Pressure

A uniform pressure normal to each face. A positive value pushes on the face towards the body, a negative value pulls.

### Pressure by formula

A pressure that varies over the faces, given as **p(x, y, z)** in the global axes at the undeformed position, with the syntax of [Thermal stress](#thermal-stress). `max(0, 9.81 * (2 - z))` in kPa with z in m is water of density 1000 kg/m³ up to z = 2 m, and zero above it.

Where the formula changes sign, falls to zero or varies strongly within an element face, the face is subdivided for the integration. A variation over much less than an element is followed only as far as the mesh resolves it. A formula that gives no number at some point of its faces, or zero everywhere on them, is refused when the run starts.

![A pressure given by a formula on the wall of a vessel](images/guide/pressure-formula.jpg)

### Hydrostatic pressure

The pressure of a fluid at rest: density × gravity × depth below the free surface, and zero above it. Enter the fluid density, a point on the free surface and the gravity acting on the fluid. It loads the faces only; add **Gravity** for the weight of the part itself.

![The hydrostatic pressure of the contents of a vessel](images/guide/hydrostatic-pressure.jpg)

### Remote force and moment

A force and a moment at a reference point, transferred to the attached faces as a statically equivalent distribution. The faces remain free to deform. A force whose line of action does not pass through the centre of the faces also turns them about it.

**From faces** enters the reference point: the centre of the faces selected in the viewer, or of the load's own faces when none is selected. For flat faces, and for faces that share no axis, the centre is their centroid. For cylindrical or conical faces about one axis it is the point on the axis at mid-length, also where the bore has a keyway or only half of it is selected. The coordinates can be edited afterwards and do not follow the faces if the geometry changes.

![A piping force and moment at a reference point of a nozzle](images/guide/remote-load.jpg)

### Bearing load

The force of a pin or shaft on a bore, or of a bearing on a shaft: a pressure p0 cos θ on the half of the faces towards which the force acts, largest in its direction and zero at the sides, scaled so that it adds up to the force. The axis is determined from the mesh, and the force must be at right angles to it. Select every face of the bore, since a bore often consists of two half faces.

A load that the faces cannot carry is an Error as soon as it is entered, and its message states what to use instead:

| The load | What to use |
| --- | --- |
| Acts along the axis, or has an axial part | A **Force** for the axial part, on the same faces or on the shoulder that takes it |
| Acts across a notch, a slot or a hole in the seat, so that the pressure would also push sideways | A **Force** on the same faces |
| Is on one of the two half faces of a bore | The other half added, which the message names |
| Is on faces of two cylinders | A bearing load for each bore or shaft |

![A bearing load on the hole of a lifting lug](images/guide/bearing-load.jpg)

### Line load

A force per length along edges, such as a load along a weld line. The total on each edge is the force per length multiplied by its length. On a body swept with hexahedra under a line load, reduced integration can permit hourglass deformation, which raises a Warning: set **Elements through the thickness** to 2 or more, set **Integration of hexahedra** to **Full (C3D20)**, or mesh the body with tetrahedra.

### Gravity, acceleration and rotational velocity

These act on every body through its density.

- **Gravity**: the acceleration of gravity. For gravity downwards along z, enter z = −1 g.
- **Acceleration**: the acceleration of the frame that the bodies are in, such as a braking vehicle. The inertia acts against it: +1 g upwards loads the bodies as gravity of 1 g downwards does. It adds to a gravity load.
- **Rotational velocity**: the centrifugal load of a steady rotation about an axis, given by a point, a direction and the angular velocity. To enter the axis from the geometry, select a cylindrical or conical face about it, such as a shaft or a bore, and press **Axis of face …** under **From faces**. Several faces must share one axis.

### Thermal condition

A uniform temperature change of every body in a linear static analysis, measured from the stress-free temperature. Each material expands by its thermal expansion multiplied by the change, against the supports and the other bodies. For a temperature field, use a [thermal stress](#thermal-stress) analysis.

### Thermal loads

| Load | Definition | Mode |
| --- | --- | --- |
| **Temperature** | A fixed temperature of the faces | Both |
| **Heat flux** | Heat per area through the faces, positive into the body | Both |
| **Convection** | Film coefficient × (surface temperature − ambient temperature) | Both |
| **Radiation** | Emissivity × Stefan–Boltzmann constant × (T⁴ surface − T⁴ ambient), to the surroundings only | Advanced |
| **Heat flow** | A total heat in watts, distributed over the faces as a uniform flux | Advanced |
| **Heat generation** | Heat per volume in the ticked bodies | Advanced |
| **Perfectly insulated** | Records that faces are insulated, as a face without a thermal condition is. Another thermal condition on them is refused. | Both |

### Load cases and combinations

In a linear static analysis in Advanced mode, **Load cases and combinations** groups the loads into load cases and combines their results.

1. **Add load case**: the first holds every load. Tick the loads that each further case holds; a load can be in several. Every load must be in a load case or suppressed: a load added later is in none, and its panel and this one offer **Add to** each load case.
2. **Add combination**: enter a factor for each load case, such as **Ultimate = 1.35 × Dead + 1.5 × Live**. An empty factor leaves the case out.
3. Run once. Each load case is solved as a static step of its own on the same supports and mesh, with the results of a run of its loads alone.
4. In the results, **Result set** selects the load case or combination shown. The summary, reactions, exports and saved views follow it, and the report lists each.

![Load cases and a combination](images/guide/load-cases.jpg)

A combination is evaluated after the solve, component by component, which is exact for a linear static analysis. The von Mises stress, the principal stresses and the safety factor are calculated from the combined stress components and never added. A combination has no error estimate. Up to 10 load cases and 10 combinations are available, and the run takes about as many times as long as one load case. **Delete every load case and combination** solves all loads together again.

> Where a prescribed displacement acts and the factors of a combination do not add up to 1, a Warning states how far its faces move in the combination.

### Suppressed items and worksheets

**Suppressed** on a support or load leaves it out of the solve and the report and keeps its scope and values. The tree shows it struck through.

The **Supports** and **Loads** items of the tree open a worksheet: a table of every item with its type, scope, values and whether it is solved. Select a name to open the item.

![The worksheet of the loads](images/guide/loads-worksheet.jpg)

## 14. Solve

**Solver** in the tree, or **Estimate** on the Solve tab, opens the Solver panel: the checks, the estimate, the lane, the stop limit and the equation solver of the next run.

### Checks before a run

The setup is checked continuously, without using solver time. **Check model** opens Messages on the result.

| Kind | Examples | Effect |
| --- | --- | --- |
| **Error** | A body without a material; a load without faces or without a value; a bearing load that its faces cannot carry; a body free to move; two supports that prescribe different displacements at one point; a mesh beyond a limit that stops a run; a run over the standard lane | The run is refused |
| **Warning** | A value far outside the usual range; a load on faces that a support holds in every direction, or in the direction of the load; a body held on every face; overlapping bodies; a body that intersects itself; a model held only in part in a modal analysis; mesh elements beyond a warning limit above the permitted share | **Run** requires an acknowledgement |
| **Note** | A support on a bonded face, where the support takes precedence; a pressure partly on held faces | None |

In a static or thermal stress analysis the panel states which rigid-body motions the supports leave free, or which supports conflict, and what to add or change.

A load on faces that a fixed support holds goes into the reactions alone: it changes no displacement and no stress. The same is true of a load that acts only in the direction its faces are held in: a pressure on a symmetry face or on a face with a frictionless support, a bearing load on a hole that a cylindrical support holds radially or a prescribed displacement holds across its axis, or a force along a direction that a prescribed displacement holds. Where a force is only partly on held faces, the Warning states the share by area that goes straight into the support.

Warnings for values name the unit that would bring the number into the usual range, for example "If you meant 7.85 g/cm³, change its unit." The ranges are:

| Quantity | Usual range |
| --- | --- |
| Young's modulus | 1,000 to 1,000,000 MPa |
| Density | 10 to 30,000 kg/m³ |
| Thermal expansion | 1e-7 to 1e-4 /K |
| Pressure | Up to the yield strength |
| Gravity | Up to 500 g |
| Film coefficient | Up to 100,000 W/(m²·K) |
| Displacement | Up to one tenth of the model's size |

With Warnings present, **Run** opens a dialog that lists each with **Go to**. Tick "I have read these Warnings and run anyway" and press **Accept and run**, or **Cancel**. The dialog appears again only when a Warning is added or changes. The run's record and the report list the acknowledged Warnings.

![The dialog of Warnings before a run](images/guide/warnings-dialog.jpg)

> **Meshing without proximity capture.** A body whose mesh would have exceeded the element limit is meshed without refinement across thin walls and narrow gaps. **Checks before the run** and Messages name each such body. With one element across a wall in bending the results there can be inaccurate: add a **Face size** of half the wall thickness, which gives about two elements across it, and generate the mesh again. This does not require an acknowledgement.

### The estimate card

The estimate states the size of a mesh or a run before it is made: elements, nodes, degrees of freedom, the solver's peak memory and the time.

- **Before meshing**, in the mesh's panel, elements and nodes are a range, calculated from the bodies' volumes, the areas of their faces and how sharply they curve, the thin walls and narrow slots beside them and the element sizes. The formula is fitted on meshes of ClearFEA's own test parts, about 95 in 100 of which fall within the range, and of public test models of machined parts, of which about 8 in 10 do. Local sizes and regions are included; edge divisions and gap refinements are not. A body counted as swept into hexahedra has a wider range, which holds about 9 in 10 of the test parts' meshes; a thin sheet or profile, and a body that gets tetrahedra after all, may come out larger than it says. A geometry imported before ClearFEA looked for narrow gaps has a wider range too: import the file again for a closer one.
- **After meshing** the estimate uses the mesh's own counts.
- **After a run** the run's panel compares the estimate with the solver time and peak memory used.

A mesh for which even the low end of the range needs more memory than the meshing machine has is not started. The estimate states the elements, the memory and what to change. If only the high end exceeds it, the mesh is started and stops itself when its actual count is too large.

### A mesh too large to run

A mesh can be made that no run on the server can take, and it uses solver time all the same. Above **Generate**, the mesh's panel states when the mesh is likely to be too large to run with the selected equation solver and analysis, how many degrees of freedom are expected and about how many the server takes for a model like it. **Use fineness** followed by a number, or **Use a global size of** with a value, sets the finest mesh that should fit; press **Generate** after it. The mesh can be generated as it is as well, for example to look at it. When only the high end of the range is too large, the estimate states that the mesh should be small enough but may come out too large.

A finished mesh that is too large is stated in the same place and beside **Run**, with the same button. The offer then follows the finished mesh's own counts. Where no coarser size alone fits, small features hold most of the elements: remove them in Prepare, use fewer local sizes, or select another equation solver.

> As a guide to the accuracy of a first mesh, before a refinement study: Ansys documents peak stresses within about 20%, displacements within 1 to 5% and frequencies within 5% for an unconverged quality mesh.

### Equation solver

**Equation solver**, under Advanced, selects the solver of the equation system:

| Solver | Use |
| --- | --- |
| **PaStiX** (default, except in a modal analysis) | The fastest direct solver |
| **SPOOLES** (default in a modal analysis) | A direct solver, and the only one that solves a modal analysis |
| **Iterative Cholesky**, **Iterative scaling** | Iterative solvers for larger meshes in less memory. Both stop at a fixed tolerance and differed by up to about 0.5% on the verification cases, against 0.1% for the direct solvers. |

The default follows the analysis type: changing it to Modal selects SPOOLES, and changing it back selects PaStiX. A solver selected by hand is kept.

A run is accepted or refused by its degrees of freedom, not by its element count: the memory and time the unknowns of its own mesh need with the selected solver and the analysis. A node has 3 degrees of freedom, or 1 in a steady-state thermal analysis, so a thermal model may have several times the elements of a structural one. The **?** mark of **Equation solver** gives the approximate size each solver takes. **Threads** shows the number of threads, which the server sets.

### Lanes

Every run is assigned to a lane by its estimate: **Quick**, by default up to 1 minute of estimated solving, or **Standard**, up to 5 minutes. **Starts** states when the run would start if it were queued now. The **?** mark of **Lane** gives the times and, for a model like the one open, the approximate number of degrees of freedom and elements that fit each lane.

A run estimated above the standard lane, in time or in memory, is refused before it is queued, with the limit, the amount by which it is exceeded and what to change: a coarser mesh, fewer modes or load cases, or another equation solver.

### Stop limit

A run still solving after three times its estimated time is stopped, and the time it used counts. The multiple can be set from 0.25 to 20. No run is stopped sooner than 1 minute after it starts solving, however short its estimate. A run is never given longer than its lane's stop time, by default 2 minutes for Quick and 7 minutes 30 seconds for Standard. A run stopped by its lane counts no solver time, since its estimate was too low.

![The Solver panel: checks, estimate, lane and stop limit](images/guide/solver-panel.jpg)

### Run and progress

**Run** saves the setup and solves it with the mesh marked for runs. The run opens under **Runs** with its stage, the elapsed time against the estimate and the solver log as it is written.

- While it waits, the panel shows its **Lane**, **Place in the queue** and **Expected start**.
- A run of several steps (load cases, or the thermal and static steps of a thermal stress run) shows the steps finished.
- **Cancel** stops the run. The time it used counts.
- The browser can be closed. The run continues, and its results are available afterwards.
- When it has finished, a line over the viewer offers **Go to Results**.

**Notifications.** While any page of ClearFEA is open, the end of a run started in that browser is announced at the bottom right of the page and at the **bell** in the title bar, which lists the runs of the last 7 days. **Allow browser notifications** also announces it while another tab or window is in front. The list is stored in the browser and cleared by signing out.

### Runs of a simulation

Every **Run** makes a new run from the setup and mesh at that moment. Earlier runs keep their results. **Runs** lists each with its state, its largest values and what changed since the run before it: every support, load, load case, combination, material, mesh setting and solution setting that differs, by name. **Same setup as Run 1** means that nothing solved or reported differs between the two setups.

![The runs of a simulation](images/guide/runs.jpg)

To delete a run, right-click it in the tree. Its results, solver files, report and share link are deleted and cannot be brought back. The other runs keep their numbers, and the solver time the run used stays counted. A run that is still solving is cancelled first.

The panel of a finished run shows the largest von Mises stress and displacement, the smallest safety factor and the error estimate at the peak, each with its position; then the largest Tresca stress and equivalent strain, the reactions and the load balance. Everything else is in groups that unfold. Times are given in your own time zone.

### Run record and solver files

A run is never changed after it is made. **Run record** holds what produced it: start and finish, the mesh, the equation solver, the versions of ClearFEA, CalculiX and Gmsh, the slot, the estimate, the stop limit, the solve time and the unit system of the solver input, which is always SI.

| Command | File |
| --- | --- |
| **Solver input** (View deck.inp) | The CalculiX input that was solved, to view or download. It can be run with any CalculiX 2.21. |
| **Solver log** (View solver.log) | The log of CalculiX |
| **Raw output** | The `.frd` and `.dat` files, kept for 14 days, or permanently with **Pin to keep** |

![The run record with the link to the solver input](images/guide/13-run-record.jpg)

## 15. Results

The Results workspace shows the open run. By default it draws the von Mises stress on the deformed shape with a legend of nine bands. The panel at the right lists the largest values and their positions.

### Quantities

**Quantity** and **Component** select the result drawn.

| Analysis | Quantities |
| --- | --- |
| Static | Displacement and its components; von Mises, Tresca and maximum shear stress; principal stresses; stress and strain components; equivalent strain; safety factor; error estimate |
| Static with temperatures | The same, and the mechanical and thermal strain and the temperature |
| Steady-state thermal | Temperature, heat flux and its components |
| Modal | Mode shapes |

**Components in a coordinate system.** Where the setup that the run solved has a coordinate system and a component of displacement, stress, strain or heat flux is drawn, **Components** shows it **along** the system's axes, or **cylindrical about** its z axis as radial, hoop and axial values, such as the hoop stress of a pipe. A coordinate system added after the run appears in the results of the next run. Equivalent and principal stresses, the safety factor and magnitudes do not depend on the system. The CSV export stays in global axes.

![The hoop stress in cylindrical components](images/guide/cylindrical-components.jpg)

### Legend

The Display group sets the **Colours**, the number of **Bands** (3 to 16) and the **Range**. A fixed range draws two runs on the same scale; values beyond it take the end colours. **Log scale** places the colours by the logarithm of the value, and **Smooth** draws a continuous transition in place of bands. **Units shown** changes the units of each kind of quantity without a new run.

### Deformed shape and animation

**Deformed shape** draws the model undeformed, at true scale or exaggerated; the scale is stated in the legend. **Play** in the Results tab's Display group animates the model between the undeformed and the deformed shape, or through the cycle of a mode shape, with a speed and a scale.

### Probe, min and max and statistics

- **Probe** reads the value at the node nearest to a click. Each probe is numbered, marked on the model and listed with its value and position. Press **Probe** again, or Esc, to stop. **Clear probes** removes them all; a second click on a probed node, with the tool on, removes that probe.
- **Min and max** marks the smallest and the largest value on the model. The label reads **Surface min** or **Surface max** where the whole part holds a smaller or larger value inside it, which the run's panel gives, and **Drawn min** or **Drawn max** with a cut plane or a hidden body. The legend's **?** mark then gives the range of the whole part.
- **Statistics** gives the smallest and largest value with their positions and the mean, over what is drawn or over one face or body, with the integral over it.

![Probes at the hole, with the largest value marked](images/guide/probe.jpg)

### Reactions

**Reactions** opens the run's panel at the table of support reactions and applied loads, with force components and, behind the **?** mark of a row, the moment. The **load balance** is the difference between the reactions and the applied loads as a percentage of the load. For the tutorial the reaction is 30 kN and the out-of-balance force about 1e-6%. A large value indicates an error in the model. A component smaller than one millionth of the size of the loads is round-off and is shown as 0.

![Reactions, applied loads and the load balance](images/guide/14-reactions.jpg)

### Safety factor

**Safety factor** draws the ratio of a limit to a stress at each node, up to a value of 15. A higher factor is shown as **15 or more**, on the model and in the report. The panel selects the theory (von Mises, Tresca, maximum principal stress or Mohr-Coulomb), the limit (yield strength, ultimate tensile strength or a value entered) and the form shown (safety factor, safety margin or stress ratio). Maximum principal stress and Mohr-Coulomb are theories for brittle materials and can be unsafe for ductile ones. For the tutorial the smallest safety factor against yield is 1.35, at the hole.

![The safety factor against yield](images/guide/15-safety-factor.jpg)

### Cut plane, iso-surface and threshold

The three tools are in the Results tab's **View** group and at the right edge of the viewer.

- **Cut plane** cuts the model and draws the values on the section.
- **Iso-surface** draws the surface inside the model on which the quantity has one value.
- **Threshold** keeps the elements whose value lies in a range and draws them solid inside the see-through model.

![A cut plane through the hole](images/guide/16-cut-plane.jpg)

![Threshold: the elements above a stress, inside the see-through model](images/guide/threshold.jpg)

### Path plot

**Path plot** (Advanced mode) draws the quantity along a path through the model.

1. Place the points by clicking the model or the section of the cut plane (**Pick**), by typing coordinates, or with **Through the probes**. Two points make a line, more a polyline.
2. Set **Points along the path**, 101 by default and up to 10,000.
3. Read the graph, the value at each point and the extremes; **Save CSV** saves distance, position and value.

The path lies on the undeformed model. Between nodes the value follows the element's own interpolation. Parts outside the model have no value. The path is kept for other runs of the same geometry.

![The stress along a path from the hole to the edge of the plate](images/guide/path-plot.jpg)

### Stress linearisation

**Linearize** (Advanced mode) separates the stress through a wall into membrane, bending and peak stress along a stress classification line.

1. **New line**, then click the wall's inner surface. The line runs from there along the surface's normal to the opposite surface, and its result is shown. For a line between two chosen points, use **Pick the start** and **Pick the end** instead, or type both ends under **Line**.
2. Read the result, at the top of the card: the membrane stress and the membrane plus bending, peak and total stresses at both ends, in the equivalent stress the method uses, with the graph through the wall. **Stress shown** selects another component, **Show components** lists all eight columns, and **Save CSV** saves them with the stress at each point.
3. Under **Categories and limits**, tag the stresses Pm or PL, Pb or Q, and F, and enter the allowable stress S and the yield strength Sy (ASME) or f (EN). Where the wall's material has a yield strength, a button enters it as Sy; enter another value where the wall's temperature calls for one. The ? mark explains the categories and the limits.
4. Under **Line**, select the method: **ASME VIII-2 Annex 5-A** (bending of the hoop and meridional stresses, ratios on von Mises) or **EN 13445-3 Annex C** (bending of every component, ratios on Tresca). Select the frame, **Automatic** or a cylindrical coordinate system whose axis defines the hoop direction, and the **Points along the line** (an odd number, 47 by default). **Swap ends** exchanges start and end.

![A stress classification line through the shell at a nozzle](images/guide/linearisation.jpg)

The example [Nozzle on a cylindrical shell](#17-examples) has five lines to start from: through the shell and through the nozzle's wall, each in the circumferential and in the longitudinal plane of the nozzle and 5 mm clear of the junction, tagged PL, Q and F, and one through the shell away from the nozzle, tagged Pm and Q. The two lines in the nozzle take their hoop direction from a coordinate system on the nozzle's axis. A line stands clear of a sharp re-entrant corner because the stress at the corner itself rises with every refinement of the mesh. The example's own report prints the tables of all five.

Each ratio is shown as a number, without a statement about it. Warnings appear for a line that is not normal to the surfaces, ends off a surface, crosses a body boundary or meets large shear. The start should lie on the inner surface, since the tables name the start and the end.

On a run with load cases, the card reads the load case or combination shown in the viewer. A line that ends on a bonded face is read in the wall it runs through, not in the body beyond the bond.

Lines are stored with the setup and apply to every run of it. The report prints each line's tables and a figure of the lines on the model; on a run with load cases it lists every load case and combination, with the full table of the one that has the largest membrane plus bending stress. Lines are available for static and thermal stress runs.

### XY plot

**XY plot** (Advanced mode) draws values against the load cases and combinations of a run, or against the mode numbers of a modal run. For a run of a single result the command is greyed. **Add a curve** takes a probe, a support's reaction (a component or magnitude of the force or moment) or a statistic over a face (largest, smallest, mean or integral), and **Add curve** draws it. Up to 8 curves of one kind of quantity share the value axis. The table below the graph lists each value, and **Save CSV** saves it. The plot is not stored with the run.

![An XY plot of a reaction against the load cases](images/guide/xy-plot.jpg)

### Nodal averages and the error estimate

CalculiX calculates stresses and strains at the integration points inside each element, extrapolates them to the nodes and averages them where elements meet. The legend states "Nodal average", and the **?** mark at its foot gives the largest von Mises stress at the integration points beside the largest at the nodes.

At the peak ClearFEA also compares the averaged value with each element's own extrapolated value:

| Difference between nodal and integration-point maximum | Elements at the peak | Meaning |
| --- | --- | --- |
| More than 10% | Differ by more than 5% | **Warning**: the mesh is too coarse at the peak, the stress is singular, or two materials meet there |
| More than 10% | Agree within 5% | Stated without a warning: the stress varies evenly through the elements, as in bending of a swept wall. The nodal value is the better of the two. |

Refine the mesh at the peak and run again. A converged peak stays the same; a peak that continues to rise is a singularity, at a sharp corner or at a load or support on an edge or point. Agreement of the elements does not by itself show convergence. Where a single hexahedron spans the wall and the stress changes across it, no neighbour can disagree with it, so the 10% line alone raises the Warning.

**Error estimate** draws CalculiX's estimate of the stress error at each node in percent. Read it where the stress is high: the run's panel gives it at the largest von Mises stress, and it falls there as the mesh is refined. It is also high where the stress is small or changes sign, such as near a neutral axis. Four-node tetrahedra always show 0.

### Result export

The commands are in the Results tab's **Export** and **View** groups.

| Command | Output |
| --- | --- |
| **Nodes CSV**, **Reactions CSV** | The results at every node, or the reactions and applied loads, in the units shown |
| **VTK** | The mesh and results for ParaView, in SI units |
| **Screenshot**, **Record video**, **Save GIF** | A PNG of the viewer with its legend, or a short video or GIF of the animated shape, made in the browser |
| **Saved views** | The camera and the display settings under a name, for the report |

### Share link

**Share** at the foot of the run's panel makes a read-only link to the run: the model, the results and the run record can be opened without signing in, and nothing else of the account. The link is shown once. **Revoke the link** ends it, and a new link replaces the old one. The page reads on a phone and a tablet as well: the model is first, with its tools and legend, then the results and the run record.

![A read-only link to a run](images/guide/17-share.jpg)

## 16. Report

**Report** in the tree, on the Results workspace's Report tab, holds the options of the report. The report is made as a Word file and a PDF printed from it, from the run named under **Run** at the top of the panel: the latest, unless another run was opened from the tree. Where the setup has changed since that run, a note says so: the report shows the run, and a new run brings the changes into it.

### Report sections

**Preset** selects the extent of the report:

- **Summary** (default), a few pages: the title block, the key results, the model in brief with a picture of each support and load, the reactions and the balance check, the result plots, the smallest and largest values, the linearisation tables where the setup has classification lines, and the run's Warnings with those acknowledged.
- **Full record**: the key results, followed by every section below in full.

**Sections** lists the sections in the order printed. Tick a section to include it, and move it with the arrows. Once a section is changed by hand the preset reads **Your own sections**.

![The Report panel with its sections](images/guide/report-sections.jpg)

| Section | Content |
| --- | --- |
| Project, revisions and sign-off | The title block, the revision table and lines for signatures |
| Scope, assumptions, codes and standards | The entered text, after the assumptions that follow from the setup |
| Geometry, units and materials | The bodies, the units of the report beside those of the solver input, and each property with its source |
| Mesh | Statistics, and the elements beyond a quality limit |
| Connections | Each bond with the following face, area, gap and nodes tied |
| Loads and supports | Each with its values and a figure |
| Analysis settings | Read from the solver input: steps, increments, equation solver and output requests |
| Solver settings, versions and warnings | The run record, the run's Warnings and those acknowledged |
| Results | Reactions and balance check, extremes, result plots, linearisation tables |
| Conclusion | The entered text |
| Appendix | The solver input's keywords in order, and each file of the run with its size and SHA-256 |
| Software and verification | The software used and its verification |

The footer of every page carries the run's ID and the first 16 characters of its content hash, the SHA-256 over the hashes of the solver input, the mesh and the solver log. A printed copy can thereby be matched to the stored run. The report states results only and compares them with no code or standard.

### Title block

Title, document number, revision, and the names under prepared, checked and approved. The title is the project's name and the simulation's until another is entered. **Revisions** holds up to 30 rows of the revision table; without any, the report prints one from the title block. **Company** holds a name and a logo (PNG or JPEG, up to 1 MB) used in every report of the account. The report has a unit system of its own.

**Report text** holds the scope and objective (**Insert the prompts** adds an outline), further assumptions, the codes and standards referenced, and the conclusion. Empty texts are left out of the report.

### Figures

Without a selection the report draws the main results of the run: von Mises stress, displacement and safety factor; temperature and heat flux; or the first three mode shapes after the rigid-body modes. Select [named views](#named-views) under **Result plots** to print them instead, in the order selected.

### Word and PDF

**Open the report** at the foot of a run's panel, or **Report** in the model tree, opens the Report panel. **Make the report**, or **Generate** on the Report tab, draws the figures and makes both files. While a change in the panel is not saved, use **Save and make the report** at its top. The top of the panel shows the step it is at, and then the two download links.

![The finished report with its download links](images/guide/report-download.jpg)

## 17. Examples

The examples are complete models with their stored results. Each opens read-only, with or without an account. **Copy to my projects** in the title bar, after signing in, makes an independent copy with the stored run, which can be changed and run.

![An example open read-only: the nozzle on a cylindrical shell](images/guide/example-open.jpg)

| To see | Open |
| --- | --- |
| Linear static analysis, stress concentration | Plate with a hole; Bracket with bolt holes |
| Internal pressure, remote load and stress linearisation | Nozzle on a cylindrical shell |
| Bearing load | Lifting lug on a pad |
| Hydrostatic pressure, gravity and symmetry | Saddle-supported vessel with contents |
| Torsion and swept hexahedra | Stepped shaft in torsion |
| Bonded assembly | Two-body bonded assembly; Bimetal strip |
| Steady-state thermal, convection | Heat sink with convection |
| Thermal stress | Flanged pipe with a temperature gradient; Bimetal strip |
| Rotational velocity | Rotating disc |
| Modal analysis | Cantilever frequencies |

## 18. Verification

ClearFEA is verified on models with a known solution: closed-form solutions, NAFEMS benchmarks and two larger acceptance cases. Together they cover every analysis type, load, support and element type. Each case runs through the same import, mesh, solver and result evaluation as any other model.

### Verification tab

The **Verification** tab of the start page shows a card for each verification case: the result of its stored run, the model and the reference it is compared with, the analysis type, the number of checks and the solve time. A card opens the case's page in a new browser tab.

![The Verification tab: a card for each case, with its result, reference and number of checks](images/guide/verification-tab.jpg)

### Case page

The page gives each check's reference value, ClearFEA's result and the difference between them, with the mesh, date and software versions of the stored run. It states what the case checks and the source of its reference values, and tabulates the results over successively finer meshes. **Open in the workbench** opens the model read-only.

![The page of a verification case](images/guide/case-page.jpg)

### Run a case

After signing in, **Copy to my projects** on a case's page makes a project from it with its stored run. The panel of each of its runs has a group **Compared with the case**: each check's reference value, the run's value and its position, and the difference in percent, evaluated as in the verification suite. **Run it yourself** goes to the Solver panel. The comparison continues after the setup is changed; a check that the changed setup no longer has states so in its row.

![A copied case with its run compared with the reference values](images/guide/compared-with-reference.jpg)

[Verification results](VERIFICATION_RESULTS.md) describes how the results are produced, and [Verification plan](VERIFICATION.md) lists the loads, supports and analyses that each case covers.

## 19. Units

Every value has a unit list of its own and keeps the unit it was entered in, so a pressure in MPa and a force in lbf can be used side by side. All calculations and stored values are in SI units.

- **Unit system**, in the status bar or under **Units** on the Tools tab, sets the units offered first and used for results: metric (mm), SI (m) or US (in).
- **Typed units** are converted into the unit of the field: `25 mm`, `3 ksi`, `68 °F`. The line below the field shows the converted value. Enter saves it.
- **Decimals** are written with a point: `1.250` is 1.25, and the field shows it so. A decimal comma is accepted where it can mean nothing else: `12,5` is read as 12.5, and the line below the field shows it. `1,250` is not read, because it can be 1250 or 1.25; type the one that is meant. Leave out marks between thousands: type `1250000`, not `1,250,000`.
- **Keyboard spellings** are accepted: `mm2` for mm², `kg/m3` for kg/m³, `N.m` or `lbf-in` for N·m and lbf·in, `degC` or `C` for °C, `ue` for µε. Capitals are significant: `mPa` is not `MPa`.
- A unit of another quantity, such as `mm` in a pressure, is refused with the units that the field accepts.
- A value that is refused is not saved. If the panel is left with one, a notice gives the text and the value that the field keeps; it closes when the value is put right.
- **Units shown**, on results, changes the display without a new run. The report has a unit system of its own.

## 20. Keyboard shortcuts

**Keyboard map**, in the Help menu and on the Tools tab, lists every key of the workbench. Except for those of the settings panel, keys are inactive while a field has the focus or a dialog is open.

![The keyboard map](images/guide/19-keyboard-map.jpg)

| Keys | Function |
| --- | --- |
| Ctrl+K | Command search |
| Ctrl+1 to Ctrl+4 | Prepare, Model, Solve and Results workspaces |
| Ctrl+F1, F11, Esc | Fold the ribbon; full-screen viewer; leave full screen or clear the selection |
| F2, F3 | Rename the open item; find in the tree |
| Enter, Esc | Save the panel; discard its changes |
| Tab, Alt+Down, F1 | In a field: the next value; the value's unit list; what the ? mark says |
| G, X | Generate the mesh; section view |
| Ctrl+B, Ctrl+F, Ctrl+E, Ctrl+P (or 1 to 4) | Body, Face, Edge and Vertex filters |
| Ctrl+A, B, I | Select all visible; box selection; selection information |
| N | Save the selection as a saved selection |
| A, F7 | Fit the model |
| Number pad 0 to 9 | Isometric, front, back, left, right, top and bottom views |
| H, F9, Ctrl+F9, Shift+F9 | Hide the selection; hide its bodies; isolate them; show every body |
| F8, Shift+F8 | Hide the selected faces; show every face |
| F6 | Next render mode |

## 21. Usage, storage and account

### Solver time

Meshing and solving count solver time in whole seconds while the job occupies its slot on the solver. Imports and the reuse of a mesh count nothing. A failed run states the cause and whether its time counts: a job that fails through a fault in ClearFEA is not counted, and an administrator can reclassify a failure, which returns its time.

The **Usage** page, in the user menu or from the title bar, lists each mesh and run with its lane and its seconds, or the reason nothing was counted. **Download CSV** saves the list. ClearFEA itself refuses no work for the time used. A server with a rule of its own shows the remaining time in the title bar.

![The Usage page](images/guide/18-usage.jpg)

### Storage

Geometry, setups, solver input, logs, results for the viewer and reports are kept. A run's raw solver output is removed after 14 days unless it is pinned; the start page and the Usage page announce it a few days before, and **Pin** keeps it.

Each account can store 2 GiB by default; a server can set another limit. Content of the trash, and copies of examples and verification cases, do not count, but a run made on a copy does. At the limit, new STEP uploads, report figures, runs and restores from the trash are refused until projects are moved to the trash or runs are deleted.

### Queue limits

A server limits the number of waiting jobs per account and the runs started per day, by default two waiting jobs in each lane and 30 runs a day. A job beyond a limit is refused with the reason. The daily count starts again at midnight UTC.

### Profile and data

**Profile**, in the user menu, holds the name and picture, the default interface mode, the unit system of new projects, the names used in new title blocks and the company name and logo. It lists the browsers signed in, with **Sign out the other browsers**.

**Your data** exports the account:

- **Download everything (ZIP)**: every record (`records.json`) and every file it names, in a folder for each project: STEP files, preparations and their recipes, meshes, setups, solver input and logs, results and reports, with a README.
- **Download the records only (JSON)**: the records alone.

### Account deletion

**Delete your account…**, at the foot of the Profile page, asks for the sign-in address and schedules the deletion for 30 days later. Until then the account can be read and its data downloaded, but not changed; share links do not open, and a line below the title bar states the date. **Cancel the deletion** restores the account.

After 30 days the projects, files, materials, report settings and profile are removed permanently. A record of the solver time used remains, without a name. If the server keeps records of its own about the account, it is notified of the request, its cancellation and the deletion. The server's nightly database copies hold the records until each copy is removed, after 30 days unless its administrator has set another number.

An administrator can schedule the deletion for a person who can no longer sign in. The Profile page then states that an administrator asked for it, and it can be cancelled there.

## 22. Troubleshooting

| Observation | Action |
| --- | --- |
| The part is 1000 times too large or too small | Select the right unit before **Confirm unit**. Once a simulation uses the geometry, apply **Scale** or import the file again. |
| An item in the tree has an orange ring | Open it: the panel lists the missing input. |
| **Run** is greyed | The Solver panel and **Messages** list the reasons, for example a body without a material, a model that is not held or a mesh older than the setup. Each names the item to correct. |
| **Run**, **Generate** or a preparation step is refused | The reason is below the button. Where the server gives a time, the line states when to try again. The button stays active, and pressing it asks the server again. |
| A panel states "Not saved" | A value is marked as an error. Correct it and press Enter, or press Esc to restore the saved values. |
| A key has no effect | A field has the focus or a dialog is open. Click the viewer and press the key again. |
| "The model has … degrees of freedom" and the solver takes fewer, or a run is estimated above the standard lane | Use a coarser mesh (the button beside the message sets one that should fit), fewer modes or load cases, first-order elements for a steady-state thermal run, or another equation solver. |
| "This mesh is likely to be too large to run on this server" | Press the button beside it, which sets the finest mesh that should fit, then **Generate** ([A mesh too large to run](#a-mesh-too-large-to-run)). |
| "Meshing stopped because of a fault in ClearFEA … The same settings are likely to stop it at the same place again" | Choose another fineness, or another method or volume algorithm, and generate the mesh. If that fails too, report it. |
| "Linear (first-order) elements are too stiff for a structural analysis" | Set the element order to **Second order** in the mesh settings and generate the mesh again. |
| The run failed | The run states the cause. Open **View solver.log** for the messages of CalculiX. A singular matrix indicates a model that is not held. |
| The run was stopped at its stop limit | Raise the stop limit, or use a coarser mesh. |
| An import, preparation, mesh or report "reached this site's time limit" | Each site sets a time for these jobs, and a longer one is stopped and not repeated. Upload a smaller file or one part of the assembly, apply fewer preparation steps at a time, or mesh with a larger size. The time of a stopped mesh counts. |
| A face is difficult to select | Rotate the model until the face is visible, use **Select other** on a right-click, or hide what is in front with **H**. |
| "This page stopped because of a fault in ClearFEA" | Press **Reload the page**. Saved values are kept, and meshes and runs continue on the server. If the page stops again, choose **Go to your projects** and report the text under **Details**. |
| "A file this page needs did not load" | A new version of ClearFEA was installed while the page was open, or the connection dropped. Press **Reload the page**. |
| "The browser reset its graphics and has not started them again" | The browser has taken back the graphics memory of the page, for example after the computer slept. The model normally returns by itself. If the message stays, reload the page. |
| An example states "Sign in to copy and run this model" | Examples are read-only. Sign in, then choose **Copy to my projects**. |
| The status bar states that a job is in the queue | Other jobs run first. The job starts by itself, also after the page is closed. |
| "The solver is offline, so no new imports, meshes, runs or reports can start" | The solver has stopped responding, and the server's administrator restarts it. Queued work starts when it returns. |
| "This setup was changed in another tab or window after you opened it here" | The simulation is open twice. Press **Reload the setup** in the settings panel and make the last change again. |
| "Google sign-in could not start: the site answered HTTP 403", with the name of a company filter | The company's web filter blocks the site. The server's domain has to be allowed there. |

To report a fault in ClearFEA, use **Feedback** in the Help menu, or contact the operator of the server with the steps taken, the expected result, a screenshot and, for a run, its [share link](#share-link). Do not send geometry that may not be shared.
