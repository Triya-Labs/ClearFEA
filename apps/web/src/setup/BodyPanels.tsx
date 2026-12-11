// SPDX-License-Identifier: AGPL-3.0-or-later
// The bodies of the setup (M4.1, ADR-058): every body of the geometry by its part name, each made
// of one material picked from the simulation's materials. Opening a body selects its faces in the
// viewer, so the user can see which part it is. The body list (SPEC 3.3; M20.10e, ADR-222) adds
// each body's own name (F2), its colour in the viewer, its volume, mass, centre and box, and a
// button that shows it alone.

import type { SimulationSpec, TopologyBody } from "@clearfea/spec";
import { useId, useState } from "react";
import { type SizeUnits, useSizeUnits } from "../units/sizes";
import { boxOfFaces } from "../viewer/massProperties";
import { HelpLink, WithHelp } from "./help";
import { Notes } from "./ItemPanels";
import { assignMaterial, bodyItem, colourBody, densityOf, type ItemStatus, renameBody } from "./spec";

/** The viewer's own grey, for a body the setup gives no colour (ModelView's face colour). */
export const BODY_GREY = "#b8c0c8";

/** A body's mass in the project's unit, or why it has none. */
function massText(spec: SimulationSpec, body: TopologyBody, units: SizeUnits): string {
  const density = densityOf(spec, body.tag);
  if (density !== null) return units.mass(density * body.volume);
  const material = spec.bodies.find((b) => b.tag === body.tag)?.material ?? null;
  return material === null ? "Pick a material" : "Its material has no density";
}

function MaterialSelect({
  spec,
  tag,
  label,
  id,
  onChange,
}: {
  spec: SimulationSpec;
  tag: number;
  /** The body's label, for the accessible name of the list. */
  label: string;
  id: string;
  onChange: (spec: SimulationSpec) => void;
}) {
  const material = spec.bodies.find((b) => b.tag === tag)?.material ?? null;
  return (
    <select
      id={id}
      aria-label={`Material of ${label}`}
      value={material ?? ""}
      disabled={spec.materials.length === 0}
      onChange={(event) => onChange(assignMaterial(spec, tag, event.target.value === "" ? null : event.target.value))}
    >
      <option value="">{spec.materials.length === 0 ? "No materials yet" : "Pick a material"}</option>
      {spec.materials.map((m) => (
        <option key={m.id} value={m.id}>
          {m.name}
        </option>
      ))}
    </select>
  );
}

/** The list and its help link side by side (SPEC 13.7). */
function MaterialChoice(props: Parameters<typeof MaterialSelect>[0]) {
  return (
    <span className="material-choice">
      <MaterialSelect {...props} />
      <HelpLink topic="bodies" label={`Material of ${props.label}`} />
    </span>
  );
}

