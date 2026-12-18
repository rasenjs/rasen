/**
 * Weapon accessories — markings decal atlas, reflex lens and muzzle flash.
 *
 * Ports the original `F_`, `U_` and `N_` builders from `src/weapons/rig.js`.
 * The shaders are rewritten for Rasen's GLSL ES 3.00 material pass.
 */

import { sceneWgsl } from '@rasenjs/gfx'
import { SKY_COLORS, SUN_LIGHT } from '../config.ts'
import { surfaceEnv } from '../materials/index.ts'
import { triangulateShape, type Geo } from './geometry.ts'
import { glsl, wgsl } from '../tools/shader-tags.ts'

// ---------------------------------------------------------------------------
// Markings decal atlas
// ---------------------------------------------------------------------------

/** Label layout in the 1024x512 markings atlas: `[x, y, width, height]`. */
const LABEL_RECTS: Record<string, [number, number, number, number]> = {
  model: [8, 8, 330, 84],
  maker: [8, 100, 560, 40],
  cal: [8, 146, 560, 40],
  prop: [8, 192, 700, 40],
  safe: [8, 240, 90, 34],
  semi: [110, 240, 90, 34],
  auto: [212, 240, 90, 34],
  rack: [8, 290, 300, 110],
  warn: [330, 290, 420, 110],
  optic: [580, 8, 300, 60],
  light: [580, 76, 300, 60],
  dots: [320, 240, 60, 34],
  r2: [8, 420, 56, 40],
  r4: [72, 420, 56, 40],
  r6: [136, 420, 56, 40],
  r8: [200, 420, 56, 40],
  r10: [264, 420, 56, 40],
  r12: [328, 420, 56, 40],
}

const ATLAS_WIDTH = 1024
const ATLAS_HEIGHT = 512

/**
 * Draws the rifle markings atlas (model, maker, calibre, warnings, selector
 * letters and sight ladder numbers) into a 2D canvas.
 *
 * @returns Canvas containing the markings decal texture
 */
export function createMarkingsCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = ATLAS_WIDTH
  canvas.height = ATLAS_HEIGHT
  const ctx = canvas.getContext('2d')!
  ctx.clearRect(0, 0, ATLAS_WIDTH, ATLAS_HEIGHT)
  ctx.textBaseline = 'middle'
  const drawLabel = (
    key: string,
    text: string,
    font: string,
    fillStyle: string,
    align: CanvasTextAlign = 'left'
  ): void => {
    const [x, y, width, height] = LABEL_RECTS[key]
    ctx.font = font
    ctx.fillStyle = fillStyle
    ctx.textAlign = align
    ctx.fillText(text, align === 'left' ? x + 2 : x + width / 2, y + height / 2 + 1, width - 4)
  }
  const sans = '"Barlow Condensed", "Arial Narrow", Arial, sans-serif'
  const mono = '"IBM Plex Mono", "Courier New", monospace'
  const display = '"Big Shoulders Display", "Barlow Condensed", Impact, sans-serif'
  const ink = 'rgba(196,198,194,0.92)'
  drawLabel('model', 'PAC-9', `700 78px ${display}`, ink)
  drawLabel('maker', 'LONGSHORE ARMS WORKS  \u00B7  SALTLINE', `600 30px ${sans}`, ink)
  drawLabel('cal', 'CAL 5.8\u00D740   SN PA-004217', `500 27px ${mono}`, ink)
  drawLabel('prop', 'PROPERTY OF PORT AUTHORITY \u2014 BERTH 4 ARMOURY', `600 28px ${sans}`, ink)
  drawLabel('safe', 'S', `700 30px ${sans}`, ink, 'center')
  drawLabel('semi', '1', `700 30px ${sans}`, ink, 'center')
  drawLabel('auto', 'A', `700 30px ${sans}`, 'rgba(205,60,40,0.95)', 'center')
  drawLabel('rack', 'B4-07', `800 104px ${display}`, 'rgba(214,206,170,0.9)', 'center')
  for (const n of [2, 4, 6, 8, 10, 12]) {
    drawLabel('r' + n, 'T' + n, `600 30px ${mono}`, 'rgba(190,192,188,0.85)', 'center')
  }
  drawLabel('optic', 'HX-2 REFLEX', `700 44px ${sans}`, ink, 'center')
  drawLabel('light', '900 LM  IPX8', `600 40px ${sans}`, ink, 'center')
  {
    const [x, y] = LABEL_RECTS.warn
    ctx.fillStyle = ink
    ctx.textAlign = 'left'
    ctx.font = `600 24px ${sans}`
    ;[
      'WARNING \u2014 CLEAR CHAMBER BEFORE',
      'STOWAGE. AUTHORISED BREACH',
      'PERSONNEL ONLY. PA-REG 44/7',
    ].forEach((line, i) => ctx.fillText(line, x + 2, y + 20 + i * 34))
  }
  {
    const [x, y, , height] = LABEL_RECTS.dots
    ctx.fillStyle = ink
    ctx.beginPath()
    ctx.arc(x + 12, y + height / 2, 7, 0, 7)
    ctx.fill()
    ctx.fillStyle = 'rgba(205,60,40,0.95)'
    ctx.beginPath()
    ctx.arc(x + 40, y + height / 2, 7, 0, 7)
    ctx.fill()
  }
  // Punch out the ink with a seeded PRNG so the paint looks chipped.
  ctx.globalCompositeOperation = 'destination-out'
  let seed = 7
  const nextRandom = (): number => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  for (let i = 0; i < 2600; i++) {
    ctx.fillStyle = `rgba(0,0,0,${0.25 + nextRandom() * 0.6})`
    const size = nextRandom() < 0.9 ? 1 + nextRandom() * 1.5 : 2 + nextRandom() * 5
    ctx.fillRect(nextRandom() * ATLAS_WIDTH, nextRandom() * ATLAS_HEIGHT, size, size * (0.4 + nextRandom()))
  }
  return canvas
}

