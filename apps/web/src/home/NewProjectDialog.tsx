// SPDX-License-Identifier: AGPL-3.0-or-later
// The new-project dialog (SPEC 13.8, M19.5a, ADR-188): title, description, default unit system
// and the starting point, Import a STEP file or Start from an example. Every project is private;
// there is no visibility switch (14.3). Starting from an example waits until the server holds
// examples (M19.6b); until then the choice is shown and cannot be taken.

import { unitsTable } from "@clearfea/spec";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";

export type StartingPoint = "step" | "example";

export type NewProject = {
  name: string;
  description: string;
  /** Left out when the user kept the profile's unit system and it was not read yet. */
  unitSystem?: string;
  start: StartingPoint;
};

/** What the dialog says under Start from an example while the server holds none (M19.6b fills it). */
export const NO_EXAMPLES_YET = "This server holds no examples yet.";

export function NewProjectDialog({
  where,
  defaultUnitSystem,
  busy,
  problem,
  onCreate,
  onCancel,
}: {
  /** Where the project goes, as the home names the folder. */
  where: string;
  /** The unit system of the user's profile; null until it is read. */
  defaultUnitSystem: string | null;
  busy: boolean;
  problem?: string;
  onCreate: (project: NewProject) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("New project");
  const [description, setDescription] = useState("");
  const [unit, setUnit] = useState(defaultUnitSystem ?? unitsTable.defaultSystem);
  const [unitChosen, setUnitChosen] = useState(false);
  const [startingPoint, setStartingPoint] = useState<StartingPoint>("step");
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
    const unitSystem = unitChosen || defaultUnitSystem !== null ? unit : undefined;
    onCreate({ name, description, start: startingPoint, ...(unitSystem === undefined ? {} : { unitSystem }) });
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
            {/* biome-ignore lint/a11y/noAutofocus: the dialog opens because the user asked for a new project */}
            <input ref={nameField} value={name} maxLength={120} autoFocus onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="field">
            <span>Description</span>
            <textarea
              value={description}
              maxLength={1000}
              rows={3}
              placeholder="What the model is for, optional"
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          <label className="field">
            <span>Default unit system</span>
            <select
              value={unit}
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
            <label className="home-dialog-choice" aria-disabled="true">
              <input type="radio" name="starting-point" value="example" checked={startingPoint === "example"} disabled onChange={() => setStartingPoint("example")} />
              <span>
                <strong>Start from an example</strong>
                <small>{NO_EXAMPLES_YET}</small>
              </span>
            </label>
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
