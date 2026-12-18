/**
 * Canvas-textured labels — the original's `mats.label()`.
 *
 * The crane's "SALTLINE 04" and the ship's "KITTIWAKE" are transparent canvas
 * textures drawn with a lit, alpha-blended material. The texture is generated
 * once per (text, font, colour, distress) and cached. The shader mirrors the
 * surface shader's sun + analytic-sky lighting so the labels sit in the same
 * light as the hull and crane, and leaves tone mapping / sRGB to the post
 * chain.
 */

import { com, type Mountable } from '@rasenjs/core'
import { sceneWgsl, type GfxNode } from '@rasenjs/gfx'
import type { BitmapSource, TextureOptions } from '@rasenjs/gfx'
import { surfaceEnv } from '../materials/index.ts'
import type { LabelDraw } from './backdrop-geometry.ts'
import { glsl, wgsl } from '../tools/shader-tags.ts'

const LABEL_VERTEX = glsl`#version 300 es
in vec3 a_position;
in vec3 a_normal;
in vec2 a_uv;
uniform mat4 u_viewProj;
uniform mat4 u_model;
out vec2 vUv;
out vec3 vNormal;
out vec3 vWorldPos;
void main() {
  vec4 world = u_model * vec4(a_position, 1.0);
  vWorldPos = world.xyz;
  vNormal = mat3(u_model) * a_normal;
  vUv = a_uv;
  gl_Position = u_viewProj * world;
}`

