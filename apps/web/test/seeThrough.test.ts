// SPDX-License-Identifier: AGPL-3.0-or-later
// A body's own see-through (M22.8, SPEC 3.3 and 3.5) in the three.js scene the viewer draws.
// jsdom has no WebGL, so the renderer is a stand-in that keeps the scene it is asked to draw;
// the scene, its meshes, materials and shaders are three.js's own.

import { BufferAttribute, type BufferGeometry, Mesh, type MeshBasicMaterial, type MeshStandardMaterial, type Scene, type WebGLProgramParametersWithUniforms } from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DISPLAY_STYLES } from "../src/layout/Viewer";
import { parseDisplayMesh } from "../src/viewer/displayMesh";
import { type DisplayStyle, ModelView } from "../src/viewer/ModelView";
import { readFixture } from "./fixtures";

const drawn = vi.hoisted(() => ({ scenes: [] as unknown[] }));

vi.mock("three", async (original) => {
  const three = await original<typeof import("three")>();
  class StandInRenderer {
    readonly domElement = document.createElement("canvas");
    setPixelRatio() {}
    getPixelRatio() {
      return 1;
    }
    setClearColor() {}
    setSize() {}
    getSize(size: InstanceType<typeof three.Vector2>) {
      return size.set(1, 1);
    }
    render(scene: unknown) {
      drawn.scenes.push(scene);
    }
    dispose() {}
  }
  return { ...three, WebGLRenderer: StandInRenderer };
});

// The tutorial plate's two faces: face 3, flat, and face 7, the hole's wall.
const plate = parseDisplayMesh(readFixture("display-two-faces.bin"));

/** Frames asked for and not yet drawn: the test draws them when it looks. */
let frames: FrameRequestCallback[] = [];

