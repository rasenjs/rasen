import { glsl, wgsl } from '../tools/shader-tags.ts'
/**
 * Post-processing shaders — the original's `src/render/postprocessing.js`,
 * ported from three.js GLSL ES 1.00 (`varying` / `texture2D` / `gl_FragColor`)
 * to GLSL ES 3.00 (`in` / `texture` / `fragColor`).
 *
 * Every fragment shader is a fullscreen pass: the renderer supplies `vUv` and
 * the pass writes `fragColor`. The shared snippets (`COMMON_GLSL`,
 * `EXPOSURE_GLSL`, `SKY_NOISE_GLSL`, `SKY_COLOR_GLSL`) mirror the original's
 * `Js`, `Og`, `SKY_NOISE_GLSL` and `SKY_COLOR_GLSL`.
 */

const HEADER = glsl`#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 fragColor;
`

const COMMON_GLSL = glsl`
// Interleaved gradient noise: cheap per-pixel dither in [0, 1).
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
// 2D -> float hash (Dave Hoskins style) for grain and lens dirt.
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float luma(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
`

const EXPOSURE_GLSL = glsl`
uniform sampler2D tAdapt; uniform float uExposure, uKey, uMinE, uMaxE, uAuto;
float slExposure(){ float a = texture(tAdapt, vec2(0.5)).r; return uExposure * mix(1.0, clamp(pow(uKey / max(a, 1e-4), 0.85), uMinE, uMaxE), uAuto); }
`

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

/** Linear view-space depth at half resolution (the original's `depthhalf`). */
export const DEPTH_HALF_FRAGMENT = glsl`${HEADER}${COMMON_GLSL}
uniform sampler2D tDepth; uniform float uNear, uFar;
void main(){
  // exact texel fetch: sampling at a texel corner would pick rows unpredictably and band the AO on grazing floors
  ivec2 p = min(ivec2(gl_FragCoord.xy) * 2, textureSize(tDepth, 0) - 1);
  float d = texelFetch(tDepth, p, 0).r;
  float z = d < 0.05 ? 0.01 : (uNear * uFar) / (uFar - d * (uFar - uNear));
  fragColor = vec4(z, 0.0, 0.0, 1.0);
}
`

/** Screen-space ambient occlusion from the half-res depth (the original's `ao`). */
export const AO_FRAGMENT = glsl`${HEADER}${COMMON_GLSL}
uniform sampler2D tDepthHalf; uniform vec2 uTanHalf, uTexel; uniform float uRadius, uIntensity, uAspect;
vec3 vpos(vec2 uv, float z){ return vec3((uv * 2.0 - 1.0) * uTanHalf * z, -z); }
void main(){
  float z0 = texture(tDepthHalf, vUv).r;
  if (z0 < 0.05 || z0 > 140.0) { fragColor = vec4(1.0); return; }
  vec3 P = vpos(vUv, z0);
  vec2 ox = vec2(uTexel.x, 0.0), oy = vec2(0.0, uTexel.y);
  float zl = texture(tDepthHalf, vUv - ox).r, zr = texture(tDepthHalf, vUv + ox).r;
  float zd = texture(tDepthHalf, vUv - oy).r, zu = texture(tDepthHalf, vUv + oy).r;
  vec3 dx = abs(zl - z0) < abs(zr - z0) ? P - vpos(vUv - ox, zl) : vpos(vUv + ox, zr) - P;
  vec3 dy = abs(zd - z0) < abs(zu - z0) ? P - vpos(vUv - oy, zd) : vpos(vUv + oy, zu) - P;
  vec3 n = normalize(cross(dx, dy));
  float R = uRadius * (0.6 + 0.4 * clamp(z0 / 12.0, 0.0, 1.0));
  float rUv = clamp(R / (2.0 * z0 * uTanHalf.y), 3.0 * uTexel.y, 0.14);
  float R2 = R * R;
  float rot = ign(gl_FragCoord.xy) * 6.2831853;
  // Golden-angle spiral: sample directions with a per-pixel rotation.
  float sum = 0.0;
  for (int i = 0; i < AO_TAPS; i++) {
    float a = (float(i) + 0.5) / float(AO_TAPS);
    float th = a * 6.2831853 * 3.0 + rot;
    vec2 o = vec2(cos(th), sin(th)) * a * rUv; o.x /= uAspect;
    vec2 uv2 = vUv + o;
    float z2 = texture(tDepthHalf, uv2).r;
    vec3 v = vpos(uv2, z2) - P;
    float vv = dot(v, v), vn = dot(v, n);
    float f = max(R2 - vv, 0.0);
    sum += f * f * f * max((vn - (0.015 + 0.004 * z0)) / (vv + 0.004), 0.0);
  }
  float ao = max(0.0, 1.0 - uIntensity * sum * 5.0 / (R2 * R2 * R2 * float(AO_TAPS)));
  ao = mix(ao, 1.0, smoothstep(70.0, 140.0, z0));
  fragColor = vec4(ao, ao, ao, 1.0);
}
`

/** Volumetric light scattering (the original's `vol`). */
export const VOL_FRAGMENT = glsl`${HEADER}${COMMON_GLSL}
uniform sampler2D tDepthHalf, tShadow;
uniform mat4 uShadowMatrix, uCamWorld;
uniform vec3 uCamPos, uSunRad, uAmb;
uniform vec2 uTanHalf;
uniform float uHasShadow, uMaxDist, uSigma, uFarZ, uFarHaze, uFlicker, uBoxDust;
uniform vec3 uBoxMin, uBoxMax;
${SKY_COLOR_GLSL}
float shape(float h){ return 0.30 + 0.70 * exp(-max(h, 0.0) / 5.5); }
// Henyey-Greenstein phase function; g is the anisotropy (forward lobe).
float hg(float mu, float g){ float g2 = g * g; return (1.0 - g2) / (12.566371 * pow(max(1.0 + g2 - 2.0 * g * mu, 1e-4), 1.5)); }
float sunVis(vec3 p){
  // gfx shadow map: a DEPTH_COMPONENT24 texture sampled as .r, with a plain
  // light view-projection matrix (world -> light clip).
  vec4 sp = uShadowMatrix * vec4(p, 1.0);
  vec3 ndc = sp.xyz / sp.w;
  vec3 uvz = ndc * 0.5 + 0.5;
  if (uvz.x < 0.0 || uvz.x > 1.0 || uvz.y < 0.0 || uvz.y > 1.0 || uvz.z > 1.0 || uvz.z < 0.0) return 1.0;
  float d = texture(tShadow, uvz.xy).r;
  return step(uvz.z - 0.0006, d);
}
void main(){
  float z = texture(tDepthHalf, vUv).r;
  if (z < 0.05) { fragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec3 vd = vec3((vUv * 2.0 - 1.0) * uTanHalf, -1.0);
  float rl = length(vd);
  vec3 rd = normalize(mat3(uCamWorld) * vd);
  float dist = z * rl;
  bool isSky = z > uFarZ * 0.97;
  float maxD = min(dist, isSky ? uMaxDist * 0.55 : uMaxDist);
  float mu = dot(rd, uSunDir);
  // two-lobe phase: tight forward lobe for the gold glow toward the sun + a broad lobe so side-lit shafts stay visible
  float ph = min(hg(mu, 0.78) * 0.55 + hg(mu, 0.25) * 0.45, 1.15);
  float j = ign(gl_FragCoord.xy);
  vec3 acc = vec3(0.0); float T = 1.0; float tPrev = 0.0;
  for (int i = 0; i < VOL_STEPS; i++) {
    float f = (float(i) + 1.0) / float(VOL_STEPS);
    float t1 = maxD * f * (0.35 + 0.65 * f);              // denser sampling near the eye
    float ds = t1 - tPrev;
    vec3 p = uCamPos + rd * (tPrev + ds * j);
    float sh = uHasShadow > 0.5 ? sunVis(p) : 1.0;
    // dusty interior (the shed): thicker air so sun shafts through doors, louvres and roof holes read; less sky ambient
    vec3 bq = step(uBoxMin, p) * step(p, uBoxMax); float inb = bq.x * bq.y * bq.z;
    float ext = uSigma * shape(p.y) * (1.0 + uBoxDust * inb);
    float Ti = exp(-ext * ds);
    // art direction: beams near the eye read strongly (shafts between stacks), the far field stays a restrained veil
    float nearW = mix(2.3, 0.55, smoothstep(4.0, 85.0, tPrev + ds * j));
    vec3 src = uSunRad * (ph * sh * mix(nearW, 1.6, inb)) + uAmb * (0.40 + 0.60 * sh) * mix(1.0, 0.22, inb);
    acc += T * src * (1.0 - Ti);
    T *= Ti; tPrev = t1;
  }
  // analytic continuation for far geometry (ship, cranes, skyline): fades into the horizon colour of that direction
  if (!isSky && dist > uMaxDist) {
    float h1 = uCamPos.y + rd.y * uMaxDist, h2 = uCamPos.y + rd.y * dist;
    float tau = uSigma * uFarHaze * (dist - uMaxDist) * 0.5 * (shape(h1) + shape(h2));
    float Tf = exp(-tau);
    vec3 hc = horizonColor(rd) * 0.50 + uAmb * 0.6;
    acc += T * hc * (1.0 - Tf);
    T *= Tf;
  }
  fragColor = vec4(acc, T);
}
`

