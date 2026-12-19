# SPDX-License-Identifier: AGPL-3.0-or-later
"""Command line: `python -m clearfea_worker [run|check|software|job|manager]`."""

import argparse
import logging
import os
import signal
import sys
import threading
from pathlib import Path

from .api import ApiClient, ApiError
from .config import ConfigError, load_settings
from .jobs import HANDLERS, JobContext
from .manager.docker import DEFAULT_SOCKET
from .runner import run_forever, run_job, run_once, run_relayed_job
from .versions import calculix_version, gmsh_loads, gmsh_version, worker_software


def check() -> int:
    """Prints solver versions and confirms Gmsh loads. Exit code 1 if anything is missing."""
    ok = True
    ccx = calculix_version()
    print(f"CalculiX: {ccx or 'not found (ccx is not on PATH)'}")
    ok &= ccx is not None
    print(f"Gmsh package: {gmsh_version() or 'not installed'}")
    loaded, detail = gmsh_loads()
    print(detail)
    ok &= loaded
    return 0 if ok else 1


def run_claimed_job() -> int:
    """Runs the one job the compute manager claimed and passed in CLEARFEA_JOB (M12.1): the
    container's whole life. Under a manager that relays the job's files and messages (M24.15),
    exit code 0 once the outcome is written for the manager to read; under one from before it,
    0 once the outcome is reported, 1 when it could not be."""
    from .manager.containers import JOB_VARIABLE, decode_job
    from .manager.messages import JOB_IO, RELAYED

    if os.environ.get(JOB_IO) == RELAYED:
        return run_relayed()
    try:
        settings = load_settings()
        job = decode_job(os.environ[JOB_VARIABLE])
    except (ConfigError, KeyError, ValueError) as error:
        print(f"No job to run: {error}", file=sys.stderr)
        return 2
    access = None
    if settings.access_client_id and settings.access_client_secret:
        access = (settings.access_client_id, settings.access_client_secret)
    client = ApiClient(settings.api_url, settings.worker_token, settings.worker_id, access=access)
    logging.getLogger(__name__).info("Running job %s (%s)", job.id, job.type)
    try:
        status = run_job(client, job, HANDLERS, settings.heartbeat_seconds)
    except ApiError as error:
        print(error, file=sys.stderr)
        return 1
    logging.getLogger(__name__).info("Job %s finished: %s", job.id, status)
    return 0


def run_relayed() -> int:
    """The job's side of a job container whose files and messages the compute manager relays
    (M24.15, ADR-337): no network, no credential, the files in the scratch volume. The job's
    messages go to standard output as Docker received it; what the job's libraries and child
    processes print goes to standard error instead, which the manager keeps out of the job's
    messages. A stop or a cancel the API asked for reaches the job as SIGTERM."""
    from .manager.containers import JOB_VARIABLE, SCRATCH, decode_job

    try:
        job = decode_job(os.environ[JOB_VARIABLE])
    except (KeyError, ValueError) as error:
        print(f"No job to run: {error}", file=sys.stderr)
        return 2
    out = os.fdopen(os.dup(1), "wb")
    os.dup2(2, 1)
    context = JobContext()
    signal.signal(signal.SIGTERM, lambda *_: context.cancelled.set())
    logging.getLogger(__name__).info("Running job %s (%s)", job.id, job.type)
    status = run_relayed_job(job, HANDLERS, out, Path(SCRATCH), context)
    logging.getLogger(__name__).info("Job %s ended: %s", job.id, status)
    return 0


def run_manager() -> int:
    """The compute manager (M12.1, ADR-107) until SIGTERM or SIGINT."""
    from .manager.config import load_manager_settings
    from .manager.docker import DockerClient, DockerError
    from .manager.manager import Manager

    try:
        settings = load_manager_settings()
    except ConfigError as error:
        print(error, file=sys.stderr)
        return 2
    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    try:
        Manager(settings, DockerClient(settings.docker_socket)).run(stop)
    except ConfigError as error:
        # A slot table the machine cannot hold (M23.1b): said once in words, then stopped.
        print(error, file=sys.stderr)
        return 2
    except DockerError as error:
        print(error, file=sys.stderr)
        return 1
    return 0


def clear_scratch(host: str) -> int:
    """Removes the scratch file systems a compute manager of this host name left, with their
    loop devices and the volume of their files: what taking a stack down leaves otherwise."""
    from .manager.docker import DockerClient, DockerError
    from .manager.scratch import ScratchError, ScratchFs

    docker = DockerClient(os.environ.get("CLEARFEA_DOCKER_SOCKET", "").strip() or DEFAULT_SOCKET)
    image = os.environ.get("CLEARFEA_JOB_IMAGE", "").strip() or "clearfea-worker"
    try:
        image_id = docker.image_id(image)
        if image_id is None:
            print(f"No image {image}.", file=sys.stderr)
            return 1
        ScratchFs(docker, host, image_id).clear()
    except (ScratchError, DockerError) as error:
        print(error, file=sys.stderr)
        return 1
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="clearfea_worker", description=__doc__)
    sub = parser.add_subparsers(dest="command")
    run = sub.add_parser("run", help="claim and run jobs (default)")
    run.add_argument("--once", action="store_true", help="claim at most one job, then exit")
    sub.add_parser("check", help="print solver versions and check that Gmsh loads")
    software = sub.add_parser("software", help="print the versions a claim reports, as JSON")
    software.add_argument(
        "--relayed",
        action="store_true",
        help="the same, from an image whose jobs run with their files and messages relayed by "
        "the compute manager (M24.15); an image from before refuses it",
    )
    sub.add_parser("job", help="run the one job in CLEARFEA_JOB (a compute manager's container)")
    sub.add_parser("manager", help="run the compute manager: one container per job (ADR-107)")
    scratch = sub.add_parser(
        "scratch",
        help="make, read or remove a job's scratch file system: the compute manager's helper "
        "container, as root (M24.16)",
    )
    scratch.add_argument("words", nargs="+")
    clear = sub.add_parser(
        "scratch-clear",
        help="remove every scratch file system of a compute manager's host name, through the "
        "Docker socket: for a stack that is taken down (M24.16)",
    )
    clear.add_argument("host")
    sub.add_parser(
        "sandbox-check",
        add_help=False,
        help="run the sandbox check of docs/SECURITY.md through the Docker socket (M24.16)",
    )
    words = sys.argv[1:] if argv is None else argv
    if words[:1] == ["sandbox-check"]:
        from .sandbox.check import main as sandbox_check

        return sandbox_check(words[1:])
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    if args.command == "check":
        return check()
    if args.command == "software":
        print(worker_software().model_dump_json(by_alias=True))
        return 0
    if args.command == "job":
        return run_claimed_job()
    if args.command == "manager":
        return run_manager()
    if args.command == "scratch":
        from .manager.scratch import helper

        return helper(args.words)
    if args.command == "scratch-clear":
        return clear_scratch(args.host)

    try:
        settings = load_settings()
    except ConfigError as error:
        print(error, file=sys.stderr)
        return 2

    if getattr(args, "once", False):
        client = ApiClient(
            settings.api_url,
            settings.worker_token,
            settings.worker_id,
            machine_size=settings.machine_size,
        )
        try:
            run_once(client, settings, HANDLERS)
        except ApiError as error:
            print(error, file=sys.stderr)
            return 1
        return 0

    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    run_forever(settings, stop=stop)
    return 0


if __name__ == "__main__":
    sys.exit(main())
