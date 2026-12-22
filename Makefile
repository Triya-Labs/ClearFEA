# SPDX-License-Identifier: AGPL-3.0-or-later
# Single entry point for ClearFEA.

.PHONY: help dev install install-ts install-py spec spec-check test test-ts test-py lint format clean worker-image verify e2e kill-check sandbox-check corpus pilot families ccx-tests

help:
	@echo "make install   install TypeScript (pnpm) and Python (uv) dependencies"
	@echo "make dev       start the API (:8787), web app (:5173) and worker container; Ctrl-C stops all"
	@echo "make spec      regenerate TypeScript types and Pydantic models from packages/spec/schemas"
	@echo "make test      fast tier: generated-code check, unit tests, type checks and lint"
	@echo "make verify    verification cases through a fresh API and worker (VERIFY_TIER=full, CASES=\"V-01\")"
	@echo "make e2e       browser end-to-end tests (Playwright) through a fresh API, worker and web app"
	@echo "make kill-check  on a slot table of every class, kill a mesh and a solve container beside a held neighbour; each is re-queued and finishes"
	@echo "make sandbox-check  what a job container can see and do, and whether its scratch stops at its cap (SANDBOX_OUT=dir)"
	@echo "make corpus    the corpus tier: the engine's tests and the corpus through the adapter, held to its baseline (CORPUS_OUT=dir)"
	@echo "make pilot     the corpus tier's pilot models, fetched, through the adapter and the engine alone (hours)"
	@echo "make families  generated part families through the import and mesh jobs, judged (FAMILIES_SET=quick|standard|full, FAMILIES_OUT=dir, FAMILIES_JOBS=n)"
	@echo "make ccx-tests CalculiX's own test decks in the worker image, two passes, held to their record (CCX_TESTS=\"beamp\", CCX_TESTS_OUT=dir)"
	@echo "make lint      lint only"
	@echo "make format    format Python code"
	@echo "make clean     remove installed dependencies and caches"
	@echo "make worker-image  build the worker Docker image (BUILD_CA=file for a proxy CA)"

install: install-ts install-py

install-ts:
	pnpm install --frozen-lockfile

install-py:
	uv sync --directory worker --locked

# BUILD_CA: CA bundle for building the worker image behind a TLS-intercepting proxy (ADR-012).
dev:
	CLEARFEA_BUILD_CA=$(BUILD_CA) infra/dev.sh

spec:
	pnpm --filter @clearfea/spec generate
	packages/spec/scripts/generate-python.sh

spec-check:
	pnpm --filter @clearfea/spec generate:check
	packages/spec/scripts/generate-python.sh --check

# The fast tier is two halves that share nothing but the checkout (M20.31, ADR-257): the
# TypeScript half needs only `make install-ts`, the Python half only `make install-py` and Gmsh's
# system libraries. `make test` runs one after the other; CI runs each on a machine of its own
# (.github/workflows/fast.yml), so a check belongs in one of these two targets and nowhere else.
test: test-ts test-py

test-ts:
	pnpm --filter @clearfea/spec generate:check
	pnpm run lint
	pnpm run typecheck
	pnpm run test

# The Python tests run on every processor of the machine (pytest-xdist): the worker's file by
# file, since a file's tests share the models its fixtures import and mesh once, the harness's
# test by test. Every test runs, as in one process. PYTEST_WORKERS=0 runs them in one process, to
# step through a test or read its output as it comes; a number sets the count.
PYTEST_WORKERS ?= auto

test-py:
	packages/spec/scripts/generate-python.sh --check
	uv run --directory worker --locked ruff check .
	uv run --directory worker --locked ruff format --check .
	uv run --directory worker --locked pytest -n $(PYTEST_WORKERS) --dist loadfile --durations=15
	cd verification && uv run --project ../worker --locked ruff check .
	cd verification && uv run --project ../worker --locked ruff format --check .
	cd verification && uv run --project ../worker --locked pytest -q -n $(PYTEST_WORKERS) --dist worksteal harness/tests

