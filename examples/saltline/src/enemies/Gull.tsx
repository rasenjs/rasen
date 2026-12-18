/**
 * Gull — the flying rotor drone (the original's `createWalker` in
 * `src/enemies/walker.js`). The model is the original's `createDroneModel`.
 */

import { com, type Mountable } from '@rasenjs/core'
import type { GfxNode } from '@rasenjs/gfx'
import { ref, type SignalRef } from '@rasenjs/reactive-signals'
import { clamp } from '../tools/math.ts'
import { label } from '../materials/index.ts'
import { Decal } from '../materials/decal-surface.tsx'
import { RotorDisc, SearchlightCone } from './effects.tsx'
import { GULL_MODEL, getGullConeGeometry, getGullDiscGeometry, getGullRig } from './models.ts'
import { dist, normalize, rotateY, wrapAngle } from './math.ts'
import { createLensMaterial, PartView } from './rig.tsx'
import type { EnemyManager } from './manager.ts'
import type { EnemyHooks, EnemyStateBase, Vec3 } from './types'

/** Combat, flight and perception tuning for the gull drone. */
export const GULL_TUNING = {
  hp: 45,
  boltDamage: 7,
  boltSpeed: 70,
  burst: 3,
  burstGap: 0.12,
  telegraph: 0.55,
  cooldown: [1.9, 3.3] as const,
  rangeMin: 12,
  rangeMax: 25,
  altMin: 4,
  altMax: 8,
  maxSpeed: 8,
  patrolSpeed: 3,
  accel: 11,
  spreadFar: 0.065,
  spreadNear: 0.018,
  fireRange: 42,
  explodeRadius: 3,
  explodeDamage: 30,
}

const LENS_IDLE: [number, number, number] = [8, 4, 0.7]
const LENS_ENGAGE: [number, number, number] = [14, 1, 0.35]
const UP: Vec3 = { x: 0, y: 1, z: 0 }
const DOWN: Vec3 = { x: 0, y: -1, z: 0 }

/** Reactive animation bindings driven by the gull model rig. */
export interface GullAnim {
  rootX: SignalRef<number>
  rootY: SignalRef<number>
  rootZ: SignalRef<number>
  rootYaw: SignalRef<number>
  rootPitch: SignalRef<number>
  rootRoll: SignalRef<number>
  bodyY: SignalRef<number>
  rotor: SignalRef<number>[]
  rotorScale: SignalRef<number>[]
  strobeR: SignalRef<number>
  strobeG: SignalRef<number>
  strobeW: SignalRef<number>
  gimbalYaw: SignalRef<number>
  ballPitch: SignalRef<number>
  gunPitch: SignalRef<number>
  lampScale: SignalRef<number>
}

/** Runtime state of one gull (rotor drone) enemy instance. */
export interface GullState extends EnemyStateBase {
  kind: 'gull'
  type: 'gull'
  anim: GullAnim
  pitch: number
  roll: number
  orbitAngle: number
  orbitDir: number
  orbitRadius: number
  altitude: number
  hoverFixed: boolean
  patrolRadius: number
  phase: number
  ceiling: number
  ceilingT: number
  flipT: number
  avoid: Vec3
  attack: 'idle' | 'tele' | 'burst'
  attackT: number
  cool: number
  shots: number
  smokeT: number
  feeler: number
  flare: number
  lensColor: [number, number, number]
  dieT: number
  spin: number
  lostRotor: number
  gimbalYaw: number
  gimbalPitch: number
  sweep: number
  throttle: number
  lead: number
  scratchAccel: Vec3
  scratchDir: Vec3
  scratchAim: Vec3
  scratchToTarget: Vec3
}

/** Optional overrides passed to {@link activateGull}. */
export interface GullSpawnOptions {
  passive?: boolean
  hover?: number
  patrolRadius?: number
  yaw?: number
  state?: 'alert' | 'patrol'
  target?: Vec3
}

