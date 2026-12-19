// SPDX-License-Identifier: AGPL-3.0-or-later
// Settings panels for the meshes: the simulation's named meshes, one of which runs use (M15.2,
// ADR-135); and for each, its name, the global element size (M1.6), the element order and local
// sizes on faces, edges or bodies (M2.8), a button that stores the panel's changes and meshes
// the geometry with them (M19.12b), and what its latest mesh is with its quality summary. While a mesh's panel is open
// the viewer draws that mesh; while a local size is open it shows the geometry to pick from. A
// refused Generate shows the API's words and the time to try again where it gives one (M22.4).

import {
  type AxisPoint,
  type ElementOrder,
  type JobWait,
  type LocalMeshScope,
  type LocalMeshSize,
  type LocalSizeBehaviour,
  localScopes,
  type MeshQuality,
  type MeshSettings,
  meshSizeText,
  type MeshView,
  type SimulationSpec,
} from "@clearfea/spec";
import { useId } from "react";
import { levelShown, ORDER_LEVEL, useMode } from "../commands/modes";
import { QualityBadge } from "../layout/MeshQualityPanels";
import { gateWords } from "../viewer/meshQuality";
import type { Refusal } from "../api/request";
import { MachineStartNote } from "../jobs/MachineStartNote";
import { RefusalNote } from "../jobs/RefusalNote";
import { GenerateEstimate } from "./EstimateCard";
import { Notes } from "./ItemPanels";
import { BodiesField, FacesField, NumberField, QuantityField, scopingOf, TagsField, TextField } from "./fields";
import { type HelpTopic, WithHelp } from "./help";
import { AdvancedMethod, AdvancedSizing, MethodField, SizingFields } from "./MeshSettingsFields";
import { hasGlobalSize, withSizing } from "./meshControls";
import { type ItemStatus, meshIsCurrent, removeItem, scopeItem, updateLocalSize } from "./spec";
import type { BeforeGenerate } from "./useEstimate";
import { heldProps, useHeld } from "../session/held";

/** One named mesh as the Mesh panel lists it. */
export type MeshListing = {
  id: string;
  name: string;
  /** True for the mesh runs use. */
  chosen: boolean;
  status: ItemStatus | undefined;
  mesh: MeshView | null;
};

/** The simulation's named meshes (M15.2): which one runs use, and a button to add another. */
export function MeshesPanel({
  meshes,
  onOpen,
  onAdd,
}: {
  meshes: readonly MeshListing[];
  onOpen: (id: string) => void;
  onAdd: () => void;
}) {
  // An account held to reading (M22.2) adds no mesh: greyed, with the reason.
  const held = useHeld();
  return (
    <section className="setup-panel" aria-label="Mesh">
      <h2 className="pane-title">Mesh</h2>
      <p className="field-hint">
        A simulation can keep several meshes, for example a coarse one to check the setup and a fine one for the
        results. A run uses the mesh marked for runs; pick another in its panel.
      </p>
      <ul className="plain-list">
        {meshes.map((m) => (
          <li key={m.id}>
            <button type="button" className="link-button" onClick={() => onOpen(m.id)}>
              {m.name}
            </button>{" "}
            <span className="field-hint">
              {m.chosen ? "used by runs; " : ""}
              {m.mesh === null
                ? "not generated"
                : m.mesh.status === "ready"
                  ? `${count(m.mesh.elementCount)} elements`
                  : m.mesh.status === "meshing"
                    ? "being made"
                    : "failed"}
            </span>
          </li>
        ))}
      </ul>
      <button type="button" onClick={onAdd} {...heldProps(held)}>
        Add mesh
      </button>
    </section>
  );
}

/** What the Mesh panel of one named mesh (M15.2) shows and does besides its settings. */
export type NamedMeshControls = {
  name: string;
  /** True when runs use this mesh. */
  chosen: boolean;
  /** True when the simulation has another mesh, so this one can be deleted. */
  deletable: boolean;
  onRename: (name: string) => void;
  onChoose: () => void;
  onDelete: () => void;
};

