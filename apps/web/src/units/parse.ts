// SPDX-License-Identifier: AGPL-3.0-or-later
// Reading what is typed in a physical value's field (SPEC 13.7, 6.5; M19.12c, ADR-206).
// Physics-critical. A field takes a bare number, read in the unit its list shows, or a number
// with a unit of the field's kind ("25 mm", "3 ksi", "20 °C"), converted into the unit the list
// shows, through SI, by `toSi` and `fromSi` with the factors of packages/spec/units.json only.
// No factor or offset is written in this file. A unit of another kind is refused, never guessed.
//
// A unit may be typed as the table writes it or in plain keyboard letters: "mm2" or "mm^2" for
// mm², "kg/m3" for kg/m³, "N.m", "N*m", "N-m" or "Nm" for N·m, "degC" or "C" for °C, "ue" for
// µε. That is spelling only: `spelling` drops the marks on both sides before they are compared,
// and a test holds that no two units of one kind are spelt alike once it has. Letter case is
// kept, so mPa is never MPa.
//
// A comma is read as a decimal mark where it can be nothing else, and never as a mark between
// thousands (M24.35, ADR-402): 12,5 is 12.5; 1,250 could be 1250 or 1.25, a thousand times apart,
// so it is refused with what to type for each; 1,250,000 is refused with 1250000. `readNumber` is
// the same reading for a field without a unit.

import { type UnitsTable, unitsTable } from "@clearfea/spec";
import { fromSi, toSi } from "./convert";

/** What the text of a field stands for. */
export type Reading =
  /** Nothing typed. */
  | { kind: "empty" }
  /**
   * A value in the field's unit: the number typed, or the number typed in `typed` converted.
   * `text` is how the field shows it on Enter or once it is left: what was typed, unless that had
   * a unit, a decimal comma or a point that could mark thousands (`asRead`).
   */
  | { kind: "value"; value: number; typed: string | null; text: string }
  /** Text that is not a value of this field, with what to do about it. */
  | { kind: "problem"; problem: string };

/** The most significant digits a converted value keeps. */
const DIGITS = 15;

/**
 * How far a converted value may move, in SI and relative to the value in SI, when it is shortened
 * for showing and storing. The noise of a conversion through SI is a few parts in 10¹⁶ of the SI
 * value; this hides it (68 °F shows as 20 °C, not 20.0000000000001 °C) and stays a hundred times
 * inside the tolerance the frontend and the worker are held to (10⁻¹², the shared fixture).
 */
const SHORTENED = 1e-14;

/** A number, then a unit after optional spaces. The unit is whatever follows the number. */
const WITH_UNIT = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(\S.*)$/;

/** What a field without a unit says of text that is not a number. */
export const NOT_A_NUMBER = "Enter a number, for example 210 or 2.1e5.";

/** The digits and marks a text begins with after its sign, and what follows them. */
const NUMERAL = /^([+-]?)([.,]?\d[\d.,]*)(.*)$/s;

/** One comma that could mark thousands: one to three digits before it, no leading 0, three after. */
const TWO_WAYS = /^[1-9]\d{0,2},\d{3}$/;

/** Marks between thousands: 1,250,000 or 1,250.5; 1.250.000 or 1.250,5; India's 12,50,000. */
const COMMAS_BETWEEN = /^(\d{1,3}(,\d{3})+|\d{1,2}(,\d{2})+,\d{3})(\.\d+)?$/;
const POINTS_BETWEEN = /^\d{1,3}(\.\d{3})+(,\d+)?$/;

/**
 * The text with the decimal comma of the number it begins with written as a point, or the problem
 * with that number's marks (null where only the field knows what to ask for). Text whose number has
 * no comma and at most one point is given back as it is, so a point is always the decimal mark.
 *
 * One comma is the decimal mark unless it could mark thousands (`TWO_WAYS`), and then nothing is
 * read. Marks that can only be between thousands are not read either: the same text can be the
 * three numbers of a point (100,200,300), and typing it without them costs a moment.
 *
 * What a problem says to type keeps the exponent and the unit that were typed: 1250 for 1,250 psi
 * would be 1250 of the field's own unit, and 1250 for 1,250e3 a thousandth of it.
 */
