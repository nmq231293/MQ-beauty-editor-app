// The one render pipeline used for the screen and for exports (WGSL).
// Per output pixel: output position -> warp chain (liquify, body, face fields) ->
// sample the original -> hair looks -> hair volume (moved hair over the unwarped
// picture) -> colour adjustments -> optional mask view -> optional HDR gain.
// Person/hair masks live in source-image coordinates at the analysis size and are
// evaluated per pixel (guided-filter coefficients, Blur-Fusion colour), so they follow
// the warps and serve every output size.
// Pixels go in and out as raw working-space numbers (upload from getImageData,
// readback with copyTextureToBuffer), so no browser colour conversion touches them.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { get2d, workingColorSpace } from '../editor/canvas';
import type { AdjustState } from '../editor/editState';
import type { InternalGainMap } from '../hdr/gainmap';
import type { HairUniform } from '../hair/uniform';
import type { HairVolumeBase } from '../vision/volume';
import { GPU_BUF, GPU_MAP, GPU_TEX } from './device';

const SHADER = /* wgsl */ `
struct U {
  map: vec4f,      // a, bx, by, lod: image position (L units) = pos.xy * a + b
  size: vec4f,     // image w, h (L units), clear outside, passthrough
  adj: vec4f,      // exposure (stops), contrast, saturation, warmth
  flags: vec4f,    // warp, colour, gain, to sRGB
  layers: vec4f,   // grid cells per L unit of field 0 (liquify), 1 (body), 2 (face), 3 (hair volume); 0 = off
  gmin: vec4f,
  gmax: vec4f,
  gammaInv: vec4f,
  offSdr: vec4f,
  offHdr: vec4f,
  gmisc: vec4f,    // weight, channels
  mask: vec4f,     // view (0 off, 1 hair, 2 people, 3 person edges, 4 hair edges, 5 matte, 6 skin, 7 root-tip, 8 volume), selected person (-1 all), hair colour edit, working space is sRGB (else Display P3)
  // Hair look of person k: [4k] colour (OKLab) + on, [4k+1] tips colour + on,
  // [4k+2] ombre length, shine, amount, active, [4k+3].x volume on.
  hair: array<vec4f, 16>,
  // Colour model of person k (refine.ts hairColorModel): [4k] hair mu L a b, sd L,
  // [4k+1] hair sd a b, skin mu L a, [4k+2] skin mu b, sd L a b, [4k+3] gate, valid.
  hm: array<vec4f, 16>,
};
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var img: texture_2d<f32>;
@group(0) @binding(2) var gmTex: texture_2d<f32>;
@group(0) @binding(3) var smp: sampler;
@group(0) @binding(4) var f0: texture_2d<f32>;
@group(0) @binding(5) var f1: texture_2d<f32>;
@group(0) @binding(6) var f2: texture_2d<f32>;
@group(0) @binding(7) var mkP: texture_2d<f32>;  // person matte: guided-filter a.rgb, b
@group(0) @binding(8) var mkH: texture_2d<f32>;  // hair matte
@group(0) @binding(9) var fgP: texture_2d<f32>;  // Blur-Fusion blurred F / B (person)
@group(0) @binding(10) var bgP: texture_2d<f32>;
@group(0) @binding(11) var fgH: texture_2d<f32>; // same for hair
@group(0) @binding(12) var bgH: texture_2d<f32>;
@group(0) @binding(13) var own: texture_2d<f32>; // share of persons 0..3 (rgba)
@group(0) @binding(14) var ownH: texture_2d<f32>; // same, for hair (hair-only geodesic pass)
@group(0) @binding(15) var hairT: texture_2d<f32>; // r: root (0) -> tips (1) along the hair, g: hair meets face skin, b: inner face, a: low-res hair matte
@group(0) @binding(16) var f3: texture_2d<f32>;    // hair volume field

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  var p = array<vec2f, 3>(vec2f(-1.0, -3.0), vec2f(-1.0, 1.0), vec2f(3.0, 1.0));
  return vec4f(p[i], 0.0, 1.0);
}

// Backward displacement (L units) at p, bilinear between grid vertices (rg32float is not filterable).
fn field(t: texture_2d<f32>, n: f32, p: vec2f) -> vec2f {
  let dim = vec2i(textureDimensions(t));
  let g = clamp(p * n, vec2f(0.0), vec2f(dim - 1));
  let i0 = vec2i(floor(g));
  let i1 = min(i0 + 1, dim - 1);
  let f = g - vec2f(i0);
  let a = textureLoad(t, i0, 0).xy;
  let b = textureLoad(t, vec2i(i1.x, i0.y), 0).xy;
  let c = textureLoad(t, vec2i(i0.x, i1.y), 0).xy;
  let d = textureLoad(t, i1, 0).xy;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// Fixed order: the image is warped face -> body -> liquify, so going backwards from
// the output we undo liquify first.
fn warp(p: vec2f) -> vec2f {
  var q = p;
  if (u.layers.x > 0.0) { q += field(f0, u.layers.x, q); }
  if (u.layers.y > 0.0) { q += field(f1, u.layers.y, q); }
  if (u.layers.z > 0.0) { q += field(f2, u.layers.z, q); }
  return q;
}

fn toLinear22(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(2.2)); }
fn toGamma22(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(1.0 / 2.2)); }

fn adjust(c0: vec3f) -> vec3f {
  var lin = toLinear22(c0) * exp2(u.adj.x);
  lin *= vec3f(1.0 + 0.12 * u.adj.w, 1.0, 1.0 - 0.12 * u.adj.w);
  var c = toGamma22(lin);
  c = (c - 0.5) * u.adj.y + 0.5;
  let luma = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  return mix(vec3f(luma), c, u.adj.z);
}

// sRGB transfer (Display P3 uses the same curve), extended above 1.
fn toLin(c: vec3f) -> vec3f {
  return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045));
}
fn toEnc(l: vec3f) -> vec3f {
  let a = max(l, vec3f(0.0));
  return select(1.055 * pow(a, vec3f(1.0 / 2.4)) - 0.055, 12.92 * a, a <= vec3f(0.0031308));
}
const P3_TO_SRGB = mat3x3f(vec3f(1.2249, -0.0420, -0.0197), vec3f(-0.2247, 1.0419, -0.0786), vec3f(0.0, 0.0, 1.0979));

// alpha = a . I + b with the source colour I (fast guided filter, any resolution).
fn matte(t: texture_2d<f32>, uv: vec2f, i: vec3f) -> f32 {
  let k = textureSampleLevel(t, smp, uv, 0.0);
  return clamp(dot(k.rgb, i) + k.a, 0.0, 1.0);
}

// Share of the selected person here (selection < 0: every detected person).
fn owner(uv: vec2f) -> f32 { return ownerIn(own, uv); }
fn ownerHair(uv: vec2f) -> f32 { return ownerIn(ownH, uv); }
fn ownerIn(t: texture_2d<f32>, uv: vec2f) -> f32 {
  let o = textureSampleLevel(t, smp, uv, 0.0);
  if (u.mask.y < 0.0) { return min(1.0, o.r + o.g + o.b + o.a); }
  return dot(o, select(vec4f(0.0), vec4f(1.0), vec4i(i32(u.mask.y)) == vec4i(0, 1, 2, 3)));
}

// Foreground colour without the background mixed into soft edges (Blur-Fusion).
fn decontam(fg: texture_2d<f32>, bg: texture_2d<f32>, uv: vec2f, a: f32, i: vec3f) -> vec3f {
  let f = textureSampleLevel(fg, smp, uv, 0.0).rgb;
  let b = textureSampleLevel(bg, smp, uv, 0.0).rgb;
  return clamp(f + a * (i - a * f - (1.0 - a) * b), vec3f(0.0), vec3f(1.0));
}

// ---- hair colour (OKLab is defined on linear sRGB) ----
const SRGB_TO_P3 = mat3x3f(vec3f(0.822489, 0.0332, 0.017089), vec3f(0.177511, 0.9668, 0.072412), vec3f(0.0, 0.0, 0.910499));

fn cbrt(x: f32) -> f32 { return sign(x) * pow(abs(x), 1.0 / 3.0); }

fn toOklab(c: vec3f) -> vec3f {
  var l = toLin(c);
  if (u.mask.w < 0.5) { l = P3_TO_SRGB * l; }
  let lms = vec3f(
    dot(l, vec3f(0.4122214708, 0.5363325363, 0.0514459929)),
    dot(l, vec3f(0.2119034982, 0.6806995451, 0.1073969566)),
    dot(l, vec3f(0.0883024619, 0.2817188376, 0.6299787005)));
  let q = vec3f(cbrt(lms.x), cbrt(lms.y), cbrt(lms.z));
  return vec3f(
    dot(q, vec3f(0.2104542553, 0.7936177850, -0.0040720468)),
    dot(q, vec3f(1.9779984951, -2.4285922050, 0.4505937099)),
    dot(q, vec3f(0.0259040371, 0.7827717662, -0.8086757660)));
}

fn oklabToLin(lab: vec3f) -> vec3f {
  let q = vec3f(
    dot(lab, vec3f(1.0, 0.3963377774, 0.2158037573)),
    dot(lab, vec3f(1.0, -0.1055613458, -0.0638541728)),
    dot(lab, vec3f(1.0, -0.0894841775, -1.2914855480)));
  let lms = q * q * q;
  var l = vec3f(
    dot(lms, vec3f(4.0767416621, -3.3077115913, 0.2309699292)),
    dot(lms, vec3f(-1.2684380046, 2.6097574011, -0.3413193965)),
    dot(lms, vec3f(-0.0041960863, -0.7034186147, 1.7076147010)));
  if (u.mask.w < 0.5) { l = SRGB_TO_P3 * l; }
  return l;
}

// Out-of-gamut colours lose chroma (same lightness and hue) instead of being clipped
// per channel, which would shift the hue.
fn fromOklab(lab: vec3f) -> vec3f {
  var c = lab;
  var l = oklabToLin(c);
  for (var i = 0; i < 6; i++) {
    if (all(l >= vec3f(-0.001)) && all(l <= vec3f(1.001))) { break; }
    c = vec3f(c.x, c.yz * 0.8);
    l = oklabToLin(c);
  }
  return clamp(toEnc(l), vec3f(0.0), vec3f(1.0));
}

// Highlights roll off instead of clipping flat.
fn softTop(x: f32) -> f32 {
  if (x <= 0.88) { return max(x, 0.0); }
  return 0.88 + 0.12 * (1.0 - exp(-(x - 0.88) / 0.12));
}

// One hair pixel in a new colour, calibrated on reference exports (IMG_5673, IMG_6675):
// - the hair's mean lightness moves towards the colour's only part of the way, with
//   diminishing returns (dye on dark hair, not paint): mu' = mu + D (1 - exp(-gap / D));
// - the pixel keeps its offset from the mean (strands, shadows), scaled with the mean;
// - full target chroma, capped in dark strands (C <= 0.22 L) and eased in highlights.
// u = intensity (0..1) scales the lightness reach and the colour, so u = 0 is the original.
fn recolor(lab: vec3f, tgt: vec3f, mu: f32, sd: f32, u: f32) -> vec3f {
  let gap = tgt.x - mu;
  // Light "bleach" colours (silver, platinum, ash) go most of the way, like Meitu's;
  // mid-tone fashion colours keep the v0.7.1 calibration.
  let lift = mix(0.28, 0.9, smoothstep(0.62, 0.8, tgt.x));
  let reach = select(0.4, lift, gap > 0.0) * u;
  let m2 = mu + sign(gap) * reach * (1.0 - exp(-abs(gap) / max(reach, 1e-4)));
  // Texture: offsets scale with the lightness ratio when darkening; when lightening only
  // part of it (max 1.7), else grey strands and sheen go white.
  let ratio = (m2 + 0.05) / (mu + 0.05);
  let s = clamp(select(ratio, 1.0 + 0.6 * (ratio - 1.0), ratio > 1.0), 0.6, 1.7);
  let r = 3.0 * max(sd, 0.03); // offsets beyond ~3 sd are glare or grey hairs, not strand texture
  let l = softTop(m2 + s * r * tanh((lab.x - mu) / r));
  let ct = length(tgt.yz);
  let k = min(1.0, 1.25 * u);
  let c = min(ct * k, 0.22 * l) * (1.0 - 0.5 * smoothstep(0.82, 1.0, l));
  let ab = mix(lab.yz, tgt.yz * (c / max(ct, 1e-4)), k);
  return vec3f(l, ab);
}

// root: 0..1 where hair meets face skin; lightening is held back there (root shade), so
// the hairline keeps a visible edge instead of a pale veil.
fn hairLook(k: i32, lab: vec3f, t: f32, root: f32) -> vec3f {
  let c1 = u.hair[4 * k];
  let c2 = u.hair[4 * k + 1];
  let p = u.hair[4 * k + 2];
  let mu = u.hm[4 * k].x;
  let sd = u.hm[4 * k].w;
  var res = lab;
  if (c1.w > 0.5) { res = recolor(lab, c1.xyz, mu, sd, p.z); }
  if (c2.w > 0.5) {
    let st = 1.0 - p.x;
    res = mix(res, recolor(lab, c2.xyz, mu, sd, p.z), smoothstep(st - 0.18, st + 0.18, t));
  }
  if (p.y > 0.0) {
    // Shine: lift strands brighter than the hair's mean, a little more texture contrast.
    let hw = smoothstep(0.3, 2.2, (lab.x - mu) / max(sd, 0.02));
    let l = res.x + p.y * (0.35 * hw * (1.0 - res.x) + 0.12 * (lab.x - mu));
    res = vec3f(l, res.yz * (1.0 - 0.35 * p.y * hw));
  }
  if (res.x > lab.x) { res.x -= 0.3 * root * (res.x - lab.x); }
  return res;
}

// Share of hair in a pixel near face skin (person k's colour model): the pixel's position
// on the line from the local skin colour to the local hair colour (linear unmixing), i.e.
// how much of the pixel is hair. A two-class decision (v0.7) is not a mixing fraction:
// half-skin pixels at the hairline got the full edit and turned brighter than both hair
// and skin (a light outline). Local skin = the blurred background under the hair when it
// looks like this person's skin (shadowed forehead), else the skin mean. Skin shading and
// texture within ~1 skin spread along the line count as skin.
fn hairShare(k: i32, lab: vec3f, labF: vec3f, labB: vec3f) -> f32 {
  let m0 = u.hm[4 * k];
  let m1 = u.hm[4 * k + 1];
  let m2 = u.hm[4 * k + 2];
  let skinMu = vec3f(m1.zw, m2.x);
  let skinSd = m2.yzw;
  let sk = mix(labB, skinMu, smoothstep(2.0, 4.0, length((labB - skinMu) / skinSd)));
  // The blurred hair colour is itself part skin at the hairline: pull it to the hair class.
  let hr = mix(labF, m0.xyz, smoothstep(0.5, 1.5, length((labF - m0.xyz) / vec3f(m0.w, m1.xy))));
  let hs = hr - sk;
  let n = sqrt(max(dot(hs, hs), 1e-6));
  let t = clamp(dot(lab - sk, hs) / (n * n), 0.0, 1.0);
  let dead = clamp(skinSd.x / n, 0.0, 0.3);
  return clamp((t - dead) / (1.0 - dead), 0.0, 1.0);
}

// Hair alpha at full resolution. Where the segmenter sees only a soft blob (wisps
// against a wall), the guided filter gives a smooth alpha; there, with the local hair
// colour F and background colour B from Blur-Fusion, the pixel's own alpha is its
// position on the line from B to F: a = (I - B).(F - B) / |F - B|^2. Used only in the
// soft zone and when F and B differ enough; solid hair keeps the guided-filter alpha.
fn hairMatte(uv: vec2f, i: vec3f) -> f32 {
  let ag = matte(mkH, uv, i);
  if (ag < 0.002 || ag > 0.98) { return ag; }
  let f = textureSampleLevel(fgH, smp, uv, 0.0).rgb;
  let b = textureSampleLevel(bgH, smp, uv, 0.0).rgb;
  let fb = f - b;
  let n2 = dot(fb, fb);
  let ap = clamp(dot(i - b, fb) / max(n2, 1e-4), 0.0, 1.0);
  return mix(ag, ap, smoothstep(0.01, 0.04, n2) * (1.0 - smoothstep(0.85, 0.98, ag)));
}

// Hair alpha for the edit. Away from face skin: the segmentation matte. Where hair meets
// face skin (zone from refine.ts) and the colour model can tell hair from skin (gate),
// the matte only marks where hair may be and colour decides how much of the pixel is hair.
// Inside the face (brows, eyes, mouth) the matte is not boosted, only reduced on skin.
fn editAlpha(uv: vec2f, i: vec3f, labI: vec3f, labF: vec3f, o: vec4f) -> f32 {
  let ag = hairMatte(uv, i);
  let zt = textureSampleLevel(hairT, smp, uv, 0.0);
  let zone = zt.g;
  if (ag < 0.002 || zone < 0.002) { return ag; }
  let labB = toOklab(textureSampleLevel(bgH, smp, uv, 0.0).rgb);
  var share = 0.0;
  var gate = 0.0;
  var sw = 0.0;
  for (var k = 0; k < 4; k++) {
    let w = o[k];
    let g = u.hm[4 * k + 3].x;
    if (w > 0.002 && g > 0.0) {
      share += w * hairShare(k, labI, labF, labB);
      gate += w * g;
    }
    sw += w;
  }
  if (sw < 1e-3) { return ag; }
  share = share / sw;
  gate = gate / sw;
  let byColour = mix(smoothstep(0.02, 0.3, ag), ag, zt.b) * share;
  return mix(ag, byColour, zone * gate);
}

// How hair-coloured a pixel is for the owners here: 1 within 5 spreads of the hair class,
// 0 beyond 9 (wood, wall, clothes). Only used on the matte's soft edge, where the guided
// filter also gives some alpha to dark background next to dark hair.
fn hairColoured(labI: vec3f, o: vec4f) -> f32 {
  var g = 0.0;
  var sw = 0.0;
  for (var k = 0; k < 4; k++) {
    let w = o[k];
    let m0 = u.hm[4 * k];
    let m1 = u.hm[4 * k + 1];
    if (w > 0.002 && u.hm[4 * k + 3].y > 0.0) {
      let z = (labI - m0.xyz) / vec3f(m0.w, m1.xy);
      g += w * (1.0 - smoothstep(5.0, 9.0, length(z)));
      sw += w;
    }
  }
  return select(1.0, g / sw, sw > 1e-3);
}

// Recolour the decontaminated hair colour F and put it back with the hair alpha:
// I = a F + (1 - a) B, so the new pixel is I + a (F' - F). Each person's look is weighted
// by their share of the hair here.
fn hairEdit(i: vec3f, uv: vec2f) -> vec3f {
  let o = textureSampleLevel(ownH, smp, uv, 0.0);
  let labI = toOklab(i);
  let labF = toOklab(textureSampleLevel(fgH, smp, uv, 0.0).rgb);
  var a = editAlpha(uv, i, labI, labF, o);
  if (a < 0.002) { return i; }
  a *= mix(hairColoured(labI, o), 1.0, smoothstep(0.9, 0.98, hairMatte(uv, i)));
  let zt = textureSampleLevel(hairT, smp, uv, 0.0);
  let f = decontam(fgH, bgH, uv, a, i);
  let lab = toOklab(f);
  var d = vec3f(0.0);
  for (var k = 0; k < 4; k++) {
    let w = o[k];
    if (w > 0.002 && u.hair[4 * k + 2].w > 0.5) { d += w * (fromOklab(hairLook(k, lab, zt.r, zt.g)) - f); }
  }
  return clamp(i + a * d, vec3f(0.0), vec3f(1.0));
}

// Debug view 6: the edit's hair alpha; yellow where colour (skin, background) took it below the matte.
fn skinView(uv: vec2f, i: vec3f, c: vec3f) -> vec3f {
  let o = textureSampleLevel(ownH, smp, uv, 0.0);
  let ag = hairMatte(uv, i);
  let labI = toOklab(i);
  let a = editAlpha(uv, i, labI, toOklab(textureSampleLevel(fgH, smp, uv, 0.0).rgb), o) * mix(hairColoured(labI, o), 1.0, smoothstep(0.9, 0.98, ag));
  let cut = clamp(ag - a, 0.0, 1.0);
  return mix(mix(c, vec3f(1.0, 0.22, 0.55), 0.65 * a), vec3f(1.0, 0.85, 0.0), 0.8 * cut);
}

// ---- hair volume ----
// The volume field moves hair outward (backward map q1 = q0 + D(q0), D points into the
// person). Only the hair of people with Volume on is moved, and it is composited over
// the unwarped picture E0 (the normal output at q0), so background, skin and clothes
// never bend. With a = hair alpha and F = edited hair colour, E0 = a0 F0 + (1 - a0) B0,
// so the picture under that hair is B0 = (E0 - a0 F0) / (1 - a0), and the output is
// a F1 + (1 - a) B0 with a = max(a0, a1): hair only grows, never recedes. At D = 0 this
// is exactly E0.

// Share of the hair here that belongs to people with Volume on.
fn volOwners(uv: vec2f) -> f32 {
  let o = textureSampleLevel(ownH, smp, uv, 0.0);
  var w = 0.0;
  for (var k = 0; k < 4; k++) { w += o[k] * u.hair[4 * k + 3].x; }
  return min(w, 1.0);
}

// Hair alpha of those people (matte, haze test on the soft edge as in hairEdit).
fn volAlpha(uv: vec2f, i: vec3f) -> vec2f {
  let wv = volOwners(uv);
  if (wv < 0.002) { return vec2f(0.0); }
  let hm = hairMatte(uv, i);
  if (hm < 0.002) { return vec2f(0.0, hm); }
  let o = textureSampleLevel(ownH, smp, uv, 0.0);
  let hc = mix(hairColoured(toOklab(i), o), 1.0, smoothstep(0.9, 0.98, hm));
  return vec2f(hm * wv * hc, hm);
}

// Decontaminated hair colour of the Volume people, with their colour look applied.
fn volColour(uv: vec2f, i: vec3f, hm: f32) -> vec3f {
  let f = decontam(fgH, bgH, uv, hm, i);
  if (u.mask.z < 0.5) { return f; }
  let o = textureSampleLevel(ownH, smp, uv, 0.0);
  let zt = textureSampleLevel(hairT, smp, uv, 0.0);
  let lab = toOklab(f);
  var d = vec3f(0.0);
  var sw = 0.0;
  for (var k = 0; k < 4; k++) {
    let w = o[k] * u.hair[4 * k + 3].x;
    sw += w;
    if (w > 0.002 && u.hair[4 * k + 2].w > 0.5) { d += w * (fromOklab(hairLook(k, lab, zt.r, zt.g)) - f); }
  }
  return clamp(f + d / max(sw, 1e-3), vec3f(0.0), vec3f(1.0));
}

// Returns the composited colour and the moved-hair alpha a (a0 in w for the debug view).
struct Vol { c: vec3f, a: f32, a0: f32 };
fn volume(e0: vec3f, i0: vec3f, uv0: vec2f, uv1: vec2f) -> Vol {
  let v0 = volAlpha(uv0, i0);
  let i1 = textureSampleLevel(img, smp, uv1, u.map.w).rgb;
  let v1 = volAlpha(uv1, i1);
  let a = max(v0.x, v1.x);
  if (a < 0.002) { return Vol(e0, 0.0, v0.x); }
  let f1 = volColour(uv1, i1, v1.y);
  var under = e0;
  if (v0.x > 0.002) {
    let f0 = volColour(uv0, i0, v0.y);
    under = clamp((e0 - v0.x * f0) / max(1.0 - v0.x, 0.02), vec3f(0.0), vec3f(1.0));
  }
  return Vol(mix(under, f1, a), a, v0.x);
}

const KEY = vec3f(0.0, 0.85, 0.3);

fn maskView(uv: vec2f, i: vec3f, c: vec3f, vol: vec3f) -> vec3f {
  let v = u.mask.x;
  if (v > 8.5) {
    // Test view: raw edit alpha (r), segmentation matte (g), colour share zone (b).
    let o = textureSampleLevel(ownH, smp, uv, 0.0);
    let labI = toOklab(i);
    let ag = hairMatte(uv, i);
    let a = editAlpha(uv, i, labI, toOklab(textureSampleLevel(fgH, smp, uv, 0.0).rgb), o) * mix(hairColoured(labI, o), 1.0, smoothstep(0.9, 0.98, ag));
    return vec3f(a, ag, textureSampleLevel(hairT, smp, uv, 0.0).g);
  }
  if (v > 7.5) {
    // Volume: field strength (pink, full at 1.5% of the long side), new hair (green).
    let s = mix(c, vec3f(1.0, 0.22, 0.55), clamp(vol.x / 0.015, 0.0, 1.0) * 0.6);
    return mix(s, KEY, 0.75 * clamp(vol.y - vol.z, 0.0, 1.0));
  }
  if (v < 1.5) {
    let a = hairMatte(uv, i) * ownerHair(uv);
    return mix(c, vec3f(1.0, 0.22, 0.55), 0.6 * a);
  }
  if (v < 2.5) {
    let o = textureSampleLevel(own, smp, uv, 0.0);
    let a = matte(mkP, uv, i);
    let s = min(1.0, o.r + o.g + o.b + o.a);
    let tint = o.r * vec3f(1.0, 0.3, 0.55) + o.g * vec3f(0.2, 0.55, 1.0) + o.b * vec3f(1.0, 0.75, 0.15) + o.a * vec3f(0.3, 0.9, 0.5);
    let base = mix(c, vec3f(0.5), 0.45 * a * (1.0 - s)); // people nobody detected: grey
    return mix(base, tint / max(s, 1e-3), 0.55 * a * s);
  }
  if (v < 3.5) {
    let a = matte(mkP, uv, i);
    return mix(KEY, decontam(fgP, bgP, uv, a, i), a * owner(uv));
  }
  if (v < 4.5) {
    let a = hairMatte(uv, i);
    return mix(KEY, decontam(fgH, bgH, uv, a, i), a * ownerHair(uv));
  }
  if (v < 5.5) { return vec3f(matte(mkP, uv, i) * owner(uv)); }
  if (v < 6.5) { return skinView(uv, i, c); }
  return vec3f(textureSampleLevel(hairT, smp, uv, 0.0).r * hairMatte(uv, i));
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = pos.xy * u.map.x + u.map.yz;
  if (u.size.z > 0.5 && (any(p < vec2f(0.0)) || any(p > u.size.xy))) { return vec4f(0.0); }
  var q = p;
  if (u.flags.x > 0.5) { q = warp(p); }
  let uv = q / u.size.xy;
  var dh = vec2f(0.0);
  if (u.layers.w > 0.0) { dh = field(f3, u.layers.w, q); }
  let moved = dot(dh, dh) > 1e-14;
  let uv1 = (q + dh) / u.size.xy;
  let src = textureSampleLevel(img, smp, uv, u.map.w);
  if (u.size.w > 0.5) {
    // Passthrough: gain-map warp for export; moved hair by the low-res hair matte.
    if (!moved) { return src; }
    let a = max(textureSampleLevel(hairT, smp, uv, 0.0).a * volOwners(uv), textureSampleLevel(hairT, smp, uv1, 0.0).a * volOwners(uv1));
    return mix(src, textureSampleLevel(img, smp, uv1, u.map.w), a);
  }

  var c = src.rgb;
  if (u.mask.z > 0.5) { c = hairEdit(c, uv); }
  var vol = Vol(c, 0.0, 0.0);
  if (moved) {
    vol = volume(c, src.rgb, uv, uv1);
    c = vol.c;
  }
  if (u.flags.y > 0.5) { c = adjust(c); }
  c = clamp(c, vec3f(0.0), vec3f(1.0));
  if (u.mask.x > 0.5) { c = maskView(uv, src.rgb, c, vec3f(length(dh), vol.a, vol.a0)); }

  if (u.flags.z > 0.5) {
    // ISO 21496-1: HDR = (SDR + k_sdr) * 2^gain - k_hdr. The gain map follows the warp
    // (moved hair takes its own gain).
    var g = textureSampleLevel(gmTex, smp, uv, 0.0).rgb;
    if (vol.a > 0.0) { g = mix(g, textureSampleLevel(gmTex, smp, uv1, 0.0).rgb, vol.a); }
    if (u.gmisc.y < 2.0) { g = vec3f(g.r); }
    let logGain = mix(u.gmin.rgb, u.gmax.rgb, pow(g, u.gammaInv.rgb)) * u.gmisc.x;
    var hdr = (toLin(c) + u.offSdr.rgb) * exp2(logGain) - u.offHdr.rgb;
    if (u.flags.w > 0.5) { hdr = P3_TO_SRGB * hdr; }
    return vec4f(toEnc(hdr), 1.0);
  }
  if (u.flags.w > 0.5) { c = toEnc(clamp(P3_TO_SRGB * toLin(c), vec3f(0.0), vec3f(1.0))); }
  return vec4f(c, 1.0);
}`;

