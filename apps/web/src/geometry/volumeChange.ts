// SPDX-License-Identifier: AGPL-3.0-or-later
// How much a defeature step changes each body's volume (M20.53, ADR-298): the change as a share
// of the body's volume before the step, body by body and feature by feature, and the bodies and
// features that change a body by more than about 5 %, which the preview and the applied step's
// outcome mark so that a feature taken by mistake (a flange's bore with its bolt holes) is seen
// before it is applied. Nothing is refused: the user names what goes (SPEC 3.3).

import type { PrepFeature, PrepStepOutcome } from "@clearfea/spec";

/**
 * A step or a feature that changes a body's volume by more than this share of it is marked. "About
 * 5 %", in the maintainer's words: a plain line, not a gate (ADR-298). A hole or a fillet of the
 * sizes a mesh cannot follow changes a body by far less; a bore, a slot or a pocket that carries
 * the part's shape changes it by more.
 */
export const LARGE_VOLUME_CHANGE = 0.05;

/** A number and its per cent sign stay on one line. */
const PERCENT = "\u00a0%";

/** The line as the words write it. */
export const LARGE_VOLUME_WORDS = `${LARGE_VOLUME_CHANGE * 100}${PERCENT}`;

/** A body's change: its tag, its volumes in cubic metres, and the change as a share of before. */
export interface BodyChange {
  body: number;
  volumeBefore: number;
  volumeAfter: number;
  share: number;
  large: boolean;
}

/** A feature's change of its body, as a share of the body's volume before the step. */
export interface FeatureChange {
  /** The feature's place in the step's list of features, from 0. */
  index: number;
  body: number;
  share: number;
  large: boolean;
}

/** The change from `before` to `after` as a share of `before`; null when there is no volume before. */
export function shareOf(before: number, after: number): number | null {
  return before > 0 ? (after - before) / before : null;
}

const isLarge = (share: number) => Math.abs(share) > LARGE_VOLUME_CHANGE;

/**
 * A change as the words write it, with its sign, the number and "%" kept on one line: "+23 %",
 * "+1.6 %", "-0.033 %", "+0.012 %"; two significant digits under 10 %, whole numbers above, and as
 * many more digits as it takes for a change marked as more than 5 % never to read as 5 %
 * ("+5.04 %"). A change that would round to nothing is "under 0.001 %".
 */
export function changeText(share: number): string {
  const percent = share * 100;
  const size = Math.abs(percent);
  const sign = percent < 0 ? "-" : "+";
  if (size === 0) return `0${PERCENT}`;
  if (size < 0.001) return `under 0.001${PERCENT}`;
  if (size >= 10) return `${sign}${Math.round(size)}${PERCENT}`;
  for (let digits = 2; digits < 9; digits++) {
    const shown = Number(size.toPrecision(digits));
    if (!isLarge(share) || shown > LARGE_VOLUME_CHANGE * 100) return `${sign}${shown}${PERCENT}`;
  }
  return `${sign}${size}${PERCENT}`;
}

/**
 * A scale's change of volume as the words write it (M20.14, ADR-306): the factor cubed, as a
 * number of times, which a percentage ("+1638606 %" for inches to millimetres) would hide.
 */
export function timesText(before: number, after: number): string | null {
  if (!(before > 0) || !(after > 0)) return null;
  return `${Number((after / before).toPrecision(5))} times as much, the factor cubed`;
}

/**
 * Each body a defeature step changed, in the order the step gives them, with its change; an empty
 * list for a step that gives none (another kind, or a step from before M20.53).
 */
export function bodyChanges(step: Pick<PrepStepOutcome, "bodyVolumes">): BodyChange[] {
  return (step.bodyVolumes ?? []).flatMap((b) => {
    const share = shareOf(b.volumeBefore, b.volumeAfter);
    return share === null ? [] : [{ ...b, share, large: isLarge(share) }];
  });
}

/**
 * Each feature removed that changed its body, with the change as a share of the body's volume
 * before the step: the features of a body add up to its own change.
 */
export function featureChanges(step: Pick<PrepStepOutcome, "bodyVolumes" | "features">): FeatureChange[] {
  const before = new Map((step.bodyVolumes ?? []).map((b) => [b.body, b.volumeBefore]));
  return (step.features ?? []).flatMap((feature: PrepFeature, index) => {
    if (feature.status !== "removed" || feature.body === undefined || feature.volumeChange === undefined) return [];
    const volume = before.get(feature.body);
    if (volume === undefined || !(volume > 0)) return [];
    const share = feature.volumeChange / volume;
    return [{ index, body: feature.body, share, large: isLarge(share) }];
  });
}

/**
 * The words that mark a step changing a body's volume by more than about 5 %, or a feature doing
 * so alone, naming the bodies and the features; null when there is none. `picked`: the step
 * removes faces picked rather than features up to a size, so the advice is to pick fewer.
 */
export function largeChangeWords({
  bodies,
  features,
  preview,
  bodyName,
  featureName,
  picked,
}: {
  bodies: readonly BodyChange[];
  features: readonly FeatureChange[];
  preview: boolean;
  bodyName: (tag: number) => string;
  featureName: (index: number) => string;
  picked: boolean;
}): string | null {
  const large = bodies.filter((b) => b.large);
  const alone = features.filter((f) => f.large);
  if (large.length === 0 && alone.length === 0) return null;
  const words: string[] = [];
  if (large.length === 1 && large[0] !== undefined) {
    const [b] = large;
    words.push(`This step ${preview ? "would change" : "changed"} the volume of ${bodyName(b.body)} by ${changeText(b.share)}, more than ${LARGE_VOLUME_WORDS}.`);
  } else if (large.length > 1) {
    const each = large.map((b) => `${bodyName(b.body)} by ${changeText(b.share)}`);
    words.push(`This step ${preview ? "would change" : "changed"} the volumes of ${listed(each)}, each more than ${LARGE_VOLUME_WORDS}.`);
  }
  // A feature's body is "it" where the sentence before names that body alone.
  const it = large.length === 1 ? large[0]?.body : undefined;
  if (alone.length > 0) {
    const each = alone.map(
      (f) => `${featureName(f.index)} alone ${preview ? "changes" : "changed"} ${f.body === it ? "it" : `the volume of ${bodyName(f.body)}`} by ${changeText(f.share)}`,
    );
    words.push(`${listed(each)}.`);
  }
  words.push(
    preview
      ? picked
        ? "Check that every face picked is of a feature to remove: a bore, a slot or a pocket that gives the part its shape goes as readily as a small hole. Pick fewer faces to keep it."
        : "Check that every feature listed is one to remove: a bore, a slot or a pocket that gives the part its shape is found as readily as a small hole. To keep one, list a face of it under Faces to keep, or enter a smaller size."
      : "If that was not meant, go back to the preparation before.",
  );
  return words.join(" ");
}

/** "a", "a and b", "a, b and c". */
function listed(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
