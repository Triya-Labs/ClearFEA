// SPDX-License-Identifier: AGPL-3.0-or-later
// The pictures of the user guide (SPEC 18.6, M19.14b, ADR-207): every picture docs/USER_GUIDE.md
// shows, by name, in the order the guide shows them. E-15 (e15-user-guide.e2e.ts) takes each one
// on every `make e2e`, into the run's folder under `guide/`, and over the committed one in
// docs/images/guide/ when CLEARFEA_WRITE_GUIDE=1. apps/web/test/guidePictures.test.ts holds this
// list, the guide's image links, the folder and the test's calls in step. Plain data: the unit
// test reads it without Playwright.

export const GUIDE_PICTURES = [
  "01-visitor-start-page",
  "02-start-here",
  "03-tour-geometry",
  "04-tour-material",
  "05-tour-load",
  "06-tour-run",
  "07-tour-result",
  "08-tour-report",
  "09-workbench",
  "10-selection",
  "11-confirm-unit",
  "12-mesh",
  "13-run-record",
  "14-reactions",
  "15-safety-factor",
  "16-cut-plane",
  "17-share",
  "18-usage",
  "19-keyboard-map",
] as const;

export type GuidePicture = (typeof GUIDE_PICTURES)[number];

/** The pictures' format: JPEG keeps the twenty screens of the guide small in the repository. */
export const GUIDE_PICTURE_TYPE = "jpg";
