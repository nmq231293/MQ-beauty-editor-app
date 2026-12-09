// On-device AI models: MediaPipe Pose Landmarker (full), Face Landmarker and Selfie
// Multiclass segmenter.
// Files come from our own origin (scripts/fetch-models.mjs) and are kept in the Cache
// API after the first download, so detection works offline. The runtime is given blob
// URLs of the cached bytes, so it never depends on the service worker being active.
import type { FaceLandmarker, ImageSegmenter, PoseLandmarker } from '@mediapipe/tasks-vision';

export interface VisionModels {
  pose: PoseLandmarker;
  face: FaceLandmarker;
  seg: ImageSegmenter;
  delegate: 'GPU' | 'CPU';
}

const CACHE = 'be-ai-models';
const BASE = import.meta.env.BASE_URL;
const WASM_DIR = `${BASE}mediapipe/${__MEDIAPIPE_VERSION__}/`;

interface Asset {
  url: string;
  /** Approximate size, for download progress when the server sends no length. */
  bytes: number;
}

const ASSETS = {
  loader: { url: `${WASM_DIR}vision_wasm_internal.js`, bytes: 340_000 },
  wasm: { url: `${WASM_DIR}vision_wasm_internal.wasm`, bytes: 14_940_000 },
  pose: { url: `${BASE}models/pose_landmarker_full.task`, bytes: 9_400_000 },
  face: { url: `${BASE}models/face_landmarker.task`, bytes: 3_760_000 },
  seg: { url: `${BASE}models/selfie_multiclass_256x256.tflite`, bytes: 16_370_000 },
} satisfies Record<string, Asset>;

export const MODEL_DOWNLOAD_MB = Math.round(Object.values(ASSETS).reduce((s, a) => s + a.bytes, 0) / 1e6);

/** download: 0..1 of the bytes; init: models are being compiled. */
export type LoadProgress = (stage: 'download' | 'init', fraction: number) => void;

let loading: Promise<VisionModels> | null = null;
let cpuOnly = false;

export function loadVision(onProgress: LoadProgress): Promise<VisionModels> {
  if (!loading) {
    loading = load(onProgress).catch((err) => {
      loading = null;
      throw err;
    });
  }
  return loading;
}

/** The GPU delegate started but failed while running: reload everything on the CPU. */
export async function fallBackToCpu(onProgress: LoadProgress): Promise<VisionModels> {
  await resetVision();
  cpuOnly = true;
  return loadVision(onProgress);
}

/** Close the models (next use loads them again, e.g. after switching GPU/CPU). */
export async function resetVision(): Promise<void> {
  const old = loading;
  loading = null;
  cpuOnly = false;
  const m = await old?.catch(() => null);
  m?.pose.close();
  m?.face.close();
  m?.seg.close();
}

/** True when every model file is already stored on the phone. */
export async function visionCached(): Promise<boolean> {
  try {
    const cache = await caches.open(CACHE);
    for (const a of Object.values(ASSETS)) if (!(await cache.match(a.url))) return false;
    return true;
  } catch {
    return false;
  }
}

export class VisionError extends Error {
  constructor(readonly code: 'offline' | 'download' | 'init') {
    super(code);
  }
}

