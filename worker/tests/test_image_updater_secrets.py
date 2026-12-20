# SPDX-License-Identifier: AGPL-3.0-or-later
"""The image updater keeps the host's secrets off command lines (M24.20, ADR-371).

`infra/vps/update-image.sh` is run as it runs on a host, against a stand-in API and a stand-in
download link on this machine, with every program it starts replaced by a recorder that writes
down its name, its arguments and its environment and then runs the real program (curl, jq and
the shell's tools) or plays it (docker, systemctl). While the API answers, the stand-in also
reads the command line of every process on the machine, which is what `ps` shows an operator.
No secret may be in any of them; the token and the Access pair must still reach the API, never
the download link; the header file must be root's alone while it is there and gone after the
run, whether it ended well, failed or was stopped.
"""

import hashlib
import json
import os
import secrets
import shutil
import signal
import subprocess
import sys
import threading
from collections.abc import Iterator
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

UPDATER = Path(__file__).resolve().parents[2] / "infra" / "vps" / "update-image.sh"
TAG = "src-" + "0123456789abcdef0123"
ARCHIVE = b"a stand-in for a docker save archive\n" * 64
#: Every program update-image.sh starts. PATH holds only their recorders, so a program the script
#: starts that is not listed here fails the run instead of going unrecorded.
REAL = ("curl", "jq", "grep", "tail", "cut", "mkdir", "flock", "rm", "mktemp", "df", "stat",
        "sha256sum")  # fmt: skip
PLAYED = ("docker", "systemctl")
#: Where a host's own programs are, which is where the recorders run the real ones from.
SYSTEM = "/usr/bin:/bin"

RECORDER = r"""
import json, os, sys
from pathlib import Path

name = Path(sys.argv[0]).name
args = sys.argv[1:]
state = Path(os.environ["UPDATER_TEST_STATE"])
entry = {"name": name, "args": args, "env": dict(os.environ)}
if name == "curl":
    files = [a[1:] for a in args if a.startswith("@")]
    entry["header_files"] = [
        {"path": f, "mode": oct(os.stat(f).st_mode & 0o777),
         "folder_mode": oct(os.stat(os.path.dirname(f)).st_mode & 0o777)}
        for f in files
    ]
with open(state / "calls.jsonl", "a") as log:
    log.write(json.dumps(entry) + "\n")

if name == "docker":
    loaded, current = state / "loaded", state / "current"
    if args[:2] == ["image", "inspect"]:
        image = args[-1]
        if image.endswith(":current") and current.exists():
            print("sha256:feed")
        elif not image.endswith(":current") and loaded.exists():
            print("sha256:feed")
        else:
            sys.exit(1)
    elif args[:1] == ["load"]:
        loaded.touch()
    elif args[:1] == ["tag"]:
        current.touch()
    elif args[:1] == ["inspect"]:
        sys.exit(1)
    sys.exit(0)
if name == "systemctl":
    sys.exit(1 if args[:1] == ["is-enabled"] else 0)
real = os.environ["UPDATER_TEST_REAL_" + name.upper().replace("-", "_")]
os.execv(real, [real, *args])
"""


@dataclass
class Stand:
    """The stand-in API and download link, and what reached them."""

    work: Path
    api_seen: list[dict[str, str]] = field(default_factory=list)
    link_seen: list[dict[str, str]] = field(default_factory=list)
    command_lines: list[str] = field(default_factory=list)
    header_files: list[tuple[str, str]] = field(default_factory=list)
    status: int = 200
    archive: bytes = ARCHIVE
    link_on_api: bool = False
    hold: threading.Event | None = None
    held: threading.Event = field(default_factory=threading.Event)
    api_url: str = ""
    link_url: str = ""


def _every_command_line() -> list[str]:
    lines = []
    for proc in Path("/proc").iterdir():
        if proc.name.isdigit():
            try:
                lines.append((proc / "cmdline").read_bytes().replace(b"\0", b" ").decode())
            except OSError:
                continue
    return lines


