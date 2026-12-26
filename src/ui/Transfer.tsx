import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { parseIdentifier } from '../../shared/identifier.ts'
import { MAX_ITEMS } from '../../shared/api.ts'
import { checkPassword, type Unlocked } from '../account/account.ts'
import { explain } from '../account/messages.ts'
import { findPasswordProblem } from '../account/passwordRules.ts'
import { normalisePassword } from '../crypto/keys.ts'
import { decryptExport, encryptExport, MAX_EXPORT_BYTES } from '../vault/exportFile.ts'
import type { Vault } from '../vault/store.ts'
import { asNewItems, describeItems, itemsToExport, readItems, type TransferItem } from '../vault/transfer.ts'
import { UserError } from '../vault/userError.ts'
import { LAYERS, useBackButton } from './backButton.ts'
import { ErrorText, Field } from './parts.tsx'
import { useUnsaved } from './unsaved.ts'
import { readField, useSubmit } from './useSubmit.ts'
import { Back } from './vault/pieces.tsx'

interface ExportProps {
  unlocked: Unlocked
  vault: Vault
  identifier: string
  onBack: () => void
}

export function Export({ unlocked, vault, identifier, onBack }: ExportProps) {
  const [ready, setReady] = useState<{ address: string; name: string; items: TransferItem[]; leftOut: number } | null>(null)

  // Lets the browser drop the file from memory on leaving or locking.
  const address = useRef('')
  useEffect(() => () => URL.revokeObjectURL(address.current), [])

  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const current = readField(form, 'current')
    const passphrase = readField(form, 'passphrase')
    if (!current || !passphrase) return 'Fill in all three boxes.'
    if (normalisePassword(passphrase) !== normalisePassword(readField(form, 'again'))) {
      return "The two passphrases aren't the same. Type them again."
    }
    const problem = await findPasswordProblem(passphrase, parseIdentifier(identifier))
    if (problem !== null) return problem.replace('password', 'passphrase')
    if (normalisePassword(passphrase) === normalisePassword(current)) {
      return 'Choose a passphrase that is different from your password.'
    }
    await checkPassword(unlocked, current)

    // Includes anything changed on another device.
    await vault.load()
    const { entries, unreadable } = vault.getState()
    const items = itemsToExport(entries)
    if (items.length === 0) return 'There is nothing to export yet.'
    const file = await encryptExport(passphrase, { items })
    // Open it again before offering it, to be sure that it works.
    if (readItems(await decryptExport(passphrase, file)) === null) throw new Error('The export cannot be read back')
    // Locking during the work empties the vault, and then nothing may be offered.
    if (!vault.getState().ready) return null
    address.current = URL.createObjectURL(new Blob([file], { type: 'application/octet-stream' }))
    const now = new Date()
    const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
    setReady({ address: address.current, name: `passwords-${date}.pmexport`, items, leftOut: unreadable.size })
    return null
  }, "Your current password isn't right.")
  useUnsaved(busy)
  useBackButton(() => !busy && onBack(), LAYERS.settings, 2)

  if (ready) {
    return (
      <div className="screen page">
        <Back onClick={onBack}>Settings</Back>
        <h1>Your export is ready</h1>
        <p role="status">It has {describeItems(ready.items)}.</p>
        {ready.leftOut > 0 && (
          <p role="alert" className="error">
            {ready.leftOut === 1 ? '1 item is' : `${ready.leftOut} items are`} not in this file, because this app can't
            open {ready.leftOut === 1 ? 'it' : 'them'}.
          </p>
        )}
        <p>Keep the file and its passphrase in separate places. Nobody can open the file without the passphrase.</p>
        <a className="primary" href={ready.address} download={ready.name}>
          Save the file
        </a>
      </div>
    )
  }
  return (
    <form className="screen page" onSubmit={onSubmit} noValidate>
      <Back onClick={onBack} disabled={busy}>
        Settings
      </Back>
      <h1>Export</h1>
      <p>
        Makes one encrypted file with everything in your vault, including pictures. It's locked with a passphrase you
        choose here, not with your password.
      </p>
      <Field label="Current password" name="current" type="password" />
      <Field
        label="Export passphrase"
        name="passphrase"
        type="password"
        hint="At least 12 characters. If you forget it, the file can't be opened."
      />
      <Field label="Export passphrase again" name="again" type="password" />
      <ErrorText>{error}</ErrorText>
      <button className="primary" disabled={busy}>
        {busy ? 'Making the file…' : 'Make export file'}
      </button>
    </form>
  )
}

