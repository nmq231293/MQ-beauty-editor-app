// Gain-map probe (HEIC and JPEG), decode with the browser's own decoders, and
// normalisation to the internal form (8-bit log2 gain + ISO metadata).
import { cstring, u16, u32 } from './bytes';
import { itemData, itemProps, parseHeif, refsFrom, refsTo, type Heif, type ItemProps } from './heif';
import { isJpeg, readExifTiff, readIso, readMpf, readXmp, segments } from './jpeg';
import {
  appleHeadroom,
  appleToIsoMetadata,
  appleToLog2Lut,
  parseAppleGainMapXmp,
  parseHdrgmXmp,
  parseIsoMetadata,
  type GainMapMetadata,
} from './metadata';
import { readExifHdrFields } from './tiff';

export type GainMapKind = 'iso' | 'adobe' | 'apple';
export const APPLE_AUX = 'urn:com:apple:photo:2020:aux:hdrgainmap';

export interface GainMapInfo {
  container: 'heic' | 'jpeg';
  kind: GainMapKind;
  /** Stored size, before any orientation. */
  width: number;
  height: number;
  /** Metadata of the normalised map (Apple maps are converted to this form on decode). */
  metadata: GainMapMetadata;
  /** Apple linear headroom and where it came from. */
  appleHeadroom: number | null;
  headroomSource: HeadroomSource;
  /** EXIF orientation still to apply after the browser decoded the gain map (1 = none). */
  extraOrientation: number;
  heic?: {
    gainMapId: number;
    pitmOffset: number;
    pitmSize: number;
    flagsOffset: number;
    flagsLow: number;
    hidden: boolean;
    itemType: string;
    /** Offsets of 'auxl' reference types from the gain map (renamed when patching). */
    auxlOffsets: number[];
  };
  jpeg?: { offset: number; size: number };
}

export type HeadroomSource = 'xmp' | 'makernote' | null;

/**
 * Apple headroom from MakerNote 33/48. Without tag 48 (Portrait mode: 33 = 0, no 48)
 * Photos shows the original without HDR (side-by-side check on the 14 Pro Max,
 * 2026-12-09), so such photos are treated as SDR. This reverses the session 1 guess.
 */
function makerNoteHeadroom(exif: { apple33: number | null; apple48: number | null } | null): { headroom: number; src: HeadroomSource } | null {
  if (exif?.apple33 == null || exif.apple48 == null) return null;
  return { headroom: appleHeadroom(exif.apple33, exif.apple48), src: 'makernote' };
}

export interface ProbeResult {
  info: GainMapInfo | null;
  /** Facts for the HDR lab report (formats seen, why a map was or was not used). */
  report: Record<string, unknown>;
}

/** irot/imir -> EXIF orientation number (common cases only). */
function transformToExif(p: ItemProps): number | null {
  const rot = p.irot ?? 0;
  if (p.imir === undefined) return [1, 8, 3, 6][rot];
  if (rot === 0) return p.imir === 0 ? 2 : 4;
  return null; // rotate + mirror: rare, not handled
}

function heicExif(b: Uint8Array, h: Heif) {
  for (const item of h.items.values()) {
    if (item.type !== 'Exif') continue;
    const data = itemData(b, h, item.id);
    if (!data || data.length < 8) continue;
    const off = u32(data, 0); // exif_tiff_header_offset
    const fields = readExifHdrFields(data.subarray(4 + off));
    if (fields) return fields;
  }
  return null;
}

function heicXmpFor(b: Uint8Array, h: Heif, id: number): string | null {
  for (const from of refsTo(h, 'cdsc', id)) {
    const it = h.items.get(from);
    if (it?.type !== 'mime') continue;
    const data = itemData(b, h, from);
    if (data) {
      const text = new TextDecoder().decode(data);
      if (text.includes('<x:xmpmeta') || text.includes('rdf:RDF')) return text;
    }
  }
  return null;
}