def _handler(stand: Stand, link: bool) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_: object) -> None:
            pass

        def do_GET(self) -> None:  # noqa: N802 (the standard library's name)
            headers = {k.lower(): v for k, v in self.headers.items()}
            if link or self.path.endswith("/archive"):
                (stand.link_seen if link else stand.api_seen).append(headers)
                self._send(200, "application/octet-stream", stand.archive)
                return
            stand.api_seen.append(headers)
            # What `ps` would show while the updater's curl waits for this answer.
            stand.command_lines.extend(_every_command_line())
            for folder in stand.work.glob(".run.*"):
                modes = (folder.stat().st_mode, (folder / "headers").stat().st_mode)
                stand.header_files.append((oct(modes[0] & 0o777), oct(modes[1] & 0o777)))
            if stand.hold is not None:
                stand.held.set()
                stand.hold.wait(10)
            if stand.status != 200:
                self._send(stand.status, "application/json", b'{"error": "a stand-in failure."}')
                return
            on_api = stand.api_url + "/internal/worker-image/archive"
            url = on_api if stand.link_on_api else stand.link_url
            body = {
                "tag": TAG,
                "bytes": len(ARCHIVE),
                "sha256": hashlib.sha256(ARCHIVE).hexdigest(),
                "url": url,
            }
            self._send(200, "application/json", json.dumps(body).encode())

        def _send(self, status: int, kind: str, body: bytes) -> None:
            self.send_response(status)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    return Handler


