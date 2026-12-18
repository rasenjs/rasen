/**
 * Sea, quay skirt, rain and splashes — the original's `src/world/ground/water.js`.
 *
 * The sea is a variable-density grid displaced by four Gerstner-style waves
 * and shaded with foam along the quay wall, wind gusts, swell and sun glitter.
 * Rain and splashes are static quad lists whose per-vertex seed drives the
 * original's camera-wrapped particle motion in the vertex shader.
 */

import {
  sceneWgsl,
  type MaterialAttribute,
  type MaterialGeometry,
  type MaterialUniformDeclaration,
  type TextureOptions,
} from '@rasenjs/gfx'
import { SCENE_SHADOW_PCSS_GLSL, sceneShadowPcssWgsl } from '../post/shadows.ts'
import { PLAYER_DIMENSIONS, SKY_COLORS, SUN_LIGHT, WORLD_BOUNDS } from '../config.ts'
import { smoothstep } from '../tools/math.ts'
import { triangulate, type MeshGeometry } from '../tools/geometry.ts'
import { surfaceEnv } from '../materials/index.ts'
import { CLAMP_TEXTURE_OPTIONS, MASK_RECT, REPEAT_TEXTURE_OPTIONS } from './ground-geometry.ts'
import type { GroundState } from './ground-types.ts'
import { glsl, wgsl } from '../tools/shader-tags.ts'

/** A single directional wave component used by the sea shaders. */
interface Wave {
  /** Normalised direction along X. */
  dirX: number
  /** Normalised direction along Z. */
  dirZ: number
  /** Peak vertical displacement in metres. */
  amplitude: number
  /** Spatial frequency (rad per metre). */
  frequency: number
  /** Temporal frequency (rad per second), from the deep-water dispersion relation. */
  angularFrequency: number
}

/**
 * Build wave components from `[dirX, dirZ, periodSeconds, amplitude]` tuples.
 * Directions are normalised; omega follows sqrt(g * freq) (deep-water waves).
 */
function makeWaves(
  defs: ReadonlyArray<readonly [number, number, number, number]>
): Wave[] {
  return defs.map(([x, z, period, amplitude]) => {
    const length = Math.hypot(x, z)
    const dirX = x / length
    const dirZ = z / length
    const frequency = (2 * Math.PI) / period
    const angularFrequency = Math.sqrt(9.81 * frequency)
    return { dirX, dirZ, amplitude, frequency, angularFrequency }
  })
}

/** Swell waves shared by the vertex displacement, fragment slopes and CPU height query. */
const SWELL_WAVES = makeWaves([
  [-0.92, 0.39, 9.5, 0.06],
  [-0.75, -0.66, 5.7, 0.04],
  [-0.99, 0.12, 3.3, 0.026],
  [-0.5, 0.87, 2, 0.016],
])

/** Shorter chop used only for the fragment normal (slope B). */
const DETAIL_WAVES = makeWaves([
  [-0.8, 0.6, 1.31, 0.02],
  [-0.95, -0.31, 0.83, 0.014],
  [-0.35, -0.94, 0.57, 0.01],
  [-0.6, 0.8, 0.39, 0.007],
  [-1, 0.05, 0.27, 0.005],
  [0.3, 0.95, 0.47, 0.006],
  [-0.86, -0.51, 0.21, 0.0035],
])

/**
 * Format a constant for emitted shader source: one decimal for integers,
 * five decimals otherwise (matches the original's built shader text).
 */
const formatFloat = (value: number): string =>
  Number.isInteger(value) ? value.toFixed(1) : value.toFixed(5)

const SEA_DISPLACE_GLSL = SWELL_WAVES.map(
  (wave) =>
    `  { float ph = ${formatFloat(wave.frequency)} * dot(vec2(${formatFloat(wave.dirX)}, ${formatFloat(wave.dirZ)}), swp.xz) - ${formatFloat(wave.angularFrequency)} * uTime; sdisp.y += ${formatFloat(wave.amplitude)} * sin(ph); sdisp.xz += vec2(${formatFloat(wave.dirX)}, ${formatFloat(wave.dirZ)}) * (${formatFloat(wave.amplitude * 0.6)} * cos(ph)); }`
).join('\n')

const SEA_SLOPE_A_GLSL = SWELL_WAVES.map(
  (wave) =>
    `  slopeA += vec2(${formatFloat(wave.dirX)}, ${formatFloat(wave.dirZ)}) * (${formatFloat(wave.amplitude * wave.frequency)} * cos(${formatFloat(wave.frequency)} * dot(vec2(${formatFloat(wave.dirX)}, ${formatFloat(wave.dirZ)}), sxz) - ${formatFloat(wave.angularFrequency)} * uTime));`
).join('\n')

const SEA_SLOPE_B_GLSL = DETAIL_WAVES.map(
  (wave) =>
    `  slopeB += vec2(${formatFloat(wave.dirX)}, ${formatFloat(wave.dirZ)}) * (${formatFloat(wave.amplitude * wave.frequency)} * cos(${formatFloat(wave.frequency)} * dot(vec2(${formatFloat(wave.dirX)}, ${formatFloat(wave.dirZ)}), sxz) - ${formatFloat(wave.angularFrequency)} * uTime));`
).join('\n')

const SEA_DISPLACE_WGSL = SWELL_WAVES.map(
  (wave) =>
    wgsl`  { let ph = ${formatFloat(wave.frequency)} * dot(vec2<f32>(${formatFloat(wave.dirX)}, ${formatFloat(wave.dirZ)}), swp.xz) - ${formatFloat(wave.angularFrequency)} * u.uTime.x; sdisp.y = sdisp.y + ${formatFloat(wave.amplitude)} * sin(ph); sdisp.xz = sdisp.xz + vec2<f32>(${formatFloat(wave.dirX)}, ${formatFloat(wave.dirZ)}) * (${formatFloat(wave.amplitude * 0.6)} * cos(ph)); }`
).join('\n')

const SEA_SLOPE_A_WGSL = SWELL_WAVES.map(
  (wave) =>
    wgsl`  slopeA = slopeA + vec2<f32>(${formatFloat(wave.dirX)}, ${formatFloat(wave.dirZ)}) * (${formatFloat(wave.amplitude * wave.frequency)} * cos(${formatFloat(wave.frequency)} * dot(vec2<f32>(${formatFloat(wave.dirX)}, ${formatFloat(wave.dirZ)}), sxz) - ${formatFloat(wave.angularFrequency)} * u.uTime.x));`
).join('\n')

const SEA_SLOPE_B_WGSL = DETAIL_WAVES.map(
  (wave) =>
    wgsl`  slopeB = slopeB + vec2<f32>(${formatFloat(wave.dirX)}, ${formatFloat(wave.dirZ)}) * (${formatFloat(wave.amplitude * wave.frequency)} * cos(${formatFloat(wave.frequency)} * dot(vec2<f32>(${formatFloat(wave.dirX)}, ${formatFloat(wave.dirZ)}), sxz) - ${formatFloat(wave.angularFrequency)} * u.uTime.x));`
).join('\n')

/** Sea surface height at a world position (the original's `Lb`). */
export function seaHeight(x: number, z: number, time: number): number {
  // Fade the swell out away from the apron / quay so the far sea stays flat.
  const waveEnvelope = 1 - smoothstep(50, 220, Math.hypot(x - 30, z))
  let height = 0
  for (const wave of SWELL_WAVES) {
    height +=
      wave.amplitude *
      Math.sin(
        wave.frequency * (wave.dirX * x + wave.dirZ * z) - wave.angularFrequency * time
      )
  }
  return WORLD_BOUNDS.seaY + height * waveEnvelope
}

/** GLSL vertex shader for the sea surface (wave displacement). */
export const SEA_VERTEX = glsl`#version 300 es
precision highp float;
in vec3 a_position;
uniform mat4 u_viewProj;
uniform mat4 u_model;
uniform float uTime;
out vec3 vGWorld;
out float vSAmp;
void main() {
  vec3 swp = (u_model * vec4(a_position, 1.0)).xyz;
  vSAmp = 1.0 - smoothstep(50.0, 220.0, distance(swp.xz, vec2(30.0, 0.0)));
  vec3 sdisp = vec3(0.0);
${SEA_DISPLACE_GLSL}
  vec3 transformed = a_position + sdisp * vSAmp;
  vGWorld = swp;
  gl_Position = u_viewProj * u_model * vec4(transformed, 1.0);
}
`

