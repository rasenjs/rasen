/**
 * Game runtime — builds the shared game context (world, physics, effects,
 * audio, input, player, combat, weapon, enemies, HUD, menus, flow) and runs
 * the per-frame simulation. The original's `src/app/runtime.js` boot order and
 * frame loop are reproduced here; `main.tsx`'s heartbeat calls `update(dt)`.
 */

import type { CameraConfig } from '@rasenjs/gfx'
import { ref } from '@rasenjs/reactive-signals'
import { PLAYER_DIMENSIONS, type QualityPreset } from './config.ts'
import { chooseQuality } from './tools/quality.ts'
import { createRandom, type Random } from './tools/random.ts'
import { createEventBus, type EventBus } from './tools/events.ts'
import { createPhysics, type Physics, type Vec3 } from './port/physics.ts'
import { getLevel, type LevelData } from './port/index.ts'
import { createBackdrop, type BackdropState } from './port/backdrop.ts'
import { createGroundState } from './port/ground-state.ts'
import type { GroundState } from './port/ground-types.ts'
import { createEffects, type Effects, type SmokeOptions } from './effects/index.ts'
import {
  createAudio,
  createSilentAudio,
  type AudioContextLike,
  type AudioEngine,
} from './audio/index.ts'
import { createInput, type InputState } from './player/input.ts'
import {
  cameraConfigFromState,
  createCameraState,
  createPlayer,
  type CameraState,
  type PlayerContext,
  type PlayerState,
} from './player/player.ts'
import { createCombat, type Combat } from './player/combat.ts'
import {
  createWeaponRig,
  type WeaponContext,
  type WeaponPlayer,
  type WeaponRig,
} from './rifle/rig.ts'
import type { Quat, Vec3 as WeaponVec3 } from './rifle/math.ts'
import { getMaterial } from './materials/index.ts'
import { postParams, type PostParams } from './post/index.ts'
import { GULL_TUNING, HOUND_TUNING, type EnemyHooks } from './enemies/index.ts'
import { createHUD, type HudState } from './ui/hud.ts'
import type { MenusState } from './ui/menus.ts'
import { createEnemySystem, type EnemySystem } from './enemies/system.ts'
import { createGameFlow, type GameFlow } from './flow.ts'

/** Game runtime facade returned by {@link getGame}. */
export interface GameRuntime {
  params: Record<string, string | undefined>
  events: EventBus
  rng: Random
  time: { t: number; dt: number; frame: number; real: number }
  quality: QualityPreset
  level: LevelData
  physics: Physics
  ground: GroundState
  backdrop: BackdropState
  fx: Effects
  audio: AudioEngine
  input: InputState
  player: PlayerState
  combat: Combat
  weapon: WeaponRig
  enemies: EnemySystem
  hud: HudState
  menus: MenusState
  game: GameFlow
  camera: CameraState
  /** Reactive frame counter — read it to subscribe to per-frame camera changes. */
  cameraTick: { value: number }
  render: { post: PostParams }
  update(dt: number): void
  cameraConfig(): CameraConfig
  stats(): Record<string, unknown>
}

declare global {
  interface Window {
    __G: Record<string, unknown>
    __stats: () => Record<string, unknown>
  }
}

let runtime: GameRuntime | null = null

/** Return (creating on first use) the singleton game runtime. */
export function getGame(): GameRuntime {
  if (!runtime) runtime = createGameRuntime()
  return runtime
}

