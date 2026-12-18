/**
 * Particle pools and atlases — the original's `src/effects/particles.js`.
 *
 * The original builds two instanced quad batches (lit smoke/fire and additive
 * sparks/flashes) plus a tracer pool. Here the same pools keep their state in
 * typed arrays and write flat triangle lists into a per-frame vertex buffer;
 * the `<EffectsMaterial>` component uploads that buffer through the material
 * pass with the ported GLSL ES 3.00 shaders.
 */

import { sceneWgsl, type RawPixelSource } from '@rasenjs/gfx'
import { glsl, wgsl } from '../tools/shader-tags.ts'

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** Smoothstep, the original's `To`. */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  let t = (x - edge0) / (edge1 - edge0)
  t = t < 0 ? 0 : t > 1 ? 1 : t
  return t * t * (3 - 2 * t)
}

/** 64×64 value-noise table, the original's `yv`. */
export function createNoise(seed: number): {
  noise: (x: number, y: number) => number
  fbm: (x: number, y: number, octaves?: number) => number
  rnd: () => number
} {
  const table = new Float32Array(4096)
  let s = seed >>> 0
  const rnd = (): number => {
    s |= 0
    s = (s + 1831565813) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  for (let i = 0; i < 4096; i++) table[i] = rnd()
  const noise = (x: number, y: number): number => {
    const xi = Math.floor(x)
    const yi = Math.floor(y)
    let fx = x - xi
    let fy = y - yi
    fx = fx * fx * (3 - 2 * fx)
    fy = fy * fy * (3 - 2 * fy)
    const x0 = xi & 63
    const x1 = (xi + 1) & 63
    const y0 = (yi & 63) * 64
    const y1 = ((yi + 1) & 63) * 64
    const a = table[y0 + x0]
    const b = table[y0 + x1]
    const c = table[y1 + x0]
    const d = table[y1 + x1]
    return a + (b - a) * fx + (c - a + (a - b - c + d) * fx) * fy
  }
  const fbm = (x: number, y: number, octaves = 4): number => {
    let sum = 0
    let amp = 0.5
    let norm = 0
    for (let i = 0; i < octaves; i++) {
      sum += noise(x, y) * amp
      norm += amp
      x = x * 2.03 + 17.1
      y = y * 2.03 + 9.7
      amp *= 0.5
    }
    return sum / norm
  }
  return { noise, fbm, rnd }
}

// ---------------------------------------------------------------------------
// Atlases
// ---------------------------------------------------------------------------

/** Lit particle atlas column count. */
export const LIT_ATLAS_COLS = 4
/** Lit particle atlas row count. */
export const LIT_ATLAS_ROWS = 2

/** Lit particle flipbook: 4×2 frames of smoke / fire lobes (the original's `Bb`). */
export function createLitAtlas(size = 128): RawPixelSource {
  const width = size * LIT_ATLAS_COLS
  const height = size * LIT_ATLAS_ROWS
  const bytes = new Uint8Array(width * height * 4)
  const noise = createNoise(9173)
  const heightField = new Float32Array(size * size)
  const alphaField = new Float32Array(size * size)
  const normalField = new Float32Array(size * size)

  for (let frame = 0; frame < LIT_ATLAS_COLS * LIT_ATLAS_ROWS; frame++) {
    const col = frame % LIT_ATLAS_COLS
    const row = Math.floor(frame / LIT_ATLAS_COLS)
    const fx = frame * 13.37 + 3.1
    const fy = frame * 7.77 + 1.3
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = ((x + 0.5) / size) * 2 - 1
        const v = ((y + 0.5) / size) * 2 - 1
        const edge = 1 - smoothstep(0.78, 0.98, Math.max(Math.abs(u), Math.abs(v)))
        let b: number
        let m: number
        let a: number
        if (frame === 6) {
          const t = v * 0.5 + 0.5
          const w = 0.16 + 0.5 * t * t
          const warp = (noise.fbm(u * 2 + fx, t * 2 + fy, 3) - 0.5) * 0.25
          const s = 1 - smoothstep(w * 0.3, w, Math.abs(u + warp * t))
          const z = noise.fbm(u * 9 + fx, t * 2.2 + fy, 4)
          const h = 1 - smoothstep(0.55, 0.95, t - (noise.noise(u * 6 + fx, 3.3) - 0.5) * 0.35)
          const o = smoothstep(0, 0.12, t)
          b = s * h * o * smoothstep(0.22, 0.7, z + 0.25 * (1 - t))
          m = s * h
          a = b * 0.5
        } else {
          const cone = frame === 7
          const amp = cone ? 0.3 : 0.6
          const w = (noise.fbm(u * 1.4 + fx, v * 1.4 + fy, 3) - 0.5) * amp
          const s = (noise.fbm(u * 1.4 + fy + 5.2, v * 1.4 + fx + 1.7, 3) - 0.5) * amp
          const z = u + w
          const h = v + s
          const o = Math.sqrt(z * z + h * h)
          const q = (noise.fbm(z * 2.2 + fx, h * 2.2 + fy, 3) - 0.5) * 0.6
          const uu = 1 - smoothstep(0, cone ? 0.84 : 0.8, o + q)
          const tt = noise.fbm(z * 4.2 + fx * 2, h * 4.2 + fy * 2, 5)
          const d = uu * (cone ? 0.8 + 0.7 * tt : 0.25 + 1.5 * tt)
          b = smoothstep(cone ? 0.02 : 0.06, cone ? 0.7 : 0.95, d)
          m = uu
          a = uu * 0.55 + uu * noise.fbm(z * 3.1 + fx * 3, h * 3.1 + fy * 3, 3) * 0.9
        }
        const idx = y * size + x
        alphaField[idx] = b * edge
        normalField[idx] = m
        heightField[idx] = a * edge
      }
    }
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const x0 = Math.max(0, x - 2)
        const x1 = Math.min(size - 1, x + 2)
        const y0 = Math.max(0, y - 2)
        const y1 = Math.min(size - 1, y + 2)
        const dx = ((heightField[y * size + x1] - heightField[y * size + x0]) * size) / 8
        const dy = ((heightField[y1 * size + x] - heightField[y0 * size + x]) * size) / 8
        const k = 0.55
        let nx = -dx * k
        let ny = -dy * k
        const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1)
        nx *= inv
        ny *= inv
        const out = ((row * size + y) * width + col * size + x) * 4
        const idx = y * size + x
        bytes[out] = Math.round((nx * 0.5 + 0.5) * 255)
        bytes[out + 1] = Math.round((ny * 0.5 + 0.5) * 255)
        bytes[out + 2] = Math.min(255, normalField[idx] * 255)
        bytes[out + 3] = Math.min(255, alphaField[idx] * 255)
      }
    }
  }
  return { width, height, bytes }
}

