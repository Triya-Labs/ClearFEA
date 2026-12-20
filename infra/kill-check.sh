#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# `make kill-check`: M12's exit check "a run killed from outside is re-queued and finishes",
# without a person (M12.2, ADR-122), on a slot table of every class (M24.3, ADR-366).
#
# Starts a fresh API and the compute manager (infra/stack.sh with CLEARFEA_RUNNER=manager) with the
# slot table KILL_CHECK_SLOTS: a Standard, a Quick and two Light slots, so that the manager checks
# in, claims and runs as a host of SPEC 10.4's table 2 does. Then:
#   1. the neighbour case (KILL_CHECK_NEIGHBOUR, default V-02, as the verification account) is
#      started and its mesh job is held in its Light slot (SIGSTOP of every process in its
#      container), so that a job of another slot runs through every kill below;
#   2. the case (KILL_CHECK_CASE, default V-01, as alice) runs; its mesh container is killed with
#      `docker kill` while the engine meshes in it (a Light slot beside the held Light slot), and
#      its solve container while CalculiX solves in it (a Standard slot);
#   3. the neighbour is let go (SIGCONT) and both cases must pass.
# It passes when each killed job's tries show the killed one (platform fault, container_exited,
# signal 9) followed by a succeeded try, every try in a slot of a class that takes its job type;
# every job that ran beside a kill finished on its one try; the host checked in with the table's
# three classes; and no container or scratch volume of a killed try is left. A Quick slot is offered
# no job until the server gives it the quick lane's solves (M23.2a); the check says how many tries
# each class ran. It does not touch the state of `make dev`.
#
#   KILL_CHECK_CASE (default V-01), KILL_CHECK_NEIGHBOUR (default V-02), KILL_CHECK_SLOTS (a slot
#   table for 4 CPUs and 13 GiB; a smaller machine names a smaller one), KILL_CHECK_PORT (default
#   8790), KILL_CHECK_OUT
set -euo pipefail
cd "$(dirname "$0")/.."

say() { printf '[kill-check] %s\n' "$*"; }
die() { printf '[kill-check] %s\n' "$*" >&2; exit 1; }

case_id=${KILL_CHECK_CASE:-V-01}
neighbour_id=${KILL_CHECK_NEIGHBOUR:-V-02}
[ "$case_id" != "$neighbour_id" ] || die "KILL_CHECK_CASE and KILL_CHECK_NEIGHBOUR name the same case; name two."
port=${KILL_CHECK_PORT:-8790} port_var=KILL_CHECK_PORT
project=clearfea-kill-check
export CLEARFEA_RUNNER=manager
export CLEARFEA_SLOT_TABLE=${KILL_CHECK_SLOTS:-"standard cpus=1 memory=5g; quick cpus=1 memory=2g; light count=2 cpus=1 memory=3g"}
# shellcheck source=infra/stack.sh
. infra/stack.sh
stack_checks

state=$(mktemp -d "${TMPDIR:-/tmp}/clearfea-kill-check-state.XXXXXX")
out=${KILL_CHECK_OUT:-$(mktemp -d "${TMPDIR:-/tmp}/clearfea-kill-check.XXXXXX")}
mkdir -p "$out"
say "Slot table: $CLEARFEA_SLOT_TABLE"
stack_start

