// SPDX-License-Identifier: AGPL-3.0-or-later
// Every shared control, drawn once (M25.2): a load's panel as a panel task will write it, the
// states a row can be in, the values that are only read, the buttons, the ticks, the pop-over, the
// menu of a right click, the list under a search, the note of a dragged file and the dialog. No page
// of the workbench shows it; test/ui.test.tsx draws it, and it is the page the task's screenshots
// were taken from. Its values are made up and stored nowhere.

import type { Quantity, SimulationSpec } from "@clearfea/spec";
import { ArrowDown, Check, Play, Trash2, TriangleAlert } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import {
  AxesField,
  BodiesField,
  Button,
  Choices,
  ContextMenu,
  Dialog,
  DialogItem,
  FacesField,
  FileButton,
  FileDropNote,
  FloatingCard,
  Notice,
  CodeLines,
  FormulaField,
  Group,
  NumberField,
  PaneFoot,
  PropertyRow,
  QuantityField,
  ReadRow,
  RowText,
  SearchList,
  SelectField,
  TagsField,
  TextField,
  Tick,
  SliderField,
  TickField,
  TickList,
  UnitField,
  Tile,
  Tiles,
  ValueTable,
} from "./index";
import "./ui.css";

const SPEC = {
  coordinateSystems: [{ id: "cs-1", type: "cartesian", name: "Tube axis" }],
} as unknown as SimulationSpec;

const BODIES = [
  { tag: 1, material: "steel" },
  { tag: 2, material: "steel" },
];

/** A load's panel, as M25.5 will write the real one. */
function LoadPanel() {
  const [name, setName] = useState("Pull");
  const [applies, setApplies] = useState("faces");
  const [faces, setFaces] = useState<number[]>([7]);
  const [axes, setAxes] = useState<string | null>(null);
  const [by, setBy] = useState("components");
  const [x, setX] = useState<Quantity | null>({ value: 30, unit: "kN" });
  const [y, setY] = useState<Quantity | null>({ value: 0, unit: "kN" });
  const [z, setZ] = useState<Quantity | null>({ value: 0, unit: "kN" });
  const [suppressed, setSuppressed] = useState(false);
  return (
    <FloatingCard
      title={name}
      tag="Force"
      icon={<ArrowDown size={16} />}
      foot={
        <PaneFoot
          note={
            <>
              <Check size={14} aria-hidden="true" />
              Saved
            </>
          }
        >
          <Button danger icon={<Trash2 size={14} aria-hidden="true" />}>
            Delete
          </Button>
        </PaneFoot>
      }
    >
      <Group title="Definition">
        <TextField label="Name" value={name} onChange={setName} rename />
        <PropertyRow name="Type">
          <RowText>Force</RowText>
        </PropertyRow>
      </Group>
      <Group title="Scope">
        <SelectField
          label="Applies to"
          help="scope"
          hint="A force is spread over the faces it is applied to, in proportion to their area."
          value={applies}
          onChange={setApplies}
          options={[
            { value: "faces", label: "Faces" },
            { value: "edges", label: "Edges" },
          ]}
        />
        <FacesField faces={faces} selection={new Set([3, 7])} onChange={setFaces} />
      </Group>
      <Group title="Magnitude">
        <AxesField spec={SPEC} value={axes} onChange={setAxes} />
        <SelectField
          label="Defined by"
          help="load"
          value={by}
          onChange={setBy}
          options={[
            { value: "components", label: "Components" },
            { value: "normal", label: "Normal to the face" },
          ]}
        />
        <QuantityField label="X component" kind="force" help="load" hint="The total force on the faces, along X." value={x} onChange={setX} />
        <QuantityField label="Y component" kind="force" help="load" hint="The total force on the faces, along Y." value={y} onChange={setY} />
        <QuantityField label="Z component" kind="force" help="load" hint="The total force on the faces, along Z." value={z} onChange={setZ} />
      </Group>
      <Group title="Advanced" defaultOpen={false}>
        <TickField
          label="Suppressed"
          help="suppressed"
          hint="A suppressed load stays in the setup and is left out of the run."
          checked={suppressed}
          onChange={setSuppressed}
        />
      </Group>
    </FloatingCard>
  );
}

