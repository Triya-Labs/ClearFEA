// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * A value given by a formula in the position x, y, z (M21.14, ADR-293): its grammar, parser and
 * evaluator, for the browser's and the API's checks of a formula.
 *
 * The grammar and every message are those of worker/clearfea_worker/deck/formula.py, which writes
 * the deck; both are held to fixtures/formulas.json. Never `eval`: the text is parsed here into a
 * tree of the operations below and nothing else.
 *
 *     formula  := sum
 *     sum      := product (("+" | "-") product)*
 *     product  := unary (("*" | "/") unary)*
 *     unary    := ("+" | "-") unary | power
 *     power    := primary (("^" | "**") unary)?
 *     primary  := number | "x" | "y" | "z" | "pi" | function "(" sum ("," sum)* ")" | "(" sum ")"
 *
 * So -x^2 is -(x^2), 2^3^2 is 2^(3^2) and 2^-1 is a half. Names are read in either case. The point
 * is the only decimal mark and the comma only separates a function's values, so a comma between
 * two digits that could be a mark inside one number (1,5 or 1,250) is refused with what to type
 * for each reading (`commaProblem`; M24.38, ADR-411). Angles are in radians. Every value the
 * formula takes on the way, not only its result, must be a finite number, with the operation that
 * gave it named otherwise, so that the worker and this agree on every point (here 1/(1/0) would be
 * 0 without it).
 */

/** The longest formula, in characters (the schema's maxLength too). */
export const FORMULA_MAX_LENGTH = 500;
/** How deeply a formula may nest signs, powers, parentheses and function calls. */
export const FORMULA_MAX_DEPTH = 50;

const VARIABLES = ["x", "y", "z"] as const;

/** Each function by name: its fewest and most arguments (null: any number from the fewest). */
const FUNCTIONS: Record<string, readonly [number, number | null]> = {
  sqrt: [1, 1],
  abs: [1, 1],
  exp: [1, 1],
  ln: [1, 1],
  log10: [1, 1],
  sin: [1, 1],
  cos: [1, 1],
  tan: [1, 1],
  asin: [1, 1],
  acos: [1, 1],
  atan: [1, 1],
  atan2: [2, 2],
  sinh: [1, 1],
  cosh: [1, 1],
  tanh: [1, 1],
  min: [2, null],
  max: [2, null],
};

const ONE_ARGUMENT: Record<string, (v: number) => number> = {
  sqrt: Math.sqrt,
  abs: Math.abs,
  exp: Math.exp,
  ln: Math.log,
  log10: Math.log10,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
};

const NAMES = Object.keys(FUNCTIONS);
const FUNCTION_LIST = `${NAMES.slice(0, -1).join(", ")} and ${NAMES[NAMES.length - 1]}`;

/** The spaces between tokens: ASCII only, as in formula.py. */
const SPACE = " \t\n\r";

