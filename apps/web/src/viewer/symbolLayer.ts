// SPDX-License-Identifier: AGPL-3.0-or-later
// Draws the symbols of a setup's supports and loads over the model (M22.22, ADR-401): the marks
// symbols.ts places, each kind a small solid drawn many times over, and each item's name and value
// as a label. A mark keeps its size on screen whatever the zoom, but is never longer than the room
// it was given, so that marks neither vanish on a large model nor cover a small one. What the
// model hides of a mark shows through faintly. ModelView owns the layer: it hands it the camera
// before every frame.

import {
  BoxGeometry,
  BufferGeometry,
  CapsuleGeometry,
  CatmullRomCurve3,
  Color,
  ConeGeometry,
  CylinderGeometry,
  GreaterDepth,
  Group,
  InstancedMesh,
  Matrix4,
  MeshLambertMaterial,
  type PerspectiveCamera,
  Quaternion,
  type Scene,
  SphereGeometry,
  TubeGeometry,
  Vector3,
} from "three";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { type LabelBox, meets, movedClear } from "./labels";
import { FAMILY_COLOURS, type Glyph, type GlyphShape, type ItemSymbols } from "./symbols";

/** How long each mark is on screen, in CSS pixels. */
const PIXELS: Readonly<Record<GlyphShape, number>> = {
  force: 92,
  arrow: 44,
  heat: 48,
  body: 92,
  turn: 72,
  fixed: 30,
  hold: 22,
  roller: 20,
  symmetry: 22,
  spring: 34,
  thermometer: 36,
  convection: 28,
  radiation: 30,
  insulated: 18,
  burst: 26,
  point: 12,
  dot: 12,
};

/** While an item is open, the others' marks step back towards this grey. */
const QUIET = new Color("#a3adba");
const QUIET_SHARE = 0.72;
/** How strongly the part of a mark behind the model is drawn: a single one is followed further than a field. */
const BEHIND = { single: 0.42, field: 0.16 };
const SINGLE: ReadonlySet<GlyphShape> = new Set(["force", "body", "turn", "point"]);

/** A round bar bent along a line, given as a place for each part of the way from 0 to 1. */
const bent = (at: (t: number) => Vector3, points: number, radius: number, sides: number) =>
  new TubeGeometry(new CatmullRomCurve3(Array.from({ length: points + 1 }, (_, k) => at(k / points))), 2 * points, radius, sides);
/** A wave of two periods along +y, for heat. */
const wave = (from: number, to: number, width: number, x = 0) => (t: number) =>
  new Vector3(x + width * Math.sin(4 * Math.PI * t), from + (to - from) * t, 0);
/** The arc of a turning arrow about +y, right-handed, from its tail to its head. */
const TURN = 1.45 * Math.PI;
const arc = (t: number) => new Vector3(0.5 * Math.sin(TURN * t), 0, 0.5 * Math.cos(TURN * t));
const coil = (t: number) => new Vector3(0.2 * Math.cos(8 * Math.PI * t), 0.06 + 0.78 * t, 0.2 * Math.sin(8 * Math.PI * t));

const rod = (radius: number, from: number, to: number) => new CylinderGeometry(radius, radius, to - from, 10).translate(0, (from + to) / 2, 0);
const head = (radius: number, from: number, to: number) => new ConeGeometry(radius, to - from, 14).translate(0, (from + to) / 2, 0);
/** A cone whose point is at the origin, on the surface, and whose base is at `to`. */
const stand = (radius: number, to: number, sides: number) => new ConeGeometry(radius, to, sides).rotateX(Math.PI).translate(0, to / 2, 0);

