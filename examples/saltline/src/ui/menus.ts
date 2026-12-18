/**
 * Menus state, persisted settings and controls panels — port of the original
 * `src/ui/menus.js`.
 *
 * The original builds the menu DOM with `innerHTML` and mutates it directly.
 * Here the state is reactive and `<Menus>` renders the same structure and
 * class names so `ui.css` applies unchanged.
 */

import { ref, type SignalRef } from '@rasenjs/reactive-signals'
import { PLAYER_DIMENSIONS, QUALITY_PRESETS, type QualityPreset } from '../config.ts'
import type { EventBus } from '../tools/events.ts'
import type { InputState } from '../player/input.ts'
import type { PlayerState } from '../player/player.ts'
import type { AudioEngine } from '../audio'

/** localStorage key for persisted user settings. */
export const SETTINGS_KEY = 'saltline.settings.v1'

/** Persisted user settings. */
export interface Settings {
  quality: string
  sens: number
  invertY: boolean
  volume: number
  fov: number
}

/** Default user settings. */
export const DEFAULT_SETTINGS: Settings = {
  quality: 'auto',
  sens: 1,
  invertY: false,
  volume: 0.8,
  fov: PLAYER_DIMENSIONS.fov,
}

/** Quality preset names in ascending order. */
export const QUALITY_NAMES = ['low', 'medium', 'high', 'ultra']

/** Selectable game modes. */
export type GameMode = 'mission' | 'holdout'
/** Selectable difficulty levels. */
export type Difficulty = 'standard' | 'hard' | 'brutal'
/** Which menu screen is currently visible. */
export type MenuScreen = 'none' | 'title' | 'paused' | 'dead' | 'complete'
/** Settings-panel tab identifiers. */
export type PanelTab = 'settings' | 'controls'

/** Load persisted settings, merged over defaults. */
export function loadSettings(): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS }
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null') as Partial<Settings> | null
    if (raw && typeof raw === 'object') {
      if (raw.quality === 'auto' || QUALITY_NAMES.includes(raw.quality as string)) {
        out.quality = raw.quality as string
      }
      if (Number.isFinite(raw.sens)) out.sens = Math.min(3, Math.max(0.2, raw.sens as number))
      out.invertY = !!raw.invertY
      if (Number.isFinite(raw.volume)) out.volume = Math.min(1, Math.max(0, raw.volume as number))
      if (Number.isFinite(raw.fov)) out.fov = Math.min(95, Math.max(60, raw.fov as number))
    }
  } catch {
    // ignore
  }
  return out
}

/** Persist settings to localStorage. */
export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
  } catch {
    // ignore
  }
}

/** Callbacks the menu invokes on game-flow actions. */
export interface MenuActions {
  deploy(): void
  resume(): void
  restart(): void
  retry(): void
  redeploy(): void
}

/** Dependencies for {@link createMenus}. */
export interface MenusContext {
  events: EventBus
  input: InputState
  player: PlayerState
  audio: AudioEngine
  params: Record<string, string | undefined>
  quality: QualityPreset
  render?: { setQuality?: (quality: QualityPreset) => void }
  actions: MenuActions
}

/** Reactive menu visibility and actions. */
export interface MenusState {
  events: EventBus
  actions: MenuActions
  screen: SignalRef<MenuScreen>
  panelOpen: SignalRef<boolean>
  panelTab: SignalRef<PanelTab>
  settings: Settings
  quality: SignalRef<string>
  activeQuality: SignalRef<string>
  sens: SignalRef<number>
  invertY: SignalRef<boolean>
  volume: SignalRef<number>
  fov: SignalRef<number>
  lookMode: SignalRef<string>
  deadTime: SignalRef<string>
  deadRelays: SignalRef<string>
  deadRelaysLabel: SignalRef<string>
  debriefTime: SignalRef<string>
  debriefAcc: SignalRef<string>
  debriefKills: SignalRef<string>
  debriefRetries: SignalRef<string>
  debriefRating: SignalRef<string>
  locationCardOn: SignalRef<boolean>
  mode: SignalRef<GameMode>
  difficulty: SignalRef<Difficulty>
  fullscreenLabel: SignalRef<string>
  fullscreenAvailable: SignalRef<boolean>
  qnote: SignalRef<string>
  fmtTime(seconds: number): string
  show(screen: MenuScreen): void
  locationCard(on: boolean): void
  setLookMode(text: string): void
  setDead(info: { time: number; relays: number; total: number; label?: string; value?: string }): void
  setDebrief(info: {
    time: number
    accuracy: number | null
    kills: number
    retries: number
    rating: string
  }): void
  applySettings(which?: string): void
  closePanel(): boolean
  openPanel(tab: PanelTab): void
  setTab(tab: PanelTab): void
  setQuality(quality: string): void
  setSens(value: number): void
  setInvertY(value: boolean): void
  setVolume(value: number): void
  setFov(value: number): void
  toggleFullscreen(): void
  setMode(mode: GameMode): void
  setDifficulty(difficulty: Difficulty): void
  getScreen(): MenuScreen
  isPanelOpen(): boolean
}

