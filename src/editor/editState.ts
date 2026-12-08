// Edit state: everything needed to re-render the photo from the original.
// History stores these small objects, never pixels. Arrays are append-only and shared
// between history entries (a stroke object is never changed after it is created).
import type { LiquifyStroke } from '../warp/liquify';

export interface AdjustState {
  exposure: number; // -100..100
  contrast: number; // -100..100
  saturation: number; // -100..100
  warmth: number; // -100..100
}

/** Debug-only stand-ins for the face and body warp layers (stacking test). */
export interface WarpTestState {
  bulge: number; // -100..100, face slot
  squeeze: number; // -100..100, body slot
}

export interface EditState {
  adjust: AdjustState;
  liquify: readonly LiquifyStroke[];
  test: WarpTestState;
  // Later phases add: face and body tool values, colour layers.
}

export type AdjustKey = keyof AdjustState;

export const ADJUST_KEYS: AdjustKey[] = ['exposure', 'contrast', 'saturation', 'warmth'];

export const NEUTRAL_EDIT: EditState = Object.freeze({
  adjust: Object.freeze({ exposure: 0, contrast: 0, saturation: 0, warmth: 0 }),
  liquify: Object.freeze([]) as readonly LiquifyStroke[],
  test: Object.freeze({ bulge: 0, squeeze: 0 }),
}) as EditState;

export function isNeutral(edit: EditState): boolean {
  return ADJUST_KEYS.every((k) => edit.adjust[k] === 0) && edit.liquify.length === 0 && edit.test.bulge === 0 && edit.test.squeeze === 0;
}

function sameStrokes(a: readonly LiquifyStroke[], b: readonly LiquifyStroke[]): boolean {
  return a === b || (a.length === b.length && a.every((s, i) => s === b[i]));
}

export function editsEqual(a: EditState, b: EditState): boolean {
  return (
    ADJUST_KEYS.every((k) => a.adjust[k] === b.adjust[k]) &&
    sameStrokes(a.liquify, b.liquify) &&
    a.test.bulge === b.test.bulge &&
    a.test.squeeze === b.test.squeeze
  );
}

export function withAdjust(edit: EditState, key: AdjustKey, value: number): EditState {
  return { ...edit, adjust: { ...edit.adjust, [key]: value } };
}

export function withTest(edit: EditState, key: keyof WarpTestState, value: number): EditState {
  return { ...edit, test: { ...edit.test, [key]: value } };
}
