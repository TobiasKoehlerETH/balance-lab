/** Seconds of survival per level. */
export const LEVEL_DURATION = 15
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
}

export interface LevelIntro {
  title: string
  subtitle: string
}

const INTROS: Record<number, LevelIntro> = {
  1: { title: 'LEVEL 1', subtitle: 'Collect the orbs. Don’t get comfortable.' },
  2: { title: 'WIND', subtitle: 'Gusts incoming' },
  3: { title: 'ICE', subtitle: 'Slippery patches' },
  4: { title: 'CRUMBLE', subtitle: 'The edges are going' },
  5: { title: 'METEOR SHOWER', subtitle: 'Keep moving' },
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
    iceInterval: level >= 3 ? 11 : null,
    crumbleInterval: level >= 4 ? Math.max(9, 18 - 2 * (level - 4)) : null,
    showerInterval: level >= 5 ? Math.max(2.5, 8 - (level - 5)) : null,
  }
}
