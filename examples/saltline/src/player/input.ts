/**
 * Keyboard, mouse, pointer-lock, touch and gamepad controls.
 *
 * Port of the original Saltline `src/input/input.js`. The original creates the
 * touch-control DOM imperatively; here the input state exposes reactive refs
 * that the `<TouchControls>` component renders, while the canvas-level touch
 * stick / look handling stays in this module.
 */

import { ref, type SignalRef } from '@rasenjs/reactive-signals'
import type { EventBus } from '../tools/events.ts'

/** Keyboard key → action mapping. */
export const KEY_BINDINGS: Record<string, string> = {
  KeyW: 'forward',
  KeyS: 'back',
  KeyA: 'left',
  KeyD: 'right',
  Space: 'jump',
  ShiftLeft: 'sprint',
  ShiftRight: 'sprint',
  KeyC: 'crouch',
  ControlLeft: 'crouch',
  ControlRight: 'crouch',
  KeyR: 'reload',
  KeyE: 'interact',
  KeyF: 'melee',
  KeyV: 'melee',
  Escape: 'pause',
  KeyP: 'pause',
  KeyQ: 'alt',
  Enter: 'fire',
  NumpadEnter: 'fire',
  ArrowLeft: 'turnL',
  ArrowRight: 'turnR',
  ArrowUp: 'turnU',
  ArrowDown: 'turnD',
  KeyJ: 'turnL',
  KeyL: 'turnR',
  KeyI: 'turnU',
  KeyK: 'turnD',
}

const MOUSE_SENS = 0.0021
const TOUCH_SENS = 0.0052
const TURN_SPEED = 2.1
const PAD_LOOK = 3
const STICK_RADIUS = 58

const NON_GAMEPLAY_KEYS: Record<string, number> = { pause: 1 }

const PAD_BUTTONS: Record<number, string> = {
  0: 'jump',
  1: 'crouch',
  2: 'reload',
  3: 'interact',
  5: 'melee',
  6: 'ads',
  7: 'fire',
  9: 'pause',
  10: 'sprint',
  11: 'melee',
}

const PAD_BUTTON_KEYS = Object.keys(PAD_BUTTONS).map(Number)

/** Pointer capture mode: pointer lock, drag-look or touch controls. */
export type InputMode = 'lock' | 'drag' | 'touch'

/** State of one on-screen virtual stick. */
export interface TouchStickState {
  on: boolean
  x: number
  y: number
  nubX: number
  nubY: number
}

/** DOM elements and callbacks the input system attaches to. */
export interface InputContext {
  events: EventBus
  canvas?: HTMLElement | null
  params?: Record<string, string | undefined>
}

/** Aggregated per-frame input state and actions. */
export interface InputState {
  move: { x: number; y: number }
  look: { dx: number; dy: number }
  fire: boolean
  ads: boolean
  sprint: boolean
  crouch: boolean
  locked: boolean
  touch: boolean
  gamepad: boolean
  sensitivity: number
  invertY: boolean
  mode: InputMode
  down(name: string): boolean
  pressed(name: string): boolean
  update(dt: number): void
  endFrame(): void
  requestLock(): void
  exitLock(): void
  setGameplay(on: boolean): void
  setPrompt(on: boolean): void
  onModeChange(cb: (mode: InputMode) => void): void
  describeMode(): string
  /** Reactive touch UI state. */
  touchMode: SignalRef<boolean>
  touchActive: SignalRef<boolean>
  touchStick: SignalRef<TouchStickState>
  touchButtons: SignalRef<Record<string, boolean>>
  adsToggle: SignalRef<boolean>
  promptOn: SignalRef<boolean>
  touchButton(action: string, down: boolean): void
  touchLookDelta(dx: number, dy: number): void
}

function resolveCanvas(context: InputContext): HTMLElement | null {
  if (context.canvas) return context.canvas
  if (typeof document === 'undefined') return null
  // The Rasen canvas lives inside `#game`; the static index.html canvas may
  // still be present with the same id, so prefer the live one.
  return (
    document.querySelector<HTMLElement>('#game canvas') ??
    document.querySelector<HTMLElement>('canvas#view') ??
    document.getElementById('view')
  )
}

