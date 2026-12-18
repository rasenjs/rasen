/**
 * Procedural sky — the original's `src/render/sky.js`.
 *
 * A 2×2×2 box centred on the camera, drawn with a custom fragment shader that
 * builds the cloud deck, the sun aureole and the horizon glow from a 256×256
 * noise texture. The shader is GLSL ES 3.00 (the material pass compiles it
 * directly).
 */

import { sceneWgsl, type BitmapSource } from '@rasenjs/gfx'
import { SKY_COLORS, SUN_LIGHT } from './config.ts'
import type { MeshGeometry } from './tools/geometry.ts'
import { glsl, wgsl } from './tools/shader-tags.ts'

/** 256×256 RGBA noise texture (the original's `createNoiseTexture`). */
export function createNoiseTexture(): BitmapSource {
  const size = 256
  const bytes = new Uint8Array(size * size * 4)
  let state = 2654435769
  const next = (): number => {
    state ^= state << 13
    state >>>= 0
    state ^= state >>> 17
    state ^= state << 5
    state >>>= 0
    return state / 4294967296
  }
  for (let i = 0; i < size * size; i++) {
    bytes[i * 4] = next() * 256
    bytes[i * 4 + 1] = next() * 256
    bytes[i * 4 + 2] = next() * 256
    bytes[i * 4 + 3] = 255
  }
  return { width: size, height: size, bytes }
}

/** Repeat + linear sampling for the sky noise (GL enum values). */
export const NOISE_TEXTURE_OPTIONS = {
  wrapS: 0x2901, // REPEAT
  wrapT: 0x2901,
  minFilter: 0x2601, // LINEAR
  magFilter: 0x2601,
}

/** A 2×2×2 box — the sky shell. */
export const SKY_GEOMETRY: MeshGeometry = (() => {
  // The material pass draws a flat vertex list (no index buffer), so each face
  // is emitted as two triangles. Winding is inward: the camera sits inside the
  // box, so the far-side faces are front-facing and `cull: 'back'` keeps them
  // (the original uses three.js `BackSide`, which is the same thing).
  const vertices: number[] = []
  const faces: Array<Array<[number, number, number]>> = [
    // +X
    [[1, -1, -1], [1, -1, 1], [1, 1, 1], [1, 1, -1]],
    // -X
    [[-1, -1, 1], [-1, -1, -1], [-1, 1, -1], [-1, 1, 1]],
    // +Y
    [[-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1]],
    // -Y
    [[-1, -1, 1], [1, -1, 1], [1, -1, -1], [-1, -1, -1]],
    // +Z
    [[-1, -1, 1], [-1, 1, 1], [1, 1, 1], [1, -1, 1]],
    // -Z
    [[1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, -1]],
  ]
  for (const [a, b, c, d] of faces) {
    // Emit two triangles per face: (a, b, c) and (a, c, d).
    for (const vertex of [a, b, c, a, c, d]) vertices.push(vertex[0], vertex[1], vertex[2])
  }
  return { vertices: new Float32Array(vertices) }
})()

/** GLSL vertex shader for the sky shell (rotation-only view transform). */
export const SKY_VERTEX = glsl`#version 300 es
in vec3 a_position;
uniform mat4 u_projection;
uniform mat4 u_view;
out vec3 vDir;
void main() {
  vDir = a_position;
  // Rotation-only view transform: the sky shell is always centred on the
  // active camera (the original's mat3(viewMatrix) * position), so the
  // planar reflection pass sees the same sky from its mirrored camera.
  vec4 p = u_projection * vec4(mat3(u_view) * a_position, 1.0);
  gl_Position = p.xyww;
}`

const SKY_NOISE_GLSL = glsl`
uniform sampler2D tNoise;
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return texture(tNoise, (i + f + 0.5) / 256.0).r; }
float fbm5(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++){ s += a * n2(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.3; a *= 0.5; } return s / 0.96875; }
float fbm3(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 3; i++){ s += a * n2(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.3; a *= 0.5; } return s / 0.875; }
`

const SKY_COLOR_GLSL = glsl`
uniform vec3 uSunDir, uZen, uHor, uHorAway, uSunCol;
float skyToSun(vec3 d){ return clamp(dot(normalize(d.xz + vec2(1e-5)), normalize(uSunDir.xz)) * 0.5 + 0.5, 0.0, 1.0); }
vec3 horizonColor(vec3 d){
  float ts = skyToSun(d);
  vec3 c = mix(uHorAway, uHorAway * 1.25 + vec3(0.05, 0.03, 0.02), smoothstep(0.2, 0.75, ts));
  c = mix(c, uHor * vec3(1.9, 1.55, 1.2), pow(ts, 6.0));
  c = mix(c, vec3(1.0, 0.60, 0.24) * 3.4, pow(ts, 34.0));
  return c;
}
`

