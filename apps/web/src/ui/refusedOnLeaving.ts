// SPDX-License-Identifier: AGPL-3.0-or-later
// What was typed in a field and refused is gone once the field goes from the screen: the panel
// keeps the value of before the edit. While the field is in sight its row says why the text is
// refused; when another node or workspace opens, this says that it was not saved and what the
// value still is (M24.35, ADR-402). Esc and Discard ask for the value of before, so they say
// nothing. The note goes once the same field is given a value that it takes (M22.32, ADR-416): what
// it said is then no longer so.

import { createContext, type RefObject, useContext, useEffect, useRef } from "react";
import { useToast } from "./Toasts";

/**
 * Whether the panel is putting its stored values back, by the settings panel. Null where a panel
 * keeps nothing of what is typed until its own button takes it (a step of a preparation).
 */
export const Discarding = createContext<RefObject<boolean> | null>(null);

/**
 * Where a field is: the item whose panel is open, by the settings panel, and the groups the field is
 * in, by `Group`. A force and a reference point each have an x, y and z.
 */
export const FieldPlace = createContext("");

/** Says that `text` was refused when the field goes from the screen; `kept` is the value it keeps. */
export function useRefusedOnLeaving(label: string, text: string, problem: string | undefined, kept: string, unit?: string): void {
  const { show, settle } = useToast();
  const discarding = useContext(Discarding);
  const about = `${useContext(FieldPlace)}/${label}`;
  const said =
    problem === undefined || text === kept
      ? null
      : `“${text.trim()}” in ${label} was not saved. ${problem} ${label} is still ${kept === "" ? "empty" : unit === undefined ? kept : `${kept} ${unit}`}.`;
  const latest = useRef({ said, about });
  latest.current = { said, about };
  useEffect(
    () => () => {
      const { said, about } = latest.current;
      if (said !== null && discarding !== null && discarding.current !== true) show(said, "problem", undefined, about);
    },
    [show, discarding],
  );
  // The text the field was drawn with is the value it kept; any other that it takes is a new one.
  const drawn = useRef(text);
  const right = problem === undefined && text !== drawn.current;
  useEffect(() => {
    if (right) settle(about);
  }, [right, settle, about]);
}
