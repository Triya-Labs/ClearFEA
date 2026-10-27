// SPDX-License-Identifier: AGPL-3.0-or-later
// Toasts (M17.4, ADR-144): short notes that something was done (a view saved, a screenshot
// taken) or failed, stacked at the bottom right over everything. A note goes after five seconds;
// a problem stays until it is closed, since it says what to do. One provider at the root; any
// component calls `useToast()`. Without a provider (a component tested alone) toasts are dropped.

import { CircleAlert, CircleCheck, X } from "lucide-react";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

export type ToastKind = "done" | "problem";

type Toast = { id: number; kind: ToastKind; text: string };

type Toaster = { show: (text: string, kind?: ToastKind) => void };

const ToastContext = createContext<Toaster>({ show: () => {} });

/** How long a note that something was done stays, in milliseconds. */
export const TOAST_MS = 5000;

/** The toaster of the nearest provider. */
export function useToast(): Toaster {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(1);
  const close = useCallback((id: number) => setToasts((was) => was.filter((t) => t.id !== id)), []);
  const show = useCallback((text: string, kind: ToastKind = "done") => {
    const id = next.current++;
    // The same note twice in a row is shown once.
    setToasts((was) => [...was.filter((t) => t.text !== text), { id, kind, text }].slice(-4));
  }, []);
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
  useEffect(() => {
    if (toast.kind !== "done") return;
    const timer = setTimeout(() => onClose(toast.id), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast.kind, toast.id, onClose]);
  const Icon = toast.kind === "done" ? CircleCheck : CircleAlert;
  return (
    <div className={`toast toast-${toast.kind}`} role={toast.kind === "problem" ? "alert" : "status"}>
      <Icon size={16} aria-hidden="true" className="toast-icon" />
      <span className="toast-text">{toast.text}</span>
      <button type="button" className="toast-close" aria-label="Close the message" onClick={() => onClose(toast.id)}>
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
