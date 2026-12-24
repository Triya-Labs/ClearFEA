// SPDX-License-Identifier: AGPL-3.0-or-later
// Where the cards the tools open stand over the model (M22.29, ADR-413). Beside the tool strip
// while that leaves the model room between the card and the legend; on a narrower viewer (a 1280 px
// window's) at the foot, all of them in its lower half, so that the model has the upper one.
// A card is dragged by its title to anywhere in the viewer, stays inside it whatever grows or
// shrinks, and opens again where it was left until the page is loaded again; a double click on its
// title puts it back. The cards are the container's own children, whatever draws them: their place
// is measured and written on the elements here, and no card knows of it.
import { type PointerEvent, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef } from "react";

/** Where cards were dragged to, by their names: their top left corner in the viewer and how high
 * they stood when they were taken up, in pixels. */
export type CardPlaces = Map<string, { x: number; y: number; high: number }>;

/** The gap kept between a card and the viewer's edges, the legend or the line along the foot. */
const EDGE = 8;
/** The room the tool strip takes at the right of the cards beside it: viewer.css's padding. */
const STRIP = 64;
/** The least width beside the legend and a card that is room enough for the model, in pixels. */
export const LEAST_BESIDE = 240;
/** A press on a title that moves less than this is not a drag. */
const DRAG_FROM = 4;

const MOVE_HINT = "Drag to move this card; double-click to put it back";

/** Whether cards `card` pixels wide stand beside the strip of a viewer `viewer` pixels wide whose
 * legend ends at `legend` (0 without one), or at its foot. */
export function standOf(viewer: number, legend: number, card: number): "side" | "foot" {
  return viewer - STRIP - card - EDGE - legend >= LEAST_BESIDE ? "side" : "foot";
}

/** A card's place kept inside the viewer; one larger than the viewer keeps its title in view. */
export function insideViewer(
  place: { x: number; y: number },
  card: { width: number; height: number },
  viewer: { width: number; height: number },
): { x: number; y: number } {
  const within = (at: number, size: number, room: number) => Math.max(EDGE, Math.min(at, room - size - EDGE));
  return { x: within(place.x, card.width, viewer.width), y: within(place.y, card.height, viewer.height) };
}

const nameOf = (card: HTMLElement) => card.getAttribute("aria-label") ?? card.querySelector("h2")?.textContent ?? "";
const headOf = (card: HTMLElement) => card.querySelector<HTMLElement>(".ui-card-head, .viewer-panel-title");

