import * as THREE from 'three'
import { Trail } from './trail'
import { Particles } from './particles'
import { Overlay } from './overlay'
import { Sfx } from './audio'
import { TiltInput, ControlMode } from './input'
import { BallTuning, DEFAULT_TUNING, FRICTION_RANGE, WEIGHT_RANGE, TILT_ACCEL } from './physics'
import { BallFall, Slab, spinQuaternion } from './fall'
import { createDimpledBallGeometry, createDimpledBallMaterial, createEnvironment, createMeteorMaterial } from './sphere-material'
import { CoinViews } from './coin-view'
import { HazardViews } from './hazard-view'
import { RocketViews } from './rocket-view'
import {
  Game, GameEvent, Bounds, Phase, Pit,
  BALL_RADIUS, METEOR_RADIUS, FALL_MARGIN, PLATFORM_HALF, PIT_OPEN, PIT_RADIUS, BLAST_RADIUS,
  DROP_DURATION, SINK_DURATION, METEOR_LIFE, GUST_WARN, GUST_BLOW
} from '../game/Game'
import { Bot } from '../game/bot'
import { LEVEL_DURATION, MAX_LEVEL } from '../game/difficulty'

const PLATFORM_H = 0.08
/** Corners on a punched hole's broken edge */
const HOLE_EDGE_POINTS = 22
const DECK_TOP = PLATFORM_H / 2
const SPHERE_Y = DECK_TOP + BALL_RADIUS   // resting Y in platform-local space
const METEOR_Y = DECK_TOP + METEOR_RADIUS

const DROP_HEIGHT    = 5.0   // units above SPHERE_Y the ball starts dropping from
const FALL_GRAVITY   = 12.0  // local-Y acceleration when the ball drops through a pit
/** Below this the lost ball is out of sight and stops being drawn */
const FALL_HIDE_Y = -30
const METEOR_DROP    = 5.0   // meteor starts this far up its entry line
const METEOR_FALL_TIME = 0.6 // last part of the warning: the meteor is visible and falling
/** Meteors streak in on a slant from the back left, not straight down */
const METEOR_SLANT = new THREE.Vector3(-0.55, 1, -0.4).normalize()
/** Speed along its line as the meteor reaches the plate (end of its eased fall) */
const METEOR_HIT_SPEED = (2 * METEOR_DROP) / METEOR_FALL_TIME
/** Share of that speed it keeps after breaking through the plate */
const PUNCH_KEEP = 0.55
/** Downward pull on a meteor under the plate */
const PUNCH_GRAVITY = 30
/** The rock sheds pieces to this size squeezing through the hole */
const PUNCH_SCALE = (PIT_RADIUS * 0.92) / METEOR_RADIUS
const PUNCH_SQUEEZE = 0.06
/** Plate debris: fixed set of chunk lifetimes */
const CHUNK_LIFE = 1.6
/** Screen pixels kept free above the 3D view for the coin count, so no text lies over the platform */
const TOP_INSET = 112
const BASE_FOV = 42
const AUTOPILOT_IDLE_MS = 10_000
const MAX_PIXEL_RATIO = 1.5
const MIN_PIXEL_RATIO = 0.6
const CAMERA_BASE = new THREE.Vector3(0, 5.5, 7.5)
const CAMERA_TARGET = new THREE.Vector3(0, 0.3, 0)

const SPARK = new THREE.Color(2.2, 0.7, 0.15)
const DUST = new THREE.Color(0.35, 0.33, 0.32)
const GOLD = new THREE.Color(2.4, 1.7, 0.4)
const WIND = new THREE.Color(0.45, 0.65, 1.0)
const WIND_STREAK = new THREE.Color(0.5, 0.9, 1.2)
const SILVER = new THREE.Color(1.2, 1.4, 1.8)
const VOID = new THREE.Color(0.6, 0.2, 1.2)
const FIRE = new THREE.Color(2.6, 1.0, 0.25)
const SMOKE = new THREE.Color(0.3, 0.28, 0.28)
const BLAST_RING = new THREE.Color(2.4, 0.9, 0.3)
const WHITE_HOT = new THREE.Color(2.5, 2.3, 2.0)
const CONFETTI = [
  new THREE.Color(2.4, 1.7, 0.4), new THREE.Color(2.2, 0.4, 1.2), new THREE.Color(0.4, 1.6, 2.4),
  new THREE.Color(0.6, 2.2, 0.6), new THREE.Color(2.4, 0.9, 0.3)
]
/** Startup warm-up: a hidden late round, drawn every few steps, compiles every shader up front */
const WARMUP_STEPS = 1200
const WARMUP_ROUND_TIME = 150
/** Drop resolution when frames average slower than this (60 fps with a little slack) */
const SLOW_FRAME = 1 / 55
/**
 * The dark backdrop drifts warmer as the round gets harder: near-black, navy,
 * purple, wine, and finally a smouldering ember red when nobody can keep up.
 */
const BACKDROP = [0x060608, 0x070a18, 0x10081a, 0x1a0712, 0x2a0806].map((h) => new THREE.Color(h))
const BACKDROP_SPAN = LEVEL_DURATION * MAX_LEVEL
/** Mid-grey plate: lighter than the dark background, a step darker than the steel ball */
const DECK_COLOR = 0x555c67

export interface HudSnapshot {
  phase: Phase
  seconds: number
  level: number
  /** 0..1 stillness meter */
  calm: number
  coins: number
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
  glow: THREE.Sprite
  glowMat: THREE.SpriteMaterial
  warnMaterial: THREE.MeshBasicMaterial
  quat: THREE.Quaternion
  lastX: number
  lastZ: number
  /** Set when it broke through the plate: it carries on under it with its own momentum */
  punch: { x: number; y: number; z: number; vx: number; vy: number; vz: number; hx: number; hz: number } | null
}