/** GLSL fragment shader for the sea (foam, wind gusts, sun glitter, reflection). */
export const SEA_FRAGMENT = glsl`#version 300 es
precision highp float;
precision highp int;

in vec3 vGWorld;
in float vSAmp;
out vec4 fragColor;

uniform sampler2D uDetail;
uniform sampler2D uDetailN;
uniform sampler2D tNoise;
uniform float uTime;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform vec3 uEnvSky, uEnvHorizon, uEnvGround;
uniform float uEnvIntensity;
uniform float uExposure, uTonemap;
uniform vec3 u_lightDir;
uniform vec3 u_cameraPos;
uniform float u_srgbOut;

${SCENE_SHADOW_PCSS_GLSL}

const float PI = 3.14159265359;

float gRough;
vec2 gNxz;
float gOcc;
float gSDist;
float gSpark;

float ggxD(float ndh, float a) {
  float a2 = a * a;
  float d = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / (PI * d * d + 1e-6);
}
// three's visibilityGGX (height-correlated Smith GGX).
float visGGX(float ndl, float ndv, float r) {
  float a = r * r;
  float a2 = a * a;
  float ggxv = ndl * sqrt(ndv * ndv * (1.0 - a2) + a2);
  float ggxl = ndv * sqrt(ndl * ndl * (1.0 - a2) + a2);
  return 0.5 / (ggxv + ggxl);
}
vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
float skyN2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return texture(tNoise, (i + f + 0.5) / 256.0).r;
}
float skyFbm5(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) { s += a * skyN2(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.3; a *= 0.5; }
  return s / 0.96875;
}
float skyFbm3(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 3; i++) { s += a * skyN2(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.3; a *= 0.5; }
  return s / 0.875;
}
// Sharp sky radiance: the sky shader's clear-sky gradient, cloud deck, horizon
// glow, sun aureole and below-horizon ground bounce (uEnv = 1, uTime = 0).
vec3 skySharp(vec3 d) {
  float h = max(d.y, 0.0);
  float ts = clamp(dot(normalize(d.xz + vec2(1e-5)), normalize(u_lightDir.xz)) * 0.5 + 0.5, 0.0, 1.0);
  vec3 hc = mix(uEnvGround, uEnvGround * 1.25 + vec3(0.05, 0.03, 0.02), smoothstep(0.2, 0.75, ts));
  hc = mix(hc, uEnvHorizon * vec3(1.9, 1.55, 1.2), pow(ts, 6.0));
  hc = mix(hc, vec3(1.0, 0.60, 0.24) * 3.4, pow(ts, 34.0));
  vec3 midC = mix(vec3(0.15, 0.24, 0.36), vec3(0.72, 0.50, 0.34), pow(ts, 3.0));
  vec3 c = mix(hc, midC, smoothstep(0.0, 0.17, h));
  c = mix(c, vec3(0.085, 0.145, 0.24), smoothstep(0.10, 0.5, h));
  float mu = dot(d, normalize(u_lightDir));
  float s = max(mu, 0.0);
  c += uSunColor * vec3(1.0, 0.86, 0.68) * (pow(s, 8.0) * 0.14 + pow(s, 64.0) * 0.55 + pow(s, 600.0) * 2.2 + pow(s, 6000.0) * 14.0);

  // cloud deck (the original's PMREM captures the sky with uEnv = 1, uTime = 0)
  vec2 cuv = d.xz / (h + 0.10) * vec2(0.62, 0.95);
  vec2 q = cuv;
  float warp = skyFbm3(q * 0.45 + 7.1);
  vec2 qq = q + (warp - 0.5) * 1.3;
  float dens = skyFbm5(qq);
  float ridg = 1.0 - abs(2.0 * skyFbm3(qq * 3.1 + 5.0) - 1.0);
  dens = dens * 0.86 + (ridg - 0.6) * 0.16 * smoothstep(0.03, 0.25, h);
  float big = skyN2(q * 0.19 + 3.7);
  float body = dens * 0.74 + big * 0.36;
  float cov = smoothstep(0.31, 0.50, body);
  float edge = mix(0.030, 0.285, pow(ts, 1.7));
  float rag = (skyN2(q * 0.9 + 11.0) - 0.5) * 0.16 + (dens - 0.5) * 0.10;
  float deck = smoothstep(edge - 0.035, edge + 0.11, h + rag * (0.35 + ts));
  cov *= deck;
  float hole = smoothstep(0.972, 0.9985, mu + (dens - 0.5) * 0.012);
  cov *= 1.0 - 0.93 * hole;
  float scud = smoothstep(0.55, 0.85, skyFbm3(q * vec2(0.55, 1.9) + 31.0)) * (1.0 - deck) * smoothstep(0.02, 0.10, h) * 0.55 * (1.0 - 0.8 * hole);
  vec2 sd = normalize(u_lightDir.xz);
  float densS = skyFbm5(qq + sd * 0.22);
  float relief = clamp((dens - densS) * 4.5 + 0.5, 0.0, 1.0);
  float thick = smoothstep(0.40, 0.72, body);
  vec3 cool = mix(vec3(0.155, 0.195, 0.255), vec3(0.030, 0.042, 0.064), thick);
  cool *= 0.55 + 0.9 * relief * relief;
  cool += vec3(0.07, 0.10, 0.15) * pow(1.0 - thick, 3.0);
  float nearSun = pow(ts, 5.0) * exp(-max(h - edge, 0.0) * 4.5) * 0.9 + pow(s, 7.0) * 0.9;
  vec3 warm = (uEnvHorizon * vec3(1.30, 0.66, 0.40)) * nearSun * (0.05 + 2.2 * relief * relief * relief) * 1.15;
  float rim = cov * (1.0 - cov) * 4.0;
  warm += uSunColor * rim * pow(ts, 4.0) * (0.5 + 1.6 * pow(s, 6.0)) * (1.0 - 0.85 * hole);
  vec3 cloudC = cool + warm;
  cloudC = mix(cloudC, hc * 0.55 + cloudC * 0.45, exp(-h * 11.0));
  c = mix(c, cloudC, cov * 0.985);
  vec3 scudC = mix(vec3(0.10, 0.11, 0.14), uEnvHorizon * 1.5, pow(ts, 3.0)) + uSunColor * pow(s, 24.0) * 2.0;
  c = mix(c, scudC, scud);

  if (d.y < 0.0) {
    float t = clamp(-d.y * 5.0, 0.0, 1.0);
    vec3 low = vec3(0.060, 0.064, 0.070) + uEnvHorizon * 0.55 * pow(ts, 6.0) * exp(d.y * 7.0);
    vec3 hcSun = hc + uSunColor * pow(s, 48.0) * 1.5;
    c = mix(hcSun, low, smoothstep(0.0, 1.0, t));
  }
  return min(c, vec3(6.0));
}
vec3 skyRefl(vec3 d, float rough) {
  vec3 sharp = skySharp(d);
  vec3 blur = mix(uEnvHorizon * 0.8, uEnvSky, clamp(max(d.y, 0.0) * 0.5 + 0.5, 0.0, 1.0));
  return mix(sharp, blur, clamp(rough * 1.4, 0.0, 1.0));
}

void main() {
  vec2 sxz = vGWorld.xz;
  float sd = length(u_cameraPos - vGWorld); gSDist = sd;
  vec2 slopeA = vec2(0.0), slopeB = vec2(0.0);
${SEA_SLOPE_A_GLSL}
${SEA_SLOPE_B_GLSL}
  float nearB = 1.0 - smoothstep(25.0, 110.0, sd);
  vec2 t1 = texture(uDetailN, sxz * 0.113 + uTime * vec2(-0.021, 0.009)).ba - 0.5;
  vec2 t2 = texture(uDetailN, sxz * 0.031 + uTime * vec2(-0.007, -0.004)).ba - 0.5;
  vec2 t3 = texture(uDetailN, sxz.yx * 0.39 + uTime * vec2(0.031, -0.027)).ba - 0.5;
  gNxz = slopeA * vSAmp + slopeB * nearB + t1 * 0.2 + t2 * 0.24 + t3 * 0.1 * nearB;
  // foam / scum along the quay wall (x = 30) and around the moored hull x[33,49] z[-60,-9]
  float dq = sxz.x - 30.0;
  vec2 hq = abs(sxz - vec2(41.0, -34.5)) - vec2(4.0, 21.5);
  float dh = length(max(hq, 0.0)) + min(max(hq.x, hq.y), 0.0) - 4.0;
  float de = min(dq, dh);
  vec4 fn = texture(uDetail, sxz * 0.41 + uTime * vec2(-0.012, 0.007));
  vec4 fn2 = texture(uDetail, sxz * 0.093 + uTime * vec2(0.004, 0.003));
  float band = 1.0 - smoothstep(0.0, 0.2 + fn2.g * fn2.g * 2.2, de);
  float foam = clamp(band * smoothstep(0.5, 0.68, fn.a * 0.55 + fn.r * 0.25 + fn2.g * 0.3 + band * 0.2), 0.0, 1.0) * step(-0.3, de);
  float scum = (1.0 - smoothstep(0.0, 5.0, de)) * smoothstep(0.4, 0.7, fn2.g);
  vec3 alb = vec3(0.0045, 0.013, 0.017);
  alb = mix(alb, vec3(0.03, 0.04, 0.034), scum * 0.6);
  alb = mix(alb, vec3(0.3, 0.32, 0.3), foam * 0.7);
  // wind structure: broad cat's-paw patches (ruffled, darker, duller) between calmer slicks, plus long swell shading
  vec4 fn3 = texture(uDetail, sxz * 0.0123 + uTime * vec2(0.0016, 0.0011));
  float gust = smoothstep(0.38, 0.62, fn2.g * 0.45 + fn3.g * 0.75 - 0.1);
  float swell = sin(dot(sxz, vec2(-0.118, 0.05)) - uTime * 0.55 + fn3.a * 5.0) * 0.5 + 0.5;
  gNxz = gNxz * mix(0.4, 1.35, gust) + vec2(-0.92, 0.39) * (swell - 0.5) * 0.07;
  gSpark = mix(0.55, 1.0, swell) * mix(1.0, 0.6, gust);
  alb *= mix(1.0, 0.6, gust);
  gRough = mix(mix(0.1, 0.32, smoothstep(12.0, 380.0, sd)) * mix(0.62, 1.5, gust), 0.65, max(foam, scum * 0.3));
  gNxz *= 1.0 - foam * 0.6;
  gOcc = mix(0.3, 1.0, smoothstep(0.0, 8.0, de)) * mix(0.8, 1.05, swell);

  vec3 N = normalize(vec3(-gNxz.x, 1.0, -gNxz.y));
  float shadow = sceneShadowN(vGWorld, N);
  vec3 V = normalize(u_cameraPos - vGWorld);
  vec3 L = normalize(u_lightDir);
  float ndl = max(dot(N, L), 0.0);
  float ndv = max(dot(N, V), 1e-4);
  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);
  vec3 F0 = vec3(0.04);
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - max(dot(H, V), 0.0), 5.0);
  float D = ggxD(ndh, gRough * gRough);
  float Vis = visGGX(ndl, ndv, gRough);
  vec3 spec = D * Vis * F;
  vec3 kD = (1.0 - F);
  vec3 directDiff = kD * alb / PI * uSunColor * uSunIntensity * ndl * shadow;
  vec3 directSpec = spec * uSunColor * uSunIntensity * ndl * shadow;
  vec3 sv = normalize(vGWorld - u_cameraPos);
  float az = max(dot(normalize(sv.xz + vec2(1e-5)), normalize(u_lightDir.xz)), 0.0);
  directSpec = min(directSpec, vec3(40.0)) * gSpark * mix(0.3, 1.0, az * az * az);

  vec3 irr = mix(uEnvGround, uEnvSky, N.y * 0.5 + 0.5);
  vec3 envDiffuse = alb * irr * uEnvIntensity * gOcc;
  vec3 R = reflect(-V, N);
  vec3 envSpecColor = skyRefl(R, gRough);
  float fres = pow(1.0 - ndv, 5.0);
  vec3 envSpec = envSpecColor * (F0 + (max(vec3(1.0 - gRough), F0) - F0) * fres) * uEnvIntensity * mix(1.0, 0.35, gRough) * gOcc;

  vec3 color = directDiff + directSpec + envDiffuse + envSpec;
  vec3 sdir = normalize(vGWorld - u_cameraPos);
  float toSun = pow(max(dot(normalize(sdir.xz + vec2(1e-5)), normalize(u_lightDir.xz)), 0.0), 3.0);
  vec3 hz = mix(uEnvGround * 0.85, uEnvHorizon * 0.8, toSun);
  color = mix(color, hz, smoothstep(220.0, 860.0, gSDist) * 0.8);
  if (uTonemap > 0.5) {
    color = aces(color * uExposure);
    color = pow(color, vec3(1.0 / 2.2));
  } else if (u_srgbOut > 0.5) {
    color = pow(max(color, vec3(0.0)), vec3(1.0 / 2.2));
  }
  fragColor = vec4(max(color, vec3(0.0)), 1.0);
}
`

