import { SerialPort } from 'serialport'
import { ReadlineParser } from '@serialport/parser-readline'
import { WebContents } from 'electron'
import { parseLine } from './parsing'

const BAUD_RATE = 921_600          // Stryker LSM6DS3 firmware UART speed (PL2303 adapters cannot do 1 Mbaud)
const RECONNECT_DELAY_MS = 3000
const RAW_LOG_DURATION_MS = 8000   // print raw UART for this many ms after connect
const RAW_LOG_MAX_LINES   = 60     // hard cap so the terminal doesn't flood
const PROBE_TIMEOUT_MS = 800       // sensor streams at ~104 Hz, so valid lines arrive within a few ms
const PROBE_MIN_VALID_LINES = 3

interface ProbedPort {
  port: SerialPort
  parser: ReadlineParser
}

export class SerialManager {
  private port: SerialPort | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private destroyed = false
  private lastStatus = false
  private connecting = false
  private lastPath: string | null = null

  constructor(private readonly webContents: WebContents) {}

  start(): void {
    this.connect()
  }

  stop(): void {
    this.destroyed = true
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.port?.close()
  }

  sendTare(): void {
    this.write('gz')
  }

  /** Cancel any pending reconnect timer and attempt connection immediately. */
  connectNow(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    this.connect()
  }

  private async connect(): Promise<void> {
    if (this.destroyed || this.connecting || this.port?.isOpen) return
    this.connecting = true

    try {
      let paths: string[]
      try {
        const ports = await SerialPort.list()
        console.log(`[serial] enumerated ${ports.length} port(s):`, ports.map(p => `${p.path} (${p.manufacturer ?? 'unknown'})`).join(', ') || '(none)')
        paths = ports.map((p) => p.path)
      } catch (err) {
        console.error('[serial] port list error:', err)
        this.scheduleReconnect()
        return
      }

      if (paths.length === 0) {
        this.scheduleReconnect()
        return
      }

      // The COM number changes with the USB socket, so find the port that streams sensor lines.
      if (this.lastPath && paths.includes(this.lastPath)) {
        paths = [this.lastPath, ...paths.filter((p) => p !== this.lastPath)]
      }

      for (const path of paths) {
        if (this.destroyed) return
        const probed = await this.probe(path)
        if (probed) {
          this.attach(probed, path)
          return
        }
      }

      console.log(`[serial] no sensor found on ${paths.join(', ')} @ ${BAUD_RATE} baud`)
      this.emitStatus(false)
      this.scheduleReconnect()
    } finally {
      this.connecting = false
    }
  }

  /** Open a port and resolve with it once it delivers valid telemetry lines; otherwise close it. */
  private probe(path: string): Promise<ProbedPort | null> {
    return new Promise((resolve) => {
      console.log(`[serial] probing ${path} @ ${BAUD_RATE} baud`)
      const port = new SerialPort({ path, baudRate: BAUD_RATE, autoOpen: false })
      const parser = port.pipe(new ReadlineParser({ delimiter: '\n' }))
      let validLines = 0
      let timer: ReturnType<typeof setTimeout> | null = null

      const finish = (found: boolean): void => {
        if (timer) clearTimeout(timer)
        parser.off('data', onLine)
        port.off('error', onError)
        if (found) {
          resolve({ port, parser })
        } else if (port.isOpen) {
          port.close(() => resolve(null))
        } else {
          resolve(null)
        }
      }

      const onLine = (line: string): void => {
        if (parseLine(line)) validLines++
        if (validLines >= PROBE_MIN_VALID_LINES) finish(true)
      }
      const onError = (): void => finish(false)

      parser.on('data', onLine)
      port.on('error', onError)
      port.open((err) => {
        if (err) {
          console.error(`[serial] open error on ${path}:`, err.message)
          finish(false)
          return
        }
        timer = setTimeout(() => finish(false), PROBE_TIMEOUT_MS)
      })
    })
  }

  private attach({ port, parser }: ProbedPort, path: string): void {
    this.port = port
    this.lastPath = path
    console.log(`[serial] sensor found on ${path} — sending init commands`)
    this.emitStatus(true)
    this.write('start 104')
    this.write('gz')

    let rawCount = 0
    const rawStart = Date.now()

    parser.on('data', (line: string) => {
      const frame = parseLine(line)

      // Log raw UART for the first RAW_LOG_DURATION_MS / RAW_LOG_MAX_LINES
      if (rawCount < RAW_LOG_MAX_LINES && Date.now() - rawStart < RAW_LOG_DURATION_MS) {
        const elapsed = ((Date.now() - rawStart) / 1000).toFixed(3)
        const parsed = frame ? `→ parsed ok (roll=${frame.roll.toFixed(3)}, pitch=${frame.pitch.toFixed(3)})` : '→ PARSE FAIL'
        console.log(`[serial +${elapsed}s] raw: ${line.trim()}  ${parsed}`)
        rawCount++
        if (rawCount === RAW_LOG_MAX_LINES) console.log('[serial] raw log cap reached — suppressing further raw output')
      }

      if (frame) {
        this.webContents.send('telemetry', frame)
      }
    })

    port.on('close', () => {
      if (this.port === port) this.port = null
      this.emitStatus(false)
      if (!this.destroyed) this.scheduleReconnect()
    })

    port.on('error', () => {
      this.emitStatus(false)
      // Closing triggers the 'close' handler, which schedules the reconnect.
      if (port.isOpen) port.close()
      else if (!this.destroyed) this.scheduleReconnect()
    })
  }

  private write(cmd: string): void {
    if (this.port?.isOpen) {
      this.port.write(`${cmd}\n`)
    }
  }

  /** Re-send the last known status — call this after the renderer finishes loading. */
  resendStatus(): void {
    this.emitStatus(this.lastStatus)
  }

  private emitStatus(connected: boolean): void {
    this.lastStatus = connected
    if (!this.webContents.isDestroyed()) {
      this.webContents.send('status', { connected })
    }
  }

  private scheduleReconnect(): void {
    if (this.destroyed) return
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.connect()
    }, RECONNECT_DELAY_MS)
  }
}
