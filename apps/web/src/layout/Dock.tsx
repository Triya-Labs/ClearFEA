// SPDX-License-Identifier: AGPL-3.0-or-later
// The bottom dock (SPEC 13.1, M19.2c, ADR-180): Messages and Log, under the viewer. It starts
// folded and then draws nothing: the status bar's one button, with the counts, opens it, and a
// tab is drawn when it has content (M25.8, ADR-348 item 12). Messages lists what the pre-run checks and the project's jobs report
// (`messages.ts`), with a count per kind, a filter per kind and "Go to object", which opens the
// tree node a message names. Log is the solver log of the run open. Issues (M20.10a) lists what
// the geometry check found in the geometry shown, each shown in the viewer by a click. Statistics
// and Quality (M20.9c) are the mesh's: its counts, and its quality report with the badge of its
// grade on the tab. The tabs are in SPEC 13.1's order.
//
// A message a job brings pops over the status bar for 5 s and then stays as the status bar's
// count (`usePoppedMessages`, `MessagePop`).
//
// A message about what stopped a mesh (SPEC 4.5, M20.9d, ADR-304) says under its words what it
// names and carries its actions (`failures.ts`), each greyed with its reason when it cannot be
// taken; the pop says what it names too.

import { ChevronDown, CircleX, Info, ListChecks, TriangleAlert, X } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MeshQuality } from "@clearfea/spec";
import type { Issue, Target } from "../geometry/check";
import type { MessageAction } from "./failures";
import { QualityBadge } from "./MeshQualityPanels";
import { type Counts, countsOf, type Message, newMessages, SEVERITIES, type Severity, severityName } from "./messages";

export type DockTab = "messages" | "log" | "statistics" | "quality" | "issues";

/** How long a new message stays up before it folds into the status bar's count. */
export const POP_MS = 5000;

export const SEVERITY_ICONS = { error: CircleX, warning: TriangleAlert, info: Info } as const;

export function SeverityIcon({ severity, size = 15 }: { severity: Severity; size?: number }) {
  const Icon = SEVERITY_ICONS[severity];
  return <Icon size={size} aria-hidden="true" className={`severity severity-${severity}`} />;
}

/** What a message about a stopped mesh names, in words, and what it offers (SPEC 4.5). */
export type MessageFailure = { where: string | null; actions: readonly MessageAction[] };

/** What the Messages pane does with a stopped mesh's message: says what it names, and takes its actions. */
export type FailureHandlers = {
  failureOf: (message: Message) => MessageFailure | null;
  onAction: (message: Message, action: MessageAction["id"]) => void;
};

/** What a run's log tab shows: whose log it is and its text so far. */
export type DockLog = { title: string; text: string } | null;

