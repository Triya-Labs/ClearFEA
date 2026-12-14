// SPDX-License-Identifier: AGPL-3.0-or-later
// The layout of SPEC 13.1 (M19.2c), region by region: the Messages pane's list, the pop of new
// messages, the status bar's words, the title bar's menus. The workbench itself is tested in
// Setup.test.tsx ("the layout of SPEC 13.1").

import type { ProjectJob, SessionUser } from "@clearfea/spec";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Message, countsOf, countText, messagesOf, newMessages, severityName, warnedRows } from "../src/layout/messages";
import { MessagePop, POP_MS, usePoppedMessages } from "../src/layout/Dock";
import { initials, UserMenu } from "../src/layout/HeaderMenus";
import { Menu } from "../src/layout/Menu";
import { engineText, selectionText } from "../src/layout/StatusBar";
import type { ItemStatus } from "../src/setup/spec";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function job(over: Partial<ProjectJob>): ProjectJob {
  return {
    id: "j1",
    type: "mesh",
    status: "running",
    stage: null,
    label: "bracket.step",
    geometryId: "g1",
    simulationId: null,
    runId: null,
    failureMessage: null,
    createdAt: "2026-12-10T10:00:00.000Z",
    finishedAt: null,
    ...over,
  };
}

const NAMES: Record<string, string> = { materials: "Materials", "fixed-1": "Base" };
const objectOf = (item: string) => NAMES[item] ?? item;

describe("the Messages pane's list (SPEC 13.1)", () => {
  it("takes the pre-run checks that name a node, an error where the tree marks one and a warning otherwise", () => {
    const statuses = new Map<string, ItemStatus>([
      ["materials", { mark: "incomplete", notes: [] }],
      ["fixed-1", { mark: "error", notes: [] }],
    ]);
    const messages = messagesOf({
      blockers: [
        { message: "There is no material.", item: "materials" },
        { message: "Wait until all changes are saved.", item: null },
        { message: "Base holds a face that is gone.", item: "fixed-1" },
      ],
      statuses,
      jobs: [],
      objectOf,
    });
    expect(messages.map(({ severity, text, source, object, target }) => ({ severity, text, source, object, target }))).toEqual([
      { severity: "error", text: "Base holds a face that is gone.", source: "Pre-run check", object: "Base", target: { kind: "item", item: "fixed-1" } },
      { severity: "warning", text: "There is no material.", source: "Pre-run check", object: "Materials", target: { kind: "item", item: "materials" } },
    ]);
  });

  it("takes the geometry check's note on faces left out as info that points at Check geometry (M20.38)", () => {
    const note = "1 face of the file belongs to no solid: open surface beside the solids, left out of the model at import.";
    const messages = messagesOf({
      blockers: [{ message: "There is no material.", item: "materials" }],
      statuses: new Map(),
      jobs: [],
      objectOf: (item) => (item === "check" ? "Check geometry" : objectOf(item)),
      geometryNotes: [{ id: "g1:first:loose", text: note, item: "check" }],
    });
    expect(messages.map(({ id, severity, text, source, object, target }) => ({ id, severity, text, source, object, target }))).toEqual([
      { id: "check:materials:There is no material.", severity: "warning", text: "There is no material.", source: "Pre-run check", object: "Materials", target: { kind: "item", item: "materials" } },
      { id: "geometry:g1:first:loose", severity: "info", text: note, source: "Geometry check", object: "Check geometry", target: { kind: "item", item: "check" } },
    ]);
    // A note is no warning: no tree row is outlined for it.
    expect([...warnedRows(messages, null)]).toEqual(["materials"]);
  });

  it("takes the jobs that failed, stopped at their limit or were cancelled, and no other", () => {
    const failed = job({ id: "a", type: "import", status: "failed", failureMessage: "The file is not a STEP file." });
    const stopped = job({ id: "b", type: "solve", status: "stopped_at_limit", label: "Static, run 2" });
    const cancelled = job({ id: "c", type: "solve", status: "cancelled", label: "Static, run 3" });
    const others = (["queued", "claimed", "running", "succeeded"] as const).map((status, i) => job({ id: `o${i}`, status }));
    const messages = messagesOf({ blockers: [], statuses: new Map(), jobs: [cancelled, ...others, stopped, failed], objectOf });
    expect(messages.map((m) => [m.severity, m.text, m.source, m.object])).toEqual([
      ["error", 'Import "bracket.step" failed. The file is not a STEP file.', "Import", "bracket.step"],
      ["warning", 'Run "Static, run 2" was stopped at its limit.', "Run", "Static, run 2"],
      ["info", 'Run "Static, run 3" was cancelled.', "Run", "Static, run 3"],
    ]);
    expect(messages[0]?.target).toEqual({ kind: "job", job: failed });
  });

  it("counts each kind and says the counts in words", () => {
    const messages = messagesOf({
      blockers: [
        { message: "a", item: "materials" },
        { message: "b", item: "loads" },
      ],
      statuses: new Map(),
      jobs: [job({ status: "failed" }), job({ id: "j2", status: "cancelled" })],
      objectOf,
    });
    expect(countsOf(messages)).toEqual({ error: 1, warning: 2, info: 1 });
    expect(countText(countsOf(messages))).toBe("1 error, 2 warnings, 1 info");
    expect(countText({ error: 0, warning: 1, info: 0 })).toBe("1 warning");
    expect(countText({ error: 0, warning: 0, info: 0 })).toBe("No messages");
    expect(["error", "warning", "info"].map((s) => severityName(s as Message["severity"]))).toEqual(["Errors", "Warnings", "Info"]);
  });

  it("keeps a message's id while the message stays, so only a new one is new", () => {
    const first = messagesOf({ blockers: [], statuses: new Map(), jobs: [job({ status: "failed" })], objectOf });
    const again = messagesOf({ blockers: [], statuses: new Map(), jobs: [job({ status: "failed" }), job({ id: "j2", status: "cancelled" })], objectOf });
    expect(newMessages(new Set(first.map((m) => m.id)), again).map((m) => m.text)).toEqual(['Mesh "bracket.step" was cancelled.']);
  });
});

