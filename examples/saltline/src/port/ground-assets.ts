/**
 * Ground asset cache — builds the procedural textures and geometry once.
 */

import { ref, type SignalRef } from '@rasenjs/reactive-signals'
import type { BitmapSource, RawPixelSource } from '@rasenjs/gfx'
import { chooseQuality } from '../tools/quality.ts'
import type { QualityPreset } from '../config.ts'
import { createNoiseTexture } from '../sky.ts'
import { createRandom } from '../tools/random.ts'
import { triangulate } from '../tools/geometry.ts'
import {
  drawMarksCanvas,
  generateDetail,
  generateMask,
  planeXYGeometry,
} from './ground-geometry.ts'
import { createApronGeometry } from './apron.ts'
import {
  createRainGeometry,
  createSeaGeometry,
  createSplashGeometry,
} from './sea.ts'
import type { GroundAssets } from './ground-types.ts'

/** The current markings canvas (replaced once the display font has loaded). */
export const marksSource: SignalRef<BitmapSource | null> = ref<BitmapSource | null>(null)

let cached: GroundAssets | null = null

/** Resolve the quality preset from `?q=` (shot mode defaults to `test`). */
function readQuality() {
  const params = new URLSearchParams(location.search)
  return chooseQuality(params.get('q') || (params.has('shot') ? 'test' : ''))
}

/** Resolve the asset seed from `?seed=` (default 4207). */
function readSeed(): number {
  const params = new URLSearchParams(location.search)
  return +(params.get('seed') || 4207)
}

/** Build (once) and return the procedural ground textures and geometries. */
export function getGroundAssets(): GroundAssets {
  if (cached) return cached
  const quality = readQuality()
  // High texture quality doubles the mask/markings resolution and halves detail texels.
  const highResolution = (quality.tex || 512) >= 1024
  const maskSize = highResolution ? 1024 : 512
  const detailSize = highResolution ? 512 : 256
  const marksSize = highResolution ? 2048 : 1024

  const maskBytes = generateMask(maskSize)
  const maskTexture: RawPixelSource = {
    width: maskSize,
    height: maskSize,
    bytes: maskBytes,
  }
  const { detail, normal } = generateDetail(detailSize)
  const detailTexture: RawPixelSource = {
    width: detailSize,
    height: detailSize,
    bytes: detail,
  }
  const detailNTexture: RawPixelSource = {
    width: detailSize,
    height: detailSize,
    bytes: normal,
  }
  const marksCanvas = drawMarksCanvas(marksSize)
  marksSource.value = marksCanvas
  const noiseTexture = createNoiseTexture()

  const apronGeometry = createApronGeometry()
  const seaGeometry = createSeaGeometry()
  const skirtGeometry = triangulate(planeXYGeometry(320, 4.4))

  const rng = createRandom(readSeed())
  // Particle counts scale with the rain quality setting (clamped to a minimum).
  const rainScale = Math.max(0.15, quality.rain || 0.5)
  const rainGeometry = createRainGeometry(Math.round(9000 * rainScale), rng.fork())
  const splashGeometry = createSplashGeometry(Math.round(900 * rainScale), rng.fork())

  cached = {
    quality,
    maskSize,
    maskBytes,
    maskTexture,
    detailTexture,
    detailNTexture,
    noiseTexture,
    marksSize,
    marksCanvas,
    apronGeometry,
    seaGeometry,
    skirtGeometry,
    rainGeometry,
    splashGeometry,
  }

  // Redraw the markings once the display font is ready (the original awaits
  // the same font before drawing the canvas).
  if (typeof document !== 'undefined' && document.fonts && document.fonts.load) {
    Promise.race([
      document.fonts.load('900 40px "Big Shoulders Display"'),
      new Promise((resolve) => setTimeout(resolve, 350)),
    ])
      .then(() => {
        marksSource.value = drawMarksCanvas(marksSize)
      })
      .catch(() => {
        // Keep the fallback-font canvas.
      })
  }

  return cached
}

/** Update the cached ground quality (menu changes and dynamic-resolution drops). */
export function updateGroundQuality(preset: Partial<QualityPreset>): void {
  if (cached) Object.assign(cached.quality, preset)
}