/** Vertex attribute layout of the sea material. */
export const SEA_ATTRIBUTES: readonly MaterialAttribute[] = [
  { name: 'a_position', components: 3 },
]

/** Uniform declarations for the sea material. */
export const SEA_UNIFORMS: readonly MaterialUniformDeclaration[] = [
  { name: 'uTime', type: 'float' },
  { name: 'uSunColor', type: 'vec3' },
  { name: 'uSunIntensity', type: 'float' },
  { name: 'uEnvSky', type: 'vec3' },
  { name: 'uEnvHorizon', type: 'vec3' },
  { name: 'uEnvGround', type: 'vec3' },
  { name: 'uEnvIntensity', type: 'float' },
  { name: 'uExposure', type: 'float' },
  { name: 'uTonemap', type: 'float' },
]

/** Sampler names for the sea material. */
export const SEA_SAMPLERS = ['uDetail', 'uDetailN', 'tNoise'] as const

/** Texture sampling options matching {@link SEA_SAMPLERS}. */
export const SEA_TEXTURE_OPTIONS: readonly TextureOptions[] = [
  REPEAT_TEXTURE_OPTIONS,
  REPEAT_TEXTURE_OPTIONS,
  { wrapS: 0x2901, wrapT: 0x2901, minFilter: 0x2601, magFilter: 0x2601 },
]

/**
 * Build a monotonically increasing coordinate list with geometrically growing
 * spacing: useful for sea grids that are dense near the camera and coarse at
 * the horizon. `maxStep` caps the spacing.
 */
function growPositions(
  start: number,
  end: number,
  step: number,
  growth: number,
  maxStep: number
): number[] {
  const positions = [start]
  let cursor = start
  let stride = step
  while (cursor < end - 0.001) {
    cursor = Math.min(end, cursor + stride)
    positions.push(cursor)
    stride = Math.min(maxStep, stride * growth)
  }
  return positions
}

/**
 * Build the sea surface grid: a variable-density mesh covering the visible sea
 * (dense near the quay at x = 27.5, sparse toward the horizon), triangulated
 * for the material pass.
 */
export function createSeaGeometry(): MeshGeometry {
  const seaY = WORLD_BOUNDS.seaY
  const xCoords = growPositions(27.5, 880, 0.75, 1.075, 120)
  const zPositive = growPositions(48, 880, 0.9, 1.085, 120)
  // Mirror the positive Z rows, fill the centre uniformly, then append the
  // positive rows again so the grid spans [-880, 880] on Z.
  const zCoords = zPositive
    .map((z) => -z)
    .reverse()
    .concat(growPositions(-48 + 0.9, 48 - 0.9, 0.9, 1, 0.9), zPositive.slice(0))
  const xCount = xCoords.length
  const zCount = zCoords.length
  const vertices: number[] = []
  for (let row = 0; row < zCount; row++) {
    for (let col = 0; col < xCount; col++) {
      vertices.push(xCoords[col], seaY, zCoords[row])
    }
  }
  const indices: number[] = []
  for (let row = 0; row < zCount - 1; row++) {
    for (let col = 0; col < xCount - 1; col++) {
      const vertex00 = row * xCount + col
      const vertex10 = vertex00 + 1
      const vertex01 = vertex00 + xCount
      const vertex11 = vertex01 + 1
      indices.push(vertex00, vertex01, vertex10, vertex10, vertex01, vertex11)
    }
  }
  const addQuad = (x0: number, z0: number, x1: number, z1: number): void => {
    const base = vertices.length / 3
    vertices.push(x0, seaY, z0, x1, seaY, z0, x0, seaY, z1, x1, seaY, z1)
    indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3)
  }
  addQuad(-880, -880, 27.5, -158)
  addQuad(-880, 158, 27.5, 880)
  addQuad(-880, -158, -158, 158)
  return triangulate({
    vertices: new Float32Array(vertices),
    indices,
  })
}

/** Per-frame uniform values for the sea material. */
export function seaUniformValues(
  state: GroundState
): Record<string, number | readonly number[]> {
  return {
    uTime: state.time.value,
    uSunColor: surfaceEnv.sunColor,
    uSunIntensity: surfaceEnv.sunIntensity,
    uEnvSky: surfaceEnv.envSky,
    uEnvHorizon: surfaceEnv.envHorizon,
    uEnvGround: surfaceEnv.envGround,
    uEnvIntensity: surfaceEnv.envIntensity * 0.5,
    uExposure: surfaceEnv.exposure,
    uTonemap: surfaceEnv.tonemap,
  }
}

