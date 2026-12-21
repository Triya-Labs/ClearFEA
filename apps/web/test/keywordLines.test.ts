// SPDX-License-Identifier: AGPL-3.0-or-later
// The keyword preview's reader (M22.10, ADR-365): the lines of solver input each item wrote, read
// from the decks the deck generator's snapshot tests hold (worker/tests/snapshots/deck/), by the
// comment line it writes before each item. Each kind's lines below were read off its deck by hand.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DATA_SHOWN, type DeckLine, KeywordReader, keywordLines, MARKED_KINDS, readKeywordLines } from "../src/setup/keywordLines";

const DECKS = join(__dirname, "../../../worker/tests/snapshots/deck");
const deck = (name: string) => readFileSync(join(DECKS, name), "utf8");
const GAP: DeckLine = { kind: "gap" };
const text = (lines: readonly DeckLine[] | undefined) =>
  (lines ?? []).map((l) => (l.kind === "line" ? l.text : l.kind === "gap" ? "GAP" : `more(${l.count})`));
const lines = (...entries: (string | DeckLine)[]): DeckLine[] => entries.map((e) => (typeof e === "string" ? { kind: "line", text: e } : e));

/** One item of each kind the snapshot decks hold: its deck, its id and its lines. */
const CASES: [string, string, (string | DeckLine)[]][] = [
  // Cylindrical support
  ["bearing-c3d10.inp", "outside", [
    "** Cylindrical support outside \"Outside\", faces 2: radial fixed, tangential free, axial free;",
    "** axes 2: point (6.27177210742658e-18, 0.0, 0.01) m, direction (0.0, 0.0, 1.0), radius 0.06",
    "** m",
    "*NSET, NSET=S1",
    "2, 3, 4, 6, 9, 10, 11, 13, 14, 28, 30, 31, 32, 34, 35, 46",
    "47, 48, 51, 52, 53, 64, 66, 67, 68",
  ]],
  // Frictionless support
  ["bearing-c3d10.inp", "sym", [
    "** Frictionless support sym \"Symmetry\", faces 3, 4; normals 3: (0.0, -1.0, 0.0); 4: (0.0, -1.0, 0.0)",
    "*NSET, NSET=S2",
    "1, 2, 5, 11, 12, 13, 23, 24, 25, 32, 33, 34, 41, 42, 43, 46",
    "47, 51, 54, 55, 57, 58, 59, 61, 64, 66, 69, 70, 71, 73",
  ]],
  // Material
  ["bearing-c3d10.inp", "steel", [
    "** Material steel \"Structural steel\"",
    "*MATERIAL, NAME=M1",
    "*ELASTIC",
    "200000000000.0, 0.3",
    GAP,
    "*SOLID SECTION, ELSET=B1, MATERIAL=M1",
  ]],
  // Bearing load
  ["bearing-c3d10.inp", "bearing-1", [
    "** Bearing load bearing-1 \"Pin\", faces 1: (0.0 kN, 2.0 kN, 0.0 kN) = (0.0, 2000.0, 0.0) N on",
    "** a bore of radius 0.04 m about the axis through (3.24446521637167e-18,",
    "** 1.73472347597681e-18, 0.01) m along (0.0, 0.0, 1.0); peak pressure 1600097.7775462237 Pa,",
    "** p0 cos(theta) on the half the force pushes on, written as nodal loads; across the force",
    "** 0.01351053856571028 N",
  ]],
  // Fixed support
  ["bonded-c3d10.inp", "fixed-1", [
    "** Fixed support fixed-1 \"Base\", faces 2",
    "*NSET, NSET=S1",
    "1, 2, 3, 4, 9, 10, 11, 12, 13, 14",
    GAP,
    "*BOUNDARY",
    "S1, 1, 3",
  ]],
  // Pressure
  ["bonded-c3d10.inp", "pressure-1", [
    "** Pressure pressure-1 \"Top\", faces 4, 5, 6: 1.0 MPa = 1000000.0 Pa",
  ]],
  // Prescribed displacement
  ["edge-supports-c3d10.inp", "line", [
    "** Prescribed displacement line \"Moved line\", edges 3: x free, y 0.1 mm = 0.0001 m, z 0.0 in = 0.0 m",
    "*NSET, NSET=S2",
    "4, 5, 13",
  ]],
  // Elastic support
  ["elastic-c3d10.inp", "elastic-1", [
    "** Elastic support elastic-1 \"Foundation\", faces 4: foundation stiffness 500.0 lbf/in³ = 135723568.7631567 N/m^3",
    "*NSET, NSET=S2",
    "1, 2, 3, 4, 5, 6, 9, 10, 11, 13, 14",
    GAP,
    "*NODE PRINT, NSET=S2, GLOBAL=YES",
  ]],
  // Force
  ["elastic-sym-c3d10.inp", "force-1", [
    "** Force force-1 \"Push\", faces 4: (10.0 N, 100.0 N, -50.0 N) = (10.0, 100.0, -50.0) N, spread over the faces by area",
  ]],
  // Fixed temperature
  ["heat-bonded-c3d10.inp", "hot-1", [
    "** Fixed temperature hot-1 \"Hot side\", faces 2: 100.0 °C = 373.15 K",
    "*NSET, NSET=T1",
    "1, 2, 3, 4, 9, 10, 11, 12, 13, 14",
    GAP,
    "*BOUNDARY",
    "T1, 11, 11, 373.15",
  ]],
  // Convection
  ["heat-bonded-c3d10.inp", "h-1", [
    "** Convection h-1 \"Air\", faces 6: 5.0 BTU/(h·ft²·°F) = 28.39131670556744 W/(m²·K) to 68.0 °F = 293.15000000000003 K",
  ]],
  // Heat flux
  ["heat-loads-c3d10.inp", "q-1", [
    "** Heat flux q-1 \"Heater\", faces 2: 20.0 kW/m² = 20000.0 W/m² into the body",
  ]],
  // Heat generation
  ["heat-loads-c3d10.inp", "g-1", [
    "** Heat generation g-1 \"Coil\", bodies 1: 1000.0 kW/m³ = 1000000.0 W/m³",
  ]],
  // Radiation
  ["heat-loads-c3d10.inp", "r-1", [
    "** Radiation r-1 \"Sky\", faces 4: emissivity 0.8 to 300.0 K = 300.0 K",
  ]],
  // Hydrostatic pressure
  ["hex-hydrostatic-c3d20r.inp", "hydrostatic-1", [
    "** Hydrostatic pressure hydrostatic-1 \"Water\", faces 2, 3: fluid density 1.0 g/cm³ = 1000.0 kg/m^3",
    "** gravity (0.0 g, -32.17404855643045 ft/s², 0.0 m/s²) = (0.0, -9.806650000000001, 0.0) m/s^2",
    "** free surface through (3.0 in, 0.6 cm, 0.0 mm) = (0.07619999999999999, 0.006, 0.0) m, pressure written as nodal loads",
  ]],
  // Line load
  ["hex-line-c3d20r.inp", "line-1", [
    "** Line load line-1 \"Top edges\", edges 1, 3: (0.0 N/mm, 0.0 N/mm, -2.5 N/mm) = (0.0, 0.0, -2500.0) N/m",
    "** along 0.030000000000000002 m of edges, a total of (0.0, 0.0, -75.0) N, written as nodal loads",
  ]],
  // Gravity
  ["hex-loads-c3d20r.inp", "gravity-1", [
    "** Gravity gravity-1 \"Weight\": (0.0 g, -1.0 g, 0.0 g) = (0.0, -9.80665, 0.0) m/s^2",
  ]],
  // Centrifugal load
  ["hex-loads-c3d20r.inp", "spin-1", [
    "** Centrifugal load spin-1 \"Spin\": 3000.0 rpm = 314.1592653589793 rad/s about the axis through",
    "** (0.005, 0.0, 0.0) m along (0.0, 0.6, 0.8)",
  ]],
  // Pressure by formula
  ["hex-pressure-formula-c3d20r.inp", "formula-1", [
    "** Pressure by formula formula-1 \"Water by formula\", faces 2, 3: p(x, y, z) = max(0,",
    "** 9.80665*(6 - y)) + 0.5*x (kPa, x, y and z in mm, global axes), on the undeformed faces,",
    "** positive towards the body, written as nodal loads",
  ]],
  // Remote load
  ["hex-remote-c3d20r.inp", "remote-1", [
    "** Remote load remote-1 \"Pipe load\", faces 3, 4: at (1.0 in, 0.5 in, -2.0 in) = (0.0254, 0.0127, -0.0508) m",
    "** force (2.0 kN, -150.0 lbf, 0.0 kN) = (2000.0, -667.233242289075, 0.0) N",
    "** moment (15.0 N·m, -80.0 lbf·in, 0.02 kN·m) = (15.0, -9.038786322209337, 20.0) N*m, carried to the faces as a linear traction",
  ]],
  // Load case
  ["load-cases-c3d10.inp", "lc-1", [
    "** Load case 1 \"Pressure\" (lc-1), step 1: loads pressure-1",
    GAP,
    "** Step 1: load case 1 \"Pressure\" (lc-1)",
    "*STEP",
    "*STATIC, SOLVER=PASTIX",
    "*BOUNDARY",
    "S1, 1, 3",
    "*DLOAD",
    "1, P1, 1000000.0",
    "2, P2, 1000000.0",
    "2, P4, 1000000.0",
    "*NODE FILE",
    "U",
    "*EL FILE",
    "S, E, ERR",
    "*EL PRINT, ELSET=B1",
    "S",
    "*NODE PRINT, NSET=RALL, GLOBAL=YES",
    "RF",
    "*EL PRINT, ELSET=B1, TOTALS=ONLY",
    "EVOL, EMAS",
    "*END STEP",
  ]],
  // Combination
  ["load-cases-c3d10.inp", "co-1", [
    "** Combination \"Ultimate\" (co-1): 1.35 x load case 1 + 1.5 x load case 3, worked out by",
    "** ClearFEA, not by CalculiX",
  ]],
  // Temperature change
  ["load-cases-thermal-c3d4.inp", "temperature-1", [
    "** Temperature change temperature-1 \"Cool down\": -90.0 °F = -50.0 K, every node from 0 to the change",
  ]],

];

