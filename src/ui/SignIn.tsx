import { useState } from 'react'
import { parseIdentifier } from '../../shared/identifier.ts'
import { signIn, signUp, type Unlocked } from '../account/account.ts'
import { BAD_IDENTIFIER } from '../account/messages.ts'
import { findPasswordProblem } from '../account/passwordRules.ts'
import { LAYERS, useBackButton } from './backButton.ts'
import { ErrorText, Field, Logo } from './parts.tsx'
import { readField, useSubmit } from './useSubmit.ts'

interface Props {
  /** What was typed last time, so unlocking again only needs the password. */
  identifier: string
  onIdentifier: (identifier: string) => void
  onSignedIn: (unlocked: Unlocked, recoveryConfirmed: boolean) => void
  onSignedUp: (unlocked: Unlocked, recoveryKey: string) => void
  onForgot: () => void
}

export function SignIn({ identifier: remembered, onIdentifier, onSignedIn, onSignedUp, onForgot }: Props) {
  const [creating, setCreating] = useState(false)

  const { busy, error, setError, onSubmit } = useSubmit(async (form) => {
    const typed = readField(form, 'who')
    const password = readField(form, 'password')
    if (!typed.trim() || !password) return 'Enter a username or phone number, and a password.'
    const identifier = parseIdentifier(typed)
    if (identifier === null) return BAD_IDENTIFIER
    onIdentifier(typed.trim())

    if (creating) {
      const problem = await findPasswordProblem(password, identifier)
      if (problem !== null) return problem
      const { unlocked, recoveryKey } = await signUp(identifier.value, password)
      onSignedUp(unlocked, recoveryKey)
    } else {
      const { unlocked, recoveryConfirmed } = await signIn(identifier.value, password)
      onSignedIn(unlocked, recoveryConfirmed)
    }
    return null
  }, "That username, phone number or password isn't right.")

  function choose(create: boolean) {
    setCreating(create)
    setError('')
  }
  useBackButton(() => !busy && choose(false), LAYERS.settings, creating ? 1 : 0)

  return (
    <form className="screen auth" onSubmit={onSubmit} noValidate>
      <Logo />
      <div className="heading">
        <h1>{creating ? 'Create your account' : 'Welcome back'}</h1>
        <p>
          {creating
            ? 'Just a username or phone number, and one strong password.'
            : 'Sign in to unlock your passwords.'}
        </p>
      </div>
      <Field label="Username or phone number" name="who" defaultValue={remembered} />
      <Field
        label="Password"
        name="password"
        type="password"
        hint={creating ? 'At least 12 characters. A few random words work well.' : undefined}
      />
      <ErrorText>{error}</ErrorText>
      <button className="primary" disabled={busy}>
        {creating ? (busy ? 'Creating account…' : 'Create account') : busy ? 'Unlocking…' : 'Unlock'}
      </button>
      <button
        type="button"
        className="link"
        disabled={busy}
        onClick={() => choose(!creating)}
      >
        {creating ? 'I already have an account' : 'Create an account'}
      </button>
      {!creating && (
        <button type="button" className="link quiet" disabled={busy} onClick={onForgot}>
          Forgot your password?
        </button>
      )}
    </form>
  )
}