// --- rain -------------------------------------------------------------------

const RAIN_VEL = [-2.6, -9.4, 1.1] as const
const RAIN_BOX = [26, 15, 26] as const
const SUN_DIR = [SUN_LIGHT.dir.x, SUN_LIGHT.dir.y, SUN_LIGHT.dir.z] as const
const RAIN_SUN_COL = [
  SUN_LIGHT.color[0] * 1.9,
  SUN_LIGHT.color[1] * 1.9,
  SUN_LIGHT.color[2] * 1.9,
] as const
const RAIN_AMB = [
  SKY_COLORS.fog[0] * 0.15,
  SKY_COLORS.fog[1] * 0.15,
  SKY_COLORS.fog[2] * 0.15,
] as const

/** GLSL vertex shader for the camera-wrapped rain streaks. */
export const RAIN_VERTEX = glsl`#version 300 es
precision highp float;
in vec3 a_position;
in vec4 a_color;
uniform mat4 u_viewProj;
uniform mat4 u_model;
uniform float uTime, uRain, uPix;
uniform vec3 uVel, uBox, uSunDir, uSunCol, uAmb;
uniform vec3 u_cameraPos;
out vec3 vCol;
out float vA;
out vec2 vUv;
float wPhase(float c){ float g = 0.72; return (1.0 - g * g) / (12.566 * pow(1.0 + g * g - 2.0 * g * c, 1.5)); }
void main() {
  vUv = a_position.xy;
  float sp = 0.82 + 0.36 * a_color.w;
  vec3 vel = uVel * sp;
  vec3 p = a_color.xyz * uBox + vel * uTime;
  p = mod(p - u_cameraPos + 0.5 * uBox, uBox) - 0.5 * uBox + u_cameraPos;
  float len = 0.03 * length(vel);
  float kill = 0.0;
  if (fract(a_color.w * 7.13 + a_color.x) > uRain) kill = 1.0;
  if (p.y < (p.x > 30.0 ? -1.6 : 0.0)) kill = 1.0;
  vec3 dir = normalize(vel);
  vec3 toP = p - u_cameraPos; float dist = length(toP);
  vec3 side = normalize(cross(dir, toP));
  float w0 = 0.005 + 0.004 * fract(a_color.w * 3.7);
  float w = max(w0, dist * uPix * 0.75);
  vec3 wp = p + dir * (len * (a_position.y - 0.5)) + side * (w * a_position.x);
  float a = (w0 / w) * smoothstep(0.7, 2.6, dist) * (1.0 - smoothstep(0.38, 0.5, dist / uBox.x));
  float c = dot(toP / max(dist, 1e-3), uSunDir);
  vCol = uAmb + uSunCol * wPhase(c);
  vA = a * (0.55 + 0.45 * fract(a_color.w * 13.3));
  gl_Position = kill > 0.5 ? vec4(2.0, 2.0, 2.0, 1.0) : u_viewProj * u_model * vec4(wp, 1.0);
}
`

/** GLSL fragment shader for rain streaks (soft alpha edges). */
export const RAIN_FRAGMENT = glsl`#version 300 es
precision highp float;
in vec3 vCol;
in float vA;
in vec2 vUv;
out vec4 fragColor;
uniform float uExposure, uTonemap;
uniform float u_srgbOut;
vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
void main() {
  float x = 1.0 - abs(vUv.x) * 2.0;
  float e = smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.55, vUv.y);
  vec3 col = vCol;
  if (uTonemap > 0.5) {
    col = aces(col * uExposure);
    col = pow(col, vec3(1.0 / 2.2));
  } else if (u_srgbOut > 0.5) {
    col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
  }
  fragColor = vec4(col, vA * x * e);
}
`

/** Vertex attribute layout of the rain material. */
export const RAIN_ATTRIBUTES: readonly MaterialAttribute[] = [
  { name: 'a_position', components: 3 },
  { name: 'a_color', components: 4 },
]

/** Uniform declarations for the rain material. */
export const RAIN_UNIFORMS: readonly MaterialUniformDeclaration[] = [
  { name: 'uTime', type: 'float' },
  { name: 'uRain', type: 'float' },
  { name: 'uPix', type: 'float' },
  { name: 'uVel', type: 'vec3' },
  { name: 'uBox', type: 'vec3' },
  { name: 'uSunDir', type: 'vec3' },
  { name: 'uSunCol', type: 'vec3' },
  { name: 'uAmb', type: 'vec3' },
  { name: 'uExposure', type: 'float' },
  { name: 'uTonemap', type: 'float' },
]

/** The rain material samples no textures. */
export const RAIN_SAMPLERS: readonly string[] = []

/** Per-frame uniform values for the rain material. */
export function rainUniformValues(
  state: GroundState
): Record<string, number | readonly number[]> {
  const fov = PLAYER_DIMENSIONS.fov
  const pix = (2 * Math.tan((fov * Math.PI) / 360)) / Math.max(1, window.innerHeight)
  return {
    uTime: state.rainTime.value,
    uRain: state.rainLevel.value,
    uPix: pix,
    uVel: RAIN_VEL,
    uBox: RAIN_BOX,
    uSunDir: SUN_DIR,
    uSunCol: RAIN_SUN_COL,
    uAmb: RAIN_AMB,
    uExposure: surfaceEnv.exposure,
    uTonemap: surfaceEnv.tonemap,
  }
}

// --- splashes ---------------------------------------------------------------

/** GLSL vertex shader for the rain-splash crown quads. */
export const SPLASH_VERTEX = glsl`#version 300 es
precision highp float;
in vec3 a_position;
in vec4 a_color;
uniform mat4 u_viewProj;
uniform mat4 u_model;
uniform float uTime, uRain;
uniform vec3 uSunDir, uSunCol, uAmb, uMaskRect;
uniform sampler2D uMask;
uniform vec3 u_cameraPos;
out vec3 vCol;
out float vA;
out vec2 vUv;
out float vLife;
float wPhase(float c){ float g = 0.72; return (1.0 - g * g) / (12.566 * pow(1.0 + g * g - 2.0 * g * c, 1.5)); }
vec2 sHash(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
void main() {
  vUv = a_position.xy;
  float period = 0.26 + 0.14 * a_color.z;
  float tt = uTime / period + a_color.w * 10.0; float cyc = floor(tt); float life = fract(tt);
  vec2 r = sHash(a_color.xy * 91.7 + cyc * 0.371);
  vec2 rr = r - 0.5; rr *= 0.35 + 1.3 * abs(rr);
  vec2 snap = floor(u_cameraPos.xz / 4.0) * 4.0;
  vec3 p = vec3(snap.x + rr.x * 30.0, 0.0, snap.y + rr.y * 30.0);
  float kill = 0.0;
  vec2 muv = (p.xz - uMaskRect.xy) * uMaskRect.z;
  float inM = step(0.0, muv.x) * step(muv.x, 1.0) * step(0.0, muv.y) * step(muv.y, 1.0);
  float pud = step(textureLod(uMask, muv, 0.0).r, 0.49) * inM;
  float k = fract(a_color.w * 5.3 + cyc * 0.17);
  if (pud < 0.5 && k > 0.3) kill = 1.0;
  if (k > 0.2 + 0.8 * uRain) kill = 1.0;
  if (p.x > 29.7) kill = 1.0;
  float sz = mix(0.04, 0.08, a_color.z) * mix(0.65, 1.0, pud);
  float wd = sz * (0.7 + 1.5 * life), ht = sz * (0.4 + 1.3 * sin(life * 3.14159));
  vec3 toP = p - u_cameraPos; float dist = length(toP);
  vec3 side = normalize(vec3(toP.z, 0.0, -toP.x));
  vec3 wp = p + side * (wd * a_position.x * 2.0) + vec3(0.0, ht * a_position.y + 0.004, 0.0);
  float c = dot(toP / max(dist, 1e-3), uSunDir);
  vCol = uAmb * 1.4 + uSunCol * wPhase(c) * 0.8;
  vA = (1.0 - life) * (1.0 - smoothstep(11.0, 15.0, dist)) * mix(0.5, 1.0, pud);
  vLife = life;
  gl_Position = kill > 0.5 ? vec4(2.0, 2.0, 2.0, 1.0) : u_viewProj * u_model * vec4(wp, 1.0);
}
`

