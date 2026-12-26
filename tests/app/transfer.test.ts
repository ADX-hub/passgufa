import { beforeAll, describe, expect, it } from 'vitest'
import { toBase64Url } from '../../src/crypto/bytes.ts'
import { DecryptionError } from '../../src/crypto/vault.ts'
import { decryptExport, encryptExport } from '../../src/vault/exportFile.ts'
import type { VaultValue } from '../../src/vault/model.ts'
import { asNewItems, describeItems, itemsToExport, readItems, type TransferItem } from '../../src/vault/transfer.ts'
import type { Entry } from '../../src/vault/tree.ts'

const PASSPHRASE = 'fake lantern copper field'
const png = toBase64Url(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]))
const picture = { kind: 'picture', type: 'image/png', data: png } as const
const section = (name: string, order = 0, pictureId: string | null = null) => ({ kind: 'section', name, order, pictureId }) as const
const app = (sectionId: string, name: string, order = 0, pictureId: string | null = null) =>
  ({ kind: 'app', sectionId, name, order, pictureId, icon: null, color: '#51459B' }) as const
const account = (appId: string, name: string) =>
  ({ kind: 'account', appId, name, order: 0, fields: [{ id: 'f', type: 'password', value: 'Demo-Only-Pass-1' }] }) as VaultValue

const vaultOf = (values: Record<string, VaultValue>) =>
  new Map(Object.entries(values).map(([id, value]): [string, Entry] => [id, { id, revision: 1, value }]))
const whole = () =>
  vaultOf({
    p1: picture, p2: picture,
    s1: section('Social', 0, 'p1'), s2: section('Office', 1),
    a1: app('s1', 'Instagram', 0, 'p2'), c1: account('a1', 'Personal'),
  })

describe('export files', () => {
  const data = { items: itemsToExport(whole()) }
  let file: Uint8Array<ArrayBuffer>
  beforeAll(async () => void (file = await encryptExport(PASSPHRASE, data)))
  const headerOf = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes.subarray(0, bytes.indexOf(10))))
  const withHeader = (change: (header: ReturnType<typeof headerOf>) => void) => {
    const header = headerOf(file)
    change(header)
    return new Uint8Array([...new TextEncoder().encode(`${JSON.stringify(header)}\n`), ...file.subarray(file.indexOf(10) + 1)])
  }

  it('open again with the passphrase, however it was typed', async () => {
    expect(await decryptExport(PASSPHRASE, file)).toEqual(data)
    expect(await decryptExport('ｆake lantern copper field', file)).toEqual(data)
  })

  it('show nothing about the vault, and use the same settings as the main password', () => {
    const text = new TextDecoder('latin1').decode(file)
    for (const secret of ['Social', 'Instagram', 'Personal', 'Demo-Only-Pass-1', PASSPHRASE, png, 'items']) expect(text).not.toContain(secret)
    expect(headerOf(file)).toEqual({
      format: 'password-manager-export', version: 1, iv: expect.any(String),
      kdf: { salt: expect.any(String), memoryKib: 65536, iterations: 3, parallelism: 1 },
    })
  })

  it('never use the same salt or IV twice', async () => {
    const other = headerOf(await encryptExport(PASSPHRASE, data))
    expect(other.kdf.salt).not.toBe(headerOf(file).kdf.salt)
    expect(other.iv).not.toBe(headerOf(file).iv)
  })

  it('refuse a wrong passphrase', async () => {
    await expect(decryptExport('fake lantern copper fielD', file)).rejects.toThrow(DecryptionError)
  })

  it.each([
    ['one changed byte', () => file.map((byte, i) => (i === file.length - 40 ? byte ^ 1 : byte))],
    ['a missing end', () => file.slice(0, -1)],
    ['something added', () => new Uint8Array([...file, 0])],
    ['another salt', () => withHeader((header) => (header.kdf.salt = toBase64Url(new Uint8Array(16))))],
    ['another IV', () => withHeader((header) => (header.iv = toBase64Url(new Uint8Array(12))))],
  ])('refuse %s', async (_, damaged) => {
    await expect(decryptExport(PASSPHRASE, damaged())).rejects.toThrow(DecryptionError)
  })

  it.each([
    ['weaker settings', () => withHeader((header) => (header.kdf.memoryKib = 8))],
    ['settings that would freeze the app', () => withHeader((header) => (header.kdf.iterations = 1e9))],
    ['extra settings', () => withHeader((header) => (header.more = 1))],
    ['an empty file', () => new Uint8Array(0)],
    ['some other file', () => new TextEncoder().encode('{"passwords":[]}\n')],
  ])('refuse %s, and say so', async (_, bytes) => {
    await expect(decryptExport(PASSPHRASE, bytes())).rejects.toThrow(/isn't an export file/)
  })

  it('from a newer version are named as such', async () => {
    await expect(decryptExport(PASSPHRASE, withHeader((header) => (header.version = 2)))).rejects.toThrow(/newer version/)
  })
})

