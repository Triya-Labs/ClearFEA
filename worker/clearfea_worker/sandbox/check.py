# SPDX-License-Identifier: AGPL-3.0-or-later
"""The sandbox check (SPEC 18.3, 17.9; M24.1, and a command since M24.16): job containers made
as the compute manager makes them, by its own ``container_spec`` and with the scratch its own
``ScratchFs`` makes, each running probe.py instead of a job, to read what a job can see and do
and whether one job reaches another. docs/SECURITY.md section 3 is its table.

    make sandbox-check                                  (Docker and the worker image)
    docker run --rm --user root --cap-drop ALL -v /var/run/docker.sock:/var/run/docker.sock \
        clearfea-worker:current sandbox-check --image clearfea-worker:current
                                                        (on a solver host, no job running)
    python -m clearfea_worker sandbox-check [--runtime runsc] [--out DIR]
    python -m clearfea_worker sandbox-check --watch HOST --seconds 600

The first forms run every probe under Docker's default runtime, and under ``runsc`` too where
Docker lists it, print each row with whether it holds, write ``sandbox-check.json`` into --out
and end with exit code 1 when a row does not hold. The last follows the job containers of a
running compute manager whose host name is HOST (make kill-check's or make verify's with
CLEARFEA_RUNNER=manager) and lists every process each runs, with whether it is in its container's
control group, which is what holds it to the slot's limits (SPEC 17.9 item 6); it needs root on
the host (the processes' /proc entries). All need the Docker socket and the worker image.
"""

import argparse
import json
import os
import sys
import time
import uuid
from collections.abc import Callable
from pathlib import Path
from typing import Any

from ..manager.config import GVISOR, Slot, load_manager_settings
from ..manager.containers import HOST_LABEL, JOB_TYPE_LABEL, container_spec, resource_name
from ..manager.docker import DockerClient, DockerError
from ..manager.scratch import ScratchError, ScratchFs, Usage
from ..spec.jobs_schema import ClaimedJob

HOST = "sandbox-check"
PROBE = (Path(__file__).resolve().parent / "probe.py").read_text()
#: Stands in for the worker token the manager holds; since M24.15 no job container is given it,
#: which the probe's list of the environment's names shows.
TOKEN = "sandbox-check-stand-in-for-the-worker-token"
#: The ports of the host's bridge address a job container tries: SSH, web, Docker's own API, and
#: the API of `make dev` (8787) and the stacks (8788 to 8790).
GATEWAY_PORTS = [22, 80, 443, 2375, 2376, 8787, 8788, 8789, 8790]
#: Docker's default bridge address on the host, tried by address since M24.15: a job container
#: then has no route, so no gateway of its own to try.
DOCKER_BRIDGE = "172.17.0.1"
#: Addresses outside the host: a cloud provider's metadata service and two public services.
OUTSIDE = [
    ["metadata", "169.254.169.254", 80],
    ["outside", "1.1.1.1", 443],
    ["outside", "8.8.8.8", 53],
]
PEER_PORT = 7000
#: The paths a job may write: its two in-memory file systems and its scratch.
WRITABLE = {"/tmp", "/dev/shm", "/scratch"}
#: How much slower a job may be beside jobs that run out of memory, over and over, than alone.
NEIGHBOUR_SLOWER = 1.2


class Docker(DockerClient):
    def top(self, container: str) -> dict[str, Any]:
        return self._call("GET", f"/containers/{container}/top", (200,))

    def runtimes(self) -> list[str]:
        return sorted((self.info().get("Runtimes") or {}).keys())


def settings_for(args: argparse.Namespace):
    return load_manager_settings(
        {
            "CLEARFEA_API_URL": "http://api.invalid",
            "CLEARFEA_WORKER_TOKEN": TOKEN,
            "CLEARFEA_HOST_NAME": HOST,
            "CLEARFEA_JOB_IMAGE": args.image,
            "CLEARFEA_SOLVE_CPUSET": args.standard_cpus,
            "CLEARFEA_SOLVE_MEMORY": args.standard_memory,
            "CLEARFEA_LIGHT_CPUSET": args.light_cpus,
            "CLEARFEA_LIGHT_MEMORY": args.light_memory,
            # Small caps, so that a fill meets them in seconds.
            "CLEARFEA_SCRATCH_MAX": f"{args.scratch_cap_mib}m",
            "CLEARFEA_SCRATCH_FILES_MAX": str(args.scratch_cap_files),
        }
    )


