// Gain-map metadata: one internal model (ISO 21496-1, log2 units) plus readers/writers
// for ISO binary, Adobe hdrgm XMP and Apple's legacy headroom.
import { ByteWriter, s32, u16, u32 } from './bytes';

/** ISO 21496-1 model. Per-channel arrays have length 1 (luminance map) or 3 (RGB map). */
export interface GainMapMetadata {
  gainMapMin: number[]; // log2
  gainMapMax: number[]; // log2
  gamma: number[];
  baseOffset: number[];
  alternateOffset: number[];
  baseHdrHeadroom: number; // log2
  alternateHdrHeadroom: number; // log2
  useBaseColorSpace: boolean;
  backwardDirection: boolean; // true = base image is HDR
}

const FLAG_MULTICHANNEL = 0x80;
const FLAG_USE_BASE_CS = 0x40;
const FLAG_COMMON_DENOMINATOR = 0x08;
const FLAG_BACKWARD = 0x04;

/**
 * Parse ISO 21496-1 metadata starting at minimum_version. A 4-byte version-only
 * block (as in the primary image of a JPEG) returns null.
 */
export function parseIsoMetadata(b: Uint8Array): GainMapMetadata | null {
  if (b.length < 5) return null;
  if (u16(b, 0) !== 0) return null; // minimum_version we understand
  const flags = b[4];
  const channels = flags & FLAG_MULTICHANNEL ? 3 : 1;
  let p = 5;
  const need = (n: number) => {
    if (p + n > b.length) throw new Error('short ISO gain-map metadata');
  };
  const m: GainMapMetadata = {
    gainMapMin: [],
    gainMapMax: [],
    gamma: [],
    baseOffset: [],
    alternateOffset: [],
    baseHdrHeadroom: 0,
    alternateHdrHeadroom: 0,
    useBaseColorSpace: (flags & FLAG_USE_BASE_CS) !== 0,
    backwardDirection: (flags & FLAG_BACKWARD) !== 0,
  };
  try {
    if (flags & FLAG_COMMON_DENOMINATOR) {
      need(12 + channels * 20);
      const d = u32(b, p);
      p += 4;
      if (!d) return null;
      const un = () => (p += 4, u32(b, p - 4) / d);
      const sn = () => (p += 4, s32(b, p - 4) / d);
      m.baseHdrHeadroom = un();
      m.alternateHdrHeadroom = un();
      for (let c = 0; c < channels; c++) {
        m.gainMapMin.push(sn());
        m.gainMapMax.push(sn());
        m.gamma.push(un());
        m.baseOffset.push(sn());
        m.alternateOffset.push(sn());
      }
    } else {
      need(16 + channels * 40);
      const uf = () => {
        const n = u32(b, p);
        const d = u32(b, p + 4);
        p += 8;
        if (!d) throw new Error('zero denominator');
        return n / d;
      };
      const sf = () => {
        const n = s32(b, p);
        const d = u32(b, p + 4);
        p += 8;
        if (!d) throw new Error('zero denominator');
        return n / d;
      };
      m.baseHdrHeadroom = uf();
      m.alternateHdrHeadroom = uf();
      for (let c = 0; c < channels; c++) {
        m.gainMapMin.push(sf());
        m.gainMapMax.push(sf());
        m.gamma.push(uf());
        m.baseOffset.push(sf());
        m.alternateOffset.push(sf());
      }
    }
  } catch {
    return null;
  }
  return m;
}

const DEN = 1 << 20;
const frac = (x: number) => (Number.isInteger(x) ? { n: x, d: 1 } : { n: Math.round(x * DEN), d: DEN });

/** Encode metadata (no common denominator), starting at minimum_version. */
export function encodeIsoMetadata(m: GainMapMetadata): Uint8Array {
  const channels = m.gainMapMin.length === 3 ? 3 : 1;
  const w = new ByteWriter().u16(0).u16(0);
  w.u8((channels === 3 ? FLAG_MULTICHANNEL : 0) | (m.useBaseColorSpace ? FLAG_USE_BASE_CS : 0) | (m.backwardDirection ? FLAG_BACKWARD : 0));
  const uf = (x: number) => {
    const f = frac(Math.max(0, x));
    w.u32(f.n).u32(f.d);
  };
  const sf = (x: number) => {
    const f = frac(x);
    w.s32(f.n).u32(f.d);
  };
  uf(m.baseHdrHeadroom);
  uf(m.alternateHdrHeadroom);
  for (let c = 0; c < channels; c++) {
    sf(m.gainMapMin[c]);
    sf(m.gainMapMax[c]);
    uf(m.gamma[c]);
    sf(m.baseOffset[c]);
    sf(m.alternateOffset[c]);
  }
  return w.toBytes();
}