/** Additive particle atlas column count. */
export const ADD_ATLAS_COLS = 4
/** Additive particle atlas row count. */
export const ADD_ATLAS_ROWS = 2

/** Additive particle flipbook: 4×2 frames of glows, sparks, flashes, rings (the original's `Ob`). */
export function createAddAtlas(size = 128): RawPixelSource {
  const width = size * ADD_ATLAS_COLS
  const height = size * ADD_ATLAS_ROWS
  const bytes = new Uint8Array(width * height * 4)
  const noise = createNoise(4441)
  const lobes = [0, 1].map(() => {
    const count = 7 + Math.floor(noise.rnd() * 4)
    const list: Array<{ a: number; l: number; w: number; g: number }> = []
    for (let i = 0; i < count; i++) {
      list.push({
        a: (i / count + (noise.rnd() - 0.5) * 0.12) * Math.PI * 2,
        l: 0.35 + noise.rnd() * 0.6,
        w: 0.018 + noise.rnd() * 0.05,
        g: 0.5 + noise.rnd() * 0.5,
      })
    }
    return list
  })

  for (let frame = 0; frame < 8; frame++) {
    const col = frame % ADD_ATLAS_COLS
    const row = Math.floor(frame / ADD_ATLAS_COLS)
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = ((x + 0.5) / size) * 2 - 1
        const v = ((y + 0.5) / size) * 2 - 1
        const d = Math.sqrt(u * u + v * v)
        const edge = 1 - smoothstep(0.86, 0.99, Math.max(Math.abs(u), Math.abs(v)))
        let g = 0
        if (frame === FRAME_GLOW) {
          const b = Math.max(0, 1 - d)
          g = b * b * b * 0.75 + Math.exp(-d * d * 22) * 0.5
        } else if (frame === FRAME_SPARK) {
          const b = Math.pow(Math.max(0, 1 - u * u), 1.5)
          g = Math.exp(-(v * v) / (0.42 * 0.42)) * b
        } else if (frame === FRAME_MUZZLE_A || frame === FRAME_MUZZLE_B) {
          const list = lobes[frame - FRAME_MUZZLE_A]
          const angle = Math.atan2(v, u)
          for (const lobe of list) {
            let da = Math.abs(angle - lobe.a) % (Math.PI * 2)
            if (da > Math.PI) da = Math.PI * 2 - da
            const m = Math.sin(Math.min(da, 1.5)) * d
            if (da < 1.5) {
              g +=
                lobe.g *
                Math.exp(-(m * m) / (lobe.w * lobe.w * (0.4 + d))) *
                Math.pow(Math.max(0, 1 - d / lobe.l), 1.4)
            }
          }
          g =
            g * (0.7 + 0.6 * noise.fbm(u * 5 + frame * 9, v * 5, 3)) +
            Math.exp(-d * d * 70) * 1.2 +
            Math.max(0, 1 - d * 2.2) * 0.06
        } else if (frame === FRAME_RING) {
          const angle = Math.atan2(v, u)
          const m =
            0.78 +
            (noise.noise(Math.cos(angle) * 2 + 5, Math.sin(angle) * 2 + 5) - 0.5) * 0.04
          g =
            Math.exp(-((d - m) * (d - m)) / (0.03 * 0.03)) *
              (0.6 + 0.4 * noise.noise(Math.cos(angle) * 5 + 9, Math.sin(angle) * 5 + 9)) +
            0.05 * smoothstep(0.2, 0.78, d) * (1 - smoothstep(0.78, 0.8, d))
        } else if (frame === FRAME_FIRE) {
          const w = (noise.fbm(u * 1.6 + 3.3, v * 1.6 + 8.1, 3) - 0.5) * 0.5
          const s = (noise.fbm(u * 1.6 + 7.7, v * 1.6 + 2.2, 3) - 0.5) * 0.5
          const z = u + w
          const h = v + s
          const m = Math.sqrt(z * z + h * h)
          const e = 1 - smoothstep(0, 0.84, m)
          const f = noise.fbm(z * 4 + 1.1, h * 4 + 6.6, 5)
          g = smoothstep(0.04, 0.9, e * (0.3 + 1.4 * f)) * (0.45 + 0.75 * e)
        } else if (frame === FRAME_DOT) {
          g = 1 - smoothstep(0.3, 0.62, d)
        } else if (frame === FRAME_CONE) {
          const b = u * 0.5 + 0.5
          const m = 0.22 + 0.3 * b
          let a = Math.exp(-(v * v) / (m * m)) * Math.pow(b, 1.8)
          const t = (u - 0.8) / 0.16
          if (u > 0.8) a *= Math.max(0, 1 - t * t)
          g = a * 1.15
        }
        g *= edge
        const value = Math.max(0, Math.min(255, g * 255))
        const out = ((row * size + y) * width + col * size + x) * 4
        bytes[out] = value
        bytes[out + 1] = value
        bytes[out + 2] = value
        bytes[out + 3] = 255
      }
    }
  }
  return { width, height, bytes }
}

