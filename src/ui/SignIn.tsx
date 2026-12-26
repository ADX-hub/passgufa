import { useRef, useState } from 'react'
import { parseIdentifier } from '../../shared/identifier.ts'
import { signIn, signUp, type Unlocked } from '../account/account.ts'
import { api } from '../account/api.ts'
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
  onDemo: () => void
}

export function SignIn({ identifier: remembered, onIdentifier, onSignedIn, onSignedUp, onForgot, onDemo }: Props) {
  const [mode, setMode] = useState<'sign-in' | 'create' | 'closed'>('sign-in')
  const creating = mode === 'create'
  const [asking, setAsking] = useState(false)
  const submitted = useRef(false)

  const { busy, error, setError, onSubmit } = useSubmit(async (form) => {
    submitted.current = true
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

  function choose(next: typeof mode) {
    setMode(next)
    setError('')
  }
  useBackButton(() => !busy && choose('sign-in'), LAYERS.settings, mode === 'sign-in' ? 0 : 1)

  async function startCreating() {
    setAsking(true)
    submitted.current = false
    // If this can't be found out, show the form: the server still refuses if closed.
    const open = await api.signUpStatus().then((status) => status.open, () => true)
    setAsking(false)
    // Signing in may have started meanwhile.
    if (!submitted.current) choose(open ? 'create' : 'closed')
  }

  if (mode === 'closed') {
    return (
      <div className="screen auth">
        <Logo />
        <div className="heading">
          <h1>Sign-ups are closed</h1>
          <p>New accounts can't be created right now. If you already have one, you can still sign in or recover it.</p>
        </div>
        <button className="primary" autoFocus onClick={() => choose('sign-in')}>
          I already have an account
        </button>
        <button className="secondary" onClick={onDemo}>
          Try the demo
        </button>
      </div>
    )
  }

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
      {creating && (
        <p className="demo-notice">Demo project, not independently security-checked. Don't store real passwords.</p>
      )}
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
        disabled={busy || asking}
        onClick={() => (creating ? choose('sign-in') : startCreating())}
      >
        {creating ? 'I already have an account' : 'Create an account'}
      </button>
      {!creating && (
        <>
          <button type="button" className="link quiet" disabled={busy} onClick={onForgot}>
            Forgot your password?
          </button>
          <button type="button" className="secondary" disabled={busy} onClick={onDemo}>
            Try the demo
          </button>
        </>
      )}
    </form>
  )
}
