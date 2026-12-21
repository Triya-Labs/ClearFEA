# SPDX-License-Identifier: AGPL-3.0-or-later
"""gVisor for the Light slots, and Docker's seccomp filter checked (M24.18, ADR-367): the runtime
each slot's job containers run under, by class, setting and slot table word, the process limit
under gVisor, and the refusals at the manager's start."""

import logging
import re
from dataclasses import replace

import pytest

from clearfea_worker.config import ConfigError
from clearfea_worker.manager.config import (
    GVISOR_PIDS_LIMIT,
    LIGHT_RUNTIME,
    load_manager_settings,
    parse_slot_table,
)
from clearfea_worker.manager.containers import container_spec
from clearfea_worker.manager.manager import Manager

from .fake_api import FakeApi
from .test_manager import (
    LIGHT_1,
    STANDARD_1,
    TABLE_2,
    FakeDocker,
    a_job,
    manager_settings,
    started,
    table_env,
)

LIGHT_TYPES_ALL = ("import", "prepare", "mesh", "report", "noop")


def runtimes_of(env: dict[str, str]) -> dict[str, str]:
    return {slot.name: slot.runtime for slot in load_manager_settings(env).slots}


def test_light_slots_ask_for_gvisor_where_docker_lists_it_and_the_rest_for_dockers_default() -> (
    None
):
    base = {"CLEARFEA_WORKER_TOKEN": "t", "CLEARFEA_HOST_NAME": "vps1"}
    assert runtimes_of(base) == {"standard-1": "runc", "light-1": "auto"}
    assert runtimes_of(table_env(TABLE_2)) == {
        "standard-1": "runc",
        "quick-1": "runc",
        "quick-2": "runc",
        "light-1": "auto",
        "light-2": "auto",
    }
    for value in ("runsc", "runc", "auto", " RUNSC "):
        assert runtimes_of({**base, LIGHT_RUNTIME: value})["light-1"] == value.strip().lower()
        # The setting is the Light slots' alone.
        assert runtimes_of({**base, LIGHT_RUNTIME: value})["standard-1"] == "runc"
    # A slot table's word stands over the setting, in any class.
    table = "standard cpus=2 memory=8g runtime=runsc; light count=2 cpus=1 memory=4g runtime=runc"
    assert runtimes_of(table_env(table, **{LIGHT_RUNTIME: "runsc"})) == {
        "standard-1": "runsc",
        "light-1": "runc",
        "light-2": "runc",
    }
    assert parse_slot_table("standard cpus=1 memory=1g; light cpus=1 memory=1g")[1].runtime is None


@pytest.mark.parametrize(
    ("env", "words"),
    [
        ({LIGHT_RUNTIME: "gvisor"}, "CLEARFEA_LIGHT_RUNTIME must be auto, runsc (gVisor) or runc"),
        (
            {"CLEARFEA_SLOT_TABLE": "standard cpus=1 memory=1g; light cpus=1 memory=1g runtime=x"},
            "the light entry: runtime must be auto, runsc",
        ),
        ({"CLEARFEA_GVISOR_PIDS_LIMIT": "0"}, "CLEARFEA_GVISOR_PIDS_LIMIT must be greater than"),
    ],
)
def test_a_runtime_that_is_not_one_is_refused(env: dict[str, str], words: str) -> None:
    with pytest.raises(ConfigError, match=re.escape(words)):
        load_manager_settings({"CLEARFEA_WORKER_TOKEN": "t", "CLEARFEA_HOST_NAME": "vps1", **env})


def test_a_container_under_gvisor_names_the_runtime_and_gvisors_process_limit() -> None:
    with FakeApi() as api:
        settings = manager_settings(api)
    gvisor = container_spec(settings, LIGHT_1, a_job("i", "import"), "i", 8, "runsc")["HostConfig"]
    assert gvisor["Runtime"] == "runsc"
    assert gvisor["PidsLimit"] == GVISOR_PIDS_LIMIT == settings.gvisor_pids_limit
    # Everything else as under Docker's default.
    plain = container_spec(settings, LIGHT_1, a_job("i", "import"), "i", 8, "runc")["HostConfig"]
    assert "Runtime" not in plain and plain["PidsLimit"] == 1024
    assert {k: v for k, v in gvisor.items() if k not in ("Runtime", "PidsLimit")} == {
        k: v for k, v in plain.items() if k != "PidsLimit"
    }
    # Without a runtime chosen: Docker's default, as before M24.18.
    assert "Runtime" not in container_spec(settings, STANDARD_1, a_job(), "i", 8)["HostConfig"]
    assert (
        load_manager_settings(
            {"CLEARFEA_WORKER_TOKEN": "t", "CLEARFEA_GVISOR_PIDS_LIMIT": "8192"}
        ).gvisor_pids_limit
        == 8192
    )


