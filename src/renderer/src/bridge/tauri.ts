/**
 * Under Tauri there is no preload script, so this builds the same
 * `window.balanceLab` bridge the Electron preload exposes, on top of
 * Tauri commands/events (see src-tauri/src). Under Electron it does nothing.
 */
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import type { BalanceLabAPI, TelemetryFrame } from '../types'

type Status = { connected: boolean }

function subscribe<T>(event: string, cb: (payload: T) => void): () => void {
  let unlisten: (() => void) | null = null
  let disposed = false
  listen<T>(event, (e) => cb(e.payload)).then((u) => {
    if (disposed) u()
    else unlisten = u
  })
  return () => {
    disposed = true
    unlisten?.()
  }
}

export function installTauriBridge(): void {
  if (window.balanceLab || !('__TAURI_INTERNALS__' in window)) return

  const win = getCurrentWindow()
  const api: BalanceLabAPI = {
    onTelemetry: (cb) => subscribe<TelemetryFrame>('telemetry', cb),
    onStatus: (cb) => {
      // Events only report changes, so ask for the current state once
      // (the Electron build re-sends it after the page loads instead).
      let heard = false
      const off = subscribe<Status>('status', (s) => { heard = true; cb(s) })
      invoke<boolean>('serial_status').then((connected) => { if (!heard) cb({ connected }) })
      return off
    },
    tareGyroscope: () => { invoke('tare') },
    connectSensor: () => { invoke('connect') },
    minimizeWindow: () => { win.minimize() },
    maximizeWindow: () => { win.toggleMaximize() },
    closeWindow: () => { win.close() }
  }
  window.balanceLab = api

  // Electron shows no browser context menu and has no reload/find/print keys; WebView2 does.
  window.addEventListener('contextmenu', (e) => e.preventDefault())
  window.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase()
    if (e.key === 'F5' || e.key === 'F3' || ((e.ctrlKey || e.metaKey) && ['r', 'f', 'p', 'g', 'u'].includes(k))) {
      e.preventDefault()
    }
  })
}
