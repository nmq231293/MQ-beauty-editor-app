// Export: re-render at the chosen size from the original file, then encode.
import { createCanvas, decodeToCanvas, downscaleTo, freeCanvas, get2d, supportsP3Canvas } from './canvas';
import { hairActive, type EditState } from './editState';
import { hasColorProfile, insertJpegExif } from './exif';
import { fitLongSide, maxExportLongSide } from './limits';
import type { Photo } from './photo';
import type { EncodeRequest, EncodeResponse, WorkerFormat } from '../workers/encode.worker';
import { attachGainMap } from '../hdr/hdrJpeg';
import { getPhotoGainMap } from '../hdr/source';
import { hasWarp, renderEdited, warpGainMap } from '../gpu/offscreen';
import type { WarpEngine } from '../warp/engine';
import type { MaskData } from '../gpu/core';
import { preparePersonLayer, toMaskData } from '../vision/personLayer';

/** The photo's person layer when the edit needs it (hair colour or volume); already prepared by then. */
async function masksFor(photo: Photo, edit: EditState): Promise<MaskData | null> {
  if (!hairActive(edit.hair)) return null;
  return toMaskData(await preparePersonLayer(photo, () => undefined));
}

export type ExportFormat = 'jpeg' | 'png' | 'webp' | 'avif';
export type SizePreset = 'original' | '3840' | '2048' | '1080' | 'custom';

export const FORMATS: { id: ExportFormat; label: string; mime: string; ext: string; lossy: boolean }[] = [
  { id: 'jpeg', label: 'JPEG', mime: 'image/jpeg', ext: 'jpg', lossy: true },
  { id: 'png', label: 'PNG', mime: 'image/png', ext: 'png', lossy: false },
  { id: 'webp', label: 'WebP', mime: 'image/webp', ext: 'webp', lossy: true },
  { id: 'avif', label: 'AVIF', mime: 'image/avif', ext: 'avif', lossy: true },
];

export function formatInfo(id: ExportFormat) {
  return FORMATS.find((f) => f.id === id)!;
}

export interface ExportOptions {
  format: ExportFormat;
  quality: number; // 10..100, ignored for PNG
  longSide: number;
  stripMetadata: boolean;
  /** Keep the photo's HDR gain map (JPEG only, when the photo has one). */
  hdr: boolean;
}

export interface HdrExportInfo {
  gainMapWidth: number;
  gainMapHeight: number;
  gainMapBytes: number;
  /** Time HDR added to the export (gain-map decode on first use, resize, encode, assembly). */
  ms: number;
}

export interface ExportResult {
  file: File;
  width: number;
  height: number;
  ms: number;
  colorProfile: boolean;
  metadataKept: boolean;
  /** Set when the export carries a gain map. */
  hdr: HdrExportInfo | null;
  /** Set when HDR was wanted but could not be added (the file is then SDR). */
  hdrError: string | null;
}

/** Target long side for a preset: never upscales, never exceeds Safari's canvas limit. */
export function resolveLongSide(photo: Photo, preset: SizePreset, custom: number): { longSide: number; capped: boolean } {
  const origLong = Math.max(photo.width, photo.height);
  const limit = maxExportLongSide(photo.width, photo.height);
  const wanted = preset === 'original' ? origLong : preset === 'custom' ? custom : Number(preset);
  const longSide = Math.max(16, Math.min(wanted, origLong, limit));
  return { longSide, capped: wanted > limit && limit < origLong };
}

/** HDR (gain map) export is possible: JPEG output from a photo with a gain map. */
export function canKeepHdr(photo: Photo, format: ExportFormat): boolean {
  return format === 'jpeg' && !!photo.gainMap;
}

/** Metadata can only be carried over for JPEG -> JPEG. */
export function canKeepMetadata(photo: Photo, format: ExportFormat): boolean {
  return format === 'jpeg' && !!photo.exif;
}

// ---- encoder worker ----

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (b: ArrayBuffer) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('../workers/encode.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<EncodeResponse>) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if (e.data.ok) p.resolve(e.data.bytes);
    else p.reject(new Error(e.data.error));
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message || 'encoder worker failed'));
    pending.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

export function encodeInWorker(format: WorkerFormat, quality: number, img: ImageData): Promise<ArrayBuffer> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    const msg: EncodeRequest = { id, format, quality, width: img.width, height: img.height, pixels: img.data.buffer as ArrayBuffer };
    getWorker().postMessage(msg, [msg.pixels]);
  });
}

function toBlob(canvas: HTMLCanvasElement, mime: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed (out of memory?)'))), mime, quality),
  );
}

/** Copy into a 2D canvas in the given colour space (drawImage converts colours). */
function copyTo2d(src: HTMLCanvasElement, colorSpace: 'srgb' | 'display-p3'): HTMLCanvasElement {
  const c = createCanvas(src.width, src.height);
  get2d(c, colorSpace).drawImage(src, 0, 0);
  return c;
}

interface Encoded {
  bytes: Uint8Array;
  colorProfile: boolean;
}

