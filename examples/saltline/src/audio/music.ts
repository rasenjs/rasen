/**
 * Procedural music and impulse responses — port of the original Saltline
 * `src/audio/music.js`.
 *
 * The music is five looping layers (drone, ostinato, percussion, brass, motif)
 * plus the objective / completion / death stingers and the two convolution
 * impulse responses (`ir_outdoor`, `ir_shed`).
 */

import {
  TAU,
  alloc,
  applyEnvelope,
  biquadCoeffs,
  biquadInPlace,
  createRng,
  decayEnv,
  expSweep,
  fadeEdges,
  filterSweep,
  filteredNoise,
  midiToHz,
  mixAt,
  mixLayers,
  mixWrap,
  modal,
  noise,
  randRange,
  saturate,
  sineSweep,
  type Partial,
  type Rng,
} from './synthesis.ts'

/** Tempo, bar length and sample rate of the looped music layers. */
export const MUSIC_TIMING = {
  bpm: 100,
  bar: 2.4,
  loopBars: 8,
  sr: 32000,
}

interface Chord {
  root: number
  tones: number[]
  base: number
}

const CHORDS: Chord[] = [
  { root: 38, tones: [0, 3, 7, 12, 10], base: 50 },
  { root: 34, tones: [0, 4, 7, 12, 11], base: 46 },
  { root: 31, tones: [0, 3, 7, 12, 10], base: 43 },
  { root: 33, tones: [0, 5, 7, 12, 10], base: 45 },
]

/** Detuned saw drone voice — the original's `Jb`. */
function droneVoice(
  sr: number,
  freq: number,
  attackTime: number,
  attackTau: number,
  releaseTime: number,
  detune: number,
  rng: Rng
): Float32Array {
  const len = Math.round((attackTime + releaseTime) * sr)
  const out = new Float32Array(len)
  const phases = [rng(), rng(), rng()]
  const ratios = [1 - detune, 1, 1 + detune * 1.1]
  for (let i = 0; i < len; i++) {
    const t = i / sr
    let sum = 0
    for (let v = 0; v < 3; v++) {
      phases[v] += (freq * ratios[v]) / sr
      phases[v] -= Math.floor(phases[v])
      sum += 2 * phases[v] - 1
    }
    const env =
      t < attackTime
        ? 1 - Math.exp(-t / attackTau)
        : (1 - Math.exp(-attackTime / attackTau)) *
          Math.exp(-(t - attackTime) / (releaseTime * 0.3))
    out[i] = sum * env * 0.33
  }
  return fadeEdges(out, sr, 0, 0.1)
}

/** `music_drone` — the original's `G8`. */
export function* musicDrone(
  sr: number,
  rng: Rng
): Generator<void, Float32Array[], void> {
  const loopSeconds = MUSIC_TIMING.bar * 8
  const len = Math.round(loopSeconds * sr)
  const make = function* (seed: number): Generator<void, Float32Array, void> {
    const r = createRng(seed)
    const out = new Float32Array(len)
    for (let a = 0; a < 4; a++) {
      const chord = CHORDS[a]
      const start = a * 4.8
      const voices: Array<[number, number]> = [
        [0, 1],
        [7, 0.6],
        [12, 0.5],
        [chord.tones[1] + 12, 0.28],
      ]
      for (const [offset, gain] of voices) {
        mixWrap(
          out,
          droneVoice(sr, midiToHz(chord.root + offset), 4.6, 1.3, 1.8, 0.0035, r),
          start - 0.5,
          gain * 0.3,
          sr
        )
        yield
      }
    }
    mixWrap(
      out,
      droneVoice(sr, midiToHz(26), loopSeconds - 0.2, 2.5, 0.2, 0.002, r),
      0.1,
      0.16,
      sr
    )
    yield
    filterSweep(
      out,
      'lp',
      (t) =>
        560 + 300 * Math.sin(TAU * t * 2) + 120 * Math.sin(TAU * t * 5 + 1),
      0.9,
      sr,
      2
    )
    yield
    return out
  }
  return [
    yield* make(Math.floor(rng() * 1e9)),
    yield* make(Math.floor(rng() * 1e9)),
  ]
}

