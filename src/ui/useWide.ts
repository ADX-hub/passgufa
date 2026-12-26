import { useEffect, useRef, useSyncExternalStore } from 'react'

/** Wide enough for the side menu. Phones and most tablets keep the phone layout. */
const wide = window.matchMedia('(min-width: 900px)')

function subscribe(listener: () => void): () => void {
  wide.addEventListener('change', listener)
  return () => wide.removeEventListener('change', listener)
}

export const useWide = (): boolean => useSyncExternalStore(subscribe, () => wide.matches)

/**
 * When the button that was used disappears with its screen, the browser forgets
 * where the keyboard was. This puts it at the start of the new screen.
 */
export function useKeyboardStart(screen: string) {
  const start = useRef<HTMLDivElement>(null)
  const last = useRef(screen)
  useEffect(() => {
    if (last.current === screen) return
    last.current = screen
    if (document.activeElement === document.body) start.current?.focus({ preventScroll: true })
  }, [screen])
  return start
}