const MIP_SHADER = /* wgsl */ `
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var smp: sampler;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  var p = array<vec2f, 3>(vec2f(-1.0, -3.0), vec2f(-1.0, 1.0), vec2f(3.0, 1.0));
  return vec4f(p[i], 0.0, 1.0);
}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  // Centre of an output texel sits between 4 source texels: bilinear = 2x2 box filter.
  let dst = vec2f(textureDimensions(src)) * 0.5;
  return textureSampleLevel(src, smp, pos.xy / max(floor(dst), vec2f(1.0)), 0.0);
}`;

export const UNIFORM_BYTES = (48 + 64 + 64) * 4;

export interface Core {
  device: any;
  layout: any;
  sampler: any;
  dummyField: any;
  dummyGain: any;
  pipelines: Map<string, any>;
  mipPipeline: any;
  mipSampler: any;
}

const cores = new WeakMap<object, Core>();

export function getCore(device: any): Core {
  let core = cores.get(device);
  if (core) return core;
  const F = 2; // GPUShaderStage.FRAGMENT
  const layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: F, buffer: { type: 'uniform' } },
      { binding: 1, visibility: F, texture: { sampleType: 'float' } },
      { binding: 2, visibility: F, texture: { sampleType: 'float' } },
      { binding: 3, visibility: F, sampler: { type: 'filtering' } },
      { binding: 4, visibility: F, texture: { sampleType: 'unfilterable-float' } },
      { binding: 5, visibility: F, texture: { sampleType: 'unfilterable-float' } },
      { binding: 6, visibility: F, texture: { sampleType: 'unfilterable-float' } },
      ...[7, 8, 9, 10, 11, 12, 13, 14, 15].map((binding) => ({ binding, visibility: F, texture: { sampleType: 'float' } })),
      { binding: 16, visibility: F, texture: { sampleType: 'unfilterable-float' } },
    ],
  });
  const T = GPU_TEX();
  const dummyField = device.createTexture({ size: [1, 1], format: 'rg32float', usage: T.TEXTURE_BINDING | T.COPY_DST });
  device.queue.writeTexture({ texture: dummyField }, new Float32Array(2), { bytesPerRow: 8 }, [1, 1]);
  const dummyGain = device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: T.TEXTURE_BINDING | T.COPY_DST });
  device.queue.writeTexture({ texture: dummyGain }, new Uint8Array(4), { bytesPerRow: 4 }, [1, 1]);
  const mipModule = device.createShaderModule({ code: MIP_SHADER });
  core = {
    device,
    layout,
    sampler: device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' }),
    dummyField,
    dummyGain,
    pipelines: new Map(),
    mipPipeline: device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: mipModule, entryPoint: 'vs' },
      fragment: { module: mipModule, entryPoint: 'fs', targets: [{ format: 'rgba8unorm' }] },
    }),
    mipSampler: device.createSampler({ magFilter: 'linear', minFilter: 'linear' }),
  };
  cores.set(device, core);
  return core;
}

