import {
  createPhysicsState, stepPhysics, DEFAULT_ENV,
  PhysicsEnv, PhysicsState, Surface
} from '../simulation/physics'
import { levelForTime, levelIntro, levelParams, LevelParams } from './difficulty'

export const PLATFORM_HALF = 2.5
export const BALL_RADIUS = 0.25
/** Ball centre this far inside an edge counts as off (matches the original 2.2 threshold). */
export const FALL_MARGIN = 0.3
export const METEOR_RADIUS = 0.42
export const ORB_RADIUS = 0.12
export const DROP_DURATION = 0.55
export const RECOVER_DURATION = 4.0
export const CRUMBLE_WARN = 2.0
export const GUST_WARN = 0.9
export const GUST_BLOW = 0.7
export const METEOR_LIFE = 6
export const SINK_DURATION = 0.8
export const ICE_FADE = 0.4

const MIN_PLATFORM_SPAN = 2.6
const CRUMBLE_STEP = 0.4
const SURVIVAL_POINTS = 10     // per second, × level
const ORB_POINTS = 25          // × combo × level
const MAX_COMBO = 9
const COMBO_WINDOW = 7
const ORB_RESPAWN = 0.5
const CALM_SPEED = 0.55        // ball slower than this counts as "too comfortable"
const CALM_GRACE = 2           // seconds after landing before stillness is tracked
const IMPACT_RADIUS = 1.6
const OFF_EDGE_DURATION = 2
export const ICE_LIFE = 9
const BALL_MASS = 1
const METEOR_MASS = 5
const RESTITUTION = 0.8

// A ball sliding on ice gets the full g·sinθ instead of the rolling 5/7 g·sinθ.
const ICE_SURFACE: Surface = { accelScale: 1.4, friction: 0.9995 }
const METEOR_ENV: PhysicsEnv = { ax: 0, az: 0, gravityScale: 0.7, friction: 0.985 }

export type Phase = 'dropping' | 'playing' | 'recovering'
export type Side = 'minX' | 'maxX' | 'minZ' | 'maxZ'

export interface Bounds {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}

export interface Orb {
  x: number
  z: number
  age: number
}

export type MeteorState = 'incoming' | 'rolling' | 'sinking' | 'falling'

export interface Meteor {
  id: number
  state: MeteorState
  /** Seconds in the current state */
  t: number
  /** Warning time before impact */
  warn: number
  body: PhysicsState
}

export interface Gust {
  state: 'warn' | 'blow'
  t: number
  dirX: number
  dirZ: number
  strength: number
}

export interface IcePatch {
  id: number
  x: number
  z: number
  r: number
  age: number
}

export interface Crumble {
  side: Side
  t: number
}

export type GameEvent =
  | { type: 'roundStart' }
  | { type: 'roundEnd'; score: number; seconds: number; level: number }
  | { type: 'levelUp'; level: number; title: string; subtitle: string }
  | { type: 'orb'; x: number; z: number; combo: number; points: number }
  | { type: 'comboLost' }
  | { type: 'gustWarn'; dirX: number; dirZ: number }
  | { type: 'gust'; dirX: number; dirZ: number; strength: number }
  | { type: 'meteorWarn'; id: number; x: number; z: number; warn: number }
  | { type: 'meteorImpact'; id: number; x: number; z: number; strength: number; hitBall: boolean }
  | { type: 'bump'; x: number; z: number; speed: number }
  | { type: 'crumbleWarn'; side: Side }
  | { type: 'crumble'; side: Side; from: Bounds; to: Bounds }
  | { type: 'ice'; id: number; x: number; z: number; r: number }

const NO_EVENTS: GameEvent[] = []

function fullBounds(): Bounds {
  return { minX: -PLATFORM_HALF, maxX: PLATFORM_HALF, minZ: -PLATFORM_HALF, maxZ: PLATFORM_HALF }
}

/** Elastic-ish contact between two discs. Returns the closing speed (0 when not touching). */
function resolveContact(
  a: PhysicsState, ra: number, ma: number,
  b: PhysicsState, rb: number, mb: number
): number {
  const dx = a.x - b.x
  const dz = a.z - b.z
  const d = Math.hypot(dx, dz)
  const minD = ra + rb
  if (d >= minD || d < 1e-6) return 0

  const nx = dx / d
  const nz = dz / d
  const overlap = minD - d
  const total = ma + mb
  a.x += nx * overlap * (mb / total)
  a.z += nz * overlap * (mb / total)
  b.x -= nx * overlap * (ma / total)
  b.z -= nz * overlap * (ma / total)

  const rel = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz
  if (rel >= 0) return 0
  const j = (-(1 + RESTITUTION) * rel) / (1 / ma + 1 / mb)
  a.vx += (j / ma) * nx
  a.vz += (j / ma) * nz
  b.vx -= (j / mb) * nx
  b.vz -= (j / mb) * nz
  return -rel
}

