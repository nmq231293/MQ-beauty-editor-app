// Canvas helpers: Display P3 contexts, explicit freeing, high-quality downscale.
import { MAX_CANVAS_PIXELS } from './limits';

export type ColorSpace = 'srgb' | 'display-p3';

let p3Support: boolean | null = null;

/** True when the browser can draw into a Display P3 2D canvas. */
export function supportsP3Canvas(): boolean {
  if (p3Support !== null) return p3Support;
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    const ctx = c.getContext('2d', { colorSpace: 'display-p3' });
    p3Support = ctx?.getContextAttributes?.().colorSpace === 'display-p3';
    freeCanvas(c);
  } catch {
    p3Support = false;
  }
  return p3Support;
}

export function workingColorSpace(): ColorSpace {
  return supportsP3Canvas() ? 'display-p3' : 'srgb';
}

export function createCanvas(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c;
}

export function get2d(canvas: HTMLCanvasElement, colorSpace: ColorSpace = workingColorSpace()): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', { colorSpace, willReadFrequently: false });
  if (!ctx) throw new Error('2D canvas unavailable (out of memory?)');
  return ctx;
}

/** iOS keeps canvas memory until the size is set to 0 (total canvas memory is capped). */
export function freeCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

/** Decode a file with the browser's decoder. EXIF orientation is applied by the browser. */
export function decodeImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('decode-failed'));
    };
    img.src = url;
  });
}

export function releaseImage(img: HTMLImageElement): void {
  img.removeAttribute('src');
}

/**
 * Downscale by repeated halving, then one final resize. Safari's single-pass
 * drawImage is close to bilinear, which aliases badly at large ratios.
 */
export function downscaleTo(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): HTMLCanvasElement {
  let cur: CanvasImageSource = source;
  let curW = srcW;
  let curH = srcH;
  let tmp: HTMLCanvasElement | null = null;

  while (curW / 2 >= dstW && curH / 2 >= dstH) {
    let w = Math.ceil(curW / 2);
    let h = Math.ceil(curH / 2);
    if (w * h > MAX_CANVAS_PIXELS) {
      // Only for sources above ~67 MP: shrink the first step to the canvas limit.
      const s = Math.sqrt(MAX_CANVAS_PIXELS / (w * h));
      w = Math.max(dstW, Math.floor(w * s));
      h = Math.max(dstH, Math.floor(h * s));
    }
    const next = createCanvas(w, h);
    const ctx = get2d(next);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(cur, 0, 0, w, h);
    if (tmp) freeCanvas(tmp);
    tmp = next;
    cur = next;
    curW = w;
    curH = h;
  }

  const out = createCanvas(dstW, dstH);
  const ctx = get2d(out);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(cur, 0, 0, dstW, dstH);
  if (tmp) freeCanvas(tmp);
  return out;
}

/** Decode a file and return it as a canvas whose long side is at most `longSide`. */
export async function decodeToCanvas(blob: Blob, longSide: number): Promise<HTMLCanvasElement> {
  const img = await decodeImage(blob);
  try {
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const scale = Math.min(1, longSide / Math.max(w, h));
    return downscaleTo(img, w, h, Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
  } finally {
    releaseImage(img);
  }
}
