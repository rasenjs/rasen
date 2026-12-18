/**
 * Weapon rig — port of the original `src/weapons/weapon.js`.
 *
 * Builds the PAC-9 model (rifle parts, gloved hands, markings, reflex lens and
 * muzzle flash) and runs the view-model animation state machine: sway, bob,
 * recoil, ADS, sprint, reload, bolt, trigger finger and muzzle flash.
 *
 * The rig exposes reactive refs for every animated transform so the Rasen JSX
 * scene can bind to them directly. The game can drive it by mutating
 * `rig.context.input` / `rig.context.player` and calling `rig.update(dt)`.
 */

import { ref, type SignalRef } from '@rasenjs/reactive-signals'
import { clamp, damp, lerp, saturate } from '../tools/math.ts'
import { surfaceEnv } from '../materials/index.ts'
import {
  buildFlashGeometry,
  buildLensGeometry,
  buildMarkingsGeometry,
  createMarkingsCanvas,
  type FlashGeometry,
} from './accessories.ts'
import { toNonIndexed, type Geo } from './geometry.ts'
import { buildHand, type HandParts } from './hands.ts'
import { Mat4, Quat, Vec3 } from './math.ts'
import { buildPac9Parts, PAC9_SPEC, type Pac9Parts } from './pac9.ts'

/** Identifier of a supported weapon model. */
export type WeaponName = 'pac9'

/** View-model root transform in camera space (position metres, Euler rotation radians). */
export interface RootTransform {
  x: number
  y: number
  z: number
  rx: number
  ry: number
  rz: number
}

/** Flat position/quaternion transform published through reactive refs. */
export interface RigidTransform {
  x: number
  y: number
  z: number
  qx: number
  qy: number
  qz: number
  qw: number
}

/** Muzzle flash appearance for the current frame. */
export interface FlashState {
  visible: boolean
  intensity: number
  heat: number
  seed: number
  jet: number
  scaleX: number
  scaleY: number
  scaleZ: number
  rotZ: number
}

/** Per-frame weapon input state. */
export interface WeaponInput {
  fire: boolean
  ads: boolean
  sprinting?: boolean
  speed?: number
  onGround?: boolean
  crouching?: boolean
  look?: { dx: number; dy: number }
  move?: { x: number; y: number }
  pressed?: (name: string) => boolean
  alive?: boolean
}

/** Player state the weapon rig reads each frame. */
export interface WeaponPlayer {
  alive: boolean
  sprinting: boolean
  speed: number
  onGround: boolean
  crouching: boolean
  vel?: { y: number }
  eye?: Vec3
  addRecoil?: (pitch: number, yaw: number) => void
  addShake?: (amount: number) => void
}

/** Services and hooks the weapon rig can call into. */
export interface WeaponContext {
  input: WeaponInput
  player: WeaponPlayer
  events?: { emit: (name: string, payload?: unknown) => void }
  fx?: {
    tracer?: (from: Vec3, to: Vec3) => void
    shell?: (pos: Vec3, vel: Vec3) => void
    smoke?: (pos: Vec3, opts: Record<string, number>) => void
  }
  combat?: {
    playerShot?: (
      origin: Vec3,
      dir: Vec3,
      opts: { damage: number; range: number }
    ) => { point?: Vec3 } | null
  }
  render?: {
    lightPool?: {
      flash: (pos: Vec3, color: number, intensity: number, radius: number, duration: number) => void
    }
  }
  camera?: { fov: number; quaternion: Quat; position: Vec3 }
  viewCamera?: { fov: number }
  rng?: () => number
}

/** Debug overrides for freezing or forcing weapon states. */
export interface WeaponDebug {
  freeze: boolean
  reloadT: number | null
  empty: boolean
  flash: boolean
  noFire: boolean
}

/** Public handle for the animated weapon rig. */
export interface WeaponRig {
  name: string
  parts: Pac9Parts
  triggerHand: HandParts
  supportHand: HandParts
  markings: { geometry: Geo; canvas: HTMLCanvasElement }
  lens: Geo
  flashGeometry: FlashGeometry
  root: SignalRef<RootTransform>
  boltZ: SignalRef<number>
  mag: SignalRef<RigidTransform>
  supportHandTransform: SignalRef<RigidTransform>
  triggerHandTransform: SignalRef<RigidTransform>
  fingerGeo: SignalRef<Geo>
  flash: SignalRef<FlashState>
  magVisible: SignalRef<boolean>
  roundVisible: SignalRef<boolean>
  visible: SignalRef<boolean>
  ammo: number
  magSize: number
  reserve: number
  state: string
  ads: number
  spread: number
  damage: number
  rpm: number
  debug: WeaponDebug
  info: { tris: number; meshes: number }
  context: WeaponContext
  update: (dt: number) => void
  reset: () => void
  snap: () => void
  reloadNow: () => boolean
  addAmmo: (n: number) => void
  setVisible: (v: boolean) => void
  setWetness: (w: number) => void
  muzzleWorld: (out?: Vec3) => Vec3
}

/** Magazine capacity (rounds). */
const MAG_SIZE = 30
/** Starting reserve ammunition (rounds). */
const RESERVE_AMMO = 150
/** Cyclic fire rate (rounds per minute). */
const FIRE_RPM = 720
/** Damage per shot. */
const SHOT_DAMAGE = 26
/** Hitscan range (metres). */
const MAX_RANGE = 300

/** Hip-fire view-model pose: position (metres) and rotation (radians). */
const HIP_POSE = { p: [0.118, -0.122, -0.275], r: [0.034, 0.085, -0.03] }
/** Aim-down-sights view-model pose. */
const ADS_POSE = { p: [0, -PAC9_SPEC.sightY, -0.135], r: [0, 0, 0] }
/** Sprint view-model pose. */
const SPRINT_POSE = { p: [-0.035, 0.004, 0.03], r: [-0.04, 0.62, 0.26] }
/** Reload view-model pose offset. */
const RELOAD_POSE = { p: [-0.03, 0.1, -0.02], r: [0.46, 0.22, -0.8] }