const LABEL_FRAGMENT = glsl`#version 300 es
precision highp float;
in vec2 vUv;
in vec3 vNormal;
in vec3 vWorldPos;
uniform sampler2D tLabel;
uniform vec3 u_lightDir;
uniform vec3 u_cameraPos;
uniform vec3 u_fogColor;
uniform float u_fogDensity;
uniform float u_useFog;
uniform float u_srgbOut;
uniform vec3 u_sunColor;
uniform float u_sunIntensity;
uniform vec3 u_envHorizon;
uniform vec3 u_envGround;
uniform vec3 u_envIrrC;
uniform vec3 u_envIrrA;
uniform vec3 u_envIrrB;
uniform float u_envIntensity;
uniform float u_exposure;
uniform float u_tonemap;
out vec4 fragColor;
const float PI = 3.14159265359;
vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
vec3 skySharp(vec3 d) {
  float h = max(d.y, 0.0);
  float ts = clamp(dot(normalize(d.xz + vec2(1e-5)), normalize(u_lightDir.xz)) * 0.5 + 0.5, 0.0, 1.0);
  vec3 hc = mix(u_envGround, u_envGround * 1.25 + vec3(0.05, 0.03, 0.02), smoothstep(0.2, 0.75, ts));
  hc = mix(hc, u_envHorizon * vec3(1.9, 1.55, 1.2), pow(ts, 6.0));
  hc = mix(hc, vec3(1.0, 0.60, 0.24) * 3.4, pow(ts, 34.0));
  vec3 midC = mix(vec3(0.15, 0.24, 0.36), vec3(0.72, 0.50, 0.34), pow(ts, 3.0));
  vec3 c = mix(hc, midC, smoothstep(0.0, 0.17, h));
  c = mix(c, vec3(0.085, 0.145, 0.24), smoothstep(0.10, 0.5, h));
  float s = max(dot(d, normalize(u_lightDir)), 0.0);
  c += u_sunColor * vec3(1.0, 0.86, 0.68) * (pow(s, 8.0) * 0.14 + pow(s, 64.0) * 0.55 + pow(s, 600.0) * 2.2 + pow(s, 6000.0) * 14.0);
  if (d.y < 0.0) {
    float t = clamp(-d.y * 5.0, 0.0, 1.0);
    vec3 low = vec3(0.060, 0.064, 0.070) + u_envHorizon * 0.55 * pow(ts, 6.0) * exp(d.y * 7.0);
    vec3 hcSun = hc + u_sunColor * pow(s, 48.0) * 1.5;
    c = mix(hcSun, low, smoothstep(0.0, 1.0, t));
  }
  return c;
}
vec3 envIrradiance(vec3 n) {
  float sunDot = max(dot(n, normalize(u_lightDir)), 0.0);
  return u_envIrrC + u_envIrrA * n.y + u_envIrrB * pow(sunDot, 1.5);
}
vec3 envSpecRadiance(vec3 r, float roughness) {
  vec3 blurred = envIrradiance(r);
  float t = smoothstep(0.1, 0.75, roughness) * (1.0 + (1.0 - abs(r.y)));
  if (t >= 0.999) return blurred;
  vec3 sharp = skySharp(r);
  return mix(sharp, blurred, clamp(t, 0.0, 1.0));
}
vec2 dfgApprox(float roughness, float dotNV) {
  const vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022);
  const vec4 c1 = vec4(1.0, 0.0425, 1.04, -0.04);
  vec4 r = roughness * c0 + c1;
  float a004 = min(r.x * r.x, exp2(-9.28 * dotNV)) * r.x + r.y;
  return vec2(-1.04, 1.04) * a004 + r.zw;
}
float D_GGX(float alpha, float dotNH) {
  float a2 = alpha * alpha;
  float denom = dotNH * dotNH * (a2 - 1.0) + 1.0;
  return (1.0 / PI) * a2 / (denom * denom);
}
float V_GGX(float dotNL, float dotNV, float alpha) {
  float GGXV = dotNL * sqrt(dotNV * dotNV * (1.0 - alpha * alpha) + alpha * alpha);
  float GGXL = dotNV * sqrt(dotNL * dotNL * (1.0 - alpha * alpha) + alpha * alpha);
  return 0.5 / (GGXV + GGXL);
}
void main() {
  vec4 tex = texture(tLabel, vUv);
  if (tex.a < 0.05) discard;
  vec3 albedo = pow(max(tex.rgb, vec3(0.0)), vec3(2.2));
  vec3 N = normalize(vNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(u_cameraPos - vWorldPos);
  vec3 L = normalize(u_lightDir);
  float ndl = max(dot(N, L), 0.0);
  float ndv = max(dot(N, V), 1e-4);
  float roughness = 0.65;
  vec3 F0 = vec3(0.04);
  vec3 diffuseColor = albedo;
  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - max(dot(H, V), 0.0), 5.0);
  float alpha = roughness * roughness;
  float D = D_GGX(alpha, ndh);
  float Vis = V_GGX(ndl, ndv, alpha);
  vec3 spec = F * (Vis * D);
  vec3 sun = (diffuseColor / PI + spec) * u_sunColor * u_sunIntensity * ndl;
  vec3 envDiffRad = envIrradiance(N);
  vec3 R = reflect(-V, N);
  R = normalize(mix(R, N, roughness * roughness));
  vec3 envSpecRad = envSpecRadiance(R, roughness);
  vec2 fab = dfgApprox(roughness, ndv);
  vec3 FssEss = F0 * fab.x + fab.y;
  float Ess = fab.x + fab.y;
  float Ems = 1.0 - Ess;
  vec3 Favg = F0 + (1.0 - F0) * 0.047619;
  vec3 Fms = FssEss * Favg / (1.0 - Ems * Favg);
  vec3 singleScatter = FssEss;
  vec3 multiScatter = Fms * Ems;
  vec3 totalScattering = singleScatter + multiScatter;
  vec3 envDiffuse = diffuseColor * (1.0 - max(max(totalScattering.r, totalScattering.g), totalScattering.b)) * envDiffRad * u_envIntensity;
  vec3 envSpec = (envSpecRad * singleScatter + multiScatter * envDiffRad) * u_envIntensity;
  vec3 col = sun + envDiffuse + envSpec;
  if (u_useFog > 0.5) {
    float dist = length(u_cameraPos - vWorldPos);
    float f = 1.0 - exp(-dist * u_fogDensity);
    col = mix(col, u_fogColor, clamp(f, 0.0, 1.0));
  }
  if (u_tonemap > 0.5) {
    col = aces(col * u_exposure);
    col = pow(col, vec3(1.0 / 2.2));
  } else if (u_srgbOut > 0.5) {
    col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
  }
  fragColor = vec4(max(col, vec3(0.0)), tex.a);
}`

const LABEL_ATTRIBUTES = [
  { name: 'a_position', components: 3 },
  { name: 'a_normal', components: 3 },
  { name: 'a_uv', components: 2 },
] as const

