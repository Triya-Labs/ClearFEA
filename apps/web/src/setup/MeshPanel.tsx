// SPDX-License-Identifier: AGPL-3.0-or-later
// Settings panels for the meshes: the simulation's named meshes, one of which runs use (M15.2,
// ADR-135); and for each, its name, the global element size (M1.6), the element order and local
// sizes on faces, edges or bodies (M2.8), a button that stores the panel's changes and meshes
// the geometry with them (M19.12b), and what its latest mesh is with its quality summary. While a mesh's panel is open
// the viewer draws that mesh; while a local size is open it shows the geometry to pick from. A
// refused Generate shows the API's words and the time to try again where it gives one (M22.4). A
// mesh being made says one thing at a time, that it waits, that it is meshed or that it is being
// cancelled, and has Cancel beside it (M24.36, ADR-404).
//
// Since M25.4 (ADR-348 item 2) each panel is a card of rows under folding groups: a name and its
// value, the field's text behind its ? mark, word for word; the mesh's gate outcome and its
// Warnings one line each, in view; Generate at the card's foot.

import {
  type AxisPoint,
  type ElementOrder,
  type JobWait,
  type LocalMeshScope,
  type LocalMeshSize,
  type LocalSizeBehaviour,
  localScopes,
  meshElementTypes,
  type MeshQuality,
  type MeshSettings,
  meshSizeText,
  type MeshView,
  orderWords,
  type SimulationSpec,
} from "@clearfea/spec";
import { Check, Grid3x3, Plus, Ruler } from "lucide-react";
import { useState } from "react";
import { levelShown, ORDER_LEVEL, useMode } from "../commands/modes";
import { QualityBadge } from "../layout/MeshQualityPanels";
import { gateWords } from "../viewer/meshQuality";
import type { Refusal } from "../api/request";
import { JobNotice } from "../jobs/JobNotice";
import { RefusalNote } from "../jobs/RefusalNote";
import { jobPhase, waitingText } from "../jobs/waitWords";
import { GenerateEstimate, RoomNotice } from "./EstimateCard";
import { Lines, PanelNotes, useGroupsThatFit } from "../geometry/parts";
import {
  BodiesField,
  Button,
  FacesField,
  FloatingCard,
  Group,
  Notice,
  NumberField,
  PaneFoot,
  PropertyRow,
  QuantityField,
  ReadRow,
  SelectField,
  scopingOf,
  TagsField,
  TextField,
  ValueTable,
} from "../ui";
import type { HelpTopic } from "./help";
import { AdvancedMethod, AdvancedSizing, MethodField, SizingFields } from "./MeshSettingsFields";
import { hasGlobalSize, withSizing } from "./meshControls";
import { holdsNothing } from "./picks";
import { type ItemStatus, meshIsCurrent, removeItem, scopeItem, updateLocalSize } from "./spec";
import type { RoomJudgement } from "./meshRoom";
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
  /** How the mesh job is getting on while the mesh is being made (M24.36). */
  wait?: JobWait | null;
};

/** What the list says of a mesh being made: that it waits, is meshed or is being cancelled. */
const MAKING_STATES = { working: "being made", cancelling: "being cancelled" } as const;

function meshState({ mesh, wait = null }: MeshListing): string {
  switch (mesh?.status) {
    case undefined:
      return "not generated";
    case "ready":
      return `${count(mesh?.elementCount ?? null)} elements`;
    case "meshing": {
      const phase = jobPhase(wait);
      return phase === "waiting" ? waitingText(wait).toLowerCase() : MAKING_STATES[phase];
    }
    case "cancelled":
      return "cancelled";
    case "failed":
      return "failed";
  }
}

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
    <FloatingCard
      className="prepare-card"
      title="Mesh"
      icon={<Grid3x3 size={16} />}
      help="mesh"
      hint="A simulation can keep several meshes, for example a coarse one to check the setup and a fine one for the results. A run uses the mesh marked for runs; pick another in its panel."
    >
      <Group
        title="Meshes"
        count={meshes.length}
        action={
          <Button kind="quiet" icon={<Plus size={14} aria-hidden="true" />} onClick={onAdd} {...heldProps(held)}>
            Add mesh
          </Button>
        }
      >
        <ValueTable
          caption="Meshes of the simulation"
          captionHidden
          corner="Mesh"
          columns={[{ name: "State", text: true }]}
          rows={meshes.map((m) => ({
            name: m.id,
            head: (
              <Button kind="quiet" onClick={() => onOpen(m.id)}>
                {m.name}
              </Button>
            ),
            // Which mesh the next run takes is worth a word only where there are several (M24.36).
            values: [`${m.chosen && meshes.length > 1 ? "for runs; " : ""}${meshState(m)}`],
          }))}
        />
      </Group>
    </FloatingCard>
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

