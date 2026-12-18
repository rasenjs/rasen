/**
 * Enemy system wrapper — the original's `createEnemies(context)`.
 *
 * The ported enemy module provides the per-enemy state machines, models and
 * manager; this wrapper adds the pieces the original `enemies.js` owned:
 * spawning, the enemy raycast (weak points), the gull bolt pool and the
 * reactive list the scene renders.
 */

import { ref, type SignalRef } from '@rasenjs/reactive-signals'
import {
  activateEnemy,
  alertEnemies,
  aliveCount as countAlive,
  createEnemy,
  createEnemyManager,
  deactivateEnemy,
  GULL_TUNING,
  HOUND_MODEL,
  HOUND_TUNING,
  updateEnemy,
  type EnemyHooks,
  type EnemyKind,
  type EnemyManager,
  type EnemySpawnOptions,
  type EnemyState,
  type EnemyStateBase,
  type Vec3,
} from './index.ts'
import type { EventBus } from '../tools/events.ts'
import type { Random } from '../tools/random.ts'
import type { Physics } from '../port/physics.ts'

/** Enemy hit result including weak-point part name. */
export interface EnemyRaycastHit {
  dist: number
  point: Vec3
  normal: Vec3
  enemy: EnemyState
  part: string
}

/** Reactive render bindings for one gull bolt. */
export interface BoltView {
  visible: SignalRef<boolean>
  x: SignalRef<number>
  y: SignalRef<number>
  z: SignalRef<number>
  rotationX: SignalRef<number>
  rotationY: SignalRef<number>
  scaleZ: SignalRef<number>
}

/** Pooled gull bolt state. */
export interface Bolt {
  on: boolean
  life: number
  len: number
  pos: Vec3
  dir: Vec3
  from: Vec3
  view: BoltView
}

/** Dependencies for {@link createEnemySystem}. */
export interface EnemySystemOptions {
  physics: Physics
  player: {
    pos: Vec3
    eye?: Vec3
    vel?: Vec3
    speed?: number
    alive?: boolean
    crouching?: boolean
    damage?(amount: number, from?: Vec3): void
  }
  events: EventBus
  rng: Random
  coverPoints?: Vec3[]
  hooks?: EnemyHooks
  hpScale?: number
}

/** Game-facing enemy system facade. */
export interface EnemySystem {
  manager: EnemyManager
  list: EnemyState[]
  listRef: SignalRef<EnemyState[]>
  bolts: Bolt[]
  spawn(kind: EnemyKind, pos: Vec3, opts?: EnemySpawnOptions): EnemyState | null
  update(dt: number): void
  raycast(origin: Vec3, dir: Vec3, maxDist?: number): EnemyRaycastHit | null
  clear(): void
  alert(pos: Vec3, radius?: number): void
  aliveCount(): number
  fireBolt(from: Vec3, dir: Vec3, state: EnemyStateBase): void
  addWreck(state: EnemyStateBase): void
  retire(state: EnemyStateBase): void
  stats(): { alive: number; bolts: number; wrecks: number }
}

const MAX_BOLTS = 32
const MAX_WRECKS = 5

function makeBoltView(): BoltView {
  return {
    visible: ref(false),
    x: ref(0),
    y: ref(0),
    z: ref(0),
    rotationX: ref(0),
    rotationY: ref(0),
    scaleZ: ref(1),
  }
}

function segmentDistanceSq(
  a0: Vec3,
  a1: Vec3,
  b0: Vec3,
  b1: Vec3
): number {
  const ux = a1.x - a0.x
  const uy = a1.y - a0.y
  const uz = a1.z - a0.z
  const vx = b1.x - b0.x
  const vy = b1.y - b0.y
  const vz = b1.z - b0.z
  const wx = a0.x - b0.x
  const wy = a0.y - b0.y
  const wz = a0.z - b0.z
  const a = ux * ux + uy * uy + uz * uz
  const b = vx * vx + vy * vy + vz * vz
  const c = vx * wx + vy * wy + vz * wz
  let s: number
  let t: number
  if (a <= 1e-9 && b <= 1e-9) {
    return wx * wx + wy * wy + wz * wz
  }
  if (a <= 1e-9) {
    s = 0
    t = Math.min(1, Math.max(0, c / b))
  } else {
    const d = ux * wx + uy * wy + uz * wz
    if (b <= 1e-9) {
      t = 0
      s = Math.min(1, Math.max(0, -d / a))
    } else {
      const e = ux * vx + uy * vy + uz * vz
      const denom = a * b - e * e
      s = denom > 1e-9 ? Math.min(1, Math.max(0, (e * c - d * b) / denom)) : 0
      t = (e * s + c) / b
      if (t < 0) {
        t = 0
        s = Math.min(1, Math.max(0, -d / a))
      } else if (t > 1) {
        t = 1
        s = Math.min(1, Math.max(0, (e - d) / a))
      }
    }
  }
  const dx = wx + ux * s - vx * t
  const dy = wy + uy * s - vy * t
  const dz = wz + uz * s - vz * t
  return dx * dx + dy * dy + dz * dz
}

