// SPDX-License-Identifier: AGPL-3.0-or-later
// Toasts (M17.4, ADR-144): short notes that something was done (a view saved, a screenshot
// taken) or failed, stacked at the bottom right over everything. A note goes after five seconds;
// a problem stays until it is closed, since it says what to do. A note may carry one action (Undo,
// M24.37): it stays longer, waits while the pointer or the keys are on it, and goes when the
// action is taken or when its caller takes it away. One provider at the root; any component calls
// `useToast()`. Without a provider (a component tested alone) toasts are dropped.

import { CircleAlert, CircleCheck, X } from "lucide-react";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

export type ToastKind = "done" | "problem";

/** What a note offers to do: one button beside its words. */
export type ToastAction = { label: string; icon?: ReactNode; onSelect: () => void };

type Toast = { id: number; kind: ToastKind; text: string; action?: ToastAction };

/** `show` returns how to take the note away again before its time. */
type Toaster = { show: (text: string, kind?: ToastKind, action?: ToastAction) => () => void };

const ToastContext = createContext<Toaster>({ show: () => () => {} });

/** How long a note that something was done stays, in milliseconds. */
export const TOAST_MS = 5000;
/** How long one with an action stays, so that there is time to read it and to reach its button. */
export const ACTION_TOAST_MS = 20000;

/** The toaster of the nearest provider. */
export function useToast(): Toaster {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(1);
  const close = useCallback((id: number) => setToasts((was) => was.filter((t) => t.id !== id)), []);
  const show = useCallback(
    (text: string, kind: ToastKind = "done", action?: ToastAction) => {
      const id = next.current++;
      // The same note twice in a row is shown once.
      setToasts((was) => [...was.filter((t) => t.text !== text), { id, kind, text, action }].slice(-4));
      return () => close(id);
    },
    [close],
  );
  const toaster = useMemo(() => ({ show }), [show]);
  return (
    <ToastContext.Provider value={toaster}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((toast) => (
          <ToastItem key={toast.id} toast={toast} onClose={close} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastItem({ toast, onClose }: { toast: Toast; onClose: (id: number) => void }) {
  const { id, kind, action } = toast;
  // Whether the pointer or the keys are on a note with an action, whose time then waits.
  const [on, setOn] = useState(false);
  const stays = kind !== "done" || on;
  const time = action === undefined ? TOAST_MS : ACTION_TOAST_MS;
  useEffect(() => {
    if (stays) return;
    const timer = setTimeout(() => onClose(id), time);
    return () => clearTimeout(timer);
  }, [stays, time, id, onClose]);
  const waits = action !== undefined && {
    onMouseEnter: () => setOn(true),
    onMouseLeave: () => setOn(false),
    onFocus: () => setOn(true),
    onBlur: () => setOn(false),
  };
  const Icon = kind === "done" ? CircleCheck : CircleAlert;
  return (
    <div className={`toast toast-${kind}`} role={kind === "problem" ? "alert" : "status"} {...waits}>
      <Icon size={16} aria-hidden="true" className="toast-icon" />
      <span className="toast-text">{toast.text}</span>
      {action !== undefined && (
        <button
          type="button"
          className="toast-action"
          onClick={() => {
            onClose(id);
            action.onSelect();
          }}
        >
          {action.icon}
          {action.label}
        </button>
      )}
      <button type="button" className="toast-close" aria-label="Close the message" onClick={() => onClose(id)}>
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
