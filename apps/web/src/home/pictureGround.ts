// SPDX-License-Identifier: AGPL-3.0-or-later
// The ground of a project's picture (M22.24). A picture is stored with a clear ground, so the card
// draws the theme's own behind the model. One stored before that has a flat light ground, which
// stayed white in the dark theme: it is taken off here when the picture is shown, so no stored
// picture has to be drawn again.

/** The flat ground pictures were stored with before M22.24: #eef1f5. */
export const OLD_GROUND = [0xee, 0xf1, 0xf5] as const;

/** Makes every pixel of the old ground clear, in place. False, and nothing changed, when the corners are not of it. */
export function clearOldGround(pixels: { data: Uint8ClampedArray; width: number; height: number }): boolean {
  const { data, width, height } = pixels;
  const isGround = (i: number) =>
    data[i] === OLD_GROUND[0] && data[i + 1] === OLD_GROUND[1] && data[i + 2] === OLD_GROUND[2] && data[i + 3] === 255;
  const corners = [0, width - 1, (height - 1) * width, height * width - 1];
  if (width === 0 || height === 0 || !corners.every((c) => isGround(c * 4))) return false;
  for (let i = 0; i < data.length; i += 4) if (isGround(i)) data[i + 3] = 0;
  return true;
}

/** The loaded picture without its old flat ground, as a data URL; null for a picture that has none. */
export function withoutOldGround(image: HTMLImageElement): string | null {
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d");
  if (context === null || canvas.width === 0 || canvas.height === 0) return null;
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  if (!clearOldGround(pixels)) return null;
  context.putImageData(pixels, 0, 0);
  return canvas.toDataURL("image/png");
}
