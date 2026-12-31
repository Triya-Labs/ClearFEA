#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Sets up a solver host (M12.5, ADR-106, ADR-110; unattended since M24.19, ADR-373): run as root
# on a fresh VPS or server with Ubuntu 24.04 or 22.04 LTS, from a copy of this folder
# (docs/DEPLOYMENT.md section 4.3), in either of two ways:
#
#   bash bootstrap.sh
#       in an SSH session: it asks for each value it still needs (your site's address, the worker
#       token and the Access pair), and nothing shows while you paste a secret.
#
#   CLEARFEA_API_URL=https://fea.example.com CLEARFEA_WORKER_TOKEN=... \
#     CLEARFEA_ACCESS_CLIENT_ID=... CLEARFEA_ACCESS_CLIENT_SECRET=... bash bootstrap.sh
#       with no one at a terminal: every value comes from the environment it is run in. Any other
#       setting manager.env.example names (such as CLEARFEA_SLOT_TABLE) may be given the same way.
#       CLEARFEA_NO_ACCESS=1 for a site that is not behind Cloudflare Access.
#
# A value given replaces the environment file's, so a run can change a token; a value not given
# keeps the file's. Without a terminal it asks nothing: when a value it needs is in neither, it
# ends with exit code 2 and the names of the missing values before it changes anything. A secret
# is never written to its output and never passed as an argument to a program it starts.
#
# It updates the system and turns on automatic security updates, allows SSH by key only, closes
# every port but SSH, installs gVisor's runsc at a pinned release and Docker from their own
# packages, writes the manager's environment file, installs the image updater and the systemd
# units, and has the updater load the worker image the API names and start the compute manager.
# Running it again is safe, and is how an updated copy of this folder is installed: it changes
# only what differs and says for each step what it did or left and why. Docker is restarted only
# when its settings file changes, the daemons are reloaded only when a unit changed, and the
# manager is restarted (by the updater, which this script runs) only when its settings, its unit
# or its image changed, and never while a job runs.
#
# It never creates, orders or restarts a VPS (the maintainer, 2026-10-22).
set -euo pipefail

