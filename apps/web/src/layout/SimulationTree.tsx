// SPDX-License-Identifier: AGPL-3.0-or-later
// The workbench tree (M1.5; restructured in M15.1 after the SimScale flow, ADR-115): the project's
// geometries, then its simulations; the open simulation unfolds into its geometry with its bodies
// (M4.1), the analysis type (M5.1), the coordinate systems (M16.1; not for a steady-state thermal
// analysis, which has no directions, unless it still lists some), the bonds between bodies (M4.2), materials, the boundary
// conditions (supports and loads) with their items, the named meshes (M1.6, many since M15.2) with
// their local sizes (M2.8), the simulation control and the runs (M1.8, many since M15.3) and the
// report (M7.1).
// A steady-state thermal analysis has no supports, so their group is left out unless the setup still lists some to delete.
// Each row of the open simulation carries a complete / incomplete / error mark; selecting a row opens its settings.
// Since the UI redesign (ADR-094) each row has an icon for its kind of item.
// In Simple mode a row whose L2 or L3 settings are not their defaults carries the "advanced
// settings changed" badge, so that nothing is hidden from a reviewer (SPEC 0.6, M19.2d).

import {
  chosenMeshId,
  type GeometryStatus,
  type GeometryView,
  isModal,
  type RunView,
  isThermal,
  namedMeshes,
  type SimulationSpec,
  type SimulationView,
} from "@clearfea/spec";
import {
  Activity,
  Anchor,
  Axis3d,
  Box,
  Boxes,
  FileBox,
  FileText,
  FlaskConical,
  Grid3x3,
  Layers,
  Link2,
  type LucideIcon,
  Palette,
  Play,
  Scan,
  Settings2,
  Shapes,
  SlidersHorizontal,
  Target,
  Zap,
} from "lucide-react";
import type { ReactNode } from "react";
import { ADVANCED_CHANGED } from "../commands/modes";
import { runName } from "../setup/RunsPanel";
import { bodyItem, type Group, type ItemStatus, type Mark, runStatus, worst } from "../setup/spec";
import type { Setup } from "../setup/useSimulation";
import { LOAD_ICONS, SUPPORT_ICONS } from "./Ribbon";
import { Loading } from "../ui/Loading";

/** How a mark is read out, after the name of what carries it. */
export const markLabels: Record<Mark, string> = {
  complete: "complete",
  incomplete: "incomplete",
  error: "has a problem",
};

/** The mark of a geometry by how far its import has come. */
export const geometryMarks: Record<GeometryStatus, Mark> = {
  importing: "incomplete",
  needs_unit: "incomplete",
  unconfirmed: "incomplete",
  ready: "complete",
  failed: "error",
};

function Row({
  id,
  label,
  status,
  current,
  onSelect,
  depth = 0,
  icon: Icon,
  badge,
  advanced,
}: {
  id: string;
  label: string;
  /** A word shown after the label, such as which mesh runs use. */
  badge?: string;
  /** The row's mark; null for a row without one, such as a simulation that is not open. */
  status: ItemStatus | undefined | null;
  current: boolean;
  onSelect: (id: string) => void;
  depth?: number;
  icon: LucideIcon;
  /** In Simple mode, what differs from the defaults among the row's L2 and L3 settings. */
  advanced?: readonly string[];
}) {
  const mark = status === null ? null : (status?.mark ?? "incomplete");
  const changed = advanced !== undefined && advanced.length > 0;
  return (
    <button
      type="button"
      className={`tree-row tree-depth-${depth}`}
      aria-current={current ? "true" : undefined}
      aria-label={[
        badge === undefined ? label : `${label} (${badge})`,
        ...(mark === null ? [] : [markLabels[mark]]),
        ...(changed ? [ADVANCED_CHANGED] : []),
      ].join(", ")}
      title={changed ? [...(status?.notes ?? []), `Advanced settings changed: ${advanced.join(" ")}`].join(" ") : status?.notes.join(" ")}
      onClick={() => onSelect(id)}
    >
      <Icon className="tree-icon" size={15} strokeWidth={1.8} aria-hidden="true" />
      <span className="tree-label">{label}</span>
      {badge !== undefined && <span className="tree-badge">{badge}</span>}
      {changed && <SlidersHorizontal className="tree-advanced" size={12} strokeWidth={2} aria-hidden="true" />}
      {mark !== null && <span className={`mark mark-${mark}`} aria-hidden="true" />}
    </button>
  );
}

const groupRows: { group: Exclude<Group, "materials">; label: string; icon: LucideIcon }[] = [
  { group: "supports", label: "Supports", icon: Anchor },
  { group: "loads", label: "Loads", icon: Zap },
];

/**
 * The boundary condition groups the tree shows: supports not for a steady-state thermal analysis
 * and loads not for a modal one (M6.1), unless some are left to delete.
 */
function shownConditions(spec: SimulationSpec) {
  return groupRows.filter(
    ({ group }) =>
      (group !== "supports" || !isThermal(spec) || spec.supports.length > 0) &&
      (group !== "loads" || !isModal(spec) || spec.loads.length > 0),
  );
}

