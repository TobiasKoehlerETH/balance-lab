import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { BallFall, Slab } from '../src/renderer/src/simulation/fall'

const R = 0.25
const slab = (): Slab => ({ minX: -2.5, maxX: 2.5, minZ: -2.5, maxZ: 2.5, top: 0.04, bottom: -0.04 })
const G = 54

/** Run until airborne; returns the frames it took and the path of the centre. */
function runAttached(f: BallFall, gravity: THREE.Vector3, s = slab(), maxFrames = 600) {
  const path: THREE.Vector3[] = []
  for (let i = 0; i < maxFrames; i++) {
    const free = f.stepAttached(1 / 60, gravity, 0.5, s)
    path.push(f.pos.clone())
    if (free) return { frames: i + 1, path }
  }
  return { frames: -1, path }
}

describe('ball going over the edge', () => {
  it('rolls on until its centre is past the edge before it drops', () => {
    const f = new BallFall(R)
    f.start(2.2, 0, 1.5, 0, slab())
    const { frames, path } = runAttached(f, new THREE.Vector3(0, -G, 0))
    expect(frames).toBeGreaterThan(0)
    // While the centre is still above the plate it stays on top of it
    for (const p of path) {
      if (p.x < 2.5) expect(p.y).toBeGreaterThan(0.04 + R - 1e-3)
    }
    // It leaves the plate only once it is clear of the edge
    expect(f.pos.x).toBeGreaterThan(2.5)
  })

  it('tips around the edge: it dips below rolling height while still touching', () => {
    const f = new BallFall(R)
    f.start(2.4, 0, 0.3, 0, slab())
    const { path } = runAttached(f, new THREE.Vector3(0, -G, 0))
    const pivoting = path.filter((p) => p.x > 2.5 && p.y > 0.04 && p.y < 0.04 + R - 0.01)
    expect(pivoting.length).toBeGreaterThan(0)
    // Never into the plate: the centre stays a radius from its nearest point
    for (const p of path) {
      const cx = Math.min(2.5, Math.max(-2.5, p.x))
      const cy = Math.min(0.04, Math.max(-0.04, p.y))
      expect(Math.hypot(p.x - cx, p.y - cy)).toBeGreaterThan(R - 1e-3)
    }
  })

  it('still leaves when the board tilts it back toward the middle', () => {
    const f = new BallFall(R)
    f.start(2.2, 0, 0.1, 0, slab())
    // Tilted 10 degrees against it: gravity pulls it inward along the plate
    const a = THREE.MathUtils.degToRad(10)
    const { frames } = runAttached(f, new THREE.Vector3(-Math.sin(a) * G, -Math.cos(a) * G, 0))
    expect(frames).toBeGreaterThan(0)
    expect(f.pos.x).toBeGreaterThan(2.5)
  })

  it('goes off a corner diagonally', () => {
    const f = new BallFall(R)
    f.start(2.25, -2.25, 0.8, -0.8, slab())
    runAttached(f, new THREE.Vector3(0, -G, 0))
    expect(f.pos.x).toBeGreaterThan(2.5)
    expect(f.pos.z).toBeLessThan(-2.5)
  })

  it('keeps its speed and spin in free fall and drops under gravity', () => {
    const f = new BallFall(R)
    f.start(2.2, 0, 2, 0, slab())
    runAttached(f, new THREE.Vector3(0, -G, 0))
    f.detach(new THREE.Object3D())
    const spin = f.spin.clone()
    const vx = f.vel.x
    const y0 = f.pos.y
    const vy0 = f.vel.y
    for (let i = 0; i < 30; i++) f.stepFree(1 / 60, G)
    expect(f.spin.equals(spin)).toBe(true)
    expect(f.vel.x).toBeCloseTo(vx, 9)
    expect(f.vel.y).toBeCloseTo(vy0 - G * 0.5, 6)
    expect(f.pos.y).toBeLessThan(y0 - 5)
    // Rolling right means spinning about -z
    expect(spin.z).toBeLessThan(0)
  })
})
