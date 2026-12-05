import * as THREE from 'three'
import { Game, Pit, Rocket, PIT_OPEN, ROCKET_FLIGHT, ROCKET_TRACK } from '../game/Game'

const LAUNCH_HEIGHT = 1.6
const LOCK_RED = new THREE.Color(2.2, 0.15, 0.08)
const TRACK_ORANGE = new THREE.Color(1.6, 0.6, 0.1)
const RIM_HOT = new THREE.Color(2.4, 0.9, 0.25)
const RIM_COLD = new THREE.Color(0.35, 0.08, 0.03)
const RIM_COOL_TIME = 2.5

interface RocketView {
  crosshair: THREE.Group
  crossMat: THREE.MeshBasicMaterial
  laser: THREE.Mesh
  laserMat: THREE.MeshBasicMaterial
  missile: THREE.Group
  flame: THREE.Mesh
}

interface Shockwave {
  mesh: THREE.Mesh
  material: THREE.MeshBasicMaterial
  age: number
  life: number
  radius: number
}

interface RimView {
  mesh: THREE.Mesh
  material: THREE.MeshBasicMaterial
}

export type Emit = (x: number, y: number, z: number, vx: number, vy: number, vz: number, color: THREE.Color, life: number) => void

/** Rocket lock-on, flight and blast; shockwave rings; hot rims around the holes blown in the plate. */
export class RocketViews {
  readonly object = new THREE.Group()
  private rockets = new Map<number, RocketView>()
  private rims = new Map<number, RimView>()
  private waves: Shockwave[] = []
  private readonly ringGeo = new THREE.RingGeometry(0.88, 1, 64)
  private readonly tickGeo = new THREE.PlaneGeometry(0.05, 0.18)
  private readonly box = new THREE.BoxGeometry(1, 1, 1)
  private readonly bodyGeo = new THREE.CylinderGeometry(0.045, 0.05, 0.34, 16)
  private readonly noseGeo = new THREE.ConeGeometry(0.045, 0.12, 16)
  private readonly finGeo = new THREE.BoxGeometry(0.012, 0.09, 0.08)
  private readonly flameGeo = new THREE.ConeGeometry(0.05, 0.32, 12, 1, true)
  private readonly bodyMat: THREE.MeshStandardMaterial
  private readonly noseMat: THREE.MeshStandardMaterial
  private readonly flameMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(3, 1.4, 0.4), transparent: true, opacity: 0.9, depthWrite: false,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide
  })
  private readonly tmp = new THREE.Vector3()

  constructor(envMap: THREE.Texture, private readonly deckTop: number) {
    this.bodyMat = new THREE.MeshStandardMaterial({ color: 0xd9dce2, metalness: 0.8, roughness: 0.3, envMap, envMapIntensity: 1.2 })
    this.noseMat = new THREE.MeshStandardMaterial({ color: 0xc8201a, metalness: 0.3, roughness: 0.35, envMap })
    // Missile geometry points along +Y; the group is aimed with lookAt, which uses +Z
    this.bodyGeo.rotateX(Math.PI / 2)
    this.noseGeo.rotateX(Math.PI / 2)
    this.noseGeo.translate(0, 0, 0.23)
    this.flameGeo.rotateX(-Math.PI / 2)
    this.flameGeo.translate(0, 0, -0.33)
  }

  sync(game: Game, elapsed: number, dt: number, emit: Emit): void {
    for (const r of game.rockets) {
      let v = this.rockets.get(r.id)
      if (!v) v = this.add(r.id)
      this.update(v, r, elapsed, emit)
    }
    if (game.rockets.length !== this.rockets.size) {
      for (const id of [...this.rockets.keys()]) {
        if (!game.rockets.some((r) => r.id === id)) this.remove(id)
      }
    }
    this.syncRims(game.pits)
    this.syncWaves(dt)
  }

  /** Expanding ring of light across the deck from an impact. */
  shockwave(x: number, z: number, radius: number, color: THREE.Color, life = 0.55): void {
    const material = new THREE.MeshBasicMaterial({
      color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
    })
    const mesh = new THREE.Mesh(this.ringGeo, material)
    mesh.rotation.x = -Math.PI / 2
    mesh.position.set(x, this.deckTop + 0.01, z)
    this.object.add(mesh)
    this.waves.push({ mesh, material, age: 0, life, radius })
  }

  clear(): void {
    for (const id of [...this.rockets.keys()]) this.remove(id)
    for (const id of [...this.rims.keys()]) this.removeRim(id)
    for (const w of this.waves) {
      this.object.remove(w.mesh)
      w.material.dispose()
    }
    this.waves = []
  }

  private add(id: number): RocketView {
    const crossMat = new THREE.MeshBasicMaterial({
      color: TRACK_ORANGE.clone(), transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide
    })
    const crosshair = new THREE.Group()
    const ring = new THREE.Mesh(this.ringGeo, crossMat)
    ring.rotation.x = -Math.PI / 2
    ring.scale.setScalar(0.45)
    const inner = new THREE.Mesh(this.ringGeo, crossMat)
    inner.rotation.x = -Math.PI / 2
    inner.scale.setScalar(0.12)
    crosshair.add(ring, inner)
    for (let i = 0; i < 4; i++) {
      const tick = new THREE.Mesh(this.tickGeo, crossMat)
      tick.rotation.x = -Math.PI / 2
      const a = (i / 4) * Math.PI * 2
      tick.position.set(Math.cos(a) * 0.36, 0, Math.sin(a) * 0.36)
      tick.rotation.z = -a + Math.PI / 2
      crosshair.add(tick)
    }

    const laserMat = new THREE.MeshBasicMaterial({
      color: LOCK_RED, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending
    })
    const laser = new THREE.Mesh(this.box, laserMat)

    const missile = new THREE.Group()
    missile.add(new THREE.Mesh(this.bodyGeo, this.bodyMat), new THREE.Mesh(this.noseGeo, this.noseMat))
    for (let i = 0; i < 3; i++) {
      const fin = new THREE.Mesh(this.finGeo, this.noseMat)
      const a = (i / 3) * Math.PI * 2
      fin.position.set(Math.cos(a) * 0.055, Math.sin(a) * 0.055, -0.13)
      fin.rotation.z = a
      missile.add(fin)
    }
    const flame = new THREE.Mesh(this.flameGeo, this.flameMat)
    missile.add(flame)
    missile.visible = false

    this.object.add(crosshair, laser, missile)
    const v = { crosshair, crossMat, laser, laserMat, missile, flame }
    this.rockets.set(id, v)
    return v
  }

  private remove(id: number): void {
    const v = this.rockets.get(id)
    if (!v) return
    this.object.remove(v.crosshair, v.laser, v.missile)
    v.crossMat.dispose()
    v.laserMat.dispose()
    this.rockets.delete(id)
  }

  private update(v: RocketView, r: Rocket, elapsed: number, emit: Emit): void {
    const y = this.deckTop + 0.012
    v.crosshair.position.set(r.x, y, r.z)
    const launch = this.tmp.set(r.sx, this.deckTop + LAUNCH_HEIGHT, r.sz)

    if (r.state === 'lock') {
      const p = r.t / r.warn
      const locked = r.t >= r.warn * ROCKET_TRACK
      // Orange while it follows the ball, red and tightening once it has locked
      v.crossMat.color.copy(locked ? LOCK_RED : TRACK_ORANGE)
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * (locked ? 30 : 10))
      v.crossMat.opacity = locked ? 0.6 + 0.4 * pulse : 0.35 + 0.25 * pulse
      v.crosshair.scale.setScalar(locked ? 1.25 - 0.45 * ((p - ROCKET_TRACK) / (1 - ROCKET_TRACK)) : 1.25)
      v.crosshair.rotation.y = elapsed * (locked ? 4 : 1.5)
      v.crosshair.visible = true

      // Targeting laser from the launcher to the crosshair
      const dx = r.x - launch.x
      const dy = y - launch.y
      const dz = r.z - launch.z
      const len = Math.hypot(dx, dy, dz)
      v.laser.position.set((launch.x + r.x) / 2, (launch.y + y) / 2, (launch.z + r.z) / 2)
      v.laser.scale.set(0.012, 0.012, len)
      v.laser.lookAt(r.x, y, r.z)
      v.laserMat.opacity = locked ? 0.5 + 0.5 * pulse : 0.18
      v.laser.visible = true
      v.missile.visible = false
      return
    }

    // In flight: streak from the launcher down onto the crosshair
    const f = Math.min(1, r.t / ROCKET_FLIGHT)
    const e = f * f * (1.4 - 0.4 * f)
    const x = launch.x + (r.x - launch.x) * e
    const z = launch.z + (r.z - launch.z) * e
    const yy = launch.y + (y - launch.y) * e + 0.35 * Math.sin(Math.PI * e)
    v.missile.position.set(x, yy, z)
    v.missile.lookAt(r.x, y, r.z)
    v.missile.visible = true
    v.flame.scale.set(1, 1, 0.8 + 0.6 * Math.random())
    v.laser.visible = false
    v.crossMat.color.copy(LOCK_RED)
    v.crossMat.opacity = 1
    v.crosshair.scale.setScalar(0.8)

    // Exhaust: fire right behind, smoke further back
    const bx = x - (r.x - launch.x) * 0.04
    const bz = z - (r.z - launch.z) * 0.04
    for (let i = 0; i < 3; i++) {
      emit(bx, yy + 0.02, bz, (Math.random() - 0.5) * 0.6, (Math.random() - 0.2) * 0.6, (Math.random() - 0.5) * 0.6,
        FIRE, 0.25 + Math.random() * 0.15)
    }
    emit(bx, yy, bz, (Math.random() - 0.5) * 0.3, 0.4, (Math.random() - 0.5) * 0.3, SMOKE, 0.9)
  }

  private syncRims(pits: Pit[]): void {
    for (const p of pits) {
      let v = this.rims.get(p.id)
      if (!v) {
        const material = new THREE.MeshBasicMaterial({
          color: RIM_HOT.clone(), transparent: true, depthWrite: false,
          blending: THREE.AdditiveBlending, side: THREE.DoubleSide
        })
        const mesh = new THREE.Mesh(this.ringGeo, material)
        mesh.rotation.x = -Math.PI / 2
        mesh.position.set(p.x, this.deckTop + 0.004, p.z)
        this.object.add(mesh)
        v = { mesh, material }
        this.rims.set(p.id, v)
      }
      const open = Math.min(1, p.age / PIT_OPEN)
      const cool = Math.min(1, p.age / RIM_COOL_TIME)
      v.mesh.scale.setScalar(p.r * open * 1.25)
      v.material.color.copy(RIM_HOT).lerp(RIM_COLD, cool)
      v.material.opacity = 0.9
    }
    if (pits.length !== this.rims.size) {
      for (const id of [...this.rims.keys()]) {
        if (!pits.some((p) => p.id === id)) this.removeRim(id)
      }
    }
  }

  private removeRim(id: number): void {
    const v = this.rims.get(id)
    if (!v) return
    this.object.remove(v.mesh)
    v.material.dispose()
    this.rims.delete(id)
  }

  private syncWaves(dt: number): void {
    if (this.waves.length === 0) return
    for (const w of this.waves) {
      w.age += dt
      const k = Math.min(1, w.age / w.life)
      w.mesh.scale.setScalar(0.1 + w.radius * (1 - (1 - k) * (1 - k)))
      w.material.opacity = 1 - k
    }
    const dead = this.waves.filter((w) => w.age >= w.life)
    if (dead.length) {
      for (const w of dead) {
        this.object.remove(w.mesh)
        w.material.dispose()
      }
      this.waves = this.waves.filter((w) => w.age < w.life)
    }
  }

  dispose(): void {
    this.clear()
    for (const g of [this.ringGeo, this.tickGeo, this.box, this.bodyGeo, this.noseGeo, this.finGeo, this.flameGeo]) g.dispose()
    this.bodyMat.dispose()
    this.noseMat.dispose()
    this.flameMat.dispose()
  }
}

const FIRE = new THREE.Color(2.6, 1.0, 0.25)
const SMOKE = new THREE.Color(0.32, 0.3, 0.3)
