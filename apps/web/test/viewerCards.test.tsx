// SPDX-License-Identifier: AGPL-3.0-or-later
// The cards the viewer's tools open (M22.29, ADR-413; launch check, item 17): where they stand, and
// that one is dragged by its title, stays inside the viewer, selects no text and goes back on a
// double click. jsdom lays nothing out, so the viewer, the legend and the cards say here how large
// a browser drew them; the viewer is the one of a 1280 x 720 window.

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type CardPlaces, insideViewer, LEAST_BESIDE, standOf, ViewerCards } from "../src/layout/ViewerCards";
import { FloatingCard } from "../src/ui";

describe("where the cards stand", () => {
  it("is beside the tool strip while the model has room between the card and the legend", () => {
    // The Path plot card, 340 pixels wide, in the viewer of a 1920 and of a 1280 pixel window.
    expect(standOf(1252, 217, 340)).toBe("side");
    expect(standOf(644, 217, 340)).toBe("foot");
    // Without a legend the smaller viewer has the room as well.
    expect(standOf(644, 0, 320)).toBe("side");
    const least = 64 + 340 + 8 + 217 + LEAST_BESIDE;
    expect([standOf(least, 217, 340), standOf(least - 1, 217, 340)]).toEqual(["side", "foot"]);
  });

  it("is inside the viewer, wherever a card is dragged", () => {
    const [card, viewer] = [{ width: 340, height: 250 }, { width: 644, height: 530 }];
    expect(insideViewer({ x: 100, y: 90 }, card, viewer)).toEqual({ x: 100, y: 90 });
    expect(insideViewer({ x: -400, y: -900 }, card, viewer)).toEqual({ x: 8, y: 8 });
    expect(insideViewer({ x: 4000, y: 900 }, card, viewer)).toEqual({ x: 296, y: 272 });
    // One larger than the viewer keeps its title in view.
    expect(insideViewer({ x: 50, y: 60 }, { width: 700, height: 600 }, viewer)).toEqual({ x: 8, y: 8 });
  });
});

const VIEWER = { left: 272, top: 162, width: 644, height: 530 };
const LEGEND = { left: 284, top: 178, width: 205, height: 298 };
const CARD = { width: 340, height: 253 };
/** How large the viewer, and how tall the card, are drawn now. */
let viewer: typeof VIEWER;
let tall: number;
let sizesSeen: (() => void)[];
let position: string;

const rect = ({ left, top, width, height }: typeof VIEWER) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} });

