// Minimal HEIF (ISO/IEC 23008-12) reader: items, references, properties and locations.
// Enough to find gain-map items and to patch or rebuild a file around one of them.
import { ascii, ByteWriter, concat, cstring, u16, u32, uint } from './bytes';

export interface Box {
  type: string;
  start: number; // first byte of the box header
  body: number; // first byte after the header
  end: number;
}

export interface HeifItem {
  id: number;
  type: string;
  hidden: boolean;
  /** Absolute offset of the infe box's 24-bit flags (hidden = bit 0). */
  flagsOffset: number;
}

export interface HeifRef {
  type: string;
  /** Absolute offset of the reference box's 4-character type. */
  typeOffset: number;
  from: number;
  to: number[];
}

export interface PropAssoc {
  index: number; // 1-based into ipco
  essential: boolean;
}

export interface HeifExtent {
  offset: number; // absolute file offset (construction method 0) or idat-relative (1)
  length: number;
}

export interface HeifLocation {
  method: number; // 0 = file, 1 = idat
  extents: HeifExtent[];
}

export interface Heif {
  brands: string[];
  primaryId: number;
  /** Absolute offset and size (2 or 4) of the item_ID field inside pitm. */
  pitmField: { offset: number; size: number };
  items: Map<number, HeifItem>;
  refs: HeifRef[];
  /** ipco children in order (ipma indices are 1-based into this list). */
  propBoxes: Box[];
  assoc: Map<number, PropAssoc[]>;
  locations: Map<number, HeifLocation>;
  idat: Box | null;
}

export interface ItemProps {
  width?: number;
  height?: number;
  /** irot angle in units of 90° anticlockwise. */
  irot?: number;
  /** imir axis: 0 = vertical axis (left-right flip), 1 = horizontal axis (top-bottom flip). */
  imir?: number;
  auxType?: string;
  hasColr?: boolean;
}

export function* boxes(b: Uint8Array, from: number, to: number): Generator<Box> {
  let o = from;
  while (o + 8 <= to) {
    let size = u32(b, o);
    const type = ascii(b, o + 4, o + 8);
    let header = 8;
    if (size === 1) {
      size = uint(b, o + 8, 8);
      header = 16;
    } else if (size === 0) {
      size = to - o;
    }
    if (size < header || o + size > to) return; // truncated or corrupt
    yield { type, start: o, body: o + header, end: o + size };
    o += size;
  }
}

function child(b: Uint8Array, parent: Box, type: string, skip = 0): Box | null {
  for (const bx of boxes(b, parent.body + skip, parent.end)) if (bx.type === type) return bx;
  return null;
}

