// SPDX-License-Identifier: AGPL-3.0-or-later
// Export the mesh (SPEC 13.3, Mesh / Export: Mesh file (MSH, VTK, UNV, BDF), L2; M20.10h,
// ADR-273): a dialog over the workbench, as Model info is, that writes the mesh the Quality
// group reports on as a file another program reads. The mesh's own mesh.bin is read once and the
// file is written in the browser (viewer/meshExport.ts), in the length unit chosen; nothing is
// stored and no job runs. Esc or Close shuts it.

import { unitsTable } from "@clearfea/spec";
import { Download, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { ApiResult } from "../api/request";
import { HelpLink } from "../setup/help";
import { saveBlob } from "../saveBlob";
import { toSi } from "../units/convert";
import { elementKinds, MESH_FORMATS, MeshExportError, type MeshFormat, meshFileChunks, meshFileName } from "../viewer/meshExport";
import { parseVolumeMesh, type VolumeMesh, VolumeMeshError } from "../viewer/section";

/** The length units of units.json, in its order. */
export const LENGTH_UNITS: readonly string[] = Object.keys(unitsTable.kinds.length?.units ?? {});

type Status =
  | { kind: "idle" }
  | { kind: "working"; what: string }
  | { kind: "saved"; name: string; bytes: number }
  | { kind: "failed"; problem: string };

export type MeshExportProps = {
  /** The mesh's id, its name in the setup, and its counts. */
  mesh: { id: string; nodeCount: number | null; elementCount: number | null };
  meshName: string;
  /** What the file's name and title start with: the simulation's name. */
  simulationName: string;
  /** Reads the mesh's mesh.bin. */
  read: (meshId: string) => Promise<ApiResult<ArrayBuffer>>;
  bodyNames: ReadonlyMap<number, string>;
  /** The project's length unit, offered first. */
  unit: string;
  onSignedOut: (problem: string) => void;
  onClose: () => void;
};

/** "1.2 MB" for a file's size. */
export function fileSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} bytes`;
  if (bytes < 1e6) return `${Number((bytes / 1e3).toPrecision(3))} kB`;
  return `${Number((bytes / 1e6).toPrecision(3))} MB`;
}

const count = (n: number | null, what: string) => (n === null ? null : `${n.toLocaleString("en-US")} ${what}`);

export function MeshExport({ mesh, meshName, simulationName, read, bodyNames, unit, onSignedOut, onClose }: MeshExportProps) {
  const titleId = useId();
  const close = useRef<HTMLButtonElement>(null);
  const [format, setFormat] = useState<MeshFormat>("msh");
  const [length, setLength] = useState(LENGTH_UNITS.includes(unit) ? unit : "m");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  // The mesh read once, for every file written while the dialog is open.
  const parsed = useRef<{ id: string; mesh: VolumeMesh } | null>(null);
  const [kinds, setKinds] = useState<string | null>(null);
  useEffect(() => {
    close.current?.focus();
  }, []);

  const name = meshFileName(`${simulationName} ${meshName}`, length, format);
  const working = status.kind === "working";
  // The browser takes the focus off the Download button while it is disabled, which leaves it on
  // the page and out of the dialog's reach of Esc: once the file is written, it goes back there.
  const downloadButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!working && (document.activeElement === null || document.activeElement === document.body)) downloadButton.current?.focus();
  }, [working]);

  async function download() {
    setStatus({ kind: "working", what: "Reading the mesh…" });
    let volume = parsed.current?.id === mesh.id ? parsed.current.mesh : null;
    if (volume === null) {
      const reply = await read(mesh.id);
      if (reply.kind === "signedOut") return onSignedOut(reply.problem);
      if (reply.kind === "error") return setStatus({ kind: "failed", problem: reply.problem });
      try {
        volume = parseVolumeMesh(reply.value);
      } catch (error) {
        if (!(error instanceof VolumeMeshError)) throw error;
        return setStatus({ kind: "failed", problem: error.message });
      }
      parsed.current = { id: mesh.id, mesh: volume };
      setKinds(elementKinds(volume));
    }
    setStatus({ kind: "working", what: `Writing ${name}…` });
    const options = {
      unit: length,
      factor: toSi(1, length, "length"),
      bodyNames,
      title: `ClearFEA mesh: ${simulationName}, ${meshName}`,
    };
    try {
      // A large mesh takes seconds to write as text: let the page redraw between chunks.
      const chunks: string[] = [];
      for (const chunk of meshFileChunks(volume, format, options)) {
        chunks.push(chunk);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      const blob = new Blob(chunks, { type: "text/plain;charset=utf-8" });
      saveBlob(blob, name);
      setStatus({ kind: "saved", name, bytes: blob.size });
    } catch (error) {
      if (!(error instanceof MeshExportError)) throw error;
      setStatus({ kind: "failed", problem: error.message });
    }
  }

  const summary = [count(mesh.nodeCount, "nodes"), count(mesh.elementCount, "elements"), kinds].filter((x) => x !== null).join(" · ");
  return (
    <div className="home-dialog-backdrop">
      <div
        className="pane home-dialog keymap mesh-export"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
        }}
      >
        <div className="keymap-head">
          <h2 id={titleId} className="home-dialog-title keymap-title">
            <Download size={18} aria-hidden="true" />
            Export the mesh
          </h2>
          <button ref={close} type="button" className="keymap-close" aria-label="Close" title="Close (Esc)" onClick={onClose}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        <p className="keymap-note">
          <strong>{meshName}</strong>
          {summary === "" ? "" : ` · ${summary}`}
        </p>
        <fieldset className="mesh-export-formats" disabled={working}>
          <legend>
            Format <HelpLink topic="meshExport" label="the mesh file's format" />
          </legend>
          {MESH_FORMATS.map((f) => (
            <label key={f.format} className="mesh-export-format">
              <input type="radio" name="mesh-export-format" value={f.format} checked={format === f.format} onChange={() => setFormat(f.format)} />
              <span>
                <span className="mesh-export-format-name">{f.label}</span>
                <span className="field-hint">{f.detail}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <label className="mesh-export-unit">
          <span>Lengths in</span>
          <select value={length} disabled={working} onChange={(event) => setLength(event.target.value)}>
            {LENGTH_UNITS.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </label>
        <p className="field-hint">
          Nodes are numbered as in the solver deck. A mesh file holds the mesh alone: the materials, supports and loads stay
          in the simulation.
        </p>
        <div className="mesh-export-actions">
          <button ref={downloadButton} type="button" disabled={working} onClick={() => void download()}>
            <Download size={16} aria-hidden="true" />
            Download {name}
          </button>
          <span className="mesh-export-status" role="status">
            {status.kind === "working"
              ? status.what
              : status.kind === "saved"
                ? `Saved ${status.name} (${fileSize(status.bytes)}).`
                : ""}
          </span>
        </div>
        {status.kind === "failed" && (
          <p className="form-problem" role="alert">
            {status.problem}
          </p>
        )}
      </div>
    </div>
  );
}
