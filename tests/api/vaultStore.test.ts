import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiErrorCode, VaultPage } from '../../shared/api.ts'
import { RequestError } from '../../src/account/requestError.ts'
import { toBase64Url } from '../../src/crypto/bytes.ts'
import { encryptItem, generateVaultKey } from '../../src/crypto/vault.ts'
import type { Account, App, Field, Item, Picture, Section } from '../../src/vault/model.ts'
import { createVault, IMPORT_PART, TooLargeError, type AskUser, type Vault } from '../../src/vault/store.ts'
import { asNewItems, itemsToExport } from '../../src/vault/transfer.ts'
import { search, treeOf, type Entry } from '../../src/vault/tree.ts'
import { Browser, newUser, sealedItem, uniqueIp, wholeDatabase } from './client.ts'

// The app's own vault code, talking to the real API and a real local database.

const never: AskUser = () => Promise.reject(new Error('Should not have asked'))
const answer = (choice: 'mine' | 'theirs' | 'cancel') => vi.fn<AskUser>().mockResolvedValue(choice)
const newId = () => crypto.randomUUID()

const section = (name: string, order = 0): Section => ({ kind: 'section', name, order, pictureId: null })
const app = (sectionId: string, name: string, order = 0): App => ({
  kind: 'app', sectionId, name, order, pictureId: null, icon: null, color: '#51459B',
})
const field = (type: 'email' | 'password' | 'notes', value: string): Field => ({ id: newId(), type, value })
const account = (appId: string, name: string, order = 0, fields: Field[] = []): Account => ({
  kind: 'account', appId, name, order, fields,
})
const picture = (): Picture => ({
  kind: 'picture',
  type: 'image/png',
  data: toBase64Url(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])),
})

interface Device {
  vault: Vault
  browser: Browser
  /** What to break on the next change: before it is saved, or after. */
  fail: { next: 'before' | 'after' | ApiErrorCode | null; /** How many changes to let through first. */ skip?: number }
  /** The size of each change that was sent. */
  sent: { items: number; characters: number }[]
}

let userId: string
let key: CryptoKey
let cookie: string
let phone: Device
let laptop: Device

async function device(): Promise<Device> {
  const browser = new Browser(uniqueIp())
  browser.cookie = cookie
  const fail: Device['fail'] = { next: null }
  const sent: Device['sent'] = []
  const read = async (response: Response) => {
    const reply = await response.json()
    if (!response.ok) throw new RequestError((reply as { error: ApiErrorCode }).error)
    return reply
  }
  const vault = createVault(userId, key, {
    page: async (after) =>
      (await read(await browser.get(`/vault/items${after === null ? '' : `?after=${after}`}`))) as VaultPage,
    change: async (changes) => {
      const characters = changes.reduce((sum, change) => sum + ('sealed' in change ? change.sealed.ciphertext.length : 0), 0)
      sent.push({ items: changes.length, characters })
      if (fail.skip) return fail.skip--, read(await browser.post('/vault/changes', { changes }))
      const { next } = fail
      fail.next = null
      if (next === 'before') throw new RequestError('offline')
      if (next !== null && next !== 'after') throw new RequestError(next)
      const reply = await read(await browser.post('/vault/changes', { changes }))
      if (next === 'after') throw new RequestError('offline')
      return reply
    },
  })
  await vault.load()
  return { vault, browser, fail, sent }
}

const entryOf = <T extends Item>(vault: Vault, id: string) => vault.getState().entries.get(id) as Entry<T> | undefined
const names = (vault: Vault) =>
  treeOf(vault.getState().entries).sections.map(({ entry, apps }) => [
    entry.value.name,
    apps.map((node) => [node.entry.value.name, node.accounts.map((one) => one.value.name)]),
  ])

async function add(vault: Vault, value: Item, withPicture?: Picture): Promise<string> {
  const id = newId()
  const result = await vault.save({ id, base: null, value }, never)
  if (withPicture) {
    const pictureId = newId()
    const entry = entryOf(vault, id)!
    const changed = { ...entry.value, pictureId } as Item
    await vault.save({ id, base: entry, value: changed, picture: { id: pictureId, value: withPicture } }, never)
  }
  expect(result.status).toBe('saved')
  return id
}

