// Debug-only parametric warps that stand in for the face and body tools until
// Phases 3-4, to test stacking order (face -> body -> liquify) and the gain-map warp.
import { WarpField } from './field';

const GRID = 256;

function falloff(r2: number): number {
  const t = 1 - r2;
  return r2 < 1 ? t * t : 0;
}

/** "Face" slot: radial bulge (+) or pinch (-) around a point 40% down the image centre line. */
export function bulgeField(wl: number, hl: number, amount: number): WarpField {
  const f = new WarpField(wl, hl, GRID);
  const cx = wl / 2;
  const cy = hl * 0.4;
  const R = 0.18;
  const k = amount * 0.45;
  for (let j = 0; j < f.fh; j++) {
    for (let i = 0; i < f.fw; i++) {
      const dx = i / GRID - cx;
      const dy = j / GRID - cy;
      const w = falloff((dx * dx + dy * dy) / (R * R));
      const o = (j * f.fw + i) * 2;
      f.data[o] = -dx * k * w;
      f.data[o + 1] = -dy * k * w;
    }
  }
  return f;
}

/** "Body" slot: horizontal squeeze (+) or widen (-) in a tall ellipse around the centre. */
export function squeezeField(wl: number, hl: number, amount: number): WarpField {
  const f = new WarpField(wl, hl, GRID);
  const cx = wl / 2;
  const cy = hl / 2;
  const rx = 0.3;
  const ry = 0.45;
  const k = amount * 0.3;
  for (let j = 0; j < f.fh; j++) {
    for (let i = 0; i < f.fw; i++) {
      const dx = i / GRID - cx;
      const dy = j / GRID - cy;
      const w = falloff((dx * dx) / (rx * rx) + (dy * dy) / (ry * ry));
      f.data[(j * f.fw + i) * 2] = dx * k * w;
    }
  }
  return f;
}
