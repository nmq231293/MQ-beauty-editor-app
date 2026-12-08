// Import: sniff the format, decode with the browser (EXIF orientation applied),
// read EXIF, and build the downscaled working canvas. The original file is kept
// as a Blob and decoded again only for export.
import { decodeImage, downscaleTo, releaseImage } from './canvas';
import { readJpegExif, type ExifInfo } from './exif';
import { fitLongSide, workingLongSide } from './limits';
import { probeGainMap, type GainMapInfo } from '../hdr/gainmap';

export type SourceFormat = 'jpeg' | 'png' | 'webp' | 'heic' | 'avif' | 'gif' | 'unknown';

export interface Photo {
  file: Blob;
  name: string;
  format: SourceFormat;
  /** Upright size of the original (after EXIF orientation). */
  width: number;
  height: number;
  exif: ExifInfo | null;
  /** HDR gain map found in the file (decoded only when an HDR export needs it). */
  gainMap: GainMapInfo | null;
  /** Downscaled working image; the renderer's texture source. */
  working: HTMLCanvasElement;
}

function ascii(b: Uint8Array, from: number, to: number): string {
  return String.fromCharCode(...b.subarray(from, to));
}

export function sniffFormat(b: Uint8Array): SourceFormat {
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpeg';
  if (b[0] === 0x89 && ascii(b, 1, 4) === 'PNG') return 'png';
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return 'webp';
  if (ascii(b, 0, 3) === 'GIF') return 'gif';
  if (ascii(b, 4, 8) === 'ftyp') {
    const brand = ascii(b, 8, 12);
    if (brand === 'avif' || brand === 'avis') return 'avif';
    if (['heic', 'heix', 'hevc', 'heim', 'heis', 'mif1', 'msf1'].includes(brand)) return 'heic';
  }
  return 'unknown';
}

export class PhotoError extends Error {
  constructor(readonly code: 'decode-failed' | 'heic-unsupported' | 'not-image') {
    super(code);
  }
}

export async function loadPhoto(file: File): Promise<Photo> {
  // EXIF lives near the start; 256 KB covers APP1 (max 64 KB) plus any APP0/APP2 before it.
  const head = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
  const format = sniffFormat(head);
  if (format === 'unknown' && !file.type.startsWith('image/')) throw new PhotoError('not-image');

  // JPEG gain maps sit after the primary image, so the probe reads the whole file.
  const gainMap = format === 'jpeg' || format === 'heic' ? probeGainMap(new Uint8Array(await file.arrayBuffer())).info : null;
  if (gainMap) console.info(`[hdr] ${gainMap.container} ${gainMap.kind} gain map ${gainMap.width}x${gainMap.height}`, gainMap.metadata);

  let img: HTMLImageElement;
  try {
    img = await decodeImage(file);
  } catch {
    // Desktop Chrome/Firefox cannot decode HEIC; iOS Safari can.
    throw new PhotoError(format === 'heic' ? 'heic-unsupported' : 'decode-failed');
  }

  try {
    const width = img.naturalWidth;
    const height = img.naturalHeight;
    const size = fitLongSide(width, height, workingLongSide());
    const working = downscaleTo(img, width, height, size.width, size.height);
    const exif = format === 'jpeg' ? readJpegExif(head) : null;
    return { file, name: file.name || 'photo', format, width, height, exif, gainMap, working };
  } finally {
    releaseImage(img);
  }
}
