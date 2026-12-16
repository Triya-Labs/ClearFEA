# SPDX-License-Identifier: AGPL-3.0-or-later
"""The formula's grammar and evaluator (deck/formula.py; M21.14, ADR-293).

The cases below are also written to packages/spec/fixtures/formulas.json, which
packages/spec/test/formula.test.ts holds the browser's reader to: the same values, the same
refusals with the same words. ``CLEARFEA_WRITE_FIXTURES=1`` writes the file again; without it
the test fails when the file is not what these cases give.
"""

import json
import math
import os
from pathlib import Path

import pytest

from clearfea_worker.deck.formula import MAX_DEPTH, MAX_LENGTH, FormulaError, parse, read

FIXTURE = Path(__file__).resolve().parents[2] / "packages" / "spec" / "fixtures" / "formulas.json"

#: Each formula, a point and its value worked out by hand.
VALUES: list[tuple[str, tuple[float, float, float], float]] = [
    ("sqrt(x^2 + y^2) + z", (1, 0, 0), 1.0),
    ("sqrt(x^2 + y^2) + z", (0.7071, 0, 1.79), 0.7071 + 1.79),
    ("SQRT(X**2 + Y**2) + Z", (3, 4, 0.5), 5.5),
    ("32 + 1.8 * (sqrt(x^2 + y^2) + z) / 1000", (1000, 0, 0), 33.8),
    ("-x^2", (3, 0, 0), -9.0),
    ("2^3^2", (0, 0, 0), 512.0),
    ("2^-1", (0, 0, 0), 0.5),
    ("2 ** -3 ** 2", (0, 0, 0), 2.0**-9),
    ("(-2)^2", (0, 0, 0), 4.0),
    ("-2^2", (0, 0, 0), -4.0),
    ("+x - -y", (1, 2, 3), 3.0),
    ("10 - 4 - 3", (0, 0, 0), 3.0),
    ("24 / 4 / 3", (0, 0, 0), 2.0),
    ("2 * 3 + 4 * 5", (0, 0, 0), 26.0),
    ("2 * (3 + 4) * 5", (0, 0, 0), 70.0),
    ("1.5e2 + .5 + 2. + 1E-3", (0, 0, 0), 152.501),
    ("pi", (0, 0, 0), math.pi),
    ("PI * x", (2, 0, 0), 2 * math.pi),
    ("abs(x - y)", (1, 5, 0), 4.0),
    ("exp(1) + ln(x) + log10(y)", (2, 1000, 0), math.e + math.log(2) + 3),
    (
        "sin(x) + cos(y) + tan(z)",
        (0.5, 0.25, 0.125),
        math.sin(0.5) + math.cos(0.25) + math.tan(0.125),
    ),
    ("asin(x) + acos(y) + atan(z)", (0.5, 0.25, 4), math.pi / 6 + math.acos(0.25) + math.atan(4)),
    ("atan2(y, x)", (-1, 1, 0), 3 * math.pi / 4),
    (
        "sinh(x) + cosh(y) + tanh(z)",
        (0.5, -0.25, 2),
        math.sinh(0.5) + math.cosh(0.25) + math.tanh(2),
    ),
    ("min(x, y, z) + max(x, y)", (3, -1, 2), 2.0),
    ("min(1, 2)", (0, 0, 0), 1.0),
    ("20 + 100 * z", (0, 0, 0.25), 45.0),
    ("x*y*z", (2, 3, 4), 24.0),
    ("sqrt(2)", (0, 0, 0), math.sqrt(2)),
    ("2^0.5", (0, 0, 0), math.sqrt(2)),
    ("(((x)))", (7, 0, 0), 7.0),
    ("  x\t+\ny ", (1, 2, 0), 3.0),
    ("0^0", (0, 0, 0), 1.0),
    # min and max give +0 for a zero, so that atan2 reads it the same in both implementations.
    ("atan2(min(0, -x), -1)", (0, 0, 0), math.pi),
    ("atan2(max(-x, 0), -1)", (0, 0, 0), math.pi),
]

#: Formulas that cannot be read, with the kind of refusal each gets.
REFUSED: list[tuple[str, str]] = [
    ("", "empty"),
    ("   ", "empty"),
    ("x +", "syntax"),
    ("2x", "syntax"),
    ("x(y)", "syntax"),
    ("(x + 1", "syntax"),
    ("x + 1)", "syntax"),
    ("foo + 1", "unknown_name"),
    ("log(x)", "unknown_name"),
    ("e^x", "unknown_name"),
    ("sqrt", "syntax"),
    ("sqrt()", "syntax"),
    ("sqrt(1, 2)", "arguments"),
    ("atan2(1)", "arguments"),
    ("min(1)", "arguments"),
    ("pi(2)", "syntax"),
    ("x # 2", "syntax"),
    ("x × 2", "syntax"),
    ("x + 1", "syntax"),
    ("٣ + x", "syntax"),
    # A character outside the Basic Multilingual Plane is one character in both counts.
    ("x + \U0001d465", "syntax"),
    ("x" + " " * 498 + "\U0001d465", "syntax"),
    ("1e999", "number"),
    ("x ++ * 2", "syntax"),
    ("x,y", "syntax"),
    ("3 * (", "syntax"),
    ("*x", "syntax"),
    ("sin x", "syntax"),
    ("1..2", "syntax"),
    ("x ^", "syntax"),
    ("x" + "+1" * 250, "too_long"),
    ("(" * 60 + "x" + ")" * 60, "too_deep"),
    ("-" * 60 + "x", "too_deep"),
    ("2^" * 60 + "2", "too_deep"),
]

