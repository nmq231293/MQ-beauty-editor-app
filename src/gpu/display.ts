// On-screen renderer: a WebGPU canvas at screen resolution covering the viewport.
// The working image (with mipmaps), gain map and warp fields stay on the GPU; each
// frame is one pass with zoom/pan in the shader, so dragging a slider, brushing or
// panning costs one screen-size pass, with or without HDR (no WebGL->WebGPU copy).
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { EditState } from '../editor/editState';
import type { InternalGainMap } from '../hdr/gainmap';
import type { WarpField } from '../warp/field';
import type { FieldLayers } from '../warp/engine';
import { hairUniform } from '../hair/uniform';
import { createFieldTexture, destroyMasks, getCore, makeBindGroup, pipelineFor, uploadCanvas, uploadGainMap, uploadMasks, UNIFORM_BYTES, writeFieldRect, writeUniforms, type Core, type MaskData, type MaskTextures } from './core';
import { GPU_BUF, gpuCanvasP3, getGpu } from './device';

export interface ViewState {
  /** CSS px per image px, and the image's top-left corner in the box (CSS px). */
  s: number;
  tx: number;
  ty: number;
  /** Box size in CSS px. */
  bw: number;
  bh: number;
}

export interface DisplayStats {
  /** Frames drawn in the last second. */
  fps: number;
  /** CPU+GPU time per frame, submit to done. */
  medianMs: number;
  p90Ms: number;
  /** Median liquify dab time (CPU), 0 when not brushing. */
  dabMs: number;
}

interface FieldSlot {
  /** Active field, or null when the layer is off. */
  field: WarpField | null;
  tex: any;
  texFor: WarpField | null;
}

export class Display {
  private core!: Core;
  private ctx: any;
  private pipeline: any;
  private uniform: any;
  private u = new Float32Array(UNIFORM_BYTES / 4);
  private image: any;
  private gainTex: any = null;
  private gainMap: InternalGainMap | null = null;
  private slots: FieldSlot[] = [
    { field: null, tex: null, texFor: null },
    { field: null, tex: null, texFor: null },
    { field: null, tex: null, texFor: null },
  ];
  private bind: any = null;
  private masks: MaskTextures | null = null;
  private masksFor: MaskData | null = null;
  private maskView = 0;
  private person = -1;
  private view: ViewState | null = null;
  private edit: EditState | null = null;
  private original = false;
  private hdr = false;
  private toSrgb = false;
  private raf = 0;
  private disposed = false;
  private times: number[] = [];
  private stamps: number[] = [];
  private readonly wl: number;
  private readonly hl: number;
  private readonly lWork: number;
  /** Extra stats source (liquify dab times). */
  dabTimes: () => number[] = () => [];

  private constructor(
    private canvas: HTMLCanvasElement,
    working: HTMLCanvasElement,
  ) {
    this.lWork = Math.max(working.width, working.height);
    this.wl = working.width / this.lWork;
    this.hl = working.height / this.lWork;
  }

  static async create(canvas: HTMLCanvasElement, working: HTMLCanvasElement, onLost: (reason: string) => void): Promise<Display> {
    const { device } = await getGpu();
    const d = new Display(canvas, working);
    device.lost.then((info: any) => {
      if (!d.disposed) onLost(info?.message || 'device lost');
    });
    d.core = getCore(device);
    d.ctx = canvas.getContext('webgpu') as any;
    if (!d.ctx) throw new Error('no webgpu canvas context');
    d.toSrgb = !gpuCanvasP3(device);
    d.configure(false);
    d.pipeline = pipelineFor(d.core, 'rgba16float');
    const B = GPU_BUF();
    d.uniform = device.createBuffer({ size: UNIFORM_BYTES, usage: B.UNIFORM | B.COPY_DST });
    d.image = uploadCanvas(d.core, working, true);
    return d;
  }

  /** Returns false when extended (HDR) tone mapping was requested but is not available. */
  private configure(hdr: boolean): boolean {
    this.ctx.configure({
      device: this.core.device,
      format: 'rgba16float',
      colorSpace: this.toSrgb ? 'srgb' : 'display-p3',
      toneMapping: { mode: hdr ? 'extended' : 'standard' },
      alphaMode: 'premultiplied',
    });
    const mode = this.ctx.getConfiguration?.()?.toneMapping?.mode;
    return !hdr || !mode || mode === 'extended';
  }

  setGainMap(gm: InternalGainMap | null): void {
    this.gainTex?.destroy();
    this.gainMap = gm;
    this.gainTex = gm ? uploadGainMap(this.core, gm) : null;
    this.bind = null;
    this.requestFrame();
  }

  /** Person layer textures (null removes them). Uploaded once per data object. */
  setMasks(m: MaskData | null): void {
    if (m === this.masksFor) return;
    destroyMasks(this.masks);
    this.masks = m ? uploadMasks(this.core, m) : null;
    this.masksFor = m;
    this.bind = null;
    this.requestFrame();
  }

