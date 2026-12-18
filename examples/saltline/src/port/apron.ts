/**
 * Wet asphalt apron — the original's `src/world/ground/asphalt.js`.
 *
 * The original patches three's `MeshStandardMaterial` with a procedural
 * surface (slabs, tar joints, cracks, painted markings, puddles, damp bands,
 * rain ripples) and a planar reflection pass. This port keeps the procedural
 * surface verbatim in a self-contained GLSL ES 3.00 shader and replaces the
 * render-target reflection with an analytic sky reflection (the Rasen GL
 * backend has no render-to-texture).
 */

import { sceneWgsl, type MaterialAttribute, type MaterialUniformDeclaration, type TextureOptions } from '@rasenjs/gfx'
import type { Mat4x4f } from '@rasenjs/math'
import { SCENE_SHADOW_PCSS_GLSL, sceneShadowPcssWgsl } from '../post/shadows.ts'
import { planeGeometry, triangulate, type MeshGeometry } from '../tools/geometry.ts'
import { surfaceEnv } from '../materials/index.ts'
import { MARK_RECT, MASK_RECT, CLAMP_TEXTURE_OPTIONS, REPEAT_TEXTURE_OPTIONS } from './ground-geometry.ts'
import { groundReflection } from './reflection.ts'
import type { GroundAssets, GroundState } from './ground-types.ts'
import { glsl, wgsl } from '../tools/shader-tags.ts'

/** GLSL vertex shader for the wet asphalt apron (world position passthrough). */
export const APRON_VERTEX = glsl`#version 300 es
precision highp float;
in vec3 a_position;
uniform mat4 u_viewProj;
uniform mat4 u_model;
out vec3 vGWorld;
void main() {
  vec4 world = u_model * vec4(a_position, 1.0);
  vGWorld = world.xyz;
  gl_Position = u_viewProj * world;
}
`

