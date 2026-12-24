// SPDX-License-Identifier: AGPL-3.0-or-later
// The value a number field gives back while its text is refused (ADR-206 item 8, M24.35, ADR-402).
// A field reports its value at every keystroke, so on the way to a text it refuses it has already
// reported others: 1,250 passes through 1, 1.2 and 1.25. None of them is what was meant, so a
// refusal gives back the value the field held when the edit began, never the last one that read.

import { useRef } from "react";

export function useEditedValue<T>(value: T, onChange: (value: T) => void) {
  const before = useRef(value);
  // Whether a value has been reported since `before` was taken.
  const reported = useRef(false);
  return {
    /** An edit begins: the field takes the focus, or Enter has stored what it holds. */
    begin: () => {
      before.current = value;
      reported.current = false;
    },
    report: (next: T) => {
      onChange(next);
      reported.current = true;
    },
    /** The text is refused: the panel holds the value of before the edit again. */
    giveBack: () => {
      if (!reported.current) return;
      onChange(before.current);
      reported.current = false;
    },
  };
}
