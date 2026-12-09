// Liquify brushes on a backward displacement field. Every brush dab is a small local
// backward map q(p) inside the brush circle, composed with the field so far:
//   D'(p) = q(p) - p + D(q(p))
// (the output at p now shows what the old output showed at q). Restore fades D to 0.
// Every tool has two styles. Standard: dabs along the finger's path, the effect builds
// up. Classic: one effect per stroke, centred where the finger came down and re-applied
// from the stroke's start state on every move. Classic Push moves that circle by part of
// the start->finger vector; Classic Enlarge/Shrink take their amount from how far the
// finger has moved from the start. Restore is offered as Standard only (UI choice).
// Push uses q = p - w(r)·v with w = (1 - r²)²: max |dw/dr| = 1.54/R, so a push stays
// fold-free while |v| < 0.65 R (the brush caps keep it well below that).
// Push strokes are smoothed ("settled"): what the stroke changed is blurred, so bends
// relax. The settled shape is what the screen shows while drawing too, so the preview
// equals the result: dabs go into a raw buffer, the field shown is base + blur(raw - base).
// Strokes are stored as data (their dabs), so the field can be rebuilt exactly for
// undo/redo; a snapshot of the field is kept every SNAPSHOT_EVERY strokes.
import { WarpField, sampleInto } from './field';

export type LiquifyTool = 'push' | 'bloat' | 'pinch' | 'restore';
export const LIQUIFY_TOOLS: LiquifyTool[] = ['push', 'bloat', 'pinch', 'restore'];
export type BrushStyle = 'standard' | 'classic';
/** What a stroke stores: the tool, prefixed with "classic-" for the Classic style. */
export type StrokeKind = LiquifyTool | `classic-${LiquifyTool}`;

export interface LiquifyStroke {
  readonly tool: StrokeKind;
  /** Brush radius, L units. */
  readonly radius: number;
  /** 4 floats per dab: x, y (L units), then push vector (dx, dy) or (amount, 0). */
  readonly dabs: Float32Array;
}

/** Grid cells per L unit (1024 = ~2.5 working px per cell at 2560 px). */
export const LIQUIFY_GRID = 1024;
const SNAPSHOT_EVERY = 20;
/** Push smoothing ("settle"): Gaussian sigma as a fraction of the radius. */
const SETTLE_SIGMA = 0.3;
const MAX_SNAPSHOTS = 4;

/** Brush falloff: smooth, 1 at the centre, 0 with zero slope at the rim. */
function falloff(r2: number): number {
  const t = 1 - r2;
  return t * t;
}

export class LiquifyLayer {
  readonly field: WarpField;
  /** Previous state, read while a dab writes `field` (dabs read and write overlapping areas). */
  private prev: Float32Array;
  /** Field at the start of the live stroke, for cancel. */
  private base: Float32Array | null = null;
  private applied: readonly LiquifyStroke[] = [];
  private snapshots = new Map<number, { last: LiquifyStroke; data: Float32Array }>();
  /** Live push stroke: unsettled result (dabs write here; `prev` mirrors it while drawing). */
  private raw: Float32Array | null = null;
  /**
   * box: area of the stroke's current dabs (what the final settle covers, as in a replay);
   * all/maxR: everything touched while drawing (Classic moves its circle); stale: preview out of date.
   */
  private live: {
    tool: StrokeKind;
    radius: number;
    dabs: number[];
    box: Box | null;
    all: Box | null;
    maxR: number;
    stale: boolean;
    /** Standard push: dab area not yet in the preview. */
    fresh: Box | null;
  } | null = null;
  private tmp: [number, number] = [0, 0];
  /** Time spent in dabs (ms), for the debug overlay. */
  dabTimes: number[] = [];

  constructor(wl: number, hl: number) {
    this.field = new WarpField(wl, hl, LIQUIFY_GRID);
    this.prev = new Float32Array(this.field.data.length);
  }

  get empty(): boolean {
    return this.applied.length === 0 && !this.live;
  }

  get strokes(): readonly LiquifyStroke[] {
    return this.applied;
  }

  // ---- live stroke ----

  begin(tool: StrokeKind, radius: number): void {
    this.cancel();
    radius = Math.fround(radius);
    this.base ??= new Float32Array(this.field.data.length);
    this.base.set(this.field.data);
    if (isPush(tool)) {
      this.raw ??= new Float32Array(this.field.data.length);
      this.raw.set(this.field.data);
    }
    this.live = { tool, radius, dabs: [], box: null, all: null, maxR: radius, stale: false, fresh: null };
  }