/** GLSL fragment shader for the wet asphalt apron (slabs, puddles, markings, reflections). */
export const APRON_FRAGMENT = glsl`#version 300 es
precision highp float;
precision highp int;

in vec3 vGWorld;
out vec4 fragColor;

uniform sampler2D uMask;
uniform sampler2D uMarks;
uniform sampler2D uDetail;
uniform sampler2D uDetailN;
uniform sampler2D uNoise;
uniform sampler2D uRefl;

uniform float uTime, uRain, uWetG, uReflOn, uMarkRes, uMaskRes, uReflLod;
uniform vec3 uMaskRect;
uniform vec4 uMarkRect;
uniform mat4 uReflMatrix;
uniform vec2 uReflScale;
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
float gPuddle;
float gWet;
float gFilm;
float gSoak;

vec3 gHash3(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.xxy + q.yzz) * q.zyx); }
float gH1(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float gVN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(gH1(i), gH1(i + vec2(1.0, 0.0)), f.x), mix(gH1(i + vec2(0.0, 1.0)), gH1(i + vec2(1.0, 1.0)), f.x), f.y); }

// 4-tap B-spline bicubic of the base level: no texel edge of a data map can ever show, however close the camera is
vec4 gBicubic(sampler2D t, vec2 uv, float res){
  vec2 p = uv * res - 0.5; vec2 i = floor(p); vec2 f = p - i; vec2 f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0, w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w2 = (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0, w3 = f3 / 6.0;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 h0 = (i + w1 / g0 - 0.5) / res, h1 = (i + w3 / g1 + 1.5) / res;
  return (textureLod(t, vec2(h0.x, h0.y), 0.0) * g0.x + textureLod(t, vec2(h1.x, h0.y), 0.0) * g1.x) * g0.y
       + (textureLod(t, vec2(h0.x, h1.y), 0.0) * g0.x + textureLod(t, vec2(h1.x, h1.y), 0.0) * g1.x) * g1.y;
}

// one sparse layer of rain rings: every cell gets a new drop (position, size, strength) each cycle, thin soft crest
// that fades as it expands. Returns a slope (xz) contribution.
vec2 gRipple(vec2 p, float t, float cell, float seed){
  vec2 q = p / cell + seed * 17.3; vec2 id = floor(q); vec2 f = fract(q);
  vec3 h0 = gHash3(id + seed);
  float tt = t * (0.5 + 0.55 * h0.x) + h0.y * 9.0;
  float cyc = floor(tt), life = fract(tt);
  vec3 h = gHash3(id + seed + cyc * 7.31);
  vec3 hc = gHash3(id.yx + cyc * 3.71 + seed * 5.0);
  float on = step(h.z, 0.16 + 0.5 * uRain);
  float rmax = mix(0.1, 0.36, h.x * h.x);
  vec2 c = mix(vec2(rmax + 0.05), vec2(0.95 - rmax), hc.xy);
  vec2 dv = (f - c) * cell; float d = length(dv);
  float r = life * rmax * cell;
  float w = 0.005 + 0.02 * life;
  float x = (d - r) / w;
  float ring = x * exp(-x * x) * 2.3;
  float amp = 1.0 - life; amp = amp * amp * on * mix(0.3, 1.0, h.y) * smoothstep(0.0, 0.06, life);
  return (dv / max(d, 1e-4)) * ring * amp;
}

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
// three's DFGApprox: the split-sum environment BRDF used by MeshStandardMaterial.
vec2 DFGApprox(vec3 N, vec3 V, float roughness) {
  float dotNV = clamp(dot(N, V), 0.0, 1.0);
  const vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022);
  const vec4 c1 = vec4(1.0, 0.0425, 1.04, -0.04);
  vec4 r = roughness * c0 + c1;
  float a004 = min(r.x * r.x, exp2(-9.28 * dotNV)) * r.x + r.y;
  return vec2(-1.04, 1.04) * a004 + r.zw;
}
vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

// Analytic sky reflection standing in for the original's planar reflection
// target: the same clear sky + cloud deck as the sky shader, evaluated in the
// reflected direction. The sun disk and aureole are occluded by the shadow map
// (for a flat mirror the reflected ray toward the sun is the direct sun ray).
float skyN2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return texture(uNoise, (i + f + 0.5) / 256.0).r; }
float skyFbm5(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++){ s += a * skyN2(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.3; a *= 0.5; } return s / 0.96875; }
float skyFbm3(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 3; i++){ s += a * skyN2(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.3; a *= 0.5; } return s / 0.875; }
vec3 skyRefl(vec3 d, float rough, float shadow) {
  float h = max(d.y, 0.0);
  float mu = dot(d, normalize(u_lightDir));
  float s = max(mu, 0.0);
  float ts = clamp(dot(normalize(d.xz + vec2(1e-5)), normalize(u_lightDir.xz)) * 0.5 + 0.5, 0.0, 1.0);
  vec3 hc = mix(uEnvGround, uEnvGround * 1.25 + vec3(0.05, 0.03, 0.02), smoothstep(0.2, 0.75, ts));
  hc = mix(hc, uEnvHorizon * vec3(1.9, 1.55, 1.2), pow(ts, 6.0));
  hc = mix(hc, vec3(1.0, 0.60, 0.24) * 3.4, pow(ts, 34.0));
  vec3 midC = mix(vec3(0.15, 0.24, 0.36), vec3(0.72, 0.50, 0.34), pow(ts, 3.0));
  vec3 clearC = mix(hc, midC, smoothstep(0.0, 0.17, h));
  clearC = mix(clearC, vec3(0.085, 0.145, 0.24), smoothstep(0.10, 0.5, h));
  clearC += uSunColor * vec3(1.0, 0.86, 0.68) * (pow(s, 8.0) * 0.14 + pow(s, 64.0) * 0.55 + pow(s, 600.0) * 2.2 + pow(s, 6000.0) * 14.0) * shadow;

  // cloud deck (same as the sky shader)
  vec2 cuv = d.xz / (h + 0.10) * vec2(0.62, 0.95);
  vec2 wind = vec2(-0.012, 0.004) * uTime;
  vec2 q = cuv + wind;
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

  vec3 col = mix(clearC, cloudC, cov * 0.985);
  vec3 scudC = mix(vec3(0.10, 0.11, 0.14), uEnvHorizon * 1.5, pow(ts, 3.0)) + uSunColor * pow(s, 24.0) * 2.0;
  col = mix(col, scudC, scud);

  float veil = (1.0 - cov * 0.92) * (1.0 - scud * 0.7);
  float disk = smoothstep(0.999905, 0.999955, mu);
  col += vec3(1.0, 0.80, 0.52) * disk * 110.0 * veil * shadow;

  if (d.y < 0.0) {
    float t = clamp(-d.y * 5.0, 0.0, 1.0);
    vec3 low = mix(uEnvGround * 0.42, vec3(0.060, 0.064, 0.070), 0.0);
    low += uEnvHorizon * 0.55 * pow(ts, 6.0) * exp(d.y * 7.0);
    col = mix(hc + uSunColor * pow(s, 48.0) * 1.5, low, smoothstep(0.0, 1.0, t));
  }
  // rough surfaces see a wider cone of sky: blend toward the smooth average
  vec3 blur = mix(uEnvHorizon * 0.8, uEnvSky, clamp(h * 0.5 + 0.5, 0.0, 1.0));
  return mix(col, blur, clamp((rough - 0.35) * 1.2, 0.0, 0.6));
}
void main() {
  vec2 gxz = vGWorld.xz;
  float gDist = length(u_cameraPos - vGWorld);
  // ---- unique large-scale masks (puddle height, dampness, oil, wear) ----
  vec2 muv = (gxz - uMaskRect.xy) * uMaskRect.z;
  float mIn = smoothstep(0.0, 0.05, min(min(muv.x, 1.0 - muv.x), min(muv.y, 1.0 - muv.y)));
  vec4 mk = mix(vec4(0.66, 0.5, 0.0, 0.5), gBicubic(uMask, muv, uMaskRes), mIn);
  // ---- tiling detail ----
  vec4 d1 = texture(uDetail, gxz * 0.21);
  vec4 d2 = texture(uDetail, gxz * 1.37 + 0.37);
  vec4 n1 = texture(uDetailN, gxz * 1.37 + 0.37);
  vec4 n0 = texture(uDetailN, gxz * 0.21);
  float grain = d2.r;
  // ---- slabs: 6 m expansion joints with tar sealing ----
  vec2 sj = gxz / 6.0;
  vec2 sf = (0.5 - abs(fract(sj) - 0.5)) * 6.0;
  float jd = min(sf.x, sf.y) + (d1.a - 0.5) * 0.035;
  float jaa = fwidth(jd) + 1e-5;
  float tarW = 0.022 + 0.03 * d1.g;
  float tar = (1.0 - smoothstep(tarW - jaa, tarW + jaa, jd)) * clamp(tarW / jaa, 0.0, 1.0);
  float groove = (1.0 - smoothstep(0.004, 0.012 + jaa, jd)) * clamp(0.02 / jaa, 0.0, 1.0);
  vec2 sid = floor(sj);
  float sh = fract(sin(dot(sid, vec2(127.1, 311.7))) * 43758.5453);
  float sh2 = fract(sh * 7.31 + 0.13);
  // ---- cracks, some sealed with tar ----
  float crArea = smoothstep(0.6, 0.76, mk.a * 0.7 + sh * 0.45);
  float cfw = fwidth(d1.b) * 1.5 + 0.004;
  float crack = smoothstep(0.955 - cfw, 0.975, d1.b) * crArea;
  float seal = smoothstep(0.915 - cfw, 0.94, d1.b) * crArea * step(0.72, sh2);
  // ---- base albedo: worn asphalt in the yard, concrete slabs on the quay ----
  float conc = smoothstep(15.6, 16.6, gxz.x + (d1.g - 0.5) * 0.6);
  vec3 alb = mix(vec3(0.125, 0.125, 0.13), vec3(0.22, 0.215, 0.2), conc);
  alb *= (0.8 + 0.4 * sh2) * (0.8 + 0.4 * d1.g) * (0.62 + 0.76 * grain);
  alb += vec3(0.11, 0.105, 0.095) * smoothstep(0.58, 0.78, d2.a) * (1.0 - conc * 0.6);    // pale aggregate
  float polish = smoothstep(0.38, 0.72, mk.a);                                            // traffic-polished lanes
  alb *= mix(1.0, 0.78, polish);
  alb = mix(alb, vec3(0.018, 0.018, 0.02), max(max(tar, seal * 0.4) * 0.94, crack * 0.9));
  alb *= 1.0 - 0.62 * mk.b;                                                               // oil
  // ---- painted markings (worn, chipped) + tyre rubber ----
  vec2 kuv = (gxz - uMarkRect.xy) * uMarkRect.zw;
  float kIn = step(0.0, kuv.x) * step(kuv.x, 1.0) * step(0.0, kuv.y) * step(kuv.y, 1.0);
  vec3 mp = texture(uMarks, kuv).rgb;
  float kpx = max(fwidth(kuv.x), fwidth(kuv.y)) * uMarkRes;
  if (kpx < 1.0) mp = mix(gBicubic(uMarks, kuv, uMarkRes).rgb, mp, smoothstep(0.5, 1.0, kpx));   // magnified: no texel blocks
  mp *= kIn;
  float kw = clamp(kpx * 0.5, 0.16, 0.5);
  // chips: world-space procedural noise down to sub-centimetre (never the texels of a map)
  float chipN = 0.5;
  if (max(mp.r, mp.g) > 0.02) {
    float cf2 = 1.0 - smoothstep(6.0, 18.0, gDist), cf3 = 1.0 - smoothstep(2.5, 7.0, gDist);
    chipN = gVN(gxz * 17.0) * 0.45 + mix(0.5, gVN(gxz * 57.0 + 11.0), cf2) * 0.33 + mix(0.5, gVN(gxz * 181.0 + 5.0), cf3) * 0.22;
  }
  float chip = chipN * 0.62 + d1.a * 0.38;
  float wear = clamp(mk.a * 1.25 - 0.22 + mp.b * 0.6, 0.0, 1.0);
  float wt = mix(0.24, 0.55, wear);
  float keep = smoothstep(wt - 0.045, wt + 0.045, chip) * (1.0 - max(tar, crack));
  float eN = (chipN - 0.5) * 0.55 * (1.0 - kw * 2.0);
  float pY = smoothstep(0.5 - kw, 0.5 + kw, mp.r + eN) * keep;
  float pW = smoothstep(0.5 - kw, 0.5 + kw, mp.g + eN) * keep;
  alb *= 1.0 - 0.6 * mp.b * (1.0 - 0.5 * conc);
  float fade = 0.72 + 0.28 * d1.g;
  alb = mix(alb, vec3(0.52, 0.34, 0.035) * fade, pY * 0.94);
  alb = mix(alb, vec3(0.47, 0.47, 0.44) * fade, pW * 0.94);
  float paint = max(pY, pW);
  // ---- water: one continuous gradient  standing water -> soaked band -> damp -> drier patches ----
  // organic shoreline: world-space noise (40 / 15 / 5 cm) on the water-level comparison, independent of the mask res
  float sf2 = 1.0 - smoothstep(25.0, 60.0, gDist), sf3 = 1.0 - smoothstep(8.0, 22.0, gDist);
  float sn1 = gVN(gxz * 2.5 + 3.0), sn2 = mix(0.5, gVN(gxz * 6.7 + 17.0), sf2), sn3 = mix(0.5, gVN(gxz * 20.0 + 9.0), sf3);
  float sn = sn1 * 0.5 + sn2 * 0.3 + sn3 * 0.2;
  float depth = 0.5 - mk.r + (sn - 0.5) * 0.11 + (d1.g - 0.5) * 0.03 + (grain - 0.5) * 0.012 + groove * 0.04 + crack * 0.02 - paint * 0.01;
  float puddle = smoothstep(0.0, 0.035, depth) * uWetG;                 // mirror weight (~5 cm ramp)
  float deep = smoothstep(0.0, 0.22, depth);                           // 0 at the rim (bed shows) .. 1 a hand deep
  float bandW = 0.05 + 0.15 * sn1 * sn1 + 0.05 * d1.g;                  // soaked band, roughly 10-30 cm, varies along the shore
  float soak = smoothstep(-bandW, 0.0, depth) * uWetG;
  float fringe = smoothstep(-0.65, -0.02, depth);                      // damp halo, about a metre
  float dryP = 1.0 - smoothstep(0.2, 0.42, mk.g + fringe * 0.55 + (d1.g - 0.5) * 0.25 + (sn - 0.5) * 0.12);
  float damp = (1.0 - dryP) * uWetG;
  float wet = clamp(damp * 0.7 + soak * 0.3, 0.0, 1.0);
  float film = clamp(soak * (1.0 - smoothstep(0.35, 0.95, grain + (1.0 - soak) * 0.6)) + groove * 0.5, 0.0, 1.0) * (1.0 - paint * 0.4);
  alb *= mix(0.95, mix(0.7, 0.54, 1.0 - paint), damp);
  alb *= mix(1.0, 0.5, soak);
  // standing water: shallow rim shows the wet bed, deeper water goes murky and dark (never a black cut-out)
  alb = mix(alb, alb * mix(0.85, 0.4, deep) + vec3(0.004, 0.006, 0.0065) * deep, puddle);
  // ---- roughness: dry ~0.72 -> damp 0.36..0.56 -> soaked 0.1..0.2 -> water 0.055, all smooth ramps ----
  float rough = mix(0.74, 0.42, damp) + (grain - 0.5) * 0.24 + (d1.g - 0.5) * 0.16 + conc * 0.03 - paint * 0.05;
  rough -= polish * 0.07 + mk.b * 0.16 + max(tar, seal) * 0.1;
  rough = mix(rough, 0.2 + (grain - 0.5) * 0.14, soak * 0.9);
  rough = mix(rough, 0.13, film * 0.8);
  rough += smoothstep(10.0, 80.0, gDist) * 0.04;
  rough = mix(clamp(rough, 0.1, 1.0), 0.055, puddle);
  // ---- normal (world xz slope): aggregate grain + lumps break up the mirror outside puddles ----
  vec2 nxz = (n1.rg - 0.5) * mix(2.1, 0.7, max(film, soak * 0.6)) + (n0.ba - 0.5) * 0.3;
  nxz *= 1.0 - puddle;
  float wsum = puddle + film * 0.2;
  vec2 wv = texture(uDetailN, gxz * 0.13 + uTime * vec2(0.031, 0.017)).ba - 0.5;
  vec2 wv2 = texture(uDetailN, gxz.yx * 0.31 - uTime * vec2(0.043, 0.027)).ba - 0.5;
  if (wsum > 0.004) {
    float rf = 1.0 - smoothstep(10.0, 34.0, gDist);
    vec2 rip = vec2(0.0);
    if (rf > 0.0) {
      vec2 gp2 = vec2(0.8 * gxz.x - 0.6 * gxz.y, 0.6 * gxz.x + 0.8 * gxz.y);
      vec2 r2 = gRipple(gp2, uTime * 0.87, 1.31, 2.0);
      rip = gRipple(gxz, uTime, 0.83, 1.0) + vec2(0.8 * r2.x + 0.6 * r2.y, -0.6 * r2.x + 0.8 * r2.y) * 0.9 + gRipple(gxz.yx, uTime * 1.13, 0.57, 3.0).yx * 0.6;
      rip *= rf * (0.3 + 0.7 * uRain) * 0.3 * smoothstep(0.0, 0.08, depth);
    }
    nxz += (rip + (wv * 0.03 + wv2 * 0.018) * (0.4 + 0.6 * deep)) * wsum;
    rough += (1.0 - rf) * 0.03 * puddle * uRain;
  }
  gSoak = soak;
  gRough = rough; gNxz = nxz; gPuddle = puddle; gWet = wet; gFilm = film;

  // ---- PBR lighting (matches the surface shader's sun + analytic sky) ----
  vec3 N = normalize(vec3(-gNxz.x, 1.0, -gNxz.y));
  float shadow = sceneShadowN(vGWorld, N);
  vec3 V = normalize(u_cameraPos - vGWorld);
  vec3 L = normalize(u_lightDir);
  float ndl = max(dot(N, L), 0.0);
  float ndv = max(dot(N, V), 1e-4);
  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);

  vec3 F0 = mix(vec3(0.04), vec3(0.075), max(gPuddle, gSoak * 0.5));
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - max(dot(H, V), 0.0), 5.0);
  float D = ggxD(ndh, gRough * gRough);
  float Vis = visGGX(ndl, ndv, gRough);
  vec3 spec = D * Vis * F;
  vec3 kD = (1.0 - F);
  vec3 directDiff = kD * alb / PI * uSunColor * uSunIntensity * ndl * shadow;
  vec3 directSpec = min(spec * uSunColor * uSunIntensity * ndl, vec3(40.0)) * shadow;

  vec3 irr = mix(uEnvGround, uEnvSky, N.y * 0.5 + 0.5);
  vec3 envDiffuse = alb * irr * uEnvIntensity;

  // The original perturbs the planar reflection UV by a small clamped tilt
  // (dk scales the surface slope down with distance), not by the full normal.
  vec3 gV = normalize(u_cameraPos - vGWorld);
  vec4 rc = uReflMatrix * vec4(vGWorld.x, 0.0, vGWorld.z, 1.0);
  vec2 ruv = rc.xy / max(rc.w, 1e-4);
  vec2 gf = normalize(-gV.xz + vec2(1e-5));
  vec2 gs = vec2(-gf.y, gf.x);
  float sinE = clamp(gV.y, 0.03, 1.0);
  float dk = (gPuddle + gFilm * 0.15 + 0.03) / (1.0 + length(u_cameraPos - vGWorld) * 0.07);
  vec2 tilt = vec2(dot(gNxz, gs) * sinE, dot(gNxz, gf)) * dk;
  tilt = clamp(tilt, vec2(-0.12), vec2(0.12));
  ruv += tilt * uReflScale;
  float r = gRough;
  // puddles: sharp mirror. Damp asphalt: only a heavily blurred, vertically
  // stretched reflection that tightens a little at grazing angles.
  float graz = pow(1.0 - clamp(gV.y, 0.0, 1.0), 5.0);
  float lodP = clamp(r * 9.5 - 0.45, 0.0, 6.5) + 0.9;
  float lodD = clamp(3.0 + r * 6.5 - 3.4 * graz, 2.0, 7.5);
  float lod = mix(mix(lodD, min(lodD, 2.6 + r * 5.0), gSoak), lodP, gPuddle) + uReflLod;
  vec2 st = vec2(0.0, r * 0.11 + (1.0 - gPuddle) * 0.05);
  vec2 lo = vec2(0.002), hi = vec2(0.998);
  vec3 pr = textureLod(uRefl, clamp(ruv, lo, hi), lod).rgb * 0.5
          + textureLod(uRefl, clamp(ruv + st, lo, hi), lod + 0.6).rgb * 0.25
          + textureLod(uRefl, clamp(ruv - st * 0.6, lo, hi), lod + 0.6).rgb * 0.25;
  pr = min(pr, vec3(48.0));
  float pw = mix(1.0 - smoothstep(0.55, 0.9, r), 1.0, max(gPuddle, gSoak)) * uReflOn;

  vec2 fab = DFGApprox(N, V, gRough);
  vec3 FssEss = F0 * fab.x + fab.y;
  // The original mixes the PMREM environment (scaled by envMapIntensity) with
  // the planar reflection (unscaled) by pw, then multiplies by the split-sum
  // BRDF. The analytic sky stands in for the PMREM radiance.
  vec3 envRad = skyRefl(reflect(-V, N), gRough, shadow) * uEnvIntensity;
  vec3 radiance = mix(envRad, pr, pw);
  vec3 envSpec = radiance * FssEss;

  vec3 color = directDiff + directSpec + envDiffuse + envSpec;
  if (uTonemap > 0.5) {
    color = aces(color * uExposure);
    color = pow(color, vec3(1.0 / 2.2));
  } else if (u_srgbOut > 0.5) {
    color = pow(max(color, vec3(0.0)), vec3(1.0 / 2.2));
  }
  fragColor = vec4(max(color, vec3(0.0)), 1.0);
}
`

