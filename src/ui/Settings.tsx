import { useState } from 'react'
import { parseIdentifier } from '../../shared/identifier.ts'
import { changePassword, replaceRecoveryKey, type Unlocked } from '../account/account.ts'
import { api, RequestError } from '../account/api.ts'
import { explain } from '../account/messages.ts'
import { findPasswordProblem } from '../account/passwordRules.ts'
import { LAYERS, useBackButton } from './backButton.ts'
import { ErrorText, Field } from './parts.tsx'
import { useUnsaved } from './unsaved.ts'
import { readField, useSubmit } from './useSubmit.ts'

const WRONG_CURRENT = "Your current password isn't right."

function Back({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className="back" onClick={onClick} disabled={disabled}>
      ‹ {label}
    </button>
  )
}

export type SettingsPage = 'change-password' | 'new-recovery-key' | 'export' | 'import' | 'delete-account'

const PAGES: { page: SettingsPage; title: string; text: string }[] = [
  { page: 'change-password', title: 'Change password', text: 'Signs you out everywhere else' },
  { page: 'new-recovery-key', title: 'New recovery key', text: 'The old key will stop working' },
  { page: 'export', title: 'Export', text: 'Save an encrypted copy as a file' },
  { page: 'import', title: 'Import', text: 'Add what is in an export file' },
  { page: 'delete-account', title: 'Delete account', text: 'Removes everything for good' },
]

export function Settings(props: { onBack: () => void; onOpen: (page: SettingsPage) => void }) {
  useBackButton(props.onBack, LAYERS.settings)
  return (
    <div className="screen page">
      <Back label="All sections" onClick={props.onBack} />
      <h1>Settings</h1>
      <div className="list">
        {PAGES.map(({ page, title, text }) => (
          <button key={page} className="row" onClick={() => props.onOpen(page)}>
            <strong className={page === 'delete-account' ? 'danger' : undefined}>{title}</strong>
            <span>{text}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

interface ChangePasswordProps {
  unlocked: Unlocked
  identifier: string
  onChanged: (unlocked: Unlocked) => void
  onBack: () => void
}

export function ChangePassword({ unlocked, identifier, onChanged, onBack }: ChangePasswordProps) {
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const current = readField(form, 'current')
    const next = readField(form, 'next')
    if (!current || !next) return 'Fill in both boxes.'
    if (current === next) return 'Choose a password that is different from your current one.'
    const problem = await findPasswordProblem(next, parseIdentifier(identifier))
    if (problem !== null) return problem
    try {
      onChanged(await changePassword(unlocked, current, next))
    } catch (failure) {
      if (failure instanceof RequestError && failure.code === 'offline') {
        return "We lost the connection, so we can't tell if your password changed. Lock the app and sign in with the new password. If that doesn't work, use the old one."
      }
      throw failure
    }
    return null
  }, WRONG_CURRENT)
  useUnsaved(busy)
  useBackButton(() => !busy && onBack(), LAYERS.settings, 2)

  return (
    <form className="screen page" onSubmit={onSubmit} noValidate>
      <Back label="Settings" onClick={onBack} disabled={busy} />
      <h1>Change password</h1>
      <p>Your recovery key keeps working. Any other device will be signed out.</p>
      <Field label="Current password" name="current" type="password" />
      <Field
        label="New password"
        name="next"
        type="password"
        hint="At least 12 characters. A few random words work well."
      />
      <ErrorText>{error}</ErrorText>
      <button className="primary" disabled={busy}>
        {busy ? 'Changing password…' : 'Change password'}
      </button>
    </form>
  )
}

interface NewRecoveryKeyProps {
  unlocked: Unlocked
  onReplaced: (recoveryKey: string) => void
  onBack: () => void
}

export function NewRecoveryKey({ unlocked, onReplaced, onBack }: NewRecoveryKeyProps) {
  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const current = readField(form, 'current')
    if (!current) return 'Enter your current password.'
    try {
      onReplaced(await replaceRecoveryKey(unlocked, current))
    } catch (failure) {
      if (failure instanceof RequestError && failure.code === 'offline') {
        return "We lost the connection, so your old recovery key may have stopped working. Try again to get one that works."
      }
      throw failure
    }
    return null
  }, WRONG_CURRENT)
  useUnsaved(busy)
  useBackButton(() => !busy && onBack(), LAYERS.settings, 2)

  return (
    <form className="screen page" onSubmit={onSubmit} noValidate>
      <Back label="Settings" onClick={onBack} disabled={busy} />
      <h1>New recovery key</h1>
      <p>You'll see the new key once. Your old key will stop working straight away.</p>
      <Field label="Current password" name="current" type="password" />
      <ErrorText>{error}</ErrorText>
      <button className="primary" disabled={busy}>
        {busy ? 'Making new key…' : 'Make new key'}
      </button>
    </form>
  )
}

interface UnconfirmedProps {
  userId: string
  onMakeNew: () => void
  onDone: () => void
}

/** Shown after login if the recovery key was never confirmed as saved. */
export function Unconfirmed({ userId, onMakeNew, onDone }: UnconfirmedProps) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function alreadySaved() {
    setBusy(true)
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
      <h1>Is your recovery key saved?</h1>
      <p>
        You never confirmed it. Without it, a forgotten password means losing everything in here. If you're not sure,
        make a new one now.
      </p>
      <ErrorText>{error}</ErrorText>
      <button className="primary" disabled={busy} onClick={onMakeNew}>
        Make a new recovery key
      </button>
      <button className="secondary" disabled={busy} onClick={alreadySaved}>
        I already saved it
      </button>
      <button className="link" disabled={busy} onClick={onDone}>
        Ask me next time
      </button>
    </div>
  )
}
