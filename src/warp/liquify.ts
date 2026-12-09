// Liquify brushes on a backward displacement field. Every brush dab is a small local
// backward map q(p) inside the brush circle, composed with the field so far:
//   D'(p) = q(p) - p + D(q(p))
// (the output at p now shows what the old output showed at q). Restore fades D to 0.
// Every tool has two styles. Standard: dabs along the finger's path, the effect builds
// up. Classic: one effect per stroke, centred where the finger came down and re-applied
// from the stroke's start state on every move. Classic Push drags that circle by the
// whole start->finger vector; Classic Enlarge/Shrink take their amount from how far the
// finger has moved from the start. Restore is offered as Standard only (UI choice).
// Strokes are stored as data (their dabs), so the field can be rebuilt exactly for
// undo/redo; a snapshot of the field is kept every SNAPSHOT_EVERY strokes.
import { WarpField, sampleInto } from './field';

export type LiquifyTool = 'push' | 'bloat' | 'pinch' | 'restore';
export const LIQUIFY_TOOLS: LiquifyTool[] = ['push', 'bloat', 'pinch', 'restore'];
export type BrushStyle = 'standard' | 'classic';
/** What a stroke stores: the tool, prefixed with "classic-" for the Classic style. */
export type StrokeKind = LiquifyTool | `classic-${LiquifyTool}`;
/** Classic drags stop at this fraction of the radius (beyond it the warp would fold). */
export const CLASSIC_MAX_DRAG = 0.9;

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
  private live: { tool: StrokeKind; radius: number; dabs: number[] } | null = null;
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
    this.live = { tool, radius, dabs: [] };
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
    this.apply(s.tool, s.radius, x, y, a, b);
    const ms = performance.now() - t0;
    this.dabTimes.push(ms);
    if (this.dabTimes.length > 120) this.dabTimes.shift();
  }

  /**
   * Classic style: the stroke is one effect at (x0, y0), with (a, b) = push vector or
   * (amount, 0). Each call replaces the previous one: restore that circle from the
   * stroke's start state, then apply the new effect.
   */
  drag(x0: number, y0: number, vx: number, vy: number): void {
    const s = this.live;
    if (!s || !s.tool.startsWith('classic-') || !this.base) return;
    const t0 = performance.now();
    x0 = Math.fround(x0);
    y0 = Math.fround(y0);
    vx = Math.fround(vx);
    vy = Math.fround(vy);
    const box = this.box(s.radius, x0, y0);
    if (box) {
      const [bx0, by0, bx1, by1] = box;
      const fw = this.field.fw;
      const len = (bx1 - bx0 + 1) * 2;
      for (let j = by0, o = (by0 * fw + bx0) * 2; j <= by1; j++, o += fw * 2) {
        const row = this.base.subarray(o, o + len);
        this.field.data.set(row, o);
        this.prev.set(row, o);
      }
    }
    s.dabs = [x0, y0, vx, vy];
    this.apply(s.tool, s.radius, x0, y0, vx, vy);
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
    this.applied = [...this.applied, stroke];
    this.maybeSnapshot();
    return stroke;
  }

  /** Drop the live stroke (second finger came down): restore the field. */
  cancel(): void {
    if (!this.live) return;
    this.live = null;
    if (this.base) {
      this.field.data.set(this.base);
      this.prev.set(this.base);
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
      for (let j = 0; j < d.length; j += 4) this.apply(s.tool, s.radius, d[j], d[j + 1], d[j + 2], d[j + 3]);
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

  // ---- dab maths ----

  /** Vertex rectangle covered by a circle, or null if it misses the field. */
  private box(R: number, cx: number, cy: number): [number, number, number, number] | null {
    const { n, fw, fh } = this.field;
    const x0 = Math.max(0, Math.floor((cx - R) * n));
    const x1 = Math.min(fw - 1, Math.ceil((cx + R) * n));
    const y0 = Math.max(0, Math.floor((cy - R) * n));
    const y1 = Math.min(fh - 1, Math.ceil((cy + R) * n));
    return x0 > x1 || y0 > y1 ? null : [x0, y0, x1, y1];
  }

  private apply(kind: StrokeKind, radius: number, cx: number, cy: number, a: number, b: number): void {
    // Classic Enlarge/Shrink/Restore use the same maths as one Standard dab.
    const tool = kind === 'classic-push' ? kind : kind.startsWith('classic-') ? (kind.slice(8) as LiquifyTool) : kind;
    const f = this.field;
    const { n, fw, fh } = f;
    const cur = f.data;
    const prev = this.prev;
    const R = radius;
    const R2 = R * R;
    const box = this.box(R, cx, cy);
    if (!box) return;
    const [x0, y0, x1, y1] = box;
    const out = this.tmp;
    const v2 = a * a + b * b;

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
        } else if (tool === 'classic-push') {
          // Gustafsson's local translation warp (1993): the circle at c is dragged by
          // v = (a, b); weight ((R²-d²)/(R²-d²+|v|²))² keeps it fold-free for |v| < R.
          const e = R2 - r2 * R2;
          const k = e / (e + v2);
          qx = px - k * k * a;
          qy = py - k * k * b;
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