  /** Apply one dab of the live stroke and record it. */
  dab(x: number, y: number, a: number, b: number): void {
    const s = this.live;
    if (!s) return;
    const t0 = performance.now();
    // Use the float32 values that are stored, so a replay is bit-identical.
    x = Math.fround(x);
    y = Math.fround(y);
    a = Math.fround(a);
    b = Math.fround(b);
    s.dabs.push(x, y, a, b);
    const box = this.box(s.radius, x, y);
    s.box = union(s.box, box);
    s.all = union(s.all, box);
    s.fresh = union(s.fresh, box);
    s.stale = true;
    this.apply(s.tool, s.radius, x, y, a, b, this.target(s.tool));
    const ms = performance.now() - t0;
    this.dabTimes.push(ms);
    if (this.dabTimes.length > 120) this.dabTimes.shift();
  }

  /**
   * Classic style: the stroke is one effect at (x0, y0), with (a, b) = push vector or
   * (amount, 0). Each call replaces the previous one: restore that circle from the
   * stroke's start state, then apply the new effect.
   */
  drag(x0: number, y0: number, vx: number, vy: number, radius?: number): void {
    const s = this.live;
    if (!s || !s.tool.startsWith('classic-') || !this.base) return;
    const t0 = performance.now();
    x0 = Math.fround(x0);
    y0 = Math.fround(y0);
    vx = Math.fround(vx);
    vy = Math.fround(vy);
    if (radius !== undefined) s.radius = Math.fround(radius);
    // Restore what the previous move touched (its radius may have been larger).
    const box = union(s.box, this.box(s.radius, x0, y0));
    s.box = this.box(s.radius, x0, y0);
    const tgt = this.target(s.tool);
    if (box) {
      const [bx0, by0, bx1, by1] = box;
      const fw = this.field.fw;
      const len = (bx1 - bx0 + 1) * 2;
      for (let j = by0, o = (by0 * fw + bx0) * 2; j <= by1; j++, o += fw * 2) {
        const row = this.base.subarray(o, o + len);
        tgt.set(row, o);
        this.prev.set(row, o);
      }
    }
    s.all = union(s.all, box);
    s.maxR = Math.max(s.maxR, s.radius);
    s.stale = true;
    s.dabs = [x0, y0, vx, vy];
    this.apply(s.tool, s.radius, x0, y0, vx, vy, tgt);
    this.dabTimes.push(performance.now() - t0);
    if (this.dabTimes.length > 120) this.dabTimes.shift();
  }

  /** Finish the live stroke; returns it for the edit history (null if it had no dabs). */
  end(): LiquifyStroke | null {
    const s = this.live;
    this.live = null;
    if (!s || !s.dabs.length) return null;
    if (s.tool.startsWith('classic-') && s.dabs[2] === 0 && s.dabs[3] === 0) {
      this.cancel();
      return null;
    }
    const stroke: LiquifyStroke = { tool: s.tool, radius: s.radius, dabs: new Float32Array(s.dabs) };
    if (isPush(stroke.tool)) {
      // Final shape = the last preview (same raw, same radius); make `prev` follow it.
      this.refreshLive(s);
      if (s.all) this.copyToPrev(this.grow(this.settleBox(s.all, s.maxR), 2));
    }
    this.applied = [...this.applied, stroke];
    this.maybeSnapshot();
    return stroke;
  }

  /** Update the shown field from the raw push stroke (call once per frame). */
  refresh(): void {
    const s = this.live;
    if (!s || !s.stale || !isPush(s.tool) || !this.raw || !this.base) return;
    if (s.tool === 'classic-push' || !s.fresh) return this.refreshLive(s);
    // Standard push: the blur is linear, so new dabs only change the settled field within
    // their area grown by the blur reach. Re-blur just that (input taken from a wider band).
    s.stale = false;
    const reach = Math.ceil(3 * SETTLE_SIGMA * s.radius * this.field.n) + 2;
    const inner = this.grow(this.settleBox(s.fresh, s.radius), 2);
    s.fresh = null;
    this.settle(this.grow(inner, reach), s.radius, this.base, this.raw, inner);
  }

  private grow(b: Box, m: number): Box {
    const { fw, fh } = this.field;
    return [Math.max(0, b[0] - m), Math.max(0, b[1] - m), Math.min(fw - 1, b[2] + m), Math.min(fh - 1, b[3] + m)];
  }

  private refreshLive(s: NonNullable<LiquifyLayer['live']>): void {
    if (!this.raw || !this.base) return;
    s.stale = false;
    if (!s.all || !s.box) return;
    // Drop the previous preview, then settle exactly as a replay will (same box, same radius).
    const area = this.grow(this.settleBox(s.all, s.maxR), 2); // +2: the incremental preview's margin
    this.writeRegion(area, this.raw, this.field.data);
    this.field.markDirty(area[0], area[1], area[2], area[3]);
    this.settle(this.settleBox(s.box, s.radius), s.radius, this.base);
  }

