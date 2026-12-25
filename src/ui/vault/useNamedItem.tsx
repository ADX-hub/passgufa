import { useRef, useState, type ChangeEvent } from 'react'
import type { App, Item, Picture, Section } from '../../vault/model.ts'
import { preparePicture } from '../../vault/pictures.ts'
import type { Entry } from '../../vault/tree.ts'
import { useUnsaved } from '../unsaved.ts'
import { useVault } from './context.ts'
import { SaveProblem } from './SaveProblem.tsx'
import { useSaver } from './useSaver.ts'

// Editing a section or app in place.

type Named = Section | App
/** Saves a change made to `base`. Resolves to what is now current, or null if not saved. */
type SaveNamed = (base: Entry<Named>, value: Named, picture?: { id: string; value: Picture }) => Promise<Entry<Item> | 'gone' | null>

function useSaveNamed(id: string): SaveNamed {
  const { vault, ask } = useVault()
  return async (base, value, picture) => {
    const result = await vault.save({ id, base, value, picture }, ask)
    if (result.status === 'cancelled') return null
    return result.status === 'gone' ? 'gone' : result.entry
  }
}

/**
 * A name that is edited in place and saved on leaving the box. If saving fails
 * the typing stays, and `flush` resolves to false so the screen is not left.
 */
export function useNameEditor(
  entry: Entry<Named>,
  withName: (value: Named, name: string) => Named,
  onMoved: (entry: Entry<Item> | 'gone') => void,
) {
  const { say } = useVault()
  const save = useSaveNamed(entry.id)
  const saver = useSaver()
  const [draft, setDraft] = useState<string | null>(null)
  const base = useRef(entry)
  const pending = useRef<Promise<boolean> | null>(null)
  const dirty = draft !== null && draft !== entry.value.name
  useUnsaved(dirty)

  function flush(): Promise<boolean> {
    if (pending.current) return pending.current
    if (!dirty) {
      setDraft(null)
      return Promise.resolve(true)
    }
    const name = draft.trim()
    if (!name) {
      setDraft(null)
      say('A name is needed, so the old one was kept')
      return Promise.resolve(true)
    }
    pending.current = saver
      .run(async () => {
        const saved = await save(base.current, withName(base.current.value, name))
        if (saved === null) return false
        setDraft((now) => (now === draft ? null : now))
        if (saved === 'gone' || saved.id !== entry.id) onMoved(saved)
        else base.current = saved as Entry<Named>
        return true
      })
      .finally(() => (pending.current = null))
    return pending.current
  }

  return {
    value: draft ?? entry.value.name,
    flush,
    change(text: string) {
      if (draft === null) base.current = entry
      setDraft(text)
    },
    problem: (
      <SaveProblem
        // Saves what is typed now, which may be newer than what failed.
        problem={saver.problem && { ...saver.problem, retry: saver.problem.retry && flush }}
        busy={saver.busy}
        discardLabel="Undo my change"
        onDiscard={() => {
          setDraft(null)
          saver.clear()
        }}
      />
    ),
  }
}

/** Choosing, changing and removing the picture of a section or app. */
export function usePictureEditor(
  entry: Entry<Named>,
  labels: { add: string; change: string; input: string },
  onMoved: (entry: Entry<Item> | 'gone') => void,
) {
  const save = useSaveNamed(entry.id)
  const saver = useSaver()
  const pending = useRef<Promise<boolean> | null>(null)
  // A chosen picture that could not be saved counts as unsaved work.
  useUnsaved(saver.busy || saver.problem?.retry !== undefined)

  function start(value: () => Promise<[Named, { id: string; value: Picture }?]>) {
    pending.current = saver
      .run(async () => {
        const saved = await save(entry, ...(await value()))
        if (saved === null) return false
        if (saved === 'gone' || saved.id !== entry.id) onMoved(saved)
        return true
      })
      .finally(() => (pending.current = null))
  }

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    // Lets the same file be chosen again after a problem.
    event.target.value = ''
    if (!file) return
    const id = crypto.randomUUID()
    let picture: Picture | undefined
    start(async () => {
      picture ??= await preparePicture(file)
      return [{ ...entry.value, pictureId: id }, { id, value: picture }]
    })
  }

  return {
    /** Waits for a save in progress. False if there is a problem to deal with. */
    settle: async () => (pending.current ? await pending.current : saver.problem?.retry === undefined),
    buttons: (
      <>
        <div className="picture-buttons">
          <label className={saver.busy ? 'text-button busy' : 'text-button'}>
            {saver.busy ? 'Saving…' : entry.value.pictureId ? labels.change : labels.add}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              aria-label={labels.input}
              disabled={saver.busy}
              onChange={choose}
            />
          </label>
          {entry.value.pictureId && (
            <button
              className="text-button"
              disabled={saver.busy}
              onClick={() => start(async () => [{ ...entry.value, pictureId: null }])}
            >
              Remove picture
            </button>
          )}
        </div>
        <SaveProblem problem={saver.problem} busy={saver.busy} onDiscard={saver.clear} />
      </>
    ),
  }
}
