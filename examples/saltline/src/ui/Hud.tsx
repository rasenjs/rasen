/**
 * HUD DOM view — the original `createHUD` DOM structure rendered as Rasen
 * components. Class names match `ui.css` exactly.
 */

import { com, each, getReactiveRuntime, when, type Mountable } from '@rasenjs/core'
import { html } from '@rasenjs/dom'
import { computed, ref } from '@rasenjs/reactive-signals'
import {
  HUD_CARDINALS,
  HUD_NX,
  HUD_RING,
  HUD_TX,
  HUD_WC,
  type ArcView,
  type FeedItem,
  type HudState,
  type MarkerView,
} from './hud.ts'

interface TapeTick {
  left: number
  cls: string
  style: Record<string, string>
}

interface TapeLabel {
  left: number
  text: string
  cls: string
  style: Record<string, string>
}

const TAPE_TICKS: TapeTick[] = []
const TAPE_LABELS: TapeLabel[] = []
for (let k = HUD_NX; k <= HUD_WC; k += 5) {
  const left = (k - HUD_NX) * HUD_TX
  const deg = ((k % 360) + 360) % 360
  const major = deg % 45 === 0
  const medium = deg % 15 === 0
  TAPE_TICKS.push({
    left,
    cls: major ? 'mj' : medium ? 'md' : 'mn',
    style: { left: `${left}px` },
  })
  if (major) {
    TAPE_LABELS.push({
      left,
      text: HUD_CARDINALS[deg],
      cls: deg % 90 === 0 ? 'card' : 'ic',
      style: { left: `${left}px` },
    })
  } else if (medium) {
    TAPE_LABELS.push({
      left,
      text: String(deg).padStart(3, '0'),
      cls: 'num',
      style: { left: `${left}px` },
    })
  }
}

const HP_SEGMENTS = Array.from({ length: 10 }, (_, i) => ({ i }))

const ARC_SVG =
  '<svg viewBox="-100 -100 200 200"><path d="M -38 -84 A 92 92 0 0 1 38 -84" /><path class="tip" d="M -7 -97 L 0 -106 L 7 -97" /></svg>'

const PROMPT_SVG = `<svg viewBox="-24 -24 48 48"><circle class="bg" r="19"/><circle class="fg" r="19" stroke-dasharray="${HUD_RING.toFixed(2)}" stroke-dashoffset="${HUD_RING.toFixed(2)}" transform="rotate(-90)"/></svg>`

function hudClass(hud: HudState): string {
  return `hud${hud.visible.value ? ' on' : ''}`
}

function commsClass(hud: HudState): string {
  return `comms${hud.radioOn.value ? ' on' : ''}`
}

function objClass(hud: HudState): string {
  return `h-obj${hud.objective.value ? ' has' : ''}`
}

function relaysClass(hud: HudState): string {
  const all = hud.relaysTotal.value > 0 && hud.relaysDone.value >= hud.relaysTotal.value
  return `h-relays${all ? ' all' : ''}`
}

function relayPipClass(hud: HudState, pip: { i: number }): string {
  return pip.i < hud.relaysDone.value ? 'cut' : ''
}

function warnClass(hud: HudState): string {
  return `h-warn${hud.warnOn.value ? ' on' : ''}`
}

function hitClass(hud: HudState): string {
  return `h-hit${hud.hitKind.value ? ' ' + hud.hitKind.value : ''}`
}

function promptClass(hud: HudState): string {
  return `h-prompt${hud.promptOn.value ? ' on' : ''}${hud.promptBusy.value ? ' busy' : ''}`
}

function promptKeyClass(hud: HudState): string {
  return `h-key${hud.promptKey.value.length > 1 ? ' wide' : ''}`
}

function marksClass(hud: HudState): string {
  return `h-marks${hud.marksOn.value ? '' : ' off'}`
}

function crossClass(hud: HudState): string {
  return `h-cross${hud.crossOn.value ? '' : ' off'}`
}

function crossStyle(hud: HudState, which: 't' | 'b' | 'l' | 'r'): Record<string, string> {
  const gap = hud.crossGap.value
  if (which === 't') return { transform: `translate3d(-50%,${-gap}px,0) translateY(-100%)` }
  if (which === 'b') return { transform: `translate3d(-50%,${gap}px,0)` }
  if (which === 'l') return { transform: `translate3d(${-gap}px,-50%,0) translateX(-100%)` }
  return { transform: `translate3d(${gap}px,-50%,0)` }
}