interface ImportProps {
  vault: Vault
  onBack: () => void
  onDone: (summary: string) => void
}

export function Import({ vault, onBack, onDone }: ImportProps) {
  /** Ready to add. Their new IDs are fixed, so trying again cannot add one twice. */
  const [items, setItems] = useState<TransferItem[] | null>(null)
  const [adding, setAdding] = useState(false)
  const { entries: saved } = useSyncExternalStore(vault.subscribe, vault.getState)
  const [problem, setProblem] = useState('')

  const { busy, error, onSubmit } = useSubmit(async (form) => {
    const file = new FormData(form).get('file')
    const passphrase = readField(form, 'passphrase')
    if (!(file instanceof File) || file.size === 0) return 'Choose an export file first.'
    if (!passphrase) return "Enter the file's passphrase."
    if (file.size > MAX_EXPORT_BYTES) return 'That file is too big to be an export from this app.'
    const data = await decryptExport(passphrase, new Uint8Array(await file.arrayBuffer()))
    const found = readItems(data)
    if (found === null) throw new UserError("Something in this file isn't right, so none of it was used. Nothing was changed.")
    await vault.load()
    const { entries, unreadable } = vault.getState()
    if (found.length + entries.size + unreadable.size > MAX_ITEMS) {
      return "There isn't enough room in your vault for everything in this file. Nothing was changed."
    }
    if (found.length === 0) return 'This file is empty, so there is nothing to add.'
    setItems(asNewItems(found, entries))
    return null
  }, "That passphrase isn't right, or the file is damaged. Nothing was changed.")
  const working = busy || adding
  useUnsaved(working)
  useBackButton(() => !working && onBack(), LAYERS.settings, 2)

  async function add(all: TransferItem[]) {
    setAdding(true)
    setProblem('')
    try {
      await vault.add(all)
      onDone(`Added ${describeItems(all)}`)
    } catch (failure) {
      const { entries } = vault.getState()
      const done = all.filter(({ id }) => entries.has(id)).length
      setProblem(
        `${explain(failure)} ${done === 0 ? 'Nothing is known to have been added yet.' : `${done} of ${all.length} items were added.`} Trying again adds only what is missing.`,
      )
      setAdding(false)
    }
  }

  if (items) {
    return (
      <div className="screen page">
        <Back onClick={onBack} disabled={working}>
          Settings
        </Back>
        <h1>Add these to your vault?</h1>
        <p role="status">
          This file has <strong>{describeItems(items)}</strong>.
        </p>
        <p>
          They'll be added after what you already have. Nothing in your vault will be changed or deleted. If you've
          imported this file before, you'll have everything twice.
        </p>
        <ErrorText>{problem}</ErrorText>
        <button className="primary" disabled={working} onClick={() => void add(items)}>
          {adding ? `Adding… ${items.filter(({ id }) => saved.has(id)).length} of ${items.length}` : problem ? 'Try again' : 'Add them'}
        </button>
        <button className="link" disabled={working} onClick={onBack}>
          Cancel
        </button>
      </div>
    )
  }
  return (
    <form className="screen page" onSubmit={onSubmit} noValidate>
      <Back onClick={onBack} disabled={busy}>
        Settings
      </Back>
      <h1>Import</h1>
      <p>Adds what's in an export file from this app. You'll see how much there is before anything is added.</p>
      <div className="field">
        <label htmlFor="import-file">Export file</label>
        <input id="import-file" name="file" type="file" className="file" />
      </div>
      <Field label="Export passphrase" name="passphrase" type="password" />
      <ErrorText>{error}</ErrorText>
      <button className="primary" disabled={busy}>
        {busy ? 'Checking the file…' : 'Check the file'}
      </button>
    </form>
  )
}