beforeEach(async () => {
  const { browser, body } = await newUser()
  userId = body.userId
  cookie = browser.cookie
  key = await generateVaultKey()
  phone = await device()
})

async function filled() {
  const social = await add(phone.vault, section('Social media'), picture())
  const instagram = await add(phone.vault, app(social, 'Instagram'), picture())
  const personal = await add(phone.vault, account(instagram, 'Personal', 0, [field('email', 'personal@example.com'), field('password', 'Demo-Only-Pass-1')]))
  const business = await add(phone.vault, account(instagram, 'Business page', 1))
  const facebook = await add(phone.vault, app(social, 'Facebook', 1))
  const office = await add(phone.vault, section('Office stuff', 1))
  laptop = await device()
  return { social, instagram, personal, business, facebook, office }
}

describe('saving', () => {
  it('adds and edits items that another device can then read', async () => {
    const { personal } = await filled()
    const entry = entryOf<Account>(phone.vault, personal)!
    const value = { ...entry.value, name: 'Main', fields: [...entry.value.fields, field('notes', 'blue folder')] }
    expect((await phone.vault.save({ id: personal, base: entry, value }, never)).status).toBe('saved')
    await laptop.vault.load()
    expect(laptop.vault.getState().entries).toEqual(phone.vault.getState().entries)
    expect(entryOf<Account>(laptop.vault, personal)!.value).toEqual(value)
  })

  it('never lets the server see names, values or pictures', async () => {
    const { personal } = await filled()
    const database = await wholeDatabase()
    for (const secret of ['Social media', 'Instagram', 'personal@example.com', 'Demo-Only-Pass-1', 'Business page', 'image/png', '#51459B']) {
      expect(database).not.toContain(secret)
    }
    expect(database).toContain(personal)
  })

  it('refuses an item that is too large, and changes nothing', async () => {
    const { personal } = await filled()
    const entry = entryOf<Account>(phone.vault, personal)!
    const value = { ...entry.value, fields: [field('notes', 'x'.repeat(60_000))] }
    await expect(phone.vault.save({ id: personal, base: entry, value }, never)).rejects.toThrow(TooLargeError)
    expect(entryOf(phone.vault, personal)).toBe(entry)
    // The largest that fits is accepted by the server too.
    const large = { ...entry.value, fields: [field('notes', 'x'.repeat(48_500))] }
    expect((await phone.vault.save({ id: personal, base: entry, value: large }, never)).status).toBe('saved')
  })

  it.each(['before', 'after'] as const)('can be tried again when the connection drops %s saving', async (when) => {
    const { instagram, personal } = await filled()
    // A new account.
    const request = { id: newId(), base: null, value: account(instagram, 'Photography', 2) }
    phone.fail.next = when
    await expect(phone.vault.save(request, never)).rejects.toThrow('offline')
    expect((await phone.vault.save({ ...request, value: { ...request.value, name: 'Photos' } }, never)).status).toBe('saved')
    // An edit, changed again before the second try.
    const base = entryOf<Account>(phone.vault, personal)!
    phone.fail.next = when
    await expect(phone.vault.save({ id: personal, base, value: { ...base.value, name: 'First' } }, never)).rejects.toThrow('offline')
    expect((await phone.vault.save({ id: personal, base, value: { ...base.value, name: 'Second' } }, never)).status).toBe('saved')
    await laptop.vault.load()
    expect(treeOf(laptop.vault.getState().entries).sections[0].apps[0].accounts.map((one) => one.value.name)).toEqual(['Second', 'Business page', 'Photos'])
  })

  it('keeps quick edits on one device from clashing', async () => {
    const { social } = await filled()
    const base = entryOf<Section>(phone.vault, social)!
    const pictureId = newId()
    const results = await Promise.all([
      phone.vault.save({ id: social, base, value: { ...base.value, name: 'Social' } }, never),
      phone.vault.save({ id: social, base, value: { ...base.value, pictureId }, picture: { id: pictureId, value: picture() } }, never),
    ])
    expect(results.map((result) => result.status)).toEqual(['saved', 'saved'])
    expect(entryOf<Section>(phone.vault, social)!.value).toMatchObject({ name: 'Social', pictureId })
    expect(phone.vault.getState().entries.has(base.value.pictureId!)).toBe(false)
  })

  it('stops for good when locked', async () => {
    const { social } = await filled()
    phone.vault.close()
    expect(phone.vault.getState().entries.size).toBe(0)
    await expect(phone.vault.save({ id: social, base: null, value: section('x') }, never)).rejects.toThrow()
    await expect(phone.vault.load()).rejects.toThrow('Locked')
  })
})