/** Decal placement: `[label, offset, u, v, size, face, rotation?]` in weapon metres/atlas coords. */
type DecalPlacement = [string, number, number, number, number, 'L' | 'R' | 'T', number?]

const DECALS: DecalPlacement[] = [
  ['model', -0.0168, -0.0315, 0.064, 0.0095, 'L'],
  ['maker', -0.0168, -0.042, 0.064, 0.003, 'L'],
  ['cal', -0.0168, -0.0465, 0.064, 0.0028, 'L'],
  ['prop', -0.0168, -0.071, 0.066, 0.0026, 'L'],
  ['auto', -0.0168, -0.027, -0.0335, 0.0036, 'L'],
  ['semi', -0.0168, -0.0262, -0.049, 0.0036, 'L'],
  ['safe', -0.0168, -0.0362, -0.062, 0.0036, 'L'],
  ['rack', -0.0168, -0.004, -0.205, 0.02, 'L'],
  ['warn', -0.0181, -0.01, 0.03, 0.0062, 'L'],
  ['optic', -0.0195, 0.0735, 0.021, 0.0024, 'L'],
  ['model', 0.0168, -0.0315, 0.068, 0.0095, 'R'],
  ['warn', 0.0168, -0.066, 0.066, 0.0075, 'R'],
  ['rack', 0.0168, -0.004, -0.205, 0.02, 'R'],
  ['auto', 0.0168, -0.027, -0.0335, 0.0036, 'R'],
  ['safe', 0.0168, -0.0362, -0.062, 0.0036, 'R'],
  ['optic', 0.0195, 0.0735, 0.021, 0.0024, 'R'],
  ['cal', 0.0181, 0.0245, -0.055, 0.0026, 'R'],
  ['r2', 0, 0.04365, -0.0816, 0.003, 'T'],
  ['r4', 0, 0.04365, -0.0616, 0.003, 'T'],
  ['r6', 0, 0.04365, 0.0584, 0.003, 'T'],
  ['r8', 0, 0.04365, 0.0784, 0.003, 'T'],
  ['r10', 0, 0.04365, 0.0984, 0.003, 'T'],
  ['r12', 0, 0.04365, 0.1184, 0.003, 'T'],
]

/**
 * Builds the quad mesh for all weapon markings decals.
 *
 * @returns Unlit geometry with positions, normals and atlas UVs
 */
export function buildMarkingsGeometry(): Geo {
  const positions: number[] = []
  const uvs: number[] = []
  const normals: number[] = []
  for (const [label, offset, u, v, size, face, rotation = 0] of DECALS) {
    const [rectX, rectY, rectW, rectH] = LABEL_RECTS[label]
    const quadH = (size * rectW) / rectH
    const u0 = rectX / ATLAS_WIDTH
    const u1 = (rectX + rectW) / ATLAS_WIDTH
    // The material pass uploads canvas textures without flipping Y, so the
    // atlas rows map directly to v (top of the canvas at v = 0).
    const v0 = rectY / ATLAS_HEIGHT
    const v1 = (rectY + rectH) / ATLAS_HEIGHT
    let corners: [number, number, number][]
    if (face === 'L') {
      corners = [
        [offset, u - size / 2, -(v + quadH / 2)],
        [offset, u - size / 2, -(v - quadH / 2)],
        [offset, u + size / 2, -(v - quadH / 2)],
        [offset, u + size / 2, -(v + quadH / 2)],
      ]
    } else if (face === 'R') {
      corners = [
        [offset, u - size / 2, -(v - quadH / 2)],
        [offset, u - size / 2, -(v + quadH / 2)],
        [offset, u + size / 2, -(v + quadH / 2)],
        [offset, u + size / 2, -(v - quadH / 2)],
      ]
    } else {
      corners = [
        [offset - quadH / 2, u, -(v - size / 2)],
        [offset + quadH / 2, u, -(v - size / 2)],
        [offset + quadH / 2, u, -(v + size / 2)],
        [offset - quadH / 2, u, -(v + size / 2)],
      ]
    }
    if (rotation) {
      // Rotate the quad around its centre in the YZ plane.
      const cos = Math.cos(rotation)
      const sin = Math.sin(rotation)
      const cy = u
      const cz = -v
      for (const corner of corners) {
        const dy = corner[1] - cy
        const dz = corner[2] - cz
        corner[1] = cy + dy * cos - dz * sin
        corner[2] = cz + dy * sin + dz * cos
      }
    }
    const quadUv = [u0, v1, u1, v1, u1, v0, u0, v0]
    const normal: [number, number, number] = face === 'L' ? [-1, 0, 0] : face === 'R' ? [1, 0, 0] : [0, 1, 0]
    const order = [0, 1, 2, 0, 2, 3]
    for (const idx of order) {
      positions.push(corners[idx][0], corners[idx][1], corners[idx][2])
      uvs.push(quadUv[idx * 2], quadUv[idx * 2 + 1])
      normals.push(normal[0], normal[1], normal[2])
    }
  }
  return {
    vertices: new Float32Array(positions),
    normals: new Float32Array(normals),
    uv: new Float32Array(uvs),
  }
}

