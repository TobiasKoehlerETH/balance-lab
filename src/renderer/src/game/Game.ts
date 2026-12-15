import {
  createPhysicsState, stepPhysics, DEFAULT_ENV, DEFAULT_TUNING, stepFriction, BallTuning,
  PhysicsEnv, PhysicsState, Surface
} from '../simulation/physics'
import { levelForTime, levelIntro, levelParams, LevelParams } from './difficulty'

export const PLATFORM_HALF = 2.5
export const BALL_RADIUS = 0.25
/** Ball centre this far inside an edge counts as off (matches the original 2.2 threshold). */
export const FALL_MARGIN = 0.3
export const METEOR_RADIUS = 0.42
export const COIN_RADIUS = 0.18
/** Seconds each way of arriving takes before the coin sits on the deck. */
export const COIN_ARRIVE: Record<CoinSpawn, number> = { drop: 0.9, toss: 1.0, roll: 1.5 }
export const BONUS_LIFE = 3.5
export const HOLE_OPEN = 1.5
export const HOLE_CLOSE = 0.8
export const HOLE_CORE = 0.2
export const HOLE_REACH = 1.6
export const SWEEP_WARN = 1.6
export const SWEEP_HUB = 0.55
export const SWEEP_LEN = 3.7
export const SWEEP_HALF_W = 0.06
export const SWEEP_FADE = 0.5
export const DROP_DURATION = 0.55
export const RECOVER_DURATION = 4.0
export const GUST_WARN = 0.9
export const GUST_BLOW = 0.7
export const METEOR_LIFE = 6
export const SINK_DURATION = 0.8
/** Seconds a rocket takes from launch to impact */
export const ROCKET_FLIGHT = 0.5
/** Share of the lock-on during which the crosshair still follows the ball */
export const ROCKET_TRACK = 0.45
export const PIT_RADIUS = 0.33
/** Seconds a freshly blown pit takes to open fully */
export const PIT_OPEN = 0.3
export const ICE_FADE = 0.4
/** Missed coin penalty: every edge moves in this far, over SHRINK_TIME seconds */
export const SHRINK_STEP = 0.3
export const SHRINK_TIME = 0.4
/** A miss that would leave the plate narrower than this ends the round */
export const MIN_SPAN = 2.0

const COIN_RESPAWN = 0.5
const RUSH_COINS = 6
const RUSH_GAP = 0.3
const HOLE_LIFE = 8
const SWEEP_KICK = 0.9
const CALM_SPEED = 0.55        // ball slower than this counts as "too comfortable"
const CALM_GRACE = 2           // seconds after landing before stillness is tracked
const IMPACT_RADIUS = 1.6
export const BLAST_RADIUS = 1.2
const ROCKET_RANGE = 6
const OFF_EDGE_DURATION = 2
export const ICE_LIFE = 9
const BALL_MASS = 1
const METEOR_MASS = 5
const RESTITUTION = 0.8

// A ball sliding on ice gets the full g·sinθ instead of the rolling 5/7 g·sinθ.
const ICE_SURFACE: Surface = { accelScale: 1.4, friction: 0.9995 }
const METEOR_ENV: PhysicsEnv = { ax: 0, az: 0, gravityScale: 0.7, friction: 0.985 }

export type Phase = 'dropping' | 'playing' | 'recovering'

export interface Bounds {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}

export type CoinState = 'arriving' | 'grounded'
/** How a coin shows up: falls from the sky, is thrown in from outside, or rolls in from an edge. */
export type CoinSpawn = 'drop' | 'toss' | 'roll'

export interface Coin {
  id: number
  spawn: CoinSpawn
  state: CoinState
  /** Current position (moves while a 'roll' coin arrives) */
  x: number
  z: number
  /** Where it comes from (toss / roll) and where it settles */
  sx: number
  sz: number
  tx: number
  tz: number
  /** Seconds in the current state */
  t: number
  /** Seconds the arrival takes */
  arrive: number
  /** Seconds the player has to collect it once it settles */
  life: number
  /** Gold-rush coin: worth less, and missing it costs nothing */
  bonus: boolean
}