describe('the same account edited on two devices', () => {
  async function bothEdit(ask: AskUser) {
    const ids = await filled()
    const base = entryOf<Account>(phone.vault, ids.personal)!
    const laptopBase = entryOf<Account>(laptop.vault, ids.personal)!
    const theirs = { ...laptopBase.value, fields: [field('password', 'From-Laptop')] }
    await laptop.vault.save({ id: ids.personal, base: laptopBase, value: theirs }, never)
    const mine = { ...base.value, fields: [field('password', 'From-Phone')] }
    const result = await phone.vault.save({ id: ids.personal, base, value: mine }, ask)
    await laptop.vault.load()
    return { mine, theirs, result, ...ids, stored: entryOf<Account>(laptop.vault, ids.personal)!.value }
  }

  it('asks, showing both versions, and keeps mine if chosen', async () => {
    const ask = answer('mine')
    const { mine, theirs, result, stored } = await bothEdit(ask)
    expect(ask).toHaveBeenCalledExactlyOnceWith({ kind: 'changed', mine, theirs })
    expect(result.status).toBe('saved')
    expect(stored).toEqual(mine)
  })

  it('keeps the other one if chosen', async () => {
    const { theirs, result, stored } = await bothEdit(answer('theirs'))
    expect(result).toMatchObject({ status: 'theirs', entry: { value: theirs } })
    expect(stored).toEqual(theirs)
  })

  it('saves nothing if the user goes back to editing, and asks again next time', async () => {
    const { theirs, mine, result, stored, personal } = await bothEdit(answer('cancel'))
    expect(result.status).toBe('cancelled')
    expect(stored).toEqual(theirs)
    const again = answer('cancel')
    const oldBase = { id: personal, revision: 1, value: { ...mine, fields: [] } }
    await phone.vault.save({ id: personal, base: oldBase, value: mine }, again)
    expect(again).toHaveBeenCalledOnce()
  })

  it('asks again if it changes once more while the user is choosing', async () => {
    const { personal } = await filled()
    const base = entryOf<Account>(phone.vault, personal)!
    const change = async (name: string) => {
      const entry = entryOf<Account>(laptop.vault, personal)!
      await laptop.vault.save({ id: personal, base: entry, value: { ...entry.value, name } }, never)
    }
    await change('Laptop 1')
    const ask = vi.fn<AskUser>().mockImplementationOnce(async () => {
      await change('Laptop 2')
      return 'mine'
    }).mockResolvedValueOnce('mine')
    await phone.vault.save({ id: personal, base, value: { ...base.value, name: 'Phone' } }, ask)
    expect(ask.mock.calls.map(([conflict]) => conflict.theirs!.name)).toEqual(['Laptop 1', 'Laptop 2'])
  })

  it('combines edits of different things without asking', async () => {
    const { personal, business, instagram } = await filled()
    const base = entryOf<Account>(phone.vault, personal)!
    await laptop.vault.reorder([business, personal])
    await phone.vault.save({ id: personal, base, value: { ...base.value, name: 'Renamed' } }, never)
    // The app got a new picture there and a new name here.
    const appBase = entryOf<App>(phone.vault, instagram)!
    await laptop.vault.load()
    const pictureId = newId()
    const there = entryOf<App>(laptop.vault, instagram)!
    await laptop.vault.save({ id: instagram, base: there, value: { ...there.value, pictureId }, picture: { id: pictureId, value: picture() } }, never)
    await phone.vault.save({ id: instagram, base: appBase, value: { ...appBase.value, name: 'Insta' } }, never)
    await laptop.vault.load()
    expect(names(laptop.vault)[0]).toEqual(['Social media', [['Insta', ['Business page', 'Renamed']], ['Facebook', []]]])
    expect(entryOf<App>(laptop.vault, instagram)!.value.pictureId).toBe(pictureId)
    expect(laptop.vault.getState().entries.has(pictureId)).toBe(true)
  })

  it('can save mine as new when it was deleted there, making its app again if needed', async () => {
    const { personal, social } = await filled()
    const base = entryOf<Account>(phone.vault, personal)!
    await laptop.vault.remove(social)
    const ask = answer('mine')
    const value = { ...base.value, name: 'Kept' }
    const result = await phone.vault.save({ id: personal, base, value }, ask)
    expect(ask).toHaveBeenCalledExactlyOnceWith({ kind: 'deleted', mine: value, theirs: null })
    expect(result).toMatchObject({ status: 'saved', entry: { value: { name: 'Kept', fields: base.value.fields } } })
    await laptop.vault.load()
    expect(names(laptop.vault)).toEqual([['Office stuff', []], ['Social media', [['Instagram', ['Kept']]]]])
  })

  it('accepts the deletion if chosen', async () => {
    const { personal } = await filled()
    const base = entryOf<Account>(phone.vault, personal)!
    await laptop.vault.remove(personal)
    const result = await phone.vault.save({ id: personal, base, value: { ...base.value, name: 'x' } }, answer('theirs'))
    expect(result.status).toBe('gone')
    expect(phone.vault.getState().entries.has(personal)).toBe(false)
  })
})