/** Render pipeline for an output format ('rgba16float' screen, 'rgba8unorm' export). */
export function pipelineFor(core: Core, format: string): any {
  let p = core.pipelines.get(format);
  if (!p) {
    const module = core.device.createShaderModule({ code: SHADER });
    p = core.device.createRenderPipeline({
      layout: core.device.createPipelineLayout({ bindGroupLayouts: [core.layout] }),
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: [{ format }] },
    });
    core.pipelines.set(format, p);
  }
  return p;
}

// ---- uniforms ----

export interface GainParams {
  gm: InternalGainMap;
}

export interface DrawParams {
  /** Image position (L units) = pixel position * a + (bx, by). */
  a: number;
  bx: number;
  by: number;
  lod: number;
  /** Image size in L units (long side = 1). */
  wl: number;
  hl: number;
  clearOutside: boolean;
  passthrough: boolean;
  adjust: AdjustState | null;
  /** Grid cells per L unit of each field layer (liquify, body, face, hair volume), 0 = off. */
  layers: [number, number, number, number];
  gain: InternalGainMap | null;
  toSrgb: boolean;
  /** Mask view (screen only): 0 off, 1 hair, 2 people, 3 person edges, 4 hair edges, 5 matte, 6 skin split, 7 hair root-tip, 8 volume. */
  maskView?: number;
  /** Selected person index, -1 = everyone. */
  person?: number;
  /** Hair looks, volume flags + colour model (hair/uniform.ts); needs the masks bound. */
  hair?: HairUniform | null;
}

