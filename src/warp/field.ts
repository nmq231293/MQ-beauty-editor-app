// Displacement field on a regular grid over the image, in "L units" (the image's
// long side = 1), so the same field works at any resolution (screen, export, gain map).
// Backward mapping: the output pixel at p shows the source at p + D(p).

export class WarpField {
  /** Grid cells per L unit; vertex (i, j) sits at (i / n, j / n). */
  readonly n: number;
  readonly fw: number;
  readonly fh: number;
  /** (dx, dy) per vertex, row-major. */
  readonly data: Float32Array;
  /** Vertex rectangle changed since the display last uploaded (inclusive), or null. */
  dirty: [number, number, number, number] | null = null;

  constructor(wl: number, hl: number, n: number) {
    this.n = n;
    this.fw = Math.round(wl * n) + 1;
    this.fh = Math.round(hl * n) + 1;
    this.data = new Float32Array(this.fw * this.fh * 2);
    this.markAllDirty();
  }

  markDirty(x0: number, y0: number, x1: number, y1: number): void {
    const d = this.dirty;
    this.dirty = d ? [Math.min(d[0], x0), Math.min(d[1], y0), Math.max(d[2], x1), Math.max(d[3], y1)] : [x0, y0, x1, y1];
  }

  markAllDirty(): void {
    this.dirty = [0, 0, this.fw - 1, this.fh - 1];
  }

  clear(): void {
    this.data.fill(0);
    this.markAllDirty();
  }

  /** Bilinear displacement at p (L units); clamps at the image border. */
  sample(px: number, py: number, out: [number, number]): [number, number] {
    sampleInto(this.data, this.fw, this.fh, px * this.n, py * this.n, out);
    return out;
  }
}

/** Bilinear lookup at grid coordinates (gx, gy) in a (dx, dy) array. */
export function sampleInto(d: Float32Array, fw: number, fh: number, gx: number, gy: number, out: [number, number]): void {
  if (gx < 0) gx = 0;
  else if (gx > fw - 1) gx = fw - 1;
  if (gy < 0) gy = 0;
  else if (gy > fh - 1) gy = fh - 1;
  const x0 = gx | 0;
  const y0 = gy | 0;
  const x1 = x0 + 1 < fw ? x0 + 1 : x0;
  const y1 = y0 + 1 < fh ? y0 + 1 : y0;
  const fx = gx - x0;
  const fy = gy - y0;
  const a = (y0 * fw + x0) * 2;
  const b = (y0 * fw + x1) * 2;
  const c = (y1 * fw + x0) * 2;
  const e = (y1 * fw + x1) * 2;
  const top0 = d[a] + (d[b] - d[a]) * fx;
  const bot0 = d[c] + (d[e] - d[c]) * fx;
  const top1 = d[a + 1] + (d[b + 1] - d[a + 1]) * fx;
  const bot1 = d[c + 1] + (d[e + 1] - d[c + 1]) * fx;
  out[0] = top0 + (bot0 - top0) * fy;
  out[1] = top1 + (bot1 - top1) * fy;
}

/** Image size in L units. */
export function lUnits(width: number, height: number): { wl: number; hl: number } {
  const l = Math.max(width, height);
  return { wl: width / l, hl: height / l };
}
