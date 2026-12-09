// Puts the on-device AI files into public/ before dev/build (git-ignored, ~45 MB):
//   public/mediapipe/<version>/  MediaPipe Tasks Vision WASM runtime (from node_modules)
//   public/models/               Pose Landmarker (full), Face Landmarker, Selfie Multiclass (Google)
// MODELS_SRC=<dir> copies the models from a local folder instead of downloading.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkgDir = join(root, 'node_modules', '@mediapipe', 'tasks-vision');
const version = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')).version;

const MODELS = [
  {
    file: 'pose_landmarker_full.task',
    url: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task',
    sha256: '4eaa5eb7a98365221087693fcc286334cf0858e2eb6e15b506aa4a7ecdcec4ad',
  },
  {
    file: 'face_landmarker.task',
    url: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task',
    sha256: '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff',
  },
  {
    file: 'selfie_multiclass_256x256.tflite',
    url: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite',
    sha256: 'c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0',
  },
];

const sha = (buf) => createHash('sha256').update(buf).digest('hex');

// WASM runtime, in a versioned folder so cached copies never mix versions.
const mpRoot = join(root, 'public', 'mediapipe');
const wasmDir = join(mpRoot, version);
if (existsSync(mpRoot)) for (const d of readdirSync(mpRoot)) if (d !== version) rmSync(join(mpRoot, d), { recursive: true });
mkdirSync(wasmDir, { recursive: true });
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) copyFileSync(join(pkgDir, 'wasm', f), join(wasmDir, f));

const modelDir = join(root, 'public', 'models');
mkdirSync(modelDir, { recursive: true });
for (const m of MODELS) {
  const dest = join(modelDir, m.file);
  if (existsSync(dest) && sha(readFileSync(dest)) === m.sha256) continue;
  let buf;
  if (process.env.MODELS_SRC) buf = readFileSync(join(process.env.MODELS_SRC, m.file));
  else {
    const res = await fetch(m.url);
    if (!res.ok) throw new Error(`${m.file}: HTTP ${res.status}`);
    buf = Buffer.from(await res.arrayBuffer());
  }
  if (buf.length < 1_000_000) throw new Error(`${m.file}: only ${buf.length} bytes`);
  const got = sha(buf);
  // Google's "latest" path may move on; warn (and keep going) rather than break the deploy.
  if (got !== m.sha256) console.warn(`[models] ${m.file}: sha256 ${got} differs from the tested ${m.sha256}`);
  writeFileSync(dest, buf);
}
console.log(`[models] MediaPipe ${version} runtime and ${MODELS.length} models ready in public/`);
