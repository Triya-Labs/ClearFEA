# Examples

The ready-made models every ClearFEA server holds in its system space (SPEC 13.4, ADR-181). `manifest.json` lists them, checked against `../schemas/examples.schema.json`; each has a folder here with:

```
plate-with-hole/
  plate-with-hole.step   the model, made for this project (this one is the tutorial's plate, the same file as apps/web/public/tutorial/)
  spec.json              its setup and mesh settings, a SimulationSpec with faces named as the manifest names them
```

A definition in the manifest gives the example's id, title and one line on what it shows, the STEP file and its unit, each face the setup and the checks use by its bounding box (as a verification case does, `verification/README.md`), the saved view its picture is drawn from (a `ViewSettings`, lengths in metres), and the checks its result must meet, each with the hand check behind it (`why`).

The loader, `python -m harness.examples` in `verification/`, runs each definition through the whole platform as the system account and makes the run that meets every check the example's stored run (`docs/ADMIN_GUIDE.md` section 9). Every example is sized for the quick lane: its estimated solve time is at most 60 s. Changing any part of a definition (the manifest entry, `spec.json` or the STEP file) changes its fingerprint, and the next load runs it again. `verification/harness/tests/test_examples.py` checks every definition against its own STEP file without a server.
