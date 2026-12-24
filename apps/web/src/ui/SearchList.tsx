// SPDX-License-Identifier: AGPL-3.0-or-later
// A long list of named choices with a search over it (M22.24), always open under its search: for
// more choices than fit a list that opens, such as the material library. The keys stay in the
// search, where the arrows, Page Up, Page Down, Home and End move through what it found.

import { Search } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { SelectOption } from "./fields";
import "./ui.css";

export type SearchOption = SelectOption & {
  /** More words the search finds the choice by, not shown. */
  words?: string;
};
export type SearchGroup = { label: string; options: readonly SearchOption[] };

/** Whether every word typed is somewhere in the choice's name or its further words. */
export function searchFinds(option: SearchOption, query: string): boolean {
  const text = `${option.label} ${option.words ?? ""}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

/** How far Page Up and Page Down move. */
const PAGE = 5;

export function SearchList({
  label,
  searchLabel,
  value,
  groups,
  nothing,
  onChange,
}: {
  /** What the choices are, as a screen reader says the list's name. */
  label: string;
  /** The search's name, which also stands in it while it is empty. */
  searchLabel: string;
  /** The choice taken. */
  value: string;
  /** The choices under their headings; a group without one that is found is not drawn. */
  groups: readonly SearchGroup[];
  /** What to say when nothing is found. */
  nothing: string;
  /** Called with the choice taken; a search that no longer finds it takes the first it finds. */
  onChange: (value: string) => void;
}) {
  const [query, setQuery] = useState("");
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const found = (typed: string) =>
    groups.map((group) => ({ ...group, options: group.options.filter((o) => searchFinds(o, typed.trim())) })).filter((g) => g.options.length > 0);
  const shown = found(query);
  const options = shown.flatMap((group) => group.options);
  const at = options.findIndex((o) => o.value === value);
  const optionId = (index: number) => `${id}-${index}`;

  // The choice taken is kept in sight inside the list, without moving the panel round it.
  useEffect(() => {
    void query;
    void value;
    const box = list.current;
    const row = box?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (box === null || row === null || row === undefined) return;
    const over = row.offsetTop - box.offsetTop;
    if (over < box.scrollTop) box.scrollTop = over;
    else if (over + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = over + row.offsetHeight - box.clientHeight;
  }, [query, value]);

  const take = (index: number) => {
    const next = options[Math.max(0, Math.min(options.length - 1, index))];
    if (next !== undefined && next.value !== value) onChange(next.value);
  };
  const steps: Record<string, number> = {
    ArrowDown: at + 1,
    ArrowUp: at - 1,
    PageDown: at + PAGE,
    PageUp: at - PAGE,
    Home: 0,
    End: options.length - 1,
  };

  let index = -1;
  return (
    <div className="ui-search-list">
      <div className="ui-search">
        <Search size={14} aria-hidden="true" />
        <input
          type="search"
          role="combobox"
          className="ui-input ui-search-input"
          aria-label={searchLabel}
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-activedescendant={at === -1 ? undefined : optionId(at)}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
          placeholder={searchLabel}
          value={query}
          onChange={(event) => {
            const typed = event.target.value;
            setQuery(typed);
            const next = found(typed).flatMap((group) => group.options);
            if (next[0] !== undefined && !next.some((o) => o.value === value)) onChange(next[0].value);
          }}
          onKeyDown={(event) => {
            const to = steps[event.key];
            // Home and End move in the text while there is one.
            if (to === undefined || event.shiftKey || (query !== "" && (event.key === "Home" || event.key === "End"))) return;
            event.preventDefault();
            take(to);
          }}
        />
      </div>
      <div ref={list} id={`${id}-list`} className="ui-search-options" role="listbox" aria-label={label}>
        {options.length === 0 && (
          <p className="ui-search-none" role="status">
            {nothing}
          </p>
        )}
        {shown.map((group) => (
          // biome-ignore lint/a11y/useSemanticElements: a group of options in a list, not of fields in a form
          <div key={group.label} role="group" aria-label={group.label}>
            <p className="ui-search-group" aria-hidden="true">
              {group.label}
            </p>
            {group.options.map((option) => {
              index += 1;
              return (
                // biome-ignore lint/a11y/useKeyWithClickEvents: the arrow keys of the search choose an option
                <div
                  key={option.value}
                  id={optionId(index)}
                  className="ui-search-option"
                  role="option"
                  tabIndex={-1}
                  aria-selected={option.value === value}
                  title={option.label}
                  onClick={() => onChange(option.value)}
                >
                  {option.label}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