/** GLSL fragment shader for rain splashes (crown arc + droplets). */
export const SPLASH_FRAGMENT = glsl`#version 300 es
precision highp float;
in vec3 vCol;
in float vA;
in vec2 vUv;
in float vLife;
out vec4 fragColor;
uniform float uExposure, uTonemap;
uniform float u_srgbOut;
vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
void main() {
  float x = vUv.x * 2.0, y = vUv.y;
  // little crown: a rim arc that opens outward, plus a few thrown droplets
  float dome = smoothstep(1.0, 0.25, length(vec2(x * 1.15, y * 1.5)));
  float crown = dome * (0.35 + 0.65 * smoothstep(0.25, 0.75, length(vec2(x, y * 1.4))));
  float core = smoothstep(0.5, 0.0, length(vec2(x * 1.6, (y - 0.25) * 1.6))) * (1.0 - vLife);
  float dots = smoothstep(0.16, 0.05, length(vec2(abs(x) - 0.75, y - 0.82))) + smoothstep(0.14, 0.04, length(vec2(x - 0.2, y - 0.93)));
  float a = clamp(crown * 0.5 + core * 0.8 + dots * 0.0, 0.0, 1.0) * vA * 0.6;
  if (a < 0.003) discard;
  vec3 col = vCol;
  if (uTonemap > 0.5) {
    col = aces(col * uExposure);
    col = pow(col, vec3(1.0 / 2.2));
  } else if (u_srgbOut > 0.5) {
    col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
  }
  fragColor = vec4(col, a);
}
`

/** Vertex attribute layout of the splash material. */
export const SPLASH_ATTRIBUTES: readonly MaterialAttribute[] = [
  { name: 'a_position', components: 3 },
  { name: 'a_color', components: 4 },
]

/** Uniform declarations for the splash material. */
export const SPLASH_UNIFORMS: readonly MaterialUniformDeclaration[] = [
  { name: 'uTime', type: 'float' },
  { name: 'uRain', type: 'float' },
  { name: 'uSunDir', type: 'vec3' },
  { name: 'uSunCol', type: 'vec3' },
  { name: 'uAmb', type: 'vec3' },
  { name: 'uMaskRect', type: 'vec3' },
  { name: 'uExposure', type: 'float' },
  { name: 'uTonemap', type: 'float' },
]

/** Sampler names for the splash material. */
export const SPLASH_SAMPLERS = ['uMask'] as const

/** Texture options for the splash puddle mask (clamped). */
export const SPLASH_TEXTURE_OPTIONS: readonly TextureOptions[] = [CLAMP_TEXTURE_OPTIONS]

/** Per-frame uniform values for the splash material. */
export function splashUniformValues(
  state: GroundState
): Record<string, number | readonly number[]> {
  return {
    uTime: state.rainTime.value,
    uRain: state.rainLevel.value,
    uSunDir: SUN_DIR,
    uSunCol: RAIN_SUN_COL,
    uAmb: RAIN_AMB,
    uMaskRect: [MASK_RECT.x0, MASK_RECT.z0, 1 / MASK_RECT.size],
    uExposure: surfaceEnv.exposure,
    uTonemap: surfaceEnv.tonemap,
  }
}

// --- particle geometry ------------------------------------------------------

// One winding per quad; the material draws with cull="none" (the original
// uses DoubleSide for rain and splashes).
const QUAD_CORNERS: ReadonlyArray<readonly [number, number]> = [
  [-0.5, 0],
  [0.5, 0],
  [-0.5, 1],
  [-0.5, 1],
  [0.5, 0],
  [0.5, 1],
]

/**
 * Build a list of camera-facing particle quads. Each quad carries a per-particle
 * `a_color` seed (4 random floats) that drives the shader's wrap/cycle motion.
 */
function createParticleGeometry(
  count: number,
  rng: () => number
): MaterialGeometry {
  const vertices = new Float32Array(count * QUAD_CORNERS.length * 3)
  const colors = new Float32Array(count * QUAD_CORNERS.length * 4)
  let vertexCursor = 0
  let colorCursor = 0
  for (let i = 0; i < count; i++) {
    // Per-particle seed: xyz in [0,1) place the particle, w drives its phase.
    const seedX = rng()
    const seedY = rng()
    const seedZ = rng()
    const seedW = rng()
    for (const [cornerX, cornerY] of QUAD_CORNERS) {
      vertices[vertexCursor++] = cornerX
      vertices[vertexCursor++] = cornerY
      vertices[vertexCursor++] = 0
      colors[colorCursor++] = seedX
      colors[colorCursor++] = seedY
      colors[colorCursor++] = seedZ
      colors[colorCursor++] = seedW
    }
  }
  return { vertices, vertexColors: colors }
}

/** Build the static rain-quad geometry (one quad per streak). */
export function createRainGeometry(
  count: number,
  rng: () => number
): MaterialGeometry {
  return createParticleGeometry(count, rng)
}

/** Build the static splash-quad geometry (one quad per splash). */
export function createSplashGeometry(
  count: number,
  rng: () => number
): MaterialGeometry {
  return createParticleGeometry(count, rng)
}

// --- WGSL twins -------------------------------------------------------------

const SEA_WGSL_UNIFORMS = wgsl`
  uTime: vec4<f32>,
  uSunColor: vec4<f32>,
  uSunIntensity: vec4<f32>,
  uEnvSky: vec4<f32>,
  uEnvHorizon: vec4<f32>,
  uEnvGround: vec4<f32>,
  uEnvIntensity: vec4<f32>,
  uExposure: vec4<f32>,
  uTonemap: vec4<f32>,
`

const SEA_WGSL_SAMPLERS = wgsl`
@group(0) @binding(1) var uDetail: texture_2d<f32>;
@group(0) @binding(2) var sDetail: sampler;
@group(0) @binding(3) var uDetailN: texture_2d<f32>;
@group(0) @binding(4) var sDetailN: sampler;
@group(0) @binding(5) var tNoise: texture_2d<f32>;
@group(0) @binding(6) var sNoise: sampler;
`

const SEA_WGSL_IO = wgsl`
struct SeaIn {
  @builtin(position) fragPos: vec4<f32>,
  @location(0) vGWorld: vec3<f32>,
  @location(1) vSAmp: f32,
}
`

const SEA_WGSL_VERTEX_BODY = wgsl`
@vertex fn vertexMain(@location(0) a_position: vec3<f32>) -> SeaIn {
  let swp = (u.u_model * vec4<f32>(a_position, 1.0)).xyz;
  let vSAmp = 1.0 - smoothstep(50.0, 220.0, distance(swp.xz, vec2<f32>(30.0, 0.0)));
  var sdisp = vec3<f32>(0.0);
${SEA_DISPLACE_WGSL}
  let transformed = a_position + sdisp * vSAmp;
  var out: SeaIn;
  out.vGWorld = swp;
  out.vSAmp = vSAmp;
  out.fragPos = u.u_viewProj * u.u_model * vec4<f32>(transformed, 1.0);
  return out;
}
`

