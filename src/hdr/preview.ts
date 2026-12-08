// Live HDR preview: a WebGPU canvas (rgba16float, display-p3, extended tone mapping)
// over the viewport. Each frame copies the WebGL2 SDR render into a texture and applies
// the photo's gain map (ISO 21496-1 maths), so highlights go above SDR white.
// Loosely typed on purpose: WebGPU typings differ between TypeScript lib versions.
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { InternalGainMap } from './gainmap';

export interface ViewState {
  /** CSS px per image px, and the image's top-left corner in the box (CSS px). */
  s: number;
  tx: number;
  ty: number;
  /** Box size in CSS px. */
  bw: number;
  bh: number;
}

export interface PreviewStats {
  frames: number;
  /** GPU time from submit to done: copy + gain pass. */
  medianMs: number;
  p90Ms: number;
  copyMedianMs: number;
  copyPath: 'canvas' | 'bitmap';
}

const SHADER = /* wgsl */ `
struct U {
  view: vec4f,     // s, tx, ty, dpr
  size: vec4f,     // image w, h
  gmin: vec4f,     // log2 gain at code 0, per channel
  gmax: vec4f,     // log2 gain at code 255
  gammaInv: vec4f, // 1 / gamma
  offSdr: vec4f,
  offHdr: vec4f,
  misc: vec4f,     // weight, channels
};
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var sdrTex: texture_2d<f32>;
@group(0) @binding(2) var gmTex: texture_2d<f32>;
@group(0) @binding(3) var smp: sampler;

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  var p = array<vec2f, 3>(vec2f(-1.0, -3.0), vec2f(-1.0, 1.0), vec2f(3.0, 1.0));
  return vec4f(p[i], 0.0, 1.0);
}

fn toLin(c: vec3f) -> vec3f {
  return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045));
}
// sRGB transfer, extended above 1 (display-p3 uses the same curve).
fn toEnc(l: vec3f) -> vec3f {
  let a = max(l, vec3f(0.0));
  return select(1.055 * pow(a, vec3f(1.0 / 2.4)) - 0.055, 12.92 * a, a <= vec3f(0.0031308));
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let img = (pos.xy / u.view.w - u.view.yz) / u.view.x;
  let uv = img / u.size.xy;
  let sdr = textureSampleLevel(sdrTex, smp, uv, 0.0).rgb;
  var g = textureSampleLevel(gmTex, smp, uv, 0.0).rgb;
  if (u.misc.y < 2.0) { g = vec3f(g.r); }
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { return vec4f(0.0); }
  let logGain = mix(u.gmin.rgb, u.gmax.rgb, pow(g, u.gammaInv.rgb)) * u.misc.x;
  let hdr = (toLin(sdr) + u.offSdr.rgb) * exp2(logGain) - u.offHdr.rgb;
  return vec4f(toEnc(hdr), 1.0);
}`;

const UNIFORM_FLOATS = 32;

function rep(v: number[]): [number, number, number, number] {
  return [v[0], v[Math.min(1, v.length - 1)], v[Math.min(2, v.length - 1)], 0];
}

export class HdrPreview {
  private device: any;
  private ctx: any;
  private pipeline: any;
  private sampler: any;
  private uniform: any;
  private sdrTex: any = null;
  private gmTex: any;
  private bind: any = null;
  private u = new Float32Array(UNIFORM_FLOATS);
  private view: ViewState | null = null;
  private needCopy = true;
  private raf = 0;
  private disposed = false;
  private copyPath: 'canvas' | 'bitmap' = 'canvas';
  private times: number[] = [];
  private copyTimes: number[] = [];

  private constructor(
    private canvas: HTMLCanvasElement,
    private source: HTMLCanvasElement,
  ) {}

