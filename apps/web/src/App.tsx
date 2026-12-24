// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  bodyLabels as labelBodies,
  bondIsTied,
  type RunCheck,
  runChecks,
  chosenMeshId,
  isThermal,
  namedMeshes,
  savedSelections,
  type ExampleCopyResponse,
  type GeometryView,
  type HealingOptions,
  type IsotropicMaterial,
  type ProjectJob,
  type LocalMeshScope,
  type MeshSettings,
  type MeshQuality,
  type MeshView,
  DEFAULT_SOLVER,
  DEFAULT_STOP_MULTIPLIER,
  keepAsTyped,
  meshCounts,
  gateRows,
  meshGateProblem,
  meshWarningsHeld,
  warnedBodies,
  preRunProblems,
  sameMeshSettings,
  runSolverProblem,
  specRunKind,
  solverLimitProblem,
  specSolver,
  type InterfaceMode,
  type SavedSelection,
  type SessionUser,
  type SimulationSpec,
  type SimulationView,
  specBonds,
  temperaturesByFormula,
  toleranceWarning,
  type Topology,
  systemUnit,
  withCadSelections,
} from "@clearfea/spec";
import { resultSetOf } from "@clearfea/spec";
import { Copy, Lock, LogIn, Undo2, X } from "lucide-react";
import { Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AdminPage } from "./admin/AdminPage";
import { fetchProfile, saveProfile } from "./api/profile";
import { capabilities, useCapabilities } from "./api/capabilities";
import { copyExample, projectAction } from "./api/projects";
import { fetchSession, signOut } from "./api/session";
import { UsagePage } from "./billing/UsagePage";
import { ProfilePage } from "./profile/ProfilePage";
import { GeometryPanel } from "./geometry/GeometryPanel";
import { GeometryCheckPanel, HealingOptionsPanel, ReimportPanel, SmallFeaturesPanel } from "./geometry/CheckPanels";
import { ASKED_NOTE, UNREAD_CHECK, checkRows, copiedBodies, facesOf as targetFaces, issuesOf, leftOutNote, NO_HEALING, currentBlock, simulationAsk, simulationBlock, type Target } from "./geometry/check";
import { AcceptFindingDialog } from "./geometry/AcceptFinding";
import { fetchTopology } from "./api/geometries";
import type { StepPreview } from "./geometry/stepPreview";
import { CasePage } from "./home/CasePage";
import { CaseComparison } from "./setup/CaseComparison";
import { type FirstRun, HomePage } from "./home/HomePage";
import { VisitorHome } from "./home/VisitorHome";
import { storeThumbnail } from "./home/thumbnail";
import { TestJobs } from "./jobs/TestJobs";
import { inField, keyName, shellKeyOf } from "./commands/keys";
import { stateOf } from "./commands/held";
import { commandOfKey } from "./commands/keymap";
import { advancedChanges, DEFAULT_MODE, ModeContext, modeOf } from "./commands/modes";
import { choiceOf } from "./commands/search";
import { type SelectionFilter, takesOf } from "./commands/selection";
import type { RegistryEntry, WorkbenchContext, Workspace } from "./commands/types";
import { GEOMETRY_PANELS, placeOf, workspaceEntry, workspaceMarks, workspaceOfKey } from "./commands/workspaces";
import { AppHeader, WorkspaceSwitcher } from "./layout/AppHeader";
import { CommandSearch, CommandSearchButton } from "./layout/CommandSearch";
import { Dock, type DockTab, type MessageFailure, MessagePop, usePoppedMessages } from "./layout/Dock";
import {
  crossingPairs,
  crossingWarning,
  failureActions,
  fallbackWords,
  type MessageAction,
  qualityFailure,
  reportText,
  stepPresetOf,
  sweepFallback,
  whereWords,
  withStoppedSelection,
} from "./layout/failures";
import { Feedback } from "./layout/Feedback";
import { KeyboardMap } from "./layout/KeyboardMap";
import { MeshExport } from "./layout/MeshExport";
import { ModelInfo } from "./layout/ModelInfo";
import { AdvancedNote } from "./layout/AdvancedNote";
import { DeletionNotice, sessionDeletion } from "./layout/DeletionNotice";
import { AccountNotices, StandingNotice } from "./layout/StandingNotice";
import { HeldFields } from "./session/HeldFields";
import { HeldContext, heldOf as accountHold, heldProps, holdWrites, useHeld } from "./session/held";
import { developerView } from "./layout/developer";
import { ModeMenu, type SimulationMode, SimulationModeContext } from "./layout/ModeSwitch";
import { About } from "./layout/About";
import { AppMenu, HelpMenu, UserMenu } from "./layout/HeaderMenus";
import { Notifications, useRunTelling } from "./layout/Notifications";
import { countsOf, type MeshNote, type Message, messagesOf, warnedRows } from "./layout/messages";
import { UsageMeter } from "./layout/UsageMeter";
import { useResultCommands } from "./layout/ResultRibbon";
import { type Reveal, Ribbon } from "./layout/Ribbon";
import { useToast } from "./ui/Toasts";
import { SettingsPanel } from "./layout/SettingsPanel";
import { geometryStatusOf, SimulationTree } from "./layout/SimulationTree";
import { useTreeDelete } from "./layout/TreeDelete";
import { SmallScreenPage } from "./layout/SmallScreenPage";
import { NotFoundPage } from "./layout/NotFoundPage";
import { useSmallScreen } from "./layout/smallScreen";
import { engineText, selectionText, StatusBar } from "./layout/StatusBar";
import { useTabTitle } from "./layout/tabTitle";
import { type Theme, useTheme } from "./layout/theme";
import { type ResultPanel, Viewer, type ViewerBodies, type ViewerCapture, type ViewerLines, type ViewerTools } from "./layout/Viewer";
import { SignIn } from "./session/SignIn";
import { BodiesPanel, BodyPanel } from "./setup/BodyPanels";
import { BondsPanel } from "./setup/BondPanels";
import { bondRows, coarserWarning, followingTwice, lastRunBonds, pinkFace, unmatchedWarning } from "./setup/bonds";
import { acknowledgementKey, checkModelWords, heldOf, untickedWords, useCheckDisplay, warningsOf, withStops } from "./setup/preRunChecks";
import { MESH_GATE, RunDialog } from "./setup/RunChecks";
import type { RunWarning } from "./setup/RunChecks";
import { useRedetect } from "./setup/useRedetect";
import { CoordinateSystemPanel, CoordinateSystemsPanel } from "./setup/CoordinatePanels";
import { AnalysisPanel, GroupPanel, LoadPanel, MaterialPanel, OutputRequestsPanel, SupportPanel, Worksheet } from "./setup/ItemPanels";
import { worksheetRows } from "./setup/worksheet";
import { MaterialChooser } from "./setup/MaterialLibrary";
import { sameSetup } from "./setup/panelContract";
import {
  type HandPicked,
  heldBy,
  holdsNothing,
  type PickGesture,
  pickedEntities,
  scopedItemOf,
  type Taker,
  takenOf,
  usePicks,
  vertexPoint,
  verticesAt,
  waitsForButton,
  withPicks,
} from "./setup/picks";
import { BodyMethodPanel, DivisionsPanel, GapPanel, RegionPanel, SweepableBodiesPanel } from "./setup/MeshControlPanels";
import { LocalSizePanel, MeshesPanel, MeshPanel } from "./setup/MeshPanel";
import {
  addControl,
  controlMesh,
  controlOf,
  freeNumber,
  hasGlobalSize,
  type MeshControlAdd,
  selectionCentre as centreOfSelection,
} from "./setup/meshControls";
import { useDisplayUnits } from "./setup/displayUnits";
import { ReportPanel } from "./setup/ReportPanel";
import {
  type ResultChoice,
  type RunBlocker,
  RunPanel,
  SimulationControlPanel,
} from "./setup/RunPanel";
import { KeywordStrip, keywordTarget, useKeywordStripOpen } from "./setup/KeywordStrip";
import { runName, RunsPanel } from "./setup/RunsPanel";
import { coarserName, coarserWords, type RoomJudgement, roomAfter } from "./setup/meshRoom";
import { type BeforeGenerate, useBeforeGenerate, useEstimate, useRunRoom } from "./setup/useEstimate";
import {
  addLoad,
  addCoordinateSystem,
  shownTriad,
  addLocalSize,
  addMaterial,
  addNamedMesh,
  addElementSelection,
  addSelection,
  addSupport,
  bodyOf,
  chooseMesh,
  densityOf,
  EDGES_NOT_KEPT,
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
  selectionOf,
  updateNamedMesh,
  reportStatus,
  runStatus,
  type SupportType,
  setupStatus,
  treeName,
} from "./setup/spec";
import { modelInfo } from "./setup/modelInfo";
import { SavedSelectionPanel, SavedSelectionsPanel } from "./geometry/SelectionPanels";
import { type Highlight, MappingReportPanel, PreparationPanel, PreparationsPanel } from "./geometry/PreparationPanels";
import {
  historyRows,
  MESH_OF_ANOTHER_PREPARATION,
  onAnotherPreparation,
  openReports,
  outdatedNote,
  preparationItem,
  preparationName,
  preparationOf,
  showsPreparations,
} from "./geometry/preparations";
import { useMappingReports, usePreparations, useSuppressedLabels } from "./geometry/usePreparations";
import {
  CollapseEdgesPanel,
  DefeaturePanel,
  FixInterferencesPanel,
  ImprintPanel,
  LeaveLooseFacesPanel,
  MergeFacesPanel,
  SharePanel,
  ScalePanel,
  SplitPanel,
  type StepPanelProps,
  SuppressedBodyPanel,
  SuppressPanel,
} from "./geometry/StepPanels";
import type { AppliedStep } from "./geometry/PrepareJob";
import { leavesLooseFaces, scaledBy, type StepPreset, suppressedBodies, suppressedOf, sweptBodies } from "./geometry/prepSteps";
import type { Plane } from "./viewer/section";
import { listMappingReports } from "./api/mappings";
import { fetchPreparationTopology, listPreparations, makeCurrent, namePreparation } from "./api/preparations";
import { meshPreparation } from "./api/meshes";
import { selectionToSave } from "./geometry/selections";
import { useMaterials } from "./setup/useMaterials";
import { useMesh } from "./setup/useMesh";
import { useRun } from "./setup/useRun";
import { useSimulationName } from "./setup/simulationName";
import { deletedBy } from "./setup/undoDelete";
import { hasUnsaved, KEPT_TEXT, keptNotice, storeUnsaved } from "./setup/unsaved";
import { simulationTopology, useSimulation } from "./setup/useSimulation";
import { useViews } from "./setup/useViews";
import { FirstRunOverlay } from "./workbench/FirstRunOverlay";
import {
  type FirstRunStep,
  stepAfterRun,
  stepCard,
  stepItem,
  stepLoad,
  tourRunOf,
  tourRunState,
} from "./workbench/firstRun";
import { JobStrip, useProjectJobs } from "./workbench/JobStrip";
import { type EndedRun, forgetNotices, forgetRun } from "./jobs/runNotices";
import { runQueued } from "./jobs/runWatch";
import { type NewOn, SimulationPanel, SimulationsPanel } from "./workbench/SimulationPanels";
import { useProjectContents } from "./workbench/useProjectContents";
import { type PromptAction, SignInPrompt } from "./workbench/SignInPrompt";
import { onRefusedWrite } from "./visit/reader";
import { LoadCasesPanel } from "./setup/LoadCasesPanel";
import { fromSi } from "./units/convert";
import { UnitSystemField } from "./units/QuantityInput";
import {
  runChoice,
  runOfSet,
} from "./viewer/resultFields";
import { UNIT_SYSTEMS, UnitSystemProvider } from "./units/system";
import { useProject } from "./units/useProject";
import { casePath, type Page, pageOf, projectPagePath, projectPath, SIGN_IN_QUERY, WORKBENCH_PATH } from "./pages";
import { goToSheet, leaveSheet, pathBeneath, type Sheet, sheetOf } from "./sheets";
import { ProjectPage } from "./project/ProjectPage";
import { examplePath } from "./visit/address";
import type { RegionDrawn } from "./viewer/ModelView";
import type { ViewerPlace } from "./viewer/place";
import { verticesOf } from "./viewer/vertices";
import { firstWorstMetric, gateElements, METRICS, worstElements } from "./viewer/meshQuality";
import { QUALITY_VIEW, type QualityColour, type QualityView, type ShownElements } from "./viewer/qualityView";
import { OWNER_MESH_FILES, useMeshFiles } from "./viewer/useMeshFiles";
import { type QualityActions, QualityPane, StatisticsPane } from "./layout/MeshQualityPanels";

type SessionState =
  | { kind: "checking" }
  /** `refusal`: a server's own words for a sign-in it just refused, which the API gave once (M22.1b). */
  | { kind: "signedOut"; notice?: string; refusal?: string }
  | { kind: "signedIn"; user: SessionUser };

/** The page the address names, as far as this component draws it: a project, else the home; beneath
 * the Usage, Profile or Admin page, the one it lies over (M22.25). */
function currentPage(): Page {
  return pageOf(pathBeneath());
}

const GROUPS: readonly string[] = ["materials", "supports", "loads"] satisfies Group[];

/** Why a mesh or a run cannot start while the panel's changes have a problem (M19.12b). */
/** Why Duplicate is greyed in an example's read-only workbench (M22.7). */
const EXAMPLE_NOT_DUPLICATED = "An example is not duplicated: Copy to my projects makes a copy of your own.";
const NOT_STORABLE = "Changes are not saved: put right what the header says, or press Esc in the panel to discard them.";

/** The saved view an example opens with, as its loader names it (ADR-181). */
const EXAMPLE_VIEW = "Example";
/** Why Publish is greyed on an example's read-only page, where the site offers it (M22.5b). */
export const PUBLISH_OWN_RUNS = "Publish works on a run of your own. Copy this model to your projects and run it first.";

/** The face of a shown bond that follows the other (SPEC 7.1 UX item 2: blue and pink). */
const BOND_PINK = "#e64980";
const NO_FACE_COLOURS: ReadonlyMap<number, string> = new Map();

/**
 * The names of the nodes a message's "Go to object" may name that are not fixed nodes of the open
 * simulation; those take the tree's own names (`treeName`, M19.15).
 */
const NODE_NAMES: Readonly<Record<string, string>> = {
  geometry: "Geometry",
  coordinates: "Coordinate systems",
  selections: "Saved selections",
  mesh: "Mesh",
  check: "Check geometry",
  small: "Small features",
  healing: "Healing options",
  reimport: "Re-import with options",
  preparations: "Preparations",
  mapping: "Mapping report",
  split: "Split by plane",
  imprint: "Imprint",
  share: "Share topology",
  suppress: "Suppress body",
  loose: "Leave loose faces out",
  interferences: "Fix interferences",
  defeature: "Defeature",
  merge: "Merge faces",
  collapse: "Collapse edges",
  scale: "Scale",
};

/** The Prepare steps whose panels build on the open simulation's preparation (M20.10c, M20.10g, M20.22, M20.10i, M20.14, M22.13). */
const STEP_ITEMS = ["split", "imprint", "share", "suppress", "loose", "interferences", "defeature", "merge", "collapse", "scale"] as const;
type StepItem = (typeof STEP_ITEMS)[number];
const isStepItem = (item: string): item is StepItem => (STEP_ITEMS as readonly string[]).includes(item);
/** The steps that take bodies or faces picked in the viewer, by a button or as what they start with. */
const PICKING_STEPS: readonly string[] = ["split", "imprint", "share", "suppress", "interferences", "defeature"] satisfies readonly StepItem[];

/** Whether an item's panel keeps what is picked while it is open for its own buttons (M22.31, ADR-415). */
function keepsPicks(spec: SimulationSpec | null, item: string): boolean {
  if (PICKING_STEPS.includes(item)) return true;
  const scoped = scopedItemOf(spec, item);
  return scoped !== null && waitsForButton(scoped);
}

/** The group a material, support or load belongs to, or null when the id names none. */
function groupOf(spec: SimulationSpec, id: string): Group | null {
  if (spec.materials.some((m) => m.id === id)) return "materials";
  if (spec.supports.some((s) => s.id === id)) return "supports";
  if (spec.loads.some((l) => l.id === id)) return "loads";
  return null;
}

/**
 * Sign-in form until a user is signed in, then the start page at /app (M14.3, M19.5a), a project's
 * workbench at /app/p/<id> or its project page at /app/p/<id>/page (M19.5b). Moving between them changes the address without loading the page
 * again; the browser's back button goes back. The Usage and admin pages are drawn over either.
 * An example at /app/s/<id> opens read-only without sign-in (SPEC 13.4, M19.7b), where the
 * server lets visitors read it; where it does not, its routes ask for a session and the sign-in
 * form comes first. Where the server serves visitors, /app shows a visitor the Examples and
 * Verification tabs and Sign in (ADR-173 reading 9, M19.6b); otherwise the sign-in form. A
 * verification case's page at /app/verification/<id> (M21.6) opens as an example does.
 */
