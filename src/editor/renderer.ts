// WebGL2 renderer: draws the source image through the edit pipeline.
// Phase 1: colour adjustments only. Phase 2 adds the warp mesh in front of this pass.
//
// Colour: pixels go in and out as raw numbers in the working colour space (P3 on
// iPhone), so no browser colour conversion touches them: upload from getImageData,
// export through readPixels. Only the on-screen buffer relies on the browser, and where
// it does not honour a P3 buffer (Safari), the shader converts to sRGB for the screen.
import type { EditState } from './editState';
import { createCanvas, get2d, workingColorSpace } from './canvas';
import { webglColorInfo } from './colorProbe';

const VERT = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  // Texture rows are top-down (raw upload), screen y is bottom-up.
  vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uImage;
uniform float uExposure;   // stops
uniform float uContrast;   // slope around mid-grey
uniform float uSaturation; // 1 = unchanged
uniform float uWarmth;     // -1..1
uniform bool uToSrgb;      // P3 numbers -> sRGB numbers (screen buffer is sRGB)
out vec4 outColor;

vec3 toLinear(vec3 c) { return pow(c, vec3(2.2)); }
vec3 toGamma(vec3 c) { return pow(max(c, 0.0), vec3(1.0 / 2.2)); }

void main() {
  vec4 src = texture(uImage, vUv);
  vec3 c = src.rgb;

  // Exposure and white balance in (approximately) linear light.
  vec3 lin = toLinear(c) * exp2(uExposure);
  lin *= vec3(1.0 + 0.12 * uWarmth, 1.0, 1.0 - 0.12 * uWarmth);
  c = toGamma(lin);

  // Contrast around mid-grey, saturation around luma, both in gamma space.
  c = (c - 0.5) * uContrast + 0.5;
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(luma), c, uSaturation);

  c = clamp(c, 0.0, 1.0);
  if (uToSrgb) {
    // Exact sRGB transfer both ways, Display P3 -> sRGB primaries (D65), clipped to sRGB.
    vec3 l = mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
    l = clamp(mat3(1.2249, -0.0420, -0.0197, -0.2247, 1.0419, -0.0786, 0.0, 0.0, 1.0979) * l, 0.0, 1.0);
    c = mix(12.92 * l, 1.055 * pow(l, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), l));
  }
  outColor = vec4(c, src.a);
}`;

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`Shader compile failed: ${log}`);
  }
  return sh;
}

type ColorSpaceGl = WebGL2RenderingContext & {
  drawingBufferColorSpace?: PredefinedColorSpace;
  unpackColorSpace?: PredefinedColorSpace;
};

export class Renderer {
  readonly canvas: HTMLCanvasElement;
  private gl: ColorSpaceGl;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private buffer: WebGLBuffer | null = null;
  private texture: WebGLTexture | null = null;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private source: HTMLCanvasElement | null = null;
  /** Screen output converted to sRGB because the P3 buffer is not honoured. */
  private toSrgb = false;
  private readonly output: 'screen' | 'raw';
  private lastEdit: EditState | null = null;
  private lost = false;

  /**
   * output 'screen': shown on screen (colour-corrected where needed).
   * output 'raw': read back with readToCanvas() for export, working-space numbers.
   */
  constructor(canvas: HTMLCanvasElement, opts: { preserveDrawingBuffer?: boolean; output?: 'screen' | 'raw' } = {}) {
    this.canvas = canvas;
    this.output = opts.output ?? 'screen';
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: opts.preserveDrawingBuffer ?? false,
    }) as ColorSpaceGl | null;
    if (!gl) throw new Error('webgl2-unavailable');
    this.gl = gl;

    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
    this.init();
  }

  private onLost = (e: Event) => {
    e.preventDefault(); // allow restore
    this.lost = true;
    console.warn('[renderer] WebGL context lost');
  };

  private onRestored = () => {
    console.info('[renderer] WebGL context restored');
    this.lost = false;
    this.init();
    if (this.source) this.upload(this.source);
    if (this.lastEdit) this.render(this.lastEdit);
  };

  private init(): void {
    const gl = this.gl;
    const cs = workingColorSpace();
    this.toSrgb = this.output === 'screen' && cs === 'display-p3' && !webglColorInfo().bufferP3;
    if ('drawingBufferColorSpace' in gl) gl.drawingBufferColorSpace = this.toSrgb ? 'srgb' : cs;

    const prog = gl.createProgram()!;
    const vs = compile(gl, gl.VERTEX_SHADER, VERT);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`Program link failed: ${gl.getProgramInfoLog(prog)}`);
    this.program = prog;

    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    this.buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    for (const name of ['uImage', 'uExposure', 'uContrast', 'uSaturation', 'uWarmth', 'uToSrgb']) {
      this.uniforms[name] = gl.getUniformLocation(prog, name);
    }
  }

  get maxTextureSize(): number {
    return this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number;
  }

  /** Upload the source image and size the drawing buffer to match it. */
  setSource(source: HTMLCanvasElement): void {
    const max = this.maxTextureSize;
    if (source.width > max || source.height > max) throw new Error(`Image exceeds GPU texture limit (${max}px)`);
    this.canvas.width = source.width;
    this.canvas.height = source.height;
    this.source = source;
    this.upload(source);
  }

  /** Upload raw working-space numbers (no browser colour conversion on the way in). */
  private upload(source: HTMLCanvasElement): void {
    const gl = this.gl;
    const cs = workingColorSpace();
    const pixels = get2d(source, cs).getImageData(0, 0, source.width, source.height, { colorSpace: cs }).data;
    if (this.texture) gl.deleteTexture(this.texture);
    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, source.width, source.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  render(edit: EditState): void {
    this.lastEdit = edit;
    if (this.lost || !this.texture || !this.program) return;
    const gl = this.gl;
    const a = edit.adjust;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.uniform1i(this.uniforms.uImage, 0);
    gl.uniform1f(this.uniforms.uExposure, (a.exposure / 100) * 1.5); // ±1.5 stops
    gl.uniform1f(this.uniforms.uContrast, 1 + (a.contrast / 100) * 0.5);
    gl.uniform1f(this.uniforms.uSaturation, 1 + a.saturation / 100);
    gl.uniform1f(this.uniforms.uWarmth, a.warmth / 100);
    gl.uniform1i(this.uniforms.uToSrgb, this.toSrgb ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /**
   * Copy the last render into a new 2D canvas in the working colour space, using
   * readPixels + putImageData so the numbers stay exactly as rendered.
   * Needs preserveDrawingBuffer or a call right after render().
   */
  readToCanvas(): HTMLCanvasElement {
    const gl = this.gl;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const buf = new Uint8ClampedArray(w * h * 4);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    // readPixels is bottom-up; flip in place.
    const row = w * 4;
    const tmp = new Uint8ClampedArray(row);
    for (let y = 0; y < h >> 1; y++) {
      const a = y * row;
      const b = (h - 1 - y) * row;
      tmp.set(buf.subarray(a, a + row));
      buf.copyWithin(a, b, b + row);
      buf.set(tmp, b);
    }
    const cs = workingColorSpace();
    const out = createCanvas(w, h);
    get2d(out, cs).putImageData(new ImageData(buf, w, h, { colorSpace: cs }), 0, 0);
    return out;
  }

  /**
   * Free GPU memory now instead of waiting for GC (important on iOS).
   * `releaseContext` also drops the context; skip it for a canvas that may be reused.
   */
  dispose(releaseContext = true): void {
    const gl = this.gl;
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    if (this.texture) gl.deleteTexture(this.texture);
    if (this.buffer) gl.deleteBuffer(this.buffer);
    if (this.vao) gl.deleteVertexArray(this.vao);
    if (this.program) gl.deleteProgram(this.program);
    this.texture = this.buffer = this.vao = this.program = null;
    this.source = null;
    if (releaseContext) gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
