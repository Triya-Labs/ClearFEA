# SPDX-License-Identifier: AGPL-3.0-or-later
"""The repository's own files (SPEC 18.5 item 6, 18.1; M24.7, ADR-279): the code owners and the
labeler name the same sensitive paths, every call site of the extension seam and every dependency
manifest among them; every workflow has an explicit, minimal permissions block and pins its
actions; only the labeler runs on pull_request_target, and it runs none of a pull request's code;
the security policy and the code of conduct name an address."""

import re
import subprocess
from pathlib import Path
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parents[2]
GITHUB = ROOT / ".github"
WORKFLOWS = sorted((GITHUB / "workflows").glob("*.yml"))
MAINTAINER = "@shubhs650"

# The only rights beyond reading the code that a job is given, each with its reason.
JOB_RIGHTS: dict[tuple[str, str], dict[str, str]] = {
    # GitHub's OIDC token for the parked cloud launcher's deploy role; no keys are stored.
    ("machine-logs.yml", "logs"): {"contents": "read", "id-token": "write"},
    # Adds the label "sensitive" to a pull request; reads nothing of it but its file list.
    ("labeler.yml", "label"): {"contents": "read", "pull-requests": "write"},
}

# A line of an API source file that imports the seam, its shapes or the Worker built with them.
SEAM_IMPORT = re.compile(r"""from\s+["'](?:\.\.?/)+(?:seam|extensions|buildWorker)(?:\.ts)?["']""")

MANIFESTS = re.compile(
    r"(^|/)(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|pyproject\.toml|uv\.lock|\.python-version|Dockerfile)$"
)


def _owner_rules() -> list[tuple[str, list[str]]]:
    rules = []
    for line in (GITHUB / "CODEOWNERS").read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            pattern, *owners = line.split()
            rules.append((pattern, owners))
    return rules


def _sensitive() -> list[str]:
    return [pattern for pattern, _ in _owner_rules()[1:]]


def _as_glob(pattern: str) -> str:
    """A CODEOWNERS pattern as the labeler's glob: /folder/ as folder/**, /file as file, and a
    name with no slash, which CODEOWNERS matches in any folder, as **/name."""
    if not pattern.startswith("/"):
        assert "/" not in pattern, pattern
        return f"**/{pattern}"
    return pattern[1:] + "**" if pattern.endswith("/") else pattern[1:]


def _covered(path: str) -> bool:
    for pattern in _sensitive():
        if not pattern.startswith("/"):
            if path.rsplit("/", 1)[-1] == pattern:
                return True
        elif pattern.endswith("/"):
            if path.startswith(pattern[1:]):
                return True
        elif path == pattern[1:]:
            return True
    return False


def _tracked() -> list[str]:
    out = subprocess.run(["git", "ls-files"], cwd=ROOT, check=True, capture_output=True, text=True)
    return out.stdout.splitlines()


def _workflow(path: Path) -> dict[str, Any]:
    data: dict[Any, Any] = yaml.safe_load(path.read_text())
    # YAML 1.1 reads the key "on" as true.
    if True in data:
        data["on"] = data.pop(True)
    return data


def test_the_maintainer_owns_everything_and_each_sensitive_path_by_name() -> None:
    rules = _owner_rules()
    assert rules[0] == ("*", [MAINTAINER])
    assert all(owners == [MAINTAINER] for _, owners in rules)
    patterns = _sensitive()
    assert len(patterns) == len(set(patterns))
    # The sensitive paths of CLAUDE.md and SPEC 18.5, each named.
    for named in [
        "/.github/",
        "/infra/",
        "/apps/api/src/session/",
        "/apps/api/src/db/",
        "/apps/api/src/billing/",
        "/apps/api/src/extensions.ts",
        "/worker/clearfea_worker/manager/",
        "package.json",
        "pnpm-lock.yaml",
        "pyproject.toml",
        "uv.lock",
    ]:
        assert named in patterns, named


def test_every_sensitive_path_exists() -> None:
    tracked = _tracked()
    for pattern in _sensitive():
        if not pattern.startswith("/"):
            assert any(path.rsplit("/", 1)[-1] == pattern for path in tracked), pattern
        elif pattern.endswith("/"):
            assert any(path.startswith(pattern[1:]) for path in tracked), pattern
        else:
            assert pattern[1:] in tracked, pattern


