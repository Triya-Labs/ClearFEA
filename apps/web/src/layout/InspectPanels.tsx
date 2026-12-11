// SPDX-License-Identifier: AGPL-3.0-or-later
// The Geometry / Inspect panels the viewer opens over the model (SPEC 3.3, 13.3; M20.10e,
// ADR-222): Measure, on what is picked, and Mass properties, per body and in total. The numbers
// are worked out in viewer/measure.ts and viewer/massProperties.ts; here they are put in the
// project's units.

import { X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { filterEntry, type SelectionFilter } from "../commands/selection";
import { type SizeUnits, short, useSizeUnits as useUnits } from "../units/sizes";
import { type BodyMass, type Inertia, momentShortfall, type SurfaceProblem, type TotalMass } from "../viewer/massProperties";
import type { EntitySizes, Measurement } from "../viewer/measure";

type Units = SizeUnits;

function PanelTitle({ title, onClose, close }: { title: string; onClose: () => void; close: string }) {
  return (
    <div className="viewer-panel-title">
      {title}
      <button type="button" className="viewer-panel-close" title="Close" aria-label={close} onClick={onClose}>
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}

/** What an entity is called in the panel: "Face 6", "Edge 2", a body's name. */
function nameOf(sizes: EntitySizes, bodyLabels: ReadonlyMap<number, string>): string {
  if (sizes.kind === "body") return bodyLabels.get(sizes.tag) ?? `Body ${sizes.tag}`;
  return `${sizes.kind === "face" ? "Face" : sizes.kind === "edge" ? "Edge" : "Vertex"} ${sizes.tag}`;
}

/** One entity's own sizes, as rows of the panel. */
function sizeRows(sizes: EntitySizes, units: Units): [string, string][] {
  if (sizes.kind === "face") {
    return [
      ["Area", units.area(sizes.area)],
      ...(sizes.radius !== null ? ([["Radius", units.length(sizes.radius)]] as [string, string][]) : []),
    ];
  }
  if (sizes.kind === "edge") {
    return [
      ["Length", units.length(sizes.length)],
      ...(sizes.radius !== null ? ([["Radius", units.length(sizes.radius)]] as [string, string][]) : []),
    ];
  }
  if (sizes.kind === "vertex") return [["Position", units.point(sizes.position)]];
  return [["Volume", units.volume(sizes.volume)]];
}

/** Why two entities have no angle between them. */
function noAngle([first, second]: [EntitySizes, EntitySizes]): string {
  const curved = [first, second].find(
    (s) => s.kind === "body" || s.kind === "vertex" || (s.kind === "face" && !s.flat) || (s.kind === "edge" && !s.straight),
  );
  if (curved === undefined) return "No angle.";
  if (curved.kind === "vertex") return "No angle: a vertex has no direction.";
  if (curved.kind === "body") return "No angle between bodies.";
  return curved.kind === "face" ? `No angle: face ${curved.tag} is curved.` : `No angle: edge ${curved.tag} is curved.`;
}

/**
 * Measure (SPEC 3.3): one picked entity gives its area, length or radius; two give the least
 * distance between them, drawn as a line between their nearest points, and the angle between
 * them where both are flat or straight.
 */
export function MeasurePanel({
  filter,
  measurement,
  bodyLabels,
  onClose,
}: {
  /** The selection filter in force, whose picks are measured; null when nothing can be picked. */
  filter: SelectionFilter | null;
  measurement: Measurement;
  bodyLabels: ReadonlyMap<number, string>;
  onClose: () => void;
}) {
  const units = useUnits();
  const entry = filterEntry(filter ?? "faces");
  let body: ReactNode;
  if (filter === null) {
    body = <span className="viewer-hint">Nothing is picked on results. Open the geometry or the mesh to measure.</span>;
  } else if (measurement.kind === "nothing") {
    body = (
      <span className="viewer-hint">
        Pick {entry.one === "edge" ? "an edge" : `a ${entry.one}`} for its size, or two {entry.many} for the distance and
        angle between them. Change the filter at the top left to measure other entities.
      </span>
    );
  } else if (measurement.kind === "tooMany") {
    body = (
      <span className="viewer-hint">
        {measurement.count} {entry.many} are picked. Measure takes one or two: clear the selection (Esc) and pick again.
      </span>
    );
  } else if (measurement.kind === "one") {
    body = (
      <dl className="viewer-facts" aria-label="Measured">
        <dt>{entry.name}</dt>
        <dd>{nameOf(measurement.sizes, bodyLabels)}</dd>
        {sizeRows(measurement.sizes, units).map(([label, value]) => (
          <Row key={label} label={label} value={value} />
        ))}
      </dl>
    );
  } else {
    const { sizes, closest, delta, angle } = measurement;
    body = (
      <dl className="viewer-facts" aria-label="Measured">
        <dt>Between</dt>
        <dd>
          {nameOf(sizes[0], bodyLabels)} and {nameOf(sizes[1], bodyLabels)}
        </dd>
        <Row label="Least distance" value={units.length(closest.distance)} />
        <Row label="dx, dy, dz" value={units.point(delta)} />
        <dt>Angle</dt>
        <dd>{angle === null ? <span className="viewer-hint">{noAngle(sizes)}</span> : `${short(angle)}°`}</dd>
      </dl>
    );
  }
  return (
    <section className="viewer-panel viewer-measure" aria-label="Measure">
      <PanelTitle title="Measure" onClose={onClose} close="Close Measure" />
      {body}
      {measurement.kind === "two" && <span className="viewer-hint">{facetNote(measurement.sag, measurement.closest.distance, units)}</span>}
    </section>
  );
}

/**
 * What the facets do to a distance: the drawn shapes of the two can lie up to `sag` from the true
 * ones (facets.ts), so the distance can be off by as much; flat faces and straight edges are drawn
 * as they are.
 */
export function facetNote(sag: number, distance: number, units: Units): string {
  if (sag <= Math.max(1e-12, distance * 1e-9)) return "Measured between flat faces, straight edges or points, which are drawn exactly.";
  const share = distance > 0 ? ` (${short((100 * sag) / distance)}% of it)` : "";
  return `Measured on the drawn surface, whose facets lie up to ${units.length(sag)} from the curved true surface here: the distance can be off by up to that${share}.`;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </>
  );
}

const PROBLEMS: Record<SurfaceProblem, string> = {
  open: "its drawn surface is not closed",
  inconsistent: "its drawn surface does not join up",
  volume: "its drawn surface does not hold the body's volume",
};

/**
 * A product of inertia below a millionth of the largest moment is rounding in the sums (a box
 * along the axes gives about 1e-16), so it is shown as 0, as the four digits shown could not hold it.
 */
export const ROUNDING = 1e-6;

function InertiaRows({ inertia, units }: { inertia: Inertia; units: Units }) {
  const largest = Math.max(Math.abs(inertia.ixx), Math.abs(inertia.iyy), Math.abs(inertia.izz));
  const product = (value: number) => units.moment(Math.abs(value) < largest * ROUNDING ? 0 : value);
  return (
    <>
      <Row label="Ixx, Iyy, Izz" value={[inertia.ixx, inertia.iyy, inertia.izz].map(units.moment).join(", ")} />
      <Row label="Pxy, Pyz, Pzx" value={[inertia.pxy, inertia.pyz, inertia.pzx].map(product).join(", ")} />
    </>
  );
}

/**
 * How far the moments can be off: they are worked out on the drawn surface (scaled to the exact
 * volume), so curved faces drawn in facets turning by `turn` radians leave them low by up to about
 * `momentShortfall(turn)`, and a product that symmetry makes 0 shows what the facets leave of it.
 */
export function momentNote(turn: number): string {
  if (turn <= 1e-9) return "Every face is flat, so they are worked out exactly from the drawn surface.";
  return `They are worked out on the drawn surface, scaled to the exact volume: its curved faces are drawn in facets turning up to ${short(
    (turn * 180) / Math.PI,
  )}°, so the moments can come out up to about ${short(100 * momentShortfall(turn))}% low, and a product of inertia that symmetry makes 0 can show a small value.`;
}

/**
 * Mass properties (SPEC 3.3): each body's volume, mass, centre of mass, box and moments of
 * inertia, and all bodies together. A body without a density has no mass: its material gives it.
 */
export function MassPanel({
  bodies,
  total,
  bodyLabels,
  onClose,
}: {
  bodies: readonly BodyMass[];
  total: TotalMass;
  bodyLabels: ReadonlyMap<number, string>;
  onClose: () => void;
}) {
  const units = useUnits();
  const [shown, setShown] = useState<"all" | number>("all");
  const one = shown === "all" ? null : (bodies.find((b) => b.tag === shown) ?? null);
  const label = (tag: number) => bodyLabels.get(tag) ?? `Body ${tag}`;
  const withoutDensity = bodies.filter((b) => b.density === null).map((b) => label(b.tag));
  return (
    <section className="viewer-panel viewer-mass" aria-label="Mass properties">
      <PanelTitle title="Mass properties" onClose={onClose} close="Close Mass properties" />
      {bodies.length > 1 && (
        <label className="viewer-option">
          Of
          <select
            aria-label="Mass properties of"
            value={String(shown)}
            onChange={(event) => setShown(event.target.value === "all" ? "all" : Number(event.target.value))}
          >
            <option value="all">All {bodies.length} bodies</option>
            {bodies.map((b) => (
              <option key={b.tag} value={b.tag}>
                {label(b.tag)}
              </option>
            ))}
          </select>
        </label>
      )}
      {one === null ? (
        <dl className="viewer-facts" aria-label="Mass properties of all bodies">
          <Row label="Volume" value={units.volume(total.volume)} />
          <dt>Mass</dt>
          <dd>{total.mass === null ? <span className="viewer-hint">Needs a density for every body</span> : units.mass(total.mass)}</dd>
          <Row label={total.centreOf === "mass" ? "Centre of mass" : "Centre of volume"} value={units.point(total.centre)} />
          {total.box !== null && <Row label="Box" value={units.box(total.box)} />}
          {total.inertia !== null && <InertiaRows inertia={total.inertia} units={units} />}
        </dl>
      ) : (
        <dl className="viewer-facts" aria-label={`Mass properties of ${label(one.tag)}`}>
          <Row label="Volume" value={units.volume(one.volume)} />
          <dt>Mass</dt>
          <dd>{one.mass === null ? <span className="viewer-hint">Needs a density</span> : units.mass(one.mass)}</dd>
          <Row label="Centre of mass" value={units.point(one.centre)} />
          {one.box !== null && <Row label="Box" value={units.box(one.box)} />}
          {one.inertia !== null && <InertiaRows inertia={one.inertia} units={units} />}
        </dl>
      )}
      {withoutDensity.length > 0 && (
        <span className="viewer-hint">
          {withoutDensity.length === bodies.length
            ? "No body has a density yet"
            : `${withoutDensity.join(", ")} ${withoutDensity.length === 1 ? "has" : "have"} no density yet`}
          : give each body a material with a density under Bodies for its mass and moments of inertia.
        </span>
      )}
      {bodies
        .filter((b) => b.problem !== null && b.density !== null && (one === null || one.tag === b.tag))
        .map((b) => (
          <span key={b.tag} className="viewer-hint">
            No moments of inertia for {label(b.tag)}: {PROBLEMS[b.problem as SurfaceProblem]}. Its volume, mass and centre
            stand.
          </span>
        ))}
      <span className="viewer-hint">
        Moments of inertia are about the centre of mass, along the global axes; the products are ∫xy dm and so on.{" "}
        {momentNote(one === null ? total.facetTurn : one.facetTurn)}
      </span>
    </section>
  );
}
