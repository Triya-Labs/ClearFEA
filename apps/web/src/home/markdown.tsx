// SPDX-License-Identifier: AGPL-3.0-or-later
// The small part of Markdown a verification case's write-up uses (its reference.md, shown on the
// case's page; SPEC 19.6, M21.6, ADR-301): headings, paragraphs, lists (nested by two spaces),
// tables, code blocks (fenced or indented by four spaces) and, in a line, code, bold, italic, links
// and bare https addresses. The text is read into blocks first (`blocksOf`, pure) and drawn as
// React elements, never as HTML, so nothing in a file can add markup or script to the page. A
// link opens only an https address; any other target is shown as its text.

import { Fragment, type ReactNode } from "react";

export type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "list"; ordered: boolean; items: ListItem[] }
  | { kind: "table"; head: string[]; rows: string[][]; numeric: boolean[] }
  | { kind: "code"; text: string };

export interface ListItem {
  text: string;
  /** A list nested under the item, by two spaces more. */
  children: Block[];
}

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE = /^\s*```/;
const BULLET = /^(\s*)([-*+]|\d+\.)\s+(.*)$/;
const ORDERED = /^\s*\d+\./;
const TABLE_RULE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

/** The cells of a table's row, without its outer bars; `\|` is a bar inside a cell. */
export function cellsOf(line: string): string[] {
  const inner = line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  return inner.split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll("\\|", "|"));
}

/** The lines of a text, read past their end as empty. */
class Lines {
  private readonly lines: string[];
  constructor(text: string) {
    this.lines = text.replaceAll("\r\n", "\n").split("\n");
  }
  get length(): number {
    return this.lines.length;
  }
  at(n: number): string {
    return this.lines[n] ?? "";
  }
  blank(n: number): boolean {
    return this.at(n).trim() === "";
  }
}

/** A line that starts a table: a row of cells over its rule. */
function startsTable(lines: Lines, at: number): boolean {
  return lines.at(at).trimStart().startsWith("|") && at + 1 < lines.length && TABLE_RULE.test(lines.at(at + 1));
}

/** Whether a line starts another block, so that a paragraph ends before it. */
function startsBlock(lines: Lines, at: number): boolean {
  const line = lines.at(at);
  return HEADING.test(line) || FENCE.test(line) || BULLET.test(line) || startsTable(lines, at);
}

/** The width a line is indented by, a tab counting four. */
function indentOf(line: string): number {
  const space = /^[ \t]*/.exec(line)?.[0] ?? "";
  return [...space].reduce((width, c) => width + (c === "\t" ? 4 : 1), 0);
}

/** A number, alone or with its unit and a difference after it, as a table's numeric cell starts. */
const NUMERIC = /^[−+-]?\d[\d,. ]*(e[−+-]?\d+)?(\s|$)/i;

/** The blocks of a Markdown text, in order. */
export function blocksOf(text: string): Block[] {
  const lines = new Lines(text);
  const blocks: Block[] = [];
  let at = 0;
  while (at < lines.length) {
    const line = lines.at(at);
    if (line.trim() === "" || /^\s*<!--.*-->\s*$/.test(line)) {
      at += 1;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading !== null) {
      blocks.push({ kind: "heading", level: heading[1]?.length ?? 1, text: heading[2] ?? "" });
      at += 1;
      continue;
    }
    if (FENCE.test(line)) {
      const body: string[] = [];
      at += 1;
      while (at < lines.length && !FENCE.test(lines.at(at))) body.push(lines.at(at++));
      at += 1; // the closing fence, or the end of the text
      blocks.push({ kind: "code", text: body.join("\n") });
      continue;
    }
    if (indentOf(line) >= 4) {
      const body: string[] = [];
      while (at < lines.length && (indentOf(lines.at(at)) >= 4 || lines.blank(at))) body.push(lines.at(at++));
      while (body.length > 0 && (body.at(-1) ?? "").trim() === "") body.pop();
      const cut = Math.min(...body.filter((l) => l.trim() !== "").map(indentOf));
      blocks.push({ kind: "code", text: body.map((l) => l.slice(Math.min(cut, indentOf(l)))).join("\n") });
      continue;
    }
    if (startsTable(lines, at)) {
      const head = cellsOf(line);
      const rows: string[][] = [];
      at += 2;
      while (at < lines.length && lines.at(at).trimStart().startsWith("|")) rows.push(cellsOf(lines.at(at++)));
      const numeric = head.map((_, column) => rows.length > 0 && rows.every((row) => NUMERIC.test(row[column] ?? "")));
      blocks.push({ kind: "table", head, rows, numeric });
      continue;
    }
    if (BULLET.test(line)) {
      const [list, next] = listAt(lines, at, indentOf(line));
      blocks.push(list);
      at = next;
      continue;
    }
    const body: string[] = [line.trim()];
    at += 1;
    while (at < lines.length && !lines.blank(at) && !startsBlock(lines, at)) body.push(lines.at(at++).trim());
    blocks.push({ kind: "paragraph", text: body.join(" ") });
  }
  return blocks;
}

/** The list that starts at line `at`, indented by `indent`, and the line after it. */
function listAt(lines: Lines, at: number, indent: number): [Block, number] {
  const ordered = ORDERED.test(lines.at(at));
  /** An item of this list: a bullet of its kind at its indent. */
  const ofThisList = (line: string) => BULLET.test(line) && indentOf(line) === indent && ORDERED.test(line) === ordered;
  const items: ListItem[] = [];
  while (at < lines.length) {
    const line = lines.at(at);
    const bullet = BULLET.exec(line);
    if (bullet === null || !ofThisList(line)) break;
    const item: ListItem = { text: (bullet[3] ?? "").trim(), children: [] };
    at += 1;
    // The item's own lines, and a list nested under it.
    while (at < lines.length && !lines.blank(at)) {
      const next = lines.at(at);
      const deeper = indentOf(next);
      if (BULLET.test(next) && deeper > indent) {
        const [nested, after] = listAt(lines, at, deeper);
        item.children.push(nested);
        at = after;
      } else if (BULLET.test(next) || HEADING.test(next) || startsTable(lines, at) || FENCE.test(next)) {
        break;
      } else {
        item.text = `${item.text} ${next.trim()}`;
        at += 1;
      }
    }
    items.push(item);
    // A blank line between items keeps the list; anything else after one ends it.
    let blank = at;
    while (blank < lines.length && lines.blank(blank)) blank += 1;
    const same = blank < lines.length && ofThisList(lines.at(blank));
    if (blank > at && same) at = blank;
    else if (blank > at) break;
  }
  return [{ kind: "list", ordered, items }, at];
}

type Inline =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "strong"; children: Inline[] }
  | { kind: "em"; children: Inline[] }
  | { kind: "link"; href: string | null; children: Inline[] };

const INLINE = new RegExp(
  [
    "`([^`]+)`", // 1 code
    "\\*\\*(\\S(?:[^*]*?\\S)?)\\*\\*", // 2 bold
    "\\*(\\S(?:[^*]*?\\S)?)\\*", // 3 italic
    "\\[([^\\]]+)\\]\\(([^)\\s]+)\\)", // 4, 5 link
    "(https://[^\\s<>()]+[^\\s<>().,;:!?'\"])", // 6 a bare address
  ].join("|"),
  "g",
);

