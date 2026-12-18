/**
 * Player movement, camera, health, recoil and regeneration.
 *
 * Port of the original Saltline `src/player/player.js`. The original mutates a
 * three.js camera; here the camera is a plain state object that the shared
 * canvas reads through `cameraConfigFromState`.
 */

import { PLAYER_DIMENSIONS, WORLD_BOUNDS } from '../config.ts'
import { clamp, damp, lerp, saturate, smoothstep } from '../tools/math.ts'
import type { EventBus } from '../tools/events.ts'
import type { Physics, Vec3 } from '../port/physics.ts'
import type { LevelData } from '../port/index.ts'
import type { InputState } from './input.ts'
import type { PostParams } from '../post/index.ts'

/** Movement tuning: speeds, acceleration, gravity, jump and crouch. */
export const PLAYER_MOVEMENT = {
  walk: 3.8,
  sprint: 6.4,
  crouch: 1.9,
  ads: 2.4,
  accelGround: 34,
  decelGround: 26,
  accelAir: 9,
  gravity: 21,
  jumpApex: 1,
  coyote: 0.12,
  jumpBuffer: 0.13,
  standHeight: PLAYER_DIMENSIONS.height,
  crouchHeight: 1.15,
  eyeRate: 11,
  stride: {
    walk: 1.55,
    sprint: 2.1,
    crouch: 1.05,
  },
  bobY: 0.024,
  bobX: 0.013,
  bobSprint: 1.9,
  bobAds: 0.22,
  rollStrafe: 0.02,
  landDip: 0.36,
  landDipMax: 0.2,
  fovSprint: 6,
  fovAds: 52,
  adsLook: 0.6,
  regenDelay: 4,
  regenRate: 25,
  recoilKeep: 0.35,
  recoilApply: 34,
  recoilRecover: 6.5,
  recoilHold: 0.09,
  shakeDecay: 1.7,
  shakePitch: 0.03,
  shakeYaw: 0.03,
  shakeRoll: 0.045,
  pitchLimit: 1.5,
}

/** Initial vertical speed needed to reach the jump height. */
export const JUMP_SPEED = Math.sqrt(2 * PLAYER_MOVEMENT.gravity * PLAYER_MOVEMENT.jumpApex)

/** Quaternion `(x, y, z, w)` shape. */
export interface QuatLike {
  x: number
  y: number
  z: number
  w: number
}

/** Camera transform and projection state. */
export interface CameraState {
  eye: Vec3
  forward: Vec3
  up: Vec3
  yaw: number
  pitch: number
  roll: number
  /** Vertical FOV in degrees. */
  fov: number
  quaternion: QuatLike
  matrixWorld: { elements: Float32Array }
  setPose(eye: Vec3, pitch: number, yaw: number, roll: number, fov: number): void
  setLookAt(pos: Vec3, target: Vec3, roll: number, fov: number): void
}

function quatFromEulerYXZ(x: number, y: number, z: number): QuatLike {
  const c1 = Math.cos(x / 2)
  const c2 = Math.cos(y / 2)
  const c3 = Math.cos(z / 2)
  const s1 = Math.sin(x / 2)
  const s2 = Math.sin(y / 2)
  const s3 = Math.sin(z / 2)
  return {
    x: s1 * c2 * c3 + c1 * s2 * s3,
    y: c1 * s2 * c3 - s1 * c2 * s3,
    z: c1 * c2 * s3 - s1 * s2 * c3,
    w: c1 * c2 * c3 + s1 * s2 * s3,
  }
}

function rotateByQuat(q: QuatLike, vx: number, vy: number, vz: number): Vec3 {
  const ix = q.w * vx + q.y * vz - q.z * vy
  const iy = q.w * vy + q.z * vx - q.x * vz
  const iz = q.w * vz + q.x * vy - q.y * vx
  const iw = -q.x * vx - q.y * vy - q.z * vz
  return {
    x: ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y,
    y: iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z,
    z: iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x,
  }
}

