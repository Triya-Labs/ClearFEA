// SPDX-License-Identifier: AGPL-3.0-or-later
import type { GeometryView } from "@clearfea/spec";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GeometryPanel } from "../src/geometry/GeometryPanel";
import { checkStep } from "../src/geometry/stepCheck";
import type { StepWorkerReply } from "../src/geometry/stepWorker";
import { ToastProvider } from "../src/ui/Toasts";
import { drag } from "./drops";
import { rowValue } from "./rows";

// The browser's STEP reader runs in a web worker, which jsdom lacks; each test says what it read.
vi.mock("../src/geometry/stepCheck", () => ({
  checkStep: vi.fn(async (): Promise<StepWorkerReply> => ({ kind: "unavailable", why: "no workers in jsdom" })),
}));

type Reply = { status: number; body?: unknown };

function geometry(overrides: Partial<GeometryView> = {}): GeometryView {
  return {
    id: "g1",
    name: "bracket.step",
    sizeBytes: 1000,
    status: "unconfirmed",
    problem: null,
    declaredUnit: "SI_UNIT(.MILLI.,.METRE.)",
    detectedUnit: "mm",
    unitProblem: null,
    readingFactor: 0.001,
    scaling: 1,
    confirmedUnit: null,
    unitLocked: false,
    bodyCount: 1,
    faceCount: 7,
    size: 0.1136,
    bbox: [0, 0, 0, 0.1, 0.05, 0.02],
    createdAt: "2026-10-14T12:00:00.000Z",
    ...overrides,
  };
}