// ---------------------------------------------------------------------------
// Frame indices and flags
// ---------------------------------------------------------------------------

/** Additive atlas frame indices. */
export const FRAME_GLOW = 0
/** Spark streak frame. */
export const FRAME_SPARK = 1
/** Muzzle flash lobe frame A. */
export const FRAME_MUZZLE_A = 2
/** Muzzle flash lobe frame B. */
export const FRAME_MUZZLE_B = 3
/** Shockwave ring frame. */
export const FRAME_RING = 4
/** Fire puff frame. */
export const FRAME_FIRE = 5
/** Soft dot frame. */
export const FRAME_DOT = 6
/** Light cone frame. */
export const FRAME_CONE = 7

/** Particle floor-collision flags. */
export const FLAG_BOUNCE = 1
/** Kill particle on floor contact. */
export const FLAG_KILL = 2
/** Stop particle velocity on floor contact. */
export const FLAG_STOP = 4

// ---------------------------------------------------------------------------
// Particle batch (flat triangle list, 6 vertices per particle)
// ---------------------------------------------------------------------------

/** Floats per particle vertex: position(4) + axis(4) + colour(4) + misc(4). */
export const PARTICLE_STRIDE = 16

/** Vertex attributes of the particle shader. */
export const PARTICLE_ATTRIBUTES = [
  { name: 'a_pos', components: 4 },
  { name: 'a_axis', components: 4 },
  { name: 'a_col', components: 4 },
  { name: 'a_misc', components: 4 },
] as const

/** Uniforms of the particle shader. */
export const PARTICLE_UNIFORMS = [
  { name: 'uAtlas', type: 'vec2' as const },
  { name: 'uPx', type: 'float' as const },
  { name: 'uSun', type: 'vec3' as const },
  { name: 'uSunDir', type: 'vec3' as const },
  { name: 'uAmbLo', type: 'vec3' as const },
  { name: 'uAmbHi', type: 'vec3' as const },
  { name: 'uExposure', type: 'float' as const },
  { name: 'uTonemap', type: 'float' as const },
]

/** Samplers of the particle shader. */
export const PARTICLE_SAMPLERS = ['uTex'] as const

/** Accumulates flat per-frame particle quads (6 vertices each) for the material pass. */
export class ParticleBatch {
  /** Maximum number of particles. */
  readonly cap: number
  /** Interleaved vertex data for `cap` particles. */
  readonly data: Float32Array
  /** Particles currently pushed this frame. */
  n = 0

  constructor(cap: number) {
    this.cap = cap
    this.data = new Float32Array(cap * 6 * PARTICLE_STRIDE)
  }

  /** Resets the batch for a new frame. */
  begin(): void {
    this.n = 0
  }

  /** Appends one particle quad; returns false when the batch is full. */
  push(
    px: number,
    py: number,
    pz: number,
    size: number,
    ax: number,
    ay: number,
    az: number,
    roll: number,
    r: number,
    g: number,
    b: number,
    a: number,
    frame: number,
    mode: number,
    age: number,
    shade: number,
  ): boolean {
    if (this.n >= this.cap) return false
    const base = this.n * 6 * PARTICLE_STRIDE
    const d = this.data
    for (let v = 0; v < 6; v++) {
      const o = base + v * PARTICLE_STRIDE
      d[o] = px
      d[o + 1] = py
      d[o + 2] = pz
      d[o + 3] = size
      d[o + 4] = ax
      d[o + 5] = ay
      d[o + 6] = az
      d[o + 7] = roll
      d[o + 8] = r
      d[o + 9] = g
      d[o + 10] = b
      d[o + 11] = a
      d[o + 12] = frame
      d[o + 13] = mode
      d[o + 14] = age
      d[o + 15] = shade
    }
    this.n++
    return true
  }

  /** Returns the populated subarray of vertex data. */
  end(): Float32Array {
    return this.data.subarray(0, this.n * 6 * PARTICLE_STRIDE)
  }
}

// ---------------------------------------------------------------------------
// Particle pool (the original's `Rf`)
// ---------------------------------------------------------------------------

/** Struct-of-arrays particle pool (the original's `Rf`). */
export class ParticlePool {
  readonly cap: number
  readonly sorted: boolean
  n = 0
  freeTop: number

  readonly px: Float32Array
  readonly py: Float32Array
  readonly pz: Float32Array
  readonly vx: Float32Array
  readonly vy: Float32Array
  readonly vz: Float32Array
  readonly age: Float32Array
  readonly life: Float32Array
  readonly sizeStart: Float32Array
  readonly sizeEnd: Float32Array
  readonly sizePower: Float32Array
  readonly rot: Float32Array
  readonly rotVel: Float32Array
  readonly r: Float32Array
  readonly g: Float32Array
  readonly b: Float32Array
  readonly a: Float32Array
  readonly drag: Float32Array
  readonly grav: Float32Array
  readonly wind: Float32Array
  readonly turb: Float32Array
  readonly seed: Float32Array
  readonly fadeIn: Float32Array
  readonly fadeOut: Float32Array
  readonly stretch: Float32Array
  readonly shade: Float32Array
  readonly key: Float32Array
  readonly groundY: Float32Array
  readonly frame: Uint8Array
  readonly mode: Uint8Array
  readonly flags: Uint8Array
  readonly ramp: Uint8Array
  readonly order: Uint16Array
  readonly free: Uint16Array

