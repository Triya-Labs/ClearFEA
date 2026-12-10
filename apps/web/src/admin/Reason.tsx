// SPDX-License-Identifier: AGPL-3.0-or-later
// The reason an admin states for an action (M19.9, SPEC 16.1 item 2, ADR-186 item 5), stored with
// the action's audit event. Cancel, re-queue and allowlist changes demand one; a settings change,
// a machine size and the pause switch take one and do not demand it.

/** Longest reason, as admin.schema.json's AdminReason says. */
export const MAX_REASON = 500;

/** The reason to send: trimmed, or undefined when nothing was typed. */
export function reasonOf(text: string): string | undefined {
  const trimmed = text.trim();
  return trimmed === "" ? undefined : trimmed;
}

/** A field for the reason; `label` names it where a tab has more than one. */
export function ReasonField({
  value,
  onChange,
  required,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  required: boolean;
  label?: string;
}) {
  return (
    <label className="field admin-reason">
      <span>{label ?? (required ? "Reason" : "Reason (optional)")}</span>
      <input
        name="reason"
        value={value}
        maxLength={MAX_REASON}
        required={required}
        placeholder={required ? "Why, for the event log" : "Saved with the change in the event log"}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}