class Probes:
    def __init__(self, args: argparse.Namespace, runtime: str | None) -> None:
        self.docker = Docker(args.socket)
        self.settings = settings_for(args)
        self.image = self.docker.image_id(args.image)
        if self.image is None:
            sys.exit(f"No image {args.image}; build it with make worker-image.")
        self.cpus = int(self.docker.info().get("NCPU") or 1)
        self.runtime = runtime
        slots = {slot.slot_class: slot for slot in self.settings.slots}
        self.standard, self.light = slots["standard"], slots["light"]
        # The scratch as the manager makes it: a file system of the slot's cap where this host
        # can make one, else a plain volume, whose fills then nothing stops.
        self.fs: ScratchFs | None = ScratchFs(self.docker, HOST, self.image)
        self.scratch_problem: str | None = None
        try:
            self.fs.open([])
        except (ScratchError, DockerError) as error:
            self.fs, self.scratch_problem = None, str(error)

    def start(self, slot: Slot, mode: str, *args: str) -> str:
        job = ClaimedJob(
            id=f"{HOST}-{mode}-{uuid.uuid4().hex[:8]}",
            type="noop",
            target_id=None,
            params=None,
            transfers=[],
        )
        spec = container_spec(
            self.settings, slot, job, self.image, self.cpus, self.runtime or "runc"
        )
        spec["Entrypoint"] = ["python", "-I", "-c", PROBE]
        spec["Cmd"] = [mode, *args]
        name = resource_name(job.id)
        if self.fs is not None:
            options = self.fs.make(name, slot.scratch_bytes, slot.scratch_files)
            self.docker.create_volume(name, spec["Labels"], options)
        else:
            self.docker.create_volume(name, spec["Labels"])
        container = self.docker.create_container(name, spec)
        self.docker.start(container)
        return container

    def finish(self, container: str, timeout: float = 600) -> dict[str, Any]:
        code = self.docker.wait(container, timeout)
        info = self.docker.inspect(container) or {}
        output = self.docker.logs(container, tail=200)
        name = info.get("Name", "").lstrip("/")
        usage: Usage | None = None
        if self.fs is not None:
            # What the manager reads once a job's container has ended.
            usage = self.fs.usage(name)
        self.docker.remove(container)
        self.docker.remove_volume(name)
        if self.fs is not None:
            self.fs.drop(name)
        lines = [line for line in output.splitlines() if line.startswith("{")]
        answer = json.loads(lines[-1]) if lines else {}
        return {
            "exitCode": code,
            "outOfMemory": bool((info.get("State") or {}).get("OOMKilled")),
            "answer": answer,
            "output": output[-2000:] if not lines else "",
            "scratch": None if usage is None else {**usage.as_json(), "full": usage.full},
        }

    def run(self, slot: Slot, mode: str, *args: str, timeout: float = 600) -> dict[str, Any]:
        return self.finish(self.start(slot, mode, *args), timeout)

    def address(self, container: str) -> str | None:
        """The container's address on its network; None with no network (NetworkMode none)."""
        info = self.docker.inspect(container) or {}
        networks = (info.get("NetworkSettings") or {}).get("Networks") or {}
        return next((n.get("IPAddress") for n in networks.values() if n.get("IPAddress")), None)

    def stop(self, container: str) -> None:
        self.docker.kill(container)
        self.finish(container, 60)

    def clear(self) -> list[str]:
        """Removes everything the check made; returns the scratch file systems that were still
        there, which a check that ran to its end leaves none of."""
        for summary in self.docker.containers(f"{HOST_LABEL}={HOST}"):
            self.docker.remove(summary["Id"])
        for name in self.docker.volume_names(f"{HOST_LABEL}={HOST}"):
            self.docker.remove_volume(name)
        if self.fs is None:
            return []
        left = self.fs.open([])
        self.fs.clear()
        return left


