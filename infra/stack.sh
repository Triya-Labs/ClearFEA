# SPDX-License-Identifier: AGPL-3.0-or-later
# Sourced by infra/verify.sh and infra/e2e.sh: a fresh API (wrangler dev with its own empty local
# state, seeded test users) and a worker container pointed at it, both stopped when the script
# exits. It does not touch the state of `make dev`, which can keep running beside it.
# CLEARFEA_RUNNER=manager runs the compute manager instead of the worker, so every job runs in a
# container of its own as on the solver host (M12.1, ADR-107).
#
# The caller defines say() and die(), and sets:
#   port     the API's port, and port_var the variable that sets it (named when the port is taken)
#   project  the Compose project name of the worker container
#   state    an empty temporary folder for the API's local D1 and R2 (removed on exit)
#   out      the folder for api.log and worker.log
# then calls stack_checks, stack_start, and anything else it runs in the background is added to pids.
# stack_load_examples then loads the examples into the API's system space (M19.6a, ADR-181), and
# stack_load_cases the verification cases, after `make verify` has run them (M19.6d, ADR-196).

stack_checks() {
  [ -d node_modules ] || die "Dependencies are not installed. Run 'make install' first."
  command -v docker >/dev/null 2>&1 ||
    die "Docker is not installed. The worker runs in a container: install Docker and run the command again."
  docker info >/dev/null 2>&1 ||
    die "Cannot reach the Docker daemon. Start it (in the Claude Code cloud environment 'nohup dockerd > /tmp/dockerd.log 2>&1 &', see ADR-012), then run the command again."
  stack_port_free "$port" "$port_var"

  if [ ! -f apps/api/.dev.vars ]; then
    cp apps/api/.dev.vars.example apps/api/.dev.vars
    say "Created apps/api/.dev.vars from .dev.vars.example (local worker token)."
  fi
  grep -q '^SESSION_SECRET=' apps/api/.dev.vars ||
    die "apps/api/.dev.vars has no SESSION_SECRET line. Run 'make dev' once, or copy it from .dev.vars.example."
  grep -q '^ADMIN_EMAIL=alice@clearfea.test$' apps/api/.dev.vars ||
    die "apps/api/.dev.vars does not make alice the admin, which the tests expect. Run 'make dev' once, or add ADMIN_EMAIL=alice@clearfea.test."
  worker_token=$(sed -n 's/^WORKER_TOKEN=//p' apps/api/.dev.vars | tail -n 1)
  [ -n "$worker_token" ] || die "apps/api/.dev.vars has no WORKER_TOKEN line. Copy it from apps/api/.dev.vars.example."
}

# Fails if something already listens on port $1; $2 is the variable that chooses another.
stack_port_free() {
  if (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; then
    die "Port $1 is in use, probably by an earlier run of this command. Stop it, or set $2."
  fi
}

stack_start() {
  # The worker reaches the API on the host as `make dev`'s does (ADR-016): host networking
  # on Docker Engine for Linux, host.docker.internal on Docker Desktop.
  compose=(docker compose -p "$project" -f infra/docker-compose.yml)
  local api_for_worker="http://host.docker.internal:$port"
  if [ "$(uname -s)" = Linux ] && ! docker info --format '{{.OperatingSystem}}' 2>/dev/null | grep -q 'Docker Desktop'; then
    compose+=(-f infra/docker-compose.linux.yml)
    api_for_worker="http://127.0.0.1:$port"
  fi
  export CLEARFEA_API_URL="$api_for_worker" CLEARFEA_WORKER_TOKEN="$worker_token" CLEARFEA_WORKER_ID="$project-worker"
  runner=${CLEARFEA_RUNNER:-worker}
  case "$runner" in
    worker) ;;
    manager) compose+=(--profile manager) && export CLEARFEA_HOST_NAME="$project" ;;
    *) die "CLEARFEA_RUNNER must be worker or manager, not '$runner'." ;;
  esac
  CLEARFEA_COMMIT=$(git describe --always --dirty 2>/dev/null || true)
  export CLEARFEA_COMMIT

  set -m
  pids=()
  trap stack_stop EXIT
  trap 'exit 130' INT TERM

  local wrangler=(pnpm --silent --filter @clearfea/api exec wrangler)
  say "Preparing a fresh local database in $state."
  "${wrangler[@]}" d1 migrations apply DB --local --persist-to "$state" >"$out/api.log" 2>&1 ||
    die "Applying the migrations failed; see $out/api.log."
  "${wrangler[@]}" d1 execute DB --local --persist-to "$state" --file seed/test-users.sql >>"$out/api.log" 2>&1 ||
    die "Seeding the test users failed; see $out/api.log."
  # Every case and browser test runs as alice in one day, more runs than one user may start
  # (M11.3, ADR-112); the other queue limits stay as on the live site.
  "${wrangler[@]}" d1 execute DB --local --persist-to "$state" \
    --command "UPDATE settings SET value = 1000 WHERE name = 'runs_per_user_per_day'" >>"$out/api.log" 2>&1 ||
    die "Raising the daily run limit failed; see $out/api.log."
  # The lanes (SPEC 10.4, M23.2a, ADR-368) are widened the same way: this machine solves slower
  # than the host the lane settings are for, so no case is refused over the standard lane, no run
  # is stopped at a lane's stop time before its own stop limit (E-06 holds a run to that), and the
  # quick lane still takes the small runs.
  "${wrangler[@]}" d1 execute DB --local --persist-to "$state" \
    --command "UPDATE settings SET value = CASE name WHEN 'lane_quick_admit_seconds' THEN 600 ELSE 43200 END
               WHERE name IN ('lane_quick_admit_seconds', 'lane_quick_stop_seconds',
                              'lane_standard_admit_seconds', 'lane_standard_stop_seconds')" >>"$out/api.log" 2>&1 ||
    die "Widening the lanes failed; see $out/api.log."

  # A verification token of this run's own, so the examples loader can sign in as the system account
  # (ADR-174 item 5). The harness of `make verify` signs in with it as the verification account
  # (ADR-249); `make e2e`'s browser tests sign in as alice and bob.
  verify_token=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')

  say "Starting the API on :$port and the $runner container (logs in $out)."
  "${wrangler[@]}" dev --port "$port" --persist-to "$state" --var "VERIFY_TOKEN:$verify_token" \
    </dev/null >>"$out/api.log" 2>&1 &
  pids+=("$(jobs -p %%)")
  "${compose[@]}" up --build "$runner" </dev/null >"$out/worker.log" 2>&1 &
  local worker_pid
  worker_pid=$(jobs -p %%)
  pids+=("$worker_pid")

  # The first run builds the worker image, which takes minutes; a failed build ends it at once.
  say "Waiting for the $runner container (the first run builds its image)."
  until [ -n "$("${compose[@]}" ps --status running -q "$runner" 2>/dev/null)" ]; do
    kill -0 "$worker_pid" 2>/dev/null ||
      die "The worker did not start; see $out/worker.log. Behind a TLS-intercepting proxy, pass BUILD_CA (ADR-012)."
    sleep 2
  done

  for _ in $(seq 1 120); do
    curl -fsS -o /dev/null "http://127.0.0.1:$port/api/health" 2>/dev/null && return 0
    sleep 1
  done
  die "The API has not answered on :$port after two minutes; see $out/api.log."
}

