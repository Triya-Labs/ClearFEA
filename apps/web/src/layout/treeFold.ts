// SPDX-License-Identifier: AGPL-3.0-or-later
// Folding the model tree (M22.36, ADR-421, SPEC 13.1). Every row with rows under it folds. A long
// list of bodies stands in a row of its own that starts folded, so that Mesh, Supports, Loads and
// Runs stay in sight under an assembly. How each project's tree was left is kept in this browser.
//
// A folded row still shows, of what is under it, the row that is open and the rows the find field
// finds, so that neither is ever out of sight.

import { useCallback, useState } from "react";

/** The most bodies listed straight under Geometry: a longer list is a row of its own, folded. */
export const LONG_LIST = 10;

/** Where the browser keeps which rows are folded: by project, then by row; true is folded. */
export const TREE_KEY = "clearfea.tree";
/** The projects remembered: the ones folded or unfolded last. */
export const PROJECTS_KEPT = 40;

/** What folding needs to know of a row; the tree adds what it draws. */
export interface Foldable<Row> {
  id: string;
  /** The rows under it. */
  items?: readonly Row[];
  /** Whether it is folded until the person says otherwise. */
  startsFolded?: boolean;
}

/** A row's rows as they are drawn: all of them, or while it is folded the ones that must stay in sight. */
export function shownItems<Row extends Foldable<Row>>(row: Row, folded: boolean, inSight: (row: Row) => boolean): readonly Row[] {
  const items = row.items ?? [];
  return folded ? items.filter((item) => holds(item, inSight)) : items;
}

/** Whether a row, or one anywhere under it, is one that must stay in sight. */
function holds<Row extends Foldable<Row>>(row: Row, inSight: (row: Row) => boolean): boolean {
  return inSight(row) || (row.items ?? []).some((item) => holds(item, inSight));
}

type Folds = Readonly<Record<string, boolean>>;
const NONE: Folds = {};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Every project's folds as the browser keeps them, the ones changed last at the end. */
function stored(): [project: string, folds: Folds][] {
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(TREE_KEY) ?? "[]");
    if (!Array.isArray(kept)) return [];
    return kept.flatMap((entry: unknown): [string, Folds][] => {
      if (!Array.isArray(entry) || typeof entry[0] !== "string" || !isRecord(entry[1])) return [];
      const folds = Object.entries(entry[1]).filter((fold): fold is [string, boolean] => typeof fold[1] === "boolean");
      return [[entry[0], Object.fromEntries(folds)]];
    });
  } catch {
    return [];
  }
}

function foldsOf(project: string): Folds {
  return stored().find(([id]) => id === project)?.[1] ?? NONE;
}

function keep(project: string, folds: Folds): void {
  try {
    const others = stored().filter(([id]) => id !== project);
    window.localStorage.setItem(TREE_KEY, JSON.stringify([...others, [project, folds]].slice(-PROJECTS_KEPT)));
  } catch {
    // A browser that keeps nothing opens the tree as it starts next time.
  }
}

export interface Folding {
  isFolded: (row: { id: string; startsFolded?: boolean }) => boolean;
  fold: (id: string, folded: boolean) => void;
}

/** Which rows of a project's tree are folded, and the way to fold or unfold one. */
export function useFolds(project: string): Folding {
  const [state, setState] = useState(() => ({ project, folds: foldsOf(project) }));
  let { folds } = state;
  if (state.project !== project) {
    // Another project's tree: as it was left there.
    folds = foldsOf(project);
    setState({ project, folds });
  }
  const fold = useCallback(
    (id: string, folded: boolean) => {
      setState((was) => ({ project, folds: { ...(was.project === project ? was.folds : NONE), [id]: folded } }));
      // On top of what the browser holds now, which another tab may have changed.
      keep(project, { ...foldsOf(project), [id]: folded });
    },
    [project],
  );
  return { isFolded: (row) => folds[row.id] ?? row.startsFolded ?? false, fold };
}

