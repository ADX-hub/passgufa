import type { Problem } from './useSaver.ts'

interface SaveProblemProps {
  problem: Problem | null
  busy?: boolean
  onDiscard: () => void
  discardLabel?: string
}

export function SaveProblem({ problem, busy, onDiscard, discardLabel = 'Dismiss' }: SaveProblemProps) {
  if (!problem) return null
  return (
    <div role="alert" className="problem">
      <p>{problem.text}</p>
      <div>
        {problem.retry && (
          <button disabled={busy} onClick={() => void problem.retry?.()}>
            Try again
          </button>
        )}
        <button className="quiet" disabled={busy} onClick={onDiscard}>
          {discardLabel}
        </button>
      </div>
    </div>
  )
}
