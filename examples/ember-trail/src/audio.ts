/**
 * Audio — the original's Web Audio score, ported to a small class.
 *
 * A pentatonic loop on the audio clock plus three synthesized effects. The
 * scheduler runs on a 55 ms timer and looks 125 ms ahead, which is the same
 * lookahead the original uses.
 */

type EffectName = 'fire' | 'step' | 'crash'

const NOTES = [
  0, 7, 12, 14, 15, 14, 12, 7, 5, 7, 12, 7, 10, 7, 5, 3,
  0, 7, 12, 15, 19, 15, 14, 12, 10, 7, 5, 3, 7, 5, 3, 0,
]

export class EmberAudio {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private bed: GainNode | null = null
  private next = 0
  private beat = 0
  private muted = false
  private playing = true
  private timer: number | null = null

  constructor(private readonly onChange: (audible: boolean) => void) {}

  get audible(): boolean {
    return this.ctx?.state === 'running' && !this.muted
  }

  private display(): void {
    this.onChange(this.audible)
  }

  private tone(
    from: number,
    to: number,
    length: number,
    amp: number,
    type: OscillatorType = 'sine',
    at?: number,
    bus?: AudioNode,
  ): void {
    const ctx = this.ctx
    if (!ctx || !this.master) return
    const start = at ?? ctx.currentTime
    const osc = ctx.createOscillator()
    const env = ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(from, start)
    osc.frequency.exponentialRampToValueAtTime(to, start + length)
    env.gain.setValueAtTime(0.0001, start)
    env.gain.linearRampToValueAtTime(amp, start + 0.006)
    env.gain.exponentialRampToValueAtTime(0.0001, start + length)
    osc.connect(env).connect(bus ?? this.master)
    osc.start(start)
    osc.stop(start + length + 0.01)
  }

  private schedule(): void {
    const ctx = this.ctx
    if (!ctx || !this.playing || this.muted || ctx.state !== 'running') return
    if (this.next < ctx.currentTime) this.next = ctx.currentTime + 0.01
    while (this.next < ctx.currentTime + 0.125) {
      const f = 220 * 2 ** (NOTES[this.beat % 32] / 12)
      if (this.beat % 8 !== 7) this.tone(f, f, 0.42, 0.088, 'triangle', this.next, this.bed ?? undefined)
      if (this.beat % 4 === 0) {
        this.tone(145, 42, 0.28, 0.24, 'sine', this.next, this.bed ?? undefined)
        const bass = [110, 82.41, 73.42, 98][Math.floor(this.beat / 8) % 4]
        this.tone(bass, bass, 1.22, 0.145, 'sine', this.next, this.bed ?? undefined)
      }
      if (this.beat % 4 === 2) this.tone(790, 310, 0.09, 0.059, 'triangle', this.next, this.bed ?? undefined)
      this.next += 0.232
      this.beat++
    }
  }

  unlock(): void {
    if (this.muted) return
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctor) return
      const ctx = new Ctor()
      const master = ctx.createGain()
      const bed = ctx.createGain()
      bed.connect(master).connect(ctx.destination)
      bed.gain.value = this.playing ? 1 : 0
      this.ctx = ctx
      this.master = master
      this.bed = bed
      ctx.onstatechange = () => this.display()
      this.timer = window.setInterval(() => this.schedule(), 55)
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().then(() => this.display()).catch(() => this.display())
    }
    this.display()
  }

  toggle(): void {
    this.muted = !(this.ctx?.state === 'running' && !this.muted)
    if (!this.muted) this.unlock()
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 1, this.ctx.currentTime, 0.012)
    }
    if (this.ctx && !this.muted) this.tone(660, 880, 0.24, 0.12)
    this.display()
  }

  music(active: boolean, reset = false): void {
    this.playing = active
    if (reset) {
      this.beat = 0
      this.next = 0
    }
    if (this.ctx && this.bed) {
      this.bed.gain.setTargetAtTime(active ? 1 : 0, this.ctx.currentTime, 0.015)
    }
    this.schedule()
  }

  effect(name: EffectName): void {
    const ctx = this.ctx
    if (!ctx || this.muted) return
    if (name === 'fire') {
      this.tone(560, 85, 0.52, 0.15, 'sawtooth')
      this.tone(235, 55, 0.64, 0.21, 'triangle')
    }
    if (name === 'step') this.tone(165, 55, 0.095, 0.09, 'triangle')
    if (name === 'crash') {
      this.tone(190, 32, 0.46, 0.46, 'triangle')
      this.tone(78, 28, 0.75, 0.36)
      ;[440, 330, 220, 110].forEach((f, i) => this.tone(f, f * 0.86, 0.52, 0.16, 'triangle', ctx.currentTime + 0.1 + i * 0.135))
    }
  }

  dispose(): void {
    if (this.timer !== null) window.clearInterval(this.timer)
    this.timer = null
    this.ctx?.close()
    this.ctx = null
  }
}
