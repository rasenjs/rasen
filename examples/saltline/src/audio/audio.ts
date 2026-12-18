/**
 * WebAudio engine — port of the original Saltline `src/audio/audio.js`.
 *
 * Builds the master bus (compressor → soft limiter → volume), the reverb
 * sends with the two convolution impulse responses, the positional voice
 * pools, the looping ambience/music layers, enemy tracking and the event
 * wiring that turns game events into sounds.
 */

import { clamp, smoothstep } from '../tools/math.ts'
import {
  IMPACT_SURFACES,
  MUSIC_LAYERS,
  PRELOAD_ORDER,
  RETRY_SOUNDS,
  SOUNDS,
  SOUND_ALIASES,
  STEP_SURFACES,
  isGenerator,
  type BusName,
  type SoundDef,
} from './library.ts'
import {
  createRng,
  fadeEdges,
  hashString,
  peak,
  scale,
  type SynthResult,
  type SynthGenerator,
} from './synthesis.ts'

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface AudioVec3 {
  x: number
  y: number
  z: number
}

/** Position accepted by positional audio calls: object or `[x, y, z]`. */
export type AudioPos = AudioVec3 | readonly [number, number, number]

/** Minimal enemy descriptor used for rotor/servo loop tracking. */
export interface AudioEnemy {
  type?: string
  alive?: boolean
  pos?: AudioVec3
}

/** Game context slice the audio engine reads (events, camera, level, enemies). */
export interface AudioContextLike {
  events?: {
    on(event: string, handler: (payload: unknown) => void): unknown
  }
  params?: Record<string, string | undefined>
  game?: { state?: string }
  camera?: { matrixWorld?: { elements: ArrayLike<number> } }
  level?: {
    interiorBoxes?: Array<{ min: AudioVec3; max: AudioVec3 }>
    objectives?: Array<{ id?: string; pos?: AudioVec3 }>
  }
  enemies?: { list?: AudioEnemy[] }
  ground?: { isPuddle?: (x: number, z: number) => boolean }
}

/** Options for one-shot sound playback. */
export interface PlayOptions {
  pos?: AudioPos | null
  gain?: number
  pitch?: number
  jitter?: number
  delay?: number
  variant?: number
  ref?: number
  roll?: number
  surface?: string
}

/** Options for continuous looped sounds. */
export interface LoopOptions {
  pos?: AudioPos
  gain?: number
  pitch?: number
  fade?: number
  ref?: number
  roll?: number
  hrtf?: boolean
  bus?: BusName
  offset?: number
  _auto?: boolean
}

/** Control handle for a running loop. */
export interface LoopHandle {
  name: string
  alive: boolean
  setPos(pos: AudioPos): void
  setGain(gain: number): void
  setPitch(pitch: number): void
  stop(fade?: number): void
}

/** Snapshot of engine state for diagnostics. */
export interface AudioDebug {
  state: string
  sampleRate?: number
  buffers?: number
  queued?: number
  genMs?: number
  bootMs?: number
  voices?: number
  loops?: number
  tracked?: number
  music?: boolean
  intensity?: number
  interior?: number
  gameState?: string
  reverb?: [boolean, boolean]
}

/** Options for the offline audio self-test. */
export interface SelfTestOptions {
  seconds?: number
  interior?: boolean
}

/** Results from the offline audio self-test. */
export interface SelfTestResult {
  interior: boolean
  renderMs: number
  steps: number
  peak: number
  over: number
  nan: number
  rmsDb: number[]
  inst: AudioDebug
}

/** Public audio engine API (also implemented by the silent stub). */
export interface AudioEngine {
  silent?: boolean
  ctx?: BaseAudioContext
  autoIntensity?: boolean
  resume(): void
  play(name: string, opts?: PlayOptions): boolean
  loop(name: string, opts?: LoopOptions): LoopHandle
  update(dt: number): void
  ready: Promise<void>
  selfTest?(opts?: SelfTestOptions): Promise<SelfTestResult>
  setIntensity(value: number): void
  setInterior(value: number): void
  setVolume(value: number): void
  setPaused(paused: boolean): void
  /** Stop every one-shot voice and every non-ambience loop. */
  stopAll?(): void
  names: string[]
  readonly intensity?: number
  readonly interior?: number
  debug(): AudioDebug
}

/** Statistics for a rendered sound variant. */
export interface RenderedSound {
  name: string
  variant: number
  sr: number
  channels: number
  duration: number
  peak: number
  rms: number
  finite: boolean
  silent: boolean
}

// ---------------------------------------------------------------------------
// Internal types
// ---------------------------------------------------------------------------

interface NormalizedBuffer {
  sampleRate: number
  channels: Float32Array[]
  loop: boolean
}

interface QueueItem {
  name: string
  variant: number
  key: string
  steps: { step(): NormalizedBuffer | null } | null
}

interface Voice {
  gainNode: GainNode
  panner: PannerNode | null
  source: AudioBufferSourceNode | null
  endTime: number
  startTime: number
  name: string
  priority: number
}

interface LoopVoice extends LoopHandle {
  volumeTarget: number
  volumeCurrent: number
  posX: number
  posY: number
  posZ: number
  gainTarget: number
  gainCurrent: number
  pitchTarget: number
  pitchCurrent: number
  source: AudioBufferSourceNode | null
  gainNode: GainNode
  panner: PannerNode | null
  fadeRate: number
  distance: number
}

interface EnemyTrack {
  handle: LoopHandle | null
  type: 'gull' | 'hound'
  lastX: number
  lastY: number
  lastZ: number
  speed: number
  distance: number
  tune: number
}

interface MusicLayer {
  gainNode: GainNode
  source: AudioBufferSourceNode
  level: number
}

interface ObjectiveLoop {
  id?: string
  index: number
  pos: AudioVec3
  handle: LoopHandle
}

interface OfflineState {
  buffers: Map<string, AudioBuffer>
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const noop = (): void => {}

function toVec3(pos: AudioPos): AudioVec3 {
  if (Array.isArray(pos)) {
    const arr = pos as readonly number[]
    return { x: arr[0], y: arr[1], z: arr[2] }
  }
  return pos as AudioVec3
}

function asVec3(value: unknown): AudioVec3 | null {
  if (value && typeof (value as AudioVec3).x === 'number') return value as AudioVec3
  return null
}

type AudioContextCtor = typeof AudioContext

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as {
    AudioContext?: AudioContextCtor
    webkitAudioContext?: AudioContextCtor
  }
  return w.AudioContext || w.webkitAudioContext || null
}

// ---------------------------------------------------------------------------
// Silent fallback
// ---------------------------------------------------------------------------

