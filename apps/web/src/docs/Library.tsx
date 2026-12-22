// SPDX-License-Identifier: AGPL-3.0-or-later
// The examples and the verification cases as the docs page lists them (M24.29, ADR-391): drawn
// from the repository's own records, the examples' manifest and verification/case-checks.json, so
// that an example or a case added there is listed here with nothing to write. What a server holds
// of them is for its start page to say; a link here opens the same read-only page.

import { useEffect, useState } from "react";
import manifest from "../../../../packages/spec/samples/manifest.json";
import { pictureUrl } from "../home/pictures";
import { casePath } from "../pages";
import { examplePath } from "../visit/address";

/** Every example with its picture and its summary, each opening read-only in the workbench. */
export function ExampleCards() {
  return (
    <ul className="docs-examples" aria-label="Examples">
      {manifest.examples.map((example) => {
        const picture = pictureUrl(example.id);
        return (
          <li key={example.id}>
            <a href={examplePath(example.id)}>
              {picture !== null && <img src={picture} alt="" width={480} height={300} loading="lazy" decoding="async" />}
              <strong>{example.title}</strong>
            </a>
            <p>{example.summary}</p>
          </li>
        );
      })}
    </ul>
  );
}

interface CaseRow {
  id: string;
  title: string;
  checks: number;
}

/** The cases of verification/case-checks.json: V-01 onwards, then the two acceptance cases. */
export function caseRows(file: { cases: Record<string, { title: string; checks: unknown[] }> }): CaseRow[] {
  const rows = Object.entries(file.cases).map(([id, held]) => ({ id, title: held.title, checks: held.checks.length }));
  const verification = (row: CaseRow) => row.id.startsWith("V-");
  return [...rows.filter(verification), ...rows.filter((row) => !verification(row))];
}

/** Every verification case with its number of checks, each opening its own page. */
export function CaseTable() {
  const [rows, setRows] = useState<readonly CaseRow[] | null>(null);
  useEffect(() => {
    let current = true;
    void import("../../../../verification/case-checks.json").then((file) => {
      if (current) setRows(caseRows(file.default));
    });
    return () => {
      current = false;
    };
  }, []);
  if (rows === null) return null;
  return (
    <div className="markdown">
      <div className="markdown-table">
        <table aria-label="Verification cases">
          <thead>
            <tr>
              <th>Case</th>
              <th>Title</th>
              <th className="home-number">Checked values</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <th scope="row">
                  <a href={casePath(row.id)}>{row.id}</a>
                </th>
                <td>{row.title}</td>
                <td className="home-number">{row.checks}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
