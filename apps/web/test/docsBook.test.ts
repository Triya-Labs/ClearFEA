// SPDX-License-Identifier: AGPL-3.0-or-later
// The docs page's book (SPEC 18.6; M24.29, ADR-391): the user guide cut into its chapters, the
// known limitations and the command reference, every chapter in one part of the side navigation,
// every link of the two files leading somewhere the page knows, every picture with its size, and
// the search over it all.

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { COMMANDS_CHAPTER, docsChapterOf, LIMITATIONS_CHAPTER } from "../src/docs/address";
import { anchorOf, bookOf, chapterPath, guideChapters, linkOf, PARTS } from "../src/docs/book";
import { searchBook, sectionsOf } from "../src/docs/search";
import { type Block, blocksOf } from "../src/home/markdown";

const ROOT = join(import.meta.dirname, "../../..");
const guide = readFileSync(join(ROOT, "docs/USER_GUIDE.md"), "utf8");
const limitations = readFileSync(join(ROOT, "docs/LIMITATIONS.md"), "utf8");
const book = bookOf(guide, limitations);

/** Every link target of a text, pictures left out. */
function targets(text: string): string[] {
  return [...text.replace(/<!--[\s\S]*?-->/g, "").matchAll(/(?<!!)\[[^\]]+\]\(([^)\s]+)\)/g)].map((match) => match[1] ?? "");
}