/** A rocket locks onto the ball, flies in and blows a pit in the plate. */
export interface Rocket {
  id: number
  state: 'lock' | 'flight'
  t: number
  /** Lock-on time before launch */
  warn: number
  /** Target on the deck */
  x: number
  z: number
  /** Launch point, off the board */
  sx: number
  sz: number
}

/** A hole blown through the plate: the ball falls through it. */
export interface Pit {
  id: number
  x: number
  z: number
  r: number
  age: number
}

export interface Hole {
  id: number
  x: number
  z: number
  age: number
  life: number
  pull: number
}

export interface Sweeper {
  state: 'warn' | 'active' | 'fading'
  t: number
  angle: number
  omega: number
  duration: number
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

export type DeathCause = 'fell' | 'coin' | 'hole' | 'pit'

export type GameEvent =
  | { type: 'roundStart' }
  /** The score of a round is the number of coins collected, nothing else */
  | { type: 'roundEnd'; seconds: number; level: number; coins: number; cause: DeathCause }
  | { type: 'levelUp'; level: number; title: string; subtitle: string }
  | { type: 'coinSpawn'; id: number; spawn: CoinSpawn; x: number; z: number; bonus: boolean }
  | { type: 'coinLand'; id: number; spawn: CoinSpawn; x: number; z: number; life: number; bonus: boolean }
  | { type: 'coin'; id: number; x: number; z: number; coins: number; bonus: boolean }
  | { type: 'coinLost'; id: number; x: number; z: number; bonus: boolean }
  | { type: 'coinExpired'; id: number; x: number; z: number }
  /** Penalty for a missed coin: the plate shrinks fast from every edge */
  | { type: 'shrink'; from: Bounds; to: Bounds }
  | { type: 'rush' }
  | { type: 'holeOpen'; id: number; x: number; z: number }
  | { type: 'sweepWarn' }
  | { type: 'sweepHit'; x: number; z: number; speed: number }
  | { type: 'gustWarn'; dirX: number; dirZ: number }
  | { type: 'gust'; dirX: number; dirZ: number; strength: number }
  | { type: 'meteorWarn'; id: number; x: number; z: number; warn: number }
  /** pit: the meteor punched through the plate, leaving a hole, and fell on down */
  | { type: 'meteorImpact'; id: number; x: number; z: number; strength: number; hitBall: boolean; pit: boolean }
  | { type: 'rocketLock'; id: number }
  | { type: 'rocketLaunch'; id: number; sx: number; sz: number; x: number; z: number }
  | { type: 'rocketBlast'; id: number; x: number; z: number; strength: number; pit: boolean }
  | { type: 'bump'; x: number; z: number; speed: number }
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
  roundTime = 0
  level = 1
  params: LevelParams = levelParams(1)
  /** 0..1 — fills while the ball sits still; a meteor drops when it reaches 1 */
  calm = 0
  /** Coins collected this round */
  coins = 0
  coinList: Coin[] = []
  /** The coin that ran out and ended the round, for the death animation */
  expiredCoin: Coin | null = null
  /** Running shrink penalty, if any */
  shrink: { t: number; from: Bounds; to: Bounds } | null = null
  deathCause: DeathCause = 'fell'
  holes: Hole[] = []
  sweeper: Sweeper | null = null
  /** The hole that swallowed the ball */
  deathHole: Hole | null = null
  meteors: Meteor[] = []
  rockets: Rocket[] = []
  pits: Pit[] = []
  /** The pit the ball fell through */
  deathPit: Pit | null = null
  gust: Gust | null = null
  ice: IcePatch[] = []
  /** Ball velocity when it left the platform, for the fly-off animation */
  fallVx = 0
  fallVz = 0
  /** How the ball feels; survives round resets */
  tuning: BallTuning = { ...DEFAULT_TUNING }

