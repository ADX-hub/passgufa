import { useRef, useState } from 'react'
import { explain } from '../../account/messages.ts'
import { RequestError } from '../../account/requestError.ts'
import { UserError } from '../../vault/userError.ts'

export interface Problem {
  text: string
  retry?: () => Promise<boolean>
}

/** What to say, and whether trying the same thing again makes sense. */
function describe(error: unknown, onConflict?: string): { text: string; canRetry: boolean } {
  if (error instanceof UserError) return { text: error.message, canRetry: error.canRetry }
  if (error instanceof RequestError && error.code === 'conflict') {
    return { text: onConflict ?? 'This keeps changing on another device. Please try again.', canRetry: !onConflict }
  }
  return { text: explain(error), canRetry: true }
}

/**
 * Runs a save and remembers it if it fails, so it can be tried again. An action
 * returns false when the user chose not to finish it.
 */
export function useSaver() {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  const running = useRef(0)

  async function run(action: () => Promise<boolean | void>, onConflict?: string): Promise<boolean> {
    running.current++
    setBusy(true)
    setProblem(null)
    try {
      return (await action()) !== false
    } catch (error) {
      const { text, canRetry } = describe(error, onConflict)
      setProblem({ text, retry: canRetry ? () => run(action, onConflict) : undefined })
      return false
    } finally {
      running.current--
      setBusy(running.current > 0)
    }
  }

  return { busy, problem, run, clear: () => setProblem(null) }
}