/** GLSL ES 3.00 vertex shader for the markings decals (unlit, world-space lighting). */
export const MARKINGS_VERTEX = glsl`#version 300 es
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
}
`

/** GLSL ES 3.00 fragment shader for the markings decals (alpha-tested texture + simple sun light). */
export const MARKINGS_FRAGMENT = glsl`#version 300 es
precision highp float;
in vec2 vUv;
in vec3 vNormal;
in vec3 vWorldPos;
uniform sampler2D tMap;
uniform vec3 u_lightDir;
uniform vec3 u_ambient;
uniform vec3 u_sunColor;
uniform float u_sunIntensity;
uniform float u_exposure;
out vec4 fragColor;
vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
void main() {
  vec4 tex = texture(tMap, vUv);
  if (tex.a < 0.02) discard;
  vec3 N = normalize(vNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 L = normalize(u_lightDir);
  float ndl = max(dot(N, L), 0.0);
  vec3 col = tex.rgb * (u_ambient + u_sunColor * u_sunIntensity * ndl / 3.14159265);
  fragColor = vec4(col, tex.a);
}
`

/** Vertex attributes consumed by the markings shaders. */
export const MARKINGS_ATTRIBUTES = [
  { name: 'a_position', components: 3 },
  { name: 'a_normal', components: 3 },
  { name: 'a_uv', components: 2 },
] as const

/** Uniforms consumed by the markings shaders. */
export const MARKINGS_UNIFORMS = [
  { name: 'u_lightDir', type: 'vec3' },
  { name: 'u_ambient', type: 'vec3' },
  { name: 'u_sunColor', type: 'vec3' },
  { name: 'u_sunIntensity', type: 'float' },
  { name: 'u_exposure', type: 'float' },
] as const

/** Sampler names consumed by the markings shaders. */
export const MARKINGS_SAMPLERS = ['tMap'] as const

/** WGSL twin of the markings shader module. */
export const MARKINGS_WGSL = wgsl`
${sceneWgsl(wgsl`
  // Declared slots matching MARKINGS_UNIFORMS. The names that shadow scene
  // built-ins are kept under suffixed aliases because values() supplies them
  // and the GL path lets those override the built-ins.
  u_lightDir_d: vec4<f32>,
  u_ambient_d: vec4<f32>,
  u_sunColor: vec4<f32>,
  u_sunIntensity: vec4<f32>,
  u_exposure: vec4<f32>,
`)}

@group(0) @binding(1) var tMap: texture_2d<f32>;
@group(0) @binding(2) var sMap: sampler;

struct MarkingsIn {
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
};

struct MarkingsOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
  @location(1) vNormal: vec3<f32>,
  @location(2) vWorldPos: vec3<f32>,
};

@vertex fn vertexMain(input: MarkingsIn) -> MarkingsOut {
  var out: MarkingsOut;
  let world = u.u_model * vec4<f32>(input.a_position, 1.0);
  out.vWorldPos = world.xyz;
  out.vNormal = (u.u_model * vec4<f32>(input.a_normal, 0.0)).xyz;
  out.vUv = input.a_uv;
  out.position = u.u_viewProj * world;
  return out;
}

struct MarkingsFsIn {
  @location(0) vUv: vec2<f32>,
  @location(1) vNormal: vec3<f32>,
  @location(2) vWorldPos: vec3<f32>,
};

fn aces(x: vec3<f32>) -> vec3<f32> {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment fn fragmentMain(
  input: MarkingsFsIn,
  @builtin(front_facing) frontFacing: bool,
) -> @location(0) vec4<f32> {
  let tex = textureSample(tMap, sMap, input.vUv);
  if (tex.a < 0.02) {
    discard;
  }
  var N = normalize(input.vNormal);
  if (!frontFacing) {
    N = -N;
  }
  let L = normalize(u.u_lightDir_d.xyz);
  let ndl = max(dot(N, L), 0.0);
  let col = tex.rgb
    * (u.u_ambient_d.xyz + u.u_sunColor.xyz * u.u_sunIntensity.x * ndl / 3.14159265);
  return vec4<f32>(col, tex.a);
}
`