const LABEL_UNIFORMS = [
  { name: 'u_lightDir', type: 'vec3' as const },
  { name: 'u_cameraPos', type: 'vec3' as const },
  { name: 'u_fogColor', type: 'vec3' as const },
  { name: 'u_fogDensity', type: 'float' as const },
  { name: 'u_useFog', type: 'float' as const },
  { name: 'u_srgbOut', type: 'float' as const },
  { name: 'u_sunColor', type: 'vec3' as const },
  { name: 'u_sunIntensity', type: 'float' as const },
  { name: 'u_envHorizon', type: 'vec3' as const },
  { name: 'u_envGround', type: 'vec3' as const },
  { name: 'u_envIrrC', type: 'vec3' as const },
  { name: 'u_envIrrA', type: 'vec3' as const },
  { name: 'u_envIrrB', type: 'vec3' as const },
  { name: 'u_envIntensity', type: 'float' as const },
  { name: 'u_exposure', type: 'float' as const },
  { name: 'u_tonemap', type: 'float' as const },
] as const

/** WGSL module for `LabelMaterial` (matches the GLSL label shader). */
export const LABEL_WGSL = wgsl`
${sceneWgsl(wgsl`
  // Declared slots matching LABEL_UNIFORMS. The names that shadow scene
  // built-ins are kept under suffixed aliases so the built-in tail stays
  // authoritative (values() does not supply them).
  u_lightDir_decl: vec4<f32>,
  u_cameraPos_decl: vec4<f32>,
  u_fogColor_decl: vec4<f32>,
  u_fogDensity_decl: vec4<f32>,
  u_useFog_decl: vec4<f32>,
  u_srgbOut_decl: vec4<f32>,
  u_sunColor: vec4<f32>,
  u_sunIntensity: vec4<f32>,
  u_envHorizon: vec4<f32>,
  u_envGround: vec4<f32>,
  u_envIrrC: vec4<f32>,
  u_envIrrA: vec4<f32>,
  u_envIrrB: vec4<f32>,
  u_envIntensity: vec4<f32>,
  u_exposure: vec4<f32>,
  u_tonemap: vec4<f32>,