beforeEach(() => {
  viewer = { ...VIEWER };
  tall = CARD.height;
  sizesSeen = [];
  position = "absolute";
  const styleOf = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) =>
    element.classList.contains("viewer-panels") ? ({ position } as CSSStyleDeclaration) : styleOf(element, pseudo),
  );
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.classList.contains("viewer-panels")) return rect(viewer);
    if (this.classList.contains("legend")) return rect(LEGEND);
    if (!this.classList.contains("viewer-card")) return rect({ left: 0, top: 0, width: 0, height: 0 });
    // A card dragged stands where its style says; one that was not, at the viewer's foot.
    const { left, top } = (this as HTMLElement).style;
    const moved = this.hasAttribute("data-moved");
    return rect({ left: moved ? viewer.left + Number.parseFloat(left) : 512, top: moved ? viewer.top + Number.parseFloat(top) : 427, width: CARD.width, height: tall });
  });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(CARD.width);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() => tall);
  vi.stubGlobal("ResizeObserver", class {
    constructor(seen: () => void) {
      sizesSeen.push(seen);
    }
    observe() {}
    disconnect() {}
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Harness({ places, onChange, open }: { places: CardPlaces; onChange: (grown: boolean) => void; open: readonly string[] }) {
  const legend = useRef<HTMLElement>(null);
  return (
    <>
      <section ref={legend} className="legend" />
      <ViewerCards host={useRef(null)} legend={legend} footer={useRef(null)} places={places} onChange={onChange}>
        {open.map((name) => (
          <FloatingCard key={name} title={name} className={`viewer-card ${name.toLowerCase().replace(" ", "-")}`} onClose={() => {}} closeLabel={`Close ${name}`}>
            <p>Click the model to place a point.</p>
          </FloatingCard>
        ))}
      </ViewerCards>
    </>
  );
}

function show(open: readonly string[] = ["Path plot"], places: CardPlaces = new Map()) {
  const onChange = vi.fn<(grown: boolean) => void>();
  const view = render(<Harness places={places} onChange={onChange} open={open} />);
  return { places, onChange, reopen: (now: readonly string[]) => view.rerender(<Harness places={places} onChange={onChange} open={now} />) };
}

const card = (name = "Path plot") => screen.getByRole("region", { name });
const title = (name = "Path plot") => screen.getByRole("heading", { name });
const host = () => document.querySelector(".viewer-panels") as HTMLElement;
const at = (name?: string) => [card(name).style.left, card(name).style.top];
const resized = () => {
  for (const seen of sizesSeen) seen();
};

/** Drags from one point of the page to another, as a mouse does. */
function drag(from: Element, [x, y]: [number, number], ...to: [number, number][]) {
  fireEvent.pointerDown(from, { pointerId: 1, button: 0, clientX: x, clientY: y });
  for (const [clientX, clientY] of to) fireEvent.pointerMove(from, { pointerId: 1, clientX, clientY });
}

describe("a card over the model", () => {
  it("stands at the foot of a narrow viewer, in its lower half, and beside the strip of a wide one", () => {
    const { onChange } = show();
    expect(host().dataset.stand).toBe("foot");
    expect(host().style.getPropertyValue("--cards-top")).toBe("265px");
    expect(host().style.getPropertyValue("--cards-legend")).toBe("217px");
    expect(onChange.mock.calls).toEqual([[false]]);
    viewer = { ...VIEWER, width: 1252, height: 890 };
    resized();
    expect(host().dataset.stand).toBe("side");
    expect(host().style.getPropertyValue("--cards-top")).toBe("");
    expect(onChange.mock.calls).toEqual([[false], [false]]);
  });

  it("says when a card opens, closes or grows, and not when one shrinks", () => {
    const { onChange, reopen } = show([]);
    expect(onChange).not.toHaveBeenCalled();
    reopen(["Path plot"]);
    expect(onChange.mock.calls).toEqual([[false]]);
    tall = 100;
    resized();
    expect(onChange).toHaveBeenCalledTimes(1);
    tall = 300;
    resized();
    expect(onChange.mock.calls).toEqual([[false], [true]]);
    resized();
    reopen(["Path plot"]);
    expect(onChange).toHaveBeenCalledTimes(2);
    reopen([]);
    expect(onChange.mock.calls).toEqual([[false], [true], [false]]);
  });

  it("is dragged by its title, and stays inside the viewer", () => {
    const { onChange } = show();
    drag(title(), [600, 440], [500, 340]);
    // Taken up 88 pixels right of its corner and 13 under it, so it stands so far from the pointer.
    expect(at()).toEqual([`${500 - 88 - 272}px`, `${340 - 13 - 162}px`]);
    expect(card().hasAttribute("data-dragged")).toBe(true);
    fireEvent.pointerMove(title(), { pointerId: 1, clientX: -900, clientY: -900 });
    expect(at()).toEqual(["8px", "8px"]);
    fireEvent.pointerMove(title(), { pointerId: 1, clientX: 9000, clientY: 9000 });
    expect(at()).toEqual([`${644 - 340 - 8}px`, `${530 - 253 - 8}px`]);
    fireEvent.pointerUp(title(), { pointerId: 1 });
    expect(card().hasAttribute("data-dragged")).toBe(false);
    // Let go, it follows no pointer; and the model was told of the opening alone.
    fireEvent.pointerMove(title(), { pointerId: 1, clientX: 400, clientY: 300 });
    expect(at()).toEqual([`${644 - 340 - 8}px`, `${530 - 253 - 8}px`]);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("is moved by no other part of it, no button, no other mouse button and no click", () => {
    show();
    drag(screen.getByText("Click the model to place a point."), [600, 500], [400, 300]);
    fireEvent.pointerUp(host(), { pointerId: 1 });
    drag(screen.getByRole("button", { name: "Close Path plot" }), [840, 440], [400, 300]);
    fireEvent.pointerUp(host(), { pointerId: 1 });
    fireEvent.pointerDown(title(), { pointerId: 1, button: 2, clientX: 600, clientY: 440 });
    fireEvent.pointerMove(title(), { pointerId: 1, clientX: 400, clientY: 300 });
    drag(title(), [600, 440], [601, 442]);
    fireEvent.pointerUp(title(), { pointerId: 1 });
    expect(card().hasAttribute("data-moved")).toBe(false);
  });

  it("opens again where it was left, comes back inside a smaller viewer, and goes back on a double click", () => {
    const { reopen } = show();
    drag(title(), [600, 440], [9000, 340]);
    fireEvent.pointerUp(title(), { pointerId: 1 });
    const left = at();
    reopen([]);
    reopen(["Path plot"]);
    expect(at()).toEqual(left);
    viewer = { ...VIEWER, width: 500 };
    resized();
    expect(at()[0]).toBe(`${500 - 340 - 8}px`);
    fireEvent.doubleClick(title());
    expect(card().hasAttribute("data-moved")).toBe(false);
    expect(at()).toEqual(["", ""]);
  });

  it("comes over the other cards when it is taken up, each keeping its own place", () => {
    show(["Path plot", "Section"]);
    drag(title("Section"), [600, 440], [500, 340]);
    fireEvent.pointerUp(title("Section"), { pointerId: 1 });
    expect(card("Path plot").hasAttribute("data-moved")).toBe(false);
    expect(Number(card("Section").style.zIndex)).toBeGreaterThan(Number(card("Path plot").style.zIndex));
  });

  it("stands under the model on a phone, where no card moves", () => {
    position = "static";
    const { onChange } = show();
    expect(host().dataset.stand).toBeUndefined();
    drag(title(), [100, 600], [100, 300]);
    expect(card().hasAttribute("data-moved")).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });
});
