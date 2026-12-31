#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# The solver VPS's image updater (M12.5, ADR-110, ADR-131). Run every 5 minutes by
# clearfea-image-update.timer, once by bootstrap.sh, and by hand at any time:
#
#   update-image.sh
#
# It asks the API which worker image to run (GET /internal/worker-image: the deployed one, or
# CLEARFEA_IMAGE_PIN from manager.env to roll back). When that image is not loaded yet it
# downloads its archive (a compressed `docker save` the deploy stored in R2), checks its size and
# SHA-256, loads it and points clearfea-worker:current at it. Each job starts a fresh container of
# clearfea-worker:current, so the next job runs the new image and a running job is not touched.
# The manager itself runs from the same image: it is started when it is enabled but not running
# (the first image after bootstrap.sh), and restarted onto a new image once it has no job in hand
# (a restart would not stop a job, ADR-121 item 5, but the job's statistics so far would be
# lost), so it may lag behind while jobs run back to back. A job is in hand from its container's
# creation to its removal, which the manager does only once it has reported the job: while the
# downloads are written into it, while it runs, and while its outputs are uploaded after it has
# ended (M24.43, ADR-428). A restart in that last part waited for the uploads only so long, and
# then cut them. In the same way it restarts the manager once no job is in hand when the
# environment file or the manager's unit is newer than the running manager (M24.19, ADR-373):
# bootstrap.sh run again with a changed value, or an edit by hand.
#
# Settings come from the manager's environment file (CLEARFEA_ENV_FILE, default
# /etc/clearfea/manager.env). The worker token and the Access pair never go on a command line,
# where every user of the host and anything that records processes' command lines could read
# them (M24.20, ADR-371): curl reads them from a header file (`-H @file`) in a folder of mode
# 0700 that this script removes when it ends, on an error or a signal too, and no other program
# it starts is given them. Needs curl 7.55 or later, jq, sha256sum and docker. Exits 0 when the right image
# is loaded or nothing is published yet, 1 on any error, which the timer's next run retries.
set -euo pipefail

ENV_FILE=${CLEARFEA_ENV_FILE:-/etc/clearfea/manager.env}
MANAGER_UNIT=${CLEARFEA_MANAGER_UNIT:-/etc/systemd/system/clearfea-manager.service}
WORK_DIR=${CLEARFEA_IMAGE_DIR:-/var/lib/clearfea/images}
REPOSITORY=clearfea-worker
CURRENT=$REPOSITORY:current
MANAGER=clearfea-manager
HOST_LABEL=clearfea.manager.host
USER_AGENT="ClearFEA-image-updater/1.0 (+https://github.com/Triya-Labs/ClearFEA)"

die() {
  echo "update-image: $*" >&2
  exit 1
}

# The value of NAME in the environment file (the last line that sets it), as Docker reads it.
setting() {
  grep -E "^$1=" "$ENV_FILE" | tail -n 1 | cut -d= -f2- || true
}

# Whether the manager's environment file or its unit changed after the running manager started
# (bootstrap.sh run again with a new value, or an edit by hand), to the second.
settings_newer() {
  local started since file
  started=$(docker inspect --format '{{.State.StartedAt}}' "$MANAGER" 2>/dev/null) || return 1
  # In nanoseconds: to the second, a file saved in the second the manager started would never
  # move it.
  since=$(date -d "$started" +%s%N 2>/dev/null) || return 1
  for file in "$ENV_FILE" "$MANAGER_UNIT"; do
    if [ -f "$file" ] && [ "$(date -r "$file" +%s%N)" -gt "$since" ]; then return 0; fi
  done
  return 1
}

image_id() {
  docker image inspect --format '{{.Id}}' "$1" 2>/dev/null || true
}

# How long an ended job container that the manager has not removed holds the manager's move: the
# hour a job's upload links stay valid after its stop limit, past which no upload can succeed.
# One older than that is one the manager failed to remove, which the next manager clears up.
ENDED_HOLD_SECONDS=3600