/** Allocate a pooled gull state bound to `manager`. */
export function createGullState(manager: EnemyManager, hooks?: EnemyHooks): GullState {
  const lensSpec = createLensMaterial()
  const lensEmissive: [number, number, number] = [LENS_IDLE[0], LENS_IDLE[1], LENS_IDLE[2]]
  lensSpec.emissive = lensEmissive
  const visible = ref(false)
  const anim: GullAnim = {
    rootX: ref(0),
    rootY: ref(0),
    rootZ: ref(0),
    rootYaw: ref(0),
    rootPitch: ref(0),
    rootRoll: ref(0),
    bodyY: ref(0),
    rotor: [ref(0), ref(0), ref(0), ref(0)],
    rotorScale: [ref(1), ref(1), ref(1), ref(1)],
    strobeR: ref(1),
    strobeG: ref(1),
    strobeW: ref(1),
    gimbalYaw: ref(0),
    ballPitch: ref(0),
    gunPitch: ref(0),
    lampScale: ref(1),
  }
  return {
    kind: 'gull',
    type: 'gull',
    id: 0,
    labelIndex: 0,
    active: false,
    alive: false,
    hp: GULL_TUNING.hp,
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
    pitch: 0,
    roll: 0,
    orbitAngle: 0,
    orbitDir: 1,
    orbitRadius: 16,
    altitude: 6,
    hoverFixed: false,
    patrolRadius: 4,
    phase: 0,
    ceiling: 1e9,
    ceilingT: 0,
    flipT: 0,
    avoid: { x: 0, y: 0, z: 0 },
    attack: 'idle',
    attackT: 0,
    cool: 1,
    shots: 0,
    smokeT: 0,
    feeler: 0,
    flare: 0,
    lensColor: [LENS_IDLE[0], LENS_IDLE[1], LENS_IDLE[2]],
    dieT: 0,
    spin: 0,
    lostRotor: -1,
    gimbalYaw: 0,
    gimbalPitch: 0,
    sweep: 0,
    throttle: 1,
    lead: 0,
    scratchAccel: { x: 0, y: 0, z: 0 },
    scratchDir: { x: 0, y: 0, z: 0 },
    scratchAim: { x: 0, y: 0, z: 0 },
    scratchToTarget: { x: 0, y: 0, z: 0 },
  }
}

/** Place `state` at `pos` and reset it for a fresh life. */
export function activateGull(
  state: GullState,
  pos: Vec3,
  options: GullSpawnOptions = {}
): void {
  const rng = state.manager.rng
  state.active = true
  state.alive = true
  state.hp = GULL_TUNING.hp
  state.passive = !!options.passive
  state.pos.x = pos.x
  state.pos.y = pos.y
  state.pos.z = pos.z
  state.home.x = pos.x
  state.home.y = pos.y
  state.home.z = pos.z
  state.vel.x = 0
  state.vel.y = 0
  state.vel.z = 0
  state.yaw = options.yaw ?? rng() * 6.283
  state.pitch = 0
  state.roll = 0
  state.mode = options.state === 'alert' ? 'investigate' : 'patrol'
  state.modeT = 8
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
  state.orbitDir = rng() < 0.5 ? 1 : -1
  state.orbitRadius =
    GULL_TUNING.rangeMin + 2 + rng() * (GULL_TUNING.rangeMax - GULL_TUNING.rangeMin - 5)
  state.altitude =
    options.hover ??
    GULL_TUNING.altMin + 0.8 + rng() * (GULL_TUNING.altMax - GULL_TUNING.altMin - 1.6)
  state.hoverFixed = options.hover != null
  state.patrolRadius = options.patrolRadius ?? 4 + rng() * 5
  state.phase = rng() * 6.283
  state.orbitAngle = rng() * 6.283
  state.ceiling = 1e9
  state.flipT = 3 + rng() * 4
  state.attack = 'idle'
  state.cool = 1 + rng() * 1.5
  state.dieT = 0
  state.spin = 0
  state.lostRotor = -1
  state.flare = 0
  state.throttle = 1
  for (let i = 0; i < 4; i++) state.anim.rotorScale[i].value = 1
  state.anim.lampScale.value = 1
  state.anim.strobeR.value = 1
  state.anim.strobeG.value = 1
  state.anim.strobeW.value = 1
  state.anim.rootPitch.value = 0
  state.anim.rootRoll.value = 0
  state.anim.rootYaw.value = state.yaw
  state.anim.rootX.value = state.pos.x
  state.anim.rootY.value = state.pos.y
  state.anim.rootZ.value = state.pos.z
  state.anim.bodyY.value = 0
  state.anim.gimbalYaw.value = 0
  state.anim.ballPitch.value = 0
  state.anim.gunPitch.value = 0
  state.visible.value = true
  state.lensColor[0] = LENS_IDLE[0]
  state.lensColor[1] = LENS_IDLE[1]
  state.lensColor[2] = LENS_IDLE[2]
  state.lensEmissive[0] = LENS_IDLE[0]
  state.lensEmissive[1] = LENS_IDLE[1]
  state.lensEmissive[2] = LENS_IDLE[2]
  ;(state.hooks ?? state.manager.hooks)?.onSpawn?.(state)
}

/** Hide the gull and release its firing token. */
export function deactivateGull(state: GullState): void {
  state.active = false
  state.alive = false
  state.visible.value = false
  state.manager.releaseToken(state)
}

