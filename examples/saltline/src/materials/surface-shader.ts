/**
 * Surface shading — the original's patched `MeshStandardMaterial`.
 *
 * The original patches three's standard material with a set of chunks
 * (`src/render/materials/catalog.js`): a tint mode, macro colour variation,
 * rain wetness (up-facing sheen, vertical streaks, splash band, bead
 * highlights), triplanar projection and an alpha-cut LOD fade. This module
 * re-implements those patches against a self-contained GLSL ES 3.00 shader, so
 * the `<surface>` component can draw any material in the catalog with one
 * program per material variant.
 *
 * The lighting is the same model three uses for `MeshStandardMaterial`:
 * a single directional sun (intensity 9, colour 1/0.72/0.42) plus an
 * environment term, which here is an analytic sky gradient standing in for the
 * original's PMREM capture of the sky dome. Tone mapping and the sRGB transfer
 * are folded in while `u_tonemap` is on (no post chain yet); a post-processing
 * pass can switch it off and take over.
 */

import { sceneWgsl, type MaterialAttribute, type TextureOptions } from '@rasenjs/gfx'
import { SCENE_SHADOW_PCSS_GLSL, sceneShadowPcssWgsl } from '../post/shadows.ts'
import { glsl, wgsl } from '../tools/shader-tags.ts'

/** GLSL vertex shader shared by all surface variants (world position, normal, UV, object space). */
export const SURFACE_VERTEX = glsl`#version 300 es
in vec3 a_position;
in vec3 a_normal;
in vec2 a_uv;

uniform mat4 u_viewProj;
uniform mat4 u_model;

out vec3 vWorldPos;
out vec3 vNormal;
out vec2 vUv;
out vec3 vObjPos;
out vec3 vObjNormal;

void main() {
  vec4 world = u_model * vec4(a_position, 1.0);
  vWorldPos = world.xyz;
  vNormal = mat3(u_model) * a_normal;
  vUv = a_uv;
  vObjPos = a_position;
  vObjNormal = a_normal;
  gl_Position = u_viewProj * world;
}
`

