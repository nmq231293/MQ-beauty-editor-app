// Runs the models on one photo and merges their outputs into raw masks at the
// analysis size (long side 1024):
//   person = 1 - background (Selfie Multiclass), hair = hair class,
//   one pose mask per detected person (used only to tell people apart).
// The segmenter sees 256x256, so after the full-image pass each person is segmented
// again on crops of the working image (body, then head and shoulders for hair detail),
// merged with feathered borders.
import type { MPMask } from '@mediapipe/tasks-vision';
import { createCanvas, freeCanvas, get2d, workingColorSpace } from '../editor/canvas';
import { confidenceToMask } from './refine';
import type { VisionModels } from './models';

export const ANALYSIS_LONG_SIDE = 1024;
const MAX_PEOPLE = 4;
const MAX_CROPS = 6;
const CROP_SIZE = 512;

export interface PersonInfo {
  /** 33 pose landmarks: x, y (0..1 of the image), visibility. */
  landmarks: Float32Array;
  /** Bounding box of the pose mask, 0..1 of the image: x0, y0, x1, y1. */
  box: [number, number, number, number];
  /** Share of the image covered by the pose mask. */
  area: number;
}

export interface RawMasks {
  w: number;
  h: number;
  /** Analysis image, raw working-space RGBA (the guide for edge refinement). */
  rgba: Uint8ClampedArray;
  person: Float32Array;
  hair: Float32Array;
  poseMasks: Float32Array[];
  persons: PersonInfo[];
  crops: number;
  ms: Record<string, number>;
}

type Step = 'pose' | 'segment' | 'crops';

export async function detect(models: VisionModels, working: HTMLCanvasElement, onStep: (s: Step, fraction: number) => void): Promise<RawMasks> {
  const ms: Record<string, number> = {};
  const WL = Math.max(working.width, working.height);
  const s = Math.min(1, ANALYSIS_LONG_SIDE / WL);
  const w = Math.max(1, Math.round(working.width * s));
  const h = Math.max(1, Math.round(working.height * s));
  const cs = workingColorSpace();
  const A = createCanvas(w, h);
  const actx = get2d(A, cs);
  actx.imageSmoothingQuality = 'high';
  actx.drawImage(working, 0, 0, w, h);
  const rgba = actx.getImageData(0, 0, w, h, { colorSpace: cs }).data;

  try {
    // 1. People and their coarse masks.
    onStep('pose', 0);
    await frame();
    let t = performance.now();
    const pr = models.pose.detect(A);
    let people: { lm: Float32Array; mask: Float32Array }[] = [];
    pr.landmarks.forEach((lms, i) => {
      const m = pr.segmentationMasks?.[i];
      if (!m) return;
      const lm = new Float32Array(33 * 3);
      lms.forEach((p, k) => lm.set([p.x, p.y, p.visibility ?? 0], k * 3));
      people.push({ lm, mask: readMask(m, w, h) });
    });
    pr.close();
    people = dedupe(people, w, h);
    ms.pose = performance.now() - t;

    // 2. Classes on the whole image.
    onStep('segment', 0);
    await frame();
    t = performance.now();
    const full = segment(models, A, w, h);
    const person = full.person;
    const hair = full.hair;
    for (let i = 0; i < person.length; i += 97) if (!Number.isFinite(person[i]) || !Number.isFinite(hair[i])) throw new Error('segmenter returned invalid values');
    ms.segment = performance.now() - t;

    // 3. Finer passes on crops (body for small people, head and shoulders for hair).
    t = performance.now();
    const crops: Rect[] = [];
    for (const p of people) {
      const b = maskBox(p.mask, w, h);
      if (!b) continue;
      const body = expand(b, 0.12, w, h);
      if (Math.max(body.x1 - body.x0, body.y1 - body.y0) < 0.6 * Math.max(w, h)) crops.push(body);
      const head = headRect(p.lm, w, h);
      if (head && Math.max(head.x1 - head.x0, head.y1 - head.y0) < 0.8 * Math.max(w, h)) crops.push(head);
    }
    const used = crops.slice(0, MAX_CROPS);
    for (let i = 0; i < used.length; i++) {
      onStep('crops', i / used.length);
      await frame();
      mergeCrop(models, working, s, used[i], person, hair, w, h);
    }
    ms.crops = performance.now() - t;

    confidenceToMask(person);
    confidenceToMask(hair);
    const persons: PersonInfo[] = people.map((p) => {
      const b = maskBox(p.mask, w, h) ?? { x0: 0, y0: 0, x1: w, y1: h };
      let area = 0;
      for (const v of p.mask) area += v;
      return { landmarks: p.lm, box: [b.x0 / w, b.y0 / h, b.x1 / w, b.y1 / h], area: area / (w * h) };
    });
    return { w, h, rgba, person, hair, poseMasks: people.map((p) => p.mask), persons, crops: used.length, ms };
  } finally {
    freeCanvas(A);
  }
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Copy a mask at the analysis size (masks come back at the input size). */
function readMask(m: MPMask, w: number, h: number): Float32Array {
  const f = m.getAsFloat32Array();
  if (m.width === w && m.height === h) return f.slice();
  return resample(f, m.width, m.height, w, h);
}

function resample(src: Float32Array, sw: number, sh: number, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(sh - 1, Math.floor(((y + 0.5) * sh) / h));
    for (let x = 0; x < w; x++) out[y * w + x] = src[sy * sw + Math.min(sw - 1, Math.floor(((x + 0.5) * sw) / w))];
  }
  return out;
}

