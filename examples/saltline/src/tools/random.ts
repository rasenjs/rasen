/**
 * Seeded PRNG (mulberry32) — the original's `createRandom`.
 */

/** Seeded random generator returned by {@link createRandom}. */
export interface Random {
  /** Uniform float in [0, 1). */
  (): number
  /** Uniform float in [min, max). */
  range(min: number, max: number): number
  /** Uniform integer in [min, max] (inclusive). */
  int(min: number, max: number): number
  /** Pick a random element from a non-empty list. */
  pick<T>(items: readonly T[]): T
  /** Random -1 or 1. */
  sign(): number
  /** Create an independent generator seeded from the next value. */
  fork(): Random
}

/**
 * Create a deterministic mulberry32-backed random generator.
 *
 * @param seed - Initial 32-bit seed; identical seeds produce identical streams.
 */
export function createRandom(seed = 1337): Random {
  let state = seed >>> 0
  const next = (() => {
    state |= 0
    state = (state + 1831565813) | 0
    // Mulberry32 mixing step: xor-shift with multiplicative constants.
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }) as Random
  next.range = (min, max) => min + (max - min) * next()
  next.int = (min, max) => Math.floor(min + (max - min + 1) * next())
  next.pick = (items) => items[Math.floor(next() * items.length)]
  next.sign = () => (next() < 0.5 ? -1 : 1)
  next.fork = () => createRandom(Math.floor(next() * 4294967296))
  return next
}
