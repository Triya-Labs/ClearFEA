// SPDX-License-Identifier: AGPL-3.0-or-later
// The new-project dialog (SPEC 13.8, M19.5a, ADR-188): title, description, default unit system
// and the starting point, Import a STEP file or Start from an example. Every project is private;
// there is no visibility switch (14.3). Start from an example (M19.6b, ADR-195) copies one of the
// server's examples with its setup, mesh and stored run (M19.7c); the copy keeps the example's own
// units and starts without a description, so those two fields rest while it is chosen. While the
// server holds no examples the choice is shown and cannot be taken.

import { type Example, unitsTable } from "@clearfea/spec";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";

export type StartingPoint = "step" | "example";

export type NewProject = {
  name: string;
  description: string;
  /** Left out when the user kept the profile's unit system and it was not read yet. */
  unitSystem?: string;
  start: StartingPoint;
  /** The example to copy, with Start from an example. */
  exampleId?: string;
};

/** What the dialog says under Start from an example while the server holds none. */
export const NO_EXAMPLES_YET = "This server holds no examples yet.";
/** What it says while the server's examples are read, or when they cannot be. */
export const EXAMPLES_UNREAD = "The server's examples could not be read yet.";
/** What it says under Start from an example when there are examples to copy. */
export const FROM_AN_EXAMPLE = "A copy of a ready-made model with its setup, mesh and results, private to you.";
const TITLE = "New project";

export function NewProjectDialog({
  where,
  defaultUnitSystem,
  examples = null,
  busy,
  problem,
  onCreate,
  onCancel,
}: {
  /** Where the project goes, as the home names the folder. */
  where: string;
  /** The unit system of the user's profile; null until it is read. */
  defaultUnitSystem: string | null;
  /** The server's examples that can be copied; null while they are read or when they cannot be. */
  examples?: readonly Example[] | null;
  busy: boolean;
  problem?: string;
  onCreate: (project: NewProject) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(TITLE);
  // Whether the user typed a title: until then, choosing an example names the project after it.
  const [named, setNamed] = useState(false);
  const [description, setDescription] = useState("");
  const [unit, setUnit] = useState(defaultUnitSystem ?? unitsTable.defaultSystem);
  const [unitChosen, setUnitChosen] = useState(false);
  const [startingPoint, setStartingPoint] = useState<StartingPoint>("step");
  const [exampleId, setExampleId] = useState<string | null>(null);
  const canCopy = examples !== null && examples.length > 0;
  const fromExample = startingPoint === "example" && canCopy;
  const example = fromExample ? (examples.find((e) => e.id === exampleId) ?? examples[0]) : undefined;
  const titleId = useId();
  const nameField = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);

  // The profile is read once the user is signed in: until the user picks a unit system, the
  // dialog follows it.
  useEffect(() => {
    if (!unitChosen && defaultUnitSystem !== null) setUnit(defaultUnitSystem);
  }, [defaultUnitSystem, unitChosen]);

  useEffect(() => {
    nameField.current?.select();
  }, []);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (example !== undefined) return onCreate({ name, description: "", start: "example", exampleId: example.id });
    const unitSystem = unitChosen || defaultUnitSystem !== null ? unit : undefined;
    onCreate({ name, description, start: "step", ...(unitSystem === undefined ? {} : { unitSystem }) });
  }

  /** Chooses the example to copy; an untyped title follows it. */
  function choose(next: Example | undefined) {
    if (next === undefined) return;
    setExampleId(next.id);
    if (!named) setName(next.title);
  }

  return (
    <div className="home-dialog-backdrop">
      <div
        className="pane home-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={box}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onCancel();
            return;
          }
          // The dialog is modal: Tab and Shift+Tab go round its own controls.
          if (event.key !== "Tab" || box.current === null) return;
          const controls = [...box.current.querySelectorAll<HTMLElement>("input, textarea, select, button")].filter(
            (control) => !(control as HTMLInputElement).disabled,
          );
          const first = controls[0];
          const last = controls[controls.length - 1];
          if (first === undefined || last === undefined) return;
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }}
      >
        <h2 id={titleId} className="home-dialog-title">
          New project
        </h2>
        <form className="home-dialog-form" onSubmit={submit}>
          <label className="field">
            <span>Title</span>
            <input
              ref={nameField}
              value={name}
              maxLength={120}
              // biome-ignore lint/a11y/noAutofocus: the dialog opens because the user asked for a new project
              autoFocus
              onChange={(event) => {
                setName(event.target.value);
                setNamed(true);
              }}
            />
          </label>
          <label className="field">
            <span>Description</span>
            <textarea
              value={fromExample ? "" : description}
              disabled={fromExample}
              maxLength={1000}
              rows={3}
              placeholder={fromExample ? "A copy of an example starts without one" : "What the model is for, optional"}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          <label className="field">
            <span>Default unit system</span>
            <select
              value={unit}
              disabled={fromExample}
              onChange={(event) => {
                setUnit(event.target.value);
                setUnitChosen(true);
              }}
            >
              {Object.entries(unitsTable.systems).map(([id, system]) => (
                <option key={id} value={id}>
                  {system.name}
                </option>
              ))}
            </select>
          </label>
          {fromExample && <small className="field-hint home-dialog-hint">A copy of an example keeps the example's own units.</small>}
          <fieldset className="home-dialog-start">
            <legend>Starting point</legend>
            <label className="home-dialog-choice">
              <input
                type="radio"
                name="starting-point"
                value="step"
                checked={startingPoint === "step"}
                onChange={() => setStartingPoint("step")}
              />
              <span>
                <strong>Import a STEP file</strong>
                <small>The project opens on its geometry, ready for the file.</small>
              </span>
            </label>
            <label className="home-dialog-choice" aria-disabled={canCopy ? undefined : "true"}>
              <input
                type="radio"
                name="starting-point"
                value="example"
                checked={fromExample}
                disabled={!canCopy}
                onChange={() => {
                  setStartingPoint("example");
                  choose(example ?? examples?.[0]);
                }}
              />
              <span>
                <strong>Start from an example</strong>
                <small>{examples === null ? EXAMPLES_UNREAD : canCopy ? FROM_AN_EXAMPLE : NO_EXAMPLES_YET}</small>
              </span>
            </label>
            {example !== undefined && (
              <div className="home-dialog-example">
                <label className="field">
                  <span>Example</span>
                  <select value={example.id} onChange={(event) => choose(examples?.find((e) => e.id === event.target.value))}>
                    {examples?.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.title}
                      </option>
                    ))}
                  </select>
                </label>
                <small className="field-hint">{example.summary}</small>
              </div>
            )}
          </fieldset>
          <p className="home-dialog-where">In {where}. Every project is private to you.</p>
          {problem && (
            <p className="form-problem" role="alert">
              {problem}
            </p>
          )}
          <div className="home-dialog-actions">
            <button type="button" className="secondary" onClick={onCancel}>
              Cancel
            </button>
            <button type="submit" disabled={busy || name.trim() === ""}>
              Create and open
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