`)}

@group(0) @binding(1) var tLabel: texture_2d<f32>;
@group(0) @binding(2) var sLabel: sampler;

struct LabelIn {
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
};

struct LabelOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
  @location(1) vNormal: vec3<f32>,
  @location(2) vWorldPos: vec3<f32>,
};

@vertex fn vertexMain(input: LabelIn) -> LabelOut {
  var out: LabelOut;
  let world = u.u_model * vec4<f32>(input.a_position, 1.0);
  out.vWorldPos = world.xyz;
  out.vNormal = (u.u_model * vec4<f32>(input.a_normal, 0.0)).xyz;
  out.vUv = input.a_uv;
  out.position = u.u_viewProj * world;
  return out;
}

struct LabelFsIn {
  @location(0) vUv: vec2<f32>,
  @location(1) vNormal: vec3<f32>,
  @location(2) vWorldPos: vec3<f32>,
};

const PI: f32 = 3.14159265359;

fn aces(x: vec3<f32>) -> vec3<f32> {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn skySharp(d: vec3<f32>) -> vec3<f32> {
  let h = max(d.y, 0.0);
  let ts = clamp(
    dot(normalize(d.xz + vec2<f32>(1e-5)), normalize(u.u_lightDir.xz)) * 0.5 + 0.5,
    0.0,
    1.0,
  );
  var hc = mix(
    u.u_envGround.xyz,
    u.u_envGround.xyz * 1.25 + vec3<f32>(0.05, 0.03, 0.02),
    smoothstep(0.2, 0.75, ts),
  );
  hc = mix(hc, u.u_envHorizon.xyz * vec3<f32>(1.9, 1.55, 1.2), pow(ts, 6.0));
  hc = mix(hc, vec3<f32>(1.0, 0.60, 0.24) * 3.4, pow(ts, 34.0));
  let midC = mix(vec3<f32>(0.15, 0.24, 0.36), vec3<f32>(0.72, 0.50, 0.34), pow(ts, 3.0));
  var c = mix(hc, midC, smoothstep(0.0, 0.17, h));
  c = mix(c, vec3<f32>(0.085, 0.145, 0.24), smoothstep(0.10, 0.5, h));
  let s = max(dot(d, normalize(u.u_lightDir.xyz)), 0.0);
  c = c
    + u.u_sunColor.xyz
      * vec3<f32>(1.0, 0.86, 0.68)
      * (pow(s, 8.0) * 0.14 + pow(s, 64.0) * 0.55 + pow(s, 600.0) * 2.2 + pow(s, 6000.0) * 14.0);
  if (d.y < 0.0) {
    let t = clamp(-d.y * 5.0, 0.0, 1.0);
    let low = vec3<f32>(0.060, 0.064, 0.070)
      + u.u_envHorizon.xyz * 0.55 * pow(ts, 6.0) * exp(d.y * 7.0);
    let hcSun = hc + u.u_sunColor.xyz * pow(s, 48.0) * 1.5;
    c = mix(hcSun, low, smoothstep(0.0, 1.0, t));
  }
  return c;
}

fn envIrradiance(n: vec3<f32>) -> vec3<f32> {
  let sunDot = max(dot(n, normalize(u.u_lightDir.xyz)), 0.0);
  return u.u_envIrrC.xyz + u.u_envIrrA.xyz * n.y + u.u_envIrrB.xyz * pow(sunDot, 1.5);
}

fn envSpecRadiance(r: vec3<f32>, roughness: f32) -> vec3<f32> {
  let blurred = envIrradiance(r);
  let t = smoothstep(0.1, 0.75, roughness) * (1.0 + (1.0 - abs(r.y)));
  if (t >= 0.999) {
    return blurred;
  }
  let sharp = skySharp(r);
  return mix(sharp, blurred, clamp(t, 0.0, 1.0));
}

fn dfgApprox(roughness: f32, dotNV: f32) -> vec2<f32> {
  let c0 = vec4<f32>(-1.0, -0.0275, -0.572, 0.022);
  let c1 = vec4<f32>(1.0, 0.0425, 1.04, -0.04);
  let r = roughness * c0 + c1;
  let a004 = min(r.x * r.x, exp2(-9.28 * dotNV)) * r.x + r.y;
  return vec2<f32>(-1.04, 1.04) * a004 + r.zw;
}

fn D_GGX(alpha: f32, dotNH: f32) -> f32 {
  let a2 = alpha * alpha;
  let denom = dotNH * dotNH * (a2 - 1.0) + 1.0;
  return (1.0 / PI) * a2 / (denom * denom);
}

fn V_GGX(dotNL: f32, dotNV: f32, alpha: f32) -> f32 {
  let GGXV = dotNL * sqrt(dotNV * dotNV * (1.0 - alpha * alpha) + alpha * alpha);
  let GGXL = dotNV * sqrt(dotNL * dotNL * (1.0 - alpha * alpha) + alpha * alpha);
  return 0.5 / (GGXV + GGXL);
}

@fragment fn fragmentMain(
  input: LabelFsIn,
  @builtin(front_facing) frontFacing: bool,
) -> @location(0) vec4<f32> {
  let tex = textureSample(tLabel, sLabel, input.vUv);
  if (tex.a < 0.05) {
    discard;
  }
  let albedo = pow(max(tex.rgb, vec3<f32>(0.0)), vec3<f32>(2.2));
  var N = normalize(input.vNormal);
  if (!frontFacing) {
    N = -N;
  }
  let V = normalize(u.u_cameraPos.xyz - input.vWorldPos);
  let L = normalize(u.u_lightDir.xyz);
  let ndl = max(dot(N, L), 0.0);
  let ndv = max(dot(N, V), 1e-4);
  let roughness = 0.65;
  let F0 = vec3<f32>(0.04);
  let diffuseColor = albedo;
  let H = normalize(L + V);
  let ndh = max(dot(N, H), 0.0);
  let F = F0 + (vec3<f32>(1.0) - F0) * pow(1.0 - max(dot(H, V), 0.0), 5.0);
  let alpha = roughness * roughness;
  let D = D_GGX(alpha, ndh);
  let Vis = V_GGX(ndl, ndv, alpha);
  let spec = F * (Vis * D);
  let sun = (diffuseColor / PI + spec) * u.u_sunColor.xyz * u.u_sunIntensity.x * ndl;
  let envDiffRad = envIrradiance(N);
  var R = reflect(-V, N);
  R = normalize(mix(R, N, roughness * roughness));
  let envSpecRad = envSpecRadiance(R, roughness);
  let fab = dfgApprox(roughness, ndv);
  let FssEss = F0 * fab.x + fab.y;
  let Ess = fab.x + fab.y;
  let Ems = 1.0 - Ess;
  let Favg = F0 + (vec3<f32>(1.0) - F0) * 0.047619;
  let Fms = FssEss * Favg / (vec3<f32>(1.0) - Ems * Favg);
  let singleScatter = FssEss;
  let multiScatter = Fms * Ems;
  let totalScattering = singleScatter + multiScatter;
  let envDiffuse = diffuseColor
    * (vec3<f32>(1.0) - max(max(totalScattering.r, totalScattering.g), totalScattering.b))
    * envDiffRad
    * u.u_envIntensity.x;
  let envSpec = (envSpecRad * singleScatter + multiScatter * envDiffRad) * u.u_envIntensity.x;
  var col = sun + envDiffuse + envSpec;
  if (u.u_useFog.x > 0.5) {
    let dist = length(u.u_cameraPos.xyz - input.vWorldPos);
    let f = 1.0 - exp(-dist * u.u_fogDensity.x);
    col = mix(col, u.u_fogColor.xyz, clamp(f, 0.0, 1.0));
  }
  if (u.u_tonemap.x > 0.5) {
    col = aces(col * u.u_exposure.x);
    col = pow(col, vec3<f32>(1.0 / 2.2));
  } else if (u.u_srgbOut.x > 0.5) {
    col = pow(max(col, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2));
  }
  return vec4<f32>(max(col, vec3<f32>(0.0)), tex.a);
}
`

