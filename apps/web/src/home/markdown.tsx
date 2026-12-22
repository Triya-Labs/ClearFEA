// SPDX-License-Identifier: AGPL-3.0-or-later
// The small part of Markdown a verification case's write-up uses (its reference.md, shown on the
// case's page; SPEC 19.6, M21.6, ADR-301): headings, paragraphs, lists (nested by two spaces),
// tables, code blocks (fenced or indented by four spaces) and, in a line, code, bold, italic, links
// and bare https addresses. The text is read into blocks first (`blocksOf`, pure) and drawn as
// React elements, never as HTML, so nothing in a file can add markup or script to the page. A
// link opens only an https address; any other target is shown as its text.
//
// The docs page (docs/DocsPage.tsx; M24.29, ADR-391) reads the user guide with the same reader. It
// uses two blocks more, a picture on a line of its own and a quoted note, and gives a `Drawing`: how
// a link to another part of the guide is opened, which file a picture is and each heading's anchor.

import { createContext, Fragment, type ReactNode, useContext } from "react";

export type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "list"; ordered: boolean; items: ListItem[] }
  | { kind: "table"; head: string[]; rows: string[][]; numeric: boolean[] }
  | { kind: "code"; text: string }
  | { kind: "picture"; alt: string; target: string }
  | { kind: "note"; blocks: Block[] };

/** Where a link leads: an address on this site or, in a new tab, one outside it. */
export interface LinkTarget {
  href: string;
  outside: boolean;
}

/** A picture's file and its size in CSS pixels, so the page keeps its room before it has loaded. */
export interface PictureFile {
  url: string;
  width: number;
  height: number;
}

/** What a page that draws a text knows about it: its links, its pictures and its headings' anchors. */
export interface Drawing {
  linkOf: (target: string) => LinkTarget | null;
  pictureOf: (target: string) => PictureFile | null;
  anchorOf: (heading: string) => string | undefined;
}

/** A write-up as its case's page draws it: https links alone, no picture and no anchor. */
const PLAIN: Drawing = {
  linkOf: (target) => {
    const href = safeHref(target);
    return href === null ? null : { href, outside: true };
  },
  pictureOf: () => null,
  anchorOf: () => undefined,
};

const DrawingContext = createContext<Drawing>(PLAIN);

