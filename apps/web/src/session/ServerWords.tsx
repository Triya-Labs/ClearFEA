// SPDX-License-Identifier: AGPL-3.0-or-later
// A server's own words with their addresses drawn as links (M22.2, ADR-339; ADR-323 reading 5).
// The words are plain text: nothing in them is read as markup. An address that starts with
// `https://`, or a path of this same site that starts with one `/`, is drawn as a link to itself;
// everything else is drawn as it came. The words are the API's (the session's `standingMessage`,
// or the refusal it carried from a provider's return), never the page's address.

import { Fragment, type ReactNode } from "react";

/** The characters an address may hold: those of a URL, so a quote, a bracket or a space ends it. */
const ADDRESS = "[A-Za-z0-9\\-._~:/?#@!$&*+,;=%]";

/**
 * An `https://` address with a host, or a path of this site: one `/`, then anything but a second
 * `/` or a `\`, which a browser reads as another site's address. A path counts only at the start
 * of a word, so the `/` of "and/or" is not one.
 */
const LINK = new RegExp(`https://[A-Za-z0-9]${ADDRESS}*|(?<![^\\s(])/(?![/\\\\])${ADDRESS}+`, "g");

/** The punctuation of the sentence around an address, which is not part of it. */
const AFTER = /[.,;:!?]+$/;

export type WordPart = { kind: "text"; text: string } | { kind: "link"; href: string };

/** The words cut into text and addresses, in order. */
export function wordParts(words: string): WordPart[] {
  const parts: WordPart[] = [];
  let at = 0;
  for (const match of words.matchAll(LINK)) {
    const href = match[0].replace(AFTER, "");
    // A path must name something: "/" alone, or with only punctuation after it, stays text.
    if (href === "/" || href === "https://") continue;
    const start = match.index;
    if (start > at) parts.push({ kind: "text", text: words.slice(at, start) });
    parts.push({ kind: "link", href });
    at = start + href.length;
  }
  if (at < words.length) parts.push({ kind: "text", text: words.slice(at) });
  return parts;
}

/** The words, with each address a link: another site's opens in a new tab, this site's in place. */
export function ServerWords({ words }: { words: string }): ReactNode {
  return wordParts(words).map((part, index) => {
    // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one string never move
    if (part.kind === "text") return <Fragment key={index}>{part.text}</Fragment>;
    const outside = part.href.startsWith("https://");
    return (
      // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one string never move
      <a key={index} href={part.href} {...(outside ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
        {part.href}
      </a>
    );
  });
}