function createGameRuntime(): GameRuntime {
  const existing = (typeof window !== 'undefined' ? window.__G : undefined) as
    | Record<string, unknown>
    | undefined
  const params: Record<string, string | undefined> =
    (existing?.params as Record<string, string | undefined> | undefined) ??
    Object.fromEntries(new URLSearchParams(location.search))
  // Bare flags (`?shot`, `?autostart`, `?noaudio`, `?noweapon`) parse as `''`;
  // normalize them to `'1'` so truthiness checks work like the docs promise.
  for (const flag of ['shot', 'autostart', 'noaudio', 'noweapon']) {
    if (flag in params && params[flag] === '') params[flag] = '1'
  }
  const benchmark = !!params.bench || location.hash === '#bench'
  if (benchmark) {
    params.noaudio = '1'
    params.autostart = '1'
  }
  const events =
    (existing?.events as EventBus | undefined) ?? createEventBus()
  const rng =
    (existing?.rng as Random | undefined) ?? createRandom(+(params.seed || 4207))
  const quality =
    (existing?.quality as QualityPreset | undefined) ??
    chooseQuality(params.q || (params.shot ? 'test' : ''))
  const time = { t: 0, dt: 0, frame: 0, real: 0 }
  // Reactive frame counter: the canvas camera prop is a reactive getter, so
  // `cameraConfig()` must read a signal that changes every frame.
  const frameTick = ref(0)

  // --- world ----------------------------------------------------------------

  const level = getLevel()
  const backdrop = createBackdrop({ showcase: false })
  const ground = createGroundState()
  const physics = createPhysics({
    groundSurfaceAt: (x, z) => level.groundSurfaceAt(x, z),
  })
  for (const box of level.collisionBoxes) {
    physics.addBox(
      { x: box.min[0], y: box.min[1], z: box.min[2] },
      { x: box.max[0], y: box.max[1], z: box.max[2] },
      {
        surface: box.surface,
        noNav: box.noNav,
        playerOnly: box.playerOnly,
        bulletOnly: box.bulletOnly,
      }
    )
  }
  for (const collider of backdrop.colliders) {
    physics.addBox(
      { x: collider.min[0], y: collider.min[1], z: collider.min[2] },
      { x: collider.max[0], y: collider.max[1], z: collider.max[2] },
      { surface: 'metal', tag: 'backdrop', noNav: !!collider.noNav }
    )
  }
  physics.build()

  // --- input / camera / player ---------------------------------------------

  const input = createInput({ events, params })
  const camera = createCameraState()
  if (params.fov) camera.fov = +params.fov
  const post = postParams
  const render = {
    post,
    setQuality(preset: QualityPreset) {
      Object.assign(quality, preset)
      const hook = (
        globalThis as {
          __saltlineRender?: { setQuality?: (q: QualityPreset) => void }
          __saltlinePost?: { setQuality?: (q: QualityPreset) => void }
        }
      )
      if (hook.__saltlineRender?.setQuality) hook.__saltlineRender.setQuality(preset)
      else hook.__saltlinePost?.setQuality?.(preset)
    },
  }
  const playerContext: PlayerContext = {
    camera,
    input,
    physics,
    level,
    ground,
    events,
    params,
    render,
  }
  const player = createPlayer(playerContext)

  // --- effects --------------------------------------------------------------

  const fx = createEffects({
    raycast: (origin, dir, maxDist) => physics.raycast(origin, dir, maxDist),
    isPuddle: (x, z) => ground.isPuddle(x, z),
    getMaterialColor: (name) => {
      try {
        return getMaterial(name).tint
      } catch {
        return null
      }
    },
    events,
    cameraPos: { x: 0, y: PLAYER_DIMENSIONS.eye, z: 0 },
    getPlayerPos: () => player.pos,
  })

  // --- enemies / combat -----------------------------------------------------

  let combat: Combat | null = null
  const hooks: EnemyHooks = {
    onSpawn(state) {
      events.emit('enemy:spawn', { enemy: state })
    },
    onHit(state, point, part) {
      events.emit('enemy:hit', { enemy: state, point, part })
    },
    onKilled(state, pos, type) {
      events.emit('enemy:killed', { enemy: state, pos, type })
    },
    onTelegraph(state, type, telegraphTime, pos, melee) {
      events.emit('enemy:telegraph', {
        enemy: state,
        type,
        time: telegraphTime,
        pos,
        melee,
      })
    },
    onFire(state, pos, dir, type) {
      events.emit('enemy:fire', { enemy: state, pos, dir, type })
      if (type === 'hound') {
        combat?.enemyShot(pos, dir, {
          damage: HOUND_TUNING.shotDamage,
          range: 200,
        })
      }
    },
    onMelee(state, pos) {
      events.emit('enemy:melee', { enemy: state, pos })
    },
    onStep(state, pos, type, speed, crash) {
      events.emit('enemy:step', { enemy: state, pos, type, speed, crash })
    },
    onAlert(state, noise) {
      events.emit('enemy:alert', { enemy: state, noise })
    },
    onSmoke(_state, pos, opts) {
      fx.smoke(pos, opts)
    },
    onSparks(_state, pos, dir, count) {
      fx.sparks(pos, dir, count)
    },
    onDebris(_state, pos, opts) {
      fx.debris(pos, { count: opts.count })
    },
    onExplosion(_state, pos, scale) {
      fx.explosion(pos, scale)
      combat?.explode(pos, GULL_TUNING.explodeRadius, GULL_TUNING.explodeDamage, 'enemy')
    },
    onDust(_state, pos, dir) {
      fx.dust(pos, dir)
    },
    onMuzzleFlash(_state, pos, dir, opts) {
      fx.muzzleFlash(pos, dir, { scale: opts.scale })
    },
    onTracer(_state, from, to, opts) {
      fx.tracer(from, to, {
        color: opts.color,
        speed: opts.speed,
        width: opts.width,
      })
    },
  }

  const enemies = createEnemySystem({
    physics,
    player,
    events,
    rng: createRandom(+(params.eseed || 9001)),
    coverPoints: level.coverPoints,
    hooks,
  })
  enemies.manager.fireBolt = (from, dir, state) => enemies.fireBolt(from, dir, state)
  enemies.manager.addWreck = (state) => enemies.addWreck(state)
  enemies.manager.retire = (state) => enemies.retire(state)

  combat = createCombat({ physics, enemies, player, events })

  // --- weapon ---------------------------------------------------------------

  const weaponCamera = {
    get fov() {
      return camera.fov
    },
    quaternion: camera.quaternion as unknown as Quat,
    position: camera.eye as unknown as WeaponVec3,
  }
  const weaponContext: WeaponContext = {
    input,
    player: player as unknown as WeaponPlayer,
    events,
    fx: {
      tracer: (from, to) => fx.tracer(from, to),
      shell: (pos, vel) => fx.shell(pos, vel),
      smoke: (pos, opts) => fx.smoke(pos, opts as SmokeOptions),
    },
    combat: {
      playerShot: (origin, dir, opts) =>
        combat!.playerShot(origin as unknown as Vec3, dir as unknown as Vec3, opts) as unknown as {
          point?: WeaponVec3
        } | null,
    },
    render: {
      lightPool: {
        flash: () => {},
      },
    },
    camera: weaponCamera,
    viewCamera: { fov: PLAYER_DIMENSIONS.viewFov },
    rng: () => rng(),
  }
  const weapon = createWeaponRig('pac9', weaponContext)
  playerContext.weapon = weapon

  // --- audio ----------------------------------------------------------------

  const gameStateRef = { state: 'title' }
  events.on('game:state', (payload) => {
    const p = payload as { state?: string } | undefined
    if (p && p.state) gameStateRef.state = p.state
  })

  let currentAudio: AudioEngine = createSilentAudio()
  let pendingIntensity: number | null = null
  let pendingPaused: boolean | null = null
  let pendingVolume: number | null = null
  const audioContext: AudioContextLike = {
    events,
    params,
    game: gameStateRef,
    camera: { matrixWorld: camera.matrixWorld },
    level: { interiorBoxes: level.interiorBoxes, objectives: level.objectives },
    enemies: { list: enemies.list },
    ground: { isPuddle: (x, z) => ground.isPuddle(x, z) },
  }
  const audioReady = createAudio(audioContext)
    .then(async (engine) => {
      currentAudio = engine
      if (pendingIntensity !== null) engine.setIntensity(pendingIntensity)
      if (pendingPaused !== null) engine.setPaused(pendingPaused)
      if (pendingVolume !== null) engine.setVolume(pendingVolume)
      try {
        await engine.ready
      } catch {
        // ignore
      }
    })
    .catch((error) => {
      console.error('[audio] init failed', error)
    })
  const audio: AudioEngine = {
    get silent() {
      return currentAudio.silent
    },
    get ctx() {
      return currentAudio.ctx
    },
    get names() {
      return currentAudio.names
    },
    get intensity() {
      return currentAudio.intensity
    },
    get interior() {
      return currentAudio.interior
    },
    resume: () => currentAudio.resume(),
    play: (name, opts) => currentAudio.play(name, opts),
    loop: (name, opts) => currentAudio.loop(name, opts),
    update: (dt) => currentAudio.update(dt),
    ready: audioReady,
    setIntensity: (value) => {
      pendingIntensity = value
      currentAudio.setIntensity(value)
    },
    setInterior: (value) => currentAudio.setInterior(value),
    setVolume: (value) => {
      pendingVolume = value
      currentAudio.setVolume(value)
    },
    setPaused: (paused) => {
      pendingPaused = paused
      currentAudio.setPaused(paused)
    },
    stopAll: () => currentAudio.stopAll?.(),
    debug: () => currentAudio.debug(),
  }

  // --- HUD / flow -----------------------------------------------------------

  const hud = createHUD({ events, player, weapon, camera, input, time })
  const game = createGameFlow({
    params,
    events,
    rng,
    time,
    camera,
    player,
    level,
    physics,
    input,
    weapon,
    enemies,
    combat,
    fx,
    audio,
    hud,
    render,
    quality,
  })
  const menus = game.menus

  // --- debug hooks ----------------------------------------------------------

  const g = (existing ?? {}) as Record<string, unknown>
  if (typeof window !== 'undefined') window.__G = g
  Object.assign(g, {
    params,
    events,
    rng,
    time,
    quality,
    level,
    physics,
    ground,
    backdrop,
    fx,
    audio,
    input,
    player,
    combat,
    weapon,
    enemies,
    hud,
    menus,
    game,
    cameraState: camera,
    cameraConfig,
    viewCamera: { fov: PLAYER_DIMENSIONS.viewFov },
    mats: { get: getMaterial },
    render: { ...((g.render as Record<string, unknown> | undefined) ?? {}), ...render },
  })
  if (g.camera && typeof g.camera === 'object') {
    ;(g.camera as Record<string, unknown>).fov = camera.fov
  } else {
    g.camera = { fov: camera.fov }
  }

  let averageFrameSeconds = 0
  const originalStats =
    typeof window !== 'undefined' ? window.__stats : undefined
  if (typeof window !== 'undefined') {
    window.__stats = () => ({
      ...(originalStats ? originalStats() : {}),
      fps: averageFrameSeconds ? +(1 / averageFrameSeconds).toFixed(1) : 0,
      state: game.state,
      enemies: enemies.stats(),
      health: player.health,
      relays: game.run.cut,
    })
  }

  // --- autostart / noweapon -------------------------------------------------

  if (params.shot || params.autostart) {
    try {
      game.start({ skipIntro: true })
    } catch (error) {
      console.error('[boot] game.start failed', error)
    }
  }
  if (params.noweapon) weapon.setVisible(false)

  // --- frame update ---------------------------------------------------------

  const updateErrors: Record<string, number> = {}
  let weaponWetness = 1

  function guard<T extends unknown[]>(name: string, fn: (...args: T) => void, ...args: T): void {
    try {
      fn(...args)
    } catch (error) {
      if (!updateErrors[name]) {
        updateErrors[name] = 1
        console.error(
          `[loop] ${name} threw: ${(error as Error)?.stack || String(error)}`
        )
      }
    }
  }

  // `Effects.update` is a class method that reads `this`; bind it once instead
  // of allocating a closure every frame.
  const fxUpdate = fx.update.bind(fx)

  function update(dt: number): void {
    const step = params.dt ? +params.dt : dt
    time.dt = step
    time.t += step
    time.real = performance.now() / 1000
    time.frame++
    frameTick.value++
    guard('input', input.update, step)
    let active = false
    try {
      active =
        game.update(step) !== false &&
        game.state !== 'title' &&
        game.state !== 'paused'
    } catch (error) {
      if (!updateErrors.game) {
        updateErrors.game = 1
        console.error(
          `[loop] game.update threw: ${(error as Error)?.stack || String(error)}`
        )
      }
    }
    if (active) {
      guard('player', player.update, step)
      guard('weapon', weapon.update, step)
      guard('enemies', enemies.update, step)
    }
    const interior = level.interiorBoxes && level.interiorBoxes[0]
    if (interior) {
      const p = camera.eye
      const inside =
        p.x > interior.min.x &&
        p.x < interior.max.x &&
        p.z > interior.min.z &&
        p.z < interior.max.z &&
        p.y < interior.max.y
      weaponWetness +=
        ((inside ? 0.3 : 1) - weaponWetness) *
        Math.min(1, step * (inside ? 0.25 : 0.6))
      guard('wetness', weapon.setWetness, weaponWetness)
    }
    if (game.state !== 'paused') {
      guard('fx', fxUpdate, step, camera.eye)
      guard('ground', ground.update, step)
      guard('level', level.update, step)
      guard('backdrop', backdrop.update, step)
    }
    guard('audio', audio.update, step)
    guard('hud', hud.update, step)
    if (params.noweapon) weapon.setVisible(false)
    guard('input-end', input.endFrame)
    averageFrameSeconds = averageFrameSeconds
      ? averageFrameSeconds * 0.95 + step * 0.05
      : step
    if (g.camera && typeof g.camera === 'object') {
      const scene = g.scene as { fovOverride?: { value?: number | null } } | undefined
      ;(g.camera as Record<string, unknown>).fov =
        scene?.fovOverride?.value ?? camera.fov
    }
  }

  function cameraConfig(): CameraConfig {
    // Track the frame tick so the canvas camera subscription re-runs each frame.
    void frameTick.value
    const gg = (typeof window !== 'undefined' ? window.__G : undefined) as
      | Record<string, unknown>
      | undefined
    const scene = gg?.scene as
      | { fovOverride?: { value?: number | null } }
      | undefined
    const fovOverride = scene?.fovOverride?.value ?? null
    return cameraConfigFromState(camera, fovOverride)
  }

  function stats(): Record<string, unknown> {
    return {
      fps: averageFrameSeconds ? +(1 / averageFrameSeconds).toFixed(1) : 0,
      state: game.state,
      enemies: enemies.stats(),
      health: player.health,
      relays: game.run.cut,
    }
  }

  return {
    params,
    events,
    rng,
    time,
    quality,
    level,
    physics,
    ground,
    backdrop,
    fx,
    audio,
    input,
    player,
    combat,
    weapon,
    enemies,
    hud,
    menus,
    game,
    camera,
    cameraTick: frameTick,
    render,
    update,
    cameraConfig,
    stats,
  }
}