/** Texture options for the markings canvas (linear filtering, sRGB). */
export const MARKINGS_TEXTURE_OPTIONS = {
  minFilter: 0x2703,
  magFilter: 0x2601,
  srgb: true,
} as const

/** Per-frame uniform values for the markings shader. */
export function markingsValues(): Record<string, number | readonly number[]> {
  const ambientScale = surfaceEnv.envIntensity * 0.5
  return {
    u_lightDir: [SUN_LIGHT.dir.x, SUN_LIGHT.dir.y, SUN_LIGHT.dir.z],
    u_ambient: [
      (SKY_COLORS.zenith[0] + SKY_COLORS.horizonAway[0]) * 0.5 * ambientScale,
      (SKY_COLORS.zenith[1] + SKY_COLORS.horizonAway[1]) * 0.5 * ambientScale,
      (SKY_COLORS.zenith[2] + SKY_COLORS.horizonAway[2]) * 0.5 * ambientScale,
    ],
    u_sunColor: surfaceEnv.sunColor,
    u_sunIntensity: surfaceEnv.sunIntensity,
    u_exposure: surfaceEnv.exposure,
  }
}

// ---------------------------------------------------------------------------
// Reflex lens
// ---------------------------------------------------------------------------

/**
 * Triangulates the reflex lens window into a flat quad/ngon at `z = -lensF`.
 *
 * @param windowPts Window outline as `[x, y]` pairs in weapon space
 * @param lensF Forward offset of the lens plane (metres)
 */
export function buildLensGeometry(windowPts: [number, number][], lensF: number): Geo {
  const tris = triangulateShape(
    windowPts.map(([x, y]) => ({ x, y })),
    []
  )
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const [x, y] of windowPts) {
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minY = Math.min(minY, y)
    maxY = Math.max(maxY, y)
  }
  const positions: number[] = []
  const uvs: number[] = []
  for (const idx of tris) {
    const [x, y] = windowPts[idx]
    positions.push(x, y, -lensF)
    uvs.push((x - minX) / (maxX - minX), (y - minY) / (maxY - minY))
  }
  return {
    vertices: new Float32Array(positions),
    uv: new Float32Array(uvs),
  }
}

/** GLSL ES 3.00 vertex shader for the reflex lens (view-space basis + world normal). */
export const LENS_VERTEX = glsl`#version 300 es
in vec3 a_position;
in vec2 a_uv;
uniform mat4 u_viewProj;
uniform mat4 u_view;
uniform mat4 u_model;
uniform float uTilt;
out vec3 vView;
out vec3 vFwd;
out vec3 vRight;
out vec3 vUp;
out vec3 vWPos;
out vec3 vWN;
out vec2 vUv;
void main() {
  vUv = a_uv;
  mat4 mv = u_view * u_model;
  vec4 viewPos = mv * vec4(a_position, 1.0);
  vView = viewPos.xyz;
  vFwd = (mv * vec4(0.0, 0.0, -1.0, 0.0)).xyz;
  vRight = (mv * vec4(1.0, 0.0, 0.0, 0.0)).xyz;
  vUp = (mv * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
  vWPos = (u_model * vec4(a_position, 1.0)).xyz;
  vWN = normalize(mat3(u_model) * normalize(vec3(0.0, -uTilt, 1.0)));
  gl_Position = u_viewProj * u_model * vec4(a_position, 1.0);
}
`