/** Apply damage and knockback; returns true when this hit kills the gull. */
export function damageGull(
  state: GullState,
  amount: number,
  point?: Vec3,
  dir?: Vec3,
  part?: string
): boolean {
  if (!state.alive) return false
  state.hp -= amount
  state.hooks?.onHit?.(state, point ?? state.pos, part ?? 'body')
  if (dir) {
    const impulse = Math.min(3, amount * 0.09)
    state.vel.x += dir.x * impulse
    state.vel.y += dir.y * impulse
    state.vel.z += dir.z * impulse
    state.roll += (state.manager.rng() - 0.5) * 0.5
    state.pitch += (state.manager.rng() - 0.5) * 0.4
  }
  state.manager.provoke(state)
  if (state.hp <= 0) {
    killGull(state, dir)
    return true
  }
  return false
}

/** Switch the gull to its death spin and notify hooks. */
export function killGull(state: GullState, dir?: Vec3): void {
  if (!state.alive) return
  const rng = state.manager.rng
  state.alive = false
  state.manager.releaseToken(state)
  state.dieT = 0
  state.lostRotor = Math.floor(rng() * 4)
  state.anim.rotorScale[state.lostRotor].value = 1e-4
  const rotor = GULL_MODEL.rotors[state.lostRotor]
  const sparkPos = state.scratchAim
  sparkPos.x = rotor[0]
  sparkPos.y = 0.05
  sparkPos.z = rotor[2]
  rotateY(sparkPos, state.yaw)
  sparkPos.x += state.pos.x
  sparkPos.y += state.pos.y
  sparkPos.z += state.pos.z
  state.hooks?.onSparks?.(state, sparkPos, UP, 14)
  state.hooks?.onDebris?.(state, sparkPos, { count: 3 })
  state.hooks?.onSmoke?.(state, sparkPos, { size: 0.5, life: 1 })
  state.spin = (rng() < 0.5 ? -1 : 1) * (5 + rng() * 3)
  state.vel.y += 1.5
  if (dir) {
    state.vel.x += dir.x * 2.5
    state.vel.y += dir.y * 2.5
    state.vel.z += dir.z * 2.5
  }
  state.anim.lampScale.value = 1e-4
  state.anim.strobeR.value = 1e-4
  state.anim.strobeG.value = 1e-4
  state.anim.strobeW.value = 1e-4
  state.lensEmissive[0] = 0.3
  state.lensEmissive[1] = 0.05
  state.lensEmissive[2] = 0.02
  state.hooks?.onKilled?.(state, state.pos, 'gull')
}

/** Advance the gull by `dt` seconds (alive or dead). */
export function updateGull(state: GullState, dt: number): void {
  if (state.alive) updateGullAlive(state, dt)
  else updateGullDead(state, dt)
}

