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

// Pose bones (MediaPipe indices): neck is added from the head centre.
const BONES = [
  [11, 12], [11, 13], [13, 15], [15, 19], [12, 14], [14, 16], [16, 20],
  [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [27, 31], [24, 26], [26, 28], [28, 32],
];

/**
 * 1 near the person's skeleton (head disc, neck, limbs, torso), fading to 0 further
 * out; sizes follow the head width. Keeps a pose mask from claiming a neighbour's
 * hand or phone (the pose model's own mask often does).
 */
export function skeletonGate(lm: Float32Array, ow: number, oh: number): Float32Array {
  const P = (k: number) => [lm[k * 3] * ow, lm[k * 3 + 1] * oh] as const;
  const dist = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]); // ow/oh keep the aspect
  const headW = Math.max(dist(P(7), P(8)), 2.2 * dist(P(2), P(5)), 2);
  const nose = P(0);
  const head = [nose[0], nose[1] - 0.25 * headW] as const;
  const neck = [(P(11)[0] + P(12)[0]) / 2, (P(11)[1] + P(12)[1]) / 2] as const;
  const segs: [readonly number[], readonly number[], number][] = [[head, head, 0.9 * headW], [head, neck, 0.6 * headW]];
  for (const [a, b] of BONES) segs.push([P(a), P(b), 0.5 * headW]);
  const torso = [P(11), P(12), P(24), P(23)];
  const fade = 0.5 * headW;
  const out = new Float32Array(ow * oh);
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      let best = inPolygon(px, py, torso) ? 0 : Infinity;
      for (const [a, b, r] of segs) {
        const d = segDist(px, py, a[0], a[1], b[0], b[1]) - r;
        if (d < best) best = d;
      }
      out[y * ow + x] = best <= 0 ? 1 : best >= fade ? 0 : 1 - smoothstep(0, fade, best);
    }
  }
  return out;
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

/**
 * Per-person ownership at a reduced size: pose masks averaged down, blurred
 * (3 box passes ~ Gaussian), limited to the person's skeleton surroundings and
 * normalised. Channel k = share of person k; pixels far from every detected person
 * get 0 (other people and background stay untouched).
 */
export function ownership(masks: Float32Array[], landmarks: Float32Array[], w: number, h: number, ow: number, oh: number, blurRad: number): Uint8Array {
  const n = ow * oh;
  const tmp = new Float32Array(n);
  const tmp2 = new Float32Array(n);
  const blurred = masks.slice(0, 4).map((m, k) => {
    const d = downsample(m, w, h, ow, oh);
    for (let i = 0; i < 3; i++) {
      boxMean(d, ow, oh, blurRad, tmp2, tmp);
      d.set(tmp2);
    }
    const gate = skeletonGate(landmarks[k], ow, oh);
    for (let i = 0; i < n; i++) d[i] *= gate[i];
    return d;
  });
  const out = new Uint8Array(n * 4);
  if (!blurred.length) {
    // No pose found: treat the whole photo as one person (channel 0).
    for (let i = 0; i < n; i++) out[i * 4] = 255;
    return out;
  }
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (const b of blurred) sum += b[i];
    // Full share near a person, fading out over the blur reach.
    const gate = smoothstep(0.02, 0.12, sum);
    for (let k = 0; k < blurred.length; k++) out[i * 4 + k] = Math.round((255 * gate * blurred[k][i]) / (sum + 1e-6));
  }
  return out;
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
  poseMasks: Float32Array[];
  /** Pose landmarks per person (33 x [x, y, visibility], 0..1 of the image). */
  landmarks: Float32Array[];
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
  const os = Math.min(1, 256 / L);
  const ow = Math.max(1, Math.round(w * os));
  const oh = Math.max(1, Math.round(h * os));
  const own = ownership(inp.poseMasks, inp.landmarks, w, h, ow, oh, Math.max(2, Math.round(ow > oh ? ow * 0.02 : oh * 0.02)));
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
    ow,
    oh,
    ms,
  };
}
