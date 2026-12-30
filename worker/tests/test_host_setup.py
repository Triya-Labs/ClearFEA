# SPDX-License-Identifier: AGPL-3.0-or-later
"""The host set-up runs unattended and is safe to run again (M24.19, ADR-373).

`infra/vps/bootstrap.sh` is run as it runs on a host, on a scratch root (`CLEARFEA_SETUP_ROOT`),
with every program it starts replaced by a recorder that writes down its name, its arguments and
its environment, and then runs the real program (the shell's tools, which only touch the scratch
root) or plays it (apt, systemd, Docker, ufw, sshd, gpg, curl and the rest, from a small state of
their own). The image updater it installs and runs is the real one too, against the played curl.

Held: the environment file from the environment; exit 2 with the missing names and nothing
changed; no prompt without a terminal and a prompt for the missing values alone with one; no
secret in any program's arguments or environment or in the output; and a second run that
restarts and reloads nothing, while a changed value moves the manager only once no job runs.
The updater's move of the manager waits as well for a job whose container has ended and whose
outputs are being uploaded, or that is being given its downloads (M24.43, ADR-428).
"""

import json
import os
import pty
import secrets
import shutil
import subprocess
import sys
import time
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

VPS = Path(__file__).resolve().parents[2] / "infra" / "vps"
BOOTSTRAP = VPS / "bootstrap.sh"
TAG = "src-" + "0123456789abcdef0123"
#: The programs the script and the updater may start that run for real: they read and write only
#: below the scratch root and the test's own folders.
REAL = ("install", "mktemp", "cat", "cmp", "rm", "chmod", "mv", "mkdir", "awk", "wc", "head",
        "grep", "tail", "cut", "flock", "jq", "date", "stat", "df", "sha256sum")  # fmt: skip
#: The programs that would change the machine, played from the state folder.
PLAYED = ("apt-get", "dpkg", "dpkg-query", "systemctl", "docker", "ufw", "sshd", "curl", "gpg",
          "id", "runsc", "journalctl", "sleep")  # fmt: skip
SYSTEM = "/usr/bin:/bin"
#: What a second run may still do: the system updates, and reading what is there.
RESTARTS = ("restart", "reload", "daemon-reload", "start", "try-restart", "enable",
            "try-reload-or-restart")  # fmt: skip

