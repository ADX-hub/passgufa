import { MAX_CIPHERTEXT_CHARACTERS, MAX_SAVES, type VaultChange, type VaultPage } from '../../shared/api.ts'
import { RequestError } from '../account/requestError.ts'
import { decryptItem, encryptItem } from '../crypto/vault.ts'
import { merge, readVaultValue, same, type App, type Item, type Picture, type Section, type VaultValue } from './model.ts'
import { newOrders, nextOrder, siblingsOf, treeOf, withContents, type Entries, type Entry } from './tree.ts'

/** The two requests the vault needs. Everything passed here is encrypted. */
export interface VaultServer {
  page(after: string | null): Promise<VaultPage>
  change(changes: VaultChange[]): Promise<unknown>
}

export interface VaultState {
  ready: boolean
  entries: Entries
  /** Items that could not be opened, by ID. They are never changed or deleted. */
  unreadable: ReadonlyMap<string, { revision: number }>
}

export interface Conflict {
  /** `unreadable`: the other version exists, but this app cannot open it. */
  kind: 'changed' | 'deleted' | 'unreadable'
  mine: Item
  theirs: Item | null
}

export type ConflictChoice = 'mine' | 'theirs' | 'cancel'
export type AskUser = (conflict: Conflict) => Promise<ConflictChoice>

export interface SaveRequest {
  id: string
  /** The item as it was when editing began, or null for a new one. */
  base: Entry<Item> | null
  value: Item
  /** A new picture to save together with the item. `value.pictureId` must name it. */
  picture?: { id: string; value: Picture }
}

export type SaveResult =
  | { status: 'saved' | 'theirs'; entry: Entry<Item> }
  /** The user accepted that it was deleted on another device. */
  | { status: 'gone' }
  | { status: 'cancelled' }

export class TooLargeError extends Error {
  constructor() {
    super('Too large to save')
    this.name = 'TooLargeError'
  }
}

type Change = { op: 'create' | 'update'; id: string; value: VaultValue } | { op: 'delete' | 'restore'; entry: Entry }

interface PartSize {
  items: number
  /** Of encrypted text, which pictures have most of. */
  characters: number
}

const NORMAL_PART: PartSize = { items: MAX_SAVES, characters: 1_500_000 }
/**
 * For imports. The server's free plan allows 10 ms of work per request, and the
 * work grows with both of these. 200 items at once usually took more than that.
 */
export const IMPORT_PART: PartSize = { items: 50, characters: 300_000 }
const MAX_ATTEMPTS = 5

export type Vault = ReturnType<typeof createVault>

