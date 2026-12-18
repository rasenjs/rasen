/**
 * Directional sun shadow matrix and PCSS shader — the original's `Gy` and
 * `installSoftShadows` in `src/render/shadows.js`.
 *
 * Fits an orthographic light frustum around the game's world bounds (plus the
 * backdrop bounds for the near plane) and returns the light view-projection
 * matrix the gfx renderer expects (`enableShadows(lightMatrix)`). The PCSS
 * GLSL replaces the stock 3×3 PCF with the original's blocker search + Vogel
 * disk penumbra, using the same frustum dimensions in metres.
 */

import { Mat4x4f, Vec3f } from '@rasenjs/math'
import { SUN_LIGHT } from '../config.ts'
import { glsl, wgsl } from '../tools/shader-tags.ts'

const SCENE_MIN = new Vec3f(-41, -0.2, -33)
const SCENE_MAX = new Vec3f(37, 32, 31)
const BACKDROP_MIN = new Vec3f(-41, -3, -64)
const BACKDROP_MAX = new Vec3f(72, 36, 34)

/** Orthographic sun-shadow frustum extents (metres) fitted around the play area. */
export interface SunShadowFrustum {
  minX: number
  maxX: number
  minY: number
  maxY: number
  minZ: number
  maxZ: number
  near: number
  far: number
  width: number
  height: number
  depth: number
}

function computeFrustum(): SunShadowFrustum {
  const dir = new Vec3f(SUN_LIGHT.dir.x, SUN_LIGHT.dir.y, SUN_LIGHT.dir.z).normalize()
  const center = SCENE_MIN.add(SCENE_MAX).scale(0.5)
  const lightPos = center.add(dir.scale(200))
  const view = Mat4x4f.lookAt(lightPos, center, new Vec3f(0, 1, 0))

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity

  // The scene bounds define the X/Y frustum and the far plane; the backdrop
  // only extends the near plane (the original's `Gy` does the same).
  // Project the 8 corners of a world-space box into light view space; `full`
  // updates the lateral/far extents, otherwise only the near plane shrinks.
  const projectBounds = (min: Vec3f, max: Vec3f, full: boolean): void => {
    for (let cornerIndex = 0; cornerIndex < 8; cornerIndex++) {
      const corner = new Vec3f(
        cornerIndex & 1 ? max.x : min.x,
        cornerIndex & 2 ? max.y : min.y,
        cornerIndex & 4 ? max.z : min.z
      )
      const projected = view.transformPoint(corner)
      if (full) {
        minX = Math.min(minX, projected.x)
        maxX = Math.max(maxX, projected.x)
        minY = Math.min(minY, projected.y)
        maxY = Math.max(maxY, projected.y)
        maxZ = Math.max(maxZ, -projected.z)
      }
      minZ = Math.min(minZ, -projected.z)
    }
  }

  projectBounds(SCENE_MIN, SCENE_MAX, true)
  projectBounds(BACKDROP_MIN, BACKDROP_MAX, false)

  const margin = 1
  const near = Math.max(1, minZ - 4)
  const far = maxZ + 4
  return {
    minX,
    maxX,
    minY,
    maxY,
    minZ,
    maxZ,
    near,
    far,
    width: maxX + margin - (minX - margin),
    height: maxY + margin - (minY - margin),
    depth: far - near,
  }
}

/** The fitted sun-shadow frustum shared by the matrix and the PCSS shaders. */
export const SUN_SHADOW_FRUSTUM: SunShadowFrustum = computeFrustum()

/**
 * Build the world -> light-clip matrix passed to `renderer.enableShadows`.
 * The orthographic frustum is padded by 1 m on each lateral side.
 */
export function computeSunShadowMatrix(): Mat4x4f {
  const dir = new Vec3f(SUN_LIGHT.dir.x, SUN_LIGHT.dir.y, SUN_LIGHT.dir.z).normalize()
  const center = SCENE_MIN.add(SCENE_MAX).scale(0.5)
  // Place the light 200 m back along the sun direction so all casters sit in front of it.
  const lightPos = center.add(dir.scale(200))
  const view = Mat4x4f.lookAt(lightPos, center, new Vec3f(0, 1, 0))
  const frustum = SUN_SHADOW_FRUSTUM
  const projection = Mat4x4f.ortho(
    frustum.minX - 1,
    frustum.maxX + 1,
    frustum.minY - 1,
    frustum.maxY + 1,
    frustum.near,
    frustum.far,
  )
  return projection.multiply(view)
}

/**
 * PCSS soft-shadow GLSL — the original's `installSoftShadows` replacement for
 * three's `getShadow`. The port's shadow map is a depth texture (`.r`), so the
 * original's `unpackRGBAToDepth` becomes a plain `.r` sample.
 *
 * The filter tap count is baked at startup like the original: low quality
 * uses 10 taps, every other preset 16.
 */
