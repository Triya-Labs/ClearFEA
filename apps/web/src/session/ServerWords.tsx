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
 * `/` or a `\`, which a browser reads as another site's address. Either counts only as a whole
 * word: at the start of one, so the `/` of "and/or" and the end of "blob:https://…" are not
 * addresses, and up to its end, so an address that runs on into a letter of another alphabet or a
 * `\` is left as text and never drawn as a link to its first part.
 */
const LINK = new RegExp(`(?<![^\\s(])(?:https://[A-Za-z0-9]${ADDRESS}*|/(?![/\\\\])${ADDRESS}+)(?!${ADDRESS}|[^\\x00-\\x7F]|\\\\)`, "g");

/** The punctuation of the sentence around an address, which is not part of it. */
const AFTER = ".,;:!?";

/** A name and password in front of the host (`https://name@host`), which can pass for the host. */
const USER_INFO = /^https:\/\/[^/?#]*@/;

/** The address without the sentence's punctuation after it. */
function withoutAfter(address: string): string {
  let end = address.length;
  while (end > 0 && AFTER.includes(address.charAt(end - 1))) end -= 1;
  return address.slice(0, end);
}

export type WordPart = { kind: "text"; text: string } | { kind: "link"; href: string };

/** The words cut into text and addresses, in order. */
export function wordParts(words: string): WordPart[] {
  const parts: WordPart[] = [];
  let at = 0;
  for (const match of words.matchAll(LINK)) {
    const href = withoutAfter(match[0]);
    // A path must name something: "/" alone, or with only punctuation after it, stays text.
    if (href === "/" || href === "https://" || USER_INFO.test(href)) continue;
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