/** GLSL ES 3.00 fragment shader for the reflex lens (reticle, reflection and edge mask). */
export const LENS_FRAGMENT = glsl`#version 300 es
precision highp float;
in vec3 vView;
in vec3 vFwd;
in vec3 vRight;
in vec3 vUp;
in vec3 vWPos;
in vec3 vWN;
in vec2 vUv;
uniform float uBright;
uniform vec3 uSun;
uniform vec3 uSunCol;
uniform vec3 uZen;
uniform vec3 uHor;
uniform vec3 u_cameraPos;
uniform float u_exposure;
out vec4 fragColor;
vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
void main() {
  vec3 d = normalize(vView), fw = normalize(vFwd);
  float k = max(dot(d, fw), 1e-3);
  vec2 a = vec2(dot(d, normalize(vRight)), dot(d, normalize(vUp))) / k;
  float r = length(a), px = max(fwidth(r), 1e-5);
  float dotR = max(0.0011, px * 0.9), ringW = max(0.00045, px * 0.6);
  float dotI = 1.0 - smoothstep(dotR - px, dotR + px, r);
  float ring = 1.0 - smoothstep(ringW - px * 0.5, ringW + px, abs(r - 0.0128));
  float ang = atan(a.y, a.x);
  float tick = (1.0 - smoothstep(0.0, px * 1.2 + 0.0004, min(abs(a.x), abs(a.y)))) * step(0.0128, r) * (1.0 - smoothstep(0.0165, 0.0175, r));
  float ret = clamp(dotI + ring * 0.8 + tick * 0.8, 0.0, 1.0);
  ret += 0.05 * exp(-r * r / 0.00002);
  vec3 retCol = vec3(1.0, 0.11, 0.045) * ret * uBright;
  vec3 wv = normalize(vWPos - u_cameraPos);
  vec3 n = normalize(vWN);
  if (dot(n, wv) > 0.0) n = -n;
  vec3 rf = reflect(wv, n);
  float fres = pow(1.0 - abs(dot(wv, n)), 3.0);
  vec3 sky = mix(uHor, uZen, clamp(rf.y * 1.4 + 0.2, 0.0, 1.0));
  float sd = max(dot(rf, uSun), 0.0);
  sky += uSunCol * (pow(sd, 6.0) * 0.6 + pow(sd, 90.0) * 6.0);
  float band = smoothstep(0.25, 0.5, vUv.x * 0.6 + vUv.y) * (1.0 - smoothstep(0.62, 0.95, vUv.x * 0.6 + vUv.y));
  vec3 coat = mix(vec3(0.30, 0.50, 0.95), vec3(1.0, 0.62, 0.28), clamp(fres * 2.2 + vUv.y * 0.75 - 0.15, 0.0, 1.0));
  vec2 e = abs(vUv - 0.5) * 2.0;
  float edge = smoothstep(0.90, 1.0, max(e.x, e.y));
  float refl = 0.12 + 0.60 * fres + 0.07 * band;
  vec2 eg = (vUv - vec2(0.5, 0.16)) * vec2(1.0, 1.6);
  retCol += vec3(1.0, 0.10, 0.04) * 0.20 * exp(-dot(eg, eg) * 60.0) * (1.0 - smoothstep(0.985, 0.9995, k));
  vec3 col = (sky * 1.5 + vec3(0.03, 0.035, 0.045)) * coat * refl * (1.0 - edge) + retCol;
  float alpha = clamp(0.20 + 0.32 * fres + 0.05 * band + 0.6 * edge, 0.0, 0.94);
  fragColor = vec4(col / max(alpha, 1e-3), alpha);
}
`

/** Vertex attributes consumed by the lens shaders. */
export const LENS_ATTRIBUTES = [
  { name: 'a_position', components: 3 },
  { name: 'a_uv', components: 2 },
] as const

/** Uniforms consumed by the lens shaders. */
export const LENS_UNIFORMS = [
  { name: 'uBright', type: 'float' },
  { name: 'uSun', type: 'vec3' },
  { name: 'uSunCol', type: 'vec3' },
  { name: 'uZen', type: 'vec3' },
  { name: 'uHor', type: 'vec3' },
  { name: 'uTilt', type: 'float' },
  { name: 'u_exposure', type: 'float' },
] as const

/** WGSL twin of the reflex lens shader module. */
export const LENS_WGSL = wgsl`
${sceneWgsl(wgsl`
  uBright: vec4<f32>,
  uSun: vec4<f32>,
  uSunCol: vec4<f32>,
  uZen: vec4<f32>,
  uHor: vec4<f32>,
  uTilt: vec4<f32>,
  u_exposure: vec4<f32>,