/** GLSL fragment shader for the procedural sky (cloud deck, sun, horizon). */
export const SKY_FRAGMENT = glsl`#version 300 es
precision highp float;
in vec3 vDir;
out vec4 fragColor;
uniform float uTime, uEnv, uFlash, uExposure, uTonemap;
uniform vec3 uFlashDir;
${SKY_NOISE_GLSL}
${SKY_COLOR_GLSL}

void main(){
  vec3 d = normalize(vDir);
  float h = max(d.y, 0.0);
  float mu = dot(d, uSunDir);
  float s = max(mu, 0.0);
  float ts = skyToSun(d);

  // ---- clear sky behind / below the deck ----
  vec3 hc = horizonColor(d);
  vec3 midC = mix(vec3(0.15, 0.24, 0.36), vec3(0.72, 0.50, 0.34), pow(ts, 3.0));
  vec3 clearC = mix(hc, midC, smoothstep(0.0, 0.17, h));
  clearC = mix(clearC, vec3(0.085, 0.145, 0.24), smoothstep(0.10, 0.5, h));
  clearC += uSunCol * vec3(1.0, 0.86, 0.68) * (pow(s, 8.0) * 0.14 + pow(s, 64.0) * 0.55 + pow(s, 600.0) * 2.2 + pow(s, 6000.0) * 14.0);

  // ---- cloud deck ----
  vec2 cuv = d.xz / (h + 0.10) * vec2(0.62, 0.95);
  vec2 wind = vec2(-0.012, 0.004) * uTime;
  vec2 q = cuv + wind;
  float warp = fbm3(q * 0.45 + 7.1);
  vec2 qq = q + (warp - 0.5) * 1.3;
  float dens = fbm5(qq);
  float ridg = 1.0 - abs(2.0 * fbm3(qq * 3.1 + 5.0) - 1.0);
  dens = dens * 0.86 + (ridg - 0.6) * 0.16 * smoothstep(0.03, 0.25, h);
  float big = n2(q * 0.19 + 3.7);
  float body = dens * 0.74 + big * 0.36;
  float cov = smoothstep(0.31, 0.50, body);
  float edge = mix(0.030, 0.285, pow(ts, 1.7));
  float rag = (n2(q * 0.9 + 11.0) - 0.5) * 0.16 + (dens - 0.5) * 0.10;
  float deck = smoothstep(edge - 0.035, edge + 0.11, h + rag * (0.35 + ts));
  cov *= deck;
  float hole = smoothstep(0.972, 0.9985, mu + (dens - 0.5) * 0.012);
  cov *= 1.0 - 0.93 * hole;
  float scud = smoothstep(0.55, 0.85, fbm3(q * vec2(0.55, 1.9) + 31.0)) * (1.0 - deck) * smoothstep(0.02, 0.10, h) * 0.55 * (1.0 - 0.8 * hole);

  // lighting: density gradient toward the sun = self shadowing of the underside relief
  vec2 sd = normalize(uSunDir.xz);
  float densS = fbm5(qq + sd * 0.22);
  float relief = clamp((dens - densS) * 4.5 + 0.5, 0.0, 1.0);
  float thick = smoothstep(0.40, 0.72, body);
  vec3 cool = mix(vec3(0.155, 0.195, 0.255), vec3(0.030, 0.042, 0.064), thick);
  cool *= 0.55 + 0.9 * relief * relief;
  cool += vec3(0.07, 0.10, 0.15) * pow(1.0 - thick, 3.0);
  float nearSun = pow(ts, 5.0) * exp(-max(h - edge, 0.0) * 4.5) * 0.9 + pow(s, 7.0) * 0.9;
  vec3 warm = (uHor * vec3(1.30, 0.66, 0.40)) * nearSun * (0.05 + 2.2 * relief * relief * relief) * 1.15;
  float rim = cov * (1.0 - cov) * 4.0;
  warm += uSunCol * rim * pow(ts, 4.0) * (0.5 + 1.6 * pow(s, 6.0)) * (1.0 - 0.85 * hole);
  vec3 cloudC = cool + warm;
  float fl = uFlash * pow(max(dot(d, uFlashDir), 0.0), 5.0);
  cloudC += vec3(0.55, 0.68, 1.0) * fl * (0.4 + 2.2 * dens * dens);
  cloudC = mix(cloudC, hc * 0.55 + cloudC * 0.45, exp(-h * 11.0));

  vec3 col = mix(clearC, cloudC, cov * 0.985);
  vec3 scudC = mix(vec3(0.10, 0.11, 0.14), uHor * 1.5, pow(ts, 3.0)) + uSunCol * pow(s, 24.0) * 2.0;
  col = mix(col, scudC, scud);

  float veil = (1.0 - cov * 0.92) * (1.0 - scud * 0.7);
  float disk = smoothstep(0.999905, 0.999955, mu);
  col += vec3(1.0, 0.80, 0.52) * disk * 110.0 * veil * (1.0 - uEnv);

  if (d.y < 0.0) {
    float t = clamp(-d.y * 5.0, 0.0, 1.0);
    vec3 low = mix(uHorAway * 0.42, vec3(0.060, 0.064, 0.070), uEnv);
    low += uHor * 0.55 * pow(ts, 6.0) * exp(d.y * 7.0);
    col = mix(hc + uSunCol * pow(s, 48.0) * 1.5, low, smoothstep(0.0, 1.0, t));
  }
  col = mix(col, min(col, vec3(6.0)), uEnv);
  if (uTonemap > 0.5) {
    vec3 x = max(col * uExposure, vec3(0.0));
    const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
    x = clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
    col = pow(x, vec3(1.0 / 2.2));
  }
  fragColor = vec4(max(col, vec3(0.0)), 1.0);
}`

