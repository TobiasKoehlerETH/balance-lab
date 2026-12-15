import * as THREE from 'three'
import { Coin, COIN_RADIUS, Game } from '../game/Game'

const COIN_THICK = 0.04
const DROP_HEIGHT = 4.5
const TOSS_PEAK = 1.5
const HOVER = 0.07
const LOW_TIME = 0.35   // fraction of the timer left when the coin starts to panic

const GOLD_TINT = new THREE.Color(1.0, 0.78, 0.36)
const BONUS_TINT = new THREE.Color(0.86, 0.9, 0.96)
const RING_OK = new THREE.Color(1.6, 1.15, 0.3)
const RING_LOW = new THREE.Color(2.0, 0.25, 0.1)
const RING_BONUS = new THREE.Color(0.9, 1.1, 1.4)

/** Embossed coin face: rim, beaded ring and a star. Doubles as the bump map. */
function paintFace(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const size = 256
  const c = size / 2
  const mk = (): [HTMLCanvasElement, CanvasRenderingContext2D] => {
    const cv = document.createElement('canvas')
    cv.width = cv.height = size
    return [cv, cv.getContext('2d')!]
  }

  // Height map: white is raised
  const [hc, h] = mk()
  h.fillStyle = '#5a5a5a'
  h.fillRect(0, 0, size, size)
  h.lineWidth = 14
  h.strokeStyle = '#ffffff'
  h.beginPath()
  h.arc(c, c, c - 9, 0, Math.PI * 2)
  h.stroke()
  h.fillStyle = '#d8d8d8'
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2
    h.beginPath()
    h.arc(c + Math.cos(a) * (c - 30), c + Math.sin(a) * (c - 30), 3.2, 0, Math.PI * 2)
    h.fill()
  }
  h.fillStyle = '#f4f4f4'
  h.beginPath()
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i / 10) * Math.PI * 2
    const r = i % 2 === 0 ? 64 : 27
    h.lineTo(c + Math.cos(a) * r, c + Math.sin(a) * r)
  }
  h.closePath()
  h.fill()
  // Fine brushed noise so the field isn't perfectly flat
  for (let i = 0; i < 1400; i++) {
    h.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,255,255'},0.05)`
    h.fillRect(Math.random() * size, Math.random() * size, 2, 1)
  }

  // Colour: raised parts catch a touch more light, recesses hold dirt
  const [mc, m] = mk()
  m.drawImage(hc, 0, 0)
  m.globalCompositeOperation = 'multiply'
  const g = m.createRadialGradient(c * 0.8, c * 0.7, 10, c, c, c)
  g.addColorStop(0, '#fff6dc')
  g.addColorStop(1, '#d9b97a')
  m.fillStyle = g
  m.fillRect(0, 0, size, size)
  m.globalCompositeOperation = 'source-over'

  const map = new THREE.CanvasTexture(mc)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 4
  return { map, bump: new THREE.CanvasTexture(hc) }
}

/** Reeded edge. */
function paintEdge(): THREE.CanvasTexture {
  const cv = document.createElement('canvas')
  cv.width = 256
  cv.height = 8
  const ctx = cv.getContext('2d')!
  for (let x = 0; x < 256; x += 4) {
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(x, 0, 2, 8)
    ctx.fillStyle = '#404040'
    ctx.fillRect(x + 2, 0, 2, 8)
  }
  const t = new THREE.CanvasTexture(cv)
  t.wrapS = THREE.RepeatWrapping
  t.repeat.set(2, 1)
  return t
}

const ringVertex = /* glsl */ `
varying vec2 vPos;
void main() {
  vPos = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`
/** Countdown arc: full at spawn, empties clockwise. */
const ringFragment = /* glsl */ `
uniform float uProgress;
uniform vec3 uColor;
uniform float uOpacity;
varying vec2 vPos;
void main() {
  float a = atan(vPos.x, vPos.y) / 6.2831853;
  a = fract(-a);
  float on = step(a, uProgress);
  float alpha = mix(0.12, 1.0, on) * uOpacity;
  gl_FragColor = vec4(uColor * mix(0.4, 1.0, on), alpha);
}
`

interface View {
  group: THREE.Group
  coin: THREE.Mesh
  glow: THREE.Sprite
  glowMat: THREE.SpriteMaterial
  ring: THREE.Mesh
  ringMat: THREE.ShaderMaterial
  marker: THREE.Mesh
  shadow: THREE.Mesh
  rollAngle: number
  lastX: number
  lastZ: number
  scale: number
}

/** Draws every coin: its arrival (drop, toss, roll), the idle hover and the countdown ring. */
export class CoinViews {
  readonly object = new THREE.Group()
  private views = new Map<number, View>()
  private readonly coinGeo: THREE.CylinderGeometry
  private readonly goldMats: THREE.Material[]
  private readonly bonusMats: THREE.Material[]
  private readonly ringGeo = new THREE.RingGeometry(0.82, 1, 64)
  private readonly discGeo = new THREE.CircleGeometry(1, 48)
  private readonly markerMat: THREE.MeshBasicMaterial
  private readonly textures: THREE.Texture[]