lint:
	pnpm run lint
	uv run --directory worker --locked ruff check .
	cd verification && uv run --project ../worker --locked ruff check .

format:
	uv run --directory worker --locked ruff format .
	cd verification && uv run --project ../worker --locked ruff format .

clean:
	rm -rf node_modules apps/*/node_modules packages/*/node_modules worker/.venv

# BUILD_CA as for `make dev`; the worker image is built if it is out of date.
verify:
	CLEARFEA_BUILD_CA=$(BUILD_CA) infra/verify.sh

# BUILD_CA as for `make dev`. Needs Playwright's Chromium once: see apps/web/README.md.
e2e:
	CLEARFEA_BUILD_CA=$(BUILD_CA) infra/e2e.sh

# M12's exit check on a slot table of every class (M24.3, ADR-366): a mesh and a solve container killed
# from outside beside a held neighbour are re-queued and finish. BUILD_CA as above.
kill-check:
	CLEARFEA_BUILD_CA=$(BUILD_CA) infra/kill-check.sh

# The sandbox check of docs/SECURITY.md (M24.1; a command since M24.16, ADR-347): job containers
# made as the compute manager makes them, each running a probe, under Docker's default runtime and
# under runsc where Docker lists it; fails on a row that docs/SECURITY.md section 3 says holds. It
# runs from the worker image with the Docker socket, as it does on a solver host. By hand, like
# kill-check: at a milestone's close and after a change to the manager's container settings.
# BUILD_CA as above; its report goes to SANDBOX_OUT (default: a temporary folder it names).
sandbox-check: worker-image
	@out=$$(realpath -m "$${SANDBOX_OUT:-$$(mktemp -d -t clearfea-sandbox-XXXXXX)}"); mkdir -p "$$out"; \
	echo "Report: $$out/sandbox-check.json"; \
	docker run --rm --user "$$(id -u):$$(stat -c %g /var/run/docker.sock)" --cap-drop ALL \
	  --security-opt no-new-privileges:true \
	  -v /var/run/docker.sock:/var/run/docker.sock -v "$$out:/out" \
	  clearfea-worker sandbox-check --out /out

# The engine's corpus tier (M20.1a, ADR-213; M20.1b, ADR-241): the engine's unit tests, every
# verification case and example imported through the adapter against Gmsh's own import (M20.2a,
# ADR-215; make test compares nine), the corpus's own checks, then every corpus STEP file through
# the adapter's import, prepare and mesh functions, written to results.md and results.json in
# CORPUS_OUT (default: a temporary folder it names) and held to verification/corpus/baseline.json.
# CORPUS_PARTS="A01 H03" narrows the run. Needs Gmsh's system libraries on the host (no Docker);
# `ccx` on the path runs the engine's eleven tests that need CalculiX.
corpus:
	@status=0; out=$$(realpath -m "$${CORPUS_OUT:-$$(mktemp -d -t clearfea-corpus-XXXXXX)}"); \
	uv run --directory worker --locked pytest -q -p no:cacheprovider tests/mesh0 || status=1; \
	CLEARFEA_IMPORT_ALL=1 uv run --directory worker --locked pytest -q -p no:cacheprovider \
	  tests/test_import_through_the_engine.py || status=1; \
	(cd verification && uv run --project ../worker --locked pytest -q -p no:cacheprovider corpus) || status=1; \
	(cd verification && uv run --project ../worker --locked python -m harness.corpus \
	  --out "$$out" $(CORPUS_PARTS)) || status=1; \
	(cd verification && uv run --project ../worker --locked python -m harness.baseline "$$out") || status=1; \
	exit $$status

