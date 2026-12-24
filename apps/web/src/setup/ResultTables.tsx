// SPDX-License-Identifier: AGPL-3.0-or-later
// The Run panel's tables (SPEC 11.3, 11.7; M21.11, ADR-307): the result summary, every quantity
// the run keeps with its smallest and largest value and where each is, and the bodies' volumes,
// masses and centres of gravity, each with its CSV. The rows are the run's stored summary
// (src/viewer/resultTables.ts), shown in the result's display units. Since M25.7a each is drawn
// in a fold of the run's panel, in the shared controls' table (../ui).

import type { SolveResult } from "@clearfea/spec";
import { saveBlob } from "../saveBlob";
import { Button } from "../ui";
import { fromSi } from "../units/convert";
import { useSystemUnit } from "../units/system";
import { SAFETY_FACTOR_CAP } from "../viewer/resultFields";
import { placeWithoutRoundOff, rangeScale, withoutRoundOff } from "../viewer/roundOff";
import {
  type BodyRow,
  bodiesCsv,
  bodyRows,
  centreShown,
  placeScale,
  modelTotal,
  type SummaryRow,
  summaryCsv,
  summaryRows,
  type TableEnd,
  type TableUnits,
  unitOf,
  volumeIn,
} from "../viewer/resultTables";

/** Four significant figures, as the Run panel's other figures. */
function four(value: number): string {
  return String(Number(value.toPrecision(4)));
}

function saveCsv(text: string, name: string): void {
  saveBlob(new Blob([text], { type: "text/csv;charset=utf-8" }), name);
}

function Place({ end, length, size }: { end: TableEnd; length: string; size: number }) {
  return (
    <span className="run-place">
      node {end.node} at ({placeWithoutRoundOff(end.position, size).map((p) => four(fromSi(p, length, "length"))).join(", ")}) {length}
    </span>
  );
}

/**
 * The result summary table (SPEC 11.7): one row per quantity, in the menu's order, with its
 * smallest and largest value over the mesh's nodes and where each is. Tensor components are in
 * the global axes, as the run keeps them. A run solved before M21.11 has none. Drawn in a fold of
 * the run's panel since M25.7a, which names it.
 */
export function SummaryTable({ result, units, fileName }: { result: SolveResult; units: TableUnits; fileName: string }) {
  const rows = summaryRows(result);
  if (rows === null) {
    return <p className="run-text">This run was solved before the summary table was kept. Run it again to see it.</p>;
  }
  const size = placeScale(result);
  return (
    <>
      <table className="ui-table run-table">
        <caption className="ui-vh">Result summary table</caption>
        <thead>
          <tr>
            <th scope="col">Quantity</th>
            <th scope="col" className="ui-table-number">
              Smallest
            </th>
            <th scope="col" className="ui-table-number">
              Largest
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row: SummaryRow) => {
            const unit = unitOf(row.kind, units);
            const scale = rangeScale({ min: row.min.value, max: row.max.value });
            const shown = (v: number) => row.quantity === "safetyFactor" && v >= SAFETY_FACTOR_CAP ? `${SAFETY_FACTOR_CAP} or more` : `${four(fromSi(withoutRoundOff(v, scale), unit, row.kind))}${unit === "1" ? "" : ` ${unit}`}`;
            return (
              <tr key={row.quantity}>
                <th scope="row">{row.label}</th>
                <td className="ui-table-number">
                  {shown(row.min.value)}
                  <br />
                  <Place end={row.min} length={units.length} size={size} />
                </td>
                <td className="ui-table-number">
                  {shown(row.max.value)}
                  <br />
                  <Place end={row.max} length={units.length} size={size} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="run-text">
        Values at the mesh's nodes, each at the first node that holds it, the node numbered as in the solver input;
        tensor components in the global axes. Stresses and strains are nodal-averaged, extrapolated from the
        integration points: the largest von Mises stress at the points is given with the largest above. A value under
        a millionth of the row's other is round-off and is shown as 0; the CSV holds it as solved.
      </p>
      <div className="run-buttons">
        <Button onClick={() => saveCsv(summaryCsv(rows, units), `${fileName}-summary.csv`)}>Result summary (CSV)</Button>
      </div>
    </>
  );
}

/**
 * Each body's volume, and its mass and centre of gravity where its material has a density, as
 * CalculiX integrated them over the body's elements (SPEC 11.3), then the whole model's. A run
 * solved before M21.11 has none. Drawn in the run panel's fold Mass properties since M25.7a.
 */
export function BodiesTable({
  result,
  length,
  nameOf,
  fileName,
}: {
  result: SolveResult;
  length: string;
  nameOf: (body: number) => string;
  fileName: string;
}) {
  const massUnit = useSystemUnit("mass");
  const rows = bodyRows(result, nameOf);
  if (rows === null) {
    return (
      <section aria-label="Mass and centre of gravity">
        <p className="run-text">This run was solved before the bodies' masses were kept. Run it again to see them.</p>
      </section>
    );
  }
  const total = modelTotal(rows);
  const cells = (r: Omit<BodyRow, "body" | "name">) => (
    <>
      <td className="ui-table-number">
        {four(volumeIn(r.volume, length))} {length}³
      </td>
      <td className="ui-table-number">{r.mass === null ? "no density" : `${four(fromSi(r.mass, massUnit, "mass"))} ${massUnit}`}</td>
      <td className="ui-table-number">
        {r.centre === null
          ? ""
          : `(${centreShown(r.centre, r.volume)
              .map((p) => four(fromSi(p, length, "length")))
              .join(", ")}) ${length}`}
      </td>
    </>
  );
  return (
    <section aria-label="Mass and centre of gravity">
      <table className="ui-table run-table" aria-label="Bodies' mass and centre of gravity">
        <thead>
          <tr>
            <th scope="col">Body</th>
            <th scope="col" className="ui-table-number">
              Volume
            </th>
            <th scope="col" className="ui-table-number">
              Mass
            </th>
            <th scope="col" className="ui-table-number">
              Centre of gravity
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.body}>
              <th scope="row">{r.name}</th>
              {cells(r)}
            </tr>
          ))}
          {total !== null && (
            <tr className="run-table-total">
              <th scope="row">Whole model</th>
              {cells(total)}
            </tr>
          )}
        </tbody>
      </table>
      <p className="run-text">
        As the solver integrated them over each body's elements on the undeformed mesh: the mesh's volume, not the
        geometry's. A body whose material has no density has no mass; enter one under Materials and run again.
      </p>
      <div className="run-buttons">
        <Button onClick={() => saveCsv(bodiesCsv(rows, { length, mass: massUnit }), `${fileName}-bodies.csv`)}>
          Mass and centre of gravity (CSV)
        </Button>
      </div>
    </section>
  );
}
