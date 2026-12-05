import React, { useEffect, useRef, useState } from 'react'
import { SceneManager, HudSnapshot } from './simulation/SceneManager'
import type { ControlMode } from './simulation/input'
import type { GameEvent } from './game/Game'
import TopBar from './components/TopBar'

const RAD_TO_DEG = 180 / Math.PI
const MAX_SCORES = 3
// v3: the score is the number of coins collected
const SCORES_KEY = 'balance-lab.highscores.v3'
const MUTED_KEY = 'balance-lab.muted'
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
  const [muted, setMuted] = useState(loadMuted)
  const [highScores, setHighScores] = useState<HighScore[]>(loadScores)
  const [newScoreIndex, setNewScoreIndex] = useState<number | null>(null)
  const [popup, setPopup] = useState<{ text: string; id: number } | null>(null)
  const idRef = useRef(0)
  const highScoresRef = useRef<HighScore[]>(highScores)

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
          const entry: HighScore = { coins: e.coins, seconds: e.seconds, level: e.level }
          const prev = highScoresRef.current
          const next = [...prev, entry].sort(byCoins).slice(0, MAX_SCORES)
          const idx = next.indexOf(entry)
          highScoresRef.current = next
          setHighScores(next)
          saveScores(next)

          if (idx !== -1) {
            // New top-3 run: the leaderboard row celebrates, no text
            setNewScoreIndex(idx)
            later(() => setNewScoreIndex(null), 4000)
          }
          break
        }
      }
    }

    sceneRef.current = sm
    return () => {
      timers.forEach(clearTimeout)
      sm.dispose()
    }
  }, [])

  useEffect(() => {
    sceneRef.current?.setRollingSpeed(rollingSpeed)
  }, [rollingSpeed])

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
      if (e.code === 'KeyM' && !(e.target instanceof HTMLInputElement)) setMuted((m) => !m)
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
        rollRef={rollRef}
        pitchRef={pitchRef}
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

      {/* Coin leaderboard, always shown top left; empty slots until runs fill them */}
      <div className="leaderboard">
        {Array.from({ length: MAX_SCORES }, (_, i) => {
          const s = highScores[i]
          return (
            <div
              key={i}
              className={[
                'leaderboard-row',
                s && i === 0 ? 'leaderboard-row--gold' : '',
                s ? '' : 'leaderboard-row--empty',
                i === newScoreIndex ? 'leaderboard-row--new' : '',
              ].filter(Boolean).join(' ')}
            >
              <span className="leaderboard-rank">#{i + 1}</span>
              <span className="leaderboard-score"><span className="leaderboard-coin" />{s ? s.coins : '–'}</span>
            </div>
          )
        })}
      </div>

      <div ref={statusRef} className="status-line" />
    </div>
  )
}