/** Each mark built along +y: arrows from their tail at 0 to their tip at 1, the others standing on the surface at 0. */
function partsOf(shape: GlyphShape): BufferGeometry[] {
  switch (shape) {
    case "force":
      return [rod(0.024, 0, 0.78), head(0.075, 0.76, 1)];
    case "body":
      return [rod(0.024, 0, 0.78), head(0.075, 0.76, 1), new SphereGeometry(0.07, 14, 10)];
    case "arrow":
      return [rod(0.032, 0, 0.7), head(0.105, 0.68, 1)];
    case "heat":
      return [bent(wave(0, 0.7, 0.075), 16, 0.034, 6), head(0.115, 0.68, 1)];
    case "turn": {
      // The head goes on along the arc's end.
      const tip = new ConeGeometry(0.12, 0.3, 14).rotateZ(-Math.PI / 2).rotateY(TURN);
      const end = arc(1);
      return [bent(arc, 20, 0.035, 8), tip.translate(end.x, 0, end.z)];
    }
    case "fixed": {
      const ribs = [-0.32, 0, 0.32].map((x) => new BoxGeometry(0.09, 0.36, 0.3).rotateZ(-0.75).translate(x, 0.86, 0));
      return [stand(0.44, 0.62, 4).rotateY(Math.PI / 4), new BoxGeometry(1, 0.1, 0.62).translate(0, 0.66, 0), ...ribs];
    }
    case "hold":
      return [stand(0.32, 0.78, 16), new CylinderGeometry(0.44, 0.44, 0.13, 20).translate(0, 0.9, 0)];
    case "roller":
      return [new SphereGeometry(0.33, 18, 12).translate(0, 0.33, 0), new CylinderGeometry(0.5, 0.5, 0.13, 20).translate(0, 0.78, 0)];
    case "symmetry":
      return [-0.2, 0.2].map((x) => new BoxGeometry(0.13, 1, 0.13).translate(x, 0.5, 0));
    case "spring":
      return [bent(coil, 40, 0.036, 6), new CylinderGeometry(0.3, 0.3, 0.08, 18).translate(0, 0.94, 0)];
    case "thermometer":
      return [new SphereGeometry(0.17, 16, 12).translate(0, 0.17, 0), new CapsuleGeometry(0.075, 0.62, 4, 10).translate(0, 0.6, 0)];
    case "convection":
      return [-0.32, 0, 0.32].map((x) => bent(wave(0.08, 1, 0.09, x), 16, 0.045, 6));
    case "radiation":
      return [-0.62, 0, 0.62].flatMap((angle) => [rod(0.035, 0.12, 0.72).rotateZ(angle), head(0.1, 0.7, 1).rotateZ(angle)]);
    case "insulated": {
      const ribs = [-0.4, 0, 0.4].map((x) => new BoxGeometry(0.1, 0.62, 1).rotateZ(-0.7).translate(x, 0.6, 0));
      return [new BoxGeometry(1.2, 0.16, 1).translate(0, 0.14, 0), ...ribs];
    }
    case "burst": {
      const spikes = [
        [0, 0],
        [Math.PI / 2, 0],
        [0, Math.PI / 2],
        [Math.PI / 4, 0],
        [-Math.PI / 4, 0],
      ].map(([z, x]) => new CapsuleGeometry(0.035, 0.86, 3, 6).rotateZ(z ?? 0).rotateX(x ?? 0));
      return [new SphereGeometry(0.2, 14, 10), ...spikes].map((part) => part.translate(0, 0.5, 0));
    }
    case "point":
    case "dot":
      return [new SphereGeometry(0.5, 16, 12)];
  }
}

function solidOf(shape: GlyphShape): BufferGeometry {
  const parts = partsOf(shape);
  const solid = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return solid ?? new BufferGeometry();
}

/** Half the width of a mark lying along the surface, against its length: how far it is lifted clear. */
const lying = (shape: GlyphShape) => (shape === "arrow" || shape === "heat" ? 0.11 : shape === "force" ? 0.08 : 0.4);

/** What of the model is drawn now: a mark on a face that is not, or on what the cut plane takes, goes with it. */
export type Shown = { hiddenFaces: ReadonlySet<number>; cutAway: (x: number, y: number, z: number) => boolean };

type Placed = { glyph: Glyph; item: number; mesh: InstancedMesh; behind: InstancedMesh; index: number; colour: Color; open: boolean };
type Label = { element: HTMLElement; item: number; size: { width: number; height: number } | null };
/** What is left free round a label, in CSS pixels. */
const GAP = 2;

const UP = new Vector3(0, 1, 0);
const NONE = new Matrix4().makeScale(0, 0, 0);

export class SymbolLayer {
  private readonly group = new Group();
  private readonly solids = new Map<GlyphShape, BufferGeometry>();
  private items: readonly ItemSymbols[] = [];
  private marks: Placed[] = [];
  private meshes: InstancedMesh[] = [];
  private lines: { drawn: LineSegments2; faces: readonly number[] }[] = [];
  private labels: Label[] = [];