/** Draws the pop as the workbench does, for a list the test changes. */
function Popping({ messages, ready }: { messages: Message[]; ready: boolean }) {
  const pop = usePoppedMessages(messages, ready);
  return <MessagePop messages={pop.popped} onGoTo={() => {}} onShowAll={() => {}} onClose={pop.dismiss} />;
}

describe("new messages pop for 5 s, then fold into the count (SPEC 13.1)", () => {
  const listOf = (jobs: ProjectJob[], blockers: { message: string; item: string }[] = []) =>
    messagesOf({ blockers, statuses: new Map(), jobs, objectOf });

  it("pops a job's new message, not what was there when the list was first read, and takes it down after 5 s", () => {
    vi.useFakeTimers();
    const before = listOf([job({ status: "failed" })]);
    const { rerender } = render(<Popping messages={[]} ready={false} />);
    rerender(<Popping messages={before} ready />);
    expect(screen.queryByRole("status", { name: "New messages" })).toBeNull();
    const after = listOf([job({ status: "failed" }), job({ id: "j2", type: "solve", status: "cancelled", label: "Static, run 1" })]);
    rerender(<Popping messages={after} ready />);
    const pop = screen.getByRole("status", { name: "New messages" });
    expect(within(pop).getByText('Run "Static, run 1" was cancelled.')).toBeTruthy();
    expect(within(pop).queryByText(/bracket\.step/)).toBeNull();
    act(() => vi.advanceTimersByTime(POP_MS - 1));
    expect(screen.getByRole("status", { name: "New messages" })).toBeTruthy();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByRole("status", { name: "New messages" })).toBeNull();
    // The same list again pops nothing.
    rerender(<Popping messages={[...after]} ready />);
    expect(screen.queryByRole("status", { name: "New messages" })).toBeNull();
  });

  it("does not pop a pre-run check, which follows the user's own edits", () => {
    const { rerender } = render(<Popping messages={listOf([])} ready />);
    rerender(<Popping messages={listOf([], [{ message: "There is no material.", item: "materials" }])} ready />);
    expect(screen.queryByRole("status", { name: "New messages" })).toBeNull();
  });

  it("closes at once when closed", () => {
    const { rerender } = render(<Popping messages={listOf([])} ready />);
    rerender(<Popping messages={listOf([job({ status: "failed" })])} ready />);
    fireEvent.click(screen.getByRole("button", { name: "Close the new messages" }));
    expect(screen.queryByRole("status", { name: "New messages" })).toBeNull();
  });
});