/** GLSL fragment shader for the base surface material (PBR sun + analytic sky environment). */
export const SURFACE_FRAGMENT = glsl`#version 300 es
precision highp float;
precision highp int;

in vec3 vWorldPos;
in vec3 vNormal;
in vec2 vUv;
in vec3 vObjPos;
in vec3 vObjNormal;

uniform sampler2D tAlbedo;
uniform sampler2D tOrm;
uniform sampler2D tNormal;
uniform sampler2D tNoise;

uniform mat4 u_model;

uniform vec3 u_tint;
uniform float u_tintMode;
uniform float u_roughness;
uniform float u_metalness;
uniform float u_normalScale;
uniform float u_wet;
uniform vec4 u_wetP;
uniform vec4 u_macro;
uniform vec2 u_tile;
uniform float u_fx;
uniform float u_alphaCut;
uniform float u_triplanar;
uniform vec3 u_emissive;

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
uniform vec3 u_ambient;
uniform vec3 u_cameraPos;
uniform vec3 u_fogColor;
uniform float u_fogDensity;
uniform float u_useFog;
uniform float u_srgbOut;

${SCENE_SHADOW_PCSS_GLSL}

out vec4 fragColor;

const float PI = 3.14159265359;

// sl-prefixed helpers are the original shader's hash/noise primitives.
float slH(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float slN3(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(slH(i), slH(i + vec3(1.0, 0.0, 0.0)), f.x),
        mix(slH(i + vec3(0.0, 1.0, 0.0)), slH(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(slH(i + vec3(0.0, 0.0, 1.0)), slH(i + vec3(1.0, 0.0, 1.0)), f.x),
        mix(slH(i + vec3(0.0, 1.0, 1.0)), slH(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z);
}

// ACES filmic (Narkowicz) — the post chain mixes AgX on top, this is the base.
vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

// --- environment (analytic stand-in for the original's PMREM sky capture) ---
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
  vec3 hc = mix(u_envGround, u_envGround * 1.25 + vec3(0.05, 0.03, 0.02), smoothstep(0.2, 0.75, ts));
  hc = mix(hc, u_envHorizon * vec3(1.9, 1.55, 1.2), pow(ts, 6.0));
  hc = mix(hc, vec3(1.0, 0.60, 0.24) * 3.4, pow(ts, 34.0));
  vec3 midC = mix(vec3(0.15, 0.24, 0.36), vec3(0.72, 0.50, 0.34), pow(ts, 3.0));
  vec3 c = mix(hc, midC, smoothstep(0.0, 0.17, h));
  c = mix(c, vec3(0.085, 0.145, 0.24), smoothstep(0.10, 0.5, h));
  float mu = dot(d, normalize(u_lightDir));
  float s = max(mu, 0.0);
  c += u_sunColor * vec3(1.0, 0.86, 0.68) * (pow(s, 8.0) * 0.14 + pow(s, 64.0) * 0.55 + pow(s, 600.0) * 2.2 + pow(s, 6000.0) * 14.0);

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
  vec3 warm = (u_envHorizon * vec3(1.30, 0.66, 0.40)) * nearSun * (0.05 + 2.2 * relief * relief * relief) * 1.15;
  float rim = cov * (1.0 - cov) * 4.0;
  warm += u_sunColor * rim * pow(ts, 4.0) * (0.5 + 1.6 * pow(s, 6.0)) * (1.0 - 0.85 * hole);
  vec3 cloudC = cool + warm;
  cloudC = mix(cloudC, hc * 0.55 + cloudC * 0.45, exp(-h * 11.0));
  c = mix(c, cloudC, cov * 0.985);
  vec3 scudC = mix(vec3(0.10, 0.11, 0.14), u_envHorizon * 1.5, pow(ts, 3.0)) + u_sunColor * pow(s, 24.0) * 2.0;
  c = mix(c, scudC, scud);

  if (d.y < 0.0) {
    float t = clamp(-d.y * 5.0, 0.0, 1.0);
    vec3 low = vec3(0.060, 0.064, 0.070) + u_envHorizon * 0.55 * pow(ts, 6.0) * exp(d.y * 7.0);
    vec3 hcSun = hc + u_sunColor * pow(s, 48.0) * 1.5;
    c = mix(hcSun, low, smoothstep(0.0, 1.0, t));
  }
  // keep the PMREM free of fireflies (the original clamps the capture to 6.0)
  return min(c, vec3(6.0));
}

// Diffuse irradiance: the PMREM's roughness-1 mip (sigma ~0.58 rad), fitted to
// the sky capture as a constant + elevation + sun-facing lobe.
vec3 envIrradiance(vec3 n) {
  float sunDot = max(dot(n, normalize(u_lightDir)), 0.0);
  return u_envIrrC + u_envIrrA * n.y + u_envIrrB * pow(sunDot, 1.5);
}

// Prefiltered specular radiance: blend the sharp sky into the blurred capture
// as roughness grows (the horizon blurs faster than the zenith).
vec3 envSpecRadiance(vec3 r, float roughness) {
  vec3 blurred = envIrradiance(r);
  float t = smoothstep(0.1, 0.75, roughness) * (1.0 + (1.0 - abs(r.y)));
  if (t >= 0.999) return blurred;
  vec3 sharp = skySharp(r);
  return mix(sharp, blurred, clamp(t, 0.0, 1.0));
}

// three's DFGApprox (split-sum environment BRDF LUT approximation).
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
  vec3 slTw = vec3(0.0);
  vec2 slUx = vec2(0.0), slUy = vec2(0.0), slUz = vec2(0.0);
  vec3 nTx = vec3(0.0), nTy = vec3(0.0), nTz = vec3(0.0);
  vec2 uv;
  vec4 tex;
  vec4 orm;
  vec3 mapN;
  if (u_triplanar > 0.5) {
    // Object-space triplanar blend weights from the object normal (sharpened
    // to 6th power so each axis dominates near face centres).
    vec3 on = normalize(vObjNormal);
    vec3 w3 = pow(abs(on), vec3(6.0));
    slTw = w3 / (w3.x + w3.y + w3.z);
    vec3 q = vObjPos / u_tile.x;
    slUx = q.zy; slUy = q.xz; slUz = q.xy;
    tex = texture(tAlbedo, slUx) * slTw.x + texture(tAlbedo, slUy) * slTw.y + texture(tAlbedo, slUz) * slTw.z;
    orm = texture(tOrm, slUx) * slTw.x + texture(tOrm, slUy) * slTw.y + texture(tOrm, slUz) * slTw.z;
    nTx = texture(tNormal, slUx).xyz * 2.0 - 1.0;
    nTy = texture(tNormal, slUy).xyz * 2.0 - 1.0;
    nTz = texture(tNormal, slUz).xyz * 2.0 - 1.0;
    mapN = vec3(0.0, 0.0, 1.0);
    uv = slUx;
  } else {
    uv = vUv / u_tile;
    tex = texture(tAlbedo, uv);
    orm = texture(tOrm, uv);
    mapN = texture(tNormal, uv).xyz * 2.0 - 1.0;
  }
  // The bake writes sqrt(albedo) to keep 8 bits usable in the darks.
  vec3 texColor = pow(max(tex.rgb, vec3(0.0)), vec3(2.0));
  float texAlpha = tex.a;

  vec3 Nw = normalize(vNormal);
  if (!gl_FrontFacing) Nw = -Nw;
  float roughness = u_roughness * orm.g;
  float metalness = u_metalness * orm.b;

  float wetK = 0.0;
  float bead = 0.0;
  float up = smoothstep(0.15, 0.85, Nw.y);
  float macro = 0.5;

  if (u_fx > 0.5) {
    vec3 mp = vWorldPos * u_macro.z;
    float m1 = slN3(mp);
    float m2 = slN3(mp * 3.7 + 11.3);
    macro = m1;
    float m = m1 * 0.65 + m2 * 0.35 - 0.5;
    texColor *= 1.0 + u_macro.x * m * 2.0;
    float gr = smoothstep(0.5, 0.85, m1 * 0.6 + m2 * 0.4 + (1.0 - orm.r) * 0.3) * u_macro.w;
    texColor *= 1.0 - gr * 0.35;
    if (u_tintMode > 0.5 && u_tintMode < 1.5) texAlpha *= 1.0 - gr * 0.2;

    roughness += u_macro.y * ((m2 - 0.5) * 1.4 + (m1 - 0.5) * 0.8);

    float expo = smoothstep(-0.4, -0.05, Nw.y);
    float streak = 0.0;
    if (u_triplanar < 0.5) {
      float sc = vWorldPos.x + vWorldPos.z;
      streak = slN3(vec3(sc * 9.0, vWorldPos.y * 0.55, sc * 0.7 + 3.0)) *
               slN3(vec3(sc * 29.0, vWorldPos.y * 1.1, 7.0));
      streak = smoothstep(0.12, 0.42, streak) * smoothstep(0.3, 0.7, slN3(vec3(sc * 1.1, vWorldPos.y * 0.25, 1.7)));
    }
    float w = u_wet * expo;
    wetK = w * mix(u_wetP.z * (0.55 + 0.9 * streak), 0.75 + 0.5 * m1, up);
    if (u_triplanar < 0.5) {
      float low = smoothstep(0.5, 0.0, vWorldPos.y) * (1.0 - up) * expo;
      wetK += w * low * 0.6;
      float lg = 1.0 - low * min(u_macro.w, 0.5) * 0.45;
      texColor *= lg;
      if (u_tintMode > 0.5 && u_tintMode < 1.5) texAlpha *= lg;
    }
    wetK = clamp(wetK, 0.0, 1.0);

    vec3 bp = u_triplanar > 0.5 ? vObjPos : vWorldPos;
    float bf = clamp(1.0 - length(fwidth(bp)) * 120.0, 0.0, 1.0);
    if (u_wetP.w > 0.0 && bf > 0.0) {
      float b = slN3(bp * 170.0) * 0.6 + slN3(bp * 410.0 + 5.0) * 0.4;
      bead = smoothstep(0.6, 0.68, b) * u_wetP.w * w * bf * (0.4 + 0.6 * up + 0.5 * streak);
    }
  }

  vec3 tint = u_tint;
  vec3 albedo;
  if (u_tintMode > 0.5 && u_tintMode < 1.5) {
    albedo = texColor + tint * texAlpha;
  } else if (u_tintMode > 1.5 && u_tintMode < 2.5) {
    float l = clamp(dot(texColor, vec3(0.3333)) / 0.19, 0.55, 1.35);
    albedo = mix(texColor, tint * l, texAlpha * 0.96);
  } else {
    albedo = tint * texColor;
  }

  if (u_fx > 0.5) {
    float lum = dot(albedo, vec3(0.299, 0.587, 0.114));
    albedo = mix(vec3(lum), albedo, 1.0 + 0.25 * wetK * u_wetP.x * 2.0);
    albedo *= 1.0 - u_wetP.x * wetK;
  }

  vec3 N = normalize(vNormal);
  if (!gl_FrontFacing) N = -N;

  if (u_triplanar > 0.5) {
    // Triplanar normal mapping: perturb each projected normal by its axis's
    // tangent-space map, then blend in object space and transform to world.
    vec3 on = normalize(vObjNormal);
    nTx.xy *= u_normalScale; nTy.xy *= u_normalScale; nTz.xy *= u_normalScale;
    nTx = vec3(nTx.xy + on.zy, abs(nTx.z) * on.x);
    nTy = vec3(nTy.xy + on.xz, abs(nTy.z) * on.y);
    nTz = vec3(nTz.xy + on.xy, abs(nTz.z) * on.z);
    vec3 slNo = normalize(nTx.zyx * slTw.x + nTy.xzy * slTw.y + nTz.xyz * slTw.z);
    vec3 slA = normalize(mat3(u_model) * vec3(1.0, 0.0, 0.0));
    vec3 slB = normalize(mat3(u_model) * vec3(0.0, 1.0, 0.0));
    vec3 slC = cross(slA, slB);
    N = normalize(slA * slNo.x + slB * slNo.y + slC * slNo.z);
    if (!gl_FrontFacing) N = -N;
  } else {
    // Normal mapping in tangent space: derive the tangent frame from screen-space
    // derivatives of the world position and the UV, so the shader needs no
    // tangent attribute (the original relies on three's tangent basis for the
    // same reason).
    vec3 dp1 = dFdx(vWorldPos);
    vec3 dp2 = dFdy(vWorldPos);
    vec2 du1 = dFdx(uv);
    vec2 du2 = dFdy(uv);
    vec3 T = normalize(dp1 * du2.y - dp2 * du1.y + vec3(1e-6));
    vec3 B = normalize(cross(N, T));
    T = cross(B, N);
    mapN.xy *= u_normalScale * (1.0 - 0.45 * wetK * up);
    N = normalize(T * mapN.x + B * mapN.y + N * mapN.z);
  }

  roughness = mix(roughness, roughness * u_wetP.y, wetK);
  roughness = mix(roughness, 0.05, bead);
  if (u_triplanar < 0.5) {
    float nl = length(mapN);
    roughness = sqrt(roughness * roughness + clamp(1.0 - nl, 0.0, 1.0) * 0.6);
  }
  roughness = clamp(roughness, 0.045, 1.0);
  metalness = clamp(metalness, 0.0, 1.0);

  if (u_alphaCut > 0.5) {
    vec2 fw = fwidth(uv) * 512.0;
    float lod = log2(max(max(fw.x, fw.y), 1e-4));
    float thC = 0.5 * exp2(-clamp(lod - 1.0, 0.0, 4.0));
    float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float th = mix(thC, 0.05 + ign * 0.80, smoothstep(3.5, 5.5, lod));
    if (texAlpha <= th) discard;
    albedo *= mix(1.0, 0.45, smoothstep(1.5, 4.5, lod));
  }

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
  float shadow = sceneShadowN(vWorldPos, N);
  vec3 sun = (diffuseColor / PI + spec) * u_sunColor * u_sunIntensity * ndl * shadow;

  // Environment: three's MeshStandardMaterial IBL (split-sum DFG + multiscatter).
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

  vec3 color = sun + envDiffuse + envSpec + u_emissive;

  if (u_useFog > 0.5) {
    float dist = length(u_cameraPos - vWorldPos);
    float f = 1.0 - exp(-dist * u_fogDensity);
    color = mix(color, u_fogColor, clamp(f, 0.0, 1.0));
  }

  if (u_tonemap > 0.5) {
    color = aces(color * u_exposure);
    color = pow(color, vec3(1.0 / 2.2));
  } else if (u_srgbOut > 0.5) {
    color = pow(max(color, vec3(0.0)), vec3(1.0 / 2.2));
  }

  fragColor = vec4(max(color, vec3(0.0)), texAlpha);
}
`