def test_the_labeler_labels_exactly_the_code_owners_sensitive_paths() -> None:
    config = yaml.safe_load((GITHUB / "labeler.yml").read_text())
    assert list(config) == ["sensitive"]
    [rule] = config["sensitive"]
    [match] = rule["changed-files"]
    assert match["any-glob-to-any-file"] == [_as_glob(pattern) for pattern in _sensitive()]


def test_every_call_site_of_the_extension_seam_is_a_sensitive_path() -> None:
    sources = sorted((ROOT / "apps" / "api" / "src").rglob("*.ts"))
    sites = [p.relative_to(ROOT).as_posix() for p in sources if SEAM_IMPORT.search(p.read_text())]
    assert "apps/api/src/routes/runs.ts" in sites and "apps/api/src/session/providers.ts" in sites
    missing = [site for site in sites if not _covered(site)]
    where = ".github/CODEOWNERS and .github/labeler.yml"
    assert not missing, f"{missing} reach the extension seam: name each in {where}"


def test_every_dependency_manifest_is_a_sensitive_path() -> None:
    manifests = [path for path in _tracked() if MANIFESTS.search(path)]
    assert "package.json" in manifests and "worker/uv.lock" in manifests
    assert [path for path in manifests if not _covered(path)] == []


def test_every_workflow_has_an_explicit_minimal_permissions_block() -> None:
    assert {path.name for path in WORKFLOWS} >= {"fast.yml", "phase-end.yml", "labeler.yml"}
    for path in WORKFLOWS:
        workflow = _workflow(path)
        # Not left out (the repository's default would apply) and never a write at the top.
        assert workflow.get("permissions") == {"contents": "read"}, path.name
        for name, job in workflow["jobs"].items():
            rights = job.get("permissions")
            assert rights is None or rights == JOB_RIGHTS[(path.name, name)], (path.name, name)
    for path_name, job_name in JOB_RIGHTS:
        assert _workflow(GITHUB / "workflows" / path_name)["jobs"][job_name]["permissions"]


def test_every_action_is_pinned_to_a_commit() -> None:
    for path in WORKFLOWS:
        for name, job in _workflow(path)["jobs"].items():
            steps = job.get("steps", [])
            uses = [job["uses"]] if "uses" in job else [s["uses"] for s in steps if "uses" in s]
            for action in uses:
                if action.startswith("./"):
                    continue
                pinned = re.fullmatch(r"[\w.-]+/[\w./-]+@[0-9a-f]{40}", action)
                assert pinned, (path.name, name, action)


def test_only_the_labeler_runs_on_pull_request_target_and_runs_none_of_its_code() -> None:
    for path in WORKFLOWS:
        triggers = _workflow(path)["on"]
        assert ("pull_request_target" in triggers) == (path.name == "labeler.yml"), path.name
        # workflow_run also runs with the base branch's rights after a pull request's run.
        assert "workflow_run" not in triggers, path.name
    path = GITHUB / "workflows" / "labeler.yml"
    assert "secrets." not in path.read_text()
    labeler = _workflow(path)
    assert "env" not in labeler
    for job in labeler["jobs"].values():
        for step in job["steps"]:
            assert set(step) == {"uses"}, step
            assert step["uses"].startswith("actions/labeler@"), step
        assert not job.get("secrets") and not job.get("env")


def test_the_security_policy_and_the_code_of_conduct_name_an_address() -> None:
    policy = (ROOT / "SECURITY.md").read_text()
    conduct = (ROOT / "CODE_OF_CONDUCT.md").read_text()
    for text in (policy, conduct):
        assert "@@" not in text and "[INSERT" not in text
        assert re.search(r"[\w.+-]+@[\w-]+(\.[\w-]+)+", text)
    assert "security/advisories/new" in policy
    assert "(SECURITY.md)" in (ROOT / "README.md").read_text()


def test_the_pull_request_template_is_short() -> None:
    template = (GITHUB / "PULL_REQUEST_TEMPLATE.md").read_text().splitlines()
    assert len(template) < 20
    assert any("docs/CLA.md" in line for line in template)