/** Encode a rendered canvas. JPEG/PNG try Display P3 first and fall back to sRGB if no profile was embedded. */
async function encodeCanvas(rendered: HTMLCanvasElement, format: ExportFormat, quality: number): Promise<Encoded> {
  const q = quality / 100;
  if (format === 'jpeg' || format === 'png') {
    const mime = formatInfo(format).mime;
    if (supportsP3Canvas()) {
      const p3 = copyTo2d(rendered, 'display-p3');
      try {
        const bytes = new Uint8Array(await (await toBlob(p3, mime, q)).arrayBuffer());
        if (hasColorProfile(bytes)) return { bytes, colorProfile: true };
        console.warn('[export] P3 canvas encoded without ICC profile; re-encoding as sRGB');
      } finally {
        freeCanvas(p3);
      }
    }
    const srgb = copyTo2d(rendered, 'srgb');
    try {
      const bytes = new Uint8Array(await (await toBlob(srgb, mime, q)).arrayBuffer());
      return { bytes, colorProfile: hasColorProfile(bytes) };
    } finally {
      freeCanvas(srgb);
    }
  }
  // WebP/AVIF encoders take raw pixels and write no profile, so convert to sRGB first.
  const srgb = copyTo2d(rendered, 'srgb');
  let data: ImageData;
  try {
    data = get2d(srgb, 'srgb').getImageData(0, 0, srgb.width, srgb.height);
  } finally {
    freeCanvas(srgb);
  }
  const bytes = new Uint8Array(await encodeInWorker(format, quality, data));
  return { bytes, colorProfile: false };
}

export type ExportStage = 'decode' | 'render' | 'encode' | 'hdr';

export async function exportPhoto(
  photo: Photo,
  edit: EditState,
  warp: WarpEngine,
  opts: ExportOptions,
  onStage?: (s: ExportStage) => void,
): Promise<ExportResult> {
  const t0 = performance.now();
  const size = fitLongSide(photo.width, photo.height, opts.longSide);
  const workLong = Math.max(photo.working.width, photo.working.height);

  // Small exports come from the working image; larger ones decode the original again.
  onStage?.('decode');
  const source =
    opts.longSide <= workLong
      ? downscaleTo(photo.working, photo.working.width, photo.working.height, size.width, size.height)
      : await decodeToCanvas(photo.file, opts.longSide);

  onStage?.('render');
  let masks: MaskData | null = null;
  let rendered: HTMLCanvasElement;
  let layers: ReturnType<WarpEngine['layersFor']>;
  try {
    masks = await masksFor(photo, edit);
    if (masks) warp.setHairVolume(masks.hairVol);
    layers = warp.layersFor(edit);
    // Raw upload and readback: no browser colour conversion touches export pixels.
    rendered = await renderEdited(source, edit, layers, true, masks);
  } finally {
    freeCanvas(source);
  }

  onStage?.('encode');
  let encoded: Encoded;
  const width = rendered.width;
  const height = rendered.height;
  try {
    encoded = await encodeCanvas(rendered, opts.format, opts.quality);
  } finally {
    freeCanvas(rendered);
  }

  // EXIF goes in before the gain map: MPF offsets are relative to the final primary.
  let bytes = encoded.bytes;
  const keep = !opts.stripMetadata && canKeepMetadata(photo, opts.format);
  if (keep) bytes = insertJpegExif(bytes, photo.exif!.app1);

  let hdr: HdrExportInfo | null = null;
  let hdrError: string | null = null;
  if (opts.hdr && canKeepHdr(photo, opts.format)) {
    onStage?.('hdr');
    const tHdr = performance.now();
    try {
      const gm = await getPhotoGainMap(photo);
      if (!gm) throw new Error('gain map could not be decoded');
      // The gain map follows the geometry (same warp field), not the colour edits.
      const transform = hasWarp(layers) ? (m: typeof gm) => warpGainMap(m, layers, edit, masks) : undefined;
      const r = await attachGainMap(bytes, gm, { width, height }, photo, transform);
      bytes = r.bytes;
      hdr = { gainMapWidth: r.gainMapWidth, gainMapHeight: r.gainMapHeight, gainMapBytes: r.gainMapBytes, ms: performance.now() - tHdr };
    } catch (err) {
      // Still deliver the SDR file; the result card says HDR was dropped.
      hdrError = err instanceof Error ? err.message : String(err);
      console.warn('[export] HDR dropped', err);
    }
  }

  const info = formatInfo(opts.format);
  const base = photo.name.replace(/\.[^.]+$/, '') || 'photo';
  const file = new File([bytes as BlobPart], `${base}-edited.${info.ext}`, { type: info.mime, lastModified: Date.now() });
  return {
    file,
    width,
    height,
    ms: performance.now() - t0,
    colorProfile: encoded.colorProfile,
    metadataKept: keep,
    hdr,
    hdrError,
  };
}

/**
 * Approximate file size: render and encode a small copy and scale by pixel count.
 * Downscaled images hold more detail per pixel, so this tends to overestimate large exports.
 */
export async function estimateSize(photo: Photo, edit: EditState, warp: WarpEngine, opts: ExportOptions): Promise<number> {
  const SAMPLE = 640;
  const w = photo.working;
  const src = fitLongSide(w.width, w.height, SAMPLE);
  const sample = downscaleTo(w, w.width, w.height, src.width, src.height);
  let rendered: HTMLCanvasElement;
  try {
    const masks = await masksFor(photo, edit);
    if (masks) warp.setHairVolume(masks.hairVol);
    rendered = await renderEdited(sample, edit, warp.layersFor(edit), true, masks);
  } finally {
    freeCanvas(sample);
  }
  try {
    const { bytes } = await encodeCanvas(rendered, opts.format, opts.quality);
    const target = fitLongSide(photo.width, photo.height, opts.longSide);
    return Math.round(bytes.length * ((target.width * target.height) / (src.width * src.height)));
  } finally {
    freeCanvas(rendered);
  }
}
