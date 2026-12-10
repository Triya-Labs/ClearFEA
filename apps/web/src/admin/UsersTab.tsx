// SPDX-License-Identifier: AGPL-3.0-or-later
// The dashboard's Users (M13.3, ADR-128; the allowlist and users of M10.3, ADR-097): who may sign
// in with Google, and who has, with each user's role (M19.9, ADR-186) and machine time, jobs and
// failed jobs this month. Adding or removing an address asks for the reason, which the event log keeps.

import { type FormEvent, useState } from "react";
import { addAllowed, removeAllowed } from "../api/admin";
import { hours, utc } from "./format";
import { ReasonField, reasonOf } from "./Reason";
import { useAdminView } from "./useAdminView";
import { Loading } from "../ui/Loading";

export function UsersTab({ onSignedOut }: { onSignedOut: (notice?: string) => void }) {
  const { state, problem, busy, change } = useAdminView(onSignedOut);
  const [email, setEmail] = useState("");
  const [reason, setReason] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const [removeReason, setRemoveReason] = useState("");

  async function add(event: FormEvent) {
    event.preventDefault();
    const stated = reasonOf(reason);
    if (stated === undefined) return;
    if (await change(() => addAllowed(email.trim(), stated))) {
      setEmail("");
      setReason("");
    }
  }

  function askToRemove(address: string | null) {
    setRemoving(address);
    setRemoveReason("");
  }

  async function remove(address: string) {
    const stated = reasonOf(removeReason);
    if (stated === undefined) return;
    if (await change(() => removeAllowed(address, stated))) askToRemove(null);
  }

  if (state.kind === "loading") return <Loading label="Loading…" />;
  if (state.kind === "problem") {
    return (
      <p className="form-problem" role="alert">
        {state.problem}
      </p>
    );
  }
  const { admin } = state;
  return (
    <div className="admin-columns">
      <section className="admin-card" aria-label="Allowed addresses">
        <h3 className="sheet-subtitle">Allowed addresses</h3>
        <p className="sheet-note">
          These Google accounts can sign in. Add each one also as a test user on the Google consent screen
          (docs/DEPLOYMENT.md section 2.2). Removing an address signs its owner out at once; their projects stay.
        </p>
        <form className="admin-add admin-add-wrap" onSubmit={add}>
          <label className="field">
            <span>Email address</span>
            <input
              name="email"
              type="email"
              placeholder="colleague@gmail.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </label>
          <ReasonField value={reason} onChange={setReason} required />
          <button type="submit" disabled={busy || reasonOf(reason) === undefined}>
            Add
          </button>
        </form>
        {problem && (
          <p className="form-problem" role="alert">
            {problem}
          </p>
        )}
        <ul className="admin-allowed">
          <li>
            <span className="admin-email">{admin.adminEmail}</span>
            <span className="admin-tag">ADMIN_EMAIL, always allowed</span>
          </li>
          {admin.allowed.map((entry) => (
            <li key={entry.email}>
              <span className="admin-email">{entry.email}</span>
              <span className="admin-when">added {utc(entry.addedAt)} UTC</span>
              {removing === entry.email ? (
                <span className="admin-confirm">
                  <ReasonField
                    value={removeReason}
                    onChange={setRemoveReason}
                    required
                    label={`Reason for removing ${entry.email}`}
                  />
                  <button
                    type="button"
                    disabled={busy || reasonOf(removeReason) === undefined}
                    onClick={() => void remove(entry.email)}
                  >
                    Yes, remove
                  </button>
                  <button type="button" className="link-button" disabled={busy} onClick={() => askToRemove(null)}>
                    Keep it
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  className="link-button"
                  disabled={busy}
                  aria-label={`Remove ${entry.email}`}
                  onClick={() => askToRemove(entry.email)}
                >
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
        {admin.allowed.length === 0 && <p className="pane-empty">Nobody else is invited yet.</p>}
      </section>
      <section className="admin-card" aria-label="Users">
        <h3 className="sheet-subtitle">Users</h3>
        <p className="sheet-note">
          Machine time, jobs and failed jobs count this calendar month (UTC). A user's jobs and their logs are on
          Jobs and runs, and their sign-ins on Events. Nothing here makes or removes an admin: docs/ADMIN_GUIDE.md
          says how.
        </p>
        <table className="sheet-table" aria-label="Users">
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
              <th>First signed in (UTC)</th>
              <th>Last signed in (UTC)</th>
              <th className="sheet-number">Machine time</th>
              <th className="sheet-number">Jobs</th>
              <th className="sheet-number">Failed</th>
              <th>Can sign in</th>
            </tr>
          </thead>
          <tbody>
            {admin.users.map((user) => (
              <tr key={user.id}>
                <td>{user.name}</td>
                <td>{user.email ?? "none (local test user)"}</td>
                <td>{user.role === "admin" ? "Admin" : "User"}</td>
                <td>{utc(user.createdAt)}</td>
                <td>{user.lastSignIn === null ? "" : utc(user.lastSignIn)}</td>
                <td className="sheet-number">{hours(user.machineSecondsThisMonth)}</td>
                <td className="sheet-number">{user.jobsThisMonth}</td>
                <td className="sheet-number">{user.failedJobsThisMonth}</td>
                <td>{user.allowed ? "Yes" : "No"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
