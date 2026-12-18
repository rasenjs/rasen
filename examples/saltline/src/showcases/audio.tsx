/**
 * `?show=audio` — the audio test bench.
 *
 * A small scene (three `<Surface>` boxes on an asphalt plane) plus a DOM
 * overlay listing every sound in the library. Each row has a button that plays
 * a one-shot, toggles a loop, or marks an impulse response. "play all" fires
 * every one-shot with a stagger; "stop all" stops the panel's loops and every
 * active one-shot voice; "verify" renders every sound through the synthesis
 * path and logs a name → duration/peak/RMS table.
 *
 * Works with `?noaudio` (the engine falls back to the silent stub).
 */

import { com, each, type Mountable } from '@rasenjs/core'
import { mount } from '@rasenjs/dom'
import type { GfxNode } from '@rasenjs/gfx'
import { ref, type SignalRef } from '@rasenjs/reactive-signals'
import type { ShowcaseModule } from './types'
import { Surface } from '../materials/index.ts'
import { boxGeometry, planeGeometry } from '../tools/geometry.ts'
import { createEventBus, type EventBus } from '../tools/events.ts'
import {
  createAudio,
  renderSound,
  type AudioContextLike,
  type AudioEngine,
  type LoopHandle,
  type RenderedSound,
} from '../audio'
import { SOUNDS } from '../audio/library.ts'

// ---------------------------------------------------------------------------
// Scene
// ---------------------------------------------------------------------------

const GROUND = planeGeometry(40, 40, 0)
const BOX = boxGeometry(2, 2, 2, 'bottom')

const AudioScene = com((): Mountable<GfxNode> => (
  <group>
    <Surface material="asphalt" geometry={GROUND} />
    <Surface material="concrete" geometry={BOX} x={-3} y={0} z={0} />
    <Surface material="steel_galv" geometry={BOX} x={0} y={0} z={0} />
    <Surface material="paint_teal" geometry={BOX} x={3} y={0} z={0} />
  </group>
))

// ---------------------------------------------------------------------------
// Bench state
// ---------------------------------------------------------------------------

interface BenchState {
  engine: AudioEngine | null
  events: EventBus
  status: SignalRef<string>
  activeLoops: Map<string, LoopHandle>
  started: boolean
}

const state: BenchState = {
  engine: null,
  events: createEventBus(),
  status: ref('booting…'),
  activeLoops: new Map(),
  started: false,
}

// ---------------------------------------------------------------------------
// Verification
// ---------------------------------------------------------------------------

function verifySounds(allVariants = false): RenderedSound[] {
  const rows: RenderedSound[] = []
  const failures: string[] = []
  for (const name of Object.keys(SOUNDS)) {
    const def = SOUNDS[name]
    const variants = allVariants ? def.variants : 1
    for (let v = 0; v < variants; v++) {
      const row = renderSound(name, v)
      if (!row) {
        failures.push(`${name}#${v}: missing`)
        continue
      }
      if (!row.finite) failures.push(`${name}#${v}: non-finite samples`)
      if (row.silent) failures.push(`${name}#${v}: silent`)
      if (row.duration <= 0) failures.push(`${name}#${v}: zero duration`)
      if (row.channels < 1) failures.push(`${name}#${v}: no channels`)
      if (v === 0) rows.push(row)
    }
  }
  console.table(
    rows.map((r) => ({
      name: r.name,
      sr: r.sr,
      ch: r.channels,
      duration: +r.duration.toFixed(3),
      peak: +r.peak.toFixed(3),
      rms: +r.rms.toFixed(4),
      finite: r.finite,
      silent: r.silent,
    }))
  )
  if (failures.length) console.error('[audio] verification failures:', failures)
  else
    console.log(
      `[audio] verified ${rows.length} sounds${allVariants ? ' (all variants)' : ''}: finite, non-silent, correctly sized`
    )
  return rows
}

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------

function playSound(name: string): void {
  const engine = state.engine
  if (!engine) return
  const def = SOUNDS[name]
  if (!def) return
  if (def.impulse) {
    state.status.value = `${name}: impulse response (not playable)`
    return
  }
  if (def.loop) {
    const existing = state.activeLoops.get(name)
    if (existing && existing.alive) {
      existing.stop(0.15)
      state.activeLoops.delete(name)
      state.status.value = `stopped loop ${name}`
    } else {
      const handle = engine.loop(name, { gain: 0.8 })
      state.activeLoops.set(name, handle)
      state.status.value = `looping ${name}`
    }
    return
  }
  const ok = engine.play(name, { gain: 0.9 })
  state.status.value = ok ? `played ${name}` : `${name}: not ready or silent`
}

let playAllTimers: number[] = []

