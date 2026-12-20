// SPDX-License-Identifier: AGPL-3.0-or-later
// The start page's Usage area (SPEC 13.4, M19.5a, ADR-188): solver time used today and this
// month, and storage used against the limit, read when the start page opens. The Usage page has
// the detail. Since M23.5 (SPEC 15.6, ADR-322) it also says when the user is at or over the
// storage limit, where new uploads and runs are refused, and tells of raw solver output the daily
// sweep removes within the notice days unless its run is pinned.

import { countedBytes, keptUntilDay, overStorageLimit, rawOutputGoingSoon, type StorageView } from "@clearfea/spec";
import { TriangleAlert, Timer } from "lucide-react";
import { useEffect, useState } from "react";
import { fetchStorage } from "../api/storage";
import { fetchUsage, fetchUsageMeter } from "../api/usage";
import { bytes } from "../billing/bytes";
import { meterClock } from "../layout/UsageMeter";
import { localMonthStart, usedSince } from "./usage";
import { Button } from "../ui";

type Read =
  | { kind: "loading" }
  | { kind: "ok"; today: number; month: number; storage: StorageView }
  | { kind: "error"; problem: string };

/** The start page's short notice of raw output going soon: how many runs, and the first day. */
export function goingSoonWords(storage: StorageView, now: Date): string | null {
  const going = rawOutputGoingSoon(storage.runs, storage.noticeDays, now);
  const first = going[0]?.keptUntil;
  if (first === undefined || first === null) return null;
  const runs = going.length === 1 ? "1 run" : `${going.length} runs`;
  return `Raw solver output of ${runs} is removed after ${keptUntilDay(first)} unless pinned.`;
}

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
          storage: storage.value,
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
        <>
          <dl className="home-usage-facts">
            <dt>Solver time today</dt>
            <dd data-testid="usage-today">{meterClock(read.today)}</dd>
            <dt>Solver time this month</dt>
            <dd data-testid="usage-month">{meterClock(read.month)}</dd>
            <dt>Storage used</dt>
            <dd data-testid="usage-storage">{bytes(countedBytes(read.storage))}</dd>
            <dt>Storage limit</dt>
            <dd data-testid="usage-storage-limit">{bytes(read.storage.freeBytes)}</dd>
          </dl>
          <StorageNotices storage={read.storage} />
        </>
      )}
      {onOpen && (
        <Button kind="quiet" className="home-usage-open" onClick={onOpen}>
          Open the Usage page
        </Button>
      )}
    </div>
  );
}

/** The lines that ask for the user's attention: over the storage limit, and raw output going soon. */
function StorageNotices({ storage }: { storage: StorageView }) {
  const over = overStorageLimit(storage);
  // At the limit is refused as over it is (SPEC 15.6, ADR-322 item 2), and said as it is.
  const where = countedBytes(storage) > storage.freeBytes ? "Over the storage limit" : "At the storage limit";
  const going = goingSoonWords(storage, new Date());
  if (!over && going === null) return null;
  return (
    <div className="home-usage-notices">
      {over && (
        <p className="home-usage-notice" data-testid="usage-over-limit">
          <TriangleAlert size={14} aria-hidden="true" />
          <span>{where}: new uploads and runs are refused until you free space.</span>
        </p>
      )}
      {going !== null && (
        <p className="home-usage-notice" data-testid="usage-raw-going">
          <TriangleAlert size={14} aria-hidden="true" />
          <span>{going}</span>
        </p>
      )}
    </div>
  );
}
