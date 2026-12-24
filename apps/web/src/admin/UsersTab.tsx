// SPDX-License-Identifier: AGPL-3.0-or-later
// The dashboard's Users (M13.3, ADR-128; the allowlist and users of M10.3, ADR-097): who may sign
// in with Google, and who has, with each user's role (M19.9, ADR-186), way of signing in, machine
// time, jobs and failed jobs this month and storage (M19.13b, ADR-191), and where each account's
// deletion stands. Adding or removing an address, giving a user solver time and asking for an
// account's deletion in its user's place, or taking back one an admin asked for (M24.13, ADR-299),
// ask for the reason, which the event log keeps.

import type { AdminStorageResponse, AdminUser } from "@clearfea/spec";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { addAllowed, cancelAccountDeletion, fetchAdminStorage, grantTime, removeAllowed, requestAccountDeletion } from "../api/admin";
import { hours, storageSize, utc } from "./format";
import { ReasonField, reasonOf } from "./Reason";
import { useAdminView } from "./useAdminView";
import { Loading } from "../ui/Loading";
import { NOT_A_NUMBER, readNumber } from "../units/parse";

/** The largest grant, as admin.schema.json's GrantTimeRequest allows: 1000 h. */
export const MAX_GRANT_MINUTES = 60_000;

const SIGN_IN_NAMES: Record<string, string> = {
  google: "Google",
  github: "GitHub",
  password: "Password",
  token: "Server token",
};

/** How a user signs in, in words: "Google", "Password", or "–" for none. */
export function signInText(user: Pick<AdminUser, "signIn">): string {
  return user.signIn.length === 0 ? "–" : user.signIn.map((way) => SIGN_IN_NAMES[way] ?? way).join(", ");
}

/**
 * What is typed in the grant's field: whole minutes from 1 to MAX_GRANT_MINUTES, or why it is not
 * that (null while nothing is typed). A comma is read by `readNumber`'s rule (M24.38, ADR-411), and
 * `text` is how the field shows the minutes once it is left: 25.000 as the 25 it is read as.
 */
export function readGrantMinutes(text: string): { minutes: number; text: string } | { problem: string | null } {
  const reading = readNumber(text);
  if (reading.kind === "empty") return { problem: null };
  if (reading.kind === "problem" && reading.problem !== NOT_A_NUMBER) return { problem: reading.problem };
  if (reading.kind !== "value" || !Number.isInteger(reading.value) || reading.value < 1 || reading.value > MAX_GRANT_MINUTES) {
    return { problem: `Give whole minutes, from 1 to ${MAX_GRANT_MINUTES} (1000 h).` };
  }
  return { minutes: reading.value, text: reading.text };
}

/** Minutes of solver time as the event log writes them: "45 min", "2 h", "1 h 30 min". */
export function minutesText(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest === 0 ? `${minutes / 60} h` : `${Math.floor(minutes / 60)} h ${rest} min`;
}

type StorageState = { kind: "measuring" } | { kind: "measured"; storage: AdminStorageResponse } | { kind: "problem"; problem: string };

/** Where an account's deletion stands, in words, or "" when none was asked for (M24.13, ADR-299). */
export function deletionText(user: Pick<AdminUser, "deletion">): string {
  const deletion = user.deletion;
  if (deletion === undefined) return "";
  if (deletion.deletedAt !== null) return `Deleted ${utc(deletion.deletedAt)} UTC`;
  return `To be deleted after ${utc(deletion.deleteAfter)} UTC, asked for by ${deletion.requestedBy === "admin" ? "an admin" : "the user"}`;
}

/** The row form open under a user: a grant, a deletion asked for, or a deletion taken back. */
type RowForm = { kind: "grant" | "delete" | "cancel"; userId: string } | null;

