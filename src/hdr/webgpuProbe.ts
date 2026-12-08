// Spike: can Safari show an HDR WebGPU canvas (rgba16float + extended tone mapping),
// and how long would a live gain-map display pass take at screen size?
// Loosely typed on purpose: WebGPU typings differ between TypeScript lib versions.
/* eslint-disable @typescript-eslint/no-explicit-any */

export interface WebGpuHdrResult {
  available: boolean;
  configured: boolean;
  toneMapping: string | null;
  adapter: string | null;
  perf?: { width: number; height: number; medianMs: number; p90Ms: number; frames: number };
  error?: string;
}

const FULLSCREEN_VS = /* wgsl */ `
struct VOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VOut {
  var p = array<vec2f, 3>(vec2f(-1.0, -3.0), vec2f(-1.0, 1.0), vec2f(3.0, 1.0));
  var o: VOut;
  o.pos = vec4f(p[i], 0.0, 1.0);
  o.uv = p[i] * vec2f(0.5, -0.5) + 0.5;
  return o;
}`;

// Four squares at 1, 2, 4, 8 x SDR white. Canvas values are extended-sRGB encoded.
const SQUARES_FS = /* wgsl */ `
fn enc(l: f32) -> f32 { return select(12.92 * l, 1.055 * pow(l, 1.0 / 2.4) - 0.055, l > 0.0031308); }
@fragment fn fs(@location(0) uv: vec2f) -> @location(0) vec4f {
  let x = uv.x * 4.0;
  let f = fract(x);
  let inside = f > 0.12 && f < 0.88 && uv.y > 0.15 && uv.y < 0.85;
  let v = enc(select(0.03, exp2(floor(x)), inside));
  return vec4f(v, v, v, 1.0);
}`;

// What a live HDR preview pass costs: sample photo + gain map, apply gain, write float.
const PERF_FS = /* wgsl */ `
@group(0) @binding(0) var img: texture_2d<f32>;
@group(0) @binding(1) var gm: texture_2d<f32>;
@group(0) @binding(2) var smp: sampler;
@fragment fn fs(@location(0) uv: vec2f) -> @location(0) vec4f {
  let c = textureSample(img, smp, uv).rgb;
  let g = textureSample(gm, smp, uv).r;
  let lin = pow(c, vec3f(2.2)) * exp2(g * 3.0);
  return vec4f(pow(lin, vec3f(1.0 / 2.2)), 1.0);
}`;

export async function runWebGpuHdrTest(canvas: HTMLCanvasElement, perfSize: { width: number; height: number }): Promise<WebGpuHdrResult> {
  const gpu = (navigator as any).gpu;
  const out: WebGpuHdrResult = { available: !!gpu, configured: false, toneMapping: null, adapter: null };
  if (!gpu) return out;
  try {
    const adapter = await gpu.requestAdapter();
    if (!adapter) throw new Error('no adapter');
    const info = adapter.info ?? {};
    out.adapter = [info.vendor, info.architecture, info.description].filter(Boolean).join(' ') || 'unknown';
    const device = await adapter.requestDevice();

    const ctx = canvas.getContext('webgpu') as any;
    if (!ctx) throw new Error('no webgpu context');
    ctx.configure({ device, format: 'rgba16float', colorSpace: 'display-p3', toneMapping: { mode: 'extended' }, alphaMode: 'opaque' });
    out.configured = true;
    out.toneMapping = ctx.getConfiguration?.()?.toneMapping?.mode ?? 'unknown (getConfiguration missing)';

    const module = (code: string) => device.createShaderModule({ code: FULLSCREEN_VS + code });
    const squares = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: module(SQUARES_FS), entryPoint: 'vs' },
      fragment: { module: module(SQUARES_FS), entryPoint: 'fs', targets: [{ format: 'rgba16float' }] },
    });
    const enc = device.createCommandEncoder();
    const pass = enc.beginRenderPass({
      colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }],
    });
    pass.setPipeline(squares);
    pass.draw(3);
    pass.end();
    device.queue.submit([enc.finish()]);
    await device.queue.onSubmittedWorkDone();

    out.perf = await measurePass(device, perfSize);
  } catch (err) {
    out.error = err instanceof Error ? err.message : String(err);
  }
  return out;
}

async function measurePass(device: any, size: { width: number; height: number }) {
  const U = (globalThis as any).GPUTextureUsage;
  const tex = (w: number, h: number, format: string, bpp: number) => {
    const t = device.createTexture({ size: [w, h], format, usage: U.TEXTURE_BINDING | U.COPY_DST });
    const data = new Uint8Array(w * h * bpp);
    for (let i = 0; i < data.length; i++) data[i] = (i * 2654435761) >>> 24;
    device.queue.writeTexture({ texture: t }, data, { bytesPerRow: w * bpp }, [w, h]);
    return t;
  };
  const img = tex(2048, 1536, 'rgba8unorm', 4);
  const gm = tex(1024, 768, 'r8unorm', 1);
  const target = device.createTexture({ size: [size.width, size.height], format: 'rgba16float', usage: U.RENDER_ATTACHMENT });
  const mod = device.createShaderModule({ code: FULLSCREEN_VS + PERF_FS });
  const pipe = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module: mod, entryPoint: 'vs' },
    fragment: { module: mod, entryPoint: 'fs', targets: [{ format: 'rgba16float' }] },
  });
  const bind = device.createBindGroup({
    layout: pipe.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: img.createView() },
      { binding: 1, resource: gm.createView() },
      { binding: 2, resource: device.createSampler({ magFilter: 'linear', minFilter: 'linear' }) },
    ],
  });
  const times: number[] = [];
  const frames = 40;
  for (let i = 0; i < frames; i++) {
    const t0 = performance.now();
    const enc = device.createCommandEncoder();
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: target.createView(), loadOp: 'clear', storeOp: 'store' }] });
    pass.setPipeline(pipe);
    pass.setBindGroup(0, bind);
    pass.draw(3);
    pass.end();
    device.queue.submit([enc.finish()]);
    await device.queue.onSubmittedWorkDone();
    if (i >= 5) times.push(performance.now() - t0); // skip warm-up
  }
  img.destroy();
  gm.destroy();
  target.destroy();
  times.sort((a, b) => a - b);
  const pick = (q: number) => Math.round(times[Math.floor(q * (times.length - 1))] * 100) / 100;
  return { width: size.width, height: size.height, medianMs: pick(0.5), p90Ms: pick(0.9), frames: times.length };
}
