/**
 * Tiny synthesised sound effects — no audio files, nothing to download or ship.
 */
export class Sfx {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private noise: AudioBuffer | null = null
  muted = false

  private ensure(): AudioContext | null {
    if (this.muted) return null
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext()
      } catch {
        return null
      }
      this.master = this.ctx.createGain()
      this.master.gain.value = 0.35
      this.master.connect(this.ctx.destination)

      const len = this.ctx.sampleRate
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate)
      const data = this.noise.getChannelData(0)
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume()
    return this.ctx
  }

  /** Call from a user gesture so the browser lets audio start. */
  unlock(): void {
    this.ensure()
  }

  private tone(freq: number, endFreq: number, duration: number, type: OscillatorType, gain: number, delay = 0): void {
    const ctx = this.ensure()
    if (!ctx || !this.master) return
    const t = ctx.currentTime + delay
    const osc = ctx.createOscillator()
    const g = ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(freq, t)
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t + duration)
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(gain, t + 0.01)
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration)
    osc.connect(g).connect(this.master)
    osc.start(t)
    osc.stop(t + duration + 0.02)
  }

  private hiss(duration: number, freq: number, endFreq: number, gain: number, q = 1): void {
    const ctx = this.ensure()
    if (!ctx || !this.master || !this.noise) return
    const t = ctx.currentTime
    const src = ctx.createBufferSource()
    src.buffer = this.noise
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.Q.value = q
    filter.frequency.setValueAtTime(freq, t)
    filter.frequency.exponentialRampToValueAtTime(endFreq, t + duration)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(gain, t + duration * 0.3)
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration)
    src.connect(filter).connect(g).connect(this.master)
    src.start(t, Math.random() * 0.5)
    src.stop(t + duration)
  }

  orb(combo: number): void {
    const f = 660 * Math.pow(2, Math.min(combo - 1, 12) / 12 * 2)
    this.tone(f, f * 1.5, 0.18, 'sine', 0.35)
    this.tone(f * 2, f * 3, 0.12, 'triangle', 0.1, 0.03)
  }

  comboLost(): void {
    this.tone(440, 220, 0.25, 'triangle', 0.12)
  }

  gustWarn(): void {
    this.hiss(0.9, 300, 1400, 0.25, 0.8)
  }

  gust(): void {
    this.hiss(0.8, 1400, 400, 0.5, 0.6)
  }

  meteorWarn(warn: number): void {
    this.tone(120, 900, warn, 'sawtooth', 0.06)
  }

  impact(strength: number): void {
    const g = Math.min(1, 0.5 + strength * 0.08)
    this.tone(90, 30, 0.6, 'sine', g)
    this.hiss(0.45, 2000, 120, g * 0.8, 0.4)
  }

  bump(speed: number): void {
    this.tone(180, 90, 0.12, 'square', Math.min(0.2, speed * 0.05))
  }

  crumbleWarn(): void {
    this.hiss(0.5, 3000, 2500, 0.12, 4)
  }

  crumble(): void {
    this.hiss(0.9, 900, 100, 0.5, 0.5)
    this.tone(70, 40, 0.5, 'sine', 0.4)
  }

  levelUp(): void {
    const notes = [523, 659, 784, 1047]
    notes.forEach((f, i) => this.tone(f, f, 0.22, 'triangle', 0.18, i * 0.07))
  }

  fall(): void {
    this.tone(500, 80, 0.7, 'triangle', 0.25)
  }

  land(): void {
    this.tone(140, 60, 0.2, 'sine', 0.35)
  }

  dispose(): void {
    void this.ctx?.close()
    this.ctx = null
  }
}