/** Depth-aware 7-tap blur shared by AO (`BLUR_TOL 0.04`) and volumetric (`0.30`). */
export const BLUR_FRAGMENT = glsl`${HEADER}${COMMON_GLSL}
uniform sampler2D tSrc, tDepthHalf; uniform vec2 uDir;
void main(){
  // Depth-aware 7-tap blur: weights fall off with depth difference so edges stay sharp.
  float z0 = texture(tDepthHalf, vUv).r;
  float zc = min(z0, 300.0);
  vec4 acc = vec4(0.0); float ws = 0.0;
  for (int i = -3; i <= 3; i++) {
    vec2 uv = vUv + uDir * float(i);
    float z = min(texture(tDepthHalf, uv).r, 300.0);
    float w = (1.0 - abs(float(i)) * 0.22) * max(0.0, 1.0 - abs(z - zc) / (BLUR_TOL * zc + 0.02));
    acc += texture(tSrc, uv) * w; ws += w;
  }
  fragColor = ws > 1e-4 ? acc / ws : texture(tSrc, vUv);
}
`

/** Composite scene colour + AO + volumetric with joint bilateral upsample. */
export const COMPOSITE_FRAGMENT = glsl`${HEADER}${COMMON_GLSL}
uniform sampler2D tColor, tDepth, tDepthHalf, tAO, tVol;
uniform vec2 uHalfRes; uniform float uNear, uFar, uAoOn, uVolOn, uAoStrength;
${EXPOSURE_GLSL}
void main(){
  vec3 col = max(texture(tColor, vUv).rgb, vec3(0.0));
  float d = texture(tDepth, vUv).r;
  if (d >= 0.05) {
    float z = (uNear * uFar) / (uFar - d * (uFar - uNear));
    // joint bilateral upsample of the half-res buffers
    vec2 hp = vUv * uHalfRes - 0.5; vec2 f = fract(hp); vec2 base = (floor(hp) + 0.5) / uHalfRes; vec2 tx = 1.0 / uHalfRes;
    float ao = 0.0; vec4 vol = vec4(0.0); float ws = 0.0;
    float zc = min(z, 300.0);
    for (int k = 0; k < 4; k++) {
      vec2 o = vec2(float(k & 1), float(k >> 1));
      vec2 uv = base + o * tx;
      float zh = min(texture(tDepthHalf, uv).r, 300.0);
      float w = (o.x > 0.5 ? f.x : 1.0 - f.x) * (o.y > 0.5 ? f.y : 1.0 - f.y);
      w *= 1.0 / (0.015 + abs(zh - zc) / zc) ;
      w = max(w, 1e-5);
      ao += texture(tAO, uv).r * w; vol += texture(tVol, uv) * w; ws += w;
    }
    ao /= ws; vol /= ws;
    if (uAoOn > 0.5 && d < 0.99999) {
      // occlusion belongs to ambient light: fade it out on brightly lit pixels so sunlit surfaces never get dirty halos
      float lit = smoothstep(0.16, 0.85, luma(col) * slExposure());
      float a = mix(1.0, ao, uAoStrength * (1.0 - 0.8 * lit));
      col *= mix(vec3(a), vec3(1.0), vec3(0.0, 0.03, 0.07));      // faintly cool occlusion
    }
    if (uVolOn > 0.5) col = col * vol.a + vol.rgb;
  }
  fragColor = vec4(col, 1.0);
}
`

/** Per-pixel motion blur from the previous view-projection. */
export const MOTION_FRAGMENT = glsl`${HEADER}${COMMON_GLSL}
uniform sampler2D tColor, tDepth; uniform mat4 uInvViewProj, uPrevViewProj; uniform float uShutter; uniform vec2 uRes;
void main(){
  vec4 c0 = texture(tColor, vUv);
  float d = texture(tDepth, vUv).r;
  if (d < 0.05) { fragColor = c0; return; }
  vec4 wp = uInvViewProj * vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); wp /= wp.w;
  vec4 pc = uPrevViewProj * wp;
  vec2 puv = pc.xy / max(pc.w, 1e-4) * 0.5 + 0.5;
  vec2 vel = (vUv - puv) * uShutter;
  float len = length(vel);
  if (pc.w <= 0.0 || len * uRes.y < 0.75) { fragColor = c0; return; }
  vel *= min(1.0, 0.018 / len);
  float j = ign(gl_FragCoord.xy) - 0.5;
  vec3 acc = c0.rgb; float ws = 1.0;
  for (int i = 0; i < 9; i++) {
    vec2 uv = vUv + vel * ((float(i) + 0.5 + j) / 9.0 - 0.5);
    float w = texture(tDepth, uv).r < 0.05 ? 0.0 : 1.0;
    acc += texture(tColor, uv).rgb * w; ws += w;
  }
  fragColor = vec4(acc / ws, 1.0);
}
`

/** 13-tap bloom downsample with a partial Karis average on the first level. */
export const DOWN_FRAGMENT = glsl`${HEADER}${COMMON_GLSL}
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uFirst;
vec3 s(vec2 o){ return min(max(texture(tSrc, vUv + o * uTexel).rgb, vec3(0.0)), vec3(400.0)); }
float kw(vec3 c){ return 1.0 / (1.0 + luma(c) * 0.08); }
void main(){
  // 13-tap pattern: 5 groups of 2x2 (corners/edges) around the centre.
  vec3 a = s(vec2(-2.0, 2.0)), b = s(vec2(0.0, 2.0)), c = s(vec2(2.0, 2.0));
  vec3 d = s(vec2(-2.0, 0.0)), e = s(vec2(0.0, 0.0)), f = s(vec2(2.0, 0.0));
  vec3 g = s(vec2(-2.0, -2.0)), h = s(vec2(0.0, -2.0)), i = s(vec2(2.0, -2.0));
  vec3 j = s(vec2(-1.0, 1.0)), k = s(vec2(1.0, 1.0)), l = s(vec2(-1.0, -1.0)), m = s(vec2(1.0, -1.0));
  vec3 col;
  if (uFirst > 0.5) {
    // partial Karis average on the first downsample: tames fireflies without killing the sun
    vec3 g0 = (a + b + d + e) * 0.25, g1 = (b + c + e + f) * 0.25, g2 = (d + e + g + h) * 0.25, g3 = (e + f + h + i) * 0.25, g4 = (j + k + l + m) * 0.25;
    float w0 = kw(g0) * 0.125, w1 = kw(g1) * 0.125, w2 = kw(g2) * 0.125, w3 = kw(g3) * 0.125, w4 = kw(g4) * 0.5;
    col = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4);
  } else {
    col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  }
  fragColor = vec4(col, 1.0);
}
`

/** 3x3 tent bloom upsample, mixed with the matching downsample level. */
export const UP_FRAGMENT = glsl`${HEADER}${COMMON_GLSL}
uniform sampler2D tLow, tHigh; uniform vec2 uTexel; uniform float uMix;
void main(){
  vec2 o = uTexel;
  vec3 t = texture(tLow, vUv).rgb * 4.0;
  t += (texture(tLow, vUv + vec2(o.x, 0.0)).rgb + texture(tLow, vUv - vec2(o.x, 0.0)).rgb + texture(tLow, vUv + vec2(0.0, o.y)).rgb + texture(tLow, vUv - vec2(0.0, o.y)).rgb) * 2.0;
  t += texture(tLow, vUv + o).rgb + texture(tLow, vUv - o).rgb + texture(tLow, vUv + vec2(o.x, -o.y)).rgb + texture(tLow, vUv + vec2(-o.x, o.y)).rgb;
  t *= 1.0 / 16.0;
  fragColor = vec4(mix(texture(tHigh, vUv).rgb, t, uMix), 1.0);
}
`

/** Anamorphic streak (two horizontal passes, thresholded then blurred). */
export const STREAK_FRAGMENT = glsl`${HEADER}${COMMON_GLSL}
uniform sampler2D tSrc; uniform vec2 uDir; uniform float uThreshold;
${EXPOSURE_GLSL}
void main(){
  float thr = uThreshold / max(slExposure(), 0.2);
  vec3 acc = vec3(0.0); float ws = 0.0;
  for (int i = -7; i <= 7; i++) {
    float x = float(i); float w = exp(-x * x / 18.0);
    vec3 c = texture(tSrc, vUv + uDir * x).rgb;
    c = max(c - vec3(thr), vec3(0.0));
    acc += c * w; ws += w;
  }
  fragColor = vec4(acc / ws, 1.0);
}
`

/** Auto exposure + sun visibility (1x1 ping-pong target). */
export const ADAPT_FRAGMENT = glsl`${HEADER}${COMMON_GLSL}
uniform sampler2D tPrev, tLum, tDepth; uniform vec2 uSunUv; uniform float uSunOn, uRate, uVisRate, uAspect;
void main(){
  float ls = 0.0, ws = 0.0;
  for (int y = 0; y < 5; y++) for (int x = 0; x < 7; x++) {
    vec2 uv = (vec2(float(x), float(y)) + 0.5) / vec2(7.0, 5.0);
    vec2 c = uv - 0.5;
    float w = 1.0 - 0.75 * smoothstep(0.1, 0.55, length(c));       // centre-weighted metering
    float l = luma(texture(tLum, uv).rgb);
    ls += log(max(l, 1e-4)) * w; ws += w;
  }
  float avg = clamp(exp(ls / ws), 0.002, 40.0);
  float vis = 0.0;
  for (int i = 0; i < 12; i++) {
    float r = sqrt((float(i) + 0.5) / 12.0) * 0.011; float th = float(i) * 2.39996323;
    vec2 uv = uSunUv + vec2(cos(th) / uAspect, sin(th)) * r;
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) vis += 1.0;
    else vis += step(0.99999, texture(tDepth, uv).r);
  }
  vis = vis / 12.0 * uSunOn;
  vec4 prev = texture(tPrev, vec2(0.5));
  float a = mix(prev.r, avg, uRate);
  if (!(a > 0.0) || a > 1e4) a = avg;                                 // NaN / first-frame guard
  float v = mix(prev.g, vis, uVisRate);
  if (!(v >= 0.0)) v = vis;
  fragColor = vec4(a, v, 0.0, 1.0);
}
`

