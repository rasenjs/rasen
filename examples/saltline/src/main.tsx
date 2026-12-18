/**
 * Saltline — a procedural port FPS, recreated with Rasen.
 *
 * Entry point: applies the backend choice, mounts the root `<App>` shell from
 * `app/App.tsx` into `#app`, and runs the heartbeat that advances the
 * simulation each frame. Shared state lives in `app/state.ts`.
 *
 * The original is a three.js game: a procedural sky, a container terminal, a
 * first-person controller, a rifle, two enemy types and a post-processing
 * chain. This port keeps the same simulation and rebuilds the scene as Rasen
 * JSX — a `<canvas>` with a reactive camera, a `<material>` sky, and `<mesh>`
 * geometry for the world.
 *
 * Debug / test modes (URL params, matching the original):
 *   ?q=test|low|medium|high|ultra   quality preset
 *   ?shot                           test mode (no dynamic resolution)
 *   ?show=<name>                    showcase module
 *   ?bench                          benchmark overlay
 *   ?autostart                      skip the title screen
 *   ?seed=<n>                       RNG seed
 *   ?cam=x,y,z,tx,ty,tz             camera override
 *   ?fov=<deg>                      FOV override
 *   ?exposure=<n>                   exposure override
 *   ?noaudio                        silent
 *   ?noweapon                       hide the view model
 *   ?post=0 ?ao=0 ?vol=0 ?bloom=0   disable post passes
 *   ?mb=1                           force motion blur
 *   ?dynres=0                       disable dynamic resolution
 *   ?wet=<n> ?tex=<n>               material overrides
 */

import { rafSchedule, runFrames } from '@rasenjs/animation'
import { mount } from '@rasenjs/dom'
import { acquireWebGpuDevice, requestedBackend, setActiveBackend, activeBackend } from './tools/renderer-mode.ts'
import { App } from './App.tsx'
import { dynRes, applyResolution, time, showcaseView, exposure, backend, viewW, viewH } from './state.ts'
import { surfaceEnv } from './materials/index.ts'
import { gameUpdate } from './scene.tsx'
import './fonts.css'
import './ui/ui.css'
import './diagnostics'

// --- heartbeat --------------------------------------------------------------

/**
 * The heartbeat. `runFrames` owns the frame source and the `dt` bookkeeping
 * (including the hidden-tab clamp), so the loop below only advances the
 * simulation — every visual is a reactive read of the refs it writes.
 */
let lastFrameNow = 0
function startHeartbeat(): void {
  runFrames(rafSchedule(), (dtMs) => {
    const now = performance.now()
    const frameMs = lastFrameNow ? now - lastFrameNow : 0
    lastFrameNow = now
    dynRes.update(frameMs)
    applyResolution()
    const dt = Math.min(dtMs / 1000, 0.05)
    time.value += dt
    if (showcaseView) showcaseView.update?.(dt)
    else gameUpdate(dt)
    surfaceEnv.exposure = exposure.value
    window.__frames++
    if (window.__frames === 2) window.__ready = true
  })
}

// --- bootstrap --------------------------------------------------------------

const container = document.getElementById('app') ?? document.body

async function bootstrap(): Promise<void> {
  const requested = requestedBackend()
  if (requested === 'webgpu') {
    const device = await acquireWebGpuDevice()
    if (device) {
      backend.webgpuDevice = device
      backend.contextType = 'webgpu'
      setActiveBackend('webgpu')
    } else {
      console.warn('[saltline] WebGPU requested but unavailable — using WebGL2')
      setActiveBackend('webgl2')
    }
  } else {
    setActiveBackend('webgl2')
  }
  ;(globalThis as { __saltlineBackend?: string }).__saltlineBackend = activeBackend()

  mount(App(), container)
  startHeartbeat()

  // Hide the boot screen once the first frames are up.
  const boot = document.getElementById('boot')
  if (boot) {
    boot.classList.add('done')
    setTimeout(() => (boot.hidden = true), 700)
  }
}

void bootstrap()

// Resize handling.
window.addEventListener('resize', () => {
  viewW.value = window.innerWidth
  viewH.value = window.innerHeight
})