const count = (n: number | null) => (n ?? 0).toLocaleString("en-US");

const orders: { order: ElementOrder; label: string }[] = [
  { order: 2, label: "Second order (10-node tetrahedra)" },
  { order: 1, label: "First order (4-node tetrahedra)" },
];

const localAdds: { scope: LocalMeshScope; label: string }[] = [
  { scope: "faces", label: "Add a local size on faces" },
  { scope: "edges", label: "Add a local size on edges" },
  { scope: "bodies", label: "Add a local size on bodies" },
];

function Quality({ quality }: { quality: MeshQuality }) {
  const most = Math.max(...quality.shapeHistogram, 1);
  return (
    <section className="mesh-quality" aria-label="Mesh quality">
      <h3>Element shape</h3>
      <p className="field-hint">
        Inscribed to circumscribed sphere radius ratio: 1 for a regular tetrahedron, 0 for a flat one.
      </p>
      <dl className="geometry-facts">
        <dt>Lowest</dt>
        <dd>{quality.shapeMin.toFixed(3)}</dd>
        <dt>Mean</dt>
        <dd>{quality.shapeMean.toFixed(3)}</dd>
        <dt>Smallest scaled Jacobian</dt>
        <dd>{quality.jacobianMin.toFixed(3)}</dd>
      </dl>
      <ol className="mesh-histogram" aria-label="Elements by shape">
        {quality.shapeHistogram.map((n, k) => {
          const range = `${(k / 10).toFixed(1)} to ${((k + 1) / 10).toFixed(1)}`;
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: the ten bins are fixed and ordered.
            <li key={k} title={`${range}: ${count(n)} elements`}>
              <span className="mesh-histogram-range">{range}</span>
              <span className="mesh-histogram-bar" style={{ width: `${(100 * n) / most}%` }} />
              <span className="mesh-histogram-count">{count(n)}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Automatic repair's setting (SPEC 4.2, 4.11; M20.9b, shown since M20.9c): Automatic or Off, its target at L3. */
export function RepairField({
  repair,
  onChange,
}: {
  repair: MeshSettings["repair"];
  onChange: (repair: MeshSettings["repair"]) => void;
}) {
  const id = useId();
  const targets = levelShown(useMode(), 3);
  // Absent means Off (ADR-236 item 1): a setup saved before the setting keeps its meshes.
  const mode = repair?.mode ?? "off";
  return (
    <div data-testid="mesh-repair">
      <WithHelp topic="meshQuality" label="Repair">
        <div className="field">
          <label htmlFor={`${id}-repair`}>Repair</label>
          <select
            id={`${id}-repair`}
            value={mode}
            onChange={(event) =>
              onChange(event.target.value === "automatic" ? { ...repair, mode: "automatic" } : { mode: "off" })
            }
          >
            <option value="automatic">Automatic</option>
            <option value="off">Off</option>
          </select>
          <span className="field-hint">
            {mode === "automatic"
              ? "Repairs sliver tetrahedra after meshing, in the patches around them only. When repair changes the mesh, the mesh is also made without it and the repaired one is kept only if it is no worse, so meshing takes two to three times as long."
              : "The mesh is kept as the mesher makes it. Sliver tetrahedra stay, and the quality limits count them."}
          </span>
        </div>
      </WithHelp>
      {targets && mode === "automatic" && (
        <>
          <NumberField
            help="meshQuality"
            label="Repair elements with SICN up to"
            value={repair?.targetSicn ?? null}
            placeholder="0.01"
            range={{ above: 0, below: 1 }}
            within={{ min: 0.01, max: 1 }}
            hint="An element is repaired when its straight-sided SICN is at or below this. Empty means 0.01."
            onChange={(value) => {
              const { targetSicn: _, ...rest } = repair ?? { mode: "automatic" as const };
              onChange(value === null ? rest : { ...rest, targetSicn: value });
            }}
          />
          <NumberField
            help="meshQuality"
            label="Repair elements with an edge ratio above"
            value={repair?.targetEdgeRatio ?? null}
            placeholder="None"
            range={{ above: 1, below: 30, orEqual: true }}
            hint="Longest over shortest edge. Empty: the edge ratio is not a reason to repair."
            onChange={(value) => {
              const { targetEdgeRatio: _, ...rest } = repair ?? { mode: "automatic" as const };
              onChange(value === null ? rest : { ...rest, targetEdgeRatio: value });
            }}
          />
        </>
      )}
    </div>
  );
}

export function MeshPanel({
  spec,
  status,
  mesh,
  storable,
  requesting,
  requestProblem,
  reused = false,
  wait = null,
  named,
  onChange,
  onGenerate,
  onAddLocal,
  modelSize = null,
  onShowSweepable,
  estimate = null,
  onQualityReport,
  bodyLabels,
  toleranceWarning = null,
}: {
  /** The spec as this mesh's panel sees it: the mesh shown as spec.mesh. */
  spec: SimulationSpec;
  status: ItemStatus | undefined;
  mesh: MeshView | null;
  /**
   * False while the panel's changes have a problem: Generate stores them first (M19.12b), and
   * cannot then.
   */
  storable: boolean;
  requesting: boolean;
  /** Why the last Generate was refused, in the API's words, with the time to try again where it gives one (M22.4). */
  requestProblem?: Refusal;
  /** True when the last request reused this mesh, made earlier with the same settings (M2.10). */
  reused?: boolean;
  /** How the mesh job is getting on while the mesh is being made (M11.2). */
  wait?: JobWait | null;
  /** The mesh's name and its place among the simulation's meshes (M15.2). */
  named?: NamedMeshControls;
  onChange: (spec: SimulationSpec) => void;
  onGenerate: () => void;
  /** Adds a local size of the scope, taking the viewer's selection where it fits. */
  onAddLocal: (scope: LocalMeshScope) => void;
  /** The model's diagonal in metres (topology.json's size), which fineness is a share of (M20.10f). */
  modelSize?: number | null;
  /** Opens Sweepable bodies (M20.10f). */
  onShowSweepable?: () => void;
  /** The estimate card for these settings (SPEC 4.6, M20.11); null while they give no size. */
  estimate?: BeforeGenerate | null;
  /** Opens the dock's Quality tab on this mesh (M20.9c). */
  onQualityReport?: () => void;
  /** The bodies' names (bodyLabels), for the words of a body whose warnings hold a run (M20.36). */
  bodyLabels?: ReadonlyMap<number, string>;
  /**
   * The Warning's words where these settings ask for a size smaller than the model's tolerance
   * (SPEC 3.2; M22.12, ADR-329), null where none does: said before Generate and beside the mesh
   * made with them, which a run asks to have read.
   */
  toleranceWarning?: string | null;
}) {
  const size = spec.mesh.size;
  const order = spec.mesh.order ?? 2;
  const meshing = mesh?.status === "meshing";
  const current = meshIsCurrent(spec, mesh);
  const canGenerate = hasGlobalSize(spec.mesh) && storable && !requesting && !meshing && !(current && mesh?.status === "ready");
  const mode = useMode();
  // Choosing first-order elements is an L2 setting (SPEC 5, linear tetrahedra): Simple mode shows
  // the order without the choice (M19.2d).
  const orderChosen = levelShown(mode, ORDER_LEVEL);
  const advanced = levelShown(mode, 2);
  // A setting cleared is left out, as one never set (M20.10f).
  const setMesh = (changes: Partial<MeshSettings>) => {
    const next = { ...spec.mesh, ...changes } as Record<string, unknown>;
    for (const key of Object.keys(changes)) if (next[key] === undefined) delete next[key];
    onChange({ ...spec, mesh: next as unknown as MeshSettings });
  };
  const sizing = spec.mesh.sizing;
  return (
    <section className="setup-panel" aria-label="Mesh">
      <h2 className="pane-title">{named?.name ?? "Mesh"}</h2>
      <Notes status={status} />
      {named !== undefined && (
        <>
          <TextField help="mesh" label="Name" rename value={named.name} onChange={named.onRename} />
          <div className="field">
            {named.chosen ? (
              <span className="field-hint">Runs use this mesh.</span>
            ) : (
              <>
                <span className="field-hint">Runs use another mesh of this simulation.</span>
                <div className="field-actions">
                  <button type="button" onClick={named.onChoose}>
                    Use this mesh for runs
                  </button>
                </div>
              </>
            )}
          </div>
        </>
      )}
      {sizing === undefined ? (
        <>
          <QuantityField
            help="mesh"
            label="Global size"
            kind="length"
            positive
            value={size}
            hint="The largest element edge length."
            onChange={(next) => setMesh({ size: next })}
          />
          <div className="field">
            <span className="field-hint">
              This mesh is sized by its global size alone, as meshes were before fineness and the presets. Use them to
              size it from the model, with curvature and proximity capture.
            </span>
            <div className="field-actions">
              <button type="button" onClick={() => onChange({ ...spec, mesh: withSizing(spec.mesh) })}>
                Use fineness and presets
              </button>
            </div>
          </div>
        </>
      ) : (
        <SizingFields sizing={sizing} size={size} modelSize={modelSize} onChange={(next) => setMesh({ sizing: next })} />
      )}
      <MethodField
        method={spec.mesh.method ?? "tetrahedra"}
        chosen={advanced}
        order={order}
        onChange={(method) => setMesh({ method })}
        onShowSweepable={onShowSweepable}
      />
      <div className="field">
        <span>Local sizes</span>
        <span className="field-hint">
          A smaller size on faces, edges or bodies; elements grow to the global size away from them. Select faces or edges
          in the viewer first to give a new local size those. A size on faces or edges may also make the mesh finer in a
          body that touches them.
        </span>
        <div className="field-actions field-actions-column">
          {localAdds.map(({ scope, label }) => (
            <button key={scope} type="button" onClick={() => onAddLocal(scope)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <details className="panel-advanced" open>
        <summary>Advanced</summary>
        <WithHelp topic="mesh" label="Element order">
          <div className="field">
            {orderChosen ? (
              <>
                <label htmlFor="mesh-order">Element order</label>
                <select
                  id="mesh-order"
                  value={order}
                  onChange={(event) => setMesh({ order: Number(event.target.value) as ElementOrder })}
                >
                  {orders.map((o) => (
                    <option key={o.order} value={o.order}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </>
            ) : (
              <>
                <span>Element order</span>
                <span className="field-value">
                  {orders.find((o) => o.order === order)?.label}
                </span>
              </>
            )}
            <span className="field-hint">
              {order === 2
                ? "Edges follow curved faces. Recommended for stresses."
                : "Stiffer than second order: stresses and deflections in bending come out low unless the mesh is much finer."}
            </span>
          </div>
        </WithHelp>
        {advanced && sizing !== undefined && (
          <AdvancedSizing mesh={spec.mesh} sizing={sizing} onChange={setMesh} />
        )}
        {advanced && <AdvancedMethod mesh={spec.mesh} onChange={setMesh} />}
      </details>
      <RepairField repair={spec.mesh.repair} onChange={(repair) => setMesh({ repair })} />
      {estimate !== null && (
        <GenerateEstimate
          estimate={estimate}
          mesh={
            current && mesh?.status === "ready" && mesh.elementCount !== null && mesh.nodeCount !== null
              ? { elements: mesh.elementCount, nodes: mesh.nodeCount }
              : null
          }
        />
      )}
      {toleranceWarning !== null && (
        <p className="tolerance-warning" role="note" aria-label="Sizes under the model's tolerance">
          <strong>Warning:</strong> {toleranceWarning}
        </p>
      )}
      <button type="button" onClick={onGenerate} disabled={!canGenerate}>
        {mesh === null ? "Generate mesh" : "Generate mesh again"}
      </button>
      <RefusalNote refusal={requestProblem} />
      {/* A failed mesh's reason is the first note above. */}
      {mesh !== null && mesh.status !== "failed" && (
        <div className="mesh-summary" role="status" aria-label="Latest mesh">
          {reused && (
            <p className="field-hint mesh-reused">
              {mesh.status === "meshing"
                ? "A mesh with these settings is already being made, so this simulation will use it. It is not made or counted twice."
                : "Reused the mesh made earlier with these settings. Nothing was meshed or counted again."}
            </p>
          )}
          {mesh.status === "meshing" && (
            <p>
              Meshing with a size of {meshSizeText(mesh)}
              {mesh.local.length > 0 ? ` and ${mesh.local.length === 1 ? "a local size" : `${mesh.local.length} local sizes`}` : ""}…
            </p>
          )}
          {mesh.status === "ready" && (
            <>
              <dl className="geometry-facts">
                <dt>Elements</dt>
                <dd>{count(mesh.elementCount)}</dd>
                <dt>Nodes</dt>
                <dd>{count(mesh.nodeCount)}</dd>
                <dt>Size</dt>
                <dd>{meshSizeText(mesh)}</dd>
                <dt>Order</dt>
                <dd>{mesh.order === 2 ? "Second (10 nodes)" : "First (4 nodes)"}</dd>
                <dt>Local sizes</dt>
                <dd>{mesh.local.length === 0 ? "None" : mesh.local.map((l) => `${l.size.value} ${l.size.unit}`).join(", ")}</dd>
              </dl>
              {mesh.quality !== null && (
                <p className={`mesh-grade mesh-grade-${gateWords(mesh.quality.gate).level}`}>
                  <QualityBadge quality={mesh.quality} /> {gateWords(mesh.quality.gate, { elementCount: mesh.elementCount, bodies: mesh.quality.bodies, labels: bodyLabels }).text}
                  {onQualityReport !== undefined && (
                    <>
                      {" "}
                      <button type="button" className="link-button" onClick={onQualityReport}>
                        Quality report
                      </button>
                    </>
                  )}
                </p>
              )}
              {mesh.quality !== null && <Quality quality={mesh.quality} />}
            </>
          )}
        </div>
      )}
      <MachineStartNote wait={meshing ? wait : null} />
      {named?.deletable && (
        <button type="button" className="setup-remove" onClick={named.onDelete}>
          Delete mesh
        </button>
      )}
    </section>
  );
}

/** The bodies a local size applies to, as checkboxes. */
export function LocalSizePanel({
  spec,
  item,
  status,
  selection,
  edgeSelection,
  edgesAvailable,
  pickedPoints = [],
  onChange,
}: {
  spec: SimulationSpec;
  item: LocalMeshSize;
  status: ItemStatus | undefined;
  /** Faces selected in the viewer. */
  selection: ReadonlySet<number>;
  /** Edges selected in the viewer. */
  edgeSelection: ReadonlySet<number>;
  /** False for a geometry imported before edges could be picked. */
  edgesAvailable: boolean;
  /** The vertices selected in the viewer, where they are, in the project's length unit (M20.10f). */
  pickedPoints?: readonly AxisPoint[];
  onChange: (spec: SimulationSpec) => void;
}) {
  const set = (changes: Partial<LocalMeshSize>) => onChange(updateLocalSize(spec, { ...item, ...changes }));
  const scope = localScopes[item.scope];
  const advanced = levelShown(useMode(), 2);
  const behaviour: LocalSizeBehaviour = item.behaviour ?? "soft";
  // The faces, edges or bodies from a saved selection (M20.10d, ADR-231).
  const scoping =
    item.scope === "vertices"
      ? undefined
      : scopingOf(spec, item.scope, item, (id) => onChange(updateLocalSize(spec, scopeItem(spec, item, id))));
  return (
    <section className="setup-panel" aria-label="Local mesh size">
      <h2 className="pane-title">Local size on {scope.many}</h2>
      <Notes status={status} />
      <TextField help="mesh" label="Name" rename value={item.name} onChange={(name) => set({ name })} />
      {item.scope === "faces" && <FacesField faces={item.tags} selection={selection} onChange={(tags) => set({ tags })} scoping={scoping} />}
      {item.scope === "edges" &&
        (edgesAvailable ? (
          <TagsField tags={item.tags} selection={edgeSelection} onChange={(tags) => set({ tags })} noun={scope} scoping={scoping} />
        ) : (
          <p className="form-problem">
            This geometry was imported before edges could be picked. Upload the STEP file again to size its edges.
          </p>
        ))}
      {item.scope === "bodies" && <BodiesField bodies={spec.bodies} tags={item.tags} onChange={(tags) => set({ tags })} scoping={scoping} />}
      {item.scope === "vertices" && <VerticesField points={item.points ?? []} picked={pickedPoints} onChange={(points) => set({ points })} />}
      <QuantityField
        help="meshSize"
        label="Size"
        kind="length"
        positive
        value={item.size}
        hint={`The element size on the ${scope.many}, no larger than the global size.${
          item.scope === "faces" || item.scope === "edges" ? ` It may also make the mesh finer in a body that touches the ${scope.many}.` : ""
        }`}
        onChange={(size) => set({ size })}
      />
      {(advanced || behaviour === "hard") && item.scope !== "vertices" && (
        <WithHelp topic="meshSize" label="Behaviour">
          <fieldset className="field">
            <legend>Behaviour</legend>
            {(["soft", "hard"] as const).map((b) => (
              <label key={b} className="checkbox">
                <input type="radio" name={`behaviour-${item.id}`} checked={behaviour === b} disabled={!advanced} onChange={() => set({ behaviour: b })} />
                {b === "soft" ? "Soft" : "Hard"}
              </label>
            ))}
            <span className="field-hint">
              {behaviour === "soft"
                ? "The largest size there: curvature and proximity capture may make it finer."
                : item.scope === "faces"
                  ? "Exactly this size there, whatever curvature asks. On a face with small holes each hole's rim can come down to three elements: give the holes their own edge size."
                  : "Exactly this size there, whatever curvature asks."}
            </span>
          </fieldset>
        </WithHelp>
      )}
      {item.scope === "vertices" && (
        <p className="field-hint">A vertex size is soft: elements around the vertex are no larger than it.</p>
      )}
      <button type="button" className="setup-remove" onClick={() => onChange(removeItem(spec, item.id))}>
        Delete local size
      </button>
    </section>
  );
}

const pointText = (p: AxisPoint) =>
  (["x", "y", "z"] as const).map((k) => (p[k] === null ? "?" : `${p[k]?.value}`)).join(", ") + (p.x === null ? "" : ` ${p.x.unit}`);

/**
 * The vertices of a vertex size (M20.4c), or of a force on vertices (M21.9), by where they are,
 * and a button that takes the viewer's.
 */
export function VerticesField({
  points,
  picked,
  onChange,
  help = "meshSize",
}: {
  points: readonly AxisPoint[];
  picked: readonly AxisPoint[];
  onChange: (points: AxisPoint[]) => void;
  /** The user guide's topic of its help link. */
  help?: HelpTopic;
}) {
  return (
    <WithHelp topic={help} label="Vertices">
      <div className="field">
        <span>Vertices</span>
        {points.length === 0 ? (
          <span className="field-hint">None yet. Click vertices in the viewer (the Vertex filter, 4), then use them here.</span>
        ) : (
          <ul className="plain-list">
            {points.map((p, k) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: points have no id; their order is the list's.
              <li key={k}>{pointText(p)}</li>
            ))}
          </ul>
        )}
        <div className="field-actions">
          <button type="button" disabled={picked.length === 0} onClick={() => onChange(picked.map((p) => ({ ...p })))}>
            {picked.length < 2 ? "Use the selected vertex" : `Use the ${picked.length} selected vertices`}
          </button>
          <button type="button" disabled={points.length === 0} onClick={() => onChange([])}>
            Remove all vertices
          </button>
        </div>
      </div>
    </WithHelp>
  );
}
