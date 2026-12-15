import * as THREE from 'three'
import {
  Bounds, Game, Hole, Sweeper,
  HOLE_CLOSE, HOLE_CORE, HOLE_OPEN, HOLE_REACH, SWEEP_FADE, SWEEP_HALF_W, SWEEP_HUB, SWEEP_LEN, SWEEP_WARN
} from '../game/Game'

const holeVertex = /* glsl */ `
varying vec2 vPos;
void main() {
  vPos = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

/** Black hole: a dark well with spiralling bands and a hot rim at the core. */
const holeFragment = /* glsl */ `
uniform float uTime;
uniform float uOpen;
uniform float uCore;
varying vec2 vPos;
void main() {
  float r = length(vPos);
  if (r > 1.0) discard;
  float a = atan(vPos.y, vPos.x);
  float spiral = sin(a * 3.0 + 7.0 / (r + 0.15) + uTime * 4.0) * 0.5 + 0.5;
  float fall = 1.0 - smoothstep(0.0, 1.0, r);
  float core = 1.0 - smoothstep(uCore * 0.8, uCore * 1.05, r);
  float rim = exp(-pow((r - uCore * 1.1) / 0.035, 2.0));
  vec3 col = mix(vec3(0.05, 0.01, 0.09), vec3(0.35, 0.1, 0.6), spiral * fall * 0.7);
  col += vec3(2.0, 0.7, 0.25) * rim;
  col = mix(col, vec3(0.0), core);
  float alpha = (fall * (0.55 + 0.35 * spiral) + core + rim) * uOpen;
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
}
`

/** Soft falloff across the beam's width (and a little at its ends). */
function beamTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 64
  c.height = 64
  const ctx = c.getContext('2d')!
  const across = ctx.createLinearGradient(0, 0, 0, 64)
  across.addColorStop(0, 'rgba(255,255,255,0)')
  across.addColorStop(0.5, 'rgba(255,255,255,1)')
  across.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = across
  ctx.fillRect(0, 0, 64, 64)
  ctx.globalCompositeOperation = 'destination-in'
  const along = ctx.createLinearGradient(0, 0, 64, 0)
  along.addColorStop(0, 'rgba(0,0,0,0)')
  along.addColorStop(0.06, 'rgba(0,0,0,1)')
  along.addColorStop(0.94, 'rgba(0,0,0,1)')
  along.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = along
  ctx.fillRect(0, 0, 64, 64)
  return new THREE.CanvasTexture(c)
}

interface HoleView {
  mesh: THREE.Mesh
  material: THREE.ShaderMaterial
}

/** Black holes and the sweeper arm. */
export class HazardViews {
  readonly object = new THREE.Group()
  private holes = new Map<number, HoleView>()
  private readonly discGeo = new THREE.CircleGeometry(1, 64)
  private readonly arm = new THREE.Group()
  private readonly armCore: THREE.Mesh
  private readonly armGlow: THREE.Mesh
  private readonly armCoreMat: THREE.MeshBasicMaterial
  private readonly armGlowMat: THREE.MeshBasicMaterial
  private readonly hub: THREE.Mesh
  private readonly hubMat: THREE.MeshBasicMaterial
  private readonly unitBox = new THREE.BoxGeometry(1, 1, 1)

  constructor(private readonly deckTop: number) {
    // Laser beam: a thin white-hot core over a soft red glow cast on the deck
    this.armCoreMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(4, 1.1, 0.7), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
    })
    this.armGlowMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.6, 0.25, 0.1), map: beamTexture(), transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide
    })
    this.armCore = new THREE.Mesh(this.unitBox, this.armCoreMat)
    this.armGlow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.armGlowMat)
    this.armGlow.rotation.x = -Math.PI / 2
    this.arm.add(this.armGlow, this.armCore)
    this.arm.visible = false

    this.hubMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.2, 1.8, 0.7), transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide
    })
    this.hub = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 64), this.hubMat)
    this.hub.rotation.x = -Math.PI / 2
    this.hub.position.y = deckTop + 0.004
    this.hub.scale.setScalar(SWEEP_HUB)
    this.hub.visible = false

    this.object.add(this.arm, this.hub)
  }

  sync(game: Game, elapsed: number, emitSpark: (x: number, y: number, z: number) => void): void {
    this.syncHoles(game.holes, elapsed)
    this.syncSweeper(game.sweeper, game.bounds, elapsed, emitSpark)
  }

  clear(): void {
    for (const id of [...this.holes.keys()]) this.removeHole(id)
    this.arm.visible = false
    this.hub.visible = false
  }

  private syncHoles(holes: Hole[], elapsed: number): void {
    for (const h of holes) {
      let v = this.holes.get(h.id)
      if (!v) {
        const material = new THREE.ShaderMaterial({
          vertexShader: holeVertex, fragmentShader: holeFragment, transparent: true, depthWrite: false,
          uniforms: { uTime: { value: 0 }, uOpen: { value: 0 }, uCore: { value: HOLE_CORE / HOLE_REACH } }
        })
        const mesh = new THREE.Mesh(this.discGeo, material)
        mesh.rotation.x = -Math.PI / 2
        mesh.position.set(h.x, this.deckTop + 0.003, h.z)
        mesh.scale.setScalar(HOLE_REACH)
        this.object.add(mesh)
        v = { mesh, material }
        this.holes.set(h.id, v)
      }
      // Grows in while opening (pulsing as a warning), collapses when it closes
      const opening = Math.min(1, h.age / HOLE_OPEN)
      const closing = Math.min(1, (h.life - h.age) / HOLE_CLOSE)
      const active = Game.holeActive(h)
      const pulse = active ? 1 : 0.55 + 0.25 * Math.sin(elapsed * 14)
      v.material.uniforms.uOpen.value = Math.max(0, Math.min(opening, closing)) * pulse
      v.material.uniforms.uTime.value = elapsed
      v.mesh.scale.setScalar(HOLE_REACH * (0.35 + 0.65 * Math.min(opening, closing)))
    }
    if (holes.length !== this.holes.size) {
      for (const id of [...this.holes.keys()]) {
        if (!holes.some((h) => h.id === id)) this.removeHole(id)
      }
    }
  }

  private removeHole(id: number): void {
    const v = this.holes.get(id)
    if (!v) return
    this.object.remove(v.mesh)
    // Not disposed on purpose: freeing the last hole makes three.js forget the shader
    // source, and the next hole compiles a fresh program mid-round (a visible hitch)
    this.holes.delete(id)
  }

  private syncSweeper(sw: Sweeper | null, b: Bounds, elapsed: number,
                      emitSpark: (x: number, y: number, z: number) => void): void {
    this.arm.visible = this.hub.visible = !!sw
    if (!sw) return

    const c = Math.cos(sw.angle)
    const s = Math.sin(sw.angle)
    // Stop the beam where the deck ends
    let len = SWEEP_LEN
    if (c > 1e-3) len = Math.min(len, b.maxX / c)
    if (c < -1e-3) len = Math.min(len, b.minX / c)
    if (s > 1e-3) len = Math.min(len, b.maxZ / s)
    if (s < -1e-3) len = Math.min(len, b.minZ / s)
    const span = Math.max(0.05, len - SWEEP_HUB)

    this.arm.rotation.y = -sw.angle
    this.arm.position.y = this.deckTop + 0.07
    this.armCore.scale.set(span, 0.025, SWEEP_HALF_W * 0.45)
    this.armCore.position.x = SWEEP_HUB + span / 2
    this.armGlow.scale.set(span + 0.2, SWEEP_HALF_W * 9, 1)
    this.armGlow.position.set(SWEEP_HUB + span / 2, -0.065, 0)

    let strength: number
    if (sw.state === 'warn') {
      const p = sw.t / SWEEP_WARN
      strength = (0.15 + 0.35 * p) * (0.6 + 0.4 * Math.sin(elapsed * 22))
    } else if (sw.state === 'active') {
      strength = 1
      if (Math.random() < 0.6) {
        const d = SWEEP_HUB + Math.random() * span
        emitSpark(c * d, this.deckTop + 0.05, s * d)
      }
    } else {
      strength = 1 - sw.t / SWEEP_FADE
    }
    this.armCoreMat.opacity = strength
    this.armGlowMat.opacity = 0.75 * strength
    this.hubMat.opacity = 0.25 + 0.35 * strength * (0.7 + 0.3 * Math.sin(elapsed * 4))
  }

  dispose(): void {
    this.clear()
    this.discGeo.dispose()
    this.unitBox.dispose()
    this.armCoreMat.dispose()
    this.armGlowMat.map?.dispose()
    this.armGlowMat.dispose()
    this.hubMat.dispose()
  }
}
