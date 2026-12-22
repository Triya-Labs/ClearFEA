// SPDX-License-Identifier: AGPL-3.0-or-later
// The docs page as a book of chapters (SPEC 18.6; M24.29, ADR-391). The words are the repository's
// own files, never a second copy: docs/USER_GUIDE.md, cut at its numbered headings into a chapter
// each, and docs/LIMITATIONS.md, whole. The command reference is drawn from the command registry
// and has no text here. PARTS groups the chapters for the side navigation, in the order of the
// work; test/docsBook.test.ts holds it to the guide's headings and every link to a place in the
// book. Everything here is pure: the page is DocsPage.tsx.

import { REPOSITORY_URL } from "../landing/content";
import { type Block, blocksOf, type LinkTarget, safeHref } from "../home/markdown";
import { COMMANDS_CHAPTER, DOCS_PATH, docsPath, LIMITATIONS_CHAPTER } from "./address";

export interface Heading {
  /** 2 for a section of its chapter, 3 for one under it. */
  level: 2 | 3;
  text: string;
  anchor: string;
}

export interface Chapter {
  /** Its name in the address; "" for the first page. */
  id: string;
  title: string;
  /** Its number in the side navigation; null for the first page. */
  number: number | null;
  part: string | null;
  /** Its Markdown, without its own heading. Empty for the command reference. */
  text: string;
  /** The level of the headings its sections have in the file: 3 in the guide, 2 in a file of its own. */
  sections: 2 | 3;
  /** The file it is written in, under docs/; null for the command reference. */
  file: string | null;
  headings: Heading[];
}

/** The side navigation: each part and its chapters, by the guide's headings or a chapter's own id. */
export const PARTS: readonly { name: string; chapters: readonly string[] }[] = [
  { name: "Getting started", chapters: ["access-and-sign-in", "start-page", "tutorial-plate-with-a-hole", "workbench", "selection-and-view"] },
  { name: "Prepare", chapters: ["geometry", "preparations", "mesh"] },
  { name: "Model", chapters: ["analysis-types", "materials", "connections", "supports", "loads"] },
  { name: "Solve", chapters: ["solve"] },
  { name: "Results", chapters: ["results", "report"] },
  { name: "Examples and verification", chapters: ["examples", "verification"] },
  {
    name: "Reference",
    chapters: [
      "units",
      "keyboard-shortcuts",
      "usage-storage-and-account",
      "troubleshooting",
      COMMANDS_CHAPTER,
      LIMITATIONS_CHAPTER,
    ],
  },
];