`)}

struct LensIn {
  @location(0) a_position: vec3<f32>,
  @location(1) a_uv: vec2<f32>,
};

struct LensOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vView: vec3<f32>,
  @location(1) vFwd: vec3<f32>,
  @location(2) vRight: vec3<f32>,
  @location(3) vUp: vec3<f32>,
  @location(4) vWPos: vec3<f32>,
  @location(5) vWN: vec3<f32>,
  @location(6) vUv: vec2<f32>,
};

@vertex fn vertexMain(input: LensIn) -> LensOut {
  var out: LensOut;
  out.vUv = input.a_uv;
  let mv = u.u_view * u.u_model;
  let viewPos = mv * vec4<f32>(input.a_position, 1.0);
  out.vView = viewPos.xyz;
  out.vFwd = (mv * vec4<f32>(0.0, 0.0, -1.0, 0.0)).xyz;
  out.vRight = (mv * vec4<f32>(1.0, 0.0, 0.0, 0.0)).xyz;
  out.vUp = (mv * vec4<f32>(0.0, 1.0, 0.0, 0.0)).xyz;
  out.vWPos = (u.u_model * vec4<f32>(input.a_position, 1.0)).xyz;
  out.vWN = normalize(
    (u.u_model * vec4<f32>(normalize(vec3<f32>(0.0, -u.uTilt.x, 1.0)), 0.0)).xyz,
  );
  out.position = u.u_viewProj * u.u_model * vec4<f32>(input.a_position, 1.0);
  return out;
}

struct LensFsIn {
  @location(0) vView: vec3<f32>,
  @location(1) vFwd: vec3<f32>,
  @location(2) vRight: vec3<f32>,
  @location(3) vUp: vec3<f32>,
  @location(4) vWPos: vec3<f32>,
  @location(5) vWN: vec3<f32>,
  @location(6) vUv: vec2<f32>,
};

@fragment fn fragmentMain(input: LensFsIn) -> @location(0) vec4<f32> {
  let d = normalize(input.vView);
  let fw = normalize(input.vFwd);
  let k = max(dot(d, fw), 1e-3);
  let a = vec2<f32>(dot(d, normalize(input.vRight)), dot(d, normalize(input.vUp))) / k;
  let r = length(a);
  let px = max(fwidth(r), 1e-5);
  let dotR = max(0.0011, px * 0.9);
  let ringW = max(0.00045, px * 0.6);
  let dotI = 1.0 - smoothstep(dotR - px, dotR + px, r);
  let ring = 1.0 - smoothstep(ringW - px * 0.5, ringW + px, abs(r - 0.0128));
  let tick = (1.0 - smoothstep(0.0, px * 1.2 + 0.0004, min(abs(a.x), abs(a.y))))
    * step(0.0128, r)
    * (1.0 - smoothstep(0.0165, 0.0175, r));
  var ret = clamp(dotI + ring * 0.8 + tick * 0.8, 0.0, 1.0);
  ret = ret + 0.05 * exp(-r * r / 0.00002);
  var retCol = vec3<f32>(1.0, 0.11, 0.045) * ret * u.uBright.x;
  let wv = normalize(input.vWPos - u.u_cameraPos.xyz);
  var n = normalize(input.vWN);
  if (dot(n, wv) > 0.0) {
    n = -n;
  }
  let rf = reflect(wv, n);
  let fres = pow(1.0 - abs(dot(wv, n)), 3.0);
  var sky = mix(u.uHor.xyz, u.uZen.xyz, clamp(rf.y * 1.4 + 0.2, 0.0, 1.0));
  let sd = max(dot(rf, u.uSun.xyz), 0.0);
  sky = sky + u.uSunCol.xyz * (pow(sd, 6.0) * 0.6 + pow(sd, 90.0) * 6.0);
  let band = smoothstep(0.25, 0.5, input.vUv.x * 0.6 + input.vUv.y)
    * (1.0 - smoothstep(0.62, 0.95, input.vUv.x * 0.6 + input.vUv.y));
  let coat = mix(
    vec3<f32>(0.30, 0.50, 0.95),
    vec3<f32>(1.0, 0.62, 0.28),
    clamp(fres * 2.2 + input.vUv.y * 0.75 - 0.15, 0.0, 1.0),
  );
  let e = abs(input.vUv - vec2<f32>(0.5, 0.5)) * 2.0;
  let edge = smoothstep(0.90, 1.0, max(e.x, e.y));
  let refl = 0.12 + 0.60 * fres + 0.07 * band;
  let eg = (input.vUv - vec2<f32>(0.5, 0.16)) * vec2<f32>(1.0, 1.6);
  retCol = retCol
    + vec3<f32>(1.0, 0.10, 0.04) * 0.20 * exp(-dot(eg, eg) * 60.0)
      * (1.0 - smoothstep(0.985, 0.9995, k));
  let col = (sky * 1.5 + vec3<f32>(0.03, 0.035, 0.045)) * coat * refl * (1.0 - edge) + retCol;
  let alpha = clamp(0.20 + 0.32 * fres + 0.05 * band + 0.6 * edge, 0.0, 0.94);
  return vec4<f32>(col / max(alpha, 1e-3), alpha);
}
`

/** Per-frame uniform values for the reflex lens shader. */
export function lensValues(): Record<string, number | readonly number[]> {
  return {
    uBright: 7,
    uSun: [SUN_LIGHT.dir.x, SUN_LIGHT.dir.y, SUN_LIGHT.dir.z],
    uSunCol: SUN_LIGHT.color,
    uZen: SKY_COLORS.zenith,
    uHor: SKY_COLORS.horizonAway,
    uTilt: 0.1,
    u_exposure: surfaceEnv.exposure,
  }
}

// ---------------------------------------------------------------------------
// Muzzle flash
// ---------------------------------------------------------------------------

/** Flash geometry: positions, UVs and a per-vertex flash type colour. */
export interface FlashGeometry {
  vertices: Float32Array
  uv: Float32Array
  vertexColors: Float32Array
}

/**
 * Builds the muzzle-flash card geometry: two front bursts, two side jets, a
 * core glow and a heat card (type encoded in vertex colour).
 */