function withPoint(text: string): { text: string } | { problem: string | null } {
  const [, sign = "", numeral = "", rest = ""] = NUMERAL.exec(text) ?? [];
  const commas = numeral.split(",").length - 1;
  const points = numeral.split(".").length - 1;
  if (commas === 0 && points < 2) return { text };
  if (TWO_WAYS.test(numeral)) {
    const thousands = `${sign}${numeral.replace(",", "")}${rest}`;
    const decimals = `${sign}${numeral.replace(",", ".")}${rest}`;
    return { problem: `${text} can be read two ways. Type ${thousands} if the comma marks thousands, or ${decimals} if it marks decimals.` };
  }
  if (commas === 1 && points === 0) {
    const [whole, decimals] = numeral.split(",");
    return { text: `${sign}${whole || "0"}${decimals === "" ? "" : `.${decimals}`}${rest}` };
  }
  const plain = COMMAS_BETWEEN.test(numeral)
    ? numeral.replaceAll(",", "")
    : POINTS_BETWEEN.test(numeral)
      ? numeral.replaceAll(".", "").replace(",", ".")
      : null;
  return { problem: plain === null ? null : `Leave out the marks between thousands: type ${sign}${plain}${rest}.` };
}

/** A number whose point could mark thousands, as round loads are written with one: 1.250, 25.000. */
const POINT_LIKE_THOUSANDS = /^[+-]?[1-9]\d{0,2}\.\d{2}0$/;

/**
 * How a number is shown on Enter or once its field is left: as typed, but 1.250 as 1.25 and 25.000
 * as 25, since to many who write 12,5 they are 1250 and 25000. The reading is the same; the row
 * says it while it is typed ("= 1.25 MPa"), as for a decimal comma.
 */
function asRead(typed: string, value: number): string {
  return POINT_LIKE_THOUSANDS.test(typed.trim()) ? shown(value) : typed;
}

/** Reads the text of a field without a unit: a number, by `withPoint`'s rule for a comma. */
export function readNumber(text: string): Reading {
  const trimmed = text.trim();
  if (trimmed === "") return { kind: "empty" };
  const marked = withPoint(trimmed);
  if ("problem" in marked) return { kind: "problem", problem: marked.problem ?? NOT_A_NUMBER };
  const value = Number(marked.text);
  if (!Number.isFinite(value)) return { kind: "problem", problem: NOT_A_NUMBER };
  return { kind: "value", value, typed: null, text: asRead(marked.text === trimmed ? text : marked.text, value) };
}

/** The kind in words, from its id in the table ("heatTransferCoefficient" -> "heat transfer coefficient"). */
export function kindInWords(kind: string): string {
  return kind.replace(/([A-Z])/g, " $1").toLowerCase();
}

/**
 * A unit as letters alone: superscripts as digits, the micro sign and Greek mu as u, epsilon as
 * e, the degree sign as "deg", which is dropped before C or F alone ("degC", "°C" and "C" are one
 * spelling, but "/s" is not °/s), and the marks between factors (·, *, ., -, spaces, ^) dropped.
 * Case is kept.
 */
export function spelling(unit: string): string {
  return unit
    .replace(/[µμ]/g, "u")
    .replace(/ε/g, "e")
    .replace(/²/g, "2")
    .replace(/³/g, "3")
    .replace(/[·⋅*.\-^\s]/g, "")
    .replace(/[°º]/g, "deg")
    .replace(/deg(?=[CF])/g, "");
}

/** The table's unit of `kind` that `typed` names, as written or spelt in plain letters. */
export function unitNamed(typed: string, kind: string, table: UnitsTable = unitsTable): string | undefined {
  const units = Object.keys(table.kinds[kind]?.units ?? {});
  if (units.includes(typed)) return typed;
  const plain = spelling(typed);
  return units.find((unit) => spelling(unit) === plain);
}

/** The first kind of the table, other than `except`, with a unit that `typed` names. */
function otherKindOf(typed: string, except: string, table: UnitsTable): string | undefined {
  const kinds = Object.keys(table.kinds).filter((kind) => kind !== except);
  return (
    kinds.find((kind) => Object.hasOwn(table.kinds[kind]?.units ?? {}, typed)) ??
    kinds.find((kind) => unitNamed(typed, kind, table) !== undefined)
  );
}

