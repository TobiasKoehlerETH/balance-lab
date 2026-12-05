import * as THREE from 'three'

const MAX_PARTICLES = 1536

/**
 * One pooled, additive point cloud for every effect (sparks, dust, wind streaks,
 * orb bursts). Fixed-size typed arrays, no per-frame allocation.
 */
export class Particles {
  readonly object: THREE.Points
  private readonly positions = new Float32Array(MAX_PARTICLES * 3)
  private readonly colors = new Float32Array(MAX_PARTICLES * 3)
  private readonly velocity = new Float32Array(MAX_PARTICLES * 3)
  private readonly baseColor = new Float32Array(MAX_PARTICLES * 3)
  private readonly life = new Float32Array(MAX_PARTICLES)
  private readonly maxLife = new Float32Array(MAX_PARTICLES)
  private readonly gravity = new Float32Array(MAX_PARTICLES)
  private readonly geometry: THREE.BufferGeometry
  private cursor = 0
  private alive = 0

  constructor() {
    this.geometry = new THREE.BufferGeometry()
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage))
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 3).setUsage(THREE.DynamicDrawUsage))
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 50)

    const material = new THREE.PointsMaterial({
      size: 0.06,
      sizeAttenuation: true,
      vertexColors: true,
      depthWrite: false,
      transparent: true,
      blending: THREE.AdditiveBlending
    })
    this.object = new THREE.Points(this.geometry, material)
    this.object.renderOrder = 2
    this.object.frustumCulled = false
  }

  emit(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    color: THREE.Color, lifetime: number, gravity = 0
  ): void {
    const i = this.cursor
    this.cursor = (this.cursor + 1) % MAX_PARTICLES
    const k = i * 3
    this.positions[k] = x
    this.positions[k + 1] = y
    this.positions[k + 2] = z
    this.velocity[k] = vx
    this.velocity[k + 1] = vy
    this.velocity[k + 2] = vz
    this.baseColor[k] = color.r
    this.baseColor[k + 1] = color.g
    this.baseColor[k + 2] = color.b
    this.life[i] = lifetime
    this.maxLife[i] = lifetime
    this.gravity[i] = gravity
  }

  /** Radial burst on the deck plane, with some upward pop. */
  burst(x: number, y: number, z: number, count: number, speed: number, color: THREE.Color, lifetime: number, up = 1): void {
    for (let n = 0; n < count; n++) {
      const a = Math.random() * Math.PI * 2
      const s = speed * (0.4 + Math.random() * 0.6)
      this.emit(x, y, z, Math.cos(a) * s, up * (0.5 + Math.random()) * speed * 0.6, Math.sin(a) * s,
        color, lifetime * (0.6 + Math.random() * 0.4), up > 0 ? 6 : 0)
    }
  }

  update(dt: number): void {
    let alive = 0
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const k = i * 3
      if (this.life[i] <= 0) {
        if (this.colors[k] !== 0 || this.colors[k + 1] !== 0 || this.colors[k + 2] !== 0) {
          this.colors[k] = this.colors[k + 1] = this.colors[k + 2] = 0
        }
        continue
      }
      alive++
      this.life[i] -= dt
      this.velocity[k + 1] -= this.gravity[i] * dt
      this.positions[k] += this.velocity[k] * dt
      this.positions[k + 1] += this.velocity[k + 1] * dt
      this.positions[k + 2] += this.velocity[k + 2] * dt
      // Additive blending: fading the colour fades the particle
      const fade = Math.max(0, this.life[i] / this.maxLife[i])
      this.colors[k] = this.baseColor[k] * fade
      this.colors[k + 1] = this.baseColor[k + 1] * fade
      this.colors[k + 2] = this.baseColor[k + 2] * fade
    }

    // Skip the GPU upload entirely while nothing is (or was) alive
    if (alive > 0 || this.alive > 0) {
      this.geometry.attributes.position.needsUpdate = true
      this.geometry.attributes.color.needsUpdate = true
    }
    this.alive = alive
    this.object.visible = alive > 0
  }

  clear(): void {
    this.life.fill(0)
  }
}
