// SPDX-License-Identifier: AGPL-3.0-or-later
// The one rule for an address a server gives in a field of its own and the workbench opens or
// links: a footer link (M22.5a, ADR-343) and the page an answer to Publish names (M22.5b,
// ADR-344). An address inside a server's words has its own reader (session/ServerWords.tsx).

/**
 * The address as the workbench opens it, or null for one it neither opens nor shows: a path of
 * this same site (one `/`, then no second `/` or `\`), or an `https://` address whose host is
 * written right after the two slashes, which a browser's own parser reads without a name before
 * the host. Nothing else: no script, no other scheme, no `\` a browser would read as a `/`.
 */
export function siteAddress(address: string | undefined): string | null {
  if (address === undefined) return null;
  const trimmed = address.trim();
  if (/^\/(?![/\\])\S*$/.test(trimmed)) return trimmed;
  if (!/^https:\/\/[^\s/\\?#@]+([/?#]\S*)?$/.test(trimmed)) return null;
  try {
    const read = new URL(trimmed);
    return read.protocol === "https:" && read.username === "" && read.password === "" ? trimmed : null;
  } catch {
    return null;
  }
}
