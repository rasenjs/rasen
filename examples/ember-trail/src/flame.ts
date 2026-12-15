/**
 * The burn overlay — a procedural flame that eats the screen edges.
 *
 * The game-over state used to be a flat red vignette. This draws an actual
 * fire field instead: two octaves of noise scrolling upward, masked by a
 * radial falloff so the centre stays readable, and colour-ramped from a deep
 * ember red through orange to a white-hot core. It is evaluated at 1/8
 * resolution and scaled up by the browser, which is both cheap and gives the
 * soft, smeared look of heat haze.
 */

import { valueNoise } from './textures'

/** Overlay resolution. The canvas is stretched to the viewport by CSS. */
const W = 192
const H = 108

export class FlameOverlay {
  private ctx: CanvasRenderingContext2D
  private image: ImageData
  private data: Uint8ClampedArray

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = W
    canvas.height = H
    this.ctx = canvas.getContext('2d')!
    this.image = this.ctx.createImageData(W, H)
    this.data = this.image.data
  }

  /**
   * @param t seconds since the burn started
   * @param intensity 0..1 overall strength
   */
  draw(t: number, intensity: number): void {
    const data = this.data
    if (intensity <= 0.001) {
      data.fill(0)
      this.ctx.putImageData(this.image, 0, 0)
      return
    }

    for (let y = 0; y < H; y++) {
      // v = 0 at the top; flames rise, so the noise scrolls toward -v.
      const v = y / (H - 1)
      for (let x = 0; x < W; x++) {
        const u = x / (W - 1)

        // Radial mask: transparent in the middle, hot at the edges.
        const dx = (u - 0.5) * 2
        const dy = (v - 0.5) * 2
        const edge = Math.min(1, Math.max(0, (Math.hypot(dx, dy) - 0.28) / 0.62))
        if (edge <= 0) {
          const i = (y * W + x) * 4
          data[i + 3] = 0
          continue
        }

        // Two scrolling octaves — the coarse one shapes the tongues, the fine
        // one the flicker.
        const n =
          valueNoise(u * 3.2, v * 3.2 - t * 2.1) * 0.6 +
          valueNoise(u * 8.5, v * 8.5 - t * 3.6) * 0.4

        // Bias upward: the fire climbs, so the top of the screen burns hotter.
        const climb = 0.72 + 0.28 * (1 - v)
        // A slow breath so the fire is never static.
        const breath = 0.86 + 0.14 * Math.sin(t * 2.3)
        const heat = Math.min(
          1,
          Math.max(0, (n - 0.26) * 2.3 * edge * climb * intensity * breath),
        )

        const i = (y * W + x) * 4
        if (heat <= 0.002) {
          data[i + 3] = 0
          continue
        }
        // Ember red → orange → white-hot.
        const r = Math.min(1, heat * 2.4)
        const g = Math.min(1, Math.max(0, (heat - 0.34) * 1.9))
        const b = Math.min(1, Math.max(0, (heat - 0.72) * 2.6))
        data[i] = Math.round(r * 255)
        data[i + 1] = Math.round(g * 255)
        data[i + 2] = Math.round(b * 255)
        data[i + 3] = Math.round(Math.min(1, heat * 1.5) * 255)
      }
    }

    this.ctx.putImageData(this.image, 0, 0)
  }
}