/** The units of a kind as a list in words: "m, cm, mm, in or ft". */
function unitList(kind: string, table: UnitsTable): string {
  const units = Object.keys(table.kinds[kind]?.units ?? {});
  return units.length < 2 ? units.join("") : `${units.slice(0, -1).join(", ")} or ${units.at(-1)}`;
}

/** A value as the field shows it: at most 15 significant digits, no trailing zeros. */
export function shown(value: number): string {
  return String(Number(value.toPrecision(DIGITS)));
}

/**
 * Reads a field's text. `kind` is the field's quantity kind and `unit` the unit its list shows.
 * A comma is read by `withPoint`'s rule first.
 * A bare number is a value in `unit` as typed; a number with a unit of `kind` is converted into
 * `unit` and kept to the fewest significant digits that hold its SI value to one part in 10¹⁴ (15
 * when no fewer do), so the value stored is the value shown.
 */
export function readQuantity(text: string, kind: string, unit: string, table: UnitsTable = unitsTable): Reading {
  const trimmed = text.trim();
  if (trimmed === "") return { kind: "empty" };
  const notANumber = `Enter a number, for example 210 or 2.1e5, or a number with its unit, for example 25 ${unit}.`;
  const marked = withPoint(trimmed);
  if ("problem" in marked) return { kind: "problem", problem: marked.problem ?? notANumber };
  const plain = marked.text;
  const bare = Number(plain);
  if (Number.isFinite(bare)) return { kind: "value", value: bare, typed: null, text: asRead(plain === trimmed ? text : plain, bare) };
  const match = WITH_UNIT.exec(plain);
  const number = Number(match?.[1]);
  const typed = (match?.[2] ?? "").trim();
  // No number, or a number whose exponent is still being typed ("2.1e").
  // A unit never begins with a sign, nor with digits but for the 1 of 1/K: "12-1/K" and "5 1" are
  // typos, not 12 1/K and 5 (ratio), and "1 250 MPa" is a number typed with a space.
  if (match === null || /^[eE][+-]?$/.test(typed) || /^[+-]/.test(typed) || /^(?!1\/)[.,'’]?\d/.test(typed)) {
    return { kind: "problem", problem: notANumber };
  }
  if (!Number.isFinite(number)) return { kind: "problem", problem: "Enter a number small enough to be a value." };
  const named = unitNamed(typed, kind, table);
  if (named === undefined) {
    const other = otherKindOf(typed, kind, table);
    const words = kindInWords(kind);
    const use = `Use ${unitList(kind, table)}.`;
    if (other !== undefined) {
      return { kind: "problem", problem: `${typed} is a unit of ${kindInWords(other)}, not of ${words}. ${use}` };
    }
    return { kind: "problem", problem: `${typed} is not a unit of ${words}. ${use}` };
  }
  // The field's own unit: the number as typed, stored and shown alike.
  if (named === unit) return { kind: "value", value: number, typed: named, text: asRead(match[1] as string, number) };
  if (!Object.hasOwn(table.kinds[kind]?.units ?? {}, unit)) {
    return { kind: "problem", problem: `This field's unit, ${unit}, is not in the units table. Choose a unit from the list first.` };
  }
  const si = toSi(number, named, kind, table);
  const exact = fromSi(si, unit, kind, table);
  if (!Number.isFinite(exact)) {
    return { kind: "problem", problem: `${trimmed} is too large to hold once converted to ${unit}. Enter a smaller value.` };
  }
  // The fewest significant digits whose value, back in SI, is the typed value's SI value to 10⁻¹⁴;
  // when not even 14 do, 15 are kept, which is within a few parts in 10¹⁵ of it.
  let value = Number(exact.toPrecision(DIGITS));
  for (let digits = 1; digits < DIGITS; digits++) {
    const short = Number(exact.toPrecision(digits));
    if (Math.abs(toSi(short, unit, kind, table) - si) <= SHORTENED * Math.abs(si)) {
      value = short;
      break;
    }
  }
  return { kind: "value", value, typed: named, text: shown(value) };
}
