import React, { useEffect, useRef, useState } from 'react'
import { SceneManager, HudSnapshot } from './simulation/SceneManager'
import type { ControlMode } from './simulation/input'
import type { GameEvent } from './game/Game'
import TopBar from './components/TopBar'

const RAD_TO_DEG = 180 / Math.PI
const MAX_SCORES = 3
const SCORES_KEY = 'balance-lab.highscores.v2'
const MUTED_KEY = 'balance-lab.muted'
const ANGLE_REFRESH_MS = 100

const FALL_MESSAGES = [
  'Gravity: 1, You: 0',
  'Skill issue.',
  'The ball has left the chat.',
  'Newton would be disappointed.',
  'Catastrophic failure.',
  'The floor was lava.',
  'Gone.',
  'Edge: 1, Ball: 0',
  'Rip.',
  'The ball has achieved freedom.',
  'That escalated quickly.',
  'Oops.',
  'Loading next excuse…',
  'Perfectly balanced.',
  'The platform misses you already.',
  'See you on the flip side.',
]

const STATUS_TEXT: Record<ControlMode, string> = {
  sensor: '',
  manual: 'Mouse or arrow keys to tilt · M to mute',
  autopilot: 'Demo · move the mouse or press an arrow key to play',
}

interface HighScore {
  score: number
  seconds: number
  level: number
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
  const scoreRef = useRef<HTMLDivElement>(null)
  const metaRef = useRef<HTMLDivElement>(null)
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
  const [fallMessage, setFallMessage] = useState<{ text: string; id: number } | null>(null)
  const [banner, setBanner] = useState<{ title: string; subtitle: string; id: number } | null>(null)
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
    let lastScore = -1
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
        setText(metaRef.current,
          `LV ${hud.level} · ${hud.seconds.toFixed(1)}s${hud.combo > 0 ? ` · ×${hud.combo}` : ''}`)
        setText(statusRef.current, STATUS_TEXT[hud.mode])
      }

      const score = Math.floor(hud.score)
      if (score !== lastScore) {
        lastScore = score
        setText(scoreRef.current, score.toLocaleString('en-US'))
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
          setFallMessage(null)
          setNewScoreIndex(null)
          break

        case 'levelUp':
          idRef.current += 1
          setBanner({ title: e.title, subtitle: e.subtitle, id: idRef.current })
          later(() => setBanner((b) => (b && b.title === e.title ? null : b)), 2200)
          break

        case 'orb':
          idRef.current += 1
          setPopup({ text: `+${e.points.toLocaleString('en-US')}${e.combo > 1 ? `  ×${e.combo}` : ''}`, id: idRef.current })
          break

        case 'roundEnd': {
          setBanner(null)
          if (mode === 'autopilot' || e.score <= 0) {
            setFallMessage({ text: FALL_MESSAGES[Math.floor(Math.random() * FALL_MESSAGES.length)], id: ++idRef.current })
            break
          }
          const entry: HighScore = { score: e.score, seconds: e.seconds, level: e.level }
          const prev = highScoresRef.current
          const next = [...prev, entry].sort((a, b) => b.score - a.score).slice(0, MAX_SCORES)
          const idx = next.indexOf(entry)
          highScoresRef.current = next
          setHighScores(next)
          saveScores(next)

          if (idx !== -1) {
            // High score — show congrats banner only, no funny message
            setNewScoreIndex(idx)
            later(() => setNewScoreIndex(null), 4000)
          } else {
            setFallMessage({ text: FALL_MESSAGES[Math.floor(Math.random() * FALL_MESSAGES.length)], id: ++idRef.current })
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

      {/* Score, level and the stillness meter — updated directly by the frame loop */}
      <div ref={hudRef} className="hud hud--hidden">
        <div ref={scoreRef} className="hud-score">0</div>
        <div ref={metaRef} className="hud-meta" />
        <div ref={calmRef} className="calm">
          <div className="calm-label">TOO STILL</div>
          <div className="calm-track"><div ref={calmFillRef} className="calm-fill" /></div>
        </div>
      </div>

      {popup && <div key={popup.id} className="score-popup">{popup.text}</div>}

      {banner && (
        <div key={banner.id} className="level-banner">
          <div className="level-banner-title">{banner.title}</div>
          <div className="level-banner-sub">{banner.subtitle}</div>
        </div>
      )}

      {/* Congratulations banner for top-3 entries — replaces the funny message */}
      {newScoreIndex !== null && (
        <div key={`congrats-${newScoreIndex}`} className="congrats-banner">
          <div className="congrats-ring" />
          <div className="congrats-ring congrats-ring--delay" />
          <div className="congrats-main">
            {newScoreIndex === 0 ? 'NEW BEST!' : newScoreIndex === 1 ? 'TOP 2!' : 'TOP 3!'}
          </div>
          <div className="congrats-sub">
            {newScoreIndex === 0 ? 'Outstanding.' : newScoreIndex === 1 ? 'Almost perfect.' : 'Podium finish.'}
          </div>
        </div>
      )}

      {/* Funny fall message — only when not a high score */}
      {fallMessage && newScoreIndex === null && (
        <div key={fallMessage.id} className="fall-message">{fallMessage.text}</div>
      )}

      {/* High-score leaderboard */}
      {highScores.length > 0 && (
        <div className="leaderboard">
          <div className="leaderboard-title">BEST</div>
          {highScores.map((s, i) => (
            <div
              key={i}
              className={[
                'leaderboard-row',
                i === 0 ? 'leaderboard-row--gold' : '',
                i === newScoreIndex ? 'leaderboard-row--new' : '',
              ].filter(Boolean).join(' ')}
            >
              <span className="leaderboard-rank">#{i + 1}</span>
              <span className="leaderboard-score">{s.score.toLocaleString('en-US')}</span>
              <span className="leaderboard-detail">LV {s.level} · {s.seconds.toFixed(1)}s</span>
            </div>
          ))}
        </div>
      )}

      <div ref={statusRef} className="status-line" />
    </div>
  )
}
