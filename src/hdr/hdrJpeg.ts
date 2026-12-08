// HDR export: resize the photo's gain map to the export size, encode it as a JPEG and
// attach it to the already-encoded SDR primary (ISO 21496-1 + hdrgm XMP, MPF).
import { encodeInWorker } from '../editor/exporter';
import { resizeGainMap, type InternalGainMap } from './gainmap';
import type { GainMapMetadata } from './metadata';
import { assembleGainMapJpeg } from './writer';

/** Gain-map JPEG quality. Banding in the map shows as steps in HDR highlights, so keep it high. */
const GAIN_MAP_QUALITY = 90;

export interface HdrJpegResult {
  bytes: Uint8Array;
  gainMapWidth: number;
  gainMapHeight: number;
  gainMapBytes: number;
  ms: number;
}

/** Write metadata for an exported map. The primary is P3/sRGB with its own ICC, and no alternate profile is carried. */
function writeMetadata(m: GainMapMetadata): GainMapMetadata {
  return { ...m, useBaseColorSpace: true };
}

function toImageData(gm: InternalGainMap): ImageData {
  const n = gm.width * gm.height;
  const img = new ImageData(gm.width, gm.height);
  const d = img.data;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (gm.channels === 1) d[o] = d[o + 1] = d[o + 2] = gm.data[i];
    else {
      d[o] = gm.data[i * 3];
      d[o + 1] = gm.data[i * 3 + 1];
      d[o + 2] = gm.data[i * 3 + 2];
    }
    d[o + 3] = 255;
  }
  return img;
}

/**
 * `primary` must be final (EXIF already inserted): the MPF offsets written here are
 * relative to it, so nothing may be inserted afterwards.
 * Colour edits keep the original gain (HDR = edited SDR × original gain); warps pass
 * `transform`, which warps the resized map with the same field as the image.
 */
export async function attachGainMap(
  primary: Uint8Array,
  gm: InternalGainMap,
  out: { width: number; height: number },
  original: { width: number; height: number },
  transform?: (gm: InternalGainMap) => Promise<InternalGainMap>,
): Promise<HdrJpegResult> {
  const t0 = performance.now();
  // Same fraction of the image as in the original (Apple: half resolution).
  let resized = resizeGainMap(gm, (out.width * gm.width) / original.width, (out.height * gm.height) / original.height);
  if (transform) resized = await transform(resized);
  const encoded = new Uint8Array(await encodeInWorker(gm.channels === 1 ? 'jpeg-gray' : 'jpeg-rgb', GAIN_MAP_QUALITY, toImageData(resized)));
  const bytes = assembleGainMapJpeg(primary, encoded, writeMetadata(gm.metadata));
  return { bytes, gainMapWidth: resized.width, gainMapHeight: resized.height, gainMapBytes: encoded.length, ms: performance.now() - t0 };
}