/**
 * Pure game rules: ball physics, scoring, levels and hazards. No rendering, so it
 * runs headless for the bot playtests.
 */
export class Game {
  phase: Phase = 'dropping'
  /** Real seconds in the current phase */
  phaseTime = 0
  ball: PhysicsState = createPhysicsState()
  bounds: Bounds = fullBounds()
  score = 0
  roundTime = 0
  level = 1
  params: LevelParams = levelParams(1)
  combo = 0
  comboTimer = 0
  /** 0..1 — fills while the ball sits still; a meteor drops when it reaches 1 */
  calm = 0
  orb: Orb | null = null
  meteors: Meteor[] = []
  gust: Gust | null = null
  ice: IcePatch[] = []
  crumble: Crumble | null = null
  /** Ball velocity when it left the platform, for the fly-off animation */
  fallVx = 0
  fallVz = 0

  private orbCooldown = 0
  private nextGust = 0
  private nextIce = 0
  private nextCrumble = 0
  private nextShower = 0
  private nextId = 1
  private events: GameEvent[] = []
  private readonly env: PhysicsEnv = { ...DEFAULT_ENV, surface: (x, z) => this.surfaceAt(x, z) }

  constructor(private readonly rng: () => number = Math.random) {
    this.reset()
  }

  /** Start a fresh round: the ball drops back in from above. */
  reset(): void {
    this.phase = 'dropping'
    this.phaseTime = 0
    this.ball = createPhysicsState()
    this.bounds = fullBounds()
    this.score = 0
    this.roundTime = 0
    this.level = 1
    this.params = levelParams(1)
    this.combo = 0
    this.comboTimer = 0
    this.calm = 0
    this.orb = null
    this.orbCooldown = 0.8
    this.meteors = []
    this.gust = null
    this.ice = []
    this.crumble = null
    this.nextGust = 1.5
    this.nextIce = 1.5
    this.nextCrumble = 3
    this.nextShower = 2
  }

  drainEvents(): GameEvent[] {
    if (this.events.length === 0) return NO_EVENTS
    const out = this.events
    this.events = []
    return out
  }

  get meteorIncoming(): boolean {
    return this.meteors.some((m) => m.state === 'incoming')
  }

  /** Current wind acceleration acting on the ball. */
  windX(): number { return this.gustAccel() * (this.gust?.dirX ?? 0) }
  windZ(): number { return this.gustAccel() * (this.gust?.dirZ ?? 0) }

  step(dt: number, rollRad: number, pitchRad: number, rollingSpeed = 1): void {
    this.phaseTime += dt

    switch (this.phase) {
      case 'dropping':
        if (this.phaseTime >= DROP_DURATION) this.land()
        break

      case 'playing':
        this.stepPlaying(dt, rollRad, pitchRad, rollingSpeed)
        break

      case 'recovering':
        this.stepMeteors(dt, rollRad, pitchRad, rollingSpeed)
        if (this.phaseTime >= RECOVER_DURATION) this.reset()
        break
    }
  }

  // ── private ──────────────────────────────────────────────────────────

  private emit(e: GameEvent): void {
    this.events.push(e)
  }

  private land(): void {
    // Random initial velocity so the ball rolls on a flat platform
    const kickAngle = this.rng() * Math.PI * 2
    const kickSpeed = 0.8 + this.rng() * 0.6
    this.ball.vx = Math.cos(kickAngle) * kickSpeed
    this.ball.vz = Math.sin(kickAngle) * kickSpeed
    this.phase = 'playing'
    this.phaseTime = 0
    this.emit({ type: 'roundStart' })
    this.emit({ type: 'levelUp', level: 1, ...levelIntro(1) })
  }

