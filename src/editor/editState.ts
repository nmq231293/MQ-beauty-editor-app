// Edit state: everything needed to re-render the photo from the original.
// History stores these small objects, never pixels.

export interface AdjustState {
  exposure: number; // -100..100
  contrast: number; // -100..100
  saturation: number; // -100..100
  warmth: number; // -100..100
}

export interface EditState {
  adjust: AdjustState;
  // Later phases add: warp fields, liquify strokes, colour layers.
}

export type AdjustKey = keyof AdjustState;

export const ADJUST_KEYS: AdjustKey[] = ['exposure', 'contrast', 'saturation', 'warmth'];

export const NEUTRAL_EDIT: EditState = Object.freeze({
  adjust: Object.freeze({ exposure: 0, contrast: 0, saturation: 0, warmth: 0 }),
}) as EditState;

export function isNeutral(edit: EditState): boolean {
  return ADJUST_KEYS.every((k) => edit.adjust[k] === 0);
}

export function editsEqual(a: EditState, b: EditState): boolean {
  return ADJUST_KEYS.every((k) => a.adjust[k] === b.adjust[k]);
}

export function withAdjust(edit: EditState, key: AdjustKey, value: number): EditState {
  return { ...edit, adjust: { ...edit.adjust, [key]: value } };
}
