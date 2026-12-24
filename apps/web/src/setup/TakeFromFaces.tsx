// SPDX-License-Identifier: AGPL-3.0-or-later
// The rows that take a load's point or axis from picked faces (M22.35, ADR-419): the centre of the
// faces for a remote load's reference point, the axis of round faces for a rotational velocity.
// What they write is what the user would have typed, numbers in the fields' own units, so the
// setup, the solver's input and the report know nothing of the faces they came from. The geometry
// is ../viewer/faceAxis.ts's.

import { type DisplayMesh, displacementAxes, type Quantity, type Topology } from "@clearfea/spec";
import { MousePointerClick } from "lucide-react";
import { type ReactNode, useContext, useMemo, useState } from "react";
import { Button, PropertyRow, RowText } from "../ui";
import { Discarding } from "../ui/refusedOnLeaving";
import { fromSi } from "../units/convert";
import { useSystemUnit } from "../units/system";
import { axisOf, centreOf, simplest, type TakenPoint } from "../viewer/faceAxis";
import type { Components } from "./spec";

/** The geometry the setup's faces belong to: its topology and its display mesh, null until that is loaded. */
export type FaceGeometry = { topology: Topology; display: DisplayMesh | null };

/** Three numbers along the axes, each a value or not entered yet. */
export type Direction = Record<keyof Components, number | null>;

/** A point as the setup holds it: each coordinate in the unit its field shows, the simplest number within how far off it can be. */
export function written({ point, off }: TakenPoint, values: Components, unit: string): Record<keyof Components, Quantity> {
  const coordinate = (axis: keyof Components, k: 0 | 1 | 2): Quantity => {
    const own = values[axis]?.unit ?? unit;
    return { value: simplest(fromSi(point[k], own, "length"), Math.abs(fromSi(off, own, "length"))), unit: own };
  };
  return { x: coordinate("x", 0), y: coordinate("y", 1), z: coordinate("z", 2) };
}

/**
 * Counts how often a button has given fields their values, for the fields' `key`: a field keeps the
 * text typed in it, so it is drawn again to show the new value. A text it refused goes with it, as
 * the button means it to: nothing is said of it.
 */
export function useTaken(): { taken: number; take: (change: () => void) => void } {
  const [taken, setTaken] = useState(0);
  const discarding = useContext(Discarding);
  return {
    taken,
    take: (change) => {
      if (discarding !== null) {
        const before = discarding.current;
        discarding.current = true;
        requestAnimationFrame(() => {
          discarding.current = before;
        });
      }
      change();
      setTaken((n) => n + 1);
    },
  };
}

const counted = (tags: ReadonlySet<number>) => (tags.size === 1 ? `face ${[...tags][0]}` : `${tags.size} faces`);

const pointWords = (point: Components) => displacementAxes.map((axis) => `${axis} ${point[axis]?.value} ${point[axis]?.unit}`).join(", ");

function TakeRow({ hint, reason, label, title, disabled, onTake }: { hint: string; reason?: ReactNode; label: string | null; title?: string; disabled?: boolean; onTake: () => void }) {
  return (
    <PropertyRow name="From faces" help="load" hint={hint} reason={reason}>
      {label === null ? (
        <RowText muted>Click the faces</RowText>
      ) : (
        <Button kind="quiet" className="ui-pick" icon={<MousePointerClick size={14} aria-hidden="true" />} title={title} disabled={disabled} onClick={onTake}>
          {label}
        </Button>
      )}
    </PropertyRow>
  );
}

/** Takes a remote load's reference point: the centre of the faces picked in the viewer, or of the load's own. */
export function CentreRow({
  geometry,
  picked,
  faces,
  point,
  onTake,
}: {
  geometry: FaceGeometry;
  /** The faces picked by hand while the load is open; the rest of the selection is the load's own faces. */
  picked: ReadonlySet<number>;
  /** The load's own faces. */
  faces: readonly number[];
  point: Components;
  onTake: (point: Record<keyof Components, Quantity>) => void;
}) {
  const unit = useSystemUnit("length");
  const from = useMemo(() => (picked.size > 0 ? picked : new Set(faces)), [picked, faces]);
  const centre = useMemo(() => centreOf(from, geometry), [from, geometry]);
  const next = centre === null ? null : written(centre, point, unit);
  return (
    <TakeRow
      hint="The centre of the faces clicked in the viewer, or of the load's own faces: their centroid, or, for cylindrical or conical faces about one axis, the point on that axis at mid-length. It fills in the coordinates below, which do not follow the faces if the geometry changes."
      label={next === null ? null : `Centre of ${counted(from)}`}
      title={next === null ? undefined : `${pointWords(next)}${centre?.on === "axis" ? ", on the axis" : ""}`}
      disabled={next !== null && displacementAxes.every((axis) => point[axis]?.value === next[axis].value)}
      onTake={() => next !== null && onTake(next)}
    />
  );
}

/** Takes the axis of a rotational velocity, its point and its direction, from round faces picked in the viewer. */
export function AxisRow({
  geometry,
  picked,
  selection,
  point,
  direction,
  onTake,
}: {
  geometry: FaceGeometry;
  /** The faces picked by hand that no support or load has taken. */
  picked: ReadonlySet<number>;
  /** Every face selected: a saved selection's, or what the item open before showed. */
  selection: ReadonlySet<number>;
  point: Components;
  direction: Direction;
  onTake: (point: Record<keyof Components, Quantity>, direction: Record<keyof Components, number>) => void;
}) {
  const unit = useSystemUnit("length");
  const from = picked.size > 0 ? picked : selection;
  const axis = useMemo(() => axisOf(from, geometry), [from, geometry]);
  const found = axis?.kind === "axis" ? axis : null;
  // Faces the user did not pick for this are passed over in silence when they have no axis.
  const told = found !== null || picked.size > 0;
  const next = found === null ? null : written(found, point, unit);
  const [x, y, z] = found?.direction ?? [0, 0, 0];
  const turned = { x, y, z };
  const same = next !== null && displacementAxes.every((a) => point[a]?.value === next[a].value && direction[a] === turned[a]);
  return (
    <TakeRow
      hint="The axis of the cylindrical or conical faces clicked in the viewer, for example a shaft or a bore. It fills in the point and the direction below, which do not follow the faces if the geometry changes."
      reason={told && axis?.kind === "none" ? axis.why : undefined}
      label={axis === null || !told ? null : `Axis of ${counted(from)}`}
      title={next === null ? undefined : `Through ${pointWords(next)}, along ${x}, ${y}, ${z}`}
      disabled={next === null || same}
      onTake={() => next !== null && onTake(next, turned)}
    />
  );
}