/** Procedural lens-dirt texture (rendered once into a 512x288 target). */
export const DIRT_FRAGMENT = glsl`${HEADER}${COMMON_GLSL}${SKY_NOISE_GLSL}
uniform float uAspect;
void main(){
  vec2 p = vUv * vec2(uAspect, 1.0);
  float acc = 0.0;
  for (int i = 0; i < 70; i++) {
    float fi = float(i);
    vec2 c = vec2(hash12(vec2(fi, 1.7)), hash12(vec2(fi, 9.2))) * vec2(uAspect, 1.0);
    float sz = mix(0.012, 0.085, pow(hash12(vec2(fi, 4.4)), 3.0));
    float r = length(p - c) / sz;
    float disc = smoothstep(1.0, 0.86, r) * (0.35 + 0.65 * smoothstep(0.35, 0.98, r));
    acc += disc * mix(0.15, 0.7, hash12(vec2(fi, 6.1)));
  }
  float smudge = fbm5(vUv * vec2(5.0, 9.0) + 3.0) * fbm3(vUv * 2.3 + 9.0);
  float streaks = pow(n2(vec2(vUv.x * 90.0, vUv.y * 2.0)), 4.0) * 0.25;
  float v = acc * 0.55 + smudge * 0.9 + streaks;
  v *= 0.45 + 0.9 * smoothstep(0.15, 0.75, length(vUv - 0.5));
  fragColor = vec4(vec3(v) * vec3(1.0, 0.96, 0.9), 1.0);
}
`

/** Final grade: CA, bloom, dirt, streak, flare, exposure, ACES/AgX, grade, vignette, damage, fade, sRGB. */
export const GRADE_FRAGMENT = glsl`${HEADER}${COMMON_GLSL}
uniform sampler2D tScene, tBloom, tBlur, tStreak, tDirt;
${EXPOSURE_GLSL}
uniform vec3 uSunCol;
uniform vec2 uSunUv;
uniform float uTime, uAspect, uBloom, uDirt, uStreak, uFlare, uCA, uVignette;
uniform float uDamage, uLowHealth, uAds, uFlash, uFade, uSaturation, uSunOn, uThunder, uAgxMix;

// ---- AgX (Filament/Blender fit, as in three.js) ----
const mat3 SL_REC2020_TO_SRGB = mat3(vec3(1.6605, -0.1246, -0.0182), vec3(-0.5876, 1.1329, -0.1006), vec3(-0.0728, -0.0083, 1.1187));
const mat3 SL_SRGB_TO_REC2020 = mat3(vec3(0.6274, 0.0691, 0.0164), vec3(0.3293, 0.9195, 0.0880), vec3(0.0433, 0.0113, 0.8956));
vec3 slAgxContrast(vec3 x){ vec3 x2 = x * x; vec3 x4 = x2 * x2; return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232; }
vec3 slAgx(vec3 color){
  const mat3 inset = mat3(vec3(0.856627153315983, 0.137318972929847, 0.11189821299995), vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903), vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
  const mat3 outset = mat3(vec3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826), vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294), vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
  const float minEv = -12.47393, maxEv = 4.026069;
  color = inset * (SL_SRGB_TO_REC2020 * color);
  color = clamp((log2(max(color, 1e-10)) - minEv) / (maxEv - minEv), 0.0, 1.0);
  color = slAgxContrast(color);
  // "punchy"-style look: a little more contrast and chroma than the base AgX rendering
  float l = dot(color, vec3(0.2126, 0.7152, 0.0722));
  color = pow(max(color, vec3(0.0)), vec3(LOOK_POWER));
  color = l + (color - l) * LOOK_SAT;
  color = outset * color;
  color = pow(max(color, vec3(0.0)), vec3(2.2));
  return clamp(SL_REC2020_TO_SRGB * color, 0.0, 1.0);
}
vec3 slRRTODT(vec3 v){ vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
vec3 slAces(vec3 c){
  const mat3 inM = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
  const mat3 outM = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
  return clamp(outM * slRRTODT(inM * (c * 1.3)), 0.0, 1.0);
}
vec3 toSRGB(vec3 c){ return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c)); }

vec3 flare(vec2 uv, vec2 sun, float vis){
  vec2 asp = vec2(uAspect, 1.0);
  vec2 p = (uv - 0.5) * asp, s = (sun - 0.5) * asp;
  vec2 dv = p - s; float r = length(dv);
  vec3 c = vec3(0.0);
  // veiling glare + a few soft diffraction spikes
  float ang = atan(dv.y, dv.x);
  float spikes = pow(abs(cos(ang * 3.0 + 0.4)), 24.0) + 0.6 * pow(abs(cos(ang * 4.0 - 1.1)), 40.0);
  c += uSunCol * (0.020 / (r * r * 9.0 + 0.010) + 0.10 * exp(-r * 3.2));
  c += uSunCol * spikes * 0.30 * exp(-r * 5.5);
  // ghosts along the sun -> centre axis
  vec3 g = vec3(0.0);
  float k0 = length(p + s * 0.38);  g += vec3(0.30, 0.75, 0.55) * smoothstep(0.085, 0.06, k0) * 0.050;
  float k1 = length(p + s * 0.82);  g += vec3(0.85, 0.45, 0.25) * smoothstep(0.045, 0.030, k1) * 0.075;
  float k2 = length(p + s * 1.35);  g += vec3(0.35, 0.50, 0.95) * smoothstep(0.17, 0.12, k2) * (0.4 + 0.6 * smoothstep(0.05, 0.16, k2)) * 0.040;
  float k3 = length(p - s * 0.45);  g += vec3(0.80, 0.70, 0.35) * smoothstep(0.030, 0.018, k3) * 0.060;
  // halo ring opposite the sun
  float hr = length(p + s * 0.15);
  g += vec3(0.45, 0.55, 0.85) * exp(-pow((hr - 0.52) * 16.0, 2.0)) * 0.035 * smoothstep(0.1, 0.5, length(s));
  c += g * uSunCol * 2.4;
  return c * vis;
}

void main(){
  vec2 c = vUv - 0.5;
  float r2 = dot(c * vec2(uAspect, 1.0), c * vec2(uAspect, 1.0)) / (0.25 * (uAspect * uAspect + 1.0));   // 0 centre .. 1 corner
  vec4 ad = texture(tAdapt, vec2(0.5));
  // radial chromatic aberration (tiny; grows a little when hurt)
  vec2 off = c * r2 * (uCA + uDamage * 0.006);
  vec3 col = vec3(texture(tScene, vUv + off).r, texture(tScene, vUv).g, texture(tScene, vUv - off).b);
  // ADS: soften the periphery
  vec3 soft = texture(tBlur, vUv).rgb;
  col = mix(col, soft, uAds * 0.75 * smoothstep(0.22, 0.85, r2));
  // bloom (energy conserving mix), lens dirt, anamorphic streak
  vec3 bloom = texture(tBloom, vUv).rgb;
  vec3 dirt = texture(tDirt, vUv).rgb;
  col = mix(col, bloom, uBloom);
  col += bloom * dirt * uDirt;
  col += texture(tStreak, vUv).rgb * vec3(0.45, 0.62, 1.0) * uStreak;
  // sun glare + flare (occlusion-tested)
  float vis = ad.g * uSunOn;
  if (vis > 0.002) { vec3 fl = flare(vUv, uSunUv, vis) * uFlare; col += fl * (1.0 + dirt * 1.5); }
  // exposure: manual * eye adaptation
  col *= slExposure();
  col += vec3(1.0, 0.97, 0.9) * uFlash * 2.5;
  // filmic curve: ACES (Hill fit) for punch and burning oranges, pulled toward AgX so highlights roll off to white
  col = mix(slAces(col), slAgx(col), uAgxMix);

  // ---- grade (display-linear) ----
  float l = luma(col);
  // split tone: teal shadows, warm highlights
  vec3 sh = vec3(0.80, 1.01, 1.13), hi = vec3(1.07, 1.0, 0.90);
  col *= mix(sh, hi, smoothstep(0.03, 0.55, l));
  // gentle S-curve
  col = mix(col, col * col * (3.0 - 2.0 * col), 0.22);
  // lifted, slightly teal blacks
  col = col * 0.988 + vec3(0.006, 0.0085, 0.011);
  // saturation (gameplay driven)
  float sat = uSaturation * (1.0 - 0.65 * uLowHealth) * (1.0 - 0.5 * uDamage);
  l = luma(col);
  col = mix(vec3(l), col, sat);
  // vignette: base + low health + ADS tightening
  float vig = uVignette + uLowHealth * 0.55 + uAds * 0.22;
  float vr = smoothstep(0.15 - uAds * 0.08, 1.05, r2);
  col *= 1.0 - vig * vr * vr * (3.0 - 2.0 * vr) ;
  // damage: red-edged pulse
  float edge = smoothstep(0.18, 1.0, r2);
  col = mix(col, vec3(0.55, 0.02, 0.01) * (0.35 + l), clamp(uDamage * edge * 0.85 + uLowHealth * edge * edge * 0.25 * (0.75 + 0.25 * sin(uTime * 5.0)), 0.0, 1.0));
  col *= 1.0 - uFade;
  col = toSRGB(clamp(col, 0.0, 1.0));
  fragColor = vec4(col, dot(col, vec3(0.299, 0.587, 0.114)));
}
`