# The shell's own words only, up to the point where the values given are taken.
case "${BASH_SOURCE[0]}" in
  */*) HERE=${BASH_SOURCE[0]%/*} ;;
  *) HERE=. ;;
esac
HERE=$(cd "$HERE" && pwd)
# Every path the script writes is under this root: / on a host, a scratch folder in the tests
# (worker/tests/test_host_setup.py).
ROOT=${CLEARFEA_SETUP_ROOT:-}
ENV_DIR=$ROOT/etc/clearfea
ENV_FILE=$ENV_DIR/manager.env
LIB_DIR=$ROOT/usr/local/lib/clearfea
UNIT_DIR=$ROOT/etc/systemd/system
IMAGE_DIR=$ROOT/var/lib/clearfea/images
UNITS=(clearfea-manager.service clearfea-image-update.service clearfea-image-update.timer)
MANAGER=clearfea-manager
# gVisor, the runtime the Light slots' jobs run under (M24.18, ADR-367): the release installed,
# from gVisor's own package repository for that release alone, and the fingerprint of the key
# its packages are signed with. A new release is a change to these two lines and a run of the
# sandbox check (docs/SECURITY.md section 7).
GVISOR_RELEASE=20261214
GVISOR_KEY_FINGERPRINT=6F1DF85E3A71C24918E727D56FC6D554E32BD943
# The values the manager cannot run without; the Access pair too unless CLEARFEA_NO_ACCESS=1.
SECRET_NAMES=(CLEARFEA_WORKER_TOKEN CLEARFEA_ACCESS_CLIENT_ID CLEARFEA_ACCESS_CLIENT_SECRET)
# The script's own options, read from the environment and never written to the file.
OPTIONS=(CLEARFEA_NO_ACCESS CLEARFEA_ANY_OS CLEARFEA_SETUP_ROOT CLEARFEA_IMAGE_WAIT
  CLEARFEA_ENV_FILE CLEARFEA_IMAGE_DIR CLEARFEA_MANAGER_UNIT)

step() { printf '\n== %s\n' "$*"; }
say() { printf '   %s\n' "$*"; }
die() {
  echo "bootstrap: $*" >&2
  exit 1
}
# A path as it is on the host, for the messages.
shown() { printf '%s' "${1#"$ROOT"}"; }

# Writes standard input to DEST with MODE when its text differs from DEST's. Says which, and
# returns 0 when it wrote, 1 when DEST already held that text. The text never reaches a program's
# arguments: cat reads it from its standard input.
put() {
  local dest=$1 mode=$2 tmp
  # A caller's `|| true` turns set -e off in here, so every failure is caught by hand.
  mkdir -p "${dest%/*}" || die "cannot make the folder of $(shown "$dest")."
  tmp=$(mktemp "${dest%/*}/.clearfea.XXXXXX") || die "cannot write beside $(shown "$dest")."
  cat >"$tmp" || {
    rm -f "$tmp"
    die "cannot write beside $(shown "$dest")."
  }
  if [ -f "$dest" ] && cmp -s "$tmp" "$dest"; then
    rm -f "$tmp"
    chmod "$mode" "$dest" || die "cannot set the mode of $(shown "$dest")."
    say "$(shown "$dest"): unchanged"
    return 1
  fi
  if ! chmod "$mode" "$tmp" || ! mv "$tmp" "$dest"; then
    rm -f "$tmp"
    die "cannot write $(shown "$dest")."
  fi
  say "$(shown "$dest"): written"
  return 0
}

# The values given in the environment, taken first ----------------------------------------------
# Before any program starts, so that none inherits a value: the script keeps its own copy. Every
# name manager.env.example sets or shows commented out is a setting that may be given.
for file in update-image.sh manager.env.example "${UNITS[@]}"; do
  [ -f "$HERE/$file" ] || die "$file is missing beside this script; copy the whole infra/vps folder."
done
NAMES=()
declare -A KNOWN=() GIVEN=() IN_FILE=() SET=()
while IFS= read -r line || [ -n "$line" ]; do
  if [[ $line =~ ^#?\ ?(CLEARFEA_[A-Z0-9_]+)= ]] && [ -z "${KNOWN[${BASH_REMATCH[1]}]+set}" ]; then
    KNOWN[${BASH_REMATCH[1]}]=1
    NAMES+=("${BASH_REMATCH[1]}")
  fi
done <"$HERE/manager.env.example"
for name in "${NAMES[@]}"; do
  if [ -n "${!name+set}" ]; then GIVEN[$name]=${!name}; fi
done
for name in "${NAMES[@]}"; do unset "$name"; done
ignored=()
for name in $(compgen -v CLEARFEA_ || true); do
  [[ " ${OPTIONS[*]} " == *" $name "* ]] || ignored+=("$name")
done
# A name the template does not hold may still carry a secret (a misspelt CLEARFEA_WORKER_TOKN):
# it is named below as left out, and no program the script starts inherits it either.
for name in "${ignored[@]}"; do unset "$name"; done

[ "$(id -u)" = 0 ] || die "run it as root (ssh root@<the VPS's IP>, or sudo -E bash bootstrap.sh to keep the values you give in the environment)."
# shellcheck source=/dev/null # the host's own file
. "$ROOT/etc/os-release"
case "${ID:-} ${VERSION_ID:-}" in
  "ubuntu 24.04" | "ubuntu 22.04") echo "${PRETTY_NAME:-Ubuntu ${VERSION_ID}}" ;;
  *)
    [ "${CLEARFEA_ANY_OS:-}" = 1 ] ||
      die "this is ${PRETTY_NAME:-an unknown system}; the script is written for Ubuntu 24.04 and 22.04 LTS. Reinstall the server with Ubuntu 24.04 in your provider's control panel (it erases the server, which holds nothing of record), or set CLEARFEA_ANY_OS=1 to try anyway."
    ;;
esac

# The manager's settings, checked before anything on the host changes ----------------------------
if [ -f "$ENV_FILE" ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    if [[ $line =~ ^([A-Z0-9_]+)=(.*)$ ]]; then IN_FILE[${BASH_REMATCH[1]}]=${BASH_REMATCH[2]}; fi
  done <"$ENV_FILE"
fi

is_secret() { [[ " ${SECRET_NAMES[*]} " == *" $1 "* ]]; }
# What a value of NAME becomes, as a typed one always has: no whitespace in the address and the
# secrets (a paste can bring a carriage return or spaces along, which the API would refuse), and
# no slash at the end of the address.
cleaned() {
  local name=$1 value=$2
  case "$name" in
    CLEARFEA_API_URL | CLEARFEA_WORKER_TOKEN | CLEARFEA_ACCESS_CLIENT_ID | CLEARFEA_ACCESS_CLIENT_SECRET)
      value=${value//[[:space:]]/}
      ;;
  esac
  [ "$name" != CLEARFEA_API_URL ] || value=${value%/}
  printf '%s' "$value"
}
url_problem() {
  [[ $1 =~ ^https://[^/]+$ ]] ||
    printf "the site's address must start with https:// and have no path, such as https://fea.example.com; got '%s'." "$1"
}

problems=()
for name in "${!GIVEN[@]}"; do
  value=$(cleaned "$name" "${GIVEN[$name]}")
  if [[ $value == *$'\n'* || $value == *$'\r'* ]]; then
    problems+=("$name holds a line break; the environment file takes one line for each setting.")
  elif [ "$name" = CLEARFEA_API_URL ] && [ -n "$value" ] && [ -n "$(url_problem "$value")" ]; then
    problems+=("$(url_problem "$value")")
  fi
  SET[$name]=$value
done
needed=(CLEARFEA_API_URL CLEARFEA_WORKER_TOKEN)
access_needed=0
if [ "${CLEARFEA_NO_ACCESS:-}" != 1 ]; then
  access_needed=1
else
  # Not needed, but both or neither.
  for pair in "CLEARFEA_ACCESS_CLIENT_ID CLEARFEA_ACCESS_CLIENT_SECRET" "CLEARFEA_ACCESS_CLIENT_SECRET CLEARFEA_ACCESS_CLIENT_ID"; do
    read -r one other <<<"$pair"
    if [ -n "${SET[$one]-${IN_FILE[$one]-}}" ] && [ -z "${SET[$other]-${IN_FILE[$other]-}}" ]; then
      needed+=("$other")
    fi
  done
fi
[ "$access_needed" = 0 ] || needed+=(CLEARFEA_ACCESS_CLIENT_ID CLEARFEA_ACCESS_CLIENT_SECRET)
missing=()
for name in "${needed[@]}"; do
  [ -n "${SET[$name]-${IN_FILE[$name]-}}" ] || missing+=("$name")
done
if [ "${#problems[@]}" -gt 0 ]; then
  for problem in "${problems[@]}"; do echo "bootstrap: $problem" >&2; done
  echo "bootstrap: nothing on this host was changed." >&2
  exit 2
fi

asked=()
if [ "${#missing[@]}" -gt 0 ]; then
  if ! [ -t 0 ]; then
    {
      echo "bootstrap: these values are in neither the environment nor $(shown "$ENV_FILE"): ${missing[*]}"
      echo "bootstrap: give them in the environment (NAME=value bash bootstrap.sh, docs/DEPLOYMENT.md section 4.3), or run the script in an SSH session to be asked for them."
      [ "$access_needed" = 0 ] || [[ " ${missing[*]} " != *" CLEARFEA_ACCESS_CLIENT_ID "* ]] ||
        echo "bootstrap: for a site that is not behind Cloudflare Access, give CLEARFEA_NO_ACCESS=1 instead of the Access pair."
      echo "bootstrap: nothing on this host was changed."
    } >&2
    exit 2
  fi
  for name in "${missing[@]}"; do
    case "$name" in
      CLEARFEA_API_URL)
        # Not a secret, so it shows as you type.
        read -r -p "Your site's address, such as https://fea.example.com (docs/DEPLOYMENT.md section 4.2): " value
        value=$(cleaned "$name" "$value")
        problem=$(url_problem "$value")
        [ -z "$problem" ] || die "$problem"
        ;;
      CLEARFEA_WORKER_TOKEN) what="The WORKER_TOKEN secret (docs/DEPLOYMENT.md section 3; nothing shows as you paste)" ;;
      CLEARFEA_ACCESS_CLIENT_ID) what="The Access service token's Client ID, ending in .access (section 1.8)" ;;
      CLEARFEA_ACCESS_CLIENT_SECRET) what="The Access service token's Client Secret (section 1.8)" ;;
    esac
    if is_secret "$name"; then
      read -r -s -p "$what: " value
      echo >&2
      value=$(cleaned "$name" "$value")
    fi
    [ -n "$value" ] || die "$name cannot be empty."
    SET[$name]=$value
    asked+=("$name")
  done
fi

export DEBIAN_FRONTEND=noninteractive
step "The values"
given_names=()
for name in "${NAMES[@]}"; do [ -z "${GIVEN[$name]+set}" ] || given_names+=("$name"); done
say "From the environment: ${given_names[*]:-none}."
[ "${#asked[@]}" = 0 ] || say "Asked for: ${asked[*]}."
if [ -f "$ENV_FILE" ]; then
  say "Every other setting keeps its value in $(shown "$ENV_FILE")."
else
  say "Every other setting takes its value in manager.env.example."
fi
[ "${#ignored[@]}" = 0 ] ||
  say "Not settings of manager.env.example, so left out: ${ignored[*]}."
if [ "$access_needed" = 0 ]; then
  say "No Access service token is needed: CLEARFEA_NO_ACCESS=1, for a site that is not behind Cloudflare Access."
fi

step "System updates"
# With no one at a terminal: finish what an earlier run stopped in, and keep a settings file a
# package update would otherwise ask about (dpkg asks on the terminal, and fails without one).
APT_KEEP=(-o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold)
dpkg --configure -a
apt-get update -q
apt-get upgrade -y -q "${APT_KEEP[@]}"
apt-get install -y -q "${APT_KEEP[@]}" ca-certificates curl jq gnupg ufw unattended-upgrades
# Security updates install themselves every day. The VPS never reboots by itself, since that
# would stop a running solve; reboot by hand when the login message asks for it.
put "$ROOT/etc/apt/apt.conf.d/20auto-upgrades" 0644 <<'EOF' || true
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
put "$ROOT/etc/apt/apt.conf.d/52clearfea-unattended" 0644 <<'EOF' || true
Unattended-Upgrade::Automatic-Reboot "false";
EOF

step "SSH by key only"
# Only once a key is there to log in with, so this never locks you out.
if [ -s "$ROOT/root/.ssh/authorized_keys" ] || compgen -G "$ROOT/home/*/.ssh/authorized_keys" >/dev/null; then
  # sshd takes the first value it reads; files in sshd_config.d are read in name order, so this
  # one wins over the image's own (for example 50-cloud-init.conf).
  SSHD_CONF=$ROOT/etc/ssh/sshd_config.d/10-clearfea.conf
  mkdir -p "${SSHD_CONF%/*}"
  if put "$SSHD_CONF" 0644 <<'EOF'; then
