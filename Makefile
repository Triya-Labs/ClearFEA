# SPDX-License-Identifier: AGPL-3.0-or-later
# Single entry point for ClearFEA.

.PHONY: help dev install spec spec-check test test-ts test-py lint format clean worker-image verify e2e kill-check corpus

help:
	@echo "make install   install TypeScript (pnpm) and Python (uv) dependencies"
	@echo "make dev       start the API (:8787), web app (:5173) and worker container; Ctrl-C stops all"
	@echo "make spec      regenerate TypeScript types and Pydantic models from packages/spec/schemas"
	@echo "make test      fast tier: generated-code check, unit tests, type checks and lint"
	@echo "make verify    verification cases through a fresh API and worker (VERIFY_TIER=full, CASES=\"V-01\")"
	@echo "make e2e       browser end-to-end tests (Playwright) through a fresh API, worker and web app"
	@echo "make kill-check  kill a solve container from outside and check its job is re-queued and finishes"
	@echo "make corpus    the engine alone: its unit tests, the corpus checks and the corpus run (CORPUS_OUT=dir)"
	@echo "make lint      lint only"
	@echo "make format    format Python code"
	@echo "make clean     remove installed dependencies and caches"
	@echo "make worker-image  build the worker Docker image (BUILD_CA=file for a proxy CA)"

install:
	pnpm install --frozen-lockfile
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

test: spec-check test-ts test-py

test-ts:
	pnpm run lint
	pnpm run typecheck
	pnpm run test

test-py:
	uv run --directory worker --locked ruff check .
	uv run --directory worker --locked ruff format --check .
	uv run --directory worker --locked pytest
	cd verification && uv run --project ../worker --locked ruff check .
	cd verification && uv run --project ../worker --locked ruff format --check .
	cd verification && uv run --project ../worker --locked pytest -q harness/tests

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

# M12's exit check: a solve container killed from outside is re-queued and finishes. BUILD_CA as above.
kill-check:
	CLEARFEA_BUILD_CA=$(BUILD_CA) infra/kill-check.sh

# The engine's corpus tier, the engine alone (M20.1a, ADR-213): the engine's unit tests, the
# corpus's own checks, then every corpus file through the engine's geometry and mesh jobs, written
# to results.md and results.json in CORPUS_OUT (default: a temporary folder it names). It also
# imports all 52 verification cases and examples through the adapter and compares them with Gmsh's
# own import (M20.2a, ADR-215; make test compares nine of them).
# CORPUS_PARTS="A01 H03" narrows the run. Needs Gmsh's system libraries on the host (no Docker).
corpus:
	@status=0; \
	uv run --directory worker --locked pytest -q -p no:cacheprovider tests/mesh0 || status=1; \
	CLEARFEA_IMPORT_ALL=1 uv run --directory worker --locked pytest -q -p no:cacheprovider \
	  tests/test_import_through_the_engine.py || status=1; \
	(cd verification && uv run --project ../worker --locked pytest -q -p no:cacheprovider corpus) || status=1; \
	(cd verification && uv run --project ../worker --locked python -m harness.corpus \
	  $(if $(CORPUS_OUT),--out $(CORPUS_OUT)) $(CORPUS_PARTS)) || status=1; \
	exit $$status

comma := ,
worker-image:
	docker build $(if $(BUILD_CA),--secret id=extra_ca$(comma)src=$(BUILD_CA)) --build-arg CLEARFEA_COMMIT=$$(git describe --always --dirty) --build-context spec=packages/spec -t clearfea-worker worker