/** Final pass: FXAA + light unsharp mask + film grain + dither. */
export const FINAL_FRAGMENT = glsl`${HEADER}${COMMON_GLSL}
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uTime, uGrain, uSharpen, uFxaa;
void main(){
  vec4 M = texture(tSrc, vUv);
  vec3 col = M.rgb;
  vec4 NW = texture(tSrc, vUv + vec2(-1.0, -1.0) * uTexel), NE = texture(tSrc, vUv + vec2(1.0, -1.0) * uTexel);
  vec4 SW = texture(tSrc, vUv + vec2(-1.0, 1.0) * uTexel), SE = texture(tSrc, vUv + vec2(1.0, 1.0) * uTexel);
  float lMin = min(M.a, min(min(NW.a, NE.a), min(SW.a, SE.a)));
  float lMax = max(M.a, max(max(NW.a, NE.a), max(SW.a, SE.a)));
  float contrast = lMax - lMin;
  if (uFxaa > 0.5 && contrast > max(0.0312, lMax * 0.10)) {
    vec2 dir = vec2(-((NW.a + NE.a) - (SW.a + SE.a)), (NW.a + SW.a) - (NE.a + SE.a));
    float dirReduce = max((NW.a + NE.a + SW.a + SE.a) * 0.03125, 0.0078125);
    float rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
    dir = clamp(dir * rcp, vec2(-8.0), vec2(8.0)) * uTexel;
    vec4 A = 0.5 * (texture(tSrc, vUv + dir * (1.0 / 3.0 - 0.5)) + texture(tSrc, vUv + dir * (2.0 / 3.0 - 0.5)));
    vec4 B = A * 0.5 + 0.25 * (texture(tSrc, vUv - dir * 0.5) + texture(tSrc, vUv + dir * 0.5));
    col = (B.a < lMin || B.a > lMax) ? A.rgb : B.rgb;
  }
  // light unsharp mask, backed off on strong edges (those belong to FXAA)
  vec3 blur = (NW.rgb + NE.rgb + SW.rgb + SE.rgb) * 0.25;
  col += (M.rgb - blur) * uSharpen * (1.0 - smoothstep(0.04, 0.22, contrast));
  // animated, luminance-weighted film grain
  vec2 seed = gl_FragCoord.xy + fract(uTime * vec2(7.31, 3.17)) * vec2(311.7, 173.3);
  float g = hash12(seed) + hash12(seed + 57.3) - 1.0;
  float l = dot(col, vec3(0.299, 0.587, 0.114));
  col += g * uGrain * mix(1.0, 0.30, smoothstep(0.25, 0.9, l)) * (0.35 + 0.65 * smoothstep(0.0, 0.08, l));
  // dither against banding in the sky gradients
  col += (hash12(gl_FragCoord.xy * 1.37 + 11.0) + hash12(gl_FragCoord.xy * 0.71 + 3.0) - 1.0) / 255.0;
  fragColor = vec4(col, 1.0);
}
`

// ---------------------------------------------------------------------------
// WGSL twins (WebGPU path). Coordinates follow the GLSL convention: `flipUv`
// converts bottom-origin GL uv to top-origin WebGPU uv at each sample.
// ---------------------------------------------------------------------------

const WGSL_COMMON = wgsl`
fn luma(c: vec3<f32>) -> f32 { return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)); }
fn ign(p: vec2<f32>) -> f32 { return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715)))); }
fn hash12(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 += vec3<f32>(dot(p3, vec3<f32>(p3.y, p3.z, p3.x) + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}
fn flipUv(c: vec2<f32>) -> vec2<f32> { return vec2<f32>(c.x, 1.0 - c.y); }
`

const WGSL_VERTEX = wgsl`
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  return vec4<f32>(p[i], 0.0, 1.0);
}
`

/** WGSL twin of {@link DEPTH_HALF_FRAGMENT}. */
export const DEPTH_HALF_WGSL = wgsl`
struct Uniforms {
  uNear: f32,
  uFar: f32,
};
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var tDepth: texture_depth_2d;
@group(0) @binding(2) var sDepth: sampler;
${WGSL_VERTEX}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let dims = vec2<i32>(textureDimensions(tDepth));
  let p = min(vec2<i32>(pos.xy) * 2, dims - vec2<i32>(1, 1));
  let d = textureLoad(tDepth, p, 0);
  let z = select((u.uNear * u.uFar) / (u.uFar - d * (u.uFar - u.uNear)), 0.01, d < 0.05);
  return vec4<f32>(z, 0.0, 0.0, 1.0);
}
`

/** WGSL twin of {@link AO_FRAGMENT}. */
export const AO_WGSL = wgsl`
struct Uniforms {
  uTanHalf: vec2<f32>,
  uTexel: vec2<f32>,
  uRadius: f32,
  uIntensity: f32,
  uAspect: f32,
};
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var tDepthHalf: texture_2d<f32>;
@group(0) @binding(2) var sDepthHalf: sampler;
${WGSL_COMMON}
${WGSL_VERTEX}
fn vpos(uv: vec2<f32>, z: f32) -> vec3<f32> {
  return vec3<f32>((uv * 2.0 - vec2<f32>(1.0)) * u.uTanHalf * z, -z);
}
fn sampleZ(coord: vec2<f32>) -> f32 {
  return textureSampleLevel(tDepthHalf, sDepthHalf, flipUv(coord), 0.0).r;
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let vUv = flipUv(pos.xy * u.uTexel);
  let z0 = sampleZ(vUv);
  if (z0 < 0.05 || z0 > 140.0) { return vec4<f32>(1.0); }
  let P = vpos(vUv, z0);
  let ox = vec2<f32>(u.uTexel.x, 0.0);
  let oy = vec2<f32>(0.0, u.uTexel.y);
  let zl = sampleZ(vUv - ox);
  let zr = sampleZ(vUv + ox);
  let zd = sampleZ(vUv - oy);
  let zu = sampleZ(vUv + oy);
  let dx = select(vpos(vUv + ox, zr) - P, P - vpos(vUv - ox, zl), abs(zl - z0) < abs(zr - z0));
  let dy = select(vpos(vUv + oy, zu) - P, P - vpos(vUv - oy, zd), abs(zd - z0) < abs(zu - z0));
  let n = normalize(cross(dx, dy));
  let R = u.uRadius * (0.6 + 0.4 * clamp(z0 / 12.0, 0.0, 1.0));
  let rUv = clamp(R / (2.0 * z0 * u.uTanHalf.y), 3.0 * u.uTexel.y, 0.14);
  let R2 = R * R;
  let rot = ign(pos.xy) * 6.2831853;
  var sum = 0.0;
  for (var i = 0; i < AO_TAPS; i = i + 1) {
    let a = (f32(i) + 0.5) / f32(AO_TAPS);
    let th = a * 6.2831853 * 3.0 + rot;
    var o = vec2<f32>(cos(th), sin(th)) * a * rUv;
    o.x /= u.uAspect;
    let uv2 = vUv + o;
    let z2 = sampleZ(uv2);
    let v = vpos(uv2, z2) - P;
    let vv = dot(v, v);
    let vn = dot(v, n);
    let f = max(R2 - vv, 0.0);
    sum += f * f * f * max((vn - (0.015 + 0.004 * z0)) / (vv + 0.004), 0.0);
  }
  var ao = max(0.0, 1.0 - u.uIntensity * sum * 5.0 / (R2 * R2 * R2 * f32(AO_TAPS)));
  ao = mix(ao, 1.0, smoothstep(70.0, 140.0, z0));
  return vec4<f32>(ao, ao, ao, 1.0);
}
`

