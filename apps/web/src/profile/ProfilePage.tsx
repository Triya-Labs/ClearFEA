// SPDX-License-Identifier: AGPL-3.0-or-later
// The profile page (M15.4, ADR-137): the user's name and picture, the unit system their new
// projects start with, the names and company their new reports carry, their usage and storage,
// the browsers they are signed in on, a download of everything ClearFEA keeps about them, with its
// files since M24.4, and the deletion of their account with its 30 days to cancel (M24.4, ADR-278).
// Drawn over the page, as the Usage and admin pages are.

import type { AccountDeletion, DefaultTitleBlock, InterfaceMode, ReportBranding, SignInSessionListResponse, UserProfile } from "@clearfea/spec";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  cancelDeletion,
  DATA_ARCHIVE_PATH,
  deletePicture,
  downloadData,
  fetchProfile,
  fetchSessions,
  picturePath,
  requestDeletion,
  saveProfile,
  signOutOthers,
  uploadPicture,
} from "../api/profile";
import { deleteLogo, fetchBranding, logoPath, saveCompanyName, uploadLogo } from "../api/report";
import type { ApiResult } from "../api/request";
import { UsageBody } from "../billing/UsagePage";
import { saveBlob } from "../saveBlob";
import { UNIT_SYSTEMS } from "../units/system";
import { Button, FileButton, HelpMark, PropertyRow } from "../ui";
import { Loading } from "../ui/Loading";
import "../home/screens.css";
import "./profile.css";

type Loaded =
  | { kind: "loading" }
  | { kind: "failed"; problem: string }
  | { kind: "ok"; profile: UserProfile; branding: ReportBranding };

type Outcome = { kind: "ok"; message: string } | { kind: "failed"; problem: string } | null;

interface Draft {
  name: string;
  defaultUnitSystem: string;
  /** The mode the user's simulations open in (SPEC 0.6, M19.2d). */
  interfaceMode: InterfaceMode;
  titleBlock: DefaultTitleBlock;
  companyName: string;
}

/** The two modes of SPEC 0.6, as the profile offers them. */
const MODES: { mode: InterfaceMode; label: string; hint: string }[] = [
  { mode: "simple", label: "Simple", hint: "The essential commands and settings, each with a default that gives a valid run." },
  { mode: "advanced", label: "Advanced", hint: "Every command and setting, the analyst's and the expert's too." },
];

const NAME_FIELDS: { field: keyof DefaultTitleBlock; label: string }[] = [
  { field: "preparedBy", label: "Prepared by" },
  { field: "checkedBy", label: "Checked by" },
  { field: "approvedBy", label: "Approved by" },
];

function draftOf(profile: UserProfile, branding: ReportBranding): Draft {
  return {
    name: profile.name,
    defaultUnitSystem: profile.defaultUnitSystem,
    interfaceMode: profile.interfaceMode,
    titleBlock: profile.titleBlock,
    companyName: branding.companyName,
  };
}

function failure(result: { kind: "signedOut" | "error"; problem: string }, what: string): Outcome {
  return { kind: "failed", problem: `${what}: ${result.problem}` };
}

function OutcomeLine({ outcome }: { outcome: Outcome }) {
  if (outcome === null) return null;
  return (
    <span className={outcome.kind === "ok" ? "field-hint" : "form-problem"} role={outcome.kind === "ok" ? "status" : "alert"}>
      {outcome.kind === "ok" ? outcome.message : outcome.problem}
    </span>
  );
}

function TextField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const id = useId();
  return (
    <PropertyRow name={label} htmlFor={id}>
      <input className="ui-input" id={id} value={value} maxLength={200} onChange={(event) => onChange(event.target.value)} />
    </PropertyRow>
  );
}

