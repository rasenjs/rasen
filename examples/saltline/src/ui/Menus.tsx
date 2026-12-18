/**
 * Menus DOM view — the original `createMenus` DOM structure rendered as Rasen
 * components. Class names match `ui.css` exactly.
 */

import { com, each, getReactiveRuntime, type Mountable } from '@rasenjs/core'
import { html } from '@rasenjs/dom'
import { computed, ref } from '@rasenjs/reactive-signals'
import {
  QUALITY_NAMES,
  type Difficulty,
  type GameMode,
  type MenusState,
  type PanelTab,
} from './menus.ts'
import { activeBackend, switchBackend } from '../tools/renderer-mode.ts'

const KEYBOARD_CONTROLS_HTML = `
  <dl class="keys">
    <div><dt>Move</dt><dd><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></dd></div>
    <div><dt>Look</dt><dd>Mouse</dd></div>
    <div><dt>Fire</dt><dd>Left button</dd></div>
    <div><dt>Aim</dt><dd>Right button</dd></div>
    <div><dt>Reload</dt><dd><kbd>R</kbd></dd></div>
    <div><dt>Cut relay</dt><dd>Hold <kbd>E</kbd></dd></div>
    <div><dt>Jump</dt><dd><kbd>Space</kbd></dd></div>
    <div><dt>Sprint</dt><dd><kbd>Shift</kbd></dd></div>
    <div><dt>Crouch</dt><dd><kbd>C</kbd> or <kbd>Ctrl</kbd></dd></div>
    <div><dt>Melee</dt><dd><kbd>F</kbd></dd></div>
    <div><dt>Pause</dt><dd><kbd>Esc</kbd> or <kbd>P</kbd></dd></div>
  </dl>`

const TOUCH_CONTROLS_HTML = `
  <dl class="keys">
    <div><dt>Move</dt><dd>Left thumb, anywhere</dd></div>
    <div><dt>Look</dt><dd>Drag the right side</dd></div>
    <div><dt>Fire</dt><dd>Hold FIRE, drag to track</dd></div>
    <div><dt>Aim</dt><dd>AIM toggles</dd></div>
    <div><dt>Reload</dt><dd>RLD</dd></div>
    <div><dt>Jump</dt><dd>JUMP</dd></div>
    <div><dt>Cut relay</dt><dd>Hold USE at a relay</dd></div>
    <div><dt>Sprint</dt><dd>Push the stick fully forward</dd></div>
  </dl>`

const MODE_ROW_STYLE = {
  marginTop: '14px',
  gap: '18px',
  maxWidth: '560px',
}

const MODE_GROUP_STYLE = {
  flex: '1 1 200px',
  display: 'flex',
  flexDirection: 'column',
  gap: '6px',
}

const QUALITY_ITEMS = QUALITY_NAMES.map((name) => ({ name }))

const RENDERER_ITEMS: Array<{ id: 'webgl2' | 'webgpu'; label: string }> = [
  { id: 'webgl2', label: 'webgl' },
  { id: 'webgpu', label: 'webgpu' },
]

function rendererPressed(id: string): 'true' | 'false' {
  return activeBackend() === id ? 'true' : 'false'
}

const MODES: Array<{ id: GameMode; label: string }> = [
  { id: 'mission', label: 'Mission' },
  { id: 'holdout', label: 'Holdout' },
]

const DIFFICULTIES: Array<{ id: Difficulty; label: string }> = [
  { id: 'standard', label: 'Standard' },
  { id: 'hard', label: 'Hard' },
  { id: 'brutal', label: 'Brutal' },
]

function menuClass(menus: MenusState): string {
  return `menu${menus.screen.value !== 'none' ? ' open' : ''}${menus.panelOpen.value ? ' panel-open' : ''}`
}

function panelHidden(menus: MenusState): boolean {
  return !menus.panelOpen.value
}

function paneHidden(menus: MenusState, pane: PanelTab): boolean {
  return menus.panelTab.value !== pane
}

function tabSelected(menus: MenusState, tab: PanelTab): 'true' | 'false' {
  return menus.panelTab.value === tab ? 'true' : 'false'
}

function qualityPressed(menus: MenusState, name: string): 'true' | 'false' {
  return menus.activeQuality.value === name ? 'true' : 'false'
}

function invertPressed(menus: MenusState): 'true' | 'false' {
  return menus.invertY.value ? 'true' : 'false'
}

function fsHidden(menus: MenusState): boolean {
  return !menus.fullscreenAvailable.value
}

function locClass(menus: MenusState): string {
  return `loc-card${menus.locationCardOn.value ? ' on' : ''}`
}

function modePressed(menus: MenusState, mode: GameMode): 'true' | 'false' {
  return menus.mode.value === mode ? 'true' : 'false'
}

