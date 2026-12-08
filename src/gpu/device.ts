// Shared WebGPU device: one per app, used by the on-screen display and by exports.
// Loosely typed on purpose: WebGPU typings differ between TypeScript lib versions.
/* eslint-disable @typescript-eslint/no-explicit-any */

export interface Gpu {
  device: any;
  /** Largest texture side we may use (Apple GPUs: 16384). */
  maxTexture: number;
}

let current: Promise<Gpu> | null = null;
let currentDevice: any = null;
const lostListeners = new Set<(reason: string) => void>();

export const GPU_TEX = () => (globalThis as any).GPUTextureUsage;
export const GPU_BUF = () => (globalThis as any).GPUBufferUsage;
export const GPU_MAP = () => (globalThis as any).GPUMapMode;

export function gpuSupported(): boolean {
  return 'gpu' in navigator;
}

async function create(): Promise<Gpu> {
  const gpu = (navigator as any).gpu;
  if (!gpu) throw new Error('webgpu-unavailable');
  const adapter = await gpu.requestAdapter();
  if (!adapter) throw new Error('webgpu-no-adapter');
  const maxTexture = Math.min(16384, adapter.limits.maxTextureDimension2D);
  const device = await adapter.requestDevice({ requiredLimits: { maxTextureDimension2D: maxTexture } });
  currentDevice = device;
  device.lost.then((info: any) => {
    if (currentDevice === device) {
      currentDevice = null;
      current = null;
    }
    console.warn('[gpu] device lost:', info?.reason, info?.message);
    if (info?.reason === 'destroyed') return; // the shared device is never destroyed on purpose
    for (const l of lostListeners) l(info?.message || 'device lost');
  });
  device.addEventListener?.('uncapturederror', (e: any) => console.error('[gpu] error:', e.error?.message ?? e));
  console.info(`[gpu] device ready (max texture ${maxTexture})`);
  return { device, maxTexture };
}

/** The shared device, created on first use and again after a loss. */
export function getGpu(): Promise<Gpu> {
  if (!current) {
    current = create().catch((err) => {
      current = null;
      throw err;
    });
  }
  return current;
}

export function onGpuLost(cb: (reason: string) => void): () => void {
  lostListeners.add(cb);
  return () => lostListeners.delete(cb);
}

let p3Probe: boolean | null = null;

/**
 * Does a display-p3 WebGPU canvas show P3 numbers as P3? Clears a tiny canvas to
 * P3 (204, 51, 51) and reads it back through a P3 2D canvas (the same colour
 * management the screen uses). Test hook: localStorage be.forceSrgbBuffer = 1.
 */
export function gpuCanvasP3(device: any): boolean {
  if (p3Probe !== null) return p3Probe;
  try {
    if (localStorage.getItem('be.forceSrgbBuffer') === '1') return (p3Probe = false);
  } catch {
    /* private mode */
  }
  p3Probe = true; // on any probe failure assume the spec behaviour
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 2;
    const ctx = c.getContext('webgpu') as any;
    ctx.configure({ device, format: 'rgba16float', colorSpace: 'display-p3', alphaMode: 'opaque' });
    const enc = device.createCommandEncoder();
    const pass = enc.beginRenderPass({
      colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0.8, 0.2, 0.2, 1] }],
    });
    pass.end();
    device.queue.submit([enc.finish()]);
    const d = document.createElement('canvas');
    d.width = d.height = 2;
    const d2 = d.getContext('2d', { colorSpace: 'display-p3', willReadFrequently: true })!;
    d2.drawImage(c, 0, 0);
    const px = d2.getImageData(0, 0, 1, 1, { colorSpace: 'display-p3' }).data;
    // An unreadable canvas (alpha 0) says nothing: keep the spec behaviour.
    if (px[3] > 0) p3Probe = Math.abs(px[0] - 204) <= 3 && Math.abs(px[1] - 51) <= 3 && Math.abs(px[2] - 51) <= 3;
    console.info(`[color] WebGPU P3 canvas ${px[3] === 0 ? 'unreadable (assumed honoured)' : p3Probe ? 'honoured' : 'NOT honoured: converting to sRGB in the shader'}`, [px[0], px[1], px[2], px[3]]);
    ctx.unconfigure?.();
    c.width = c.height = d.width = d.height = 0;
  } catch (err) {
    console.warn('[color] WebGPU colour probe failed', err);
  }
  return p3Probe;
}