export function parseHeif(b: Uint8Array): Heif | null {
  let ftyp: Box | null = null;
  let meta: Box | null = null;
  for (const bx of boxes(b, 0, b.length)) {
    if (bx.type === 'ftyp') ftyp = bx;
    else if (bx.type === 'meta') {
      meta = bx;
      break;
    }
  }
  if (!ftyp || !meta) return null;

  const brands = [ascii(b, ftyp.body, ftyp.body + 4)];
  for (let o = ftyp.body + 8; o + 4 <= ftyp.end; o += 4) brands.push(ascii(b, o, o + 4));

  const h: Heif = {
    brands,
    primaryId: 0,
    pitmField: { offset: 0, size: 2 },
    items: new Map(),
    refs: [],
    propBoxes: [],
    assoc: new Map(),
    locations: new Map(),
    idat: null,
  };

  // meta is a FullBox: 4 bytes of version/flags before its children.
  for (const bx of boxes(b, meta.body + 4, meta.end)) {
    const v = b[bx.body];
    const p = bx.body + 4; // payload after FullBox header
    switch (bx.type) {
      case 'pitm': {
        const size = v === 0 ? 2 : 4;
        h.primaryId = uint(b, p, size);
        h.pitmField = { offset: p, size };
        break;
      }
      case 'iinf': {
        const first = p + (v === 0 ? 2 : 4);
        for (const infe of boxes(b, first, bx.end)) {
          if (infe.type !== 'infe') continue;
          const iv = b[infe.body];
          if (iv < 2) continue; // v0/v1 (no item_type) are not used for images
          const flags = (b[infe.body + 1] << 16) | (b[infe.body + 2] << 8) | b[infe.body + 3];
          const idSize = iv === 2 ? 2 : 4;
          const q = infe.body + 4;
          const id = uint(b, q, idSize);
          const type = ascii(b, q + idSize + 2, q + idSize + 6);
          h.items.set(id, { id, type, hidden: (flags & 1) === 1, flagsOffset: infe.body + 1 });
        }
        break;
      }
      case 'iref': {
        const idSize = v === 0 ? 2 : 4;
        for (const r of boxes(b, p, bx.end)) {
          let q = r.body;
          const from = uint(b, q, idSize);
          q += idSize;
          const n = u16(b, q);
          q += 2;
          const to: number[] = [];
          for (let i = 0; i < n; i++, q += idSize) to.push(uint(b, q, idSize));
          h.refs.push({ type: r.type, typeOffset: r.start + 4, from, to });
        }
        break;
      }
      case 'iprp': {
        const ipco = child(b, bx, 'ipco');
        if (ipco) h.propBoxes = [...boxes(b, ipco.body, ipco.end)];
        for (const ipma of boxes(b, bx.body, bx.end)) {
          if (ipma.type !== 'ipma') continue;
          const mv = b[ipma.body];
          const wide = (b[ipma.body + 3] & 1) === 1;
          let q = ipma.body + 4;
          const count = u32(b, q);
          q += 4;
          for (let i = 0; i < count; i++) {
            const id = mv < 1 ? u16(b, q) : u32(b, q);
            q += mv < 1 ? 2 : 4;
            const n = b[q++];
            const list: PropAssoc[] = [];
            for (let j = 0; j < n; j++) {
              if (wide) {
                const x = u16(b, q);
                q += 2;
                list.push({ essential: (x & 0x8000) !== 0, index: x & 0x7fff });
              } else {
                const x = b[q++];
                list.push({ essential: (x & 0x80) !== 0, index: x & 0x7f });
              }
            }
            h.assoc.set(id, [...(h.assoc.get(id) ?? []), ...list]);
          }
        }
        break;
      }
      case 'iloc': {
        const offSize = b[p] >> 4;
        const lenSize = b[p] & 15;
        const baseSize = b[p + 1] >> 4;
        const idxSize = v === 1 || v === 2 ? b[p + 1] & 15 : 0;
        let q = p + 2;
        const count = v < 2 ? u16(b, q) : u32(b, q);
        q += v < 2 ? 2 : 4;
        for (let i = 0; i < count; i++) {
          const id = v < 2 ? u16(b, q) : u32(b, q);
          q += v < 2 ? 2 : 4;
          let method = 0;
          if (v === 1 || v === 2) {
            method = u16(b, q) & 15;
            q += 2;
          }
          q += 2; // data_reference_index
          const base = uint(b, q, baseSize);
          q += baseSize;
          const n = u16(b, q);
          q += 2;
          const extents: HeifExtent[] = [];
          for (let j = 0; j < n; j++) {
            q += idxSize;
            const off = uint(b, q, offSize);
            q += offSize;
            const len = uint(b, q, lenSize);
            q += lenSize;
            extents.push({ offset: base + off, length: len });
          }
          h.locations.set(id, { method, extents });
        }
        break;
      }
      case 'idat':
        h.idat = bx;
        break;
    }
  }
  return h.primaryId ? h : null;
}

export function itemProps(b: Uint8Array, h: Heif, id: number): ItemProps {
  const out: ItemProps = {};
  for (const a of h.assoc.get(id) ?? []) {
    const bx = h.propBoxes[a.index - 1];
    if (!bx) continue;
    switch (bx.type) {
      case 'ispe':
        out.width = u32(b, bx.body + 4);
        out.height = u32(b, bx.body + 8);
        break;
      case 'irot':
        out.irot = b[bx.body] & 3;
        break;
      case 'imir':
        out.imir = b[bx.body] & 1;
        break;
      case 'auxC':
        out.auxType = cstring(b, bx.body + 4, bx.end);
        break;
      case 'colr':
        out.hasColr = true;
        break;
    }
  }
  return out;
}

