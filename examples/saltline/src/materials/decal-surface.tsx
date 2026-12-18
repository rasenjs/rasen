/**
 * `<Decal>` — draws a canvas-drawn decal texture on a quad through the
 * material pass with alpha blending.
 *
 * The original uses a transparent `MeshStandardMaterial` with the decal canvas
 * as its map. This component reproduces the same look with a small GLSL ES
 * 3.00 shader: sRGB-decoded texture, the surface shader's sun + analytic sky
 * environment, ACES tone mapping and straight-alpha output.
 *
 * ## API for other modules (props / level / weapons)
 *
 * ```tsx
 * import { Decal } from './decal-surface.tsx'
 * import { decal, label, number, decalNames, labelOptions } from '.'
 *
 * // 1. Resolve a texture (cached; canvas-drawn on first call):
 * const logo = decal('logo_a')                       // one of `decalNames`
 * const sign = label('BERTH 4', { color: 'white' })  // palette: labelOptions.colors
 * const digit = number(4)                            // 0..9
 *
 * // 2. Place it on a surface. The quad is centred at (x, y, z), lies in the
 * //    XY plane facing +Z, and is `width` × `height` world units. Keep
 * //    `width / height === texture.aspect` to avoid stretching.
 * <Decal decal={logo} width={0.6} height={0.6 / logo.aspect} x={2} y={1.4} z={-3.004} />
 * ```
 *
 * Positioning / orientation:
 * - The quad faces +Z by default. Offset it ~0.004 along the surface normal
 *   (toward the viewer) to avoid z-fighting with the `<Surface>` behind it.
 * - `rotationY={Math.PI}` faces -Z; `rotationY={Math.PI / 2}` faces +X;
 *   `rotationY={-Math.PI / 2}` faces -X.
 * - `rotationX={-Math.PI / 2}` lays it flat facing +Y (floor stencils);
 *   `rotationX={Math.PI / 2}` faces -Y.
 * - `rotationZ` spins it in its own plane.
 * - `width` / `height` are in world units (metres). `texture.aspect` is
 *   `width / height` of the source bitmap; `label()` returns a wide strip
 *   (aspect ≈ 8), `number()` returns a 0.5 aspect cell, decals vary.
 * - `decal(name)` falls back to `grime_streak` with a console warning for an
 *   unknown name; `decalNames` lists all 22 built-in decals.
 * - `label(text, opts)` uppercases the text and caches by text + options.
 *   `opts`: `{ color?: 'white' | 'black' | 'yellow' | 'red' | 'navy' | 'orange',
 *   font?: 'stencil' | 'sans', distress?: number }` (see `labelOptions`).
 * - `number(n)` returns the digit `n % 10` cropped from the `numbers_0_9`
 *   atlas.
 * - `decalBitmap(texture)` returns the `RawPixelSource` bitmap if a module
 *   needs the pixels directly (e.g. an atlas); text decals are rebuilt once
 *   the web fonts finish loading.
 *
 * The component is a flat 2-triangle quad drawn with `blend="normal"`,
 * `transparent` (so the material pass enables `GL_BLEND` with
 * `SRC_ALPHA, ONE_MINUS_SRC_ALPHA`), `depthWrite={false}`, `depthTest={true}`
 * and `cull="none"`, so it can be placed on either side of a surface.
 */

import { com, type Mountable } from '@rasenjs/core'
import { SCENE_SHADOW_GLSL, sceneWgsl, type GfxNode } from '@rasenjs/gfx'
import type { MeshGeometry } from '../tools/geometry.ts'
import { buildLabelAtlas, decalBitmap, refreshLabelAtlas, type DecalTexture } from './decals.ts'
import { surfaceEnv } from './index.ts'
import { glsl, wgsl } from '../tools/shader-tags.ts'

/** Props for the {@link Decal} quad component. */
export interface DecalProps {
  decal: DecalTexture
  width: number
  height: number
  x?: number
  y?: number
  z?: number
  rotationX?: number
  rotationY?: number
  rotationZ?: number
}

