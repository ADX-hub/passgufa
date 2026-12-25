import { useId, useRef, useState } from 'react'
import { findBrandIcon, TILE_COLORS } from '../../vault/icons.ts'
import { FIELD_LABELS, fieldLabel, isSecret, same, type Account, type FieldType, type Item } from '../../vault/model.ts'
import type { Conflict, ConflictChoice } from '../../vault/store.ts'
import { nextOrder } from '../../vault/tree.ts'
import { ErrorText, Sheet } from '../parts.tsx'
import { useUnsaved } from '../unsaved.ts'
import { useVault } from './context.ts'
import { useSaver } from './useSaver.ts'

const POPULAR_APPS = ['Instagram', 'Facebook', 'X', 'LinkedIn', 'YouTube', 'Gmail']

/** Adds a section, or an app when `sectionId` is given. */
export function NewItemSheet({ sectionId, onClose }: { sectionId?: string; onClose: () => void }) {
  const { vault, state, ask, go } = useVault()
  const saver = useSaver()
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  // The same ID for every try, so that a second try cannot make a duplicate.
  const id = useRef(crypto.randomUUID())
  const input = useId()
  useUnsaved(name !== '')

  async function create(typed: string) {
    setName(typed)
    const trimmed = typed.trim()
    if (!trimmed) return setError('Type a name first.')
    setError('')
    await saver.run(async () => {
      const value: Item =
        sectionId === undefined
          ? { kind: 'section', name: trimmed, order: 0, pictureId: null }
          : { kind: 'app', sectionId, name: trimmed, order: 0, pictureId: null, icon: findBrandIcon(trimmed), color: '' }
      value.order = nextOrder(state.entries, value)
      if (value.kind === 'app') value.color = TILE_COLORS[Math.abs(Math.floor(value.order)) % TILE_COLORS.length]
      const result = await vault.save({ id: id.current, base: null, value }, ask)
      if (result.status !== 'saved') return false
      onClose()
      go({ screen: sectionId === undefined ? 'section' : 'app', id: result.entry.id })
    })
  }

  return (
    <Sheet title={sectionId === undefined ? 'New section' : 'Add an app'} onClose={saver.busy ? () => {} : onClose}>
      {sectionId !== undefined && (
        <div className="choices">
          {POPULAR_APPS.map((app) => (
            <button key={app} disabled={saver.busy} onClick={() => void create(app)}>
              {app}
            </button>
          ))}
        </div>
      )}
      <form
        className="sheet-form"
        onSubmit={(event) => {
          event.preventDefault()
          void create(name)
        }}
      >
        <div className="field">
          <label htmlFor={input}>{sectionId === undefined ? 'Section name' : 'Or type any other name'}</label>
          <input
            id={input}
            autoComplete="off"
            value={name}
            disabled={saver.busy}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <ErrorText>{saver.problem?.text ?? error}</ErrorText>
        <button className="primary" disabled={saver.busy}>
          {saver.busy ? 'Saving…' : saver.problem ? 'Try again' : 'Create'}
        </button>
      </form>
    </Sheet>
  )
}

export function FieldPicker({ onPick, onClose }: { onPick: (type: FieldType) => void; onClose: () => void }) {
  return (
    <Sheet title="What do you want to add?" onClose={onClose}>
      <div className="choices">
        {(Object.keys(FIELD_LABELS) as FieldType[]).map((type) => (
          <button key={type} onClick={() => onPick(type)}>
            {FIELD_LABELS[type]}
          </button>
        ))}
      </div>
    </Sheet>
  )
}

/** Shown before leaving something that is not saved. */
export function LeaveSheet(props: {
  text: string
  busy?: boolean
  onSave?: () => void
  discardLabel: string
  onDiscard: () => void
  onStay: () => void
}) {
  return (
    <Sheet title="Your changes aren't saved" onClose={props.onStay}>
      <p>{props.text}</p>
      {props.onSave && (
        <button className="primary" disabled={props.busy} onClick={props.onSave}>
          Save changes
        </button>
      )}
      <button className="secondary danger" disabled={props.busy} onClick={props.onDiscard}>
        {props.discardLabel}
      </button>
      <button className="link" disabled={props.busy} onClick={props.onStay}>
        Keep editing
      </button>
    </Sheet>
  )
}