export interface ListItem {
  text: string;
  /** A list nested under the item, by two spaces more. */
  children: Block[];
}

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE = /^\s*```/;
const BULLET = /^(\s*)([-*+]|\d+\.)\s+(.*)$/;
const ORDERED = /^\s*\d+\./;
const PICTURE = /^\s*!\[([^\]]*)\]\(([^)\s]+)\)\s*$/;
const QUOTED = /^\s{0,3}>\s?(.*)$/;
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
  return (
    HEADING.test(line) || FENCE.test(line) || BULLET.test(line) || PICTURE.test(line) || QUOTED.test(line) || startsTable(lines, at)
  );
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
    const picture = PICTURE.exec(line);
    if (picture !== null) {
      blocks.push({ kind: "picture", alt: picture[1] ?? "", target: picture[2] ?? "" });
      at += 1;
      continue;
    }
    if (QUOTED.test(line)) {
      const body: string[] = [];
      while (at < lines.length && QUOTED.test(lines.at(at))) body.push(QUOTED.exec(lines.at(at++))?.[1] ?? "");
      blocks.push({ kind: "note", blocks: blocksOf(body.join("\n")) });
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
      const picture = PICTURE.exec(next);
      if (BULLET.test(next) && deeper > indent) {
        const [nested, after] = listAt(lines, at, deeper);
        item.children.push(nested);
        at = after;
      } else if (picture !== null && deeper > indent) {
        item.children.push({ kind: "picture", alt: picture[1] ?? "", target: picture[2] ?? "" });
        at += 1;
      } else if (BULLET.test(next) || HEADING.test(next) || startsTable(lines, at) || FENCE.test(next)) {
        break;
      } else {
        item.text = `${item.text} ${next.trim()}`;
        at += 1;
      }
    }
    items.push(item);
    // A blank line between items keeps the list, and a picture indented under an item is the
    // item's; anything else after a blank line ends it.
    let blank = at;
    while (blank < lines.length && lines.blank(blank)) blank += 1;
    for (
      let shown = PICTURE.exec(lines.at(blank));
      shown !== null && indentOf(lines.at(blank)) > indent;
      shown = PICTURE.exec(lines.at(blank))
    ) {
      item.children.push({ kind: "picture", alt: shown[1] ?? "", target: shown[2] ?? "" });
      at = blank + 1;
      blank = at;
      while (blank < lines.length && lines.blank(blank)) blank += 1;
    }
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
  // `href` is an https address; any other target keeps its text, for a page that knows it.
  | { kind: "link"; href: string; children: Inline[] }
  | { kind: "link"; href: null; target: string; children: Inline[] };

/** A link's piece: its https address, or the target as the text has it. */
function linkTo(target: string, children: Inline[]): Inline {
  const href = safeHref(target);
  return href === null ? { kind: "link", href, target, children } : { kind: "link", href, children };
}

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
    else if (label !== undefined) pieces.push(linkTo(target ?? "", inlineOf(label)));
    else if (bare !== undefined) pieces.push(linkTo(bare, [{ kind: "text", text: bare }]));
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
      return (
        <LinkView key={key} target={piece.href ?? piece.target}>
          {piece.children.map(pieceOf)}
        </LinkView>
      );
  }
}

/** A link where the page knows its target, in a new tab when it leaves the site; its words alone where it does not. */
function LinkView({ target, children }: { target: string; children: ReactNode }) {
  const to = useContext(DrawingContext).linkOf(target);
  if (to === null) return <>{children}</>;
  return to.outside ? (
    <a href={to.href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ) : (
    <a href={to.href}>{children}</a>
  );
}

/** A picture with its description under it; it opens on its own in a new tab. Its description alone where the page has no file for it. */
function PictureView({ alt, target }: { alt: string; target: string }) {
  const file = useContext(DrawingContext).pictureOf(target);
  if (file === null) return <p>{alt}</p>;
  return (
    <figure>
      <a href={file.url} target="_blank" rel="noopener noreferrer" title="Open the picture at full size">
        <img src={file.url} alt={alt} width={file.width} height={file.height} loading="lazy" decoding="async" />
      </a>
      <figcaption>{alt}</figcaption>
    </figure>
  );
}

/** A line's pieces are fixed and in order, so each is keyed by its place. */
const pieceOf = (p: Inline, index: number): ReactNode => piece(p, index);

function Line({ text }: { text: string }) {
  return <>{inlineOf(text).map(pieceOf)}</>;
}

function BlockView({ block, shift }: { block: Block; shift: number }): ReactNode {
  const { anchorOf } = useContext(DrawingContext);
  switch (block.kind) {
    case "picture":
      return <PictureView alt={block.alt} target={block.target} />;
    case "note":
      return (
        <blockquote>
          {block.blocks.map((inner, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a text's blocks are fixed, in order
            <BlockView key={index} block={inner} shift={shift} />
          ))}
        </blockquote>
      );
    case "heading": {
      const level = Math.min(6, Math.max(1, block.level + shift));
      const Tag = `h${level}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
      return (
        <Tag id={anchorOf(block.text)}>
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
 * levels, so that a file's sections sit under the page's own heading. `drawing` is what the page
 * knows about the text's links, pictures and headings; a write-up needs none.
 */
export function Markdown({ text, shift = 0, drawing = PLAIN }: { text: string; shift?: number; drawing?: Drawing }) {
  return (
    <DrawingContext.Provider value={drawing}>
      <div className="markdown">
        {blocksOf(text).map((block, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a text's blocks are fixed, in order
          <BlockView key={index} block={block} shift={shift} />
        ))}
      </div>
    </DrawingContext.Provider>
  );
}
