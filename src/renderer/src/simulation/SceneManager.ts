import * as THREE from 'three'
import { Trail } from './trail'
import { Particles } from './particles'
import { Overlay } from './overlay'
import { Sfx } from './audio'
import { TiltInput, ControlMode } from './input'
import { createBallMaterial, createEnvironment, createMeteorMaterial } from './sphere-material'
import {
  Game, GameEvent, Bounds, Side, Phase,
  BALL_RADIUS, METEOR_RADIUS, ORB_RADIUS, FALL_MARGIN, PLATFORM_HALF,
  DROP_DURATION, SINK_DURATION, ICE_FADE, ICE_LIFE, CRUMBLE_WARN, METEOR_LIFE, GUST_WARN, GUST_BLOW
} from '../game/Game'
import { Bot } from '../game/bot'

const PLATFORM_H = 0.08
const DECK_TOP = PLATFORM_H / 2
const SPHERE_Y = DECK_TOP + BALL_RADIUS   // resting Y in platform-local space
const METEOR_Y = DECK_TOP + METEOR_RADIUS

const DROP_HEIGHT    = 5.0   // units above SPHERE_Y the ball starts dropping from
const FALL_GRAVITY   = 12.0  // local-Y acceleration during fall-off animation
const METEOR_DROP    = 5.0   // meteor starts this high above the deck
const METEOR_FALL_TIME = 0.4 // last part of the warning: the meteor is visible and falling
const AUTOPILOT_IDLE_MS = 10_000
const MAX_PIXEL_RATIO = 1.5
const MIN_PIXEL_RATIO = 0.6
const CAMERA_BASE = new THREE.Vector3(0, 5.5, 7.5)
const CAMERA_TARGET = new THREE.Vector3(0, 0.3, 0)

const SPARK = new THREE.Color(2.2, 0.7, 0.15)
const DUST = new THREE.Color(0.35, 0.33, 0.32)
const GOLD = new THREE.Color(2.4, 1.7, 0.4)
const WIND = new THREE.Color(0.45, 0.65, 1.0)
const ICE_DUST = new THREE.Color(0.5, 0.9, 1.2)

export interface HudSnapshot {
  phase: Phase
  score: number
  seconds: number
  level: number
  combo: number
  /** 0..1 stillness meter */
  calm: number
  meteorIncoming: boolean
  gust: 'warn' | 'blow' | null
  mode: ControlMode
  rollRad: number
  pitchRad: number
}

interface MeteorView {
  mesh: THREE.Mesh
  material: THREE.MeshStandardMaterial
  shadow: THREE.Mesh
  ring: THREE.Mesh
  disc: THREE.Mesh
  warnMaterial: THREE.MeshBasicMaterial
  quat: THREE.Quaternion
  lastX: number
  lastZ: number
}

interface IceView {
  mesh: THREE.Mesh
  material: THREE.MeshBasicMaterial
}

interface Chunk {
  mesh: THREE.Mesh
  vx: number
  vy: number
  vz: number
  spinX: number
  spinZ: number
  age: number
}

/** Soft white radial gradient used for glows and contact shadows. */
function radialTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const ctx = c.getContext('2d')!
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  g.addColorStop(0, 'rgba(255,255,255,1)')
  g.addColorStop(0.45, 'rgba(255,255,255,0.55)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 64, 64)
  return new THREE.CanvasTexture(c)
}

export class SceneManager {
  readonly game = new Game()
  private readonly bot = new Bot()
  private readonly input: TiltInput
  private readonly sfx = new Sfx()
  private renderer: THREE.WebGLRenderer
  private scene: THREE.Scene
  private camera: THREE.PerspectiveCamera
  private clock = new THREE.Clock()
  private platform = new THREE.Group()
  private deck!: THREE.Mesh
  private crumbleStrip!: THREE.Mesh
  private sphere!: THREE.Mesh
  private shadowBlob!: THREE.Mesh
  private orb!: THREE.Mesh
  private orbGlow!: THREE.Sprite
  private windArrow = new THREE.Group()
  private windArrowMat!: THREE.MeshBasicMaterial
  private trail = new Trail()
  private particles = new Particles()
  private overlay = new Overlay()
  private envMap: THREE.Texture
  private radial = radialTexture()
  private sphereQuat = new THREE.Quaternion()
  private raf = 0
  private rollingSpeed = 1
  private pixelRatio: number
  private frameEma = 1 / 60
  private perfTimer = 0

