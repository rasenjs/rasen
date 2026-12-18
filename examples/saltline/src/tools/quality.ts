/**
 * Quality preset selection — explicit `?q=` wins, then mobile detection, then
 * a WebGL renderer probe (software / mobile GPUs get `medium`, everything else
 * `high`).
 */

import { QUALITY_PRESETS, type QualityPreset } from '../config.ts'

/**
 * Pixel budgets for the post-processing render target (the original's
 * `resize()`): the backing store is scaled down when the requested resolution
 * exceeds the budget.
 */
export const PIXEL_BUDGET: Record<string, number> = {
  low: 1e6,
  medium: 15e5,
  high: 23e5,
  ultra: 37e5,
}

/** Adaptive render-scale controller state. */
export interface DynamicResolution {
  /** Current dynamic scale (0.6..1). */
  readonly scale: number
  readonly enabled: boolean
  /** Feed one frame's delta in milliseconds; returns true when the scale changed. */
  update(dtMs: number): boolean
}

/** Bounds and thresholds for dynamic resolution scaling. */
export interface DynamicResolutionOptions {
  enabled: boolean
  getQualityName: () => string
  onQualityDrop: (next: string) => void
}

/**
 * Dynamic resolution controller — the original's `z(ie)` in
 * `src/render/renderer.js`. Lowers the render scale when the average frame
 * time exceeds 21.5 ms, raises it again when frames are comfortably under
 * 17.4 ms, and drops the quality preset after repeated floor hits.
 */
export function createDynamicResolution(options: DynamicResolutionOptions): DynamicResolution {
  const state = {
    scale: 1,
    enabled: options.enabled,
    acc: 0,
    n: 0,
    settle: 3.5,
    upWait: 4,
    upDelay: 4,
    floorHits: 0,
  }
  return {
    get scale() {
      return state.scale
    },
    get enabled() {
      return state.enabled
    },
    update(dtMs: number): boolean {
      if (!state.enabled || dtMs > 1500) return false
      state.settle -= dtMs / 1000
      state.upWait -= dtMs / 1000
      if (state.settle > 0) {
        state.acc = 0
        state.n = 0
        return false
      }
      state.acc += dtMs
      state.n++
      if (state.n < 45 && state.acc < 900) return false
      const avg = state.acc / state.n
      state.acc = 0
      state.n = 0
      let x = state.scale
      if (avg > 21.5 && x > 0.6) {
        x = avg > 45 ? 0.6 : Math.max(0.6, x - (avg > 30 ? 0.2 : 0.1))
        state.upDelay = Math.min(60, state.upDelay * 2)
        state.upWait = state.upDelay
      } else if (avg < 17.4 && x < 1 && state.upWait <= 0) {
        x = Math.min(1, x + 0.1)
        state.upWait = 2
      } else if (avg < 17.4 && x >= 1) {
        state.upDelay = 4
      }
      x = Math.round(x * 10) / 10
      if (x <= 0.6 && avg > 26) {
        state.floorHits++
        const next = ({ ultra: 'high', high: 'medium', medium: 'low' } as Record<string, string>)[
          options.getQualityName()
        ]
        if (state.floorHits >= 2 && next && QUALITY_PRESETS[next]) {
          state.floorHits = 0
          state.scale = 0.8
          state.settle = 2
          state.upDelay = 4
          console.log(
            `[render] frame time ${avg.toFixed(0)} ms at minimum scale: dropping quality to ${next}`
          )
          options.onQualityDrop(next)
          return true
        }
      } else {
        state.floorHits = 0
      }
      if (x !== state.scale) {
        state.scale = x
        state.settle = 1
        return true
      }
      return false
    },
  }
}

/** Resolve a quality preset name (falling back to the default). */
export function chooseQuality(name: string): QualityPreset {
  if (name && QUALITY_PRESETS[name]) return { ...QUALITY_PRESETS[name] }

  if (
    /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) < 900)
  ) {
    return { ...QUALITY_PRESETS.low }
  }

  let renderer = ''
  try {
    const canvas = document.createElement('canvas')
    const gl = (canvas.getContext('webgl2') || canvas.getContext('webgl')) as WebGLRenderingContext | null
    if (gl) {
      const info = gl.getExtension('WEBGL_debug_renderer_info')
      renderer = String(
        info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
      )
      const lose = gl.getExtension('WEBGL_lose_context')
      lose?.loseContext()
    }
  } catch {
    // ignore — fall through to the default preset
  }

  const weak =
    /SwiftShader|llvmpipe|Software|Mali|Adreno|PowerVR/i.test(renderer) ||
    (/Intel/i.test(renderer) && !/Arc/i.test(renderer))
  return { ...(weak ? QUALITY_PRESETS.medium : QUALITY_PRESETS.high) }
}