/** Reload duration with a round still chambered (seconds). */
const RELOAD_TIME = 2.1
/** Reload duration from empty, including the bolt rack (seconds). */
const RELOAD_EMPTY_TIME = 2.72

/** Smootherstep easing (quintic Hermite) on [0, 1] (the original's `Yo`). */
const smootherstep = (value: number): number => {
  const x = saturate(value)
  return x * x * x * (x * (6 * x - 15) + 10)
}

/** Simple 1D spring integrator state. */
interface Spring {
  /** Current offset. */
  x: number
  /** Current velocity. */
  v: number
  /** Spring stiffness. */
  k: number
  /** Damping coefficient. */
  c: number
}

/** Creates a critically-ish damped spring with stiffness `k` and damping `c`. */
const createSpring = (k: number, c: number): Spring => ({ x: 0, v: 0, k, c })

/** Integrates a spring toward `target` for `dt` seconds in substeps of at most ~8 ms. */
function stepSpring(spring: Spring, target: number, dt: number): number {
  const steps = dt > 0.012 ? Math.ceil(dt / 0.008) : 1
  const step = dt / steps
  for (let i = 0; i < steps; i++) {
    spring.v += ((target - spring.x) * spring.k - spring.v * spring.c) * step
    spring.x += spring.v * step
  }
  return spring.x
}

/** Shorthand for `new Quat().setFromEuler(x, y, z, order)` (the original's `i0`). */
const quatFromEuler = (x: number, y: number, z: number, order = 'XYZ'): Quat =>
  new Quat().setFromEuler(x, y, z, order)

/** One support-hand pose keyframe. */
interface Keyframe {
  q: Quat
  p: Vec3
}

/** Active reload timeline. */
interface ReloadState {
  /** Elapsed time (seconds). */
  t: number
  /** Total duration (seconds). */
  duration: number
  empty: boolean
  /** Phase markers already emitted (keyed by event name). */
  phases: Record<string, number>
}

interface AnimState {
  t: number
  cooldown: number
  prevFire: boolean
  dryDone: boolean
  autoReload: number
  reload: ReloadState | null
  burst: number
  lastShot: number
  bloom: number
  heat: number
  smoke: number
  smokeTick: number
  adsLin: number
  adsEased: number
  sprintT: number
  reloadW: number
  rackW: number
  bobPhase: number
  bobAmt: number
  finger: number
  boltT: number
  boltLocked: boolean
  flashT: number
  flashDur: number
  recPhase: number
  wasGround: boolean
  lastVy: number
  spreadS: number
  idleT: number
  inspect: number
  kickZ: Spring
  kickPitch: Spring
  kickYaw: Spring
  kickRoll: Spring
  swayYaw: Spring
  swayPitch: Spring
  jumpYaw: Spring
  jumpPitch: Spring
  bump: Spring
}

function createDefaultContext(): WeaponContext {
  return {
    input: {
      fire: false,
      ads: false,
      sprinting: false,
      speed: 0,
      onGround: true,
      crouching: false,
      look: { dx: 0, dy: 0 },
      move: { x: 0, y: 0 },
      pressed: () => false,
      alive: true,
    },
    player: {
      alive: true,
      sprinting: false,
      speed: 0,
      onGround: true,
      crouching: false,
      vel: { y: 0 },
    },
    events: { emit: () => {} },
    rng: Math.random,
  }
}

/** Linearly blends two finger geometries (vertex positions and normals) by `t`. */
function morphFinger(from: Geo, to: Geo, t: number): Geo {
  const av = from.vertices
  const bv = to.vertices
  const an = from.normals
  const bn = to.normals
  const vertices = new Float32Array(av.length)
  const normals = an && bn ? new Float32Array(an.length) : undefined
  for (let i = 0; i < av.length; i++) {
    vertices[i] = av[i] + (bv[i] - av[i]) * t
  }
  if (normals && an && bn) {
    for (let i = 0; i < an.length; i++) {
      normals[i] = an[i] + (bn[i] - an[i]) * t
    }
  }
  return {
    vertices,
    normals,
    uv: from.uv,
  }
}

function triCount(geo: Geo): number {
  return (geo.indices ? geo.indices.length : geo.vertices.length / 3) / 3
}

/**
 * Creates the PAC-9 weapon rig: builds the model, hands, markings, lens and
 * muzzle flash geometry, and returns reactive transforms plus an `update(dt)`
 * state machine.
 *
 * @param name Weapon model name
 * @param context Optional game services (input, player, fx, combat, camera)
 */