function updateGullAlive(state: GullState, dt: number): void {
  const manager = state.manager
  const player = manager.player
  const time = state.t
  const rng = manager.rng
  const physics = manager.physics
  const hooks = state.hooks

  state.fwd.x = Math.sin(state.yaw)
  state.fwd.y = 0
  state.fwd.z = Math.cos(state.yaw)
  const sinYaw = Math.sin(state.yaw)
  const cosYaw = Math.cos(state.yaw)
  state.sensor.x = state.pos.x + 0.27 * sinYaw
  state.sensor.y = state.pos.y - 0.17
  state.sensor.z = state.pos.z + 0.27 * cosYaw
  manager.think(state, dt, 0.4)

  const engaged = state.mode === 'engage'
  const damaged = state.hp < GULL_TUNING.hp * 0.5
  let maxSpeed = GULL_TUNING.patrolSpeed
  let targetX = 0
  let targetY = 0
  let targetZ = 0
  if (engaged && player) {
    maxSpeed = GULL_TUNING.maxSpeed
    const attacking = state.attack !== 'idle'
    state.flipT -= dt
    if (state.flipT <= 0) {
      state.flipT = 3 + rng() * 5
      if (rng() < 0.6) state.orbitDir = -state.orbitDir
      state.orbitRadius = clamp(
        state.orbitRadius + (rng() - 0.5) * 6,
        GULL_TUNING.rangeMin + 1,
        GULL_TUNING.rangeMax - 2
      )
    }
    if (state.noSeeT > 1.5) {
      targetX = state.lastKnown.x
      targetZ = state.lastKnown.z
      targetY = state.lastKnown.y + state.altitude + 1
      state.orbitAngle = Math.atan2(
        state.pos.z - state.lastKnown.z,
        state.pos.x - state.lastKnown.x
      )
    } else {
      state.orbitAngle += ((state.orbitDir * (attacking ? 0.9 : 3.6)) / state.orbitRadius) * dt
      targetX = player.pos.x + Math.cos(state.orbitAngle) * state.orbitRadius
      targetZ = player.pos.z + Math.sin(state.orbitAngle) * state.orbitRadius
      targetY = player.pos.y + state.altitude
    }
  } else if (state.mode === 'investigate' || state.mode === 'search') {
    maxSpeed = 5.5
    state.orbitAngle += 0.5 * dt
    targetX = state.lastKnown.x + Math.cos(state.orbitAngle) * 4.5
    targetZ = state.lastKnown.z + Math.sin(state.orbitAngle) * 4.5
    targetY = state.lastKnown.y + Math.min(state.altitude, 5.5)
  } else {
    state.orbitAngle += 0.28 * dt * state.orbitDir
    targetX = state.home.x + Math.cos(state.orbitAngle) * state.patrolRadius
    targetZ = state.home.z + Math.sin(state.orbitAngle) * state.patrolRadius
    targetY = state.hoverFixed ? state.altitude : state.home.y
  }
  if (targetY > state.ceiling) targetY = state.ceiling
  if (!state.hoverFixed && targetY < 2.2) targetY = 2.2

  const accel = state.scratchAccel
  accel.x = (targetX - state.pos.x) * 2.2 - state.vel.x * 2.4
  accel.y = (targetY - state.pos.y) * 5 - state.vel.y * 3.6
  accel.z = (targetZ - state.pos.z) * 2.2 - state.vel.z * 2.4
  state.feeler = (state.feeler + 1) % 3
  const horizontalSpeed = Math.hypot(state.vel.x, state.vel.z)
  // Feeler 0: horizontal obstacle probe; 1: ground probe; 2: ceiling probe.
  if (state.feeler === 0 && horizontalSpeed > 0.6) {
    const dir = state.scratchDir
    dir.x = state.vel.x / horizontalSpeed
    dir.y = 0
    dir.z = state.vel.z / horizontalSpeed
    const probeLen = 2.2 + horizontalSpeed * 0.5
    const hit = physics.raycast(state.pos, dir, probeLen)
    if (hit) {
      const strength = 1 - hit.dist / probeLen
      state.avoid.x = hit.normal.x * 26 * strength
      state.avoid.y = hit.normal.y * 26 * strength + 9 * strength
      state.avoid.z = hit.normal.z * 26 * strength
      if (strength > 0.5) {
        state.orbitDir = -state.orbitDir
        state.flipT = 2.5
      }
    }
  } else if (state.feeler === 1) {
    const groundHit = physics.raycast(state.pos, DOWN, 2.4)
    if (groundHit && !state.hoverFixed) state.avoid.y += (2.4 - groundHit.dist) * 10
  } else if (state.feeler === 2) {
    state.ceilingT -= dt * 3
    if (state.ceilingT <= 0) {
      state.ceilingT = 0.35
      const ceilingHit = physics.raycast(state.pos, UP, 4)
      state.ceiling = ceilingHit ? state.pos.y + ceilingHit.dist - 1.3 : 1e9
    }
  }
  accel.x += state.avoid.x
  accel.y += state.avoid.y
  accel.z += state.avoid.z
  const avoidDecay = Math.exp(-6 * dt)
  state.avoid.x *= avoidDecay
  state.avoid.y *= avoidDecay
  state.avoid.z *= avoidDecay
  if (damaged) {
    accel.x += Math.sin(time * 7.3 + state.phase) * 5
    accel.z += Math.cos(time * 6.1 + state.phase) * 5
    accel.y += Math.sin(time * 9.7) * 3
  }
  const accelLen = Math.hypot(accel.x, accel.y, accel.z)
  if (accelLen > GULL_TUNING.accel) {
    const scale = GULL_TUNING.accel / accelLen
    accel.x *= scale
    accel.y *= scale
    accel.z *= scale
  }
  state.vel.x += accel.x * dt
  state.vel.y += accel.y * dt
  state.vel.z += accel.z * dt
  let speed = Math.hypot(state.vel.x, state.vel.y, state.vel.z)
  if (speed > maxSpeed) {
    const scale = maxSpeed / speed
    state.vel.x *= scale
    state.vel.y *= scale
    state.vel.z *= scale
    speed = maxSpeed
  }
  // Swept probe along each axis to bounce off nearby obstacles.
  for (let axis = 0; axis < 3; axis++) {
    const axisVel =
      axis === 0 ? state.vel.x : axis === 1 ? state.vel.y : state.vel.z
    if (Math.abs(axisVel) < 0.02) continue
    const sign = axisVel > 0 ? 1 : -1
    const margin = axis === 1 ? 0.35 : 0.62
    const dir = state.scratchDir
    dir.x = axis === 0 ? sign : 0
    dir.y = axis === 1 ? sign : 0
    dir.z = axis === 2 ? sign : 0
    const blocker = physics.raycast(state.pos, dir, Math.abs(axisVel) * dt + margin)
    if (blocker) {
      if (axis === 0) state.vel.x = -axisVel * 0.25
      else if (axis === 1) state.vel.y = -axisVel * 0.25
      else state.vel.z = -axisVel * 0.25
      if (axis === 0) state.avoid.x -= sign * 8
      else if (axis === 1) state.avoid.y -= sign * 8
      else state.avoid.z -= sign * 8
      if (blocker.dist < margin) {
        if (axis === 0) state.pos.x -= sign * (margin - blocker.dist)
        else if (axis === 1) state.pos.y -= sign * (margin - blocker.dist)
        else state.pos.z -= sign * (margin - blocker.dist)
      }
    }
  }
  state.pos.x += state.vel.x * dt
  state.pos.y += state.vel.y * dt
  state.pos.z += state.vel.z * dt
  if (!state.hoverFixed) {
    const groundY = physics.groundHeight(state.pos.x, state.pos.z, state.pos.y + 0.5) + 1.1
    if (state.pos.y < groundY) {
      state.pos.y = groundY
      if (state.vel.y < 0) state.vel.y = 0
    }
  }
  let targetYaw = state.yaw
  if ((engaged || state.mode === 'search' || state.mode === 'investigate') && player) {
    const lookTarget = engaged && state.noSeeT < 1.5 ? player.pos : state.lastKnown
    targetYaw = Math.atan2(lookTarget.x - state.pos.x, lookTarget.z - state.pos.z)
  } else if (horizontalSpeed > 0.4) {
    targetYaw = Math.atan2(state.vel.x, state.vel.z)
  }
  const yawError = wrapAngle(targetYaw - state.yaw)
  state.yaw += clamp(yawError, -3.2 * dt, 3.2 * dt)
  const aimCosYaw = Math.cos(state.yaw)
  const aimSinYaw = Math.sin(state.yaw)
  // Tilt the body into the acceleration (pitch forwards, roll sideways).
  const forwardAccel = accel.x * aimSinYaw + accel.z * aimCosYaw
  const sideAccel = accel.x * aimCosYaw - accel.z * aimSinYaw
  let pitchTarget = clamp(forwardAccel * 0.04, -0.42, 0.42)
  let rollTarget = clamp(-sideAccel * 0.04, -0.42, 0.42)
  if (damaged) {
    pitchTarget += Math.sin(time * 11 + state.phase) * 0.1
    rollTarget += Math.cos(time * 8.7 + state.phase * 2) * 0.13
  }
  const tiltBlend = 1 - Math.exp(-7 * dt)
  state.pitch += (pitchTarget - state.pitch) * tiltBlend
  state.roll += (rollTarget - state.roll) * tiltBlend
  state.anim.rootPitch.value = state.pitch
  state.anim.rootYaw.value = state.yaw
  state.anim.rootRoll.value = state.roll
  state.anim.rootX.value = state.pos.x
  state.anim.rootY.value = state.pos.y
  state.anim.rootZ.value = state.pos.z
  state.anim.bodyY.value =
    Math.sin(time * 2.1 + state.phase) * 0.045 +
    Math.sin(time * 3.7 + state.phase * 1.7) * 0.018
  state.throttle +=
    (1 + clamp(accel.y * 0.03, -0.25, 0.4) + horizontalSpeed * 0.02 - state.throttle) * tiltBlend
  const rotorStep = 41 * state.throttle * dt
  state.anim.rotor[0].value += rotorStep
  state.anim.rotor[1].value -= rotorStep * 1.03
  state.anim.rotor[2].value -= rotorStep * 0.98
  state.anim.rotor[3].value += rotorStep * 1.01
  const strobePhase = (time * 0.9 + state.phase * 0.1) % 1
  const strobeOn =
    strobePhase < 0.05 || (strobePhase > 0.13 && strobePhase < 0.18) ? 1 : 1e-4
  state.anim.strobeR.value = strobeOn
  state.anim.strobeG.value = strobeOn
  state.anim.strobeW.value = strobePhase > 0.5 && strobePhase < 0.56 ? 1 : 1e-4

  const aimPoint = state.scratchAim
  if (engaged && player) {
    aimPoint.x = player.pos.x
    aimPoint.y = player.pos.y + 1.1
    aimPoint.z = player.pos.z
  } else if (state.mode !== 'patrol') {
    state.sweep += dt
    aimPoint.x = state.lastKnown.x + Math.sin(state.sweep * 0.9) * 3
    aimPoint.y = state.lastKnown.y
    aimPoint.z = state.lastKnown.z + Math.cos(state.sweep * 0.7) * 3
  } else {
    state.sweep += dt
    const lookYaw = state.yaw + Math.sin(state.sweep * 0.5 + state.phase) * 0.9
    aimPoint.x = state.pos.x + Math.sin(lookYaw) * 5
    aimPoint.y = state.pos.y - (state.hoverFixed ? 1.6 : 5)
    aimPoint.z = state.pos.z + Math.cos(lookYaw) * 5
  }
  const toTarget = state.scratchToTarget
  toTarget.x = aimPoint.x - state.sensor.x
  toTarget.y = aimPoint.y - state.sensor.y
  toTarget.z = aimPoint.z - state.sensor.z
  const localX = toTarget.x * aimCosYaw - toTarget.z * aimSinYaw
  const localZ = toTarget.x * aimSinYaw + toTarget.z * aimCosYaw
  const localY = toTarget.y
  const gimbalYawTarget = Math.atan2(localX, localZ)
  const gimbalPitchTarget = clamp(
    Math.atan2(-localY, Math.hypot(localX, localZ)),
    -0.5,
    1.5
  )
  const gimbalBlend = 1 - Math.exp(-9 * dt)
  state.gimbalYaw += wrapAngle(gimbalYawTarget - state.gimbalYaw) * gimbalBlend
  state.gimbalPitch += (gimbalPitchTarget - state.gimbalPitch) * gimbalBlend
  state.anim.gimbalYaw.value = state.gimbalYaw
  state.anim.ballPitch.value = state.gimbalPitch - state.pitch
  state.anim.gunPitch.value = clamp(state.gimbalPitch, -0.2, 1.3) - state.pitch

  const lensTarget = engaged ? LENS_ENGAGE : LENS_IDLE
  const lensGain =
    1 + state.flare * 3.2 + (engaged ? 0 : Math.sin(time * 3 + state.phase) * 0.15)
  const lensBlend = 1 - Math.exp(-8 * dt)
  for (let channel = 0; channel < 3; channel++)
    state.lensColor[channel] += (lensTarget[channel] - state.lensColor[channel]) * lensBlend
  state.lensEmissive[0] = state.lensColor[0] * lensGain
  state.lensEmissive[1] = state.lensColor[1] * lensGain
  state.lensEmissive[2] = state.lensColor[2] * lensGain
  state.flare = Math.max(0, state.flare - dt * 1.5)
  state.muzzle.x = state.pos.x + 0.17 * aimSinYaw
  state.muzzle.y = state.pos.y - 0.12
  state.muzzle.z = state.pos.z + 0.17 * aimCosYaw
  state.cool -= dt

  if (state.attack === 'idle') {
    if (
      engaged &&
      state.los &&
      state.cool <= 0 &&
      player &&
      player.alive !== false &&
      Math.abs(yawError) < 0.35 &&
      dist(state.pos, player.pos) < GULL_TUNING.fireRange &&
      manager.requestToken(state)
    ) {
      state.attack = 'tele'
      state.attackT = GULL_TUNING.telegraph
      hooks?.onTelegraph?.(state, 'gull', GULL_TUNING.telegraph, state.pos)
    }
  } else if (state.attack === 'tele') {
    state.attackT -= dt
    state.flare = Math.min(1, state.flare + dt * 4.5)
    if (engaged) {
      if (state.attackT <= 0) {
        state.attack = 'burst'
        state.shots = GULL_TUNING.burst
        state.attackT = 0
        state.lead = 0.2 + rng() * 0.65
      }
    } else {
      state.attack = 'idle'
      manager.releaseToken(state)
    }
  } else if (state.attack === 'burst') {
    state.attackT -= dt
    state.flare = 1
    if (state.attackT <= 0) {
      state.attackT = GULL_TUNING.burstGap
      state.shots--
      if (player) {
        const targetDist = dist(state.muzzle, player.pos)
        const travelTime = targetDist / GULL_TUNING.boltSpeed
        const leadPoint = state.scratchAim
        leadPoint.x = player.pos.x + (player.vel?.x ?? 0) * travelTime * state.lead
        leadPoint.y = player.pos.y + 1.05
        leadPoint.z = player.pos.z + (player.vel?.z ?? 0) * travelTime * state.lead
        const aimDir = state.scratchDir
        aimDir.x = leadPoint.x - state.muzzle.x
        aimDir.y = leadPoint.y - state.muzzle.y
        aimDir.z = leadPoint.z - state.muzzle.z
        normalize(aimDir)
        const spread =
          (GULL_TUNING.spreadFar +
            (GULL_TUNING.spreadNear - GULL_TUNING.spreadFar) * state.exposure) *
          (1 + manager.playerSpeed * 0.45) *
          (damaged ? 1.5 : 1)
        aimDir.x += (rng() - 0.5) * 2 * spread
        aimDir.y += (rng() - 0.5) * 2 * spread
        aimDir.z += (rng() - 0.5) * 2 * spread
        normalize(aimDir)
        manager.fireBolt?.(state.muzzle, aimDir, state)
        hooks?.onFire?.(state, state.muzzle, aimDir, 'gull')
        hooks?.onMuzzleFlash?.(state, state.muzzle, aimDir, { scale: 0.55 })
        state.vel.x -= aimDir.x * 0.35
        state.vel.y -= aimDir.y * 0.35
        state.vel.z -= aimDir.z * 0.35
      }
      if (state.shots <= 0) {
        state.attack = 'idle'
        state.cool =
          GULL_TUNING.cooldown[0] +
          rng() * (GULL_TUNING.cooldown[1] - GULL_TUNING.cooldown[0])
        manager.releaseToken(state)
      }
    }
  }

  if (damaged) {
    state.smokeT -= dt
    if (state.smokeT <= 0) {
      state.smokeT = 0.16
      hooks?.onSmoke?.(state, state.pos, { size: 0.3, life: 1.1, color: 2500652, rise: 0.8 })
      if (rng() < 0.15) hooks?.onSparks?.(state, state.pos, DOWN, 2)
    }
  }
}

