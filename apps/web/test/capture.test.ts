// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { captureName } from "../src/layout/ResultRibbon";
import { overlayScale } from "../src/viewer/figure";

describe("screenshot and video capture (M17.2)", () => {
  it("names the file after what is drawn", () => {
    expect(captureName("Von Mises stress", "png")).toBe("clearfea-von-mises-stress.png");
    expect(captureName("Normal stress σxx along Flange", "webm")).toBe("clearfea-normal-stress-xx-along-flange.webm");
    expect(captureName("σ", "png")).toBe("clearfea-result.png");
  });

  it("draws the overlay as on a report figure at its width, smaller on a narrower picture", () => {
    expect(overlayScale(1600)).toBe(1);
    expect(overlayScale(3200)).toBe(1);
    expect(overlayScale(1200)).toBe(0.75);
    expect(overlayScale(400)).toBe(0.5);
  });
});