beforeEach(() => {
  drawn.scenes = [];
  frames = [];
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
  vi.stubGlobal("cancelAnimationFrame", () => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

/** The scene as it is drawn now: the frames asked for are drawn, and the last one is read. */
function scene(): Scene {
  const due = frames;
  frames = [];
  for (const frame of due) frame(0);
  const last = drawn.scenes.at(-1);
  if (last === undefined) throw new Error("Nothing was drawn.");
  return last as Scene;
}

/** The model's surfaces: the meshes on the display mesh's geometry, solid part first. */
function surfaces(view: Scene) {
  const meshes = view.children.filter(
    (child): child is Mesh<BufferGeometry, MeshStandardMaterial> => child instanceof Mesh && child.geometry.getAttribute("seeThrough") !== undefined,
  );
  const [solid, clear] = meshes.filter((mesh) => mesh.material.type === "MeshStandardMaterial");
  if (solid === undefined || clear === undefined) throw new Error("The model is not drawn in two parts.");
  return { solid, clear, all: meshes };
}

/** Each vertex's see-through mark, face by face. */
function marks(mesh: Mesh<BufferGeometry, MeshStandardMaterial>): Map<number, number[]> {
  const attribute = mesh.geometry.getAttribute("seeThrough");
  if (!(attribute instanceof BufferAttribute)) throw new Error("No see-through marks.");
  return new Map(
    plate.faces.map((face) => [face.tag, [...new Set(Array.from({ length: face.vertexCount }, (_, k) => attribute.getX(face.firstVertex + k)))]]),
  );
}

/** What a material's shader becomes, from a shader of the lines its compile hook looks for. */
function compiled(material: MeshStandardMaterial | MeshBasicMaterial) {
  const shader = {
    uniforms: {},
    vertexShader: "#include <common>\n#include <begin_vertex>",
    fragmentShader: "#include <common>\nvoid main() {",
  } as unknown as WebGLProgramParametersWithUniforms;
  material.onBeforeCompile(shader, undefined as never);
  return shader as unknown as { uniforms: Record<string, { value: unknown }>; vertexShader: string; fragmentShader: string };
}

/** How a material draws, as the display style sets it. */
function look(material: MeshStandardMaterial) {
  return { transparent: material.transparent, opacity: material.opacity, depthWrite: material.depthWrite, colorWrite: material.colorWrite };
}

function viewer(): ModelView {
  const host = document.createElement("div");
  document.body.appendChild(host);
  return new ModelView(host, { onHover: () => {}, onPick: () => {} });
}

/** How the whole model is drawn in each style with no body see-through: today's looks. */
const STYLE_LOOKS: Record<DisplayStyle, ReturnType<typeof look>> = {
  shadedEdges: { transparent: false, opacity: 1, depthWrite: true, colorWrite: true },
  shaded: { transparent: false, opacity: 1, depthWrite: true, colorWrite: true },
  transparent: { transparent: true, opacity: 0.35, depthWrite: false, colorWrite: true },
  hiddenLines: { transparent: false, opacity: 1, depthWrite: true, colorWrite: false },
};

describe("a body's own see-through (M22.8)", () => {
  it("draws the see-through body's faces see-through and the others solid", () => {
    const view = viewer();
    view.setMesh(plate);
    view.setSeeThroughFaces(new Set([7]));
    const { solid, clear, all } = surfaces(scene());
    // One geometry, drawn twice: once for the solid faces, once for the see-through ones.
    expect(all).toHaveLength(2);
    expect(clear.geometry).toBe(solid.geometry);
    expect(marks(solid)).toEqual(
      new Map([
        [3, [0]],
        [7, [1]],
      ]),
    );
    // Each part keeps only its own faces: the shaders are one, the part a uniform of its own.
    const solidShader = compiled(solid.material);
    const clearShader = compiled(clear.material);
    expect(solidShader.uniforms.seeThroughPart?.value).toBe(0);
    expect(clearShader.uniforms.seeThroughPart?.value).toBe(1);
    expect(clearShader.fragmentShader).toBe(solidShader.fragmentShader);
    expect(solidShader.fragmentShader).toContain("if (vShown < 0.5 || abs(vSeeThrough - seeThroughPart) > 0.5) discard;");
    expect(solidShader.vertexShader).toContain("vSeeThrough = seeThrough;");
    // The see-through part is drawn after every solid thing, faint, and hides nothing behind it.
    expect(clear.visible).toBe(true);
    expect(look(clear.material)).toEqual({ transparent: true, opacity: 0.35, depthWrite: false, colorWrite: true });
    expect(look(solid.material)).toEqual(STYLE_LOOKS.shadedEdges);
    view.dispose();
  });

  it("draws nothing see-through until a body is, and everything solid again when none is", () => {
    const view = viewer();
    view.setMesh(plate);
    let { solid, clear } = surfaces(scene());
    expect(marks(solid)).toEqual(
      new Map([
        [3, [0]],
        [7, [0]],
      ]),
    );
    expect(clear.visible).toBe(false);
    view.setSeeThroughFaces(new Set([3, 7]));
    ({ solid, clear } = surfaces(scene()));
    expect(marks(solid)).toEqual(
      new Map([
        [3, [1]],
        [7, [1]],
      ]),
    );
    expect(clear.visible).toBe(true);
    view.setSeeThroughFaces(new Set());
    ({ solid, clear } = surfaces(scene()));
    expect(marks(solid)).toEqual(
      new Map([
        [3, [0]],
        [7, [0]],
      ]),
    );
    expect(clear.visible).toBe(false);
    view.dispose();
  });

  it("keeps each render mode of F6 on the rest, and the see-through body see-through in each", () => {
    const view = viewer();
    view.setMesh(plate);
    view.setSeeThroughFaces(new Set([7]));
    for (const { style } of DISPLAY_STYLES) {
      view.setDisplayStyle(style);
      const { solid, clear } = surfaces(scene());
      // The rest is drawn as the style draws the whole model when no body is see-through.
      expect({ style, ...look(solid.material) }).toEqual({ style, ...STYLE_LOOKS[style] });
      // As lines alone the see-through body draws no colour and hides nothing: its lines and
      // those behind it show. In every other style its faces are drawn see-through.
      expect({ style, visible: clear.visible, ...look(clear.material) }).toEqual({
        style,
        visible: style !== "hiddenLines",
        transparent: true,
        opacity: 0.35,
        depthWrite: false,
        colorWrite: true,
      });
    }
    // And with no body see-through, each style draws the whole model as it always has.
    view.setSeeThroughFaces(new Set());
    for (const { style } of DISPLAY_STYLES) {
      view.setDisplayStyle(style);
      const { solid, clear } = surfaces(scene());
      expect({ style, ...look(solid.material) }).toEqual({ style, ...STYLE_LOOKS[style] });
      expect(clear.visible).toBe(false);
    }
    view.dispose();
  });

  it("keeps the see-through faces on the next model of the geometry, as the hidden faces are kept", () => {
    const view = viewer();
    view.setMesh(plate);
    view.setSeeThroughFaces(new Set([7]));
    view.setHiddenFaces(new Set([3]));
    // The mesh, or a run's results, drawn next: the same faces by their tags.
    view.setMesh(plate, "elements", true, new Float32Array(plate.positions.length / 3).fill(0.5));
    const { solid, clear } = surfaces(scene());
    expect(marks(solid).get(7)).toEqual([1]);
    expect(clear.visible).toBe(true);
    // The results' bands colour the see-through part as they colour the solid one.
    expect(clear.material.map).not.toBeNull();
    expect(clear.material.map).toBe(solid.material.map);
    view.dispose();
  });

  it("fills the cut's opening from the solid faces only", () => {
    const view = viewer();
    view.setMesh(plate);
    view.setSeeThroughFaces(new Set([7]));
    view.setCut({
      plane: { normal: [1, 0, 0], offset: 0.05 },
      positions: new Float32Array(9),
      indices: new Uint32Array([0, 1, 2]),
      coordinates: new Float32Array(3),
    });
    const drawnNow = scene();
    const { solid } = surfaces(drawnNow);
    const cap = drawnNow.children.find(
      (child): child is Mesh<BufferGeometry, MeshBasicMaterial> =>
        child instanceof Mesh && child.geometry === solid.geometry && child.material.type === "MeshBasicMaterial",
    );
    if (cap === undefined) throw new Error("No cap.");
    // A see-through body's back faces are seen through its own faces, never filled solid.
    expect(compiled(cap.material).uniforms.seeThroughPart?.value).toBe(0);
    view.dispose();
  });
});
