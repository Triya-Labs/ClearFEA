// SPDX-License-Identifier: AGPL-3.0-or-later
// Choosing a material from the library or the user's own materials (M2.9, ADR-046): a list under a
// search, with "Add this material" right below it, over the values (M22.24, ADR-405). The chosen
// material's values are shown in the project's units with the values as given beside them, and
// its source; a value that varies with temperature is drawn as a graph in its table's units
// (M21.10, ADR-275); "Add this material" copies it into the simulation.

import { type ExpansionTable, type IsotropicMaterial, materialTables, type PropertyTable, type Quantity } from "@clearfea/spec";
import { useState } from "react";
import { fromSi, toSi } from "../units/convert";
import { type QuantityKind, useSystemUnit } from "../units/system";
import { Plus } from "lucide-react";
import { Button, Group, Notice, PropertyRow, RowText, SearchList, type SearchOption } from "../ui";
import { Loading } from "../ui/Loading";
import { PropertyGraph } from "./PropertyGraph";
import type { MaterialAction, MaterialList } from "./useMaterials";
import "./model.css";

/** A value in the project's unit, with the value as given when its unit differs. */
function QuantityText({ quantity, kind }: { quantity: Quantity | null | undefined; kind: QuantityKind }) {
  const unit = useSystemUnit(kind);
  if (!quantity) return <>Not given</>;
  if (quantity.unit === unit) return <>{`${quantity.value} ${unit}`}</>;
  const shown = Number(fromSi(toSi(quantity.value, quantity.unit, kind), unit, kind).toPrecision(4));
  return <>{`${shown} ${unit} (given as ${quantity.value} ${quantity.unit})`}</>;
}

/** A value that is only read, or "Not given" with what giving it is for behind the ? mark. */
function ValueRow({
  name,
  quantity,
  kind,
  missing,
}: {
  name: string;
  quantity: Quantity | null | undefined;
  kind: QuantityKind;
  /** What the row says in full while no value is given. */
  missing?: string;
}) {
  return (
    <PropertyRow name={name} hint={quantity ? undefined : missing}>
      <RowText figures muted={!quantity}>
        <QuantityText quantity={quantity} kind={kind} />
      </RowText>
    </PropertyRow>
  );
}

export function MaterialValues({ material }: { material: IsotropicMaterial }) {
  return (
    <>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would draw a frame round rows that have none. */}
      <div className="model-values" role="group" aria-label={`Values of ${material.name}`}>
        <ValueRow name="Young's modulus" quantity={material.youngsModulus} kind="pressure" />
        <PropertyRow name="Poisson's ratio">
          <RowText figures muted={material.poissonsRatio === null}>
            {material.poissonsRatio ?? "Not given"}
          </RowText>
        </PropertyRow>
        <ValueRow name="Density" quantity={material.density} kind="density" />
        <ValueRow
          name="Thermal expansion"
          quantity={material.thermalExpansion}
          kind="thermalExpansion"
          missing="Not given; enter it for a temperature change."
        />
        <ValueRow
          name="Thermal conductivity"
          quantity={material.thermalConductivity}
          kind="thermalConductivity"
          missing="Not given; enter it for a thermal analysis."
        />
        <ValueRow
          name="Yield strength"
          quantity={material.yieldStrength}
          kind="pressure"
          missing="Not given; enter it for the safety factor against yield."
        />
        <ValueRow name="Tensile strength" quantity={material.tensileStrength} kind="pressure" />
        {/* A source runs to a paragraph: the row says there is one, the ? mark holds it. */}
        <PropertyRow name="Source" hint={material.source ?? undefined}>
          <RowText muted>{material.source ? "Recorded" : "Not recorded"}</RowText>
        </PropertyRow>
      </div>
      {/* Below the values, at the pane's width. */}
      {materialTables.map((t) => {
        const table = material[t.key];
        if (!table || table.rows.length === 0) return null;
        return <MaterialTable key={t.key} label={t.label} table={table} unit={t.kind === null ? undefined : table.unit} />;
      })}
    </>
  );
}

/** A property that varies with temperature: its row count and range, and its graph. */
function MaterialTable({
  label,
  table,
  unit,
}: {
  label: string;
  table: PropertyTable | ExpansionTable;
  unit?: string;
}) {
  const name = label.charAt(0).toUpperCase() + label.slice(1);
  const temperatures = table.rows.map((r) => r.temperature).filter((t): t is number => t !== null);
  const reference = "referenceTemperature" in table ? table.referenceTemperature : null;
  return (
    <section className="model-graph" aria-label={`${name} against temperature`}>
      <h4 className="model-graph-title">{name} against temperature</h4>
      <p className="model-summary ui-figures">
        {`${table.rows.length} rows, ${Math.min(...temperatures)} to ${Math.max(...temperatures)} ${table.temperatureUnit}`}
        {reference ? `; mean coefficients from ${reference.value} ${reference.unit}` : ""}
        {unit ? `; values in ${unit}` : ""}
      </p>
      <PropertyGraph label={name} rows={table.rows} temperatureUnit={table.temperatureUnit} unit={unit} />
    </section>
  );
}

/**
 * A material as the list shows it, found by its name, by its source's first words (the designation
 * and the document) and by both spellings of aluminium.
 */
function listed(material: IsotropicMaterial): SearchOption {
  const words = (material.source ?? "").slice(0, 200);
  return {
    value: material.id,
    label: material.name,
    words: /aluminium/i.test(`${material.name} ${words}`) ? `${words} aluminum` : words,
  };
}

export function MaterialChooser({
  list,
  onAdd,
  onDelete,
}: {
  list: MaterialList;
  onAdd: (material: IsotropicMaterial) => void;
  onDelete: (material: IsotropicMaterial) => Promise<MaterialAction>;
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [action, setAction] = useState<MaterialAction>();
  const [deleting, setDeleting] = useState(false);
  if (list.kind === "loading") return <Loading label="Loading the material library…" lines={4} compact />;
  if (list.kind === "failed") return <Notice kind="error">{list.problem}</Notice>;
  const all = [...list.custom, ...list.library];
  const material = all.find((m) => m.id === chosen) ?? all[0];
  if (material === undefined) return null;
  const custom = list.custom.some((m) => m.id === material.id);
  return (
    <Group
      title="From the library or your materials"
      help="material"
      hint={
        custom
          ? undefined
          : "Generic values for linear analysis. The yield and tensile strengths are minimums for the product or grade named in the source; other tempers, thicknesses and grades differ. Check them against your material's own data."
      }
    >
      <section className="model-stack" aria-label="Material library">
        <SearchList
          label="Materials"
          searchLabel="Search materials"
          value={material.id}
          groups={[
            { label: "Your materials", options: list.custom.map(listed) },
            { label: "Library", options: list.library.map(listed) },
          ]}
          nothing="No material has all of these words. Search by a name or a designation, such as 6061."
          onChange={(id) => {
            setChosen(id);
            setAction(undefined);
          }}
        />
        <div className="model-actions">
          <Button icon={<Plus size={14} aria-hidden="true" />} onClick={() => onAdd(material)}>
            Add this material
          </Button>
          {custom && (
            <Button
              danger
              disabled={deleting}
              onClick={async () => {
                setDeleting(true);
                const result = await onDelete(material);
                setDeleting(false);
                setAction(result);
                if (result.kind === "ok") setChosen(null);
              }}
            >
              Delete from your materials
            </Button>
          )}
        </div>
        {action && <Notice kind={action.kind === "ok" ? "info" : "error"}>{action.kind === "ok" ? action.message : action.problem}</Notice>}
        <MaterialValues material={material} />
      </section>
    </Group>
  );
}
