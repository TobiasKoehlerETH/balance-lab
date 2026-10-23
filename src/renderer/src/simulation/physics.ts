const GRAVITY = 9.81
const GRAVITY_SCALE = 5.5
// Keep momentum longer so a late correction cannot immediately stop the sphere.
const FRICTION = 0.997   // velocity multiplier per fixed step
export const FIXED_DT = 1 / 120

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

/** Local surface response, e.g. an ice patch. */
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
