# SPDX-License-Identifier: AGPL-3.0-or-later
"""M24.1's sandbox check (SPEC 18.3, 17.9): job containers made by the compute manager's own
``container_spec``, each running probe.py instead of a job, to read what a job can see and do and
whether one job reaches another. Script only, not part of the worker package or its tests; the
review in docs/SECURITY.md quotes its output.

    cd worker && uv run python spikes/sandbox_check/check.py [--image clearfea-worker]
        [--runtime runsc] [--out DIR] [--scratch-mib 2048]
    cd worker && uv run python spikes/sandbox_check/check.py --watch HOST --seconds 600

The first form runs every probe and prints a report (and ``sandbox-check.json`` in --out). The
second follows the job containers of a running compute manager whose host name is HOST (make
kill-check's or make verify's with CLEARFEA_RUNNER=manager) and lists every process each runs,
with whether it is in its container's control group, which is what holds it to the slot's limits
(SPEC 17.9 item 6). Needs the Docker socket, the worker image, and, for --watch, root on the host
(the processes' /proc entries).
"""

import argparse
import json
import sys
import time
import uuid
from collections.abc import Callable
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from clearfea_worker.manager.config import Slot, load_manager_settings  # noqa: E402
from clearfea_worker.manager.containers import (  # noqa: E402
    HOST_LABEL,
    JOB_TYPE_LABEL,
    container_spec,
    resource_name,
)
from clearfea_worker.manager.docker import DockerClient  # noqa: E402
from clearfea_worker.spec.jobs_schema import ClaimedJob  # noqa: E402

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


class Docker(DockerClient):
    def top(self, container: str) -> dict[str, Any]:
        return self._call("GET", f"/containers/{container}/top", (200,))

    def volumes(self, label: str) -> list[str]:
        filters = json.dumps({"label": [label]})
        answer = self._call("GET", "/volumes", (200,), query={"filters": filters})
        return [v["Name"] for v in answer.get("Volumes") or []]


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
        }
    )


class Probes:
    def __init__(self, args: argparse.Namespace) -> None:
        self.docker = Docker()
        self.settings = settings_for(args)
        self.image = self.docker.image_id(args.image)
        if self.image is None:
            sys.exit(f"No image {args.image}; build it with make worker-image.")
        self.cpus = int(self.docker.info().get("NCPU") or 1)
        self.runtime = args.runtime
        slots = {slot.slot_class: slot for slot in self.settings.slots}
        self.standard, self.light = slots["standard"], slots["light"]

    def start(self, slot: Slot, mode: str, *args: str) -> str:
        job = ClaimedJob(
            id=f"{HOST}-{mode}-{uuid.uuid4().hex[:8]}",
            type="noop",
            target_id=None,
            params=None,
            transfers=[],
        )
        spec = container_spec(self.settings, slot, job, self.image, self.cpus)
        spec["Entrypoint"] = ["python", "-I", "-c", PROBE]
        spec["Cmd"] = [mode, *args]
        if self.runtime:
            spec["HostConfig"]["Runtime"] = self.runtime
        name = resource_name(job.id)
        self.docker.create_volume(name, spec["Labels"])
        container = self.docker.create_container(name, spec)
        self.docker.start(container)
        return container

    def finish(self, container: str, timeout: float = 600) -> dict[str, Any]:
        code = self.docker.wait(container, timeout)
        info = self.docker.inspect(container) or {}
        output = self.docker.logs(container, tail=200)
        name = info.get("Name", "").lstrip("/")
        self.docker.remove(container)
        self.docker.remove_volume(name)
        lines = [line for line in output.splitlines() if line.startswith("{")]
        answer = json.loads(lines[-1]) if lines else {}
        return {
            "exitCode": code,
            "outOfMemory": bool((info.get("State") or {}).get("OOMKilled")),
            "answer": answer,
            "output": output[-2000:] if not lines else "",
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

    def clear(self) -> None:
        for summary in self.docker.containers(f"{HOST_LABEL}={HOST}"):
            self.docker.remove(summary["Id"])
        for name in self.docker.volumes(f"{HOST_LABEL}={HOST}"):
            self.docker.remove_volume(name)


def check(args: argparse.Namespace) -> dict[str, Any]:
    probes = Probes(args)
    probes.clear()
    report: dict[str, Any] = {"runtime": args.runtime or "runc (Docker's default)"}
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

        report["pids"] = probes.run(probes.light, "pids", "4000")
        report["fillTmp"] = probes.run(probes.light, "fill", "/tmp", "2048")
        report["fillShm"] = probes.run(probes.light, "fill", "/dev/shm", "2048")
        report["fillScratch"] = probes.run(probes.light, "fill", "/scratch", str(args.scratch_mib))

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
        probes.clear()
    return report


def watch(args: argparse.Namespace, keep: Callable[[dict[str, Any]], None]) -> dict[str, Any]:
    """Every process of the host's job containers, by job type, and whether each is in its
    container's control group; ``keep`` is given the report after every sweep, so a watch that
    is stopped early has written what it saw."""
    docker = Docker()
    seen: dict[tuple[str, str], bool] = {}
    # Each scratch volume: when it was first seen, and since when it has had no container.
    volumes: dict[str, dict[str, float | None]] = {}
    until = time.monotonic() + args.seconds
    while time.monotonic() < until:
        now = time.monotonic()
        summaries = docker.containers(f"{HOST_LABEL}={args.watch}")
        named = {name.lstrip("/") for summary in summaries for name in summary.get("Names") or []}
        for volume in docker.volumes(f"{HOST_LABEL}={args.watch}"):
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


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--image", default="clearfea-worker")
    parser.add_argument("--runtime", default=None, help="a Docker runtime such as runsc")
    parser.add_argument("--out", type=Path, default=None)
    parser.add_argument("--scratch-mib", type=int, default=2048)
    parser.add_argument("--rounds", type=int, default=40)
    parser.add_argument("--standard-cpus", default="1-2")
    parser.add_argument("--standard-memory", default="2g")
    parser.add_argument("--light-cpus", default="0")
    parser.add_argument("--light-memory", default="1g")
    parser.add_argument("--watch", default=None, help="follow this host's job containers")
    parser.add_argument("--seconds", type=float, default=600)
    args = parser.parse_args()
    name = "sandbox-watch.json" if args.watch else "sandbox-check.json"

    def keep(report: dict[str, Any]) -> None:
        if args.out is not None:
            args.out.mkdir(parents=True, exist_ok=True)
            (args.out / name).write_text(json.dumps(report, indent=2) + "\n")

    report = watch(args, keep) if args.watch else check(args)
    keep(report)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
