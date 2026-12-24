// SPDX-License-Identifier: AGPL-3.0-or-later
// The browser's own right-click menu (Back, Save as, Inspect) opens nowhere in ClearFEA (M22.18,
// ADR-397): the workbench has two menus of its own, on the rows of the tree and on the model, and
// a browser's menu in their place, or beside them, offers nothing for the work. The keys it repeats
// (copy, paste, open in a new tab) are not touched. A long press on a touch screen is not a right
// click: it selects text and opens links, so it is left as the device does it.

/** Keeps the browser's menu shut on every page; returns how to let it open again. */
export function turnOffBrowserMenu(target: Window): () => void {
  const shut = (event: MouseEvent) => {
    if ("pointerType" in event && event.pointerType === "touch") return;
    event.preventDefault();
  };
  // As the click comes in, so that nothing under it can stop the event on its way out.
  target.addEventListener("contextmenu", shut, true);
  return () => target.removeEventListener("contextmenu", shut, true);
}