# Whether the manager has a job in hand (M24.43, ADR-428): any container of a job, running or
# not, until the manager removes it once it has reported the job. A created one is being given
# its downloads, an ended one is having its outputs uploaded. Says why one is left out.
jobs_in_hand() {
  local containers container facts status finished created ended now
  # Docker not answering is no sign that nothing is in hand.
  containers=$(docker ps --all --quiet --filter "label=$HOST_LABEL") || return 0
  now=$(date +%s)
  for container in $containers; do
    # Removed since it was listed: its job is reported.
    if ! facts=$(docker inspect --format '{{.State.Status}} {{.State.FinishedAt}} {{.Created}}' \
      "$container" 2>&1); then
      # Removed since it was listed: its job is reported. Any other failure is no answer.
      case "$facts" in *"No such"*) continue ;; esac
      return 0
    fi
    read -r status finished created <<<"$facts"
    case "$status" in
      # A removal that hangs is held to the hour as an ended container is.
      running | paused | restarting) return 0 ;;
    esac
    # A created container never finished: Docker's FinishedAt is then the year 1.
    finished=$(date -d "$finished" +%s 2>/dev/null) || finished=0
    created=$(date -d "$created" +%s 2>/dev/null) || created=0
    ended=$((finished > created ? finished : created))
    if [ $((now - ended)) -lt "$ENDED_HOLD_SECONDS" ]; then return 0; fi
    echo "update-image: the job container $container ended over an hour ago and was not removed; the next manager clears it up"
  done
  return 1
}

[ -r "$ENV_FILE" ] || die "Cannot read $ENV_FILE. Run bootstrap.sh first (docs/DEPLOYMENT.md section 4.3)."
API_URL=$(setting CLEARFEA_API_URL)
API_URL=${API_URL%/}
TOKEN=$(setting CLEARFEA_WORKER_TOKEN)
ACCESS_ID=$(setting CLEARFEA_ACCESS_CLIENT_ID)
ACCESS_SECRET=$(setting CLEARFEA_ACCESS_CLIENT_SECRET)
PIN=$(setting CLEARFEA_IMAGE_PIN)
[ -n "$API_URL" ] || die "CLEARFEA_API_URL is not set in $ENV_FILE."
[ -n "$TOKEN" ] || die "CLEARFEA_WORKER_TOKEN is not set in $ENV_FILE. Set it to the WORKER_TOKEN secret (docs/DEPLOYMENT.md section 3)."

# One run at a time: the timer and a run by hand could otherwise load the same archive twice.
# The timer's runs leave it to a run already going; bootstrap.sh sets CLEARFEA_IMAGE_WAIT=1 and
# waits for it, since enabling the timer starts a run at once that may be downloading the image.
mkdir -p "$WORK_DIR"
exec 9>"$WORK_DIR/.lock"
if ! flock -n 9; then
  if [ "${CLEARFEA_IMAGE_WAIT:-}" != 1 ]; then
    echo "update-image: another update is running; leaving it to that one."
    exit 0
  fi
  echo "update-image: waiting for the update already running (it may be downloading the image)"
  flock 9
fi

# The API's headers, in a file only root can read -------------------------------------------------
# A folder of a run that was killed outright (SIGKILL) is removed by the next run, under the lock.
rm -rf "$WORK_DIR"/.run.*
umask 077
RUN_DIR=$(mktemp -d "$WORK_DIR/.run.XXXXXXXX")
trap 'rm -rf "$RUN_DIR"' EXIT
trap 'exit 1' HUP INT TERM
HEADERS=$RUN_DIR/headers
# printf is the shell's own: the values never reach another program's arguments.
{
  printf 'Authorization: Bearer %s\n' "$TOKEN"
  if [ -n "$ACCESS_ID" ] && [ -n "$ACCESS_SECRET" ]; then
    printf 'CF-Access-Client-Id: %s\nCF-Access-Client-Secret: %s\n' "$ACCESS_ID" "$ACCESS_SECRET"
  fi
} >"$HEADERS"
unset TOKEN ACCESS_ID ACCESS_SECRET
API_HEADERS=(-A "$USER_AGENT" -H "@$HEADERS")

# Which image to run --------------------------------------------------------------------------
query=""
[ -z "$PIN" ] || query="?tag=$PIN"
answer=$RUN_DIR/answer
status=$(curl -sS --max-time 60 "${API_HEADERS[@]}" -o "$answer" -w '%{http_code} %{content_type}' \
  "$API_URL/internal/worker-image$query") || die "Cannot reach $API_URL. Check the VPS's network."
