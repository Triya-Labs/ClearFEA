// SPDX-License-Identifier: AGPL-3.0-or-later
// The workbench tree (M1.5; restructured in M15.1 after the SimScale flow, ADR-115): the project's
// geometries, then its simulations. Since M19.15 (ADR-187) the open simulation unfolds in the order
// and under the names of SPEC 2.1: Analysis settings, Geometry with its bodies (M4.1) and coordinate
// systems (M16.1; not for a steady-state thermal analysis, which has no directions, unless it still
// lists some), Saved selections (M20.10d), Connections (the bonds between bodies, M4.2, with more than one body), Mesh with the
// named meshes (M1.6, many since M15.2) and their local sizes (M2.8), Materials, Supports and Loads
// with their items, Solver (the simulation control), Runs (M1.8, many since M15.3) and the report
// (M7.1). A steady-state thermal analysis has no supports, unless the setup still lists some to
// delete, and calls its loads Thermal conditions; a modal one has no loads, on the same terms.
// Which nodes are shown, in which order, is treeNodes in setup/spec.ts.
// Each row of the open simulation carries a complete / incomplete / error mark; selecting a row opens its settings.
// Since the UI redesign (ADR-094) each row has an icon for its kind of item.
// In Simple mode a row whose L2 or L3 settings are not their defaults carries the "advanced
// settings changed" badge, so that nothing is hidden from a reviewer (SPEC 0.6, M19.2d).
// A body left out of the mesh and the solve carries the suppressed mark, its name struck through
// in grey, and a row that a warning of the Messages pane points at the orange outline (SPEC 13.6,
// M19.12d, ADR-208).
// A geometry with more than its first preparation lists them under it, by name ("Preparation 2 ·
// Split by plane"), the current one marked; a simulation whose geometry has a newer preparation
// with a mapping report still open, and a mesh made on another preparation, carry the "outdated"
// mark (SPEC 13.1, 13.6, 3.4 rule 6; M20.10b).
// F3, or the search button by the tree's title, finds rows by their names (SPEC 13.10, M19.12a):
// the rows that hold what is typed are marked, and Enter opens the next of them (Shift+Enter the
// one before); Esc closes the find field.
// A right click on a row (Shift+F10 or the menu key with the row in hand) opens a menu of what can
// be done there: deleting an item of the setup, a generated mesh or a run, suppressing a body
// (treeMenu.ts, M22.18, ADR-397; M22.36).
// Every row with rows under it folds, by the arrow in front of it or by the left and right arrow
// keys, and the browser remembers it project by project (treeFold.ts, M22.36, ADR-421). A long list
// of bodies stands in a folder of its own that starts folded, so an assembly's Mesh, Supports, Loads
// and Runs are in view; what is folded away still shows the row that is open and the rows Find finds.

import "./frame.css";
import {
  chosenMeshId,
  type GeometryStatus,
  type GeometryView,
  type MeshQuality,
  type RunView,
  isThermal,
  namedMeshes,
  type SimulationSpec,
  type SimulationView,
} from "@clearfea/spec";
import {
  Activity,
  Anchor,
  Axis3d,
  Bookmark,
  Box,
  Boxes,
  ChevronDown,
  ChevronRight,
  Columns2,
  Dot,
  FileBox,
  FileOutput,
  FileText,
  FlaskConical,
  Globe,
  Grid3x3,
  History,
  Layers,
  Link2,
  ListOrdered,
  type LucideIcon,
  Palette,
  Play,
  RefreshCw,
  Scan,
  Search,
  SeparatorHorizontal,
  Settings2,
  Shapes,
  SlidersHorizontal,
  SquareDashed,
  Thermometer,
  X,
  Zap,
} from "lucide-react";
import {
  createContext,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ADVANCED_CHANGED } from "../commands/modes";
import { ASKS_FIRST } from "../geometry/check";
import { runName } from "../setup/RunsPanel";
import { controlsOf, type MeshControl } from "../setup/meshControls";
import {
  bodyItem,
  type ItemStatus,
  LOAD_CASES_NAME,
  type Mark,
  runStatus,
  SUPPRESSED_STATUS,
  showsCoordinateSystems,
  showsLoadCases,
  type TreeNodeId,
  treeNodes,
  worst,
} from "../setup/spec";
import type { Setup } from "../setup/useSimulation";
import { LOAD_ICONS, SUPPORT_ICONS } from "./Ribbon";
import { ContextMenu, type ContextMenuItem } from "../ui/ContextMenu";
import { Notice } from "../ui";
import { Loading } from "../ui/Loading";
import { gateWords } from "../viewer/meshQuality";
import { QualityBadge } from "./MeshQualityPanels";
import { type Foldable, type Folding, LONG_LIST, shownItems, useFolds } from "./treeFold";
import { heldProps, useHeld } from "../session/held";

