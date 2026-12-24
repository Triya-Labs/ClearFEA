// SPDX-License-Identifier: AGPL-3.0-or-later
// The pop-over (M25.2, ADR-348 item 2): a small card that opens beside the control that asked
// for it, over everything else, and never changes the layout under it. It takes the keys when it
// opens; Esc closes it and gives them back to the control, and so does a press or a Tab outside.

import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./ui.css";

/** The gap between the control and its pop-over, and between the pop-over and the window's edge. */
const GAP = 6;
const EDGE = 8;

/** Where a pop-over of a size goes: under its control, or over it when there is no room under. */
export function popoverPlace(
  anchor: { left: number; right: number; top: number; bottom: number },
  size: { width: number; height: number },
  window: { width: number; height: number },
): { left: number; top: number } {
  // Its right edge under the control's, kept inside the window.
  const left = Math.max(EDGE, Math.min(anchor.right - size.width, window.width - size.width - EDGE));
  const under = anchor.bottom + GAP;
  const over = anchor.top - GAP - size.height;
  const top = under + size.height + EDGE <= window.height || over < EDGE ? under : over;
  return { left, top };
}

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]';

export function Popover({
  anchor,
  label,
  onClose,
  backTo,
  className,
  children,
}: {
  /** The control it opens beside, which gets the keys back when it closes. */
  anchor: RefObject<HTMLElement | null>;
  /** What gets the keys back on Esc where it is not that control: the field whose ? mark it is (M22.32). */
  backTo?: () => HTMLElement | null;
  /** Its name for a screen reader. */
  label: string;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const at = anchor.current;
    const own = box.current;
    if (at === null || own === null) return;
    const put = () => {
      const rect = own.getBoundingClientRect();
      setPlace(popoverPlace(at.getBoundingClientRect(), rect, { width: window.innerWidth, height: window.innerHeight }));
    };
    put();
    window.addEventListener("resize", put);
    return () => window.removeEventListener("resize", put);
  }, [anchor]);

  // The keys go to its first link or button, or to the card itself when it holds none: once it
  // has its place, since a browser gives the keys to nothing that is still hidden (M25.3).
  const placed = place !== null;
  useEffect(() => {
    const own = box.current;
    if (own === null || !placed) return;
    (own.querySelector<HTMLElement>(FOCUSABLE) ?? own).focus({ preventScroll: true });
  }, [placed]);

  // A press anywhere else closes it; what was pressed still gets its press.
  useEffect(() => {
    const outside = (event: PointerEvent | MouseEvent) => {
      const target = event.target as Node | null;
      if (target === null || box.current?.contains(target) || anchor.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener("pointerdown", outside, true);
    // The panel under it scrolls away from it: it closes rather than float over another row.
    const scrolled = (event: Event) => {
      if (box.current?.contains(event.target as Node)) return;
      onClose();
    };
    document.addEventListener("scroll", scrolled, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("scroll", scrolled, true);
    };
  }, [anchor, onClose]);

  return createPortal(
    <div
      ref={box}
      className={className === undefined ? "ui-popover" : `ui-popover ${className}`}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      style={place === null ? { left: 0, top: 0, visibility: "hidden" } : place}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        // Esc is the pop-over's: the panel under it keeps its draft and the workbench its selection.
        event.preventDefault();
        event.stopPropagation();
        onClose();
        (backTo?.() ?? anchor.current)?.focus();
      }}
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null;
        // The keys left it for something else (Tab, or a press on another control).
        if (next !== null && !event.currentTarget.contains(next) && !anchor.current?.contains(next)) onClose();
      }}
    >
      {children}
    </div>,
    document.body,
  );
}