function rep(v: number[]): [number, number, number, number] {
  return [v[0], v[Math.min(1, v.length - 1)], v[Math.min(2, v.length - 1)], 0];
}

export function writeUniforms(u: Float32Array, p: DrawParams): Float32Array {
  u.fill(0);
  u.set([p.a, p.bx, p.by, p.lod], 0);
  u.set([p.wl, p.hl, p.clearOutside ? 1 : 0, p.passthrough ? 1 : 0], 4);
  const a = p.adjust;
  if (a) u.set([(a.exposure / 100) * 1.5, 1 + (a.contrast / 100) * 0.5, 1 + a.saturation / 100, a.warmth / 100], 8);
  const warp = p.layers.slice(0, 3).some((n) => n > 0);
  u.set([warp ? 1 : 0, a ? 1 : 0, p.gain ? 1 : 0, p.toSrgb ? 1 : 0], 12);
  // The hair volume field needs the masks; without them it stays off.
  u.set([p.layers[0], p.layers[1], p.layers[2], p.hair ? p.layers[3] : 0], 16);
  if (p.gain) {
    const m = p.gain.metadata;
    u.set(rep(m.gainMapMin), 20);
    u.set(rep(m.gainMapMax), 24);
    u.set(rep(m.gamma.map((g) => 1 / (g || 1))), 28);
    u.set(rep(m.baseOffset), 32);
    u.set(rep(m.alternateOffset), 36);
    // Full weight: browsers do not report the display's current headroom, so the
    // system clips above it (Photos instead scales the gain down smoothly).
    u[40] = 1;
    u[41] = p.gain.channels;
  }
  u.set([p.maskView ?? 0, p.person ?? -1, p.hair?.looks ? 1 : 0, workingColorSpace() === 'srgb' ? 1 : 0], 44);
  if (p.hair) u.set(p.hair.data, 48);
  return u;
}