describe("the status bar's words (SPEC 13.1)", () => {
  it("says what is selected", () => {
    expect(selectionText(0, 0)).toBe("Nothing selected");
    expect(selectionText(1, 0)).toBe("Selected: 1 face");
    expect(selectionText(0, 2)).toBe("Selected: 2 edges");
    expect(selectionText(3, 1)).toBe("Selected: 3 faces and 1 edge");
  });

  it("gives the engine versions of the run open, or of the newest run that recorded them", () => {
    const known = { software: { clearfea: "0.1.0", deckFormat: 3, calculix: "2.21", gmsh: "4.15.2", occt: "7.9.0" } };
    const cancelled = { software: { clearfea: null, deckFormat: null, calculix: null, gmsh: null, occt: null } };
    expect(engineText(known, [known])).toBe("CalculiX 2.21 · Gmsh 4.15.2");
    expect(engineText(cancelled, [cancelled, known])).toBe("CalculiX 2.21 · Gmsh 4.15.2");
    expect(engineText({ software: { ...cancelled.software, gmsh: "4.15.2" } }, [])).toBe("CalculiX not recorded · Gmsh 4.15.2");
    expect(engineText(null, [])).toBeNull();
    expect(engineText(cancelled, [cancelled])).toBeNull();
  });
});

describe("the title bar's menus (SPEC 13.1)", () => {
  const user: SessionUser = { id: "a", login: "alice", name: "Alice (test user)", admin: false, standing: "active" };

  it("draws the user's initials from the first letters of the name", () => {
    expect(initials("Alice (test user)")).toBe("AT");
    expect(initials("Bob")).toBe("B");
    expect(initials("  ")).toBe("?");
    expect(initials("élodie martin")).toBe("ÉM");
  });

  it("offers Admin in the user menu to the admin only", () => {
    const calls = { profile: vi.fn(), usage: vi.fn(), admin: vi.fn(), out: vi.fn() };
    const { rerender } = render(<UserMenu user={user} onProfile={calls.profile} onUsage={calls.usage} onSignOut={calls.out} />);
    const button = screen.getByRole("button", { name: "User menu" });
    expect(button.getAttribute("title")).toBe("Signed in as Alice (test user)");
    expect(button.textContent).toBe("AT");
    fireEvent.click(button);
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Profile", "Usage", "Sign out"]);
    expect(screen.getByRole("menu", { name: "User menu" }).textContent).toContain("Signed in as Alice (test user)");
    fireEvent.click(screen.getByRole("menuitem", { name: "Usage" }));
    expect(calls.usage).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
    rerender(<UserMenu user={{ ...user, admin: true }} onProfile={calls.profile} onUsage={calls.usage} onAdmin={calls.admin} onSignOut={calls.out} />);
    fireEvent.click(button);
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Profile", "Usage", "Admin", "Sign out"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Admin" }));
    expect(calls.admin).toHaveBeenCalledTimes(1);
  });

  it("is worked by the keyboard: the down arrow opens it, the arrows, Home and End move, Escape and Tab close it", () => {
    const chosen = vi.fn();
    render(
      <>
        <Menu
          label="Things"
          button="Things"
          entries={[
            { kind: "item", label: "One", onSelect: () => chosen("one") },
            { kind: "separator" },
            { kind: "item", label: "Two", unavailable: true, title: "Two. Not available yet." },
            { kind: "item", label: "Three", onSelect: () => chosen("three") },
          ]}
        />
        <p>Elsewhere</p>
      </>,
    );
    const button = screen.getByRole("button", { name: "Things" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    fireEvent.keyDown(button, { key: "ArrowDown" });
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const focused = () => document.activeElement?.textContent;
    expect(focused()).toBe("One");
    fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
    expect(focused()).toBe("Two");
    fireEvent.keyDown(document.activeElement as Element, { key: "End" });
    expect(focused()).toBe("Three");
    fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
    expect(focused()).toBe("One");
    fireEvent.keyDown(document.activeElement as Element, { key: "ArrowUp" });
    expect(focused()).toBe("Three");
    fireEvent.keyDown(document.activeElement as Element, { key: "Home" });
    expect(focused()).toBe("One");
    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(button);
    // Tab closes it, and so does a press outside.
    fireEvent.click(button);
    fireEvent.keyDown(document.activeElement as Element, { key: "Tab" });
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(button);
    fireEvent.mouseDown(screen.getByText("Elsewhere"));
    expect(screen.queryByRole("menu")).toBeNull();
    // An item not available yet starts nothing; another starts its command and closes the menu.
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("menuitem", { name: "Two" }));
    expect(chosen).not.toHaveBeenCalled();
    expect(screen.getByRole("menu", { name: "Things" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Three" }));
    expect(chosen).toHaveBeenCalledWith("three");
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