/** Plucked string voice — the original's `n_`. */
function pluck(sr: number, freq: number, brightness: number): Float32Array {
  const len = Math.round(0.42 * sr)
  const out = new Float32Array(len)
  let phase = 0
  let sub = 0
  let lp1 = 0
  let lp2 = 0
  let coeff = 0
  for (let i = 0; i < len; i++) {
    const t = i / sr
    phase += freq / sr
    phase -= Math.floor(phase)
    sub += (freq * 0.5) / sr
    sub -= Math.floor(sub)
    const saw = 2 * phase - 1 + 0.4 * (sub < 0.5 ? 1 : -1)
    if ((i & 15) === 0)
      coeff = 1 - Math.exp((-TAU * (300 + 2600 * brightness * Math.exp(-t / 0.06))) / sr)
    lp1 += (saw - lp1) * coeff
    lp2 += (lp1 - lp2) * coeff
    out[i] = lp2 * Math.exp(-t / 0.1) * Math.min(1, i / 40)
  }
  return fadeEdges(out, sr, 0, 0.03)
}

/** `music_ost` — the original's `q8`. */
export function* musicOst(sr: number): Generator<void, Float32Array, void> {
  const loopSeconds = MUSIC_TIMING.bar * 8
  const out = new Float32Array(Math.round(loopSeconds * sr))
  const pattern = [0, 0, 2, 0, 1, 0, 2, 0, 3, 0, 2, 0, 1, 0, 4, 2]
  const accents = [
    1, 0.45, 0.7, 0.45, 0.85, 0.45, 0.7, 0.5, 1, 0.45, 0.7, 0.45, 0.85, 0.5,
    0.8, 0.6,
  ]
  for (let step = 0; step < 128; step++) {
    const chord = CHORDS[(step >> 5) & 3]
    const idx = step & 15
    const note = pluck(
      sr,
      midiToHz(chord.base + chord.tones[pattern[idx]]),
      accents[idx]
    )
    mixWrap(out, note, step * 0.15, 0.5 * (0.5 + 0.5 * accents[idx]), sr)
    mixWrap(out, note, step * 0.15 + 0.45, 0.14, sr)
    if ((step & 7) === 7) yield
  }
  return out
}

/** `music_perc` — the original's `X8`. */
export function* musicPerc(
  sr: number,
  rng: Rng
): Generator<void, Float32Array, void> {
  const loopSeconds = MUSIC_TIMING.bar * 4
  const out = new Float32Array(Math.round(loopSeconds * sr))
  const kick = (): Float32Array =>
    mixLayers(
      Math.round(0.9 * sr),
      [sineSweep(sr, 0.9, 74, 34, 0.07, 0.24, 0.002), 1],
      [filteredNoise(sr, rng, 0.4, 0.07, { lp: 240 }), 1.2],
      [filteredNoise(sr, rng, 0.05, 0.008, { bp: 1400, q: 0.8 }), 0.25]
    )
  const tom = (freq: number): Float32Array =>
    mixLayers(
      Math.round(0.5 * sr),
      [sineSweep(sr, 0.5, freq, freq * 0.55, 0.05, 0.12, 0.002), 1],
      [filteredNoise(sr, rng, 0.1, 0.02, { lp: 600 }), 0.5]
    )
  const hat = (accent: number): Float32Array =>
    filteredNoise(sr, rng, 0.06, 0.008 + accent * 0.01, { hp: 6500 })
  for (let bar = 0; bar < 4; bar++) {
    const start = bar * 2.4
    mixWrap(out, kick(), start, 1, sr)
    mixWrap(out, tom(104), start + 1.5, 0.55, sr)
    if (bar % 2 === 1) mixWrap(out, kick(), start + 2.1, 0.6, sr)
    for (let c = 0; c < 16; c++)
      mixWrap(
        out,
        hat(c % 4 === 2 ? 1 : 0),
        start + c * 0.15,
        c % 4 === 2 ? 0.34 : c % 2 ? 0.11 : 0.2,
        sr
      )
    yield
  }
  const fill: Array<[number, number]> = [
    [12, 120],
    [13, 104],
    [14, 88],
    [15, 74],
  ]
  for (const [step, freq] of fill)
    mixWrap(out, tom(freq), 7.2 + step * 0.15, 0.6, sr)
  return saturate(out, 1.3)
}