/**
 * The tree card's lengths at the smallest window the workbench is designed for, 1280 by 720, in
 * pixels (M25.8, ADR-348 items 10 and 13): the tutorial's tree must stand there without a scroll
 * bar. `frame.css` draws with the same numbers (`--tree-row`, `--tree-head`, the shell's rows):
 * change both together; the tree's test holds the two equal and the tutorial's rows to the room.
 */
export const TREE_FRAME = {
  /** One row of the tree. */
  row: 20,
  /** The card's head, with its name and Find. */
  head: 26,
  /** The card's own padding and border, top and bottom together. */
  card: 14,
  /** The room kept above and below the card. */
  margins: 16,
  /** The window, and what stands above and below the cards: the title bar, the ribbon with every group shown (ADR-348 item 4) and the status bar. */
  window: 720,
  titleBar: 44,
  ribbon: 112,
  statusBar: 28,
} as const;

/** How tall the tree's card is with this many rows, and how tall it may be at 1280 by 720. */
export function treeCardHeight(rows: number): number {
  return TREE_FRAME.head + rows * TREE_FRAME.row + TREE_FRAME.card;
}
export const TREE_ROOM = TREE_FRAME.window - TREE_FRAME.titleBar - TREE_FRAME.ribbon - TREE_FRAME.statusBar - TREE_FRAME.margins;

/** How a mark is read out, after the name of what carries it. */
export const markLabels: Record<Mark, string> = {
  complete: "complete",
  incomplete: "incomplete",
  error: "has a problem",
  suppressed: "suppressed",
};

/**
 * How the orange outline is read out, as the row's description (SPEC 13.6, M19.12d). The tooltip
 * already gives the row's notes, which are what the warnings say.
 */
export const WARNED_LABEL = "warning in Messages";

/** How the "outdated" mark is read out, as the row's description (SPEC 13.6, M20.10b). */
export const OUTDATED_DESCRIPTION = "outdated: a newer preparation exists";

/** A preparation listed under its geometry (SPEC 13.1, M20.10b). */
export interface PreparationRow {
  /** The row's id: `preparationItem` of the preparation's. */
  item: string;
  label: string;
  current: boolean;
}

/** Whether a row's name holds what is typed in the find field: letter case and runs of spaces aside. */
export function matchesFind(label: string, text: string): boolean {
  const wanted = text.trim().replace(/\s+/g, " ").toLowerCase();
  return wanted !== "" && label.replace(/\s+/g, " ").toLowerCase().includes(wanted);
}

/** What is typed in the tree's find field, which every row reads. */
const FindText = createContext("");

/** Opens a row's menu, and the row whose menu is open. */
const RowMenu = createContext<{ open: string | null; ask: (event: MouseEvent<HTMLElement>, id: string, label: string) => void }>({
  open: null,
  ask: () => {},
});

/** The icon of each fixed node of the open simulation. */
const NODE_ICONS: Record<TreeNodeId, LucideIcon> = {
  analysis: Activity,
  bodies: Boxes,
  selections: Bookmark,
  bonds: Link2,
  meshes: Grid3x3,
  materials: Layers,
  supports: Anchor,
  loads: Zap,
  control: Settings2,
  outputs: FileOutput,
  runs: Play,
  report: FileText,
};

/** The mark of a geometry by how far its import has come. */
export const geometryMarks: Record<GeometryStatus, Mark> = {
  importing: "incomplete",
  needs_unit: "incomplete",
  unconfirmed: "incomplete",
  ready: "complete",
  failed: "error",
  // Its owner's own choice, not a fault: the file is there to be uploaded again (M24.36).
  cancelled: "incomplete",
};

/**
 * A geometry's mark: its import's state, and an error where the geometry check found one that
 * stops a simulation (SPEC 3.2, M20.10a; `block` is known for the geometry shown only).
 */
