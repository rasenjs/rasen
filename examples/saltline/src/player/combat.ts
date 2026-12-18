/**
 * Hitscan combat — player shots, enemy shots and explosions.
 *
 * Port of the original Saltline `src/combat/combat.js`. The original calls
 * `context.enemies.raycast`; the ported enemy system exposes the same method
 * through the `CombatEnemies` contract.
 */

import { damageEnemy, type EnemyState } from '../enemies/index.ts'
import type { EventBus } from '../tools/events.ts'
import type { Physics, Vec3 } from '../port/physics.ts'
import type { PlayerState } from './player.ts'

/** Enemy hit information returned by the combat raycast. */
export interface EnemyRaycastHit {
  dist: number
  point: Vec3
  normal: Vec3
  enemy: EnemyState
  part: string
}

/** Enemy system queries needed by combat. */
export interface CombatEnemies {
  list: EnemyState[]
  raycast(origin: Vec3, dir: Vec3, maxDist: number): EnemyRaycastHit | null
}

/** Systems and state that combat writes to. */
export interface CombatContext {
  physics: Physics
  enemies: CombatEnemies
  player: PlayerState
  events: EventBus
}

/** Combat counters and hit feedback flags. */
export interface CombatStats {
  shots: number
  hits: number
  kills: number
}

/** Outcome of applying one impact event. */
export interface ImpactResult {
  point: Vec3
  normal: Vec3
  dist: number
  surface: string
  enemy: EnemyState | null
  part?: string
  dir: Vec3
  from: string
  killed?: boolean
}

/** Public combat facade. */
export interface Combat {
  stats: CombatStats
  reset(): void
  playerShot(
    origin: Vec3,
    dir: Vec3,
    opts?: { damage?: number; range?: number; impulse?: number }
  ): ImpactResult | null
  enemyShot(
    origin: Vec3,
    dir: Vec3,
    opts?: { damage?: number; range?: number }
  ): boolean
  explode(pos: Vec3, radius?: number, damage?: number, from?: string): void
}

/** Create the combat system wired to `context`. */
export function createCombat(context: CombatContext): Combat {
  const stats: CombatStats = { shots: 0, hits: 0, kills: 0 }

  context.events.on('enemy:killed', () => {
    stats.kills++
  })

  return {
    stats,
    reset() {
      stats.shots = 0
      stats.hits = 0
      stats.kills = 0
    },
    playerShot(origin, dir, { damage = 28, range = 300 } = {}) {
      stats.shots++
      const wall = context.physics.raycast(origin, dir, range)
      const enemyHit = context.enemies.raycast(origin, dir, wall ? wall.dist : range)
      if (enemyHit) {
        stats.hits++
        const multiplier = enemyHit.part === 'weak' ? 2.2 : 1
        const killed =
          damageEnemy(
            enemyHit.enemy,
            damage * multiplier,
            enemyHit.point,
            dir,
            enemyHit.part
          ) === true
        const impact: ImpactResult = {
          point: enemyHit.point,
          normal: enemyHit.normal || { x: -dir.x, y: -dir.y, z: -dir.z },
          dist: enemyHit.dist,
          surface: 'enemy',
          enemy: enemyHit.enemy,
          part: enemyHit.part,
          dir,
          from: 'player',
          killed,
        }
        context.events.emit('impact', impact)
        context.events.emit('player:hitEnemy', {
          enemy: enemyHit.enemy,
          part: enemyHit.part,
          killed,
          weak: enemyHit.part === 'weak',
        })
        return impact
      }
      if (wall) {
        const impact: ImpactResult = {
          point: wall.point,
          normal: wall.normal,
          dist: wall.dist,
          surface: wall.surface,
          enemy: null,
          dir,
          from: 'player',
        }
        context.events.emit('impact', impact)
        return impact
      }
      return null
    },
    enemyShot(origin, dir, { damage = 6, range = 200 } = {}) {
      const wall = context.physics.raycast(origin, dir, range)
      const maxDist = wall ? wall.dist : range
      const player = context.player
      if (player && player.alive) {
        const h =
          (player.pos.x + 0 - origin.x) * dir.x +
          (player.pos.y + 1 - origin.y) * dir.y +
          (player.pos.z + 0 - origin.z) * dir.z
        if (h > 0 && h < maxDist) {
          const px = origin.x + dir.x * h
          const py = origin.y + dir.y * h
          const pz = origin.z + dir.z * h
          const vertical = Math.abs(py - (player.pos.y + 0.95))
          if (Math.hypot(px - player.pos.x, pz - player.pos.z) < 0.38 && vertical < 0.95) {
            player.damage(damage, origin)
            return true
          }
        }
      }
      if (wall) {
        context.events.emit('impact', {
          point: wall.point,
          normal: wall.normal,
          dist: wall.dist,
          surface: wall.surface,
          enemy: null,
          dir,
          from: 'enemy',
        })
      }
      return false
    },
    explode(pos, radius = 5, damage = 80) {
      for (const enemy of context.enemies.list) {
        if (!enemy.alive) continue
        const dist = Math.hypot(
          enemy.pos.x - pos.x,
          enemy.pos.y - pos.y,
          enemy.pos.z - pos.z
        )
        if (dist >= radius) continue
        const target = { x: enemy.pos.x, y: enemy.pos.y + 0.5, z: enemy.pos.z }
        if (!context.physics.lineOfSight(pos, target)) continue
        const dx = enemy.pos.x - pos.x
        const dy = enemy.pos.y - pos.y
        const dz = enemy.pos.z - pos.z
        const len = Math.hypot(dx, dy, dz) || 1
        damageEnemy(
          enemy,
          damage * (1 - dist / radius),
          enemy.pos,
          { x: dx / len, y: dy / len, z: dz / len },
          'body'
        )
      }
      const player = context.player
      if (player && player.alive) {
        const px = player.pos.x
        const py = player.pos.y + 1
        const pz = player.pos.z
        const dist = Math.hypot(px - pos.x, py - pos.y, pz - pos.z)
        if (
          dist < radius &&
          context.physics.lineOfSight(pos, { x: px, y: py, z: pz })
        ) {
          player.damage(damage * 0.5 * (1 - dist / radius), pos)
        }
      }
    },
  }
}
