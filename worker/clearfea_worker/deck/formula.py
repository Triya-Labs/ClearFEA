# SPDX-License-Identifier: AGPL-3.0-or-later
"""A value given by a formula in the position x, y, z (M21.14, ADR-293): its grammar, parser and
evaluator.

Physics-critical: the deck generator writes what this evaluates. Pure, no I/O. The grammar and
every message are those of packages/spec/src/formula.ts, which the browser and the API check a
formula with; both are held to packages/spec/fixtures/formulas.json. Never ``eval``: the text
is parsed here into a tree of the operations below and nothing else.

    formula  := sum
    sum      := product (("+" | "-") product)*
    product  := unary (("*" | "/") unary)*
    unary    := ("+" | "-") unary | power
    power    := primary (("^" | "**") unary)?
    primary  := number | "x" | "y" | "z" | "pi" | function "(" sum ("," sum)* ")" | "(" sum ")"

So -x^2 is -(x^2), 2^3^2 is 2^(3^2) and 2^-1 is a half, as in written mathematics (and Python).
Names are read in either case. The point is the only decimal mark and the comma only separates a
function's values, so a comma between two digits that could be a mark inside one number (1,5 or
1,250) is refused with what to type for each reading (``_comma_problem``; M24.38, ADR-411).
Angles are in radians. Every value the formula takes on the way, not only its result, must be a
finite number: a square root of a negative number, a logarithm of zero, a division by zero or an
overflow anywhere is an error, with the operation that gave it, so that the two implementations
agree on every point (a JavaScript 1/(1/0) would be 0).
"""

import math
import re
from collections.abc import Callable
from dataclasses import dataclass

#: The longest formula, in characters (the schema's maxLength too).
MAX_LENGTH = 500
#: How deeply a formula may nest signs, powers, parentheses and function calls.
MAX_DEPTH = 50

#: The names of the position's coordinates, in the order evaluate takes them.
VARIABLES = ("x", "y", "z")

#: Each function by name: its fewest and most arguments (None: any number from the fewest).
FUNCTIONS: dict[str, tuple[int, int | None]] = {
    "sqrt": (1, 1),
    "abs": (1, 1),
    "exp": (1, 1),
    "ln": (1, 1),
    "log10": (1, 1),
    "sin": (1, 1),
    "cos": (1, 1),
    "tan": (1, 1),
    "asin": (1, 1),
    "acos": (1, 1),
    "atan": (1, 1),
    "atan2": (2, 2),
    "sinh": (1, 1),
    "cosh": (1, 1),
    "tanh": (1, 1),
    "min": (2, None),
    "max": (2, None),
}

_ONE_ARGUMENT: dict[str, Callable[[float], float]] = {
    "sqrt": math.sqrt,
    "abs": abs,
    "exp": math.exp,
    "ln": math.log,
    "log10": math.log10,
    "sin": math.sin,
    "cos": math.cos,
    "tan": math.tan,
    "asin": math.asin,
    "acos": math.acos,
    "atan": math.atan,
    "sinh": math.sinh,
    "cosh": math.cosh,
    "tanh": math.tanh,
}

_FUNCTION_LIST = ", ".join(list(FUNCTIONS)[:-1]) + " and " + list(FUNCTIONS)[-1]

#: The spaces between tokens: ASCII only, as in formula.ts (Unicode's lists differ by language).
_SPACE = " \t\n\r"

#: A token at a position, ASCII digits and letters only.
_TOKEN = re.compile(
    r"(?P<number>(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?)"
    r"|(?P<name>[A-Za-z_][A-Za-z0-9_]*)"
    r"|(?P<op>\*\*|[-+*/^(),])"
)


#: Two numbers with a comma and nothing else between them that could be one number: 1,5 and 1,250;
#: 1,250.5 with its thousands marked by a comma; 1.250,5 with them marked by a point. Any other
#: pair (0,1.5 or 1.5,2 or 1e3,5) is no number in any country, so its comma separates two values.
_COULD_BE_ONE = re.compile(
    r"(?:[0-9]+,[0-9]+|[1-9][0-9]{0,2},[0-9]{3}\.[0-9]*|[1-9][0-9]{0,2}\.[0-9]{3},[0-9]+)"
    r"(?:[eE][+-]?[0-9]+)?"
)

#: A number whose commas mark its thousands: 1,250 and 1,250,000.5, or India's 12,50,000.
_COMMAS_BETWEEN = re.compile(
    r"(?:[1-9][0-9]{0,2}(?:,[0-9]{3})+|[1-9][0-9]?(?:,[0-9]{2})+,[0-9]{3})(?:\.[0-9]*)?"
    r"(?:[eE][+-]?[0-9]+)?"
)

