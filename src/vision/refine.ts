// Mask refinement maths (pure, no DOM): runs in the refine worker and in Node tests.
// - Colour guided filter (He et al. 2010): coefficients a (3), b at analysis size;
//   the renderer evaluates alpha = a . I + b at any output size (fast guided filter).
// - Blur-Fusion foreground estimation (Forte & Pitie 2021): blurred F and B at analysis
//   size; the renderer evaluates F = Fb + alpha (I - alpha Fb - (1 - alpha) Bb).
// - Ownership: which detected person each pixel belongs to (smoothed pose masks).

/** Mean over a (2r+1)^2 box, clamped at the borders (divides by the pixels inside). */
export function boxMean(src: Float32Array, w: number, h: number, r: number, out: Float32Array, tmp: Float32Array): void {
  // Horizontal running sums into tmp: left border, interior (constant 1/(2r+1)), right border.
  const rx = Math.min(r, w - 1);
  const innerInv = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let x = 0; x <= rx; x++) sum += src[row + x];
    let x = 0;
    for (; x < w && (x - r < 0 || x + r + 1 >= w); x++) {
      if (x + r + 1 >= w) break;
      tmp[row + x] = sum / (x + r + 1);
      sum += src[row + x + r + 1];
    }
    for (; x + r + 1 < w; x++) {
      tmp[row + x] = sum * innerInv;
      sum += src[row + x + r + 1] - src[row + x - r];
    }
    for (; x < w; x++) {
      const x0 = Math.max(0, x - r);
      tmp[row + x] = sum / (w - x0);
      if (x - r >= 0) sum -= src[row + x - r];
    }
  }
  // Vertical running sums per column.
  const col = new Float64Array(w);
  const ry = Math.min(r, h - 1);
  for (let y = 0; y <= ry; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) col[x] += tmp[row + x];
  }
  for (let y = 0; y < h; y++) {
    const inv = 1 / (Math.min(y + r, h - 1) - Math.max(y - r, 0) + 1);
    const row = y * w;
    const add = y + r + 1 < h ? (y + r + 1) * w : -1;
    const sub = y - r >= 0 ? (y - r) * w : -1;
    if (add >= 0 && sub >= 0) {
      for (let x = 0; x < w; x++) {
        out[row + x] = col[x] * inv;
        col[x] += tmp[add + x] - tmp[sub + x];
      }
    } else {
      for (let x = 0; x < w; x++) out[row + x] = col[x] * inv;
      if (add >= 0) for (let x = 0; x < w; x++) col[x] += tmp[add + x];
      if (sub >= 0) for (let x = 0; x < w; x++) col[x] -= tmp[sub + x];
    }
  }
}

export interface Guide {
  w: number;
  h: number;
  /** Planar channels, 0..1. */
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
}

export function guideFromRgba(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number): Guide {
  const n = w * h;
  const r = new Float32Array(n);
  const g = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    r[i] = rgba[i * 4] / 255;
    g[i] = rgba[i * 4 + 1] / 255;
    b[i] = rgba[i * 4 + 2] / 255;
  }
  return { w, h, r, g, b };
}

/** Second moments of the guide, shared by every matte filtered with the same radius. */
export interface GuideStats {
  rad: number;
  mr: Float32Array;
  mg: Float32Array;
  mb: Float32Array;
  vrr: Float32Array;
  vrg: Float32Array;
  vrb: Float32Array;
  vgg: Float32Array;
  vgb: Float32Array;
  vbb: Float32Array;
}

export function guideStats(I: Guide, rad: number): GuideStats {
  const { w, h } = I;
  const n = w * h;
  const tmp = new Float32Array(n);
  const prod = new Float32Array(n);
  const mean = (a: Float32Array) => {
    const o = new Float32Array(n);
    boxMean(a, w, h, rad, o, tmp);
    return o;
  };
  const mr = mean(I.r);
  const mg = mean(I.g);
  const mb = mean(I.b);
  const cov = (a: Float32Array, b: Float32Array, ma: Float32Array, mb2: Float32Array) => {
    for (let i = 0; i < n; i++) prod[i] = a[i] * b[i];
    const o = mean(prod);
    for (let i = 0; i < n; i++) o[i] -= ma[i] * mb2[i];
    return o;
  };
  return {
    rad,
    mr,
    mg,
    mb,
    vrr: cov(I.r, I.r, mr, mr),
    vrg: cov(I.r, I.g, mr, mg),
    vrb: cov(I.r, I.b, mr, mb),
    vgg: cov(I.g, I.g, mg, mg),
    vgb: cov(I.g, I.b, mg, mb),
    vbb: cov(I.b, I.b, mb, mb),
  };
}

