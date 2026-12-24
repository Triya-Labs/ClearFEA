// SPDX-License-Identifier: AGPL-3.0-or-later
// The settings of the tree's Simulations row and of one simulation (M15.1, ADR-115): the
// project's simulations with a form to start another on any ready geometry of the project, and a
// simulation's name, which can be changed, with its geometry and analysis type.

import { analysisKinds, type GeometryView, type SimulationView } from "@clearfea/spec";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { useOwnSettings } from "../layout/SettingsPanel";
import { Button, FloatingCard, Group, Notice, PaneFoot, PropertyRow, RowText, SelectField } from "../ui";
import "../setup/model.css";
import type { ApiResult } from "../api/request";
import { createSimulation, renameSimulation } from "../api/simulations";
import { AcceptFindingDialog } from "../geometry/AcceptFinding";
import { type AskedFinding, ASKS_FIRST, type Target } from "../geometry/check";
import { EmptyState } from "../ui/EmptyState";
import { FlaskConical } from "lucide-react";
import { HeldFields } from "../session/HeldFields";
import { localTime } from "../units/time";

/** The name a new simulation is offered: the next "Simulation n" not taken. */
export function nextSimulationName(simulations: readonly SimulationView[]): string {
  const taken = new Set(simulations.map((s) => s.name));
  let n = simulations.length + 1;
  while (taken.has(`Simulation ${n}`)) n += 1;
  return `Simulation ${n}`;
}

function useProblem(onSignedOut: (problem: string) => void) {
  const [problem, setProblem] = useState<string>();
  const check = <T,>(result: ApiResult<T>): T | null => {
    if (result.kind === "ok") {
      setProblem(undefined);
      return result.value;
    }
    if (result.kind === "signedOut") onSignedOut(result.problem);
    setProblem(result.problem);
    return null;
  };
  return { problem, check };
}

/** Where a new simulation on a geometry is set up, and why it cannot be (null when it can). */
export interface NewOn {
  block: string | null;
  /** What its geometry check found that the person accepts first, a body that intersects itself (M22.38). */
  ask?: readonly AskedFinding[] | null;
  /** Whether the viewer draws the model that check is of, so that a finding can be shown on it. */
  shown?: boolean;
  /** The preparation it is set up on, when not the geometry's first. */
  preparationId?: string;
}

export function SimulationsPanel({
  simulations,
  geometries,
  shownGeometryId,
  newOn = async () => ({ block: null }),
  onShowFinding,
  onOpen,
  onCreated,
  onSignedOut,
}: {
  simulations: readonly SimulationView[];
  geometries: readonly GeometryView[];
  /** The geometry the new simulation is offered on first. */
  shownGeometryId: string | null;
  /**
   * Where a new simulation on a geometry is set up: the preparation, when not the first (its
   * current one, M20.22), and why it cannot be, an error of that preparation's geometry check
   * (SPEC 3.2, M20.10a); `block` is null when it can.
   */
  newOn?: (geometryId: string) => Promise<NewOn>;
  /** Shows what the check of the model drawn found, from the question before a simulation (M22.38). */
  onShowFinding?: (target: Target) => void;
  onOpen: (id: string) => void;
  onCreated: (simulation: SimulationView) => void;
  onSignedOut: (problem: string) => void;
}) {
  const ready = geometries.filter((g) => g.status === "ready");
  const [name, setName] = useState(() => nextSimulationName(simulations));
  // The geometry shown is offered first, until the user picks another.
  const [chosen, setGeometryId] = useState<string | null>(null);
  const geometryId = ready.find((g) => g.id === chosen)?.id ?? ready.find((g) => g.id === shownGeometryId)?.id ?? ready[0]?.id ?? "";
  const [busy, setBusy] = useState(false);
  const formId = useId();
  const { problem, check } = useProblem(onSignedOut);
  const geometryName = (id: string) => geometries.find((g) => g.id === id)?.name ?? "a geometry no longer listed";
  // The geometry chosen is asked whether its check stops a simulation; until the answer, it does not.
  const [block, setBlock] = useState<({ id: string } & NewOn) | null>(null);
  const newOnRef = useRef(newOn);
  newOnRef.current = newOn;
  useEffect(() => {
    if (geometryId === "") return;
    let current = true;
    void newOnRef.current(geometryId).then((on) => {
      if (current) setBlock({ id: geometryId, ...on });
    });
    return () => {
      current = false;
    };
  }, [geometryId]);
  const answered = block !== null && block.id === geometryId ? block : null;
  const blocked = answered?.block ?? null;
  // The findings the person is asked to accept, while the dialog is open.
  const [asking, setAsking] = useState<NewOn | null>(null);

  async function create(accepted = false) {
    if (geometryId === "" || name.trim() === "" || blocked !== null) return;
    setBusy(true);
    // Not before the answer, which names the preparation it is set up on.
    const on = answered ?? (await newOnRef.current(geometryId));
    if (on.block !== null) {
      setBusy(false);
      setBlock({ id: geometryId, ...on });
      return;
    }
    if (!accepted && on.ask !== undefined && on.ask !== null) {
      setBusy(false);
      setAsking(on);
      return;
    }
    const created = check(await createSimulation(geometryId, name.trim(), on.preparationId));
    setBusy(false);
    if (created !== null) onCreated(created);
  }

  const canCreate = !(busy || name.trim() === "" || geometryId === "" || blocked !== null);
  return (
    <FloatingCard
      title="Simulations"
      icon={<FlaskConical size={16} />}
      className="model-panel"
      foot={
        ready.length === 0 ? undefined : (
          <PaneFoot>
            <HeldFields>
              <Button kind="main" type="submit" form={formId} disabled={!canCreate}>
                Create simulation
              </Button>
            </HeldFields>
          </PaneFoot>
        )
      }
    >
      {simulations.length === 0 && (
        <EmptyState icon={FlaskConical} title="No simulation yet." compact>
          Name one below and pick its geometry to start the setup.
        </EmptyState>
      )}
      {simulations.length > 0 && (
        <Group title="Simulations" count={simulations.length}>
          <ul className="model-list">
            {simulations.map((s) => (
              <li key={s.id}>
                <Button kind="quiet" onClick={() => onOpen(s.id)}>
                  {s.name}
                </Button>{" "}
                <span className="ui-row-muted">
                  {analysisKinds[s.spec.analysis]} on {geometryName(s.geometryId)}
                </span>
              </li>
            ))}
          </ul>
        </Group>
      )}
      <Group title="New simulation">
        {ready.length === 0 ? (
          <p className="model-summary">Upload a STEP file and confirm its length unit first.</p>
        ) : (
          <form
            id={formId}
            className="model-stack"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              void create();
            }}
          >
            <HeldFields>
              <PropertyRow name="Name" htmlFor={`${formId}-name`}>
                <input
                  id={`${formId}-name`}
                  className="ui-input"
                  type="text"
                  value={name}
                  maxLength={100}
                  onChange={(e) => setName(e.target.value)}
                />
              </PropertyRow>
              <SelectField
                label="Geometry"
                value={geometryId}
                options={ready.map((g) => ({ value: g.id, label: g.name }))}
                hint="The geometry's length unit is locked once a simulation uses it."
                onChange={setGeometryId}
              />
              {blocked !== null && <Notice kind="error">{blocked}</Notice>}
              {blocked === null && answered?.ask !== undefined && answered.ask !== null && <Notice kind="warn">{ASKS_FIRST}</Notice>}
            </HeldFields>
          </form>
        )}
      </Group>
      {problem && <Notice kind="error">{problem}</Notice>}
      {asking !== null && asking.ask !== undefined && asking.ask !== null && (
        <AcceptFindingDialog
          findings={asking.ask}
          onShow={asking.shown === true ? onShowFinding : undefined}
          onCancel={() => setAsking(null)}
          onAccept={() => {
            setAsking(null);
            void create(true);
          }}
        />
      )}
    </FloatingCard>
  );
}

