// SPDX-License-Identifier: AGPL-3.0-or-later
// The checks of each verification case and acceptance case (SPEC 19.6 "Compare", M21.6,
// ADR-320), which a user's own run of a copied case is compared with: verification/case-checks.json,
// written from every case.yaml by `python -m harness.case_checks` and held equal to them by
// verification/harness/tests/test_case_checks.py. Each check is as the verification harness holds
// it after reading case.yaml: the reference value in SI units with the unit it was entered in, a
// box in metres, a coordinate system's axes and origin, and the box in metres of each face it names
// with the slack a face's box is matched to. As each case's write-up (caseTexts.ts), the build
// takes the file in as a chunk of its own, read when a comparison is first shown, so the checks
// are those of the web app's own commit; the server holds each case's stored run.

export type Vec3 = readonly [number, number, number];

/** An axis-aligned box in metres. */
export type CaseBox = { min: Vec3; max: Vec3 };

/** A coordinate system's axes (x, y and z as rows) and origin in metres, as the harness resolves it. */
export type CaseFrame = { kind: "cartesian" | "cylindrical"; axes: readonly [Vec3, Vec3, Vec3]; origin: Vec3 };

/** One check of a case (verification/README.md): a quantity read on a named face (inside a box),
 * at the mesh nodes inside a box, as a support's reaction, a load's heat flow or a mode's frequency. */
export type CaseCheck = {
  name: string;
  /** A quantity of the harness, such as vonMises, displacement.x, reaction.y or frequency. */
  quantity: string;
  /** The quantity's units.json kind. */
  kind: string;
  /** In the SI unit of `kind`. */
  reference: number;
  /** The unit the reference was entered in, which the comparison shows values in. */
  unit: string;
  face?: string;
  box?: CaseBox;
  inside?: boolean;
  support?: string;
  load?: string;
  mode?: number;
  /** A frequency's difference is measured against this mode's frequency (a rigid-body mode near zero). */
  relativeTo?: number;
  /** The load case or combination whose results the check reads, by its id in the case's setup. */
  set?: string;
  components?: CaseFrame;
};

/** A case's checks, with what names its faces on a geometry. */
export type CaseChecks = {
  id: string;
  title: string;
  /** How far, in metres, a face's bounding box may be from the box that names it. */
  faceSlack: number;
  /** Slack on a check's box, in metres, so that a vertex on a bound is inside. */
  boxSlack: number;
  /** Each face a check names, by its bounding box. */
  faces: Record<string, CaseBox>;
  checks: CaseCheck[];
};

/** The file's shape version this web app reads (harness/case_checks.py, VERSION). */
export const CASE_CHECKS_VERSION = 1;

const files = import.meta.glob<unknown>("../../../../verification/case-checks.json", { import: "default" });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isVec3(value: unknown): value is Vec3 {
  return Array.isArray(value) && value.length === 3 && value.every((c) => typeof c === "number" && Number.isFinite(c));
}

function isBox(value: unknown): value is CaseBox {
  return isRecord(value) && isVec3(value.min) && isVec3(value.max);
}

function isFrame(value: unknown): value is CaseFrame {
  return (
    isRecord(value) &&
    (value.kind === "cartesian" || value.kind === "cylindrical") &&
    Array.isArray(value.axes) &&
    value.axes.length === 3 &&
    value.axes.every(isVec3) &&
    isVec3(value.origin)
  );
}

const optionalText = (value: unknown) => value === undefined || typeof value === "string";
const optionalMode = (value: unknown) => value === undefined || (typeof value === "number" && Number.isInteger(value) && value >= 1);

function isCheck(value: unknown): value is CaseCheck {
  return (
    isRecord(value) &&
    typeof value.name === "string" &&
    typeof value.quantity === "string" &&
    typeof value.kind === "string" &&
    typeof value.reference === "number" &&
    Number.isFinite(value.reference) &&
    typeof value.unit === "string" &&
    optionalText(value.face) &&
    (value.box === undefined || isBox(value.box)) &&
    (value.inside === undefined || typeof value.inside === "boolean") &&
    optionalText(value.support) &&
    optionalText(value.load) &&
    optionalMode(value.mode) &&
    optionalMode(value.relativeTo) &&
    optionalText(value.set) &&
    (value.components === undefined || isFrame(value.components))
  );
}

/**
 * The checks of case `id` in the file's document, or null when it has none for that id or is not
 * of the shape this web app reads. A check whose quantity this web app cannot read is caught when
 * it is compared, and said there.
 */
export function readCaseChecks(document: unknown, id: string): CaseChecks | null {
  if (!isRecord(document) || document.version !== CASE_CHECKS_VERSION || !isRecord(document.cases)) return null;
  const boxSlack = document.boxSlack;
  const entry = Object.hasOwn(document.cases, id) ? document.cases[id] : undefined;
  if (typeof boxSlack !== "number" || !isRecord(entry)) return null;
  const { title, faceSlack, faces, checks } = entry;
  if (typeof title !== "string" || typeof faceSlack !== "number" || !isRecord(faces) || !Array.isArray(checks)) return null;
  if (!Object.values(faces).every(isBox) || !checks.every(isCheck)) return null;
  return { id, title, faceSlack, boxSlack, faces: faces as Record<string, CaseBox>, checks };
}

/** Case `id`'s checks as this web app's commit holds them, or null when it has none for that id. */
export async function caseChecks(id: string): Promise<CaseChecks | null> {
  const load = Object.values(files)[0];
  return load === undefined ? null : readCaseChecks(await load(), id);
}
