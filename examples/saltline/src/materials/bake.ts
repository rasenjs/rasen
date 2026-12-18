/**
 * Procedural texture baking — the original's `createMaterials` bake pass.
 *
 * The original renders a fullscreen quad with one of the surface shaders into
 * three render targets (albedo, ORM, height), then derives a normal map from
 * the height target. Rasen's GL backend has no render-to-texture, so the bake
 * runs in a small offscreen WebGL2 context owned by this module: the exact same
 * GLSL is compiled, drawn once per texture set, and read back into the flat
 * `RawPixelSource` bitmaps the `<surface>` component uploads.
 *
 * Baking is lazy and cached per set name — a level that uses ten materials
 * bakes ten sets, not twenty-nine.
 */

import type { BitmapSource } from '@rasenjs/gfx'
import { SET_DEFS, type SurfaceSetDef } from './catalog.ts'
import { glsl } from '../tools/shader-tags.ts'

/** Baked texture set uploaded to the surface shader (albedo, ORM, normal). */
export interface SurfaceSet {
  key: string
  albedo: BitmapSource
  orm: BitmapSource
  normal: BitmapSource
  tile: [number, number]
  size: number
}

/** Bake resolution for `size: 1` sets (the original's `?tex=` / quality preset). */
let baseResolution = 512
/** Raw requested resolution; hero sets bake at 2048 when this is >= 2048. */
let requestedResolution = 512

/**
 * Set the requested bake resolution in texels. Sets bake at
 * `baseResolution * def.size` (clamped to 1024 max); hero sets use 2048 when
 * the requested resolution is at least 2048.
 */
export function setBakeResolution(resolution: number): void {
  requestedResolution = Math.max(64, resolution)
  baseResolution = Math.max(64, Math.min(1024, requestedResolution))
}

let gl: WebGL2RenderingContext | null = null
let quad: WebGLBuffer | null = null

function context(): WebGL2RenderingContext {
  if (gl) return gl
  const canvas = document.createElement('canvas')
  canvas.width = 8
  canvas.height = 8
  const ctx = canvas.getContext('webgl2', {
    antialias: false,
    depth: false,
    stencil: false,
    alpha: true,
    preserveDrawingBuffer: true,
  })
  if (!ctx) throw new Error('[materials] WebGL2 unavailable for texture bake')
  gl = ctx
  quad = ctx.createBuffer()
  ctx.bindBuffer(ctx.ARRAY_BUFFER, quad)
  ctx.bufferData(ctx.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), ctx.STATIC_DRAW)
  return ctx
}

function compile(ctx: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = ctx.createShader(type)
  if (!shader) throw new Error('[materials] createShader failed')
  ctx.shaderSource(shader, source)
  ctx.compileShader(shader)
  if (!ctx.getShaderParameter(shader, ctx.COMPILE_STATUS)) {
    const log = ctx.getShaderInfoLog(shader) ?? ''
    ctx.deleteShader(shader)
    throw new Error(`[materials] shader compile failed: ${log}`)
  }
  return shader
}

function link(ctx: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram {
  const program = ctx.createProgram()
  if (!program) throw new Error('[materials] createProgram failed')
  const vertexShader = compile(ctx, ctx.VERTEX_SHADER, vertex)
  const fragmentShader = compile(ctx, ctx.FRAGMENT_SHADER, fragment)
  ctx.attachShader(program, vertexShader)
  ctx.attachShader(program, fragmentShader)
  ctx.linkProgram(program)
  ctx.deleteShader(vertexShader)
  ctx.deleteShader(fragmentShader)
  if (!ctx.getProgramParameter(program, ctx.LINK_STATUS)) {
    const log = ctx.getProgramInfoLog(program) ?? ''
    ctx.deleteProgram(program)
    throw new Error(`[materials] program link failed: ${log}`)
  }
  return program
}

interface Targets {
  framebuffer: WebGLFramebuffer
  textures: WebGLTexture[]
}

/** Create the three RGBA8 colour attachments the bake renders into (albedo, ORM, height). */
function createTargets(ctx: WebGL2RenderingContext, size: number): Targets {
  const framebuffer = ctx.createFramebuffer()!
  ctx.bindFramebuffer(ctx.FRAMEBUFFER, framebuffer)
  const textures: WebGLTexture[] = []
  for (let i = 0; i < 3; i++) {
    const texture = ctx.createTexture()!
    ctx.bindTexture(ctx.TEXTURE_2D, texture)
    ctx.texImage2D(ctx.TEXTURE_2D, 0, ctx.RGBA8, size, size, 0, ctx.RGBA, ctx.UNSIGNED_BYTE, null)
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_S, ctx.REPEAT)
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_T, ctx.REPEAT)
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MIN_FILTER, ctx.NEAREST)
    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MAG_FILTER, ctx.NEAREST)
    ctx.framebufferTexture2D(ctx.FRAMEBUFFER, ctx.COLOR_ATTACHMENT0 + i, ctx.TEXTURE_2D, texture, 0)
    textures.push(texture)
  }
  ctx.drawBuffers([ctx.COLOR_ATTACHMENT0, ctx.COLOR_ATTACHMENT1, ctx.COLOR_ATTACHMENT2])
  const status = ctx.checkFramebufferStatus(ctx.FRAMEBUFFER)
  if (status !== ctx.FRAMEBUFFER_COMPLETE) {
    throw new Error(`[materials] bake framebuffer incomplete: ${status}`)
  }
  return { framebuffer, textures }
}

/** Read one colour attachment back into a flat RGBA byte array. */
function readAttachment(ctx: WebGL2RenderingContext, index: number, size: number): Uint8Array {
  const bytes = new Uint8Array(size * size * 4)
  ctx.readBuffer(ctx.COLOR_ATTACHMENT0 + index)
  ctx.readPixels(0, 0, size, size, ctx.RGBA, ctx.UNSIGNED_BYTE, bytes)
  return bytes
}

/** Derive a tangent-space normal map from the height attachment (the `i3` shader). */
function normalFromHeight(
  height: Uint8Array,
  size: number,
  scaleX: number,
  scaleY: number
): Uint8Array {
  const out = new Uint8Array(size * size * 4)
  const sample = (x: number, y: number): number => {
    const wx = ((x % size) + size) % size
    const wy = ((y % size) + size) % size
    const o = (wy * size + wx) * 4
    return height[o] / 255 + height[o + 1] / (255 * 255)
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const left = sample(x - 1, y)
      const right = sample(x + 1, y)
      const down = sample(x, y - 1)
      const up = sample(x, y + 1)
      const leftDown = sample(x - 1, y - 1)
      const rightDown = sample(x + 1, y - 1)
      const leftUp = sample(x - 1, y + 1)
      const rightUp = sample(x + 1, y + 1)
      // Sobel-like gradient: central difference plus diagonal corners.
      const gradientX = (right - left) * 0.5 + (rightUp + rightDown - leftUp - leftDown) * 0.25
      const gradientY = (up - down) * 0.5 + (rightUp + leftUp - rightDown - leftDown) * 0.25
      let nx = -gradientX * scaleX
      let ny = -gradientY * scaleY
      let nz = 1
      const len = Math.hypot(nx, ny, nz) || 1
      nx /= len
      ny /= len
      nz /= len
      const offset = (y * size + x) * 4
      out[offset] = Math.round((nx * 0.5 + 0.5) * 255)
      out[offset + 1] = Math.round((ny * 0.5 + 0.5) * 255)
      out[offset + 2] = Math.round((nz * 0.5 + 0.5) * 255)
      out[offset + 3] = 255
    }
  }
  return out
}

const cache = new Map<string, SurfaceSet>()

function tileOf(def: SurfaceSetDef): [number, number] {
  return Array.isArray(def.tile) ? [def.tile[0], def.tile[1]] : [def.tile, def.tile]
}

/** Bake (or return the cached) texture set for a surface set name. */
export function bakeSurfaceSet(name: string): SurfaceSet {
  const cached = cache.get(name)
  if (cached) return cached

  const def = SET_DEFS[name]
  if (!def) throw new Error(`[materials] unknown surface set "${name}"`)
  const surfaceFn = SURFACE_FNS[def.shader]
  if (!surfaceFn) throw new Error(`[materials] unknown surface shader "${def.shader}"`)

  let size = Math.max(32, Math.round(baseResolution * def.size))
  if (def.hero && requestedResolution >= 2048) size = 2048
  const ctx = context()
  const program = link(
    ctx,
    glsl`#version 300 es\n${SURFACE_VERTEX}`,
    glsl`#version 300 es\n${SURFACE_PRELUDE}\n${surfaceFn}\n${SURFACE_EPILOGUE}`
  )

  const targets = createTargets(ctx, size)
  ctx.viewport(0, 0, size, size)
  ctx.useProgram(program)

  const params = def.params ?? []
  const uniformParams = ctx.getUniformLocation(program, 'uP')
  const uniformSeed = ctx.getUniformLocation(program, 'uSeed')
  const uniformTexel = ctx.getUniformLocation(program, 'uTexel')
  if (uniformParams) ctx.uniform4f(uniformParams, params[0] ?? 0, params[1] ?? 0, params[2] ?? 0, params[3] ?? 0)
  if (uniformSeed) ctx.uniform1f(uniformSeed, def.seed ?? 0)
  if (uniformTexel) ctx.uniform1f(uniformTexel, 1 / size)

  const position = ctx.getAttribLocation(program, 'position')
  ctx.bindBuffer(ctx.ARRAY_BUFFER, quad)
  ctx.enableVertexAttribArray(position)
  ctx.vertexAttribPointer(position, 3, ctx.FLOAT, false, 0, 0)
  ctx.drawArrays(ctx.TRIANGLE_STRIP, 0, 4)

  const albedo = readAttachment(ctx, 0, size)
  const orm = readAttachment(ctx, 1, size)
  const height = readAttachment(ctx, 2, size)

  ctx.deleteProgram(program)
  ctx.deleteFramebuffer(targets.framebuffer)
  for (const texture of targets.textures) ctx.deleteTexture(texture)

  const [tileX, tileY] = tileOf(def)
  const scaleX = (def.bump * 0.001 * size) / tileX
  const scaleY = (def.bump * 0.001 * size) / tileY
  const normal = normalFromHeight(height, size, scaleX, scaleY)

  const set: SurfaceSet = {
    key: name,
    albedo: { width: size, height: size, bytes: albedo },
    orm: { width: size, height: size, bytes: orm },
    normal: { width: size, height: size, bytes: normal },
    tile: [tileX, tileY],
    size,
  }
  cache.set(name, set)
  return set
}

