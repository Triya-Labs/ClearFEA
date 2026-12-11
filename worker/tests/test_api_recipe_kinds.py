# SPDX-License-Identifier: AGPL-3.0-or-later
"""The API reads a prep recipe by the adapter's own rules before it queues a prepare job (M20.3c,
ADR-224): the step kinds a prepare job applies, and the words a kind reads as, must be the same on
both sides, or a recipe the API lets through is refused by the job (or the other way round)."""

import json
import re
from pathlib import Path

from clearfea_worker.prep import recipe

API_RECIPE = Path(__file__).resolve().parents[2] / "apps" / "api" / "src" / "jobs" / "recipe.ts"


def _ts_list(name: str, text: str) -> list[str]:
    match = re.search(rf"export const {name}[^=]*=\s*(\[[^\]]*\])", text)
    assert match, f"{name} is missing from {API_RECIPE}"
    return json.loads(re.sub(r",\s*\]", "]", match.group(1)))


def test_the_api_takes_the_kinds_the_prepare_job_applies() -> None:
    text = API_RECIPE.read_text(encoding="utf-8")
    assert set(_ts_list("AVAILABLE_KINDS", text)) == set(recipe.AVAILABLE)
    assert _ts_list("RECIPE_KINDS", text.replace(" as const", "")) == list(recipe.KINDS)
    assert re.search(r"export const RECIPE_VERSION = (\d+);", text).group(1) == str(recipe.VERSION)  # type: ignore[union-attr]


def test_the_api_words_each_kind_as_the_adapter_does() -> None:
    text = API_RECIPE.read_text(encoding="utf-8")
    block = re.search(r"const WORDS[^{]*\{([^}]*)\}", text)
    assert block
    words = dict(re.findall(r"(\w+): \"([^\"]+)\"", block.group(1)))
    assert words == recipe.WORDS
