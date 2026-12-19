// SPDX-License-Identifier: AGPL-3.0-or-later
// The title bar's notifications bell (SPEC 13.1, 13.8, 10.6; M22.6b, ADR-323 reading 10, ADR-351).
// While a page of the workbench is open, a run of the signed-in person's that finishes, fails or
// is stopped at its limit is told: the bell counts it and lists it for seven days, a toast says
// it in the page and, where the person allowed it and is looking elsewhere, the browser says it
// too. A run that ends while the person is looking at its own project is listed as seen, since
// the workbench says its end there. A run the person cancelled is not told. The record is the browser's own (`runNotices.ts`),
// so the count survives a reload and every tab shows the same; one tab tells (`runWatch.ts`).
//
// The person is asked about browser notifications the first time a run is queued, never when a
// page loads: a card under the bell asks, and the browser's own question follows only from its
// Allow button, which is a press the browser accepts as the person's.

import { Bell, CircleAlert, CircleCheck, OctagonX, X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  type EndedRun,
  type EndStatus,
  KEPT_DAYS,
  markAsked,
  markRunSeen,
  markSeen,
  type Notices,
  readNotices,
  subscribeNotices,
  unseenCount,
} from "../jobs/runNotices";
import { onRunQueued, startRunWatch } from "../jobs/runWatch";
import { projectPath } from "../pages";
import { useToast } from "../ui/Toasts";
import "./notifications.css";

/** How a run's end is said, after its name. */
export const END_WORDS: Record<EndStatus, string> = {
  succeeded: "finished",
  failed: "failed",
  stopped: "was stopped at its stop limit",
};

/** The run as the bell, the toast and the browser name it. */
export function runName(run: Pick<EndedRun, "number" | "simulationName">): string {
  const which = run.number === null ? "A run" : `Run ${run.number}`;
  return run.simulationName === "" ? which : `${which} of “${run.simulationName}”`;
}

/** One sentence for a run's end. */
export function endSentence(run: EndedRun): string {
  return `${runName(run)} ${END_WORDS[run.status]}.`;
}

/** When a run ended, in the browser's own time: the time alone today, with the day otherwise. */
export function endedWhen(endedAt: string, now: Date = new Date()): string {
  const at = new Date(endedAt);
  const time = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (at.toDateString() === now.toDateString()) return time;
  return `${at.toLocaleDateString([], { day: "numeric", month: "short" })}, ${time}`;
}

/** What the browser lets this page do with notifications; `none` where it has none. */
export type BrowserPermission = "default" | "granted" | "denied" | "none";

export function browserPermission(): BrowserPermission {
  return typeof Notification === "undefined" ? "none" : Notification.permission;
}

/** The bell's line about the browser's own notifications, for each permission. */
export const BROWSER_WORDS: Record<Exclude<BrowserPermission, "default">, string> = {
  granted: "The browser also tells you when a run ends while you are looking at another tab or window.",
  denied: "Browser notifications are blocked for this site. Allow them in the browser's site settings to be told there too.",
  none: "This browser has no notifications of its own, so a run's end is told here only.",
};

export const ASK_WORDS =
  "This run is listed under the bell when it ends. The browser can also tell you while you are looking at another tab or window.";

const ICONS = { succeeded: CircleCheck, failed: CircleAlert, stopped: OctagonX };

/** Whether the person is looking at this page now. */
function inView(): boolean {
  return document.visibilityState === "visible" && document.hasFocus();
}

/**
 * Tells a run's end outside the list. Where the person is looking at the run's own project, its
 * workbench says the end itself (the run's panel, the job strip, the offer of Results): the run
 * is listed as seen and nothing more is said. Anywhere else: a toast in this page and, where
 * allowed and while the page does not have the person's attention, the browser's own
 * notification, which opens the run.
 */
function tell(userId: string, run: EndedRun, toast: ReturnType<typeof useToast>, onOpen: (run: EndedRun) => void): void {
  if (inView() && window.location.pathname === projectPath(run.projectId)) {
    markRunSeen(userId, run.runId);
    return;
  }
  toast.show(endSentence(run), run.status === "succeeded" ? "done" : "problem");
  if (browserPermission() !== "granted" || inView()) return;
  try {
    const shown = new Notification(endSentence(run), { body: run.projectName, tag: run.runId });
    shown.onclick = () => {
      window.focus();
      onOpen(run);
      shown.close();
    };
  } catch {
    // A browser that only notifies from a service worker (some phones) throws here: the page still tells.
  }
}

/** The person's record, read again whenever a tab changes it. */
function useNotices(userId: string): Notices {
  const cache = useRef<{ text: string; value: Notices } | null>(null);
  return useSyncExternalStore(
    (listener) => subscribeNotices(userId, listener),
    () => {
      const value = readNotices(userId);
      const text = JSON.stringify(value);
      if (cache.current?.text !== text) cache.current = { text, value };
      return cache.current.value;
    },
  );
}

/**
 * Watches the person's runs and tells each end (a toast, and the browser where allowed) for as
 * long as the app is open on any of its pages; with no one signed in it does nothing. One per
 * page of the browser: the app calls it once, above its pages, so that going from one page to
 * another does not start the watch again.
 */