/** Detuned saw brass voice — the original's `$c`. */
function brassVoice(sr: number, freq: number, seconds: number): Float32Array {
  const len = Math.round(seconds * sr)
  const out = new Float32Array(len)
  let phase = 0
  let phase2 = 0
  let lp1 = 0
  let lp2 = 0
  let coeffs: [number, number, number, number, number] | null = null
  for (let i = 0; i < len; i++) {
    const t = i / sr
    const f = i / len
    const env = Math.pow(Math.sin(Math.PI * Math.pow(f, 0.8)), 1.5)
    const vibrato = 1 + 0.004 * Math.sin(TAU * 5.1 * t) * Math.min(1, t)
    phase += (freq * vibrato) / sr
    phase -= Math.floor(phase)
    phase2 += (freq * 1.004 * vibrato) / sr
    phase2 -= Math.floor(phase2)
    if ((i & 31) === 0)
      coeffs = biquadCoeffs('lp', 240 + 1700 * env * env, 1.1, sr)
    const saw = 2 * phase - 1 + (2 * phase2 - 1)
    const y = coeffs![0] * saw + lp1
    lp1 = coeffs![1] * saw - coeffs![3] * y + lp2
    lp2 = coeffs![2] * saw - coeffs![4] * y
    out[i] = y * env * 0.5
  }
  return out
}

/** `music_brass` — the original's `Y8`. */
export function* musicBrass(sr: number): Generator<void, Float32Array, void> {
  const loopSeconds = MUSIC_TIMING.bar * 8
  const out = new Float32Array(Math.round(loopSeconds * sr))
  for (let n = 0; n < 4; n++) {
    const chord = CHORDS[n]
    const voices: Array<[number, number]> = [
      [12, 1],
      [19, 0.7],
      [24 + chord.tones[1], 0.5],
      [24, 0.4],
    ]
    for (const [offset, gain] of voices) {
      mixWrap(
        out,
        brassVoice(sr, midiToHz(chord.root + offset), 4.7),
        n * 4.8 + 0.05,
        gain * 0.3,
        sr
      )
      yield
    }
  }
  return out
}

/** Bell-like motif voice — the original's `Pf`. */
function motifVoice(sr: number, freq: number, seconds: number): Float32Array {
  const partials: Partial[] = [
    [freq, seconds * 0.3, 1],
    [freq * 2.003, seconds * 0.18, 0.4],
    [freq * 3.01, seconds * 0.1, 0.18],
    [freq * 4.2, seconds * 0.05, 0.1],
    [freq * 0.5, seconds * 0.3, 0.25],
  ]
  const out = modal(sr, seconds, partials)
  const attack = Math.round(0.006 * sr)
  for (let i = 0; i < attack; i++) out[i] *= i / attack
  return fadeEdges(out, sr, 0, 0.2)
}