  /** Drop the live stroke (second finger came down): restore the field. */
  cancel(): void {
    if (!this.live) return;
    this.live = null;
    if (this.base) {
      this.field.data.set(this.base);
      this.prev.set(this.base);
      this.raw?.set(this.base);
      this.field.markAllDirty();
    }
  }

  get drawing(): boolean {
    return !!this.live;
  }

  // ---- history ----

  /** Make the field match `target` (undo, redo, reset). Returns true if it changed. */
  sync(target: readonly LiquifyStroke[]): boolean {
    if (this.live) this.cancel();
    const cur = this.applied;
    if (cur === target) return false;
    let k = 0;
    while (k < cur.length && k < target.length && cur[k] === target[k]) k++;
    if (k === cur.length && k === target.length) {
      this.applied = target;
      return false;
    }
    if (k < cur.length) {
      // Roll back to the best snapshot at or below k, else to zero.
      let start = 0;
      for (const [c, s] of this.snapshots) if (c <= k && c > start && target[c - 1] === s.last) start = c;
      if (start > 0) this.field.data.set(this.snapshots.get(start)!.data);
      else this.field.data.fill(0);
      this.prev.set(this.field.data);
      k = start;
    }
    for (let i = k; i < target.length; i++) {
      const s = target[i];
      const d = s.dabs;
      let box: Box | null = null;
      if (isPush(s.tool)) {
        this.base ??= new Float32Array(this.field.data.length);
        this.base.set(this.field.data);
      }
      for (let j = 0; j < d.length; j += 4) {
        box = union(box, this.box(s.radius, d[j], d[j + 1]));
        this.apply(s.tool, s.radius, d[j], d[j + 1], d[j + 2], d[j + 3], this.field.data);
      }
      if (isPush(s.tool) && box) {
        const b = this.settleBox(box, s.radius);
        this.settle(b, s.radius, this.base!);
        this.copyToPrev(b);
      }
      this.applied = target.slice(0, i + 1);
      this.maybeSnapshot();
    }
    this.applied = target;
    this.field.markAllDirty();
    return true;
  }

  private maybeSnapshot(): void {
    const c = this.applied.length;
    if (c === 0 || c % SNAPSHOT_EVERY !== 0 || this.snapshots.has(c)) return;
    this.snapshots.set(c, { last: this.applied[c - 1], data: this.field.data.slice() });
    if (this.snapshots.size > MAX_SNAPSHOTS) this.snapshots.delete(Math.min(...this.snapshots.keys()));
  }

  // ---- settle (smoothing of a push stroke's change) ----

  /** Stroke rectangle grown by the smoothing reach (3 sigma). */
  private settleBox(b: Box, radius: number): Box {
    const { n, fw, fh } = this.field;
    const m = Math.ceil(3 * SETTLE_SIGMA * radius * n);
    return [Math.max(0, b[0] - m), Math.max(0, b[1] - m), Math.min(fw - 1, b[2] + m), Math.min(fh - 1, b[3] + m)];
  }

  /**
   * Blur what the stroke changed (field − base) inside `b` and put it back, so kinks
   * in the new shape relax. Three box blurs ≈ Gaussian; outside `b` the change is 0.
   */
  /**
   * `src` (default: the field) holds the unsettled values over `b`; the settled result is
   * written to the field over `out` (default `b`; must lie inside `b`).
   */
  private settle(b: Box, radius: number, base: Float32Array, src: Float32Array = this.field.data, out: Box = b): void {
    const f = this.field;
    const { fw } = f;
    const w = b[2] - b[0] + 1;
    const h = b[3] - b[1] + 1;
    const sigma = SETTLE_SIGMA * radius * f.n;
    const r = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
    const dx = new Float32Array(w * h);
    const dy = new Float32Array(w * h);
    for (let j = 0; j < h; j++) {
      for (let i = 0, o = ((b[1] + j) * fw + b[0]) * 2; i < w; i++, o += 2) {
        dx[j * w + i] = src[o] - base[o];
        dy[j * w + i] = src[o + 1] - base[o + 1];
      }
    }
    for (const d of [dx, dy]) for (let p = 0; p < 3; p++) boxBlur(d, w, h, r);
    for (let j = out[1] - b[1]; j <= out[3] - b[1]; j++) {
      for (let i = out[0] - b[0], o = ((b[1] + j) * fw + out[0]) * 2; i <= out[2] - b[0]; i++, o += 2) {
        f.data[o] = base[o] + dx[j * w + i];
        f.data[o + 1] = base[o + 1] + dy[j * w + i];
      }
    }
    f.markDirty(out[0], out[1], out[2], out[3]);
  }

  /** Copy a region of `src` into `dst` (both full-field arrays). */
  private writeRegion(b: Box, src: Float32Array, dst: Float32Array): void {
    const { fw } = this.field;
    const len = (b[2] - b[0] + 1) * 2;
    for (let j = b[1], o = (b[1] * fw + b[0]) * 2; j <= b[3]; j++, o += fw * 2) dst.set(src.subarray(o, o + len), o);
  }