/** Answers fetch calls by "METHOD /path" and records each request's init. */
function serve(routes: Record<string, Reply | ((init?: RequestInit) => Reply)>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${String(input)}`;
    const route = routes[key];
    if (route === undefined) throw new Error(`Unexpected request ${key}`);
    const reply = typeof route === "function" ? route(init) : route;
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
      status: reply.status,
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ok = (g: GeometryView) => ({ status: 200, body: { geometry: g } });

describe("geometry panel", () => {
  it("uploads a STEP file dropped anywhere on the page as it does a chosen one, and says why it takes nothing else (M22.24)", async () => {
    const fetchMock = serve({
      "GET /api/geometries": { status: 200, body: { geometries: [] } },
      "POST /api/geometries?name=my%20part.step": {
        status: 201,
        body: { geometry: geometry({ status: "importing", name: "my part.step" }) },
      },
    });
    render(
      <ToastProvider>
        <GeometryPanel onSignedOut={() => {}} />
      </ToastProvider>,
    );
    expect(await screen.findByText(/drop it anywhere on this page/)).toBeTruthy();
    const file = new File(["ISO-10303-21;"], "my part.step");
    drag([file, file]);
    expect(screen.getByText("2 files were dropped. Drop one STEP file at a time.")).toBeTruthy();
    expect(fetchMock.mock.calls).toHaveLength(1);
    drag([file], true);
    expect(screen.getByText("Drop the STEP file to import it")).toBeTruthy();
    drag([file]);
    expect(screen.getByText("my part.step received. It is being checked and uploaded.")).toBeTruthy();
    expect(await screen.findByText("Importing")).toBeTruthy();
    expect(fetchMock.mock.calls[1]?.[1]?.body).toBe(file);
  });

  it("leaves a file dropped over an open dialog alone (M22.24)", async () => {
    const fetchMock = serve({ "GET /api/geometries": { status: 200, body: { geometries: [] } } });
    render(
      <>
        <div role="dialog" aria-modal="true" />
        <GeometryPanel onSignedOut={() => {}} />
      </>,
    );
    await screen.findByText(/drop it anywhere on this page/);
    drag([new File(["ISO-10303-21;"], "my part.step")]);
    expect(fetchMock.mock.calls).toHaveLength(1);
  });

  it("uploads the chosen file as the raw request body", async () => {
    const fetchMock = serve({
      "GET /api/geometries": { status: 200, body: { geometries: [] } },
      "POST /api/geometries?name=my%20part.step": {
        status: 201,
        body: { geometry: geometry({ status: "importing", name: "my part.step" }) },
      },
    });
    render(<GeometryPanel onSignedOut={() => {}} />);
    expect(await screen.findByText("Upload a STEP file to start.")).toBeTruthy();
    const file = new File(["ISO-10303-21;"], "my part.step");
    fireEvent.change(screen.getByLabelText("Upload a STEP file"), { target: { files: [file] } });
    expect(await screen.findByText("Importing")).toBeTruthy();
    const init = fetchMock.mock.calls[1]?.[1];
    expect(init?.body).toBe(file);
    expect(init?.headers).toEqual({ "Content-Type": "application/octet-stream" });
  });

  it("refuses a file the browser finds broken without uploading it (M16.3)", async () => {
    vi.mocked(checkStep).mockResolvedValueOnce({ kind: "refused", problem: "This STEP file holds no solid: it has no faces to mesh." });
    const fetchMock = serve({ "GET /api/geometries": { status: 200, body: { geometries: [] } } });
    render(<GeometryPanel onSignedOut={() => {}} />);
    await screen.findByText("Upload a STEP file to start.");
    fireEvent.change(screen.getByLabelText("Upload a STEP file"), { target: { files: [new File(["ISO-10303-21;"], "empty.step")] } });
    expect((await screen.findByRole("alert")).textContent).toBe("empty.step: This STEP file holds no solid: it has no faces to mesh.");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shows what the browser read while the server imports the file (M16.3)", async () => {
    const mesh = { positions: new Float32Array(9), indices: Uint32Array.from([0, 1, 2]), faces: [] };
    const preview = { mesh, bodies: 2, faces: 12, bbox: [0, 0, 0, 0.1, 0.05, 0.02] as [number, number, number, number, number, number], volume: 2e-5, unit: "mm" };
    vi.mocked(checkStep).mockResolvedValueOnce({ kind: "preview", preview });
    serve({
      "GET /api/geometries": { status: 200, body: { geometries: [] } },
      "POST /api/geometries?name=pair.step": { status: 201, body: { geometry: geometry({ status: "importing", name: "pair.step" }) } },
    });
    const shown = vi.fn();
    render(<GeometryPanel onSignedOut={() => {}} onPreview={shown} />);
    await screen.findByText("Upload a STEP file to start.");
    fireEvent.change(screen.getByLabelText("Upload a STEP file"), { target: { files: [new File(["ISO-10303-21;"], "pair.step")] } });
    const facts = await screen.findByRole("region", { name: "Preview" });
    expect(facts.textContent).toContain("Bodies, faces2, 12");
    expect(facts.textContent).toContain("Model size100 × 50 × 20 mm");
    expect(facts.textContent).toContain("Volume20000 mm³");
    expect(facts.textContent).toContain("Its header names mm as the length unit.");
    // The viewer is told from an effect, which runs after the facts are drawn.
    await vi.waitFor(() => expect(shown).toHaveBeenLastCalledWith(preview));
  });

  it("says that an import waits, that the file is read or that it is being cancelled, one at a time, and cancels it (M24.36)", async () => {
    const importing = geometry({ status: "importing" });
    const words = "You cancelled the import, so the file was not imported. Upload it again to use it.";
    const wait = (over: object) => ({ status: "running", queuePosition: null, machineStarting: false, retryAfter: 1, ...over });
    let now: unknown = { geometry: importing, wait: wait({}) };
    serve({
      "GET /api/geometries": { status: 200, body: { geometries: [] } },
      "POST /api/geometries?name=part.step": { status: 201, body: { geometry: importing, wait: wait({ status: "queued", queuePosition: 3 }) } },
      "GET /api/geometries/g1": () => ({ status: 200, body: now }),
      "POST /api/geometries/g1/cancel": () => {
        now = { geometry: importing, wait: wait({ cancelling: true }) };
        return { status: 200, body: now };
      },
    });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(<GeometryPanel onSignedOut={() => {}} />);
      await screen.findByText("Upload a STEP file to start.");
      fireEvent.change(screen.getByLabelText("Upload a STEP file"), { target: { files: [new File(["ISO-10303-21;"], "part.step")] } });
      // The upload's own answer says that it waits.
      expect(await screen.findByText("Waiting to start, 3rd in the queue")).toBeTruthy();
      expect(screen.queryByText("Importing")).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(2000));
      expect(screen.getByText("Importing")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Cancel the import" }));
      expect(await screen.findByText("Cancelling the import")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Cancel the import" })).toHaveProperty("disabled", true);
      now = { geometry: { ...importing, status: "cancelled", problem: words } };
      await act(() => vi.advanceTimersByTimeAsync(5000));
      expect(screen.getByText("Import cancelled")).toBeTruthy();
      expect(screen.getByText(words).closest(".ui-notice")?.getAttribute("data-kind")).toBe("info");
      expect(screen.queryByRole("button", { name: "Cancel the import" })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says so when a change of unit that was cancelled was applied, the import having finished first (M24.36)", async () => {
    const wait = { status: "running", queuePosition: null, machineStarting: false, retryAfter: 1 };
    const changing = geometry({ status: "importing", detectedUnit: "mm", confirmedUnit: "in" });
    let ended: unknown = { geometry: geometry({ status: "ready", detectedUnit: "mm", confirmedUnit: "in" }) };
    let now: unknown = { geometry: changing, wait };
    serve({
      "GET /api/geometries": { status: 200, body: { geometries: [changing] } },
      "GET /api/geometries/g1": () => ({ status: 200, body: now }),
      "POST /api/geometries/g1/cancel": () => ({ status: 200, body: { geometry: changing, wait: { ...wait, cancelling: true } } }),
    });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const words = "The import finished before it could be cancelled, so the length unit is now in and the part is 3.937 × 1.969 × 0.7874 in.";
    try {
      const { unmount } = render(<GeometryPanel onSignedOut={() => {}} />);
      fireEvent.click(await screen.findByRole("button", { name: "Cancel the import" }));
      expect(await screen.findByText("Cancelling the import")).toBeTruthy();
      now = ended;
      await act(() => vi.advanceTimersByTimeAsync(5000));
      expect(screen.getByText("Ready")).toBeTruthy();
      expect(document.body.textContent).toContain(words);
      unmount();
      // Cancelled in time, the file is in the unit it had, and there is nothing to say.
      ended = { geometry: geometry({ status: "ready", detectedUnit: "mm", confirmedUnit: "mm" }) };
      now = { geometry: changing, wait };
      render(<GeometryPanel onSignedOut={() => {}} />);
      fireEvent.click(await screen.findByRole("button", { name: "Cancel the import" }));
      expect(await screen.findByText("Cancelling the import")).toBeTruthy();
      now = ended;
      await act(() => vi.advanceTimersByTimeAsync(5000));
      expect(screen.getByText("Ready")).toBeTruthy();
      expect(document.body.textContent).not.toContain("before it could be cancelled");
    } finally {
      vi.useRealTimers();
    }
  });

  it("says a solver machine is starting while the import waits for one, from the import's own poll", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const importing = geometry({ status: "importing" });
    const wait = { status: "queued", queuePosition: 1, machineStarting: true, retryAfter: 15 };
    let answer: unknown = { geometry: importing, wait };
    const fetchMock = serve({
      "GET /api/geometries": { status: 200, body: { geometries: [importing] } },
      "GET /api/geometries/g1": () => ({ status: 200, body: answer }),
    });
    try {
      render(<GeometryPanel onSignedOut={() => {}} />);
      expect(await screen.findByText("Importing")).toBeTruthy();
      expect(screen.queryByRole("status", { name: "Solver machine" })).toBeNull();
      await vi.advanceTimersByTimeAsync(2000);
      const note = await screen.findByRole("status", { name: "Solver machine" });
      expect(note.textContent).toContain("Starting a solver machine. After a break this takes 1 to 3 minutes");

      // The API's hint of 15 s holds the next check back, and the import's poll is the only one.
      await vi.advanceTimersByTimeAsync(14_000);
      expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual(["/api/geometries", "/api/geometries/g1"]);
      answer = { geometry: geometry({ status: "unconfirmed" }) };
      await vi.advanceTimersByTimeAsync(1000);
      expect(await screen.findByText("Confirm the unit")).toBeTruthy();
      expect(screen.queryByRole("status", { name: "Solver machine" })).toBeNull();

      // Finished: no more checks.
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fetchMock).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the detected unit with the size it gives, and confirms it", async () => {
    const fetchMock = serve({
      "GET /api/geometries": { status: 200, body: { geometries: [geometry()] } },
      "POST /api/geometries/g1/unit": ok(geometry({ status: "ready", confirmedUnit: "mm" })),
    });
    render(<GeometryPanel onSignedOut={() => {}} />);
    expect(await screen.findByText(/which makes the part 100 × 50 × 20 mm/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Confirm unit" }));
    expect(await screen.findByText("Ready")).toBeTruthy();
    expect(screen.getByText("100 × 50 × 20 mm")).toBeTruthy();
    expect(fetchMock.mock.calls[1]?.[1]?.body).toBe(JSON.stringify({ unit: "mm" }));
  });

  it("asks for a unit when the file has none, showing its raw coordinates", async () => {
    const bare = geometry({
      status: "needs_unit",
      declaredUnit: null,
      detectedUnit: null,
      unitProblem: "The file does not declare a length unit.",
      readingFactor: 1,
      bbox: [0, 0, 0, 100, 50, 20],
    });
    const fetchMock = serve({
      "GET /api/geometries": { status: 200, body: { geometries: [bare] } },
      "POST /api/geometries/g1/unit": ok(geometry({ status: "importing", confirmedUnit: "in" })),
    });
    render(<GeometryPanel onSignedOut={() => {}} />);
    expect(await screen.findByText(/Its coordinates span 100 × 50 × 20/)).toBeTruthy();
    const button = screen.getByRole("button", { name: "Confirm unit" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Length unit of the file"), { target: { value: "in" } });
    fireEvent.click(button);
    expect(await screen.findByText("Importing")).toBeTruthy();
    expect(fetchMock.mock.calls[1]?.[1]?.body).toBe(JSON.stringify({ unit: "in" }));
  });

  it("shows a locked unit without a way to change it", async () => {
    const used = geometry({ status: "ready", confirmedUnit: "mm", unitLocked: true });
    serve({ "GET /api/geometries": { status: 200, body: { geometries: [used] } } });
    render(<GeometryPanel onSignedOut={() => {}} />);
    expect(await screen.findByText(/The unit is mm and is locked, because a simulation uses/)).toBeTruthy();
    expect(screen.queryByLabelText("Length unit of the file")).toBeNull();
    expect(screen.queryByRole("button", { name: "Change unit" })).toBeNull();
  });

  it("shows the model units with Scale, which works also once the unit is locked (SPEC 3.1, M20.14)", async () => {
    const used = geometry({ status: "ready", confirmedUnit: "mm", unitLocked: true });
    serve({ "GET /api/geometries": { status: 200, body: { geometries: [used] } } });
    const onScale = vi.fn();
    render(<GeometryPanel onSignedOut={() => {}} onScale={onScale} />);
    expect(await screen.findByText(/The unit is mm and is locked, because a simulation uses this geometry\. To use the file in another unit, upload it again, or scale the model\./)).toBeTruthy();
    expect(rowValue("Model units")).toBe("mm (from file)Scale");
    fireEvent.click(screen.getByRole("button", { name: "Scale" }));
    expect(onScale).toHaveBeenCalledOnce();
  });

  it("says the scale of the open simulation's preparation beside the file's unit and size (M20.14)", async () => {
    const used = geometry({ status: "ready", confirmedUnit: "mm", unitLocked: true, bbox: [0, 0, 0, 0.04, 0.02, 0.01] });
    serve({ "GET /api/geometries": { status: 200, body: { geometries: [used] } } });
    render(<GeometryPanel onSignedOut={() => {}} onScale={() => {}} scaled={{ factor: 25.4, preparation: "Preparation 3 · Scale" }} />);
    await screen.findByText("Model units");
    expect(rowValue("Model units")).toBe("mm (from file), scaled by 25.4 in Preparation 3 · ScaleScale");
    expect(rowValue("Model size")).toBe("40 × 20 × 10 mm; 1016 × 508 × 254 mm scaled");
  });

  it("says nothing of a scale of 1", async () => {
    const used = geometry({ status: "ready", confirmedUnit: "mm", bbox: [0, 0, 0, 0.04, 0.02, 0.01] });
    serve({ "GET /api/geometries": { status: 200, body: { geometries: [used] } } });
    render(<GeometryPanel onSignedOut={() => {}} scaled={{ factor: 1, preparation: "Preparation 1 · As imported" }} />);
    await screen.findByText("Model units");
    expect(rowValue("Model units")).toBe("mm (from file)");
    expect(rowValue("Model size")).toBe("40 × 20 × 10 mm");
  });

  it("says a unit chosen in place of the file's own is chosen, and offers no Scale without the workbench's", async () => {
    const chosen = geometry({ status: "ready", confirmedUnit: "in" });
    serve({ "GET /api/geometries": { status: 200, body: { geometries: [chosen] } } });
    render(<GeometryPanel onSignedOut={() => {}} />);
    await screen.findByText("Model units");
    expect(rowValue("Model units")).toBe("in (chosen)");
    expect(screen.queryByRole("button", { name: "Scale" })).toBeNull();
  });

  it("shows why an import failed", async () => {
    serve({
      "GET /api/geometries": {
        status: 200,
        body: {
          geometries: [
            geometry({ status: "failed", problem: "The file contains no solid bodies.", bbox: null }),
          ],
        },
      },
    });
    render(<GeometryPanel onSignedOut={() => {}} />);
    expect((await screen.findByRole("alert")).textContent).toBe("The file contains no solid bodies.");
    expect(screen.queryByRole("button", { name: "Confirm unit" })).toBeNull();
  });

  it("shows the API's message when an upload is refused", async () => {
    const message = "This is not a STEP file: it does not start with ISO-10303-21.";
    serve({
      "GET /api/geometries": { status: 200, body: { geometries: [] } },
      "POST /api/geometries?name=cube.stl": { status: 400, body: { error: message } },
    });
    render(<GeometryPanel onSignedOut={() => {}} />);
    const input = await screen.findByLabelText("Upload a STEP file");
    fireEvent.change(input, { target: { files: [new File(["solid"], "cube.stl")] } });
    expect((await screen.findByRole("alert")).textContent).toBe(message);
  });
});
