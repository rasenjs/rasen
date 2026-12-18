/**
 * Effects system — the original's `src/effects/effects.js`.
 *
 * Ports the particle pools, emitters and the public spawn API (impacts, muzzle
 * flashes, tracers, sparks, smoke, dust, explosions, shells, splashes, debris
 * and decals). The original adds three.js meshes to a scene; here the pools
 * write into reactive geometry buffers that `<Effects>` draws through the
 * material pass.
 */

import { ref, type SignalRef } from '@rasenjs/reactive-signals'
import { SKY_COLORS, SUN_LIGHT } from '../config.ts'
import type { EventBus } from '../tools/events.ts'
import {
  ADD_FRAGMENT,
  ADD_ATLAS_COLS,
  ADD_ATLAS_ROWS,
  createAddAtlas,
  createLitAtlas,
  FLAG_BOUNCE,
  FLAG_KILL,
  FRAME_CONE,
  FRAME_DOT,
  FRAME_FIRE,
  FRAME_GLOW,
  FRAME_MUZZLE_A,
  FRAME_MUZZLE_B,
  FRAME_RING,
  FRAME_SPARK,
  LIT_ATLAS_COLS,
  LIT_ATLAS_ROWS,
  LIT_FRAGMENT,
  PARTICLE_ATTRIBUTES,
  PARTICLE_SAMPLERS,
  PARTICLE_UNIFORMS,
  PARTICLE_VERTEX,
  PARTICLE_WGSL,
  ParticleBatch,
  ParticlePool,
  TracerPool,
} from './particles.ts'
import {
  createDecalAtlas,
  DECAL_ATTRIBUTES,
  DECAL_FRAGMENT,
  DECAL_SAMPLERS,
  DECAL_UNIFORMS,
  DECAL_VERTEX,
  DECAL_WGSL,
  DecalPool,
  DebrisPool,
  ShellPool,
  SimpleLitBatch,
  SIMPLE_LIT_ATTRIBUTES,
  SIMPLE_LIT_FRAGMENT,
  SIMPLE_LIT_UNIFORMS,
  SIMPLE_LIT_VERTEX,
  SIMPLE_LIT_WGSL,
  type ShellRaycastHit,
} from './pools.ts'

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** Plain 3D vector used throughout the effects API. */
export interface Vec3 {
  x: number
  y: number
  z: number
}

/** Colour input: linear RGB triple or sRGB hex integer. */
export type ColorInput = readonly [number, number, number] | number

/** Result of a physics raycast used by effects. */
export interface RaycastHit {
  point: Vec3
  normal: Vec3
  surface?: string
}

/** Construction options for the effects system. */
export interface EffectsOptions {
  /** Physics raycast used for sun visibility, shell floors and the showcase. */
  raycast?: (origin: Vec3, dir: Vec3, maxDist: number) => RaycastHit | null
  /** Ground puddle test (the original's `context.ground.isPuddle`). */
  isPuddle?: (x: number, z: number) => boolean
  /** Resolve a catalog material name to a linear RGB colour (debris tint). */
  getMaterialColor?: (name: string) => readonly [number, number, number] | null
  /** Event bus for `impact`, `explosion`, `shell:bounce`, `player:step`, `player:land`. */
  events?: EventBus
  /** Optional dynamic-light hook (the original's `lightPool.flash`). */
  onFlash?: (pos: Vec3, color: number, intensity: number, distance: number, duration: number) => void
  /** Initial camera position for sorting and distance culling. */
  cameraPos?: Vec3
  /** Player position for the `player:step` / `player:land` event hooks. */
  getPlayerPos?: () => Vec3
}

/** Options for a muzzle flash. */
export interface MuzzleFlashOptions {
  scale?: number
  color?: ColorInput
}

/** Options for a tracer streak. */
export interface TracerOptions {
  color?: ColorInput
  intensity?: number
  speed?: number
  width?: number
  trail?: boolean
}

/** Options for a smoke puff. */
export interface SmokeOptions {
  size?: number
  life?: number
  rise?: number
  color?: ColorInput
  vel?: Vec3
  count?: number
  alpha?: number
}

/** Options for a dust puff. */
export interface DustOptions {
  size?: number
  color?: ColorInput
}

/** Options for a debris burst. */
export interface DebrisOptions {
  color?: ColorInput
  mat?: string
  size?: number
  speed?: number
  normal?: Vec3
  count?: number
  spread?: number
}

/** Options for a continuous emitter. */
export interface EmitterOptions {
  ttl?: number
  scale?: number
  shade?: number
}

/** Continuous emitter presets. */
export type EmitterKind = 'steam' | 'smolder' | 'embers' | 'fire' | 'drip'

/** Handle to a continuous emitter slot. */
export interface Emitter {
  active: boolean
  kind: EmitterKind
  pos: Vec3
  acc: number
  acc2: number
  ttl: number
  scale: number
  shade: number
  t: number
  drop: number
  stop: () => void
  setPos: (p: Vec3) => void
}

/** Current pool occupancy and draw-call counts. */
export interface EffectsStats {
  lit: number
  add: number
  tracers: number
  debris: number
  drawCalls: number
}

/** Payload emitted on the `impact` event bus channel. */
export interface ImpactPayload {
  point: Vec3
  normal: Vec3
  surface: string
  dir: Vec3
  enemy: unknown
  from: string
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const LIT_CAP = 1400
const ADD_CAP = 3200
const ADD_POOL_CAP = 3040
const TRACER_CAP = 48
const DEBRIS_CAP = 256
const SHELL_CAP = 60
const DECAL_CAP = 160
const EMITTER_SLOTS = 24

const UP: Vec3 = { x: 0, y: 1, z: 0 }
const DOWN: Vec3 = { x: 0, y: -1, z: 0 }

function srgbToLinear(c: number): number {
  const v = c / 255
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
}

function hexToLinear(hex: number): [number, number, number] {
  return [
    srgbToLinear((hex >> 16) & 255),
    srgbToLinear((hex >> 8) & 255),
    srgbToLinear(hex & 255),
  ]
}

function toRgb(
  color: ColorInput | undefined,
  dr: number,
  dg: number,
  db: number,
): [number, number, number] {
  if (color === undefined || color === null) return [dr, dg, db]
  if (typeof color === 'number') return hexToLinear(color)
  return [color[0], color[1], color[2]]
}

function randRange(min: number, max: number): number {
  return min + (max - min) * Math.random()
}

function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z) || 1
  v.x /= len
  v.y /= len
  v.z /= len
  return v
}

function setVec(v: Vec3, x: number, y: number, z: number): Vec3 {
  v.x = x
  v.y = y
  v.z = z
  return v
}

function copyVec(out: Vec3, v: Vec3): Vec3 {
  out.x = v.x
  out.y = v.y
  out.z = v.z
  return out
}

function addScaled(out: Vec3, v: Vec3, s: number): Vec3 {
  out.x += v.x * s
  out.y += v.y * s
  out.z += v.z * s
  return out
}

function subVec(out: Vec3, a: Vec3, b: Vec3): Vec3 {
  out.x = a.x - b.x
  out.y = a.y - b.y
  out.z = a.z - b.z
  return out
}

function dotVec(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z
}

function lengthSq(v: Vec3): number {
  return v.x * v.x + v.y * v.y + v.z * v.z
}

/** Random unit direction within `radius` of `center` (the original's `ro`). */
function randomDirAround(center: Vec3, radius: number, out: Vec3): Vec3 {
  const n = Math.random() * 2 - 1
  const s = Math.random() * 2 - 1
  const o = Math.random() * 2 - 1
  const r = Math.hypot(n, s, o) || 1
  const a = (radius * Math.cbrt(Math.random())) / r
  out.x = center.x + n * a
  out.y = center.y + s * a
  out.z = center.z + o * a
  const l = Math.hypot(out.x, out.y, out.z)
  if (l < 1e-4) {
    out.x = center.x
    out.y = center.y
    out.z = center.z
  } else {
    out.x /= l
    out.y /= l
    out.z /= l
  }
  return out
}

const EMPTY = new Float32Array(0)

// ---------------------------------------------------------------------------
// Effects
// ---------------------------------------------------------------------------

/** Central effects system: pools, emitters and the public spawn API. */
export class Effects {
  readonly litPool = new ParticlePool(LIT_CAP, true)
  readonly addPool = new ParticlePool(ADD_POOL_CAP, false)
  readonly tracerPool = new TracerPool(TRACER_CAP)
  readonly debrisPool = new DebrisPool(DEBRIS_CAP)
  readonly shellPool: ShellPool
  readonly decalPool: DecalPool

  readonly litBatch = new ParticleBatch(LIT_CAP)
  readonly addBatch = new ParticleBatch(ADD_CAP)
  readonly debrisBatch = new SimpleLitBatch(DEBRIS_CAP * 96)
  readonly shellBatch = new SimpleLitBatch(SHELL_CAP * 288)

  readonly litAtlas = createLitAtlas(128)
  readonly addAtlas = createAddAtlas(128)
  readonly decalAtlas = createDecalAtlas(256)

