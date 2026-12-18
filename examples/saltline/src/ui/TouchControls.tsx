/**
 * Touch controls — the original `input.js` touch DOM rendered as Rasen
 * components. The canvas-level stick / look handling lives in `input.ts`; the
 * buttons here forward to `input.touchButton` and `input.touchLookDelta`.
 */

import { com, type Mountable } from '@rasenjs/core'
import type { InputState } from '../player/input.ts'

function touchClass(input: InputState): string {
  return `touch${input.touchActive.value ? ' on' : ''}`
}

function stickClass(input: InputState): string {
  return `t-stick${input.touchStick.value.on ? ' on' : ''}`
}

function stickStyle(input: InputState): Record<string, string> {
  const stick = input.touchStick.value
  return { transform: `translate3d(${stick.x}px,${stick.y}px,0)` }
}

function nubStyle(input: InputState): Record<string, string> {
  const stick = input.touchStick.value
  return {
    transform: `translate3d(${stick.nubX.toFixed(1)}px,${stick.nubY.toFixed(1)}px,0)`,
  }
}

function buttonClass(input: InputState, action: string, base: string): string {
  const active =
    action === 'ads' ? input.adsToggle.value : !!input.touchButtons.value[action]
  const prompt = action === 'interact' && input.promptOn.value
  return `t-btn ${base}${active ? ' active' : ''}${prompt ? ' on' : ''}`
}

interface TouchButtonProps {
  input: InputState
  action: string
  label: string
  text: string
  base: string
}

const TouchButton = com((props: TouchButtonProps): Mountable<HTMLElement> => {
  const input = props.input
  const action = props.action
  let fireId = -1
  let lastX = 0
  let lastY = 0

  const onStart = (event: TouchEvent): void => {
    event.preventDefault()
    event.stopPropagation()
    const touch = event.changedTouches[0]
    if (action === 'fire' && touch) {
      fireId = touch.identifier
      lastX = touch.clientX
      lastY = touch.clientY
    }
    input.touchButton(action, true)
  }

  const onEnd = (event: TouchEvent): void => {
    event.preventDefault()
    event.stopPropagation()
    if (action === 'ads') return
    if (action === 'fire') {
      let found = false
      for (const touch of Array.from(event.changedTouches)) {
        if (touch.identifier === fireId) found = true
      }
      if (!found) return
      fireId = -1
    }
    input.touchButton(action, false)
  }

  const onMove = (event: TouchEvent): void => {
    event.preventDefault()
    if (action !== 'fire') return
    for (const touch of Array.from(event.changedTouches)) {
      if (touch.identifier === fireId) {
        input.touchLookDelta(touch.clientX - lastX, touch.clientY - lastY)
        lastX = touch.clientX
        lastY = touch.clientY
      }
    }
  }

  return (
    <button
      class={buttonClass(input, action, props.base)}
      data-a={action}
      aria-label={props.label}
      onTouchStart={onStart}
      onTouchEnd={onEnd}
      onTouchCancel={onEnd}
      onTouchMove={onMove}
      onContextMenu={(event: Event) => event.preventDefault()}
    >
      <span>{props.text}</span>
    </button>
  )
})

/** On-screen touch joysticks and action buttons. */
export const TouchControls = com((props: { input: InputState }): Mountable<HTMLElement> => {
  const input = props.input
  return (
    <div class={touchClass(input)}>
      <div class={stickClass(input)} style={stickStyle(input)}>
        <i class="t-ring"></i>
        <i class="t-nub" style={nubStyle(input)}></i>
      </div>
      <TouchButton input={input} action="fire" label="Fire" text="FIRE" base="t-fire" />
      <TouchButton input={input} action="ads" label="Aim" text="AIM" base="t-ads" />
      <TouchButton input={input} action="reload" label="Reload" text="RLD" base="t-reload" />
      <TouchButton input={input} action="jump" label="Jump" text="JUMP" base="t-jump" />
      <TouchButton
        input={input}
        action="interact"
        label="Interact"
        text="USE"
        base="t-interact"
      />
      <TouchButton input={input} action="pause" label="Pause" text="II" base="t-pause" />
    </div>
  )
})
