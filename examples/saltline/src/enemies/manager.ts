/**
 * Shared enemy manager — the original's `createEnemies` context: token
 * arbitration, line-of-sight thinking, rallying and the shared physics/RNG.
 */

import type { EventBus } from '../tools/events.ts'
import { createRandom, type Random } from '../tools/random.ts'
import type {
  EnemyHooks,
  EnemyPhysics,
  EnemyPlayer,
  EnemyStateBase,
  Vec3,
} from './types'

/** Shared enemy manager tuning: perception, tokens, pools and wrecks. */
export const ENEMY_TUNING = {
  sightRange: 45,
  sightCone: 200,
  loseSight: 4,
  searchTime: 8,
  hearRadius: 45,
  maxTokens: 2,
  maxTokensCrowd: 3,
  tokenGap: 1.25,
  exposureUp: 0.1,
  exposureDown: 0.45,
  poolGulls: 10,
  poolHounds: 8,
  maxWrecks: 5,
  maxBolts: 32,
}

/** Cosine of half the sight cone angle, for the view-cone dot-product test. */
const SIGHT_CONE_COS = Math.cos(((ENEMY_TUNING.sightCone / 2) * Math.PI) / 180)

/** Optional dependencies and overrides for {@link createEnemyManager}. */
export interface EnemyManagerOptions {
  rng?: Random
  physics?: EnemyPhysics
  player?: EnemyPlayer
  hooks?: EnemyHooks
  events?: EventBus
  coverPoints?: Vec3[]
  autoTick?: boolean
}

/** Shared context for all active enemies (token arbitration, perception, physics). */
export interface EnemyManager {
  list: EnemyStateBase[]
  t: number
  playerSpeed: number
  tokens: number
  tokenT: number
  lastType: string
  wantT: Record<string, number>
  nextGullIndex: number
  nextHoundIndex: number
  rng: Random
  physics: EnemyPhysics
  player?: EnemyPlayer
  hooks?: EnemyHooks
  events?: EventBus
  coverPoints?: Vec3[]
  autoTick: boolean
  requestToken(state: EnemyStateBase): boolean
  releaseToken(state: EnemyStateBase): void
  think(state: EnemyStateBase, dt: number, threshold: number): void
  rally(pos: Vec3, radius: number, target: Vec3, except: EnemyStateBase): void
  provoke(state: EnemyStateBase): void
  fireBolt?(from: Vec3, dir: Vec3, state: EnemyStateBase): void
  addWreck?(state: EnemyStateBase): void
  retire?(state: EnemyStateBase): void
  tick(dt: number): void
}

/** Minimal physics/nav used when no level physics is supplied (flat ground plane). */
export function createDefaultPhysics(_rng: Random): EnemyPhysics {
  // Mirrors the original's `physics.js` against the empty showcase level: the
  // ground/sea planes are the only colliders, the nav grid is open, and
  // `randomPoint` uses `Math.random()` (not the seeded enemy RNG).
  const raycast: EnemyPhysics['raycast'] = (origin, dir, maxDist) => {
    let best = maxDist
    let hit = false
    if (dir.y < -1e-6) {
      const t = (0 - origin.y) / dir.y
      if (t > 0 && t < best) {
        best = t
        hit = true
      }
    }
    if (!hit) return null
    return {
      dist: best,
      point: { x: origin.x + dir.x * best, y: origin.y + dir.y * best, z: origin.z + dir.z * best },
      normal: { x: 0, y: 1, z: 0 },
    }
  }
  return {
    groundHeight: () => 0,
    raycast,
    lineOfSight: (a, b) => {
      const dx = b.x - a.x
      const dy = b.y - a.y
      const dz = b.z - a.z
      const len = Math.hypot(dx, dy, dz)
      if (len < 1e-4) return true
      return !raycast(a, { x: dx / len, y: dy / len, z: dz / len }, len - 0.05)
    },
    nav: {
      findPath: (_from, to) => [{ x: to.x, y: 0, z: to.z }],
      randomPoint: (center, radius) => {
        const a = Math.random() * 6.2832
        const r = Math.sqrt(Math.random()) * radius
        return {
          x: center.x + Math.cos(a) * r,
          y: 0,
          z: center.z + Math.sin(a) * r,
        }
      },
      isWalkable: () => true,
    },
  }
}