/** The states a row can be in, and the fields the load's panel does not use. */
function StatesPanel() {
  const [modes, setModes] = useState<number | null>(10);
  const [ratio, setRatio] = useState<number | null>(0.3);
  const [formula, setFormula] = useState("20 + 0.5 * z");
  const [unit, setUnit] = useState("°C");
  const [size, setSize] = useState<Quantity | null>({ value: 5, unit: "mm" });
  const [edges, setEdges] = useState<number[]>([]);
  const [bodies, setBodies] = useState<number[]>([1]);
  const [solver, setSolver] = useState("pastix");
  return (
    <FloatingCard title="Rows and their states" tag="Every field">
      <Group title="Numbers">
        <NumberField
          label="Number of modes"
          help="modal"
          hint="How many of the lowest natural frequencies are found."
          whole
          range={{ above: 0, below: 201 }}
          value={modes}
          onChange={setModes}
        />
        <NumberField label="Poisson's ratio" help="material" range={{ above: -1, below: 0.5 }} value={ratio} onChange={setRatio} />
        <QuantityField label="Global size" kind="length" positive help="meshSize" value={size} onChange={setSize} />
        <NumberField label="Growth" placeholder="1.6 (preset)" within={{ min: 1, max: 3 }} value={null} onChange={() => {}} />
      </Group>
      <Group title="A value that is refused">
        <NumberField label="Damping" range={{ above: 0, below: 1 }} value={2} onChange={() => {}} />
        <TextField label="Name" value="" onChange={() => {}} />
        <SelectField
          label="Equation solver"
          help="solver"
          value={solver}
          onChange={setSolver}
          state="warn"
          reason="The iterative solver gives no modes."
          options={[
            { value: "pastix", label: "PaStiX (direct)" },
            { value: "spooles", label: "SPOOLES (direct)" },
            { value: "iterative", label: "Iterative" },
          ]}
        />
      </Group>
      <Group title="Formula and scope">
        <FormulaField
          label="Temperature"
          help="thermalStress"
          hint="A formula in x, y and z, in the model's length unit."
          value={formula}
          onChange={setFormula}
        />
        <UnitField label="Temperature in" kind="temperature" value={unit} onChange={setUnit} />
        <TagsField tags={edges} selection={new Set([5])} onChange={setEdges} noun={{ label: "Edges", one: "edge", many: "edges" }} />
        <BodiesField bodies={BODIES} tags={bodies} onChange={setBodies} />
      </Group>
    </FloatingCard>
  );
}