/** Vertex attribute layout for base (non-vertex-colour) surfaces. */
export const SURFACE_ATTRIBUTES = [
  { name: 'a_position', components: 3 },
  { name: 'a_normal', components: 3 },
  { name: 'a_uv', components: 2 },
] as const

/**
 * Vertex-colour variants of the surface shader.
 *
 * The original's prop/level builders bake grime, rust and colour variation
 * into a per-vertex `color` attribute (`colorGeometry`, the `NA`/`jn` colour
 * functions and the `Kn.finish` grime pass) and draw with
 * `MeshStandardMaterial({ vertexColors: true })`. Three multiplies the
 * diffuse colour by the vertex colour in linear space after the map/tint
 * stage, so these variants do the same: `albedo *= vColor` right after the
 * tint-mode block and before macro variation / wetness.
 *
 * The material pass interleaves the declared attributes, so a geometry
 * without vertex colours must keep using the base layout (no `a_color`).
 */
function colorVertex(components: 3 | 4): string {
  const colorType = components === 4 ? 'vec4' : 'vec3'
  return SURFACE_VERTEX
    .replace('in vec2 a_uv;', `in vec2 a_uv;\nin ${colorType} a_color;\nout ${colorType} vColor;`)
    .replace('vUv = a_uv;', 'vUv = a_uv;\nvColor = a_color;')
}

