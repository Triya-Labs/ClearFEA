// SPDX-License-Identifier: AGPL-3.0-or-later
// The keyword preview (M22.10, ADR-173 reading 4, ADR-365): the lines of solver input one item of
// the setup wrote, read from a run's stored solver input. Pure: it reads a deck's lines and never
// writes one. The deck generator (worker/clearfea_worker/deck/generator.py) writes a comment line
// before each support, material and load that begins with the item's kind and its id
// ('** Pressure pressure-1 "Pressure 1", faces 2, 3: …'), and before each load case and
// combination one that names its id in brackets ('** Load case 1 "Pressure" (lc-1), step 1: …',
// '** Step 1: load case 1 "Pressure" (lc-1)', '** Combination "Both" (co-1): …'). An item's lines
// are that mark and what the generator wrote under it: its continuation comments, and the
// keywords of its own kind (a support's or a fixed temperature's node set, a material's cards, a
// load case's whole step). A line further on that names the item's node set (S1 under
// *BOUNDARY) or material (*SOLID SECTION, …, MATERIAL=M1) is the item's too, shown after a gap. A load's keywords are written together with
// every other load's (one *CLOAD, gravity summed), so a load's lines are its comments alone, which
// give its values as entered and in SI.

/** One line of the preview: a line of the solver input, a gap where lines between are left out,
 * or how many more data lines a keyword has that are not shown. */
export type DeckLine = { kind: "line"; text: string } | { kind: "gap" } | { kind: "more"; count: number };

/** How many data lines of one keyword are shown (a node set may hold thousands). */
export const DATA_SHOWN = 8;

/** The kinds the generator names at the start of an item's mark, in its words. */
export const MARKED_KINDS = [
  "Fixed support",
  "Frictionless support",
  "Elastic support",
  "Cylindrical support",
  "Prescribed displacement",
  "Symmetry",
  "Material",
  "Pressure by formula",
  "Pressure",
  "Force",
  "Remote load",
  "Hydrostatic pressure",
  "Bearing load",
  "Line load",
  "Gravity",
  "Acceleration",
  "Temperature change",
  "Centrifugal load",
  "Fixed temperature",
  "Heat flux",
  "Heat flow",
  "Perfectly insulated",
  "Heat generation",
  "Convection",
  "Radiation",
] as const;

/** Kinds whose own node set follows the mark (`*NSET, NSET=S1`, `T1`). */
const OWN_SET = new Set([
  "Fixed support",
  "Frictionless support",
  "Elastic support",
  "Cylindrical support",
  "Prescribed displacement",
  "Symmetry",
  "Fixed temperature",
]);

/** A material's cards, as the generator writes them after its mark. */
const MATERIAL_CARDS = new Set(["*MATERIAL", "*ELASTIC", "*DENSITY", "*EXPANSION", "*CONDUCTIVITY", "*SPECIFIC HEAT", "*PLASTIC"]);

const ITEM_MARK = new RegExp(`^(${MARKED_KINDS.join("|")}) (\\S+)(?: "|$)`);
const CASE_MARK = /^Load case \d+ "/;
const STEP_MARK = /^Step \d+: load case \d+ "/;
const COMBINATION_MARK = /^Combination "/;
/** The id in brackets after a load case's or combination's quoted name. */
const BRACKETED_ID = /" \(([^\s()]+)\)(?:,|:|$)/;
/** Comment lines that begin something no item owns: they end the item before them. */
const HEADINGS = [
  /^Body \d/,
  /^\d+ nodes, /,
  /^Nodes held by /,
  /^Elastic supports: /,
  /^Bonds /,
  /^Bond of faces /,
  /^Heat bond of faces /,
  /^Load cases /,
  /^Temperatures by formula/,
  /^Warning: /,
  /^ClearFEA solver input/,
  /^Geometry /,
];

type Starter = { kind: "mark"; what: string } | { kind: "heading" } | null;

/** What a comment line's text (after "** ") begins, if it begins anything. */
function starts(text: string): Starter {
  const item = ITEM_MARK.exec(text);
  if (item !== null) return { kind: "mark", what: item[1] ?? "" };
  if (STEP_MARK.test(text)) return { kind: "mark", what: "step" };
  if (CASE_MARK.test(text)) return { kind: "mark", what: "case" };
  if (COMBINATION_MARK.test(text)) return { kind: "mark", what: "combination" };
  if (HEADINGS.some((h) => h.test(text))) return { kind: "heading" };
  return null;
}