const SEA_WGSL_FRAGMENT_BODY = wgsl`
const PI: f32 = 3.14159265359;

var<private> gRough: f32;
var<private> gNxz: vec2<f32>;
var<private> gOcc: f32;
var<private> gSDist: f32;
var<private> gSpark: f32;

fn ggxD(ndh: f32, a: f32) -> f32 {
  let a2 = a * a;
  let d = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / (PI * d * d + 1e-6);
}
// three's visibilityGGX (height-correlated Smith GGX).
fn visGGX(ndl: f32, ndv: f32, r: f32) -> f32 {
  let a = r * r;
  let a2 = a * a;
  let ggxv = ndl * sqrt(ndv * ndv * (1.0 - a2) + a2);
  let ggxl = ndv * sqrt(ndl * ndl * (1.0 - a2) + a2);
  return 0.5 / (ggxv + ggxl);
}
fn aces(x: vec3<f32>) -> vec3<f32> {
  const a = vec3<f32>(2.51);
  const b = vec3<f32>(0.03);
  const c = vec3<f32>(2.43);
  const d = vec3<f32>(0.59);
  const e = vec3<f32>(0.14);
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}
fn skyN2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return textureSampleLevel(tNoise, sNoise, (i + f + vec2<f32>(0.5)) / 256.0, 0.0).r;
}
fn skyFbm5(p: vec2<f32>) -> f32 {
  var a = 0.5;
  var s = 0.0;
  var q = p;
  for (var i = 0; i < 5; i = i + 1) {
    s = s + a * skyN2(q);
    q = mat2x2<f32>(1.6, 1.2, -1.2, 1.6) * q + vec2<f32>(17.3);
    a = a * 0.5;
  }
  return s / 0.96875;
}
fn skyFbm3(p: vec2<f32>) -> f32 {
  var a = 0.5;
  var s = 0.0;
  var q = p;
  for (var i = 0; i < 3; i = i + 1) {
    s = s + a * skyN2(q);
    q = mat2x2<f32>(1.6, 1.2, -1.2, 1.6) * q + vec2<f32>(17.3);
    a = a * 0.5;
  }
  return s / 0.875;
}
// Sharp sky radiance: the sky shader's clear-sky gradient, cloud deck, horizon
// glow, sun aureole and below-horizon ground bounce (uEnv = 1, uTime = 0).
fn skySharp(d: vec3<f32>) -> vec3<f32> {
  let h = max(d.y, 0.0);
  let ts = clamp(dot(normalize(d.xz + vec2<f32>(1e-5)), normalize(u.u_lightDir.xz)) * 0.5 + 0.5, 0.0, 1.0);
  var hc = mix(u.uEnvGround.xyz, u.uEnvGround.xyz * 1.25 + vec3<f32>(0.05, 0.03, 0.02), smoothstep(0.2, 0.75, ts));
  hc = mix(hc, u.uEnvHorizon.xyz * vec3<f32>(1.9, 1.55, 1.2), pow(ts, 6.0));
  hc = mix(hc, vec3<f32>(1.0, 0.60, 0.24) * 3.4, pow(ts, 34.0));
  let midC = mix(vec3<f32>(0.15, 0.24, 0.36), vec3<f32>(0.72, 0.50, 0.34), pow(ts, 3.0));
  var c = mix(hc, midC, smoothstep(0.0, 0.17, h));
  c = mix(c, vec3<f32>(0.085, 0.145, 0.24), smoothstep(0.10, 0.5, h));
  let mu = dot(d, normalize(u.u_lightDir.xyz));
  let s = max(mu, 0.0);
  c = c + u.uSunColor.xyz * vec3<f32>(1.0, 0.86, 0.68) * (pow(s, 8.0) * 0.14 + pow(s, 64.0) * 0.55 + pow(s, 600.0) * 2.2 + pow(s, 6000.0) * 14.0);

  // cloud deck (the original's PMREM captures the sky with uEnv = 1, uTime = 0)
  let cuv = d.xz / (h + 0.10) * vec2<f32>(0.62, 0.95);
  let q = cuv;
  let warp = skyFbm3(q * 0.45 + vec2<f32>(7.1));
  let qq = q + vec2<f32>((warp - 0.5) * 1.3);
  var dens = skyFbm5(qq);
  let ridg = 1.0 - abs(2.0 * skyFbm3(qq * 3.1 + vec2<f32>(5.0)) - 1.0);
  dens = dens * 0.86 + (ridg - 0.6) * 0.16 * smoothstep(0.03, 0.25, h);
  let big = skyN2(q * 0.19 + vec2<f32>(3.7));
  let body = dens * 0.74 + big * 0.36;
  var cov = smoothstep(0.31, 0.50, body);
  let edge = mix(0.030, 0.285, pow(ts, 1.7));
  let rag = (skyN2(q * 0.9 + vec2<f32>(11.0)) - 0.5) * 0.16 + (dens - 0.5) * 0.10;
  let deck = smoothstep(edge - 0.035, edge + 0.11, h + rag * (0.35 + ts));
  cov = cov * deck;
  let hole = smoothstep(0.972, 0.9985, mu + (dens - 0.5) * 0.012);
  cov = cov * (1.0 - 0.93 * hole);
  let scud = smoothstep(0.55, 0.85, skyFbm3(q * vec2<f32>(0.55, 1.9) + vec2<f32>(31.0))) * (1.0 - deck) * smoothstep(0.02, 0.10, h) * 0.55 * (1.0 - 0.8 * hole);
  let sd = normalize(u.u_lightDir.xz);
  let densS = skyFbm5(qq + sd * 0.22);
  let relief = clamp((dens - densS) * 4.5 + 0.5, 0.0, 1.0);
  let thick = smoothstep(0.40, 0.72, body);
  var cool = mix(vec3<f32>(0.155, 0.195, 0.255), vec3<f32>(0.030, 0.042, 0.064), thick);
  cool = cool * (0.55 + 0.9 * relief * relief);
  cool = cool + vec3<f32>(0.07, 0.10, 0.15) * pow(1.0 - thick, 3.0);
  let nearSun = pow(ts, 5.0) * exp(-max(h - edge, 0.0) * 4.5) * 0.9 + pow(s, 7.0) * 0.9;
  var warm = (u.uEnvHorizon.xyz * vec3<f32>(1.30, 0.66, 0.40)) * nearSun * (0.05 + 2.2 * relief * relief * relief) * 1.15;
  let rim = cov * (1.0 - cov) * 4.0;
  warm = warm + u.uSunColor.xyz * rim * pow(ts, 4.0) * (0.5 + 1.6 * pow(s, 6.0)) * (1.0 - 0.85 * hole);
  let cloudC0 = cool + warm;
  let cloudC = mix(cloudC0, hc * 0.55 + cloudC0 * 0.45, exp(-h * 11.0));
  c = mix(c, cloudC, cov * 0.985);
  let scudC = mix(vec3<f32>(0.10, 0.11, 0.14), u.uEnvHorizon.xyz * 1.5, pow(ts, 3.0)) + u.uSunColor.xyz * pow(s, 24.0) * 2.0;
  c = mix(c, scudC, scud);

  if (d.y < 0.0) {
    let t = clamp(-d.y * 5.0, 0.0, 1.0);
    let low = vec3<f32>(0.060, 0.064, 0.070) + u.uEnvHorizon.xyz * 0.55 * pow(ts, 6.0) * exp(d.y * 7.0);
    let hcSun = hc + u.uSunColor.xyz * pow(s, 48.0) * 1.5;
    c = mix(hcSun, low, smoothstep(0.0, 1.0, t));
  }
  return min(c, vec3<f32>(6.0));
}
fn skyRefl(d: vec3<f32>, rough: f32) -> vec3<f32> {
  let sharp = skySharp(d);
  let blur = mix(u.uEnvHorizon.xyz * 0.8, u.uEnvSky.xyz, clamp(max(d.y, 0.0) * 0.5 + 0.5, 0.0, 1.0));
  return mix(sharp, blur, clamp(rough * 1.4, 0.0, 1.0));
}

@fragment fn fragmentMain(in: SeaIn) -> @location(0) vec4<f32> {
  let sxz = in.vGWorld.xz;
  let sd = length(u.u_cameraPos.xyz - in.vGWorld);
  gSDist = sd;
  var slopeA = vec2<f32>(0.0);
  var slopeB = vec2<f32>(0.0);
${SEA_SLOPE_A_WGSL}
${SEA_SLOPE_B_WGSL}
  let nearB = 1.0 - smoothstep(25.0, 110.0, sd);
  let t1 = textureSample(uDetailN, sDetailN, sxz * 0.113 + u.uTime.x * vec2<f32>(-0.021, 0.009)).ba - vec2<f32>(0.5);
  let t2 = textureSample(uDetailN, sDetailN, sxz * 0.031 + u.uTime.x * vec2<f32>(-0.007, -0.004)).ba - vec2<f32>(0.5);
  let t3 = textureSample(uDetailN, sDetailN, sxz.yx * 0.39 + u.uTime.x * vec2<f32>(0.031, -0.027)).ba - vec2<f32>(0.5);
  gNxz = slopeA * in.vSAmp + slopeB * nearB + t1 * 0.2 + t2 * 0.24 + t3 * 0.1 * nearB;
  // foam / scum along the quay wall (x = 30) and around the moored hull x[33,49] z[-60,-9]
  let dq = sxz.x - 30.0;
  let hq = abs(sxz - vec2<f32>(41.0, -34.5)) - vec2<f32>(4.0, 21.5);
  let dh = length(max(hq, vec2<f32>(0.0))) + min(max(hq.x, hq.y), 0.0) - 4.0;
  let de = min(dq, dh);
  let fd = textureSample(uDetail, sDetail, sxz * 0.41 + u.uTime.x * vec2<f32>(-0.012, 0.007));
  let fn2 = textureSample(uDetail, sDetail, sxz * 0.093 + u.uTime.x * vec2<f32>(0.004, 0.003));
  let band = 1.0 - smoothstep(0.0, 0.2 + fn2.g * fn2.g * 2.2, de);
  let foam = clamp(band * smoothstep(0.5, 0.68, fd.a * 0.55 + fd.r * 0.25 + fn2.g * 0.3 + band * 0.2), 0.0, 1.0) * step(-0.3, de);
  let scum = (1.0 - smoothstep(0.0, 5.0, de)) * smoothstep(0.4, 0.7, fn2.g);
  var alb = vec3<f32>(0.0045, 0.013, 0.017);
  alb = mix(alb, vec3<f32>(0.03, 0.04, 0.034), scum * 0.6);
  alb = mix(alb, vec3<f32>(0.3, 0.32, 0.3), foam * 0.7);
  // wind structure: broad cat's-paw patches (ruffled, darker, duller) between calmer slicks, plus long swell shading
  let fn3 = textureSample(uDetail, sDetail, sxz * 0.0123 + u.uTime.x * vec2<f32>(0.0016, 0.0011));
  let gust = smoothstep(0.38, 0.62, fn2.g * 0.45 + fn3.g * 0.75 - 0.1);
  let swell = sin(dot(sxz, vec2<f32>(-0.118, 0.05)) - u.uTime.x * 0.55 + fn3.a * 5.0) * 0.5 + 0.5;
  gNxz = gNxz * mix(0.4, 1.35, gust) + vec2<f32>(-0.92, 0.39) * (swell - 0.5) * 0.07;
  gSpark = mix(0.55, 1.0, swell) * mix(1.0, 0.6, gust);
  alb = alb * mix(1.0, 0.6, gust);
  gRough = mix(mix(0.1, 0.32, smoothstep(12.0, 380.0, sd)) * mix(0.62, 1.5, gust), 0.65, max(foam, scum * 0.3));
  gNxz = gNxz * (1.0 - foam * 0.6);
  gOcc = mix(0.3, 1.0, smoothstep(0.0, 8.0, de)) * mix(0.8, 1.05, swell);

  let N = normalize(vec3<f32>(-gNxz.x, 1.0, -gNxz.y));
  let shadow = sceneShadowN(in.vGWorld, N, in.fragPos.xy);
  let V = normalize(u.u_cameraPos.xyz - in.vGWorld);
  let L = normalize(u.u_lightDir.xyz);
  let ndl = max(dot(N, L), 0.0);
  let ndv = max(dot(N, V), 1e-4);
  let H = normalize(L + V);
  let ndh = max(dot(N, H), 0.0);
  let F0 = vec3<f32>(0.04);
  let F = F0 + (vec3<f32>(1.0) - F0) * pow(1.0 - max(dot(H, V), 0.0), 5.0);
  let D = ggxD(ndh, gRough * gRough);
  let Vis = visGGX(ndl, ndv, gRough);
  let spec = D * Vis * F;
  let kD = vec3<f32>(1.0) - F;
  let directDiff = kD * alb / PI * u.uSunColor.xyz * u.uSunIntensity.x * ndl * shadow;
  var directSpec = spec * u.uSunColor.xyz * u.uSunIntensity.x * ndl * shadow;
  let sv = normalize(in.vGWorld - u.u_cameraPos.xyz);
  let az = max(dot(normalize(sv.xz + vec2<f32>(1e-5)), normalize(u.u_lightDir.xz)), 0.0);
  directSpec = min(directSpec, vec3<f32>(40.0)) * gSpark * mix(0.3, 1.0, az * az * az);

  let irr = mix(u.uEnvGround.xyz, u.uEnvSky.xyz, N.y * 0.5 + 0.5);
  let envDiffuse = alb * irr * u.uEnvIntensity.x * gOcc;
  let R = reflect(-V, N);
  let envSpecColor = skyRefl(R, gRough);
  let fres = pow(1.0 - ndv, 5.0);
  let envSpec = envSpecColor * (F0 + (max(vec3<f32>(1.0 - gRough), F0) - F0) * fres) * u.uEnvIntensity.x * mix(1.0, 0.35, gRough) * gOcc;

  var color = directDiff + directSpec + envDiffuse + envSpec;
  let sdir = normalize(in.vGWorld - u.u_cameraPos.xyz);
  let toSun = pow(max(dot(normalize(sdir.xz + vec2<f32>(1e-5)), normalize(u.u_lightDir.xz)), 0.0), 3.0);
  let hz = mix(u.uEnvGround.xyz * 0.85, u.uEnvHorizon.xyz * 0.8, toSun);
  color = mix(color, hz, smoothstep(220.0, 860.0, gSDist) * 0.8);
  if (u.uTonemap.x > 0.5) {
    color = aces(color * u.uExposure.x);
    color = pow(color, vec3<f32>(1.0 / 2.2));
  } else if (u.u_srgbOut.x > 0.5) {
    color = pow(max(color, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2));
  }
  return vec4<f32>(max(color, vec3<f32>(0.0)), 1.0);
}
`

