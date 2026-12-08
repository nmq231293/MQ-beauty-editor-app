// Does this browser honour a Display P3 WebGL drawing buffer? Safari can treat the
// buffer as sRGB, which makes every saturated colour duller when the canvas is shown
// or copied (seen on iPhone 14 Pro Max, v0.4.0: red phone case 174/96/85 -> 165/101/90).
// The probe clears a tiny P3 WebGL canvas to a known colour and reads it back through a
// P3 2D canvas, i.e. the same colour management the screen and copies use.
import { supportsP3Canvas } from './canvas';

export interface WebglColorInfo {
  /** True when P3 numbers in the WebGL buffer are shown as P3. */
  bufferP3: boolean;
  /** What came back for P3 (204, 51, 51); for the debug log. */
  readBack: number[];
  forced: boolean;
}

let cached: WebglColorInfo | null = null;

export function webglColorInfo(): WebglColorInfo {
  if (cached) return cached;
  // Test hook: localStorage be.forceSrgbBuffer = 1 simulates the Safari behaviour.
  let forced = false;
  try {
    forced = localStorage.getItem('be.forceSrgbBuffer') === '1';
  } catch {
    /* private mode */
  }
  cached = { bufferP3: false, readBack: [], forced };
  if (!supportsP3Canvas() || forced) return cached;
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 2;
    const gl = c.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false }) as
      | (WebGL2RenderingContext & { drawingBufferColorSpace?: PredefinedColorSpace })
      | null;
    if (gl && 'drawingBufferColorSpace' in gl) {
      gl.drawingBufferColorSpace = 'display-p3';
      gl.clearColor(0.8, 0.2, 0.2, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const d = document.createElement('canvas');
      d.width = d.height = 2;
      const ctx = d.getContext('2d', { colorSpace: 'display-p3', willReadFrequently: true })!;
      ctx.drawImage(c, 0, 0);
      const px = ctx.getImageData(0, 0, 1, 1, { colorSpace: 'display-p3' }).data;
      cached.readBack = [px[0], px[1], px[2]];
      cached.bufferP3 = Math.abs(px[0] - 204) <= 3 && Math.abs(px[1] - 51) <= 3 && Math.abs(px[2] - 51) <= 3;
      d.width = d.height = 0;
    }
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    c.width = c.height = 0;
  } catch (err) {
    console.warn('[color] WebGL colour probe failed', err);
  }
  console.info(`[color] WebGL P3 buffer ${cached.bufferP3 ? 'honoured' : 'NOT honoured: screen output converted to sRGB in the shader'}`, cached.readBack);
  return cached;
}