/** Create the keyboard/mouse/gamepad/touch input system. */
export function createInput(context: InputContext): InputState {
  // The Rasen `<canvas>` is created at mount time, after this factory runs
  // during the parent's render, so resolve it lazily on first use.
  let canvas: HTMLElement | null = context.canvas ?? null
  let canvasBound = false
  function ensureCanvas(): HTMLElement | null {
    if (!canvas) canvas = resolveCanvas(context)
    if (canvas && !canvasBound) {
      canvasBound = true
      bindCanvas(canvas)
    }
    return canvas
  }
  const downSet = new Set<string>()
  const pressedSet = new Set<string>()
  const sources: Record<'key' | 'mouse' | 'touch' | 'pad', Set<string>> = {
    key: new Set(),
    mouse: new Set(),
    touch: new Set(),
    pad: new Set(),
  }

  let gameplay = false
  let everLocked = false
  let lockRequestedAt = 0
  let mouseButtons = 0
  const modeListeners: Array<(mode: InputMode) => void> = []

  const touchMode = ref(false)
  const touchActive = ref(false)
  const touchStick = ref<TouchStickState>({ on: false, x: 0, y: 0, nubX: 0, nubY: 0 })
  const touchButtons = ref<Record<string, boolean>>({
    fire: false,
    ads: false,
    reload: false,
    jump: false,
    interact: false,
    pause: false,
  })
  const adsToggle = ref(false)
  const promptOn = ref(false)

  const state: InputState = {
    move: { x: 0, y: 0 },
    look: { dx: 0, dy: 0 },
    fire: false,
    ads: false,
    sprint: false,
    crouch: false,
    locked: false,
    touch: false,
    gamepad: false,
    sensitivity: 1,
    invertY: false,
    mode: 'lock',
    down(name) {
      return downSet.has(name) && (gameplay || NON_GAMEPLAY_KEYS[name] === 1)
    },
    pressed(name) {
      return pressedSet.has(name) && (gameplay || NON_GAMEPLAY_KEYS[name] === 1)
    },
    update,
    endFrame,
    requestLock,
    exitLock,
    setGameplay,
    setPrompt,
    onModeChange(cb) {
      modeListeners.push(cb)
    },
    describeMode,
    touchMode,
    touchActive,
    touchStick,
    touchButtons,
    adsToggle,
    promptOn,
    touchButton,
    touchLookDelta,
  }

  function setMode(mode: InputMode): void {
    if (state.mode === mode) return
    state.mode = mode
    for (const cb of modeListeners) {
      try {
        cb(mode)
      } catch (error) {
        console.error(error)
      }
    }
  }

  function setAction(
    source: 'key' | 'mouse' | 'touch' | 'pad',
    action: string | null,
    on: boolean
  ): void {
    if (!action) return
    const set = sources[source]
    if (on) {
      if (set.has(action)) return
      set.add(action)
      if (!downSet.has(action)) {
        downSet.add(action)
        pressedSet.add(action)
      }
    } else {
      if (!set.delete(action)) return
      if (
        !sources.key.has(action) &&
        !sources.mouse.has(action) &&
        !sources.touch.has(action) &&
        !sources.pad.has(action)
      ) {
        downSet.delete(action)
      }
    }
  }

  function clearAll(): void {
    for (const key of Object.keys(sources) as Array<keyof typeof sources>) {
      sources[key].clear()
    }
    downSet.clear()
    mouseButtons = 0
    adsToggle.value = false
    touchButtons.value = { ...touchButtons.value, ads: false }
    touchStick.value = { on: false, x: 0, y: 0, nubX: 0, nubY: 0 }
    stickId = -1
    lookId = -1
  }

  // --- keyboard -------------------------------------------------------------

  window.addEventListener('keydown', (event) => {
    const action = KEY_BINDINGS[event.code]
    if (!action) return
    const target = event.target as HTMLElement | null
    if (
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')
    ) {
      return
    }
    if (
      target &&
      target.tagName === 'BUTTON' &&
      (event.code === 'Space' || event.code === 'Enter' || event.code === 'NumpadEnter')
    ) {
      return
    }
    if (
      gameplay &&
      (event.code === 'Space' || event.code.startsWith('Arrow') || event.code === 'ControlLeft')
    ) {
      event.preventDefault()
    }
    if (!event.repeat) setAction('key', action, true)
  })

  window.addEventListener('keyup', (event) => {
    setAction('key', KEY_BINDINGS[event.code] ?? null, false)
  })

  window.addEventListener('blur', () => {
    clearAll()
  })

  // --- mouse ----------------------------------------------------------------

  const mouseAction = (button: number): string | null =>
    button === 0 ? 'fire' : button === 2 ? 'ads' : button === 1 ? 'melee' : null

  let lastTouchAt = 0

  function bindCanvas(el: HTMLElement): void {
    el.addEventListener('mousedown', (event) => {
      if (state.touch && performance.now() - lastTouchAt < 800) return
      if (!gameplay) return
      if (!state.locked && state.mode === 'lock') {
        requestLock()
        event.preventDefault()
        return
      }
      mouseButtons |= 1 << event.button
      setAction('mouse', mouseAction(event.button), true)
      event.preventDefault()
    })
    bindTouch(el)
  }

  window.addEventListener('mouseup', (event) => {
    mouseButtons &= ~(1 << event.button)
    setAction('mouse', mouseAction(event.button), false)
  })

  window.addEventListener('contextmenu', (event) => {
    if (event.target === canvas || gameplay) event.preventDefault()
  })

  let dragX = 0.5
  let dragY = 0.5
  let dragMoved = false
  let lastClientX = 0
  let lastClientY = 0

  document.addEventListener('mouseleave', () => {
    dragMoved = false
  })

  window.addEventListener('mousemove', (event) => {
    if (!gameplay) return
    if (state.mode === 'drag') {
      dragX = event.clientX / Math.max(1, window.innerWidth)
      dragY = event.clientY / Math.max(1, window.innerHeight)
      dragMoved = true
    }
    if (!state.locked && state.mode !== 'drag') return
    // Some embedded browsers (VS Code Simple Browser) report movementX/Y as 0
    // even while the pointer moves; fall back to the client-coordinate delta so
    // drag mode still turns the camera with plain mouse movement.
    let dx = event.movementX || 0
    let dy = event.movementY || 0
    if (dx === 0 && dy === 0 && state.mode === 'drag') {
      dx = event.clientX - lastClientX
      dy = event.clientY - lastClientY
    }
    lastClientX = event.clientX
    lastClientY = event.clientY
    if (Math.abs(dx) > 400 || Math.abs(dy) > 400) return
    state.look.dx += dx * MOUSE_SENS * state.sensitivity
    state.look.dy += dy * MOUSE_SENS * state.sensitivity * (state.invertY ? -1 : 1)
  })

  // --- pointer lock ---------------------------------------------------------

  document.addEventListener('pointerlockchange', () => {
    state.locked = document.pointerLockElement === canvas
    if (state.locked) {
      everLocked = true
      lockRequestedAt = 0
      if (!state.touch) setMode('lock')
    } else {
      sources.mouse.clear()
      downSet.delete('fire')
      downSet.delete('ads')
      for (const action of sources.key) downSet.add(action)
      mouseButtons = 0
    }
    context.events.emit('input:lock', { locked: state.locked })
  })

  document.addEventListener('pointerlockerror', () => {
    lockFailed()
  })

  function lockFailed(): void {
    lockRequestedAt = 0
    if (state.locked || state.touch) return
    if (!everLocked) setMode('drag')
  }

  function requestLock(): void {
    if (state.touch || state.locked) return
    const el = ensureCanvas()
    if (!el || !el.requestPointerLock) {
      lockFailed()
      return
    }
    try {
      lockRequestedAt = performance.now()
      const result = el.requestPointerLock() as unknown as Promise<void> | undefined
      if (result && typeof result.catch === 'function') {
        result.catch(() => lockFailed())
      }
    } catch {
      lockFailed()
    }
    try {
      el.focus({ preventScroll: true })
    } catch {
      // ignore
    }
  }

  function exitLock(): void {
    try {
      if (document.pointerLockElement) document.exitPointerLock()
    } catch {
      // ignore
    }
  }

  // --- touch ----------------------------------------------------------------

  let stickId = -1
  let stickStartX = 0
  let stickStartY = 0
  let stickX = 0
  let stickY = 0
  let lookId = -1
  let lookX = 0
  let lookY = 0

  function enableTouch(): void {
    if (state.touch) return
    state.touch = true
    touchMode.value = true
    exitLock()
    touchActive.value = gameplay && state.touch
    document.documentElement.classList.add('is-touch')
    setMode('touch')
  }

  function resetStick(): void {
    stickId = -1
    stickX = 0
    stickY = 0
    // Keep the last position while the ring fades out (the original leaves
    // the transform alone on release). Resetting x/y to 0 here would snap the
    // fading stick to the top-left corner of the screen.
    touchStick.value = { ...touchStick.value, on: false }
  }

  function touchLook(dx: number, dy: number): void {
    state.look.dx += dx * TOUCH_SENS * state.sensitivity
    state.look.dy += dy * TOUCH_SENS * state.sensitivity * (state.invertY ? -1 : 1)
  }

  function touchLookDelta(dx: number, dy: number): void {
    touchLook(dx, dy)
  }

  function touchButton(action: string, on: boolean): void {
    lastTouchAt = performance.now()
    if (action === 'ads') {
      if (on) {
        adsToggle.value = !adsToggle.value
        touchButtons.value = { ...touchButtons.value, ads: adsToggle.value }
      }
      return
    }
    touchButtons.value = { ...touchButtons.value, [action]: on }
    setAction('touch', action, on)
  }

  window.addEventListener(
    'touchstart',
    () => {
      lastTouchAt = performance.now()
      enableTouch()
    },
    { passive: true, capture: true }
  )

  function bindTouch(el: HTMLElement): void {
    el.addEventListener(
      'touchstart',
      (event) => {
        event.preventDefault()
        if (!gameplay) return
        for (const touch of Array.from(event.changedTouches)) {
          if (touch.clientX < window.innerWidth * 0.45 && stickId < 0) {
            stickId = touch.identifier
            stickStartX = touch.clientX
            stickStartY = touch.clientY
            stickX = 0
            stickY = 0
            touchStick.value = {
              on: true,
              x: stickStartX,
              y: stickStartY,
              nubX: 0,
              nubY: 0,
            }
          } else if (lookId < 0) {
            lookId = touch.identifier
            lookX = touch.clientX
            lookY = touch.clientY
          }
        }
      },
      { passive: false }
    )

    el.addEventListener(
      'touchmove',
      (event) => {
        event.preventDefault()
        if (!gameplay) return
        for (const touch of Array.from(event.changedTouches)) {
          if (touch.identifier === stickId) {
            let dx = touch.clientX - stickStartX
            let dy = touch.clientY - stickStartY
            const len = Math.hypot(dx, dy)
            if (len > STICK_RADIUS) {
              dx *= STICK_RADIUS / len
              dy *= STICK_RADIUS / len
            }
            stickX = dx / STICK_RADIUS
            stickY = -dy / STICK_RADIUS
            touchStick.value = {
              on: true,
              x: stickStartX,
              y: stickStartY,
              nubX: dx,
              nubY: dy,
            }
          } else if (touch.identifier === lookId) {
            touchLook(touch.clientX - lookX, touch.clientY - lookY)
            lookX = touch.clientX
            lookY = touch.clientY
          }
        }
      },
      { passive: false }
    )

    const endTouch = (event: TouchEvent): void => {
      for (const touch of Array.from(event.changedTouches)) {
        if (touch.identifier === stickId) resetStick()
        else if (touch.identifier === lookId) lookId = -1
      }
    }
    el.addEventListener('touchend', endTouch, { passive: false })
    el.addEventListener('touchcancel', endTouch, { passive: false })
  }

  // --- gamepad --------------------------------------------------------------

  let padAvailable = typeof navigator !== 'undefined' && !!navigator.getGamepads
  let padMoveX = 0
  let padMoveY = 0

  const deadzone = (value: number): number => {
    const abs = Math.abs(value)
    return abs < 0.16 ? 0 : (Math.sign(value) * (abs - 0.16)) / 0.84
  }

  function pollGamepad(dt: number): void {
    padMoveX = 0
    padMoveY = 0
    if (!padAvailable) return
    let pads: ArrayLike<Gamepad | null>
    try {
      pads = navigator.getGamepads()
    } catch {
      padAvailable = false
      return
    }
    let pad: Gamepad | null = null
    for (let i = 0; pads && i < pads.length; i++) {
      const candidate = pads[i]
      if (candidate && candidate.connected && candidate.mapping === 'standard') {
        pad = candidate
        break
      }
    }
    if (!pad) {
      if (state.gamepad) {
        state.gamepad = false
        sources.pad.clear()
      }
      return
    }
    state.gamepad = true
    padMoveX = deadzone(pad.axes[0] || 0)
    padMoveY = -deadzone(pad.axes[1] || 0)
    const lookXAxis = deadzone(pad.axes[2] || 0)
    const lookYAxis = deadzone(pad.axes[3] || 0)
    if (gameplay) {
      state.look.dx += lookXAxis * Math.abs(lookXAxis) * PAD_LOOK * dt * state.sensitivity
      state.look.dy +=
        lookYAxis *
        Math.abs(lookYAxis) *
        PAD_LOOK *
        0.7 *
        dt *
        state.sensitivity *
        (state.invertY ? -1 : 1)
    }
    for (let i = 0; i < PAD_BUTTON_KEYS.length; i++) {
      const index = PAD_BUTTON_KEYS[i]
      const button = pad.buttons[index]
      setAction('pad', PAD_BUTTONS[index], !!button && (button.pressed || button.value > 0.4))
    }
  }

  // --- per-frame ------------------------------------------------------------

  function update(dt: number): void {
    ensureCanvas()
    pollGamepad(dt)
    if (lockRequestedAt && performance.now() - lockRequestedAt > 1200 && !state.locked) {
      lockFailed()
    }
    if (state.mode === 'drag' && gameplay && dragMoved && !state.locked) {
      const turnX =
        dragX < 0.12 ? -(0.12 - dragX) / 0.12 : dragX > 0.88 ? (dragX - 0.88) / 0.12 : 0
      const turnY =
        dragY < 0.1 ? -(0.1 - dragY) / 0.1 : dragY > 0.9 ? (dragY - 0.9) / 0.1 : 0
      state.look.dx += turnX * 2.4 * dt * state.sensitivity
      state.look.dy += turnY * 1.2 * dt * state.sensitivity * (state.invertY ? -1 : 1)
    }

    let moveX = 0
    let moveY = 0
    let sprint = false
    if (gameplay) {
      moveX = (downSet.has('right') ? 1 : 0) - (downSet.has('left') ? 1 : 0)
      moveY = (downSet.has('forward') ? 1 : 0) - (downSet.has('back') ? 1 : 0)
      sprint = downSet.has('sprint')
      if (stickId >= 0) {
        moveX += stickX
        moveY += stickY
        if (Math.hypot(stickX, stickY) > 0.93 && stickY > 0.8) sprint = true
      }
      moveX += padMoveX
      moveY += padMoveY
      const len = Math.hypot(moveX, moveY)
      if (len > 1) {
        moveX /= len
        moveY /= len
      }
      const turnX = (downSet.has('turnR') ? 1 : 0) - (downSet.has('turnL') ? 1 : 0)
      const turnY = (downSet.has('turnD') ? 1 : 0) - (downSet.has('turnU') ? 1 : 0)
      if (turnX) state.look.dx += turnX * TURN_SPEED * dt
      if (turnY) state.look.dy += turnY * TURN_SPEED * 0.6 * dt
    }
    state.move.x = moveX
    state.move.y = moveY
    state.fire = gameplay && downSet.has('fire')
    state.ads = gameplay && (downSet.has('ads') || adsToggle.value)
    state.sprint = gameplay && sprint
    state.crouch = gameplay && downSet.has('crouch')
  }

  function endFrame(): void {
    pressedSet.clear()
    state.look.dx = 0
    state.look.dy = 0
  }

  function setGameplay(on: boolean): void {
    const next = !!on
    if (next === gameplay) return
    gameplay = next
    if (!next) clearAll()
    touchActive.value = gameplay && state.touch
  }

  function setPrompt(on: boolean): void {
    promptOn.value = !!on
  }

  function describeMode(): string {
    if (state.mode === 'touch') return 'Touch controls active'
    if (state.mode === 'drag') {
      return 'Mouse capture unavailable \u2014 move the mouse to look, rest it at a screen edge to keep turning \u00b7 click fires \u00b7 arrows or IJKL also turn'
    }
    if (state.locked) return 'Mouse captured \u2014 Esc releases it'
    return 'Click the view to capture the mouse'
  }

  return state
}