export function UsersTab({ onSignedOut, selfId = null }: { onSignedOut: (notice?: string) => void; selfId?: string | null }) {
  const { state, problem, busy, change } = useAdminView(onSignedOut);
  const [email, setEmail] = useState("");
  const [reason, setReason] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const [removeReason, setRemoveReason] = useState("");
  const [form, setForm] = useState<RowForm>(null);
  const granting = form?.kind === "grant" ? form.userId : null;
  const [grantText, setGrantText] = useState("");
  const [grantReason, setGrantReason] = useState("");
  const [granted, setGranted] = useState<string | undefined>();
  const [typedName, setTypedName] = useState("");
  const [deletionReason, setDeletionReason] = useState("");
  const [storage, setStorage] = useState<StorageState>({ kind: "measuring" });
  // Each grant writes an entry of its own (grantSeconds does not stop a repeat), so a second
  // click before the first answer is dropped here, before `busy` reaches the button. A deletion
  // asked for twice changes nothing the second time, but is held back the same way.
  const sending = useRef(false);

  useEffect(() => {
    let current = true;
    void fetchAdminStorage().then((result) => {
      if (!current) return;
      if (result.kind === "signedOut") onSignedOut(result.problem);
      else if (result.kind === "error") setStorage({ kind: "problem", problem: result.problem });
      else setStorage({ kind: "measured", storage: result.value });
    });
    return () => {
      current = false;
    };
  }, [onSignedOut]);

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

  function open(next: RowForm) {
    setForm(next);
    setGrantText("");
    setGrantReason("");
    setTypedName("");
    setDeletionReason("");
  }

  const grantRead = readGrantMinutes(grantText);
  const grantProblem = "problem" in grantRead ? grantRead.problem : null;

  function askToGrant(userId: string | null) {
    open(userId === null ? null : { kind: "grant", userId });
  }

  async function grant(user: AdminUser) {
    const stated = reasonOf(grantReason);
    if (!("minutes" in grantRead) || stated === undefined || sending.current) return;
    const { minutes } = grantRead;
    sending.current = true;
    try {
      if (await change(() => grantTime(user.id, minutes * 60, stated))) {
        askToGrant(null);
        setGranted(`Gave ${user.email ?? user.name} ${minutesText(minutes)} of solver time. The event log keeps the reason.`);
      }
    } finally {
      sending.current = false;
    }
  }

  async function askForDeletion(user: AdminUser) {
    const stated = reasonOf(deletionReason);
    if (stated === undefined || sending.current) return;
    sending.current = true;
    try {
      if (await change(() => requestAccountDeletion(user.id, typedName.trim(), stated))) {
        open(null);
        setGranted(
          `Set the account of ${user.email ?? user.name} to be deleted in 30 days, as if its user had asked. Its user can cancel it until then from their Profile page, and an admin from here. The event log keeps your reason.`,
        );
      }
    } finally {
      sending.current = false;
    }
  }

  async function takeBackDeletion(user: AdminUser) {
    const stated = reasonOf(deletionReason);
    if (stated === undefined || sending.current) return;
    sending.current = true;
    try {
      if (await change(() => cancelAccountDeletion(user.id, stated))) {
        open(null);
        setGranted(`Cancelled the deletion of the account of ${user.email ?? user.name}. The account stays as it was.`);
      }
    } finally {
      sending.current = false;
    }
  }

  function storageOf(userId: string): string {
    if (storage.kind === "measuring") return "…";
    if (storage.kind === "problem") return "–";
    const found = storage.storage.users.find((entry) => entry.userId === userId);
    return storageSize(found?.bytes ?? 0);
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
        {problem && form === null && (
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
        <p className="sheet-note">
          Grant time writes the solver time you give, with your reason, on the user's record. This workbench sets
          no limit on solver time, so a grant changes what someone may run only where a server's own rule sets one.
        </p>
        <p className="sheet-note">
          Delete account is for a person who asked you to delete their account and cannot sign in to ask themselves.
          It does what their own request on the Profile page does: for 30 days the account can only read, then the
          daily sweep deletes it with every project and file. The user can cancel it until then, and so can an admin;
          a deletion the user asked for themselves only they can cancel. Your own account is deleted from your Profile page.
        </p>
        <p className="sheet-note" data-testid="storage-note">
          {storage.kind === "measuring" && "Measuring each user's storage…"}
          {storage.kind === "problem" && `Storage could not be measured: ${storage.problem}`}
          {storage.kind === "measured" &&
            `Storage was measured from each user's files at ${utc(storage.storage.measuredAt)} UTC.${
              storage.storage.complete ? "" : " The server stopped listing after its most files, so some figures are lower than they are."
            }`}
        </p>
        {granted && (
          <p className="sheet-note" role="status">
            {granted}
          </p>
        )}
        <table className="sheet-table" aria-label="Users">
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
              <th>Signed in with</th>
              <th>First signed in (UTC)</th>
              <th>Last signed in (UTC)</th>
              <th className="sheet-number">Machine time</th>
              <th className="sheet-number">Jobs</th>
              <th className="sheet-number">Failed</th>
              <th className="sheet-number">Storage</th>
              <th>Can sign in</th>
              <th>
                <span className="visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {admin.users.flatMap((user) => {
              const serverAccount = user.signIn.includes("token");
              const deletion = user.deletion;
              const deletable = !serverAccount && deletion === undefined && user.id !== selfId;
              const deleting = form?.kind === "delete" && form.userId === user.id;
              const cancelling = form?.kind === "cancel" && form.userId === user.id;
              const row = (
                <tr key={user.id}>
                  <td>{user.name}</td>
                  <td>{user.email ?? (serverAccount ? "none (the server's own account)" : "none (local test user)")}</td>
                  <td>{user.role === "admin" ? "Admin" : "User"}</td>
                  <td>{signInText(user)}</td>
                  <td>{utc(user.createdAt)}</td>
                  <td>{user.lastSignIn === null ? "" : utc(user.lastSignIn)}</td>
                  <td className="sheet-number">{hours(user.machineSecondsThisMonth)}</td>
                  <td className="sheet-number">{user.jobsThisMonth}</td>
                  <td className="sheet-number">{user.failedJobsThisMonth}</td>
                  <td className="sheet-number">{storageOf(user.id)}</td>
                  <td>{user.allowed ? "Yes" : "No"}</td>
                  <td className="admin-actions-cell">
                    <span className="admin-user-actions">
                      {!serverAccount && deletion?.deletedAt == null && (
                        <button
                          type="button"
                          className="link-button"
                          disabled={busy}
                          aria-label={`Grant time to ${user.name}`}
                          onClick={() => askToGrant(granting === user.id ? null : user.id)}
                        >
                          Grant time
                        </button>
                      )}
                      {deletion !== undefined && <span className="admin-tag admin-deletion">{deletionText(user)}</span>}
                      {deletion?.requestedBy === "admin" && deletion.deletedAt === null && (
                        <button
                          type="button"
                          className="link-button"
                          disabled={busy}
                          aria-label={`Cancel the deletion of ${user.name}'s account`}
                          onClick={() => open(cancelling ? null : { kind: "cancel", userId: user.id })}
                        >
                          Cancel deletion
                        </button>
                      )}
                      {deletable && (
                        <button
                          type="button"
                          className="link-button danger-link"
                          disabled={busy}
                          aria-label={`Delete ${user.name}'s account`}
                          onClick={() => open(deleting ? null : { kind: "delete", userId: user.id })}
                        >
                          Delete account
                        </button>
                      )}
                    </span>
                  </td>
                </tr>
              );
              if (deleting) {
                return [
                  row,
                  <tr key={`${user.id}-delete`} className="admin-grant-row">
                    <td colSpan={12}>
                      <form
                        className="admin-confirm admin-deletion-form"
                        aria-label={`Delete ${user.name}'s account`}
                        onSubmit={(event) => {
                          event.preventDefault();
                          void askForDeletion(user);
                        }}
                      >
                        <div className="admin-form-note">
                          <p className="sheet-note">
                            The account will only read for 30 days, then the daily sweep deletes it with every project
                            and file, as if its user had asked. Its user can cancel it until then. In the reason, say how
                            the request reached you and how you checked it, not the person's name or other addresses: the
                            sweep takes only the account's address out of the event log.
                          </p>
                        </div>
                        <label className="field admin-deletion-confirm">
                          <span>
                            To confirm, type <strong>{user.email ?? "the login it signs in with"}</strong>
                          </span>
                          <input
                            name="confirm"
                            type="text"
                            autoComplete="off"
                            spellCheck={false}
                            value={typedName}
                            onChange={(event) => setTypedName(event.target.value)}
                            required
                          />
                        </label>
                        <ReasonField
                          value={deletionReason}
                          onChange={setDeletionReason}
                          required
                          label={`Reason for deleting ${user.name}'s account`}
                        />
                        <button
                          type="submit"
                          className="danger-button"
                          disabled={
                            busy ||
                            reasonOf(deletionReason) === undefined ||
                            typedName.trim() === "" ||
                            // The address is checked here too; a local test user's login only by the server.
                            (user.email !== null && typedName.trim().toLowerCase() !== user.email.trim().toLowerCase())
                          }
                        >
                          Yes, delete in 30 days
                        </button>
                        <button type="button" className="link-button" disabled={busy} onClick={() => open(null)}>
                          Keep it
                        </button>
                      </form>
                      {problem && (
                        <p className="form-problem" role="alert">
                          {problem}
                        </p>
                      )}
                    </td>
                  </tr>,
                ];
              }
              if (cancelling) {
                return [
                  row,
                  <tr key={`${user.id}-cancel`} className="admin-grant-row">
                    <td colSpan={12}>
                      <form
                        className="admin-confirm"
                        aria-label={`Cancel the deletion of ${user.name}'s account`}
                        onSubmit={(event) => {
                          event.preventDefault();
                          void takeBackDeletion(user);
                        }}
                      >
                        <ReasonField
                          value={deletionReason}
                          onChange={setDeletionReason}
                          required
                          label={`Reason for cancelling the deletion of ${user.name}'s account`}
                        />
                        <button type="submit" disabled={busy || reasonOf(deletionReason) === undefined}>
                          Yes, cancel the deletion
                        </button>
                        <button type="button" className="link-button" disabled={busy} onClick={() => open(null)}>
                          Keep it
                        </button>
                      </form>
                      {problem && (
                        <p className="form-problem" role="alert">
                          {problem}
                        </p>
                      )}
                    </td>
                  </tr>,
                ];
              }
              if (granting !== user.id) return [row];
              return [
                row,
                <tr key={`${user.id}-grant`} className="admin-grant-row">
                  <td colSpan={12}>
                    <form
                      className="admin-confirm"
                      aria-label={`Grant time to ${user.name}`}
                      onSubmit={(event) => {
                        event.preventDefault();
                        void grant(user);
                      }}
                    >
                      <label className="field admin-grant-minutes">
                        <span>Solver time to give (min)</span>
                        <input
                          name="minutes"
                          inputMode="numeric"
                          autoComplete="off"
                          value={grantText}
                          aria-invalid={grantProblem !== null}
                          onChange={(event) => setGrantText(event.target.value)}
                          onBlur={() => "text" in grantRead && setGrantText(grantRead.text)}
                          required
                        />
                      </label>
                      <ReasonField
                        value={grantReason}
                        onChange={setGrantReason}
                        required
                        label={`Reason for the grant to ${user.name}`}
                      />
                      <button
                        type="submit"
                        disabled={busy || !("minutes" in grantRead) || reasonOf(grantReason) === undefined}
                      >
                        Yes, grant
                      </button>
                      <button type="button" className="link-button" disabled={busy} onClick={() => askToGrant(null)}>
                        Keep it
                      </button>
                    </form>
                    {problem && (
                      <p className="form-problem" role="alert">
                        {problem}
                      </p>
                    )}
                    {grantProblem !== null && (
                      <p className="form-problem" role="alert">
                        {grantProblem}
                      </p>
                    )}
                  </td>
                </tr>,
              ];
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}