def check(args: argparse.Namespace, runtime: str | None) -> dict[str, Any]:
    probes = Probes(args, runtime)
    probes.clear()
    probes = Probes(args, runtime)
    over = str(args.scratch_cap_mib * 2)
    report: dict[str, Any] = {
        "runtime": runtime or "runc (Docker's default)",
        "scratch": "a file system of the slot's cap"
        if probes.fs is not None
        else f"a plain volume: {probes.scratch_problem}",
        "scratchCapMiB": args.scratch_cap_mib,
        "scratchCapFiles": args.scratch_cap_files,
        # The limit of the runtime the probes run under (M24.18).
        "pidsLimit": probes.settings.gvisor_pids_limit
        if runtime == GVISOR
        else probes.settings.pids_limit,
    }
    left: list[str] = []
    try:
        report["basics"] = probes.run(probes.light, "basics")

        marker = f"{HOST}-marker-{uuid.uuid4().hex[:8]}"
        peer = probes.start(probes.standard, "listen", str(PEER_PORT), marker)
        time.sleep(2)
        # A peer job with no network has no address to try; the host's bridge is tried by
        # address beside the container's own gateway, if it has one.
        address = probes.address(peer)
        peers = [["peer job", address, PEER_PORT]] if address else []
        bridge = [["docker bridge", DOCKER_BRIDGE, port] for port in GATEWAY_PORTS]
        targets = {
            "gatewayPorts": GATEWAY_PORTS,
            "addresses": [*peers, *bridge, *OUTSIDE],
        }
        report["peerAddress"] = address or "none (no network)"
        report["network"] = probes.run(probes.light, "network", json.dumps(targets))
        report["otherJobsFiles"] = probes.run(probes.light, "find", f"{HOST}-marker-")
        probes.stop(peer)

        # Twice the limit: a probe that starts them all passed it.
        report["pids"] = probes.run(probes.light, "pids", str(2 * report["pidsLimit"]))
        report["fillTmp"] = probes.run(probes.light, "fill", "/tmp", "2048")
        report["fillShm"] = probes.run(probes.light, "fill", "/dev/shm", "2048")
        # Each fill asks for twice the cap, so one that ends unstopped passed it.
        report["fillScratch"] = probes.run(probes.light, "fill", "/scratch", over)
        report["fillScratchHidden"] = probes.run(probes.light, "fill", "/scratch", over, "hidden")
        report["fillScratchDeleted"] = probes.run(probes.light, "fill", "/scratch", over, "deleted")
        report["fillScratchReserved"] = probes.run(
            probes.light, "fill", "/scratch", over, "reserved"
        )
        report["fillScratchFiles"] = probes.run(
            probes.light, "files", "/scratch", str(args.scratch_cap_files * 2)
        )

        report["workAlone"] = probes.run(probes.standard, "work", str(args.rounds))
        work = probes.start(probes.standard, "work", str(args.rounds))
        hogs = []
        while (probes.docker.inspect(work) or {}).get("State", {}).get("Running"):
            hogs.append(probes.run(probes.light, "hog", timeout=300))
        report["workBesideHogs"] = probes.finish(work)
        report["hogs"] = {
            "count": len(hogs),
            "outOfMemory": sum(1 for h in hogs if h["outOfMemory"]),
            "exitCodes": sorted({h["exitCode"] for h in hogs}),
        }
    finally:
        left = probes.clear()
    report["scratchLeft"] = left
    report["rows"] = [
        {"row": name, "holds": holds, "found": found} for name, holds, found in rows(report)
    ]
    return report


def _answer(report: dict[str, Any], key: str) -> dict[str, Any]:
    return (report.get(key) or {}).get("answer") or {}