const DECAL_VERTEX = glsl`#version 300 es
in vec3 a_position;
in vec3 a_normal;
in vec2 a_uv;

uniform mat4 u_viewProj;
uniform mat4 u_model;

out vec3 vWorldPos;
out vec3 vNormal;
out vec2 vUv;

void main() {
  vec4 world = u_model * vec4(a_position, 1.0);
  vWorldPos = world.xyz;
  vNormal = mat3(u_model) * a_normal;
  vUv = a_uv;
  gl_Position = u_viewProj * world;
}
`

const DECAL_FRAGMENT = glsl`#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vNormal;
in vec2 vUv;

uniform sampler2D tDecal;
uniform float u_roughness;
uniform float u_metalness;
uniform float u_opacity;
uniform vec3 u_sunColor;
uniform float u_sunIntensity;
uniform vec3 u_envSky;
uniform vec3 u_envHorizon;
uniform vec3 u_envGround;
uniform vec3 u_envIrrC;
uniform vec3 u_envIrrA;
uniform vec3 u_envIrrB;
uniform float u_envIntensity;
uniform float u_exposure;
uniform float u_tonemap;

uniform vec3 u_lightDir;
uniform vec3 u_cameraPos;

${SCENE_SHADOW_GLSL}

out vec4 fragColor;

const float PI = 3.14159265359;

vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

// Analytic stand-in for the original's PMREM sky capture (see surface-shader).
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
  vec4 tex = texture(tDecal, vUv);
  if (tex.a < 0.004) discard;

  vec3 albedo = tex.rgb;
  vec3 N = normalize(vNormal);
  if (!gl_FrontFacing) N = -N;
  float roughness = clamp(u_roughness, 0.045, 1.0);
  float metalness = clamp(u_metalness, 0.0, 1.0);

  vec3 V = normalize(u_cameraPos - vWorldPos);
  vec3 L = normalize(u_lightDir);
  float ndl = max(dot(N, L), 0.0);
  float ndv = max(dot(N, V), 1e-4);
  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);

  vec3 F0 = mix(vec3(0.04), albedo, metalness);
  vec3 diffuseColor = albedo * (1.0 - metalness);
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - max(dot(H, V), 0.0), 5.0);
  float alpha = roughness * roughness;
  float D = D_GGX(alpha, ndh);
  float Vis = V_GGX(ndl, ndv, alpha);
  vec3 spec = F * (Vis * D);
  float shadow = sceneShadow(vWorldPos);
  vec3 sun = (diffuseColor / PI + spec) * u_sunColor * u_sunIntensity * ndl * shadow;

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

  vec3 color = sun + envDiffuse + envSpec;
  if (u_tonemap > 0.5) {
    color = aces(color * u_exposure);
    color = pow(color, vec3(1.0 / 2.2));
  }
  fragColor = vec4(max(color, vec3(0.0)), tex.a * u_opacity);
}
`

const DECAL_ATTRIBUTES = [
  { name: 'a_position', components: 3 },
  { name: 'a_normal', components: 3 },
  { name: 'a_uv', components: 2 },
] as const

const DECAL_UNIFORMS = [
  { name: 'u_roughness', type: 'float' },
  { name: 'u_metalness', type: 'float' },
  { name: 'u_opacity', type: 'float' },
  { name: 'u_sunColor', type: 'vec3' },
  { name: 'u_sunIntensity', type: 'float' },
  { name: 'u_envSky', type: 'vec3' },
  { name: 'u_envHorizon', type: 'vec3' },
  { name: 'u_envGround', type: 'vec3' },
  { name: 'u_envIrrC', type: 'vec3' },
  { name: 'u_envIrrA', type: 'vec3' },
  { name: 'u_envIrrB', type: 'vec3' },
  { name: 'u_envIntensity', type: 'float' },
  { name: 'u_exposure', type: 'float' },
  { name: 'u_tonemap', type: 'float' },
] as const

const DECAL_SAMPLERS = ['tDecal'] as const

const DECAL_TEXTURE_OPTIONS = [
  {
    srgb: true,
    wrapS: 0x812f, // CLAMP_TO_EDGE
    wrapT: 0x812f,
    minFilter: 0x2703, // LINEAR_MIPMAP_LINEAR
    magFilter: 0x2601, // LINEAR
  },
]