/**
 * Colour guided filter of p. Returns the averaged coefficients as interleaved
 * [ar, ag, ab, b] per pixel: q = a . I + b. |a| is limited so noise at higher
 * output resolutions is not amplified without bound.
 */
export function guidedCoefficients(I: Guide, S: GuideStats, p: Float32Array, eps: number, aMax = 8): Float32Array {
  const { w, h } = I;
  const n = w * h;
  const tmp = new Float32Array(n);
  const prod = new Float32Array(n);
  const mp = new Float32Array(n);
  boxMean(p, w, h, S.rad, mp, tmp);
  const cp = (c: Float32Array, mc: Float32Array) => {
    for (let i = 0; i < n; i++) prod[i] = c[i] * p[i];
    const o = new Float32Array(n);
    boxMean(prod, w, h, S.rad, o, tmp);
    for (let i = 0; i < n; i++) o[i] -= mc[i] * mp[i];
    return o;
  };
  const cr = cp(I.r, S.mr);
  const cg = cp(I.g, S.mg);
  const cb = cp(I.b, S.mb);
  const ar = cr; // reuse buffers for the results
  const ag = cg;
  const ab = cb;
  const bb = mp;
  for (let i = 0; i < n; i++) {
    // Solve (Sigma + eps I) a = cov(I, p) by cofactors (symmetric 3x3).
    const a11 = S.vrr[i] + eps;
    const a12 = S.vrg[i];
    const a13 = S.vrb[i];
    const a22 = S.vgg[i] + eps;
    const a23 = S.vgb[i];
    const a33 = S.vbb[i] + eps;
    const c11 = a22 * a33 - a23 * a23;
    const c12 = a13 * a23 - a12 * a33;
    const c13 = a12 * a23 - a13 * a22;
    const c22 = a11 * a33 - a13 * a13;
    const c23 = a13 * a12 - a11 * a23;
    const c33 = a11 * a22 - a12 * a12;
    const det = a11 * c11 + a12 * c12 + a13 * c13;
    const x = cr[i];
    const y = cg[i];
    const z = cb[i];
    let r0 = (c11 * x + c12 * y + c13 * z) / det;
    let g0 = (c12 * x + c22 * y + c23 * z) / det;
    let b0 = (c13 * x + c23 * y + c33 * z) / det;
    const m = Math.max(Math.abs(r0), Math.abs(g0), Math.abs(b0));
    if (m > aMax) {
      const k = aMax / m;
      r0 *= k;
      g0 *= k;
      b0 *= k;
    }
    ar[i] = r0;
    ag[i] = g0;
    ab[i] = b0;
    bb[i] = mp[i] - r0 * S.mr[i] - g0 * S.mg[i] - b0 * S.mb[i];
  }
  const out = new Float32Array(n * 4);
  const m = new Float32Array(n);
  const chans = [ar, ag, ab, bb];
  for (let c = 0; c < 4; c++) {
    boxMean(chans[c], w, h, S.rad, m, tmp);
    for (let i = 0; i < n; i++) out[i * 4 + c] = m[i];
  }
  return out;
}

/** alpha = clamp(a . I + b) at the guide's own size. */
export function evalAlpha(I: Guide, coef: Float32Array): Float32Array {
  const n = I.w * I.h;
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = coef[i * 4] * I.r[i] + coef[i * 4 + 1] * I.g[i] + coef[i * 4 + 2] * I.b[i] + coef[i * 4 + 3];
    a[i] = v < 0 ? 0 : v > 1 ? 1 : v;
  }
  return a;
}

