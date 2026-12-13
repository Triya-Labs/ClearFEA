// SPDX-License-Identifier: AGPL-3.0-or-later
// The shown geometry's preparations and the open simulation's mapping reports (M20.10b), loaded
// for the tree, the history, the "outdated" mark and the mapping report's dialog. Both are read
// again when `refresh` changes: after a preparation is made, named or made current, and after a
// report is accepted or kept.

import type { MappingReportView, PreparationListResponse, PreparationView } from "@clearfea/spec";
import { useCallback, useEffect, useState } from "react";
import { listMappingReports } from "../api/mappings";
import { bodyLabels } from "@clearfea/spec";
import { fetchPreparationTopology, listPreparations } from "../api/preparations";
import type { ApiResult } from "../api/request";
import { type SuppressedBody, suppressedLabel } from "./prepSteps";

const NONE: readonly PreparationView[] = [];
const NO_REPORTS: readonly MappingReportView[] = [];

/** The geometry's preparations, first to last; none while they load, or for no geometry. */
export function usePreparations(geometryId: string | null, refresh: number, onSignedOut: (problem: string) => void) {
  const [state, setState] = useState<{ geometryId: string; preparations: readonly PreparationView[] } | null>(null);
  useEffect(() => {
    if (geometryId === null) return;
    void refresh;
    let current = true;
    void listPreparations(geometryId).then((result) => {
      if (!current) return;
      if (result.kind === "signedOut") onSignedOut(result.problem);
      // A failed read leaves the list as it was: the tree and the history then show what they had.
      if (result.kind === "ok") setState({ geometryId, preparations: result.value.preparations });
    });
    return () => {
      current = false;
    };
  }, [geometryId, refresh, onSignedOut]);
  /** Takes a list a write answered with (make current, name), without reading it again. */
  const take = useCallback(
    (answer: ApiResult<PreparationListResponse>) => {
      if (answer.kind === "ok" && geometryId !== null) setState({ geometryId, preparations: answer.value.preparations });
    },
    [geometryId],
  );
  const preparations = state !== null && state.geometryId === geometryId ? state.preparations : NONE;
  return { preparations, take };
}

/** The simulation's mapping reports, newest first, with their counts; none while they load. */
export function useMappingReports(simulationId: string | null, refresh: number, onSignedOut: (problem: string) => void) {
  const [state, setState] = useState<{ simulationId: string; reports: readonly MappingReportView[] } | null>(null);
  useEffect(() => {
    if (simulationId === null) return;
    void refresh;
    let current = true;
    void listMappingReports(simulationId).then((result) => {
      if (!current) return;
      if (result.kind === "signedOut") onSignedOut(result.problem);
      if (result.kind === "ok") setState({ simulationId, reports: result.value.reports });
    });
    return () => {
      current = false;
    };
  }, [simulationId, refresh, onSignedOut]);
  return state !== null && state.simulationId === simulationId ? state.reports : NO_REPORTS;
}

/**
 * What each suppressed body is called (M20.10c, M20.28): its name in the preparation it was
 * suppressed from, whose topology is read once for each such preparation, with that preparation
 * beside it (`suppressedLabel`); "Body <tag>" until it is read, or when that preparation is not listed.
 */
export function useSuppressedLabels(
  geometryId: string | null,
  bodies: readonly SuppressedBody[],
  preparations: readonly PreparationView[],
  onSignedOut: (problem: string) => void,
): ReadonlyMap<string, string> {
  const sources = [...new Set(bodies.flatMap((b) => (b.from === null ? [] : [b.from])))].sort();
  const sourcesKey = sources.join(",");
  const [read, setRead] = useState<{ geometryId: string; labels: ReadonlyMap<string, ReadonlyMap<number, string>> } | null>(null);
  useEffect(() => {
    if (geometryId === null || sourcesKey === "") return;
    let current = true;
    const ids = sourcesKey.split(",");
    void Promise.all(ids.map((id) => fetchPreparationTopology(geometryId, id))).then((answers) => {
      if (!current) return;
      const labels = new Map<string, ReadonlyMap<number, string>>();
      answers.forEach((answer, k) => {
        if (answer.kind === "signedOut") onSignedOut(answer.problem);
        if (answer.kind === "ok") labels.set(ids[k] as string, bodyLabels(answer.value));
      });
      setRead({ geometryId, labels });
    });
    return () => {
      current = false;
    };
  }, [geometryId, sourcesKey, onSignedOut]);
  const known = read !== null && read.geometryId === geometryId ? read.labels : null;
  return new Map(
    bodies.map((b) => {
      const name = (b.from === null ? undefined : known?.get(b.from)?.get(b.tag)) ?? `Body ${b.tag}`;
      return [b.item, suppressedLabel(name, preparations.find((p) => p.id === b.from) ?? null)] as const;
    }),
  );
}