describe('deleting and undoing a full section', () => {
  it('takes and brings back its apps, accounts and pictures, and nothing else', async () => {
    const { social, instagram, personal } = await filled()
    const before = names(phone.vault)
    const values = new Map([...phone.vault.getState().entries].map(([id, entry]) => [id, entry.value]))
    const deleted = await phone.vault.remove(social)
    // Section, two apps, two accounts and two pictures.
    expect(deleted.map((entry) => entry.value.kind).sort()).toEqual(['account', 'account', 'app', 'app', 'picture', 'picture', 'section'])
    expect(names(phone.vault)).toEqual([['Office stuff', []]])
    await laptop.vault.load()
    expect(names(laptop.vault)).toEqual([['Office stuff', []]])
    expect(laptop.vault.getState().entries.size).toBe(1)

    await phone.vault.restore(deleted)
    expect(names(phone.vault)).toEqual(before)
    await laptop.vault.load()
    expect(new Map([...laptop.vault.getState().entries].map(([id, entry]) => [id, entry.value]))).toEqual(values)
    // Restored items can be edited straight away.
    const entry = entryOf<Account>(phone.vault, personal)!
    expect((await phone.vault.save({ id: personal, base: entry, value: { ...entry.value, name: 'After undo' } }, never)).status).toBe('saved')
    expect(entryOf<App>(phone.vault, instagram)!.value.pictureId).not.toBeNull()
  })

  it.each(['before', 'after'] as const)('can be tried again when the connection drops %s saving', async (when) => {
    const { social } = await filled()
    const before = names(phone.vault)
    phone.fail.next = when
    await expect(phone.vault.remove(social)).rejects.toThrow('offline')
    expect(names(phone.vault)).toEqual(before)
    const deleted = await phone.vault.remove(social)
    expect(deleted).toHaveLength(7)
    phone.fail.next = when
    await expect(phone.vault.restore(deleted)).rejects.toThrow('offline')
    await phone.vault.restore(deleted)
    expect(names(phone.vault)).toEqual(before)
  })

  it('deletes nothing if something inside changed on another device', async () => {
    const { social, personal } = await filled()
    const entry = entryOf<Account>(laptop.vault, personal)!
    await laptop.vault.save({ id: personal, base: entry, value: { ...entry.value, name: 'New name' } }, never)
    await expect(phone.vault.remove(social)).rejects.toThrow('conflict')
    expect(names(phone.vault)[0]).toEqual(['Social media', [['Instagram', ['New name', 'Business page']], ['Facebook', []]]])
  })

  it('shows accounts that lost their app, and can gather them', async () => {
    const { social, instagram } = await filled()
    // Added here without knowing that the section was deleted there.
    await laptop.vault.remove(social)
    await add(phone.vault, account(instagram, 'Stray', 5))
    await laptop.vault.load()
    expect(treeOf(laptop.vault.getState().entries).lostAccounts.map((one) => one.value.name)).toEqual(['Stray'])
    await laptop.vault.gatherLost()
    expect(names(laptop.vault)).toEqual([['Office stuff', []], ['Recovered items', [['Recovered accounts', ['Stray']]]]])
  })
})

