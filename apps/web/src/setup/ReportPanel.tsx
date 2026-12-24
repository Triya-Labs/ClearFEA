// SPDX-License-Identifier: AGPL-3.0-or-later
// The Report panel (M7.1, ADR-074): the preset (Summary or Full record; M25.9, ADR-348 item 7),
// which sections the report prints and in what order (M21.12, ADR-305), the saved views it draws
// as result plots (or, with none picked, the plots of the run's main quantities), the title
// block, the author's own text (revisions, scope, assumptions, codes, conclusion; M21.12), the
// unit system it prints in (M7.6, ADR-076), and the user's company name and logo. Options are
// saved per simulation, the company name and logo once per user. The report's figures are drawn
// for the latest solved run (M7.2) and the report made from it (M7.3). Since M22.26 the panel
// opens on the report itself: the run it is made of, and the files once they are made.
//
// A Details grid since M25.9 (ADR-348 item 2): groups of rows from ../ui, a name and a value to
// a row, the texts that stood under the fields behind their ? marks, and one main button, Make
// the report, in the pane's foot beside Save report options.

import {
  automaticPlots,
  presetOf,
  presetSections,
  type ReportBranding,
  type ReportOptions,
  type ReportPreset,
  reportPresetLabels,
  type RunView,
  type SavedView,
  type SimulationSpec,
  type TitleBlock,
} from "@clearfea/spec";
import { useEffect, useRef, useState } from "react";
import { useOwnSettings } from "../layout/SettingsPanel";
import {
  deleteLogo,
  fetchBranding,
  fetchReportOptions,
  logoPath,
  saveCompanyName,
  saveReportOptions,
  uploadLogo,
} from "../api/report";
import type { ApiResult } from "../api/request";
import { Button, FloatingCard, Group, PaneFoot, PropertyRow, RowText, SelectField, Tick } from "../ui";
import { Loading } from "../ui/Loading";
import { UNIT_SYSTEMS } from "../units/system";
import { QUANTITIES } from "../viewer/resultFields";
import { Notes } from "./ItemPanels";
import { type ReportSetupLines, useReportMaking } from "./ReportFigures";
import {
  LineRow,
  ReportAuthorFields,
  ReportRevisionFields,
  ReportSectionList,
  SECTIONS_HINT,
  withoutEmptyCodes,
} from "./ReportText";
import { SetupChanged } from "./SetupChanged";
import type { FrozenContext, ItemStatus } from "./spec";
import { useViews } from "./useViews";
import "./report.css";

const titleFields: { field: keyof TitleBlock; label: string }[] = [
  { field: "title", label: "Report title" },
  { field: "documentNumber", label: "Document number" },
  { field: "revision", label: "Revision" },
  { field: "preparedBy", label: "Prepared by" },
  { field: "checkedBy", label: "Checked by" },
  { field: "approvedBy", label: "Approved by" },
];

type Loaded = { kind: "loading" } | { kind: "failed"; problem: string } | { kind: "ok"; options: ReportOptions; branding: ReportBranding };

type Outcome = { kind: "ok"; message: string } | { kind: "failed"; problem: string } | null;

/** What the preset's ? mark says. */
export const PRESET_HINT =
  "Summary prints the key results, the model in brief, reactions and the balance check, result plots, the largest and smallest values and the warnings. Full record prints every section, with the solver settings, the solver input's listing, the run files' hashes and the versions. Choosing one sets the ticked sections; tick or move a section under Sections to print your own.";

/** What the result plots' ? mark says. */
export const PLOTS_HINT =
  "With no saved view picked, the report draws a plot of each main result of the run by itself. Save views of the results in the viewer's Views menu, then pick them here, to print your own in their place, in the order picked.";

function viewLabel(view: SavedView): string {
  return view.settings.result === null ? `${view.name} (geometry)` : view.name;
}

/** The plots drawn without a saved view, as the panel names them: "Von Mises stress, Displacement magnitude". */
export function automaticPlotNames(run: RunView): string {
  return automaticPlots(run)
    .map((plot) => (plot.mode === undefined ? QUANTITIES[plot.quantity].label : `Mode ${plot.mode}`))
    .join(", ");
}