# The manager's running job containers of a job type, one id a line.
running() {
  docker ps -q --filter "label=clearfea.manager.host=$project" --filter "label=clearfea.job.type=$1"
}
label() { docker inspect --format "{{ index .Config.Labels \"$2\" }}" "$1" 2>/dev/null || true; }
alive() { [ -n "$(docker ps -q --filter "id=$1")" ]; }
# Sends a signal to every process of a job container but its init and the shell sending it, and
# prints one line for each; holding or letting go twice does nothing more.
signal_all() {
  docker exec "$1" sh -c 'for p in /proc/[0-9]*; do
    pid=${p#/proc/}; [ "$pid" = 1 ] || [ "$pid" = $$ ] || { kill -'"$2"' "$pid" 2>/dev/null && echo "$pid"; }
  done' 2>/dev/null || true
}
# The job ids of every running job container of this host, but the one given.
others() {
  local c
  for c in $(docker ps -q --filter "label=clearfea.manager.host=$project"); do
    [ "$c" = "$1" ] || label "$c" clearfea.job
  done
}

harness_log() { printf '%s/%s.log' "$out" "$1"; }
neighbour_out="$out/neighbour" case_out="$out/case"
mkdir -p "$neighbour_out" "$case_out"

say "Running the neighbour $neighbour_id as the verification account; its mesh job is held in its Light slot."
(cd verification && CLEARFEA_VERIFY_TOKEN="$verify_token" uv run --project ../worker --locked python -m harness \
  --api "http://127.0.0.1:$port" --tier coarse --out "$neighbour_out" "$neighbour_id") \
  >"$(harness_log neighbour)" 2>&1 &
neighbour=$!
pids+=("$neighbour")

held=""
until [ -n "$held" ]; do
  kill -0 "$neighbour" 2>/dev/null || die "$neighbour_id ended before its mesh container was seen; see $(harness_log neighbour)."
  c=$(running mesh | head -n 1)
  if [ -n "$c" ] && [ -n "$(signal_all "$c" STOP)" ]; then held=$c; else sleep 0.2; fi
done
held_job=$(label "$held" clearfea.job)
held_slot=$(label "$held" clearfea.slot)
held_since=$SECONDS
# A process the job started while the first signal went round is held by a second.
sleep 1 && signal_all "$held" STOP >/dev/null
say "Held the neighbour's mesh job $held_job in slot $held_slot."

say "Running $case_id as alice; its mesh container is killed while the engine meshes, its solve container while CalculiX solves."
(cd verification && uv run --project ../worker --locked python -m harness \
  --api "http://127.0.0.1:$port" --tier coarse --out "$case_out" "$case_id") >"$(harness_log case)" 2>&1 &
harness=$!
pids+=("$harness")

beside="$out/beside.txt"
: >"$beside"
# Waits for a job container of type $1 that is not the held one and runs a process matching $2,
# records what runs beside it, kills it and checks the held neighbour is still running. Sets
# killed_container, killed_job and killed_slot.
kill_one() {
  local type=$1 pattern=$2 found="" c job
  until [ -n "$found" ]; do
    kill -0 "$harness" 2>/dev/null || die "$case_id ended before a $type container was seen; see $(harness_log case)."
    alive "$held" || die "The held neighbour's mesh container ended; see $(harness_log neighbour)."
    [ $((SECONDS - held_since)) -lt 600 ] ||
      die "The neighbour has been held 10 minutes, too near its mesh's time limit; see $(harness_log case)."
    for c in $(running "$type"); do
      [ "$c" != "$held" ] && [ "$(label "$c" clearfea.job)" != "$held_job" ] && found=$c && break
    done
    [ -n "$found" ] || sleep 0.2
  done
  job=$(label "$found" clearfea.job)
  # A watcher in the container holds the job where it is the moment the process is seen (the
  # engine's mesh child lives for under a second on a coarse mesh, shorter than a look from
  # outside), so that the kill lands in it. The pattern is passed by name, so the watcher's own
  # command line does not hold it.
  docker exec -e "PATTERN=$pattern" "$found" sh -c 'while :; do
    for p in /proc/[0-9]*; do
      case "$(tr "\0" " " <"$p/cmdline" 2>/dev/null)" in *"$PATTERN"*)
        for q in /proc/[0-9]*; do q=${q#/proc/}; [ "$q" = 1 ] || [ "$q" = $$ ] || kill -STOP "$q" 2>/dev/null; done
        exit 0 ;;
      esac
    done
  done' >/dev/null 2>&1 || die "The $type container of job $job ended before '$pattern' was seen in it."
  others "$found" | sed "s/^/$type /" >>"$beside"
  killed_slot=$(label "$found" clearfea.slot)
  docker kill "$found" >/dev/null || die "docker kill of the $type container of job $job failed."
  alive "$held" || die "The held neighbour's mesh container ended with the kill of job $job."
  killed_container=$found killed_job=$job
}

# The engine's mesh child (prep/mesh_engine), not the job's start; CalculiX's solve (`ccx -i`), not
# the version probe the job runs first (M12's close).
kill_one mesh clearfea_worker.prep.mesh_engine
mesh_kill=("$killed_container" "$killed_job")
say "Killed the mesh container of job $killed_job in slot $killed_slot while the engine meshed."
kill_one solve "ccx -i"
solve_kill=("$killed_container" "$killed_job")
say "Killed the solve container of job $killed_job in slot $killed_slot while CalculiX solved."

signal_all "$held" CONT >/dev/null
alive "$held" || die "The held neighbour's mesh container ended while held; see $(harness_log neighbour)."
say "Let the neighbour's mesh job $held_job go after $((SECONDS - held_since)) s."

wait "$harness" || die "$case_id failed after the kills; see $(harness_log case) and $case_out/results.md."
say "$case_id passed after the kills."
wait "$neighbour" || die "$neighbour_id, the neighbour, failed; see $(harness_log neighbour) and $neighbour_out/results.md."
say "$neighbour_id passed beside them."

# Nothing of a killed try is left: its container and its scratch volume (M24.16) are removed.
for c in "${mesh_kill[0]}" "${solve_kill[0]}"; do
  [ -z "$(docker ps -aq --filter "id=$c")" ] || die "The killed container $c was not removed."
done
for _ in $(seq 1 30); do
  left=$(docker volume ls -q --filter "label=clearfea.manager.host=$project" --filter "label=clearfea.job")
  [ -n "$left" ] || break
  sleep 1
done
[ -z "$left" ] || die "Scratch volumes of ended jobs are left: $left"

cookie=$(curl -fsS -D - -o /dev/null -H 'Content-Type: application/json' \
  -d '{"login":"alice","password":"alice-local"}' "http://127.0.0.1:$port/api/session" |
  sed -n 's/^[Ss]et-[Cc]ookie: \([^;]*\).*/\1/p' | head -n 1)
admin() { curl -fsS -H "Cookie: $cookie" "http://127.0.0.1:$port/api/admin/$1"; }
admin overview >"$out/overview.json" || die "Reading the Overview failed; see $out/api.log."
for job in "${mesh_kill[1]}" "${solve_kill[1]}" $(cut -d' ' -f2 "$beside" | sort -u); do
  admin "stats/jobs?job=$job" >"$out/tries-$job.json" || die "Reading the tries of job $job failed; see $out/api.log."
done
python3 - "$out" "$project" "${mesh_kill[1]}" "${solve_kill[1]}" <<'PY' || die "The tries do not hold; see the lines above and $out/tries-*.json."
import json, sys
from collections import Counter
from pathlib import Path

out, host, mesh_job, solve_job = Path(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4]
CLASSES = {"solve": {"standard", "quick"}}  # every other type runs in a Light slot
problems, per_class = [], Counter()

def tries(job):
    return sorted(json.loads((out / f"tries-{job}.json").read_text())["tries"], key=lambda t: t["attempt"])

def say(text):
    print(f"[kill-check] {text}")

seen = set()
for job in [mesh_job, solve_job] + [line.split()[1] for line in (out / "beside.txt").read_text().splitlines()]:
    if job in seen:
        continue
    seen.add(job)
    found = tries(job)
    for t in found:
        per_class[t["slotClass"]] += 1
        say(
            f"job {job} ({t['jobType']}) try {t['attempt']} in {t['workerId']} ({t['slotClass']}): "
            f"{t['status']} {t['failureCategory'] or ''} {t['failureCause'] or ''} signal {t['signal']}"
        )
        if t["slotClass"] not in CLASSES.get(t["jobType"], {"light"}):
            problems.append(f"job {job}'s try {t['attempt']} ran in a {t['slotClass']} slot, which does not take {t['jobType']} jobs")
    if not found:
        problems.append(f"job {job} has no tries")
        continue
    if job in (mesh_job, solve_job):
        first, last = found[0], found[-1]
        if not (
            len(found) >= 2
            and first["status"] == "failed"
            and first["failureCategory"] == "platform_fault"
            and first["failureCause"] == "container_exited"
            and first["signal"] == 9
            and last["status"] == "succeeded"
        ):
            problems.append(f"job {job} was killed, but its tries are not a killed try followed by a succeeded one")
    elif len(found) != 1 or found[0]["status"] != "succeeded":
        problems.append(f"job {job} ran beside a kill and did not finish on its one try")

hosts = json.loads((out / "overview.json").read_text()).get("hosts") or []
mine = [h for h in hosts if h.get("host") == host]
classes = {row.get("slotClass") for h in mine for row in (h.get("slots") or [])}
if classes != {"standard", "quick", "light"}:
    problems.append(f"the host {host} checked in with the classes {sorted(c for c in classes if c)}, not standard, quick and light")
say("tries by slot class: " + ", ".join(f"{c} {per_class[c]}" for c in ("standard", "quick", "light")))
for p in problems:
    say(f"Failed: {p}.")
sys.exit(1 if problems else 0)
PY
say "Passed: each killed job was queued again and finished in a slot of its class, and the jobs beside the kills finished on one try (tries in $out)."