/** Bake stats for the debug overlay / `[mats]` log line. */
export function bakeStats(): { sets: number; megapixels: number } {
  let megapixels = 0
  for (const set of cache.values()) megapixels += (set.size * set.size) / 1e6
  return { sets: cache.size, megapixels: +megapixels.toFixed(1) }
}

// ---------------------------------------------------------------------------
// Procedural surface shaders
// ---------------------------------------------------------------------------
//
// Ported verbatim from the original `src/render/materials/surface-shaders.js`.
//
// Each entry in SURFACE_FNS is a GLSL body defining `surf(vec2 uv)` that
// writes the albedo (o0), ORM (o1) and height (o2) attachments through
// `emit()`. The bake pass above compiles one of them together with
// SURFACE_PRELUDE and SURFACE_EPILOGUE and renders it into three textures.
//
// They live here rather than in a separate module because the bake pass is
// their only consumer, and keeping the GLSL beside the pass that compiles it
// makes the two readable as one unit.

/** Fullscreen-quad vertex shader for the bake pass. */
export const SURFACE_VERTEX = "\nin vec3 position; out vec2 vUv;\nvoid main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }"

/** Shared GLSL prelude for the bake shaders (noise, fbm, voronoi, `emit`). */
export const SURFACE_PRELUDE = "\nprecision highp float; precision highp int;\nuniform vec4 uP; uniform float uSeed; uniform float uTexel;\nin vec2 vUv;\nlayout(location=0) out vec4 o0; layout(location=1) out vec4 o1; layout(location=2) out vec4 o2;\n#define TAU 6.28318530718\n#define sat(x) clamp(x, 0.0, 1.0)\n#define OV(D, k) { float k_ = sat(k); nt = mix(nt, D, k_); ta = mix(ta, 0.0, k_); }\nvec3 L(float r, float g, float b){ return pow(vec3(r, g, b), vec3(2.2)); }\nuvec3 pcg3(uvec3 v){ v = v * 1664525u + 1013904223u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; return v; }\nvec3 h3(vec2 c, vec2 per, float s){ c = mod(c, per); return vec3(pcg3(uvec3(uint(c.x + 0.5), uint(c.y + 0.5), uint(s + uSeed)))) * (1.0 / 4294967296.0); }\nfloat gn(vec2 p, vec2 per, float s){\n  vec2 i = floor(p), f = p - i; vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);\n  float a = dot(h3(i, per, s).xy * 2.0 - 1.0, f);\n  float b = dot(h3(i + vec2(1.0, 0.0), per, s).xy * 2.0 - 1.0, f - vec2(1.0, 0.0));\n  float c = dot(h3(i + vec2(0.0, 1.0), per, s).xy * 2.0 - 1.0, f - vec2(0.0, 1.0));\n  float d = dot(h3(i + vec2(1.0, 1.0), per, s).xy * 2.0 - 1.0, f - vec2(1.0, 1.0));\n  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);\n}\n// fractal noise, ~0..1 centred on 0.5 (std ~0.18)\nfloat fbm(vec2 uv, vec2 f, int oct, float s){\n  float a = 0.5, v = 0.0, t = 0.0;\n  for (int i = 0; i < oct; i++){ v += a * gn(uv * f, f, s + float(i) * 7.0); t += a; a *= 0.5; f *= 2.0; }\n  return sat(v / t * 1.8 + 0.5);\n}\n// voronoi: x = F1, y = F2, z = cell random, w = second cell random\nvec4 vor(vec2 p, vec2 per, float s){\n  vec2 i = floor(p), f = p - i; float d1 = 9.0, d2 = 9.0; vec2 id = vec2(0.0);\n  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++){\n    vec2 o = vec2(float(x), float(y)); vec3 r = h3(i + o, per, s); vec2 d = o + r.xy - f; float dd = dot(d, d);\n    if (dd < d1){ d2 = d1; d1 = dd; id = vec2(r.z, fract(r.z * 37.0 + r.x * 11.0)); } else if (dd < d2) d2 = dd;\n  }\n  return vec4(sqrt(d1), sqrt(d2), id);\n}\n// scattered straight scratches: f cells per tile, w half-width (cells), base angle + spread, density 0..1\nfloat scr(vec2 uv, float f, float s, float w, float ang, float spread, float dens){\n  vec2 p = uv * f; vec2 i = floor(p); vec2 fr = p - i; float m = 0.0;\n  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++){\n    vec2 o = vec2(float(x), float(y)); vec3 r = h3(i + o, vec2(f), s); vec3 r2 = h3(i + o, vec2(f), s + 31.0);\n    vec2 c = o + r.xy - fr; float a = ang + (r.z - 0.5) * spread; vec2 dir = vec2(cos(a), sin(a));\n    float al = dot(c, dir), ac = dot(c, vec2(-dir.y, dir.x)); float len = 0.15 + r2.x * 0.8;\n    m = max(m, smoothstep(w, w * 0.3, abs(ac)) * smoothstep(len, len * 0.7, abs(al)) * step(r2.y, dens) * (0.35 + 0.65 * r2.z));\n  }\n  return m;\n}\nvoid emit(vec3 c, float a, float h, float ao, float r, float m){\n  o0 = vec4(sqrt(clamp(c, 0.0, 1.0)), sat(a));\n  o1 = vec4(sat(ao), clamp(r, 0.03, 1.0), sat(m), 1.0);\n  float hh = sat(h) * 255.0; float fl = floor(hh); o2 = vec4(fl / 255.0, hh - fl, 0.0, 1.0);\n}\n// soft, grainy rust patch mask: f = patch frequency, th = threshold (higher = rarer)\nfloat rustMask(vec2 uv, vec2 f, float th, float s){\n  float n = fbm(uv, f, 5, s), g = fbm(uv, f * 14.0, 3, s + 50.0);\n  return smoothstep(th, th + 0.14, n + (g - 0.5) * 0.3) * (0.5 + 0.5 * g);\n}\n// ---- shared paint damage model ----\nfloat chipsF(vec2 uv, vec2 f, float s, float dens, float rmax){\n  vec4 v = vor(uv * f, f, s); float e = fbm(uv, f * 3.0, 3, s + 3.0) - 0.5; float r = rmax * (0.25 + 0.75 * v.w);\n  return step(v.z, dens) * smoothstep(r, r * 0.55, v.x + e * 0.6);\n}\n// chip: 0 = intact paint .. 1 = through to substrate; stain: thin oxide halo; run: rust run below damage (-V is down)\nvoid paintDmg(vec2 uv, float amt, out float chip, out float stain, out float run){\n  float wearN = fbm(uv, vec2(3.0), 6, 21.0);\n  float zone = smoothstep(0.58, 0.82, fbm(uv, vec2(2.0), 3, 22.0));      // damage clusters; most of the panel is clean\n  float dn = (0.012 + 0.085 * zone) * (0.5 + amt);\n  float c1 = chipsF(uv, vec2(20.0, 11.0), 23.0, dn, 0.24);                // vertically stretched flakes\n  float c2 = chipsF(uv, vec2(64.0, 40.0), 24.0, dn * 1.6, 0.34);\n  float th = 0.925 - 0.06 * amt;\n  float c3 = smoothstep(th, th + 0.03, wearN + (fbm(uv, vec2(40.0), 3, 25.0) - 0.5) * 0.12);\n  float s1 = scr(uv, 5.0, 26.0, 0.0035, 0.0, 0.4, 0.2 + 0.25 * amt);\n  float s2 = scr(uv, 16.0, 27.0, 0.009, 1.57, 0.5, 0.12 + 0.2 * amt);\n  float sbreak = smoothstep(0.4, 0.65, fbm(uv, vec2(50.0), 2, 28.0));\n  chip = sat(max(max(c1, c2), max(c3, max(s1, s2) * sbreak)));\n  vec4 v = vor(uv * vec2(20.0, 11.0), vec2(20.0, 11.0), 23.0);\n  float b1 = step(v.z, dn) * smoothstep(0.42, 0.14, v.x) * (0.3 + 0.7 * v.w);\n  float bn = fbm(uv, vec2(36.0), 4, 29.0);\n  stain = sat(max(b1 * smoothstep(0.4, 0.7, bn) * 0.8, smoothstep(th - 0.03, th + 0.02, wearN) * smoothstep(0.4, 0.7, bn) * 0.7));\n  float streak = fbm(uv, vec2(120.0, 1.0), 3, 30.0);\n  float rr = 0.0;\n  for (int i = 1; i <= 4; i++){\n    vec2 q = uv + vec2(0.0, float(i) * 0.034);\n    float src = max(chipsF(q, vec2(20.0, 11.0), 23.0, dn, 0.24), smoothstep(th, th + 0.03, fbm(q, vec2(3.0), 6, 21.0)));\n    rr = max(rr, src * (1.0 - float(i) / 5.0));\n  }\n  run = rr * smoothstep(0.5, 0.78, streak);\n}\n"

/** Main entry that invokes the set's `surf(vUv)` function. */
export const SURFACE_EPILOGUE = "\nvoid main(){ surf(vUv); }"