  readonly litGeometry: SignalRef<Float32Array> = ref<Float32Array>(EMPTY)
  readonly addGeometry: SignalRef<Float32Array> = ref<Float32Array>(EMPTY)
  readonly debrisGeometry: SignalRef<Float32Array> = ref<Float32Array>(EMPTY)
  readonly shellGeometry: SignalRef<Float32Array> = ref<Float32Array>(EMPTY)
  readonly decalGeometry: SignalRef<Float32Array> = ref<Float32Array>(EMPTY)

  /** Global wind applied to smoke and dust particles (m/s). */
  readonly wind: Vec3 = { x: -0.8, y: 0, z: 0.3 }
  /** Linear sun colour scaled for particle lighting. */
  readonly sun: [number, number, number]
  /** Normalised direction toward the sun. */
  readonly sunDir: Vec3
  /** Ambient light colours for downward/upward-facing particles. */
  readonly ambLo: [number, number, number]
  readonly ambHi: [number, number, number]

  readonly options: EffectsOptions
  /** Simulation time (seconds). */
  time = 0
  /** Last known camera position, used for distance culling and sorting. */
  cameraPos: Vec3

  private lastTracerTrail = 0
  private lastFlash = 0
  private readonly emitters: Emitter[] = []

  private readonly tmpA: Vec3 = { x: 0, y: 0, z: 0 }
  private readonly tmpB: Vec3 = { x: 0, y: 0, z: 0 }
  private readonly tmpC: Vec3 = { x: 0, y: 0, z: 0 }
  private readonly tmpD: Vec3 = { x: 0, y: 0, z: 0 }
  private readonly tmpE: Vec3 = { x: 0, y: 0, z: 0 }
  private readonly tmpF: Vec3 = { x: 0, y: 0, z: 0 }

  constructor(options: EffectsOptions = {}) {
    this.options = options
    this.cameraPos = options.cameraPos ? { ...options.cameraPos } : { x: 0, y: 0, z: 0 }
    const sunScale = (SUN_LIGHT.intensity / Math.PI) * 0.9
    this.sun = [
      SUN_LIGHT.color[0] * sunScale,
      SUN_LIGHT.color[1] * sunScale,
      SUN_LIGHT.color[2] * sunScale,
    ]
    this.sunDir = normalize({ x: SUN_LIGHT.dir.x, y: SUN_LIGHT.dir.y, z: SUN_LIGHT.dir.z })
    this.ambHi = [
      SKY_COLORS.zenith[0] * 0.6 + SKY_COLORS.horizonAway[0] * 0.5 + SKY_COLORS.fog[0] * 0.25,
      SKY_COLORS.zenith[1] * 0.6 + SKY_COLORS.horizonAway[1] * 0.5 + SKY_COLORS.fog[1] * 0.25,
      SKY_COLORS.zenith[2] * 0.6 + SKY_COLORS.horizonAway[2] * 0.5 + SKY_COLORS.fog[2] * 0.25,
    ]
    this.ambLo = [
      SKY_COLORS.horizonAway[0] * 0.3 + SKY_COLORS.fog[0] * 0.14,
      SKY_COLORS.horizonAway[1] * 0.3 + SKY_COLORS.fog[1] * 0.14,
      SKY_COLORS.horizonAway[2] * 0.3 + SKY_COLORS.fog[2] * 0.14,
    ]
    this.decalPool = new DecalPool(this.decalAtlas, DECAL_CAP)
    const brass = options.getMaterialColor?.('brass') ?? null
    this.shellPool = new ShellPool(SHELL_CAP, brass ?? undefined)
    for (let i = 0; i < EMITTER_SLOTS; i++) {
      const emitter: Emitter = {
        active: false,
        kind: 'steam',
        pos: { x: 0, y: 0, z: 0 },
        acc: 0,
        acc2: 0,
        ttl: Infinity,
        scale: 1,
        shade: 1,
        t: 0,
        drop: -1,
        stop: () => {
          emitter.active = false
        },
        setPos: (p: Vec3) => {
          emitter.pos.x = p.x
          emitter.pos.y = p.y
          emitter.pos.z = p.z
        },
      }
      this.emitters.push(emitter)
    }
    if (options.events) {
      options.events.on('impact', (payload) => {
        const p = payload as ImpactPayload | undefined
        if (!p || !p.point) return
        this.impact(p.point, p.normal, p.surface, p.dir, p.enemy)
      })
      options.events.on('player:step', (payload) => {
        const p = payload as { pos?: Vec3; surface?: string; sprint?: boolean } | undefined
        const pos = p?.pos ?? this.options.getPlayerPos?.() ?? this.cameraPos
        if (!pos) return
        if (p?.surface === 'water' || this.isPuddle(pos.x, pos.z)) {
          this.splash({ x: pos.x, y: Math.max(0, pos.y), z: pos.z }, p?.sprint ? 0.55 : 0.4)
        }
      })
      options.events.on('player:land', (payload) => {
        const p = payload as { surface?: string; speed?: number } | undefined
        const pos = this.options.getPlayerPos?.() ?? this.cameraPos
        if (p?.surface === 'water' || this.isPuddle(pos.x, pos.z)) {
          this.splash({ x: pos.x, y: Math.max(0, pos.y), z: pos.z }, 0.9)
        } else if (p && p.speed !== undefined && p.speed > 5) {
          const shade = this.sunVisibility(pos, null)
          for (let i = 0; i < 6; i++) {
            const angle = Math.random() * 6.283
            this.emitLit(
              pos.x + Math.cos(angle) * 0.2,
              pos.y + 0.08,
              pos.z + Math.sin(angle) * 0.2,
              Math.cos(angle) * 1.6,
              0.3,
              Math.sin(angle) * 1.6,
              randRange(0.7, 1.2),
              0.15,
              randRange(0.5, 0.8),
              0.45,
              0.44,
              0.42,
              0.22,
              shade,
              3,
              0.1,
              0.8,
              -1,
            )
          }
        }
      })
    }
  }

  // --- internal helpers ----------------------------------------------------

  private isPuddle(x: number, z: number): boolean {
    try {
      return !!this.options.isPuddle?.(x, z)
    } catch {
      return false
    }
  }

  private flash(pos: Vec3, color: number, intensity: number, distance: number, duration: number): void {
    this.options.onFlash?.(pos, color, intensity, distance, duration)
  }

  /** Sun visibility at a point (the original's `m`). */
  private sunVisibility(pos: Vec3, dir: Vec3 | null): number {
    const raycast = this.options.raycast
    if (!raycast) return 1
    const origin = this.tmpE
    copyVec(origin, pos)
    if (dir) addScaled(origin, dir, 0.08)
    origin.y += 0.03
    try {
      const hit = raycast(origin, this.sunDir, 90)
      return hit ? 0.2 : 1
    } catch {
      return 1
    }
  }

  /** Floor height below a point (the original's `A`). */
  private floorAt(pos: Vec3): number {
    const raycast = this.options.raycast
    if (!raycast) return -50
    const origin = this.tmpE
    copyVec(origin, pos)
    origin.y += 0.1
    try {
      const hit = raycast(origin, DOWN, 12)
      return hit ? hit.point.y : -50
    } catch {
      return -50
    }
  }

  /** Emit a lit particle (the original's `_`). */
  private emitLit(
    px: number,
    py: number,
    pz: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    sizeStart: number,
    sizeEnd: number,
    r: number,
    g: number,
    b: number,
    alpha: number,
    shade: number,
    drag: number,
    grav: number,
    wind: number,
    frame: number,
  ): number {
    const pool = this.litPool
    const idx = pool.emit(px, py, pz, vx, vy, vz, life, sizeStart, sizeEnd)
    if (idx < 0) return -1
    pool.r[idx] = r
    pool.g[idx] = g
    pool.b[idx] = b
    pool.a[idx] = alpha
    pool.shade[idx] = shade
    pool.drag[idx] = drag
    pool.grav[idx] = -grav
    pool.wind[idx] = wind
    pool.turb[idx] = 0.5
    pool.rot[idx] = Math.random() * 6.283
    pool.rotVel[idx] = (Math.random() - 0.5) * 1.2
    pool.frame[idx] = frame < 0 ? (Math.random() * 6) | 0 : frame
    pool.fadeIn[idx] = 0.06
    pool.fadeOut[idx] = 0.3
    pool.sizePower[idx] = 2.5
    return idx
  }

  /** Emit an additive spark (the original's `M`). */
  private emitSpark(
    px: number,
    py: number,
    pz: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    sizeStart: number,
    r: number,
    g: number,
    b: number,
    flags: number,
  ): number {
    const pool = this.addPool
    const idx = pool.emit(px, py, pz, vx, vy, vz, life, sizeStart, sizeStart * 0.5)
    if (idx < 0) return -1
    pool.mode[idx] = 1
    pool.frame[idx] = FRAME_SPARK
    pool.stretch[idx] = 0.03
    pool.grav[idx] = 9.81
    pool.drag[idx] = 0.9
    pool.ramp[idx] = 1
    pool.r[idx] = r * 0.6
    pool.g[idx] = g * 0.6
    pool.b[idx] = b * 0.6
    pool.fadeOut[idx] = 0.55
    pool.flags[idx] = flags
    pool.sizePower[idx] = 1
    return idx
  }