describe('order', () => {
  it('is kept for sections, apps and accounts', async () => {
    const { social, office, instagram, facebook, personal, business } = await filled()
    await phone.vault.reorder([office, social])
    await phone.vault.reorder([facebook, instagram])
    await phone.vault.reorder([business, personal])
    await laptop.vault.load()
    expect(names(laptop.vault)).toEqual([['Office stuff', []], ['Social media', [['Facebook', []], ['Instagram', ['Business page', 'Personal']]]]])
  })

  it('works on a list that changed elsewhere, after a second look', async () => {
    const { personal, business, instagram } = await filled()
    const extra = await add(laptop.vault, account(instagram, 'Extra', 2))
    const entry = entryOf<Account>(laptop.vault, personal)!
    await laptop.vault.save({ id: personal, base: entry, value: { ...entry.value, name: 'Renamed' } }, never)
    const wanted = [business, personal]
    await expect(phone.vault.reorder(wanted)).rejects.toThrow('conflict')
    await phone.vault.reorder(wanted)
    await laptop.vault.load()
    const list = treeOf(laptop.vault.getState().entries).sections[0].apps[0].accounts
    expect(list.map((one) => one.value.name)).toEqual(['Business page', 'Renamed', 'Extra'])
    expect(list[2].id).toBe(extra)
  })
})

describe('items that cannot be opened', () => {
  it('are reported, kept, and never overwritten or deleted', async () => {
    const { social, instagram, personal } = await filled()
    const store = async (value: unknown) => {
      const id = newId()
      const sealed = await encryptItem(key, { userId, itemId: id }, value)
      expect((await phone.browser.post('/vault/changes', { changes: [{ op: 'create', id, sealed }] })).status).toBe(200)
      return id
    }
    const bad = [
      await store({ kind: 'folder', name: 'From the future' }),
      await store({ ...section('Extra part'), shiny: true }),
      await store({ ...account(instagram, 'Bad field'), fields: [{ id: 'a', type: 'pin', value: '1' }] }),
      await store({ ...picture(), type: 'image/svg+xml' }),
      await store({ ...picture(), data: toBase64Url(new TextEncoder().encode('<svg onload="x">')) }),
      await store('text'),
      await store(null),
    ]
    // Damaged on the server.
    const damaged = newId()
    await phone.browser.post('/vault/changes', { changes: [{ op: 'create', id: damaged, sealed: sealedItem() }] })
    // An account that another, newer app rewrote while it was open here.
    const base = entryOf<Account>(phone.vault, personal)!
    const newer = await encryptItem(key, { userId, itemId: personal }, { ...base.value, version: 2 })
    await phone.browser.post('/vault/changes', { changes: [{ op: 'update', id: personal, revision: base.revision, sealed: newer }] })

    const rows = () => env.DB.prepare('select * from vault_items where user_id = ? order by id').bind(userId).all()
    const isBad = (row: Record<string, unknown>) => [...bad, damaged, personal].includes(row.id as string)
    const before = (await rows()).results.filter(isBad)

    const ask = answer('mine')
    const value = { ...base.value, name: 'Mine' }
    const result = await phone.vault.save({ id: personal, base, value }, ask)
    expect(ask).toHaveBeenCalledExactlyOnceWith({ kind: 'unreadable', mine: value, theirs: null })
    expect(result).toMatchObject({ status: 'saved', entry: { value: { name: 'Mine' } } })
    expect([...phone.vault.getState().unreadable.keys()].sort()).toEqual([...bad, damaged, personal].sort())

    await phone.vault.remove(social)
    await phone.vault.gatherLost()
    expect((await rows()).results.filter(isBad)).toEqual(before)
    expect(before).toHaveLength(9)
  })

  it('do not stop pictures from falling back', async () => {
    const { social } = await filled()
    const base = entryOf<Section>(phone.vault, social)!
    const old = base.value.pictureId!
    const revision = phone.vault.getState().entries.get(old)!.revision
    await phone.browser.post('/vault/changes', { changes: [{ op: 'update', id: old, revision, sealed: sealedItem() }] })
    await phone.vault.load()
    expect(phone.vault.getState().unreadable.has(old)).toBe(true)
    // Changing the picture leaves the unreadable one stored.
    const pictureId = newId()
    const entry = entryOf<Section>(phone.vault, social)!
    await phone.vault.save({ id: social, base: entry, value: { ...entry.value, pictureId }, picture: { id: pictureId, value: picture() } }, never)
    await phone.vault.load()
    expect(phone.vault.getState().unreadable.has(old)).toBe(true)
  })
})

