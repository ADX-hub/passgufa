import { useEffect, useId, useRef, useState } from 'react'
import { generatePassword } from '../../crypto/passwordGenerator.ts'
import { fieldLabel, isSecret, same, type Account, type Field, type FieldType } from '../../vault/model.ts'
import { nextOrder, type Entry } from '../../vault/tree.ts'
import { safeWebsite } from '../../vault/website.ts'
import { UserError } from '../../vault/userError.ts'
import { LAYERS, useBackButton } from '../backButton.ts'
import { clipboard } from '../clipboard.ts'
import { useUnsaved } from '../unsaved.ts'
import { useLeaveGuard, useVault, type Draft, type Editor, type FieldUndo, type Place } from './context.ts'
import { moved } from './lists.ts'
import { Back, BottomBar, MoveButton } from './pieces.tsx'
import { FieldPicker, LeaveSheet } from './sheets.tsx'
import { SaveProblem } from './SaveProblem.tsx'
import { useSaver } from './useSaver.ts'

interface Round {
  /** Set by Done. Becomes null again if nothing was saved. */
  saved: Promise<Entry<Account> | null> | null
  offeredUndo: boolean
}

const NEW_DRAFT: Draft = { name: 'New account', fields: [] }

interface Props {
  place: Extract<Place, { screen: 'account' }>
  entry: Entry<Account> | undefined
  appName: string
}