  constructor(
    private readonly scene: Scene,
    /** Where the labels go: over the canvas, taking no clicks but on a label itself. */
    private readonly layer: HTMLElement,
    /** A label was clicked: the item to open. */
    private readonly onOpen: (id: string) => void,
  ) {}

  get empty(): boolean {
    return this.items.length === 0;
  }

  /**
   * Draws these items' symbols in place of any before; `open` names those the tree's open row is
   * about, drawn a little larger while the others step back, or is null when it is about none. An
   * open item with nothing to draw yet is waiting for its faces: the others stay as they are, and
   * their labels take no press meant for a face.
   */
  set(items: readonly ItemSymbols[], open: ReadonlySet<string> | null): void {
    this.clear();
    this.items = items;
    if (items.length === 0) return;
    const emphasis = items.some((item) => open?.has(item.id) === true) ? open : null;
    const byShape = new Map<GlyphShape, { glyph: Glyph; item: number; colour: Color; open: boolean }[]>();
    items.forEach((item, k) => {
      const isOpen = emphasis?.has(item.id) === true;
      const colour = new Color(FAMILY_COLOURS[item.family]);
      if (emphasis !== null && !isOpen) colour.lerp(QUIET, QUIET_SHARE);
      for (const glyph of item.glyphs) {
        const same = byShape.get(glyph.shape) ?? [];
        same.push({ glyph, item: k, colour, open: isOpen });
        byShape.set(glyph.shape, same);
      }
      for (const { points, wide, faces } of item.lines) {
        if (points.length < 6) continue;
        const geometry = new LineSegmentsGeometry();
        geometry.setPositions(points);
        const material = new LineMaterial({ linewidth: wide ? 4 : 1.6, color: colour });
        // Over the outlines and the selection's own lines, which lie on the same edges.
        const drawn = new LineSegments2(geometry, material);
        drawn.renderOrder = 4;
        this.group.add(drawn);
        this.lines.push({ drawn, faces });
      }
    });
    for (const [shape, marks] of byShape) {
      const solid = this.solids.get(shape) ?? solidOf(shape);
      this.solids.set(shape, solid);
      // Both are drawn after the model, the faint one first and only where the model is in front.
      const behind = new InstancedMesh(
        solid,
        new MeshLambertMaterial({ transparent: true, opacity: SINGLE.has(shape) ? BEHIND.single : BEHIND.field, depthFunc: GreaterDepth, depthWrite: false }),
        marks.length,
      );
      const mesh = new InstancedMesh(solid, new MeshLambertMaterial({ transparent: true }), marks.length);
      behind.renderOrder = 5;
      mesh.renderOrder = 6;
      for (const drawn of [behind, mesh]) {
        // The instances move with the zoom, so no sphere round them holds for the next frame.
        drawn.frustumCulled = false;
        marks.forEach(({ colour }, index) => {
          drawn.setColorAt(index, colour);
        });
        this.group.add(drawn);
        this.meshes.push(drawn);
      }
      marks.forEach((mark, index) => {
        this.marks.push({ ...mark, mesh, behind, index });
      });
    }
    this.scene.add(this.group);
    items.forEach((item, k) => {
      const isOpen = emphasis?.has(item.id) === true;
      if (emphasis !== null && !isOpen) return;
      this.labels.push({ element: this.label(item, open === null), item: k, size: null });
    });
    const waits = ({ item }: Label) => items[item]?.glyphs.some((glyph) => glyph.shape === "dot") === true;
    this.labels.sort((a, b) => Number(waits(b)) - Number(waits(a)));
    this.layer.append(...this.labels.map((l) => l.element));
  }

  /** The item's name and value. The tree lists the same items for the keyboard and for a screen reader, so it is hidden from both. */
  private label(item: ItemSymbols, opens: boolean): HTMLElement {
    const element = document.createElement("div");
    element.className = `viewer-symbol viewer-symbol-${item.family}`;
    element.setAttribute("aria-hidden", "true");
    const name = document.createElement("b");
    name.textContent = item.name;
    element.append(name);
    if (item.value !== "") {
      const value = document.createElement("span");
      value.textContent = item.value;
      element.append(value);
    }
    if (opens) {
      element.classList.add("viewer-symbol-opens");
      element.addEventListener("click", () => this.onOpen(item.id));
    }
    element.hidden = true;
    return element;
  }

