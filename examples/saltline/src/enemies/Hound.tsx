/**
 * Hound — the legged walker (the original's `createDrone` in
 * `src/enemies/drone.js`). The model is the original's `createWalkerModel`.
 */

import { com, type Mountable } from '@rasenjs/core'
import type { GfxNode } from '@rasenjs/gfx'
import { ref, type SignalRef } from '@rasenjs/reactive-signals'
import { clamp } from '../tools/math.ts'
import { label } from '../materials/index.ts'
import { Decal } from '../materials/decal-surface.tsx'
import { HOUND_MODEL, getHoundRig } from './models.ts'
import { normalize, solveLegIK, springStep, wrapAngle, type LegIK, type Spring } from './math.ts'
import { createLensMaterial, PartView } from './rig.tsx'
import type { EnemyManager } from './manager.ts'
import type {
  EnemyHooks,
  EnemyMode,
  EnemyPlayer,
  EnemyStateBase,
  Vec3,
} from './types'

/** Combat, movement and perception tuning for the hound enemy. */
export const HOUND_TUNING = {
  hp: 140,
  shotDamage: 5,
  burst: 4,
  burstGap: 0.11,
  telegraph: 0.5,
  cooldown: [1.8, 3] as const,
  runSpeed: 4.5,
  stalkSpeed: 2,
  patrolSpeed: 1.5,
  accel: 7,
  turnRate: 2.5,
  rangeMin: 8,
  rangeMax: 18,
  spreadFar: 0.12,
  spreadNear: 0.045,
  lungeRange: 3,
  lungeDamage: 15,
  lungeCooldown: 3.5,
  lungeSpeed: 9.5,
  replan: 0.6,
  smokeBelow: 0.4,
}

const LENS_IDLE: [number, number, number] = [8, 4, 0.7]
const LENS_ENGAGE: [number, number, number] = [14, 1, 0.35]
const UP: Vec3 = { x: 0, y: 1, z: 0 }
const PAIRS: readonly (readonly number[])[] = [
  [0, 3],
  [1, 2],
]

/** Per-leg animation signals (abduction, thigh pitch, shin pitch). */
export interface HoundLegAnim {
  abdZ: SignalRef<number>
  thighX: SignalRef<number>
  shinX: SignalRef<number>
}

/** Reactive animation bindings driven by the hound model rig. */
export interface HoundAnim {
  rootX: SignalRef<number>
  rootY: SignalRef<number>
  rootZ: SignalRef<number>
  rootYaw: SignalRef<number>
  bodyX: SignalRef<number>
  bodyY: SignalRef<number>
  bodyZ: SignalRef<number>
  bodyPitch: SignalRef<number>
  bodyRoll: SignalRef<number>
  turretYaw: SignalRef<number>
  gunPitch: SignalRef<number>
  headPitch: SignalRef<number>
  headYaw: SignalRef<number>
  antennaPitch: SignalRef<number>
  antennaRoll: SignalRef<number>
  legs: HoundLegAnim[]
  beaconScale: SignalRef<number>
}

/** Foot state used by the diagonal-pair gait animation (world metres). */
export interface HoundFoot {
  cur: Vec3
  from: Vec3
  to: Vec3
  slide: Vec3
}

/** Runtime state of one hound (walker) enemy instance. */
export interface HoundState extends EnemyStateBase {
  kind: 'hound'
  type: 'hound'
  anim: HoundAnim
  feet: HoundFoot[]
  speed: number
  yawRate: number
  goal: Vec3
  firePos: Vec3
  firePlayer: Vec3
  headPos: Vec3
  push: Vec3
  action: 'move' | 'aim' | 'cool' | 'tele' | 'burst' | 'wind' | 'lunge' | 'recover'
  actionT: number
  cool: number
  shots: number
  bursts: number
  lungeCd: number
  path: Vec3[] | null
  waypoint: number
  planT: number
  hasGoal: boolean
  waitT: number
  moveT: number
  stuckT: number
  swingPair: number
  swingT: number
  swingDur: number
  lastPair: number
  idleT: number
  lift: number
  bobSpring: Spring
  pitchSpring: Spring
  rollSpring: Spring
  swaySpring: Spring
  antennaSpring: Spring
  antennaRollSpring: Spring
  crouch: number
  turretYaw: number
  turretPitch: number
  headYaw: number
  headPitch: number
  flare: number
  lensColor: [number, number, number]
  smokeT: number
  phase: number
  scan: number
  dieT: number
  vy: number
  dieRoll: number
  diePitch: number
  wreck: boolean
  sink: number
  prevSpeed: number
  maxSpeed: number
  wantYaw: number
  modeSeen: EnemyMode
  patrolRadius: number
  patrolLine: Vec3[] | null
  patrolI: number
  feelT: number
  blocked: boolean
  scratchPos: Vec3
  scratchDir: Vec3
  scratchDirB: Vec3
  scratchPoint: Vec3
  scratchEnd: Vec3
  scratchTarget: Vec3
  legIK: LegIK
}

/** Optional overrides passed to {@link activateHound}. */
export interface HoundSpawnOptions {
  passive?: boolean
  yaw?: number
  state?: 'alert' | 'patrol'
  target?: Vec3
  patrolRadius?: number
  patrolLine?: Vec3[] | null
}

