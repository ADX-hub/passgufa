import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { same, type Account } from '../../vault/model.ts'
import type { AskUser, Conflict, ConflictChoice, Vault } from '../../vault/store.ts'
import { treeOf, type Entry } from '../../vault/tree.ts'
import { UserError } from '../../vault/userError.ts'
import { hasUnsaved, useUnsaved } from '../unsaved.ts'
import { useKeyboardStart } from '../useWide.ts'
import { AccountScreen } from './AccountScreen.tsx'
import { AppScreen } from './AppScreen.tsx'
import { VaultContext, type Editor, type LeaveGuard, type Place, type VaultTools } from './context.ts'
import { HomeScreen } from './HomeScreen.tsx'
import { SectionScreen } from './SectionScreen.tsx'
import { ConflictSheet, LeaveUndoSheet } from './sheets.tsx'
import { SideMenu } from './SideMenu.tsx'
import { SaveProblem } from './SaveProblem.tsx'
import { useSaver } from './useSaver.ts'

const LEVELS = { home: 0, section: 1, app: 2, account: 3 }
const HOME: Place = { screen: 'home' }

interface Props {
  vault: Vault
  /** True while another screen, such as Settings, is shown instead. */
  hidden: boolean
  /** Shows the sections at the side, on wide screens. */
  menu: boolean
  say: VaultTools['say']
  hush: VaultTools['hush']
  /** Leaves Settings. */
  onShow: () => void
  /** Both left out in the demo. */
  onSettings?: () => void
  onLock?: () => void
}