// ---- textures ----

/** Upload a 2D canvas as raw working-space numbers, in bands to limit transient memory. */
export function uploadCanvas(core: Core, canvas: HTMLCanvasElement, mips: boolean): any {
  const { device } = core;
  const w = canvas.width;
  const h = canvas.height;
  const levels = mips ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1;
  const T = GPU_TEX();
  const tex = device.createTexture({
    size: [w, h],
    format: 'rgba8unorm',
    mipLevelCount: levels,
    usage: T.TEXTURE_BINDING | T.COPY_DST | (mips ? T.RENDER_ATTACHMENT : 0),
  });
  const cs = workingColorSpace();
  const ctx = get2d(canvas, cs);
  const band = Math.max(1, Math.floor((4 << 20) / (w * 4)));
  for (let y = 0; y < h; y += band) {
    const bh = Math.min(band, h - y);
    const data = ctx.getImageData(0, y, w, bh, { colorSpace: cs }).data;
    device.queue.writeTexture({ texture: tex, origin: [0, y] }, data, { bytesPerRow: w * 4 }, [w, bh]);
  }
  if (levels > 1) generateMips(core, tex, levels);
  return tex;
}

function generateMips(core: Core, tex: any, levels: number): void {
  const { device } = core;
  const enc = device.createCommandEncoder();
  for (let l = 1; l < levels; l++) {
    const bind = device.createBindGroup({
      layout: core.mipPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: tex.createView({ baseMipLevel: l - 1, mipLevelCount: 1 }) },
        { binding: 1, resource: core.mipSampler },
      ],
    });
    const pass = enc.beginRenderPass({
      colorAttachments: [{ view: tex.createView({ baseMipLevel: l, mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }],
    });
    pass.setPipeline(core.mipPipeline);
    pass.setBindGroup(0, bind);
    pass.draw(3);
    pass.end();
  }
  device.queue.submit([enc.finish()]);
}