/** Raw mask as coefficients (a = 0, b = p): the renderer shows the unrefined mask. */
export function rawCoefficients(p: Float32Array): Float32Array {
  const out = new Float32Array(p.length * 4);
  for (let i = 0; i < p.length; i++) out[i * 4 + 3] = p[i];
  return out;
}

export interface FgBg {
  /** Blurred foreground and background estimates, RGBA8 (alpha 255). */
  fg: Uint8Array;
  bg: Uint8Array;
}

/**
 * Blur-Fusion (two passes: large then small box). Returns the second pass's blurred
 * F and B; the final foreground is F = Fb + alpha (I - alpha Fb - (1 - alpha) Bb).
 */
export function blurFusion(I: Guide, alpha: Float32Array, r1: number, r2: number): FgBg {
  const { w, h } = I;
  const n = w * h;
  const buf = new Float32Array(n);
  const chanI = [I.r, I.g, I.b];

  // One Blur-Fusion step: blurred F (weighted by alpha) and B (weighted by 1 - alpha).
  // A wide step runs at 1/4 size (area down, box, bilinear up): same result for a wide blur.
  const pass = (F: Float32Array[], B: Float32Array[], rad: number) => {
    const f = rad >= 12 ? 4 : 1;
    const sw = Math.max(1, Math.round(w / f));
    const sh = Math.max(1, Math.round(h / f));
    const sr = Math.max(1, Math.round(rad / f));
    const sn = sw * sh;
    const stmp = new Float32Array(sn);
    const sout = new Float32Array(sn);
    const small = (a: Float32Array) => (f === 1 ? a : downsample(a, w, h, sw, sh));
    const sa = small(alpha);
    const sba = new Float32Array(sn);
    boxMean(sa, sw, sh, sr, sba, stmp);
    const Fb: Float32Array[] = [];
    const Bb: Float32Array[] = [];
    for (let c = 0; c < 3; c++) {
      const Fc = F[c];
      const Bc = B[c];
      for (let i = 0; i < n; i++) buf[i] = Fc[i] * alpha[i];
      boxMean(small(buf), sw, sh, sr, sout, stmp);
      const fs = new Float32Array(sn);
      for (let i = 0; i < sn; i++) fs[i] = sout[i] / (sba[i] + 1e-5);
      for (let i = 0; i < n; i++) buf[i] = Bc[i] * (1 - alpha[i]);
      boxMean(small(buf), sw, sh, sr, sout, stmp);
      const bs = new Float32Array(sn);
      for (let i = 0; i < sn; i++) bs[i] = sout[i] / (1 - sba[i] + 1e-5);
      Fb.push(f === 1 ? fs : upsample(fs, sw, sh, w, h));
      Bb.push(f === 1 ? bs : upsample(bs, sw, sh, w, h));
    }
    return { Fb, Bb };
  };
  const compose = (Fb: Float32Array[], Bb: Float32Array[]) =>
    Fb.map((f, c) => {
      const o = new Float32Array(n);
      const Ic = chanI[c];
      const b = Bb[c];
      for (let i = 0; i < n; i++) {
        const a = alpha[i];
        const v = f[i] + a * (Ic[i] - a * f[i] - (1 - a) * b[i]);
        o[i] = v < 0 ? 0 : v > 1 ? 1 : v;
      }
      return o;
    });

  const p1 = pass(chanI, chanI, r1);
  const F1 = compose(p1.Fb, p1.Bb);
  const p2 = pass(F1, p1.Bb, r2);
  return { fg: packRgb8(p2.Fb, n), bg: packRgb8(p2.Bb, n) };
}

/** Final foreground colour at the guide's size (tests and debug). */
export function foreground(I: Guide, alpha: Float32Array, fb: FgBg): Float32Array[] {
  const n = I.w * I.h;
  const chanI = [I.r, I.g, I.b];
  return [0, 1, 2].map((c) => {
    const o = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = alpha[i];
      const f = fb.fg[i * 4 + c] / 255;
      const b = fb.bg[i * 4 + c] / 255;
      o[i] = Math.min(1, Math.max(0, f + a * (chanI[c][i] - a * f - (1 - a) * b)));
    }
    return o;
  });
}

