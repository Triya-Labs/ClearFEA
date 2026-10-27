# M16.4 spike: does the browser's face numbering match Gmsh's?

Script only, report only (ADR-117): not part of the worker package, its tests or CI. The STEP preview in the browser (M16.3) reads a file with occt-import-js 0.0.23, an OpenCASCADE built to WebAssembly; the server imports it with Gmsh 4.15.2 on OpenCASCADE 7.8.1. Loads and supports stay attached to the server's faces whatever this finds; the spike says whether the browser's numbers would agree, as information for later work.

```
cd worker
uv run python spikes/face_numbering/spike.py --out /tmp/face-numbering
```

It needs Node, `make install` (for occt-import-js in `apps/web`) and Gmsh's system libraries, and takes about a minute.

| File | Does |
| --- | --- |
| `spike.py` | Writes every test model with its own script, imports it with the worker's importer (`import_geometry`, the faces of `topology.json`) and compares |
| `browser_faces.mjs` | Reads the same file as the browser's preview does and prints each face's area, centroid and box in metres, in the browser's order |

Models: every verification case and acceptance model with a `geometry.py`, the browser tests' block and assembly, and the tutorial plate (35 models, 3 to 16 faces, one to three bodies, planes and cylinders, among them a nozzle cut into a shell).

## How faces are compared

- **Same number:** browser face k (counted from 1 in occt-import-js's order of meshes and their b-rep faces, as `stepPreview.ts` numbers them) lies where Gmsh face k does: centroids within 1 % of the model's size and areas within 5 %. The browser's tessellation of a curved face is coarse; its chords pull the centroid in and make the area smaller (by up to 0.4 % here).
- **One to one:** each browser face's nearest Gmsh face, among those close by the same test, is a different one. Two bonded bodies share their interface: two Gmsh faces, one per body, at the same place, which no comparison of shapes can tell apart.

## Result (2026-10-27)

| Model | Gmsh faces | Browser faces | Same number | One to one | Note |
| --- | --- | --- | --- | --- | --- |
| V-01-thick-cylinder | 4 | 4 | 4 | yes |  |
| V-02-cantilever | 7 | 7 | 7 | yes |  |
| V-03-plate-with-hole | 7 | 7 | 7 | yes |  |
| V-04-remote-load | 3 | 3 | 3 | yes |  |
| V-05-tank-wall | 6 | 6 | 6 | yes |  |
| V-06-rotating-ring | 6 | 6 | 6 | yes |  |
| V-07-elastic-block | 6 | 6 | 6 | yes |  |
| V-08-heated-bar | 6 | 6 | 6 | yes |  |
| V-09-symmetry-tube | 6 | 6 | 6 | yes |  |
| V-10-self-weight | 6 | 6 | 6 | yes |  |
| V-11-bonded-blocks | 13 | 13 | 13 | no | 2 browser faces lie on two coincident Gmsh faces (a bonded interface) |
| V-12-bimaterial-bar | 12 | 12 | 12 | no | 2 browser faces lie on two coincident Gmsh faces (a bonded interface) |
| V-13-plane-wall | 6 | 6 | 6 | yes |  |
| V-14-cylinder-wall | 6 | 6 | 6 | yes |  |
| V-15-convection-wall | 6 | 6 | 6 | yes |  |
| V-16-radiating-plate | 6 | 6 | 6 | yes |  |
| V-17-heat-generation | 6 | 6 | 6 | yes |  |
| V-18-thermal-stress-cylinder | 6 | 6 | 6 | yes |  |
| V-19-temperature-dependent-wall | 6 | 6 | 6 | yes |  |
| V-20-cantilever-frequencies | 6 | 6 | 6 | yes |  |
| V-21-clamped-beam-frequencies | 6 | 6 | 6 | yes |  |
| V-22-free-body-modes | 6 | 6 | 6 | yes |  |
| V-23-thick-plate | 8 | 8 | 8 | yes |  |
| V-24-stretched-bar | 6 | 6 | 6 | yes |  |
| V-25-tube-in-elastic-sleeve | 6 | 6 | 6 | yes |  |
| V-26-first-order-bar | 6 | 6 | 6 | yes |  |
| V-27-two-layer-tube | 12 | 12 | 12 | no | 2 browser faces lie on two coincident Gmsh faces (a bonded interface) |
| V-28-tilted-bar-force | 6 | 6 | 6 | yes |  |
| V-29-tilted-bar-weight | 6 | 6 | 6 | yes |  |
| V-30-tilted-thick-cylinder | 4 | 4 | 4 | yes |  |
| A-nozzle-on-shell | 16 | 16 | 16 | no | two browser faces are nearest to the same Gmsh face |
| B-flanged-pipe-thermal | 8 | 8 | 8 | yes |  |
| e2e block | 6 | 6 | 6 | yes |  |
| e2e assembly | 12 | 12 | 12 | no | 2 browser faces lie on two coincident Gmsh faces (a bonded interface) |
| tutorial plate | 7 | 7 | 7 | yes |  |

**On every model, browser face k is Gmsh face k:** the same count and the same order, 35 of 35 models and 245 of 245 faces. The models that are not one to one by shape alone are those with bonded interfaces (two coincident faces, one per body) and the nozzle, whose split cylinder halves lie close together; their numbers still agree face by face.

What this does not say: the models are all written by Gmsh's own OpenCASCADE, whose STEP writer orders entities the way its reader expects. A file from another CAD system can come in another entity order, and the two readers' healing and splitting of faces (seams, periodic faces, tolerances) can differ on less tidy geometry. So the result supports the preview showing the server's numbers *after* the import, not attaching loads to the browser's numbers; ADR-117 stands. A later check worth making: run `browser_faces.mjs` on files exported from commercial CAD systems before relying on the order.