/** The initials shown in place of a picture. */
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export function ProfilePage({
  onClose,
  onSignedOut,
  onChanged,
  onDeletionRead,
}: {
  onClose: () => void;
  onSignedOut: (notice?: string) => void;
  /** Called with the profile after a save, so the status bar shows the new name. */
  onChanged: (profile: UserProfile) => void;
  /**
   * Called with the account's deletion as the page reads it when it opens, so that the line under
   * the title bar (M24.14) follows a deletion asked for or cancelled since the session was read: by
   * an admin, or in another browser.
   */
  onDeletionRead?: (deletion: AccountDeletion | undefined) => void;
}) {
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [imageBusy, setImageBusy] = useState(false);
  const [pictureOutcome, setPictureOutcome] = useState<Outcome>(null);
  const [logoOutcome, setLogoOutcome] = useState<Outcome>(null);
  const [refreshed, setRefreshed] = useState(0);
  const unitsId = useId();
  const cardId = useId();
  // A ref, so that a new callback from each render of the parent does not read the profile again.
  const deletionRead = useRef(onDeletionRead);
  deletionRead.current = onDeletionRead;

  const signedOutOn = useCallback(
    <T,>(result: ApiResult<T>): boolean => {
      if (result.kind !== "signedOut") return false;
      onSignedOut(result.problem);
      return true;
    },
    [onSignedOut],
  );

  useEffect(() => {
    let current = true;
    Promise.all([fetchProfile(), fetchBranding()]).then(([profile, branding]) => {
      if (!current || signedOutOn(profile) || signedOutOn(branding)) return;
      if (profile.kind !== "ok") return setLoaded({ kind: "failed", problem: profile.problem });
      if (branding.kind !== "ok") return setLoaded({ kind: "failed", problem: branding.problem });
      setLoaded({ kind: "ok", profile: profile.value, branding: branding.value });
      setDraft(draftOf(profile.value, branding.value));
      deletionRead.current?.(profile.value.deletion);
    });
    return () => {
      current = false;
    };
  }, [signedOutOn]);

  const header = (
    <header className="sheet-header">
      <h2 className="sheet-title">Profile</h2>
      <Button onClick={onClose}>Close</Button>
    </header>
  );

  if (loaded.kind !== "ok" || draft === null) {
    return (
      <section className="pane sheet-page screen-sheet profile-page" aria-label="Profile">
        {header}
        {loaded.kind === "failed" ? (
          <p className="form-problem" role="alert">
            {loaded.problem}
          </p>
        ) : (
          <Loading label="Loading your profile…" />
        )}
      </section>
    );
  }

  const { profile, branding } = loaded;
  const saved = draftOf(profile, branding);
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);

  function edit(next: Partial<Draft>) {
    setDraft((now) => (now === null ? now : { ...now, ...next }));
    setOutcome(null);
  }

  async function save() {
    if (draft === null) return;
    if (draft.name.trim() === "") return setOutcome({ kind: "failed", problem: "Your name cannot be empty. Type it and save again." });
    setSaving(true);
    const profileChanged =
      draft.name !== saved.name ||
      draft.defaultUnitSystem !== saved.defaultUnitSystem ||
      draft.interfaceMode !== saved.interfaceMode ||
      JSON.stringify(draft.titleBlock) !== JSON.stringify(saved.titleBlock);
    const [profileResult, brandingResult] = await Promise.all([
      profileChanged
        ? saveProfile({
            name: draft.name,
            defaultUnitSystem: draft.defaultUnitSystem,
            titleBlock: draft.titleBlock,
            ...(draft.interfaceMode === saved.interfaceMode ? {} : { interfaceMode: draft.interfaceMode }),
          })
        : Promise.resolve(null),
      draft.companyName === saved.companyName ? Promise.resolve(null) : saveCompanyName(draft.companyName),
    ]);
    setSaving(false);
    if (profileResult !== null && signedOutOn(profileResult)) return;
    if (brandingResult !== null && signedOutOn(brandingResult)) return;
    if (profileResult !== null && profileResult.kind !== "ok") return setOutcome(failure(profileResult, "Your profile was not saved"));
    if (brandingResult !== null && brandingResult.kind !== "ok") {
      return setOutcome(failure(brandingResult, "The company name was not saved"));
    }
    const nextProfile = profileResult?.value ?? profile;
    const nextBranding = brandingResult?.value ?? branding;
    setLoaded({ kind: "ok", profile: nextProfile, branding: nextBranding });
    setDraft(draftOf(nextProfile, nextBranding));
    if (profileResult !== null) onChanged(nextProfile);
    setOutcome({ kind: "ok", message: "Profile saved." });
  }

  async function picture(action: () => Promise<ApiResult<UserProfile>>, what: string, done: string) {
    setImageBusy(true);
    const result = await action();
    setImageBusy(false);
    if (signedOutOn(result)) return;
    if (result.kind !== "ok") return setPictureOutcome(failure(result, what));
    setLoaded((now) => (now.kind === "ok" ? { ...now, profile: { ...now.profile, picture: result.value.picture } } : now));
    onChanged(result.value);
    setPictureOutcome({ kind: "ok", message: done });
  }

  async function logo(action: () => Promise<ApiResult<ReportBranding>>, what: string, done: string) {
    setImageBusy(true);
    const result = await action();
    setImageBusy(false);
    if (signedOutOn(result)) return;
    if (result.kind !== "ok") return setLogoOutcome(failure(result, what));
    setLoaded((now) => (now.kind === "ok" ? { ...now, branding: { ...now.branding, logo: result.value.logo } } : now));
    setLogoOutcome({ kind: "ok", message: done });
  }

  /** The profile as the deletion's answer gives it, everywhere the page and the status bar show it. */
  function deletionChanged(next: UserProfile) {
    setLoaded((now) => (now.kind === "ok" ? { ...now, profile: next } : now));
    onChanged(next);
  }

  return (
    <section className="pane sheet-page screen-sheet profile-page" aria-label="Profile">
      {header}
      {profile.deletion !== undefined && (
        <p className="admin-alert admin-alert-warning profile-deletion-notice" role="status">
          {profile.deletion.requestedBy === "admin"
            ? `The site's administrator set your account to be deleted after ${utc(profile.deletion.deleteAfter)} UTC.`
            : `Your account is set to be deleted after ${utc(profile.deletion.deleteAfter)} UTC.`}{" "}
          Until then you can open and read your work and download your data, but not change it or start anything. To keep your
          account, cancel the deletion at the bottom of this page.
        </p>
      )}
      <div className="profile-grid">
        <fieldset className="screen-card profile-card profile-account">
          <legend className="profile-card-title">Account</legend>
          <div className="profile-identity">
            {profile.picture === null ? (
              <span className="profile-picture profile-initials" aria-hidden="true">
                {initials(profile.name)}
              </span>
            ) : (
              <img className="profile-picture" src={picturePath(profile.picture)} alt={profile.name} />
            )}
            <div className="profile-identity-actions">
              <div className="field-actions">
                <FileButton
                  accept="image/png,image/jpeg"
                  disabled={imageBusy}
                  onFiles={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void picture(() => uploadPicture(file), "The picture was not uploaded", "Picture uploaded.");
                  }}
                >
                  {profile.picture === null ? "Upload a picture" : "Replace the picture"}
                </FileButton>
                {profile.picture !== null && (
                  <Button
                    kind="quiet"
                    disabled={imageBusy}
                    onClick={() => void picture(deletePicture, "The picture was not removed", "Picture removed.")}
                  >
                    Remove the picture
                  </Button>
                )}
              </div>
              <span className="field-hint">A PNG or JPEG of at most 1 MB.</span>
              <OutcomeLine outcome={pictureOutcome} />
            </div>
          </div>
          <TextField label="Name" value={draft.name} onChange={(name) => edit({ name })} />
          <dl className="profile-facts">
            <div>
              <dt>Signs in as</dt>
              <dd>{profile.email ?? profile.login}</dd>
            </div>
            <div>
              <dt>Member since</dt>
              <dd>{profile.createdAt.slice(0, 10)}</dd>
            </div>
          </dl>
        </fieldset>

        <fieldset className="screen-card profile-card">
          <legend className="profile-card-title">New projects</legend>
          <PropertyRow
            name="Default unit system"
            htmlFor={unitsId}
            hint="New projects start in this unit system. A project keeps its own once made."
          >
            <select
              className="ui-select"
              id={unitsId}
              value={draft.defaultUnitSystem}
              onChange={(event) => edit({ defaultUnitSystem: event.target.value })}
            >
              {UNIT_SYSTEMS.map((system) => (
                <option key={system.id} value={system.id}>
                  {system.name}
                </option>
              ))}
            </select>
          </PropertyRow>
        </fieldset>

        <fieldset className="screen-card profile-card ui-choices" aria-labelledby={`${cardId}-mode`}>
          <legend className="profile-card-title">
            <span id={`${cardId}-mode`}>Interface mode</span>
            <HelpMark
              label="Interface mode"
              text="Your simulations open in this mode. The switch at the top of a simulation's settings changes it for that simulation alone. Neither changes a setup."
            />
          </legend>
          {MODES.map(({ mode, label, hint }) => (
            <label key={mode} className="ui-choice">
              <input
                type="radio"
                name="interface-mode"
                value={mode}
                checked={draft.interfaceMode === mode}
                onChange={() => edit({ interfaceMode: mode })}
                aria-labelledby={`${cardId}-${mode}`}
                aria-describedby={`${cardId}-${mode}-hint`}
              />
              <span>
                <span className="ui-choice-name" id={`${cardId}-${mode}`}>
                  {label}
                </span>
                <span className="ui-choice-detail" id={`${cardId}-${mode}-hint`}>
                  {hint}
                </span>
              </span>
            </label>
          ))}
        </fieldset>

        <fieldset className="screen-card profile-card" aria-labelledby={`${cardId}-titleBlock`}>
          <legend className="profile-card-title">
            <span id={`${cardId}-titleBlock`}>Report title block</span>
            <HelpMark
              label="Report title block"
              text="A simulation's report starts with these names until its report options are saved."
            />
          </legend>
          {NAME_FIELDS.map(({ field, label }) => (
            <TextField
              key={field}
              label={label}
              value={draft.titleBlock[field]}
              onChange={(value) => edit({ titleBlock: { ...draft.titleBlock, [field]: value } })}
            />
          ))}
          <TextField label="Company name" value={draft.companyName} onChange={(companyName) => edit({ companyName })} />
          <PropertyRow name="Logo" hint="The company name and logo print on every report you make.">
            <div className="profile-logo">
              {branding.logo === null ? (
                <span className="field-hint">No logo. A PNG or JPEG of at most 1 MB.</span>
              ) : (
                <img className="report-logo" src={logoPath(branding.logo.updatedAt)} alt="Your logo" />
              )}
              <div className="field-actions">
                <FileButton
                  accept="image/png,image/jpeg"
                  disabled={imageBusy}
                  onFiles={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void logo(() => uploadLogo(file), "The logo was not uploaded", "Logo uploaded.");
                  }}
                >
                  {branding.logo === null ? "Upload a logo" : "Replace the logo"}
                </FileButton>
                {branding.logo !== null && (
                  <Button kind="quiet" disabled={imageBusy} onClick={() => void logo(deleteLogo, "The logo was not removed", "Logo removed.")}>
                    Remove the logo
                  </Button>
                )}
              </div>
              <OutcomeLine outcome={logoOutcome} />
            </div>
          </PropertyRow>
        </fieldset>
      </div>
      <div className="field-actions profile-save">
        <Button kind="main" onClick={() => void save()} disabled={saving || !changed}>
          Save profile
        </Button>
        <OutcomeLine outcome={outcome} />
      </div>

      <Sessions onSignedOut={onSignedOut} />
      <DataDownload onSignedOut={onSignedOut} />

      <section className="profile-section profile-usage" aria-label="Usage and storage">
        <header className="sheet-header">
          <h3 className="sheet-title">Usage and storage</h3>
          <Button onClick={() => setRefreshed((n) => n + 1)}>Refresh</Button>
        </header>
        <UsageBody refresh={refreshed} onSignedOut={onSignedOut} />
      </section>
      <AccountDeletionSection profile={profile} onSignedOut={onSignedOut} onChanged={deletionChanged} />
    </section>
  );
}

