// SPDX-License-Identifier: AGPL-3.0-or-later
// Load cases and combinations (SPEC 9.1, 13.3 Loads / Cases; M21.4, ADR-317). A linear static
// setup may group its loads into load cases, each solved as a static step of its own on the same
// supports and mesh in one run, and combine the load cases' results with factors, which the worker
// works out after the solve by superposition. Without load cases every load is solved together, as
// before. The panel is one node of the tree under Loads; the checks before a run (packages/spec's
// loadCases.ts, in the deck generator's words) mark each load case and combination.

import { combinationWords, type LoadCase, type LoadCombination, MAX_COMBINATIONS, MAX_LOAD_CASES, type SimulationSpec } from "@clearfea/spec";
import { levelShown, useMode } from "../commands/modes";
import { Plus, Trash2 } from "lucide-react";
import { Button, FloatingCard, Group, Notice, NumberField, PaneFoot, PropertyRow, RowText, TextField, Tick } from "../ui";
import { AddToLoadCase } from "./AddToLoadCase";
import { Notes } from "./ItemPanels";
import "./model.css";
import { addCombination, addLoadCase, type ItemStatus, LOAD_CASES_NAME, looseLoads, removeItem, withoutLoadCases } from "./spec";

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
  const loose = looseLoads(spec);
  return (
    <FloatingCard
      title={LOAD_CASES_NAME}
      className="model-panel"
      help="loadCases"
      hint={`Each load case is solved as a static step of its own, on the same supports and mesh, in one run. A combination adds the load cases' results with factors after the solve, value by value, which holds for a linear static analysis. Without load cases, every load is solved together. A run of ${
        cases.length < 2 ? "several load cases" : `${cases.length} load cases`
      } takes about as many times as long as one of them.`}
      foot={
        editable && cases.length + combinations.length > 0 ? (
          <PaneFoot>
            <Button
              danger
              icon={<Trash2 size={14} aria-hidden="true" />}
              title="Delete every load case and combination to solve every load together again."
              onClick={() => onChange(withoutLoadCases(spec))}
            >
              Delete every load case and combination
            </Button>
          </PaneFoot>
        ) : undefined
      }
    >
      <Notes status={nodeStatus} />
      {!solves && (
        <Notice kind="info" role="note">
          Load cases are solved in a linear static analysis only. This analysis solves every load together, and its run leaves the
          load cases and combinations below out.
        </Notice>
      )}
      <Group
        title="Load cases"
        count={cases.length}
        help="loadCases"
        action={
          editable ? (
            <Button
              kind="quiet"
              icon={<Plus size={14} aria-hidden="true" />}
              onClick={() => onChange(addLoadCase(spec).spec)}
              disabled={cases.length >= MAX_LOAD_CASES}
            >
              Add load case
            </Button>
          ) : undefined
        }
      >
        {cases.length === 0 && <p className="model-summary">No load case yet. The first takes every load; move loads to the next ones.</p>}
        {cases.map((c) => (
          <fieldset key={c.id} className="model-set" aria-label={`Load case ${c.name}`}>
            <legend>{c.name}</legend>
            <Notes status={statuses.get(c.id)} />
            {editable && <TextField key={`${c.id}-name`} label="Name" value={c.name} onChange={(name) => setCase(c.id, { name })} />}
            <PropertyRow
              name="Loads"
              hint={spec.loads.length === 0 ? "The setup has no load yet. Add loads on the Loads tab." : undefined}
              under={
                spec.loads.length === 0 ? undefined : (
                  <div className="ui-row-under ui-row-under-column">
                    {spec.loads.map((load) => (
                      <Tick
                        key={load.id}
                        checked={c.loads.includes(load.id)}
                        disabled={!editable}
                        onChange={(event) =>
                          setCase(c.id, {
                            // In the order of the setup's loads, as the deck writes them.
                            loads: spec.loads.map((l) => l.id).filter((id) => (id === load.id ? event.target.checked : c.loads.includes(id))),
                          })
                        }
                      >
                        {load.name}
                        {load.suppressed === true && <span className="ui-row-muted"> (suppressed: left out of the solve)</span>}
                      </Tick>
                    ))}
                  </div>
                )
              }
            >
              <RowText figures muted={c.loads.length === 0}>
                {spec.loads.length === 0 ? "None yet" : `${c.loads.length} of ${spec.loads.length}`}
              </RowText>
            </PropertyRow>
            {editable && (
              <div className="model-actions">
                <Button kind="quiet" danger onClick={() => onChange(removeItem(spec, c.id))}>
                  Delete load case
                </Button>
              </div>
            )}
          </fieldset>
        ))}
        {loose.length > 0 && (
          <Notice kind="warn" role="note" actionBelow action={editable && solves && <AddToLoadCase spec={spec} onChange={onChange} />}>
            In no load case, so not solved:{" "}
            {loose.map((load, k) => (
              <span key={load.id}>
                {k > 0 && ", "}
                <Button kind="quiet" onClick={() => onOpen(load.id)}>
                  {load.name}
                </Button>
              </span>
            ))}
            . Tick each in a load case, or suppress it.
          </Notice>
        )}
      </Group>
      <Group
        title="Combinations"
        count={combinations.length}
        help="loadCases"
        action={
          editable ? (
            <Button
              kind="quiet"
              icon={<Plus size={14} aria-hidden="true" />}
              onClick={() => onChange(addCombination(spec).spec)}
              disabled={cases.length === 0 || combinations.length >= MAX_COMBINATIONS}
            >
              Add combination
            </Button>
          ) : undefined
        }
      >
        {combinations.length === 0 && (
          <p className="model-summary">
            {cases.length === 0
              ? "Add load cases first; a combination adds their results with factors."
              : "No combination yet. A new one adds every load case with the factor 1; enter the factors, and leave a field empty to leave that load case out."}
          </p>
        )}
        {combinations.map((combination) => (
          <fieldset key={combination.id} className="model-set" aria-label={`Combination ${combination.name}`}>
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
            <p className="model-summary ui-figures">
              {combination.terms.length === 0 ? "No load case in it yet." : `${combination.name} = ${combinationWords(combination, cases)}`}
            </p>
            {editable && (
              <div className="model-actions">
                <Button kind="quiet" danger onClick={() => onChange(removeItem(spec, combination.id))}>
                  Delete combination
                </Button>
              </div>
            )}
          </fieldset>
        ))}
      </Group>
      {!editable && <Notice kind="info">Load cases and combinations are an Advanced setting: switch to Advanced mode to change them.</Notice>}
    </FloatingCard>
  );
}