  /** Mask view mode (see core.ts) and selected person (-1 = everyone). */
  setMaskView(view: number, person: number): void {
    if (view === this.maskView && person === this.person) return;
    this.maskView = view;
    this.person = person;
    this.requestFrame();
  }

  /** HDR on/off (needs a gain map). Returns false if the screen path cannot do HDR. */
  setHdr(on: boolean): boolean {
    const want = on && !!this.gainMap;
    const ok = this.configure(want);
    this.hdr = want && ok;
    if (!ok) this.configure(false);
    this.requestFrame();
    return ok;
  }

  setEdit(edit: EditState, original: boolean): void {
    this.edit = edit;
    this.original = original;
    this.requestFrame();
  }

  setLayers(layers: FieldLayers): void {
    for (let i = 0; i < 3; i++) {
      const s = this.slots[i];
      const f = layers[i];
      if (s.field === f) continue;
      s.field = f;
      // A texture belongs to one field object; an inactive layer keeps its texture.
      if (f && s.texFor !== f) {
        s.tex?.destroy();
        s.tex = null;
        s.texFor = f;
      }
      this.bind = null;
    }
    this.requestFrame();
  }

  /** Zoom/pan/resize: draw in this animation frame (called from the viewport's rAF). */
  setView(v: ViewState): void {
    this.view = v;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.draw();
  }

  /** Draw now (from inside an animation frame), dropping any queued frame. */
  drawNow(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.draw();
  }

  requestFrame(): void {
    if (this.raf || this.disposed) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.draw();
    });
  }

  private uploadFields(): void {
    for (const s of this.slots) {
      const f = s.field;
      if (!f) continue;
      if (!s.tex) {
        s.tex = createFieldTexture(this.core, f);
        f.dirty = null;
        this.bind = null;
      } else if (f.dirty) {
        const [x0, y0, x1, y1] = f.dirty;
        writeFieldRect(this.core, s.tex, f, x0, y0, x1, y1);
        f.dirty = null;
      }
    }
  }

  private draw(): void {
    const v = this.view;
    const edit = this.edit;
    if (this.disposed || !v || !edit) return;
    const dpr = devicePixelRatio || 1;
    const w = Math.max(1, Math.round(v.bw * dpr));
    const h = Math.max(1, Math.round(v.bh * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    const t0 = performance.now();
    this.uploadFields();
    if (!this.bind) {
      this.bind = makeBindGroup(this.core, this.uniform, this.image, this.gainTex, this.slots.map((s) => s.tex), this.masks);
    }

    // Device px -> image px -> L units.
    const k = 1 / (v.s * this.lWork);
    const devPerImg = v.s * dpr;
    const warpOn = !this.original;
    writeUniforms(this.u, {
      a: k / dpr,
      bx: -v.tx * k,
      by: -v.ty * k,
      lod: Math.max(0, Math.log2(1 / devPerImg) - 0.3),
      wl: this.wl,
      hl: this.hl,
      clearOutside: true,
      passthrough: false,
      adjust: this.original ? null : edit.adjust,
      layers: this.slots.map((s) => (warpOn && s.field && s.tex ? s.field.n : 0)) as [number, number, number],
      gain: this.hdr ? this.gainMap : null,
      toSrgb: this.toSrgb,
      maskView: this.masks && !this.original ? this.maskView : 0,
      person: this.person,
      hair: this.masks && this.masksFor && !this.original ? hairUniform(edit.hair, this.masksFor.hairModel) : null,
    });
    const { device } = this.core;
    device.queue.writeBuffer(this.uniform, 0, this.u);
    const enc = device.createCommandEncoder();
    const pass = enc.beginRenderPass({
      colorAttachments: [{ view: this.ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }],
    });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bind);
    pass.draw(3);
    pass.end();
    device.queue.submit([enc.finish()]);

    const now = performance.now();
    this.stamps.push(now);
    while (this.stamps.length && this.stamps[0] < now - 1000) this.stamps.shift();
    void device.queue.onSubmittedWorkDone().then(() => push(this.times, performance.now() - t0));
  }

  stats(): DisplayStats | null {
    if (!this.times.length) return null;
    const now = performance.now();
    const dabs = this.dabTimes();
    return {
      fps: this.stamps.filter((t) => t > now - 1000).length,
      medianMs: q(this.times, 0.5),
      p90Ms: q(this.times, 0.9),
      dabMs: dabs.length ? q(dabs, 0.5) : 0,
    };
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.image?.destroy();
    this.gainTex?.destroy();
    destroyMasks(this.masks);
    for (const s of this.slots) s.tex?.destroy();
    this.uniform?.destroy();
    try {
      this.ctx?.unconfigure?.();
    } catch {
      /* already gone */
    }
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

/** Cheap check before offering the HDR button. Test hook: localStorage be.forceHdrScreen = 1. */
export function hdrScreenLikely(): boolean {
  let forced = false;
  try {
    forced = localStorage.getItem('be.forceHdrScreen') === '1';
  } catch {
    /* private mode */
  }
  return 'gpu' in navigator && (forced || matchMedia('(dynamic-range: high)').matches);
}
