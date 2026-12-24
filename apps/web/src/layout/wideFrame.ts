// SPDX-License-Identifier: AGPL-3.0-or-later
// The pages laid out for a larger screen on a tablet (M22.23, ADR-403, SPEC 13.11): the start page,
// a project's page and the workbench are at least 1024 px wide, and a tablet held upright has 600 to
// 1000, so its right side was past the screen's edge. While one of them is drawn, such a tablet is
// told to lay the page out 1024 px wide and to show the whole of it, a little smaller. Only a phone's
// or a tablet's browser reads this; a window on a desktop is as it was. A phone keeps its own size:
// there a note stands in the place of these pages (smallScreen.ts, ADR-395).

import { useEffect } from "react";
import { PHONE_SCREEN } from "./smallScreen";

/** The smallest width of a page's frame, in CSS pixels (`.shell` in ../styles.css). */
export const FRAME_WIDTH = 1024;

/**
 * What the page's viewport is set to on a screen of this size, as it is held now, or null where the
 * page keeps its own: the frame fits the screen's width, or the screen is a phone's. The scale is
 * named: without it a browser that has drawn the page once keeps the scale it is at.
 */
export function frameViewport(screen: Pick<Screen, "width" | "height">, landscape: boolean): string | null {
  // Some browsers give a tablet's sides as it is held, others always as it stands upright.
  const [short, long] = [Math.min(screen.width, screen.height), Math.max(screen.width, screen.height)];
  if (short < PHONE_SCREEN) return null;
  const held = landscape ? long : short;
  return held < FRAME_WIDTH ? `width=${FRAME_WIDTH}, initial-scale=${held / FRAME_WIDTH}` : null;
}

/** Whether the screen is held on its side, by the browser's word or else by the window's shape. */
function onItsSide(): boolean {
  const held = window.screen.orientation?.type;
  return held === undefined ? window.innerWidth > window.innerHeight : held.startsWith("landscape");
}

/** For a page laid out for 1024 px or more: a tablet narrower than that shows the whole of it. */
export function useWideFrame(): void {
  useEffect(() => {
    const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (viewport === null) return;
    const own = viewport.content;
    const put = () => {
      const next = frameViewport(window.screen, onItsSide()) ?? own;
      if (viewport.content !== next) viewport.content = next;
    };
    put();
    // Turning the tablet changes the window's size too.
    window.addEventListener("resize", put);
    return () => {
      window.removeEventListener("resize", put);
      viewport.content = own;
    };
  }, []);
}