/** The pieces of a line of text: plain text, code, bold, italic and links. */
export function inlineOf(text: string): Inline[] {
  const pieces: Inline[] = [];
  let from = 0;
  for (const match of text.matchAll(INLINE)) {
    if (match.index > from) pieces.push({ kind: "text", text: text.slice(from, match.index) });
    const [, code, bold, italic, label, target, bare] = match;
    if (code !== undefined) pieces.push({ kind: "code", text: code });
    else if (bold !== undefined) pieces.push({ kind: "strong", children: inlineOf(bold) });
    else if (italic !== undefined) pieces.push({ kind: "em", children: inlineOf(italic) });
    else if (label !== undefined) pieces.push({ kind: "link", href: safeHref(target ?? ""), children: inlineOf(label) });
    else if (bare !== undefined) pieces.push({ kind: "link", href: safeHref(bare), children: [{ kind: "text", text: bare }] });
    from = match.index + match[0].length;
  }
  if (from < text.length) pieces.push({ kind: "text", text: text.slice(from) });
  return pieces;
}

/** An address a link may open: https only; a path into the repository or anything else is not a link here. */
export function safeHref(target: string): string | null {
  try {
    const url = new URL(target);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

/** One piece of a line as the page's own element. */
function piece(piece: Inline, key: number): ReactNode {
  switch (piece.kind) {
    case "text":
      return <Fragment key={key}>{piece.text}</Fragment>;
    case "code":
      return <code key={key}>{piece.text}</code>;
    case "strong":
      return <strong key={key}>{piece.children.map(pieceOf)}</strong>;
    case "em":
      return <em key={key}>{piece.children.map(pieceOf)}</em>;
    case "link":
      return piece.href === null ? (
        <Fragment key={key}>{piece.children.map(pieceOf)}</Fragment>
      ) : (
        <a key={key} href={piece.href} target="_blank" rel="noopener noreferrer">
          {piece.children.map(pieceOf)}
        </a>
      );
  }
}

/** A line's pieces are fixed and in order, so each is keyed by its place. */
const pieceOf = (p: Inline, index: number): ReactNode => piece(p, index);

function Line({ text }: { text: string }) {
  return <>{inlineOf(text).map(pieceOf)}</>;
}

function BlockView({ block, shift }: { block: Block; shift: number }): ReactNode {
  switch (block.kind) {
    case "heading": {
      const level = Math.min(6, Math.max(1, block.level + shift));
      const Tag = `h${level}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
      return (
        <Tag>
          <Line text={block.text} />
        </Tag>
      );
    }
    case "paragraph":
      return (
        <p>
          <Line text={block.text} />
        </p>
      );
    case "code":
      return (
        <pre>
          <code>{block.text}</code>
        </pre>
      );
    case "list": {
      const items = block.items.map((item, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a list's items are fixed, in order
        <li key={index}>
          <Line text={item.text} />
          {item.children.map((child, n) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: as above
            <BlockView key={n} block={child} shift={shift} />
          ))}
        </li>
      ));
      return block.ordered ? <ol>{items}</ol> : <ul>{items}</ul>;
    }
    case "table":
      return (
        <div className="markdown-table">
          <table>
            <thead>
              <tr>
                {block.head.map((cell, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: a table's columns are fixed, in order
                  <th key={index} scope="col" className={block.numeric[index] ? "home-number" : undefined}>
                    <Line text={cell} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a table's rows are fixed, in order
                <tr key={r}>
                  {block.head.map((_, c) =>
                    c === 0 && block.head[0] === "" ? (
                      // biome-ignore lint/suspicious/noArrayIndexKey: a table's columns are fixed, in order
                      <th key={c} scope="row">
                        <Line text={row[c] ?? ""} />
                      </th>
                    ) : (
                      // biome-ignore lint/suspicious/noArrayIndexKey: a table's columns are fixed, in order
                      <td key={c} className={block.numeric[c] ? "home-number" : undefined}>
                        <Line text={row[c] ?? ""} />
                      </td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

/**
 * A Markdown text drawn as the page's own elements. `shift` moves every heading down by that many
 * levels, so that a file's sections sit under the page's own heading.
 */
export function Markdown({ text, shift = 0 }: { text: string; shift?: number }) {
  return (
    <div className="markdown">
      {blocksOf(text).map((block, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a text's blocks are fixed, in order
        <BlockView key={index} block={block} shift={shift} />
      ))}
    </div>
  );
}
