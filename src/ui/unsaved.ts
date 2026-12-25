import { useEffect } from 'react'

type Kind = 'edit' | 'undo'

/** Which parts of the screen hold something that is not saved yet. */
const unsaved = new Map<symbol, Kind>()

/** Pass a kind to ask about that only: typing, or an undo that failed. */
export function hasUnsaved(kind?: Kind): boolean {
  return kind === undefined ? unsaved.size > 0 : [...unsaved.values()].includes(kind)
}

export function useUnsaved(dirty: boolean, kind: Kind = 'edit'): void {
  useEffect(() => {
    if (!dirty) return
    const mark = Symbol()
    unsaved.set(mark, kind)
    return () => {
      unsaved.delete(mark)
    }
  }, [dirty, kind])
}