export function AccountScreen({ place, entry, appName }: Props) {
  const { vault, state, ask, go, say, hush, remove, reopen, undoSaved, editorRef, previous, depth } = useVault()
  const saver = useSaver()
  const saved: Draft | null = entry ? { name: entry.value.name, fields: entry.value.fields } : null
  const [draft, setDraft] = useState<Draft | null>(place.draft ?? (place.isNew ? NEW_DRAFT : null))
  /** The version that editing started from, to notice changes made elsewhere. */
  const [base, setBase] = useState(place.isNew ? null : (entry ?? null))
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set())
  const [sheet, setSheet] = useState<'field' | { action: () => void } | null>(null)
  /** This round of editing. An Undo from it must know whether Done has saved it since. */
  const round = useRef<Round>({ saved: null, offeredUndo: false })
  const [newField, setNewField] = useState<string | null>(null)
  const dirty = draft !== null && !same(draft, base && { name: base.value.name, fields: base.value.fields })
  useUnsaved(dirty)

  const app: Place = { screen: 'app', id: place.appId }

  /** Leaves without saving, so what is typed here can no longer be undone. */
  function leave(action: () => void) {
    if (draft !== null && round.current.offeredUndo) hush()
    action()
  }

  function tryLeave(action: () => void) {
    if (saver.busy) return
    if (dirty) setSheet({ action })
    else leave(action)
  }
  useBackButton(() => tryLeave(() => go(previous)), LAYERS.screen, depth)
  useLeaveGuard(tryLeave)

  const toggle = (id: string) => {
    const next = new Set(shown)
    if (!next.delete(id)) next.add(id)
    setShown(next)
  }

  function startEditing(): Draft {
    setBase(entry!)
    round.current = { saved: null, offeredUndo: false }
    // Only a field that was just added takes the cursor.
    setNewField(null)
    return saved!
  }

  /** Works on the latest draft, so quick changes cannot undo each other. */
  const changeFields = (change: (fields: Field[]) => Field[]) =>
    setDraft((now) => now && { ...now, fields: change(now.fields) })
  const setField = (id: string, change: { value: string } | { label: string }) =>
    changeFields((fields) => fields.map((field) => (field.id === id ? ({ ...field, ...change } as Field) : field)))

  useEffect(() => {
    const mine: Editor = {
      id: place.id,
      onUndone(entry, change, replaced) {
        if (draft === null) return
        setBase(entry)
        changeFields((fields) => {
          const now = fields.find((field) => field.id === change.fieldId)
          // Typing newer than what was undone stays.
          return same(now ?? null, replaced ?? null) ? change.apply(fields) : fields
        })
      },
    }
    editorRef.current = mine
    return () => {
      if (editorRef.current === mine) editorRef.current = null
    }
  })

  async function save(): Promise<boolean> {
    if (draft === null) return true
    const thisRound = round.current
    if (!dirty) {
      thisRound.saved = Promise.resolve(entry ?? null)
      setDraft(null)
      return true
    }
    const name = draft.name.trim()
    return saver.run(async () => {
      let settle: (entry: Entry<Account> | null) => void = () => {}
      thisRound.saved = new Promise((resolve) => (settle = resolve))
      try {
        if (!name) throw new UserError('Give this account a name first.')
        const value: Account = {
          kind: 'account',
          appId: base?.value.appId ?? place.appId,
          name,
          order: base?.value.order ?? 0,
          fields: draft.fields,
        }
        if (!base) value.order = nextOrder(state.entries, value)
        const result = await vault.save({ id: place.id, base, value }, ask)
        if (result.status === 'cancelled') return false
        setDraft(null)
        setShown(new Set())
        if (result.status === 'saved') settle(result.entry as Entry<Account>)
        // The user chose to drop these edits, so there is nothing left to undo.
        else if (thisRound.offeredUndo) hush()
        if (result.status === 'gone') go(app)
        else go({ screen: 'account', id: result.entry.id, appId: (result.entry.value as Account).appId })
        return true
      } finally {
        settle(null)
      }
    })
  }

  function addField(type: FieldType) {
    const id = crypto.randomUUID()
    const field: Field = type === 'custom' ? { id, type, label: 'Custom field', value: '' } : { id, type, value: '' }
    const from = draft ?? startEditing()
    setDraft({ ...from, fields: [...from.fields, field] })
    setSheet(null)
    setNewField(id)
  }

  /** Works before Done, while it is saving, and after, even from another screen. */
  function offerUndo(text: string, change: FieldUndo) {
    const thisRound = round.current
    thisRound.offeredUndo = true
    say(text, {
      undo: async () => {
        const savedAs = await thisRound.saved
        if (savedAs) undoSaved(savedAs, change)
        else changeFields(change.apply)
      },
    })
  }

  function removeField(index: number) {
    const field = draft!.fields[index]
    changeFields((fields) => fields.filter((one) => one.id !== field.id))
    offerUndo(`${fieldLabel(field)} removed`, {
      label: fieldLabel(field),
      fieldId: field.id,
      apply: (fields) => (fields.some((one) => one.id === field.id) ? fields : fields.toSpliced(index, 0, field)),
    })
  }

  function generate(field: Field) {
    const before = field.value
    setField(field.id, { value: generatePassword() })
    if (!before) return
    offerUndo('Password replaced', {
      label: fieldLabel(field),
      fieldId: field.id,
      apply: (fields) => fields.map((one) => (one.id === field.id ? { ...one, value: before } : one)),
    })
  }

  function deleteAccount() {
    const back: Place = { ...place, draft: draft && dirty ? draft : undefined }
    if (place.isNew) {
      setDraft(null)
      go(app)
      say('Account deleted', { undo: () => reopen(back) })
    } else void remove(place.id, 'Account', app, back)
  }

  async function copy(field: Field) {
    const label = fieldLabel(field)
    const secret = isSecret(field)
    try {
      await clipboard.copy(field.value, secret)
    } catch {
      return say("Couldn't copy. Your browser didn't allow it.", { ms: 4000 })
    }
    if (secret) {
      say(`${label} copied. We'll try to clear it in 30 seconds, but that may not always work.`, { ms: 5000 })
    } else say(`${label} copied`)
  }

  const problem = (
    <SaveProblem
      // Saves what is typed now, which may be newer than what failed.
      problem={saver.problem && { ...saver.problem, retry: saver.problem.retry && save }}
      busy={saver.busy} onDiscard={saver.clear} discardLabel="Keep editing" />
  )

  if (draft === null && !saved) {
    return (
      <div className="screen page">
        <Back onClick={() => leave(() => go(app))}>{appName}</Back>
        <p>This account isn't here any more. It was deleted on another device.</p>
      </div>
    )
  }

  return (
    <div className="screen page account with-bar">
      <div className="top-bar">
        <Back disabled={saver.busy} onClick={() => tryLeave(() => go(app))}>
          {appName}
        </Back>
        <button
          className="pill wide"
          disabled={saver.busy}
          onClick={() => (draft === null ? setDraft(startEditing()) : void save())}
        >
          {saver.busy ? 'Saving…' : draft === null ? 'Edit' : 'Done'}
        </button>
      </div>
      {problem}

      {draft === null ? (
        <>
          <h1>{saved!.name}</h1>
          {saved!.fields.map((field) => (
            <ViewField
              key={field.id}
              field={field}
              shown={shown.has(field.id)}
              onToggle={() => toggle(field.id)}
              onCopy={() => void copy(field)}
            />
          ))}
          {saved!.fields.length === 0 && (
            <p>This account has no details yet. Tap Add field to choose what to save.</p>
          )}
        </>
      ) : (
        <div className="editor" inert={saver.busy}>
          <input
            className="name-input"
            aria-label="Account name"
            placeholder="Account name"
            autoComplete="off"
            value={draft.name}
            autoFocus={place.isNew && !place.draft}
            onFocus={(event) => place.isNew && draft.name === NEW_DRAFT.name && event.target.select()}
            onChange={(event) => setDraft({ ...draft, name: event.target.value })}
          />
          {draft.fields.map((field, index) => (
            <EditField
              key={field.id}
              field={field}
              focus={field.id === newField}
              shown={shown.has(field.id)}
              isFirst={index === 0}
              isLast={index === draft.fields.length - 1}
              onToggle={() => toggle(field.id)}
              onChange={(change) => setField(field.id, change)}
              onMove={(step) => changeFields((fields) => moved(fields, index, step))}
              onRemove={() => removeField(index)}
              onGenerate={() => generate(field)}
            />
          ))}
          <button className="link small danger" onClick={deleteAccount}>
            Delete account
          </button>
        </div>
      )}
      <BottomBar>
        <button className="primary" disabled={saver.busy} onClick={() => setSheet('field')}>
          Add field
        </button>
      </BottomBar>

      {sheet === 'field' && <FieldPicker onPick={addField} onClose={() => setSheet(null)} />}
      {sheet !== null && sheet !== 'field' && (
        <LeaveSheet
          text="Save them before you go back?"
          busy={saver.busy}
          onSave={() => {
            setSheet(null)
            void save().then((done) => done && sheet.action())
          }}
          discardLabel="Discard changes"
          onDiscard={() => leave(sheet.action)}
          onStay={() => setSheet(null)}
        />
      )}
    </div>
  )
}