/** Uniform declarations consumed by {@link SKY_FRAGMENT}. */
export const SKY_UNIFORMS = [
  { name: 'uTime', type: 'float' as const },
  { name: 'uEnv', type: 'float' as const },
  { name: 'uFlash', type: 'float' as const },
  { name: 'uExposure', type: 'float' as const },
  { name: 'uTonemap', type: 'float' as const },
  { name: 'uFlashDir', type: 'vec3' as const },
  { name: 'uSunDir', type: 'vec3' as const },
  { name: 'uZen', type: 'vec3' as const },
  { name: 'uHor', type: 'vec3' as const },
  { name: 'uHorAway', type: 'vec3' as const },
  { name: 'uSunCol', type: 'vec3' as const },
]

/** Sampler names consumed by {@link SKY_FRAGMENT}. */
export const SKY_SAMPLERS = ['tNoise'] as const

/**
 * Per-frame uniform values for the sky material.
 *
 * @param time - Sky animation time in seconds.
 * @param exposure - Exposure multiplier when tone mapping is done in-shader.
 * @param tonemap - 1 to apply ACES + gamma in-shader, 0 when post owns it.
 */
export function skyValues(time: number, exposure = 1, tonemap = 1): Record<string, number | readonly number[]> {
  return {
    uTime: time,
    uEnv: 0,
    uFlash: 0,
    uExposure: exposure,
    uTonemap: tonemap,
    uFlashDir: [-0.5, 0.5, -0.7],
    uSunDir: [SUN_LIGHT.dir.x, SUN_LIGHT.dir.y, SUN_LIGHT.dir.z],
    uZen: [...SKY_COLORS.zenith],
    uHor: [...SKY_COLORS.horizon],
    uHorAway: [...SKY_COLORS.horizonAway],
    uSunCol: [...SUN_LIGHT.color],
  }
}

// --- WGSL twin (WebGPU path) -----------------------------------------------

const SKY_WGSL_COMMON = wgsl`
${sceneWgsl(wgsl`
  uTime: vec4<f32>,
  uEnv: vec4<f32>,
  uFlash: vec4<f32>,
  uExposure: vec4<f32>,
  uTonemap: vec4<f32>,
  uFlashDir: vec4<f32>,
  uSunDir: vec4<f32>,
  uZen: vec4<f32>,
  uHor: vec4<f32>,
  uHorAway: vec4<f32>,
  uSunCol: vec4<f32>,