# Written by ClearFEA's infra/vps/bootstrap.sh: SSH by key only.
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
EOF
    # sshd -t wants its privilege separation folder, which a socket-activated sshd (Ubuntu 24.04)
    # makes only at its first login.
    install -d -m 0755 "$ROOT/run/sshd"
    sshd -t || {
      rm -f "$SSHD_CONF"
      die "sshd refused its settings with this file, so it was taken out again; the message above says why."
    }
    # On Ubuntu 24.04 sshd is started by ssh.socket at the first login, so before anyone has
    # logged in (a set-up from user data) ssh.service is not running and a reload fails; it reads
    # the file when it starts.
    systemctl try-reload-or-restart ssh
    say "Password logins are now off; log in with your SSH key. sshd reloaded, or reads it when it starts."
  else
    say "Password logins were already off (the file is as this script writes it); sshd not reloaded."
  fi
else
  echo "WARNING: no SSH key is installed for root or any user, so password logins stay on." >&2
  echo "Add your public key to /root/.ssh/authorized_keys and run this script again." >&2
fi

step "Firewall: SSH in, everything out"
# The manager only calls out to the API and R2; nothing on the internet calls into the VPS. A
# firewall your provider keeps in front of the server is its own, and this step does not see it.
firewall=$(ufw status verbose 2>/dev/null || true)
if [[ $firewall == *"Status: active"* && $firewall == *"deny (incoming)"* &&
  $firewall == *"allow (outgoing)"* && $firewall =~ OpenSSH[[:space:]]+ALLOW\ IN ]]; then
  say "ufw is already on, denying what comes in but SSH and allowing what goes out; nothing changed. Any other rule it has is kept."