  constructor(cap: number, sorted: boolean) {
    this.cap = cap
    this.sorted = sorted
    this.freeTop = cap
    const f = (): Float32Array => new Float32Array(cap)
    this.px = f()
    this.py = f()
    this.pz = f()
    this.vx = f()
    this.vy = f()
    this.vz = f()
    this.age = f()
    this.life = f()
    this.sizeStart = f()
    this.sizeEnd = f()
    this.sizePower = f()
    this.rot = f()
    this.rotVel = f()
    this.r = f()
    this.g = f()
    this.b = f()
    this.a = f()
    this.drag = f()
    this.grav = f()
    this.wind = f()
    this.turb = f()
    this.seed = f()
    this.fadeIn = f()
    this.fadeOut = f()
    this.stretch = f()
    this.shade = f()
    this.key = f()
    this.groundY = f()
    this.frame = new Uint8Array(cap)
    this.mode = new Uint8Array(cap)
    this.flags = new Uint8Array(cap)
    this.ramp = new Uint8Array(cap)
    this.order = new Uint16Array(cap)
    this.free = new Uint16Array(cap)
    for (let i = 0; i < cap; i++) this.free[i] = cap - 1 - i
  }

  clear(): void {
    this.n = 0
    this.freeTop = this.cap
    for (let i = 0; i < this.cap; i++) this.free[i] = this.cap - 1 - i
  }

  emit(
    px: number,
    py: number,
    pz: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    sizeStart: number,
    sizeEnd: number,
  ): number {
    if (this.freeTop === 0) return -1
    const u = this.free[--this.freeTop]
    this.order[this.n++] = u
    this.px[u] = px
    this.py[u] = py
    this.pz[u] = pz
    this.vx[u] = vx
    this.vy[u] = vy
    this.vz[u] = vz
    this.age[u] = -1
    this.life[u] = life
    this.sizeStart[u] = sizeStart
    this.sizeEnd[u] = sizeEnd
    this.sizePower[u] = 2
    this.rot[u] = 0
    this.rotVel[u] = 0
    this.r[u] = 1
    this.g[u] = 1
    this.b[u] = 1
    this.a[u] = 1
    this.drag[u] = 0
    this.grav[u] = 0
    this.wind[u] = 0
    this.turb[u] = 0
    this.seed[u] = Math.random() * 100
    this.fadeIn[u] = 0
    this.fadeOut[u] = 0.5
    this.stretch[u] = 0.02
    this.shade[u] = 1
    this.key[u] = 0
    this.groundY[u] = 0
    this.frame[u] = 0
    this.mode[u] = 0
    this.flags[u] = 0
    this.ramp[u] = 0
    return u
  }