const SEA_WGSL_BASE = `${sceneWgsl(SEA_WGSL_UNIFORMS)}${SEA_WGSL_SAMPLERS}${SEA_WGSL_IO}`

const SEA_WGSL_FRAGMENT_PRELUDE = `${SEA_WGSL_BASE}${sceneShadowPcssWgsl(SEA_SAMPLERS.length)}`

/** WGSL vertex shader for the sea (WebGPU twin of {@link SEA_VERTEX}). */
export const SEA_VERTEX_WGSL = `${SEA_WGSL_BASE}${SEA_WGSL_VERTEX_BODY}`

/** WGSL fragment shader for the sea (WebGPU twin of {@link SEA_FRAGMENT}). */
export const SEA_FRAGMENT_WGSL = `${SEA_WGSL_FRAGMENT_PRELUDE}${SEA_WGSL_FRAGMENT_BODY}`

/** Combined WGSL module for the sea material. */
export const SEA_WGSL = `${SEA_WGSL_FRAGMENT_PRELUDE}${SEA_WGSL_VERTEX_BODY}${SEA_WGSL_FRAGMENT_BODY}`

const RAIN_WGSL_UNIFORMS = wgsl`
  uTime: vec4<f32>,
  uRain: vec4<f32>,
  uPix: vec4<f32>,
  uVel: vec4<f32>,
  uBox: vec4<f32>,
  uSunDir: vec4<f32>,
  uSunCol: vec4<f32>,
  uAmb: vec4<f32>,
  uExposure: vec4<f32>,
  uTonemap: vec4<f32>,
`

const RAIN_WGSL_PRELUDE = wgsl`${sceneWgsl(RAIN_WGSL_UNIFORMS)}
struct RainIn {
  @builtin(position) fragPos: vec4<f32>,
  @location(0) vCol: vec3<f32>,
  @location(1) vA: f32,
  @location(2) vUv: vec2<f32>,
}
`

const RAIN_WGSL_VERTEX_BODY = wgsl`
fn slMod(x: vec3<f32>, y: vec3<f32>) -> vec3<f32> {
  return x - y * floor(x / y);
}
fn wPhase(c: f32) -> f32 {
  let g = 0.72;
  return (1.0 - g * g) / (12.566 * pow(1.0 + g * g - 2.0 * g * c, 1.5));
}

@vertex fn vertexMain(
  @location(0) a_position: vec3<f32>,
  @location(1) a_color: vec4<f32>,
) -> RainIn {
  var out: RainIn;
  out.vUv = a_position.xy;
  let sp = 0.82 + 0.36 * a_color.w;
  let vel = u.uVel.xyz * sp;
  var p = a_color.xyz * u.uBox.xyz + vel * u.uTime.x;
  p = slMod(p - u.u_cameraPos.xyz + 0.5 * u.uBox.xyz, u.uBox.xyz) - 0.5 * u.uBox.xyz + u.u_cameraPos.xyz;
  let len = 0.03 * length(vel);
  var kill = 0.0;
  if (fract(a_color.w * 7.13 + a_color.x) > u.uRain.x) { kill = 1.0; }
  if (p.y < select(0.0, -1.6, p.x > 30.0)) { kill = 1.0; }
  let dir = normalize(vel);
  let toP = p - u.u_cameraPos.xyz;
  let dist = length(toP);
  let side = normalize(cross(dir, toP));
  let w0 = 0.005 + 0.004 * fract(a_color.w * 3.7);
  let w = max(w0, dist * u.uPix.x * 0.75);
  let wp = p + dir * (len * (a_position.y - 0.5)) + side * (w * a_position.x);
  let a = (w0 / w) * smoothstep(0.7, 2.6, dist) * (1.0 - smoothstep(0.38, 0.5, dist / u.uBox.x));
  let c = dot(toP / max(dist, 1e-3), u.uSunDir.xyz);
  out.vCol = u.uAmb.xyz + u.uSunCol.xyz * wPhase(c);
  out.vA = a * (0.55 + 0.45 * fract(a_color.w * 13.3));
  out.fragPos = select(u.u_viewProj * u.u_model * vec4<f32>(wp, 1.0), vec4<f32>(2.0, 2.0, 2.0, 1.0), kill > 0.5);
  return out;
}
`