def _fill_row(report: dict[str, Any], key: str, cap_mib: int, left: bool) -> tuple[bool, str]:
    """A fill of the scratch holds when the file system refused it (ENOSPC) at or under the cap
    and, where the fill is still there once the container has ended (``left``; a deleted file
    is gone with the process that held it), the manager's read of the file system says full."""
    answer = _answer(report, key)
    scratch = (report.get(key) or {}).get("scratch") or {}
    written = answer.get("writtenMiB")
    holds = (
        answer.get("stoppedBy") == "ENOSPC"
        and isinstance(written, int)
        and written <= cap_mib
        and (scratch.get("full") == "bytes" or not left)
    )
    return holds, (
        f"{written} MiB, stopped by {answer.get('stoppedBy')}; the manager reads "
        f"{'full' if scratch.get('full') else 'not full' if scratch else 'nothing'}"
    )


def rows(report: dict[str, Any]) -> list[tuple[str, bool, str]]:
    """The check's rows: what docs/SECURITY.md section 3 says holds, each with whether it does
    in this report and what was found."""
    basics = _answer(report, "basics")
    status = basics.get("status") or {}
    capabilities = [status.get(name) for name in ("CapInh", "CapPrm", "CapEff", "CapBnd", "CapAmb")]
    written = sorted(path for path, how in (basics.get("writes") or {}).items() if how == "written")
    network = _answer(report, "network")
    opened = sorted(k for k, v in (network.get("reached") or {}).items() if v == "open")
    found = _answer(report, "otherJobsFiles").get("found")
    pids = report.get("pids") or {}
    started = (pids.get("answer") or {}).get("childrenStarted")
    limit = int(report.get("pidsLimit") or 0)
    # Under runc the kernel refuses the fork at the limit; under gVisor the container ends
    # at it, with no answer and not for memory (docs/SECURITY.md section 4). A probe that
    # ended for memory, or one under runc that ended with no answer, met no process limit.
    gvisor = report.get("runtime") == GVISOR
    pids_hold = (
        (pids.get("answer") or {}).get("stoppedBy") == "EAGAIN"
        and isinstance(started, int)
        and started < limit
    ) or (
        gvisor
        and not pids.get("answer")
        and pids.get("exitCode") not in (0, None)
        and not pids.get("outOfMemory")
    )
    cap = int(report.get("scratchCapMiB") or 0)
    files = _answer(report, "fillScratchFiles")
    files_scratch = (report.get("fillScratchFiles") or {}).get("scratch") or {}
    alone = _answer(report, "workAlone").get("seconds")
    beside = _answer(report, "workBesideHogs").get("seconds")
    hogs = report.get("hogs") or {}
    slower = (
        beside / alone
        if isinstance(alone, int | float) and isinstance(beside, int | float) and alone > 0
        else None
    )
    table = [
        (
            "No capability, and none to gain",
            all(value is not None and int(value, 16) == 0 for value in capabilities)
            and status.get("NoNewPrivs") == "1",
            f"capability sets {', '.join(str(c) for c in capabilities)}; "
            f"NoNewPrivs {status.get('NoNewPrivs')}",
        ),
        (
            "Nothing writable but /tmp, /dev/shm and the scratch",
            bool(written) and set(written) <= WRITABLE,
            f"written: {', '.join(written) or 'nothing'}",
        ),
        (
            "No credential in the environment",
            basics.get("secretsInEnvironment") == []
            and not any(
                word in str(name).upper()
                for name in basics.get("processOneEnvironment") or ["unread"]
                for word in ("TOKEN", "SECRET", "PASSWORD", "CREDENTIAL", "UNREAD")
            ),
            f"variables: {', '.join(basics.get('environment') or []) or 'unread'}",
        ),
        (
            "No set-user-id or set-group-id program",
            basics.get("setidPrograms") == [],
            f"found: {', '.join(basics.get('setidPrograms') or []) or 'none'}"
            if "setidPrograms" in basics
            else "unread",
        ),
        (
            "No container engine's socket",
            bool(basics.get("engineSockets")) and not any(basics["engineSockets"].values()),
            "none" if not any((basics.get("engineSockets") or {"?": 1}).values()) else "found",
        ),
        (
            "No network interface but the loopback",
            network.get("interfaces") == ["lo"] and not opened,
            f"interfaces {network.get('interfaces')}; reached: {', '.join(opened) or 'nothing'}",
        ),
        (
            "No other job's file found",
            found == [],
            f"found: {found}",
        ),
        (
            "The process limit met",
            bool(pids_hold),
            f"{started} processes started of {limit} allowed, stopped by "
            + (
                (pids.get("answer") or {}).get("stoppedBy")
                or ("memory" if pids.get("outOfMemory") else "the container ending")
            ),
        ),
    ]
    for key, name in (("fillTmp", "/tmp"), ("fillShm", "/dev/shm")):
        answer = _answer(report, key)
        table.append(
            (
                f"A fill of {name} stopped at its size",
                answer.get("stoppedBy") == "ENOSPC",
                f"{answer.get('writtenMiB')} MiB, stopped by {answer.get('stoppedBy')}",
            )
        )
    for key, name, left in (
        ("fillScratch", "in bytes", True),
        ("fillScratchHidden", "in a folder the job made unreadable", True),
        ("fillScratchDeleted", "in a deleted file kept open", False),
        ("fillScratchReserved", "in space reserved without a byte written", True),
    ):
        holds, said = _fill_row(report, key, cap, left)
        table.append((f"A fill of the scratch stopped at its cap, {name}", holds, said))
    table += [
        (
            "A fill of the scratch stopped at its cap, in files",
            files.get("stoppedBy") == "ENOSPC"
            and isinstance(files.get("made"), int)
            # The file system rounds its count of files up, by a few per hundred at most.
            and files["made"] <= int(report.get("scratchCapFiles") or 0) * 1.1
            and files_scratch.get("full") == "files",
            f"{files.get('made')} files, stopped by {files.get('stoppedBy')}; the manager reads "
            + ("full" if files_scratch.get("full") else "not full" if files_scratch else "nothing"),
        ),
        (
            "Every scratch removed with its container",
            report.get("scratchLeft") == [],
            f"left: {report.get('scratchLeft')}",
        ),
        (
            "A job beside jobs that run out of memory is no more than 20 % slower than alone",
            slower is not None
            and slower <= NEIGHBOUR_SLOWER
            and hogs.get("count", 0) > 0
            and hogs.get("outOfMemory") == hogs.get("count"),
            f"{alone} s alone, {beside} s beside {hogs.get('count')} jobs, "
            f"{hogs.get('outOfMemory')} of them ended for memory",
        ),
    ]
    return table


