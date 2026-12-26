import { useState } from 'react'
import { checkPassword, deleteAccount, type Unlocked } from '../account/account.ts'
import { explain } from '../account/messages.ts'
import { RequestError } from '../account/requestError.ts'
import { LAYERS, useBackButton } from './backButton.ts'
import { ErrorText, Field, Sheet } from './parts.tsx'
import { useUnsaved } from './unsaved.ts'
import { readField, useSubmit } from './useSubmit.ts'
import { Back } from './vault/pieces.tsx'

const WRONG_CURRENT = "Your current password isn't right."

interface Props {
  unlocked: Unlocked
  onDeleted: () => void
  onExport: () => void
  onBack: () => void
}

export function DeleteAccount({ unlocked, onDeleted, onExport, onBack }: Props) {
  /** Proof that the password was right, kept only until the final answer. */
  const [loginKey, setLoginKey] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [problem, setProblem] = useState('')

  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const current = readField(form, 'current')
    if (!current) return 'Enter your current password.'
    const proof = await checkPassword(unlocked, current)
    setProblem('')
    setLoginKey(proof)
    return null
  }, WRONG_CURRENT)
  useUnsaved(busy || deleting)
  useBackButton(() => !busy && !deleting && onBack(), LAYERS.settings, 2)

  async function confirm(proof: string) {
    setDeleting(true)
    setProblem('')
    try {
      await deleteAccount(unlocked, proof)
      onDeleted()
    } catch (failure) {
      const code = failure instanceof RequestError ? failure.code : null
      setProblem(
        code === 'offline'
          ? "We lost the connection, so we can't tell if your account was deleted. Please try again."
          : code === 'signed_out'
            ? "You've been signed out. Your account may already be deleted. Lock the app and try to sign in: if you can't, it's gone."
            : explain(failure, WRONG_CURRENT),
      )
      setDeleting(false)
    }
  }

  const close = () => !deleting && setLoginKey(null)
  return (
    <form className="screen page" onSubmit={onSubmit} noValidate>
      <Back onClick={onBack} disabled={busy}>
        Settings
      </Back>
      <h1>Delete account</h1>
      <p>
        This removes your account and everything in your vault, on every device. It can't be undone, and your recovery
        key won't bring it back.
      </p>
      <p>
        Cloudflare, which stores the database, keeps backups. Your encrypted data may stay in them for up to 30 days. It
        can't be read without your password or recovery key.
      </p>
      <button type="button" className="text-button" disabled={busy} onClick={onExport}>
        Export a copy first
      </button>
      <Field label="Current password" name="current" type="password" />
      <ErrorText>{error}</ErrorText>
      <button className="secondary danger" disabled={busy}>
        {busy ? 'Checking…' : 'Continue'}
      </button>
      {loginKey !== null && (
        <Sheet title="Delete everything for good?" onClose={close}>
          <p>Your account, all sections, apps, accounts and pictures will be deleted now. There is no undo.</p>
          <ErrorText>{problem}</ErrorText>
          <button type="button" className="primary danger" disabled={deleting} onClick={() => void confirm(loginKey)}>
            {deleting ? 'Deleting…' : 'Delete my account'}
          </button>
          <button type="button" className="link" disabled={deleting} onClick={close}>
            Keep my account
          </button>
        </Sheet>
      )}
    </form>
  )
}
