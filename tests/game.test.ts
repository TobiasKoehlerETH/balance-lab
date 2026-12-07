import { describe, expect, it } from 'vitest'
import { Game, GameEvent, DROP_DURATION, HOLE_OPEN, PIT_OPEN, ROCKET_FLIGHT, MIN_SPAN, SHRINK_STEP, Coin } from '../src/renderer/src/game/Game'
import { Bot } from '../src/renderer/src/game/bot'
import { levelForTime, levelParams } from '../src/renderer/src/game/difficulty'

const FRAME = 1 / 60

function seeded(seed: number): () => number {
  let s = seed
  return () => (s = (s * 16807) % 2147483647) / 2147483647
}

function land(game: Game): GameEvent[] {
  const events: GameEvent[] = []
  for (let t = 0; t <= DROP_DURATION + FRAME; t += FRAME) {
    game.step(FRAME, 0, 0)
    events.push(...game.drainEvents())
  }
  return events
}

/** Plays one round with the bot and returns how long it survived. */
function playRound(seed: number, maxSeconds = 600): { seconds: number; coins: number; level: number } {
  const rng = seeded(seed)
  const game = new Game(rng)
  const bot = new Bot({ rng: seeded(seed + 99), reactionDelay: 0.18, tremorDeg: 1 })
  land(game)
  while (game.phase === 'playing' && game.roundTime < maxSeconds) {
    bot.update(game, FRAME)
    game.step(FRAME, bot.roll, bot.pitch)
    for (const e of game.drainEvents()) {
      if (e.type === 'roundEnd') return { seconds: e.seconds, coins: e.coins, level: e.level }
    }
  }
  return { seconds: Infinity, coins: game.coins, level: game.level }
}