else
  # SSH allowed first: on a ufw already on, the deny takes effect at once.
  ufw allow OpenSSH
  ufw default deny incoming
  ufw default allow outgoing
  ufw --force enable
  say "ufw now denies what comes in but SSH and allows what goes out. Any other rule it had is kept."
fi

step "gVisor (runsc), the Light slots' runtime"
# The key is checked against its fingerprint before apt trusts it; apt then checks every package
# against the key. The repository's suite is the release itself, so an update never moves it.
# A failure here is said and leaves gVisor out, so a new host is still set up: the manager then
# runs the Light slots under Docker's default and its log says so (docs/DEPLOYMENT.md 4.3).
runsc_version() {
  local status
  # shellcheck disable=SC2016 # dpkg-query's own format, not the shell's
  status=$(dpkg-query -W -f='${db:Status-Abbrev}${Version}' runsc 2>/dev/null) || true
  # Installed and configured ("ii"): a package removed with its settings kept ("rc") or left
  # half-installed by a run that stopped still has a version, and no working runsc.
  [[ $status != "ii "* ]] || printf '%s' "${status#"ii "}"
}
install_gvisor() {
  local key keys fingerprint
  install -m 0755 -d "$ROOT/etc/apt/keyrings"
  key=$(mktemp)
  curl -fsSL https://gvisor.dev/archive.key -o "$key" || return 1
  keys=$(gpg --show-keys --with-colons "$key" | awk -F: '$1 == "pub"' | wc -l)
  fingerprint=$(gpg --show-keys --with-colons "$key" | awk -F: '$1 == "fpr" { print $10; exit }')
  if [ "$keys" != 1 ] || [ "$fingerprint" != "$GVISOR_KEY_FINGERPRINT" ]; then
    echo "bootstrap: gVisor's key at https://gvisor.dev/archive.key has the fingerprint ${fingerprint:-none} ($keys keys), not $GVISOR_KEY_FINGERPRINT. Check gVisor's install page before changing the fingerprint in this script." >&2
    rm -f "$key"
    return 1
  fi
  gpg --dearmor --yes -o "$ROOT/etc/apt/keyrings/gvisor.gpg" "$key" || return 1
  rm -f "$key"
  chmod a+r "$ROOT/etc/apt/keyrings/gvisor.gpg"
  put "$ROOT/etc/apt/sources.list.d/gvisor.list" 0644 <<EOF || true
deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/gvisor.gpg] https://storage.googleapis.com/gvisor/releases $GVISOR_RELEASE main
EOF
  apt-get update -q || return 1
  apt-get install -y -q --allow-downgrades "runsc=$GVISOR_RELEASE.0" || return 1
  runsc --version | head -n 1
}
if [ "$(runsc_version)" = "$GVISOR_RELEASE.0" ]; then
  say "runsc is already installed at the release this script names ($GVISOR_RELEASE.0); nothing changed."
