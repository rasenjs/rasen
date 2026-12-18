/**
 * Shared application state — URL params, quality, RNG, events, showcase
 * selection, resolution, camera overrides and debug hooks. Extracted from
 * `main.tsx` so the entry stays a thin bootstrap.
 */

import { ref, useReactiveRuntime } from '@rasenjs/reactive-signals'
import type { CameraConfig } from '@rasenjs/gfx'
import { PLAYER_DIMENSIONS, QUALITY_PRESETS, type QualityPreset } from './config.ts'
import { chooseQuality, createDynamicResolution, PIXEL_BUDGET } from './tools/quality.ts'
import { createRandom } from './tools/random.ts'
import { createEventBus } from './tools/events.ts'
import { createNoiseTexture } from './sky.ts'
import { planeGeometry } from './tools/geometry.ts'
import { getShowcase } from './showcases/registry.ts'
import { setBakeResolution, getMaterial, bakeStats } from './materials/index.ts'
import { gameCameraConfig } from './scene.tsx'
import type { RendererBackend } from './tools/renderer-mode.ts'

useReactiveRuntime()

// --- URL params -------------------------------------------------------------

export const params: Record<string, string | undefined> = Object.fromEntries(
  new URLSearchParams(location.search)
)
const benchmark = !!params.bench || location.hash === '#bench'
if (benchmark) {
  params.noaudio = '1'
  params.autostart = '1'
}

export const quality: QualityPreset = chooseQuality(params.q || (params.shot ? 'test' : ''))
// The original's `?tex=` override wins over the quality preset's texture size.
setBakeResolution(+(params.tex || 0) || quality.tex || 1024)
export const rng = createRandom(+(params.seed || 4207))
export const events = createEventBus()

// The original's `?show=<name>` test modes: one subsystem in isolation.
export const showcase = getShowcase(params.show)
export const showcaseView = showcase ? showcase.view() : null

// --- shared state -----------------------------------------------------------

export const viewW = ref(window.innerWidth)
export const viewH = ref(window.innerHeight)
export const time = ref(0)

// --- resolution -------------------------------------------------------------

export const postEnabled = params.post !== '0'
export const dynRes = createDynamicResolution({
  enabled: !(params.shot || params.show || params.dynres === '0') && postEnabled,
  getQualityName: () => quality.name,
  onQualityDrop: (next) => {
    const preset = QUALITY_PRESETS[next]
    if (!preset) return
    Object.assign(quality, preset)
    const hook = (globalThis as { __saltlineRender?: { setQuality?: (p: QualityPreset) => void } })
      .__saltlineRender
    hook?.setQuality?.(preset)
    events.emit('quality:auto', { name: next })
  },
})

let canvasEl: HTMLCanvasElement | null = null

/**
 * Size the canvas backing store to the quality scale, dynamic resolution
 * scale and pixel budget (the original's `resize()`). The CSS size stays the
 * logical viewport size, so the browser upscales the buffer.
 */
export function applyResolution(): void {
  if (!canvasEl) canvasEl = document.querySelector('#game canvas') as HTMLCanvasElement | null
  if (!canvasEl) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const cssW = viewW.value
  const cssH = viewH.value
  let scale = (quality.scale || 1) * dynRes.scale
  if (postEnabled) {
    const budget = PIXEL_BUDGET[quality.name] ?? 23e5
    const pixels = cssW * dpr * cssH * dpr * scale * scale
    if (pixels > budget) scale *= Math.sqrt(budget / pixels)
  }
  const w = Math.max(16, Math.round(cssW * dpr * scale))
  const h = Math.max(16, Math.round(cssH * dpr * scale))
  if (canvasEl.width !== w || canvasEl.height !== h) {
    canvasEl.width = w
    canvasEl.height = h
  }
}

export const playerPos = ref({ x: -32, y: 0, z: 6 })
export const playerYaw = ref(Math.PI / 2)
export const playerPitch = ref(0)
const initialCam = params.cam ? params.cam.split(',').map(Number) : null
export const cameraOverride = ref<{
  pos: [number, number, number]
  look: [number, number, number]
} | null>(
  initialCam
    ? {
        pos: [initialCam[0], initialCam[1], initialCam[2]],
        look: [initialCam[3] ?? 0, initialCam[4] ?? 1, initialCam[5] ?? 0],
      }
    : null
)
export const fovOverride = ref<number | null>(params.fov ? +params.fov : null)
export const exposure = ref(params.exposure ? +params.exposure : 1)

export const NOISE = createNoiseTexture()
// The original's runtime lays an 80×80 concrete apron under every showcase;
// the ground showcase removes it again because its own apron replaces it.
export const SHOWCASE_GROUND = planeGeometry(80, 80, 0)
export const showcaseGroundPlane = showcase !== null && params.show !== 'ground'

// --- camera -----------------------------------------------------------------

export function cameraConfig(): CameraConfig {
  const override = cameraOverride.value
  if (override) {
    return {
      x: override.pos[0],
      y: override.pos[1],
      z: override.pos[2],
      target: { x: override.look[0], y: override.look[1], z: override.look[2] },
      fov: ((fovOverride.value ?? PLAYER_DIMENSIONS.fov) * Math.PI) / 180,
      near: 0.08,
      far: 900,
    }
  }
  if (showcaseView) {
    return {
      x: showcaseView.cam[0],
      y: showcaseView.cam[1],
      z: showcaseView.cam[2],
      target: { x: showcaseView.target[0], y: showcaseView.target[1], z: showcaseView.target[2] },
      fov: ((fovOverride.value ?? showcaseView.fov ?? PLAYER_DIMENSIONS.fov) * Math.PI) / 180,
      near: 0.08,
      far: 900,
    }
  }
  const game = gameCameraConfig()
  return fovOverride.value === null
    ? game
    : { ...game, fov: (fovOverride.value * Math.PI) / 180 }
}

// Resolved in `bootstrap()` before the scene mounts: the WebGPU device request
// is async, and the canvas bridge needs the device when it mounts synchronously.
export const backend: {
  contextType: RendererBackend
  webgpuDevice: GPUDevice | null
} = {
  contextType: 'webgl2',
  webgpuDevice: null,
}

// --- debug / test hooks -----------------------------------------------------

declare global {
  interface Window {
    __G: Record<string, unknown>
    __setShot: (shot: { cam?: string; fov?: number; exposure?: number }) => void
    __stats: () => Record<string, unknown>
  }
}

window.__G = {
  params,
  events,
  rng,
  time,
  quality,
  render: { exposure },
  materials: { getMaterial, bakeStats },
  camera: { fov: PLAYER_DIMENSIONS.fov },
}

window.__setShot = (shot) => {
  if (shot.cam) {
    const f = String(shot.cam).split(',').map(Number)
    cameraOverride.value = {
      pos: [f[0], f[1], f[2]],
      look: [f[3] ?? 0, f[4] ?? 1, f[5] ?? 0],
    }
  }
  if (shot.cam === '') cameraOverride.value = null
  if (shot.fov) fovOverride.value = +shot.fov
  if (shot.exposure) exposure.value = +shot.exposure
}

window.__stats = () => ({
  fps: 0,
  state: 'title',
  quality: quality.name,
})

// Expose the scene for the debug hooks.
window.__G.scene = { playerPos, playerYaw, playerPitch, cameraOverride, fovOverride, exposure }