/** Holds the decrypted vault, in memory only, until `close` is called. */
export function createVault(userId: string, key: CryptoKey, server: VaultServer) {
  let vaultKey: CryptoKey | null = key
  let state: VaultState = { ready: false, entries: new Map(), unreadable: new Map() }
  const listeners = new Set<() => void>()
  /** Sections and apps seen so far, to rebuild one that an unsaved edit needs. */
  const seenParents = new Map<string, Section | App>()
  /** What was sent when the connection dropped, as it may have been saved. */
  const unconfirmed = new Map<string, VaultValue>()

  function openKey(): CryptoKey {
    if (vaultKey === null) throw new Error('Locked')
    return vaultKey
  }

  function publish(next: VaultState): void {
    openKey()
    state = next
    for (const { id, value } of next.entries.values()) {
      if (value.kind === 'section' || value.kind === 'app') seenParents.set(id, value)
    }
    for (const listener of listeners) listener()
  }

  // One job at a time, so two quick edits cannot clash with each other.
  let last: Promise<unknown> = Promise.resolve()
  function queue<T>(job: () => Promise<T>): Promise<T> {
    const result = last.then(job)
    last = result.catch(() => {})
    return result
  }

  async function load(): Promise<void> {
    const entries = new Map<string, Entry>()
    const unreadable = new Map<string, { revision: number }>()
    let after: string | null = null
    do {
      const page: VaultPage = await server.page(after)
      await Promise.all(
        page.items.map(async ({ id, revision, sealed }) => {
          const value = await decryptItem(openKey(), { userId, itemId: id }, sealed).then(readVaultValue, () => null)
          if (value === null) unreadable.set(id, { revision })
          else entries.set(id, { id, revision, value })
        }),
      )
      after = page.next
    } while (after !== null)
    publish({ ready: true, entries, unreadable })
  }

  async function seal(change: Change): Promise<VaultChange> {
    if ('entry' in change) return { op: change.op, id: change.entry.id, revision: change.entry.revision }
    const { op, id, value } = change
    const sealed = await encryptItem(openKey(), { userId, itemId: id }, value)
    if (sealed.ciphertext.length > MAX_CIPHERTEXT_CHARACTERS) throw new TooLargeError()
    if (op === 'create') return { op, id, sealed }
    return { op, id, revision: state.entries.get(id)!.revision, sealed }
  }

  /** Saves all of these or none, then updates the copy in memory. */
  async function commit(changes: Change[], sealed?: VaultChange[]): Promise<void> {
    const ready = sealed ?? (await Promise.all(changes.map(seal)))
    openKey()
    try {
      await server.change(ready)
    } catch (error) {
      // No answer, or a broken one: the change may still have been saved.
      if (error instanceof RequestError && (error.code === 'offline' || error.code === 'server_error')) {
        for (const change of changes) if ('value' in change) unconfirmed.set(change.id, change.value)
      }
      throw error
    }
    const entries = new Map(state.entries)
    for (const change of changes) {
      if ('entry' in change) {
        const { op, entry } = change
        if (op === 'delete') entries.delete(entry.id)
        else entries.set(entry.id, { ...entry, revision: entry.revision + 1 })
      } else {
        unconfirmed.delete(change.id)
        const revision = change.op === 'create' ? 1 : entries.get(change.id)!.revision + 1
        entries.set(change.id, { id: change.id, revision, value: change.value })
      }
    }
    publish({ ...state, entries })
  }

  /** For long lists. Each request is all-or-nothing, but the whole is not. */
  async function commitInParts(changes: Change[], part = NORMAL_PART): Promise<void> {
    const sealed = await Promise.all(changes.map(seal))
    let start = 0
    while (start < changes.length) {
      let end = start
      let size = 0
      while (end < changes.length && end - start < part.items) {
        const change = sealed[end]
        size += 'sealed' in change ? change.sealed.ciphertext.length : 0
        if (end > start && size > part.characters) break
        end++
      }
      await commit(changes.slice(start, end), sealed.slice(start, end))
      start = end
    }
  }

  const isConflict = (error: unknown) => error instanceof RequestError && error.code === 'conflict'

  /** Makes missing parents again, for keeping an edit whose app was deleted. */
  function rebuild(value: Item): { value: Item; parents: Change[] } {
    const parents: Change[] = []
    const remake = (id: string): string => {
      if (state.entries.has(id)) return id
      const seen = seenParents.get(id)
      if (!seen) return id
      const parent: Section | App = { ...seen, pictureId: null }
      if (parent.kind === 'app') parent.sectionId = remake(parent.sectionId)
      const newId = crypto.randomUUID()
      parents.push({ op: 'create', id: newId, value: { ...parent, order: nextOrder(state.entries, parent) } })
      return newId
    }
    if (value.kind === 'account') return { value: { ...value, appId: remake(value.appId) }, parents }
    if (value.kind === 'app') return { value: { ...value, sectionId: remake(value.sectionId) }, parents }
    return { value, parents }
  }

  async function saveNow({ id, base, value, picture }: SaveRequest, ask: AskUser): Promise<SaveResult> {
    let parents: Change[] = []
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const { entries, unreadable } = state
      const current = entries.get(id) as Entry<Item> | undefined

      if (current && unconfirmed.has(id) && same(unconfirmed.get(id), current.value)) {
        // The earlier try did get through, so nobody else changed anything.
        base = current
      }
      if (current && base?.revision !== current.revision) {
        const merged = base && merge(base.value, value, current.value)
        if (merged) value = merged
        else if (!same(value, current.value)) {
          const choice = await ask({ kind: 'changed', mine: value, theirs: current.value })
          if (choice === 'cancel') return { status: 'cancelled' }
          if (choice === 'theirs') return { status: 'theirs', entry: current }
          // Keep what the user changed, plus anything else the other device changed.
          if (base) value = merge(base.value, value, current.value, 'prefer mine') ?? value
        }
        base = current
      } else if (!current && base) {
        const kind = unreadable.has(id) ? 'unreadable' : 'deleted'
        const choice = await ask({ kind, mine: value, theirs: null })
        if (choice === 'cancel') return { status: 'cancelled' }
        if (choice === 'theirs') return { status: 'gone' }
        ;({ value, parents } = rebuild(value))
        // A new ID leaves whatever is on the server untouched.
        id = crypto.randomUUID()
        base = null
      }

      if (current && same(value, current.value) && (!picture || entries.has(picture.id))) {
        return { status: 'saved', entry: current }
      }

      if ('pictureId' in value && value.pictureId !== null && !base && value.pictureId !== picture?.id) {
        value = { ...value, pictureId: null }
      }
      const changes: Change[] = [...parents, { op: base ? 'update' : 'create', id, value }]
      if (picture) changes.push({ op: 'create', ...picture })
      const oldPicture = base && 'pictureId' in base.value ? base.value.pictureId : null
      if (oldPicture !== null && 'pictureId' in value && value.pictureId !== oldPicture && entries.has(oldPicture)) {
        changes.push({ op: 'delete', entry: entries.get(oldPicture)! })
      }

      try {
        await commit(changes)
        return { status: 'saved', entry: state.entries.get(id) as Entry<Item> }
      } catch (error) {
        if (!isConflict(error)) throw error
        await load()
        // This ID was used and deleted before, so a new item needs another.
        if (!base && !state.entries.has(id)) id = crypto.randomUUID()
      }
    }
    throw new RequestError('conflict')
  }

  return {
    getState: () => state,

    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    load: () => queue(load),

    /** Asks the user before replacing anything that changed elsewhere. */
    save: (request: SaveRequest, ask: AskUser) => queue(() => saveNow(request, ask)),

    /** Deletes an item with everything in it. Pass the result to `restore` to undo. */
    remove: (id: string) =>
      queue(async (): Promise<Entry[]> => {
        const deleted = withContents(state.entries, id)
        if (deleted.length === 0) return []
        try {
          await commit(deleted.map((entry) => ({ op: 'delete', entry })))
        } catch (error) {
          if (!isConflict(error)) throw error
          await load()
          // If all of it is already gone, an earlier try got through after all.
          if (deleted.some((entry) => state.entries.has(entry.id) || state.unreadable.has(entry.id))) throw error
        }
        return deleted.map((entry) => ({ ...entry, revision: entry.revision + 1 }))
      }),

    restore: (deleted: Entry[]) =>
      queue(async () => {
        if (deleted.length === 0) return
        try {
          await commit(deleted.map((entry) => ({ op: 'restore', entry })))
        } catch (error) {
          if (!isConflict(error)) throw error
          await load()
          if (!deleted.every((entry) => state.entries.has(entry.id))) throw error
        }
      }),

    /** Puts one list in this order. IDs that no longer exist are skipped. */
    reorder: (ids: string[]) =>
      queue(async () => {
        const first = ids.map((id) => state.entries.get(id)).find((entry) => entry !== undefined) as Entry<Item> | undefined
        if (!first) return
        const siblings = siblingsOf(state.entries, first.value)
        const place = new Map(ids.map((id, index) => [id, index]))
        const wanted = siblings.toSorted(
          (a, b) => (place.get(a.id) ?? ids.length) - (place.get(b.id) ?? ids.length),
        )
        const orders = newOrders(wanted.map((entry) => ({ id: entry.id, order: entry.value.order })))
        const changes = [...orders].map(([id, order]): Change => {
          return { op: 'update', id, value: { ...(state.entries.get(id)!.value as Item), order } }
        })
        try {
          await commitInParts(changes)
        } catch (error) {
          if (isConflict(error)) await load()
          throw error
        }
      }),

    /**
     * Adds new items and never touches existing ones. After a failure it can be
     * called again with the same items, and adds only the ones still missing.
     */
    add: (items: { id: string; value: VaultValue }[]) =>
      queue(async () => {
        for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
          const missing = items.filter(({ id }) => !state.entries.has(id))
          if (missing.length === 0) return
          try {
            return await commitInParts(missing.map((item): Change => ({ op: 'create', ...item })), IMPORT_PART)
          } catch (error) {
            // An earlier try may have got through although its answer was lost.
            if (!isConflict(error)) throw error
            await load()
          }
        }
        throw new RequestError('conflict')
      }),

    /** Moves items that lost their section or app into a new one. */
    gatherLost: () =>
      queue(async () => {
        const { lostApps, lostAccounts } = treeOf(state.entries)
        if (lostApps.length + lostAccounts.length === 0) return
        const section: Section = { kind: 'section', name: 'Recovered items', order: 0, pictureId: null }
        section.order = nextOrder(state.entries, section)
        const sectionId = crypto.randomUUID()
        const changes: Change[] = [{ op: 'create', id: sectionId, value: section }]
        for (const { entry } of lostApps) changes.push({ op: 'update', id: entry.id, value: { ...entry.value, sectionId } })
        if (lostAccounts.length > 0) {
          const appId = crypto.randomUUID()
          const order = Math.max(0, ...lostApps.map(({ entry }) => entry.value.order + 1))
          const app: App = { kind: 'app', sectionId, name: 'Recovered accounts', order, pictureId: null, icon: null, color: '#3F6135' }
          // Next to the section, so that no part leaves an account without an app.
          changes.splice(1, 0, { op: 'create', id: appId, value: app })
          for (const entry of lostAccounts) changes.push({ op: 'update', id: entry.id, value: { ...entry.value, appId } })
        }
        try {
          await commitInParts(changes)
        } catch (error) {
          if (isConflict(error)) await load()
          throw error
        }
      }),

    /** Drops the key and everything decrypted. Work in progress stops. */
    close(): void {
      vaultKey = null
      state = { ready: false, entries: new Map(), unreadable: new Map() }
      seenParents.clear()
      unconfirmed.clear()
      listeners.clear()
    },
  }
}