/** `music_motif` — the original's `$8`. */
export function* musicMotif(sr: number): Generator<void, Float32Array, void> {
  const loopSeconds = MUSIC_TIMING.bar * 8
  const out = new Float32Array(Math.round(loopSeconds * sr))
  const note = (start: number, midi: number, gain: number): void => {
    const voice = motifVoice(sr, midiToHz(midi), 3.2)
    mixWrap(out, voice, start, gain, sr)
    mixWrap(out, voice, start + 0.45, gain * 0.28, sr)
    mixWrap(out, voice, start + 0.9, gain * 0.1, sr)
  }
  const phraseA: Array<[number, number]> = [
    [0, 62],
    [0.9, 69],
    [1.8, 70],
    [3, 65],
  ]
  for (const [start, midi] of phraseA) {
    note(start, midi, 0.5)
    yield
  }
  const phraseB: Array<[number, number]> = [
    [0, 62],
    [0.9, 69],
    [1.8, 72],
    [3, 67],
  ]
  for (const [start, midi] of phraseB) {
    note(9.6 + start, midi, 0.42)
    yield
  }
  return out
}

/** `objective` — the original's `Z8`. */
export function* objective(sr: number): Generator<void, Float32Array, void> {
  const out = alloc(sr, 2.8)
  ;[57, 62, 65, 69].forEach((midi, n) => {
    mixAt(out, motifVoice(sr, midiToHz(midi), 1.6), n * 0.15, 0.45 + n * 0.08, sr)
    mixAt(out, pluck(sr, midiToHz(midi), 1), n * 0.15, 0.3, sr)
  })
  mixAt(out, sineSweep(sr, 0.8, 73.4, 36.7, 0.1, 0.25, 0.002), 0.45, 0.7, sr)
  for (const midi of [50, 57, 62, 64]) {
    mixAt(out, brassVoice(sr, midiToHz(midi), 2.2), 0.45, 0.14, sr)
    yield
  }
  return out
}

/** `objective_all` — the original's `j8`. */
export function* objectiveAll(sr: number): Generator<void, Float32Array, void> {
  const out = alloc(sr, 4.2)
  mixAt(out, sineSweep(sr, 1, 73.4, 36.7, 0.1, 0.3, 0.002), 0, 0.9, sr)
  mixAt(out, sineSweep(sr, 1, 73.4, 36.7, 0.1, 0.3, 0.002), 0.6, 0.7, sr)
  for (const midi of [50, 57, 62, 65]) {
    mixAt(out, brassVoice(sr, midiToHz(midi), 1.5), 0, 0.16, sr)
    yield
  }
  for (const midi of [48, 55, 60, 64]) {
    mixAt(out, brassVoice(sr, midiToHz(midi), 1.4), 0.6, 0.16, sr)
    yield
  }
  for (const midi of [50, 57, 62, 65, 69]) {
    mixAt(out, brassVoice(sr, midiToHz(midi), 2.9), 1.2, 0.17, sr)
    yield
  }
  ;[62, 65, 69, 74].forEach((midi, n) =>
    mixAt(out, motifVoice(sr, midiToHz(midi), 2), 1.2 + n * 0.15, 0.4, sr)
  )
  return out
}

/** `complete` — the original's `J8`. */
export function* complete(sr: number): Generator<void, Float32Array, void> {
  const out = alloc(sr, 6)
  mixAt(out, sineSweep(sr, 1.4, 73.4, 36.7, 0.15, 0.4, 0.003), 0, 0.9, sr)
  const chords: Array<[number, number]> = [
    [38, 1],
    [50, 0.8],
    [57, 0.7],
    [62, 0.7],
    [66, 0.7],
    [69, 0.5],
  ]
  for (const [midi, gain] of chords) {
    mixAt(out, brassVoice(sr, midiToHz(midi), 5.6), 0, 0.14 * gain, sr)
    yield
  }
  ;[62, 66, 69, 74, 78, 81].forEach((midi, n) => {
    mixAt(out, motifVoice(sr, midiToHz(midi), 3), 0.3 + n * 0.3, 0.42, sr)
    mixAt(out, motifVoice(sr, midiToHz(midi), 3), 0.75 + n * 0.3, 0.12, sr)
  })
  return out
}

