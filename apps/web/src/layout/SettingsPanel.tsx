// SPDX-License-Identifier: AGPL-3.0-or-later
import { Check, RefreshCw, Undo2 } from "lucide-react";
import { createContext, type KeyboardEvent, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { Button } from "../ui";
import { Discarding, FieldPlace } from "../ui/refusedOnLeaving";
import { FIX_FIRST_TEXT, fieldsWithProblems, panelKeyAction, savesFromOutside, UNSAVED_TEXT } from "../setup/panelContract";

/**
 * What a panel whose settings are not the setup's tells the settings panel (M19.12b): the
 * report's options and the simulation's name are stored by their own routes, so Enter calls their
 * own save. Esc and moving to another node work for them as for any panel.
 */
export type OwnSettings = {
  unsaved: boolean;
  save: () => void;
  /** Told before Esc draws the panel again, so that what it held is not saved on the way out. */
  discard?: () => void;
};

/** The ribbon, and the list a folded group of it opens. */
const RIBBON = ".ribbon, .ribbon-flyout";

const OwnSettingsContext = createContext<(own: OwnSettings | null) => void>(() => {});

/** Lets a panel with settings of its own answer Enter and say whether it holds unsaved changes. */
export function useOwnSettings(own: OwnSettings | null): void {
  const claim = useContext(OwnSettingsContext);
  const unsaved = own?.unsaved ?? null;
  const latest = useRef(own);
  latest.current = own;
  useEffect(() => {
    if (unsaved === null) return;
    claim({ unsaved, save: () => latest.current?.save(), discard: () => latest.current?.discard?.() });
    return () => claim(null);
  }, [claim, unsaved]);
}

/**
 * The settings of the item selected in the simulation tree, a card beside the model view that is
 * as tall as what it holds (SPEC 13.1; M25.8, ADR-348 item 1). The Simple/Advanced switch that
 * stood at its head is in the title bar's user menu (item 8); in Simple mode the line that says
 * which advanced settings of the item are changed stays here (`note`). It keeps the panel's contract (13.1,
 * 13.7; M19.12b, ADR-204): what is changed stays a draft, shown with Save and Discard, until Enter
 * in a field saves it or Esc anywhere in the panel discards it; the caller stores it when another
 * node opens. Enter while a field shows a problem saves nothing and says so. An item opened from
 * the ribbon takes the keys with it, so that Enter does not press the command again and add a
 * second item (M22.21). While something is unsaved Enter saves it after a click in the model too,
 * which takes the keys from the panel (M22.32, ADR-416). In Advanced mode it
 * ends with the keyword strip (`strip`, M22.10): the lines of solver input the item wrote. Where
 * another tab has changed the setup (`changed`, M24.37), nothing can be saved: the strip says so
 * and has the one way on, to reload the setup, which Esc takes too.
 */
export function SettingsPanel({
  openItem,
  note,
  unsaved = false,
  onSave,
  onDiscard,
  changed,
  onReload,
  strip,
  children,
}: {
  /** The tree item whose settings are shown. */
  openItem?: string;
  /** Drawn above the item's settings: the line on advanced settings that are changed. */
  note?: ReactNode;
  /** Whether the setup's draft differs from the stored setup. */
  unsaved?: boolean;
  /** Stores the setup's draft. */
  onSave?: () => void;
  /** Puts the stored setup back and draws the panel again from it. */
  onDiscard?: () => void;
  /** The server's words when it refused to save because the setup was changed in another tab. */
  changed?: string;
  /** Opens the setup as it is stored now, without the draft. */
  onReload?: () => void;
  /** The panel's foot in Advanced mode: the solver input's lines of the selected item (M22.10). */
  strip?: ReactNode;
  children?: ReactNode;
}) {
  const panel = useRef<HTMLElement>(null);
  const [own, setOwn] = useState<OwnSettings | null>(null);
  const [refused, setRefused] = useState(false);
  const discarding = useRef(false);
  const pending = unsaved || own?.unsaved === true;
  useEffect(() => {
    if (!pending) setRefused(false);
  }, [pending]);
  // Read as the item opens: the list of a folded group, which its command closes, still has the keys then.
  const opened = useRef<{ item?: string; fromRibbon: boolean } | null>(null);
  if (opened.current === null || opened.current.item !== openItem) {
    opened.current = { item: openItem, fromRibbon: document.activeElement?.closest(RIBBON) != null };
  }
  useEffect(() => {
    if (openItem !== undefined && opened.current?.fromRibbon) panel.current?.focus({ preventScroll: true });
  }, [openItem]);

  // Where another tab changed the setup nothing typed here can be kept, which the strip says; what a
  // refused field would say of its value may be out of date. Its reload clears `changed` and takes the
  // fields away in one drawing, and a field that goes is asked before this runs.
  useEffect(() => {
    discarding.current = changed !== undefined;
  }, [changed]);

  function save() {
    const root = panel.current;
    const problems = root === null ? [] : fieldsWithProblems(root);
    if (problems.length > 0) {
      setRefused(true);
      (problems[0] as HTMLElement).focus();
      return;
    }
    setRefused(false);
    if (own !== null) own.save();
    onSave?.();
  }

  function discard() {
    setRefused(false);
    discarding.current = true;
    own?.discard?.();
    if (changed === undefined) onDiscard?.();
    else onReload?.();
    // The panel is drawn again from the stored setup; the keys stay in it.
    requestAnimationFrame(() => {
      if (changed === undefined) discarding.current = false;
      panel.current?.focus();
    });
  }

  // Enter where the keys are on the model, or on nothing: the strip says that it saves.
  const saveNow = useRef(save);
  saveNow.current = save;
  const waiting = pending && changed === undefined;
  useEffect(() => {
    if (!waiting) return;
    const onEnter = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || !savesFromOutside(event, event.target as Element | null)) return;
      event.preventDefault();
      saveNow.current();
    };
    document.addEventListener("keydown", onEnter);
    return () => document.removeEventListener("keydown", onEnter);
  }, [waiting]);

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented) return;
    const target = event.target as Element;
    const action = panelKeyAction(event, target, panel.current);
    if (action === null) return;
    // Esc with nothing to discard, away from a field, is the workbench's (it clears the selection).
    const typing = target.matches("input, select, textarea");
    const root = panel.current;
    if (action === "discard" && !pending && !refused && !typing && (root === null || fieldsWithProblems(root).length === 0)) return;
    event.preventDefault();
    event.stopPropagation();
    if (action === "save") save();
    else discard();
  }

  return (
    <aside ref={panel} className="pane pane-settings" aria-label="Settings" tabIndex={-1} onKeyDown={onKeyDown}>
      <OwnSettingsContext.Provider value={setOwn}>
        {note}
        <Discarding.Provider value={discarding}>
          <FieldPlace.Provider value={openItem ?? ""}>{children}</FieldPlace.Provider>
        </Discarding.Provider>
      </OwnSettingsContext.Provider>
      {strip}
      {changed !== undefined && (
        <section className="panel-draft" aria-label="Unsaved changes">
          <p className="field-problem" role="alert">
            {changed}
          </p>
          <div className="panel-draft-actions">
            <Button kind="main" icon={<RefreshCw size={14} aria-hidden="true" />} onClick={onReload}>
              Reload the setup
            </Button>
          </div>
        </section>
      )}
      {changed === undefined && (pending || refused) && (
        <section className="panel-draft" aria-label="Unsaved changes">
          <p className={refused ? "field-problem" : "field-hint"} role={refused ? "alert" : "status"}>
            {refused ? FIX_FIRST_TEXT : UNSAVED_TEXT}
          </p>
          <div className="panel-draft-actions">
            <Button kind="main" icon={<Check size={14} aria-hidden="true" />} onClick={save} aria-keyshortcuts="Enter">
              Save
            </Button>
            <Button icon={<Undo2 size={14} aria-hidden="true" />} onClick={discard} aria-keyshortcuts="Escape">
              Discard
            </Button>
          </div>
        </section>
      )}
    </aside>
  );
}