export function Dock({
  open,
  tab,
  onOpenChange,
  onTabChange,
  messages,
  onGoTo,
  failures,
  log,
  issues = [],
  onShowIssue = () => {},
  onOpenCheck = () => {},
  quality = null,
  statistics = null,
  qualityBadge = null,
  hasMesh = false,
  checked = null,
}: {
  open: boolean;
  tab: DockTab;
  onOpenChange: (open: boolean) => void;
  onTabChange: (tab: DockTab) => void;
  messages: readonly Message[];
  onGoTo: (message: Message) => void;
  /** What a stopped mesh's message names and offers (SPEC 4.5); without it, messages show their words alone. */
  failures?: FailureHandlers;
  /** The open run's log, or null when no run is open. */
  log: DockLog;
  /** What the geometry check found in the geometry shown (M20.10a). */
  issues?: readonly Issue[];
  /** Shows an issue's bodies, faces and edges in the viewer. */
  onShowIssue?: (target: Target) => void;
  /** Opens Check geometry, with the actions. */
  onOpenCheck?: () => void;
  /** The mesh's Quality and Statistics tabs (M20.9c), and the grade the Quality tab's badge shows. */
  quality?: ReactNode;
  statistics?: ReactNode;
  qualityBadge?: MeshQuality | null;
  /** Whether a mesh is open, which is what Statistics and Quality are about. */
  hasMesh?: boolean;
  /** What Check model found, above the list, once it was asked for (SPEC 10.5, 13.3; M21.9); null otherwise. */
  checked?: string | null;
}) {
  const counts = countsOf(messages);
  const issueCounts = countsOf(issues);
  // Folded, the dock draws nothing: the status bar's button opens it (ADR-348 item 12).
  if (!open) return null;
  // A tab is drawn when it has content, and while it is the one open, which then says what it waits for.
  const shown: Record<DockTab, boolean> = {
    messages: true,
    log: log !== null || tab === "log",
    statistics: hasMesh || tab === "statistics",
    quality: hasMesh || tab === "quality",
    issues: issues.length > 0 || tab === "issues",
  };
  const tabButton = (id: DockTab, label: ReactNode, name: string) =>
    shown[id] ? (
      <button
        type="button"
        role="tab"
        id={`dock-tab-${id}`}
        aria-selected={tab === id}
        aria-controls={tab === id ? `dock-panel-${id}` : undefined}
        aria-label={name}
        className="dock-tab"
        onClick={() => onTabChange(id)}
      >
        {label}
      </button>
    ) : null;
  return (
    <section className="dock dock-open" aria-label="Dock">
      <div className="dock-bar">
        <div className="dock-tabs" role="tablist" aria-label="Dock tabs">
          {tabButton(
            "messages",
            <>
              <span>Messages</span>
              {SEVERITIES.map((s) =>
                counts[s] > 0 ? (
                  <span key={s} className={`dock-count dock-count-${s}`}>
                    <SeverityIcon severity={s} size={13} />
                    {counts[s]}
                  </span>
                ) : null,
              )}
            </>,
            `Messages, ${messages.length}`,
          )}
          {tabButton("log", <span>Log</span>, "Log")}
          {tabButton("statistics", <span>Statistics</span>, "Statistics")}
          {tabButton(
            "quality",
            <>
              <span>Quality</span>
              {qualityBadge !== null && <QualityBadge quality={qualityBadge} />}
            </>,
            "Quality",
          )}
          {tabButton(
            "issues",
            <>
              <span>Issues</span>
              {SEVERITIES.map((s) =>
                issueCounts[s] > 0 ? (
                  <span key={s} className={`dock-count dock-count-${s}`}>
                    <SeverityIcon severity={s} size={13} />
                    {issueCounts[s]}
                  </span>
                ) : null,
              )}
            </>,
            `Issues, ${issues.length}`,
          )}
        </div>
        <button
          type="button"
          className="header-icon dock-fold"
          aria-expanded={true}
          aria-label="Hide the dock"
          title="Hide the dock"
          onClick={() => onOpenChange(false)}
        >
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      </div>
      {tab === "messages" && <MessagesPane messages={messages} counts={counts} onGoTo={onGoTo} failures={failures} checked={checked} />}
      {tab === "issues" && <IssuesPane issues={issues} onShow={onShowIssue} onOpenCheck={onOpenCheck} />}
      {tab === "log" && <LogPane log={log} />}
      {tab === "statistics" && statistics}
      {tab === "quality" && quality}
    </section>
  );
}