type SessionsState = { kind: "loading" } | { kind: "failed"; problem: string } | { kind: "ok"; value: SignInSessionListResponse };

/** The browsers the user is signed in on, with Google sign-in; and a way to sign the others out. */
function Sessions({ onSignedOut }: { onSignedOut: (notice?: string) => void }) {
  const [state, setState] = useState<SessionsState>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);

  const load = useCallback(async () => {
    const result = await fetchSessions();
    if (result.kind === "signedOut") return onSignedOut(result.problem);
    setState(result.kind === "ok" ? { kind: "ok", value: result.value } : { kind: "failed", problem: result.problem });
  }, [onSignedOut]);

  useEffect(() => {
    void load();
  }, [load]);

  async function others() {
    setBusy(true);
    const result = await signOutOthers();
    setBusy(false);
    if (result.kind === "signedOut") return onSignedOut(result.problem);
    if (result.kind !== "ok") return setOutcome(failure(result, "The other browsers were not signed out"));
    const ended = result.value.ended;
    setOutcome({ kind: "ok", message: ended === 1 ? "Signed out 1 other browser." : `Signed out ${ended} other browsers.` });
    await load();
  }

  return (
    <section className="profile-section screen-card" aria-label="Sessions">
      <h3 className="screen-card-title">Signed-in browsers</h3>
      {state.kind === "loading" && <Loading label="Loading your sessions…" />}
      {state.kind === "failed" && (
        <p className="form-problem" role="alert">
          {state.problem}
        </p>
      )}
      {state.kind === "ok" && !state.value.listed && (
        <p className="field-hint">This site's test sign-in does not keep a list of browsers. Sign out from each one.</p>
      )}
      {state.kind === "ok" && state.value.listed && (
        <>
          <table className="screen-table" aria-label="Signed-in browsers">
            <thead>
              <tr>
                <th>Browser</th>
                <th>Signed in (UTC)</th>
                <th>Last active (UTC)</th>
                <th>Expires (UTC)</th>
              </tr>
            </thead>
            <tbody>
              {state.value.sessions.map((session) => (
                <tr key={session.id}>
                  <td>
                    {session.browser ?? "Unknown browser"}
                    {session.current && <strong> (this browser)</strong>}
                  </td>
                  <td>{utc(session.createdAt)}</td>
                  <td>{utc(session.lastActiveAt)}</td>
                  <td>{utc(session.expiresAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="field-actions">
            <Button disabled={busy || state.value.sessions.every((session) => session.current)} onClick={() => void others()}>
              Sign out the other browsers
            </Button>
            <OutcomeLine outcome={outcome} />
          </div>
        </>
      )}
    </section>
  );
}

/**
 * The download of everything the user owns (SPEC 14.5): one ZIP archive of the records and every
 * file they name (M24.4), saved by the browser as it arrives; or the records alone as JSON.
 */
function DataDownload({ onSignedOut }: { onSignedOut: (notice?: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);

  async function download() {
    setBusy(true);
    const result = await downloadData();
    setBusy(false);
    if (result.kind === "signedOut") return onSignedOut(result.problem);
    if (result.kind !== "ok") return setOutcome(failure(result, "Your data was not downloaded"));
    saveBlob(result.value.blob, result.value.name);
    setOutcome({ kind: "ok", message: `Saved ${result.value.name}.` });
  }

  return (
    <section className="profile-section screen-card" aria-label="Your data">
      <h3 className="screen-card-title">
        Your data
        <HelpMark
          label="Your data"
          text="One ZIP file with everything ClearFEA keeps about you: every record (records.json, in SI units as stored, the solver time you used included) and every file your records name, in a folder for each project: the STEP files you uploaded, the preparations, meshes and setups, the solver's input decks and logs, the results and the reports. A README in it says what is where. A large project makes a large file; your browser saves it as it arrives."
        />
      </h3>
      <div className="field-actions">
        <a className="ui-button ui-button-plain" href={DATA_ARCHIVE_PATH} download>
          Download everything (ZIP)
        </a>
        <Button disabled={busy} onClick={() => void download()}>
          Download the records only (JSON)
        </Button>
        <OutcomeLine outcome={outcome} />
      </div>
    </section>
  );
}

/** The address an account signs in with, which it types again to be deleted; a local test user's login. */
function signInName(profile: UserProfile): string {
  return profile.email ?? profile.login;
}

/**
 * The deletion of the account (SPEC 14.5, M24.4, ADR-278): asked for by typing the address the
 * account signs in with, carried out 30 days later by the server, and cancelled at any time before,
 * one an admin asked for in the user's place included (M24.13, ADR-299).
 */
function AccountDeletionSection({
  profile,
  onSignedOut,
  onChanged,
}: {
  profile: UserProfile;
  onSignedOut: (notice?: string) => void;
  onChanged: (profile: UserProfile) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const confirmId = useId();
  const name = signInName(profile);
  const matches = typed.trim().toLowerCase() === name.trim().toLowerCase();

  async function act(action: () => Promise<ApiResult<UserProfile>>, what: string, done: string) {
    setBusy(true);
    const result = await action();
    setBusy(false);
    if (result.kind === "signedOut") return onSignedOut(result.problem);
    if (result.kind !== "ok") return setOutcome(failure(result, what));
    setAsking(false);
    setTyped("");
    onChanged(result.value);
    setOutcome({ kind: "ok", message: done });
  }

  const deletion = profile.deletion;
  return (
    <section className="profile-section screen-card" aria-label="Delete your account">
      <h3 className="screen-card-title">Delete your account</h3>
      {deletion !== undefined ? (
        <div className="profile-deletion">
          <p>
            <strong>Your account will be deleted after {utc(deletion.deleteAfter)} UTC</strong> (
            {deletion.requestedBy === "admin" ? "the site's administrator asked, in your place, on" : "you asked on"}{" "}
            {utc(deletion.requestedAt)} UTC). Until then you can open and read your work and download your data, but not change it
            or start anything, and your share links do not open. Cancel the deletion and everything is as it was.
          </p>
          <div className="field-actions">
            <Button kind="main" disabled={busy} onClick={() => void act(cancelDeletion, "The deletion was not cancelled", "Deletion cancelled. Your account stays.")}>
              Cancel the deletion
            </Button>
            <OutcomeLine outcome={outcome} />
          </div>
        </div>
      ) : (
        <>
          <p className="field-hint">
            Deleting your account removes your projects with every file in them, your materials, your report settings and your
            profile, 30 days after you ask. Until then you can cancel, and nothing is lost. A record of the solver time used stays,
            with no name on it.
          </p>
          {!asking ? (
            <div className="field-actions">
              <Button danger onClick={() => setAsking(true)}>
                Delete your account…
              </Button>
              <OutcomeLine outcome={outcome} />
            </div>
          ) : (
            <form
              className="profile-deletion"
              onSubmit={(event) => {
                event.preventDefault();
                if (matches && !busy) {
                  void act(() => requestDeletion(typed), "Your account was not set to be deleted", "Your account will be deleted in 30 days.");
                }
              }}
            >
              <p>
                Download your data first (above): once the 30 days are over, nothing of it can be brought back. Your share links stop
                opening now.
              </p>
              <label className="screen-field" htmlFor={confirmId}>
                <span>
                  To confirm, type <strong>{name}</strong>, the {profile.email === null ? "login" : "address"} you sign in with
                </span>
                <input className="ui-input" id={confirmId} type="text" autoComplete="off" spellCheck={false} value={typed} onChange={(event) => setTyped(event.target.value)} />
              </label>
              <div className="field-actions">
                <Button type="submit" danger disabled={!matches || busy}>
                  Delete my account in 30 days
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => {
                    setAsking(false);
                    setTyped("");
                    setOutcome(null);
                  }}
                >
                  Keep my account
                </Button>
                <OutcomeLine outcome={outcome} />
              </div>
            </form>
          )}
        </>
      )}
    </section>
  );
}

/** An API timestamp as a fixed, unambiguous UTC time. */
function utc(timestamp: string): string {
  return timestamp.slice(0, 16).replace("T", " ");
}