case "$status" in
  200\ application/json*) ;;
  404\ application/json*)
    if [ -z "$PIN" ]; then
      echo "update-image: no worker image to load yet: $(jq -r '.error // empty' "$answer")"
      exit 0
    fi
    die "the pinned image $PIN cannot be loaded: $(jq -r '.error // empty' "$answer") Clear or correct CLEARFEA_IMAGE_PIN in $ENV_FILE."
    ;;
  401\ *) die "the API refused the worker token. Check CLEARFEA_WORKER_TOKEN in $ENV_FILE against the WORKER_TOKEN secret." ;;
  *json*) die "the API answered $status: $(jq -r '.error // empty' "$answer")" ;;
  *) die "the API answered $status, not JSON: Cloudflare Access probably stopped the request. Check CLEARFEA_ACCESS_CLIENT_ID and CLEARFEA_ACCESS_CLIENT_SECRET in $ENV_FILE (docs/DEPLOYMENT.md section 1.8)." ;;
esac
TAG=$(jq -r .tag "$answer")
BYTES=$(jq -r .bytes "$answer")
SHA256=$(jq -r .sha256 "$answer")
URL=$(jq -r .url "$answer")
[[ $TAG =~ ^src-[0-9a-f]{20}$ ]] || die "the API named an image tag that is not one: $TAG"
IMAGE=$REPOSITORY:$TAG

# Load it, unless it already is ---------------------------------------------------------------
if [ -z "$(image_id "$IMAGE")" ]; then
  archive=$WORK_DIR/$TAG.tar.gz
  rm -f "$WORK_DIR"/*.tar.gz
  # The archive, then the loaded image, which is about three times its size.
  free=$(df --output=avail -B1 "$WORK_DIR" | tail -n 1)
  [ "$free" -gt $((BYTES * 4)) ] || die "only $((free / 1024 ** 3)) GiB free in $WORK_DIR, too little to download and load a $((BYTES / 1024 ** 2)) MiB archive. Free space on the VPS (docs/DEPLOYMENT.md section 7.5)."
  echo "update-image: downloading $IMAGE ($((BYTES / 1024 ** 2)) MiB)"
  # The worker token goes only to the API, never to the presigned R2 link.
  download_headers=(-A "$USER_AGENT")
  [ "${URL#"$API_URL"/}" = "$URL" ] || download_headers=("${API_HEADERS[@]}")
  curl -fsS --retry 3 --retry-all-errors --max-time 21600 "${download_headers[@]}" -o "$archive" "$URL" ||
    die "the download of $IMAGE failed; the next run tries again."
  size=$(stat -c %s "$archive")
  [ "$size" = "$BYTES" ] || die "the archive of $IMAGE has $size bytes, not the $BYTES the API named; the next run downloads it again."
  echo "$SHA256  $archive" | sha256sum --check --quiet - ||
    die "the archive of $IMAGE does not have the SHA-256 the deploy recorded; the next run downloads it again."
  docker load --quiet --input "$archive"
  rm -f "$archive"
  [ -n "$(image_id "$IMAGE")" ] || die "the archive did not hold $IMAGE."
  echo "update-image: loaded $IMAGE"
fi

# Point current at it, and drop the images no container uses -----------------------------------
if [ "$(image_id "$IMAGE")" != "$(image_id "$CURRENT")" ]; then
  docker tag "$IMAGE" "$CURRENT"
  echo "update-image: $CURRENT is now $TAG; the next job runs it"
fi
for old in $(docker image ls --format '{{.Repository}}:{{.Tag}}' "$REPOSITORY" | grep -v -e ":current$" -e ":$TAG$" || true); do
  # Refused while a container still runs it; a later run removes it.
  if docker image rm "$old" >/dev/null 2>&1; then echo "update-image: removed $old"; fi
done
docker image prune --force >/dev/null

# Move the manager onto it once no job is in hand -----------------------------------------------
manager_image=$(docker inspect --format '{{.Image}}' "$MANAGER" 2>/dev/null || true)
if [ -z "$manager_image" ]; then
  # Not running: bootstrap.sh enables it before there may be an image to start it from.
  if systemctl is-enabled --quiet "$MANAGER" 2>/dev/null; then
    echo "update-image: starting the manager on $TAG"
    systemctl start "$MANAGER"
  fi
else
  moves=""
  if [ "$manager_image" != "$(image_id "$CURRENT")" ]; then
    moves="to $TAG"
  elif settings_newer; then
    moves="onto the settings or unit that changed after it started"
  fi
  if [ -z "$moves" ]; then
    :
  elif ! jobs_in_hand; then
    echo "update-image: restarting the manager $moves"
    systemctl try-restart "$MANAGER"
  else
    echo "update-image: the manager moves $moves once its jobs have ended and their outputs are uploaded"
  fi
fi
