# Families of generated parts

SPEC 19.5's engine corpus tier, widened by ADR-239: families of parts generated from a few recipes, each taking one shape along one difficulty well past what a user should bring, with a right answer known for every part. The corpus beside it (`verification/corpus/`) holds each difficulty at one or two values; a family finds where the workbench stops.

This folder holds the recipes, the generator and the baseline of the standard set (`baseline.json`, with the same as tables in `baseline.md`; M20.20, ADR-263): what every part did in the phase-end run it was written from, one part to a line, which the phase-end job holds every run to. No part the generator writes is committed. The run that puts the parts through ClearFEA's import, prepare and mesh jobs and judges them is `verification/harness/families.py`; `docs/VERIFICATION.md`, "Generated part families", says how a row is judged and lists the known limits the families measured.

```
make families                                   the quick set (128 parts): written twice and compared, then run and judged
FAMILIES_SET=standard make families             the standard set (FAMILIES_OUT=dir, FAMILIES_JOBS=n)

cd verification
uv run --project ../worker --locked python -m families --set full --out DIR     write the parts and truth.json only
uv run --project ../worker --locked python -m families --set full --check       write twice, compare byte for byte
uv run --project ../worker --locked python -m harness.families --set full sharp curved-torus    some families or sweeps
```

## The families of one body (M20.18a)

| Family | Sweeps | Steps |
| --- | --- | --- |
| `wall`: wall thickness | a plate, a shelled box (open, with a floor), a tube, and a rib on a block, each 100 mm | the wall from a tenth of the part to a ten-thousandth, 13 steps in equal ratios |
| `small`: small features against the part's size | a through hole, a fillet on one edge, a chamfer on one edge, a step and a round pin, each on a block of 10 mm and on one of 1 m; a 100 mm block with every edge filleted | the feature from a tenth of the block's diagonal to a millionth, 13 steps |
| `sharp`: sharp angles and tips | a solid cone closing in a point (its half angle from 80° to 2°); a cone cut off flat, the flat shrinking to a millionth of the base; a bar under a ridge of 170° to 1°; a blind hole ending in a drill's point of 170° to 20°; a countersink of 170° to 20° | 13 steps each |
| `curved`: curved faces and poles | a sphere, whole and cut by a plane from nearly whole to a thin dish; tori from a ring (ring radius 50 times the tube's) through the horn torus to a spindle (0.5); a vase turned from a spline that ends on the axis in a pole, its waists drawn in; a bar lofted between a square and the same square turned by 0° to 179° | 13 steps each |
| `units`: size and units | one block with a hole at 1 mm to 50 m; that part at 100 mm written in each unit the import reads (m, cm, mm, in, ft); in ten other ways exporters write a unit line (spaces, no spaces, one line per part, lower case, a plural, the inch and the foot by the metre, the millimetre as a unit by conversion, and a prefix the units table has no unit for, which must be refused); and with a unit confirmed at import that is not the file's | 13, 5, 10 and 6 |

346 parts.

## The later families (M20.18b)

| Family | Sweeps | Steps |
| --- | --- | --- |
| `together`: bodies together (`together.py`) | two blocks touching on a whole face of both, on a part of a face, along an edge and at a corner; the upper block lifted off by a gap, and sunk in by an overlap, square and turned by 0.02°; a pin in a hole, its clearance swept; stacks of 2, 3, 5, 10, 20 and 50 blocks | the gap, the overlap and the clearance from 1 mm to half a micron, 13 steps each (the tolerance of contact detection, 0.1 mm on these parts, lies between two steps) |
| `sweeps` (`swept.py`) | extrusions of a rectangle, a profile with two holes, an L, a star and a profile with rounded corners; bodies that nearly sweep (two walls drafted by 0.01°, 0.1° and 1°, a boss on a side wall, a blind hole, a thin flange beside a thicker block); the five profiles and four near-sweeps written in metres | the length from 1 to 200 times the thickness, 13 steps each; lists of 6 and 9 |
| `steps`: preparation steps (`prepared.py`) | a split by a plane through a hole (both sides kept, one side kept), tangent to a hole, tangent to a fillet, touching a fillet and past the part; a split a set distance from a face; an imprint of two blocks touching on a part of a face, on a whole face, along an edge, and lying 0.05 mm apart with a tolerance of 0.1 mm and of 0.01 mm; a suppressed block, a suppressed block from the middle of a stack, a pin suppressed from its hole, and every body suppressed | lists of 6, 5 and 4; the distance from the face from 10 mm to a micron, 13 steps |
| `repair` (`repaired.py`) | a block with a pad that leaves a strip face along one edge; a block under a roof of two faces nearly in one plane | the strip from a hundredth of the part to a hundred-thousandth, and the roof's lean from 5° to 0.001°, 13 steps each |
| `damaged`: damaged files (`damaged.py`) | a plate, a block with a hole and two blocks, each with one face left out of its shell, one face listed twice, one face turned over, the file cut short, the two lines that end the file missing, and a surface, an edge and a vertex missing while still named | 8 kinds on 3 parts |

233 parts, 579 in all. The three sets (ADR-239 item 3), each holding the one before:

- **quick**, 128 parts (68 of one body, 60 of the later families): both ends and the middle of every sweep. The five small features are each taken on one of the two block sizes, so that the set holds every feature and both sizes; the lists take a few of their kinds, chosen so that every family has in it a part that must mesh and one that must be refused.
- **standard**, 351 parts (196 and 155): every second step of a sweep of 13, every kind of a list.
- **full**, 579 parts (346 and 233): every step. By hand only.

## Truth

Every part carries its truth in `truth.json`, in metres, as the import must report it (at the unit the file declares, or the unit confirmed at import): the counts of bodies, faces and edges, the volume and the centre. An edge of no length, at a pole or an apex, is an edge and is counted.

The volume and the centre are closed-form, from the corpus's `massprops.py` (prisms of rectangles, polygons, discs and fillet spandrels, cylinders, cone frusta, spheres, tori) and from four forms written in `recipes.py`: the spherical cap, the box with every edge rounded (Steiner's formula), the spindle torus (Pappus, on the part of the tube's disc beyond the axis) and the twisted loft (the section at each height is a square whose area is a quadratic of the height, so Simpson's rule is exact). One sweep has no closed form, the vase turned from a spline: its volume and centre are OpenCASCADE's at generation, and its truth says so (`"source": "OpenCASCADE at generation"`).