def run_one_of_each(docker: FakeDocker, **changes) -> dict[str, dict]:
    """Starts a manager on ``docker`` and has it run a solve and an import; each job's
    container's HostConfig, by job id."""
    with FakeApi() as api:
        api.enqueue("s1", "solve")
        api.enqueue("i1", "import")
        manager, _ = started(api, docker, **changes)
        manager.tick()
    return {job: found["Spec"]["HostConfig"] for job, found in docker.jobs().items()}


def test_with_runsc_listed_the_light_slots_run_under_gvisor_and_the_standard_slot_does_not(
    caplog: pytest.LogCaptureFixture,
) -> None:
    docker = FakeDocker()
    docker.runtimes.append("runsc")
    with caplog.at_level(logging.INFO):
        host = run_one_of_each(docker)
    assert host["i1"]["Runtime"] == "runsc" and host["i1"]["PidsLimit"] == GVISOR_PIDS_LIMIT
    assert "Runtime" not in host["s1"] and host["s1"]["PidsLimit"] == 1024
    assert "The slots light-1 run their jobs under gVisor (runsc)" in caplog.text


def test_without_runsc_auto_runs_the_light_slots_under_dockers_default_and_says_so_once(
    caplog: pytest.LogCaptureFixture,
) -> None:
    with caplog.at_level(logging.INFO):
        host = run_one_of_each(FakeDocker())
    assert "Runtime" not in host["i1"] and host["i1"]["PidsLimit"] == 1024
    said = [r for r in caplog.records if "Docker lists no runtime runsc" in r.getMessage()]
    assert len(said) == 1
    # A host that asks for runc says nothing of gVisor.
    caplog.clear()
    with FakeApi() as api, caplog.at_level(logging.INFO):
        manager = Manager(
            replace(
                manager_settings(api),
                table=tuple(replace(row, runtime="runc") for row in manager_settings(api).table),
            ),
            FakeDocker(),
        )
        manager.start()
    assert "runsc" not in caplog.text


def table_settings(api: FakeApi, runtime: str):
    settings = manager_settings(api)
    rows = tuple(
        replace(row, runtime=runtime if row.slot_class == "light" else "runc")
        for row in settings.table
    )
    return replace(settings, table=rows)


def test_runsc_asked_for_and_not_listed_stops_the_manager_at_start_in_words() -> None:
    with FakeApi() as api:
        manager = Manager(table_settings(api, "runsc"), FakeDocker())
        with pytest.raises(ConfigError) as refused:
            manager.start()
        calls = list(api.calls)
    words = str(refused.value)
    assert "The light slots are to run under gVisor (runsc), and Docker lists no runtime" in words
    assert "infra/vps/bootstrap.sh" in words and "CLEARFEA_LIGHT_RUNTIME=auto" in words
    assert calls == []
    # Listed, the same settings start.
    docker = FakeDocker()
    docker.runtimes.append("runsc")
    with FakeApi() as api:
        api.enqueue("i1", "import")
        manager = Manager(table_settings(api, "runsc"), docker)
        manager.start()
        manager.tick()
    assert docker.jobs()["i1"]["Spec"]["HostConfig"]["Runtime"] == "runsc"


@pytest.mark.parametrize(
    "options",
    [
        [],
        ["name=apparmor"],
        ["name=seccomp,profile=unconfined", "name=apparmor"],
    ],
)
def test_docker_without_a_seccomp_filter_stops_the_manager_at_start(options: list[str]) -> None:
    docker = FakeDocker()
    docker.security_options = options
    with FakeApi() as api:
        manager = Manager(manager_settings(api), docker)
        with pytest.raises(ConfigError, match="Docker applies no seccomp filter") as refused:
            manager.start()
        assert api.calls == []
    assert "/etc/docker/daemon.json" in str(refused.value)
    # Docker's own profile, or one a host names, is a filter.
    for kept in (["name=seccomp,profile=builtin"], ["name=seccomp,profile=/etc/x.json"]):
        docker.security_options = ["name=apparmor", *kept]
        with FakeApi() as api:
            Manager(manager_settings(api), docker).start()


def test_the_manager_command_ends_with_exit_code_2_on_a_refusal(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    from clearfea_worker import __main__ as entry

    docker = FakeDocker()
    docker.security_options = []

    monkeypatch.setenv("CLEARFEA_WORKER_TOKEN", "t")
    monkeypatch.setenv("CLEARFEA_API_URL", "http://127.0.0.1:9")
    monkeypatch.setattr("clearfea_worker.manager.docker.DockerClient", lambda *_: docker)
    assert entry.run_manager() == 2
    assert "Docker applies no seccomp filter" in capsys.readouterr().err