export function ViewerCards({
  host,
  legend,
  footer,
  places,
  onChange,
  children,
}: {
  /** The cards' container, which the model's fit reads their places from. */
  host: RefObject<HTMLDivElement | null>;
  /** The results legend, at the viewer's left. */
  legend: RefObject<HTMLElement | null>;
  /** The line along the viewer's foot: the selection or the probes. */
  footer: RefObject<HTMLElement | null>;
  places: CardPlaces;
  /** A card opened or closed, or they stand elsewhere since the viewer changed its size; or
   * (`grown`) one of them only grew taller. */
  onChange: (grown: boolean) => void;
  children: ReactNode;
}) {
  const drag = useRef<{ card: HTMLElement; pointer: number; from: { x: number; y: number }; grip: { x: number; y: number }; high: number; moving: boolean } | null>(null);
  const top = useRef(0);
  const open = useRef("");
  // The tallest each card has stood since the last change told of.
  const tallest = useRef(new Map<HTMLElement, number>());
  const changed = useRef(onChange);
  changed.current = onChange;

  /** Whether the cards float over the model; on a phone they stand under it (../share/share.css). */
  const floats = () => host.current !== null && getComputedStyle(host.current).position === "absolute";

  const arrange = useRef(() => {});
  arrange.current = () => {
    const box = host.current;
    if (box === null) return;
    const cards = [...box.children].filter((child) => child instanceof HTMLElement);
    const floating = floats();
    for (const card of cards) {
      const moved = floating && places.has(nameOf(card));
      card.toggleAttribute("data-moved", moved);
      if (!moved) for (const property of ["left", "top", "max-height"]) card.style.removeProperty(property);
      const head = headOf(card);
      if (floating) head?.setAttribute("title", MOVE_HINT);
      else head?.removeAttribute("title");
    }
    const viewer = box.getBoundingClientRect();
    const standing = cards.filter((card) => !card.hasAttribute("data-moved"));
    if (!floating) box.removeAttribute("data-stand");
    else if (standing.length > 0) {
      const legendBox = legend.current?.getBoundingClientRect();
      const legendEnd = legendBox === undefined ? 0 : legendBox.right - viewer.left;
      // Measured as they stand beside the strip, whatever they did before.
      box.dataset.stand = "side";
      const widest = Math.max(...standing.map((card) => card.offsetWidth));
      box.dataset.stand = standOf(viewer.width, legendEnd, widest);
      box.style.setProperty("--cards-legend", `${Math.max(0, legendEnd)}px`);
      // The line along the foot is short and in the middle: only cards that reach it end above it.
      const line = footer.current?.firstElementChild?.getBoundingClientRect();
      const [from, to] = [viewer.right - STRIP - widest, viewer.right - STRIP];
      const reaches = line !== undefined && line.height > 1 && line.right > from && line.left < to;
      const foot = reaches ? Math.max(0, viewer.bottom - line.top - EDGE) : 0;
      box.style.setProperty("--cards-foot", `${foot}px`);
      if (box.dataset.stand === "side") box.style.removeProperty("--cards-top");
      else box.style.setProperty("--cards-top", `${(viewer.height - foot) / 2}px`);
    }
    for (const card of cards) {
      const place = places.get(nameOf(card));
      if (place === undefined || !card.hasAttribute("data-moved")) continue;
      // No higher than it stood, so that it can go up and down, unless that was under half the
      // viewer: a card taken up while it held little may still grow to that.
      card.style.maxHeight = `${Math.max(place.high, viewer.height / 2 - EDGE)}px`;
      const { x, y } = insideViewer(place, { width: card.offsetWidth, height: card.offsetHeight }, viewer);
      card.style.left = `${x}px`;
      card.style.top = `${y}px`;
    }
    const now = !floating || cards.length === 0 ? "" : `${box.dataset.stand}: ${cards.map((card) => card.className).join(" | ")}`;
    const was = open.current;
    open.current = now;
    if (now !== was) tallest.current = new Map();
    let grown = false;
    for (const card of floating ? cards : []) {
      const before = tallest.current.get(card);
      if (before !== undefined && card.offsetHeight <= before) continue;
      tallest.current.set(card, card.offsetHeight);
      grown ||= before !== undefined;
    }
    // A card being dragged is where the person wants it, and the model stays where it is.
    if ((now !== was || grown) && drag.current?.moving !== true) changed.current(now === was);
  };

  // A card that opens or closes draws the viewer again; what only changes a size is seen below.
  useLayoutEffect(() => arrange.current());
  useEffect(() => {
    const box = host.current;
    if (box === null || typeof ResizeObserver === "undefined") return;
    const sizes = new ResizeObserver(() => arrange.current());
    const watch = () => {
      sizes.disconnect();
      for (const element of [box, legend.current, ...box.children]) if (element !== null) sizes.observe(element);
    };
    const cards = new MutationObserver(watch);
    cards.observe(box, { childList: true });
    watch();
    return () => {
      cards.disconnect();
      sizes.disconnect();
    };
  }, [host, legend]);

  /** The card whose title the pointer is on, but for its buttons, and that title. */
  const gripped = (target: EventTarget): { card: HTMLElement; head: HTMLElement } | null => {
    if (!(target instanceof Element) || target.closest("button, a, input, select") !== null) return null;
    const head = target.closest<HTMLElement>(".ui-card-head, .viewer-panel-title");
    const card = head?.closest<HTMLElement>(".viewer-panels > *") ?? null;
    return head !== null && card !== null && card.parentElement === host.current ? { card, head } : null;
  };
  const press = (event: PointerEvent) => {
    const grip = event.button === 0 && floats() ? gripped(event.target) : null;
    if (grip === null) return;
    const { card, head } = grip;
    const at = card.getBoundingClientRect();
    const from = { x: event.clientX, y: event.clientY };
    drag.current = { card, pointer: event.pointerId, from, grip: { x: from.x - at.left, y: from.y - at.top }, high: at.height, moving: false };
    card.style.zIndex = String(++top.current);
    // The title keeps the pointer, also over the model and outside the window.
    head.setPointerCapture?.(event.pointerId);
  };
  const move = (event: PointerEvent) => {
    const now = drag.current;
    const box = host.current;
    if (now === null || box === null || event.pointerId !== now.pointer) return;
    now.moving ||= Math.hypot(event.clientX - now.from.x, event.clientY - now.from.y) >= DRAG_FROM;
    if (!now.moving) return;
    const viewer = box.getBoundingClientRect();
    const place = { x: event.clientX - now.grip.x - viewer.left, y: event.clientY - now.grip.y - viewer.top };
    places.set(nameOf(now.card), { ...insideViewer(place, { width: now.card.offsetWidth, height: now.card.offsetHeight }, viewer), high: now.high });
    now.card.setAttribute("data-dragged", "");
    arrange.current();
  };
  const release = () => {
    drag.current?.card.removeAttribute("data-dragged");
    drag.current = null;
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: moving a card is for the pointer alone; no card needs it, since the model is fitted clear of them.
    <div
      ref={host}
      className="viewer-panels"
      onPointerDown={press}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onDoubleClick={(event) => {
        const grip = gripped(event.target);
        if (grip !== null && places.delete(nameOf(grip.card))) arrange.current();
      }}
    >
      {children}
    </div>
  );
}
