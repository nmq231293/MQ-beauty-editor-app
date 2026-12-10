// Hair volume (Phase 5): per-person base displacement fields, built once per photo in
// the refine worker. The renderer scales them by the Volume slider.
//
// Model: backward field D = c * grad(G_sigma * A) * W, A = mask of all people (matte
// pushed to 0/1). The blurred mask's gradient points into the people and peaks at their
// outline, so output pixels just outside the hair sample hair (the outline grows) while
// the inside fades to no motion within ~2 sigma. A is the union of everyone, so the
// field is ~0 where people touch. W keeps it to this person's solid hair (not short
// stubble at the temples), away from face skin (the hairline must not move: the
// composite keeps hair coverage there but would paint it with blurred hair colour),
// above the shoulders and away from the frame edge. The shader composites only moved hair over the unwarped picture,
// so skin, clothes and background never bend.
import { boxMean, distanceTo, downsample, type PersonSeed } from './refine';

/** Outline growth at Volume 100 and blur scale, as fractions of the head width. */
export const VOLUME_GROW = 0.08;
export const VOLUME_SIGMA = 0.13;
/** Largest allowed spectral norm of the field's Jacobian (fold-free with margin). */
const MAX_JACOBIAN = 0.5;

export interface VolumeInfo {
  /** Largest displacement at Volume 100 (L units), after capping. */
  grow: number;
  /** Jacobian norm before damping, and the global scale applied at the end (1 = none). */
  jac: number;
  scale: number;
}

export interface HairVolumeBase {
  /** Grid of the fields (the ownership grid); pixel centres span the image. */
  ow: number;
  oh: number;
  /** Per person: (dx, dy) in L units at Volume 100, row-major; null = no hair outline. */
  fields: (Float32Array | null)[];
  info: VolumeInfo[];
}

/** Box radius whose triple pass approximates a Gaussian of `sigma` px (var = r (r + 1)). */
function boxRadius(sigma: number): number {
  return Math.max(1, Math.round(0.5 * (Math.sqrt(1 + 4 * sigma * sigma) - 1)));
}

function blur3(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const a = new Float32Array(w * h);
  const b = new Float32Array(w * h);
  const tmp = new Float32Array(w * h);
  boxMean(src, w, h, r, a, tmp);
  boxMean(a, w, h, r, b, tmp);
  boxMean(b, w, h, r, a, tmp);
  return a;
}