  // Shared resources for hazards
  private meteorGeo = new THREE.IcosahedronGeometry(METEOR_RADIUS, 1)
  private meteorMat: THREE.MeshStandardMaterial
  private ringGeo = new THREE.RingGeometry(0.86, 1, 48)
  private discGeo = new THREE.CircleGeometry(1, 48)
  private unitBox = new THREE.BoxGeometry(1, 1, 1)
  private chunkMat = new THREE.MeshStandardMaterial({ color: 0x3c4048, roughness: 1 })
  private meteors = new Map<number, MeteorView>()
  private icePatches = new Map<number, IceView>()
  private chunks: Chunk[] = []
  private shadowMat: THREE.MeshBasicMaterial

  // Feedback state
  private shake = 0
  private flash = 0
  private joltTime = 10
  private joltAmp = 0
  private joltDirX = 0
  private joltDirZ = 0

  // Scratch objects — nothing is allocated inside the frame loop
  private readonly tmpAxis = new THREE.Vector3()
  private readonly tmpQuat = new THREE.Quaternion()
  private readonly hud: HudSnapshot = {
    phase: 'dropping', score: 0, seconds: 0, level: 1, combo: 0, calm: 0,
    meteorIncoming: false, gust: null, mode: 'autopilot', rollRad: 0, pitchRad: 0
  }
  /** Who is playing the current round; autopilot rounds don't count for scores */
  private roundMode: ControlMode = 'autopilot'

  onFrame?: (hud: HudSnapshot) => void
  onEvent?: (event: GameEvent, mode: ControlMode) => void

  constructor(private readonly container: HTMLElement) {
    this.pixelRatio = Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO)
    this.renderer = this.buildRenderer()
    this.envMap = createEnvironment(this.renderer)
    this.meteorMat = createMeteorMaterial(this.envMap)
    this.shadowMat = new THREE.MeshBasicMaterial({
      color: 0x000000, map: this.radial, transparent: true, opacity: 0.6, depthWrite: false
    })
    this.scene = this.buildScene()
    this.camera = this.buildCamera()
    this.buildObjects()

    this.input = new TiltInput(container)
    this.input.onManualInput = this.handleManualInput

    container.appendChild(this.renderer.domElement)
    this.handleResize()
    window.addEventListener('resize', this.handleResize)
    window.addEventListener('pointerdown', this.unlockAudio)
    window.addEventListener('keydown', this.unlockAudio)