  /** Emit a burst of sparks (the original's `E`). */
  private emitSparkBurst(
    pos: Vec3,
    dir: Vec3,
    count: number,
    vmin: number,
    vmax: number,
    spread: number,
    lifeMin: number,
    lifeMax: number,
    r: number,
    g: number,
    b: number,
    flags: number,
  ): void {
    const spreadDir = this.tmpD
    for (let i = 0; i < count; i++) {
      randomDirAround(dir, spread, spreadDir)
      const speed = randRange(vmin, vmax) * (0.35 + 0.65 * Math.random())
      this.emitSpark(
        pos.x,
        pos.y,
        pos.z,
        spreadDir.x * speed,
        spreadDir.y * speed,
        spreadDir.z * speed,
        randRange(lifeMin, lifeMax),
        randRange(0.01, 0.02),
        r * randRange(0.6, 1.2),
        g * randRange(0.6, 1.2),
        b,
        flags,
      )
    }
  }

  /** Emit an additive flash (the original's `w`). */
  private emitFlash(
    px: number,
    py: number,
    pz: number,
    life: number,
    sizeStart: number,
    sizeEnd: number,
    r: number,
    g: number,
    b: number,
    frame: number,
  ): number {
    const pool = this.addPool
    const idx = pool.emit(px, py, pz, 0, 0, 0, life, sizeStart, sizeEnd)
    if (idx < 0) return -1
    pool.frame[idx] = frame
    pool.r[idx] = r
    pool.g[idx] = g
    pool.b[idx] = b
    pool.fadeOut[idx] = 0.2
    pool.rot[idx] = Math.random() * 6.283
    pool.sizePower[idx] = 1.5
    return idx
  }

  /** Emit a surface-aligned ring (the original's `S`). */
  private emitRing(
    px: number,
    py: number,
    pz: number,
    life: number,
    sizeStart: number,
    sizeEnd: number,
    r: number,
    g: number,
    b: number,
  ): number {
    const pool = this.addPool
    const idx = pool.emit(px, py, pz, 0, 0, 0, life, sizeStart, sizeEnd)
    if (idx < 0) return -1
    pool.mode[idx] = 2
    pool.frame[idx] = FRAME_RING
    // The original's depth-based soft fade keeps ground rings almost invisible
    // where they sit a few millimetres above the floor. The material pass has
    // no scene depth to sample, so approximate that fade with a fixed dim.
    const fade = 0.1
    pool.r[idx] = r * fade
    pool.g[idx] = g * fade
    pool.b[idx] = b * fade
    pool.fadeOut[idx] = 0.15
    pool.fadeIn[idx] = 0.08
    pool.sizePower[idx] = 2.2
    pool.rot[idx] = Math.random() * 6.283
    return idx
  }

  /** Emit debris chunks (the original's `z`). */
  private emitDebris(
    pos: Vec3,
    dir: Vec3,
    count: number,
    vmin: number,
    vmax: number,
    sxMin: number,
    sxMax: number,
    syMin: number,
    syMax: number,
    szMin: number,
    szMax: number,
    r: number,
    g: number,
    b: number,
    spread: number,
    floor: number,
  ): void {
    const spreadDir = this.tmpD
    for (let i = 0; i < count; i++) {
      randomDirAround(dir, spread, spreadDir)
      const speed = randRange(vmin, vmax)
      const scale = randRange(0.8, 1.15)
      this.debrisPool.add(
        pos.x + spreadDir.x * 0.02,
        pos.y + spreadDir.y * 0.02,
        pos.z + spreadDir.z * 0.02,
        spreadDir.x * speed,
        spreadDir.y * speed + 0.8,
        spreadDir.z * speed,
        randRange(sxMin, sxMax),
        randRange(syMin, syMax),
        randRange(szMin, szMax),
        r * scale,
        g * scale,
        b * scale,
        randRange(3.5, 6),
        floor,
      )
    }
  }

  // --- public spawn API ----------------------------------------------------

  /** Spark burst (the original's `H`). */
  sparks(pos: Vec3, dir?: Vec3 | null, count = 12): void {
    const dirScratch = this.tmpB
    copyVec(dirScratch, dir ?? UP)
    if (lengthSq(dirScratch) < 1e-6) copyVec(dirScratch, UP)
    normalize(dirScratch)
    this.emitSparkBurst(pos, dirScratch, count, 5, 18, 0.6, 0.15, 0.5, 36, 22, 9, FLAG_BOUNCE)
    this.emitFlash(pos.x, pos.y, pos.z, 0.05, 0.2, 0.35, 10, 6.5, 3, FRAME_GLOW)
  }

  /** Smoke puff (the original's `O`). */
  smoke(pos: Vec3, opts: SmokeOptions = {}): void {
    const size = opts.size || 1
    const life = opts.life || 2.5
    const rise = opts.rise === undefined ? 0.6 : opts.rise
    const color = toRgb(opts.color, 0.32, 0.32, 0.33)
    const vel = opts.vel
    const shade = this.sunVisibility(pos, null)
    const count = opts.count || 3
    for (let i = 0; i < count; i++) {
      this.emitLit(
        pos.x + (Math.random() - 0.5) * 0.2 * size,
        pos.y + (Math.random() - 0.5) * 0.2 * size,
        pos.z + (Math.random() - 0.5) * 0.2 * size,
        (vel ? vel.x : 0) + (Math.random() - 0.5) * 0.4,
        (vel ? vel.y : 0) + Math.random() * 0.3,
        (vel ? vel.z : 0) + (Math.random() - 0.5) * 0.4,
        life * randRange(0.75, 1.2),
        size * 0.3,
        size * randRange(1, 1.5),
        color[0],
        color[1],
        color[2],
        opts.alpha || 0.4,
        shade,
        1.2,
        rise,
        1,
        -1,
      )
    }
  }

  /** Dust puff (the original's `q`). */
  dust(
    pos: Vec3,
    dir?: Vec3 | null,
    size = 1,
    r = 0.5,
    g = 0.48,
    b = 0.45,
  ): number {
    const normalScratch = this.tmpA
    copyVec(normalScratch, dir ?? UP)
    if (lengthSq(normalScratch) < 1e-6) copyVec(normalScratch, UP)
    normalize(normalScratch)
    const shade = this.sunVisibility(pos, normalScratch)
    const spreadDir = this.tmpD
    for (let i = 0; i < 8; i++) {
      randomDirAround(normalScratch, 0.5, spreadDir)
      const speed = randRange(1, 4.5) * size
      const k = randRange(0.85, 1.1)
      this.emitLit(
        pos.x + normalScratch.x * 0.03,
        pos.y + normalScratch.y * 0.03,
        pos.z + normalScratch.z * 0.03,
        spreadDir.x * speed,
        spreadDir.y * speed,
        spreadDir.z * speed,
        randRange(0.5, 1.1),
        0.08 * size,
        randRange(0.35, 0.7) * size,
        r * k,
        g * k,
        b * k,
        0.9,
        shade,
        3.5,
        0.15,
        0.6,
        i < 3 ? 7 : -1,
      )
    }
    for (let i = 0; i < 2; i++) {
      this.emitLit(
        pos.x + normalScratch.x * 0.15,
        pos.y + normalScratch.y * 0.15,
        pos.z + normalScratch.z * 0.15,
        normalScratch.x * 0.5 + (Math.random() - 0.5) * 0.3,
        normalScratch.y * 0.5 + 0.1,
        normalScratch.z * 0.5 + (Math.random() - 0.5) * 0.3,
        randRange(2.2, 3.6),
        0.25 * size,
        randRange(0.9, 1.5) * size,
        r,
        g,
        b,
        0.28,
        shade,
        1.5,
        0.1,
        1,
        -1,
      )
    }
    return shade
  }

  /** Debris burst (the original's `U`). */
  debris(pos: Vec3, opts: DebrisOptions = {}): void {
    let color: [number, number, number]
    if (opts.color !== undefined) {
      color = toRgb(opts.color, 0.4, 0.4, 0.4)
    } else if (opts.mat) {
      const matColor = this.options.getMaterialColor?.(opts.mat) ?? null
      color = matColor ? [matColor[0], matColor[1], matColor[2]] : [0.4, 0.4, 0.4]
    } else {
      color = [0.4, 0.39, 0.37]
    }
    const size = opts.size || 0.06
    const speed = opts.speed || 5
    const normalScratch = this.tmpA
    copyVec(normalScratch, opts.normal ?? UP)
    normalize(normalScratch)
    this.emitDebris(
      pos,
      normalScratch,
      Math.min(opts.count || 6, 40),
      speed * 0.4,
      speed * 1.3,
      size * 0.4,
      size * 1.2,
      size * 0.3,
      size * 0.9,
      size * 0.4,
      size * 1.2,
      color[0],
      color[1],
      color[2],
      opts.spread || 1,
      this.floorAt(pos),
    )
  }

