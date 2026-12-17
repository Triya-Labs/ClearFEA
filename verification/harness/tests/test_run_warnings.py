# SPDX-License-Identifier: AGPL-3.0-or-later
"""The harness's start of a run held for Warnings before it (M21.8, ADR-310): it acknowledges
the Warnings the API listed, once, and fails the case on any other refusal. No API: a stand-in
client."""

import json
from typing import Any

import pytest

from harness.__main__ import start_run, warnings_of
from harness.client import ApiError

MESH: dict[str, Any] = {"quality": {"gate": {"verdict": "pass"}}}
LISTED = [
    {"id": "sanity:steel:youngsModulus", "message": "Young's modulus ... is 100 MPa ..."},
    {"id": "mesh-1:proximity", "message": "Body 1 was meshed without proximity capture ..."},
]


class Api:
    """Answers each POST from a list: an ApiError is raised, anything else is the answer."""

    def __init__(self, *answers: Any) -> None:
        self.answers = list(answers)
        self.sent: list[tuple[str, Any]] = []

    def json(self, method: str, path: str, body: Any = None) -> Any:
        assert method == "POST"
        self.sent.append((path, body))
        answer = self.answers.pop(0)
        if isinstance(answer, ApiError):
            raise answer
        return answer


def held(body: dict[str, Any], status: int = 409) -> ApiError:
    text = json.dumps(body)
    return ApiError(f"POST /api/simulations/s/runs answered {status}: {text}", status, text)


def test_a_run_without_warnings_is_started_once() -> None:
    api = Api({"run": {"id": "r1"}})
    assert start_run(api, "s", MESH) == {"id": "r1"}  # type: ignore[arg-type]
    assert api.sent == [("/api/simulations/s/runs", {})]


def test_acknowledges_the_listed_warnings_once_with_the_meshs_own_acknowledgement() -> None:
    warned = {"quality": {"gate": {"verdict": "warn"}}}
    api = Api(held({"error": "Read the 2 Warnings ...", "warnings": LISTED}), {"run": {"id": "r2"}})
    assert start_run(api, "s", warned) == {"id": "r2"}  # type: ignore[arg-type]
    assert api.sent == [
        ("/api/simulations/s/runs", {"acknowledgeMeshWarnings": True}),
        (
            "/api/simulations/s/runs",
            {
                "acknowledgeMeshWarnings": True,
                "acknowledgeWarnings": ["sanity:steel:youngsModulus", "mesh-1:proximity"],
            },
        ),
    ]


@pytest.mark.parametrize(
    "refusal",
    [
        held({"error": "The setup is not ready to run. The supports do not hold the part ..."}),
        held({"error": "...", "warnings": LISTED}, status=400),
        ApiError("POST /api/simulations/s/runs answered 409: not json", 409, "not json"),
        ApiError("no answer"),
    ],
)
def test_fails_the_case_on_any_other_refusal(refusal: ApiError) -> None:
    api = Api(refusal)
    with pytest.raises(ApiError):
        start_run(api, "s", MESH)  # type: ignore[arg-type]
    assert len(api.sent) == 1


def test_a_second_hold_fails_the_case_rather_than_ask_again() -> None:
    again = held({"error": "Read the Warning ...", "warnings": LISTED[:1]})
    api = Api(held({"error": "...", "warnings": LISTED}), again)
    with pytest.raises(ApiError):
        start_run(api, "s", MESH)  # type: ignore[arg-type]
    assert len(api.sent) == 2


def test_reads_only_listed_warnings_with_an_id() -> None:
    body = {"warnings": [{"id": "a", "message": "x"}, {"message": "no id"}, "words"]}
    assert warnings_of(held(body)) == [{"id": "a", "message": "x"}]