/** Concatenated item payload, or null if the item has no location or points outside the file. */
export function itemData(b: Uint8Array, h: Heif, id: number): Uint8Array | null {
  const loc = h.locations.get(id);
  if (!loc) return null;
  const base = loc.method === 1 ? h.idat?.body ?? -1 : 0;
  if (base < 0 || loc.method > 1) return null;
  const parts: Uint8Array[] = [];
  for (const e of loc.extents) {
    const start = base + e.offset;
    if (start + e.length > b.length) return null;
    parts.push(b.subarray(start, start + e.length));
  }
  return parts.length === 1 ? parts[0] : concat(parts);
}

export const refsFrom = (h: Heif, type: string, from: number): number[] =>
  h.refs.filter((r) => r.type === type && r.from === from).flatMap((r) => r.to);

export const refsTo = (h: Heif, type: string, to: number): number[] =>
  h.refs.filter((r) => r.type === type && r.to.includes(to)).map((r) => r.from);

/**
 * Build a minimal single-item HEIF whose primary image is `id` (coded item, not a grid).
 * Copies the item's codec configuration and transform properties.
 */
export function rebuildSingleItemHeif(b: Uint8Array, h: Heif, id: number): Uint8Array | null {
  const item = h.items.get(id);
  const data = itemData(b, h, id);
  if (!item || !data || item.type === 'grid') return null;

  const keep = ['hvcC', 'av1C', 'ispe', 'pixi', 'irot', 'imir', 'colr'];
  const props: { box: Uint8Array; essential: boolean }[] = [];
  for (const a of h.assoc.get(id) ?? []) {
    const bx = h.propBoxes[a.index - 1];
    if (bx && keep.includes(bx.type)) props.push({ box: b.subarray(bx.start, bx.end), essential: a.essential });
  }

  const box = (type: string, body: Uint8Array) => new ByteWriter().u32(8 + body.length).ascii(type).bytes(body).toBytes();
  const full = (type: string, version: number, body: Uint8Array) =>
    box(type, concat([new Uint8Array([version, 0, 0, 0]), body]));

  const ftyp = box('ftyp', new ByteWriter().ascii(item.type === 'av01' ? 'avif' : 'heic').u32(0).ascii('mif1').ascii(item.type === 'av01' ? 'avif' : 'heic').toBytes());
  const hdlr = full('hdlr', 0, new ByteWriter().u32(0).ascii('pict').u32(0).u32(0).u32(0).u8(0).toBytes());
  const pitm = full('pitm', 0, new ByteWriter().u16(1).toBytes());
  const infe = full('infe', 2, new ByteWriter().u16(1).u16(0).ascii(item.type).u8(0).toBytes());
  const iinf = full('iinf', 0, concat([new ByteWriter().u16(1).toBytes(), infe]));
  const ipco = box('ipco', concat(props.map((p) => p.box)));
  const ipmaBody = new ByteWriter().u32(1).u16(1).u8(props.length);
  props.forEach((p, i) => ipmaBody.u8((p.essential ? 0x80 : 0) | (i + 1)));
  const iprp = box('iprp', concat([ipco, full('ipma', 0, ipmaBody.toBytes())]));
  const ilocFor = (offset: number) =>
    full('iloc', 0, new ByteWriter().u8(0x44).u8(0x00).u16(1).u16(1).u16(0).u16(1).u32(offset).u32(data.length).toBytes());

  const metaFor = (offset: number) => full('meta', 0, concat([hdlr, pitm, ilocFor(offset), iinf, iprp]));
  const metaSize = metaFor(0).length;
  const dataOffset = ftyp.length + metaSize + 8;
  const meta = metaFor(dataOffset);
  const mdatHeader = new ByteWriter().u32(8 + data.length).ascii('mdat').toBytes();
  return concat([ftyp, meta, mdatHeader, data]);
}