const LABEL_TEXTURE_OPTIONS: TextureOptions = {
  minFilter: 0x2601, // LINEAR
  magFilter: 0x2601,
}

interface LabelTexture {
  source: BitmapSource
  aspect: number
}

const textureCache = new Map<string, LabelTexture>()

const LABEL_COLORS: Record<string, [number, number, number]> = {
  white: [226, 223, 213],
  black: [24, 24, 26],
  yellow: [222, 172, 30],
  red: [168, 36, 28],
  navy: [24, 38, 58],
  orange: [206, 100, 30],
}

const NARROW = new Set(['I', '1', ' ', '-', '.', '/', ':', ',', "'", '!', '\u00b7'])

function hashString(s: string): number {
  let e = 2166136261
  for (let t = 0; t < s.length; t++) {
    e ^= s.charCodeAt(t)
    e = Math.imul(e, 16777619)
  }
  return e >>> 0
}

function seededRandom(seed: number): () => number {
  let e = seed >>> 0
  return () => {
    e |= 0
    e = (e + 1831565813) | 0
    let t = Math.imul(e ^ (e >>> 15), 1 | e)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function distress(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  amount: number,
  rnd: () => number
): void {
  if (amount <= 0) return
  ctx.save()
  ctx.globalCompositeOperation = 'destination-out'
  const blobs = Math.floor((amount * w * h) / 700)
  for (let r = 0; r < blobs; r++) {
    const rad = Math.pow(rnd(), 3) * h * 0.09 + 0.6
    ctx.globalAlpha = 0.45 + rnd() * 0.55
    const cx = rnd() * w
    const cy = rnd() * h
    ctx.beginPath()
    const sides = 7
    for (let k = 0; k < sides; k++) {
      const ang = (k / sides) * Math.PI * 2
      const rr = rad * (0.5 + rnd())
      const px = cx + Math.cos(ang) * rr
      const py = cy + Math.sin(ang) * rr
      if (k) ctx.lineTo(px, py)
      else ctx.moveTo(px, py)
    }
    ctx.closePath()
    ctx.fill()
  }
  ctx.lineCap = 'round'
  for (let r = 0; r < amount * 16; r++) {
    const a = rnd() * w
    const l = rnd() * h
    const c = (rnd() - 0.5) * 0.7
    const u = (0.1 + rnd() * 0.5) * w
    ctx.globalAlpha = 0.5 + rnd() * 0.5
    ctx.lineWidth = 0.5 + rnd() * rnd() * 3
    ctx.beginPath()
    ctx.moveTo(a, l)
    ctx.lineTo(a + Math.cos(c) * u, l + Math.sin(c) * u)
    ctx.stroke()
  }
  ctx.globalAlpha = 0.8
  for (let r = 0; r < (amount * w * h) / 60; r++) {
    ctx.fillRect(rnd() * w, rnd() * h, 1 + rnd(), 1 + rnd())
  }
  for (let r = 0; r < amount * 6; r++) {
    const a = rnd() * w
    const l = rnd() * h
    const c = (0.1 + rnd() * 0.25) * h
    const u = ctx.createRadialGradient(a, l, 0, a, l, c)
    u.addColorStop(0, 'rgba(0,0,0,' + (0.25 + rnd() * 0.4) + ')')
    u.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.globalAlpha = 1
    ctx.fillStyle = u
    ctx.fillRect(a - c, l - c, c * 2, c * 2)
  }
  ctx.restore()
}

function createLabelTexture(
  text: string,
  font: 'stencil' | 'sans',
  color: string,
  distressAmount: number
): LabelTexture {
  const key = `${text}|${font}|${color}|${distressAmount}`
  const cached = textureCache.get(key)
  if (cached) return cached
  const canvas = document.createElement('canvas')
  const fontSize = 100
  const family =
    font === 'sans'
      ? '"Barlow Condensed", "Arial Narrow", "Helvetica Neue", Arial, sans-serif'
      : '"Big Shoulders Display", "Barlow Condensed", "Arial Narrow", Impact, "Helvetica Neue", Arial, sans-serif'
  const weight = font === 'sans' ? 600 : 700
  const spacing = fontSize * 0.06
  const measure = document.createElement('canvas').getContext('2d')
  if (!measure) {
    const fallback: LabelTexture = {
      source: { width: 1, height: 1, bytes: new Uint8Array([255, 255, 255, 255]) },
      aspect: 6,
    }
    textureCache.set(key, fallback)
    return fallback
  }
  measure.font = `${weight} ${fontSize}px ${family}`
  let width = 0
  for (const ch of text) width += measure.measureText(ch).width + spacing
  width -= spacing
  const pad = 16
  const canvasW = Math.max(48, Math.ceil(width + pad * 2))
  const canvasH = 128
  canvas.width = canvasW
  canvas.height = canvasH
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    const fallback: LabelTexture = {
      source: { width: 1, height: 1, bytes: new Uint8Array([255, 255, 255, 255]) },
      aspect: 6,
    }
    textureCache.set(key, fallback)
    return fallback
  }
  const rgb = LABEL_COLORS[color] ?? LABEL_COLORS.white
  ctx.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.012)`
  ctx.fillRect(0, 0, canvasW, canvasH)
  ctx.font = `${weight} ${fontSize}px ${family}`
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`
  let x = pad
  const y = canvasH * 0.84
  for (const ch of text) {
    const w = ctx.measureText(ch).width
    ctx.fillText(ch, x, y)
    if (font === 'stencil' && !NARROW.has(ch)) {
      ctx.save()
      ctx.globalCompositeOperation = 'destination-out'
      ctx.fillRect(x + w * 0.5 - fontSize * 0.032, 0, fontSize * 0.064, canvasH * 1.4)
      ctx.restore()
    }
    x += w + spacing
  }
  distress(ctx, canvasW, canvasH, distressAmount, seededRandom(hashString(key) + 17))
  const image = ctx.getImageData(0, 0, canvasW, canvasH)
  const result: LabelTexture = {
    source: { width: canvasW, height: canvasH, bytes: new Uint8Array(image.data) },
    aspect: canvasW / canvasH,
  }
  textureCache.set(key, result)
  return result
}