export /** Combined WGSL module for the decal material (WebGPU twin of the GLSL shaders). */
const DECAL_WGSL = wgsl`
${sceneWgsl(wgsl`
  u_roughness: vec4<f32>,
  u_metalness: vec4<f32>,
  u_opacity: vec4<f32>,
  u_sunColor: vec4<f32>,
  u_sunIntensity: vec4<f32>,
  u_envSky: vec4<f32>,
  u_envHorizon: vec4<f32>,
  u_envGround: vec4<f32>,
  u_envIrrC: vec4<f32>,
  u_envIrrA: vec4<f32>,
  u_envIrrB: vec4<f32>,
  u_envIntensity: vec4<f32>,
  u_exposure: vec4<f32>,
  u_tonemap: vec4<f32>,
`)}

@group(0) @binding(1) var tDecal: texture_2d<f32>;
@group(0) @binding(2) var s_tDecal: sampler;
// Shadow bindings follow the declared samplers (N = 1): 1 + 2*N, 2 + 2*N.
@group(0) @binding(3) var u_shadowMap: texture_2d<f32>;
@group(0) @binding(4) var u_shadowSampler: sampler;

struct DecalVaryings {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vNormal: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};

@vertex
fn vertexMain(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> DecalVaryings {
  var out: DecalVaryings;
  let world = u.u_model * vec4<f32>(a_position, 1.0);
  out.vWorldPos = world.xyz;
  out.vNormal = mat3x3<f32>(u.u_model[0].xyz, u.u_model[1].xyz, u.u_model[2].xyz) * a_normal;
  out.vUv = a_uv;
  out.position = u.u_viewProj * world;
  return out;
}

const DECAL_PI: f32 = 3.14159265359;

fn aces(x: vec3<f32>) -> vec3<f32> {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

// Analytic stand-in for the original's PMREM sky capture (see surface-shader).
fn skySharp(d: vec3<f32>) -> vec3<f32> {
  let h = max(d.y, 0.0);
  let ts = clamp(dot(normalize(d.xz + vec2<f32>(1e-5)), normalize(u.u_lightDir.xz)) * 0.5 + 0.5, 0.0, 1.0);
  var hc = mix(u.u_envGround.xyz, u.u_envGround.xyz * 1.25 + vec3<f32>(0.05, 0.03, 0.02), smoothstep(0.2, 0.75, ts));
  hc = mix(hc, u.u_envHorizon.xyz * vec3<f32>(1.9, 1.55, 1.2), pow(ts, 6.0));
  hc = mix(hc, vec3<f32>(1.0, 0.60, 0.24) * 3.4, pow(ts, 34.0));
  let midC = mix(vec3<f32>(0.15, 0.24, 0.36), vec3<f32>(0.72, 0.50, 0.34), pow(ts, 3.0));
  var c = mix(hc, midC, smoothstep(0.0, 0.17, h));
  c = mix(c, vec3<f32>(0.085, 0.145, 0.24), smoothstep(0.10, 0.5, h));
  let s = max(dot(d, normalize(u.u_lightDir.xyz)), 0.0);
  c = c + u.u_sunColor.xyz * vec3<f32>(1.0, 0.86, 0.68) * (pow(s, 8.0) * 0.14 + pow(s, 64.0) * 0.55 + pow(s, 600.0) * 2.2 + pow(s, 6000.0) * 14.0);
  if (d.y < 0.0) {
    let t = clamp(-d.y * 5.0, 0.0, 1.0);
    let low = vec3<f32>(0.060, 0.064, 0.070) + u.u_envHorizon.xyz * 0.55 * pow(ts, 6.0) * exp(d.y * 7.0);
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
  return (1.0 / DECAL_PI) * a2 / (denom * denom);
}

fn V_GGX(dotNL: f32, dotNV: f32, alpha: f32) -> f32 {
  let GGXV = dotNL * sqrt(dotNV * dotNV * (1.0 - alpha * alpha) + alpha * alpha);
  let GGXL = dotNV * sqrt(dotNL * dotNL * (1.0 - alpha * alpha) + alpha * alpha);
  return 0.5 / (GGXV + GGXL);
}

// Twin of the GLSL SCENE_SHADOW_GLSL 3x3 PCF (the decal shader uses that
// snippet, not the PCSS one). The shadow map has no mips, so level 0 is exact.
fn sceneShadow(worldPos: vec3<f32>) -> f32 {
  if (u.u_useShadow.x < 0.5) {
    return 1.0;
  }
  let sp = u.u_shadowMatrix * vec4<f32>(worldPos, 1.0);
  let ndc = sp.xyz / sp.w;
  let uvz = ndc * 0.5 + 0.5;
  if (uvz.x < 0.0 || uvz.x > 1.0 || uvz.y < 0.0 || uvz.y > 1.0 || uvz.z > 1.0) {
    return 1.0;
  }
  let cur = uvz.z;
  let bias = 0.001;
  var shadow = 0.0;
  let texel = 8.0 / 2048.0;
  for (var y = -1; y <= 1; y = y + 1) {
    for (var x = -1; x <= 1; x = x + 1) {
      let sd = textureSampleLevel(u_shadowMap, u_shadowSampler, uvz.xy + vec2<f32>(f32(x), f32(y)) * texel, 0.0).r;
      shadow = shadow + select(1.0, 0.0, sd < cur - bias);
    }
  }
  return shadow / 9.0;
}

struct DecalFragIn {
  @builtin(position) fragPos: vec4<f32>,
  @builtin(front_facing) frontFacing: bool,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vNormal: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};

@fragment
fn fragmentMain(in: DecalFragIn) -> @location(0) vec4<f32> {
  let tex = textureSample(tDecal, s_tDecal, in.vUv);
  if (tex.a < 0.004) {
    discard;
  }

  let albedo = tex.rgb;
  var N = normalize(in.vNormal);
  if (!in.frontFacing) {
    N = -N;
  }
  let roughness = clamp(u.u_roughness.x, 0.045, 1.0);
  let metalness = clamp(u.u_metalness.x, 0.0, 1.0);

  let V = normalize(u.u_cameraPos.xyz - in.vWorldPos);
  let L = normalize(u.u_lightDir.xyz);
  let ndl = max(dot(N, L), 0.0);
  let ndv = max(dot(N, V), 1e-4);
  let H = normalize(L + V);
  let ndh = max(dot(N, H), 0.0);

  let F0 = mix(vec3<f32>(0.04), albedo, metalness);
  let diffuseColor = albedo * (1.0 - metalness);
  let F = F0 + (vec3<f32>(1.0) - F0) * pow(1.0 - max(dot(H, V), 0.0), 5.0);
  let alpha = roughness * roughness;
  let D = D_GGX(alpha, ndh);
  let Vis = V_GGX(ndl, ndv, alpha);
  let spec = F * (Vis * D);
  let shadow = sceneShadow(in.vWorldPos);
  let sun = (diffuseColor / DECAL_PI + spec) * u.u_sunColor.xyz * u.u_sunIntensity.x * ndl * shadow;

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
  let envDiffuse = diffuseColor * (vec3<f32>(1.0) - max(max(totalScattering.r, totalScattering.g), totalScattering.b)) * envDiffRad * u.u_envIntensity.x;
  let envSpec = (envSpecRad * singleScatter + multiScatter * envDiffRad) * u.u_envIntensity.x;

  var color = sun + envDiffuse + envSpec;
  if (u.u_tonemap.x > 0.5) {
    color = aces(color * u.u_exposure.x);
    color = pow(color, vec3<f32>(1.0 / 2.2));
  }
  return vec4<f32>(max(color, vec3<f32>(0.0)), tex.a * u.u_opacity.x);
}
`