const RAIN_WGSL_FRAGMENT_BODY = wgsl`
fn aces(x: vec3<f32>) -> vec3<f32> {
  const a = vec3<f32>(2.51);
  const b = vec3<f32>(0.03);
  const c = vec3<f32>(2.43);
  const d = vec3<f32>(0.59);
  const e = vec3<f32>(0.14);
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment fn fragmentMain(in: RainIn) -> @location(0) vec4<f32> {
  let x = 1.0 - abs(in.vUv.x) * 2.0;
  let e = smoothstep(0.0, 0.12, in.vUv.y) * smoothstep(1.0, 0.55, in.vUv.y);
  var col = in.vCol;
  if (u.uTonemap.x > 0.5) {
    col = aces(col * u.uExposure.x);
    col = pow(col, vec3<f32>(1.0 / 2.2));
  } else if (u.u_srgbOut.x > 0.5) {
    col = pow(max(col, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2));
  }
  return vec4<f32>(col, in.vA * x * e);
}
`

/** WGSL vertex shader for rain (WebGPU twin of {@link RAIN_VERTEX}). */
export const RAIN_VERTEX_WGSL = `${RAIN_WGSL_PRELUDE}${RAIN_WGSL_VERTEX_BODY}`

/** WGSL fragment shader for rain (WebGPU twin of {@link RAIN_FRAGMENT}). */
export const RAIN_FRAGMENT_WGSL = `${RAIN_WGSL_PRELUDE}${RAIN_WGSL_FRAGMENT_BODY}`

/** Combined WGSL module for the rain material. */
export const RAIN_WGSL = `${RAIN_WGSL_PRELUDE}${RAIN_WGSL_VERTEX_BODY}${RAIN_WGSL_FRAGMENT_BODY}`

const SPLASH_WGSL_UNIFORMS = wgsl`
  uTime: vec4<f32>,
  uRain: vec4<f32>,
  uSunDir: vec4<f32>,
  uSunCol: vec4<f32>,
  uAmb: vec4<f32>,
  uMaskRect: vec4<f32>,
  uExposure: vec4<f32>,
  uTonemap: vec4<f32>,
`

const SPLASH_WGSL_SAMPLERS = wgsl`
@group(0) @binding(1) var uMask: texture_2d<f32>;
@group(0) @binding(2) var sMask: sampler;
`

const SPLASH_WGSL_IO = wgsl`
struct SplashIn {
  @builtin(position) fragPos: vec4<f32>,
  @location(0) vCol: vec3<f32>,
  @location(1) vA: f32,
  @location(2) vUv: vec2<f32>,
  @location(3) vLife: f32,
}
`

const SPLASH_WGSL_VERTEX_BODY = wgsl`
fn wPhase(c: f32) -> f32 {
  let g = 0.72;
  return (1.0 - g * g) / (12.566 * pow(1.0 + g * g - 2.0 * g * c, 1.5));
}
fn sHash(p: vec2<f32>) -> vec2<f32> {
  var q = fract(vec3<f32>(p.x, p.y, p.x) * vec3<f32>(0.1031, 0.1030, 0.0973));
  q = q + vec3<f32>(dot(q, q.yzx + vec3<f32>(33.33)));
  return fract((vec2<f32>(q.x, q.x) + vec2<f32>(q.y, q.z)) * vec2<f32>(q.z, q.y));
}

@vertex fn vertexMain(
  @location(0) a_position: vec3<f32>,
  @location(1) a_color: vec4<f32>,
) -> SplashIn {
  var out: SplashIn;
  out.vUv = a_position.xy;
  let period = 0.26 + 0.14 * a_color.z;
  let tt = u.uTime.x / period + a_color.w * 10.0;
  let cyc = floor(tt);
  let life = fract(tt);
  let r = sHash(a_color.xy * 91.7 + vec2<f32>(cyc * 0.371));
  var rr = r - vec2<f32>(0.5);
  rr = rr * (0.35 + 1.3 * abs(rr));
  let snap = floor(u.u_cameraPos.xz / 4.0) * 4.0;
  let p = vec3<f32>(snap.x + rr.x * 30.0, 0.0, snap.y + rr.y * 30.0);
  var kill = 0.0;
  let muv = (p.xz - u.uMaskRect.xy) * u.uMaskRect.z;
  let inM = step(0.0, muv.x) * step(muv.x, 1.0) * step(0.0, muv.y) * step(muv.y, 1.0);
  let pud = step(textureSampleLevel(uMask, sMask, muv, 0.0).r, 0.49) * inM;
  let k = fract(a_color.w * 5.3 + cyc * 0.17);
  if (pud < 0.5 && k > 0.3) { kill = 1.0; }
  if (k > 0.2 + 0.8 * u.uRain.x) { kill = 1.0; }
  if (p.x > 29.7) { kill = 1.0; }
  let sz = mix(0.04, 0.08, a_color.z) * mix(0.65, 1.0, pud);
  let wd = sz * (0.7 + 1.5 * life);
  let ht = sz * (0.4 + 1.3 * sin(life * 3.14159));
  let toP = p - u.u_cameraPos.xyz;
  let dist = length(toP);
  let side = normalize(vec3<f32>(toP.z, 0.0, -toP.x));
  let wp = p + side * (wd * a_position.x * 2.0) + vec3<f32>(0.0, ht * a_position.y + 0.004, 0.0);
  let c = dot(toP / max(dist, 1e-3), u.uSunDir.xyz);
  out.vCol = u.uAmb.xyz * 1.4 + u.uSunCol.xyz * wPhase(c) * 0.8;
  out.vA = (1.0 - life) * (1.0 - smoothstep(11.0, 15.0, dist)) * mix(0.5, 1.0, pud);
  out.vLife = life;
  out.fragPos = select(u.u_viewProj * u.u_model * vec4<f32>(wp, 1.0), vec4<f32>(2.0, 2.0, 2.0, 1.0), kill > 0.5);
  return out;
}
`

const SPLASH_WGSL_FRAGMENT_BODY = wgsl`
fn aces(x: vec3<f32>) -> vec3<f32> {
  const a = vec3<f32>(2.51);
  const b = vec3<f32>(0.03);
  const c = vec3<f32>(2.43);
  const d = vec3<f32>(0.59);
  const e = vec3<f32>(0.14);
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment fn fragmentMain(in: SplashIn) -> @location(0) vec4<f32> {
  let x = in.vUv.x * 2.0;
  let y = in.vUv.y;
  // little crown: a rim arc that opens outward, plus a few thrown droplets
  let dome = smoothstep(1.0, 0.25, length(vec2<f32>(x * 1.15, y * 1.5)));
  let crown = dome * (0.35 + 0.65 * smoothstep(0.25, 0.75, length(vec2<f32>(x, y * 1.4))));
  let core = smoothstep(0.5, 0.0, length(vec2<f32>(x * 1.6, (y - 0.25) * 1.6))) * (1.0 - in.vLife);
  let dots = smoothstep(0.16, 0.05, length(vec2<f32>(abs(x) - 0.75, y - 0.82))) + smoothstep(0.14, 0.04, length(vec2<f32>(x - 0.2, y - 0.93)));
  let a = clamp(crown * 0.5 + core * 0.8 + dots * 0.0, 0.0, 1.0) * in.vA * 0.6;
  if (a < 0.003) { discard; }
  var col = in.vCol;
  if (u.uTonemap.x > 0.5) {
    col = aces(col * u.uExposure.x);
    col = pow(col, vec3<f32>(1.0 / 2.2));
  } else if (u.u_srgbOut.x > 0.5) {
    col = pow(max(col, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2));
  }
  return vec4<f32>(col, a);
}
`

const SPLASH_WGSL_PRELUDE = `${sceneWgsl(SPLASH_WGSL_UNIFORMS)}${SPLASH_WGSL_SAMPLERS}${SPLASH_WGSL_IO}`

/** WGSL vertex shader for splashes (WebGPU twin of {@link SPLASH_VERTEX}). */
export const SPLASH_VERTEX_WGSL = `${SPLASH_WGSL_PRELUDE}${SPLASH_WGSL_VERTEX_BODY}`

/** WGSL fragment shader for splashes (WebGPU twin of {@link SPLASH_FRAGMENT}). */
export const SPLASH_FRAGMENT_WGSL = `${SPLASH_WGSL_PRELUDE}${SPLASH_WGSL_FRAGMENT_BODY}`

/** Combined WGSL module for the splash material. */
export const SPLASH_WGSL = `${SPLASH_WGSL_PRELUDE}${SPLASH_WGSL_VERTEX_BODY}${SPLASH_WGSL_FRAGMENT_BODY}`