#: Formulas that can be read but give no finite number at a point, and the operation named.
NOT_FINITE: list[tuple[str, tuple[float, float, float], str]] = [
    ("sqrt(x)", (-1, 0, 0), "sqrt"),
    ("ln(x)", (0, 0, 0), "ln"),
    ("log10(x)", (-2, 0, 0), "log10"),
    ("1 / x", (0, 0, 0), '"/"'),
    ("x ^ 0.5", (-8, 0, 0), '"^"'),
    ("0 ^ -1", (0, 0, 0), '"^"'),
    ("exp(x)", (1000, 0, 0), "exp"),
    ("x * 1e308 * 10", (1, 0, 0), '"*"'),
    ("asin(x)", (2, 0, 0), "asin"),
    ("acos(x)", (-1.5, 0, 0), "acos"),
    ("cosh(x)", (1000, 0, 0), "cosh"),
    ("1 / (1 / x)", (0, 0, 0), '"/"'),
    ("1e308 + 1e308", (0, 0, 0), '"+"'),
    ("10 ^ 400", (0, 0, 0), '"^"'),
    # A fault inside a function's argument or a power's operand names its own operation.
    ("sqrt(1 / x)", (0, 0, 0), '"/"'),
    ("(1 / x) ^ 2", (0, 0, 0), '"/"'),
    ("2 ^ (1 / x)", (0, 0, 0), '"/"'),
    ("exp(ln(x))", (0, 0, 0), "ln"),
    ("abs(x * 1e308 * 10)", (1, 0, 0), '"*"'),
]


def _point(at: tuple[float, float, float]) -> tuple[float, float, float]:
    return (float(at[0]), float(at[1]), float(at[2]))


@pytest.mark.parametrize(("text", "at", "value"), VALUES)
def test_values_as_worked_out(text: str, at: tuple[float, float, float], value: float) -> None:
    assert read(text)(*_point(at)) == pytest.approx(value, rel=1e-15, abs=0)


@pytest.mark.parametrize(("text", "kind"), REFUSED)
def test_refusals(text: str, kind: str) -> None:
    with pytest.raises(FormulaError) as error:
        parse(text)
    assert error.value.kind == kind


@pytest.mark.parametrize(("text", "at", "what"), NOT_FINITE)
def test_no_finite_number(text: str, at: tuple[float, float, float], what: str) -> None:
    formula = read(text)
    with pytest.raises(FormulaError) as error:
        formula(*_point(at))
    assert error.value.kind == "not_finite"
    assert str(error.value) == f"{what} gives no finite number there."


def test_words_of_the_refusals() -> None:
    """The messages say what is wrong and where, counting characters from 1."""

    def message(text: str) -> str:
        with pytest.raises(FormulaError) as error:
            parse(text)
        return str(error.value)

    assert message("") == "The formula is empty."
    assert message("2x") == 'Expected an operator before "x" at character 2. Write * for a product.'
    assert message("(x + 1") == 'A ")" is missing for the "(" at character 1.'
    assert message("x + 1)") == 'Unexpected ")" at character 6: it closes no "(".'
    assert message("log(x)").startswith('Unknown name "log" at character 1. Write ln(...)')
    assert message("sqrt(1, 2)") == "sqrt at character 1 takes 1 argument, not 2."
    assert message("min(1)") == "min at character 1 takes 2 or more arguments, not 1."
    assert message("x × 2") == 'Unexpected "×" at character 3.'
    long = "x" * (MAX_LENGTH + 1)
    assert message(long) == f"The formula is {MAX_LENGTH + 1} characters long; the most is 500."
    assert f"more than {MAX_DEPTH} levels" in message("(" * 60 + "x" + ")" * 60)


def test_the_longest_and_deepest_formulas_read() -> None:
    """A formula at the limits reads and evaluates: 500 characters, 50 levels."""
    longest = "x" + "+1" * ((MAX_LENGTH - 1) // 2)
    assert len(longest) <= MAX_LENGTH
    assert read(longest)(0.0, 0.0, 0.0) == (MAX_LENGTH - 1) // 2
    deepest = "(" * (MAX_DEPTH - 1) + "x" + ")" * (MAX_DEPTH - 1)
    assert read(deepest)(2.0, 0.0, 0.0) == 2.0


def _fixture() -> dict[str, list[dict[str, object]]]:
    out: dict[str, list[dict[str, object]]] = {"values": [], "refused": [], "notFinite": []}
    for text, at, _ in VALUES:
        value = read(text)(*_point(at))
        out["values"].append({"expression": text, "at": list(at), "value": value})
    for text, kind in REFUSED:
        try:
            parse(text)
        except FormulaError as error:
            out["refused"].append({"expression": text, "kind": kind, "message": str(error)})
    for text, at, _ in NOT_FINITE:
        try:
            read(text)(*_point(at))
        except FormulaError as error:
            out["notFinite"].append({"expression": text, "at": list(at), "message": str(error)})
    return out


def test_shared_fixture() -> None:
    """packages/spec/fixtures/formulas.json is what these cases give, for formula.test.ts."""
    text = json.dumps(_fixture(), ensure_ascii=False, indent=1) + "\n"
    if os.environ.get("CLEARFEA_WRITE_FIXTURES") == "1":
        FIXTURE.write_text(text, encoding="utf-8")
    assert FIXTURE.read_text(encoding="utf-8") == text
