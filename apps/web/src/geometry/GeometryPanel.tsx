// SPDX-License-Identifier: AGPL-3.0-or-later
// Upload a STEP file and confirm its length unit (M1.2). Shows the geometry the workbench tree
// picks (M15.1), or without a pick the project's most recent geometry (M14.3). A chosen file is
// first read in the browser (M16.3, ADR-140): a broken or empty one is refused before upload, and
// a good one shows its picture and facts while the server imports it.

import { type GeometryStatus, type GeometryView, type HealingOptions, type JobWait, unitsTable } from "@clearfea/spec";
import { type ChangeEvent, type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { confirmUnit, followGeometry, getGeometry, listGeometries, uploadGeometry } from "../api/geometries";
import type { ApiResult } from "../api/request";
import { MachineStartNote } from "../jobs/MachineStartNote";
import { usePolling, waitChanged } from "../jobs/usePolling";
import { fromSi, toSi } from "../units/convert";
import { checkStep } from "./stepCheck";
import type { StepPreview } from "./stepPreview";
import { EmptyState } from "../ui/EmptyState";
import { Box } from "lucide-react";
import { useMode } from "../commands/modes";
import { healingText, NO_HEALING } from "./check";
import { heldProps, useHeld } from "../session/held";

const LENGTH_UNITS = Object.keys(unitsTable.kinds.length?.units ?? {});

const labels: Record<GeometryStatus, string> = {
  importing: "Importing",
  needs_unit: "Choose a unit",
  unconfirmed: "Confirm the unit",
  ready: "Ready",
  failed: "Import failed",
};

/** A length for display: at most four significant figures, no trailing zeros. */
function format(value: number): string {
  return String(Number(value.toPrecision(4)));
}

function extents(bbox: readonly number[]): number[] {
  return [0, 1, 2].map((i) => (bbox[i + 3] ?? 0) - (bbox[i] ?? 0));
}

/** The bounding box in a unit, for example "100 × 50 × 20 mm". */
function sizeIn(geometry: GeometryView, unit: string, factor = 1): string | null {
  if (geometry.bbox === null) return null;
  return `${extents(geometry.bbox)
    .map((e) => format(fromSi(e * factor, unit, "length")))
    .join(" × ")} ${unit}`;
}

/** The bounding box in the file's own coordinates, before any unit is applied. */
function sizeInFile(geometry: GeometryView): string | null {
  const { bbox, readingFactor, scaling } = geometry;
  if (bbox === null || readingFactor === null || scaling === null) return null;
  return extents(bbox)
    .map((e) => format(e / (readingFactor * scaling)))
    .join(" × ");
}

export function GeometryPanel({
  projectId,
  onSignedOut,
  picked,
  onGeometryChange,
  onUploaded,
  refresh = 0,
  onPreview,
  onReadOnly,
  healing = NO_HEALING,
  onHealingOptions,
  onScale,
  scaled,
}: {
  /** The open project, whose geometries are listed and which uploads go into. */
  projectId?: string;
  onSignedOut: (problem: string) => void;
  /**
   * The geometry to show, picked in the workbench tree (M15.1) from the project's list; null for
   * none yet. Left out, the panel shows the project's most recent geometry.
   */
  picked?: GeometryView | null;
  /** Called with each new state of the shown geometry, so the viewer can follow it. */
  onGeometryChange?: (geometry: GeometryView | null) => void;
  /** Called with a geometry just uploaded, which the panel then shows. */
  onUploaded?: (geometry: GeometryView) => void;
  /** Changing this number reloads the shown geometry, for example once a simulation locks its unit. */
  refresh?: number;
  /** Called with the browser's picture of a file just chosen, and with null once it is not needed. */
  onPreview?: (preview: StepPreview | null) => void;
  /**
   * Given in the read-only workbench (M19.7b): uploading another file opens the prompt this calls
   * instead of the file chooser.
   */
  onReadOnly?: () => void;
  /** The healing options an upload takes (SPEC 3.1, M20.10a): all off unless chosen. */
  healing?: HealingOptions;
  /** Opens Healing options, where they are chosen; shown in Advanced mode, the options being L2. */
  onHealingOptions?: () => void;
  /**
   * Opens Scale (SPEC 3.1's escape hatch from the units banner, 3.3; M20.14): the model scaled as a
   * new preparation, which works also once a simulation has locked the unit.
   */
  onScale?: () => void;
  /**
   * The scale of the preparation the open simulation is on (M20.14), where its recipe scales the
   * model: the units line and the size say so beside what the file was read as.
   */
  scaled?: { factor: number; preparation: string };
}) {
  // An account held to reading (M22.2): what writes here is greyed, with the reason.
  const held = useHeld();
  const advanced = useMode() === "advanced";
  // A scale of 1 (none, or steps that cancel out) is not said.
  const shownScale = scaled !== undefined && scaled.factor !== 1 ? scaled : undefined;
  const [geometry, setGeometry] = useState<GeometryView | null>(null);
  const [unit, setUnit] = useState("");
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState<JobWait | null>(null);
  const [checking, setChecking] = useState(false);
  /** The browser's reading of the file being imported, shown until the import is done. */
  const [preview, setPreview] = useState<StepPreview | null>(null);

  const handle = useCallback(
    <T,>(result: ApiResult<T>): T | undefined => {
      if (result.kind === "ok") {
        setProblem(undefined);
        return result.value;
      }
      if (result.kind === "signedOut") onSignedOut(result.problem);
      else setProblem(result.problem);
      return undefined;
    },
    [onSignedOut],
  );

  const show = useCallback(
    (next: GeometryView) => {
      setGeometry(next);
      setUnit(next.confirmedUnit ?? next.detectedUnit ?? "");
      onGeometryChange?.(next);
    },
    [onGeometryChange],
  );

  useEffect(() => {
    if (picked !== undefined) return;
    void listGeometries(projectId).then((result) => {
      const list = handle(result);
      const latest = list?.[0];
      if (latest) show(latest);
    });
  }, [projectId, picked, handle, show]);

  // The geometry the tree picks, shown when the pick changes to another geometry.
  const shownRef = useRef<GeometryView | null>(null);
  shownRef.current = geometry;
  const pickedId = picked === undefined ? undefined : (picked?.id ?? null);
  const pickedRef = useRef(picked);
  pickedRef.current = picked;
  useEffect(() => {
    if (pickedId === undefined || pickedId === (shownRef.current?.id ?? null)) return;
    const next = pickedRef.current ?? null;
    if (next === null) {
      setGeometry(null);
      setWait(null);
      onGeometryChange?.(null);
    } else show(next);
  }, [pickedId, show, onGeometryChange]);

  const importing = geometry?.status === "importing";
  const id = geometry?.id;
  // The preview stands in for the import's picture only while there is none.
  const previewWanted = preview !== null && (geometry === null || importing);
  useEffect(() => {
    onPreview?.(previewWanted ? preview : null);
  }, [previewWanted, preview, onPreview]);
  // While the file imports, check on it through the shared polling hook (M11.2, ADR-112).
  usePolling(importing && id !== undefined ? id : null, async (current) => {
    if (id === undefined) return { changed: false };
    const result = await followGeometry(id);
    if (!current()) return { changed: false };
    const followed = handle(result);
    if (!followed) return { changed: false };
    const changed = followed.value.status !== "importing" || waitChanged(wait, followed.wait);
    setWait(followed.wait);
    show(followed.value);
    return { changed, retryAfter: followed.wait?.retryAfter };
  });

  // Only a new refresh number reloads; the geometry id is read as it is then.
  const shownId = useRef(id);
  shownId.current = id;
  useEffect(() => {
    const target = shownId.current;
    if (refresh === 0 || target === undefined) return;
    let current = true;
    void getGeometry(target).then((result) => {
      const next = current ? handle(result) : undefined;
      if (next) show(next);
    });
    return () => {
      current = false;
    };
  }, [refresh, handle, show]);

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBusy(true);
    setChecking(true);
    setPreview(null);
    const checked = await checkStep(file);
    setChecking(false);
    if (checked.kind === "refused") {
      setProblem(`${file.name}: ${checked.problem}`);
      setBusy(false);
      return;
    }
    // A browser that cannot read the file leaves the verdict to the server's import.
    if (checked.kind === "preview") setPreview(checked.preview);
    const created = handle(await uploadGeometry(file, projectId, healing));
    if (!created) setPreview(null);
    setBusy(false);
    if (created) {
      show(created);
      onUploaded?.(created);
    }
  }

  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (!geometry || unit === "") return;
    setBusy(true);
    const updated = handle(await confirmUnit(geometry.id, unit));
    setBusy(false);
    if (updated) show(updated);
  }

  // Once a simulation uses the geometry, its faces are fixed and so is its unit (ADR-026).
  const settable =
    geometry !== null &&
    !geometry.unitLocked &&
    ["needs_unit", "unconfirmed", "ready"].includes(geometry.status);

  return (
    <section className="geometry" aria-label="Geometry">
      <h2 className="pane-title">Geometry</h2>
      {geometry === null && (
        <EmptyState icon={Box} title="Upload a STEP file to start." compact>
          Solid bodies only; the file is checked in your browser before it is sent.
        </EmptyState>
      )}
      {geometry !== null && (
        <dl className="geometry-facts">
          <dt>File</dt>
          <dd>{geometry.name}</dd>
          <dt>Status</dt>
          <dd className={`geometry-status geometry-${geometry.status}`}>{labels[geometry.status]}</dd>
          {geometry.bodyCount !== null && (
            <>
              <dt>Bodies, faces</dt>
              <dd>
                {geometry.bodyCount}, {geometry.faceCount}
              </dd>
            </>
          )}
          {geometry.status === "ready" && geometry.confirmedUnit && (
            <>
              <dt>Model units</dt>
              <dd>
                {geometry.confirmedUnit} ({geometry.confirmedUnit === geometry.detectedUnit ? "from file" : "chosen"})
                {shownScale !== undefined && `, scaled by ${format(shownScale.factor)} in ${shownScale.preparation}`}
                {onScale !== undefined && (
                  <>
                    {" "}
                    <button type="button" className="link-button" onClick={onScale}>
                      Scale
                    </button>
                  </>
                )}
              </dd>
              <dt>Size</dt>
              <dd>
                {sizeIn(geometry, geometry.confirmedUnit)}
                {shownScale !== undefined && `; ${sizeIn(geometry, geometry.confirmedUnit, shownScale.factor)} scaled`}
              </dd>
            </>
          )}
        </dl>
      )}
      {checking && <p className="pane-empty">Reading the file in your browser…</p>}
      {previewWanted && <PreviewFacts preview={preview} />}
      <MachineStartNote wait={importing ? wait : null} />
      {geometry?.status === "failed" && geometry.problem && (
        <p className="form-problem" role="alert">
          {geometry.problem}
        </p>
      )}
      {geometry?.status === "unconfirmed" && geometry.detectedUnit && (
        <p className="geometry-unit-note">
          The file says its length unit is <strong>{geometry.detectedUnit}</strong>
          {geometry.declaredUnit ? ` (${geometry.declaredUnit})` : ""}, which makes the part{" "}
          {sizeIn(geometry, geometry.detectedUnit)}. Confirm the unit, or choose the one it was
          really drawn in.
        </p>
      )}
      {geometry?.status === "needs_unit" && (
        <p className="geometry-unit-note">
          {geometry.unitProblem} Its coordinates span {sizeInFile(geometry)}. Choose the unit they
          are in.
        </p>
      )}
      {geometry?.unitLocked && (
        <p className="geometry-unit-note">
          The unit is {geometry.confirmedUnit} and is locked, because a simulation uses this
          geometry. To use the file in another unit, upload it again{onScale !== undefined ? ", or scale the model" : ""}.
        </p>
      )}
      {settable && (
        <form className="geometry-unit" onSubmit={confirm}>
          <label className="field">
            <span>Length unit of the file</span>
            <select value={unit} onChange={(e) => setUnit(e.target.value)} {...heldProps(held)}>
              {unit === "" && <option value="">Choose a unit</option>}
              {LENGTH_UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" {...heldProps(held, busy || unit === "" || unit === geometry?.confirmedUnit)}>
            {geometry?.status === "ready" ? "Change unit" : "Confirm unit"}
          </button>
        </form>
      )}
      {advanced && onHealingOptions !== undefined && onReadOnly === undefined && (
        <p className="field-hint geometry-healing">
          Healing options of the upload: {healingText(healing)}.{" "}
          <button type="button" className="link-button" onClick={onHealingOptions}>
            Change
          </button>
        </p>
      )}
      <label className="file-button" title={held ?? undefined}>
        <span>{geometry === null ? "Upload a STEP file" : "Upload another STEP file"}</span>
        <input
          type="file"
          accept=".step,.stp"
          onChange={upload}
          {...heldProps(held, busy)}
          onClick={
            onReadOnly === undefined
              ? undefined
              : (event) => {
                  event.preventDefault();
                  onReadOnly();
                }
          }
        />
      </label>
      {problem && (
        <p className="form-problem" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}

/** Units the preview can show a size in: the file's own when the table has it, else mm. */
function previewUnit(unit: string): string {
  return LENGTH_UNITS.includes(unit) ? unit : "mm";
}

/** What the browser read of the file (M16.3): bodies, faces, size and volume, before the import. */
function PreviewFacts({ preview }: { preview: StepPreview }) {
  const unit = previewUnit(preview.unit);
  const size = extents(preview.bbox)
    .map((e) => format(fromSi(e, unit, "length")))
    .join(" × ");
  const volumeUnit = `${unit}³`;
  // units.json has no volume kind: the length unit's factor, cubed.
  const volume = preview.volume / toSi(1, unit, "length") ** 3;
  const declared =
    preview.unit === "none"
      ? "The file names no length unit; the import asks for one."
      : preview.unit === "several"
        ? "The file names more than one length unit and no one unit for its bodies; the import refuses it."
        : preview.unit === "unitless"
          ? "The file's bodies are in a context that names no length unit, beside one that names a unit; the import refuses it."
          : LENGTH_UNITS.includes(preview.unit)
          ? `Its header names ${preview.unit} as the length unit.`
          : `The file's length unit, ${preview.unit}, is not one ClearFEA knows; the import asks for one.`;
  return (
    <section className="geometry-preview" aria-label="Preview">
      <h3>Read in your browser</h3>
      <dl className="geometry-facts">
        <dt>Bodies, faces</dt>
        <dd>
          {preview.bodies}, {preview.faces}
        </dd>
        <dt>Size</dt>
        <dd>
          {size} {unit}
        </dd>
        <dt>Volume</dt>
        <dd>
          {Number.isFinite(volume) ? `${format(volume)} ${volumeUnit}` : "not known"}
        </dd>
      </dl>
      <p className="field-hint">
        {declared} The faces and their numbers come from the server's import, which loads and supports are attached to.
      </p>
    </section>
  );
}