  /** Water splash (the original's `T`). */
  splash(pos: Vec3, scale = 1): void {
    const shade = this.sunVisibility(pos, UP)
    const y = pos.y
    for (let i = 0; i < 5; i++) {
      const size = randRange(0.35, 0.6) * scale
      const idx = this.emitLit(
        pos.x + (Math.random() - 0.5) * 0.08 * scale,
        y + 0.1 * scale,
        pos.z + (Math.random() - 0.5) * 0.08 * scale,
        (Math.random() - 0.5) * 0.5,
        randRange(1.6, 2.8) * Math.sqrt(scale),
        (Math.random() - 0.5) * 0.5,
        randRange(0.4, 0.65),
        size * 0.3,
        size,
        0.72,
        0.78,
        0.84,
        0.95,
        shade,
        0.5,
        -7,
        0,
        6,
      )
      if (idx >= 0) {
        const pool = this.litPool
        pool.rot[idx] = (Math.random() - 0.5) * 0.3
        pool.rotVel[idx] = 0
        pool.turb[idx] = 0
        pool.sizePower[idx] = 3
        pool.fadeOut[idx] = 0.4
      }
    }
    for (let i = 0; i < 2; i++) {
      this.emitLit(
        pos.x,
        y + 0.15 * scale,
        pos.z,
        (Math.random() - 0.5) * 0.6,
        0.5,
        (Math.random() - 0.5) * 0.6,
        randRange(0.7, 1.1),
        0.2 * scale,
        0.7 * scale,
        0.7,
        0.75,
        0.8,
        0.14,
        shade,
        2,
        0,
        0.8,
        -1,
      )
    }
    const r = 1.9 * shade + 0.35
    const g = 1.5 * shade + 0.45
    const b = 1.05 * shade + 0.55
    const drops = Math.round(14 * Math.min(scale, 1.6))
    const spreadDir = this.tmpD
    for (let i = 0; i < drops; i++) {
      randomDirAround(UP, 0.75, spreadDir)
      const speed = randRange(1.5, 4.8) * Math.sqrt(scale)
      const idx = this.addPool.emit(
        pos.x,
        y + 0.03,
        pos.z,
        spreadDir.x * speed,
        Math.abs(spreadDir.y) * speed,
        spreadDir.z * speed,
        randRange(0.5, 1),
        randRange(0.012, 0.024),
        0.01,
      )
      if (idx >= 0) {
        const pool = this.addPool
        pool.mode[idx] = 1
        pool.frame[idx] = FRAME_DOT
        pool.stretch[idx] = 0.012
        pool.grav[idx] = 9.81
        pool.drag[idx] = 0.4
        pool.r[idx] = r
        pool.g[idx] = g
        pool.b[idx] = b
        pool.fadeOut[idx] = 0.7
        pool.flags[idx] = FLAG_KILL
        pool.sizePower[idx] = 1
        pool.groundY[idx] = y
      }
    }
    this.emitRing(
      pos.x,
      y + 0.012,
      pos.z,
      0.9,
      0.12 * scale,
      1.5 * scale,
      0.3 * shade + 0.08,
      0.27 * shade + 0.09,
      0.22 * shade + 0.1,
    )
    const ring = this.emitRing(
      pos.x,
      y + 0.012,
      pos.z,
      1.3,
      0.05 * scale,
      1 * scale,
      0.2 * shade + 0.05,
      0.18 * shade + 0.06,
      0.15 * shade + 0.07,
    )
    if (ring >= 0) this.addPool.fadeIn[ring] = 0.35
  }

  /** Bullet impact (the original's `C`). */
  impact(
    point: Vec3,
    normal?: Vec3 | null,
    surface = 'concrete',
    dir?: Vec3 | null,
    enemy?: unknown,
  ): void {
    const normalScratch = this.tmpA
    copyVec(normalScratch, normal ?? UP)
    if (lengthSq(normalScratch) < 1e-6) copyVec(normalScratch, UP)
    normalize(normalScratch)
    const dirScratch = this.tmpB
    if (dir && lengthSq(dir) > 1e-6) copyVec(dirScratch, dir)
    else setVec(dirScratch, -normalScratch.x, -normalScratch.y, -normalScratch.z)
    normalize(dirScratch)
    const reflectDir = this.tmpC
    copyVec(reflectDir, dirScratch)
    addScaled(reflectDir, normalScratch, -2 * dotVec(dirScratch, normalScratch))
    normalize(reflectDir)
    const l = this.tmpF
    copyVec(l, point)
    let surf = surface
    if (enemy) surf = 'enemy'
    if (
      surf !== 'enemy' &&
      surf !== 'water' &&
      normalScratch.y > 0.7 &&
      this.isPuddle(l.x, l.z) &&
      l.y < 0.08
    ) {
      surf = 'water'
    }
    const cam = this.cameraPos
    const dx = cam.x - l.x
    const dy = cam.y - l.y
    const dz = cam.z - l.z
    const far = dx * dx + dy * dy + dz * dz > 3025
    const lightScale = far ? 0.5 : 1
    const normalX = normalScratch.x
    const normalY = normalScratch.y
    const normalZ = normalScratch.z
    const spreadDir = this.tmpD
    const pool = this.litPool
    const add = this.addPool
    switch (surf) {
      case 'metal': {
        copyVec(spreadDir, reflectDir)
        addScaled(spreadDir, normalScratch, 0.6)
        normalize(spreadDir)
        copyVec(dirScratch, spreadDir)
        this.emitSparkBurst(l, dirScratch, Math.round(18 * lightScale), 6, 24, 0.55, 0.1, 0.38, 40, 25, 10.5, 0)
        this.emitSparkBurst(l, dirScratch, 2 + ((Math.random() * 2) | 0), 9, 18, 0.9, 0.7, 1.3, 32, 18, 7, FLAG_BOUNCE)
        this.emitFlash(l.x + normalX * 0.03, l.y + normalY * 0.03, l.z + normalZ * 0.03, 0.05, 0.25, 0.45, 16, 11, 5.5, FRAME_GLOW)
        this.emitFlash(
          l.x + normalX * 0.04,
          l.y + normalY * 0.04,
          l.z + normalZ * 0.04,
          0.04,
          0.35,
          0.5,
          9,
          6,
          2.6,
          FRAME_MUZZLE_A + ((Math.random() * 2) | 0),
        )
        if (this.time - this.lastFlash > 0.09) {
          this.lastFlash = this.time
          const flashPos = this.tmpE
          copyVec(flashPos, l)
          addScaled(flashPos, normalScratch, 0.12)
          this.flash(flashPos, 16760944, 10, 5, 0.05)
        }
        const shade = this.sunVisibility(l, normalScratch)
        for (let i = 0; i < 2; i++) {
          this.emitLit(
            l.x + normalX * 0.04,
            l.y + normalY * 0.04,
            l.z + normalZ * 0.04,
            normalX * 0.8 + (Math.random() - 0.5) * 0.5,
            normalY * 0.8 + 0.2,
            normalZ * 0.8 + (Math.random() - 0.5) * 0.5,
            randRange(0.5, 0.9),
            0.06,
            randRange(0.3, 0.5),
            0.4,
            0.4,
            0.41,
            0.4,
            shade,
            2.5,
            0.3,
            0.8,
            -1,
          )
        }
        if (!far) {
          this.emitDebris(
            l,
            normalScratch,
            2,
            1.5,
            4,
            0.012,
            0.03,
            0.003,
            0.005,
            0.01,
            0.025,
            0.2,
            0.21,
            0.23,
            0.8,
            this.floorAt(l),
          )
        }
        this.decalPool.add(l, normalScratch, 'bullet_metal')
        break
      }
      case 'wood': {
        const shade = this.dust(l, normalScratch, 0.75, 0.5, 0.42, 0.32)
        this.emitDebris(
          l,
          normalScratch,
          far ? 3 : 7,
          2,
          6,
          0.004,
          0.009,
          0.03,
          0.1,
          0.004,
          0.012,
          0.62,
          0.5,
          0.33,
          0.7,
          this.floorAt(l),
        )
        if (shade > 0.5 && Math.random() < 0.3) {
          this.emitFlash(l.x, l.y, l.z, 0.04, 0.1, 0.2, 3, 2, 1, FRAME_GLOW)
        }
        this.decalPool.add(l, normalScratch, 'bullet_wood')
        break
      }
      case 'water': {
        this.splash(l, 1)
        break
      }
      case 'rubber':
      case 'dirt': {
        const shade = this.sunVisibility(l, normalScratch)
        const dirt = surf === 'dirt'
        const cr = dirt ? 0.3 : 0.14
        const cg = dirt ? 0.25 : 0.14
        const cb = dirt ? 0.19 : 0.14
        for (let i = 0; i < 5; i++) {
          randomDirAround(normalScratch, 0.6, spreadDir)
          const speed = randRange(0.6, 2.6)
          this.emitLit(
            l.x + normalX * 0.03,
            l.y + normalY * 0.03,
            l.z + normalZ * 0.03,
            spreadDir.x * speed,
            spreadDir.y * speed,
            spreadDir.z * speed,
            randRange(0.5, 1),
            0.07,
            randRange(0.3, 0.55),
            cr,
            cg,
            cb,
            0.85,
            shade,
            3.5,
            0.1,
            0.6,
            i < 2 ? 7 : -1,
          )
        }
        this.emitDebris(
          l,
          normalScratch,
          3,
          1.5,
          4,
          0.01,
          0.03,
          0.008,
          0.02,
          0.01,
          0.03,
          cr * 0.8,
          cg * 0.8,
          cb * 0.8,
          0.7,
          this.floorAt(l),
        )
        this.decalPool.add(l, normalScratch, 'soot', 0.2, 1, 0.8)
        break
      }
      case 'glass': {
        for (let i = 0; i < 12; i++) {
          randomDirAround(normalScratch, 0.9, spreadDir)
          const speed = randRange(1.5, 6)
          const idx = add.emit(
            l.x,
            l.y,
            l.z,
            spreadDir.x * speed,
            spreadDir.y * speed,
            spreadDir.z * speed,
            randRange(0.4, 0.9),
            randRange(0.012, 0.02),
            0.008,
          )
          if (idx >= 0) {
            add.mode[idx] = 1
            add.frame[idx] = FRAME_DOT
            add.stretch[idx] = 0.01
            add.grav[idx] = 9.81
            add.r[idx] = 2.6
            add.g[idx] = 2.7
            add.b[idx] = 2.8
            add.flags[idx] = FLAG_KILL
            add.ramp[idx] = 3
          }
        }
        this.emitDebris(
          l,
          normalScratch,
          4,
          1.5,
          5,
          0.01,
          0.03,
          0.002,
          0.004,
          0.01,
          0.03,
          0.62,
          0.72,
          0.74,
          0.8,
          this.floorAt(l),
        )
        this.emitLit(
          l.x,
          l.y,
          l.z,
          normalX * 0.6,
          normalY * 0.6 + 0.2,
          normalZ * 0.6,
          0.6,
          0.08,
          0.4,
          0.75,
          0.8,
          0.82,
          0.2,
          this.sunVisibility(l, normalScratch),
          2.5,
          0.2,
          0.8,
          -1,
        )
        this.decalPool.add(l, normalScratch, 'bullet_glass')
        break
      }
      case 'enemy': {
        copyVec(spreadDir, reflectDir)
        addScaled(spreadDir, normalScratch, 0.8)
        normalize(spreadDir)
        copyVec(dirScratch, spreadDir)
        this.emitSparkBurst(l, dirScratch, Math.round(13 * lightScale), 5, 20, 0.9, 0.12, 0.45, 42, 29, 14, 0)
        this.emitSparkBurst(l, dirScratch, 2, 6, 12, 1, 0.6, 1.1, 32, 18, 7, FLAG_BOUNCE)
        this.emitFlash(l.x, l.y, l.z, 0.06, 0.3, 0.55, 18, 12, 6, FRAME_GLOW)
        this.emitFlash(
          l.x,
          l.y,
          l.z,
          0.04,
          0.3,
          0.45,
          8,
          5,
          2.4,
          FRAME_MUZZLE_A + ((Math.random() * 2) | 0),
        )
        if (this.time - this.lastFlash > 0.09) {
          this.lastFlash = this.time
          this.flash(l, 16756832, 8, 4.5, 0.05)
        }
        const shade = this.sunVisibility(l, normalScratch)
        for (let i = 0; i < 2; i++) {
          this.emitLit(
            l.x,
            l.y,
            l.z,
            normalX * 0.5 + (Math.random() - 0.5) * 0.4,
            normalY * 0.5 + 0.3,
            normalZ * 0.5 + (Math.random() - 0.5) * 0.4,
            randRange(0.6, 1.1),
            0.06,
            randRange(0.3, 0.5),
            0.13,
            0.13,
            0.14,
            0.65,
            shade,
            2.2,
            0.5,
            0.9,
            -1,
          )
        }
        if (!far) {
          const dark = Math.random() < 0.35
          this.emitDebris(
            l,
            normalScratch,
            3,
            2,
            6,
            0.012,
            0.035,
            0.004,
            0.008,
            0.012,
            0.03,
            0.6,
            dark ? 0.2 : 0.62,
            dark ? 0.05 : 0.64,
            0.8,
            this.floorAt(l),
          )
        }
        break
      }
      default: {
        this.dust(l, normalScratch, 1, 0.52, 0.5, 0.47)
        this.emitDebris(
          l,
          normalScratch,
          far ? 2 : 4,
          1.5,
          5.5,
          0.012,
          0.035,
          0.008,
          0.02,
          0.012,
          0.035,
          0.42,
          0.41,
          0.39,
          0.7,
          this.floorAt(l),
        )
        copyVec(spreadDir, reflectDir)
        addScaled(spreadDir, normalScratch, 0.7)
        normalize(spreadDir)
        copyVec(dirScratch, spreadDir)
        for (let i = 0; i < 4; i++) {
          randomDirAround(dirScratch, 0.5, spreadDir)
          const speed = randRange(3, 9)
          const idx = this.emitLit(
            l.x,
            l.y,
            l.z,
            spreadDir.x * speed,
            spreadDir.y * speed,
            spreadDir.z * speed,
            randRange(0.25, 0.45),
            0.03,
            0.09,
            0.6,
            0.58,
            0.54,
            0.7,
            1,
            2,
            -6,
            0.2,
            7,
          )
          if (idx >= 0) pool.turb[idx] = 0
        }
        if (Math.random() < 0.3) {
          this.emitSparkBurst(l, dirScratch, 3, 4, 10, 0.6, 0.08, 0.2, 26, 15, 6, 0)
        }
        this.decalPool.add(l, normalScratch, 'bullet_concrete')
        break
      }
    }
  }