  private stepPlaying(dt: number, rollRad: number, pitchRad: number, rollingSpeed: number): void {
    const simDt = dt * rollingSpeed
    this.roundTime += dt

    const level = levelForTime(this.roundTime)
    if (level !== this.level) {
      this.level = level
      this.params = levelParams(level)
      this.emit({ type: 'levelUp', level, ...levelIntro(level) })
    }

    this.updateGust(simDt)
    this.updateIce(simDt)
    this.updateCrumble(simDt)
    this.updateShower(simDt)
    this.updateOrb(simDt)

    this.env.ax = this.windX()
    this.env.az = this.windZ()
    this.env.gravityScale = this.params.gravityScale
    stepPhysics(this.ball, rollRad, pitchRad, dt, rollingSpeed, this.env)

    this.stepMeteors(dt, rollRad, pitchRad, rollingSpeed)
    this.collectOrb()
    this.updateCalm(simDt)

    this.score += dt * SURVIVAL_POINTS * this.level
    if (this.combo > 0) {
      this.comboTimer += simDt
      if (this.comboTimer > COMBO_WINDOW) {
        this.combo = 0
        this.emit({ type: 'comboLost' })
      }
    }

    const b = this.bounds
    const { x, z } = this.ball
    const fellOff = x < b.minX + FALL_MARGIN || x > b.maxX - FALL_MARGIN
                 || z < b.minZ + FALL_MARGIN || z > b.maxZ - FALL_MARGIN
    if (fellOff) {
      this.fallVx = this.ball.vx * rollingSpeed
      this.fallVz = this.ball.vz * rollingSpeed
      this.phase = 'recovering'
      this.phaseTime = 0
      this.gust = null
      this.crumble = null
      this.emit({ type: 'roundEnd', score: Math.round(this.score), seconds: this.roundTime, level: this.level })
    }
  }

  private gustAccel(): number {
    const g = this.gust
    if (!g || g.state !== 'blow') return 0
    return g.strength * Math.sin(Math.PI * Math.min(1, g.t / GUST_BLOW))
  }

  private updateGust(simDt: number): void {
    const g = this.gust
    if (g) {
      g.t += simDt
      if (g.state === 'warn' && g.t >= GUST_WARN) {
        g.state = 'blow'
        g.t = 0
        this.emit({ type: 'gust', dirX: g.dirX, dirZ: g.dirZ, strength: g.strength })
      } else if (g.state === 'blow' && g.t >= GUST_BLOW) {
        this.gust = null
      }
      return
    }

    const interval = this.params.gustInterval
    if (interval === null) return
    this.nextGust -= simDt
    if (this.nextGust > 0) return

    const angle = this.rng() * Math.PI * 2
    this.gust = {
      state: 'warn',
      t: 0,
      dirX: Math.cos(angle),
      dirZ: Math.sin(angle),
      strength: this.params.gustStrength
    }
    this.nextGust = interval * (0.7 + 0.6 * this.rng())
    this.emit({ type: 'gustWarn', dirX: this.gust.dirX, dirZ: this.gust.dirZ })
  }

  private surfaceAt(x: number, z: number): Surface | null {
    for (const p of this.ice) {
      if (p.age < ICE_FADE || p.age > ICE_LIFE - ICE_FADE) continue
      const dx = x - p.x
      const dz = z - p.z
      if (dx * dx + dz * dz < p.r * p.r) return ICE_SURFACE
    }
    return null
  }

  private updateIce(simDt: number): void {
    for (const p of this.ice) p.age += simDt
    if (this.ice.some((p) => p.age >= ICE_LIFE)) {
      this.ice = this.ice.filter((p) => p.age < ICE_LIFE)
    }

    const interval = this.params.iceInterval
    if (interval === null) return
    this.nextIce -= simDt
    if (this.nextIce > 0) return

    const r = 0.65 + this.rng() * 0.3
    const [x, z] = this.randomPoint(r * 0.6)
    const patch = { id: this.nextId++, x, z, r, age: 0 }
    this.ice.push(patch)
    this.nextIce = interval * (0.8 + 0.4 * this.rng())
    this.emit({ type: 'ice', id: patch.id, x, z, r })
  }

