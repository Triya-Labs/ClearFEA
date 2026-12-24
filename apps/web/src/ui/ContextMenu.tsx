// SPDX-License-Identifier: AGPL-3.0-or-later
// The menu of a right click (M22.18, ADR-397): what can be done with one thing, at the pointer.
// Its first item takes the keys; the arrows, Home and End move between the items, Enter and Space
// start one, and Esc closes the menu and gives the keys back to what was clicked. A press
// elsewhere, Tab, a scroll or a window made another size closes it. An item that cannot be used
// now stays in the menu with its reason under it, so that the reason is read before anything is
// tried (as the panels' greyed buttons, SPEC 13.7).

import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./ui.css";

/** The room kept between the menu and the window's edge. */
const EDGE = 8;

export interface ContextMenuItem {
  label: string;
  /** A small picture before the words. */
  icon?: ReactNode;
  /** An action that removes something. */
  danger?: boolean;
  /** Why it cannot be used now; it is then greyed and starts nothing. */
  reason?: string | null;
  onSelect: () => void;
}

/** Where a menu of a size opens from a point: right of it and under it, or on its other side where there is no room. */
export function contextMenuPlace(
  at: { x: number; y: number },
  size: { width: number; height: number },
  window: { width: number; height: number },
): { left: number; top: number } {
  const put = (point: number, length: number, room: number) =>
    Math.max(EDGE, point + length + EDGE <= room ? point : Math.min(point - length, room - length - EDGE));
  return { left: put(at.x, size.width, window.width), top: put(at.y, size.height, window.height) };
}

export function ContextMenu({
  at,
  label,
  items,
  from,
  onClose,
}: {
  /** The point clicked, in the window. */
  at: { x: number; y: number };
  /** What the menu is for ("Fixed support 1"), its name for a screen reader. */
  label: string;
  items: readonly ContextMenuItem[];
  /** What was clicked, which gets the keys back. */
  from?: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const { x, y } = at;

  useLayoutEffect(() => {
    const own = box.current;
    if (own === null) return;
    setPlace(contextMenuPlace({ x, y }, own.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight }));
  }, [x, y]);

  const all = () => [...(box.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];

  // Once it has its place, since a browser gives the keys to nothing that is still hidden.
  const placed = place !== null;
  useEffect(() => {
    if (placed) box.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus({ preventScroll: true });
  }, [placed]);

  useEffect(() => {
    const outside = (event: Event) => {
      if (!box.current?.contains(event.target as Node | null)) onClose();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("scroll", outside, true);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("scroll", outside, true);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={box}
      className="ui-context-menu"
      role="menu"
      aria-label={label}
      tabIndex={-1}
      style={place === null ? { left: 0, top: 0, visibility: "hidden" } : place}
      onKeyDown={(event) => {
        const items = all();
        const now = items.indexOf(document.activeElement as HTMLButtonElement);
        const go = (index: number) => {
          event.preventDefault();
          items[(index + items.length) % items.length]?.focus();
        };
        if (event.key === "ArrowDown") go(now + 1);
        else if (event.key === "ArrowUp") go(now <= 0 ? items.length - 1 : now - 1);
        else if (event.key === "Home") go(0);
        else if (event.key === "End") go(items.length - 1);
        else if (event.key === "Escape" || event.key === "Tab") {
          // Esc is the menu's alone: the panel under it keeps its draft and the workbench its selection.
          event.preventDefault();
          event.stopPropagation();
          onClose();
          from?.current?.focus();
        }
      }}
    >
      {items.map((item, index) => {
        const reason = item.reason ?? null;
        return (
          <button
            key={item.label}
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="ui-context-item"
            data-danger={item.danger ? "" : undefined}
            aria-disabled={reason === null ? undefined : "true"}
            aria-description={reason ?? undefined}
            onClick={() => {
              if (reason !== null) return;
              onClose();
              // What the item opens (a dialog) gives the keys back to what was clicked.
              from?.current?.focus();
              item.onSelect();
            }}
          >
            {item.icon}
            <span className="ui-context-words">
              <span>{item.label}</span>
              {/* A reason that the next item shares is drawn once, under the last of them. */}
              {reason !== null && reason !== (items[index + 1]?.reason ?? null) && (
                <span className="ui-context-reason" aria-hidden="true">
                  {reason}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>,
    document.body,
  );
}