/** Every mark the generator writes in a deck: an item's kind and id, or a load case's or combination's id. */
const MARK = new RegExp(`^\\*\\* (?:${MARKED_KINDS.join("|")}) (\\S+) "`);
function markedIds(text: string): Set<string> {
  const ids = new Set<string>();
  for (const line of text.split("\n")) {
    const item = MARK.exec(line);
    if (item?.[1] !== undefined) ids.add(item[1]);
    const bracketed = /^\*\* (?:Load case \d+|Step \d+: load case \d+|Combination) ".*" \(([^\s()]+)\)/.exec(line);
    if (bracketed?.[1] !== undefined) ids.add(bracketed[1]);
  }
  return ids;
}

describe("the lines each item wrote, from the snapshot decks", () => {
  it.each(CASES)("%s: %s", (name, id, expected) => {
    expect(text(keywordLines(deck(name)).get(id))).toEqual(text(lines(...expected)));
  });

  it("finds every marked item of every deck, each opening on its own mark and holding no other item's", () => {
    const names = readdirSync(DECKS).filter((n) => n.endsWith(".inp"));
    expect(names.length).toBeGreaterThan(60);
    for (const name of names) {
      const source = deck(name);
      const ids = markedIds(source);
      const items = keywordLines(source);
      expect(new Set(items.keys()), name).toEqual(ids);
      for (const [id, found] of items) {
        const first = found[0];
        expect(first?.kind === "line" && first.text.startsWith("** ") && first.text.includes(id), `${name} ${id}`).toBe(true);
        for (const line of found) {
          if (line.kind !== "line") continue;
          // Every line is the deck's own, word for word.
          expect(source.includes(line.text), `${name} ${id}: ${line.text}`).toBe(true);
          for (const other of markedIds(line.text)) expect(other, `${name} ${id}: ${line.text}`).toBe(id);
        }
      }
    }
  });

  it("reads a deck that streams in the same as a whole one", async () => {
    const source = deck("load-cases-c3d10.inp");
    const bytes = new TextEncoder().encode(source);
    // Cut into pieces that split lines and a character of two bytes.
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let k = 0; k < bytes.length; k += 37) controller.enqueue(bytes.slice(k, k + 37));
        controller.close();
      },
    });
    expect(await readKeywordLines(stream)).toEqual(keywordLines(source));
  });
});

