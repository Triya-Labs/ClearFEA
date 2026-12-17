// SPDX-License-Identifier: AGPL-3.0-or-later
// The formula's grammar (M21.14, ADR-293), held to the cases worker/tests/test_formula.py writes
// into fixtures/formulas.json from the worker's own parser, so that the browser refuses exactly
// what the deck generator refuses, with the same words, and reads the same values.
import { describe, expect, it } from "vitest";
import fixture from "../fixtures/formulas.json";
import {
  FORMULA_MAX_LENGTH,
  FormulaError,
  formulaProblem,
  parseFormula,
  readFormula,
} from "../src/formula";

type Point = [number, number, number];

function thrown(run: () => unknown): FormulaError {
  try {
    run();
  } catch (error) {
    if (error instanceof FormulaError) return error;
    throw error;
  }
  throw new Error("nothing was thrown");
}

describe("the shared cases", () => {
  it("has cases of every kind", () => {
    expect(fixture.values.length).toBeGreaterThan(20);
    expect(new Set(fixture.refused.map((r) => r.kind))).toEqual(
      new Set(["empty", "too_long", "too_deep", "number", "syntax", "unknown_name", "arguments"]),
    );
    expect(fixture.notFinite.length).toBeGreaterThan(10);
  });

  it.each(fixture.values)("$expression at $at is $value", ({ expression, at, value }) => {
    const [x, y, z] = at as Point;
    const got = readFormula(expression).evaluate(x, y, z);
    // The worker's math library and the browser's may differ in the last bit of a function.
    expect(Math.abs(got - value)).toBeLessThanOrEqual(1e-12 * Math.max(1, Math.abs(value)));
  });

  it.each(fixture.refused)("refuses $expression", ({ expression, kind, message }) => {
    const error = thrown(() => parseFormula(expression));
    expect([error.kind, error.message]).toEqual([kind, message]);
    expect(formulaProblem(expression)).toBe(message);
  });

  it.each(fixture.notFinite)("$expression at $at: $message", ({ expression, at, message }) => {
    const [x, y, z] = at as Point;
    const formula = readFormula(expression);
    const error = thrown(() => formula.evaluate(x, y, z));
    expect([error.kind, error.message]).toEqual(["not_finite", message]);
  });
});

describe("a formula", () => {
  it("is read once and evaluated at many points", () => {
    const formula = readFormula("sqrt(x^2 + y^2) + z");
    expect(formula.evaluate(1, 0, 0)).toBe(1);
    expect(formula.evaluate(3, 4, 2)).toBe(7);
    expect(formulaProblem(formula.text)).toBeNull();
  });

  it("counts characters as the worker does, one outside the BMP as one", () => {
    const long = `x${" ".repeat(FORMULA_MAX_LENGTH - 2)}\u{1d465}`;
    expect(long.length).toBe(FORMULA_MAX_LENGTH + 1);
    expect(thrown(() => parseFormula(long)).message).toBe(
      'Unexpected "\u{1d465}" at character 500.',
    );
  });

  it("never runs the text", () => {
    for (const text of ["constructor", "__proto__", "toString(1)", "x.y"]) {
      expect(formulaProblem(text)).not.toBeNull();
    }
  });
});