The generator holds the recipe's truth to OpenCASCADE twice: to its measure of the part as built, before the file is written, and to its measure of the written file read back (in millimetres, OpenCASCADE's own unit: read in metres, a feature under its fixed tolerance of 1e-7 is lost). Each time the counts must be exact, the volume within 1e-7 and the centre within 1e-7 of the part's size. A difference stops the generator and is never taken into the truth: a part whose own writer cannot read it back is a fault of its recipe, not a test of the workbench. (That is why the spindle tori are turned in two half turns and joined: a profile turned once through a whole turn across the axis is written as a solid that reads back with another volume.)

### The truth of the later families

A part of several bodies counts each body's own faces and edges, as the import does, and carries each body (`solids`: volume, centre and, in the family of sweeps, its sweep class) besides the whole. On top of that, each later family has a truth of its own kind, held to OpenCASCADE at generation wherever OpenCASCADE can say:

- **bodies together** (`together`): the candidate bonds contact detection must find, each with its area and its gap or overlap; what the reading must do about the touching bodies (`imprint`: `none`, `imprinted`, or left with its reason, `left: gap` or `left: overlap`), and, where it imprints, the counts of faces and edges after it (checked against OpenCASCADE's own cut of the bodies; `file` keeps the counts the file itself has); and the pairs of bodies the geometry check must report as crossing. Bodies further apart than the tolerance of contact detection (0.1 mm, or 0.5 % of the part) are no pair. The blocks at an angle are turned by 0.02° only: contact detection works on whole display triangles, and at a steeper angle only a strip of the face lies within the tolerance;
- **sweeps**: each body's sweep class (SPEC 4.10: `one_to_one`, `stacked` or `none`), and the line across its thinnest wall (`run.probe`) along which a swept body must have at least the two elements asked;
- **preparation steps** (`after`): the bodies, faces and edges after the steps and each body's volume, which the generator makes again with OpenCASCADE's own cuts and compares; a step that must be refused has no such truth;
- **repair**: the part's own truth only; the rule is SPEC 4.11's, in the judge;
- **damaged files**: no truth where the import must refuse the file; the whole part's where the file still says without doubt which solid it means (a face twice, a face turned over); and, where a file of two bodies still holds one of them whole beside an open shell and names nothing it does not hold (a face left out), that body (`remains`, held to OpenCASCADE's reading of the damaged file) and the row of the geometry check that must block the model (`blocked`: `open_sheet`).

The damage is done to the text of the file after the generator has held the whole part to its truth, by rule (the first shell of the file, its last face, the first entity of a kind), so a damaged file is the same file every time too.

## The same files every time

A family has no randomness: its seed is its list of steps in `recipes.py`. The parts are built with Gmsh's OpenCASCADE kernel on one thread and written with a fixed time stamp and the part's id as the product's name, so the same recipes write the same files, byte for byte, in any order (`--check` writes the set twice, the second time in reverse, and compares; `make families` does it first). Another version of Gmsh or OpenCASCADE may write other bytes; the truth does not depend on them.

A file of several bodies is written as an assembly: the generator names the whole by the part's id and each body `<id>-1`, `<id>-2` and so on, gives every body the part's length unit, and numbers the places of the bodies from 1 (the writer numbers them on through its session).