elif install_gvisor; then
  say "runsc $GVISOR_RELEASE.0 installed."
else
  # Its repository is taken out again: apt-get update fails (exit 100) while a source answers
  # 404 or is not signed by its key, which would stop the Docker step below and every later run
  # at its first apt-get update.
  rm -f "$ROOT/etc/apt/sources.list.d/gvisor.list" "$ROOT/etc/apt/keyrings/gvisor.gpg"
  echo "bootstrap: gVisor was NOT installed; the Light slots will run under Docker's default. Run this script again once the message above is dealt with." >&2
fi
RUNTIMES=''
if [ -n "$(runsc_version)" ]; then
  RUNTIMES=',
  "runtimes": { "runsc": { "path": "/usr/bin/runsc" } }'
fi

step "Docker"
# shellcheck disable=SC2016 # dpkg-query's own format, not the shell's
if [[ $(dpkg-query -W -f='${db:Status-Abbrev}' docker-ce 2>/dev/null || true) == "ii "* ]]; then
  say "Docker is installed from Docker's own packages; kept as it is (the system updates above upgrade it as any package)."
else
  install -m 0755 -d "$ROOT/etc/apt/keyrings"
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o "$ROOT/etc/apt/keyrings/docker.asc"
  chmod a+r "$ROOT/etc/apt/keyrings/docker.asc"
  put "$ROOT/etc/apt/sources.list.d/docker.list" 0644 <<EOF || true
deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME:-noble} stable
EOF
  apt-get update -q
  apt-get install -y -q docker-ce docker-ce-cli containerd.io
  say "Docker installed from Docker's own packages."
fi
# Job containers keep running while Docker itself restarts (an update), and logs stay small.
# gVisor is registered as the runtime runsc, which the manager runs the Light slots under; Docker's
# default stays runc, for the Standard and Quick slots (M24.18).
mkdir -p "$ROOT/etc/docker"
if put "$ROOT/etc/docker/daemon.json" 0644 <<EOF; then
{
  "live-restore": true,
  "log-driver": "json-file",
  "log-opts": { "max-size": "20m", "max-file": "3" }$RUNTIMES
}
EOF
  systemctl is-enabled --quiet docker || systemctl enable docker
  systemctl restart docker
  say "Docker restarted to read its settings. Running containers keep running (live-restore); the manager comes back by itself and follows its jobs."
else
  say "Docker's settings are as this script writes them; Docker not restarted."
  systemctl is-enabled --quiet docker || systemctl enable docker
  if ! systemctl is-active --quiet docker; then
    systemctl start docker
    say "Docker was not running; started."
  fi
fi
docker version --format 'Docker {{.Server.Version}} (API {{.Server.APIVersion}})'

step "The manager's settings ($(shown "$ENV_FILE"))"
install -d -m 0700 "$ENV_DIR"
SOURCE=$ENV_FILE
[ -f "$SOURCE" ] || SOURCE=$HERE/manager.env.example
# The file as it is (or the template), with each value given or asked for in place of the line
# that sets it, and added at the end where no line does. printf is the shell's own, so no value
# reaches another program's arguments.
settings_text() {
  local line name
  declare -A written=()
  while IFS= read -r line || [ -n "$line" ]; do
    if [[ $line =~ ^([A-Z0-9_]+)= ]] && [ -n "${SET[${BASH_REMATCH[1]}]+set}" ]; then
      name=${BASH_REMATCH[1]}
      [ -n "${written[$name]+set}" ] || printf '%s=%s\n' "$name" "${SET[$name]}"
      written[$name]=1
    else
      printf '%s\n' "$line"
    fi
  done <"$SOURCE"
  for name in "${NAMES[@]}"; do
    if [ -n "${SET[$name]+set}" ] && [ -z "${written[$name]+set}" ]; then
      printf '%s=%s\n' "$name" "${SET[$name]}"
    fi
  done
}
changed=()
for name in "${NAMES[@]}"; do
  if [ -n "${SET[$name]+set}" ] && [ "${SET[$name]}" != "${IN_FILE[$name]-}" ]; then changed+=("$name"); fi