/** WGSL twin of {@link VOL_FRAGMENT}. */
export const VOL_WGSL = wgsl`
struct Uniforms {
  uShadowMatrix: mat4x4<f32>,
  uCamWorld: mat4x4<f32>,
  uCamPos: vec3<f32>,
  uSunRad: vec3<f32>,
  uAmb: vec3<f32>,
  uTanHalf: vec2<f32>,
  uHasShadow: f32,
  uMaxDist: f32,
  uSigma: f32,
  uFarZ: f32,
  uFarHaze: f32,
  uFlicker: f32,
  uBoxDust: f32,
  uBoxMin: vec3<f32>,
  uBoxMax: vec3<f32>,
  uSunDir: vec3<f32>,
  uZen: vec3<f32>,
  uHor: vec3<f32>,
  uHorAway: vec3<f32>,
  uSunCol: vec3<f32>,
};
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var tDepthHalf: texture_2d<f32>;
@group(0) @binding(2) var sDepthHalf: sampler;
@group(0) @binding(3) var tShadow: texture_2d<f32>;
@group(0) @binding(4) var sShadow: sampler;
${WGSL_COMMON}
${WGSL_VERTEX}
fn shape(h: f32) -> f32 { return 0.30 + 0.70 * exp(-max(h, 0.0) / 5.5); }
fn hg(mu: f32, g: f32) -> f32 {
  let g2 = g * g;
  return (1.0 - g2) / (12.566371 * pow(max(1.0 + g2 - 2.0 * g * mu, 1e-4), 1.5));
}
fn skyToSun(d: vec3<f32>) -> f32 {
  return clamp(dot(normalize(d.xz + vec2<f32>(1e-5)), normalize(u.uSunDir.xz)) * 0.5 + 0.5, 0.0, 1.0);
}
fn horizonColor(d: vec3<f32>) -> vec3<f32> {
  let ts = skyToSun(d);
  var c = mix(u.uHorAway, u.uHorAway * 1.25 + vec3<f32>(0.05, 0.03, 0.02), smoothstep(0.2, 0.75, ts));
  c = mix(c, u.uHor * vec3<f32>(1.9, 1.55, 1.2), pow(ts, 6.0));
  c = mix(c, vec3<f32>(1.0, 0.60, 0.24) * 3.4, pow(ts, 34.0));
  return c;
}
fn sunVis(p: vec3<f32>) -> f32 {
  let sp = u.uShadowMatrix * vec4<f32>(p, 1.0);
  let ndc = sp.xyz / sp.w;
  let uvz = ndc * 0.5 + vec3<f32>(0.5);
  if (uvz.x < 0.0 || uvz.x > 1.0 || uvz.y < 0.0 || uvz.y > 1.0 || uvz.z > 1.0 || uvz.z < 0.0) { return 1.0; }
  let d = textureSampleLevel(tShadow, sShadow, uvz.xy, 0.0).r;
  return step(uvz.z - 0.0006, d);
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let dims = vec2<f32>(textureDimensions(tDepthHalf));
  let uv = pos.xy / dims;
  let vUv = flipUv(uv);
  let z = textureSampleLevel(tDepthHalf, sDepthHalf, uv, 0.0).r;
  if (z < 0.05) { return vec4<f32>(0.0, 0.0, 0.0, 1.0); }
  let vd = vec3<f32>((vUv * 2.0 - vec2<f32>(1.0)) * u.uTanHalf, -1.0);
  let rl = length(vd);
  let rd = normalize((u.uCamWorld * vec4<f32>(vd, 0.0)).xyz);
  let dist = z * rl;
  let isSky = z > u.uFarZ * 0.97;
  let maxD = min(dist, select(u.uMaxDist, u.uMaxDist * 0.55, isSky));
  let mu = dot(rd, u.uSunDir);
  let ph = min(hg(mu, 0.78) * 0.55 + hg(mu, 0.25) * 0.45, 1.15);
  let j = ign(pos.xy);
  var acc = vec3<f32>(0.0);
  var T = 1.0;
  var tPrev = 0.0;
  for (var i = 0; i < VOL_STEPS; i = i + 1) {
    let f = (f32(i) + 1.0) / f32(VOL_STEPS);
    let t1 = maxD * f * (0.35 + 0.65 * f);
    let ds = t1 - tPrev;
    let p = u.uCamPos + rd * (tPrev + ds * j);
    let sh = select(1.0, sunVis(p), u.uHasShadow > 0.5);
    let bq = step(u.uBoxMin, p) * step(p, u.uBoxMax);
    let inb = bq.x * bq.y * bq.z;
    let ext = u.uSigma * shape(p.y) * (1.0 + u.uBoxDust * inb);
    let Ti = exp(-ext * ds);
    let nearW = mix(2.3, 0.55, smoothstep(4.0, 85.0, tPrev + ds * j));
    let src = u.uSunRad * (ph * sh * mix(nearW, 1.6, inb)) + u.uAmb * (0.40 + 0.60 * sh) * mix(1.0, 0.22, inb);
    acc += T * src * (1.0 - Ti);
    T *= Ti;
    tPrev = t1;
  }
  if (!isSky && dist > u.uMaxDist) {
    let h1 = u.uCamPos.y + rd.y * u.uMaxDist;
    let h2 = u.uCamPos.y + rd.y * dist;
    let tau = u.uSigma * u.uFarHaze * (dist - u.uMaxDist) * 0.5 * (shape(h1) + shape(h2));
    let Tf = exp(-tau);
    let hc = horizonColor(rd) * 0.50 + u.uAmb * 0.6;
    acc += T * hc * (1.0 - Tf);
    T *= Tf;
  }
  return vec4<f32>(acc, T);
}
`

/** WGSL twin of {@link BLUR_FRAGMENT}. */
export const BLUR_WGSL = wgsl`
struct Uniforms {
  uDir: vec2<f32>,
};
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var tSrc: texture_2d<f32>;
@group(0) @binding(2) var sSrc: sampler;
@group(0) @binding(3) var tDepthHalf: texture_2d<f32>;
@group(0) @binding(4) var sDepthHalf: sampler;
${WGSL_COMMON}
${WGSL_VERTEX}
fn sampleSrc(coord: vec2<f32>) -> vec4<f32> {
  return textureSampleLevel(tSrc, sSrc, flipUv(coord), 0.0);
}
fn sampleZ(coord: vec2<f32>) -> f32 {
  return textureSampleLevel(tDepthHalf, sDepthHalf, flipUv(coord), 0.0).r;
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let dims = vec2<f32>(textureDimensions(tSrc));
  let vUv = flipUv(pos.xy / dims);
  let z0 = sampleZ(vUv);
  let zc = min(z0, 300.0);
  var acc = vec4<f32>(0.0);
  var ws = 0.0;
  for (var i = -3; i <= 3; i = i + 1) {
    let uv = vUv + u.uDir * f32(i);
    let z = min(sampleZ(uv), 300.0);
    let w = (1.0 - abs(f32(i)) * 0.22) * max(0.0, 1.0 - abs(z - zc) / (BLUR_TOL * zc + 0.02));
    acc += sampleSrc(uv) * w;
    ws += w;
  }
  return select(sampleSrc(vUv), acc / ws, ws > 1e-4);
}
`

/** WGSL twin of {@link COMPOSITE_FRAGMENT}. */
export const COMPOSITE_WGSL = wgsl`
struct Uniforms {
  uHalfRes: vec2<f32>,
  uNear: f32,
  uFar: f32,
  uAoOn: f32,
  uVolOn: f32,
  uAoStrength: f32,
  uExposure: f32,
  uKey: f32,
  uMinE: f32,
  uMaxE: f32,
  uAuto: f32,
};
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var tColor: texture_2d<f32>;
@group(0) @binding(2) var sColor: sampler;
@group(0) @binding(3) var tDepth: texture_depth_2d;
@group(0) @binding(4) var sDepth: sampler;
@group(0) @binding(5) var tDepthHalf: texture_2d<f32>;
@group(0) @binding(6) var sDepthHalf: sampler;
@group(0) @binding(7) var tAO: texture_2d<f32>;
@group(0) @binding(8) var sAO: sampler;
@group(0) @binding(9) var tVol: texture_2d<f32>;
@group(0) @binding(10) var sVol: sampler;
@group(0) @binding(11) var tAdapt: texture_2d<f32>;
@group(0) @binding(12) var sAdapt: sampler;
${WGSL_COMMON}
${WGSL_VERTEX}
fn sampleColor(coord: vec2<f32>) -> vec4<f32> {
  return textureSampleLevel(tColor, sColor, flipUv(coord), 0.0);
}
fn sampleDepth(coord: vec2<f32>) -> f32 {
  return textureSampleLevel(tDepth, sDepth, flipUv(coord), 0);
}
fn slExposure() -> f32 {
  let a = textureSampleLevel(tAdapt, sAdapt, vec2<f32>(0.5), 0.0).r;
  return u.uExposure * mix(1.0, clamp(pow(u.uKey / max(a, 1e-4), 0.85), u.uMinE, u.uMaxE), u.uAuto);
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let vUv = flipUv(pos.xy / vec2<f32>(textureDimensions(tColor)));
  var col = max(sampleColor(vUv).rgb, vec3<f32>(0.0));
  let d = sampleDepth(vUv);
  if (d >= 0.05) {
    let z = (u.uNear * u.uFar) / (u.uFar - d * (u.uFar - u.uNear));
    let hp = vUv * u.uHalfRes - vec2<f32>(0.5);
    let f = fract(hp);
    let base = (floor(hp) + vec2<f32>(0.5)) / u.uHalfRes;
    let tx = vec2<f32>(1.0) / u.uHalfRes;
    var ao = 0.0;
    var vol = vec4<f32>(0.0);
    var ws = 0.0;
    let zc = min(z, 300.0);
    for (var k = 0; k < 4; k = k + 1) {
      let o = vec2<f32>(f32(k & 1), f32(k >> 1));
      let uv = base + o * tx;
      let zh = min(textureSampleLevel(tDepthHalf, sDepthHalf, flipUv(uv), 0.0).r, 300.0);
      let wx = select(1.0 - f.x, f.x, o.x > 0.5);
      let wy = select(1.0 - f.y, f.y, o.y > 0.5);
      var w = wx * wy;
      w *= 1.0 / (0.015 + abs(zh - zc) / zc);
      w = max(w, 1e-5);
      ao += textureSampleLevel(tAO, sAO, flipUv(uv), 0.0).r * w;
      vol += textureSampleLevel(tVol, sVol, flipUv(uv), 0.0) * w;
      ws += w;
    }
    ao /= ws;
    vol /= ws;
    if (u.uAoOn > 0.5 && d < 0.99999) {
      let lit = smoothstep(0.16, 0.85, luma(col) * slExposure());
      let a = mix(1.0, ao, u.uAoStrength * (1.0 - 0.8 * lit));
      col *= mix(vec3<f32>(a), vec3<f32>(1.0), vec3<f32>(0.0, 0.03, 0.07));
    }
    if (u.uVolOn > 0.5) { col = col * vol.a + vol.rgb; }
  }
  return vec4<f32>(col, 1.0);
}
`

