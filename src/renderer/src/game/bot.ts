import { TILT_ACCEL } from '../simulation/physics'
import { Game, CRUMBLE_WARN, METEOR_RADIUS, BALL_RADIUS, HOLE_REACH, SWEEP_HUB, SWEEP_LEN } from './Game'

export const MAX_TILT = 0.3   // radians, ≈17°

export interface BotOptions {
  /** Seconds between the bot "seeing" the ball and reacting (human ≈ 0.15–0.25) */
  reactionDelay?: number
  /** Random hand tremor amplitude in degrees */
  tremorDeg?: number
  rng?: () => number
}

interface Snapshot {
  t: number
  x: number
  z: number
  vx: number
  vz: number
}

/**
 * A simulated player. It chases orbs, dodges meteor warnings and fights gusts,
 * but only sees the ball after a reaction delay and has a shaky hand.
 * Used for the attract-mode demo and for headless difficulty playtests.
 */
export class Bot {
  roll = 0
  pitch = 0
  private history: Snapshot[] = []
  private time = 0
  private readonly delay: number
  private readonly tremor: number
  private readonly rng: () => number

  constructor(options: BotOptions = {}) {
    this.delay = options.reactionDelay ?? 0.18
    this.tremor = ((options.tremorDeg ?? 1) * Math.PI) / 180
    this.rng = options.rng ?? Math.random
  }

  reset(): void {
    this.history = []
    this.roll = 0
    this.pitch = 0
  }

  /** Decide the tilt for this frame. */
  update(game: Game, dt: number): void {
    this.time += dt
    const b = game.ball
    this.history.push({ t: this.time, x: b.x, z: b.z, vx: b.vx, vz: b.vz })
    while (this.history.length > 2 && this.history[1].t <= this.time - this.delay) this.history.shift()
    const seen = this.history[0]

    if (game.phase !== 'playing') {
      this.roll *= 0.9
      this.pitch *= 0.9
      return
    }

    // Where we would like the ball to be
    const coin = game.urgentCoin
    let tx = coin ? coin.x : (game.bounds.minX + game.bounds.maxX) / 2
    let tz = coin ? coin.z : (game.bounds.minZ + game.bounds.maxZ) / 2

    for (const m of game.meteors) {
      if (m.state !== 'incoming') continue
      const dx = seen.x - m.body.x
      const dz = seen.z - m.body.z
      const d = Math.hypot(dx, dz)
      if (d < 1.8) {
        const away = d > 1e-3 ? 1 / d : 0
        tx = seen.x + dx * away * 1.6
        tz = seen.z + dz * away * 1.6
      }
    }

    // Shrink the target area away from edges, including one about to crumble
    const bounds = { ...game.bounds }
    if (game.crumble && game.crumble.t > CRUMBLE_WARN * 0.2) {
      const sign = game.crumble.side.startsWith('min') ? 1 : -1
      bounds[game.crumble.side] += sign * 0.5
    }
    const margin = 0.7
    tx = Math.min(bounds.maxX - margin, Math.max(bounds.minX + margin, tx))
    tz = Math.min(bounds.maxZ - margin, Math.max(bounds.minZ + margin, tz))

    // Sweeper arm closing in: duck into the hub until it has passed
    const sw = game.sweeper
    if (sw && sw.state !== 'fading') {
      const r = Math.hypot(seen.x, seen.z)
      if (r > SWEEP_HUB * 0.6 && r < SWEEP_LEN) {
        const ballAngle = Math.atan2(seen.z, seen.x)
        let gap = (ballAngle - sw.angle) * Math.sign(sw.omega)
        gap = ((gap % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
        const eta = gap / Math.abs(sw.omega) - (sw.state === 'warn' ? sw.t - 1.6 : 0)
        if (eta < 1.6) {
          tx = 0
          tz = 0
        }
      }
    }

    let desiredVx = (tx - seen.x) * 1.6
    let desiredVz = (tz - seen.z) * 1.6

    // Keep clear of meteors sitting on the board
    for (const m of game.meteors) {
      if (m.state !== 'rolling') continue
      const dx = seen.x - m.body.x
      const dz = seen.z - m.body.z
      const d = Math.hypot(dx, dz)
      const reach = METEOR_RADIUS + BALL_RADIUS + 0.5
      if (d < reach && d > 1e-3) {
        desiredVx += (dx / d) * (reach - d) * 3
        desiredVz += (dz / d) * (reach - d) * 3
      }
    }

    // Get out from under a rocket's crosshair, and keep off the pits it leaves
    for (const r of game.rockets) {
      const dx = seen.x - r.x
      const dz = seen.z - r.z
      const d = Math.hypot(dx, dz)
      const reach = 1.5
      if (d < reach) {
        const ux = d > 1e-3 ? dx / d : 1
        const uz = d > 1e-3 ? dz / d : 0
        desiredVx += ux * (reach - d) * 3
        desiredVz += uz * (reach - d) * 3
      }
    }
    for (const p of game.pits) {
      const dx = seen.x - p.x
      const dz = seen.z - p.z
      const d = Math.hypot(dx, dz)
      const reach = p.r + 0.85
      if (d < reach && d > 1e-3) {
        desiredVx += (dx / d) * (reach - d) * 6
        desiredVz += (dz / d) * (reach - d) * 6
      }
    }

    // Stay well clear of black holes
    for (const h of game.holes) {
      const dx = seen.x - h.x
      const dz = seen.z - h.z
      const d = Math.hypot(dx, dz)
      const reach = HOLE_REACH * 0.9
      if (d < reach && d > 1e-3) {
        desiredVx += (dx / d) * (reach - d) * 2.5
        desiredVz += (dz / d) * (reach - d) * 2.5
      }
    }

    const vLen = Math.hypot(desiredVx, desiredVz)
    if (vLen > 1.8) {
      desiredVx *= 1.8 / vLen
      desiredVz *= 1.8 / vLen
    }

    // Lean against the wind once it is felt
    const [hx, hz] = game.holePull(seen.x, seen.z)
    const ax = (desiredVx - seen.vx) * 4 - game.windX() - hx
    const az = (desiredVz - seen.vz) * 4 - game.windZ() - hz
    const g = TILT_ACCEL * game.params.gravityScale
    const clamp = (v: number): number => Math.max(-MAX_TILT, Math.min(MAX_TILT, v))
    const shake = (): number => (this.rng() - 0.5) * 2 * this.tremor

    this.roll = clamp(-Math.asin(Math.max(-1, Math.min(1, ax / g)))) + shake()
    this.pitch = clamp(Math.asin(Math.max(-1, Math.min(1, az / g)))) + shake()
  }
}