done
settings_written=0
# Not `settings_text | put`: put would run in a subshell of the pipeline, where its die ends only
# that subshell and a failed write would read as "unchanged".
if put "$ENV_FILE" 0600 < <(settings_text); then
  settings_written=1
  if [ "$SOURCE" = "$ENV_FILE" ]; then
    say "Changed: ${changed[*]:-no value, only its layout}. The manager moves onto them once no job runs."
  else
    say "Made from manager.env.example, with ${changed[*]:-nothing more}."
  fi
else
  say "Nothing in it differs from what was given; it is left as it was."
fi
unset SET GIVEN IN_FILE

step "Image updater and systemd units"
install -d -m 0755 "$LIB_DIR" "$UNIT_DIR"
put "$LIB_DIR/update-image.sh" 0755 <"$HERE/update-image.sh" || true
units_changed=()
for unit in "${UNITS[@]}"; do
  if put "$UNIT_DIR/$unit" 0644 <"$HERE/$unit"; then units_changed+=("$unit"); fi
done
if [ "${#units_changed[@]}" -gt 0 ]; then
  systemctl daemon-reload
  say "systemd reloaded for ${units_changed[*]}."
else
  say "The units are as this release has them; systemd not reloaded."
fi
if systemctl is-enabled --quiet "$MANAGER.service"; then
  say "$MANAGER.service is enabled."
else
  systemctl enable "$MANAGER.service"
  say "$MANAGER.service enabled: it starts with the server."
fi
if systemctl is-enabled --quiet clearfea-image-update.timer && systemctl is-active --quiet clearfea-image-update.timer; then
  if [[ " ${units_changed[*]} " == *" clearfea-image-update.timer "* ]]; then
    systemctl restart clearfea-image-update.timer
    say "The updater's timer restarted onto its new schedule."
  else
    say "The updater's timer runs every 5 minutes."
  fi
else
  systemctl enable --now clearfea-image-update.timer
  say "The updater's timer enabled: it runs every 5 minutes."
fi

step "The worker image and the manager"
# The updater loads the image the API names, starts the manager when it is enabled and not
# running, and restarts it onto a new image, or onto settings or a unit newer than it, once no
# job runs. Enabling the timer above may already have started a run, so this one waits for it.
started_at() { docker inspect --format '{{.State.StartedAt}}' "$MANAGER" 2>/dev/null || true; }
before=$(started_at)
CLEARFEA_IMAGE_WAIT=1 CLEARFEA_ENV_FILE=$ENV_FILE CLEARFEA_IMAGE_DIR=$IMAGE_DIR \
  CLEARFEA_MANAGER_UNIT=$UNIT_DIR/$MANAGER.service "$LIB_DIR/update-image.sh"
if ! docker image inspect clearfea-worker:current >/dev/null 2>&1; then
  echo
  echo "No worker image is loaded yet (see the message above; journalctl -u clearfea-image-update has more)."
  echo "The updater looks again every 5 minutes and starts the manager once it has loaded one."
  exit 0
fi
after=$(started_at)

step "Done"
if [ -n "$after" ] && [ "$after" != "$before" ]; then
  sleep 15
  systemctl --no-pager --lines 0 status "$MANAGER" || true
  journalctl -u "$MANAGER" --no-pager -n 15 || true
  echo
  echo "The manager is running. Within a minute the dashboard's Overview shows the host online."
elif [ -n "$after" ] && { [ "$settings_written" = 1 ] || [[ " ${units_changed[*]} " == *" $MANAGER.service "* ]]; }; then
  echo "The manager keeps running on what it had until its running jobs have ended; the updater then moves it, within 5 minutes."
elif [ -n "$after" ]; then
  echo "The manager kept running: nothing it runs on changed."
else
  echo "The manager is not running: it is not enabled, or the updater could not start it (the messages above say why)."
fi
echo "Its log: journalctl -u $MANAGER -f"
