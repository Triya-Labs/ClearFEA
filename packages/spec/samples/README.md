# Examples

The ready-made models every ClearFEA server holds in its system space (SPEC 13.4, ADR-181). `manifest.json` lists them, checked against `../schemas/examples.schema.json`; each has a folder here with:

```
nozzle-on-shell/
  geometry.py            writes the model with Gmsh's OpenCASCADE kernel (each design is described in its docstring)
  nozzle-on-shell.step   the model it writes, committed, since the loader uploads it as it is
  spec.json              its setup and mesh settings, a SimulationSpec with faces named as the manifest names them
  picture.png            its picture on the start page's Examples tab, drawn from its saved view (below)
```

The twelve examples are SPEC 13.4's examples at launch: `plate-with-hole` (the tutorial; its STEP file is the tutorial's plate, the same file as `apps/web/public/tutorial/`, and it has no script), `nozzle-on-shell`, `flanged-pipe`, `lifting-lug`, `saddle-vessel`, `bracket`, `stepped-shaft`, `cantilever-frequencies`, `heat-sink`, `bimetal-strip`, `bonded-assembly` and `rotating-disc` (M19.6c, ADR-194). Every model was designed for this project. The nozzle carries five stress classification lines (M21.1, M22.27, ADR-409): through the shell's and the nozzle's wall in the circumferential and the longitudinal plane of the nozzle, each 5 mm, half the shell's thickness, clear of the junction, whose corner has no fillet, and one through the shell away from the nozzle. The piping load bends the nozzle so that the highest stress is on the side the viewer shows first. The stepped shaft is three bodies bonded where they meet, so that its two plain lengths are swept with hexahedra while the short piece with the step's fillet, which no sweep can follow, keeps tetrahedra (M20.8b, ADR-289).

An example opens finished (M22.24, ADR-405): its materials have a yield strength where it is structural, so that a run gives a safety factor; its setup lists the bonds between its bodies, reviewed (`bonds`, faces by tag); its mesh is inside the quality gate's warning limits (the tutorial plate has 2 elements outside one); and its peak stress is one that a finer mesh confirms, within the 10 percent of the integration-point warning. A singularity is taken out of the model, as the lug's bearing load, the bracket's bolted holes on a rigid base and the vessel's fillet do, or, where it belongs to the problem, as at the free edges of the bimetal strip's bond, the stress and the strain are left out of the run's output and the description says why.

`stepfile.py` writes each model the same way every time: millimetres, a fixed date in the header and the part names as the products' names. `verification/harness/tests/test_examples.py` runs every `geometry.py` again and fails when the file it writes differs from the committed one, so after changing a script write its file again and commit both:

```
cd packages/spec/samples
uv run --project ../../../worker python bracket/geometry.py bracket/bracket.step
```

A definition in the manifest gives the example's id, title and one line on what it shows, the STEP file and its unit, each face the setup and the checks use by its bounding box (as a verification case does, `verification/README.md`), the saved view its picture is drawn from (a `ViewSettings`, lengths in metres), and the checks its result must meet, each with the hand check behind it (`why`): a closed form or statics, placed where the closed form holds, which the same test file works out again from its formula.

The loader, `python -m harness.examples` in `verification/`, runs each definition through the whole platform as the system account and makes the run that meets every check the example's stored run (`docs/ADMIN_GUIDE.md` section 9). Every example is sized for the quick lane: its estimated solve time is at most 60 s. Changing any part of a definition (the manifest entry, `spec.json` or the STEP file) changes its fingerprint, and the next load runs it again. `verification/harness/tests/test_examples.py` checks every definition against its own STEP file without a server.

The picture is drawn by a script of the browser tests from the example's stored result in its saved view (ADR-173 reading 5, ADR-195): `CLEARFEA_WRITE_PICTURES=1 CLEARFEA_BUILD_CA=<proxy CA, if any> infra/e2e.sh pictures` loads the examples into a fresh server, opens each read-only and writes `picture.png` into its folder (`CLEARFEA_WRITE_PICTURES=<id>,<id>` draws only those). Look at each picture before committing it. An example without one shows an icon on its card.
