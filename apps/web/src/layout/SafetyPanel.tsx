// SPDX-License-Identifier: AGPL-3.0-or-later
// The safety factor tool's panel over the result view (SPEC 11.5; M21.11, ADR-307): the theory,
// the limit and the output the safety factor is drawn by, and a typed limit in the result's
// pressure unit. The field itself is src/viewer/safety.ts.

import { X } from "lucide-react";
import { useState } from "react";
import { fromSi, toSi } from "../units/convert";
import {
  BRITTLE_WARNING,
  LIMITS,
  OUTPUTS,
  type SafetyLimit,
  type SafetyOutput,
  type SafetySettings,
  type SafetyTheory,
  THEORIES,
} from "../viewer/safety";

/** A stress in the display unit, to four figures, for a field's first text. */
function text(pascals: number | null | undefined, unit: string): string {
  return typeof pascals === "number" ? String(Number(fromSi(pascals, unit, "pressure").toPrecision(4))) : "";
}

export function SafetyPanel({
  settings,
  pressureUnit,
  problem,
  onChange,
  onClose,
}: {
  settings: SafetySettings;
  /** The unit stresses are shown and typed in. */
  pressureUnit: string;
  /** Why the field cannot be drawn with these settings, or null. */
  problem: string | null;
  onChange: (next: SafetySettings) => void;
  onClose: () => void;
}) {
  const [tension, setTension] = useState(() => text(settings.tension, pressureUnit));
  const [compression, setCompression] = useState(() => text(settings.compression, pressureUnit));
  const typed = (value: string): number | null => {
    const v = Number(value);
    return value.trim() !== "" && Number.isFinite(v) && v > 0 ? toSi(v, pressureUnit, "pressure") : null;
  };
  const brittle = settings.theory === "maxPrincipal" || settings.theory === "mohrCoulomb";
  return (
    <section className="viewer-panel viewer-safety-panel" aria-label="Safety factor tool">
      <div className="viewer-panel-title">
        Safety factor
        <button type="button" className="viewer-panel-close" title="Close" aria-label="Close the safety factor tool" onClick={onClose}>
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      <label className="viewer-field">
        Theory
        <select
          value={settings.theory}
          onChange={(event) => onChange({ ...settings, theory: event.target.value as SafetyTheory })}
        >
          {(Object.keys(THEORIES) as SafetyTheory[]).map((t) => (
            <option key={t} value={t}>
              {THEORIES[t]}
            </option>
          ))}
        </select>
      </label>
      <label className="viewer-field">
        Limit
        <select value={settings.limit} onChange={(event) => onChange({ ...settings, limit: event.target.value as SafetyLimit })}>
          {(Object.keys(LIMITS) as SafetyLimit[]).map((l) => (
            <option key={l} value={l}>
              {LIMITS[l]}
            </option>
          ))}
        </select>
      </label>
      {settings.limit === "custom" && (
        <label className="viewer-field">
          {settings.theory === "mohrCoulomb" ? "Tensile limit" : "Limit"} ({pressureUnit})
          <input
            type="text"
            inputMode="decimal"
            aria-label="Typed limit"
            value={tension}
            onChange={(event) => {
              setTension(event.target.value);
              onChange({ ...settings, tension: typed(event.target.value) });
            }}
          />
        </label>
      )}
      {settings.theory === "mohrCoulomb" && (
        <label className="viewer-field">
          Compressive limit ({pressureUnit})
          <input
            type="text"
            inputMode="decimal"
            aria-label="Compressive limit"
            placeholder="the tensile limit"
            value={compression}
            onChange={(event) => {
              setCompression(event.target.value);
              onChange({ ...settings, compression: typed(event.target.value) });
            }}
          />
        </label>
      )}
      <label className="viewer-field">
        Show
        <select value={settings.output} onChange={(event) => onChange({ ...settings, output: event.target.value as SafetyOutput })}>
          {(Object.keys(OUTPUTS) as SafetyOutput[]).map((o) => (
            <option key={o} value={o}>
              {OUTPUTS[o]}
            </option>
          ))}
        </select>
      </label>
      {problem !== null && (
        <span className="form-problem" role="alert">
          {problem}
        </span>
      )}
      <span className="viewer-hint">
        {settings.output === "factor"
          ? "The limit over the stress, at most 15."
          : settings.output === "margin"
            ? "The safety factor less 1, at most 14."
            : "The stress over the limit."}{" "}
        {settings.theory === "mohrCoulomb"
          ? "A tension against the tensile limit and a compression against the compressive one; materials hold no compressive strength, so it is the tensile limit unless typed."
          : ""}{" "}
        Worked out from the nodal stresses, for reference only; a node of two materials takes the weaker.
      </span>
      {brittle && <span className="viewer-hint viewer-warning">{BRITTLE_WARNING}</span>}
    </section>
  );
}