function raySphere(
  origin: Vec3,
  dir: Vec3,
  center: Vec3,
  radius: number,
  maxDist: number,
  hit: EnemyRaycastHit
): boolean {
  const rx = origin.x - center.x
  const ry = origin.y - center.y
  const rz = origin.z - center.z
  const c = rx * dir.x + ry * dir.y + rz * dir.z
  const u = rx * rx + ry * ry + rz * rz - radius * radius
  const h = c * c - u
  if (h < 0) return false
  const t = -c - Math.sqrt(h)
  if (t < 0 || t > maxDist || t >= hit.dist) return false
  hit.dist = t
  hit.point = {
    x: origin.x + dir.x * t,
    y: origin.y + dir.y * t,
    z: origin.z + dir.z * t,
  }
  const nx = hit.point.x - center.x
  const ny = hit.point.y - center.y
  const nz = hit.point.z - center.z
  const len = Math.hypot(nx, ny, nz) || 1
  hit.normal = { x: nx / len, y: ny / len, z: nz / len }
  return true
}

function rayCapsule(
  origin: Vec3,
  dir: Vec3,
  a: Vec3,
  b: Vec3,
  radius: number,
  maxDist: number,
  hit: EnemyRaycastHit
): boolean {
  const ux = b.x - a.x
  const uy = b.y - a.y
  const uz = b.z - a.z
  const wx = origin.x - a.x
  const wy = origin.y - a.y
  const wz = origin.z - a.z
  // Closest approach between the ray and the capsule's core segment.
  const uLengthSq = ux * ux + uy * uy + uz * uz
  const uDotDir = ux * dir.x + uy * dir.y + uz * dir.z
  const uDotW = ux * wx + uy * wy + uz * wz
  const dirDotW = dir.x * wx + dir.y * wy + dir.z * wz
  const denom = uLengthSq - uDotDir * uDotDir
  let along = denom > 1e-8 ? (uDotW - uDotDir * dirDotW) / denom : 0
  along = along < 0 ? 0 : along > 1 ? 1 : along
  const center = { x: a.x + ux * along, y: a.y + uy * along, z: a.z + uz * along }
  return raySphere(origin, dir, center, radius, maxDist, hit)
}