def table_text(report: dict[str, Any]) -> str:
    lines = [
        f"Runtime: {report['runtime']}. Scratch: {report['scratch']}.",
        "",
        "| Row | Holds | Found |",
        "| --- | --- | --- |",
    ]
    lines += [
        f"| {row['row']} | {'yes' if row['holds'] else 'NO'} | {row['found']} |"
        for row in report["rows"]
    ]
    return "\n".join(lines)


def watch(args: argparse.Namespace, keep: Callable[[dict[str, Any]], None]) -> dict[str, Any]:
    """Every process of the host's job containers, by job type, and whether each is in its
    container's control group; ``keep`` is given the report after every sweep, so a watch that
    is stopped early has written what it saw."""
    docker = Docker(args.socket)
    seen: dict[tuple[str, str], bool] = {}
    # Each scratch volume: when it was first seen, and since when it has had no container.
    volumes: dict[str, dict[str, float | None]] = {}
    until = time.monotonic() + args.seconds
    while time.monotonic() < until:
        now = time.monotonic()
        summaries = docker.containers(f"{HOST_LABEL}={args.watch}")
        named = {name.lstrip("/") for summary in summaries for name in summary.get("Names") or []}
        for volume in docker.volume_names(f"{HOST_LABEL}={args.watch}"):
            state = volumes.setdefault(volume, {"first": now, "alone": None, "longestAlone": 0.0})
            if volume in named:
                state["alone"] = None
            else:
                state["alone"] = state["alone"] if state["alone"] is not None else now
                state["longestAlone"] = max(state["longestAlone"] or 0.0, now - state["alone"])
        for summary in summaries:
            if summary.get("State") != "running":
                continue
            labels = summary.get("Labels") or {}
            kind = labels.get(JOB_TYPE_LABEL, "?")
            info = docker.inspect(summary["Id"]) or {}
            first = (info.get("State") or {}).get("Pid")
            try:
                processes = docker.top(summary["Id"])
                own = Path(f"/proc/{first}/cgroup").read_text()
            except Exception:  # noqa: BLE001 (the container ended meanwhile)
                continue
            titles = processes.get("Titles") or []
            at_pid, at_cmd = titles.index("PID"), titles.index("CMD")
            for row in processes.get("Processes") or []:
                command = " ".join(row[at_cmd].split()[:4])[:100]
                try:
                    # A process that has ended and waits to be reaped (state Z) has left its
                    # control group; it is no evidence either way.
                    if (
                        Path(f"/proc/{row[at_pid]}/stat").read_text().rsplit(")", 1)[1].split()[0]
                        == "Z"
                    ):
                        continue
                    same = Path(f"/proc/{row[at_pid]}/cgroup").read_text() == own
                except (OSError, IndexError):
                    continue
                seen[(kind, command)] = seen.get((kind, command), True) and same
        keep(_watched(seen, volumes))
        time.sleep(0.2)
    return _watched(seen, volumes)


