import { fieldLabel, isSecret, type Account, type App, type Item, type Section, type VaultValue } from './model.ts'

export interface Entry<T extends VaultValue = VaultValue> {
  id: string
  /** The server's version number for this item. */
  revision: number
  value: T
}

export type Entries = ReadonlyMap<string, Entry>

export interface AppNode {
  entry: Entry<App>
  accounts: Entry<Account>[]
}

export interface SectionNode {
  entry: Entry<Section>
  apps: AppNode[]
}

export interface Tree {
  sections: SectionNode[]
  /** Items whose section or app is missing. They must be shown, not hidden. */
  lostApps: AppNode[]
  lostAccounts: Entry<Account>[]
}

const trees = new WeakMap<Entries, Tree>()

function byOrder(a: { entry: Entry<Item> }, b: { entry: Entry<Item> }): number {
  return a.entry.value.order - b.entry.value.order || (a.entry.id < b.entry.id ? -1 : 1)
}

export function treeOf(entries: Entries): Tree {
  const known = trees.get(entries)
  if (known) return known

  const sections = new Map<string, SectionNode>()
  const apps = new Map<string, AppNode>()
  const accounts: { entry: Entry<Account> }[] = []
  for (const entry of entries.values()) {
    if (entry.value.kind === 'section') sections.set(entry.id, { entry: entry as Entry<Section>, apps: [] })
    if (entry.value.kind === 'app') apps.set(entry.id, { entry: entry as Entry<App>, accounts: [] })
    if (entry.value.kind === 'account') accounts.push({ entry: entry as Entry<Account> })
  }
  const tree: Tree = { sections: [...sections.values()].sort(byOrder), lostApps: [], lostAccounts: [] }
  for (const { entry } of accounts.sort(byOrder)) {
    ;(apps.get(entry.value.appId)?.accounts ?? tree.lostAccounts).push(entry)
  }
  for (const node of [...apps.values()].sort(byOrder)) {
    ;(sections.get(node.entry.value.sectionId)?.apps ?? tree.lostApps).push(node)
  }
  trees.set(entries, tree)
  return tree
}

/** Everything that goes when this item is deleted, including pictures. */
export function withContents(entries: Entries, id: string): Entry[] {
  const ids = new Set([id])
  // Sections hold apps and apps hold accounts, so two passes reach everything.
  for (let pass = 0; pass < 2; pass++) {
    for (const { id: child, value } of entries.values()) {
      if (value.kind === 'app' && ids.has(value.sectionId)) ids.add(child)
      if (value.kind === 'account' && ids.has(value.appId)) ids.add(child)
    }
  }
  for (const one of [...ids]) {
    const value = entries.get(one)?.value
    if (value && 'pictureId' in value && value.pictureId !== null) ids.add(value.pictureId)
  }
  return [...ids].flatMap((one) => entries.get(one) ?? [])
}

/** Items in the same list, such as all accounts of one app, in order. */
export function siblingsOf(entries: Entries, item: Item): Entry<Item>[] {
  const parent = parentOf(item)
  return [...entries.values()]
    .filter((entry): entry is Entry<Item> => entry.value.kind === item.kind && parentOf(entry.value as Item) === parent)
    .map((entry) => ({ entry }))
    .sort(byOrder)
    .map(({ entry }) => entry)
}

export function parentOf(item: Item): string | null {
  if (item.kind === 'app') return item.sectionId
  return item.kind === 'account' ? item.appId : null
}

export function nextOrder(entries: Entries, item: Item): number {
  const last = siblingsOf(entries, item).at(-1)
  return last ? last.value.order + 1 : 0
}

// ---------- Reordering ----------

/** Positions in `orders` that already rise, as many as possible. */
function longestRise(orders: number[]): Set<number> {
  const length: number[] = []
  const previous: number[] = []
  let end = -1
  for (let i = 0; i < orders.length; i++) {
    length[i] = 1
    previous[i] = -1
    for (let j = 0; j < i; j++) {
      if (orders[j] < orders[i] && length[j] >= length[i]) {
        length[i] = length[j] + 1
        previous[i] = j
      }
    }
    if (end === -1 || length[i] > length[end]) end = i
  }
  const kept = new Set<number>()
  for (let i = end; i !== -1; i = previous[i]) kept.add(i)
  return kept
}

/**
 * New order numbers that put the items in this sequence, changing as few as
 * possible. Fewer changes means fewer clashes with edits on other devices.
 */
export function newOrders(sequence: { id: string; order: number }[]): Map<string, number> {
  const kept = longestRise(sequence.map((item) => item.order))
  const orders = sequence.map((item) => item.order)
  for (let i = 0; i < orders.length; i++) {
    if (kept.has(i)) continue
    let end = i
    while (end < orders.length && !kept.has(end)) end++
    const count = end - i
    const before = i > 0 ? orders[i - 1] : null
    const after = end < orders.length ? orders[end] : null
    for (let j = 0; j < count; j++) {
      if (before !== null && after !== null) orders[i + j] = before + ((after - before) * (j + 1)) / (count + 1)
      else if (before !== null) orders[i + j] = before + j + 1
      else if (after !== null) orders[i + j] = after - count + j
    }
    i = end
  }
  // After very many moves the numbers can run out of room. Then start afresh.
  const crowded = orders.some((order, i) => i > 0 && !(order > orders[i - 1]))
  return new Map(
    sequence
      .map((item, i) => [item.id, crowded ? i : orders[i], item.order] as const)
      .filter(([, order, old]) => order !== old)
      .map(([id, order]) => [id, order]),
  )
}

// ---------- Search ----------

export interface SearchResult {
  account: Entry<Account>
  app: Entry<App>
  section: Entry<Section>
}

const searchable = (text: string) => text.normalize('NFKC').toLowerCase()

/** Finds accounts holding every typed word. Passwords and custom values are never searched. */
export function search(tree: Tree, query: string): SearchResult[] {
  const words = searchable(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const results: SearchResult[] = []
  for (const section of tree.sections) {
    for (const app of section.apps) {
      for (const account of app.accounts) {
        const parts = [section.entry.value.name, app.entry.value.name, account.value.name]
        for (const field of account.value.fields) {
          if (field.type === 'custom') parts.push(fieldLabel(field))
          if (!isSecret(field)) parts.push(field.value)
        }
        const text = searchable(parts.join('\n'))
        if (words.every((word) => text.includes(word))) {
          results.push({ account, app: app.entry, section: section.entry })
        }
      }
    }
  }
  return results
}