/** WGSL twin of {@link MOTION_FRAGMENT}. */
export const MOTION_WGSL = wgsl`
struct Uniforms {
  uInvViewProj: mat4x4<f32>,
  uPrevViewProj: mat4x4<f32>,
  uShutter: f32,
  uRes: vec2<f32>,
};
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var tColor: texture_2d<f32>;
@group(0) @binding(2) var sColor: sampler;
@group(0) @binding(3) var tDepth: texture_depth_2d;
@group(0) @binding(4) var sDepth: sampler;
${WGSL_COMMON}
${WGSL_VERTEX}
fn sampleColor(coord: vec2<f32>) -> vec4<f32> {
  return textureSampleLevel(tColor, sColor, flipUv(coord), 0.0);
}
fn sampleDepth(coord: vec2<f32>) -> f32 {
  return textureSampleLevel(tDepth, sDepth, flipUv(coord), 0);
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let vUv = flipUv(pos.xy / vec2<f32>(textureDimensions(tColor)));
  let c0 = sampleColor(vUv);
  let d = sampleDepth(vUv);
  if (d < 0.05) { return c0; }
  var wp = u.uInvViewProj * vec4<f32>(vUv * 2.0 - vec2<f32>(1.0), d * 2.0 - 1.0, 1.0);
  wp /= wp.w;
  let pc = u.uPrevViewProj * wp;
  let puv = pc.xy / max(pc.w, 1e-4) * 0.5 + vec2<f32>(0.5);
  var vel = (vUv - puv) * u.uShutter;
  let len = length(vel);
  if (pc.w <= 0.0 || len * u.uRes.y < 0.75) { return c0; }
  vel *= min(1.0, 0.018 / len);
  let j = ign(pos.xy) - 0.5;
  var acc = c0.rgb;
  var ws = 1.0;
  for (var i = 0; i < 9; i = i + 1) {
    let uv = vUv + vel * ((f32(i) + 0.5 + j) / 9.0 - 0.5);
    let w = select(0.0, 1.0, sampleDepth(uv) >= 0.05);
    acc += sampleColor(uv).rgb * w;
    ws += w;
  }
  return vec4<f32>(acc / ws, 1.0);
}
`

/** WGSL twin of {@link DOWN_FRAGMENT}. */
export const DOWN_WGSL = wgsl`
struct Uniforms {
  uTexel: vec2<f32>,
  uFirst: f32,
};
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var tSrc: texture_2d<f32>;
@group(0) @binding(2) var sSrc: sampler;
${WGSL_COMMON}
${WGSL_VERTEX}
fn tap(vUv: vec2<f32>, o: vec2<f32>) -> vec3<f32> {
  let c = textureSampleLevel(tSrc, sSrc, flipUv(vUv + o * u.uTexel), 0.0).rgb;
  return min(max(c, vec3<f32>(0.0)), vec3<f32>(400.0));
}
fn kw(c: vec3<f32>) -> f32 { return 1.0 / (1.0 + luma(c) * 0.08); }
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let srcDims = vec2<f32>(textureDimensions(tSrc));
  let firstDims = ceil(srcDims * 0.5);
  let nextDims = max(vec2<f32>(2.0), floor(srcDims * 0.5));
  let targetDims = select(nextDims, firstDims, u.uFirst > 0.5);
  let vUv = flipUv(pos.xy / targetDims);
  let a = tap(vUv, vec2<f32>(-2.0, 2.0));
  let b = tap(vUv, vec2<f32>(0.0, 2.0));
  let c = tap(vUv, vec2<f32>(2.0, 2.0));
  let d = tap(vUv, vec2<f32>(-2.0, 0.0));
  let e = tap(vUv, vec2<f32>(0.0, 0.0));
  let f = tap(vUv, vec2<f32>(2.0, 0.0));
  let g = tap(vUv, vec2<f32>(-2.0, -2.0));
  let h = tap(vUv, vec2<f32>(0.0, -2.0));
  let i = tap(vUv, vec2<f32>(2.0, -2.0));
  let j = tap(vUv, vec2<f32>(-1.0, 1.0));
  let k = tap(vUv, vec2<f32>(1.0, 1.0));
  let l = tap(vUv, vec2<f32>(-1.0, -1.0));
  let m = tap(vUv, vec2<f32>(1.0, -1.0));
  var col = vec3<f32>(0.0);
  if (u.uFirst > 0.5) {
    let g0 = (a + b + d + e) * 0.25;
    let g1 = (b + c + e + f) * 0.25;
    let g2 = (d + e + g + h) * 0.25;
    let g3 = (e + f + h + i) * 0.25;
    let g4 = (j + k + l + m) * 0.25;
    let w0 = kw(g0) * 0.125;
    let w1 = kw(g1) * 0.125;
    let w2 = kw(g2) * 0.125;
    let w3 = kw(g3) * 0.125;
    let w4 = kw(g4) * 0.5;
    col = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4);
  } else {
    col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  }
  return vec4<f32>(col, 1.0);
}
`

/** WGSL twin of {@link UP_FRAGMENT}. */
export const UP_WGSL = wgsl`
struct Uniforms {
  uTexel: vec2<f32>,
  uMix: f32,
};
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var tLow: texture_2d<f32>;
@group(0) @binding(2) var sLow: sampler;
@group(0) @binding(3) var tHigh: texture_2d<f32>;
@group(0) @binding(4) var sHigh: sampler;
${WGSL_COMMON}
${WGSL_VERTEX}
fn sampleLow(coord: vec2<f32>) -> vec4<f32> {
  return textureSampleLevel(tLow, sLow, flipUv(coord), 0.0);
}
fn sampleHigh(coord: vec2<f32>) -> vec4<f32> {
  return textureSampleLevel(tHigh, sHigh, flipUv(coord), 0.0);
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let vUv = flipUv(pos.xy / vec2<f32>(textureDimensions(tHigh)));
  let o = u.uTexel;
  var t = sampleLow(vUv).rgb * 4.0;
  t += (
    sampleLow(vUv + vec2<f32>(o.x, 0.0)).rgb +
    sampleLow(vUv - vec2<f32>(o.x, 0.0)).rgb +
    sampleLow(vUv + vec2<f32>(0.0, o.y)).rgb +
    sampleLow(vUv - vec2<f32>(0.0, o.y)).rgb
  ) * 2.0;
  t += sampleLow(vUv + o).rgb + sampleLow(vUv - o).rgb +
    sampleLow(vUv + vec2<f32>(o.x, -o.y)).rgb + sampleLow(vUv + vec2<f32>(-o.x, o.y)).rgb;
  t *= 1.0 / 16.0;
  return vec4<f32>(mix(sampleHigh(vUv).rgb, t, u.uMix), 1.0);
}
`

/** WGSL twin of {@link STREAK_FRAGMENT}. */
export const STREAK_WGSL = wgsl`
struct Uniforms {
  uDir: vec2<f32>,
  uThreshold: f32,
  uExposure: f32,
  uKey: f32,
  uMinE: f32,
  uMaxE: f32,
  uAuto: f32,
};
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var tSrc: texture_2d<f32>;
@group(0) @binding(2) var sSrc: sampler;
@group(0) @binding(3) var tAdapt: texture_2d<f32>;
@group(0) @binding(4) var sAdapt: sampler;
${WGSL_COMMON}
${WGSL_VERTEX}
fn slExposure() -> f32 {
  let a = textureSampleLevel(tAdapt, sAdapt, vec2<f32>(0.5), 0.0).r;
  return u.uExposure * mix(1.0, clamp(pow(u.uKey / max(a, 1e-4), 0.85), u.uMinE, u.uMaxE), u.uAuto);
}
fn sampleSrc(coord: vec2<f32>) -> vec4<f32> {
  return textureSampleLevel(tSrc, sSrc, flipUv(coord), 0.0);
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let vUv = flipUv(pos.xy / vec2<f32>(textureDimensions(tSrc)));
  let thr = u.uThreshold / max(slExposure(), 0.2);
  var acc = vec3<f32>(0.0);
  var ws = 0.0;
  for (var i = -7; i <= 7; i = i + 1) {
    let x = f32(i);
    let w = exp(-x * x / 18.0);
    let c = sampleSrc(vUv + u.uDir * x).rgb;
    acc += max(c - vec3<f32>(thr), vec3<f32>(0.0)) * w;
    ws += w;
  }
  return vec4<f32>(acc / ws, 1.0);
}
`

/** WGSL twin of {@link ADAPT_FRAGMENT}. */
export const ADAPT_WGSL = wgsl`
struct Uniforms {
  uSunUv: vec2<f32>,
  uSunOn: f32,
  uRate: f32,
  uVisRate: f32,
  uAspect: f32,
};
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var tPrev: texture_2d<f32>;
@group(0) @binding(2) var sPrev: sampler;
@group(0) @binding(3) var tLum: texture_2d<f32>;
@group(0) @binding(4) var sLum: sampler;
@group(0) @binding(5) var tDepth: texture_depth_2d;
@group(0) @binding(6) var sDepth: sampler;
${WGSL_COMMON}
${WGSL_VERTEX}
fn sampleLum(coord: vec2<f32>) -> vec4<f32> {
  return textureSampleLevel(tLum, sLum, coord, 0.0);
}
fn sampleDepth(coord: vec2<f32>) -> f32 {
  return textureSampleLevel(tDepth, sDepth, coord, 0);
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  var ls = 0.0;
  var ws = 0.0;
  for (var y = 0; y < 5; y = y + 1) {
    for (var x = 0; x < 7; x = x + 1) {
      let uv = (vec2<f32>(f32(x), f32(y)) + vec2<f32>(0.5)) / vec2<f32>(7.0, 5.0);
      let c = uv - vec2<f32>(0.5);
      let w = 1.0 - 0.75 * smoothstep(0.1, 0.55, length(c));
      let l = luma(sampleLum(uv).rgb);
      ls += log(max(l, 1e-4)) * w;
      ws += w;
    }
  }
  let avg = clamp(exp(ls / ws), 0.002, 40.0);
  let sunUv = vec2<f32>(u.uSunUv.x, 1.0 - u.uSunUv.y);
  var vis = 0.0;
  for (var i = 0; i < 12; i = i + 1) {
    let r = sqrt((f32(i) + 0.5) / 12.0) * 0.011;
    let th = f32(i) * 2.39996323;
    let uv = sunUv + vec2<f32>(cos(th) / u.uAspect, -sin(th)) * r;
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) { vis += 1.0; }
    else { vis += step(0.99999, sampleDepth(uv)); }
  }
  vis = vis / 12.0 * u.uSunOn;
  let prev = textureSampleLevel(tPrev, sPrev, vec2<f32>(0.5), 0.0);
  var a = mix(prev.r, avg, u.uRate);
  if (!(a > 0.0) || a > 1e4) { a = avg; }
  var v = mix(prev.g, vis, u.uVisRate);
  if (!(v >= 0.0)) { v = vis; }
  return vec4<f32>(a, v, 0.0, 1.0);
}
`

