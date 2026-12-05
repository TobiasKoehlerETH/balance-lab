import { describe, expect, it } from 'vitest'
import { Game, GameEvent, DROP_DURATION, HOLE_OPEN, PIT_OPEN, ROCKET_FLIGHT, Coin } from '../src/renderer/src/game/Game'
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

  it('a coin left lying too long ends the round', () => {
    const game = new Game(seeded(6))
    land(game)
    const events: GameEvent[] = []
    for (let t = 0; t < 12 && game.phase === 'playing'; t += FRAME) {
      // Keep the ball moving in a small circle, nowhere near collecting anything
      game.ball.x = Math.cos(t * 3) * 0.2
      game.ball.z = Math.sin(t * 3) * 0.2
      game.ball.vx = game.ball.vz = 1
      game.coinList.forEach((c) => { c.tx = c.x = 1.8; c.tz = c.z = 1.8 })
      game.step(FRAME, 0, 0)
      events.push(...game.drainEvents())
    }
    const end = events.find((e) => e.type === 'roundEnd')
    expect(events.some((e) => e.type === 'coinExpired')).toBe(true)
    expect(end && end.type === 'roundEnd' && end.cause).toBe('coin')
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
    expect(levelParams(2).crumbleInterval).toBeNull()
    expect(levelParams(3).crumbleInterval).not.toBeNull()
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
    expect(levelParams(6).maxCoins).toBe(1)
    expect(levelParams(7).maxCoins).toBe(2)
    expect(levelParams(7).holeInterval).toBeNull()
    expect(levelParams(8).holeInterval).not.toBeNull()
    expect(levelParams(8).sweepInterval).toBeNull()
    expect(levelParams(9).sweepInterval).not.toBeNull()
    expect(levelParams(12).coinTime).toBeLessThan(levelParams(1).coinTime)
  })

  it('crumbling shrinks the platform but never below a playable size', () => {
    const game = new Game(seeded(5))
    land(game)
    game.roundTime = 200   // jump to a late level
    for (let t = 0; t < 120; t += FRAME) {
      game.ball.x = (game.bounds.minX + game.bounds.maxX) / 2
      game.ball.z = (game.bounds.minZ + game.bounds.maxZ) / 2
      game.ball.vx = game.ball.vz = 1
      game.meteors = []
      game.coinList = []
      game.holes = []
      game.sweeper = null
      game.step(FRAME, 0, 0)
      game.drainEvents()
    }
    const b = game.bounds
    expect(b.maxX - b.minX).toBeLessThan(5)
    expect(b.maxX - b.minX).toBeGreaterThanOrEqual(2.6 - 1e-9)
    expect(b.maxZ - b.minZ).toBeGreaterThanOrEqual(2.6 - 1e-9)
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