function probeHeic(b: Uint8Array): ProbeResult {
  const h = parseHeif(b);
  if (!h) return { info: null, report: { container: 'heic', error: 'unparsed' } };
  const primary = itemProps(b, h, h.primaryId);
  const primaryItem = h.items.get(h.primaryId);
  const exif = heicExif(b, h);
  const auxTypes: string[] = [];
  for (const id of h.items.keys()) {
    const t = itemProps(b, h, id).auxType;
    if (t) auxTypes.push(t);
  }
  const report: Record<string, unknown> = {
    container: 'heic',
    brands: h.brands,
    primary: { id: h.primaryId, type: primaryItem?.type, ...primary },
    itemTypes: countBy([...h.items.values()].map((i) => i.type)),
    auxTypes,
    exif: exif ?? 'none',
  };

  let gmId = 0;
  let kind: GainMapKind | null = null;
  let metadata: GainMapMetadata | null = null;

  // ISO 21496-1: 'tmap' derived item, dimg -> [base, gain map].
  const tmap = [...h.items.values()].find((i) => i.type === 'tmap');
  if (tmap) {
    const inputs = refsFrom(h, 'dimg', tmap.id);
    const data = itemData(b, h, tmap.id);
    const iso = data && data.length > 1 && data[0] === 0 ? parseIsoMetadata(data.subarray(1)) : null;
    report.tmap = { id: tmap.id, inputs, metadata: iso ?? 'unparsed' };
    if (iso?.backwardDirection) report.skipped = 'ISO base image is HDR (backward direction): not supported';
    else if (iso && inputs.length === 2) {
      gmId = inputs[1];
      kind = 'iso';
      metadata = iso;
    }
  }

  let headroom: number | null = null;
  let headroomSource: HeadroomSource = null;
  const appleId = [...h.items.keys()].find(
    (id) => itemProps(b, h, id).auxType === APPLE_AUX && refsFrom(h, 'auxl', id).includes(h.primaryId),
  );
  if (appleId) {
    const xmp = heicXmpFor(b, h, appleId);
    const ax = xmp ? parseAppleGainMapXmp(xmp) : null;
    const mn = makerNoteHeadroom(exif);
    if (ax?.headroom) {
      headroom = ax.headroom;
      headroomSource = 'xmp';
    } else if (mn) {
      headroom = mn.headroom;
      headroomSource = mn.src;
    }
    report.apple = {
      id: appleId,
      xmpVersion: ax?.version ?? null,
      xmpHeadroom: ax?.headroom ?? null,
      makerHeadroom: mn?.headroom ?? null,
      makerNote: exif ? { tag33: exif.apple33, tag48: exif.apple48 } : null,
    };
    if (!headroom) report.skipped = 'Apple gain map without XMP headroom or MakerNote tag 48: treated as SDR, as Photos does';
    if (!kind && headroom && headroom > 1) {
      gmId = appleId;
      kind = 'apple';
      metadata = appleToIsoMetadata(headroom);
    }
  }

  if (!kind || !metadata) return { info: null, report };
  const gmItem = h.items.get(gmId);
  const gm = itemProps(b, h, gmId);
  if (!gmItem || !gm.width || !gm.height) return { info: null, report: { ...report, error: 'gain map item incomplete' } };

  // The browser applies the item's own irot/imir; add the primary's if the map has none.
  const pT = transformToExif(primary);
  const gT = transformToExif(gm);
  let extra = 1;
  if (pT !== gT) {
    if ((gm.irot ?? 0) === 0 && gm.imir === undefined && pT) extra = pT;
    else report.orientationWarning = { primary: pT, gainMap: gT };
  }

  report.gainMap = { id: gmId, type: gmItem.type, hidden: gmItem.hidden, ...gm };
  return {
    report,
    info: {
      container: 'heic',
      kind,
      width: gm.width,
      height: gm.height,
      metadata,
      appleHeadroom: headroom,
      headroomSource,
      extraOrientation: extra,
      heic: {
        gainMapId: gmId,
        pitmOffset: h.pitmField.offset,
        pitmSize: h.pitmField.size,
        flagsOffset: gmItem.flagsOffset,
        flagsLow: b[gmItem.flagsOffset + 2],
        hidden: gmItem.hidden,
        itemType: gmItem.type,
        auxlOffsets: h.refs.filter((r) => r.type === 'auxl' && r.from === gmId).map((r) => r.typeOffset),
      },
    },
  };
}

function jpegSize(b: Uint8Array, from: number, to: number): { width: number; height: number } | null {
  for (const s of segments(b, from, to)) {
    if (s.marker >= 0xc0 && s.marker <= 0xcf && s.marker !== 0xc4 && s.marker !== 0xc8 && s.marker !== 0xcc) {
      return { height: u16(b, s.data + 1), width: u16(b, s.data + 3) };
    }
  }
  return null;
}