/** Vertex attribute layout of the apron material. */
export const APRON_ATTRIBUTES: readonly MaterialAttribute[] = [
  { name: 'a_position', components: 3 },
]

/** Uniform declarations for the apron material. */
export const APRON_UNIFORMS: readonly MaterialUniformDeclaration[] = [
  { name: 'uTime', type: 'float' },
  { name: 'uRain', type: 'float' },
  { name: 'uWetG', type: 'float' },
  { name: 'uReflOn', type: 'float' },
  { name: 'uReflLod', type: 'float' },
  { name: 'uReflMatrix', type: 'mat4' },
  { name: 'uReflScale', type: 'vec2' },
  { name: 'uMarkRes', type: 'float' },
  { name: 'uMaskRes', type: 'float' },
  { name: 'uMaskRect', type: 'vec3' },
  { name: 'uMarkRect', type: 'vec4' },
  { name: 'uSunColor', type: 'vec3' },
  { name: 'uSunIntensity', type: 'float' },
  { name: 'uEnvSky', type: 'vec3' },
  { name: 'uEnvHorizon', type: 'vec3' },
  { name: 'uEnvGround', type: 'vec3' },
  { name: 'uEnvIntensity', type: 'float' },
  { name: 'uExposure', type: 'float' },
  { name: 'uTonemap', type: 'float' },
]

