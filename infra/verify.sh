#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# `make verify`: runs the verification cases (verification/cases) through the platform.
# Starts a fresh API (wrangler dev on :8788, with its own empty local state) and a worker
# container pointed at it (infra/stack.sh), runs the harness (verification/harness), and stops
# both. It does not touch the state of `make dev`, which can keep running beside it.
#
#   VERIFY_TIER=coarse|full (default coarse), CASES="V-01 V-02" (default all)
#   VERIFY_LOAD=1 then loads the same cases into the API's system space as the examples loader does,
#   each stored run with its report, and checks that their differences equal this run's (coarse
#   tier only; M19.6d, ADR-196). CASES="V A B" takes every case and both acceptance cases.
set -euo pipefail
cd "$(dirname "$0")/.."

say() { printf '[verify] %s\n' "$*"; }
die() { printf '[verify] %s\n' "$*" >&2; exit 1; }

tier=${VERIFY_TIER:-coarse}
port=${VERIFY_PORT:-8788} port_var=VERIFY_PORT
case "$tier" in coarse | full) ;; *) die "VERIFY_TIER must be coarse or full, not '$tier'." ;; esac
load=${VERIFY_LOAD:-0}
case "$load" in 0 | 1) ;; *) die "VERIFY_LOAD must be 0 or 1, not '$load'." ;; esac
[ "$load" = 0 ] || [ "$tier" = coarse ] ||
  die "VERIFY_LOAD=1 needs the coarse tier: the system space holds each case on its coarse mesh."

project=clearfea-verify
# shellcheck source=infra/stack.sh
. infra/stack.sh
stack_checks

state=$(mktemp -d "${TMPDIR:-/tmp}/clearfea-verify-state.XXXXXX")
out=${VERIFY_OUT:-$(mktemp -d "${TMPDIR:-/tmp}/clearfea-verify.XXXXXX")}
mkdir -p "$out"
stack_start

say "Running the $tier tier."
# The harness signs in as the verification account with this run's token (ADR-249): V-26 keeps its
# first-order mesh, which the API refuses to run for anyone else.
# shellcheck disable=SC2086 # CASES is a space-separated list of case ids
(cd verification && CLEARFEA_VERIFY_TOKEN="$verify_token" uv run --project ../worker --locked \
  python -m harness --api "http://127.0.0.1:$port" --tier "$tier" --out "$out" ${CASES:-})

if [ "$load" = 1 ]; then
  # shellcheck disable=SC2086 # CASES is a space-separated list of case ids
  stack_load_cases ${CASES:-V}
fi
