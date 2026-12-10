// Hair looks + colour model -> the shader's hair uniforms (see gpu/core.ts).
import { lookActive, volumeOf, type HairState } from '../editor/editState';

export interface HairUniform {
  /** 32 vec4: looks (4 per person: colour, tips, params, volume), then the colour model (4 per person). */
  data: Float32Array;
  /** Some colour look is active (runs the recolour). */
  looks: boolean;
}

/** Null when no look and no volume is active. */
export function hairUniform(h: HairState, model: Float32Array | null): HairUniform | null {
  if (!model) return null;
  let looks = false;
  let volume = false;
  const u = new Float32Array(128);
  for (let k = 0; k < 4; k++) {
    const l = h.looks[k];
    const o = k * 16;
    if (volumeOf(l) > 0) {
      volume = true;
      u[o + 12] = 1;
    }
    if (!lookActive(l)) continue;
    looks = true;
    if (l.color) u.set([l.color.L, l.color.a, l.color.b, 1], o);
    if (l.tips) u.set([l.tips.L, l.tips.a, l.tips.b, 1], o + 4);
    u.set([l.length / 100, l.shine / 100, l.amount / 100, 1], o + 8);
  }
  if (!looks && !volume) return null;
  u.set(model.subarray(0, 64), 64);
  return { data: u, looks };
}
