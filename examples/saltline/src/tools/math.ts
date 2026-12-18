/**
 * Small math helpers — the original's `src/core/math.js`.
 */

/**
 * Clamp `value` into the inclusive range [min, max].
 *
 * @example
 * clamp(1.5, 0, 1) // 1
 */
export const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value))

/** Linear interpolation from `a` to `b` by factor `t` (no clamping). */
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

/** Clamp `value` to the 0..1 range. */
export const saturate = (value: number): number => Math.min(1, Math.max(0, value))

/**
 * Hermite smoothstep between `edge0` and `edge1` (GLSL semantics: returns 0
 * below `edge0`, 1 above `edge1`).
 */
export const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = saturate((x - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

/**
 * Frame-rate independent exponential approach toward `target`.
 *
 * @param lambda - Decay rate per second (higher converges faster).
 * @param dt - Frame delta in seconds.
 */
export const damp = (current: number, target: number, lambda: number, dt: number): number =>
  target + (current - target) * Math.exp(-lambda * dt)