A file "in inches" is built with its numbers in inches and its length unit entity is written as an inch, as the corpus does. Factors come from the units table (`packages/spec/units.json`).

## Expected outcome

Each part says what it should do (`expect` in `truth.json`), not what it does today:

- **meshed**: it imports and meshes with a verdict no worse than WARN. Every part is expected to, unless a line below says otherwise;
- **refused**: the import, the prepare job or the mesh refuses it with a named cause: the unit line with a prefix the units table has no unit for (`unit_unreadable`); a preparation step that cannot be done, each refused by the prepare job as `step_failed` (a split by a plane that misses the body or only touches a fillet, an imprint of bodies that lie apart within its tolerance, every body suppressed); a damaged file that no longer holds a closed solid (`open_sheet`), or that cannot be read or names an entity it no longer holds (`step_unreadable`; M20.33, ADR-262);
- **known limit**: the part is beyond what the workbench promises, and what it does there is right as it stands. The expectation says what that is and names its row of `docs/VERIFICATION.md`, "Known limits of import and meshing"; the part meets it by doing that, or by meshing well ("better than its limit"). Two are recorded: *Sharp tips* (a solid cone under 40° of half angle and a hole's point under 60° may be refused as `sharp_tip`) and *Very small parts* (the block of 0.1 mm is refused as `mesher_failed`).

The thresholds are constants of `recipes.py` (`SHARP_CONE`, `SHARP_POINT`), set from M20.18a's runs (ADR-258). A plate thinner than a 300th of its length was expected refused as `mesh_too_large` (`THIN_PLATE`) until M20.47 (ADR-284): it meshes, coarse and warned, without the gap proximity capture could not fit (ADR-248), as the shelled box and the tube do.

In three of the later families no part should be refused by a job, and the refusal each holds is of its own kind (ADR-260):

- **bodies together**: the import must leave the bodies as they are, with the reason, where they lie apart or cross (`left: gap`, `left: overlap`), and imprint only bodies that touch. Bodies that cross are expected to mesh, each on its own, as they do today; SPEC 4.5's "left out, never meshed through" is not built yet (M20.9d), and the task that builds it changes this expectation;
- **sweeps**: under the Automatic method a body whose class is not one-to-one must keep tetrahedra and say why (SPEC 4.5), and a one-to-one body must be swept, with the elements asked through its wall;
- **repair**: a mesh with no element outside a limit must be left as it is (`nothing_to_repair`, and the same mesh as with repair Off, byte for byte), and a repaired mesh must never be worse (SPEC 4.11).

A part that does not do what it should is triaged by ADR-239 item 5, in a pull request: a fault (a fix task), an outcome to make honest (a fix task that makes it a refusal naming its cause before the time is spent), or a known limit (its row, with the threshold the family measured, and its expectation here). Until then it keeps its expectation and shows as not as expected: a hang or a wrong mesh is never written down as expected. Changing an expectation is a change to the recipes and is explained in its pull request, as a deck snapshot is; `python -m harness.families --rows DIR` then judges an earlier run again without running it.

## Adding a family or a sweep

Write the recipe in `recipes.py`, or in the module of its family (a function that builds the part in the open Gmsh model, in the file's unit, and returns its `Built`: volume, centre and counts, and, for a later family, its bodies and the truth of its kind), add its sweep to its family's function, and give each step its expected outcome. Use a sweep of 13 steps where the difficulty is a ladder, so that the three sets nest. A new family is added to `all_parts()` in `recipes.py`; what its parts need run beyond the import and the mesh at a new simulation's defaults is a field of `Part` (`automatic`, `probe`, `prepare`, `repair`, `damage`) that `harness/families.py` reads from the part's record (`run`).

## The baseline

`baseline.json` is the record of the standard set: for each part its file's SHA-256, what it is expected to do, what it did and how that was judged, what each job ended with, what the import's check blocks on, the counts at import, the elements, the verdict and each job's time. A part that fails today is a row of it, to be held where it is, not a row left out. The phase-end run's job "corpus tier (generated families)" runs the set and fails when a part does worse than its row, or better without its row being written again; `docs/VERIFICATION.md`, "The baselines of the families and the outside files", has the rules.

A change that makes parts better, or changes a part on purpose (its recipe, its expected outcome), writes those parts' rows again in the same pull request, from a run of them:

```
cd verification
uv run --project ../worker --locked python -m harness.families --set standard --jobs 4 --out DIR damaged units-unit-line    the sweeps or parts the change touches
uv run --project ../worker --locked python -m harness.robustness DIR             what is worse and what is better than the baseline
uv run --project ../worker --locked python -m harness.robustness DIR --write     those rows, and no other, into baseline.json and baseline.md
```

`--write` prints each row that changed against the baseline as it was; the pull request says which rows changed and why. A row is never edited by hand and never written better than a run showed it.