  private coinCooldown = 0
  private nextGust = 0
  private nextIce = 0
  private nextPierce = 0
  private nextShower = 0
  private nextRocket = 0
  private nextHole = 0
  private nextSweep = 0
  private nextRush = 0
  private rushLeft = 0
  private rushTimer = 0
  private sweepHitCooldown = 0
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
    this.roundTime = 0
    this.level = 1
    this.params = levelParams(1)
    this.calm = 0
    this.coins = 0
    this.coinList = []
    this.expiredCoin = null
    this.shrink = null
    this.deathCause = 'fell'
    this.coinCooldown = 0.3
    this.holes = []
    this.sweeper = null
    this.deathHole = null
    this.nextHole = 2
    this.nextSweep = 2
    this.nextRush = 10
    this.rushLeft = 0
    this.rushTimer = 0
    this.meteors = []
    this.rockets = []
    this.pits = []
    this.deathPit = null
    this.nextRocket = 2
    this.gust = null
    this.ice = []
    this.nextGust = 1.5
    this.nextIce = 1.5
    this.nextPierce = 2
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

  /** Seconds until a coin runs out, counting the rest of its arrival. */
  static timeLeft(c: Coin): number {
    return c.state === 'grounded' ? c.life - c.t : c.life + c.arrive - c.t
  }

  /** The real coin that runs out first, else the nearest bonus coin. */
  get urgentCoin(): Coin | null {
    let best: Coin | null = null
    let bestKey = Infinity
    for (const c of this.coinList) {
      const key = c.bonus
        ? 1000 + Math.hypot(c.x - this.ball.x, c.z - this.ball.z)
        : Game.timeLeft(c)
      if (key < bestKey) {
        best = c
        bestKey = key
      }
    }
    return best
  }

  /** Coins that end the round when missed. */
  get realCoins(): number {
    let n = 0
    for (const c of this.coinList) if (!c.bonus) n++
    return n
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
        // updateRockets is not running now, so holes cut by late meteors open here
        for (const p of this.pits) p.age += dt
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
    this.updatePiercers(simDt)
    this.updateShrink(simDt)
    this.updateShower(simDt)
    this.updateRockets(simDt)
    this.updateCoins(simDt)
    if (this.phase !== 'playing') return
    this.updateRush(simDt)
    this.updateHoles(simDt)
    this.updateSweeper(simDt)

    const [hx, hz] = this.holePull(this.ball.x, this.ball.z)
    this.env.ax = this.windX() + hx
    this.env.az = this.windZ() + hz
    this.env.gravityScale = this.params.gravityScale / this.tuning.weight
    this.env.friction = stepFriction(this.tuning.friction)
    stepPhysics(this.ball, rollRad, pitchRad, dt, rollingSpeed, this.env)

    this.stepMeteors(dt, rollRad, pitchRad, rollingSpeed)
    this.sweepBall(simDt)
    this.collectCoins()
    if (this.swallowed()) return
    if (this.fellInPit()) return
    this.updateCalm(simDt)


    const b = this.bounds
    const { x, z } = this.ball
    const fellOff = x < b.minX + FALL_MARGIN || x > b.maxX - FALL_MARGIN
                 || z < b.minZ + FALL_MARGIN || z > b.maxZ - FALL_MARGIN
    if (fellOff) {
      this.fallVx = this.ball.vx * rollingSpeed
      this.fallVz = this.ball.vz * rollingSpeed
      this.die('fell')
    }
  }

