// SPDX-License-Identifier: AGPL-3.0-or-later
// The comparison panel of a copied verification case (SPEC 19.6 "Compare", M21.6, ADR-320): in
// the Run panel of a run of a simulation copied from a case, each of the case's checks with its
// reference value, the run's value and the difference, as numbers and never a verdict (SPEC 1.6).
// The run's values are read from its own result files (surface.bin and fields.bin, and for checks
// inside the body mesh.bin and nodes.bin), on the faces of the geometry its mesh was made on, by
// the harness's rules (caseComparison.ts); the checks are the web app's own (caseChecks.ts). The
// stored run copied with the case shows the case's own result; a run of the user's shows theirs.
// A case this web app does not hold, an example's id among them, shows nothing.

import type { RunView, Topology } from "@clearfea/spec";
import { ClipboardList, ExternalLink, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { fetchPreparationTopology } from "../api/preparations";
import type { ApiResult } from "../api/request";
import { fetchRunFields, fetchRunMesh, fetchRunNodeField, fetchRunSurface } from "../api/runs";
import { fetchTopology } from "../api/geometries";
import { type CaseChecks, caseChecks } from "../home/caseChecks";
import { Loading } from "../ui/Loading";
import { parseDisplayMesh } from "../viewer/displayMesh";
import { parseResultFields, type ResultFields } from "../viewer/resultFields";
import { parseVolumeMesh } from "../viewer/section";
import { type ComparedRow, compareRun, filesWanted, type RunFiles } from "./caseComparison";

/** Where the comparison reads a run's files and its geometry's faces from. */
export interface ComparisonSource {
  topology(geometryId: string, preparationId: string | null): Promise<ApiResult<Topology>>;
  runSurface(runId: string): Promise<ApiResult<ArrayBuffer>>;
  runFields(runId: string, set?: number): Promise<ApiResult<ArrayBuffer>>;
  runMesh(runId: string): Promise<ApiResult<ArrayBuffer>>;
  runNodeField(runId: string, field: string, set?: number): Promise<ApiResult<ArrayBuffer>>;
}

/** The signed-in owner's routes. */
export const OWNER_COMPARISON_SOURCE: ComparisonSource = {
  topology: (geometryId, preparationId) =>
    preparationId === null ? fetchTopology(geometryId) : fetchPreparationTopology(geometryId, preparationId),
  runSurface: fetchRunSurface,
  runFields: fetchRunFields,
  runMesh: fetchRunMesh,
  runNodeField: fetchRunNodeField,
};

type State =
  | { kind: "loading" }
  | { kind: "none" }
  | { kind: "ok"; checks: CaseChecks; rows: ComparedRow[] }
  | { kind: "error"; checks: CaseChecks; problem: string };

class Failed extends Error {}

/** A reply's value, or a Failed with its words; a lost session is handed on. */
function value<T>(reply: ApiResult<T>, onSignedOut: (problem: string) => void): T {
  if (reply.kind === "ok") return reply.value;
  if (reply.kind === "signedOut") onSignedOut(reply.problem);
  throw new Failed(reply.problem);
}

/** Parses a file, turning a damaged one into a Failed with its words. */
function parsed<T>(parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    throw new Failed(error instanceof Error ? error.message : String(error));
  }
}

/** Reads what the comparison of `run` needs and compares it. */
async function compare(
  checks: CaseChecks,
  run: RunView,
  geometryId: string,
  preparationId: string | null,
  source: ComparisonSource,
  onSignedOut: (problem: string) => void,
): Promise<ComparedRow[]> {
  const wanted = filesWanted(checks, run);
  const [topology, surface, fields] = await Promise.all([
    source.topology(geometryId, preparationId),
    source.runSurface(run.id),
    Promise.all(wanted.sets.map((set) => source.runFields(run.id, set))),
  ]);
  const files: RunFiles = {
    surface: parsed(() => parseDisplayMesh(value(surface, onSignedOut))),
    fields: new Map(wanted.sets.map((set, i) => [set, parsed(() => parseResultFields(value(fields[i] as ApiResult<ArrayBuffer>, onSignedOut)))])),
    nodes: null,
  };
  if (wanted.nodeFields.length > 0) {
    const [mesh, ...nodeFields] = await Promise.all([
      source.runMesh(run.id),
      ...wanted.nodeFields.map((n) => source.runNodeField(run.id, n.field, n.set)),
    ]);
    const bySet = new Map<number, ResultFields>();
    wanted.nodeFields.forEach((n, i) => {
      const read = parsed(() => parseResultFields(value(nodeFields[i] as ApiResult<ArrayBuffer>, onSignedOut)));
      const into = bySet.get(n.set) ?? { vertexCount: read.vertexCount, fields: new Map() };
      for (const [name, field] of read.fields) into.fields.set(name, field);
      bySet.set(n.set, into);
    });
    files.nodes = { positions: parsed(() => parseVolumeMesh(value(mesh, onSignedOut))).positions, fields: bySet };
  }
  return compareRun(checks, value(topology, onSignedOut).faces, run, files);
}