const localAdds: { scope: LocalMeshScope; label: string; short: string }[] = [
  { scope: "faces", label: "Add a local size on faces", short: "Faces" },
  { scope: "edges", label: "Add a local size on edges", short: "Edges" },
  { scope: "bodies", label: "Add a local size on bodies", short: "Bodies" },
];

/** What a local size is on, in words: "2 faces", "1 vertex". */
function localHolds(local: LocalMeshSize): string {
  const n = local.scope === "vertices" ? (local.points ?? []).length : local.tags.length;
  const noun = localScopes[local.scope];
  return `${n} ${n === 1 ? noun.one : noun.many}`;
}

function Quality({ quality }: { quality: MeshQuality }) {
  const most = Math.max(...quality.shapeHistogram, 1);
  return (
    <section className="prepare-contents" aria-label="Mesh quality">
      <ReadRow
        name="Element shape, lowest"
        figures
        help="meshQuality"
        hint="Inscribed to circumscribed sphere radius ratio: 1 for a regular tetrahedron, 0 for a flat one."
      >
          {quality.shapeMin.toFixed(3)}
        </ReadRow>
        <ReadRow name="Element shape, mean" figures>
          {quality.shapeMean.toFixed(3)}
        </ReadRow>
        <ReadRow name="Smallest scaled Jacobian" figures>
          {quality.jacobianMin.toFixed(3)}
        </ReadRow>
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
  const targets = levelShown(useMode(), 3);
  // Absent means Off (ADR-236 item 1): a setup saved before the setting keeps its meshes.
  const mode = repair?.mode ?? "off";
  return (
    <div className="prepare-contents" data-testid="mesh-repair">
      <SelectField
        help="meshQuality"
        label="Repair"
        value={mode}
        options={[
          { value: "automatic", label: "Automatic" },
          { value: "off", label: "Off" },
        ]}
        hint={
          mode === "automatic"
            ? "Repairs sliver tetrahedra after meshing, in the patches around them only. When repair changes the mesh, the mesh is also made without it and the repaired one is kept only if it is no worse, so meshing takes two to three times as long."
            : "The mesh is kept as the mesher makes it. Sliver tetrahedra stay, and the quality limits count them."
        }
        onChange={(value) => onChange(value === "automatic" ? { ...repair, mode: "automatic" } : { mode: "off" })}
      />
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
  cancelling = false,
  onCancel,
  named,
  onChange,
  onGenerate,
  onAddLocal,
  modelSize = null,
  onShowSweepable,
  estimate = null,
  madeRoom = null,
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
  /** True while the cancel is being asked for (M24.36). */
  cancelling?: boolean;
  /** Cancels the mesh being made (M24.36); absent where it cannot be. */
  onCancel?: () => void;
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
  /** That the mesh made with these settings is too large for a run on this server, and the coarser one that fits (M24.39); null when it is not. */
  madeRoom?: RoomJudgement | null;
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
  // How many times a preset has been chosen in the list, which clears the values set by hand.
  const [presetsChosen, setPresetsChosen] = useState(0);
  const meshing = mesh?.status === "meshing";
  const current = meshIsCurrent(spec, mesh);
  // The drawing's open groups, as many as fit one screen of the pane: local sizes, then statistics.
  const fits = useGroupsThatFit(".prepare-main-first", 2, `${mesh?.id ?? ""} ${mesh?.status ?? ""} ${mesh?.quality == null ? "" : "graded"} ${spec.mesh.local?.length ?? 0} ${toleranceWarning ?? ""} ${JSON.stringify(status ?? null)}`);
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
  const locals = spec.mesh.local ?? [];
  const ready = mesh?.status === "ready";
  // Whether a run would fit: the mesh made with these settings by its own counts, else what is
  // expected of them, said beside Generate where it is likely not to (M24.39).
  const expected = estimate !== null && estimate.room !== null && estimate.room.level !== "may" ? estimate.room : null;
  const tooLarge = current && ready ? madeRoom : current && meshing ? null : expected;
  const gate = ready && mesh.quality !== null ? gateWords(mesh.quality.gate, { elementCount: mesh.elementCount, bodies: mesh.quality.bodies, labels: bodyLabels }) : null;
  return (
    <FloatingCard
      className="prepare-card prepare-main-first"
      title={named?.name ?? "Mesh"}
      label="Mesh"
      icon={<Grid3x3 size={16} />}
      // Which mesh the next run takes: said only where there are several to tell apart (M24.36).
      tag={named === undefined || !named.deletable ? undefined : named.chosen ? "For runs" : "Not for runs"}
      help="mesh"
      hint={named === undefined ? undefined : named.chosen ? "Runs use this mesh." : "Runs use another mesh of this simulation."}
      names="wrap"
      foot={
        <>
            <Lines>
              {toleranceWarning !== null && (
                <Notice kind="warn" role="note" label="Sizes under the model's tolerance">
                  <strong>Warning:</strong> {toleranceWarning}
                </Notice>
              )}
              {mesh !== null && mesh.status !== "failed" && (reused || mesh.status !== "meshing") && (
                <div className="prepare-contents" role="status" aria-label="Latest mesh">
                  {reused && (
                    <Notice kind="info" role="note">
                      {mesh.status === "meshing"
                        ? "A mesh with these settings is already being made, so this simulation will use it. It is not made or counted twice."
                        : "Reused the mesh made earlier with these settings. Nothing was meshed or counted again."}
                    </Notice>
                  )}
                  {mesh.status === "cancelled" && mesh.problem !== null && <Notice kind="info">{mesh.problem}</Notice>}
                  {gate !== null && mesh.quality !== null && (
                    <Notice
                      kind={gate.level === "failed" ? "error" : gate.level === "warned" ? "warn" : "info"}
                      role="note"
                      label="Mesh quality"
                      action={
                        onQualityReport !== undefined && (
                          <Button kind="quiet" onClick={onQualityReport}>
                            Quality report
                          </Button>
                        )
                      }
                    >
                      <QualityBadge quality={mesh.quality} /> {gateWords(mesh.quality.gate).text}
                    </Notice>
                  )}
                </div>
              )}
              {tooLarge !== null && <RoomNotice judgement={tooLarge} onUse={(coarser) => onChange({ ...spec, mesh: coarser.mesh })} />}
              <RefusalNote refusal={requestProblem} />
            </Lines>
          <PaneFoot
            above={
              mesh?.status === "meshing" ? (
                <JobNotice
                  wait={wait}
                  cancelLabel="Cancel the mesh"
                  cancelNote={
                    jobPhase(wait) === "waiting"
                      ? "Cancelled before it starts, the mesh counts no solver time."
                      : "Cancelled, the time the mesh has used counts as solver time used."
                  }
                  asking={cancelling}
                  onCancel={onCancel}
                >
                  Meshing with a size of {meshSizeText(mesh)}
                  {mesh.local.length > 0 ? ` and ${mesh.local.length === 1 ? "a local size" : `${mesh.local.length} local sizes`}` : ""}…
                </JobNotice>
              ) : undefined
            }
            note={
              ready && current ? (
                <>
                  <Check size={14} aria-hidden="true" /> Up to date
                </>
              ) : undefined
            }
          >
            <Button kind="main" icon={<Grid3x3 size={14} aria-hidden="true" />} onClick={onGenerate} disabled={!canGenerate} title={mesh === null ? undefined : "Generate mesh again"}>
              Generate mesh
            </Button>
          </PaneFoot>
        </>
      }
    >
      {/* A mesh being made with these settings says how it is getting on at the foot, once. */}
      <PanelNotes status={meshing && current ? undefined : status} />
      <Group title="Definition">
        {named !== undefined && <TextField help="mesh" label="Name" rename value={named.name} onChange={named.onRename} />}
        {named !== undefined && (!named.chosen || named.deletable) && (
          <PropertyRow name="This mesh">
            {!named.chosen && (
              <Button kind="quiet" onClick={named.onChoose}>
                Use this mesh for runs
              </Button>
            )}
            {named.deletable && (
              <Button kind="quiet" danger onClick={named.onDelete}>
                Delete mesh
              </Button>
            )}
          </PropertyRow>
        )}
        {sizing === undefined ? (
          <QuantityField
            help="mesh"
            label="Global size"
            kind="length"
            positive
            value={size}
            hint="The largest element edge length."
            onChange={(next) => setMesh({ size: next })}
          />
        ) : (
          <SizingFields
            sizing={sizing}
            size={size}
            modelSize={modelSize}
            onChange={(next) => {
              if (next.preset !== sizing.preset) setPresetsChosen((n) => n + 1);
              setMesh({ sizing: next });
            }}
          />
        )}
        <MethodField method={spec.mesh.method ?? "tetrahedra"} chosen={advanced} order={order} onChange={(method) => setMesh({ method })} />
      </Group>
      <Group
        title="Local sizes"
        count={locals.length}
        key={`local-sizes-${fits >= 1}`}
        defaultOpen={locals.length > 0 && fits >= 1}
        help="meshSize"
        hint="A smaller size on faces, edges or bodies; elements grow to the global size away from them. Select faces or edges in the viewer first to give a new local size those. A size on faces or edges may also make the mesh finer in a body that touches them."
      >
        {locals.map((local) => (
          <ReadRow key={local.id} name={local.name} figures>
            {local.size === null ? "No size yet" : `${local.size.value} ${local.size.unit}`} · {localHolds(local)}
          </ReadRow>
        ))}
        <PropertyRow name="Add on">
          <span className="prepare-actions prepare-actions-row prepare-adds">
            {localAdds.map(({ scope, label, short }) => (
              <Button key={scope} kind="quiet" aria-label={label} title={label} onClick={() => onAddLocal(scope)}>
                {short}
              </Button>
            ))}
          </span>
        </PropertyRow>
      </Group>
      <Group title="Advanced" defaultOpen={false}>
        {sizing === undefined && (
          <ReadRow
            name="Sizing"
            help="meshSettings"
            hint="This mesh is sized by its global size alone, as meshes were before fineness and the presets. Use them to size it from the model, with curvature and proximity capture."
            actions={
              <Button kind="quiet" onClick={() => onChange({ ...spec, mesh: withSizing(spec.mesh) })}>
                Use fineness and presets
              </Button>
            }
          >
            Global size alone
          </ReadRow>
        )}
        {onShowSweepable !== undefined && (
          <PropertyRow name="Sweepable bodies" help="meshMethod">
            <Button kind="quiet" onClick={onShowSweepable}>
              Show sweepable bodies
            </Button>
          </PropertyRow>
        )}
        {orderChosen ? (
          <SelectField
            help="mesh"
            label="Element order"
            value={String(order)}
            options={orders.map((o) => ({ value: String(o.order), label: o.label }))}
            hint={orderHint(order)}
            onChange={(value) => setMesh({ order: Number(value) as ElementOrder })}
          />
        ) : (
          <ReadRow name="Element order" help="mesh" hint={orderHint(order)}>
            {orders.find((o) => o.order === order)?.label}
          </ReadRow>
        )}
        {advanced && sizing !== undefined && <AdvancedSizing mesh={spec.mesh} sizing={sizing} chosen={presetsChosen} onChange={setMesh} />}
        {advanced && <AdvancedMethod mesh={spec.mesh} onChange={setMesh} />}
        <RepairField repair={spec.mesh.repair} onChange={(repair) => setMesh({ repair })} />
      </Group>
      {estimate !== null && (
        <GenerateEstimate
          estimate={estimate}
          roomElsewhere
          mesh={
            current && mesh?.status === "ready" && mesh.elementCount !== null && mesh.nodeCount !== null
              ? { elements: mesh.elementCount, nodes: mesh.nodeCount }
              : null
          }
        />
      )}
      {/* A failed mesh's reason is the first note above. */}
      {mesh !== null && mesh.status === "ready" && (
        <Group key={`statistics-${fits >= 2}`} title="Statistics" defaultOpen={fits >= 2}>
          <ReadRow name="Elements" figures>
            {count(mesh.elementCount)}
          </ReadRow>
          <ReadRow name="Nodes" figures>
            {count(mesh.nodeCount)}
          </ReadRow>
          <ReadRow name="Element size" figures>
            {meshSizeText(mesh)}
          </ReadRow>
          <ReadRow name="Order">{orderWords(mesh.order, meshElementTypes(mesh))}</ReadRow>
          <ReadRow name="Local sizes" figures>
            {mesh.local.length === 0 ? "None" : mesh.local.map((l) => `${l.size.value} ${l.size.unit}`).join(", ")}
          </ReadRow>
        </Group>
      )}
      {mesh !== null && mesh.status !== "failed" && ready && mesh.quality !== null && (
        <Group title="Quality" defaultOpen={false}>
          {gate !== null && <ReadRow name="Quality limits">{gate.text}</ReadRow>}
          <Quality quality={mesh.quality} />
        </Group>
      )}
    </FloatingCard>
  );
}

/** What the element order does to the results, behind the row's ? mark. */
function orderHint(order: ElementOrder): string {
  return order === 2
    ? "Edges follow curved faces. Recommended for stresses."
    : "Stiffer than second order: stresses and deflections in bending come out low unless the mesh is much finer.";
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
  // While it holds nothing it takes each click in the viewer, as a support does (M22.31, ADR-415).
  const live = holdsNothing({ kind: "local", item });
  const advanced = levelShown(useMode(), 2);
  const behaviour: LocalSizeBehaviour = item.behaviour ?? "soft";
  // The faces, edges or bodies from a saved selection (M20.10d, ADR-231).
  const scoping =
    item.scope === "vertices"
      ? undefined
      : scopingOf(spec, item.scope, item, (id) => onChange(updateLocalSize(spec, scopeItem(spec, item, id))));
  return (
    <FloatingCard
      className="prepare-card"
      title={`Local size on ${scope.many}`}
      label="Local mesh size"
      icon={<Ruler size={16} />}
      tag="Mesh size"
      names="wrap"
      foot={
        <PaneFoot>
          <Button danger onClick={() => onChange(removeItem(spec, item.id))}>
            Delete local size
          </Button>
        </PaneFoot>
      }
    >
      <PanelNotes status={status} />
      <Group title="Definition">
        <TextField help="mesh" label="Name" rename value={item.name} onChange={(name) => set({ name })} />
        <QuantityField
          help="meshSize"
          label="Size"
          kind="length"
          positive
          value={item.size}
          hint={`The element size on the ${scope.many}, no larger than the global size.${
            item.scope === "faces" || item.scope === "edges" ? ` It may also make the mesh finer in a body that touches the ${scope.many}.` : ""
          }${item.scope === "vertices" ? " A vertex size is soft: elements around the vertex are no larger than it." : ""}`}
          onChange={(size) => set({ size })}
        />
        {(advanced || behaviour === "hard") && item.scope !== "vertices" && (
          <SelectField
            help="meshSize"
            label="Behaviour"
            value={behaviour}
            disabled={!advanced}
            options={[
              { value: "soft", label: "Soft" },
              { value: "hard", label: "Hard" },
            ]}
            hint={
              behaviour === "soft"
                ? "The largest size there: curvature and proximity capture may make it finer."
                : item.scope === "faces"
                  ? "Exactly this size there, whatever curvature asks. On a face with small holes each hole's rim can come down to three elements: give the holes their own edge size."
                  : "Exactly this size there, whatever curvature asks."
            }
            onChange={(value) => set({ behaviour: value as LocalSizeBehaviour })}
          />
        )}
      </Group>
      <Group title="Scope">
        {item.scope === "faces" && <FacesField faces={item.tags} selection={selection} onChange={(tags) => set({ tags })} scoping={scoping} live={live} />}
        {item.scope === "edges" &&
          (edgesAvailable ? (
            <TagsField tags={item.tags} selection={edgeSelection} onChange={(tags) => set({ tags })} noun={scope} scoping={scoping} live={live} />
          ) : (
            <Notice kind="error" role="note">
              This geometry was imported before edges could be picked. Upload the STEP file again to size its edges.
            </Notice>
          ))}
        {item.scope === "bodies" && <BodiesField bodies={spec.bodies} tags={item.tags} onChange={(tags) => set({ tags })} scoping={scoping} />}
        {item.scope === "vertices" && <VerticesField points={item.points ?? []} picked={pickedPoints} onChange={(points) => set({ points })} live={live} />}
      </Group>
    </FloatingCard>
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
  live = false,
}: {
  points: readonly AxisPoint[];
  picked: readonly AxisPoint[];
  onChange: (points: AxisPoint[]) => void;
  /** The user guide's topic of its help link. */
  help?: HelpTopic;
  /** Whether the item holds nothing yet and takes each click in the viewer as it is made (M22.21). */
  live?: boolean;
}) {
  if (live && points.length === 0 && picked.length === 0) {
    return (
      <PropertyRow name="Vertices" help={help} hint="Each vertex clicked in the viewer is added; a second click takes it out again.">
        <span className="ui-row-text ui-row-muted">Click the vertices</span>
      </PropertyRow>
    );
  }
  return (
    <PropertyRow
      name="Vertices"
      help={help}
      hint="None yet. Click vertices in the viewer (the Vertex filter, 4), then use them here."
      under={
        <div className="ui-row-under">
          <Button kind="quiet" disabled={picked.length === 0} onClick={() => onChange(picked.map((p) => ({ ...p })))}>
            {picked.length < 2 ? "Use the selected vertex" : `Use the ${picked.length} selected vertices`}
          </Button>
          <Button kind="quiet" disabled={points.length === 0} onClick={() => onChange([])}>
            Remove all vertices
          </Button>
        </div>
      }
    >
      {points.length === 0 ? (
        <span className="ui-row-text ui-row-muted">None yet</span>
      ) : (
        <ul className="prepare-list ui-figures">
          {points.map((p, k) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: points have no id; their order is the list's.
            <li key={k}>{pointText(p)}</li>
          ))}
        </ul>
      )}
    </PropertyRow>
  );
}