  /** Array the live dabs write into: the raw buffer for push, else the field. */
  private target(kind: StrokeKind): Float32Array {
    return isPush(kind) && this.raw ? this.raw : this.field.data;
  }

  private copyToPrev(b: Box): void {
    const { fw } = this.field;
    const len = (b[2] - b[0] + 1) * 2;
    for (let j = b[1], o = (b[1] * fw + b[0]) * 2; j <= b[3]; j++, o += fw * 2) this.prev.set(this.field.data.subarray(o, o + len), o);
  }

  // ---- dab maths ----

  /** Vertex rectangle covered by a circle, or null if it misses the field. */
  private box(R: number, cx: number, cy: number): Box | null {
    const { n, fw, fh } = this.field;
    const x0 = Math.max(0, Math.floor((cx - R) * n));
    const x1 = Math.min(fw - 1, Math.ceil((cx + R) * n));
    const y0 = Math.max(0, Math.floor((cy - R) * n));
    const y1 = Math.min(fh - 1, Math.ceil((cy + R) * n));
    return x0 > x1 || y0 > y1 ? null : [x0, y0, x1, y1];
  }

  private apply(kind: StrokeKind, radius: number, cx: number, cy: number, a: number, b: number, cur: Float32Array): void {
    // A Classic stroke is one Standard dab, re-applied from the stroke's start state.
    const tool = kind.startsWith('classic-') ? (kind.slice(8) as LiquifyTool) : (kind as LiquifyTool);
    const f = this.field;
    const { n, fw, fh } = f;
    const prev = this.prev;
    const R = radius;
    const R2 = R * R;
    const box = this.box(R, cx, cy);
    if (!box) return;
    const [x0, y0, x1, y1] = box;
    const out = this.tmp;

    for (let j = y0; j <= y1; j++) {
      const py = j / n;
      const dy = py - cy;
      for (let i = x0; i <= x1; i++) {
        const px = i / n;
        const dx = px - cx;
        const r2 = (dx * dx + dy * dy) / R2;
        if (r2 >= 1) continue;
        const w = falloff(r2);
        const o = (j * fw + i) * 2;
        if (tool === 'restore') {
          const k = 1 - a * w;
          cur[o] = prev[o] * k;
          cur[o + 1] = prev[o + 1] * k;
          continue;
        }
        let qx: number;
        let qy: number;
        if (tool === 'push') {
          qx = px - w * a;
          qy = py - w * b;
        } else {
          // bloat: sample closer to the centre (magnify); pinch: further out (shrink).
          const s = tool === 'bloat' ? 1 - a * w : 1 + a * w;
          qx = cx + dx * s;
          qy = cy + dy * s;
        }
        sampleInto(prev, fw, fh, qx * n, qy * n, out);
        cur[o] = qx - px + out[0];
        cur[o + 1] = qy - py + out[1];
      }
    }
    // Keep `prev` equal to the field for the next dab.
    const row0 = (y0 * fw + x0) * 2;
    const len = (x1 - x0 + 1) * 2;
    for (let j = y0, o = row0; j <= y1; j++, o += fw * 2) prev.set(cur.subarray(o, o + len), o);
    f.markDirty(x0, y0, x1, y1);
  }
}

type Box = [number, number, number, number];

function isPush(kind: StrokeKind): boolean {
  return kind === 'push' || kind === 'classic-push';
}

function union(a: Box | null, b: Box | null): Box | null {
  if (!a) return b;
  if (!b) return a;
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}

/** In-place box blur of radius r along rows then columns (zero outside). */
function boxBlur(d: Float32Array, w: number, h: number, r: number): void {
  const k = 1 / (2 * r + 1);
  const line = new Float32Array(Math.max(w, h));
  for (let j = 0; j < h; j++) {
    let acc = 0;
    for (let i = 0; i < Math.min(r, w); i++) acc += d[j * w + i];
    for (let i = 0; i < w; i++) {
      if (i + r < w) acc += d[j * w + i + r];
      line[i] = acc * k;
      if (i - r >= 0) acc -= d[j * w + i - r];
    }
    d.set(line.subarray(0, w), j * w);
  }
  for (let i = 0; i < w; i++) {
    let acc = 0;
    for (let j = 0; j < Math.min(r, h); j++) acc += d[j * w + i];
    for (let j = 0; j < h; j++) {
      if (j + r < h) acc += d[(j + r) * w + i];
      line[j] = acc * k;
      if (j - r >= 0) acc -= d[(j - r) * w + i];
    }
    for (let j = 0; j < h; j++) d[j * w + i] = line[j];
  }
}
