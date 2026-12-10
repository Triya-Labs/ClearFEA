// SPDX-License-Identifier: AGPL-3.0-or-later
// What the ribbon draws a command with (M19.2a): the large button of a command, and the frame
// that holds the parts of a command with more than one control under the command's name, such
// as the legend's colours, bands and range (ADR-173 reading 2).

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
}: {
  icon: LucideIcon;
  label: string;
  title: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  /** For a command that turns something on and off (M17.1): whether it is on. */
  pressed?: boolean;
  primary?: boolean;
}) {
  return (
    <button
      type="button"
      className={`ribbon-command${primary ? " ribbon-primary" : ""}`}
      aria-current={active ? "true" : undefined}
      aria-pressed={pressed}
      title={title}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon size={22} strokeWidth={1.6} aria-hidden="true" />
      <span>{label}</span>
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
