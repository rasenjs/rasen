/**
 * Procedural synthesis primitives and sound generators — port of the original
 * Saltline `src/audio/synthesis.js`.
 *
 * Every sound is rendered into a `Float32Array` (or a pair of them for
 * stereo/IR buffers) with direct sample math. Generators that take a long time
 * are written as `function*` and yield between chunks so the engine can
 * time-slice them across frames.
 */

export const TAU = Math.PI * 2

/** Deterministic random source returning values in [0, 1). */
export type Rng = () => number

/** Mono (one buffer) or multichannel synthesis result. */
export type SynthResult = Float32Array | Float32Array[]

/** Time-sliced generator yielding between chunks of synthesis work. */
export type SynthGenerator = Generator<void, SynthResult, void>

/** Sound generator signature: sample rate, RNG and variant index. */
export type SynthFn = (
  sr: number,
  rng: Rng,
  variant: number
) => SynthResult | SynthGenerator

// ---------------------------------------------------------------------------
// Random / math helpers
// ---------------------------------------------------------------------------

/** Mulberry32 PRNG — the original's `ao`. */
export function createRng(seed: number): Rng {
  let state = seed >>> 0
  return () => {
    state |= 0
    state = (state + 1831565813) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** FNV-1a string hash — the original's `Kb`. */
export function hashString(str: string): number {
  let hash = 2166136261
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

/** Allocate a zeroed buffer of `seconds` at `sr` — the original's `St`. */
export const alloc = (sr: number, seconds: number): Float32Array =>
  new Float32Array(Math.max(1, Math.round(sr * seconds)))

/** Uniform random in [min, max] — the original's `Xt`. */
export const randRange = (rng: Rng, min: number, max: number): number =>
  min + (max - min) * rng()

/** MIDI note number to Hz — the original's `Ns`. */
export const midiToHz = (note: number): number =>
  440 * Math.pow(2, (note - 69) / 12)

/** Quantize a frequency to a step — the original's `Tv`. */
export const quantizeFreq = (freq: number, step: number): number =>
  Math.round(freq * step) / step

// ---------------------------------------------------------------------------
// Noise / filters / envelopes
// ---------------------------------------------------------------------------

/** White noise buffer — the original's `Qn`. */
export function noise(sr: number, seconds: number, rng: Rng): Float32Array {
  const out = alloc(sr, seconds)
  for (let i = 0; i < out.length; i++) out[i] = rng() * 2 - 1
  return out
}

/** Biquad filter mode: low-pass, high-pass or band-pass. */
export type FilterType = 'lp' | 'hp' | 'bp'

/** RBJ biquad coefficients — the original's `Av`. */
export function biquadCoeffs(
  type: FilterType,
  freq: number,
  q: number,
  sr: number
): [number, number, number, number, number] {
  const w0 = (TAU * Math.max(10, Math.min(freq, sr * 0.47))) / sr
  const cos = Math.cos(w0)
  const sin = Math.sin(w0)
  const alpha = sin / (2 * q)
  let b0: number
  let b1: number
  let b2: number
  const a0 = 1 + alpha
  const a1 = -2 * cos
  const a2 = 1 - alpha
  if (type === 'lp') {
    b0 = (1 - cos) / 2
    b1 = 1 - cos
    b2 = b0
  } else if (type === 'hp') {
    b0 = (1 + cos) / 2
    b1 = -(1 + cos)
    b2 = b0
  } else {
    b0 = alpha
    b1 = 0
    b2 = -alpha
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0]
}

/** In-place biquad filter — the original's `tn`. */
export function biquadInPlace(
  buf: Float32Array,
  type: FilterType,
  freq: number,
  q: number,
  sr: number
): Float32Array {
  const [b0, b1, b2, a1, a2] = biquadCoeffs(type, freq, q, sr)
  let z1 = 0
  let z2 = 0
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i]
    const y = b0 * x + z1
    z1 = b1 * x - a1 * y + z2
    z2 = b2 * x - a2 * y
    buf[i] = y
  }
  return buf
}

/**
 * Time-varying biquad filter — the original's `di`. The filter state carries
 * across passes, matching the original's static `di.z1`/`di.z2`.
 */
export function filterSweep(
  buf: Float32Array,
  type: FilterType,
  freq: number | ((t: number) => number),
  q: number | ((t: number) => number),
  sr: number,
  passes = 1
): Float32Array {
  const len = buf.length
  let z1 = 0
  let z2 = 0
  for (let pass = 0; pass < passes; pass++) {
    let coeffs: [number, number, number, number, number] | null = null
    const target = pass === passes - 1 ? buf : null
    for (let i = 0; i < len; i++) {
      if ((i & 31) === 0) {
        const t = i / len
        coeffs = biquadCoeffs(
          type,
          typeof freq === 'function' ? freq(t) : freq,
          typeof q === 'function' ? q(t) : q,
          sr
        )
      }
      const x = buf[i]
      const y = coeffs![0] * x + z1
      z1 = coeffs![1] * x - coeffs![3] * y + z2
      z2 = coeffs![2] * x - coeffs![4] * y
      if (target) target[i] = y
    }
  }
  return buf
}

/** Exponential frequency sweep curve — the original's `Vo`. */
export const expSweep =
  (hi: number, lo: number, curve = 1) =>
  (t: number): number =>
    hi * Math.pow(lo / hi, Math.pow(t, curve))

/** Multiply a buffer by an envelope function of time — the original's `lo`. */
export function applyEnvelope(
  buf: Float32Array,
  sr: number,
  env: (t: number) => number
): Float32Array {
  for (let i = 0; i < buf.length; i++) buf[i] *= env(i / sr)
  return buf
}

/** Attack/decay envelope — the original's `co`. */
export const decayEnv =
  (tau: number, attack = 0) =>
  (t: number): number =>
    attack > 0
      ? (1 - Math.exp(-t / attack)) * Math.exp(-t / tau)
      : Math.exp(-t / tau)

/** Mix `src` into `dst` at a time offset (clipped) — the original's `Se`. */
export function mixAt(
  dst: Float32Array,
  src: Float32Array,
  offsetSec: number,
  gain: number,
  sr: number
): Float32Array {
  const offset = Math.round(offsetSec * sr)
  const end = Math.min(src.length, dst.length - offset)
  for (let i = Math.max(0, -offset); i < end; i++) dst[offset + i] += src[i] * gain
  return dst
}

/** Mix `src` into `dst` at a time offset (wrapping) — the original's `Us`. */
export function mixWrap(
  dst: Float32Array,
  src: Float32Array,
  offsetSec: number,
  gain: number,
  sr: number
): Float32Array {
  const len = dst.length
  let offset = Math.round(offsetSec * sr) % len
  if (offset < 0) offset += len
  for (let i = 0; i < src.length; i++) {
    dst[offset] += src[i] * gain
    if (++offset >= len) offset = 0
  }
  return dst
}

/** Peak absolute sample — the original's `Qb`. */
export function peak(buf: Float32Array): number {
  let max = 0
  for (let i = 0; i < buf.length; i++) {
    const v = Math.abs(buf[i])
    if (v > max) max = v
  }
  return max
}

/** Scale a buffer in place — the original's `ml`. */
export function scale(buf: Float32Array, gain: number): Float32Array {
  for (let i = 0; i < buf.length; i++) buf[i] *= gain
  return buf
}

/** Normalized tanh soft clip — the original's `Wo`. */
export function saturate(buf: Float32Array, drive: number): Float32Array {
  const norm = 1 / Math.tanh(drive)
  for (let i = 0; i < buf.length; i++) buf[i] = Math.tanh(buf[i] * drive) * norm
  return buf
}

/** Fade in/out the edges of a buffer — the original's `em`. */
export function fadeEdges(
  buf: Float32Array,
  sr: number,
  fadeIn: number,
  fadeOut: number
): Float32Array {
  const inLen = Math.min(buf.length >> 1, Math.round(fadeIn * sr))
  const outLen = Math.min(buf.length >> 1, Math.round(fadeOut * sr))
  for (let i = 0; i < inLen; i++) buf[i] *= i / inLen
  for (let i = 0; i < outLen; i++) {
    const t = i / outLen
    buf[buf.length - 1 - i] *= t * t
  }
  return buf
}

// ---------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------

export interface NoiseOptions {
  hp?: number
  lp?: number
  bp?: number
  q?: number
  att?: number
}

/** Filtered, enveloped, peak-normalized noise — the original's `at`. */
export function filteredNoise(
  sr: number,
  rng: Rng,
  seconds: number,
  decay: number,
  opts: NoiseOptions = {}
): Float32Array {
  const buf = noise(sr, seconds, rng)
  if (opts.hp) biquadInPlace(buf, 'hp', opts.hp, 0.707, sr)
  if (opts.lp) biquadInPlace(buf, 'lp', opts.lp, 0.707, sr)
  if (opts.bp) biquadInPlace(buf, 'bp', opts.bp, opts.q || 1, sr)
  applyEnvelope(buf, sr, decayEnv(decay, opts.att || 0))
  const p = peak(buf)
  return p > 0 ? scale(buf, 1 / p) : buf
}

/** Sine sweep with exponential pitch glide — the original's `ei`. */
export function sineSweep(
  sr: number,
  seconds: number,
  f0: number,
  f1: number,
  sweepTau: number,
  decayTau: number,
  attack = 6e-4
): Float32Array {
  const buf = alloc(sr, seconds)
  let phase = 0
  for (let i = 0; i < buf.length; i++) {
    const t = i / sr
    phase += (TAU * (f1 + (f0 - f1) * Math.exp(-t / sweepTau))) / sr
    buf[i] = Math.sin(phase) * Math.exp(-t / decayTau) * (1 - Math.exp(-t / attack))
  }
  return buf
}

/** Windowed exponential chirp — the original's `jc`. */
export function chirp(
  sr: number,
  seconds: number,
  f0: number,
  f1: number,
  windowed = true
): Float32Array {
  const buf = alloc(sr, seconds)
  let phase = 0
  const len = buf.length
  for (let i = 0; i < len; i++) {
    const t = i / len
    phase += (TAU * f0 * Math.pow(f1 / f0, t)) / sr
    buf[i] = Math.sin(phase) * (windowed ? Math.sin(Math.PI * t) : 1)
  }
  return buf
}

/** Modal partial: frequency (Hz), decay time (s) and amplitude. */
export type Partial = [freq: number, decay: number, amp: number]

/** Sum of exponentially decaying sine partials — the original's `dn`. */
export function modal(
  sr: number,
  seconds: number,
  partials: Partial[],
  rng?: Rng
): Float32Array {
  const buf = alloc(sr, seconds)
  for (const [freq, decay, amp] of partials) {
    if (freq > sr * 0.46) continue
    const w = (TAU * freq) / sr
    const phase = rng ? rng() * TAU : 0
    const damp = Math.exp(-1 / (decay * sr))
    let a = amp
    for (let i = 0; i < buf.length; i++) {
      buf[i] += Math.sin(w * i + phase) * a
      a *= damp
      if (a < 1e-5) break
    }
  }
  const attack = Math.min(buf.length, Math.round(4e-4 * sr))
  for (let i = 0; i < attack; i++) buf[i] *= i / attack
  return buf
}

/** Parameters for {@link grainBurst}. */
export interface GrainOptions {
  from?: number
  fall?: number
  minLen?: number
  maxLen?: number
  ampFall?: number
  hp?: number
  lp?: number
  bp?: number
  q?: number
}

/** Scatter of short noise grains — the original's `Jc`. */
export function grainBurst(
  sr: number,
  rng: Rng,
  seconds: number,
  count: number,
  opts: GrainOptions = {}
): Float32Array {
  const buf = alloc(sr, seconds)
  const from = opts.from || 0
  const fall = opts.fall || 1
  for (let n = 0; n < count; n++) {
    const pos = from + (seconds - from - 0.02) * Math.pow(rng(), fall)
    const start = Math.round(pos * sr)
    const len = Math.round(
      randRange(rng, opts.minLen || 0.001, opts.maxLen || 0.004) * sr
    )
    const amp =
      randRange(rng, 0.2, 1) * (opts.ampFall ? Math.exp(-pos / opts.ampFall) : 1)
    for (let i = 0; i < len && start + i < buf.length; i++)
      buf[start + i] += (rng() * 2 - 1) * amp * Math.exp((-4 * i) / len)
  }
  if (opts.hp) biquadInPlace(buf, 'hp', opts.hp, 0.707, sr)
  if (opts.lp) biquadInPlace(buf, 'lp', opts.lp, 0.707, sr)
  if (opts.bp) biquadInPlace(buf, 'bp', opts.bp, opts.q || 1, sr)
  return buf
}

/** Crossfade the tail of a buffer into its head — the original's `Rv`. */
export function crossfadeLoop(
  buf: Float32Array,
  loopLen: number,
  equalPower: boolean
): Float32Array {
  const overlap = buf.length - loopLen
  const out = new Float32Array(loopLen)
  out.set(buf.subarray(0, loopLen))
  for (let i = 0; i < overlap; i++) {
    const t = (i + 0.5) / overlap
    const a = equalPower ? Math.sin((t * Math.PI) / 2) : t
    const b = equalPower ? Math.cos((t * Math.PI) / 2) : 1 - t
    out[i] = buf[i] * a + buf[loopLen + i] * b
  }
  return out
}

/** Filtered noise with a crossfaded loop seam — the original's `Zc`. */
export function loopNoise(
  sr: number,
  seconds: number,
  rng: Rng,
  process: (buf: Float32Array) => void,
  crossfade = 0.4
): Float32Array {
  const buf = noise(sr, seconds + crossfade, rng)
  process(buf)
  return crossfadeLoop(buf, Math.round(sr * seconds), true)
}

/** Sum weighted layers into a new buffer — the original's `Q1`. */
export function mixLayers(
  length: number,
  ...layers: Array<[Float32Array, number]>
): Float32Array {
  const out = new Float32Array(length)
  for (const [src, gain] of layers)
    for (let i = 0; i < Math.min(length, src.length); i++) out[i] += src[i] * gain
  return out
}

// ---------------------------------------------------------------------------
// Weapon / player sounds
// ---------------------------------------------------------------------------

/** `rifle_shot` — the original's `KR`. */
export function rifleShot(sr: number, rng: Rng, variant: number): Float32Array {
  const pitch = [1, 0.955, 1.045, 0.985][variant & 3]
  const bright = [1, 1.12, 0.9, 1.05][variant & 3]
  const out = alloc(sr, 0.32)
  mixAt(out, filteredNoise(sr, rng, 0.012, 0.0011, { hp: 2600 * bright }), 0, 2.6, sr)
  mixAt(out, filteredNoise(sr, rng, 0.02, 0.003, { hp: 1200, lp: 8000 }), 2e-4, 1.2, sr)
  mixAt(out, sineSweep(sr, 0.11, 160 * pitch, 45 * pitch, 0.024, 0.03, 0.003), 0, 0.62, sr)
  mixAt(
    out,
    filteredNoise(sr, rng, 0.22, 0.03, {
      hp: 300 * pitch,
      lp: 2500 * pitch * bright,
      att: 0.0012,
    }),
    0,
    1.5,
    sr
  )
  mixAt(out, filteredNoise(sr, rng, 0.09, 0.016, { bp: 760 * pitch, q: 2.2, att: 0.001 }), 0, 0.9, sr)
  mixAt(out, filteredNoise(sr, rng, 0.16, 0.04, { hp: 4800 }), 0.001, 0.34, sr)
  const mech = 0.035 + (variant - 1.5) * 0.0015
  mixAt(
    out,
    modal(
      sr,
      0.05,
      [
        [2150 * pitch, 0.007, 1],
        [3420 * pitch, 0.006, 0.7],
        [5230, 0.004, 0.5],
        [880 * pitch, 0.012, 0.5],
      ],
      rng
    ),
    mech,
    0.26,
    sr
  )
  mixAt(out, filteredNoise(sr, rng, 0.012, 0.002, { bp: 3100, q: 1.2 }), mech, 0.3, sr)
  mixAt(
    out,
    modal(
      sr,
      0.05,
      [
        [1780 * pitch, 0.008, 1],
        [2890 * pitch, 0.006, 0.6],
        [640 * pitch, 0.02, 0.5],
      ],
      rng
    ),
    mech + 0.027,
    0.17,
    sr
  )
  mixAt(out, filteredNoise(sr, rng, 0.01, 0.002, { bp: 2400, q: 1.2 }), mech + 0.027, 0.16, sr)
  mixAt(
    out,
    modal(
      sr,
      0.2,
      [
        [712 * pitch, 0.05, 1],
        [1466 * pitch, 0.03, 0.4],
      ],
      rng
    ),
    mech + 0.03,
    0.035,
    sr
  )
  return saturate(scale(out, 0.46), 1.5)
}

/** `rifle_tail_out` — the original's `QR`. */
export function rifleTailOut(sr: number, rng: Rng, variant: number): Float32Array[] {
  const make = (seed: number): Float32Array => {
    const r = createRng(seed)
    const out = alloc(sr, 1.55)
    const taps: Array<[number, number, number]> = variant
      ? [
          [0.058, 0.5, 4200],
          [0.097, 0.4, 3300],
          [0.139, 0.28, 2500],
          [0.176, 0.2, 1900],
          [0.262, 0.1, 1300],
        ]
      : [
          [0.066, 0.52, 4600],
          [0.088, 0.34, 3600],
          [0.124, 0.3, 2700],
          [0.169, 0.22, 2000],
          [0.231, 0.12, 1400],
        ]
    for (const [t, g, lp] of taps)
      mixAt(
        out,
        filteredNoise(sr, r, 0.09, 0.016, { hp: 420, lp }),
        t + randRange(r, -0.004, 0.004),
        g * randRange(r, 0.8, 1.1),
        sr
      )
    const tail = noise(sr, 1.5, r)
    filterSweep(tail, 'lp', expSweep(3400, 380, 0.6), 0.6, sr)
    biquadInPlace(tail, 'hp', 130, 0.7, sr)
    mixAt(out, applyEnvelope(tail, sr, decayEnv(0.3, 0.05)), 0.03, 0.55, sr)
    const low = noise(sr, 1.2, r)
    biquadInPlace(low, 'lp', 150, 0.7, sr)
    mixAt(out, applyEnvelope(low, sr, decayEnv(0.26, 0.03)), 0.02, 0.9, sr)
    return out
  }
  const seed = Math.floor(rng() * 1e9)
  return [make(seed), make(seed + 77)]
}

/** `rifle_tail_in` — the original's `e8`. */
export function* rifleTailIn(
  sr: number,
  rng: Rng,
  variant: number
): Generator<void, Float32Array[], void> {
  const make = function* (seed: number): Generator<void, Float32Array, void> {
    const r = createRng(seed)
    const out = alloc(sr, 2.3)
    const tail = noise(sr, 2.25, r)
    filterSweep(tail, 'lp', expSweep(2400, 260, 0.5), 0.7, sr)
    mixAt(out, applyEnvelope(tail, sr, decayEnv(0.42, 0.012)), 0.008, 0.6, sr)
    const bands: Array<[number, number]> = [
      [54, 1],
      [81, 0.8],
      [117, 0.6],
      [163, 0.45],
      [228, 0.3],
    ]
    for (const [freq, gain] of bands) {
      const band = noise(sr, 2.2, r)
      biquadInPlace(band, 'bp', freq * (variant ? 1.06 : 1), 9, sr)
      mixAt(out, applyEnvelope(band, sr, decayEnv(0.5, 0.02)), 0.01, gain * 2.4, sr)
      yield
    }
    const start = variant ? 0.051 : 0.044
    for (let u = 1; u < 9; u++)
      mixAt(
        out,
        filteredNoise(sr, r, 0.05, 0.009, { hp: 500, lp: 3800 / (1 + u * 0.35) }),
        start * u + randRange(r, -0.003, 0.003),
        0.42 * Math.pow(0.74, u),
        sr
      )
    return out
  }
  const seed = Math.floor(rng() * 1e9)
  return [yield* make(seed), yield* make(seed + 131)]
}

/** `rifle_dry` — the original's `t8`. */
export function rifleDry(sr: number, rng: Rng): Float32Array {
  const out = alloc(sr, 0.13)
  mixAt(
    out,
    modal(
      sr,
      0.05,
      [
        [2840, 0.004, 1],
        [4130, 0.004, 0.7],
        [6320, 0.003, 0.5],
        [1210, 0.008, 0.4],
      ],
      rng
    ),
    0,
    0.7,
    sr
  )
  mixAt(out, filteredNoise(sr, rng, 0.006, 0.0012, { hp: 2000 }), 0, 0.6, sr)
  mixAt(
    out,
    modal(
      sr,
      0.08,
      [
        [930, 0.018, 1],
        [1870, 0.012, 0.5],
      ],
      rng
    ),
    0.016,
    0.16,
    sr
  )
  mixAt(out, filteredNoise(sr, rng, 0.004, 0.001, { hp: 3000 }), 0.018, 0.2, sr)
  return out
}

/** Band-passed noise with stepped amplitude modulation — the original's `e_`. */
function bandNoise(
  sr: number,
  rng: Rng,
  seconds: number,
  f0: number,
  f1: number,
  modRate: number
): Float32Array {
  const buf = noise(sr, seconds, rng)
  filterSweep(buf, 'bp', expSweep(f0, f1), 1.6, sr)
  let target = 0.5
  let amp = 0.5
  const step = Math.round(sr / modRate)
  for (let i = 0; i < buf.length; i++) {
    if (i % step === 0) target = 0.25 + rng() * 0.75
    amp += (target - amp) * 0.02
    const t = i / buf.length
    buf[i] *= amp * Math.sin(Math.PI * Math.pow(t, 0.7))
  }
  return buf
}

/** `reload_magout` — the original's `n8`. */
export function reloadMagout(sr: number, rng: Rng): Float32Array {
  const out = alloc(sr, 0.46)
  mixAt(
    out,
    modal(
      sr,
      0.03,
      [
        [3300, 0.004, 1],
        [5100, 0.003, 0.6],
      ],
      rng
    ),
    0.004,
    0.45,
    sr
  )
  mixAt(out, filteredNoise(sr, rng, 0.005, 0.001, { hp: 2500 }), 0.004, 0.35, sr)
  mixAt(out, bandNoise(sr, rng, 0.17, 1700, 3400, 190), 0.03, 0.5, sr)
  mixAt(out, filteredNoise(sr, rng, 0.06, 0.012, { lp: 950 }), 0.2, 0.8, sr)
  mixAt(
    out,
    modal(
      sr,
      0.12,
      [
        [415, 0.03, 1],
        [1140, 0.018, 0.6],
        [2290, 0.01, 0.4],
        [3470, 0.006, 0.25],
      ],
      rng
    ),
    0.2,
    0.42,
    sr
  )
  mixAt(out, filteredNoise(sr, rng, 0.08, 0.02, { bp: 2600, q: 0.8 }), 0.215, 0.14, sr)
  return out
}

/** `reload_magin` — the original's `i8`. */
export function reloadMagin(sr: number, rng: Rng): Float32Array {
  const out = alloc(sr, 0.5)
  mixAt(out, bandNoise(sr, rng, 0.14, 1250, 2900, 240), 0, 0.55, sr)
  mixAt(
    out,
    modal(
      sr,
      0.03,
      [
        [2600, 0.004, 1],
        [4300, 0.003, 0.5],
      ],
      rng
    ),
    0.05,
    0.2,
    sr
  )
  mixAt(out, sineSweep(sr, 0.07, 190, 88, 0.02, 0.022), 0.15, 0.8, sr)
  mixAt(out, filteredNoise(sr, rng, 0.05, 0.008, { lp: 1600 }), 0.15, 0.8, sr)
  mixAt(
    out,
    modal(
      sr,
      0.1,
      [
        [655, 0.024, 1],
        [1710, 0.014, 0.6],
        [3120, 0.008, 0.4],
      ],
      rng
    ),
    0.15,
    0.4,
    sr
  )
  mixAt(
    out,
    modal(
      sr,
      0.04,
      [
        [3650, 0.005, 1],
        [5600, 0.004, 0.6],
        [2100, 0.007, 0.5],
      ],
      rng
    ),
    0.187,
    0.42,
    sr
  )
  mixAt(out, filteredNoise(sr, rng, 0.005, 0.001, { hp: 3000 }), 0.187, 0.36, sr)
  return out
}

/** `reload_bolt` — the original's `s8`. */
export function reloadBolt(sr: number, rng: Rng): Float32Array {
  const out = alloc(sr, 0.38)
  mixAt(
    out,
    modal(
      sr,
      0.03,
      [
        [2900, 0.005, 1],
        [4600, 0.004, 0.6],
      ],
      rng
    ),
    0,
    0.3,
    sr
  )
  mixAt(out, filteredNoise(sr, rng, 0.03, 0.01, { bp: 2200, q: 0.8 }), 0.004, 0.25, sr)
  const start = 0.03
  mixAt(out, filteredNoise(sr, rng, 0.02, 0.004, { hp: 1200 }), start, 1, sr)
  mixAt(out, sineSweep(sr, 0.06, 230, 105, 0.012, 0.018), start, 0.8, sr)
  mixAt(
    out,
    modal(
      sr,
      0.15,
      [
        [1310, 0.03, 1],
        [2460, 0.024, 0.8],
        [3920, 0.016, 0.6],
        [5640, 0.01, 0.45],
        [7900, 0.006, 0.3],
      ],
      rng
    ),
    start,
    0.36,
    sr
  )
  mixAt(
    out,
    modal(
      sr,
      0.3,
      [
        [722, 0.075, 1],
        [1451, 0.05, 0.35],
      ],
      rng
    ),
    start + 0.002,
    0.1,
    sr
  )
  return saturate(out, 1.3)
}

/** `shell_bounce` — the original's `o8`. */
export function shellBounce(sr: number, rng: Rng, variant: number): Float32Array {
  const out = alloc(sr, 0.55)
  const pitch = [1, 1.09, 0.93][variant % 3]
  let offset = 0
  let gain = 1
  const bounces = 2 + (variant !== 1 ? 1 : 0)
  for (let b = 0; b < bounces; b++) {
    const p = pitch * randRange(rng, 0.96, 1.05)
    mixAt(
      out,
      modal(
        sr,
        0.22,
        [
          [4180 * p, randRange(rng, 0.03, 0.055), 1],
          [6830 * p, 0.03, 0.7],
          [9760 * p, 0.02, 0.5],
          [11900 * p, 0.012, 0.3],
          [2470 * p, 0.012, 0.3],
        ],
        rng
      ),
      offset,
      gain * 0.5,
      sr
    )
    mixAt(out, filteredNoise(sr, rng, 0.004, 8e-4, { hp: 3500 }), offset, gain * 0.5, sr)
    offset += randRange(rng, 0.085, 0.15) * (b ? 0.75 : 1)
    gain *= randRange(rng, 0.45, 0.62)
  }
  return out
}

/** `step_concrete` — the original's `r8`. */
export function stepConcrete(sr: number, rng: Rng, variant: number): Float32Array {
  const out = alloc(sr, 0.3)
  const pitch = [1, 1.07, 0.94, 1.03][variant & 3]
  mixAt(out, sineSweep(sr, 0.06, 112 * pitch, 58 * pitch, 0.018, 0.02, 0.002), 0, 0.75, sr)
  mixAt(out, filteredNoise(sr, rng, 0.06, 0.016, { lp: 720 * pitch }), 0, 0.9, sr)
  mixAt(
    out,
    filteredNoise(sr, rng, 0.1, 0.028, { bp: 2500 * pitch, q: 0.7, att: 0.004 }),
    0.012,
    0.22,
    sr
  )
  const grit = filteredNoise(sr, rng, 0.2, 0.05, { hp: 3800, att: 0.01 })
  let amp = 1
  for (let i = 0; i < grit.length; i++) {
    if (i % 70 === 0) amp = 0.3 + rng() * 0.7
    grit[i] *= amp
  }
  mixAt(out, grit, 0.02, 0.16, sr)
  return out
}

/** Water splash body — the original's `t_`. */
function splash(sr: number, rng: Rng, seconds: number, scale: number): Float32Array {
  const out = alloc(sr, seconds)
  const body = noise(sr, seconds * 0.9, rng)
  filterSweep(body, 'bp', expSweep(1500, 520), 0.8, sr)
  mixAt(out, applyEnvelope(body, sr, decayEnv(0.085 * scale, 0.007)), 0, 0.9, sr)
  mixAt(
    out,
    filteredNoise(sr, rng, seconds * 0.8, 0.07 * scale, { hp: 3000, att: 0.012 }),
    0.01,
    0.25,
    sr
  )
  const drops = Math.round(5 * scale)
  for (let i = 0; i < drops; i++) {
    const freq = randRange(rng, 500, 1700)
    mixAt(
      out,
      chirp(sr, randRange(rng, 0.008, 0.02), freq, freq * randRange(rng, 1.3, 1.9)),
      randRange(rng, 0.03, seconds * 0.6),
      randRange(rng, 0.1, 0.3),
      sr
    )
  }
  return out
}

/** `step_water` — the original's `a8`. */
export function stepWater(sr: number, rng: Rng, variant: number): Float32Array {
  const out = splash(sr, rng, 0.46, 1 + variant * 0.08)
  mixAt(out, sineSweep(sr, 0.06, 100, 55, 0.02, 0.02, 0.002), 0, 0.5, sr)
  return out
}

/** `step_metal` — the original's `l8`. */
export function stepMetal(sr: number, rng: Rng, variant: number): Float32Array {
  const out = alloc(sr, 0.38)
  const pitch = [1, 1.08, 0.92][variant % 3]
  mixAt(out, sineSweep(sr, 0.06, 120, 62, 0.018, 0.02, 0.002), 0, 0.6, sr)
  mixAt(out, filteredNoise(sr, rng, 0.04, 0.008, { lp: 2400 }), 0, 0.6, sr)
  mixAt(
    out,
    modal(
      sr,
      0.36,
      [
        [178 * pitch, 0.09, 1],
        [412 * pitch, 0.075, 0.8],
        [733 * pitch, 0.06, 0.55],
        [1214 * pitch, 0.045, 0.4],
        [1958 * pitch, 0.03, 0.3],
        [3130 * pitch, 0.016, 0.18],
      ],
      rng
    ),
    0.001,
    0.3,
    sr
  )
  mixAt(
    out,
    filteredNoise(sr, rng, 0.08, 0.02, { bp: 3000, q: 0.8, att: 0.003 }),
    0.01,
    0.1,
    sr
  )
  return out
}

/** `land` — the original's `c8`. */
export function land(sr: number, rng: Rng): Float32Array {
  const out = alloc(sr, 0.45)
  mixAt(out, sineSweep(sr, 0.14, 124, 44, 0.03, 0.045, 0.002), 0, 1, sr)
  mixAt(out, filteredNoise(sr, rng, 0.14, 0.035, { lp: 520 }), 0, 1, sr)
  mixAt(
    out,
    filteredNoise(sr, rng, 0.2, 0.06, { bp: 1500, q: 0.7, att: 0.01 }),
    0.01,
    0.16,
    sr
  )
  for (const t of [0.022, 0.05, 0.088])
    mixAt(
      out,
      filteredNoise(sr, rng, 0.012, 0.003, { bp: randRange(rng, 2200, 4200), q: 2 }),
      t,
      randRange(rng, 0.1, 0.22),
      sr
    )
  mixAt(out, filteredNoise(sr, rng, 0.2, 0.05, { hp: 3500, att: 0.01 }), 0.015, 0.1, sr)
  return saturate(out, 1.2)
}

/** `jump` — the original's `u8`. */
export function jump(sr: number, rng: Rng): Float32Array {
  const out = alloc(sr, 0.26)
  mixAt(
    out,
    filteredNoise(sr, rng, 0.2, 0.05, { bp: 900, q: 0.7, att: 0.02 }),
    0,
    0.6,
    sr
  )
  mixAt(
    out,
    filteredNoise(sr, rng, 0.1, 0.025, { bp: 2600, q: 0.8, att: 0.004 }),
    0.005,
    0.35,
    sr
  )
  mixAt(out, sineSweep(sr, 0.05, 95, 60, 0.02, 0.018, 0.003), 0, 0.4, sr)
  return out
}

/** `hurt` — the original's `h8`. */
export function hurt(sr: number, rng: Rng): Float32Array {
  const out = alloc(sr, 0.5)
  mixAt(out, sineSweep(sr, 0.25, 92, 38, 0.04, 0.06, 0.0015), 0, 1.1, sr)
  mixAt(out, filteredNoise(sr, rng, 0.2, 0.04, { lp: 320 }), 0, 1.2, sr)
  mixAt(out, filteredNoise(sr, rng, 0.06, 0.01, { bp: 820, q: 1 }), 0, 0.55, sr)
  mixAt(out, filteredNoise(sr, rng, 0.03, 0.004, { hp: 1800, lp: 5000 }), 0, 0.2, sr)
  return saturate(out, 1.6)
}

/** `ear_ring` — the original's `f8`. */
export function earRing(sr: number): Float32Array {
  const out = alloc(sr, 2.4)
  for (let i = 0; i < out.length; i++) {
    const t = i / sr
    out[i] =
      (Math.sin(TAU * 3150 * t) +
        0.7 * Math.sin(TAU * 4013 * t + 1) +
        0.35 * Math.sin(TAU * 5310 * t + 2)) *
      (1 - Math.exp(-t / 0.12)) *
      Math.exp(-t / 0.55)
  }
  return out
}

// ---------------------------------------------------------------------------
// Impacts / projectiles
// ---------------------------------------------------------------------------

/** `impact_metal` — the original's `d8`. */
export function impactMetal(sr: number, rng: Rng, variant: number): Float32Array {
  const out = alloc(sr, 0.5)
  const base = [640, 880, 745][variant % 3] * randRange(rng, 0.97, 1.03)
  mixAt(out, filteredNoise(sr, rng, 0.015, 0.003, { hp: 1500 }), 0, 1, sr)
  mixAt(out, filteredNoise(sr, rng, 0.04, 0.008, { lp: 1800 }), 0, 0.6, sr)
  const ratios = [1, 1.58, 2.24, 2.92, 3.71, 4.93, 6.31, 8.1]
  mixAt(
    out,
    modal(
      sr,
      0.48,
      ratios.map(
        (r, i): Partial => [base * r, 0.13 / (1 + i * 0.55), 1 / (1 + i * 0.5)]
      ),
      rng
    ),
    5e-4,
    0.42,
    sr
  )
  return out
}

/** `impact_concrete` — the original's `p8`. */
export function impactConcrete(sr: number, rng: Rng, variant: number): Float32Array {
  const out = alloc(sr, 0.36)
  const pitch = [1, 1.1, 0.9][variant % 3]
  mixAt(out, filteredNoise(sr, rng, 0.06, 0.013, { lp: 950 * pitch }), 0, 1.1, sr)
  mixAt(out, sineSweep(sr, 0.05, 150 * pitch, 70, 0.012, 0.016), 0, 0.6, sr)
  mixAt(out, filteredNoise(sr, rng, 0.012, 0.002, { hp: 2000 }), 0, 0.6, sr)
  mixAt(
    out,
    filteredNoise(sr, rng, 0.12, 0.024, { bp: 3500 * pitch, q: 0.7 }),
    0.003,
    0.3,
    sr
  )
  mixAt(
    out,
    grainBurst(sr, rng, 0.34, 16, { from: 0.03, fall: 1.8, hp: 1800, ampFall: 0.1 }),
    0,
    0.35,
    sr
  )
  return out
}

/** `impact_wood` — the original's `m8`. */
export function impactWood(sr: number, rng: Rng, variant: number): Float32Array {
  const out = alloc(sr, 0.26)
  const pitch = variant ? 1.14 : 1
  mixAt(
    out,
    modal(
      sr,
      0.2,
      [
        [238 * pitch, 0.03, 1],
        [512 * pitch, 0.022, 0.8],
        [893 * pitch, 0.016, 0.6],
        [1410 * pitch, 0.01, 0.4],
      ],
      rng
    ),
    0,
    0.6,
    sr
  )
  mixAt(out, filteredNoise(sr, rng, 0.03, 0.006, { lp: 2100 }), 0, 0.8, sr)
  mixAt(out, filteredNoise(sr, rng, 0.01, 0.002, { hp: 3000 }), 0, 0.5, sr)
  mixAt(
    out,
    grainBurst(sr, rng, 0.2, 6, { from: 0.01, fall: 2, bp: 2600, q: 1.5 }),
    0,
    0.3,
    sr
  )
  return out
}

/** `impact_water` — the original's `g8`. */
export function impactWater(sr: number, rng: Rng, variant: number): Float32Array {
  const out = splash(sr, rng, 0.5, 0.8 + variant * 0.2)
  mixAt(out, chirp(sr, 0.035, 420, 1150), 0, 0.5, sr)
  return out
}

/** `impact_enemy` — the original's `v8`. */
export function impactEnemy(sr: number, rng: Rng, variant: number): Float32Array {
  const out = alloc(sr, 0.3)
  const pitch = [1, 1.12, 0.9][variant % 3]
  mixAt(out, filteredNoise(sr, rng, 0.03, 0.007, { hp: 4000 }), 0, 0.9, sr)
  mixAt(
    out,
    modal(
      sr,
      0.12,
      [
        [2920 * pitch, 0.022, 1],
        [4730 * pitch, 0.018, 0.8],
        [7310 * pitch, 0.012, 0.6],
        [1180 * pitch, 0.03, 0.5],
      ],
      rng
    ),
    0,
    0.4,
    sr
  )
  mixAt(
    out,
    filteredNoise(sr, rng, 0.05, 0.012, { bp: 320 * pitch, q: 1.5 }),
    0,
    0.9,
    sr
  )
  const buzz = noise(sr, 0.06, rng)
  biquadInPlace(buzz, 'bp', 2400, 1, sr)
  for (let i = 0; i < buzz.length; i++) {
    const t = i / sr
    buzz[i] *= (Math.sin(TAU * 118 * t) > 0.2 ? 1 : 0.1) * Math.exp(-t / 0.02)
  }
  mixAt(out, buzz, 0.004, 0.5, sr)
  mixAt(
    out,
    grainBurst(sr, rng, 0.28, 10, { from: 0.02, fall: 1.6, hp: 5000, ampFall: 0.08 }),
    0,
    0.3,
    sr
  )
  return out
}

/** `impact_glass` — the original's `x8`. */
export function impactGlass(sr: number, rng: Rng): Float32Array {
  const out = alloc(sr, 0.45)
  mixAt(out, filteredNoise(sr, rng, 0.01, 0.002, { hp: 2500 }), 0, 1, sr)
  for (let i = 0; i < 9; i++) {
    const freq = randRange(rng, 3200, 9500)
    mixAt(
      out,
      modal(
        sr,
        0.1,
        [
          [freq, randRange(rng, 0.01, 0.03), 1],
          [freq * 1.47, 0.01, 0.5],
        ],
        rng
      ),
      Math.pow(rng(), 2) * 0.3,
      randRange(rng, 0.1, 0.35),
      sr
    )
  }
  return out
}

/** `ricochet` — the original's `y8`. */
export function ricochet(sr: number, rng: Rng, variant: number): Float32Array {
  const out = alloc(sr, 0.75)
  const hi = [3300, 2700, 3900][variant % 3]
  const lo = [820, 1100, 700][variant % 3]
  let phase = 0
  const whine = noise(sr, 0.75, rng)
  for (let i = 0; i < out.length; i++) {
    const t = i / sr
    const freq = lo + (hi - lo) * Math.exp(-t / 0.16)
    const wobble = 1 + 0.035 * Math.sin(TAU * (18 + 30 * t) * t)
    phase += (TAU * freq * wobble) / sr
    out[i] =
      (Math.sin(phase) + 0.3 * Math.sin(2 * phase)) *
      (1 - Math.exp(-t / 0.004)) *
      Math.exp(-t / 0.19)
  }
  filterSweep(
    whine,
    'bp',
    (t) => lo + (hi - lo) * Math.exp((-t * 0.75) / 0.16),
    6,
    sr
  )
  mixAt(out, applyEnvelope(whine, sr, decayEnv(0.15, 0.003)), 0, 1.6, sr)
  mixAt(out, filteredNoise(sr, rng, 0.01, 0.002, { hp: 2500 }), 0, 0.7, sr)
  return out
}

/** `whiz` — the original's `b8`. */
export function whiz(sr: number, rng: Rng, variant: number): Float32Array {
  const out = alloc(sr, 0.3)
  const whoosh = noise(sr, 0.28, rng)
  const hi = [5200, 4300, 6100][variant % 3]
  const lo = [1300, 1000, 1700][variant % 3]
  filterSweep(whoosh, 'bp', expSweep(hi, lo, 0.8), 3.5, sr)
  for (let i = 0; i < whoosh.length; i++) {
    const t = i / sr
    const x = (t - 0.05) / (t < 0.05 ? 0.018 : 0.05)
    whoosh[i] *= Math.exp(-x * x)
  }
  mixAt(out, whoosh, 0, 1, sr)
  mixAt(out, filteredNoise(sr, rng, 0.006, 8e-4, { hp: 3000 }), 0.048, 0.25, sr)
  mixAt(out, chirp(sr, 0.2, hi * 0.5, lo * 0.6), 0, 0.03, sr)
  return out
}

// ---------------------------------------------------------------------------
// Enemies
// ---------------------------------------------------------------------------

/** `gull_fire` — the original's `E8`. */
export function gullFire(sr: number, rng: Rng, variant: number): Float32Array {
  const out = alloc(sr, 0.3)
  const pitch = variant ? 1.07 : 1
  let phase = 0
  mixAt(out, filteredNoise(sr, rng, 0.008, 0.0012, { hp: 3200 }), 0, 1.1, sr)
  const zap = alloc(sr, 0.12)
  for (let i = 0; i < zap.length; i++) {
    const t = i / sr
    const freq = (380 + 620 * Math.exp(-t / 0.018)) * pitch
    phase += freq / sr
    const saw = 2 * (phase - Math.floor(phase)) - 1
    zap[i] =
      (saw + 0.5 * Math.sign(Math.sin(TAU * phase * 2.02))) *
      Math.exp(-t / 0.024)
  }
  biquadInPlace(zap, 'bp', 1500 * pitch, 0.9, sr)
  mixAt(out, zap, 0, 1.5, sr)
  mixAt(
    out,
    filteredNoise(sr, rng, 0.08, 0.014, { bp: 2400 * pitch, q: 1.4 }),
    0,
    0.7,
    sr
  )
  mixAt(out, sineSweep(sr, 0.05, 240, 120, 0.012, 0.014), 0, 0.5, sr)
  mixAt(
    out,
    modal(
      sr,
      0.05,
      [
        [3400 * pitch, 0.006, 1],
        [5200, 0.005, 0.6],
        [1900, 0.008, 0.5],
      ],
      rng
    ),
    0.021,
    0.2,
    sr
  )
  mixAt(out, filteredNoise(sr, rng, 0.15, 0.04, { hp: 6000 }), 0.002, 0.1, sr)
  return saturate(scale(out, 0.6), 1.6)
}

/** `hound_fire` — the original's `S8`. */
export function houndFire(sr: number, rng: Rng, variant: number): Float32Array {
  const out = alloc(sr, 0.48)
  const pitch = variant ? 0.94 : 1
  mixAt(out, filteredNoise(sr, rng, 0.012, 0.002, { hp: 1500, lp: 6000 }), 0, 0.7, sr)
  mixAt(out, sineSweep(sr, 0.3, 112 * pitch, 37 * pitch, 0.035, 0.07), 0, 1.4, sr)
  mixAt(
    out,
    filteredNoise(sr, rng, 0.3, 0.045, { hp: 90, lp: 900 * pitch }),
    0,
    1.2,
    sr
  )
  mixAt(
    out,
    filteredNoise(sr, rng, 0.12, 0.024, { bp: 420 * pitch, q: 1.6 }),
    0,
    1.2,
    sr
  )
  mixAt(
    out,
    modal(
      sr,
      0.12,
      [
        [310 * pitch, 0.03, 1],
        [642 * pitch, 0.022, 0.7],
        [985 * pitch, 0.016, 0.5],
        [2200, 0.006, 0.3],
      ],
      rng
    ),
    0.055,
    0.3,
    sr
  )
  mixAt(out, filteredNoise(sr, rng, 0.02, 0.004, { bp: 1800, q: 1 }), 0.055, 0.25, sr)
  return saturate(scale(out, 0.42), 1.8)
}

/** `hound_step` — the original's `T8`. */
export function houndStep(sr: number, rng: Rng, variant: number): Float32Array {
  const out = alloc(sr, 0.42)
  const pitch = [1, 1.07, 0.93][variant % 3]
  mixAt(out, chirp(sr, 0.035, 920 * pitch, 610 * pitch), 0, 0.06, sr)
  const start = 0.03
  mixAt(out, sineSweep(sr, 0.2, 84 * pitch, 41, 0.03, 0.05, 0.002), start, 1.1, sr)
  mixAt(out, filteredNoise(sr, rng, 0.12, 0.03, { lp: 360 }), start, 1.1, sr)
  mixAt(
    out,
    filteredNoise(sr, rng, 0.03, 0.006, { lp: 2600, hp: 500 }),
    start,
    0.4,
    sr
  )
  mixAt(
    out,
    modal(
      sr,
      0.12,
      [
        [522 * pitch, 0.026, 1],
        [1133 * pitch, 0.02, 0.7],
        [1871 * pitch, 0.014, 0.5],
        [3040 * pitch, 0.008, 0.3],
      ],
      rng
    ),
    start,
    0.2,
    sr
  )
  mixAt(
    out,
    filteredNoise(sr, rng, 0.14, 0.04, { hp: 3000, att: 0.006 }),
    start + 0.01,
    0.06,
    sr
  )
  return saturate(out, 1.5)
}

/** `gull_die` — the original's `A8`. */
export function gullDie(sr: number, rng: Rng): Float32Array {
  const out = alloc(sr, 1.5)
  const phases = [0, 0, 0, 0]
  mixAt(out, filteredNoise(sr, rng, 0.02, 0.004, { hp: 2500 }), 0, 0.9, sr)
  const freqs = [184, 207, 233, 258]
  const len = Math.round(1.1 * sr)
  for (let i = 0; i < len; i++) {
    const t = i / sr
    const bend =
      Math.pow(0.16, t / 1) * (1 + 0.06 * Math.sin(TAU * (9 - 5 * t) * t))
    let sum = 0
    for (let f = 0; f < 4; f++) {
      phases[f] += (TAU * freqs[f] * bend) / sr
      sum +=
        Math.sin(phases[f]) +
        0.5 * Math.sin(2 * phases[f]) +
        0.3 * Math.sin(3 * phases[f])
    }
    const gate = 0.6 + 0.4 * Math.sign(Math.sin(TAU * (26 - 16 * t) * t))
    out[i] +=
      sum * 0.16 * gate * Math.exp(-t / 0.55) * (1 - Math.exp(-t / 0.01))
  }
  const breath = noise(sr, 1, rng)
  filterSweep(breath, 'bp', expSweep(3200, 500), 1, sr)
  mixAt(out, applyEnvelope(breath, sr, decayEnv(0.35, 0.01)), 0, 0.3, sr)
  const start = 0.72
  mixAt(out, filteredNoise(sr, rng, 0.2, 0.035, { lp: 3000 }), start, 1, sr)
  mixAt(out, sineSweep(sr, 0.12, 130, 55, 0.02, 0.035), start, 0.8, sr)
  mixAt(
    out,
    modal(
      sr,
      0.4,
      [
        [705, 0.07, 1],
        [1490, 0.05, 0.7],
        [2610, 0.035, 0.5],
        [4020, 0.02, 0.3],
      ],
      rng
    ),
    start,
    0.28,
    sr
  )
  mixAt(
    out,
    grainBurst(sr, rng, 0.7, 26, {
      from: 0.02,
      fall: 1.7,
      hp: 1500,
      ampFall: 0.2,
      maxLen: 0.008,
    }),
    start,
    0.5,
    sr
  )
  mixAt(
    out,
    modal(
      sr,
      0.2,
      [
        [1900, 0.03, 1],
        [3350, 0.02, 0.6],
      ],
      rng
    ),
    start + 0.19,
    0.14,
    sr
  )
  return saturate(out, 1.4)
}

/** `hound_die` — the original's `R8`. */
export function houndDie(sr: number, rng: Rng): Float32Array {
  const out = alloc(sr, 1.9)
  let phase = 0
  let sweep = 0
  const growl = alloc(sr, 1.3)
  for (let i = 0; i < growl.length; i++) {
    const t = i / sr
    const freq = 30 + 112 * Math.pow(1 - t / 1.3, 1.6)
    phase += freq / sr
    sweep += (180 + 1050 * Math.exp(-t / 0.3)) / sr
    growl[i] =
      (2 * (phase - Math.floor(phase)) - 1) *
        (1 - Math.exp(-t / 0.02)) *
        Math.pow(1 - t / 1.3, 0.7) +
      Math.sin(TAU * sweep) * 0.25 * Math.exp(-t / 0.4)
  }
  filterSweep(growl, 'lp', expSweep(1100, 160), 2.5, sr)
  mixAt(out, growl, 0, 0.55, sr)
  mixAt(out, filteredNoise(sr, rng, 0.03, 0.006, { hp: 2000 }), 0, 0.5, sr)
  const hits: Array<[number, number, number]> = [
    [0.62, 1, 1],
    [0.84, 0.75, 1.22],
    [0.98, 0.5, 0.86],
    [1.17, 0.42, 1.4],
    [1.33, 0.22, 1.1],
  ]
  for (const [t, gain, pitch] of hits) {
    mixAt(out, sineSweep(sr, 0.1, 105 * pitch, 48, 0.02, 0.035), t, gain * 0.9, sr)
    mixAt(out, filteredNoise(sr, rng, 0.08, 0.016, { lp: 2400 }), t, gain * 0.8, sr)
    mixAt(
      out,
      modal(
        sr,
        0.3,
        [
          [388 * pitch, 0.07, 1],
          [861 * pitch, 0.05, 0.7],
          [1540 * pitch, 0.035, 0.5],
          [2750 * pitch, 0.02, 0.35],
        ],
        rng
      ),
      t,
      gain * 0.3,
      sr
    )
  }
  mixAt(
    out,
    grainBurst(sr, rng, 1, 22, {
      from: 0,
      fall: 1.2,
      hp: 1800,
      ampFall: 0.4,
      maxLen: 0.007,
    }),
    0.62,
    0.3,
    sr
  )
  return saturate(scale(out, 0.55), 1.5)
}

/** `telegraph` — the original's `C8`. */
export function telegraph(sr: number, rng: Rng, variant: number): Float32Array {
  const out = alloc(sr, 0.52)
  const base = variant ? 622 : 1320
  const second = base * 1.4142
  let phase = 0
  const tone = (start: number, dur: number, freq: number, bend: number): void => {
    const len = Math.round(dur * sr)
    const offset = Math.round(start * sr)
    for (let i = 0; i < len; i++) {
      const t = i / len
      const time = i / sr
      phase += (TAU * freq * (1 + bend * t)) / sr
      const x = Math.sin(
        phase + 1.6 * Math.sin(phase * 0.25) + 0.4 * Math.sin(TAU * 71 * time)
      )
      out[offset + i] +=
        Math.tanh(x * 2.2) *
        Math.min(1, i / (0.004 * sr), (len - i) / (0.012 * sr))
    }
  }
  tone(0, 0.09, base, 0)
  tone(0.12, 0.17, second, -0.05)
  if (variant) tone(0.3, 0.2, base * 0.5, 0.5)
  biquadInPlace(out, 'bp', variant ? 1100 : 2100, 0.6, sr)
  mixAt(out, filteredNoise(sr, rng, 0.4, 0.2, { hp: 4000, att: 0.02 }), 0, 0.03, sr)
  return out
}

/** `alert` — the original's `P8`. */
export function alert(sr: number, rng: Rng, variant: number): Float32Array {
  const out = alloc(sr, 0.6)
  const len = out.length
  const peakAt = 0.55
  let phase = 0
  let phase2 = 0
  for (let i = 0; i < len; i++) {
    const t = i / sr
    const ramp = Math.min(1, t / peakAt)
    const env =
      Math.pow(ramp, 1.4) * (t < peakAt ? 1 : Math.exp(-(t - peakAt) / 0.008))
    if (variant) {
      phase += (170 + 380 * ramp * ramp) / sr
      phase2 += (680 + 900 * ramp) / sr
      const saw = 2 * (phase - Math.floor(phase)) - 1
      out[i] =
        (saw * (0.7 + 0.3 * Math.sin(TAU * 38 * t)) +
          0.35 * Math.sin(TAU * phase2)) *
        env
    } else {
      phase += (620 + 1900 * ramp * ramp * ramp) / sr
      phase2 += ((1240 + 3800 * ramp * ramp * ramp) * 1.003) / sr
      out[i] =
        (Math.sin(TAU * phase) +
          0.4 * Math.sin(TAU * phase2) +
          0.25 * Math.sign(Math.sin(TAU * phase * 0.5))) *
        env *
        (0.8 + 0.2 * Math.sin(TAU * (20 + 60 * ramp) * t))
    }
  }
  biquadInPlace(out, 'lp', variant ? 2600 : 7000, 0.7, sr)
  biquadInPlace(out, 'hp', variant ? 120 : 400, 0.7, sr)
  const clicks = variant ? 7 : 5
  for (let c = 0; c < clicks; c++) {
    const t = peakAt * Math.sqrt(c / clicks)
    mixAt(
      out,
      modal(
        sr,
        0.03,
        [
          [variant ? 1500 : 3800, 0.004, 1],
          [variant ? 2600 : 6100, 0.003, 0.6],
        ],
        rng
      ),
      t,
      0.12 + (0.2 * c) / clicks,
      sr
    )
  }
  return out
}

/** `explosion` — the original's `I8`. */
export function explosion(sr: number, rng: Rng, variant: number): Float32Array {
  const out = alloc(sr, 3)
  const pitch = variant ? 0.9 : 1
  mixAt(out, filteredNoise(sr, rng, 0.03, 0.006, { hp: 1500 }), 0, 1.8, sr)
  mixAt(out, sineSweep(sr, 1.6, 96 * pitch, 27, 0.16, 0.36, 0.001), 0, 0.85, sr)
  const blast = noise(sr, 1.6, rng)
  filterSweep(blast, 'lp', expSweep(2800, 260, 0.5), 0.7, sr)
  mixAt(out, applyEnvelope(blast, sr, decayEnv(0.26, 0.002)), 0, 3.2, sr)
  const rumble = noise(sr, 2.6, rng)
  biquadInPlace(rumble, 'lp', 120, 0.7, sr)
  mixAt(out, applyEnvelope(rumble, sr, decayEnv(0.7, 0.03)), 0, 2.2, sr)
  mixAt(
    out,
    filteredNoise(sr, rng, 0.5, 0.09, { bp: 520 * pitch, q: 1.2 }),
    0,
    1.3,
    sr
  )
  mixAt(
    out,
    grainBurst(sr, rng, 2.5, 120, {
      from: 0.25,
      fall: 1.5,
      hp: 1500,
      lp: 9000,
      ampFall: 0.8,
      maxLen: 0.01,
    }),
    0,
    0.5,
    sr
  )
  for (let i = 0; i < 7; i++) {
    const freq = randRange(rng, 900, 3600)
    mixAt(
      out,
      modal(
        sr,
        0.2,
        [
          [freq, randRange(rng, 0.02, 0.06), 1],
          [freq * 1.61, 0.02, 0.5],
        ],
        rng
      ),
      randRange(rng, 0.4, 1.9),
      randRange(rng, 0.03, 0.09),
      sr
    )
  }
  return saturate(scale(out, 0.36), 1.7)
}

/** `relay_cut` — the original's `z8`. */
export function relayCut(sr: number, rng: Rng): Float32Array {
  const out = alloc(sr, 1.7)
  mixAt(out, filteredNoise(sr, rng, 0.01, 0.002, { hp: 2500 }), 0, 1, sr)
  const crackle = noise(sr, 0.5, rng)
  biquadInPlace(crackle, 'bp', 3000, 0.8, sr)
  let gate = 1
  for (let i = 0; i < crackle.length; i++) {
    const t = i / sr
    if (i % 220 === 0) gate = rng() < 0.55 + 0.4 * (1 - t / 0.5) ? 1 : 0
    crackle[i] =
      (crackle[i] * (Math.sin(TAU * 100 * t) > -0.2 ? 1 : 0.15) +
        0.35 * Math.sign(Math.sin(TAU * 100 * t)) * (rng() - 0.3)) *
      gate *
      Math.exp(-t / 0.3)
  }
  mixAt(out, crackle, 0.005, 0.8, sr)
  const powerDown = alloc(sr, 1.25)
  let phase = 0
  let sweep = 0
  for (let i = 0; i < powerDown.length; i++) {
    const t = i / sr
    const bend = Math.pow(0.22, t / 1.2)
    phase += (TAU * 100 * bend) / sr
    sweep += (TAU * (150 + 1900 * Math.pow(1 - t / 1.25, 2.2))) / sr
    powerDown[i] =
      ((Math.sin(phase) +
        0.6 * Math.sin(2 * phase) +
        0.4 * Math.sin(3 * phase) +
        0.25 * Math.sin(5 * phase)) *
        0.5 +
        Math.sin(sweep) * 0.22) *
      Math.pow(1 - t / 1.25, 1.2) *
      (1 - Math.exp(-t / 0.03))
  }
  mixAt(out, powerDown, 0.4, 0.8, sr)
  mixAt(out, sineSweep(sr, 0.12, 140, 60, 0.03, 0.04), 0.4, 0.5, sr)
  return saturate(out, 1.3)
}

// ---------------------------------------------------------------------------
// Ambience
// ---------------------------------------------------------------------------

/** `thunder` — the original's `D8`. */
export function* thunder(
  sr: number,
  rng: Rng,
  variant: number
): Generator<void, Float32Array, void> {
  const out = alloc(sr, 6.5)
  const crack = noise(sr, 6.4, rng)
  yield
  filterSweep(crack, 'lp', expSweep(variant ? 520 : 380, 70, 0.6), 0.7, sr)
  yield
  const claps: Array<[number, number, number]> = []
  for (let i = 0; i < 9; i++)
    claps.push([
      randRange(rng, 0.05, 3.6),
      randRange(rng, 0.12, 0.5),
      randRange(rng, 0.4, 1),
    ])
  for (let i = 0; i < crack.length; i++) {
    const t = i / sr
    let sum = 0
    for (const [center, width, amp] of claps) {
      const x = (t - center) / width
      sum += amp * Math.exp(-x * x)
    }
    crack[i] *= (0.25 + sum) * Math.exp(-t / 1.9) * (1 - Math.exp(-t / 0.05))
  }
  mixAt(out, crack, 0, 1, sr)
  yield
  const rumble = noise(sr, 6, rng)
  biquadInPlace(rumble, 'bp', 48, 1.2, sr)
  mixAt(out, applyEnvelope(rumble, sr, decayEnv(2, 0.2)), 0.05, 3, sr)
  if (variant)
    mixAt(
      out,
      filteredNoise(sr, rng, 0.3, 0.06, { hp: 300, lp: 2500 }),
      0.02,
      0.25,
      sr
    )
  return out
}

const HORN_PARTIALS = [0, 1, 0.435, 0.268, 0.19, 0.145, 0.116, 0.097]

/** `foghorn` — the original's `L8`. */
export function foghorn(sr: number): Float32Array {
  const out = alloc(sr, 5)
  const len = out.length
  for (let i = 0; i < len; i++) {
    const t = i / sr
    const wobble = 0.0025 * Math.sin(TAU * 4.3 * t)
    const env =
      Math.min(1, t / 0.45) *
      Math.min(1, (5 - t) / 1.5) *
      (t < 3.2 ? 1 : Math.exp(-(t - 3.2) / 0.7))
    let sum = 0
    for (let c = 1; c <= 7; c++)
      sum += Math.sin(TAU * 92.5 * c * t * (1 + wobble) + c) * HORN_PARTIALS[c]
    for (let c = 1; c <= 4; c++)
      sum += 0.45 * Math.sin(TAU * 138.6 * c * t + c * 2) * HORN_PARTIALS[c]
    out[i] = sum * env
  }
  biquadInPlace(out, 'lp', 520, 0.7, sr)
  return out
}

/** `gull_cry` — the original's `k8`. */
export function gullCry(sr: number, rng: Rng, variant: number): Float32Array {
  const out = alloc(sr, 1.4)
  const calls = variant ? 3 : 4
  let offset = 0.02
  for (let c = 0; c < calls; c++) {
    const dur = randRange(rng, 0.17, 0.26) * (variant ? 1.4 : 1)
    const len = Math.round(dur * sr)
    const start = Math.round(offset * sr)
    const base = (variant ? 1250 : 1550) * (1 - c * 0.04)
    let phase = 0
    for (let i = 0; i < len && start + i < out.length; i++) {
      const t = i / len
      const freq =
        base *
        (1 + 0.55 * Math.sin(Math.PI * Math.pow(t, 0.6)) - 0.25 * t)
      phase += (TAU * freq) / sr
      const vibrato = 1 + 0.3 * Math.sin((TAU * 63 * i) / sr)
      out[start + i] +=
        (Math.sin(phase) +
          0.6 * Math.sin(2 * phase + 0.5) +
          0.35 * Math.sin(3 * phase) +
          0.15 * Math.sin(4 * phase)) *
        vibrato *
        Math.pow(Math.sin(Math.PI * t), 0.7) *
        (1 - c * 0.14)
    }
    offset += dur + randRange(rng, 0.05, 0.12)
  }
  biquadInPlace(out, 'lp', 4200, 0.7, sr)
  return out
}

/** `halyard` — the original's `F8`. */
export function halyard(sr: number, rng: Rng, variant: number): Float32Array {
  const out = alloc(sr, 1.1)
  const pitch = variant ? 1.19 : 1
  let offset = 0.01
  const hits = variant ? 3 : 4
  for (let i = 0; i < hits; i++) {
    mixAt(
      out,
      modal(
        sr,
        0.5,
        [
          [2310 * pitch, randRange(rng, 0.06, 0.13), 1],
          [3740 * pitch, 0.07, 0.7],
          [5910 * pitch, 0.04, 0.5],
          [8130 * pitch, 0.025, 0.3],
          [1012 * pitch, 0.03, 0.3],
        ],
        rng
      ),
      offset,
      randRange(rng, 0.35, 1),
      sr
    )
    mixAt(out, filteredNoise(sr, rng, 0.004, 0.001, { hp: 3000 }), offset, 0.3, sr)
    offset += randRange(rng, 0.09, 0.26)
  }
  return out
}

/** `container_bang` — the original's `U8`. */
export function containerBang(sr: number, rng: Rng): Float32Array {
  const out = alloc(sr, 2.8)
  const hit = alloc(sr, 2.2)
  mixAt(
    hit,
    modal(
      sr,
      2.2,
      [
        [47, 0.7, 1],
        [77, 0.55, 0.9],
        [121, 0.4, 0.7],
        [163, 0.3, 0.5],
        [214, 0.22, 0.4],
        [330, 0.12, 0.25],
      ],
      rng
    ),
    0,
    0.5,
    sr
  )
  mixAt(hit, filteredNoise(sr, rng, 0.5, 0.11, { lp: 420 }), 0, 1, sr)
  mixAt(out, hit, 0, 1, sr)
  mixAt(out, hit, 0.36, 0.3, sr)
  mixAt(out, hit, 0.61, 0.12, sr)
  return out
}

/** `ui_click` — the original's `N8`. */
export function uiClick(sr: number, rng: Rng): Float32Array {
  const out = alloc(sr, 0.09)
  mixAt(
    out,
    modal(
      sr,
      0.08,
      [
        [1820, 0.009, 1],
        [2730, 0.007, 0.6],
        [640, 0.012, 0.5],
      ],
      rng
    ),
    0,
    1,
    sr
  )
  mixAt(out, filteredNoise(sr, rng, 0.004, 0.001, { hp: 2500 }), 0, 0.5, sr)
  return out
}

/** `ui_hover` — the original's `B8`. */
export function uiHover(sr: number, rng: Rng): Float32Array {
  const out = alloc(sr, 0.06)
  mixAt(
    out,
    modal(
      sr,
      0.05,
      [
        [3200, 0.008, 1],
        [4800, 0.005, 0.3],
      ],
      rng
    ),
    0,
    1,
    sr
  )
  return out
}

/** `gull_rotor` — the original's `_8`. */
export function* gullRotor(sr: number, rng: Rng): Generator<void, Float32Array, void> {
  const len = sr * 2
  const out = new Float32Array(len)
  const partials: Array<[number, number]> = [
    [184, 2.5],
    [207.5, 3.5],
    [233, 2],
    [258.5, 4.5],
  ]
  for (const [freq, lfo] of partials) {
    const f = quantizeFreq(freq, 2)
    const l = quantizeFreq(lfo, 2)
    const phase = rng() * TAU
    const lfoPhase = rng() * TAU
    for (let i = 0; i < len; i++) {
      const t = i / sr
      const g = TAU * f * t + phase
      out[i] +=
        (Math.sin(g) +
          0.5 * Math.sin(2 * g + 1) +
          0.3 * Math.sin(3 * g + 2) +
          0.16 * Math.sin(4 * g) +
          0.08 * Math.sin(6 * g)) *
        (0.72 + 0.28 * Math.sin(TAU * l * t + lfoPhase)) *
        0.25
    }
    yield
  }
  const air = loopNoise(
    sr,
    2,
    rng,
    (buf) => {
      biquadInPlace(buf, 'hp', 1100, 0.7, sr)
      biquadInPlace(buf, 'lp', 5200, 0.7, sr)
    },
    0.25
  )
  const lfo = quantizeFreq(46, 2)
  for (let i = 0; i < len; i++)
    out[i] += air[i] * (0.55 + 0.45 * Math.sin((TAU * lfo * i) / sr)) * 0.5
  return out
}

/** `hound_servo` — the original's `M8`. */
export function houndServo(sr: number, rng: Rng): Float32Array {
  const len = sr * 2
  const out = new Float32Array(len)
  for (let i = 0; i < len; i++) {
    const t = i / sr
    const wobble =
      1.1 * Math.sin(TAU * 0.5 * t) + 0.5 * Math.sin(TAU * 1.5 * t + 1)
    const phase = TAU * 310 * t + wobble
    const amp = 0.7 + 0.3 * Math.sin(TAU * 1.5 * t)
    let sample =
      (Math.sin(phase) +
        0.45 * Math.sin(2 * phase + wobble) +
        0.2 * Math.sin(4 * phase + 0.5)) *
      0.3 *
      amp
    const low = TAU * 62 * t
    sample +=
      (Math.sin(low) +
        0.5 * Math.sin(2 * low) +
        0.33 * Math.sin(3 * low) +
        0.2 * Math.sin(5 * low)) *
      0.28
    out[i] = sample
  }
  const hiss = loopNoise(
    sr,
    2,
    rng,
    (buf) => {
      biquadInPlace(buf, 'hp', 2800, 0.7, sr)
      biquadInPlace(buf, 'lp', 7000, 0.7, sr)
    },
    0.25
  )
  for (let i = 0; i < len; i++)
    out[i] += hiss[i] * 0.12 * (0.6 + 0.4 * Math.sin((TAU * 1.5 * i) / sr + 2))
  return out
}

/** `relay_hum` — the original's `w8`. */
export function relayHum(sr: number, rng: Rng): Float32Array {
  const len = sr * 2
  const out = new Float32Array(len)
  for (let i = 0; i < len; i++) {
    const t = i / sr
    const low = TAU * 50 * t
    out[i] =
      (Math.sin(low) * 0.5 +
        Math.sin(2 * low + 0.4) +
        0.5 * Math.sin(3 * low + 1) +
        0.3 * Math.sin(4 * low) +
        0.22 * Math.sin(6 * low + 2) +
        0.12 * Math.sin(10 * low)) *
        0.3 *
        (0.9 + 0.1 * Math.sin(TAU * 0.5 * t)) +
      Math.sin(TAU * 4100 * t) * 0.012 * (0.6 + 0.4 * Math.sin(TAU * 1 * t)) +
      Math.sin(TAU * 1250 * t + 0.6 * Math.sin(TAU * 2 * t)) * 0.02
  }
  const buzz = loopNoise(sr, 2, rng, (buf) => biquadInPlace(buf, 'bp', 2100, 1.2, sr), 0.25)
  for (let i = 0; i < len; i++)
    out[i] +=
      buzz[i] * 0.16 * Math.pow(0.5 + 0.5 * Math.sin((TAU * 100 * i) / sr), 3)
  return out
}

/** `rain` — the original's `O8`. */
export function* rain(sr: number, rng: Rng): Generator<void, Float32Array[], void> {
  const make = function* (seed: number): Generator<void, Float32Array, void> {
    const r = createRng(seed)
    const hiss = loopNoise(
      sr,
      6,
      r,
      (buf) => {
        biquadInPlace(buf, 'hp', 900, 0.6, sr)
        biquadInPlace(buf, 'lp', 8500, 0.6, sr)
      }
    )
    yield
    const body = loopNoise(sr, 6, r, (buf) => biquadInPlace(buf, 'bp', 420, 0.5, sr))
    const len = hiss.length
    const out = mixLayers(len, [hiss, 0.5], [body, 0.75])
    const drops = new Float32Array(len)
    for (let i = 0; i < 1020; i++) {
      let pos = Math.floor(r() * len)
      const grainLen = Math.round(randRange(r, 6e-4, 0.003) * sr)
      const amp = Math.pow(r(), 3) * 1.6 + 0.15
      for (let d = 0; d < grainLen; d++) {
        drops[pos] += (r() * 2 - 1) * amp * Math.exp((-5 * d) / grainLen)
        if (++pos >= len) pos = 0
      }
    }
    yield
    filterSweep(drops, 'hp', () => 2200, 0.7, sr, 2)
    yield
    for (let i = 0; i < 30; i++) {
      const freq = randRange(r, 700, 2100)
      mixWrap(
        drops,
        chirp(sr, randRange(r, 0.008, 0.02), freq, freq * 1.7),
        r() * 6,
        randRange(r, 0.08, 0.3),
        sr
      )
    }
    for (let i = 0; i < len; i++) out[i] += drops[i] * 0.55
    return out
  }
  return [
    yield* make(Math.floor(rng() * 1e9)),
    yield* make(Math.floor(rng() * 1e9)),
  ]
}

/** `rain_interior` — the original's `H8`. */
export function* rainInterior(
  sr: number,
  rng: Rng
): Generator<void, Float32Array[], void> {
  const make = function* (seed: number): Generator<void, Float32Array, void> {
    const r = createRng(seed)
    const hiss = loopNoise(
      sr,
      6,
      r,
      (buf) => {
        biquadInPlace(buf, 'lp', 1300, 0.6, sr)
        biquadInPlace(buf, 'hp', 110, 0.7, sr)
      }
    )
    const len = hiss.length
    const drops = new Float32Array(len)
    for (let i = 0; i < 1560; i++)
      drops[Math.floor(r() * len)] += (r() * 2 - 1) * (0.2 + Math.pow(r(), 4) * 3)
    const out = mixLayers(len, [hiss, 0.8])
    const bands: Array<[number, number, number]> = [
      [1820, 14, 1],
      [2740, 16, 0.8],
      [4150, 18, 0.6],
      [6200, 14, 0.35],
      [940, 8, 0.7],
    ]
    for (const [freq, q, gain] of bands) {
      const band = Float32Array.from(drops)
      filterSweep(band, 'bp', () => freq, q, sr, 2)
      for (let i = 0; i < len; i++) out[i] += band[i] * gain * 5
      yield
    }
    for (let i = 0; i < 4; i++) {
      const freq = randRange(r, 900, 1600)
      mixWrap(out, chirp(sr, 0.014, freq, freq * 1.8), r() * 6, 0.25, sr)
    }
    return out
  }
  return [
    yield* make(Math.floor(rng() * 1e9)),
    yield* make(Math.floor(rng() * 1e9)),
  ]
}

/** `wind` — the original's `V8`. */
export function wind(sr: number, rng: Rng): Float32Array {
  const low = noise(sr, 8.5, rng)
  const high = Float32Array.from(low)
  filterSweep(
    low,
    'bp',
    (t) => {
      const a = t * 8.5
      return (
        380 +
        190 * Math.sin((TAU * a) / 8) +
        90 * Math.sin((TAU * a) / 2.667 + 1)
      )
    },
    1.3,
    sr
  )
  filterSweep(
    high,
    'bp',
    (t) => {
      const a = t * 8.5
      return 1350 + 260 * Math.sin((TAU * a) / 4 + 2)
    },
    9,
    sr
  )
  for (let i = 0; i < low.length; i++) {
    const t = i / sr
    low[i] =
      low[i] * (0.7 + 0.3 * Math.sin((TAU * t) / 8 + 0.5)) +
      high[i] * 0.22 * Math.pow(0.5 + 0.5 * Math.sin((TAU * t) / 4 + 1), 2)
  }
  return crossfadeLoop(low, sr * 8, true)
}

/** `sea` — the original's `W8`. */
export function* sea(sr: number, rng: Rng): Generator<void, Float32Array, void> {
  const low = noise(sr, 8.5, rng)
  const foam = noise(sr, 8 + 0.5, rng)
  const wash = noise(sr, 8 + 0.5, rng)
  yield
  biquadInPlace(low, 'lp', 1100, 0.6, sr)
  biquadInPlace(low, 'hp', 70, 0.7, sr)
  biquadInPlace(foam, 'hp', 2400, 0.7, sr)
  biquadInPlace(wash, 'bp', 520, 1.2, sr)
  yield
  for (let i = 0; i < low.length; i++) {
    const t = i / sr
    const c = (t % 4) / 4
    const swell = Math.pow(0.5 - 0.5 * Math.cos(TAU * c), 1.5)
    const crash = Math.exp(-Math.pow((c - 0.5) / 0.05, 2))
    const hiss = Math.exp(-Math.pow((c - 0.68) / 0.16, 2))
    const p = 0.5 - 0.5 * Math.cos((TAU * ((t + 1.3) % 2.667)) / 2.667)
    low[i] =
      low[i] * (0.3 + 0.7 * swell + 0.25 * p) +
      wash[i] * crash * 1.8 +
      foam[i] * hiss * 0.35
  }
  return crossfadeLoop(low, sr * 8, true)
}
