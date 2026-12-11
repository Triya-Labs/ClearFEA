// SPDX-License-Identifier: AGPL-3.0-or-later
// What the ribbon draws a command with (M19.2a): the large button of a command, and the frame
// that holds the parts of a command with more than one control under the command's name, such
// as the legend's colours, bands and range (ADR-173 reading 2). A greyed command (M19.2b) is the
// same button, marked and starting nothing.

import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export function Command({
  icon: Icon,
  label,
  title,
  onClick,
  disabled = false,
  active = false,
  pressed,
  primary = false,
  greyed = false,
  tag,
  shortcut,
}: {
  icon: LucideIcon;
  label: string;
  title: string;
  /** Left out for a greyed command, which starts nothing. */
  onClick?: () => void;
  disabled?: boolean;
  active?: boolean;
  /** For a command that turns something on and off (M17.1): whether it is on. */
  pressed?: boolean;
  primary?: boolean;
  /** A command of SPEC 13.3 the workbench does not do yet (M19.2b): drawn greyed, it starts
   * nothing. It stays focusable and keeps its tooltip, which says why. */
  greyed?: boolean;
  /** A word drawn under the label, such as "planned" for a command of a later block. */
  tag?: string;
  /** Its key as SPEC 13.10 writes it, for a command that has one (M19.12a). */
  shortcut?: string;
}) {
  return (
    <button
      type="button"
      className={`ribbon-command${primary ? " ribbon-primary" : ""}${greyed ? " ribbon-greyed" : ""}`}
      aria-current={active ? "true" : undefined}
      aria-pressed={pressed}
      aria-disabled={greyed ? "true" : undefined}
      aria-keyshortcuts={shortcut?.replace("Ctrl+", "Control+").replace(" ", "")}
      title={title}
      disabled={disabled}
      onClick={greyed ? undefined : onClick}
    >
      <Icon size={22} strokeWidth={1.6} aria-hidden="true" />
      <span>{label}</span>
      {tag !== undefined && <span className="ribbon-tag">{tag}</span>}
    </button>
  );
}

/** One command of SPEC 13.3 with several controls: its name, the frame's own, over its parts. */
export function Parts({ name, children }: { name: string; children: ReactNode }) {
  return (
    <fieldset className="ribbon-parts">
      <legend>{name}</legend>
      {children}
    </fieldset>
  );
}
