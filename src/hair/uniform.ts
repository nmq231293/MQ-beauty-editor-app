// Hair looks + colour model -> the shader's hair uniforms (see gpu/core.ts).
import { lookActive, type HairState } from '../editor/editState';

/** 32 vec4: looks (4 per person), then the colour model (4 per person). Null when no look is active. */
export function hairUniform(h: HairState, model: Float32Array | null): Float32Array | null {
  if (!model) return null;
  let any = false;
  const u = new Float32Array(128);
  for (let k = 0; k < 4; k++) {
    const l = h.looks[k];
    if (!lookActive(l)) continue;
    any = true;
    const o = k * 16;
    if (l.color) u.set([l.color.L, l.color.a, l.color.b, 1], o);
    if (l.tips) u.set([l.tips.L, l.tips.a, l.tips.b, 1], o + 4);
    u.set([l.length / 100, l.shine / 100, l.amount / 100, 1], o + 8);
  }
  if (!any) return null;
  u.set(model.subarray(0, 64), 64);
  return u;
}
