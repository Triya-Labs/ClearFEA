// SPDX-License-Identifier: AGPL-3.0-or-later
// Local coordinate systems (M16.1, ADR-116, ADR-138): the Coordinate systems group of the tree,
// and one system's panel; the choice of axes on an item is AxesField in fields.tsx. A system's x axis points along its x direction; its y axis is the part of the
// direction in the x-y plane at right angles to x; its z axis is x × y.

import {
  type AxisDirection,
  type CoordinateSystem,
  displacementAxes,
  itemsInSystem,
  type SimulationSpec,
  systemAxes,
  type Vector3,
} from "@clearfea/spec";
import { NumberField, QuantityField, TextField } from "./fields";
import { Notes } from "./ItemPanels";
import { type ItemStatus, removeItem, updateCoordinateSystem } from "./spec";

export function CoordinateSystemsPanel({ status, onAdd }: { status: ItemStatus | undefined; onAdd: () => void }) {
  return (
    <section className="setup-panel" aria-label="Coordinate systems">
      <h2 className="pane-title">Coordinate systems</h2>
      <Notes status={status} />
      <p className="field-hint">
        A local coordinate system gives a force, a remote load, gravity or a prescribed displacement its directions,
        for example along a sloping face. Everything else stays in the global axes.
      </p>
      <button type="button" onClick={onAdd}>
        Add a coordinate system
      </button>
    </section>
  );
}

function DirectionField({
  legend,
  value,
  hint,
  onChange,
}: {
  legend: string;
  value: AxisDirection;
  hint: string;
  onChange: (value: AxisDirection) => void;
}) {
  return (
    <fieldset className="setup-components">
      <legend>{legend}</legend>
      {displacementAxes.map((axis) => (
        <NumberField
          key={axis}
          help="coordinates"
          label={axis}
          value={value[axis]}
          hint={axis === "x" ? hint : undefined}
          onChange={(v) => onChange({ ...value, [axis]: v })}
        />
      ))}
    </fieldset>
  );
}

function vectorText(v: Vector3): string {
  return `(${v.map((c) => String(Number((c + 0).toFixed(4)) + 0)).join(", ")})`;
}

export function CoordinateSystemPanel({
  spec,
  system,
  status,
  onChange,
}: {
  spec: SimulationSpec;
  system: CoordinateSystem;
  status: ItemStatus | undefined;
  onChange: (spec: SimulationSpec) => void;
}) {
  const set = (changes: Partial<CoordinateSystem>) => onChange(updateCoordinateSystem(spec, { ...system, ...changes }));
  const axes = systemAxes(system);
  const users = itemsInSystem(spec, system.id);
  return (
    <section className="setup-panel" aria-label="Coordinate system">
      <h2 className="pane-title">Coordinate system</h2>
      <Notes status={status} />
      <TextField help="coordinates" label="Name" rename value={system.name} onChange={(name) => set({ name })} />
      <p className="field-hint">
        A Cartesian system: x along the x direction, y at right angles to it in the plane of the two directions, z
        at right angles to both (right-handed). Directions are in global axes and of any length.
      </p>
      <fieldset className="setup-components">
        <legend>Origin (global coordinates)</legend>
        {displacementAxes.map((axis) => (
          <QuantityField
            key={axis}
            help="coordinates"
            label={axis}
            kind="length"
            value={system.origin[axis]}
            onChange={(v) => set({ origin: { ...system.origin, [axis]: v } })}
          />
        ))}
      </fieldset>
      <DirectionField
        legend="x direction"
        value={system.xDirection}
        hint="For example 1, 1, 0 for x at 45° between global x and y."
        onChange={(xDirection) => set({ xDirection })}
      />
      <DirectionField
        legend="A direction in the x-y plane"
        value={system.xyDirection}
        hint="Any direction not along x, for example 0, 0, 1 to put global z in the system's x-y plane."
        onChange={(xyDirection) => set({ xyDirection })}
      />
      {typeof axes !== "string" && (
        <dl className="setup-axes" aria-label="Axes in global components">
          {(["x", "y", "z"] as const).map((name, k) => (
            <div key={name}>
              <dt>{name} axis</dt>
              <dd>{vectorText(axes[k] as Vector3)}</dd>
            </div>
          ))}
        </dl>
      )}
      {users.length > 0 ? (
        <p className="field-hint">
          Used by {users.map((u) => u.name).join(", ")}. Set their axes to global or another system to delete it.
        </p>
      ) : (
        <button type="button" className="setup-remove" onClick={() => onChange(removeItem(spec, system.id))}>
          Delete coordinate system
        </button>
      )}
    </section>
  );
}