function difficultyPressed(menus: MenusState, difficulty: Difficulty): 'true' | 'false' {
  return menus.difficulty.value === difficulty ? 'true' : 'false'
}

/** DOM overlay rendering the title/pause/dead/complete menus. */
export const Menus = com((props: { menus: MenusState }): Mountable<HTMLElement> => {
  const menus = props.menus
  const root = ref<HTMLElement | null>(null)
  const runtime = getReactiveRuntime()

  const sensText = computed(() => `${menus.sens.value.toFixed(2)}×`)
  const volPercent = computed(() => Math.round(menus.volume.value * 100))
  const volText = computed(() => `${Math.round(menus.volume.value * 100)}%`)
  const fovText = computed(() => `${Math.round(menus.fov.value)}°`)
  const invertText = computed(() => (menus.invertY.value ? 'On' : 'Off'))

  runtime.subscribe(
    () => menus.screen.value,
    (screen: string) => {
      if (screen === 'none') return
      setTimeout(() => {
        const node = root.value?.querySelector(
          `.m-screen[data-s="${screen}"] .btn.primary`
        )
        if (node instanceof HTMLElement) {
          try {
            node.focus({ preventScroll: true })
          } catch {
            // ignore
          }
        }
      }, 30)
    }
  )

  let lastFocus: HTMLElement | null = null
  runtime.subscribe(
    () => menus.panelOpen.value,
    (open: boolean) => {
      if (open) {
        const active = document.activeElement
        lastFocus = active instanceof HTMLElement ? active : null
        setTimeout(() => {
          const panel = root.value?.querySelector('.panel')
          if (panel instanceof HTMLElement) {
            try {
              panel.focus({ preventScroll: true })
            } catch {
              // ignore
            }
          }
        }, 0)
        return
      }
      const restore =
        lastFocus && root.value?.contains(lastFocus) ? lastFocus : null
      lastFocus = null
      if (restore) {
        try {
          restore.focus({ preventScroll: true })
        } catch {
          // ignore
        }
        return
      }
      const primary = root.value?.querySelector(
        `.m-screen[data-s="${menus.screen.value}"] .btn.primary`
      )
      if (primary instanceof HTMLElement) {
        try {
          primary.focus({ preventScroll: true })
        } catch {
          // ignore
        }
      }
    }
  )

  const click = (action: () => void) => {
    menus.events.emit('ui:click', {})
    action()
  }

  const onHover = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null
    const button = target?.closest('button')
    if (!button) return
    const related = event.relatedTarget as Node | null
    if (!related || button.contains(related)) return
    menus.events.emit('ui:hover', {})
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.code === 'Escape' && menus.panelOpen.value) {
      menus.closePanel()
      event.stopPropagation()
      event.preventDefault()
    }
    if (event.code === 'Tab' && menus.panelOpen.value) {
      const panel = root.value?.querySelector('.panel')
      if (!panel) return
      const focusable = Array.from(panel.querySelectorAll('button, input')).filter(
        (el) => (el as HTMLElement).offsetParent !== null
      ) as HTMLElement[]
      if (!focusable.length) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        last.focus()
        event.preventDefault()
      } else if (!event.shiftKey && document.activeElement === last) {
        first.focus()
        event.preventDefault()
      }
    }
  }

  return (
    <>
    <div
      ref={root}
      class={menuClass(menus)}
      data-screen={menus.screen}
      onMouseOver={onHover}
      onKeyDown={onKeyDown}
    >
      <div class="m-veil"></div>
      <div class="m-bars">
        <i></i>
        <i></i>
      </div>

      <section class="m-screen m-title" data-s="title" aria-label="Saltline">
        <div class="m-title-main">
          <div class="m-eyebrow">
            <span class="m-tag">B4</span>
            <span>Port Authority Breach Unit</span>
            <span class="m-dim">Saltline Terminal · 05:42</span>
          </div>
          <h1 class="m-word">SALTLINE</h1>
          <p class="m-premise">
            The port’s security net has gone feral. Cut its three uplinks. Reach the boat.
          </p>
          <div class="m-actions">
            <button
              class="btn primary"
              data-act="deploy"
              onClick={() => click(() => menus.actions.deploy())}
            >
              Deploy
            </button>
            <button
              class="btn"
              data-act="settings"
              onClick={() => click(() => menus.openPanel('settings'))}
            >
              Settings
            </button>
            <button
              class="btn m-only-narrow"
              data-act="controls"
              onClick={() => click(() => menus.openPanel('controls'))}
            >
              Controls
            </button>
          </div>
          <div class="m-actions" style={MODE_ROW_STYLE}>
            <div style={MODE_GROUP_STYLE}>
              <span class="m-k">Mode</span>
              <div class="seg" role="group" aria-label="Mode">
                {each(MODES, (entry) => (
                  <button
                    data-mode={entry.id}
                    aria-pressed={modePressed(menus, entry.id)}
                    onClick={() => click(() => menus.setMode(entry.id))}
                  >
                    {entry.label}
                  </button>
                ))}
              </div>
            </div>
            <div style={MODE_GROUP_STYLE}>
              <span class="m-k">Difficulty</span>
              <div class="seg" role="group" aria-label="Difficulty">
                {each(DIFFICULTIES, (entry) => (
                  <button
                    data-diff={entry.id}
                    aria-pressed={difficultyPressed(menus, entry.id)}
                    onClick={() => click(() => menus.setDifficulty(entry.id))}
                  >
                    {entry.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <p class="m-note">
            Every surface, machine and sound is generated in your browser. Nothing is downloaded.
          </p>
        </div>
        <aside class="m-legend" aria-label="Controls at a glance">
          <div>
            <span>
              <kbd>W</kbd>
              <kbd>A</kbd>
              <kbd>S</kbd>
              <kbd>D</kbd> Move
            </span>
            <span>
              <kbd>Mouse</kbd> Look
            </span>
            <span>
              <kbd>LMB</kbd> Fire
            </span>
            <span>
              <kbd>RMB</kbd> Aim
            </span>
            <span>
              <kbd>R</kbd> Reload
            </span>
          </div>
          <div>
            <span>
              <kbd>E</kbd> Cut relay
            </span>
            <span>
              <kbd>Space</kbd> Jump
            </span>
            <span>
              <kbd>Shift</kbd> Sprint
            </span>
            <span>
              <kbd>C</kbd> Crouch
            </span>
            <span>
              <kbd>Esc</kbd> Pause
            </span>
          </div>
          <div class="lg-touch">
            <em>Touch</em>
            <span>Left thumb moves</span>
            <span>Right thumb looks</span>
            <span>Fire · Aim · Reload · Jump on screen</span>
          </div>
        </aside>
      </section>

      <section class="m-screen m-card" data-s="paused" aria-label="Paused">
        <div class="m-k">Operation on hold</div>
        <h2 class="m-h">Paused</h2>
        <p class="m-line" data-f="lookmode">
          {menus.lookMode}
        </p>
        <div class="m-actions col">
          <button
            class="btn primary"
            data-act="resume"
            onClick={() => click(() => menus.actions.resume())}
          >
            Resume
          </button>
          <button
            class="btn"
            data-act="settings"
            onClick={() => click(() => menus.openPanel('settings'))}
          >
            Settings
          </button>
          <button
            class="btn"
            data-act="controls"
            onClick={() => click(() => menus.openPanel('controls'))}
          >
            Controls
          </button>
          <button
            class="btn"
            data-act="restart"
            onClick={() => click(() => menus.actions.restart())}
          >
            Restart mission
          </button>
        </div>
      </section>

      <section class="m-screen m-card m-dead" data-s="dead" aria-label="Signal lost">
        <div class="m-k">Breacher down</div>
        <h2 class="m-h">Signal lost</h2>
        <dl class="m-stats">
          <div>
            <dt>Time survived</dt>
            <dd data-f="dead-time">{menus.deadTime}</dd>
          </div>
          <div>
            <dt>{menus.deadRelaysLabel}</dt>
            <dd data-f="dead-relays">{menus.deadRelays}</dd>
          </div>
        </dl>
        <div class="m-actions col">
          <button
            class="btn primary"
            data-act="retry"
            onClick={() => click(() => menus.actions.retry())}
          >
            Retry
          </button>
        </div>
      </section>

      <section class="m-screen m-card m-debrief" data-s="complete" aria-label="Debrief">
        <div class="m-k">Berth 4 · Debrief</div>
        <h2 class="m-h">Saltline is dark</h2>
        <div class="m-rating">
          <span>Rating</span>
          <b data-f="rating">{menus.debriefRating}</b>
        </div>
        <dl class="m-stats">
          <div>
            <dt>Time</dt>
            <dd data-f="time">{menus.debriefTime}</dd>
          </div>
          <div>
            <dt>Accuracy</dt>
            <dd data-f="acc">{menus.debriefAcc}</dd>
          </div>
          <div>
            <dt>Machines destroyed</dt>
            <dd data-f="kills">{menus.debriefKills}</dd>
          </div>
          <div>
            <dt>Retries</dt>
            <dd data-f="retries">{menus.debriefRetries}</dd>
          </div>
        </dl>
        <div class="m-actions col">
          <button
            class="btn primary"
            data-act="redeploy"
            onClick={() => click(() => menus.actions.redeploy())}
          >
            Redeploy
          </button>
        </div>
      </section>

      <div
        class="panel"
        role="dialog"
        aria-modal="true"
        aria-label="Settings and controls"
        tabindex={-1}
        hidden={panelHidden(menus)}
      >
        <header class="panel-h">
          <div class="tabs" role="tablist">
            <button
              class="tab"
              role="tab"
              data-tab="settings"
              aria-selected={tabSelected(menus, 'settings')}
              onClick={() => click(() => menus.setTab('settings'))}
            >
              Settings
            </button>
            <button
              class="tab"
              role="tab"
              data-tab="controls"
              aria-selected={tabSelected(menus, 'controls')}
              onClick={() => click(() => menus.setTab('controls'))}
            >
              Controls
            </button>
          </div>
          <button
            class="btn small"
            data-act="close-panel"
            onClick={() => click(() => menus.closePanel())}
          >
            Close
          </button>
        </header>
        <div class="panel-b" data-pane="settings" hidden={paneHidden(menus, 'settings')}>
          <div class="row">
            <label id="l-q">Graphics quality</label>
            <div class="seg" role="group" aria-labelledby="l-q">
              {each(QUALITY_ITEMS, (item) => (
                <button
                  data-q={item.name}
                  aria-pressed={qualityPressed(menus, item.name)}
                  onClick={() => click(() => menus.setQuality(item.name))}
                >
                  {item.name}
                </button>
              ))}
            </div>
          </div>
          <div class="row">
            <label id="l-r">Renderer</label>
            <div class="seg" role="group" aria-labelledby="l-r">
              {each(RENDERER_ITEMS, (item) => (
                <button
                  data-r={item.id}
                  aria-pressed={rendererPressed(item.id)}
                  onClick={() => click(() => {
                    if (activeBackend() !== item.id) switchBackend(item.id)
                  })}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          <div class="row">
            <label for="s-sens">Mouse sensitivity</label>
            <div class="slider">
              <input
                id="s-sens"
                type="range"
                min="0.2"
                max="3"
                step="0.05"
                value={menus.sens}
                onInput={(event) =>
                  menus.setSens(+(event.target as HTMLInputElement).value)
                }
              />
              <output data-o="sens">{sensText}</output>
            </div>
          </div>
          <div class="row">
            <label id="l-inv">Invert Y</label>
            <button
              class="toggle"
              data-act="invert"
              aria-labelledby="l-inv"
              aria-pressed={invertPressed(menus)}
              onClick={() => click(() => menus.setInvertY(!menus.settings.invertY))}
            >
              <i></i>
              <span>{invertText}</span>
            </button>
          </div>
          <div class="row">
            <label for="s-vol">Master volume</label>
            <div class="slider">
              <input
                id="s-vol"
                type="range"
                min="0"
                max="100"
                step="1"
                value={volPercent}
                onInput={(event) =>
                  menus.setVolume(+(event.target as HTMLInputElement).value / 100)
                }
              />
              <output data-o="vol">{volText}</output>
            </div>
          </div>
          <div class="row">
            <label for="s-fov">Field of view</label>
            <div class="slider">
              <input
                id="s-fov"
                type="range"
                min="60"
                max="95"
                step="1"
                value={menus.fov}
                onInput={(event) => menus.setFov(+(event.target as HTMLInputElement).value)}
              />
              <output data-o="fov">{fovText}</output>
            </div>
          </div>
          <div class="row" data-row="fs" hidden={fsHidden(menus)}>
            <label id="l-fs">Display</label>
            <button
              class="btn small"
              data-act="fullscreen"
              aria-labelledby="l-fs fs-t"
              onClick={() => click(() => menus.toggleFullscreen())}
            >
              <span id="fs-t">{menus.fullscreenLabel}</span>
            </button>
          </div>
          <p class="panel-note" data-f="qnote">
            {menus.qnote}
          </p>
        </div>
        <div class="panel-b" data-pane="controls" hidden={paneHidden(menus, 'controls')}>
          <h3>Keyboard · Mouse</h3>
          {html({ content: KEYBOARD_CONTROLS_HTML })}
          <p class="panel-note">
            If the browser will not capture the mouse, hold a mouse button and drag to look (left
            also fires, right also aims). Arrow keys or <kbd>I</kbd>
            <kbd>J</kbd>
            <kbd>K</kbd>
            <kbd>L</kbd> turn, <kbd>Enter</kbd> fires.
          </p>
          <h3>Touch</h3>
          {html({ content: TOUCH_CONTROLS_HTML })}
          <h3>Gamepad</h3>
          <p class="panel-note">
            Sticks move and look · RT fire · LT aim · A jump · B crouch · X
            reload · Y cut relay · L3 sprint · Start pause.
          </p>
        </div>
      </div>

    </div>
    <div class={locClass(menus)} aria-hidden="true">
      <i></i>
      <b>Saltline Terminal · Berth 4 · 05:42</b>
      <span>Port Authority Breach Unit — one breacher, no backup</span>
    </div>
    </>
  )
})
