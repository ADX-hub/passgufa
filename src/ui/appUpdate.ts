import { useSyncExternalStore } from 'react'
import { hasUnsaved } from './unsaved.ts'

// Installing the service worker, and noticing new versions of the app.
// Nothing here reloads the page unless the user asked for it.

const HOUR = 60 * 60 * 1000
const SWITCH_MS = 3000
const listeners = new Set<() => void>()
let available = false
let registration: ServiceWorkerRegistration | undefined

function announce(): void {
  available = true
  for (const listener of listeners) listener()
}

export async function watchForUpdates(): Promise<void> {
  // While developing, a stored copy would hide the latest code.
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  const { serviceWorker } = navigator
  const wasControlled = serviceWorker.controller !== null
  // Another tab switched to a new version, so this page is now an old one.
  serviceWorker.addEventListener('controllerchange', () => wasControlled && announce())
  try {
    registration = await serviceWorker.register('/sw.js', { updateViaCache: 'none' })
  } catch {
    // The app still works without it, but cannot open offline.
    return
  }
  const found = registration
  if (found.waiting) announce()
  found.addEventListener('updatefound', () => {
    const next = found.installing
    // Without an active one this is the first install, not an update.
    const isUpdate = found.active !== null
    next?.addEventListener('statechange', () => {
      if (isUpdate && next.state === 'installed') announce()
    })
  })
  // An installed app can stay open for days without the browser checking.
  let checked = Date.now()
  const check = () => {
    if (document.visibilityState === 'hidden' || Date.now() - checked < HOUR) return
    checked = Date.now()
    found.update().catch(() => {})
  }
  document.addEventListener('visibilitychange', check)
  setInterval(check, HOUR / 4)
}

/** Switches to the new version and reloads. Call only when the user asks. */
export function updateNow(): void {
  const waiting = registration?.waiting
  // The user may have signed in and typed something while waiting.
  const reload = () => {
    if (!hasUnsaved()) location.reload()
  }
  if (!waiting) return reload()
  waiting.addEventListener('statechange', () => waiting.state === 'activated' && reload())
  waiting.postMessage('activate')
  // If the browser is slow to switch, start again anyway. The offer returns if it is still needed.
  setTimeout(reload, SWITCH_MS)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useUpdateAvailable = (): boolean => useSyncExternalStore(subscribe, () => available)

function subscribeOnline(listener: () => void): () => void {
  window.addEventListener('online', listener)
  window.addEventListener('offline', listener)
  return () => {
    window.removeEventListener('online', listener)
    window.removeEventListener('offline', listener)
  }
}

export const useOnline = (): boolean => useSyncExternalStore(subscribeOnline, () => navigator.onLine)