  /** Tracer round (the original's `G`). */
  tracer(from: Vec3, to: Vec3, opts: TracerOptions = {}): void {
    const color = toRgb(opts.color, 1, 0.8, 0.46)
    const intensity = opts.intensity || 16
    this.tracerPool.add(
      from.x,
      from.y,
      from.z,
      to.x,
      to.y,
      to.z,
      color[0] * intensity,
      color[1] * intensity,
      color[2] * intensity,
      opts.speed || 260,
      opts.width || 0.024,
    )
    if (this.time - this.lastTracerTrail > 0.07 && opts.trail !== false) {
      this.lastTracerTrail = this.time
      const spreadDir = this.tmpD
      subVec(spreadDir, to, from)
      const len = Math.hypot(spreadDir.x, spreadDir.y, spreadDir.z)
      if (len > 2) {
        spreadDir.x /= len
        spreadDir.y /= len
        spreadDir.z /= len
        const count = 5
        const maxLen = Math.min(len, 7)
        const shade = this.sunVisibility(from, null)
        for (let i = 0; i < count; i++) {
          const dist = 0.6 + ((i + Math.random()) / count) * (maxLen - 0.6)
          const idx = this.emitLit(
            from.x + spreadDir.x * dist,
            from.y + spreadDir.y * dist,
            from.z + spreadDir.z * dist,
            spreadDir.x * 0.6,
            0.05,
            spreadDir.z * 0.6,
            randRange(0.45, 0.8),
            0.04,
            randRange(0.12, 0.2),
            0.6,
            0.6,
            0.62,
            0.1,
            shade,
            2,
            0.1,
            0.7,
            -1,
          )
          if (idx >= 0) this.litPool.fadeIn[idx] = 0.25
        }
      }
    }
  }

  /** Muzzle flash (the original's `j`). */
  muzzleFlash(pos: Vec3, dir?: Vec3 | null, opts: MuzzleFlashOptions = {}): void {
    const scale = opts.scale || 1
    const dirScratch = this.tmpB
    copyVec(dirScratch, dir ?? UP)
    if (lengthSq(dirScratch) < 1e-6) setVec(dirScratch, 0, 0, -1)
    normalize(dirScratch)
    const color = toRgb(opts.color, 1, 0.68, 0.32)
    const x = pos.x
    const y = pos.y
    const z = pos.z
    const r = color[0]
    const g = color[1]
    const b = color[2]
    this.emitFlash(
      x + dirScratch.x * 0.1 * scale,
      y + dirScratch.y * 0.1 * scale,
      z + dirScratch.z * 0.1 * scale,
      0.045,
      0.75 * scale,
      1.15 * scale,
      34 * r,
      34 * g,
      34 * b,
      FRAME_MUZZLE_A,
    )
    this.emitFlash(
      x + dirScratch.x * 0.14 * scale,
      y + dirScratch.y * 0.14 * scale,
      z + dirScratch.z * 0.14 * scale,
      0.035,
      0.5 * scale,
      0.85 * scale,
      22 * r,
      22 * g,
      22 * b,
      FRAME_MUZZLE_B,
    )
    this.emitFlash(
      x + dirScratch.x * 0.05 * scale,
      y + dirScratch.y * 0.05 * scale,
      z + dirScratch.z * 0.05 * scale,
      0.045,
      0.13 * scale,
      0.2 * scale,
      22,
      22 * (g + 0.25),
      22 * (b + 0.3),
      FRAME_GLOW,
    )
    this.emitFlash(x, y, z, 0.05, 0.8 * scale, 1.1 * scale, 0.4 * r, 0.4 * g, 0.4 * b, FRAME_GLOW)
    const idx = this.addPool.emit(
      x + dirScratch.x * 0.4 * scale,
      y + dirScratch.y * 0.4 * scale,
      z + dirScratch.z * 0.4 * scale,
      -dirScratch.x,
      -dirScratch.y,
      -dirScratch.z,
      0.04,
      0.11 * scale,
      0.14 * scale,
    )
    if (idx >= 0) {
      const pool = this.addPool
      pool.mode[idx] = 1
      pool.frame[idx] = FRAME_CONE
      pool.stretch[idx] = 0.9 * scale
      pool.r[idx] = 18 * r
      pool.g[idx] = 18 * g
      pool.b[idx] = 18 * b
      pool.fadeOut[idx] = 0.3
    }
    const spreadDir = this.tmpD
    for (let i = 0; i < 3; i++) {
      randomDirAround(dirScratch, 0.25, spreadDir)
      const speed = randRange(8, 22)
      this.emitSpark(
        x,
        y,
        z,
        spreadDir.x * speed,
        spreadDir.y * speed,
        spreadDir.z * speed,
        randRange(0.08, 0.22),
        0.012,
        30,
        18,
        7,
        0,
      )
    }
    this.emitLit(
      x + dirScratch.x * 0.2,
      y + dirScratch.y * 0.2,
      z + dirScratch.z * 0.2,
      dirScratch.x * 1.5,
      dirScratch.y * 1.5 + 0.2,
      dirScratch.z * 1.5,
      randRange(0.5, 0.9),
      0.08 * scale,
      0.45 * scale,
      0.5,
      0.5,
      0.52,
      0.16,
      1,
      3,
      0.3,
      0.8,
      -1,
    )
    const flashPos = this.tmpE
    copyVec(flashPos, pos)
    addScaled(flashPos, dirScratch, 0.25)
    this.flash(flashPos, 16756832, 16 * scale, 7 * scale, 0.05)
  }