export function geometryStatusOf(geometry: GeometryView, block: string | null = null): ItemStatus {
  if (geometry.status === "ready" && block !== null) return { mark: "error", notes: [block] };
  return { mark: geometryMarks[geometry.status], notes: (geometry.status === "failed" || geometry.status === "cancelled") && geometry.problem ? [geometry.problem] : [] };
}

interface RowProps {
  id: string;
  label: string;
  /** A word shown after the label, such as which mesh runs use. */
  badge?: string;
  /** The row's mark; null for a row without one, such as a simulation that is not open. */
  status: ItemStatus | undefined | null;
  current: boolean;
  onSelect: (id: string) => void;
  depth?: number;
  icon: LucideIcon;
  /** In Simple mode, what differs from the defaults among the row's L2 and L3 settings. */
  advanced?: readonly string[];
  /** Whether a warning of the Messages pane points at the row: the orange outline (SPEC 13.6). */
  warned?: boolean;
  /** Why the row is outdated (SPEC 13.6, M20.10b): circular arrows with a warning after its mark. */
  outdated?: string;
  /** A mesh's quality (SPEC 4.4, M20.9c): the green, yellow or red badge of its grade. */
  grade?: MeshQuality | null;
}

/** A row of the tree with the rows under it. */
interface TreeItem extends RowProps, Foldable<TreeItem> {
  /** A folder that only holds rows (M22.36): it opens no panel, so a click on it folds or unfolds it. */
  folder?: boolean;
}

function Row({
  id,
  label,
  status,
  current,
  onSelect,
  depth = 0,
  icon: Icon,
  badge,
  advanced,
  warned = false,
  outdated,
  grade,
  folded,
  onFold,
  folder = false,
}: RowProps & {
  /** Whether the rows under it are folded away; absent where there is nothing to fold. */
  folded?: boolean;
  onFold?: (folded: boolean) => void;
  folder?: boolean;
}) {
  const mark = status === null ? null : (status?.mark ?? "incomplete");
  const changed = advanced !== undefined && advanced.length > 0;
  // A folder has no panel to open, so Find, which opens what it finds, passes over it.
  const found = matchesFind(label, useContext(FindText)) && !folder;
  const menu = useContext(RowMenu);
  // "Hex bolt M10x40 (3)": the number is all that tells an assembly's bolts apart, so the name is
  // cut before it and not after.
  const numbered = /^(.*\S)(\s\(\d+\))$/.exec(label);
  const notes = [
    ...(outdated === undefined ? [] : [outdated]),
    // A mark whose note says the same as the outdated mark's says it once.
    ...(status?.notes ?? []).filter((note) => note !== outdated),
    ...(changed ? [`Advanced settings changed: ${advanced.join(" ")}`] : []),
  ];
  const descriptions = [
    ...(warned ? [WARNED_LABEL] : []),
    ...(outdated === undefined ? [] : [OUTDATED_DESCRIPTION]),
    ...(grade == null ? [] : [gateWords(grade.gate).text]),
  ];
  // The left arrow folds the row and the right one unfolds it, as in every other tree.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const wanted = event.key === "ArrowLeft" ? true : event.key === "ArrowRight" ? false : null;
    if (wanted === null || folded === undefined || folded === wanted || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    onFold?.(wanted);
  };
  return (
    <button
      type="button"
      className={`tree-row tree-depth-${depth}${found ? " tree-row-found" : ""}${warned ? " tree-row-warned" : ""}${mark === "suppressed" ? " tree-row-suppressed" : ""}`}
      data-found={found ? "" : undefined}
      data-warned={warned ? "" : undefined}
      data-outdated={outdated === undefined ? undefined : ""}
      data-menu={menu.open === id ? "" : undefined}
      aria-current={current ? "true" : undefined}
      aria-expanded={folder ? !folded : undefined}
      aria-label={[
        badge === undefined ? label : `${label} (${badge})`,
        ...(mark === null ? [] : [markLabels[mark]]),
        ...(changed ? [ADVANCED_CHANGED] : []),
      ].join(", ")}
      // The outline and the outdated mark are said after the name, not in it, so a row keeps its
      // name while they come and go.
      aria-description={descriptions.length === 0 ? undefined : descriptions.join("; ")}
      title={notes.join(" ")}
      onClick={() => onSelect(id)}
      onKeyDown={onKeyDown}
      onContextMenu={(event) => menu.ask(event, id, label)}
    >
      <Icon className="tree-icon" size={15} strokeWidth={1.8} aria-hidden="true" />
      {/* A long name is cut at the row's end: the whole of it is in the tip, before the row's notes. */}
      <span className="tree-label" title={[label, ...notes].join("\n")}>
        {numbered === null ? (
          label
        ) : (
          <>
            <span className="tree-label-name">{numbered[1]}</span>
            <span className="tree-label-number">{numbered[2]}</span>
          </>
        )}
      </span>
      {badge !== undefined && <span className="tree-badge">{badge}</span>}
      {grade != null && <QualityBadge quality={grade} />}
      {changed && <SlidersHorizontal className="tree-advanced" size={12} strokeWidth={2} aria-hidden="true" />}
      {/* One mark to a row (M25.8): a graded mesh that is complete shows its grade's mark alone,
          which is green where the gate passed. A mesh with something missing or wrong keeps both. */}
      {mark !== null && !(grade != null && mark === "complete") && <span className={`mark mark-${mark}`} aria-hidden="true" />}
      {outdated !== undefined && <RefreshCw className="tree-outdated" size={12} strokeWidth={2.2} aria-hidden="true" />}
    </button>
  );
}