RECORDER = r"""
import datetime, json, os, sys
from pathlib import Path

name = Path(sys.argv[0]).name
args = sys.argv[1:]
state = Path(os.environ["SETUP_TEST_STATE"])
with open(state / "calls.jsonl", "a") as log:
    log.write(json.dumps({"name": name, "args": args, "env": dict(os.environ)}) + "\n")
flags = state / "flags"
flags.mkdir(exist_ok=True)

def flag(key):
    return flags / key.replace("/", "_")

def after(option):
    return args[args.index(option) + 1]

if name == "id":
    print(0)
elif name == "dpkg":
    if args[:1] == ["--print-architecture"]:
        print("amd64")
    elif args[:1] == ["--configure"]:
        pass
    else:
        sys.exit(0 if flag("pkg-" + args[-1]).exists() else 1)
elif name == "dpkg-query":
    package = flag("pkg-" + args[-1])
    if not package.exists():
        sys.exit(1)
    # A flag file "rc <version>" is a package removed with its settings kept.
    status, _, version = package.read_text().rpartition(" ")
    form = next(a for a in args if a.startswith("-f"))
    shown = (status or "ii") + " " if "Status-Abbrev" in form else ""
    print(shown + (version if "Version" in form else ""), end="")
elif name == "apt-get":
    if "install" in args:
        for word in args[args.index("install") + 1:]:
            if not word.startswith("-"):
                package, _, version = word.partition("=")
                flag("pkg-" + package).write_text(version or "1")
elif name == "systemctl":
    words = [a for a in args if not a.startswith("-")]
    verb, units = words[0], words[1:]
    if verb in ("is-enabled", "is-active"):
        names = [verb + "-" + u.removesuffix(".service") for u in units]
        sys.exit(0 if all(flag(n).exists() for n in names) else 1)
    for unit in (u.removesuffix(".service") for u in units):
        if verb == "enable":
            flag("is-enabled-" + unit).touch()
            if "--now" in args:
                flag("is-active-" + unit).touch()
        if verb in ("start", "restart", "try-restart"):
            flag("is-active-" + unit).touch()
        if verb in ("start", "restart", "try-restart") and unit == "clearfea-manager":
            now = datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z")
            flag("manager-started").write_text(now)
            flag("is-active-clearfea-manager").touch()
elif name == "docker":
    if args[:1] == ["version"]:
        print("Docker 29.9.3 (API 1.52)")
    elif args[:2] == ["image", "inspect"]:
        if not flag("image").exists():
            sys.exit(1)
        print("sha256:feed")
    elif args[:1] == ["inspect"]:
        # The job containers that are not running: {id: [status, finished, created]}.
        held = json.loads(flag("containers").read_text()) if flag("containers").exists() else {}
        started = flag("manager-started")
        if args[-1] in held and flag("inspect-fails").exists():
            print("Cannot connect to the Docker daemon", file=sys.stderr)
            sys.exit(1)
        if args[-1] in held:
            print(" ".join(held[args[-1]]))
        elif args[-1] == "c0ffee" and flag("jobs").exists():
            print("running 0001-01-01T00:00:00Z 2026-01-01T00:00:00Z")
        elif args[-1] != "clearfea-manager" or not started.exists():
            sys.exit(1)
        else:
            print(started.read_text() if "StartedAt" in after("--format") else "sha256:feed")
    elif args[:1] == ["ps"]:
        if flag("ps-fails").exists():
            sys.exit(1)
        if flag("jobs").exists():
            print("c0ffee")
        if "--all" in args and flag("containers").exists():
            for container in json.loads(flag("containers").read_text()):
                print(container)
elif name == "ufw":
    if args[:1] == ["status"]:
        if flag("ufw").exists():
            print("Status: active\nLogging: on (low)\n"
                  "Default: deny (incoming), allow (outgoing), disabled (routed)\n\n"
                  "To                         Action      From\n"
                  "--                         ------      ----\n"
                  "OpenSSH                    ALLOW IN    Anywhere")
        else:
            print("Status: inactive")
    elif "enable" in args:
        flag("ufw").touch()
elif name == "gpg":
    if "--show-keys" in args:
        print("pub:-:4096:1:6FC6D554E32BD943:1:::-:::scESC::::::23::0:")
        print("fpr:::::::::6F1DF85E3A71C24918E727D56FC6D554E32BD943:")
    elif "--dearmor" in args:
        Path(after("-o")).write_bytes(b"keyring")
elif name == "runsc":
    print("runsc version release-20261214.0")
elif name == "curl":
    out = Path(after("-o"))
    url = args[-1]
    if "/internal/worker-image" in url:
        headers = [a[1:] for a in args if a.startswith("@")]
        with open(state / "api_headers", "a") as seen:
            for file in headers:
                seen.write(Path(file).read_text())
        out.write_text(json.dumps({"tag": os.environ["SETUP_TEST_TAG"], "bytes": 10,
                                   "sha256": "0" * 64, "url": "https://r2.example/x"}))
        print("200 application/json", end="")
    else:
        out.write_bytes(b"a key")
elif name in ("sshd", "journalctl", "sleep"):
    pass
else:
    real = os.environ["SETUP_TEST_REAL_" + name.upper().replace("-", "_")]
    os.execv(real, [real, *args])
"""


