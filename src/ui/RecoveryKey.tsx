import { useState } from 'react'
import { api } from '../account/api.ts'
import { explain } from '../account/messages.ts'
import { LAYERS, useBackButton } from './backButton.ts'
import { clipboard } from './clipboard.ts'
import { ErrorText, Sheet } from './parts.tsx'
import { useUnsaved } from './unsaved.ts'

interface Props {
  userId: string
  recoveryKey: string
  onToast: (text: string) => void
  onDone: () => void
}

export function RecoveryKey({ userId, recoveryKey, onToast, onDone }: Props) {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // The key is shown only once, so closing or updating the app must ask first.
  useUnsaved(true)
  // Back asks about it instead of leaving, for the same reason.
  useBackButton(() => setAsking(true), LAYERS.settings)

  async function copy() {
    try {
      await clipboard.copy(recoveryKey, false)
      onToast('Recovery key copied')
    } catch {
      onToast("Couldn't copy. Please write it down.")
    }
  }

  async function confirm() {
    setBusy(true)
    setError('')
    try {
      await api.confirmRecoveryKey(userId)
      onDone()
    } catch (problem) {
      setError(explain(problem, 'Something went wrong. Please try again.'))
      setBusy(false)
    }
  }

  return (
    <div className="screen auth">
      <h1>Save your recovery key</h1>
      <p>
        If you forget your password, this key is the only way back in. We can't reset it for you, and we won't show it
        again.
      </p>
      <div className="recovery-key">
        {recoveryKey.slice(0, 14)}
        <br />
        {recoveryKey.slice(15)}
      </div>
      <button className="secondary" onClick={copy}>
        Copy key
      </button>
      <button className="primary" onClick={() => setAsking(true)}>
        I've saved it
      </button>
      {asking && (
        <Sheet title="Is your recovery key saved?" onClose={() => setAsking(false)}>
          <p>Keep it somewhere safe outside this app. You won't see it again after this.</p>
          <ErrorText>{error}</ErrorText>
          <button className="primary" disabled={busy} onClick={confirm}>
            Yes, it's saved
          </button>
          <button className="link" disabled={busy} onClick={() => setAsking(false)}>
            Show me the key again
          </button>
        </Sheet>
      )}
    </div>
  )
}
