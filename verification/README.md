# verification

Verification cases with reference values, and the harness that runs them (`make verify`). Why and which cases: `docs/VERIFICATION.md`. How the harness works: ADR-035.

```
make verify BUILD_CA=/root/.ccr/ca-bundle.crt        # coarse tier, all cases (BUILD_CA only behind the cloud proxy)
VERIFY_TIER=full CASES="V-01" make verify             # full tier, one case
```

`infra/verify.sh` starts a fresh API on :8788 with an empty local database and a worker container, runs `python -m harness` from this folder with the worker's uv environment, prints the result table and stops both. Logs, `results.md` and `results.json` go to the folder it names at the end. The exit status is 1 if any check fails.

## Acceptance models

`acceptance/` holds the two acceptance models of `docs/VERIFICATION.md` (M9.4): `A-nozzle-on-shell` and `B-flanged-pipe-thermal`. Each is a case folder like those below, with `model.md` (the design, the setup and what the hand checks can use) and, since M21.6 (ADR-301), a `reference.md` drawn from it that the case's page shows: the model in a paragraph, where the reference values come from, the tolerances and the convergence table. They are not part of the default suite; name them to run them: `CASES="A B" make verify`. M9.5 and M9.6 add their acceptance checks to the same `case.yaml` files.

## Results page

`docs/VERIFICATION_RESULTS.md`, the published results page every report links to, is written by `python -m harness.page` from the result tables in `results/` (the phase-end run's for the V cases, a local full-tier run's for A and B; `sources.json` names each run). How to refresh it: `docs/VERIFICATION.md`, Published results.

## A case

```
cases/V-01-thick-cylinder/
  case.yaml        id, title, unit, named faces, mesh size per tier, checks and tolerances
  geometry.py      writes the STEP file: python geometry.py OUT.step (Gmsh, no binary files committed)
  spec.json        the SimulationSpec, faces by name, values in deliberately mixed units
  reference.md     how the reference values follow, with sources, and why each tolerance is what it is;
                   its convergence table; shown on the case's page (SPEC 19.6, ADR-301)
  summary.txt      what the case is, on its card and its page (ADR-389)
  picture.png      its stored result, on its card (ADR-389)
```

`summary.txt` is one paragraph of at most 200 characters in engineering terms: the model with its dimensions, loads and supports, and what is compared with which reference; no verdict word, as `reference.md`. `picture.png` is drawn from the case's stored run by a script of the browser tests, on a server that holds the case. With `make dev` running and a `VERIFY_TOKEN` in `apps/api/.dev.vars`, load the case (below, "Examples"), then draw it, look at it and commit it:

```
cd apps/web && CLEARFEA_WRITE_CASE_PICTURES=V-58 CLEARFEA_E2E_URL=http://localhost:5173 pnpm exec playwright test casePictures
```

Where the result does not show from the direction the workbench opens on, as on the eighth of a sphere of V-56, give the case a view in the script's `TURNED`.

A case without the two files has a card with an icon and the server's own line. Neither file is in the case's fingerprint, so adding or changing one solves nothing again.

`reference.md` is read by the web app as it is (M21.6, ADR-301): its `# ` heading is left out, `## Model` says what is checked and `## Closed form` or `## Reference` where the reference values come from, and it is drawn by the page's own small Markdown reader (headings, paragraphs, lists, tables, code blocks; in a line code, bold, italic and https links), so it holds no HTML and no verdict word (pass, fail, good and the like, `apps/web/test/words.test.ts`).

`case.yaml`:

- `geometry.unit`: the length unit the STEP file declares; the harness checks it was detected and confirms it.
- `faces`: each face the case uses, by its bounding box (`min`, `max`) in that unit. The harness finds the one face of `topology.json` with that box (within 0.01 of the unit) and puts its tag into `spec.json` in place of the name.
- `mesh.coarse`, `mesh.full`: the global mesh size for each tier, replacing the one in `spec.json`.
- `mesh.local`, `mesh.regions`: optional, by the id of one of `spec.json`'s local sizes or mesh regions, a size for each tier, replacing that item's size (a region since M21.13).
- `convergence`: optional, the meshes of the case's convergence table, coarsest first, at least three for a published benchmark (M21.13, ADR-276): each a `size` and, optionally, `local` and `regions` by id, each `{value, unit}`, in place of both tiers' sizes. `python -m harness.convergence ID ...` (`--api`, `--out DIR`, `--write`) runs the case once on each and writes `convergence.md` and `convergence.json`, and with `--write` the table into `reference.md`; a case without the list has its table on its two tiers, coarse then full (M21.6, ADR-301); `docs/VERIFICATION.md`, "Convergence tables".
- `mesh.hexahedra`: optional, the body tags that must be swept with 20-node hexahedra (M20.8a, ADR-234). The case's `spec.json` asks for the sweep (`mesh.method` `automatic`, or a `bodyMethods` item naming the body's tag; its `source` and `target`, if any, may be face names of `faces`); the harness adds a row "Bodies swept with 20-node hexahedra" that fails when any of them fell back to tetrahedra, naming the reason the mesh gives.
- `preparation`: optional, a preparation applied after the import and before the setup is meshed (SPEC 3.8; M20.6b, ADR-238). `shareTopology` lists groups of the import's body tags, each made a share-topology group by one recipe step (targets by the bodies' fingerprints); `sharedFaces` is the number of the preparation's faces of two bodies, and `equations` the number of `*EQUATION` blocks the run's deck must hold. The harness applies the recipe, moves the simulation onto the new preparation by accepting its mapping report, names the case's faces again on the preparation's topology, and adds the rows "Faces shared by the bodies of a group" and "*EQUATION blocks in the deck (no bond inside a group)".
- `checks`: each has a `name`, a `quantity` (`vonMises`, `displacement`, `displacement.x`/`.y`/`.z`, `displacement.radial` about the z axis, a stress or strain component `stress.xx` … `stress.zx` and `strain.xx` … `strain.zx` (tensor shear strains, half of γ), a principal stress `principal.1`/`.2`/`.3`, σ1 ≥ σ2 ≥ σ3, or, for a steady-state thermal or a thermal stress case, the absolute `temperature`, M5.1, or, for a modal case, the `frequency` of the check's `mode`, counted from 1, M6.1, or a component of that mode's shape `modeShape.x`/`.y`/`.z`, scaled to a largest displacement of 1 and signed as ADR-071 says, M6.2), the `face` it is read on (or, for a support's reaction force `reaction.x`/`.y`/`.z` or its reaction moment about the centroid of its faces `moment.x`/`.y`/`.z`, the spec's `support` id instead), an optional `box` (in the geometry's unit) that limits it to part of the face, a `reference` with its unit, and a relative `tolerance` per tier. The computed value is the mean over the run's surface vertices on that face inside the box, read from the run's `surface.bin` and `fields.bin`. A check with `inside: true` names no face but a `box`, and is the mean over every mesh node inside that box, interior nodes included, read from the run's `mesh.bin` and `nodes.bin` (M3.4, the values a cut plane draws); a case with such a check also gets an automatic check that each field the API serves on its own equals the whole `nodes.bin`.
- A `frequency` check names no face: it reads the run's own `frequencies` at its `mode`. Its error is relative to the reference, or, with `relativeTo: N`, the difference from the reference over the run's frequency of mode N, which a reference of zero needs (a rigid-body mode of V-22 is checked as a share of the first elastic frequency).
- `allowedWarnings`: optional regular expressions for solver log lines that may contain "warning".

Every case also gets the automatic checks: the STEP unit detected, reactions balancing the applied loads within 0.1 percent (pressures, forces, remote loads' forces, hydrostatic pressures, and gravity and centrifugal loads on the volume the run's surface encloses; with no applied load, measured against the larger of the reactions' sizes and the run's own sum of the supports' nodal force sizes, ADR-067 item 6), the run's own balance check (force and moment, ADR-051) within the same 0.1 percent (both left out for a steady-state thermal case, which has no forces; a thermal stress case, M5.4, gets them and the heat balance), no unexpected solver warnings, and billed seconds with one ledger entry. After the last case, the "Ledger" rows check that the harness user's ledger, the costs its runs recorded and the wallet agree to the micro-credit over the whole run (M8 exit). The harness reads everything through the API, never the API's database file (ADR-090).

A tolerance is never loosened to make a case pass without a written reason in `reference.md` (docs/VERIFICATION.md).

## Examples (M19.6a)

`python -m harness.examples` loads the examples of `packages/spec/samples/manifest.json` into a server's system space, signed in as the system account with the server's verification token (ADR-174 item 5, ADR-181). Each runs through `run_case`, the same steps as a case, into its own project of the system space, with one more check (its estimated solve time is at most 60 s, the quick lane) and its saved view; the run and its table go to `POST /api/examples/<id>/loads`, and the server makes the run the example's stored run only when every row passed. A definition whose fingerprint equals the stored one is not loaded again. A case id (such as `V-01`, or `V`, `A`, `B` for a whole set) loads that case in the same way, on its coarse mesh; `--cases` loads every case and both acceptance cases (M19.6d, ADR-196). Before it reports a load it makes the run's report and waits for it, and afterwards it downloads each stored run's PDF from the example's own page (`/api/visit/<id>/run/report/pdf`); an unchanged definition whose stored run has no report gets one, with nothing else run. `--compare results.json` fails a case whose differences are not those of that `make verify` table; `VERIFY_LOAD=1 make verify` does it on the harness's own server. `make e2e` runs it before its browser tests; the Live checks workflow's `examples` suite runs it against a site.

```
cd verification && CLEARFEA_VERIFY_TOKEN=... uv run --project ../worker --locked python -m harness.examples --api http://127.0.0.1:8787 [--force | --expect-unchanged] [--cases] [--compare results.json] [plate-with-hole V-01 ...]
```

## The largest block of each solver (M9.1)

`python -m harness.limits` is not part of `make verify`. It runs the M2.11 benchmark block at the largest size each solver holds on the 17 GB machine of the estimate (`maxElements` of `packages/spec/estimator.json`; ADR-063, ADR-072; a run is judged by its degrees of freedom since ADR-398) through a running API and worker, by default `make dev`'s on :8787, and prints elements, estimated and measured time, estimated and measured solver memory and the host's least free memory per limit (ADR-093). The ten runs take about four hours and need the 16 GB machine the limits are for.

```
cd verification && uv run --project ../worker --locked python -m harness.limits [--out DIR] [pastix-2 ...]
```
