// The person layer of a photo: per-person and hair masks with refined edges and
// decontaminated edge colour. Prepared once per photo on first use, then cached.
// Everything is stored at the analysis size (long side 1024) in a form the renderer
// evaluates per output pixel, so the same data serves the screen and any export size.
import type { Photo } from '../editor/photo';
import type { MaskData } from '../gpu/core';
import type { RefineInput, RefineOutput } from './refine';
import type { RefineResponse } from '../workers/refine.worker';
import { workingColorSpace } from '../editor/canvas';
import { detect, type PersonInfo } from './detect';
import { fallBackToCpu, loadVision, resetVision, visionCached } from './models';

export interface PersonLayer {
  /** Analysis size of every mask texture. */
  w: number;
  h: number;
  /** Detected people, left to right (index = ownership channel). */
  persons: PersonInfo[];
  /** The person selected by default (largest head). */
  primary: number;
  maps: RefineOutput;
  delegate: 'GPU' | 'CPU';
  ms: Record<string, number>;
}

export type PrepStage = 'download' | 'init' | 'detect' | 'refine';

export interface PrepProgress {
  stage: PrepStage;
  /** Overall 0..1. */
  fraction: number;
  /** Models are being downloaded (first use only). */
  downloading: boolean;
}

interface Prep {
  promise: Promise<PersonLayer>;
  progress: PrepProgress;
  listeners: Set<(p: PrepProgress) => void>;
}

const preps = new WeakMap<Photo, Prep>();

/** Renderer view of a layer; `raw` swaps in the unrefined mattes (debug). */
export function toMaskData(l: PersonLayer, raw = false): MaskData {
  const m = l.maps;
  const useRaw = raw && !!m.rawPerson && !!m.rawHair;
  return { ...m, w: l.w, h: l.h, coefPerson: useRaw ? m.rawPerson! : m.coefPerson, coefHair: useRaw ? m.rawHair! : m.coefHair };
}

/** Keep raw (unrefined) masks for the debug comparison view. */
let keepRaw = false;
export function setKeepRawMasks(on: boolean): void {
  keepRaw = on;
}

/** Switch the models between GPU and CPU (debug): forget the photo's layer and the models. */
export async function restartPersonLayer(photo: Photo): Promise<void> {
  preps.delete(photo);
  await resetVision();
}

/** Start (or join) the preparation for a photo. A failed run is forgotten so it can be retried. */
export function preparePersonLayer(photo: Photo, onProgress: (p: PrepProgress) => void): Promise<PersonLayer> {
  let prep = preps.get(photo);
  if (!prep) {
    const listeners = new Set<(p: PrepProgress) => void>();
    const p: Prep = { promise: null as unknown as Promise<PersonLayer>, progress: { stage: 'init', fraction: 0, downloading: false }, listeners };
    const emit = (pp: PrepProgress) => {
      p.progress = pp;
      for (const l of listeners) l(pp);
    };
    p.promise = run(photo, emit).catch((err) => {
      preps.delete(photo);
      throw err;
    });
    preps.set(photo, p);
    prep = p;
  }
  prep.listeners.add(onProgress);
  onProgress(prep.progress);
  const pr = prep;
  void pr.promise.finally(() => pr.listeners.delete(onProgress)).catch(() => undefined);
  return prep.promise;
}

async function run(photo: Photo, emit: (p: PrepProgress) => void): Promise<PersonLayer> {
  const t0 = performance.now();
  const downloading = !(await visionCached());
  // Share of the bar per stage (download only on first use).
  const W = downloading ? { download: 0.55, init: 0.1, detect: 0.2, refine: 0.15 } : { download: 0, init: 0.2, detect: 0.45, refine: 0.35 };
  const at = (stage: PrepStage, f: number) => {
    const order: PrepStage[] = ['download', 'init', 'detect', 'refine'];
    let before = 0;
    for (const s of order) {
      if (s === stage) break;
      before += W[s];
    }
    emit({ stage, fraction: Math.min(1, before + W[stage] * f), downloading });
  };

  let models = await loadVision((stage, f) => at(stage, f));
  at('init', 1);
  const tLoad = performance.now();
  const onStep = (step: string, f: number) => at('detect', step === 'pose' ? 0 : step === 'segment' ? 0.3 : 0.6 + 0.4 * f);
  let raw;
  try {
    raw = await detect(models, photo.working, onStep);
  } catch (err) {
    if (models.delegate !== 'GPU') throw err;
    console.warn('[vision] GPU run failed, retrying on the CPU:', err);
    models = await fallBackToCpu((stage, f) => at(stage, f));
    raw = await detect(models, photo.working, onStep);
  }
  const tDetect = performance.now();
  at('refine', 0);
  const input: RefineInput = { w: raw.w, h: raw.h, rgba: raw.rgba, p3: workingColorSpace() === 'display-p3', person: raw.person, hair: raw.hair, faceSkin: raw.faceSkin, persons: raw.persons.map(({ pose, oval, head }) => ({ pose, oval, head })), keepRaw };
  const maps = await refineInWorker(input);
  at('refine', 1);
  const ms: Record<string, number> = {
    load: tLoad - t0,
    ...raw.ms,
    ...Object.fromEntries(Object.entries(maps.ms).map(([k, v]) => [`refine.${k}`, v])),
    refine: performance.now() - tDetect,
    total: performance.now() - t0,
  };
  const r = (v: number) => Math.round(v);
  console.info(
    `[vision] ${models.delegate} delegate, ${raw.persons.length} people (${raw.faces} faces, ${raw.poses} poses), ${raw.crops} crops, ${raw.w}x${raw.h}: ` +
      `load ${r(ms.load)} ms${downloading ? ' (downloaded)' : ''}, pose ${r(ms.pose)}, segment ${r(ms.segment)}, crops ${r(ms.crops)}, refine ${r(ms.refine)}, total ${r(ms.total)} ms`,
  );
  return { w: raw.w, h: raw.h, persons: raw.persons, primary: raw.primary, maps, delegate: models.delegate, ms };
}

function refineInWorker(input: RefineInput): Promise<RefineOutput> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../workers/refine.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<RefineResponse>) => {
      worker.terminate();
      if (e.data.ok) resolve(e.data.out);
      else reject(new Error(e.data.error));
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || 'refine worker failed'));
    };
    const transfer = [input.rgba.buffer, input.person.buffer, input.hair.buffer, input.faceSkin.buffer];
    worker.postMessage(input, transfer as Transferable[]);
  });
}