function packRgb8(ch: Float32Array[], n: number): Uint8Array {
  const o = new Uint8Array(n * 4);
  for (let c = 0; c < 3; c++) {
    const a = ch[c];
    for (let i = 0, j = c; i < n; i++, j += 4) {
      const v = a[i];
      o[j] = v <= 0 ? 0 : v >= 1 ? 255 : (v * 255 + 0.5) | 0;
    }
  }
  for (let j = 3; j < n * 4; j += 4) o[j] = 255;
  return o;
}

// Pose bones used as ownership seeds (MediaPipe indices).
const BONES = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28],
];

/** What the ownership step knows about one person (coordinates 0..1 of the image). */
export interface PersonSeed {
  /** 33 pose landmarks x, y, visibility, or null (face only). */
  pose: Float32Array | null;
  /** Face oval (36 x [x, y]) from the Face Landmarker, or null (pose only). */
  oval: Float32Array | null;
  /** Head width as a fraction of the image's long side. */
  head: number;
}

/**
 * Per-person ownership by geodesic distance (multi-source Dijkstra on an 8-connected
 * grid). Seeds: each person's face oval (shrunk); pose bones only for people without a
 * face (in tight groups a pose's shoulders and arms land on the neighbours). A step costs
 * its length x (1 + beta x colour change) x (1 + gamma x (1 - alpha)) and pixels with
 * no person mask cannot be crossed, so a region belongs to the person it is connected
 * to with the fewest colour edges in between: a strand of hair to the head it grows
 * from, not to the nearest face. Face-skin patches that belong to no detected person
 * (e.g. a half face at the photo's edge) seed an "other" label that competes too, so
 * an undetected person touching a detected one is not claimed.
 * Output: rgba8, channel k = share of person k (2 px soft seams), 0 for regions no
 * detected person wins.
 */