export function LeaveUndoSheet({ onDiscard, onStay }: { onDiscard: () => void; onStay: () => void }) {
  return (
    <LeaveSheet
      text="Something you undid isn't saved yet. Go back and tap Try again, or it will be lost."
      discardLabel="Lock without saving"
      onDiscard={onDiscard}
      onStay={onStay}
    />
  )
}

export function LeaveOrderSheet({ onDiscard, onStay }: { onDiscard: () => void; onStay: () => void }) {
  return (
    <LeaveSheet
      text="The new order isn't saved yet. Go back and tap Done to save it."
      discardLabel="Leave without saving"
      onDiscard={onDiscard}
      onStay={onStay}
    />
  )
}

const KIND_NAMES = { section: 'section', app: 'app', account: 'account' }

/** One version of an account. Passwords and custom values stay hidden unless asked for. */
function Version({ title, item, other, reveal }: { title: string; item: Item; other: Item; reveal: boolean }) {
  const lines = (account: Account) =>
    account.fields.map((field) => ({
      id: field.id,
      label: fieldLabel(field),
      value: !field.value ? 'Empty' : isSecret(field) && !reveal ? '••••••••••••' : field.value,
      field,
    }))
  const otherFields = other.kind === 'account' ? other.fields : []
  return (
    <section className="version" aria-label={title}>
      <h3>{title}</h3>
      <strong className={item.name === other.name ? '' : 'different'}>{item.name}</strong>
      {item.kind === 'account' &&
        lines(item).map(({ id, label, value, field }) => {
          const different = !same(field, otherFields.find((one) => one.id === id))
          return (
            <div key={id} className={different ? 'different' : ''}>
              <span>
                {label}
                {different && ' (different)'}
              </span>
              {value}
            </div>
          )
        })}
      {item.kind === 'account' && item.fields.length === 0 && <div>No details</div>}
      {item.kind !== 'account' && other.kind !== 'account' && item.pictureId !== other.pictureId && (
        <div className="different">{item.pictureId ? 'Has a different picture' : 'Has no picture'}</div>
      )}
    </section>
  )
}

export function ConflictSheet({ conflict, onChoose }: { conflict: Conflict; onChoose: (choice: ConflictChoice) => void }) {
  const { kind, mine, theirs } = conflict
  const [reveal, setReveal] = useState(false)
  const name = KIND_NAMES[mine.kind]
  const hasSecret = [mine, theirs].some((item) => item?.kind === 'account' && item.fields.some((field) => isSecret(field) && field.value))
  useUnsaved(true)

  if (theirs === null) {
    return (
      <Sheet title={kind === 'deleted' ? `This ${name} was deleted` : `This ${name} can't be opened`} onClose={() => onChoose('cancel')}>
        <p>
          {kind === 'deleted'
            ? `It was deleted on another device while you were editing it here. You can save your version as a new ${name}${mine.kind === 'account' ? '' : ', but it will be empty'}.`
            : `It was changed on another device, and this app can't open the new version. Saving yours as a new ${name} leaves the other one untouched.`}
        </p>
        <button className="primary" onClick={() => onChoose('mine')}>
          Save mine as new
        </button>
        <button className="secondary danger" onClick={() => onChoose('theirs')}>
          Discard my changes
        </button>
        <button className="link" onClick={() => onChoose('cancel')}>
          Keep editing
        </button>
      </Sheet>
    )
  }
  return (
    <Sheet title={`This ${name} was changed twice`} onClose={() => onChoose('cancel')}>
      <p>It was changed on another device while you were editing it here. Choose which version to keep. The other one will be lost.</p>
      <div className="versions">
        <Version title="Yours, on this device" item={mine} other={theirs} reveal={reveal} />
        <Version title="From the other device" item={theirs} other={mine} reveal={reveal} />
      </div>
      {hasSecret && (
        <button className="link" onClick={() => setReveal(!reveal)}>
          {reveal ? 'Hide them again' : 'Show hidden values'}
        </button>
      )}
      <button className="primary" onClick={() => onChoose('mine')}>
        Keep mine
      </button>
      <button className="secondary" onClick={() => onChoose('theirs')}>
        Keep the other one
      </button>
      <button className="link" onClick={() => onChoose('cancel')}>
        Keep editing
      </button>
    </Sheet>
  )
}
