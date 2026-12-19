// SPDX-License-Identifier: AGPL-3.0-or-later
// Feedback (SPEC 13.3 Tools / Help, 17.15 `feedback`, 22.1; M22.6a, ADR-323 reading 9, ADR-346).
// One dialog for every site: a note, and beside it everything that goes with it, shown before it
// goes. Where the capabilities' `feedback` is a path under /api/x/, the note is sent there and the
// site's answer shown; any other address, this repository's new-issue form by default, is opened
// in a new tab with the note filled in, and the workbench sends nothing itself. Nothing of the
// model goes either way: the dialog is given two ids and no more.

import type { Capabilities } from "@clearfea/spec";
import { validateFeedbackNote } from "@clearfea/spec";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetCapabilities } from "../src/api/capabilities";
import { ADDRESS_LIMIT, NOTE_LIMIT, addressWithNote, detailRows, feedbackDetails, feedbackTarget, noteText } from "../src/api/feedback";
import { siteRequest } from "../src/api/request";
import { WRITING_COMMANDS } from "../src/commands/held";
import { command } from "../src/commands/registry";
import { Feedback } from "../src/layout/Feedback";
import { holdWrites } from "../src/session/held";
import { Shell } from "./ribbonStates";

/** This repository's own answer: everything optional off, feedback to its own issues. */
const OPEN: Capabilities = {
  signIn: { providers: ["local"], challenge: null },
  access: "allowlist",
  quota: false,
  load: false,
  visitorExamples: true,
  publish: false,
  feedback: "https://github.com/Triya-Labs/ClearFEA/issues",
  links: {},
  commits: { workbench: "0a1b2c3d4e5f60718293a4b5c6d7e8f901234567" },
};

const ROUTE = "/api/x/feedback";
/** A site's own words, found nowhere in this repository. */
const SITE_WORDS = "Thank you. Your note is with the people who look after this site.";
const SITE_REFUSAL = "This site takes five notes an hour from one browser.";
const NOTE = "The mesh preview does not follow the unit system.";

type Sent = { method: string; path: string; body: unknown };

/** Answers the capabilities with `feedback` as given, and the site's route with `answer`; any other request is a test error. */
function serve(feedback: string | null, answer: () => Response = () => new Response(JSON.stringify({ message: SITE_WORDS }), { status: 200 })) {
  const sent: Sent[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      const method = init?.method ?? "GET";
      sent.push({ method, path, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
      if (path === "/api/capabilities") {
        return feedback === null ? new Response("{}", { status: 500 }) : new Response(JSON.stringify({ ...OPEN, feedback }), { status: 200 });
      }
      if (path === ROUTE && method === "POST") return answer();
      throw new Error(`Unexpected request: ${method} ${path}`);
    }),
  );
  return sent;
}

function opens() {
  const open = vi.fn();
  vi.stubGlobal("open", open);
  return open;
}

/** The dialog, with its target read. */
async function dialog(projectId: string | null = "prj_1", runId: string | null = "run_7") {
  const onClose = vi.fn();
  render(<Feedback projectId={projectId} runId={runId} onClose={onClose} />);
  const box = within(screen.getByRole("dialog", { name: "Feedback" }));
  await box.findByRole("region", { name: "Sent with your note" });
  return { box, onClose };
}

const type = (box: ReturnType<typeof within>, text: string) => fireEvent.change(box.getByLabelText("Your note"), { target: { value: text } });

/** The rows of "Sent with your note", as label and value. */
const rows = (box: ReturnType<typeof within>) =>
  within(box.getByRole("region", { name: "Sent with your note" }))
    .getAllByRole("row")
    .map((row) => [row.querySelector("th")?.textContent, row.querySelector("td")?.textContent]);

