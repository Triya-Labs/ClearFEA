// SPDX-License-Identifier: AGPL-3.0-or-later
// The bodies of the setup (M4.1, ADR-058): every body of the geometry by its part name, each made
// of one material picked from the simulation's materials. Opening a body selects its faces in the
// viewer, so the user can see which part it is. The body list (SPEC 3.3; M20.10e, ADR-222) adds
// each body's own name (F2), its colour in the viewer, its volume, mass, centre and box, and a
// button that shows it alone.

import { Box, Boxes } from "lucide-react";
import type { SimulationSpec, TopologyBody } from "@clearfea/spec";
import { useId, useState } from "react";
import { type SizeUnits, useSizeUnits } from "../units/sizes";
import { boxOfFaces } from "../viewer/massProperties";
import { PanelNotes, roomy } from "../geometry/parts";
import { Button, FloatingCard, Group, HelpMark, PaneFoot, PropertyRow, ReadRow } from "../ui";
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
      className="ui-select"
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
    <FloatingCard
      className="prepare-card"
      title="Bodies"
      icon={<Boxes size={16} />}
      help="bodies"
      hint={
        <>
          Each body is made of one material; its mass comes from the material's density.
          {spec.materials.length === 0 && " Add materials under Materials first."} Open a body to rename it, colour it or see it
          selected in the viewer.
        </>
      }
      foot={
        spec.materials.length === 0 ? (
          <PaneFoot>
            <Button onClick={() => onOpen("materials")}>Open Materials</Button>
          </PaneFoot>
        ) : undefined
      }
    >
      <PanelNotes status={status} />
      <Group title="Bodies" count={spec.bodies.length}>
        <div className="prepare-table">
          {/* Each name has the row's whole width, over its material and its numbers (M22.36): beside
              them, a long name pushed the mass out of the panel. */}
          <table className="ui-table ui-table-stacked prepare-bodies">
            <thead>
              <tr>
                <th scope="col" aria-label="Body" />
                <th scope="col">
                  <span className="prepare-actions">
                    Material
                    <HelpMark topic="bodies" label="Material" />
                  </span>
                </th>
                <th scope="col" className="ui-table-number">
                  Volume
                </th>
                <th scope="col" className="ui-table-number">
                  Mass
                </th>
              </tr>
            </thead>
            <tbody>
              {spec.bodies.map((body) => {
                const label = labels.get(body.tag) ?? `Body ${body.tag}`;
                const record = topology.find((b) => b.tag === body.tag);
                return (
                  <tr key={body.tag}>
                    <th scope="row">
                      <span className="prepare-actions">
                        <span className="prepare-swatch" style={{ background: body.colour ?? BODY_GREY }} aria-hidden="true" />
                        <Button kind="quiet" onClick={() => onOpen(bodyItem(body.tag))}>
                          {label}
                        </Button>
                      </span>
                    </th>
                    <td>
                      <MaterialSelect spec={spec} tag={body.tag} label={label} id={`body-material-${body.tag}`} onChange={onChange} />
                    </td>
                    <td className="ui-table-number">{record === undefined ? "" : units.volume(record.volume)}</td>
                    <td className="ui-table-number">{record === undefined ? "" : massText(spec, record, units)}</td>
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

/** The body's own name (F2 types over it): empty goes back to the file's name. */
function NameField({ value, fallback, onChange }: { value: string; fallback: string; onChange: (name: string) => void }) {
  const [text, setText] = useState(value);
  const id = useId();
  return (
    <PropertyRow
      name="Name"
      htmlFor={id}
      help="bodies"
      hintId={`${id}-hint`}
      hint={<>Shown in the tree, the viewer and the report. Clear it to go back to {`"${fallback}"`}.</>}
    >
      <input
        id={id}
        className="ui-input"
        value={text}
        maxLength={100}
        placeholder={fallback}
        data-rename=""
        aria-describedby={`${id}-hint`}
        onChange={(event) => {
          setText(event.target.value);
          onChange(event.target.value);
        }}
      />
    </PropertyRow>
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
  onSuppress = null,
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
  /** Opens the Suppress body step on this body (M22.36); null when the geometry has one body. */
  onSuppress?: (() => void) | null;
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
    <FloatingCard
      className="prepare-card"
      title={label}
      label="Body"
      icon={<Box size={16} />}
      tag="Body"
      names="wrap"
      foot={
        <PaneFoot>
          <Button onClick={() => onOpen("bodies")}>All bodies</Button>
          {material !== null && <Button onClick={() => onOpen(material)}>Open the material</Button>}
          {onIsolate !== null && <Button onClick={onIsolate}>Isolate in the viewer</Button>}
          {onSuppress !== null && <Button onClick={onSuppress}>Suppress body</Button>}
        </PaneFoot>
      }
    >
      <PanelNotes status={status} />
      <Group title="Definition">
        <NameField
          value={assignment?.name ?? body.name ?? ""}
          fallback={body.name ?? `Body ${tag}`}
          onChange={(name) => onChange(renameBody(spec, tag, name, body.name))}
        />
        <PropertyRow
          name="Material"
          htmlFor={id}
          help="bodies"
          hint={
            spec.materials.length === 0 ? "Add a material under Materials, then pick it here." : "One material per body. Add more under Materials."
          }
        >
          <MaterialSelect spec={spec} tag={tag} label={label} id={id} onChange={onChange} />
        </PropertyRow>
        <PropertyRow name="Colour in the viewer" htmlFor={colourId} help="bodies">
          <span className="prepare-actions prepare-actions-row">
            <input
              id={colourId}
              type="color"
              className="prepare-colour"
              value={colour ?? BODY_GREY}
              onChange={(event) => onChange(colourBody(spec, tag, event.target.value))}
            />
            {colour !== null && (
              <Button kind="quiet" onClick={() => onChange(colourBody(spec, tag, null))}>
                Back to grey
              </Button>
            )}
          </span>
        </PropertyRow>
      </Group>
      <section className="prepare-contents" aria-label="Sizes of the body">
        <Group title="Sizes" defaultOpen={roomy()}>
          <ReadRow name="Name in the file">{body.name ?? "None given"}</ReadRow>
          <ReadRow name="Faces" figures>
            {faces}, selected in the viewer
          </ReadRow>
          <ReadRow name="Volume" figures>
            {units.volume(body.volume)}
          </ReadRow>
          <ReadRow name="Mass" figures>
            {massText(spec, body, units)}
          </ReadRow>
          <ReadRow name="Centre of mass" figures>
            {centre === undefined ? "Upload the STEP file again for it here, or open Mass properties" : units.point(centre, Math.cbrt(body.volume))}
          </ReadRow>
          {box !== null && (
            <ReadRow name="Box" figures>
              {units.box(box)}, {units.corners(box)}
            </ReadRow>
          )}
        </Group>
      </section>
    </FloatingCard>
  );
}