export function createWeaponRig(
  name: WeaponName = 'pac9',
  context?: WeaponContext
): WeaponRig {
  const ctx = context ?? createDefaultContext()
  const rng = (): number => (ctx.rng ? ctx.rng() : Math.random())

  const parts = buildPac9Parts()

  // Hand base orientations (weapon space -> hand local space).
  const triggerHandQuat = quatFromEuler(-0.24, 0, 0).multiply(quatFromEuler(0, 0, -Math.PI / 2))
  const supportHandQuat = quatFromEuler(0, 0, Math.PI / 2).multiply(quatFromEuler(0.06, 0, 0))

  // The original's `y(Me, we, be)` transforms a weapon-space direction into
  // the hand's local space and mirrors x for the left hand.
  const toHandDirection = (
    handQuat: Quat,
    direction: [number, number, number],
    mirror = false
  ): [number, number, number] => {
    const local = new Vec3(direction[0], direction[1], direction[2])
      .normalize()
      .applyQuaternion(handQuat.clone().invert())
    if (mirror) local.x *= -1
    return [local.x, local.y, local.z]
  }

  const triggerHand = buildHand({
    mirror: false,
    fingers: [
      [0, 0, 0, 0],
      [0.62, 1.72, 0.8, 0],
      [0.68, 1.7, 0.8, -0.03],
      [0.74, 1.66, 0.8, -0.09],
    ],
    indexPoses: [
      [0.1, 0.16, 0.1, 0.05],
      [0.46, 1.15, 0.5, 0],
    ],
    thumb: [
      toHandDirection(triggerHandQuat, [-0.85, 0.05, -0.5]),
      toHandDirection(triggerHandQuat, [-0.6, -0.05, -0.8]),
      toHandDirection(triggerHandQuat, [-0.05, -0.2, -0.97]),
    ],
    forearm: toHandDirection(triggerHandQuat, [0.27, -0.44, 0.86]),
    sleeve: 0.34,
  })

  const supportHand = buildHand({
    mirror: true,
    fingers: [
      [1.27, 1.42, 0.75, 0.02],
      [1.3, 1.45, 0.75, 0],
      [1.3, 1.45, 0.75, -0.02],
      [1.33, 1.45, 0.75, -0.05],
    ],
    thumb: [
      toHandDirection(supportHandQuat, [0, 0.25, -0.97], true),
      toHandDirection(supportHandQuat, [0.05, 0.1, -0.99], true),
      toHandDirection(supportHandQuat, [0, 0, -1], true),
    ],
    forearm: toHandDirection(supportHandQuat, [-0.5, -0.35, 0.79], true),
    sleeve: 0.34,
  })

  const markings = {
    geometry: buildMarkingsGeometry(),
    canvas: createMarkingsCanvas(),
  }
  const lens = buildLensGeometry(
    PAC9_SPEC.window.map(([x, y]) => [
      x * 1.01,
      (y - PAC9_SPEC.sightY) * 1.01 + PAC9_SPEC.sightY,
    ]),
    PAC9_SPEC.lensF + 0.0025
  )
  const flashGeometry = buildFlashGeometry()

  // --- hand transforms ------------------------------------------------------

  const triggerPos = new Vec3(...PAC9_SPEC.grip).sub(
    new Vec3(0.006, -0.031, -0.085).applyQuaternion(triggerHandQuat)
  )
  const gripOffset = new Vec3(0, -0.015, -0.055)
  /** Keyframe at a hand orientation with its pivot offset by `pivot`. */
  const handKeyframe = (quat: Quat, position: [number, number, number], pivot: Vec3 = gripOffset): Keyframe => ({
    q: quat.clone(),
    p: new Vec3(position[0], position[1], position[2]).sub(pivot.clone().applyQuaternion(quat)),
  })
  /** Keyframe offset from another by `(x, y, z)` with an optional orientation. */
  const offsetKeyframe = (
    from: Keyframe,
    x: number,
    y: number,
    z: number,
    quat: Quat | null = null
  ): Keyframe => ({
    q: quat ? quat.clone() : from.q.clone(),
    p: from.p.clone().add(new Vec3(x, y, z)),
  })
  const supportBaseQuat = quatFromEuler(0, 0, Math.PI / 2).multiply(quatFromEuler(0.12, 0, 0))
  const restKeyframe = handKeyframe(supportHandQuat, [-0.015, -0.062, -0.236])
  const gripKeyframe = handKeyframe(supportBaseQuat, [-0.0135, -0.15, -0.0745])
  const liftKeyframe = offsetKeyframe(gripKeyframe, -0.035, -0.02, 0.01)
  const pullKeyframe = offsetKeyframe(
    gripKeyframe,
    -0.06,
    -0.3,
    0.13,
    supportBaseQuat.clone().multiply(quatFromEuler(-0.5, 0, 0.25))
  )
  const checkKeyframe = offsetKeyframe(gripKeyframe, 0, -0.035, 0.004)
  const releaseKeyframe = offsetKeyframe(gripKeyframe, -0.004, -0.06, 0)
  const returnKeyframe = offsetKeyframe(gripKeyframe, 0, -0.012, 0)
  const handleQuat = quatFromEuler(-0.6, 0, 0).multiply(
    new Quat().setFromRotationMatrix(
      new Mat4().makeBasis(new Vec3(0, 0, 1), new Vec3(-1, 0, 0), new Vec3(0, -1, 0))
    )
  )
  const handleKeyframe = handKeyframe(
    handleQuat,
    [PAC9_SPEC.handlePos[0] - 0.004, PAC9_SPEC.handlePos[1], PAC9_SPEC.handlePos[2]],
    new Vec3(0, -0.024, -0.118)
  )
  const handlePulledKeyframe = offsetKeyframe(handleKeyframe, 0, 0, PAC9_SPEC.boltTravel)

  // Support-hand keyframes: rest on the handguard, grip the magazine, pull
  // and rack the charging handle, then return to rest.
  const normalKeys: [number, Keyframe][] = [
    [0, restKeyframe],
    [0.1, restKeyframe],
    [0.36, liftKeyframe],
    [0.44, gripKeyframe],
    [0.5, gripKeyframe],
    [0.8, pullKeyframe],
    [0.98, pullKeyframe],
    [1.28, checkKeyframe],
    [1.35, gripKeyframe],
    [1.45, releaseKeyframe],
    [1.52, returnKeyframe],
    [1.62, gripKeyframe],
    [1.7, liftKeyframe],
    [2.02, restKeyframe],
    [9, restKeyframe],
  ]
  const emptyKeys: [number, Keyframe][] = [
    ...normalKeys.slice(0, 12),
    [1.7, liftKeyframe],
    [1.96, handleKeyframe],
    [2.02, handleKeyframe],
    [2.14, handlePulledKeyframe],
    [2.19, handlePulledKeyframe],
    [2.26, handleKeyframe],
    [2.36, handleKeyframe],
    [2.66, restKeyframe],
    [9, restKeyframe],
  ]

  // Reload timeline markers (seconds).
  const MAG_OUT_TIME = 0.47
  const MAG_IN_TIME = 1.345
  const BOLT_START = 2.02
  const BOLT_END = 2.14
  const BOLT_RELEASE = 2.19
  const supportPos = new Vec3()
  const supportQuat = new Quat()
  const magQuat = new Quat()
  const supportQuatInverse = supportBaseQuat.clone().invert()
  const magRestPos = new Vec3(...PAC9_SPEC.magPos)

  /** Samples the support-hand position and orientation along a keyframe track. */
  function sampleKeyframes(keys: [number, Keyframe][], time: number): void {
    let index = 0
    while (index < keys.length - 2 && time > keys[index + 1][0]) index++
    const from = keys[index]
    const to = keys[index + 1]
    const t = smootherstep((time - from[0]) / Math.max(1e-4, to[0] - from[0]))
    supportPos.copy(from[1].p).lerp(to[1].p, t)
    supportQuat.copy(from[1].q).slerp(to[1].q, t)
  }

  // --- reactive state -------------------------------------------------------

  const root = ref<RootTransform>({ x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0 })
  const boltZ = ref(0)
  const mag = ref<RigidTransform>({
    x: magRestPos.x,
    y: magRestPos.y,
    z: magRestPos.z,
    qx: 0,
    qy: 0,
    qz: 0,
    qw: 1,
  })
  const supportHandTransform = ref<RigidTransform>({
    x: restKeyframe.p.x,
    y: restKeyframe.p.y,
    z: restKeyframe.p.z,
    qx: restKeyframe.q.x,
    qy: restKeyframe.q.y,
    qz: restKeyframe.q.z,
    qw: restKeyframe.q.w,
  })
  const triggerHandTransform = ref<RigidTransform>({
    x: triggerPos.x,
    y: triggerPos.y,
    z: triggerPos.z,
    qx: triggerHandQuat.x,
    qy: triggerHandQuat.y,
    qz: triggerHandQuat.z,
    qw: triggerHandQuat.w,
  })
  const fingerA = triggerHand.index ? toNonIndexed(triggerHand.index[0]) : null
  const fingerB = triggerHand.index ? toNonIndexed(triggerHand.index[1]) : null
  const fingerGeo = ref<Geo>(
    fingerA && fingerB ? morphFinger(fingerA, fingerB, 0) : { vertices: new Float32Array(0) }
  )
  const flash = ref<FlashState>({
    visible: false,
    intensity: 0,
    heat: 0,
    seed: 0,
    jet: 1,
    scaleX: 1,
    scaleY: 1,
    scaleZ: 1,
    rotZ: 0,
  })
  const magVisible = ref(true)
  const roundVisible = ref(true)
  const visible = ref(true)

  // --- simulation state -----------------------------------------------------

  const anim: AnimState = {
    t: 0,
    cooldown: 0,
    prevFire: false,
    dryDone: false,
    autoReload: -1,
    reload: null,
    burst: 0,
    lastShot: -9,
    bloom: 0,
    heat: 0,
    smoke: 0,
    smokeTick: 0,
    adsLin: 0,
    adsEased: 0,
    sprintT: 0,
    reloadW: 0,
    rackW: 0,
    bobPhase: 0,
    bobAmt: 0,
    finger: 0,
    boltT: 9,
    boltLocked: false,
    flashT: 0,
    flashDur: 0.05,
    recPhase: 0,
    wasGround: true,
    lastVy: 0,
    spreadS: 0.0125,
    idleT: 0,
    inspect: -1,
    kickZ: createSpring(520, 30),
    kickPitch: createSpring(380, 26),
    kickYaw: createSpring(300, 22),
    kickRoll: createSpring(300, 20),
    swayYaw: createSpring(110, 15),
    swayPitch: createSpring(110, 15),
    jumpYaw: createSpring(140, 13),
    jumpPitch: createSpring(140, 13),
    bump: createSpring(600, 30),
  }

  const debug: WeaponDebug = {
    freeze: false,
    reloadT: null,
    empty: false,
    flash: false,
    noFire: false,
  }

  let flashSeed = 0
  let flashJet = 1
  let flashRotZ = 0
  let flashScale: [number, number, number] = [1, 1, 1]
  let lastFinger = -1

  // Scratch vectors reused every frame to avoid allocations.
  const aimDir = new Vec3()
  const muzzlePos = new Vec3()
  const hitPoint = new Vec3()
  const ejectPos = new Vec3()
  const shellVel = new Vec3()
  const eyePos = new Vec3()

  const rig: WeaponRig = {
    name: name === 'pac9' ? PAC9_SPEC.name : name,
    parts,
    triggerHand,
    supportHand,
    markings,
    lens,
    flashGeometry,
    root,
    boltZ,
    mag,
    supportHandTransform,
    triggerHandTransform,
    fingerGeo,
    flash,
    magVisible,
    roundVisible,
    visible,
    ammo: MAG_SIZE,
    magSize: MAG_SIZE,
    reserve: RESERVE_AMMO,
    state: 'idle',
    ads: 0,
    spread: 0.0125,
    damage: SHOT_DAMAGE,
    rpm: FIRE_RPM,
    debug,
    info: { tris: 0, meshes: 13 },
    context: ctx,
    update: (dt: number) => update(dt),
    reset: () => reset(),
    snap: () => snap(),
    reloadNow: () => reloadNow(),
    addAmmo: (n: number) => {
      rig.reserve += n
    },
    setVisible: (v: boolean) => {
      visible.value = !!v
    },
    setWetness: (w: number) => {
      surfaceEnv.wet = Math.max(0, Math.min(1, +w || 0))
    },
    muzzleWorld: (out?: Vec3) => toWorld(PAC9_SPEC.muzzle, out ?? new Vec3()),
  }

  // --- helpers --------------------------------------------------------------

  /** Transforms a weapon-local point into world space (including the view-model FOV scale). */
  function toWorld(local: [number, number, number], out: Vec3): Vec3 {
    const transform = root.value
    const quat = new Quat().setFromEuler(transform.rx, transform.ry, transform.rz, 'YXZ')
    out.set(local[0], local[1], local[2]).applyQuaternion(quat).add(new Vec3(transform.x, transform.y, transform.z))
    const cam = ctx.camera
    if (cam && ctx.viewCamera) {
      const fovScale =
        Math.tan((cam.fov * Math.PI) / 360) / Math.tan((ctx.viewCamera.fov * Math.PI) / 360)
      out.x *= fovScale
      out.y *= fovScale
      out.applyQuaternion(cam.quaternion).add(cam.position)
    }
    return out
  }

  function reloadNow(): boolean {
    if (anim.reload || rig.ammo >= rig.magSize || rig.reserve <= 0) return false
    const empty = rig.ammo <= 0
    anim.reload = { t: 0, duration: empty ? RELOAD_EMPTY_TIME : RELOAD_TIME, empty, phases: {} }
    anim.autoReload = -1
    ctx.events?.emit('weapon:reload', { phase: 'start', empty })
    return true
  }

  function fireShot(): void {
    const player = ctx.player
    const cam = ctx.camera
    rig.ammo--
    anim.burst++
    anim.lastShot = anim.t
    anim.heat = Math.min(1.3, anim.heat + 0.05)
    const spreadAngle = rig.spread
    const shotAngle = rng() * Math.PI * 2
    const shotRadius = Math.tan(spreadAngle) * Math.sqrt(rng())
    aimDir.set(Math.cos(shotAngle) * shotRadius, Math.sin(shotAngle) * shotRadius, -1).normalize()
    if (cam) aimDir.applyQuaternion(cam.quaternion)
    eyePos.copy(player.eye ?? cam?.position ?? new Vec3())
    let shotResult: { point?: Vec3 } | null = null
    try {
      shotResult = ctx.combat?.playerShot?.(eyePos, aimDir, { damage: SHOT_DAMAGE, range: MAX_RANGE }) ?? null
    } catch {
      shotResult = null
    }
    if (shotResult && shotResult.point) hitPoint.copy(shotResult.point)
    else hitPoint.copy(eyePos).addScaledVector(aimDir, MAX_RANGE)
    toWorld(PAC9_SPEC.muzzle, muzzlePos)
    const fx = ctx.fx
    if (fx) {
      fx.tracer?.(muzzlePos, hitPoint)
      if (fx.shell) {
        toWorld(PAC9_SPEC.eject, ejectPos)
        shellVel.set(2 + rng() * 1.2, 1.2 + rng() * 0.8, 0.5 - rng() * 0.6)
        if (cam) shellVel.applyQuaternion(cam.quaternion)
        if (player.vel) shellVel.add(new Vec3(0, player.vel.y, 0))
        fx.shell(ejectPos, shellVel)
      }
    }
    ctx.render?.lightPool?.flash(muzzlePos, 16756832, 45, 9, 0.05)
    ctx.events?.emit('weapon:fire', { origin: eyePos, dir: aimDir, muzzle: muzzlePos, ads: anim.adsEased })
    const recoilScale = lerp(1, 0.55, anim.adsEased) * (player.crouching ? 0.85 : 1)
    const burstCount = anim.burst
    const recoilPenalty = burstCount <= 9 ? 1 : 0.38
    const recoilYaw =
      (burstCount < 4
        ? (rng() - 0.5) * 0.0022
        : Math.sin(burstCount * 0.57 + anim.recPhase) * 0.0042 + (rng() - 0.5) * 0.002) * recoilScale
    player.addRecoil?.(0.0068 * recoilPenalty * recoilScale * (0.85 + rng() * 0.3), recoilYaw)
    player.addShake?.(0.12 * recoilScale)
    anim.kickZ.v += 1.5 * lerp(1, 0.6, anim.adsEased)
    anim.kickPitch.v += 1.5 * recoilScale
    anim.kickYaw.v += (rng() - 0.5) * 1 * recoilScale
    anim.kickRoll.v += (rng() - 0.5) * 1.8 * recoilScale
    anim.bloom = Math.min(1, anim.bloom + 0.17)
    anim.flashT = anim.flashDur = 0.036 + rng() * 0.02
    flashSeed = rng() * 100
    flashJet = 0.6 + rng() * 0.6
    flashRotZ = (rng() - 0.5) * 0.4
    const flashSize = (0.8 + rng() * 0.5) * lerp(1, 0.62, anim.adsEased)
    flashScale = [flashSize, flashSize, flashSize * (0.8 + rng() * 0.5)]
    anim.boltT = 0
    if (rig.ammo <= 0) {
      anim.boltLocked = true
      roundVisible.value = false
    }
  }

  function reset(): void {
    rig.ammo = MAG_SIZE
    rig.reserve = RESERVE_AMMO
    rig.state = 'idle'
    rig.ads = 0
    Object.assign(anim, {
      cooldown: 0,
      prevFire: false,
      dryDone: false,
      autoReload: -1,
      reload: null,
      burst: 0,
      lastShot: -9,
      bloom: 0,
      heat: 0,
      smoke: 0,
      adsLin: 0,
      adsEased: 0,
      sprintT: 0,
      reloadW: 0,
      boltT: 9,
      boltLocked: false,
      flashT: 0,
      idleT: 0,
      inspect: -1,
    })
    for (const springKey of ['kickZ', 'kickPitch', 'kickYaw', 'kickRoll', 'swayYaw', 'swayPitch', 'jumpYaw', 'jumpPitch', 'bump'] as const) {
      anim[springKey].x = 0
      anim[springKey].v = 0
    }
    roundVisible.value = true
    magVisible.value = true
    mag.value = { x: magRestPos.x, y: magRestPos.y, z: magRestPos.z, qx: 0, qy: 0, qz: 0, qw: 1 }
    supportHandTransform.value = {
      x: restKeyframe.p.x,
      y: restKeyframe.p.y,
      z: restKeyframe.p.z,
      qx: restKeyframe.q.x,
      qy: restKeyframe.q.y,
      qz: restKeyframe.q.z,
      qw: restKeyframe.q.w,
    }
    boltZ.value = 0
  }

  function snap(): void {
    anim.adsLin = ctx.input.ads ? 1 : 0
    for (const springKey of ['kickZ', 'kickPitch', 'kickYaw', 'kickRoll', 'swayYaw', 'swayPitch', 'jumpYaw', 'jumpPitch', 'bump'] as const) {
      anim[springKey].x = 0
      anim[springKey].v = 0
    }
    anim.sprintT = ctx.player.sprinting ? 1 : 0
  }

  function update(dt: number): void {
    const player = ctx.player
    const input = ctx.input
    if (!player || !input || !player.alive) {
      anim.prevFire = false
      flash.value = { ...flash.value, visible: false }
      return
    }
    anim.t += dt
    const fire = !!input.fire && visible.value && !debug.noFire
    anim.prevFire = fire
    if (!fire) anim.dryDone = false
    const sprinting = !!player.sprinting && !fire && !input.ads && !anim.reload
    anim.sprintT = damp(anim.sprintT, sprinting ? 1 : 0, 9, dt)
    if (input.pressed && input.pressed('reload')) reloadNow()
    if (anim.autoReload >= 0) {
      anim.autoReload -= dt
      if (anim.autoReload < 0) reloadNow()
    }
    let boltRack = 0
    if (debug.reloadT != null && !anim.reload) {
      anim.reload = {
        t: 0,
        duration: debug.empty ? RELOAD_EMPTY_TIME : RELOAD_TIME,
        empty: debug.empty,
        phases: {},
      }
    }
    if (anim.reload) {
      const reload = anim.reload
      if (debug.reloadT != null) reload.t = debug.reloadT
      else reload.t += dt
      const reloadTime = reload.t
      const markPhase = (phase: string, at: number): boolean => {
        if (reloadTime >= at && !reload.phases[phase]) {
          reload.phases[phase] = 1
          ctx.events?.emit('weapon:reload', { phase, empty: reload.empty })
          return true
        }
        return false
      }
      if (markPhase('magout', MAG_OUT_TIME)) anim.bump.v -= 0.25
      if (reloadTime > 0.86 && !reload.phases.fresh) {
        reload.phases.fresh = 1
        roundVisible.value = true
      }
      if (markPhase('magin', MAG_IN_TIME)) {
        anim.bump.v += 0.55
        const roundsLoaded = Math.min(rig.magSize - rig.ammo, rig.reserve)
        rig.ammo += roundsLoaded
        rig.reserve -= roundsLoaded
        if (!reload.empty) anim.boltLocked = false
      }
      if (reloadTime >= 1.5 && !reload.phases.tap) {
        reload.phases.tap = 1
        anim.bump.v += 0.4
      }
      if (reload.empty) {
        if (reloadTime >= BOLT_START) {
          boltRack =
            reloadTime < BOLT_END
              ? smootherstep((reloadTime - BOLT_START) / (BOLT_END - BOLT_START))
              : reloadTime < BOLT_RELEASE
                ? 1
                : Math.max(0, 1 - (reloadTime - BOLT_RELEASE) / 0.035)
        }
        if (markPhase('bolt', BOLT_RELEASE)) {
          anim.boltLocked = false
          anim.bump.v += 0.3
          anim.kickZ.v -= 0.5
        }
      }
      sampleKeyframes(reload.empty ? emptyKeys : normalKeys, reloadTime)
      supportHandTransform.value = {
        x: supportPos.x,
        y: supportPos.y,
        z: supportPos.z,
        qx: supportQuat.x,
        qy: supportQuat.y,
        qz: supportQuat.z,
        qw: supportQuat.w,
      }
      if (reloadTime >= MAG_OUT_TIME && reloadTime < MAG_IN_TIME) {
        magQuat.copy(supportQuat).multiply(supportQuatInverse)
        const magPos = magRestPos.clone().sub(gripKeyframe.p).applyQuaternion(magQuat).add(supportPos)
        mag.value = {
          x: magPos.x,
          y: magPos.y,
          z: magPos.z,
          qx: magQuat.x,
          qy: magQuat.y,
          qz: magQuat.z,
          qw: magQuat.w,
        }
      } else {
        mag.value = { x: magRestPos.x, y: magRestPos.y, z: magRestPos.z, qx: 0, qy: 0, qz: 0, qw: 1 }
      }
      const reloadIn = smootherstep(reloadTime / 0.3)
      const reloadOut = 1 - smootherstep((reloadTime - (reload.duration - 0.46)) / 0.4)
      anim.reloadW = Math.min(reloadIn, reloadOut)
      anim.rackW = reload.empty ? smootherstep((reloadTime - 1.62) / 0.3) * reloadOut : 0
      if (reloadTime >= reload.duration && debug.reloadT == null) {
        anim.reload = null
        anim.reloadW = 0
        anim.rackW = 0
        ctx.events?.emit('weapon:reload', { phase: 'done' })
        supportHandTransform.value = {
          x: restKeyframe.p.x,
          y: restKeyframe.p.y,
          z: restKeyframe.p.z,
          qx: restKeyframe.q.x,
          qy: restKeyframe.q.y,
          qz: restKeyframe.q.z,
          qw: restKeyframe.q.w,
        }
      }
    }
    anim.cooldown -= dt
    const canFire = !anim.reload && anim.sprintT < 0.45
    if (fire && canFire) {
      if (rig.ammo > 0) {
        let shots = 0
        while (anim.cooldown <= 0 && rig.ammo > 0 && shots < 3) {
          fireShot()
          anim.cooldown += 60 / FIRE_RPM
          shots++
        }
      } else if (!anim.dryDone) {
        anim.dryDone = true
        ctx.events?.emit('weapon:dry', {})
        anim.bump.v -= 0.08
        if (rig.reserve > 0) anim.autoReload = 0.32
      }
    }
    if (anim.cooldown < 0) anim.cooldown = Math.max(anim.cooldown, -0.001)
    if (anim.t - anim.lastShot > 0.24) {
      if (anim.burst > 0) anim.recPhase = rng() * 6.28
      anim.burst = 0
    }
    anim.bloom = Math.max(0, anim.bloom - dt * 1.5)
    if (anim.t - anim.lastShot > 0.11 && anim.t - anim.lastShot < 0.11 + dt * 1.5 && anim.heat > 0.4) {
      anim.smoke = Math.min(1.6, anim.heat * 1.3)
    }
    if (anim.smoke > 0) {
      anim.smoke -= dt
      anim.smokeTick -= dt
      if (anim.smokeTick <= 0 && ctx.fx?.smoke) {
        anim.smokeTick = 0.085
        toWorld(PAC9_SPEC.muzzle, muzzlePos)
        ctx.fx.smoke(muzzlePos, {
          size: 0.1 + anim.smoke * 0.06,
          life: 1.3,
          rise: 0.5,
          count: 1,
          alpha: 0.22,
        })
      }
    }
    anim.heat = Math.max(0, anim.heat - dt * 0.2)
    const ads = !!input.ads && !anim.reload && anim.sprintT < 0.35
    anim.adsLin = clamp(anim.adsLin + (ads ? dt : -dt) / 0.18, 0, 1)
    anim.adsEased = smootherstep(anim.adsLin)
    rig.ads = anim.adsEased
    const speed = player.speed || 0
    const speedT = saturate(speed / 6)
    const spreadTarget =
      lerp(0.0125, 0.0012, anim.adsEased) +
      speedT * lerp(0.013, 0.004, anim.adsEased) +
      anim.bloom * lerp(0.0065, 0.0022, anim.adsEased) +
      (player.onGround === false ? 0.022 : 0) -
      (player.crouching ? 0.002 * (1 - anim.adsEased) : 0)
    anim.spreadS = damp(anim.spreadS, spreadTarget, 18, dt)
    rig.spread = anim.spreadS
    if (
      !fire &&
      !input.ads &&
      !anim.reload &&
      speed <= 0.2 &&
      !(input.look && Math.abs(input.look.dx) + Math.abs(input.look.dy) > 0.002) &&
      anim.sprintT <= 0.1
    ) {
      anim.idleT += dt
    } else {
      anim.idleT = 0
      if (anim.inspect >= 0) anim.inspect = Math.max(anim.inspect, 2.9)
    }
    if (anim.inspect < 0 && anim.idleT > 24) anim.inspect = 0
    // Idle inspect animation: raise, turn the rifle over, then return.
    let inspectTilt = 0
    let inspectTurn = 0
    let inspectLift = 0
    if (anim.inspect >= 0) {
      const inspectTime = (anim.inspect += dt)
      inspectTilt = smootherstep(inspectTime / 0.5) * (1 - smootherstep((inspectTime - 1.4) / 0.5))
      inspectTurn = smootherstep((inspectTime - 1.5) / 0.5) * (1 - smootherstep((inspectTime - 2.8) / 0.5))
      inspectLift = smootherstep(inspectTime / 0.5) * (1 - smootherstep((inspectTime - 2.9) / 0.5))
      if (inspectTime > 3.5) {
        anim.inspect = -1
        anim.idleT = 0
      }
    }
    rig.state = anim.reload
      ? 'reloading'
      : anim.inspect >= 0
        ? 'inspect'
        : anim.sprintT > 0.5
          ? 'sprinting'
          : anim.t - anim.lastShot < 0.14
            ? 'firing'
            : 'idle'
    anim.boltT += dt
    // Bolt cycles over 72 ms; an empty magazine holds it open at 86%.
    const boltCycle = 0.072
    let boltEase = anim.boltT < boltCycle ? Math.sin((Math.PI * anim.boltT) / boltCycle) : 0
    if (anim.boltLocked && anim.boltT > boltCycle * 0.5) boltEase = Math.max(boltEase, 0.86)
    boltZ.value = PAC9_SPEC.boltTravel * Math.max(boltEase * 0.95, boltRack)
    anim.finger = damp(anim.finger, (fire && canFire) || debug.flash ? 1 : 0, 30, dt)
    if (Math.abs(anim.finger - lastFinger) >= 0.004) {
      lastFinger = anim.finger
      if (fingerA && fingerB) {
        fingerGeo.value = morphFinger(fingerA, fingerB, anim.finger)
      }
    }
    if (debug.flash) {
      anim.flashT = anim.flashDur = 0.05
      flashSeed = 3.7
    }
    anim.flashT -= dt
    const flashInt = anim.flashT > 0 ? 9.5 * Math.sqrt(Math.max(0, anim.flashT / anim.flashDur)) : 0
    const flashHeat = saturate((anim.heat - 0.45) / 0.8) * 2.2
    flash.value = {
      visible: flashInt > 0 || flashHeat > 0.02,
      intensity: flashInt,
      heat: flashHeat,
      seed: flashSeed,
      jet: flashJet,
      scaleX: flashScale[0],
      scaleY: flashScale[1],
      scaleZ: flashScale[2],
      rotZ: flashRotZ,
    }
    if (debug.freeze) return
    const onGround = player.onGround !== false
    const vy = player.vel ? player.vel.y : 0
    anim.bobAmt = damp(anim.bobAmt, onGround ? saturate(speed / 3.6) : 0, 8, dt)
    anim.bobPhase += dt * (speed > 0.3 && onGround ? 5.2 + speed * 1.55 : 0)
    const bobPhase = anim.bobPhase
    const bobWeight = anim.bobAmt * lerp(1, 0.12, anim.adsEased) * (1 + anim.sprintT * 1.4)
    const bobX = Math.sin(bobPhase) * 0.006 * bobWeight
    const bobY =
      (Math.sin(2 * bobPhase) * 0.0042 -
        Math.pow(0.5 + 0.5 * Math.cos(2 * bobPhase + 0.6), 4) * 0.0048) *
      bobWeight
    const idleScale = lerp(1, 0.3, anim.adsEased)
    const time = anim.t
    const swayScale = lerp(1, 0.4, anim.adsEased)
    anim.swayYaw.v += clamp(input.look ? input.look.dx : 0, -0.2, 0.2) * 3.2 * swayScale
    anim.swayPitch.v += clamp(input.look ? input.look.dy : 0, -0.2, 0.2) * 2.6 * swayScale
    stepSpring(anim.swayYaw, 0, dt)
    stepSpring(anim.swayPitch, 0, dt)
    anim.swayYaw.x = clamp(anim.swayYaw.x, -0.09, 0.09)
    anim.swayPitch.x = clamp(anim.swayPitch.x, -0.07, 0.07)
    if (anim.wasGround && !onGround && vy > 1) {
      anim.jumpYaw.v -= 0.22
      anim.jumpPitch.v += 0.7
    }
    if (!anim.wasGround && onGround) {
      const landing = clamp(-anim.lastVy * 0.06, 0, 0.6)
      anim.jumpYaw.v -= landing
      anim.jumpPitch.v -= landing * 3.2
      anim.kickRoll.v += (rng() - 0.5) * landing * 2
    }
    anim.wasGround = onGround
    if (!onGround) anim.lastVy = vy
    stepSpring(anim.jumpYaw, onGround ? 0 : clamp(-vy * 0.0045, -0.02, 0.024), dt)
    stepSpring(anim.jumpPitch, onGround ? 0 : clamp(vy * 0.012, -0.06, 0.06), dt)
    stepSpring(anim.kickZ, 0, dt)
    stepSpring(anim.kickPitch, 0, dt)
    stepSpring(anim.kickYaw, 0, dt)
    stepSpring(anim.kickRoll, 0, dt)
    stepSpring(anim.bump, 0, dt)
    const moveX = input.move ? input.move.x : 0
    const moveY = input.move ? input.move.y : 0
    const hipWeight = 1 - anim.adsEased
    const adsWeight = anim.adsEased
    const sprintWeight = anim.sprintT
    const reloadWeight = anim.reloadW
    const rackWeight = anim.rackW
    const posX =
      lerp(HIP_POSE.p[0], ADS_POSE.p[0], adsWeight) +
      SPRINT_POSE.p[0] * sprintWeight +
      RELOAD_POSE.p[0] * reloadWeight +
      bobX +
      Math.sin(time * 0.85 + 1) * 0.0012 * idleScale -
      anim.swayYaw.x * 0.06 -
      moveX * 0.004 * hipWeight -
      0.035 * inspectLift
    const posY =
      lerp(HIP_POSE.p[1], ADS_POSE.p[1], adsWeight) +
      SPRINT_POSE.p[1] * sprintWeight +
      RELOAD_POSE.p[1] * reloadWeight +
      bobY +
      Math.sin(time * 1.7) * 0.0016 * idleScale +
      anim.swayPitch.x * 0.05 +
      anim.jumpYaw.x +
      anim.bump.x * 0.6 +
      0.045 * inspectLift
    const posZ =
      lerp(HIP_POSE.p[2], ADS_POSE.p[2], adsWeight) +
      SPRINT_POSE.p[2] * sprintWeight +
      RELOAD_POSE.p[2] * reloadWeight +
      anim.kickZ.x * 0.55 +
      moveY * 0.004 * hipWeight * (1 - sprintWeight)
    const rotX =
      HIP_POSE.r[0] * hipWeight +
      SPRINT_POSE.r[0] * sprintWeight +
      RELOAD_POSE.r[0] * reloadWeight -
      0.16 * rackWeight +
      Math.sin(time * 1.7 + 0.8) * 0.0035 * idleScale +
      Math.sin(2 * bobPhase + 0.5) * 0.008 * bobWeight +
      anim.swayPitch.x +
      anim.jumpPitch.x +
      anim.kickPitch.x +
      anim.bump.x * 1.5 +
      0.3 * inspectLift
    const rotY =
      HIP_POSE.r[1] * hipWeight +
      SPRINT_POSE.r[1] * sprintWeight +
      RELOAD_POSE.r[1] * reloadWeight +
      Math.sin(time * 0.6) * 0.002 * idleScale +
      Math.sin(bobPhase) * 0.01 * bobWeight +
      anim.swayYaw.x +
      anim.kickYaw.x +
      0.18 * inspectLift +
      0.25 * inspectTurn
    const rotZ =
      HIP_POSE.r[2] * hipWeight +
      SPRINT_POSE.r[2] * sprintWeight +
      RELOAD_POSE.r[2] * reloadWeight +
      0.62 * rackWeight +
      Math.sin(bobPhase) * 0.014 * bobWeight +
      anim.swayYaw.x * 0.7 -
      moveX * 0.035 * hipWeight +
      anim.kickRoll.x -
      0.75 * inspectTilt +
      0.55 * inspectTurn +
      Math.sin(time * 0.5) * 0.004 * idleScale
    root.value = { x: posX, y: posY, z: posZ, rx: rotX, ry: rotY, rz: rotZ }
  }

  // Initial state.
  reset()
  rig.info.tris = Math.round(
    Object.values(parts).reduce((sum, geo) => sum + triCount(geo), 0) +
      triCount(triggerHand.fabric) +
      (triggerHand.index ? triCount(triggerHand.index[0]) : 0) +
      triCount(supportHand.fabric) +
      triCount(markings.geometry) +
      2
  )

  return rig
}
