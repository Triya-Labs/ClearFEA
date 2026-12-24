// SPDX-License-Identifier: AGPL-3.0-or-later
// The panels of the Mesh tab's Size and Method groups beside the local sizes (SPEC 4.2, 4.10,
// 13.3; M20.10f, ADR-237): edge divisions, sphere and box regions of influence (drawn in the
// viewer while open), gap refinement, a method per body with its source and target, and the
// list of sweepable bodies. Each item belongs to a named mesh; its edits are the panel's draft
// until stored (ADR-204).

import { Columns2, Cylinder, Globe, Shapes, SplitSquareHorizontal } from "lucide-react";
import type {
  AxisPoint,
  BodyMeshMethod,
  BodyMethod,
  EdgeDivisions,
  GapRefinement,
  MeshBody,
  MeshRegion,
  Quantity,
  SimulationSpec,
  Topology,
  TopologyBody,
} from "@clearfea/spec";
import { useEffect, useState } from "react";
import { Lines, PanelNotes } from "../geometry/parts";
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
  RowText,
  SelectField,
  TagsField,
  TextField,
} from "../ui";
import { fromSi, toSi } from "../units/convert";
import type { RegionDrawn } from "../viewer/ModelView";
import { useSizeUnits } from "../units/sizes";
import { useSystemUnit } from "../units/system";
import { sweptWords, updateControl } from "./meshControls";
import { holdsNothing } from "./picks";
import { type ItemStatus, removeItem } from "./spec";

type Common = {
  spec: SimulationSpec;
  status: ItemStatus | undefined;
  onChange: (spec: SimulationSpec) => void;
};

function Remove({ spec, id, label, onChange }: { spec: SimulationSpec; id: string; label: string; onChange: (spec: SimulationSpec) => void }) {
  return (
    <PaneFoot>
      <Button danger onClick={() => onChange(removeItem(spec, id))}>
        {label}
      </Button>
    </PaneFoot>
  );
}

/** Edge divisions (SPEC 4.2, L2): a fixed number of elements along each edge. */
export function DivisionsPanel({
  spec,
  item,
  status,
  edgeSelection,
  edgesAvailable,
  onChange,
}: Common & { item: EdgeDivisions; edgeSelection: ReadonlySet<number>; edgesAvailable: boolean }) {
  const set = (changes: Partial<EdgeDivisions>) => onChange(updateControl(spec, { kind: "divisions", item: { ...item, ...changes } }));
  return (
    <FloatingCard
      className="prepare-card"
      title={item.name}
      label="Edge divisions"
      icon={<SplitSquareHorizontal size={16} />}
      tag="Edge divisions"
      names="wrap"
      foot={<Remove spec={spec} id={item.id} label="Delete edge divisions" onChange={onChange} />}
    >
      <PanelNotes status={status} />
      <Group title="Definition">
        <TextField help="meshSize" label="Name" rename value={item.name} onChange={(name) => set({ name })} />
        <NumberField
          help="meshSize"
          label="Elements along each edge"
          whole
          value={item.count}
          within={{ min: 1, max: 1000 }}
          hint="The mesh around grows from the edge's element length to the global size. On the edge that links a swept body's two ends it sets the number of layers."
          onChange={(count) => set({ count })}
        />
      </Group>
      <Group title="Scope">
        {edgesAvailable ? (
          <TagsField
            tags={item.tags}
            selection={edgeSelection}
            onChange={(tags) => set({ tags })}
            noun={{ label: "Edges", one: "edge", many: "edges" }}
            live={holdsNothing({ kind: "divisions", item })}
          />
        ) : (
          <Lines>
            <Notice kind="error">This geometry was imported before edges could be picked. Upload the STEP file again to divide its edges.</Notice>
          </Lines>
        )}
      </Group>
    </FloatingCard>
  );
}

const AXES = ["x", "y", "z"] as const;