export function ownershipGeodesic(I: Guide, alpha: Float32Array, faceSkin: Float32Array, persons: PersonSeed[], ow: number, oh: number): Uint8Array {
  const n = ow * oh;
  const out = new Uint8Array(n * 4);
  if (!persons.length) {
    // No person found: treat the whole photo as one person (channel 0).
    for (let i = 0; i < n; i++) out[i * 4] = 255;
    return out;
  }
  // Colour change is measured on a lightly smoothed image: strand texture is not an edge.
  const smooth = (c: Float32Array) => {
    const d = downsample(c, I.w, I.h, ow, oh);
    const o = new Float32Array(n);
    const t = new Float32Array(n);
    boxMean(d, ow, oh, 1, o, t);
    boxMean(o, ow, oh, 1, d, t);
    return d;
  };
  const r = smooth(I.r);
  const g = smooth(I.g);
  const b = smooth(I.b);
  const a = downsample(alpha, I.w, I.h, ow, oh);
  const L = Math.max(ow, oh);

  // Seeds.
  const label = new Int8Array(n).fill(-1);
  const dist = new Float64Array(n).fill(Infinity); // same precision as the heap keys (stale-entry check)
  const w = I.w;
  const h = I.h;
  const heap = new Heap(n);
  const seed = (i: number, k: number) => {
    if (label[i] !== -1 || a[i] < 0.3) return;
    label[i] = k;
    dist[i] = 0;
    heap.push(0, i);
  };
  persons.slice(0, 4).forEach((p, k) => {
    const headPx = p.head * L;
    if (p.oval) {
      const pts: [number, number][] = [];
      let cx = 0;
      let cy = 0;
      for (let j = 0; j < p.oval.length; j += 2) {
        cx += p.oval[j] * ow;
        cy += p.oval[j + 1] * oh;
      }
      cx /= p.oval.length / 2;
      cy /= p.oval.length / 2;
      for (let j = 0; j < p.oval.length; j += 2) pts.push([cx + (p.oval[j] * ow - cx) * 0.6, cy + (p.oval[j + 1] * oh - cy) * 0.6]);
      fillPolygon(pts, ow, oh, (i) => seed(i, k));
    }
    const lm = p.oval ? null : p.pose;
    if (lm) {
      const P = (j: number) => [lm[j * 3] * ow, lm[j * 3 + 1] * oh] as const;
      const vis = (j: number) => lm[j * 3 + 2] > 0.5;
      const rad = Math.max(1, 0.06 * headPx);
      for (const [i0, i1] of BONES) if (vis(i0) && vis(i1)) thickLine(P(i0), P(i1), rad, ow, oh, (i) => seed(i, k));
      if (vis(0)) thickLine(P(0), P(0), Math.max(1, 0.3 * headPx), ow, oh, (i) => seed(i, k));
    }
  });

  // Undetected people: face-skin components without any seed.
  const OTHER = 4;
  const fs = downsample(faceSkin, w, h, ow, oh);
  const comp = new Int32Array(n).fill(-1);
  const queue = new Int32Array(n);
  const minSize = (0.015 * L) ** 2;
  for (let s0 = 0; s0 < n; s0++) {
    if (fs[s0] < 0.5 || comp[s0] !== -1) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = s0;
    comp[s0] = s0;
    let seeded = false;
    while (head < tail) {
      const i = queue[head++];
      if (label[i] !== -1) seeded = true;
      const x = i % ow;
      const y = (i - x) / ow;
      for (const j of [x > 0 ? i - 1 : -1, x < ow - 1 ? i + 1 : -1, y > 0 ? i - ow : -1, y < oh - 1 ? i + ow : -1]) {
        if (j < 0 || comp[j] !== -1 || fs[j] < 0.5) continue;
        comp[j] = s0;
        queue[tail++] = j;
      }
    }
    if (seeded || tail < minSize) continue;
    for (let q = 0; q < tail; q++) seed(queue[q], OTHER);
  }

  propagate(heap, dist, label, { r, g, b }, a, 0.02, 20, ow, oh);

  // One-hot shares, softened over ~2 px, limited to a generous geodesic reach.
  const reach = persons.slice(0, 4).map((p) => 60 * Math.max(4, p.head * L));
  const tmp = new Float32Array(n);
  const ch = new Float32Array(n);
  const tmp2 = new Float32Array(n);
  for (let k = 0; k < Math.min(4, persons.length); k++) {
    for (let i = 0; i < n; i++) {
      if (label[i] !== k) ch[i] = 0;
      else ch[i] = 1 - smoothstep(0.8 * reach[k], reach[k], dist[i]);
    }
    for (let pass = 0; pass < 2; pass++) {
      boxMean(ch, ow, oh, 1, tmp2, tmp);
      ch.set(tmp2);
    }
    for (let i = 0; i < n; i++) out[i * 4 + k] = (ch[i] * 255 + 0.5) | 0;
  }
  return out;
}

const STEPS = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
];

/**
 * Dijkstra from the seeds already in `heap`: a step costs its length x (1 + 30 x mean
 * colour change) x (1 + gamma x (1 - a)); pixels with a < minA cannot be entered.
 */
function propagate(heap: Heap, dist: Float64Array, label: Int8Array, c: { r: Float32Array; g: Float32Array; b: Float32Array }, a: Float32Array, minA: number, gamma: number, ow: number, oh: number): void {
  const { r, g, b } = c;
  while (heap.size) {
    const d0 = heap.topKey();
    const i = heap.pop();
    if (d0 > dist[i]) continue; // stale entry
    const x = i % ow;
    const y = (i - x) / ow;
    for (const [dx, dy, len] of STEPS) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= ow || ny >= oh) continue;
      const j = ny * ow + nx;
      if (a[j] < minA) continue;
      const cd = (Math.abs(r[i] - r[j]) + Math.abs(g[i] - g[j]) + Math.abs(b[i] - b[j])) / 3;
      const nd = d0 + len * (1 + 30 * cd) * (1 + gamma * (1 - a[j]));
      if (nd < dist[j]) {
        dist[j] = nd;
        label[j] = label[i];
        heap.push(nd, j);
      }
    }
  }
}