/** Sampler names for the apron material, in binding order. */
export const APRON_SAMPLERS = ['uMask', 'uMarks', 'uDetail', 'uDetailN', 'uNoise', 'uRefl'] as const

/** Texture sampling options matching {@link APRON_SAMPLERS}. */
export const APRON_TEXTURE_OPTIONS: readonly TextureOptions[] = [
  CLAMP_TEXTURE_OPTIONS,
  CLAMP_TEXTURE_OPTIONS,
  REPEAT_TEXTURE_OPTIONS,
  REPEAT_TEXTURE_OPTIONS,
  { wrapS: 0x2901, wrapT: 0x2901, minFilter: 0x2601, magFilter: 0x2601 },
  { wrapS: 0x812f, wrapT: 0x812f, minFilter: 0x2703, magFilter: 0x2601 },
]

/** Build the triangulated plane used for the apron (190 x 320 m). */
export function createApronGeometry(): MeshGeometry {
  return triangulate(planeGeometry(190, 320))
}

/** Per-frame uniform values for the apron material. */
export function apronUniformValues(
  state: GroundState,
  assets: GroundAssets
): Record<string, number | readonly number[] | Mat4x4f> {
  return {
    uTime: state.time.value,
    uRain: state.rainLevel.value,
    uWetG: surfaceEnv.wet,
    uReflOn:
      groundReflection.active && state.reflections.value && assets.quality.planar > 0 ? 1 : 0,
    uReflLod: groundReflection.lod,
    uReflMatrix: groundReflection.matrix,
    uReflScale: groundReflection.scale,
    uMarkRes: assets.marksSize,
    uMaskRes: assets.maskSize,
    uMaskRect: [MASK_RECT.x0, MASK_RECT.z0, 1 / MASK_RECT.size],
    uMarkRect: [MARK_RECT.x0, MARK_RECT.z0, 1 / MARK_RECT.w, 1 / MARK_RECT.h],
    uSunColor: surfaceEnv.sunColor,
    uSunIntensity: surfaceEnv.sunIntensity,
    uEnvSky: surfaceEnv.envSky,
    uEnvHorizon: surfaceEnv.envHorizon,
    uEnvGround: surfaceEnv.envGround,
    uEnvIntensity: surfaceEnv.envIntensity,
    uExposure: surfaceEnv.exposure,
    uTonemap: surfaceEnv.tonemap,
  }
}

// --- WGSL twin --------------------------------------------------------------