function initialShadowTaps(): number {
  if (typeof location === 'undefined') return 16
  const params = new URLSearchParams(location.search)
  const qualityName = params.get('q') || (params.get('shot') ? 'test' : '')
  if (qualityName) return qualityName === 'low' ? 10 : 16
  const mobile =
    /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) < 900)
  return mobile ? 10 : 16
}

const SHADOW_TAPS = initialShadowTaps()

/** PCSS soft-shadow GLSL snippet injected into shadow-receiving shaders. */
export const SCENE_SHADOW_PCSS_GLSL = glsl`
uniform sampler2D u_shadowMap;
uniform mat4 u_shadowMatrix;
uniform bool u_useShadow;
uniform vec2 u_shadowMapSize;

const vec2 SL_FRUSTUM = vec2(${SUN_SHADOW_FRUSTUM.width.toFixed(3)}, ${SUN_SHADOW_FRUSTUM.height.toFixed(3)});
const float SL_DEPTH = ${SUN_SHADOW_FRUSTUM.depth.toFixed(3)};
const float SL_SHADOW_BIAS = -0.00012;
const float SL_SHADOW_RADIUS = 1.0;

float slIGN(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}
vec2 slVogel(int i, int n, float phi) {
  float r = sqrt((float(i) + 0.5) / float(n));
  float th = float(i) * 2.39996323 + phi;
  return r * vec2(cos(th), sin(th));
}
float sceneShadow(vec3 worldPos) {
  if (!u_useShadow) return 1.0;
  vec4 sp = u_shadowMatrix * vec4(worldPos, 1.0);
  vec3 sc = sp.xyz / sp.w * 0.5 + 0.5;
  vec3 dx = dFdx(sc), dy = dFdy(sc);
  bool inFrustum = sc.x >= 0.0 && sc.x <= 1.0 && sc.y >= 0.0 && sc.y <= 1.0;
  if (!(inFrustum && sc.z <= 1.0)) return 1.0;
  // receiver plane depth bias: depth gradient of the receiver in shadow-map uv space
  float det = dx.x * dy.y - dx.y * dy.x;
  vec2 dz = vec2(0.0);
  if (abs(det) > 1e-12) dz = vec2(dy.y * dx.z - dx.y * dy.z, dx.x * dy.z - dy.x * dx.z) / det;
  vec2 texel = 1.0 / u_shadowMapSize;
  float maxSlope = 0.0030 / max(texel.x, texel.y);
  dz = clamp(dz, vec2(-maxSlope), vec2(maxSlope));
  float zr = sc.z + SL_SHADOW_BIAS - (abs(dz.x) * texel.x + abs(dz.y) * texel.y) * 0.35;
  float phi = slIGN(gl_FragCoord.xy) * 6.2831853;
  // --- blocker search ---
  vec2 searchR = (0.55 * SL_SHADOW_RADIUS) / SL_FRUSTUM;
  float blk = 0.0, nb = 0.0;
  for (int i = 0; i < 8; i++) {
    vec2 o = slVogel(i, 8, phi) * searchR;
    float d = texture(u_shadowMap, sc.xy + o).r;
    float z = zr + dot(o, dz);
    if (d < z) { blk += d; nb += 1.0; }
  }
  if (nb < 0.5) return 1.0;
  float avg = blk / nb;
  // --- penumbra: grows with blocker distance (sun half-angle scaled up for look) ---
  float distM = max(zr - avg, 0.0) * SL_DEPTH;
  float penM = clamp(distM * 0.022 * SL_SHADOW_RADIUS, 0.012 * SL_SHADOW_RADIUS, 0.60 * SL_SHADOW_RADIUS);
  vec2 filtR = max(vec2(penM) / SL_FRUSTUM, texel * 1.25);
  float lit = 0.0;
  for (int i = 0; i < ${SHADOW_TAPS}; i++) {
    vec2 o = slVogel(i, ${SHADOW_TAPS}, phi + 1.7) * filtR;
    float d = texture(u_shadowMap, sc.xy + o).r;
    lit += step(zr + dot(o, dz), d);
  }
  lit /= ${SHADOW_TAPS}.0;
  // fade to lit at the very edge of the map so the frustum border never shows
  vec2 e = min(sc.xy, 1.0 - sc.xy);
  lit = mix(1.0, lit, smoothstep(0.0, 0.02, min(e.x, e.y)));
  return lit;
}
// The original's shadow.normalBias = 0.02: offset the lookup along the
// surface normal before projecting into the shadow map.
float sceneShadowN(vec3 worldPos, vec3 normal) {
  return sceneShadow(worldPos + normalize(normal) * 0.02);
}
`

/**
 * WGSL twin of {@link SCENE_SHADOW_PCSS_GLSL}.
 *
 * WebGPU materials address the shadow map by binding NUMBER rather than by
 * uniform name: the renderer reserves `1 + 2*N` for the shadow texture and
 * `2 + 2*N` for its (non-filtering) sampler, where `N` is the material's
 * declared sampler count. The bindings are therefore emitted from the caller's
 * sampler count, and `sceneShadow` takes the fragment coordinate explicitly
 * (WGSL has no `gl_FragCoord` inside a function).
 */
