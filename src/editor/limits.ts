// Size limits for iOS Safari (iPhone 12 is the baseline device).

/** Safari refuses canvases larger than this many pixels. */
export const MAX_CANVAS_PIXELS = 16_777_216;

/** Long side used for exports when "Original" is larger than the canvas limit allows. */
export function maxExportLongSide(width: number, height: number): number {
  const long = Math.max(width, height);
  const scale = Math.min(1, Math.sqrt(MAX_CANVAS_PIXELS / (width * height)));
  return Math.floor(long * scale);
}

/**
 * Working (editing) resolution. iPhone 12 has 4 GB RAM -> 2048 px;
 * larger phones (Pro Max / Plus, 6 GB) and desktops -> 2560 px.
 * Safari exposes no device model or memory, so the screen size is the heuristic.
 */
export function workingLongSide(): number {
  const coarse = matchMedia('(pointer: coarse)').matches;
  if (!coarse) return 2560;
  const longScreen = Math.max(screen.width, screen.height); // CSS px
  return longScreen >= 926 ? 2560 : 2048;
}

/** Scale (w, h) so the long side is at most `longSide`. Never upscales. */
export function fitLongSide(width: number, height: number, longSide: number): { width: number; height: number } {
  const scale = Math.min(1, longSide / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}