export function ReportPanel({
  simulationId,
  status,
  run,
  currentSpec,
  frozen,
  geometryId,
  lines,
  onSignedOut,
}: {
  simulationId: string;
  status: ItemStatus | undefined;
  /** The simulation's run that is shown, its latest unless another was opened: the report is made
   * of it once it has succeeded, and names it (M22.26). */
  run: RunView | null;
  /** The setup as it is now, and what a run of it would freeze its bonds from: whether it has
   * changed since the run. */
  currentSpec: SimulationSpec;
  frozen: FrozenContext;
  geometryId: string | null;
  /** The saved setup's classification lines, which the linearisation section prints. */
  lines?: ReportSetupLines;
  onSignedOut: (problem: string) => void;
}) {
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [options, setOptions] = useState<ReportOptions | null>(null);
  const [companyName, setCompanyName] = useState("");
  const [saving, setSaving] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [logoBusy, setLogoBusy] = useState(false);
  const [logoOutcome, setLogoOutcome] = useState<Outcome>(null);
  const views = useViews(simulationId, onSignedOut);
  // The panel's contract (M19.12b): Enter saves the options, Esc discards them (the panel loads
  // them again), and moving to another node saves them.
  const unsaved =
    loaded.kind === "ok" &&
    options !== null &&
    (JSON.stringify(options) !== JSON.stringify(loaded.options) || companyName !== loaded.branding.companyName);
  const saveNow = useRef<() => void>(() => {});
  // Set by Esc: what the panel held is thrown away, not saved, as it is drawn again.
  const discarded = useRef(false);
  useOwnSettings(
    loaded.kind === "ok"
      ? { unsaved, save: () => saveNow.current(), discard: () => (discarded.current = true) }
      : null,
  );
  const place = useRef<HTMLDivElement>(null);
  const making = useReportMaking({
    run,
    place,
    changed: run === null ? null : <SetupChanged run={run} currentSpec={currentSpec} frozen={frozen} />,
    geometryId,
    options: loaded.kind === "ok" ? loaded.options : null,
    views: views.list.kind === "ok" ? views.list.views : null,
    unsaved,
    lines,
    onSignedOut,
  });
  // Asked to save the options and make the report of them (M22.33, ADR-417): the report is started
  // in the render after the save, since its figures are planned from the options as saved. An option
  // changed while they were being saved is not in it: nothing is started, and the button stays.
  const [makeOnceSaved, setMakeOnceSaved] = useState(false);
  const startReport = useRef(making.start);
  startReport.current = making.start;
  useEffect(() => {
    if (!makeOnceSaved) return;
    setMakeOnceSaved(false);
    if (!unsaved) startReport.current?.();
  }, [makeOnceSaved, unsaved]);
  const leaving = useRef({ unsaved, save: () => {} });
  leaving.current = { unsaved: unsaved && !discarded.current, save: () => saveNow.current() };
  useEffect(
    () => () => {
      if (leaving.current.unsaved && !discarded.current) leaving.current.save();
    },
    [],
  );

  useEffect(() => {
    let current = true;
    setLoaded({ kind: "loading" });
    Promise.all([fetchReportOptions(simulationId), fetchBranding()]).then(([optionsResult, brandingResult]) => {
      if (!current) return;
      if (optionsResult.kind === "ok" && brandingResult.kind === "ok") {
        setLoaded({ kind: "ok", options: optionsResult.value.options, branding: brandingResult.value });
        setOptions(optionsResult.value.options);
        setCompanyName(brandingResult.value.companyName);
        return;
      }
      const failed = optionsResult.kind !== "ok" ? optionsResult : brandingResult;
      if (failed.kind === "signedOut") onSignedOut(failed.problem);
      setLoaded({
        kind: "failed",
        problem: `The report options could not be loaded: ${failed.kind === "ok" ? "" : failed.problem}`,
      });
    });
    return () => {
      current = false;
    };
  }, [simulationId, onSignedOut]);

  function failure(result: ApiResult<unknown>, what: string): Outcome {
    if (result.kind === "signedOut") onSignedOut(result.problem);
    return { kind: "failed", problem: `${what}: ${result.kind === "ok" ? "" : result.problem}` };
  }

  if (loaded.kind !== "ok" || options === null) {
    return (
      <FloatingCard title="Report" className="report-panel">
        {loaded.kind === "failed" ? (
          <p className="form-problem" role="alert">
            {loaded.problem}
          </p>
        ) : (
          <Loading label="Loading the report options…" />
        )}
      </FloatingCard>
    );
  }

  const { branding } = loaded;
  const changed = unsaved;

  function edit(next: ReportOptions) {
    setOptions(next);
    setOutcome(null);
  }

  function toggleView(id: string, on: boolean) {
    if (options === null) return;
    const rest = options.views.filter((v) => v !== id);
    edit({ ...options, views: on ? [...rest, id] : rest });
  }

  /** Stores the options and the company name; whether both were stored. */
  async function save(): Promise<boolean> {
    if (options === null) return false;
    setSaving(true);
    const [optionsResult, brandingResult] = await Promise.all([
      saveReportOptions(simulationId, withoutEmptyCodes(options)),
      companyName === branding.companyName ? Promise.resolve(null) : saveCompanyName(companyName),
    ]);
    setSaving(false);
    if (optionsResult.kind !== "ok") {
      setOutcome(failure(optionsResult, "The report options were not saved"));
      return false;
    }
    if (brandingResult !== null && brandingResult.kind !== "ok") {
      setOutcome(failure(brandingResult, "The company name was not saved"));
      return false;
    }
    const nextBranding = brandingResult === null ? branding : brandingResult.value;
    setLoaded({ kind: "ok", options: optionsResult.value.options, branding: nextBranding });
    setOptions(optionsResult.value.options);
    setCompanyName(nextBranding.companyName);
    setOutcome({ kind: "ok", message: "Report options saved." });
    return true;
  }
  saveNow.current = () => void save();

  async function logo(action: () => Promise<ApiResult<ReportBranding>>, what: string, done: string) {
    setLogoBusy(true);
    const result = await action();
    setLogoBusy(false);
    if (result.kind !== "ok") return setLogoOutcome(failure(result, what));
    setLoaded((now) => (now.kind === "ok" ? { ...now, branding: { ...now.branding, logo: result.value.logo } } : now));
    setLogoOutcome({ kind: "ok", message: done });
  }

  const viewList = views.list;
  const byId = new Map(viewList.kind === "ok" ? viewList.views.map((v) => [v.id, v]) : []);
  const resultsOn = options.sections.includes("results");
  const preset = presetOf(options.sections);
  const solved = run?.status === "succeeded" ? run : null;
  const automatic = solved === null ? "" : automaticPlotNames(solved);

  return (
    <FloatingCard
      title="Report"
      className="report-panel"
      foot={
        <PaneFoot
          note={
            outcome === null ? (
              changed ? (
                solved === null ? "Not saved" : "Not saved. The report follows the saved options: save them first."
              ) : null
            ) : (
              <span className={outcome.kind === "ok" ? undefined : "form-problem"} role={outcome.kind === "ok" ? "status" : "alert"}>
                {outcome.kind === "ok" ? outcome.message : outcome.problem}
              </span>
            )
          }
        >
          <Button onClick={() => void save()} disabled={saving || !changed}>
            Save report options
          </Button>
          {making.make}
        </PaneFoot>
      }
    >
      <Notes status={status} />
      <div ref={place} className="report-place">
        <Group title="Word and PDF report">
          {making.report}
          {/* While options are not saved, the settings panel's Save and Discard cover this panel's foot
              and the button that makes the report with it (M22.33, ADR-417). */}
          {changed && making.start !== null && (
            <div className="report-actions">
              <Button
                kind="main"
                disabled={saving}
                onClick={() => void save().then((stored) => stored && setMakeOnceSaved(true))}
              >
                Save and make the report
              </Button>
            </div>
          )}
        </Group>
      </div>
      <Group title="Contents">
        <SelectField
          label="Preset"
          help="report"
          hint={PRESET_HINT}
          value={preset ?? "custom"}
          onChange={(value) => {
            if (value !== "custom") edit({ ...options, sections: presetSections(value as ReportPreset) });
          }}
          options={[
            { value: "summary", label: reportPresetLabels.summary },
            { value: "full", label: reportPresetLabels.full },
            ...(preset === null ? [{ value: "custom", label: "Your own sections" }] : []),
          ]}
        />
        <SelectField
          label="Report unit system"
          help="units"
          hint="Every value in the report prints in this system, whatever units the results are shown in here. Setup values typed in another unit also print as entered."
          value={options.unitSystem}
          onChange={(unitSystem) => edit({ ...options, unitSystem })}
          options={UNIT_SYSTEMS.map((system) => ({ value: system.id, label: system.name }))}
        />
        <PropertyRow name="Result plots" help="report" hint={PLOTS_HINT}>
          <RowText muted={!resultsOn}>
            {!resultsOn
              ? "Not printed"
              : options.views.length > 0
                ? options.views.map((id) => byId.get(id)?.name ?? "…").join(", ")
                : automatic === ""
                  ? "Drawn automatically"
                  : `Automatic: ${automatic}`}
          </RowText>
        </PropertyRow>
        {viewList.kind === "loading" && <Loading label="Loading the saved views…" lines={2} compact />}
        {viewList.kind === "failed" && (
          <p className="form-problem" role="alert">
            {viewList.problem}
          </p>
        )}
        {viewList.kind === "ok" && viewList.views.length > 0 && (
          <fieldset className="report-views" disabled={!resultsOn}>
            <legend className="ui-vh">Saved views for the result plots</legend>
            {viewList.views.map((view) => (
              <Tick key={view.id} checked={options.views.includes(view.id)} onChange={(event) => toggleView(view.id, event.target.checked)}>
                {viewLabel(view)}
              </Tick>
            ))}
          </fieldset>
        )}
      </Group>
      <Group title="Sections" count={options.sections.length} defaultOpen={preset === null}>
        <PropertyRow name="Printing order" help="report" hint={SECTIONS_HINT}>
          <RowText muted>{preset === null ? "Your own" : reportPresetLabels[preset]}</RowText>
        </PropertyRow>
        <ReportSectionList sections={options.sections} onChange={(sections) => edit({ ...options, sections })} />
      </Group>
      <Group title="Title block">
        {titleFields.map(({ field, label }) => (
          <LineRow
            key={field}
            label={label}
            value={options.titleBlock[field]}
            onChange={(value) => edit({ ...options, titleBlock: { ...options.titleBlock, [field]: value } })}
          />
        ))}
      </Group>
      <Group title="Revisions" count={options.authorText?.revisions.length ?? 0} defaultOpen={false}>
        <ReportRevisionFields options={options} onChange={(authorText) => edit({ ...options, authorText })} />
      </Group>
      <Group title="Report text" defaultOpen={false}>
        <ReportAuthorFields options={options} onChange={(authorText) => edit({ ...options, authorText })} />
      </Group>
      <Group title="Company" defaultOpen={false}>
        <LineRow
          label="Company name"
          hint="The company name and logo are yours: every report you make carries them."
          value={companyName}
          onChange={(value) => {
            setCompanyName(value);
            setOutcome(null);
          }}
        />
        <PropertyRow
          name="Logo"
          help="report"
          hint="A PNG or JPEG of at most 1 MB."
          under={
            <div className="ui-row-under">
              <label className="ui-button ui-button-plain report-file">
                <span>{branding.logo === null ? "Upload a logo" : "Replace the logo"}</span>
                <input
                  type="file"
                  className="ui-vh"
                  accept="image/png,image/jpeg"
                  disabled={logoBusy}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void logo(() => uploadLogo(file), "The logo was not uploaded", "Logo uploaded.");
                  }}
                />
              </label>
              {branding.logo !== null && (
                <Button kind="quiet" danger disabled={logoBusy} onClick={() => void logo(deleteLogo, "The logo was not removed", "Logo removed.")}>
                  Remove the logo
                </Button>
              )}
            </div>
          }
        >
          {branding.logo === null ? (
            <RowText muted>No logo</RowText>
          ) : (
            <>
              <img className="report-logo" src={logoPath(branding.logo.updatedAt)} alt="Your logo" />
              <RowText muted>
                {branding.logo.contentType === "image/png" ? "PNG" : "JPEG"}, {branding.logo.width} × {branding.logo.height} pixels
              </RowText>
            </>
          )}
        </PropertyRow>
        {logoOutcome && (
          <p className={logoOutcome.kind === "ok" ? "report-note" : "form-problem"} role={logoOutcome.kind === "ok" ? "status" : "alert"}>
            {logoOutcome.kind === "ok" ? logoOutcome.message : logoOutcome.problem}
          </p>
        )}
      </Group>
      <Group title="Figures" defaultOpen={false}>
        {making.figures}
      </Group>
    </FloatingCard>
  );
}