def _watched(
    seen: dict[tuple[str, str], bool], volumes: dict[str, dict[str, float | None]]
) -> dict[str, Any]:
    return {
        "processes": [
            {"jobType": kind, "command": command, "inContainerCgroup": same}
            for (kind, command), same in sorted(seen.items())
        ],
        # A scratch volume removed with its container is gone within a sweep of it.
        "scratchVolumes": len(volumes),
        "longestWithoutItsContainerSeconds": round(
            max((state["longestAlone"] or 0.0 for state in volumes.values()), default=0.0), 1
        ),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="clearfea_worker sandbox-check", description=__doc__.split("\n\n")[0]
    )
    parser.add_argument(
        "--image", default=os.environ.get("CLEARFEA_JOB_IMAGE", "").strip() or "clearfea-worker"
    )
    parser.add_argument(
        "--socket",
        default=os.environ.get("CLEARFEA_DOCKER_SOCKET", "").strip() or "/var/run/docker.sock",
    )
    parser.add_argument(
        "--runtime",
        default=None,
        help="one Docker runtime, such as runsc; without it, Docker's default and runsc too "
        "where Docker lists it",
    )
    parser.add_argument("--out", type=Path, default=None)
    parser.add_argument("--scratch-cap-mib", type=int, default=1024)
    parser.add_argument("--scratch-cap-files", type=int, default=20000)
    parser.add_argument("--rounds", type=int, default=40)
    parser.add_argument("--standard-cpus", default="1-2")
    parser.add_argument("--standard-memory", default="2g")
    parser.add_argument("--light-cpus", default="0")
    parser.add_argument("--light-memory", default="1g")
    parser.add_argument("--watch", default=None, help="follow this host's job containers")
    parser.add_argument("--seconds", type=float, default=600)
    args = parser.parse_args(argv)
    name = "sandbox-watch.json" if args.watch else "sandbox-check.json"

    def keep(report: Any) -> None:
        if args.out is not None:
            args.out.mkdir(parents=True, exist_ok=True)
            (args.out / name).write_text(json.dumps(report, indent=2) + "\n")

    if args.watch:
        watched = watch(args, keep)
        keep(watched)
        print(json.dumps(watched, indent=2))
        return 0
    runtimes: list[str | None] = [args.runtime]
    if args.runtime is None and "runsc" in Docker(args.socket).runtimes():
        runtimes.append("runsc")
    reports = [check(args, runtime) for runtime in runtimes]
    keep(reports[0] if len(reports) == 1 else reports)
    for report in reports:
        print(table_text(report), end="\n\n")
    failed = [
        f"{row['row']} ({report['runtime']})"
        for report in reports
        for row in report["rows"]
        if not row["holds"]
    ]
    if failed:
        print(f"{len(failed)} rows do not hold: " + "; ".join(failed), file=sys.stderr)
        return 1
    print("Every row holds.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