/** The anchor GitHub gives a heading, which the guide's own links use. */
export function anchorOf(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

/** A heading's words without its Markdown marks: "The `deck`" is "The deck". */
export function plainText(text: string): string {
  return text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[`*]/g, "");
}

function headingsOf(text: string, sections: 2 | 3): Heading[] {
  return blocksOf(text).flatMap((block) => {
    if (block.kind !== "heading") return [];
    const level = block.level - sections + 2;
    return level === 2 || level === 3 ? [{ level, text: plainText(block.text), anchor: anchorOf(block.text) }] : [];
  });
}

const NUMBERED = /^## (\d+)\. (.+)$/;

/**
 * The chapters of the guide: its first page, what stands before its contents list, then one for each
 * numbered heading. The contents list itself is for a reader of the file; the page has its own.
 */
export function guideChapters(guide: string): { id: string; title: string; text: string }[] {
  const lines = guide.replaceAll("\r\n", "\n").split("\n");
  const starts = lines.flatMap((line, at) => (/^## /.test(line) ? [at] : []));
  const first = lines.slice(0, starts[0]);
  const title = /^# (.+)$/.exec(first[0] ?? "")?.[1] ?? "";
  return [
    { id: "", title, text: first.slice(1).join("\n") },
    ...starts.flatMap((start, n) => {
      const heading = NUMBERED.exec(lines[start] ?? "")?.[2];
      return heading === undefined
        ? []
        : [{ id: anchorOf(heading), title: heading, text: lines.slice(start + 1, starts[n + 1]).join("\n") }];
    }),
  ];
}

/** The book: the guide's first page, then every chapter of PARTS in its order. */
export function bookOf(guide: string, limitations: string): Chapter[] {
  const [first, ...rest] = guideChapters(guide);
  const byId = new Map(rest.map((chapter) => [chapter.id, chapter] as const));
  let number = 0;
  const chapters: Chapter[] = [];
  if (first !== undefined) {
    chapters.push({ ...first, number: null, part: null, sections: 3, file: "USER_GUIDE.md", headings: headingsOf(first.text, 3) });
  }
  for (const part of PARTS) {
    for (const id of part.chapters) {
      number += 1;
      const place = { id, number, part: part.name };
      if (id === COMMANDS_CHAPTER) {
        chapters.push({ ...place, title: "Command reference", text: "", sections: 2, file: null, headings: [] });
      } else if (id === LIMITATIONS_CHAPTER) {
        const text = limitations.replaceAll("\r\n", "\n").replace(/^# .+\n/, "");
        chapters.push({ ...place, title: "Known limitations", text, sections: 2, file: "LIMITATIONS.md", headings: headingsOf(text, 2) });
      } else {
        const chapter = byId.get(id);
        if (chapter === undefined) throw new Error(`The user guide has no chapter "${id}".`);
        chapters.push({ ...place, title: chapter.title, text: chapter.text, sections: 3, file: "USER_GUIDE.md", headings: headingsOf(chapter.text, 3) });
      }
    }
  }
  return chapters;
}

/** The address of a chapter in the book. */
export function chapterPath(id: string): string {
  return id === "" ? DOCS_PATH : docsPath(id);
}

/** A numbered heading's anchor in the guide, "8-mesh", as the chapter it is, "mesh". */
const CHAPTER_ANCHOR = /^\d+-(.+)$/;

/**
 * Where a link of the guide or the limitations page leads from the docs page: an anchor to its
 * chapter, the two files to their chapters, the tutorial's model to the file every server serves,
 * another file of the repository to its page there, an https address as it is. Null for a target
 * the book does not know, which a test finds.
 */
export function linkOf(book: readonly Chapter[], target: string): LinkTarget | null {
  const [file = "", anchor = ""] = target.split("#");
  if (file === "" || file === "USER_GUIDE.md" || file === "LIMITATIONS.md") {
    if (anchor === "") return { href: chapterPath(file === "LIMITATIONS.md" ? LIMITATIONS_CHAPTER : ""), outside: false };
    const named = CHAPTER_ANCHOR.exec(anchor)?.[1];
    const whole = file === "LIMITATIONS.md" ? undefined : book.find((c) => c.id === named);
    if (whole !== undefined) return { href: chapterPath(whole.id), outside: false };
    const holder = book.find((c) => c.file === (file === "" ? "USER_GUIDE.md" : file) && c.headings.some((h) => h.anchor === anchor));
    return holder === undefined ? null : { href: `${chapterPath(holder.id)}#${anchor}`, outside: false };
  }
  if (target === "../apps/web/public/tutorial/plate-with-hole.step") return { href: "/tutorial/plate-with-hole.step", outside: false };
  if (/^[A-Z_-]+\.md$/.test(file)) return { href: `${REPOSITORY_URL}/blob/main/docs/${target}`, outside: true };
  const href = safeHref(target);
  return href === null ? null : { href, outside: true };
}

/** The words of a block, for the search. */
export function wordsIn(block: Block): string {
  switch (block.kind) {
    case "heading":
    case "paragraph":
    case "code":
      return block.text;
    case "picture":
      return block.alt;
    case "note":
      return block.blocks.map(wordsIn).join(" ");
    case "list":
      return block.items.map((item) => [item.text, ...item.children.map(wordsIn)].join(" ")).join(" ");
    case "table":
      return [block.head.join(" "), ...block.rows.map((row) => row.join(" "))].join(" ");
  }
}