/** A point in metres, or null while a coordinate is missing or not a length. */
export function pointInMetres(point: AxisPoint | undefined): [number, number, number] | null {
  if (point === undefined) return null;
  const out: number[] = [];
  for (const axis of AXES) {
    const q = point[axis];
    if (q === null) return null;
    try {
      out.push(toSi(q.value, q.unit, "length"));
    } catch {
      return null;
    }
  }
  return out as [number, number, number];
}

/** What a region draws in the viewer, in metres: a sphere's centre and radius, or a box's centre and lengths. */
export type RegionShape = RegionDrawn;

/** A region as the viewer draws it, or null while it lacks a centre or its size along an axis. */
export function regionShape(region: MeshRegion): RegionShape | null {
  const centre = pointInMetres(region.centre);
  if (centre === null) return null;
  if (region.shape === "sphere") {
    const r = region.radius;
    if (r == null) return null;
    const radius = toSi(r.value, r.unit, "length");
    return radius > 0 ? { shape: "sphere", centre, radius } : null;
  }
  const extents = pointInMetres(region.extents);
  return extents === null || extents.some((e) => e <= 0) ? null : { shape: "box", centre, extents };
}

/**
 * A sphere or box of influence (SPEC 4.2, L2): a size inside a region placed in the viewer. While
 * the panel is open the viewer draws the region; its centre can be put at what is selected.
 */
export function RegionPanel({
  spec,
  item,
  status,
  selectionCentre,
  onChange,
  onShape,
}: Common & {
  item: MeshRegion;
  /** The centre of what the viewer has selected, in metres, or null with nothing selected. */
  selectionCentre: readonly number[] | null;
  /** The region to draw in the viewer, or null. */
  onShape: (shape: RegionShape | null) => void;
}) {
  const unit = useSystemUnit("length");
  const set = (changes: Partial<MeshRegion>) => onChange(updateControl(spec, { kind: "region", item: { ...item, ...changes } }));
  const shape = regionShape(item);
  const key = shape === null ? null : JSON.stringify(shape);
  useEffect(() => {
    onShape(key === null ? null : (JSON.parse(key) as RegionShape));
  }, [key, onShape]);
  useEffect(() => () => onShape(null), [onShape]);
  const sphere = item.shape === "sphere";
  // The centre's fields start again when it is put at the selection, and only then: drawn again at a
  // value typed into one, the field would lose the keyboard after the first digit.
  const [centred, setCentred] = useState(0);
  const atSelection = () => {
    if (selectionCentre === null) return;
    setCentred((n) => n + 1);
    const q = (v: number): Quantity => ({ value: Number(fromSi(v, unit, "length").toPrecision(6)), unit });
    set({ centre: { x: q(selectionCentre[0] ?? 0), y: q(selectionCentre[1] ?? 0), z: q(selectionCentre[2] ?? 0) } });
  };
  return (
    <FloatingCard
      className="prepare-card"
      title={item.name}
      label={sphere ? "Sphere of influence" : "Box of influence"}
      icon={<Globe size={16} />}
      tag={sphere ? "Sphere of influence" : "Box of influence"}
      names="wrap"
      help="meshSize"
      hint={shape === null ? "The viewer draws the region once its centre and size are entered." : "The viewer draws the region in orange."}
      foot={<Remove spec={spec} id={item.id} label={sphere ? "Delete sphere" : "Delete box"} onChange={onChange} />}
    >
      <PanelNotes status={status} />
      <Group title="Definition">
        <TextField help="meshSize" label="Name" rename value={item.name} onChange={(name) => set({ name })} />
        <QuantityField
          help="meshSize"
          label="Element size inside"
          kind="length"
          positive
          value={item.size}
          hint="Elements inside the region are no larger than this; outside it they grow to the global size."
          onChange={(size) => set({ size })}
        />
        {sphere && (
          <QuantityField
            help="meshSize"
            label="Radius"
            kind="length"
            positive
            value={item.radius ?? null}
            onChange={(radius) => set({ radius })}
          />
        )}
      </Group>
      <Group
        key={centred}
        title="Centre"
        help="meshSize"
        hint="In global coordinates. Select faces, edges, vertices or bodies, then centre the region on them."
        action={
          <Button kind="quiet" disabled={selectionCentre === null} onClick={atSelection}>
            Centre on the selection
          </Button>
        }
      >
        {AXES.map((axis) => (
          <QuantityField
            key={axis}
            help="meshSize"
            label={`Centre ${axis}`}
            kind="length"
            value={item.centre[axis]}
            onChange={(value) => set({ centre: { ...item.centre, [axis]: value } })}
          />
        ))}
      </Group>
      {!sphere && (
        <Group title="Size along the axes">
          {AXES.map((axis) => (
            <QuantityField
              key={axis}
              help="meshSize"
              label={`Length in ${axis}`}
              kind="length"
              positive
              value={item.extents?.[axis] ?? null}
              onChange={(value) => set({ extents: { ...(item.extents ?? { x: null, y: null, z: null }), [axis]: value } })}
            />
          ))}
        </Group>
      )}
    </FloatingCard>
  );
}

