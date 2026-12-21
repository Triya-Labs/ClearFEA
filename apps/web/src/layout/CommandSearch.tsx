// SPDX-License-Identifier: AGPL-3.0-or-later
// Command search (SPEC 13.5, 13.1; M19.10, ADR-209): the search in the title bar and the dialog
// that Ctrl+K and it open. The dialog lists the registry's entries that the words typed find
// (commands/search.ts), best first, each with its place, its key and its tooltip or why it cannot
// start now; a greyed one carries its tag, and a planned one says that choosing it opens the
// roadmap (M24.11). The arrow keys move through the list,
// Enter or a click chooses, Esc or a click outside closes. What a choice does is the workbench's
// (App.tsx): it moves to the entry's workspace and tab and starts it.

import { Search, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useMode } from "../commands/modes";
import { choiceOf, greyedTag, placeName, searchCommands } from "../commands/search";
import type { RegistryEntry, ResultContext, WorkbenchContext, Workspace } from "../commands/types";

/** The key that opens the search, as SPEC 13.10 writes it. */
export const SEARCH_KEY = "Ctrl+K";

/** The search in the title bar (SPEC 13.1): a field-like button that opens the dialog. */
export function CommandSearchButton({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      className="header-search"
      aria-keyshortcuts="Control+K"
      aria-haspopup="dialog"
      title={`Find any command of the four workspaces by its name or what it does, and start it (${SEARCH_KEY})`}
      onClick={onOpen}
    >
      <Search size={15} aria-hidden="true" />
      <span className="header-search-text">Search commands</span>
      <kbd className="header-search-key">{SEARCH_KEY}</kbd>
    </button>
  );
}

/** "1 command", "12 commands". */
function counted(count: number): string {
  return `${count} command${count === 1 ? "" : "s"}`;
}

export function CommandSearch({
  shown,
  workbench,
  results,
  onChoose,
  onClose,
}: {
  /** The workspace shown, where a command of the Tools tab is started. */
  shown: Workspace;
  workbench: WorkbenchContext;
  /** The context of the run shown while it has results, as the ribbon has it; else null. */
  results: ResultContext | null;
  /** Called with the entry chosen, once the dialog has closed. */
  onChoose: (entry: RegistryEntry) => void;
  onClose: () => void;
}) {
  const mode = useMode();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const titleId = useId();
  const listId = useId();
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const hits = useMemo(() => searchCommands(query, mode), [query, mode]);
  const at = Math.min(active, Math.max(hits.length - 1, 0));
  const optionId = (entry: RegistryEntry) => `${listId}-${entry.id}`;

  // The focus comes back to where it was when the dialog closes.
  useEffect(() => {
    const before = document.activeElement;
    field.current?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);

  // A press outside the dialog closes it.
  const closeNow = useRef(onClose);
  closeNow.current = onClose;
  useEffect(() => {
    const away = (event: MouseEvent) => {
      if (box.current !== null && !box.current.contains(event.target as Node)) closeNow.current();
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, []);

  // The row chosen by the keys stays in sight.
  const activeEntry = hits[at]?.entry;
  useEffect(() => {
    if (activeEntry === undefined) return;
    const row = list.current?.querySelector<HTMLElement>(`[data-command="${activeEntry.id}"]`);
    row?.scrollIntoView?.({ block: "nearest" });
  }, [activeEntry]);

  const choose = (entry: RegistryEntry) => {
    onClose();
    onChoose(entry);
  };

  return (
    <div className="home-dialog-backdrop command-search-backdrop">
      <div ref={box} className="pane command-search" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className="visually-hidden">
          Search commands
        </h2>
        <div className="command-search-field">
          <Search size={17} aria-hidden="true" />
          <input
            ref={field}
            type="text"
            role="combobox"
            aria-label="Search commands"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={activeEntry === undefined ? undefined : optionId(activeEntry)}
            placeholder="Search commands by name or what they do"
            spellCheck={false}
            autoComplete="off"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                onClose();
              } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                if (hits.length === 0) return;
                const step = event.key === "ArrowDown" ? 1 : -1;
                setActive((at + step + hits.length) % hits.length);
              } else if (event.key === "Enter") {
                event.preventDefault();
                if (activeEntry !== undefined) choose(activeEntry);
              }
            }}
          />
          <button type="button" className="command-search-close" aria-label="Close" title="Close (Esc)" onClick={onClose}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        {hits.length === 0 ? (
          <p className="command-search-empty" role="status">
            No command matches “{query.trim()}”.
            {mode === "simple" && " Simple mode leaves out the Advanced commands and those not built yet."}
          </p>
        ) : (
          <div ref={list} id={listId} className="command-search-list" role="listbox" aria-label="Commands">
            {hits.map(({ entry }, index) => {
              const { reason } = choiceOf(entry, shown, workbench, results);
              const Icon = entry.icon ?? SlidersHorizontal;
              const tag = greyedTag(entry);
              return (
                <div
                  key={entry.id}
                  id={optionId(entry)}
                  role="option"
                  aria-selected={index === at}
                  data-command={entry.id}
                  className={`command-search-option${entry.kind === "greyed" ? " command-search-greyed" : ""}`}
                  onMouseMove={() => {
                    if (index !== at) setActive(index);
                  }}
                  onMouseDown={(event) => event.preventDefault()}
                  tabIndex={-1}
                  onClick={() => choose(entry)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") choose(entry);
                  }}
                >
                  <Icon size={18} strokeWidth={1.7} aria-hidden="true" className="command-search-icon" />
                  <span className="command-search-main">
                    <span className="command-search-head">
                      <span className="command-search-name">{entry.name}</span>
                      {tag !== null && <span className="ribbon-tag command-search-tag">{tag}</span>}
                      <span className="command-search-place">{placeName(entry)}</span>
                    </span>
                    {entry.kind === "greyed" ? (
                      // Its tag says it is greyed; a planned one also names its block, and opens the roadmap (M24.11).
                      entry.planned !== null && (
                        <span className="command-search-note">Planned: {entry.planned}. Choosing it opens the roadmap in a new tab.</span>
                      )
                    ) : (
                      <span className={reason === null ? "command-search-note" : "command-search-note command-search-why"}>
                        {reason ?? entry.tooltip ?? "A list on the ribbon: choosing it takes you there."}
                      </span>
                    )}
                  </span>
                  {entry.shortcut !== null && <kbd className="keymap-key command-search-key">{entry.shortcut}</kbd>}
                </div>
              );
            })}
          </div>
        )}
        <p className="command-search-foot">
          <span>↑ ↓ to move, Enter to start, Esc to close.</span>
          <span>
            {counted(hits.length)}
            {mode === "simple" && " in Simple mode"}
          </span>
        </p>
      </div>
    </div>
  );
}
