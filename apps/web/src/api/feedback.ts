// SPDX-License-Identifier: AGPL-3.0-or-later
// Where the Feedback command's note goes, and what goes with it (SPEC 13.3, 17.15, 22.1; M22.6a,
// ADR-346, ADR-323 reading 9). The capabilities' `feedback` is one of two kinds of target:
//
// - a path under `/api/x/`, a route of this site's own (SPEC 17.14): the note is sent there as
//   FeedbackNote and the site's answer shown;
// - any other address the workbench opens (`siteAddress`: https://, or a path of this site), this
//   repository's new-issue form by default: it is opened in a new tab with the note filled in as
//   the query parameter `body`, and the workbench sends nothing itself.
//
// What goes with the note is made here from two ids and what the browser says of itself, and of
// nothing else: no name, model, setup or result can reach it. Shapes: FeedbackNote and
// FeedbackResponse of capabilities.schema.json.

import { type FeedbackNote, type FeedbackResponse, validateFeedbackResponse } from "@clearfea/spec";
import { siteAddress } from "./address";
import { type ApiResult, siteRequest } from "./request";

/** The most characters a note may have, as FeedbackNote's `note` allows. */
export const NOTE_LIMIT = 4000;

/**
 * The longest address the workbench opens with a note in it. A browser takes far longer ones, but
 * the sites that read a note from an address do not: GitHub answers one past about 8,000
 * characters with an error page instead of its form.
 */
export const ADDRESS_LIMIT = 8000;

export type FeedbackTarget =
  /** A route of this site's own: the note is sent to it. */
  | { kind: "route"; path: string }
  /** An address opened in a new tab with the note in it; `host` is null for a path of this site. */
  | { kind: "open"; address: string; host: string | null }
  /** An address the workbench neither sends to nor opens. */
  | { kind: "none" };

/** A route of the site's own: under /api/x/, of plain segments, with no query or fragment. */
const ROUTE = /^\/api\/x\/[A-Za-z0-9_~-]+(?:[./][A-Za-z0-9_~-]+)*$/;

/** A GitHub repository's issues, with or without the list's own ending. */
const GITHUB_ISSUES = /^(\/[^/]+\/[^/]+\/issues)\/?$/;

/**
 * The target the capabilities' `feedback` names. An address of a GitHub repository's issues, which
 * is this repository's own default, is read as that repository's new-issue form, the one page of
 * it that takes a note from its address.
 */
export function feedbackTarget(feedback: string): FeedbackTarget {
  const trimmed = feedback.trim();
  if (ROUTE.test(trimmed)) return { kind: "route", path: trimmed };
  // A path of the API that is no such route (a slash at its end, a query, another prefix) is a
  // mistake in the site's answer, not a page with a form: the note is not put into a GET of it.
  if (/^\/api(\/|$)/i.test(trimmed)) return { kind: "none" };
  const address = siteAddress(trimmed);
  if (address === null) return { kind: "none" };
  if (address.startsWith("/")) return { kind: "open", address, host: null };
  const read = new URL(address);
  const issues = read.hostname === "github.com" ? GITHUB_ISSUES.exec(read.pathname)?.[1] : undefined;
  if (issues !== undefined) read.pathname = `${issues}/new`;
  return { kind: "open", address: read.toString(), host: read.host };
}

/** What the workbench knows of where the note is written: two ids, and nothing they name. */
export type FeedbackPlace = { projectId: string | null; runId: string | null; commit: string };

/** Everything that goes with a note, read now: the ids, the page, the browser and the window. */
export function feedbackDetails(place: FeedbackPlace): Omit<FeedbackNote, "note"> {
  return {
    ...(place.projectId === null ? {} : { projectId: place.projectId }),
    ...(place.runId === null ? {} : { runId: place.runId }),
    // The path alone: a query or a fragment may carry what a person typed.
    page: window.location.pathname.slice(0, 500),
    browser: navigator.userAgent.slice(0, 1000),
    window: { width: Math.max(0, Math.round(window.innerWidth)), height: Math.max(0, Math.round(window.innerHeight)) },
    commit: place.commit,
  };
}

/** One row of what goes with the note, as the dialog lists it and an opened form reads it. */
export type DetailRow = { label: string; value: string };

/** The details as rows, in the order they are shown and written; an id that is not there is left out. */
export function detailRows(details: Omit<FeedbackNote, "note">): DetailRow[] {
  return [
    ...(details.projectId === undefined ? [] : [{ label: "Project identifier", value: details.projectId }]),
    ...(details.runId === undefined ? [] : [{ label: "Run identifier", value: details.runId }]),
    { label: "Page", value: details.page },
    { label: "Browser", value: details.browser },
    { label: "Window size", value: `${details.window.width} × ${details.window.height} px` },
    { label: "ClearFEA commit", value: details.commit },
  ];
}

/** The note and its details as the one text an opened form is filled with. */
export function noteText(note: string, details: Omit<FeedbackNote, "note">): string {
  return `${note.trim()}\n\n---\n${detailRows(details)
    .map((row) => `${row.label}: ${row.value}`)
    .join("\n")}\n`;
}

/**
 * The address to open for a note: the target's, with the text as its `body`. Null where it would
 * be longer than a form's site reads (ADDRESS_LIMIT). A path of this site is opened as a whole
 * address of this origin: written again as a path, one whose dot segments leave two slashes at its
 * start (`/a/..//host/`) would be read as an address of another site.
 */
export function addressWithNote(target: Extract<FeedbackTarget, { kind: "open" }>, note: string, details: Omit<FeedbackNote, "note">): string | null {
  const read = new URL(target.address, window.location.origin);
  read.searchParams.set("body", noteText(note, details));
  const address = read.toString();
  return address.length > ADDRESS_LIMIT ? null : address;
}

/**
 * Sends the note to the site's own route. It goes as it is, whoever is signed in and whatever page
 * is open: a note changes nothing of a person's work, so an account held to reading (M22.2) and a
 * visitor on an example's page (M19.7b) may send one, and the route says whom it takes one from.
 */
export function sendFeedback(path: string, note: string, details: Omit<FeedbackNote, "note">): Promise<ApiResult<FeedbackResponse>> {
  const body: FeedbackNote = { note: note.trim(), ...details };
  return siteRequest("POST", path, validateFeedbackResponse, body);
}
