// SPDX-License-Identifier: AGPL-3.0-or-later
// Whether the page is on a phone (M25.16, ADR-395). The workbench is for a laptop or a desktop
// (SPEC 13.11), so on a phone a note stands in its place (SmallScreenPage.tsx). It is asked of the
// screen, not of the window: a person who narrows a window on a desktop keeps the workbench and what
// they have not saved in it, and a phone held on its side is still a phone.

import { useCallback, useEffect, useState } from "react";

/**
 * The shorter side of a screen, in CSS pixels, below which it is a phone's: the widest phones have
 * about 480, the smallest tablets and a laptop's screen at twice its size more than 500.
 */
export const PHONE_SCREEN = 500;

/** Whether this screen is a phone's. A browser that gives no size (0) is not taken for one. */
export function onPhone(screen: Pick<Screen, "width" | "height"> = window.screen): boolean {
  const side = Math.min(screen.width, screen.height);
  return side > 0 && side < PHONE_SCREEN;
}

/**
 * Whether the note stands in the workbench's place, and the way past it. It goes when the person
 * asks for the workbench anyway, and when the screen grows (a folding phone opened); it never comes
 * back over a workbench already shown, whose changes it would lose.
 */
export function useSmallScreen(): [small: boolean, openAnyway: () => void] {
  const [small, setSmall] = useState(() => onPhone());
  useEffect(() => {
    if (!small) return;
    const look = () => {
      if (!onPhone()) setSmall(false);
    };
    window.addEventListener("resize", look);
    return () => window.removeEventListener("resize", look);
  }, [small]);
  return [small, useCallback(() => setSmall(false), [])];
}
