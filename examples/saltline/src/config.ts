/**
 * World dimensions, lighting, player dimensions and quality presets.
 *
 * Ported from the original Saltline `src/core/config.js`.
 */

export interface Vec3 {
  x: number
  y: number
  z: number
}

/** Playable world extents in metres. */
export const WORLD_BOUNDS = {
  min: { x: -40, y: 0, z: -30 },
  max: { x: 40, y: 30, z: 30 },
  groundY: 0,
  seaY: -1.6,
  quayX: 30,
}

/** Directional sun light parameters. */
export const SUN_LIGHT = {
  dir: normalize({ x: 0.916, y: 0.225, z: 0.331 }),
  color: [1, 0.72, 0.42] as const,
  intensity: 9,
}

/** Sky and fog colour palette. */
export const SKY_COLORS = {
  zenith: [0.055, 0.085, 0.13] as const,
  horizon: [0.95, 0.55, 0.28] as const,
  horizonAway: [0.16, 0.22, 0.3] as const,
  fog: [0.42, 0.47, 0.52] as const,
}

/** Player body dimensions, camera height and field of view. */
export const PLAYER_DIMENSIONS = {
  eye: 1.68,
  crouchEye: 1.05,
  radius: 0.32,
  height: 1.8,
  fov: 74,
  viewFov: 54,
}

/** Resolution, shadow and effect quality settings. */
export interface QualityPreset {
  name: string
  scale: number
  msaa: number
  shadow: number
  tex: number
  volSteps: number
  ao: boolean
  planar: number
  bloom: boolean
  motionBlur: boolean
  rain: number
}

/** Named quality presets selectable via `?q=` or the settings menu. */
export const QUALITY_PRESETS: Record<string, QualityPreset> = {
  test: {
    name: 'test',
    scale: 1,
    msaa: 0,
    shadow: 1024,
    tex: 256,
    volSteps: 10,
    ao: true,
    planar: 0.5,
    bloom: true,
    motionBlur: false,
    rain: 0.4,
  },
  low: {
    name: 'low',
    scale: 0.7,
    msaa: 0,
    shadow: 2048,
    tex: 512,
    volSteps: 12,
    ao: false,
    planar: 0,
    bloom: true,
    motionBlur: false,
    rain: 0.5,
  },
  medium: {
    name: 'medium',
    scale: 0.85,
    msaa: 2,
    shadow: 2048,
    tex: 1024,
    volSteps: 16,
    ao: true,
    planar: 0.5,
    bloom: true,
    motionBlur: false,
    rain: 0.8,
  },
  high: {
    name: 'high',
    scale: 1,
    msaa: 4,
    shadow: 4096,
    tex: 1024,
    volSteps: 24,
    ao: true,
    planar: 0.5,
    bloom: true,
    motionBlur: true,
    rain: 1,
  },
  ultra: {
    name: 'ultra',
    scale: 1,
    msaa: 4,
    shadow: 4096,
    tex: 2048,
    volSteps: 40,
    ao: true,
    planar: 1,
    bloom: true,
    motionBlur: true,
    rain: 1,
  },
}

function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z) || 1
  return { x: v.x / len, y: v.y / len, z: v.z / len }
}
