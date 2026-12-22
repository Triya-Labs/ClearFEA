// SPDX-License-Identifier: AGPL-3.0-or-later
// The search of the docs page (M24.29, ADR-391): every section of every chapter, and every command
// of the reference, found by the words typed. All of them must begin a word of the section; one in
// its heading counts for more than one in its text. Pure, and run in the browser on the page's own
// words: nothing typed is sent anywhere.

import { blocksOf } from "../home/markdown";
import { wordsOf } from "../commands/search";
import { anchorOf, type Chapter, chapterPath, plainText, wordsIn } from "./book";

export interface Section {
  /** Where it is: the chapter, or the chapter and the section over it. */
  place: string;
  title: string;
  href: string;
  text: string;
}

/** The sections of a chapter: what stands before its first heading, then one for each heading. */
export function sectionsOf(chapter: Chapter): Section[] {
  const start: Section = { place: chapter.part ?? "", title: chapter.title, href: chapterPath(chapter.id), text: "" };
  const sections = [start];
  let over = chapter.title;
  for (const block of blocksOf(chapter.text)) {
    if (block.kind === "heading") {
      const title = plainText(block.text);
      const deeper = block.level > chapter.sections;
      sections.push({
        place: deeper ? `${chapter.title} › ${over}` : chapter.title,
        title,
        href: `${chapterPath(chapter.id)}#${anchorOf(block.text)}`,
        text: "",
      });
      if (!deeper) over = title;
    } else {
      const last = sections.at(-1);
      if (last !== undefined) last.text = `${last.text} ${plainText(wordsIn(block))}`.trim();
    }
  }
  return sections;
}

export interface Hit {
  section: Section;
  /** The words round the first one found in the text; the text's start when only the heading has them. */
  extract: string;
}

const EXTRACT = 150;

function extractOf(text: string, asked: readonly string[]): string {
  const lower = text.toLowerCase();
  const found = asked.map((word) => lower.search(new RegExp(`(?<![a-z0-9])${word}`))).filter((at) => at >= 0);
  const at = found.length === 0 ? 0 : Math.min(...found);
  let from = Math.max(0, at - 50);
  if (from > 0) from = text.indexOf(" ", from) + 1;
  const cut = text.slice(from, from + EXTRACT);
  return `${from > 0 ? "… " : ""}${cut.trim()}${from + EXTRACT < text.length ? " …" : ""}`;
}

/** The sections a query finds, best first, at most `most` of them; none for an empty query. */
export function searchBook(sections: readonly Section[], query: string, most = 12): Hit[] {
  const asked = wordsOf(query);
  if (asked.length === 0) return [];
  const hits: { section: Section; score: number }[] = [];
  for (const section of sections) {
    const title = wordsOf(section.title);
    const text = wordsOf(section.text);
    let score = 0;
    for (const word of asked) {
      const inTitle = title.includes(word) ? 12 : title.some((w) => w.startsWith(word)) ? 8 : 0;
      const times = text.filter((w) => w.startsWith(word)).length;
      if (inTitle === 0 && times === 0) {
        score = 0;
        break;
      }
      score += inTitle + Math.min(times, 5);
    }
    if (score === 0) continue;
    if (title.join(" ").startsWith(asked.join(" "))) score += 10;
    // The words as typed, side by side, say more than each alone.
    if (asked.length > 1 && text.join(" ").includes(asked.join(" "))) score += 6;
    hits.push({ section, score });
  }
  return hits
    .sort((a, b) => b.score - a.score)
    .slice(0, most)
    .map(({ section }) => ({ section, extract: extractOf(section.text, asked) }));
}