/** Gain map in internal form -> texture (r8unorm for 1 channel, rgba8unorm for 3). */
export function uploadGainMap(core: Core, gm: InternalGainMap): any {
  const T = GPU_TEX();
  const rgba = gm.channels === 3;
  const tex = core.device.createTexture({ size: [gm.width, gm.height], format: rgba ? 'rgba8unorm' : 'r8unorm', usage: T.TEXTURE_BINDING | T.COPY_DST });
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
  core.device.queue.writeTexture({ texture: tex }, data, { bytesPerRow: gm.width * (rgba ? 4 : 1) }, [gm.width, gm.height]);
  return tex;
}

/** Minimal view of a warp field for upload. */
export interface FieldData {
  fw: number;
  fh: number;
  n: number;
  data: Float32Array;
}

export function createFieldTexture(core: Core, f: FieldData): any {
  const T = GPU_TEX();
  const tex = core.device.createTexture({ size: [f.fw, f.fh], format: 'rg32float', usage: T.TEXTURE_BINDING | T.COPY_DST });
  writeFieldRect(core, tex, f, 0, 0, f.fw - 1, f.fh - 1);
  return tex;
}

/** Upload the inclusive vertex rectangle (x0, y0)-(x1, y1). */
export function writeFieldRect(core: Core, tex: any, f: FieldData, x0: number, y0: number, x1: number, y1: number): void {
  core.device.queue.writeTexture(
    { texture: tex, origin: [x0, y0] },
    f.data,
    { offset: (y0 * f.fw + x0) * 8, bytesPerRow: f.fw * 8 },
    [x1 - x0 + 1, y1 - y0 + 1],
  );
}

