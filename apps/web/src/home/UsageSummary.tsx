// SPDX-License-Identifier: AGPL-3.0-or-later
// The start page's Usage area (SPEC 13.4, M19.5a, ADR-188): solver time used today and this
// month, and storage used, read when the start page opens. The Usage page has the detail.

import { Timer } from "lucide-react";
import { useEffect, useState } from "react";
import { fetchStorage } from "../api/storage";
import { fetchUsage, fetchUsageMeter } from "../api/usage";
import { bytes } from "../billing/bytes";
import { meterClock } from "../layout/UsageMeter";
import { localMonthStart, usedSince } from "./usage";

type Read =
  | { kind: "loading" }
  | { kind: "ok"; today: number; month: number; storage: number }
  | { kind: "error"; problem: string };

export function UsageSummary({ onOpen }: { onOpen?: () => void }) {
  const [read, setRead] = useState<Read>({ kind: "loading" });

  useEffect(() => {
    let live = true;
    void Promise.all([fetchUsageMeter(), fetchUsage(), fetchStorage()]).then(([meter, usage, storage]) => {
      if (!live) return;
      if (meter.kind === "ok" && usage.kind === "ok" && storage.kind === "ok") {
        setRead({
          kind: "ok",
          today: meter.value.usedTodaySeconds,
          month: usedSince(usage.value.jobs, localMonthStart()),
          storage: storage.value.usedBytes,
        });
      } else {
        setRead({ kind: "error", problem: "Your usage could not be read just now. Open the Usage page, or reload the page to try again." });
      }
    });
    return () => {
      live = false;
    };
  }, []);

  return (
    <div className="home-usage">
      <h2 className="home-usage-title">
        <Timer size={15} aria-hidden="true" />
        Usage
      </h2>
      {read.kind === "loading" && <p className="home-usage-note">Reading your usage…</p>}
      {read.kind === "error" && <p className="home-usage-note">{read.problem}</p>}
      {read.kind === "ok" && (
        <dl className="home-usage-facts">
          <dt>Solver time today</dt>
          <dd data-testid="usage-today">{meterClock(read.today)}</dd>
          <dt>Solver time this month</dt>
          <dd data-testid="usage-month">{meterClock(read.month)}</dd>
          <dt>Storage used</dt>
          <dd data-testid="usage-storage">{bytes(read.storage)}</dd>
        </dl>
      )}
      {onOpen && (
        <button type="button" className="link-button home-usage-open" onClick={onOpen}>
          Open the Usage page
        </button>
      )}
    </div>
  );
}