/**
 * Hair ownership: a second geodesic pass that may only travel through hair, seeded by
 * the hair around each face (oval enlarged 1.4x; a head disc for pose-only people).
 * Hair grows continuously from the head, so locks resting on a neighbour's clothes stay
 * with their owner. Hair of nobody in the person ownership (undetected people) seeds a
 * competing "other" label. Hair no path reaches keeps the person ownership `own`.
 */
export function hairOwnership(I: Guide, hairAlpha: Float32Array, persons: PersonSeed[], own: Uint8Array, ow: number, oh: number): Uint8Array {
  const n = ow * oh;
  if (!persons.length) return own.slice();
  const L = Math.max(ow, oh);
  const smooth = (ch: Float32Array) => {
    const d = downsample(ch, I.w, I.h, ow, oh);
    const o = new Float32Array(n);
    const t = new Float32Array(n);
    boxMean(d, ow, oh, 1, o, t);
    boxMean(o, ow, oh, 1, d, t);
    return d;
  };
  const c = { r: smooth(I.r), g: smooth(I.g), b: smooth(I.b) };
  const h = downsample(hairAlpha, I.w, I.h, ow, oh);
  const label = new Int8Array(n).fill(-1);
  const dist = new Float64Array(n).fill(Infinity);
  const heap = new Heap(n);
  // Seeds only where the person ownership agrees: in tight groups an enlarged face oval
  // also covers the neighbour's hair.
  const seed = (i: number, k: number) => {
    if (label[i] !== -1 || h[i] < 0.5) return;
    if (k < 4 && own[i * 4 + k] < 160) return;
    label[i] = k;
    dist[i] = 0;
    heap.push(0, i);
  };
  persons.slice(0, 4).forEach((p, k) => {
    if (p.oval) {
      let cx = 0;
      let cy = 0;
      const m = p.oval.length / 2;
      for (let j = 0; j < p.oval.length; j += 2) {
        cx += p.oval[j] * ow;
        cy += p.oval[j + 1] * oh;
      }
      cx /= m;
      cy /= m;
      const pts: [number, number][] = [];
      for (let j = 0; j < p.oval.length; j += 2) pts.push([cx + (p.oval[j] * ow - cx) * 1.4, cy + (p.oval[j + 1] * oh - cy) * 1.4]);
      fillPolygon(pts, ow, oh, (i) => seed(i, k));
    } else if (p.pose && p.pose[2] > 0.5) {
      const nose = [p.pose[0] * ow, p.pose[1] * oh] as const;
      thickLine(nose, nose, Math.max(1, 0.8 * p.head * L), ow, oh, (i) => seed(i, k));
    }
  });
  const OTHER = 4;
  for (let i = 0; i < n; i++) if (own[i * 4] + own[i * 4 + 1] + own[i * 4 + 2] + own[i * 4 + 3] < 8) seed(i, OTHER);
  propagate(heap, dist, label, c, h, 0.1, 4, ow, oh);

  // Reached hair: one-hot (soft seams); elsewhere the person ownership.
  const out = new Uint8Array(n * 4);
  const tmp = new Float32Array(n);
  const tmp2 = new Float32Array(n);
  const ch = new Float32Array(n);
  for (let k = 0; k < 4; k++) {
    for (let i = 0; i < n; i++) ch[i] = label[i] === -1 ? own[i * 4 + k] / 255 : label[i] === k ? 1 : 0;
    boxMean(ch, ow, oh, 1, tmp2, tmp);
    for (let i = 0; i < n; i++) out[i * 4 + k] = (tmp2[i] * 255 + 0.5) | 0;
  }
  return out;
}

