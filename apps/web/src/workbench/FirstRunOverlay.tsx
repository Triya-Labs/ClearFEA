// SPDX-License-Identifier: AGPL-3.0-or-later
// The first-run overlay's card (SPEC 13.9, M19.14a, ADR-197): one step of the guided tour of the
// tutorial example at a time, over the viewer, where it hides neither the tree nor the panel the
// step opens. It is not modal: the person uses the workbench while it shows, and presses Run in
// the panel themselves. Back and Next move between the steps; Next waits while a step waits for
// the run; Close ends the tour at any step. The steps' words are firstRun.ts's.

import { GraduationCap, X } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { FIRST_RUN_STEPS, type FirstRunStep, nextStep, previousStep, type StepCard } from "./firstRun";

/** The name the card is found by. */
export const FIRST_RUN_NAME = "Your first run";

export function FirstRunOverlay({
  step,
  card,
  onStep,
  onShowLoad,
  onClose,
}: {
  step: FirstRunStep;
  card: StepCard;
  /** Moves to another step. */
  onStep: (next: FirstRunStep) => void;
  /** On the setup step: opens the load, whose faces the viewer then shows. */
  onShowLoad?: () => void;
  /** Ends the tour: Done on the last step, or Close on any. */
  onClose: () => void;
}) {
  const titleId = useId();
  const textId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const at = FIRST_RUN_STEPS.indexOf(step);
  const back = previousStep(step);
  const next = nextStep(step);

  // Each step's heading takes the focus, so a screen reader reads the new step.
  useEffect(() => {
    void step;
    heading.current?.focus();
  }, [step]);

  return (
    <section className="first-run" role="dialog" aria-modal="false" aria-label={FIRST_RUN_NAME} aria-describedby={textId}>
      <div className="first-run-head">
        <GraduationCap size={16} aria-hidden="true" />
        <span className="first-run-count">
          {FIRST_RUN_NAME} · step {at + 1} of {FIRST_RUN_STEPS.length}
        </span>
        <button type="button" className="toast-close" aria-label="Close the tour" title="Close the tour" onClick={onClose}>
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      <h2 className="first-run-title" id={titleId} tabIndex={-1} ref={heading}>
        {card.title}
      </h2>
      <p className="first-run-text" id={textId}>
        {card.text}
      </p>
      {onShowLoad !== undefined && (
        <button type="button" className="link-button first-run-link" onClick={onShowLoad}>
          Show the load
        </button>
      )}
      {card.waiting !== null && (
        <p className="first-run-waiting" role="status">
          {card.waiting}
        </p>
      )}
      <ol className="first-run-dots" aria-hidden="true">
        {FIRST_RUN_STEPS.map((s, index) => (
          <li key={s} className={index === at ? "first-run-dot-on" : index < at ? "first-run-dot-done" : undefined} />
        ))}
      </ol>
      <div className="first-run-actions">
        {back !== null && (
          <button type="button" onClick={() => onStep(back)}>
            Back
          </button>
        )}
        {next === null ? (
          <button type="button" className="first-run-next" onClick={onClose}>
            Done
          </button>
        ) : (
          <button type="button" className="first-run-next" disabled={card.waiting !== null} onClick={() => onStep(next)}>
            Next
          </button>
        )}
      </div>
    </section>
  );
}
