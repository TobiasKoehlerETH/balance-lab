import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { SceneManager, HudSnapshot } from './simulation/SceneManager'
import type { ControlMode } from './simulation/input'
import type { GameEvent } from './game/Game'
import TopBar from './components/TopBar'
import Slider from './components/Slider'
import { SOUND_ENABLED } from './simulation/audio'
import { BallTuning, DEFAULT_TUNING, FRICTION_RANGE, WEIGHT_RANGE } from './simulation/physics'

const RAD_TO_DEG = 180 / Math.PI
const MAX_SCORES = 5
// v3: the score is the number of coins collected
const SCORES_KEY = 'balance-lab.highscores.v3'
const NAME_KEY = 'balance-lab.name'
const MAX_NAME = 12
/** Let the death animation play before the name dialog comes up */
const NAME_DIALOG_DELAY_MS = 1200
const MUTED_KEY = 'balance-lab.muted'
const TUNING_KEY = 'balance-lab.ballTuning'
// The sensor gain slider is gone; drop any value it left behind
const OLD_GAIN_KEY = 'balance-lab.sensorGain'
const ANGLE_REFRESH_MS = 100

const STATUS_TEXT: Record<ControlMode, string> = {
  sensor: '',
  manual: '',
  autopilot: '← ↑ → ↓'
}

interface HighScore {
  coins: number
  seconds: number
  level: number
  /** Older saved runs have no name */
  name?: string
}

function loadName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? ''
  } catch {
    return ''
  }
}

/** More coins wins; on a tie, the faster run. */
function byCoins(a: HighScore, b: HighScore): number {
  return b.coins - a.coins || a.seconds - b.seconds
}

function loadScores(): HighScore[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(SCORES_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.slice(0, MAX_SCORES) : []
  } catch {
    return []
  }
}

function saveScores(scores: HighScore[]): void {
  try {
    localStorage.setItem(SCORES_KEY, JSON.stringify(scores))
  } catch {
    // Storage unavailable: scores just won't persist
  }
}

/** Identifies a run across re-sorts, so its row can glide to its new place. */
function runKey(s: HighScore | undefined, i: number): string {
  return s ? `${s.coins}-${s.seconds}-${s.level}-${s.name ?? ''}` : `empty-${i}`
}

function loadTuning(): BallTuning {
  try {
    localStorage.removeItem(OLD_GAIN_KEY)
    const t = JSON.parse(localStorage.getItem(TUNING_KEY) ?? 'null') as Partial<BallTuning> | null
    return {
      friction: typeof t?.friction === 'number' ? t.friction : DEFAULT_TUNING.friction,
      weight: typeof t?.weight === 'number' ? t.weight : DEFAULT_TUNING.weight,
    }
  } catch {
    return { ...DEFAULT_TUNING }
  }
}

function loadMuted(): boolean {
  try {
    return localStorage.getItem(MUTED_KEY) === '1'
  } catch {
    return false
  }
}

function setText(el: HTMLElement | null, text: string): void {
  if (el && el.textContent !== text) el.textContent = text
}