function writeMatrix(out: Float32Array, q: QuatLike, p: Vec3): void {
  const x = q.x
  const y = q.y
  const z = q.z
  const w = q.w
  const x2 = x + x
  const y2 = y + y
  const z2 = z + z
  const xx = x * x2
  const xy = x * y2
  const xz = x * z2
  const yy = y * y2
  const yz = y * z2
  const zz = z * z2
  const wx = w * x2
  const wy = w * y2
  const wz = w * z2
  out[0] = 1 - (yy + zz)
  out[1] = xy + wz
  out[2] = xz - wy
  out[3] = 0
  out[4] = xy - wz
  out[5] = 1 - (xx + zz)
  out[6] = yz + wx
  out[7] = 0
  out[8] = xz + wy
  out[9] = yz - wx
  out[10] = 1 - (xx + yy)
  out[11] = 0
  out[12] = p.x
  out[13] = p.y
  out[14] = p.z
  out[15] = 1
}

/** Create the initial camera state. */
export function createCameraState(): CameraState {
  const eye: Vec3 = { x: 0, y: PLAYER_DIMENSIONS.eye, z: 0 }
  const forward: Vec3 = { x: 0, y: 0, z: -1 }
  const up: Vec3 = { x: 0, y: 1, z: 0 }
  const quaternion: QuatLike = { x: 0, y: 0, z: 0, w: 1 }
  const matrixWorld = { elements: new Float32Array(16) }
  writeMatrix(matrixWorld.elements, quaternion, eye)

  const camera: CameraState = {
    eye,
    forward,
    up,
    yaw: 0,
    pitch: 0,
    roll: 0,
    fov: PLAYER_DIMENSIONS.fov,
    quaternion,
    matrixWorld,
    setPose(pos, pitch, yaw, roll, fov) {
      eye.x = pos.x
      eye.y = pos.y
      eye.z = pos.z
      camera.pitch = pitch
      camera.yaw = yaw
      camera.roll = roll
      camera.fov = fov
      const q = quatFromEulerYXZ(pitch, yaw, roll)
      quaternion.x = q.x
      quaternion.y = q.y
      quaternion.z = q.z
      quaternion.w = q.w
      const f = rotateByQuat(quaternion, 0, 0, -1)
      forward.x = f.x
      forward.y = f.y
      forward.z = f.z
      const u = rotateByQuat(quaternion, 0, 1, 0)
      up.x = u.x
      up.y = u.y
      up.z = u.z
      writeMatrix(matrixWorld.elements, quaternion, eye)
    },
    setLookAt(pos, target, roll, fov) {
      const dx = target.x - pos.x
      const dy = target.y - pos.y
      const dz = target.z - pos.z
      const len = Math.hypot(dx, dy, dz) || 1
      const nx = dx / len
      const ny = dy / len
      const nz = dz / len
      const yaw = Math.atan2(-nx, -nz)
      const pitch = Math.asin(clamp(ny, -1, 1))
      camera.setPose(pos, pitch, yaw, roll, fov)
    },
  }
  return camera
}

/** Physics and input dependencies of the player controller. */
export interface PlayerContext {
  camera: CameraState
  input: InputState
  physics: Physics
  level: LevelData
  ground?: { isPuddle?: (x: number, z: number) => boolean }
  events: EventBus
  params?: Record<string, string | undefined>
  render?: { post: PostParams }
  weapon?: { ads?: number; stub?: boolean }
}

/** Player transform, movement, health and weapon state. */
export interface PlayerState {
  pos: Vec3
  eye: Vec3
  vel: Vec3
  forward: Vec3
  yaw: number
  pitch: number
  health: number
  maxHealth: number
  alive: boolean
  onGround: boolean
  sprinting: boolean
  crouching: boolean
  ads: number
  speed: number
  enabled: boolean
  invulnerable: boolean
  baseFov: number
  hurtPulse: number
  lookScale: number
  lastSafe: Vec3
  tuning: typeof PLAYER_MOVEMENT
  /** Difficulty multiplier applied to incoming damage. */
  damageScale: number
  reset(start?: { pos: Vec3; yaw: number }): void
  damage(amount: number, fromPos?: Vec3 | null): void
  heal(amount: number): void
  addRecoil(pitch?: number, yaw?: number): void
  addShake(amount?: number): void
  setFov(fov: number): void
  update(dt: number): void
}

