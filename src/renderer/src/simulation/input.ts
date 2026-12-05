export type ControlMode = 'sensor' | 'manual' | 'autopilot'

const SENSOR_TAU = 0.012   // s — hides the 104 Hz sample steps without adding noticeable lag
const BOT_TAU = 0.05
const KEY_TAU = 0.13
const KEY_TILT = 0.22      // radians at full key press
const DEG = Math.PI / 180

const KEY_AXES: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0], KeyA: [-1, 0],
  ArrowRight: [1, 0], KeyD: [1, 0],
  ArrowUp: [0, -1], KeyW: [0, -1],
  ArrowDown: [0, 1], KeyS: [0, 1],
}

function smooth(current: number, target: number, dt: number, tau: number): number {
  return current + (target - current) * (1 - Math.exp(-dt / tau))
}

/**
 * Merges every way of tilting the board into one smoothed roll/pitch:
 * the serial sensor, arrow keys/WASD, and the autopilot bot. The mouse does
 * not tilt the board.
 */
export class TiltInput {
  roll = 0
  pitch = 0
  sensorConnected = false
  /** Bot plays until a human presses a tilt key */
  autopilot = true
  /** performance.now() of the last human input */
  lastManualInput = -Infinity
  onManualInput?: () => void

  private sensorRoll = 0
  private sensorPitch = 0
  private keyRoll = 0
  private keyPitch = 0
  private readonly keys = new Set<string>()

  constructor() {
    window.addEventListener('keydown', this.handleKeyDown)
    window.addEventListener('keyup', this.handleKeyUp)
    window.addEventListener('blur', this.handleBlur)
  }

  get mode(): ControlMode {
    if (this.sensorConnected) return 'sensor'
    return this.autopilot ? 'autopilot' : 'manual'
  }

  /** Firmware angles arrive in degrees. */
  pushSensor(rollDeg: number, pitchDeg: number): void {
    this.sensorRoll = rollDeg * DEG
    this.sensorPitch = pitchDeg * DEG
  }

  update(dt: number, botRoll: number, botPitch: number): void {
    // Keyboard tilt eases toward the held direction and springs back on release
    let kx = 0
    let kz = 0
    for (const code of this.keys) {
      const axis = KEY_AXES[code]
      if (axis) {
        kx += axis[0]
        kz += axis[1]
      }
    }
    const len = Math.hypot(kx, kz) || 1
    this.keyRoll = smooth(this.keyRoll, (-kx / len) * KEY_TILT, dt, KEY_TAU)
    this.keyPitch = smooth(this.keyPitch, (kz / len) * KEY_TILT, dt, KEY_TAU)

    let targetRoll: number
    let targetPitch: number
    let tau: number
    switch (this.mode) {
      case 'sensor':
        targetRoll = this.sensorRoll
        targetPitch = this.sensorPitch
        tau = SENSOR_TAU
        break
      case 'autopilot':
        targetRoll = botRoll
        targetPitch = botPitch
        tau = BOT_TAU
        break
      default:
        this.roll = this.keyRoll
        this.pitch = this.keyPitch
        return
    }
    this.roll = smooth(this.roll, targetRoll, dt, tau)
    this.pitch = smooth(this.pitch, targetPitch, dt, tau)
  }

  dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown)
    window.removeEventListener('keyup', this.handleKeyUp)
    window.removeEventListener('blur', this.handleBlur)
  }

  private markManual(): void {
    this.lastManualInput = performance.now()
    this.onManualInput?.()
  }

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    if (!(e.code in KEY_AXES)) return
    // Let focused form controls (the difficulty slider) keep their arrow keys
    if (e.target instanceof HTMLInputElement) return
    e.preventDefault()
    this.keys.add(e.code)
    this.markManual()
  }

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code)
  }

  private readonly handleBlur = (): void => {
    this.keys.clear()
  }
}
