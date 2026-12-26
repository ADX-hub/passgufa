import { useEffect, useRef } from 'react'

/**
 * Makes the phone's or browser's Back button go back one screen in the app.
 *
 * Each screen or sheet that can be left asks for one (or more) of the browser's
 * steps. One holds only its number, never a name, an ID or an address, so
 * nothing about the vault ends up there. What each step means is known
 * only here, in memory, and is forgotten when the app locks.
 */

export const LAYERS = { demo: -1, screen: 0, order: 1, settings: 2, sheet: 3 }

interface Step {
  layer: number
  steps: number
  onBack: () => void
}

/** Everything that can be left now. The last one is what the user sees. */
const open: Step[] = []

const depthOf = (state: unknown): number => {
  const depth = (state as { depth?: unknown } | null)?.depth
  return Number.isSafeInteger(depth) && (depth as number) > 0 ? (depth as number) : 0
}

/** How many steps the browser has now. A reloaded page may start with some. */
let depth = 0
/** Set while the app itself moves through the history, as that takes a moment. */
let moving = 0
let planned = 0
/** The step the user just left with Back, in case the app stays there. */
let left = 0

/** Gives the browser as many steps as the app has. */
function match(): void {
  planned = 0
  if (moving) return
  const wanted = open.reduce((total, { steps }) => total + steps, 0)
  if (depth === wanted) {
    left = 0
    return
  }
  // One at a time, reading the number after each: a page that was reloaded just
  // as a step was added can have fewer than its number says.
  if (depth > wanted) return move(-1)
  // Returns to the step that is still there. Browsers may let Back skip a step
  // that was added without a tap, which could leave the app.
  if (depth < left) return move(1)
  while (depth < wanted) {
    depth++
    history.pushState({ depth }, '')
  }
}

function move(by: number): void {
  // In case the browser refuses to move and never answers.
  moving = window.setTimeout(() => {
    moving = 0
    left = 0
    depth = depthOf(history.state)
  }, 1000)
  history.go(by)
}

/** Waits for React, so that closing one thing and opening another is one change. */
function matchSoon(): void {
  if (!planned) planned = window.setTimeout(match, 0)
}

function onMoved(event: PopStateEvent): void {
  const before = depth
  depth = depthOf(event.state)
  if (moving) {
    clearTimeout(moving)
    moving = 0
  } else if (depth < before) {
    left = before
    open.at(-1)?.onBack()
  }
  // Also returns to the same step if the app stayed where it was, for example
  // to ask about unsaved changes, or if the user pressed Forward.
  matchSoon()
}

/** Call once, before the first screen is shown. */
export function watchBackButton(): void {
  depth = depthOf(history.state)
  history.scrollRestoration = 'manual'
  window.addEventListener('popstate', onMoved)
  matchSoon()
}

/** While shown, the Back button calls `onBack`, which may choose to stay. */
export function useBackButton(onBack: () => void, layer: number, steps = 1): void {
  const latest = useRef(onBack)
  useEffect(() => {
    latest.current = onBack
  })
  useEffect(() => {
    if (steps === 0) return
    const step: Step = { layer, steps, onBack: () => latest.current() }
    const above = open.findIndex((other) => other.layer > layer)
    open.splice(above === -1 ? open.length : above, 0, step)
    matchSoon()
    return () => {
      open.splice(open.indexOf(step), 1)
      matchSoon()
    }
  }, [layer, steps])
}
