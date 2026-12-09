// SPDX-License-Identifier: AGPL-3.0-or-later
// The dashboard's Month tab (M13.3, ADR-128; the Costs tab until M18.4, ADR-169): one calendar
// month's (UTC) machine time, jobs and solver time used, by user and by job type, beside what
// hosting takes each month used or not (the solver host and Cloudflare, set on the Settings tab).

import type { CostsResponse } from "@clearfea/spec";
import { useEffect, useState } from "react";
import { fetchCosts } from "../api/admin";
import { hours } from "./format";
import { JOB_TYPE_NAMES } from "./names";
import { Loading } from "../ui/Loading";

/** The last twelve calendar months in UTC, this one first, as `YYYY-MM`. */
function recentMonths(now = new Date()): string[] {
  return Array.from({ length: 12 }, (_, back) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7),
  );
}

/** A month such as "October 2026". */
function monthName(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** US cents as dollars, such as "$17.00". */
function dollars(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

type State = { kind: "loading" } | { kind: "loaded"; costs: CostsResponse } | { kind: "problem"; problem: string };

export function MonthTab({ onSignedOut }: { onSignedOut: (notice?: string) => void }) {
  const months = recentMonths();
  const [month, setMonth] = useState(months[0] ?? "");
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    let current = true;
    fetchCosts(month).then((result) => {
      if (!current) return;
      if (result.kind === "signedOut") onSignedOut(result.problem);
      else if (result.kind === "error") setState({ kind: "problem", problem: result.problem });
      else setState({ kind: "loaded", costs: result.value });
    });
    return () => {
      current = false;
    };
  }, [month, onSignedOut]);

  return (
    <div className="admin-costs">
      <div className="admin-filters">
        <label className="field">
          <span>Month (UTC)</span>
          <select value={month} onChange={(event) => setMonth(event.target.value)}>
            {months.map((value) => (
              <option key={value} value={value}>
                {monthName(value)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {state.kind === "loading" && <Loading label="Loading…" />}
      {state.kind === "problem" && (
        <p className="form-problem" role="alert">
          {state.problem}
        </p>
      )}
      {state.kind === "loaded" && <Month costs={state.costs} />}
    </div>
  );
}

function Month({ costs }: { costs: CostsResponse }) {
  const { totals } = costs;
  const fixed = costs.solverHostCents + costs.platformCents;
  const machineHours = totals.machineSeconds / 3600;
  return (
    <>
      <section className="admin-card" aria-label="Month">
        <h3 className="sheet-subtitle">{monthName(costs.month)}</h3>
        <dl className="admin-facts">
          <div>
            <dt>Hosting</dt>
            <dd data-testid="costs-fixed">{dollars(fixed)} a month</dd>
          </div>
          <div>
            <dt>Machine time</dt>
            <dd>{hours(totals.machineSeconds)}</dd>
          </div>
          <div>
            <dt>Jobs</dt>
            <dd>{totals.jobs}</dd>
          </div>
          <div>
            <dt>Runs solved</dt>
            <dd>{totals.solveRuns}</dd>
          </div>
          <div>
            <dt>Per machine hour</dt>
            <dd>{machineHours > 0 ? dollars(Math.round(fixed / machineHours)) : "no machine time yet"}</dd>
          </div>
          <div>
            <dt>Per run solved</dt>
            <dd>{totals.solveRuns > 0 ? dollars(Math.round(fixed / totals.solveRuns)) : "no runs yet"}</dd>
          </div>
          <div>
            <dt>Solver time used</dt>
            <dd>{hours(totals.usedSeconds)}</dd>
          </div>
        </dl>
        <p className="sheet-note">
          Hosting is the solver host ({dollars(costs.solverHostCents)}) and Cloudflare ({dollars(costs.platformCents)}) a
          month at today's settings, used or not; change them on the Settings tab. Per machine hour and per run solved
          spread it over this month's use. Solver time used is what users' Usage pages count: machine time less jobs
          stopped by a fault in ClearFEA or cancelled before they started.
        </p>
      </section>
      <section className="admin-card" aria-label="By user">
        <h3 className="sheet-subtitle">By user</h3>
        {costs.byUser.length === 0 ? (
          <p className="pane-empty">Nobody used ClearFEA in {monthName(costs.month)}.</p>
        ) : (
          <table className="sheet-table" aria-label="Month by user">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th className="sheet-number">Jobs</th>
                <th className="sheet-number">Runs solved</th>
                <th className="sheet-number">Machine time</th>
                <th className="sheet-number">Share of machine time</th>
                <th className="sheet-number">Solver time used</th>
              </tr>
            </thead>
            <tbody>
              {costs.byUser.map((user) => (
                <tr key={user.userId}>
                  <td>{user.name}</td>
                  <td>{user.email ?? "none (local test user)"}</td>
                  <td className="sheet-number">{user.jobs}</td>
                  <td className="sheet-number">{user.solveRuns}</td>
                  <td className="sheet-number">{hours(user.machineSeconds)}</td>
                  <td className="sheet-number">
                    {totals.machineSeconds > 0 ? `${Math.round((100 * user.machineSeconds) / totals.machineSeconds)} %` : ""}
                  </td>
                  <td className="sheet-number">{hours(user.usedSeconds)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <section className="admin-card" aria-label="By job type">
        <h3 className="sheet-subtitle">By job type</h3>
        {costs.byType.length === 0 ? (
          <p className="pane-empty">No job finished in {monthName(costs.month)}.</p>
        ) : (
          <table className="sheet-table" aria-label="Month by job type">
            <thead>
              <tr>
                <th>Type</th>
                <th className="sheet-number">Jobs</th>
                <th className="sheet-number">Machine time</th>
                <th className="sheet-number">Solver time used</th>
              </tr>
            </thead>
            <tbody>
              {costs.byType.map((row) => (
                <tr key={row.type}>
                  <td>{JOB_TYPE_NAMES[row.type]}</td>
                  <td className="sheet-number">{row.jobs}</td>
                  <td className="sheet-number">{hours(row.machineSeconds)}</td>
                  <td className="sheet-number">{hours(row.usedSeconds)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
