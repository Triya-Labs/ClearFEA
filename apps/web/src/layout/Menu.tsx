// SPDX-License-Identifier: AGPL-3.0-or-later
// A menu that drops from a button (SPEC 13.1, M19.2c): the title bar's app menu, help and user
// menu. The button says it opens a menu; a click or Enter, Space or the down arrow opens it with
// its first item focused; the arrows move between items, Home and End go to the ends, Escape
// closes it and gives the focus back to the button, and a click elsewhere or Tab closes it. An
// item that is not available yet stays focusable, so its tooltip can be read, and does nothing.
// A choice (M25.8) is an item of which one in its group is marked: the user menu's interface mode.

import { Check, type LucideIcon } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";

export type MenuEntry =
  | {
      kind: "item";
      label: string;
      title?: string;
      icon?: LucideIcon;
      /** A word drawn after the label, such as "planned". */
      tag?: string;
      /** Shown but not available: it starts nothing. */
      unavailable?: boolean;
      /** Marks the item that stands for what is open now. */
      current?: boolean;
      onSelect?: () => void;
    }
  | {
      /** One of a group of choices, of which one is marked (the interface mode, M25.8). */
      kind: "choice";
      label: string;
      /** The name read out where the label alone would not say what is chosen. */
      name?: string;
      title?: string;
      checked: boolean;
      unavailable?: boolean;
      onSelect: () => void;
    }
  | { kind: "heading"; label: string }
  | { kind: "note"; label: string }
  | { kind: "separator" };

/** What the arrows move between: the items and the choices. */
const ITEMS = '[role="menuitem"], [role="menuitemradio"]';

export function Menu({
  label,
  title,
  className,
  button,
  entries,
  header,
  onOpen,
  align = "start",
}: {
  /** The menu's name, which is also the button's accessible name. */
  label: string;
  title?: string;
  className?: string;
  /** What the button shows. */
  button: ReactNode;
  entries: readonly MenuEntry[];
  /** Drawn at the top of the open menu, above its items (the user's name). */
  header?: ReactNode;
  /** Called each time the menu opens, to load what it lists. */
  onOpen?: () => void;
  /** Which edge of the button the menu lines up with. */
  align?: "start" | "end";
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const items = () => [...(list.current?.querySelectorAll<HTMLButtonElement>(ITEMS) ?? [])];

  function show() {
    setOpen(true);
    onOpen?.();
  }

  function close(refocus: boolean) {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  }

  // The first item takes the focus once the menu is drawn.
  useEffect(() => {
    if (open) list.current?.querySelector<HTMLButtonElement>(ITEMS)?.focus();
  }, [open]);

  // A press anywhere outside the menu closes it.
  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (root.current !== null && !root.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  function onTriggerKey(event: KeyboardEvent) {
    if (event.key === "ArrowDown" && !open) {
      event.preventDefault();
      show();
    }
  }

  function onListKey(event: KeyboardEvent) {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const go = (index: number) => all[(index + all.length) % all.length]?.focus();
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        go(at + 1);
        break;
      case "ArrowUp":
        event.preventDefault();
        go(at - 1);
        break;
      case "Home":
        event.preventDefault();
        go(0);
        break;
      case "End":
        event.preventDefault();
        go(all.length - 1);
        break;
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        close(true);
        break;
      case "Tab":
        setOpen(false);
        break;
    }
  }

  const id = `menu-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return (
    <div className={`menu${className === undefined ? "" : ` ${className}`}`} ref={root}>
      <button
        ref={trigger}
        type="button"
        className="menu-button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        title={title}
        onClick={() => (open ? close(false) : show())}
        onKeyDown={onTriggerKey}
      >
        {button}
      </button>
      {open && (
        <div ref={list} id={id} className={`menu-list menu-list-${align}`} role="menu" aria-label={label} onKeyDown={onListKey}>
          {header !== undefined && (
            <div className="menu-header" role="presentation">
              {header}
            </div>
          )}
          {entries.map((entry, index) => {
            const key = `${entry.kind}-${index}`;
            if (entry.kind === "separator") return <hr key={key} className="menu-separator" />;
            if (entry.kind === "heading") {
              return (
                <div key={key} className="menu-heading" role="presentation">
                  {entry.label}
                </div>
              );
            }
            if (entry.kind === "note") {
              return (
                <div key={key} className="menu-note" role="presentation">
                  {entry.label}
                </div>
              );
            }
            if (entry.kind === "choice") {
              return (
                <button
                  key={key}
                  type="button"
                  role="menuitemradio"
                  tabIndex={-1}
                  className={`menu-item menu-choice${entry.unavailable ? " menu-item-unavailable" : ""}`}
                  aria-checked={entry.checked}
                  aria-label={entry.name}
                  aria-disabled={entry.unavailable ? "true" : undefined}
                  title={entry.title}
                  onClick={() => {
                    if (entry.unavailable) return;
                    close(false);
                    if (!entry.checked) entry.onSelect();
                  }}
                >
                  {entry.checked ? <Check size={16} aria-hidden="true" /> : <span className="menu-icon-space" aria-hidden="true" />}
                  <span className="menu-label">{entry.label}</span>
                </button>
              );
            }
            const Icon = entry.icon;
            return (
              <button
                key={key}
                type="button"
                role="menuitem"
                tabIndex={-1}
                className={`menu-item${entry.unavailable ? " menu-item-unavailable" : ""}`}
                aria-disabled={entry.unavailable ? "true" : undefined}
                aria-current={entry.current ? "page" : undefined}
                title={entry.title}
                onClick={() => {
                  if (entry.unavailable) return;
                  close(false);
                  entry.onSelect?.();
                }}
              >
                {Icon !== undefined ? <Icon size={16} aria-hidden="true" /> : <span className="menu-icon-space" aria-hidden="true" />}
                <span className="menu-label">{entry.label}</span>
                {entry.tag !== undefined && <span className="menu-tag">{entry.tag}</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