    if (import.meta.env.DEV) {
      (window as unknown as { __balanceLab: SceneManager }).__balanceLab = this
    }
    this.animate()
  }

  setSensorConnected(connected: boolean): void {
    this.input.sensorConnected = connected
  }

  setRollingSpeed(speed: number): void {
    this.rollingSpeed = Number.isFinite(speed) ? Math.min(2, Math.max(0.25, speed)) : 1
  }

  setMuted(muted: boolean): void {
    this.sfx.muted = muted
  }

  /** roll and pitch arrive in degrees (firmware millideg / 1000). */
  updateOrientation(rollDeg: number, pitchDeg: number): void {
    this.input.pushSensor(rollDeg, pitchDeg)
  }

  dispose(): void {
    cancelAnimationFrame(this.raf)
    window.removeEventListener('resize', this.handleResize)
    window.removeEventListener('pointerdown', this.unlockAudio)
    window.removeEventListener('keydown', this.unlockAudio)
    this.input.dispose()
    this.sfx.dispose()
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh
      mesh.geometry?.dispose()
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose())
      else mat?.dispose()
    })
    this.envMap.dispose()
    this.radial.dispose()
    this.renderer.dispose()
    this.container.removeChild(this.renderer.domElement)
  }

  // ── setup ────────────────────────────────────────────────────────────

  private buildRenderer(): THREE.WebGLRenderer {
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    renderer.setPixelRatio(this.pixelRatio)
    // No shadow map: soft contact blobs look better here and cost nothing
    renderer.shadowMap.enabled = false
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.0
    renderer.setClearColor(0x060608)
    return renderer
  }

  private buildScene(): THREE.Scene {
    const scene = new THREE.Scene()
    scene.fog = new THREE.Fog(0x060608, 8, 22)

    scene.add(new THREE.AmbientLight(0x1a1a1e, 1.0))

    const key = new THREE.DirectionalLight(0xffffff, 1.1)
    key.position.set(4, 8, 5)
    scene.add(key)

    const rim = new THREE.DirectionalLight(0x282830, 0.5)
    rim.position.set(-4, 2, -3)
    scene.add(rim)

    scene.add(this.overlay.mesh)
    return scene
  }

  private buildCamera(): THREE.PerspectiveCamera {
    const cam = new THREE.PerspectiveCamera(42, 1, 0.1, 100)
    cam.position.copy(CAMERA_BASE)
    cam.lookAt(CAMERA_TARGET)
    return cam
  }

  private buildObjects(): void {
    this.scene.add(this.platform)

    // Deck: a unit box scaled to the current (possibly crumbled) bounds
    const deckMat = new THREE.MeshStandardMaterial({ color: 0x3c4048, roughness: 1.0, metalness: 0.0 })
    this.deck = new THREE.Mesh(this.unitBox, deckMat)
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(this.unitBox),
      new THREE.LineBasicMaterial({ color: 0x9aa0aa })
    )
    this.deck.add(edges)
    this.platform.add(this.deck)
    this.layoutDeck(this.game.bounds)

    this.crumbleStrip = new THREE.Mesh(this.unitBox, new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.6, 0.2, 0.1), transparent: true, opacity: 0, depthWrite: false,
      blending: THREE.AdditiveBlending
    }))
    this.crumbleStrip.visible = false
    this.platform.add(this.crumbleStrip)

    // Ball
    const sphereGeo = new THREE.SphereGeometry(BALL_RADIUS, 48, 32)
    this.sphere = new THREE.Mesh(sphereGeo, createBallMaterial(this.envMap))
    this.sphere.position.set(0, SPHERE_Y + DROP_HEIGHT, 0)
    this.platform.add(this.sphere)

    this.shadowBlob = new THREE.Mesh(this.discGeo, this.shadowMat)
    this.shadowBlob.rotation.x = -Math.PI / 2
    this.shadowBlob.position.y = DECK_TOP + 0.001
    this.shadowBlob.scale.setScalar(BALL_RADIUS * 1.5)
    this.platform.add(this.shadowBlob)

    // Orb
    this.orb = new THREE.Mesh(
      new THREE.IcosahedronGeometry(ORB_RADIUS, 2),
      new THREE.MeshBasicMaterial({ color: GOLD })
    )
    this.orbGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.radial, color: new THREE.Color(1.6, 1.0, 0.25), transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false
    }))
    this.orbGlow.scale.setScalar(ORB_RADIUS * 7)
    this.orb.add(this.orbGlow)
    this.orb.visible = false
    this.platform.add(this.orb)

    // Gust direction arrow, lying on the deck
    const shape = new THREE.Shape()
    shape.moveTo(0.95, 0)
    shape.lineTo(0.15, 0.6)
    shape.lineTo(0.15, 0.22)
    shape.lineTo(-0.95, 0.22)
    shape.lineTo(-0.95, -0.22)
    shape.lineTo(0.15, -0.22)
    shape.lineTo(0.15, -0.6)
    shape.closePath()
    this.windArrowMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.7, 1.0, 1.8), transparent: true, opacity: 0, depthWrite: false,
      blending: THREE.AdditiveBlending
    })
    const arrow = new THREE.Mesh(new THREE.ShapeGeometry(shape), this.windArrowMat)
    arrow.rotation.x = -Math.PI / 2
    this.windArrow.add(arrow)
    this.windArrow.position.y = DECK_TOP + 0.005
    this.windArrow.visible = false
    this.platform.add(this.windArrow)

    this.trail.object.position.y = DECK_TOP + 0.003
    this.platform.add(this.trail.object)
    this.platform.add(this.particles.object)
  }

  private layoutDeck(b: Bounds): void {
    this.deck.scale.set(b.maxX - b.minX, PLATFORM_H, b.maxZ - b.minZ)
    this.deck.position.set((b.minX + b.maxX) / 2, 0, (b.minZ + b.maxZ) / 2)
  }

  /** Box covering the strip of deck that a crumble on `side` removes. */
  private stripRect(b: Bounds, side: Side, depth: number): { x: number; z: number; w: number; d: number } {
    switch (side) {
      case 'minX': return { x: b.minX + depth / 2, z: (b.minZ + b.maxZ) / 2, w: depth, d: b.maxZ - b.minZ }
      case 'maxX': return { x: b.maxX - depth / 2, z: (b.minZ + b.maxZ) / 2, w: depth, d: b.maxZ - b.minZ }
      case 'minZ': return { x: (b.minX + b.maxX) / 2, z: b.minZ + depth / 2, w: b.maxX - b.minX, d: depth }
      case 'maxZ': return { x: (b.minX + b.maxX) / 2, z: b.maxZ - depth / 2, w: b.maxX - b.minX, d: depth }
    }
  }

  private readonly handleResize = (): void => {
    const w = this.container.clientWidth
    const h = this.container.clientHeight
    if (w === 0 || h === 0) return
    this.renderer.setSize(w, h)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.overlay.setAspect(w / h)
  }

  private readonly unlockAudio = (): void => {
    this.sfx.unlock()
  }

  private readonly handleManualInput = (): void => {
    if (!this.input.autopilot) return
    // A human took over: hand them a fresh round
    this.input.autopilot = false
    this.bot.reset()
    this.game.reset()
    this.resetVisuals()
  }

  private resetVisuals(): void {
    this.trail.clear()
    this.sphereQuat.identity()
    this.sphere.quaternion.identity()
    this.layoutDeck(this.game.bounds)
    for (const id of [...this.meteors.keys()]) this.removeMeteor(id)
    for (const id of [...this.icePatches.keys()]) this.removeIce(id)
  }

  // ── frame loop ───────────────────────────────────────────────────────

  private animate = (): void => {
    this.raf = requestAnimationFrame(this.animate)

    const rawDt = this.clock.getDelta()
    const dt = Math.min(rawDt, 0.05)
    const elapsed = this.clock.elapsedTime
    this.adaptResolution(rawDt)

    const game = this.game
    if (game.phase === 'dropping' && game.phaseTime === 0) {
      // Between rounds: hand over to the demo bot if nobody has touched anything
      if (performance.now() - this.input.lastManualInput > AUTOPILOT_IDLE_MS) this.input.autopilot = true
      this.resetVisuals()
    }

    if (this.input.mode === 'autopilot') this.bot.update(game, dt)
    this.input.update(dt, this.bot.roll, this.bot.pitch)
    const roll = this.input.roll
    const pitch = this.input.pitch

    game.step(dt, roll, pitch, this.rollingSpeed)
    const events = game.drainEvents()
    for (const e of events) this.handleEvent(e)

    // Visual-only jolt after impacts: a damped wobble on top of the real tilt
    this.joltTime += dt
    const jolt = this.joltAmp * Math.exp(-this.joltTime * 5) * Math.cos(this.joltTime * 28)
    this.platform.rotation.z = roll + jolt * this.joltDirX
    this.platform.rotation.x = pitch + jolt * this.joltDirZ

    this.syncBall(dt, elapsed)
    this.syncOrb(elapsed)
    this.syncMeteors(dt)
    this.syncIce()
    this.syncCrumble(dt, elapsed)
    this.syncWind()

    this.particles.update(dt)
    this.trail.update(elapsed)

    // Camera shake
    this.shake = Math.max(0, this.shake - dt * 2.2)
    const s = this.shake * this.shake
    this.camera.position.set(
      CAMERA_BASE.x + (Math.random() - 0.5) * s,
      CAMERA_BASE.y + (Math.random() - 0.5) * s,
      CAMERA_BASE.z + (Math.random() - 0.5) * s * 0.5
    )
    this.camera.lookAt(CAMERA_TARGET)

    // Overlay: red edge glow when the ball nears an edge
    this.flash = Math.max(0, this.flash - dt * 3)
    const u = this.overlay.uniforms
    u.uTime.value = elapsed
    u.uFlash.value = this.flash
    u.uDanger.value = game.phase === 'playing' ? this.edgeDanger() : 0

    this.renderer.render(this.scene, this.camera)

    if (this.onFrame) {
      const hud = this.hud
      hud.phase = game.phase
      hud.score = game.score
      hud.seconds = game.roundTime
      hud.level = game.level
      hud.combo = game.combo
      hud.calm = game.calm
      hud.meteorIncoming = game.meteorIncoming
      hud.gust = game.gust ? game.gust.state : null
      hud.mode = this.roundMode === 'autopilot' ? 'autopilot' : this.input.mode
      hud.rollRad = roll
      hud.pitchRad = pitch
      this.onFrame(hud)
    }
  }

  /** Drop render resolution if the GPU can't keep up (integrated graphics at high DPI). */
  private adaptResolution(rawDt: number): void {
    if (rawDt > 0.1 || document.hidden) return
    this.frameEma = this.frameEma * 0.95 + rawDt * 0.05
    this.perfTimer += rawDt
    if (this.perfTimer < 2) return
    this.perfTimer = 0
    if (this.frameEma > 1 / 45 && this.pixelRatio > MIN_PIXEL_RATIO) {
      this.pixelRatio = Math.max(MIN_PIXEL_RATIO, this.pixelRatio - 0.2)
      this.renderer.setPixelRatio(this.pixelRatio)
      this.handleResize()
    }
  }

  private edgeDanger(): number {
    const b = this.game.bounds
    const { x, z } = this.game.ball
    const d = Math.min(
      x - (b.minX + FALL_MARGIN), (b.maxX - FALL_MARGIN) - x,
      z - (b.minZ + FALL_MARGIN), (b.maxZ - FALL_MARGIN) - z
    )
    return Math.max(0, Math.min(1, 1 - d / 0.6))
  }

  private handleEvent(e: GameEvent): void {
    switch (e.type) {
      case 'roundStart':
        this.roundMode = this.input.mode
        this.sfx.land()
        this.particles.burst(0, DECK_TOP + 0.02, 0, 24, 1.6, DUST, 0.6, 0.4)
        this.shake = Math.max(this.shake, 0.25)
        break
      case 'roundEnd':
        this.sfx.fall()
        break
      case 'levelUp':
        if (e.level > 1) {
          this.sfx.levelUp()
          this.flash = 0.35
        }
        break
      case 'orb':
        this.sfx.orb(e.combo)
        this.particles.burst(e.x, DECK_TOP + 0.15, e.z, 18 + e.combo * 4, 1.8, GOLD, 0.7)
        break
      case 'comboLost':
        this.sfx.comboLost()
        break
      case 'gustWarn':
        this.sfx.gustWarn()
        break
      case 'gust':
        this.sfx.gust()
        this.shake = Math.max(this.shake, 0.2)
        break
      case 'meteorWarn':
        this.addMeteor(e.id)
        this.sfx.meteorWarn(e.warn)
        break
      case 'meteorImpact': {
        const k = e.strength / 4
        this.sfx.impact(e.strength)
        this.particles.burst(e.x, DECK_TOP + 0.05, e.z, 70, 3.2 * k, SPARK, 0.8)
        this.particles.burst(e.x, DECK_TOP + 0.05, e.z, 40, 1.6 * k, DUST, 1.2, 0.5)
        this.shake = Math.max(this.shake, 0.55 * Math.min(1.4, k))
        this.flash = Math.max(this.flash, 0.2)
        this.joltTime = 0
        this.joltAmp = 0.035 * Math.min(1.5, k)
        // Tip the board toward the impact point
        const d = Math.hypot(e.x, e.z) || 1
        this.joltDirX = -e.x / d
        this.joltDirZ = e.z / d
        break
      }
      case 'bump':
        this.sfx.bump(e.speed)
        this.particles.burst(e.x, SPHERE_Y, e.z, 8, 1.2, SPARK, 0.3)
        break
      case 'crumbleWarn':
        this.sfx.crumbleWarn()
        break
      case 'crumble':
        this.sfx.crumble()
        this.shake = Math.max(this.shake, 0.35)
        this.spawnChunks(e.from, e.side)
        this.layoutDeck(e.to)
        break
      case 'ice':
        this.addIce(e.id, e.x, e.z, e.r)
        break
    }
    this.onEvent?.(e, this.roundMode)
  }

  // ── per-object sync ──────────────────────────────────────────────────

  private syncBall(dt: number, elapsed: number): void {
    const game = this.game
    const { x, z } = game.ball

    switch (game.phase) {
      case 'dropping': {
        const progress = Math.min(game.phaseTime / DROP_DURATION, 1.0)
        const ease = progress * progress            // quadratic ease-in (accelerating fall)
        this.sphere.position.set(0, SPHERE_Y + DROP_HEIGHT * (1 - ease), 0)
        this.shadowBlob.visible = true
        this.shadowBlob.position.set(0, DECK_TOP + 0.001, 0)
        this.shadowBlob.scale.setScalar(BALL_RADIUS * 1.5 * (0.3 + 0.7 * ease))
        break
      }

      case 'playing': {
        const prevX = this.sphere.position.x
        const prevZ = this.sphere.position.z
        this.sphere.position.set(x, SPHERE_Y, z)
        this.shadowBlob.visible = true
        this.shadowBlob.position.set(x, DECK_TOP + 0.001, z)
        this.shadowBlob.scale.setScalar(BALL_RADIUS * 1.5)
        this.rollSphere(this.sphere, this.sphereQuat, x - prevX, z - prevZ, BALL_RADIUS)
        this.trail.sample(x, z, elapsed)
        // Ice under the ball throws up a little frost
        if (Math.hypot(game.ball.vx, game.ball.vz) > 1.2 && this.onIce(x, z) && Math.random() < 0.5) {
          this.particles.emit(x, DECK_TOP + 0.02, z, (Math.random() - 0.5) * 0.4, 0.3, (Math.random() - 0.5) * 0.4, ICE_DUST, 0.4)
        }
        break
      }

      case 'recovering': {
        // Ball flies off the edge and falls downward
        const t = game.phaseTime
        this.sphere.position.set(
          x + game.fallVx * t * 1.4,
          SPHERE_Y - FALL_GRAVITY * t * t,
          z + game.fallVz * t * 1.4
        )
        this.rollSphere(this.sphere, this.sphereQuat, game.fallVx * dt * 1.4, game.fallVz * dt * 1.4, BALL_RADIUS)
        this.shadowBlob.visible = false
        break
      }
    }
  }

  /** Accumulate true rolling rotation from the distance travelled. */
  private rollSphere(mesh: THREE.Object3D, quat: THREE.Quaternion, dx: number, dz: number, radius: number): void {
    const distance = Math.hypot(dx, dz)
    if (distance < 1e-6) return
    this.tmpAxis.set(-dz, 0, dx).normalize()
    this.tmpQuat.setFromAxisAngle(this.tmpAxis, -distance / radius)
    quat.premultiply(this.tmpQuat)
    mesh.quaternion.copy(quat)
  }

  private onIce(x: number, z: number): boolean {
    return this.game.ice.some((p) => Math.hypot(x - p.x, z - p.z) < p.r)
  }

  private syncOrb(elapsed: number): void {
    const o = this.game.orb
    const show = !!o && this.game.phase === 'playing'
    this.orb.visible = show
    if (!o || !show) return
    const pop = Math.min(1, o.age / 0.25)
    this.orb.scale.setScalar(pop * (1 + 0.08 * Math.sin(elapsed * 6)))
    this.orb.position.set(o.x, DECK_TOP + ORB_RADIUS + 0.06 + 0.05 * Math.sin(elapsed * 3), o.z)
    this.orb.rotation.y = elapsed * 2
    this.orbGlow.material.opacity = 0.55 + 0.25 * Math.sin(elapsed * 5)
  }

  private addMeteor(id: number): void {
    const material = this.meteorMat.clone()
    const mesh = new THREE.Mesh(this.meteorGeo, material)
    mesh.visible = false
    const shadow = new THREE.Mesh(this.discGeo, this.shadowMat)
    shadow.rotation.x = -Math.PI / 2
    const warnMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.8, 0.25, 0.1), transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide
    })
    const ring = new THREE.Mesh(this.ringGeo, warnMaterial)
    ring.rotation.x = -Math.PI / 2
    const disc = new THREE.Mesh(this.discGeo, warnMaterial)
    disc.rotation.x = -Math.PI / 2
    this.platform.add(mesh, shadow, ring, disc)
    this.meteors.set(id, { mesh, material, shadow, ring, disc, warnMaterial, quat: new THREE.Quaternion(), lastX: 0, lastZ: 0 })
  }

  private removeMeteor(id: number): void {
    const v = this.meteors.get(id)
    if (!v) return
    this.platform.remove(v.mesh, v.shadow, v.ring, v.disc)
    v.material.dispose()
    v.warnMaterial.dispose()
    this.meteors.delete(id)
  }

  private syncMeteors(dt: number): void {
    const live = this.game.meteors
    for (const m of live) {
      const v = this.meteors.get(m.id)
      if (!v) continue
      const { x, z } = m.body
      const warnVisible = m.state === 'incoming'
      v.ring.visible = v.disc.visible = warnVisible

      switch (m.state) {
        case 'incoming': {
          const p = Math.min(1, m.t / m.warn)
          const pulse = 0.5 + 0.5 * Math.sin(m.t * (10 + 25 * p))
          v.ring.position.set(x, DECK_TOP + 0.004, z)
          v.ring.scale.setScalar(METEOR_RADIUS * (2.6 - 1.2 * p))
          v.disc.position.set(x, DECK_TOP + 0.003, z)
          v.disc.scale.setScalar(METEOR_RADIUS * 1.4 * p)
          v.warnMaterial.opacity = 0.25 + 0.45 * pulse * p + 0.2
          // The rock itself only appears for the last moment of the warning
          const fallStart = m.warn - METEOR_FALL_TIME
          if (m.t >= fallStart) {
            const f = (m.t - fallStart) / METEOR_FALL_TIME
            v.mesh.visible = true
            v.mesh.position.set(x, METEOR_Y + METEOR_DROP * (1 - f * f), z)
            v.mesh.rotation.x += dt * 6
            v.material.emissiveIntensity = 0.45
            v.shadow.visible = true
            v.shadow.position.set(x, DECK_TOP + 0.002, z)
            v.shadow.scale.setScalar(METEOR_RADIUS * (0.6 + 0.9 * f))
            this.particles.emit(x + (Math.random() - 0.5) * 0.2, v.mesh.position.y + 0.3, z + (Math.random() - 0.5) * 0.2,
              0, 1.5, 0, SPARK, 0.35)
          } else {
            v.shadow.visible = false
          }
          v.lastX = x
          v.lastZ = z
          break
        }

        case 'rolling': {
          v.mesh.visible = true
          v.mesh.position.set(x, METEOR_Y, z)
          v.mesh.scale.setScalar(1)
          this.rollSphere(v.mesh, v.quat, x - v.lastX, z - v.lastZ, METEOR_RADIUS)
          // Glows hot on landing, then cools
          v.material.emissiveIntensity = 0.4 * Math.exp(-m.t * 1.5) + (m.t > METEOR_LIFE - 1 ? 0.3 : 0)
          v.shadow.visible = true
          v.shadow.position.set(x, DECK_TOP + 0.002, z)
          v.shadow.scale.setScalar(METEOR_RADIUS * 1.5)
          v.lastX = x
          v.lastZ = z
          break
        }

        case 'sinking': {
          const k = 1 - Math.min(1, m.t / SINK_DURATION)
          v.mesh.position.set(x, METEOR_Y - (1 - k) * METEOR_RADIUS, z)
          v.mesh.scale.setScalar(Math.max(0.001, k))
          v.shadow.scale.setScalar(METEOR_RADIUS * 1.5 * k)
          if (Math.random() < 0.3) this.particles.emit(x, DECK_TOP + 0.05, z, (Math.random() - 0.5), 0.6, (Math.random() - 0.5), DUST, 0.6)
          break
        }

        case 'falling':
          v.mesh.position.set(x, METEOR_Y - FALL_GRAVITY * m.t * m.t, z)
          this.rollSphere(v.mesh, v.quat, x - v.lastX, z - v.lastZ, METEOR_RADIUS)
          v.shadow.visible = false
          v.lastX = x
          v.lastZ = z
          break
      }
    }

    if (live.length !== this.meteors.size) {
      for (const id of [...this.meteors.keys()]) {
        if (!live.some((m) => m.id === id)) this.removeMeteor(id)
      }
    }
  }

  private addIce(id: number, x: number, z: number, r: number): void {
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.35, 0.65, 0.9), transparent: true, opacity: 0, depthWrite: false,
      blending: THREE.AdditiveBlending
    })
    const mesh = new THREE.Mesh(this.discGeo, material)
    mesh.rotation.x = -Math.PI / 2
    mesh.position.set(x, DECK_TOP + 0.0015, z)
    mesh.scale.setScalar(r)
    const rim = new THREE.Mesh(this.ringGeo, material)
    rim.position.z = 0.0005
    mesh.add(rim)
    this.platform.add(mesh)
    this.icePatches.set(id, { mesh, material })
  }

  private removeIce(id: number): void {
    const v = this.icePatches.get(id)
    if (!v) return
    this.platform.remove(v.mesh)
    v.material.dispose()
    this.icePatches.delete(id)
  }

  private syncIce(): void {
    for (const p of this.game.ice) {
      const v = this.icePatches.get(p.id)
      if (!v) continue
      const fade = Math.min(1, p.age / ICE_FADE, (ICE_LIFE - p.age) / ICE_FADE)
      v.material.opacity = 0.35 * Math.max(0, fade)
    }
    if (this.game.ice.length !== this.icePatches.size) {
      for (const id of [...this.icePatches.keys()]) {
        if (!this.game.ice.some((p) => p.id === id)) this.removeIce(id)
      }
    }
  }

  private syncCrumble(dt: number, elapsed: number): void {
    const c = this.game.crumble
    this.crumbleStrip.visible = !!c
    if (c) {
      const r = this.stripRect(this.game.bounds, c.side, 0.4)
      this.crumbleStrip.position.set(r.x, 0.002, r.z)
      this.crumbleStrip.scale.set(r.w, PLATFORM_H * 1.15, r.d)
      const p = c.t / CRUMBLE_WARN
      const mat = this.crumbleStrip.material as THREE.MeshBasicMaterial
      mat.opacity = 0.15 + 0.35 * p * (0.5 + 0.5 * Math.sin(elapsed * (8 + 20 * p)))
      if (Math.random() < 0.3 * p) {
        this.particles.emit(r.x + (Math.random() - 0.5) * r.w, DECK_TOP, r.z + (Math.random() - 0.5) * r.d,
          0, 0.4, 0, DUST, 0.5, -0.2)
      }
    }

    if (this.chunks.length === 0) return
    for (const ch of this.chunks) {
      ch.age += dt
      ch.vy -= FALL_GRAVITY * dt
      ch.mesh.position.x += ch.vx * dt
      ch.mesh.position.y += ch.vy * dt
      ch.mesh.position.z += ch.vz * dt
      ch.mesh.rotation.x += ch.spinX * dt
      ch.mesh.rotation.z += ch.spinZ * dt
    }
    const dead = this.chunks.filter((ch) => ch.age > 1.6)
    if (dead.length) {
      for (const ch of dead) this.platform.remove(ch.mesh)
      this.chunks = this.chunks.filter((ch) => ch.age <= 1.6)
    }
  }

  private spawnChunks(from: Bounds, side: Side): void {
    const r = this.stripRect(from, side, 0.4)
    const alongX = side === 'minZ' || side === 'maxZ'
    const length = alongX ? r.w : r.d
    const pieces = 6
    const outX = side === 'minX' ? -1 : side === 'maxX' ? 1 : 0
    const outZ = side === 'minZ' ? -1 : side === 'maxZ' ? 1 : 0
    for (let i = 0; i < pieces; i++) {
      const offset = -length / 2 + (i + 0.5) * (length / pieces)
      const mesh = new THREE.Mesh(this.unitBox, this.chunkMat)
      mesh.scale.set(alongX ? length / pieces * 0.96 : r.w, PLATFORM_H, alongX ? r.d : length / pieces * 0.96)
      mesh.position.set(r.x + (alongX ? offset : 0), 0, r.z + (alongX ? 0 : offset))
      this.platform.add(mesh)
      this.chunks.push({
        mesh,
        vx: outX * (0.4 + Math.random() * 0.6) + (Math.random() - 0.5) * 0.3,
        vy: Math.random() * 0.8,
        vz: outZ * (0.4 + Math.random() * 0.6) + (Math.random() - 0.5) * 0.3,
        spinX: (Math.random() - 0.5) * 6,
        spinZ: (Math.random() - 0.5) * 6,
        age: 0
      })
      this.particles.burst(mesh.position.x, DECK_TOP, mesh.position.z, 6, 0.8, DUST, 0.8, 0.3)
    }
  }

  private syncWind(): void {
    const g = this.game.gust
    this.windArrow.visible = !!g
    if (!g) return

    // Arrow pulses while the gust builds, then sweeps across while it blows
    this.windArrow.rotation.y = Math.atan2(-g.dirZ, g.dirX)
    if (g.state === 'warn') {
      const p = g.t / GUST_WARN
      this.windArrowMat.opacity = (0.3 + 0.4 * p) * (0.65 + 0.35 * Math.sin(g.t * 18))
      this.windArrow.position.x = -g.dirX * 0.4
      this.windArrow.position.z = -g.dirZ * 0.4
    } else {
      const p = g.t / GUST_BLOW
      this.windArrowMat.opacity = 0.8 * (1 - p)
      this.windArrow.position.x = g.dirX * (p * 1.6 - 0.4)
      this.windArrow.position.z = g.dirZ * (p * 1.6 - 0.4)
    }

    // Streaks enter from the upwind edge: faint while warning, dense while blowing
    const count = g.state === 'warn' ? 1 : 6
    const speed = g.state === 'warn' ? 3.5 : 9
    const color = g.state === 'warn' ? WIND : ICE_DUST
    for (let n = 0; n < count; n++) {
      const side = (Math.random() - 0.5) * PLATFORM_HALF * 1.9
      const x = -g.dirX * PLATFORM_HALF * 1.1 - g.dirZ * side
      const z = -g.dirZ * PLATFORM_HALF * 1.1 + g.dirX * side
      this.particles.emit(x, DECK_TOP + 0.05 + Math.random() * 0.45, z,
        g.dirX * speed, 0, g.dirZ * speed, color, 0.9)
    }
  }
}