@dataclass
class Host:
    stand: Stand
    env: dict[str, str]
    state: Path
    secrets: tuple[str, str, str]

    def calls(self) -> list[dict[str, object]]:
        log = self.state / "calls.jsonl"
        return [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []

    def start(self) -> subprocess.Popen[str]:
        return subprocess.Popen(
            ["/bin/bash", str(UPDATER)],
            env=self.env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )

    def run(self) -> subprocess.CompletedProcess[str]:
        process = self.start()
        out, _ = process.communicate(timeout=60)
        return subprocess.CompletedProcess(process.args, process.returncode, out)

    def assert_no_secret_given_away(self) -> None:
        calls = self.calls()
        assert calls, "the recorders saw no program"
        for secret in self.secrets:
            for call in calls:
                assert not any(secret in arg for arg in call["args"]), (call["name"], call["args"])
                assert not any(secret in value for value in call["env"].values()), call["name"]
            for line in self.stand.command_lines:
                assert secret not in line, line
            for headers in self.stand.link_seen:
                assert not any(secret in value for value in headers.values()), headers
        assert not list(self.stand.work.glob(".run.*")), "the header folder was left behind"


@pytest.fixture
def host(tmp_path: Path) -> Iterator[Host]:
    for program in (*REAL, "python3", "bash"):
        if shutil.which(program, path=SYSTEM) is None:
            pytest.fail(f"{program} is needed to run the image updater")
    token, access_id, access_secret = (secrets.token_hex(24) for _ in range(3))
    work, state, bin_dir = tmp_path / "images", tmp_path / "state", tmp_path / "bin"
    for folder in (state, bin_dir):
        folder.mkdir()
    recorder = bin_dir / "recorder.py"
    recorder.write_text(f"#!{sys.executable}\n{RECORDER}")
    recorder.chmod(0o755)
    env = {"UPDATER_TEST_STATE": str(state), "PATH": str(bin_dir), "LANG": "C.UTF-8"}
    for program in (*REAL, *PLAYED):
        (bin_dir / program).symlink_to(recorder)
        if program in REAL:
            env["UPDATER_TEST_REAL_" + program.upper()] = str(shutil.which(program, path=SYSTEM))

    stand = Stand(work=work)
    api = ThreadingHTTPServer(("127.0.0.1", 0), _handler(stand, link=False))
    link = ThreadingHTTPServer(("127.0.0.1", 0), _handler(stand, link=True))
    for server in (api, link):
        threading.Thread(target=server.serve_forever, daemon=True).start()
    stand.api_url = f"http://127.0.0.1:{api.server_address[1]}"
    stand.link_url = f"http://127.0.0.1:{link.server_address[1]}/r2/{TAG}.tar.gz?X-Amz-Signature=x"

    env_file = tmp_path / "manager.env"
    env_file.write_text(
        f"CLEARFEA_API_URL={stand.api_url}\n"
        f"CLEARFEA_WORKER_TOKEN={token}\n"
        f"CLEARFEA_ACCESS_CLIENT_ID={access_id}\n"
        f"CLEARFEA_ACCESS_CLIENT_SECRET={access_secret}\n"
    )
    env.update(CLEARFEA_ENV_FILE=str(env_file), CLEARFEA_IMAGE_DIR=str(work))
    try:
        yield Host(stand, env, state, (token, access_id, access_secret))
    finally:
        for server in (api, link):
            server.shutdown()
            server.server_close()


def test_a_run_that_loads_an_image_gives_no_program_a_secret(host: Host) -> None:
    done = host.run()
    assert done.returncode == 0, done.stdout
    assert f"loaded clearfea-worker:{TAG}" in done.stdout
    token, access_id, access_secret = host.secrets
    # The headers still reach the API, all three of them, and the request was seen in the middle
    # of a run, when the folder held its file.
    [headers] = host.stand.api_seen
    assert headers["authorization"] == f"Bearer {token}"
    assert headers["cf-access-client-id"] == access_id
    assert headers["cf-access-client-secret"] == access_secret
    assert headers["user-agent"].startswith("ClearFEA-image-updater/")
    assert host.stand.header_files == [("0o700", "0o600")]
    # The presigned link got the download and none of the headers.
    [link] = host.stand.link_seen
    assert "authorization" not in link and "cf-access-client-id" not in link
    curls = [c for c in host.calls() if c["name"] == "curl"]
    assert len(curls) == 2
    assert curls[0]["header_files"] and not curls[1]["header_files"]
    assert host.stand.command_lines, "the process list was not read"
    host.assert_no_secret_given_away()


def test_an_archive_on_the_api_itself_gets_the_headers_from_the_file(host: Host) -> None:
    host.stand.link_on_api = True
    done = host.run()
    assert done.returncode == 0, done.stdout
    assert [h["authorization"] for h in host.stand.api_seen] == [f"Bearer {host.secrets[0]}"] * 2
    assert not host.stand.link_seen
    host.assert_no_secret_given_away()


def test_a_run_without_the_access_pair_sends_the_token_alone(host: Host) -> None:
    env_file = Path(host.env["CLEARFEA_ENV_FILE"])
    env_file.write_text(
        f"CLEARFEA_API_URL={host.stand.api_url}\nCLEARFEA_WORKER_TOKEN={host.secrets[0]}\n"
    )
    done = host.run()
    assert done.returncode == 0, done.stdout
    [headers, *_] = host.stand.api_seen
    assert headers["authorization"] == f"Bearer {host.secrets[0]}"
    assert "cf-access-client-id" not in headers and "cf-access-client-secret" not in headers
    host.assert_no_secret_given_away()


def test_a_run_the_api_refuses_leaves_no_header_file(host: Host) -> None:
    host.stand.status = 500
    done = host.run()
    assert done.returncode == 1, done.stdout
    assert "the API answered 500" in done.stdout
    host.assert_no_secret_given_away()


def test_a_download_that_does_not_check_leaves_no_header_file(host: Host) -> None:
    host.stand.archive = ARCHIVE[:-1] + b"?"
    done = host.run()
    assert done.returncode == 1, done.stdout
    assert "does not have the SHA-256" in done.stdout
    host.assert_no_secret_given_away()


def test_a_run_stopped_by_a_signal_leaves_no_header_file(host: Host) -> None:
    host.stand.hold = threading.Event()
    process = host.start()
    try:
        assert host.stand.held.wait(20), "the updater never asked the API"
        assert list(host.stand.work.glob(".run.*/headers"))
        # systemd stops a unit with SIGTERM; the shell acts on it once curl has its answer.
        process.send_signal(signal.SIGTERM)
    finally:
        host.stand.hold.set()
    out, _ = process.communicate(timeout=30)
    assert process.returncode != 0, out
    host.assert_no_secret_given_away()


def test_a_folder_left_by_a_run_killed_outright_is_removed_by_the_next(host: Host) -> None:
    left = host.stand.work / ".run.killed01"
    left.mkdir(parents=True)
    (left / "headers").write_text("Authorization: Bearer old\n")
    done = host.run()
    assert done.returncode == 0, done.stdout
    assert not left.exists()
    host.assert_no_secret_given_away()


def test_the_updater_gives_curl_no_header_on_its_command_line() -> None:
    # A reading of the script itself, beside the runs above: every secret goes into the file.
    text = UPDATER.read_text()
    assert '-H "Authorization' not in text and "-H 'Authorization" not in text
    assert '-H "CF-Access' not in text
    assert os.access(UPDATER, os.X_OK)