const planeCache = new Map<string, MeshGeometry>()

function decalPlane(width: number, height: number): MeshGeometry {
  const key = `${width}|${height}`
  let geometry = planeCache.get(key)
  if (!geometry) {
    const hw = width / 2
    const hh = height / 2
    geometry = {
      vertices: new Float32Array([
        -hw, -hh, 0, hw, -hh, 0, hw, hh, 0,
        -hw, -hh, 0, hw, hh, 0, -hw, hh, 0,
      ]),
      normals: new Float32Array([
        0, 0, 1, 0, 0, 1, 0, 0, 1,
        0, 0, 1, 0, 0, 1, 0, 0, 1,
      ]),
      // RawPixelSource rows are uploaded top-to-bottom, so v=0 samples the top
      // row of the canvas: map v=0 to the quad's top edge (y = +hh) so the
      // decal reads upright.
      uv: new Float32Array([0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0]),
    }
    planeCache.set(key, geometry)
  }
  return geometry
}

function decalValues(decal: DecalTexture): Record<string, number | readonly number[]> {
  return {
    u_roughness: decal.rough,
    u_metalness: decal.metal,
    u_opacity: decal.opacity,
    u_sunColor: surfaceEnv.sunColor,
    u_sunIntensity: surfaceEnv.sunIntensity,
    u_envSky: surfaceEnv.envSky,
    u_envHorizon: surfaceEnv.envHorizon,
    u_envGround: surfaceEnv.envGround,
    u_envIrrC: surfaceEnv.envIrrC,
    u_envIrrA: surfaceEnv.envIrrA,
    u_envIrrB: surfaceEnv.envIrrB,
    u_envIntensity: surfaceEnv.envIntensity,
    u_exposure: surfaceEnv.exposure,
    u_tonemap: surfaceEnv.tonemap,
  }
}

