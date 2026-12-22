// SPDX-License-Identifier: AGPL-3.0-or-later
// The docs page (SPEC 18.6; M24.29, ADR-391), at /app/docs and /app/docs/<chapter>: the user guide
// as a manual with its chapters at the side, a search over every section, the chapter's own
// sections at the right and the chapters before and after it at its foot. It asks the server for
// nothing and needs no session, so a visitor, a person signed in and another site's link all open
// the same page. Its words are docs/USER_GUIDE.md and docs/LIMITATIONS.md of this build (book.ts),
// its pictures docs/images/guide, its command reference the command registry (CommandReference.tsx)
// and its lists of examples and verification cases the repository's own records (Library.tsx).
//
// A link to another place in the page changes the address and draws it without loading the page
// again; one opened in a new tab, or typed, opens the same place.

import { ArrowLeft, ArrowRight, ExternalLink, Menu as MenuIcon, Moon, Search, Sun, X } from "lucide-react";
import { type MouseEvent, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import limitations from "../../../../docs/LIMITATIONS.md?raw";
import guide from "../../../../docs/USER_GUIDE.md?raw";
import { type Drawing, Markdown } from "../home/markdown";
import { Logo } from "../layout/AppHeader";
import { useTheme } from "../layout/theme";
import { WORKBENCH_PATH } from "../pages";
import { COMMANDS_CHAPTER, DOCS_PATH, docsChapterOf } from "./address";
import { anchorOf, bookOf, type Chapter, chapterPath, type Heading, linkOf, PARTS } from "./book";
import { COMMAND_TABS, CommandReference, commandSections } from "./CommandReference";
import { CaseTable, ExampleCards } from "./Library";
import { guidePicture } from "./pictures";
import { searchBook, sectionsOf } from "./search";
import "../ui/ui.css";
import "../layout/frame.css";
import "../home/home.css";
import "./docs.css";

const BOOK = bookOf(guide, limitations);
const SECTIONS = [...BOOK.flatMap(sectionsOf), ...commandSections()];
const DRAWING: Drawing = { linkOf: (target) => linkOf(BOOK, target), pictureOf: guidePicture, anchorOf };

interface Place {
  chapter: string;
  /** The heading's anchor, or "" for the chapter's top. */
  anchor: string;
  /** How far down the page was when it was left, where the browser goes back to it. */
  scroll: number | null;
}

function placeNow(): Place {
  const state: unknown = window.history.state;
  const scroll = typeof state === "object" && state !== null && "docsScroll" in state ? state.docsScroll : null;
  return {
    chapter: docsChapterOf(window.location.pathname) ?? "",
    anchor: decodeURIComponent(window.location.hash.slice(1)),
    scroll: typeof scroll === "number" ? scroll : null,
  };
}

/** Keeps how far down the page is with its entry in the browser's history. */
function keepScroll(): void {
  window.history.replaceState({ docsScroll: window.scrollY }, "");
}

/** The headings of a chapter's page; the command reference's are its tabs. */
function headingsOf(chapter: Chapter): readonly Heading[] {
  return chapter.id === COMMANDS_CHAPTER
    ? COMMAND_TABS.map((tab) => ({ level: 2, text: tab.title, anchor: tab.anchor }))
    : chapter.headings;
}

/** The heading the reader is at: the last one above the upper third of the window. */
function useHeadingShown(headings: readonly Heading[]): string | null {
  const [shown, setShown] = useState<string | null>(null);
  useEffect(() => {
    let frame = 0;
    const read = () => {
      frame = 0;
      let at: string | null = null;
      for (const heading of headings) {
        const element = document.getElementById(heading.anchor);
        if (element === null || element.getBoundingClientRect().top > 160) break;
        at = heading.anchor;
      }
      setShown(at);
    };
    const ask = () => {
      if (frame === 0) frame = window.requestAnimationFrame(read);
    };
    ask();
    window.addEventListener("scroll", ask, { passive: true });
    return () => {
      window.removeEventListener("scroll", ask);
      window.cancelAnimationFrame(frame);
    };
  }, [headings]);
  return shown;
}

export function DocsPage() {
  const [theme, setTheme] = useTheme();
  const [place, setPlace] = useState<Place>(placeNow);
  const [menuOpen, setMenuOpen] = useState(false);
  const chapter = BOOK.find((c) => c.id === place.chapter);
  const headings = useMemo(() => (chapter === undefined ? [] : headingsOf(chapter)), [chapter]);
  const shown = useHeadingShown(headings);
  const main = useRef<HTMLElement>(null);

  useEffect(() => {
    const back = () => setPlace(placeNow());
    // The page puts the reader back itself: the browser would do so before the chapter is drawn.
    window.history.scrollRestoration = "manual";
    window.addEventListener("popstate", back);
    window.addEventListener("pagehide", keepScroll);
    return () => {
      window.history.scrollRestoration = "auto";
      window.removeEventListener("popstate", back);
      window.removeEventListener("pagehide", keepScroll);
    };
  }, []);

  useLayoutEffect(() => {
    if (place.scroll !== null) window.scrollTo(0, place.scroll);
    else if (place.anchor !== "") document.getElementById(place.anchor)?.scrollIntoView();
    else window.scrollTo(0, 0);
  }, [place]);

  useEffect(() => {
    document.title = chapter === undefined || chapter.id === "" ? "ClearFEA documentation" : `${chapter.title} · ClearFEA documentation`;
  }, [chapter]);

  const go = useCallback((href: string) => {
    keepScroll();
    window.history.pushState(null, "", href);
    setPlace(placeNow());
    setMenuOpen(false);
    // A keyboard or a screen reader goes on from the new chapter, not from the link it left.
    main.current?.focus({ preventScroll: true });
  }, []);

  /** A plain click on a link inside the docs page draws its place here; any other is the browser's. */
  const follow = (event: MouseEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element ? event.target.closest("a") : null;
    if (link === null || link.target !== "" || link.origin !== window.location.origin || docsChapterOf(link.pathname) === null) return;
    event.preventDefault();
    go(link.href);
  };

  const at = chapter === undefined ? -1 : BOOK.indexOf(chapter);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: the click is a link's, which the keyboard sends too
    <div className="docs" onClick={follow}>
      <a className="docs-skip" href="#docs-main">
        Skip to the content
      </a>
      <header className="docs-header">
        <button
          type="button"
          className="docs-icon-button docs-menu-button"
          aria-expanded={menuOpen}
          aria-controls="docs-chapters"
          aria-label={menuOpen ? "Hide the chapters" : "Show the chapters"}
          onClick={() => setMenuOpen((open) => !open)}
        >
          {menuOpen ? <X size={18} aria-hidden="true" /> : <MenuIcon size={18} aria-hidden="true" />}
        </button>
        <a className="docs-brand" href={DOCS_PATH}>
          <Logo />
          <span>
            Clear<strong>FEA</strong>
          </span>
          <span className="docs-brand-page">Documentation</span>
        </a>
        <SearchBox onGo={go} />
        <button
          type="button"
          className="docs-icon-button"
          title={theme === "dark" ? "Use the light theme" : "Use the dark theme"}
          aria-label={theme === "dark" ? "Light theme" : "Dark theme"}
          onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
        >
          {theme === "dark" ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
        </button>
        <a className="ui-button ui-button-main docs-open" href={WORKBENCH_PATH}>
          <span className="docs-open-words">Open the workbench</span>
          <ExternalLink size={14} aria-hidden="true" />
        </a>
      </header>

      <div className="docs-body">
        <nav className="docs-nav" id="docs-chapters" aria-label="Chapters" data-open={menuOpen ? "" : undefined}>
          <ChapterLink chapter={BOOK[0]} current={place.chapter} />
          {PARTS.map((part) => (
            <section key={part.name}>
              <h2>{part.name}</h2>
              <ol>
                {BOOK.filter((c) => c.part === part.name).map((c) => (
                  <li key={c.id}>
                    <ChapterLink chapter={c} current={place.chapter} />
                    {c.id === place.chapter && <SectionLinks headings={headings.filter((h) => h.level === 2)} shown={shown} />}
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </nav>

        <main className="docs-main" id="docs-main" ref={main} tabIndex={-1}>
          {chapter === undefined ? (
            <article>
              <h1>There is no such chapter</h1>
              <p>
                The documentation has no chapter at this address. Choose one from the list of chapters, search for a word, or go to
                its <a href={DOCS_PATH}>first page</a>.
              </p>
            </article>
          ) : (
            <article aria-labelledby="docs-title">
              {chapter.part !== null && <p className="docs-part">{chapter.part}</p>}
              <h1 id="docs-title">
                {chapter.number !== null && <span className="docs-number">{chapter.number}</span>}
                {chapter.id === "" ? "ClearFEA documentation" : chapter.title}
              </h1>
              {chapter.text !== "" && <Markdown text={chapter.text} shift={2 - chapter.sections} drawing={DRAWING} />}
              {chapter.id === "" && <Contents />}
              {chapter.id === COMMANDS_CHAPTER && <CommandReference book={BOOK} />}
              {chapter.id === "examples" && <ExampleCards />}
              {chapter.id === "verification" && <CaseTable />}
              <Neighbours before={BOOK[at - 1]} after={BOOK[at + 1]} />
            </article>
          )}
        </main>

        <aside className="docs-sections" aria-label="On this page">
          {headings.length > 1 && (
            <>
              <h2>On this page</h2>
              <SectionLinks headings={headings} shown={shown} />
            </>
          )}
        </aside>
      </div>
    </div>
  );
}

function ChapterLink({ chapter, current }: { chapter: Chapter | undefined; current: string }) {
  if (chapter === undefined) return null;
  return (
    <a className="docs-chapter" href={chapterPath(chapter.id)} aria-current={chapter.id === current ? "page" : undefined}>
      {chapter.number !== null && <span className="docs-number">{chapter.number}</span>}
      {chapter.id === "" ? "Introduction" : chapter.title}
    </a>
  );
}

function SectionLinks({ headings, shown }: { headings: readonly Heading[]; shown: string | null }) {
  return (
    <ul className="docs-section-links">
      {headings.map((heading) => (
        <li key={heading.anchor} data-level={heading.level}>
          <a href={`#${heading.anchor}`} aria-current={heading.anchor === shown ? "location" : undefined}>
            {heading.text}
          </a>
        </li>
      ))}
    </ul>
  );
}

/** The first page's list of every part, chapter and section. */
function Contents() {
  return (
    <section className="docs-contents" aria-label="Contents">
      {PARTS.map((part) => (
        <section key={part.name}>
          <h2>{part.name}</h2>
          <ul>
            {BOOK.filter((c) => c.part === part.name).map((c) => (
              <li key={c.id}>
                <a href={chapterPath(c.id)}>
                  <span className="docs-number">{c.number}</span>
                  {c.title}
                </a>
                <p>
                  {headingsOf(c)
                    .filter((h) => h.level === 2)
                    .map((h) => h.text)
                    .join(" · ")}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </section>
  );
}

function Neighbours({ before, after }: { before: Chapter | undefined; after: Chapter | undefined }) {
  return (
    <nav className="docs-neighbours" aria-label="Previous and next chapter">
      {before !== undefined && (
        <a href={chapterPath(before.id)} rel="prev">
          <ArrowLeft size={16} aria-hidden="true" />
          <span>
            <small>Previous</small>
            {before.id === "" ? "Introduction" : before.title}
          </span>
        </a>
      )}
      {after !== undefined && (
        <a href={chapterPath(after.id)} rel="next">
          <span>
            <small>Next</small>
            {after.title}
          </span>
          <ArrowRight size={16} aria-hidden="true" />
        </a>
      )}
    </nav>
  );
}

/** Whether a key pressed there is text being typed. */
function typing(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
}

/** The search over every section, its results in a list under it; "/" moves to it from anywhere. */
function SearchBox({ onGo }: { onGo: (href: string) => void }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const listId = useId();
  const hits = useMemo(() => searchBook(SECTIONS, query), [query]);
  const listed = open && query.trim() !== "";

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || typing(event.target)) return;
      event.preventDefault();
      input.current?.focus();
      input.current?.select();
    };
    const away = (event: PointerEvent) => {
      if (event.target instanceof Node && box.current?.contains(event.target) !== true) setOpen(false);
    };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", away);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", away);
    };
  }, []);

  const choose = (index: number) => {
    const hit = hits[index];
    if (hit === undefined) return;
    setOpen(false);
    input.current?.blur();
    onGo(hit.section.href);
  };

  return (
    <div className="docs-search" ref={box}>
      <Search size={15} aria-hidden="true" />
      <input
        ref={input}
        type="search"
        role="combobox"
        aria-label="Search the documentation"
        aria-expanded={listed}
        aria-controls={listId}
        aria-activedescendant={listed && hits.length > 0 ? `${listId}-${active}` : undefined}
        aria-autocomplete="list"
        autoComplete="off"
        spellCheck={false}
        placeholder="Search the documentation"
        value={query}
        onFocus={() => setOpen(true)}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const step = event.key === "ArrowDown" ? 1 : -1;
            if (hits.length > 0) setActive((active + step + hits.length) % hits.length);
          } else if (event.key === "Enter") choose(active);
          else if (event.key === "Escape") {
            setOpen(false);
            input.current?.blur();
          }
        }}
      />
      <span className="docs-key" aria-hidden="true">
        /
      </span>
      {listed && (
        <div className="docs-hits" id={listId} role="listbox" aria-label="Sections found">
          {hits.length === 0 && <p>No section has all of these words.</p>}
          {hits.map((hit, index) => (
            // biome-ignore lint/a11y/useKeyWithClickEvents: the arrow keys and Enter of the search choose an option
            <div
              key={`${hit.section.place} ${hit.section.title} ${hit.section.href}`}
              id={`${listId}-${index}`}
              className="docs-hit"
              role="option"
              tabIndex={-1}
              aria-selected={index === active}
              onPointerEnter={() => setActive(index)}
              onClick={() => choose(index)}
            >
              <strong>{hit.section.title}</strong>
              <small>{hit.section.place}</small>
              <p>{hit.extract}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