/** Values that are only read, the three buttons and the tick. */
function ReadPanel({ onRun }: { onRun: () => void }) {
  const [ticked, setTicked] = useState(true);
  const [listed, setListed] = useState<ReadonlySet<string>>(new Set(["Gasket"]));
  const [fineness, setFineness] = useState(5);
  const [format, setFormat] = useState("msh");
  const [material, setMaterial] = useState("6061");
  return (
    <FloatingCard
      title="Run 2"
      tag="Linear static"
      hint="A panel's own text, which belongs to no single row, is behind the ? mark of its head."
      foot={
        <PaneFoot note="2 Warnings to accept at Run">
          <Button kind="main" icon={<Play size={14} aria-hidden="true" />} onClick={onRun}>
            Run
          </Button>
        </PaneFoot>
      }
    >
      <Group title="Result summary">
        <Tiles>
          <Tile name="Von Mises stress, max" value="183.3" unit="MPa" place="at (149.7, 55, 2.3) mm" shown hint="What qualifies the value is behind the tile's ? mark." />
          <Tile name="Displacement, max" value="0.0904" unit="mm" place="at (300, 0, 0) mm" />
        </Tiles>
      </Group>
      <Group title="Reactions">
        <ValueTable
          caption="Reactions at the supports"
          captionHidden
          corner="Support"
          columns={[
            { name: "X", unit: "kN" },
            { name: "Y", unit: "kN" },
            { name: "Z", unit: "kN" },
          ]}
          rows={[
            { name: "Fixed end", values: ["-30.000", "0.000", "0.000"] },
            { name: "Applied", values: ["30.000", "0.000", "0.000"] },
            { name: "Out of balance", values: ["0.000", "0.000", "0.000"] },
          ]}
        />
        <ValueTable
          stacked
          caption="Reactions and loads, each name over its figures"
          captionHidden
          columns={[
            { name: "Fx", unit: "(N)" },
            { name: "Fy", unit: "(N)" },
            { name: "Fz", unit: "(N)" },
          ]}
          rows={[
            { name: "Fixed end of the larger diameter", values: ["-30000", "0", "0"] },
            { name: "Applied, Pull on the smaller diameter", values: ["30000", "0", "0"] },
          ]}
        />
      </Group>
      <Group title="Solver input">
        <CodeLines
          label="Solver input of Fixed end"
          lines={[
            { kind: "line", text: '** Fixed support fixed-1 "Fixed end", faces 1' },
            { kind: "line", text: "*NSET, NSET=S1" },
            { kind: "line", text: "1, 3, 4, 8, 9, 10, 12, 15, 16, 21, 22, 30, 31, 35, 36, 40" },
            { kind: "more", count: 42 },
            { kind: "gap" },
            { kind: "line", text: "*BOUNDARY" },
            { kind: "line", text: "S1, 1, 3" },
          ]}
        />
      </Group>
      <Group title="Run record" count={4}>
        <PropertyRow name="Mesh">
          <RowText>Mesh 1</RowText>
        </PropertyRow>
        <PropertyRow name="Elements">
          <RowText figures>25,233</RowText>
        </PropertyRow>
        <PropertyRow name="Solver time" hint="The whole seconds of solver time the run used.">
          <RowText figures>12 s</RowText>
        </PropertyRow>
        <PropertyRow name="Mesh quality" state="warn" reason="3.1 % of the elements of Body 1 are outside the warning limits.">
          <RowText>Warnings</RowText>
        </PropertyRow>
      </Group>
      <Group
        title="Notices, a slider and a group's action"
        hint="A group's own text is behind the ? mark of its heading."
        action={<Button kind="quiet">Add</Button>}
      >
        <Notice kind="warn" action={<Button kind="quiet">Quality report</Button>}>
          2 elements are outside the warning limits.
        </Notice>
        <Notice kind="warn" actionBelow action={<Button kind="quiet">Use fineness 3</Button>}>
          A notice of several lines has its action under the words, where beside them the button would leave the text a narrow column.
        </Notice>
        <Notice kind="error">The mesh could not be made: a face is folded.</Notice>
        <Notice kind="info">Meshing with a size of 5 mm…</Notice>
        <SliderField label="Fineness" min={1} max={10} value={fineness} valueText={`${fineness} of 10`} onChange={setFineness} hint="1 is very coarse, 10 very fine." />
      </Group>
      <Group title="Values that are read, a file and a choice of one">
        <ReadRow name="Model size" figures hint="The box round the model, along the global axes." actions={<Button kind="quiet">Scale</Button>}>
          300 × 100 × 5 mm
        </ReadRow>
        <ReadRow name="Added to" state="warn" reason="A newer preparation is current.">
          Preparation 2
        </ReadRow>
        <PropertyRow name="File">
          <FileButton accept=".step,.stp" onFiles={() => {}}>
            Upload a STEP file
          </FileButton>
        </PropertyRow>
        <Choices
          label="Format"
          value={format}
          options={[
            { value: "msh", label: "MSH", detail: "Gmsh's own format, version 4.1." },
            { value: "vtk", label: "VTK", detail: "Legacy VTK, as text." },
          ]}
          onChange={setFormat}
        />
      </Group>
      <Group title="A list under a search">
        <SearchList
          label="Materials"
          searchLabel="Search materials"
          value={material}
          groups={[
            { label: "Your materials", options: [{ value: "bracket", label: "Bracket steel" }] },
            {
              label: "Library",
              options: [
                { value: "6061", label: "Aluminium alloy 6061", words: "aluminum" },
                { value: "7075", label: "Aluminium alloy 7075", words: "aluminum" },
                { value: "a286", label: "Iron-nickel alloy A-286" },
              ],
            },
          ]}
          nothing="No material has all of these words."
          onChange={setMaterial}
        />
      </Group>
      <Group title="Buttons and ticks">
        <PropertyRow name="Main">
          <Button kind="main">Generate mesh</Button>
          <Button kind="main" disabled>
            Run
          </Button>
        </PropertyRow>
        <PropertyRow name="Plain">
          <Button>Export</Button>
          <Button disabled>Cancel</Button>
        </PropertyRow>
        <PropertyRow name="Quiet">
          <Button kind="quiet">Details</Button>
          <Button kind="quiet" danger>
            Remove
          </Button>
        </PropertyRow>
        <PropertyRow name="Ticks">
          <Tick checked={ticked} onChange={(event) => setTicked(event.target.checked)}>
            Keep the raw output
          </Tick>
        </PropertyRow>
        <PropertyRow name="">
          <Tick disabled>Not offered</Tick>
        </PropertyRow>
        <PropertyRow name="List">
          <TickList
            label="Bodies"
            rows={["Flange A", "Flange B", "Gasket", "Bolt 1", "Bolt 2", "Bolt 3", "Bolt 4", "Nut 1", "Nut 2", "Nut 3", "Nut 4"].map((body) => ({
              key: body,
              label: body,
              checked: listed.has(body),
            }))}
            onChange={(bodies, checked) => setListed((was) => new Set(checked ? [...was, ...bodies] : [...was].filter((body) => !bodies.includes(body))))}
          />
        </PropertyRow>
        <PropertyRow name="Menu">
          <RightClicked />
        </PropertyRow>
      </Group>
    </FloatingCard>
  );
}