export default function App() {
  const containerRef = useRef<HTMLDivElement>(null)
  const sceneRef = useRef<SceneManager | null>(null)

  // HUD elements are written straight from the frame loop — no React render per frame
  const hudRef = useRef<HTMLDivElement>(null)
  const coinsRef = useRef<HTMLSpanElement>(null)
  const coinIconRef = useRef<HTMLSpanElement>(null)
  const calmRef = useRef<HTMLDivElement>(null)
  const calmFillRef = useRef<HTMLDivElement>(null)
  const statusRef = useRef<HTMLDivElement>(null)
  const rollRef = useRef<HTMLSpanElement>(null)
  const pitchRef = useRef<HTMLSpanElement>(null)

  const [connected, setConnected] = useState(false)
  const [rollingSpeed, setRollingSpeed] = useState(1)
  const [tuning, setTuning] = useState<BallTuning>(loadTuning)
  const [tuningOpen, setTuningOpen] = useState(false)
  const [muted, setMuted] = useState(loadMuted)
  const [highScores, setHighScores] = useState<HighScore[]>(loadScores)
  const [newScoreIndex, setNewScoreIndex] = useState<number | null>(null)
  const [popup, setPopup] = useState<{ text: string; id: number } | null>(null)
  /** The finished run waiting for a name */
  const [pending, setPending] = useState<HighScore | null>(null)
  const [name, setName] = useState(loadName)
  /** The reset button asks for a second click before clearing the leaderboard */
  const [confirmReset, setConfirmReset] = useState(false)
  const idRef = useRef(0)
  const highScoresRef = useRef<HighScore[]>(highScores)
  const celebrateRef = useRef<(idx: number) => void>(() => {})
  /** Leaderboard rows by run, and where each sat after the last render */
  const rowEls = useRef(new Map<string, HTMLDivElement>())
  const rowTops = useRef(new Map<string, number>())

  /** Put a finished run on the leaderboard under the given name. */
  const saveRun = (run: HighScore, typed: string): void => {
    const clean = typed.trim().slice(0, MAX_NAME)
    const entry: HighScore = { ...run, name: clean || '???' }
    const next = [...highScoresRef.current, entry].sort(byCoins).slice(0, MAX_SCORES)
    const idx = next.indexOf(entry)
    highScoresRef.current = next
    setHighScores(next)
    saveScores(next)
    try {
      if (clean) localStorage.setItem(NAME_KEY, clean)
    } catch {
      // ignore
    }
    // A leaderboard run: its row celebrates
    if (idx !== -1) celebrateRef.current(idx)
  }
  const saveRunRef = useRef(saveRun)
  saveRunRef.current = saveRun

  /** Empty the leaderboard, on screen and in storage. */
  const resetScores = (): void => {
    highScoresRef.current = []
    setHighScores([])
    saveScores([])
    setNewScoreIndex(null)
    setConfirmReset(false)
  }

  // An unconfirmed reset click times out
  useEffect(() => {
    if (!confirmReset) return
    const t = setTimeout(() => setConfirmReset(false), 3000)
    return () => clearTimeout(t)
  }, [confirmReset])

  /** Save the pending run under the typed name and start the next round. */
  const submitName = (typed: string): void => {
    if (!pending) return
    saveRun(pending, typed)
    setPending(null)
    sceneRef.current?.resume()
  }

  // Boot scene
  useEffect(() => {
    if (!containerRef.current) return
    const sm = new SceneManager(containerRef.current)
    const timers: ReturnType<typeof setTimeout>[] = []
    const later = (fn: () => void, ms: number): void => { timers.push(setTimeout(fn, ms)) }
    let lastAngles = 0
    let lastCoins = -1
    let lastPhase = ''
    let lastCalmClass = ''

    sm.onFrame = (hud: HudSnapshot) => {
      const now = performance.now()
      if (now - lastAngles > ANGLE_REFRESH_MS) {
        lastAngles = now
        const fmt = (rad: number): string => {
          const deg = rad * RAD_TO_DEG
          return `${deg >= 0 ? '+' : ''}${deg.toFixed(1)}°`
        }
        setText(rollRef.current, fmt(hud.rollRad))
        setText(pitchRef.current, fmt(hud.pitchRad))
        setText(statusRef.current, STATUS_TEXT[hud.mode])
      }

      if (hud.coins !== lastCoins) {
        // Bump the coin icon on every pickup
        if (hud.coins > lastCoins && lastCoins >= 0 && coinIconRef.current) {
          const el = coinIconRef.current
          el.classList.remove('hud-coin-icon--bump')
          void el.offsetWidth
          el.classList.add('hud-coin-icon--bump')
        }
        lastCoins = hud.coins
        setText(coinsRef.current, String(hud.coins))
      }

      if (hud.phase !== lastPhase) {
        lastPhase = hud.phase
        hudRef.current?.classList.toggle('hud--hidden', hud.phase === 'dropping')
      }

      // Stillness meter: fills while the ball sits still, turns red when a meteor is coming
      const calmClass = hud.meteorIncoming ? 'calm calm--incoming'
        : hud.calm > 0.05 && hud.phase === 'playing' ? 'calm calm--filling' : 'calm'
      if (calmClass !== lastCalmClass && calmRef.current) {
        lastCalmClass = calmClass
        calmRef.current.className = calmClass
      }
      if (calmFillRef.current) {
        calmFillRef.current.style.transform = `scaleX(${hud.meteorIncoming ? 1 : hud.calm.toFixed(3)})`
      }
    }

    sm.onEvent = (e: GameEvent, mode: ControlMode) => {
      switch (e.type) {
        case 'roundStart':
          setNewScoreIndex(null)
          break

        case 'coin':
          idRef.current += 1
          setPopup({ text: '+1', id: idRef.current })
          break

        case 'roundEnd': {
          if (mode === 'autopilot' || e.coins <= 0) break
          // Ask for a name; the next round waits until it is entered
          const run: HighScore = { coins: e.coins, seconds: e.seconds, level: e.level }
          later(() => {
            // The next round already started (e.g. a key press in sensor mode
            // restarts at once): keep the run under the last name, no dialog
            if (sm.game.phase !== 'recovering') {
              saveRunRef.current(run, loadName())
              return
            }
            sm.pause()
            setPending(run)
          }, NAME_DIALOG_DELAY_MS)
          break
        }
      }
    }

    sceneRef.current = sm
    celebrateRef.current = (idx: number) => {
      setNewScoreIndex(idx)
      later(() => setNewScoreIndex(null), 4000)
    }
    return () => {
      timers.forEach(clearTimeout)
      sm.dispose()
    }
  }, [])

  useEffect(() => {
    sceneRef.current?.setRollingSpeed(rollingSpeed)
  }, [rollingSpeed])

  // When a run joins the leaderboard, the rows it pushes down glide to their new
  // place instead of jumping (the new row itself flies in from the left in CSS)
  useLayoutEffect(() => {
    const tops = new Map<string, number>()
    for (const [key, el] of rowEls.current) {
      const top = el.getBoundingClientRect().top
      tops.set(key, top)
      const before = rowTops.current.get(key)
      if (before === undefined || before === top || el.classList.contains('leaderboard-row--new')) continue
      el.animate(
        [{ transform: `translateY(${before - top}px)` }, { transform: 'none' }],
        { duration: 520, delay: 120, easing: 'cubic-bezier(0.2, 0.9, 0.25, 1)', fill: 'backwards' }
      )
    }
    rowTops.current = tops
  }, [highScores])

  useEffect(() => {
    sceneRef.current?.setBallTuning(tuning)
    try {
      localStorage.setItem(TUNING_KEY, JSON.stringify(tuning))
    } catch {
      // ignore
    }
  }, [tuning])

  // F2 opens and closes the ball tuning panel
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'F2') return
      e.preventDefault()
      setTuningOpen((o) => !o)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    sceneRef.current?.setMuted(muted)
    try {
      localStorage.setItem(MUTED_KEY, muted ? '1' : '0')
    } catch {
      // ignore
    }
  }, [muted])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (SOUND_ENABLED && e.code === 'KeyM' && !(e.target instanceof HTMLInputElement)) setMuted((m) => !m)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Wire hardware bridge when present
  useEffect(() => {
    const api = window.balanceLab
    if (!api) return

    const offTelemetry = api.onTelemetry((frame) => {
      sceneRef.current?.updateOrientation(frame.roll, frame.pitch)
    })

    const offStatus = api.onStatus(({ connected: c }) => {
      setConnected(c)
      sceneRef.current?.setSensorConnected(c)
    })

    return () => {
      offTelemetry()
      offStatus()
    }
  }, [])

  const api = window.balanceLab

  return (
    <div className="app-root">
      <TopBar
        connected={connected}
        rollingSpeed={rollingSpeed}
        muted={muted}
        onRollingSpeedChange={setRollingSpeed}
        onToggleMute={() => setMuted((m) => !m)}
        onTare={() => api?.tareGyroscope()}
        onConnect={() => api?.connectSensor()}
        onMinimize={() => api?.minimizeWindow()}
        onMaximize={() => api?.maximizeWindow()}
        onClose={() => api?.closeWindow()}
      />
      <div ref={containerRef} className="scene-container" />

      {/* Coin count and stillness meter only: no other text over the game */}
      <div className="top-stack">
        <div ref={hudRef} className="hud hud--hidden">
          <div className="hud-score">
            <span ref={coinIconRef} className="hud-coin-icon" />
            <span ref={coinsRef}>0</span>
            {popup && <span key={popup.id} className="score-popup">{popup.text}</span>}
          </div>
          <div ref={calmRef} className="calm">
            <div className="calm-track"><div ref={calmFillRef} className="calm-fill" /></div>
          </div>
        </div>
      </div>

      {/* After a round: type a name for the leaderboard; Enter saves, Esc skips the name */}
      {pending && (
        <div
          className="name-dialog"
          // Clicking beside the card must not take the focus off the name field
          onMouseDown={(ev) => ev.preventDefault()}
        >
          <div className="name-dialog-card">
            <div className="name-dialog-score"><span className="hud-coin-icon" />{pending.coins}</div>
            <input
              className="name-dialog-input"
              ref={(el) => {
                // Focus and select the last name once, when the dialog opens
                if (el && !el.dataset.ready) {
                  el.dataset.ready = '1'
                  el.focus()
                  el.select()
                }
              }}
              maxLength={MAX_NAME}
              placeholder="Your name"
              value={name}
              // Enter and Esc only work in the field, so never let it lose focus
              onBlur={(ev) => {
                const el = ev.currentTarget
                requestAnimationFrame(() => { if (el.isConnected) el.focus() })
              }}
              onChange={(ev) => setName(ev.target.value)}
              onKeyDown={(ev) => {
                ev.stopPropagation()
                if (ev.key === 'Enter') submitName(name)
                if (ev.key === 'Escape') submitName('')
              }}
            />
            <div className="name-dialog-hint">↵</div>
          </div>
        </div>
      )}

      {/* Ball tuning (F2): try friction and weight live while playing */}
      {tuningOpen && (
        <div className="tuning-panel">
          <Slider
            id="tune-friction"
            label="Friction"
            title="How fast the ball loses speed. Low: it keeps rolling (heavy, late). High: it stops quickly."
            min={FRICTION_RANGE[0]}
            max={FRICTION_RANGE[1]}
            step={0.1}
            value={tuning.friction}
            display={tuning.friction.toFixed(1)}
            valueText={`friction ${tuning.friction.toFixed(1)} per second`}
            onChange={(friction) => setTuning((t) => ({ ...t, friction }))}
          />
          <Slider
            id="tune-weight"
            label="Weight"
            title="How heavy the ball is. Heavier: a tilt pushes it less and it speeds up slowly."
            min={WEIGHT_RANGE[0]}
            max={WEIGHT_RANGE[1]}
            value={tuning.weight}
            display={`${tuning.weight.toFixed(2)}×`}
            valueText={`weight ${tuning.weight.toFixed(2)} times normal`}
            onChange={(weight) => setTuning((t) => ({ ...t, weight }))}
          />
          <button className="tuning-reset" onClick={() => setTuning({ ...DEFAULT_TUNING })}>Reset</button>
        </div>
      )}

      <div className="hud-left">
      {/* Board tilt from the sensor, large enough to read across the room.
          Filled in directly by the frame loop to avoid re-rendering every frame. */}
      <div className="tilt-readout">
        <div className="tilt-axis" title="Roll: tilt left and right">
          <span className="tilt-label">Roll</span>
          <span className="tilt-value" ref={rollRef}>+0.0°</span>
        </div>
        <div className="tilt-axis" title="Pitch: tilt forward and back">
          <span className="tilt-label">Pitch</span>
          <span className="tilt-value" ref={pitchRef}>+0.0°</span>
        </div>
      </div>

      {/* Coin leaderboard, always shown top left; empty slots until runs fill them */}
      <div className="leaderboard">
        {Array.from({ length: MAX_SCORES }, (_, i) => {
          const s = highScores[i]
          const key = runKey(s, i)
          return (
            <div
              key={key}
              ref={(el) => {
                if (el) rowEls.current.set(key, el)
                else rowEls.current.delete(key)
              }}
              className={[
                'leaderboard-row',
                s && i === 0 ? 'leaderboard-row--gold' : '',
                s ? '' : 'leaderboard-row--empty',
                i === newScoreIndex ? 'leaderboard-row--new' : '',
              ].filter(Boolean).join(' ')}
            >
              <span className="leaderboard-rank">{i + 1}</span>
              <span className="leaderboard-name">{s ? s.name ?? '???' : ''}</span>
              <span className="leaderboard-score"><span className="leaderboard-coin" />{s ? s.coins : '–'}</span>
            </div>
          )
        })}
      </div>

      {highScores.length > 0 && (
        <button
          className={confirmReset ? 'leaderboard-reset leaderboard-reset--confirm' : 'leaderboard-reset'}
          title="Clear the leaderboard"
          onClick={(ev) => {
            // Don't keep focus: Space or Enter would click it again
            ev.currentTarget.blur()
            if (confirmReset) resetScores()
            else setConfirmReset(true)
          }}
        >
          {confirmReset ? 'Click again to clear' : 'Reset scores'}
        </button>
      )}
      </div>

      <div ref={statusRef} className="status-line" />
    </div>
  )
}