describe("the docs page's chapters", () => {
  it("hold every numbered chapter of the guide, in its order, each in one part", () => {
    const written = guideChapters(guide).slice(1).map((c) => c.id);
    const listed = PARTS.flatMap((part) => part.chapters);
    expect(listed.filter((id) => id !== COMMANDS_CHAPTER && id !== LIMITATIONS_CHAPTER)).toEqual(written);
    expect(new Set(listed).size).toBe(listed.length);
  });

  it("are numbered as the guide numbers them", () => {
    const numbers = [...guide.matchAll(/^## (\d+)\. (.+)$/gm)].map((match) => [Number(match[1]), match[2]]);
    expect(book.filter((c) => c.file === "USER_GUIDE.md" && c.number !== null).map((c) => [c.number, c.title])).toEqual(numbers);
  });

  it("start with the guide's introduction, without its list of contents", () => {
    expect(book[0]?.id).toBe("");
    expect(book[0]?.title).toBe("ClearFEA user guide");
    expect(book.some((c) => c.text.includes("## Contents"))).toBe(false);
  });

  it("hold the known limitations whole, but for the file's own heading", () => {
    const chapter = book.find((c) => c.id === LIMITATIONS_CHAPTER);
    expect(`# Known limitations\n${chapter?.text}`).toBe(limitations);
  });

  it("each have an address of their own", () => {
    for (const chapter of book) expect(docsChapterOf(chapterPath(chapter.id))).toBe(chapter.id);
  });

  it("use only the Markdown the page draws: no heading deeper than a section's section", () => {
    for (const chapter of book) {
      const levels = blocksOf(chapter.text).flatMap((b) => (b.kind === "heading" ? [b.level] : []));
      expect(levels.filter((level) => level < chapter.sections || level > chapter.sections + 1), chapter.title).toEqual([]);
    }
  });
});

describe("the docs page's links", () => {
  it.each([
    ["the user guide", guide],
    ["the known limitations", limitations],
  ])("lead somewhere for every link of %s", (_, text) => {
    const own = text === limitations ? "LIMITATIONS.md" : "USER_GUIDE.md";
    const found = targets(text).filter((t) => t.startsWith("#") || !/^https?:/.test(t));
    for (const target of found) {
      const link = linkOf(book, target.startsWith("#") ? `${own}${target}` : target);
      // A link of the guide's contents to a chapter, or to a heading in one, stays in the page.
      expect(link, target).not.toBeNull();
      if (target.startsWith("#")) expect(link?.href, target).toMatch(/^\/app\/docs\//);
      // A link to another file of the repository names one that is there.
      const file = target.split("#")[0] ?? "";
      if (file !== "") expect(existsSync(join(ROOT, "docs", file)), target).toBe(true);
    }
  });

  it("follow a chapter's number, a heading, the other file and the repository", () => {
    expect(linkOf(book, "#8-mesh")).toEqual({ href: "/app/docs/mesh", outside: false });
    expect(linkOf(book, "#mesh-quality")).toEqual({ href: "/app/docs/mesh#mesh-quality", outside: false });
    expect(linkOf(book, "LIMITATIONS.md")).toEqual({ href: "/app/docs/known-limitations", outside: false });
    expect(linkOf(book, "SELF_HOSTING.md#model-size-limits")).toEqual({
      href: "https://github.com/Triya-Labs/ClearFEA/blob/main/docs/SELF_HOSTING.md#model-size-limits",
      outside: true,
    });
    expect(linkOf(book, "#no-such-heading")).toBeNull();
    expect(linkOf(book, "javascript:alert(1)")).toBeNull();
  });
});

describe("the docs page's pictures", () => {
  const PICTURES = join(ROOT, "docs/images/guide");
  const SIZES = join(import.meta.dirname, "../src/docs/pictureSizes.json");

  /** A JPEG's width and height, from its frame header. */
  function sizeOf(file: string): { width: number; height: number } {
    const bytes = readFileSync(join(PICTURES, file));
    let at = 2;
    while (at < bytes.length) {
      const marker = bytes.readUInt8(at + 1);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) };
      }
      at += 2 + bytes.readUInt16BE(at + 2);
    }
    throw new Error(`${file} has no frame header.`);
  }

  it("each keep the size of their file (CLEARFEA_WRITE_RECORDS=1 writes it)", () => {
    const sizes = Object.fromEntries(readdirSync(PICTURES).sort().map((file) => [file, sizeOf(file)]));
    if (process.env.CLEARFEA_WRITE_RECORDS === "1") {
      const lines = Object.entries(sizes).map(([file, s]) => `  "${file}": { "width": ${s.width}, "height": ${s.height} }`);
      writeFileSync(SIZES, `{\n${lines.join(",\n")}\n}\n`);
    }
    expect(JSON.parse(readFileSync(SIZES, "utf8"))).toEqual(sizes);
  });

  it("each have words under them", () => {
    const pictures = (blocks: Block[]): Extract<Block, { kind: "picture" }>[] =>
      blocks.flatMap((b) =>
        b.kind === "picture" ? [b] : b.kind === "note" ? pictures(b.blocks) : b.kind === "list" ? b.items.flatMap((i) => pictures(i.children)) : [],
      );
    const shown = book.flatMap((c) => pictures(blocksOf(c.text)));
    expect(shown).toHaveLength([...guide.matchAll(/^\s*!\[/gm)].length);
    for (const picture of shown) expect(picture.alt.length, picture.target).toBeGreaterThan(10);
  });
});

describe("the docs page's search", () => {
  const sections = book.flatMap(sectionsOf);
  const first = (query: string) => searchBook(sections, query)[0]?.section;

  it("finds a section by its heading before one that only mentions it", () => {
    expect(first("stop limit")?.href).toBe("/app/docs/solve#stop-limit");
    expect(first("share topology")?.href).toBe("/app/docs/preparations#share-topology");
    expect(first("units")?.href).toBe("/app/docs/units");
  });

  it("finds a section by the words in it, with those words in its extract", () => {
    const hit = searchBook(sections, "hourglass")[0];
    expect(hit?.section.title).toBe("Line load");
    expect(hit?.extract).toContain("hourglass");
  });

  it("needs every word, and finds nothing for none", () => {
    expect(searchBook(sections, "  ")).toEqual([]);
    expect(searchBook(sections, "mesh zebra")).toEqual([]);
  });

  it("gives a section the place it stands in", () => {
    const section = sections.find((s) => s.title === "Share topology");
    expect(section?.place).toBe("Preparations");
    expect(section?.href.split("#")[1]).toBe(anchorOf("Share topology"));
  });
});
