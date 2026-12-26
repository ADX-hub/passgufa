import { MAX_ITEMS } from '../../shared/api.ts'
import { hasExactly, readVaultValue, type App, type Section, type VaultValue } from './model.ts'
import { nextOrder, treeOf, type AppNode, type Entries, type Entry } from './tree.ts'

// What goes into an export file, and how it becomes new items in a vault.

export interface TransferItem {
  id: string
  value: VaultValue
}

/**
 * Everything that can be opened, each parent before what is in it. Items that
 * lost their section or app get a new one here, so that none are left out.
 */
export function itemsToExport(entries: Entries): TransferItem[] {
  const tree = treeOf(entries)
  const items: TransferItem[] = []

  function add({ id, value }: Entry<Section | App>, changes: Partial<App> = {}): void {
    const picture = value.pictureId === null ? undefined : entries.get(value.pictureId)
    const found = picture?.value.kind === 'picture'
    items.push({ id, value: { ...value, ...changes, pictureId: found ? value.pictureId : null } as Section | App })
    if (found) items.push({ id: picture.id, value: picture.value })
  }
  function addApp({ entry, accounts }: AppNode, changes?: Partial<App>): void {
    add(entry, changes)
    for (const { id, value } of accounts) items.push({ id, value })
  }

  for (const { entry, apps } of tree.sections) {
    add(entry)
    for (const app of apps) addApp(app)
  }
  if (tree.lostApps.length + tree.lostAccounts.length > 0) {
    const sectionId = crypto.randomUUID()
    const section: Section = { kind: 'section', name: 'Recovered items', order: 0, pictureId: null }
    items.push({ id: sectionId, value: { ...section, order: nextOrder(entries, section) } })
    for (const app of tree.lostApps) addApp(app, { sectionId })
    if (tree.lostAccounts.length > 0) {
      const appId = crypto.randomUUID()
      const order = Math.max(0, ...tree.lostApps.map(({ entry }) => entry.value.order + 1))
      const value: App = { kind: 'app', sectionId, name: 'Recovered accounts', order, pictureId: null, icon: null, color: '#3F6135' }
      items.push({ id: appId, value })
      for (const { id, value } of tree.lostAccounts) items.push({ id, value: { ...value, appId } })
    }
  }
  return items
}

/** Checks a whole decrypted file. Returns null if any part is not as expected. */
export function readItems(data: unknown): TransferItem[] | null {
  if (!hasExactly(data, { items: Array.isArray })) return null
  const list = (data as { items: unknown[] }).items
  if (list.length > MAX_ITEMS) return null
  const items = new Map<string, VaultValue>()
  for (const one of list) {
    if (!hasExactly(one, { id: (id) => typeof id === 'string' && id !== '', value: () => true })) return null
    const { id, value } = one as { id: string; value: unknown }
    const checked = readVaultValue(value)
    if (checked === null || items.has(id)) return null
    items.set(id, checked)
  }

  const unusedPictures = new Set([...items].filter(([, value]) => value.kind === 'picture').map(([id]) => id))
  for (const value of items.values()) {
    if (value.kind === 'app' && items.get(value.sectionId)?.kind !== 'section') return null
    if (value.kind === 'account' && items.get(value.appId)?.kind !== 'app') return null
    if ('pictureId' in value && value.pictureId !== null && !unusedPictures.delete(value.pictureId)) return null
  }
  return unusedPictures.size === 0 ? [...items].map(([id, value]) => ({ id, value })) : null
}

/**
 * Gives every item a new ID, so that nothing already in the vault can be
 * touched. The sections go after the ones already there.
 */
export function asNewItems(items: TransferItem[], entries: Entries): TransferItem[] {
  const ids = new Map(items.map(({ id }) => [id, crypto.randomUUID() as string]))
  const newId = (id: string) => ids.get(id)!
  const sections = items
    .filter((item): item is { id: string; value: Section } => item.value.kind === 'section')
    .toSorted((a, b) => a.value.order - b.value.order)
    .map(({ id }) => id)
  const first = sections.length > 0 ? nextOrder(entries, { kind: 'section', name: '', order: 0, pictureId: null }) : 0

  return items.map(({ id, value }) => {
    const copy: VaultValue = { ...value }
    if (copy.kind === 'section') copy.order = first + sections.indexOf(id)
    if (copy.kind === 'app') copy.sectionId = newId(copy.sectionId)
    if (copy.kind === 'account') copy.appId = newId(copy.appId)
    if ('pictureId' in copy && copy.pictureId !== null) copy.pictureId = newId(copy.pictureId)
    return { id: newId(id), value: copy }
  })
}

/** For example "1 section, 2 apps, 3 accounts and 0 pictures". */
export function describeItems(items: TransferItem[]): string {
  const parts = (['section', 'app', 'account', 'picture'] as const).map((kind) => {
    const count = items.filter(({ value }) => value.kind === kind).length
    return `${count} ${kind}${count === 1 ? '' : 's'}`
  })
  return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
}