export function createSilentAudio(): AudioEngine {
  const handle: LoopHandle = {
    name: '',
    alive: false,
    setPos: noop,
    setGain: noop,
    setPitch: noop,
    stop: noop,
  }
  return {
    silent: true,
    update: noop,
    resume: noop,
    play: () => false,
    loop: () => handle,
    setIntensity: noop,
    setInterior: noop,
    setVolume: noop,
    setPaused: noop,
    stopAll: noop,
    debug: () => ({ state: 'none' }),
    names: Object.keys(SOUNDS),
    ready: Promise.resolve(),
  }
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

export async function createAudio(context: AudioContextLike): Promise<AudioEngine> {
  if (context.params && 'noaudio' in context.params) return createSilentAudio()
  const Ctor = getAudioContextCtor()
  let ctx: AudioContext | null = null
  try {
    if (Ctor) ctx = new Ctor({ latencyHint: 'interactive' })
  } catch {
    ctx = null
  }
  if (!ctx) {
    console.warn('[audio] WebAudio unavailable — running silent')
    return createSilentAudio()
  }
  return createEngine(context, ctx, null)
}

function createEngine(
  context: AudioContextLike,
  ctx: BaseAudioContext,
  offline: OfflineState | null
): AudioEngine {
  const buffers: Map<string, AudioBuffer> = offline ? offline.buffers : new Map()
  const readyCallbacks = new Map<string, Array<(buffer: AudioBuffer) => void>>()
  let genMs = 0
  let bufferCount = 0
  let bootMs = 0

  const isRunning = (): boolean => (offline ? true : ctx.state === 'running')

  // --- buffer storage / rendering -----------------------------------------

  function storeBuffer(name: string, data: NormalizedBuffer): AudioBuffer {
    const buffer = ctx.createBuffer(data.channels.length, data.channels[0].length, data.sampleRate)
    for (let c = 0; c < data.channels.length; c++)
      buffer.getChannelData(c).set(data.channels[c])
    buffers.set(name, buffer)
    bufferCount++
    const callbacks = readyCallbacks.get(name)
    if (callbacks) {
      readyCallbacks.delete(name)
      for (const callback of callbacks) {
        try {
          callback(buffer)
        } catch (err) {
          console.error('[audio] ready callback', err)
        }
      }
    }
    return buffer
  }

  function sampleRateFor(name: string): number | undefined {
    return SOUNDS[name].impulse ? ctx.sampleRate : undefined
  }

  function normalize(def: SoundDef, result: SynthResult, sr: number): NormalizedBuffer {
    const channels = Array.isArray(result) ? result : [result]
    if (!def.loop) {
      for (const channel of channels)
        fadeEdges(channel, sr, def.impulse ? 0 : 3e-4, def.impulse ? 0.05 : 0.012)
    }
    let max = 0
    for (const channel of channels) max = Math.max(max, peak(channel))
    const gain = max > 0 ? def.peak / max : 1
    for (const channel of channels) scale(channel, gain)
    return { sampleRate: sr, channels, loop: !!def.loop }
  }

  function renderSync(
    name: string,
    variant = 0,
    srOverride?: number
  ): NormalizedBuffer | null {
    const def = SOUNDS[name]
    if (!def) return null
    const sr = srOverride || def.sr
    const variantIndex = variant % def.variants
    let result: SynthResult | SynthGenerator = def.gen(
      sr,
      createRng(hashString(name) + variantIndex * 7919),
      variantIndex
    )
    if (isGenerator(result)) {
      const gen = result as Generator<void, SynthResult, void>
      let step = gen.next()
      while (!step.done) step = gen.next()
      result = step.value
    }
    return normalize(def, result as SynthResult, sr)
  }

  function renderAsync(
    name: string,
    variant = 0,
    srOverride?: number
  ): { step(): NormalizedBuffer | null } | null {
    const def = SOUNDS[name]
    if (!def) return null
    const sr = srOverride || def.sr
    const variantIndex = variant % def.variants
    let result: SynthResult | SynthGenerator = def.gen(
      sr,
      createRng(hashString(name) + variantIndex * 7919),
      variantIndex
    )
    let done: NormalizedBuffer | null = null
    return {
      step() {
        if (done) return done
        if (isGenerator(result)) {
          const gen = result as Generator<void, SynthResult, void>
          const next = gen.next()
          if (!next.done) return null
          result = next.value
        }
        done = normalize(def, result as SynthResult, sr)
        return done
      },
    }
  }

  function renderAndStore(name: string, variant: number): AudioBuffer {
    const start = performance.now()
    const data = renderSync(name, variant, sampleRateFor(name))
    if (!data) throw new Error('[audio] unknown sound ' + name)
    const buffer = storeBuffer(name + '#' + variant, data)
    genMs += performance.now() - start
    return buffer
  }

  // --- boot queue ----------------------------------------------------------

  const queue: QueueItem[] = []
  const seen = new Set<string>()
  for (const name of [...PRELOAD_ORDER, ...Object.keys(SOUNDS)]) {
    const def = SOUNDS[name]
    if (!def || seen.has(name)) continue
    seen.add(name)
    for (let variantIndex = 0; variantIndex < def.variants; variantIndex++) {
      if (buffers.has(name + '#' + variantIndex)) continue
      if (def.boot) renderAndStore(name, variantIndex)
      else
        queue.push({
          name,
          variant: variantIndex,
          key: name + '#' + variantIndex,
          steps: null,
        })
    }
  }
  bootMs = genMs

  let resolveReady!: () => void
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve
  })

  function pumpQueue(): void {
    const start = performance.now()
    while (queue.length) {
      const item = queue[0]
      if (buffers.has(item.key)) {
        queue.shift()
        continue
      }
      if (!item.steps)
        item.steps = renderAsync(item.name, item.variant, sampleRateFor(item.name))
      let data: NormalizedBuffer | null = null
      try {
        data = item.steps!.step()
      } catch (err) {
        console.error('[audio] synthesis failed for ' + item.key, err)
        queue.shift()
        continue
      }
      if (data) {
        storeBuffer(item.key, data)
        queue.shift()
        onBufferReady(item.name)
      }
      if (performance.now() - start > 6) break
    }
    genMs += performance.now() - start
    if (queue.length) setTimeout(pumpQueue, 12)
    else resolveReady()
  }
  if (offline) resolveReady()
  else setTimeout(pumpQueue, 120)

  function getBuffer(
    name: string,
    variant: number,
    callback: (buffer: AudioBuffer) => void
  ): void {
    const key = name + '#' + variant
    const existing = buffers.get(key)
    if (existing) {
      callback(existing)
      return
    }
    let list = readyCallbacks.get(key)
    if (!list) {
      list = []
      readyCallbacks.set(key, list)
    }
    list.push(callback)
    const idx = queue.findIndex((item) => item.key === key)
    if (idx > 0 && !queue[idx].steps) {
      const [item] = queue.splice(idx, 1)
      queue.splice(queue[0] && queue[0].steps ? 1 : 0, 0, item)
    }
  }

  // --- audio graph ---------------------------------------------------------

  const gain = (value: number): GainNode => {
    const node = ctx.createGain()
    node.gain.value = value
    return node
  }

  const master = gain(1)
  const compressor = ctx.createDynamicsCompressor()
  const compGain = gain(0.45)
  const shaper = ctx.createWaveShaper()
  const volume = gain(0.9)
  compressor.threshold.value = -10
  compressor.knee.value = 6
  compressor.ratio.value = 6
  compressor.attack.value = 0.002
  compressor.release.value = 0.14
  {
    const curve = new Float32Array(2049)
    for (let i = 0; i < 2049; i++) {
      const x = ((i / 2048) * 2 - 1) * 2
      const a = Math.abs(x)
      curve[i] =
        Math.sign(x) * (a <= 0.6 ? a : 0.6 + 0.4 * Math.tanh((a - 0.6) / 0.4))
    }
    shaper.curve = curve
    try {
      shaper.oversample = '2x'
    } catch {}
  }
  master.connect(compressor)
  compressor.connect(compGain)
  compGain.connect(shaper)
  shaper.connect(volume)
  volume.connect(ctx.destination)

  const lowpass = ctx.createBiquadFilter()
  lowpass.type = 'lowpass'
  lowpass.frequency.value = 20000
  lowpass.Q.value = 0.5
  const pauseGain = gain(1)
  lowpass.connect(pauseGain)
  pauseGain.connect(master)

  const buses: Record<BusName, GainNode> = {
    world: gain(1),
    near: gain(0.95),
    amb: gain(0.55),
    dry: gain(1),
    music: gain(0.62),
  }
  buses.world.connect(lowpass)
  buses.near.connect(lowpass)
  buses.amb.connect(lowpass)
  buses.dry.connect(master)
  const musicDuck = gain(1)
  buses.music.connect(musicDuck)
  musicDuck.connect(master)

  const reverbSend = gain(1)
  const reverbDry = gain(1)
  const reverbInterior = gain(0)
  const convolverOutdoor = ctx.createConvolver()
  const convolverShed = ctx.createConvolver()
  const reverbOutGain = gain(0.75)
  const reverbShedGain = gain(0.95)
  const worldSend = gain(0.9)
  const nearSend = gain(0.32)
  const musicSend = gain(0.2)
  buses.world.connect(worldSend)
  worldSend.connect(reverbSend)
  buses.near.connect(nearSend)
  nearSend.connect(reverbSend)
  reverbSend.connect(reverbDry)
  reverbSend.connect(reverbInterior)
  reverbDry.connect(convolverOutdoor)
  reverbInterior.connect(convolverShed)
  convolverOutdoor.connect(reverbOutGain)
  convolverShed.connect(reverbShedGain)
  reverbOutGain.connect(lowpass)
  reverbShedGain.connect(lowpass)
  buses.music.connect(musicSend)
  musicSend.connect(convolverShed)
  getBuffer('ir_outdoor', 0, (buffer) => {
    convolverOutdoor.buffer = buffer
  })
  getBuffer('ir_shed', 0, (buffer) => {
    convolverShed.buffer = buffer
  })

  function setPannerPosition(panner: PannerNode, x: number, y: number, z: number): void {
    if (panner.positionX) {
      panner.positionX.value = x
      panner.positionY.value = y
      panner.positionZ.value = z
    } else {
      panner.setPosition(x, y, z)
    }
  }

  function createPanner(hrtf: boolean): PannerNode {
    const panner = ctx.createPanner()
    panner.panningModel = hrtf ? 'HRTF' : 'equalpower'
    panner.distanceModel = 'inverse'
    panner.refDistance = 3
    panner.rolloffFactor = 0.6
    panner.maxDistance = 400
    panner.coneInnerAngle = 360
    return panner
  }

  // --- voice pools ---------------------------------------------------------

  const pools: Record<'world' | 'near' | 'dry' | 'music', Voice[]> = {
    world: [],
    near: [],
    dry: [],
    music: [],
  }

  function addVoice(bus: 'world' | 'near' | 'dry' | 'music', spatial: boolean): void {
    const voice: Voice = {
      gainNode: gain(0),
      panner: null,
      source: null,
      endTime: 0,
      startTime: 0,
      name: '',
      priority: 0,
    }
    if (spatial) {
      voice.panner = createPanner(false)
      voice.gainNode.connect(voice.panner)
      voice.panner.connect(buses[bus])
    } else {
      voice.gainNode.connect(buses[bus])
    }
    pools[bus].push(voice)
  }
  for (let i = 0; i < 22; i++) addVoice('world', true)
  for (let i = 0; i < 12; i++) addVoice('near', false)
  for (let i = 0; i < 8; i++) addVoice('dry', false)
  for (let i = 0; i < 3; i++) addVoice('music', false)

  // --- engine state --------------------------------------------------------

  const listenerPos = { x: 0, y: 1.7, z: 0 }
  let resumed = false
  let paused = false
  let volumeLevel = 0.9
  let gameState = context.game?.state || 'title'
  let interiorTarget = 0
  let interior = 0
  let intensityTarget = 0
  let combatIntensity = 0
  let musicIntensity = 0
  let deafness = 0
  let musicDuckLevel = 1
  let pauseLevel = 1
  let ambienceLevel = 0
  let lastShot = -9
  let lastTail = -9
  let rifleVariant = 0
  let lastImpact = -9
  let lastRicochet = -9
  let lastEarRing = -9
  let lastShell = -9
  let lastAlert = -9
  let lastDeath = -9
  let lastWhiz = -9
  const variantCounters: Record<string, number> = {}

  const engine = { autoIntensity: true } as AudioEngine

  // --- voice selection / play ---------------------------------------------

  function selectVoice(
    pool: Voice[],
    name: string,
    def: SoundDef,
    now: number
  ): Voice | null {
    let free: Voice | null = null
    let sameCount = 0
    let oldestSame: Voice | null = null
    let lowest: Voice | null = null
    for (let i = 0; i < pool.length; i++) {
      const voice = pool[i]
      if (voice.endTime <= now) {
        if (!free) free = voice
        continue
      }
      if (voice.name === name) {
        sameCount++
        if (!oldestSame || voice.startTime < oldestSame.startTime) oldestSame = voice
      }
      if (
        !lowest ||
        voice.priority < lowest.priority ||
        (voice.priority === lowest.priority && voice.startTime < lowest.startTime)
      )
        lowest = voice
    }
    if (sameCount >= (def.max || 4)) return oldestSame
    if (free) return free
    return lowest && lowest.priority <= (def.pri || 0) ? lowest : null
  }

  function play(rawName: string, opts: PlayOptions = {}): boolean {
    let name = SOUND_ALIASES[rawName] || rawName
    if (opts.surface) {
      if (name === 'impact_concrete') name = IMPACT_SURFACES[opts.surface] || name
      else if (name === 'step_concrete') name = STEP_SURFACES[opts.surface] || name
    }
    const def = SOUNDS[name]
    if (!def || def.loop || def.impulse || !isRunning()) return false
    let variant = opts.variant
    if (variant == null) {
      variant = variantCounters[name] =
        ((variantCounters[name] || 0) +
          1 +
          (def.variants > 2 && Math.random() < 0.3 ? 1 : 0)) %
        def.variants
    } else {
      variant %= def.variants
    }
    let buffer = buffers.get(name + '#' + variant)
    if (!buffer) {
      if (RETRY_SOUNDS.has(name)) {
        const requestedAt = ctx.currentTime
        getBuffer(name, variant, () => {
          if (ctx.currentTime - requestedAt < 2.5)
            play(name, Object.assign({}, opts, { variant }))
        })
        return false
      }
      buffer = renderAndStore(name, variant)
    }
    const now = ctx.currentTime
    const pos = opts.pos
    const spatial = !!pos && def.bus === 'world'
    const pool = spatial
      ? pools.world
      : pools[
          def.bus === 'world' || def.bus === 'amb' || !def.bus ? 'near' : def.bus
        ]
    const voice = selectVoice(pool, name, def, now)
    if (!voice) return false
    let startAt = now + (opts.delay || 0)
    const gainParam = voice.gainNode.gain
    gainParam.cancelScheduledValues(now)
    if (voice.endTime > now && voice.source) {
      gainParam.setTargetAtTime(0, now, 0.004)
      try {
        voice.source.stop(now + 0.025)
      } catch {}
      startAt = Math.max(startAt, now + 0.025)
    }
    const jitter = opts.jitter != null ? opts.jitter : 0.035
    const rate = clamp(
      (opts.pitch || 1) * (1 + (Math.random() * 2 - 1) * jitter),
      0.25,
      4
    )
    gainParam.setValueAtTime(
      (opts.gain != null ? opts.gain : 1) * (1 - Math.random() * 0.08),
      startAt
    )
    if (spatial && voice.panner && pos) {
      const p = toVec3(pos)
      setPannerPosition(voice.panner, p.x || 0, p.y || 0, p.z || 0)
      voice.panner.refDistance = opts.ref || def.ref || 3
      voice.panner.rolloffFactor =
        opts.roll != null ? opts.roll : def.roll != null ? def.roll : 0.6
    }
    const src = ctx.createBufferSource()
    src.buffer = buffer
    src.playbackRate.value = rate
    src.connect(voice.gainNode)
    src.onended = () => {
      try {
        src.disconnect()
      } catch {}
    }
    src.start(startAt)
    voice.source = src
    voice.startTime = startAt
    voice.endTime = startAt + buffer.duration / rate + 0.03
    voice.name = name
    voice.priority = def.pri || 0
    return true
  }

  // --- loops ---------------------------------------------------------------

  const activeLoops = new Set<LoopVoice>()
  const autoLoops = new Set<LoopVoice>()
  let manualLoopMode = false
  const deadLoop: LoopHandle = {
    name: '',
    alive: false,
    setPos: noop,
    setGain: noop,
    setPitch: noop,
    stop: noop,
  }

  function loop(rawName: string, opts: LoopOptions = {}): LoopHandle {
    const def = SOUNDS[rawName]
    if (!def || !def.loop) return deadLoop
    const manual = (rawName === 'gull_rotor' || rawName === 'hound_servo') && !opts._auto
    if (manual && !opts.hrtf) opts = Object.assign({ hrtf: true }, opts)
    const voice: LoopVoice = {
      name: rawName,
      alive: true,
      volumeTarget: 1,
      volumeCurrent: 1,
      posX: 0,
      posY: 0,
      posZ: 0,
      gainTarget: opts.gain != null ? opts.gain : 1,
      gainCurrent: 0,
      pitchTarget: opts.pitch || 1,
      pitchCurrent: opts.pitch || 1,
      source: null,
      gainNode: gain(0),
      panner: null,
      fadeRate: opts.fade || 6,
      distance: 1e9,
      setPos: noop,
      setGain: noop,
      setPitch: noop,
      stop: noop,
    }
    let output: AudioNode = voice.gainNode
    if (opts.pos) {
      voice.panner = createPanner(!!opts.hrtf)
      voice.panner.refDistance = opts.ref || def.ref || 3
      voice.panner.rolloffFactor =
        opts.roll != null ? opts.roll : def.roll != null ? def.roll : 0.6
      voice.gainNode.connect(voice.panner)
      output = voice.panner
    }
    output.connect(
      buses[opts.bus || (opts.pos ? 'world' : def.music ? 'music' : 'amb')]
    )
    voice.setPos = (pos: AudioPos) => {
      if (!voice.panner || !pos) return
      const p = toVec3(pos)
      voice.posX = p.x || 0
      voice.posY = p.y || 0
      voice.posZ = p.z || 0
      if (Number.isFinite(voice.posX + voice.posY + voice.posZ))
        setPannerPosition(voice.panner, voice.posX, voice.posY, voice.posZ)
    }
    voice.setGain = (value: number) => {
      voice.gainTarget = Math.max(0, +value || 0)
    }
    voice.setPitch = (value: number) => {
      voice.pitchTarget = clamp(+value || 1, 0.25, 4)
    }
    voice.stop = (fade?: number) => {
      if (!voice.alive) return
      voice.alive = false
      activeLoops.delete(voice)
      autoLoops.delete(voice)
      const fadeTime = fade ?? 0.18
      const now = ctx.currentTime
      try {
        voice.gainNode.gain.setValueAtTime(voice.gainCurrent, now)
        voice.gainNode.gain.linearRampToValueAtTime(0, now + fadeTime)
        if (voice.source) voice.source.stop(now + fadeTime + 0.03)
      } catch {}
      setTimeout(() => {
        try {
          if (voice.source) voice.source.disconnect()
          voice.gainNode.disconnect()
          if (voice.panner) voice.panner.disconnect()
        } catch {}
      }, (fadeTime + 0.3) * 1000)
    }
    if (opts.pos) voice.setPos(opts.pos)
    getBuffer(rawName, 0, (buffer) => {
      if (!voice.alive) return
      const src = ctx.createBufferSource()
      src.buffer = buffer
      src.loop = true
      src.playbackRate.value = voice.pitchCurrent
      src.connect(voice.gainNode)
      src.start(0, opts.offset != null ? opts.offset : Math.random() * buffer.duration)
      voice.source = src
    })
    activeLoops.add(voice)
    if (manual) {
      autoLoops.add(voice)
      if (!manualLoopMode) {
        manualLoopMode = true
        for (const enemy of [...trackedEnemies.keys()]) untrackEnemy(enemy)
      }
    }
    return voice
  }

  // --- music ---------------------------------------------------------------

  const music = {
    on: false,
    startTime: 0,
    layers: {} as Record<string, MusicLayer>,
  }

  function startMusic(): void {
    if (music.on || !isRunning()) return
    for (const name of MUSIC_LAYERS) if (!buffers.has(name + '#0')) return
    const startAt = ctx.currentTime + 0.08
    for (const name of MUSIC_LAYERS) {
      const layerGain = gain(0)
      const layerSource = ctx.createBufferSource()
      layerSource.buffer = buffers.get(name + '#0')!
      layerSource.loop = true
      layerSource.connect(layerGain)
      layerGain.connect(buses.music)
      layerSource.start(startAt)
      music.layers[name] = { gainNode: layerGain, source: layerSource, level: 0 }
    }
    music.on = true
    music.startTime = startAt
  }

  function musicTargets(intensity: number): number[] {
    if (gameState === 'title') return [0.85, 0, 0, 0, 0.9]
    if (gameState === 'intro') return [0.8, 0, 0, 0, 0.6]
    if (gameState === 'dead') return [0.75, 0, 0, 0, 0]
    if (gameState === 'complete') return [0.6, 0, 0, 0, 0.7]
    return [
      0.6 + 0.3 * intensity,
      smoothstep(0.05, 0.5, intensity) * 0.85,
      smoothstep(0.4, 0.8, intensity) * 0.95,
      smoothstep(0.62, 1, intensity) * 0.8,
      0,
    ]
  }

  function onBufferReady(name: string): void {
    if (SOUNDS[name].music) startMusic()
  }

  // --- ambience ------------------------------------------------------------

  const ambience = {
    rain: loop('rain', { gain: 0, fade: 2 }),
    rainIn: loop('rain_interior', { gain: 0, fade: 2 }),
    wind: loop('wind', { gain: 0, fade: 2 }),
    sea: loop('sea', { gain: 0, pos: [33, -1, 0], fade: 2, bus: 'amb' }),
  }
  const ambienceLoops = new Set<LoopHandle>([
    ambience.rain,
    ambience.rainIn,
    ambience.wind,
    ambience.sea,
  ])
  let windLevel = 0.4
  let windTarget = 0.4
  let windTimer = 2
  const ambientTimers = {
    fog: 14 + Math.random() * 14,
    gull: 5 + Math.random() * 8,
    hal: 4 + Math.random() * 6,
    bang: 20 + Math.random() * 25,
  }

  function updateAmbience(dt: number, gainScale: number): void {
    const interiorDamp = 1 - 0.7 * interior
    if ((ambientTimers.fog -= dt) <= 0) {
      ambientTimers.fog = 40 + Math.random() * 30
      const z = listenerPos.z + (Math.random() * 2 - 1) * 250
      play('foghorn', {
        pos: [listenerPos.x + 320, 8, z],
        ref: 400,
        gain: 0.34 * gainScale * interiorDamp,
        pitch: Math.random() < 0.3 ? 0.89 : 1,
        jitter: 0.01,
      })
    }
    if ((ambientTimers.gull -= dt) <= 0) {
      ambientTimers.gull = 9 + Math.random() * 16
      const angle = Math.random() * 6.283
      const dist = 35 + Math.random() * 50
      play('gull_cry', {
        pos: [
          listenerPos.x + Math.cos(angle) * dist,
          14 + Math.random() * 18,
          listenerPos.z + Math.sin(angle) * dist,
        ],
        ref: dist,
        roll: 1,
        gain: (0.16 + Math.random() * 0.16) * gainScale * interiorDamp,
        jitter: 0.1,
      })
    }
    if ((ambientTimers.hal -= dt) <= 0) {
      ambientTimers.hal = 6 + Math.random() * 11
      play('halyard', {
        pos: [29 + Math.random() * 8, 3 + Math.random() * 6, -8 + Math.random() * 32],
        ref: 16,
        roll: 0.5,
        gain: (0.3 + Math.random() * 0.3) * gainScale * interiorDamp,
        jitter: 0.08,
      })
    }
    if ((ambientTimers.bang -= dt) <= 0) {
      ambientTimers.bang = 28 + Math.random() * 34
      const angle = 1.6 + Math.random() * 3.2
      play('container_bang', {
        pos: [
          listenerPos.x + Math.cos(angle) * 150,
          4,
          listenerPos.z + Math.sin(angle) * 150,
        ],
        ref: 150,
        gain: (0.2 + Math.random() * 0.16) * gainScale * interiorDamp,
        jitter: 0.12,
      })
    }
  }

  // --- enemy tracking ------------------------------------------------------

  const trackedEnemies = new Map<AudioEnemy, EnemyTrack>()
  let trackTimer = 0
  const sortScratch: Array<{ distance: number; volumeTarget?: number }> = []

  function trackEnemy(enemy: AudioEnemy | null | undefined): void {
    if (!enemy || manualLoopMode || trackedEnemies.has(enemy) || enemy.alive === false)
      return
    trackedEnemies.set(enemy, {
      handle: null,
      type: enemy.type === 'hound' ? 'hound' : 'gull',
      lastX: enemy.pos ? enemy.pos.x : 0,
      lastY: enemy.pos ? enemy.pos.y : 0,
      lastZ: enemy.pos ? enemy.pos.z : 0,
      speed: 0,
      distance: 1e9,
      tune: 0.96 + Math.random() * 0.1,
    })
  }

  function untrackEnemy(enemy: AudioEnemy): void {
    const track = trackedEnemies.get(enemy)
    if (!track) return
    if (track.handle) track.handle.stop(0.12)
    trackedEnemies.delete(enemy)
  }

  function updateEnemies(dt: number): void {
    trackTimer -= dt
    if (trackTimer <= 0 && manualLoopMode) {
      trackTimer = 0.25
      sortScratch.length = 0
      for (const loopVoice of autoLoops) {
        loopVoice.distance = Math.hypot(
          loopVoice.posX - listenerPos.x,
          loopVoice.posY - listenerPos.y,
          loopVoice.posZ - listenerPos.z
        )
        sortScratch.push(loopVoice)
      }
      sortScratch.sort((a, b) => a.distance - b.distance)
      for (let i = 0; i < sortScratch.length; i++) {
        const item = sortScratch[i] as LoopVoice
        item.volumeTarget = i < 6 && item.distance < 90 ? 1 : 0
      }
    }
    if (trackTimer <= 0) {
      trackTimer = 0.25
      const list = context.enemies?.list
      if (Array.isArray(list)) {
        for (let i = 0; i < list.length; i++) {
          const enemy = list[i]
          if (enemy && enemy.alive !== false && !trackedEnemies.has(enemy))
            trackEnemy(enemy)
        }
      }
      sortScratch.length = 0
      for (const [enemy, track] of trackedEnemies) {
        if (enemy.alive === false || (Array.isArray(list) && list.indexOf(enemy) < 0)) {
          untrackEnemy(enemy)
          continue
        }
        const pos = enemy.pos
        if (pos) {
          track.distance = Math.hypot(
            pos.x - listenerPos.x,
            pos.y - listenerPos.y,
            pos.z - listenerPos.z
          )
          sortScratch.push(track)
        }
      }
      sortScratch.sort((a, b) => a.distance - b.distance)
      for (let i = 0; i < sortScratch.length; i++) {
        const track = sortScratch[i] as EnemyTrack
        const audible = i < 6 && track.distance < 90
        if (audible && !track.handle) {
          track.handle = loop(track.type === 'gull' ? 'gull_rotor' : 'hound_servo', {
            pos: [track.lastX, track.lastY, track.lastZ],
            gain: 0,
            hrtf: true,
            fade: 5,
            _auto: true,
          })
        } else if (!audible && track.handle) {
          track.handle.stop(0.25)
          track.handle = null
        }
      }
    }
    for (const [enemy, track] of trackedEnemies) {
      const pos = enemy.pos
      if (!pos) continue
      if (dt > 0) {
        const speed =
          Math.hypot(pos.x - track.lastX, pos.y - track.lastY, pos.z - track.lastZ) / dt
        track.speed += (Math.min(speed, 30) - track.speed) * Math.min(1, dt * 5)
      }
      track.lastX = pos.x
      track.lastY = pos.y
      track.lastZ = pos.z
      if (!track.handle) continue
      track.handle.setPos(pos)
      if (track.type === 'gull') {
        track.handle.setGain(1)
        track.handle.setPitch(track.tune * (0.94 + 0.3 * clamp(track.speed / 10, 0, 1)))
      } else {
        const speed = clamp(track.speed / 3, 0, 1)
        track.handle.setGain(0.3 + 0.5 * speed)
        track.handle.setPitch(track.tune * (0.88 + 0.3 * speed))
      }
    }
  }

  // --- objectives ----------------------------------------------------------

  let objectiveLoops: ObjectiveLoop[] = []

  function refreshObjectives(): void {
    for (const item of objectiveLoops) item.handle.stop(0.2)
    objectiveLoops = []
    const objectives = context.level?.objectives
    if (!Array.isArray(objectives)) return
    objectives.forEach((objective, index) => {
      if (!objective || !objective.pos) return
      const pos = {
        x: objective.pos.x,
        y: (objective.pos.y || 0) + 1.2,
        z: objective.pos.z,
      }
      objectiveLoops.push({
        id: objective.id,
        index,
        pos,
        handle: loop('relay_hum', { pos: [pos.x, pos.y, pos.z], gain: 0.9 }),
      })
    })
  }

  function cutRelay(payload: { id?: string; index?: number } = {}): void {
    let idx = objectiveLoops.findIndex(
      (item) => payload.id != null && item.id === payload.id
    )
    if (idx < 0 && payload.index != null)
      idx = objectiveLoops.findIndex((item) => item.index === payload.index)
    if (idx >= 0) {
      const item = objectiveLoops[idx]
      item.handle.stop(0.08)
      objectiveLoops.splice(idx, 1)
      play('relay_cut', { pos: item.pos, gain: 1 })
    } else {
      play('relay_cut', { gain: 0.8 })
    }
  }

  // --- rifle tail ----------------------------------------------------------

  function rifleTail(gainScale: number): void {
    const inside = interior
    if (inside < 0.95)
      play('rifle_tail_out', { gain: gainScale * (1 - inside), jitter: 0.03 })
    if (inside > 0.05)
      play('rifle_tail_in', { gain: gainScale * inside, jitter: 0.03 })
    lastTail = ctx.currentTime
  }

  // --- event wiring --------------------------------------------------------

  function on(
    event: string,
    handler: (payload: Record<string, unknown>) => void
  ): void {
    const events = context.events
    if (!events || !events.on) return
    events.on(event, (payload) => {
      try {
        handler((payload || {}) as Record<string, unknown>)
      } catch (err) {
        console.error('[audio] ' + event, err)
      }
    })
  }

  on('weapon:fire', () => {
    rifleVariant = (rifleVariant + 1) & 3
    play('rifle_shot', { variant: rifleVariant, gain: 1, jitter: 0.012 })
    const now = ctx.currentTime
    lastShot = now
    if (now - lastTail > 0.28) rifleTail(1)
    musicDuckLevel = Math.min(musicDuckLevel, 0.55)
    if (combatIntensity > 0.3) combatIntensity = Math.min(1, combatIntensity + 0.015)
  })
  on('weapon:dry', () => {
    play('rifle_dry', { gain: 0.9 })
  })
  on('weapon:reload', (payload) => {
    const phase = (payload as { phase?: string }).phase
    if (phase === 'magout') play('reload_magout')
    else if (phase === 'magin') play('reload_magin')
    else if (phase === 'bolt') play('reload_bolt')
    else if (phase === 'start') play('jump', { gain: 0.5, pitch: 1.3 })
  })
  on('weapon:melee', () => {
    play('jump', { gain: 0.9, pitch: 1.2 })
  })
  on('shell:bounce', (payload) => {
    const p = payload as { pos?: AudioPos; surface?: string }
    const now = ctx.currentTime
    if (now - lastShell < 0.04) return
    lastShell = now
    if (p.surface === 'water')
      play('impact_water', { pos: asVec3(p.pos), gain: 0.25, pitch: 1.7 })
    else
      play('shell_bounce', {
        pos: asVec3(p.pos),
        gain: p.surface === 'metal' ? 1 : 0.8,
        pitch: p.surface === 'metal' ? 1.12 : 1,
      })
  })
  on('impact', (payload) => {
    const p = payload as {
      point?: AudioPos
      surface?: string
      enemy?: boolean
      part?: string
      from?: string
      dir?: AudioVec3
    }
    const now = ctx.currentTime
    if (now - lastImpact < 0.022) return
    lastImpact = now
    const point = asVec3(p.point)
    const surface = p.surface || 'concrete'
    if (p.enemy) {
      play('impact_enemy', {
        pos: point,
        gain: p.part === 'weak' ? 1 : 0.85,
        pitch: p.part === 'weak' ? 1.25 : 1,
      })
      return
    }
    if (
      p.from === 'enemy' &&
      point &&
      p.dir &&
      typeof p.dir.x === 'number' &&
      now - lastWhiz > 0.09
    ) {
      const dir = p.dir
      const lenSq = dir.x * dir.x + dir.y * dir.y + dir.z * dir.z || 1
      const t =
        ((listenerPos.x - point.x) * dir.x +
          (listenerPos.y - point.y) * dir.y +
          (listenerPos.z - point.z) * dir.z) /
        lenSq
      if (t < -1.5) {
        const cx = point.x + dir.x * t
        const cy = point.y + dir.y * t
        const cz = point.z + dir.z * t
        const dist = Math.hypot(
          listenerPos.x - cx,
          listenerPos.y - cy,
          listenerPos.z - cz
        )
        if (dist < 3.2) {
          lastWhiz = now
          play('whiz', {
            pos: { x: cx, y: cy, z: cz },
            gain: clamp(1.15 - dist / 3.5, 0.3, 1),
            jitter: 0.1,
          })
        }
      }
    }
    play(IMPACT_SURFACES[surface] || 'impact_concrete', {
      pos: point,
      gain: p.from === 'enemy' ? 0.8 : 0.9,
      pitch: surface === 'dirt' ? 0.8 : surface === 'rubber' ? 0.7 : 1,
      jitter: 0.07,
    })
    if (
      now - lastRicochet > 0.22 &&
      ((surface === 'metal' && Math.random() < 0.24) ||
        (surface === 'concrete' && Math.random() < 0.07))
    ) {
      lastRicochet = now
      play('ricochet', { pos: point, gain: 0.75, delay: 0.012, jitter: 0.12 })
    }
  })
  on('player:step', (payload) => {
    const p = payload as { surface?: string; pos?: AudioVec3; sprint?: boolean }
    let surface = p.surface || 'concrete'
    try {
      if (
        p.pos &&
        context.ground &&
        context.ground.isPuddle &&
        context.ground.isPuddle(p.pos.x, p.pos.z)
      )
        surface = 'water'
    } catch {}
    play(STEP_SURFACES[surface] || 'step_concrete', {
      gain: (p.sprint ? 0.8 : 0.55) * (surface === 'water' ? 0.9 : 1),
      pitch: (p.sprint ? 1.05 : 1) * (surface === 'wood' ? 1.18 : 1),
      jitter: 0.06,
    })
  })
  on('player:jump', () => {
    play('jump', { gain: 0.8 })
  })
  on('player:land', (payload) => {
    const p = payload as { speed?: number; surface?: string }
    const gain = clamp(0.35 + Math.abs(p.speed || 4) / 10, 0.35, 1)
    play('land', { gain })
    if (p.surface === 'water' || p.surface === 'metal')
      play(STEP_SURFACES[p.surface], { gain: gain * 0.8, pitch: 0.9 })
  })
  on('player:hit', (payload) => {
    const p = payload as { amount?: number }
    const amount = +p.amount! || 10
    const now = ctx.currentTime
    play('hurt', { gain: clamp(0.5 + amount / 40, 0.5, 1), jitter: 0.08 })
    if (amount >= 6 && now - lastEarRing > 1.8) {
      lastEarRing = now
      play('ear_ring', { gain: clamp(amount / 28, 0.3, 1), jitter: 0.02 })
    }
    deafness = Math.max(deafness, clamp(amount / 40, 0.2, 0.7))
    combatIntensity = Math.min(1, Math.max(combatIntensity, 0.6) + 0.15)
  })
  on('player:dead', () => {
    if (ctx.currentTime - lastDeath > 1) {
      lastDeath = ctx.currentTime
      play('death', { gain: 1, jitter: 0 })
    }
    deafness = 1
  })
  on('enemy:spawn', (payload) => {
    trackEnemy((payload as { enemy?: AudioEnemy }).enemy)
  })
  on('enemy:alert', (payload) => {
    const p = payload as { enemy?: AudioEnemy; pos?: AudioPos }
    combatIntensity = Math.max(combatIntensity, 0.6)
    const now = ctx.currentTime
    if (now - lastAlert < 0.12) return
    lastAlert = now
    const enemy = p.enemy || {}
    play('alert', {
      pos: asVec3(enemy.pos) || asVec3(p.pos),
      variant: enemy.type === 'hound' ? 1 : 0,
      gain: 0.9,
    })
  })
  on('enemy:fire', (payload) => {
    const p = payload as { enemy?: AudioEnemy; pos?: AudioPos; type?: string }
    const type = p.type || (p.enemy && p.enemy.type)
    const pos = asVec3(p.pos) || (p.enemy && asVec3(p.enemy.pos))
    play(type === 'hound' ? 'hound_fire' : 'gull_fire', {
      pos,
      gain: 1,
      jitter: 0.04,
    })
    combatIntensity = Math.min(1, Math.max(combatIntensity, 0.6) + 0.05)
  })
  on('enemy:step', (payload) => {
    const p = payload as {
      pos?: AudioPos
      type?: string
      speed?: number
      crash?: boolean
    }
    if (p.crash) {
      play('hound_step', { pos: asVec3(p.pos), gain: 1, pitch: 0.72 })
      play('impact_metal', { pos: asVec3(p.pos), gain: 0.8, pitch: 0.55 })
      return
    }
    if (p.type !== 'gull')
      play('hound_step', {
        pos: asVec3(p.pos),
        gain: clamp(0.6 + (+p.speed! || 2) * 0.1, 0.6, 1),
        jitter: 0.06,
      })
  })
  on('enemy:telegraph', (payload) => {
    const p = payload as {
      enemy?: AudioEnemy
      pos?: AudioPos
      type?: string
      time?: number
      melee?: boolean
    }
    const enemy = p.enemy || {}
    const type = p.type || enemy.type
    const time = clamp(+p.time! || 0.55, 0.15, 1.5)
    play('telegraph', {
      pos: asVec3(p.pos) || asVec3(enemy.pos),
      variant: type === 'hound' ? 1 : 0,
      pitch: 0.55 / time,
      gain: p.melee ? 0.7 : 1,
      jitter: 0,
    })
    combatIntensity = Math.max(combatIntensity, 0.6)
  })
  on('enemy:melee', (payload) => {
    const p = payload as { enemy?: AudioEnemy; pos?: AudioPos }
    const pos = asVec3(p.pos) || (p.enemy && asVec3(p.enemy.pos))
    play('hound_step', { pos, gain: 1, pitch: 0.8 })
    play('impact_metal', { pos, gain: 0.9, pitch: 0.7 })
    play('hurt', { gain: 0.6 })
  })
  on('enemy:killed', (payload) => {
    const p = payload as { enemy?: AudioEnemy; pos?: AudioPos; type?: string }
    const enemy = p.enemy
    const type = p.type || (enemy && enemy.type)
    const pos = asVec3(p.pos) || (enemy && asVec3(enemy.pos))
    if (enemy) untrackEnemy(enemy)
    play(type === 'hound' ? 'hound_die' : 'gull_die', {
      pos,
      gain: 1,
      jitter: 0.05,
    })
  })
  on('explosion', (payload) => {
    const p = payload as { size?: number; pos?: AudioPos }
    const size = clamp(+p.size! || 1, 0.3, 3)
    const pos = asVec3(p.pos)
    play('explosion', {
      pos,
      gain: clamp(0.6 + 0.25 * size, 0.5, 1.1),
      pitch: clamp(1.12 - 0.1 * size, 0.8, 1.15),
      jitter: 0.04,
    })
    if (pos) {
      const dist = Math.hypot(
        pos.x - listenerPos.x,
        pos.y - listenerPos.y,
        pos.z - listenerPos.z
      )
      deafness = Math.max(deafness, clamp(1 - (dist - 5) / 10, 0, 0.8))
    }
    combatIntensity = Math.max(combatIntensity, 0.6)
    musicDuckLevel = Math.min(musicDuckLevel, 0.4)
  })
  on('objective:done', (payload) => {
    const p = payload as { id?: string; index?: number }
    cutRelay(p)
    play('objective', { delay: 0.35, gain: 1, jitter: 0 })
  })
  on('objective:all', () => {
    play('objective_all', { delay: 2.2, gain: 1, jitter: 0 })
  })
  const onComplete = (): void => {
    if (ctx.currentTime - lastDeath > 6) {
      lastDeath = ctx.currentTime
      play('complete', { gain: 1, jitter: 0 })
    }
  }
  on('extraction:reached', onComplete)
  on('thunder', (payload) => {
    const p = payload as { intensity?: number }
    const intensity = clamp(p.intensity != null ? +p.intensity : 0.6, 0.1, 1)
    play('thunder', {
      variant: intensity > 0.6 ? 1 : 0,
      delay: 0.5 + (1 - intensity) * 2 + Math.random() * 0.6,
      gain: 0.35 + 0.65 * intensity,
      jitter: 0.1,
    })
  })
  on('ui:click', () => {
    play('ui_click')
  })
  on('ui:hover', () => {
    play('ui_hover')
  })
  on('game:state', (payload) => {
    const p = payload as { state?: string }
    const prev = gameState
    gameState = p.state || gameState
    if (gameState === 'playing' && prev !== 'paused') {
      combatIntensity = 0
      deafness = 0
      refreshObjectives()
      for (const enemy of [...trackedEnemies.keys()])
        if (enemy.alive === false) untrackEnemy(enemy)
    }
    if (gameState === 'complete') onComplete()
    if (gameState === 'paused') paused = true
    else if (prev === 'paused') paused = false
  })

  // --- resume / autoplay unlock -------------------------------------------

  function resume(): void {
    resumed = true
    if (ctx.state !== 'running' && ctx.state !== 'closed') {
      try {
        const promise = (ctx as AudioContext).resume?.()
        if (promise && promise.catch) promise.catch(() => {})
      } catch {}
    }
  }

  if (typeof window !== 'undefined' && !offline) {
    const unlock = (): void => {
      resume()
      if (isRunning()) {
        for (const event of ['pointerdown', 'keydown', 'touchend', 'mousedown'])
          window.removeEventListener(event, unlock, true)
      }
    }
    for (const event of ['pointerdown', 'keydown', 'touchend', 'mousedown'])
      window.addEventListener(event, unlock, { capture: true, passive: true })
    document.addEventListener('visibilitychange', () => {
      try {
        if (document.hidden) (ctx as AudioContext).suspend?.()
        else if (resumed) (ctx as AudioContext).resume?.()
      } catch {}
    })
  }

  // --- per-frame update ----------------------------------------------------

  function update(dt: number): void {
    dt = Math.min(Math.max(+dt || 0, 0), 0.25)
    const camera = context.camera
    const listener = ctx.listener
    if (camera && camera.matrixWorld) {
      const m = camera.matrixWorld.elements
      listenerPos.x = m[12]
      listenerPos.y = m[13]
      listenerPos.z = m[14]
      if (
        Number.isFinite(listenerPos.x + listenerPos.y + listenerPos.z + m[8] + m[4])
      ) {
        if (listener.positionX) {
          listener.positionX.value = listenerPos.x
          listener.positionY.value = listenerPos.y
          listener.positionZ.value = listenerPos.z
          listener.forwardX.value = -m[8]
          listener.forwardY.value = -m[9]
          listener.forwardZ.value = -m[10]
          listener.upX.value = m[4]
          listener.upY.value = m[5]
          listener.upZ.value = m[6]
        } else {
          listener.setPosition(listenerPos.x, listenerPos.y, listenerPos.z)
          listener.setOrientation(-m[8], -m[9], -m[10], m[4], m[5], m[6])
        }
      }
    }
    const boxes = context.level?.interiorBoxes
    if (Array.isArray(boxes) && boxes.length) {
      let inside = 0
      for (let i = 0; i < boxes.length; i++) {
        const box = boxes[i]
        if (
          box &&
          box.min &&
          box.max &&
          listenerPos.x > box.min.x &&
          listenerPos.x < box.max.x &&
          listenerPos.y > box.min.y - 0.5 &&
          listenerPos.y < box.max.y &&
          listenerPos.z > box.min.z &&
          listenerPos.z < box.max.z
        ) {
          inside = 1
          break
        }
      }
      interiorTarget = inside
    }
    const damp = (rate: number): number => 1 - Math.exp(-dt * rate)
    interior += (interiorTarget - interior) * damp(3)
    reverbDry.gain.value = 1 - 0.9 * interior
    reverbInterior.gain.value = interior
    if (!isRunning()) return
    startMusic()
    const now = ctx.currentTime
    if (lastShot > lastTail + 0.02 && now - lastShot > 0.1) rifleTail(0.9)
    const active = gameState === 'playing' || gameState === 'intro'
    ambienceLevel +=
      ((paused ? 0 : gameState === 'title' ? 0.6 : gameState === 'dead' ? 0.7 : 1) -
        ambienceLevel) *
      damp(1.2)
    pauseLevel += ((paused ? 0 : 1) - pauseLevel) * damp(12)
    pauseGain.gain.value = pauseLevel
    deafness +=
      ((gameState === 'dead' ? 0.85 : 0) - deafness) *
      damp(gameState === 'dead' ? 3 : 0.9)
    lowpass.frequency.value = 20000 * Math.pow(0.03, clamp(deafness, 0, 1))
    volume.gain.value = volumeLevel
    if ((windTimer -= dt) <= 0) {
      windTimer = 3 + Math.random() * 6
      windTarget = 0.12 + Math.random() * 0.88
    }
    windLevel += (windTarget - windLevel) * damp(0.5)
    ambience.rain.setGain(ambienceLevel * (1 - 0.93 * interior) * 0.95)
    ambience.rainIn.setGain(ambienceLevel * interior * 0.95)
    ambience.wind.setGain(
      ambienceLevel * (0.3 + 0.7 * windLevel) * (1 - 0.65 * interior) * 0.75
    )
    ambience.wind.setPitch(0.9 + 0.25 * windLevel)
    ambience.sea.setGain(ambienceLevel * (1 - 0.5 * interior) * 1)
    ambience.sea.setPos([33, -1, clamp(listenerPos.z, -28, 26)])
    if (!paused && (active || gameState === 'title' || gameState === 'complete'))
      updateAmbience(dt, gameState === 'title' ? 0.7 : 1)
    if (!paused) updateEnemies(dt)
    combatIntensity = Math.max(
      0,
      combatIntensity - dt * (trackedEnemies.size ? 0.045 : 0.14)
    )
    const target =
      active || paused
        ? Math.max(
            intensityTarget,
            engine.autoIntensity ? Math.max(0.15, combatIntensity) : 0
          )
        : 0
    musicIntensity += (target - musicIntensity) * damp(2)
    musicDuckLevel += (1 - musicDuckLevel) * damp(3.5)
    musicDuck.gain.value = musicDuckLevel * (paused ? 0.45 : 1)
    if (music.on) {
      const targets = musicTargets(musicIntensity)
      const blend = damp(1 / 0.5)
      for (let i = 0; i < MUSIC_LAYERS.length; i++) {
        const layer = music.layers[MUSIC_LAYERS[i]]
        layer.level += (targets[i] - layer.level) * blend
        layer.gainNode.gain.value = layer.level
      }
    }
    for (const voice of activeLoops) {
      voice.volumeCurrent += (voice.volumeTarget - voice.volumeCurrent) * damp(4)
      voice.gainCurrent +=
        (voice.gainTarget * voice.volumeCurrent - voice.gainCurrent) * damp(voice.fadeRate)
      voice.gainNode.gain.value = voice.gainCurrent
      if (voice.source && Math.abs(voice.pitchTarget - voice.pitchCurrent) > 1e-4) {
        voice.pitchCurrent += (voice.pitchTarget - voice.pitchCurrent) * damp(8)
        voice.source.playbackRate.value = voice.pitchCurrent
      }
    }
  }

  // --- offline self test ---------------------------------------------------

  async function selfTest(opts: SelfTestOptions = {}): Promise<SelfTestResult> {
    await ready
    const sampleRate = ctx.sampleRate
    const seconds = opts.seconds || 10
    const offlineCtx = new OfflineAudioContext(2, sampleRate * seconds, sampleRate)
    const handlers = new Map<string, Array<(payload: unknown) => void>>()
    const bus = {
      on(event: string, handler: (payload: unknown) => void) {
        if (!handlers.has(event)) handlers.set(event, [])
        handlers.get(event)!.push(handler)
      },
      emit(event: string, payload?: unknown) {
        for (const handler of handlers.get(event) || []) handler(payload)
      },
    }
    const matrix = new Float32Array(16)
    matrix[0] = matrix[5] = matrix[10] = matrix[15] = 1
    matrix[13] = 1.7
    const enemies: AudioEnemy[] = [
      { type: 'gull', alive: true, pos: { x: 6, y: 4, z: -9 } },
      { type: 'hound', alive: true, pos: { x: -8, y: 0, z: -14 } },
      { type: 'gull', alive: true, pos: { x: 0, y: 5, z: -30 } },
    ]
    const interiorBox = {
      min: { x: -99, y: -9, z: -99 },
      max: { x: 99, y: 99, z: 99 },
    }
    const testContext: AudioContextLike = {
      events: bus,
      params: {},
      camera: { matrixWorld: { elements: matrix } },
      enemies: { list: [] },
      level: {
        interiorBoxes: opts.interior
          ? [interiorBox]
          : [{ min: { x: 500, y: 0, z: 500 }, max: { x: 501, y: 1, z: 501 } }],
        objectives: [{ id: 'A', pos: { x: 4, y: 0, z: 3 } }],
      },
    }
    const offlineEngine = createEngine(testContext, offlineCtx, { buffers })
    const step = 0.02
    let steps = 0
    const script = (tick: number): void => {
      const time = tick * step
      if (tick === 0) bus.emit('game:state', { state: 'playing' })
      if (time < 3 && tick % 23 === 0)
        bus.emit('player:step', { surface: 'concrete', sprint: false })
      if (tick === 150) {
        for (const enemy of enemies) {
          testContext.enemies!.list!.push(enemy)
          bus.emit('enemy:spawn', { enemy })
        }
        bus.emit('enemy:alert', { enemy: enemies[0] })
        offlineEngine.setIntensity(1)
      }
      if (time >= 3 && time < 6) {
        if (tick % 4 === 0 && (time < 4.2 || time > 4.8)) {
          bus.emit('weapon:fire', {})
          bus.emit('impact', {
            point: { x: 4, y: 1, z: -12 },
            surface: tick % 8 ? 'metal' : 'concrete',
            from: 'player',
          })
          bus.emit('shell:bounce', {
            pos: { x: 0.6, y: 0, z: 0.2 },
            surface: 'concrete',
          })
        }
        if (tick % 13 === 0)
          bus.emit('enemy:fire', {
            enemy: enemies[0],
            pos: enemies[0].pos,
            type: 'gull',
          })
        if (tick % 17 === 0)
          bus.emit('enemy:fire', {
            enemy: enemies[1],
            pos: enemies[1].pos,
            type: 'hound',
          })
        if (tick % 25 === 0)
          bus.emit('enemy:step', { pos: enemies[1].pos, type: 'hound' })
      }
      if (tick === 300)
        bus.emit('explosion', { pos: { x: 3, y: 0, z: -5 }, size: 1.5 })
      if (tick === 350) bus.emit('player:hit', { amount: 20 })
      if (tick === 360) {
        enemies[0].alive = false
        bus.emit('enemy:killed', {
          enemy: enemies[0],
          pos: enemies[0].pos,
          type: 'gull',
        })
      }
      if (tick === 400) {
        bus.emit('objective:done', { id: 'A', index: 0, total: 3 })
        offlineEngine.setIntensity(0.15)
      }
    }
    for (let tick = 1; tick * step < seconds - 0.01; tick++) {
      offlineCtx.suspend(tick * step).then(() => {
        script(tick)
        offlineEngine.update(step)
        steps++
        offlineCtx.resume()
      })
    }
    script(0)
    offlineEngine.update(step)
    const renderStart = performance.now()
    const rendered = await offlineCtx.startRendering()
    const renderMs = performance.now() - renderStart
    const result: SelfTestResult = {
      interior: !!opts.interior,
      renderMs: Math.round(renderMs),
      steps,
      peak: 0,
      over: 0,
      nan: 0,
      rmsDb: [],
      inst: offlineEngine.debug(),
    }
    const left = rendered.getChannelData(0)
    const right = rendered.getChannelData(1)
    const half = Math.round(sampleRate / 2)
    for (let block = 0; block * half < left.length; block++) {
      let sum = 0
      for (let i = block * half; i < (block + 1) * half && i < left.length; i++) {
        const l = left[i]
        const r = right[i]
        if (!(Math.abs(l) < 1e9) || !(Math.abs(r) < 1e9)) result.nan++
        const mag = Math.max(Math.abs(l), Math.abs(r))
        if (mag > result.peak) result.peak = mag
        if (mag >= 0.999) result.over++
        sum += l * l + r * r
      }
      result.rmsDb.push(+(10 * Math.log10(sum / (2 * half) + 1e-12)).toFixed(1))
    }
    result.peak = +result.peak.toFixed(3)
    return result
  }

  // --- debug / public API --------------------------------------------------

  function stopAll(): void {
    const now = ctx.currentTime
    for (const bus of ['world', 'near', 'dry', 'music'] as const) {
      for (const voice of pools[bus]) {
        if (voice.endTime > now && voice.source) {
          try {
            voice.gainNode.gain.cancelScheduledValues(now)
            voice.gainNode.gain.setTargetAtTime(0, now, 0.004)
            voice.source.stop(now + 0.025)
          } catch {}
          voice.endTime = now
        }
      }
    }
    for (const voice of [...activeLoops]) {
      if (!ambienceLoops.has(voice)) voice.stop(0.05)
    }
  }

  function debug(): AudioDebug {
    let voices = 0
    const now = ctx.currentTime
    for (const bus of ['world', 'near', 'dry', 'music'] as const)
      for (const voice of pools[bus]) if (voice.endTime > now) voices++
    return {
      state: ctx.state,
      sampleRate: ctx.sampleRate,
      buffers: bufferCount,
      queued: queue.length,
      genMs: Math.round(genMs),
      bootMs: Math.round(bootMs),
      voices,
      loops: activeLoops.size,
      tracked: trackedEnemies.size,
      music: music.on,
      intensity: +musicIntensity.toFixed(2),
      interior: +interior.toFixed(2),
      gameState,
      reverb: [!!convolverOutdoor.buffer, !!convolverShed.buffer],
    }
  }

  Object.assign(engine, {
    ctx,
    resume,
    play,
    loop,
    update,
    ready,
    selfTest,
    setIntensity(value: number) {
      intensityTarget = clamp(+value || 0, 0, 1)
    },
    setInterior(value: number) {
      interiorTarget = clamp(+value || 0, 0, 1)
    },
    setVolume(value: number) {
      volumeLevel = clamp(+value, 0, 1)
      if (!Number.isFinite(volumeLevel)) volumeLevel = 0.9
      volume.gain.value = volumeLevel
    },
    setPaused(value: boolean) {
      paused = !!value
    },
    stopAll,
    names: Object.keys(SOUNDS).filter((name) => !SOUNDS[name].impulse),
    debug,
  })
  Object.defineProperty(engine, 'intensity', {
    get: () => musicIntensity,
    enumerable: true,
  })
  Object.defineProperty(engine, 'interior', {
    get: () => interior,
    enumerable: true,
  })
  return engine
}

