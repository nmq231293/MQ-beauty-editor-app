// HDR display test chart, built in the browser with our own writer.
// SDR: four equal white squares. HDR: the squares are 1×, 2×, 4× and 8× SDR white,
// so a viewer that applies the gain map shows squares 2–4 brighter.
import { encodeInWorker } from '../editor/exporter';
import type { GainMapMetadata } from './metadata';
import { assembleGainMapJpeg, type GainMapWriteOptions } from './writer';

const W = 1200;
const H = 800;
const STOPS = [0, 1, 2, 3];
const square = (i: number) => ({ x: 60 + i * 280, y: 200, size: 240 });

export const CHART_METADATA: GainMapMetadata = {
  gainMapMin: [0],
  gainMapMax: [3],
  gamma: [1],
  baseOffset: [0],
  alternateOffset: [0],
  baseHdrHeadroom: 0,
  alternateHdrHeadroom: 3,
  useBaseColorSpace: true,
  backwardDirection: false,
};

function toBlob(c: HTMLCanvasElement, type: string, q: number): Promise<Blob> {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), type, q));
}

async function primaryJpeg(): Promise<Uint8Array> {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d', { colorSpace: 'srgb' })!;
  ctx.fillStyle = 'rgb(46,46,46)';
  ctx.fillRect(0, 0, W, H);
  ctx.font = 'bold 44px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  STOPS.forEach((s, i) => {
    const q = square(i);
    ctx.fillStyle = '#fff';
    ctx.fillRect(q.x, q.y, q.size, q.size);
    ctx.fillStyle = 'rgb(220,220,220)';
    ctx.fillText(`${2 ** s}x`, q.x + q.size / 2, q.y + q.size + 60);
  });
  const bytes = new Uint8Array(await (await toBlob(c, 'image/jpeg', 0.95)).arrayBuffer());
  c.width = c.height = 0;
  return bytes;
}

function gainMapPixels(): ImageData {
  const w = W / 2;
  const h = H / 2;
  const img = new ImageData(w, h);
  const d = img.data;
  for (let i = 3; i < d.length; i += 4) d[i] = 255;
  STOPS.forEach((s, i) => {
    const q = square(i);
    const v = Math.round((s / 3) * 255);
    for (let y = q.y / 2; y <= (q.y + q.size) / 2; y++) {
      for (let x = q.x / 2; x <= (q.x + q.size) / 2; x++) {
        const o = (y * w + x) * 4;
        d[o] = d[o + 1] = d[o + 2] = v;
      }
    }
  });
  return img;
}

/** Build the chart as a gain-map JPEG with the given metadata variants. */
export async function buildChart(opts: GainMapWriteOptions): Promise<File> {
  const [primary, gm] = await Promise.all([primaryJpeg(), encodeInWorker('jpeg-gray', 95, gainMapPixels())]);
  const bytes = assembleGainMapJpeg(primary, new Uint8Array(gm), CHART_METADATA, opts);
  const tag = opts.iso && opts.xmp ? 'iso-xmp' : opts.iso ? 'iso' : 'xmp';
  return new File([bytes as BlobPart], `hdr-test-ours-${tag}.jpg`, { type: 'image/jpeg' });
}
