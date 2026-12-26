import { createContext, use, useEffect, type RefObject } from 'react'
import type { Account, Field } from '../../vault/model.ts'
import type { AskUser, Vault, VaultState } from '../../vault/store.ts'
import type { Entry, Tree } from '../../vault/tree.ts'

export interface Draft {
  name: string
  fields: Field[]
}

export type Place =
  | { screen: 'home' }
  | { screen: 'section'; id: string }
  | { screen: 'app'; id: string }
  /** `isNew` accounts exist only on this screen until they are saved. */
  | { screen: 'account'; id: string; appId: string; isNew?: boolean; draft?: Draft }

/** How to undo one change to an account's fields. */
export interface FieldUndo {
  label: string
  /** What was changed. Used to notice a newer change, which must not be lost. */
  fieldId: string
  apply: (fields: Field[]) => Field[]
}

export interface Editor {
  id: string
  /** Called after an undo was saved, with the account as it is now. */
  onUndone: (entry: Entry<Account>, change: FieldUndo, replaced: Field | undefined) => void
}

export interface VaultTools {
  vault: Vault
  state: VaultState
  tree: Tree
  ask: AskUser
  /** Opens a screen, or returns to it if it is one of those behind this one. */
  go: (place: Place) => void
  /** Where the Back button leads, and how many screens are behind this one. */
  previous: Place
  depth: number
  say: (text: string, options?: { undo?: () => void; ms?: number }) => void
  /** Takes away the message, and its Undo. */
  hush: () => void
  /** Deletes with an Undo message, then moves to `next`. Undo returns to `back`. */
  remove: (id: string, label: string, next: Place, back: Place) => Promise<void>
  /** Undoes the deletion of an account that was never saved. */
  reopen: (back: Place) => void
  /** Undoes a change to a field after it was saved, and saves that. */
  undoSaved: (savedAs: Entry<Account>, change: FieldUndo) => void
  /** The account being edited now, if any, so that an undo reaches it too. */
  editorRef: RefObject<Editor | null>
  /** How the screen shown now wants to be left. */
  guardRef: RefObject<LeaveGuard | null>
}

/** Asks about, or saves, unsaved changes first. Then leaves, unless the user stays. */
export type LeaveGuard = (leave: () => void) => void

export const VaultContext = createContext<VaultTools | null>(null)

export function useVault(): VaultTools {
  return use(VaultContext)!
}

/** Makes the side menu treat this screen's unsaved changes as its own buttons do. */
export function useLeaveGuard(guard: LeaveGuard): void {
  const { guardRef } = useVault()
  useEffect(() => {
    guardRef.current = guard
    return () => {
      if (guardRef.current === guard) guardRef.current = null
    }
  })
}
