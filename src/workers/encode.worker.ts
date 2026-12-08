// WebP/AVIF encoding off the main thread (Safari's canvas cannot encode either).
// Each codec's WASM is loaded on first use and cached by the service worker.

export interface EncodeRequest {
  id: number;
  format: 'webp' | 'avif';
  quality: number; // 1..100
  width: number;
  height: number;
  pixels: ArrayBuffer; // RGBA, sRGB
}

export type EncodeResponse =
  | { id: number; ok: true; bytes: ArrayBuffer; ms: number }
  | { id: number; ok: false; error: string };

self.onmessage = async (e: MessageEvent<EncodeRequest>) => {
  const { id, format, quality, width, height, pixels } = e.data;
  const t0 = performance.now();
  try {
    const data = new ImageData(new Uint8ClampedArray(pixels), width, height);
    let bytes: ArrayBuffer;
    if (format === 'webp') {
      const { default: encode } = await import('@jsquash/webp/encode');
      // sharp YUV keeps colour edges crisp (lips, eyes) at the cost of a slower encode.
      bytes = await encode(data, { quality, method: 4, use_sharp_yuv: 1 });
    } else {
      const { default: encode } = await import('@jsquash/avif/encode');
      // High quality: full-resolution colour (4:4:4). Lower: 4:2:0 with sharp YUV.
      // Speed 8 keeps phone encodes in seconds, not minutes.
      const full = quality >= 85;
      bytes = await encode(data, { quality, speed: 8, subsample: full ? 3 : 1, enableSharpYUV: !full });
    }
    const res: EncodeResponse = { id, ok: true, bytes, ms: performance.now() - t0 };
    (self as unknown as Worker).postMessage(res, [bytes]);
  } catch (err) {
    const res: EncodeResponse = { id, ok: false, error: err instanceof Error ? err.message : String(err) };
    (self as unknown as Worker).postMessage(res);
  }
};