/** Create the game's enemy system (spawning, bolts, wrecks, hooks). */
export function createEnemySystem(options: EnemySystemOptions): EnemySystem {
  const { physics, player, events, rng } = options
  const hpScale = options.hpScale ?? 1
  const manager = createEnemyManager({
    rng,
    physics,
    player,
    hooks: options.hooks,
    events,
    coverPoints: options.coverPoints,
    autoTick: false,
  })
  const list = manager.list as EnemyState[]
  const listRef = ref<EnemyState[]>([])
  const wrecks: EnemyState[] = []
  const bolts: Bolt[] = []
  for (let i = 0; i < MAX_BOLTS; i++) {
    bolts.push({
      on: false,
      life: 0,
      len: 0,
      pos: { x: 0, y: 0, z: 0 },
      dir: { x: 0, y: 0, z: 1 },
      from: { x: 0, y: 0, z: 0 },
      view: makeBoltView(),
    })
  }

  function syncList(): void {
    listRef.value = list.slice()
  }

  const system: EnemySystem = {
    manager,
    list,
    listRef,
    bolts,
    spawn(kind, pos, opts = {}) {
      const enemy = createEnemy(kind, { manager, hooks: options.hooks })
      activateEnemy(enemy, pos, opts)
      if (hpScale !== 1) enemy.hp *= hpScale
      syncList()
      return enemy
    },
    update(dt) {
      if (dt <= 0) return
      const step = Math.min(dt, 0.05)
      manager.tick(step)
      for (let i = list.length - 1; i >= 0; i--) {
        const enemy = list[i]
        updateEnemy(enemy, step)
      }
      updateBolts(step)
    },
    raycast(origin, dir, maxDist = 300) {
      let best: EnemyRaycastHit | null = null
      for (let i = 0; i < list.length; i++) {
        const enemy = list[i]
        if (!enemy.alive) continue
        const cx = enemy.pos.x - origin.x
        const cy = enemy.pos.y + (enemy.kind === 'hound' ? 0.6 : 0) - origin.y
        const cz = enemy.pos.z - origin.z
        const along = cx * dir.x + cy * dir.y + cz * dir.z
        if (along < -1.5 || along > maxDist + 1.5) continue
        if (cx * cx + cy * cy + cz * cz - along * along > 1.7) continue
        if (!best) {
          best = {
            dist: Infinity,
            point: { x: 0, y: 0, z: 0 },
            normal: { x: 0, y: 0, z: 0 },
            enemy,
            part: 'body',
          }
        }
        const hit = best
        if (enemy.kind === 'gull') {
          const rx = origin.x - enemy.pos.x
          const ry = (origin.y - enemy.pos.y + 0.03) * 2.3
          const rz = origin.z - enemy.pos.z
          const dx = dir.x
          const dy = dir.y * 2.3
          const dz = dir.z
          const q = dx * dx + dy * dy + dz * dz
          const u = rx * dx + ry * dy + rz * dz
          const t = rx * rx + ry * ry + rz * rz - 0.5 * 0.5
          const disc = u * u - q * t
          if (disc < 0) continue
          const dist = (-u - Math.sqrt(disc)) / q
          if (dist < 0 || dist > maxDist || dist >= hit.dist) continue
          hit.dist = dist
          hit.part = 'body'
          hit.enemy = enemy
          hit.point = {
            x: origin.x + dir.x * dist,
            y: origin.y + dir.y * dist,
            z: origin.z + dir.z * dist,
          }
          const nx = hit.point.x - enemy.pos.x
          const ny = (hit.point.y - enemy.pos.y) * 2.3
          const nz = hit.point.z - enemy.pos.z
          const len = Math.hypot(nx, ny, nz) || 1
          hit.normal = { x: nx / len, y: ny / len, z: nz / len }
        } else {
          const hound = enemy
          if (raySphere(origin, dir, hound.headPos, 0.155, maxDist, hit)) {
            hit.part = 'weak'
            hit.enemy = enemy
          }
          const cosYaw = Math.cos(hound.yaw)
          const sinYaw = Math.sin(hound.yaw)
          const bodyY =
            hound.pos.y + HOUND_MODEL.stand + hound.bobSpring.x - hound.crouch
          const a: Vec3 = {
            x: hound.pos.x - sinYaw * 0.45,
            y: bodyY + 0.03,
            z: hound.pos.z - cosYaw * 0.45,
          }
          const b: Vec3 = {
            x: hound.pos.x + sinYaw * 0.47,
            y: bodyY + 0.03,
            z: hound.pos.z + cosYaw * 0.47,
          }
          if (rayCapsule(origin, dir, a, b, 0.27, maxDist, hit)) {
            hit.part = 'body'
            hit.enemy = enemy
          }
          const midY = hound.pos.y + (bodyY - hound.pos.y) * 0.45
          a.y = midY
          b.y = midY
          if (rayCapsule(origin, dir, a, b, 0.25, maxDist, hit)) {
            hit.part = 'body'
            hit.enemy = enemy
          }
        }
      }
      return best && best.enemy ? best : null
    },
    clear() {
      for (const enemy of list) {
        if (enemy.active) deactivateEnemy(enemy)
      }
      list.length = 0
      wrecks.length = 0
      manager.tokens = 0
      for (const bolt of bolts) {
        bolt.on = false
        bolt.view.visible.value = false
      }
      syncList()
    },
    alert(pos, radius = 40) {
      alertEnemies(manager, pos, radius)
    },
    aliveCount() {
      return countAlive(manager)
    },
    fireBolt(from, dir, _state) {
      for (let i = 0; i < bolts.length; i++) {
        const bolt = bolts[i]
        if (bolt.on) continue
        bolt.on = true
        bolt.life = 1.3
        bolt.pos.x = from.x
        bolt.pos.y = from.y
        bolt.pos.z = from.z
        bolt.dir.x = dir.x
        bolt.dir.y = dir.y
        bolt.dir.z = dir.z
        bolt.from.x = from.x
        bolt.from.y = from.y
        bolt.from.z = from.z
        bolt.len = 0
        return
      }
    },
    addWreck(state) {
      wrecks.push(state as EnemyState)
      while (wrecks.length > MAX_WRECKS) {
        const oldest = wrecks.shift()
        if (oldest && oldest.active && oldest.kind === 'hound') {
          ;(oldest as EnemyState & { sink: number }).sink = 0.001
        }
      }
    },
    retire(state) {
      if (state.active) deactivateEnemy(state as EnemyState)
      const index = list.indexOf(state as EnemyState)
      if (index >= 0) list.splice(index, 1)
      const wreckIndex = wrecks.indexOf(state as EnemyState)
      if (wreckIndex >= 0) wrecks.splice(wreckIndex, 1)
      syncList()
    },
    stats() {
      let activeBolts = 0
      for (const bolt of bolts) if (bolt.on) activeBolts++
      return { alive: countAlive(manager), bolts: activeBolts, wrecks: wrecks.length }
    },
  }

  function updateBolts(dt: number): void {
    const stepDist = GULL_TUNING.boltSpeed * dt
    for (let i = 0; i < bolts.length; i++) {
      const bolt = bolts[i]
      if (!bolt.on) {
        if (bolt.view.visible.value) bolt.view.visible.value = false
        continue
      }
      bolt.life -= dt
      const wall = physics.raycast(bolt.pos, bolt.dir, stepDist)
      const dist = wall ? wall.dist : stepDist
      let hitPlayer = false
      if (player && player.alive !== false) {
        const end: Vec3 = {
          x: bolt.pos.x + bolt.dir.x * dist,
          y: bolt.pos.y + bolt.dir.y * dist,
          z: bolt.pos.z + bolt.dir.z * dist,
        }
        const low: Vec3 = {
          x: player.pos.x,
          y: player.pos.y + 0.35,
          z: player.pos.z,
        }
        const high: Vec3 = {
          x: player.pos.x,
          y: player.pos.y + (player.crouching ? 1 : 1.5),
          z: player.pos.z,
        }
        if (segmentDistanceSq(bolt.pos, end, low, high) < 0.36 * 0.36) {
          hitPlayer = true
        }
      }
      if (hitPlayer) {
        player.damage?.(GULL_TUNING.boltDamage, bolt.from)
        bolt.on = false
        bolt.view.visible.value = false
        continue
      }
      if (wall) {
        events.emit('impact', {
          point: wall.point,
          normal: wall.normal,
          dist: wall.dist,
          surface: wall.surface,
          enemy: null,
          dir: bolt.dir,
          from: 'enemy',
        })
        bolt.on = false
        bolt.view.visible.value = false
        continue
      }
      if (bolt.life <= 0) {
        bolt.on = false
        bolt.view.visible.value = false
        continue
      }
      bolt.pos.x += bolt.dir.x * stepDist
      bolt.pos.y += bolt.dir.y * stepDist
      bolt.pos.z += bolt.dir.z * stepDist
      bolt.len = Math.min(1.5, bolt.len + stepDist)
      const view = bolt.view
      view.visible.value = true
      const half = bolt.len * 0.5
      view.x.value = bolt.pos.x - bolt.dir.x * half
      view.y.value = bolt.pos.y - bolt.dir.y * half
      view.z.value = bolt.pos.z - bolt.dir.z * half
      view.rotationX.value = Math.atan2(-bolt.dir.y, bolt.dir.z)
      view.rotationY.value = Math.asin(Math.max(-1, Math.min(1, bolt.dir.x)))
      view.scaleZ.value = Math.max(0.2, bolt.len)
    }
  }

  return system
}

export { HOUND_TUNING }
