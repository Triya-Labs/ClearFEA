// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Box } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EmptyState } from "../src/ui/EmptyState";
import { Loading } from "../src/ui/Loading";
import { TOAST_MS, ToastProvider, useToast } from "../src/ui/Toasts";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("design pass building blocks (M17.4)", () => {
  it("a loading skeleton says what is loading", () => {
    render(<Loading label="Loading the projects…" lines={2} />);
    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByText("Loading the projects…")).toBeTruthy();
    expect(status.querySelectorAll(".skeleton-bar")).toHaveLength(2);
  });

  it("an empty state says what is empty, what to do and offers the action", () => {
    render(
      <EmptyState icon={Box} title="Upload a STEP file to start." action={<button type="button">Upload</button>}>
        Solid bodies only.
      </EmptyState>,
    );
    expect(screen.getByText("Upload a STEP file to start.")).toBeTruthy();
    expect(screen.getByText("Solid bodies only.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Upload" })).toBeTruthy();
  });

  function Trigger({ text, kind }: { text: string; kind?: "done" | "problem" }) {
    const toast = useToast();
    return (
      <button type="button" onClick={() => toast.show(text, kind)}>
        Show
      </button>
    );
  }

  it("a toast that something was done goes by itself", () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Trigger text="Screenshot saved as clearfea-run.png." />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(screen.getByText("Screenshot saved as clearfea-run.png.")).toBeTruthy();
    act(() => vi.advanceTimersByTime(TOAST_MS + 10));
    expect(screen.queryByText("Screenshot saved as clearfea-run.png.")).toBeNull();
  });

  it("a problem toast stays until it is closed and the same note shows once", () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Trigger text="The browser recorded no video. Try again." kind="problem" />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    act(() => vi.advanceTimersByTime(TOAST_MS * 3));
    expect(screen.getByRole("alert").textContent).toContain("The browser recorded no video.");
    fireEvent.click(screen.getByRole("button", { name: "Close the message" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("without a provider a toast is dropped", () => {
    render(<Trigger text="Nobody sees this." />);
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(screen.queryByText("Nobody sees this.")).toBeNull();
  });
});
