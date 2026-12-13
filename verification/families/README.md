# Families of generated parts

SPEC 19.5's engine corpus tier, widened by ADR-239: families of parts generated from a few recipes, each taking one shape along one difficulty well past what a user should bring, with a right answer known for every part. The corpus beside it (`verification/corpus/`) holds each difficulty at one or two values; a family finds where the workbench stops.

This folder holds the recipes and the generator. Nothing it writes is committed. The run that puts the parts through ClearFEA's import and mesh jobs and judges them is `verification/harness/families.py`; `docs/VERIFICATION.md`, "Generated part families", says how a row is judged and lists the known limits the families measured.

```
make families                                   the quick set: written twice and compared, then run and judged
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

346 parts in all. The three sets (ADR-239 item 3), each holding the one before:

- **quick**, 68 parts: both ends and the middle of every sweep. The five small features are each taken on one of the two block sizes, so that the set holds every feature and both sizes; the lists of units take three of their kinds.
- **standard**, 196 parts: every second step of a sweep of 13, every kind of a list.
- **full**, 346 parts: every step. By hand only.

## Truth

Every part carries its truth in `truth.json`, in metres, as the import must report it (at the unit the file declares, or the unit confirmed at import): the counts of bodies, faces and edges, the volume and the centre. An edge of no length, at a pole or an apex, is an edge and is counted.

The volume and the centre are closed-form, from the corpus's `massprops.py` (prisms of rectangles, polygons, discs and fillet spandrels, cylinders, cone frusta, spheres, tori) and from four forms written in `recipes.py`: the spherical cap, the box with every edge rounded (Steiner's formula), the spindle torus (Pappus, on the part of the tube's disc beyond the axis) and the twisted loft (the section at each height is a square whose area is a quadratic of the height, so Simpson's rule is exact). One sweep has no closed form, the vase turned from a spline: its volume and centre are OpenCASCADE's at generation, and its truth says so (`"source": "OpenCASCADE at generation"`).

Before a file is written the generator holds the recipe's truth to OpenCASCADE's own measure of the part as built: the counts exactly, the volume within 1e-7, the centre within 1e-7 of the part's size. A difference stops the generator and is never taken into the truth.

## The same files every time

A family has no randomness: its seed is its list of steps in `recipes.py`. The parts are built with Gmsh's OpenCASCADE kernel on one thread and written with a fixed time stamp and the part's id as the product's name, so the same recipes write the same files, byte for byte, in any order (`--check` writes the set twice, the second time in reverse, and compares; `make families` does it first). Another version of Gmsh or OpenCASCADE may write other bytes; the truth does not depend on them.

A file "in inches" is built with its numbers in inches and its length unit entity is written as an inch, as the corpus does. Factors come from the units table (`packages/spec/units.json`).

## Expected outcome

Each part says what it must do (`expect` in `truth.json`):

- **meshed**: it imports and meshes with a verdict no worse than WARN;
- **refused**: the import or the mesh refuses it with a named cause (`unit_unreadable`, `sharp_tip`);
- **known limit**: the part is beyond what the workbench promises. The expectation says what the part does today and names its row of `docs/VERIFICATION.md`, "Known limits of import and meshing".

A part that does not do what it must is triaged by ADR-239 item 5, in a pull request: a fault (a fix task), an outcome made honest (a fix task that makes it a refusal naming its cause before the time is spent), or a known limit (its row, with the threshold the family measured, and its expectation here). Changing an expectation is a change to the recipes and is explained in its pull request, as a deck snapshot is.

## Adding a family or a sweep

Write the recipe in `recipes.py` (a function that builds the part in the open Gmsh model, in the file's unit, and returns its `Built`: volume, centre and counts), add its sweep to its family's function, and give each step its expected outcome. Use a sweep of 13 steps where the difficulty is a ladder, so that the three sets nest. M20.18b adds the families of bodies together, sweeps, preparation steps, repair and damaged files.
