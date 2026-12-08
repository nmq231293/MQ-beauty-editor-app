// Per-photo warp state: the field layers in stacking order, kept in step with the edit.
import type { EditState, WarpTestState } from '../editor/editState';
import { lUnits, type WarpField } from './field';
import { LiquifyLayer } from './liquify';
import { bulgeField, squeezeField } from './testLayers';

/** Field layers in shader order: liquify (applied last to the image), body, face. */
export type FieldLayers = [WarpField | null, WarpField | null, WarpField | null];

export class WarpEngine {
  readonly wl: number;
  readonly hl: number;
  readonly liquify: LiquifyLayer;
  private test: WarpTestState = { bulge: 0, squeeze: 0 };
  private face: WarpField | null = null;
  private body: WarpField | null = null;

  constructor(width: number, height: number) {
    ({ wl: this.wl, hl: this.hl } = lUnits(width, height));
    this.liquify = new LiquifyLayer(this.wl, this.hl);
  }

  /** Bring the fields in line with `edit`. */
  sync(edit: EditState): void {
    this.liquify.sync(edit.liquify);
    if (edit.test.bulge !== this.test.bulge) this.face = edit.test.bulge ? bulgeField(this.wl, this.hl, edit.test.bulge / 100) : null;
    if (edit.test.squeeze !== this.test.squeeze) this.body = edit.test.squeeze ? squeezeField(this.wl, this.hl, edit.test.squeeze / 100) : null;
    this.test = edit.test;
  }

  layers(): FieldLayers {
    return [this.liquify.empty ? null : this.liquify.field, this.body, this.face];
  }

  /** Layers for rendering `edit` (export, estimate). */
  layersFor(edit: EditState): FieldLayers {
    this.sync(edit);
    return this.layers();
  }
}
