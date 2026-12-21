# Status files of real solves (M23.2c, ADR-374)

CalculiX's status files (`<deck>.sta`) of two decks of `tests/snapshots/deck/`, solved with the
worker image's `ccx` (2.21, as built by `worker/ccx/build.sh`) on 2026-12-20:

- `load-cases-c3d10.sta`: `load-cases-c3d10.inp`, three load cases, three static steps.
- `thermal-stress-c3d10.sta`: `thermal-stress-c3d10.inp`, a heat transfer step and a static step.

`tests/test_run_progress.py` reads them with `solver.steps_done`. To write them again:
`make worker-image`, copy the two decks into an empty folder writable by the image's user, and run
`docker run --rm -v DIR:/w -w /w --entrypoint sh clearfea-worker -c 'ccx -i load-cases-c3d10; ccx -i thermal-stress-c3d10'`.
