/**
 * Sound is switched off for now. While false, no AudioContext is ever created,
 * so the game makes no sound at all, and the mute button and M key are hidden.
 * Set to true to bring every effect back.
 */
export const SOUND_ENABLED = false

/**
 * Tiny synthesised sound effects — no audio files, nothing to download or ship.
 */
export class Sfx {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private noise: AudioBuffer | null = null
  muted = false

  private ensure(): AudioContext | null {
    if (!SOUND_ENABLED || this.muted) return null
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

  /** Coin pickup: a bright two-note chime; every fifth coin rings a fifth higher. */
  coin(count: number, bonus = false): void {
    const f = (bonus ? 1320 : 988) * (count % 5 === 0 ? 1.5 : 1)
    this.tone(f, f, 0.09, 'square', bonus ? 0.06 : 0.1)
    this.tone(f * 1.335, f * 1.335, bonus ? 0.18 : 0.32, 'square', bonus ? 0.06 : 0.1, 0.07)
    this.tone(f * 2.67, f * 2.67, 0.25, 'sine', 0.08, 0.07)
  }

  coinSpawn(kind: 'drop' | 'toss' | 'roll'): void {
    switch (kind) {
      case 'drop': this.tone(1800, 900, 0.5, 'sine', 0.04); break
      case 'toss': this.hiss(0.5, 2500, 900, 0.1, 2); break
      case 'roll': this.hiss(1.4, 1800, 1200, 0.06, 6); break
    }
  }

  /** Metallic clink as a coin settles. */
  coinLand(kind: 'drop' | 'toss' | 'roll'): void {
    this.tone(2400, 2300, 0.15, 'sine', 0.12)
    this.tone(3700, 3600, 0.1, 'sine', 0.06, 0.01)
    if (kind !== 'roll') this.tone(2600, 2500, 0.1, 'sine', 0.05, 0.11)
  }

  /** Clock tick, louder and higher as the coin runs out. */
  coinTick(urgency: number): void {
    this.tone(1400 + 800 * urgency, 900, 0.04, 'square', 0.04 + 0.08 * urgency)
  }

  coinExpired(): void {
    this.tone(220, 70, 0.6, 'sawtooth', 0.22)
    this.tone(233, 75, 0.6, 'sawtooth', 0.18)
    this.hiss(0.5, 1500, 200, 0.4, 0.5)
  }

  rush(): void {
    const notes = [784, 988, 1175, 1568, 1175, 1568]
    notes.forEach((f, i) => this.tone(f, f, 0.12, 'square', 0.07, i * 0.06))
  }

  holeOpen(): void {
    this.tone(160, 35, 1.4, 'sine', 0.45)
    this.hiss(1.4, 900, 120, 0.25, 1.5)
  }

  sweepWarn(): void {
    this.tone(330, 330, 0.18, 'square', 0.08)
    this.tone(330, 330, 0.18, 'square', 0.08, 0.36)
    this.tone(440, 660, 0.5, 'sawtooth', 0.08, 0.72)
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

  /** Rising beeps while the crosshair hunts, then a sharp double chirp on lock. */
  rocketLock(warn: number): void {
    const beeps = Math.max(3, Math.round(warn / 0.22))
    for (let i = 0; i < beeps; i++) this.tone(900 + i * 80, 900 + i * 80, 0.05, 'square', 0.05, i * (warn * 0.8) / beeps)
    this.tone(1800, 1800, 0.06, 'square', 0.06, warn * 0.82)
    this.tone(1800, 1800, 0.06, 'square', 0.06, warn * 0.9)
  }

  rocketLaunch(): void {
    this.hiss(0.5, 600, 4000, 0.3, 1.2)
    this.tone(400, 1400, 0.45, 'sawtooth', 0.05)
  }

  rocketBlast(strength: number): void {
    const g = Math.min(1, 0.6 + strength * 0.06)
    this.tone(110, 25, 0.8, 'sine', g)
    this.tone(60, 30, 0.5, 'square', g * 0.25)
    this.hiss(0.7, 3000, 90, g, 0.35)
  }

  /** Falling through a hole in the plate: a cartoon whistle down. */
  pitFall(): void {
    this.tone(1400, 180, 0.9, 'sine', 0.18)
  }

  bump(speed: number): void {
    this.tone(180, 90, 0.12, 'square', Math.min(0.2, speed * 0.05))
  }

  /** A meteor punches through the plate and the piece drops out. */
  plateBreak(): void {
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
