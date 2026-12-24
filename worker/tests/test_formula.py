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
import re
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
    # A comma separates two values: with a space, beside a name or a parenthesis, and between two
    # numbers that together are no number in any country (M24.38, ADR-411).
    ("max(0, 1.5*x)", (2, 0, 0), 3.0),
    ("max(0,1.5*x)", (2, 0, 0), 3.0),
    ("max(0, 1, 5*x)", (2, 0, 0), 10.0),
    ("max(0 ,1)", (0, 0, 0), 1.0),
    ("max(1.5,2)", (0, 0, 0), 2.0),
    ("max(0.125,0.25,.5)", (0, 0, 0), 0.5),
    ("min(1e3,5)", (0, 0, 0), 5.0),
    ("max(10,1.5*x,2)", (2, 0, 0), 10.0),
    ("max(0,125.5)", (0, 0, 0), 125.5),
    ("max(x,5,y)", (2, 7, 0), 7.0),
    ("max((x),5)", (2, 0, 0), 5.0),
    ("atan2(1, 1)", (0, 0, 0), math.pi / 4),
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
    # A comma between two digits that could be a mark inside one number (M24.38, ADR-411).
    *(
        (text, "syntax")
        for text in (
            "max(0, 1,5*x)",
            "max(0,1-x)",
            "max(0,1,5*x)",
            "min(2,5, x)",
            "max(x, 2^1,5)",
            "max(0, 1,5e-3*x)",
            "max(0, 1,250*x)",
            "max(0, 1,250e3)",
            "max(0, 0,125*x)",
            "max(0, 1250,5*x)",
            "max(0, 1,250.5*x)",
            "max(0, 1.250,5*x)",
            "max(0, 1,250,000*x)",
            "max(1.5,2,5)",
            "atan2(1,5, x)",
            "atan2(y, 1,5)",
            "max(0, sqrt(1,5))",
            "max(0, (1,5)*x)",
            "max(sqrt(4), 1,5)",
            "sqrt(1,5*x)",
            "20 + 1,5*z",
            "(1,250 + x)",
            "1,250.5*x",
            "1.250,5*x",
            "1,250,000*x",
            "12,50,000.5e2*x",
            "1,5,2*x",
            ",5*x",
            "max(0, ,5*x)",
            "max(0,,x)",
            "x,5",
            # Points between thousands, and the mark other programs put between two values.
            "1.250.000*x",
            "max(0, 1.250.000.000e-3)",
            "max(0; 1)",
        )
    ),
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


def test_words_for_a_comma() -> None:
    """What to type for each thing the comma can mean, and only for those (M24.38, ADR-411)."""

    def message(text: str) -> str:
        with pytest.raises(FormulaError) as error:
            parse(text)
        return str(error.value)

    # In min, max and atan2 a comma may also separate two values.
    assert message("max(0, 1,5*x)") == (
        '"1,5" at character 8 can be read two ways. Type 1.5 if the comma marks decimals, or '
        "1, 5 with a space if it separates two values."
    )
    assert message("max(0, 1,250e3*x)") == (
        '"1,250e3" at character 8 can be read three ways. Type 1250e3 if the comma marks '
        "thousands, 1.250e3 if it marks decimals, or 1, 250e3 with a space if it separates two "
        "values."
    )
    assert message("max(0, 1,250.5*x)") == (
        '"1,250.5" at character 8 can be read two ways. Type 1250.5 if the comma marks thousands, '
        "or 1, 250.5 with a space if it separates two values."
    )
    assert message("max(0, 1.250,5*x)") == (
        '"1.250,5" at character 8 can be read two ways. Type 1250.5 if the comma marks decimals, '
        "or 1.250, 5 with a space if it separates two values."
    )
    assert message("max(0,1,5*x)") == (
        '"0,1,5" at character 5 can be read more than one way. Write decimals with a point, '
        "nothing between thousands, and a space after each comma that separates two values."
    )
    # Anywhere else it cannot, plain parentheses and a function of one value inside max included.
    point = "Write decimals with a point: type 1.5 for "
    assert message("20 + 1,5*z") == f'{point}"1,5" at character 6.'
    assert message("sqrt(1,5*x)") == f'{point}"1,5" at character 6.'
    assert message("max(0, sqrt(1,5))") == f'{point}"1,5" at character 13.'
    assert message("max(0, (1,5)*x)") == f'{point}"1,5" at character 9.'
    assert message("1,250*x") == (
        '"1,250" at character 1 can be read two ways. Type 1250 if the comma marks thousands, or '
        "1.250 if it marks decimals."
    )
    thousands = "Leave out the marks between thousands: type "
    assert message("1,250,000*x") == f'{thousands}1250000 for "1,250,000" at character 1.'
    assert message("1,250.5*x") == f'{thousands}1250.5 for "1,250.5" at character 1.'
    assert message("1,5,2*x") == (
        '"1,5,2" at character 1 is not a number. Write decimals with a point, and nothing between '
        "thousands."
    )
    assert message(",5*x").endswith(', not ",". Type 0.5 if ",5" is a decimal.')
    assert message("20 + 1.250.000*x") == f'{thousands}1250000 for "1.250.000" at character 6.'
    assert message("max(0; 1)") == (
        'Unexpected ";" at character 6. Separate two values with a comma and a space.'
    )


def _with_commas(value: str) -> set[str]:
    """A number written the ways of other countries that put a comma in it."""
    whole, _, decimals = value.partition(".")
    threes = f"{int(whole):,}"
    indian = re.sub(r"(?<=\d)(?=(\d\d)+$)", ",", whole[:-3]) + "," + whole[-3:]
    ways = {f"{threes}{'.' if decimals else ''}{decimals}"}
    if len(whole) > 3:
        ways.add(f"{indian}{'.' if decimals else ''}{decimals}")
    if decimals:
        ways |= {f"{whole},{decimals}", f"{threes.replace(',', '.')},{decimals}"}
    return {way for way in ways if "," in way}


NUMBERS = ["0.5", "0.125", "1.5", "12.25", "125.125", "1250", "1250.5", "12500", "1250.125"]
NUMBERS += ["100000", "1250000", "1250000.75", "12500000.5"]


@pytest.mark.parametrize("around", ["{}", "sqrt({})", "max(0, {})", "max({}, 0)", "max(0,{})"])
@pytest.mark.parametrize("value", NUMBERS)
def test_a_number_with_a_comma_in_it_is_never_read_as_another(value: str, around: str) -> None:
    """However a country writes a number, the formula is refused, and among the readings the
    refusal names, typed as it says, is the number meant."""
    meant = math.sqrt(float(value)) if "sqrt" in around else float(value)
    for way in _with_commas(value):
        text = around.format(way)
        with pytest.raises(FormulaError) as error:
            parse(text)
        words = str(error.value)
        if way.count(".") > 1 or (around.startswith("max") and text.count(",") > 2):
            continue  # refused at its second point, or in words for any number of commas
        if around == "max(0,{})":
            continue  # named with the 0 before it
        run = re.search(r'"([^"]+)"', words)
        assert run is not None
        told = re.findall(r"(?:[Tt]ype|thousands,|thousands, or) (\S+) (?:if|for)", words)
        assert told, words
        readings = [read(text.replace(run[1], typed))(0.0, 0.0, 0.0) for typed in told]
        assert meant in readings, (text, words)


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