  constructor(envMap: THREE.Texture, private readonly radial: THREE.Texture,
              private readonly shadowMat: THREE.Material, private readonly deckTop: number) {
    this.coinGeo = new THREE.CylinderGeometry(COIN_RADIUS, COIN_RADIUS, COIN_THICK, 64, 1)
    // Stand the coin up: faces point along ±Z, the edge rolls along X
    this.coinGeo.rotateX(Math.PI / 2)

    const face = paintFace()
    const edge = paintEdge()
    this.textures = [face.map, face.bump, edge]
    const metal = (tint: THREE.Color, map: THREE.Texture | null, bump: THREE.Texture): THREE.MeshStandardMaterial =>
      new THREE.MeshStandardMaterial({
        color: tint, map, bumpMap: bump, bumpScale: 2.5, metalness: 1, roughness: 0.34,
        envMap, envMapIntensity: 2.2
      })
    // Cylinder groups: 0 side, 1 top, 2 bottom
    this.goldMats = [metal(GOLD_TINT, null, edge), metal(GOLD_TINT, face.map, face.bump), metal(GOLD_TINT, face.map, face.bump)]
    this.bonusMats = [metal(BONUS_TINT, null, edge), metal(BONUS_TINT, face.map, face.bump), metal(BONUS_TINT, face.map, face.bump)]
    for (const mat of [...this.goldMats, ...this.bonusMats]) {
      (mat as THREE.MeshStandardMaterial).emissive = new THREE.Color(0, 0, 0)
    }

    this.markerMat = new THREE.MeshBasicMaterial({
      color: RING_OK, transparent: true, opacity: 0.6, depthWrite: false,
      blending: THREE.AdditiveBlending
    })
  }

  sync(coins: Coin[], elapsed: number, dt: number, visible: boolean): void {
    for (const c of coins) {
      let v = this.views.get(c.id)
      if (!v) v = this.add(c)
      v.group.visible = visible
      this.update(v, c, elapsed)
    }
    if (coins.length !== this.views.size) {
      for (const id of [...this.views.keys()]) {
        if (!coins.some((c) => c.id === id)) this.remove(id)
      }
    }
  }

  clear(): void {
    for (const id of [...this.views.keys()]) this.remove(id)
  }

  private add(c: Coin): View {
    const group = new THREE.Group()
    const scale = c.bonus ? 0.75 : 1
    // Each coin gets its own materials so it can flash on its own
    const mats = (c.bonus ? this.bonusMats : this.goldMats).map((m) => m.clone())
    const coin = new THREE.Mesh(this.coinGeo, mats)
    coin.scale.setScalar(scale)

    const glowMat = new THREE.SpriteMaterial({
      map: this.radial, color: c.bonus ? new THREE.Color(0.6, 0.75, 1.0) : new THREE.Color(1.4, 0.9, 0.25),
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, opacity: 0.45
    })
    const glow = new THREE.Sprite(glowMat)
    glow.scale.setScalar(COIN_RADIUS * 5 * scale)
    coin.add(glow)

    const ringMat = new THREE.ShaderMaterial({
      vertexShader: ringVertex, fragmentShader: ringFragment, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uProgress: { value: 1 }, uColor: { value: (c.bonus ? RING_BONUS : RING_OK).clone() }, uOpacity: { value: 0 } }
    })
    const ring = new THREE.Mesh(this.ringGeo, ringMat)
    ring.rotation.x = -Math.PI / 2
    ring.position.y = this.deckTop + 0.004
    ring.scale.setScalar(COIN_RADIUS * 2.1 * scale)

    const marker = new THREE.Mesh(this.ringGeo, this.markerMat)
    marker.rotation.x = -Math.PI / 2
    marker.position.y = this.deckTop + 0.005

    const shadow = new THREE.Mesh(this.discGeo, this.shadowMat)
    shadow.rotation.x = -Math.PI / 2
    shadow.position.y = this.deckTop + 0.002