/** The id a mark names, from its lines joined as the generator wrapped them. */
function markId(what: string, text: string): string | null {
  if (what === "step" || what === "case" || what === "combination") return BRACKETED_ID.exec(text)?.[1] ?? null;
  return ITEM_MARK.exec(text)?.[2] ?? null;
}

/** A keyword line's keyword, upper case, without its parameters ("*NSET"). */
function keywordOf(line: string): string {
  return (line.split(",")[0] ?? "").trim().toUpperCase();
}

/** The value of a keyword line's parameter ("NSET"), if it names one. */
function parameter(line: string, name: string): string | null {
  for (const part of line.split(",").slice(1)) {
    const [key, value] = part.split("=");
    if (key?.trim().toUpperCase() === name && value !== undefined) return value.trim();
  }
  return null;
}

type Block = {
  id: string;
  what: string;
  /** Whether the block took its own node set already. */
  tookSet: boolean;
  /** Whether a keyword of the block is open, whose data lines are its. */
  inKeyword: boolean;
  /** Data lines of the open keyword so far. */
  data: number;
};

/**
 * Reads a deck line by line (so that a large one need not be held whole) and gives each marked
 * item's lines. `push` every line in order, then `finish`.
 */
export class KeywordReader {
  private readonly items = new Map<string, DeckLine[]>();
  private readonly sets = new Map<string, string>();
  /** A material's name in the deck (M1) to its id. */
  private readonly materials = new Map<string, string>();
  private block: Block | null = null;
  private comments: string[] = [];
  /** The last keyword line, and the item whose reference took it in. */
  private keyword = "";
  private keywordTaken = new Set<string>();
  /** Data lines of the last keyword taken for a reference, per item. */
  private referenceData = new Map<string, number>();

  private linesOf(id: string): DeckLine[] {
    let lines = this.items.get(id);
    if (lines === undefined) {
      lines = [];
      this.items.set(id, lines);
    }
    return lines;
  }

  private add(id: string, line: DeckLine) {
    this.linesOf(id).push(line);
  }

  /** Puts a gap before an item's lines that do not follow on from those it has. */
  private gapBefore(id: string) {
    const lines = this.items.get(id);
    if (lines !== undefined && lines.length > 0 && lines[lines.length - 1]?.kind !== "gap") lines.push({ kind: "gap" });
  }

  private close() {
    if (this.block !== null) this.closeData(this.block.id, this.block.data);
    this.block = null;
  }

  /** Counts the data lines of a keyword past those shown. */
  private closeData(id: string, data: number) {
    if (data > DATA_SHOWN) this.add(id, { kind: "more", count: data - DATA_SHOWN });
  }

  /** The comment lines gathered since the last line of another kind, split where each begins something. */
  private flushComments() {
    const run = this.comments;
    this.comments = [];
    let k = 0;
    while (k < run.length) {
      const first = run[k] ?? "";
      const starter = starts(first.slice(3));
      // The lines up to the next that begins something are one unit.
      let end = k + 1;
      while (end < run.length && starts((run[end] ?? "").slice(3)) === null) end += 1;
      const unit = run.slice(k, end);
      k = end;
      if (starter === null) {
        // Continues the open item (a material's density), or no item.
        if (this.block !== null && !this.block.inKeyword) for (const line of unit) this.add(this.block.id, { kind: "line", text: line });
        else if (this.block !== null) {
          // A comment after a keyword's data closes that keyword; a material's next comment is its own.
          this.closeData(this.block.id, this.block.data);
          this.block.inKeyword = false;
          this.block.data = 0;
          if (this.block.what === "Material" || this.block.what === "step") {
            for (const line of unit) this.add(this.block.id, { kind: "line", text: line });
          } else this.close();
        }
        continue;
      }
      this.close();
      if (starter.kind === "heading") continue;
      const id = markId(starter.what, unit.map((line) => line.slice(3)).join(" "));
      if (id === null) continue;
      this.gapBefore(id);
      for (const line of unit) this.add(id, { kind: "line", text: line });
      this.block = { id, what: starter.what, tookSet: false, inKeyword: false, data: 0 };
    }
  }

