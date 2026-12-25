export const AUTO_LOCK_MS = 5 * 60 * 1000
export const WARNING_MS = 30 * 1000

export interface AutoLock {
  /** Call when the user does something. */
  activity(): void
  /** Locks if time is up. Returns true if it locked. */
  check(): boolean
  /** Seconds left, during the last 30 seconds only. Otherwise null. */
  warning(): number | null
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
    warning() {
      const left = AUTO_LOCK_MS - (now() - last)
      return !locked && left > 0 && left <= WARNING_MS ? Math.ceil(left / 1000) : null
    },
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

/**
 * Watches the page while unlocked. Returns a function that stops watching.
 * `onWarning` gets the seconds left when there are unsaved edits, or null. It
 * only informs: the lock still happens on time.
 */
export function watchForAutoLock(
  lock: () => void,
  hasUnsaved: () => boolean,
  onWarning: (seconds: number | null) => void,
): () => void {
  const autoLock = createAutoLock(lock)
  const activityEvents = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'popstate'] as const
  const tick = () => {
    if (!autoLock.check()) onWarning(hasUnsaved() ? autoLock.warning() : null)
  }
  const onActivity = () => {
    autoLock.activity()
    tick()
  }

  const onVisibility = () => {
    if (document.visibilityState === 'hidden') {
      // Covered while hidden, so nothing can flash up on return.
      cover(true)
      return
    }
    // After locking, stay covered until React has removed the old screen.
    if (autoLock.check()) requestAnimationFrame(() => requestAnimationFrame(() => cover(false)))
    else {
      cover(false)
      tick()
    }
  }

  const timer = setInterval(tick, 1000)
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