  /** Eject a shell casing (the original's `N`). */
  shell(pos: Vec3, vel: Vec3): void {
    const raycast = this.options.raycast
    const rc = raycast
      ? (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number): ShellRaycastHit | null => {
          const hit = raycast({ x: ox, y: oy, z: oz }, { x: dx, y: dy, z: dz }, maxDist)
          return hit ? { point: hit.point, surface: hit.surface } : null
        }
      : undefined
    this.shellPool.add(pos, vel, rc)
  }

  /** Explosion (the original's `K`): flash, fire, smoke, sparks, embers, ring and scorch decal. */
  explosion(pos: Vec3, size = 1): void {
    const blastSize = Math.max(0.4, Math.min(size, 4))
    const posX = pos.x
    const posY = pos.y
    const posZ = pos.z
    const sizeSqrt = Math.sqrt(blastSize)
    const floorY = this.floorAt(pos)
    const nearGround = posY - floorY < 1.4 * blastSize
    const sunVis = this.sunVisibility(pos, UP)
    const flashPos = this.tmpE
    setVec(flashPos, posX, posY + 0.4, posZ)
    this.flash(flashPos, 16769712, 320 * blastSize, 10 + 9 * blastSize, 0.08)
    this.flash(flashPos, 16747056, 55 * blastSize, 8 + 6 * blastSize, 0.45)
    const flashY = posY + 0.35 * blastSize
    this.emitFlash(posX, flashY, posZ, 0.055, 1.5 * blastSize, 2.3 * blastSize, 16, 13.5, 9.5, FRAME_GLOW)
    this.emitFlash(
      posX,
      flashY,
      posZ,
      0.05,
      2.6 * blastSize,
      4.2 * blastSize,
      7,
      5,
      2.4,
      FRAME_MUZZLE_A + ((Math.random() * 2) | 0),
    )
    this.emitFlash(posX, flashY, posZ, 0.3, 3.5 * blastSize, 5.5 * blastSize, 0.35, 0.2, 0.08, FRAME_GLOW)
    const spreadDir = this.tmpD
    const lit = this.litPool
    const add = this.addPool
    const fireCount = Math.round(13 + 5 * blastSize)
    for (let i = 0; i < fireCount; i++) {
      randomDirAround(UP, 1.6, spreadDir)
      if (nearGround && spreadDir.y < -0.1) spreadDir.y = -spreadDir.y * 0.5
      const speed = randRange(2.2, 7.5) * sizeSqrt
      const k = randRange(0.7, 1.15)
      const idx = lit.emit(
        posX + spreadDir.x * 0.3 * blastSize,
        flashY + spreadDir.y * 0.3 * blastSize,
        posZ + spreadDir.z * 0.3 * blastSize,
        spreadDir.x * speed,
        spreadDir.y * speed + 1.4,
        spreadDir.z * speed,
        randRange(0.55, 1.05),
        0.85 * blastSize,
        randRange(1.8, 2.7) * blastSize,
      )
      if (idx >= 0) {
        lit.frame[idx] = i % 4 === 0 ? 7 : (Math.random() * 6) | 0
        lit.ramp[idx] = 2
        lit.r[idx] = 5.8 * k
        lit.g[idx] = 2.4 * k
        lit.b[idx] = 0.5 * k
        lit.a[idx] = 0.96
        lit.shade[idx] = 2 + sunVis
        lit.drag[idx] = 4
        lit.grav[idx] = -2.6
        lit.wind[idx] = 0.6
        lit.turb[idx] = 1.5
        lit.rot[idx] = Math.random() * 6.283
        lit.rotVel[idx] = (Math.random() - 0.5) * 2.5
        lit.sizePower[idx] = 3
        lit.fadeIn[idx] = 0
        lit.fadeOut[idx] = 0.6
      }
    }
    for (let i = 0; i < 5; i++) {
      randomDirAround(UP, 1.4, spreadDir)
      const speed = randRange(2, 5) * sizeSqrt
      const idx = add.emit(
        posX + spreadDir.x * 0.3 * blastSize,
        flashY + spreadDir.y * 0.3 * blastSize,
        posZ + spreadDir.z * 0.3 * blastSize,
        spreadDir.x * speed,
        Math.abs(spreadDir.y) * speed + 1.2,
        spreadDir.z * speed,
        randRange(0.3, 0.55),
        0.6 * blastSize,
        randRange(1.2, 1.8) * blastSize,
      )
      if (idx >= 0) {
        add.frame[idx] = FRAME_FIRE
        add.ramp[idx] = 2
        add.r[idx] = 2.4
        add.g[idx] = 1.1
        add.b[idx] = 0.3
        add.drag[idx] = 4
        add.grav[idx] = -2.5
        add.rot[idx] = Math.random() * 6.283
        add.sizePower[idx] = 3
        add.fadeOut[idx] = 0.4
      }
    }
    const smokeCount = Math.round(11 + 5 * blastSize)
    for (let i = 0; i < smokeCount; i++) {
      const dark = i % 2 === 0
      randomDirAround(UP, 1.4, spreadDir)
      if (nearGround && spreadDir.y < 0) spreadDir.y = -spreadDir.y * 0.4
      const speed = (dark ? randRange(4.5, 9) : randRange(1.5, 5)) * sizeSqrt
      const shade = randRange(0.04, 0.1)
      const offset = dark ? 0.75 : 0.3
      const idx = this.emitLit(
        posX + spreadDir.x * offset * blastSize,
        flashY + spreadDir.y * offset * blastSize,
        posZ + spreadDir.z * offset * blastSize,
        spreadDir.x * speed,
        spreadDir.y * speed + 0.8,
        spreadDir.z * speed,
        randRange(2.8, 4.8),
        (dark ? 0.8 : 1.2) * blastSize,
        randRange(2.6, 4.2) * blastSize,
        shade,
        shade * 0.95,
        shade * 0.9,
        dark ? 0.7 : 0.8,
        sunVis,
        3.4,
        randRange(0.8, 1.7),
        1,
        i % 3 === 0 ? 7 : -1,
      )
      if (idx >= 0) {
        lit.fadeIn[idx] = dark ? 0.025 : 0.16
        lit.fadeOut[idx] = 0.35
        lit.turb[idx] = 1.2
      }
    }
    this.addEmitter({ x: posX, y: posY + 0.3 * blastSize, z: posZ }, 'smolder', {
      ttl: 1.3 + 0.3 * blastSize,
      scale: blastSize,
    })
    const sparkCount = Math.min(90, Math.round(34 * blastSize))
    for (let i = 0; i < sparkCount; i++) {
      randomDirAround(UP, 1.5, spreadDir)
      if (nearGround && spreadDir.y < 0) spreadDir.y = -spreadDir.y
      const speed = randRange(6, 26) * sizeSqrt
      const idx = this.emitSpark(
        posX,
        posY + 0.05,
        posZ,
        spreadDir.x * speed,
        spreadDir.y * speed,
        spreadDir.z * speed,
        randRange(0.5, 1.5),
        randRange(0.014, 0.028),
        40,
        23,
        8,
        FLAG_BOUNCE,
      )
      if (idx >= 0) {
        add.drag[idx] = 1.4
        add.stretch[idx] = 0.035
      }
    }
    const emberCount = Math.ceil(10 * blastSize)
    for (let i = 0; i < emberCount; i++) {
      randomDirAround(UP, 1.2, spreadDir)
      const speed = randRange(1, 5)
      const idx = add.emit(
        posX,
        posY + 0.3,
        posZ,
        spreadDir.x * speed,
        Math.abs(spreadDir.y) * speed + 1,
        spreadDir.z * speed,
        randRange(1.4, 3),
        0.035,
        0.02,
      )
      if (idx >= 0) {
        add.frame[idx] = FRAME_GLOW
        add.ramp[idx] = 3
        add.r[idx] = 9
        add.g[idx] = 4
        add.b[idx] = 1
        add.drag[idx] = 1.2
        add.grav[idx] = 0.6
        add.turb[idx] = 3
        add.wind[idx] = 1
        add.fadeOut[idx] = 0.5
      }
    }
    if (nearGround) {
      const ringY = floorY + 0.015
      this.emitRing(posX, ringY, posZ, 0.32, 0.6 * blastSize, 9 * blastSize, 1.6, 1.2, 0.75)
      const ringCount = Math.round(12 + 3 * blastSize)
      for (let i = 0; i < ringCount; i++) {
        const angle = ((i + Math.random()) / ringCount) * 6.283
        const speed = randRange(5, 10) * sizeSqrt
        const shade = randRange(0.42, 0.55)
        const idx = this.emitLit(
          posX + Math.cos(angle) * 0.4 * blastSize,
          ringY + 0.2,
          posZ + Math.sin(angle) * 0.4 * blastSize,
          Math.cos(angle) * speed,
          randRange(0.2, 0.9),
          Math.sin(angle) * speed,
          randRange(1.2, 2.2),
          0.4 * blastSize,
          randRange(1.2, 1.9) * blastSize,
          shade,
          shade * 0.96,
          shade * 0.9,
          0.26,
          sunVis,
          3,
          0.15,
          0.7,
          -1,
        )
        if (idx >= 0) lit.fadeIn[idx] = 0.1
      }
      const decalPos = this.tmpF
      setVec(decalPos, posX, floorY, posZ)
      this.decalPool.add(decalPos, UP, 'scorch', 2.3 * blastSize, 1, 0.92)
    }
    const decalPos = this.tmpF
    setVec(decalPos, posX, Math.max(posY, floorY + 0.1), posZ)
    this.emitDebris(
      decalPos,
      UP,
      Math.round(13 + 6 * blastSize),
      4,
      13 * sizeSqrt,
      0.04,
      0.13,
      0.025,
      0.08,
      0.04,
      0.13,
      0.07,
      0.066,
      0.062,
      1.1,
      floorY,
    )
    this.options.events?.emit('explosion', { pos: { ...pos }, size })
  }