/** WGSL twin of {@link DIRT_FRAGMENT}. */
export const DIRT_WGSL = wgsl`
struct Uniforms {
  uAspect: f32,
};
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var tNoise: texture_2d<f32>;
@group(0) @binding(2) var sNoise: sampler;
${WGSL_COMMON}
${WGSL_VERTEX}
fn n2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return textureSampleLevel(tNoise, sNoise, (i + f + vec2<f32>(0.5)) / 256.0, 0.0).r;
}
fn fbm5(pIn: vec2<f32>) -> f32 {
  var a = 0.5;
  var s = 0.0;
  var p = pIn;
  for (var i = 0; i < 5; i = i + 1) {
    s += a * n2(p);
    p = vec2<f32>(1.6 * p.x - 1.2 * p.y, 1.2 * p.x + 1.6 * p.y) + vec2<f32>(17.3);
    a *= 0.5;
  }
  return s / 0.96875;
}
fn fbm3(pIn: vec2<f32>) -> f32 {
  var a = 0.5;
  var s = 0.0;
  var p = pIn;
  for (var i = 0; i < 3; i = i + 1) {
    s += a * n2(p);
    p = vec2<f32>(1.6 * p.x - 1.2 * p.y, 1.2 * p.x + 1.6 * p.y) + vec2<f32>(17.3);
    a *= 0.5;
  }
  return s / 0.875;
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let vUv = flipUv(pos.xy / vec2<f32>(512.0, 288.0));
  let p = vUv * vec2<f32>(u.uAspect, 1.0);
  var acc = 0.0;
  for (var i = 0; i < 70; i = i + 1) {
    let fi = f32(i);
    let c = vec2<f32>(hash12(vec2<f32>(fi, 1.7)), hash12(vec2<f32>(fi, 9.2))) * vec2<f32>(u.uAspect, 1.0);
    let sz = mix(0.012, 0.085, pow(hash12(vec2<f32>(fi, 4.4)), 3.0));
    let r = length(p - c) / sz;
    let disc = (1.0 - smoothstep(0.86, 1.0, r)) * (0.35 + 0.65 * smoothstep(0.35, 0.98, r));
    acc += disc * mix(0.15, 0.7, hash12(vec2<f32>(fi, 6.1)));
  }
  let smudge = fbm5(vUv * vec2<f32>(5.0, 9.0) + vec2<f32>(3.0)) * fbm3(vUv * 2.3 + vec2<f32>(9.0));
  let streaks = pow(n2(vec2<f32>(vUv.x * 90.0, vUv.y * 2.0)), 4.0) * 0.25;
  var v = acc * 0.55 + smudge * 0.9 + streaks;
  v *= 0.45 + 0.9 * smoothstep(0.15, 0.75, length(vUv - vec2<f32>(0.5)));
  return vec4<f32>(vec3<f32>(v) * vec3<f32>(1.0, 0.96, 0.9), 1.0);
}
`

