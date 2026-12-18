/**
 * Enemy subsystem public API.
 *
 * ```ts
 * const enemy = createEnemy('gull')
 * activateEnemy(enemy, { x: 0, y: 2, z: 0 }, { passive: true, hover: 2 })
 * // each frame:
 * updateEnemy(enemy, dt)
 * ```
 *
 * For several enemies sharing token arbitration and physics, create one
 * manager and pass it to every `createEnemy` call:
 *
 * ```ts
 * const manager = createEnemyManager({ autoTick: false })
 * const a = createEnemy('gull', { manager })
 * const b = createEnemy('hound', { manager })
 * // each frame:
 * manager.tick(dt)
 * updateEnemy(a, dt)
 * updateEnemy(b, dt)
 * ```
 */

import {
  createEnemyManager,
  ENEMY_TUNING as ENEMY_SHARED_TUNING,
  type EnemyManager,
  type EnemyManagerOptions,
} from './manager.ts'
import {
  activateGull,
  createGullState,
  damageGull,
  deactivateGull,
  GULL_TUNING,
  Gull,
  updateGull,
  type GullSpawnOptions,
  type GullState,
} from './Gull.tsx'
import {
  activateHound,
  createHoundState,
  damageHound,
  deactivateHound,
  HOUND_TUNING,
  Hound,
  updateHound,
  type HoundSpawnOptions,
  type HoundState,
} from './Hound.tsx'
import {
  GULL_MODEL,
  HOUND_MODEL,
  getGullConeGeometry,
  getGullDiscGeometry,
  getGullRig,
  getHoundRig,
} from './models.ts'
import type { BoneDef, RigDef, RigPart } from './rig.tsx'
import type { EnemyHooks, EnemyKind, EnemyStateBase, Vec3 } from './types'

/** Runtime state of any enemy kind. */
export type EnemyState = GullState | HoundState

/** The original's combined tuning table (`gull` + `hound` + shared values). */
export const ENEMY_TUNING = {
  ...ENEMY_SHARED_TUNING,
  gull: GULL_TUNING,
  hound: HOUND_TUNING,
}

/** Options for {@link createEnemy}. */
export interface CreateEnemyOptions {
  manager?: EnemyManager
  hooks?: EnemyHooks
  id?: number
}

/** Create a gull or hound bound to a manager and register it in the manager list. */
export function createEnemy(kind: EnemyKind, options: CreateEnemyOptions = {}): EnemyState {
  const manager = options.manager ?? createEnemyManager({ autoTick: true })
  const state =
    kind === 'gull'
      ? createGullState(manager, options.hooks)
      : createHoundState(manager, options.hooks)
  state.id = options.id ?? manager.list.length + 1
  state.labelIndex =
    kind === 'gull'
      ? manager.nextGullIndex++ % ENEMY_SHARED_TUNING.poolGulls
      : manager.nextHoundIndex++ % ENEMY_SHARED_TUNING.poolHounds
  manager.list.push(state)
  return state
}

/** Advance one enemy by `dt` seconds (clamped to 50 ms). */
export function updateEnemy(state: EnemyState, dt: number): void {
  if (dt <= 0) return
  if (dt > 0.05) dt = 0.05
  state.t += dt
  if (state.manager.autoTick) state.manager.tick(dt)
  if (state.kind === 'gull') updateGull(state, dt)
  else updateHound(state, dt)
}

/** Spawn overrides accepted by both enemy kinds. */
export type EnemySpawnOptions = GullSpawnOptions & HoundSpawnOptions

/** Activate an enemy at `pos` with optional spawn overrides. */
export function activateEnemy(
  state: EnemyState,
  pos: Vec3,
  options: EnemySpawnOptions = {}
): void {
  if (state.kind === 'gull') activateGull(state, pos, options)
  else activateHound(state, pos, options)
}

/** Deactivate an enemy and release its firing token. */
export function deactivateEnemy(state: EnemyState): void {
  if (state.kind === 'gull') deactivateGull(state)
  else deactivateHound(state)
}

/** Count currently alive enemies in the manager. */
export function aliveCount(manager: EnemyManager): number {
  let count = 0
  for (const e of manager.list) if (e.alive) count++
  return count
}

/** Send nearby idle enemies to investigate `pos`. */
export function alertEnemies(manager: EnemyManager, pos: Vec3, radius = 40): void {
  for (const e of manager.list) {
    if (!e.alive || e.passive || e.mode === 'engage') continue
    const dx = e.pos.x - pos.x
    const dy = e.pos.y - pos.y
    const dz = e.pos.z - pos.z
    if (dx * dx + dy * dy + dz * dz > radius * radius) continue
    e.lastKnown.x = pos.x
    e.lastKnown.y = Math.max(0, pos.y - 1.6)
    e.lastKnown.z = pos.z
    if (e.mode === 'patrol') manager.events?.emit('enemy:alert', { enemy: e, noise: true })
    e.mode = 'investigate'
    e.modeT = 9 + manager.rng() * 4
  }
}

/** Remove an enemy from its manager's list. */
export function removeEnemy(state: EnemyState): void {
  const index = state.manager.list.indexOf(state)
  if (index >= 0) state.manager.list.splice(index, 1)
}

/** Apply damage to an enemy, dispatching on its kind. */
export function damageEnemy(
  state: EnemyState,
  amount: number,
  point?: Vec3,
  dir?: Vec3,
  part?: string
): boolean {
  return state.kind === 'gull'
    ? damageGull(state, amount, point, dir, part)
    : damageHound(state, amount, point, dir, part)
}

export {
  createEnemyManager,
  GULL_MODEL,
  GULL_TUNING,
  HOUND_MODEL,
  HOUND_TUNING,
  Gull,
  Hound,
  getGullConeGeometry,
  getGullDiscGeometry,
  getGullRig,
  getHoundRig,
}
/** Re-exported enemy types and values for consumers of the subsystem. */
export type {
  BoneDef,
  EnemyHooks,
  EnemyKind,
  EnemyManager,
  EnemyManagerOptions,
  EnemyStateBase,
  GullSpawnOptions,
  GullState,
  HoundSpawnOptions,
  HoundState,
  RigDef,
  RigPart,
  Vec3,
}