# The pilot models of the corpus tier (M20.1b, ADR-241): the 62 models fetched by their pinned
# sources and hashes into PILOT_MODELS (default: a temporary folder; never commit them), through
# the adapter and through the engine alone with its own deck and CalculiX (`ccx` on the path),
# held to the baseline. Hours on four cores: the phase-end run does it on GitHub.
pilot:
	@status=0; models=$$(realpath -m "$${PILOT_MODELS:-$$(mktemp -d -t clearfea-pilot-models-XXXXXX)}"); \
	out=$$(realpath -m "$${PILOT_OUT:-$$(mktemp -d -t clearfea-pilot-XXXXXX)}"); \
	(cd verification && uv run --project ../worker --locked python -m harness.pilot fetch \
	  --out "$$models") || exit 1; \
	(cd verification && uv run --project ../worker --locked python -m harness.corpus \
	  --pilot "$$models" --out "$$out/adapter" --time-limit 600) || status=1; \
	(cd verification && uv run --project ../worker --locked python -m harness.pilot engine \
	  --models "$$models" --out "$$out/engine" --time-limit 600) || status=1; \
	(cd verification && uv run --project ../worker --locked python -m harness.baseline \
	  "$$out/adapter" "$$out/engine") || status=1; \
	exit $$status

# Tier D of SPEC 19.1 (M24.10, ADR-282): CalculiX's own test decks, fetched by their pinned
# SHA-256 into CCX_TESTS_OUT (default: a temporary folder it names; never commit them), run with
# the worker image's ccx the way CalculiX's compare script runs them (one after the other, on one
# thread), twice: as shipped, held to compare's outcome deck by deck, and with SPOOLES named on
# every step, held bit for bit (verification/ccx_tests/record.json); report.md in CCX_TESTS_OUT.
# About 7 minutes for both passes, after the image.
# CCX_TESTS="beamp beam8p" narrows the run. Needs Docker; BUILD_CA as for make dev. A change to
# the pinned build fails make test until this has run on it and the record is written again.
ccx-tests: worker-image
	@out=$$(realpath -m "$${CCX_TESTS_OUT:-$$(mktemp -d -t clearfea-ccx-tests-XXXXXX)}"); \
	(cd verification && uv run --project ../worker --locked python -m ccx_tests fetch \
	  --out "$$out") || exit 1; \
	docker run --rm --network none --user "$$(id -u):$$(id -g)" \
	  -v "$$PWD/verification/ccx_tests:/opt/verification/ccx_tests:ro" -v "$$out:/out" \
	  -w /opt/verification --entrypoint python clearfea-worker \
	  -m ccx_tests run /out --decks "$(CCX_TESTS)" || exit 1; \
	cd verification && uv run --project ../worker --locked python -m ccx_tests check "$$out"

comma := ,
worker-image:
	docker build $(if $(BUILD_CA),--secret id=extra_ca$(comma)src=$(BUILD_CA)) --build-arg CLEARFEA_COMMIT=$$(git describe --always --dirty) --build-context spec=packages/spec -t clearfea-worker worker

# The families of generated parts (M20.18a and M20.18b, ADR-239): the parts of FAMILIES_SET
# (quick, 128 parts: both ends and the middle of every sweep; standard, 351; full, every step,
# 579, by hand only) are written twice and compared, byte for byte, then written into
# FAMILIES_OUT (default: a temporary folder it names; never commit them) and each goes through
# ClearFEA's own import job, its preparation steps if it has any, and the mesh job, stopped at
# 120 s and 300 s, and is judged against its truth and its expected outcome. FAMILIES_JOBS
# parts run side by side. No Docker and no CalculiX.
FAMILIES_SET ?= quick
FAMILIES_JOBS ?= 3

families:
	@out=$$(realpath -m "$${FAMILIES_OUT:-$$(mktemp -d -t clearfea-families-XXXXXX)}"); \
	(cd verification && uv run --project ../worker --locked python -m families \
	  --set $(FAMILIES_SET) --check) || exit 1; \
	cd verification && uv run --project ../worker --locked python -m harness.families \
	  --set $(FAMILIES_SET) --jobs $(FAMILIES_JOBS) --out "$$out"