/** Centre value of three convolved boxes of radius r = peak slope of a blurred unit step (per px). */
function tripleBoxPeak(r: number): number {
  const W = 2 * r + 1;
  let k = new Float64Array([1]);
  for (let pass = 0; pass < 3; pass++) {
    const out = new Float64Array(k.length + W - 1);
    for (let i = 0; i < k.length; i++) for (let j = 0; j < W; j++) out[i + j] += k[i] / W;
    k = out;
  }
  return k[(k.length - 1) / 2];
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Head centre (own-grid px) as in refine.ts headCentres. */
function headCentre(p: PersonSeed, ow: number, oh: number, head: number): { x: number; y: number } {
  if (p.oval) {
    let x = 0;
    let y = 0;
    const m = p.oval.length / 2;
    for (let j = 0; j < p.oval.length; j += 2) {
      x += p.oval[j] * ow;
      y += p.oval[j + 1] * oh;
    }
    return { x: x / m, y: y / m };
  }
  return { x: p.pose ? p.pose[0] * ow : ow / 2, y: (p.pose ? p.pose[1] * oh : oh / 2) - 0.25 * head };
}

/** Shoulder line (own-grid px): visible pose shoulders, else one head below the head centre. */
function shoulderY(p: PersonSeed, oh: number, cy: number, head: number): number {
  const pose = p.pose;
  if (pose) {
    const ys: number[] = [];
    for (const i of [11, 12]) if (pose[i * 3 + 2] > 0.5) ys.push(pose[i * 3 + 1] * oh);
    if (ys.length) return Math.max(cy + 0.6 * head, ys.reduce((s, v) => s + v, 0) / ys.length);
  }
  return cy + 1.0 * head;
}

/**
 * Base fields for up to 4 people. `personAlpha` / `hairAlpha` at the analysis size (w x h),
 * `ownHair` = hair ownership (rgba8, ow x oh).
 */
export function hairVolumeBase(
  personAlpha: Float32Array,
  hairAlpha: Float32Array,
  faceSkin: Float32Array,
  w: number,
  h: number,
  ownHair: Uint8Array,
  persons: PersonSeed[],
  ow: number,
  oh: number,
): HairVolumeBase {
  const n = ow * oh;
  const Lo = Math.max(ow, oh);
  const aH = downsample(hairAlpha, w, h, ow, oh);
  // Hard-ish person mask: the field gain is large, so the matte's faint halo on the
  // background and small dips inside (glasses, shadows) must not leave any slope.
  const aP = downsample(personAlpha, w, h, ow, oh);
  for (let i = 0; i < n; i++) aP[i] = smoothstep(0.3, 0.7, Math.max(aP[i], aH[i]));
  const solid = new Float32Array(n);
  for (let i = 0; i < n; i++) solid[i] = smoothstep(0.6, 0.9, aH[i]);
  const skinDist = distanceTo(downsample(faceSkin, w, h, ow, oh), 0.5, ow, oh);
  const fields: (Float32Array | null)[] = [];
  const info: VolumeInfo[] = [];
  const people = persons.slice(0, 4);

  for (let k = 0; k < people.length; k++) {
    const p = people[k];
    const head = Math.max(4, p.head * Lo);
    const r = boxRadius(VOLUME_SIGMA * head);
    const phi = blur3(aP, ow, oh, r);

    const c = (VOLUME_GROW * head) / tripleBoxPeak(r);

    // W: share of the nearby hair that is this person's x solid hair nearby (half at a
    // solid edge) x away from face skin x above the shoulders, smoothed.
    const hk = new Float32Array(n);
    const sk = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const o = ownHair[i * 4 + k] / 255;
      hk[i] = aH[i] * o;
      sk[i] = solid[i] * o;
    }
    const r2 = boxRadius(0.15 * head);
    const bk = blur3(hk, ow, oh, r2);
    const ba = blur3(aH, ow, oh, r2);
    const bs = blur3(sk, ow, oh, r2);
    const { y: cy } = headCentre(p, ow, oh, head);
    const ys = shoulderY(p, oh, cy, head);
    const fadeLen = 1.2 * head;
    const wt = new Float32Array(n);
    for (let y = 0; y < oh; y++) {
      const v = 1 - smoothstep(ys, ys + fadeLen, y);
      if (v <= 0) continue;
      for (let x = 0; x < ow; x++) {
        const i = y * ow + x;
        if (ba[i] < 1e-3) continue;
        const share = bk[i] / ba[i];
        // Frame edge: hair cut off by the photo cannot grow past it; fade instead of a step.
        const edge = smoothstep(0.05 * head, 0.4 * head, Math.min(x, y, ow - 1 - x, oh - 1 - y));
        wt[i] = share * smoothstep(0.08, 0.35, bs[i]) * smoothstep(0.03 * head, 0.18 * head, skinDist[i]) * v * edge;
      }
    }
    const W = blur3(wt, ow, oh, boxRadius(0.04 * head));

    const d = new Float32Array(n * 2);
    let any = false;
    for (let y = 1; y < oh - 1; y++) {
      for (let x = 1; x < ow - 1; x++) {
        const i = y * ow + x;
        const wgt = W[i];
        if (wgt <= 1e-4) continue;
        const gx = 0.5 * (phi[i + 1] - phi[i - 1]);
        const gy = 0.5 * (phi[i + ow] - phi[i - ow]);
        d[i * 2] = c * gx * wgt;
        d[i * 2 + 1] = c * gy * wgt;
        any = true;
      }
    }
    if (!any) {
      fields.push(null);
      info.push({ grow: 0, jac: 0, scale: 1 });
      continue;
    }

    // Fold check: largest singular value of the Jacobian where this person's hair can be
    // seen after the move. Hotspots (tight corners, seams) are damped locally with a
    // smooth factor; a global scale is the last resort.
    const jac0 = jacobianMax(d, bk, ow, oh, null);
    const jmap = new Float32Array(n);
    const damp = new Float32Array(n);
    for (let it = 0; it < 4; it++) {
      if (jacobianMax(d, bk, ow, oh, jmap) <= MAX_JACOBIAN) break;
      for (let i = 0; i < n; i++) damp[i] = jmap[i] > 0.9 * MAX_JACOBIAN ? 1 - (0.9 * MAX_JACOBIAN) / jmap[i] : 0;
      const sm = blur3(damp, ow, oh, boxRadius(0.05 * head));
      for (let i = 0; i < n; i++) {
        const f = 1 - Math.min(0.95, 2 * sm[i]);
        d[i * 2] *= f;
        d[i * 2 + 1] *= f;
      }
    }
    const jac1 = jacobianMax(d, bk, ow, oh, null);
    const scale = jac1 > MAX_JACOBIAN ? MAX_JACOBIAN / jac1 : 1;
    let grow = 0;
    for (let i = 0; i < n; i++) {
      if (bk[i] < 0.01) continue;
      const m = Math.hypot(d[i * 2], d[i * 2 + 1]);
      if (m > grow) grow = m;
    }
    const toL = scale / Lo;
    for (let i = 0; i < n * 2; i++) d[i] *= toL;
    const jac = jac0;
    fields.push(d);
    info.push({ grow: grow * toL, jac, scale });
  }
  return { ow, oh, fields, info };
}

