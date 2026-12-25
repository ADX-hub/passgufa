export const AUTO_LOCK_MS = 5 * 60 * 1000

export interface AutoLock {
  /** Call when the user does something. */
  activity(): void
  /** Locks if time is up. Returns true if it locked. */
  check(): boolean
}

/**
 * Compares clock times instead of trusting a timer, because phones pause
 * timers while an app is in the background.
 */
export function createAutoLock(lock: () => void, now: () => number = Date.now): AutoLock {
  let last = now()
  let locked = false

  function check(): boolean {
    const idle = now() - last
    // A clock that went backwards cannot be trusted, so that locks too.
    if (!locked && (idle >= AUTO_LOCK_MS || idle < -1000)) {
      locked = true
      lock()
    }
    return locked
  }

  return {
    check,
    activity() {
      // Check first, or the tap that wakes the app would restart the time.
      if (!check()) last = now()
    },
  }
}

/** Hides the whole page straight away, without waiting for React. */
function cover(covered: boolean): void {
  document.documentElement.toggleAttribute('data-covered', covered)
}

/** Watches the page while unlocked. Returns a function that stops watching. */
export function watchForAutoLock(lock: () => void): () => void {
  const autoLock = createAutoLock(lock)
  const activityEvents = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const
  const onActivity = () => autoLock.activity()

  const onVisibility = () => {
    if (document.visibilityState === 'hidden') {
      // Covered while hidden, so nothing can flash up on return.
      cover(true)
      return
    }
    // After locking, stay covered until React has removed the old screen.
    if (autoLock.check()) requestAnimationFrame(() => requestAnimationFrame(() => cover(false)))
    else cover(false)
  }

  const timer = setInterval(() => autoLock.check(), 1000)
  for (const event of activityEvents) window.addEventListener(event, onActivity, { capture: true, passive: true })
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('pageshow', onVisibility)

  return () => {
    clearInterval(timer)
    for (const event of activityEvents) window.removeEventListener(event, onActivity, { capture: true })
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pageshow', onVisibility)
    // If locked while hidden, the login screen may be shown on return.
    cover(false)
  }
}
