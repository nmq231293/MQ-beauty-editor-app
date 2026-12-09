// Runs the models on one photo and merges their outputs into raw masks at the
// analysis size (long side 1024):
//   person = 1 - background (Selfie Multiclass), hair = hair class,
//   people = faces (Face Landmarker) and bodies (Pose Landmarker), matched by the
//   pose's nose lying in a face. Faces find people in close group selfies, where the
//   pose detector reports only one; poses find people whose faces are too small.
// The segmenter sees 256x256, so after the full-image pass each person is segmented
// again on crops of the working image (body, then head and shoulders for hair detail),
// merged with feathered borders.
import type { MPMask } from '@mediapipe/tasks-vision';
import { createCanvas, freeCanvas, get2d, workingColorSpace } from '../editor/canvas';
import { confidenceToMask, type PersonSeed } from './refine';
import type { VisionModels } from './models';

export const ANALYSIS_LONG_SIDE = 1024;
const MAX_PEOPLE = 4;
const MAX_CROPS = 6;
const CROP_SIZE = 512;

export interface PersonInfo extends PersonSeed {
  /** Head centre, 0..1 of the image. */
  cx: number;
  cy: number;
}

// Face oval in the 478-point face mesh (MediaPipe FACEMESH_FACE_OVAL order).
const FACE_OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];

export interface RawMasks {
  w: number;
  h: number;
  /** Analysis image, raw working-space RGBA (the guide for edge refinement). */
  rgba: Uint8ClampedArray;
  person: Float32Array;
  hair: Float32Array;
  faceSkin: Float32Array;
  /** People left to right (at most 4); `primary` = the largest head. */
  persons: PersonInfo[];
  primary: number;
  faces: number;
  poses: number;
  crops: number;
  ms: Record<string, number>;
}

type Step = 'pose' | 'segment' | 'crops';