/** Props for `LabelMaterial`. */
export interface LabelMaterialProps {
  label: LabelDraw
}

/** Canvas-textured, lit label material for crane and ship lettering. */
export const LabelMaterial = com((props: LabelMaterialProps): Mountable<GfxNode> => {
  const label = props.label
  const texture = createLabelTexture(label.text, label.font, label.color, 0.35)
  const textures = [texture.source]
  const textureOptions = [LABEL_TEXTURE_OPTIONS]
  const values = () => ({
    u_sunColor: surfaceEnv.sunColor,
    u_sunIntensity: surfaceEnv.sunIntensity,
    u_envHorizon: surfaceEnv.envHorizon,
    u_envGround: surfaceEnv.envGround,
    u_envIrrC: surfaceEnv.envIrrC,
    u_envIrrA: surfaceEnv.envIrrA,
    u_envIrrB: surfaceEnv.envIrrB,
    u_envIntensity: surfaceEnv.envIntensity * 1.4,
    u_exposure: surfaceEnv.exposure,
    u_tonemap: surfaceEnv.tonemap,
  })
  return (
    <material
      geometry={label.geometry}
      vertex={LABEL_VERTEX}
      fragment={LABEL_FRAGMENT}
      wgsl={{ module: LABEL_WGSL }}
      attributes={LABEL_ATTRIBUTES}
      uniforms={LABEL_UNIFORMS}
      samplers={['tLabel']}
      textures={textures}
      textureOptions={textureOptions}
      values={values}
      blend="normal"
      transparent={true}
      depthWrite={false}
      cull="back"
    />
  )
})