/** GPU copies of a photo's person layer (all at the analysis size). */
export interface MaskTextures {
  coefP: any;
  coefH: any;
  fgP: any;
  bgP: any;
  fgH: any;
  bgH: any;
  own: any;
  ownH: any;
  hairT: any;
}

export interface MaskData {
  w: number;
  h: number;
  coefPerson: Uint16Array;
  coefHair: Uint16Array;
  fgPerson: Uint8Array;
  bgPerson: Uint8Array;
  fgHair: Uint8Array;
  bgHair: Uint8Array;
  own: Uint8Array;
  ownHair: Uint8Array;
  hairT: Uint8Array;
  /** Hair/skin colour model per person (refine.ts hairColorModel). */
  hairModel: Float32Array;
  /** Hair volume base fields (vision/volume.ts). */
  hairVol: HairVolumeBase;
  ow: number;
  oh: number;
}

export function uploadMasks(core: Core, m: MaskData): MaskTextures {
  const T = GPU_TEX();
  const tex = (w: number, h: number, format: string, data: ArrayBufferView, bpp: number) => {
    const t = core.device.createTexture({ size: [w, h], format, usage: T.TEXTURE_BINDING | T.COPY_DST });
    core.device.queue.writeTexture({ texture: t }, data, { bytesPerRow: w * bpp }, [w, h]);
    return t;
  };
  return {
    coefP: tex(m.w, m.h, 'rgba16float', m.coefPerson, 8),
    coefH: tex(m.w, m.h, 'rgba16float', m.coefHair, 8),
    fgP: tex(m.w, m.h, 'rgba8unorm', m.fgPerson, 4),
    bgP: tex(m.w, m.h, 'rgba8unorm', m.bgPerson, 4),
    fgH: tex(m.w, m.h, 'rgba8unorm', m.fgHair, 4),
    bgH: tex(m.w, m.h, 'rgba8unorm', m.bgHair, 4),
    own: tex(m.ow, m.oh, 'rgba8unorm', m.own, 4),
    ownH: tex(m.ow, m.oh, 'rgba8unorm', m.ownHair, 4),
    hairT: tex(m.ow, m.oh, 'rgba8unorm', m.hairT, 4),
  };
}

