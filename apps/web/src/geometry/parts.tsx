// SPDX-License-Identifier: AGPL-3.0-or-later
// What the Prepare workspace's panels share beside the controls of ../ui (M25.4, ADR-348 item 2):
// where an item's notes and a panel's notices stand, and how tall the window is, by which a group
// of rarely read rows starts folded on a small screen.

import type { ReactNode } from "react";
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
 * Whether the settings pane is tall enough for a card of `height` px, so that groups the drawing
 * shows open (the Mesh panel's local sizes and statistics) start open wherever the whole card
 * still fits in one screen of the pane, and folded where it would not (today's frame at 1280 by
 * 720). Without a pane on the page (a unit test) it is `roomy()`.
 */
export function paneHolds(height: number): boolean {
  if (typeof document === "undefined") return false;
  const pane = document.querySelector("aside.pane-settings");
  return pane !== null && pane.clientHeight > 0 ? pane.clientHeight >= height : roomy();
}
