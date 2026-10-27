// SPDX-License-Identifier: AGPL-3.0-or-later
// A loading skeleton (M17.4, ADR-144): what is being loaded, said in words for screen readers
// and tests, over grey bars that shimmer where the content will be. Every list, panel and page
// that loads shows one instead of a line of text alone.

export function Loading({ label, lines = 3, compact = false }: { label: string; lines?: number; compact?: boolean }) {
  return (
    <div className={`skeleton${compact ? " skeleton-compact" : ""}`} role="status" aria-busy="true">
      <span className="skeleton-label">{label}</span>
      {Array.from({ length: lines }, (_, k) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the bars are all alike
        <span key={k} className="skeleton-bar" aria-hidden="true" />
      ))}
    </div>
  );
}