function colorFragment(components: 3 | 4): string {
  const colorType = components === 4 ? 'vec4' : 'vec3'
  const multiply = components === 4 ? 'albedo *= vColor.rgb;' : 'albedo *= vColor;'
  return SURFACE_FRAGMENT
    .replace('in vec2 vUv;', `in vec2 vUv;\nin ${colorType} vColor;`)
    .replace('  vec3 N = normalize(vNormal);', `  ${multiply}\n  vec3 N = normalize(vNormal);`)
}

/** GLSL vertex shader variant with a vec3 vertex colour (`a_color`). */
export const SURFACE_VERTEX_COLOR = colorVertex(3)
/** GLSL fragment shader variant multiplying albedo by a vec3 vertex colour. */
export const SURFACE_FRAGMENT_COLOR = colorFragment(3)
/** Vertex attribute layout with a vec3 `a_color`. */
export const SURFACE_ATTRIBUTES_COLOR = [
  { name: 'a_position', components: 3 },
  { name: 'a_normal', components: 3 },
  { name: 'a_uv', components: 2 },
  { name: 'a_color', components: 3 },
] as const

/** GLSL vertex shader variant with a vec4 vertex colour (`a_color`). */
export const SURFACE_VERTEX_COLOR4 = colorVertex(4)
/** GLSL fragment shader variant multiplying albedo by a vec4 vertex colour (RGB only). */
export const SURFACE_FRAGMENT_COLOR4 = colorFragment(4)
/** Vertex attribute layout with a vec4 `a_color`. */
export const SURFACE_ATTRIBUTES_COLOR4 = [
  { name: 'a_position', components: 3 },
  { name: 'a_normal', components: 3 },
  { name: 'a_uv', components: 2 },
  { name: 'a_color', components: 4 },
] as const

/** Shader source + attribute layout for one vertex-colour variant. */
export interface SurfaceColorVariant {
  vertex: string
  fragment: string
  wgsl: string
  attributes: readonly MaterialAttribute[]
}

/** Pick the shader + attribute layout for a 3- or 4-component vertex colour. */
export function surfaceColorVariant(components: 3 | 4): SurfaceColorVariant {
  return components === 4
    ? {
        vertex: SURFACE_VERTEX_COLOR4,
        fragment: SURFACE_FRAGMENT_COLOR4,
        wgsl: SURFACE_WGSL_COLOR4,
        attributes: SURFACE_ATTRIBUTES_COLOR4,
      }
    : {
        vertex: SURFACE_VERTEX_COLOR,
        fragment: SURFACE_FRAGMENT_COLOR,
        wgsl: SURFACE_WGSL_COLOR,
        attributes: SURFACE_ATTRIBUTES_COLOR,
      }
}