/** `<Decal>` — draws one decal texture on a transparent, depth-tested quad. */
export const Decal = com((props: DecalProps): Mountable<GfxNode> => {
  const geometry = decalPlane(props.width, props.height)
  const textures = () => [decalBitmap(props.decal)]
  const values = () => decalValues(props.decal)
  const x = props.x ?? 0
  const y = props.y ?? 0
  const z = props.z ?? 0
  const rotationX = props.rotationX ?? 0
  const rotationY = props.rotationY ?? 0
  const rotationZ = props.rotationZ ?? 0

  return (
    <material
      geometry={geometry}
      vertex={DECAL_VERTEX}
      fragment={DECAL_FRAGMENT}
      wgsl={{ module: DECAL_WGSL }}
      attributes={DECAL_ATTRIBUTES}
      uniforms={DECAL_UNIFORMS}
      samplers={DECAL_SAMPLERS}
      textures={textures}
      textureOptions={DECAL_TEXTURE_OPTIONS}
      values={values}
      blend="normal"
      transparent={true}
      depthWrite={false}
      depthTest={true}
      cull="none"
      x={x}
      y={y}
      z={z}
      rotationX={rotationX}
      rotationY={rotationY}
      rotationZ={rotationZ}
    />
  )
})

/** One decal placement in world space (the shape `level.decals` carries). */
export interface DecalPlacement {
  texture: DecalTexture
  width: number
  height: number
  x: number
  y: number
  z: number
  rotationX?: number
  rotationY?: number
  rotationZ?: number
}

/**
 * Merge every placement that shares a texture into one quad batch.
 *
 * The original batches static meshes by material, so its 1300+ decals collapse
 * into one draw per decal texture. Drawing each placement as its own
 * `<Decal>` costs one material-pass draw call per decal (and a full PBR
 * fragment shader each), which is what made the level showcase drop to ~20 fps.
 */
