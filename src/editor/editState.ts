// Edit state: everything needed to re-render the photo from the original.
// History stores these small objects, never pixels. Arrays are append-only and shared
// between history entries (a stroke object is never changed after it is created).
import type { HairColor } from '../hair/color';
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

/** One person's hair look. Colours are OKLab targets; null = keep the natural colour. */
export interface HairLook {
  color: HairColor | null;
  /** Ombré: colour of the tips (roots keep `color` or the natural colour). */
  tips: HairColor | null;
  amount: number; // 0..100, strength of colour and ombré
  length: number; // 0..100, how far up from the tips the ombré colour reaches
  shine: number; // 0..100
  /** Fuller hair: outline growth, 0..100 (missing in looks made before v0.8.0). */
  volume?: number;
}

export interface HairState {
  /** Index = person (ownership channel 0..3); missing = untouched. */
  looks: readonly (HairLook | undefined)[];
}

export interface EditState {
  adjust: AdjustState;
  liquify: readonly LiquifyStroke[];
  test: WarpTestState;
  hair: HairState;
  // Later phases add: face and body tool values.
}

export type AdjustKey = keyof AdjustState;

export const ADJUST_KEYS: AdjustKey[] = ['exposure', 'contrast', 'saturation', 'warmth'];

export const DEFAULT_LOOK: HairLook = Object.freeze({ color: null, tips: null, amount: 80, length: 50, shine: 0, volume: 0 });

export const NEUTRAL_EDIT: EditState = Object.freeze({
  adjust: Object.freeze({ exposure: 0, contrast: 0, saturation: 0, warmth: 0 }),
  liquify: Object.freeze([]) as readonly LiquifyStroke[],
  test: Object.freeze({ bulge: 0, squeeze: 0 }),
  hair: Object.freeze({ looks: Object.freeze([]) }),
}) as EditState;

/** The look changes the hair's colour (colour, ombré, shine). */
export function lookActive(l: HairLook | undefined): l is HairLook {
  return !!l && (((!!l.color || !!l.tips) && l.amount > 0) || l.shine > 0);
}

/** Volume 0..100 of a look (0 when unset). */
export function volumeOf(l: HairLook | undefined): number {
  return l?.volume ?? 0;
}

export function hairActive(h: HairState): boolean {
  return h.looks.some((l) => lookActive(l) || volumeOf(l) > 0);
}

function sameColor(a: HairColor | null, b: HairColor | null): boolean {
  return a === b || (!!a && !!b && a.id === b.id && a.L === b.L && a.a === b.a && a.b === b.b);
}

function sameLook(x: HairLook | undefined, y: HairLook | undefined): boolean {
  const a = x ?? DEFAULT_LOOK;
  const b = y ?? DEFAULT_LOOK;
  return sameColor(a.color, b.color) && sameColor(a.tips, b.tips) && a.amount === b.amount && a.length === b.length && a.shine === b.shine && volumeOf(a) === volumeOf(b);
}

function sameHair(a: HairState, b: HairState): boolean {
  if (a === b) return true;
  for (let i = 0; i < Math.max(a.looks.length, b.looks.length); i++) if (!sameLook(a.looks[i], b.looks[i])) return false;
  return true;
}

export function withHairLook(edit: EditState, person: number, patch: Partial<HairLook>): EditState {
  const looks = [...edit.hair.looks];
  while (looks.length <= person) looks.push(undefined);
  looks[person] = { ...(looks[person] ?? DEFAULT_LOOK), ...patch };
  return { ...edit, hair: { looks } };
}

export function isNeutral(edit: EditState): boolean {
  return (
    ADJUST_KEYS.every((k) => edit.adjust[k] === 0) &&
    edit.liquify.length === 0 &&
    edit.test.bulge === 0 &&
    edit.test.squeeze === 0 &&
    !hairActive(edit.hair)
  );
}

function sameStrokes(a: readonly LiquifyStroke[], b: readonly LiquifyStroke[]): boolean {
  return a === b || (a.length === b.length && a.every((s, i) => s === b[i]));
}

export function editsEqual(a: EditState, b: EditState): boolean {
  return (
    ADJUST_KEYS.every((k) => a.adjust[k] === b.adjust[k]) &&
    sameStrokes(a.liquify, b.liquify) &&
    a.test.bulge === b.test.bulge &&
    a.test.squeeze === b.test.squeeze &&
    sameHair(a.hair, b.hair)
  );
}

export function withAdjust(edit: EditState, key: AdjustKey, value: number): EditState {
  return { ...edit, adjust: { ...edit.adjust, [key]: value } };
}

export function withTest(edit: EditState, key: keyof WarpTestState, value: number): EditState {
  return { ...edit, test: { ...edit.test, [key]: value } };
}