export function useRunTelling(userId: string | null, onOpen: (run: EndedRun) => void, onSignedOut?: () => void): void {
  const toast = useToast();
  const opens = useRef(onOpen);
  opens.current = onOpen;
  const leaves = useRef(onSignedOut);
  leaves.current = onSignedOut;
  useEffect(() => {
    if (userId === null) return;
    return startRunWatch(userId, {
      onEnded: (run) => tell(userId, run, toast, (r) => opens.current(r)),
      onSignedOut: () => leaves.current?.(),
    });
  }, [userId, toast]);
}

/** The bell, its count, its list and the card that asks about the browser's notifications. */
export function Notifications({
  userId,
  onOpen,
}: {
  userId: string;
  /** Opens a listed run in its project's workbench. */
  onOpen: (run: EndedRun) => void;
}) {
  const notices = useNotices(userId);
  const [open, setOpen] = useState(false);
  /** The runs not seen when the list was opened, which stay marked while it is open. */
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const [asking, setAsking] = useState(false);
  const [permission, setPermission] = useState<BrowserPermission>(browserPermission);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  // The first run queued in this browser asks about the browser's notifications, once.
  useEffect(
    () =>
      onRunQueued(() => {
        if (browserPermission() !== "default" || readNotices(userId).asked) return;
        markAsked(userId);
        setOpen(false);
        setAsking(true);
      }),
    [userId],
  );

  const shown = open || asking;
  useEffect(() => {
    if (!shown) return;
    const away = (event: MouseEvent) => {
      // The list closes on a press elsewhere; the card that asks stays until it is answered, since
      // it is shown once and the next press after Run is rarely meant for it.
      if (root.current !== null && !root.current.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      setAsking(false);
      if (root.current?.contains(document.activeElement)) button.current?.focus();
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", key);
    };
  }, [shown]);

  function toggle() {
    setAsking(false);
    if (open) return setOpen(false);
    setPermission(browserPermission());
    setFresh(new Set(notices.ended.filter((run) => !run.seen).map((run) => run.runId)));
    markSeen(userId);
    setOpen(true);
  }

  /** The browser's own question, from a press of the person's. */
  async function allow() {
    setAsking(false);
    if (typeof Notification === "undefined") return;
    try {
      setPermission(await Notification.requestPermission());
    } catch {
      setPermission(browserPermission());
    }
  }

  const unseen = unseenCount(notices);
  const label = unseen === 0 ? "Notifications" : `Notifications, ${unseen} not seen`;
  return (
    <div className="menu notifications" ref={root}>
      <button
        ref={button}
        type="button"
        className="header-icon notifications-bell"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={unseen === 0 ? "Runs that ended" : `${unseen} ${unseen === 1 ? "run has" : "runs have"} ended since you last looked`}
        onClick={toggle}
      >
        <Bell size={17} aria-hidden="true" />
        {unseen > 0 && (
          <span className="notifications-count" aria-hidden="true" data-testid="notifications-count">
            {unseen > 9 ? "9+" : unseen}
          </span>
        )}
      </button>
      {asking && (
        <div className="menu-list menu-list-end notifications-ask" role="dialog" aria-label="Browser notifications">
          <p>{ASK_WORDS}</p>
          <div className="notifications-ask-buttons">
            <button type="button" className="notifications-allow" onClick={() => void allow()}>
              Allow browser notifications
            </button>
            <button type="button" onClick={() => setAsking(false)}>
              Not now
            </button>
          </div>
        </div>
      )}
      {open && (
        <div className="menu-list menu-list-end notifications-list" role="dialog" aria-label="Notifications">
          <div className="notifications-head">
            <span className="menu-heading">Runs that ended in the last {KEPT_DAYS} days</span>
            <button type="button" className="toast-close" aria-label="Close the notifications" onClick={() => setOpen(false)}>
              <X size={14} aria-hidden="true" />
            </button>
          </div>
          {notices.ended.length === 0 ? (
            <p className="menu-note">
              None yet. A run you start in this browser is listed here when it finishes, fails or is stopped at its stop limit.
            </p>
          ) : (
            <ul className="notifications-runs">
              {notices.ended.map((run) => {
                const Icon = ICONS[run.status];
                return (
                  <li key={run.runId}>
                    <button
                      type="button"
                      className={`menu-item notifications-run notifications-run-${run.status}`}
                      title="Open this run"
                      onClick={() => {
                        setOpen(false);
                        onOpen(run);
                      }}
                    >
                      <Icon size={16} aria-hidden="true" />
                      <span className="notifications-run-text">
                        <span className="notifications-run-name">
                          {runName(run)} {END_WORDS[run.status]}
                        </span>
                        <span className="notifications-run-where">
                          {run.projectName === "" ? "" : `${run.projectName} · `}
                          {endedWhen(run.endedAt)}
                        </span>
                      </span>
                      {fresh.has(run.runId) && <span className="notifications-new">New</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <hr className="menu-separator" />
          {permission === "default" ? (
            <div className="notifications-browser">
              <span>The browser can also tell you when a run ends while you are looking at another tab or window.</span>
              <button type="button" onClick={() => void allow()}>
                Allow browser notifications
              </button>
            </div>
          ) : (
            <p className="menu-note">{BROWSER_WORDS[permission]}</p>
          )}
        </div>
      )}
    </div>
  );
}