#: A number whose points mark its thousands, 1.250.000: more points than a number has.
_POINTS_BETWEEN = re.compile(r"[1-9][0-9]{0,2}(?:\.[0-9]{3}){2,}(?:[eE][+-]?[0-9]+)?")

#: The digits after a comma that nothing stands before, as in ,5 for 0.5.
_DECIMALS = re.compile(r"[0-9]+(?:[eE][+-]?[0-9]+)?")


def _comma_problem(run: str, at: int, separates: bool) -> str:
    """What is wrong with ``run``, numbers joined by commas without a space whose first two could
    be one number, and what to type for each thing it can mean. ``separates``: whether a comma
    can separate two values where it stands, which it can only in the parentheses of min, max and
    atan2."""
    here = f'"{run}" at character {at}'
    one_comma = run.count(",") == 1
    if separates and not one_comma:
        return (
            f"{here} can be read more than one way. Write decimals with a point, nothing between "
            "thousands, and a space after each comma that separates two values."
        )
    thousands = run.replace(",", "") if _COMMAS_BETWEEN.fullmatch(run) else None
    # The point marks the decimals of 1,250.5 but the thousands of 1.250,5.
    decimals = (
        run.replace(".", "").replace(",", ".")
        if one_comma and (thousands is None or "." not in run)
        else None
    )
    if separates:
        apart = f"or {run.replace(',', ', ')} with a space if it separates two values."
        if thousands is not None and decimals is not None:
            return (
                f"{here} can be read three ways. Type {thousands} if the comma marks thousands, "
                f"{decimals} if it marks decimals, {apart}"
            )
        number, marks = (decimals, "decimals") if thousands is None else (thousands, "thousands")
        return f"{here} can be read two ways. Type {number} if the comma marks {marks}, {apart}"
    if thousands is not None and decimals is not None:
        return (
            f"{here} can be read two ways. Type {thousands} if the comma marks thousands, or "
            f"{decimals} if it marks decimals."
        )
    if decimals is not None:
        return f"Write decimals with a point: type {decimals} for {here}."
    if thousands is not None:
        return f"Leave out the marks between thousands: type {thousands} for {here}."
    return f"{here} is not a number. Write decimals with a point, and nothing between thousands."


class FormulaError(ValueError):
    """A formula that cannot be read, or a value it does not give.

    ``kind`` is one of: empty, too_long, too_deep, number, syntax, unknown_name, arguments (when
    it is read) and not_finite (when it is evaluated); the message says what is wrong in plain
    words, with the character (counted from 1) where it is."""

    def __init__(self, kind: str, message: str) -> None:
        super().__init__(message)
        self.kind = kind


@dataclass(frozen=True)
class _Token:
    kind: str  # number, name, op, end
    text: str
    at: int  # 1-based character of its start


def _tokens(text: str) -> list[_Token]:
    out: list[_Token] = []
    k = 0
    while True:
        while k < len(text) and text[k] in _SPACE:
            k += 1
        if k == len(text):
            out.append(_Token("end", "", k + 1))
            return out
        match = _TOKEN.match(text, k)
        if match is None:
            hint = " Separate two values with a comma and a space." if text[k] == ";" else ""
            raise FormulaError("syntax", f'Unexpected "{text[k]}" at character {k + 1}.{hint}')
        kind = match.lastgroup or "op"
        out.append(_Token(kind, match.group(kind), k + 1))
        k = match.end()


#: A parsed formula: a tree of tuples, ("number", value), ("variable", index), ("negate", a),
#: ("binary", operator, a, b) or ("call", name, [arguments]).
type Node = tuple


