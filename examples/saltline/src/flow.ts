/**
 * Mission progression, relay objectives, waves, extraction and game states.
 *
 * Port of the original Saltline `src/game/flow.js`, extended with the
 * Mission / Holdout modes and Standard / Hard / Brutal difficulties exposed on
 * the title screen.
 */

import { ref, type SignalRef } from '@rasenjs/reactive-signals'
import { clamp, damp, saturate, smoothstep } from './tools/math.ts'
import type { EventBus } from './tools/events.ts'
import type { Random } from './tools/random.ts'
import type { QualityPreset } from './config.ts'
import type { PostParams } from './post/index.ts'
import type { AudioEngine } from './audio/index.ts'
import type { Effects } from './effects/index.ts'
import type { WeaponRig } from './rifle/rig.ts'
import type { InputState } from './player/input.ts'
import type { CameraState, PlayerState } from './player/player.ts'
import type { LevelData, Objective } from './port/index.ts'
import type { Physics, Vec3 } from './port/physics.ts'
import type { Combat } from './player/combat.ts'
import type { EnemySystem } from './enemies/system.ts'
import type { EnemySpawnOptions } from './enemies/index.ts'
import type { HudState } from './ui/hud.ts'
import {
  createMenus,
  type Difficulty,
  type GameMode,
  type MenusState,
} from './ui/menus.ts'

/** Flow timing and scoring constants. */
export const GAME_FLOW = {
  introSeconds: 3.5,
  retryIntroSeconds: 1.3,
  interactRange: 2.2,
  interactFacing: 0.45,
  cutSeconds: 2.4,
  patrol: {
    gull: 2,
    hound: 1,
  },
  waves: [
    { gull: 3, hound: 1 },
    { gull: 3, hound: 2 },
    { gull: 4, hound: 3 },
  ],
  maxAlive: 9,
  spawnStagger: 0.85,
  spawnFar: 18,
  pursuitEvery: 7,
  pursuitMinAlive: 4,
  pursuitExtra: 5,
  titleSpeed: 1.15,
  titleFov: 50,
}

/** Per-difficulty enemy stats and spawn tuning. */
export const DIFFICULTY_TUNING: Record<
  Difficulty,
  { enemyDamage: number; enemyHp: number; waveScale: number }
> = {
  standard: { enemyDamage: 1, enemyHp: 1, waveScale: 1 },
  hard: { enemyDamage: 1.35, enemyHp: 1.25, waveScale: 1.15 },
  brutal: { enemyDamage: 1.8, enemyHp: 1.5, waveScale: 1.3 },
}

const DIRECTIONS = [
  'NORTH',
  'NORTH-EAST',
  'EAST',
  'SOUTH-EAST',
  'SOUTH',
  'SOUTH-WEST',
  'WEST',
  'NORTH-WEST',
]

const RADIO_LINES = {
  intro:
    'Breacher, this is Control. The Harbormaster holds the berth. Cut its three uplinks \u2014 yard, shed, quay.',
  contact: 'It has seen you. Gulls fly, Hounds walk. Put them down.',
  cut: [
    'One relay dark. It felt that \u2014 machines inbound.',
    'Two dark. It is throwing everything it has left at you.',
  ],
  all: 'All three dark. The boat is holding at the quay ladder, south end. Run.',
  low: 'You are hit hard. Get behind steel and breathe.',
  done: 'Breacher is aboard. Saltline is dark. Good work.',
}

/** High-level game state machine values. */
export type GameState = 'title' | 'intro' | 'playing' | 'paused' | 'dead' | 'complete'

/** Progress state of one relay objective. */
export interface RelayState {
  o: Objective
  id: string
  short: string
  t: number
  cut: boolean
  cutting: boolean
}

/** Pending enemy spawn entry. */
export interface SpawnQueueItem {
  type: 'gull' | 'hound'
  pos: Vec3
  at: number
  tries?: number
}

/** Per-run progress: timers, relays, kills and score. */
export interface RunState {
  time: number
  retries: number
  relays: RelayState[]
  cut: number
  allCut: boolean
  queue: SpawnQueueItem[]
  waveHot: number
  alertT: number
  pursuitT: number
  pursuitLeft: number
  contactSaid: boolean
  lowSaid: boolean
  extractHint: number
  intensity: number
  used: Map<unknown, number>
  holdoutWave: number
  holdoutNext: number
}