/** WGSL twin of {@link GRADE_FRAGMENT}. */
export const GRADE_WGSL = wgsl`
struct Uniforms {
  uExposure: f32,
  uKey: f32,
  uMinE: f32,
  uMaxE: f32,
  uAuto: f32,
  uSunCol: vec3<f32>,
  uSunUv: vec2<f32>,
  uSunOn: f32,
  uTime: f32,
  uAspect: f32,
  uBloom: f32,
  uDirt: f32,
  uStreak: f32,
  uFlare: f32,
  uCA: f32,
  uVignette: f32,
  uDamage: f32,
  uLowHealth: f32,
  uAds: f32,
  uFlash: f32,
  uFade: f32,
  uSaturation: f32,
  uThunder: f32,
  uAgxMix: f32,
};
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var tScene: texture_2d<f32>;
@group(0) @binding(2) var sScene: sampler;
@group(0) @binding(3) var tBloom: texture_2d<f32>;
@group(0) @binding(4) var sBloom: sampler;
@group(0) @binding(5) var tBlur: texture_2d<f32>;
@group(0) @binding(6) var sBlur: sampler;
@group(0) @binding(7) var tStreak: texture_2d<f32>;
@group(0) @binding(8) var sStreak: sampler;
@group(0) @binding(9) var tDirt: texture_2d<f32>;
@group(0) @binding(10) var sDirt: sampler;
@group(0) @binding(11) var tAdapt: texture_2d<f32>;
@group(0) @binding(12) var sAdapt: sampler;
${WGSL_COMMON}
${WGSL_VERTEX}
const SL_REC2020_TO_SRGB: mat3x3<f32> = mat3x3<f32>(
  vec3<f32>(1.6605, -0.1246, -0.0182),
  vec3<f32>(-0.5876, 1.1329, -0.1006),
  vec3<f32>(-0.0728, -0.0083, 1.1187)
);
const SL_SRGB_TO_REC2020: mat3x3<f32> = mat3x3<f32>(
  vec3<f32>(0.6274, 0.0691, 0.0164),
  vec3<f32>(0.3293, 0.9195, 0.0880),
  vec3<f32>(0.0433, 0.0113, 0.8956)
);
const SL_AGX_INSET: mat3x3<f32> = mat3x3<f32>(
  vec3<f32>(0.856627153315983, 0.137318972929847, 0.11189821299995),
  vec3<f32>(0.0951212405381588, 0.761241990602591, 0.0767994186031903),
  vec3<f32>(0.0482516061458583, 0.101439036467562, 0.811302368396859)
);
const SL_AGX_OUTSET: mat3x3<f32> = mat3x3<f32>(
  vec3<f32>(1.1271005818144368, -0.1413297634984383, -0.14132976349843826),
  vec3<f32>(-0.11060664309660323, 1.157823702216272, -0.11060664309660294),
  vec3<f32>(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405)
);
const SL_ACES_IN: mat3x3<f32> = mat3x3<f32>(
  vec3<f32>(0.59719, 0.07600, 0.02840),
  vec3<f32>(0.35458, 0.90834, 0.13383),
  vec3<f32>(0.04823, 0.01566, 0.83777)
);
const SL_ACES_OUT: mat3x3<f32> = mat3x3<f32>(
  vec3<f32>(1.60475, -0.10208, -0.00327),
  vec3<f32>(-0.53108, 1.10813, -0.07276),
  vec3<f32>(-0.07367, -0.00605, 1.07602)
);
fn sampleScene(coord: vec2<f32>) -> vec4<f32> {
  return textureSampleLevel(tScene, sScene, flipUv(coord), 0.0);
}
fn sampleBloom(coord: vec2<f32>) -> vec4<f32> {
  return textureSampleLevel(tBloom, sBloom, flipUv(coord), 0.0);
}
fn sampleBlur(coord: vec2<f32>) -> vec4<f32> {
  return textureSampleLevel(tBlur, sBlur, flipUv(coord), 0.0);
}
fn sampleStreak(coord: vec2<f32>) -> vec4<f32> {
  return textureSampleLevel(tStreak, sStreak, flipUv(coord), 0.0);
}
fn sampleDirt(coord: vec2<f32>) -> vec4<f32> {
  return textureSampleLevel(tDirt, sDirt, flipUv(coord), 0.0);
}
fn sampleAdapt(coord: vec2<f32>) -> vec4<f32> {
  return textureSampleLevel(tAdapt, sAdapt, flipUv(coord), 0.0);
}
fn slExposure() -> f32 {
  let a = sampleAdapt(vec2<f32>(0.5)).r;
  return u.uExposure * mix(1.0, clamp(pow(u.uKey / max(a, 1e-4), 0.85), u.uMinE, u.uMaxE), u.uAuto);
}
fn slAgxContrast(x: vec3<f32>) -> vec3<f32> {
  let x2 = x * x;
  let x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - vec3<f32>(0.00232);
}
fn slAgx(colorIn: vec3<f32>) -> vec3<f32> {
  var color = SL_AGX_INSET * (SL_SRGB_TO_REC2020 * colorIn);
  let span = vec3<f32>(4.026069) - vec3<f32>(-12.47393);
  color = clamp((log2(max(color, vec3<f32>(1e-10))) - vec3<f32>(-12.47393)) / span, vec3<f32>(0.0), vec3<f32>(1.0));
  color = slAgxContrast(color);
  let l = dot(color, vec3<f32>(0.2126, 0.7152, 0.0722));
  color = pow(max(color, vec3<f32>(0.0)), vec3<f32>(LOOK_POWER));
  color = vec3<f32>(l) + (color - vec3<f32>(l)) * LOOK_SAT;
  color = SL_AGX_OUTSET * color;
  color = pow(max(color, vec3<f32>(0.0)), vec3<f32>(2.2));
  return clamp(SL_REC2020_TO_SRGB * color, vec3<f32>(0.0), vec3<f32>(1.0));
}
fn slRRTODT(v: vec3<f32>) -> vec3<f32> {
  let a = v * (v + vec3<f32>(0.0245786)) - vec3<f32>(0.000090537);
  let b = v * (vec3<f32>(0.983729) * v + vec3<f32>(0.4329510)) + vec3<f32>(0.238081);
  return a / b;
}
fn slAces(c: vec3<f32>) -> vec3<f32> {
  return clamp(SL_ACES_OUT * slRRTODT(SL_ACES_IN * (c * 1.3)), vec3<f32>(0.0), vec3<f32>(1.0));
}
fn toSRGB(c: vec3<f32>) -> vec3<f32> {
  let low = c * 12.92;
  let high = 1.055 * pow(max(c, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.4)) - vec3<f32>(0.055);
  return mix(low, high, step(vec3<f32>(0.0031308), c));
}
fn flare(uv: vec2<f32>, sun: vec2<f32>, vis: f32) -> vec3<f32> {
  let asp = vec2<f32>(u.uAspect, 1.0);
  let p = (uv - vec2<f32>(0.5)) * asp;
  let s = (sun - vec2<f32>(0.5)) * asp;
  let dv = p - s;
  let r = length(dv);
  var c = vec3<f32>(0.0);
  let ang = atan2(dv.y, dv.x);
  let spikes = pow(abs(cos(ang * 3.0 + 0.4)), 24.0) + 0.6 * pow(abs(cos(ang * 4.0 - 1.1)), 40.0);
  c += u.uSunCol * (0.020 / (r * r * 9.0 + 0.010) + 0.10 * exp(-r * 3.2));
  c += u.uSunCol * spikes * 0.30 * exp(-r * 5.5);
  var g = vec3<f32>(0.0);
  let k0 = length(p + s * 0.38);
  g += vec3<f32>(0.30, 0.75, 0.55) * (1.0 - smoothstep(0.06, 0.085, k0)) * 0.050;
  let k1 = length(p + s * 0.82);
  g += vec3<f32>(0.85, 0.45, 0.25) * (1.0 - smoothstep(0.030, 0.045, k1)) * 0.075;
  let k2 = length(p + s * 1.35);
  g += vec3<f32>(0.35, 0.50, 0.95) * (1.0 - smoothstep(0.12, 0.17, k2)) * (0.4 + 0.6 * smoothstep(0.05, 0.16, k2)) * 0.040;
  let k3 = length(p - s * 0.45);
  g += vec3<f32>(0.80, 0.70, 0.35) * (1.0 - smoothstep(0.018, 0.030, k3)) * 0.060;
  let hr = length(p + s * 0.15);
  let q = (hr - 0.52) * 16.0;
  g += vec3<f32>(0.45, 0.55, 0.85) * exp(-q * q) * 0.035 * smoothstep(0.1, 0.5, length(s));
  c += g * u.uSunCol * 2.4;
  return c * vis;
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let vUv = flipUv(pos.xy / vec2<f32>(textureDimensions(tScene)));
  let c = vUv - vec2<f32>(0.5);
  let cv = c * vec2<f32>(u.uAspect, 1.0);
  let r2 = dot(cv, cv) / (0.25 * (u.uAspect * u.uAspect + 1.0));
  let ad = sampleAdapt(vec2<f32>(0.5));
  let off = c * r2 * (u.uCA + u.uDamage * 0.006);
  var col = vec3<f32>(
    sampleScene(vUv + off).r,
    sampleScene(vUv).g,
    sampleScene(vUv - off).b
  );
  let soft = sampleBlur(vUv).rgb;
  col = mix(col, soft, u.uAds * 0.75 * smoothstep(0.22, 0.85, r2));
  let bloom = sampleBloom(vUv).rgb;
  let dirt = sampleDirt(vUv).rgb;
  col = mix(col, bloom, u.uBloom);
  col += bloom * dirt * u.uDirt;
  col += sampleStreak(vUv).rgb * vec3<f32>(0.45, 0.62, 1.0) * u.uStreak;
  let vis = ad.g * u.uSunOn;
  if (vis > 0.002) {
    let fl = flare(vUv, u.uSunUv, vis) * u.uFlare;
    col += fl * (vec3<f32>(1.0) + dirt * 1.5);
  }
  col *= slExposure();
  col += vec3<f32>(1.0, 0.97, 0.9) * u.uFlash * 2.5;
  col = mix(slAces(col), slAgx(col), u.uAgxMix);

  var l = luma(col);
  let sh = vec3<f32>(0.80, 1.01, 1.13);
  let hi = vec3<f32>(1.07, 1.0, 0.90);
  col *= mix(sh, hi, smoothstep(0.03, 0.55, l));
  col = mix(col, col * col * (vec3<f32>(3.0) - 2.0 * col), 0.22);
  col = col * 0.988 + vec3<f32>(0.006, 0.0085, 0.011);
  let sat = u.uSaturation * (1.0 - 0.65 * u.uLowHealth) * (1.0 - 0.5 * u.uDamage);
  l = luma(col);
  col = mix(vec3<f32>(l), col, sat);
  let vig = u.uVignette + u.uLowHealth * 0.55 + u.uAds * 0.22;
  let vr = smoothstep(0.15 - u.uAds * 0.08, 1.05, r2);
  col *= 1.0 - vig * vr * vr * (3.0 - 2.0 * vr);
  let edge = smoothstep(0.18, 1.0, r2);
  let dmg = clamp(
    u.uDamage * edge * 0.85 + u.uLowHealth * edge * edge * 0.25 * (0.75 + 0.25 * sin(u.uTime * 5.0)),
    0.0,
    1.0
  );
  col = mix(col, vec3<f32>(0.55, 0.02, 0.01) * (0.35 + l), dmg);
  col *= 1.0 - u.uFade;
  col = toSRGB(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)));
  return vec4<f32>(col, dot(col, vec3<f32>(0.299, 0.587, 0.114)));
}
`

/** WGSL twin of {@link FINAL_FRAGMENT}. */
export const FINAL_WGSL = wgsl`
struct Uniforms {
  uTexel: vec2<f32>,
  uTime: f32,
  uGrain: f32,
  uSharpen: f32,
  uFxaa: f32,
};
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var tSrc: texture_2d<f32>;
@group(0) @binding(2) var sSrc: sampler;
${WGSL_COMMON}
${WGSL_VERTEX}
fn sampleSrc(coord: vec2<f32>) -> vec4<f32> {
  return textureSampleLevel(tSrc, sSrc, flipUv(coord), 0.0);
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let vUv = flipUv(pos.xy / vec2<f32>(textureDimensions(tSrc)));
  let M = sampleSrc(vUv);
  var col = M.rgb;
  let te = u.uTexel;
  let NW = sampleSrc(vUv + vec2<f32>(-1.0, -1.0) * te);
  let NE = sampleSrc(vUv + vec2<f32>(1.0, -1.0) * te);
  let SW = sampleSrc(vUv + vec2<f32>(-1.0, 1.0) * te);
  let SE = sampleSrc(vUv + vec2<f32>(1.0, 1.0) * te);
  let lMin = min(M.a, min(min(NW.a, NE.a), min(SW.a, SE.a)));
  let lMax = max(M.a, max(max(NW.a, NE.a), max(SW.a, SE.a)));
  let contrast = lMax - lMin;
  if (u.uFxaa > 0.5 && contrast > max(0.0312, lMax * 0.10)) {
    var dir = vec2<f32>(-((NW.a + NE.a) - (SW.a + SE.a)), (NW.a + SW.a) - (NE.a + SE.a));
    let dirReduce = max((NW.a + NE.a + SW.a + SE.a) * 0.03125, 0.0078125);
    let rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
    dir = clamp(dir * rcp, vec2<f32>(-8.0), vec2<f32>(8.0)) * te;
    let A = 0.5 * (sampleSrc(vUv + dir * (1.0 / 3.0 - 0.5)) + sampleSrc(vUv + dir * (2.0 / 3.0 - 0.5)));
    let B = A * 0.5 + 0.25 * (sampleSrc(vUv - dir * 0.5) + sampleSrc(vUv + dir * 0.5));
    col = select(B.rgb, A.rgb, B.a < lMin || B.a > lMax);
  }
  let blur = (NW.rgb + NE.rgb + SW.rgb + SE.rgb) * 0.25;
  col += (M.rgb - blur) * u.uSharpen * (1.0 - smoothstep(0.04, 0.22, contrast));
  let seed = pos.xy + fract(vec2<f32>(u.uTime) * vec2<f32>(7.31, 3.17)) * vec2<f32>(311.7, 173.3);
  let g = hash12(seed) + hash12(seed + vec2<f32>(57.3)) - 1.0;
  let l = dot(col, vec3<f32>(0.299, 0.587, 0.114));
  col += vec3<f32>(
    g * u.uGrain * mix(1.0, 0.30, smoothstep(0.25, 0.9, l)) * (0.35 + 0.65 * smoothstep(0.0, 0.08, l))
  );
  col += vec3<f32>(
    (hash12(pos.xy * 1.37 + vec2<f32>(11.0)) + hash12(pos.xy * 0.71 + vec2<f32>(3.0)) - 1.0) / 255.0
  );
  return vec4<f32>(col, 1.0);
}
`
