// JPEG segment helpers for gain maps: MPF image directory, XMP, ISO 21496-1 APP2, EXIF.
import { ByteWriter, concat, startsWith, u16, u32 } from './bytes';

export interface Segment {
  marker: number;
  start: number; // 0xFF of the marker
  data: number; // first payload byte (after the 2-byte length)
  end: number;
}

export const XMP_NS = 'http://ns.adobe.com/xap/1.0/\0';
export const ISO_NS = 'urn:iso:std:iso:ts:21496:-1\0';
const EXIF_ID = 'Exif\0\0';
export const MPF_ID = 'MPF\0';

export function isJpeg(b: Uint8Array, at = 0): boolean {
  return b[at] === 0xff && b[at + 1] === 0xd8 && b[at + 2] === 0xff;
}

/** Marker segments of the JPEG starting at `from`, up to (not including) SOS. */
export function segments(b: Uint8Array, from = 0, limit = b.length): Segment[] {
  const out: Segment[] = [];
  let p = from + 2;
  while (p + 4 <= limit && b[p] === 0xff) {
    const marker = b[p + 1];
    if (marker === 0xff) {
      p++; // fill byte
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      p += 2;
      continue;
    }
    const len = u16(b, p + 2);
    const end = p + 2 + len;
    if (len < 2 || end > limit) break;
    out.push({ marker, start: p, data: p + 4, end });
    p = end;
  }
  return out;
}

export function findApp(b: Uint8Array, segs: Segment[], marker: number, id: string): Segment | null {
  return segs.find((s) => s.marker === marker && startsWith(b, s.data, id)) ?? null;
}

export function readXmp(b: Uint8Array, segs: Segment[]): string | null {
  const s = findApp(b, segs, 0xe1, XMP_NS);
  return s ? new TextDecoder().decode(b.subarray(s.data + XMP_NS.length, s.end)) : null;
}

/** ISO 21496-1 payload (starts at minimum_version), or null. */
export function readIso(b: Uint8Array, segs: Segment[]): Uint8Array | null {
  const s = findApp(b, segs, 0xe2, ISO_NS);
  return s ? b.subarray(s.data + ISO_NS.length, s.end) : null;
}

/** TIFF block of the EXIF APP1 (starts at the byte-order mark), or null. */
export function readExifTiff(b: Uint8Array, segs: Segment[]): Uint8Array | null {
  const s = findApp(b, segs, 0xe1, EXIF_ID);
  return s ? b.subarray(s.data + EXIF_ID.length, s.end) : null;
}

export interface MpImage {
  index: number;
  attribute: number;
  /** Absolute offset in the file (0 for the primary image). */
  offset: number;
  size: number;
}

/** Image list from the MPF APP2 segment (CIPA DC-007). */
export function readMpf(b: Uint8Array, segs: Segment[]): MpImage[] | null {
  const s = findApp(b, segs, 0xe2, MPF_ID);
  if (!s) return null;
  const t = s.data + 4; // TIFF header; MP offsets are relative to it
  const le = b[t] === 0x49;
  const r16 = (o: number) => (le ? b[o] | (b[o + 1] << 8) : u16(b, o));
  const r32 = (o: number) => (le ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0 : u32(b, o));
  const ifd = t + r32(t + 4);
  if (ifd + 2 > s.end) return null;
  const n = r16(ifd);
  let entries = -1;
  let count = 0;
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (r16(e) === 0xb002) {
      count = r32(e + 4) / 16;
      entries = t + r32(e + 8);
    }
  }
  if (entries < 0 || entries + count * 16 > s.end) return null;
  const out: MpImage[] = [];
  for (let i = 0; i < count; i++) {
    const e = entries + i * 16;
    const offset = r32(e + 8);
    out.push({ index: i, attribute: r32(e), size: r32(e + 4), offset: offset === 0 ? 0 : t + offset });
  }
  return out;
}

export function app(marker: number, id: string, payload: Uint8Array): Uint8Array {
  const len = 2 + id.length + payload.length;
  if (len > 0xffff) throw new Error('APP segment too large');
  const w = new ByteWriter().u8(0xff).u8(marker).u16(len).ascii(id).bytes(payload);
  return w.toBytes();
}

/**
 * Insert segments after the leading run of APPn segments (JFIF, EXIF, ICC), dropping
 * any existing XMP, ISO gain-map and MPF segments so the result has exactly one of each.
 */
export function insertAfterApps(b: Uint8Array, extra: Uint8Array[]): Uint8Array {
  const segs = segments(b);
  const drop = (s: Segment) =>
    (s.marker === 0xe1 && startsWith(b, s.data, XMP_NS)) ||
    (s.marker === 0xe2 && (startsWith(b, s.data, ISO_NS) || startsWith(b, s.data, MPF_ID)));
  let i = 0;
  while (i < segs.length && segs[i].marker >= 0xe0 && segs[i].marker <= 0xef) i++;
  const lead = segs.slice(0, i).filter((s) => !drop(s));
  const rest = segs.slice(i).filter((s) => !drop(s));
  const tailStart = segs.length ? segs[segs.length - 1].end : 2;
  return concat([
    b.subarray(0, 2),
    ...lead.map((s) => b.subarray(s.start, s.end)),
    ...extra,
    ...rest.map((s) => b.subarray(s.start, s.end)),
    b.subarray(tailStart),
  ]);
}

/** MPF APP2 for a primary image plus one gain-map image appended after it. */
export function buildMpf(primarySize: number, gainMapSize: number, gainMapOffset: number): Uint8Array {
  const w = new ByteWriter();
  w.ascii('MM').u16(0x002a).u32(8);
  w.u16(3);
  w.u16(0xb000).u16(7).u32(4).ascii('0100'); // MPFVersion
  w.u16(0xb001).u16(4).u32(1).u32(2); // NumberOfImages
  w.u16(0xb002).u16(7).u32(32).u32(50); // MPEntry, data at TIFF offset 50
  w.u32(0); // next IFD
  w.u32(0x030000).u32(primarySize).u32(0).u16(0).u16(0); // baseline MP primary image
  w.u32(0).u32(gainMapSize).u32(gainMapOffset).u16(0).u16(0);
  return app(0xe2, MPF_ID, w.toBytes());
}

/** From the MPF segment's 0xFF to its TIFF header (marker, length, "MPF\0"). */
export const MPF_TIFF_OFFSET = 8;