export function App() {
  const toast = useToast();
  const [session, setSession] = useState<SessionState>({ kind: "checking" });
  const [page, setPage] = useState<Page>(currentPage);
  // The Usage page (M8.1, M18.4), the Profile page (M15.4) or, for the admin only, the Admin page
  // (M10.3), drawn over the page so the page keeps its state. Each has its own address (M22.25,
  // ADR-406): Back leaves it for the page, and a reload opens it again.
  const [sheet, setSheet] = useState<Sheet | null>(() => sheetOf(window.location.pathname));
  // The projects home opens asking for a new project's name after New project (M19.2c).
  const [startNew, setStartNew] = useState(false);
  const [theme, setTheme] = useTheme();
  // The mode the user's simulations open in (SPEC 0.6, M19.2d), read from the profile once signed
  // in; Advanced until it is read, or when it cannot be.
  const [userMode, setUserMode] = useState<InterfaceMode>(DEFAULT_MODE);
  // The unit system of the profile, which the new-project dialog offers first (M19.5a); null until read.
  const [defaultUnitSystem, setDefaultUnitSystem] = useState<string | null>(null);
  // The first-run experience (SPEC 13.9, M19.14a): whether the user has been shown the tutorial's
  // guided overlay, as the profile says; unknown until it is read, and taken as seen when it cannot be.
  const [firstRun, setFirstRun] = useState<FirstRun>("unknown");
  // On an example's page (M19.7b): the visitor asked to sign in, or the example's routes asked
  // for a session because the server serves no visitors. The sign-in form shows until then.
  // A link that asks for the sign-in form (`?sign-in`, the landing page's) and a provider's callback
  // that refused the sign-in (`?error=`, which the form explains) open on the form, not on a
  // visitor's start page (M19.6b).
  const [signingIn, setSigningIn] = useState(() => {
    if (typeof window === "undefined") return false;
    const query = new URLSearchParams(window.location.search);
    return query.has("error") || query.has(SIGN_IN_QUERY);
  });
  // The form's own query is taken out of the address once read, as the form takes out `?error=`.
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    if (!query.has(SIGN_IN_QUERY)) return;
    query.delete(SIGN_IN_QUERY);
    const rest = query.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${rest === "" ? "" : `?${rest}`}${window.location.hash}`);
  }, []);
  // A copy of an example just made (M19.7c): its project opens on the copied run's results, once.
  const [opening, setOpening] = useState<Opening | null>(null);
  // The start page opens on its Verification tab when a case's page goes back to it (M21.6), once.
  const [homeTab, setHomeTab] = useState<"examples" | "verification" | null>(null);
  // Whether the server serves its examples to visitors (capability `visitorExamples`, M19.6b),
  // read once nobody is signed in; null until then.
  const [visitors, setVisitors] = useState<boolean | null>(null);
  // On a phone a note stands in the place of the pages laid out for a larger screen (M25.16, ADR-395).
  const [smallScreen, openAnyway] = useSmallScreen();

  useEffect(() => {
    let current = true;
    fetchSession().then((result) => {
      if (!current) return;
      if (result.kind === "ok") setSession({ kind: "signedIn", user: result.value });
      else if (result.kind === "signedOut") setSession({ kind: "signedOut", refusal: result.refusal });
      else setSession({ kind: "signedOut", notice: result.problem });
    });
    return () => {
      current = false;
    };
  }, []);

  const signedOutHome = session.kind === "signedOut" && page.kind === "home" && sheet === null;
  useEffect(() => {
    if (!signedOutHome || visitors !== null) return;
    let current = true;
    capabilities().then((result) => {
      if (current) setVisitors(result.kind === "ok" && result.value.visitorExamples);
    });
    return () => {
      current = false;
    };
  }, [signedOutHome, visitors]);

  // What the request layer refuses a held account's writes with, before they are sent (M22.2).
  const heldReason = accountHold(session.kind === "signedIn" ? session.user : null)?.reason ?? null;
  useEffect(() => {
    holdWrites(heldReason);
    return () => holdWrites(null);
  }, [heldReason]);

  const signedInId = session.kind === "signedIn" ? session.user.id : null;
  useEffect(() => {
    if (signedInId === null) return;
    let current = true;
    fetchProfile().then((result) => {
      if (!current) return;
      if (result.kind === "ok") {
        setUserMode(result.value.interfaceMode);
        setDefaultUnitSystem(result.value.defaultUnitSystem);
        setFirstRun(result.value.firstRunSeenAt === null ? "pending" : "seen");
      } else {
        setFirstRun("seen");
      }
    });
    return () => {
      current = false;
    };
  }, [signedInId]);

  useEffect(() => {
    const back = () => {
      setSheet(sheetOf(window.location.pathname));
      const next = currentPage();
      // Back from the Usage, Profile or Admin page: the page beneath is as it was left.
      if (JSON.stringify(next) === JSON.stringify(page)) return;
      setPage(next);
      setOpening(null);
    };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, [page]);

  const navigate = useCallback((path: string) => {
    window.history.pushState(null, "", path);
    setPage(currentPage());
    setStartNew(false);
    setSheet(null);
    setOpening(null);
    setHomeTab(null);
  }, []);

  const openSheet = (next: Sheet) => {
    goToSheet(next);
    setSheet(next);
  };
  const closeSheet = () => {
    leaveSheet();
    setSheet(null);
  };

  const signedOut = useCallback((notice?: string) => {
    // What was being changed stays in the tab, and the sign-in screen says so (M24.37), also once
    // the answers to other requests under way say again that the sign-in has ended.
    const told = keptNotice(notice);
    setSession((was) => (was.kind === "signedOut" && was.notice?.endsWith(KEPT_TEXT) ? was : { kind: "signedOut", notice: told }));
  }, []);

  // The notifications (SPEC 13.8, M22.6b): a run of the signed-in person's that ends is told once,
  // on whatever page of the app is open, and a told run opens in its project's workbench.
  const openEnded = useCallback(
    (run: EndedRun) => {
      if (currentPage().kind !== "project" || window.location.pathname !== projectPath(run.projectId)) navigate(projectPath(run.projectId));
      setOpening({ projectId: run.projectId, simulationId: run.simulationId, runId: run.runId, told: run.status });
    },
    [navigate],
  );
  useRunTelling(signedInId, openEnded, signedOut);


  // An example's reads go to its read-only routes, which ask for a session only where the server
  // serves no visitors, or once a signed-in user's session has ended: the sign-in form then.
  const exampleSignedOut = useCallback(
    (notice?: string) => {
      signedOut(notice);
      setSigningIn(true);
    },
    [signedOut],
  );

  async function leave() {
    // What this browser keeps of the person's runs for the bell goes with them (M22.6b).
    if (signedInId !== null) forgetNotices(signedInId);
    await storeUnsaved();
    await signOut();
    closeSheet();
    signedOut();
  }

  // A visitor reads an example without signing in (SPEC 13.4), and finds them on /app where the
  // server serves visitors (M19.6b). The Usage and Profile pages are a signed-in person's.
  const visitor = session.kind === "signedOut" && !signingIn && sheet === null;
  const visitingHome = visitor && page.kind === "home" && visitors === true;
  const visiting = (visitor && (page.kind === "example" || page.kind === "case")) || visitingHome;
  // Nobody is signed in on /app and whether the server serves visitors is not read yet.
  const undecided = visitor && page.kind === "home" && visitors === null;
  if (undecided) return <div className="signin-page" />;
  if (session.kind !== "signedIn" && !visiting) {
    return (
      <div className="signin-page">
        {session.kind === "signedOut" && (
          <SignIn
            notice={session.notice}
            refused={session.refusal}
            onSignedIn={(user) => {
              setSession({ kind: "signedIn", user });
              setSigningIn(false);
            }}
            onBack={
              page.kind === "example" || page.kind === "case" || (page.kind === "home" && visitors === true)
                ? () => {
                    closeSheet();
                    setSigningIn(false);
                  }
                : undefined
            }
            backTo={page.kind === "home" ? "the examples" : page.kind === "case" ? "the verification case" : undefined}
          />
        )}
        <StatusBar />
      </div>
    );
  }

  const user = session.kind === "signedIn" ? session.user : null;
  // The Admin page's address, typed in by someone who is no admin.
  if (sheet === "admin" && user !== null && !user.admin) return <NotFoundPage />;
  const openUsage = () => openSheet("usage");
  const openProfile = () => openSheet("profile");
  // The line under the title bar of an account set to be deleted (SPEC 14.5, M24.14, ADR-302), on
  // every page with a title bar, from the session's user; the Profile page keeps it up to date.
  // Above it, the line of an account whose standing holds it to reading (SPEC 17.15, M22.2,
  // ADR-339), in the server's words. Either holds the account to reading: every page greys what
  // would change something, with the line's words as the reason (ADR-323 reading 4).
  const held = accountHold(user);
  const standingLine = user === null || user.standing === "active" ? null : <StandingNotice user={user} />;
  const deletionLine = user?.deletion === undefined ? null : <DeletionNotice deletion={user.deletion} onProfile={openProfile} />;
  const notice =
    standingLine !== null && deletionLine !== null ? (
      <AccountNotices>
        {standingLine}
        {deletionLine}
      </AccountNotices>
    ) : (
      (standingLine ?? deletionLine ?? undefined)
    );
  // The person's own interface mode, set from the user menu (M25.8, ADR-348 item 8) with the
  // profile's own request; it shows at once and goes back if the server does not store it.
  const changeUserMode = (next: InterfaceMode) => {
    const before = userMode;
    setUserMode(next);
    void saveProfile({ interfaceMode: next }).then((result) => {
      if (result.kind === "ok") {
        setUserMode(result.value.interfaceMode);
        return;
      }
      setUserMode(before);
      if (result.kind === "signedOut") signedOut(result.problem);
      else toast.show(result.problem, "problem");
    });
  };
  // The title bar's user menu (SPEC 13.1, M19.2c), on the home and in the workbench; a visitor
  // reading an example has Sign in in its place (M19.7b).
  const userMenu =
    user === null ? (
      <button type="button" className="header-sign-in" onClick={() => setSigningIn(true)}>
        <LogIn size={15} aria-hidden="true" />
        Sign in
      </button>
    ) : (
    <UserMenu
      user={user}
      mode={{ mode: userMode, onChange: changeUserMode, held: held?.reason ?? null }}
      onSignOut={leave}
      onUsage={openUsage}
      onProfile={openProfile}
      onAdmin={user.admin ? () => openSheet("admin") : undefined}
    />
  );
  // The bell (SPEC 13.1, M22.6b), for a signed-in person, on every page with a title bar: beside the
  // user menu on the pages that have no place of its own for it.
  const bell = user === null ? undefined : <Notifications userId={user.id} onOpen={openEnded} />;
  const bellAndUserMenu = (
    <>
      {bell}
      {userMenu}
    </>
  );
  const openCopy = (copy: ExampleCopyResponse) => {
    navigate(projectPath(copy.project.id));
    setOpening({ projectId: copy.project.id, simulationId: copy.simulationId, runId: copy.runId });
  };
  // The tutorial's mark is shown once (SPEC 13.9): the profile records that the user has been
  // shown the overlay, or chose not to follow it. A record that fails is not shown: the mark then
  // comes back on the next visit, which does no harm.
  const firstRunSeen = () => {
    setFirstRun("seen");
    void saveProfile({ firstRunSeen: true });
  };
  // A copy of the tutorial made from its mark opens with the guided overlay, on its geometry.
  const startTutorial = (copy: ExampleCopyResponse) => {
    firstRunSeen();
    navigate(projectPath(copy.project.id));
    setOpening({ projectId: copy.project.id, simulationId: copy.simulationId, runId: copy.runId, tour: true });
  };
  // A case's page goes back to the start page's Verification tab (M21.6).
  const backToCases = () => {
    navigate(WORKBENCH_PATH);
    setHomeTab("verification");
  };
  // The Tools tab's Examples goes to the start page's Examples tab (M22.7).
  const openExamples = () => {
    navigate(WORKBENCH_PATH);
    setHomeTab("examples");
  };
  // The page, under the account's hold (M22.2): null for an active account and for a visitor.
  const pageDrawn = (): ReactNode => {
    if (visitingHome) {
      return (
        <VisitorHome
          theme={theme}
          onTheme={setTheme}
          openOn={homeTab ?? undefined}
          onOpenExample={(id) => navigate(examplePath(id))}
          onSignedOut={(notice) => {
            signedOut(notice);
            setVisitors(false);
          }}
          signIn={userMenu}
          statusBar={<StatusBar />}
        />
      );
    }
    const overlays = (
      <>
        {sheet === "usage" && <UsagePage onClose={closeSheet} onSignedOut={signedOut} />}
        {sheet === "admin" && <AdminPage onClose={closeSheet} onSignedOut={signedOut} selfId={user?.id ?? null} />}
        {sheet === "profile" && (
          <ProfilePage
            onClose={closeSheet}
            onSignedOut={signedOut}
            onChanged={(profile) => {
              setSession((now) =>
                now.kind === "signedIn" ? { ...now, user: { ...now.user, name: profile.name, deletion: sessionDeletion(profile.deletion) } } : now,
              );
              setUserMode(profile.interfaceMode);
              setDefaultUnitSystem(profile.defaultUnitSystem);
              setFirstRun(profile.firstRunSeenAt === null ? "pending" : "seen");
            }}
            onDeletionRead={(deletion) => {
              const read = sessionDeletion(deletion);
              setSession((now) =>
                now.kind !== "signedIn" ||
                (now.user.deletion?.deleteAfter === read?.deleteAfter && now.user.deletion?.requestedBy === read?.requestedBy)
                  ? now
                  : { ...now, user: { ...now.user, deletion: read } },
              );
            }}
          />
        )}
      </>
    );

    if (page.kind === "case") {
      return (
        <CasePage
          key={`case:${page.id}`}
          caseId={page.id}
          theme={theme}
          onTheme={setTheme}
          onHome={() => navigate(WORKBENCH_PATH)}
          onBack={backToCases}
          onOpen={() => navigate(examplePath(page.id))}
          onSignedOut={exampleSignedOut}
          signedIn={user !== null}
          onCopied={openCopy}
          onSignIn={() => setSigningIn(true)}
          userMenu={bellAndUserMenu}
          statusBar={<StatusBar />}
          overlays={overlays}
          notice={notice}
        />
      );
    }
    // Every page from here on has the workbench's width.
    if (smallScreen) {
      return (
        <SmallScreenPage
          signedIn={user !== null}
          onOpen={openAnyway}
          theme={theme}
          onTheme={setTheme}
          userMenu={bellAndUserMenu}
          notice={notice}
          statusBar={<StatusBar />}
          overlays={overlays}
        />
      );
    }
    if (page.kind === "example") {
      return (
        <Workbench
          key={`example:${page.id}`}
          projectId={page.id}
          user={user}
          visitor={{
            exampleId: page.id,
            signedIn: user !== null,
            onSignIn: () => setSigningIn(true),
            onCopied: openCopy,
          }}
          userMode={userMode}
          theme={theme}
          onTheme={setTheme}
          onHome={() => navigate(WORKBENCH_PATH)}
          onSignedOut={exampleSignedOut}
          onUsage={openUsage}
          onOpenProject={(id) => navigate(projectPath(id))}
          onNewProject={() => {
            navigate(WORKBENCH_PATH);
            setStartNew(true);
          }}
          onExamples={openExamples}
          userMenu={userMenu}
          bell={bell}
          notice={notice}
          overlays={overlays}
        />
      );
    }
    if (user === null) return null;
    if (page.kind === "project") {
      return (
        <Workbench
          key={page.id}
          projectId={page.id}
          user={user}
          openOn={opening?.projectId === page.id ? opening : undefined}
          userMode={userMode}
          theme={theme}
          onTheme={setTheme}
          onHome={() => navigate(WORKBENCH_PATH)}
          onSignedOut={signedOut}
          onUsage={openUsage}
          onOpenProject={(id) => navigate(projectPath(id))}
          onProjectPage={() => navigate(projectPagePath(page.id))}
          onOpenCase={(id) => navigate(casePath(id))}
          onNewProject={() => {
            navigate(WORKBENCH_PATH);
            setStartNew(true);
          }}
          onExamples={openExamples}
          userMenu={userMenu}
          bell={bell}
          notice={notice}
          overlays={overlays}
        />
      );
    }
    if (page.kind === "projectPage") {
      return (
        <ProjectPage
          key={`page:${page.id}`}
          projectId={page.id}
          user={user}
          theme={theme}
          onTheme={setTheme}
          onOpenWorkbench={() => navigate(projectPath(page.id))}
          onOpenRun={(simulationId, runId) => {
            navigate(projectPath(page.id));
            setOpening({ projectId: page.id, simulationId, runId });
          }}
          onHome={() => navigate(WORKBENCH_PATH)}
          onSignedOut={signedOut}
          userMenu={bellAndUserMenu}
          notice={notice}
          statusBar={<StatusBar />}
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
        onProjectPage={(id) => navigate(projectPagePath(id))}
        onSignedOut={signedOut}
        statusBar={<StatusBar />}
        userMenu={bellAndUserMenu}
        notice={notice}
        startNew={startNew}
        defaultUnitSystem={defaultUnitSystem}
        onUsage={openUsage}
        openOn={homeTab ?? undefined}
        onOpenExample={(id) => navigate(examplePath(id))}
        onCopiedExample={openCopy}
        firstRun={firstRun}
        onStartTutorial={startTutorial}
        onSkipTutorial={firstRunSeen}
        overlays={overlays}
      />
    );
  };
  return <HeldContext.Provider value={held}>{pageDrawn()}</HeldContext.Provider>;
}

/**
 * The panels that are read more than written: for an account held to reading (M22.2) they stay as
 * they are and grey their own few controls that write (Run again, Cancel, a share link, Make
 * current, a new simulation). Every other panel is the setup's or a step's, and is greyed whole.
 */
const HELD_PANELS_OWN = new Set(["run", "runs", "sweepable", "check", "small", "preparations", "mapping", "simulations", "meshes", "healing"]);
function heldPanelOwn(item: string): boolean {
  return HELD_PANELS_OWN.has(item) || preparationOf(item) !== null;
}

/** The next workspace, offered when a step finishes (SPEC 13.2 rule 4): nothing moves until it is taken. */
type Offer = {
  workspace: Workspace;
  /** What finished. */
  text: string;
  /** The run whose results the offer opens. */
  runId?: string;
};

/** An example opened read-only (SPEC 13.4, visitor mode, M19.7b, ADR-190). */
export type Visiting = {
  /** The example's id in the server's catalogue. */
  exampleId: string;
  /** Whether a user is signed in; the prompt offers Sign in to a visitor alone. */
  signedIn: boolean;
  /** Goes to the sign-in form, from the prompt. */
  onSignIn: () => void;
  /** Opens the copy of the example a signed-in user made with Copy to my projects (M19.7c). */
  onCopied: (copy: ExampleCopyResponse) => void;
};

/**
 * A run to open on its results once its project's workbench opens: a copy of an example (M19.7c).
 * With `tour`, the copy of the tutorial made from its "start here" mark (M19.14a): it opens on its
 * geometry with the first-run overlay instead. With `told`, a run opened from the notifications
 * (M22.6b), by how it ended: it opens on its own panel, in a workbench already open too.
 */
type Opening = { projectId: string; simulationId: string; runId: string; tour?: boolean; told?: EndedRun["status"] };

/** A mapping report to read (SPEC 3.8 rule 6, M20.10b): which simulation's, and which. */
type Review = { simulationId: string; reportId: string };

/**
 * One project's workbench: the header and ribbon across the top (UI redesign, ADR-094), tree on
 * the left, viewer in the centre, settings on the right, status bar along the bottom. The ribbon
 * and the viewer's mode are those of the workspace shown (SPEC 13.2, M19.2a); the tree, the
 * panels and the setup are the same in all four.
 *
 * With `visitor`, it is the read-only workbench of an example (M19.7b): every record is read from
 * the example's read-only routes (src/visit/reader.ts), it opens on the stored run's results, and
 * anything that would change the model or queue a job (an edit, Generate, Run, Copy) opens the
 * prompt instead. Nothing is written: the mode and the unit system chosen stay in the page. A
 * signed-in user's Copy to my projects copies it into their projects (M19.7c) and opens the copy.
 *
 * With `openOn`, a project's workbench opens that simulation on that run's results, as an example
 * opens on its stored run: the copy of an example just made (M19.7c). The copy of the tutorial made
 * from its "start here" mark opens on its geometry with the first-run overlay instead (M19.14a).
 */
function Workbench({
  projectId,
  user,
  visitor,
  openOn,
  userMode,
  theme,
  onTheme: setTheme,
  onHome,
  onSignedOut: signedOut,
  onUsage,
  onOpenProject,
  onProjectPage,
  onNewProject,
  onExamples,
  onOpenCase,
  userMenu,
  bell,
  notice,
  overlays,
}: {
  projectId: string;
  /** The user signed in; null for a visitor reading an example. */
  user: SessionUser | null;
  /** Given for an example opened read-only. */
  visitor?: Visiting;
  /** The simulation and run to open on its results, once: a copy of an example just made; with the tour, on its geometry. */
  openOn?: Pick<Opening, "simulationId" | "runId" | "tour" | "told">;
  /** The mode the user's simulations open in unless one names its own (SPEC 0.6). */
  userMode: InterfaceMode;
  theme: Theme;
  onTheme: (next: Theme) => void;
  onHome: () => void;
  onSignedOut: (notice?: string) => void;
  /** Opens the Usage page, from the title bar's meter. */
  onUsage: () => void;
  /** Opens another project, from the app menu's recent projects. */
  onOpenProject: (id: string) => void;
  /** Opens this project's page (SPEC 13.8, M19.5b), from the app menu; not given for an example. */
  onProjectPage?: () => void;
  /** Goes to the projects with a new project's name asked for. */
  onNewProject: () => void;
  /** Goes to the start page on its Examples tab (M22.7). */
  onExamples: () => void;
  /** Opens a verification case's page, from the comparison of a run copied from it (M21.6). */
  onOpenCase?: (id: string) => void;
  /** The title bar's user menu. */
  userMenu: ReactNode;
  /** The title bar's notifications bell (M22.6b); none for a visitor. */
  bell?: ReactNode;
  /** The line under the title bar, while the account is set to be deleted (M24.14). */
  notice?: ReactNode;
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
  const { putGeometry, putSimulation, changeSimulation } = contents;
  const geometries = contents.state.kind === "loaded" ? contents.state.geometries : [];
  const simulationList = contents.state.kind === "loaded" ? contents.state.simulations : [];
  const [selection, setSelection] = useState<ReadonlySet<number>>(new Set());
  // Edges picked in the viewer while a local size on edges is open (M2.8), or a support picking
  // edges (ADR-105).
  const [edgeSelection, setEdgeSelection] = useState<ReadonlySet<number>>(new Set());
  // Bodies and vertices picked in the viewer (M19.11a).
  const [bodySelection, setBodySelection] = useState<ReadonlySet<number>>(new Set());
  const [vertexSelection, setVertexSelection] = useState<ReadonlySet<number>>(new Set());
  // Which of them the user picked by hand, and for which tool (M22.21, ADR-400; M22.31, ADR-415).
  const picks = usePicks({ faces: selection, edges: edgeSelection, vertices: vertexSelection, bodies: bodySelection });
  // The selection filter last chosen (M19.11a): the viewer picks with it where it applies. A
  // fixed support or prescribed displacement's Faces or Edges choice is the same choice.
  const [filter, setFilter] = useState<SelectionFilter>("faces");
  // The tree item whose settings are shown: "geometry", a group, or a spec item's id.
  // The open item; "mesh" stands for the mesh runs use (M15.2), which `selected` below names.
  const [picked, setPicked] = useState("geometry");
  // The workspace shown (SPEC 13.2): it changes the ribbon and the viewer's mode, never the setup.
  const [workspace, setShownWorkspace] = useState<Workspace>("prepare");
  // How often an item or a workspace was opened, also the one already shown: the answer to Start
  // setup opens its panel only when nothing was opened while it was waited for (M22.40, ADR-425).
  const moves = useRef(0);
  const setSelected = useCallback((item: string) => {
    moves.current += 1;
    setPicked(item);
  }, []);
  const setWorkspace = useCallback((next: Workspace) => {
    moves.current += 1;
    setShownWorkspace(next);
  }, []);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [geometryRefresh, setGeometryRefresh] = useState(0);
  // The side panels can be folded away to give the viewer the whole width.
  const [treeShown, setTreeShown] = useState(true);
  const [settingsShown, setSettingsShown] = useState(true);
  // The layout of SPEC 13.1 (M19.2c, ADR-180): the ribbon folded to its tabs (Ctrl+F1), the
  // viewer alone on the screen (F11), and the bottom dock with its tab shown. None is stored.
  const [ribbonCollapsed, setRibbonCollapsed] = useState(false);
  const [viewerFull, setViewerFull] = useState(false);
  // The keyboard map (SPEC 13.10, 18.6; M19.12a), open over the workbench; F2 and F3 ask the
  // settings panel's name field and the tree's find field for the keys, counted so that every
  // press asks again.
  const [keyboardMapOpen, setKeyboardMapOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [modelInfoOpen, setModelInfoOpen] = useState(false);
  // Export the mesh (M20.10h): its dialog over the workbench.
  const [meshExportOpen, setMeshExportOpen] = useState(false);
  // Command search (SPEC 13.5; M19.10, ADR-209): the dialog open over the workbench, and the
  // command it chose last, which the ribbon brings forward.
  const [searchOpen, setSearchOpen] = useState(false);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const toast = useToast();
  const [renameAsked, setRenameAsked] = useState(0);
  const [findAsked, setFindAsked] = useState(0);
  const [dockOpen, setDockOpen] = useState(false);
  const [dockTab, setDockTab] = useState<DockTab>("messages");
  // The simulation whose checks Check model was asked for (M21.9): what they find heads the
  // Messages pane while it stays open.
  const [checkAsked, setCheckAsked] = useState<string | null>(null);
  // The mesh's quality view in the viewer (M20.9c, ADR-245), null while it is off.
  const [qualityView, setQualityView] = useState<QualityView | null>(null);
  // The healing options the next upload takes (SPEC 3.1, M20.10a), and those a check row's action
  // turns on in Re-import with options.
  const [uploadHealing, setUploadHealing] = useState<HealingOptions>(NO_HEALING);
  const [reimportPreset, setReimportPreset] = useState<Partial<HealingOptions>>({});
  // What a small feature's action fills in on Merge faces, Collapse edges or Defeature (M20.10i),
  // kept while that panel is open.
  const [stepPreset, setStepPreset] = useState<StepPreset | null>(null);
  useEffect(() => {
    if (stepPreset !== null && picked !== stepPreset.item) setStepPreset(null);
  }, [picked, stepPreset]);
  // Split by plane's plane (M20.10c), drawn by the viewer while its panel is open.
  const [splitPlane, setSplitPlane] = useState<Plane | null>(null);
  // The sphere or box of influence whose panel is open (M20.10f), as the viewer draws it.
  const [regionDrawn, setRegionDrawn] = useState<RegionDrawn | null>(null);
  const [resultChoice, setResultChoice] = useState<ResultChoice>({
    quantity: "vonMises",
    deformation: "auto",
    mode: 1,
    animate: false,
  });
  // The result panels the ribbon opens over the viewer (M17.1).
  const [resultPanels, setResultPanels] = useState<ReadonlySet<ResultPanel>>(new Set());
  // The result view's screenshot and video (M17.2), which the ribbon calls.
  const capture = useRef<ViewerCapture | null>(null);
  const viewerTools = useRef<ViewerTools | null>(null);
  // The read-only workbench's prompt (M19.7b): what the person tried, or null while it is closed.
  const readOnly = visitor !== undefined;
  // What this site offers (SPEC 17.15), drawn again when the answer comes: Publish on a run and
  // its command exist only where the capabilities say `publish` (M22.5b).
  const offered = useCapabilities();
  // An account held to reading (M22.2, ADR-339): the reason every control that would change
  // something is greyed with, or null. `locked` is where the page itself must not write: nothing
  // is recorded or stored by itself for an example, or for a held account.
  const heldWhy = useHeld();
  const locked = readOnly || heldWhy !== null;
  const [prompt, setPrompt] = useState<PromptAction | null>(null);
  // Bumped when the prompt closes, so a panel drops a value typed into it and shows the setup again.
  const [promptClosed, setPromptClosed] = useState(0);
  // Copy to my projects (M19.7c): while the copy is being made, and why the last one was not.
  const [copying, setCopying] = useState(false);
  const [copyProblem, setCopyProblem] = useState<string>();
  // The Tools tab's Duplicate (M22.7): while the copy of the open project is being made.
  const [duplicating, setDuplicating] = useState(false);
  // The first-run overlay (SPEC 13.9, M19.14a): the step shown, and the runs there were when the
  // tour began, so that the run the user starts is told apart from the copied one. Null while no
  // tour is shown.
  const [tour, setTour] = useState<{
    step: FirstRunStep;
    before: ReadonlySet<string>;
    movedFor: string | null;
  } | null>(null);
  const tourBegun = useRef(false);
  // A write the reader refused, from a panel this component does not stop first, opens it too.
  useEffect(() => (readOnly ? onRefusedWrite(() => setPrompt((open) => open ?? "edit")) : undefined), [readOnly]);

  // Face tags belong to one geometry, so a different geometry starts with no selection.
  const geometryId = geometry?.id;
  useEffect(() => {
    void geometryId;
    setSelection(new Set());
    setEdgeSelection(new Set());
    setBodySelection(new Set());
    setVertexSelection(new Set());
  }, [geometryId]);

  // Once the lists are loaded, the newest simulation opens with its geometry, or else the newest
  // geometry; one this tab keeps unsaved changes of comes first, so that they are put back (M24.37).
  useEffect(() => {
    if (contents.state.kind !== "loaded" || shownGeometryId !== undefined) return;
    const { simulations } = contents.state;
    // A copy just made opens its own simulation (M19.7c); it is the project's only one.
    const first =
      simulations.find((s) => s.id === openOn?.simulationId) ??
      simulations.find((s) => user !== null && hasUnsaved(user.id, s)) ??
      simulations[0];
    setShownGeometryId(first?.geometryId ?? contents.state.geometries[0]?.id ?? null);
    setOpenSimulationId(first?.id ?? null);
  }, [contents.state, shownGeometryId, openOn?.simulationId, user]);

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
    openItem("geometry");
  }

  /**
   * Opens one of the project's simulations with its geometry, at one of its items. Its own row
   * belongs to no workspace, so the one shown stays.
   */
  function pickSimulation(id: string, item = "simulation", runHasResults = false) {
    const picked = simulationList.find((s) => s.id === id);
    if (picked === undefined) return;
    setShownGeometryId(picked.geometryId);
    setOpenSimulationId(id);
    openItem(item, picked.spec, runHasResults);
  }

  /** Opens a simulation just made: its geometry's unit is now locked, so the geometry is read again. */
  function opened(created: SimulationView) {
    putSimulation(created);
    setShownGeometryId(created.geometryId);
    setOpenSimulationId(created.id);
    setGeometryRefresh((n) => n + 1);
  }

  // The simulation needs its own geometry loaded; while another is still shown, it waits.
  const simulation = useSimulation(
    geometry !== null && geometry.id === shownGeometryId ? geometry : null,
    openSimulationId,
    signedOut,
    readOnly,
    user?.id ?? null,
  );
  const { setup } = simulation;
  // A simulation nobody named is called by its analysis type once a change of it is stored (M22.28).
  useSimulationName(readOnly ? null : simulation, simulationList, changeSimulation);
  // The shown geometry's preparations and the open simulation's mapping reports (SPEC 3.8, 13.1;
  // M20.10b), read again after a preparation is made, named or made current, and after a report
  // is accepted or kept. An example's reader lists none.
  const [preparationsRead, setPreparationsRead] = useState(0);
  const [reportsRead, setReportsRead] = useState(0);
  const preparationList = usePreparations(
    readOnly || geometry === null || geometry.id !== shownGeometryId || geometry.status !== "ready" ? null : geometry.id,
    preparationsRead,
    signedOut,
  );
  const { preparations } = preparationList;
  const reports = useMappingReports(readOnly || setup.kind !== "open" ? null : setup.id, reportsRead, signedOut);
  const firstPreparationId = preparations.find((p) => p.number === 1)?.id ?? null;
  const simulationPreparationId = setup.kind === "open" ? (setup.preparationId ?? null) : null;
  // The reports still open from the preparation the simulation is on: its Geometry node is outdated
  // until the user accepts or keeps them (SPEC 3.4 rule 6).
  const stillOpen = useMemo(
    () => openReports(reports, setup.kind === "open" ? { preparationId: simulationPreparationId } : null),
    [reports, setup.kind, simulationPreparationId],
  );
  const outdatedWhy = outdatedNote(stillOpen, preparations);
  // The preparation the open simulation is on, which the viewer draws and a Prepare step is added
  // to (M20.10c); the first while no simulation is open, whose model the geometry's files are.
  const stepBase = preparations.find((p) => p.id === (simulationPreparationId ?? firstPreparationId)) ?? null;
  // The bodies its recipe suppressed, listed in the tree with the suppressed mark (SPEC 13.6).
  const suppressed = useMemo(
    () => (stepBase === null || setup.kind !== "open" ? [] : suppressedBodies(stepBase, preparations)),
    [stepBase, preparations, setup.kind],
  );
  const suppressedLabels = useSuppressedLabels(readOnly ? null : (geometry?.id ?? null), suppressed, preparations, signedOut);
  // The reports a new preparation opened, read one after another, and the one being read now.
  const [reviewQueue, setReviewQueue] = useState<readonly Review[]>([]);
  const [reviewing, setReviewing] = useState<Review | null>(null);
  // The step whose apply opened the reports, shown at the top of the open simulation's (M20.28).
  const [applied, setApplied] = useState<AppliedStep | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [preparationProblem, setPreparationProblem] = useState<string>();
  // The preparation a shown run's mesh was made from, whose tags its results carry.
  const [runPreparation, setRunPreparation] = useState<{ meshId: string; preparationId: string | null } | null>(null);
  // The report the dialog reads: the one asked for, else the open simulation's newest still open.
  const newestOpen = stillOpen[0];
  const review: Review | null =
    reviewing ?? (setup.kind === "open" && newestOpen !== undefined ? { simulationId: setup.id, reportId: newestOpen.id } : null);
  const reviewSummary =
    review !== null && setup.kind === "open" && setup.id === review.simulationId ? (reports.find((r) => r.id === review.reportId) ?? null) : null;
  /**
   * The preparation the viewer draws, as the viewer is given it: the one named, whether or not the
   * list of preparations has been read (the server serves a first preparation's files from the
   * geometry's own), so a simulation is never drawn on another preparation's faces; null where
   * none is named, the geometry's own files.
   */
  const drawnOf = (id: string | null | undefined): string | null => id ?? null;
  // Moving to another node, or to another workspace, stores the panel's changes (SPEC 13.1, M19.12b).
  const commitSetup = simulation.commit;
  const place = `${picked} ${workspace}`;
  const placeBefore = useRef(place);
  useEffect(() => {
    if (placeBefore.current === place) return;
    placeBefore.current = place;
    picks.settled();
    void commitSetup();
  });
  // An example's setup is never changed: an edit opens the prompt.
  const ownEdit = simulation.edit;
  const edit = useCallback(
    (next: SimulationSpec) => {
      if (readOnly) setPrompt("edit");
      // A held account's setup is never changed: its fields are greyed, and nothing reaches here.
      else if (heldWhy === null) ownEdit(next);
    },
    [readOnly, heldWhy, ownEdit],
  );
  // Simple or Advanced (SPEC 0.6, 13.2 rule 5; M19.2d): the open simulation's own mode, else the user's.
  const mode = setup.kind === "open" ? modeOf(simulation.mode, userMode) : userMode;
  // The open simulation's mode, for the title bar's menus (M25.8, ADR-348 item 8): the user menu
  // sets it beside the person's own, and a visitor's menu beside Sign in sets it for the page.
  const setSimulationMode = simulation.setMode;
  const simulationMode = useMemo<SimulationMode | null>(
    () =>
      setup.kind === "open"
        ? { mode, own: simulation.mode, user: userMode, onChange: (own) => void setSimulationMode(own), pageOnly: locked }
        : null,
    [setup.kind, mode, simulation.mode, userMode, setSimulationMode, locked],
  );
  // A mode the server did not store is said where it is seen, since the menu has closed by then.
  const modeProblem = simulation.modeProblem;
  useEffect(() => {
    if (modeProblem !== undefined) toast.show(modeProblem, "problem");
  }, [modeProblem, toast]);

  const spec = setup.kind === "open" ? setup.spec : null;
  // The last deletion's Undo (M24.37) stands while the setup is as the deletion left it.
  const undoable = useRef<{ after: SimulationSpec; close: () => void } | null>(null);
  useEffect(() => {
    if (undoable.current === null || undoable.current.after === spec) return;
    undoable.current.close();
    undoable.current = null;
  }, [spec]);
  useEffect(() => () => undoable.current?.close(), []);
  // A setup changed in another tab is told in the settings panel, with the way to reload it.
  const changedElsewhere = simulation.save.kind === "failed" && simulation.save.changed ? simulation.save.problem : undefined;
  useEffect(() => {
    if (changedElsewhere !== undefined) setSettingsShown(true);
  }, [changedElsewhere]);
  // The items whose L2 or L3 settings are not their defaults, badged in Simple mode (SPEC 0.6).
  const advancedNow = useMemo(() => (spec === null ? new Map<string, readonly string[]>() : advancedChanges(spec)), [spec]);
  const meshes = useMesh(setup.kind === "open" ? setup.id : null, signedOut);
  // A mesh made on another preparation than the simulation's is not its mesh: a run refuses it
  // (M20.4b), so it is left out and its named mesh carries the outdated mark (M20.10b).
  const { ownMeshes, staleMeshes } = useMemo(() => {
    const own = new Map<string, MeshView>();
    const stale = new Set<string>();
    for (const [named, made] of meshes.meshes) {
      if (onAnotherPreparation(made.preparationId, simulationPreparationId, firstPreparationId)) stale.add(named);
      else own.set(named, made);
    }
    return { ownMeshes: own as ReadonlyMap<string, MeshView>, staleMeshes: stale as ReadonlySet<string> };
  }, [meshes.meshes, simulationPreparationId, firstPreparationId]);
  const meshWait = meshes.wait;
  // The named mesh runs use (M15.2, ADR-135) and its latest mesh.
  const chosenId = spec === null ? null : chosenMeshId(spec);
  const mesh = chosenId === null ? null : (ownMeshes.get(chosenId) ?? null);
  // The mesh whose quality warnings the user has acknowledged for a run (M20.9a, SPEC 4.11); a new
  // mesh asks again. A run asks only when more than a small share of the mesh's elements is warned
  // (SPEC 4.3; M20.35, ADR-265), and only then is an acknowledgement sent.
  const [acknowledgedMesh, setAcknowledgedMesh] = useState<string | null>(null);
  const meshWarned = mesh !== null && mesh.status === "ready" && mesh.quality?.gate?.verdict === "warn";
  // Why a run waits: more than a share of the mesh, or of one body, warned (M20.36, ADR-266).
  const warningsHeld = meshWarned ? meshWarningsHeld(mesh.quality, mesh.elementCount) : null;
  const warningsNeeded = warningsHeld !== null;
  const warningsAcknowledged = mesh !== null && warningsNeeded && acknowledgedMesh === mesh.id;
  const selected = picked === "mesh" && chosenId !== null ? chosenId : picked;
  // The named mesh whose panel is open, or whose local size is.
  const openMesh =
    spec === null ? undefined : (namedMeshOf(spec, selected) ?? localSizeMesh(spec, selected) ?? controlMesh(spec, selected));
  // A run queued here is watched until it ends, and told then (SPEC 13.8, M22.6b).
  const runs = useRun(setup.kind === "open" ? setup.id : null, signedOut, (queued) => {
    if (user === null) return;
    runQueued(user.id, {
      runId: queued.id,
      projectId,
      projectName: project.state.kind === "open" ? project.state.project.name : "",
      simulationId: queued.simulationId,
      simulationName: simulationList.find((s) => s.id === queued.simulationId)?.name ?? "",
      number: queued.number ?? null,
      // By this browser's clock, which is the one that later says how old the entry is.
      queuedAt: new Date().toISOString(),
    });
  });
  const solver = spec === null ? DEFAULT_SOLVER : specSolver(spec);
  // The server estimates the load cases it has stored, so theirs are the ones of the last save (M22.31).
  const storedCases = useRef<number | null>(null);
  if (spec !== null && simulation.save.kind === "saved") storedCases.current = specRunKind(spec).loadCases ?? null;
  const estimate = useEstimate(
    setup.kind === "open" ? setup.id : null,
    setup.kind === "open" && mesh?.status === "ready" && meshIsCurrent(setup.spec, mesh) ? mesh.id : null,
    solver,
    spec === null ? "linear_static" : spec.analysis,
    spec === null ? null : specRunKind(spec).modes ?? null,
    storedCases.current,
    signedOut,
  );
  // The largest run this server takes, which a mesh is held to before it is made and after (M24.39).
  const room = useRunRoom(setup.kind === "open" && !readOnly, mesh?.status === "ready" ? mesh.id : null);
  const beforeGenerate = useBeforeGenerate();
  const { run } = runs;
  // The keyword strip at the settings panel's foot (M22.10): Advanced mode, an item of the setup.
  const [keywordsOpen, setKeywordsOpen] = useKeywordStripOpen();
  const keywordStrip = () => {
    if (setup.kind !== "open" || showGeometry || mode !== "advanced") return undefined;
    const target = keywordTarget(setup.spec, selected);
    if (target === null) return undefined;
    return (
      <KeywordStrip
        key={target.marked ? target.ids.join(" ") : target.name}
        target={target}
        runs={runs.runs}
        spec={setup.spec}
        frozen={{ topology: setup.topology, preparationId: setup.preparationId ?? null }}
        open={keywordsOpen}
        onOpenChange={setKeywordsOpen}
      />
    );
  };
  // What the last finished run on the open simulation's preparation tied of each bond (M20.13b).
  const bondRun = setup.kind === "open" ? lastRunBonds(runs.runs, setup.preparationId ?? null) : null;
  const redetect = useRedetect({
    simulationId: setup.kind === "open" ? setup.id : "",
    geometryId: geometry?.id ?? "",
    preparationId: setup.kind === "open" ? (setup.preparationId ?? null) : null,
    onSignedOut: signedOut,
    store: simulation.commit,
    onApplied: (view) => simulation.moved(view),
  });
  /** The estimate card before Generate for mesh settings, on the simulation's preparation (M20.11). */
  const settingsEstimate = (settings: MeshSettings | undefined): BeforeGenerate | null =>
    setup.kind === "open" && spec !== null && settings !== undefined
      ? beforeGenerate(settings, setup.topology, solver, specRunKind(spec), room)
      : null;
  /** That a mesh made with `settings` is too large for a run on this server, and the coarser one that fits (M24.39). */
  const madeRoom = (settings: MeshSettings, made: MeshView | null): RoomJudgement | null =>
    setup.kind === "open" && spec !== null && made?.status === "ready" && made.elementCount !== null && made.nodeCount !== null &&
    runSolverProblem(solver, specRunKind(spec)) === null
      ? roomAfter(meshCounts({ ...made, elementCount: made.elementCount, nodeCount: made.nodeCount }), settings, setup.topology, {
          solver,
          kind: specRunKind(spec),
          room,
        })
      : null;
  // An example opens on its stored run's results (SPEC 13.4), once, as its view "Example" shows
  // them (ADR-181); the person moves about from there. So does a copy of one just made (M19.7c),
  // whose saved views are the example's.
  const opensOnResults = readOnly || (openOn !== undefined && openOn.tour !== true && openOn.told === undefined);
  const openedOnResults = useRef(false);
  const exampleViews = useViews(opensOnResults && setup.kind === "open" ? setup.id : null, signedOut);
  // Undefined while the views load; null when there is none, or they could not be read.
  const exampleView =
    exampleViews.list.kind === "ok"
      ? (exampleViews.list.views.find((v) => v.name === EXAMPLE_VIEW) ?? null)
      : exampleViews.list.kind === "failed"
        ? null
        : undefined;
  useEffect(() => {
    if (!opensOnResults || openedOnResults.current || spec === null || exampleView === undefined) return;
    if (openOn !== undefined && run !== null && run.id !== openOn.runId && runs.runs.some((r) => r.id === openOn.runId)) {
      runs.show(openOn.runId);
      return;
    }
    if (run?.status !== "succeeded") return;
    openedOnResults.current = true;
    const shows = exampleView?.settings.result ?? null;
    if (shows !== null) {
      setResultChoice((was) => ({
        ...was,
        quantity: shows.quantity,
        deformation: shows.deformation,
        mode: shows.mode ?? 1,
        set: resultSetOf(run.result, shows.resultSet) ?? 1,
        components: shows.components ?? null,
        legend: shows.legend ?? null,
        safety: shows.safety ?? null,
      }));
    }
    openItem("run", spec, true);
  });

  // The tour begins once the copy's setup and runs are loaded, on its geometry (M19.14a).
  const runsListed = runs.state.kind === "loaded";
  useEffect(() => {
    if (openOn?.tour !== true || tourBegun.current || spec === null || !runsListed) return;
    tourBegun.current = true;
    setTour({ step: "geometry", before: new Set(runs.runs.map((r) => r.id)), movedFor: null });
    openItem("geometry");
  });
  // The run the user started during the tour, and where it stands.
  const tourRun = tour === null ? null : tourRunOf(runs.runs, tour.before);
  const tourRunNow = tourRunState(tourRun);
  // Pressing Run leaves the Run step for the result's by itself; a result that comes in while the
  // result's step shows opens in Results, once.
  const tourResultShown = useRef<string | null>(null);
  useEffect(() => {
    if (tour === null) return;
    const runId = tourRun?.id ?? null;
    const after = stepAfterRun(tour.step, runId, tour.movedFor);
    if (after !== tour.step) setTour({ ...tour, step: after, movedFor: runId });
    if (after === "result" && tourRun !== null && tourRunNow === "succeeded" && tourResultShown.current !== tourRun.id) {
      tourResultShown.current = tourRun.id;
      runs.show(tourRun.id);
      openItem("run", spec, true);
    }
  });

  /** Moves the tour to a step and opens what it talks about. */
  function tourStep(step: FirstRunStep) {
    if (tour === null || spec === null) return;
    setTour({ ...tour, step });
    if (step === "result" && tourRun !== null) {
      runs.show(tourRun.id);
      select("run", tourRun.status === "succeeded");
      return;
    }
    const item = stepItem(step, spec);
    if (item === "geometry") openItem("geometry");
    else if (item !== null) select(item);
    setSettingsShown(true);
  }

  /**
   * Opens a tree item and moves to the workspace it belongs to (SPEC 13.2 rule 2). `inSpec` is
   * the setup that holds the item, when it was added by the edit that opens it; a run belongs to
   * Results when it has results to read, and to Solve until then.
   */
  function openItem(item: string, inSpec: SimulationSpec | null = spec, runHasResults = run?.status === "succeeded") {
    if (item !== selected && keepsPicks(inSpec, item)) startPicking();
    setSelected(item);
    const place = placeOf(item, inSpec, runHasResults);
    if (place !== null) setWorkspace(place.workspace);
  }
  /** Selects these in the viewer in place of everything selected. */
  function selectOnly(next: Partial<Record<HandPicked, Iterable<number>>>) {
    setSelection(new Set(next.faces));
    setEdgeSelection(new Set(next.edges));
    setVertexSelection(new Set(next.vertices));
    setBodySelection(new Set(next.bodies));
  }
  /** Selects faces because the user asked to see them: a Prepare step opened next starts with them (M22.31, ADR-415). */
  function pointAtFaces(faces: Iterable<number>) {
    const shown = new Set(faces);
    setSelection(shown);
    picks.pointAt("faces", shown);
  }
  /**
   * Whether the viewer draws the model the setup is on: a face's tag on another preparation (one
   * opened in the tree, an older run's) names another face of this one, so no tool takes it.
   */
  const drawsSetup = () => !onAnotherPreparation(drawnPreparation, simulationPreparationId, firstPreparationId);
  /** The picks of an entity no tool has taken, which the next support, load or mesh size takes. */
  const freePicks = (entity: HandPicked) => (drawsSetup() ? picks.free(entity) : []);
  /** What a panel whose picks wait for a button starts with, of each kind. */
  const startingPicks = () => {
    const start = (entity: HandPicked) => (drawsSetup() ? picks.start(entity) : []);
    return { faces: start("faces"), edges: start("edges"), vertices: start("vertices"), bodies: start("bodies") };
  };
  /**
   * A panel whose picks wait for a button opens (M22.31, ADR-415): it starts with what was picked by
   * hand for no other tool and what the user had shown, never with what another item holds, and that
   * is the panel's own from then on.
   */
  function startPicking() {
    selectOnly(startingPicks());
    picks.used();
  }
  // What the result view shows: the chosen quantity and shape, as far as the run has them (a
  // steady-state thermal run, M5.1, has the temperature alone, undeformed).
  // A run of load cases shows one result set at a time (M21.4, ADR-317): its summary stands for the run's.
  const shownRun = run !== null && run.status === "succeeded" ? runOfSet(run, resultChoice.set) : run;
  const shownChoice = shownRun?.status === "succeeded" ? runChoice(shownRun, resultChoice) : resultChoice;
  const project = useProject(projectId, true, signedOut, locked);
  // The project's thumbnail on the home page (M14.3): drawn from the geometry once it is ready,
  // when the stored picture is older than the geometry, once per geometry.
  const thumbnailDrawn = useRef<string | null>(null);
  const openProject = project.state.kind === "open" ? project.state.project : null;
  const replaceProject = project.replace;
  useTabTitle(openProject?.name ?? null);
  useEffect(() => {
    if (locked || openProject === null || geometry === null || geometry.status !== "ready") return;
    if (thumbnailDrawn.current === geometry.id) return;
    if (openProject.thumbnailAt !== null && openProject.thumbnailAt >= geometry.createdAt) return;
    thumbnailDrawn.current = geometry.id;
    void storeThumbnail(projectId, geometry.id).then((result) => {
      // A thumbnail is a convenience: the home shows an icon without one, so a failure is not shown.
      if (result.kind === "ok") replaceProject(result.value);
    });
  }, [locked, openProject, geometry, projectId, replaceProject]);
  const materials = useMaterials(setup.kind === "open", signedOut);
  const { unitSystem } = project;
  // The result view's display units (M3.7): one object per choice, so the viewer does not redraw
  // the results on every render.
  const displayUnits = useDisplayUnits(user?.id ?? null, unitSystem);
  const resultUnits = displayUnits.units;
  // What each body is called (M4.1): its part name from the STEP file, or "Body <tag>".
  // The names given in the setup (M20.10e) come before the file's.
  // The vertices of the setup's preparation, where the edges end (vertex sizes, M20.10f).
  const setupVertices = useMemo(() => (setup.kind === "open" && setup.topology.edges ? verticesOf(setup.topology.edges) : []), [setup]);
  const bodyLabels = useMemo(
    () => (setup.kind === "open" ? labelBodies(setup.topology, setup.spec.bodies) : new Map<number, string>()),
    [setup],
  );
  // The checks before a run (SPEC 1.4, 8.3, 10.5; M21.8, ADR-310), as the API makes them: what the
  // supports hold, read on the display mesh of the preparation the setup is on, and the Warnings
  // the run waits for until they are acknowledged with one tick, whose words it records. The tick
  // stands while the Warnings and their words stay the same.
  // A display mesh that could not be read is asked for again when a run is refused, so that the
  // API's Warnings, read on the same file, show here with their box.
  const checkDisplay = useCheckDisplay(
    setup.kind === "open" ? setup.spec.geometryId : null,
    setup.kind === "open" ? (setup.preparationId ?? null) : null,
    runs.requestProblem?.problem,
  );
  const held = useMemo(() => (setup.kind === "open" ? heldOf(setup.spec, setup.topology, checkDisplay) : null), [setup, checkDisplay]);
  const [acknowledgedChecks, setAcknowledgedChecks] = useState<string | null>(null);
  // The dialog at Run (M25.6, ADR-348 item 6), open with the stop limit Run was pressed with. It is
  // drawn with what it asks for as its key, so a Warning added or reworded meanwhile asks again.
  const [runAsk, setRunAsk] = useState<{ stopMultiplier: number } | null>(null);
  // The model as imported of the geometry shown, which the geometry check reads (M20.10a), and
  // what its bodies are called before a setup names them.
  const geometryTopology = setup.kind === "open" || setup.kind === "absent" ? setup.topology : null;
  const checkLabels = useMemo(
    () => (setup.kind === "open" ? bodyLabels : geometryTopology === null ? new Map<number, string>() : labelBodies(geometryTopology)),
    [setup.kind, bodyLabels, geometryTopology],
  );
  // An error of the geometry check stops a new simulation on it (SPEC 3.2). A new simulation is set
  // up on the geometry's current preparation (M20.22, ADR-243), so the check read is that
  // preparation's: the shown topology's when it is the same (the first while no simulation is open,
  // else the open simulation's), else its own, read here.
  const newPreparationId = preparations.find((p) => p.current)?.id ?? firstPreparationId;
  const shownPreparationId = setup.kind === "open" ? (simulationPreparationId ?? firstPreparationId) : firstPreparationId;
  const newElsewhere = newPreparationId !== null && shownPreparationId !== null && newPreparationId !== shownPreparationId;
  const [newTopology, setNewTopology] = useState<{ id: string; topology: Topology } | null>(null);
  useEffect(() => {
    if (!newElsewhere || geometryId === undefined || newPreparationId === null) return;
    let current = true;
    const preparationId = newPreparationId === firstPreparationId ? null : newPreparationId;
    void simulationTopology(geometryId, preparationId).then((read) => {
      if (current && read.kind === "ok") setNewTopology({ id: newPreparationId, topology: read.value });
    });
    return () => {
      current = false;
    };
  }, [newElsewhere, geometryId, newPreparationId, firstPreparationId]);
  const newOnTopology = newElsewhere ? (newTopology !== null && newTopology.id === newPreparationId ? newTopology.topology : null) : geometryTopology;
  const newSimulationBlock = simulationBlock(newOnTopology);
  // What its check found that a person accepts before a simulation is set up on it (M22.38), the
  // question while Start setup asks it, and the place a finding shown is at, on the model it is of.
  const newSimulationAsk = useMemo(() => simulationAsk(newOnTopology), [newOnTopology]);
  const [askingStart, setAskingStart] = useState(false);
  const [shownPlace, setShownPlace] = useState<{ item: string; on: Topology; place: ViewerPlace } | null>(null);
  // What Check geometry says of the preparation new simulations are set up on, when it shows
  // another model (M20.22): the check of the model as imported stays as it was.
  const newPreparation = preparations.find((p) => p.id === newPreparationId) ?? null;
  const shownPreparation = preparations.find((p) => p.id === shownPreparationId) ?? null;
  const checkCurrent =
    newElsewhere && newPreparation !== null && newOnTopology !== null
      ? {
          name: preparationName(newPreparation),
          shown: shownPreparation === null ? "the model as imported" : preparationName(shownPreparation),
          block: currentBlock(newOnTopology),
          asks: newSimulationAsk !== null,
          leavesLoose: leavesLooseFaces(newPreparation),
        }
      : null;
  // Each face's box, for a body's box in its panel (M20.10e).
  const faceBoxes = useMemo(
    () => (setup.kind === "open" ? new Map(setup.topology.faces.map((face) => [face.tag, face.bbox] as const)) : new Map<number, readonly number[]>()),
    [setup],
  );
  // What the viewer draws and weighs of each body (M20.10e): its name, colour and density.
  const viewerBodies = useMemo((): ViewerBodies | null => {
    if (setup.kind !== "open") return null;
    const { spec: shown } = setup;
    return {
      labels: bodyLabels,
      colours: new Map(shown.bodies.flatMap((b) => (b.colour === undefined ? [] : [[b.tag, b.colour] as const]))),
      densities: new Map(shown.bodies.map((b) => [b.tag, densityOf(shown, b.tag)] as const)),
    };
  }, [setup, bodyLabels]);
  // The setup's classification lines, read on the run shown by the Linearize panel (SPEC 11.4;
  // M21.1, ADR-286); a change is a draft of the setup, stored when a field is left, as any edit.
  const viewerLines = useMemo((): ViewerLines | null => {
    if (spec === null) return null;
    return {
      lines: spec.classificationLines ?? [],
      systems: spec.coordinateSystems ?? [],
      onChange: (next) => edit({ ...spec, classificationLines: next }),
      onStore: () => void commitSetup(),
      readOnly: locked,
      next: () => {
        const n = freeNumber(spec, "line");
        return { id: `line-${n}`, name: `Line ${n}` };
      },
    };
  }, [spec, edit, commitSetup, locked]);
  // The report reads the setup's lines; the setup is stored as the Report node opens, and the
  // server checks each line it is sent against the stored setup.
  const reportLines = useMemo(
    () => ({ lines: spec?.classificationLines ?? [], systems: spec?.coordinateSystems ?? [] }),
    [spec],
  );
  const statuses = useMemo(() => {
    if (setup.kind !== "open") return new Map<string, ItemStatus>();
    const result = setupStatus(setup.spec, setup.topology);
    // Each named mesh's mark says whether its latest mesh is made with its settings.
    const chosen = chosenMeshId(setup.spec);
    for (const named of namedMeshes(setup.spec)) {
      const settings = result.get(named.id);
      if (settings === undefined) continue;
      const s =
        staleMeshes.has(named.id) && settings.mark === "complete"
          ? { mark: "incomplete" as const, notes: [MESH_OF_ANOTHER_PREPARATION] }
          : meshStatus(settings, meshView(setup.spec, named), ownMeshes.get(named.id) ?? null, meshWait?.meshId === named.id ? meshWait.wait : null);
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
  }, [setup, ownMeshes, staleMeshes, meshWait, runs.latest, run]);

  /** The coarser mesh that would fit in place of one too large to run, for the run blocker (M24.39). */
  function coarserOffer(from: SimulationSpec, made: MeshView): Pick<RunBlocker, "offer"> {
    const named = namedMeshes(from).find((m) => m.id === chosenMeshId(from));
    const coarser = named === undefined ? null : (madeRoom(meshView(from, named).mesh, made)?.coarser ?? null);
    if (named === undefined || coarser === null) return {};
    return {
      offer: {
        words: coarserWords(coarser),
        button: `Use ${coarserName(coarser)}`,
        onUse: () => {
          edit(updateNamedMesh(from, named.id, coarser.mesh));
          select("mesh");
        },
      },
    };
  }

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
    // A part the supports leave free to move, or two supports asking one point for different
    // motions (SPEC 8.3, 10.5 rows 5 and 6; M21.8): the API refuses the same run.
    for (const m of held?.messages ?? []) if (m.severity === "error") blockers.push({ message: m.message, item: m.item });
    // Unsaved changes are stored when Run is pressed (M19.12b); changes with a problem are not.
    if (simulation.save.kind === "invalid") blockers.push({ message: NOT_STORABLE, item: null });
    // Without a mesh size the pre-run list already asks for one; fineness gives one (M20.10f).
    if (hasGlobalSize(setup.spec.mesh)) {
      if (chosenId !== null && staleMeshes.has(chosenId)) {
        blockers.push({ message: MESH_OF_ANOTHER_PREPARATION, item: "mesh" });
      } else if (mesh === null || mesh.status === "failed" || mesh.status === "cancelled") {
        blockers.push({ message: "There is no mesh. Generate it under Mesh.", item: "mesh" });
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
        if (mesh.nodeCount !== null) {
          const counts = meshCounts({ ...mesh, elementCount: mesh.elementCount, nodeCount: mesh.nodeCount });
          const tooLarge = solverLimitProblem(solver, counts, specRunKind(setup.spec));
          // Over the standard lane by time or memory (SPEC 10.4, 10.5 row 12; M23.2b): the API's own
          // words from the estimate, which refuses the same run before it is queued. They come first,
          // as in the API: their size is the one this server takes, never more than the solver's.
          if (estimate.kind === "loaded" && estimate.lanes?.lane === null && estimate.lanes.refusal !== null) {
            blockers.push({ message: estimate.lanes.refusal, item: "mesh", ...coarserOffer(setup.spec, mesh) });
          }
          // The API refuses the same run whatever the lane: more degrees of freedom than the solver
          // takes for this analysis (M24.34, ADR-398).
          else if (tooLarge !== null) blockers.push({ message: tooLarge, item: "mesh", ...coarserOffer(setup.spec, mesh) });
        }
        // SPEC 10.5 row 11 (M20.9a): the API refuses the same run. A warned mesh the run waits for
        // is not an Error: Run asks for it in its dialog (runWaits, M25.6).
        const gate = meshGateProblem(mesh.quality, mesh.elementCount, true, bodyLabels);
        // Elements that fail the gate say where they are and what to try (SPEC 4.5, M20.9d).
        const failed = qualityFailure(mesh.quality);
        if (gate !== null) blockers.push({ message: gate, item: "mesh", ...(failed === null ? {} : { evidence: failed.evidence }) });
      }
    }
    return blockers;
  }

  /**
   * The mesh gate's words while a run on the mesh waits for its acknowledgement (M20.35, M20.36),
   * whether or not it is acknowledged; null when the run does not wait for it.
   */
  function meshWaitWords(): string | null {
    if (setup.kind !== "open" || mesh === null || mesh.status !== "ready" || !meshIsCurrent(setup.spec, mesh)) return null;
    // An unknown element count is held as meshWarningsHeld holds it, and its words say so.
    if (!warningsNeeded || mesh.quality?.gate?.verdict !== "warn") return null;
    return meshGateProblem(mesh.quality, mesh.elementCount, false, bodyLabels);
  }

  /**
   * What a run waits for beside its Errors (SPEC 1.4; M20.35, M21.8): the mesh gate's
   * acknowledgement and the Warnings' tick, each while it is not given. The API holds the same run.
   * Since M25.6 (ADR-348 item 6) they stop no Run button: Run opens the dialog that asks for them.
   * Messages lists the mesh's line as before; the Warnings' line is the Solver item's note.
   */
  function runWaits(): RunBlocker[] {
    const waits: RunBlocker[] = [];
    const gate = meshWaitWords();
    if (gate !== null && !warningsAcknowledged) waits.push({ message: gate, item: "mesh" });
    const warned = warningsOf(preRunChecks());
    if (warned.length > 0 && !checksAcknowledged()) waits.push({ message: untickedWords(warned.length), item: null });
    return waits;
  }

  /** True while Run must ask, in its dialog, for the Warnings before the run (ADR-348 item 6). */
  function runAsks(): boolean {
    return runWaits().length > 0;
  }

  /**
   * Run, from the Solver panel, the ribbon or the tree (ADR-348 item 6): with Warnings to accept it
   * opens the dialog that lists them, else it starts the run at once.
   */
  function requestRun(stopMultiplier: number) {
    if (readOnly) return setPrompt("run");
    if (runAsks()) setRunAsk({ stopMultiplier });
    else void startRun(stopMultiplier);
  }

  /** What the dialog at Run is asked for: the Warnings' ids and words and the mesh gate's words. */
  function acceptKey(): string {
    return JSON.stringify([acknowledgementKey(preRunChecks()), meshWaitWords()]);
  }

  /**
   * "Accept and run": the same acknowledgements the box under Solver gave before M25.6, kept for the
   * Warnings as they are now (a new Warning or changed words ask again), and the run started with them.
   */
  function acceptAndRun(stopMultiplier: number) {
    setRunAsk(null);
    // Only a gate the dialog listed is acknowledged.
    if (meshWaitWords() !== null && mesh !== null) setAcknowledgedMesh(mesh.id);
    const checks = preRunChecks();
    if (warningsOf(checks).length > 0) setAcknowledgedChecks(acknowledgementKey(checks));
    void startRun(stopMultiplier, true);
  }

  /** The faces of the bodies a local size on bodies applies to, to show them in the viewer. */
  function bodyFaces(item: { tags: readonly number[] }): number[] {
    if (setup.kind !== "open") return [];
    return setup.topology.bodies.filter((b) => item.tags.includes(b.tag)).flatMap((b) => b.faces);
  }

  /**
   * Opens a tree item; a support, a load and an item of a mesh also show what they hold as the
   * viewer's selection, a body the faces it has, and Bonds the faces of every tied bond.
   */
  function select(id: string, runHasResults?: boolean) {
    // Before the first run, the run's place is the simulation control (M15.3).
    openItem(id === "run" && runs.latest === null ? "control" : id, spec, runHasResults);
    if (spec === null) return;
    if (id === "bonds" && setup.kind === "open") {
      // Every tied bond's faces (M4.2), so the user sees where the bodies are joined.
      setSelection(new Set(specBonds(spec, setup.topology).flatMap((b) => (bondIsTied(b.status) ? b.faces : []))));
      return;
    }
    const body = bodyOf(id);
    if (body !== null && setup.kind === "open") {
      pointAtFaces(setup.topology.bodies.find((b) => b.tag === body)?.faces ?? []);
      return;
    }
    const saved = selectionOf(spec, id);
    if (saved !== undefined) {
      // Elements are shown over their mesh, from the panel (M20.9c).
      if (saved.entity !== "elements") showSaved(saved);
      return;
    }
    const scoped = scopedItemOf(spec, id);
    if (scoped !== null) showHeld(scoped);
  }

  /**
   * Shows what a support, a load or an item of a mesh holds as the viewer's selection, in place of
   * what was selected; a mesh size or method on bodies shows their faces, and a sweep its end faces.
   * A support or load also picks what it holds: a support on edges picks edges when it holds no
   * faces (ADR-105), a line load edges (M21.3, ADR-296), a force what it acts on. A load on whole
   * bodies and a region leave the selection as it is.
   */
  function showHeld(item: Taker) {
    if ("kind" in item && item.kind === "method") {
      const ends = [item.item.source, item.item.target].filter((f): f is number => f != null);
      return selectOnly({ faces: ends.length > 0 ? ends : bodyFaces(item.item) });
    }
    if ("kind" in item && item.kind === "local" && item.item.scope === "bodies") return selectOnly({ faces: bodyFaces(item.item) });
    const entities = pickedEntities(item);
    if (entities.length === 0) return;
    const held = heldBy(item);
    selectOnly({ faces: held.faces, edges: held.edges, vertices: verticesAt(held.points, setupVertices, systemUnit(unitSystem, "length")) });
    if ("kind" in item) return;
    const [only] = entities;
    if (entities.length > 1) {
      if (held.faces.length > 0) setFilter("faces");
      else if (held.edges.length > 0) setFilter("edges");
    } else if (only !== undefined && only !== "faces") setFilter(only);
  }

  /**
   * A gesture in the viewer changed the selection. A panel whose picks wait for a button of its own
   * keeps them (M22.31, ADR-415); the open support, load or mesh size takes them as they are made
   * while it holds nothing yet (M22.21, ADR-400). What is being measured is no pick: neither the
   * open item takes it nor the next one added, after the Measure panel is closed.
   */
  function pickByHand(entity: HandPicked, next: Set<number>, gesture: PickGesture = {}) {
    const show = { faces: setSelection, edges: setEdgeSelection, vertices: setVertexSelection, bodies: setBodySelection };
    show[entity](next);
    if (gesture.measuring === true || (!showGeometry && keepsPicks(spec, selected))) return;
    const byHand = picks.picked(entity, next, gesture.named);
    const item = scopedItemOf(spec, selected);
    if (spec === null || item === null || entity === "bodies" || showGeometry || readOnly || heldWhy !== null || !drawsSetup()) return;
    if (!pickedEntities(item).includes(entity) || !picks.goesInto(item)) return;
    const held = heldBy(item);
    const own = entity === "vertices" ? verticesAt(held.points, setupVertices, systemUnit(unitSystem, "length")) : held[entity];
    const tags = takenOf(item, next, byHand, own);
    if (tags.length === own.length && tags.every((tag) => own.includes(tag))) return;
    picks.follow(item);
    picks.used();
    edit(withPicks(spec, selected, entity, tags, entity === "vertices" ? pointsOf(new Set(tags)) : []));
  }

  /** Where the open item is no longer in the setup, opens its group (or the mesh) instead. */
  function leaveRemoved(before: SimulationSpec, next: SimulationSpec) {
    const group = groupOf(before, selected);
    if (group !== null && groupOf(next, selected) === null) openItem(group, next);
    // A deleted saved selection gives way to the list (M20.10d).
    if (selectionOf(before, selected) !== undefined && selectionOf(next, selected) === undefined) openItem("selections", next);
    // A deleted size or method gives way to its mesh, and a deleted mesh, with them, to the list (M22.18).
    const onMesh = namedMeshOf(before, selected) ?? controlMesh(before, selected);
    if (onMesh !== undefined && namedMeshOf(next, selected) === undefined && controlOf(next, selected) === undefined) {
      openItem(namedMeshOf(next, onMesh.id) === undefined ? "meshes" : onMesh.id, next);
    }
  }

  /** The setup was changed in another tab (M24.37): opens it as it is stored now, at the same item where it still has it. */
  async function reloadSetup() {
    picks.settled();
    const now = await simulation.reload();
    setPreparationsRead((n) => n + 1);
    setReportsRead((n) => n + 1);
    if (spec !== null && now !== null) leaveRemoved(spec, now);
    const item = scopedItemOf(now, selected);
    if (item !== null) showHeld(item);
  }

  /**
   * Saves an edit; when it removed the open item, its group (or the mesh) opens instead. One that
   * deleted something says so with an Undo, except where the user was told that it has none.
   */
  function change(next: SimulationSpec, undoes = true) {
    if (spec !== null) {
      leaveRemoved(spec, next);
      if (undoes && !readOnly && heldWhy === null) offerUndo(spec, next);
      const local = localSizeOf(next, selected);
      if (local?.scope === "bodies") setSelection(new Set(bodyFaces(local)));
      // What a saved selection was given is its own (M22.31).
      if (selectionOf(spec, selected)?.tags !== selectionOf(next, selected)?.tags) picks.used();
      // What Pick gave the open item is its own, and an item emptied starts with nothing selected (M22.21).
      const [before, after] = [scopedItemOf(spec, selected), scopedItemOf(next, selected)];
      if (before !== null && after !== null && !sameSetup(heldBy(before), heldBy(after))) {
        picks.used();
        if (holdsNothing(after)) showHeld(after);
      }
    }
    edit(next);
  }

  /** Says what the edit deleted, with an Undo that puts it back as it was and opens it (M24.37, ADR-407). */
  function offerUndo(before: SimulationSpec, after: SimulationSpec) {
    const deleted = deletedBy(before, after);
    if (deleted === null) return;
    undoable.current?.close();
    const close = toast.show(`Deleted ${deleted.name}.`, "done", {
      label: "Undo",
      icon: <Undo2 size={14} aria-hidden="true" />,
      onSelect: () => {
        edit(before);
        openItem(deleted.item, before);
        const item = scopedItemOf(before, deleted.item);
        if (item !== null) showHeld(item);
        setSettingsShown(true);
        void commitSetup();
      },
    });
    undoable.current = { after, close };
  }

  /**
   * Opens an item just added to a mesh and shows what it holds. What was picked for it is its own,
   * and it starts with nothing selected where it took nothing (M22.31, ADR-415).
   */
  function openAdded(added: { spec: SimulationSpec; id: string }) {
    edit(added.spec);
    openItem(added.id, added.spec);
    setSettingsShown(true);
    const item = scopedItemOf(added.spec, added.id);
    if (item !== null) showHeld(item);
    picks.used();
  }

  /**
   * Adds a local mesh size (M2.8): on faces or edges it takes the ones picked by hand that no other
   * tool has taken, as a support does, and on bodies the only body of a single-body geometry.
   */
  function addLocal(scope: LocalMeshScope) {
    if (readOnly) return setPrompt("edit");
    if (spec === null) return;
    const tags =
      scope === "faces" || scope === "edges" ? freePicks(scope) : spec.bodies.length === 1 ? spec.bodies.map((b) => b.tag) : [];
    openAdded(addLocalSize(spec, scope, tags, openMesh?.id));
  }

  /**
   * Adds an item of the Mesh tab's Size or Method group (M20.10f) to the mesh open, or the one runs
   * use, with what was picked by hand for no other tool where it takes that: a vertex size the
   * vertices, edge divisions the edges, a gap two faces. A method takes the bodies picked or shown
   * (of their faces too, or the only body), and a region its centre on what is picked or shown.
   */
  function addMeshControl(kind: MeshControlAdd) {
    if (readOnly) return setPrompt("edit");
    if (spec === null || setup.kind !== "open") return;
    const topology = setup.topology;
    const unit = systemUnit(unitSystem, "length");
    const inUnit = (metres: number) => ({ value: Number(fromSi(metres, unit, "length").toPrecision(6)), unit });
    const point = (at: readonly number[]) => ({ x: inUnit(at[0] ?? 0), y: inUnit(at[1] ?? 0), z: inUnit(at[2] ?? 0) });
    const start = startingPicks();
    const bodies = new Set([...start.bodies, ...topology.faces.filter((f) => start.faces.includes(f.tag)).flatMap((f) => f.bodies)]);
    if (bodies.size === 0 && spec.bodies.length === 1) bodies.add(spec.bodies[0]?.tag ?? 0);
    const centre = centreOf(start);
    openAdded(
      addControl(
        spec,
        kind,
        {
          edges: freePicks("edges"),
          faces: freePicks("faces"),
          bodies,
          points: pointsOf(new Set(freePicks("vertices"))),
          ...(centre === null ? {} : { centre: point(centre) }),
        },
        openMesh?.id,
      ),
    );
  }

  /** Where the vertices selected in the viewer are, in the project's length unit (vertex sizes, M20.10f). */
  function pickedPoints() {
    return pointsOf(vertexSelection);
  }

  /** Where these vertices are, in the project's length unit. */
  function pointsOf(tags: ReadonlySet<number>) {
    const unit = systemUnit(unitSystem, "length");
    return setupVertices.filter((v) => tags.has(v.tag)).map((v) => vertexPoint(v.position, unit));
  }

  /** The centre of these entities, in metres, or null with none (M20.10f). */
  function centreOf(of: Record<HandPicked, Iterable<number>>): [number, number, number] | null {
    if (setup.kind !== "open") return null;
    const topology = setup.topology;
    const [bodies, edges, vertices] = [new Set(of.bodies), new Set(of.edges), new Set(of.vertices)];
    const faces = new Set([...of.faces, ...topology.bodies.filter((b) => bodies.has(b.tag)).flatMap((b) => b.faces)]);
    const boxes = [
      ...topology.faces.filter((f) => faces.has(f.tag)).map((f) => f.bbox),
      ...(topology.edges ?? []).filter((e) => edges.has(e.tag)).map((e) => e.bbox),
    ];
    const points = setupVertices.filter((v) => vertices.has(v.tag)).map((v) => v.position);
    return centreOfSelection(boxes, points);
  }

  /** The centre of what the viewer has selected, in metres, or null with nothing selected (M20.10f). */
  function selectedCentre(): [number, number, number] | null {
    return centreOf({ faces: selection, edges: edgeSelection, bodies: bodySelection, vertices: vertexSelection });
  }

  /** What Saved selection (N) would save of the viewer's selection (M20.10d). */
  const toSave = selectionToSave(filter, { faces: selection, edges: edgeSelection, bodies: bodySelection, vertices: vertexSelection });

  /**
   * Saved selection (N, M20.10d): saves the viewer's selection under a new name and opens it; with
   * nothing selected that a saved selection can hold, opens Saved selections, which says how.
   */
  function saveSelection() {
    if (readOnly) return setPrompt("edit");
    if (spec === null) return;
    if (toSave === null) {
      openItem("selections");
      setSettingsShown(true);
      return;
    }
    const added = addSelection(spec, toSave.entity, toSave.tags);
    edit(added.spec);
    openItem(added.id, added.spec);
    setSettingsShown(true);
    // What was saved is the saved selection's: the next support or load does not take it too (M22.31).
    picks.used();
    const saved = selectionOf(added.spec, added.id);
    if (saved !== undefined) showSaved(saved);
  }

  /** From CAD names (M20.10d): the CAD file's NS_ names the setup has not yet, as saved selections. */
  function addCadSelections() {
    if (readOnly) return setPrompt("edit");
    if (spec === null || setup.kind !== "open") return;
    const { spec: next, added } = withCadSelections(spec, setup.topology);
    if (added.length > 0) edit(next);
    openItem("selections", next);
    setSettingsShown(true);
  }

  /** Shows what a saved selection holds as the viewer's selection, with the filter that picks it. */
  function showSaved(saved: SavedSelection) {
    // A mesh's elements (M20.9c) are shown by the mesh's quality view, over that mesh.
    if (saved.entity === "elements") {
      const named = spec === null ? undefined : namedMeshes(spec).find((m) => ownMeshes.get(m.id)?.id === saved.mesh);
      if (named === undefined) return;
      select(named.id);
      setQualityView((was) => ({ ...(was ?? QUALITY_VIEW), show: { label: saved.name, elements: saved.tags }, locate: null }));
      return;
    }
    const tags = new Set(saved.tags);
    if (saved.entity === "faces") setSelection(tags);
    else if (saved.entity === "edges") setEdgeSelection(tags);
    else setBodySelection(tags);
    picks.pointAt(saved.entity, tags);
    setFilter(saved.entity);
  }

  /** Adds a copy of a library or saved material (M2.9). */
  function addFrom(material: IsotropicMaterial) {
    if (readOnly) return setPrompt("edit");
    if (spec === null) return;
    const added = addMaterial(spec, material);
    edit(added.spec);
    openItem(added.id, added.spec);
  }

  /**
   * Adds an item to a group; a new support, pressure or force takes the faces picked in the
   * viewer, a line load the edges (M21.3), a pressure by formula the project's units. Only what
   * was picked by hand and no item has taken yet counts: never the faces that opening a body, an
   * item or a message selected (M22.21, ADR-400). The viewer then shows what the new item holds.
   */
  function add(group: Group, type?: SupportType | LoadType) {
    if (readOnly) return setPrompt("edit");
    if (spec === null) return;
    const faces = freePicks("faces");
    const edges = freePicks("edges");
    // What a click picks now: the open panel's own kind where it does not take the one chosen.
    const taken = takesOf(spec, selected);
    const picking = taken === null || taken.includes(filter) ? filter : taken[0];
    const units = { length: systemUnit(unitSystem, "length"), pressure: systemUnit(unitSystem, "pressure") };
    const added =
      group === "materials"
        ? addMaterial(spec)
        : group === "supports"
          ? addSupport(spec, (type ?? "fixed") as SupportType, faces, edges)
          : addLoad(spec, (type ?? "pressure") as LoadType, faces, edges, units, {
              picking: picking === "edges" || picking === "vertices" ? picking : "faces",
              points: pointsOf(new Set(freePicks("vertices"))),
            });
    edit(added.spec);
    openItem(added.id, added.spec);
    setSettingsShown(true);
    const item = scopedItemOf(added.spec, added.id);
    if (item === null) return;
    showHeld(item);
    if (pickedEntities(item).length > 0) picks.used();
  }

  async function start(accepted = false) {
    if (readOnly) return setPrompt("edit");
    if (newSimulationBlock !== null) return;
    if (newSimulationAsk !== null && !accepted) return setAskingStart(true);
    // On the geometry's current preparation when it is not the first (M20.22).
    const on =
      newPreparationId !== null && newPreparationId !== firstPreparationId && newOnTopology !== null
        ? { preparationId: newPreparationId, topology: newOnTopology }
        : undefined;
    if (newPreparationId !== null && newPreparationId !== firstPreparationId && on === undefined) return;
    const before = moves.current;
    const made = await simulation.start(undefined, on);
    if (made === null) return;
    const { created } = made;
    // Another geometry or simulation was opened meanwhile: it stays, and the new one is listed (M22.40).
    if (!made.open) {
      putSimulation(created);
      const its = geometries.find((g) => g.id === created.geometryId);
      if (its !== undefined) putGeometry({ ...its, unitLocked: true });
      return;
    }
    opened(created);
    // Whoever opened a workspace or a panel meanwhile stays there (M22.40).
    if (moves.current !== before) return;
    // The setup's first choice, the analysis type, in place of the panel that was open (M22.31).
    openItem("analysis", created.spec);
    setSettingsShown(true);
  }

  /**
   * Shows what a finding of the geometry check names (M20.10a): its faces, its bodies' faces and its
   * edges, and the place itself where it gives one (M22.38), marked while the panel `item` is open
   * and the workbench is on the same model.
   */
  function showTarget(target: Target, item = selected) {
    if (geometryTopology === null) return;
    pointAtFaces(targetFaces(target, geometryTopology));
    setEdgeSelection(new Set(target.edges));
    setShownPlace(target.point === undefined ? null : { item, on: geometryTopology, place: { at: target.point, faces: target.faces, edges: target.edges, text: "Intersects itself here" } });
  }

  /** Shows a finding from the question before a simulation: Check geometry opens beside it (M22.38). */
  function showAsked(target: Target) {
    setAskingStart(false);
    openItem("check");
    setSettingsShown(true);
    showTarget(target, "check");
  }

  /** Takes the list a write about preparations answered with, or says why it was not made. */
  function tookPreparations(answer: Awaited<ReturnType<typeof makeCurrent>>): boolean {
    if (answer.kind === "signedOut") signedOut(answer.problem);
    setPreparationProblem(answer.kind === "ok" ? undefined : answer.problem);
    preparationList.take(answer);
    return answer.kind === "ok";
  }

  /** Makes a preparation of the shown geometry its current one (SPEC 3.8 rule 8). */
  async function makePreparationCurrent(id: string) {
    if (geometry === null || readOnly) return;
    setPreparing(true);
    tookPreparations(await makeCurrent(geometry.id, id));
    setPreparing(false);
  }

  /** Names a preparation, or calls it by its number and last step again for null (ADR-210 reading 2). */
  async function renamePreparation(id: string, name: string | null) {
    if (geometry === null || readOnly) return;
    setPreparing(true);
    tookPreparations(await namePreparation(geometry.id, id, name));
    setPreparing(false);
  }

  /** Opens a mapping report in its dialog, with its simulation open (SPEC 3.8 rule 6). */
  function openReview(next: Review) {
    setReviewing(next);
    if (setup.kind === "open" && setup.id === next.simulationId) openItem("mapping");
    else pickSimulation(next.simulationId, "mapping");
  }

  /** After a report is accepted or kept: the next one a new preparation opened, else the simulation's Geometry node. */
  function nextReview() {
    const [next, ...rest] = reviewQueue;
    setReviewQueue(rest);
    if (next !== undefined) return openReview(next);
    setReviewing(null);
    openItem(setup.kind === "open" ? "bodies" : "geometry");
  }

  /**
   * A new preparation was made (SPEC 3.8 rule 6): the tree lists it, and the mapping report of each
   * simulation it touches opens, the open simulation's first, one after another.
   */
  async function preparationMade(id: string, step?: AppliedStep) {
    setApplied(step ?? null);
    setPreparationsRead((n) => n + 1);
    setReportsRead((n) => n + 1);
    if (geometry === null) return;
    const touched = simulationList.filter((s) => s.geometryId === geometry.id);
    const found = await Promise.all(
      touched.map(async (s): Promise<Review[]> => {
        const read = await listMappingReports(s.id);
        if (read.kind === "signedOut") signedOut(read.problem);
        return read.kind !== "ok"
          ? []
          : read.value.reports.filter((r) => r.status === "open" && r.toPreparationId === id).map((r) => ({ simulationId: s.id, reportId: r.id }));
      }),
    );
    const queue = found.flat().sort((a, b) => Number(b.simulationId === openSimulationId) - Number(a.simulationId === openSimulationId));
    const [first, ...rest] = queue;
    if (first === undefined) {
      // With no simulation open the viewer shows the model as imported: the preparation just made
      // opens in the step's place, so that the viewer shows what the step did (M22.31).
      if (setup.kind !== "open") openItem(preparationItem(id));
      return;
    }
    setReviewQueue(rest);
    openReview(first);
  }

  /** The history of the shown geometry's preparations (SPEC 3.8 rule 8, 13.3 Preparations). */
  function preparationsPanel(): ReactNode {
    if (geometry === null || geometry.status !== "ready") {
      return (
        <section className="setup-panel" aria-label="Preparations">
          <h2 className="pane-title">Preparations</h2>
          <p className="field-hint">Upload a STEP file and confirm its length unit first: its first preparation is the model as imported.</p>
        </section>
      );
    }
    if (readOnly) {
      // An example is set up on its model as imported, and its reader lists no preparation.
      return (
        <section className="setup-panel" aria-label="Preparations">
          <h2 className="pane-title">Preparations</h2>
          <p className="field-hint">This example is set up on its model as imported. Copy it to your projects to prepare it further.</p>
        </section>
      );
    }
    return (
      <PreparationsPanel
        geometryName={geometry.name}
        rows={historyRows(preparations, simulationList.filter((s) => s.geometryId === geometry.id))}
        busy={preparing}
        problem={preparationProblem}
        readOnly={readOnly}
        onOpen={(id) => openItem(preparationItem(id))}
        onMakeCurrent={(id) => void makePreparationCurrent(id)}
      />
    );
  }

  /** One preparation, opened from its row under the geometry: its name, its steps, going back to it. */
  function preparationPanel(id: string): ReactNode {
    if (geometry === null) return null;
    const row = historyRows(preparations, simulationList.filter((s) => s.geometryId === geometry.id)).find((r) => r.id === id);
    if (row === undefined) return null;
    const toIt = stillOpen.find((r) => r.toPreparationId === id);
    const open = setup.kind === "open" ? simulationList.find((s) => s.id === setup.id) : undefined;
    return (
      <PreparationPanel
        key={id}
        row={row}
        busy={preparing}
        problem={preparationProblem}
        readOnly={readOnly}
        review={
          toIt === undefined || open === undefined
            ? null
            : { simulation: open.name, onOpen: () => openReview({ simulationId: open.id, reportId: toIt.id }) }
        }
        onRename={(name) => void renamePreparation(id, name)}
        onMakeCurrent={() => void makePreparationCurrent(id)}
        onHistory={() => openItem("preparations")}
      />
    );
  }

  /** The mapping report of the open simulation (SPEC 3.4 rule 3, 3.8 rule 6), as a dialog beside the viewer. */
  function mappingPanel(): ReactNode {
    const open = setup.kind === "open" ? simulationList.find((s) => s.id === setup.id) : undefined;
    if (geometry === null || setup.kind !== "open" || open === undefined || reviewSummary === null) {
      return (
        <section className="setup-panel" aria-label="Mapping report">
          <h2 className="pane-title">Mapping report</h2>
          <p className="field-hint">
            {setup.kind === "open" && review !== null
              ? "Reading the report…"
              : "No mapping report is open: a simulation's report opens when a new preparation of its geometry is made."}
          </p>
        </section>
      );
    }
    const nameOf = (id: string, otherwise: string) => {
      const found = preparations.find((p) => p.id === id);
      return found === undefined ? otherwise : preparationName(found);
    };
    // What the preparation's scale steps multiply the model by (ADR-306), 1 for one not listed.
    const scaleOf = (id: string) => {
      const found = preparations.find((p) => p.id === id);
      return found === undefined ? 1 : scaledBy(found);
    };
    // The step that made the report's preparation, while its report is the first read after it.
    const step = applied !== null && applied.preparationId === reviewSummary.toPreparationId ? applied : null;
    const before = step?.before ?? null;
    const geometryId = geometry.id;
    return (
      <MappingReportPanel
        key={reviewSummary.id}
        applied={
          step === null
            ? null
            : {
                result: step.result,
                imported: step.imported,
                labels: step.labels,
                before: before === null ? null : preparationName(preparations.find((p) => p.id === before.id) ?? before),
                onGoBack: async () => {
                  const answer = before === null ? null : await makeCurrent(geometryId, before.id);
                  if (answer === null) return { kind: "error", problem: "There is no preparation to go back to." } as const;
                  tookPreparations(answer);
                  return answer;
                },
                onWentBack: () => {
                  setApplied(null);
                  setReportsRead((n) => n + 1);
                  setPreparationsRead((n) => n + 1);
                  // The step is undone: the other simulations' reports to its preparation stay open,
                  // with their marks, and are not read one after another.
                  setReviewQueue([]);
                  setReviewing(null);
                  openItem("bodies");
                },
              }
        }
        simulationId={open.id}
        simulationName={open.name}
        spec={setup.spec}
        labels={bodyLabels}
        geometryId={geometry.id}
        summary={reviewSummary}
        fromName={nameOf(reviewSummary.fromPreparationId, "the preparation it is set up on")}
        toName={nameOf(reviewSummary.toPreparationId, "the new preparation")}
        scale={scaleOf(reviewSummary.toPreparationId) / scaleOf(reviewSummary.fromPreparationId)}
        onHighlight={(target: Highlight) => {
          setSelection(new Set(target.faces));
          setEdgeSelection(new Set(target.edges));
        }}
        onAccepted={(answer) => {
          setApplied(null);
          putSimulation(answer.simulation);
          void simulation.moved(answer.simulation);
          setReportsRead((n) => n + 1);
          setPreparationsRead((n) => n + 1);
          nextReview();
        }}
        onKept={() => {
          setApplied(null);
          setReportsRead((n) => n + 1);
          setPreparationsRead((n) => n + 1);
          nextReview();
        }}
        // The report stays open (the mark with it); the next simulation's, if any, opens.
        onLater={() => {
          setApplied(null);
          nextReview();
        }}
        onSignedOut={signedOut}
      />
    );
  }

  /**
   * A Prepare step's panel (M20.10c): Split by plane, Imprint, Share topology (M20.10g), Suppress
   * body, Leave loose faces out (M20.22), Fix interferences (M22.13, from the check's interferences
   * row and the crossing bodies' Warning), Defeature, Merge faces or Collapse edges (M20.10i, the
   * last three filled in by a small feature's action), Scale (M20.14, from the units line), added to the open simulation's preparation, the one the
   * viewer draws, or with no simulation open to the current preparation (M20.24). An example is
   * read only.
   */
  function stepPanel(item: StepItem, geometryId: string, shownTopology: Topology): ReactNode {
    if (readOnly) {
      return (
        <section className="setup-panel" aria-label={NODE_NAMES[item]}>
          <h2 className="pane-title">{NODE_NAMES[item]}</h2>
          <p className="field-hint">Copy this example to your projects to prepare its geometry.</p>
        </section>
      );
    }
    // With no simulation open a step builds on the current preparation, the one a new simulation is
    // set up on, so the steps already made there are kept (M20.22 for Leave loose faces out, M20.10g
    // for Share topology, M20.24 for the others). While the viewer shows another model (the first
    // preparation), the step names its bodies from that preparation's own topology, chosen by name.
    const onCurrent = setup.kind !== "open";
    const base = onCurrent ? (newPreparation ?? stepBase) : stepBase;
    const elsewhere = onCurrent && newElsewhere;
    // While the current preparation's own topology is read, the panel waits for it.
    const topology = elsewhere ? (newOnTopology ?? shownTopology) : shownTopology;
    const ready = !elsewhere || newOnTopology !== null;
    // The bodies selected in the viewer, and the bodies of the faces selected: only where the
    // viewer shows the model the step is added to.
    const picked = elsewhere
      ? []
      : [...new Set([...bodySelection, ...topology.faces.filter((f) => selection.has(f.tag)).flatMap((f) => f.bodies)])].sort((a, b) => a - b);
    const pickedFaces = elsewhere ? [] : topology.faces.filter((f) => selection.has(f.tag)).map((f) => f.tag);
    const shown = shownPreparation === null ? "the model as imported" : preparationName(shownPreparation);
    const props: StepPanelProps = {
      geometryId,
      topology,
      base: ready ? base : null,
      labels: elsewhere ? labelBodies(topology) : checkLabels,
      picked,
      pickedFaces,
      elsewhere: elsewhere ? shown : null,
      onShow: showTarget,
      onSignedOut: signedOut,
      onMade: (id, step) => void preparationMade(id, step),
      onCurrentChange: () => setPreparationsRead((n) => n + 1),
    };
    // Each panel starts afresh on another preparation, whose tags it names.
    const key = `${geometryId}:${base?.id ?? "none"}:${ready ? "read" : "reading"}`;
    if (item === "split") return <SplitPanel key={key} {...props} onPlane={setSplitPlane} />;
    if (item === "imprint") return <ImprintPanel key={key} {...props} />;
    if (item === "share") {
      // The open simulation's meshes, on the same preparation, say which bodies are set to be swept.
      const swept = setup.kind === "open" ? sweptBodies(setup.spec) : new Map<number, string>();
      return <SharePanel key={key} {...props} swept={swept} />;
    }
    if (item === "loose") return <LeaveLooseFacesPanel key={key} {...props} />;
    if (item === "interferences") return <FixInterferencesPanel key={key} {...props} />;
    // A small feature's action opens its step with the width, length or faces filled in (SPEC 4.5).
    const preset = stepPreset?.item === item ? stepPreset : null;
    const presetKey = `${key}:${preset === null ? "" : JSON.stringify(preset)}`;
    // A face's tag is of the model the viewer shows: while the step is added to another, the faces are picked again.
    if (item === "defeature") return <DefeaturePanel key={presetKey} {...props} preset={preset?.item === "defeature" && !elsewhere ? preset.faces : null} />;
    if (item === "merge") return <MergeFacesPanel key={presetKey} {...props} preset={preset?.item === "merge" ? preset.maxWidth : null} />;
    if (item === "collapse") return <CollapseEdgesPanel key={presetKey} {...props} preset={preset?.item === "collapse" ? preset.maxLength : null} />;
    // Scale (M20.14), opened from the Geometry panel's units line: the unit the file was read in.
    if (item === "scale") return <ScalePanel key={key} {...props} readIn={geometry?.confirmedUnit ?? null} />;
    return <SuppressPanel key={key} {...props} asked={preset?.item === "suppress" && preset.preparation === (base?.id ?? null) ? preset : null} />;
  }

  /** A body the open simulation's preparation suppressed (M20.10c): what it was, and bringing it back. */
  function suppressedPanel(item: string): ReactNode {
    const body = suppressed.find((b) => b.item === item);
    if (body === undefined || stepBase === null || geometry === null || geometryTopology === null) return null;
    return (
      <SuppressedBodyPanel
        key={item}
        body={body}
        label={suppressedLabels.get(item) ?? `Body ${body.tag}`}
        preparation={stepBase}
        geometryId={geometry.id}
        topology={geometryTopology}
        onShow={showTarget}
        onSignedOut={signedOut}
        onMade={(id, step) => void preparationMade(id, step)}
        onCurrentChange={() => setPreparationsRead((n) => n + 1)}
      />
    );
  }

  /** The panels of the geometry shown: Check geometry, Small features and the healing (M20.10a). */
  function geometryPanel(item: string): ReactNode {
    if (item === "preparations") return preparationsPanel();
    if (item === "mapping") return mappingPanel();
    if (item === "healing") {
      return (
        <HealingOptionsPanel
          topology={geometryTopology}
          next={uploadHealing}
          onNextChange={setUploadHealing}
          onUpload={() => (readOnly ? setPrompt("edit") : openItem("geometry"))}
          onReimport={
            geometryTopology === null || readOnly
              ? null
              : () => {
                  setReimportPreset({});
                  openItem("reimport");
                }
          }
        />
      );
    }
    if (geometryTopology === null || geometry === null) {
      return (
        <section className="setup-panel" aria-label="Geometry not ready">
          <h2 className="pane-title">{NODE_NAMES[item] ?? "Geometry"}</h2>
          <p className="field-hint">Upload a STEP file and confirm its length unit first: the checks are made on the imported model.</p>
        </section>
      );
    }
    if (item === "check") {
      return (
        <GeometryCheckPanel
          topology={geometryTopology}
          labels={checkLabels}
          onShow={showTarget}
          current={checkCurrent}
          onAction={(action) => {
            if (action.kind === "unavailable") return;
            if (readOnly) return setPrompt("edit");
            if (action.kind === "reupload") return openItem("geometry");
            if (action.kind === "leaveLoose") return openItem("loose");
            if (action.kind === "fixInterferences") return openItem("interferences");
            if (action.kind === "suppressCopies") {
              openItem("suppress");
              return selectOnly({ bodies: action.bodies });
            }
            setReimportPreset(action.options);
            openItem("reimport");
          }}
        />
      );
    }
    if (item === "small") {
      return (
        <SmallFeaturesPanel
          topology={geometryTopology}
          onShow={showTarget}
          onAction={(preset) => {
            if (readOnly) return setPrompt("edit");
            setStepPreset(preset);
            openItem(preset.item);
          }}
        />
      );
    }
    if (isStepItem(item)) return stepPanel(item, geometry.id, geometryTopology);
    if (readOnly) {
      return (
        <section className="setup-panel" aria-label="Re-import with options">
          <h2 className="pane-title">Re-import with options</h2>
          <p className="field-hint">Copy this example to your projects to import it again with other healing options.</p>
        </section>
      );
    }
    return (
      <ReimportPanel
        key={geometry.id}
        geometryId={geometry.id}
        topology={geometryTopology}
        preset={reimportPreset}
        onShow={showTarget}
        onSignedOut={signedOut}
        onMade={(id, step) => void preparationMade(id, step)}
        onCurrentChange={() => setPreparationsRead((n) => n + 1)}
      />
    );
  }

  /**
   * Where a new simulation on a geometry of the project is set up, its current preparation
   * (M20.22, ADR-243), and why it cannot be, or null (SPEC 3.2).
   */
  async function newOn(id: string): Promise<NewOn> {
    if (id === geometry?.id && newOnTopology !== null) {
      const later = newPreparationId !== null && newPreparationId !== firstPreparationId ? newPreparationId : undefined;
      const on: NewOn = { block: newSimulationBlock, ask: newSimulationAsk, shown: newOnTopology === geometryTopology };
      return later === undefined ? on : { ...on, preparationId: later };
    }
    if (readOnly) return { block: null };
    const list = await listPreparations(id);
    const later = list.kind === "ok" ? list.value.preparations.find((p) => p.current && p.number !== 1) : undefined;
    const read = later === undefined ? await fetchTopology(id) : await fetchPreparationTopology(id, later.id);
    // A check that was not read may hold what stops a setup or asks first, so nothing is created on it.
    if (list.kind !== "ok" || read.kind !== "ok") return { block: UNREAD_CHECK };
    const on: NewOn = { block: simulationBlock(read.value), ask: simulationAsk(read.value) };
    return later === undefined ? on : { ...on, preparationId: later.id };
  }

  function settings() {
    if (GEOMETRY_PANELS.includes(selected)) return geometryPanel(selected);
    const preparationShown = preparationOf(selected);
    if (preparationShown !== null) return preparationPanel(preparationShown);
    if (suppressedOf(selected) !== null) return suppressedPanel(selected);
    if (selected === "simulations") {
      return (
        <SimulationsPanel
          key={simulationList.length}
          simulations={simulationList}
          geometries={geometries}
          shownGeometryId={shownGeometryId ?? null}
          newOn={newOn}
          onShowFinding={showAsked}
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
    const status = itemMarks.get(selected);
    if (selected === "meshes") {
      return (
        <MeshesPanel
          meshes={namedMeshes(spec).map((m) => ({
            id: m.id,
            name: m.name,
            chosen: m.id === chosenId,
            status: itemMarks.get(m.id),
            mesh: ownMeshes.get(m.id) ?? null,
            wait: meshWait?.meshId === m.id ? meshWait.wait : null,
          }))}
          onOpen={select}
          onAdd={() => {
            const added = addNamedMesh(spec);
            edit(added.spec);
            openItem(added.id, added.spec);
          }}
        />
      );
    }
    const named = namedMeshOf(spec, selected);
    if (named !== undefined) {
      const shown = ownMeshes.get(named.id) ?? null;
      const many = namedMeshes(spec).length > 1;
      return (
        <MeshPanel
          key={named.id}
          spec={meshView(spec, named)}
          status={status}
          mesh={shown}
          storable={simulation.save.kind !== "invalid"}
          requesting={meshes.requesting === named.id}
          requestProblem={meshes.requestProblem?.meshId === named.id ? meshes.requestProblem : undefined}
          reused={shown !== null && meshes.reusedId === shown.id}
          wait={meshWait?.meshId === named.id ? meshWait.wait : null}
          cancelling={meshes.cancelling}
          onCancel={readOnly ? undefined : () => void meshes.cancel(named.id)}
          named={{
            name: named.name,
            chosen: named.id === chosenId,
            deletable: many,
            onRename: (name) => edit(renameNamedMesh(spec, named.id, name)),
            onChoose: () => edit(chooseMesh(spec, named.id)),
            onDelete: () => treeDelete.remove({ kind: "mesh", named, mesh: meshes.meshes.get(named.id) ?? null, settings: true }),
          }}
          onChange={(next) => edit(updateNamedMesh(spec, named.id, next.mesh))}
          onGenerate={() => (readOnly ? setPrompt("generate") : void generate(named.id))}
          onAddLocal={addLocal}
          modelSize={setup.kind === "open" ? setup.topology.size : null}
          onShowSweepable={() => select("sweepable")}
          estimate={settingsEstimate(meshView(spec, named).mesh)}
          madeRoom={meshIsCurrent(meshView(spec, named), shown) ? madeRoom(meshView(spec, named).mesh, shown) : null}
          onQualityReport={() => {
            setDockTab("quality");
            setDockOpen(true);
          }}
          bodyLabels={bodyLabels}
          toleranceWarning={setup.kind === "open" ? toleranceWarning(named, setup.topology, lengthText) : null}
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
          pickedPoints={pickedPoints()}
          onChange={change}
        />
      );
    }
    // The Mesh tab's Size and Method groups' other items, and Sweepable bodies (M20.10f).
    const control = controlOf(spec, selected);
    if (control !== undefined && control.kind !== "local") {
      const common = { key: selected, spec, status, onChange: change };
      switch (control.kind) {
        case "divisions":
          return (
            <DivisionsPanel
              {...common}
              item={control.item}
              edgeSelection={edgeSelection}
              edgesAvailable={setup.kind === "open" && setup.topology.edges !== undefined}
            />
          );
        case "region":
          return <RegionPanel {...common} item={control.item} selectionCentre={selectedCentre()} onShape={setRegionDrawn} />;
        case "gap":
          return <GapPanel {...common} item={control.item} selection={selection} />;
        case "method":
          return (
            <BodyMethodPanel
              {...common}
              item={control.item}
              selection={selection}
              topology={setup.kind === "open" ? setup.topology : { bodies: [] }}
              bodyLabels={bodyLabels}
            />
          );
      }
    }
    if (selected === "sweepable") {
      return (
        <SweepableBodiesPanel
          topology={setup.kind === "open" ? setup.topology : { bodies: [] }}
          bodyLabels={bodyLabels}
          meshBodies={mesh?.status === "ready" ? (mesh.quality?.bodies ?? null) : null}
          onShowFaces={pointAtFaces}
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
          meshWarnings={
            meshWarned
              ? {
                  rows: gateRows(mesh.quality, "warn"),
                  warned: mesh.quality?.gate?.warnedElements ?? 0,
                  elements: mesh.elementCount,
                  held: warningsHeld,
                  bodies: warnedBodies(mesh.quality),
                  labels: bodyLabels,
                  acknowledged: warningsAcknowledged,
                }
              : null
          }
          warnings={runLines()}
          warningsAcknowledged={checksAcknowledged()}
          onMessages={() => {
            setDockTab("messages");
            setDockOpen(true);
          }}
          onOpen={select}
          lastRun={runs.latest?.usage == null ? null : `${runs.latest.usage.seconds.toLocaleString("en-US")} s`}
          estimate={estimate}
          beforeGenerate={settingsEstimate(namedMeshOf(spec, chosenMeshId(spec)))}
          meshElements={mesh?.status === "ready" && meshIsCurrent(spec, mesh) ? mesh.elementCount : null}
          solver={solver}
          meshOrder={mesh?.order ?? spec.mesh.order ?? 2}
          onSolverChange={(next) => change({ ...spec, solver: next })}
          requesting={runs.requesting}
          requestProblem={runs.requestProblem}
          onRun={requestRun}
          showLoad={user !== null}
        />
      );
    }
    if (selected === "runs") {
      return (
        <RunsPanel
          runs={runs.runs}
          units={resultUnits}
          preparation={(id) => {
            const found = preparations.find((p) => p.id === id);
            return found === undefined ? undefined : preparationName(found);
          }}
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
          frozen={setup.kind === "open" ? { topology: setup.topology, preparationId: setup.preparationId ?? null } : { topology: undefined, preparationId: null }}
          log={runs.log}
          wait={run.status === "solving" ? runs.wait : null}
          units={resultUnits}
          unitChoice={displayUnits.choice}
          onUnitChange={displayUnits.change}
          onUnitReset={displayUnits.reset}
          requesting={runs.requesting}
          requestProblem={runs.requestProblem}
          onCancel={() => (readOnly ? setPrompt("run") : void runs.cancel(run.id))}
          onRerun={(id) => (readOnly ? setPrompt("run") : void runs.rerun(id))}
          onRunChanged={runs.replace}
          choice={shownChoice}
          onChoiceChange={(next) => {
            // Choosing what the model shows asks for the results: they are drawn in Results.
            setResultChoice(next);
            if (run.status === "succeeded") setWorkspace("results");
          }}
          onSignedOut={signedOut}
          publish={offered?.publish === true && !readOnly}
          bodyLabels={bodyLabels}
          onReport={() => select("report")}
          comparison={
            copiedCase !== null && geometry !== null && runPreparationId !== undefined ? (
              <CaseComparison
                key={`compare-${run.id}`}
                caseId={copiedCase}
                run={run}
                geometryId={geometry.id}
                preparationId={runPreparationId}
                onSignedOut={signedOut}
                onRun={() => select("control")}
                onOpenCase={onOpenCase === undefined ? undefined : () => onOpenCase(copiedCase)}
              />
            ) : undefined
          }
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
          currentSpec={spec}
          frozen={{ topology: setup.topology, preparationId: setup.preparationId ?? null }}
          geometryId={geometry?.id ?? null}
          lines={reportLines}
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
          lastRun={bondRun}
          redetect={readOnly ? null : redetect}
          onChange={change}
          onShow={(faces) => setSelection(new Set(faces))}
        />
      );
    }
    if (selected === "analysis") {
      return <AnalysisPanel spec={spec} status={status} onChange={change} />;
    }
    if (selected === "outputs") {
      return <OutputRequestsPanel spec={spec} status={status} onChange={change} />;
    }
    if (selected === "loadCases") {
      return <LoadCasesPanel spec={spec} statuses={statuses} onChange={change} onOpen={select} />;
    }
    if (selected === "coordinates") {
      return (
        <CoordinateSystemsPanel
          status={status}
          onAdd={() => {
            const added = addCoordinateSystem(spec, systemUnit(unitSystem, "length"));
            edit(added.spec);
            openItem(added.id, added.spec);
          }}
        />
      );
    }
    const coordinateSystem = (spec.coordinateSystems ?? []).find((c) => c.id === selected);
    if (coordinateSystem) {
      return <CoordinateSystemPanel key={selected} spec={spec} system={coordinateSystem} status={status} onChange={change} />;
    }
    if (selected === "selections" && setup.kind === "open") {
      return (
        <SavedSelectionsPanel
          spec={spec}
          topology={setup.topology}
          status={status}
          toSave={toSave}
          onSave={saveSelection}
          onFromCad={addCadSelections}
          onOpen={select}
        />
      );
    }
    const saved = selectionOf(spec, selected);
    if (saved !== undefined && setup.kind === "open") {
      return (
        <SavedSelectionPanel
          key={selected}
          spec={spec}
          selection={saved}
          topology={setup.topology}
          status={status}
          picked={saved.entity === "faces" ? selection : saved.entity === "edges" ? edgeSelection : bodySelection}
          onChange={change}
          onShow={() => showSaved(saved)}
          onOpen={select}
          meshName={
            saved.entity === "elements" ? (namedMeshes(spec).find((m) => ownMeshes.get(m.id)?.id === saved.mesh)?.name ?? null) : null
          }
        />
      );
    }
    if (selected === "bodies") {
      // The Geometry node is outdated while a newer preparation's report is open (SPEC 3.4 rule 6):
      // the user acts on it from here.
      const outdatedReview = newestOpen !== undefined && setup.kind === "open" ? { simulationId: setup.id, reportId: newestOpen.id } : null;
      return (
        <>
          {outdatedWhy !== null && outdatedReview !== null && !readOnly && (
            <div className="preparation-review preparation-review-top" role="status">
              <p className="field-hint">{outdatedWhy}</p>
              <button type="button" onClick={() => openReview(outdatedReview)}>
                Open the mapping report
              </button>
            </div>
          )}
          <BodiesPanel
            spec={spec}
            labels={bodyLabels}
            topology={setup.kind === "open" ? setup.topology.bodies : []}
            status={status}
            onChange={change}
            onOpen={select}
          />
        </>
      );
    }
    const bodyTag = bodyOf(selected);
    const body = setup.kind === "open" ? setup.topology.bodies.find((b) => b.tag === bodyTag) : undefined;
    if (body !== undefined && spec.bodies.some((b) => b.tag === body.tag)) {
      return (
        <BodyPanel
          key={selected}
          spec={spec}
          body={body}
          label={bodyLabels.get(body.tag) ?? `Body ${body.tag}`}
          boxes={faceBoxes}
          status={status}
          onChange={change}
          onOpen={select}
          onIsolate={
            setup.kind === "open" && setup.topology.bodies.length > 1 ? () => viewerTools.current?.isolate([body.tag]) : null
          }
          onSuppress={spec.bodies.length > 1 ? () => suppressBody(body.tag) : null}
        />
      );
    }
    if (GROUPS.includes(selected)) {
      const group = selected as Group;
      return (
        <>
        <GroupPanel
          group={group}
          status={status}
          analysis={spec.analysis}
          byFormula={temperaturesByFormula(spec)}
          empty={(group === "materials" ? spec.materials : group === "supports" ? spec.supports : spec.loads).length === 0}
          onAdd={(type) => add(group, type)}
        >
          {group === "materials" && (
            <MaterialChooser list={materials.list} onAdd={addFrom} onDelete={materials.remove} />
          )}
        </GroupPanel>
        {group !== "materials" && (
          <Worksheet
            title={group === "supports" ? "Supports worksheet" : spec.analysis === "steady_thermal" ? "Thermal conditions worksheet" : "Loads worksheet"}
            rows={worksheetRows(spec, group)}
            onOpen={select}
          />
        )}
        </>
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
          save={simulation.save}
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
          pickEdges={filter === "edges"}
          onPickEdgesChange={(edges) => setFilter(edges ? "edges" : "faces")}
          onChange={change}
          save={simulation.save}
        />
      );
    }
    const load = spec.loads.find((l) => l.id === selected);
    if (load) {
      return (
        <LoadPanel
          key={selected}
          spec={spec}
          load={load}
          status={status}
          selection={selection}
          edgeSelection={edgeSelection}
          edgesAvailable={setup.kind === "open" && setup.topology.edges !== undefined}
          pickedPoints={pickedPoints()}
          onPickChange={setFilter}
          topology={setup.kind === "open" ? setup.topology : undefined}
          display={checkDisplay}
          pickedFaces={freePicks("faces")}
          onTaken={picks.used}
          onChange={change}
          save={simulation.save}
        />
      );
    }
    return null;
  }

  /**
   * Generates a mesh, or starts a run, on the stored setup: the panel's unsaved changes are stored
   * first (M19.12b), and nothing starts when they cannot be.
   */
  async function generate(meshId: string) {
    if (await commitSetup()) void meshes.generate(meshId);
    // Why it was not stored is in the settings pane, which may be hidden.
    else setSettingsShown(true);
  }
  /**
   * Stores the setup, then asks for a run. The run is watched in Solve; Results is offered when it
   * has finished. A run the API refuses opens the Solver panel instead, where its words and the
   * time to try again show under Run (M22.4): there is no run of it to open.
   */
  async function startRun(stopMultiplier: number, accepted = false) {
    // The ids of the Warnings ticked for, which the API holds the run for (M21.8); `accepted` is
    // the dialog at Run's tick, given in the same press (M25.6), before the state holds it.
    const acknowledged = accepted || checksAcknowledged() ? warningsOf(preRunChecks()).map((c) => c.id) : [];
    const meshAcknowledged = accepted ? meshWaitWords() !== null : warningsAcknowledged;
    // Why it was not stored is in the settings pane, which may be hidden.
    if (!(await commitSetup())) return setSettingsShown(true);
    const made = await runs.start(undefined, stopMultiplier, meshAcknowledged, acknowledged);
    openItem(made ? "run" : "control", spec, false);
  }

  /** Why the mesh cannot be generated from the ribbon now, or null when it can. */
  function generateBlocker(): string | null {
    if (spec === null) return "Start the setup first.";
    if (!hasGlobalSize(openMesh ?? spec.mesh)) return "Enter the global size under Mesh first.";
    if (simulation.save.kind === "invalid") return NOT_STORABLE;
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

  // A run opened from the notifications (M22.6b), once the project's simulations are listed: its
  // simulation and its own panel, on its results where it has them, as the job strip opens one.
  const toldOpened = useRef<unknown>(null);
  useEffect(() => {
    if (openOn?.told === undefined || toldOpened.current === openOn) return;
    if (!simulationList.some((s) => s.id === openOn.simulationId)) return;
    toldOpened.current = openOn;
    pickSimulation(openOn.simulationId, "run", openOn.told === "succeeded");
    setWantedRun(openOn.runId);
    setSettingsShown(true);
  });

  // The run of the simulation that is solving, if one is; only one is followed at a time.
  const solvingRun = runs.runs.find((r) => r.status === "solving") ?? null;
  const solving = solvingRun !== null;

  /**
   * Copy to my projects (SPEC 13.4 visitor mode item 3, M19.7c): a visitor is asked to sign in; a
   * signed-in user gets a private project with the example's stored run, which opens on its
   * results without a job. A copy that is not made says why in the prompt, with Try again.
   */
  async function copy() {
    if (visitor === undefined || copying) return;
    if (!visitor.signedIn) return setPrompt("copy");
    setCopying(true);
    setCopyProblem(undefined);
    const result = await copyExample(visitor.exampleId);
    setCopying(false);
    if (result.kind === "ok") return visitor.onCopied(result.value);
    if (result.kind === "signedOut") return signedOut(result.problem);
    setCopyProblem(result.problem);
    setPrompt("copy");
  }

  /**
   * The Tools tab's Duplicate (SPEC 13.3, M22.7): stores the panel's unsaved changes as Generate
   * and Run do, copies the project as the start page's Duplicate does (geometries and setups, not
   * meshes, runs or reports) and opens the copy. Nothing is copied when the changes cannot be stored.
   */
  async function duplicateProject() {
    if (readOnly || heldWhy !== null || duplicating) return;
    setDuplicating(true);
    const stored = await commitSetup();
    const result = stored ? await projectAction(projectId, "duplicate") : null;
    setDuplicating(false);
    if (result === null) return;
    if (result.kind === "ok") return onOpenProject(result.value.id);
    if (result.kind === "signedOut") return signedOut(result.problem);
    toast.show(`The project was not duplicated: ${result.problem}`, "problem");
  }

  /** Why Duplicate cannot copy the open project now, or null when it can (M22.7). */
  function duplicateBlocker(): string | null {
    if (readOnly) return EXAMPLE_NOT_DUPLICATED;
    if (project.state.kind !== "open") return "The project is still loading.";
    if (duplicating) return "Duplicating the project…";
    if (simulation.save.kind === "invalid") return NOT_STORABLE;
    return null;
  }

  /** Shows one of the simulation's runs in its panel (M15.3): in Results when it has results. */
  function showRun(id: string) {
    runs.show(id);
    select("run", runs.runs.find((r) => r.id === id)?.status === "succeeded");
  }

  /** Shows the run's results with another contour or shape, opening the run if it is not open. */
  function showResult(next: Partial<ResultChoice>) {
    setResultChoice((was) => ({ ...was, ...next }));
    if (selected !== "run") select("run");
  }

  // What the ribbon's commands of the run shown read and call, while it has results.
  const resultCommands = useResultCommands({
    run: shownRun?.status === "succeeded" ? shownRun : null,
    choice: shownChoice,
    onChange: showResult,
    panels: resultPanels,
    onPanelsChange: setResultPanels,
    capture,
    tools: viewerTools,
    units: resultUnits,
  });

  // The workbench's keys (SPEC 13.10; M19.12a, ADR-203), each read from the entry that carries
  // it: Ctrl+1 to Ctrl+4 move between the workspaces by hand (13.2 rule 2); Ctrl+F1 folds the
  // ribbon to its tabs and F11 gives the viewer the whole screen (13.1); F2 renames the item open
  // and F3 finds a row of the tree; a ribbon command's key starts it as its button does, when the
  // mode shows it and it can be used now. The viewer's own keys are the viewer's. No key fires
  // while a field is being typed in or a dialog is open.
  const keyContext = useRef<{ context: WorkbenchContext; mode: InterfaceMode } | null>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (inField(event.target)) return;
      const shell = shellKeyOf(event);
      switch (shell?.id) {
        case "shell.search":
          event.preventDefault();
          setSearchOpen(true);
          return;
        case "shell.full":
          event.preventDefault();
          setViewerFull((was) => !was);
          return;
        case "shell.escape":
          setViewerFull(false);
          return;
        case "shell.ribbon":
          event.preventDefault();
          setRibbonCollapsed((was) => !was);
          return;
        case "tree.rename":
          event.preventDefault();
          setSettingsShown(true);
          setRenameAsked((was) => was + 1);
          return;
        case "tree.find":
          event.preventDefault();
          setTreeShown(true);
          setFindAsked((was) => was + 1);
          return;
      }
      const next = workspaceOfKey(keyName(event));
      if (next !== null) {
        event.preventDefault();
        setWorkspace(next);
        return;
      }
      const now = keyContext.current;
      if (now === null) return;
      const entry = commandOfKey(event, now.mode);
      if (entry === null || entry.needs !== "workbench" || entry.kind !== "action") return;
      event.preventDefault();
      const state = stateOf(entry, now.context);
      if (state.hidden || state.disabled) return;
      entry.run(now.context);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setWorkspace]);

  // F2: the settings panel's name field of the item open takes the keys, its text selected.
  useEffect(() => {
    if (renameAsked === 0) return;
    const frame = window.requestAnimationFrame(() => {
      const fields = [...document.querySelectorAll<HTMLInputElement>(".pane-settings input[data-rename]")];
      const field = fields.find((input) => input.closest("[hidden]") === null && !input.disabled);
      field?.focus();
      field?.select();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [renameAsked]);

  // Finishing a step offers the next workspace and moves nowhere by itself (SPEC 13.2 rule 4): a
  // mesh that becomes ready while Prepare is shown offers Model, and a run that finishes with
  // results while another workspace is shown offers Results. What was already finished when the
  // simulation opened offers nothing.
  const shownWorkspace = useRef(workspace);
  shownWorkspace.current = workspace;
  const meshesSeen = useRef<Map<string, string> | null>(null);
  const meshesLoaded = meshes.state.kind === "loaded";
  const madeMeshes = ownMeshes;
  const meshCount = spec === null ? 0 : namedMeshes(spec).length;
  const meshNames = useRef<(id: string) => string>(() => "The mesh");
  meshNames.current = (id) => {
    const name = spec === null ? undefined : namedMeshOf(spec, id)?.name;
    return meshCount > 1 && name !== undefined ? `The mesh "${name}"` : "The mesh";
  };
  useEffect(() => {
    if (!meshesLoaded) {
      meshesSeen.current = null;
      return;
    }
    const was = meshesSeen.current;
    const now = new Map([...madeMeshes].map(([id, made]) => [id, `${made.id}:${made.status}`]));
    meshesSeen.current = now;
    // A mesh being made is what there is to say: the word that an earlier one is ready goes (M24.36).
    if ([...madeMeshes.values()].some((made) => made.status === "meshing")) setOffer((o) => (o?.workspace === "model" ? null : o));
    if (was === null || shownWorkspace.current !== "prepare") return;
    for (const [id, made] of madeMeshes) {
      if (made.status === "ready" && was.get(id) !== now.get(id)) {
        setOffer({ workspace: "model", text: `${meshNames.current(id)} is ready.` });
      }
    }
  }, [meshesLoaded, madeMeshes]);
  const runsSeen = useRef<Map<string, string> | null>(null);
  const runsLoaded = runs.state.kind === "loaded";
  const listedRuns = runs.runs;
  useEffect(() => {
    if (!runsLoaded) {
      runsSeen.current = null;
      return;
    }
    const was = runsSeen.current;
    runsSeen.current = new Map(listedRuns.map((r) => [r.id, r.status]));
    if (was === null || shownWorkspace.current === "results") return;
    for (const finished of listedRuns) {
      if (finished.status === "succeeded" && was.get(finished.id) !== "succeeded") {
        setOffer({ workspace: "results", text: `${runName(finished)} has finished.`, runId: finished.id });
      }
    }
  }, [runsLoaded, listedRuns]);
  // An offer is made in the workspace shown and is over once another is, however it was reached,
  // and with its simulation.
  useEffect(() => {
    void workspace;
    setOffer(null);
  }, [workspace]);
  const setupId = setup.kind === "open" ? setup.id : null;
  useEffect(() => {
    void setupId;
    setOffer(null);
  }, [setupId]);

  /** Takes the offer: its workspace, and for a finished run that run's results. */
  function takeOffer(taken: Offer) {
    setOffer(null);
    if (taken.runId !== undefined) {
      runs.show(taken.runId);
      select("run", true);
    } else {
      setWorkspace(taken.workspace);
    }
  }

  // The viewer on the whole screen asks the browser for full screen too, and gives it back when
  // it leaves; leaving the browser's full screen (Escape) leaves the viewer's as well.
  const heldFullScreen = useRef(false);
  useEffect(() => {
    if (viewerFull) {
      const root = document.documentElement;
      if (typeof root.requestFullscreen === "function" && document.fullscreenElement == null) {
        root.requestFullscreen().then(
          () => {
            heldFullScreen.current = true;
          },
          () => {
            // A browser that refuses still shows the viewer alone in its window.
          },
        );
      }
    } else if (heldFullScreen.current) {
      heldFullScreen.current = false;
      if (document.fullscreenElement != null) void document.exitFullscreen().catch(() => undefined);
    }
  }, [viewerFull]);
  useEffect(() => {
    const changed = () => {
      if (document.fullscreenElement == null && heldFullScreen.current) {
        heldFullScreen.current = false;
        setViewerFull(false);
      }
    };
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);

  // The project's jobs, for the status bar's job strip and the Messages pane alike.
  const projectJobs = useProjectJobs(
    projectId,
    `${geometry?.id}:${geometry?.status}|${[...meshes.meshes.values()].map((m) => `${m.id}:${m.status}`).join(",")}|${runs.runs.map((r) => `${r.id}:${r.status}`).join(",")}`,
    signedOut,
  );

  /** Opens what a job works on: its run or report in its simulation, else its geometry or mesh. */
  function openJob(job: ProjectJob) {
    if (job.simulationId !== null && simulationList.some((s) => s.id === job.simulationId)) {
      // A run that has finished with results opens in Results; one still solving, in Solve.
      pickSimulation(job.simulationId, job.type === "report" ? "report" : "run", job.status === "succeeded");
      // The job's own run opens once the simulation's runs are loaded (M15.3).
      if (job.runId !== null) setWantedRun(job.runId);
    } else if (job.geometryId !== null) {
      pickGeometry(job.geometryId);
      if (job.type === "mesh") openItem("mesh");
    }
    setSettingsShown(true);
  }

  /** A tree node's name, as a message's "Go to object" says it. */
  function objectName(item: string): string {
    if (spec !== null) {
      const named = [...spec.materials, ...spec.supports, ...spec.loads, ...(spec.coordinateSystems ?? [])].find((x) => x.id === item);
      if (named !== undefined) return named.name;
      const mesh = namedMeshOf(spec, item === "mesh" ? (chosenId ?? "") : item);
      if (mesh !== undefined) return mesh.name;
      const control = controlOf(spec, item);
      if (control !== undefined) return control.item.name;
      if (item === "sweepable") return "Sweepable bodies";
    }
    const tag = bodyOf(item);
    if (tag !== null) return bodyLabels.get(tag) ?? `Body ${tag}`;
    return treeName(item, spec) ?? NODE_NAMES[item] ?? item;
  }

  // A shown bond (its two faces the selection) draws the face that follows pink (SPEC 7.1 UX item 2).
  const shownBond =
    selected === "bonds" && setup.kind === "open" && spec !== null && selection.size === 2
      ? bondRows(spec, setup.topology).find((r) => r.faces.every((f) => selection.has(f)))
      : undefined;
  const pink = shownBond === undefined ? null : pinkFace(shownBond, bondRun);
  const shownBondColours = useMemo(() => (pink === null ? NO_FACE_COLOURS : new Map([[pink, BOND_PINK]])), [pink]);

  /** The last run's Warnings about the bonds (SPEC 7.1, M20.13b): unmatched nodes, a face that followed twice. */
  function bondWarnings(): { id: string; text: string; item: string }[] {
    if (setup.kind !== "open" || spec === null || bondRun === null) return [];
    const bodyOf = new Map(setup.topology.faces.map((f) => [f.tag, f.bodies?.[0]]));
    const label = (body: number | undefined) => (body === undefined ? "?" : (bodyLabels.get(body) ?? `Body ${body}`));
    const faceName = (tag: number) => `face ${tag} of ${label(bodyOf.get(tag))}`;
    const rows = bondRows(spec, setup.topology);
    const names = new Map(rows.map((r) => [r.key, `${label(r.bodies?.[0])} to ${label(r.bodies?.[1])}`]));
    const rowOf = new Map(rows.map((r) => [r.key, r]));
    const out: { id: string; text: string; item: string }[] = [];
    for (const [key, nodes] of bondRun.nodes) {
      const warning = unmatchedWarning(nodes, faceName);
      if (warning !== null && names.has(key)) out.push({ id: `${bondRun.run.id}:${key}`, text: `Bond ${names.get(key)}: ${warning}`, item: "bonds" });
      // The coarser face followed because the setup still chooses it (M20.27, ADR-255).
      const row = rowOf.get(key);
      const coarser = row === undefined || row.status === "removed" ? null : coarserWarning(nodes, row, faceName);
      if (coarser !== null) out.push({ id: `${bondRun.run.id}:side:${key}`, text: `Bond ${names.get(key)}: ${coarser}`, item: "bonds" });
    }
    for (const [face, keys] of followingTwice(bondRun.nodes)) {
      out.push({
        id: `${bondRun.run.id}:twice:${face}`,
        text: `Face ${face} of ${label(bodyOf.get(face))} followed the other face in ${keys.length} bonds (${keys.map((k) => names.get(k) ?? k).join(", ")}): where those faces meet, its nodes were tied by the first bond alone.`,
        item: "bonds",
      });
    }
    return out;
  }

  /** A length in the unit system's length unit, to four figures, as the checks' words say one. */
  function lengthText(metres: number): string {
    const unit = systemUnit(unitSystem, "length");
    return `${Number(fromSi(metres, unit, "length").toPrecision(4))} ${unit}`;
  }

  /**
   * The Warnings and notes before the next run (SPEC 1.4, 10.5; M21.8, ADR-310), in the order the
   * Solver panel lists them: the supports' (modal Warnings, a support on a tied node), the sanity
   * ranges and unit pitfall guards of the materials and loads, and the mesh's: bodies meshed without
   * proximity capture (M20.29), line loads on hexahedra with reduced integration (M21.3), bodies
   * that cross (M20.9d) and bodies that intersect themselves (M22.39), only for the mesh a run would
   * be made on now, ready and current.
   */
  function preRunChecks(): RunCheck[] {
    if (setup.kind !== "open") return [];
    const current = mesh !== null && mesh.status === "ready" && meshIsCurrent(setup.spec, mesh);
    return runChecks({
      spec: setup.spec,
      topology: setup.topology,
      held,
      mesh: current ? { id: mesh.id, quality: mesh.quality } : null,
      length: lengthText,
    });
  }

  /** True once the user ticked the box for the Warnings before the run as they are now. */
  function checksAcknowledged(): boolean {
    return acknowledgedChecks !== null && acknowledgedChecks === acknowledgementKey(preRunChecks());
  }

  /** The checks' lines above the Run button, each with the name of the tree item it concerns. */
  function runLines(): RunWarning[] {
    return preRunChecks().map((c) => ({ id: c.id, text: c.message, item: c.item, severity: c.severity, object: objectName(c.item) }));
  }

  /**
   * Notes about the mesh runs use, with what they name (SPEC 4.5, M20.9d): the bodies that were
   * not swept and kept tetrahedra (its second row), an info message with the reason, and the
   * bodies that cross each other deeper than an interference fit (its fourth row, ADR-304), a
   * warning that each was meshed whole. Only for the mesh a run would be made on now.
   */
  function meshNotes(): MeshNote[] {
    if (setup.kind !== "open" || mesh === null || mesh.status !== "ready" || !meshIsCurrent(setup.spec, mesh)) return [];
    const label = (tag: number) => bodyLabels.get(tag) ?? `Body ${tag}`;
    const notes: MeshNote[] = [];
    const crossing = crossingWarning(setup.topology, label, lengthText);
    if (crossing !== null) notes.push({ id: `${mesh.id}:crossing`, severity: "warning", text: crossing.text, item: "mesh", evidence: crossing.evidence });
    const fell = sweepFallback(mesh.quality);
    if (fell !== null) {
      const text = fallbackWords(fell.bodies, setup.spec.mesh.bodyMethods, label);
      notes.push({ id: `${mesh.id}:fallback`, text, item: "mesh", evidence: fell.evidence });
    }
    return notes;
  }

  /**
   * What the geometry check says of the model without stopping a simulation: that it intersects
   * itself (M22.38, ADR-423), and which faces of the file it leaves out (M20.38, ADR-268).
   */
  function geometryNotes(): { id: string; text: string; item: string; severity?: "warning" }[] {
    if (geometryTopology === null || geometryId === undefined) return [];
    const of = `${geometryId}:${shownPreparationId ?? "first"}`;
    const note = leftOutNote(checkRows(geometryTopology, checkCurrent?.leavesLoose ? checkCurrent.name : null));
    return [
      ...(simulationAsk(geometryTopology) === null ? [] : [{ id: `${of}:intersects`, text: ASKED_NOTE, item: "check", severity: "warning" as const }]),
      ...(note === null ? [] : [{ id: `${of}:loose`, text: note, item: "check" }]),
    ];
  }

  /**
   * The checks before a run as Messages lists them, without the two it states elsewhere: the crossing
   * bodies', which the mesh's note carries with what it names (M20.9d), and a body that intersects
   * itself (M22.39), where the geometry check's note states it whether or not there is a mesh.
   */
  function checkMessages(notes: readonly { id: string }[]): RunWarning[] {
    const noted = notes.some((note) => note.id.endsWith(":intersects"));
    return runLines().filter((line) => !line.id.endsWith(":crossing") && !(noted && line.id.endsWith(":intersects")));
  }

  // The tree's marks with what else stops a run: Messages, the tree and the open panel agree (M22.34).
  const itemMarks = setup.kind === "open" ? withStops(statuses, runBlockers(), setup.spec) : statuses;
  // The Messages pane (SPEC 13.1): what the pre-run checks, the project's jobs and the geometry
  // check report.
  const notesOfGeometry = geometryNotes();
  const messages = messagesOf({
    blockers: setup.kind === "open" ? [...runBlockers(), ...runWaits()] : [],
    statuses: itemMarks,
    jobs: projectJobs.jobs ?? [],
    objectOf: objectName,
    checks: checkMessages(notesOfGeometry),
    runWarnings: bondWarnings(),
    geometryNotes: notesOfGeometry,
    meshNotes: meshNotes(),
  });
  const pop = usePoppedMessages(messages, projectJobs.jobs !== null);

  /**
   * What Check model found (SPEC 10.5, 13.3; M21.9, ADR-312), read from the same checks as the
   * list and the Run button, while the simulation it was asked for is open; null otherwise.
   */
  function checkedWords(): string | null {
    if (setup.kind !== "open" || checkAsked !== setup.id) return null;
    const warned = warningsOf(preRunChecks()).length;
    const ticked = checksAcknowledged();
    // The line asking for the tick is said here as the Warnings to read.
    // The mesh gate's line is a stop until it is accepted, as it was a stop until ticked before M25.6.
    const stops = [...runBlockers(), ...runWaits()].filter((b) => !(warned > 0 && !ticked && b.item === null && b.message === untickedWords(warned)));
    return checkModelWords({
      stops: stops.filter((b) => b.item !== null).length,
      unlisted: stops.filter((b) => b.item === null).map((b) => b.message),
      warnings: warned,
      acknowledged: ticked,
    });
  }

  /** "Go to object": opens the tree node a message names, or what its job worked on. */
  function goTo(message: Message) {
    pop.dismiss();
    if (message.target.kind === "job") {
      openJob(message.target.job);
      return;
    }
    select(message.target.item);
    setSettingsShown(true);
  }

  /**
   * The named mesh of the open simulation that a message about a stopped mesh is about (SPEC 4.5,
   * M20.9d, ADR-304): for a failed mesh job, the named mesh whose latest mesh, on the preparation
   * the setup is on, the job made, so that the tags it names are the setup's; for a mesh that
   * fails the quality gate, the mesh runs use. Null otherwise: its actions then wait for that
   * simulation to be opened.
   */
  function stoppedMeshOf(message: Message): string | null {
    if (setup.kind !== "open") return null;
    if (message.target.kind === "item") return message.target.item === "mesh" ? chosenId : null;
    const made = message.target.job.meshId;
    if (made === undefined) return null;
    for (const [named, view] of ownMeshes) if (view.id === made) return named;
    return null;
  }

  /** What a stopped mesh's message names, in words, and its actions (SPEC 4.5). */
  function failureOf(message: Message): MessageFailure | null {
    const evidence = message.evidence;
    if (evidence === undefined) return null;
    const named = stoppedMeshOf(message);
    const topology = named !== null && setup.kind === "open" ? setup.topology : null;
    const label = (tag: number) => (topology === null ? `Body ${tag}` : (bodyLabels.get(tag) ?? `Body ${tag}`));
    return { where: whereWords(evidence, label), actions: failureActions(evidence, { topology, readOnly }) };
  }

  /** Shows a stopped mesh's bodies, faces and edges as the viewer's selection. */
  function showStopped(evidence: NonNullable<Message["evidence"]>) {
    if (setup.kind !== "open") return;
    const bodies = new Set(evidence.bodies);
    const faces = evidence.faces.length > 0 ? evidence.faces : setup.topology.bodies.filter((b) => bodies.has(b.tag)).flatMap((b) => b.faces);
    pointAtFaces(faces);
    setEdgeSelection(new Set(evidence.edges));
  }

  // The mesh whose failed elements "Isolate failed elements" waits to show until its files are read.
  const [isolateAsked, setIsolateAsked] = useState<string | null>(null);

  /** Takes a stopped mesh's action (SPEC 4.5): each opens what its button says. */
  function failureAction(message: Message, action: MessageAction["id"]) {
    const evidence = message.evidence;
    if (evidence === undefined) return;
    pop.dismiss();
    if (action === "report") {
      const job = message.target.kind === "job" ? message.target.job : null;
      const text = job === null ? message.text : reportText(job, evidence);
      void navigator.clipboard.writeText(text).then(
        () => toast.show("Copied what happened. Paste it to your server's administrator."),
        () => toast.show("The browser did not let the report be copied.", "problem"),
      );
      return;
    }
    const named = stoppedMeshOf(message);
    if (named === null || spec === null || setup.kind !== "open") return goTo(message);
    if (action === "retry") {
      if (readOnly) return setPrompt("generate");
      void generate(named);
      return;
    }
    if (action === "show" && evidence.situation === "quality") {
      // SPEC 4.5's "isolate failed elements": the Quality view coloured by the gate, then its failed elements alone.
      setDockTab("quality");
      setDockOpen(true);
      showQuality({ colour: "gate", show: null, locate: null });
      if (mesh !== null) setIsolateAsked(mesh.id);
      return;
    }
    if (action === "show") {
      // What stopped a mesh job is saved as a selection; a note about a mesh that was made is shown only.
      const made = readOnly || message.target.kind !== "job" ? null : withStoppedSelection(spec, evidence);
      if (made !== null) {
        if (made.added) edit(made.spec);
        openItem(made.id, made.spec);
        setSettingsShown(true);
      }
      // The saved selection is shown with the filter that picks it (bodies, when it holds bodies, so
      // that the viewer draws them selected), with the edges named beside its faces.
      const saved = made === null ? undefined : savedSelections(made.spec).find((s) => s.id === made.id);
      if (saved === undefined) showStopped(evidence);
      else {
        showSaved(saved);
        if (saved.entity === "faces" && evidence.edges.length > 0) setEdgeSelection(new Set(evidence.edges));
      }
      return;
    }
    if (readOnly) return setPrompt("edit");
    if (action === "mesh_size" || action === "curvature" || action === "order" || action === "algorithm") {
      select(named);
      setSettingsShown(true);
      return;
    }
    if (action === "merge_faces" || action === "collapse_edges" || action === "defeature") {
      const preset = stepPresetOf(action, evidence, setup.topology);
      if ("unavailable" in preset) return;
      setStepPreset(preset.preset);
      openItem(preset.preset.item);
      showStopped(evidence);
      setSettingsShown(true);
      return;
    }
    if (action === "split" || action === "suppress" || action === "fix_interferences") {
      // Of a body that is in the model twice in the same place only the copies are picked to be
      // suppressed (M22.14, ADR-341), so that one of it is left; a pair that crosses otherwise is
      // picked whole, and the user chooses.
      const pairs = evidence.situation === "crossing" ? crossingPairs(setup.topology) : [];
      const copies = action === "suppress" && pairs.length > 0 && pairs.every((p) => p.copy) ? copiedBodies(setup.topology) : null;
      openItem(action === "fix_interferences" ? "interferences" : action);
      selectOnly({ bodies: copies ?? evidence.bodies });
      setSettingsShown(true);
      return;
    }
    let added: { spec: SimulationSpec; id: string } | null = null;
    if (action === "local_size") {
      const scope: LocalMeshScope = evidence.faces.length > 0 ? "faces" : evidence.bodies.length > 0 ? "bodies" : "edges";
      const tags = scope === "faces" ? evidence.faces : scope === "bodies" ? evidence.bodies : evidence.edges;
      added = addLocalSize(spec, scope, tags, named);
    } else if (action === "region" && evidence.point !== undefined) {
      const unit = systemUnit(unitSystem, "length");
      const inUnit = (metres: number) => ({ value: Number(fromSi(metres, unit, "length").toPrecision(6)), unit });
      const [x, y, z] = evidence.point;
      added = addControl(spec, "sphere", { centre: { x: inUnit(x ?? 0), y: inUnit(y ?? 0), z: inUnit(z ?? 0) } }, named);
    } else if (action === "tetrahedra" || action === "source") {
      added = addControl(spec, action === "source" ? "source" : "method", { bodies: evidence.bodies }, named);
    }
    if (added === null) return;
    edit(added.spec);
    openItem(added.id, added.spec);
    setSettingsShown(true);
    showStopped(evidence);
  }

  // A failed mesh job that arrives while its simulation is open saves what stopped it as a
  // selection at once (SPEC 4.5's auto-created saved selection); one read later is saved by Show.
  // It is stored at once where the setup had no change of the user's waiting (M19.12b's draft):
  // it is the job's, not the user's to save or discard, and Esc would drop it with the draft. With
  // a change of theirs waiting, it waits with it and is stored when they store theirs.
  const stoppedSaved = useRef(new Set<string>());
  const poppedStops = pop.popped.filter((m) => m.target.kind === "job" && m.evidence !== undefined);
  // Nor is one waiting while the last change is being stored: two rows deleted in quick succession.
  const nothingUnsaved = simulation.save.kind === "saved" || simulation.save.kind === "saving";
  const latestStop = useRef({ poppedStops, stoppedMeshOf, spec, readOnly: locked, edit, nothingUnsaved, commitSetup });
  latestStop.current = { poppedStops, stoppedMeshOf, spec, readOnly: locked, edit, nothingUnsaved, commitSetup };
  const poppedKey = poppedStops.map((m) => m.id).join("|");
  useEffect(() => {
    void poppedKey;
    const now = latestStop.current;
    let next = now.spec;
    for (const message of now.poppedStops) {
      if (stoppedSaved.current.has(message.id)) continue;
      stoppedSaved.current.add(message.id);
      if (now.readOnly || next === null || message.evidence === undefined || now.stoppedMeshOf(message) === null) continue;
      const made = withStoppedSelection(next, message.evidence);
      if (made?.added) next = made.spec;
    }
    if (next !== null && next !== now.spec) {
      now.edit(next);
      if (now.nothingUnsaved) void now.commitSetup();
    }
  }, [poppedKey]);

  // Suppress body on a body, from its row's right click or its panel (M22.36): the step opens with
  // the body ticked, beside those ticked already while the step is open.
  function suppressBody(body: number) {
    if (readOnly) return setPrompt("edit");
    setStepPreset({ item: "suppress", body, preparation: stepBase?.id ?? null });
    openItem("suppress");
    selectOnly({ bodies: selected === "suppress" ? [...bodySelection, body] : [body] });
    setSettingsShown(true);
  }

  // Deleting from the tree (M22.18, ADR-397). What it takes out of the setup is stored at once
  // where no change of the user's was waiting, since no panel's Save may be in sight to store it.
  const treeDelete = useTreeDelete({
    spec,
    runs: runs.runs,
    meshes: meshes.meshes,
    requesting: meshes.requesting,
    held: heldWhy,
    onReadOnly: readOnly ? () => setPrompt("edit") : null,
    onSuppress: suppressBody,
    onSetup: (without, undoes) => {
      if (spec === null) return;
      change(without(spec), undoes);
      if (nothingUnsaved) void commitSetup();
    },
    onMesh: meshes.remove,
    onRun: async (id) => {
      const refused = await runs.remove(id);
      if (refused !== null) return refused;
      if (user !== null) forgetRun(user.id, id);
      setOffer((was) => (was?.runId === id ? null : was));
      // The panel of a deleted run gives way to the list of the others.
      if (selected === "run" && run?.id === id) openItem("runs");
      return null;
    },
  });

  // The preparation whose tags what the viewer draws carries (SPEC 3.8; M20.10b): the new one
  // while its mapping report is read, a preparation opened from the tree, a run's mesh's for its
  // results, a mesh's own, else the simulation's. Its first preparation is the geometry's own files.
  const runMeshId = readOnly ? null : (run?.meshId ?? null);
  useEffect(() => {
    if (runMeshId === null) return;
    let current = true;
    void meshPreparation(runMeshId).then((read) => {
      if (current && read.kind === "ok") setRunPreparation({ meshId: runMeshId, preparationId: read.value });
    });
    return () => {
      current = false;
    };
  }, [runMeshId]);
  // The verification case this simulation was copied from, by its copied run (SPEC 19.6; M21.6,
  // ADR-320): each run of it is compared with the case's reference values. An example's copy is
  // named the same way; the comparison shows nothing for an id that is not a case. Not in an
  // example opened read-only, whose stored run is the case's page's own.
  const copiedCase = readOnly ? null : (runs.runs.find((r) => r.copiedFrom != null)?.copiedFrom?.exampleId ?? null);
  // The preparation the shown run's mesh was made on, whose faces the comparison names; undefined
  // until it is read, since the simulation's may be another (a preparation applied after the run),
  // whose tags would name other faces of the run's surface.
  const runPreparationId = runPreparation !== null && runPreparation.meshId === runMeshId ? runPreparation.preparationId : undefined;
  const shownMesh = spec !== null && namedMeshOf(spec, selected) !== undefined ? (ownMeshes.get(selected) ?? null) : null;
  // The Mesh tab's Quality group (SPEC 4.4, 4.11, 13.3; M20.9c, ADR-245) reports on the mesh shown,
  // else on the one runs use; its views and the dock read the mesh's own files while they are open.
  const qualityMesh = shownMesh?.status === "ready" ? shownMesh : mesh?.status === "ready" ? mesh : null;
  const qualityNamed =
    spec === null || qualityMesh === null ? undefined : namedMeshes(spec).find((m) => ownMeshes.get(m.id)?.id === qualityMesh.id);
  const qualityMeshName = qualityNamed?.name ?? "The mesh";
  const qualityFiles = useMeshFiles(
    qualityMesh?.id ?? null,
    qualityView !== null || (dockOpen && dockTab === "quality"),
    signedOut,
    readOnly ? null : OWNER_MESH_FILES,
  );
  // Each named mesh's grade, the badge on its row of the tree (SPEC 4.4).
  const meshGrades = useMemo(() => {
    const out = new Map<string, MeshQuality>();
    for (const [named, made] of ownMeshes) if (made.status === "ready" && made.quality !== null) out.set(named, made.quality);
    return out;
  }, [ownMeshes]);
  // A view's elements and the element located belong to the mesh they were taken from.
  const [qualityOf, setQualityOf] = useState(qualityMesh?.id ?? null);
  if (qualityOf !== (qualityMesh?.id ?? null)) {
    setQualityOf(qualityMesh?.id ?? null);
    setQualityView((was) => (was === null ? null : { ...was, show: null, locate: null }));
  }
  /** Turns the quality view on over the mesh it reports on, changed as given. */
  function showQuality(changes: Partial<QualityView>) {
    if (qualityNamed !== undefined && shownMesh?.id !== qualityMesh?.id) select(qualityNamed.id);
    setQualityView((was) => ({ ...(was ?? QUALITY_VIEW), ...changes }));
  }
  /** Worst elements (SPEC 4.11): a metric's 25 worst shown, coloured by it, the worst located. */
  function showWorst(metric = firstWorstMetric(qualityMesh?.quality)) {
    const worst = worstElements(qualityMesh?.quality, metric);
    showQuality({
      colour: metric,
      show: worst.length === 0 ? null : { label: `Worst ${worst.length} by ${METRICS[metric].label.toLowerCase()}`, elements: worst.map((w) => w.element) },
      locate: worst[0] === undefined ? null : { element: worst[0].element, n: Date.now() },
    });
  }
  const qualityUnavailable =
    spec === null
      ? "Start a simulation, then generate its mesh"
      : qualityMesh === null
        ? "Generate the mesh first"
        : qualityMesh.quality?.metrics === undefined
          ? "This mesh was made before each metric was kept. Generate it again to see its quality."
          : null;
  // Export the mesh (SPEC 13.3; M20.10h, ADR-273): the mesh the Quality group reports on, read
  // from the owner's own files, so an example's mesh is exported from its copy.
  const meshExportUnavailable = readOnly
    ? "Copy the example to your projects to export its mesh"
    : spec === null
      ? "Start a simulation, then generate its mesh"
      : qualityMesh === null
        ? "Generate the mesh first"
        : null;
  const qualityActions: QualityActions = {
    onShow: (shown: ShownElements, colour?: QualityColour) => showQuality({ show: shown, locate: null, ...(colour === undefined ? {} : { colour }) }),
    onIsolateBodies: (bodies) => {
      showQuality({ show: null, locate: null, colour: "gate" });
      viewerTools.current?.isolate(bodies);
    },
    onSave: readOnly
      ? undefined
      : (shown) => {
          if (spec === null || qualityMesh === null) return "";
          const added = addElementSelection(spec, shown.label, shown.elements, qualityMesh.id);
          edit(added.spec);
          const name = savedSelections(added.spec).find((x) => x.id === added.id)?.name ?? shown.label;
          return `Saved ${shown.elements.length.toLocaleString("en-US")} elements as "${name}" under Saved selections.`;
        },
    onColour: () => showQuality({ colour: "gate", show: null, locate: null }),
    onWorst: showWorst,
  };
  // Isolate failed elements (SPEC 4.5, M20.9d), once the mesh's own files are read.
  useEffect(() => {
    if (isolateAsked === null || qualityFiles?.kind !== "ready" || qualityMesh?.id !== isolateAsked) return;
    setIsolateAsked(null);
    const failed = gateElements(qualityFiles.quality, "failed");
    if (failed.length === 0) return;
    setQualityView((was) => ({
      ...(was ?? QUALITY_VIEW),
      colour: "gate",
      show: { label: "Failed elements", elements: failed },
      locate: { element: failed[0] ?? 0, n: Date.now() },
    }));
  }, [isolateAsked, qualityFiles, qualityMesh]);
  const drawnPreparation = drawnOf(
    selected === "mapping" && reviewSummary !== null
      ? reviewSummary.toPreparationId
      : (preparationOf(selected) ??
          (workspace === "results" && run?.status === "succeeded"
            ? runPreparation?.meshId === runMeshId
              ? runPreparation?.preparationId
              : simulationPreparationId
            : shownMesh !== null
              ? (shownMesh.preparationId ?? simulationPreparationId)
              : simulationPreparationId)),
  );
  // Face tags belong to one preparation, so another preparation drawn starts with no selection.
  const drawnBefore = useRef(drawnPreparation);
  useEffect(() => {
    if (drawnBefore.current === drawnPreparation) return;
    drawnBefore.current = drawnPreparation;
    setSelection(new Set());
    setEdgeSelection(new Set());
    setBodySelection(new Set());
    setVertexSelection(new Set());
  }, [drawnPreparation]);

  if (project.state.kind === "unavailable") {
    return (
      <div className="signin-page">
        <main className="project-unavailable" aria-label={readOnly ? "Example not available" : "Project not available"}>
          <h1>{readOnly ? "This example cannot be opened" : "This project cannot be opened"}</h1>
          <p role="alert">{project.state.problem}</p>
          <button type="button" className="link-button" onClick={onHome}>
            {readOnly ? "Go to the start page" : "Go to your projects"}
          </button>
        </main>
        <StatusBar />
      </div>
    );
  }

  // The simulation control's mark: what stops a run now (M15.3).
  const blockersNow = setup.kind === "open" ? [...runBlockers(), ...runWaits()] : [];
  const controlStatus: ItemStatus =
    blockersNow.length === 0 ? { mark: "complete", notes: [] } : { mark: "incomplete", notes: blockersNow.map((b) => b.message) };
  const treeStatuses = new Map(itemMarks).set("control", controlStatus);
  // The preparations under the shown geometry once it has more than its first (SPEC 13.1), and the
  // rows with the "outdated" mark (SPEC 13.6): the simulation's Geometry node while a newer
  // preparation's report is open, and a mesh made on another preparation.
  const treePreparations = showsPreparations(preparations)
    ? [...preparations].sort((a, b) => a.number - b.number).map((p) => ({ item: preparationItem(p.id), label: preparationName(p), current: p.current }))
    : [];
  const outdatedRows = new Map<string, string>([
    ...(outdatedWhy === null ? [] : [["bodies", outdatedWhy] as const]),
    ...[...staleMeshes].map((id) => [id, MESH_OF_ANOTHER_PREPARATION] as const),
  ]);
  const itemPanel = settings();
  // An item that is gone (for example after the setup was reloaded) shows the geometry instead.
  const showGeometry = itemPanel === null;
  // The viewer's mode is the workspace's (SPEC 13.2 rule 1): Results draws the results of the run
  // shown, whatever item is open; the others draw the model, or the mesh of a mesh that is open.
  const showsResults = workspace === "results" && run?.status === "succeeded";
  const hasResults = run?.status === "succeeded";
  // What the ribbon marks as open: the geometry for an item that is gone, and the mesh runs use
  // under the one name the ribbon knows it by.
  const ribbonItem = showGeometry ? "geometry" : selected === chosenId ? "mesh" : selected;
  // The switcher's marks follow the tree's (rule 3): the worst of each workspace's nodes.
  const marks = workspaceMarks(
    treeStatuses,
    spec,
    geometry === null ? null : geometryStatusOf(geometry, newSimulationBlock),
  );
  const triad = spec === null ? null : shownTriad(spec, selected);
  // What the open panel takes from the viewer, which decides the selection filters that apply.
  const takes = showGeometry ? null : takesOf(spec, selected);

  // What the registry's commands read and call: the ribbon's, and the title bar's menus'.
  const commandContext: WorkbenchContext = {
    selected: ribbonItem,
    held: heldWhy,
    publishUnavailable: readOnly ? PUBLISH_OWN_RUNS : null,
    open: spec !== null,
    analysis: spec?.analysis ?? null,
    temperaturesByFormula: spec !== null && temperaturesByFormula(spec),
    multiBody: (spec?.bodies.length ?? 0) > 1,
    hasResults,
    geometryShown: geometry !== null,
    onOpen: (item) => {
      select(item);
      setSettingsShown(true);
    },
    onAddMaterial: () => add("materials"),
    onAddSupport: (type) => add("supports", type),
    onAddLoad: (type) => add("loads", type),
    onAddLocal: addLocal,
    onAddMeshControl: addMeshControl,
    onSaveSelection: saveSelection,
    onCadSelections: addCadSelections,
    quality: {
      unavailable: qualityUnavailable,
      coloured: qualityView !== null,
      report: () => {
        setDockTab("quality");
        setDockOpen(true);
      },
      worst: () => showWorst(),
      colour: () => (qualityView === null ? showQuality({ colour: "gate", show: null, locate: null }) : setQualityView(null)),
      section: () => {
        if (qualityView === null) showQuality({ colour: "gate", show: null, locate: null });
        viewerTools.current?.cut();
      },
    },
    generate: {
      run: () => {
        if (readOnly) return setPrompt("generate");
        const id = openMesh?.id ?? chosenId;
        if (id === null) return;
        select(id);
        void generate(id);
      },
      // In an example nothing stops Generate or Run from asking: both open the prompt.
      disabled: readOnly && spec !== null ? null : generateBlocker(),
    },
    solve: {
      run: () => requestRun(DEFAULT_STOP_MULTIPLIER),
      disabled:
        readOnly && spec !== null
          ? null
          : solving
            ? "The simulation is solving."
            : runs.requesting
              ? "Starting the run…"
              : (runBlockers()[0]?.message ?? null),
    },
    cancel: solvingRun !== null ? () => void runs.cancel(solvingRun.id) : null,
    onHome,
    onNewProject,
    onExamples,
    duplicate: { run: () => void duplicateProject(), unavailable: duplicateBlocker() },
    units: {
      value: unitSystem,
      systems: UNIT_SYSTEMS,
      onChange: (next) => void project.changeUnitSystem(next),
      disabled: project.saving,
    },
    tools: viewerTools,
    onKeyboardMap: () => setKeyboardMapOpen(true),
    onFeedback: () => setFeedbackOpen(true),
    onModelInfo: () => setModelInfoOpen(true),
    onCheckModel: () => {
      if (setup.kind !== "open") return;
      // The checks run as the setup changes; the command shows what they find (SPEC 10.5).
      setCheckAsked(setup.id);
      pop.dismiss();
      setDockTab("messages");
      setDockOpen(true);
    },
    meshExport: { unavailable: meshExportUnavailable, open: () => setMeshExportOpen(true) },
  };
  keyContext.current = { context: commandContext, mode };

  // The run's commands as the ribbon has them: while a run with results is shown.
  const shownResults = commandContext.hasResults ? resultCommands : null;

  /**
   * A command chosen in the search (SPEC 13.5): the workbench moves to its workspace and the
   * ribbon brings its tab forward and marks it, then it starts as its button does; a list is
   * given the keys. What cannot start now says why.
   */
  function chooseCommand(entry: RegistryEntry) {
    const choice = choiceOf(entry, workspace, commandContext, shownResults);
    // A planned command is drawn nowhere: the roadmap that lists it opens instead (M24.11).
    if (choice.opens !== null) {
      window.open(choice.opens, "_blank", "noopener,noreferrer");
      return;
    }
    setWorkspace(choice.workspace);
    setReveal((was) => ({
      workspace: choice.workspace,
      tab: choice.tab,
      entry: entry.id,
      focus: entry.kind === "control",
      at: (was?.at ?? 0) + 1,
    }));
    if (choice.reason !== null) toast.show(choice.reason, "problem");
    choice.start?.();
  }

  // The dialog at Run is open only while what Run was pressed for still asks (M25.6): an ask whose
  // Warnings all went (kept as typed, a setup or a simulation changed) is dropped, never left to
  // open the dialog by itself when a later Warning comes.
  const asking = runAsk !== null && setup.kind === "open" && runAsks();
  if (runAsk !== null && !asking) setRunAsk(null);

  return (
    <ModeContext.Provider value={mode}>
    <SimulationModeContext.Provider value={simulationMode}>
    <UnitSystemProvider value={unitSystem}>
    <div
      className={`shell${treeShown ? "" : " shell-no-tree"}${settingsShown ? "" : " shell-no-settings"}${viewerFull ? " shell-viewer-full" : ""}`}
    >
      <AppHeader
        project={project.state.kind === "open" ? project.state.project.name : null}
        onHome={onHome}
        setup={setup}
        save={simulation.save}
        appMenu={<AppMenu context={commandContext} projectId={projectId} onOpenProject={onOpenProject} onProjectPage={onProjectPage} />}
        meter={user === null ? undefined : <UsageMeter onOpen={onUsage} refresh={runs.latest?.status} />}
        switcher={<WorkspaceSwitcher workspace={workspace} marks={marks} onChange={setWorkspace} />}
        search={<CommandSearchButton onOpen={() => setSearchOpen(true)} />}
        help={<HelpMenu context={commandContext} onAbout={() => setAboutOpen(true)} />}
        bell={bell}
        userMenu={user === null ? <><ModeMenu />{userMenu}</> : userMenu}
        theme={theme}
        onTheme={setTheme}
        treeShown={treeShown}
        settingsShown={settingsShown}
        onToggleTree={() => setTreeShown((was) => !was)}
        onToggleSettings={() => setSettingsShown((was) => !was)}
        readOnly={
          readOnly ? (
            <span className="app-save app-read-only" title="This example can be looked at, not changed.">
              <Lock size={13} aria-hidden="true" />
              Example, read-only
            </span>
          ) : undefined
        }
        actions={
          readOnly ? (
            <button type="button" className="header-copy" onClick={() => void copy()} {...heldProps(heldWhy, copying)}>
              <Copy size={15} aria-hidden="true" />
              {copying ? "Copying…" : "Copy to my projects"}
            </button>
          ) : undefined
        }
      />
      {notice}
      <Ribbon
        {...commandContext}
        workspace={workspace}
        place={placeOf(ribbonItem, spec, hasResults)}
        results={shownResults}
        collapsed={ribbonCollapsed}
        onCollapsedChange={setRibbonCollapsed}
        reveal={reveal}
      />
      <SimulationTree
        projectId={projectId}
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
        advanced={mode === "simple" ? advancedNow : undefined}
        runs={runs.runs}
        shownRunId={run?.id ?? null}
        onPickRun={showRun}
        selected={showGeometry ? "geometry" : selected}
        onSelect={select}
        onStart={() => void start()}
        startBlock={newSimulationBlock}
        startAsks={newSimulationAsk !== null}
        starting={simulation.starting}
        startProblem={simulation.startProblem}
        findAsked={findAsked}
        warned={warnedRows(messages, chosenId)}
        preparations={treePreparations}
        suppressed={suppressed.map((b) => ({ item: b.item, label: suppressedLabels.get(b.item) ?? `Body ${b.tag}` }))}
        outdated={outdatedRows}
        grades={meshGrades}
        menuOf={treeDelete.itemsOf}
      />
      <Viewer
        geometry={geometry}
        mesh={
          !showsResults && !showGeometry && spec !== null && namedMeshOf(spec, selected) !== undefined
            ? (ownMeshes.get(selected) ?? null)
            : null
        }
        result={showsResults && shownRun !== null ? { run: shownRun, ...shownChoice, units: resultUnits } : null}
        selection={selection}
        onSelectionChange={(next, gesture) => pickByHand("faces", next, gesture)}
        takes={takes}
        filter={filter}
        onFilterChange={setFilter}
        edgeSelection={edgeSelection}
        onEdgeSelectionChange={(next, gesture) => pickByHand("edges", next, gesture)}
        bodySelection={bodySelection}
        onBodySelectionChange={(next, gesture) => pickByHand("bodies", next, gesture)}
        vertexSelection={vertexSelection}
        onVertexSelectionChange={(next, gesture) => pickByHand("vertices", next, gesture)}
        simulationId={setup.kind === "open" ? setup.id : null}
        onResultChange={(next) => setResultChoice((was) => ({ ...was, ...next }))}
        onSignedOut={signedOut}
        resultPanels={resultPanels}
        onResultPanelsChange={setResultPanels}
        capture={capture}
        tools={viewerTools}
        triad={showGeometry ? null : triad}
        preview={showGeometry ? (stepPreview?.mesh ?? null) : null}
        fullScreen={{ on: viewerFull, onToggle: () => setViewerFull((was) => !was) }}
        bodies={viewerBodies}
        selectedColours={shownBondColours}
        preparationId={drawnPreparation}
        splitPlane={selected === "split" && !showGeometry ? splitPlane : null}
        region={spec !== null && controlOf(spec, selected)?.kind === "region" && !showGeometry ? regionDrawn : null}
        quality={
          qualityView !== null && qualityMesh !== null
            ? { meshId: qualityMesh.id, view: qualityView, files: qualityFiles, summary: qualityMesh.quality, onChange: setQualityView }
            : null
        }
        lines={showsResults ? viewerLines : null}
        symbols={
          spec !== null &&
          geometry?.id === spec.geometryId &&
          (workspace === "model" || workspace === "solve") &&
          drawnPreparation === drawnOf(simulationPreparationId)
            ? { spec, open: selected, onOpen: select }
            : null
        }
        place={shownPlace !== null && shownPlace.item === selected && shownPlace.on === geometryTopology ? shownPlace.place : null}
      />
      {offer !== null && (
        <div className="workspace-offer" role="status">
          <span>{offer.text}</span>
          <button type="button" className="workspace-offer-go" onClick={() => takeOffer(offer)}>
            Go to {workspaceEntry(offer.workspace).name}
          </button>
          <button type="button" className="toast-close" aria-label="Close the offer" title="Stay here" onClick={() => setOffer(null)}>
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}
      <SettingsPanel
        unsaved={simulation.save.kind === "unsaved" || simulation.save.kind === "invalid" || simulation.save.kind === "failed"}
        openItem={selected}
        onSave={() => {
          picks.settled();
          void commitSetup();
        }}
        onDiscard={() => {
          picks.settled();
          const item = scopedItemOf(simulation.discard(), selected);
          if (item !== null) showHeld(item);
        }}
        changed={changedElsewhere}
        onReload={() => void reloadSetup()}
        strip={keywordStrip()}
        note={
          setup.kind === "open" && !showGeometry && mode === "simple" && advancedNow.has(selected) ? (
            <AdvancedNote changes={advancedNow.get(selected) ?? []} />
          ) : undefined
        }
      >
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
              openItem("geometry");
            }}
            refresh={geometryRefresh}
            onPreview={setStepPreview}
            healing={uploadHealing}
            onHealingOptions={() => openItem("healing")}
            onScale={() => (readOnly ? setPrompt("edit") : openItem("scale"))}
            scaled={stepBase === null ? undefined : { factor: scaledBy(stepBase), preparation: preparationName(stepBase) }}
            onReadOnly={readOnly ? () => setPrompt("edit") : undefined}
          />
          {/* For developers only (ADR-348 item 12): asked for with ?developer in the address. */}
          {developerView() && showGeometry && !readOnly && <TestJobs onSignedOut={signedOut} />}
        </div>
        <Fragment key={`${promptClosed}-${simulation.discards}`}>
          {readOnly || heldPanelOwn(selected) ? itemPanel : <HeldFields>{itemPanel}</HeldFields>}
        </Fragment>
      </SettingsPanel>
      <Dock
        open={dockOpen}
        tab={dockTab}
        onOpenChange={setDockOpen}
        onTabChange={setDockTab}
        messages={messages}
        onGoTo={goTo}
        failures={{ failureOf, onAction: failureAction }}
        log={run === null ? null : { title: `${runName(run)} solver log`, text: runs.log }}
        issues={issuesOf(geometryTopology)}
        onShowIssue={showTarget}
        onOpenCheck={() => {
          select("check");
          setSettingsShown(true);
        }}
        quality={<QualityPane meshName={qualityMeshName} mesh={qualityMesh} files={qualityFiles} actions={qualityActions} bodyLabels={bodyLabels} />}
        statistics={
          <StatisticsPane
            meshName={qualityMeshName}
            mesh={qualityMesh}
            thermal={spec !== null && isThermal(spec)}
            bodyLabels={bodyLabels}
          />
        }
        qualityBadge={qualityMesh?.quality ?? null}
        hasMesh={qualityMesh !== null}
        checked={checkedWords()}
      />
      {!(dockOpen && dockTab === "messages") && (
        <MessagePop
          messages={pop.popped}
          onGoTo={goTo}
          onShowAll={() => {
            pop.dismiss();
            setDockTab("messages");
            setDockOpen(true);
          }}
          onClose={pop.dismiss}
          failureOf={failureOf}
        />
      )}
      {tour !== null && spec !== null && (
        <FirstRunOverlay
          step={tour.step}
          card={stepCard(tour.step, tourRunNow)}
          onStep={tourStep}
          onShowLoad={
            tour.step === "setup" && stepLoad(spec) !== null
              ? () => {
                  const load = stepLoad(spec);
                  if (load !== null) select(load);
                }
              : undefined
          }
          onClose={() => setTour(null)}
        />
      )}
      {keyboardMapOpen && <KeyboardMap onClose={() => setKeyboardMapOpen(false)} />}
      {/* The engines' versions as the project's runs recorded them: the run open, else the newest that did (M24.5). */}
      {aboutOpen && <About engines={engineText(run, runs.runs)} onClose={() => setAboutOpen(false)} />}
      {/* Feedback is given the ids of the project and the run shown, and nothing else of them (M22.6a). */}
      {feedbackOpen && <Feedback projectId={projectId} runId={shownRun?.id ?? null} onClose={() => setFeedbackOpen(false)} />}
      {searchOpen && (
        <CommandSearch
          shown={workspace}
          workbench={commandContext}
          results={shownResults}
          onChoose={chooseCommand}
          onClose={() => setSearchOpen(false)}
        />
      )}
      {modelInfoOpen && setup.kind === "open" && (
        <ModelInfo
          rows={modelInfo({
            topology: setup.topology,
            spec: setup.spec,
            mesh,
            unitSystem: UNIT_SYSTEMS.find((system) => system.id === unitSystem)?.name ?? unitSystem,
          })}
          onClose={() => setModelInfoOpen(false)}
        />
      )}
      {meshExportOpen && meshExportUnavailable === null && qualityMesh !== null && (
        <MeshExport
          mesh={qualityMesh}
          meshName={qualityNamed?.name ?? "Mesh"}
          simulationName={simulationList.find((s) => s.id === openSimulationId)?.name ?? "Simulation"}
          read={OWNER_MESH_FILES.volume}
          bodyNames={bodyLabels}
          unit={systemUnit(unitSystem, "length")}
          onSignedOut={signedOut}
          onClose={() => setMeshExportOpen(false)}
        />
      )}
      {asking && runAsk !== null && setup.kind === "open" && (
        <RunDialog
          key={acceptKey()}
          warnings={[
            ...runLines().filter((line) => (line.severity ?? "warning") === "warning"),
            ...(() => {
              const gate = meshWaitWords();
              return gate === null ? [] : [{ id: `${mesh?.id ?? "mesh"}${MESH_GATE}`, text: gate, item: "mesh", object: objectName("mesh") }];
            })(),
          ]}
          onOpen={(item) => {
            setRunAsk(null);
            select(item);
          }}
          onKeep={readOnly ? undefined : (key) => change(keepAsTyped(setup.spec, key))}
          onCancel={() => setRunAsk(null)}
          onAccept={() => acceptAndRun(runAsk.stopMultiplier)}
        />
      )}
      {askingStart && newSimulationAsk !== null && (
        <AcceptFindingDialog
          findings={newSimulationAsk}
          onShow={newOnTopology === geometryTopology ? showAsked : undefined}
          onCancel={() => setAskingStart(false)}
          onAccept={() => {
            setAskingStart(false);
            void start(true);
          }}
        />
      )}
      {treeDelete.dialog}
      {prompt !== null && visitor !== undefined && (
        <SignInPrompt
          action={prompt}
          signedIn={visitor.signedIn}
          onSignIn={() => {
            setPrompt(null);
            visitor.onSignIn();
          }}
          onCopy={() => void copy()}
          copying={copying}
          copyProblem={copyProblem}
          onClose={() => {
            setPrompt(null);
            setCopyProblem(undefined);
            setPromptClosed((n) => n + 1);
          }}
        />
      )}
      {overlays}
      <StatusBar
        workbench={{
          units: (
            <UnitSystemField
              value={unitSystem}
              systems={UNIT_SYSTEMS}
              onChange={(next) => void project.changeUnitSystem(next)}
              disabled={project.saving}
              problem={project.problem}
            />
          ),
          selection: selectionText(selection.size, edgeSelection.size, bodySelection.size, vertexSelection.size),
          jobs: <JobStrip jobs={projectJobs.jobs} problem={projectJobs.problem} onOpen={openJob} />,
          counts: countsOf(messages),
          dockOpen,
          onMessages: () => {
            pop.dismiss();
            if (dockOpen) {
              setDockOpen(false);
            } else {
              setDockTab("messages");
              setDockOpen(true);
            }
          },
        }}
      />
    </div>
    </UnitSystemProvider>
    </SimulationModeContext.Provider>
    </ModeContext.Provider>
  );
}