    group.add(coin, ring, marker, shadow)
    this.object.add(group)
    const v: View = { group, coin, glow, glowMat, ring, ringMat, marker, shadow, rollAngle: 0, lastX: c.x, lastZ: c.z, scale }
    this.views.set(c.id, v)
    return v
  }

  private remove(id: number): void {
    const v = this.views.get(id)
    if (!v) return
    this.object.remove(v.group)
    for (const m of v.coin.material as THREE.Material[]) m.dispose()
    v.glowMat.dispose()
    // Not disposed on purpose: freeing the last ring makes three.js forget the shader
    // source, and the next coin compiles a fresh program mid-round (a visible hitch)
    this.views.delete(id)
  }

  private update(v: View, c: Coin, elapsed: number): void {
    const rest = this.deckTop + COIN_RADIUS * v.scale + HOVER
    const coin = v.coin
    const r = COIN_RADIUS * v.scale
    v.shadow.position.x = c.tx
    v.shadow.position.z = c.tz
    v.ring.position.x = c.x
    v.ring.position.z = c.z
    let flash = 0

    if (c.state === 'arriving') {
      const p = Math.min(1, c.t / c.arrive)
      v.ringMat.uniforms.uOpacity.value = 0
      v.marker.visible = c.spawn === 'drop' || c.spawn === 'toss'
      v.marker.position.x = c.tx
      v.marker.position.z = c.tz
      v.marker.scale.setScalar(r * (3 - 1.6 * p))
      this.markerMat.opacity = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(elapsed * 18))

      switch (c.spawn) {
        case 'drop': {
          coin.position.set(c.tx, rest + DROP_HEIGHT * (1 - p * p), c.tz)
          coin.rotation.set(0, elapsed * 14, 0, 'YXZ')
          v.shadow.scale.setScalar(r * (0.3 + 0.9 * p))
          break
        }
        case 'toss': {
          // Thrown in from beyond the edge: arc, spin, settle
          const e = 1 - (1 - p) * (1 - p) * 0.3 - 0.7 * (1 - p)
          const x = c.sx + (c.tx - c.sx) * Math.min(1, e)
          const z = c.sz + (c.tz - c.sz) * Math.min(1, e)
          coin.position.set(x, rest + TOSS_PEAK * 4 * p * (1 - p) + (1 - p) * 0.6, z)
          coin.rotation.set(elapsed * 16, Math.atan2(c.tx - c.sx, c.tz - c.sz), 0, 'YXZ')
          v.shadow.position.x = x
          v.shadow.position.z = z
          v.shadow.scale.setScalar(r * (0.5 + 0.7 * p))
          break
        }
        case 'roll': {
          // Rolls on its edge across the deck, wobbling as it slows
          const dx = c.x - v.lastX
          const dz = c.z - v.lastZ
          v.rollAngle += Math.hypot(dx, dz) / r
          const heading = Math.atan2(c.tx - c.sx, c.tz - c.sz)
          const wobble = 0.12 * p * Math.sin(elapsed * 20)
          coin.position.set(c.x, this.deckTop + r, c.z)
          // Axle (local Z) across the direction of travel; wobble leans it sideways
          coin.rotation.set(wobble, heading + Math.PI / 2, -v.rollAngle, 'YXZ')
          v.shadow.position.x = c.x
          v.shadow.position.z = c.z
          v.shadow.scale.setScalar(r * 1.1)
          break
        }
      }
    } else {
      // Settled: hover, spin, count down
      coin.visible = true
      v.marker.visible = false
      const k = Math.min(1, c.t / 0.25)
      coin.position.set(c.x, rest + 0.03 * Math.sin(elapsed * 3 + c.id), c.z)
      coin.rotation.set(-0.28, elapsed * 2.4 + c.id, 0, 'YXZ')
      v.shadow.scale.setScalar(r * 1.2)

      const left = Game.timeLeft(c) / c.life
      v.ringMat.uniforms.uProgress.value = left
      v.ringMat.uniforms.uOpacity.value = k * 0.9
      const color = v.ringMat.uniforms.uColor.value as THREE.Color
      if (!c.bonus) color.copy(RING_OK).lerp(RING_LOW, Math.max(0, Math.min(1, (LOW_TIME - left) / LOW_TIME)))
      if (left < LOW_TIME) {
        const rate = 6 + 18 * (1 - left / LOW_TIME)
        flash = 0.5 + 0.5 * Math.sin(elapsed * rate)
        v.ring.scale.setScalar(COIN_RADIUS * 2.1 * v.scale * (1 + 0.08 * flash))
      }
    }

    v.lastX = c.x
    v.lastZ = c.z
    v.glowMat.opacity = 0.35 + 0.15 * Math.sin(elapsed * 5) + flash * 0.4
    const danger = c.bonus ? 0 : flash
    // A faint warm base glow keeps the face from going black when it mirrors the dark floor
    for (const m of coin.material as THREE.MeshStandardMaterial[]) {
      m.emissive.setRGB(c.bonus ? 0.05 : 0.12 + 0.8 * danger, c.bonus ? 0.06 : 0.07 + 0.01 * danger, c.bonus ? 0.08 : 0.01)
    }
    v.glowMat.color.setRGB(c.bonus ? 0.6 : 1.4 + danger * 0.6, c.bonus ? 0.75 : 0.9 - danger * 0.7, c.bonus ? 1.0 : 0.25 - danger * 0.2)
  }

  dispose(): void {
    this.clear()
    this.coinGeo.dispose()
    this.ringGeo.dispose()
    this.discGeo.dispose()
    this.markerMat.dispose()
    for (const m of [...this.goldMats, ...this.bonusMats]) m.dispose()
    for (const t of this.textures) t.dispose()
  }
}
