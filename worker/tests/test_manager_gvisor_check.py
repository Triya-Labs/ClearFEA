# SPDX-License-Identifier: AGPL-3.0-or-later
"""gVisor tried before a slot runs its jobs under it (M24.18, ADR-367): Docker lists a runtime by
its name in daemon.json whether or not it can run a container (a host whose kernel or
virtualisation gVisor cannot use, a binary removed), and Docker only finds out at a container's
start. A Light slot set to ``auto`` then runs under Docker's default and the log says why; one set
to ``runsc`` claims nothing until gVisor runs, and the log says why; neither fails a user's job
for it, and no log says a slot runs under gVisor before a container has."""

import logging
from typing import Any

import pytest

from clearfea_worker.manager.docker import DockerError

from .fake_api import FakeApi
from .test_manager import FakeDocker, claims, outcomes, started
from .test_manager_runtime import table_settings

#: What Docker answers when gVisor cannot make its sandbox (measured with release 20261214.0 on a
#: machine without /dev/kvm, its platform set to kvm).
CANNOT = (
    "Docker answered 500 on POST /containers/x/start: failed to create task for container: "
    "OCI runtime create failed: creating container: cannot create sandbox: cannot create sandbox "
    'process: opening device file for platform "kvm": error opening /dev/kvm'
)


class BrokenGvisor(FakeDocker):
    """A Docker that lists runsc and cannot start a container under it."""

    def __init__(self) -> None:
        super().__init__()
        self.runtimes.append("runsc")
        self.broken = True

    def start(self, container: str) -> None:
        host = self.containers_by_id[container]["Spec"].get("HostConfig") or {}
        if self.broken and host.get("Runtime") == "runsc":
            raise DockerError(CANNOT, 500)
        super().start(container)


def runtimes_of_jobs(docker: FakeDocker) -> dict[str, Any]:
    return {job: r["Spec"]["HostConfig"].get("Runtime") for job, r in docker.jobs().items()}


def test_auto_with_a_gvisor_that_cannot_run_runs_the_light_slots_under_dockers_default(
    caplog: pytest.LogCaptureFixture,
) -> None:
    docker = BrokenGvisor()
    with FakeApi() as api, caplog.at_level(logging.INFO):
        api.enqueue("i0", "import")
        manager, _ = started(api, docker)
        manager.tick()
        manager.tick()
        done = outcomes(api)
    # No user's job is failed for it: the import runs, under Docker's default.
    assert runtimes_of_jobs(docker) == {"i0": None}
    assert not any(body.get("failureCause") == "container_start_failed" for _, body in done)
    assert "could not run a container of the worker image" in caplog.text
    assert "/dev/kvm" in caplog.text
    assert "run their jobs under gVisor (runsc), with" not in caplog.text


def test_runsc_asked_for_with_a_gvisor_that_cannot_run_claims_nothing_in_those_slots(
    caplog: pytest.LogCaptureFixture,
) -> None:
    docker = BrokenGvisor()
    with FakeApi() as api, caplog.at_level(logging.INFO):
        api.enqueue("i1", "import")
        api.enqueue("s1", "solve")
        from clearfea_worker.manager.manager import Manager

        from .test_manager import Clock, _Clocks

        clock = Clock()
        manager = Manager(
            table_settings(api, "runsc"),
            docker,
            clocks=_Clocks(clock, lambda: 1792663202.0 + clock.now - 1000.0),
            background=lambda work: work(),
        )
        manager.start()
        manager.tick()
        light_claims = [b for b in claims(api) if b["workerId"].endswith("light-1")]
        done = outcomes(api)
    # The solve runs; the import waits in the queue for a slot that can run it.
    assert "s1" in docker.jobs() and "i1" not in docker.jobs()
    assert light_claims == []
    assert not any(body.get("failureCause") == "container_start_failed" for _, body in done)
    assert "claim no job until it does" in caplog.text


def test_a_gvisor_that_runs_is_tried_once_per_image_then_used(
    caplog: pytest.LogCaptureFixture,
) -> None:
    docker = BrokenGvisor()
    docker.broken = False
    with FakeApi() as api, caplog.at_level(logging.INFO):
        api.enqueue("i1", "import")
        manager, _ = started(api, docker)
        manager.tick()
        manager.tick()
    assert runtimes_of_jobs(docker) == {"i1": "runsc"}
    tried = [
        r
        for r in caplog.records
        if "ran a container of the worker image under gVisor" in r.getMessage()
    ]
    assert len(tried) == 1
    assert "The slots light-1 run their jobs under gVisor (runsc)" in caplog.text