function probeJpeg(b: Uint8Array): ProbeResult {
  const segs = segments(b);
  const tiff = readExifTiff(b, segs);
  const exif = tiff ? readExifHdrFields(tiff) : null;
  const mpf = readMpf(b, segs);
  const primaryXmp = readXmp(b, segs);
  const report: Record<string, unknown> = {
    container: 'jpeg',
    exif: exif ?? 'none',
    primaryXmp: primaryXmp ? xmpNamespaces(primaryXmp) : 'none',
    primaryIso: readIso(b, segs) ? 'present' : 'none',
    mpf: mpf ? mpf.map((m) => ({ offset: m.offset, size: m.size, attr: m.attribute.toString(16) })) : 'none',
  };
  if (!mpf) return { info: null, report };

  interface Candidate {
    kind: GainMapKind;
    metadata: GainMapMetadata;
    offset: number;
    size: number;
    orientation: number;
    headroom: number | null;
    src: HeadroomSource;
  }
  const images: unknown[] = [];
  let best = null as Candidate | null;
  const rank = { iso: 3, adobe: 2, apple: 1 } as const;

  for (const listed of mpf.slice(1)) {
    // Apps that add a segment after MPF (iOS Photos adds a Photoshop APP13 on export)
    // leave the listed offset stale: look for the image's SOI near it.
    const m = isJpeg(b, listed.offset) ? listed : { ...listed, offset: findSoiNear(b, listed.offset) };
    if (m.offset !== listed.offset) images.push({ offset: listed.offset, relocatedTo: m.offset });
    const end = m.offset + m.size;
    if (end > b.length || !isJpeg(b, m.offset)) {
      images.push({ offset: m.offset, error: 'out of range or not JPEG' });
      continue;
    }
    const s2 = segments(b, m.offset, end);
    const xmp = readXmp(b, s2);
    const isoBytes = readIso(b, s2);
    const iso = isoBytes ? parseIsoMetadata(isoBytes) : null;
    const adobe = xmp ? parseHdrgmXmp(xmp) : null;
    const apple = xmp ? parseAppleGainMapXmp(xmp) : null;
    const t2 = readExifTiff(b, s2);
    const orientation = (t2 && readExifHdrFields(t2)?.orientation) || 1;
    const size = jpegSize(b, m.offset, end);
    images.push({ offset: m.offset, size, xmp: xmp ? xmpNamespaces(xmp) : 'none', iso: iso ?? (isoBytes ? 'unparsed' : 'none'), adobe: adobe ?? 'none', apple: apple ?? 'none', orientation });

    let cand: Candidate | null = null;
    const forward = iso ?? adobe;
    if (forward?.backwardDirection) report.skipped = 'base image is HDR (backward direction): not supported';
    else if (iso) cand = { kind: 'iso', metadata: iso, offset: m.offset, size: m.size, orientation, headroom: null, src: null };
    else if (adobe) cand = { kind: 'adobe', metadata: adobe, offset: m.offset, size: m.size, orientation, headroom: null, src: null };
    else if (apple) {
      let headroom = apple.headroom;
      let src: HeadroomSource = headroom ? 'xmp' : null;
      const mn = headroom ? null : makerNoteHeadroom(exif);
      if (mn) {
        headroom = mn.headroom;
        src = mn.src;
      }
      if (headroom && headroom > 1) cand = { kind: 'apple', metadata: appleToIsoMetadata(headroom), offset: m.offset, size: m.size, orientation, headroom, src };
    }
    if (cand && (!best || rank[cand.kind] > rank[best.kind])) best = cand;
  }
  report.images = images;
  if (!best) return { info: null, report };

  const dims = jpegSize(b, best.offset, best.offset + best.size);
  if (!dims) return { info: null, report: { ...report, error: 'gain map has no SOF' } };
  const primaryOrientation = exif?.orientation ?? 1;
  let extra = 1;
  if (best.orientation !== primaryOrientation) {
    if (best.orientation === 1) extra = primaryOrientation;
    else report.orientationWarning = { primary: primaryOrientation, gainMap: best.orientation };
  }
  return {
    report,
    info: {
      container: 'jpeg',
      kind: best.kind,
      width: dims.width,
      height: dims.height,
      metadata: best.metadata,
      appleHeadroom: best.headroom,
      headroomSource: best.src,
      extraOrientation: extra,
      jpeg: { offset: best.offset, size: best.size },
    },
  };
}