const APRON_WGSL_UNIFORMS = wgsl`
  uTime: vec4<f32>,
  uRain: vec4<f32>,
  uWetG: vec4<f32>,
  uReflOn: vec4<f32>,
  uReflLod: vec4<f32>,
  uReflMatrix: mat4x4<f32>,
  uReflScale: vec4<f32>,
  uMarkRes: vec4<f32>,
  uMaskRes: vec4<f32>,
  uMaskRect: vec4<f32>,
  uMarkRect: vec4<f32>,
  uSunColor: vec4<f32>,
  uSunIntensity: vec4<f32>,
  uEnvSky: vec4<f32>,
  uEnvHorizon: vec4<f32>,
  uEnvGround: vec4<f32>,
  uEnvIntensity: vec4<f32>,
  uExposure: vec4<f32>,
  uTonemap: vec4<f32>,
`

const APRON_WGSL_SAMPLERS = wgsl`
@group(0) @binding(1) var uMask: texture_2d<f32>;
@group(0) @binding(2) var sMask: sampler;
@group(0) @binding(3) var uMarks: texture_2d<f32>;
@group(0) @binding(4) var sMarks: sampler;
@group(0) @binding(5) var uDetail: texture_2d<f32>;
@group(0) @binding(6) var sDetail: sampler;
@group(0) @binding(7) var uDetailN: texture_2d<f32>;
@group(0) @binding(8) var sDetailN: sampler;
@group(0) @binding(9) var uNoise: texture_2d<f32>;
@group(0) @binding(10) var sNoise: sampler;
@group(0) @binding(11) var uRefl: texture_2d<f32>;
@group(0) @binding(12) var sRefl: sampler;
`

const APRON_WGSL_IO = wgsl`
struct ApronIn {
  @builtin(position) fragPos: vec4<f32>,
  @location(0) vGWorld: vec3<f32>,
}
`

const APRON_WGSL_VERTEX_BODY = wgsl`
@vertex fn vertexMain(@location(0) a_position: vec3<f32>) -> ApronIn {
  let world = u.u_model * vec4<f32>(a_position, 1.0);
  var out: ApronIn;
  out.vGWorld = world.xyz;
  out.fragPos = u.u_viewProj * world;
  return out;
}
`

