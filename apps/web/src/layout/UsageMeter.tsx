// SPDX-License-Identifier: AGPL-3.0-or-later
// The title bar's usage meter (M18.4, SPEC 15.4, 17.15, ADR-169): the solver time used today,
// from GET /api/usage counted from the browser's midnight. When the server offers a quota (the
// quota capability) and GET /api/usage reports one, it shows the time left of the allowance and
// when more returns instead. Read when the page opens, every minute and when `refresh` changes.

import type { UsageMeter as Meter } from "@clearfea/spec";
import { Timer } from "lucide-react";
import { useEffect, useState } from "react";
import { capabilities } from "../api/capabilities";
import { fetchUsageMeter } from "../api/usage";

/** Solver time on a clock: m:ss, or h:mm:ss from an hour. */
export function meterClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const [h, m, s] = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60];
  const two = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

/** What the meter says, and its longer explanation, for a reading and whether quotas are offered. */
export function meterText(meter: Meter, quotaOffered: boolean): { text: string; title: string } {
  const { quota } = meter;
  if (!quotaOffered || quota === null) {
    return { text: `Today ${meterClock(meter.usedTodaySeconds)}`, title: "Solver time used today" };
  }
  const left = Math.max(0, quota.allowanceSeconds - quota.usedSeconds);
  const returns =
    quota.nextReturnAt === null
      ? ""
      : `; more returns at ${new Date(quota.nextReturnAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  return {
    text: `${meterClock(left)} left`,
    title: `Solver time left: ${meterClock(left)} of ${meterClock(quota.allowanceSeconds)}${returns}`,
  };
}

const EVERY_MS = 60_000;

export function UsageMeter({ onOpen, refresh }: { onOpen?: () => void; refresh?: unknown }) {
  const [shown, setShown] = useState<{ text: string; title: string } | null>(null);

  useEffect(() => {
    void refresh;
    let live = true;
    const read = async () => {
      const [meter, offered] = await Promise.all([fetchUsageMeter(), capabilities()]);
      if (!live || meter.kind !== "ok") return;
      setShown(meterText(meter.value, offered.kind === "ok" && offered.value.quota));
    };
    void read();
    const timer = setInterval(() => void read(), EVERY_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [refresh]);

  if (shown === null) return null;
  return (
    <button type="button" className="usage-meter" title={shown.title} aria-label={shown.title} onClick={onOpen}>
      <Timer size={15} aria-hidden="true" />
      <span data-testid="usage-meter">{shown.text}</span>
    </button>
  );
}
