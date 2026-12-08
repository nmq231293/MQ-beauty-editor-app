// Minimal JPEG/EXIF handling: detect location data, copy EXIF into an exported JPEG,
// and check whether an encoded file carries an ICC colour profile.

const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00]; // "Exif\0\0"
const TAG_ORIENTATION = 0x0112;
const TAG_GPS_IFD = 0x8825;
const TAG_GPS_LATITUDE = 0x0002;

export interface ExifInfo {
  /** Full APP1 segment (marker + length + payload), orientation already reset to 1. */
  app1: Uint8Array;
  orientation: number;
  hasLocation: boolean;
}

function isJpeg(b: Uint8Array): boolean {
  return b.length > 4 && b[0] === 0xff && b[1] === 0xd8;
}

function startsWith(b: Uint8Array, at: number, sig: number[]): boolean {
  for (let i = 0; i < sig.length; i++) if (b[at + i] !== sig[i]) return false;
  return true;
}

/** Iterate JPEG marker segments before the image data (SOS). */
function* segments(b: Uint8Array): Generator<{ marker: number; start: number; end: number }> {
  let p = 2;
  while (p + 4 <= b.length && b[p] === 0xff) {
    const marker = b[p + 1];
    if (marker === 0xd9 || marker === 0xda) return; // EOI / SOS
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      p += 2; // standalone markers
      continue;
    }
    const len = (b[p + 2] << 8) | b[p + 3];
    const end = p + 2 + len;
    if (end > b.length) return;
    yield { marker, start: p, end };
    p = end;
  }
}

/** Read EXIF from a JPEG. Returns null for other formats or when there is no EXIF. */
export function readJpegExif(bytes: Uint8Array): ExifInfo | null {
  if (!isJpeg(bytes)) return null;
  for (const seg of segments(bytes)) {
    if (seg.marker !== 0xe1 || !startsWith(bytes, seg.start + 4, EXIF_HEADER)) continue;
    const app1 = bytes.slice(seg.start, seg.end);
    const tiff = 10; // marker(2) + length(2) + "Exif\0\0"(6)
    const view = new DataView(app1.buffer, app1.byteOffset, app1.byteLength);
    if (tiff + 8 > app1.length) return null;
    const le = view.getUint16(tiff) === 0x4949; // "II"
    const u16 = (o: number) => view.getUint16(tiff + o, le);
    const u32 = (o: number) => view.getUint32(tiff + o, le);

    let orientation = 1;
    let hasLocation = false;
    try {
      const ifd0 = u32(4);
      const count = u16(ifd0);
      for (let i = 0; i < count; i++) {
        const e = ifd0 + 2 + i * 12;
        const tag = u16(e);
        if (tag === TAG_ORIENTATION) {
          orientation = u16(e + 8);
          view.setUint16(tiff + e + 8, 1, le); // pixels are exported upright
        } else if (tag === TAG_GPS_IFD) {
          const gps = u32(e + 8);
          const gpsCount = u16(gps);
          for (let j = 0; j < gpsCount; j++) {
            if (u16(gps + 2 + j * 12) === TAG_GPS_LATITUDE) hasLocation = true;
          }
        }
      }
    } catch {
      return null; // malformed EXIF: treat as absent
    }
    return { app1, orientation, hasLocation };
  }
  return null;
}

/** Put an EXIF APP1 segment right after SOI, replacing any JFIF APP0. */
export function insertJpegExif(jpeg: Uint8Array, app1: Uint8Array): Uint8Array {
  if (!isJpeg(jpeg)) return jpeg;
  const keep: Uint8Array[] = [];
  let tail = 2;
  for (const seg of segments(jpeg)) {
    tail = seg.end;
    if (seg.marker === 0xe0) continue; // JFIF
    if (seg.marker === 0xe1 && startsWith(jpeg, seg.start + 4, EXIF_HEADER)) continue;
    keep.push(jpeg.subarray(seg.start, seg.end));
  }
  const rest = jpeg.subarray(tail);
  const total = 2 + app1.length + keep.reduce((n, k) => n + k.length, 0) + rest.length;
  const out = new Uint8Array(total);
  out[0] = 0xff;
  out[1] = 0xd8;
  let p = 2;
  out.set(app1, p);
  p += app1.length;
  for (const k of keep) {
    out.set(k, p);
    p += k.length;
  }
  out.set(rest, p);
  return out;
}

const ICC_JPEG = [0x49, 0x43, 0x43, 0x5f, 0x50, 0x52, 0x4f, 0x46, 0x49, 0x4c, 0x45, 0x00]; // "ICC_PROFILE\0"

/** True when a JPEG or PNG carries a colour profile (JPEG APP2 ICC, PNG iCCP/cICP). */
export function hasColorProfile(bytes: Uint8Array): boolean {
  if (isJpeg(bytes)) {
    for (const seg of segments(bytes)) {
      if (seg.marker === 0xe2 && startsWith(bytes, seg.start + 4, ICC_JPEG)) return true;
    }
    return false;
  }
  // PNG: walk chunks until IDAT
  if (bytes[0] === 0x89 && bytes[1] === 0x50) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let p = 8;
    while (p + 8 <= bytes.length) {
      const len = view.getUint32(p);
      const type = String.fromCharCode(bytes[p + 4], bytes[p + 5], bytes[p + 6], bytes[p + 7]);
      if (type === 'iCCP' || type === 'cICP') return true;
      if (type === 'IDAT') return false;
      p += 12 + len;
    }
  }
  return false;
}
