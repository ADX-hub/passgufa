import { parseIdentifier } from '../../shared/identifier.ts'
import { recover, type Unlocked } from '../account/account.ts'
import { BAD_IDENTIFIER } from '../account/messages.ts'
import { findPasswordProblem } from '../account/passwordRules.ts'
import { decodeRecoveryKey } from '../crypto/recoveryKey.ts'
import { LAYERS, useBackButton } from './backButton.ts'
import { ErrorText, Field } from './parts.tsx'
import { readField, useSubmit } from './useSubmit.ts'

interface Props {
  identifier: string
  onIdentifier: (identifier: string) => void
  onRecovered: (unlocked: Unlocked, recoveryKey: string) => void
  onBack: () => void
}

function isRecoveryKey(text: string): boolean {
  try {
    decodeRecoveryKey(text)
    return true
  } catch {
    return false
  }
}

export function Recover({ identifier: remembered, onIdentifier, onRecovered, onBack }: Props) {
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const typed = readField(form, 'who')
    const recoveryKey = readField(form, 'recovery')
    const password = readField(form, 'password')
    if (!typed.trim() || !recoveryKey.trim() || !password) return 'Fill in all three boxes.'
    const identifier = parseIdentifier(typed)
    if (identifier === null) return BAD_IDENTIFIER
    onIdentifier(typed.trim())
    if (!isRecoveryKey(recoveryKey)) return 'A recovery key has 24 letters and numbers. Check it and try again.'
    const problem = await findPasswordProblem(password, identifier)
    if (problem !== null) return problem
    const result = await recover(identifier.value, recoveryKey, password)
    onRecovered(result.unlocked, result.recoveryKey)
    return null
  }, "That username, phone number or recovery key isn't right.")
  useBackButton(() => !busy && onBack(), LAYERS.settings)

  return (
    <form className="screen auth" onSubmit={onSubmit} noValidate>
      <div className="heading">
        <h1>Use your recovery key</h1>
        <p>Choose a new password. You'll get a new recovery key, and the old one will stop working.</p>
      </div>
      <Field label="Username or phone number" name="who" defaultValue={remembered} />
      <Field label="Recovery key" name="recovery" />
      <Field
        label="New password"
        name="password"
        type="password"
        hint="At least 12 characters. A few random words work well."
      />
      <ErrorText>{error}</ErrorText>
      <button className="primary" disabled={busy}>
        {busy ? 'Setting new password…' : 'Set new password'}
      </button>
      <button type="button" className="link" disabled={busy} onClick={onBack}>
        Back to sign in
      </button>
    </form>
  )
}