it('searches in memory, without sending anything', async () => {
  await filled()
  const send = vi.spyOn(phone.browser, 'send')
  const tree = treeOf(phone.vault.getState().entries)
  expect(search(tree, 'insta PERSONAL').map((one) => one.account.value.name)).toEqual(['Personal'])
  expect(search(tree, 'example.com')).toHaveLength(1)
  expect(search(tree, 'social')).toHaveLength(2)
  expect(search(tree, 'Demo-Only')).toEqual([])
  // The name of a custom field can be found, but not its value.
  const { value } = treeOf(phone.vault.getState().entries).sections[0].apps[0].accounts[0]
  await add(phone.vault, { ...value, name: 'Bank', fields: [{ id: newId(), type: 'custom', label: 'Card PIN', value: '4821' }] })
  send.mockClear()
  const withPin = treeOf(phone.vault.getState().entries)
  expect(search(withPin, 'card pin')).toHaveLength(1)
  expect(search(withPin, '4821')).toEqual([])
  expect(search(tree, '  ')).toEqual([])
  expect(send).not.toHaveBeenCalled()
})

describe('importing', () => {
  const many = (sections: number) =>
    asNewItems(
      Array.from({ length: sections }, (_, i) => ({ id: `${i}`, value: section(`Imported ${i}`, i) })),
      phone.vault.getState().entries,
    )

  it('adds a copy of everything and leaves what was there exactly as it was', async () => {
    await filled()
    const before = new Map(phone.vault.getState().entries)
    const items = asNewItems(itemsToExport(before), before)
    await phone.vault.add(items)
    await laptop.vault.load()
    const after = laptop.vault.getState().entries
    expect(after.size).toBe(before.size * 2)
    for (const [id, entry] of before) expect(after.get(id)).toEqual(entry)
    for (const { id, value } of items) expect(after.get(id)?.value).toEqual(value)
    const list = names(laptop.vault)
    expect(list.slice(2)).toEqual(list.slice(0, 2))
  })

  it.each(['before', 'after'] as const)('can continue when the connection drops %s a part is saved', async (moment) => {
    laptop = await device()
    const items = many(230) // Five requests.
    Object.assign(phone.fail, { next: moment, skip: 2 })
    await expect(phone.vault.add(items)).rejects.toThrow('offline')
    expect(phone.vault.getState().entries.size).toBe(100)
    // Drops again, in another place, before it finishes.
    Object.assign(phone.fail, { next: moment, skip: 1 })
    await expect(phone.vault.add(items)).rejects.toThrow('offline')
    await phone.vault.add(items)
    await laptop.vault.load()
    // Each one is there once, and nothing else is.
    const saved = [...laptop.vault.getState().entries.values()]
    expect(saved.map((entry) => (entry.value as Section).name).sort()).toEqual(items.map(({ value }) => (value as Section).name).sort())
    expect(saved.every((entry) => entry.revision === 1)).toBe(true)
  })

  it('sends small pieces, by number and by size', async () => {
    await phone.vault.add(many(230))
    expect(phone.sent.map(({ items }) => items)).toEqual([50, 50, 50, 50, 30])
    phone.sent.length = 0
    // Pictures as large as the app ever makes them.
    const data = toBase64Url(new Uint8Array(30_000).fill(7).with(0, 0xff).with(1, 0xd8).with(2, 0xff))
    const large = Array.from({ length: 20 }, () => ({ id: newId(), value: { ...picture(), type: 'image/jpeg', data } as Picture }))
    await phone.vault.add(large)
    expect(phone.sent.length).toBeGreaterThan(1)
    for (const { characters } of phone.sent) expect(characters).toBeLessThanOrEqual(IMPORT_PART.characters)
    expect(phone.sent.reduce((sum, { items }) => sum + items, 0)).toBe(20)
  })

  it('sends nothing at all if one item is too large', async () => {
    const items = many(250)
    ;(items[249].value as Section).name = 'x'.repeat(60_000)
    await expect(phone.vault.add(items)).rejects.toThrow(TooLargeError)
    expect(await phone.browser.items()).toEqual([])
  })
})