  /** Add a decal (the original's `decal`). */
  decal(pos: Vec3, normal?: Vec3 | null, type = 'bullet_concrete', size?: number): void {
    const normalScratch = this.tmpA
    copyVec(normalScratch, normal ?? UP)
    normalize(normalScratch)
    this.decalPool.add(pos, normalScratch, type, size)
  }

  /** Add a continuous emitter (the original's `ne`). */
  addEmitter(pos: Vec3, kind: EmitterKind = 'steam', opts: EmitterOptions = {}): Emitter {
    let slot: Emitter | null = null
    for (const emitter of this.emitters) {
      if (!emitter.active) {
        slot = emitter
        break
      }
    }
    if (!slot) {
      return {
        active: false,
        kind,
        pos: { x: 0, y: 0, z: 0 },
        acc: 0,
        acc2: 0,
        ttl: 0,
        scale: 1,
        shade: 1,
        t: 0,
        drop: -1,
        stop: () => {},
        setPos: () => {},
      }
    }
    slot.active = true
    slot.kind = kind
    slot.pos.x = pos.x
    slot.pos.y = pos.y
    slot.pos.z = pos.z
    slot.acc = 0
    slot.acc2 = 0
    slot.ttl = opts.ttl || Infinity
    slot.scale = opts.scale || 1
    slot.t = 0
    slot.drop = -1
    slot.shade = opts.shade === undefined ? this.sunVisibility(slot.pos, null) : opts.shade
    return slot
  }

  /** Footstep splash hook (the original's `player:step` handler). */
  footstep(pos: Vec3, surface?: string, sprint = false): void {
    if (surface === 'water' || this.isPuddle(pos.x, pos.z)) {
      this.splash({ x: pos.x, y: Math.max(0, pos.y), z: pos.z }, sprint ? 0.55 : 0.4)
    }
  }

  /** Landing splash/dust hook (the original's `player:land` handler). */
  land(pos: Vec3, surface?: string, speed = 0): void {
    if (surface === 'water' || this.isPuddle(pos.x, pos.z)) {
      this.splash({ x: pos.x, y: Math.max(0, pos.y), z: pos.z }, 0.9)
    } else if (speed > 5) {
      const shade = this.sunVisibility(pos, UP)
      for (let i = 0; i < 6; i++) {
        const angle = Math.random() * 6.283
        this.emitLit(
          pos.x + Math.cos(angle) * 0.2,
          pos.y + 0.08,
          pos.z + Math.sin(angle) * 0.2,
          Math.cos(angle) * 1.6,
          0.3,
          Math.sin(angle) * 1.6,
          randRange(0.7, 1.2),
          0.15,
          randRange(0.5, 0.8),
          0.45,
          0.44,
          0.42,
          0.22,
          shade,
          3,
          0.1,
          0.8,
          -1,
        )
      }
    }
  }

  // --- emitters ------------------------------------------------------------