function batchDecalGeometry(
  placements: readonly DecalPlacement[],
  uvRect?: (placement: DecalPlacement) => readonly [number, number, number, number] | undefined
): MeshGeometry {
  const vertices: number[] = []
  const normals: number[] = []
  const uv: number[] = []
  for (const placement of placements) {
    const halfWidth = placement.width / 2
    const halfHeight = placement.height / 2
    const rotationX = placement.rotationX ?? 0
    const rotationY = placement.rotationY ?? 0
    const rotationZ = placement.rotationZ ?? 0
    const cosX = Math.cos(rotationX)
    const sinX = Math.sin(rotationX)
    const cosY = Math.cos(rotationY)
    const sinY = Math.sin(rotationY)
    const cosZ = Math.cos(rotationZ)
    const sinZ = Math.sin(rotationZ)
    // R = Rx · Ry · Rz (the same order gfx's group transform composes).
    const r00 = cosY * cosZ
    const r01 = -cosY * sinZ
    const r02 = sinY
    const r10 = cosX * sinZ + sinX * sinY * cosZ
    const r11 = cosX * cosZ - sinX * sinY * sinZ
    const r12 = -sinX * cosY
    const r20 = sinX * sinZ - cosX * sinY * cosZ
    const r21 = sinX * cosZ + cosX * sinY * sinZ
    const r22 = cosX * cosY
    const rect = uvRect?.(placement)
    const corners: Array<[number, number, number, number]> = [
      [-halfWidth, -halfHeight, 0, 1],
      [halfWidth, -halfHeight, 1, 1],
      [halfWidth, halfHeight, 1, 0],
      [-halfWidth, -halfHeight, 0, 1],
      [halfWidth, halfHeight, 1, 0],
      [-halfWidth, halfHeight, 0, 0],
    ]
    for (const [localX, localY, u, v] of corners) {
      vertices.push(
        r00 * localX + r01 * localY + placement.x,
        r10 * localX + r11 * localY + placement.y,
        r20 * localX + r21 * localY + placement.z
      )
      normals.push(r02, r12, r22)
      // Atlas placements remap the quad's 0..1 UVs into the label's sub-rect.
      if (rect) {
        uv.push(rect[0] + u * (rect[2] - rect[0]), rect[1] + v * (rect[3] - rect[1]))
      } else {
        uv.push(u, v)
      }
    }
  }
  return {
    vertices: new Float32Array(vertices),
    normals: new Float32Array(normals),
    uv: new Float32Array(uv),
  }
}

/** Props for the {@link DecalBatch} component. */
export interface DecalBatchProps {
  placements: readonly DecalPlacement[]
}

/**
 * `<DecalBatch>` — draws a list of decal placements, one merged quad batch per
 * texture. Use it instead of mapping `<Decal>` over a large list.
 */
export const DecalBatch = com((props: DecalBatchProps): Mountable<GfxNode> => {
  const groups = new Map<DecalTexture, DecalPlacement[]>()
  const labelPlacements: DecalPlacement[] = []
  for (const placement of props.placements) {
    if (placement.texture.name === 'label') {
      labelPlacements.push(placement)
      continue
    }
    let list = groups.get(placement.texture)
    if (!list) {
      list = []
      groups.set(placement.texture, list)
    }
    list.push(placement)
  }
  const batches: Array<{ texture: DecalTexture; geometry: MeshGeometry; atlas?: boolean }> = []
  if (labelPlacements.length > 0) {
    const labels = [...new Set(labelPlacements.map((p) => p.texture))]
    const atlas = buildLabelAtlas(labels)
    if (atlas) {
      // All labels share one atlas texture and one draw call (the original's
      // `rb` label atlas).
      const atlasTexture: DecalTexture = {
        name: 'label_atlas',
        bitmap: atlas.bitmap,
        aspect: atlas.bitmap.width / atlas.bitmap.height,
        rough: 0.65,
        metal: 0,
        opacity: 1,
        doubleSide: false,
        text: false,
      }
      batches.push({
        texture: atlasTexture,
        geometry: batchDecalGeometry(labelPlacements, (p) => atlas.rects.get(p.texture)),
        atlas: true,
      })
    } else {
      for (const placement of labelPlacements) {
        let list = groups.get(placement.texture)
        if (!list) {
          list = []
          groups.set(placement.texture, list)
        }
        list.push(placement)
      }
    }
  }
  for (const [texture, placements] of groups) {
    batches.push({ texture, geometry: batchDecalGeometry(placements) })
  }
  return (
    <group>
      {batches.map((batch) => (
        <material
          geometry={batch.geometry}
          vertex={DECAL_VERTEX}
          fragment={DECAL_FRAGMENT}
          wgsl={{ module: DECAL_WGSL }}
          attributes={DECAL_ATTRIBUTES}
          uniforms={DECAL_UNIFORMS}
          samplers={DECAL_SAMPLERS}
          textures={() => [
            batch.atlas
              ? refreshLabelAtlas() ?? batch.texture.bitmap
              : decalBitmap(batch.texture),
          ]}
          textureOptions={DECAL_TEXTURE_OPTIONS}
          values={() => decalValues(batch.texture)}
          blend="normal"
          transparent={true}
          depthWrite={false}
          depthTest={true}
          cull="none"
        />
      ))}
    </group>
  )
})
