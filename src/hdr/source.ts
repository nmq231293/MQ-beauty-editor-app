// The photo's gain map in internal form, decoded once per photo and shared by the
// HDR preview and every HDR export (~3 MB for a 12 MP iPhone photo).
import type { Photo } from '../editor/photo';
import { decodeGainMap, toInternal, type InternalGainMap } from './gainmap';

const cache = new WeakMap<Photo, Promise<InternalGainMap | null>>();

async function load(photo: Photo): Promise<InternalGainMap | null> {
  const info = photo.gainMap;
  if (!info) return null;
  try {
    const dec = await decodeGainMap(photo.file, info);
    try {
      const t0 = performance.now();
      const gm = toInternal(dec.canvas, info);
      console.info(`[hdr] gain map ${gm.width}x${gm.height} decoded (${dec.method}) in ${Math.round(dec.ms)} ms, normalised in ${Math.round(performance.now() - t0)} ms`);
      return gm;
    } finally {
      dec.canvas.width = dec.canvas.height = 0;
    }
  } catch (err) {
    console.warn('[hdr] gain map decode failed; exporting SDR', err);
    return null;
  }
}

/** Decoded, normalised, upright gain map of the photo, or null if it has none or decoding failed. */
export function getPhotoGainMap(photo: Photo): Promise<InternalGainMap | null> {
  let p = cache.get(photo);
  if (!p) {
    p = load(photo);
    cache.set(photo, p);
  }
  return p;
}
