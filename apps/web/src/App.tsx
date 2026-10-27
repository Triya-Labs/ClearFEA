// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  bodyLabels as labelBodies,
  bondIsTied,
  chosenMeshId,
  namedMeshes,
  supportEdges,
  type GeometryView,
  type IsotropicMaterial,
  type LocalMeshScope,
  type LocalMeshSize,
  DEFAULT_SOLVER,
  DEFAULT_STOP_MULTIPLIER,
  elementLimitProblem,
  preRunProblems,
  sameMeshSettings,
  specRunKind,
  specSolver,
  type SessionUser,
  type SimulationSpec,
  type SimulationView,
  specBonds,
  systemUnit,
} from "@clearfea/spec";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AdminPage } from "./admin/AdminPage";
import { fetchSession, signOut } from "./api/session";
import { WalletPage } from "./billing/WalletPage";
import { ProfilePage } from "./profile/ProfilePage";
import { GeometryPanel } from "./geometry/GeometryPanel";
import type { StepPreview } from "./geometry/stepPreview";
import { HomePage } from "./home/HomePage";
import { storeThumbnail } from "./home/thumbnail";
import { TestJobs } from "./jobs/TestJobs";
import { AppHeader } from "./layout/AppHeader";
import { Ribbon } from "./layout/Ribbon";
import { SettingsPanel } from "./layout/SettingsPanel";
import { SimulationTree } from "./layout/SimulationTree";
import { StatusBar } from "./layout/StatusBar";
import { type Theme, useTheme } from "./layout/theme";
import { Viewer } from "./layout/Viewer";
import { SignIn } from "./session/SignIn";
import { BodiesPanel, BodyPanel } from "./setup/BodyPanels";
import { BondsPanel } from "./setup/BondPanels";
import { CoordinateSystemPanel, CoordinateSystemsPanel } from "./setup/CoordinatePanels";
import { AnalysisPanel, GroupPanel, LoadPanel, MaterialPanel, SupportPanel } from "./setup/ItemPanels";
import { MaterialChooser } from "./setup/MaterialLibrary";
import { LocalSizePanel, MeshesPanel, MeshPanel } from "./setup/MeshPanel";
import { useDisplayUnits } from "./setup/displayUnits";
import { ReportPanel } from "./setup/ReportPanel";
import {
  DEFORMATIONS,
  QUANTITY_GROUPS,
  ComponentsField,
  offersComponents,
  type ResultChoice,
  type RunBlocker,
  RunPanel,
  SimulationControlPanel,
} from "./setup/RunPanel";
import { RunsPanel } from "./setup/RunsPanel";
import { useEstimate } from "./setup/useEstimate";
import {
  addLoad,
  addCoordinateSystem,
  shownTriad,
  addLocalSize,
  addMaterial,
  addNamedMesh,
  addSupport,
  bodyOf,
  chooseMesh,
  deleteNamedMesh,
  EDGES_NOT_KEPT,
  facesOf,
  type Group,
  type ItemStatus,
  type LoadType,
  localSizeMesh,
  localSizeOf,
  meshIsCurrent,
  meshStatus,
  meshView,
  namedMeshOf,
  renameNamedMesh,
  updateNamedMesh,
  reportStatus,
  runStatus,
  type SupportType,
  setupStatus,
} from "./setup/spec";
import { useMaterials } from "./setup/useMaterials";
import { useMesh } from "./setup/useMesh";
import { useRun } from "./setup/useRun";
import { useSimulation } from "./setup/useSimulation";
import { JobStrip } from "./workbench/JobStrip";
import { SimulationPanel, SimulationsPanel } from "./workbench/SimulationPanels";
import { useProjectContents } from "./workbench/useProjectContents";
import { UnitSystemField } from "./units/QuantityInput";
import type { Deformation } from "./layout/Viewer";
import {
  componentName,
  isModalRun,
  isThermalRun,
  QUANTITIES,
  type Quantity,
  runChoice,
  runQuantities,
} from "./viewer/resultFields";
import { UNIT_SYSTEMS, UnitSystemProvider } from "./units/system";
import { useProject } from "./units/useProject";
import { type Page, pageOf, projectPath, WORKBENCH_PATH } from "./pages";

type SessionState =
  | { kind: "checking" }
  | { kind: "signedOut"; notice?: string }
  | { kind: "signedIn"; user: SessionUser };

/** The page the address names, as far as this component draws it: a project, else the home. */
function currentPage(): Page {
  return pageOf(window.location.pathname);
}

const GROUPS: readonly string[] = ["materials", "supports", "loads"] satisfies Group[];

/** The group a material, support or load belongs to, or null when the id names none. */
function groupOf(spec: SimulationSpec, id: string): Group | null {
  if (spec.materials.some((m) => m.id === id)) return "materials";
  if (spec.supports.some((s) => s.id === id)) return "supports";
  if (spec.loads.some((l) => l.id === id)) return "loads";
  return null;
}

/**
 * Sign-in form until a user is signed in, then the projects home at /app (M14.3) or a project's
 * workbench at /app/p/<id>. Moving between them changes the address without loading the page
 * again; the browser's back button goes back. The wallet and admin pages are drawn over either.
 */