export function SimulationPanel({
  simulation,
  geometry,
  analysis,
  onRenamed,
  onSignedOut,
}: {
  simulation: SimulationView;
  geometry: GeometryView | null;
  /** The analysis type as the open setup has it now. */
  analysis: SimulationView["spec"]["analysis"];
  onRenamed: (simulation: SimulationView) => void;
  onSignedOut: (problem: string) => void;
}) {
  const [name, setName] = useState(simulation.name);
  const [busy, setBusy] = useState(false);
  const formId = useId();
  const { problem, check } = useProblem(onSignedOut);
  // A name stored elsewhere (this panel's rename, or a reload) replaces the field's text in the
  // render that shows it. An effect would do it a render late, and a key typed in between would be
  // lost to it: the effect's older name would land after the typed one.
  const [storedName, setStoredName] = useState(simulation.name);
  if (storedName !== simulation.name) {
    setStoredName(simulation.name);
    setName(simulation.name);
  }
  // The panel's contract (M19.12b): Enter renames (the form's own), Esc puts the name back, and
  // moving to another node renames with the name typed.
  const unsaved = name.trim() !== "" && name.trim() !== simulation.name;
  const discarded = useRef(false);
  const latest = useRef({ unsaved, rename: () => {} });
  latest.current = { unsaved, rename: () => void rename() };
  useOwnSettings({ unsaved, save: () => latest.current.rename(), discard: () => (discarded.current = true) });
  useEffect(
    () => () => {
      if (latest.current.unsaved && !discarded.current) latest.current.rename();
    },
    [],
  );

  async function rename(event?: FormEvent) {
    event?.preventDefault();
    setBusy(true);
    const renamed = check(await renameSimulation(simulation.id, name.trim()));
    setBusy(false);
    if (renamed !== null) onRenamed(renamed);
  }

  return (
    <FloatingCard
      title={simulation.name}
      label="Simulation"
      tag="Simulation"
      icon={<FlaskConical size={16} />}
      className="model-panel"
      foot={
        <PaneFoot>
          <Button kind="main" type="submit" form={formId} disabled={busy || name.trim() === "" || name.trim() === simulation.name}>
            Rename
          </Button>
        </PaneFoot>
      }
    >
      <Group title="Definition">
        <form id={formId} className="model-stack" onSubmit={rename}>
          <PropertyRow name="Name" htmlFor={`${formId}-name`} help="analysis">
            <input
              id={`${formId}-name`}
              className="ui-input"
              type="text"
              value={name}
              maxLength={100}
              data-rename=""
              onChange={(e) => setName(e.target.value)}
            />
          </PropertyRow>
        </form>
        <PropertyRow name="Geometry">
          <RowText>{geometry?.name ?? "…"}</RowText>
        </PropertyRow>
        <PropertyRow name="Analysis type">
          <RowText>{analysisKinds[analysis]}</RowText>
        </PropertyRow>
        <PropertyRow name="Created">
          <RowText figures>{localTime(simulation.createdAt)}</RowText>
        </PropertyRow>
      </Group>
      {problem && <Notice kind="error">{problem}</Notice>}
    </FloatingCard>
  );
}