/** Largest singular value of the field's Jacobian where `vis` >= 0.01 (per-pixel map into `out`). */
function jacobianMax(d: Float32Array, vis: Float32Array, ow: number, oh: number, out: Float32Array | null): number {
  let jac = 0;
  out?.fill(0);
  for (let y = 1; y < oh - 1; y++)
    for (let x = 1; x < ow - 1; x++) {
      const i = y * ow + x;
      if (vis[i] < 0.01) continue;
      const a = 0.5 * (d[(i + 1) * 2] - d[(i - 1) * 2]);
      const b = 0.5 * (d[(i + ow) * 2] - d[(i - ow) * 2]);
      const e = 0.5 * (d[(i + 1) * 2 + 1] - d[(i - 1) * 2 + 1]);
      const f = 0.5 * (d[(i + ow) * 2 + 1] - d[(i - ow) * 2 + 1]);
      const t = a * a + b * b + e * e + f * f;
      const det = a * f - b * e;
      const sv = Math.sqrt(0.5 * (t + Math.sqrt(Math.max(0, t * t - 4 * det * det))));
      if (out) out[i] = sv;
      if (sv > jac) jac = sv;
    }
  return jac;
}

/** Bilinear sample of a base field at own-grid pixel coordinates (centres at +0.5). */
export function sampleBase(d: Float32Array, ow: number, oh: number, px: number, py: number, out: [number, number]): void {
  const gx = Math.min(ow - 1, Math.max(0, px));
  const gy = Math.min(oh - 1, Math.max(0, py));
  const x0 = gx | 0;
  const y0 = gy | 0;
  const x1 = Math.min(ow - 1, x0 + 1);
  const y1 = Math.min(oh - 1, y0 + 1);
  const fx = gx - x0;
  const fy = gy - y0;
  for (let c = 0; c < 2; c++) {
    const a = d[(y0 * ow + x0) * 2 + c];
    const b = d[(y0 * ow + x1) * 2 + c];
    const e = d[(y1 * ow + x0) * 2 + c];
    const f = d[(y1 * ow + x1) * 2 + c];
    const top = a + (b - a) * fx;
    out[c] = top + (e + (f - e) * fx - top) * fy;
  }
}