const APRON_WGSL_FRAGMENT_BODY = wgsl`
const PI: f32 = 3.14159265359;

var<private> gRough: f32;
var<private> gNxz: vec2<f32>;
var<private> gPuddle: f32;
var<private> gWet: f32;
var<private> gFilm: f32;
var<private> gSoak: f32;

fn gHash3(p: vec2<f32>) -> vec3<f32> {
  var q = fract(vec3<f32>(p.x, p.y, p.x) * vec3<f32>(0.1031, 0.1030, 0.0973));
  q = q + vec3<f32>(dot(q, q.yzx + vec3<f32>(33.33)));
  return fract((q.xxy + q.yzz) * q.zyx);
}
fn gH1(p: vec2<f32>) -> f32 {
  var q = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  q = q + vec3<f32>(dot(q, q.yzx + vec3<f32>(33.33)));
  return fract((q.x + q.y) * q.z);
}
fn gVN(p: vec2<f32>) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(gH1(i), gH1(i + vec2<f32>(1.0, 0.0)), f.x),
    mix(gH1(i + vec2<f32>(0.0, 1.0)), gH1(i + vec2<f32>(1.0, 1.0)), f.x),
    f.y,
  );
}

// 4-tap B-spline bicubic of the base level: no texel edge of a data map can ever show, however close the camera is
fn gBicubic(t: texture_2d<f32>, s: sampler, uv: vec2<f32>, res: f32) -> vec4<f32> {
  let p = uv * res - vec2<f32>(0.5);
  let i = floor(p);
  let f = p - i;
  let f2 = f * f;
  let f3 = f2 * f;
  let w0 = (vec2<f32>(1.0) - 3.0 * f + 3.0 * f2 - f3) / 6.0;
  let w1 = (vec2<f32>(4.0) - 6.0 * f2 + 3.0 * f3) / 6.0;
  let w2 = (vec2<f32>(1.0) + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0;
  let w3 = f3 / 6.0;
  let g0 = w0 + w1;
  let g1 = w2 + w3;
  let h0 = (i + w1 / g0 - vec2<f32>(0.5)) / res;
  let h1 = (i + w3 / g1 + vec2<f32>(1.5)) / res;
  return (textureSampleLevel(t, s, vec2<f32>(h0.x, h0.y), 0.0) * g0.x + textureSampleLevel(t, s, vec2<f32>(h1.x, h0.y), 0.0) * g1.x) * g0.y
       + (textureSampleLevel(t, s, vec2<f32>(h0.x, h1.y), 0.0) * g0.x + textureSampleLevel(t, s, vec2<f32>(h1.x, h1.y), 0.0) * g1.x) * g1.y;
}

// one sparse layer of rain rings: every cell gets a new drop (position, size, strength) each cycle, thin soft crest
// that fades as it expands. Returns a slope (xz) contribution.
fn gRipple(p: vec2<f32>, t: f32, cell: f32, seed: f32) -> vec2<f32> {
  let q = p / cell + vec2<f32>(seed * 17.3);
  let id = floor(q);
  let f = fract(q);
  let h0 = gHash3(id + vec2<f32>(seed));
  let tt = t * (0.5 + 0.55 * h0.x) + h0.y * 9.0;
  let cyc = floor(tt);
  let life = fract(tt);
  let h = gHash3(id + vec2<f32>(seed + cyc * 7.31));
  let hc = gHash3(id.yx + vec2<f32>(cyc * 3.71 + seed * 5.0));
  let on = step(h.z, 0.16 + 0.5 * u.uRain.x);
  let rmax = mix(0.1, 0.36, h.x * h.x);
  let c = mix(vec2<f32>(rmax + 0.05), vec2<f32>(0.95 - rmax), hc.xy);
  let dv = (f - c) * cell;
  let d = length(dv);
  let r = life * rmax * cell;
  let w = 0.005 + 0.02 * life;
  let x = (d - r) / w;
  let ring = x * exp(-x * x) * 2.3;
  var amp = 1.0 - life;
  amp = amp * amp * on * mix(0.3, 1.0, h.y) * smoothstep(0.0, 0.06, life);
  return (dv / max(d, 1e-4)) * ring * amp;
}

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
// three's DFGApprox: the split-sum environment BRDF used by MeshStandardMaterial.
fn DFGApprox(N: vec3<f32>, V: vec3<f32>, roughness: f32) -> vec2<f32> {
  let dotNV = clamp(dot(N, V), 0.0, 1.0);
  const c0: vec4<f32> = vec4<f32>(-1.0, -0.0275, -0.572, 0.022);
  const c1: vec4<f32> = vec4<f32>(1.0, 0.0425, 1.04, -0.04);
  let r = roughness * c0 + c1;
  let a004 = min(r.x * r.x, exp2(-9.28 * dotNV)) * r.x + r.y;
  return vec2<f32>(-1.04, 1.04) * a004 + r.zw;
}
fn aces(x: vec3<f32>) -> vec3<f32> {
  const a = vec3<f32>(2.51);
  const b = vec3<f32>(0.03);
  const c = vec3<f32>(2.43);
  const d = vec3<f32>(0.59);
  const e = vec3<f32>(0.14);
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

// Analytic sky reflection standing in for the original's planar reflection
// target: the same clear sky + cloud deck as the sky shader, evaluated in the
// reflected direction. The sun disk and aureole are occluded by the shadow map
// (for a flat mirror the reflected ray toward the sun is the direct sun ray).
fn skyN2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return textureSampleLevel(uNoise, sNoise, (i + f + vec2<f32>(0.5)) / 256.0, 0.0).r;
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
fn skyRefl(d: vec3<f32>, rough: f32, shadow: f32) -> vec3<f32> {
  let h = max(d.y, 0.0);
  let mu = dot(d, normalize(u.u_lightDir.xyz));
  let s = max(mu, 0.0);
  let ts = clamp(dot(normalize(d.xz + vec2<f32>(1e-5)), normalize(u.u_lightDir.xz)) * 0.5 + 0.5, 0.0, 1.0);
  var hc = mix(u.uEnvGround.xyz, u.uEnvGround.xyz * 1.25 + vec3<f32>(0.05, 0.03, 0.02), smoothstep(0.2, 0.75, ts));
  hc = mix(hc, u.uEnvHorizon.xyz * vec3<f32>(1.9, 1.55, 1.2), pow(ts, 6.0));
  hc = mix(hc, vec3<f32>(1.0, 0.60, 0.24) * 3.4, pow(ts, 34.0));
  let midC = mix(vec3<f32>(0.15, 0.24, 0.36), vec3<f32>(0.72, 0.50, 0.34), pow(ts, 3.0));
  var clearC = mix(hc, midC, smoothstep(0.0, 0.17, h));
  clearC = mix(clearC, vec3<f32>(0.085, 0.145, 0.24), smoothstep(0.10, 0.5, h));
  clearC = clearC + u.uSunColor.xyz * vec3<f32>(1.0, 0.86, 0.68) * (pow(s, 8.0) * 0.14 + pow(s, 64.0) * 0.55 + pow(s, 600.0) * 2.2 + pow(s, 6000.0) * 14.0) * shadow;

  // cloud deck (same as the sky shader)
  let cuv = d.xz / (h + 0.10) * vec2<f32>(0.62, 0.95);
  let wind = vec2<f32>(-0.012, 0.004) * u.uTime.x;
  let q = cuv + wind;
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

  var col = mix(clearC, cloudC, cov * 0.985);
  let scudC = mix(vec3<f32>(0.10, 0.11, 0.14), u.uEnvHorizon.xyz * 1.5, pow(ts, 3.0)) + u.uSunColor.xyz * pow(s, 24.0) * 2.0;
  col = mix(col, scudC, scud);

  let veil = (1.0 - cov * 0.92) * (1.0 - scud * 0.7);
  let disk = smoothstep(0.999905, 0.999955, mu);
  col = col + vec3<f32>(1.0, 0.80, 0.52) * disk * 110.0 * veil * shadow;

  if (d.y < 0.0) {
    let t = clamp(-d.y * 5.0, 0.0, 1.0);
    let low = mix(u.uEnvGround.xyz * 0.42, vec3<f32>(0.060, 0.064, 0.070), 0.0);
    let lowSun = low + u.uEnvHorizon.xyz * 0.55 * pow(ts, 6.0) * exp(d.y * 7.0);
    col = mix(hc + u.uSunColor.xyz * pow(s, 48.0) * 1.5, lowSun, smoothstep(0.0, 1.0, t));
  }
  // rough surfaces see a wider cone of sky: blend toward the smooth average
  let blur = mix(u.uEnvHorizon.xyz * 0.8, u.uEnvSky.xyz, clamp(h * 0.5 + 0.5, 0.0, 1.0));
  return mix(col, blur, clamp((rough - 0.35) * 1.2, 0.0, 0.6));
}

@fragment fn fragmentMain(in: ApronIn) -> @location(0) vec4<f32> {
  let gxz = in.vGWorld.xz;
  let gDist = length(u.u_cameraPos.xyz - in.vGWorld);
  // ---- unique large-scale masks (puddle height, dampness, oil, wear) ----
  let muv = (gxz - u.uMaskRect.xy) * u.uMaskRect.z;
  let mIn = smoothstep(0.0, 0.05, min(min(muv.x, 1.0 - muv.x), min(muv.y, 1.0 - muv.y)));
  let mk = mix(vec4<f32>(0.66, 0.5, 0.0, 0.5), gBicubic(uMask, sMask, muv, u.uMaskRes.x), mIn);
  // ---- tiling detail ----
  let d1 = textureSample(uDetail, sDetail, gxz * 0.21);
  let d2 = textureSample(uDetail, sDetail, gxz * 1.37 + vec2<f32>(0.37));
  let n1 = textureSample(uDetailN, sDetailN, gxz * 1.37 + vec2<f32>(0.37));
  let n0 = textureSample(uDetailN, sDetailN, gxz * 0.21);
  let grain = d2.r;
  // ---- slabs: 6 m expansion joints with tar sealing ----
  let sj = gxz / 6.0;
  let sf = (vec2<f32>(0.5) - abs(fract(sj) - vec2<f32>(0.5))) * 6.0;
  let jd = min(sf.x, sf.y) + (d1.a - 0.5) * 0.035;
  let jaa = fwidth(jd) + 1e-5;
  let tarW = 0.022 + 0.03 * d1.g;
  let tar = (1.0 - smoothstep(tarW - jaa, tarW + jaa, jd)) * clamp(tarW / jaa, 0.0, 1.0);
  let groove = (1.0 - smoothstep(0.004, 0.012 + jaa, jd)) * clamp(0.02 / jaa, 0.0, 1.0);
  let sid = floor(sj);
  let sh = fract(sin(dot(sid, vec2<f32>(127.1, 311.7))) * 43758.5453);
  let sh2 = fract(sh * 7.31 + 0.13);
  // ---- cracks, some sealed with tar ----
  let crArea = smoothstep(0.6, 0.76, mk.a * 0.7 + sh * 0.45);
  let cfw = fwidth(d1.b) * 1.5 + 0.004;
  let crack = smoothstep(0.955 - cfw, 0.975, d1.b) * crArea;
  let seal = smoothstep(0.915 - cfw, 0.94, d1.b) * crArea * step(0.72, sh2);
  // ---- base albedo: worn asphalt in the yard, concrete slabs on the quay ----
  let conc = smoothstep(15.6, 16.6, gxz.x + (d1.g - 0.5) * 0.6);
  var alb = mix(vec3<f32>(0.125, 0.125, 0.13), vec3<f32>(0.22, 0.215, 0.2), conc);
  alb = alb * ((0.8 + 0.4 * sh2) * (0.8 + 0.4 * d1.g) * (0.62 + 0.76 * grain));
  alb = alb + vec3<f32>(0.11, 0.105, 0.095) * smoothstep(0.58, 0.78, d2.a) * (1.0 - conc * 0.6);    // pale aggregate
  let polish = smoothstep(0.38, 0.72, mk.a);                                                          // traffic-polished lanes
  alb = alb * mix(1.0, 0.78, polish);
  alb = mix(alb, vec3<f32>(0.018, 0.018, 0.02), max(max(tar, seal * 0.4) * 0.94, crack * 0.9));
  alb = alb * (1.0 - 0.62 * mk.b);                                                                    // oil
  // ---- painted markings (worn, chipped) + tyre rubber ----
  let kuv = (gxz - u.uMarkRect.xy) * u.uMarkRect.zw;
  let kIn = step(0.0, kuv.x) * step(kuv.x, 1.0) * step(0.0, kuv.y) * step(kuv.y, 1.0);
  var mp = textureSample(uMarks, sMarks, kuv).rgb;
  let kpx = max(fwidth(kuv.x), fwidth(kuv.y)) * u.uMarkRes.x;
  if (kpx < 1.0) {
    mp = mix(gBicubic(uMarks, sMarks, kuv, u.uMarkRes.x).rgb, mp, smoothstep(0.5, 1.0, kpx));   // magnified: no texel blocks
  }
  mp = mp * kIn;
  let kw = clamp(kpx * 0.5, 0.16, 0.5);
  // chips: world-space procedural noise down to sub-centimetre (never the texels of a map)
  var chipN = 0.5;
  if (max(mp.r, mp.g) > 0.02) {
    let cf2 = 1.0 - smoothstep(6.0, 18.0, gDist);
    let cf3 = 1.0 - smoothstep(2.5, 7.0, gDist);
    chipN = gVN(gxz * 17.0) * 0.45 + mix(0.5, gVN(gxz * 57.0 + vec2<f32>(11.0)), cf2) * 0.33 + mix(0.5, gVN(gxz * 181.0 + vec2<f32>(5.0)), cf3) * 0.22;
  }
  let chip = chipN * 0.62 + d1.a * 0.38;
  let wear = clamp(mk.a * 1.25 - 0.22 + mp.b * 0.6, 0.0, 1.0);
  let wt = mix(0.24, 0.55, wear);
  let keep = smoothstep(wt - 0.045, wt + 0.045, chip) * (1.0 - max(tar, crack));
  let eN = (chipN - 0.5) * 0.55 * (1.0 - kw * 2.0);
  let pY = smoothstep(0.5 - kw, 0.5 + kw, mp.r + eN) * keep;
  let pW = smoothstep(0.5 - kw, 0.5 + kw, mp.g + eN) * keep;
  alb = alb * (1.0 - 0.6 * mp.b * (1.0 - 0.5 * conc));
  let fade = 0.72 + 0.28 * d1.g;
  alb = mix(alb, vec3<f32>(0.52, 0.34, 0.035) * fade, pY * 0.94);
  alb = mix(alb, vec3<f32>(0.47, 0.47, 0.44) * fade, pW * 0.94);
  let paint = max(pY, pW);
  // ---- water: one continuous gradient  standing water -> soaked band -> damp -> drier patches ----
  // organic shoreline: world-space noise (40 / 15 / 5 cm) on the water-level comparison, independent of the mask res
  let sf2 = 1.0 - smoothstep(25.0, 60.0, gDist);
  let sf3 = 1.0 - smoothstep(8.0, 22.0, gDist);
  let sn1 = gVN(gxz * 2.5 + vec2<f32>(3.0));
  let sn2 = mix(0.5, gVN(gxz * 6.7 + vec2<f32>(17.0)), sf2);
  let sn3 = mix(0.5, gVN(gxz * 20.0 + vec2<f32>(9.0)), sf3);
  let sn = sn1 * 0.5 + sn2 * 0.3 + sn3 * 0.2;
  let depth = 0.5 - mk.r + (sn - 0.5) * 0.11 + (d1.g - 0.5) * 0.03 + (grain - 0.5) * 0.012 + groove * 0.04 + crack * 0.02 - paint * 0.01;
  let puddle = smoothstep(0.0, 0.035, depth) * u.uWetG.x;                 // mirror weight (~5 cm ramp)
  let deep = smoothstep(0.0, 0.22, depth);                           // 0 at the rim (bed shows) .. 1 a hand deep
  let bandW = 0.05 + 0.15 * sn1 * sn1 + 0.05 * d1.g;                  // soaked band, roughly 10-30 cm, varies along the shore
  let soak = smoothstep(-bandW, 0.0, depth) * u.uWetG.x;
  let fringe = smoothstep(-0.65, -0.02, depth);                      // damp halo, about a metre
  let dryP = 1.0 - smoothstep(0.2, 0.42, mk.g + fringe * 0.55 + (d1.g - 0.5) * 0.25 + (sn - 0.5) * 0.12);
  let damp = (1.0 - dryP) * u.uWetG.x;
  let wet = clamp(damp * 0.7 + soak * 0.3, 0.0, 1.0);
  let film = clamp(soak * (1.0 - smoothstep(0.35, 0.95, grain + (1.0 - soak) * 0.6)) + groove * 0.5, 0.0, 1.0) * (1.0 - paint * 0.4);
  alb = alb * mix(0.95, mix(0.7, 0.54, 1.0 - paint), damp);
  alb = alb * mix(1.0, 0.5, soak);
  // standing water: shallow rim shows the wet bed, deeper water goes murky and dark (never a black cut-out)
  alb = mix(alb, alb * mix(0.85, 0.4, deep) + vec3<f32>(0.004, 0.006, 0.0065) * deep, puddle);
  // ---- roughness: dry ~0.72 -> damp 0.36..0.56 -> soaked 0.1..0.2 -> water 0.055, all smooth ramps ----
  var rough = mix(0.74, 0.42, damp) + (grain - 0.5) * 0.24 + (d1.g - 0.5) * 0.16 + conc * 0.03 - paint * 0.05;
  rough = rough - (polish * 0.07 + mk.b * 0.16 + max(tar, seal) * 0.1);
  rough = mix(rough, 0.2 + (grain - 0.5) * 0.14, soak * 0.9);
  rough = mix(rough, 0.13, film * 0.8);
  rough = rough + smoothstep(10.0, 80.0, gDist) * 0.04;
  rough = mix(clamp(rough, 0.1, 1.0), 0.055, puddle);
  // ---- normal (world xz slope): aggregate grain + lumps break up the mirror outside puddles ----
  var nxz = (n1.rg - vec2<f32>(0.5)) * mix(2.1, 0.7, max(film, soak * 0.6)) + (n0.ba - vec2<f32>(0.5)) * 0.3;
  nxz = nxz * (1.0 - puddle);
  let wsum = puddle + film * 0.2;
  let wv = textureSample(uDetailN, sDetailN, gxz * 0.13 + u.uTime.x * vec2<f32>(0.031, 0.017)).ba - vec2<f32>(0.5);
  let wv2 = textureSample(uDetailN, sDetailN, gxz.yx * 0.31 - u.uTime.x * vec2<f32>(0.043, 0.027)).ba - vec2<f32>(0.5);
  if (wsum > 0.004) {
    let rf = 1.0 - smoothstep(10.0, 34.0, gDist);
    var rip = vec2<f32>(0.0);
    if (rf > 0.0) {
      let gp2 = vec2<f32>(0.8 * gxz.x - 0.6 * gxz.y, 0.6 * gxz.x + 0.8 * gxz.y);
      let r2 = gRipple(gp2, u.uTime.x * 0.87, 1.31, 2.0);
      rip = gRipple(gxz, u.uTime.x, 0.83, 1.0) + vec2<f32>(0.8 * r2.x + 0.6 * r2.y, -0.6 * r2.x + 0.8 * r2.y) * 0.9 + gRipple(gxz.yx, u.uTime.x * 1.13, 0.57, 3.0).yx * 0.6;
      rip = rip * (rf * (0.3 + 0.7 * u.uRain.x) * 0.3 * smoothstep(0.0, 0.08, depth));
    }
    nxz = nxz + (rip + (wv * 0.03 + wv2 * 0.018) * (0.4 + 0.6 * deep)) * wsum;
    rough = rough + (1.0 - rf) * 0.03 * puddle * u.uRain.x;
  }
  gSoak = soak;
  gRough = rough;
  gNxz = nxz;
  gPuddle = puddle;
  gWet = wet;
  gFilm = film;

  // ---- PBR lighting (matches the surface shader's sun + analytic sky) ----
  let N = normalize(vec3<f32>(-gNxz.x, 1.0, -gNxz.y));
  let shadow = sceneShadowN(in.vGWorld, N, in.fragPos.xy);
  let V = normalize(u.u_cameraPos.xyz - in.vGWorld);
  let L = normalize(u.u_lightDir.xyz);
  let ndl = max(dot(N, L), 0.0);
  let ndv = max(dot(N, V), 1e-4);
  let H = normalize(L + V);
  let ndh = max(dot(N, H), 0.0);

  let F0 = mix(vec3<f32>(0.04), vec3<f32>(0.075), max(gPuddle, gSoak * 0.5));
  let F = F0 + (vec3<f32>(1.0) - F0) * pow(1.0 - max(dot(H, V), 0.0), 5.0);
  let D = ggxD(ndh, gRough * gRough);
  let Vis = visGGX(ndl, ndv, gRough);
  let spec = D * Vis * F;
  let kD = vec3<f32>(1.0) - F;
  let directDiff = kD * alb / PI * u.uSunColor.xyz * u.uSunIntensity.x * ndl * shadow;
  let directSpec = min(spec * u.uSunColor.xyz * u.uSunIntensity.x * ndl, vec3<f32>(40.0)) * shadow;

  let irr = mix(u.uEnvGround.xyz, u.uEnvSky.xyz, N.y * 0.5 + 0.5);
  let envDiffuse = alb * irr * u.uEnvIntensity.x;

  // The original perturbs the planar reflection UV by a small clamped tilt
  // (dk scales the surface slope down with distance), not by the full normal.
  let gV = normalize(u.u_cameraPos.xyz - in.vGWorld);
  let rc = u.uReflMatrix * vec4<f32>(in.vGWorld.x, 0.0, in.vGWorld.z, 1.0);
  var ruv = rc.xy / max(rc.w, 1e-4);
  ruv.y = 1.0 - ruv.y;
  let gf = normalize(-gV.xz + vec2<f32>(1e-5));
  let gs = vec2<f32>(-gf.y, gf.x);
  let sinE = clamp(gV.y, 0.03, 1.0);
  let dk = (gPuddle + gFilm * 0.15 + 0.03) / (1.0 + length(u.u_cameraPos.xyz - in.vGWorld) * 0.07);
  var tilt = vec2<f32>(dot(gNxz, gs) * sinE, dot(gNxz, gf)) * dk;
  tilt = clamp(tilt, vec2<f32>(-0.12), vec2<f32>(0.12));
  ruv = ruv + vec2<f32>(tilt.x, -tilt.y) * u.uReflScale.xy;
  let r = gRough;
  // puddles: sharp mirror. Damp asphalt: only a heavily blurred, vertically
  // stretched reflection that tightens a little at grazing angles.
  let graz = pow(1.0 - clamp(gV.y, 0.0, 1.0), 5.0);
  let lodP = clamp(r * 9.5 - 0.45, 0.0, 6.5) + 0.9;
  let lodD = clamp(3.0 + r * 6.5 - 3.4 * graz, 2.0, 7.5);
  let lod = mix(mix(lodD, min(lodD, 2.6 + r * 5.0), gSoak), lodP, gPuddle) + u.uReflLod.x;
  let st = vec2<f32>(0.0, r * 0.11 + (1.0 - gPuddle) * 0.05);
  let lo = vec2<f32>(0.002);
  let hi = vec2<f32>(0.998);
  let stf = vec2<f32>(st.x, -st.y);
  var pr = textureSampleLevel(uRefl, sRefl, clamp(ruv, lo, hi), lod).rgb * 0.5
         + textureSampleLevel(uRefl, sRefl, clamp(ruv + stf, lo, hi), lod + 0.6).rgb * 0.25
         + textureSampleLevel(uRefl, sRefl, clamp(ruv - stf * 0.6, lo, hi), lod + 0.6).rgb * 0.25;
  pr = min(pr, vec3<f32>(48.0));
  let pw = mix(1.0 - smoothstep(0.55, 0.9, r), 1.0, max(gPuddle, gSoak)) * u.uReflOn.x;

  let fab = DFGApprox(N, V, gRough);
  let FssEss = F0 * fab.x + vec3<f32>(fab.y);
  // The original mixes the PMREM environment (scaled by envMapIntensity) with
  // the planar reflection (unscaled) by pw, then multiplies by the split-sum
  // BRDF. The analytic sky stands in for the PMREM radiance.
  let envRad = skyRefl(reflect(-V, N), gRough, shadow) * u.uEnvIntensity.x;
  let radiance = mix(envRad, pr, pw);
  let envSpec = radiance * FssEss;

  var color = directDiff + directSpec + envDiffuse + envSpec;
  if (u.uTonemap.x > 0.5) {
    color = aces(color * u.uExposure.x);
    color = pow(color, vec3<f32>(1.0 / 2.2));
  } else if (u.u_srgbOut.x > 0.5) {
    color = pow(max(color, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2));
  }
  return vec4<f32>(max(color, vec3<f32>(0.0)), 1.0);
}
`

const APRON_WGSL_BASE = `${sceneWgsl(APRON_WGSL_UNIFORMS)}${APRON_WGSL_SAMPLERS}${APRON_WGSL_IO}`

const APRON_WGSL_FRAGMENT_PRELUDE = `${APRON_WGSL_BASE}${sceneShadowPcssWgsl(APRON_SAMPLERS.length)}`

/** WGSL vertex shader for the apron (WebGPU twin of {@link APRON_VERTEX}). */
export const APRON_VERTEX_WGSL = `${APRON_WGSL_BASE}${APRON_WGSL_VERTEX_BODY}`

/** WGSL fragment shader for the apron (WebGPU twin of {@link APRON_FRAGMENT}). */
export const APRON_FRAGMENT_WGSL = `${APRON_WGSL_FRAGMENT_PRELUDE}${APRON_WGSL_FRAGMENT_BODY}`

/** Combined WGSL module for the apron material. */
export const APRON_WGSL = `${APRON_WGSL_FRAGMENT_PRELUDE}${APRON_WGSL_VERTEX_BODY}${APRON_WGSL_FRAGMENT_BODY}`