export function sceneShadowPcssWgsl(samplerCount: number): string {
  const mapBinding = 1 + 2 * samplerCount
  const samplerBinding = 2 + 2 * samplerCount
  return wgsl`
@group(0) @binding(${mapBinding}) var u_shadowMap: texture_2d<f32>;
@group(0) @binding(${samplerBinding}) var u_shadowSampler: sampler;

const SL_FRUSTUM: vec2<f32> = vec2<f32>(${SUN_SHADOW_FRUSTUM.width.toFixed(3)}, ${SUN_SHADOW_FRUSTUM.height.toFixed(3)});
const SL_DEPTH: f32 = ${SUN_SHADOW_FRUSTUM.depth.toFixed(3)};
const SL_SHADOW_BIAS: f32 = -0.00012;
const SL_SHADOW_RADIUS: f32 = 1.0;
const SL_SHADOW_TAPS: i32 = ${SHADOW_TAPS};

fn slIGN(p: vec2<f32>) -> f32 {
  return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715))));
}

fn slVogel(i: i32, n: i32, phi: f32) -> vec2<f32> {
  let r = sqrt((f32(i) + 0.5) / f32(n));
  let th = f32(i) * 2.39996323 + phi;
  return r * vec2<f32>(cos(th), sin(th));
}

fn sceneShadow(worldPos: vec3<f32>, fragCoord: vec2<f32>) -> f32 {
  let sp = u.u_shadowMatrix * vec4<f32>(worldPos, 1.0);
  let sc = sp.xyz / sp.w * 0.5 + 0.5;
  // Derivatives first: WGSL requires derivative builtins in uniform control flow.
  let dx = dpdx(sc);
  let dy = dpdy(sc);
  if (u.u_useShadow.x < 0.5) { return 1.0; }
  let inFrustum = sc.x >= 0.0 && sc.x <= 1.0 && sc.y >= 0.0 && sc.y <= 1.0;
  if (!(inFrustum && sc.z <= 1.0)) { return 1.0; }
  // receiver plane depth bias: depth gradient of the receiver in shadow-map uv space
  let det = dx.x * dy.y - dx.y * dy.x;
  var dz = vec2<f32>(0.0);
  if (abs(det) > 1e-12) {
    dz = vec2<f32>(dy.y * dx.z - dx.y * dy.z, dx.x * dy.z - dy.x * dx.z) / det;
  }
  let texel = 1.0 / u.u_shadowMapSize.xy;
  let maxSlope = 0.0030 / max(texel.x, texel.y);
  dz = clamp(dz, vec2<f32>(-maxSlope), vec2<f32>(maxSlope));
  let zr = sc.z + SL_SHADOW_BIAS - (abs(dz.x) * texel.x + abs(dz.y) * texel.y) * 0.35;
  let phi = slIGN(fragCoord) * 6.2831853;

  // --- blocker search ---
  let searchR = (0.55 * SL_SHADOW_RADIUS) / SL_FRUSTUM;
  var blk = 0.0;
  var nb = 0.0;
  for (var i = 0; i < 8; i = i + 1) {
    let o = slVogel(i, 8, phi) * searchR;
    let d = textureSampleLevel(u_shadowMap, u_shadowSampler, sc.xy + o, 0.0).r;
    let z = zr + dot(o, dz);
    if (d < z) { blk = blk + d; nb = nb + 1.0; }
  }
  if (nb < 0.5) { return 1.0; }
  let avg = blk / nb;

  // --- penumbra: grows with blocker distance (sun half-angle scaled up for look) ---
  let distM = max(zr - avg, 0.0) * SL_DEPTH;
  let penM = clamp(distM * 0.022 * SL_SHADOW_RADIUS, 0.012 * SL_SHADOW_RADIUS, 0.60 * SL_SHADOW_RADIUS);
  let filtR = max(vec2<f32>(penM) / SL_FRUSTUM, texel * 1.25);
  var lit = 0.0;
  for (var i = 0; i < SL_SHADOW_TAPS; i = i + 1) {
    let o = slVogel(i, SL_SHADOW_TAPS, phi + 1.7) * filtR;
    let d = textureSampleLevel(u_shadowMap, u_shadowSampler, sc.xy + o, 0.0).r;
    lit = lit + step(zr + dot(o, dz), d);
  }
  lit = lit / f32(SL_SHADOW_TAPS);
  // fade to lit at the very edge of the map so the frustum border never shows
  let e = min(sc.xy, 1.0 - sc.xy);
  lit = mix(1.0, lit, smoothstep(0.0, 0.02, min(e.x, e.y)));
  return lit;
}

// The original's shadow.normalBias = 0.02: offset the lookup along the
// surface normal before projecting into the shadow map.
fn sceneShadowN(worldPos: vec3<f32>, normal: vec3<f32>, fragCoord: vec2<f32>) -> f32 {
  return sceneShadow(worldPos + normalize(normal) * 0.02, fragCoord);
}
`
}
