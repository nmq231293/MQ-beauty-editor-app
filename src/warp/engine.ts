// Per-photo warp state: the field layers in stacking order, kept in step with the edit.
import { volumeOf, type EditState, type WarpTestState } from '../editor/editState';
import { sampleBase, type HairVolumeBase } from '../vision/volume';
import { lUnits, WarpField } from './field';
import { LiquifyLayer } from './liquify';
import { bulgeField, squeezeField } from './testLayers';

/**
 * Field layers in shader order: liquify (applied last to the image), body, face, then
 * hair volume (applied first, composited over the unwarped picture, see gpu/core.ts).
 */
export type FieldLayers = [WarpField | null, WarpField | null, WarpField | null, WarpField | null];

/** Grid cells per L unit of the hair volume field (matches the 512 px ownership grid). */
const VOLUME_N = 512;

export class WarpEngine {
  readonly wl: number;
  readonly hl: number;
  readonly liquify: LiquifyLayer;
  private test: WarpTestState = { bulge: 0, squeeze: 0 };
  private face: WarpField | null = null;
  private body: WarpField | null = null;
  private volBase: HairVolumeBase | null = null;
  /** Base fields resampled to the volume grid, per person (lazy). */
  private volGrid: (Float32Array | null)[] = [];
  private volKey = '';
  private hair: WarpField | null = null;
  private hairField: WarpField | null = null;

  constructor(width: number, height: number) {
    ({ wl: this.wl, hl: this.hl } = lUnits(width, height));
    this.liquify = new LiquifyLayer(this.wl, this.hl);
  }

  /** Hair volume base fields of the photo's person layer (null until it is prepared). */
  setHairVolume(base: HairVolumeBase | null): void {
    if (base === this.volBase) return;
    this.volBase = base;
    this.volGrid = [];
    this.volKey = '';
  }

  /** Bring the fields in line with `edit`. */
  sync(edit: EditState): void {
    this.liquify.sync(edit.liquify);
    if (edit.test.bulge !== this.test.bulge) this.face = edit.test.bulge ? bulgeField(this.wl, this.hl, edit.test.bulge / 100) : null;
    if (edit.test.squeeze !== this.test.squeeze) this.body = edit.test.squeeze ? squeezeField(this.wl, this.hl, edit.test.squeeze / 100) : null;
    this.test = edit.test;
    this.syncVolume(edit);
  }

  private syncVolume(edit: EditState): void {
    const base = this.volBase;
    const amounts = [0, 1, 2, 3].map((k) => (base?.fields[k] ? volumeOf(edit.hair.looks[k]) / 100 : 0));
    const key = amounts.join(',');
    if (key === this.volKey) return;
    this.volKey = key;
    if (!base || amounts.every((a) => a === 0)) {
      this.hair = null;
      return;
    }
    const f = (this.hairField ??= new WarpField(this.wl, this.hl, VOLUME_N));
    f.data.fill(0);
    for (let k = 0; k < 4; k++) {
      if (!amounts[k]) continue;
      const g = this.gridFor(k)!;
      const a = amounts[k];
      for (let i = 0; i < g.length; i++) f.data[i] += a * g[i];
    }
    f.markAllDirty();
    this.hair = f;
  }

  /** Person k's base field on the volume grid (vertex (i, j) at (i / n, j / n) L units). */
  private gridFor(k: number): Float32Array | null {
    const base = this.volBase;
    const src = base?.fields[k];
    if (!base || !src) return null;
    let g = this.volGrid[k];
    if (g) return g;
    const fw = Math.round(this.wl * VOLUME_N) + 1;
    const fh = Math.round(this.hl * VOLUME_N) + 1;
    g = new Float32Array(fw * fh * 2);
    const out: [number, number] = [0, 0];
    // Vertex position -> image fraction -> ownership-grid pixel (centres at +0.5).
    const sx = base.ow / (this.wl * VOLUME_N);
    const sy = base.oh / (this.hl * VOLUME_N);
    for (let j = 0; j < fh; j++)
      for (let i = 0; i < fw; i++) {
        sampleBase(src, base.ow, base.oh, i * sx - 0.5, j * sy - 0.5, out);
        g[(j * fw + i) * 2] = out[0];
        g[(j * fw + i) * 2 + 1] = out[1];
      }
    this.volGrid[k] = g;
    return g;
  }

  layers(): FieldLayers {
    return [this.liquify.empty ? null : this.liquify.field, this.body, this.face, this.hair];
  }

  /** Layers for rendering `edit` (export, estimate). */
  layersFor(edit: EditState): FieldLayers {
    this.sync(edit);
    return this.layers();
  }
}