/** Binary min-heap of (key, index) pairs; grows as needed. */
class Heap {
  private keys: Float64Array;
  private vals: Int32Array;
  size = 0;
  constructor(cap: number) {
    this.keys = new Float64Array(Math.max(16, cap));
    this.vals = new Int32Array(Math.max(16, cap));
  }
  topKey(): number {
    return this.keys[0];
  }
  push(k: number, v: number): void {
    if (this.size === this.keys.length) {
      const nk = new Float64Array(this.size * 2);
      nk.set(this.keys);
      const nv = new Int32Array(this.size * 2);
      nv.set(this.vals);
      this.keys = nk;
      this.vals = nv;
    }
    let i = this.size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p] <= k) break;
      this.keys[i] = this.keys[p];
      this.vals[i] = this.vals[p];
      i = p;
    }
    this.keys[i] = k;
    this.vals[i] = v;
  }
  pop(): number {
    const top = this.vals[0];
    const k = this.keys[--this.size];
    const v = this.vals[this.size];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= this.size) break;
      if (c + 1 < this.size && this.keys[c + 1] < this.keys[c]) c++;
      if (this.keys[c] >= k) break;
      this.keys[i] = this.keys[c];
      this.vals[i] = this.vals[c];
      i = c;
    }
    this.keys[i] = k;
    this.vals[i] = v;
    return top;
  }
}

function fillPolygon(pts: [number, number][], w: number, h: number, fn: (i: number) => void): void {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x0 = Math.max(0, Math.floor(Math.min(...xs)));
  const x1 = Math.min(w - 1, Math.ceil(Math.max(...xs)));
  const y0 = Math.max(0, Math.floor(Math.min(...ys)));
  const y1 = Math.min(h - 1, Math.ceil(Math.max(...ys)));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (inPolygon(x + 0.5, y + 0.5, pts)) fn(y * w + x);
}

function thickLine(a: readonly number[], b: readonly number[], rad: number, w: number, h: number, fn: (i: number) => void): void {
  const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0]) - rad));
  const x1 = Math.min(w - 1, Math.ceil(Math.max(a[0], b[0]) + rad));
  const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1]) - rad));
  const y1 = Math.min(h - 1, Math.ceil(Math.max(a[1], b[1]) + rad));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (segDist(x + 0.5, y + 0.5, a[0], a[1], b[0], b[1]) <= rad) fn(y * w + x);
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

function inPolygon(x: number, y: number, pts: (readonly number[])[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Area-average downsample (any ratio). */
export function downsample(src: Float32Array, w: number, h: number, ow: number, oh: number): Float32Array {
  const out = new Float32Array(ow * oh);
  const sx = w / ow;
  const sy = h / oh;
  for (let y = 0; y < oh; y++) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
    for (let x = 0; x < ow; x++) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      let s = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) s += src[yy * w + xx];
      out[y * ow + x] = s / ((y1 - y0) * (x1 - x0));
    }
  }
  return out;
}

