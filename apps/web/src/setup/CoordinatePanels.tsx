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
import { Axis3d, Plus, Trash2 } from "lucide-react";
import { Button, FloatingCard, Group, Notice, NumberField, PaneFoot, QuantityField, TextField, ValueTable } from "../ui";
import { Notes } from "./ItemPanels";
import "./model.css";
import { type ItemStatus, removeItem, updateCoordinateSystem } from "./spec";

export function CoordinateSystemsPanel({ status, onAdd }: { status: ItemStatus | undefined; onAdd: () => void }) {
  return (
    <FloatingCard
      title="Coordinate systems"
      icon={<Axis3d size={16} />}
      className="model-panel"
      help="coordinates"
      hint="A local coordinate system gives a force, a remote load, gravity or a prescribed displacement its directions, for example along a sloping face. Everything else stays in the global axes."
    >
      <Notes status={status} />
      <Group title="Add">
        <div className="model-adds">
          <Button icon={<Plus size={14} aria-hidden="true" />} onClick={onAdd}>
            Add a coordinate system
          </Button>
        </div>
      </Group>
    </FloatingCard>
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
    <Group title={legend} help="coordinates" hint={hint}>
      {displacementAxes.map((axis) => (
        <NumberField key={axis} help="coordinates" label={axis} value={value[axis]} onChange={(v) => onChange({ ...value, [axis]: v })} />
      ))}
    </Group>
  );
}

/** A component of a unit vector, to four decimals, without a negative zero. */
function component(c: number): string {
  return String(Number((c + 0).toFixed(4)) + 0);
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
    <FloatingCard
      title={system.name}
      label="Coordinate system"
      tag="Coordinate system"
      icon={<Axis3d size={16} />}
      className="model-panel"
      help="coordinates"
      hint="A Cartesian system: x along the x direction, y at right angles to it in the plane of the two directions, z at right angles to both (right-handed). Directions are in global axes and of any length."
      foot={
        users.length > 0 ? undefined : (
          <PaneFoot>
            <Button danger icon={<Trash2 size={14} aria-hidden="true" />} onClick={() => onChange(removeItem(spec, system.id))}>
              Delete coordinate system
            </Button>
          </PaneFoot>
        )
      }
    >
      <Notes status={status} />
      <Group title="Definition">
        <TextField help="coordinates" label="Name" rename value={system.name} onChange={(name) => set({ name })} />
      </Group>
      <Group title="Origin (global coordinates)">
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
      </Group>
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
        <Group title="Axes in global components">
          <ValueTable
            caption="Axes in global components"
            captionHidden
            columns={[{ name: "x" }, { name: "y" }, { name: "z" }]}
            rows={(["x", "y", "z"] as const).map((name, k) => ({ name: `${name} axis`, values: (axes[k] as Vector3).map(component) }))}
          />
        </Group>
      )}
      {users.length > 0 && (
        <Notice kind="info">
          Used by {users.map((u) => u.name).join(", ")}. Set their axes to global or another system to delete it.
        </Notice>
      )}
    </FloatingCard>
  );
}