  update(
    dt: number,
    batch: ParticleBatch,
    camX: number,
    camY: number,
    camZ: number,
    windX: number,
    windY: number,
    windZ: number,
    time: number,
  ): void {
    const { px, py, pz, vx, vy, vz, age, life, order, flags } = this
    let b = 0
    const m = this.n
    for (let i = 0; i < m; i++) {
      const idx = order[i]
      if (age[idx] < 0) {
        age[idx] = 0
      } else {
        age[idx] += dt
        if (age[idx] >= life[idx]) {
          this.free[this.freeTop++] = idx
          continue
        }
        const dragK = 1 - Math.exp(-this.drag[idx] * dt)
        const windK = this.wind[idx]
        vx[idx] += (windX * windK - vx[idx]) * dragK
        vy[idx] += (windY * windK - vy[idx]) * dragK
        vz[idx] += (windZ * windK - vz[idx]) * dragK
        vy[idx] -= this.grav[idx] * dt
        const turb = this.turb[idx]
        if (turb > 0) {
          const seed = this.seed[idx]
          vx[idx] += Math.sin(py[idx] * 2.3 + seed + time * 1.7) * turb * dt
          vz[idx] += Math.cos(px[idx] * 1.9 + seed * 1.3 + time * 1.3) * turb * dt
          vy[idx] += Math.sin(pz[idx] * 2.1 + seed * 0.7 + time * 2.1) * turb * 0.4 * dt
        }
        px[idx] += vx[idx] * dt
        py[idx] += vy[idx] * dt
        pz[idx] += vz[idx] * dt
        this.rot[idx] += this.rotVel[idx] * dt
        const flag = flags[idx]
        const floor = this.groundY[idx] + 0.012
        if (flag && py[idx] < floor) {
          if (flag & FLAG_KILL) {
            this.free[this.freeTop++] = idx
            continue
          }
          if (flag & FLAG_BOUNCE) {
            py[idx] = floor
            if (vy[idx] < 0) {
              vy[idx] = -vy[idx] * (0.25 + (this.seed[idx] % 1) * 0.3)
              vx[idx] *= 0.65
              vz[idx] *= 0.65
            }
          } else if (flag & FLAG_STOP) {
            py[idx] = floor
            vx[idx] = 0
            vy[idx] = 0
            vz[idx] = 0
          }
        }
      }
      if (this.sorted) {
        const dx = px[idx] - camX
        const dy = py[idx] - camY
        const dz = pz[idx] - camZ
        this.key[idx] = dx * dx + dy * dy + dz * dz
      }
      order[b++] = idx
    }
    this.n = b
    if (this.sorted && b > 1) {
      const key = this.key
      for (let i = 1; i < b; i++) {
        const idx = order[i]
        const k = key[idx]
        let j = i - 1
        while (j >= 0 && key[order[j]] < k) {
          order[j + 1] = order[j]
          j--
        }
        order[j + 1] = idx
      }
    }
    for (let i = 0; i < b; i++) {
      const idx = order[i]
      const t = age[idx] / life[idx]
      const inv = 1 - t
      const w = 1 - Math.pow(inv, this.sizePower[idx])
      const size = this.sizeStart[idx] + (this.sizeEnd[idx] - this.sizeStart[idx]) * w
      let alpha = this.a[idx]
      const fadeIn = this.fadeIn[idx]
      const fadeOut = this.fadeOut[idx]
      if (fadeIn > 0 && t < fadeIn) alpha *= t / fadeIn
      if (t > fadeOut) {
        const q = 1 - (t - fadeOut) / (1 - fadeOut)
        alpha *= q * q * (3 - 2 * q)
      }
      let r = this.r[idx]
      let g = this.g[idx]
      let bl = this.b[idx]
      const ramp = this.ramp[idx]
      if (ramp === 1) {
        r *= Math.pow(inv, 0.5)
        g *= Math.pow(inv, 1.4)
        bl *= Math.pow(inv, 3)
      } else if (ramp === 2) {
        const q = 1 - Math.pow(t, 1.6)
        const k = q * Math.sqrt(q)
        r *= k
        g *= (0.22 + 0.78 * Math.pow(q, 1.3)) * k
        bl *= (0.04 + 0.96 * Math.pow(q, 3.5)) * k
      } else if (ramp === 3) {
        const q = 0.55 + 0.45 * Math.sin(time * 17 + this.seed[idx] * 9)
        r *= q
        g *= q * (0.6 + 0.4 * inv)
        bl *= q * inv
      }
      const mode = this.mode[idx]
      let ax = 0
      let ay = 1
      let az = 0
      if (mode === 1) {
        const stretch = this.stretch[idx]
        ax = vx[idx] * stretch
        ay = vy[idx] * stretch
        az = vz[idx] * stretch
      }
      if (
        !batch.push(
          px[idx],
          py[idx],
          pz[idx],
          size,
          ax,
          ay,
          az,
          this.rot[idx],
          r,
          g,
          bl,
          alpha,
          this.frame[idx],
          mode,
          t,
          this.shade[idx],
        )
      ) {
        break
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Tracer pool (the original's `q1`)
// ---------------------------------------------------------------------------

const TRACER_FIELDS = [
  'fx',
  'fy',
  'fz',
  'dx',
  'dy',
  'dz',
  'dist',
  'speed',
  'trav',
  'len',
  'width',
  'r',
  'g',
  'b',
] as const

/** Pool of travelling tracer streaks (the original's `q1`). */
export class TracerPool {
  readonly cap: number
  n = 0
  readonly fx: Float32Array
  readonly fy: Float32Array
  readonly fz: Float32Array
  readonly dx: Float32Array
  readonly dy: Float32Array
  readonly dz: Float32Array
  readonly dist: Float32Array
  readonly speed: Float32Array
  readonly trav: Float32Array
  readonly len: Float32Array
  readonly width: Float32Array
  readonly r: Float32Array
  readonly g: Float32Array
  readonly b: Float32Array
  readonly frames: Uint8Array

  constructor(cap = 48) {
    this.cap = cap
    const f = (): Float32Array => new Float32Array(cap)
    this.fx = f()
    this.fy = f()
    this.fz = f()
    this.dx = f()
    this.dy = f()
    this.dz = f()
    this.dist = f()
    this.speed = f()
    this.trav = f()
    this.len = f()
    this.width = f()
    this.r = f()
    this.g = f()
    this.b = f()
    this.frames = new Uint8Array(cap)
  }

  clear(): void {
    this.n = 0
  }

  /** Adds a tracer from `from` to `to` with colour `(r, g, b)`. */
  add(
    fromX: number,
    fromY: number,
    fromZ: number,
    toX: number,
    toY: number,
    toZ: number,
    r: number,
    g: number,
    b: number,
    speed: number,
    width: number,
  ): void {
    let l = this.n
    if (l >= this.cap) l = 0
    else this.n++
    const cx = toX - fromX
    const cy = toY - fromY
    const cz = toZ - fromZ
    const dist = Math.sqrt(cx * cx + cy * cy + cz * cz)
    if (dist < 0.001) {
      if (l === this.n - 1) this.n--
      return
    }
    this.fx[l] = fromX
    this.fy[l] = fromY
    this.fz[l] = fromZ
    this.dx[l] = cx / dist
    this.dy[l] = cy / dist
    this.dz[l] = cz / dist
    this.dist[l] = dist
    this.speed[l] = speed
    this.trav[l] = 0
    this.len[l] = Math.min(Math.max(speed * 0.022, 2), 7)
    this.width[l] = width
    this.r[l] = r
    this.g[l] = g
    this.b[l] = b
    this.frames[l] = 0
  }

  /**
   * Advances all tracers and pushes their streak, glow and head quads.
   *
   * @param dt Frame delta (seconds)
   * @param batch Particle batch to append quads to
   * @param frame Atlas frame for the streak body
   * @param headFrame Atlas frame for the tracer head
   */
  update(dt: number, batch: ParticleBatch, frame: number, headFrame: number): void {
    let count = this.n
    for (let i = 0; i < count; i++) {
      const speed = this.speed[i]
      const dist = this.dist[i]
      const len = this.len[i]
      if (this.frames[i] === 0) {
        this.trav[i] = Math.min(dist, speed * Math.max(dt, 0.008) * (0.35 + Math.random() * 0.4))
      } else {
        this.trav[i] += speed * dt
      }
      let travEnd = Math.min(this.trav[i], dist)
      let travStart = Math.max(0, this.trav[i] - len)
      if (travStart >= dist) {
        if (this.frames[i] >= 2) {
          count--
          if (i !== count) {
            for (const field of TRACER_FIELDS) {
              const arr = this[field]
              arr[i] = arr[count]
            }
            this.frames[i] = this.frames[count]
          }
          i--
          continue
        }
        travStart = Math.max(0, dist - len * 0.5)
        travEnd = dist
      }
      this.frames[i] = Math.min(250, this.frames[i] + 1)
      const travMid = (travEnd + travStart) * 0.5
      const axisLen = Math.max(travEnd - travStart, 0.05)
      const dx = this.dx[i]
      const dy = this.dy[i]
      const dz = this.dz[i]
      const width = this.width[i]
      const posX = this.fx[i] + dx * travMid
      const posY = this.fy[i] + dy * travMid
      const posZ = this.fz[i] + dz * travMid
      const r = this.r[i]
      const g = this.g[i]
      const bl = this.b[i]
      batch.push(posX, posY, posZ, width, dx * axisLen, dy * axisLen, dz * axisLen, 0, r, g, bl, 1, frame, 1, 0, 5)
      batch.push(
        posX,
        posY,
        posZ,
        width * 6,
        dx * axisLen * 1.05,
        dy * axisLen * 1.05,
        dz * axisLen * 1.05,
        0,
        r * 0.04,
        g * 0.032,
        bl * 0.028,
        1,
        frame,
        1,
        0,
        28,
      )
      batch.push(
        this.fx[i] + dx * travEnd,
        this.fy[i] + dy * travEnd,
        this.fz[i] + dz * travEnd,
        width * 5,
        0,
        1,
        0,
        0,
        r * 0.2,
        g * 0.16,
        bl * 0.12,
        1,
        headFrame,
        0,
        0,
        1,
      )
    }
    this.n = count
  }
}

// ---------------------------------------------------------------------------
// Shaders (GLSL ES 3.00)
// ---------------------------------------------------------------------------

/** GLSL ES 3.00 vertex shader for particles and tracers. */
export const PARTICLE_VERTEX = glsl`#version 300 es
in vec4 a_pos;    // xyz centre, w size (m)
in vec4 a_axis;   // mode 1: stretch axis (length = streak length); mode 2: plane normal; w = roll (rad)
in vec4 a_col;    // rgb (HDR), a
in vec4 a_misc;   // x atlas frame, y mode (0 billboard, 1 velocity-stretched, 2 surface-aligned), z age 0..1, w sun visibility
uniform mat4 u_view;
uniform mat4 u_viewProj;
uniform vec3 u_cameraPos;
uniform vec2 uAtlas;
uniform float uPx;
out vec2 vUv;
out vec4 vCol;
out vec3 vOff;
out vec3 vToCam;
out vec3 vInfo;
out float vSoftD;
out vec3 vT;
out vec3 vB;

void main() {
  int vi = gl_VertexID % 6;
  vec2 c;
  if (vi == 0) c = vec2(-0.5, -0.5);
  else if (vi == 1) c = vec2(0.5, -0.5);
  else if (vi == 2) c = vec2(0.5, 0.5);
  else if (vi == 3) c = vec2(-0.5, -0.5);
  else if (vi == 4) c = vec2(0.5, 0.5);
  else c = vec2(-0.5, 0.5);

  vec3 center = a_pos.xyz;
  float size = a_pos.w;
  float mode = a_misc.y;
  vec3 camR = vec3(u_view[0][0], u_view[1][0], u_view[2][0]);
  vec3 camU = vec3(u_view[0][1], u_view[1][1], u_view[2][1]);
  vec3 toCam = u_cameraPos - center;
  float dist = length(toCam);
  toCam /= max(dist, 1e-4);
  float sn = sin(a_axis.w);
  float cs = cos(a_axis.w);
  vec2 rc = vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs);
  vec3 off;
  float comp = 1.0;
  if (mode < 0.5) {
    off = (camR * rc.x + camU * rc.y) * size;
    vT = camR * cs + camU * sn;
    vB = camU * cs - camR * sn;
  } else if (mode < 1.5) {
    float len = length(a_axis.xyz);
    vec3 d = a_axis.xyz / max(len, 1e-5);
    // cross(toCam, d) instead of cross(d, toCam): the material pass keeps
    // GL_CULL_FACE enabled after the sky's cull:'back' draw, so the quad's
    // winding must face the camera.
    vec3 side = cross(toCam, d);
    float sl = length(side);
    side = sl > 1e-3 ? side / sl : camR;
    float w = max(size, dist * uPx * 1.4);
    comp = size / w;
    if (a_misc.w > 1.5) w = min(w, dist * uPx * a_misc.w);
    off = d * (c.x * max(len, w)) + side * (c.y * w);
    vT = d;
    vB = side;
  } else {
    vec3 n = normalize(a_axis.xyz);
    vec3 t = normalize(abs(n.y) > 0.9 ? cross(n, vec3(1.0, 0.0, 0.0)) : cross(vec3(0.0, 1.0, 0.0), n));
    vec3 b = cross(n, t);
    off = (t * rc.x + b * rc.y) * size;
    vT = t * cs + b * sn;
    vB = b * cs - t * sn;
  }
  vec4 mv = u_view * vec4(center + off, 1.0);
  gl_Position = u_viewProj * vec4(center + off, 1.0);
  float f = floor(a_misc.x + 0.5);
  float col = mod(f, uAtlas.x);
  float row = floor(f / uAtlas.x);
  vUv = (vec2(col, row) + c + 0.5) / uAtlas;
  vCol = vec4(a_col.rgb * comp, a_col.a);
  vOff = off / max(size, 1e-4);
  vToCam = toCam;
  vInfo = vec3(mv.z, a_misc.z, a_misc.w);
  vSoftD = clamp(size * 0.4, 0.04, 0.7);
}`

const ACES_GLSL = glsl`
vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
`

/** GLSL ES 3.00 fragment shader for lit (smoke/fire) particles. */
export const LIT_FRAGMENT = glsl`#version 300 es
precision highp float;
in vec2 vUv;
in vec4 vCol;
in vec3 vOff;
in vec3 vToCam;
in vec3 vInfo;
in float vSoftD;
in vec3 vT;
in vec3 vB;
uniform sampler2D uTex;
uniform vec3 uSun;
uniform vec3 uSunDir;
uniform vec3 uAmbLo;
uniform vec3 uAmbHi;
uniform float uExposure;
uniform float uTonemap;
out vec4 fragColor;
${ACES_GLSL}
void main() {
  vec4 t = texture(uTex, vUv);
  float er = vInfo.y * 0.45;
  float a = smoothstep(er, er + (vInfo.z > 1.5 ? 0.38 : 0.6), t.a) * vCol.a;
  a *= smoothstep(0.2, 0.9, -vInfo.x);
  if (a < 0.004) discard;
  vec3 V = normalize(vToCam);
  vec3 q = vOff * 2.0;
  float r2 = min(dot(q, q), 1.0);
  vec3 Ns = q + V * (sqrt(1.0 - r2) * 0.9 + 0.05);
  vec2 tn = t.rg * 2.0 - 1.0;
  vec3 Nb = vT * tn.x + vB * tn.y + V * sqrt(max(1.0 - dot(tn, tn), 0.0));
  vec3 N = normalize(Ns * 0.55 + Nb);
  float wrap = clamp((dot(N, uSunDir) + 0.45) / 1.45, 0.0, 1.0);
  float back = pow(clamp(dot(-V, uSunDir), 0.0, 1.0), 5.0);
  float thin = 1.0 - t.b * smoothstep(0.0, 0.5, a);
  float hot = step(1.5, vInfo.z);
  float shade = vInfo.z - 2.0 * hot;
  vec3 sun = uSun * (wrap * wrap * 0.85 + back * (0.15 + 1.3 * thin)) * shade;
  vec3 amb = mix(uAmbLo, uAmbHi, N.y * 0.5 + 0.5) * (1.0 - 0.35 * t.b);
  vec3 col = vCol.rgb * (amb + sun);
  if (hot > 0.5) {
    float lump = clamp(dot(tn, vec2(0.6, 0.8)) * 0.6 + 0.5, 0.0, 1.0);
    float core = t.b * t.b * smoothstep(0.15, 0.9, t.a);
    vec3 fire = vCol.rgb * (0.10 + 1.7 * core) * (0.45 + 1.1 * lump);
    col = vec3(0.045, 0.042, 0.04) * (amb + sun) + fire;
  }
  if (uTonemap > 0.5) {
    col = aces(col * uExposure);
    col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
  }
  fragColor = vec4(col, a);
}`

/** GLSL ES 3.00 fragment shader for additive (spark/flash) particles. */
export const ADD_FRAGMENT = glsl`#version 300 es
precision highp float;
in vec2 vUv;
in vec4 vCol;
in vec3 vOff;
in vec3 vToCam;
in vec3 vInfo;
in float vSoftD;
in vec3 vT;
in vec3 vB;
uniform sampler2D uTex;
uniform float uExposure;
uniform float uTonemap;
out vec4 fragColor;
${ACES_GLSL}
void main() {
  float t = texture(uTex, vUv).r;
  float k = t * vCol.a;
  if (k < 0.002) discard;
  vec3 col = vCol.rgb * k;
  if (uTonemap > 0.5) {
    col = aces(col * uExposure);
    col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
  }
  fragColor = vec4(col, 1.0);
}`

/** WGSL twin of the particle shader module. */
export const PARTICLE_WGSL = wgsl`
${sceneWgsl(wgsl`
  uAtlas: vec4<f32>,
  uPx: vec4<f32>,
  uSun: vec4<f32>,
  uSunDir: vec4<f32>,
  uAmbLo: vec4<f32>,
  uAmbHi: vec4<f32>,
  uExposure: vec4<f32>,
  uTonemap: vec4<f32>,
`)}

@group(0) @binding(1) var uTex: texture_2d<f32>;
@group(0) @binding(2) var uTexSampler: sampler;

fn slMod(x: f32, y: f32) -> f32 {
  return x - y * floor(x / y);
}

fn aces(x: vec3<f32>) -> vec3<f32> {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

struct ParticleIn {
  @location(0) a_pos: vec4<f32>,
  @location(1) a_axis: vec4<f32>,
  @location(2) a_col: vec4<f32>,
  @location(3) a_misc: vec4<f32>,
};

struct ParticleOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
  @location(1) vCol: vec4<f32>,
  @location(2) vOff: vec3<f32>,
  @location(3) vToCam: vec3<f32>,
  @location(4) vInfo: vec3<f32>,
  @location(5) vSoftD: f32,
  @location(6) vT: vec3<f32>,
  @location(7) vB: vec3<f32>,
};

@vertex fn vertexMain(
  input: ParticleIn,
  @builtin(vertex_index) vertexIndex: u32,
) -> ParticleOut {
  var out: ParticleOut;
  let vi = vertexIndex % 6u;
  var c = vec2<f32>(0.0);
  if (vi == 0u) {
    c = vec2<f32>(-0.5, -0.5);
  } else if (vi == 1u) {
    c = vec2<f32>(0.5, -0.5);
  } else if (vi == 2u) {
    c = vec2<f32>(0.5, 0.5);
  } else if (vi == 3u) {
    c = vec2<f32>(-0.5, -0.5);
  } else if (vi == 4u) {
    c = vec2<f32>(0.5, 0.5);
  } else {
    c = vec2<f32>(-0.5, 0.5);
  }

  let center = input.a_pos.xyz;
  let size = input.a_pos.w;
  let mode = input.a_misc.y;
  let camR = vec3<f32>(u.u_view[0][0], u.u_view[1][0], u.u_view[2][0]);
  let camU = vec3<f32>(u.u_view[0][1], u.u_view[1][1], u.u_view[2][1]);
  let toCamRaw = u.u_cameraPos.xyz - center;
  let dist = length(toCamRaw);
  let toCam = toCamRaw / max(dist, 1e-4);
  let sn = sin(input.a_axis.w);
  let cs = cos(input.a_axis.w);
  let rc = vec2<f32>(c.x * cs - c.y * sn, c.x * sn + c.y * cs);
  var off = vec3<f32>(0.0);
  var comp = 1.0;
  var tAxis = vec3<f32>(0.0);
  var bAxis = vec3<f32>(0.0);
  if (mode < 0.5) {
    off = (camR * rc.x + camU * rc.y) * size;
    tAxis = camR * cs + camU * sn;
    bAxis = camU * cs - camR * sn;
  } else if (mode < 1.5) {
    let len = length(input.a_axis.xyz);
    let d = input.a_axis.xyz / max(len, 1e-5);
    let sideCross = cross(toCam, d);
    let sl = length(sideCross);
    var side = camR;
    if (sl > 1e-3) {
      side = sideCross / sl;
    }
    var w = max(size, dist * u.uPx.x * 1.4);
    comp = size / w;
    if (input.a_misc.w > 1.5) {
      w = min(w, dist * u.uPx.x * input.a_misc.w);
    }
    off = d * (c.x * max(len, w)) + side * (c.y * w);
    tAxis = d;
    bAxis = side;
  } else {
    let n = normalize(input.a_axis.xyz);
    var t = normalize(cross(n, vec3<f32>(1.0, 0.0, 0.0)));
    if (!(abs(n.y) > 0.9)) {
      t = normalize(cross(vec3<f32>(0.0, 1.0, 0.0), n));
    }
    let b = cross(n, t);
    off = (t * rc.x + b * rc.y) * size;
    tAxis = t * cs + b * sn;
    bAxis = b * cs - t * sn;
  }
  let mv = u.u_view * vec4<f32>(center + off, 1.0);
  out.position = u.u_viewProj * vec4<f32>(center + off, 1.0);
  let f = floor(input.a_misc.x + 0.5);
  let col = slMod(f, u.uAtlas.x);
  let row = floor(f / u.uAtlas.x);
  out.vUv = (vec2<f32>(col, row) + c + vec2<f32>(0.5, 0.5)) / u.uAtlas.xy;
  out.vCol = vec4<f32>(input.a_col.rgb * comp, input.a_col.a);
  out.vOff = off / max(size, 1e-4);
  out.vToCam = toCam;
  out.vInfo = vec3<f32>(mv.z, input.a_misc.z, input.a_misc.w);
  out.vSoftD = clamp(size * 0.4, 0.04, 0.7);
  out.vT = tAxis;
  out.vB = bAxis;
  return out;
}

struct ParticleFsIn {
  @location(0) vUv: vec2<f32>,
  @location(1) vCol: vec4<f32>,
  @location(2) vOff: vec3<f32>,
  @location(3) vToCam: vec3<f32>,
  @location(4) vInfo: vec3<f32>,
  @location(5) vSoftD: f32,
  @location(6) vT: vec3<f32>,
  @location(7) vB: vec3<f32>,
};

@fragment fn litFragmentMain(input: ParticleFsIn) -> @location(0) vec4<f32> {
  let t = textureSample(uTex, uTexSampler, input.vUv);
  let er = input.vInfo.y * 0.45;
  var a = smoothstep(
    er,
    er + select(0.6, 0.38, input.vInfo.z > 1.5),
    t.a,
  ) * input.vCol.a;
  a = a * smoothstep(0.2, 0.9, -input.vInfo.x);
  if (a < 0.004) {
    discard;
  }
  let V = normalize(input.vToCam);
  let q = input.vOff * 2.0;
  let r2 = min(dot(q, q), 1.0);
  let Ns = q + V * (sqrt(1.0 - r2) * 0.9 + 0.05);
  let tn = t.rg * 2.0 - vec2<f32>(1.0, 1.0);
  let Nb = input.vT * tn.x + input.vB * tn.y + V * sqrt(max(1.0 - dot(tn, tn), 0.0));
  let N = normalize(Ns * 0.55 + Nb);
  let wrap = clamp((dot(N, u.uSunDir.xyz) + 0.45) / 1.45, 0.0, 1.0);
  let back = pow(clamp(dot(-V, u.uSunDir.xyz), 0.0, 1.0), 5.0);
  let thin = 1.0 - t.b * smoothstep(0.0, 0.5, a);
  let hot = step(1.5, input.vInfo.z);
  let shade = input.vInfo.z - 2.0 * hot;
  let sun = u.uSun.xyz * (wrap * wrap * 0.85 + back * (0.15 + 1.3 * thin)) * shade;
  let amb = mix(u.uAmbLo.xyz, u.uAmbHi.xyz, N.y * 0.5 + 0.5) * (1.0 - 0.35 * t.b);
  var col = input.vCol.rgb * (amb + sun);
  if (hot > 0.5) {
    let lump = clamp(dot(tn, vec2<f32>(0.6, 0.8)) * 0.6 + 0.5, 0.0, 1.0);
    let core = t.b * t.b * smoothstep(0.15, 0.9, t.a);
    let fire = input.vCol.rgb * (0.10 + 1.7 * core) * (0.45 + 1.1 * lump);
    col = vec3<f32>(0.045, 0.042, 0.04) * (amb + sun) + fire;
  }
  if (u.uTonemap.x > 0.5) {
    col = aces(col * u.uExposure.x);
    col = pow(max(col, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2));
  }
  return vec4<f32>(col, a);
}

@fragment fn addFragmentMain(input: ParticleFsIn) -> @location(0) vec4<f32> {
  let t = textureSample(uTex, uTexSampler, input.vUv).r;
  let k = t * input.vCol.a;
  if (k < 0.002) {
    discard;
  }
  var col = input.vCol.rgb * k;
  if (u.uTonemap.x > 0.5) {
    col = aces(col * u.uExposure.x);
    col = pow(max(col, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2));
  }
  return vec4<f32>(col, 1.0);
}
`
