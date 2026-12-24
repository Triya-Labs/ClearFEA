// SPDX-License-Identifier: AGPL-3.0-or-later
// A list to tick from (M22.36): one tick to a line, and once there are more than a few, All and
// None over them and a box of its own that scrolls, so that an assembly of forty bodies is ticked
// in two clicks and does not push what stands under it out of the panel.

import type { ReactNode } from "react";
import { Button, Tick } from "./controls";

/** The most rows drawn as plain ticks: with more, the list has All and None and scrolls in its box. */
export const PLAIN_TICKS = 6;

export interface TickRow<Key extends string | number> {
  key: Key;
  label: string;
  /** Words after the label, such as what the row is ticked for elsewhere. */
  note?: ReactNode;
  checked: boolean;
}

export function TickList<Key extends string | number>({
  label,
  rows,
  inRow = false,
  className,
  onChange,
}: {
  /** What the ticks are for ("Bodies to suppress"), the list's name for a screen reader. */
  label: string;
  /** Whether it stands in a property row of that name, which names it already. */
  inRow?: boolean;
  rows: readonly TickRow<Key>[];
  className?: string;
  /** The rows ticked, or those no longer ticked: one, or with All and None every one that changes. */
  onChange: (keys: Key[], checked: boolean) => void;
}) {
  const long = rows.length > PLAIN_TICKS;
  const of = (checked: boolean) => rows.filter((row) => row.checked === checked).map((row) => row.key);
  const on = of(true);
  const off = of(false);
  return (
    <div className={["ui-tick-list", ...(className === undefined ? [] : [className])].join(" ")} {...(inRow ? {} : { role: "group", "aria-label": label })}>
      {long && (
        <span className="ui-tick-list-all">
          <Button kind="quiet" aria-label={`All: ${label}`} disabled={off.length === 0} onClick={() => onChange(off, true)}>
            All
          </Button>
          <Button kind="quiet" aria-label={`None: ${label}`} disabled={on.length === 0} onClick={() => onChange(on, false)}>
            None
          </Button>
        </span>
      )}
      <div className={long ? "ui-tick-list-rows ui-tick-list-box" : "ui-tick-list-rows"}>
        {rows.map((row) => (
          <Tick key={row.key} checked={row.checked} onChange={(event) => onChange([row.key], event.target.checked)}>
            {row.label}
            {row.note}
          </Tick>
        ))}
      </div>
    </div>
  );
}