async function load(onProgress: LoadProgress): Promise<VisionModels> {
  const assets = Object.values(ASSETS);
  const total = assets.reduce((s, a) => s + a.bytes, 0);
  let done = 0;
  const cache = await caches.open(CACHE).catch(() => null);
  const bytes = new Map<Asset, ArrayBuffer>();
  for (const a of assets) {
    let buf: ArrayBuffer | null = null;
    const hit = await cache?.match(a.url);
    if (hit) buf = await hit.arrayBuffer();
    else {
      onProgress('download', done / total);
      buf = await download(a, (n) => onProgress('download', (done + Math.min(n, a.bytes)) / total));
      await cache?.put(a.url, new Response(buf.slice(0), { headers: { 'Content-Type': mime(a.url) } })).catch(() => undefined);
    }
    done += a.bytes;
    bytes.set(a, buf);
  }
  onProgress('init', 0);
  void pruneCache(cache, assets);

  const vision = await import('@mediapipe/tasks-vision');
  const loaderUrl = URL.createObjectURL(new Blob([bytes.get(ASSETS.loader)!], { type: 'text/javascript' }));
  const wasmUrl = URL.createObjectURL(new Blob([bytes.get(ASSETS.wasm)!], { type: 'application/wasm' }));
  const fileset = { wasmLoaderPath: loaderUrl, wasmBinaryPath: wasmUrl };
  const poseBytes = new Uint8Array(bytes.get(ASSETS.pose)!);
  const faceBytes = new Uint8Array(bytes.get(ASSETS.face)!);
  const segBytes = new Uint8Array(bytes.get(ASSETS.seg)!);

  const create = async (delegate: 'GPU' | 'CPU'): Promise<VisionModels> => {
    let pose: PoseLandmarker | null = null;
    let face: FaceLandmarker | null = null;
    try {
      pose = await vision.PoseLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetBuffer: poseBytes, delegate },
        runningMode: 'IMAGE',
        numPoses: 4,
        minPoseDetectionConfidence: 0.4,
        minPosePresenceConfidence: 0.4,
        outputSegmentationMasks: true,
      });
      face = await vision.FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetBuffer: faceBytes, delegate },
        runningMode: 'IMAGE',
        numFaces: 6,
        minFaceDetectionConfidence: 0.5,
        minFacePresenceConfidence: 0.5,
      });
      const seg = await vision.ImageSegmenter.createFromOptions(fileset, {
        baseOptions: { modelAssetBuffer: segBytes, delegate },
        runningMode: 'IMAGE',
        outputConfidenceMasks: true,
        outputCategoryMask: false,
      });
      return { pose, face, seg, delegate };
    } catch (err) {
      pose?.close();
      face?.close();
      throw err;
    }
  };

  try {
    if (cpuOnly || !gpuPreferred()) return await create('CPU');
    try {
      return await create('GPU');
    } catch (err) {
      console.warn('[vision] GPU delegate failed, using CPU:', err);
      return await create('CPU');
    }
  } catch (err) {
    console.error('[vision] model init failed', err);
    throw new VisionError('init');
  } finally {
    URL.revokeObjectURL(loaderUrl);
    URL.revokeObjectURL(wasmUrl);
  }
}

async function download(a: Asset, onBytes: (n: number) => void): Promise<ArrayBuffer> {
  let res: Response;
  try {
    res = await fetch(a.url);
  } catch {
    throw new VisionError(navigator.onLine ? 'download' : 'offline');
  }
  if (!res.ok || !res.body) throw new VisionError('download');
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    n += value.length;
    onBytes(n);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out.buffer;
}

/** Drop files of older versions (each version lives under its own path). */
async function pruneCache(cache: Cache | null, current: Asset[]): Promise<void> {
  if (!cache) return;
  const keep = new Set(current.map((a) => new URL(a.url, location.href).pathname));
  for (const req of await cache.keys()) if (!keep.has(new URL(req.url).pathname)) await cache.delete(req);
}

function mime(url: string): string {
  return url.endsWith('.wasm') ? 'application/wasm' : url.endsWith('.js') ? 'text/javascript' : 'application/octet-stream';
}

/**
 * CPU by default: on iPhone the GPU delegate's first run after every app launch took
 * 24-39 s (shader compilation), while the CPU path needs ~2 s for a group of 3.
 * Debug: localStorage be.visionGpu = 1 tries the GPU (CPU if it fails).
 */
export function gpuPreferred(): boolean {
  try {
    return localStorage.getItem('be.visionGpu') === '1';
  } catch {
    return false;
  }
}