function playAll(): void {
  const engine = state.engine
  if (!engine) return
  for (const timer of playAllTimers) clearTimeout(timer)
  playAllTimers = []
  const names = Object.keys(SOUNDS).filter(
    (name) => !SOUNDS[name].loop && !SOUNDS[name].impulse
  )
  let index = 0
  const next = (): void => {
    if (index >= names.length) {
      state.status.value = `played ${names.length} sounds`
      return
    }
    const name = names[index++]
    engine.play(name, { gain: 0.7 })
    state.status.value = `playing ${name} (${index}/${names.length})`
    playAllTimers.push(window.setTimeout(next, 450))
  }
  next()
}

function stopAll(): void {
  const engine = state.engine
  if (!engine) return
  for (const timer of playAllTimers) clearTimeout(timer)
  playAllTimers = []
  for (const handle of state.activeLoops.values()) handle.stop(0.05)
  state.activeLoops.clear()
  engine.stopAll?.()
  state.status.value = 'stopped all'
}

function runVerify(): void {
  state.status.value = 'verifying…'
  const rows = verifySounds()
  const bad = rows.filter((r) => !r.finite || r.silent || r.duration <= 0)
  state.status.value = bad.length
    ? `verify: ${bad.length} failed`
    : `verify: ${rows.length} sounds OK`
}

// ---------------------------------------------------------------------------
// DOM overlay
// ---------------------------------------------------------------------------

/**
 * The bench reuses the game's own UI stylesheet (`.panel`, `.panel-h`, `.tab`,
 * `.panel-b`, `.btn.small`, `h3`, `.panel-note`) and the title screen's dark
 * reading scrim + letterbox bars, so it reads as part of the same interface.
 */
const SOUND_GROUPS: Array<{ title: string; names: string[] }> = [
  {
    title: 'Weapon',
    names: [
      'rifle_shot',
      'rifle_tail_out',
      'rifle_tail_in',
      'rifle_dry',
      'reload_magout',
      'reload_magin',
      'reload_bolt',
      'shell_bounce',
    ],
  },
  {
    title: 'Player',
    names: [
      'step_concrete',
      'step_water',
      'step_metal',
      'land',
      'jump',
      'hurt',
      'ear_ring',
    ],
  },
  {
    title: 'Impacts',
    names: [
      'impact_metal',
      'impact_concrete',
      'impact_wood',
      'impact_water',
      'impact_enemy',
      'impact_glass',
      'whiz',
      'ricochet',
    ],
  },
  {
    title: 'Enemies',
    names: [
      'gull_fire',
      'hound_fire',
      'hound_step',
      'gull_die',
      'hound_die',
      'telegraph',
      'alert',
      'explosion',
      'relay_cut',
    ],
  },
  {
    title: 'Ambience',
    names: [
      'thunder',
      'foghorn',
      'gull_cry',
      'halyard',
      'container_bang',
      'gull_rotor',
      'hound_servo',
      'relay_hum',
      'rain',
      'rain_interior',
      'wind',
      'sea',
    ],
  },
  {
    title: 'UI & stingers',
    names: [
      'ui_click',
      'ui_hover',
      'objective',
      'objective_all',
      'complete',
      'death',
    ],
  },
  {
    title: 'Music',
    names: [
      'music_drone',
      'music_ost',
      'music_perc',
      'music_brass',
      'music_motif',
    ],
  },
  {
    title: 'Impulse responses',
    names: ['ir_outdoor', 'ir_shed'],
  },
]

const VEIL_STYLE = {
  position: 'fixed',
  inset: 0,
  pointerEvents: 'none',
  zIndex: 4,
  background:
    'linear-gradient(90deg, rgba(6, 8, 10, 0.82) 0%, rgba(6, 8, 10, 0.5) 38%, rgba(6, 8, 10, 0) 72%), linear-gradient(270deg, rgba(6, 8, 10, 0.82) 0%, rgba(6, 8, 10, 0.5) 38%, rgba(6, 8, 10, 0) 72%), linear-gradient(0deg, rgba(6, 8, 10, 0.7) 0%, rgba(6, 8, 10, 0) 46%), rgba(6, 8, 10, 0.35)',
}

const BAR_TOP_STYLE = {
  position: 'fixed',
  left: 0,
  right: 0,
  top: 0,
  height: 'clamp(14px, 5.5vh, 52px)',
  background: '#000',
  pointerEvents: 'none',
  zIndex: 4,
}

const BAR_BOTTOM_STYLE = {
  position: 'fixed',
  left: 0,
  right: 0,
  bottom: 0,
  height: 'clamp(14px, 5.5vh, 52px)',
  background: '#000',
  pointerEvents: 'none',
  zIndex: 4,
}

const PANEL_STYLE = {
  pointerEvents: 'auto',
}

const CONTROLS_STYLE = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: '8px',
  marginTop: '14px',
}

