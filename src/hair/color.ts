// OKLab helpers and hair colour presets.
// OKLab (Ottosson 2020) is defined on linear sRGB; working-space pixels (Display P3 on
// iPhone) are converted to linear sRGB first, so the same Lab values mean the same colour
// on every device. The shader in gpu/core.ts uses the same matrices.

export interface Lab {
  L: number;
  a: number;
  b: number;
}

/** P3 linear -> sRGB linear (rows). */
export const P3_TO_SRGB = [
  [1.224901, -0.224901, 0],
  [-0.042063, 1.042063, 0],
  [-0.019645, -0.078654, 1.098298],
];

const toLin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toEnc = (l: number) => (l <= 0.0031308 ? 12.92 * l : 1.055 * Math.max(0, l) ** (1 / 2.4) - 0.055);

/** Linear sRGB -> OKLab. */
export function linSrgbToOklab(r: number, g: number, b: number): Lab {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

/** OKLab -> linear sRGB (may be out of gamut). */
export function oklabToLinSrgb({ L, a, b }: Lab): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

export function hexToOklab(hex: string): Lab {
  const v = parseInt(hex.replace('#', ''), 16);
  return linSrgbToOklab(toLin(((v >> 16) & 255) / 255), toLin(((v >> 8) & 255) / 255), toLin((v & 255) / 255));
}

export function oklabToHex(lab: Lab): string {
  const h = (x: number) => Math.round(Math.min(1, Math.max(0, toEnc(x))) * 255).toString(16).padStart(2, '0');
  const [r, g, b] = oklabToLinSrgb(lab);
  return `#${h(r)}${h(g)}${h(b)}`;
}

const LIN8 = new Float32Array(256).map((_, i) => toLin(i / 255));

/** OKLab of an 8-bit working-space pixel (raw P3 numbers on iPhone, else sRGB). */
export function pixelOklab(r8: number, g8: number, b8: number, p3: boolean, out: Lab = { L: 0, a: 0, b: 0 }): Lab {
  let r = LIN8[r8];
  let g = LIN8[g8];
  let b = LIN8[b8];
  if (p3) {
    const M = P3_TO_SRGB;
    [r, g, b] = [M[0][0] * r + M[0][1] * g, M[1][0] * r + M[1][1] * g, M[2][0] * r + M[2][1] * g + M[2][2] * b];
  }
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  out.L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  out.a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  out.b = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return out;
}

/** A hair colour as stored in the edit: OKLab plus where it came from (preset id or custom hex). */
export interface HairColor extends Lab {
  id: string;
}

export interface HairPreset {
  id: string;
  /** Swatch colour = the average colour the hair gets (sRGB). */
  hex: string;
}

// Average hair colours as they look in photos (not dye-box colours): dark shades for
// light hair, natural browns, blondes and fashion colours.
export const HAIR_PRESETS: HairPreset[] = [
  { id: 'black', hex: '#1f1c1b' },
  { id: 'darkBrown', hex: '#3d2a20' },
  { id: 'chestnut', hex: '#6b3d24' },
  { id: 'milkTea', hex: '#8c6a52' },
  { id: 'honey', hex: '#b5824f' },
  { id: 'ashBlonde', hex: '#b5a390' },
  { id: 'platinum', hex: '#ddcfb7' },
  { id: 'silver', hex: '#b9babf' },
  { id: 'copper', hex: '#a24e28' },
  { id: 'burgundy', hex: '#5c1c2a' },
  { id: 'rose', hex: '#cf7f98' },
  { id: 'lavender', hex: '#9a82bd' },
  { id: 'blue', hex: '#2e4a7d' },
];

export function presetColor(p: HairPreset): HairColor {
  return { id: p.id, ...hexToOklab(p.hex) };
}

export function customColor(hex: string): HairColor {
  return { id: `custom:${hex.toLowerCase()}`, ...hexToOklab(hex) };
}

/** Swatch colour for a stored hair colour. */
export function swatchHex(c: HairColor): string {
  const p = HAIR_PRESETS.find((x) => x.id === c.id);
  return p ? p.hex : c.id.startsWith('custom:') ? c.id.slice(7) : oklabToHex(c);
}