  /** Throws when WebGPU or extended tone mapping is unavailable. */
  static async create(canvas: HTMLCanvasElement, source: HTMLCanvasElement, gm: InternalGainMap, onLost: (reason: string) => void): Promise<HdrPreview> {
    const gpu = (navigator as any).gpu;
    if (!gpu) throw new Error('no WebGPU');
    const adapter = await gpu.requestAdapter();
    if (!adapter) throw new Error('no WebGPU adapter');
    const p = new HdrPreview(canvas, source);
    const device = (p.device = await adapter.requestDevice());
    device.lost.then((info: any) => {
      if (!p.disposed) onLost(info?.message || 'device lost');
    });

    const ctx = (p.ctx = canvas.getContext('webgpu') as any);
    if (!ctx) throw new Error('no webgpu context');
    ctx.configure({ device, format: 'rgba16float', colorSpace: 'display-p3', toneMapping: { mode: 'extended' }, alphaMode: 'premultiplied' });
    const mode = ctx.getConfiguration?.()?.toneMapping?.mode;
    if (mode && mode !== 'extended') throw new Error(`tone mapping ${mode}`);

    const module = device.createShaderModule({ code: SHADER });
    p.pipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: [{ format: 'rgba16float' }] },
    });
    p.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    const U = (globalThis as any).GPUBufferUsage;
    p.uniform = device.createBuffer({ size: UNIFORM_FLOATS * 4, usage: U.UNIFORM | U.COPY_DST });
    p.uploadGainMap(gm);
    return p;
  }

  private uploadGainMap(gm: InternalGainMap): void {
    const T = (globalThis as any).GPUTextureUsage;
    const rgba = gm.channels === 3;
    this.gmTex = this.device.createTexture({ size: [gm.width, gm.height], format: rgba ? 'rgba8unorm' : 'r8unorm', usage: T.TEXTURE_BINDING | T.COPY_DST });
    let data = gm.data;
    if (rgba) {
      data = new Uint8Array(gm.width * gm.height * 4);
      for (let i = 0, n = gm.width * gm.height; i < n; i++) {
        data[i * 4] = gm.data[i * 3];
        data[i * 4 + 1] = gm.data[i * 3 + 1];
        data[i * 4 + 2] = gm.data[i * 3 + 2];
        data[i * 4 + 3] = 255;
      }
    }
    this.device.queue.writeTexture({ texture: this.gmTex }, data, { bytesPerRow: gm.width * (rgba ? 4 : 1) }, [gm.width, gm.height]);

    const m = gm.metadata;
    const u = this.u;
    u.set(rep(m.gainMapMin), 8);
    u.set(rep(m.gainMapMax), 12);
    u.set(rep(m.gamma.map((g) => 1 / (g || 1))), 16);
    u.set(rep(m.baseOffset), 20);
    u.set(rep(m.alternateOffset), 24);
    // Full weight: browsers do not report the display's current headroom, so the
    // system clips above it (Photos instead scales the gain down smoothly).
    u[28] = 1;
    u[29] = gm.channels;
  }

  private ensureSdrTexture(): void {
    const { width, height } = this.source;
    if (this.sdrTex && this.sdrTex.width === width && this.sdrTex.height === height) return;
    this.sdrTex?.destroy();
    const T = (globalThis as any).GPUTextureUsage;
    this.sdrTex = this.device.createTexture({
      size: [width, height],
      format: 'rgba8unorm',
      usage: T.TEXTURE_BINDING | T.COPY_DST | T.RENDER_ATTACHMENT,
    });
    this.bind = this.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.uniform } },
        { binding: 1, resource: this.sdrTex.createView() },
        { binding: 2, resource: this.gmTex.createView() },
        { binding: 3, resource: this.sampler },
      ],
    });
  }

  /** The SDR render changed: copy it on the next frame. */
  invalidate(): void {
    this.needCopy = true;
    this.schedule();
  }

  /** Zoom/pan/resize: redraw now (called from the viewport's animation frame). */
  setView(v: ViewState): void {
    this.view = v;
    if (this.raf) return; // a pending frame will pick it up
    void this.frame();
  }

  private schedule(): void {
    if (this.raf || this.disposed) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      void this.frame();
    });
  }

  private async copySource(): Promise<void> {
    const size = [this.source.width, this.source.height];
    const dst = { texture: this.sdrTex, colorSpace: 'display-p3', premultipliedAlpha: false };
    if (this.copyPath === 'canvas') {
      try {
        this.device.queue.copyExternalImageToTexture({ source: this.source }, dst, size);
        return;
      } catch (err) {
        console.warn('[hdr-preview] canvas copy failed; using ImageBitmap', err);
        this.copyPath = 'bitmap';
      }
    }
    const bmp = await createImageBitmap(this.source);
    try {
      this.device.queue.copyExternalImageToTexture({ source: bmp }, dst, size);
    } finally {
      bmp.close();
    }
  }

  private async frame(): Promise<void> {
    const v = this.view;
    if (this.disposed || !v || !this.source.width) return;
    const dpr = devicePixelRatio || 1;
    const w = Math.max(1, Math.round(v.bw * dpr));
    const h = Math.max(1, Math.round(v.bh * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    const t0 = performance.now();
    this.ensureSdrTexture();
    let copyDone: Promise<number> | null = null;
    if (this.needCopy) {
      this.needCopy = false;
      await this.copySource();
      if (this.disposed) return;
      copyDone = this.device.queue.onSubmittedWorkDone().then(() => performance.now() - t0);
    }

    const u = this.u;
    u[0] = v.s;
    u[1] = v.tx;
    u[2] = v.ty;
    u[3] = dpr;
    u[4] = this.source.width;
    u[5] = this.source.height;
    this.device.queue.writeBuffer(this.uniform, 0, u);

    const enc = this.device.createCommandEncoder();
    const pass = enc.beginRenderPass({
      colorAttachments: [{ view: this.ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }],
    });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bind);
    pass.draw(3);
    pass.end();
    this.device.queue.submit([enc.finish()]);

    // Timing without stalling the next frame.
    const done = this.device.queue.onSubmittedWorkDone().then(() => performance.now() - t0);
    void Promise.all([done, copyDone]).then(([total, copy]) => {
      if (copy === null) return; // view-only frames are not the interesting case
      push(this.times, total);
      push(this.copyTimes, copy);
    });
  }

  stats(): PreviewStats | null {
    if (!this.times.length) return null;
    return { frames: this.times.length, medianMs: q(this.times, 0.5), p90Ms: q(this.times, 0.9), copyMedianMs: q(this.copyTimes, 0.5), copyPath: this.copyPath };
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.sdrTex?.destroy();
    this.gmTex?.destroy();
    this.uniform?.destroy();
    this.ctx?.unconfigure?.();
    this.device?.destroy();
    this.canvas.width = this.canvas.height = 0;
  }
}

function push(list: number[], v: number): void {
  list.push(v);
  if (list.length > 120) list.shift();
}

function q(list: number[], p: number): number {
  const s = [...list].sort((a, b) => a - b);
  return Math.round(s[Math.floor(p * (s.length - 1))] * 10) / 10;
}

/** Cheap check before offering the HDR button (no device is created). */
export function hdrPreviewLikely(): boolean {
  return 'gpu' in navigator && matchMedia('(dynamic-range: high)').matches;
}
