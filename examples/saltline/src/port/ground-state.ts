/**
 * Ground runtime state — the original's `createGround` return value.
 *
 * Holds the animated time / rain refs and the CPU-side puddle queries used by
 * gameplay (footstep splashes, wetness). The showcase only drives `update`.
 */

import { ref } from '@rasenjs/reactive-signals'
import { WORLD_BOUNDS } from '../config.ts'
import { smoothstep } from '../tools/math.ts'
import { getGroundAssets } from './ground-assets.ts'
import { MASK_RECT, sampleMask } from './ground-geometry.ts'
import { seaHeight as seaHeightAt } from './sea.ts'
import type { GroundState } from './ground-types.ts'

/**
 * Create the ground runtime state: animated time/rain signals plus CPU-side
 * puddle / wetness / sea-height queries used by gameplay.
 */
export function createGroundState(): GroundState {
  const time = ref(0)
  const rainTime = ref(0)
  const rainLevel = ref(0.6)
  const rainTarget = ref(0.6)
  const reflections = ref(true)

  let maskBytes: Uint8Array | null = null
  let maskSize = 0
  const ensureMask = (): void => {
    if (maskBytes) return
    const assets = getGroundAssets()
    maskBytes = assets.maskBytes
    maskSize = assets.maskSize
  }
  const inMask = (x: number, z: number): boolean =>
    x > MASK_RECT.x0 &&
    x < MASK_RECT.x0 + MASK_RECT.size &&
    z > MASK_RECT.z0 &&
    z < MASK_RECT.z0 + MASK_RECT.size

  const puddleDepth = (x: number, z: number): number => {
    if (x > WORLD_BOUNDS.quayX || !inMask(x, z)) return -0.2
    ensureMask()
    return 0.5 - sampleMask(maskBytes!, maskSize, x, z, 0)
  }

  const isPuddle = (x: number, z: number): boolean => puddleDepth(x, z) > 0.015

  const wetnessAt = (x: number, z: number): number => {
    if (x > WORLD_BOUNDS.quayX) return 1
    if (!inMask(x, z)) return 0.6
    ensureMask()
    // Mask red encodes puddle height around 0.5 (below 0.5 = wetter).
    const puddleHeight = 0.5 - sampleMask(maskBytes!, maskSize, x, z, 0)
    if (puddleHeight > 0.015) return 1
    const dampness = smoothstep(-0.11, 0, puddleHeight)
    const dampLift = smoothstep(-0.65, -0.02, puddleHeight)
    // Mask green is dampness; oil patches raise wetness only away from puddles.
    const oil =
      1 -
      smoothstep(
        0.2,
        0.42,
        sampleMask(maskBytes!, maskSize, x, z, 1) + dampLift * 0.55
      )
    return Math.min(0.95, 0.25 + (1 - oil) * 0.4 + dampness * 0.3)
  }

  return {
    time,
    rainTime,
    rainLevel,
    rainTarget,
    reflections,
    setRain(level: number) {
      rainTarget.value = Math.min(1, Math.max(0, level))
    },
    setReflections(on: boolean) {
      reflections.value = !!on
    },
    update(dt: number) {
      time.value += dt
      rainTime.value += dt
      rainLevel.value += (rainTarget.value - rainLevel.value) * Math.min(1, dt * 0.8)
    },
    puddleDepth,
    isPuddle,
    wetnessAt,
    seaHeight(x: number, z: number) {
      return seaHeightAt(x, z, time.value)
    },
  }
}