/** Version-only block for the primary image's ISO APP2. */
export const ISO_VERSION_ONLY = new Uint8Array([0, 0, 0, 0]);

// ---- Adobe hdrgm XMP ----

const HDRGM = 'http://ns.adobe.com/hdr-gain-map/1.0/';

/** Values of an hdrgm property, as an attribute, a simple element or an rdf:Seq. */
function xmpValues(xmp: string, name: string): number[] | null {
  const attr = new RegExp(`hdrgm:${name}\\s*=\\s*["']([^"']*)["']`).exec(xmp);
  if (attr) return [Number(attr[1])];
  const el = new RegExp(`<hdrgm:${name}>([\\s\\S]*?)</hdrgm:${name}>`).exec(xmp);
  if (!el) return null;
  const lis = [...el[1].matchAll(/<rdf:li>([^<]*)<\/rdf:li>/g)].map((x) => Number(x[1]));
  return lis.length ? lis : [Number(el[1])];
}

function xmpString(xmp: string, name: string): string | null {
  const attr = new RegExp(`hdrgm:${name}\\s*=\\s*["']([^"']*)["']`).exec(xmp);
  if (attr) return attr[1];
  const el = new RegExp(`<hdrgm:${name}>([^<]*)</hdrgm:${name}>`).exec(xmp);
  return el ? el[1] : null;
}

/** Parse the gain-map image's hdrgm XMP. Null when GainMapMax is absent (e.g. the primary's XMP). */
export function parseHdrgmXmp(xmp: string): GainMapMetadata | null {
  if (!xmp.includes(HDRGM)) return null;
  const max = xmpValues(xmp, 'GainMapMax');
  const capMax = xmpValues(xmp, 'HDRCapacityMax');
  if (!max || !capMax) return null;
  const channels = max.length === 3 ? 3 : 1;
  const per = (name: string, dflt: number) => {
    const v = xmpValues(xmp, name) ?? [dflt];
    return Array.from({ length: channels }, (_, i) => v[Math.min(i, v.length - 1)]);
  };
  const capMin = xmpValues(xmp, 'HDRCapacityMin')?.[0] ?? 0;
  const backward = (xmpString(xmp, 'BaseRenditionIsHDR') ?? 'False').toLowerCase() === 'true';
  const m: GainMapMetadata = {
    gainMapMin: per('GainMapMin', 0),
    gainMapMax: per('GainMapMax', 0),
    gamma: per('Gamma', 1),
    baseOffset: per('OffsetSDR', 1 / 64),
    alternateOffset: per('OffsetHDR', 1 / 64),
    baseHdrHeadroom: backward ? capMax[0] : capMin,
    alternateHdrHeadroom: backward ? capMin : capMax[0],
    useBaseColorSpace: true,
    backwardDirection: backward,
  };
  if (backward) [m.baseOffset, m.alternateOffset] = [m.alternateOffset, m.baseOffset];
  const all = [...m.gainMapMin, ...m.gainMapMax, ...m.gamma, m.baseHdrHeadroom, m.alternateHdrHeadroom];
  return all.every(Number.isFinite) ? m : null;
}

const num = (x: number) => String(Math.round(x * 1e6) / 1e6);

const XMP_HEAD =
  '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>\n' +
  '<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Adobe XMP Core 5.1.2">\n' +
  ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n';
const XMP_TAIL = ' </rdf:RDF>\n</x:xmpmeta>\n<?xpacket end="w"?>';

/** Primary image XMP: hdrgm version plus the Google container directory (gain-map length). */
export function buildPrimaryXmp(gainMapLength: number): string {
  return (
    XMP_HEAD +
    '  <rdf:Description rdf:about=""\n' +
    '    xmlns:Container="http://ns.google.com/photos/1.0/container/"\n' +
    '    xmlns:Item="http://ns.google.com/photos/1.0/container/item/"\n' +
    `    xmlns:hdrgm="${HDRGM}"\n` +
    '    hdrgm:Version="1.0">\n' +
    '   <Container:Directory>\n' +
    '    <rdf:Seq>\n' +
    '     <rdf:li rdf:parseType="Resource">\n' +
    '      <Container:Item Item:Semantic="Primary" Item:Mime="image/jpeg"/>\n' +
    '     </rdf:li>\n' +
    '     <rdf:li rdf:parseType="Resource">\n' +
    `      <Container:Item Item:Semantic="GainMap" Item:Mime="image/jpeg" Item:Length="${gainMapLength}"/>\n` +
    '     </rdf:li>\n' +
    '    </rdf:Seq>\n' +
    '   </Container:Directory>\n' +
    '  </rdf:Description>\n' +
    XMP_TAIL
  );
}