describe('game rules', () => {
  it('starts playing after the drop with a level 1 intro', () => {
    const game = new Game(seeded(1))
    const events = land(game)
    expect(game.phase).toBe('playing')
    expect(events.map((e) => e.type)).toEqual(['roundStart', 'levelUp'])
  })

  it('sends a meteor at a ball that sits still and knocks it away', () => {
    const game = new Game(seeded(2))
    land(game)
    game.ball.vx = 0
    game.ball.vz = 0
    const events: GameEvent[] = []
    for (let t = 0; t < 2 + levelParams(1).calmAllowance + levelParams(1).meteorWarn + 0.2; t += FRAME) {
      // Hold the ball still at the centre, like a comfortable player would
      game.ball.x = 0
      game.ball.z = 0
      game.ball.vx = 0
      game.ball.vz = 0
      game.step(FRAME, 0, 0)
      const drained = game.drainEvents()
      events.push(...drained)
      if (drained.some((e) => e.type === 'meteorImpact')) break
    }
    expect(events.some((e) => e.type === 'meteorWarn')).toBe(true)
    expect(events.some((e) => e.type === 'meteorImpact')).toBe(true)
    expect(Math.hypot(game.ball.vx, game.ball.vz)).toBeGreaterThan(1)
  })

  it('does not punish a moving ball', () => {
    const game = new Game(seeded(3))
    land(game)
    for (let t = 0; t < 10; t += FRAME) {
      // Circle around the board at a comfortable speed
      const a = t * 1.2
      game.ball.x = Math.cos(a) * 0.8
      game.ball.z = Math.sin(a) * 0.8
      game.ball.vx = -Math.sin(a) * 1
      game.ball.vz = Math.cos(a) * 1
      game.step(FRAME, 0, 0)
      expect(game.drainEvents().some((e) => e.type === 'meteorWarn')).toBe(false)
    }
  })

  it('the score is the number of coins collected', () => {
    const game = new Game(seeded(4))
    land(game)
    let counted = 0
    for (let i = 0; i < 600 && counted < 3; i++) {
      const c = game.coinList[0]
      if (c) {
        game.ball.x = c.x
        game.ball.z = c.z
      }
      game.ball.vx = game.ball.vz = 1
      game.step(FRAME, 0, 0)
      for (const e of game.drainEvents()) if (e.type === 'coin') counted = e.coins
    }
    expect(counted).toBe(3)
    expect(game.coins).toBe(3)
    // Time on the platform earns nothing
    const before = game.coins
    for (let t = 0; t < 2; t += FRAME) {
      game.coinList = []
      game.ball.x = game.ball.z = 0
      game.ball.vx = game.ball.vz = 1
      game.step(FRAME, 0, 0)
    }
    expect(game.coins).toBe(before)
  })

  it('a missed coin shrinks the plate fast; a miss on the smallest plate ends the round', () => {
    const game = new Game(seeded(6))
    land(game)
    const events: GameEvent[] = []
    for (let t = 0; t < 60 && game.phase === 'playing'; t += FRAME) {
      // Keep the ball moving in a small circle, nowhere near collecting anything
      game.ball.x = Math.cos(t * 3) * 0.2
      game.ball.z = Math.sin(t * 3) * 0.2
      game.ball.vx = game.ball.vz = 1
      game.coinList.forEach((c) => { c.tx = c.x = 0.7; c.tz = c.z = 0.7 })
      game.meteors = []
      game.step(FRAME, 0, 0)
      events.push(...game.drainEvents())
    }
    const shrinks = events.filter((e) => e.type === 'shrink')
    const end = events.find((e) => e.type === 'roundEnd')
    // 5.0 wide, 0.6 off per miss, never below MIN_SPAN
    expect(shrinks).toHaveLength(Math.floor((5 - MIN_SPAN) / (2 * SHRINK_STEP) + 1e-9))
    expect(game.bounds.maxX - game.bounds.minX).toBeCloseTo(MIN_SPAN)
    expect(events.filter((e) => e.type === 'coinExpired')).toHaveLength(shrinks.length + 1)
    expect(end && end.type === 'roundEnd' && end.cause).toBe('coin')
  })
  it('a round that ends drops its rockets, and holes cut while dying still open', () => {
    const game = new Game(seeded(8))
    land(game)
    game.roundTime = 40
    game.step(FRAME, 0, 0)
    const g = game as unknown as { die(c: string): void; spawnMeteor(x: number, z: number): void }
    game.rockets.push({ id: 999, state: 'flight', t: 0.2, warn: 1.5, x: 1, z: 1, sx: 3, sz: 3 } as Game['rockets'][number])
    game.ball.x = game.ball.z = 0
    g.spawnMeteor(1.5, 0)
    g.die('fell')
    expect(game.rockets).toHaveLength(0)
    for (let t = 0; t < 3; t += FRAME) game.step(FRAME, 0, 0)
    expect(game.phase).toBe('recovering')
    expect(game.pits).toHaveLength(1)
    expect(game.pits[0].age).toBeGreaterThan(PIT_OPEN)
  })

  it('black holes and ice on a strip that breaks away go with it', () => {
    const game = new Game(seeded(9))
    land(game)
    game.roundTime = 110
    game.step(FRAME, 0, 0)
    game.drainEvents()
    const g = game as unknown as { penalize(): void }
    game.holes = [{ id: 901, x: game.bounds.maxX - 0.9, z: 0, age: 0, life: 8, pull: 7 }]
    game.ice = [{ id: 902, x: 0, z: game.bounds.minZ + 0.6, r: 0.5, age: 0 } as Game['ice'][number]]
    for (let i = 0; i < 3; i++) {
      g.penalize()
      for (let t = 0; t < 0.5; t += FRAME) {
        game.ball.x = game.ball.z = game.ball.vx = game.ball.vz = 0
        game.step(FRAME, 0, 0)
      }
    }
    // New hazards may spawn meanwhile; the two on the lost strip are gone
    expect(game.holes.some((h) => h.id === 901)).toBe(false)
    expect(game.ice.some((p) => p.id === 902)).toBe(false)
  })

  it('coins on the smallest plate land as far from the ball as the plate allows', () => {
    const game = new Game(seeded(10))
    land(game)
    game.roundTime = 300
    game.step(FRAME, 0, 0)
    const g = game as unknown as { penalize(): void; spawnCoin(s: string, bonus: boolean): void }
    for (let i = 0; i < 5; i++) {
      g.penalize()
      for (let t = 0; t < 0.5; t += FRAME) {
        game.ball.x = game.ball.z = game.ball.vx = game.ball.vz = 0
        game.coinList = []
        game.meteors = []
        game.step(FRAME, 0, 0)
      }
    }
    expect(game.bounds.maxX - game.bounds.minX).toBeCloseTo(MIN_SPAN)
    game.ball.x = 0.3
    game.ball.z = 0.2
    let nearest = Infinity
    for (let i = 0; i < 30; i++) {
      game.coinList = []
      g.spawnCoin('drop', false)
      const c = game.coinList[0]
      nearest = Math.min(nearest, Math.hypot(c.tx - 0.3, c.tz - 0.2))
    }
    // Before the fix, most coins landed within 0.4 of the ball
    expect(nearest).toBeGreaterThan(0.6)
  })

  it('a missed gold-rush coin costs nothing', () => {
    const game = new Game(seeded(7))
    land(game)
    const bonus: Coin = { id: 999, spawn: 'drop', state: 'grounded', x: 1.5, z: 1.5, sx: 1.5, sz: 1.5, tx: 1.5, tz: 1.5, t: 0, arrive: 0.9, life: 0.5, bonus: true }
    game.coinList.push(bonus)
    for (let t = 0; t < 1; t += FRAME) {
      game.ball.x = game.ball.z = 0
      game.ball.vx = game.ball.vz = 1
      game.step(FRAME, 0, 0)
    }
    expect(game.phase).toBe('playing')
    expect(game.coinList.includes(bonus)).toBe(false)
  })

  it('black holes wait until the ball is clear, then swallow it', () => {
    const game = new Game(seeded(8))
    land(game)
    game.holes.push({ id: 500, x: 0.5, z: 0, age: HOLE_OPEN - 0.1, life: 8, pull: 6 })
    // Sitting on the hole while it opens: it holds off arming
    for (let t = 0; t < 0.5; t += FRAME) {
      game.ball.x = 0.5
      game.ball.z = 0
      game.ball.vx = game.ball.vz = 1
      game.step(FRAME, 0, 0)
    }
    expect(game.phase).toBe('playing')
    expect(Game.holeActive(game.holes[0])).toBe(false)

    // Roll away so it arms, then roll right back in
    game.ball.x = -1.5
    for (let t = 0; t < 0.3; t += FRAME) game.step(FRAME, 0, 0)
    expect(Game.holeActive(game.holes[0])).toBe(true)
    game.ball.x = 0.5
    game.ball.z = 0
    game.ball.vx = game.ball.vz = 0
    game.step(FRAME, 0, 0)
    expect(game.phase).toBe('recovering')
    expect(game.deathCause).toBe('hole')
  })

  it('the sweeper arm shoves the ball but leaves the hub alone', () => {
    const game = new Game(seeded(9))
    land(game)
    game.sweeper = { state: 'active', t: 0, angle: 0, omega: 1, duration: 8 }
    game.ball.x = 1.5
    game.ball.z = 0.02
    game.ball.vx = game.ball.vz = 0
    game.step(FRAME, 0, 0)
    expect(game.ball.vz).toBeGreaterThan(1)

    game.sweeper = { state: 'active', t: 0, angle: 0, omega: 1, duration: 8 }
    game.ball.x = 0.2
    game.ball.z = 0
    game.ball.vx = game.ball.vz = 0
    game.step(FRAME, 0, 0)
    expect(Math.abs(game.ball.vz)).toBeLessThan(0.1)
  })

  it('a rocket blast kicks the ball away and blows a hole the ball can fall through', () => {
    const game = new Game(seeded(10))
    land(game)
    game.roundTime = 75   // rockets level: holes allowed
    game.step(FRAME, 0, 0)
    game.drainEvents()
    game.meteors = []
    game.rockets = []
    game.rockets.push({ id: 600, state: 'flight', t: ROCKET_FLIGHT - FRAME / 2, warn: 1.5, x: 1, z: 0, sx: 6, sz: 0 })
    game.ball.x = 1.6
    game.ball.z = 0
    game.ball.vx = game.ball.vz = 0
    game.step(FRAME, 0, 0)
    const blast = game.drainEvents().find((e) => e.type === 'rocketBlast')
    expect(blast).toMatchObject({ type: 'rocketBlast', pit: true })
    expect(game.ball.vx).toBeGreaterThan(1)
    expect(game.pits).toHaveLength(1)

    // Once the hole has opened, rolling into its middle drops the ball through
    for (let t = 0; t < PIT_OPEN + 0.1; t += FRAME) {
      game.ball.x = -1
      game.ball.z = 0
      game.ball.vx = game.ball.vz = 1
      game.step(FRAME, 0, 0)
    }
    expect(game.phase).toBe('playing')
    game.ball.x = 1
    game.ball.z = 0
    game.ball.vx = game.ball.vz = 0
    game.step(FRAME, 0, 0)
    expect(game.phase).toBe('recovering')
    expect(game.deathCause).toBe('pit')
  })

  it('unlocks hazards level by level', () => {
    expect(levelForTime(0)).toBe(1)
    expect(levelForTime(14)).toBe(2)
    expect(levelParams(1).gustInterval).toBeNull()
    expect(levelParams(2).gustInterval).not.toBeNull()
    expect(levelParams(2).pierceInterval).toBeNull()
    expect(levelParams(2).maxPits).toBe(0)
    expect(levelParams(3).pierceInterval).not.toBeNull()
    expect(levelParams(9).maxPits).toBeGreaterThan(levelParams(3).maxPits)
    expect(levelParams(3).iceInterval).toBeNull()
    expect(levelParams(4).iceInterval).not.toBeNull()
    expect(levelParams(3).rushInterval).toBeNull()
    expect(levelParams(4).rushInterval).not.toBeNull()
    expect(levelParams(5).showerInterval).not.toBeNull()
    expect(levelParams(5).rocketInterval).toBeNull()
    expect(levelParams(6).rocketInterval).not.toBeNull()
    expect(levelParams(8).calmAllowance).toBeLessThan(levelParams(1).calmAllowance)
    expect(levelParams(1).coinSpawns).toEqual(['drop'])
    expect(levelParams(3).coinSpawns).toEqual(['drop', 'toss', 'roll'])
    expect(levelParams(2).maxCoins).toBe(1)
    expect(levelParams(3).maxCoins).toBe(2)
    expect(levelParams(8).maxCoins).toBe(3)
    expect(levelParams(24).coinTime).toBeLessThan(1)
    expect(levelParams(7).holeInterval).toBeNull()
    expect(levelParams(8).holeInterval).not.toBeNull()
    expect(levelParams(8).sweepInterval).toBeNull()
    expect(levelParams(9).sweepInterval).not.toBeNull()
    expect(levelParams(12).coinTime).toBeLessThan(levelParams(1).coinTime)
  })

  it('meteors punch holes through the plate, more and more but never shrinking it', () => {
    const game = new Game(seeded(5))
    land(game)
    game.roundTime = 200   // jump to a late level
    let through = 0
    for (let t = 0; t < 120; t += FRAME) {
      game.ball.x = game.ball.z = 0
      game.ball.vx = game.ball.vz = 1
      game.rockets = []
      game.coinList = []
      game.holes = []
      game.sweeper = null
      // Only the hole-punching meteors, which land away from the ball
      game.params.showerInterval = null
      game.calm = 0
      game.step(FRAME, 0, 0)
      for (const e of game.drainEvents()) if (e.type === 'meteorImpact' && e.pit) through++
    }
    expect(game.phase).toBe('playing')
    expect(game.pits.length).toBe(through)
    expect(game.pits.length).toBeGreaterThan(3)
    expect(game.pits.length).toBeLessThanOrEqual(game.params.maxPits)
    // Holes never overlap each other
    for (const a of game.pits) {
      for (const b of game.pits) {
        if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(a.r + b.r)
      }
    }
    const b = game.bounds
    expect(b.maxX - b.minX).toBeCloseTo(5)
    expect(b.maxZ - b.minZ).toBeCloseTo(5)
  })

  it('early meteors bounce and roll instead of making holes', () => {
    const game = new Game(seeded(6))
    land(game)
    game['spawnMeteor'](1, 1)
    for (let t = 0; t < 2; t += FRAME) {
      game.ball.x = -1
      game.ball.vx = game.ball.vz = 1
      game.step(FRAME, 0, 0)
    }
    expect(game.pits).toHaveLength(0)
    expect(game.meteors[0]?.state).toBe('rolling')
  })
})

describe('bot playtest', () => {
  it('a good simulated player survives a while but cannot last forever', () => {
    const runs = Array.from({ length: 24 }, (_, i) => playRound(i + 1))
    const seconds = runs.map((r) => r.seconds).sort((a, b) => a - b)
    const median = seconds[seconds.length >> 1]
    console.log('[playtest] survival s:', seconds.map((s) => s.toFixed(0)).join(' '),
      '| levels:', runs.map((r) => r.level).join(' '),
      '| median coins:', runs.map((r) => r.coins).sort((a, b) => a - b)[runs.length >> 1])

    expect(seconds.every((s) => Number.isFinite(s))).toBe(true)
    expect(median).toBeGreaterThan(20)
    expect(median).toBeLessThan(180)
  })
})