/** The words above the table: whose run it is, and what to do next. */
function lead(run: RunView, checks: CaseChecks): string {
  if (run.copiedFrom != null) {
    return `This is the case's stored run, copied with it on the case's mesh, so its values are the ones the case's page gives. Run the case yourself and your run is compared with the same reference values.`;
  }
  return `Each check of ${checks.id} read from this run, beside its reference value. The values are read as the verification suite reads them, in the unit each reference is given in.`;
}

export function CaseComparison({
  caseId,
  run,
  geometryId,
  preparationId,
  source = OWNER_COMPARISON_SOURCE,
  onSignedOut,
  onRun,
  onOpenCase,
}: {
  /** The case the run's simulation was copied from. */
  caseId: string;
  /** A succeeded run of that simulation. */
  run: RunView;
  geometryId: string;
  /** The preparation the run's mesh was made on, or null for the geometry's first. */
  preparationId: string | null;
  source?: ComparisonSource;
  onSignedOut: (problem: string) => void;
  /** Goes to where the simulation is run (Simulation control). */
  onRun?: () => void;
  /** Opens the case's page. */
  onOpenCase?: () => void;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });
  // The session's end is handed on as it is when a reply comes; a new function does not read again.
  const signedOut = useRef(onSignedOut);
  signedOut.current = onSignedOut;
  const runId = run.id;
  const succeeded = run.status === "succeeded";
  // The run's result is read once it has succeeded; its id and status say when to read again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the run object is new on every poll; its id and status are what change its files
  useEffect(() => {
    if (!succeeded) return;
    let current = true;
    setState({ kind: "loading" });
    void caseChecks(caseId).then(
      async (checks) => {
        if (!current) return;
        if (checks === null) return setState({ kind: "none" });
        try {
          const rows = await compare(checks, run, geometryId, preparationId, source, (problem) => signedOut.current(problem));
          if (current) setState({ kind: "ok", checks, rows });
        } catch (error) {
          // A file that could not be read or was damaged says so in its own words.
          const problem = error instanceof Error ? error.message : String(error);
          if (current) setState({ kind: "error", checks, problem });
        }
      },
      () => current && setState({ kind: "none" }),
    );
    return () => {
      current = false;
    };
  }, [caseId, runId, succeeded, geometryId, preparationId, source]);

  if (!succeeded || state.kind === "none") return null;
  return (
    <section className="case-comparison" aria-labelledby={`case-comparison-${runId}`}>
      <h3 className="case-comparison-title" id={`case-comparison-${runId}`}>
        <ClipboardList size={15} aria-hidden="true" />
        Compared with the reference of {caseId}
      </h3>
      {state.kind === "loading" && <Loading label="Reading the run's results for the comparison…" />}
      {state.kind === "error" && (
        <p className="form-problem" role="alert">
          The run's results could not be read for the comparison. {state.problem}
        </p>
      )}
      {state.kind === "ok" && (
        <>
          <p className="field-hint">{lead(run, state.checks)}</p>
          <div className="case-comparison-scroll">
            {/* A check's name on a line of its own above its numbers: the settings panel is too
                narrow for a name and three numbers side by side. */}
            <table className="frequency-table summary-table case-comparison-table" aria-label={`Compared with the reference of ${caseId}`}>
              <thead>
                <tr>
                  <th scope="col" className="case-comparison-number">
                    Reference value
                  </th>
                  <th scope="col" className="case-comparison-number">
                    {run.copiedFrom != null ? "Stored run" : "This run"}
                  </th>
                  <th scope="col" className="case-comparison-number">
                    Difference
                  </th>
                </tr>
              </thead>
              {state.rows.map((row, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a case's checks are a fixed list, in its own order
                <tbody key={index} className="case-comparison-check">
                  <tr>
                    <th scope="rowgroup" colSpan={3} className="case-comparison-name">
                      {row.name}
                    </th>
                  </tr>
                  <tr>
                    <td className="case-comparison-number">{row.reference}</td>
                    {row.problem ? (
                      <td colSpan={2} className="case-comparison-problem">
                        {row.found}
                      </td>
                    ) : (
                      <>
                        <td className="case-comparison-number case-comparison-found">
                          <Found text={row.found} />
                        </td>
                        <td className="case-comparison-number">{row.difference === "" ? "–" : row.difference}</td>
                      </>
                    )}
                  </tr>
                </tbody>
              ))}
            </table>
          </div>
        </>
      )}
      {(onRun !== undefined || onOpenCase !== undefined) && (
        <div className="case-comparison-actions">
          {onRun !== undefined && run.copiedFrom != null && (
            <button type="button" onClick={onRun}>
              <Play size={14} aria-hidden="true" />
              Run it yourself
            </button>
          )}
          {onOpenCase !== undefined && (
            <button type="button" className="link-button" onClick={onOpenCase}>
              <ExternalLink size={14} aria-hidden="true" />
              The case's page
            </button>
          )}
        </div>
      )}
    </section>
  );
}

/** "14.5 ksi (37 vertices)": the value and where it was read, each kept on one line. */
function Found({ text }: { text: string }) {
  const where = / \(([^()]*)\)$/.exec(text);
  if (where === null) return <span>{text}</span>;
  return (
    <>
      <span>{text.slice(0, where.index)}</span> <span>({where[1]})</span>
    </>
  );
}