/** A token at a position, ASCII digits and letters only. */
const TOKEN =
  /(?<number>(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?)|(?<name>[A-Za-z_][A-Za-z0-9_]*)|(?<op>\*\*|[-+*/^(),])/y;

/**
 * Two numbers with a comma and nothing else between them that could be one number: 1,5 and 1,250;
 * 1,250.5 with its thousands marked by a comma; 1.250,5 with them marked by a point. Any other
 * pair (0,1.5 or 1.5,2 or 1e3,5) is no number in any country, so its comma separates two values.
 */
const COULD_BE_ONE =
  /^(?:[0-9]+,[0-9]+|[1-9][0-9]{0,2},[0-9]{3}\.[0-9]*|[1-9][0-9]{0,2}\.[0-9]{3},[0-9]+)(?:[eE][+-]?[0-9]+)?$/;

/** A number whose commas mark its thousands: 1,250 and 1,250,000.5, or India's 12,50,000. */
const COMMAS_BETWEEN =
  /^(?:[1-9][0-9]{0,2}(?:,[0-9]{3})+|[1-9][0-9]?(?:,[0-9]{2})+,[0-9]{3})(?:\.[0-9]*)?(?:[eE][+-]?[0-9]+)?$/;

/** A number whose points mark its thousands, 1.250.000: more points than a number has. */
const POINTS_BETWEEN = /^[1-9][0-9]{0,2}(?:\.[0-9]{3}){2,}(?:[eE][+-]?[0-9]+)?$/;

/**
 * What is wrong with `run`, numbers joined by commas without a space whose first two could be one
 * number, and what to type for each thing it can mean. `separates`: whether a comma can separate
 * two values where it stands, which it can only in the parentheses of min, max and atan2.
 */
function commaProblem(run: string, at: number, separates: boolean): string {
  const here = `"${run}" at character ${at}`;
  const oneComma = run.indexOf(",") === run.lastIndexOf(",");
  if (separates && !oneComma) {
    return (
      `${here} can be read more than one way. Write decimals with a point, nothing between ` +
      "thousands, and a space after each comma that separates two values."
    );
  }
  const thousands = COMMAS_BETWEEN.test(run) ? run.replaceAll(",", "") : null;
  // The point marks the decimals of 1,250.5 but the thousands of 1.250,5.
  const decimals =
    oneComma && (thousands === null || !run.includes("."))
      ? run.replace(".", "").replace(",", ".")
      : null;
  if (separates) {
    const apart = `or ${run.replace(",", ", ")} with a space if it separates two values.`;
    if (thousands !== null && decimals !== null) {
      return `${here} can be read three ways. Type ${thousands} if the comma marks thousands, ${decimals} if it marks decimals, ${apart}`;
    }
    const [number, marks] =
      thousands === null ? [decimals, "decimals"] : [thousands, "thousands"];
    return `${here} can be read two ways. Type ${number} if the comma marks ${marks}, ${apart}`;
  }
  if (thousands !== null && decimals !== null) {
    return `${here} can be read two ways. Type ${thousands} if the comma marks thousands, or ${decimals} if it marks decimals.`;
  }
  if (decimals !== null) return `Write decimals with a point: type ${decimals} for ${here}.`;
  if (thousands !== null) {
    return `Leave out the marks between thousands: type ${thousands} for ${here}.`;
  }
  return `${here} is not a number. Write decimals with a point, and nothing between thousands.`;
}

export type FormulaErrorKind =
  | "empty"
  | "too_long"
  | "too_deep"
  | "number"
  | "syntax"
  | "unknown_name"
  | "arguments"
  | "not_finite";

/**
 * A formula that cannot be read, or a value it does not give. The message says what is wrong in
 * plain words, with the character (counted from 1) where it is.
 */
export class FormulaError extends Error {
  readonly kind: FormulaErrorKind;
  constructor(kind: FormulaErrorKind, message: string) {
    super(message);
    this.kind = kind;
    this.name = "FormulaError";
  }
}

interface Token {
  kind: "number" | "name" | "op" | "end";
  text: string;
  /** 1-based character of its start. */
  at: number;
}

/**
 * The text's characters as Python counts them (code points), so that a position in a message is
 * the same in both. Only ASCII is ever read past, so positions agree up to any other character.
 */
function characters(text: string): string[] {
  return Array.from(text);
}

function tokens(text: string): Token[] {
  const out: Token[] = [];
  let k = 0;
  while (true) {
    while (k < text.length && SPACE.includes(text[k] as string)) k += 1;
    if (k === text.length) {
      out.push({ kind: "end", text: "", at: k + 1 });
      return out;
    }
    TOKEN.lastIndex = k;
    const match = TOKEN.exec(text);
    if (match === null || match.groups === undefined) {
      const character = String.fromCodePoint(text.codePointAt(k) as number);
      const hint = character === ";" ? " Separate two values with a comma and a space." : "";
      throw new FormulaError("syntax", `Unexpected "${character}" at character ${k + 1}.${hint}`);
    }
    const groups = match.groups;
    const kind = groups.number !== undefined ? "number" : groups.name !== undefined ? "name" : "op";
    out.push({ kind, text: match[0], at: k + 1 });
    k = TOKEN.lastIndex;
  }
}

/** A parsed formula: a tree of the operations below. */
export type FormulaNode =
  | { kind: "number"; value: number }
  | { kind: "variable"; index: 0 | 1 | 2 }
  | { kind: "negate"; inner: FormulaNode }
  | { kind: "binary"; op: "+" | "-" | "*" | "/" | "^"; a: FormulaNode; b: FormulaNode }
  | { kind: "call"; name: string; arguments: FormulaNode[] };

class Parser {
  private readonly tokens: Token[];
  private k = 0;
  private depth = 0;
  /** Whether a comma here separates two values: in the parentheses of min, max and atan2. */
  private separates = false;

  constructor(text: string) {
    this.tokens = tokens(text);
  }

  private get token(): Token {
    return this.tokens[this.k] as Token;
  }

  /** The next token's text (a call, so that a check of it narrows nothing). */
  private peek(): string {
    return this.token.text;
  }

  private take(): Token {
    const token = this.tokens[this.k] as Token;
    this.k += 1;
    return token;
  }

  formula(): FormulaNode {
    const node = this.sum();
    const token = this.token;
    if (token.kind === "end") return node;
    if (token.text === ")") {
      throw new FormulaError(
        "syntax",
        `Unexpected ")" at character ${token.at}: it closes no "(".`,
      );
    }
    if (token.kind === "number" || token.kind === "name" || token.text === "(") {
      throw new FormulaError(
        "syntax",
        `Expected an operator before "${token.text}" at character ${token.at}. Write * for a product.`,
      );
    }
    throw new FormulaError("syntax", `Unexpected "${token.text}" at character ${token.at}.`);
  }

  private sum(): FormulaNode {
    let node = this.product();
    while (this.peek() === "+" || this.peek() === "-") {
      const op = this.take().text as "+" | "-";
      node = { kind: "binary", op, a: node, b: this.product() };
    }
    return node;
  }

  private product(): FormulaNode {
    let node = this.unary();
    while (this.peek() === "*" || this.peek() === "/") {
      const op = this.take().text as "*" | "/";
      node = { kind: "binary", op, a: node, b: this.unary() };
    }
    return node;
  }

  /**
   * Refuses the number `token`, just taken, when a comma joins it to the next one and the two could
   * be one number (M24.38, ADR-411): max(0, 1,5*x) is neither the largest of 0, 1 and 5x nor that
   * of 0 and 1.5x until it says which.
   */
  private refuseCommaIn(token: Token): void {
    let run = token.text;
    for (let k = this.k; ; k += 2) {
      const comma = this.tokens[k];
      const next = this.tokens[k + 1];
      if (comma?.text !== "," || comma.at !== token.at + run.length) break;
      if (next?.kind !== "number" || next.at !== comma.at + 1) break;
      run += `,${next.text}`;
      if (k === this.k && !COULD_BE_ONE.test(run)) return;
    }
    if (run === token.text) return;
    throw new FormulaError("syntax", commaProblem(run, token.at, this.separates));
  }

  /** Refuses 1.250.000, read as the numbers 1.250 and .000 in a row, with what to type. */
  private refusePointsIn(token: Token): void {
    let run = token.text;
    for (let k = this.k; ; k += 1) {
      const next = this.tokens[k];
      if (next?.kind !== "number" || next.at !== token.at + run.length) break;
      run += next.text;
    }
    if (POINTS_BETWEEN.test(run)) {
      throw new FormulaError(
        "syntax",
        `Leave out the marks between thousands: type ${run.replaceAll(".", "")} for "${run}" at character ${token.at}.`,
      );
    }
  }

  private deeper(at: number): void {
    this.depth += 1;
    if (this.depth > FORMULA_MAX_DEPTH) {
      throw new FormulaError(
        "too_deep",
        `The formula nests more than ${FORMULA_MAX_DEPTH} levels deep at character ${at}.`,
      );
    }
  }

  private unary(): FormulaNode {
    const token = this.token;
    this.deeper(token.at);
    try {
      if (token.text === "+" || token.text === "-") {
        this.take();
        const inner = this.unary();
        return token.text === "+" ? inner : { kind: "negate", inner };
      }
      return this.power();
    } finally {
      this.depth -= 1;
    }
  }

  private power(): FormulaNode {
    const base = this.primary();
    if (this.peek() === "^" || this.peek() === "**") {
      this.take();
      return { kind: "binary", op: "^", a: base, b: this.unary() };
    }
    return base;
  }

  private primary(): FormulaNode {
    const token = this.take();
    if (token.kind === "number") {
      this.refuseCommaIn(token);
      this.refusePointsIn(token);
      const value = Number(token.text);
      if (!Number.isFinite(value)) {
        throw new FormulaError(
          "number",
          `The number "${token.text}" at character ${token.at} is too large.`,
        );
      }
      return { kind: "number", value };
    }
    if (token.kind === "name") return this.named(token);
    if (token.text === "(") {
      const node = this.within(false);
      if (this.peek() !== ")") {
        throw new FormulaError("syntax", `A ")" is missing for the "(" at character ${token.at}.`);
      }
      this.take();
      return node;
    }
    if (token.kind === "end") {
      throw new FormulaError(
        "syntax",
        'The formula ends where a number, x, y, z or "(" is expected.',
      );
    }
    const next = this.token;
    const decimal =
      token.text === "," && next.at === token.at + 1 && /^[0-9]+([eE][+-]?[0-9]+)?$/.test(next.text)
        ? ` Type 0.${next.text} if ",${next.text}" is a decimal.`
        : "";
    throw new FormulaError(
      "syntax",
      `Expected a number, x, y, z or "(" at character ${token.at}, not "${token.text}".${decimal}`,
    );
  }

  /** The sum inside a pair of parentheses, where a comma separates two values or cannot. */
  private within(separates: boolean): FormulaNode {
    const outside = this.separates;
    this.separates = separates;
    const node = this.sum();
    this.separates = outside;
    return node;
  }

  private named(token: Token): FormulaNode {
    const name = token.text.toLowerCase();
    const variable = (VARIABLES as readonly string[]).indexOf(name);
    if (variable >= 0 || name === "pi") {
      if (this.peek() === "(") {
        throw new FormulaError(
          "syntax",
          `Expected an operator before "(" at character ${this.token.at}. Write * for a product.`,
        );
      }
      if (name === "pi") return { kind: "number", value: Math.PI };
      return { kind: "variable", index: variable as 0 | 1 | 2 };
    }
    const limits = Object.hasOwn(FUNCTIONS, name) ? FUNCTIONS[name] : undefined;
    if (limits === undefined) {
      const hint =
        name === "log"
          ? " Write ln(...) for the natural logarithm, or log10(...) for base 10."
          : name === "e"
            ? " Write exp(...) for e to a power."
            : ` Use x, y, z, pi and the functions ${FUNCTION_LIST}.`;
      throw new FormulaError(
        "unknown_name",
        `Unknown name "${token.text}" at character ${token.at}.${hint}`,
      );
    }
    if (this.peek() !== "(") {
      throw new FormulaError(
        "syntax",
        `${token.text} at character ${token.at} is a function: write ${name}(...).`,
      );
    }
    const opening = this.take();
    this.deeper(opening.at);
    const args: FormulaNode[] = [];
    const several = limits[1] !== 1;
    try {
      args.push(this.within(several));
      while (this.peek() === ",") {
        this.take();
        args.push(this.within(several));
      }
    } finally {
      this.depth -= 1;
    }
    if (this.peek() !== ")") {
      throw new FormulaError("syntax", `A ")" is missing for the "(" at character ${opening.at}.`);
    }
    this.take();
    const [fewest, most] = limits;
    if (args.length < fewest || (most !== null && args.length > most)) {
      const wanted =
        most === null
          ? `${fewest} or more arguments`
          : `${fewest} argument${fewest > 1 ? "s" : ""}`;
      throw new FormulaError(
        "arguments",
        `${name} at character ${token.at} takes ${wanted}, not ${args.length}.`,
      );
    }
    return { kind: "call", name, arguments: args };
  }
}

/** The formula's tree; FormulaError, with what is wrong and where, when it cannot be read. */
export function parseFormula(text: string): FormulaNode {
  const length = characters(text).length;
  if (length > FORMULA_MAX_LENGTH) {
    throw new FormulaError(
      "too_long",
      `The formula is ${length} characters long; the most is ${FORMULA_MAX_LENGTH}.`,
    );
  }
  if (characters(text).every((c) => SPACE.includes(c))) {
    throw new FormulaError("empty", "The formula is empty.");
  }
  return new Parser(text).formula();
}

type Point = readonly [number, number, number];
type Compiled = (p: Point) => number;

function notFinite(what: string): FormulaError {
  return new FormulaError("not_finite", `${what} gives no finite number there.`);
}

function finite(value: number, what: string): number {
  if (!Number.isFinite(value)) throw notFinite(what);
  return value;
}

function compile(node: FormulaNode): Compiled {
  switch (node.kind) {
    case "number": {
      const value = node.value;
      return () => value;
    }
    case "variable": {
      const index = node.index;
      return (p) => p[index];
    }
    case "negate": {
      const inner = compile(node.inner);
      return (p) => -inner(p);
    }
    case "binary":
      return binary(node.op, compile(node.a), compile(node.b));
    case "call":
      return call(node.name, node.arguments.map(compile));
  }
}

function binary(op: "+" | "-" | "*" | "/" | "^", a: Compiled, b: Compiled): Compiled {
  const what = `"${op}"`;
  switch (op) {
    case "+":
      return (p) => finite(a(p) + b(p), what);
    case "-":
      return (p) => finite(a(p) - b(p), what);
    case "*":
      return (p) => finite(a(p) * b(p), what);
    case "/":
      return (p) => {
        const left = a(p);
        const right = b(p);
        if (right === 0) throw notFinite(what);
        return finite(left / right, what);
      };
    case "^":
      // Python's math.pow refuses 0 to a negative power and a negative number to a fractional
      // one; here they are Infinity and NaN, refused the same.
      return (p) => finite(a(p) ** b(p), what);
  }
}

function call(name: string, args: Compiled[]): Compiled {
  if (name === "min" || name === "max") {
    const pick = name === "min" ? Math.min : Math.max;
    // + 0 makes a zero +0, as in formula.py, whose min and max do not order -0 and +0.
    return (p) => pick(...args.map((f) => f(p))) + 0;
  }
  if (name === "atan2") {
    const [y, x] = args as [Compiled, Compiled];
    return (p) => Math.atan2(y(p), x(p));
  }
  const fn = ONE_ARGUMENT[name] as (v: number) => number;
  const inner = args[0] as Compiled;
  return (p) => finite(fn(inner(p)), name);
}

/** A formula read once, to evaluate at many points. */
export interface ParsedFormula {
  readonly text: string;
  readonly tree: FormulaNode;
  /**
   * Its value at (x, y, z), each in the formula's own length unit; FormulaError (kind
   * not_finite) naming the operation when a value on the way is not a finite number.
   */
  evaluate(x: number, y: number, z: number): number;
}

/** `text` read once, for evaluating at many points; FormulaError when it cannot be read. */
export function readFormula(text: string): ParsedFormula {
  const tree = parseFormula(text);
  const evaluate = compile(tree);
  return { text, tree, evaluate: (x, y, z) => evaluate([x, y, z]) };
}

/** What is wrong with the formula's text, in the words of the error, or null when it reads. */
export function formulaProblem(text: string): string | null {
  try {
    parseFormula(text);
    return null;
  } catch (error) {
    if (error instanceof FormulaError) return error.message;
    throw error;
  }
}