afterEach(() => {
  cleanup();
  forgetCapabilities();
  holdWrites(null);
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

describe("where the note goes", () => {
  it("reads a path under /api/x/ as a route of the site's own", () => {
    expect(feedbackTarget("/api/x/feedback")).toEqual({ kind: "route", path: "/api/x/feedback" });
    expect(feedbackTarget(" /api/x/notes/new ")).toEqual({ kind: "route", path: "/api/x/notes/new" });
  });

  it("reads this repository's issues, and any GitHub repository's, as the new-issue form", () => {
    expect(feedbackTarget(OPEN.feedback)).toEqual({ kind: "open", address: "https://github.com/Triya-Labs/ClearFEA/issues/new", host: "github.com" });
    expect(feedbackTarget("https://github.com/acme/fork/issues/")).toEqual({ kind: "open", address: "https://github.com/acme/fork/issues/new", host: "github.com" });
    // A form named outright, with what it already asks for, is opened as written.
    expect(feedbackTarget("https://github.com/acme/fork/issues/new?template=bug_report.yml")).toEqual({
      kind: "open",
      address: "https://github.com/acme/fork/issues/new?template=bug_report.yml",
      host: "github.com",
    });
  });

  it("opens any other https:// address or path of this site as written", () => {
    expect(feedbackTarget("https://example.org/contact")).toEqual({ kind: "open", address: "https://example.org/contact", host: "example.org" });
    expect(feedbackTarget("/feedback")).toEqual({ kind: "open", address: "/feedback", host: null });
  });

  // A path of the API that is not a route under the site's own prefix is no page with a form either.
  it.each(["/api/projects", "/api/x/feedback?to=elsewhere", "/api/x/../projects", "/api/x/feedback/", "/api/x/", "/API/x/feedback", "/api"])(
    "neither sends to nor opens the API path %j",
    (address) => {
      expect(feedbackTarget(address)).toEqual({ kind: "none" });
    },
  );

  it.each(["", "mailto:someone@example.org", "http://example.org/contact", "javascript:alert(1)", "//example.org/x", "https://name@example.org/x", "/\\example.org"])(
    "neither sends to nor opens %j",
    (address) => {
      expect(feedbackTarget(address)).toEqual({ kind: "none" });
    },
  );
});

describe("what goes with the note", () => {
  it("is the two ids, the page's path, the browser, the window's size and the workbench's commit, and no other field", () => {
    window.history.replaceState(null, "", "/app/p/prj_1?panel=secret#part");
    const details = feedbackDetails({ projectId: "prj_1", runId: "run_7", commit: "abc1234" });
    expect(details).toEqual({
      projectId: "prj_1",
      runId: "run_7",
      // The path alone, without the query or the fragment.
      page: "/app/p/prj_1",
      browser: navigator.userAgent,
      window: { width: window.innerWidth, height: window.innerHeight },
      commit: "abc1234",
    });
    // Every field that is sent, by name: a new one fails here and in the schema, which takes no other.
    const note = { note: NOTE, ...details };
    expect(Object.keys(note).sort()).toEqual(["browser", "commit", "note", "page", "projectId", "runId", "window"]);
    expect(validateFeedbackNote(note).ok).toBe(true);
    expect(validateFeedbackNote({ ...note, projectName: "Bracket for client A" }).ok).toBe(false);
    expect(validateFeedbackNote({ ...note, spec: {} }).ok).toBe(false);
  });

  it("leaves out an id that is not there", () => {
    const details = feedbackDetails({ projectId: null, runId: null, commit: "development" });
    expect("projectId" in details).toBe(false);
    expect("runId" in details).toBe(false);
    expect(validateFeedbackNote({ note: NOTE, ...details }).ok).toBe(true);
    expect(detailRows(details).map((row) => row.label)).toEqual(["Page", "Browser", "Window size", "ClearFEA commit"]);
  });

  it("is listed in the dialog before anything goes, row for row what is sent", async () => {
    window.history.replaceState(null, "", "/app/p/prj_1");
    const sent = serve(ROUTE);
    const { box } = await dialog();
    expect(rows(box)).toEqual([
      ["Project identifier", "prj_1"],
      ["Run identifier", "run_7"],
      ["Page", "/app/p/prj_1"],
      ["Browser", navigator.userAgent],
      ["Window size", `${window.innerWidth} × ${window.innerHeight} px`],
      ["ClearFEA commit", OPEN.commits.workbench],
    ]);
    expect(box.getByText("Nothing else goes with it: no name of a project or file, no geometry, setup or result.")).toBeTruthy();
    // Only the capabilities were asked so far.
    expect(sent.map((request) => request.path)).toEqual(["/api/capabilities"]);
  });
});

describe("a site whose capabilities name a route of its own", () => {
  it("sends the note and the listed details there, and shows the site's answer as plain text", async () => {
    window.history.replaceState(null, "", "/app/p/prj_1");
    const sent = serve(ROUTE, () => new Response(JSON.stringify({ message: `${SITE_WORDS}\n<b>https://example.org</b>` }), { status: 200 }));
    const open = opens();
    const { box, onClose } = await dialog();
    const send = box.getByRole("button", { name: "Send" }) as HTMLButtonElement;
    // Nothing to send until something is written.
    expect(send.disabled).toBe(true);
    type(box, `  ${NOTE}  `);
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    const answer = await box.findByRole("status");
    expect(answer.textContent).toBe(`${SITE_WORDS}\n<b>https://example.org</b>`);
    // Shown as text: no markup and no link is made of the site's words.
    expect(answer.querySelector("b, a")).toBeNull();
    const posted = sent.filter((request) => request.method === "POST");
    expect(posted).toHaveLength(1);
    expect(posted[0]?.path).toBe(ROUTE);
    expect(posted[0]?.body).toEqual({
      note: NOTE,
      projectId: "prj_1",
      runId: "run_7",
      page: "/app/p/prj_1",
      browser: navigator.userAgent,
      window: { width: window.innerWidth, height: window.innerHeight },
      commit: OPEN.commits.workbench,
    });
    expect(validateFeedbackNote(posted[0]?.body).ok).toBe(true);
    // Nothing is opened for a route.
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(box.getByRole("button", { name: "Done" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows a refusal in the site's words, with the time to try again, and keeps the note", async () => {
    const retryAt = new Date(Date.now() + 30 * 60_000).toISOString();
    serve(ROUTE, () => new Response(JSON.stringify({ error: SITE_REFUSAL, retryAt }), { status: 429 }));
    const { box } = await dialog();
    type(box, NOTE);
    fireEvent.click(box.getByRole("button", { name: "Send" }));
    expect((await box.findByRole("alert")).textContent).toBe(SITE_REFUSAL);
    expect(box.getByText(/^Try again from /)).toBeTruthy();
    expect((box.getByLabelText("Your note") as HTMLTextAreaElement).value).toBe(NOTE);
    expect((box.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("sends it for an account held to reading and from an example's page, which answer other writes in the page", async () => {
    // The request layer answers a held account's writes itself (M22.2), and an example's page its own (M19.7b).
    holdWrites("Your account is on the waiting list.");
    window.history.replaceState(null, "", "/app/s/plate-with-hole");
    const sent = serve(ROUTE);
    const { box } = await dialog("plate-with-hole", null);
    type(box, NOTE);
    fireEvent.click(box.getByRole("button", { name: "Send" }));
    expect((await box.findByRole("status")).textContent).toBe(SITE_WORDS);
    expect(sent.filter((request) => request.method === "POST").map((request) => request.path)).toEqual([ROUTE]);
  });

  it("goes round the hold and the read-only page for a route of the site's own only", async () => {
    const sent = serve(ROUTE);
    holdWrites("Your account is on the waiting list.");
    const refused = await siteRequest("DELETE", "/api/projects/prj_1", null, {});
    expect(refused).toEqual({ kind: "error", problem: "/api/projects/prj_1 is not a route of this site's own." });
    expect(sent).toEqual([]);
  });

  it("is no command that writes: it stays pressable for an account held to reading", () => {
    expect(WRITING_COMMANDS.has("tools.feedback")).toBe(false);
  });
});

describe("any other address", () => {
  it("with the open default opens this repository's new-issue form with the note in it, and sends nothing", async () => {
    window.history.replaceState(null, "", "/app/p/prj_1");
    const sent = serve(OPEN.feedback);
    const open = opens();
    const { box } = await dialog();
    expect(box.getByText(/Open the form opens one on github\.com in a new tab/).textContent).toContain("Nothing is sent from here");
    type(box, NOTE);
    fireEvent.click(box.getByRole("button", { name: "Open the form" }));
    expect(open).toHaveBeenCalledTimes(1);
    const [address, tab, features] = open.mock.calls[0] as [string, string, string];
    expect(tab).toBe("_blank");
    expect(features).toBe("noopener,noreferrer");
    const read = new URL(address);
    expect(`${read.origin}${read.pathname}`).toBe("https://github.com/Triya-Labs/ClearFEA/issues/new");
    expect([...read.searchParams.keys()]).toEqual(["body"]);
    expect(read.searchParams.get("body")).toBe(
      [
        NOTE,
        "",
        "---",
        "Project identifier: prj_1",
        "Run identifier: run_7",
        "Page: /app/p/prj_1",
        `Browser: ${navigator.userAgent}`,
        `Window size: ${window.innerWidth} × ${window.innerHeight} px`,
        `ClearFEA commit: ${OPEN.commits.workbench}`,
        "",
      ].join("\n"),
    );
    // The workbench itself sent nothing: its one request read the capabilities.
    expect(sent.map((request) => `${request.method} ${request.path}`)).toEqual(["GET /api/capabilities"]);
    // The same address stays as a link, for a browser that stopped the new tab.
    expect(box.getByRole("link", { name: "open the form" }).getAttribute("href")).toBe(address);
  });

  it("keeps what a site's own address already asks for, and opens a path of this site as a path", async () => {
    const details = feedbackDetails({ projectId: null, runId: null, commit: "development" });
    const other = feedbackTarget("https://example.org/contact?topic=clearfea");
    const own = feedbackTarget("/feedback");
    if (other.kind !== "open" || own.kind !== "open") throw new Error("both are opened");
    const far = new URL(addressWithNote(other, NOTE, details) ?? "");
    expect(far.searchParams.get("topic")).toBe("clearfea");
    expect(far.searchParams.get("body")).toBe(noteText(NOTE, details));
    const near = addressWithNote(own, NOTE, details) ?? "";
    expect(near.startsWith(`${window.location.origin}/feedback?body=`)).toBe(true);
    // A path whose dot segments leave two slashes at its start is still a page of this site.
    for (const path of ["/a/..//example.org/x", "/a/..\\\\example.org/x", "/./\\example.org", "/%2e%2e//example.org", "/.//"]) {
      const target = feedbackTarget(path);
      if (target.kind !== "open") throw new Error(`${path} is opened`);
      expect(target.host).toBeNull();
      expect(new URL(addressWithNote(target, NOTE, details) ?? "").origin).toBe(window.location.origin);
    }
    serve("/feedback");
    const { box } = await dialog();
    expect(box.getByText(/Open the form opens one on a page of this site in a new tab/)).toBeTruthy();
  });

  it("says so, and opens nothing, where the note would make the address longer than a form's site reads", async () => {
    serve(OPEN.feedback);
    const open = opens();
    const { box } = await dialog();
    type(box, "é".repeat(NOTE_LIMIT));
    expect(box.getByRole("alert").textContent).toContain("The note is too long to be filled into the form's address.");
    expect((box.getByRole("button", { name: "Open the form" }) as HTMLButtonElement).disabled).toBe(true);
    const target = feedbackTarget(OPEN.feedback);
    if (target.kind !== "open") throw new Error("opened");
    const details = feedbackDetails({ projectId: null, runId: null, commit: "development" });
    expect(addressWithNote(target, "é".repeat(NOTE_LIMIT), details)).toBeNull();
    expect((addressWithNote(target, "a".repeat(NOTE_LIMIT), details) ?? "").length).toBeLessThanOrEqual(ADDRESS_LIMIT);
    expect(open).not.toHaveBeenCalled();
  });

  it("says so where the address is one the workbench does not open", async () => {
    serve("mailto:someone@example.org");
    const open = opens();
    const { box } = await dialog();
    expect(box.getByRole("alert").textContent).toContain("This site's feedback address is not one the workbench opens");
    type(box, NOTE);
    expect((box.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
    expect(open).not.toHaveBeenCalled();
  });

  it("says so where the capabilities did not answer", async () => {
    serve(null);
    render(<Feedback projectId="prj_1" runId={null} onClose={() => {}} />);
    const box = within(screen.getByRole("dialog", { name: "Feedback" }));
    expect((await box.findByRole("alert")).textContent).toBe("This site did not say where its feedback goes. Close this, and try again in a minute.");
    type(box, NOTE);
    expect((box.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("the dialog", () => {
  it("is shut by Esc, Cancel and the close button", async () => {
    serve(OPEN.feedback);
    const { box, onClose } = await dialog();
    fireEvent.keyDown(box.getByLabelText("Your note"), { key: "Escape" });
    fireEvent.click(box.getByRole("button", { name: "Cancel" }));
    fireEvent.click(box.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("is opened by the Tools tab's Feedback, in every workspace and both modes", async () => {
    const entry = command("tools.feedback");
    expect(entry.kind).toBe("action");
    expect(entry.level).toBe(1);
    const onFeedback = vi.fn();
    render(<Shell workspace="prepare" shown={{ onFeedback }} result={null} />);
    fireEvent.click(screen.getByRole("tab", { name: "Tools" }));
    const button = await screen.findByRole("button", { name: "Feedback" });
    expect((button as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(button);
    await waitFor(() => expect(onFeedback).toHaveBeenCalledTimes(1));
  });
});