  private updateCrumble(simDt: number): void {
    const c = this.crumble
    if (c) {
      c.t += simDt
      if (c.t >= CRUMBLE_WARN) {
        const from = { ...this.bounds }
        const sign = c.side === 'minX' || c.side === 'minZ' ? 1 : -1
        this.bounds[c.side] += sign * CRUMBLE_STEP
        this.crumble = null
        this.emit({ type: 'crumble', side: c.side, from, to: { ...this.bounds } })
        const o = this.orb
        if (o && !this.inside(o.x, o.z, 0.3)) this.orb = null
      }
      return
    }

    const interval = this.params.crumbleInterval
    if (interval === null) return
    this.nextCrumble -= simDt
    if (this.nextCrumble > 0) return
    this.nextCrumble = interval

    const b = this.bounds
    const sides: Side[] = []
    if (b.maxX - b.minX - CRUMBLE_STEP >= MIN_PLATFORM_SPAN) sides.push('minX', 'maxX')
    if (b.maxZ - b.minZ - CRUMBLE_STEP >= MIN_PLATFORM_SPAN) sides.push('minZ', 'maxZ')
    if (sides.length === 0) return

    const side = sides[Math.floor(this.rng() * sides.length)]
    this.crumble = { side, t: 0 }
    this.emit({ type: 'crumbleWarn', side })
  }

  private updateShower(simDt: number): void {
    const interval = this.params.showerInterval
    if (interval === null) return
    this.nextShower -= simDt
    if (this.nextShower > 0) return
    this.nextShower = interval * (0.7 + 0.6 * this.rng())

    if (this.rng() < 0.5) {
      // Aim near the ball so it cannot simply be ignored
      const a = this.rng() * Math.PI * 2
      const d = this.rng() * 0.9
      this.spawnMeteor(this.ball.x + Math.cos(a) * d, this.ball.z + Math.sin(a) * d)
    } else {
      const [x, z] = this.randomPoint(0.4)
      this.spawnMeteor(x, z)
    }
  }

  private updateOrb(simDt: number): void {
    if (this.orb) {
      this.orb.age += simDt
      return
    }
    this.orbCooldown -= simDt
    if (this.orbCooldown > 0) return

    // Prefer a spot away from the ball so collecting it means travelling
    let best: [number, number] = this.randomPoint(0.55)
    for (let i = 0; i < 12; i++) {
      const p = this.randomPoint(0.55)
      const farFromBall = Math.hypot(p[0] - this.ball.x, p[1] - this.ball.z) > 1.1
      const clearOfMeteors = this.meteors.every((m) => Math.hypot(p[0] - m.body.x, p[1] - m.body.z) > 0.8)
      best = p
      if (farFromBall && clearOfMeteors) break
    }
    this.orb = { x: best[0], z: best[1], age: 0 }
  }

  private collectOrb(): void {
    const o = this.orb
    if (!o) return
    if (Math.hypot(this.ball.x - o.x, this.ball.z - o.z) > BALL_RADIUS + ORB_RADIUS + 0.04) return

    this.combo = Math.min(MAX_COMBO, this.combo + 1)
    this.comboTimer = 0
    const points = ORB_POINTS * this.combo * this.level
    this.score += points
    this.emit({ type: 'orb', x: o.x, z: o.z, combo: this.combo, points })
    this.orb = null
    this.orbCooldown = ORB_RESPAWN
  }

  private updateCalm(simDt: number): void {
    if (this.roundTime < CALM_GRACE || this.meteorIncoming) {
      this.calm = Math.max(0, this.calm - simDt)
      return
    }

    const speed = Math.hypot(this.ball.vx, this.ball.vz)
    if (speed < CALM_SPEED) {
      this.calm += simDt / this.params.calmAllowance
    } else {
      this.calm = Math.max(0, this.calm - simDt * 0.5)
    }

    if (this.calm >= 1) {
      this.calm = 0
      // Lead the ball slightly, plus a little scatter
      const a = this.rng() * Math.PI * 2
      const d = this.rng() * 0.25
      this.spawnMeteor(this.ball.x + this.ball.vx * 0.4 + Math.cos(a) * d,
                       this.ball.z + this.ball.vz * 0.4 + Math.sin(a) * d)
    }
  }

  private spawnMeteor(x: number, z: number): void {
    const b = this.bounds
    const m = 0.3
    const body = createPhysicsState()
    body.x = Math.min(b.maxX - m, Math.max(b.minX + m, x))
    body.z = Math.min(b.maxZ - m, Math.max(b.minZ + m, z))
    const meteor: Meteor = { id: this.nextId++, state: 'incoming', t: 0, warn: this.params.meteorWarn, body }
    this.meteors.push(meteor)
    this.emit({ type: 'meteorWarn', id: meteor.id, x: body.x, z: body.z, warn: meteor.warn })
  }

