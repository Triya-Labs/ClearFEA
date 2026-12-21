# SPDX-License-Identifier: AGPL-3.0-or-later
"""The documented sandbox check command works on a host set up from infra/vps (M24.22).

A solver host has the worker image only under the tags the image updater writes,
``clearfea-worker:<tag>`` and the one it points at the image it loaded; the check's own
default image is the manager's, ``clearfea-worker`` (``:latest``), which no host has. Every
place that gives the command for a host must run the container from that tag and name it with
``--image``, so that the job containers the check makes are of the image the host's jobs run.
"""

import re
import shlex
from pathlib import Path

from clearfea_worker.sandbox import check

ROOT = Path(__file__).resolve().parents[2]
UPDATER = ROOT / "infra" / "vps" / "update-image.sh"

# Where the host's command is written, and how many times each gives it.
PLACES = {
    ROOT / "docs" / "SECURITY.md": 1,
    ROOT / "CLAUDE.md": 1,
    Path(check.__file__): 1,
}


def updater_tag() -> str:
    """The tag update-image.sh points at the image it loaded, from its own assignments."""
    text = UPDATER.read_text()
    repository = re.search(r"^REPOSITORY=(\S+)$", text, re.MULTILINE)
    current = re.search(r"^CURRENT=(\S+)$", text, re.MULTILINE)
    assert repository and current, "update-image.sh no longer sets REPOSITORY and CURRENT"
    return current.group(1).replace("$REPOSITORY", repository.group(1))


def host_commands(text: str) -> list[list[str]]:
    """Each `docker run ... sandbox-check` given in TEXT, joined across continued lines."""
    joined = re.sub(r"\\\n\s*", " ", text)
    commands = []
    for match in re.finditer(r"docker run [^`\n]*?sandbox-check[^`\n]*", joined):
        words = shlex.split(match.group(0))
        if "sandbox-check" in words and "--watch" not in words:
            commands.append(words)
    return commands


def test_the_updater_writes_the_tag_the_documents_name() -> None:
    assert updater_tag() == "clearfea-worker:current"


def test_every_host_command_runs_and_names_the_updaters_tag() -> None:
    tag = updater_tag()
    for place, count in PLACES.items():
        commands = [
            words
            for words in host_commands(place.read_text())
            if any(word.startswith(tag.split(":")[0] + ":") for word in words)
        ]
        assert len(commands) == count, f"{place.name}: {len(commands)} host commands"
        for words in commands:
            at = words.index("sandbox-check")
            assert words[at - 1] == tag, f"{place.name} runs {words[at - 1]}, not {tag}"
            arguments = words[at + 1 :]
            assert "--image" in arguments, f"{place.name}: the check is not told its image"
            assert arguments[arguments.index("--image") + 1] == tag, place.name