/** The rows of one level, each with the rows under it. */
function Branch({
  items,
  folding,
  inSight,
  within = false,
}: {
  items: readonly TreeItem[];
  folding: Folding;
  /** The rows that stay in view in a folded one: the row that is open, and those Find has found. */
  inSight: (item: TreeItem) => boolean;
  /** Whether a row above is folded: only the way to what stays in view is drawn, with nothing to fold. */
  within?: boolean;
}) {
  return (
    <ul className="tree">
      {items.map((item) => {
        const { items: under = [], startsFolded: _, folder, ...row } = item;
        const folded = under.length === 0 ? undefined : within || folding.isFolded(item);
        const shown = shownItems(item, folded === true, inSight);
        // A row folded over another that a warning points at, or that is outdated, carries its mark.
        const away = folded === true ? under.flatMap(everyRow).filter((r) => !inSight(r)) : [];
        const onFold = (next: boolean) => folding.fold(item.id, next);
        const toggles = folded !== undefined && !within;
        return (
          <li key={item.id} className={folder ? "tree-folder" : undefined}>
            {toggles && (
              <button
                type="button"
                className="tree-fold"
                // The arrow keys fold from the row itself, so Tab passes from row to row as before.
                tabIndex={-1}
                aria-expanded={!folded}
                aria-label={`Items under ${item.label}`}
                title={folded ? "Unfold (right arrow)" : "Fold (left arrow)"}
                onClick={() => onFold(!folded)}
              >
                {folded ? <ChevronRight size={12} strokeWidth={2.2} aria-hidden="true" /> : <ChevronDown size={12} strokeWidth={2.2} aria-hidden="true" />}
              </button>
            )}
            <Row
              {...row}
              folder={folder}
              folded={toggles ? folded : undefined}
              onFold={onFold}
              onSelect={folder ? () => onFold(!folded) : item.onSelect}
              warned={row.warned || away.some((r) => r.warned)}
              outdated={row.outdated ?? away.find((r) => r.outdated !== undefined)?.outdated}
            />
            {shown.length > 0 && <Branch items={shown} folding={folding} inSight={inSight} within={folded} />}
          </li>
        );
      })}
    </ul>
  );
}

/** A row and every row under it. */
function everyRow(item: TreeItem): TreeItem[] {
  return [item, ...(item.items ?? []).flatMap(everyRow)];
}

/**
 * The open simulation's mark: the worst of its items, leaving out the meshes runs do not use
 * (M15.2), which do not stop a run.
 */
export function simulationStatus(spec: SimulationSpec, statuses: ReadonlyMap<string, ItemStatus>): ItemStatus {
  const chosen = chosenMeshId(spec);
  const unused = new Set(
    namedMeshes(spec)
      .filter((m) => m.id !== chosen)
      .flatMap((m) => [m.id, ...controlsOf(m).map((c) => c.item.id)]),
  );
  return worst([...statuses].flatMap(([id, status]) => (unused.has(id) ? [] : [status])));
}