/** Systems that the game flow orchestrates. */
export interface GameFlowContext {
  params: Record<string, string | undefined>
  events: EventBus
  rng: Random
  time: { t: number; dt: number; frame: number; real: number }
  camera: CameraState
  player: PlayerState
  level: LevelData
  physics: Physics
  input: InputState
  weapon: WeaponRig
  enemies: EnemySystem
  combat: Combat
  fx: Effects
  audio: AudioEngine
  hud: HudState
  render: { post: PostParams }
  quality: QualityPreset
}

/** Public game-flow API. */
export interface GameFlow {
  state: GameState
  flow: typeof GAME_FLOW
  run: RunState
  menus: MenusState
  relayStates: SignalRef<Record<string, string>>
  start(opts?: { skipIntro?: boolean; quick?: boolean }): void
  pause(): void
  resume(): void
  update(dt: number): boolean
  debugCut(): void
}

interface Cinematic {
  pos: Vec3[]
  look: Vec3[]
  len: number
  t: number
}

function catmullRom(points: Vec3[], t: number, out: Vec3): Vec3 {
  const last = points.length - 1
  const scaled = clamp(t, 0, 1) * last
  const i = Math.min(last - 1, Math.floor(scaled))
  const f = scaled - i
  const p0 = points[Math.max(0, i - 1)]
  const p1 = points[i]
  const p2 = points[i + 1]
  const p3 = points[Math.min(last, i + 2)]
  const f2 = f * f
  const f3 = f2 * f
  const k = (a: number, b: number, c: number, d: number): number =>
    0.5 *
    (2 * b +
      (-a + c) * f +
      (2 * a - 5 * b + 4 * c - d) * f2 +
      (-a + 3 * b - 3 * c + d) * f3)
  out.x = k(p0.x, p1.x, p2.x, p3.x)
  out.y = k(p0.y, p1.y, p2.y, p3.y)
  out.z = k(p0.z, p1.z, p2.z, p3.z)
  return out
}