/** Create the player controller wired to `context`. */
export function createPlayer(context: PlayerContext): PlayerState {
  const camera = context.camera
  const post = (): PostParams => (context.render && context.render.post) || ({} as PostParams)

  let eyeHeight = PLAYER_DIMENSIONS.eye
  let capsuleHeight = PLAYER_MOVEMENT.standHeight
  let coyote = 0
  let jumpBuffer = 0
  let wasOnGround = true
  let airTime = 0
  let maxFall = 0
  let stridePhase = 0
  let bobAmount = 0
  let bobX = 0
  let bobY = 0
  let rollStrafe = 0
  const landDip = { x: 0, v: 0 }
  let recoilPitch = 0
  let recoilYaw = 0
  let appliedPitch = 0
  let appliedYaw = 0
  let recoilHold = 0
  let shake = 0
  let shakeTime = 0
  let sinceDamage = 99
  let hurtPulse = 0
  let lowHealth = 0
  let deathT = 0
  let currentFov = PLAYER_DIMENSIONS.fov
  let adsSmooth = 0
  let surface = 'concrete'
  const moveTarget: Vec3 = { x: 0, y: 0, z: 0 }
  const lastSafe: Vec3 = { x: 0, y: 0, z: 0 }

  const player: PlayerState = {
    pos: { x: 0, y: 0, z: 0 },
    eye: { x: 0, y: PLAYER_DIMENSIONS.eye, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    forward: { x: 0, y: 0, z: -1 },
    yaw: 0,
    pitch: 0,
    health: 100,
    maxHealth: 100,
    alive: true,
    onGround: true,
    sprinting: false,
    crouching: false,
    ads: 0,
    speed: 0,
    enabled: true,
    invulnerable: false,
    baseFov: PLAYER_DIMENSIONS.fov,
    hurtPulse: 0,
    lookScale: 1,
    lastSafe,
    tuning: PLAYER_MOVEMENT,
    damageScale: 1,
    reset(start) {
      const spawn =
        start ||
        (context.level && context.level.playerStart) || {
          pos: { x: 0, y: 0, z: 0 },
          yaw: 0,
        }
      player.pos.x = spawn.pos.x
      player.pos.y = spawn.pos.y
      player.pos.z = spawn.pos.z
      player.yaw = spawn.yaw || 0
      player.pitch = 0
      player.vel.x = 0
      player.vel.y = 0
      player.vel.z = 0
      player.health = player.maxHealth
      player.alive = true
      player.onGround = true
      player.sprinting = false
      player.crouching = false
      player.invulnerable = false
      player.speed = 0
      eyeHeight = PLAYER_DIMENSIONS.eye
      capsuleHeight = PLAYER_MOVEMENT.standHeight
      coyote = 0
      jumpBuffer = 0
      wasOnGround = true
      airTime = 0
      maxFall = 0
      stridePhase = 0
      bobAmount = 0
      bobX = 0
      bobY = 0
      rollStrafe = 0
      landDip.x = 0
      landDip.v = 0
      recoilPitch = 0
      recoilYaw = 0
      appliedPitch = 0
      appliedYaw = 0
      recoilHold = 0
      shake = 0
      shakeTime = 0
      sinceDamage = 99
      hurtPulse = 0
      lowHealth = 0
      deathT = 0
      player.hurtPulse = 0
      lastSafe.x = player.pos.x
      lastSafe.y = player.pos.y
      lastSafe.z = player.pos.z
      const p = post()
      p.damage = 0
      p.lowHealth = 0
      p.ads = 0
      updateCamera(0)
    },
    damage(amount, fromPos) {
      if (!player.alive || player.invulnerable || !(amount > 0)) return
      const scaled = amount * player.damageScale
      player.health = Math.max(0, player.health - scaled)
      sinceDamage = 0
      hurtPulse = Math.min(1, hurtPulse + 0.35 + scaled / 40)
      player.addShake(0.22 + scaled / 70)
      context.events.emit('player:hit', { amount: scaled, fromPos })
      if (player.health <= 0) {
        player.alive = false
        deathT = 0
        player.sprinting = false
        context.events.emit('player:dead', {})
      }
    },
    heal(amount) {
      if (player.alive) player.health = Math.min(player.maxHealth, player.health + amount)
    },
    addRecoil(pitch = 0, yaw = 0) {
      const keep = PLAYER_MOVEMENT.recoilKeep
      player.pitch = clamp(
        player.pitch + pitch * keep,
        -PLAYER_MOVEMENT.pitchLimit,
        PLAYER_MOVEMENT.pitchLimit
      )
      player.yaw += yaw * keep
      recoilPitch += pitch * (1 - keep)
      recoilYaw += yaw * (1 - keep)
      recoilPitch = clamp(recoilPitch, -0.3, 0.3)
      recoilYaw = clamp(recoilYaw, -0.2, 0.2)
      recoilHold = PLAYER_MOVEMENT.recoilHold
    },
    addShake(amount = 0.3) {
      shake = Math.min(1, shake + amount)
    },
    setFov(fov) {
      player.baseFov = clamp(+fov || PLAYER_DIMENSIONS.fov, 55, 100)
    },
    update,
  }

  context.events.on('explosion', (payload) => {
    const p = payload as { pos?: Vec3; size?: number } | undefined
    if (!p || !p.pos) return
    const dist = Math.hypot(
      player.eye.x - p.pos.x,
      player.eye.y - p.pos.y,
      player.eye.z - p.pos.z
    )
    const size = p.size || 1
    const amount = saturate(1 - dist / (14 + size * 10)) * (0.35 + 0.35 * size)
    if (amount > 0.01) player.addShake(amount)
  })

  function canStand(): boolean {
    const boxes = context.physics && context.physics.boxes
    if (!boxes) return true
    const radius = PLAYER_DIMENSIONS.radius * 0.9
    const minY = player.pos.y + PLAYER_MOVEMENT.crouchHeight - 0.05
    const maxY = player.pos.y + PLAYER_MOVEMENT.standHeight
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i]
      if (box.bulletOnly) continue
      if (
        player.pos.x + radius < box.min.x ||
        player.pos.x - radius > box.max.x ||
        player.pos.z + radius < box.min.z ||
        player.pos.z - radius > box.max.z
      ) {
        continue
      }
      if (box.min.y < maxY && box.max.y > minY) return false
    }
    return true
  }

  function currentSurface(): string {
    const x = player.pos.x
    const z = player.pos.z
    try {
      if (
        context.ground &&
        context.ground.isPuddle &&
        player.pos.y < 0.05 &&
        context.ground.isPuddle(x, z)
      ) {
        return 'water'
      }
    } catch {
      // ignore
    }
    if (surface && surface !== 'concrete') return surface
    try {
      return (
        (context.level &&
          context.level.groundSurfaceAt &&
          context.level.groundSurfaceAt(x, z)) ||
        surface ||
        'concrete'
      )
    } catch {
      return surface || 'concrete'
    }
  }

  function update(dt: number): void {
    const input = context.input
    const weapon = context.weapon || {}
    if (weapon.stub || typeof weapon.ads !== 'number') {
      adsSmooth = damp(adsSmooth, player.enabled && input.ads ? 1 : 0, 14, dt)
      player.ads = adsSmooth
    } else {
      player.ads = saturate(weapon.ads)
    }
    if (!player.alive) {
      deathT += dt
      updateDead(dt)
      updateCamera(dt)
      updatePost(dt)
      return
    }

    const enabled = player.enabled
    player.lookScale = lerp(1, PLAYER_MOVEMENT.adsLook, player.ads)
    if (enabled) {
      player.yaw -= input.look.dx * player.lookScale
      player.pitch = clamp(
        player.pitch - input.look.dy * player.lookScale,
        -PLAYER_MOVEMENT.pitchLimit,
        PLAYER_MOVEMENT.pitchLimit
      )
      if (player.yaw > Math.PI * 4 || player.yaw < -Math.PI * 4) {
        player.yaw = player.yaw % (Math.PI * 2)
      }
    }
    if (enabled && input.crouch) {
      player.crouching = true
    } else if (player.crouching && canStand()) {
      player.crouching = false
    }
    capsuleHeight = player.crouching
      ? PLAYER_MOVEMENT.crouchHeight
      : PLAYER_MOVEMENT.standHeight

    const moveX = enabled ? input.move.x : 0
    const moveY = enabled ? input.move.y : 0
    const moving = moveX * moveX + moveY * moveY > 0.01
    const wantsSprint =
      enabled &&
      input.sprint &&
      moveY > 0.55 &&
      Math.abs(moveX) < 0.6 &&
      !player.crouching &&
      player.ads < 0.35 &&
      !input.fire
    player.sprinting =
      (wantsSprint && player.onGround && player.speed > PLAYER_MOVEMENT.walk * 0.6) ||
      (wantsSprint && !player.onGround && player.sprinting)

    let speedTarget = PLAYER_MOVEMENT.walk
    if (player.crouching) speedTarget = PLAYER_MOVEMENT.crouch
    else if (wantsSprint) speedTarget = PLAYER_MOVEMENT.sprint
    speedTarget = lerp(speedTarget, Math.min(speedTarget, PLAYER_MOVEMENT.ads), player.ads)
    if (moveY < 0) speedTarget *= lerp(1, 0.82, -moveY)

    const sinYaw = Math.sin(player.yaw)
    const cosYaw = Math.cos(player.yaw)
    moveTarget.x = (moveX * cosYaw - moveY * sinYaw) * speedTarget
    moveTarget.y = 0
    moveTarget.z = (-moveX * sinYaw - moveY * cosYaw) * speedTarget

    const accel = player.onGround
      ? moving
        ? PLAYER_MOVEMENT.accelGround
        : PLAYER_MOVEMENT.decelGround
      : moving
        ? PLAYER_MOVEMENT.accelAir
        : 0.6
    let dx = moveTarget.x - player.vel.x
    let dz = moveTarget.z - player.vel.z
    if (!player.onGround && !moving) {
      dx = -player.vel.x
      dz = -player.vel.z
    }
    const deltaLen = Math.hypot(dx, dz)
    const maxDelta = accel * dt
    if (deltaLen <= maxDelta || deltaLen < 1e-6) {
      if (player.onGround || moving) {
        player.vel.x = moveTarget.x
        player.vel.z = moveTarget.z
      }
    } else {
      player.vel.x += (dx / deltaLen) * maxDelta
      player.vel.z += (dz / deltaLen) * maxDelta
    }

    coyote = player.onGround ? PLAYER_MOVEMENT.coyote : Math.max(0, coyote - dt)
    jumpBuffer =
      enabled && input.pressed('jump')
        ? PLAYER_MOVEMENT.jumpBuffer
        : Math.max(0, jumpBuffer - dt)
    if (jumpBuffer > 0 && coyote > 0 && (!player.crouching || canStand())) {
      player.vel.y = JUMP_SPEED
      jumpBuffer = 0
      coyote = 0
      player.onGround = false
      player.crouching = false
      capsuleHeight = PLAYER_MOVEMENT.standHeight
      context.events.emit('player:jump', { pos: player.pos })
    }

    player.vel.y -= PLAYER_MOVEMENT.gravity * dt * 0.5
    if (player.vel.y < -40) player.vel.y = -40

    const preVy = player.vel.y
    const result =
      context.physics.moveCapsule(
        player.pos,
        player.vel,
        dt,
        PLAYER_DIMENSIONS.radius,
        capsuleHeight,
        wasOnGround
      ) || { onGround: false, hitWall: false, hitCeil: false, surface: 'concrete' }
    if (!result.onGround) player.vel.y -= PLAYER_MOVEMENT.gravity * dt * 0.5

    player.pos.x = clamp(player.pos.x, WORLD_BOUNDS.min.x + 0.4, WORLD_BOUNDS.max.x - 0.4)
    player.pos.z = clamp(player.pos.z, WORLD_BOUNDS.min.z + 0.4, WORLD_BOUNDS.max.z - 0.4)

    player.onGround = !!result.onGround
    if (result.surface) surface = result.surface
    if (player.onGround) {
      if (!wasOnGround && airTime > 0.12) {
        const impact = Math.max(0, -preVy, maxFall)
        landDip.v -= Math.min(impact * PLAYER_MOVEMENT.landDip, 3.2)
        if (impact > 7.5) player.addShake(Math.min(0.5, (impact - 7.5) * 0.06))
        context.events.emit('player:land', {
          speed: impact,
          surface: currentSurface(),
          pos: player.pos,
        })
        if (impact > 13) player.damage((impact - 13) * 7, null)
        stridePhase = 0.35
      }
      airTime = 0
      maxFall = 0
      if (
        player.pos.x <= WORLD_BOUNDS.quayX - 1.2 &&
        player.pos.y > -0.5
      ) {
        lastSafe.x = player.pos.x
        lastSafe.y = player.pos.y
        lastSafe.z = player.pos.z
      }
    } else {
      airTime += dt
      maxFall = Math.max(maxFall, -player.vel.y)
    }
    wasOnGround = player.onGround

    if (player.pos.y < WORLD_BOUNDS.seaY - 2.2) {
      player.pos.x = lastSafe.x
      player.pos.y = lastSafe.y
      player.pos.z = lastSafe.z
      player.vel.x = 0
      player.vel.y = 0
      player.vel.z = 0
      player.onGround = true
      wasOnGround = true
      shake = 0.6
      player.yaw += Math.PI
      player.damage(12, null)
      context.events.emit('player:rescued', {})
    }

    player.speed = Math.hypot(player.vel.x, player.vel.z)

    const stride = player.crouching
      ? PLAYER_MOVEMENT.stride.crouch
      : player.sprinting
        ? PLAYER_MOVEMENT.stride.sprint
        : PLAYER_MOVEMENT.stride.walk
    if (player.onGround && player.speed > 0.5) {
      const prev = stridePhase
      stridePhase += (player.speed * dt) / stride
      if (Math.floor(stridePhase) > Math.floor(prev)) {
        context.events.emit('player:step', {
          surface: currentSurface(),
          sprint: player.sprinting,
          pos: player.pos,
        })
      }
    } else if (player.onGround) {
      stridePhase = damp(stridePhase, Math.round(stridePhase), 8, dt)
    }

    const bobTarget = player.onGround
      ? saturate(player.speed / PLAYER_MOVEMENT.walk) *
        (player.sprinting ? PLAYER_MOVEMENT.bobSprint : 1) *
        lerp(1, PLAYER_MOVEMENT.bobAds, player.ads) *
        (player.crouching ? 0.7 : 1)
      : 0
    bobAmount = damp(bobAmount, bobTarget, 9, dt)
    bobY = -Math.cos(stridePhase * Math.PI * 2) * PLAYER_MOVEMENT.bobY * bobAmount
    bobX = Math.sin(stridePhase * Math.PI) * PLAYER_MOVEMENT.bobX * bobAmount

    const strafe = player.vel.x * cosYaw - player.vel.z * sinYaw
    rollStrafe = damp(
      rollStrafe,
      (-strafe / PLAYER_MOVEMENT.sprint) *
        PLAYER_MOVEMENT.rollStrafe *
        lerp(1, 0.4, player.ads),
      8,
      dt
    )

    sinceDamage += dt
    if (sinceDamage > PLAYER_MOVEMENT.regenDelay && player.health < player.maxHealth) {
      player.health = Math.min(
        player.maxHealth,
        player.health + PLAYER_MOVEMENT.regenRate * dt
      )
    }

    updateCamera(dt)
    updatePost(dt)
  }

  function updateDead(dt: number): void {
    player.vel.x = damp(player.vel.x, 0, 5, dt)
    player.vel.z = damp(player.vel.z, 0, 5, dt)
    player.vel.y -= PLAYER_MOVEMENT.gravity * dt
    try {
      const result = context.physics.moveCapsule(
        player.pos,
        player.vel,
        dt,
        PLAYER_DIMENSIONS.radius,
        0.6,
        wasOnGround
      )
      wasOnGround = !!(result && result.onGround)
    } catch {
      // ignore
    }
    if (player.pos.y < WORLD_BOUNDS.seaY - 1) {
      player.pos.y = WORLD_BOUNDS.seaY - 1
      player.vel.y = 0
    }
    player.speed = 0
    player.sprinting = false
    bobAmount = damp(bobAmount, 0, 10, dt)
    bobX *= 0.9
    bobY *= 0.9
  }

  function updateCamera(dt: number): void {
    let targetEye = player.crouching
      ? PLAYER_DIMENSIONS.crouchEye
      : PLAYER_DIMENSIONS.eye
    let deathRoll = 0
    let deathPitch = 0
    if (player.alive) {
      if (dt > 0) eyeHeight = damp(eyeHeight, targetEye, PLAYER_MOVEMENT.eyeRate, dt)
      else eyeHeight = targetEye
    } else {
      const z = smoothstep(0, 0.85, deathT)
      const j = z * z
      targetEye = lerp(PLAYER_DIMENSIONS.eye, 0.22, j)
      eyeHeight = damp(eyeHeight, targetEye, 18, dt)
      // The original rolls the camera (Z) by 1.15 rad and pitches it (X) by
      // -0.25 + a small bounce as the player collapses.
      deathRoll = 1.15 * j
      deathPitch = -0.25 * z + 0.12 * Math.sin(z * Math.PI)
    }

    if (dt > 0) {
      const spring = -landDip.x * 150 - landDip.v * 17
      landDip.v += spring * dt
      landDip.x += landDip.v * dt
      landDip.x = clamp(landDip.x, -PLAYER_MOVEMENT.landDipMax, 0.05)
      recoilHold -= dt
      if (recoilHold <= 0) {
        recoilPitch = damp(recoilPitch, 0, PLAYER_MOVEMENT.recoilRecover, dt)
        recoilYaw = damp(recoilYaw, 0, PLAYER_MOVEMENT.recoilRecover, dt)
      }
      appliedPitch = damp(appliedPitch, recoilPitch, PLAYER_MOVEMENT.recoilApply, dt)
      appliedYaw = damp(appliedYaw, recoilYaw, PLAYER_MOVEMENT.recoilApply, dt)
      shake = Math.max(0, shake - PLAYER_MOVEMENT.shakeDecay * dt)
      shakeTime += dt
    }

    const sinYaw = Math.sin(player.yaw)
    const cosYaw = Math.cos(player.yaw)
    player.eye.x = player.pos.x + bobX * cosYaw
    player.eye.y = player.pos.y + eyeHeight + bobY + landDip.x
    player.eye.z = player.pos.z - bobX * sinYaw

    const pitch = clamp(player.pitch + appliedPitch, -1.55, 1.55)
    const yaw = player.yaw + appliedYaw
    const fwd = rotateByQuat(quatFromEulerYXZ(pitch, yaw, 0), 0, 0, -1)
    player.forward.x = fwd.x
    player.forward.y = fwd.y
    player.forward.z = fwd.z

    const shakeSq = shake * shake
    const t = shakeTime
    const shakePitch =
      shakeSq *
      PLAYER_MOVEMENT.shakePitch *
      (Math.sin(t * 43.1) + 0.6 * Math.sin(t * 71.7 + 1.3))
    const shakeYaw =
      shakeSq *
      PLAYER_MOVEMENT.shakeYaw *
      (Math.sin(t * 37.3 + 2.1) + 0.6 * Math.sin(t * 83.9))
    const shakeRoll =
      shakeSq *
      PLAYER_MOVEMENT.shakeRoll *
      (Math.sin(t * 29.7 + 0.7) + 0.5 * Math.sin(t * 61.3 + 4))

    const finalPitch = pitch + shakePitch + deathPitch + landDip.x * 0.12
    const finalYaw = yaw + shakeYaw
    const finalRoll = rollStrafe + shakeRoll + deathRoll + bobX * 0.35

    if (!context.params || !context.params.fov) {
      const targetFov = lerp(
        player.baseFov + (player.sprinting ? PLAYER_MOVEMENT.fovSprint : 0),
        PLAYER_MOVEMENT.fovAds,
        player.ads
      )
      currentFov =
        dt > 0
          ? damp(
              currentFov,
              targetFov,
              player.ads > 0.02 && player.ads < 0.98 ? 30 : 7,
              dt
            )
          : targetFov
    }

    const fovOverride = context.params && context.params.fov ? +context.params.fov : null
    camera.setPose(
      player.eye,
      finalPitch,
      finalYaw,
      finalRoll,
      fovOverride ?? currentFov
    )
  }

  function updatePost(dt: number): void {
    hurtPulse = Math.max(0, hurtPulse - dt * 1.9)
    player.hurtPulse = hurtPulse
    const target = player.alive
      ? smoothstep(0.55, 0.12, player.health / player.maxHealth)
      : 1
    lowHealth = damp(lowHealth, target, 4, dt)
    const p = post()
    p.damage = hurtPulse
    p.lowHealth = lowHealth
    p.ads = player.ads
  }

  return player
}

/** Build a canvas camera config from the player camera state. */
export function cameraConfigFromState(
  camera: CameraState,
  fovOverride?: number | null
): {
  x: number
  y: number
  z: number
  target: { x: number; y: number; z: number }
  up: { x: number; y: number; z: number }
  fov: number
  near: number
  far: number
} {
  const fovDeg = fovOverride ?? camera.fov
  return {
    x: camera.eye.x,
    y: camera.eye.y,
    z: camera.eye.z,
    target: {
      x: camera.eye.x + camera.forward.x,
      y: camera.eye.y + camera.forward.y,
      z: camera.eye.z + camera.forward.z,
    },
    up: { x: camera.up.x, y: camera.up.y, z: camera.up.z },
    fov: (fovDeg * Math.PI) / 180,
    near: 0.08,
    far: 900,
  }
}