describe('what is exported', () => {
  it('is everything, and passes the checks for importing', () => {
    const items = itemsToExport(whole())
    expect(readItems({ items })).toEqual(items)
    expect(describeItems(items)).toBe('2 sections, 1 app, 1 account and 2 pictures')
  })

  it('includes items that lost their place, and drops links to missing pictures', () => {
    const items = itemsToExport(vaultOf({ s1: section('Social', 0, 'gone'), a1: app('gone', 'Lost app'), c1: account('a1', 'In lost app'), c2: account('gone', 'Lost account') }))
    expect(readItems({ items })).toEqual(items)
    expect(describeItems(items)).toBe('2 sections, 2 apps, 2 accounts and 0 pictures')
  })
})

describe('checking a whole file', () => {
  const items = () => itemsToExport(whole()) as unknown as { id: string; value: Record<string, unknown> }[]
  const changed = (index: string, change: (item: { id: string; value: Record<string, unknown> }) => void) => {
    const list = structuredClone(items())
    change(list.find(({ id }) => id === index)!)
    return { items: list }
  }
  it.each<[string, () => unknown]>([
    ['a list that is not there', () => ({})],
    ['something extra', () => ({ items: items(), more: 1 })],
    ['the same ID twice', () => ({ items: [...items(), items()[0]] })],
    ['an app without its section', () => ({ items: items().filter(({ id }) => id !== 's1' && id !== 'p1') })],
    ['an account in a section', () => changed('c1', ({ value }) => (value.appId = 's1'))],
    ['a missing picture', () => ({ items: items().filter(({ id }) => id !== 'p2') })],
    ['a picture used twice', () => changed('s2', ({ value }) => (value.pictureId = 'p1'))],
    ['a picture nobody uses', () => changed('s1', ({ value }) => (value.pictureId = null))],
    ['a picture that is not one', () => changed('p1', ({ value }) => (value.data = toBase64Url(new Uint8Array([60, 115, 118, 103]))))],
    ['a wrong field', () => changed('c1', ({ value }) => (value.fields = [{ id: 'f', type: 'script', value: '' }]))],
    ['too many items', () => ({ items: Array.from({ length: 5001 }, (_, i) => ({ id: `${i}`, value: section('x') })) })],
  ])('refuses all of it for %s', (_, data) => expect(readItems(data())).toBeNull())
})

describe('imported items', () => {
  it('get new IDs, keep their links and order, and go after existing sections', () => {
    const existing = whole()
    const items = itemsToExport(existing)
    const added = asNewItems(items, existing)
    const byName = (name: string) => added.find(({ value }) => 'name' in value && value.name === name)!
    expect(added.filter(({ id }) => existing.has(id))).toEqual([])
    expect(new Set(added.map(({ id }) => id)).size).toBe(items.length)
    expect(readItems({ items: added })).toEqual(added)
    expect(byName('Instagram').value).toMatchObject({ sectionId: byName('Social').id })
    expect(byName('Personal').value).toMatchObject({ appId: byName('Instagram').id, fields: [{ value: 'Demo-Only-Pass-1' }] })
    expect([byName('Social'), byName('Office')].map(({ value }) => (value as { order: number }).order)).toEqual([2, 3])
    // The originals are not changed.
    expect(items).toEqual(itemsToExport(whole()) satisfies TransferItem[])
  })
})
