// SPDX-License-Identifier: AGPL-3.0-or-later
// What the ribbon draws a command with (M19.2a; M25.3, ADR-348 item 4): one button in two sizes.
// Large, its icon stands over its label, which may take two lines, and the icon is drawn in two
// tones (`layout/ribbon.css`). Small, it is one row: its icon, then its label. The ribbon chooses
// the size from the size of the command's group (`sizing.ts`) and gives the button its width.

import type { LucideIcon } from "lucide-react";
import { twoLines } from "./sizing";

export function Command({
  icon: Icon,
  label,
  title,
  onClick,
  size = "large",
  width,
  entry,
  disabled = false,
  active = false,
  pressed,
  primary = false,
  shortcut,
  tone = "accent",
}: {
  icon: LucideIcon;
  label: string;
  title: string;
  onClick: () => void;
  size?: "large" | "small";
  /** Its width in px, as the ribbon's fit worked it out; left out where it takes its own. */
  width?: number;
  /** The registry entry it is, or is a part of. */
  entry?: string;
  disabled?: boolean;
  active?: boolean;
  /** For a command that turns something on and off (M17.1): whether it is on. */
  pressed?: boolean;
  primary?: boolean;
  /** Its key as SPEC 13.10 writes it, for a command that has one (M19.12a). */
  shortcut?: string;
  /** The tone of its icon drawn large (`tones.ts`): the accent's blue, or the second tone's violet. */
  tone?: "accent" | "second";
}) {
  const lines = size === "large" ? twoLines(label) : [label];
  return (
    <button
      type="button"
      className={`ribbon-command ribbon-${size}${primary ? " ribbon-primary" : ""}${tone === "second" && size === "large" ? " ribbon-second" : ""}`}
      data-entry={entry}
      aria-current={active ? "true" : undefined}
      aria-pressed={pressed}
      aria-keyshortcuts={shortcut?.replace("Ctrl+", "Control+").replace(" ", "")}
      title={title}
      disabled={disabled}
      style={width === undefined ? undefined : { width }}
      onClick={onClick}
    >
      <Icon size={size === "large" ? 24 : 15} strokeWidth={size === "large" ? 1.6 : 1.8} aria-hidden="true" />
      {/* One span, so the label reads as one name; a large button breaks it where the fit did. */}
      <span>
        {lines.length === 1 ? (
          label
        ) : (
          <>
            {lines[0]} <br />
            {lines[1]}
          </>
        )}
      </span>
    </button>
  );
}
