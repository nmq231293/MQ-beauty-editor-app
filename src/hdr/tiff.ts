// TIFF/EXIF reader for the fields HDR needs: orientation and the Apple MakerNote
// HDR tags 33 (0x21) and 48 (0x30).
import { startsWith } from './bytes';

export interface ExifHdrFields {
  orientation: number;
  apple33: number | null;
  apple48: number | null;
}

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

interface Reader {
  le: boolean;
  u16(o: number): number;
  u32(o: number): number;
}

function reader(b: Uint8Array, le: boolean): Reader {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return { le, u16: (o) => v.getUint16(o, le), u32: (o) => v.getUint32(o, le) };
}

/** First numeric value of an IFD entry, resolving offsets against `base`. */
function entryValue(b: Uint8Array, r: Reader, e: number, base: number): number | null {
  const type = r.u16(e + 2);
  const count = r.u32(e + 4);
  const size = TYPE_SIZE[type];
  if (!size || count < 1) return null;
  const at = size * count <= 4 ? e + 8 : base + r.u32(e + 8);
  if (at < 0 || at + size > b.length) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  switch (type) {
    case 1:
    case 7:
      return b[at];
    case 3:
      return v.getUint16(at, r.le);
    case 4:
      return v.getUint32(at, r.le);
    case 8:
      return v.getInt16(at, r.le);
    case 9:
      return v.getInt32(at, r.le);
    case 5: {
      const d = v.getUint32(at + 4, r.le);
      return d ? v.getUint32(at, r.le) / d : null;
    }
    case 10: {
      const d = v.getInt32(at + 4, r.le);
      return d ? v.getInt32(at, r.le) / d : null;
    }
    case 11:
      return v.getFloat32(at, r.le);
    case 12:
      return v.getFloat64(at, r.le);
    default:
      return null;
  }
}

function* ifdEntries(b: Uint8Array, r: Reader, ifd: number): Generator<{ tag: number; e: number }> {
  if (ifd + 2 > b.length) return;
  const n = r.u16(ifd);
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > b.length) return;
    yield { tag: r.u16(e), e };
  }
}

/** Apple MakerNote: "Apple iOS\0", version, "MM", then an IFD; offsets are relative to the note start. */
function readAppleMakerNote(b: Uint8Array, at: number, len: number): { m33: number | null; m48: number | null } {
  const out = { m33: null as number | null, m48: null as number | null };
  if (!startsWith(b, at, 'Apple iOS\0')) return out;
  const note = b.subarray(at, Math.min(b.length, at + len));
  const r = reader(note, note[12] === 0x49);
  for (const { tag, e } of ifdEntries(note, r, 14)) {
    if (tag === 0x21) out.m33 = entryValue(note, r, e, 0);
    else if (tag === 0x30) out.m48 = entryValue(note, r, e, 0);
  }
  return out;
}

/** Parse a TIFF block (starting at "II"/"MM"). Returns null if it is not TIFF. */
export function readExifHdrFields(tiff: Uint8Array): ExifHdrFields | null {
  if (tiff.length < 8) return null;
  const le = tiff[0] === 0x49 && tiff[1] === 0x49;
  if (!le && !(tiff[0] === 0x4d && tiff[1] === 0x4d)) return null;
  const r = reader(tiff, le);
  const out: ExifHdrFields = { orientation: 1, apple33: null, apple48: null };
  try {
    let exifIfd = 0;
    for (const { tag, e } of ifdEntries(tiff, r, r.u32(4))) {
      if (tag === 0x0112) out.orientation = entryValue(tiff, r, e, 0) ?? 1;
      else if (tag === 0x8769) exifIfd = r.u32(e + 8);
    }
    if (exifIfd) {
      for (const { tag, e } of ifdEntries(tiff, r, exifIfd)) {
        if (tag !== 0x927c) continue;
        const mn = readAppleMakerNote(tiff, r.u32(e + 8), r.u32(e + 4));
        out.apple33 = mn.m33;
        out.apple48 = mn.m48;
      }
    }
  } catch {
    // Malformed EXIF: keep what was read.
  }
  return out;
}