const STATUS_STYLE = {
  color: 'var(--signal)',
  minHeight: '18px',
  wordBreak: 'break-word',
}

const ITEM_STYLE = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '10px',
  padding: '3px 0',
  borderBottom: '1px solid rgba(232, 228, 218, 0.08)',
}

const NAME_STYLE = {
  font: '400 11px/1.4 var(--f-mono)',
  letterSpacing: '0.02em',
  color: 'var(--bone-dim)',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
}

const ROW_BUTTON_STYLE = {
  minHeight: '24px',
  padding: '1px 10px 0',
  fontSize: '10px',
  letterSpacing: '0.16em',
}

interface SoundItem {
  name: string
}

interface SoundGroup {
  title: string
  items: SoundItem[]
}

interface AudioPanelProps {
  groups: SoundGroup[]
  status: SignalRef<string>
  onPlay: (name: string) => void
  onPlayAll: () => void
  onStopAll: () => void
  onVerify: () => void
}

const AudioPanel = com((props: AudioPanelProps): Mountable<HTMLElement> => {
  const groups = props.groups
  const status = props.status
  const onPlay = props.onPlay
  const onPlayAll = props.onPlayAll
  const onStopAll = props.onStopAll
  const onVerify = props.onVerify
  return (
    <div>
      <div style={VEIL_STYLE} />
      <div style={BAR_TOP_STYLE} />
      <div style={BAR_BOTTOM_STYLE} />
      <div class="panel" style={PANEL_STYLE}>
        <div class="panel-h">
          <div class="tabs">
            <span class="tab" aria-selected="true">
              Audio bench
            </span>
          </div>
        </div>
        <div class="panel-b">
          <div style={CONTROLS_STYLE}>
            <button class="btn small" onClick={onPlayAll}>
              Play all
            </button>
            <button class="btn small" onClick={onStopAll}>
              Stop all
            </button>
            <button class="btn small" onClick={onVerify}>
              Verify
            </button>
          </div>
          <div class="panel-note" style={STATUS_STYLE}>
            {status}
          </div>
          {each(groups, (group: SoundGroup) => {
            const title = group.title
            const items = group.items
            return (
              <div>
                <h3>{title}</h3>
                {each(items, (item: SoundItem) => {
                  const name = item.name
                  const def = SOUNDS[name]
                  const label = def.loop ? 'Loop' : def.impulse ? 'IR' : 'Play'
                  const disabled = !!def.impulse
                  return (
                    <div style={ITEM_STYLE}>
                      <span style={NAME_STYLE}>{name}</span>
                      <button
                        class="btn small"
                        style={ROW_BUTTON_STYLE}
                        disabled={disabled}
                        onClick={() => onPlay(name)}
                      >
                        {label}
                      </button>
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
})

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

declare global {
  interface Window {
    __audio?: {
      ready: Promise<AudioEngine>
      readonly engine: AudioEngine | null
      verify: (allVariants?: boolean) => RenderedSound[]
      renderSound: typeof renderSound
      names: string[]
    }
  }
}

function mountPanel(): void {
  const host = document.createElement('div')
  host.id = 'audio-bench'
  document.body.appendChild(host)
  const groups: SoundGroup[] = SOUND_GROUPS.map((group) => ({
    title: group.title,
    items: group.names.map((name) => ({ name })),
  }))
  mount(
    AudioPanel({
      groups,
      status: state.status,
      onPlay: playSound,
      onPlayAll: playAll,
      onStopAll: stopAll,
      onVerify: runVerify,
    }),
    host
  )
}

function ensureSetup(): void {
  if (state.started) return
  state.started = true
  const params = Object.fromEntries(new URLSearchParams(location.search))
  const context: AudioContextLike = {
    events: state.events,
    params,
    game: { state: 'playing' },
    level: { interiorBoxes: [], objectives: [] },
    enemies: { list: [] },
  }
  const enginePromise = createAudio(context).then(async (engine) => {
    state.engine = engine
    state.events.emit('game:state', { state: 'playing' })
    state.status.value = engine.silent ? 'silent (?noaudio)' : 'ready'
    mountPanel()
    await engine.ready
    return engine
  })
  window.__audio = {
    ready: enginePromise,
    get engine() {
      return state.engine
    },
    verify: verifySounds,
    renderSound,
    names: Object.keys(SOUNDS),
  }
}

// ---------------------------------------------------------------------------
// Showcase module
// ---------------------------------------------------------------------------

export const audioShowcase: ShowcaseModule = {
  Scene: AudioScene,
  view: () => {
    ensureSetup()
    return {
      cam: [0, 3, 8],
      target: [0, 1, 0],
      update: (dt: number) => {
        state.engine?.update(dt)
      },
    }
  },
}