interface Chunk {
  mesh: THREE.Mesh
  vx: number
  vy: number
  vz: number
  spinX: number
  spinZ: number
  age: number
  /** Downward pull; plate pieces blasted through fall harder than ones popped up */
  gravity: number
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

/** Lumpy rock: an icosphere pushed in and out by smooth noise of its own position. */
function meteorGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(METEOR_RADIUS, 2)
  const pos = geo.attributes.position as THREE.BufferAttribute
  const v = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i)
    const n = v.clone().normalize()
    // Same position, same bump: shared corners of the unindexed faces stay welded
    const bump = 0.16 * Math.sin(n.x * 4.1 + 1.3) * Math.sin(n.y * 3.7 + 0.4) * Math.sin(n.z * 4.6 + 2.1)
      + 0.07 * Math.sin(n.x * 11 + n.y * 7) * Math.cos(n.z * 9 - n.x * 5)
    v.multiplyScalar(1 + bump)
    pos.setXYZ(i, v.x, v.y, v.z)
  }
  geo.computeVertexNormals()
  return geo
}

/** Plate with round holes cut where rockets blew through it. */
function deckGeometry(b: Bounds, pits: Pit[]): THREE.BufferGeometry {
  // Shape lives in XY with y = -z, extruded upward after the rotation below
  const shape = new THREE.Shape()
  shape.moveTo(b.minX, -b.maxZ)
  shape.lineTo(b.maxX, -b.maxZ)
  shape.lineTo(b.maxX, -b.minZ)
  shape.lineTo(b.minX, -b.minZ)
  shape.closePath()
  for (const p of pits) {
    const open = Math.min(1, p.age / PIT_OPEN)
    const r = p.r * (1 - (1 - open) * (1 - open))
    if (r < 0.01) continue
    // Broken-out edge, the same shape every rebuild (seeded by the pit id)
    const hole = new THREE.Path()
    for (let i = 0; i < HOLE_EDGE_POINTS; i++) {
      const a = -(i / HOLE_EDGE_POINTS) * Math.PI * 2
      const n = Math.sin(p.id * 12.9898 + i * 78.233) * 43758.5453
      const rr = r * (0.88 + 0.22 * (n - Math.floor(n)))
      if (i === 0) hole.moveTo(p.x + Math.cos(a) * rr, -p.z + Math.sin(a) * rr)
      else hole.lineTo(p.x + Math.cos(a) * rr, -p.z + Math.sin(a) * rr)
    }
    hole.closePath()
    shape.holes.push(hole)
  }
  const geo = new THREE.ExtrudeGeometry(shape, { depth: PLATFORM_H, bevelEnabled: false, curveSegments: 32 })
  geo.rotateX(-Math.PI / 2)
  geo.translate(0, -PLATFORM_H / 2, 0)
  return geo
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
  private deckEdges!: THREE.LineSegments
  private deckKey = ''
  /** Holds the ball's position; the sphere inside only rolls */
  private ballRig = new THREE.Group()
  private fovKick = 0
  private rocketViews: RocketViews
  private sphere!: THREE.Mesh
  private shadowBlob!: THREE.Mesh
  private coinViews: CoinViews
  private hazardViews: HazardViews
  /** Shader programs kept for the whole session, so freeing a meteor never forces a recompile */
  private readonly pinnedPrograms = new WeakSet<object>()
  private programCount = 0
  private warmDraws = 0
  private tickTimer = 0
  private windArrow = new THREE.Group()
  private windArrowMat!: THREE.MeshBasicMaterial
  private trail = new Trail()
  private particles = new Particles()
  private overlay = new Overlay()
  private envMap: THREE.Texture
  private radial = radialTexture()
  private sphereQuat = new THREE.Quaternion()
  /** The ball going over the edge, simulated */
  private fall = new BallFall(BALL_RADIUS)
  private fallStarted = false
  private readonly slab: Slab = { minX: 0, maxX: 0, minZ: 0, maxZ: 0, top: DECK_TOP, bottom: -DECK_TOP }
  private readonly fallGravity = new THREE.Vector3()
  private readonly invQuat = new THREE.Quaternion()
  private raf = 0
  private rollingSpeed = 1
  private pixelRatio: number
  private frameEma = 1 / 60
  private perfTimer = 0

  // Shared resources for hazards
  private meteorGeo = meteorGeometry()
  private meteorMat: THREE.MeshStandardMaterial
  private ringGeo = new THREE.RingGeometry(0.86, 1, 48)
  private discGeo = new THREE.CircleGeometry(1, 48)
  private unitBox = new THREE.BoxGeometry(1, 1, 1)
  private chunkMat = new THREE.MeshStandardMaterial({ color: DECK_COLOR, roughness: 0.6, metalness: 0.2 })
  private meteors = new Map<number, MeteorView>()
  private chunks: Chunk[] = []
  private shadowMat: THREE.MeshBasicMaterial

  // Feedback state
  private shake = 0
  private flash = 0
  private readonly backdrop = BACKDROP[0].clone()
  private readonly backdropTarget = new THREE.Color()
  private joltTime = 10
  private joltAmp = 0
  private joltDirX = 0
  private joltDirZ = 0

  // Scratch objects — nothing is allocated inside the frame loop
  private readonly tmpAxis = new THREE.Vector3()
  private readonly tmpQuat = new THREE.Quaternion()
  private readonly hud: HudSnapshot = {
    phase: 'dropping', seconds: 0, level: 1, calm: 0, coins: 0,
    meteorIncoming: false, gust: null, mode: 'autopilot', rollRad: 0, pitchRad: 0
  }
  /** Who is playing the current round; autopilot rounds don't count for scores */
  private roundMode: ControlMode = 'autopilot'

  /** While set, the game clock stands still (the scene keeps rendering) */
  private paused = false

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
    this.coinViews = new CoinViews(this.envMap, this.radial, this.shadowMat, DECK_TOP)
    this.hazardViews = new HazardViews(DECK_TOP)
    this.rocketViews = new RocketViews(this.envMap, DECK_TOP)
    this.buildObjects()

    this.input = new TiltInput()
    this.input.onManualInput = this.handleManualInput

    container.appendChild(this.renderer.domElement)
    this.handleResize()
    window.addEventListener('resize', this.handleResize)
    window.addEventListener('pointerdown', this.unlockAudio)
    window.addEventListener('keydown', this.unlockAudio)

    if (import.meta.env.DEV) {
      (window as unknown as { __balanceLab: SceneManager }).__balanceLab = this
    }
    const warmStart = performance.now()
    this.warmUp()
    if (import.meta.env.DEV) console.info(`[scene] warm-up ${(performance.now() - warmStart).toFixed(0)} ms, ${this.programCount} shaders, ${this.warmDraws} draws`)
    this.animate()
  }

  /** Freeze the round, e.g. while a player types their name after dying. */
  pause(): void {
    this.paused = true
  }

  resume(): void {
    this.paused = false
    // Typing a name is not idling: don't hand the next round to the demo bot
    this.input.lastManualInput = performance.now()
  }

  setSensorConnected(connected: boolean): void {
    const wasConnected = this.input.sensorConnected
    this.input.sensorConnected = connected
    // The sensor usually connects while the demo bot is already playing the
    // first round. That round stays the bot's (no name, no leaderboard), so
    // hand the player a fresh one, as a tilt key does.
    if (connected && !wasConnected && this.roundMode === 'autopilot' && !this.paused) {
      this.bot.reset()
      this.game.reset()
      this.resetVisuals()
    }
  }

  setRollingSpeed(speed: number): void {
    this.rollingSpeed = Number.isFinite(speed) ? Math.min(2, Math.max(0.25, speed)) : 1
  }

  /** Friction and weight of the player's ball, from the tuning panel. */
  setBallTuning(t: BallTuning): void {
    const clamp = (v: number, [lo, hi]: [number, number], d: number): number =>
      Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d
    this.game.tuning = {
      friction: clamp(t.friction, FRICTION_RANGE, DEFAULT_TUNING.friction),
      weight: clamp(t.weight, WEIGHT_RANGE, DEFAULT_TUNING.weight),
    }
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
    this.coinViews.dispose()
    this.hazardViews.dispose()
    this.rocketViews.dispose()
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
    renderer.toneMappingExposure = 1.1
    renderer.setClearColor(0x060608)
    return renderer
  }

  private buildScene(): THREE.Scene {
    const scene = new THREE.Scene()
    scene.fog = new THREE.Fog(0x060608, 8, 22)

    // The background stays dark; these only light the board, ball and coins
    scene.add(new THREE.AmbientLight(0x8a96ad, 1.4))

    const key = new THREE.DirectionalLight(0xfff0d8, 2.2)   // warm key
    key.position.set(4, 8, 5)
    scene.add(key)

    const rim = new THREE.DirectionalLight(0x6fa8ff, 1.4)   // cool rim from behind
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

    // Deck: rebuilt whenever the bounds shrink or a rocket blows a hole in it
    const deckMat = new THREE.MeshStandardMaterial({
      color: DECK_COLOR, roughness: 0.6, metalness: 0.2, envMap: this.envMap, envMapIntensity: 0.6
    })
    this.deck = new THREE.Mesh(new THREE.BufferGeometry(), deckMat)
    this.deckEdges = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xd8dde4 }))
    this.deck.add(this.deckEdges)
    this.platform.add(this.deck)
    this.syncDeck()


    // Ball
    // Dimpled white ball: the dimples turn with it, so every roll reads at a glance
    this.sphere = new THREE.Mesh(createDimpledBallGeometry(BALL_RADIUS), createDimpledBallMaterial(this.envMap))
    this.ballRig.position.set(0, SPHERE_Y + DROP_HEIGHT, 0)
    this.ballRig.add(this.sphere)
    this.platform.add(this.ballRig)

    this.shadowBlob = new THREE.Mesh(this.discGeo, this.shadowMat)
    this.shadowBlob.rotation.x = -Math.PI / 2
    this.shadowBlob.position.y = DECK_TOP + 0.001
    this.shadowBlob.scale.setScalar(BALL_RADIUS * 1.5)
    this.platform.add(this.shadowBlob)

    // Holes sit under coins; coins draw above
    this.platform.add(this.hazardViews.object)
    this.platform.add(this.rocketViews.object)
    this.platform.add(this.coinViews.object)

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

  private syncDeck(): void {
    const b = this.game.bounds
    let key = `${b.minX},${b.maxX},${b.minZ},${b.maxZ}`
    for (const p of this.game.pits) key += `|${p.id}:${Math.min(1, p.age / PIT_OPEN).toFixed(2)}`
    if (key === this.deckKey) return
    this.deckKey = key
    const geo = deckGeometry(b, this.game.pits)
    this.deck.geometry.dispose()
    this.deck.geometry = geo
    this.deckEdges.geometry.dispose()
    this.deckEdges.geometry = new THREE.EdgesGeometry(geo, 30)
  }

  private readonly handleResize = (): void => {
    const w = this.container.clientWidth
    const h = this.container.clientHeight
    if (w === 0 || h === 0) return
    // The 3D view fills the window below the coin count, never under it
    const viewH = h - Math.min(TOP_INSET, Math.round(h * 0.2))
    this.renderer.setSize(w, h)
    this.renderer.setViewport(0, 0, w, viewH)
    this.camera.aspect = w / viewH
    this.camera.updateProjectionMatrix()
    this.overlay.setAspect(w / viewH)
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
    this.sphere.scale.setScalar(1)
    this.sphere.visible = true
    // A ball that went over the edge was handed to world space: take it back
    if (this.ballRig.parent !== this.platform) this.platform.add(this.ballRig)
    this.ballRig.quaternion.identity()
    this.fallStarted = false
    this.coinViews.clear()
    this.hazardViews.clear()
    this.rocketViews.clear()
    this.syncDeck()
    for (const id of [...this.meteors.keys()]) this.removeMeteor(id)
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

    if (!this.paused) {
      game.step(dt, roll, pitch, this.rollingSpeed)
      const events = game.drainEvents()
      for (const e of events) this.handleEvent(e)
    }

    this.syncFrame(dt, elapsed, roll, pitch)

    // Camera shake
    this.shake = Math.max(0, this.shake - dt * 2.2)
    const s = this.shake * this.shake
    this.camera.position.set(
      CAMERA_BASE.x + (Math.random() - 0.5) * s,
      CAMERA_BASE.y + (Math.random() - 0.5) * s,
      CAMERA_BASE.z + (Math.random() - 0.5) * s * 0.5
    )
    this.camera.lookAt(CAMERA_TARGET)
    // Little zoom punch on every coin
    if (this.fovKick > 0) {
      this.fovKick = Math.max(0, this.fovKick - dt * 4)
      this.camera.fov = BASE_FOV - 2.2 * Math.sin(Math.PI * Math.min(1, this.fovKick))
      this.camera.updateProjectionMatrix()
    }

    // Overlay: red edge glow when the ball nears an edge
    this.flash = Math.max(0, this.flash - dt * 3)
    const u = this.overlay.uniforms
    u.uTime.value = elapsed
    u.uFlash.value = this.flash
    u.uDanger.value = game.phase === 'playing' ? this.edgeDanger() : 0

    this.syncBackdrop(dt, elapsed)
    this.renderer.render(this.scene, this.camera)
    this.pinPrograms()

    if (this.onFrame) {
      const hud = this.hud
      hud.phase = game.phase
      hud.seconds = game.roundTime
      hud.level = game.level
      hud.calm = game.calm
      hud.coins = game.coins
      hud.meteorIncoming = game.meteorIncoming
      hud.gust = game.gust ? game.gust.state : null
      hud.mode = this.roundMode === 'autopilot' ? 'autopilot' : this.input.mode
      hud.rollRad = roll
      hud.pitchRad = pitch
      this.onFrame(hud)
    }
  }

  /** Move the board, ball and every effect to the game's current state. */
  private syncFrame(dt: number, elapsed: number, roll: number, pitch: number): void {
    const game = this.game
    // Visual-only jolt after impacts: a damped wobble on top of the real tilt
    this.joltTime += dt
    const jolt = this.joltAmp * Math.exp(-this.joltTime * 5) * Math.cos(this.joltTime * 28)
    this.platform.rotation.z = roll + jolt * this.joltDirX
    this.platform.rotation.x = pitch + jolt * this.joltDirZ

    this.syncDeck()
    this.syncBall(dt, elapsed)
    this.rocketViews.sync(game, elapsed, dt, (x, y, z, vx, vy, vz, color, life) =>
      this.particles.emit(x, y, z, vx, vy, vz, color, life))
    this.coinViews.sync(game.coinList, elapsed, dt, game.phase === 'playing')
    this.hazardViews.sync(game, elapsed, (x, y, z) =>
      this.particles.emit(x, y, z, (Math.random() - 0.5) * 0.6, 0.8 + Math.random(), (Math.random() - 0.5) * 0.6, SPARK, 0.35))
    this.tickCoins(dt)
    this.syncMeteors(dt)
    this.syncChunks(dt)
    this.syncWind()

    this.particles.update(dt)
    this.trail.update(elapsed)
  }

  /**
   * Draw a busy late round once, hidden, before the first real frame, so every
   * shader the game can need is compiled at load instead of mid-round. The
   * round is then thrown away.
   */
  private warmUp(): void {
    const game = this.game
    const dt = 1 / 60
    const seen = new Set<string>()
    let fresh = false
    const see = (token: string): void => {
      if (seen.has(token)) return
      seen.add(token)
      fresh = true
    }
    for (let i = 0; i < WARMUP_STEPS; i++) {
      if (game.phase === 'playing' && game.roundTime < WARMUP_ROUND_TIME) game.roundTime = WARMUP_ROUND_TIME
      this.bot.update(game, dt)
      game.step(dt, this.bot.roll, this.bot.pitch, 1)
      for (const e of game.drainEvents()) this.handleEvent(e)
      // Draw only when something not drawn before is on screen: that is when a
      // new shader is needed. Each draw costs a full frame, compiling is cheap.
      see(`phase:${game.phase}:${game.phase === 'recovering' ? game.deathCause : ''}`)
      for (const m of game.meteors) see(`meteor:${m.state}`)
      for (const r of game.rockets) see(`rocket:${r.state}`)
      for (const c of game.coinList) see(`coin:${c.bonus}:${c.state}`)
      if (game.pits.length) see('pit')
      if (game.holes.length) see('hole')
      if (game.sweeper) see(`sweeper:${game.sweeper.state}`)
      if (game.gust) see(`gust:${game.gust.state}`)
      if (this.chunks.length) see('debris')
      if (fresh) {
        // Bring the views up to date only now: syncing every step is what costs
        fresh = false
        this.warmDraws++
        this.syncFrame(dt, i * dt, this.bot.roll, this.bot.pitch)
        this.renderer.render(this.scene, this.camera)
        this.pinPrograms()
      }
    }
    game.reset()
    game.drainEvents()
    this.resetVisuals()
    this.particles.clear()
    for (const ch of this.chunks) this.platform.remove(ch.mesh)
    this.chunks = []
    this.shake = 0
    this.flash = 0
    this.joltAmp = 0
    this.fovKick = 0
    this.camera.fov = BASE_FOV
    this.camera.updateProjectionMatrix()
    this.backdrop.copy(BACKDROP[0])
    this.platform.rotation.set(0, 0, 0)
  }

  /**
   * Keep every compiled shader for the session. three.js deletes a program when
   * the last material using it is freed, so each new meteor or coin would
   * compile it again (60-150 ms on D3D11). The set is small and fixed.
   */
  private pinPrograms(): void {
    const programs = this.renderer.info.programs
    if (!programs || programs.length === this.programCount) return
    for (const p of programs) {
      if (this.pinnedPrograms.has(p)) continue
      this.pinnedPrograms.add(p)
      ;(p as unknown as { usedTimes: number }).usedTimes++
    }
    this.programCount = programs.length
  }

  private confetti(x: number, y: number, z: number, count: number, speed: number): void {
    for (const c of CONFETTI) this.particles.burst(x, y, z, Math.ceil(count / CONFETTI.length), speed, c, 0.9, 0.6)
  }

  /** Damped wobble of the whole board, tipped toward (x, z). */
  private jolt(x: number, z: number, amp: number): void {
    this.joltTime = 0
    this.joltAmp = amp
    const d = Math.hypot(x, z) || 1
    this.joltDirX = -x / d
    this.joltDirZ = z / d
  }

  /** Ease the backdrop toward the colour for how far into the round we are. */
  private syncBackdrop(dt: number, elapsed: number): void {
    const game = this.game
    const k = game.phase === 'dropping' ? 0 : Math.min(1, game.roundTime / BACKDROP_SPAN)
    const f = k * (BACKDROP.length - 1)
    const i = Math.min(BACKDROP.length - 2, Math.floor(f))
    this.backdropTarget.copy(BACKDROP[i]).lerp(BACKDROP[i + 1], f - i)
    // In the last stretch it throbs, slowly, like embers
    if (k > 0.75) this.backdropTarget.multiplyScalar(1 + 0.35 * (k - 0.75) * 4 * (0.5 + 0.5 * Math.sin(elapsed * 2)))
    this.backdrop.lerp(this.backdropTarget, 1 - Math.exp(-dt * 0.8))
    this.renderer.setClearColor(this.backdrop)
    if (this.scene.fog) this.scene.fog.color.copy(this.backdrop)
  }

  /** Clock ticks for the coin that is about to run out. */
  private tickCoins(dt: number): void {
    const game = this.game
    if (game.phase !== 'playing') return
    let left = Infinity
    for (const c of game.coinList) {
      if (!c.bonus && c.state === 'grounded') left = Math.min(left, Game.timeLeft(c))
    }
    if (left > 2) {
      this.tickTimer = 0
      return
    }
    this.tickTimer -= dt
    if (this.tickTimer <= 0) {
      this.sfx.coinTick(1 - left / 2)
      this.tickTimer = 0.12 + 0.28 * (left / 2)
    }
  }

  /** Drop render resolution if the GPU can't keep up (integrated graphics at high DPI). */
  private adaptResolution(rawDt: number): void {
    if (rawDt > 0.1 || document.hidden) return
    this.frameEma = this.frameEma * 0.95 + rawDt * 0.05
    this.perfTimer += rawDt
    if (this.perfTimer < 2) return
    this.perfTimer = 0
    if (this.frameEma > SLOW_FRAME && this.pixelRatio > MIN_PIXEL_RATIO) {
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
        if (e.cause === 'fell') this.sfx.fall()
        if (e.cause === 'pit') this.sfx.pitFall()
        // Out of plate to shrink: the ball itself bursts
        if (e.cause === 'coin') this.particles.burst(this.game.ball.x, SPHERE_Y, this.game.ball.z, 70, 3.0, SPARK, 0.9)
        break
      case 'levelUp':
        if (e.level > 1) {
          this.sfx.levelUp()
          this.flash = 0.35
        }
        break
      case 'coinSpawn':
        this.sfx.coinSpawn(e.spawn)
        break
      case 'coinLand':
        this.sfx.coinLand(e.spawn)
        this.particles.burst(e.x, DECK_TOP + 0.03, e.z, e.spawn === 'drop' || e.spawn === 'toss' ? 14 : 6, 1.0, e.bonus ? SILVER : GOLD, 0.4)
        break
      case 'coin':
        this.sfx.coin(e.coins, e.bonus)
        this.particles.burst(e.x, DECK_TOP + 0.2, e.z, e.bonus ? 14 : 24, 2.0, e.bonus ? SILVER : GOLD, 0.7)
        this.confetti(e.x, DECK_TOP + 0.25, e.z, e.bonus ? 15 : 25, 2.4)
        this.fovKick = 1
        break
      case 'coinLost':
        if (e.bonus) this.particles.burst(e.x, DECK_TOP + 0.2, e.z, 8, 0.6, DUST, 0.5)
        break
      case 'shrink':
        // Penalty: every edge breaks off and drops away
        this.sfx.plateBreak()
        this.spawnEdgeDebris(e.from, e.to)
        this.shake = Math.max(this.shake, 0.45)
        break
      case 'coinExpired':
        this.sfx.coinExpired()
        this.particles.burst(e.x, DECK_TOP + 0.2, e.z, 60, 2.6, SPARK, 0.9)
        this.flash = Math.max(this.flash, 0.35)
        break
      case 'rush':
        this.sfx.rush()
        this.flash = Math.max(this.flash, 0.2)
        break
      case 'holeOpen':
        this.sfx.holeOpen()
        this.particles.burst(e.x, DECK_TOP + 0.05, e.z, 30, 1.4, VOID, 0.8, -0.3)
        break
      case 'sweepWarn':
        this.sfx.sweepWarn()
        break
      case 'sweepHit':
        this.sfx.bump(e.speed)
        this.particles.burst(e.x, SPHERE_Y, e.z, 14, 1.6, SPARK, 0.35)
        this.shake = Math.max(this.shake, 0.15)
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
        this.particles.burst(e.x, DECK_TOP + 0.1, e.z, 40, 2.2 * k, FIRE, 0.6, 0.3)
        this.rocketViews.shockwave(e.x, e.z, 1.5, BLAST_RING)
        if (e.pit) this.punchThrough(e.id, e.x, e.z, k)
        this.shake = Math.max(this.shake, 0.55 * Math.min(1.4, k))
        this.flash = Math.max(this.flash, 0.2)
        // Tip the board toward the impact point
        this.jolt(e.x, e.z, 0.035 * Math.min(1.5, k))
        break
      }
      case 'bump':
        this.sfx.bump(e.speed)
        this.particles.burst(e.x, SPHERE_Y, e.z, 8, 1.2, SPARK, 0.3)
        break
      case 'rocketLock':
        this.sfx.rocketLock(this.game.rockets.find((r) => r.id === e.id)?.warn ?? 1.4)
        break
      case 'rocketLaunch':
        this.sfx.rocketLaunch()
        break
      case 'rocketBlast': {
        const k = e.strength / 4
        this.sfx.rocketBlast(e.strength)
        this.particles.burst(e.x, DECK_TOP + 0.1, e.z, 40, 1.2, WHITE_HOT, 0.25)
        this.particles.burst(e.x, DECK_TOP + 0.1, e.z, 90, 3.6 * k, FIRE, 0.7, 0.2)
        this.particles.burst(e.x, DECK_TOP + 0.05, e.z, 50, 2.4 * k, SPARK, 0.9)
        this.particles.burst(e.x, DECK_TOP + 0.15, e.z, 50, 1.2, SMOKE, 1.5, -0.4)
        this.rocketViews.shockwave(e.x, e.z, BLAST_RADIUS * 1.4, BLAST_RING, 0.6)
        this.rocketViews.shockwave(e.x, e.z, BLAST_RADIUS * 0.8, WHITE_HOT, 0.3)
        if (e.pit) this.spawnDebris(e.x, e.z)
        this.shake = Math.max(this.shake, 0.75)
        this.flash = Math.max(this.flash, 0.35)
        this.jolt(e.x, e.z, 0.05)
        break
      }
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
        this.ballRig.position.set(0, SPHERE_Y + DROP_HEIGHT * (1 - ease), 0)
        this.shadowBlob.visible = true
        this.shadowBlob.position.set(0, DECK_TOP + 0.001, 0)
        this.shadowBlob.scale.setScalar(BALL_RADIUS * 1.5 * (0.3 + 0.7 * ease))
        break
      }

      case 'playing': {
        const prevX = this.ballRig.position.x
        const prevZ = this.ballRig.position.z
        this.ballRig.position.set(x, SPHERE_Y, z)
        this.shadowBlob.visible = true
        this.shadowBlob.position.set(x, DECK_TOP + 0.001, z)
        this.shadowBlob.scale.setScalar(BALL_RADIUS * 1.5)
        this.rollSphere(this.sphere, this.sphereQuat, x - prevX, z - prevZ, BALL_RADIUS)
        this.trail.sample(x, z, elapsed)
        break
      }

      case 'recovering': {
        const t = game.phaseTime
        if (game.deathCause === 'hole' && game.deathHole) {
          // Spiral into the hole and vanish
          const h = game.deathHole
          const k = Math.min(1, t / 0.7)
          const a = t * 14
          const r = (1 - k) * 0.18
          this.ballRig.position.set(h.x + Math.cos(a) * r, SPHERE_Y - k * 0.6, h.z + Math.sin(a) * r)
          this.sphere.scale.setScalar(Math.max(0.001, 1 - k))
          this.shadowBlob.visible = false
          if (k < 1 && Math.random() < 0.5) {
            this.particles.emit(h.x, DECK_TOP + 0.05, h.z, (Math.random() - 0.5) * 0.5, 0.6, (Math.random() - 0.5) * 0.5, VOID, 0.5)
          }
          break
        }
        if (game.deathCause === 'pit' && game.deathPit) {
          // Slide to the middle of the hole and drop through it, spinning
          const p = game.deathPit
          const k = Math.min(1, t * 7)
          this.ballRig.position.set(x + (p.x - x) * k, SPHERE_Y - FALL_GRAVITY * 0.7 * t * t, z + (p.z - z) * k)
          this.rollSphere(this.sphere, this.sphereQuat, dt * 0.6, dt * 0.3, BALL_RADIUS)
          this.shadowBlob.visible = false
          break
        }
        if (game.deathCause === 'coin') {
          // The timer ran out: the ball bursts where it stands
          const k = Math.min(1, t / 0.25)
          this.sphere.scale.setScalar(Math.max(0.001, 1 + 0.3 * k - 1.3 * k * k))
          this.sphere.visible = k < 1
          this.shadowBlob.scale.setScalar(BALL_RADIUS * 1.5 * Math.max(0.001, 1 - k))
          break
        }
        this.syncEdgeFall(dt, elapsed)
        break
      }
    }
  }

  /**
   * The ball rolls on to the edge under the board's tilt, tips over it and
   * falls freely, keeping its speed and spin, under the gravity that rolls it.
   */
  private syncEdgeFall(dt: number, elapsed: number): void {
    const game = this.game
    const f = this.fall
    const b = game.bounds
    const slab = this.slab
    slab.minX = b.minX
    slab.maxX = b.maxX
    slab.minZ = b.minZ
    slab.maxZ = b.maxZ
    if (!this.fallStarted) {
      this.fallStarted = true
      f.start(game.ball.x, game.ball.z, game.ball.vx, game.ball.vz, slab)
    }
    // Same time scale and gravity as the rolling, so the fall matches the play
    const simDt = dt * this.rollingSpeed
    const gravity = TILT_ACCEL * game.params.gravityScale / game.tuning.weight

    if (f.attached) {
      this.invQuat.copy(this.platform.quaternion).invert()
      this.fallGravity.set(0, -gravity, 0).applyQuaternion(this.invQuat)
      if (f.stepAttached(simDt, this.fallGravity, game.tuning.friction, slab)) {
        // Airborne: from now on the board's tilt no longer carries it
        f.detach(this.platform)
        this.sphereQuat.premultiply(this.platform.quaternion)
        this.scene.add(this.ballRig)
        this.ballRig.quaternion.identity()
      }
    } else {
      f.stepFree(simDt, gravity)
    }

    this.ballRig.position.copy(f.pos)
    spinQuaternion(this.sphereQuat, f.spin, simDt, this.tmpAxis, this.tmpQuat)
    this.sphere.quaternion.copy(this.sphereQuat)
    this.sphere.visible = f.attached || f.pos.y > FALL_HIDE_Y

    const onPlate = f.attached && f.overPlate
    this.shadowBlob.visible = onPlate && f.shadow > 0.02
    if (this.shadowBlob.visible) {
      this.shadowBlob.position.set(f.pos.x, DECK_TOP + 0.001, f.pos.z)
      this.shadowBlob.scale.setScalar(BALL_RADIUS * 1.5 * f.shadow)
    }
    if (onPlate) this.trail.sample(f.pos.x, f.pos.z, elapsed)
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
    const glowMat = new THREE.SpriteMaterial({
      map: this.radial, color: new THREE.Color(2.4, 0.8, 0.2), transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending
    })
    const glow = new THREE.Sprite(glowMat)
    glow.visible = false
    mesh.rotation.set(Math.random() * 6, Math.random() * 6, 0)
    this.platform.add(mesh, shadow, ring, disc, glow)
    this.meteors.set(id, {
      mesh, material, shadow, ring, disc, glow, glowMat, warnMaterial, quat: new THREE.Quaternion().setFromEuler(mesh.rotation),
      lastX: 0, lastZ: 0, punch: null
    })
  }

  private removeMeteor(id: number): void {
    const v = this.meteors.get(id)
    if (!v) return
    this.platform.remove(v.mesh, v.shadow, v.ring, v.disc, v.glow)
    v.material.dispose()
    v.warnMaterial.dispose()
    v.glowMat.dispose()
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
            const up = METEOR_DROP * (1 - f * f)
            v.mesh.visible = true
            v.mesh.position.set(x + METEOR_SLANT.x * up, METEOR_Y + METEOR_SLANT.y * up, z + METEOR_SLANT.z * up)
            v.mesh.rotation.x += dt * 9
            v.mesh.rotation.z += dt * 5
            v.material.emissiveIntensity = 2.2
            v.glow.visible = true
            v.glow.position.copy(v.mesh.position)
            v.glow.scale.setScalar(METEOR_RADIUS * (5 + Math.random()))
            v.glowMat.opacity = 0.9
            v.shadow.visible = true
            v.shadow.position.set(x, DECK_TOP + 0.002, z)
            v.shadow.scale.setScalar(METEOR_RADIUS * (0.6 + 0.9 * f))
            // Fire streams off behind it, smoke further back
            const p0 = v.mesh.position
            for (let i = 0; i < 4; i++) {
              const j = METEOR_RADIUS * 0.8
              this.particles.emit(p0.x + (Math.random() - 0.5) * j, p0.y + (Math.random() - 0.5) * j, p0.z + (Math.random() - 0.5) * j,
                METEOR_SLANT.x * 2 + (Math.random() - 0.5), METEOR_SLANT.y * 2, METEOR_SLANT.z * 2 + (Math.random() - 0.5),
                i === 0 ? SPARK : FIRE, 0.3 + Math.random() * 0.2)
            }
            this.particles.emit(p0.x, p0.y, p0.z, METEOR_SLANT.x, METEOR_SLANT.y + 0.3, METEOR_SLANT.z, SMOKE, 0.9)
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
          // Cracks glow hot on landing, then cool to embers (and flare before it sinks)
          v.material.emissiveIntensity = 0.35 + 1.8 * Math.exp(-m.t * 1.2) + (m.t > METEOR_LIFE - 1 ? 0.8 : 0)
          v.glowMat.opacity = 0.9 * Math.exp(-m.t * 3)
          v.glow.visible = v.glowMat.opacity > 0.02
          v.glow.position.set(x, METEOR_Y, z)
          if (Math.random() < 0.08) this.particles.emit(x, METEOR_Y + METEOR_RADIUS, z, 0, 0.5, 0, SMOKE, 0.8)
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
          v.shadow.visible = false
          if (v.punch) {
            this.syncPunch(v, m.t, dt)
            break
          }
          v.mesh.position.set(x, METEOR_Y - FALL_GRAVITY * m.t * m.t, z)
          this.rollSphere(v.mesh, v.quat, x - v.lastX, z - v.lastZ, METEOR_RADIUS)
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

  /** Broken bits of plate tumbling away. */
  private syncChunks(dt: number): void {
    if (this.chunks.length === 0) return
    for (const ch of this.chunks) {
      ch.age += dt
      ch.vy -= ch.gravity * dt
      ch.mesh.position.x += ch.vx * dt
      ch.mesh.position.y += ch.vy * dt
      ch.mesh.position.z += ch.vz * dt
      ch.mesh.rotation.x += ch.spinX * dt
      ch.mesh.rotation.z += ch.spinZ * dt
    }
    const dead = this.chunks.filter((ch) => ch.age > CHUNK_LIFE)
    if (dead.length) {
      for (const ch of dead) this.platform.remove(ch.mesh)
      this.chunks = this.chunks.filter((ch) => ch.age <= CHUNK_LIFE)
    }
  }

  /** The rim that a shrink penalty breaks off, falling away in pieces on all four sides. */
  private spawnEdgeDebris(from: Bounds, to: Bounds): void {
    const step = to.minX - from.minX
    const sides: [number, number, number, number, boolean][] = [
      // centre x, centre z, outward x, outward z, runs along x
      [(from.minX + from.maxX) / 2, from.minZ + step / 2, 0, -1, true],
      [(from.minX + from.maxX) / 2, from.maxZ - step / 2, 0, 1, true],
      [from.minX + step / 2, (from.minZ + from.maxZ) / 2, -1, 0, false],
      [from.maxX - step / 2, (from.minZ + from.maxZ) / 2, 1, 0, false]
    ]
    const length = from.maxX - from.minX
    const pieces = 5
    for (const [cx, cz, ox, oz, alongX] of sides) {
      for (let i = 0; i < pieces; i++) {
        const offset = -length / 2 + (i + 0.5) * (length / pieces)
        const mesh = new THREE.Mesh(this.unitBox, this.chunkMat)
        mesh.scale.set(alongX ? length / pieces * 0.95 : step, PLATFORM_H, alongX ? step : length / pieces * 0.95)
        mesh.position.set(cx + (alongX ? offset : 0), 0, cz + (alongX ? 0 : offset))
        this.platform.add(mesh)
        this.chunks.push({
          mesh,
          vx: ox * (0.5 + Math.random() * 0.8) + (Math.random() - 0.5) * 0.3,
          vy: Math.random() * 1.2,
          vz: oz * (0.5 + Math.random() * 0.8) + (Math.random() - 0.5) * 0.3,
          spinX: (Math.random() - 0.5) * 7,
          spinZ: (Math.random() - 0.5) * 7,
          age: 0,
          gravity: FALL_GRAVITY
        })
        this.particles.burst(mesh.position.x, DECK_TOP, mesh.position.z, 4, 0.8, DUST, 0.7, 0.3)
      }
    }
  }

  /** The broken disc of plate drops through the new hole in pieces. */
  /**
   * A meteor breaks through the plate: a white-hot flash, the broken piece of
   * plate and shards of rock blasted down along its line, fire spraying out
   * underneath, and the rock itself carrying on below with what speed it kept.
   */
  private punchThrough(id: number, x: number, z: number, k: number): void {
    this.sfx.plateBreak()
    const v = this.meteors.get(id)
    // Direction of travel: down the slant it came in on
    const dx = -METEOR_SLANT.x
    const dz = -METEOR_SLANT.z
    if (v) {
      const speed = METEOR_HIT_SPEED * PUNCH_KEEP
      v.punch = {
        x, y: METEOR_Y, z,
        vx: dx * speed, vy: -METEOR_SLANT.y * speed, vz: dz * speed,
        hx: x, hz: z
      }
    }
    this.rocketViews.shockwave(x, z, 0.9, WHITE_HOT, 0.22)

    // The broken disc of plate, in pieces, driven down and along
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + Math.random() * 0.4
      const d = PIT_RADIUS * (0.3 + 0.5 * Math.random())
      const mesh = new THREE.Mesh(this.unitBox, this.chunkMat)
      const size = PIT_RADIUS * (0.3 + 0.3 * Math.random())
      mesh.scale.set(size, PLATFORM_H, size * (0.5 + 0.6 * Math.random()))
      mesh.position.set(x + Math.cos(a) * d, 0, z + Math.sin(a) * d)
      mesh.rotation.set((Math.random() - 0.5) * 0.8, Math.random() * Math.PI, (Math.random() - 0.5) * 0.8)
      this.platform.add(mesh)
      const out = 0.8 + Math.random() * 1.4
      this.chunks.push({
        mesh,
        vx: dx * 2.5 * k + Math.cos(a) * out,
        vy: -3 - Math.random() * 3 * k,
        vz: dz * 2.5 * k + Math.sin(a) * out,
        spinX: (Math.random() - 0.5) * 22,
        spinZ: (Math.random() - 0.5) * 22,
        age: 0,
        gravity: PUNCH_GRAVITY * 0.6
      })
    }
    // Rock it sheds squeezing through the hole, still glowing
    for (let i = 0; i < 6; i++) {
      const a = Math.random() * Math.PI * 2
      const mesh = new THREE.Mesh(this.meteorGeo, this.meteorMat)
      mesh.scale.setScalar(0.12 + Math.random() * 0.12)
      mesh.position.set(x + Math.cos(a) * PIT_RADIUS * 0.8, DECK_TOP + 0.05, z + Math.sin(a) * PIT_RADIUS * 0.8)
      this.platform.add(mesh)
      this.chunks.push({
        mesh,
        vx: Math.cos(a) * (1.5 + Math.random() * 2),
        vy: 1.2 + Math.random() * 2.2,
        vz: Math.sin(a) * (1.5 + Math.random() * 2),
        spinX: (Math.random() - 0.5) * 20,
        spinZ: (Math.random() - 0.5) * 20,
        age: 0,
        gravity: FALL_GRAVITY
      })
    }
    // Fire and sparks spray out under the plate, along its line
    for (let i = 0; i < 60; i++) {
      const a = Math.random() * Math.PI * 2
      const s = 0.6 + Math.random() * 2.2
      this.particles.emit(
        x, DECK_TOP - 0.06, z,
        dx * 3 + Math.cos(a) * s, -2 - Math.random() * 4, dz * 3 + Math.sin(a) * s,
        i % 3 === 0 ? WHITE_HOT : i % 3 === 1 ? FIRE : SPARK, 0.4 + Math.random() * 0.5, 4
      )
    }
    // A ring of hot dust kicked up around the break
    this.particles.burst(x, DECK_TOP + 0.03, z, 30, 1.8 * k, FIRE, 0.45, 0.6)
  }

  /** The meteor under the plate: flies on down its line, tumbling, trailing fire; the hole smokes. */
  private syncPunch(v: MeteorView, t: number, dt: number): void {
    const p = v.punch!
    p.vy -= PUNCH_GRAVITY * dt
    p.x += p.vx * dt
    p.y += p.vy * dt
    p.z += p.vz * dt
    v.mesh.visible = true
    v.mesh.position.set(p.x, p.y, p.z)
    v.mesh.scale.setScalar(1 - (1 - PUNCH_SCALE) * Math.min(1, t / PUNCH_SQUEEZE))
    v.mesh.rotation.x += dt * 14
    v.mesh.rotation.z += dt * 9
    v.material.emissiveIntensity = 0.5 + 2.4 * Math.exp(-t * 1.5)
    v.glowMat.opacity = 0.9 * Math.exp(-t * 1.8)
    v.glow.visible = v.glowMat.opacity > 0.02
    v.glow.position.copy(v.mesh.position)
    v.glow.scale.setScalar(METEOR_RADIUS * (4 + Math.random()))
    if (t < 1.2) {
      for (let i = 0; i < 2; i++) {
        this.particles.emit(
          p.x + (Math.random() - 0.5) * 0.2, p.y + (Math.random() - 0.5) * 0.2, p.z + (Math.random() - 0.5) * 0.2,
          -p.vx * 0.1 + (Math.random() - 0.5), -p.vy * 0.1, -p.vz * 0.1 + (Math.random() - 0.5),
          i === 0 ? FIRE : SPARK, 0.3 + Math.random() * 0.2
        )
      }
    }
    // The hole smokes and drops embers for a while
    if (t < 1.8 && Math.random() < 0.45) {
      this.particles.emit(p.hx + (Math.random() - 0.5) * 0.3, DECK_TOP + 0.03, p.hz + (Math.random() - 0.5) * 0.3,
        (Math.random() - 0.5) * 0.2, 0.5 + Math.random() * 0.4, (Math.random() - 0.5) * 0.2, SMOKE, 1.2)
    }
    if (t < 1.2 && Math.random() < 0.35) {
      this.particles.emit(p.hx + (Math.random() - 0.5) * 0.4, DECK_TOP - 0.05, p.hz + (Math.random() - 0.5) * 0.4,
        0, -0.5, 0, SPARK, 0.8, 5)
    }
  }

  /** Bits of plate thrown up when a rocket punches a hole. */
  private spawnDebris(x: number, z: number): void {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.random() * 0.5
      const mesh = new THREE.Mesh(this.unitBox, this.chunkMat)
      const size = 0.06 + Math.random() * 0.07
      mesh.scale.set(size, PLATFORM_H, size * (0.6 + Math.random()))
      mesh.position.set(x + Math.cos(a) * 0.2, DECK_TOP, z + Math.sin(a) * 0.2)
      this.platform.add(mesh)
      this.chunks.push({
        mesh,
        vx: Math.cos(a) * (1 + Math.random() * 1.5),
        vy: 2.5 + Math.random() * 2.5,
        vz: Math.sin(a) * (1 + Math.random() * 1.5),
        spinX: (Math.random() - 0.5) * 18,
        spinZ: (Math.random() - 0.5) * 18,
        age: 0,
        gravity: FALL_GRAVITY
      })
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
    const color = g.state === 'warn' ? WIND : WIND_STREAK
    for (let n = 0; n < count; n++) {
      const side = (Math.random() - 0.5) * PLATFORM_HALF * 1.9
      const x = -g.dirX * PLATFORM_HALF * 1.1 - g.dirZ * side
      const z = -g.dirZ * PLATFORM_HALF * 1.1 + g.dirX * side
      this.particles.emit(x, DECK_TOP + 0.05 + Math.random() * 0.45, z,
        g.dirX * speed, 0, g.dirZ * speed, color, 0.9)
    }
  }
}