class _Parser:
    def __init__(self, text: str) -> None:
        self.tokens = _tokens(text)
        self.k = 0
        self.depth = 0
        #: Whether a comma here separates two values: in the parentheses of min, max and atan2.
        self.separates = False

    @property
    def token(self) -> _Token:
        return self.tokens[self.k]

    def take(self) -> _Token:
        token = self.tokens[self.k]
        self.k += 1
        return token

    def formula(self) -> Node:
        node = self.sum()
        token = self.token
        if token.kind == "end":
            return node
        if token.text == ")":
            raise FormulaError(
                "syntax", f'Unexpected ")" at character {token.at}: it closes no "(".'
            )
        if token.kind in ("number", "name") or token.text == "(":
            raise FormulaError(
                "syntax",
                f'Expected an operator before "{token.text}" at character {token.at}. '
                "Write * for a product.",
            )
        raise FormulaError("syntax", f'Unexpected "{token.text}" at character {token.at}.')

    def sum(self) -> Node:
        node = self.product()
        while self.token.text in ("+", "-"):
            op = self.take().text
            node = ("binary", op, node, self.product())
        return node

    def product(self) -> Node:
        node = self.unary()
        while self.token.text in ("*", "/"):
            op = self.take().text
            node = ("binary", op, node, self.unary())
        return node

    def refuse_comma_in(self, token: _Token) -> None:
        """Refuses the number ``token``, just taken, when a comma joins it to the next one and the
        two could be one number (M24.38, ADR-411): max(0, 1,5*x) is neither the largest of 0, 1
        and 5x nor that of 0 and 1.5x until it says which."""
        run = token.text
        for k in range(self.k, len(self.tokens) - 1, 2):
            comma, following = self.tokens[k], self.tokens[k + 1]
            if comma.text != "," or comma.at != token.at + len(run):
                break
            if following.kind != "number" or following.at != comma.at + 1:
                break
            run += "," + following.text
            if k == self.k and not _COULD_BE_ONE.fullmatch(run):
                return
        if run != token.text:
            raise FormulaError("syntax", _comma_problem(run, token.at, self.separates))

    def refuse_points_in(self, token: _Token) -> None:
        """Refuses 1.250.000, read as the numbers 1.250 and .000 in a row, with what to type."""
        run = token.text
        for following in self.tokens[self.k :]:
            if following.kind != "number" or following.at != token.at + len(run):
                break
            run += following.text
        if _POINTS_BETWEEN.fullmatch(run):
            raise FormulaError(
                "syntax",
                f"Leave out the marks between thousands: type {run.replace('.', '')} for "
                f'"{run}" at character {token.at}.',
            )

    def within(self, separates: bool) -> Node:
        """The sum inside a pair of parentheses, where a comma separates two values or cannot."""
        outside, self.separates = self.separates, separates
        node = self.sum()
        self.separates = outside
        return node

    def deeper(self, at: int) -> None:
        self.depth += 1
        if self.depth > MAX_DEPTH:
            raise FormulaError(
                "too_deep",
                f"The formula nests more than {MAX_DEPTH} levels deep at character {at}.",
            )

    def unary(self) -> Node:
        token = self.token
        self.deeper(token.at)
        try:
            if token.text in ("+", "-"):
                self.take()
                inner = self.unary()
                return inner if token.text == "+" else ("negate", inner)
            return self.power()
        finally:
            self.depth -= 1

    def power(self) -> Node:
        base = self.primary()
        if self.token.text in ("^", "**"):
            self.take()
            return ("binary", "^", base, self.unary())
        return base

    def primary(self) -> Node:
        token = self.take()
        if token.kind == "number":
            self.refuse_comma_in(token)
            self.refuse_points_in(token)
            value = float(token.text)
            if not math.isfinite(value):
                raise FormulaError(
                    "number", f'The number "{token.text}" at character {token.at} is too large.'
                )
            return ("number", value)
        if token.kind == "name":
            return self.named(token)
        if token.text == "(":
            node = self.within(False)
            if self.token.text != ")":
                raise FormulaError(
                    "syntax", f'A ")" is missing for the "(" at character {token.at}.'
                )
            self.take()
            return node
        if token.kind == "end":
            raise FormulaError(
                "syntax", 'The formula ends where a number, x, y, z or "(" is expected.'
            )
        following = self.token
        decimal = (
            f' Type 0.{following.text} if ",{following.text}" is a decimal.'
            if token.text == ","
            and following.at == token.at + 1
            and _DECIMALS.fullmatch(following.text)
            else ""
        )
        raise FormulaError(
            "syntax",
            f'Expected a number, x, y, z or "(" at character {token.at}, not "{token.text}".'
            f"{decimal}",
        )

    def named(self, token: _Token) -> Node:
        name = token.text.lower()
        if name in VARIABLES or name == "pi":
            if self.token.text == "(":
                raise FormulaError(
                    "syntax",
                    f'Expected an operator before "(" at character {self.token.at}. '
                    "Write * for a product.",
                )
            if name == "pi":
                return ("number", math.pi)
            return ("variable", VARIABLES.index(name))
        if name not in FUNCTIONS:
            hint = (
                " Write ln(...) for the natural logarithm, or log10(...) for base 10."
                if name == "log"
                else " Write exp(...) for e to a power."
                if name == "e"
                else f" Use x, y, z, pi and the functions {_FUNCTION_LIST}."
            )
            raise FormulaError(
                "unknown_name", f'Unknown name "{token.text}" at character {token.at}.{hint}'
            )
        if self.token.text != "(":
            raise FormulaError(
                "syntax", f"{token.text} at character {token.at} is a function: write {name}(...)."
            )
        opening = self.take()
        self.deeper(opening.at)
        several = FUNCTIONS[name][1] != 1
        try:
            arguments = [self.within(several)]
            while self.token.text == ",":
                self.take()
                arguments.append(self.within(several))
        finally:
            self.depth -= 1
        if self.token.text != ")":
            raise FormulaError("syntax", f'A ")" is missing for the "(" at character {opening.at}.')
        self.take()
        fewest, most = FUNCTIONS[name]
        if len(arguments) < fewest or (most is not None and len(arguments) > most):
            wanted = (
                f"{fewest} or more arguments"
                if most is None
                else f"{fewest} argument{'s' if fewest > 1 else ''}"
            )
            raise FormulaError(
                "arguments",
                f"{name} at character {token.at} takes {wanted}, not {len(arguments)}.",
            )
        return ("call", name, arguments)