export function destroyMasks(m: MaskTextures | null): void {
  if (m) for (const t of Object.values(m)) t.destroy();
}

export function makeBindGroup(core: Core, uniform: any, image: any, gain: any | null, fields: (any | null)[], masks: MaskTextures | null = null): any {
  const d = core.dummyGain;
  const mk = masks ?? { coefP: d, coefH: d, fgP: d, bgP: d, fgH: d, bgH: d, own: d, ownH: d, hairT: d };
  return core.device.createBindGroup({
    layout: core.layout,
    entries: [
      { binding: 0, resource: { buffer: uniform } },
      { binding: 1, resource: image.createView() },
      { binding: 2, resource: (gain ?? core.dummyGain).createView() },
      { binding: 3, resource: core.sampler },
      { binding: 4, resource: (fields[0] ?? core.dummyField).createView() },
      { binding: 5, resource: (fields[1] ?? core.dummyField).createView() },
      { binding: 6, resource: (fields[2] ?? core.dummyField).createView() },
      { binding: 16, resource: (fields[3] ?? core.dummyField).createView() },
      ...[mk.coefP, mk.coefH, mk.fgP, mk.bgP, mk.fgH, mk.bgH, mk.own, mk.ownH, mk.hairT].map((t, i) => ({ binding: 7 + i, resource: t.createView() })),
    ],
  });
}

/**
 * Read an rgba8unorm texture back in bands of rows. `onBand` gets tightly packed
 * RGBA rows (valid only during the call).
 */
export async function readTexture(core: Core, tex: any, w: number, h: number, onBand: (y: number, rows: number, rgba: Uint8ClampedArray) => void): Promise<void> {
  const { device } = core;
  const bpr = Math.ceil((w * 4) / 256) * 256;
  const band = Math.max(1, Math.min(h, Math.floor((8 << 20) / bpr)));
  const B = GPU_BUF();
  const buf = device.createBuffer({ size: bpr * band, usage: B.COPY_DST | B.MAP_READ });
  const packed = new Uint8ClampedArray(w * 4 * band);
  try {
    for (let y = 0; y < h; y += band) {
      const rows = Math.min(band, h - y);
      const enc = device.createCommandEncoder();
      enc.copyTextureToBuffer({ texture: tex, origin: [0, y] }, { buffer: buf, bytesPerRow: bpr, rowsPerImage: rows }, [w, rows]);
      device.queue.submit([enc.finish()]);
      await buf.mapAsync(GPU_MAP().READ, 0, bpr * rows);
      const src = new Uint8Array(buf.getMappedRange(0, bpr * rows));
      for (let r = 0; r < rows; r++) packed.set(src.subarray(r * bpr, r * bpr + w * 4), r * w * 4);
      buf.unmap();
      onBand(y, rows, packed.subarray(0, rows * w * 4));
    }
  } finally {
    buf.destroy();
  }
}
