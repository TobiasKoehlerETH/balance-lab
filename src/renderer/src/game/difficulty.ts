import type { CoinSpawn } from './Game'

/** Seconds of survival per level. */
export const LEVEL_DURATION = 13
export const MAX_LEVEL = 12

export interface LevelParams {
  /** Multiplier on tilt acceleration — the board gets twitchier */
  gravityScale: number
  /** Seconds of stillness before a meteor is sent at the ball */
  calmAllowance: number
  /** Meteor warning time before impact */
  meteorWarn: number
  /** Velocity kick at the impact point */
  meteorStrength: number
  /** null = no gusts at this level */
  gustInterval: number | null
  gustStrength: number
  iceInterval: number | null
  crumbleInterval: number | null
  /** Meteors that fall regardless of stillness */
  showerInterval: number | null
  /** Seconds to grab a coin after it lands, before it costs the round */
  coinTime: number
  /** How many coins can be waiting at once */
  maxCoins: number
  /** Delay before an extra coin drops while another is still out */
  coinStagger: number
  /** Coins land at least / at most this far from the ball */
  coinMinDist: number
  coinMaxDist: number
  /** Ways a coin may arrive at this level */
  coinSpawns: CoinSpawn[]
  /** Gold rush: a burst of bonus coins */
  rushInterval: number | null
  holeInterval: number | null
  /** Pull at the rim of a black hole's core */
  holePull: number
  sweepInterval: number | null
  /** Radians per second */
  sweepSpeed: number
  sweepTime: number
  /** null = no rockets at this level */
  rocketInterval: number | null
  /** Lock-on time before a rocket launches */
  rocketWarn: number
  rocketStrength: number
}

export interface LevelIntro {
  title: string
  subtitle: string
}

const INTROS: Record<number, LevelIntro> = {
  1: { title: 'LEVEL 1', subtitle: 'Grab every coin before its timer runs out.' },
  2: { title: 'WIND', subtitle: 'Gusts incoming · coins get thrown in' },
  3: { title: 'CRUMBLE', subtitle: 'The platform keeps shrinking · coins roll in' },
  4: { title: 'ICE', subtitle: 'Slippery patches · gold rushes' },
  5: { title: 'METEOR SHOWER', subtitle: 'Keep moving' },
  6: { title: 'ROCKETS', subtitle: 'Move when the crosshair locks · they blow holes in the plate' },
  7: { title: 'TWIN COINS', subtitle: 'Two at once. Pick your route.' },
  8: { title: 'BLACK HOLES', subtitle: 'Don’t get pulled in' },
  9: { title: 'SWEEPER', subtitle: 'Hide in the middle or ride it' },
}

export function levelForTime(seconds: number): number {
  return Math.min(MAX_LEVEL, 1 + Math.floor(seconds / LEVEL_DURATION))
}

export function levelIntro(level: number): LevelIntro {
  return INTROS[level] ?? { title: `LEVEL ${level}`, subtitle: 'Everything gets harder' }
}

export function levelParams(level: number): LevelParams {
  const n = level - 1
  return {
    gravityScale: Math.min(1.3, 1 + 0.03 * n),
    calmAllowance: Math.max(1.6, 3.5 - 0.25 * n),
    meteorWarn: Math.max(0.85, 1.3 - 0.05 * n),
    meteorStrength: Math.min(7, 3.2 + 0.35 * n),
    gustInterval: level >= 2 ? Math.max(2.2, 6 - 0.5 * (level - 2)) : null,
    gustStrength: Math.min(9, 3.5 + 0.6 * Math.max(0, level - 2)),
    iceInterval: level >= 4 ? 11 : null,
    crumbleInterval: level >= 3 ? Math.max(6, 12 - 1.2 * (level - 3)) : null,
    showerInterval: level >= 5 ? Math.max(2.5, 8 - (level - 5)) : null,
    // Level 1 gets extra time while the player learns the board
    coinTime: Math.max(2.5, 4.5 - 0.2 * n) + (level === 1 ? 1.5 : 0),
    maxCoins: level >= 7 ? 2 : 1,
    coinStagger: Math.max(1.5, 3 - 0.2 * Math.max(0, level - 7)),
    coinMinDist: 1.1,
    coinMaxDist: Math.min(4, 2.2 + 0.2 * n),
    coinSpawns: (['drop', 'toss', 'roll'] as CoinSpawn[]).slice(0, Math.min(3, level)),
    rushInterval: level >= 4 ? 24 : null,
    holeInterval: level >= 8 ? Math.max(6, 11 - (level - 8)) : null,
    holePull: Math.min(9, 6 + 0.5 * Math.max(0, level - 8)),
    sweepInterval: level >= 9 ? Math.max(9, 15 - (level - 9)) : null,
    sweepSpeed: Math.min(1.4, 0.8 + 0.12 * Math.max(0, level - 9)),
    sweepTime: 8,
    rocketInterval: level >= 6 ? Math.max(4.5, 9.5 - 0.8 * (level - 6)) : null,
    rocketWarn: Math.max(1.1, 1.7 - 0.08 * Math.max(0, level - 6)),
    rocketStrength: Math.min(7, 3.6 + 0.4 * Math.max(0, level - 6)),
  }
}