def parse(text: str) -> Node:
    """The formula's tree; FormulaError, with what is wrong and where, when it cannot be read."""
    if len(text) > MAX_LENGTH:
        raise FormulaError(
            "too_long", f"The formula is {len(text)} characters long; the most is {MAX_LENGTH}."
        )
    if text.strip(_SPACE) == "":
        raise FormulaError("empty", "The formula is empty.")
    return _Parser(text).formula()


type Point = tuple[float, float, float]
type Compiled = Callable[[Point], float]


def _not_finite(what: str) -> FormulaError:
    return FormulaError("not_finite", f"{what} gives no finite number there.")


def _finite(value: float, what: str) -> float:
    if not math.isfinite(value):
        raise _not_finite(what)
    return value


def _compile(node: Node) -> Compiled:
    kind = node[0]
    if kind == "number":
        value = node[1]
        return lambda p: value
    if kind == "variable":
        index = node[1]
        return lambda p: p[index]
    if kind == "negate":
        inner = _compile(node[1])
        return lambda p: -inner(p)
    if kind == "binary":
        return _binary(node[1], _compile(node[2]), _compile(node[3]))
    name, arguments = node[1], [_compile(a) for a in node[2]]
    return _call(name, arguments)


def _binary(op: str, a: Compiled, b: Compiled) -> Compiled:
    what = f'"{op}"'
    if op == "+":
        return lambda p: _finite(a(p) + b(p), what)
    if op == "-":
        return lambda p: _finite(a(p) - b(p), what)
    if op == "*":
        return lambda p: _finite(a(p) * b(p), what)
    if op == "/":

        def divide(p: Point) -> float:
            left, right = a(p), b(p)
            if right == 0.0:
                raise _not_finite(what)
            return _finite(left / right, what)

        return divide

    def power(p: Point) -> float:
        # The operands first, outside the try: FormulaError is a ValueError, and a fault inside
        # them names its own operation, as in formula.ts.
        base, exponent = a(p), b(p)
        try:
            return _finite(math.pow(base, exponent), what)
        except (ValueError, OverflowError):
            raise _not_finite(what) from None

    return power


def _call(name: str, arguments: list[Compiled]) -> Compiled:
    if name in ("min", "max"):
        pick = min if name == "min" else max
        # + 0.0 makes a zero +0: Python's min and max keep the first of -0 and +0 where
        # JavaScript's order them, and atan2 tells the two apart.
        return lambda p: pick(f(p) for f in arguments) + 0.0
    if name == "atan2":
        y, x = arguments
        return lambda p: math.atan2(y(p), x(p))
    function = _ONE_ARGUMENT[name]
    (inner,) = arguments

    def apply(p: Point) -> float:
        value = inner(p)  # outside the try, as in power
        try:
            return _finite(function(value), name)
        except (ValueError, OverflowError):
            raise _not_finite(name) from None

    return apply


@dataclass(frozen=True)
class Formula:
    """A formula read once, to evaluate at many points."""

    text: str
    tree: Node
    _evaluate: Compiled

    def __call__(self, x: float, y: float, z: float) -> float:
        """Its value at (x, y, z), each in the formula's own length unit; FormulaError (kind
        not_finite) naming the operation when a value on the way is not a finite number."""
        return self._evaluate((x, y, z))


def read(text: str) -> Formula:
    """``text`` read once, for evaluating at many points; FormulaError when it cannot be read."""
    tree = parse(text)
    return Formula(text, tree, _compile(tree))
