#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# `make kill-check`: M12's exit check "a run killed from outside is re-queued and finishes",
# without a person. Starts a fresh API and the compute manager (infra/stack.sh with
# CLEARFEA_RUNNER=manager), runs one verification case, kills its solve container with
# `docker kill` while CalculiX runs in it, and passes when the case still passes and the job's tries show
# the killed one (platform fault, container_exited, signal 9) followed by a succeeded try of the
# same job (M12.2, ADR-122). It does not touch the state of `make dev`.
#
#   KILL_CHECK_CASE (default V-01), KILL_CHECK_PORT (default 8790), KILL_CHECK_OUT
set -euo pipefail
cd "$(dirname "$0")/.."

say() { printf '[kill-check] %s\n' "$*"; }
die() { printf '[kill-check] %s\n' "$*" >&2; exit 1; }

case_id=${KILL_CHECK_CASE:-V-01}
port=${KILL_CHECK_PORT:-8790} port_var=KILL_CHECK_PORT
project=clearfea-kill-check
export CLEARFEA_RUNNER=manager
# shellcheck source=infra/stack.sh
. infra/stack.sh
stack_checks

state=$(mktemp -d "${TMPDIR:-/tmp}/clearfea-kill-check-state.XXXXXX")
out=${KILL_CHECK_OUT:-$(mktemp -d "${TMPDIR:-/tmp}/clearfea-kill-check.XXXXXX")}
mkdir -p "$out"
stack_start

say "Running $case_id; its first solve container is killed while CalculiX runs."
(cd verification && uv run --project ../worker --locked python -m harness \
  --api "http://127.0.0.1:$port" --tier coarse --out "$out" "$case_id") >"$out/harness.log" 2>&1 &
harness=$!
pids+=("$harness")

killed=""
until [ -n "$killed" ]; do
  kill -0 "$harness" 2>/dev/null || die "The case ended before a solve container was seen; see $out/harness.log."
  killed=$(docker ps -q --filter "label=clearfea.manager.host=$project" --filter "label=clearfea.job.type=solve" | head -n 1)
  [ -n "$killed" ] || sleep 0.5
done
job=$(docker inspect --format '{{ index .Config.Labels "clearfea.job" }}' "$killed")
# Killed once CalculiX solves the deck in it (`ccx -i`, not the version probe at start), so the
# kill lands in the solve itself.
until docker top "$killed" 2>/dev/null | grep -q "ccx -i"; do
  [ -n "$(docker ps -q --filter "id=$killed")" ] || die "The solve container of job $job ended before CalculiX was seen in it."
  sleep 0.2
done
docker kill "$killed" >/dev/null || die "docker kill of the solve container of job $job failed."
say "Killed the solve container of job $job while CalculiX ran."

wait "$harness" || die "$case_id failed after the kill; see $out/harness.log and $out/results.md."
say "$case_id passed after the kill."

cookie=$(curl -fsS -D - -o /dev/null -H 'Content-Type: application/json' \
  -d '{"login":"alice","password":"alice-local"}' "http://127.0.0.1:$port/api/session" |
  sed -n 's/^[Ss]et-[Cc]ookie: \([^;]*\).*/\1/p' | head -n 1)
curl -fsS -H "Cookie: $cookie" "http://127.0.0.1:$port/api/admin/stats/jobs?job=$job" >"$out/tries.json" ||
  die "Reading the job's tries failed; see $out/api.log."
python3 - "$out/tries.json" <<'PY' || die "The job's tries do not show a killed try followed by a succeeded one; see $out/tries.json."
import json, sys
tries = sorted(json.load(open(sys.argv[1]))["tries"], key=lambda t: t["attempt"])
for t in tries:
    print(f"[kill-check] try {t['attempt']}: {t['status']} {t['failureCategory'] or ''} {t['failureCause'] or ''} signal {t['signal']}")
first, last = tries[0], tries[-1]
ok = (
    len(tries) >= 2
    and first["status"] == "failed"
    and first["failureCategory"] == "platform_fault"
    and first["failureCause"] == "container_exited"
    and first["signal"] == 9
    and last["status"] == "succeeded"
)
sys.exit(0 if ok else 1)
PY
say "Passed: the killed solve was queued again and finished (tries in $out/tries.json)."