export function App() {
  const [session, setSession] = useState<SessionState>({ kind: "checking" });
  const [page, setPage] = useState<Page>(currentPage);
  // The wallet page (M8.1), drawn over the page so the page keeps its state.
  const [walletOpen, setWalletOpen] = useState(false);
  // The admin page (M10.3), drawn over the page the same way, for the admin only.
  const [adminOpen, setAdminOpen] = useState(false);
  // The profile page (M15.4), drawn over the page the same way.
  const [profileOpen, setProfileOpen] = useState(false);
  const [theme, setTheme] = useTheme();

  useEffect(() => {
    let current = true;
    fetchSession().then((result) => {
      if (!current) return;
      if (result.kind === "ok") setSession({ kind: "signedIn", user: result.value });
      else if (result.kind === "signedOut") setSession({ kind: "signedOut" });
      else setSession({ kind: "signedOut", notice: result.problem });
    });
    return () => {
      current = false;
    };
  }, []);

  useEffect(() => {
    const back = () => setPage(currentPage());
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);

  const navigate = useCallback((path: string) => {
    window.history.pushState(null, "", path);
    setPage(currentPage());
    setWalletOpen(false);
    setAdminOpen(false);
    setProfileOpen(false);
  }, []);

  const signedOut = useCallback((notice?: string) => {
    setSession({ kind: "signedOut", notice });
    setWalletOpen(false);
    setAdminOpen(false);
    setProfileOpen(false);
    setProfileOpen(false);
  }, []);

  async function leave() {
    await signOut();
    signedOut();
  }

  if (session.kind !== "signedIn") {
    return (
      <div className="signin-page">
        {session.kind === "signedOut" && (
          <SignIn
            notice={session.notice}
            onSignedIn={(user) => setSession({ kind: "signedIn", user })}
          />
        )}
        <StatusBar />
      </div>
    );
  }

  const { user } = session;
  const statusBar = (
    <StatusBar
      user={user}
      onSignOut={leave}
      onWallet={() => {
        setAdminOpen(false);
        setProfileOpen(false);
        setWalletOpen(true);
      }}
      onProfile={() => {
        setAdminOpen(false);
        setWalletOpen(false);
        setProfileOpen(true);
      }}
      onAdmin={
        user.admin
          ? () => {
              setWalletOpen(false);
              setProfileOpen(false);
              setAdminOpen(true);
            }
          : undefined
      }
    />
  );
  const overlays = (
    <>
      {walletOpen && <WalletPage onClose={() => setWalletOpen(false)} onSignedOut={signedOut} />}
      {adminOpen && <AdminPage onClose={() => setAdminOpen(false)} onSignedOut={signedOut} />}
      {profileOpen && (
        <ProfilePage
          onClose={() => setProfileOpen(false)}
          onSignedOut={signedOut}
          onChanged={(profile) =>
            setSession((now) => (now.kind === "signedIn" ? { ...now, user: { ...now.user, name: profile.name } } : now))
          }
        />
      )}
    </>
  );

  if (page.kind === "project") {
    return (
      <Workbench
        key={page.id}
        projectId={page.id}
        user={user}
        theme={theme}
        onTheme={setTheme}
        onHome={() => navigate(WORKBENCH_PATH)}
        onSignedOut={signedOut}
        statusBar={statusBar}
        overlays={overlays}
      />
    );
  }
  return (
    <HomePage
      user={user}
      theme={theme}
      onTheme={setTheme}
      onOpenProject={(id) => navigate(projectPath(id))}
      onSignedOut={signedOut}
      statusBar={statusBar}
      overlays={overlays}
    />
  );
}

/**
 * One project's workbench: the header and ribbon across the top (UI redesign, ADR-094), tree on
 * the left, viewer in the centre, settings on the right, status bar along the bottom.
 */
function Workbench({
  projectId,
  user,
  theme,
  onTheme: setTheme,
  onHome,
  onSignedOut: signedOut,
  statusBar,
  overlays,
}: {
  projectId: string;
  user: SessionUser;
  theme: Theme;
  onTheme: (next: Theme) => void;
  onHome: () => void;
  onSignedOut: (notice?: string) => void;
  statusBar: ReactNode;
  overlays: ReactNode;
}) {
  const [geometry, setGeometry] = useState<GeometryView | null>(null);
  // What the tree has open (M15.1, ADR-115): the geometry shown and the simulation open on it.
  // Undefined until the project's lists are loaded and the newest simulation or geometry is picked.
  const [shownGeometryId, setShownGeometryId] = useState<string | null | undefined>(undefined);
  /** The browser's picture of a STEP file being imported (M16.3). */
  const [stepPreview, setStepPreview] = useState<StepPreview | null>(null);
  const [openSimulationId, setOpenSimulationId] = useState<string | null>(null);
  const contents = useProjectContents(projectId, signedOut);
  const { putGeometry, putSimulation } = contents;
  const geometries = contents.state.kind === "loaded" ? contents.state.geometries : [];
  const simulationList = contents.state.kind === "loaded" ? contents.state.simulations : [];
  const [selection, setSelection] = useState<ReadonlySet<number>>(new Set());
  // Edges picked in the viewer while a local size on edges is open (M2.8), or a support picking
  // edges (ADR-105).
  const [edgeSelection, setEdgeSelection] = useState<ReadonlySet<number>>(new Set());
  // Whether an open fixed support or prescribed displacement picks edges instead of faces.
  const [supportPicksEdges, setSupportPicksEdges] = useState(false);
  // The tree item whose settings are shown: "geometry", a group, or a spec item's id.
  // The open item; "mesh" stands for the mesh runs use (M15.2), which `selected` below names.
  const [picked, setSelected] = useState("geometry");
  const [geometryRefresh, setGeometryRefresh] = useState(0);
  // The side panels can be folded away to give the viewer the whole width.
  const [treeShown, setTreeShown] = useState(true);
  const [settingsShown, setSettingsShown] = useState(true);
  const [resultChoice, setResultChoice] = useState<ResultChoice>({
    quantity: "vonMises",
    deformation: "auto",
    mode: 1,
    animate: false,
  });

  // Face tags belong to one geometry, so a different geometry starts with no selection.
  const geometryId = geometry?.id;
  useEffect(() => {
    void geometryId;
    setSelection(new Set());
    setEdgeSelection(new Set());
  }, [geometryId]);

  // Once the lists are loaded, the newest simulation opens with its geometry, or else the newest geometry.
  useEffect(() => {
    if (contents.state.kind !== "loaded" || shownGeometryId !== undefined) return;
    const [newest] = contents.state.simulations;
    setShownGeometryId(newest?.geometryId ?? contents.state.geometries[0]?.id ?? null);
    setOpenSimulationId(newest?.id ?? null);
  }, [contents.state, shownGeometryId]);

  const showGeometryState = useCallback(
    (next: GeometryView | null) => {
      setGeometry(next);
      if (next !== null) putGeometry(next);
    },
    [putGeometry],
  );

  /** Shows one of the project's geometries with the simulation open on it, or its newest one. */
  function pickGeometry(id: string) {
    const open = simulationList.find((s) => s.id === openSimulationId);
    setShownGeometryId(id);
    if (open?.geometryId !== id) setOpenSimulationId(simulationList.find((s) => s.geometryId === id)?.id ?? null);
    setSelected("geometry");
  }

  /** Opens one of the project's simulations with its geometry. */
  function pickSimulation(id: string, item = "simulation") {
    const picked = simulationList.find((s) => s.id === id);
    if (picked === undefined) return;
    setShownGeometryId(picked.geometryId);
    setOpenSimulationId(id);
    setSelected(item);
  }

  /** Opens a simulation just made: its geometry's unit is now locked, so the geometry is read again. */
  function opened(created: SimulationView) {
    putSimulation(created);
    setShownGeometryId(created.geometryId);
    setOpenSimulationId(created.id);
    setGeometryRefresh((n) => n + 1);
  }

  // The simulation needs its own geometry loaded; while another is still shown, it waits.
  const simulation = useSimulation(geometry !== null && geometry.id === shownGeometryId ? geometry : null, openSimulationId, signedOut);
  const { setup, edit } = simulation;
  const spec = setup.kind === "open" ? setup.spec : null;
  const meshes = useMesh(setup.kind === "open" ? setup.id : null, signedOut);
  // The named mesh runs use (M15.2, ADR-135) and its latest mesh.
  const chosenId = spec === null ? null : chosenMeshId(spec);
  const mesh = chosenId === null ? null : (meshes.meshes.get(chosenId) ?? null);
  const selected = picked === "mesh" && chosenId !== null ? chosenId : picked;
  // The named mesh whose panel is open, or whose local size is.
  const openMesh = spec === null ? undefined : (namedMeshOf(spec, selected) ?? localSizeMesh(spec, selected));
  const runs = useRun(setup.kind === "open" ? setup.id : null, signedOut);
  const solver = spec === null ? DEFAULT_SOLVER : specSolver(spec);
  const estimate = useEstimate(
    setup.kind === "open" ? setup.id : null,
    setup.kind === "open" && mesh?.status === "ready" && meshIsCurrent(setup.spec, mesh) ? mesh.id : null,
    solver,
    spec === null ? "linear_static" : spec.analysis,
    spec === null ? null : specRunKind(spec).modes ?? null,
    signedOut,
  );
  const { run } = runs;
  // What the result view shows: the chosen quantity and shape, as far as the run has them (a
  // steady-state thermal run, M5.1, has the temperature alone, undeformed).
  const shownChoice = run?.status === "succeeded" ? runChoice(run, resultChoice) : resultChoice;
  const project = useProject(projectId, true, signedOut);
  // The project's thumbnail on the home page (M14.3): drawn from the geometry once it is ready,
  // when the stored picture is older than the geometry, once per geometry.
  const thumbnailDrawn = useRef<string | null>(null);
  const openProject = project.state.kind === "open" ? project.state.project : null;
  const replaceProject = project.replace;
  useEffect(() => {
    if (openProject === null || geometry === null || geometry.status !== "ready") return;
    if (thumbnailDrawn.current === geometry.id) return;
    if (openProject.thumbnailAt !== null && openProject.thumbnailAt >= geometry.createdAt) return;
    thumbnailDrawn.current = geometry.id;
    void storeThumbnail(projectId, geometry.id).then((result) => {
      // A thumbnail is a convenience: the home shows an icon without one, so a failure is not shown.
      if (result.kind === "ok") replaceProject(result.value);
    });
  }, [openProject, geometry, projectId, replaceProject]);
  const materials = useMaterials(setup.kind === "open", signedOut);
  const { unitSystem } = project;
  // The result view's display units (M3.7): one object per choice, so the viewer does not redraw
  // the results on every render.
  const displayUnits = useDisplayUnits(user.id, unitSystem);
  const resultUnits = displayUnits.units;
  // What each body is called (M4.1): its part name from the STEP file, or "Body <tag>".
  const bodyLabels = useMemo(
    () => (setup.kind === "open" ? labelBodies(setup.topology) : new Map<number, string>()),
    [setup],
  );
  const statuses = useMemo(() => {
    if (setup.kind !== "open") return new Map<string, ItemStatus>();
    const result = setupStatus(setup.spec, setup.topology);
    // Each named mesh's mark says whether its latest mesh is made with its settings.
    const chosen = chosenMeshId(setup.spec);
    for (const named of namedMeshes(setup.spec)) {
      const settings = result.get(named.id);
      if (settings === undefined) continue;
      const s = meshStatus(settings, meshView(setup.spec, named), meshes.meshes.get(named.id) ?? null);
      result.set(named.id, s);
      if (named.id === chosen) {
        result.set("mesh", s);
        result.set("meshes", s);
      }
    }
    // The simulation's mark goes by its latest run; each run's row has its own (M15.3).
    result.set("runs", runStatus(runs.latest));
    result.set("report", reportStatus(run));
    return result;
  }, [setup, meshes.meshes, runs.latest, run]);

  /**
   * What stops the setup from being run now, in plain language (M1.12, ADR-034): the pre-run
   * problems of the saved spec, which the API checks too, then the save and the mesh.
   */
  function runBlockers(): RunBlocker[] {
    if (setup.kind !== "open") return [{ message: "Start the setup first.", item: null }];
    const blockers: RunBlocker[] = preRunProblems(setup.spec, setup.topology).map((problem) => ({
      message: problem.message,
      item: problem.item,
    }));
    if (simulation.save.kind !== "saved") blockers.push({ message: "Wait until all changes are saved.", item: null });
    // Without a mesh size the pre-run list already asks for one.
    if (setup.spec.mesh.size !== null) {
      if (mesh === null || mesh.status === "failed") {
        blockers.push({ message: "There is no mesh. Generate it under Meshes.", item: "mesh" });
      } else if (!meshIsCurrent(setup.spec, mesh)) {
        blockers.push({
          message: sameMeshSettings(setup.spec, mesh)
            ? EDGES_NOT_KEPT
            : "The mesh settings changed after the mesh was made. Generate the mesh again.",
          item: "mesh",
        });
      } else if (mesh.status === "meshing") {
        blockers.push({ message: "The mesh is still being made. Wait for it to finish.", item: "mesh" });
      } else if (mesh.elementCount !== null) {
        // The API refuses the same run (ADR-063): it could run out of memory.
        const tooLarge = elementLimitProblem(solver, mesh.order, mesh.elementCount, specRunKind(setup.spec));
        if (tooLarge !== null) blockers.push({ message: tooLarge, item: "mesh" });
      }
    }
    return blockers;
  }

  /** The faces of the bodies a local size on bodies applies to, to show them in the viewer. */
  function bodyFaces(item: LocalMeshSize): number[] {
    if (setup.kind !== "open") return [];
    return setup.topology.bodies.filter((b) => item.tags.includes(b.tag)).flatMap((b) => b.faces);
  }

  /**
   * Opens a tree item; a support, load or local size on faces also shows its faces as the viewer's
   * selection, a local size on edges its edges, a body or a local size on bodies the faces of
   * its bodies, and Bonds the faces of every tied bond.
   */
  function select(id: string) {
    // Before the first run, the run's place is the simulation control (M15.3).
    setSelected(id === "run" && runs.latest === null ? "control" : id);
    if (spec === null) return;
    if (id === "bonds" && setup.kind === "open") {
      // Every tied bond's faces (M4.2), so the user sees where the bodies are joined.
      setSelection(new Set(specBonds(spec, setup.topology).flatMap((b) => (bondIsTied(b.status) ? b.faces : []))));
      return;
    }
    const body = bodyOf(id);
    if (body !== null && setup.kind === "open") {
      setSelection(new Set(setup.topology.bodies.find((b) => b.tag === body)?.faces ?? []));
      return;
    }
    const local = localSizeOf(spec, id);
    if (local?.scope === "edges") setEdgeSelection(new Set(local.tags));
    // A support on edges shows its edges, and picks edges when it holds no faces (ADR-105).
    const support = spec.supports.find((s) => s.id === id);
    if (support !== undefined) {
      const edges = supportEdges(support);
      setEdgeSelection(new Set(edges));
      setSupportPicksEdges(edges.length > 0 && support.faces.length === 0);
    }
    else if (local?.scope === "bodies") setSelection(new Set(bodyFaces(local)));
    const faces = facesOf(spec, id);
    if (faces !== null) setSelection(new Set(faces));
  }

  /** Saves an edit; when it removed the open item, its group (or the mesh) opens instead. */
  function change(next: SimulationSpec) {
    if (spec !== null) {
      const group = groupOf(spec, selected);
      if (group !== null && groupOf(next, selected) === null) setSelected(group);
      if (localSizeOf(spec, selected) !== undefined && localSizeOf(next, selected) === undefined) {
        setSelected(localSizeMesh(spec, selected)?.id ?? "mesh");
      }
      const local = localSizeOf(next, selected);
      if (local?.scope === "bodies") setSelection(new Set(bodyFaces(local)));
    }
    edit(next);
  }

  /**
   * Adds a local mesh size (M2.8): on faces it takes the faces selected in the viewer, on edges
   * the selected edges, and on bodies the only body of a single-body geometry.
   */
  function addLocal(scope: LocalMeshScope) {
    if (spec === null) return;
    const sorted = (tags: ReadonlySet<number>) => [...tags].sort((a, b) => a - b);
    const tags =
      scope === "faces"
        ? sorted(selection)
        : scope === "edges"
          ? sorted(edgeSelection)
          : spec.bodies.length === 1
            ? spec.bodies.map((b) => b.tag)
            : [];
    const added = addLocalSize(spec, scope, tags, openMesh?.id);
    edit(added.spec);
    setSelected(added.id);
    const item = localSizeOf(added.spec, added.id);
    if (item?.scope === "bodies") setSelection(new Set(bodyFaces(item)));
    else if (item?.scope === "edges") setEdgeSelection(new Set(item.tags));
  }

  /** Adds a copy of a library or saved material (M2.9). */
  function addFrom(material: IsotropicMaterial) {
    if (spec === null) return;
    const added = addMaterial(spec, material);
    edit(added.spec);
    setSelected(added.id);
  }

  /** Adds an item to a group; a new support, pressure or force takes the faces selected in the viewer. */
  function add(group: Group, type?: SupportType | LoadType) {
    if (spec === null) return;
    const faces = [...selection].sort((a, b) => a - b);
    const added =
      group === "materials"
        ? addMaterial(spec)
        : group === "supports"
          ? addSupport(spec, (type ?? "fixed") as SupportType, faces)
          : addLoad(spec, (type ?? "pressure") as LoadType, faces);
    edit(added.spec);
    setSelected(added.id);
  }

  async function start() {
    const created = await simulation.start();
    if (created !== null) opened(created);
  }

  function settings() {
    if (selected === "simulations") {
      return (
        <SimulationsPanel
          key={simulationList.length}
          simulations={simulationList}
          geometries={geometries}
          shownGeometryId={shownGeometryId ?? null}
          onOpen={(id) => pickSimulation(id)}
          onCreated={(created) => {
            opened(created);
            setSelected("simulation");
          }}
          onSignedOut={signedOut}
        />
      );
    }
    const openSimulation = simulationList.find((s) => s.id === openSimulationId);
    if (selected === "simulation" && openSimulation !== undefined) {
      return (
        <SimulationPanel
          simulation={openSimulation}
          geometry={geometry}
          analysis={spec?.analysis ?? openSimulation.spec.analysis}
          onRenamed={putSimulation}
          onSignedOut={signedOut}
        />
      );
    }
    if (spec === null || selected === "geometry") return null;
    const status = statuses.get(selected);
    if (selected === "meshes") {
      return (
        <MeshesPanel
          meshes={namedMeshes(spec).map((m) => ({
            id: m.id,
            name: m.name,
            chosen: m.id === chosenId,
            status: statuses.get(m.id),
            mesh: meshes.meshes.get(m.id) ?? null,
          }))}
          onOpen={select}
          onAdd={() => {
            const added = addNamedMesh(spec);
            edit(added.spec);
            setSelected(added.id);
          }}
        />
      );
    }
    const named = namedMeshOf(spec, selected);
    if (named !== undefined) {
      const shown = meshes.meshes.get(named.id) ?? null;
      const many = namedMeshes(spec).length > 1;
      return (
        <MeshPanel
          key={named.id}
          spec={meshView(spec, named)}
          status={status}
          mesh={shown}
          saved={simulation.save.kind === "saved"}
          requesting={meshes.requesting === named.id}
          requestProblem={meshes.requestProblem?.meshId === named.id ? meshes.requestProblem.problem : undefined}
          reused={shown !== null && meshes.reusedId === shown.id}
          wait={meshes.wait?.meshId === named.id ? meshes.wait.wait : null}
          named={{
            name: named.name,
            chosen: named.id === chosenId,
            deletable: many,
            onRename: (name) => edit(renameNamedMesh(spec, named.id, name)),
            onChoose: () => edit(chooseMesh(spec, named.id)),
            onDelete: () => {
              edit(deleteNamedMesh(spec, named.id));
              setSelected("meshes");
            },
          }}
          onChange={(next) => edit(updateNamedMesh(spec, named.id, next.mesh))}
          onGenerate={() => void meshes.generate(named.id)}
          onAddLocal={addLocal}
        />
      );
    }
    const local = localSizeOf(spec, selected);
    if (local) {
      return (
        <LocalSizePanel
          key={selected}
          spec={spec}
          item={local}
          status={status}
          selection={selection}
          edgeSelection={edgeSelection}
          edgesAvailable={setup.kind === "open" && setup.topology.edges !== undefined}
          onChange={change}
        />
      );
    }
    if (selected === "control") {
      return (
        <SimulationControlPanel
          currentSpec={spec}
          meshName={namedMeshOf(spec, chosenMeshId(spec))?.name ?? "the mesh"}
          hasRun={runs.latest !== null}
          solving={solvingRun !== null}
          blockers={runBlockers()}
          onOpen={select}
          estimate={estimate}
          solver={solver}
          meshOrder={mesh?.order ?? spec.mesh.order ?? 2}
          onSolverChange={(next) => change({ ...spec, solver: next })}
          requesting={runs.requesting}
          requestProblem={runs.requestProblem}
          onRun={(machineSize, stopMultiplier) => {
            setSelected("run");
            void runs.start(machineSize, stopMultiplier);
          }}
        />
      );
    }
    if (selected === "runs") {
      return (
        <RunsPanel
          runs={runs.runs}
          units={resultUnits}
          onOpen={(id) => showRun(id)}
          onControl={() => select("control")}
        />
      );
    }
    if (selected === "run" && run !== null) {
      return (
        <RunPanel
          key={run.id}
          status={runStatus(run)}
          run={run}
          currentSpec={spec}
          log={runs.log}
          wait={run.status === "solving" ? runs.wait : null}
          units={resultUnits}
          unitChoice={displayUnits.choice}
          onUnitChange={displayUnits.change}
          onUnitReset={displayUnits.reset}
          requesting={runs.requesting}
          requestProblem={runs.requestProblem}
          onCancel={() => void runs.cancel(run.id)}
          onRerun={(id) => void runs.rerun(id)}
          onRunChanged={runs.replace}
          choice={shownChoice}
          onChoiceChange={setResultChoice}
          onSignedOut={signedOut}
        />
      );
    }
    if (selected === "report" && setup.kind === "open") {
      return (
        <ReportPanel
          key={setup.id}
          simulationId={setup.id}
          status={status}
          run={run}
          geometryId={geometry?.id ?? null}
          onSignedOut={signedOut}
        />
      );
    }
    if (selected === "bonds" && setup.kind === "open") {
      return (
        <BondsPanel
          spec={spec}
          topology={setup.topology}
          labels={bodyLabels}
          status={status}
          selection={selection}
          onChange={change}
          onShow={(faces) => setSelection(new Set(faces))}
        />
      );
    }
    if (selected === "analysis") {
      return <AnalysisPanel spec={spec} status={status} onChange={change} />;
    }
    if (selected === "coordinates") {
      return (
        <CoordinateSystemsPanel
          status={status}
          onAdd={() => {
            const added = addCoordinateSystem(spec, systemUnit(unitSystem, "length"));
            edit(added.spec);
            setSelected(added.id);
          }}
        />
      );
    }
    const coordinateSystem = (spec.coordinateSystems ?? []).find((c) => c.id === selected);
    if (coordinateSystem) {
      return <CoordinateSystemPanel key={selected} spec={spec} system={coordinateSystem} status={status} onChange={change} />;
    }
    if (selected === "bodies") {
      return <BodiesPanel spec={spec} labels={bodyLabels} status={status} onChange={change} onOpen={select} />;
    }
    const bodyTag = bodyOf(selected);
    const body = setup.kind === "open" ? setup.topology.bodies.find((b) => b.tag === bodyTag) : undefined;
    if (body !== undefined && spec.bodies.some((b) => b.tag === body.tag)) {
      return (
        <BodyPanel
          key={selected}
          spec={spec}
          tag={body.tag}
          name={body.name}
          label={bodyLabels.get(body.tag) ?? `Body ${body.tag}`}
          faces={body.faces.length}
          status={status}
          onChange={change}
          onOpen={select}
        />
      );
    }
    if (selected === "conditions") {
      // The boundary conditions (M15.1): the supports and loads groups, each with its add buttons.
      return (
        <>
          {(["supports", "loads"] as const).map((group) => (
            <GroupPanel key={group} group={group} status={statuses.get(group)} analysis={spec.analysis} onAdd={(type) => add(group, type)} />
          ))}
        </>
      );
    }
    if (GROUPS.includes(selected)) {
      const group = selected as Group;
      return (
        <GroupPanel group={group} status={status} analysis={spec.analysis} onAdd={(type) => add(group, type)}>
          {group === "materials" && (
            <MaterialChooser list={materials.list} onAdd={addFrom} onDelete={materials.remove} />
          )}
        </GroupPanel>
      );
    }
    const material = spec.materials.find((m) => m.id === selected);
    if (material) {
      return (
        <MaterialPanel
          key={selected}
          spec={spec}
          material={material}
          status={status}
          onChange={change}
          onSave={materials.save}
          bodyLabels={bodyLabels}
        />
      );
    }
    const support = spec.supports.find((s) => s.id === selected);
    if (support) {
      return (
        <SupportPanel
          key={selected}
          spec={spec}
          support={support}
          status={status}
          selection={selection}
          edgeSelection={edgeSelection}
          edgesAvailable={setup.kind === "open" && setup.topology.edges !== undefined}
          pickEdges={supportPicksEdges}
          onPickEdgesChange={setSupportPicksEdges}
          onChange={change}
        />
      );
    }
    const load = spec.loads.find((l) => l.id === selected);
    if (load) {
      return (
        <LoadPanel key={selected} spec={spec} load={load} status={status} selection={selection} onChange={change} />
      );
    }
    return null;
  }

  /** Why the mesh cannot be generated from the ribbon now, or null when it can. */
  function generateBlocker(): string | null {
    if (spec === null) return "Start the setup first.";
    if ((openMesh ?? spec.mesh).size === null) return "Enter the global size under Meshes first.";
    if (simulation.save.kind !== "saved") return "Wait until all changes are saved.";
    if (meshes.requesting !== null || meshes.wait !== null) return "A mesh is being made.";
    return null;
  }

  // A run to show once the open simulation's runs list it, such as one opened from the job strip.
  const [wantedRun, setWantedRun] = useState<string | null>(null);
  const showListed = runs.show;
  useEffect(() => {
    if (wantedRun !== null && runs.runs.some((r) => r.id === wantedRun)) {
      showListed(wantedRun);
      setWantedRun(null);
    }
  }, [wantedRun, runs.runs, showListed]);

  // The run of the simulation that is solving, if one is; only one is followed at a time.
  const solvingRun = runs.runs.find((r) => r.status === "solving") ?? null;
  const solving = solvingRun !== null;

  /** Shows one of the simulation's runs in its panel (M15.3). */
  function showRun(id: string) {
    runs.show(id);
    select("run");
  }

  /** Shows the run's results with another contour or shape, opening the run if it is not open. */
  function showResult(next: Partial<ResultChoice>) {
    setResultChoice((was) => ({ ...was, ...next }));
    if (selected !== "run") select("run");
  }

  const resultControls =
    run?.status === "succeeded" && !isModalRun(run) ? (
      <>
        <label className="ribbon-field">
          <span>Contour</span>
          <select value={shownChoice.quantity} onChange={(event) => showResult({ quantity: event.target.value as Quantity })}>
            {QUANTITY_GROUPS.filter((group) => runQuantities(run).some((q) => QUANTITIES[q].group === group)).map((group) => (
              <optgroup key={group} label={group}>
                {runQuantities(run)
                  .filter((q) => QUANTITIES[q].group === group)
                  .map((q) => (
                    <option key={q} value={q}>
                      {componentName(q, shownChoice.components?.kind ?? null)}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
        {offersComponents(run, shownChoice.quantity) && (
          <ComponentsField
            ribbon
            run={run}
            choice={shownChoice.components ?? null}
            onChange={(components) => showResult({ components })}
          />
        )}
        {!isThermalRun(run) && (
          <label className="ribbon-field">
            <span>Deformation</span>
            <select
              value={shownChoice.deformation}
              onChange={(event) => showResult({ deformation: event.target.value as Deformation })}
            >
              {(Object.keys(DEFORMATIONS) as Deformation[]).map((d) => (
                <option key={d} value={d}>
                  {DEFORMATIONS[d]}
                </option>
              ))}
            </select>
          </label>
        )}
      </>
    ) : null;

  if (project.state.kind === "unavailable") {
    return (
      <div className="signin-page">
        <main className="project-unavailable" aria-label="Project not available">
          <h1>This project cannot be opened</h1>
          <p role="alert">{project.state.problem}</p>
          <button type="button" className="link-button" onClick={onHome}>
            Go to your projects
          </button>
        </main>
        {statusBar}
      </div>
    );
  }

  // The simulation control's mark: what stops a run now (M15.3).
  const blockersNow = setup.kind === "open" ? runBlockers() : [];
  const controlStatus: ItemStatus =
    blockersNow.length === 0 ? { mark: "complete", notes: [] } : { mark: "incomplete", notes: blockersNow.map((b) => b.message) };
  const treeStatuses = new Map(statuses).set("control", controlStatus);
  const itemPanel = settings();
  // An item that is gone (for example after the setup was reloaded) shows the geometry instead.
  const showGeometry = itemPanel === null;
  const triad = spec === null ? null : shownTriad(spec, selected);
  const openSupport = spec?.supports.find((s) => s.id === selected);
  const pickingSupportEdges =
    supportPicksEdges && (openSupport?.type === "fixed" || openSupport?.type === "displacement");

  return (
    <UnitSystemProvider value={unitSystem}>
    <div className={`shell${treeShown ? "" : " shell-no-tree"}${settingsShown ? "" : " shell-no-settings"}`}>
      <AppHeader
        project={project.state.kind === "open" ? project.state.project.name : null}
        onHome={onHome}
        geometry={geometry}
        setup={setup}
        save={simulation.save}
        units={
          <UnitSystemField
            value={unitSystem}
            systems={UNIT_SYSTEMS}
            onChange={(next) => void project.changeUnitSystem(next)}
            disabled={project.saving}
            problem={project.problem}
          />
        }
        theme={theme}
        onTheme={setTheme}
        treeShown={treeShown}
        settingsShown={settingsShown}
        onToggleTree={() => setTreeShown((was) => !was)}
        onToggleSettings={() => setSettingsShown((was) => !was)}
      />
      <Ribbon
        selected={showGeometry ? "geometry" : selected === chosenId ? "mesh" : selected}
        open={spec !== null}
        analysis={spec?.analysis ?? null}
        multiBody={(spec?.bodies.length ?? 0) > 1}
        hasResults={run?.status === "succeeded"}
        onOpen={(item) => {
          select(item);
          setSettingsShown(true);
        }}
        onAddMaterial={() => add("materials")}
        onAddSupport={(type) => add("supports", type)}
        onAddLoad={(type) => add("loads", type)}
        onAddLocal={addLocal}
        generate={{
          run: () => {
            const id = openMesh?.id ?? chosenId;
            if (id === null) return;
            select(id);
            void meshes.generate(id);
          },
          disabled: generateBlocker(),
        }}
        solve={{
          run: () => {
            setSelected("run");
            void runs.start(undefined, DEFAULT_STOP_MULTIPLIER);
          },
          disabled: solving ? "The simulation is solving." : runs.requesting ? "Starting the run…" : runBlockers()[0]?.message ?? null,
        }}
        cancel={solvingRun !== null ? () => void runs.cancel(solvingRun.id) : null}
        results={resultControls}
      />
      <SimulationTree
        projectName={project.state.kind === "open" ? project.state.project.name : null}
        geometries={geometries}
        geometry={geometry}
        simulations={simulationList}
        openSimulationId={setup.kind === "open" ? setup.id : null}
        onPickGeometry={pickGeometry}
        onPickSimulation={(id) => pickSimulation(id)}
        setup={setup}
        bodyLabels={bodyLabels}
        statuses={treeStatuses}
        runs={runs.runs}
        shownRunId={run?.id ?? null}
        onPickRun={showRun}
        selected={showGeometry ? "geometry" : selected}
        onSelect={select}
        onStart={start}
        starting={simulation.starting}
        startProblem={simulation.startProblem}
      />
      <Viewer
        geometry={geometry}
        mesh={!showGeometry && spec !== null && namedMeshOf(spec, selected) !== undefined ? (meshes.meshes.get(selected) ?? null) : null}
        result={
          !showGeometry && selected === "run" && run?.status === "succeeded"
            ? { run, ...shownChoice, units: resultUnits }
            : null
        }
        selection={selection}
        onSelectionChange={setSelection}
        pickEdges={!showGeometry && spec !== null && (localSizeOf(spec, selected)?.scope === "edges" || pickingSupportEdges)}
        edgeSelection={edgeSelection}
        onEdgeSelectionChange={setEdgeSelection}
        simulationId={setup.kind === "open" ? setup.id : null}
        onResultChange={(next) => setResultChoice((was) => ({ ...was, ...next }))}
        onSignedOut={signedOut}
        triad={showGeometry ? null : triad}
        preview={showGeometry ? (stepPreview?.mesh ?? null) : null}
      />
      <SettingsPanel>
        {/* Kept mounted while hidden: it loads the geometry and follows its import. */}
        <div hidden={!showGeometry}>
          <GeometryPanel
            projectId={projectId}
            picked={geometries.find((g) => g.id === shownGeometryId) ?? null}
            onSignedOut={signedOut}
            onGeometryChange={showGeometryState}
            onUploaded={(uploaded) => {
              putGeometry(uploaded);
              setShownGeometryId(uploaded.id);
              setOpenSimulationId(null);
              setSelected("geometry");
            }}
            refresh={geometryRefresh}
            onPreview={setStepPreview}
          />
          {showGeometry && <TestJobs onSignedOut={signedOut} />}
        </div>
        {itemPanel}
      </SettingsPanel>
      <JobStrip
        projectId={projectId}
        refresh={`${geometry?.id}:${geometry?.status}|${[...meshes.meshes.values()].map((m) => `${m.id}:${m.status}`).join(",")}|${runs.runs.map((r) => `${r.id}:${r.status}`).join(",")}`}
        onOpen={(job) => {
          if (job.simulationId !== null && simulationList.some((s) => s.id === job.simulationId)) {
            pickSimulation(job.simulationId, job.type === "report" ? "report" : "run");
            // The job's own run opens once the simulation's runs are loaded (M15.3).
            if (job.runId !== null) setWantedRun(job.runId);
          } else if (job.geometryId !== null) {
            pickGeometry(job.geometryId);
            if (job.type === "mesh") setSelected("mesh");
          }
          setSettingsShown(true);
        }}
        onSignedOut={signedOut}
      />
      {overlays}
      {statusBar}
    </div>
    </UnitSystemProvider>
  );
}
