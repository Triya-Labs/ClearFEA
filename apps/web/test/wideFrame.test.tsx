// SPDX-License-Identifier: AGPL-3.0-or-later
// The pages laid out for a larger screen on a tablet (M22.23, ADR-403, SPEC 13.11): a tablet too
// narrow for the frame lays them out 1024 px wide and shows the whole of them; a phone, a wide
// tablet, a desktop and every other page keep the viewport of index.html. jsdom has no viewport:
// that the page then fits the screen is held by E-14, in a browser.

import { act, cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FRAME_WIDTH, frameViewport, useWideFrame } from "../src/layout/wideFrame";

/** The viewport every page starts with. */
const OWN = /<meta name="viewport" content="([^"]+)"/.exec(readFileSync(join(__dirname, "../index.html"), "utf8"))?.[1] ?? "";
const wide = (held: number) => `width=${FRAME_WIDTH}, initial-scale=${held / FRAME_WIDTH}`;

function WidePage() {
  useWideFrame();
  return null;
}

/** Gives the page this screen, in CSS pixels, held this way. */
function onScreen(width: number, height: number, type?: string) {
  vi.stubGlobal("screen", { width, height, orientation: type === undefined ? undefined : { type } });
}

const viewport = () => document.querySelector<HTMLMetaElement>('meta[name="viewport"]') as HTMLMetaElement;

beforeEach(() => {
  const meta = document.createElement("meta");
  meta.name = "viewport";
  meta.content = OWN;
  document.head.append(meta);
});

afterEach(() => {
  cleanup();
  viewport().remove();
  vi.unstubAllGlobals();
});

describe("the width a tablet lays the workbench's pages out at", () => {
  it("is the frame's smallest width, which the styles hold", () => {
    expect(readFileSync(join(__dirname, "../src/styles.css"), "utf8")).toMatch(new RegExp(`\\.shell \\{[^}]*min-width: ${FRAME_WIDTH}px;`));
  });

  it("is asked for where the screen, as it is held, is narrower than the frame", () => {
    for (const [width, height] of [[820, 1180], [744, 1133], [600, 960], [674, 841]] as const) {
      expect(frameViewport({ width, height }, false), `${width} by ${height}`).toBe(wide(width));
    }
    // On its side, whichever way round the browser gives the two sides.
    expect(frameViewport({ width: 820, height: 1180 }, true)).toBeNull();
    expect(frameViewport({ width: 1180, height: 820 }, true)).toBeNull();
    expect(frameViewport({ width: 600, height: 960 }, true)).toBe(wide(960));
  });

  it("is not asked for on a phone, a wide tablet, a laptop, or where the browser gives no size", () => {
    for (const [width, height] of [[390, 844], [1024, 1366], [1440, 900], [0, 0]] as const) {
      expect(frameViewport({ width, height }, width > height), `${width} by ${height}`).toBeNull();
    }
  });

  it("holds while such a page is drawn, follows the tablet as it is turned, and goes with the page", () => {
    expect(OWN).toContain("width=device-width");
    onScreen(820, 1180, "portrait-primary");
    const { unmount } = render(<WidePage />);
    expect(viewport().content).toBe(wide(820));
    onScreen(820, 1180, "landscape-primary");
    act(() => void window.dispatchEvent(new Event("resize")));
    expect(viewport().content).toBe(OWN);
    onScreen(820, 1180, "portrait-primary");
    act(() => void window.dispatchEvent(new Event("resize")));
    expect(viewport().content).toBe(wide(820));
    unmount();
    expect(viewport().content).toBe(OWN);
  });

  it("leaves a phone's page as it is", () => {
    onScreen(390, 844, "portrait-primary");
    render(<WidePage />);
    expect(viewport().content).toBe(OWN);
  });
});
