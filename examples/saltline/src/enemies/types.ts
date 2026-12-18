/**
 * Shared enemy types — the state contract between the models, the update
 * loops and the showcase.
 */

import type { SignalRef } from '@rasenjs/reactive-signals'
import type { MaterialSpec } from '../materials/index.ts'
import type { EnemyManager } from './manager.ts'

export type EnemyKind = 'gull' | 'hound'

export interface Vec3 {
  x: number
  y: number
  z: number
}

export interface EnemyPlayer {
  pos: Vec3
  eye?: Vec3
  vel?: Vec3
  speed?: number
  alive?: boolean
  crouching?: boolean
  damage?(amount: number, from?: Vec3): void
}

export interface RaycastHit {
  dist: number
  point: Vec3
  normal: Vec3
}

export interface EnemyNav {
  findPath(from: Vec3, to: Vec3): Vec3[] | null
  randomPoint(center: Vec3, radius: number): Vec3 | null
  isWalkable(x: number, z: number): boolean
}

export interface EnemyPhysics {
  groundHeight(x: number, z: number, y: number): number
  raycast(origin: Vec3, dir: Vec3, maxDist: number): RaycastHit | null
  lineOfSight(a: Vec3, b: Vec3): boolean
  nav: EnemyNav
}

export interface SmokeOptions {
  size: number
  life: number
  color?: number
  rise?: number
}

export interface EnemyHooks {
  onSpawn?(state: EnemyStateBase): void
  onHit?(state: EnemyStateBase, point: Vec3, part: string): void
  onKilled?(state: EnemyStateBase, pos: Vec3, type: EnemyKind): void
  onTelegraph?(state: EnemyStateBase, type: EnemyKind, time: number, pos: Vec3, melee?: boolean): void
  onFire?(state: EnemyStateBase, pos: Vec3, dir: Vec3, type: EnemyKind): void
  onMelee?(state: EnemyStateBase, pos: Vec3): void
  onStep?(state: EnemyStateBase, pos: Vec3, type: EnemyKind, speed: number, crash?: boolean): void
  onAlert?(state: EnemyStateBase, noise?: boolean): void
  onSmoke?(state: EnemyStateBase, pos: Vec3, opts: SmokeOptions): void
  onSparks?(state: EnemyStateBase, pos: Vec3, dir: Vec3, count: number): void
  onDebris?(state: EnemyStateBase, pos: Vec3, opts: { count: number }): void
  onExplosion?(state: EnemyStateBase, pos: Vec3, scale: number): void
  onDust?(state: EnemyStateBase, pos: Vec3, dir: Vec3): void
  onMuzzleFlash?(state: EnemyStateBase, pos: Vec3, dir: Vec3, opts: { scale: number }): void
  onTracer?(state: EnemyStateBase, from: Vec3, to: Vec3, opts: { color: number; speed: number; width: number }): void
}

export type EnemyMode = 'patrol' | 'investigate' | 'search' | 'engage'

export interface EnemyStateBase {
  kind: EnemyKind
  type: EnemyKind
  id: number
  /** Index of the hull label variant this instance draws (`G-11`, `H-03`, …). */
  labelIndex: number
  active: boolean
  alive: boolean
  hp: number
  passive: boolean
  hasToken: boolean
  pos: Vec3
  vel: Vec3
  yaw: number
  home: Vec3
  lastKnown: Vec3
  sensor: Vec3
  fwd: Vec3
  muzzle: Vec3
  mode: EnemyMode
  los: boolean
  seeT: number
  noSeeT: number
  senseT: number
  exposure: number
  modeT: number
  t: number
  manager: EnemyManager
  hooks?: EnemyHooks
  lensSpec: MaterialSpec
  lensEmissive: [number, number, number]
  visible: SignalRef<boolean>
}