/** Gap refinement (SPEC 4.2, L2): elements across the gap between two faces of a body. */
export function GapPanel({ spec, item, status, selection, onChange }: Common & { item: GapRefinement; selection: ReadonlySet<number> }) {
  const set = (changes: Partial<GapRefinement>) => onChange(updateControl(spec, { kind: "gap", item: { ...item, ...changes } }));
  const picked = [...selection].sort((a, b) => a - b);
  return (
    <FloatingCard
      className="prepare-card"
      title={item.name}
      label="Gap refinement"
      icon={<Columns2 size={16} />}
      tag="Gap refinement"
      names="wrap"
      foot={<Remove spec={spec} id={item.id} label="Delete gap refinement" onChange={onChange} />}
    >
      <PanelNotes status={status} />
      <Group title="Definition">
        <TextField help="meshSize" label="Name" rename value={item.name} onChange={(name) => set({ name })} />
        <NumberField
          help="meshSize"
          label="Elements across the gap"
          whole
          value={item.cellsAcross}
          within={{ min: 1, max: 10 }}
          hint="It may also make the mesh finer in a body that touches the two faces."
          onChange={(value) => set({ cellsAcross: value ?? 3 })}
        />
      </Group>
      <Group title="Scope" hint="The two faces across the gap.">
        <FacesField
          faces={item.faces}
          selection={new Set(picked.slice(0, 2))}
          onChange={(faces) => set({ faces: faces.slice(0, 2) as GapRefinement["faces"] })}
          live={holdsNothing({ kind: "gap", item })}
        />
        {picked.length > 2 && (
          <Lines>
            <Notice kind="info">Only the first two selected are used.</Notice>
          </Lines>
        )}
      </Group>
    </FloatingCard>
  );
}

const SWEEP_CLASS_NAMES: Record<NonNullable<TopologyBody["sweep"]>["class"], string> = {
  one_to_one: "One-to-one",
  stacked: "Stacked",
  revolve: "Revolve",
  blocks: "Blocks",
  none: "None",
};

/**
 * A body's sweep class in words, with why it has none (SPEC 4.10). Every class's sweep is built:
 * one-to-one, stacked and revolved (M20.8a, M20.8b) and blocks (M20.8c), which the mesh's Blocks
 * setting may turn off.
 */