/**
 * The open simulation's mark: the worst of its items, leaving out the meshes runs do not use
 * (M15.2), which do not stop a run.
 */
export function simulationStatus(spec: SimulationSpec, statuses: ReadonlyMap<string, ItemStatus>): ItemStatus {
  const chosen = chosenMeshId(spec);
  const unused = new Set(
    namedMeshes(spec)
      .filter((m) => m.id !== chosen)
      .flatMap((m) => [m.id, ...(m.local ?? []).map((l) => l.id)]),
  );
  return worst([...statuses].flatMap(([id, status]) => (unused.has(id) ? [] : [status])));
}

/** The mark of the boundary conditions: the worst of the groups the tree shows. */
export function conditionsStatus(spec: SimulationSpec, statuses: ReadonlyMap<string, ItemStatus>): ItemStatus {
  return worst(shownConditions(spec).map(({ group }) => statuses.get(group) ?? { mark: "incomplete", notes: [] }));
}

export function SimulationTree({
  projectName,
  geometries,
  geometry,
  simulations,
  openSimulationId,
  setup,
  statuses,
  selected,
  onSelect,
  onPickGeometry,
  onPickSimulation,
  onStart,
  starting,
  startProblem,
  units,
  bodyLabels,
  runs = [],
  shownRunId = null,
  onPickRun,
  advanced,
}: {
  /** The open project's name, the tree's title; null while it loads. */
  projectName: string | null;
  /** The project's geometries, newest first. */
  geometries: readonly GeometryView[];
  /** The geometry shown, as it is now; its row is the one marked current. */
  geometry: GeometryView | null;
  /** The project's simulations, newest first. */
  simulations: readonly SimulationView[];
  /** The simulation open in the tree, or null. */
  openSimulationId: string | null;
  setup: Setup;
  statuses: ReadonlyMap<string, ItemStatus>;
  selected: string;
  onSelect: (id: string) => void;
  /** Shows one of the project's geometries, with its newest simulation. */
  onPickGeometry: (id: string) => void;
  /** Opens one of the project's simulations, with its geometry. */
  onPickSimulation: (id: string) => void;
  onStart: () => void;
  starting: boolean;
  startProblem?: string;
  /** Shown under the tree. */
  units?: ReactNode;
  /** What each body is called (M4.1): its part name, or "Body <tag>". */
  bodyLabels?: ReadonlyMap<number, string>;
  /** The open simulation's runs, newest first (M15.3). */
  runs?: readonly RunView[];
  /** The run whose panel is shown. */
  shownRunId?: string | null;
  /** Opens a run's panel. */
  onPickRun?: (id: string) => void;
  /** In Simple mode, the rows whose L2 or L3 settings are not their defaults, with what differs (M19.2d). */
  advanced?: ReadonlyMap<string, readonly string[]>;
}) {
  const open = setup.kind === "open" ? setup : null;
  const row = (id: string, label: string, icon: LucideIcon, depth = 0, status = statuses.get(id), badge?: string) => (
    <Row
      id={id}
      label={label}
      icon={icon}
      status={status}
      current={selected === id}
      onSelect={onSelect}
      depth={depth}
      badge={badge}
      advanced={advanced?.get(id)}
    />
  );
  const geometryStatus = (listed: GeometryView): ItemStatus => {
    const shown = geometry?.id === listed.id ? geometry : listed;
    return { mark: geometryMarks[shown.status], notes: shown.status === "failed" && shown.problem ? [shown.problem] : [] };
  };
  return (
    <nav className="pane pane-tree" aria-label="Simulation tree">
      <h2 className="pane-title">{projectName ?? "Project"}</h2>
      <ul className="tree">
        <li>
          <Row
            id="geometry"
            label="Geometries"
            icon={Shapes}
            status={null}
            current={false}
            onSelect={onSelect}
          />
          {geometries.length > 0 && (
            <ul className="tree">
              {geometries.map((listed) => (
                <li key={listed.id}>
                  <Row
                    id={listed.id}
                    label={listed.name}
                    icon={FileBox}
                    status={geometryStatus(listed)}
                    current={selected === "geometry" && geometry?.id === listed.id}
                    onSelect={onPickGeometry}
                    depth={1}
                  />
                </li>
              ))}
            </ul>
          )}
        </li>
        <li>
          <Row
            id="simulations"
            label="Simulations"
            icon={FlaskConical}
            status={null}
            current={selected === "simulations"}
            onSelect={onSelect}
          />
          {simulations.length > 0 && (
            <ul className="tree">
              {simulations.map((simulation) => (
                <li key={simulation.id}>
                  <Row
                    id={simulation.id}
                    label={simulation.name}
                    icon={FlaskConical}
                    status={open !== null && open.id === simulation.id ? simulationStatus(open.spec, statuses) : null}
                    current={selected === "simulation" && openSimulationId === simulation.id}
                    onSelect={onPickSimulation}
                    depth={1}
                  />
                  {open !== null && open.id === simulation.id && (
                    <OpenSimulation
                      spec={open.spec}
                      statuses={statuses}
                      row={row}
                      bodyLabels={bodyLabels}
                      runRows={
                        runs.length > 0 && (
                          <ul className="tree">
                            {[...runs].reverse().map((run) => (
                              <li key={run.id}>
                                <Row
                                  id={run.id}
                                  label={runName(run)}
                                  icon={Play}
                                  status={runStatus(run)}
                                  current={selected === "run" && shownRunId === run.id}
                                  onSelect={(id) => onPickRun?.(id)}
                                  depth={1}
                                />
                              </li>
                            ))}
                          </ul>
                        )
                      }
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
        </li>
      </ul>
      {setup.kind === "none" && geometry !== null && geometry.status !== "failed" && geometry.status !== "ready" && (
        <p className="pane-empty tree-note">Confirm the geometry's length unit to start the setup.</p>
      )}
      {setup.kind === "loading" && <Loading label="Loading the setup…" lines={4} compact />}
      {setup.kind === "failed" && (
        <p className="form-problem tree-note" role="alert">
          {setup.problem}
        </p>
      )}
      {setup.kind === "absent" && (
        <div className="tree-note">
          <button type="button" onClick={onStart} disabled={starting}>
            Start setup
          </button>
          <p className="field-hint">
            Starts a simulation on {geometry?.name ?? "the geometry"}. The geometry's length unit is locked once the setup
            starts.
          </p>
          {startProblem && (
            <p className="form-problem" role="alert">
              {startProblem}
            </p>
          )}
        </div>
      )}
      {units && <div className="tree-note tree-units">{units}</div>}
    </nav>
  );
}

/** The rows of the open simulation, under its own row. */
function OpenSimulation({
  spec,
  statuses,
  row,
  bodyLabels,
  runRows,
}: {
  spec: SimulationSpec;
  /** The rows of the simulation's runs, under Runs. */
  runRows?: ReactNode;
  statuses: ReadonlyMap<string, ItemStatus>;
  row: (id: string, label: string, icon: LucideIcon, depth?: number, status?: ItemStatus, badge?: string) => ReactNode;
  bodyLabels?: ReadonlyMap<number, string>;
}) {
  const conditions = shownConditions(spec);
  const meshes = namedMeshes(spec);
  const chosen = chosenMeshId(spec);
  const icon = (group: Group, type: string): LucideIcon =>
    group === "supports"
      ? (SUPPORT_ICONS[type as keyof typeof SUPPORT_ICONS] ?? Anchor)
      : (LOAD_ICONS[type as keyof typeof LOAD_ICONS] ?? Zap);
  return (
    <ul className="tree">
      <li>
        {row("bodies", "Geometry", Boxes)}
        <ul className="tree">
          {spec.bodies.map((body) => (
            <li key={body.tag}>{row(bodyItem(body.tag), bodyLabels?.get(body.tag) ?? `Body ${body.tag}`, Box, 1)}</li>
          ))}
        </ul>
      </li>
      <li>{row("analysis", "Analysis type", Activity)}</li>
      {(!isThermal(spec) || (spec.coordinateSystems ?? []).length > 0) && (
        <li>
          {row("coordinates", "Coordinate systems", Axis3d)}
          {(spec.coordinateSystems ?? []).length > 0 && (
            <ul className="tree">
              {(spec.coordinateSystems ?? []).map((c) => (
                <li key={c.id}>{row(c.id, c.name, Axis3d, 1)}</li>
              ))}
            </ul>
          )}
        </li>
      )}
      {spec.bodies.length > 1 && <li>{row("bonds", "Bonds", Link2)}</li>}
      <li>
        {row("materials", "Materials", Layers)}
        {spec.materials.length > 0 && (
          <ul className="tree">
            {spec.materials.map((m) => (
              <li key={m.id}>{row(m.id, m.name, Palette, 1)}</li>
            ))}
          </ul>
        )}
      </li>
      {conditions.length > 0 && (
        <li>
          {row("conditions", "Boundary conditions", Target, 0, conditionsStatus(spec, statuses))}
          <ul className="tree">
            {conditions.map(({ group, label, icon: groupIcon }) => {
              const items = group === "supports" ? spec.supports : spec.loads;
              return (
                <li key={group}>
                  {row(group, label, groupIcon, 1)}
                  {items.length > 0 && (
                    <ul className="tree">
                      {items.map((item) => (
                        <li key={item.id}>{row(item.id, item.name, icon(group, item.type), 2)}</li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </li>
      )}
      <li>
        {row("meshes", "Meshes", Grid3x3)}
        <ul className="tree">
          {meshes.map((mesh) => (
            <li key={mesh.id}>
              {row(mesh.id, mesh.name, Grid3x3, 1, statuses.get(mesh.id), meshes.length > 1 && mesh.id === chosen ? "used by runs" : undefined)}
              {(mesh.local ?? []).length > 0 && (
                <ul className="tree">
                  {(mesh.local ?? []).map((item) => (
                    <li key={item.id}>{row(item.id, item.name, Scan, 2)}</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </li>
      <li>{row("control", "Simulation control", Settings2)}</li>
      <li>
        {row("runs", "Runs", Play)}
        {runRows}
      </li>
      <li>{row("report", "Report", FileText)}</li>
    </ul>
  );
}