export async function detect(models: VisionModels, working: HTMLCanvasElement, onStep: (s: Step, fraction: number) => void): Promise<RawMasks> {
  const ms: Record<string, number> = {};
  const WL = Math.max(working.width, working.height);
  const s = Math.min(1, ANALYSIS_LONG_SIDE / WL);
  // Multiples of 4: MediaPipe's CPU path aborts on odd widths (image_frame.cc ChannelSize check).
  const w = Math.max(4, Math.round((working.width * s) / 4) * 4);
  const h = Math.max(4, Math.round((working.height * s) / 4) * 4);
  const cs = workingColorSpace();
  const A = createCanvas(w, h);
  const actx = get2d(A, cs);
  actx.imageSmoothingQuality = 'high';
  actx.drawImage(working, 0, 0, w, h);
  const rgba = actx.getImageData(0, 0, w, h, { colorSpace: cs }).data;

  try {
    // 1. Bodies, then faces.
    onStep('pose', 0);
    await frame();
    let t = performance.now();
    const pr = models.pose.detect(A);
    let poses: { lm: Float32Array; mask: Float32Array }[] = [];
    pr.landmarks.forEach((lms, i) => {
      const m = pr.segmentationMasks?.[i];
      if (!m) return;
      const lm = new Float32Array(33 * 3);
      lms.forEach((p, k) => lm.set([p.x, p.y, p.visibility ?? 0], k * 3));
      poses.push({ lm, mask: readMask(m, w, h) });
    });
    pr.close();
    poses = dedupe(poses, w, h);
    const fr = models.face.detect(A);
    const faces = fr.faceLandmarks.map((pts) => {
      const oval = new Float32Array(FACE_OVAL.length * 2);
      FACE_OVAL.forEach((k, j) => oval.set([pts[k].x, pts[k].y], j * 2));
      return oval;
    });
    ms.pose = performance.now() - t;

    // 2. Classes on the whole image.
    onStep('segment', 0);
    await frame();
    t = performance.now();
    const full = segment(models, A, w, h);
    const person = full.person;
    const hair = full.hair;
    const faceSkin = full.faceSkin!;
    for (let i = 0; i < person.length; i += 97) if (!Number.isFinite(person[i]) || !Number.isFinite(hair[i])) throw new Error('segmenter returned invalid values');
    ms.segment = performance.now() - t;

    const people = gatherPeople(poses, faces, person, w, h);

    // 3. Finer passes on crops (body for small people, head and shoulders for hair).
    t = performance.now();
    const crops: Rect[] = [];
    for (const p of people) {
      const b = p.mask ? maskBox(p.mask, w, h) : null;
      if (b) {
        const body = expand(b, 0.12, w, h);
        if (Math.max(body.x1 - body.x0, body.y1 - body.y0) < 0.6 * Math.max(w, h)) crops.push(body);
      }
      const head = headRect(p.info, w, h);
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
    const persons = people.map((p) => p.info);
    let primary = 0;
    persons.forEach((p, i) => p.head > persons[primary].head && (primary = i));
    return { w, h, rgba, person, hair, faceSkin, persons, primary, faces: faces.length, poses: poses.length, crops: used.length, ms };
  } finally {
    freeCanvas(A);
  }
}

interface Candidate {
  info: PersonInfo;
  mask: Float32Array | null;
}

/**
 * One entry per person: a pose joins the face that contains its nose; a face without
 * a pose is kept when the segmenter sees a person there (not a face on a poster).
 * At most 4 (the shader's ownership channels), largest heads first, then left to right.
 */
function gatherPeople(poses: { lm: Float32Array; mask: Float32Array }[], faces: Float32Array[], person: Float32Array, w: number, h: number): Candidate[] {
  const L = Math.max(w, h);
  const faceInfo = faces.map((oval) => {
    let x0 = 1;
    let y0 = 1;
    let x1 = 0;
    let y1 = 0;
    let cx = 0;
    let cy = 0;
    for (let j = 0; j < oval.length; j += 2) {
      x0 = Math.min(x0, oval[j]);
      x1 = Math.max(x1, oval[j]);
      y0 = Math.min(y0, oval[j + 1]);
      y1 = Math.max(y1, oval[j + 1]);
      cx += oval[j];
      cy += oval[j + 1];
    }
    const n = oval.length / 2;
    // Oval points 8 and 28 are the face's sides (mesh 454 and 234).
    const width = Math.hypot((oval[16] - oval[56]) * w, (oval[17] - oval[57]) * h) / L;
    return { oval, x0, y0, x1, y1, cx: cx / n, cy: cy / n, head: 1.15 * width, used: false };
  });
  const out: Candidate[] = [];
  for (const p of poses) {
    const nx = p.lm[0];
    const ny = p.lm[1];
    const f = faceInfo.find((f) => {
      const mx = 0.25 * (f.x1 - f.x0);
      const my = 0.25 * (f.y1 - f.y0);
      return !f.used && nx > f.x0 - mx && nx < f.x1 + mx && ny > f.y0 - my && ny < f.y1 + my;
    });
    if (f) f.used = true;
    const P = (k: number) => [p.lm[k * 3] * w, p.lm[k * 3 + 1] * h] as const;
    const d = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const poseHead = Math.max(d(P(7), P(8)), 2.2 * d(P(2), P(5))) / L;
    const head = f ? f.head : poseHead;
    out.push({
      info: { pose: p.lm, oval: f?.oval ?? null, head, cx: f ? f.cx : nx, cy: f ? f.cy : ny - (0.25 * poseHead * L) / h },
      mask: p.mask,
    });
  }
  for (const f of faceInfo) {
    if (f.used) continue;
    const px = Math.min(w - 1, Math.max(0, Math.round(f.cx * w)));
    const py = Math.min(h - 1, Math.max(0, Math.round(f.cy * h)));
    if (person[py * w + px] < 0.4) continue;
    out.push({ info: { pose: null, oval: f.oval, head: f.head, cx: f.cx, cy: f.cy }, mask: null });
  }
  return out
    .sort((a, b) => b.info.head - a.info.head)
    .slice(0, MAX_PEOPLE)
    .sort((a, b) => a.info.cx - b.info.cx);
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

function segment(models: VisionModels, src: HTMLCanvasElement, w: number, h: number, withFace = true): { person: Float32Array; hair: Float32Array; faceSkin: Float32Array | null } {
  const r = models.seg.segment(src);
  try {
    const m = r.confidenceMasks;
    if (!m || m.length < 2) throw new Error('segmenter returned no masks');
    const person = readMask(m[0], w, h);
    for (let i = 0; i < person.length; i++) person[i] = 1 - person[i];
    return { person, hair: readMask(m[1], w, h), faceSkin: withFace && m[3] ? readMask(m[3], w, h) : null };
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
function headRect(p: PersonInfo, w: number, h: number): Rect | null {
  const L = Math.max(w, h);
  const head = p.head * L;
  let shoulders = 0;
  const lm = p.pose;
  if (lm && lm[11 * 3 + 2] > 0.3 && lm[12 * 3 + 2] > 0.3) shoulders = Math.hypot((lm[33] - lm[36]) * w, (lm[34] - lm[37]) * h);
  const side = Math.max(2.8 * head, 1.6 * shoulders);
  if (side < 8) return null;
  const cx = p.cx * w;
  const top = p.cy * h - 0.36 * side;
  return clip({ x0: cx - side / 2, y0: top, x1: cx + side / 2, y1: top + side }, w, h);
}

/** Segment a crop of the working image and blend it into the analysis-size masks. */
function mergeCrop(models: VisionModels, working: HTMLCanvasElement, s: number, r: Rect, person: Float32Array, hair: Float32Array, w: number, h: number): void {
  const rw = r.x1 - r.x0;
  const rh = r.y1 - r.y0;
  const k = CROP_SIZE / Math.max(rw, rh);
  const cw = Math.max(16, Math.round((rw * k) / 4) * 4);
  const ch = Math.max(16, Math.round((rh * k) / 4) * 4);
  const c = createCanvas(cw, ch);
  try {
    const ctx = get2d(c, workingColorSpace());
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(working, r.x0 / s, r.y0 / s, rw / s, rh / s, 0, 0, cw, ch);
    const m = segment(models, c, cw, ch, false);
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