  private die(cause: DeathCause): void {
    this.deathCause = cause
    this.phase = 'recovering'
    this.phaseTime = 0
    this.gust = null
    this.shrink = null
    this.sweeper = null
    this.rockets = []
    this.emit({
      type: 'roundEnd', seconds: this.roundTime,
      level: this.level, coins: this.coins, cause
    })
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

  /**
   * From level 3, extra meteors keep coming down near the ball. Each one that hits
   * open plate punches a hole through it (see impact), so the board fills with holes.
   */
  private updatePiercers(simDt: number): void {
    const interval = this.params.pierceInterval
    if (interval === null) return
    this.nextPierce -= simDt
    if (this.nextPierce > 0) return
    this.nextPierce = interval * (0.75 + 0.5 * this.rng())
    if (this.pits.length >= this.params.maxPits) return
    let best: [number, number] | null = null
    for (let i = 0; i < 30; i++) {
      const p = this.randomPoint(PIT_RADIUS + 0.2)
      const d = Math.hypot(p[0] - this.ball.x, p[1] - this.ball.z)
      if (d > 1.2 && d < 2.8 && this.pitFits(p[0], p[1])) {
        best = p
        break
      }
    }
    if (best) this.spawnMeteor(best[0], best[1])
  }

  /** Room for a new hole here: inside the plate, clear of the others, and under the cap. */
  private pitFits(x: number, z: number): boolean {
    return this.pits.length < this.params.maxPits
      && this.inside(x, z, PIT_RADIUS + 0.15)
      && this.clearOfPits(x, z, PIT_RADIUS + 0.3)
  }

  /** A coin ran out: the plate shrinks fast from every edge. Too small already, and the round is over. */
  private penalize(): void {
    const target = this.shrink ? this.shrink.to : this.bounds
    const to: Bounds = {
      minX: target.minX + SHRINK_STEP, maxX: target.maxX - SHRINK_STEP,
      minZ: target.minZ + SHRINK_STEP, maxZ: target.maxZ - SHRINK_STEP
    }
    this.coinCooldown = COIN_RESPAWN
    if (to.maxX - to.minX < MIN_SPAN - 1e-9) {
      this.fallVx = 0
      this.fallVz = 0
      this.die('coin')
      return
    }
    this.shrink = { t: 0, from: { ...this.bounds }, to }
    this.emit({ type: 'shrink', from: { ...this.bounds }, to: { ...to } })
  }

  private updateShrink(simDt: number): void {
    const s = this.shrink
    if (!s) return
    s.t += simDt
    const k = Math.min(1, s.t / SHRINK_TIME)
    const e = 1 - (1 - k) * (1 - k)
    const b = this.bounds
    b.minX = s.from.minX + (s.to.minX - s.from.minX) * e
    b.maxX = s.from.maxX + (s.to.maxX - s.from.maxX) * e
    b.minZ = s.from.minZ + (s.to.minZ - s.from.minZ) * e
    b.maxZ = s.from.maxZ + (s.to.maxZ - s.from.maxZ) * e
    if (k >= 1) this.shrink = null
    // Holes and coins on the strip that broke away go with it
    this.pits = this.pits.filter((p) => this.inside(p.x, p.z, p.r + 0.05))
    this.holes = this.holes.filter((h) => this.inside(h.x, h.z, 0.3))
    this.ice = this.ice.filter((p) => this.inside(p.x, p.z, 0.2))
    // A coin rolling in loses the deck under it too, not just its target
    const lost = this.coinList.filter((c) => !this.inside(c.tx, c.tz, 0.2)
      || (c.spawn === 'roll' && c.state === 'arriving' && !this.inside(c.x, c.z, 0)))
    if (lost.length) {
      for (const c of lost) this.emit({ type: 'coinLost', id: c.id, x: c.x, z: c.z, bonus: c.bonus })
      this.coinList = this.coinList.filter((c) => !lost.includes(c))
    }
  }

  /** Cut a hole in the plate. A coin lying there drops through it, at no cost. */
  private openPit(id: number, x: number, z: number, r: number): void {
    this.pits.push({ id, x, z, r, age: 0 })
    const lost = this.coinList.filter((c) => Math.hypot(c.tx - x, c.tz - z) < r + 0.1)
    if (lost.length) {
      for (const c of lost) this.emit({ type: 'coinLost', id: c.id, x: c.x, z: c.z, bonus: c.bonus })
      this.coinList = this.coinList.filter((c) => !lost.includes(c))
      if (this.realCoins === 0) this.coinCooldown = Math.min(this.coinCooldown, COIN_RESPAWN)
    }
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

  private updateCoins(simDt: number): void {
    for (const c of this.coinList) {
      c.t += simDt
      if (c.state === 'arriving') {
        if (c.spawn === 'roll') {
          const p = Math.min(1, c.t / c.arrive)
          const e = 1 - (1 - p) * (1 - p)
          c.x = c.sx + (c.tx - c.sx) * e
          c.z = c.sz + (c.tz - c.sz) * e
        }
        if (c.t >= c.arrive) {
          c.state = 'grounded'
          c.t = 0
          c.x = c.tx
          c.z = c.tz
          this.emit({ type: 'coinLand', id: c.id, spawn: c.spawn, x: c.x, z: c.z, life: c.life, bonus: c.bonus })
        }
      } else if (c.t >= c.life) {
        this.coinList = this.coinList.filter((o) => o !== c)
        if (c.bonus) {
          this.emit({ type: 'coinLost', id: c.id, x: c.x, z: c.z, bonus: true })
          return
        }
        this.expiredCoin = c
        this.emit({ type: 'coinExpired', id: c.id, x: c.x, z: c.z })
        this.penalize()
        return
      }
    }

    if (this.realCoins >= this.params.maxCoins) return
    this.coinCooldown -= simDt
    if (this.coinCooldown > 0) return
    const spawns = this.params.coinSpawns
    this.spawnCoin(spawns[Math.floor(this.rng() * spawns.length)], false)
    this.coinCooldown = this.params.coinStagger
  }

  private updateRush(simDt: number): void {
    if (this.rushLeft > 0) {
      this.rushTimer -= simDt
      if (this.rushTimer <= 0) {
        this.rushLeft--
        this.rushTimer = RUSH_GAP
        this.spawnCoin(this.rng() < 0.5 ? 'drop' : 'toss', true)
      }
      return
    }
    const interval = this.params.rushInterval
    if (interval === null) return
    this.nextRush -= simDt
    if (this.nextRush > 0) return
    this.nextRush = interval * (0.8 + 0.4 * this.rng())
    this.rushLeft = RUSH_COINS
    this.rushTimer = 0.6
    this.emit({ type: 'rush' })
  }

  private spawnCoin(spawn: CoinSpawn, bonus: boolean): void {
    // Away from the ball so collecting it means travelling, but within reach
    const minDist = bonus ? 0.6 : this.params.coinMinDist
    const maxDist = bonus ? 9 : this.params.coinMaxDist
    // Early on coins stay well clear of the edges
    const edge = Math.max(0.55, 1.15 - 0.12 * (this.level - 1))
    // Pick the best of a few random spots. Pits, black holes, meteors and other
    // coins rule a spot out; the distance from the ball is only a preference, so
    // on a small plate the coin still lands as far away as the plate allows.
    let best: [number, number] = this.randomPoint(edge)
    let bestScore = Infinity
    for (let i = 0; i < 24; i++) {
      const p = this.randomPoint(edge)
      const d = Math.hypot(p[0] - this.ball.x, p[1] - this.ball.z)
      const clear = this.meteors.every((m) => Math.hypot(p[0] - m.body.x, p[1] - m.body.z) > 0.8)
        && this.coinList.every((c) => Math.hypot(p[0] - c.tx, p[1] - c.tz) > 0.8)
        && this.holes.every((h) => Math.hypot(p[0] - h.x, p[1] - h.z) > HOLE_REACH * 0.7)
        && this.clearOfPits(p[0], p[1], 0.55)
      const score = (clear ? 0 : 100) + Math.max(0, minDist - d) + Math.max(0, d - maxDist)
      if (score < bestScore) {
        best = p
        bestScore = score
      }
      if (score === 0) break
    }
    const [tx, tz] = best

    // Toss and roll come in from the nearest outside edge
    let sx = tx
    let sz = tz
    if (spawn === 'toss' || spawn === 'roll') {
      const b = this.bounds
      const out = spawn === 'toss' ? 1.6 : -0.35
      const dists: [number, number, number][] = [
        [tx - b.minX, b.minX - out, tz], [b.maxX - tx, b.maxX + out, tz],
        [tz - b.minZ, tx, b.minZ - out], [b.maxZ - tz, tx, b.maxZ + out]
      ]
      // Roll from the edge on the far side so the coin crosses the board
      dists.sort((a, b2) => spawn === 'roll' ? b2[0] - a[0] : a[0] - b2[0])
      const pick = dists[Math.floor(this.rng() * 2)]
      sx = pick[1]
      sz = pick[2]
      if (spawn === 'roll') {
        // Start from the edge itself, inside the deck
        sx = Math.min(b.maxX - 0.35, Math.max(b.minX + 0.35, sx))
        sz = Math.min(b.maxZ - 0.35, Math.max(b.minZ + 0.35, sz))
      }
    }

    const coin: Coin = {
      id: this.nextId++, spawn, state: 'arriving',
      x: spawn === 'roll' ? sx : tx, z: spawn === 'roll' ? sz : tz,
      sx, sz, tx, tz, t: 0, arrive: COIN_ARRIVE[spawn],
      life: bonus ? BONUS_LIFE : this.params.coinTime, bonus
    }
    this.coinList.push(coin)
    this.emit({ type: 'coinSpawn', id: coin.id, spawn, x: tx, z: tz, bonus })
  }

  private collectCoins(): void {
    const reach = BALL_RADIUS + COIN_RADIUS + 0.04
    for (const c of this.coinList) {
      // A rolling coin can be caught on the way; others just before they settle
      const catchable = c.state === 'grounded'
        || (c.spawn === 'roll' ? c.t > 0.1 : c.t > c.arrive - 0.12)
      if (!catchable || Math.hypot(this.ball.x - c.x, this.ball.z - c.z) > reach) continue

      this.coins += 1
      this.emit({ type: 'coin', id: c.id, x: c.x, z: c.z, coins: this.coins, bonus: c.bonus })
      this.coinList = this.coinList.filter((o) => o !== c)
      if (!c.bonus && this.realCoins === 0) this.coinCooldown = COIN_RESPAWN
      return
    }
  }

  /** Is a hole pulling right now (past its opening, before it closes)? */
  static holeActive(h: Hole): boolean {
    return h.age >= HOLE_OPEN && h.age <= h.life - HOLE_CLOSE
  }

  holePull(x: number, z: number): [number, number] {
    let ax = 0
    let az = 0
    for (const h of this.holes) {
      if (!Game.holeActive(h)) continue
      const dx = h.x - x
      const dz = h.z - z
      const d = Math.hypot(dx, dz)
      if (d > HOLE_REACH || d < 1e-4) continue
      const k = h.pull * (1 - d / HOLE_REACH)
      ax += (dx / d) * k
      az += (dz / d) * k
    }
    return [ax, az]
  }

  private updateHoles(simDt: number): void {
    for (const h of this.holes) {
      const wasOpening = h.age < HOLE_OPEN
      h.age += simDt
      // Never arm right under the ball: wait until it has rolled clear
      if (wasOpening && h.age >= HOLE_OPEN
          && Math.hypot(this.ball.x - h.x, this.ball.z - h.z) < HOLE_CORE + BALL_RADIUS + 0.35) {
        h.age = HOLE_OPEN - 1e-3
      }
    }
    if (this.holes.some((h) => h.age >= h.life)) this.holes = this.holes.filter((h) => h.age < h.life)

    const interval = this.params.holeInterval
    if (interval === null) return
    this.nextHole -= simDt
    if (this.nextHole > 0) return
    this.nextHole = interval * (0.8 + 0.4 * this.rng())

    let best = this.randomPoint(0.9)
    for (let i = 0; i < 20; i++) {
      const p = this.randomPoint(0.9)
      best = p
      const ok = Math.hypot(p[0] - this.ball.x, p[1] - this.ball.z) > 1.4
        && this.coinList.every((c) => Math.hypot(p[0] - c.tx, p[1] - c.tz) > HOLE_REACH * 0.7)
        && this.holes.every((h) => Math.hypot(p[0] - h.x, p[1] - h.z) > 2)
        && this.clearOfPits(p[0], p[1], 0.8)
      if (ok) break
    }
    const hole: Hole = { id: this.nextId++, x: best[0], z: best[1], age: 0, life: HOLE_LIFE, pull: this.params.holePull }
    this.holes.push(hole)
    this.emit({ type: 'holeOpen', id: hole.id, x: hole.x, z: hole.z })
  }

  private swallowed(): boolean {
    for (const h of this.holes) {
      if (!Game.holeActive(h)) continue
      if (Math.hypot(this.ball.x - h.x, this.ball.z - h.z) < HOLE_CORE) {
        this.deathHole = h
        this.fallVx = 0
        this.fallVz = 0
        this.die('hole')
        return true
      }
    }
    return false
  }

  private updateSweeper(simDt: number): void {
    this.sweepHitCooldown = Math.max(0, this.sweepHitCooldown - simDt)
    const sw = this.sweeper
    if (sw) {
      sw.t += simDt
      sw.angle += sw.omega * simDt * (sw.state === 'warn' ? 0.35 : 1)
      if (sw.state === 'warn' && sw.t >= SWEEP_WARN) {
        sw.state = 'active'
        sw.t = 0
      } else if (sw.state === 'active' && sw.t >= sw.duration) {
        sw.state = 'fading'
        sw.t = 0
      } else if (sw.state === 'fading' && sw.t >= SWEEP_FADE) {
        this.sweeper = null
      }
      return
    }

    const interval = this.params.sweepInterval
    if (interval === null) return
    this.nextSweep -= simDt
    if (this.nextSweep > 0) return
    this.nextSweep = interval * (0.8 + 0.4 * this.rng())
    const dir = this.rng() < 0.5 ? -1 : 1
    this.sweeper = {
      state: 'warn', t: 0, angle: this.rng() * Math.PI * 2,
      omega: dir * this.params.sweepSpeed, duration: this.params.sweepTime
    }
    this.emit({ type: 'sweepWarn' })
  }

  /** The sweeper arm shoves the ball ahead of it. The hub in the middle is safe. */
  private sweepBall(simDt: number): void {
    const sw = this.sweeper
    if (!sw || sw.state !== 'active') return
    const ball = this.ball
    const dx = Math.cos(sw.angle)
    const dz = Math.sin(sw.angle)
    const nx = -dz
    const nz = dx
    const along = ball.x * dx + ball.z * dz
    const perp = ball.x * nx + ball.z * nz
    const reach = BALL_RADIUS + SWEEP_HALF_W
    if (along < SWEEP_HUB || along > SWEEP_LEN || Math.abs(perp) > reach) return

    const s = Math.sign(sw.omega)
    const armSpeed = Math.abs(sw.omega) * along
    const ahead = perp * s >= -0.02
    const side = ahead ? s : -s
    // Put the ball back on its side of the arm
    ball.x += nx * (side * reach - perp)
    ball.z += nz * (side * reach - perp)

    const vn = ball.vx * nx + ball.vz * nz
    let target = vn
    if (ahead) {
      // Must at least keep pace with the arm, plus a shove
      if (vn * s < armSpeed + SWEEP_KICK) target = s * (armSpeed + SWEEP_KICK)
    } else if (vn * s < 0) {
      // Ran into the back of the arm: bounce off it
      target = -vn * 0.5
    }
    const dv = target - vn
    ball.vx += nx * dv
    ball.vz += nz * dv
    if (Math.abs(dv) > 0.6 && this.sweepHitCooldown <= 0) {
      this.sweepHitCooldown = 0.25
      this.emit({ type: 'sweepHit', x: ball.x, z: ball.z, speed: Math.abs(dv) })
    }
    void simDt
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

  private updateRockets(simDt: number): void {
    for (const p of this.pits) p.age += simDt
    const ball = this.ball
    for (const r of this.rockets) {
      r.t += simDt
      if (r.state === 'lock') {
        // The crosshair chases the ball, then holds still: that is the moment to move
        if (r.t < r.warn * ROCKET_TRACK) {
          const k = 1 - Math.exp(-simDt * 6)
          const [cx, cz] = this.clampInside(ball.x, ball.z, 0.45)
          r.x += (cx - r.x) * k
          r.z += (cz - r.z) * k
        }
        if (r.t >= r.warn) {
          r.state = 'flight'
          r.t = 0
          this.emit({ type: 'rocketLaunch', id: r.id, sx: r.sx, sz: r.sz, x: r.x, z: r.z })
        }
      } else if (r.t >= ROCKET_FLIGHT) {
        this.blast(r)
      }
    }
    if (this.rockets.some((r) => r.state === 'flight' && r.t >= ROCKET_FLIGHT)) {
      this.rockets = this.rockets.filter((r) => !(r.state === 'flight' && r.t >= ROCKET_FLIGHT))
    }

    const interval = this.params.rocketInterval
    if (interval === null) return
    this.nextRocket -= simDt
    if (this.nextRocket > 0) return
    this.nextRocket = interval * (0.75 + 0.5 * this.rng())
    const a = this.rng() * Math.PI * 2
    const [x, z] = this.clampInside(ball.x, ball.z, 0.45)
    const rocket: Rocket = {
      id: this.nextId++, state: 'lock', t: 0, warn: this.params.rocketWarn,
      x, z, sx: Math.cos(a) * ROCKET_RANGE, sz: Math.sin(a) * ROCKET_RANGE
    }
    this.rockets.push(rocket)
    this.emit({ type: 'rocketLock', id: rocket.id })
  }

  private blast(r: Rocket): void {
    const strength = this.params.rocketStrength
    const ball = this.ball
    const dx = ball.x - r.x
    const dz = ball.z - r.z
    const d = Math.hypot(dx, dz)
    if (this.phase === 'playing' && d < BLAST_RADIUS) {
      const k = 1 - d / BLAST_RADIUS
      const angle = this.rng() * Math.PI * 2
      const nx = d > 1e-3 ? dx / d : Math.cos(angle)
      const nz = d > 1e-3 ? dz / d : Math.sin(angle)
      const kick = strength * (0.3 + 0.7 * k)
      ball.vx += nx * kick
      ball.vz += nz * kick
    }
    for (const m of this.meteors) {
      if (m.state !== 'rolling') continue
      const ox = m.body.x - r.x
      const oz = m.body.z - r.z
      const od = Math.hypot(ox, oz)
      if (od > 1e-3 && od < BLAST_RADIUS) {
        const kick = strength * 0.4 * (1 - od / BLAST_RADIUS)
        m.body.vx += (ox / od) * kick
        m.body.vz += (oz / od) * kick
      }
    }

    // Blow a hole through the plate, unless one is already there
    const pit = this.pitFits(r.x, r.z)
    if (pit) this.openPit(this.nextId++, r.x, r.z, PIT_RADIUS)
    this.emit({ type: 'rocketBlast', id: r.id, x: r.x, z: r.z, strength, pit })
  }

  /** The ball drops through a pit once its centre is well inside the rim. */
  private fellInPit(): boolean {
    for (const p of this.pits) {
      if (p.age < PIT_OPEN) continue
      if (Math.hypot(this.ball.x - p.x, this.ball.z - p.z) < p.r - BALL_RADIUS * 0.35) {
        this.deathPit = p
        this.fallVx = this.ball.vx
        this.fallVz = this.ball.vz
        this.die('pit')
        return true
      }
    }
    return false
  }

  /** Is (x, z) clear of every pit by `margin`? */
  clearOfPits(x: number, z: number, margin: number): boolean {
    return this.pits.every((p) => Math.hypot(x - p.x, z - p.z) > p.r + margin)
  }

  private clampInside(x: number, z: number, margin: number): [number, number] {
    const b = this.bounds
    return [
      Math.min(b.maxX - margin, Math.max(b.minX + margin, x)),
      Math.min(b.maxZ - margin, Math.max(b.minZ + margin, z))
    ]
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

    // From level 3 the rock punches straight through the plate and keeps falling
    const pit = this.pitFits(m.body.x, m.body.z)
    if (pit) this.openPit(this.nextId++, m.body.x, m.body.z, PIT_RADIUS)
    this.emit({
      type: 'meteorImpact', id: m.id, x: m.body.x, z: m.body.z, strength,
      hitBall: d < BALL_RADIUS + METEOR_RADIUS + 0.1, pit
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
            const pits = this.pits.length
            this.impact(m)
            // Went through the plate: fall on down the new hole instead of rolling
            m.state = this.pits.length > pits ? 'falling' : 'rolling'
            m.t = 0
            if (m.state === 'falling') m.body.vx = m.body.vz = 0
          }
          break

        case 'rolling':
          stepPhysics(m.body, rollRad, pitchRad, dt, rollingSpeed, METEOR_ENV)
          if (!this.inside(m.body.x, m.body.z, 0) || !this.clearOfPits(m.body.x, m.body.z, -0.1)) {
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