/** The tree's icon of an item of a mesh's Size or Method group (M20.10f): its command's. */
function controlIcon(control: MeshControl): LucideIcon {
  switch (control.kind) {
    case "local":
      return control.item.scope === "vertices" ? Dot : Scan;
    case "divisions":
      return SeparatorHorizontal;
    case "region":
      return control.item.shape === "sphere" ? Globe : SquareDashed;
    case "gap":
      return Columns2;
    case "method":
      return Shapes;
  }
}

export function SimulationTree({
  projectId = "",
  projectName,
  geometries,
  geometry,
  simulations,
  openSimulationId,
  setup,
  statuses,
  selected,
  onSelect,
  onPickGeometry,
  onPickSimulation,
  onStart,
  startBlock = null,
  startAsks = false,
  starting,
  startProblem,
  units,
  bodyLabels,
  runs = [],
  shownRunId = null,
  onPickRun,
  advanced,
  warned,
  outdated,
  preparations = [],
  suppressed = [],
  findAsked = 0,
  grades,
  menuOf,
}: {
  /** The open project, whose folded rows the browser remembers (M22.36). */
  projectId?: string;
  /** The open project's name, the tree's title; null while it loads. */
  projectName: string | null;
  /** The project's geometries, newest first. */
  geometries: readonly GeometryView[];
  /** The geometry shown, as it is now; its row is the one marked current. */
  geometry: GeometryView | null;
  /** The project's simulations, newest first. */
  simulations: readonly SimulationView[];
  /** The simulation open in the tree, or null. */
  openSimulationId: string | null;
  setup: Setup;
  statuses: ReadonlyMap<string, ItemStatus>;
  selected: string;
  onSelect: (id: string) => void;
  /** Shows one of the project's geometries, with its newest simulation. */
  onPickGeometry: (id: string) => void;
  /** Opens one of the project's simulations, with its geometry. */
  onPickSimulation: (id: string) => void;
  onStart: () => void;
  /** Why a simulation cannot be set up on the geometry shown (SPEC 3.2, M20.10a), or null. */
  startBlock?: string | null;
  /** Whether Start setup asks a person to accept what the geometry check found first (M22.38). */
  startAsks?: boolean;
  starting: boolean;
  startProblem?: string;
  /** Shown under the tree. */
  units?: ReactNode;
  /** What each body is called (M4.1): its part name, or "Body <tag>". */
  bodyLabels?: ReadonlyMap<number, string>;
  /** The open simulation's runs, newest first (M15.3). */
  runs?: readonly RunView[];
  /** The run whose panel is shown. */
  shownRunId?: string | null;
  /** Opens a run's panel. */
  onPickRun?: (id: string) => void;
  /** In Simple mode, the rows whose L2 or L3 settings are not their defaults, with what differs (M19.2d). */
  advanced?: ReadonlyMap<string, readonly string[]>;
  /** The rows a warning of the Messages pane points at, which carry the orange outline (M19.12d). */
  warned?: ReadonlySet<string>;
  /** The rows that carry the "outdated" mark, with why (SPEC 13.6, M20.10b). */
  outdated?: ReadonlyMap<string, string>;
  /** The shown geometry's preparations, listed under it once it has more than its first (M20.10b). */
  preparations?: readonly PreparationRow[];
  /**
   * The bodies the open simulation's preparation suppressed (M20.10c), listed after its bodies with
   * the suppressed mark: tree item and name.
   */
  suppressed?: readonly { item: string; label: string }[];
  /** Counts the presses of F3: each one opens the find field and gives it the keys (M19.12a). */
  findAsked?: number;
  /** Each named mesh's latest ready mesh's quality, whose grade its row's badge shows (M20.9c). */
  grades?: ReadonlyMap<string, MeshQuality>;
  /** What a right click on a row offers (M22.18); nothing opens where it is empty. */
  menuOf?: (id: string) => ContextMenuItem[];
}) {
  // An account held to reading (M22.2): what writes here is greyed, with the reason.
  const held = useHeld();
  const open = setup.kind === "open" ? setup : null;
  const folding = useFolds(projectId);
  const nav = useRef<HTMLElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [finding, setFinding] = useState(false);
  const [findText, setFindText] = useState("");
  const [foundCount, setFoundCount] = useState(0);
  const findId = useId();
  useEffect(() => {
    if (findAsked === 0) return;
    setFinding(true);
  }, [findAsked]);
  useEffect(() => {
    if (!finding) return;
    void findAsked;
    field.current?.focus();
    field.current?.select();
  }, [finding, findAsked]);
  // How many rows hold what is typed, counted from what is drawn, which every render may change;
  // only while the find field is open.
  useLayoutEffect(() => {
    if (!finding) return;
    setFoundCount(nav.current?.querySelectorAll(".tree-row[data-found]").length ?? 0);
  });
  // The menu of a row (M22.18): opened by a right click, or by Shift+F10 or the menu key, whose
  // click has no place of its own on some browsers and then opens at the row.
  const [menu, setMenu] = useState<{ id: string; label: string; at: { x: number; y: number } } | null>(null);
  const menuRow = useRef<HTMLElement | null>(null);
  const itemsOf = useRef(menuOf);
  itemsOf.current = menuOf;
  const askMenu = useCallback((event: MouseEvent<HTMLElement>, id: string, label: string) => {
    if ((itemsOf.current?.(id) ?? []).length === 0) return;
    event.preventDefault();
    const row = event.currentTarget;
    const { left, bottom } = row.getBoundingClientRect();
    menuRow.current = row;
    setMenu({ id, label, at: event.clientX === 0 && event.clientY === 0 ? { x: left + 24, y: bottom } : { x: event.clientX, y: event.clientY } });
  }, []);
  const closeMenu = useCallback(() => setMenu(null), []);
  const openMenuId = menu?.id ?? null;
  const rowMenu = useMemo(() => ({ open: openMenuId, ask: askMenu }), [openMenuId, askMenu]);
  const menuItems = menu === null ? [] : (menuOf?.(menu.id) ?? []);
  const closeFind = () => {
    setFinding(false);
    setFindText("");
    nav.current?.querySelector<HTMLButtonElement>('.tree-row[aria-current="true"]')?.focus();
  };
  /** Opens the row found after the one open (before it with `back`), round to the first. */
  const openFound = (back: boolean) => {
    const rows = [...(nav.current?.querySelectorAll<HTMLButtonElement>(".tree-row[data-found]") ?? [])];
    if (rows.length === 0) return;
    const at = rows.findIndex((row) => row.getAttribute("aria-current") === "true");
    const next = at === -1 ? (back ? rows.length - 1 : 0) : (at + (back ? -1 : 1) + rows.length) % rows.length;
    const row = rows[next];
    row?.click();
    row?.scrollIntoView?.({ block: "nearest" });
  };
  const onFindKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      openFound(event.shiftKey);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeFind();
    }
  };
  const row = (id: string, label: string, icon: LucideIcon, depth = 0, status = statuses.get(id), badge?: string): TreeItem => ({
    id,
    label,
    icon,
    status,
    current: selected === id,
    onSelect,
    depth,
    badge,
    advanced: advanced?.get(id),
    warned: warned?.has(id),
    outdated: outdated?.get(id),
    grade: grades?.get(id),
  });
  const geometryStatus = (listed: GeometryView): ItemStatus =>
    geometry?.id === listed.id ? geometryStatusOf(geometry, startBlock) : geometryStatusOf(listed);
  const runRows = [...runs].reverse().map(
    (run): TreeItem => ({
      id: run.id,
      label: runName(run),
      icon: Play,
      status: runStatus(run),
      current: selected === "run" && shownRunId === run.id,
      onSelect: (id) => onPickRun?.(id),
      depth: 1,
      warned: warned?.has(run.id),
    }),
  );
  const items: TreeItem[] = [
    {
      id: "geometry",
      label: "Geometries",
      icon: Shapes,
      status: null,
      current: false,
      onSelect,
      items: geometries.map((listed) => ({
        id: listed.id,
        label: listed.name,
        icon: FileBox,
        status: geometryStatus(listed),
        // A Warning of its geometry check, which Messages points at Check geometry (M22.38).
        warned: geometry?.id === listed.id && warned?.has("check"),
        current: selected === "geometry" && geometry?.id === listed.id,
        onSelect: onPickGeometry,
        depth: 1,
        items:
          geometry?.id !== listed.id
            ? []
            : preparations.map((preparation) => ({
                id: preparation.item,
                label: preparation.label,
                icon: History,
                status: null,
                current: selected === preparation.item,
                onSelect,
                depth: 2,
                badge: preparation.current ? "current" : undefined,
              })),
      })),
    },
    {
      id: "simulations",
      label: "Simulations",
      icon: FlaskConical,
      status: null,
      current: selected === "simulations",
      onSelect,
      items: simulations.map((simulation) => {
        const isOpen = open !== null && open.id === simulation.id;
        return {
          id: simulation.id,
          label: simulation.name,
          icon: FlaskConical,
          status: isOpen ? simulationStatus(open.spec, statuses) : null,
          current: selected === "simulation" && openSimulationId === simulation.id,
          onSelect: onPickSimulation,
          depth: 1,
          outdated: isOpen ? outdated?.get("bodies") : undefined,
          items: isOpen ? openSimulation({ spec: open.spec, statuses, row, bodyLabels, suppressed, runRows }) : [],
        };
      }),
    },
  ];
  const wanted = finding ? findText : "";
  const inSight = (item: TreeItem) => item.current || (matchesFind(item.label, wanted) && !item.folder);
  return (
    <nav ref={nav} className="pane pane-tree" aria-label="Simulation tree">
      <div className="tree-head">
        <h2 className="pane-title" title={projectName ?? undefined}>
          Model tree
        </h2>
        <button
          type="button"
          className="tree-find-open"
          aria-label="Find in tree"
          aria-keyshortcuts="F3"
          aria-pressed={finding}
          title="Find in tree (F3)"
          onClick={() => (finding ? closeFind() : setFinding(true))}
        >
          <Search size={14} aria-hidden="true" />
        </button>
      </div>
      {finding && (
        <div className="tree-find">
          <input
            ref={field}
            type="text"
            aria-label="Find in tree"
            aria-describedby={findId}
            placeholder="Find in tree"
            value={findText}
            onChange={(event) => setFindText(event.target.value)}
            onKeyDown={onFindKey}
          />
          <button type="button" className="tree-find-close" aria-label="Close find" title="Close find (Esc)" onClick={closeFind}>
            <X size={13} aria-hidden="true" />
          </button>
          <span id={findId} className="tree-find-count" aria-live="polite">
            {findText.trim() === "" ? "Type a name; Enter opens the next row found" : foundCount === 0 ? "Nothing found" : `${foundCount} found; Enter opens the next`}
          </span>
        </div>
      )}
      <RowMenu.Provider value={rowMenu}>
      <FindText.Provider value={wanted}>
      <Branch items={items} folding={folding} inSight={inSight} />
      </FindText.Provider>
      </RowMenu.Provider>
      {/* A row that is gone, or has nothing left to delete, closes its menu. */}
      {menu !== null && menuItems.length > 0 && (
        <ContextMenu key={`${menu.id}:${menu.at.x}:${menu.at.y}`} at={menu.at} label={menu.label} items={menuItems} from={menuRow} onClose={closeMenu} />
      )}
      {setup.kind === "none" && geometry !== null && geometry.status !== "failed" && geometry.status !== "cancelled" && geometry.status !== "ready" && (
        <p className="pane-empty tree-note">Confirm the geometry's length unit to start the setup.</p>
      )}
      {setup.kind === "loading" && <Loading label="Loading the setup…" lines={4} compact />}
      {setup.kind === "failed" && (
        <p className="form-problem tree-note" role="alert">
          {setup.problem}
        </p>
      )}
      {setup.kind === "absent" && (
        <div className="tree-note">
          <button type="button" onClick={onStart} {...heldProps(held, starting || startBlock !== null)}>
            Start setup
          </button>
          {startBlock !== null ? (
            <p className="form-problem" role="alert">
              {startBlock}
            </p>
          ) : (
            <>
              {startAsks && <Notice kind="warn">{ASKS_FIRST}</Notice>}
              <p className="field-hint">
                Starts a simulation on {geometry?.name ?? "the geometry"}. The geometry's length unit is locked once the setup
                starts.
              </p>
            </>
          )}
          {startProblem && (
            <p className="form-problem" role="alert">
              {startProblem}
            </p>
          )}
        </div>
      )}
      {units && <div className="tree-note tree-units">{units}</div>}
    </nav>
  );
}