function countBy(list: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const x of list) out[x] = (out[x] ?? 0) + 1;
  return out;
}

function xmpNamespaces(xmp: string): string[] {
  return [...new Set([...xmp.matchAll(/xmlns:(\w+)=/g)].map((m) => m[1]).filter((n) => n !== 'x' && n !== 'rdf'))];
}

/** Find the gain map in a HEIC/HEIF or JPEG file. Never throws. */
/** Closest JPEG SOI to `at` within a few KB before and 64 KB after, or -1. */
function findSoiNear(b: Uint8Array, at: number): number {
  let best = -1;
  for (let i = Math.max(0, at - 4096), e = Math.min(b.length - 3, at + 65536); i <= e; i++) {
    if (b[i] === 0xff && b[i + 1] === 0xd8 && b[i + 2] === 0xff && (best < 0 || Math.abs(i - at) < Math.abs(best - at))) best = i;
  }
  return best;
}

export function probeGainMap(b: Uint8Array): ProbeResult {
  try {
    if (isJpeg(b)) return probeJpeg(b);
    if (b.length > 12 && cstring(b, 4, 8) === 'ftyp') return probeHeic(b);
    return { info: null, report: { container: 'other' } };
  } catch (err) {
    return { info: null, report: { error: err instanceof Error ? err.message : String(err) } };
  }
}

// ---- decode ----

export type DecodeMethod = 'jpeg' | 'patch';

/**
 * HEIC: the same file with pitm pointing at the gain-map item, its hidden flag cleared
 * and its 'auxl' link renamed (decoders skip auxiliary items as primary), so Safari's
 * own HEVC decoder decodes the map. No WASM decoder needed.
 */
function patchedHeic(file: Blob, info: GainMapInfo): Blob {
  const hh = info.heic!;
  const id = new Uint8Array(hh.pitmSize);
  for (let i = 0; i < hh.pitmSize; i++) id[i] = (hh.gainMapId >>> (8 * (hh.pitmSize - 1 - i))) & 0xff;
  const patches = [{ at: hh.pitmOffset, bytes: id }];
  if (hh.hidden) patches.push({ at: hh.flagsOffset + 2, bytes: new Uint8Array([hh.flagsLow & ~1]) });
  for (const at of hh.auxlOffsets) patches.push({ at, bytes: new Uint8Array([0x78, 0x61, 0x75, 0x78]) }); // 'xaux'
  patches.sort((a, b) => a.at - b.at);
  const parts: BlobPart[] = [];
  let pos = 0;
  for (const p of patches) {
    parts.push(file.slice(pos, p.at), p.bytes as BlobPart);
    pos = p.at + p.bytes.length;
  }
  parts.push(file.slice(pos));
  return new Blob(parts, { type: 'image/heic' });
}

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('browser could not decode the gain map'));
    };
    img.src = url;
  });
}

/** Draw with an EXIF orientation applied, into an sRGB canvas (untagged values stay unchanged). */
export function drawOriented(src: CanvasImageSource, w: number, h: number, orientation: number): HTMLCanvasElement {
  const swap = orientation >= 5 && orientation <= 8;
  const c = document.createElement('canvas');
  c.width = swap ? h : w;
  c.height = swap ? w : h;
  const ctx = c.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true })!;
  const m: Record<number, [number, number, number, number, number, number]> = {
    2: [-1, 0, 0, 1, w, 0],
    3: [-1, 0, 0, -1, w, h],
    4: [1, 0, 0, -1, 0, h],
    5: [0, 1, 1, 0, 0, 0],
    6: [0, 1, -1, 0, h, 0],
    7: [0, -1, -1, 0, h, w],
    8: [0, -1, 1, 0, 0, w],
  };
  if (m[orientation]) ctx.transform(...m[orientation]);
  ctx.drawImage(src, 0, 0, w, h);
  return c;
}

export interface DecodedGainMap {
  canvas: HTMLCanvasElement; // upright, sRGB 2D, raw gain values in R (or RGB)
  method: DecodeMethod;
  ms: number;
}

