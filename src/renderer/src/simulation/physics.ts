const GRAVITY = 9.81
const GRAVITY_SCALE = 5.5
export const FIXED_DT = 1 / 120

/**
 * Ball tuning, set live from the tuning panel (F2).
 * friction: speed lost per second as a rate. The default 0.5 (picked with the
 *   sensor) loses ~39 % of the speed each second (time constant 2 s): the ball
 *   keeps some momentum. 1.8 stops it within about half a second; 0.36 (the
 *   original feel) keeps it rolling for ~3 s and feels heavy and late.
 * weight: divides the push a tilt gives; 2 = half the acceleration, sluggish.
 */
export interface BallTuning {
  friction: number
  weight: number
}
export const DEFAULT_TUNING: BallTuning = { friction: 0.5, weight: 1 }
export const FRICTION_RANGE: [number, number] = [0.2, 5]
export const WEIGHT_RANGE: [number, number] = [0.4, 3]

/** Velocity multiplier per fixed step for a friction rate per second. */
export function stepFriction(friction: number): number {
  return Math.exp(-friction * FIXED_DT)
}

const FRICTION = stepFriction(DEFAULT_TUNING.friction)

/** Tilt acceleration per radian-sine at gravityScale 1 */
export const TILT_ACCEL = GRAVITY * GRAVITY_SCALE

/** XZ boundary at which the ball is considered to have left the platform */
// The sphere must stay fully on the 5-unit platform (half width minus radius).
export const PLATFORM_FALL_THRESHOLD = 2.2

export interface PhysicsState {
  x: number
  z: number
  vx: number
  vz: number
  accumulator: number
}

/** Local surface response: a patch that pushes and slows the ball differently. */
export interface Surface {
  accelScale: number
  friction: number
}

/** Everything outside the player's tilt that pushes on a body. */
export interface PhysicsEnv {
  /** Constant external acceleration (wind) */
  ax: number
  az: number
  /** Multiplier on tilt acceleration (difficulty ramp, heavy bodies) */
  gravityScale: number
  friction: number
  surface?: (x: number, z: number) => Surface | null
}

export const DEFAULT_ENV: PhysicsEnv = { ax: 0, az: 0, gravityScale: 1, friction: FRICTION }

export function createPhysicsState(): PhysicsState {
  return { x: 0, z: 0, vx: 0, vz: 0, accumulator: 0 }
}

export function stepPhysics(
  state: PhysicsState,
  rollRad: number,
  pitchRad: number,
  dt: number,
  rollingSpeed = 1,
  env: PhysicsEnv = DEFAULT_ENV
): void {
  // Scale simulation time so existing momentum responds to the slider immediately.
  state.accumulator += dt * rollingSpeed

  const tiltX = -Math.sin(rollRad) * TILT_ACCEL * env.gravityScale
  const tiltZ =  Math.sin(pitchRad) * TILT_ACCEL * env.gravityScale

  while (state.accumulator >= FIXED_DT) {
    const surface = env.surface?.(state.x, state.z)
    const accelScale = surface ? surface.accelScale : 1
    const friction = surface ? surface.friction : env.friction

    state.vx += (tiltX * accelScale + env.ax) * FIXED_DT
    state.vz += (tiltZ * accelScale + env.az) * FIXED_DT

    state.vx *= friction
    state.vz *= friction

    state.x += state.vx * FIXED_DT
    state.z += state.vz * FIXED_DT

    state.accumulator -= FIXED_DT
  }
}