// ---------------------------------------------------------------------------
// Standalone buffer renderer (used by the test bench / verification)
// ---------------------------------------------------------------------------

/**
 * Render one sound variant through the same synthesis + normalization path the
 * engine uses, without needing an AudioContext. Returns buffer statistics.
 */
export function renderSound(
  name: string,
  variant = 0,
  srOverride?: number
): RenderedSound | null {
  const def = SOUNDS[name]
  if (!def) return null
  const sr = srOverride || def.sr
  const variantIndex = variant % def.variants
  let result: SynthResult | SynthGenerator = def.gen(
    sr,
    createRng(hashString(name) + variantIndex * 7919),
    variantIndex
  )
  if (isGenerator(result)) {
    const gen = result as Generator<void, SynthResult, void>
    let step = gen.next()
    while (!step.done) step = gen.next()
    result = step.value
  }
  const channels = Array.isArray(result) ? result : [result]
  if (!def.loop) {
    for (const channel of channels)
      fadeEdges(channel, sr, def.impulse ? 0 : 3e-4, def.impulse ? 0.05 : 0.012)
  }
  let max = 0
  for (const channel of channels) max = Math.max(max, peak(channel))
  const gain = max > 0 ? def.peak / max : 1
  for (const channel of channels) scale(channel, gain)
  let outPeak = 0
  let sumSq = 0
  let count = 0
  let finite = true
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i++) {
      const sample = channel[i]
      if (!Number.isFinite(sample)) finite = false
      const magnitude = Math.abs(sample)
      if (magnitude > outPeak) outPeak = magnitude
      sumSq += sample * sample
      count++
    }
  }
  const rms = count ? Math.sqrt(sumSq / count) : 0
  const duration = channels[0].length / sr
  return {
    name,
    variant: variantIndex,
    sr,
    channels: channels.length,
    duration,
    peak: outPeak,
    rms,
    finite,
    silent: !(outPeak > 0) || rms < 1e-6,
  }
}
