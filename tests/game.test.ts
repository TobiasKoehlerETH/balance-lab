import { describe, expect, it } from 'vitest'
import { Game, GameEvent, DROP_DURATION } from '../src/renderer/src/game/Game'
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
function playRound(seed: number, maxSeconds = 600): { seconds: number; score: number; level: number } {
  const rng = seeded(seed)
  const game = new Game(rng)
  const bot = new Bot({ rng: seeded(seed + 99), reactionDelay: 0.18, tremorDeg: 1 })
  land(game)
  while (game.phase === 'playing' && game.roundTime < maxSeconds) {
    bot.update(game, FRAME)
    game.step(FRAME, bot.roll, bot.pitch)
    for (const e of game.drainEvents()) {
      if (e.type === 'roundEnd') return { seconds: e.seconds, score: e.score, level: e.level }
    }
  }
  return { seconds: Infinity, score: game.score, level: game.level }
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

  it('collecting orbs builds a combo', () => {
    const game = new Game(seeded(4))
    land(game)
    let combo = 0
    for (let i = 0; i < 300 && combo < 3; i++) {
      if (game.orb) {
        game.ball.x = game.orb.x
        game.ball.z = game.orb.z
      }
      game.step(FRAME, 0, 0)
      for (const e of game.drainEvents()) if (e.type === 'orb') combo = e.combo
    }
    expect(combo).toBe(3)
  })

  it('unlocks hazards level by level', () => {
    expect(levelForTime(0)).toBe(1)
    expect(levelForTime(15)).toBe(2)
    expect(levelParams(1).gustInterval).toBeNull()
    expect(levelParams(2).gustInterval).not.toBeNull()
    expect(levelParams(3).iceInterval).not.toBeNull()
    expect(levelParams(4).crumbleInterval).not.toBeNull()
    expect(levelParams(5).showerInterval).not.toBeNull()
    expect(levelParams(8).calmAllowance).toBeLessThan(levelParams(1).calmAllowance)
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
      '| median score:', runs.map((r) => r.score).sort((a, b) => a - b)[runs.length >> 1])

    expect(seconds.every((s) => Number.isFinite(s))).toBe(true)
    expect(median).toBeGreaterThan(20)
    expect(median).toBeLessThan(180)
  })
})