function MessagesPane({
  messages,
  counts,
  onGoTo,
  failures,
  checked,
}: {
  messages: readonly Message[];
  counts: Counts;
  onGoTo: (message: Message) => void;
  failures?: FailureHandlers;
  checked: string | null;
}) {
  // Each kind can be hidden; all are shown at first.
  const [hidden, setHidden] = useState<ReadonlySet<Severity>>(new Set());
  const shown = messages.filter((m) => !hidden.has(m.severity));
  return (
    <div className="dock-panel" id="dock-panel-messages" role="tabpanel" aria-labelledby="dock-tab-messages">
      <fieldset className="dock-filters" aria-label="Show messages of each kind">
        {SEVERITIES.map((s) => (
          <button
            key={s}
            type="button"
            className="dock-filter"
            aria-pressed={!hidden.has(s)}
            title={hidden.has(s) ? `Show the ${severityName(s).toLowerCase()}` : `Hide the ${severityName(s).toLowerCase()}`}
            onClick={() =>
              setHidden((was) => {
                const next = new Set(was);
                if (next.has(s)) next.delete(s);
                else next.add(s);
                return next;
              })
            }
          >
            <SeverityIcon severity={s} size={13} />
            {severityName(s)} {counts[s]}
          </button>
        ))}
      </fieldset>
      {checked !== null && (
        <p className="dock-checked" role="status">
          <ListChecks size={14} aria-hidden="true" />
          {checked}
        </p>
      )}
      {messages.length === 0 ? (
        <p className="dock-empty">No messages. What stops a run and any job that fails are listed here.</p>
      ) : shown.length === 0 ? (
        <p className="dock-empty">Every message is filtered out. Press a kind above to show it again.</p>
      ) : (
        <table className="dock-messages" aria-label="Messages">
          <thead>
            <tr>
              <th scope="col">
                <span className="visually-hidden">Kind</span>
              </th>
              <th scope="col">Message</th>
              <th scope="col">From</th>
              <th scope="col">Object</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((m) => (
              <tr key={m.id} className={`dock-message dock-message-${m.severity}`}>
                <td>
                  <SeverityIcon severity={m.severity} />
                  <span className="visually-hidden">{severityName(m.severity)}</span>
                </td>
                <td>
                  {m.text}
                  {failures !== undefined && <FailureDetail message={m} failures={failures} />}
                </td>
                <td className="dock-source">{m.source}</td>
                <td>
                  <button type="button" className="link-button" title={`Open ${m.object}`} onClick={() => onGoTo(m)}>
                    Go to object
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** Under a stopped mesh's message: what it names, and its actions (SPEC 4.5). */
function FailureDetail({ message, failures }: { message: Message; failures: FailureHandlers }) {
  const failure = failures.failureOf(message);
  if (failure === null) return null;
  return (
    <>
      {failure.where !== null && <span className="dock-message-where">{failure.where}</span>}
      {failure.actions.length > 0 && (
        <fieldset className="dock-message-actions" aria-label="What to try">
          {failure.actions.map((a) => (
            <button
              key={a.id}
              type="button"
              aria-disabled={a.unavailable === null ? undefined : "true"}
              className={a.unavailable === null ? undefined : "dock-action-greyed"}
              title={a.unavailable ?? a.title}
              onClick={a.unavailable === null ? () => failures.onAction(message, a.id) : undefined}
            >
              {a.label}
            </button>
          ))}
        </fieldset>
      )}
    </>
  );
}

function IssuesPane({
  issues,
  onShow,
  onOpenCheck,
}: {
  issues: readonly Issue[];
  onShow: (target: Target) => void;
  onOpenCheck: () => void;
}) {
  return (
    <div className="dock-panel" id="dock-panel-issues" role="tabpanel" aria-labelledby="dock-tab-issues">
      {issues.length === 0 ? (
        <p className="dock-empty">No issues. What the geometry check finds in the geometry shown is listed here.</p>
      ) : (
        <table className="dock-messages" aria-label="Issues">
          <thead>
            <tr>
              <th scope="col">
                <span className="visually-hidden">Kind</span>
              </th>
              <th scope="col">Issue</th>
              <th scope="col">Check</th>
              <th scope="col">
                <span className="visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {issues.map((issue) => (
              <tr key={issue.id} className={`dock-message dock-message-${issue.severity}`}>
                <td>
                  <SeverityIcon severity={issue.severity} />
                  <span className="visually-hidden">{severityName(issue.severity)}</span>
                </td>
                <td>{issue.text}</td>
                <td className="dock-source">{issue.checkName}</td>
                <td>
                  {issue.target.bodies.length + issue.target.faces.length + issue.target.edges.length > 0 && (
                    <button type="button" className="link-button" onClick={() => onShow(issue.target)}>
                      Show
                    </button>
                  )}{" "}
                  <button type="button" className="link-button" onClick={onOpenCheck}>
                    Check geometry
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function LogPane({ log }: { log: DockLog }) {
  const box = useRef<HTMLPreElement>(null);
  // The view follows new lines while it is at the bottom, and stays where the user scrolled to otherwise.
  const atBottom = useRef(true);
  const text = log?.text ?? "";
  useLayoutEffect(() => {
    void text;
    const el = box.current;
    if (el !== null && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [text]);
  return (
    <div className="dock-panel" id="dock-panel-log" role="tabpanel" aria-labelledby="dock-tab-log">
      {log === null ? (
        <p className="dock-empty">Open a run in the tree to see its solver log here.</p>
      ) : (
        <>
          <p className="dock-log-title">{log.title}</p>
          <pre
            ref={box}
            className="dock-log"
            onScroll={(event) => {
              const el = event.currentTarget;
              atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 4;
            }}
          >
            {log.text === "" ? "No output yet." : log.text}
          </pre>
        </>
      )}
    </div>
  );
}

/**
 * The job messages that arrived since the list was first read, for 5 s after they arrive (SPEC
 * 13.1). What was already there when the project opened does not pop.
 */
export function usePoppedMessages(messages: readonly Message[], ready: boolean): { popped: Message[]; dismiss: () => void } {
  // Errors first, as the list keeps them, so the first popped is the worst.
  const seen = useRef<Set<string> | null>(null);
  const [popped, setPopped] = useState<Message[]>([]);
  const fromJobs = messages.filter((m) => m.target.kind === "job");
  const key = fromJobs.map((m) => m.id).join("|");
  const latest = useRef(fromJobs);
  latest.current = fromJobs;
  useEffect(() => {
    void key;
    if (!ready) return;
    const now = latest.current;
    if (seen.current === null) {
      seen.current = new Set(now.map((m) => m.id));
      return;
    }
    const fresh = newMessages(seen.current, now);
    for (const m of fresh) seen.current.add(m.id);
    if (fresh.length > 0) setPopped(fresh);
  }, [key, ready]);
  useEffect(() => {
    if (popped.length === 0) return;
    const timer = setTimeout(() => setPopped([]), POP_MS);
    return () => clearTimeout(timer);
  }, [popped]);
  return { popped, dismiss: () => setPopped([]) };
}

/** New messages over the status bar, until they fold into its count. */
export function MessagePop({
  messages,
  onGoTo,
  onShowAll,
  onClose,
  failureOf,
}: {
  messages: readonly Message[];
  onGoTo: (message: Message) => void;
  onShowAll: () => void;
  onClose: () => void;
  /** What a stopped mesh's message names (SPEC 4.5), said under its words. */
  failureOf?: (message: Message) => MessageFailure | null;
}) {
  if (messages.length === 0) return null;
  return (
    <section className={`message-pop message-pop-${messages[0]?.severity ?? "info"}`} role="status" aria-label="New messages">
      <ul>
        {messages.slice(0, 3).map((m) => {
          const where = failureOf?.(m)?.where ?? null;
          return (
            <li key={m.id}>
              <SeverityIcon severity={m.severity} />
              <span className="message-pop-text">
                {m.text}
                {where !== null && <span className="dock-message-where">{where}</span>}
              </span>
              <button type="button" className="link-button" title={`Open ${m.object}`} onClick={() => onGoTo(m)}>
                Go to object
              </button>
            </li>
          );
        })}
      </ul>
      <div className="message-pop-actions">
        <button type="button" className="link-button" onClick={onShowAll}>
          {messages.length > 3 ? `Show all ${messages.length} in Messages` : "Show in Messages"}
        </button>
        <button type="button" className="toast-close" aria-label="Close the new messages" onClick={onClose}>
          <X size={14} aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