function updateGullDead(state: GullState, dt: number): void {
  const manager = state.manager
  const physics = manager.physics
  const hooks = state.hooks
  state.dieT += dt
  state.vel.y -= 9.5 * dt
  state.vel.x *= 1 - 0.4 * dt
  state.vel.z *= 1 - 0.4 * dt
  state.spin += Math.sign(state.spin) * 7 * dt
  state.yaw += state.spin * dt
  state.roll += state.spin * 0.35 * dt
  state.pitch += 0.9 * dt
  const speed = Math.hypot(state.vel.x, state.vel.y, state.vel.z)
  const travel = speed * dt
  let done = state.dieT > 5 || state.pos.y < -3
  if (!done && speed > 0.01) {
    const dir = state.scratchDir
    dir.x = state.vel.x / speed
    dir.y = state.vel.y / speed
    dir.z = state.vel.z / speed
    const hit = physics.raycast(state.pos, dir, travel + 0.3)
    if (hit) {
      state.pos.x = hit.point.x + hit.normal.x * 0.2
      state.pos.y = hit.point.y + hit.normal.y * 0.2
      state.pos.z = hit.point.z + hit.normal.z * 0.2
      done = true
    }
  }
  if (!done) {
    state.pos.x += state.vel.x * dt
    state.pos.y += state.vel.y * dt
    state.pos.z += state.vel.z * dt
  }
  state.anim.rootPitch.value = state.pitch
  state.anim.rootYaw.value = state.yaw
  state.anim.rootRoll.value = state.roll
  state.anim.rootX.value = state.pos.x
  state.anim.rootY.value = state.pos.y
  state.anim.rootZ.value = state.pos.z
  for (let rotor = 0; rotor < 4; rotor++) {
    if (rotor !== state.lostRotor) {
      state.anim.rotor[rotor].value +=
        (rotor % 3 === 0 ? 1 : -1) * 30 * Math.max(0.2, 1 - state.dieT * 0.5) * dt
    }
  }
  state.smokeT -= dt
  if (state.smokeT <= 0) {
    state.smokeT = 0.045
    hooks?.onSmoke?.(state, state.pos, { size: 0.45, life: 1.3, color: 1381914, rise: 0.6 })
    if (manager.rng() < 0.5) {
      const dir = state.scratchDir
      dir.x = manager.rng() - 0.5
      dir.y = manager.rng()
      dir.z = manager.rng() - 0.5
      normalize(dir)
      hooks?.onSparks?.(state, state.pos, dir, 3)
    }
  }
  if (done) {
    hooks?.onExplosion?.(state, state.pos, 1.2)
    manager.retire?.(state)
  }
}