  /** Whether a keyword line opens or carries on the open block. */
  private takesKeyword(block: Block, line: string): boolean {
    const keyword = keywordOf(line);
    if (block.what === "step") return true;
    if (block.what === "Material") {
      const name = keyword === "*MATERIAL" ? parameter(line, "NAME") : null;
      if (name !== null) this.materials.set(name.toUpperCase(), block.id);
      return MATERIAL_CARDS.has(keyword);
    }
    if (OWN_SET.has(block.what) && !block.tookSet && keyword === "*NSET") {
      const name = parameter(line, "NSET");
      if (name === null) return false;
      block.tookSet = true;
      this.sets.set(name.toUpperCase(), block.id);
      return true;
    }
    return false;
  }

  /** Takes the deck's next line. */
  push(raw: string) {
    const line = raw.replace(/\r$/, "");
    if (line.startsWith("**")) {
      this.comments.push(line);
      return;
    }
    if (this.comments.length > 0) this.flushComments();
    if (line.startsWith("*")) {
      // Leaves the references of the keyword before.
      for (const [id, data] of this.referenceData) this.closeData(id, data);
      this.referenceData.clear();
      this.keyword = line;
      this.keywordTaken = new Set();
      const block = this.block;
      if (block !== null) {
        this.closeData(block.id, block.data);
        block.data = 0;
        if (this.takesKeyword(block, line)) {
          block.inKeyword = true;
          this.add(block.id, { kind: "line", text: line });
          if (block.what === "step" && keywordOf(line) === "*END STEP") this.close();
          // The item's own set is not a reference to it.
          if (block.what !== "step") return;
        } else this.close();
      }
      // A keyword that names an item's node set or material refers to the item
      // (*SOLID SECTION, ELSET=B1, MATERIAL=M1).
      const named = parameter(line, "NSET");
      const material = parameter(line, "MATERIAL");
      const owner =
        named !== null ? this.sets.get(named.toUpperCase()) : material !== null ? this.materials.get(material.toUpperCase()) : undefined;
      if (owner !== undefined && keywordOf(line) !== "*NSET") {
        this.gapBefore(owner);
        this.add(owner, { kind: "line", text: line });
        this.keywordTaken.add(owner);
      }
      return;
    }
    if (this.block?.inKeyword) {
      this.block.data += 1;
      if (this.block.data <= DATA_SHOWN) this.add(this.block.id, { kind: "line", text: line });
      // A load case's step also holds the lines of the supports' sets.
      if (this.block.what !== "step") return;
    }
    // A data line that names an item's node set first (S1, 1, 3 under *BOUNDARY).
    const first = (line.split(",")[0] ?? "").trim().toUpperCase();
    const owner = this.sets.get(first);
    if (owner === undefined || this.keyword === "") return;
    if (!this.keywordTaken.has(owner)) {
      this.gapBefore(owner);
      this.add(owner, { kind: "line", text: this.keyword });
      this.keywordTaken.add(owner);
    }
    const data = (this.referenceData.get(owner) ?? 0) + 1;
    this.referenceData.set(owner, data);
    if (data <= DATA_SHOWN) this.add(owner, { kind: "line", text: line });
  }

  /** Each marked item's lines, by its id. */
  finish(): Map<string, readonly DeckLine[]> {
    if (this.comments.length > 0) this.flushComments();
    this.close();
    for (const [id, data] of this.referenceData) this.closeData(id, data);
    this.referenceData.clear();
    return this.items;
  }
}

/** Each marked item's lines in a whole deck's text, by its id. */
export function keywordLines(deck: string): Map<string, readonly DeckLine[]> {
  const reader = new KeywordReader();
  for (const line of deck.split("\n")) reader.push(line);
  return reader.finish();
}

/** Reads a deck as it streams in, line by line (fetch's body), into each marked item's lines. */
export async function readKeywordLines(body: ReadableStream<Uint8Array>): Promise<Map<string, readonly DeckLine[]>> {
  const reader = new KeywordReader();
  const decoder = new TextDecoder();
  const stream = body.getReader();
  let rest = "";
  for (;;) {
    const { done, value } = await stream.read();
    rest += done ? decoder.decode() : decoder.decode(value, { stream: true });
    const lines = rest.split("\n");
    rest = done ? "" : (lines.pop() ?? "");
    for (const line of lines) reader.push(line);
    if (done) break;
  }
  return reader.finish();
}