function healthClass(hud: HudState): string {
  return `h-health${hud.hurt.value ? ' on' : ''}${hud.crit.value ? ' crit' : ''}`
}

function hpSegClass(hud: HudState, seg: { i: number }): string {
  return seg.i < hud.hpSeg.value ? '' : 'off'
}

function ammoClass(hud: HudState): string {
  return `h-ammo${hud.lowAmmo.value ? ' low' : ''}`
}

function cueClass(hud: HudState): string {
  return `h-cue${hud.cue.value ? ' on' : ''}${hud.cueUrgent.value ? ' urgent' : ''}`
}

function pipClass(hud: HudState, pip: { i: number }): string {
  return pip.i < hud.ammo.value ? '' : 'off'
}

function cmClass(marker: MarkerView): string {
  return `h-cm ${marker.kind}${marker.compassEdge.value ? ' edge' : ''}`
}

function cmStyle(marker: MarkerView): Record<string, string> {
  return { transform: `translate3d(${marker.compassX.value}px,0,0)` }
}

function wmClass(marker: MarkerView): string {
  return `h-wm ${marker.kind}${marker.worldOffscreen.value ? ' offscreen' : ''}${marker.worldNear.value ? ' near' : ''}${marker.worldDim.value ? ' dim' : ''}`
}

function wmStyle(marker: MarkerView): Record<string, string> {
  return { transform: `translate3d(${marker.worldX.value}px,${marker.worldY.value}px,0)` }
}

function arcStyle(arc: ArcView): Record<string, string> {
  return {
    opacity: String(arc.opacity.value),
    transform: `translate(-50%,-50%) rotate(${arc.rotation.value}deg)`,
  }
}

function feedClass(item: FeedItem): string {
  return `h-fl${item.out.value ? ' out' : ''}`
}

const ObjectivePanel = com((props: { hud: HudState }): Mountable<HTMLElement> => {
  const hud = props.hud
  const el = ref<HTMLElement | null>(null)
  const runtime = getReactiveRuntime()
  runtime.subscribe(
    () => hud.objectiveSeq.value,
    () => {
      const node = el.value
      if (!node) return
      node.classList.remove('flash')
      void node.offsetWidth
      node.classList.add('flash')
    }
  )
  const objectiveText = computed(() =>
    hud.objective.value.slice(0, hud.objectiveShown.value)
  )
  const relayText = computed(() => `${hud.relaysDone.value}/${hud.relaysTotal.value}`)
  return (
    <div ref={el} class={objClass(hud)}>
      <div class="h-k">Objective</div>
      <div class="h-obj-t">{objectiveText}</div>
      <div class={relaysClass(hud)}>
        <span>Relays</span>
        {each(hud.relayPips, (pip) => (
          <i class={relayPipClass(hud, pip)}></i>
        ))}
        <b>{relayText}</b>
      </div>
    </div>
  )
})

const WarnBanner = com((props: { hud: HudState }): Mountable<HTMLElement> => {
  const hud = props.hud
  const runtime = getReactiveRuntime()
  runtime.subscribe(
    () => hud.warnSeq.value,
    () => {
      const node = document.querySelector<HTMLElement>('.h-warn')
      if (!node) return
      node.classList.remove('on')
      void node.offsetWidth
      node.classList.add('on')
    }
  )
  return (
    <div class={warnClass(hud)}>
      {hud.warnText}
    </div>
  )
})

const HitMarker = com((props: { hud: HudState }): Mountable<HTMLElement> => {
  const hud = props.hud
  const runtime = getReactiveRuntime()
  runtime.subscribe(
    () => hud.hitSeq.value,
    () => {
      const node = document.querySelector<HTMLElement>('.h-hit')
      if (!node) return
      const kind = hud.hitKind.value
      const scale = kind === 'weak' || kind === 'kill' ? 1.5 : 1.15
      try {
        node.animate(
          [
            { opacity: 1, transform: `translate(-50%,-50%) scale(${scale})` },
            { opacity: 1, transform: 'translate(-50%,-50%) scale(1)', offset: 0.35 },
            { opacity: 0, transform: 'translate(-50%,-50%) scale(0.92)' },
          ],
          { duration: kind === 'kill' ? 420 : 240, easing: 'ease-out' }
        )
      } catch {
        // ignore
      }
    }
  )
  return (
    <div class={hitClass(hud)}>
      <i></i>
      <i></i>
      <i></i>
      <i></i>
    </div>
  )
})

