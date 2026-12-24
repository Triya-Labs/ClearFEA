// SPDX-License-Identifier: AGPL-3.0-or-later
// Files dragged over the page and dropped on it (M22.24). jsdom has no DataTransfer, so a drag
// event is given an object with what the page reads of one.
import { createEvent, fireEvent } from "@testing-library/react";

/** Drags the files over the page, and drops them unless `held`. True when the page took the event and the browser did not. */
export function drag(files: readonly File[], held = false, types: readonly string[] = ["Files"]): boolean {
  const dataTransfer = { types, files, dropEffect: "none" };
  const over = fireEvent.dragOver(document.body, { dataTransfer });
  if (held) return !over;
  return !fireEvent.drop(document.body, { dataTransfer });
}

/** The files leave the element under them: for another element of the page, or out of the window (null). */
export function dragOut(to: Element | null): void {
  const event = createEvent.dragLeave(document.body);
  // jsdom's drag event has no relatedTarget of its own.
  Object.defineProperty(event, "relatedTarget", { value: to });
  fireEvent(document.body, event);
}