/** Create the mission flow controller wired to `context`. */
export function createGameFlow(context: GameFlowContext): GameFlow {
  const post = context.render.post
  const baseSaturation = typeof post.saturation === 'number' ? post.saturation : 1
  const player = context.player
  const level = context.level
  const hud = context.hud
  const input = context.input

  const safeCall = <T extends object>(
    target: T | null | undefined,
    method: string,
    ...args: unknown[]
  ): unknown => {
    try {
      const fn = (target as Record<string, unknown> | null | undefined)?.[method]
      if (typeof fn === 'function') return (fn as (...a: unknown[]) => unknown).apply(target, args)
    } catch (error) {
      console.error(`[game] ${method} threw`, error)
    }
    return undefined
  }

  const relayStates = ref<Record<string, string>>({})

  const run: RunState = {
    time: 0,
    retries: 0,
    relays: [],
    cut: 0,
    allCut: false,
    queue: [],
    waveHot: 0,
    alertT: 0,
    pursuitT: 0,
    pursuitLeft: 0,
    contactSaid: false,
    lowSaid: false,
    extractHint: 0,
    intensity: 0.15,
    used: new Map(),
    holdoutWave: 0,
    holdoutNext: 0,
  }

  let stateTimer = 0
  let introSeconds = GAME_FLOW.introSeconds
  let introCardShown = false
  let introRadioShown = false
  let pauseGuard = 0
  let wasLocked = false
  let lastLookMode = ''
  let lockHintDelay = 0.8
  const titlePos: Vec3 = { x: 0, y: 0, z: 0 }
  const titleLook: Vec3 = { x: 0, y: 0, z: 0 }
  const cinematic: Cinematic = { pos: [], look: [], len: 1, t: 0 }

  const objectives = (): Objective[] => (level && level.objectives) || []

  const flow: GameFlow = {
    state: 'title',
    flow: GAME_FLOW,
    run,
    menus: null as unknown as MenusState,
    relayStates,
    start(opts = {}) {
      startRun({ skipIntro: !!opts.skipIntro, quick: !!opts.quick })
    },
    pause() {
      pauseGame()
    },
    resume() {
      resumeGame(false)
    },
    update,
    debugCut() {
      const relay = run.relays.find((r) => !r.cut)
      if (relay) cutRelay(relay)
    },
  }

  const menus = createMenus({
    events: context.events,
    input: context.input,
    player: context.player,
    audio: context.audio,
    params: context.params,
    quality: context.quality,
    actions: {
      deploy() {
        safeCall(context.audio, 'resume')
        input.requestLock()
        startRun({})
      },
      resume() {
        resumeGame(true)
      },
      restart() {
        safeCall(context.audio, 'resume')
        input.requestLock()
        run.retries++
        startRun({ quick: true, keepRetries: true })
      },
      retry() {
        safeCall(context.audio, 'resume')
        input.requestLock()
        run.retries++
        startRun({ quick: true, keepRetries: true })
      },
      redeploy() {
        safeCall(context.audio, 'resume')
        input.requestLock()
        startRun({ quick: true })
      },
    },
  })
  flow.menus = menus
  menus.applySettings()

  function currentMode(): GameMode {
    return menus.mode.value
  }

  function currentDifficulty(): Difficulty {
    return menus.difficulty.value
  }

  function setState(next: GameState): void {
    const prev = flow.state
    if (next === prev) return
    flow.state = next
    stateTimer = 0
    context.events.emit('game:state', { state: next, prev })
  }

  function buildCinematic(): void {
    const path = (level && level.cinematicPath) || []
    cinematic.pos = path.map((shot) => ({
      x: shot.pos[0],
      y: shot.pos[1],
      z: shot.pos[2],
    }))
    cinematic.look = path.map((shot) => ({
      x: shot.look[0],
      y: shot.look[1],
      z: shot.look[2],
    }))
    if (cinematic.pos.length < 2) {
      const start = (level && level.playerStart && level.playerStart.pos) || { x: 0, y: 0, z: 0 }
      cinematic.pos = [
        { x: start.x, y: 2.2, z: start.z },
        { x: start.x + 8, y: 2, z: start.z },
      ]
      cinematic.look = [
        { x: start.x + 30, y: 2.5, z: start.z - 2 },
        { x: start.x + 40, y: 3, z: start.z - 2 },
      ]
    }
    let length = 0
    for (let i = 1; i < cinematic.pos.length; i++) {
      const a = cinematic.pos[i]
      const b = cinematic.pos[i - 1]
      length += Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
    }
    cinematic.len = Math.max(length, 4)
  }

  function updateTitle(dt: number): void {
    const duration = Math.max(26, cinematic.len / GAME_FLOW.titleSpeed)
    cinematic.t += dt
    if (cinematic.t >= duration) cinematic.t = 0
    const y = cinematic.t / duration
    const progress = y * y * (3 - 2 * y) * 0.25 + y * 0.75
    const t = context.time.t
    catmullRom(cinematic.pos, progress, titlePos)
    catmullRom(cinematic.look, progress, titleLook)
    titlePos.x += Math.sin(t * 0.31) * 0.05
    titlePos.y += Math.sin(t * 0.43 + 1.7) * 0.035
    titlePos.z += Math.sin(t * 0.27 + 0.6) * 0.05
    titleLook.y += Math.sin(t * 0.19) * 0.12
    titleLook.x += Math.sin(t * 0.13 + 2) * 0.2
    const fov = context.params.fov ? context.camera.fov : GAME_FLOW.titleFov
    context.camera.setLookAt(titlePos, titleLook, Math.sin(t * 0.21) * 0.006, fov)
    post.fade = Math.max(
      1 - smoothstep(0, 1.8, cinematic.t),
      smoothstep(duration - 1.6, duration, cinematic.t)
    )
  }

  function setRelayState(objective: Objective, state: string): void {
    const next = { ...relayStates.value, [objective.id]: state }
    relayStates.value = next
  }

  function resetRun(): void {
    safeCall(context.enemies, 'clear')
    safeCall(context.fx, 'clear')
    safeCall(context.combat, 'reset')
    safeCall(context.weapon, 'reset')
    run.time = 0
    run.cut = 0
    run.allCut = false
    run.queue.length = 0
    run.waveHot = 0
    run.alertT = 0
    run.pursuitT = 0
    run.pursuitLeft = 0
    run.contactSaid = false
    run.lowSaid = false
    run.extractHint = 0
    run.holdoutWave = 0
    run.holdoutNext = 0
    run.used.clear()
    run.relays = objectives().map((objective, index) => {
      const match = /([a-z0-9])$/i.exec(String(objective.id || ''))
      const short = (match ? match[1] : String.fromCharCode(65 + index)).toUpperCase()
      setRelayState(objective, 'live')
      return {
        o: objective,
        id: objective.id || `relay_${index}`,
        short,
        t: 0,
        cut: false,
        cutting: false,
      }
    })
    player.damageScale = DIFFICULTY_TUNING[currentDifficulty()].enemyDamage
    player.reset(level.playerStart)
    if (hud.reset) hud.reset()
    post.saturation = baseSaturation
    post.flash = 0
    updateMarkers()
    hud.setRelays(0, run.relays.length)
    spawnPatrol()
  }

  function updateMarkers(): void {
    if (!hud.setMarkers) return
    const markers = run.relays
      .filter((relay) => !relay.cut)
      .map((relay) => ({
        id: relay.id,
        short: relay.short,
        label: relay.o.label || `Relay ${relay.short}`,
        pos: relay.o.pos,
        kind: 'relay',
      }))
    if (run.allCut && level.extraction) {
      markers.push({
        id: 'extract',
        short: 'EX',
        label: 'Boat',
        pos: level.extraction.pos,
        kind: 'extract',
      })
    }
    hud.setMarkers(markers)
  }

  function startRun({
    skipIntro = false,
    quick = false,
    keepRetries = false,
  }: { skipIntro?: boolean; quick?: boolean; keepRetries?: boolean } = {}): void {
    if (!keepRetries) run.retries = 0
    menus.show('none')
    menus.locationCard(false)
    safeCall(context.audio, 'setPaused', false)
    resetRun()
    safeCall(context.weapon, 'setVisible', true)
    wasLocked = false
    if (skipIntro) {
      post.fade = 0
      beginPlaying()
      return
    }
    introSeconds = quick ? GAME_FLOW.retryIntroSeconds : GAME_FLOW.introSeconds
    introCardShown = quick
    introRadioShown = quick
    player.enabled = false
    input.setGameplay(false)
    hud.show(false)
    post.fade = 1
    safeCall(context.audio, 'setIntensity', 0.15)
    setState('intro')
  }

  function beginPlaying(): void {
    player.enabled = true
    hud.show(true)
    input.setGameplay(true)
    hud.setObjective(objectiveText())
    setState('playing')
    updateLookMode(true)
    if (currentMode() === 'holdout') {
      run.holdoutNext = 1.5
      run.holdoutWave = 0
      hud.setObjective('Survive the waves')
    }
  }

  function objectiveText(): string {
    if (currentMode() === 'holdout') return 'Survive the waves'
    if (run.allCut) return 'Get to the boat'
    const remaining = run.relays.length - run.cut
    if (run.cut === 0) return 'Cut the three uplink relays'
    if (remaining === 1) return 'Cut the last relay'
    return `Cut the remaining ${remaining} relays`
  }

  function updateLookMode(force: boolean): void {
    const text = input.describeMode ? input.describeMode() : ''
    menus.setLookMode(text)
    if (!force && text === lastLookMode) return
    lastLookMode = text
    if (flow.state !== 'playing') return
    if (
      input.mode === 'drag' ||
      (input.mode === 'lock' &&
        !input.locked &&
        !context.params.shot &&
        !context.params.autostart)
    ) {
      hud.message(text, input.mode === 'drag' ? 7 : 4)
    } else if (input.locked) {
      hud.message('', 0)
    }
  }

  input.onModeChange(() => updateLookMode(false))
  context.events.on('input:lock', (payload) => {
    const p = payload as { locked?: boolean } | undefined
    if (p && p.locked) {
      wasLocked = true
      updateLookMode(false)
      return
    }
    if (flow.state === 'playing' && wasLocked) pauseGame()
    wasLocked = false
  })

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && flow.state === 'playing') pauseGame()
    })
  }

  window.addEventListener('keydown', (event) => {
    if (flow.state !== 'title' || menus.isPanelOpen()) return
    if (event.code !== 'Enter' && event.code !== 'NumpadEnter') return
    const target = event.target as HTMLElement | null
    if (target && target.tagName === 'BUTTON') return
    safeCall(context.audio, 'resume')
    input.requestLock()
    startRun({})
  })

  function pauseGame(): void {
    if (flow.state !== 'playing') return
    input.setGameplay(false)
    input.exitLock()
    safeCall(context.audio, 'setPaused', true)
    menus.setLookMode(
      input.mode === 'drag'
        ? input.describeMode()
        : input.touch
          ? ''
          : 'Resume recaptures the mouse.'
    )
    hud.show(false)
    menus.show('paused')
    pauseGuard = 0.35
    setState('paused')
  }

  function resumeGame(force: boolean): void {
    if (flow.state !== 'paused') return
    menus.show('none')
    safeCall(context.audio, 'setPaused', false)
    hud.show(true)
    input.setGameplay(true)
    wasLocked = false
    input.requestLock()
    setState('playing')
    setTimeout(() => updateLookMode(true), 700)
    void force
  }

  function spawnCandidates(type: 'gull' | 'hound'): typeof level.enemySpawns {
    const kind = type === 'gull' ? 'air' : 'ground'
    const spawns = (level && level.enemySpawns) || []
    const filtered = spawns.filter((spawn) => spawn.type === kind)
    return filtered.length ? filtered : spawns
  }

  function selectSpawn(
    type: 'gull' | 'hound',
    {
      minDist = GAME_FLOW.spawnFar,
      from = player.pos,
      preferHidden = true,
    }: { minDist?: number; from?: Vec3; preferHidden?: boolean } = {}
  ): Vec3 {
    const candidates = spawnCandidates(type)
    let best: (typeof candidates)[number] | null = null
    let bestScore = -1e9
    for (const spawn of candidates) {
      const dist = Math.hypot(spawn.pos.x - from.x, spawn.pos.z - from.z)
      let score = context.rng() * 1.5
      score +=
        dist >= minDist
          ? 2 + Math.min(1, (dist - minDist) / 30) * 0.5
          : -(minDist - dist) / 4
      if (preferHidden) {
        const probe = {
          x: spawn.pos.x,
          y: spawn.pos.y + (type === 'gull' ? 0 : 1),
          z: spawn.pos.z,
        }
        let visible = true
        try {
          visible = context.physics.lineOfSight(probe, player.eye)
        } catch {
          visible = true
        }
        if (!visible) score += 2.5
      }
      const used = run.used.get(spawn)
      if (used !== undefined && run.time - used < 6) score -= 3
      if (score > bestScore) {
        bestScore = score
        best = spawn
      }
    }
    const out: Vec3 = { x: 0, y: 0, z: 0 }
    if (best) {
      run.used.set(best, run.time)
      out.x = best.pos.x
      out.y = best.pos.y
      out.z = best.pos.z
      const dx = (context.rng() - 0.5) * 2.4
      const dz = (context.rng() - 0.5) * 2.4
      let ok = type === 'gull'
      if (!ok) {
        try {
          ok = context.physics.nav.isWalkable(out.x + dx, out.z + dz)
        } catch {
          ok = false
        }
      }
      if (ok) {
        out.x += dx
        out.z += dz
      }
    } else {
      const angle = context.rng() * Math.PI * 2
      out.x = clamp(from.x + Math.cos(angle) * 26, -34, 26)
      out.y = 0
      out.z = clamp(from.z + Math.sin(angle) * 26, -26, 24)
    }
    if (type === 'gull' && out.y < 2.5) out.y = 6 + context.rng() * 3
    return out
  }

  function spawnEnemy(
    type: 'gull' | 'hound',
    pos: Vec3,
    opts: EnemySpawnOptions = {}
  ): ReturnType<EnemySystem['spawn']> {
    let enemy: ReturnType<EnemySystem['spawn']> = null
    try {
      enemy = context.enemies.spawn(type, pos, opts)
    } catch (error) {
      console.error('[game] enemies.spawn threw', error)
    }
    if (enemy) {
      const hpScale = DIFFICULTY_TUNING[currentDifficulty()].enemyHp
      if (hpScale !== 1) enemy.hp *= hpScale
    }
    return enemy
  }

  function spawnPatrol(): void {
    const from = (level.playerStart && level.playerStart.pos) || player.pos
    for (const type of ['gull', 'hound'] as const) {
      for (let i = 0; i < GAME_FLOW.patrol[type]; i++) {
        spawnEnemy(
          type,
          selectSpawn(type, { minDist: 32, from, preferHidden: true }),
          { state: 'patrol' }
        )
      }
    }
  }

  function spawnWave(index: number): void {
    const base = GAME_FLOW.waves[Math.min(index, GAME_FLOW.waves.length - 1)]
    const diff = DIFFICULTY_TUNING[currentDifficulty()]
    let gullCount = Math.max(1, Math.round(base.gull * diff.waveScale))
    let houndCount = Math.max(1, Math.round(base.hound * diff.waveScale))
    if (currentMode() === 'holdout') {
      gullCount += Math.floor(index / 3)
      houndCount += Math.floor(index / 4)
    }
    const list: Array<'gull' | 'hound'> = []
    for (let i = 0; i < gullCount; i++) list.push('gull')
    for (let i = 0; i < houndCount; i++) {
      list.splice(Math.min(list.length, 1 + i * 2), 0, 'hound')
    }
    let sumX = 0
    let sumZ = 0
    list.forEach((type, i) => {
      const pos = selectSpawn(type)
      sumX += pos.x - player.pos.x
      sumZ += pos.z - player.pos.z
      run.queue.push({
        type,
        pos,
        at: run.time + 1.6 + i * GAME_FLOW.spawnStagger,
      })
    })
    run.waveHot = 30
    const angle = ((Math.atan2(sumX, -sumZ) * 180) / Math.PI + 360) % 360
    hud.warn('Contact \u2014 ' + DIRECTIONS[Math.round(angle / 45) % 8], 3.4)
  }

  function aliveCount(): number {
    try {
      return context.enemies.aliveCount
        ? context.enemies.aliveCount()
        : context.enemies.list.filter((enemy) => enemy.alive).length
    } catch {
      return 0
    }
  }

  function updateWaves(dt: number): void {
    const alive = aliveCount()
    for (let i = 0; i < run.queue.length; i++) {
      const item = run.queue[i]
      if (run.time < item.at) continue
      if (alive >= GAME_FLOW.maxAlive) {
        item.at = run.time + 1
        continue
      }
      const spawned = spawnEnemy(item.type, item.pos, {
        state: 'alert',
        target: player.pos,
      })
      if (!spawned && !(context.enemies as unknown as { stub?: boolean }).stub) {
        item.tries = (item.tries || 0) + 1
        if (item.tries < 6) {
          item.at = run.time + 1.5
          continue
        }
      }
      run.queue.splice(i, 1)
      safeCall(context.enemies, 'alert', player.pos, 60)
      break
    }
    if (run.allCut) {
      run.pursuitT -= dt
      if (
        run.pursuitT <= 0 &&
        run.pursuitLeft > 0 &&
        !run.queue.length &&
        alive < GAME_FLOW.pursuitMinAlive
      ) {
        run.pursuitT = GAME_FLOW.pursuitEvery
        run.pursuitLeft--
        const type: 'gull' | 'hound' = context.rng() < 0.6 ? 'gull' : 'hound'
        run.queue.push({
          type,
          pos: selectSpawn(type),
          at: run.time + 0.5,
        })
      }
      if (run.pursuitT <= 0) {
        run.pursuitT = 4
        safeCall(context.enemies, 'alert', player.pos, 90)
      }
    }
    if (currentMode() === 'holdout') {
      if (run.holdoutNext > 0) {
        run.holdoutNext -= dt
        if (run.holdoutNext <= 0) {
          spawnWave(run.holdoutWave)
          run.holdoutWave++
          hud.setObjective(`Survive \u2014 wave ${run.holdoutWave}`)
        }
      } else if (alive === 0 && !run.queue.length && run.waveHot <= 0) {
        run.holdoutNext = 2.5
      }
    }
  }

  function nearEnemy(radius: number): boolean {
    const list = (context.enemies && context.enemies.list) || []
    for (let i = 0; i < list.length; i++) {
      const enemy = list[i]
      if (
        enemy &&
        enemy.alive &&
        enemy.pos &&
        Math.hypot(enemy.pos.x - player.pos.x, enemy.pos.z - player.pos.z) < radius
      ) {
        return true
      }
    }
    return false
  }

  context.events.on('enemy:alert', () => {
    run.alertT = 10
    if (flow.state === 'playing' && !run.contactSaid) {
      run.contactSaid = true
      hud.radio(RADIO_LINES.contact, 3.2)
    }
  })
  context.events.on('player:hit', () => {
    run.alertT = Math.max(run.alertT, 8)
  })
  context.events.on('player:rescued', () => {
    if (flow.state === 'playing') hud.message('Hauled out of the water', 2.5)
  })

  function findInteractRelay(): RelayState | null {
    let best: RelayState | null = null
    let bestDist = GAME_FLOW.interactRange
    for (const relay of run.relays) {
      if (relay.cut) continue
      const dx = relay.o.pos.x - player.pos.x
      const dz = relay.o.pos.z - player.pos.z
      const dist = Math.hypot(dx, dz)
      if (dist > bestDist) continue
      if (Math.abs((relay.o.pos.y || 0) - player.pos.y) > 2.5) continue
      if (dist > 0.9) {
        const facing =
          (dx * player.forward.x + dz * player.forward.z) /
          (dist * Math.max(0.2, Math.hypot(player.forward.x, player.forward.z)))
        if (facing < GAME_FLOW.interactFacing) continue
      }
      best = relay
      bestDist = dist
    }
    return best
  }

  function updateObjectives(dt: number): void {
    const target = player.alive ? findInteractRelay() : null
    for (const relay of run.relays) {
      if (relay.cut) continue
      if (relay === target && input.down('interact')) {
        if (!relay.cutting) {
          relay.cutting = true
          setRelayState(relay.o, 'cutting')
        }
        relay.t += dt / GAME_FLOW.cutSeconds
        context.events.emit('objective:progress', {
          id: relay.id,
          t: Math.min(1, relay.t),
        })
        if (relay.t >= 1) cutRelay(relay)
      } else if (relay.t > 0) {
        relay.t = Math.max(0, relay.t - dt * 1.6)
        if (relay.cutting) {
          relay.cutting = false
          setRelayState(relay.o, 'live')
          context.events.emit('objective:progress', { id: relay.id, t: 0 })
        }
      }
    }
    if (target && !target.cut) {
      hud.setPrompt('Cut relay ' + target.short, saturate(target.t))
    } else {
      hud.setPrompt(null)
    }
    const extraction = level.extraction
    if (currentMode() !== 'holdout' && extraction && extraction.pos) {
      const dist = Math.hypot(
        extraction.pos.x - player.pos.x,
        extraction.pos.z - player.pos.z
      )
      const inZone =
        dist < (extraction.radius || 2.5) &&
        Math.abs(extraction.pos.y - player.pos.y) < 3.5
      if (inZone && run.allCut && player.alive) {
        completeMission()
      } else if (inZone && !run.allCut && run.extractHint <= 0) {
        run.extractHint = 8
        hud.message('Relays still live \u2014 the boat will not wait under fire', 3.5)
      }
      run.extractHint = Math.max(0, run.extractHint - dt)
    }
  }

  function cutRelay(relay: RelayState): void {
    relay.cut = true
    relay.cutting = false
    relay.t = 1
    run.cut++
    setRelayState(relay.o, 'cut')
    const total = run.relays.length
    context.events.emit('objective:done', {
      id: relay.id,
      index: run.cut,
      total,
    })
    hud.setRelays(run.cut, total)
    hud.setPrompt(null)
    player.addShake(0.18)
    spawnWave(run.cut - 1)
    if (run.cut >= total) {
      run.allCut = true
      run.pursuitLeft = GAME_FLOW.pursuitExtra
      run.pursuitT = 12
      context.events.emit('objective:all', {})
      hud.radio(RADIO_LINES.all, 4.5)
    } else {
      hud.radio(RADIO_LINES.cut[Math.min(run.cut - 1, RADIO_LINES.cut.length - 1)], 3.6)
    }
    hud.setObjective(objectiveText())
    updateMarkers()
  }

  context.events.on('player:dead', () => {
    if (flow.state !== 'playing' && flow.state !== 'paused') return
    input.setGameplay(false)
    input.exitLock()
    hud.setPrompt(null)
    hud.show(false)
    hud.clearRadio()
    const holdout = currentMode() === 'holdout'
    menus.setDead({
      time: run.time,
      relays: run.cut,
      total: run.relays.length,
      label: holdout ? 'Waves survived' : 'Relays cut',
      value: holdout ? String(run.holdoutWave) : `${run.cut}/${run.relays.length}`,
    })
    setState('dead')
  })

  function completeMission(): void {
    player.invulnerable = true
    player.enabled = false
    input.setGameplay(false)
    input.exitLock()
    hud.setPrompt(null)
    hud.show(false)
    context.events.emit('extraction:reached', {})
    hud.clearRadio()
    hud.radio(RADIO_LINES.done, 2.2)
    const stats = (context.combat && context.combat.stats) || {
      shots: 0,
      hits: 0,
      kills: 0,
    }
    const accuracy = stats.shots > 0 ? clamp(stats.hits / stats.shots, 0, 1) : null
    const ratingIndex =
      (run.time < 270 ? 2 : run.time < 400 ? 1 : 0) +
      (accuracy !== null && accuracy >= 0.5 ? 2 : accuracy !== null && accuracy >= 0.3 ? 1 : 0) +
      (run.retries === 0 ? 1 : 0)
    const rating = ['Messy', 'Loud', 'Steady', 'Clean', 'Sharp', 'Surgical'][ratingIndex]
    menus.setDebrief({
      time: run.time,
      accuracy,
      kills: stats.kills || 0,
      retries: run.retries,
      rating,
    })
    setState('complete')
  }

  function update(dt: number): boolean {
    stateTimer += dt
    switch (flow.state) {
      case 'title':
        updateTitle(dt)
        return false
      case 'intro':
        post.fade = 1 - smoothstep(0.25, Math.min(introSeconds, 2.6), stateTimer)
        if (!introCardShown && stateTimer > 0.5) {
          introCardShown = true
          menus.locationCard(true)
        }
        if (!introRadioShown && stateTimer > 1.3) {
          introRadioShown = true
          hud.radio(RADIO_LINES.intro, 4.2)
        }
        if (stateTimer > introSeconds - 0.6 && !hud.isShown()) {
          hud.show(true)
          hud.setObjective(objectiveText())
        }
        if (stateTimer >= introSeconds) {
          menus.locationCard(false)
          post.fade = 0
          beginPlaying()
        }
        return true
      case 'playing': {
        run.time += dt
        post.fade = damp(post.fade || 0, 0, 6, dt)
        if (pauseGuard > 0) pauseGuard -= dt
        if (input.pressed('pause')) {
          pauseGame()
          return false
        }
        updateObjectives(dt)
        if (flow.state !== 'playing') return true
        updateWaves(dt)
        run.alertT = Math.max(0, run.alertT - dt)
        run.waveHot = Math.max(0, run.waveHot - dt)
        const alive = aliveCount()
        if (run.waveHot > 0 && alive === 0 && !run.queue.length && run.waveHot < 24) {
          run.waveHot = 0
        }
        const intensity =
          run.allCut || run.queue.length || (run.waveHot > 0 && alive > 0)
            ? 1
            : run.alertT > 0 || (alive > 0 && nearEnemy(26))
              ? 0.6
              : 0.15
        if (intensity !== run.intensity) {
          run.intensity = intensity
          safeCall(context.audio, 'setIntensity', intensity)
        }
        if (
          input.mode === 'lock' &&
          !input.locked &&
          !input.touch &&
          !context.params.shot &&
          !context.params.autostart
        ) {
          lockHintDelay -= dt
          if (lockHintDelay <= 0) {
            lockHintDelay = 2
            hud.message(input.describeMode(), 2.6)
          }
        } else {
          lockHintDelay = 0.8
        }
        if (!run.lowSaid && player.alive && player.health < 30) {
          run.lowSaid = true
          hud.radio(RADIO_LINES.low, 3)
        }
        return true
      }
      case 'paused':
        if (pauseGuard > 0) pauseGuard -= dt
        else if (input.pressed('pause')) {
          if (!menus.closePanel()) resumeGame(false)
        }
        return false
      case 'dead':
        post.saturation = damp(post.saturation ?? 1, 0.12, 2.2, dt)
        post.fade = damp(post.fade || 0, 0.55, 1.4, dt)
        if (stateTimer > 1.5 && menus.getScreen() !== 'dead') {
          menus.show('dead')
          safeCall(context.audio, 'setIntensity', 0.15)
        }
        return true
      case 'complete':
        post.fade = damp(post.fade || 0, 0.72, 0.9, dt)
        post.saturation = damp(post.saturation ?? 1, baseSaturation * 0.7, 1, dt)
        if (stateTimer > 3.3 && menus.getScreen() !== 'complete') {
          menus.show('complete')
          safeCall(context.audio, 'setIntensity', 0.15)
        }
        return true
    }
    return false
  }

  buildCinematic()
  player.enabled = false
  hud.show(false)
  safeCall(context.weapon, 'setVisible', false)
  input.setGameplay(false)
  safeCall(context.audio, 'setIntensity', 0.15)
  if (!context.params.shot && !context.params.autostart) menus.show('title')

  return flow
}