/** Allocate a pooled hound state bound to `manager`. */
export function createHoundState(manager: EnemyManager, hooks?: EnemyHooks): HoundState {
  const lensSpec = createLensMaterial()
  const lensEmissive: [number, number, number] = [LENS_IDLE[0], LENS_IDLE[1], LENS_IDLE[2]]
  lensSpec.emissive = lensEmissive
  const visible = ref(false)
  const anim: HoundAnim = {
    rootX: ref(0),
    rootY: ref(0),
    rootZ: ref(0),
    rootYaw: ref(0),
    bodyX: ref(0),
    bodyY: ref(HOUND_MODEL.stand),
    bodyZ: ref(0),
    bodyPitch: ref(0),
    bodyRoll: ref(0),
    turretYaw: ref(0),
    gunPitch: ref(0),
    headPitch: ref(0),
    headYaw: ref(0),
    antennaPitch: ref(0),
    antennaRoll: ref(0),
    legs: [0, 1, 2, 3].map(() => ({
      abdZ: ref(0),
      thighX: ref(0),
      shinX: ref(0),
    })),
    beaconScale: ref(1),
  }
  const feet: HoundFoot[] = [0, 1, 2, 3].map(() => ({
    cur: { x: 0, y: 0, z: 0 },
    from: { x: 0, y: 0, z: 0 },
    to: { x: 0, y: 0, z: 0 },
    slide: { x: 0, y: 0, z: 0 },
  }))
  return {
    kind: 'hound',
    type: 'hound',
    id: 0,
    labelIndex: 0,
    active: false,
    alive: false,
    hp: HOUND_TUNING.hp,
    passive: false,
    hasToken: false,
    pos: { x: 0, y: 0, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    yaw: 0,
    home: { x: 0, y: 0, z: 0 },
    lastKnown: { x: 0, y: 0, z: 0 },
    sensor: { x: 0, y: 0, z: 0 },
    fwd: { x: 0, y: 0, z: 1 },
    muzzle: { x: 0, y: 0, z: 0 },
    mode: 'patrol',
    los: false,
    seeT: 0,
    noSeeT: 0,
    senseT: 0,
    exposure: 0,
    modeT: 0,
    t: 0,
    manager,
    hooks,
    lensSpec,
    lensEmissive,
    visible,
    anim,
    feet,
    speed: 0,
    yawRate: 0,
    goal: { x: 0, y: 0, z: 0 },
    firePos: { x: 0, y: 0, z: 0 },
    firePlayer: { x: 0, y: 0, z: 0 },
    headPos: { x: 0, y: 0, z: 0 },
    push: { x: 0, y: 0, z: 0 },
    action: 'move',
    actionT: 0,
    cool: 1,
    shots: 0,
    bursts: 0,
    lungeCd: 0,
    path: null,
    waypoint: 0,
    planT: 0,
    hasGoal: false,
    waitT: 0,
    moveT: 0,
    stuckT: 0,
    swingPair: -1,
    swingT: 0,
    swingDur: 0.2,
    lastPair: 1,
    idleT: 0,
    lift: 0.08,
    bobSpring: { x: 0, v: 0 },
    pitchSpring: { x: 0, v: 0 },
    rollSpring: { x: 0, v: 0 },
    swaySpring: { x: 0, v: 0 },
    antennaSpring: { x: 0, v: 0 },
    antennaRollSpring: { x: 0, v: 0 },
    crouch: 0,
    turretYaw: 0,
    turretPitch: 0,
    headYaw: 0,
    headPitch: 0,
    flare: 0,
    lensColor: [LENS_IDLE[0], LENS_IDLE[1], LENS_IDLE[2]],
    smokeT: 0,
    phase: 0,
    scan: 0,
    dieT: 0,
    vy: 0,
    dieRoll: 0,
    diePitch: 0,
    wreck: false,
    sink: 0,
    prevSpeed: 0,
    maxSpeed: HOUND_TUNING.patrolSpeed,
    wantYaw: 0,
    modeSeen: 'patrol',
    patrolRadius: 7,
    patrolLine: null,
    patrolI: 0,
    feelT: 0,
    blocked: false,
    scratchPos: { x: 0, y: 0, z: 0 },
    scratchDir: { x: 0, y: 0, z: 0 },
    scratchDirB: { x: 0, y: 0, z: 0 },
    scratchPoint: { x: 0, y: 0, z: 0 },
    scratchEnd: { x: 0, y: 0, z: 0 },
    scratchTarget: { x: 0, y: 0, z: 0 },
    legIK: { abd: 0, hip: 0, knee: 0, reach: 0 },
  }
}

/** World-space resting position of a leg's foot around `(cx, cz)` at `yaw`. */
function footTarget(out: Vec3, leg: number, centerX: number, centerZ: number, yaw: number): Vec3 {
  const sideOffset = HOUND_MODEL.side[leg] * HOUND_MODEL.footX
  const foreOffset = HOUND_MODEL.footZ[leg]
  const cosYaw = Math.cos(yaw)
  const sinYaw = Math.sin(yaw)
  out.x = centerX + sideOffset * cosYaw + foreOffset * sinYaw
  out.y = 0
  out.z = centerZ - sideOffset * sinYaw + foreOffset * cosYaw
  return out
}

function setGoal(state: HoundState, target: Vec3, force = false): void {
  if (!force && state.hasGoal) {
    const dx = state.goal.x - target.x
    const dy = state.goal.y - target.y
    const dz = state.goal.z - target.z
    if (dx * dx + dy * dy + dz * dz < 0.25) return
  }
  state.goal.x = target.x
  state.goal.y = target.y
  state.goal.z = target.z
  state.hasGoal = true
  state.planT = 0
  state.stuckT = 0
}

function planPath(state: HoundState): void {
  const rng = state.manager.rng
  state.planT = HOUND_TUNING.replan + rng() * 0.15
  let path: Vec3[] | null = null
  try {
    path = state.manager.physics.nav.findPath(state.pos, state.goal)
  } catch {
    path = null
  }
  state.path = path && path.length ? path : null
  state.waypoint = 0
  if (state.path && state.path.length > 1) {
    const firstPoint = state.path[0]
    const dx = firstPoint.x - state.pos.x
    const dy = firstPoint.y - state.pos.y
    const dz = firstPoint.z - state.pos.z
    if (dx * dx + dy * dy + dz * dz < 0.36) state.waypoint = 1
  }
}

function moveToGoal(state: HoundState, dt: number, maxSpeed: number): boolean {
  if (!state.hasGoal) {
    state.maxSpeed = 0
    return true
  }
  state.planT -= dt
  if (state.planT <= 0) planPath(state)
  let target = state.goal
  if (state.path) {
    while (state.waypoint < state.path.length - 1) {
      const waypoint = state.path[state.waypoint]
      if (Math.hypot(waypoint.x - state.pos.x, waypoint.z - state.pos.z) >= 0.55) break
      state.waypoint++
    }
    target = state.path[Math.min(state.waypoint, state.path.length - 1)]
  }
  const goalDx = state.goal.x - state.pos.x
  const goalDz = state.goal.z - state.pos.z
  const goalDist = Math.hypot(goalDx, goalDz)
  if (goalDist < 0.45) {
    state.hasGoal = false
    state.maxSpeed = 0
    return true
  }
  const toX = target.x - state.pos.x
  const toZ = target.z - state.pos.z
  state.wantYaw = Math.atan2(toX, toZ)
  const yawError = Math.abs(wrapAngle(state.wantYaw - state.yaw))
  state.maxSpeed =
    yawError > 1.1 ? 0 : Math.min(maxSpeed * (1 - yawError * 0.5), 0.4 + goalDist * 2.6)
  return false
}

function chooseFirePos(state: HoundState): void {
  const manager = state.manager
  const player = manager.player
  if (!player) return
  const rng = manager.rng
  const physics = manager.physics
  let best = Infinity
  const eye = player.eye ?? player.pos
  const consider = (candidate: Vec3, bias: number): void => {
    const distToPlayer = Math.hypot(candidate.x - player.pos.x, candidate.z - player.pos.z)
    if (distToPlayer < HOUND_TUNING.rangeMin || distToPlayer > HOUND_TUNING.rangeMax) return
    if (!physics.nav.isWalkable(candidate.x, candidate.z)) return
    let cost =
      Math.hypot(candidate.x - state.pos.x, candidate.z - state.pos.z) * 0.9 + bias + rng() * 3
    const dx = candidate.x - player.pos.x
    const dz = candidate.z - player.pos.z
    for (const other of manager.list) {
      if (other === state || !other.alive || other.type !== 'hound' || other.mode !== 'engage')
        continue
      const hound = other as HoundState
      const otherPos = hound.action === 'move' ? hound.firePos : hound.pos
      const ox = otherPos.x - player.pos.x
      const oz = otherPos.z - player.pos.z
      const dot = (dx * ox + dz * oz) / (Math.hypot(dx, dz) * Math.hypot(ox, oz) + 1e-4)
      if (dot > 0.86) cost += (14 * (dot - 0.86)) / 0.14
      if (Math.hypot(candidate.x - otherPos.x, candidate.z - otherPos.z) < 3) cost += 16
    }
    if (cost >= best) return
    const lineTest = state.scratchTarget
    lineTest.x = candidate.x
    lineTest.y = candidate.y + 0.95
    lineTest.z = candidate.z
    if (!physics.lineOfSight(lineTest, eye)) cost += 22
    if (cost < best) {
      best = cost
      state.firePos.x = candidate.x
      state.firePos.y = candidate.y
      state.firePos.z = candidate.z
    }
  }
  const cover = manager.coverPoints
  if (cover) for (const coverPoint of cover) consider(coverPoint, -2)
  for (let i = 0; i < 7; i++) {
    const randomPoint = physics.nav.randomPoint(player.pos, HOUND_TUNING.rangeMax)
    if (randomPoint) consider(randomPoint, 0)
  }
  const baseAngle = Math.atan2(state.pos.z - player.pos.z, state.pos.x - player.pos.x)
  for (let i = 0; i < 5; i++) {
    const angle = baseAngle + (rng() - 0.5) * 2.6
    const radius =
      HOUND_TUNING.rangeMin + 1 + rng() * (HOUND_TUNING.rangeMax - HOUND_TUNING.rangeMin - 2)
    const point = state.scratchPoint
    point.x = player.pos.x + Math.cos(angle) * radius
    point.y = player.pos.y
    point.z = player.pos.z + Math.sin(angle) * radius
    point.y = physics.groundHeight(point.x, point.z, player.pos.y + 1)
    consider(point, 1)
  }
  if (best === Infinity) {
    state.firePos.x = state.pos.x
    state.firePos.y = state.pos.y
    state.firePos.z = state.pos.z
  }
  state.firePlayer.x = player.pos.x
  state.firePlayer.y = player.pos.y
  state.firePlayer.z = player.pos.z
  setGoal(state, state.firePos, true)
  state.action = 'move'
  state.actionT = 0
  state.moveT = 0
  state.bursts = 0
}

/** World position of the gun muzzle pivot in the hound's pose. */
function computeGunWorldPos(state: HoundState, out: Vec3): void {
  const bob = state.alive ? Math.sin(state.t * 1.7 + state.phase) * 0.004 : 0
  const bodyX = state.swaySpring.x
  const bodyY = HOUND_MODEL.stand + state.bobSpring.x - state.crouch + bob
  const pitch = state.pitchSpring.x
  const roll = state.rollSpring.x
  // Turret mount offset rotated by the turret yaw, then the gun pivot.
  const cosTurret = Math.cos(state.turretYaw)
  const sinTurret = Math.sin(state.turretYaw)
  let gx = 0.02 * sinTurret
  let gy = 0.095
  let gz = 0.02 * cosTurret
  gy += 0.152
  gz += -0.03
  const cosRoll = Math.cos(roll)
  const sinRoll = Math.sin(roll)
  let bx = gx * cosRoll - gy * sinRoll
  let by = gx * sinRoll + gy * cosRoll
  let bz = gz
  const cosPitch = Math.cos(pitch)
  const sinPitch = Math.sin(pitch)
  const ry = by * cosPitch - bz * sinPitch
  const rz = by * sinPitch + bz * cosPitch
  bx += bodyX
  by = ry + bodyY
  bz = rz
  const cosYaw = Math.cos(state.yaw)
  const sinYaw = Math.sin(state.yaw)
  const wx = bx * cosYaw + bz * sinYaw
  const wz = -bx * sinYaw + bz * cosYaw
  out.x = state.pos.x + wx
  out.y = state.pos.y + by
  out.z = state.pos.z + wz
}

/** World position of the head pivot in the hound's pose. */
function computeHeadWorldPos(state: HoundState, out: Vec3): void {
  const bob = state.alive ? Math.sin(state.t * 1.7 + state.phase) * 0.004 : 0
  const bodyX = state.swaySpring.x
  const bodyY = HOUND_MODEL.stand + state.bobSpring.x - state.crouch + bob
  const pitch = state.pitchSpring.x
  const roll = state.rollSpring.x
  // Neck mount offset plus head offset in neck-local space.
  const hx = 0
  const hy = 0.06 + 0.13
  const hz = 0.49 + 0.12
  const cosRoll = Math.cos(roll)
  const sinRoll = Math.sin(roll)
  let bx = hx * cosRoll - hy * sinRoll
  let by = hx * sinRoll + hy * cosRoll
  let bz = hz
  const cosPitch = Math.cos(pitch)
  const sinPitch = Math.sin(pitch)
  const ry = by * cosPitch - bz * sinPitch
  const rz = by * sinPitch + bz * cosPitch
  bx += bodyX
  by = ry + bodyY
  bz = rz
  const cosYaw = Math.cos(state.yaw)
  const sinYaw = Math.sin(state.yaw)
  const wx = bx * cosYaw + bz * sinYaw
  const wz = -bx * sinYaw + bz * cosYaw
  out.x = state.pos.x + wx
  out.y = state.pos.y + by
  out.z = state.pos.z + wz
}

function fireHound(state: HoundState, player: EnemyPlayer): void {
  const manager = state.manager
  const rng = manager.rng
  const physics = manager.physics
  const hooks = state.hooks
  const gunPos = state.scratchPoint
  computeGunWorldPos(state, gunPos)
  const targetPoint = state.scratchTarget
  targetPoint.x = player.pos.x
  targetPoint.y = player.pos.y + 1
  targetPoint.z = player.pos.z
  const aimDir = state.scratchDirB
  aimDir.x = targetPoint.x - gunPos.x
  aimDir.y = targetPoint.y - gunPos.y
  aimDir.z = targetPoint.z - gunPos.z
  normalize(aimDir)
  state.muzzle.x = gunPos.x + aimDir.x * 0.43
  state.muzzle.y = gunPos.y + aimDir.y * 0.43
  state.muzzle.z = gunPos.z + aimDir.z * 0.43
  const spread =
    (HOUND_TUNING.spreadFar +
      (HOUND_TUNING.spreadNear - HOUND_TUNING.spreadFar) * state.exposure) *
    (1 + manager.playerSpeed * 0.3)
  aimDir.x += (rng() - 0.5) * 2 * spread
  aimDir.y += (rng() - 0.5) * 2 * spread
  aimDir.z += (rng() - 0.5) * 2 * spread
  normalize(aimDir)
  const hit = physics.raycast(state.muzzle, aimDir, 200)
  const range = hit ? hit.dist : 90
  const endPoint = state.scratchEnd
  endPoint.x = state.muzzle.x + aimDir.x * range
  endPoint.y = state.muzzle.y + aimDir.y * range
  endPoint.z = state.muzzle.z + aimDir.z * range
  hooks?.onTracer?.(state, state.muzzle, endPoint, { color: 16760944, speed: 260, width: 0.035 })
  hooks?.onMuzzleFlash?.(state, state.muzzle, aimDir, { scale: 0.9 })
  hooks?.onFire?.(state, state.muzzle, aimDir, 'hound')
  state.pitchSpring.v += 1.1
  state.bobSpring.v -= 0.25
}

/** Place `state` at `pos` and reset it for a fresh life. */
export function activateHound(
  state: HoundState,
  pos: Vec3,
  options: HoundSpawnOptions = {}
): void {
  const rng = state.manager.rng
  const physics = state.manager.physics
  state.active = true
  state.alive = true
  state.wreck = false
  state.hp = HOUND_TUNING.hp
  state.passive = !!options.passive
  state.sink = 0
  state.pos.x = pos.x
  state.pos.y = physics.groundHeight(pos.x, pos.z, pos.y + 1)
  state.pos.z = pos.z
  state.home.x = state.pos.x
  state.home.y = state.pos.y
  state.home.z = state.pos.z
  state.yaw = options.yaw ?? rng() * 6.283
  state.speed = 0
  state.yawRate = 0
  state.push.x = 0
  state.push.y = 0
  state.push.z = 0
  state.mode = options.state === 'alert' ? 'investigate' : 'patrol'
  state.modeT = 10
  state.modeSeen = state.mode
  const target = options.target ?? state.manager.player?.pos ?? pos
  state.lastKnown.x = target.x
  state.lastKnown.y = target.y
  state.lastKnown.z = target.z
  state.los = false
  state.seeT = 0
  state.noSeeT = 0
  state.exposure = 0
  state.senseT = rng() * 0.2
  state.hasToken = false
  state.patrolRadius = options.patrolRadius ?? 7
  state.patrolLine = options.patrolLine ?? null
  state.patrolI = 0
  state.action = 'move'
  state.cool = 0.6 + rng()
  state.lungeCd = 0.3
  state.path = null
  state.hasGoal = false
  state.waitT = rng() * 1.5
  state.planT = 0
  state.swingPair = -1
  state.idleT = 0
  state.crouch = 0
  state.feelT = 0
  state.blocked = false
  state.flare = 0
  state.phase = rng() * 6.283
  state.dieT = 0
  state.turretYaw = 0
  state.headYaw = 0
  state.turretPitch = 0
  state.headPitch = 0
  for (const spring of [
    state.bobSpring,
    state.pitchSpring,
    state.rollSpring,
    state.swaySpring,
    state.antennaSpring,
    state.antennaRollSpring,
  ]) {
    spring.x = 0
    spring.v = 0
  }
  for (let i = 0; i < 4; i++) {
    footTarget(state.feet[i].cur, i, state.pos.x, state.pos.z, state.yaw)
  }
  state.anim.headPitch.value = 0
  state.anim.headYaw.value = 0
  state.anim.gunPitch.value = 0
  state.anim.turretYaw.value = 0
  state.anim.antennaPitch.value = 0
  state.anim.antennaRoll.value = 0
  state.anim.beaconScale.value = 1
  state.visible.value = true
  state.lensColor[0] = LENS_IDLE[0]
  state.lensColor[1] = LENS_IDLE[1]
  state.lensColor[2] = LENS_IDLE[2]
  state.lensEmissive[0] = LENS_IDLE[0]
  state.lensEmissive[1] = LENS_IDLE[1]
  state.lensEmissive[2] = LENS_IDLE[2]
  updateHoundPose(state, 0.016)
  ;(state.hooks ?? state.manager.hooks)?.onSpawn?.(state)
}

/** Hide the hound and release its firing token. */
export function deactivateHound(state: HoundState): void {
  state.active = false
  state.alive = false
  state.wreck = false
  state.visible.value = false
  state.manager.releaseToken(state)
}

/** Apply damage and knockback; returns true when this hit kills the hound. */
export function damageHound(
  state: HoundState,
  amount: number,
  point?: Vec3,
  dir?: Vec3,
  part?: string
): boolean {
  if (!state.alive) return false
  state.hp -= amount
  state.hooks?.onHit?.(state, point ?? state.pos, part ?? 'body')
  if (dir) {
    const cosYaw = Math.cos(state.yaw)
    const sinYaw = Math.sin(state.yaw)
    const strength = Math.min(1.6, amount / 28)
    // Split the hit direction into forward and lateral components.
    const along = dir.x * sinYaw + dir.z * cosYaw
    const lateral = dir.x * cosYaw - dir.z * sinYaw
    state.swaySpring.v += lateral * 1.4 * strength
    state.rollSpring.v += -lateral * 3.2 * strength
    state.pitchSpring.v += along * 2.4 * strength * (part === 'weak' ? 1.6 : 1)
    state.bobSpring.v -= 0.5 * strength
  }
  state.manager.provoke(state)
  if (state.hp <= 0) {
    killHound(state)
    return true
  }
  return false
}

/** Switch the hound to its death animation and notify hooks. */
export function killHound(state: HoundState): void {
  if (!state.alive) return
  const rng = state.manager.rng
  state.alive = false
  state.manager.releaseToken(state)
  state.dieT = 0
  state.vy = 0
  state.action = 'move'
  state.anim.beaconScale.value = 1e-4
  state.dieRoll = (rng() < 0.5 ? -1 : 1) * (0.25 + rng() * 0.3)
  state.diePitch = (rng() - 0.5) * 0.25
  state.rollSpring.v += state.dieRoll * 3
  state.pitchSpring.v += (rng() - 0.5) * 2
  // Kick each foot outward so the legs splay as the body collapses.
  for (let leg = 0; leg < 4; leg++) {
    const foot = state.feet[leg]
    if (state.swingPair >= 0) foot.cur.y = state.pos.y
    const yaw = state.yaw
    const sideKick = HOUND_MODEL.side[leg] * (0.16 + rng() * 0.2)
    const foreKick = HOUND_MODEL.fore[leg] * (0.05 + rng() * 0.22) + (rng() - 0.5) * 0.1
    foot.slide.x = sideKick * Math.cos(yaw) + foreKick * Math.sin(yaw)
    foot.slide.y = 0
    foot.slide.z = -sideKick * Math.sin(yaw) + foreKick * Math.cos(yaw)
  }
  state.swingPair = -1
  state.speed *= 0.3
  const burstPos = state.scratchPos
  burstPos.x = state.headPos.x
  burstPos.y = state.headPos.y
  burstPos.z = state.headPos.z
  state.hooks?.onSparks?.(state, burstPos, UP, 16)
  state.hooks?.onDebris?.(state, burstPos, { count: 4 })
  state.hooks?.onKilled?.(state, state.pos, 'hound')
  state.manager.addWreck?.(state)
}

/** Advance the hound by `dt` seconds (alive or dead). */
export function updateHound(state: HoundState, dt: number): void {
  if (state.alive) updateHoundAlive(state, dt)
  else updateHoundDead(state, dt)
}

function updateHoundAlive(state: HoundState, dt: number): void {
  const manager = state.manager
  const player = manager.player
  const rng = manager.rng
  const physics = manager.physics
  const hooks = state.hooks
  const time = state.t
  state.fwd.x = Math.sin(state.yaw)
  state.fwd.y = 0
  state.fwd.z = Math.cos(state.yaw)
  state.sensor.x = state.headPos.x
  state.sensor.y = state.headPos.y
  state.sensor.z = state.headPos.z
  manager.think(state, dt, 0.55)
  if (state.mode !== state.modeSeen) {
    state.modeSeen = state.mode
    state.hasGoal = false
    state.path = null
    state.waitT = 0
    if (state.mode === 'engage') {
      chooseFirePos(state)
    } else if (state.action === 'tele' || state.action === 'burst') {
      manager.releaseToken(state)
      state.action = 'move'
    }
  }
  state.wantYaw = state.yaw
  state.maxSpeed = 0
  state.cool -= dt
  state.lungeCd -= dt
  let aimPos: Vec3 | null = null
  let focusPos: Vec3 | null = null
  let crouchTarget = 0
  let lunging = false
  const playerDist = player
    ? Math.hypot(player.pos.x - state.pos.x, player.pos.z - state.pos.z)
    : 1e9
  if (state.mode === 'patrol') {
    if (state.hasGoal) {
      if (moveToGoal(state, dt, HOUND_TUNING.patrolSpeed)) {
        state.waitT = 1.5 + rng() * 3
      }
    } else {
      state.waitT -= dt
      if (state.waitT <= 0) {
        if (state.patrolLine) {
          state.patrolI = (state.patrolI + 1) % state.patrolLine.length
          setGoal(state, state.patrolLine[state.patrolI], true)
        } else {
          const point = physics.nav.randomPoint(state.home, state.patrolRadius)
          if (point) setGoal(state, point, true)
          else state.waitT = 1
        }
      }
    }
  } else if (state.mode === 'investigate' || state.mode === 'search') {
    focusPos = state.lastKnown
    const knownDist = Math.hypot(
      state.lastKnown.x - state.pos.x,
      state.lastKnown.z - state.pos.z
    )
    if (knownDist > 2.2) {
      setGoal(state, state.lastKnown)
      moveToGoal(
        state,
        dt,
        knownDist < 8 ? HOUND_TUNING.stalkSpeed : HOUND_TUNING.runSpeed
      )
    } else {
      state.hasGoal = false
      state.scan += dt
      state.wantYaw = state.yaw + Math.sin(state.scan * 0.8) * 0.9
      focusPos = null
    }
  } else if (player) {
    aimPos = player.pos
    focusPos = player.pos
    const toPlayerYaw = Math.atan2(
      player.pos.x - state.pos.x,
      player.pos.z - state.pos.z
    )
    if (
      (state.action === 'move' || state.action === 'aim' || state.action === 'cool') &&
      playerDist < HOUND_TUNING.lungeRange &&
      state.lungeCd <= 0 &&
      player.alive !== false
    ) {
      state.action = 'wind'
      state.actionT = 0.28
      manager.releaseToken(state)
      hooks?.onTelegraph?.(state, 'hound', 0.28, state.pos, true)
    }
    switch (state.action) {
      case 'move': {
        state.moveT += dt
        const arrived = moveToGoal(state, dt, HOUND_TUNING.runSpeed)
        const inRange =
          playerDist > HOUND_TUNING.rangeMin - 1 &&
          playerDist < HOUND_TUNING.rangeMax + 2
        if (
          arrived ||
          (state.moveT > 1.4 && state.los && inRange && rng() < dt * 0.7) ||
          state.moveT > 7
        ) {
          state.action = 'aim'
          state.actionT = 0
          state.hasGoal = false
        } else {
          const dx = player.pos.x - state.firePlayer.x
          const dy = player.pos.y - state.firePlayer.y
          const dz = player.pos.z - state.firePlayer.z
          if (dx * dx + dy * dy + dz * dz > 49) chooseFirePos(state)
        }
        break
      }
      case 'aim':
      case 'cool': {
        state.wantYaw = toPlayerYaw
        state.actionT += dt
        if (state.los) {
          if (playerDist < HOUND_TUNING.rangeMin - 3 && state.actionT > 0.8) {
            chooseFirePos(state)
          } else if (
            state.cool <= 0 &&
            player.alive !== false &&
            Math.abs(wrapAngle(toPlayerYaw - state.yaw - state.turretYaw)) < 0.14 &&
            manager.requestToken(state)
          ) {
            state.action = 'tele'
            state.actionT = HOUND_TUNING.telegraph
            hooks?.onTelegraph?.(state, 'hound', HOUND_TUNING.telegraph, state.pos)
          }
        } else if (state.noSeeT > 1.1 || state.actionT > 3) {
          chooseFirePos(state)
        }
        break
      }
      case 'tele': {
        state.wantYaw = toPlayerYaw
        state.actionT -= dt
        state.flare = Math.min(1, state.flare + dt * 5)
        crouchTarget = 0.05
        if (state.actionT <= 0) {
          state.action = 'burst'
          state.shots = HOUND_TUNING.burst
          state.actionT = 0
        }
        break
      }
      case 'burst': {
        state.wantYaw = toPlayerYaw
        state.actionT -= dt
        state.flare = 1
        crouchTarget = 0.05
        if (state.actionT <= 0) {
          state.actionT = HOUND_TUNING.burstGap
          state.shots--
          fireHound(state, player)
        }
        if (state.shots <= 0) {
          manager.releaseToken(state)
          state.cool =
            HOUND_TUNING.cooldown[0] +
            rng() * (HOUND_TUNING.cooldown[1] - HOUND_TUNING.cooldown[0])
          state.bursts++
          if (state.bursts >= 1 + (rng() < 0.4 ? 1 : 0)) {
            chooseFirePos(state)
          } else {
            state.action = 'cool'
            state.actionT = 0
          }
        }
        break
      }
      case 'wind': {
        state.wantYaw = toPlayerYaw
        state.actionT -= dt
        crouchTarget = 0.16
        state.pitchSpring.v += 3 * dt
        if (state.actionT <= 0) {
          state.action = 'lunge'
          state.actionT = 0.36
          state.speed = HOUND_TUNING.lungeSpeed
          state.yaw = toPlayerYaw
        }
        break
      }
      case 'lunge': {
        lunging = true
        state.actionT -= dt
        state.wantYaw = toPlayerYaw
        state.maxSpeed = HOUND_TUNING.lungeSpeed
        state.speed = HOUND_TUNING.lungeSpeed
        if (playerDist < 1.35 && player.alive !== false) {
          player.damage?.(HOUND_TUNING.lungeDamage, state.pos)
          hooks?.onMelee?.(state, state.pos)
          state.actionT = 0
          state.pitchSpring.v -= 4
        }
        if (state.actionT <= 0) {
          state.action = 'recover'
          state.actionT = 0.55
          state.lungeCd = HOUND_TUNING.lungeCooldown
          state.speed *= 0.3
        }
        break
      }
      case 'recover': {
        state.actionT -= dt
        state.wantYaw = toPlayerYaw
        if (state.actionT <= 0) chooseFirePos(state)
        break
      }
    }
  }
  const yawDiff = wrapAngle(state.wantYaw - state.yaw)
  const turnAccel =
    clamp(yawDiff * 6, -HOUND_TUNING.turnRate, HOUND_TUNING.turnRate) * (lunging ? 2 : 1)
  state.yawRate += (turnAccel - state.yawRate) * (1 - Math.exp(-10 * dt))
  state.yaw += state.yawRate * dt
  const accel = state.maxSpeed > state.speed ? HOUND_TUNING.accel : -HOUND_TUNING.accel * 1.4
  state.prevSpeed = state.speed
  state.speed = lunging
    ? state.speed
    : clamp(state.speed + accel * dt, 0, Math.max(state.maxSpeed, 0))
  if (!lunging && accel < 0 && state.speed < state.maxSpeed) state.speed = state.maxSpeed
  const sinYaw = Math.sin(state.yaw)
  const cosYaw = Math.cos(state.yaw)
  // Soft separation from other hounds and from the player.
  for (const other of manager.list) {
    if (other === state || other.type !== 'hound' || !other.active) continue
    const dx = state.pos.x - other.pos.x
    const dz = state.pos.z - other.pos.z
    const dist = Math.hypot(dx, dz)
    if (dist < 1.7 && dist > 0.001) {
      const pushScale = ((1.7 - dist) * 2.2) / dist
      state.push.x += dx * pushScale * dt * 6
      state.push.z += dz * pushScale * dt * 6
    }
  }
  if (player && !lunging && playerDist < 1.25 && playerDist > 0.001) {
    const pushScale = ((1.25 - playerDist) * 3) / playerDist
    state.push.x += (state.pos.x - player.pos.x) * pushScale * dt * 6
    state.push.z += (state.pos.z - player.pos.z) * pushScale * dt * 6
  }
  const pushDecay = Math.exp(-5 * dt)
  state.push.x *= pushDecay
  state.push.z *= pushDecay
  let nextX = state.pos.x + (sinYaw * state.speed + state.push.x) * dt
  let nextZ = state.pos.z + (cosYaw * state.speed + state.push.z) * dt
  const nav = physics.nav
  state.feelT -= dt
  if (state.feelT <= 0 && state.speed > 0.3) {
    state.feelT = 0.12
    const probeOrigin = state.scratchPoint
    probeOrigin.x = state.pos.x
    probeOrigin.y = state.pos.y + 0.55
    probeOrigin.z = state.pos.z
    const probeDir = state.scratchDirB
    probeDir.x = sinYaw
    probeDir.y = 0
    probeDir.z = cosYaw
    const probeHit = physics.raycast(probeOrigin, probeDir, 0.75 + state.speed * 0.12)
    state.blocked = !!probeHit
  } else if (state.speed <= 0.3) {
    state.blocked = false
  }
  if (
    !nav.isWalkable(nextX, nextZ) ||
    (state.blocked && !lunging) ||
    (state.blocked && lunging && state.actionT < 0.3)
  ) {
    // Slide along the walkable axis, or push back and turn away when blocked.
    if (state.blocked) {
      nextX = state.pos.x + state.push.x * dt
      nextZ = state.pos.z + state.push.z * dt
      state.yawRate += (state.phase > 3.14 ? 1 : -1) * 4 * dt
    } else if (nav.isWalkable(nextX, state.pos.z)) {
      nextZ = state.pos.z
    } else if (nav.isWalkable(state.pos.x, nextZ)) {
      nextX = state.pos.x
    } else {
      nextX = state.pos.x
      nextZ = state.pos.z
    }
    state.speed *= 0.6
    state.stuckT += dt
    if (state.stuckT > 0.5) {
      state.stuckT = 0
      state.planT = 0
      if (state.mode === 'engage' && state.action === 'move') chooseFirePos(state)
      else if (state.mode === 'patrol') state.hasGoal = false
    }
  }
  state.pos.x = nextX
  state.pos.z = nextZ
  state.pos.y +=
    (physics.groundHeight(nextX, nextZ, state.pos.y + 0.6) - state.pos.y) *
    (1 - Math.exp(-12 * dt))
  updateHoundWalk(state, dt)
  state.crouch += (crouchTarget - state.crouch) * (1 - Math.exp(-12 * dt))
  const aimCosYaw = Math.cos(state.yaw)
  const aimSinYaw = Math.sin(state.yaw)
  let turretYawTarget = 0
  let turretPitchTarget = 0
  let headYawTarget = 0
  let headPitchTarget = 0.05
  const bodyHeight = state.pos.y + HOUND_MODEL.stand + state.bobSpring.x - state.crouch
  if (aimPos) {
    const dx = aimPos.x - state.pos.x
    const dz = aimPos.z - state.pos.z
    const dy = aimPos.y + 1 - (bodyHeight + 0.25)
    turretYawTarget = Math.atan2(dx * aimCosYaw - dz * aimSinYaw, dx * aimSinYaw + dz * aimCosYaw)
    turretPitchTarget = clamp(
      Math.atan2(-dy, Math.hypot(dx, dz)),
      -0.9,
      0.35
    )
  } else {
    state.scan += dt * 0.5
    turretYawTarget = Math.sin(state.scan * 0.9 + state.phase) * 1.1
  }
  if (focusPos) {
    const dx = focusPos.x - state.pos.x
    const dz = focusPos.z - state.pos.z
    const dy = focusPos.y + 1.2 - (bodyHeight + 0.2)
    headYawTarget = clamp(
      Math.atan2(dx * aimCosYaw - dz * aimSinYaw, dx * aimSinYaw + dz * aimCosYaw),
      -1.2,
      1.2
    )
    headPitchTarget = clamp(Math.atan2(-dy, Math.hypot(dx, dz)), -0.6, 0.5)
  } else {
    headYawTarget =
      Math.sin(time * 0.7 + state.phase) * 0.5 + clamp(state.yawRate * 0.25, -0.6, 0.6)
  }
  const turnStep = clamp(4.5 * dt, 0, 1)
  state.turretYaw += clamp(wrapAngle(turretYawTarget - state.turretYaw), -turnStep, turnStep)
  state.turretPitch += (turretPitchTarget - state.turretPitch) * (1 - Math.exp(-10 * dt))
  const headBlend = 1 - Math.exp(-7 * dt)
  state.headYaw += (headYawTarget - state.headYaw) * headBlend
  state.headPitch += (headPitchTarget - state.headPitch) * headBlend
  updateHoundPose(state, dt)
  const beaconPhase =
    (time * (state.mode === 'patrol' ? 0.8 : 2.2) + state.phase) % 1
  state.anim.beaconScale.value =
    beaconPhase < 0.12 || (beaconPhase > 0.22 && beaconPhase < 0.3) ? 1 : 1e-4
  const lensTarget = state.mode === 'engage' ? LENS_ENGAGE : LENS_IDLE
  const flareGain = 1 + state.flare * 3.5
  const lensBlend = 1 - Math.exp(-8 * dt)
  for (let channel = 0; channel < 3; channel++)
    state.lensColor[channel] += (lensTarget[channel] - state.lensColor[channel]) * lensBlend
  state.lensEmissive[0] = state.lensColor[0] * flareGain
  state.lensEmissive[1] = state.lensColor[1] * flareGain
  state.lensEmissive[2] = state.lensColor[2] * flareGain
  state.flare = Math.max(0, state.flare - dt * 2)
  if (state.hp < HOUND_TUNING.hp * HOUND_TUNING.smokeBelow) {
    state.smokeT -= dt
    if (state.smokeT <= 0) {
      state.smokeT = 0.2
      const smokePos = state.scratchPos
      smokePos.x = state.pos.x - sinYaw * 0.3
      smokePos.y = bodyHeight + 0.2
      smokePos.z = state.pos.z - cosYaw * 0.3
      hooks?.onSmoke?.(state, smokePos, { size: 0.35, life: 1.3, color: 2303272, rise: 0.9 })
      if (rng() < 0.2) hooks?.onSparks?.(state, smokePos, UP, 3)
    }
  }
}

function updateHoundWalk(state: HoundState, dt: number): void {
  const physics = state.manager.physics
  const hooks = state.hooks
  const velX = Math.sin(state.yaw) * state.speed + state.push.x
  const velZ = Math.cos(state.yaw) * state.speed + state.push.z
  const moving = state.speed > 0.15 || Math.abs(state.yawRate) > 0.25
  if (state.swingPair < 0) {
    state.idleT = moving ? 0 : state.idleT + dt
    const travel = state.speed + Math.abs(state.yawRate) * 0.5
    const lead = clamp(0.27 - travel * 0.026, 0.14, 0.27)
    let bestPair = -1
    let bestReach = 0
    // Pick the diagonal leg pair whose feet are furthest from their rest targets.
    for (let pairIndex = 0; pairIndex < 2; pairIndex++) {
      let reach = 0
      for (const leg of PAIRS[pairIndex]) {
        footTarget(
          state.scratchPos,
          leg,
          state.pos.x + velX * lead,
          state.pos.z + velZ * lead,
          state.yaw + state.yawRate * lead
        )
        const footReach = Math.hypot(
          state.scratchPos.x - state.feet[leg].cur.x,
          state.scratchPos.z - state.feet[leg].cur.z
        )
        if (footReach > reach) reach = footReach
      }
      // Favour alternating across pairs to keep the gait natural.
      if (pairIndex !== state.lastPair) reach *= 1.25
      if (reach > bestReach) {
        bestReach = reach
        bestPair = pairIndex
      }
    }
    const threshold = moving ? 0.09 : state.idleT > 0.25 ? 0.035 : 1e9
    if (bestPair >= 0 && bestReach > threshold) {
      state.swingPair = bestPair
      state.swingT = 0
      state.swingDur = lead
      state.lift = 0.065 + Math.min(0.09, travel * 0.02)
      for (const leg of PAIRS[bestPair]) {
        const foot = state.feet[leg]
        foot.from.x = foot.cur.x
        foot.from.y = foot.cur.y
        foot.from.z = foot.cur.z
        footTarget(
          foot.to,
          leg,
          state.pos.x + velX * lead * 1.5,
          state.pos.z + velZ * lead * 1.5,
          state.yaw + state.yawRate * lead * 1.5
        )
        foot.to.y = physics.groundHeight(foot.to.x, foot.to.z, state.pos.y + 0.6)
      }
    }
  } else {
    state.swingT += dt / state.swingDur
    const progress = state.swingT >= 1 ? 1 : state.swingT
    const eased = progress * progress * (3 - 2 * progress)
    for (const leg of PAIRS[state.swingPair]) {
      const foot = state.feet[leg]
      foot.cur.x = foot.from.x + (foot.to.x - foot.from.x) * eased
      foot.cur.y =
        foot.from.y + (foot.to.y - foot.from.y) * eased + Math.sin(Math.PI * progress) * state.lift
      foot.cur.z = foot.from.z + (foot.to.z - foot.from.z) * eased
    }
    if (state.swingT >= 1) {
      const frontFoot = state.feet[PAIRS[state.swingPair][0]]
      hooks?.onStep?.(state, frontFoot.cur, 'hound', state.speed)
      state.bobSpring.v -= 0.12 + state.speed * 0.03
      state.lastPair = state.swingPair
      state.swingPair = -1
    }
  }
}

function updateHoundPose(state: HoundState, dt: number): void {
  const cosYaw = Math.cos(state.yaw)
  const sinYaw = Math.sin(state.yaw)
  const frontHeight = (state.feet[0].cur.y + state.feet[1].cur.y) * 0.5
  const rearHeight = (state.feet[2].cur.y + state.feet[3].cur.y) * 0.5
  const leftHeight = (state.feet[0].cur.y + state.feet[2].cur.y) * 0.5
  const rightHeight = (state.feet[1].cur.y + state.feet[3].cur.y) * 0.5
  const avgFootLift = (frontHeight + rearHeight) * 0.5 - state.pos.y
  const accel = dt > 0 ? (state.speed - state.prevSpeed) / dt : 0
  // Body pitch follows the front/rear foot height difference and acceleration.
  let pitchTarget =
    Math.atan2(rearHeight - frontHeight, 0.8) * 0.6 + clamp(accel * 0.006, -0.07, 0.07)
  let rollTarget =
    Math.atan2(leftHeight - rightHeight, 0.55) * 0.6 +
    clamp(state.yawRate * state.speed * 0.02, -0.12, 0.12)
  let liftTarget = avgFootLift * 0.45 - Math.min(0.05, state.speed * 0.011)
  if (!state.alive) {
    pitchTarget = state.diePitch
    rollTarget = state.dieRoll
    liftTarget = 0
  }
  if (state.alive) {
    springStep(state.bobSpring, liftTarget, 160, 17, dt)
    springStep(state.pitchSpring, pitchTarget, 130, 15, dt)
    springStep(state.rollSpring, rollTarget, 130, 15, dt)
    springStep(state.swaySpring, 0, 110, 13, dt)
  }
  const bob = state.alive ? Math.sin(state.t * 1.7 + state.phase) * 0.004 : 0
  const bodySway = state.swaySpring.x
  const bodyY = HOUND_MODEL.stand + state.bobSpring.x - state.crouch + bob
  const pitch = state.pitchSpring.x
  const roll = state.rollSpring.x
  state.anim.rootYaw.value = state.yaw
  state.anim.rootX.value = state.pos.x
  state.anim.rootY.value = state.pos.y
  state.anim.rootZ.value = state.pos.z
  state.anim.bodyX.value = bodySway
  state.anim.bodyY.value = bodyY
  state.anim.bodyZ.value = 0
  state.anim.bodyPitch.value = pitch
  state.anim.bodyRoll.value = roll
  state.anim.turretYaw.value = state.turretYaw
  state.anim.gunPitch.value = state.turretPitch - pitch * 0.5
  state.anim.headPitch.value = state.headPitch
  state.anim.headYaw.value = state.headYaw
  springStep(state.antennaSpring, clamp(-accel * 0.03 - pitch, -0.6, 0.6), 60, 5, dt)
  springStep(
    state.antennaRollSpring,
    clamp(state.yawRate * 0.12 - roll, -0.6, 0.6),
    60,
    5,
    dt
  )
  state.anim.antennaPitch.value = state.antennaSpring.x
  state.anim.antennaRoll.value = state.antennaRollSpring.x
  const cosPitch = Math.cos(pitch)
  const sinPitch = Math.sin(pitch)
  const cosRoll = Math.cos(roll)
  const sinRoll = Math.sin(roll)
  for (let leg = 0; leg < 4; leg++) {
    const footPos = state.feet[leg].cur
    const footDx = footPos.x - state.pos.x
    const footDy = footPos.y + HOUND_MODEL.footR * 0.6 - state.pos.y
    const footDz = footPos.z - state.pos.z
    // Foot position in body space (yaw, sway, pitch, then roll).
    const legX = footDx * cosYaw - footDz * sinYaw - bodySway
    const legY = footDy - bodyY
    const legZ = footDx * sinYaw + footDz * cosYaw
    const pitchedY = legY * cosPitch + legZ * sinPitch
    const pitchedZ = -legY * sinPitch + legZ * cosPitch
    const rolledX = legX * cosRoll + pitchedY * sinRoll
    const rolledY = -legX * sinRoll + pitchedY * cosRoll
    solveLegIK(
      state.legIK,
      rolledX - HOUND_MODEL.side[leg] * HOUND_MODEL.hipX,
      rolledY - HOUND_MODEL.hipY,
      pitchedZ - HOUND_MODEL.fore[leg] * HOUND_MODEL.hipZ,
      HOUND_MODEL.side[leg],
      HOUND_MODEL.hipOffset,
      HOUND_MODEL.thighLength,
      HOUND_MODEL.shinLength - HOUND_MODEL.footR * 0.6
    )
    state.anim.legs[leg].abdZ.value = state.legIK.abd
    state.anim.legs[leg].thighX.value = state.legIK.hip
    state.anim.legs[leg].shinX.value = state.legIK.knee
  }
  computeHeadWorldPos(state, state.headPos)
}

function updateHoundDead(state: HoundState, dt: number): void {
  const manager = state.manager
  const rng = manager.rng
  const hooks = state.hooks
  if (state.sink > 0) {
    state.sink += dt
    state.pos.y -= 0.22 * dt
    state.anim.rootY.value = state.pos.y
    if (state.sink > 3.2) manager.retire?.(state)
    return
  }
  state.dieT += dt
  const dieT = state.dieT
  if (dieT < 2.2) {
    const restY = 0.215 - HOUND_MODEL.stand
    state.vy -= 9.8 * dt * (dieT < 0.12 ? 0.3 : 1)
    state.bobSpring.x += state.vy * dt
    if (state.bobSpring.x < restY) {
      state.bobSpring.x = restY
      if (state.vy < -1.2) {
        hooks?.onStep?.(state, state.pos, 'hound', 5, true)
        hooks?.onDust?.(state, state.pos, UP)
      }
      state.vy = -state.vy * 0.22
    }
    springStep(state.pitchSpring, state.diePitch, 60, 9, dt)
    springStep(state.rollSpring, state.dieRoll, 60, 9, dt)
    springStep(state.swaySpring, 0, 40, 8, dt)
    const slideDecay = Math.exp(-3.2 * dt)
    for (let leg = 0; leg < 4; leg++) {
      const foot = state.feet[leg]
      foot.cur.x += foot.slide.x * (1 - slideDecay)
      foot.cur.z += foot.slide.z * (1 - slideDecay)
      foot.slide.x *= slideDecay
      foot.slide.y *= slideDecay
      foot.slide.z *= slideDecay
    }
    state.pos.x += Math.sin(state.yaw) * state.speed * dt
    state.pos.z += Math.cos(state.yaw) * state.speed * dt
    state.speed *= Math.exp(-5 * dt)
    state.headPitch += (0.55 - state.headPitch) * (1 - Math.exp(-5 * dt))
    state.headYaw += (state.dieRoll - state.headYaw) * (1 - Math.exp(-3 * dt))
    state.turretPitch += (0.3 - state.turretPitch) * (1 - Math.exp(-4 * dt))
    // Flickering lens while the power drains.
    const lensPulse =
      dieT < 1.2 ? (Math.sin(dieT * 60) > 0.2 ? 1 - dieT / 1.2 : 0.05) : 0.02
    state.lensEmissive[0] = 6 * lensPulse + 0.05
    state.lensEmissive[1] = 0.6 * lensPulse + 0.01
    state.lensEmissive[2] = 0.2 * lensPulse
    updateHoundPose(state, dt)
  }
  if (dieT < 6.5) {
    state.smokeT -= dt
    if (state.smokeT <= 0) {
      state.smokeT = dieT < 2 ? 0.09 : 0.2
      const smokePos = state.scratchPos
      smokePos.x = state.pos.x + (rng() - 0.5) * 0.4
      smokePos.y = state.pos.y + 0.42
      smokePos.z = state.pos.z + (rng() - 0.5) * 0.4
      hooks?.onSmoke?.(state, smokePos, {
        size: 0.5 + rng() * 0.3,
        life: 1.8,
        color: 1513499,
        rise: 1.1,
      })
      if (dieT < 4 && rng() < 0.55) {
        const sparkDir = state.scratchDir
        sparkDir.x = rng() - 0.5
        sparkDir.y = 1
        sparkDir.z = rng() - 0.5
        normalize(sparkDir)
        hooks?.onSparks?.(state, smokePos, sparkDir, dieT < 1 ? 8 : 3)
      }
      if (dieT < 3.5 && rng() < 0.4) {
        hooks?.onSmoke?.(state, smokePos, { size: 0.22, life: 0.45, color: 16742946, rise: 1.6 })
      }
    }
  } else if (!state.wreck) {
    state.wreck = true
  }
}

/** Declarative rig view for one hound, bound to its animation signals. */
export const Hound = com(
  (props: { state: HoundState }): Mountable<GfxNode> => {
    const state = props.state
    const rig = getHoundRig()
    const anim = state.anim
    const lensSpec = state.lensSpec
    const bodyParts = rig.partsByBone['body'] ?? []
    const neckParts = rig.partsByBone['neck'] ?? []
    const headParts = rig.partsByBone['head'] ?? []
    const turretParts = rig.partsByBone['turret'] ?? []
    const gunParts = rig.partsByBone['gun'] ?? []
    const antennaParts = rig.partsByBone['antenna'] ?? []
    const beaconParts = rig.partsByBone['beacon'] ?? []
    const legParts = HOUND_MODEL.legs.map((legName) => ({
      abd: rig.partsByBone['abd' + legName] ?? [],
      thigh: rig.partsByBone['thigh' + legName] ?? [],
      shin: rig.partsByBone['shin' + legName] ?? [],
    }))
    const legs = HOUND_MODEL.legs
    const side = HOUND_MODEL.side
    const fore = HOUND_MODEL.fore
    const hipX = HOUND_MODEL.hipX
    const hipY = HOUND_MODEL.hipY
    const hipZ = HOUND_MODEL.hipZ
    const hipOffset = HOUND_MODEL.hipOffset
    const thighLength = HOUND_MODEL.thighLength
    const hullLabel = label('H-' + String(state.labelIndex + 3).padStart(2, '0'), {
      color: 'black',
      font: 'stencil',
      distress: 0.3,
    })
    const labelW = 0.2
    const labelH = Math.min(0.085, labelW / (hullLabel.aspect || 3))
    return (
      <group
        visible={state.visible.value}
        x={anim.rootX.value}
        y={anim.rootY.value}
        z={anim.rootZ.value}
        rotationY={anim.rootYaw.value}
      >
        <group
          x={anim.bodyX.value}
          y={anim.bodyY.value}
          z={anim.bodyZ.value}
          rotationX={anim.bodyPitch.value}
          rotationZ={anim.bodyRoll.value}
        >
          {bodyParts.map((part) => (
            <PartView part={part} lensSpec={lensSpec} />
          ))}
          <Decal
            decal={hullLabel}
            width={labelW}
            height={labelH}
            x={0.1675}
            y={0.03}
            z={-0.085}
            rotationY={Math.PI / 2}
          />
          <Decal
            decal={hullLabel}
            width={labelW}
            height={labelH}
            x={-0.1675}
            y={0.03}
            z={-0.085}
            rotationY={-Math.PI / 2}
          />
          <group x={0} y={0.06} z={0.49}>
            {neckParts.map((part) => (
              <PartView part={part} lensSpec={lensSpec} />
            ))}
            <group
              x={0}
              y={0.13}
              z={0.12}
              rotationX={anim.headPitch.value}
              rotationY={anim.headYaw.value}
            >
              {headParts.map((part) => (
                <PartView part={part} lensSpec={lensSpec} />
              ))}
            </group>
          </group>
          <group x={0} y={0.152} z={-0.03} rotationY={anim.turretYaw.value}>
            {turretParts.map((part) => (
              <PartView part={part} lensSpec={lensSpec} />
            ))}
            <group x={0} y={0.095} z={0.02} rotationX={anim.gunPitch.value}>
              {gunParts.map((part) => (
                <PartView part={part} lensSpec={lensSpec} />
              ))}
            </group>
          </group>
          <group
            x={-0.105}
            y={0.15}
            z={-0.46}
            rotationX={anim.antennaPitch.value}
            rotationZ={anim.antennaRoll.value}
          >
            {antennaParts.map((part) => (
              <PartView part={part} lensSpec={lensSpec} />
            ))}
          </group>
          <group x={0.105} y={0.2} z={-0.455} scaleX={anim.beaconScale.value} scaleY={anim.beaconScale.value} scaleZ={anim.beaconScale.value}>
            {beaconParts.map((part) => (
              <PartView part={part} lensSpec={lensSpec} />
            ))}
          </group>
          {legs.map((_, leg) => (
            <group x={side[leg] * hipX} y={hipY} z={fore[leg] * hipZ}>
              <group rotationZ={anim.legs[leg].abdZ.value}>
                {legParts[leg].abd.map((part) => (
                  <PartView part={part} lensSpec={lensSpec} />
                ))}
                <group x={side[leg] * hipOffset} y={0} z={0} rotationX={anim.legs[leg].thighX.value}>
                  {legParts[leg].thigh.map((part) => (
                    <PartView part={part} lensSpec={lensSpec} />
                  ))}
                  <group x={0} y={-thighLength} z={0} rotationX={anim.legs[leg].shinX.value}>
                    {legParts[leg].shin.map((part) => (
                      <PartView part={part} lensSpec={lensSpec} />
                    ))}
                  </group>
                </group>
              </group>
            </group>
          ))}
        </group>
      </group>
    )
  }
)
