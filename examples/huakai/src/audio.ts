/**
 * 花开富贵 — procedural sound effects (WebAudio, no samples).
 *
 * Every cue is a short oscillator / filtered-noise gesture: a wooden step, a
 * pot lift, a pot drop, a four-note bloom arpeggio, a win fanfare, an undo
 * blip, a tap and a bump.
 */

export type SoundName = 'step' | 'lift' | 'drop' | 'bloom' | 'win' | 'undo' | 'tap' | 'bump'

export class GameAudio {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private noise: AudioBuffer | null = null
  private active = new Set<AudioScheduledSourceNode>()
  private enabled = true
  private stepFlip = 0

  /** Create / resume the context on the first user gesture. */
  unlock(): void {
    if (!this.enabled) return
    const Ctor =
      (globalThis as unknown as { AudioContext?: typeof AudioContext }).AudioContext ??
      (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return
    try {
      if (!this.ctx || this.ctx.state === 'closed') {
        this.ctx = new Ctor()
        this.master = this.ctx.createGain()
        this.master.gain.value = 0.46
        this.master.connect(this.ctx.destination)
        const len = Math.ceil(this.ctx.sampleRate * 0.25)
        this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate)
        const data = this.noise.getChannelData(0)
        for (let i = 0; i < len; i++) data[i] = 2 * Math.random() - 1
      }
      if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {})
    } catch {
      this.ctx = null
    }
  }

  setEnabled(on: boolean): void {
    this.enabled = on
    if (!this.master || !this.ctx) return
    const t = this.ctx.currentTime
    this.master.gain.cancelScheduledValues(t)
    this.master.gain.setTargetAtTime(on ? 0.46 : 0, t, 0.01)
    if (!on) {
      for (const src of this.active) src.stop(t + 0.04)
    }
  }

  play(name: SoundName): void {
    if (!this.enabled || !this.ctx || this.ctx.state === 'closed' || this.active.size >= 48) return
    const ctx = this.ctx
    const t0 = ctx.currentTime + 0.004

    const envelope = (
      node: AudioNode,
      start: number,
      dur: number,
      peak: number,
      chain?: AudioNode
    ): void => {
      const gain = ctx.createGain()
      gain.gain.setValueAtTime(0, start)
      gain.gain.linearRampToValueAtTime(peak, start + 0.006)
      gain.gain.exponentialRampToValueAtTime(1e-4, start + dur)
      if (chain) node.connect(chain).connect(gain)
      else node.connect(gain)
      gain.connect(this.master!)
      this.active.add(node as AudioScheduledSourceNode)
      ;(node as AudioScheduledSourceNode).onended = () => {
        this.active.delete(node as AudioScheduledSourceNode)
        node.disconnect()
        chain?.disconnect()
        gain.disconnect()
      }
      ;(node as AudioScheduledSourceNode).start(start)
      ;(node as AudioScheduledSourceNode).stop(start + dur + 0.01)
    }

    const tone = (
      offset: number,
      freq: number,
      dur: number,
      peak: number,
      endFreq = freq,
      type: OscillatorType = 'sine'
    ): void => {
      const osc = ctx.createOscillator()
      osc.type = type
      osc.frequency.setValueAtTime(freq, t0 + offset)
      if (endFreq !== freq) osc.frequency.exponentialRampToValueAtTime(endFreq, t0 + offset + dur * 0.6)
      envelope(osc, t0 + offset, dur, peak)
    }

    const noiseHit = (offset: number, freq: number, dur: number, peak: number): void => {
      const src = ctx.createBufferSource()
      src.buffer = this.noise
      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.value = freq
      filter.Q.value = 0.85
      envelope(src, t0 + offset, dur, peak, filter)
    }

    const bell = (offset: number, freq: number, peak: number): void => {
      tone(offset, freq, 0.58, peak)
      tone(offset + 0.002, freq * 2.013, 0.23, peak * 0.25)
      tone(offset, freq * 3.06, 0.12, peak * 0.08)
    }

    switch (name) {
      case 'step':
        tone(0, ++this.stepFlip % 2 ? 184 : 165, 0.093, 0.116, 91)
        noiseHit(0.006, 740 + Math.random() * 180, 0.104, 0.087)
        break
      case 'lift':
        noiseHit(0, 1060, 0.18, 0.105)
        tone(0.023, 251, 0.147, 0.109, 344)
        tone(0.082, 488, 0.138, 0.052, 605)
        break
      case 'drop':
        tone(0, 195, 0.163, 0.213, 79)
        tone(0.004, 705, 0.13, 0.071, 664)
        tone(0.006, 1237, 0.082, 0.027)
        noiseHit(0.003, 420, 0.112, 0.147)
        break
      case 'bloom':
        ;[587.33, 739.99, 880, 1174.66].forEach((f, i) => bell(i * 0.088, f, 0.137 - 0.014 * i))
        break
      case 'win':
        ;[440, 587.33, 659.25, 739.99, 880, 1174.66].forEach((f, i) => bell(i * 0.106, f, 0.146))
        tone(0.508, 293.66, 0.94, 0.137)
        tone(0.513, 440, 0.87, 0.074)
        noiseHit(0.515, 3100, 0.23, 0.056)
        break
      case 'undo':
        tone(0, 660, 0.126, 0.118, 588)
        tone(0.067, 440, 0.142, 0.093)
        break
      case 'tap':
        tone(0, 659, 0.09, 0.089, 736)
        break
      case 'bump':
        tone(0, 176, 0.134, 0.124, 113, 'triangle')
        noiseHit(0.002, 535, 0.076, 0.073)
        break
    }
  }

  dispose(): void {
    this.setEnabled(false)
    void this.ctx?.close().catch(() => {})
    this.ctx = null
    this.master = null
    this.noise = null
    this.active.clear()
  }
}
