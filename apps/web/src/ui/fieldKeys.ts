// SPDX-License-Identifier: AGPL-3.0-or-later
// The keyboard and the mouse in a panel's fields (M22.32, ADR-416; SPEC 13.7, 13.10). An engineer
// types a force as 200, Tab, 0, Tab, -500, Enter, and what is typed must land in a value each time.
// So Tab goes from field to field: a row's unit list and ? mark have keys of their own (Alt+Down
// and F1 in the field), and what is still a stop of its own between two fields, the ? mark of a row
// that is only read and the heading of an open group, is passed over on the way forward and reached
// with Shift+Tab. A click into a number field marks the number, as Tab does, so that what is typed
// replaces it: 0-2 kN and 200500 are nobody's force.

import { type KeyboardEvent, type MouseEvent, useRef } from "react";

/** What Tab passes over on its way from a field to the next one. */
export const TAB_PAST = "data-tab-past";

/** The stops of Tab, before those that are hidden or taken out of its order are left out. */
const STOPS = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]';

/** Whether the browser's own Tab would stop here. */
function isStop(element: HTMLElement): boolean {
  if (element.tabIndex < 0 || element.closest("[hidden]") !== null) return false;
  // Of a set of radio buttons Tab stops on the one that is chosen.
  if (element instanceof HTMLInputElement && element.type === "radio" && !element.checked && element.name !== "") {
    const set = element.ownerDocument.getElementsByName(element.name);
    if ([...set].some((other) => other instanceof HTMLInputElement && other.checked)) return false;
  }
  return element.checkVisibility?.() ?? true;
}

/**
 * Where Tab goes from a field when something to pass over comes next: the first stop after it in
 * its card or dialog. Null where the browser's own Tab does the same, and at the end of the card.
 */
export function stopAfter(field: Element): HTMLElement | null {
  const card = field.closest('[role="dialog"], .ui-card');
  if (card === null) return null;
  const after = [...card.querySelectorAll<HTMLElement>(STOPS)].filter(
    (element) => (field.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 && isStop(element),
  );
  const next = after.findIndex((element) => !element.hasAttribute(TAB_PAST));
  return next > 0 ? (after[next] as HTMLElement) : null;
}

/** Tab in a field: on to the next one, over the ? marks and headings between them. */
export function tabOn(event: KeyboardEvent<HTMLElement>): void {
  if (event.key !== "Tab" || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented) return;
  const field = event.target as HTMLElement;
  if (!field.matches("input, select, textarea")) return;
  const next = stopAfter(field);
  if (next === null) return;
  event.preventDefault();
  // A dialog, which keeps Tab inside itself, has nothing left to do with this one.
  event.stopPropagation();
  next.focus();
  if (next instanceof HTMLInputElement || next instanceof HTMLTextAreaElement) next.select();
}

/**
 * Marks the whole number when a click brings the keys into its field, so that what is typed
 * replaces it. A click in the field that has the keys already puts the caret where it is, and a
 * part marked by dragging stays marked.
 */
export function useMarkedOnClick(): {
  /** For the field's own `onFocus`. */
  entered: () => void;
  mouse: { onMouseDown: () => void; onClick: (event: MouseEvent<HTMLInputElement>) => void };
} {
  // Whether the field took the keys since the mouse was last pressed in it: a press comes before
  // the focus it brings, and a press on the field's name brings the focus alone.
  const fresh = useRef(false);
  return {
    entered: () => {
      fresh.current = true;
    },
    mouse: {
      onMouseDown: () => {
        fresh.current = false;
      },
      onClick: (event) => {
        const field = event.currentTarget;
        if (fresh.current && field.selectionStart === field.selectionEnd) field.select();
        fresh.current = false;
      },
    },
  };
}
