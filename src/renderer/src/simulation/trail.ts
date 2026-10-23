import * as THREE from 'three'

const TRAIL_MAX = 64                // lifetime / interval, with headroom
const TRAIL_POINT_SIZE = 4          // screen pixels (sizeAttenuation: false)
const TRAIL_SAMPLE_INTERVAL = 0.04  // seconds between samples
const TRAIL_LIFETIME = 1.8          // seconds before a point fades out

export class Trail {
  readonly object: THREE.Points
  // Ring buffer of samples: no array churn per frame
  private readonly xs = new Float32Array(TRAIL_MAX)
  private readonly zs = new Float32Array(TRAIL_MAX)
  private readonly born = new Float32Array(TRAIL_MAX)
  private head = 0
  private count = 0
  private readonly positions: Float32Array
  private readonly colors: Float32Array
  private readonly geometry: THREE.BufferGeometry
  private lastSampleTime = -Infinity

  constructor() {
    this.positions = new Float32Array(TRAIL_MAX * 3)
    this.colors = new Float32Array(TRAIL_MAX * 3)

    this.geometry = new THREE.BufferGeometry()
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage))
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 3).setUsage(THREE.DynamicDrawUsage))
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 10)
    this.geometry.setDrawRange(0, 0)

    const material = new THREE.PointsMaterial({
      size: TRAIL_POINT_SIZE,
      sizeAttenuation: false,  // size in screen pixels, not world units
      vertexColors: true,
      depthTest: true,
      depthWrite: false,
      transparent: true,
      blending: THREE.AdditiveBlending
    })

    this.object = new THREE.Points(this.geometry, material)
    this.object.renderOrder = 1
  }

  sample(x: number, z: number, elapsed: number): void {
    if (elapsed - this.lastSampleTime < TRAIL_SAMPLE_INTERVAL) return
    this.lastSampleTime = elapsed

    this.xs[this.head] = x
    this.zs[this.head] = z
    this.born[this.head] = elapsed
    this.head = (this.head + 1) % TRAIL_MAX
    this.count = Math.min(TRAIL_MAX, this.count + 1)
  }

  clear(): void {
    this.count = 0
    this.lastSampleTime = -Infinity
    this.geometry.setDrawRange(0, 0)
  }

  update(elapsed: number): void {
    if (this.count === 0) return

    // Walk from oldest to newest, dropping expired samples off the tail
    let drawn = 0
    const start = (this.head - this.count + TRAIL_MAX) % TRAIL_MAX
    for (let n = 0; n < this.count; n++) {
      const i = (start + n) % TRAIL_MAX
      const age = elapsed - this.born[i]
      if (age >= TRAIL_LIFETIME) continue
      // HDR value so ACES tonemapping renders bright white
      const brightness = (1 - age / TRAIL_LIFETIME) * 2.5
      const k = drawn * 3
      this.positions[k] = this.xs[i]
      this.positions[k + 1] = 0
      this.positions[k + 2] = this.zs[i]
      this.colors[k] = this.colors[k + 1] = this.colors[k + 2] = brightness
      drawn++
    }
    this.count = drawn === 0 ? 0 : this.count

    this.geometry.attributes.position.needsUpdate = true
    this.geometry.attributes.color.needsUpdate = true
    this.geometry.setDrawRange(0, drawn)
  }
}