/** GLSL `surf()` bodies keyed by surface-shader name (see `SET_DEFS`). */
export const SURFACE_FNS: Record<string, string> = {
  asphalt: "\nvoid surf(vec2 uv){\n  vec4 a = vor(uv * 110.0, vec2(110.0), 1.0);\n  vec4 b = vor(uv * 230.0 + 3.0, vec2(230.0), 2.0);\n  float big = fbm(uv, vec2(3.0), 4, 5.0), mid = fbm(uv, vec2(24.0), 4, 6.0), fine = fbm(uv, vec2(300.0), 2, 7.0);\n  float jag = fbm(uv, vec2(420.0), 2, 8.0) - 0.5;\n  float sa = smoothstep(0.46, 0.3, a.x + jag * 0.3 - (a.y - a.x) * 0.2 + (1.0 - a.w) * 0.12) * step(a.z, 0.62);\n  float sb = smoothstep(0.46, 0.3, b.x + jag * 0.2 + (1.0 - b.w) * 0.15) * step(b.z, 0.85);\n  float h = max(sa * (0.45 + 0.55 * a.w), sb * 0.5 * (0.5 + 0.5 * b.w));\n  h = h * 0.6 + fine * 0.3 + mid * 0.1;\n  float wearK = smoothstep(0.3, 0.7, big);\n  float stone = sat(max(sa, sb * 0.8));\n  vec3 stA = mix(L(0.28, 0.28, 0.29), L(0.45, 0.43, 0.41), a.w); stA = mix(stA, L(0.42, 0.35, 0.28), step(0.9, a.z * 0.5 + a.w * 0.6));\n  vec3 stB = mix(L(0.26, 0.26, 0.28), L(0.44, 0.43, 0.42), b.w);\n  vec3 col = L(0.13, 0.13, 0.135) * (0.8 + 0.4 * mid);\n  col = mix(col, stB, sb * 0.7 * (0.45 + 0.55 * wearK));\n  col = mix(col, stA, sa * (0.5 + 0.45 * wearK));\n  col *= 0.8 + 0.4 * big;\n  float cn = fbm(uv + vec2(0.13, 0.4), vec2(2.0), 3, 9.0);\n  float band = smoothstep(0.016, 0.009, abs(cn - 0.5) + (fbm(uv, vec2(70.0), 2, 13.0) - 0.5) * 0.008) * smoothstep(0.4, 0.6, fbm(uv, vec2(2.0), 2, 12.0));\n  col = mix(col, L(0.075, 0.075, 0.08), band * 0.93);\n  h = mix(h, 0.74 + fine * 0.05 + sa * 0.04, band * 0.88);\n  float r = mix(0.93, 0.74, stone * (0.4 + 0.6 * wearK)); r = mix(r, 0.36, band);\n  float oil = smoothstep(0.72, 0.86, fbm(uv + 0.5, vec2(5.0), 4, 14.0)); col *= 1.0 - oil * 0.45; r = mix(r, 0.5, oil * 0.6);\n  emit(col, 1.0, h, mix(0.55, 1.0, smoothstep(0.0, 0.6, h)), r, 0.0);\n}",
  concrete: "\nvoid surf(vec2 uv){\n  float big = fbm(uv, vec2(2.0), 5, 1.0), mid = fbm(uv, vec2(12.0), 5, 2.0), fine = fbm(uv, vec2(180.0), 3, 3.0);\n  float form = fbm(uv, vec2(2.0, 7.0), 5, 4.0);\n  vec4 po = vor(uv * 70.0, vec2(70.0), 5.0); float pore = step(po.z, 0.35) * smoothstep(0.16 * po.w + 0.03, 0.02, po.x);\n  vec4 po2 = vor(uv * 260.0, vec2(260.0), 6.0); float pore2 = step(po2.z, 0.5) * smoothstep(0.3 * po2.w, 0.05, po2.x);\n  vec2 wu = uv + (vec2(fbm(uv, vec2(6.0), 3, 7.0), fbm(uv, vec2(6.0), 3, 8.0)) - 0.5) * 0.12 + (vec2(fbm(uv, vec2(48.0), 3, 17.0), fbm(uv, vec2(48.0), 3, 18.0)) - 0.5) * 0.022;\n  vec4 cr = vor(wu * 3.0, vec2(3.0), 9.0);\n  float crack = smoothstep(0.0045, 0.0012, cr.y - cr.x) * smoothstep(0.45, 0.6, fbm(uv, vec2(3.0), 2, 10.0));\n  float chip = smoothstep(0.83, 0.87, fbm(uv, vec2(7.0), 4, 11.0) + (fine - 0.5) * 0.08 + (mid - 0.5) * 0.06);\n  vec4 ag = vor(uv * 140.0, vec2(140.0), 12.0); float stone = smoothstep(0.5, 0.3, ag.x) * step(ag.z, 0.6);\n  vec2 dj = min(uv, 1.0 - uv); float jd = min(dj.x, dj.y);\n  float joint = smoothstep(0.0022, 0.0012, jd), jstain = smoothstep(0.07, 0.0, jd + (mid - 0.5) * 0.04);\n  float h = 0.6 + (mid - 0.5) * 0.25 + (fine - 0.5) * 0.12 + (form - 0.5) * 0.06;\n  h -= pore * 0.35 + pore2 * 0.08 + crack * 0.2; h = mix(h, 0.42 + stone * 0.12 + fine * 0.08, chip); h = mix(h, 0.05, joint);\n  vec3 col = L(0.53, 0.52, 0.49) * (0.72 + 0.4 * big + 0.22 * (mid - 0.5) + 0.08 * (form - 0.5));\n  col *= mix(vec3(1.04, 1.0, 0.94), vec3(0.95, 1.0, 1.05), fbm(uv, vec2(3.0), 3, 13.0));\n  float st = smoothstep(0.55, 0.8, fbm(uv, vec2(4.0), 5, 14.0)); col *= 1.0 - st * 0.3;\n  float ef = smoothstep(0.66, 0.85, fbm(uv, vec2(5.0), 4, 15.0)) * sat(fine * 1.6 - 0.2); col = mix(col, L(0.68, 0.67, 0.64), ef * 0.22);\n  col *= 1.0 - pore * 0.5 - pore2 * 0.2 - crack * 0.6;\n  vec3 agc = mix(L(0.38, 0.37, 0.35), L(0.54, 0.52, 0.47), ag.w); agc = mix(agc, L(0.46, 0.41, 0.34), step(0.45, ag.z));\n  col = mix(col, mix(L(0.4, 0.39, 0.37) * (0.8 + 0.4 * fine), agc, stone * 0.8), chip);\n  col *= 1.0 - jstain * 0.25; col = mix(col, L(0.1, 0.1, 0.1), joint);\n  float r = 0.82 + (mid - 0.5) * 0.2 - (form - 0.5) * 0.15; r = mix(r, 0.95, chip); r = mix(r, 0.62, st * 0.3);\n  float ao = 1.0 - pore * 0.5 - crack * 0.5 - joint * 0.6 - chip * 0.15;\n  float pa = smoothstep(0.40, 0.47, fbm(uv, vec2(9.0), 5, 16.0) + (mid - 0.5) * 0.2) * (1.0 - chip) * (1.0 - crack) * (1.0 - pore);\n  emit(col, pa, h, ao, r, 0.0);\n}",
  brick: "\nvoid surf(vec2 uv){\n  float rows = 24.0, cols = 8.0; float y = uv.y * rows; float row = floor(y); float x = uv.x * cols + 0.5 * mod(row, 2.0); float cl = floor(x);\n  vec2 f = vec2(fract(x), fract(y)); vec3 id = h3(vec2(cl, row), vec2(cols, rows), 1.0);\n  float ed = fbm(uv, vec2(60.0), 3, 2.0);\n  vec2 d = min(f, 1.0 - f) * vec2(225.0, 75.0);\n  float mort = 5.0 + (ed - 0.5) * 5.0; float dm = min(d.x, d.y); float brick = smoothstep(mort, mort + 3.0, dm);\n  float fine = fbm(uv, vec2(200.0), 3, 3.0), mid = fbm(uv, vec2(30.0), 4, 4.0);\n  vec3 c = mix(L(0.52, 0.27, 0.2), L(0.42, 0.2, 0.15), id.x); c = mix(c, L(0.3, 0.17, 0.15), smoothstep(0.75, 1.0, id.y)); c = mix(c, L(0.58, 0.38, 0.26), smoothstep(0.85, 1.0, id.z));\n  c *= (0.8 + 0.4 * mid) * (0.9 + 0.2 * fine);\n  float pit = smoothstep(0.7, 0.8, fbm(uv, vec2(90.0), 3, 5.0)); c *= 1.0 - pit * 0.35;\n  vec3 mc = L(0.5, 0.48, 0.44) * (0.75 + 0.5 * fine);\n  float soot = smoothstep(0.5, 0.8, fbm(uv, vec2(3.0), 4, 6.0));\n  vec3 col = mix(mc, c, brick) * (1.0 - soot * 0.35);\n  float ef = smoothstep(0.7, 0.85, fbm(uv, vec2(5.0), 4, 7.0)) * brick; col = mix(col, L(0.7, 0.68, 0.64), ef * 0.3);\n  float h = mix(0.25 + fine * 0.1, 0.7 + (mid - 0.5) * 0.15 + (fine - 0.5) * 0.1 - pit * 0.2 + (id.x - 0.5) * 0.12, brick);\n  emit(col, 1.0, h, mix(0.6, 1.0, brick) * (1.0 - pit * 0.3), mix(0.95, 0.86 + (mid - 0.5) * 0.15, brick), 0.0);\n}",
  epoxy: "\nvoid surf(vec2 uv){\n  float big = fbm(uv, vec2(3.0), 5, 1.0), mid = fbm(uv, vec2(20.0), 4, 2.0), fine = fbm(uv, vec2(250.0), 2, 3.0), mott = fbm(uv, vec2(9.0), 5, 11.0);\n  vec3 col = L(0.41, 0.445, 0.435) * (0.78 + 0.3 * big + 0.22 * (mott - 0.5));\n  col *= mix(vec3(1.03, 1.0, 0.97), vec3(0.95, 1.0, 1.03), fbm(uv, vec2(2.0), 3, 19.0));\n  vec4 ag = vor(uv * 180.0, vec2(180.0), 12.0); col *= 1.0 + (ag.w - 0.5) * 0.14 * smoothstep(0.5, 0.2, ag.x);\n  float gloss = smoothstep(0.35, 0.62, fbm(uv, vec2(5.0), 5, 4.0));          // sealer still intact\n  float lane = smoothstep(0.35, 0.65, fbm(uv, vec2(1.0, 3.0), 3, 13.0));     // traffic lanes worn matt\n  float worn = sat(1.0 - gloss * 0.85 + lane * 0.45 - 0.15);\n  float sc1 = scr(uv, 14.0, 5.0, 0.012, 0.5, 6.3, 0.7), sc2 = scr(uv, 40.0, 6.0, 0.02, 0.0, 6.3, 0.5);\n  float t1 = abs(uv.y - 0.31 - 0.06 * sin(uv.x * TAU)), t2 = abs(uv.x - 0.62 - 0.09 * sin(uv.y * TAU + 1.0));\n  float t3 = abs(uv.y - 0.74 - 0.1 * sin(uv.x * TAU * 2.0 + 2.0)), t4 = abs(uv.x - 0.2 - 0.05 * sin(uv.y * TAU + 4.0));\n  float tread = 0.6 + 0.4 * sin((uv.x + uv.y) * TAU * 90.0);\n  float tm = smoothstep(0.022, 0.016, t1) * smoothstep(0.35, 0.6, fbm(uv, vec2(8.0), 3, 7.0)) + smoothstep(0.02, 0.014, t2) * smoothstep(0.4, 0.65, fbm(uv, vec2(6.0), 3, 8.0))\n           + smoothstep(0.026, 0.018, t3) * smoothstep(0.45, 0.7, fbm(uv, vec2(5.0), 3, 14.0)) + smoothstep(0.018, 0.012, t4) * smoothstep(0.4, 0.65, fbm(uv, vec2(7.0), 3, 15.0));\n  tm = sat(tm * tread);\n  col = mix(col, L(0.1, 0.1, 0.105), tm * 0.75);\n  col *= 1.0 - worn * 0.1; col = mix(col, col * 1.25, sc1 * 0.4);\n  float dirt = smoothstep(0.55, 0.85, fbm(uv, vec2(2.0), 4, 9.0)); col = mix(col, L(0.3, 0.29, 0.26), dirt * 0.3);\n  float r = mix(0.1, 0.52, worn) + sc1 * 0.2 + sc2 * 0.15 + tm * 0.3 + dirt * 0.2 + (mid - 0.5) * 0.12 + (mott - 0.5) * 0.1;\n  float h = 0.5 + (fine - 0.5) * 0.05 + (mid - 0.5) * 0.06 - sc1 * 0.2 - sc2 * 0.08 + tm * 0.05 + (gloss - 0.5) * 0.03;\n  float chip = smoothstep(0.87, 0.9, fbm(uv, vec2(14.0), 5, 10.0) + (fine - 0.5) * 0.06); col = mix(col, L(0.44, 0.44, 0.43) * (0.75 + 0.5 * fine), chip); h -= chip * 0.3; r = mix(r, 0.85, chip);\n  emit(col, 1.0, h, 1.0 - chip * 0.2, r, 0.0);\n}",
  paint: "\nvoid surf(vec2 uv){\n  float chip, stain, run; paintDmg(uv, uP.x, chip, stain, run);\n  float shade = 0.8, baseR = 0.40;\n  \n  float fine = fbm(uv, vec2(260.0), 2, 1.0), mid = fbm(uv, vec2(16.0), 4, 2.0), big = fbm(uv, vec2(2.0), 4, 3.0);\n  float chalk = smoothstep(0.3, 0.8, fbm(uv, vec2(1.0, 2.0), 4, 4.0));\n  float dirt = smoothstep(0.42, 0.85, fbm(uv, vec2(3.0, 2.0), 5, 5.0));\n  float vs1 = fbm(uv, vec2(70.0, 1.0), 3, 6.0), vs2 = fbm(uv, vec2(22.0, 1.0), 3, 16.0), vs3 = fbm(uv, vec2(9.0, 2.0), 3, 17.0);\n  float steel = smoothstep(0.55, 0.8, chip);\n  float primer = smoothstep(0.15, 0.4, chip) * (1.0 - steel);\n  float rustN = fbm(uv, vec2(60.0), 4, 7.0);\n  float fresh = steel * smoothstep(0.78, 0.86, fbm(uv, vec2(25.0), 3, 8.0));\n  vec3 rustC = mix(L(0.2, 0.135, 0.105), L(0.36, 0.23, 0.15), rustN);\n  rustC = mix(rustC, L(0.5, 0.33, 0.18), smoothstep(0.7, 0.95, fbm(uv, vec2(120.0), 2, 9.0)) * 0.5);\n  vec3 nt = vec3(0.0); float ta = shade * (0.9 + 0.2 * (mid - 0.5) + 0.2 * (big - 0.5));\n  // dirt film: broad grime + fine and broad vertical wash streaks\n  float df = sat(dirt * 0.3 + smoothstep(0.55, 0.85, vs1) * 0.3 * (0.4 + dirt) + smoothstep(0.55, 0.8, vs2) * 0.38 * (0.3 + dirt) + smoothstep(0.5, 0.8, vs3) * 0.2);\n  float clean = smoothstep(0.6, 0.85, 1.0 - vs2) * 0.5;            // rain-washed lighter streaks\n  float rs = sat(stain * 0.7 + run * 0.85);\n  ta *= 1.0 + clean * 0.08 - chalk * 0.06;\n  OV(vec3(0.72), chalk * 0.075 + clean * 0.02);\n  OV(L(0.24, 0.22, 0.19), df * 0.42);\n  OV(mix(L(0.3, 0.2, 0.14), L(0.44, 0.28, 0.16), rustN), rs * 0.5);\n  OV(mix(L(0.5, 0.25, 0.2), L(0.55, 0.54, 0.5), 0.35), primer);\n  OV(rustC, steel);\n  OV(L(0.55, 0.55, 0.57), fresh);\n  float h = 0.62 + (fine - 0.5) * 0.05 + (mid - 0.5) * 0.04;\n  h = mix(h, 0.5, primer); h = mix(h, 0.36 + rustN * 0.14, steel); h += rs * 0.02 * rustN;\n  float r = baseR + chalk * 0.26 + df * 0.3 - clean * 0.06 + (mid - 0.5) * 0.14 + (big - 0.5) * 0.1; r = mix(r, 0.75, primer); r = mix(r, 0.92, steel); r = mix(r, 0.35, fresh); r = mix(r, 0.72, rs * 0.6);\n  float m = fresh * 0.95 + (steel - fresh) * 0.15;\n  float ao = 1.0 - steel * 0.25 - primer * 0.1;\n\n  emit(nt, ta, h, ao, r, m);\n}",
  hazard: "\nvoid surf(vec2 uv){\n  float chip, stain, run; paintDmg(uv, 1.4, chip, stain, run);\n  float shade = 1.0, baseR = 0.5;\n  \n  float fine = fbm(uv, vec2(260.0), 2, 1.0), mid = fbm(uv, vec2(16.0), 4, 2.0), big = fbm(uv, vec2(2.0), 4, 3.0);\n  float chalk = smoothstep(0.3, 0.8, fbm(uv, vec2(1.0, 2.0), 4, 4.0));\n  float dirt = smoothstep(0.42, 0.85, fbm(uv, vec2(3.0, 2.0), 5, 5.0));\n  float vs1 = fbm(uv, vec2(70.0, 1.0), 3, 6.0), vs2 = fbm(uv, vec2(22.0, 1.0), 3, 16.0), vs3 = fbm(uv, vec2(9.0, 2.0), 3, 17.0);\n  float steel = smoothstep(0.55, 0.8, chip);\n  float primer = smoothstep(0.15, 0.4, chip) * (1.0 - steel);\n  float rustN = fbm(uv, vec2(60.0), 4, 7.0);\n  float fresh = steel * smoothstep(0.78, 0.86, fbm(uv, vec2(25.0), 3, 8.0));\n  vec3 rustC = mix(L(0.2, 0.135, 0.105), L(0.36, 0.23, 0.15), rustN);\n  rustC = mix(rustC, L(0.5, 0.33, 0.18), smoothstep(0.7, 0.95, fbm(uv, vec2(120.0), 2, 9.0)) * 0.5);\n  vec3 nt = vec3(0.0); float ta = shade * (0.9 + 0.2 * (mid - 0.5) + 0.2 * (big - 0.5));\n  // dirt film: broad grime + fine and broad vertical wash streaks\n  float df = sat(dirt * 0.3 + smoothstep(0.55, 0.85, vs1) * 0.3 * (0.4 + dirt) + smoothstep(0.55, 0.8, vs2) * 0.38 * (0.3 + dirt) + smoothstep(0.5, 0.8, vs3) * 0.2);\n  float clean = smoothstep(0.6, 0.85, 1.0 - vs2) * 0.5;            // rain-washed lighter streaks\n  float rs = sat(stain * 0.7 + run * 0.85);\n  ta *= 1.0 + clean * 0.08 - chalk * 0.06;\n  OV(vec3(0.72), chalk * 0.075 + clean * 0.02);\n  OV(L(0.24, 0.22, 0.19), df * 0.42);\n  OV(mix(L(0.3, 0.2, 0.14), L(0.44, 0.28, 0.16), rustN), rs * 0.5);\n  OV(mix(L(0.5, 0.25, 0.2), L(0.55, 0.54, 0.5), 0.35), primer);\n  OV(rustC, steel);\n  OV(L(0.55, 0.55, 0.57), fresh);\n  float h = 0.62 + (fine - 0.5) * 0.05 + (mid - 0.5) * 0.04;\n  h = mix(h, 0.5, primer); h = mix(h, 0.36 + rustN * 0.14, steel); h += rs * 0.02 * rustN;\n  float r = baseR + chalk * 0.26 + df * 0.3 - clean * 0.06 + (mid - 0.5) * 0.14 + (big - 0.5) * 0.1; r = mix(r, 0.75, primer); r = mix(r, 0.92, steel); r = mix(r, 0.35, fresh); r = mix(r, 0.72, rs * 0.6);\n  float m = fresh * 0.95 + (steel - fresh) * 0.15;\n  float ao = 1.0 - steel * 0.25 - primer * 0.1;\n\n  float s = fract((uv.x + uv.y) * 5.0);\n  float yel = smoothstep(0.244, 0.256, abs(s - 0.5) + (fbm(uv, vec2(80.0), 2, 41.0) - 0.5) * 0.02);\n  vec3 pc = mix(L(0.1, 0.1, 0.11), L(0.86, 0.66, 0.1), yel);\n  emit(nt + pc * ta, 1.0, h, ao, r, m);\n}",
  hull: "\nvoid surf(vec2 uv){\n  float ry = uv.y * 2.0; float row = floor(ry); float fy = fract(ry); float sx = fract(uv.x + 0.5 * mod(row, 2.0));\n  float dh = min(fy, 1.0 - fy) * 2.0, dv = min(sx, 1.0 - sx) * 4.0; float dseam = min(dh, dv);\n  float wn = fbm(uv, vec2(200.0), 2, 1.0);\n  float bead = smoothstep(0.012, 0.004, dseam + (wn - 0.5) * 0.004);\n  float ripple = 0.75 + 0.25 * sin((uv.x + uv.y) * TAU * 400.0);\n  float dish = cos(uv.x * TAU * 8.0) * 0.5 + 0.5;\n  float big = fbm(uv, vec2(2.0), 4, 2.0), mid = fbm(uv, vec2(14.0), 4, 3.0), fine = fbm(uv, vec2(220.0), 2, 4.0);\n  float roller = fbm(uv, vec2(120.0, 30.0), 3, 5.0);\n  float seamK = smoothstep(0.12, 0.0, dseam);\n  float pit = fbm(uv, vec2(70.0), 4, 7.0);\n  float rust = smoothstep(0.72, 0.79, fbm(uv, vec2(10.0), 5, 6.0) + seamK * 0.2);\n  rust *= smoothstep(0.3, 0.5, pit + rust * 0.3);\n  float streak = fbm(uv, vec2(110.0, 1.0), 3, 8.0);\n  float wp = 0.0;\n  for (int i = 1; i <= 4; i++){\n    vec2 q = uv + vec2(0.0, float(i) * 0.03); float qy = fract(q.y * 2.0);\n    float qs = smoothstep(0.02, 0.0, min(qy, 1.0 - qy) * 2.0); float qr = smoothstep(0.72, 0.79, fbm(q, vec2(10.0), 5, 6.0));\n    wp = max(wp, max(qs * 0.7, qr) * (1.0 - float(i) / 5.0));\n  }\n  float weep = wp * smoothstep(0.4, 0.75, streak);\n  float salt = smoothstep(0.6, 0.85, fbm(uv, vec2(3.0, 9.0), 4, 9.0));\n  vec3 nt = vec3(0.0); float ta = 0.82 * (0.88 + 0.2 * (big - 0.5) + 0.14 * (mid - 0.5) + 0.08 * (roller - 0.5));\n  OV(vec3(0.6), salt * 0.025 * (0.5 + roller));\n  OV(L(0.45, 0.27, 0.14), weep * 0.7);\n  OV(mix(L(0.25, 0.16, 0.11), L(0.5, 0.31, 0.17), pit), rust);\n  float h = 0.5 + (roller - 0.5) * 0.05 + (fine - 0.5) * 0.03 + bead * 0.35 * ripple + (dish - 0.5) * 0.1 - rust * 0.08 * (1.0 - pit);\n  float r = 0.5 + (mid - 0.5) * 0.15 + salt * 0.2; r = mix(r, 0.9, rust); r = mix(r, 0.7, weep * 0.5);\n  emit(nt, ta, h, 1.0 - rust * 0.2 - smoothstep(0.03, 0.012, dseam) * (1.0 - bead) * 0.3, r, rust * 0.1);\n}",
  galv: "\nvoid surf(vec2 uv){\n  vec2 wu = uv + (vec2(fbm(uv, vec2(8.0), 2, 1.0), fbm(uv, vec2(8.0), 2, 2.0)) - 0.5) * 0.03;\n  vec4 a = vor(wu * 22.0, vec2(22.0), 3.0); vec4 b = vor(wu * 50.0 + 1.5, vec2(50.0), 4.0);\n  float sp = mix(a.w, b.w, 0.35);\n  float edge = smoothstep(0.0, 0.08, a.y - a.x);\n  float big = fbm(uv, vec2(2.0), 4, 5.0), fine = fbm(uv, vec2(200.0), 2, 6.0), mid = fbm(uv, vec2(20.0), 4, 7.0);\n  vec3 col = vec3(0.56, 0.58, 0.6) * (0.72 + 0.4 * sp) * (0.92 + 0.16 * big);\n  float wr = smoothstep(0.55, 0.85, fbm(uv, vec2(6.0), 5, 8.0)) * (0.4 + 0.6 * fbm(uv, vec2(90.0), 3, 10.0));\n  col = mix(col, L(0.74, 0.74, 0.72), wr * 0.4);\n  float rs = rustMask(uv, vec2(9.0), 0.8, 9.0);\n  col = mix(col, L(0.42, 0.27, 0.16) * (0.7 + 0.6 * fine), rs);\n  float r = 0.3 + 0.28 * sp + (mid - 0.5) * 0.15 + wr * 0.3; r = mix(r, 0.9, rs);\n  float h = 0.5 + (sp - 0.5) * 0.08 * edge + (fine - 0.5) * 0.04 + wr * 0.05 * fine - (1.0 - edge) * 0.03;\n  emit(col, 1.0, h, 1.0, r, 1.0 - wr * 0.45 - rs * 0.9);\n}",
  metal: "\nvoid surf(vec2 uv){\n  float big = fbm(uv, vec2(2.0), 5, 1.0), mid = fbm(uv, vec2(18.0), 4, 2.0), fine = fbm(uv, vec2(240.0), 2, 3.0);\n  float smudge = fbm(uv, vec2(5.0, 7.0), 5, 4.0);\n  float s1 = scr(uv, 9.0, 5.0, 0.006, 0.2, 6.3, 0.6), s2 = scr(uv, 30.0, 6.0, 0.012, 1.0, 6.3, 0.5), s3 = scr(uv, 70.0, 7.0, 0.03, 2.0, 6.3, 0.4);\n  float sc = sat(max(s1, max(s2 * 0.8, s3 * 0.5)));\n  float rust = rustMask(uv, vec2(12.0), 0.74, 8.0) * uP.x;\n  float scale_ = smoothstep(0.4, 0.7, fbm(uv, vec2(7.0), 4, 10.0));\n  vec3 nt = vec3(0.0); float ta = 0.95 * (0.85 + 0.2 * (big - 0.5) + 0.16 * (mid - 0.5)) * (1.0 - scale_ * 0.18);\n  OV(vec3(0.55, 0.56, 0.58), sc * 0.3);\n  OV(mix(L(0.27, 0.17, 0.12), L(0.5, 0.31, 0.17), fbm(uv, vec2(90.0), 3, 11.0)), rust);\n  float r = 0.42 + (smudge - 0.5) * 0.3 + (mid - 0.5) * 0.1 - sc * 0.15 + scale_ * 0.08; r = mix(r, 0.9, rust);\n  float h = 0.5 + (fine - 0.5) * 0.04 + (mid - 0.5) * 0.04 - sc * 0.12 + rust * 0.08 * fine;\n  emit(nt, ta, h, 1.0 - rust * 0.2, r, 1.0 - rust * 0.85);\n}",
  brushed: "\nvoid surf(vec2 uv){\n  float l1 = fbm(uv, vec2(2.0, 300.0), 3, 1.0), l2 = fbm(uv, vec2(6.0, 120.0), 3, 2.0), l3 = fbm(uv, vec2(1.0, 500.0), 2, 12.0);\n  float big = fbm(uv, vec2(3.0), 4, 3.0), smudge = fbm(uv, vec2(6.0), 5, 4.0);\n  float sc = scr(uv, 12.0, 5.0, 0.008, 0.6, 6.3, 0.4);\n  float tar = smoothstep(0.45, 0.9, fbm(uv, vec2(5.0), 5, 6.0));\n  vec3 nt = vec3(0.0); float ta = 0.95 * (0.82 + 0.16 * (l1 - 0.5) + 0.14 * (l2 - 0.5) + 0.1 * (big - 0.5)) * (1.0 - tar * 0.13);\n  OV(vec3(0.7), sc * 0.2);\n  float r = 0.3 + (l1 - 0.5) * 0.2 + (smudge - 0.5) * 0.2 + tar * 0.18 - sc * 0.08;\n  float h = 0.5 + (l1 - 0.5) * 0.2 + (l3 - 0.5) * 0.2 + (l2 - 0.5) * 0.1 - sc * 0.2;\n  emit(nt, ta, h, 1.0, r, 1.0);\n}",
  rust: "\nvoid surf(vec2 uv){\n  vec2 wu = uv + (vec2(fbm(uv, vec2(5.0), 3, 1.0), fbm(uv, vec2(5.0), 3, 2.0)) - 0.5) * 0.08;\n  float n = fbm(wu, vec2(6.0), 7, 3.0);\n  float fl = fbm(wu, vec2(11.0), 6, 4.0);\n  float tf = fract(fl * 4.0); float layer = floor(fl * 4.0) / 4.0 + smoothstep(0.0, 0.45, tf) * 0.25;\n  float flakeEdge = smoothstep(0.1, 0.0, tf) * smoothstep(0.4, 0.6, fbm(uv, vec2(9.0), 3, 14.0));\n  vec4 pv = vor(uv * 70.0, vec2(70.0), 5.0); float pit = step(pv.z, 0.5) * smoothstep(0.35 * pv.w + 0.05, 0.03, pv.x);\n  vec4 pv2 = vor(uv * 190.0, vec2(190.0), 15.0); float speck = smoothstep(0.35, 0.1, pv2.x) * step(pv2.z, 0.4);\n  float grain = fbm(uv, vec2(220.0), 3, 6.0);\n  float scaleI = smoothstep(0.75, 0.8, fbm(wu, vec2(4.0), 5, 7.0) + (grain - 0.5) * 0.1);\n  float h = 0.25 + layer * 0.4 + (n - 0.5) * 0.3 + (grain - 0.5) * 0.14 - pit * 0.2 + speck * 0.04;\n  h = mix(h, 0.8 + (grain - 0.5) * 0.04, scaleI);\n  float t = sat(layer * 0.5 + n * 0.55 + (grain - 0.5) * 0.35);\n  vec3 c = mix(L(0.26, 0.17, 0.13), L(0.4, 0.25, 0.16), smoothstep(0.25, 0.6, t));\n  float bloom = smoothstep(0.55, 0.85, fbm(uv, vec2(7.0), 5, 8.0));\n  c = mix(c, L(0.55, 0.34, 0.17), bloom * (0.35 + 0.65 * smoothstep(0.4, 0.7, t)));\n  c = mix(c, L(0.62, 0.45, 0.25), smoothstep(0.7, 0.95, fbm(uv, vec2(34.0), 4, 18.0)) * 0.4);\n  c = mix(c, L(0.2, 0.14, 0.12), sat(flakeEdge * 0.6 + pit * 0.7));\n  c *= (0.8 + 0.4 * grain) * (0.9 + 0.2 * speck);\n  float streak = fbm(uv, vec2(60.0, 2.0), 3, 9.0); c = mix(c, L(0.5, 0.31, 0.17), smoothstep(0.55, 0.8, streak) * 0.2);\n  c = mix(c, L(0.3, 0.3, 0.33) * (0.8 + 0.4 * grain), scaleI);\n  float r = 0.9 + (grain - 0.5) * 0.15 - bloom * 0.06; r = mix(r, 0.55, scaleI);\n  emit(c, 1.0, h, 1.0 - pit * 0.4 - flakeEdge * 0.25, r, scaleI * 0.35);\n}",
  diamond: "\nvoid surf(vec2 uv){\n  vec2 p = uv * 12.0; vec2 i = floor(p); vec2 q = fract(p) - 0.5; float par = mod(i.x + i.y, 2.0);\n  vec2 d = (par < 0.5 ? vec2(q.x + q.y, q.x - q.y) : vec2(q.x - q.y, q.x + q.y)) * 0.7071;\n  float e = length(d * vec2(1.0 / 0.46, 1.0 / 0.13));\n  float loz = smoothstep(1.0, 0.55, e), top = smoothstep(0.75, 0.4, e);\n  float big = fbm(uv, vec2(2.0), 4, 1.0), mid = fbm(uv, vec2(16.0), 4, 2.0), fine = fbm(uv, vec2(200.0), 2, 3.0);\n  float wear = smoothstep(0.3, 0.7, big);\n  float grime = (1.0 - loz) * smoothstep(0.3, 0.65, fbm(uv, vec2(8.0), 4, 4.0));\n  float sc = scr(uv, 20.0, 5.0, 0.02, 0.0, 6.3, 0.5);\n  vec3 col = vec3(0.42, 0.43, 0.45) * (0.85 + 0.3 * (mid - 0.5));\n  col = mix(col, vec3(0.68, 0.69, 0.7), top * (0.4 + 0.6 * wear));\n  col = mix(col, L(0.22, 0.19, 0.16), grime * 0.8);\n  float rust = smoothstep(0.7, 0.86, fbm(uv, vec2(10.0), 5, 6.0) + (fine - 0.5) * 0.12) * (1.0 - top) * (0.6 + 0.4 * fine); col = mix(col, L(0.42, 0.27, 0.16) * (0.7 + 0.6 * fine), rust);\n  float r = 0.5 + (mid - 0.5) * 0.15; r = mix(r, 0.22, top * (0.4 + 0.6 * wear)); r = mix(r, 0.85, grime); r = mix(r, 0.9, rust); r -= sc * 0.1;\n  float h = 0.2 + loz * 0.7 + (fine - 0.5) * 0.03 - sc * 0.03 * top;\n  emit(col, 1.0, h, mix(1.0, 0.6, smoothstep(1.5, 1.0, e) * (1.0 - loz)), r, 1.0 - grime * 0.8 - rust * 0.9);\n}",
  corrugated: "\nvoid surf(vec2 uv){\n  float w = uv.x * 10.0; float cz = 0.5 + 0.5 * cos(w * TAU);\n  float big = fbm(uv, vec2(2.0), 4, 1.0), fine = fbm(uv, vec2(160.0, 480.0), 2, 3.0);\n  float streak = fbm(uv, vec2(40.0, 1.0), 3, 6.0), streak2 = fbm(uv, vec2(10.0, 1.0), 3, 16.0);\n  float lapV = smoothstep(0.004, 0.0015, abs(uv.y - 0.012) * 2.286);\n  float lapZone = smoothstep(0.32, 0.0, (uv.y - 0.012) * 2.286) * step(0.012, uv.y);       // drip end of the upper sheet\n  float fi = floor(w + 0.5); float onC = step(mod(fi, 5.0), 0.5);\n  float fd = length(vec2((w - fi) / 10.0 * 0.762, (uv.y - 0.5) * 2.286));\n  float fast = onC * smoothstep(0.008, 0.006, fd), washer = onC * smoothstep(0.014, 0.011, fd) * (1.0 - fast);\n  float rg = fbm(uv, vec2(90.0, 270.0), 3, 15.0);\n  float which = smoothstep(0.45, 0.7, fbm(uv, vec2(3.0, 1.0), 3, 5.0));\n  float rust = smoothstep(0.5, 0.95, lapZone * which * (0.55 + 0.9 * streak) + (rg - 0.5) * 0.22) * (0.5 + 0.5 * rg);\n  vec3 col = vec3(0.43, 0.47, 0.52) * (0.9 + 0.2 * (big - 0.5)) * (0.95 + 0.1 * (streak2 - 0.5));\n  col = mix(col, vec3(0.6, 0.62, 0.64), smoothstep(0.6, 0.9, streak) * 0.12);\n  float dirtV = (1.0 - cz) * smoothstep(0.4, 0.75, fbm(uv, vec2(3.0, 2.0), 4, 7.0)) * 0.5;\n  col = mix(col, L(0.25, 0.24, 0.22), dirtV * 0.6);\n  col = mix(col, mix(L(0.24, 0.16, 0.12), L(0.42, 0.28, 0.17), rg), rust);\n  col = mix(col, vec3(0.5, 0.52, 0.54), fast); col *= 1.0 - washer * 0.4;\n  col *= 1.0 - lapV * 0.5;\n  float h = cz * 0.9 + (fine - 0.5) * 0.008 + fast * 0.05 - lapV * 0.03;\n  float r = 0.5 + (streak2 - 0.5) * 0.14 + (big - 0.5) * 0.12; r = mix(r, 0.8, dirtV); r = mix(r, 0.92, rust);\n  emit(col, 1.0, h, mix(0.72, 1.0, smoothstep(0.0, 0.6, cz)) * (1.0 - lapV * 0.4), r, 0.72 * (1.0 - rust * 0.9) * (1.0 - dirtV * 0.6));\n}",
  chainlink: "\nvoid surf(vec2 uv){\n  float n = 7.0; float a = (uv.x + uv.y) * n, b = (uv.x - uv.y) * n;\n  float da = abs(fract(a) - 0.5), db = abs(fract(b) - 0.5);\n  float rw = 0.044;\n  float over = mod(floor(a) + floor(b), 2.0) < 0.5 ? 1.0 : -1.0;\n  float pa = sqrt(max(0.0, 1.0 - (da / rw) * (da / rw))), pb = sqrt(max(0.0, 1.0 - (db / rw) * (db / rw)));\n  float za = over * cos((fract(b) - 0.5) * 3.14159), zb = -over * cos((fract(a) - 0.5) * 3.14159);\n  float ha = da < rw ? 0.45 + 0.2 * za + 0.3 * pa : 0.0, hb = db < rw ? 0.45 + 0.2 * zb + 0.3 * pb : 0.0;\n  float px = uTexel * n * 1.41421;\n  float alpha = max(smoothstep(rw + px * 0.5, rw - px * 0.5, da), smoothstep(rw + px * 0.5, rw - px * 0.5, db));\n  float fine = fbm(uv, vec2(120.0), 3, 1.0);\n  vec3 col = vec3(0.6, 0.62, 0.64) * (0.8 + 0.3 * fine);\n  float rust = smoothstep(0.62, 0.75, fbm(uv, vec2(9.0), 4, 3.0)); col = mix(col, L(0.42, 0.26, 0.15), rust * 0.8);\n  emit(col, alpha, max(ha, hb), 1.0, mix(0.4 + 0.2 * fine, 0.9, rust), 1.0 - rust * 0.9);\n}",
  gunmetal: "\nvoid surf(vec2 uv){\n  float fine = fbm(uv, vec2(160.0), 3, 1.0), mid = fbm(uv, vec2(12.0), 4, 2.0), big = fbm(uv, vec2(2.0), 4, 3.0);\n  vec4 g = vor(uv * 200.0, vec2(200.0), 4.0);\n  float wear = smoothstep(0.66, 0.92, fbm(uv, vec2(4.0), 5, 5.0) + (fine - 0.5) * 0.1) * uP.x;\n  float s1 = scr(uv, 8.0, 6.0, 0.005, 0.3, 6.3, 0.3), s2 = scr(uv, 24.0, 7.0, 0.011, 1.2, 6.3, 0.32), s3 = scr(uv, 60.0, 8.0, 0.03, 0.0, 6.3, 0.3);\n  float sc = sat(max(s1 * uP.x, max(s2 * 0.8, s3 * 0.6)));\n  float bright = sat(wear * 0.22 + sc * (0.3 + 0.4 * uP.x));\n  float oil = smoothstep(0.4, 0.75, fbm(uv, vec2(3.0, 5.0), 4, 9.0));\n  vec3 nt = vec3(0.0); float ta = 0.9 * (0.8 + 0.25 * (mid - 0.5) + 0.2 * (g.w - 0.5) + 0.15 * (big - 0.5));\n  OV(vec3(0.42, 0.42, 0.44), bright * 0.6);\n  float r = 0.58 + (g.w - 0.5) * 0.12 + (mid - 0.5) * 0.1 - oil * 0.14 - wear * 0.14; r = mix(r, 0.3, bright * 0.8);\n  float h = 0.5 + (g.x - 0.5) * 0.12 + (fine - 0.5) * 0.1 - sc * 0.25 - wear * 0.05;\n  emit(nt, ta, h, 1.0 - sc * 0.1, r, mix(0.75, 1.0, bright));\n}",
  polymer: "\nvoid surf(vec2 uv){\n  vec4 g = vor(uv * 40.0, vec2(40.0), 1.0); vec4 g2 = vor(uv * 90.0 + 0.5, vec2(90.0), 2.0);\n  float fine = fbm(uv, vec2(120.0), 2, 3.0), big = fbm(uv, vec2(3.0), 4, 4.0);\n  float stip = smoothstep(0.6, 0.1, g.x) * (0.5 + 0.5 * g.w) * 0.7 + smoothstep(0.6, 0.1, g2.x) * 0.3;\n  float scuff = smoothstep(0.62, 0.8, fbm(uv, vec2(4.0), 5, 5.0));\n  float sc = scr(uv, 10.0, 6.0, 0.01, 0.5, 6.3, 0.4);\n  vec3 nt = vec3(0.0); float ta = 0.92 * (0.9 + 0.12 * (big - 0.5) + 0.08 * (fine - 0.5));\n  OV(vec3(0.45), sc * 0.25 + scuff * 0.06);\n  float h = 0.3 + stip * 0.6 * (1.0 - scuff * 0.6) + (fine - 0.5) * 0.05 - sc * 0.2;\n  float r = 0.62 + (stip - 0.5) * 0.1 + (big - 0.5) * 0.1 - scuff * 0.22 + sc * 0.1;\n  emit(nt, ta, h, 0.8 + 0.2 * stip, r, 0.0);\n}",
  carbon: "\nvoid surf(vec2 uv){\n  vec2 p = uv * 12.0; vec2 i = floor(p), q = fract(p);\n  float warpTop = step(mod(i.x - i.y + 400.0, 4.0), 1.5);\n  float prof = warpTop > 0.5 ? sin(q.x * 3.14159) : sin(q.y * 3.14159);\n  float fib = warpTop > 0.5 ? fbm(uv, vec2(240.0, 12.0), 2, 1.0) : fbm(uv, vec2(12.0, 240.0), 2, 5.0);\n  float h = 0.35 + 0.5 * pow(prof, 0.6) + (fib - 0.5) * 0.12;\n  vec3 col = vec3(0.035, 0.036, 0.04) * (0.7 + 0.6 * fib) * (warpTop > 0.5 ? 1.0 : 0.8);\n  float big = fbm(uv, vec2(2.0), 3, 2.0);\n  emit(col, 1.0, h, 0.6 + 0.4 * prof, 0.32 + (fib - 0.5) * 0.2 + (big - 0.5) * 0.1, 0.0);\n}",
  fabric: "\nvoid surf(vec2 uv){\n  float f = 36.0; vec2 p = uv * f; vec2 i = floor(p), q = fract(p);\n  float top = mod(i.x + i.y, 2.0);\n  float pw = sin(q.x * 3.14159), pf = sin(q.y * 3.14159);\n  float h = top > 0.5 ? pw * (0.6 + 0.4 * pf) : pf * (0.6 + 0.4 * pw) * 0.85;\n  float fz = fbm(uv, vec2(150.0), 3, 1.0), big = fbm(uv, vec2(2.0), 4, 2.0);\n  float thr = h3(vec2(top > 0.5 ? i.x : i.y, top), vec2(f), 3.0).x;\n  float ta = 0.9 * (0.55 + 0.45 * h) * (0.85 + 0.2 * (thr - 0.5) + 0.2 * (fz - 0.5) + 0.2 * (big - 0.5));\n  emit(vec3(0.0), ta, 0.2 + h * 0.7 + (fz - 0.5) * 0.15, 0.5 + 0.5 * h, 0.92, 0.0);\n}",
  armor: "\nvoid surf(vec2 uv){\n  float chip, stain, run; paintDmg(uv, 0.5, chip, stain, run);\n  float fine = fbm(uv, vec2(200.0), 2, 1.0), mid = fbm(uv, vec2(14.0), 4, 2.0), big = fbm(uv, vec2(2.0), 4, 3.0);\n  float grime = smoothstep(0.45, 0.8, fbm(uv, vec2(3.0, 4.0), 5, 4.0)); float sc = scr(uv, 14.0, 5.0, 0.008, 0.4, 6.3, 0.5);\n  float sub = smoothstep(0.5, 0.75, chip), prim = smoothstep(0.15, 0.4, chip) * (1.0 - sub);\n  vec3 nt = vec3(0.0); float ta = 0.85 * (0.92 + 0.14 * (mid - 0.5) + 0.1 * (big - 0.5));\n  OV(L(0.2, 0.18, 0.15), grime * 0.07 * (0.5 + fine));\n  OV(vec3(0.55), sc * 0.3);\n  OV(L(0.5, 0.5, 0.47), prim);\n  float wv = fbm(uv, vec2(160.0, 8.0), 2, 6.0);\n  OV(L(0.4, 0.38, 0.33) * (0.6 + 0.8 * wv), sub);\n  float h = 0.6 + (fine - 0.5) * 0.04 + (mid - 0.5) * 0.03 - prim * 0.1 - sub * 0.25 - sc * 0.08;\n  float r = 0.36 + (mid - 0.5) * 0.1 + grime * 0.1 + sc * 0.15; r = mix(r, 0.6, prim); r = mix(r, 0.75, sub);\n  emit(nt, ta, h, 1.0 - sub * 0.2, r, 0.0);\n}",
  wood: "\nvoid surf(vec2 uv){\n  vec4 kv = vor(uv * vec2(2.0, 4.0), vec2(2.0, 4.0), 1.0); float isK = step(kv.z, 0.3);\n  float knot = isK * smoothstep(0.2, 0.0, length((kv.x) * vec2(1.0))), core = isK * smoothstep(0.05, 0.03, kv.x);\n  float wob = fbm(uv, vec2(1.0, 3.0), 3, 2.0);\n  float ring = fract(uv.y * 44.0 + (wob - 0.5) * 2.4 + knot * knot * 4.0 + (fbm(uv, vec2(4.0, 30.0), 2, 12.0) - 0.5) * 0.35);\n  float late = smoothstep(0.5, 0.92, ring) * (1.0 - smoothstep(0.92, 1.0, ring));\n  float fib = fbm(uv, vec2(3.0, 260.0), 3, 3.0), fib2 = fbm(uv, vec2(8.0, 90.0), 3, 4.0);\n  float saw = 0.5 + 0.5 * sin((uv.x + 0.02 * sin(uv.y * TAU * 2.0)) * TAU * 240.0);\n  float sawK = smoothstep(0.35, 0.7, fbm(uv, vec2(3.0), 3, 5.0));\n  float grey = smoothstep(0.2, 0.68, fbm(uv, vec2(2.0, 3.0), 5, 6.0));\n  float crack = smoothstep(0.84, 0.87, fbm(uv, vec2(2.0, 110.0), 3, 7.0)) * smoothstep(0.45, 0.65, fbm(uv, vec2(5.0, 3.0), 3, 8.0));\n  vec3 early = L(0.58, 0.49, 0.38), lateC = L(0.36, 0.28, 0.2);\n  float bigv = fbm(uv, vec2(1.0, 2.0), 3, 21.0);\n  vec3 col = mix(early, lateC, late * 0.9) * (0.85 + 0.6 * (fib - 0.5) + 0.4 * (fib2 - 0.5)) * (0.78 + 0.44 * bigv);\n  col = mix(col, lateC * 0.8, knot * 0.5); col = mix(col, L(0.28, 0.17, 0.09), core);\n  col = mix(col, L(0.47, 0.465, 0.45) * (0.7 + 0.6 * fib) * (1.0 - late * 0.3), grey * 0.82);\n  float dirt = smoothstep(0.55, 0.85, fbm(uv, vec2(4.0), 5, 9.0)); col *= 1.0 - dirt * 0.35;\n  col *= 1.0 - crack * 0.55;\n  float h = 0.5 + (fib - 0.5) * 0.4 + (late - 0.5) * 0.2 - (saw - 0.5) * 0.12 * sawK + (fib2 - 0.5) * 0.15 - crack * 0.3 + core * 0.05;\n  emit(col, 1.0, h, 1.0 - crack * 0.5, 0.82 + (fib - 0.5) * 0.15 + grey * 0.08 - core * 0.15, 0.0);\n}",
  plastic: "\nvoid surf(vec2 uv){\n  float fine = fbm(uv, vec2(220.0), 3, 1.0), mid = fbm(uv, vec2(14.0), 4, 2.0), big = fbm(uv, vec2(2.0), 4, 3.0);\n  float scuff = smoothstep(0.55, 0.75, fbm(uv, vec2(5.0, 8.0), 5, 4.0));\n  float s1 = scr(uv, 7.0, 5.0, 0.005, 0.2, 6.3, 0.35), s2 = scr(uv, 22.0, 6.0, 0.012, 1.0, 6.3, 0.3), s3 = scr(uv, 50.0, 7.0, 0.03, 2.0, 6.3, 0.25);\n  float sc = sat(max(s1, max(s2 * 0.8, s3 * 0.5)));\n  float dirt = smoothstep(0.5, 0.85, fbm(uv, vec2(3.0), 5, 8.0));\n  vec3 nt = vec3(0.0); float ta = 0.9 * (0.92 + 0.1 * (mid - 0.5) + 0.1 * (big - 0.5));\n  OV(vec3(0.6), sc * 0.22 + scuff * 0.03 * fine);\n  OV(L(0.25, 0.22, 0.18), dirt * 0.4);\n  float h = 0.5 + (fine - 0.5) * 0.12 + (mid - 0.5) * 0.04 - sc * 0.25;\n  emit(nt, ta, h, 1.0, 0.42 + (fine - 0.5) * 0.08 + scuff * 0.2 + sc * 0.2 + dirt * 0.2, 0.0);\n}",
  tarp: "\nvoid surf(vec2 uv){\n  vec2 wu = uv + (vec2(fbm(uv, vec2(2.0), 3, 1.0), fbm(uv, vec2(2.0), 3, 2.0)) - 0.5) * 0.12;\n  float f1 = 1.0 - abs(gn(wu * vec2(2.0, 7.0), vec2(2.0, 7.0), 3.0)) * 2.4;        // long drape folds\n  float f2 = 1.0 - abs(gn(wu * vec2(5.0, 13.0) + 2.0, vec2(5.0, 13.0), 4.0)) * 2.4; // finer wrinkles\n  f1 = smoothstep(0.0, 1.0, sat(f1)); f2 = smoothstep(0.2, 1.0, sat(f2));\n  float bill = fbm(wu, vec2(2.0, 3.0), 3, 5.0);\n  float scrim = max(smoothstep(0.42, 0.5, abs(fract(uv.x * 200.0) - 0.5)), smoothstep(0.42, 0.5, abs(fract(uv.y * 200.0) - 0.5)));\n  float fine = fbm(uv, vec2(240.0), 2, 6.0), mid = fbm(uv, vec2(14.0), 4, 7.0);\n  float h = 0.25 + bill * 0.35 + f1 * 0.22 + f2 * 0.07 + scrim * 0.02 + (fine - 0.5) * 0.012;\n  float dirt = smoothstep(0.5, 0.85, fbm(uv, vec2(4.0), 5, 8.0) + (0.5 - f1) * 0.08);\n  vec3 nt = vec3(0.0); float ta = 0.9 * (0.88 + 0.14 * (mid - 0.5)) * (1.0 - scrim * 0.06);\n  OV(vec3(0.5), smoothstep(0.85, 1.0, f1) * 0.03);\n  OV(L(0.3, 0.27, 0.22), dirt * 0.3);\n  emit(nt, ta, h, 0.9 + 0.1 * smoothstep(0.1, 0.7, f1), 0.48 + (mid - 0.5) * 0.15 + dirt * 0.25, 0.0);\n}",
  cardboard: "\nvoid surf(vec2 uv){\n  float fl = 0.5 + 0.5 * cos(uv.y * TAU * 140.0);\n  float fib = fbm(uv, vec2(40.0, 160.0), 3, 1.0), fine = fbm(uv, vec2(250.0), 2, 2.0), big = fbm(uv, vec2(2.0), 4, 3.0);\n  float sn = fbm(uv, vec2(3.0), 5, 4.0); float damp = smoothstep(0.62, 0.72, sn); float tide = smoothstep(0.61, 0.64, sn) * (1.0 - smoothstep(0.64, 0.7, sn));\n  float crease = smoothstep(0.012, 0.004, abs(fbm(uv, vec2(2.0), 2, 5.0) - 0.5)) * smoothstep(0.5, 0.7, fbm(uv, vec2(3.0), 2, 6.0));\n  vec3 col = L(0.66, 0.52, 0.36) * (0.85 + 0.2 * (fib - 0.5) + 0.12 * (fine - 0.5) + 0.2 * (big - 0.5)) * (0.97 + 0.06 * fl);\n  col *= (1.0 - damp * 0.3) * (1.0 - tide * 0.18); col = mix(col, col * 1.25, crease * 0.5);\n  col *= 1.0 - smoothstep(0.8, 0.9, fbm(uv, vec2(120.0), 2, 7.0)) * 0.2;\n  float h = 0.5 + (fl - 0.5) * 0.12 + (fib - 0.5) * 0.15 + (fine - 0.5) * 0.08 - crease * 0.3 + damp * 0.2 * (fbm(uv, vec2(20.0), 3, 8.0) - 0.5);\n  emit(col, 1.0, h, 1.0 - crease * 0.3, 0.9 - damp * 0.2 + (fib - 0.5) * 0.1, 0.0);\n}",
  rope: "\nvoid surf(vec2 uv){\n  float a = (uv.x + uv.y) * 4.0; float prof = sin(fract(a) * 3.14159);\n  float fib = fbm(uv, vec2(60.0), 3, 1.0);\n  float yarn = 0.5 + 0.5 * sin((uv.x - uv.y) * 4.0 * TAU * 5.0 + 2.0 * sin(a * TAU));\n  float h = pow(prof, 0.7) * 0.8 + yarn * 0.1 + (fib - 0.5) * 0.15;\n  vec3 col = L(0.66, 0.6, 0.46) * (0.6 + 0.4 * prof) * (0.85 + 0.3 * (fib - 0.5)) * (0.92 + 0.16 * yarn);\n  float dirt = smoothstep(0.4, 0.8, fbm(uv, vec2(3.0), 4, 2.0)); col = mix(col, L(0.25, 0.22, 0.18), dirt * 0.5 * (1.0 - prof * 0.5));\n  emit(col, 1.0, h, 0.45 + 0.55 * prof, 0.95, 0.0);\n}",
  tire: "\nvoid surf(vec2 uv){\n  float sv = fract(uv.y + 0.5) - 0.5; float v = abs(sv) * 2.0; float u = uv.x;\n  float zig = 0.03 * abs(fract(u * 10.0) - 0.5) * 2.0;\n  float g1 = smoothstep(0.035, 0.02, abs(v - 0.36 - zig)), g0 = smoothstep(0.03, 0.018, abs(v - zig * 0.5));\n  float lat = smoothstep(0.06, 0.03, abs(fract(u * 10.0 + v * 1.2 * sign(sv)) - 0.5)) * step(0.4, v) * step(v, 0.8);\n  float sipe = smoothstep(0.012, 0.005, abs(fract(u * 20.0 + v * 0.8) - 0.5)) * step(0.05, v) * step(v, 0.33);\n  float groove = sat(max(max(g0, g1), max(lat, sipe * 0.6)));\n  float side = smoothstep(0.84, 0.9, v);\n  float rib = (0.5 + 0.5 * cos(v * TAU * 14.0)) * side;\n  float fine = fbm(uv, vec2(200.0, 120.0), 3, 1.0), mid = fbm(uv, vec2(10.0, 6.0), 4, 2.0);\n  float h = (1.0 - groove) * (1.0 - side) * 0.8 + side * (0.35 + rib * 0.1) + (fine - 0.5) * 0.04;\n  float dust = smoothstep(0.4, 0.75, fbm(uv, vec2(4.0, 3.0), 5, 3.0));\n  vec3 col = vec3(0.022) * (0.8 + 0.5 * (mid - 0.5)); col = mix(col, L(0.22, 0.2, 0.17), dust * 0.25 + groove * (1.0 - side) * 0.2);\n  emit(col, 1.0, h, 1.0 - groove * 0.5 * (1.0 - side), 0.85 + (fine - 0.5) * 0.1 - side * 0.1, 0.0);\n}",
  glass: "\nvoid surf(vec2 uv){\n  float d = uP.x;\n  float big = fbm(uv, vec2(2.0), 5, 1.0), mid = fbm(uv, vec2(12.0), 4, 2.0), fine = fbm(uv, vec2(200.0), 2, 3.0);\n  float dust = sat(smoothstep(0.75 - 0.45 * d, 0.95 - 0.3 * d, big * 0.7 + mid * 0.3) + fine * 0.15 * d);\n  float st2 = fbm(uv, vec2(120.0, 3.0), 2, 5.0);\n  float trail = smoothstep(0.62, 0.72, fbm(uv, vec2(50.0, 1.0), 2, 4.0)) * smoothstep(0.3, 0.6, fbm(uv, vec2(50.0, 2.0), 2, 6.0));\n  vec4 dv = vor(uv * 60.0, vec2(60.0), 7.0); float drop = step(dv.z, 0.45) * smoothstep(0.32 * dv.w + 0.06, 0.0, dv.x);\n  vec4 dv2 = vor(uv * 150.0, vec2(150.0), 8.0); float drop2 = step(dv2.z, 0.5) * smoothstep(0.3 * dv2.w + 0.05, 0.0, dv2.x);\n  dust *= 1.0 - trail * 0.7;\n  vec3 col = mix(L(0.5, 0.6, 0.62) * 0.25, L(0.5, 0.47, 0.4), dust);\n  float alpha = mix(0.16, 0.55 + 0.35 * d, dust) + drop * 0.08 + (st2 - 0.5) * 0.05 * d;\n  float h = 0.3 + drop * 0.5 + drop2 * 0.15 + trail * 0.06 * st2;\n  float r = mix(0.03, 0.55, dust); r = mix(r, 0.03, sat(drop * 2.0));\n  emit(col, alpha, h, 1.0, r, 0.0);\n}",
  water: "\nvoid surf(vec2 uv){\n  float a = fbm(uv, vec2(6.0, 10.0), 4, 1.0), b = fbm(uv + 0.3, vec2(20.0, 30.0), 3, 2.0);\n  emit(L(0.1, 0.16, 0.18) * 0.5, 1.0, 0.5 + (a - 0.5) * 0.6 + (b - 0.5) * 0.2, 1.0, 0.06, 0.0);\n}",
}
