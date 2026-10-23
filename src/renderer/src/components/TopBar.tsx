import React from 'react'

interface Props {
  /** Filled in directly by the frame loop to avoid re-rendering the bar every frame */
  rollRef: React.RefObject<HTMLSpanElement>
  pitchRef: React.RefObject<HTMLSpanElement>
  connected: boolean
  rollingSpeed: number
  muted: boolean
  onRollingSpeedChange: (speed: number) => void
  onToggleMute: () => void
  onTare: () => void
  onConnect: () => void
  onMinimize: () => void
  onMaximize: () => void
  onClose: () => void
}

function SignalIcon({ connected }: { connected: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
      <circle cx="8" cy="8" r="3.5" fill={connected ? '#3ddc68' : '#555560'} />
      {connected && (
        <circle cx="8" cy="8" r="3.5" fill="#3ddc68" opacity="0.3">
          <animate attributeName="r" from="3.5" to="7" dur="1.6s" repeatCount="indefinite" />
          <animate attributeName="opacity" from="0.3" to="0" dur="1.6s" repeatCount="indefinite" />
        </circle>
      )}
    </svg>
  )
}

function TareIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <circle cx="8" cy="8" r="5.5" />
      <line x1="8" y1="2.5" x2="8" y2="4.5" />
      <line x1="8" y1="11.5" x2="8" y2="13.5" />
      <line x1="2.5" y1="8" x2="4.5" y2="8" />
      <line x1="11.5" y1="8" x2="13.5" y2="8" />
      <circle cx="8" cy="8" r="1.5" fill="currentColor" stroke="none" />
    </svg>
  )
}

function ConnectIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      {/* plug body */}
      <rect x="5" y="7" width="6" height="5" rx="1" />
      {/* prongs */}
      <line x1="6.5" y1="5" x2="6.5" y2="7" />
      <line x1="9.5" y1="5" x2="9.5" y2="7" />
      {/* cable */}
      <line x1="8" y1="12" x2="8" y2="14" />
    </svg>
  )
}

function SoundIcon({ muted }: { muted: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 6h2.5L9 3v10L5.5 10H3z" />
      {muted
        ? <><line x1="11" y1="6" x2="14" y2="10" /><line x1="14" y1="6" x2="11" y2="10" /></>
        : <path d="M11 5.5a3.5 3.5 0 0 1 0 5" />}
    </svg>
  )
}

export default function TopBar({ rollRef, pitchRef, connected, rollingSpeed, muted, onRollingSpeedChange, onToggleMute, onTare, onConnect, onMinimize, onMaximize, onClose }: Props) {
  return (
    <div className="top-bar">
      {/* Left cluster: status + controls */}
      <span className="angle-value" title="Roll">
        <span className="angle-label">R</span>
        <span ref={rollRef}>+0.0°</span>
      </span>
      <span className="angle-value" title="Pitch">
        <span className="angle-label">P</span>
        <span ref={pitchRef}>+0.0°</span>
      </span>

      <div className="top-bar-divider" />

      <div className="signal-icon" title={connected ? 'Connected' : 'Disconnected'}>
        <SignalIcon connected={connected} />
      </div>

      {!connected && (
        <button className="tare-btn connect-btn" onClick={onConnect} title="Connect sensor">
          <ConnectIcon />
        </button>
      )}

      <button className="tare-btn" onClick={onTare} title="Tare gyroscope">
        <TareIcon />
      </button>

      <button className="tare-btn" onClick={onToggleMute} title={muted ? 'Unmute (M)' : 'Mute (M)'}>
        <SoundIcon muted={muted} />
      </button>

      <div className="top-bar-spacer" />

      <div className="speed-control" title="Tune the sphere’s rolling speed. Lower is easier; higher is harder.">
        <label htmlFor="rolling-speed">Difficulty</label>
        <input
          id="rolling-speed"
          type="range"
          min={0.25}
          max={2}
          step={0.05}
          value={rollingSpeed}
          style={{ '--range-progress': `${((rollingSpeed - 0.25) / 1.75) * 100}%` } as React.CSSProperties}
          aria-valuetext={`${rollingSpeed.toFixed(2)} times normal speed`}
          onChange={(event) => onRollingSpeedChange(event.currentTarget.valueAsNumber)}
          // Give the arrow keys back to the game after a mouse drag
          onPointerUp={(event) => event.currentTarget.blur()}
        />
        <output htmlFor="rolling-speed">{rollingSpeed.toFixed(2)}×</output>
      </div>

      <div className="top-bar-divider" />

      {/* Right cluster: window controls */}
      <div className="window-controls">
        <button className="wc-btn wc-min"    onClick={onMinimize} title="Minimize">
          <svg width="8" height="8" viewBox="0 0 8 8"><line x1="1" y1="4" x2="7" y2="4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>
        </button>
        <button className="wc-btn wc-max"    onClick={onMaximize} title="Maximize">
          <svg width="8" height="8" viewBox="0 0 8 8"><rect x="1" y="1" width="6" height="6" rx="1" stroke="currentColor" strokeWidth="1.5" fill="none"/></svg>
        </button>
        <button className="wc-btn wc-close"  onClick={onClose}    title="Close">
          <svg width="8" height="8" viewBox="0 0 8 8"><line x1="1" y1="1" x2="7" y2="7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/><line x1="7" y1="1" x2="1" y2="7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>
        </button>
      </div>
    </div>
  )
}