`)}

@group(0) @binding(1) var tNoise: texture_2d<f32>;
@group(0) @binding(2) var s_tNoise: sampler;

fn n2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f0 = fract(p);
  let f = f0 * f0 * (3.0 - 2.0 * f0);
  // The noise texture has no mip chain; level 0 matches the GLSL implicit LOD.
  return textureSampleLevel(tNoise, s_tNoise, (i + f + 0.5) / 256.0, 0.0).r;
}

fn fbm5(pIn: vec2<f32>) -> f32 {
  var p = pIn;
  var a = 0.5;
  var s = 0.0;
  for (var i = 0; i < 5; i = i + 1) {
    s = s + a * n2(p);
    p = vec2<f32>(1.6 * p.x - 1.2 * p.y, 1.2 * p.x + 1.6 * p.y) + 17.3;
    a = a * 0.5;
  }
  return s / 0.96875;
}

fn fbm3(pIn: vec2<f32>) -> f32 {
  var p = pIn;
  var a = 0.5;
  var s = 0.0;
  for (var i = 0; i < 3; i = i + 1) {
    s = s + a * n2(p);
    p = vec2<f32>(1.6 * p.x - 1.2 * p.y, 1.2 * p.x + 1.6 * p.y) + 17.3;
    a = a * 0.5;
  }
  return s / 0.875;
}

fn skyToSun(d: vec3<f32>) -> f32 {
  return clamp(dot(normalize(d.xz + vec2<f32>(1e-5)), normalize(u.uSunDir.xz)) * 0.5 + 0.5, 0.0, 1.0);
}

fn horizonColor(d: vec3<f32>) -> vec3<f32> {
  let ts = skyToSun(d);
  var c = mix(u.uHorAway.xyz, u.uHorAway.xyz * 1.25 + vec3<f32>(0.05, 0.03, 0.02), smoothstep(0.2, 0.75, ts));
  c = mix(c, u.uHor.xyz * vec3<f32>(1.9, 1.55, 1.2), pow(ts, 6.0));
  c = mix(c, vec3<f32>(1.0, 0.60, 0.24) * 3.4, pow(ts, 34.0));
  return c;
}
`

/** WGSL vertex shader for the sky shell (WebGPU twin of {@link SKY_VERTEX}). */
export const SKY_VERTEX_WGSL = wgsl`${SKY_WGSL_COMMON}
struct SkyVaryings {
  @builtin(position) position: vec4<f32>,
  @location(0) vDir: vec3<f32>,
};

@vertex
fn vertexMain(@location(0) a_position: vec3<f32>) -> SkyVaryings {
  var out: SkyVaryings;
  out.vDir = a_position;
  // Rotation-only view transform: the sky shell is always centred on the
  // active camera (the original's mat3(viewMatrix) * position), so the
  // planar reflection pass sees the same sky from its mirrored camera.
  let m3 = mat3x3<f32>(u.u_view[0].xyz, u.u_view[1].xyz, u.u_view[2].xyz);
  let p = u.u_projection * vec4<f32>(m3 * a_position, 1.0);
  out.position = vec4<f32>(p.xy, p.w, p.w);
  return out;
}
`