/** `death` — the original's `K8`. */
export function death(sr: number, rng: Rng): Float32Array {
  const out = alloc(sr, 3.8)
  const len = out.length
  const phases = [0, 0, 0]
  const freqs = [73.42, 110, 146.83]
  for (let i = 0; i < len; i++) {
    const t = i / sr
    const bend = Math.pow(2, -1.1 * Math.pow(t / 3.8, 0.7))
    let sum = 0
    freqs.forEach((freq, u) => {
      phases[u] += (freq * bend * (1 + u * 0.002)) / sr
      phases[u] -= Math.floor(phases[u])
      sum += (2 * phases[u] - 1) * (u === 1 ? 0.6 : 1)
    })
    out[i] = sum * 0.3 * Math.pow(1 - t / 3.8, 1.3) * (1 - Math.exp(-t / 0.01))
  }
  filterSweep(out, 'lp', expSweep(1500, 110, 0.7), 1.2, sr)
  mixAt(out, sineSweep(sr, 1.2, 82, 30, 0.12, 0.35, 0.002), 0, 1, sr)
  mixAt(out, filteredNoise(sr, rng, 0.3, 0.06, { lp: 300 }), 0, 0.8, sr)
  return out
}

/** `ir_outdoor` — the original's `Q8`. */
export function irOutdoor(sr: number, rng: Rng): Float32Array[] {
  const make = (seed: number, variant: number): Float32Array => {
    const r = createRng(seed)
    const out = alloc(sr, 1.4)
    const taps: Array<[number, number]> = [
      [0.062, 0.55],
      [0.089, 0.42],
      [0.118, 0.36],
      [0.151, 0.26],
      [0.178, 0.2],
      [0.243, 0.1],
    ]
    for (const [t, gain] of taps)
      mixAt(
        out,
        filteredNoise(sr, r, 0.01, 0.0018, { hp: 700, lp: 5500 }),
        t * (variant ? 1.07 : 0.96) + randRange(r, 0, 0.006),
        gain * randRange(r, 0.6, 1.15),
        sr
      )
    const tail = noise(sr, 1.3, r)
    biquadInPlace(tail, 'hp', 300, 0.7, sr)
    filterSweep(tail, 'lp', expSweep(6000, 900, 0.6), 0.7, sr)
    mixAt(out, applyEnvelope(tail, sr, decayEnv(0.27, 0.04)), 0.04, 0.045, sr)
    return out
  }
  return [
    make(Math.floor(rng() * 1e9), 0),
    make(Math.floor(rng() * 1e9), 1),
  ]
}

/** `ir_shed` — the original's `eC`. */
export function irShed(sr: number, rng: Rng): Float32Array[] {
  const make = (seed: number, variant: number): Float32Array => {
    const r = createRng(seed)
    const out = alloc(sr, 2.2)
    const early = noise(sr, 2.18, r)
    filterSweep(early, 'lp', expSweep(5200, 650, 0.5), 0.7, sr)
    mixAt(out, applyEnvelope(early, sr, decayEnv(0.33, 0.006)), 0.012, 0.3, sr)
    const low = noise(sr, 2.1, r)
    biquadInPlace(low, 'lp', 260, 0.7, sr)
    mixAt(out, applyEnvelope(low, sr, decayEnv(0.4, 0.01)), 0.012, 0.5, sr)
    const taps: Array<[number, number]> = [
      [0.018, 0.7],
      [0.031, 0.55],
      [0.047, 0.45],
      [0.093, 0.3],
      [0.139, 0.2],
    ]
    for (const [t, gain] of taps)
      mixAt(
        out,
        filteredNoise(sr, r, 0.008, 0.0015, { lp: 4500 }),
        t * (variant ? 1.09 : 0.95),
        gain,
        sr
      )
    return out
  }
  return [
    make(Math.floor(rng() * 1e9), 0),
    make(Math.floor(rng() * 1e9), 1),
  ]
}
