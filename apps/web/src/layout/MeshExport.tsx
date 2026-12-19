// SPDX-License-Identifier: AGPL-3.0-or-later
// Export the mesh (SPEC 13.3, Mesh / Export: Mesh file (MSH, VTK, UNV, BDF), L2; M20.10h,
// ADR-273): a dialog over the workbench, as Model info is, that writes the mesh the Quality
// group reports on as a file another program reads. The mesh's own mesh.bin is read once and the
// file is written in the browser (viewer/meshExport.ts), in the length unit chosen; nothing is
// stored and no job runs. Esc or Close shuts it.

import { unitsTable } from "@clearfea/spec";
import { Download } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { ApiResult } from "../api/request";
import { Lines } from "../geometry/parts";
import { Button, Choices, Dialog, Notice, SelectField } from "../ui";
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
  const [format, setFormat] = useState<MeshFormat>("msh");
  const [length, setLength] = useState(LENGTH_UNITS.includes(unit) ? unit : "m");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  // The mesh read once, for every file written while the dialog is open.
  const parsed = useRef<{ id: string; mesh: VolumeMesh } | null>(null);
  const [kinds, setKinds] = useState<string | null>(null);
  const name = meshFileName(`${simulationName} ${meshName}`, length, format);
  const working = status.kind === "working";
  // The browser takes the focus off the Download button while it is disabled, which leaves it on
  // the page and out of the dialog's reach of Esc: once the file is written, it goes back there.
  const downloadButton = useRef<HTMLButtonElement>(null);
  // With the drawing that shows the file as written, not after it: Esc works from the moment "Saved" is read.
  useLayoutEffect(() => {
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
    <Dialog
      title="Export the mesh"
      icon={<Download size={18} />}
      note={
        <>
          <strong>{meshName}</strong>
          {summary === "" ? "" : ` · ${summary}`}
        </>
      }
      onClose={onClose}
      foot={
        <>
          <Button data-autofocus="" onClick={onClose}>
            Close
          </Button>
          <Button ref={downloadButton} kind="main" disabled={working} icon={<Download size={16} aria-hidden="true" />} onClick={() => void download()}>
            Download {name}
          </Button>
        </>
      }
    >
      <Choices
        label="Format"
        help="meshExport"
        value={format}
        disabled={working}
        options={MESH_FORMATS.map((f) => ({ value: f.format, label: f.label, detail: f.detail }))}
        onChange={setFormat}
      />
      <SelectField
        label="Lengths in"
        value={length}
        disabled={working}
        options={LENGTH_UNITS.map((u) => ({ value: u, label: u }))}
        hint="Nodes are numbered as in the solver deck. A mesh file holds the mesh alone: the materials, supports and loads stay in the simulation."
        onChange={setLength}
      />
      <Lines>
        <span className="prepare-status" role="status">
          {status.kind === "working" ? status.what : status.kind === "saved" ? `Saved ${status.name} (${fileSize(status.bytes)}).` : ""}
        </span>
        {status.kind === "failed" && <Notice kind="error">{status.problem}</Notice>}
      </Lines>
    </Dialog>
  );
}