/** The pose model sometimes reports one person twice: drop masks overlapping a bigger one. */
function dedupe<T extends { mask: Float32Array }>(people: T[], w: number, h: number): T[] {
  const n = w * h;
  const area = (m: Float32Array) => {
    let a = 0;
    for (let i = 0; i < n; i++) if (m[i] > 0.5) a++;
    return a;
  };
  const sorted = people.map((p) => ({ p, a: area(p.mask) })).filter((x) => x.a > n * 0.002).sort((x, y) => y.a - x.a);
  const kept: { p: T; a: number }[] = [];
  for (const c of sorted) {
    const dup = kept.some((k) => {
      let inter = 0;
      for (let i = 0; i < n; i++) if (c.p.mask[i] > 0.5 && k.p.mask[i] > 0.5) inter++;
      return inter / (c.a + k.a - inter) > 0.5;
    });
    if (!dup) kept.push(c);
    if (kept.length === MAX_PEOPLE) break;
  }
  return kept.map((k) => k.p);
}

function segment(models: VisionModels, src: HTMLCanvasElement, w: number, h: number): { person: Float32Array; hair: Float32Array } {
  const r = models.seg.segment(src);
  try {
    const m = r.confidenceMasks;
    if (!m || m.length < 2) throw new Error('segmenter returned no masks');
    const person = readMask(m[0], w, h);
    for (let i = 0; i < person.length; i++) person[i] = 1 - person[i];
    return { person, hair: readMask(m[1], w, h) };
  } finally {
    r.close();
  }
}

function maskBox(m: Float32Array, w: number, h: number): Rect | null {
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (m[y * w + x] > 0.5) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}

function expand(r: Rect, f: number, w: number, h: number): Rect {
  const dx = (r.x1 - r.x0) * f;
  const dy = (r.y1 - r.y0) * f;
  return clip({ x0: r.x0 - dx, y0: r.y0 - dy, x1: r.x1 + dx, y1: r.y1 + dy }, w, h);
}

function clip(r: Rect, w: number, h: number): Rect {
  return { x0: Math.max(0, r.x0), y0: Math.max(0, r.y0), x1: Math.min(w, r.x1), y1: Math.min(h, r.y1) };
}

/** Head and shoulders, roomy enough for hair down to the shoulders (analysis px). */
function headRect(lm: Float32Array, w: number, h: number): Rect | null {
  const P = (k: number) => ({ x: lm[k * 3] * w, y: lm[k * 3 + 1] * h, v: lm[k * 3 + 2] });
  const d = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
  const nose = P(0);
  if (nose.v < 0.3) return null;
  const headW = Math.max(d(P(7), P(8)), 2.2 * d(P(2), P(5)));
  const shoulders = P(11).v > 0.3 && P(12).v > 0.3 ? d(P(11), P(12)) : 0;
  const side = Math.max(3.2 * headW, 1.6 * shoulders);
  if (side < 8) return null;
  const top = nose.y - 0.42 * side;
  return clip({ x0: nose.x - side / 2, y0: top, x1: nose.x + side / 2, y1: top + side }, w, h);
}

/** Segment a crop of the working image and blend it into the analysis-size masks. */
function mergeCrop(models: VisionModels, working: HTMLCanvasElement, s: number, r: Rect, person: Float32Array, hair: Float32Array, w: number, h: number): void {
  const rw = r.x1 - r.x0;
  const rh = r.y1 - r.y0;
  const k = CROP_SIZE / Math.max(rw, rh);
  const cw = Math.max(16, Math.round(rw * k));
  const ch = Math.max(16, Math.round(rh * k));
  const c = createCanvas(cw, ch);
  try {
    const ctx = get2d(c, workingColorSpace());
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(working, r.x0 / s, r.y0 / s, rw / s, rh / s, 0, 0, cw, ch);
    const m = segment(models, c, cw, ch);
    // Feather only the sides that lie inside the image (no data beyond the border).
    const fw = 0.08 * Math.max(rw, rh);
    const x0 = Math.floor(r.x0);
    const y0 = Math.floor(r.y0);
    const x1 = Math.ceil(r.x1);
    const y1 = Math.ceil(r.y1);
    for (let y = y0; y < y1; y++) {
      const dy = Math.min(r.y0 > 0 ? y + 0.5 - r.y0 : Infinity, r.y1 < h ? r.y1 - y - 0.5 : Infinity);
      const cy = Math.min(ch - 1, Math.max(0, ((y + 0.5 - r.y0) / rh) * ch - 0.5));
      for (let x = x0; x < x1; x++) {
        const dx = Math.min(r.x0 > 0 ? x + 0.5 - r.x0 : Infinity, r.x1 < w ? r.x1 - x - 0.5 : Infinity);
        const t = Math.min(1, Math.max(0, Math.min(dx, dy) / fw));
        if (t <= 0) continue;
        const wt = t * t * (3 - 2 * t);
        const cx = Math.min(cw - 1, Math.max(0, ((x + 0.5 - r.x0) / rw) * cw - 0.5));
        const i = y * w + x;
        person[i] += (bilinear(m.person, cw, ch, cx, cy) - person[i]) * wt;
        hair[i] += (bilinear(m.hair, cw, ch, cx, cy) - hair[i]) * wt;
      }
    }
  } finally {
    freeCanvas(c);
  }
}

function bilinear(a: Float32Array, w: number, h: number, x: number, y: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const tx = x - x0;
  const ty = y - y0;
  const p = a[y0 * w + x0] + (a[y0 * w + x1] - a[y0 * w + x0]) * tx;
  const q = a[y1 * w + x0] + (a[y1 * w + x1] - a[y1 * w + x0]) * tx;
  return p + (q - p) * ty;
}