export function sweepText(body: Pick<TopologyBody, "sweep">): { class: string; text: string; faces: number[] } {
  const sweep = body.sweep;
  if (sweep === undefined) {
    return { class: "Not known", text: "This geometry was imported before sweep classes were worked out. Upload the file again to see it.", faces: [] };
  }
  const name = SWEEP_CLASS_NAMES[sweep.class];
  const summary = capital(sweep.summary);
  if (sweep.class === "none") return { class: name, text: capital(sweep.reason?.text ?? sweep.summary), faces: sweep.reason?.faces ?? [] };
  if (sweep.class === "blocks") {
    return {
      class: name,
      text: `${summary}: can get 20-node hexahedra in blocks, each swept along its own axis, while the mesh's Blocks setting is on.`,
      faces: [],
    };
  }
  return { class: name, text: `${summary}: can get 20-node hexahedra.`, faces: [] };
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A body's sweep in one line: its class, unless the text already starts with it. */
export function sweepLine(sweep: { class: string; text: string }): string {
  return sweep.text.toLowerCase().startsWith(sweep.class.toLowerCase()) ? sweep.text : `${sweep.class}. ${sweep.text}`;
}

const BODY_METHOD_NAMES: Record<BodyMethod, string> = { tetrahedra: "Tetrahedra", swept: "Swept hexahedra" };

/**
 * A method for some bodies (SPEC 4.2, 4.10's per-body override, L2), and for a sweep of one body
 * its source and target faces (Source and target, L2).
 */
export function BodyMethodPanel({
  spec,
  item,
  status,
  selection,
  topology,
  bodyLabels,
  onChange,
}: Common & {
  item: BodyMeshMethod;
  selection: ReadonlySet<number>;
  topology: Pick<Topology, "bodies">;
  bodyLabels: ReadonlyMap<number, string>;
}) {
  const set = (changes: Partial<BodyMeshMethod>) => {
    const next: BodyMeshMethod = { ...item, ...changes };
    if (next.method === "tetrahedra") {
      delete next.source;
      delete next.target;
    }
    onChange(updateControl(spec, { kind: "method", item: next }));
  };
  const one = item.tags.length === 1 ? topology.bodies.find((b) => b.tag === item.tags[0]) : undefined;
  const picked = [...selection].sort((a, b) => a - b);
  const face = picked.length === 1 ? picked[0] : undefined;
  const onBody = face !== undefined && (one?.faces.includes(face) ?? false);
  const endField = (which: "source" | "target", label: string) => {
    const value = item[which] ?? null;
    return (
      <PropertyRow
        name={label}
        under={
          <div className="ui-row-under">
            <Button kind="quiet" disabled={!onBody || face === value} onClick={() => set({ [which]: face })}>
              Use the selected face
            </Button>
            <Button kind="quiet" disabled={value === null} onClick={() => set({ [which]: null })}>
              Let the analysis find it
            </Button>
          </div>
        }
      >
        <RowText muted={value === null}>{value === null ? "Found by the sweep analysis" : `Face ${value}`}</RowText>
      </PropertyRow>
    );
  };
  return (
    <FloatingCard
      className="prepare-card"
      title={item.name}
      label="Mesh method"
      icon={<Shapes size={16} />}
      tag="Mesh method"
      names="wrap"
      foot={<Remove spec={spec} id={item.id} label="Delete mesh method" onChange={onChange} />}
    >
      <PanelNotes status={status} />
      <Group title="Definition">
        <TextField help="meshMethod" label="Name" rename value={item.name} onChange={(name) => set({ name })} />
        <SelectField
          help="meshMethod"
          label="Method"
          value={item.method}
          options={(Object.keys(BODY_METHOD_NAMES) as BodyMethod[]).map((m) => ({ value: m, label: BODY_METHOD_NAMES[m] }))}
          hint={
            item.method === "tetrahedra"
              ? "Keeps these bodies out of the sweep, whatever the mesh's method."
              : "Asks for swept 20-node hexahedra whatever the mesh's method. A body that cannot be swept gets tetrahedra, and the mesh's summary says why."
          }
          onChange={(method) => set({ method: method as BodyMethod })}
        />
      </Group>
      <Group title="Scope">
        <BodiesField bodies={spec.bodies} tags={item.tags} onChange={(tags) => set({ tags })} />
      </Group>
      {item.tags.length > 0 && (
        <Group title="Sweep classes" count={item.tags.length}>
          <ul className="prepare-list" aria-label="Sweep classes">
            {item.tags.map((tag) => {
              const body = topology.bodies.find((b) => b.tag === tag);
              const sweep = body === undefined ? null : sweepText(body);
              return (
                <li key={tag}>
                  <span>
                    <strong>{bodyLabels.get(tag) ?? `Body ${tag}`}</strong>: {sweep === null ? "not in this preparation" : sweepLine(sweep)}
                  </span>
                </li>
              );
            })}
          </ul>
        </Group>
      )}
      {item.method === "swept" && (
        <Group
          title="Source and target"
          help="meshMethod"
          hint={
            one === undefined ? (
              "A source and a target belong to the sweep of one body. Give this method one body to pick them."
            ) : (
              <>
                Select one face of {bodyLabels.get(one.tag) ?? `body ${one.tag}`} in the viewer. A picked face must be one of the end
                faces the sweep analysis finds (a one-to-one body's two ends, a stacked body's caps, a part turn's two plane ends; a full
                turn has none), and picking one end makes the other side the target; otherwise the body gets tetrahedra with the
                reason.
              </>
            )
          }
        >
          {one === undefined ? (
            <ReadRow name="Source and target" muted>
              One body only
            </ReadRow>
          ) : (
            <>
              {endField("source", "Source face")}
              {endField("target", "Target face")}
            </>
          )}
        </Group>
      )}
    </FloatingCard>
  );
}

/**
 * Sweepable bodies (SPEC 4.2, 4.10, L1): each body of the preparation with its sweep class, or
 * why it has none and the faces in the way; with a mesh made, what each body got.
 */
export function SweepableBodiesPanel({
  topology,
  bodyLabels,
  meshBodies,
  onShowFaces,
}: {
  topology: Pick<Topology, "bodies">;
  bodyLabels: ReadonlyMap<number, string>;
  /** What each body got in the mesh shown, or null without one (meshes made before M20.8a have none). */
  meshBodies: readonly MeshBody[] | null;
  /** Selects faces in the viewer: a body's faces in the way. */
  onShowFaces: (faces: number[]) => void;
}) {
  const units = useSizeUnits();
  const got = new Map((meshBodies ?? []).map((b) => [b.tag, b] as const));
  return (
    <FloatingCard
      className="prepare-card"
      title="Sweepable bodies"
      icon={<Cylinder size={16} />}
      help="meshMethod"
      hint={
        <>
          A body is all hexahedra or none: one that can be swept from one end face to the other, through the levels of a stack,
          round an axis, or in blocks cut at its inside corners can get 20-node hexahedra with the Automatic method or a swept
          method; every other body gets tetrahedra, and the mesh says which each got and why. Blocks can be turned off in the
          mesh's settings, under Advanced.
        </>
      }
    >
      <Group title="Bodies" count={topology.bodies.length}>
        <div className="prepare-table">
          <table className="ui-table" aria-label="Bodies and their sweep classes">
            <thead>
              <tr>
                <th scope="col">Body</th>
                <th scope="col" className="ui-table-number">
                  Volume
                </th>
                <th scope="col">Sweep class</th>
                {meshBodies !== null && <th scope="col">In the mesh</th>}
              </tr>
            </thead>
            <tbody>
            {topology.bodies.map((body) => {
              const sweep = sweepText(body);
              const mesh = got.get(body.tag);
              return (
                <tr key={body.tag}>
                  <th scope="row">{bodyLabels.get(body.tag) ?? `Body ${body.tag}`}</th>
                  <td className="ui-table-number">{units.volume(body.volume)}</td>
                  <td>
                    {sweep.class}
                    <div className="prepare-detail">
                      {sweep.text}
                      {sweep.faces.length > 0 && (
                        <>
                          {" "}
                          <Button kind="quiet" onClick={() => onShowFaces(sweep.faces)}>
                            Show the {sweep.faces.length === 1 ? "face" : `${sweep.faces.length} faces`} in the way
                          </Button>
                        </>
                      )}
                    </div>
                  </td>
                  {meshBodies !== null && (
                    <td>
                      {mesh === undefined
                        ? "–"
                        : `${mesh.elements.toLocaleString("en-US")} ${mesh.element === "C3D20" ? "hexahedra" : "tetrahedra"}${mesh.sweep ? ` (${sweptWords(mesh.sweep).toLowerCase()})` : ""}${mesh.reason ? `: ${mesh.reason.text}` : ""}`}
                    </td>
                  )}
                </tr>
              );
            })}
            </tbody>
          </table>
        </div>
      </Group>
    </FloatingCard>
  );
}