/** HEIC gain maps on iPhone are grid items, so the patch route is the only one (spike, 2026-12-08). */
export async function decodeGainMap(file: Blob, info: GainMapInfo): Promise<DecodedGainMap> {
  const t0 = performance.now();
  const m: DecodeMethod = info.container === 'jpeg' ? 'jpeg' : 'patch';
  const blob = m === 'jpeg' ? file.slice(info.jpeg!.offset, info.jpeg!.offset + info.jpeg!.size, 'image/jpeg') : patchedHeic(file, info);
  const img = await loadImage(blob);
  try {
    const canvas = drawOriented(img, img.naturalWidth, img.naturalHeight, info.extraOrientation);
    return { canvas, method: m, ms: performance.now() - t0 };
  } finally {
    img.removeAttribute('src');
  }
}

// ---- normalise ----

export interface InternalGainMap {
  width: number;
  height: number;
  channels: 1 | 3;
  /** Encoded log2 gain, row-major, `channels` bytes per pixel. */
  data: Uint8Array;
  metadata: GainMapMetadata;
}

/** Convert a decoded map to the internal form. Apple maps go through the log2 LUT. */
export function toInternal(decoded: HTMLCanvasElement, info: GainMapInfo): InternalGainMap {
  const { width, height } = decoded;
  const rgba = decoded.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true })!.getImageData(0, 0, width, height, { colorSpace: 'srgb' }).data;
  const channels = info.metadata.gainMapMin.length === 3 ? 3 : 1;
  const n = width * height;
  const data = new Uint8Array(n * channels);
  if (info.kind === 'apple') {
    const lut = appleToLog2Lut(info.appleHeadroom!);
    for (let i = 0; i < n; i++) data[i] = lut[rgba[i * 4]];
  } else if (channels === 1) {
    for (let i = 0; i < n; i++) data[i] = rgba[i * 4];
  } else {
    for (let i = 0; i < n; i++) {
      data[i * 3] = rgba[i * 4];
      data[i * 3 + 1] = rgba[i * 4 + 1];
      data[i * 3 + 2] = rgba[i * 4 + 2];
    }
  }
  return { width, height, channels, data, metadata: info.metadata };
}

/**
 * Area-average resize of a gain map (downscale only; the target is clamped to the
 * source size). Works on the encoded values, as libultrahdr does.
 */
export function resizeGainMap(src: InternalGainMap, width: number, height: number): InternalGainMap {
  const tw = Math.max(1, Math.min(src.width, Math.round(width)));
  const th = Math.max(1, Math.min(src.height, Math.round(height)));
  if (tw === src.width && th === src.height) return src;
  const ch = src.channels;
  const tmp = new Float32Array(tw * src.height * ch);
  const hx = contributions(src.width, tw);
  for (let y = 0; y < src.height; y++) {
    const row = y * src.width * ch;
    for (let x = 0; x < tw; x++) {
      for (let c = 0; c < ch; c++) {
        let acc = 0;
        for (let k = hx.start[x]; k < hx.start[x + 1]; k++) acc += src.data[row + hx.index[k] * ch + c] * hx.weight[k];
        tmp[(y * tw + x) * ch + c] = acc;
      }
    }
  }
  const out = new Uint8Array(tw * th * ch);
  const hy = contributions(src.height, th);
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      for (let c = 0; c < ch; c++) {
        let acc = 0;
        for (let k = hy.start[y]; k < hy.start[y + 1]; k++) acc += tmp[(hy.index[k] * tw + x) * ch + c] * hy.weight[k];
        out[(y * tw + x) * ch + c] = Math.round(acc);
      }
    }
  }
  return { ...src, width: tw, height: th, data: out };
}

/** Box-filter taps for each output sample (fractional coverage, weights sum to 1). */
function contributions(srcLen: number, dstLen: number) {
  const scale = srcLen / dstLen;
  const start = new Int32Array(dstLen + 1);
  const index: number[] = [];
  const weight: number[] = [];
  for (let i = 0; i < dstLen; i++) {
    start[i] = index.length;
    const a = i * scale;
    const b = Math.min(srcLen, (i + 1) * scale);
    for (let s = Math.floor(a); s < Math.ceil(b); s++) {
      const w = Math.min(b, s + 1) - Math.max(a, s);
      if (w > 1e-6) {
        index.push(s);
        weight.push(w / (b - a));
      }
    }
  }
  start[dstLen] = index.length;
  return { start, index: Int32Array.from(index), weight: Float32Array.from(weight) };
}
