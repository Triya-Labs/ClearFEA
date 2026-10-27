// SPDX-License-Identifier: AGPL-3.0-or-later
// An empty state (M17.4, ADR-144): an icon, what is empty and what to do about it, and the
// action that does it when there is one. Every list or pane that can be empty shows one.

import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
  compact = false,
}: {
  icon: LucideIcon;
  title: string;
  /** What to do about it, in a sentence or two. */
  children?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={`empty-state${compact ? " empty-state-compact" : ""}`}>
      <span className="empty-state-icon" aria-hidden="true">
        <Icon size={compact ? 18 : 24} strokeWidth={1.6} />
      </span>
      <p className="empty-state-title">{title}</p>
      {children !== undefined && <p className="empty-state-text">{children}</p>}
      {action !== undefined && <div className="empty-state-action">{action}</div>}
    </div>
  );
}