/** Create the shared enemy manager context. */
export function createEnemyManager(options: EnemyManagerOptions = {}): EnemyManager {
  const rng = options.rng ?? createRandom(9001)
  const physics = options.physics ?? createDefaultPhysics(rng)
  const manager: EnemyManager = {
    list: [],
    t: 0,
    playerSpeed: 0,
    tokens: 0,
    tokenT: -9,
    lastType: '',
    wantT: { gull: -9, hound: -9 },
    nextGullIndex: 0,
    nextHoundIndex: 0,
    rng,
    physics,
    player: options.player,
    hooks: options.hooks,
    events: options.events,
    coverPoints: options.coverPoints,
    autoTick: options.autoTick ?? false,
    requestToken(state) {
      if (state.hasToken) return true
      let alive = 0
      for (const e of manager.list) if (e.alive) alive++
      const max = alive > 5 ? ENEMY_TUNING.maxTokensCrowd : ENEMY_TUNING.maxTokens
      const gap = manager.t - manager.tokenT
      const other = state.type === 'gull' ? 'hound' : 'gull'
      const wantOther =
        manager.lastType === state.type &&
        manager.t - manager.wantT[other] < 0.5 &&
        gap < ENEMY_TUNING.tokenGap * 2.2
      if (manager.tokens >= max || gap < ENEMY_TUNING.tokenGap || wantOther) {
        manager.wantT[state.type] = manager.t
        return false
      }
      manager.tokens++
      manager.tokenT = manager.t
      manager.lastType = state.type
      state.hasToken = true
      return true
    },
    releaseToken(state) {
      if (state.hasToken) {
        state.hasToken = false
        manager.tokens = Math.max(0, manager.tokens - 1)
      }
    },
    think(state, dt, threshold) {
      const player = manager.player
      if (state.passive || !player) {
        state.los = false
        return
      }
      state.senseT -= dt
      if (state.senseT <= 0) {
        state.senseT = 0.11 + rng() * 0.08
        let los = false
        if (player.alive !== false) {
          const eye = player.eye ?? player.pos
          const dx = eye.x - state.sensor.x
          const dy = eye.y - state.sensor.y
          const dz = eye.z - state.sensor.z
          const dist = Math.hypot(dx, dy, dz)
          if (dist < ENEMY_TUNING.sightRange) {
            const horiz = Math.hypot(dx, dz) || 1e-4
            const dot = (dx * state.fwd.x + dz * state.fwd.z) / horiz
            if (state.mode === 'engage' || dot > SIGHT_CONE_COS || dist < 3.5) {
              los = physics.lineOfSight(state.sensor, eye)
            }
          }
        }
        state.los = los
      }
      if (state.los) {
        state.seeT += dt
        state.noSeeT = 0
        state.lastKnown.x = player.pos.x
        state.lastKnown.y = player.pos.y
        state.lastKnown.z = player.pos.z
        state.exposure = Math.min(1, state.exposure + dt * ENEMY_TUNING.exposureUp)
      } else {
        state.noSeeT += dt
        state.seeT = Math.max(0, state.seeT - dt * 0.6)
        state.exposure = Math.max(0, state.exposure - dt * ENEMY_TUNING.exposureDown)
      }
      if (state.mode === 'engage') {
        if (state.noSeeT > ENEMY_TUNING.loseSight || player.alive === false) {
          state.mode = 'search'
          state.modeT = ENEMY_TUNING.searchTime + rng() * 3
          manager.releaseToken(state)
        }
      } else if (state.los && state.seeT > (state.mode === 'patrol' ? threshold : threshold * 0.45)) {
        state.mode = 'engage'
        state.noSeeT = 0
        manager.events?.emit('enemy:alert', { enemy: state })
        manager.rally(state.pos, 18, player.pos, state)
      } else if (state.mode !== 'patrol') {
        state.modeT -= dt
        if (state.modeT <= 0) {
          state.mode = 'patrol'
          state.home.x = state.pos.x
          state.home.z = state.pos.z
        }
      }
    },
    rally(pos, radius, target, except) {
      for (const e of manager.list) {
        if (e === except || !e.alive || e.passive || e.mode === 'engage') continue
        const dx = e.pos.x - pos.x
        const dy = e.pos.y - pos.y
        const dz = e.pos.z - pos.z
        if (dx * dx + dy * dy + dz * dz > radius * radius) continue
        e.lastKnown.x = target.x
        e.lastKnown.y = target.y
        e.lastKnown.z = target.z
        e.mode = 'investigate'
        e.modeT = 9 + rng() * 4
      }
    },
    provoke(state) {
      const player = manager.player
      if (!player || state.passive || !state.alive) return
      if (state.mode !== 'engage') {
        state.lastKnown.x = player.pos.x
        state.lastKnown.y = player.pos.y
        state.lastKnown.z = player.pos.z
        state.mode = 'investigate'
        state.modeT = 10
        state.seeT = 1
        state.senseT = 0
      }
      manager.rally(state.pos, 20, player.pos, state)
    },
    tick(dt) {
      manager.t += dt
      const player = manager.player
      if (player) {
        const speed = player.vel ? Math.hypot(player.vel.x, player.vel.z) : player.speed ?? 0
        manager.playerSpeed += (speed - manager.playerSpeed) * (1 - Math.exp(-6 * dt))
      }
    },
  }
  return manager
}