/** Declarative rig view for one gull, bound to its animation signals. */
export const Gull = com(
  (props: { state: GullState }): Mountable<GfxNode> => {
    const state = props.state
    const rig = getGullRig()
    const anim = state.anim
    const lensSpec = state.lensSpec
    const discGeo = getGullDiscGeometry()
    const coneGeo = getGullConeGeometry()
    const bodyParts = rig.partsByBone['body'] ?? []
    const rotorParts = [0, 1, 2, 3].map((l) => rig.partsByBone['rotor' + l] ?? [])
    const gimbalParts = rig.partsByBone['gimbalYaw'] ?? []
    const ballParts = rig.partsByBone['ball'] ?? []
    const lampParts = rig.partsByBone['lamp'] ?? []
    const gunParts = rig.partsByBone['gun'] ?? []
    const strobeGParts = rig.partsByBone['strobeG'] ?? []
    const strobeRParts = rig.partsByBone['strobeR'] ?? []
    const strobeWParts = rig.partsByBone['strobeW'] ?? []
    const gimbal = GULL_MODEL.gimbal
    const ball = GULL_MODEL.ball
    const lamp = GULL_MODEL.lamp
    const gun = GULL_MODEL.gun
    const rotors = GULL_MODEL.rotors
    const hullLabel = label('G-' + String(state.labelIndex + 11), {
      color: 'black',
      font: 'stencil',
      distress: 0.35,
    })
    const labelW = 0.105
    const labelH = Math.min(0.045, labelW / (hullLabel.aspect || 3))
    return (
      <group
        visible={state.visible.value}
        x={anim.rootX.value}
        y={anim.rootY.value}
        z={anim.rootZ.value}
        rotationY={anim.rootYaw.value}
      >
        <group rotationX={anim.rootPitch.value}>
          <group rotationZ={anim.rootRoll.value}>
            <group y={anim.bodyY.value}>
              {bodyParts.map((part) => (
                <PartView part={part} lensSpec={lensSpec} />
              ))}
              <group x={0} y={0.0985} z={-0.085}>
                <group rotationY={Math.PI}>
                  <group rotationX={-Math.PI / 2}>
                    <Decal decal={hullLabel} width={labelW} height={labelH} />
                  </group>
                </group>
              </group>
              <RotorDisc geometry={discGeo} />
              {rotors.map((r, l) => (
                <group
                  x={r[0]}
                  y={r[1]}
                  z={r[2]}
                  rotationY={anim.rotor[l].value}
                  scaleX={anim.rotorScale[l].value}
                  scaleY={anim.rotorScale[l].value}
                  scaleZ={anim.rotorScale[l].value}
                >
                  {rotorParts[l].map((part) => (
                    <PartView part={part} lensSpec={lensSpec} />
                  ))}
                </group>
              ))}
              <group
                x={gimbal[0]}
                y={gimbal[1]}
                z={gimbal[2]}
                rotationY={anim.gimbalYaw.value}
              >
                {gimbalParts.map((part) => (
                  <PartView part={part} lensSpec={lensSpec} />
                ))}
                <group
                  x={ball[0]}
                  y={ball[1]}
                  z={ball[2]}
                  rotationX={anim.ballPitch.value}
                >
                  {ballParts.map((part) => (
                    <PartView part={part} lensSpec={lensSpec} />
                  ))}
                  <group
                    x={lamp[0]}
                    y={lamp[1]}
                    z={lamp[2]}
                    scaleX={anim.lampScale.value}
                    scaleY={anim.lampScale.value}
                    scaleZ={anim.lampScale.value}
                  >
                    {lampParts.map((part) => (
                      <PartView part={part} lensSpec={lensSpec} />
                    ))}
                    <SearchlightCone geometry={coneGeo} />
                  </group>
                </group>
              </group>
              <group
                x={gun[0]}
                y={gun[1]}
                z={gun[2]}
                rotationX={anim.gunPitch.value}
              >
                {gunParts.map((part) => (
                  <PartView part={part} lensSpec={lensSpec} />
                ))}
              </group>
              <group scaleX={anim.strobeG.value} scaleY={anim.strobeG.value} scaleZ={anim.strobeG.value}>
                {strobeGParts.map((part) => (
                  <PartView part={part} lensSpec={lensSpec} />
                ))}
              </group>
              <group scaleX={anim.strobeR.value} scaleY={anim.strobeR.value} scaleZ={anim.strobeR.value}>
                {strobeRParts.map((part) => (
                  <PartView part={part} lensSpec={lensSpec} />
                ))}
              </group>
              <group scaleX={anim.strobeW.value} scaleY={anim.strobeW.value} scaleZ={anim.strobeW.value}>
                {strobeWParts.map((part) => (
                  <PartView part={part} lensSpec={lensSpec} />
                ))}
              </group>
            </group>
          </group>
        </group>
      </group>
    )
  }
)
