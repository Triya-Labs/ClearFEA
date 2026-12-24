# SPDX-License-Identifier: AGPL-3.0-or-later
"""The version of ClearFEA (M22.26, ADR-408): one number in every file that states it, and the
number of the release being made, never one that is out already."""

import json
import re
import tomllib
from pathlib import Path

import clearfea_worker

ROOT = Path(__file__).parents[2]


def test_every_file_that_states_the_version_states_the_same() -> None:
    version = clearfea_worker.__version__
    project = tomllib.loads((ROOT / "worker/pyproject.toml").read_text())["project"]
    lock = tomllib.loads((ROOT / "worker/uv.lock").read_text())["package"]
    stated = {
        "worker/pyproject.toml": project["version"],
        "worker/uv.lock": next(p["version"] for p in lock if p["name"] == project["name"]),
        **{
            path: json.loads((ROOT / path).read_text())["version"]
            for path in (
                "apps/api/package.json",
                "apps/web/package.json",
                "packages/spec/package.json",
            )
        },
    }
    assert stated == dict.fromkeys(stated, version)


def test_the_version_is_that_of_the_changelogs_newest_release_or_the_next() -> None:
    version = clearfea_worker.__version__
    changelog = (ROOT / "CHANGELOG.md").read_text()
    released = re.findall(r"^## (\d+)\.(\d+)\.(\d+)(\S*) - ", changelog, re.MULTILINE)
    major, minor, patch, _ = released[0]
    number = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)", version)
    assert number is not None, "a release's number is three numbers"
    newest = (int(major), int(minor), int(patch))
    own = tuple(int(part) for part in number.groups())
    unreleased = re.search(r"^## Unreleased\n+(?!## )\S", changelog, re.MULTILINE) is not None
    if unreleased:
        assert own > newest, (
            f"CHANGELOG.md lists work under Unreleased, but the version, {version}, is out: "
            "write the next release's number in each file the test above names"
        )
    else:
        assert own == newest, f"CHANGELOG.md's newest release is not the version, {version}"