/** WGSL fragment shader for the sky (WebGPU twin of {@link SKY_FRAGMENT}). */
export const SKY_FRAGMENT_WGSL = wgsl`
struct SkyFragIn {
  @builtin(position) fragPos: vec4<f32>,
  @location(0) vDir: vec3<f32>,
};

@fragment
fn fragmentMain(in: SkyFragIn) -> @location(0) vec4<f32> {
  let d = normalize(in.vDir);
  let h = max(d.y, 0.0);
  let mu = dot(d, u.uSunDir.xyz);
  let s = max(mu, 0.0);
  let ts = skyToSun(d);

  // ---- clear sky behind / below the deck ----
  let hc = horizonColor(d);
  let midC = mix(vec3<f32>(0.15, 0.24, 0.36), vec3<f32>(0.72, 0.50, 0.34), pow(ts, 3.0));
  var clearC = mix(hc, midC, smoothstep(0.0, 0.17, h));
  clearC = mix(clearC, vec3<f32>(0.085, 0.145, 0.24), smoothstep(0.10, 0.5, h));
  clearC = clearC + u.uSunCol.xyz * vec3<f32>(1.0, 0.86, 0.68) * (pow(s, 8.0) * 0.14 + pow(s, 64.0) * 0.55 + pow(s, 600.0) * 2.2 + pow(s, 6000.0) * 14.0);

  // ---- cloud deck ----
  let cuv = d.xz / (h + 0.10) * vec2<f32>(0.62, 0.95);
  let wind = vec2<f32>(-0.012, 0.004) * u.uTime.x;
  let q = cuv + wind;
  let warp = fbm3(q * 0.45 + 7.1);
  let qq = q + (warp - 0.5) * 1.3;
  var dens = fbm5(qq);
  let ridg = 1.0 - abs(2.0 * fbm3(qq * 3.1 + 5.0) - 1.0);
  dens = dens * 0.86 + (ridg - 0.6) * 0.16 * smoothstep(0.03, 0.25, h);
  let big = n2(q * 0.19 + 3.7);
  let body = dens * 0.74 + big * 0.36;
  var cov = smoothstep(0.31, 0.50, body);
  let edge = mix(0.030, 0.285, pow(ts, 1.7));
  let rag = (n2(q * 0.9 + 11.0) - 0.5) * 0.16 + (dens - 0.5) * 0.10;
  let deck = smoothstep(edge - 0.035, edge + 0.11, h + rag * (0.35 + ts));
  cov = cov * deck;
  let hole = smoothstep(0.972, 0.9985, mu + (dens - 0.5) * 0.012);
  cov = cov * (1.0 - 0.93 * hole);
  let scud = smoothstep(0.55, 0.85, fbm3(q * vec2<f32>(0.55, 1.9) + 31.0)) * (1.0 - deck) * smoothstep(0.02, 0.10, h) * 0.55 * (1.0 - 0.8 * hole);

  // lighting: density gradient toward the sun = self shadowing of the underside relief
  let sd = normalize(u.uSunDir.xz);
  let densS = fbm5(qq + sd * 0.22);
  let relief = clamp((dens - densS) * 4.5 + 0.5, 0.0, 1.0);
  let thick = smoothstep(0.40, 0.72, body);
  var cool = mix(vec3<f32>(0.155, 0.195, 0.255), vec3<f32>(0.030, 0.042, 0.064), thick);
  cool = cool * (0.55 + 0.9 * relief * relief);
  cool = cool + vec3<f32>(0.07, 0.10, 0.15) * pow(1.0 - thick, 3.0);
  let nearSun = pow(ts, 5.0) * exp(-max(h - edge, 0.0) * 4.5) * 0.9 + pow(s, 7.0) * 0.9;
  var warm = (u.uHor.xyz * vec3<f32>(1.30, 0.66, 0.40)) * nearSun * (0.05 + 2.2 * relief * relief * relief) * 1.15;
  let rim = cov * (1.0 - cov) * 4.0;
  warm = warm + u.uSunCol.xyz * rim * pow(ts, 4.0) * (0.5 + 1.6 * pow(s, 6.0)) * (1.0 - 0.85 * hole);
  var cloudC = cool + warm;
  let fl = u.uFlash.x * pow(max(dot(d, u.uFlashDir.xyz), 0.0), 5.0);
  cloudC = cloudC + vec3<f32>(0.55, 0.68, 1.0) * fl * (0.4 + 2.2 * dens * dens);
  cloudC = mix(cloudC, hc * 0.55 + cloudC * 0.45, exp(-h * 11.0));

  var col = mix(clearC, cloudC, cov * 0.985);
  let scudC = mix(vec3<f32>(0.10, 0.11, 0.14), u.uHor.xyz * 1.5, pow(ts, 3.0)) + u.uSunCol.xyz * pow(s, 24.0) * 2.0;
  col = mix(col, scudC, scud);

  let veil = (1.0 - cov * 0.92) * (1.0 - scud * 0.7);
  let disk = smoothstep(0.999905, 0.999955, mu);
  col = col + vec3<f32>(1.0, 0.80, 0.52) * disk * 110.0 * veil * (1.0 - u.uEnv.x);

  if (d.y < 0.0) {
    let t = clamp(-d.y * 5.0, 0.0, 1.0);
    var low = mix(u.uHorAway.xyz * 0.42, vec3<f32>(0.060, 0.064, 0.070), u.uEnv.x);
    low = low + u.uHor.xyz * 0.55 * pow(ts, 6.0) * exp(d.y * 7.0);
    col = mix(hc + u.uSunCol.xyz * pow(s, 48.0) * 1.5, low, smoothstep(0.0, 1.0, t));
  }
  col = mix(col, min(col, vec3<f32>(6.0)), u.uEnv.x);
  if (u.uTonemap.x > 0.5) {
    var x = max(col * u.uExposure.x, vec3<f32>(0.0));
    let a = 2.51;
    let b = 0.03;
    let c = 2.43;
    let d0 = 0.59;
    let e = 0.14;
    x = clamp((x * (a * x + b)) / (x * (c * x + d0) + e), vec3<f32>(0.0), vec3<f32>(1.0));
    col = pow(x, vec3<f32>(1.0 / 2.2));
  }
  return vec4<f32>(max(col, vec3<f32>(0.0)), 1.0);
}
`

/** Combined WGSL module (vertex + fragment) for the sky material. */
export const SKY_WGSL = `${SKY_VERTEX_WGSL}${SKY_FRAGMENT_WGSL}`