@dataclass
class Host:
    root: Path
    state: Path
    base_env: dict[str, str]
    token: str
    access_id: str
    access_secret: str

    @property
    def secrets(self) -> tuple[str, str, str]:
        return (self.token, self.access_id, self.access_secret)

    @property
    def env_file(self) -> Path:
        return self.root / "etc" / "clearfea" / "manager.env"

    def flag(self, key: str) -> Path:
        return self.state / "flags" / key

    def given(self, **values: str) -> dict[str, str]:
        return {
            "CLEARFEA_API_URL": "https://fea.example.com",
            "CLEARFEA_WORKER_TOKEN": self.token,
            "CLEARFEA_ACCESS_CLIENT_ID": self.access_id,
            "CLEARFEA_ACCESS_CLIENT_SECRET": self.access_secret,
        } | values

    def run(self, **env: str) -> subprocess.CompletedProcess[str]:
        (self.state / "calls.jsonl").unlink(missing_ok=True)
        return subprocess.run(
            ["/bin/bash", str(BOOTSTRAP)],
            env=self.base_env | env,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=120,
        )

    def update(self) -> subprocess.CompletedProcess[str]:
        """A run of the image updater bootstrap.sh installed, as its timer runs it."""
        (self.state / "calls.jsonl").unlink(missing_ok=True)
        return subprocess.run(
            ["/bin/bash", str(self.root / "usr/local/lib/clearfea/update-image.sh")],
            env=self.base_env
            | {
                "CLEARFEA_ENV_FILE": str(self.env_file),
                "CLEARFEA_IMAGE_DIR": str(self.root / "var/lib/clearfea/images"),
                "CLEARFEA_MANAGER_UNIT": str(
                    self.root / "etc/systemd/system/clearfea-manager.service"
                ),
            },
            capture_output=True,
            text=True,
            timeout=60,
        )

    def job_containers(self, **containers: tuple[str, str, str]) -> None:
        """The job containers Docker holds that are not running, by id: their status, the time
        they finished and the time they were made, as `docker inspect` gives them."""
        self.flag("containers").write_text(json.dumps({k: list(v) for k, v in containers.items()}))

    def calls(self) -> list[dict[str, object]]:
        log = self.state / "calls.jsonl"
        return [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []

    def named(self, name: str) -> list[list[str]]:
        return [c["args"] for c in self.calls() if c["name"] == name]  # type: ignore[misc]

    def settings(self) -> dict[str, str]:
        values = {}
        for line in self.env_file.read_text().splitlines():
            if line and not line.startswith("#"):
                name, value = line.split("=", 1)
                values[name] = value
        return values

    def tree(self) -> dict[str, tuple[int, int, bytes]]:
        """Every path below the root with its mode, its time and its bytes: a file written again
        with the same text has a new time."""
        return {
            str(p.relative_to(self.root)): (
                p.stat().st_mode,
                p.stat().st_mtime_ns if p.is_file() else 0,
                p.read_bytes() if p.is_file() else b"",
            )
            for p in sorted(self.root.rglob("*"))
            # The updater's lock is opened by every run of it, which is its business.
            if p.name != ".lock"
        }

    def assert_no_secret_given_away(self, done: subprocess.CompletedProcess[str]) -> None:
        calls = self.calls()
        assert calls, "the recorders saw no program"
        for secret in self.secrets:
            assert secret not in done.stdout and secret not in done.stderr
            for call in calls:
                assert not any(secret in arg for arg in call["args"]), (call["name"], call["args"])  # type: ignore[union-attr]
                assert not any(secret in v for v in call["env"].values()), call["name"]  # type: ignore[union-attr]

    def changes(self) -> list[list[str]]:
        """What the run did that changes the machine's running state."""
        done = []
        for args in self.named("systemctl"):
            words = [a for a in args if not a.startswith("-")]
            if words and words[0] in RESTARTS:
                done.append(["systemctl", *args])
        done += [["ufw", *a] for a in self.named("ufw") if a[:1] != ["status"]]
        done += [["sshd", *a] for a in self.named("sshd")]
        for args in self.named("apt-get"):
            if "docker-ce" in args or any("runsc" in word for word in args):
                done.append(["apt-get", *args])
        return done


@pytest.fixture
def host(tmp_path: Path) -> Host:
    for program in (*REAL, "bash"):
        if shutil.which(program, path=SYSTEM) is None:
            pytest.fail(f"{program} is needed to run the host set-up")
    root, state, bin_dir = tmp_path / "root", tmp_path / "state", tmp_path / "bin"
    for folder in (root / "etc", root / "root" / ".ssh", state, bin_dir):
        folder.mkdir(parents=True)
    (root / "etc" / "os-release").write_text(
        'ID=ubuntu\nVERSION_ID="24.04"\nVERSION_CODENAME=noble\nPRETTY_NAME="Ubuntu 24.04 LTS"\n'
    )
    (root / "root" / ".ssh" / "authorized_keys").write_text("ssh-ed25519 AAAA operator\n")
    recorder = bin_dir / "recorder.py"
    recorder.write_text(f"#!{sys.executable}\n{RECORDER}")
    recorder.chmod(0o755)
    env = {
        "SETUP_TEST_STATE": str(state),
        "SETUP_TEST_TAG": TAG,
        "CLEARFEA_SETUP_ROOT": str(root),
        "PATH": str(bin_dir),
        "LANG": "C.UTF-8",
        "TMPDIR": str(tmp_path),
    }
    # The updater's `#!/usr/bin/env bash` finds the shell here; it is not recorded.
    (bin_dir / "bash").symlink_to(shutil.which("bash", path=SYSTEM))
    for program in (*REAL, *PLAYED):
        (bin_dir / program).symlink_to(recorder)
        if program in REAL:
            env["SETUP_TEST_REAL_" + program.upper().replace("-", "_")] = str(
                shutil.which(program, path=SYSTEM)
            )
    # The image the API names is loaded already: the updater's download is M24.20's to test.
    (state / "flags").mkdir()
    (state / "flags" / "image").touch()
    return Host(root, state, env, *(secrets.token_hex(24) for _ in range(3)))


def test_a_first_run_takes_every_value_from_the_environment(host: Host) -> None:
    table = "standard cpus=2 memory=18g; light count=2 cpus=1 memory=4g"
    done = host.run(**host.given(CLEARFEA_SLOT_TABLE=table, CLEARFEA_HOST_NAME="solver-7"))
    assert done.returncode == 0, done.stdout + done.stderr
    values = host.settings()
    assert values["CLEARFEA_API_URL"] == "https://fea.example.com"
    assert values["CLEARFEA_WORKER_TOKEN"] == host.token
    assert values["CLEARFEA_ACCESS_CLIENT_ID"] == host.access_id
    assert values["CLEARFEA_ACCESS_CLIENT_SECRET"] == host.access_secret
    assert values["CLEARFEA_SLOT_TABLE"] == table
    assert values["CLEARFEA_HOST_NAME"] == "solver-7"
    # The rest is the template's.
    assert values["CLEARFEA_JOB_IMAGE"] == "clearfea-worker:current"
    assert host.env_file.stat().st_mode & 0o777 == 0o600
    assert host.env_file.parent.stat().st_mode & 0o777 == 0o700
    # The updater read the file and sent the token to the API from its header file.
    headers = (host.state / "api_headers").read_text()
    assert f"Authorization: Bearer {host.token}" in headers
    assert f"CF-Access-Client-Secret: {host.access_secret}" in headers
    # Set up: SSH by key, the firewall, gVisor registered, Docker, the units, the manager started.
    assert (host.root / "etc/ssh/sshd_config.d/10-clearfea.conf").exists()
    assert ["--force", "enable"] in host.named("ufw")
    daemon = (host.root / "etc/docker/daemon.json").read_text()
    assert '"runsc": { "path": "/usr/bin/runsc" }' in daemon
    assert ["restart", "docker"] in host.named("systemctl")
    assert (host.root / "etc/systemd/system/clearfea-manager.service").exists()
    assert (host.root / "usr/local/lib/clearfea/update-image.sh").stat().st_mode & 0o111
    assert ["start", "clearfea-manager"] in host.named("systemctl")
    assert "update-image: starting the manager" in done.stdout
    # The run names what it took, never a value.
    assert "From the environment: CLEARFEA_API_URL CLEARFEA_WORKER_TOKEN" in done.stdout
    host.assert_no_secret_given_away(done)


def test_a_second_run_changes_nothing_and_restarts_nothing(host: Host) -> None:
    first = host.run(**host.given())
    assert first.returncode == 0, first.stdout + first.stderr
    before = host.tree()
    time.sleep(1.1)  # so that any file written again would be newer than the manager
    for env in (host.given(), {}):
        again = host.run(**env)
        assert again.returncode == 0, again.stdout + again.stderr
        assert host.tree() == before
        assert host.changes() == [], host.changes()
        assert "unchanged" in again.stdout
        assert "Docker not restarted" in again.stdout
        assert "systemd not reloaded" in again.stdout
        assert "sshd not reloaded" in again.stdout
        assert "ufw is already on" in again.stdout
        assert "runsc is already installed" in again.stdout
        assert "Docker is installed from Docker's own packages; kept" in again.stdout
        assert "The manager kept running: nothing it runs on changed." in again.stdout
        host.assert_no_secret_given_away(again)


def test_a_changed_token_moves_the_manager_once_no_job_runs(host: Host) -> None:
    assert host.run(**host.given()).returncode == 0
    started = host.flag("manager-started").read_text()
    time.sleep(1.1)
    host.flag("jobs").touch()
    new_token = secrets.token_hex(24)
    done = host.run(CLEARFEA_WORKER_TOKEN=new_token)
    assert done.returncode == 0, done.stdout + done.stderr
    assert host.settings()["CLEARFEA_WORKER_TOKEN"] == new_token
    assert host.settings()["CLEARFEA_ACCESS_CLIENT_ID"] == host.access_id  # kept from the file
    assert "Changed: CLEARFEA_WORKER_TOKEN" in done.stdout
    # A job runs: the manager is left, and the run says so.
    assert host.flag("manager-started").read_text() == started
    assert (
        "the manager moves onto the settings or unit that changed after it started"
        " once its jobs have ended and their outputs are uploaded" in done.stdout
    )
    assert "keeps running on what it had until its running jobs have ended" in done.stdout
    assert host.changes() == []
    assert new_token not in done.stdout + done.stderr
    assert host.token not in done.stdout + done.stderr
    # The job ends; the updater's next run moves the manager.
    host.flag("jobs").unlink()
    updater = host.update()
    assert updater.returncode == 0, updater.stdout + updater.stderr
    assert "restarting the manager onto the settings or unit" in updater.stdout
    assert ["try-restart", "clearfea-manager"] in host.named("systemctl")
    # And once moved, the next run leaves it.
    time.sleep(1.1)
    again = host.run()
    assert again.returncode == 0
    assert host.changes() == []


def test_missing_values_end_the_run_with_their_names_before_anything_changes(host: Host) -> None:
    before = host.tree()
    done = host.run(CLEARFEA_API_URL="https://fea.example.com")
    assert done.returncode == 2, done.stdout + done.stderr
    names = "CLEARFEA_WORKER_TOKEN CLEARFEA_ACCESS_CLIENT_ID CLEARFEA_ACCESS_CLIENT_SECRET"
    assert names in done.stderr
    assert "CLEARFEA_NO_ACCESS=1" in done.stderr
    assert "nothing on this host was changed" in done.stderr
    assert host.tree() == before
    assert {c["name"] for c in host.calls()} <= {"id"}  # the shell alone ran until then
    # No prompt without a terminal.
    assert "nothing shows as you paste" not in done.stdout + done.stderr
    assert "Your site's address" not in done.stdout + done.stderr


def test_a_site_not_behind_access_needs_no_pair(host: Host) -> None:
    done = host.run(
        CLEARFEA_API_URL="https://fea.example.com/",
        CLEARFEA_WORKER_TOKEN=f" {host.token}\r\n",
        CLEARFEA_NO_ACCESS="1",
    )
    assert done.returncode == 0, done.stdout + done.stderr
    values = host.settings()
    # Cleaned as a typed value is: no whitespace, no slash at the end.
    assert values["CLEARFEA_API_URL"] == "https://fea.example.com"
    assert values["CLEARFEA_WORKER_TOKEN"] == host.token
    assert values["CLEARFEA_ACCESS_CLIENT_ID"] == ""
    headers = (host.state / "api_headers").read_text()
    assert "CF-Access" not in headers


def test_half_an_access_pair_is_missing_its_other_half(host: Host) -> None:
    done = host.run(**host.given(CLEARFEA_ACCESS_CLIENT_SECRET="", CLEARFEA_NO_ACCESS="1"))
    assert done.returncode == 2
    assert "CLEARFEA_ACCESS_CLIENT_SECRET" in done.stderr
    assert not host.env_file.exists()


@pytest.mark.parametrize(
    ("name", "value", "words"),
    [
        ("CLEARFEA_API_URL", "http://fea.example.com", "must start with https://"),
        ("CLEARFEA_API_URL", "https://fea.example.com/api", "have no path"),
        ("CLEARFEA_SLOT_TABLE", "standard cpus=2\nlight cpus=1", "line break"),
    ],
)
def test_a_value_that_does_not_check_changes_nothing(
    host: Host, name: str, value: str, words: str
) -> None:
    before = host.tree()
    done = host.run(**host.given(**{name: value}))
    assert done.returncode == 2, done.stdout + done.stderr
    assert words in done.stderr
    assert host.tree() == before
    assert {c["name"] for c in host.calls()} <= {"id"}  # the shell alone ran until then


def test_with_a_terminal_it_asks_only_for_what_is_missing(host: Host) -> None:
    host.env_file.parent.mkdir(parents=True)
    host.env_file.write_text(
        "CLEARFEA_API_URL=https://fea.example.com\nCLEARFEA_HOST_NAME=solver-9\n"
    )
    controller, terminal = pty.openpty()
    # Typed ahead, as a paste would be: the token with a carriage return after it.
    os.write(controller, f"{host.token}\r\n".encode())
    try:
        done = subprocess.run(
            ["/bin/bash", str(BOOTSTRAP)],
            env=host.base_env | {"CLEARFEA_NO_ACCESS": "1"},
            stdin=terminal,
            capture_output=True,
            text=True,
            timeout=120,
        )
    finally:
        os.close(terminal)
        os.close(controller)
    assert done.returncode == 0, done.stdout + done.stderr
    assert "The WORKER_TOKEN secret" in done.stderr
    assert "Your site's address" not in done.stderr
    assert "Asked for: CLEARFEA_WORKER_TOKEN." in done.stdout
    values = host.settings()
    assert values == {
        "CLEARFEA_API_URL": "https://fea.example.com",
        "CLEARFEA_HOST_NAME": "solver-9",
        "CLEARFEA_WORKER_TOKEN": host.token,
    }
    host.assert_no_secret_given_away(done)


def test_an_older_host_gets_gvisor_and_docker_restarts_once(host: Host) -> None:
    # A host set up before M24.18: Docker installed, its settings without runsc, no runsc.
    (host.state / "flags" / "pkg-docker-ce").write_text("1")
    docker = host.root / "etc" / "docker"
    docker.mkdir(parents=True)
    (docker / "daemon.json").write_text('{\n  "live-restore": true\n}\n')
    done = host.run(**host.given())
    assert done.returncode == 0, done.stdout + done.stderr
    assert "runsc 20261214.0 installed" in done.stdout
    assert ["restart", "docker"] in host.named("systemctl")
    assert not any("docker-ce" in a for a in host.named("apt-get"))
    assert not (host.root / "etc/apt/sources.list.d/docker.list").exists()
    assert "kept as it is" in done.stdout
    again = host.run()
    assert again.returncode == 0
    assert ["restart", "docker"] not in host.named("systemctl")


def test_a_unit_changed_by_hand_is_put_back_and_moves_the_manager(host: Host) -> None:
    assert host.run(**host.given()).returncode == 0
    time.sleep(1.1)
    unit = host.root / "etc/systemd/system/clearfea-manager.service"
    unit.write_text(unit.read_text() + "# an edit\n")
    done = host.run()
    assert done.returncode == 0, done.stdout + done.stderr
    assert unit.read_bytes() == (VPS / "clearfea-manager.service").read_bytes()
    assert ["daemon-reload"] in host.named("systemctl")
    assert ["try-restart", "clearfea-manager"] in host.named("systemctl")


def test_a_secret_under_a_name_not_in_the_template_reaches_no_program(host: Host) -> None:
    misspelt = host.token + "x"
    done = host.run(**host.given(CLEARFEA_WORKER_TOKN=misspelt))
    assert done.returncode == 0, done.stderr
    assert "left out: CLEARFEA_WORKER_TOKN" in done.stdout
    for call in host.calls():
        assert misspelt not in call["env"].values(), call["name"]  # type: ignore[union-attr]


def test_a_failed_write_of_the_settings_ends_the_run(host: Host) -> None:
    assert host.run(**host.given()).returncode == 0
    # The disk refuses the next write of manager.env (full, or remounted read-only).
    real_mv = host.base_env["SETUP_TEST_REAL_MV"]
    refusing = host.state / "mv"
    refusing.write_text(
        f'#!/bin/bash\ncase "${{@: -1}}" in *manager.env) exit 1;; esac\nexec {real_mv} "$@"\n'
    )
    refusing.chmod(0o755)
    host.base_env["SETUP_TEST_REAL_MV"] = str(refusing)
    done = host.run(**host.given(CLEARFEA_WORKER_TOKEN="b" * 48))
    assert done.returncode == 1
    assert "cannot write /etc/clearfea/manager.env" in done.stderr
    assert not list(host.env_file.parent.glob(".clearfea.*"))


def test_a_gvisor_repository_that_fails_leaves_apt_working(host: Host) -> None:
    gvisor_list = host.root / "etc/apt/sources.list.d/gvisor.list"
    bin_dir = Path(host.base_env["PATH"])
    played = host.state / "played"
    played.mkdir()
    (played / "apt-get").symlink_to(bin_dir / "recorder.py")
    (bin_dir / "apt-get").unlink()
    # gVisor's suite answers 404 (apt-get update exits 100) while its list is there.
    (bin_dir / "apt-get").write_text(
        f'#!/bin/bash\n[[ " $* " == *" update "* && -f {gvisor_list} ]] && exit 100\n'
        f'exec {played / "apt-get"} "$@"\n'
    )
    (bin_dir / "apt-get").chmod(0o755)
    done = host.run(**host.given())
    assert done.returncode == 0, done.stderr
    assert "gVisor was NOT installed" in done.stderr
    assert not gvisor_list.exists()
    assert host.flag("pkg-docker-ce").exists()
    assert "runsc" not in (host.root / "etc/docker/daemon.json").read_text()


def test_a_runsc_removed_with_its_settings_kept_is_installed_again(host: Host) -> None:
    host.flag("pkg-runsc").parent.mkdir(exist_ok=True)
    host.flag("pkg-runsc").write_text("rc 20261214.0")
    done = host.run(**host.given())
    assert done.returncode == 0, done.stderr
    assert "runsc 20261214.0 installed." in done.stdout
    assert any("runsc=20261214.0" in args for args in host.named("apt-get"))


def _docker_time(seconds_ago: float) -> str:
    """A time as `docker inspect` gives it, in nanoseconds and UTC."""
    moment = datetime.now(UTC) - timedelta(seconds=seconds_ago)
    return moment.strftime("%Y-%m-%dT%H:%M:%S.") + f"{moment.microsecond:06d}123Z"


NEVER = "0001-01-01T00:00:00Z"


def _with_a_newer_image(host: Host) -> None:
    """The manager runs, and the API then names an image other than the one it runs."""
    assert host.run(**host.given()).returncode == 0
    host.base_env["SETUP_TEST_TAG"] = "src-" + "fedcba9876543210fedc"
    # The played Docker loads any image and gives every image one id, so the move is asked for
    # by the settings: the same branch of the updater as a new image, and its words.
    time.sleep(1.1)
    os.utime(host.env_file)


@pytest.mark.parametrize(
    ("status", "finished", "created", "doing"),
    [
        ("exited", 60, 400, "its outputs being uploaded"),
        ("created", None, 5, "its downloads being written into it"),
        ("dead", 30, 400, "ended by Docker and not yet reported"),
        ("removing", 30, 400, "being removed"),
    ],
)
def test_a_job_container_that_does_not_run_still_holds_the_move(
    host: Host, status: str, finished: float | None, created: float, doing: str
) -> None:
    """A job is in hand until the manager removes its container, which it does only once it has
    reported the job (M24.43): a move while its outputs were uploaded cut them, and the job
    ended as a failed transfer."""
    _with_a_newer_image(host)
    started = host.flag("manager-started").read_text()
    when = NEVER if finished is None else _docker_time(finished)
    host.job_containers(c0ffee=(status, when, _docker_time(created)))
    done = host.update()
    assert done.returncode == 0, done.stdout + done.stderr
    assert host.flag("manager-started").read_text() == started, doing
    assert "once its jobs have ended and their outputs are uploaded" in done.stdout
    assert ["try-restart", "clearfea-manager"] not in host.named("systemctl")
    # The manager reports the job and removes its container: the next run moves it.
    host.flag("containers").unlink()
    moved = host.update()
    assert moved.returncode == 0, moved.stdout + moved.stderr
    assert "restarting the manager onto the settings or unit" in moved.stdout
    assert ["try-restart", "clearfea-manager"] in host.named("systemctl")


def test_a_container_left_over_an_hour_after_its_end_does_not_hold_the_move(host: Host) -> None:
    """Its job's upload links have run out, so no upload of it can be cut: it is one the manager
    failed to remove, and the next manager clears it up. It must not keep the host on an old
    image for good."""
    _with_a_newer_image(host)
    host.job_containers(
        beef=("exited", _docker_time(3700), _docker_time(4000)),
        cafe=("created", NEVER, _docker_time(3700)),
    )
    done = host.update()
    assert done.returncode == 0, done.stdout + done.stderr
    assert "the job container beef ended over an hour ago and was not removed" in done.stdout
    assert "the job container cafe ended over an hour ago" in done.stdout
    assert ["try-restart", "clearfea-manager"] in host.named("systemctl")


def test_a_recent_container_beside_an_old_one_holds_the_move(host: Host) -> None:
    _with_a_newer_image(host)
    host.job_containers(
        beef=("exited", _docker_time(3700), _docker_time(4000)),
        cafe=("exited", _docker_time(10), _docker_time(200)),
    )
    done = host.update()
    assert done.returncode == 0, done.stdout + done.stderr
    assert ["try-restart", "clearfea-manager"] not in host.named("systemctl")


def test_docker_that_does_not_list_its_containers_holds_the_move(host: Host) -> None:
    """No answer is no sign that no job is in hand."""
    _with_a_newer_image(host)
    host.flag("ps-fails").touch()
    done = host.update()
    assert done.returncode == 0, done.stdout + done.stderr
    assert ["try-restart", "clearfea-manager"] not in host.named("systemctl")


def test_a_removal_that_hangs_is_held_to_the_hour(host: Host) -> None:
    _with_a_newer_image(host)
    host.job_containers(beef=("removing", _docker_time(3700), _docker_time(4000)))
    done = host.update()
    assert done.returncode == 0, done.stdout + done.stderr
    assert "the job container beef ended over an hour ago" in done.stdout
    assert ["try-restart", "clearfea-manager"] in host.named("systemctl")


def test_docker_that_lists_a_container_and_cannot_tell_of_it_holds_the_move(host: Host) -> None:
    _with_a_newer_image(host)
    host.job_containers(beef=("exited", _docker_time(7200), _docker_time(7300)))
    host.flag("inspect-fails").touch()
    done = host.update()
    assert done.returncode == 0, done.stdout + done.stderr
    assert ["try-restart", "clearfea-manager"] not in host.named("systemctl")
