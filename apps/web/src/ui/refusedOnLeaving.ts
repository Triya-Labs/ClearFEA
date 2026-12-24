// SPDX-License-Identifier: AGPL-3.0-or-later
// What was typed in a field and refused is gone once the field goes from the screen: the panel
// keeps the value of before the edit. While the field is in sight its row says why the text is
// refused; when another node or workspace opens, this says that it was not saved and what the
// value still is (M24.35, ADR-402). Esc and Discard ask for the value of before, so they say
// nothing.

import { createContext, type RefObject, useContext, useEffect, useRef } from "react";
import { useToast } from "./Toasts";

/**
 * Whether the panel is putting its stored values back, by the settings panel. Null where a panel
 * keeps nothing of what is typed until its own button takes it (a step of a preparation).
 */
export const Discarding = createContext<RefObject<boolean> | null>(null);

/** Says that `text` was refused when the field goes from the screen; `kept` is the value it keeps. */
export function useRefusedOnLeaving(label: string, text: string, problem: string | undefined, kept: string, unit?: string): void {
  const { show } = useToast();
  const discarding = useContext(Discarding);
  const said =
    problem === undefined || text === kept
      ? null
      : `“${text.trim()}” in ${label} was not saved. ${problem} ${label} is still ${kept === "" ? "empty" : unit === undefined ? kept : `${kept} ${unit}`}.`;
  const latest = useRef(said);
  latest.current = said;
  useEffect(
    () => () => {
      if (latest.current !== null && discarding !== null && discarding.current !== true) show(latest.current, "problem");
    },
    [show, discarding],
  );
}
