# SPDX-License-Identifier: AGPL-3.0-or-later
"""The solver VPS's files (M12.5, ADR-110, ADR-131) start the manager as ADR-107 describes.

infra/vps is installed by hand on the VPS (docs/DEPLOYMENT.md section 4.3), so nothing else
checks that its environment template holds settings the manager reads, with values it accepts,
or that the systemd unit runs the image the updater points at.
"""

import re
from pathlib import Path

import pytest

from clearfea_worker.config import ConfigError
from clearfea_worker.manager.config import (
    LANE_PREFIXES,
    SLOT_TABLE,
    SLOT_TABLE_EXAMPLE,
    load_manager_settings,
    parse_slot_table,
    table_problem,
)

VPS = Path(__file__).resolve().parents[2] / "infra" / "vps"
#: Read by update-image.sh only, not by the manager.
UPDATER_ONLY = {"CLEARFEA_IMAGE_PIN"}


def _template() -> dict[str, str]:
    values: dict[str, str] = {}
    for line in (VPS / "manager.env.example").read_text().splitlines():
        if line.strip() == "" or line.startswith("#"):
            continue
        # Docker's --env-file takes NAME=value literally: no quotes, no spaces around "=".
        assert re.fullmatch(r"[A-Z0-9_]+=[^\"' ]*", line), line
        name, value = line.split("=", 1)
        values[name] = value
    return values


def test_template_names_only_settings_the_manager_or_updater_reads() -> None:
    # Table 1's settings are named from the lanes: CLEARFEA_SOLVE_CPUSET and so on.
    lanes = {
        f"{prefix}_{part}"
        for prefix in LANE_PREFIXES.values()
        for part in ("CPUS", "CPUSET", "MEMORY")
    }
    known = set(re.findall(r"CLEARFEA_[A-Z0-9_]+", _manager_sources())) | lanes | UPDATER_ONLY
    assert set(_template()) <= known


def _manager_sources() -> str:
    package = Path(__file__).resolve().parents[1] / "clearfea_worker"
    return "".join(
        p.read_text() for p in [package / "config.py", *(package / "manager").glob("*.py")]
    )


def test_template_with_its_secrets_filled_in_gives_the_vps_lanes() -> None:
    env = _template() | {
        "CLEARFEA_API_URL": "https://fea.example.com",
        "CLEARFEA_WORKER_TOKEN": "t" * 40,
        "CLEARFEA_ACCESS_CLIENT_ID": "id.access",
        "CLEARFEA_ACCESS_CLIENT_SECRET": "secret",
    }
    settings = load_manager_settings(env)
    assert settings.worker.api_url == "https://fea.example.com"
    assert settings.image == "clearfea-worker:current"
    assert settings.stop_grace_seconds == 60.0
    # Table 1 of SPEC 10.4, read from the lanes' settings a host has had since M12.5.
    assert not settings.table_given
    slots = {slot.name: slot for slot in settings.slots}
    assert set(slots) == {"standard-1", "light-1"}
    standard, light = slots["standard-1"], slots["light-1"]
    assert (standard.cpuset, standard.cpus, standard.memory_bytes) == ("0-5", 6.0, 17 * 1024**3)
    assert (light.cpuset, light.cpus, light.memory_bytes) == ("6", 1.0, 4 * 1024**3)
    # It fits the VPS of 8 vCPU and 24 GB it was chosen for.
    assert table_problem(settings.table, 8, 24 * 1000**3) is None
    assert settings.scratch_path == "/var/lib/docker"
    assert settings.scratch_min_free_bytes == 20 * 1024**3


def test_template_gives_table_2_as_its_example_of_another_table() -> None:
    lines = (VPS / "manager.env.example").read_text().splitlines()
    [example] = [line for line in lines if line.startswith(f"# {SLOT_TABLE}=")]
    raw = example.removeprefix(f"# {SLOT_TABLE}=")
    assert raw == SLOT_TABLE_EXAMPLE
    table = parse_slot_table(raw)
    assert [(row.slot_class, row.count, row.cpus, row.memory_bytes) for row in table] == [
        ("standard", 1, 2.0, 18 * 1024**3),
        ("quick", 2, 1.0, 8 * 1024**3),
        ("light", 2, 1.0, 4 * 1024**3),
    ]
    # SPEC 10.4's host for it: 6 dedicated cores and 64 GB.
    assert table_problem(table, 6, 64 * 1000**3) is None


def test_template_leaves_the_secrets_to_bootstrap() -> None:
    template = _template()
    for name in (
        # The site's address is the host owner's own (SPEC 17.12): bootstrap.sh asks for it.
        "CLEARFEA_API_URL",
        "CLEARFEA_WORKER_TOKEN",
        "CLEARFEA_ACCESS_CLIENT_ID",
        "CLEARFEA_ACCESS_CLIENT_SECRET",
    ):
        assert template[name] == "", name
    with pytest.raises(ConfigError):
        load_manager_settings(template)


def test_unit_runs_the_manager_from_the_image_the_updater_points_at() -> None:
    unit = (VPS / "clearfea-manager.service").read_text()
    assert "--env-file /etc/clearfea/manager.env" in unit
    assert re.search(r"clearfea-worker:current manager$", unit, re.MULTILINE)
    assert "Restart=always" in unit
    # The scratch path of the template is mounted where the manager looks for it.
    assert f"{_template()['CLEARFEA_SCRATCH_PATH']}:/var/lib/docker:ro" in unit
    updater = (VPS / "update-image.sh").read_text()
    assert "CURRENT=$REPOSITORY:current" in updater and "REPOSITORY=clearfea-worker" in updater