export function buildFlashGeometry(): FlashGeometry {
  const positions: number[] = []
  const uvs: number[] = []
  const types: number[] = []
  const quad = (
    d: [number, number, number],
    v: [number, number, number],
    g: [number, number, number],
    x: [number, number, number],
    type: number
  ): void => {
    const pts = [d, v, g, x]
    const uv = [0, 0, 1, 0, 1, 1, 0, 1]
    for (const idx of [0, 1, 2, 0, 2, 3]) {
      positions.push(pts[idx][0], pts[idx][1], pts[idx][2])
      uvs.push(uv[idx * 2], uv[idx * 2 + 1])
      types.push(type)
    }
  }
  quad([-0.13, -0.13, -0.03], [0.13, -0.13, -0.03], [0.13, 0.13, -0.03], [-0.13, 0.13, -0.03], 0)
  quad(
    [-0.13 * 0.7, -0.13 * 0.7, -0.09],
    [0.13 * 0.7, -0.13 * 0.7, -0.09],
    [0.13 * 0.7, 0.13 * 0.7, -0.09],
    [-0.13 * 0.7, 0.13 * 0.7, -0.09],
    0
  )
  const r = 0.065
  const a = 0.34
  quad([-r, 0, 0.01], [r, 0, 0.01], [r, 0, -a], [-r, 0, -a], 1)
  quad([0, -r, 0.01], [0, r, 0.01], [0, r, -a], [0, -r, -a], 1)
  const l = 0.17
  const c = 0.05
  const u = 0.035
  quad([-l, -c, u], [l, -c, u], [l, c, u], [-l, c, u], 2)
  quad([-l, 0, u + c], [l, 0, u + c], [l, 0, u - c], [-l, 0, u - c], 2)
  quad([-0.05, -0.05, -0.01], [0.05, -0.05, -0.01], [0.05, 0.05, -0.01], [-0.05, 0.05, -0.01], 3)
  quad([-0.03, -0.03, 0.02], [0.03, -0.03, 0.02], [0.03, 0.03, 0.02], [-0.03, 0.03, 0.02], 4)
  return {
    vertices: new Float32Array(positions),
    uv: new Float32Array(uvs),
    vertexColors: new Float32Array(types),
  }
}

/** GLSL ES 3.00 vertex shader for the muzzle flash. */
export const FLASH_VERTEX = glsl`#version 300 es
in vec3 a_position;
in vec2 a_uv;
in float a_color;
uniform mat4 u_viewProj;
uniform mat4 u_model;
out vec2 vUv;
out float vType;
void main() {
  vUv = a_uv;
  vType = a_color;
  gl_Position = u_viewProj * u_model * vec4(a_position, 1.0);
}
`

/** GLSL ES 3.00 fragment shader for the muzzle flash (procedural bursts, jets and heat). */
export const FLASH_FRAGMENT = glsl`#version 300 es
precision highp float;
in vec2 vUv;
in float vType;
uniform float uSeed;
uniform float uInt;
uniform float uHeat;
uniform float uJet;
uniform float u_exposure;
out vec4 fragColor;
float h1(float n) { return fract(sin(n * 127.1 + uSeed * 311.7) * 43758.5453); }
vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p), a = atan(p.y, p.x);
  float I = 0.0;
  vec3 tintc = vec3(1.0, 0.50, 0.16);
  if (vType < 0.5) {
    float n1 = 3.0 + floor(h1(1.0) * 3.0), n2 = 5.0 + floor(h1(2.0) * 4.0);
    float pet = pow(abs(cos(a * n1 * 0.5 + h1(3.0) * 6.283)), 5.0) * (0.55 + 0.45 * h1(4.0));
    pet += pow(abs(cos(a * n2 * 0.5 + h1(5.0) * 6.283)), 14.0) * 0.55;
    float reach = 0.35 + 0.65 * pet;
    I = (0.25 + pet) * smoothstep(reach, reach * 0.15, r) * (0.75 + 0.25 * sin(r * 26.0 + h1(6.0) * 20.0));
  } else if (vType < 1.5) {
    float y = vUv.y, x = p.x * (1.0 + 0.5 * sin(y * 17.0 + h1(7.0) * 30.0) * y);
    float wdt = mix(0.20, 0.75, smoothstep(0.0, 0.35, y)) * (1.0 - y * 0.75);
    I = exp(-x * x / (wdt * wdt * 0.35)) * pow(1.0 - y, 1.4) * (0.7 + 0.3 * sin(y * 31.0 + h1(8.0) * 9.0)) * 0.9;
  } else if (vType < 2.5) {
    float u = abs(p.x), len = 0.55 + 0.45 * h1(9.0 + step(0.0, p.x));
    float wv = p.y * (1.0 + u * 3.0) + 0.12 * sin(u * 14.0 + h1(10.0) * 20.0) * u;
    I = exp(-wv * wv * 22.0) * smoothstep(len, 0.06, u) * smoothstep(0.02, 0.10, u) * 0.85 * uJet;
  } else if (vType < 3.5) {
    I = exp(-r * r * 5.0) * 2.4 * smoothstep(1.0, 0.6, r);
    tintc = vec3(1.0, 0.82, 0.58);
  } else {
    vec3 col = vec3(1.0, 0.28, 0.06) * exp(-r * r * 4.0) * smoothstep(1.0, 0.5, r) * uHeat;
    fragColor = vec4(col, 1.0);
    return;
  }
  vec3 col = mix(tintc, vec3(1.0, 0.90, 0.70), clamp(I * I * 0.7, 0.0, 1.0)) * I * uInt;
  fragColor = vec4(col, 1.0);
}
`