describe("the reader's own rules", () => {
  it("shows a keyword's first data lines and counts the rest, at the item and further on", () => {
    const nodes = Array.from({ length: 30 }, (_, k) => `${k + 1}, ${k + 2}`);
    const held = Array.from({ length: 12 }, () => "S1, 1, 3");
    const items = keywordLines(
      ['** Fixed support fixed-1 "Base", faces 1', "*NSET, NSET=S1", ...nodes, "*NSET, NSET=RALL", "1, 2", "*STEP", "*BOUNDARY", ...held, "*END STEP"].join("\n"),
    );
    expect(text(items.get("fixed-1"))).toEqual([
      '** Fixed support fixed-1 "Base", faces 1',
      "*NSET, NSET=S1",
      ...nodes.slice(0, DATA_SHOWN),
      `more(${30 - DATA_SHOWN})`,
      "GAP",
      "*BOUNDARY",
      ...held.slice(0, DATA_SHOWN),
      `more(${12 - DATA_SHOWN})`,
    ]);
  });

  it("reads the kinds no snapshot deck holds, in the generator's words", () => {
    const items = keywordLines(
      [
        '** Symmetry sym "Mid-plane", faces 4; normals 4: (1.0, 0.0, 0.0)',
        "*NSET, NSET=S1",
        "1, 2, 3",
        "*NSET, NSET=RALL",
        "1, 2, 3",
        '** Acceleration a-1 "Braking": (2.0 g, 0.0 g, 0.0 g) = (19.6133, 0.0, 0.0) m/s^2, the bodies\'',
        "** inertia written as gravity of (-19.6133, -0.0, -0.0) m/s^2, added to the gravity loads",
        '** Heat flow f-1 "Coil", faces 2: 50.0 W = 50.0 W into the body,',
        "** a heat flux of 5000.0 W/m² over the 0.01 m² of the faces as the solver integrates them",
        '** Perfectly insulated i-1 "Back", faces 5: no heat crosses them, every face\'s default (nothing written)',
        "*STEP",
      ].join("\n"),
    );
    expect(text(items.get("sym"))).toEqual(['** Symmetry sym "Mid-plane", faces 4; normals 4: (1.0, 0.0, 0.0)', "*NSET, NSET=S1", "1, 2, 3"]);
    expect(text(items.get("a-1"))).toHaveLength(2);
    expect(text(items.get("f-1"))).toHaveLength(2);
    expect(text(items.get("i-1"))).toHaveLength(1);
  });

  it("reads an id that the generator's wrapping put on the mark's second line", () => {
    const name = "A load case whose name is long enough to push its id onto the next line";
    const items = keywordLines([`** Load case 1 "${name}"`, "** (lc-1), step 1: loads pressure-1", "*STEP"].join("\n"));
    expect(text(items.get("lc-1"))).toEqual([`** Load case 1 "${name}"`, "** (lc-1), step 1: loads pressure-1"]);
  });

  it("takes lines one at a time, as a deck streams in", () => {
    const reader = new KeywordReader();
    for (const line of ['** Pressure p-1 "Top", faces 7: 1.0 MPa = 1000000.0 Pa', "*STEP"]) reader.push(line);
    expect(text(reader.finish().get("p-1"))).toEqual(['** Pressure p-1 "Top", faces 7: 1.0 MPa = 1000000.0 Pa']);
  });
});