/** Uniform declarations consumed by every surface GLSL shader. */
export const SURFACE_UNIFORMS = [
  { name: 'u_tint', type: 'vec3' },
  { name: 'u_tintMode', type: 'float' },
  { name: 'u_roughness', type: 'float' },
  { name: 'u_metalness', type: 'float' },
  { name: 'u_normalScale', type: 'float' },
  { name: 'u_wet', type: 'float' },
  { name: 'u_wetP', type: 'vec4' },
  { name: 'u_macro', type: 'vec4' },
  { name: 'u_tile', type: 'vec2' },
  { name: 'u_fx', type: 'float' },
  { name: 'u_alphaCut', type: 'float' },
  { name: 'u_triplanar', type: 'float' },
  { name: 'u_emissive', type: 'vec3' },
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

/** Sampler names consumed by every surface GLSL shader (in binding order). */
export const SURFACE_SAMPLERS = ['tAlbedo', 'tOrm', 'tNormal', 'tNoise'] as const

/** Sampling options for the baked maps: repeat + trilinear. */
export const SURFACE_TEXTURE_OPTIONS: readonly TextureOptions[] = [
  { wrapS: 0x2901, wrapT: 0x2901, minFilter: 0x2703, magFilter: 0x2601 }, // albedo
  { wrapS: 0x2901, wrapT: 0x2901, minFilter: 0x2703, magFilter: 0x2601 }, // orm
  { wrapS: 0x2901, wrapT: 0x2901, minFilter: 0x2703, magFilter: 0x2601 }, // normal
  { wrapS: 0x2901, wrapT: 0x2901, minFilter: 0x2601, magFilter: 0x2601 }, // noise
]

// --- WGSL twins (WebGPU path) ----------------------------------------------

const SURFACE_WGSL_UNIFORMS = wgsl`
  u_tint: vec4<f32>,
  u_tintMode: vec4<f32>,
  u_roughness: vec4<f32>,
  u_metalness: vec4<f32>,
  u_normalScale: vec4<f32>,
  u_wet: vec4<f32>,
  u_wetP: vec4<f32>,
  u_macro: vec4<f32>,
  u_tile: vec4<f32>,
  u_fx: vec4<f32>,
  u_alphaCut: vec4<f32>,
  u_triplanar: vec4<f32>,
  u_emissive: vec4<f32>,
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
`

const SURFACE_WGSL_SAMPLERS = wgsl`
@group(0) @binding(1) var tAlbedo: texture_2d<f32>;
@group(0) @binding(2) var s_tAlbedo: sampler;
@group(0) @binding(3) var tOrm: texture_2d<f32>;
@group(0) @binding(4) var s_tOrm: sampler;
@group(0) @binding(5) var tNormal: texture_2d<f32>;
@group(0) @binding(6) var s_tNormal: sampler;
@group(0) @binding(7) var tNoise: texture_2d<f32>;
@group(0) @binding(8) var s_tNoise: sampler;
`

const SURFACE_WGSL_FNS = wgsl`
${sceneWgsl(SURFACE_WGSL_UNIFORMS)}
${SURFACE_WGSL_SAMPLERS}
${sceneShadowPcssWgsl(SURFACE_SAMPLERS.length)}

const SL_PI: f32 = 3.14159265359;

fn slH(pIn: vec3<f32>) -> f32 {
  var p = fract(pIn * 0.3183099 + vec3<f32>(0.71, 0.113, 0.419));
  p = p * 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

fn slN3(x: vec3<f32>) -> f32 {
  let i = floor(x);
  let f0 = fract(x);
  let f = f0 * f0 * (3.0 - 2.0 * f0);
  return mix(
    mix(mix(slH(i), slH(i + vec3<f32>(1.0, 0.0, 0.0)), f.x),
        mix(slH(i + vec3<f32>(0.0, 1.0, 0.0)), slH(i + vec3<f32>(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(slH(i + vec3<f32>(0.0, 0.0, 1.0)), slH(i + vec3<f32>(1.0, 0.0, 1.0)), f.x),
        mix(slH(i + vec3<f32>(0.0, 1.0, 1.0)), slH(i + vec3<f32>(1.0, 1.0, 1.0)), f.x), f.y),
    f.z);
}

fn aces(x: vec3<f32>) -> vec3<f32> {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn skyN2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f0 = fract(p);
  let f = f0 * f0 * (3.0 - 2.0 * f0);
  // The noise map has no mip chain; level 0 matches the GLSL implicit LOD.
  return textureSampleLevel(tNoise, s_tNoise, (i + f + 0.5) / 256.0, 0.0).r;
}

fn skyFbm5(pIn: vec2<f32>) -> f32 {
  var p = pIn;
  var a = 0.5;
  var s = 0.0;
  for (var i = 0; i < 5; i = i + 1) {
    s = s + a * skyN2(p);
    p = vec2<f32>(1.6 * p.x - 1.2 * p.y, 1.2 * p.x + 1.6 * p.y) + 17.3;
    a = a * 0.5;
  }
  return s / 0.96875;
}

fn skyFbm3(pIn: vec2<f32>) -> f32 {
  var p = pIn;
  var a = 0.5;
  var s = 0.0;
  for (var i = 0; i < 3; i = i + 1) {
    s = s + a * skyN2(p);
    p = vec2<f32>(1.6 * p.x - 1.2 * p.y, 1.2 * p.x + 1.6 * p.y) + 17.3;
    a = a * 0.5;
  }
  return s / 0.875;
}

fn skySharp(d: vec3<f32>) -> vec3<f32> {
  let h = max(d.y, 0.0);
  let ts = clamp(dot(normalize(d.xz + vec2<f32>(1e-5)), normalize(u.u_lightDir.xz)) * 0.5 + 0.5, 0.0, 1.0);
  var hc = mix(u.u_envGround.xyz, u.u_envGround.xyz * 1.25 + vec3<f32>(0.05, 0.03, 0.02), smoothstep(0.2, 0.75, ts));
  hc = mix(hc, u.u_envHorizon.xyz * vec3<f32>(1.9, 1.55, 1.2), pow(ts, 6.0));
  hc = mix(hc, vec3<f32>(1.0, 0.60, 0.24) * 3.4, pow(ts, 34.0));
  let midC = mix(vec3<f32>(0.15, 0.24, 0.36), vec3<f32>(0.72, 0.50, 0.34), pow(ts, 3.0));
  var c = mix(hc, midC, smoothstep(0.0, 0.17, h));
  c = mix(c, vec3<f32>(0.085, 0.145, 0.24), smoothstep(0.10, 0.5, h));
  let mu = dot(d, normalize(u.u_lightDir.xyz));
  let s = max(mu, 0.0);
  c = c + u.u_sunColor.xyz * vec3<f32>(1.0, 0.86, 0.68) * (pow(s, 8.0) * 0.14 + pow(s, 64.0) * 0.55 + pow(s, 600.0) * 2.2 + pow(s, 6000.0) * 14.0);

  // cloud deck (the original's PMREM captures the sky with uEnv = 1, uTime = 0)
  let cuv = d.xz / (h + 0.10) * vec2<f32>(0.62, 0.95);
  let q = cuv;
  let warp = skyFbm3(q * 0.45 + 7.1);
  let qq = q + (warp - 0.5) * 1.3;
  var dens = skyFbm5(qq);
  let ridg = 1.0 - abs(2.0 * skyFbm3(qq * 3.1 + 5.0) - 1.0);
  dens = dens * 0.86 + (ridg - 0.6) * 0.16 * smoothstep(0.03, 0.25, h);
  let big = skyN2(q * 0.19 + 3.7);
  let body = dens * 0.74 + big * 0.36;
  var cov = smoothstep(0.31, 0.50, body);
  let edge = mix(0.030, 0.285, pow(ts, 1.7));
  let rag = (skyN2(q * 0.9 + 11.0) - 0.5) * 0.16 + (dens - 0.5) * 0.10;
  let deck = smoothstep(edge - 0.035, edge + 0.11, h + rag * (0.35 + ts));
  cov = cov * deck;
  let hole = smoothstep(0.972, 0.9985, mu + (dens - 0.5) * 0.012);
  cov = cov * (1.0 - 0.93 * hole);
  let scud = smoothstep(0.55, 0.85, skyFbm3(q * vec2<f32>(0.55, 1.9) + 31.0)) * (1.0 - deck) * smoothstep(0.02, 0.10, h) * 0.55 * (1.0 - 0.8 * hole);
  let sd = normalize(u.u_lightDir.xz);
  let densS = skyFbm5(qq + sd * 0.22);
  let relief = clamp((dens - densS) * 4.5 + 0.5, 0.0, 1.0);
  let thick = smoothstep(0.40, 0.72, body);
  var cool = mix(vec3<f32>(0.155, 0.195, 0.255), vec3<f32>(0.030, 0.042, 0.064), thick);
  cool = cool * (0.55 + 0.9 * relief * relief);
  cool = cool + vec3<f32>(0.07, 0.10, 0.15) * pow(1.0 - thick, 3.0);
  let nearSun = pow(ts, 5.0) * exp(-max(h - edge, 0.0) * 4.5) * 0.9 + pow(s, 7.0) * 0.9;
  var warm = (u.u_envHorizon.xyz * vec3<f32>(1.30, 0.66, 0.40)) * nearSun * (0.05 + 2.2 * relief * relief * relief) * 1.15;
  let rim = cov * (1.0 - cov) * 4.0;
  warm = warm + u.u_sunColor.xyz * rim * pow(ts, 4.0) * (0.5 + 1.6 * pow(s, 6.0)) * (1.0 - 0.85 * hole);
  var cloudC = cool + warm;
  cloudC = mix(cloudC, hc * 0.55 + cloudC * 0.45, exp(-h * 11.0));
  c = mix(c, cloudC, cov * 0.985);
  let scudC = mix(vec3<f32>(0.10, 0.11, 0.14), u.u_envHorizon.xyz * 1.5, pow(ts, 3.0)) + u.u_sunColor.xyz * pow(s, 24.0) * 2.0;
  c = mix(c, scudC, scud);

  if (d.y < 0.0) {
    let t = clamp(-d.y * 5.0, 0.0, 1.0);
    let low = vec3<f32>(0.060, 0.064, 0.070) + u.u_envHorizon.xyz * 0.55 * pow(ts, 6.0) * exp(d.y * 7.0);
    let hcSun = hc + u.u_sunColor.xyz * pow(s, 48.0) * 1.5;
    c = mix(hcSun, low, smoothstep(0.0, 1.0, t));
  }
  // keep the PMREM free of fireflies (the original clamps the capture to 6.0)
  return min(c, vec3<f32>(6.0));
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
  return (1.0 / SL_PI) * a2 / (denom * denom);
}

fn V_GGX(dotNL: f32, dotNV: f32, alpha: f32) -> f32 {
  let GGXV = dotNL * sqrt(dotNV * dotNV * (1.0 - alpha * alpha) + alpha * alpha);
  let GGXL = dotNV * sqrt(dotNL * dotNL * (1.0 - alpha * alpha) + alpha * alpha);
  return 0.5 / (GGXV + GGXL);
}
`

function surfaceVertexWgsl(components: 0 | 3 | 4): string {
  const color = components !== 0
  const colorType = components === 4 ? 'vec4<f32>' : 'vec3<f32>'
  const inputs = color
    ? wgsl`  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(3) a_color: ${colorType}`
    : wgsl`  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>`
  const vColorOut = color ? wgsl`\n  @location(5) vColor: ${colorType},` : ''
  const vColorSet = color ? '  out.vColor = a_color;\n' : ''
  return wgsl`
struct SurfaceVaryings {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vNormal: vec3<f32>,
  @location(2) vUv: vec2<f32>,
  @location(3) vObjPos: vec3<f32>,
  @location(4) vObjNormal: vec3<f32>,${vColorOut}
};

@vertex
fn vertexMain(
${inputs}
) -> SurfaceVaryings {
  var out: SurfaceVaryings;
  let world = u.u_model * vec4<f32>(a_position, 1.0);
  out.vWorldPos = world.xyz;
  out.vNormal = mat3x3<f32>(u.u_model[0].xyz, u.u_model[1].xyz, u.u_model[2].xyz) * a_normal;
  out.vUv = a_uv;
  out.vObjPos = a_position;
  out.vObjNormal = a_normal;
${vColorSet}  out.position = u.u_viewProj * world;
  return out;
}
`
}

function surfaceFragmentWgsl(components: 0 | 3 | 4): string {
  const color = components !== 0
  const colorType = components === 4 ? 'vec4<f32>' : 'vec3<f32>'
  const vColorIn = color ? wgsl`\n  @location(5) vColor: ${colorType},` : ''
  const colorMultiply = color
    ? components === 4
      ? '  albedo = albedo * in.vColor.rgb;\n'
      : '  albedo = albedo * in.vColor;\n'
    : ''
  return wgsl`
struct SurfaceFragIn {
  @builtin(position) fragPos: vec4<f32>,
  @builtin(front_facing) frontFacing: bool,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vNormal: vec3<f32>,
  @location(2) vUv: vec2<f32>,
  @location(3) vObjPos: vec3<f32>,
  @location(4) vObjNormal: vec3<f32>,${vColorIn}
};

@fragment
fn fragmentMain(in: SurfaceFragIn) -> @location(0) vec4<f32> {
  var slTw = vec3<f32>(0.0);
  var slUx = vec2<f32>(0.0);
  var slUy = vec2<f32>(0.0);
  var slUz = vec2<f32>(0.0);
  var nTx = vec3<f32>(0.0);
  var nTy = vec3<f32>(0.0);
  var nTz = vec3<f32>(0.0);
  var uv = vec2<f32>(0.0);
  var tex = vec4<f32>(0.0);
  var orm = vec4<f32>(0.0);
  var mapN = vec3<f32>(0.0);
  if (u.u_triplanar.x > 0.5) {
    let on = normalize(in.vObjNormal);
    let w3 = pow(abs(on), vec3<f32>(6.0));
    slTw = w3 / (w3.x + w3.y + w3.z);
    let q = in.vObjPos / u.u_tile.x;
    slUx = q.zy;
    slUy = q.xz;
    slUz = q.xy;
    tex = textureSample(tAlbedo, s_tAlbedo, slUx) * slTw.x + textureSample(tAlbedo, s_tAlbedo, slUy) * slTw.y + textureSample(tAlbedo, s_tAlbedo, slUz) * slTw.z;
    orm = textureSample(tOrm, s_tOrm, slUx) * slTw.x + textureSample(tOrm, s_tOrm, slUy) * slTw.y + textureSample(tOrm, s_tOrm, slUz) * slTw.z;
    nTx = textureSample(tNormal, s_tNormal, slUx).xyz * 2.0 - 1.0;
    nTy = textureSample(tNormal, s_tNormal, slUy).xyz * 2.0 - 1.0;
    nTz = textureSample(tNormal, s_tNormal, slUz).xyz * 2.0 - 1.0;
    mapN = vec3<f32>(0.0, 0.0, 1.0);
    uv = slUx;
  } else {
    uv = in.vUv / u.u_tile.xy;
    tex = textureSample(tAlbedo, s_tAlbedo, uv);
    orm = textureSample(tOrm, s_tOrm, uv);
    mapN = textureSample(tNormal, s_tNormal, uv).xyz * 2.0 - 1.0;
  }
  // The bake writes sqrt(albedo) to keep 8 bits usable in the darks.
  var texColor = pow(max(tex.rgb, vec3<f32>(0.0)), vec3<f32>(2.0));
  var texAlpha = tex.a;

  var Nw = normalize(in.vNormal);
  if (!in.frontFacing) {
    Nw = -Nw;
  }
  var roughness = u.u_roughness.x * orm.g;
  var metalness = u.u_metalness.x * orm.b;

  var wetK = 0.0;
  var bead = 0.0;
  let up = smoothstep(0.15, 0.85, Nw.y);
  if (u.u_fx.x > 0.5) {
    let mp = in.vWorldPos * u.u_macro.z;
    let m1 = slN3(mp);
    let m2 = slN3(mp * 3.7 + 11.3);
    let m = m1 * 0.65 + m2 * 0.35 - 0.5;
    texColor = texColor * (1.0 + u.u_macro.x * m * 2.0);
    let gr = smoothstep(0.5, 0.85, m1 * 0.6 + m2 * 0.4 + (1.0 - orm.r) * 0.3) * u.u_macro.w;
    texColor = texColor * (1.0 - gr * 0.35);
    if (u.u_tintMode.x > 0.5 && u.u_tintMode.x < 1.5) {
      texAlpha = texAlpha * (1.0 - gr * 0.2);
    }

    roughness = roughness + u.u_macro.y * ((m2 - 0.5) * 1.4 + (m1 - 0.5) * 0.8);

    let expo = smoothstep(-0.4, -0.05, Nw.y);
    var streak = 0.0;
    if (u.u_triplanar.x < 0.5) {
      let sc = in.vWorldPos.x + in.vWorldPos.z;
      streak = slN3(vec3<f32>(sc * 9.0, in.vWorldPos.y * 0.55, sc * 0.7 + 3.0)) *
               slN3(vec3<f32>(sc * 29.0, in.vWorldPos.y * 1.1, 7.0));
      streak = smoothstep(0.12, 0.42, streak) * smoothstep(0.3, 0.7, slN3(vec3<f32>(sc * 1.1, in.vWorldPos.y * 0.25, 1.7)));
    }
    let w = u.u_wet.x * expo;
    wetK = w * mix(u.u_wetP.z * (0.55 + 0.9 * streak), 0.75 + 0.5 * m1, up);
    if (u.u_triplanar.x < 0.5) {
      let low = smoothstep(0.5, 0.0, in.vWorldPos.y) * (1.0 - up) * expo;
      wetK = wetK + w * low * 0.6;
      let lg = 1.0 - low * min(u.u_macro.w, 0.5) * 0.45;
      texColor = texColor * lg;
      if (u.u_tintMode.x > 0.5 && u.u_tintMode.x < 1.5) {
        texAlpha = texAlpha * lg;
      }
    }
    wetK = clamp(wetK, 0.0, 1.0);

    let bp = select(in.vWorldPos, in.vObjPos, u.u_triplanar.x > 0.5);
    let bf = clamp(1.0 - length(fwidth(bp)) * 120.0, 0.0, 1.0);
    if (u.u_wetP.w > 0.0 && bf > 0.0) {
      let b = slN3(bp * 170.0) * 0.6 + slN3(bp * 410.0 + 5.0) * 0.4;
      bead = smoothstep(0.6, 0.68, b) * u.u_wetP.w * w * bf * (0.4 + 0.6 * up + 0.5 * streak);
    }
  }

  let tint = u.u_tint.xyz;
  var albedo = vec3<f32>(0.0);
  if (u.u_tintMode.x > 0.5 && u.u_tintMode.x < 1.5) {
    albedo = texColor + tint * texAlpha;
  } else if (u.u_tintMode.x > 1.5 && u.u_tintMode.x < 2.5) {
    let l = clamp(dot(texColor, vec3<f32>(0.3333)) / 0.19, 0.55, 1.35);
    albedo = mix(texColor, tint * l, texAlpha * 0.96);
  } else {
    albedo = tint * texColor;
  }

  if (u.u_fx.x > 0.5) {
    let lum = dot(albedo, vec3<f32>(0.299, 0.587, 0.114));
    albedo = mix(vec3<f32>(lum), albedo, 1.0 + 0.25 * wetK * u.u_wetP.x * 2.0);
    albedo = albedo * (1.0 - u.u_wetP.x * wetK);
  }

${colorMultiply}  var N = normalize(in.vNormal);
  if (!in.frontFacing) {
    N = -N;
  }

  if (u.u_triplanar.x > 0.5) {
    let on = normalize(in.vObjNormal);
    let ns = u.u_normalScale.x;
    let nTxS = vec3<f32>(nTx.x * ns, nTx.y * ns, nTx.z);
    let nTyS = vec3<f32>(nTy.x * ns, nTy.y * ns, nTy.z);
    let nTzS = vec3<f32>(nTz.x * ns, nTz.y * ns, nTz.z);
    nTx = vec3<f32>(nTxS.x + on.z, nTxS.y + on.y, abs(nTxS.z) * on.x);
    nTy = vec3<f32>(nTyS.x + on.x, nTyS.y + on.z, abs(nTyS.z) * on.y);
    nTz = vec3<f32>(nTzS.x + on.x, nTzS.y + on.y, abs(nTzS.z) * on.z);
    let slNo = normalize(nTx.zyx * slTw.x + nTy.xzy * slTw.y + nTz.xyz * slTw.z);
    let m3 = mat3x3<f32>(u.u_model[0].xyz, u.u_model[1].xyz, u.u_model[2].xyz);
    let slA = normalize(m3 * vec3<f32>(1.0, 0.0, 0.0));
    let slB = normalize(m3 * vec3<f32>(0.0, 1.0, 0.0));
    let slC = cross(slA, slB);
    N = normalize(slA * slNo.x + slB * slNo.y + slC * slNo.z);
    if (!in.frontFacing) {
      N = -N;
    }
  } else {
    // WebGPU's dpdy points the opposite way to GL's dFdy (fragCoord.y runs
    // downward), so negate the y derivatives to match the GLSL tangent frame.
    let dp1 = dpdx(in.vWorldPos);
    let dp2 = -dpdy(in.vWorldPos);
    let du1 = dpdx(uv);
    let du2 = -dpdy(uv);
    var T = normalize(dp1 * du2.y - dp2 * du1.y + vec3<f32>(1e-6));
    let B = normalize(cross(N, T));
    T = cross(B, N);
    let scaled = mapN.xy * u.u_normalScale.x * (1.0 - 0.45 * wetK * up);
    N = normalize(T * scaled.x + B * scaled.y + N * mapN.z);
  }

  roughness = mix(roughness, roughness * u.u_wetP.y, wetK);
  roughness = mix(roughness, 0.05, bead);
  if (u.u_triplanar.x < 0.5) {
    let nl = length(mapN);
    roughness = sqrt(roughness * roughness + clamp(1.0 - nl, 0.0, 1.0) * 0.6);
  }
  roughness = clamp(roughness, 0.045, 1.0);
  metalness = clamp(metalness, 0.0, 1.0);

  // Sampled before the alpha-cut discard: WGSL requires derivative builtins
  // (sceneShadow uses dpdx/dpdy) in uniform control flow.
  let shadow = sceneShadowN(in.vWorldPos, N, in.fragPos.xy);

  if (u.u_alphaCut.x > 0.5) {
    let fw = fwidth(uv) * 512.0;
    let lod = log2(max(max(fw.x, fw.y), 1e-4));
    let thC = 0.5 * exp2(-clamp(lod - 1.0, 0.0, 4.0));
    let ign = fract(52.9829189 * fract(dot(in.fragPos.xy, vec2<f32>(0.06711056, 0.00583715))));
    let th = mix(thC, 0.05 + ign * 0.80, smoothstep(3.5, 5.5, lod));
    if (texAlpha <= th) {
      discard;
    }
    albedo = albedo * mix(1.0, 0.45, smoothstep(1.5, 4.5, lod));
  }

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
  let sun = (diffuseColor / SL_PI + spec) * u.u_sunColor.xyz * u.u_sunIntensity.x * ndl * shadow;

  // Environment: three's MeshStandardMaterial IBL (split-sum DFG + multiscatter).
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

  var color = sun + envDiffuse + envSpec + u.u_emissive.xyz;

  if (u.u_useFog.x > 0.5) {
    let dist = length(u.u_cameraPos.xyz - in.vWorldPos);
    let f = 1.0 - exp(-dist * u.u_fogDensity.x);
    color = mix(color, u.u_fogColor.xyz, clamp(f, 0.0, 1.0));
  }

  if (u.u_tonemap.x > 0.5) {
    color = aces(color * u.u_exposure.x);
    color = pow(color, vec3<f32>(1.0 / 2.2));
  } else if (u.u_srgbOut.x > 0.5) {
    color = pow(max(color, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2));
  }

  return vec4<f32>(max(color, vec3<f32>(0.0)), texAlpha);
}
`
}

/** WGSL vertex shader for base surfaces (WebGPU twin of {@link SURFACE_VERTEX}). */
export const SURFACE_VERTEX_WGSL = `${SURFACE_WGSL_FNS}${surfaceVertexWgsl(0)}`
/** WGSL fragment shader for base surfaces (WebGPU twin of {@link SURFACE_FRAGMENT}). */
export const SURFACE_FRAGMENT_WGSL = surfaceFragmentWgsl(0)
/** Combined WGSL module for the base surface material. */
export const SURFACE_WGSL = `${SURFACE_VERTEX_WGSL}${SURFACE_FRAGMENT_WGSL}`

/** WGSL vertex shader for vec3 vertex-coloured surfaces. */
export const SURFACE_VERTEX_COLOR_WGSL = `${SURFACE_WGSL_FNS}${surfaceVertexWgsl(3)}`
/** WGSL fragment shader for vec3 vertex-coloured surfaces. */
export const SURFACE_FRAGMENT_COLOR_WGSL = surfaceFragmentWgsl(3)
/** Combined WGSL module for vec3 vertex-coloured surfaces. */
export const SURFACE_WGSL_COLOR = `${SURFACE_VERTEX_COLOR_WGSL}${SURFACE_FRAGMENT_COLOR_WGSL}`

/** WGSL vertex shader for vec4 vertex-coloured surfaces. */
export const SURFACE_VERTEX_COLOR4_WGSL = `${SURFACE_WGSL_FNS}${surfaceVertexWgsl(4)}`
/** WGSL fragment shader for vec4 vertex-coloured surfaces. */
export const SURFACE_FRAGMENT_COLOR4_WGSL = surfaceFragmentWgsl(4)
/** Combined WGSL module for vec4 vertex-coloured surfaces. */
export const SURFACE_WGSL_COLOR4 = `${SURFACE_VERTEX_COLOR4_WGSL}${SURFACE_FRAGMENT_COLOR4_WGSL}`