/** What a right click offers (M22.18): an action, one that removes, and one that cannot be used now. */
function RightClicked() {
  const row = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const close = useCallback(() => setAt(null), []);
  return (
    <>
      <Button
        ref={row}
        kind="quiet"
        onContextMenu={(event) => {
          event.preventDefault();
          setAt({ x: event.clientX, y: event.clientY });
        }}
      >
        Right click here
      </Button>
      {at !== null && (
        <ContextMenu
          at={at}
          label="Mesh 1"
          from={row}
          onClose={close}
          items={[
            { label: "Rename", onSelect: () => {} },
            { label: "Delete mesh", danger: true, icon: <Trash2 size={14} aria-hidden="true" />, onSelect: () => {} },
            { label: "Generate mesh", reason: "The mesh is still being made. Wait for it to finish.", onSelect: () => {} },
          ]}
        />
      )}
    </>
  );
}

/** The dialog at Run, as M25.6 will write the real one. */
function RunDialog({ onClose }: { onClose: () => void }) {
  const [read, setRead] = useState(false);
  return (
    <Dialog
      title="Run with 2 warnings"
      tone="warn"
      icon={<TriangleAlert size={18} />}
      note="The setup can be solved. These points are unusual and are recorded with the run."
      onClose={onClose}
      foot={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="main" disabled={!read} icon={<Play size={14} aria-hidden="true" />} onClick={onClose}>
            Accept and run
          </Button>
        </>
      }
    >
      <DialogItem>Force "Pull": the mean stress on its face is above the yield strength of the material.</DialogItem>
      <DialogItem>Mesh 1: 3.1 % of the elements of Body 1 are outside the warning limits.</DialogItem>
      <Tick checked={read} onChange={(event) => setRead(event.target.checked)} data-autofocus="">
        I have read these warnings
      </Tick>
    </Dialog>
  );
}

/** Every control once, over the model canvas. `dialog` opens the dialog from the start. */
export function Gallery({ dialog = false, dropping = false }: { dialog?: boolean; dropping?: boolean }) {
  const [asking, setAsking] = useState(dialog);
  return (
    <div className="ui-canvas ui-gallery" style={{ display: "flex", alignItems: "flex-start", gap: 16, padding: 16, minHeight: "100%" }}>
      <div style={{ width: 332, flex: "none" }}>
        <LoadPanel />
      </div>
      <div style={{ width: 332, flex: "none" }}>
        <StatesPanel />
      </div>
      <div style={{ width: 332, flex: "none" }}>
        <ReadPanel onRun={() => setAsking(true)} />
      </div>
      {asking && <RunDialog onClose={() => setAsking(false)} />}
      {dropping && <FileDropNote title="Drop the STEP file to import it" detail="One .step or .stp file" />}
    </div>
  );
}