/** DOM overlay rendering the HUD state signals. */
export const Hud = com((props: { hud: HudState }): Mountable<HTMLElement> => {
  const hud = props.hud
  const promptEl = ref<HTMLElement | null>(null)
  const runtime = getReactiveRuntime()
  runtime.subscribe(
    () => hud.promptT.value,
    (t: number) => {
      const node = promptEl.value?.querySelector('.fg')
      if (node) node.setAttribute('stroke-dashoffset', (HUD_RING * (1 - t)).toFixed(2))
    }
  )
  const headingText = computed(() => String(hud.heading.value).padStart(3, '0'))
  const hpText = computed(() => String(hud.hp.value))
  const ammoText = computed(() => String(hud.ammo.value).padStart(2, '0'))
  const reserveText = computed(() => String(hud.reserve.value).padStart(3, '0'))
  const tapeStyle = computed(() => ({
    transform: `translate3d(${hud.tapeX.value}px,0,0)`,
  }))
  return (
    <>
      <div class={hudClass(hud)} aria-hidden="true">
        <div class={marksClass(hud)}>
          {each(hud.markers, (marker) => (
            <div class={wmClass(marker)} style={wmStyle(marker)}>
              <i></i>
              <b>{marker.short}</b>
              <span>{marker.dist}</span>
            </div>
          ))}
        </div>
        <div class="h-compass">
          <div class="h-tape-wrap">
            <div class="h-tape" style={tapeStyle}>
              {each(TAPE_TICKS, (tick) => (
                <i class={tick.cls} style={tick.style}></i>
              ))}
              {each(TAPE_LABELS, (label) => (
                <b class={label.cls} style={label.style}>
                  {label.text}
                </b>
              ))}
            </div>
          </div>
          <i class="h-needle"></i>
          <div class="h-cmarks">
            {each(hud.markers, (marker) => (
              <div class={cmClass(marker)} style={cmStyle(marker)}>
                <i></i>
                <b>{marker.short}</b>
                <span>{marker.dist}</span>
              </div>
            ))}
          </div>
          <div class="h-heading">{headingText}</div>
        </div>
        <ObjectivePanel hud={hud} />
        <WarnBanner hud={hud} />
        <div class="h-arcs">
          {each(hud.arcs, (arc) => (
            <div class="h-arc" style={arcStyle(arc)}>
              {html({ content: ARC_SVG })}
            </div>
          ))}
        </div>
        <div class={crossClass(hud)}>
          <i class="c-t" style={crossStyle(hud, 't')}></i>
          <i class="c-b" style={crossStyle(hud, 'b')}></i>
          <i class="c-l" style={crossStyle(hud, 'l')}></i>
          <i class="c-r" style={crossStyle(hud, 'r')}></i>
          <i class="c-dot"></i>
        </div>
        <HitMarker hud={hud} />
        <div ref={promptEl} class={promptClass(hud)}>
          {html({ content: PROMPT_SVG })}
          <span class={promptKeyClass(hud)}>{hud.promptKey}</span>
          <span class="h-plabel">{hud.promptText}</span>
        </div>
        <div class="h-feed">
          {each(hud.feed, (item) => (
            <div class={feedClass(item)}>
              <b>{item.type}</b> destroyed
              {when({
                condition: () => item.weak.value,
                then: () => <em>Weak point</em>,
              })}
            </div>
          ))}
        </div>
        <div class={hud.messageOn.value ? 'h-msg on' : 'h-msg'}>{hud.messageText}</div>
        <div class={healthClass(hud)}>
          <div class="h-k">Vitals</div>
          <div class="h-hp-row">
            <b class="h-hp-n">{hpText}</b>
            <div class="h-hp-bar">
              {each(HP_SEGMENTS, (seg) => (
                <i class={hpSegClass(hud, seg)}></i>
              ))}
            </div>
          </div>
        </div>
        <div class={ammoClass(hud)}>
          <div class={cueClass(hud)}>{hud.cue}</div>
          <div class="h-ammo-row">
            <b class="h-ammo-n">{ammoText}</b>
            <span class="h-ammo-r">{reserveText}</span>
          </div>
          <div class="h-pips">
            {each(hud.pips, (pip) => (
              <i class={pipClass(hud, pip)}></i>
            ))}
          </div>
          <div class="h-wname">{hud.weaponName}</div>
        </div>
      </div>
      <div class={commsClass(hud)} role="status" aria-live="polite">
        <span class="comms-who">Control</span>
        <span class="comms-t">{hud.radioText}</span>
      </div>
    </>
  )
})