/** The rows of the open simulation, under its own row, in SPEC 2.1's order (M19.15, ADR-187). */
function openSimulation({
  spec,
  statuses,
  row,
  bodyLabels,
  suppressed,
  runRows,
}: {
  spec: SimulationSpec;
  /** The bodies suppressed by the preparation's recipe (M20.10c), which the setup no longer lists. */
  suppressed: readonly { item: string; label: string }[];
  /** The rows of the simulation's runs, under Runs. */
  runRows: readonly TreeItem[];
  statuses: ReadonlyMap<string, ItemStatus>;
  row: (id: string, label: string, icon: LucideIcon, depth?: number, status?: ItemStatus, badge?: string) => TreeItem;
  bodyLabels?: ReadonlyMap<number, string>;
}): TreeItem[] {
  const meshes = namedMeshes(spec);
  const chosen = chosenMeshId(spec);
  const icon = (group: "supports" | "loads", type: string): LucideIcon =>
    group === "supports"
      ? (SUPPORT_ICONS[type as keyof typeof SUPPORT_ICONS] ?? Anchor)
      : (LOAD_ICONS[type as keyof typeof LOAD_ICONS] ?? Zap);
  /** The rows under a fixed node, or none. */
  const under = (id: TreeNodeId): readonly TreeItem[] => {
    switch (id) {
      case "bodies":
        return [
          ...bodyRows("bodies:list", "Bodies", Boxes, spec.bodies, (body, depth) =>
            row(bodyItem(body.tag), bodyLabels?.get(body.tag) ?? `Body ${body.tag}`, Box, depth),
          ),
          ...bodyRows("bodies:suppressed", "Suppressed", Boxes, suppressed, (body, depth) => row(body.item, body.label, Box, depth, SUPPRESSED_STATUS)),
          // Coordinate systems sit under Geometry (SPEC 2.1).
          ...(showsCoordinateSystems(spec)
            ? [
                {
                  ...row("coordinates", "Coordinate systems", Axis3d, 1),
                  items: (spec.coordinateSystems ?? []).map((c) => row(c.id, c.name, Axis3d, 2)),
                },
              ]
            : []),
        ];
      case "selections":
        return (spec.selections ?? []).map((s) => row(s.id, s.name, Bookmark, 1));
      case "meshes":
        return meshes.map((mesh) => ({
          ...row(mesh.id, mesh.name, Grid3x3, 1, statuses.get(mesh.id), meshes.length > 1 && mesh.id === chosen ? "for runs" : undefined),
          items: controlsOf(mesh).map((control) => row(control.item.id, control.item.name, controlIcon(control), 2)),
        }));
      case "materials":
        return spec.materials.map((m) => row(m.id, m.name, Palette, 1));
      case "supports":
      case "loads":
        return [
          ...(id === "supports" ? spec.supports : spec.loads).map((item) => row(item.id, item.name, icon(id, item.type), 1)),
          // Load cases and combinations (M21.4) follow the loads they group.
          ...(id === "loads" && showsLoadCases(spec) ? [row("loadCases", LOAD_CASES_NAME, ListOrdered, 1)] : []),
        ];
      case "runs":
        return runRows;
      default:
        return [];
    }
  };
  return treeNodes(spec).map(({ id, name }) => ({
    ...row(id, name, id === "loads" && isThermal(spec) ? Thermometer : NODE_ICONS[id]),
    items: under(id),
  }));
}

/**
 * The rows of a list of bodies: as they are while there are few, and in a folder of their own that
 * starts folded once there are more than a glance takes in (M22.36), so that what stands under them
 * in the tree is in view.
 */
function bodyRows<Body>(id: string, name: string, icon: LucideIcon, bodies: readonly Body[], rowOf: (body: Body, depth: number) => TreeItem): TreeItem[] {
  if (bodies.length <= LONG_LIST) return bodies.map((body) => rowOf(body, 1));
  const items = bodies.map((body) => rowOf(body, 2));
  // Suppressed bodies count for nothing in their group (SPEC 13.6): a folder of them has no mark.
  const counted = items.flatMap(({ status }) => (status == null || status.mark === "suppressed" ? [] : [status]));
  const status = counted.length === 0 ? null : worst(counted);
  return [{ id, label: name, icon, badge: String(bodies.length), status, current: false, onSelect: () => {}, depth: 1, folder: true, startsFolded: true, items }];
}