export function BodiesPanel({
  spec,
  labels,
  topology,
  status,
  onChange,
  onOpen,
}: {
  spec: SimulationSpec;
  labels: ReadonlyMap<number, string>;
  /** The geometry's bodies, for their volume (M20.10e). */
  topology: readonly TopologyBody[];
  status: ItemStatus | undefined;
  onChange: (spec: SimulationSpec) => void;
  /** Opens a tree item: a body, or Materials. */
  onOpen: (item: string) => void;
}) {
  const units = useSizeUnits();
  return (
    <section className="setup-panel" aria-label="Bodies">
      <h2 className="pane-title">Bodies</h2>
      <Notes status={status} />
      <p className="field-hint">
        Each body is made of one material; its mass comes from the material's density.
        {spec.materials.length === 0 && " Add materials under Materials first."} Open a body to rename it, colour it or
        see it selected in the viewer.
      </p>
      <table className="setup-bodies-table">
        <thead>
          <tr>
            <th scope="col">Body</th>
            <th scope="col">Material</th>
            <th scope="col">Volume</th>
            <th scope="col">Mass</th>
          </tr>
        </thead>
        <tbody>
          {spec.bodies.map((body) => {
            const label = labels.get(body.tag) ?? `Body ${body.tag}`;
            const record = topology.find((b) => b.tag === body.tag);
            return (
              <tr key={body.tag}>
                <th scope="row">
                  <span className="body-swatch" style={{ background: body.colour ?? BODY_GREY }} aria-hidden="true" />{" "}
                  <button type="button" className="link-button" onClick={() => onOpen(bodyItem(body.tag))}>
                    {label}
                  </button>
                </th>
                <td>
                  <MaterialChoice spec={spec} tag={body.tag} label={label} id={`body-material-${body.tag}`} onChange={onChange} />
                </td>
                <td className="setup-bodies-number">{record === undefined ? "" : units.volume(record.volume)}</td>
                <td className="setup-bodies-number">{record === undefined ? "" : massText(spec, record, units)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {spec.materials.length === 0 && (
        <div className="field-actions">
          <button type="button" onClick={() => onOpen("materials")}>
            Open Materials
          </button>
        </div>
      )}
    </section>
  );
}

/** The body's own name (F2 types over it): empty goes back to the file's name. */
function NameField({ value, fallback, onChange }: { value: string; fallback: string; onChange: (name: string) => void }) {
  const [text, setText] = useState(value);
  const id = useId();
  return (
    <WithHelp topic="bodies" label="Name">
    <div className="field">
      <label htmlFor={id}>Name</label>
      <input
        id={id}
        value={text}
        maxLength={100}
        placeholder={fallback}
        data-rename=""
        onChange={(event) => {
          setText(event.target.value);
          onChange(event.target.value);
        }}
      />
      <span className="field-hint">
        Shown in the tree, the viewer and the report. Clear it to go back to {`"${fallback}"`}.
      </span>
    </div>
    </WithHelp>
  );
}

export function BodyPanel({
  spec,
  body,
  label,
  boxes,
  status,
  onChange,
  onOpen,
  onIsolate,
}: {
  spec: SimulationSpec;
  /** The body as topology.json gives it: its part name, faces, volume and centre. */
  body: TopologyBody;
  label: string;
  /** Each face's box from topology.json, for the body's box. */
  boxes: ReadonlyMap<number, readonly number[]>;
  status: ItemStatus | undefined;
  onChange: (spec: SimulationSpec) => void;
  onOpen: (item: string) => void;
  /** Shows this body alone in the viewer; null when the geometry has one body. */
  onIsolate: (() => void) | null;
}) {
  const units = useSizeUnits();
  const tag = body.tag;
  const assignment = spec.bodies.find((b) => b.tag === tag);
  const material = assignment?.material ?? null;
  const colour = assignment?.colour ?? null;
  const id = `body-material-${tag}`;
  const colourId = useId();
  const box = boxOfFaces(body.faces, boxes);
  const centre = body.fingerprint?.centre;
  const faces = body.faces.length;
  return (
    <section className="setup-panel" aria-label="Body">
      <h2 className="pane-title">{label}</h2>
      <Notes status={status} />
      <NameField
        value={assignment?.name ?? body.name ?? ""}
        fallback={body.name ?? `Body ${tag}`}
        onChange={(name) => onChange(renameBody(spec, tag, name, body.name))}
      />
      <WithHelp topic="bodies" label="Colour in the viewer">
      <div className="field">
        <label htmlFor={colourId}>Colour in the viewer</label>
        <span className="body-colour">
          <input
            id={colourId}
            type="color"
            value={colour ?? BODY_GREY}
            onChange={(event) => onChange(colourBody(spec, tag, event.target.value))}
          />
          {colour !== null && (
            <button type="button" className="link-button" onClick={() => onChange(colourBody(spec, tag, null))}>
              Back to grey
            </button>
          )}
        </span>
      </div>
      </WithHelp>
      <div className="field">
        <label htmlFor={id}>Material</label>
        <MaterialChoice spec={spec} tag={tag} label={label} id={id} onChange={onChange} />
        <span className="field-hint">
          {spec.materials.length === 0
            ? "Add a material under Materials, then pick it here."
            : "One material per body. Add more under Materials."}
        </span>
      </div>
      <dl className="geometry-facts" aria-label="Sizes of the body">
        <dt>Name in the file</dt>
        <dd>{body.name ?? "None given"}</dd>
        <dt>Faces</dt>
        <dd>{faces}, selected in the viewer</dd>
        <dt>Volume</dt>
        <dd>{units.volume(body.volume)}</dd>
        <dt>Mass</dt>
        <dd>{massText(spec, body, units)}</dd>
        <dt>Centre of mass</dt>
        <dd>
          {centre === undefined
            ? "Upload the STEP file again for it here, or open Mass properties"
            : units.point(centre)}
        </dd>
        {box !== null && (
          <>
            <dt>Box</dt>
            <dd>
              {units.box(box)}, {units.corners(box)}
            </dd>
          </>
        )}
      </dl>
      <div className="field-actions">
        {onIsolate !== null && (
          <button type="button" onClick={onIsolate}>
            Isolate in the viewer
          </button>
        )}
        {material !== null && (
          <button type="button" onClick={() => onOpen(material)}>
            Open the material
          </button>
        )}
        <button type="button" onClick={() => onOpen("bodies")}>
          All bodies
        </button>
      </div>
    </section>
  );
}