/** Bilinear upsample (pixel centres aligned). */
export function upsample(src: Float32Array, sw: number, sh: number, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  const xi0 = new Int32Array(w);
  const xi1 = new Int32Array(w);
  const xt = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const fx = Math.min(sw - 1, Math.max(0, ((x + 0.5) * sw) / w - 0.5));
    xi0[x] = Math.floor(fx);
    xi1[x] = Math.min(sw - 1, xi0[x] + 1);
    xt[x] = fx - xi0[x];
  }
  const r0 = new Float32Array(w);
  const r1 = new Float32Array(w);
  let c0 = -1;
  let c1 = -1;
  const row = (y: number, dst: Float32Array) => {
    const o = y * sw;
    for (let x = 0; x < w; x++) {
      const a = src[o + xi0[x]];
      dst[x] = a + (src[o + xi1[x]] - a) * xt[x];
    }
  };
  for (let y = 0; y < h; y++) {
    const fy = Math.min(sh - 1, Math.max(0, ((y + 0.5) * sh) / h - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(sh - 1, y0 + 1);
    const ty = fy - y0;
    if (c0 !== y0) {
      if (c1 === y0) r0.set(r1);
      else row(y0, r0);
      c0 = y0;
    }
    if (c1 !== y1) {
      row(y1, r1);
      c1 = y1;
    }
    const o = y * w;
    for (let x = 0; x < w; x++) out[o + x] = r0[x] + (r1[x] - r0[x]) * ty;
  }
  return out;
}

/** Model confidence -> mask: the segmenter never goes below ~0.08 on background. */
export function confidenceToMask(p: Float32Array, lo = 0.15, hi = 0.85): Float32Array {
  const k = 1 / (hi - lo);
  for (let i = 0; i < p.length; i++) {
    const v = (p[i] - lo) * k;
    p[i] = v < 0 ? 0 : v > 1 ? 1 : v;
  }
  return p;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** float32 -> IEEE half (round half up), for rgba16float uploads. */
export function toHalf(src: Float32Array): Uint16Array {
  const out = new Uint16Array(src.length);
  const u = new Uint32Array(src.buffer, src.byteOffset, src.length);
  for (let i = 0; i < src.length; i++) {
    const x = u[i];
    const sign = (x >>> 16) & 0x8000;
    const e = ((x >>> 23) & 0xff) - 112; // rebias 127 -> 15
    const m = x & 0x7fffff;
    if (e <= 0) {
      // Subnormal halves (|v| < 6.1e-5) or zero.
      out[i] = e < -10 ? sign : sign | ((((m | 0x800000) >> (1 - e)) + 0x1000) >> 13);
    } else if (e >= 31) {
      out[i] = sign | 0x7bff; // clamp to the largest finite half
    } else {
      out[i] = (sign | (e << 10) | (m >> 13)) + ((m >> 12) & 1); // a carry rolls into the exponent
    }
  }
  return out;
}

export interface RefineInput {
  w: number;
  h: number;
  /** Analysis image, raw working-space RGBA. */
  rgba: Uint8ClampedArray;
  person: Float32Array;
  hair: Float32Array;
  /** Face-skin confidence (Selfie Multiclass), for people no detector found. */
  faceSkin: Float32Array;
  persons: PersonSeed[];
  keepRaw: boolean;
}

export interface RefineOutput {
  coefPerson: Uint16Array;
  coefHair: Uint16Array;
  rawPerson: Uint16Array | null;
  rawHair: Uint16Array | null;
  fgPerson: Uint8Array;
  bgPerson: Uint8Array;
  fgHair: Uint8Array;
  bgHair: Uint8Array;
  own: Uint8Array;
  /** Ownership used for hair (hair-only geodesic pass), same size as `own`. */
  ownHair: Uint8Array;
  ow: number;
  oh: number;
  ms: Record<string, number>;
}

/** Radii and eps tuned at a 1024 px analysis long side; scaled with the size. */
export function refine(inp: RefineInput): RefineOutput {
  const { w, h } = inp;
  const L = Math.max(w, h);
  const k = L / 1024;
  const now = () => performance.now();
  const ms: Record<string, number> = {};
  let t = now();
  const I = guideFromRgba(inp.rgba, w, h);
  const S = guideStats(I, Math.max(2, Math.round(6 * k)));
  ms.stats = now() - t;
  t = now();
  const cP = guidedCoefficients(I, S, inp.person, 2e-3);
  const cH = guidedCoefficients(I, S, inp.hair, 1e-3);
  ms.guided = now() - t;
  t = now();
  const aP = evalAlpha(I, cP);
  const aH = evalAlpha(I, cH);
  const r1 = Math.max(4, Math.round(30 * k));
  const r2 = Math.max(1, Math.round(2 * k));
  const fbP = blurFusion(I, aP, r1, r2);
  const fbH = blurFusion(I, aH, r1, r2);
  ms.fusion = now() - t;
  t = now();
  const os = Math.min(1, 512 / L);
  const ow = Math.max(1, Math.round(w * os));
  const oh = Math.max(1, Math.round(h * os));
  const own = ownershipGeodesic(I, aP, inp.faceSkin, inp.persons, ow, oh);
  const ownHair = hairOwnership(I, aH, inp.persons, own, ow, oh);
  ms.own = now() - t;
  return {
    coefPerson: toHalf(cP),
    coefHair: toHalf(cH),
    rawPerson: inp.keepRaw ? toHalf(rawCoefficients(inp.person)) : null,
    rawHair: inp.keepRaw ? toHalf(rawCoefficients(inp.hair)) : null,
    fgPerson: fbP.fg,
    bgPerson: fbP.bg,
    fgHair: fbH.fg,
    bgHair: fbH.bg,
    own,
    ownHair,
    ow,
    oh,
    ms,
  };
}
