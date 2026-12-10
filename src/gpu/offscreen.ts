// Offscreen renders for export: same shader as the screen, raw readback into a
// Display P3 2D canvas (or bytes for the gain map).
/* eslint-disable @typescript-eslint/no-explicit-any */
import { createCanvas, get2d, workingColorSpace } from '../editor/canvas';
import type { EditState } from '../editor/editState';
import type { InternalGainMap } from '../hdr/gainmap';
import type { FieldLayers } from '../warp/engine';
import { lUnits } from '../warp/field';
import { hairUniform } from '../hair/uniform';
import { createFieldTexture, destroyMasks, getCore, makeBindGroup, pipelineFor, readTexture, UNIFORM_BYTES, uploadCanvas, uploadMasks, writeUniforms, type Core, type DrawParams, type MaskData, type MaskTextures } from './core';
import { GPU_BUF, GPU_TEX, getGpu } from './device';

export function hasWarp(layers: FieldLayers): boolean {
  return layers.some((f) => !!f);
}

interface Job {
  core: Core;
  out: any;
  destroy: any[];
}

/** Render `image` (texture) through the pipeline into a new rgba8unorm texture. */
function renderTo(
  core: Core,
  image: any,
  w: number,
  h: number,
  layers: FieldLayers,
  params: Omit<DrawParams, 'a' | 'bx' | 'by' | 'lod' | 'wl' | 'hl' | 'layers' | 'clearOutside' | 'toSrgb' | 'gain'>,
  masks: MaskTextures | null = null,
): Job {
  const { device } = core;
  const T = GPU_TEX();
  const B = GPU_BUF();
  const destroy: any[] = [];
  const fields = layers.map((f) => (f ? createFieldTexture(core, f) : null));
  for (const f of fields) if (f) destroy.push(f);
  const uniform = device.createBuffer({ size: UNIFORM_BYTES, usage: B.UNIFORM | B.COPY_DST });
  destroy.push(uniform);
  const out = device.createTexture({ size: [w, h], format: 'rgba8unorm', usage: T.RENDER_ATTACHMENT | T.COPY_SRC });
  destroy.push(out);
  const L = Math.max(w, h);
  const { wl, hl } = lUnits(w, h);
  const u = writeUniforms(new Float32Array(UNIFORM_BYTES / 4), {
    ...params,
    a: 1 / L,
    bx: 0,
    by: 0,
    lod: 0,
    wl,
    hl,
    layers: layers.map((f) => (f ? f.n : 0)) as [number, number, number, number],
    clearOutside: false,
    toSrgb: false,
    gain: null,
  });
  device.queue.writeBuffer(uniform, 0, u);
  const enc = device.createCommandEncoder();
  const pass = enc.beginRenderPass({ colorAttachments: [{ view: out.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] });
  pass.setPipeline(pipelineFor(core, 'rgba8unorm'));
  pass.setBindGroup(0, makeBindGroup(core, uniform, image, null, fields, masks));
  pass.draw(3);
  pass.end();
  device.queue.submit([enc.finish()]);
  return { core, out, destroy };
}

/**
 * Render `source` (working colour space, export size) with the edit and warp layers.
 * `source` is freed right after upload when `freeSource` is set (saves memory on iPhone).
 * `masks` (the photo's person layer) is needed for hair edits. `maskView`: debug views (tests).
 */
export async function renderEdited(source: HTMLCanvasElement, edit: EditState, layers: FieldLayers, freeSource = false, masks: MaskData | null = null, maskView = 0): Promise<HTMLCanvasElement> {
  const { device, maxTexture } = await getGpu();
  const w = source.width;
  const h = source.height;
  if (w > maxTexture || h > maxTexture) throw new Error(`Image exceeds GPU texture limit (${maxTexture}px)`);
  const core = getCore(device);
  const image = uploadCanvas(core, source, false);
  if (freeSource) source.width = source.height = 0;
  const hair = masks ? hairUniform(edit.hair, masks.hairModel) : null;
  const mk = hair && masks ? uploadMasks(core, masks) : null;
  const job = renderTo(core, image, w, h, layers, { adjust: edit.adjust, passthrough: false, hair, maskView: mk ? maskView : 0 }, mk);
  job.destroy.push(image);
  if (mk) job.destroy.push({ destroy: () => destroyMasks(mk) });
  try {
    const cs = workingColorSpace();
    const out = createCanvas(w, h);
    const ctx = get2d(out, cs);
    let band: ImageData | null = null;
    await readTexture(core, job.out, w, h, (y, rows, rgba) => {
      if (!band || band.height < rows) band = new ImageData(w, rows, { colorSpace: cs });
      band.data.set(rgba);
      ctx.putImageData(band, 0, y, 0, 0, w, rows);
    });
    return out;
  } finally {
    for (const d of job.destroy) d.destroy();
  }
}

/**
 * Warp a gain map (already at its export size) with the same field layers. Hair volume
 * also needs the edit and the person layer (moved hair takes its own gain).
 */
export async function warpGainMap(gm: InternalGainMap, layers: FieldLayers, edit: EditState | null = null, masks: MaskData | null = null): Promise<InternalGainMap> {
  if (!hasWarp(layers)) return gm;
  const { device } = await getGpu();
  const core = getCore(device);
  const { width: w, height: h, channels } = gm;
  // Pack into RGBA for the image slot (passthrough keeps the encoded values).
  const T = GPU_TEX();
  const image = device.createTexture({ size: [w, h], format: 'rgba8unorm', usage: T.TEXTURE_BINDING | T.COPY_DST });
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0, n = w * h; i < n; i++) {
    if (channels === 1) rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = gm.data[i];
    else {
      rgba[i * 4] = gm.data[i * 3];
      rgba[i * 4 + 1] = gm.data[i * 3 + 1];
      rgba[i * 4 + 2] = gm.data[i * 3 + 2];
    }
    rgba[i * 4 + 3] = 255;
  }
  device.queue.writeTexture({ texture: image }, rgba, { bytesPerRow: w * 4 }, [w, h]);
  const hair = layers[3] && edit && masks ? hairUniform(edit.hair, masks.hairModel) : null;
  const mk = hair && masks ? uploadMasks(core, masks) : null;
  const job = renderTo(core, image, w, h, layers, { adjust: null, passthrough: true, hair }, mk);
  job.destroy.push(image);
  if (mk) job.destroy.push({ destroy: () => destroyMasks(mk) });
  try {
    const data = new Uint8Array(w * h * channels);
    await readTexture(core, job.out, w, h, (y, rows, px) => {
      const base = y * w;
      for (let i = 0, n = rows * w; i < n; i++) {
        if (channels === 1) data[base + i] = px[i * 4];
        else {
          data[(base + i) * 3] = px[i * 4];
          data[(base + i) * 3 + 1] = px[i * 4 + 1];
          data[(base + i) * 3 + 2] = px[i * 4 + 2];
        }
      }
    });
    return { ...gm, data };
  } finally {
    for (const d of job.destroy) d.destroy();
  }
}