interface ViewFieldProps {
  field: Field
  shown: boolean
  onToggle: () => void
  onCopy: () => void
}

function ViewField({ field, shown, onToggle, onCopy }: ViewFieldProps) {
  const label = fieldLabel(field)
  const secret = isSecret(field)
  const website = field.type === 'website' ? safeWebsite(field.value) : null
  return (
    <div className="view-field">
      <div>
        <div className="label">{label}</div>
        <div className="value">{!field.value ? 'Empty' : secret && !shown ? '••••••••••••' : field.value}</div>
      </div>
      {secret && field.value && (
        <button aria-label={`${shown ? 'Hide' : 'Show'} ${label}`} onClick={onToggle}>
          {shown ? 'Hide' : 'Show'}
        </button>
      )}
      {website && (
        <a href={website} target="_blank" rel="noopener noreferrer" aria-label={`Open ${label}`}>
          Open
        </a>
      )}
      {field.value && (
        <button aria-label={`Copy ${label}`} onClick={onCopy}>
          Copy
        </button>
      )}
    </div>
  )
}

interface EditFieldProps {
  field: Field
  focus: boolean
  shown: boolean
  isFirst: boolean
  isLast: boolean
  onToggle: () => void
  onChange: (change: { value: string } | { label: string }) => void
  onMove: (step: -1 | 1) => void
  onRemove: () => void
  onGenerate: () => void
}

const KEYBOARDS = { email: 'email', phone: 'tel', website: 'url' } as const

function EditField(props: EditFieldProps) {
  const { field, focus, shown, onChange } = props
  const label = fieldLabel(field)
  const id = useId()
  const isPassword = field.type === 'password'
  const secret = isSecret(field)

  useEffect(() => {
    if (!focus) return
    // Wait for the sheet to close, or it would take the focus back.
    const frame = requestAnimationFrame(() => document.getElementById(id)?.focus())
    return () => cancelAnimationFrame(frame)
  }, [focus, id])

  return (
    <div className="edit-field">
      <div className="edit-field-top">
        {field.type === 'custom' ? (
          <input
            className="label-input"
            aria-label="Field name"
            autoComplete="off"
            value={field.label}
            onChange={(event) => onChange({ label: event.target.value })}
          />
        ) : (
          <label htmlFor={id}>{label}</label>
        )}
        <MoveButton way="up" label={label} disabled={props.isFirst} onClick={() => props.onMove(-1)} />
        <MoveButton way="down" label={label} disabled={props.isLast} onClick={() => props.onMove(1)} />
        <button type="button" className="icon-button danger" aria-label={`Remove ${label}`} onClick={props.onRemove}>
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
            <path d="M4 4l10 10M14 4L4 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      {field.type === 'notes' ? (
        <textarea id={id} rows={3} autoComplete="off" value={field.value} onChange={(event) => onChange({ value: event.target.value })} />
      ) : (
        <input
          id={id}
          aria-label={field.type === 'custom' ? label : undefined}
          type={secret && !shown ? 'password' : 'text'}
          // Stops the browser filling in or offering to save these.
          autoComplete={secret ? 'new-password' : 'off'}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          inputMode={field.type in KEYBOARDS ? KEYBOARDS[field.type as keyof typeof KEYBOARDS] : undefined}
          value={field.value}
          onChange={(event) => onChange({ value: event.target.value })}
        />
      )}
      {field.type === 'website' && field.value.trim() !== '' && safeWebsite(field.value) === null && (
        <span className="hint">Start it with https:// to be able to open it from here.</span>
      )}
      {secret && (
        <div className="password-tools">
          {isPassword && (
            <button type="button" className="text-button" onClick={props.onGenerate}>
              Generate a strong password
            </button>
          )}
          <button type="button" className="text-button" aria-label={`${shown ? 'Hide' : 'Show'} ${label}`} onClick={props.onToggle}>
            {shown ? 'Hide' : 'Show'}
          </button>
        </div>
      )}
    </div>
  )
}