/** Gain-map image XMP with the hdrgm parameters (Adobe Gain Map 1.0). */
export function buildGainMapXmp(m: GainMapMetadata): string {
  const backward = m.backwardDirection;
  const capMin = backward ? m.alternateHdrHeadroom : m.baseHdrHeadroom;
  const capMax = backward ? m.baseHdrHeadroom : m.alternateHdrHeadroom;
  const sdrOff = backward ? m.alternateOffset : m.baseOffset;
  const hdrOff = backward ? m.baseOffset : m.alternateOffset;
  const single = m.gainMapMin.length === 1;
  const attrs: string[] = [];
  const elems: string[] = [];
  const put = (name: string, v: number[]) => {
    if (single) attrs.push(`    hdrgm:${name}="${num(v[0])}"`);
    else elems.push(`   <hdrgm:${name}><rdf:Seq>${v.map((x) => `<rdf:li>${num(x)}</rdf:li>`).join('')}</rdf:Seq></hdrgm:${name}>`);
  };
  put('GainMapMin', m.gainMapMin);
  put('GainMapMax', m.gainMapMax);
  put('Gamma', m.gamma);
  put('OffsetSDR', sdrOff);
  put('OffsetHDR', hdrOff);
  return (
    XMP_HEAD +
    `  <rdf:Description rdf:about="" xmlns:hdrgm="${HDRGM}"\n` +
    '    hdrgm:Version="1.0"\n' +
    (attrs.length ? attrs.join('\n') + '\n' : '') +
    `    hdrgm:HDRCapacityMin="${num(capMin)}"\n` +
    `    hdrgm:HDRCapacityMax="${num(capMax)}"\n` +
    `    hdrgm:BaseRenditionIsHDR="${backward ? 'True' : 'False'}"` +
    (elems.length ? `>\n${elems.join('\n')}\n  </rdf:Description>\n` : '/>\n') +
    XMP_TAIL
  );
}

// ---- Apple legacy (iPhone 12-14 HDR photos) ----

/** Headroom (linear) from MakerNote tags 33 and 48, per Apple's published formula. */
export function appleHeadroom(m33: number, m48: number): number {
  let stops: number;
  if (m33 < 1) stops = m48 <= 0.01 ? -20 * m48 + 1.8 : -0.101 * m48 + 1.601;
  else stops = m48 <= 0.01 ? -70 * m48 + 3 : -0.303 * m48 + 2.303;
  return 2 ** Math.max(stops, 0);
}

/** Apple gain-map XMP: version (required) and, in newer files, the headroom itself. */
export function parseAppleGainMapXmp(xmp: string): { version: number; headroom: number | null } | null {
  if (!xmp.includes('http://ns.apple.com/HDRGainMap/1.0/')) return null;
  const read = (name: string) => {
    const el = new RegExp(`HDRGainMap:${name}(?:>|\\s*=\\s*["'])\\s*([0-9.eE+-]+)`).exec(xmp);
    return el ? Number(el[1]) : null;
  };
  const version = read('HDRGainMapVersion');
  if (version === null) return null;
  return { version, headroom: read('HDRGainMapHeadroom') };
}

/** Rec. 709 inverse OETF (Apple stores its gain map with this transfer). */
export function rec709ToLinear(v: number): number {
  return v < 0.081 ? v / 4.5 : ((v + 0.099) / 1.099) ** (1 / 0.45);
}

/**
 * Internal form for an Apple map: 8-bit log2 gain over [0, log2(headroom)], gamma 1,
 * zero offsets, so HDR = SDR × 2^gain exactly as Apple's ratio 1 + (H − 1)·g.
 */
export function appleToIsoMetadata(headroom: number): GainMapMetadata {
  const stops = Math.log2(Math.max(headroom, 1.0001));
  return {
    gainMapMin: [0],
    gainMapMax: [stops],
    gamma: [1],
    baseOffset: [0],
    alternateOffset: [0],
    baseHdrHeadroom: 0,
    alternateHdrHeadroom: stops,
    useBaseColorSpace: true,
    backwardDirection: false,
  };
}

/** 256-entry lookup: Apple 8-bit gain value -> 8-bit log2 code for appleToIsoMetadata(headroom). */
export function appleToLog2Lut(headroom: number): Uint8Array {
  const stops = Math.log2(Math.max(headroom, 1.0001));
  const lut = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    const ratio = 1 + (headroom - 1) * rec709ToLinear(i / 255);
    lut[i] = Math.max(0, Math.min(255, Math.round((Math.log2(ratio) / stops) * 255)));
  }
  return lut;
}
