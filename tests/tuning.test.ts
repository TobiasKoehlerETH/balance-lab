import { describe, expect, it } from 'vitest'
import { createPhysicsState, stepPhysics, stepFriction, DEFAULT_ENV, PhysicsEnv } from '../src/renderer/src/simulation/physics'

/** Speed after rolling down a fixed 5° tilt for `seconds`. */
function speedAfter(seconds: number, friction: number, weight: number): number {
  const ball = createPhysicsState()
  const env: PhysicsEnv = { ...DEFAULT_ENV, gravityScale: 1 / weight, friction: stepFriction(friction) }
  for (let t = 0; t < seconds; t += 1 / 60) stepPhysics(ball, 5 * Math.PI / 180, 0, 1 / 60, 1, env)
  return Math.hypot(ball.vx, ball.vz)
}

describe('ball tuning', () => {
  it('a heavier ball picks up speed more slowly', () => {
    expect(speedAfter(0.3, 1.8, 2)).toBeCloseTo(speedAfter(0.3, 1.8, 1) / 2, 5)
  })

  it('more friction means a lower top speed, reached sooner', () => {
    const slippery = speedAfter(5, 0.5, 1)
    const grippy = speedAfter(5, 3, 1)
    expect(grippy).toBeLessThan(slippery / 3)
    // With friction 3 the ball is at its top speed within a second
    expect(speedAfter(1.5, 3, 1)).toBeCloseTo(grippy, 1)
  })

  it('friction is a rate per second: 1.8 is the 0.985 per step used before the panel', () => {
    expect(stepFriction(1.8)).toBeCloseTo(0.985, 3)
  })
})