function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

/** Create the reactive menus state. */
export function createMenus(context: MenusContext): MenusState {
  const settings = loadSettings()
  const screen = ref<MenuScreen>('none')
  const panelOpen = ref(false)
  const panelTab = ref<PanelTab>('settings')
  const quality = ref(settings.quality)
  const activeQuality = ref('')
  const sens = ref(settings.sens)
  const invertY = ref(settings.invertY)
  const volume = ref(settings.volume)
  const fov = ref(settings.fov)
  const lookMode = ref('')
  const deadTime = ref('00:00')
  const deadRelays = ref('0/3')
  const deadRelaysLabel = ref('Relays cut')
  const debriefTime = ref('00:00')
  const debriefAcc = ref('0%')
  const debriefKills = ref('0')
  const debriefRetries = ref('0')
  const debriefRating = ref('Clean')
  const locationCardOn = ref(false)
  const mode = ref<GameMode>('mission')
  const difficulty = ref<Difficulty>('standard')
  const fullscreenLabel = ref('Enter fullscreen')
  const fullscreenAvailable = ref(true)
  const qnote = ref('')

  const doc = typeof document !== 'undefined' ? document : null
  const fullscreenElement = (): Element | null => {
    if (!doc) return null
    const d = doc as Document & {
      webkitFullscreenElement?: Element | null
      webkitFullscreenEnabled?: boolean
    }
    return d.fullscreenElement || d.webkitFullscreenElement || null
  }
  const fullscreenTarget = (): HTMLElement | null => {
    if (!doc) return null
    return doc.getElementById('app') || doc.documentElement
  }
  const canFullscreen = (): boolean => {
    if (!doc) return false
    const d = doc as Document & {
      webkitFullscreenEnabled?: boolean
      webkitFullscreenElement?: Element | null
    }
    const target = fullscreenTarget() as (HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void
    }) | null
    const hasRequest = !!(target && (target.requestFullscreen || target.webkitRequestFullscreen))
    const enabled = d.fullscreenEnabled !== false && d.webkitFullscreenEnabled !== false
    return hasRequest && enabled
  }
  fullscreenAvailable.value = canFullscreen()

  function updateFullscreenLabel(): void {
    fullscreenLabel.value = fullscreenElement() ? 'Exit fullscreen' : 'Enter fullscreen'
  }
  if (doc) {
    doc.addEventListener('fullscreenchange', updateFullscreenLabel)
    doc.addEventListener('webkitfullscreenchange', updateFullscreenLabel)
  }

  function updateQNote(): void {
    const current =
      settings.quality === 'auto' ? context.quality.name : settings.quality
    activeQuality.value = current || ''
    qnote.value =
      settings.quality === 'auto'
        ? `Quality was picked for this device (${current || 'default'}). Lower it if the frame rate struggles.`
        : 'Quality changes apply at once; shadows and reflections may take a moment to rebuild.'
  }

  function applySettings(which?: string): void {
    if (!which || which === 'sens') context.input.sensitivity = settings.sens
    if (!which || which === 'invertY') context.input.invertY = settings.invertY
    if (!which || which === 'volume') {
      try {
        context.audio.setVolume(settings.volume)
      } catch (error) {
        console.error(error)
      }
    }
    if (!which || which === 'fov') {
      if (context.player && context.player.setFov) context.player.setFov(settings.fov)
    }
    if (
      which === 'quality' ||
      (!which &&
        settings.quality !== 'auto' &&
        !context.params.shot &&
        !context.params.q &&
        settings.quality !== context.quality.name)
    ) {
      const preset = QUALITY_PRESETS[settings.quality]
      if (preset) {
        try {
          if (context.render && context.render.setQuality) {
            context.render.setQuality({ ...preset })
          } else {
            Object.assign(context.quality, preset)
          }
        } catch (error) {
          console.error('[game] setQuality failed', error)
        }
      }
    }
    updateQNote()
  }

  function syncSettingsRefs(): void {
    quality.value = settings.quality
    sens.value = settings.sens
    invertY.value = settings.invertY
    volume.value = settings.volume
    fov.value = settings.fov
  }

  const menus: MenusState = {
    events: context.events,
    actions: context.actions,
    screen,
    panelOpen,
    panelTab,
    settings,
    quality,
    activeQuality,
    sens,
    invertY,
    volume,
    fov,
    lookMode,
    deadTime,
    deadRelays,
    deadRelaysLabel,
    debriefTime,
    debriefAcc,
    debriefKills,
    debriefRetries,
    debriefRating,
    locationCardOn,
    mode,
    difficulty,
    fullscreenLabel,
    fullscreenAvailable,
    qnote,
    fmtTime: formatTime,
    show(next) {
      if (next === screen.value) return
      screen.value = next
      menus.closePanel()
      if (next !== 'none') {
        syncSettingsRefs()
        updateQNote()
      } else if (doc && doc.activeElement && doc.activeElement instanceof HTMLElement) {
        const menuEl = doc.querySelector('.menu')
        if (menuEl && menuEl.contains(doc.activeElement)) doc.activeElement.blur()
      }
    },
    locationCard(on) {
      locationCardOn.value = !!on
    },
    setLookMode(text) {
      lookMode.value = text || ''
    },
    setDead(info) {
      deadTime.value = formatTime(info.time)
      deadRelaysLabel.value = info.label || 'Relays cut'
      deadRelays.value = info.value ?? `${info.relays}/${info.total}`
    },
    setDebrief(info) {
      debriefTime.value = formatTime(info.time)
      debriefAcc.value = info.accuracy == null ? '\u2014' : `${Math.round(info.accuracy * 100)}%`
      debriefKills.value = String(info.kills)
      debriefRetries.value = String(info.retries)
      debriefRating.value = info.rating
    },
    applySettings,
    closePanel() {
      if (!panelOpen.value) return false
      panelOpen.value = false
      return true
    },
    openPanel(tab) {
      panelOpen.value = true
      panelTab.value = tab
      syncSettingsRefs()
      updateQNote()
    },
    setTab(tab) {
      panelTab.value = tab
    },
    setQuality(next) {
      settings.quality = next
      syncSettingsRefs()
      applySettings('quality')
      saveSettings(settings)
    },
    setSens(value) {
      settings.sens = value
      syncSettingsRefs()
      applySettings('sens')
      saveSettings(settings)
    },
    setInvertY(value) {
      settings.invertY = !!value
      syncSettingsRefs()
      applySettings('invertY')
      saveSettings(settings)
    },
    setVolume(value) {
      settings.volume = value
      syncSettingsRefs()
      applySettings('volume')
      saveSettings(settings)
    },
    setFov(value) {
      settings.fov = value
      syncSettingsRefs()
      applySettings('fov')
      saveSettings(settings)
    },
    toggleFullscreen() {
      if (!doc) return
      const target = fullscreenTarget() as (HTMLElement & {
        webkitRequestFullscreen?: () => Promise<void> | void
      }) | null
      const d = doc as Document & {
        webkitExitFullscreen?: () => Promise<void> | void
      }
      try {
        if (fullscreenElement()) {
          const exit = doc.exitFullscreen || d.webkitExitFullscreen
          if (exit) exit.call(doc)
          return
        }
        if (!target) return
        const request = target.requestFullscreen || target.webkitRequestFullscreen
        if (!request) {
          fullscreenLabel.value = 'Fullscreen is not available here'
          return
        }
        const result = request.call(target) as Promise<void> | void
        if (result && typeof (result as Promise<void>).catch === 'function') {
          ;(result as Promise<void>).catch(() => {
            fullscreenLabel.value = 'Fullscreen is not available here'
          })
        }
      } catch {
        fullscreenLabel.value = 'Fullscreen is not available here'
      }
    },
    setMode(next) {
      mode.value = next
    },
    setDifficulty(next) {
      difficulty.value = next
    },
    getScreen() {
      return screen.value
    },
    isPanelOpen() {
      return panelOpen.value
    },
  }

  syncSettingsRefs()
  updateQNote()
  return menus
}