# The examples of packages/spec/samples/manifest.json, loaded into the system space through the
# platform as a server holds them (SPEC 13.4), and beside them the verification cases named (case
# ids such as V-24, on their coarse mesh, without the harness's comparison); then a second load of
# each, which must find every definition unchanged and start nothing. Results in $out/examples and
# $out/examples-cases.
stack_load_examples() {
  local loader=(uv run --project ../worker --locked python -m harness.examples --api "http://127.0.0.1:$port")
  say "Loading the examples${1:+ and $*} into the system space (log in $out/examples.log)."
  (cd verification && CLEARFEA_VERIFY_TOKEN="$verify_token" "${loader[@]}" --out "$out/examples") \
    >"$out/examples.log" 2>&1 || die "Loading the examples failed; the table is in $out/examples.log."
  if [ $# -gt 0 ]; then
    (cd verification && CLEARFEA_VERIFY_TOKEN="$verify_token" "${loader[@]}" --out "$out/examples-cases" "$@") \
      >>"$out/examples.log" 2>&1 || die "Loading the cases $* failed; the table is in $out/examples.log."
  fi
  (cd verification && CLEARFEA_VERIFY_TOKEN="$verify_token" "${loader[@]}" --expect-unchanged --out "$out/examples-again") \
    >>"$out/examples.log" 2>&1 || die "A second load of the unchanged examples did something; see $out/examples.log."
  if [ $# -gt 0 ]; then
    (cd verification && CLEARFEA_VERIFY_TOKEN="$verify_token" "${loader[@]}" --expect-unchanged --out "$out/examples-cases-again" "$@") \
      >>"$out/examples.log" 2>&1 || die "A second load of the unchanged cases $* did something; see $out/examples.log."
  fi
  sed -n '/^| Definition/,/stored run of this definition\./p' "$out/examples/results.md"
  if [ $# -gt 0 ]; then
    sed -n '/^| Definition/,/stored run of this definition\./p' "$out/examples-cases/results.md"
  fi
}

# The verification cases named (case ids such as V-01, or V, A and B for every case of a set), loaded
# into the system space on their coarse mesh, each stored run with its report, after the harness
# has run the same cases on this server; each case's differences must equal the harness's
# ($out/results.json). Results in $out/cases.
stack_load_cases() {
  local loader=(uv run --project ../worker --locked python -m harness.examples --api "http://127.0.0.1:$port")
  say "Loading the cases into the system space (log in $out/cases.log)."
  (cd verification && CLEARFEA_VERIFY_TOKEN="$verify_token" "${loader[@]}" --compare "$out/results.json" --out "$out/cases" "$@") \
    >"$out/cases.log" 2>&1 || die "Loading the cases failed; the table is in $out/cases.log."
  sed -n '/^| Definition/,/stored run of this definition\./p' "$out/cases/results.md"
}

stack_stop() {
  trap - EXIT INT TERM
  {
    for pid in "${pids[@]}"; do kill -TERM -- "-$pid" || true; done
    "${compose[@]}" down >/dev/null || true
    # The manager's job containers and their scratch volumes are not the Compose project's.
    if [ "${runner:-worker}" = manager ]; then
      docker ps -aq --filter "label=clearfea.manager.host=$project" | xargs -r docker rm -f >/dev/null || true
      docker volume ls -q --filter "label=clearfea.manager.host=$project" | xargs -r docker volume rm >/dev/null || true
      # ... nor are the file systems it made for their scratch, with their loop devices (M24.16).
      docker run --rm --user root -v /var/run/docker.sock:/var/run/docker.sock clearfea-worker \
        scratch-clear "$project" >/dev/null || true
    fi
    wait || true
  } 2>/dev/null
  rm -rf "$state"
}