  private updateEmitters(dt: number): void {
    const spreadDir = this.tmpD
    for (const emitter of this.emitters) {
      if (!emitter.active) continue
      emitter.t += dt
      if (emitter.t > emitter.ttl) {
        emitter.stop()
        continue
      }
      const emitX = emitter.pos.x
      const emitY = emitter.pos.y
      const emitZ = emitter.pos.z
      const emitScale = emitter.scale
      if (emitter.kind === 'steam') {
        emitter.acc += dt * 13
        while (emitter.acc > 1) {
          emitter.acc -= 1
          const idx = this.emitLit(
            emitX + (Math.random() - 0.5) * 0.08,
            emitY,
            emitZ + (Math.random() - 0.5) * 0.08,
            (Math.random() - 0.5) * 0.4,
            randRange(1.4, 2.4),
            (Math.random() - 0.5) * 0.4,
            randRange(1.8, 3),
            0.12 * emitScale,
            randRange(0.8, 1.3) * emitScale,
            0.8,
            0.82,
            0.85,
            0.2,
            emitter.shade,
            1.3,
            0.5,
            1,
            -1,
          )
          if (idx >= 0) {
            this.litPool.fadeIn[idx] = 0.12
            this.litPool.turb[idx] = 0.9
          }
        }
      } else if (emitter.kind === 'smolder') {
        emitter.acc += dt * 9 * (1 - emitter.t / emitter.ttl)
        while (emitter.acc > 1) {
          emitter.acc -= 1
          const shade = randRange(0.05, 0.11)
          const idx = this.emitLit(
            emitX + (Math.random() - 0.5) * 0.5 * emitScale,
            emitY,
            emitZ + (Math.random() - 0.5) * 0.5 * emitScale,
            (Math.random() - 0.5) * 0.6,
            randRange(1.2, 2.4),
            (Math.random() - 0.5) * 0.6,
            randRange(2.4, 3.8),
            0.5 * emitScale,
            randRange(1.6, 2.6) * emitScale,
            shade,
            shade,
            shade,
            0.6,
            emitter.shade,
            1,
            0.9,
            1,
            -1,
          )
          if (idx >= 0) {
            this.litPool.fadeIn[idx] = 0.12
            this.litPool.turb[idx] = 1
          }
        }
      } else if (emitter.kind === 'embers') {
        emitter.acc += dt * 8
        while (emitter.acc > 1) {
          emitter.acc -= 1
          const idx = this.addPool.emit(
            emitX + (Math.random() - 0.5) * 0.4 * emitScale,
            emitY,
            emitZ + (Math.random() - 0.5) * 0.4 * emitScale,
            (Math.random() - 0.5) * 0.6,
            randRange(0.6, 1.8),
            (Math.random() - 0.5) * 0.6,
            randRange(1.5, 3.2),
            randRange(0.02, 0.04),
            0.012,
          )
          if (idx >= 0) {
            const pool = this.addPool
            pool.frame[idx] = FRAME_GLOW
            pool.ramp[idx] = 3
            pool.r[idx] = 10
            pool.g[idx] = 4.2
            pool.b[idx] = 1
            pool.drag[idx] = 0.8
            pool.grav[idx] = -0.5
            pool.turb[idx] = 3.5
            pool.wind[idx] = 1
            pool.fadeOut[idx] = 0.5
          }
        }
      } else if (emitter.kind === 'fire') {
        emitter.acc += dt * 24
        while (emitter.acc > 1) {
          emitter.acc -= 1
          const idx = this.addPool.emit(
            emitX + (Math.random() - 0.5) * 0.3 * emitScale,
            emitY + 0.1 * emitScale,
            emitZ + (Math.random() - 0.5) * 0.3 * emitScale,
            (Math.random() - 0.5) * 0.5,
            randRange(1.2, 2.6) * emitScale,
            (Math.random() - 0.5) * 0.5,
            randRange(0.35, 0.65),
            0.45 * emitScale,
            randRange(0.2, 0.35) * emitScale,
          )
          if (idx >= 0) {
            const pool = this.addPool
            pool.frame[idx] = FRAME_FIRE
            pool.ramp[idx] = 2
            pool.r[idx] = 9
            pool.g[idx] = 5.5
            pool.b[idx] = 2.2
            pool.drag[idx] = 1
            pool.rot[idx] = Math.random() * 6.283
            pool.rotVel[idx] = (Math.random() - 0.5) * 4
            pool.fadeIn[idx] = 0.12
            pool.fadeOut[idx] = 0.4
            pool.wind[idx] = 1
            pool.turb[idx] = 2
          }
        }
        emitter.acc2 += dt * 4
        while (emitter.acc2 > 1) {
          emitter.acc2 -= 1
          const shade = randRange(0.05, 0.1)
          const idx = this.emitLit(
            emitX,
            emitY + 0.8 * emitScale,
            emitZ,
            (Math.random() - 0.5) * 0.4,
            randRange(1.2, 2),
            (Math.random() - 0.5) * 0.4,
            randRange(2.2, 3.4),
            0.3 * emitScale,
            randRange(1.1, 1.8) * emitScale,
            shade,
            shade,
            shade,
            0.5,
            emitter.shade,
            0.9,
            0.8,
            1,
            -1,
          )
          if (idx >= 0) {
            this.litPool.fadeIn[idx] = 0.2
            this.litPool.turb[idx] = 1
          }
          const ember = this.addPool.emit(
            emitX + (Math.random() - 0.5) * 0.3,
            emitY + 0.3,
            emitZ + (Math.random() - 0.5) * 0.3,
            Math.random() - 0.5,
            randRange(1.5, 3),
            Math.random() - 0.5,
            randRange(1, 2.2),
            0.03,
            0.012,
          )
          if (ember >= 0) {
            const pool = this.addPool
            pool.frame[ember] = FRAME_GLOW
            pool.ramp[ember] = 3
            pool.r[ember] = 10
            pool.g[ember] = 4.2
            pool.b[ember] = 1
            pool.drag[ember] = 0.8
            pool.grav[ember] = -0.6
            pool.turb[ember] = 4
            pool.wind[ember] = 1
          }
        }
      } else if (emitter.kind === 'drip') {
        emitter.acc += dt * 1.6
        if (emitter.drop >= 0) {
          emitter.drop -= dt
          if (emitter.drop < 0) {
            const shade = emitter.shade
            this.emitRing(
              emitX,
              0.014,
              emitZ,
              0.8,
              0.05,
              0.55,
              0.4 * shade + 0.14,
              0.36 * shade + 0.16,
              0.3 * shade + 0.18,
            )
            for (let i = 0; i < 3; i++) {
              randomDirAround(UP, 0.7, spreadDir)
              const idx = this.addPool.emit(
                emitX,
                0.03,
                emitZ,
                spreadDir.x * 1.2,
                Math.abs(spreadDir.y) * 1.6,
                spreadDir.z * 1.2,
                0.35,
                0.012,
                0.008,
              )
              if (idx >= 0) {
                const pool = this.addPool
                pool.mode[idx] = 1
                pool.frame[idx] = FRAME_DOT
                pool.stretch[idx] = 0.012
                pool.grav[idx] = 9.81
                pool.r[idx] = 1.6 * shade + 0.3
                pool.g[idx] = 1.3 * shade + 0.4
                pool.b[idx] = 0.9 * shade + 0.5
                pool.flags[idx] = FLAG_KILL
              }
            }
          }
        }
        while (emitter.acc > 1) {
          emitter.acc -= 1 + Math.random() * 0.6
          const fall = Math.sqrt((2 * Math.max(emitY, 0.05)) / 9.81)
          const idx = this.addPool.emit(emitX, emitY, emitZ, 0, -0.2, 0, fall + 0.05, 0.014, 0.014)
          if (idx >= 0) {
            const pool = this.addPool
            pool.mode[idx] = 1
            pool.frame[idx] = FRAME_DOT
            pool.stretch[idx] = 0.02
            pool.grav[idx] = 9.81
            pool.r[idx] = 1.4 * emitter.shade + 0.4
            pool.g[idx] = 1.2 * emitter.shade + 0.5
            pool.b[idx] = 0.9 * emitter.shade + 0.6
            pool.flags[idx] = FLAG_KILL
            pool.fadeOut[idx] = 0.98
          }
          emitter.drop = fall
        }
      }
    }
  }

  // --- frame update --------------------------------------------------------

/** Advances all pools, emitters and batches by `dt` seconds. */
  update(dt: number, cameraPos?: Vec3): void {
    if (dt < 0) dt = 0
    if (cameraPos) {
      this.cameraPos.x = cameraPos.x
      this.cameraPos.y = cameraPos.y
      this.cameraPos.z = cameraPos.z
    }
    this.time += dt
    this.updateEmitters(dt)
    const cam = this.cameraPos
    const wind = this.wind
    this.litBatch.begin()
    this.litPool.update(
      dt,
      this.litBatch,
      cam.x,
      cam.y,
      cam.z,
      wind.x,
      wind.y,
      wind.z,
      this.time,
    )
    this.litGeometry.value = this.litBatch.end()
    this.addBatch.begin()
    this.addPool.update(
      dt,
      this.addBatch,
      cam.x,
      cam.y,
      cam.z,
      wind.x,
      wind.y,
      wind.z,
      this.time,
    )
    this.tracerPool.update(dt, this.addBatch, FRAME_CONE, FRAME_GLOW)
    this.addGeometry.value = this.addBatch.end()
    this.debrisBatch.begin()
    this.debrisPool.update(dt, this.debrisBatch)
    this.debrisGeometry.value = this.debrisBatch.end()
    this.shellBatch.begin()
    const raycast = this.options.raycast
    const rc = raycast
      ? (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number): ShellRaycastHit | null => {
          const hit = raycast({ x: ox, y: oy, z: oz }, { x: dx, y: dy, z: dz }, maxDist)
          return hit ? { point: hit.point, surface: hit.surface } : null
        }
      : undefined
    this.shellPool.update(dt, this.shellBatch, rc, (pos, surface) => {
      this.options.events?.emit('shell:bounce', { pos, surface })
    })
    this.shellGeometry.value = this.shellBatch.end()
    this.decalGeometry.value = this.decalPool.buildGeometry()
  }

/** Clears every pool, emitter and geometry buffer. */
  clear(): void {
    this.litPool.clear()
    this.addPool.clear()
    this.tracerPool.clear()
    this.debrisPool.clear()
    this.shellPool.clear()
    this.decalPool.clear()
    for (const emitter of this.emitters) {
      if (emitter.active) emitter.stop()
    }
    this.litBatch.begin()
    this.addBatch.begin()
    this.litGeometry.value = EMPTY
    this.addGeometry.value = EMPTY
    this.debrisGeometry.value = EMPTY
    this.shellGeometry.value = EMPTY
    this.decalGeometry.value = EMPTY
  }

/** Returns current particle/pool counts. */
  stats(): EffectsStats {
    return {
      lit: this.litPool.n,
      add: this.addPool.n,
      tracers: this.tracerPool.n,
      debris: this.debrisPool.live,
      drawCalls: 5,
    }
  }

  // --- aliases for the game API -------------------------------------------

  spawnImpact = this.impact.bind(this)
  spawnMuzzleFlash = this.muzzleFlash.bind(this)
  spawnTracer = this.tracer.bind(this)
  spawnSparks = this.sparks.bind(this)
  spawnSmoke = this.smoke.bind(this)
  spawnDust = this.dust.bind(this)
  spawnExplosion = this.explosion.bind(this)
  spawnShell = this.shell.bind(this)
  spawnSplash = this.splash.bind(this)
  spawnDebris = this.debris.bind(this)
  spawnDecal = this.decal.bind(this)
}

/** Create an effects system (the original's `createEffects`). */
export function createEffects(options: EffectsOptions = {}): Effects {
  return new Effects(options)
}

// Re-export the shader/attribute descriptors the view component needs.
export {
  ADD_FRAGMENT,
  ADD_ATLAS_COLS,
  ADD_ATLAS_ROWS,
  LIT_FRAGMENT,
  LIT_ATLAS_COLS,
  LIT_ATLAS_ROWS,
  PARTICLE_ATTRIBUTES,
  PARTICLE_SAMPLERS,
  PARTICLE_UNIFORMS,
  PARTICLE_VERTEX,
  PARTICLE_WGSL,
  DECAL_ATTRIBUTES,
  DECAL_FRAGMENT,
  DECAL_SAMPLERS,
  DECAL_UNIFORMS,
  DECAL_VERTEX,
  DECAL_WGSL,
  SIMPLE_LIT_ATTRIBUTES,
  SIMPLE_LIT_FRAGMENT,
  SIMPLE_LIT_UNIFORMS,
  SIMPLE_LIT_VERTEX,
  SIMPLE_LIT_WGSL,
}