  private impact(m: Meteor): void {
    const strength = this.params.meteorStrength
    const ball = this.ball
    const dx = ball.x - m.body.x
    const dz = ball.z - m.body.z
    const d = Math.hypot(dx, dz)

    if (this.phase === 'playing') {
      if (d < IMPACT_RADIUS) {
        const k = 1 - d / IMPACT_RADIUS
        const angle = this.rng() * Math.PI * 2
        const nx = d > 1e-3 ? dx / d : Math.cos(angle)
        const nz = d > 1e-3 ? dz / d : Math.sin(angle)
        const kick = strength * (0.35 + 0.65 * k)
        ball.vx += nx * kick
        ball.vz += nz * kick
      } else {
        // The whole platform shakes — a small random jolt anywhere on the board
        const angle = this.rng() * Math.PI * 2
        ball.vx += Math.cos(angle) * strength * 0.12
        ball.vz += Math.sin(angle) * strength * 0.12
      }
    }

    // Shockwave also shoves meteors already on the board
    for (const other of this.meteors) {
      if (other === m || other.state !== 'rolling') continue
      const ox = other.body.x - m.body.x
      const oz = other.body.z - m.body.z
      const od = Math.hypot(ox, oz)
      if (od > 1e-3 && od < IMPACT_RADIUS) {
        const kick = strength * 0.3 * (1 - od / IMPACT_RADIUS)
        other.body.vx += (ox / od) * kick
        other.body.vz += (oz / od) * kick
      }
    }

    this.emit({
      type: 'meteorImpact', id: m.id, x: m.body.x, z: m.body.z, strength,
      hitBall: d < BALL_RADIUS + METEOR_RADIUS + 0.1
    })
  }

  private stepMeteors(dt: number, rollRad: number, pitchRad: number, rollingSpeed: number): void {
    if (this.meteors.length === 0) return
    const simDt = dt * rollingSpeed
    let removed = false

    for (const m of this.meteors) {
      m.t += simDt
      switch (m.state) {
        case 'incoming':
          if (m.t >= m.warn) {
            this.impact(m)
            m.state = 'rolling'
            m.t = 0
          }
          break

        case 'rolling':
          stepPhysics(m.body, rollRad, pitchRad, dt, rollingSpeed, METEOR_ENV)
          if (!this.inside(m.body.x, m.body.z, 0)) {
            m.state = 'falling'
            m.t = 0
          } else if (m.t >= METEOR_LIFE) {
            m.state = 'sinking'
            m.t = 0
          }
          break

        case 'sinking':
          if (m.t >= SINK_DURATION) removed = true
          break

        case 'falling':
          m.body.x += m.body.vx * simDt
          m.body.z += m.body.vz * simDt
          if (m.t >= OFF_EDGE_DURATION) removed = true
          break
      }
    }

    // Contacts: ball ↔ meteors, meteors ↔ meteors
    for (let i = 0; i < this.meteors.length; i++) {
      const a = this.meteors[i]
      if (a.state !== 'rolling') continue
      if (this.phase === 'playing') {
        const speed = resolveContact(this.ball, BALL_RADIUS, BALL_MASS, a.body, METEOR_RADIUS, METEOR_MASS)
        if (speed > 0.6) this.emit({ type: 'bump', x: this.ball.x, z: this.ball.z, speed })
      }
      for (let j = i + 1; j < this.meteors.length; j++) {
        const b = this.meteors[j]
        if (b.state === 'rolling') {
          resolveContact(a.body, METEOR_RADIUS, METEOR_MASS, b.body, METEOR_RADIUS, METEOR_MASS)
        }
      }
    }

    if (removed) {
      this.meteors = this.meteors.filter((m) =>
        !(m.state === 'sinking' && m.t >= SINK_DURATION) &&
        !(m.state === 'falling' && m.t >= OFF_EDGE_DURATION))
    }
  }

  private inside(x: number, z: number, margin: number): boolean {
    const b = this.bounds
    return x > b.minX + margin && x < b.maxX - margin && z > b.minZ + margin && z < b.maxZ - margin
  }

  private randomPoint(margin: number): [number, number] {
    const b = this.bounds
    return [
      b.minX + margin + this.rng() * (b.maxX - b.minX - 2 * margin),
      b.minZ + margin + this.rng() * (b.maxZ - b.minZ - 2 * margin)
    ]
  }
}
