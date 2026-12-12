// SPDX-License-Identifier: AGPL-3.0-or-later
// Settings panels for the meshes: the simulation's named meshes, one of which runs use (M15.2,
// ADR-135); and for each, its name, the global element size (M1.6), the element order and local
// sizes on faces, edges or bodies (M2.8), a button that stores the panel's changes and meshes
// the geometry with them (M19.12b), and what its latest mesh is with its quality summary. While a mesh's panel is open
// the viewer draws that mesh; while a local size is open it shows the geometry to pick from.

import {
  type ElementOrder,
  type JobWait,
  type LocalMeshScope,
  type LocalMeshSize,
  localScopes,
  type MeshQuality,
  meshSizeText,
  type MeshView,
  type SimulationSpec,
} from "@clearfea/spec";
import { levelShown, ORDER_LEVEL, useMode } from "../commands/modes";
import { MachineStartNote } from "../jobs/MachineStartNote";
import { Notes } from "./ItemPanels";
import { BodiesField, FacesField, QuantityField, scopingOf, TagsField, TextField } from "./fields";
import { WithHelp } from "./help";
import { type ItemStatus, meshIsCurrent, removeItem, scopeItem, updateLocalSize } from "./spec";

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
      <button type="button" onClick={onAdd}>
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
  requestProblem?: string;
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
}) {
  const size = spec.mesh.size;
  const order = spec.mesh.order ?? 2;
  const meshing = mesh?.status === "meshing";
  const current = meshIsCurrent(spec, mesh);
  const canGenerate = size !== null && storable && !requesting && !meshing && !(current && mesh?.status === "ready");
  // Choosing first-order elements is an L2 setting (SPEC 5, linear tetrahedra): Simple mode shows
  // the order without the choice (M19.2d).
  const orderChosen = levelShown(useMode(), ORDER_LEVEL);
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
      <QuantityField
        help="mesh"
        label="Global size"
        kind="length"
        positive
        value={size}
        hint="The largest element edge length."
        onChange={(next) => onChange({ ...spec, mesh: { ...spec.mesh, size: next } })}
      />
      <div className="field">
        <span>Local sizes</span>
        <span className="field-hint">
          A smaller size on faces, edges or bodies; elements grow by about 20 percent per element to the global size away
          from them. Select faces or edges in the viewer first to give a new local size those.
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
                  onChange={(event) => onChange({ ...spec, mesh: { ...spec.mesh, order: Number(event.target.value) as ElementOrder } })}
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
      </details>
      <button type="button" onClick={onGenerate} disabled={!canGenerate}>
        {mesh === null ? "Generate mesh" : "Generate mesh again"}
      </button>
      {requestProblem && (
        <p className="form-problem" role="alert">
          {requestProblem}
        </p>
      )}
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
  onChange: (spec: SimulationSpec) => void;
}) {
  const set = (changes: Partial<LocalMeshSize>) => onChange(updateLocalSize(spec, { ...item, ...changes }));
  const scope = localScopes[item.scope];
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
      <QuantityField
        help="mesh"
        label="Size"
        kind="length"
        positive
        value={item.size}
        hint={`The element size on the ${scope.many}, no larger than the global size.`}
        onChange={(size) => set({ size })}
      />
      <button type="button" className="setup-remove" onClick={() => onChange(removeItem(spec, item.id))}>
        Delete local size
      </button>
    </section>
  );
}
