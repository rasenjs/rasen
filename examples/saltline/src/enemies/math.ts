/** Small math helpers shared by the enemy update loops. */

import type { Vec3 } from './types'

/** Wrap an angle in radians to the range (-π, π]. */
export function wrapAngle(angle: number): number {
  let wrapped = angle % (Math.PI * 2)
  if (wrapped > Math.PI) wrapped -= Math.PI * 2
  else if (wrapped < -Math.PI) wrapped += Math.PI * 2
  return wrapped
}

/** Euclidean distance between two points. */
export function dist(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
}

/** Normalize `v` in place and return it. */
export function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z) || 1
  v.x /= len
  v.y /= len
  v.z /= len
  return v
}

/** Rotate `v` around the Y axis in place and return it. */
export function rotateY(v: Vec3, angle: number): Vec3 {
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const x = v.x * cos + v.z * sin
  const z = -v.x * sin + v.z * cos
  v.x = x
  v.z = z
  return v
}

/** Damped spring state (`x` position, `v` velocity). */
export interface Spring {
  x: number
  v: number
}

/** Integrate one damped spring step and return the new position. */
export function springStep(
  spring: Spring,
  target: number,
  stiffness: number,
  damping: number,
  dt: number
): number {
  spring.v += ((target - spring.x) * stiffness - spring.v * damping) * dt
  spring.x += spring.v * dt
  return spring.x
}

/** Leg inverse-kinematics result (radians) and reach ratio. */
export interface LegIK {
  abd: number
  hip: number
  knee: number
  reach: number
}

/**
 * Solve a 3-segment leg IK into `out`; lengths are in metres.
 *
 * @param out Destination result
 * @param e Local foot offset (radial/forward axis)
 * @param t Local foot offset (lateral axis)
 * @param n Local foot offset (vertical axis)
 * @param side +1/-1 side sign
 * @param l0 Hip offset along the lateral axis
 * @param l1 Upper leg length
 * @param l2 Lower leg length
 */
export function solveLegIK(
  out: LegIK,
  e: number,
  t: number,
  n: number,
  side: number,
  l0: number,
  l1: number,
  l2: number
): LegIK {
  const radial = e * e + t * t
  const lateral = Math.sqrt(Math.max(radial - l0 * l0, 1e-6))
  out.abd = Math.atan2(t, e) - Math.atan2(-lateral, side * l0)
  if (out.abd > Math.PI) out.abd -= Math.PI * 2
  else if (out.abd < -Math.PI) out.abd += Math.PI * 2
  let reach = Math.hypot(lateral, n)
  const maxReach = (l1 + l2) * 0.995
  const minReach = Math.abs(l1 - l2) + 0.03
  out.reach = reach / (l1 + l2)
  if (reach > maxReach) reach = maxReach
  else if (reach < minReach) reach = minReach
  const elevation = Math.atan2(n, lateral)
  const hipCos = (l1 * l1 + reach * reach - l2 * l2) / (2 * l1 * reach)
  const kneeCos = (l1 * l1 + l2 * l2 - reach * reach) / (2 * l1 * l2)
  const hipAngle = Math.acos(hipCos < -1 ? -1 : hipCos > 1 ? 1 : hipCos)
  const kneeAngle = Math.acos(kneeCos < -1 ? -1 : kneeCos > 1 ? 1 : kneeCos)
  out.hip = hipAngle - elevation
  out.knee = -(Math.PI - kneeAngle)
  return out
}