  clear(): void {
    this.scene.remove(this.group);
    for (const mesh of this.meshes) {
      (mesh.material as MeshLambertMaterial).dispose();
      mesh.dispose();
    }
    for (const { drawn } of this.lines) {
      drawn.geometry.dispose();
      drawn.material.dispose();
    }
    for (const { element } of this.labels) element.remove();
    this.group.clear();
    this.items = [];
    this.marks = [];
    this.meshes = [];
    this.lines = [];
    this.labels = [];
  }

  dispose(): void {
    this.clear();
    for (const solid of this.solids.values()) solid.dispose();
    this.solids.clear();
  }

  /** How long a mark is drawn, in metres, for the camera as it stands. */
  private lengthOf({ glyph, open }: Pick<Placed, "glyph" | "open">, camera: PerspectiveCamera, height: number): number {
    const away = -new Vector3(...glyph.at).applyMatrix4(camera.matrixWorldInverse).z;
    const pixel = (2 * Math.max(away, 0) * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(height, 1);
    return Math.min(PIXELS[glyph.shape] * glyph.share * (open ? 1.15 : 1) * pixel, glyph.room);
  }

  /** The end of a mark that is on or nearest the model, for its length. */
  private static baseOf(glyph: Glyph, length: number): Vector3 {
    const [along, base] = [new Vector3(...glyph.along), new Vector3(...glyph.at)];
    if (glyph.end === "tip") base.addScaledVector(along, -length);
    if (glyph.end === "middle") base.addScaledVector(along, -length / 2);
    if (glyph.normal !== undefined) {
      const normal = new Vector3(...glyph.normal);
      const flat = 1 - Math.abs(normal.dot(along));
      base.addScaledVector(normal, length * lying(glyph.shape) * flat);
    }
    return base;
  }

  private static goneWith(glyph: Glyph, shown: Shown): boolean {
    if (glyph.faces.length > 0 && glyph.faces.every((tag) => shown.hiddenFaces.has(tag))) return true;
    return glyph.normal !== undefined && shown.cutAway(...glyph.at);
  }

  /** Sizes the marks for the camera; ModelView calls it before each frame is drawn. */
  update(camera: PerspectiveCamera, width: number, height: number, shown: Shown): void {
    if (this.empty) return;
    camera.updateMatrixWorld();
    const matrix = new Matrix4();
    const turn = new Quaternion();
    for (const mark of this.marks) {
      const { glyph, mesh, behind, index } = mark;
      if (SymbolLayer.goneWith(glyph, shown)) matrix.copy(NONE);
      else {
        const length = this.lengthOf(mark, camera, height);
        turn.setFromUnitVectors(UP, new Vector3(...glyph.along));
        matrix.compose(SymbolLayer.baseOf(glyph, length), turn, new Vector3(length, length, length));
      }
      mesh.setMatrixAt(index, matrix);
      behind.setMatrixAt(index, matrix);
    }
    for (const mesh of this.meshes) mesh.instanceMatrix.needsUpdate = true;
    for (const { drawn, faces } of this.lines) {
      drawn.material.resolution.set(width, height);
      drawn.visible = faces.length === 0 || faces.some((tag) => !shown.hiddenFaces.has(tag));
    }
  }

  /** Where a mark is on screen now, in CSS pixels: the end at the model and the outer one; null behind the camera. */
  private onScreen(mark: Placed, camera: PerspectiveCamera, width: number, height: number) {
    const { glyph } = mark;
    const length = this.lengthOf(mark, camera, height);
    const base = SymbolLayer.baseOf(glyph, length);
    // A curved arrow is a ring about its axis: it has no far end.
    const reach = glyph.shape === "turn" ? 0.3 * length : length;
    const [tail, tip] = [base.clone().project(camera), base.clone().addScaledVector(new Vector3(...glyph.along), reach).project(camera)];
    if (tail.z > 1 || tip.z > 1) return null;
    const at = (p: Vector3) => ({ x: ((p.x + 1) / 2) * width, y: ((1 - p.y) / 2) * height });
    const [outer, inner] = glyph.end === "tip" ? [at(tail), at(tip)] : [at(tip), at(tail)];
    // What a label should not cover: the mark's line, or the ring of a curved arrow.
    const line = [outer, inner, { x: (outer.x + inner.x) / 2, y: (outer.y + inner.y) / 2 }];
    if (glyph.shape === "turn") {
      const turned = new Quaternion().setFromUnitVectors(UP, new Vector3(...glyph.along));
      line.push(...[0, 0.2, 0.4, 0.6, 0.8, 1].map((t) => at(arc(t).multiplyScalar(length).applyQuaternion(turned).add(base).project(camera))));
    }
    return { mark, outer, inner, line };
  }

  /**
   * Puts each label by the outer end of one of its item's marks, one on the side turned to the
   * viewer where there is one, going on the way the mark leaves the model, and where it covers the
   * fewest marks. The labels of items still without a value are placed first. None is put under what
   * stands `over` the canvas, the tools and the cards (M22.37): where every place of an item's is,
   * its label stands beside that thing, and a mark wholly under it is not named.
   * A label that finds no free place is left out: turning or zooming the model, or opening the
   * item, shows it.
   */
  placeLabels(camera: PerspectiveCamera, width: number, height: number, shown: Shown, over: readonly LabelBox[] = []): void {
    if (this.labels.length === 0) return;
    const under = ({ x, y }: { x: number; y: number }) => over.some((box) => x > box.left && x < box.right && y > box.top && y < box.bottom);
    const drawn = this.marks
      .filter((mark) => !SymbolLayer.goneWith(mark.glyph, shown))
      .flatMap((mark) => this.onScreen(mark, camera, width, height) ?? [])
      .filter(({ outer: { x, y } }) => x >= 0 && x <= width && y >= 0 && y <= height)
      .filter(({ line }) => !line.every(under));
    const points = drawn.flatMap(({ line }) => line);
    const taken: LabelBox[] = [];
    for (const label of this.labels) {
      const places = drawn
        .filter(({ mark }) => mark.item === label.item)
        .map(({ mark: { glyph }, outer, inner }) => {
          const facing =
            glyph.normal === undefined || new Vector3(...glyph.normal).dot(camera.position.clone().sub(new Vector3(...glyph.at))) > 0;
          const long = Math.hypot(outer.x - inner.x, outer.y - inner.y) || 1;
          return {
            ...outer,
            out: { x: (outer.x - inner.x) / long, y: (outer.y - inner.y) / long },
            // The resultant before the field round it, then what faces the viewer, then the highest.
            rank: (SINGLE.has(glyph.shape) ? 4 : 0) + (facing ? 2 : 0),
          };
        })
        .sort((a, b) => b.rank - a.rank || a.y - b.y);
      const { element } = label;
      // Shown to be measured, once: its words do not change.
      element.hidden = false;
      label.size ??= { width: element.offsetWidth, height: element.offsetHeight };
      const { width: w, height: h } = label.size;
      const beside = places
        .slice(0, 12)
        .flatMap(({ x, y, out }) => {
          const clear = 5 + (w / 2) * Math.abs(out.x) + (h / 2) * Math.abs(out.y);
          return [
            [x + clear * out.x - w / 2, y + clear * out.y - h / 2],
            [x - w / 2, y - h - 6],
            [x + 8, y - h / 2],
            [x - w - 8, y - h / 2],
            [x - w / 2, y + 8],
          ].map(([left = 0, top = 0]): LabelBox => {
            const inLeft = Math.min(Math.max(left, 4), Math.max(width - w - 4, 4));
            const inTop = Math.min(Math.max(top, 4), Math.max(height - h - 4, 4));
            return { left: inLeft, top: inTop, right: inLeft + w, bottom: inTop + h };
          });
        });
      const busy = [...taken, ...over];
      const free = beside.filter((box) => !busy.some((other) => meets(box, other)));
      const moved = () => beside.filter((box) => over.some((other) => meets(box, other))).flatMap((box) => movedClear(box, busy, width, height) ?? []);
      let [best, fewest] = [null as LabelBox | null, Infinity];
      for (const box of free.length > 0 ? free : moved()) {
        const covers = points.filter(({ x, y }) => x > box.left && x < box.right && y > box.top && y < box.bottom).length;
        if (covers < fewest) [best, fewest] = [box, covers];
      }
      element.hidden = best === null;
      if (best === null) continue;
      taken.push({ left: best.left - GAP, top: best.top - GAP, right: best.right + GAP, bottom: best.bottom + GAP });
      element.style.transform = `translate(${Math.round(best.left)}px, ${Math.round(best.top)}px)`;
    }
  }
}