export function VaultApp({ vault, hidden, menu, say, hush, onShow, onSettings, onLock: lockNow }: Props) {
  const state = useSyncExternalStore(vault.subscribe, vault.getState)
  /** The screens on the way here, in memory only. The last one is shown. */
  const [trail, setTrail] = useState<Place[]>([HOME])
  const editorRef = useRef<Editor | null>(null)
  const guardRef = useRef<LeaveGuard | null>(null)
  const [askingUndo, setAskingUndo] = useState(false)
  const [query, setQuery] = useState('')
  const [question, setQuestion] = useState<{ conflict: Conflict; answer: (choice: ConflictChoice) => void } | null>(null)
  const { run, problem, busy, clear } = useSaver()
  // Separate, so that nothing else can hide an undo that failed.
  const undoing = useSaver()
  useUnsaved(undoing.problem?.retry !== undefined, 'undo')
  const tree = treeOf(state.entries)

  // A section or app can be gone, for example if another device deleted it.
  const path = trail.filter(({ screen, ...rest }) => {
    if (screen === 'home' || screen === 'account') return true
    const { id } = rest as { id: string }
    return tree.sections.some(({ entry, apps }) =>
      screen === 'section' ? entry.id === id : apps.some((app) => app.entry.id === id),
    )
  })
  const place = path.at(-1)!
  const previous = path.at(-2) ?? HOME
  const depth = path.length - 1
  const start = useKeyboardStart(`${hidden} ${JSON.stringify(place)}`)

  const onLock = lockNow && (() => (hasUnsaved('undo') ? setAskingUndo(true) : lockNow()))
  /** For the menu, which can be used from any screen. */
  function leaveTo(action: () => void) {
    if (!hidden) return guardRef.current ? guardRef.current(action) : action()
    if (hasUnsaved('edit')) return say('Wait until this has finished', { ms: 3000 })
    onShow()
    action()
  }

  useEffect(() => {
    if (!vault.getState().ready) void run(vault.load)
    // Only when the vault is first opened.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [vault])

  const ask: AskUser = useCallback(
    (conflict) =>
      new Promise((resolve) =>
        setQuestion({
          conflict,
          answer: (choice) => {
            setQuestion(null)
            resolve(choice)
          },
        }),
      ),
    [],
  )

  const go = useCallback((next: Place) => {
    // Screens at the same level or deeper are left behind.
    setTrail((now) => [...now.filter(({ screen }) => LEVELS[screen] < LEVELS[next.screen]), next])
    window.scrollTo(0, 0)
  }, [])

  const tools = useMemo((): VaultTools => {
    /** Returns to a screen after an undo, unless that would lose typing. */
    function returnTo(back: Place, restored: string) {
      if (!hasUnsaved('edit')) return go(back)
      if (back.screen === 'account' && back.draft) {
        const text = `${restored}Save what you're editing now, then tap Try again to bring back your unsaved changes.`
        throw new UserError(text, true)
      }
    }

    async function remove(id: string, label: string, next: Place, back: Place) {
      await run(async () => {
        const deleted = await vault.remove(id)
        go(next)
        // A second tap found nothing left, so the first one's Undo must stay.
        if (deleted.length === 0) return
        say(`${label} deleted`, {
          undo: () =>
            void undoing.run(async () => {
              await vault.restore(deleted)
              returnTo(back, `${label} restored. `)
              say(`${label} restored`)
            }, "Couldn't undo, because something changed on another device."),
        })
      }, 'Something in here was changed on another device, so nothing was deleted. Check it, then delete it again.')
    }

    const undoSaved: VaultTools['undoSaved'] = (savedAs, change) =>
      void undoing.run(async () => {
        const fieldOf = (entry: Entry<Account>) => entry.value.fields.find((field) => field.id === change.fieldId)
        const current = vault.getState().entries.get(savedAs.id) as Entry<Account> | undefined
        if (!current) throw new UserError("Couldn't undo, because this account has been deleted.")
        const replaced = fieldOf(current)
        if (!same(replaced ?? null, fieldOf(savedAs) ?? null)) {
          throw new UserError(`Couldn't undo, because ${change.label} has been changed again since.`)
        }
        const value = { ...current.value, fields: change.apply(current.value.fields) }
        const result = await vault.save({ id: current.id, base: current, value }, ask)
        if (result.status === 'cancelled') throw new UserError("The undo isn't saved yet.", true)
        if (result.status === 'gone') return
        const entry = result.entry as Entry<Account>
        if (editorRef.current?.id === savedAs.id) {
          if (entry.id === savedAs.id) editorRef.current.onUndone(entry, change, replaced)
          else if (!hasUnsaved('edit')) go({ screen: 'account', id: entry.id, appId: entry.value.appId })
        }
        if (result.status === 'saved') say(`${change.label} restored`)
      })

    const reopen = (back: Place) => void undoing.run(async () => returnTo(back, ''))

    return { vault, state, tree, ask, go, previous, depth, say, hush, remove, reopen, undoSaved, editorRef, guardRef }
    // The savers keep no old values, so new copies of them change nothing here.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [vault, state, tree, ask, go, previous, depth, say, hush])

  function renderPlace() {
    const home = (
      <HomeScreen query={query} onQuery={setQuery} onSettings={onSettings} onLock={onLock} />
    )
    const apps = tree.sections.flatMap((section) => section.apps.map((app) => ({ app, section })))
    if (place.screen === 'section') {
      const node = tree.sections.find((section) => section.entry.id === place.id)
      return node ? <SectionScreen key={place.id} node={node} /> : home
    }
    if (place.screen === 'app') {
      const found = apps.find(({ app }) => app.entry.id === place.id)
      return found ? <AppScreen key={place.id} node={found.app} sectionName={found.section.entry.value.name} /> : home
    }
    if (place.screen === 'account') {
      const entry = state.entries.get(place.id) as Entry<Account> | undefined
      const app = apps.find((one) => one.app.entry.id === place.appId)?.app.entry.value
      return <AccountScreen key={place.id} place={place} entry={entry} appName={app?.name ?? 'All sections'} />
    }
    return home
  }

  if (!state.ready) {
    return (
      <>
      {menu && <div className="side-menu" />}
      <div className="screen home" hidden={hidden}>
        <div className="top-bar">
          <h1>My passwords</h1>
          {onLock && (
            <button className="pill" onClick={onLock}>
              Lock
            </button>
          )}
        </div>
        {problem ? (
          <>
            <p role="alert">{problem.text}</p>
            <button className="secondary" onClick={() => void problem.retry?.()}>
              Try again
            </button>
          </>
        ) : (
          <p role="status">Opening your vault…</p>
        )}
      </div>
      </>
    )
  }

  return (
    <VaultContext value={tools}>
      {menu && (
        <SideMenu
          tree={tree}
          place={hidden ? null : place}
          onSkip={() => document.getElementById(hidden ? 'settings' : 'vault')?.focus()}
          onOpen={(next) => leaveTo(() => go(next))}
          onSettings={
            onSettings &&
            (() =>
              leaveTo(() => {
                go(HOME)
                onSettings()
              }))
          }
          onLock={onLock && (() => leaveTo(onLock))}
        />
      )}
      <div className="floating">
        <SaveProblem problem={undoing.problem} busy={undoing.busy} onDiscard={undoing.clear} />
        <SaveProblem problem={problem} busy={busy} onDiscard={clear} />
      </div>
      <div ref={start} id="vault" className="content" tabIndex={-1} hidden={hidden}>
        {renderPlace()}
      </div>
      {askingUndo && lockNow && <LeaveUndoSheet onDiscard={lockNow} onStay={() => setAskingUndo(false)} />}
      {question && <ConflictSheet conflict={question.conflict} onChoose={question.answer} />}
    </VaultContext>
  )
}