/** Vertex attributes consumed by the flash shaders. */
export const FLASH_ATTRIBUTES = [
  { name: 'a_position', components: 3 },
  { name: 'a_uv', components: 2 },
  { name: 'a_color', components: 1 },
] as const

/** Uniforms consumed by the flash shaders. */
export const FLASH_UNIFORMS = [
  { name: 'uSeed', type: 'float' },
  { name: 'uInt', type: 'float' },
  { name: 'uHeat', type: 'float' },
  { name: 'uJet', type: 'float' },
  { name: 'u_exposure', type: 'float' },
] as const

/** WGSL twin of the muzzle-flash shader module. */
export const FLASH_WGSL = wgsl`
${sceneWgsl(wgsl`
  uSeed: vec4<f32>,
  uInt: vec4<f32>,
  uHeat: vec4<f32>,
  uJet: vec4<f32>,
  u_exposure: vec4<f32>,
`)}

struct FlashIn {
  @location(0) a_position: vec3<f32>,
  @location(1) a_uv: vec2<f32>,
  @location(2) a_color: f32,
};

struct FlashOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
  @location(1) vType: f32,
};

@vertex fn vertexMain(input: FlashIn) -> FlashOut {
  var out: FlashOut;
  out.vUv = input.a_uv;
  out.vType = input.a_color;
  out.position = u.u_viewProj * u.u_model * vec4<f32>(input.a_position, 1.0);
  return out;
}

struct FlashFsIn {
  @location(0) vUv: vec2<f32>,
  @location(1) vType: f32,
};

fn aces(x: vec3<f32>) -> vec3<f32> {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn h1(n: f32) -> f32 {
  return fract(sin(n * 127.1 + u.uSeed.x * 311.7) * 43758.5453);
}

@fragment fn fragmentMain(input: FlashFsIn) -> @location(0) vec4<f32> {
  let p = input.vUv * 2.0 - vec2<f32>(1.0, 1.0);
  let r = length(p);
  let a = atan2(p.y, p.x);
  var I = 0.0;
  var tintc = vec3<f32>(1.0, 0.50, 0.16);
  if (input.vType < 0.5) {
    let n1 = 3.0 + floor(h1(1.0) * 3.0);
    let n2 = 5.0 + floor(h1(2.0) * 4.0);
    var pet = pow(abs(cos(a * n1 * 0.5 + h1(3.0) * 6.283)), 5.0) * (0.55 + 0.45 * h1(4.0));
    pet = pet + pow(abs(cos(a * n2 * 0.5 + h1(5.0) * 6.283)), 14.0) * 0.55;
    let reach = 0.35 + 0.65 * pet;
    I = (0.25 + pet)
      * smoothstep(reach, reach * 0.15, r)
      * (0.75 + 0.25 * sin(r * 26.0 + h1(6.0) * 20.0));
  } else if (input.vType < 1.5) {
    let y = input.vUv.y;
    let x = p.x * (1.0 + 0.5 * sin(y * 17.0 + h1(7.0) * 30.0) * y);
    let wdt = mix(0.20, 0.75, smoothstep(0.0, 0.35, y)) * (1.0 - y * 0.75);
    I = exp(-x * x / (wdt * wdt * 0.35))
      * pow(1.0 - y, 1.4)
      * (0.7 + 0.3 * sin(y * 31.0 + h1(8.0) * 9.0))
      * 0.9;
  } else if (input.vType < 2.5) {
    let uu = abs(p.x);
    let len = 0.55 + 0.45 * h1(9.0 + step(0.0, p.x));
    let wv = p.y * (1.0 + uu * 3.0) + 0.12 * sin(uu * 14.0 + h1(10.0) * 20.0) * uu;
    I = exp(-wv * wv * 22.0)
      * smoothstep(len, 0.06, uu)
      * smoothstep(0.02, 0.10, uu)
      * 0.85
      * u.uJet.x;
  } else if (input.vType < 3.5) {
    I = exp(-r * r * 5.0) * 2.4 * smoothstep(1.0, 0.6, r);
    tintc = vec3<f32>(1.0, 0.82, 0.58);
  } else {
    let col = vec3<f32>(1.0, 0.28, 0.06)
      * exp(-r * r * 4.0)
      * smoothstep(1.0, 0.5, r)
      * u.uHeat.x;
    return vec4<f32>(col, 1.0);
  }
  let col = mix(tintc, vec3<f32>(1.0, 0.90, 0.70), clamp(I * I * 0.7, 0.0, 1.0)) * I * u.uInt.x;
  return vec4<f32>(col, 1.0);
}
`
