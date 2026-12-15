import * as THREE from 'three'

/** The plate as a solid box in platform-local space. */
export interface Slab {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
  top: number
  bottom: number
}

const SUBSTEP = 1 / 240
/** Speed the lost ball keeps toward the edge, so it never rolls back on */
const MIN_OUTWARD = 0.6
/** Contact must be gone this long before the ball counts as airborne */
const FREE_AFTER = 0.04

/**
 * The ball going over the edge, simulated instead of animated.
 *
 * While it touches the plate it lives in platform-local space: it keeps
 * rolling under the board's tilt, then pivots around the edge (or corner) it
 * reaches, because the contact point becomes the closest point of the plate.
 * Once it has lost contact it is handed to world space, keeps the speed and
 * spin it left with and falls under the same gravity that rolls it.
 */
export class BallFall {
  readonly pos = new THREE.Vector3()
  readonly vel = new THREE.Vector3()
  /** Angular velocity, rad/s, in the same frame as pos */
  readonly spin = new THREE.Vector3()
  /** false once the ball has left the plate: pos/vel/spin are then world space */
  attached = true
  /** The ball centre is still above the plate top (not yet past the edge) */
  overPlate = true
  /** 0..1: how much of a contact shadow the plate can still catch */
  shadow = 1

  private outX = 0
  private outZ = 0
  private sinceContact = 0
  private readonly closest = new THREE.Vector3()
  private readonly normal = new THREE.Vector3()

  constructor(readonly radius: number) {}

  /** Start from where the round was lost; slab gives the edge it is leaving by. */
  start(x: number, z: number, vx: number, vz: number, slab: Slab): void {
    this.pos.set(x, slab.top + this.radius, z)
    this.vel.set(vx, 0, vz)
    this.spin.set(vz / this.radius, 0, -vx / this.radius)
    this.attached = true
    this.overPlate = true
    this.shadow = 1
    this.sinceContact = 0
    // Outward: toward the nearest edge, or both edges at a corner
    const dx = Math.min(x - slab.minX, slab.maxX - x)
    const dz = Math.min(z - slab.minZ, slab.maxZ - z)
    const near = Math.min(dx, dz) + this.radius * 0.5
    this.outX = dx <= near ? (x - slab.minX < slab.maxX - x ? -1 : 1) : 0
    this.outZ = dz <= near ? (z - slab.minZ < slab.maxZ - z ? -1 : 1) : 0
    const n = Math.hypot(this.outX, this.outZ) || 1
    this.outX /= n
    this.outZ /= n
  }

  /**
   * Advance while touching the plate. gravity is in platform-local space;
   * friction is the ball's rolling friction rate per second.
   * Returns true once the ball is airborne and should switch to world space.
   */
  stepAttached(dt: number, gravity: THREE.Vector3, friction: number, slab: Slab): boolean {
    const r = this.radius
    let t = dt
    while (t > 1e-9) {
      const h = Math.min(SUBSTEP, t)
      t -= h
      const p = this.pos
      const v = this.vel
      v.addScaledVector(gravity, h)

      // The round is lost: however the board tilts, the ball goes over
      const out = v.x * this.outX + v.z * this.outZ
      if (out < MIN_OUTWARD) {
        v.x += this.outX * (MIN_OUTWARD - out)
        v.z += this.outZ * (MIN_OUTWARD - out)
      }
      p.addScaledVector(v, h)

      // Contact with the closest point of the plate box
      const c = this.closest.set(
        Math.min(slab.maxX, Math.max(slab.minX, p.x)),
        Math.min(slab.top, Math.max(slab.bottom, p.y)),
        Math.min(slab.maxZ, Math.max(slab.minZ, p.z))
      )
      const n = this.normal.subVectors(p, c)
      const d = n.length()
      if (d < r && d > 1e-9) {
        n.divideScalar(d)
        p.copy(c).addScaledVector(n, r)
        const vn = v.dot(n)
        if (vn < 0) v.addScaledVector(n, -vn)
        if (n.y > 0.999) {
          const k = Math.exp(-friction * h)
          v.x *= k
          v.z *= k
        }
        // Rolling without slipping about the contact point
        this.spin.crossVectors(n, v).divideScalar(r)
        this.sinceContact = 0
      } else {
        this.sinceContact += h
      }
    }

    const p = this.pos
    this.overPlate = p.x > slab.minX && p.x < slab.maxX && p.z > slab.minZ && p.z < slab.maxZ
    const inset = Math.min(p.x - slab.minX, slab.maxX - p.x, p.z - slab.minZ, slab.maxZ - p.z)
    this.shadow = Math.max(0, Math.min(1, inset / r))
    return this.sinceContact >= FREE_AFTER
  }

  /** Hand over to world space using the platform's current transform. */
  detach(platform: THREE.Object3D): void {
    platform.updateMatrixWorld()
    this.pos.applyMatrix4(platform.matrixWorld)
    this.vel.applyQuaternion(platform.quaternion)
    this.spin.applyQuaternion(platform.quaternion)
    this.attached = false
    this.shadow = 0
  }

  /** Free fall in world space: the speed and spin it left with, plus gravity. */
  stepFree(dt: number, gravity: number): void {
    this.vel.y -= gravity * dt
    this.pos.addScaledVector(this.vel, dt)
  }
}

/** Turn quat by angular velocity spin (rad/s) over dt. */
export function spinQuaternion(quat: THREE.Quaternion, spin: THREE.Vector3, dt: number, tmpAxis: THREE.Vector3, tmpQuat: THREE.Quaternion): void {
  const w = spin.length()
  if (w < 1e-6) return
  tmpAxis.copy(spin).divideScalar(w)
  tmpQuat.setFromAxisAngle(tmpAxis, w * dt)
  quat.premultiply(tmpQuat)
}
