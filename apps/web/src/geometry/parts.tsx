// SPDX-License-Identifier: AGPL-3.0-or-later
// What the Prepare workspace's panels share beside the controls of ../ui (M25.4, ADR-348 item 2):
// where an item's notes and a panel's notices stand, and how tall the window is, by which a group
// of rarely read rows starts folded on a small screen.

import type { ReactNode } from "react";
import { useLayoutEffect, useState } from "react";
import { Notes } from "../setup/ItemPanels";
import type { ItemStatus } from "../setup/spec";
import "./prepare.css";

/** An item's notes (what it still needs), above the panel's groups; nothing when it has none. */
export function PanelNotes({ status }: { status: ItemStatus | undefined }) {
  if (status === undefined || status.notes.length === 0) return null;
  return (
    <div className="prepare-lines">
      <Notes status={status} />
    </div>
  );
}

/** What a panel says outside its rows: notices, a job's progress, an outcome. */
export function Lines({ children }: { children?: ReactNode }) {
  return <div className="prepare-lines">{children}</div>;
}

/**
 * Whether the window has room for the groups a panel shows unfolded only where they fit (ADR-348:
 * the smallest window is 1280 by 720, where a panel is one screen of the pane). Read once, when a
 * panel is drawn: a group the user folded or unfolded stays as they left it.
 */
export function roomy(): boolean {
  return typeof window !== "undefined" && window.innerHeight >= 900;
}

/**
 * How many of a card's groups that the drawing shows open may start open: all `most` of them where
 * the whole card then fits its place in the pane, and one fewer for each time it does not (the
 * Mesh panel's statistics first, then its local sizes), so that a panel is one screen of the pane
 * in the smallest window and shows more in a larger one. Looked at when the card is drawn and when
 * `content` changes (the mesh arrives); a group the user folds or unfolds stays as they left it.
 */
export function useGroupsThatFit(card: string, most: number, content: string): number {
  const [open, setOpen] = useState(most);
  // biome-ignore lint/correctness/useExhaustiveDependencies: looked at again when the card's content changes
  useLayoutEffect(() => {
    if (open === 0) return;
    const start = document.querySelector(card);
    for (let el = start?.querySelector(".ui-card-body") ?? start; el != null && !el.classList.contains("shell"); el = el.parentElement) {
      const flow = getComputedStyle(el).overflowY;
      if ((flow === "auto" || flow === "scroll") && el.scrollHeight > el.clientHeight + 1) {
        setOpen(open - 1);
        return;
      }
    }
  }, [open, card, content]);
  return open;
}
