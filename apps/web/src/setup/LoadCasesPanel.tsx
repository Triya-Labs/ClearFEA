// SPDX-License-Identifier: AGPL-3.0-or-later
// Load cases and combinations (SPEC 9.1, 13.3 Loads / Cases; M21.4, ADR-317). A linear static
// setup may group its loads into load cases, each solved as a static step of its own on the same
// supports and mesh in one run, and combine the load cases' results with factors, which the worker
// works out after the solve by superposition. Without load cases every load is solved together, as
// before. The panel is one node of the tree under Loads; the checks before a run (packages/spec's
// loadCases.ts, in the deck generator's words) mark each load case and combination.

import { combinationWords, type LoadCase, type LoadCombination, MAX_COMBINATIONS, MAX_LOAD_CASES, type SimulationSpec } from "@clearfea/spec";
import { levelShown, useMode } from "../commands/modes";
import { NumberField, TextField } from "./fields";
import { WithHelp } from "./help";
import { Notes } from "./ItemPanels";
import { addCombination, addLoadCase, type ItemStatus, LOAD_CASES_NAME, removeItem, withoutLoadCases } from "./spec";

/** A factor's bounds, as the schema has them (LoadCombinationTerm.factor). */
const FACTOR_LIMIT = 1000;

export function LoadCasesPanel({
  spec,
  statuses,
  onChange,
  onOpen,
}: {
  spec: SimulationSpec;
  /** The marks of the setup's items: the node's, each load case's and each combination's. */
  statuses: ReadonlyMap<string, ItemStatus>;
  onChange: (spec: SimulationSpec) => void;
  /** Opens a load's panel, from its name. */
  onOpen: (item: string) => void;
}) {
  const editable = levelShown(useMode(), 2);
  const cases = spec.loadCases ?? [];
  const combinations = spec.combinations ?? [];
  const solves = spec.analysis === "linear_static";
  // The node's own notes: what is about the load cases as a whole, not one of them.
  const own = statuses.get("loadCases");
  const ofItems = new Set([...cases, ...combinations].flatMap((c) => statuses.get(c.id)?.notes ?? []));
  const nodeStatus = own === undefined ? undefined : { ...own, notes: own.notes.filter((note) => !ofItems.has(note)) };
  const setCase = (id: string, change: Partial<LoadCase>) =>
    onChange({ ...spec, loadCases: cases.map((c) => (c.id === id ? { ...c, ...change } : c)) });
  const setCombination = (id: string, change: Partial<LoadCombination>) =>
    onChange({ ...spec, combinations: combinations.map((c) => (c.id === id ? { ...c, ...change } : c)) });
  // A factor typed sets the load case's term; an empty field takes the load case out of the combination.
  // The terms stay in the load cases' order.
  const setFactor = (combination: LoadCombination, loadCase: string, factor: number | null) => {
    const terms = cases.flatMap((c) => {
      if (c.id === loadCase) return factor === null ? [] : [{ loadCase, factor }];
      const term = combination.terms.find((t) => t.loadCase === c.id);
      return term === undefined ? [] : [term];
    });
    setCombination(combination.id, { terms });
  };
  // The loads no load case holds: a run refuses them (each is named on its own row too).
  const named = new Set(cases.flatMap((c) => c.loads));
  const loose = cases.length === 0 ? [] : spec.loads.filter((l) => l.suppressed !== true && !named.has(l.id));
  return (
    <section className="setup-panel" aria-label={LOAD_CASES_NAME}>
      <h2 className="pane-title">{LOAD_CASES_NAME}</h2>
      <Notes status={nodeStatus} />
      {!solves && (
        <p className="field-hint" role="note">
          Load cases are solved in a linear static analysis only. This analysis solves every load together, and its run leaves the
          load cases and combinations below out.
        </p>
      )}
      <p className="field-hint">
        Each load case is solved as a static step of its own, on the same supports and mesh, in one run. A combination adds the
        load cases' results with factors after the solve, value by value, which holds for a linear static analysis. Without load
        cases, every load is solved together. A run of {cases.length < 2 ? "several load cases" : `${cases.length} load cases`} takes
        about as many times as long as one of them.
      </p>
      <WithHelp topic="loadCases" label="Load cases">
        <h3 className="pane-subtitle">Load cases</h3>
      </WithHelp>
      {cases.length === 0 && <p className="field-hint">No load case yet. The first takes every load; move loads to the next ones.</p>}
      {cases.map((c) => (
        <fieldset key={c.id} className="setup-components" aria-label={`Load case ${c.name}`}>
          <legend>{c.name}</legend>
          <Notes status={statuses.get(c.id)} />
          {editable && <TextField key={`${c.id}-name`} label="Name" value={c.name} onChange={(name) => setCase(c.id, { name })} />}
          {spec.loads.length === 0 && <p className="field-hint">The setup has no load yet. Add loads on the Loads tab.</p>}
          {spec.loads.map((load) => (
            <label key={load.id} className="checkbox">
              <input
                type="checkbox"
                checked={c.loads.includes(load.id)}
                disabled={!editable}
                onChange={(event) =>
                  setCase(c.id, {
                    // In the order of the setup's loads, as the deck writes them.
                    loads: spec.loads.map((l) => l.id).filter((id) => (id === load.id ? event.target.checked : c.loads.includes(id))),
                  })
                }
              />
              {load.name}
              {load.suppressed === true && <span className="field-hint"> (suppressed: left out of the solve)</span>}
            </label>
          ))}
          {editable && (
            <button type="button" onClick={() => onChange(removeItem(spec, c.id))}>
              Delete load case
            </button>
          )}
        </fieldset>
      ))}
      {loose.length > 0 && (
        <p className="field-hint" role="note">
          In no load case, so not solved:{" "}
          {loose.map((load, k) => (
            <span key={load.id}>
              {k > 0 && ", "}
              <button type="button" className="link-button" onClick={() => onOpen(load.id)}>
                {load.name}
              </button>
            </span>
          ))}
          . Tick each in a load case, or suppress it.
        </p>
      )}
      {editable && (
        <button type="button" onClick={() => onChange(addLoadCase(spec).spec)} disabled={cases.length >= MAX_LOAD_CASES}>
          Add load case
        </button>
      )}
      <h3 className="pane-subtitle">Combinations</h3>
      {combinations.length === 0 && (
        <p className="field-hint">
          {cases.length === 0
            ? "Add load cases first; a combination adds their results with factors."
            : "No combination yet. A new one adds every load case with the factor 1; enter the factors, and leave a field empty to leave that load case out."}
        </p>
      )}
      {combinations.map((combination) => (
        <fieldset key={combination.id} className="setup-components" aria-label={`Combination ${combination.name}`}>
          <legend>{combination.name}</legend>
          <Notes status={statuses.get(combination.id)} />
          {editable && (
            <TextField
              key={`${combination.id}-name`}
              label="Name"
              value={combination.name}
              onChange={(name) => setCombination(combination.id, { name })}
            />
          )}
          {cases.map((c) =>
            editable ? (
              <NumberField
                key={`${combination.id}-${c.id}`}
                label={`Factor on ${c.name}`}
                value={combination.terms.find((t) => t.loadCase === c.id)?.factor ?? null}
                within={{ min: -FACTOR_LIMIT, max: FACTOR_LIMIT }}
                onChange={(factor) => setFactor(combination, c.id, factor)}
              />
            ) : null,
          )}
          <p className="field-hint">
            {combination.terms.length === 0 ? "No load case in it yet." : `${combination.name} = ${combinationWords(combination, cases)}`}
          </p>
          {editable && (
            <button type="button" onClick={() => onChange(removeItem(spec, combination.id))}>
              Delete combination
            </button>
          )}
        </fieldset>
      ))}
      {editable && (
        <button
          type="button"
          onClick={() => onChange(addCombination(spec).spec)}
          disabled={cases.length === 0 || combinations.length >= MAX_COMBINATIONS}
        >
          Add combination
        </button>
      )}
      {editable && cases.length + combinations.length > 0 && (
        <p className="field-hint">
          <button type="button" className="link-button" onClick={() => onChange(withoutLoadCases(spec))}>
            Delete every load case and combination
          </button>{" "}
          to solve every load together again.
        </p>
      )}
      {!editable && (
        <p className="field-hint">Load cases and combinations are an Advanced setting: switch to Advanced mode to change them.</p>
      )}
    </section>
  );
}
